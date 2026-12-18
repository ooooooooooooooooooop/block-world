/**
 * L2 Render Layer — Extensible, zero-hardcoded Atmosphere, Water Proximity & Quality Coordinator.
 *
 * Design principles:
 * - "How a frame is rendered is decided exclusively by Renderer (L2)."
 * - Zero hardcoded city/scene assumptions; quality presets, atmosphere rule plugins,
 *   and render adapters (`sky`, `fog`, `clouds`, `water`, `reflections`, `postfx`, or custom)
 *   are all externally injectable and dynamically registrable.
 * - Pure headless-safe ESM module: no DOM globals, no dynamic point lights, no animation-loop
 *   globals, and no upward imports (L3 world / L4 gameplay / L5 app).
 * - O(1) amortized 2D spatial hash cache for chunk water AABBs, replacing per-frame vertex scans.
 * - Strict NaN / Infinity / missing-input sanitization and deeply frozen observable evidence.
 * - Unified WebGL context lost/restored handling and idempotent `dispose()`.
 */

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const MAX_GRID_CELLS_PER_BOX = 64;
const DEFAULT_WATER_PROXIMITY_RADIUS_M = 450;

const RAIN_WEATHERS = new Set(["rain", "rainy", "storm", "drizzle", "heavy_rain", "thunderstorm"]);
const MIST_WEATHERS = new Set(["mist", "fog", "haze", "smog"]);
const CLOUDY_WEATHERS = new Set(["cloudy", "overcast"]);

function isPlainObject(value) {
  if (value === null || typeof value !== "object") return false;
  if (Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertNonEmptyString(value, label) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(`${label} must be a non-empty string`);
  }
  return value.trim();
}

function clamp(value, min, max, fallback) {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  if (num < min) return min;
  if (num > max) return max;
  return num;
}

function finiteOr(value, fallback) {
  const num = typeof value === "number" ? value : Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function deepClone(value, seen = new WeakSet()) {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (seen.has(value)) {
    throw new TypeError("Circular reference detected in atmosphere specification");
  }
  seen.add(value);

  if (Array.isArray(value)) {
    const arr = value.map((item) => deepClone(item, seen));
    seen.delete(value);
    return arr;
  }

  if (isPlainObject(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      out[k] = deepClone(v, seen);
    }
    seen.delete(value);
    return out;
  }

  seen.delete(value);
  return value;
}

function deepMerge(base, patch) {
  if (patch === undefined) return deepClone(base);
  if (!isPlainObject(base) || !isPlainObject(patch)) {
    return deepClone(patch);
  }
  const result = deepClone(base);
  for (const [key, value] of Object.entries(patch)) {
    if (FORBIDDEN_KEYS.has(key) || value === undefined) continue;
    if (isPlainObject(value) && isPlainObject(result[key])) {
      result[key] = deepMerge(result[key], value);
    } else {
      result[key] = deepClone(value);
    }
  }
  return result;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || (typeof value !== "object" && typeof value !== "function")) {
    return value;
  }
  if (seen.has(value) || Object.isFrozen(value)) {
    return value;
  }
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      deepFreeze(value[i], seen);
    }
  } else if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      deepFreeze(value[key], seen);
    }
  }
  return Object.freeze(value);
}

function sanitizeFiniteTree(value) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : 0;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeFiniteTree(item));
  }
  if (isPlainObject(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      out[k] = sanitizeFiniteTree(v);
    }
    return out;
  }
  return value;
}

/**
 * Optional baseline generic quality presets.
 * Callers may override, extend, or pass a completely custom `qualityPresets` map.
 */
export const DEFAULT_QUALITY_PRESETS = deepFreeze({
  low: {
    tier: "low",
    bloomEnabled: false,
    bloomStrength: 0.0,
    reflectionsEnabled: false,
    volumetricClouds: false,
    waterDetailLevel: 0,
    mistScale: 0.75,
    shadowCascades: 1,
    hdrSamples: 0,
  },
  medium: {
    tier: "medium",
    bloomEnabled: true,
    bloomStrength: 0.35,
    reflectionsEnabled: true,
    volumetricClouds: true,
    waterDetailLevel: 1,
    mistScale: 0.9,
    shadowCascades: 2,
    hdrSamples: 2,
  },
  high: {
    tier: "high",
    bloomEnabled: true,
    bloomStrength: 0.55,
    reflectionsEnabled: true,
    volumetricClouds: true,
    waterDetailLevel: 2,
    mistScale: 1.0,
    shadowCascades: 3,
    hdrSamples: 4,
  },
  ultra: {
    tier: "ultra",
    bloomEnabled: true,
    bloomStrength: 0.65,
    reflectionsEnabled: true,
    volumetricClouds: true,
    waterDetailLevel: 3,
    mistScale: 1.05,
    shadowCascades: 4,
    hdrSamples: 4,
  },
});

