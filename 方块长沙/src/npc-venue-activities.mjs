import { waterHeightAt } from './water-bodies.mjs';
import { scenicHeading } from './citizen-state.mjs';

export const VENUE_ACTIVITY_KINDS = Object.freeze(['fishing', 'stall_beckon', 'dining_linger']);
export const VENUE_ACTIVITY_PHASES = Object.freeze(['idle', 'entering', 'active', 'exiting', 'cooldown']);

export const VENUE_ACTIVITY_DEFAULTS = Object.freeze({
  entranceClearance: 2.2,
  minPathWidth: 1.6,
  probeInterval: 0.6,
  probeMoveDistance: 0.8,
  shoreBucketSize: 18,
  fishing: Object.freeze({
    minShoreDistance: 0.3,
    maxShoreDistance: 7.5,
    maxVerticalDelta: 3.6,
    maxOccupants: 2,
    chance: 0.42,
    enterDuration: Object.freeze([0.45, 0.70]),
    activeDuration: Object.freeze([8.0, 15.0]),
    exitDuration: Object.freeze([0.40, 0.65]),
    cooldownDuration: Object.freeze([10.0, 22.0]),
    pulseDuty: Object.freeze([0.16, 0.28]),
  }),
  stall_beckon: Object.freeze({
    minDistance: 0.7,
    maxDistance: 5.8,
    maxVerticalDelta: 2.2,
    maxOccupants: 1,
    chance: 0.28,
    enterDuration: Object.freeze([0.35, 0.55]),
    activeDuration: Object.freeze([5.5, 10.5]),
    exitDuration: Object.freeze([0.30, 0.50]),
    cooldownDuration: Object.freeze([12.0, 24.0]),
    pulseDuty: Object.freeze([0.32, 0.48]),
  }),
  dining_linger: Object.freeze({
    minDistance: 0.5,
    maxStoolDistance: 4.8,
    maxStallDistance: 6.2,
    maxShopDistance: 6.0,
    maxVerticalDelta: 2.4,
    maxOccupants: 3,
    chance: 0.38,
    enterDuration: Object.freeze([0.40, 0.65]),
    activeDuration: Object.freeze([6.5, 13.0]),
    exitDuration: Object.freeze([0.35, 0.55]),
    cooldownDuration: Object.freeze([9.0, 20.0]),
    pulseDuty: Object.freeze([0.26, 0.40]),
  }),
});

