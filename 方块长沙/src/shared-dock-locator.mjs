import { SHARED_MOBILITY_RATES } from './economy-catalog.mjs';

const COMPASS_DIRS = ['东', '东南', '南', '西南', '西', '西北', '北', '东北'];
const DEFAULT_DOCK_VEHICLE_KIND = 'shared-ebike';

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
  if (!rate || !Number.isFinite(rate.hourlyRate)) return '';
  return `${rate.hourlyRate} 长沙币/小时`;
}

function collectDockCandidate(map, spot, source, from) {
  if (!spot || typeof spot !== 'object') return;
  if (spot.kind !== 'scooter-dock') return;
  if (!Number.isFinite(spot.x) || !Number.isFinite(spot.z)) return;

  const id = typeof spot.id === 'string' && spot.id.trim()
    ? spot.id.trim()
    : `${spot.x},${spot.z}`;
  if (map.has(id) && map.get(id).source === 'active') return;

  const dx = spot.x - from.x;
  const dz = spot.z - from.z;
  const distance = Math.hypot(dx, dz);
  const name = (typeof spot.name === 'string' && spot.name.trim())
    ? spot.name.trim()
    : (typeof spot.label === 'string' && spot.label.trim())
      ? spot.label.trim()
      : '共享电单车停放点';

  map.set(id, {
    id,
    name,
    x: spot.x,
    z: spot.z,
    distance,
    direction: compassDirection(dx, dz),
    source,
    vehicleKind: DEFAULT_DOCK_VEHICLE_KIND,
    rateText: formatDockRateText(DEFAULT_DOCK_VEHICLE_KIND),
  });
}

/**
 * Finds the nearest shared scooter dock across active (loaded) and catalog (city directory) docks.
 * Pure navigation lookup: never returns a scannable candidate and never includes owned/parked vehicles.
 *
 * @param {object} params
 * @param {{ x: number, z: number }} params.from
 * @param {Array<object>} [params.activeDocks]
 * @param {Array<object>} [params.catalogDocks]
 * @param {number} [params.maxRadius]
 * @returns {{ id: string, name: string, x: number, z: number, distance: number, direction: string, source: 'active'|'catalog', withinRadius: boolean, vehicleKind: string, rateText: string } | null}
 */
export function findNearestSharedDock({
  from,
  activeDocks = [],
  catalogDocks = [],
  maxRadius = Infinity,
} = {}) {
  if (!from || !Number.isFinite(from.x) || !Number.isFinite(from.z)) {
    return null;
  }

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

  const candidates = Array.from(byId.values());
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