const FALLBACK_QUALITY_PRESET = deepFreeze({
  tier: "default",
  bloomEnabled: true,
  bloomStrength: 0.45,
  reflectionsEnabled: true,
  volumetricClouds: true,
  waterDetailLevel: 1,
  mistScale: 1.0,
  shadowCascades: 2,
  hdrSamples: 2,
});

function normalizeQualityPreset(id, rawPreset) {
  const cleaned = sanitizeFiniteTree(isPlainObject(rawPreset) ? deepClone(rawPreset) : {});
  return {
    ...FALLBACK_QUALITY_PRESET,
    ...cleaned,
    tier: typeof cleaned.tier === "string" && cleaned.tier.trim() ? cleaned.tier.trim() : id,
    bloomEnabled:
      typeof rawPreset?.bloomEnabled === "boolean"
        ? rawPreset.bloomEnabled
        : FALLBACK_QUALITY_PRESET.bloomEnabled,
    bloomStrength: clamp(rawPreset?.bloomStrength, 0, 4, FALLBACK_QUALITY_PRESET.bloomStrength),
    reflectionsEnabled:
      typeof rawPreset?.reflectionsEnabled === "boolean"
        ? rawPreset.reflectionsEnabled
        : FALLBACK_QUALITY_PRESET.reflectionsEnabled,
    volumetricClouds:
      typeof rawPreset?.volumetricClouds === "boolean"
        ? rawPreset.volumetricClouds
        : FALLBACK_QUALITY_PRESET.volumetricClouds,
    waterDetailLevel: clamp(
      rawPreset?.waterDetailLevel,
      0,
      8,
      FALLBACK_QUALITY_PRESET.waterDetailLevel
    ),
    mistScale: clamp(rawPreset?.mistScale, 0, 4, FALLBACK_QUALITY_PRESET.mistScale),
    shadowCascades: clamp(rawPreset?.shadowCascades, 0, 8, FALLBACK_QUALITY_PRESET.shadowCascades),
    hdrSamples: clamp(rawPreset?.hdrSamples, 0, 16, FALLBACK_QUALITY_PRESET.hdrSamples),
  };
}

function normalizeWaterBox(rawBox) {
  if (!rawBox || typeof rawBox !== "object") return null;

  let minX;
  let minZ;
  let maxX;
  let maxZ;

  if (Array.isArray(rawBox)) {
    if (rawBox.length < 4) return null;
    [minX, minZ, maxX, maxZ] = rawBox;
  } else if (rawBox.min !== undefined && rawBox.max !== undefined) {
    if (Array.isArray(rawBox.min) && Array.isArray(rawBox.max)) {
      minX = rawBox.min[0];
      minZ = rawBox.min.length >= 3 ? rawBox.min[2] : rawBox.min[1];
      maxX = rawBox.max[0];
      maxZ = rawBox.max.length >= 3 ? rawBox.max[2] : rawBox.max[1];
    } else if (typeof rawBox.min === "object" && typeof rawBox.max === "object") {
      minX = rawBox.min.x;
      minZ = rawBox.min.z;
      maxX = rawBox.max.x;
      maxZ = rawBox.max.z;
    } else {
      return null;
    }
  } else {
    minX = rawBox.minX;
    minZ = rawBox.minZ;
    maxX = rawBox.maxX;
    maxZ = rawBox.maxZ;
  }

  if (
    typeof minX !== "number" ||
    typeof minZ !== "number" ||
    typeof maxX !== "number" ||
    typeof maxZ !== "number" ||
    !Number.isFinite(minX) ||
    !Number.isFinite(minZ) ||
    !Number.isFinite(maxX) ||
    !Number.isFinite(maxZ)
  ) {
    return null;
  }

  return Object.freeze({
    minX: Math.min(minX, maxX),
    minZ: Math.min(minZ, maxZ),
    maxX: Math.max(minX, maxX),
    maxZ: Math.max(minZ, maxZ),
  });
}

function distanceSqToBox2D(x, z, box) {
  const dx = x < box.minX ? box.minX - x : x > box.maxX ? x - box.maxX : 0;
  const dz = z < box.minZ ? box.minZ - z : z > box.maxZ ? z - box.maxZ : 0;
  return dx * dx + dz * dz;
}

function normalizeVec3(raw, fallback = { x: 0, y: 0, z: 0 }) {
  if (Array.isArray(raw)) {
    return {
      x: finiteOr(raw[0], fallback.x),
      y: finiteOr(raw[1], fallback.y),
      z: finiteOr(raw[2], fallback.z),
    };
  }
  if (raw && typeof raw === "object") {
    return {
      x: finiteOr(raw.x, fallback.x),
      y: finiteOr(raw.y, fallback.y),
      z: finiteOr(raw.z, fallback.z),
    };
  }
  return { ...fallback };
}

function normalizeHour(rawHour, timeMode) {
  const num = typeof rawHour === "number" ? rawHour : Number(rawHour);
  if (Number.isFinite(num)) {
    const wrapped = ((num % 24) + 24) % 24;
    return wrapped;
  }
  switch (timeMode) {
    case "night":
      return 22.0;
    case "blue_hour":
    case "bluehour":
    case "dusk":
      return 19.05;
    case "dawn":
      return 6.0;
    case "day":
    default:
      return 12.0;
  }
}

