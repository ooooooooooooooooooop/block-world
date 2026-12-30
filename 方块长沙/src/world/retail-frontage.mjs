/**
 * Stable building entrance records and facade anchors for retail / commercial venues.
 *
 * Pure ES module (zero repository imports -> zero circular dependency risk, no DOM).
 *
 * Guarantees:
 * - Entrance position and outward normal depend ONLY on building outer wall
 *   geometry, nearby road/walkability context, and explicit OSM entrance nodes.
 *   They NEVER read `player.yaw` or any caller view orientation.
 * - Honest provenance:
 *   - `basis: 'osm-entrance'` is used ONLY when an explicit entrance node/coordinate
 *     record is supplied (e.g. OSM `entrance=*` node). `estimated: false`.
 *   - Otherwise `basis: 'facade-road-derived'`, `estimated: true` — clearly marked
 *     as a geometric/road-proximity estimate, never as measured GPS (`surveyGrade: false`).
 * - Deterministic: identical inputs (even with reversed polygon winding) produce
 *   identical door centre, outward normal, and yaw.
 */

export const RETAIL_FRONTAGE_VERSION = 'retail-frontage-v1';

export const ENTRANCE_BASIS = Object.freeze({
  OSM_ENTRANCE: 'osm-entrance',
  FACADE_ROAD_DERIVED: 'facade-road-derived',
});

const DEFAULT_STAND_OFF_M = 1.5;
const DEFAULT_INSIDE_INSET_M = 1.2;
const DEFAULT_MAX_ROAD_DIST_M = 160;
const NON_WALKABLE_ROAD_KINDS = new Set(['motorway', 'trunk', 'motorway_link', 'trunk_link']);

const PEDESTRIAN_ONLY_ROAD_KINDS = new Set([
  'footway', 'pedestrian', 'path', 'steps', 'cycleway', 'sidewalk', 'walkway', 'corridor', 'bridleway',
]);
const EXIT_OFFSETS_M = [1.8, 2.2, 2.6, 3, 3.5, 4, 4.5, 5];

function finite(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function round4(value) {
  return Math.round(value * 10000) / 10000;
}

function normalizePolygonPoints(raw, isRoad = false) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const pt of raw) {
    if (!pt) continue;
    const x = Array.isArray(pt) ? finite(pt[0]) : finite(pt.x);
    const z = Array.isArray(pt)
      ? (isRoad && pt.length >= 3 ? finite(pt[2]) : finite(pt[1]))
      : finite(pt.z ?? pt.y);
    if (x === null || z === null) continue;
    const prev = out.length > 0 ? out[out.length - 1] : null;
    if (prev && Math.hypot(prev.x - x, prev.z - z) < 1e-6) continue;
    out.push({ x, z });
  }
  if (out.length >= 2) {
    const first = out[0];
    const last = out[out.length - 1];
    if (Math.hypot(first.x - last.x, first.z - last.z) < 1e-6) out.pop();
  }
  return out;
}

function signedArea2(poly) {
  let sum = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    sum += poly[j].x * poly[i].z - poly[i].x * poly[j].z;
  }
  return sum;
}

function isPointInNormalizedPolygon2D(x, z, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x, zi = pts[i].z, xj = pts[j].x, zj = pts[j].z;
    const intersect = ((zi > z) !== (zj > z)) && (x < ((xj - xi) * (z - zi)) / (zj - zi) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

export function isPointInPolygon2D(x, z, polygon) {
  if (!Array.isArray(polygon) || polygon.length < 3) return false;
  const pts = normalizePolygonPoints(polygon, false);
  return isPointInNormalizedPolygon2D(x, z, pts);
}

function closestPointOnSegment(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-12) return { x: ax, z: az, t: 0 };
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq));
  return { x: ax + t * dx, z: az + t * dz, t };
}

const SPATIAL_CELL_M = 64;
const ROAD_INDEX_CACHE = new WeakMap();
const BUILDING_INDEX_CACHE = new WeakMap();

function buildSpatialGrid(items, cellSize = SPATIAL_CELL_M) {
  const rows = new Map();
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const left = Math.floor(it.minX / cellSize);
    const right = Math.floor(it.maxX / cellSize);
    const top = Math.floor(it.minZ / cellSize);
    const bottom = Math.floor(it.maxZ / cellSize);
    for (let gz = top; gz <= bottom; gz++) {
      let row = rows.get(gz);
      if (!row) {
        row = new Map();
        rows.set(gz, row);
      }
      for (let gx = left; gx <= right; gx++) {
        let cell = row.get(gx);
        if (!cell) {
          cell = [];
          row.set(gx, cell);
        }
        cell.push(i);
      }
    }
  }
  return {
    rows,
    cellSize,
    seenStamp: new Uint32Array(items.length),
    stamp: 0,
  };
}