const STALL_ID_RE = /(tea|tofu|noodles|stall|vendor|market|snack|food|drink|milk)/i;
const STALL_EXCLUDE_RE = /(scooter|dock|neon|bench|fishing|bike)/i;
const FISHING_ID_RE = /(fishing|angler|pier-fish)/i;
const DINING_AMENITY_RE = /^(restaurant|fast_food|food_court|cafe|tea_house|bubble_tea|pub|bar|biergarten|ice_cream)$/;
const DINING_SHOP_RE = /^(tea|coffee|beverages|bubble_tea|drinks?|bakery|pastry|deli|food|confectionery|pasta)$/;
const DINING_NAME_RE = /粉馆|米粉|面馆|饭店|餐馆|餐厅|小吃|烧烤|龙虾|臭豆腐|糖油粑粑|火锅|湘菜|土菜|煲仔|酒家|酒楼|大排档|夜宵|茶颜|奶茶|茶饮|茶局|饮品|果茶|咖啡|noodle|restaurant|tea|cafe|coffee/i;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function hashVenueString(text) {
  let h = 0x811c9dc5;
  const str = String(text ?? '');
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function saltedUnit(seed, salt) {
  const mixed = Math.imul((seed ^ salt) >>> 0, 0x85ebca6b);
  const spread = Math.imul((mixed ^ (mixed >>> 13)) >>> 0, 0xc2b2ae35);
  return ((spread ^ (spread >>> 16)) >>> 0) / 4294967296;
}

function lerpRange(range, u) {
  return range[0] + (range[1] - range[0]) * clamp(u, 0, 1);
}

function iterEntries(entries) {
  if (!entries) return [];
  if (typeof entries.values === 'function') return [...entries.values()];
  if (Array.isArray(entries)) return entries;
  if (typeof entries[Symbol.iterator] === 'function') return [...entries];
  return [];
}

export function isChunkLoaded(entries, chunkKey) {
  if (!chunkKey || !entries) return false;
  if (typeof entries.has === 'function') return entries.has(chunkKey);
  for (const entry of iterEntries(entries)) {
    if (entry?.key === chunkKey) return true;
  }
  return false;
}

function pointInRing(x, z, ring) {
  if (!Array.isArray(ring) || ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    const ax = Array.isArray(a) ? a[0] : a.x;
    const az = Array.isArray(a) ? a[1] : a.z;
    const bx = Array.isArray(b) ? b[0] : b.x;
    const bz = Array.isArray(b) ? b[1] : b.z;
    if ((az > z) !== (bz > z) && x < ((bx - ax) * (z - az)) / (bz - az) + ax) {
      inside = !inside;
    }
  }
  return inside;
}

function pointInPolygonWithHoles(x, z, polygon, holes = []) {
  if (!pointInRing(x, z, polygon)) return false;
  for (const hole of holes ?? []) {
    if (pointInRing(x, z, hole)) return false;
  }
  return true;
}

function nearestEdgePoint(x, z, points, closed = false) {
  let best = { x: 0, z: 0, distance: Infinity };
  if (!Array.isArray(points) || points.length === 0) return best;
  if (points.length === 1) {
    const p = points[0];
    const px = Array.isArray(p) ? p[0] : p.x;
    const pz = Array.isArray(p) ? p[1] : p.z;
    return { x: px, z: pz, distance: Math.hypot(x - px, z - pz) };
  }
  const limit = points.length + (closed ? 1 : 0);
  for (let i = 1; i < limit; i++) {
    const a = points[i - 1];
    const b = points[i % points.length];
    const ax = Array.isArray(a) ? a[0] : a.x;
    const az = Array.isArray(a) ? a[1] : a.z;
    const bx = Array.isArray(b) ? b[0] : b.x;
    const bz = Array.isArray(b) ? b[1] : b.z;
    const dx = bx - ax, dz = bz - az;
    const lenSq = dx * dx + dz * dz;
    const t = lenSq > 1e-12 ? clamp(((x - ax) * dx + (z - az) * dz) / lenSq, 0, 1) : 0;
    const px = ax + t * dx, pz = az + t * dz;
    const distance = Math.hypot(x - px, z - pz);
    if (distance < best.distance) best = { x: px, z: pz, distance };
  }
  return best;
}

function safeWaterHeight(water, x, z, fallbackY) {
  try {
    const y = waterHeightAt(water, x, z);
    if (Number.isFinite(y)) return y;
  } catch {
    // Fall back to explicit level if water surface descriptor is partial.
  }
  if (Number.isFinite(water?.surface?.level)) return water.surface.level;
  if (Number.isFinite(water?.level)) return water.level;
  return fallbackY;
}

function isDiningBuilding(building) {
  if (!building) return false;
  const tags = building.tags ?? {};
  const amenity = String(tags.amenity ?? '').toLowerCase();
  const shop = String(tags.shop ?? '').toLowerCase();
  const label = `${building.name ?? ''} ${tags.brand ?? ''}`;
  return DINING_AMENITY_RE.test(amenity) || DINING_SHOP_RE.test(shop) || DINING_NAME_RE.test(label);
}

function isStallCollider(item) {
  if (!item || !Number.isFinite(item.x) || !Number.isFinite(item.z)) return false;
  if (item.venueKind === 'stall') return true;
  if (item.kind !== 'street-life') return false;
  const id = String(item.id ?? '');
  if (STALL_EXCLUDE_RE.test(id)) return false;
  return STALL_ID_RE.test(id);
}

function isFishingCollider(item) {
  if (!item || !Number.isFinite(item.x) || !Number.isFinite(item.z)) return false;
  if (item.venueKind === 'fishing') return true;
  if (item.kind !== 'street-life') return false;
  return FISHING_ID_RE.test(String(item.id ?? ''));
}

const entryVenueCache = new WeakMap();

function computePointsBbox(points) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const px = Array.isArray(p) ? p[0] : p.x;
    const pz = Array.isArray(p) ? p[1] : p.z;
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (pz < minZ) minZ = pz;
    if (pz > maxZ) maxZ = pz;
  }
  return { minX, maxX, minZ, maxZ };
}