function deriveSunAngles(hour, rawSunDir) {
  if (rawSunDir && (Array.isArray(rawSunDir) || typeof rawSunDir === "object")) {
    const v = normalizeVec3(rawSunDir, { x: Number.NaN, y: Number.NaN, z: Number.NaN });
    if (Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)) {
      const len = Math.hypot(v.x, v.y, v.z);
      if (len > 1e-6) {
        const ny = clamp(v.y / len, -1, 1, 0);
        const sunElevationDeg = (Math.asin(ny) * 180) / Math.PI;
        const sunAzimuthDeg = (((Math.atan2(v.x, v.z) * 180) / Math.PI) % 360 + 360) % 360;
        return { sunElevationDeg, sunAzimuthDeg };
      }
    }
  }

  // Deterministic physical solar arc fallback:
  // 06:00 sunrise (0° elev, 90° East), 12:00 zenith (~65°, 180° South),
  // 18:00 sunset (0°, 270° West), 19.05h blue hour (~-17.6°, below horizon).
  const solarPhase = ((hour - 6) / 12) * Math.PI;
  const sunElevationDeg = Math.sin(solarPhase) * 65;
  const sunAzimuthDeg = ((((hour - 6) / 24) * 360 + 90) % 360 + 360) % 360;
  return { sunElevationDeg, sunAzimuthDeg };
}

function computeIsBlueHour(hour, timeMode) {
  if (timeMode === "blue_hour" || timeMode === "bluehour" || timeMode === "dusk") {
    return true;
  }
  if (timeMode === "day") return false;
  return (hour >= 18.35 && hour <= 19.65) || (hour >= 5.35 && hour <= 6.25);
}

function computeIsNight(hour, timeMode, sunElevationDeg) {
  if (timeMode === "night" || timeMode === "blue_hour" || timeMode === "bluehour") {
    return true;
  }
  if (timeMode === "day") {
    return false;
  }
  if (hour >= 18.5 || hour < 5.75) {
    return true;
  }
  return sunElevationDeg <= -4;
}

function computeBaseMistDensity(weather, isNight, nearWater, interior, mistScale) {
  if (interior) return 0;
  let base;
  if (MIST_WEATHERS.has(weather)) {
    base = 0.95;
  } else if (RAIN_WEATHERS.has(weather)) {
    base = 0.72;
  } else if (CLOUDY_WEATHERS.has(weather)) {
    base = 0.5;
  } else {
    base = isNight ? 0.42 : 0.38;
  }
  const waterBoost = nearWater ? 0.08 : 0;
  return clamp((base + waterBoost) * mistScale, 0, 4, base);
}

function normalizeAdapter(adapter) {
  if (typeof adapter === "function") {
    return { sync: adapter };
  }
  if (adapter && typeof adapter === "object") {
    return adapter;
  }
  throw new TypeError("Adapter must be a function or an object with lifecycle/sync methods");
}

function cellKey(gx, gz) {
  return `${gx},${gz}`;
}

/**
 * Creates an extensible, zero-hardcoded L2 Atmosphere / Water Proximity / Quality Coordinator.
 *
 * @param {object} [options]
 * @param {Record<string, object>} [options.qualityPresets] Initial quality preset map (defaults to `DEFAULT_QUALITY_PRESETS`).
 * @param {string} [options.defaultQuality='high'] Initial active & fallback quality preset ID.
 * @param {number} [options.waterProximityRadiusM=450] Default proximity radius in meters for `isCameraNearWater`.
 * @param {number} [options.waterCellSizeM] Spatial hash cell size in meters (defaults to `waterProximityRadiusM`).
 * @param {Record<string, object|Function>} [options.adapters={}] Initial render adapters (`sky`, `fog`, `clouds`, `water`, `reflections`, `postfx`, or custom).
 * @param {Array<Function|{fn: Function, priority?: number, name?: string}>} [options.rules=[]] Initial atmosphere rule plugins.
 */