function nextGridStamp(grid) {
  let stamp = (grid.stamp + 1) >>> 0;
  if (stamp === 0) {
    grid.seenStamp.fill(0);
    stamp = 1;
  }
  grid.stamp = stamp;
  return stamp;
}

function normalizeRoads(roads) {
  const segments = [];
  const list = Array.isArray(roads) ? roads : [];
  let hasWalkable = false, maxCarriagewayHalfWidth = 0;
  for (let r = 0; r < list.length; r++) {
    const road = list[r];
    if (!road || typeof road !== 'object') continue;
    const pts = normalizePolygonPoints(road.points ?? road.polygon ?? road.path, true);
    if (pts.length < 2) continue;
    const highway = String(road.sourceTags?.highway ?? road.kind ?? '').toLowerCase();
    const walkable = road.walkable !== false && !NON_WALKABLE_ROAD_KINDS.has(highway);
    const isCarriageway = !PEDESTRIAN_ONLY_ROAD_KINDS.has(highway);
    if (walkable) hasWalkable = true;
    const width = Number.isFinite(Number(road.width)) ? Number(road.width) : 6;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      if (Math.hypot(b.x - a.x, b.z - a.z) < 1e-6) continue;
      if (isCarriageway) maxCarriagewayHalfWidth = Math.max(maxCarriagewayHalfWidth, width * 0.5);
      segments.push({
        ax: a.x, az: a.z, bx: b.x, bz: b.z,
        minX: a.x < b.x ? a.x : b.x,
        maxX: a.x > b.x ? a.x : b.x,
        minZ: a.z < b.z ? a.z : b.z,
        maxZ: a.z > b.z ? a.z : b.z,
        roadId: road.id != null ? String(road.id) : null,
        kind: road.kind ?? highway ?? null,
        walkable, isCarriageway,
        halfWidth: width * 0.5,
      });
    }
  }
  return { segments, hasWalkable, maxCarriagewayHalfWidth };
}

function getRoadIndex(roads) {
  if (!Array.isArray(roads) || roads.length === 0) return null;
  const cached = ROAD_INDEX_CACHE.get(roads);
  if (cached && cached.length === roads.length && cached.first === roads[0] && cached.last === roads[roads.length - 1]) {
    return cached;
  }
  const { segments, hasWalkable, maxCarriagewayHalfWidth } = normalizeRoads(roads);
  const entry = {
    length: roads.length,
    first: roads[0],
    last: roads[roads.length - 1],
    segments,
    hasWalkable, maxCarriagewayHalfWidth,
    grid: segments.length > 0 ? buildSpatialGrid(segments, SPATIAL_CELL_M) : null,
  };
  ROAD_INDEX_CACHE.set(roads, entry);
  return entry;
}