function getEntryVenueIndex(entry) {
  const furnitureLen = entry.furniture?.length ?? 0;
  const buildingsLen = entry.buildings?.length ?? 0;
  const waterLen = entry.water?.length ?? 0;
  const connLen = entry.walkConnections?.length ?? 0;
  const cached = entryVenueCache.get(entry);
  if (
    cached &&
    cached.furnitureLen === furnitureLen &&
    cached.buildingsLen === buildingsLen &&
    cached.waterLen === waterLen &&
    cached.connLen === connLen
  ) {
    return cached;
  }
  const fishingItems = [];
  const stallItems = [];
  for (const item of entry.furniture ?? []) {
    if (isFishingCollider(item)) fishingItems.push(item);
    if (isStallCollider(item)) stallItems.push(item);
  }
  const diningBuildings = [];
  const entranceDoors = [];
  let doorMinX = Infinity, doorMaxX = -Infinity, doorMinZ = Infinity, doorMaxZ = -Infinity;
  for (const building of entry.buildings ?? []) {
    if (isDiningBuilding(building) && Array.isArray(building.polygon) && building.polygon.length >= 3) {
      const box = computePointsBbox(building.polygon);
      diningBuildings.push({ building, ...box });
    }
    if (Array.isArray(building?.entrances)) {
      for (const door of building.entrances) {
        const dx = door.x ?? door[0];
        const dz = door.z ?? door[1];
        if (!Number.isFinite(dx) || !Number.isFinite(dz)) continue;
        entranceDoors.push({ x: dx, z: dz, y: door.y });
        if (dx < doorMinX) doorMinX = dx;
        if (dx > doorMaxX) doorMaxX = dx;
        if (dz < doorMinZ) doorMinZ = dz;
        if (dz > doorMaxZ) doorMaxZ = dz;
      }
    }
  }
  const entranceConns = [];
  for (const conn of entry.walkConnections ?? []) {
    if (!conn || (conn.anchorRole !== 'entrance' && conn.kind !== 'public-approach')) continue;
    const pts = conn.points;
    if (!Array.isArray(pts) || pts.length === 0) continue;
    const box = computePointsBbox(pts);
    entranceConns.push({ pts, refY: pts[0]?.y, ...box });
  }
  const waterItems = [];
  for (const water of entry.water ?? []) {
    const hasPolygon = Array.isArray(water?.polygon) && water.polygon.length >= 3;
    const hasShoreLines = Array.isArray(water?.shoreLines) && water.shoreLines.length > 0;
    if (!hasPolygon && !hasShoreLines) continue;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    const expand = (pts) => {
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const px = Array.isArray(p) ? p[0] : p.x;
        const pz = Array.isArray(p) ? p[1] : p.z;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (pz < minZ) minZ = pz;
        if (pz > maxZ) maxZ = pz;
      }
    };
    if (hasPolygon) expand(water.polygon);
    if (hasShoreLines) {
      for (const line of water.shoreLines) {
        if (Array.isArray(line)) expand(line);
      }
    }
    waterItems.push({ water, hasPolygon, hasShoreLines, minX, maxX, minZ, maxZ });
  }
  const idx = {
    furnitureLen,
    buildingsLen,
    waterLen,
    connLen,
    fishingItems,
    stallItems,
    diningBuildings,
    entranceDoors,
    doorBox: { minX: doorMinX, maxX: doorMaxX, minZ: doorMinZ, maxZ: doorMaxZ },
    entranceConns,
    waterItems,
  };
  entryVenueCache.set(entry, idx);
  return idx;
}

export function isNearVenueEntrance(position, entries, clearance = VENUE_ACTIVITY_DEFAULTS.entranceClearance) {
  if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.z)) return false;
  const px = position.x, py = position.y, pz = position.z;
  const clearanceSq = clearance * clearance;
  const loaded = iterEntries(entries);
  for (const entry of loaded) {
    if (!entry) continue;
    const idx = getEntryVenueIndex(entry);
    for (const c of idx.entranceConns) {
      if (px < c.minX - clearance || px > c.maxX + clearance || pz < c.minZ - clearance || pz > c.maxZ + clearance) continue;
      const refY = Number.isFinite(c.refY) ? c.refY : py;
      if (Math.abs(py - refY) > 2.8) continue;
      const hit = nearestEdgePoint(px, pz, c.pts, false);
      if (hit.distance < clearance) return true;
    }
    if (idx.entranceDoors.length > 0) {
      const db = idx.doorBox;
      if (px >= db.minX - clearance && px <= db.maxX + clearance && pz >= db.minZ - clearance && pz <= db.maxZ + clearance) {
        for (const door of idx.entranceDoors) {
          const dx = door.x - px, dz = door.z - pz;
          if (dx * dx + dz * dz >= clearanceSq) continue;
          const refY = Number.isFinite(door.y) ? door.y : py;
          if (Math.abs(py - refY) <= 2.8) return true;
        }
      }
    }
  }
  return false;
}

function headingAwayFrom(position, origin, fallback = 0) {
  const dx = position.x - origin.x;
  const dz = position.z - origin.z;
  if (Math.hypot(dx, dz) < 0.05) return fallback;
  return Math.atan2(-dx, -dz);
}

