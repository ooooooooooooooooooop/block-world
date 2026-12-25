import { SHARED_MOBILITY_RATES } from './economy-catalog.mjs';

const COMPASS_DIRS = ['东', '东南', '南', '西南', '西', '西北', '北', '东北'];
const DEFAULT_DOCK_VEHICLE_KIND = 'shared-ebike';

export function dockVehicleKind(kind) {
  if (kind === 'bike-dock') return 'shared-bike';
  if (kind === 'scooter-dock') return 'shared-ebike';
  return null;
}

const dockAliases = new Map([
  ['shared-bike', ['单车','共享单车','自行车','共享自行车','bike','bicycle','bike dock','bicycle dock','shared bike','shared bicycle']],
  ['shared-ebike', ['电单车','共享电单车','电动车','共享电动车','电动自行车','共享电动自行车','ebike','e-bike','e bike','electric bike','electric bicycle','scooter','ebike dock','e-bike dock','scooter dock','shared ebike','shared e-bike','shared scooter']],
]);

export function dockSearchAliases(vehicleKind) {
  return [...(dockAliases.get(vehicleKind) ?? [])];
}

export function dockSearchVehicleKind(raw) {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase();
  for (const [kind, aliases] of dockAliases) {
    if (key === kind || aliases.includes(key)) return kind;
  }
  return dockVehicleKind(key);
}

function normalizeVehicleKind(raw) {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase();
  if (key === 'shared-car' || key === 'car') return 'shared-car';
  return dockSearchVehicleKind(key);
}

function resolveSpotVehicleKind(spot) {
  if (!spot || typeof spot !== 'object') return null;
  return dockVehicleKind(spot.kind) ?? dockVehicleKind(spot.interactionKind)
    ?? normalizeVehicleKind(spot.vehicleKind ?? spot.sharedKind ?? spot.rateKind);
}

/**
 * Computes an 8-way Chinese compass direction in world XZ space (+X=东, +Z=南).
 * @param {number} dx
 * @param {number} dz
 * @returns {string}
 */
export function compassDirection(dx, dz) {
  if (!Number.isFinite(dx) || !Number.isFinite(dz) || (dx === 0 && dz === 0)) {
    return '';
  }
  const index = ((Math.round(Math.atan2(dz, dx) / (Math.PI / 4)) % 8) + 8) % 8;
  return COMPASS_DIRS[index];
}

function formatDockRateText(vehicleKind) {
  const rate = SHARED_MOBILITY_RATES[vehicleKind] ?? SHARED_MOBILITY_RATES[DEFAULT_DOCK_VEHICLE_KIND];
  if (!rate) return '';
  if (Number.isFinite(rate.intervalFee) && Number.isFinite(rate.intervalMs) && rate.intervalMs > 0) {
    const mins = Math.round(rate.intervalMs / 60_000);
    return `${rate.intervalFee} 长沙币/${mins} 分钟`;
  }
  if (Number.isFinite(rate.hourlyRate)) {
    return `${rate.hourlyRate} 长沙币/小时`;
  }
  return '';
}

function collectDockCandidate(map, spot, source, from) {
  if (!spot || typeof spot !== 'object') return;
  const resolvedKind = resolveSpotVehicleKind(spot);
  if (!resolvedKind) return;
  if (!Number.isFinite(spot.x) || !Number.isFinite(spot.z)) return;

  const id = typeof spot.id === 'string' && spot.id.trim()
    ? spot.id.trim()
    : `${spot.x},${spot.z}`;
  if (map.has(id) && map.get(id).source === 'active') return;

  const dx = spot.x - from.x;
  const dz = spot.z - from.z;
  const distance = Math.hypot(dx, dz);
  const defaultName = resolvedKind === 'shared-bike' ? '共享单车停放点' : '共享电单车停放点';
  const name = (typeof spot.name === 'string' && spot.name.trim())
    ? spot.name.trim()
    : (typeof spot.label === 'string' && spot.label.trim())
      ? spot.label.trim()
      : defaultName;

  map.set(id, {
    id,
    name,
    x: spot.x,
    z: spot.z,
    distance,
    direction: compassDirection(dx, dz),
    source,
    vehicleKind: resolvedKind,
    rateText: formatDockRateText(resolvedKind),
  });
}

/**
 * Finds the nearest shared dock across active (loaded) and catalog (city directory) docks.
 * Filters strictly by vehicleKind when provided. Never fabricates a dock when none match.
 *
 * @param {object} params
 * @param {{ x: number, z: number }} params.from
 * @param {Array<object>} [params.activeDocks]
 * @param {Array<object>} [params.catalogDocks]
 * @param {number} [params.maxRadius]
 * @param {string|null} [params.vehicleKind]
 * @returns {{ id: string, name: string, x: number, z: number, distance: number, direction: string, source: 'active'|'catalog', withinRadius: boolean, vehicleKind: string, rateText: string } | null}
 */
export function findNearestSharedDock({
  from,
  activeDocks = [],
  catalogDocks = [],
  maxRadius = Infinity,
  vehicleKind = null,
} = {}) {
  if (!from || !Number.isFinite(from.x) || !Number.isFinite(from.z)) {
    return null;
  }

  const targetVehicleKind = normalizeVehicleKind(vehicleKind);
  if (vehicleKind != null && !targetVehicleKind) return null;
  const byId = new Map();
  if (Array.isArray(activeDocks)) {
    for (const spot of activeDocks) {
      collectDockCandidate(byId, spot, 'active', from);
    }
  }
  if (Array.isArray(catalogDocks)) {
    for (const spot of catalogDocks) {
      collectDockCandidate(byId, spot, 'catalog', from);
    }
  }

  // An active rack supersedes a stale catalog row even when its type changed.
  const candidates = Array.from(byId.values()).filter(dock => !targetVehicleKind || dock.vehicleKind === targetVehicleKind);
  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    if (a.distance !== b.distance) return a.distance - b.distance;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const nearest = candidates[0];
  return {
    ...nearest,
    withinRadius: nearest.distance <= maxRadius,
  };
}