function getBuildingIndex(buildings) {
  if (!Array.isArray(buildings) || buildings.length === 0) return null;
  const cached = BUILDING_INDEX_CACHE.get(buildings);
  if (cached && cached.length === buildings.length && cached.first === buildings[0] && cached.last === buildings[buildings.length - 1]) {
    return cached;
  }
  const items = [];
  for (let i = 0; i < buildings.length; i++) {
    const nb = buildings[i];
    if (!nb || typeof nb !== 'object') continue;
    const nbPoly = normalizePolygonPoints(nb.polygon, false);
    if (nbPoly.length < 3) continue;
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (let k = 0; k < nbPoly.length; k++) {
      const p = nbPoly[k];
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    items.push({
      ref: nb,
      id: nb.id != null ? String(nb.id) : null,
      sourceKey: nb.sourceKey ?? nb.assetSource?.key ?? null,
      poly: nbPoly,
      minX,
      minZ,
      maxX,
      maxZ,
    });
  }
  const entry = {
    length: buildings.length,
    first: buildings[0],
    last: buildings[buildings.length - 1],
    items,
    grid: items.length > 0 ? buildSpatialGrid(items, SPATIAL_CELL_M) : null,
  };
  BUILDING_INDEX_CACHE.set(buildings, entry);
  return entry;
}

// Query the whole corridor once. Different carriageways can cover different samples.
function isExitCorridorBlockedByCarriageway(wx, wz, nx, nz, roadIndex) {
  if (!roadIndex?.grid) return false;
  const { grid, segments, maxCarriagewayHalfWidth: pad } = roadIndex;
  const { rows, cellSize, seenStamp } = grid;
  const first = EXIT_OFFSETS_M[0], last = EXIT_OFFSETS_M.at(-1);
  const x0 = wx + nx * first, x1 = wx + nx * last;
  const z0 = wz + nz * first, z1 = wz + nz * last;
  const left = Math.floor((Math.min(x0, x1) - pad) / cellSize);
  const right = Math.floor((Math.max(x0, x1) + pad) / cellSize);
  const top = Math.floor((Math.min(z0, z1) - pad) / cellSize);
  const bottom = Math.floor((Math.max(z0, z1) + pad) / cellSize);
  const stamp = nextGridStamp(grid);
  let remaining = (1 << EXIT_OFFSETS_M.length) - 1;
  for (let gz = top; gz <= bottom; gz++) {
    const row = rows.get(gz);
    if (!row) continue;
    for (let gx = left; gx <= right; gx++) {
      const cell = row.get(gx);
      if (!cell) continue;
      for (const idx of cell) {
        if (seenStamp[idx] === stamp) continue;
        seenStamp[idx] = stamp;
        const s = segments[idx];
        if (!s.isCarriageway || s.maxX + s.halfWidth < Math.min(x0, x1) ||
            s.minX - s.halfWidth > Math.max(x0, x1) || s.maxZ + s.halfWidth < Math.min(z0, z1) ||
            s.minZ - s.halfWidth > Math.max(z0, z1)) continue;
        for (let i = 0; i < EXIT_OFFSETS_M.length; i++) {
          if (!(remaining & (1 << i))) continue;
          const x = wx + nx * EXIT_OFFSETS_M[i], z = wz + nz * EXIT_OFFSETS_M[i];
          const c = closestPointOnSegment(x, z, s.ax, s.az, s.bx, s.bz);
          if (Math.hypot(x - c.x, z - c.z) <= s.halfWidth) remaining &= ~(1 << i);
        }
        if (!remaining) return true;
      }
    }
  }
  return false;
}

function nearestRoadInRadius(px, pz, roadIndex, radius, preferWalkable) {
  const { segments, grid } = roadIndex;
  const { rows, cellSize, seenStamp } = grid;
  const stamp = nextGridStamp(grid);
  const loX = px - radius, hiX = px + radius;
  const loZ = pz - radius, hiZ = pz + radius;
  const left = Math.floor(loX / cellSize);
  const right = Math.floor(hiX / cellSize);
  const top = Math.floor(loZ / cellSize);
  const bottom = Math.floor(hiZ / cellSize);

  let best = null;
  let bestDist = Infinity;
  let bestPtX = 0;
  let bestPtZ = 0;

  for (let gz = top; gz <= bottom; gz++) {
    const row = rows.get(gz);
    if (!row) continue;
    for (let gx = left; gx <= right; gx++) {
      const cell = row.get(gx);
      if (!cell) continue;
      for (let k = 0; k < cell.length; k++) {
        const idx = cell[k];
        if (seenStamp[idx] === stamp) continue;
        seenStamp[idx] = stamp;
        const s = segments[idx];
        if (preferWalkable && !s.walkable) continue;
        if (s.maxX < loX || s.minX > hiX || s.maxZ < loZ || s.minZ > hiZ) continue;
        const c = closestPointOnSegment(px, pz, s.ax, s.az, s.bx, s.bz);
        const d = Math.hypot(px - c.x, pz - c.z);
        const better = best === null || d < bestDist - 1e-6
          || (Math.abs(d - bestDist) <= 1e-6 && (s.ax < best.ax - 1e-6 || (Math.abs(s.ax - best.ax) <= 1e-6 && s.az < best.az - 1e-6)));
        if (better) {
          bestDist = d;
          best = s;
          bestPtX = c.x;
          bestPtZ = c.z;
        }
      }
    }
  }
  return best ? { ...best, pointX: bestPtX, pointZ: bestPtZ, distanceM: bestDist } : null;
}

function nearestRoadInfo(px, pz, roadIndex, preferWalkable = true, maxDist = Infinity) {
  if (!roadIndex || roadIndex.segments.length === 0) return null;
  if (preferWalkable && !roadIndex.hasWalkable) return null;

  const cap = Number.isFinite(maxDist) ? Math.max(0, maxDist) : Infinity;

  if (roadIndex.grid) {
    const r1 = cap < 48 ? cap + 1e-4 : 48;
    const hit1 = nearestRoadInRadius(px, pz, roadIndex, r1, preferWalkable);
    if (hit1 && hit1.distanceM <= r1 - 1e-5) return hit1;
    if (cap <= 48) return hit1;

    const r2 = cap < 160 ? cap + 1e-4 : 160 + 1e-4;
    const hit2 = nearestRoadInRadius(px, pz, roadIndex, r2, preferWalkable);
    if (hit2 && hit2.distanceM <= r2 - 1e-5) return hit2;
    if (cap <= 160) return hit2;
  }

  const segments = roadIndex.segments;
  let best = null;
  let bestDist = Infinity;
  let bestPtX = 0;
  let bestPtZ = 0;
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    if (preferWalkable && !s.walkable) continue;
    const c = closestPointOnSegment(px, pz, s.ax, s.az, s.bx, s.bz);
    const d = Math.hypot(px - c.x, pz - c.z);
    // Tie-break deterministically by segment coordinates (input-order independent).
    const better = best === null || d < bestDist - 1e-6
      || (Math.abs(d - bestDist) <= 1e-6 && (s.ax < best.ax - 1e-6 || (Math.abs(s.ax - best.ax) <= 1e-6 && s.az < best.az - 1e-6)));
    if (better) {
      bestDist = d;
      best = s;
      bestPtX = c.x;
      bestPtZ = c.z;
    }
  }
  return best ? { ...best, pointX: bestPtX, pointZ: bestPtZ, distanceM: bestDist } : null;
}