export function detectVenueOpportunity({
  npc,
  position = npc?.root?.position,
  entries,
  road = npc?.road,
  context = {},
  seed = npc?.citizen?.profile?.seed ?? 0,
  cycle = npc?.venueActivity?.cycle ?? 0,
  activeCounts = null,
  options = VENUE_ACTIVITY_DEFAULTS,
} = {}) {
  if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.z)) return null;
  if (road?.tunnel) return null;
  if (Number.isFinite(npc?.pathWidth) && npc.pathWidth < (options.minPathWidth ?? VENUE_ACTIVITY_DEFAULTS.minPathWidth)) {
    return null;
  }

  const loaded = iterEntries(entries);
  if (!loaded.length) return null;

  const outdoorRain = context?.weather === 'rain' && (context?.shelter ?? 'outdoor') === 'outdoor';
  if (outdoorRain) return null;

  const clearance = options.entranceClearance ?? VENUE_ACTIVITY_DEFAULTS.entranceClearance;
  if (isNearVenueEntrance(position, loaded, clearance)) return null;

  const fishingCfg = options.fishing ?? VENUE_ACTIVITY_DEFAULTS.fishing;
  const stallCfg = options.stall_beckon ?? VENUE_ACTIVITY_DEFAULTS.stall_beckon;
  const diningCfg = options.dining_linger ?? VENUE_ACTIVITY_DEFAULTS.dining_linger;

  const candidates = [];
  const allowFishing = !road?.bridge && context?.weather !== 'rain';

  for (const entry of loaded) {
    if (!entry?.key) continue;
    const chunkKey = entry.key;
    const idx = getEntryVenueIndex(entry);

    // 1. Fishing spots from loaded water shorelines or explicit river-fishing furniture.
    if (allowFishing) {
      let bestWaterEdge = null;
      let bestWaterMeta = null;
      const maxShore = fishingCfg.maxShoreDistance;
      for (const wItem of idx.waterItems) {
        if (
          position.x < wItem.minX - maxShore || position.x > wItem.maxX + maxShore ||
          position.z < wItem.minZ - maxShore || position.z > wItem.maxZ + maxShore
        ) continue;
        const { water, hasPolygon, hasShoreLines } = wItem;
        if (hasPolygon && pointInPolygonWithHoles(position.x, position.z, water.polygon, water.holes)) continue;

        let edge = { x: 0, z: 0, distance: Infinity };
        if (hasShoreLines) {
          for (const line of water.shoreLines) {
            const hit = nearestEdgePoint(position.x, position.z, line, false);
            if (hit.distance < edge.distance) edge = hit;
          }
        }
        if (hasPolygon) {
          const polyHit = nearestEdgePoint(position.x, position.z, water.polygon, true);
          if (polyHit.distance < edge.distance) edge = polyHit;
          for (const hole of water.holes ?? []) {
            const holeHit = nearestEdgePoint(position.x, position.z, hole, true);
            if (holeHit.distance < edge.distance) edge = holeHit;
          }
        }

        if (edge.distance < fishingCfg.minShoreDistance || edge.distance > maxShore) continue;
        const waterY = safeWaterHeight(water, edge.x, edge.z, position.y);
        if (Math.abs(position.y - waterY) > fishingCfg.maxVerticalDelta) continue;
        if (!bestWaterEdge || edge.distance < bestWaterEdge.distance) {
          bestWaterEdge = edge;
          bestWaterMeta = water;
        }
      }

      if (bestWaterEdge && bestWaterMeta) {
        const bucket = options.shoreBucketSize ?? VENUE_ACTIVITY_DEFAULTS.shoreBucketSize;
        const bx = Math.floor(bestWaterEdge.x / bucket);
        const bz = Math.floor(bestWaterEdge.z / bucket);
        const sourceId = String(bestWaterMeta.sourceKey ?? bestWaterMeta.id ?? 'water');
        const venueId = `${chunkKey}:water:${sourceId}:${bx}_${bz}`;
        const heading = scenicHeading(position, bestWaterEdge);
        if (Number.isFinite(heading)) {
          candidates.push({
            kind: 'fishing',
            venueId,
            chunkKey,
            sourceKind: 'water-shore',
            sourceId,
            distance: bestWaterEdge.distance,
            target: { x: bestWaterEdge.x, z: bestWaterEdge.z },
            heading,
            maxOccupants: fishingCfg.maxOccupants,
            chance: fishingCfg.chance,
            priority: 1,
          });
        }
      }

      for (const item of idx.fishingItems) {
        const dist = Math.hypot(position.x - item.x, position.z - item.z);
        const itemY = Number.isFinite(item.minY) ? item.minY + 0.2 : position.y;
        if (dist < fishingCfg.minShoreDistance || dist > fishingCfg.maxShoreDistance) continue;
        if (Math.abs(position.y - itemY) > fishingCfg.maxVerticalDelta) continue;
        const target = bestWaterEdge ?? { x: item.x, z: item.z };
        const heading = scenicHeading(position, target) ?? 0;
        candidates.push({
          kind: 'fishing',
          venueId: `${chunkKey}:fishing:${item.id}`,
          chunkKey,
          sourceKind: 'fishing-spot',
          sourceId: String(item.id),
          distance: dist,
          target,
          heading,
          maxOccupants: fishingCfg.maxOccupants,
          chance: Math.min(0.65, fishingCfg.chance + 0.15),
          priority: 0,
        });
      }
    }

    // 2. Street-life stalls -> stall_beckon + dining_linger.
    for (const item of idx.stallItems) {
      const dist = Math.hypot(position.x - item.x, position.z - item.z);
      const itemY = Number.isFinite(item.minY) ? item.minY + 0.2 : position.y;
      if (Math.abs(position.y - itemY) > stallCfg.maxVerticalDelta) continue;

      if (dist >= stallCfg.minDistance && dist <= stallCfg.maxDistance) {
        candidates.push({
          kind: 'stall_beckon',
          venueId: `${chunkKey}:stall:${item.id}`,
          chunkKey,
          sourceKind: 'street-life-stall',
          sourceId: String(item.id),
          distance: dist,
          target: { x: item.x, z: item.z },
          heading: headingAwayFrom(position, item, 0),
          maxOccupants: stallCfg.maxOccupants,
          chance: stallCfg.chance,
          priority: 1,
        });
      }
      if (dist >= diningCfg.minDistance && dist <= diningCfg.maxStallDistance) {
        const heading = scenicHeading(position, { x: item.x, z: item.z });
        if (Number.isFinite(heading)) {
          candidates.push({
            kind: 'dining_linger',
            venueId: `${chunkKey}:dining:${item.id}`,
            chunkKey,
            sourceKind: 'street-life-stall',
            sourceId: String(item.id),
            distance: dist,
            target: { x: item.x, z: item.z },
            heading,
            maxOccupants: diningCfg.maxOccupants,
            chance: diningCfg.chance,
            priority: 2,
          });
        }
      }
    }

    // 3. Street-life stools -> dining_linger.
    for (const stool of entry.streetLifeStools ?? []) {
      if (!stool || !Number.isFinite(stool.x) || !Number.isFinite(stool.z)) continue;
      const dist = Math.hypot(position.x - stool.x, position.z - stool.z);
      const stoolY = Number.isFinite(stool.y) ? stool.y : position.y;
      if (dist < diningCfg.minDistance || dist > diningCfg.maxStoolDistance) continue;
      if (Math.abs(position.y - stoolY) > diningCfg.maxVerticalDelta) continue;
      const heading = scenicHeading(position, { x: stool.x, z: stool.z }) ?? (Number.isFinite(stool.yaw) ? stool.yaw : 0);
      const sourceId = String(stool.spotId ?? stool.id ?? 'stool');
      candidates.push({
        kind: 'dining_linger',
        venueId: `${chunkKey}:dining:${sourceId}`,
        chunkKey,
        sourceKind: 'street-life-stool',
        sourceId,
        distance: dist,
        target: { x: stool.x, z: stool.z },
        heading,
        maxOccupants: diningCfg.maxOccupants,
        chance: Math.min(0.6, diningCfg.chance + 0.1),
        priority: 1,
      });
    }

    // 4. Dining / tea-shop OSM buildings -> dining_linger.
    const maxShop = diningCfg.maxShopDistance;
    for (const bItem of idx.diningBuildings) {
      if (
        position.x < bItem.minX - maxShop || position.x > bItem.maxX + maxShop ||
        position.z < bItem.minZ - maxShop || position.z > bItem.maxZ + maxShop
      ) continue;
      const building = bItem.building;
      if (pointInPolygonWithHoles(position.x, position.z, building.polygon, building.holes)) continue;
      const edge = nearestEdgePoint(position.x, position.z, building.polygon, true);
      if (edge.distance < diningCfg.minDistance || edge.distance > maxShop) continue;
      const heading = scenicHeading(position, edge);
      if (!Number.isFinite(heading)) continue;
      const sourceId = String(building.sourceKey ?? building.id ?? 'shop');
      candidates.push({
        kind: 'dining_linger',
        venueId: `${chunkKey}:shop:${sourceId}`,
        chunkKey,
        sourceKind: 'dining-building',
        sourceId,
        distance: edge.distance,
        target: { x: edge.x, z: edge.z },
        heading,
        maxOccupants: diningCfg.maxOccupants,
        chance: diningCfg.chance,
        priority: 3,
      });
    }
  }

  if (!candidates.length) return null;

  // Deterministic preference & occupancy filtering.
  const preferBeckon = saltedUnit(seed, 313 + cycle * 17) < 0.35;
  candidates.sort((a, b) => {
    const aPref = a.kind === 'stall_beckon' && preferBeckon ? -0.5 : 0;
    const bPref = b.kind === 'stall_beckon' && preferBeckon ? -0.5 : 0;
    const scoreA = a.priority + aPref;
    const scoreB = b.priority + bPref;
    if (scoreA !== scoreB) return scoreA - scoreB;
    if (Math.abs(a.distance - b.distance) > 1e-6) return a.distance - b.distance;
    return a.venueId.localeCompare(b.venueId);
  });

  for (const candidate of candidates) {
    const slotKey = `${candidate.kind}:${candidate.venueId}`;
    const current = activeCounts?.get(slotKey) ?? 0;
    if (current < candidate.maxOccupants) {
      return candidate;
    }
  }
  return null;
}

