import {roadCrossSection} from './road-sections.mjs';

const DEFAULT_CELL_SIZE = 16;
const MAX_CELLS_PER_ITEM = 256;
const sourceKey = road => road.sourceKey ?? 'way/' + road.id;

function cellKey(cx, cz) {
  return cx + ',' + cz;
}

function addToGrid(grid, minX, maxX, minZ, maxZ, cellSize, item, bypass) {
  if (!Number.isFinite(minX) || !Number.isFinite(maxX) || !Number.isFinite(minZ) || !Number.isFinite(maxZ)) {
    bypass.push(item);
    return;
  }
  const x0 = Math.floor(minX / cellSize);
  const x1 = Math.floor(maxX / cellSize);
  const z0 = Math.floor(minZ / cellSize);
  const z1 = Math.floor(maxZ / cellSize);
  const span = (x1 - x0 + 1) * (z1 - z0 + 1);
  if (!Number.isFinite(span) || span <= 0 || span > MAX_CELLS_PER_ITEM) {
    bypass.push(item);
    return;
  }
  for (let cx = x0; cx <= x1; cx++) {
    for (let cz = z0; cz <= z1; cz++) {
      const key = cellKey(cx, cz);
      let bucket = grid.get(key);
      if (!bucket) {
        bucket = [];
        grid.set(key, bucket);
      }
      bucket.push(item);
    }
  }
}

function computePointsBounds(points) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < points.length; i++) {
    const x = points[i][0], z = points[i][1];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return {minX, maxX, minZ, maxZ};
}

function queryGrid(grid, bypass, minX, maxX, minZ, maxZ, cellSize) {
  const x0 = Math.floor(minX / cellSize);
  const x1 = Math.floor(maxX / cellSize);
  const z0 = Math.floor(minZ / cellSize);
  const z1 = Math.floor(maxZ / cellSize);
  if (x0 === x1 && z0 === z1) {
    const bucket = grid.get(cellKey(x0, z0));
    if (!bypass.length) return bucket ?? [];
    if (!bucket) return bypass;
    const out = bucket.slice();
    for (let i = 0; i < bypass.length; i++) out.push(bypass[i]);
    out.sort((a, b) => a.order - b.order);
    return out;
  }
  const seen = new Set();
  const out = [];
  for (let cx = x0; cx <= x1; cx++) {
    for (let cz = z0; cz <= z1; cz++) {
      const bucket = grid.get(cellKey(cx, cz));
      if (!bucket) continue;
      for (let i = 0; i < bucket.length; i++) {
        const item = bucket[i];
        if (!seen.has(item.order)) {
          seen.add(item.order);
          out.push(item);
        }
      }
    }
  }
  for (let i = 0; i < bypass.length; i++) {
    const item = bypass[i];
    if (!seen.has(item.order)) {
      seen.add(item.order);
      out.push(item);
    }
  }
  if (out.length > 1) out.sort((a, b) => a.order - b.order);
  return out;
}

/**
 * Build a reusable spatial placement index for streetLifePlacement().
 * Preserves first-match sourceKey lookup, sectionBounds, special self-road widths,
 * negative cell coordinates (Math.floor), and original-order deduplication.
 */
export function createPlacementIndex({roads = [], areas = [], water = [], paths = []} = {}) {
  const cellSize = DEFAULT_CELL_SIZE;
  const areaByKey = new Map();
  for (let i = 0; i < areas.length; i++) {
    const item = areas[i];
    if (item && !areaByKey.has(item.sourceKey)) areaByKey.set(item.sourceKey, item);
  }
  const roadByKey = new Map();
  for (let i = 0; i < roads.length; i++) {
    const item = roads[i];
    const key = sourceKey(item);
    if (!roadByKey.has(key)) roadByKey.set(key, item);
  }

  const roadGrid = new Map();
  const roadBypass = [];
  for (let i = 0; i < roads.length; i++) {
    const other = roads[i];
    if (other.tunnel || other.areaSpine) continue;
    const section = other.crossSection ?? roadCrossSection(other);
    const hasLane = section.bands.some(band => band.role === 'carriageway');
    const isSteps = other.kind === 'steps';
    const baseWidth = isSteps ? section.width / 2 + 1.2 : hasLane ? section.width / 2 + .35 : section.width / 2 + .25;
    const selfWidth = isSteps ? section.width / 2 + 1.2 : hasLane ? section.width / 2 + .35 : Math.min(1.45, section.width / 2);
    const maxWidth = Math.max(baseWidth, selfWidth);
    const points = other.points.map(({x, z}) => [x, z]);
    const bounds = other.sectionBounds ?? (points.length ? computePointsBounds(points) : null);
    const entry = {
      order: i,
      road: other,
      points,
      bounds: other.sectionBounds ?? null,
      baseWidth,
      selfWidth,
    };
    if (!bounds) {
      roadBypass.push(entry);
    } else {
      const pad = maxWidth * Math.SQRT2;
      addToGrid(
        roadGrid,
        bounds.minX - pad,
        bounds.maxX + pad,
        bounds.minZ - pad,
        bounds.maxZ + pad,
        cellSize,
        entry,
        roadBypass,
      );
    }
  }

  const pathGrid = new Map();
  const pathBypass = [];
  for (let i = 0; i < paths.length; i++) {
    const path = paths[i];
    const points = path.points.map(({x, z}) => [x, z]);
    const width = (path.width ?? 1.6) / 2 + .3;
    const bounds = points.length ? computePointsBounds(points) : null;
    const entry = {order: i, path, points, width};
    if (!bounds) {
      pathBypass.push(entry);
    } else {
      const pad = width * Math.SQRT2;
      addToGrid(
        pathGrid,
        bounds.minX - pad,
        bounds.maxX + pad,
        bounds.minZ - pad,
        bounds.maxZ + pad,
        cellSize,
        entry,
        pathBypass,
      );
    }
  }

  const waterGrid = new Map();
  const waterBypass = [];
  for (let i = 0; i < water.length; i++) {
    const region = water[i];
    const polygon = region?.polygon;
    const entry = {order: i, region};
    if (!Array.isArray(polygon) || !polygon.length) {
      waterBypass.push(entry);
    } else {
      const bounds = computePointsBounds(polygon);
      addToGrid(waterGrid, bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ, cellSize, entry, waterBypass);
    }
  }

  return {
    cellSize,
    areaByKey,
    roadByKey,
    findArea(key) {
      return areaByKey.get(key);
    },
    findRoad(key) {
      return roadByKey.get(key);
    },
    queryRoads(minX, maxX, minZ, maxZ) {
      return queryGrid(roadGrid, roadBypass, minX, maxX, minZ, maxZ, cellSize);
    },
    queryPaths(minX, maxX, minZ, maxZ) {
      return queryGrid(pathGrid, pathBypass, minX, maxX, minZ, maxZ, cellSize);
    },
    queryWaterPoint(x, z) {
      const bucket = waterGrid.get(cellKey(Math.floor(x / cellSize), Math.floor(z / cellSize)));
      if (!waterBypass.length) return bucket ?? [];
      if (!bucket) return waterBypass;
      const out = bucket.slice();
      for (let i = 0; i < waterBypass.length; i++) out.push(waterBypass[i]);
      out.sort((a, b) => a.order - b.order);
      return out;
    },
  };
}