function blockedByNeighborsPenalty(neighborIndex, building, selfId, selfSourceKey, ox, oz, ix, iz) {
  if (!neighborIndex || !neighborIndex.grid) return 0;
  const { items, grid } = neighborIndex;
  const { rows, cellSize, seenStamp } = grid;
  const stamp = nextGridStamp(grid);
  const loX = ox < ix ? ox : ix;
  const hiX = ox > ix ? ox : ix;
  const loZ = oz < iz ? oz : iz;
  const hiZ = oz > iz ? oz : iz;
  const left = Math.floor(loX / cellSize);
  const right = Math.floor(hiX / cellSize);
  const top = Math.floor(loZ / cellSize);
  const bottom = Math.floor(hiZ / cellSize);

  let penalty = 0;
  for (let gz = top; gz <= bottom; gz++) {
    const row = rows.get(gz);
    if (!row) continue;
    for (let gx = left; gx <= right; gx++) {
      const cell = row.get(gx);
      if (!cell) continue;
      for (let k = 0; k < cell.length; k++) {
        const idx = cell[k];
        if (seenStamp[idx] === stamp) continue;
        seenStamp[idx] = stamp;
        const nb = items[idx];
        if (nb.ref === building) continue;
        if ((selfId && nb.id === selfId) || (selfSourceKey && nb.sourceKey === selfSourceKey)) continue;
        const hitOut = ox >= nb.minX && ox <= nb.maxX && oz >= nb.minZ && oz <= nb.maxZ
          && isPointInNormalizedPolygon2D(ox, oz, nb.poly);
        if (hitOut) {
          penalty += 500;
          continue;
        }
        const hitIn = ix >= nb.minX && ix <= nb.maxX && iz >= nb.minZ && iz <= nb.maxZ
          && isPointInNormalizedPolygon2D(ix, iz, nb.poly);
        if (hitIn) penalty += 500;
      }
    }
  }
  return penalty;
}

function canonicalEdge(a, b, nx, nz, lengthM) {
  // Order endpoints lexicographically so winding order never changes output shape.
  const firstIsA = a.x < b.x - 1e-9 || (Math.abs(a.x - b.x) <= 1e-9 && a.z <= b.z);
  const p0 = firstIsA ? a : b;
  const p1 = firstIsA ? b : a;
  return Object.freeze({
    a: Object.freeze({ x: round4(p0.x), z: round4(p0.z) }),
    b: Object.freeze({ x: round4(p1.x), z: round4(p1.z) }),
    startRatio: 0,
    lengthM: round4(lengthM),
    normal: Object.freeze({ x: round4(nx), z: round4(nz) }),
  });
}