export function createVenueActivityState() {
  return {
    state: 'idle',
    kind: null,
    venueId: null,
    chunkKey: null,
    sourceKind: null,
    sourceId: null,
    heading: null,
    elapsed: 0,
    duration: 0,
    phaseOffset: 0,
    cadence: 1,
    pulseDuty: 0.3,
    cooldownRemaining: 0,
    probeCooldown: 0,
    lastProbeX: NaN,
    lastProbeZ: NaN,
    interruptReason: null,
    cycle: 0,
    spatialRevision: null,
  };
}

export function isVenueActivityActive(activity) {
  return Boolean(activity && (activity.state === 'entering' || activity.state === 'active' || activity.state === 'exiting'));
}

export function buildVenueOccupancyMap(npcs) {
  const counts = new Map();
  for (const npc of npcs ?? []) {
    const act = npc?.venueActivity;
    if (!isVenueActivityActive(act) || !act.venueId || !act.kind) continue;
    const key = `${act.kind}:${act.venueId}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export function interruptNpcVenueActivity(npc, reason = 'interrupted', cooldownSeconds = 5) {
  if (!npc) return false;
  const act = npc.venueActivity;
  if (!act || !isVenueActivityActive(act)) {
    if (npc.root?.userData?._venueToyOwned) applyNpcVenueToyPose(npc, null);
    return false;
  }
  act.kind = null;
  act.venueId = null;
  act.chunkKey = null;
  act.sourceKind = null;
  act.sourceId = null;
  act.heading = null;
  act.elapsed = 0;
  act.duration = 0;
  act.interruptReason = reason;
  act.cycle += 1;
  if (cooldownSeconds > 0) {
    act.state = 'cooldown';
    act.cooldownRemaining = cooldownSeconds;
  } else {
    act.state = 'idle';
    act.cooldownRemaining = 0;
  }
  applyNpcVenueToyPose(npc, null);
  return true;
}

export function pruneUnloadedVenueActivities(npcs, entries) {
  let pruned = 0;
  for (const npc of npcs ?? []) {
    const act = npc?.venueActivity;
    if (!isVenueActivityActive(act)) continue;
    if (!isChunkLoaded(entries, act.chunkKey)) {
      interruptNpcVenueActivity(npc, 'chunk-unloaded', 0.5);
      pruned += 1;
    }
  }
  return pruned;
}

function getKindConfig(kind, options) {
  return options?.[kind] ?? VENUE_ACTIVITY_DEFAULTS[kind];
}

export function updateNpcVenueActivity({
  npc,
  id,
  dt = 0,
  context = {},
  entries,
  held = false,
  bell = null,
  spatialRevision = null,
  activeCounts = null,
  options = VENUE_ACTIVITY_DEFAULTS,
} = {}) {
  if (!npc) return { active: false, kind: null, state: 'idle', heading: null };
  const act = npc.venueActivity ?? (npc.venueActivity = createVenueActivityState());
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const position = npc.root?.position;
  const seed = (npc.citizen?.profile?.seed ?? hashVenueString(id ?? npc.name ?? 'npc')) >>> 0;

  if (npc.namedNpc) {
    interruptNpcVenueActivity(npc, 'named', 0);
    return { active: false, kind: null, state: act.state, heading: null };
  }

  // Interrupt active venue activities when higher-priority conditions arise.
  if (isVenueActivityActive(act)) {
    const outdoorRain = context?.weather === 'rain' && (context?.shelter ?? 'outdoor') === 'outdoor';
    if (held) {
      interruptNpcVenueActivity(npc, 'held', 3.5);
      return { active: false, kind: null, state: act.state, heading: null };
    }
    if (bell) {
      interruptNpcVenueActivity(npc, 'bell', 6.0);
      return { active: false, kind: null, state: act.state, heading: null };
    }
    if (!isChunkLoaded(entries, act.chunkKey)) {
      interruptNpcVenueActivity(npc, 'chunk-unloaded', 0.5);
      return { active: false, kind: null, state: act.state, heading: null };
    }
    if (act.kind === 'fishing' && context?.weather === 'rain') {
      interruptNpcVenueActivity(npc, 'rain', 5.0);
      return { active: false, kind: null, state: act.state, heading: null };
    }
    if (outdoorRain) {
      interruptNpcVenueActivity(npc, 'rain', 5.0);
      return { active: false, kind: null, state: act.state, heading: null };
    }
    if (spatialRevision !== null && act.spatialRevision !== spatialRevision) {
      act.spatialRevision = spatialRevision;
      if (isNearVenueEntrance(position, entries, options.entranceClearance ?? VENUE_ACTIVITY_DEFAULTS.entranceClearance)) {
        interruptNpcVenueActivity(npc, 'entrance', 4.0);
        return { active: false, kind: null, state: act.state, heading: null };
      }
    }

    // Advance entering -> active -> exiting -> cooldown.
    if (safeDt > 0) {
      act.elapsed += safeDt;
      if (act.elapsed >= act.duration) {
        const cfg = getKindConfig(act.kind, options);
        const venueHash = hashVenueString(act.venueId);
        if (act.state === 'entering') {
          act.state = 'active';
          act.elapsed = 0;
          act.duration = lerpRange(cfg.activeDuration, saltedUnit(seed, 1009 ^ venueHash ^ (act.cycle * 53)));
        } else if (act.state === 'active') {
          act.state = 'exiting';
          act.elapsed = 0;
          act.duration = lerpRange(cfg.exitDuration, saltedUnit(seed, 1301 ^ venueHash ^ (act.cycle * 59)));
        } else if (act.state === 'exiting') {
          const cool = lerpRange(cfg.cooldownDuration, saltedUnit(seed, 1607 ^ venueHash ^ (act.cycle * 61)));
          act.state = 'cooldown';
          act.cooldownRemaining = cool;
          act.kind = null;
          act.venueId = null;
          act.chunkKey = null;
          act.sourceKind = null;
          act.sourceId = null;
          act.heading = null;
          act.elapsed = 0;
          act.duration = 0;
          act.interruptReason = null;
          act.cycle += 1;
          return { active: false, kind: null, state: act.state, heading: null };
        }
      }
    }

    return { active: true, kind: act.kind, state: act.state, heading: act.heading };
  }

  // Cooldown phase.
  if (act.state === 'cooldown') {
    if (safeDt > 0) {
      act.cooldownRemaining -= safeDt;
      if (act.cooldownRemaining <= 0) {
        act.state = 'idle';
        act.cooldownRemaining = 0;
      }
    }
    return { active: false, kind: null, state: act.state, heading: null };
  }

  // Idle phase: do not trigger during spawn (dt===0), held interactions, or bell reaction.
  if (safeDt <= 0 || held || bell) {
    return { active: false, kind: null, state: 'idle', heading: null };
  }

  const movedSinceProbe = !Number.isFinite(act.lastProbeX) ||
    Math.hypot(position.x - act.lastProbeX, position.z - act.lastProbeZ) >= (options.probeMoveDistance ?? VENUE_ACTIVITY_DEFAULTS.probeMoveDistance);
  const revisionChanged = spatialRevision !== null && act.spatialRevision !== spatialRevision;
  act.probeCooldown = Math.max(0, act.probeCooldown - safeDt);

  if (!movedSinceProbe && !revisionChanged && act.probeCooldown > 0) {
    return { active: false, kind: null, state: 'idle', heading: null };
  }

  act.lastProbeX = position.x;
  act.lastProbeZ = position.z;
  act.spatialRevision = spatialRevision;
  act.probeCooldown = options.probeInterval ?? VENUE_ACTIVITY_DEFAULTS.probeInterval;

  const opportunity = detectVenueOpportunity({
    npc,
    position,
    entries,
    road: npc.road,
    context,
    seed,
    cycle: act.cycle,
    activeCounts,
    options,
  });

  if (!opportunity) {
    return { active: false, kind: null, state: 'idle', heading: null };
  }

  const venueHash = hashVenueString(opportunity.venueId);
  const roll = saltedUnit(seed, (701 + act.cycle * 37) ^ venueHash);
  if (roll >= opportunity.chance) {
    // Deterministic skip: let pedestrian walk past without re-rolling every frame.
    act.state = 'cooldown';
    act.cooldownRemaining = 3.0 + saltedUnit(seed, (881 + act.cycle * 41) ^ venueHash) * 3.0;
    act.cycle += 1;
    return { active: false, kind: null, state: act.state, heading: null };
  }

  const cfg = getKindConfig(opportunity.kind, options);
  act.state = 'entering';
  act.kind = opportunity.kind;
  act.venueId = opportunity.venueId;
  act.chunkKey = opportunity.chunkKey;
  act.sourceKind = opportunity.sourceKind;
  act.sourceId = opportunity.sourceId;
  act.heading = opportunity.heading;
  act.elapsed = 0;
  act.duration = lerpRange(cfg.enterDuration, saltedUnit(seed, (1013 + act.cycle * 43) ^ venueHash));
  act.phaseOffset = saltedUnit(seed, (1217 + act.cycle * 47) ^ venueHash) * Math.PI * 2;
  act.cadence = 0.78 + saltedUnit(seed, (1423 + act.cycle * 53) ^ venueHash) * 0.5;
  act.pulseDuty = lerpRange(cfg.pulseDuty, saltedUnit(seed, (1543 + act.cycle * 59) ^ venueHash));
  act.interruptReason = null;

  if (activeCounts) {
    const slotKey = `${act.kind}:${act.venueId}`;
    activeCounts.set(slotKey, (activeCounts.get(slotKey) ?? 0) + 1);
  }

  return { active: true, kind: act.kind, state: act.state, heading: act.heading };
}

export function resolveNpcVenuePose(npc, { reducedMotion = false } = {}) {
  const act = npc?.venueActivity;
  if (!isVenueActivityActive(act)) return null;

  const localPhase = act.elapsed * act.cadence + act.phaseOffset;
  const twoPi = Math.PI * 2;
  const waveUnit = (((localPhase % twoPi) + twoPi) % twoPi) / twoPi;

  if (act.state === 'entering' || act.state === 'exiting') {
    const toyHand = act.kind === 'fishing' && act.state === 'entering';
    const gesture = `${act.kind}:${act.state}`;
    return {
      kind: act.kind,
      state: act.state,
      mode: 'idle',
      polish: !reducedMotion,
      phase: localPhase,
      toyPose: null,
      toyHand,
      gesture,
      signature: `${gesture}:${toyHand ? 1 : 0}`,
    };
  }

  if (act.kind === 'fishing') {
    const tug = !reducedMotion && waveUnit < act.pulseDuty;
    const progress = tug ? waveUnit / Math.max(1e-4, act.pulseDuty) : 0;
    const toyPose = tug ? { kind: 'gift', progress } : null;
    const gesture = tug ? 'fishing:tug' : 'fishing:hold';
    return {
      kind: act.kind,
      state: act.state,
      mode: 'idle',
      polish: !reducedMotion,
      phase: localPhase,
      toyPose,
      toyHand: true,
      gesture,
      signature: `${gesture}:${tug ? Math.floor(progress * 8) : 0}`,
    };
  }

  if (act.kind === 'stall_beckon') {
    const waving = !reducedMotion && waveUnit < act.pulseDuty;
    const mode = waving ? 'wave' : 'idle';
    const gesture = waving ? 'stall_beckon:wave' : 'stall_beckon:watch';
    return {
      kind: act.kind,
      state: act.state,
      mode,
      polish: !reducedMotion && !waving,
      phase: localPhase,
      toyPose: null,
      toyHand: false,
      gesture,
      signature: `${gesture}:${waving ? Math.floor(waveUnit * 12) : 0}`,
    };
  }

  // dining_linger
  const sipping = !reducedMotion && waveUnit < act.pulseDuty;
  const nodding = !reducedMotion && !sipping && waveUnit >= 0.58 && waveUnit < 0.72;
  let toyPose = null;
  let gesture = 'dining_linger:rest';
  if (sipping) {
    const progress = waveUnit / Math.max(1e-4, act.pulseDuty);
    toyPose = { kind: 'sip', progress };
    gesture = 'dining_linger:sip';
  } else if (nodding) {
    const progress = (waveUnit - 0.58) / 0.14;
    toyPose = { kind: 'nod', progress };
    gesture = 'dining_linger:nod';
  }
  return {
    kind: act.kind,
    state: act.state,
    mode: 'idle',
    polish: !reducedMotion,
    phase: localPhase,
    toyPose,
    toyHand: true,
    gesture,
    signature: `${gesture}:${toyPose ? Math.floor(toyPose.progress * 8) : 0}`,
  };
}

export function applyNpcVenueToyPose(npc, venuePose) {
  const userData = npc?.root?.userData;
  if (!userData) return;
  if (!venuePose) {
    if (userData._venueToyOwned) {
      userData.streetToyPose = null;
      userData.streetToyHand = false;
      userData._venueToyOwned = false;
    }
    userData.venueActivity = null;
    return;
  }
  userData.streetToyPose = venuePose.toyPose;
  userData.streetToyHand = Boolean(venuePose.toyHand);
  userData._venueToyOwned = true;
  const act = npc.venueActivity;
  userData.venueActivity = {
    kind: act.kind,
    state: act.state,
    venueId: act.venueId,
    chunkKey: act.chunkKey,
    sourceKind: act.sourceKind,
    sourceId: act.sourceId,
    gesture: venuePose.gesture,
  };
}