export function createAtmosphereController({
  qualityPresets = DEFAULT_QUALITY_PRESETS,
  defaultQuality = "high",
  waterProximityRadiusM = DEFAULT_WATER_PROXIMITY_RADIUS_M,
  waterCellSizeM,
  adapters = {},
  rules = [],
} = {}) {
  const normalizedDefaultQuality = assertNonEmptyString(defaultQuality, "defaultQuality");
  const radiusM = clamp(waterProximityRadiusM, 1, 100000, DEFAULT_WATER_PROXIMITY_RADIUS_M);
  const cellSizeM = clamp(
    waterCellSizeM === undefined ? radiusM : waterCellSizeM,
    1,
    100000,
    radiusM
  );

  const qualityMap = new Map();
  const adapterMap = new Map();
  const ruleList = [];

  // O(1) 2D spatial hash cache for chunk water AABBs
  const chunkWaterMap = new Map(); // chunkKey -> { boxes: Box[], cells: string[], large: boolean[] }
  const MAX_PER_CELL_CHECKS = 64;
  const MAX_LARGE_WATER_CHECKS = 64;
  const coarseCellSizeM = cellSizeM * 8;
  const waterGrid = new Map(); // "gx,gz" -> Set<Box>
  const coarseWaterGrid = new Map(); // coarse "gx,gz" -> Set<Box> for large water bodies
  const largeWaterBoxes = new Set(); // overflow for continental-scale boxes spanning > MAX_GRID_CELLS_PER_BOX coarse cells
  let totalWaterBoxCount = 0;

  let activeQuality = normalizedDefaultQuality;
  let version = 0;
  let frameCount = 0;
  let ruleSeq = 0;
  let contextLost = false;
  let contextLostCount = 0;
  let contextRestoredCount = 0;
  let disposed = false;
  let lastFrame = null;
  let lastState = null;
  let adapterErrorCount = 0;
  let lastAdapterErrors = [];

  function bumpVersion() {
    version += 1;
  }

  function resolveQualityPreset(requestedQuality) {
    const candidate =
      typeof requestedQuality === "string" && requestedQuality.trim().length > 0
        ? requestedQuality.trim()
        : activeQuality;

    if (qualityMap.has(candidate)) {
      return { id: candidate, preset: qualityMap.get(candidate) };
    }
    if (qualityMap.has(activeQuality)) {
      return { id: activeQuality, preset: qualityMap.get(activeQuality) };
    }
    if (qualityMap.has(normalizedDefaultQuality)) {
      return { id: normalizedDefaultQuality, preset: qualityMap.get(normalizedDefaultQuality) };
    }
    const firstEntry = qualityMap.entries().next();
    if (!firstEntry.done) {
      return { id: firstEntry.value[0], preset: firstEntry.value[1] };
    }
    return { id: candidate, preset: FALLBACK_QUALITY_PRESET };
  }

  // --- Quality preset management ---

  function registerQualityPreset(id, preset) {
    if (disposed) return api;
    const presetId = assertNonEmptyString(id, "quality preset id");
    if (!isPlainObject(preset)) {
      throw new TypeError(`Quality preset "${presetId}" must be a plain object`);
    }
    qualityMap.set(presetId, deepFreeze(normalizeQualityPreset(presetId, preset)));
    bumpVersion();
    return api;
  }

  function unregisterQualityPreset(id) {
    if (disposed) return false;
    const presetId = assertNonEmptyString(id, "quality preset id");
    const removed = qualityMap.delete(presetId);
    if (removed) {
      if (activeQuality === presetId && qualityMap.has(normalizedDefaultQuality)) {
        activeQuality = normalizedDefaultQuality;
      }
      bumpVersion();
    }
    return removed;
  }

  function getQualityPreset(id) {
    if (typeof id !== "string") return null;
    return qualityMap.get(id.trim()) ?? null;
  }

  function listQualityPresets() {
    return Object.freeze([...qualityMap.keys()].sort());
  }

  function setQuality(id) {
    if (disposed) return api;
    const presetId = assertNonEmptyString(id, "quality id");
    if (!qualityMap.has(presetId)) {
      throw new Error(
        `Unknown quality preset "${presetId}". Register it via registerQualityPreset() first.`
      );
    }
    if (activeQuality !== presetId) {
      activeQuality = presetId;
      bumpVersion();
    }
    return api;
  }

  function getQuality() {
    return activeQuality;
  }

  // --- Adapter management ---

  function registerAdapter(name, adapter) {
    if (disposed) return api;
    const adapterName = assertNonEmptyString(name, "adapter name");
    adapterMap.set(adapterName, normalizeAdapter(adapter));
    bumpVersion();
    return api;
  }

  function unregisterAdapter(name) {
    if (disposed) return false;
    const adapterName = assertNonEmptyString(name, "adapter name");
    const removed = adapterMap.delete(adapterName);
    if (removed) bumpVersion();
    return removed;
  }

  function getAdapter(name) {
    if (typeof name !== "string") return null;
    return adapterMap.get(name.trim()) ?? null;
  }

  // --- Atmosphere rule plugin pipeline ---

  function useAtmosphereRule(fn, { priority = 0, name = "" } = {}) {
    if (typeof fn !== "function") {
      throw new TypeError("useAtmosphereRule(fn) requires a function");
    }
    if (disposed) {
      return () => false;
    }
    const numericPriority = Number.isFinite(priority) ? priority : 0;
    const entry = {
      id: ++ruleSeq,
      fn,
      priority: numericPriority,
      name: typeof name === "string" && name.trim() ? name.trim() : fn.name || `rule#${ruleSeq}`,
    };
    ruleList.push(entry);
    ruleList.sort((a, b) => a.priority - b.priority || a.id - b.id);
    bumpVersion();

    return function removeRule() {
      const idx = ruleList.findIndex((item) => item.id === entry.id);
      if (idx >= 0) {
        ruleList.splice(idx, 1);
        bumpVersion();
        return true;
      }
      return false;
    };
  }

  // --- O(1) Water AABB spatial hash cache ---

  function removeChunkWaterBounds(chunkKey) {
    if (disposed) return false;
    if (typeof chunkKey !== "string" || chunkKey.trim().length === 0) {
      return false;
    }
    const key = chunkKey.trim();
    const record = chunkWaterMap.get(key);
    if (!record) return false;

    for (const item of record.entries) {
      if (item.isLarge) {
        largeWaterBoxes.delete(item.box);
      }
      if (item.coarseCells) {
        for (const ck of item.coarseCells) {
          const cellSet = coarseWaterGrid.get(ck);
          if (cellSet) {
            cellSet.delete(item.box);
            if (cellSet.size === 0) coarseWaterGrid.delete(ck);
          }
        }
      }
      if (item.cells) {
        for (const ck of item.cells) {
          const cellSet = waterGrid.get(ck);
          if (cellSet) {
            cellSet.delete(item.box);
            if (cellSet.size === 0) {
              waterGrid.delete(ck);
            }
          }
        }
      }
    }

    totalWaterBoxCount = Math.max(0, totalWaterBoxCount - record.entries.length);
    chunkWaterMap.delete(key);
    bumpVersion();
    return true;
  }

  function setChunkWaterBounds(chunkKey, boxes) {
    if (disposed) return api;
    const key = assertNonEmptyString(chunkKey, "chunkKey");

    // Remove previous bounds for this chunk first for clean incremental updates.
    if (chunkWaterMap.has(key)) {
      removeChunkWaterBounds(key);
    }

    const list = Array.isArray(boxes) ? boxes : boxes ? [boxes] : [];
    const entries = [];

    for (const rawBox of list) {
      const box = normalizeWaterBox(rawBox);
      if (!box) continue;

      const minGx = Math.floor(box.minX / cellSizeM);
      const maxGx = Math.floor(box.maxX / cellSizeM);
      const minGz = Math.floor(box.minZ / cellSizeM);
      const maxGz = Math.floor(box.maxZ / cellSizeM);
      const spanCells = (maxGx - minGx + 1) * (maxGz - minGz + 1);

      if (spanCells > MAX_GRID_CELLS_PER_BOX) {
        const cMinGx = Math.floor(box.minX / coarseCellSizeM);
        const cMaxGx = Math.floor(box.maxX / coarseCellSizeM);
        const cMinGz = Math.floor(box.minZ / coarseCellSizeM);
        const cMaxGz = Math.floor(box.maxZ / coarseCellSizeM);
        const cSpan = (cMaxGx - cMinGx + 1) * (cMaxGz - cMinGz + 1);
        const coarseCells = [];
        if (cSpan <= MAX_GRID_CELLS_PER_BOX) {
          for (let gx = cMinGx; gx <= cMaxGx; gx++) {
            for (let gz = cMinGz; gz <= cMaxGz; gz++) {
              const ck = cellKey(gx, gz);
              let cellSet = coarseWaterGrid.get(ck);
              if (!cellSet) {
                cellSet = new Set();
                coarseWaterGrid.set(ck, cellSet);
              }
              cellSet.add(box);
              coarseCells.push(ck);
            }
          }
          entries.push({ box, isLarge: false, cells: [], coarseCells });
        } else {
          largeWaterBoxes.add(box);
          entries.push({ box, isLarge: true, cells: [], coarseCells: [] });
        }
      } else {
        const cells = [];
        for (let gx = minGx; gx <= maxGx; gx++) {
          for (let gz = minGz; gz <= maxGz; gz++) {
            const ck = cellKey(gx, gz);
            let cellSet = waterGrid.get(ck);
            if (!cellSet) {
              cellSet = new Set();
              waterGrid.set(ck, cellSet);
            }
            cellSet.add(box);
            cells.push(ck);
          }
        }
        entries.push({ box, isLarge: false, cells, coarseCells: [] });
      }
    }

    if (entries.length > 0) {
      chunkWaterMap.set(key, { entries });
      totalWaterBoxCount += entries.length;
      bumpVersion();
    }

    return api;
  }

  function clearWaterBounds() {
    if (disposed) return api;
    chunkWaterMap.clear();
    waterGrid.clear();
    coarseWaterGrid.clear();
    largeWaterBoxes.clear();
    totalWaterBoxCount = 0;
    bumpVersion();
    return api;
  }

  function isCameraNearWater(camX, camZ, overrideRadiusM) {
    if (disposed) return false;
    if (!Number.isFinite(camX) || !Number.isFinite(camZ)) return false;
    if (totalWaterBoxCount === 0) return false;

    const queryRadius =
      overrideRadiusM === undefined
        ? radiusM
        : clamp(overrideRadiusM, 0, 100000, radiusM);
    const rSq = queryRadius * queryRadius;

    // 1. O(1) bounded neighborhood check on coarse water grid for large water bodies.
    if (coarseWaterGrid.size > 0) {
      const coarseSpan = Math.min(4, Math.ceil(queryRadius / coarseCellSizeM));
      const cCenterGx = Math.floor(camX / coarseCellSizeM);
      const cCenterGz = Math.floor(camZ / coarseCellSizeM);
      for (let gx = cCenterGx - coarseSpan; gx <= cCenterGx + coarseSpan; gx++) {
        for (let gz = cCenterGz - coarseSpan; gz <= cCenterGz + coarseSpan; gz++) {
          const cellSet = coarseWaterGrid.get(cellKey(gx, gz));
          if (!cellSet) continue;
          let checked = 0;
          for (const box of cellSet) {
            if (++checked > MAX_PER_CELL_CHECKS) break;
            if (distanceSqToBox2D(camX, camZ, box) <= rSq) {
              return true;
            }
          }
        }
      }
    }

    // 2. Strictly O(1) capped check for continental-scale overflow boxes.
    if (largeWaterBoxes.size > 0) {
      let checked = 0;
      for (const box of largeWaterBoxes) {
        if (++checked > MAX_LARGE_WATER_CHECKS) break;
        if (distanceSqToBox2D(camX, camZ, box) <= rSq) {
          return true;
        }
      }
    }

    if (waterGrid.size === 0) return false;

    // 3. Strictly O(1) bounded neighborhood lookup in the 2D uniform spatial hash grid.
    const cellSpan = Math.min(4, Math.ceil(queryRadius / cellSizeM));
    const centerGx = Math.floor(camX / cellSizeM);
    const centerGz = Math.floor(camZ / cellSizeM);
    for (let gx = centerGx - cellSpan; gx <= centerGx + cellSpan; gx++) {
      for (let gz = centerGz - cellSpan; gz <= centerGz + cellSpan; gz++) {
        const cellSet = waterGrid.get(cellKey(gx, gz));
        if (!cellSet) continue;
        let checked = 0;
        for (const box of cellSet) {
          if (++checked > MAX_PER_CELL_CHECKS) break;
          if (distanceSqToBox2D(camX, camZ, box) <= rSq) {
            return true;
          }
        }
      }
    }
    return false;
  }

  // --- Frame synchronization ---

  function sanitizeFrameSnapshot(raw) {
    const src = isPlainObject(raw) ? raw : {};
    const timeMode =
      typeof src.timeMode === "string" && src.timeMode.trim().length > 0
        ? src.timeMode.trim().toLowerCase()
        : "auto";
    const weather =
      typeof src.weather === "string" && src.weather.trim().length > 0
        ? src.weather.trim().toLowerCase()
        : "clear";
    const hour = normalizeHour(src.hour, timeMode);
    const cameraPos = normalizeVec3(src.cameraPos, { x: 0, y: 0, z: 0 });
    const originX = finiteOr(src.originX, 0);
    const originZ = finiteOr(src.originZ, 0);
    const dt = clamp(src.dt, 0, 10, 0);
    const interior = Boolean(src.interior);
    const requestedQuality =
      typeof src.quality === "string" && src.quality.trim().length > 0
        ? src.quality.trim()
        : null;

    return {
      hour,
      timeMode,
      weather,
      cameraPos,
      sunDir: src.sunDir ?? null,
      originX,
      originZ,
      dt,
      interior,
      quality: requestedQuality,
    };
  }

  function sanitizeNormalizedState(rawState, fallbackState) {
    const cleaned = sanitizeFiniteTree(rawState);
    const isNight = Boolean(rawState.isNight);
    const isRain = Boolean(rawState.isRain);
    const isRainNight =
      typeof rawState.isRainNight === "boolean" ? rawState.isRainNight : isNight && isRain;

    return {
      ...cleaned,
      hour: clamp(rawState.hour, 0, 24, fallbackState.hour),
      timeMode:
        typeof rawState.timeMode === "string" && rawState.timeMode.trim()
          ? rawState.timeMode.trim().toLowerCase()
          : fallbackState.timeMode,
      weather:
        typeof rawState.weather === "string" && rawState.weather.trim()
          ? rawState.weather.trim().toLowerCase()
          : fallbackState.weather,
      quality:
        typeof rawState.quality === "string" && rawState.quality.trim()
          ? rawState.quality.trim()
          : fallbackState.quality,
      qualityPreset: isPlainObject(rawState.qualityPreset)
        ? sanitizeFiniteTree(rawState.qualityPreset)
        : fallbackState.qualityPreset,
      isNight,
      isBlueHour: Boolean(rawState.isBlueHour),
      isRain,
      isRainNight,
      mistDensity: clamp(rawState.mistDensity, 0, 4, fallbackState.mistDensity),
      nearWater: Boolean(rawState.nearWater),
      interior: Boolean(rawState.interior),
      sunElevationDeg: clamp(rawState.sunElevationDeg, -90, 90, fallbackState.sunElevationDeg),
      sunAzimuthDeg:
        ((finiteOr(rawState.sunAzimuthDeg, fallbackState.sunAzimuthDeg) % 360) + 360) % 360,
      bloomRecommended: Boolean(rawState.bloomRecommended),
      dt: clamp(rawState.dt, 0, 10, fallbackState.dt),
      contextLost: Boolean(contextLost),
      disposed: Boolean(disposed),
    };
  }

  function syncFrame(frameSnapshot = {}) {
    if (disposed) {
      return deepFreeze({
        disposed: true,
        contextLost,
        isNight: false,
        isBlueHour: false,
        isRain: false,
        isRainNight: false,
        mistDensity: 0,
        nearWater: false,
        interior: false,
        sunElevationDeg: 0,
        sunAzimuthDeg: 0,
        bloomRecommended: false,
        quality: activeQuality,
        dt: 0,
      });
    }

    const frame = sanitizeFrameSnapshot(frameSnapshot);
    const { id: resolvedQualityId, preset: qualityPreset } = resolveQualityPreset(frame.quality);
    if (frame.quality && qualityMap.has(frame.quality)) {
      activeQuality = frame.quality;
    }

    const { sunElevationDeg, sunAzimuthDeg } = deriveSunAngles(frame.hour, frame.sunDir);
    const isBlueHour = computeIsBlueHour(frame.hour, frame.timeMode);
    const isNight = computeIsNight(frame.hour, frame.timeMode, sunElevationDeg);
    const isRain = RAIN_WEATHERS.has(frame.weather);
    const isRainNight = isNight && isRain;

    const worldCamX = frame.cameraPos.x + frame.originX;
    const worldCamZ = frame.cameraPos.z + frame.originZ;
    const nearWater = isCameraNearWater(worldCamX, worldCamZ);

    const mistDensity = computeBaseMistDensity(
      frame.weather,
      isNight,
      nearWater,
      frame.interior,
      qualityPreset.mistScale
    );

    const bloomRecommended =
      !frame.interior &&
      Boolean(qualityPreset.bloomEnabled) &&
      (isNight || isBlueHour || isRainNight);

    const baseState = {
      hour: frame.hour,
      timeMode: frame.timeMode,
      weather: frame.weather,
      quality: resolvedQualityId,
      qualityPreset: deepClone(qualityPreset),
      isNight,
      isBlueHour,
      isRain,
      isRainNight,
      mistDensity,
      nearWater,
      interior: frame.interior,
      sunElevationDeg,
      sunAzimuthDeg,
      bloomRecommended,
      dt: frame.dt,
      worldCameraPos: {
        x: worldCamX,
        y: frame.cameraPos.y,
        z: worldCamZ,
      },
      contextLost,
      disposed: false,
    };

    let workingState = deepClone(baseState);
    const frozenFrame = deepFreeze(deepClone(frame));
    const ruleHelpers = Object.freeze({
      clamp,
      merge: deepMerge,
      isCameraNearWater,
      getQualityPreset,
    });

    for (const entry of ruleList) {
      const patch = entry.fn(deepClone(workingState), frozenFrame, ruleHelpers);
      if (patch !== undefined && patch !== null) {
        if (!isPlainObject(patch)) {
          throw new TypeError(`Atmosphere rule "${entry.name}" must return a plain object, null, or undefined`);
        }
        workingState = deepMerge(workingState, patch);
      }
    }

    const normalizedState = deepFreeze(sanitizeNormalizedState(workingState, baseState));

    frameCount += 1;
    lastFrame = frozenFrame;
    lastState = normalizedState;

    const frameErrors = [];
    if (!contextLost) {
      const dispatchContext = Object.freeze({
        frame: frozenFrame,
        frameCount,
        quality: resolvedQualityId,
        qualityPreset,
      });

      for (const [adapterName, adapter] of adapterMap.entries()) {
        try {
          if (typeof adapter.sync === "function") {
            adapter.sync(normalizedState, dispatchContext);
          } else if (typeof adapter.update === "function") {
            adapter.update(normalizedState, dispatchContext);
          }
        } catch (err) {
          adapterErrorCount += 1;
          frameErrors.push({
            adapter: adapterName,
            phase: "sync",
            message: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }
    lastAdapterErrors = frameErrors;

    return normalizedState;
  }

  // --- WebGL Context Lifecycle & Disposal ---

  function onContextLost(context = {}) {
    if (disposed) {
      return Object.freeze({ contextLost, disposed: true, errors: Object.freeze([]) });
    }
    contextLost = true;
    contextLostCount += 1;
    const errors = [];
    const payload = Object.freeze({
      ...(isPlainObject(context) ? deepClone(context) : {}),
      contextLost: true,
      lastState,
    });

    for (const [adapterName, adapter] of adapterMap.entries()) {
      try {
        if (typeof adapter.onContextLost === "function") {
          adapter.onContextLost(payload);
        }
      } catch (err) {
        adapterErrorCount += 1;
        errors.push({
          adapter: adapterName,
          phase: "onContextLost",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }

    lastAdapterErrors = errors;
    bumpVersion();
    return Object.freeze({ contextLost: true, disposed: false, errors: deepFreeze(errors) });
  }

  function onContextRestored(context = {}) {
    if (disposed) {
      return Object.freeze({ contextLost, disposed: true, errors: Object.freeze([]) });
    }
    contextLost = false;
    contextRestoredCount += 1;
    const errors = [];
    const payload = Object.freeze({
      ...(isPlainObject(context) ? deepClone(context) : {}),
      contextLost: false,
      lastState,
    });

    for (const [adapterName, adapter] of adapterMap.entries()) {
      try {
        if (typeof adapter.onContextRestored === "function") {
          adapter.onContextRestored(payload);
        }
      } catch (err) {
        adapterErrorCount += 1;
        errors.push({
          adapter: adapterName,
          phase: "onContextRestored",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }

    lastAdapterErrors = errors;
    bumpVersion();
    return Object.freeze({ contextLost: false, disposed: false, errors: deepFreeze(errors) });
  }

  function dispose() {
    if (disposed) {
      return Object.freeze({
        alreadyDisposed: true,
        disposedAdapters: 0,
        errors: Object.freeze([]),
      });
    }

    disposed = true;
    let disposedAdapters = 0;
    const errors = [];

    for (const [adapterName, adapter] of adapterMap.entries()) {
      try {
        if (typeof adapter.dispose === "function") {
          adapter.dispose();
          disposedAdapters += 1;
        }
      } catch (err) {
        errors.push({
          adapter: adapterName,
          phase: "dispose",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }

    adapterMap.clear();
    ruleList.length = 0;
    chunkWaterMap.clear();
    waterGrid.clear();
    coarseWaterGrid.clear();
    largeWaterBoxes.clear();
    totalWaterBoxCount = 0;
    lastFrame = null;
    lastState = null;
    lastAdapterErrors = [];
    bumpVersion();

    return Object.freeze({
      alreadyDisposed: false,
      disposedAdapters,
      errors: deepFreeze(errors),
    });
  }

  function getEvidence() {
    const resolved = resolveQualityPreset(activeQuality);
    return deepFreeze({
      version,
      frameCount,
      contextLost,
      contextLostCount,
      contextRestoredCount,
      disposed,
      defaultQuality: normalizedDefaultQuality,
      activeQuality: resolved.id,
      activeQualityPreset: deepClone(resolved.preset),
      registeredQualityIds: [...qualityMap.keys()].sort(),
      registeredAdapters: [...adapterMap.keys()].sort(),
      ruleCount: ruleList.length,
      ruleNames: ruleList.map((r) => r.name),
      waterProximityRadiusM: radiusM,
      waterCellSizeM: cellSizeM,
      waterChunkCount: chunkWaterMap.size,
      waterBoxCount: totalWaterBoxCount,
      waterGridCellCount: waterGrid.size,
      largeWaterBoxCount: largeWaterBoxes.size,
      adapterErrorCount,
      lastAdapterErrors: deepClone(lastAdapterErrors),
      lastFrame: lastFrame ? deepClone(lastFrame) : null,
      lastState: lastState ? deepClone(lastState) : null,
    });
  }

  const api = {
    // Quality presets
    registerQualityPreset,
    unregisterQualityPreset,
    getQualityPreset,
    listQualityPresets,
    setQuality,
    getQuality,

    // Adapters & rules
    registerAdapter,
    unregisterAdapter,
    getAdapter,
    useAtmosphereRule,

    // O(1) water AABB spatial cache
    setChunkWaterBounds,
    removeChunkWaterBounds,
    clearWaterBounds,
    isCameraNearWater,

    // Frame sync & lifecycle
    syncFrame,
    getEvidence,
    onContextLost,
    onContextRestored,
    dispose,

    get version() {
      return version;
    },
    get frameCount() {
      return frameCount;
    },
    get isContextLost() {
      return contextLost;
    },
    get isDisposed() {
      return disposed;
    },
  };

  // Bootstrap initial quality presets
  if (isPlainObject(qualityPresets)) {
    for (const [id, preset] of Object.entries(qualityPresets)) {
      if (FORBIDDEN_KEYS.has(id)) continue;
      registerQualityPreset(id, preset);
    }
  }
  if (!qualityMap.has(normalizedDefaultQuality)) {
    registerQualityPreset(normalizedDefaultQuality, FALLBACK_QUALITY_PRESET);
  }

  // Bootstrap initial adapters
  if (isPlainObject(adapters)) {
    for (const [name, adapter] of Object.entries(adapters)) {
      if (FORBIDDEN_KEYS.has(name) || adapter == null) continue;
      registerAdapter(name, adapter);
    }
  }

  // Bootstrap initial rules
  if (Array.isArray(rules)) {
    for (const item of rules) {
      if (typeof item === "function") {
        useAtmosphereRule(item);
      } else if (isPlainObject(item) && typeof item.fn === "function") {
        useAtmosphereRule(item.fn, { priority: item.priority, name: item.name });
      }
    }
  }

  return api;
}