function buildRecordFromWallPoint({
  building,
  wallPoint,
  outwardNormal,
  edgeA,
  edgeB,
  lengthM,
  ratio,
  basis,
  estimated,
  positionSource,
  confidence,
  roadInfo,
  standOffM,
  insideInsetM,
  baseElevationM,
  extraNotesZh,
}) {
  const nx = outwardNormal.x, nz = outwardNormal.z;
  const nxLen = Math.hypot(nx, nz) || 1;
  const ux = nx / nxLen, uz = nz / nxLen;
  const yaw = Math.atan2(ux, uz); // local +Z = (sin(yaw), cos(yaw)) = outward normal

  const wx = round4(wallPoint.x), wz = round4(wallPoint.z);
  const y = Number.isFinite(baseElevationM) ? round4(baseElevationM) : null;
  const doorCenter = Object.freeze({ x: wx, y, z: wz });
  const outsidePoint = Object.freeze({ x: round4(wx + ux * standOffM), y, z: round4(wz + uz * standOffM) });
  const insidePoint = Object.freeze({ x: round4(wx - ux * insideInsetM), y, z: round4(wz - uz * insideInsetM) });

  const sourceKey = typeof building?.sourceKey === 'string' ? building.sourceKey
    : (typeof building?.assetSource?.key === 'string' ? building.assetSource.key : null);
  const buildingId = building?.id !== undefined && building?.id !== null ? String(building.id) : null;

  const noteZh = extraNotesZh
    ?? (estimated
      ? '门位由建筑外墙轮廓与邻近道路/步行可达性几何推算（估算，非实测 GPS）；与玩家朝向无关，重复计算结果一致。'
      : '门位取自显式 OSM entrance 入口节点/坐标（OSM 地图标绘，非测绘级 GPS 实测精度）。');

  return Object.freeze({
    version: RETAIL_FRONTAGE_VERSION,
    buildingId,
    sourceKey,
    basis,
    estimated,
    isEstimate: estimated,
    positionSource,
    measuredGps: false,
    surveyGrade: false,
    confidence: Math.round(Math.max(0, Math.min(1, confidence)) * 1000) / 1000,
    doorCenter,
    wallPoint: doorCenter,
    outsidePoint,
    insidePoint,
    normal: Object.freeze({ x: round4(ux), z: round4(uz) }),
    outwardNormal: Object.freeze({ x: round4(ux), z: round4(uz) }),
    yaw: round4(yaw),
    ratio: Math.round(ratio * 10000) / 10000,
    edge: canonicalEdge(edgeA, edgeB, ux, uz, lengthM),
    localTransform: Object.freeze({
      origin: doorCenter,
      yaw: round4(yaw),
      tangentX: Object.freeze({ x: round4(uz), z: round4(-ux) }),
      outwardZ: Object.freeze({ x: round4(ux), z: round4(uz) }),
    }),
    road: roadInfo
      ? Object.freeze({
          id: roadInfo.roadId,
          kind: roadInfo.kind,
          walkable: roadInfo.walkable,
          distanceM: Math.round(roadInfo.distanceM * 100) / 100,
          nearestPoint: Object.freeze({ x: round4(roadInfo.pointX), z: round4(roadInfo.pointZ) }),
        })
      : null,
    provenance: Object.freeze({
      basis,
      estimated,
      measuredGps: false,
      surveyGrade: false,
      noteZh,
    }),
  });
}

function extractExplicitEntrancePoints(building, options) {
  const rawList = [];
  const pushAll = (src) => {
    if (!src) return;
    if (Array.isArray(src)) {
      for (const item of src) pushOne(item);
    } else {
      pushOne(src);
    }
  };
  const pushOne = (item) => {
    if (!item || typeof item !== 'object') return;
    if (item.entrance === 'no' || item.tags?.entrance === 'no') return;
    const x = finite(item.x ?? item.lon ?? item.position?.x ?? item.coordinates?.[0]);
    const z = finite(item.z ?? item.position?.z ?? item.coordinates?.[1]);
    if (x !== null && z !== null) rawList.push({ x, z, raw: item });
  };

  pushAll(options.osmEntrances);
  pushAll(options.entranceNodes);
  pushAll(building?.entranceNodes);
  pushAll(building?.entrances);
  if (building?.entrancePoint) pushOne(building.entrancePoint);
  if (building?.entrance && typeof building.entrance === 'object') pushOne(building.entrance);

  // Sort deterministically by coordinate so input array order cannot change selection.
  rawList.sort((a, b) => (a.x - b.x) || (a.z - b.z));
  return rawList;
}

/**
 * Resolve a stable entrance record for a building.
 *
 * Signature: `computeBuildingEntrance(building, options?)`
 * or `computeBuildingEntrance({ building, roads, osmEntrances, ... })`.
 */
export function computeBuildingEntrance(buildingOrOptions = {}, maybeOptions = {}) {
  const isEnvelope = buildingOrOptions
    && typeof buildingOrOptions === 'object'
    && buildingOrOptions.building
    && typeof buildingOrOptions.building === 'object'
    && !Array.isArray(buildingOrOptions.polygon);
  const building = isEnvelope ? buildingOrOptions.building : buildingOrOptions;
  const options = isEnvelope ? { ...buildingOrOptions, ...maybeOptions, building: undefined } : (maybeOptions || {});

  const poly = normalizePolygonPoints(building?.polygon ?? building?.footprint?.polygon ?? building?.sourceFootprint?.polygon, false);
  const standOffM = Number.isFinite(Number(options.standOffM)) ? Number(options.standOffM) : DEFAULT_STAND_OFF_M;
  const insideInsetM = Number.isFinite(Number(options.insideInsetM)) ? Number(options.insideInsetM) : DEFAULT_INSIDE_INSET_M;
  const baseElevationM = finite(building?.baseDatum?.elevation ?? building?.elevation ?? building?.groundY ?? options.baseElevationM);
  const maxRoadDistM = Number.isFinite(Number(options.maxRoadDistanceM)) ? Number(options.maxRoadDistanceM) : DEFAULT_MAX_ROAD_DIST_M;

  const explicitPoints = extractExplicitEntrancePoints(building, options);
  const roadIndex = getRoadIndex(options.roads);
  const walkableAt = typeof options.walkableAt === 'function' ? options.walkableAt : null;

  // Neighbour polygons to avoid placing a derived entrance inside an adjacent building.
  const neighborList = options.buildings ?? options.neighborBuildings ?? null;
  const neighborIndex = getBuildingIndex(neighborList);
  const selfId = building?.id != null ? String(building.id) : null;
  const selfSourceKey = building?.sourceKey ?? building?.assetSource?.key ?? null;

  // ---- Path A: explicit OSM entrance node(s) -> basis 'osm-entrance' ----
  if (explicitPoints.length > 0 && poly.length >= 3) {
    const area2 = signedArea2(poly);
    const outSign = area2 >= 0 ? 1 : -1;
    let bestChoice = null;
    for (const ep of explicitPoints) {
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        const dx = b.x - a.x, dz = b.z - a.z;
        const len = Math.hypot(dx, dz);
        if (len < 1) continue;
        const c = closestPointOnSegment(ep.x, ep.z, a.x, a.z, b.x, b.z);
        const dist = Math.hypot(ep.x - c.x, ep.z - c.z);
        let nx = outSign * (dz / len);
        let nz = outSign * (-dx / len);
        if (isPointInNormalizedPolygon2D(c.x + nx * 1.2, c.z + nz * 1.2, poly)) { nx = -nx; nz = -nz; }
        const score = dist + (walkableAt && !walkableAt(c.x + nx * standOffM, c.z + nz * standOffM) ? 100 : 0);
        const tieKey = `${round4(c.x).toFixed(4)}:${round4(c.z).toFixed(4)}`;
        if (!bestChoice || score < bestChoice.score - 1e-6 || (Math.abs(score - bestChoice.score) <= 1e-6 && tieKey < bestChoice.tieKey)) {
          bestChoice = { score, tieKey, wallPoint: { x: c.x, z: c.z }, nx, nz, a, b, len, ratio: c.t, dist };
        }
      }
    }
    if (bestChoice) {
      return buildRecordFromWallPoint({
        building,
        wallPoint: bestChoice.wallPoint,
        outwardNormal: { x: bestChoice.nx, z: bestChoice.nz },
        edgeA: bestChoice.a,
        edgeB: bestChoice.b,
        lengthM: bestChoice.len,
        ratio: bestChoice.ratio,
        basis: ENTRANCE_BASIS.OSM_ENTRANCE,
        estimated: false,
        positionSource: 'osm-entrance-node',
        confidence: Math.max(0.55, 0.85 - Math.min(bestChoice.dist, 30) * 0.01),
        roadInfo: nearestRoadInfo(bestChoice.wallPoint.x, bestChoice.wallPoint.z, roadIndex, true),
        standOffM,
        insideInsetM,
        baseElevationM,
      });
    }
  } else if (explicitPoints.length > 0 && poly.length < 3) {
    // Point-only record with explicit OSM entrance coordinates but no polygon.
    const ep = explicitPoints[0];
    const yaw = Number.isFinite(Number(ep.raw?.yaw)) ? Number(ep.raw.yaw) : 0;
    const nx = Math.sin(yaw), nz = Math.cos(yaw);
    return buildRecordFromWallPoint({
      building,
      wallPoint: { x: ep.x, z: ep.z },
      outwardNormal: { x: nx, z: nz },
      edgeA: { x: ep.x - 1.5 * nz, z: ep.z + 1.5 * nx },
      edgeB: { x: ep.x + 1.5 * nz, z: ep.z - 1.5 * nx },
      lengthM: 3,
      ratio: 0.5,
      basis: ENTRANCE_BASIS.OSM_ENTRANCE,
      estimated: false,
      positionSource: 'osm-entrance-node-no-polygon',
      confidence: 0.75,
      roadInfo: nearestRoadInfo(ep.x, ep.z, roadIndex, true),
      standOffM,
      insideInsetM,
      baseElevationM,
    });
  }

  // ---- Path B: facade-road-derived (honestly labelled estimate) ----
  if (poly.length < 3) {
    throw new RangeError('computeBuildingEntrance requires a valid building polygon (>=3 distinct points) when no explicit OSM entrance is provided');
  }

  const area2 = signedArea2(poly);
  const outSign = area2 >= 0 ? 1 : -1;
  const beats = (score, key, other) => !other || score < other.score - 1e-5 ||
    (Math.abs(score - other.score) <= 1e-5 && key < other.tieKey);
  const hasWalkableRoad = Boolean(roadIndex?.hasWalkable);
  let best = null;

  for (let pass = 0; pass < 2; pass++) {
    const preferWalkable = hasWalkableRoad && pass === 0;
    best = null;
    let original = null, facing = null;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const dx = b.x - a.x, dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 2.4) continue;

      let nx = outSign * (dz / len);
      let nz = outSign * (-dx / len);
      const mx = (a.x + b.x) * 0.5, mz = (a.z + b.z) * 0.5;
      if (isPointInNormalizedPolygon2D(mx + nx * 1.2, mz + nz * 1.2, poly)) { nx = -nx; nz = -nz; }

      // Avoid a winding-dependent +/- pi yaw from atan2(-0, -1).
      if (nx === 0) nx = 0;
      if (nz === 0) nz = 0;
      const roadInfo = nearestRoadInfo(mx, mz, roadIndex, preferWalkable, maxRoadDistM);
      const roadDist = roadInfo ? roadInfo.distanceM : Infinity;
      if (roadDist > maxRoadDistM) continue;

      let ratio = 0.5;
      if (roadInfo) {
        const proj = closestPointOnSegment(roadInfo.pointX, roadInfo.pointZ, a.x, a.z, b.x, b.z);
        const margin = Math.min(0.32, 2.0 / len);
        ratio = Math.max(margin, Math.min(1 - margin, proj.t));
      }
      const wx = a.x + dx * ratio, wz = a.z + dz * ratio;
      const ox = wx + nx * standOffM, oz = wz + nz * standOffM;

      let blockedPenalty = blockedByNeighborsPenalty(
        neighborIndex, building, selfId, selfSourceKey, ox, oz, wx - nx * 0.4, wz - nz * 0.4,
      );
      if (walkableAt && !walkableAt(ox, oz)) blockedPenalty += 250;

      let score;
      if (roadInfo) {
        const rdx = roadInfo.bx - roadInfo.ax, rdz = roadInfo.bz - roadInfo.az;
        const rlen = Math.hypot(rdx, rdz) || 1;
        const parallel = Math.abs((dx * rdx + dz * rdz) / (len * rlen));
        score = roadDist + (1 - parallel) * 3 + blockedPenalty - Math.min(len, 40) * 0.02;
      } else {
        // No nearby road: choose the longest outward wall deterministically.
        score = 50 - Math.min(len, 120) * 0.5 + blockedPenalty;
      }
      const roundedScore = Math.round(score * 1e6) / 1e6;
      const tieKey = `${Math.round(mx * 1000)}:${Math.round(mz * 1000)}`;
      const covered = isExitCorridorBlockedByCarriageway(wx, wz, nx, nz, roadIndex);
      const candidate = { score: roundedScore, tieKey, wx, wz, nx, nz, a, b, len, ratio, roadInfo, covered };
      if (beats(roundedScore, tieKey, original)) original = candidate;
      const adjusted = covered ? { ...candidate, score: roundedScore + 250 } : candidate;
      if (beats(adjusted.score, tieKey, best)) best = adjusted;
      // Recess walls can be close to a street behind the building.
      if (!covered && blockedPenalty === 0 && roadInfo &&
          (roadInfo.pointX - wx) * nx + (roadInfo.pointZ - wz) * nz > 0 &&
          beats(roundedScore, tieKey, facing)) facing = candidate;
    }
    if (!original?.covered) best = original;
    else if (facing && facing.score < original.score + 250) best = facing;
    if (best) break;
  }

  // Absolute fallback when every edge is longer/shorter than filter or outside road radius: use longest edge.
  if (!best) {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const dx = b.x - a.x, dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 1e-3) continue;
      let nx = outSign * (dz / len), nz = outSign * (-dx / len);
      if (isPointInNormalizedPolygon2D((a.x + b.x) / 2 + nx, (a.z + b.z) / 2 + nz, poly)) { nx = -nx; nz = -nz; }
      if (!best || len > best.len + 1e-6 || (Math.abs(len - best.len) <= 1e-6 && `${Math.round(a.x * 100)}:${Math.round(a.z * 100)}` < best.tieKey)) {
        best = { score: 100, tieKey: `${Math.round(a.x * 100)}:${Math.round(a.z * 100)}`, wx: (a.x + b.x) / 2, wz: (a.z + b.z) / 2, nx, nz, a, b, len, ratio: 0.5, roadInfo: null };
      }
    }
  }

  const roadDist = best.roadInfo ? best.roadInfo.distanceM : maxRoadDistM;
  const confidence = best.roadInfo
    ? Math.max(0.3, Math.min(0.65, 0.65 - roadDist * 0.004)) * (best.roadInfo.walkable ? 1 : 0.85)
    : 0.28;

  return buildRecordFromWallPoint({
    building,
    wallPoint: { x: best.wx, z: best.wz },
    outwardNormal: { x: best.nx, z: best.nz },
    edgeA: best.a,
    edgeB: best.b,
    lengthM: best.len,
    ratio: best.ratio,
    basis: ENTRANCE_BASIS.FACADE_ROAD_DERIVED,
    estimated: true,
    positionSource: 'facade-road-geometric-estimate',
    confidence,
    roadInfo: best.roadInfo,
    standOffM,
    insideInsetM,
    baseElevationM,
  });
}

export const resolveBuildingEntrance = computeBuildingEntrance;
export const createBuildingEntranceRecord = computeBuildingEntrance;

/**
 * Convert a world XZ point into entrance-local coordinates.
 * Local +Z = outward normal, local +X = tangent to the right when facing inward.
 */
export function worldToEntranceLocal(entrance, worldX, worldZ) {
  const origin = entrance?.doorCenter ?? entrance?.wallPoint ?? { x: 0, z: 0 };
  const n = entrance?.outwardNormal ?? entrance?.normal ?? { x: 0, z: 1 };
  const dx = worldX - origin.x, dz = worldZ - origin.z;
  // outwardZ = (n.x, n.z); tangentX = (n.z, -n.x)
  return {
    x: round4(dx * n.z - dz * n.x),
    z: round4(dx * n.x + dz * n.z),
  };
}

/** Inverse of `worldToEntranceLocal`: maps entrance-local (lx, lz) back to world XZ. */
export function entranceLocalToWorld(entrance, localX, localZ) {
  const origin = entrance?.doorCenter ?? entrance?.wallPoint ?? { x: 0, z: 0 };
  const n = entrance?.outwardNormal ?? entrance?.normal ?? { x: 0, z: 1 };
  return {
    x: round4(origin.x + localX * n.z + localZ * n.x),
    z: round4(origin.z - localX * n.x + localZ * n.z),
  };
}
