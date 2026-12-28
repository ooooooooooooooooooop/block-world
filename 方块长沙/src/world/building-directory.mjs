/**
 * Generic, city-agnostic, strictly O(1) L3 spatial building directory engine.
 *
 * Pure ES module with zero DOM, Three.js, gameplay, or app dependencies.
 * All spatial parameters, classifiers, archetype resolvers, and provenance
 * validators are injectable at construction time or registered at runtime.
 */

import { classifyRetail } from './retail-classifier.mjs';

export const BUILDING_DIRECTORY_DEFAULTS = Object.freeze({
  cellSizeM: 40,
  maxRadiusM: 80,
  maxResultsCap: 16,
  maxPerBucket: 32,
  defaultDistanceM: 28,
  defaultLimit: 8,
});

function assertPositiveFinite(name, value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive finite number, received: ${String(value)}`);
  }
  return value;
}

function assertPositiveInteger(name, value) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive safe integer, received: ${String(value)}`);
  }
  return value;
}

function assertOptionalFunction(name, fn) {
  if (fn != null && typeof fn !== 'function') {
    throw new TypeError(`${name} must be a function when provided`);
  }
}

/**
 * Extracts a real non-empty building name. Never fabricates placeholder names.
 */
export function extractRealBuildingName(building) {
  if (!building || typeof building !== 'object') return null;
  if (typeof building.name !== 'string') return null;
  const trimmed = building.name.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Normalizes arbitrary tag maps without hardcoding city- or domain-specific keys.
 */
function normalizeTags(building) {
  const raw = building?.tags ?? building?.assetSource?.tags ?? null;
  if (!raw || typeof raw !== 'object') return {};
  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof key !== 'string' || key.length === 0) continue;
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed.length > 0) out[key] = trimmed;
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      out[key] = value;
    } else if (typeof value === 'boolean') {
      out[key] = value;
    }
  }
  return out;
}

/**
 * Default city-agnostic provenance validator.
 * Rejects records without a real name or explicitly marked invalid/fabricated.
 */
export function defaultProvenanceValidator(building) {
  if (!extractRealBuildingName(building)) return false;
  if (building.fabricated === true || building.isPlaceholder === true) return false;
  const prov = building.provenance;
  if (prov === false) return false;
  if (prov && typeof prov === 'object') {
    if (prov.valid === false || prov.fabricated === true || prov.synthetic === true) {
      return false;
    }
  }
  return true;
}

/**
 * Default generic classifier reading open semantic tags without hardcoding
 * any city, brand, or fixed business taxonomy.
 */
export function defaultBuildingClassifier(record) {
  const tags = record?.tags;
  if (tags && typeof tags === 'object') {
    const candidate =
      tags.shop ||
      tags.amenity ||
      tags.office ||
      tags.leisure ||
      tags.tourism ||
      tags.historic ||
      tags.residential ||
      (tags.building && tags.building !== 'yes' ? tags.building : null);
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }
  if (typeof record?.rawBuildingKind === 'string' && record.rawBuildingKind.trim().length > 0) {
    return record.rawBuildingKind.trim();
  }
  return 'building';
}

/**
 * Default archetype resolver: preserves explicit record archetype if present,
 * otherwise returns null so city/domain plugins own archetype resolution.
 */
export function defaultArchetypeResolver(record) {
  if (typeof record?.rawArchetype === 'string' && record.rawArchetype.trim().length > 0) {
    return record.rawArchetype.trim();
  }
  return null;
}

/**
 * Precomputes an axis-aligned 2D bounding box from polygon, explicit bounds,
 * or center + dimensions. Returns null if geometry is invalid.
 */
function computeBounds(building) {
  const polygon = building.polygon ?? building.footprint?.polygon;
  if (Array.isArray(polygon) && polygon.length >= 3) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < polygon.length; i++) {
      const pt = polygon[i];
      const px = Array.isArray(pt) ? Number(pt[0]) : Number(pt?.x);
      const pz = Array.isArray(pt) ? Number(pt[1]) : Number(pt?.z);
      if (!Number.isFinite(px) || !Number.isFinite(pz)) return null;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (pz < minZ) minZ = pz;
      if (pz > maxZ) maxZ = pz;
    }
    if (
      Number.isFinite(minX) &&
      Number.isFinite(maxX) &&
      Number.isFinite(minZ) &&
      Number.isFinite(maxZ)
    ) {
      return { minX, maxX, minZ, maxZ };
    }
    return null;
  }

  const box = building.bounds ?? building.bbox ?? building;
  if (
    box &&
    box.minX != null &&
    box.maxX != null &&
    box.minZ != null &&
    box.maxZ != null
  ) {
    const x0 = Number(box.minX);
    const x1 = Number(box.maxX);
    const z0 = Number(box.minZ);
    const z1 = Number(box.maxZ);
    if (
      Number.isFinite(x0) &&
      Number.isFinite(x1) &&
      Number.isFinite(z0) &&
      Number.isFinite(z1)
    ) {
      return {
        minX: Math.min(x0, x1),
        maxX: Math.max(x0, x1),
        minZ: Math.min(z0, z1),
        maxZ: Math.max(z0, z1),
      };
    }
    return null;
  }

  const px = building.cx ?? building.x ?? building.position?.x ?? (Array.isArray(building.center) ? building.center[0] : null);
  const pz = building.cz ?? building.z ?? building.position?.z ?? (Array.isArray(building.center) ? building.center[1] : null);
  if (px != null && pz != null) {
    const cx = Number(px);
    const cz = Number(pz);
    if (!Number.isFinite(cx) || !Number.isFinite(cz)) return null;
    const halfW = Number.isFinite(Number(building.footprintWidthM)) && Number(building.footprintWidthM) > 0
      ? Number(building.footprintWidthM) * 0.5
      : 0;
    const halfD = Number.isFinite(Number(building.footprintDepthM)) && Number(building.footprintDepthM) > 0
      ? Number(building.footprintDepthM) * 0.5
      : 0;
    return {
      minX: cx - halfW,
      maxX: cx + halfW,
      minZ: cz - halfD,
      maxZ: cz + halfD,
    };
  }

  return null;
}

function compareTopKEntries(distA, nameA, keyA, distB, nameB, keyB) {
  if (distA !== distB) return distA - distB;
  const nameCmp = nameA.localeCompare(nameB);
  if (nameCmp !== 0) return nameCmp;
  return keyA < keyB ? -1 : (keyA > keyB ? 1 : 0);
}

/**
 * Creates a generic, strictly O(1) spatial building directory.
 */
export function createBuildingDirectory({
  cellSizeM = BUILDING_DIRECTORY_DEFAULTS.cellSizeM,
  maxRadiusM = BUILDING_DIRECTORY_DEFAULTS.maxRadiusM,
  maxResultsCap = BUILDING_DIRECTORY_DEFAULTS.maxResultsCap,
  maxPerBucket = BUILDING_DIRECTORY_DEFAULTS.maxPerBucket,
  classifier = null,
  archetypeResolver = null,
  provenanceValidator = null,
} = {}) {
  const safeCellSizeM = assertPositiveFinite('cellSizeM', cellSizeM);
  const safeMaxRadiusM = assertPositiveFinite('maxRadiusM', maxRadiusM);
  const safeMaxResultsCap = assertPositiveInteger('maxResultsCap', maxResultsCap);
  const safeMaxPerBucket = assertPositiveInteger('maxPerBucket', maxPerBucket);

  assertOptionalFunction('classifier', classifier);
  assertOptionalFunction('archetypeResolver', archetypeResolver);
  assertOptionalFunction('provenanceValidator', provenanceValidator);

  const maxGridSpan = Math.max(1, Math.ceil(safeMaxRadiusM / safeCellSizeM));

  // Plugin chains (most recently registered runs first; falls back to defaults).
  const classifiers = [];
  const archetypeResolvers = [];
  if (classifier) classifiers.push(classifier);
  if (archetypeResolver) archetypeResolvers.push(archetypeResolver);
  const activeProvenanceValidator = provenanceValidator ?? defaultProvenanceValidator;

  let pluginRevision = 0;

  // Global spatial grid: cellKey ("gx_gz") -> Record[]
  const buckets = new Map();
  // Chunk ownership index: chunkKey -> { cells: Set<cellKey>, recordCount: number }
  const chunkIndex = new Map();
  let buildingCount = 0;
  let totalBucketEntries = 0;
  let lastQuery = null;

  function resolveClassification(record) {
    for (let i = classifiers.length - 1; i >= 0; i--) {
      const result = classifiers[i](record);
      if (typeof result === 'string' && result.trim().length > 0) {
        return result.trim();
      }
      if (result && typeof result === 'object' && typeof result.buildingKind === 'string' && result.buildingKind.trim().length > 0) {
        return result.buildingKind.trim();
      }
    }
    return defaultBuildingClassifier(record);
  }

  function resolveArchetype(record) {
    for (let i = archetypeResolvers.length - 1; i >= 0; i--) {
      const result = archetypeResolvers[i](record);
      if (typeof result === 'string' && result.trim().length > 0) {
        return result.trim();
      }
      if (result && typeof result === 'object') {
        return result;
      }
    }
    return defaultArchetypeResolver(record);
  }

  function syncRecordPlugins(record) {
    if (record.pluginRevision === pluginRevision) return;
    record.buildingKind = resolveClassification(record);
    record.archetype = resolveArchetype(record);
    record.pluginRevision = pluginRevision;
  }

  function registerClassifier(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('classifier must be a function');
    }
    classifiers.push(fn);
    pluginRevision += 1;
    return function unregisterClassifier() {
      const idx = classifiers.lastIndexOf(fn);
      if (idx !== -1) {
        classifiers.splice(idx, 1);
        pluginRevision += 1;
      }
    };
  }

  function registerArchetypeResolver(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('archetypeResolver must be a function');
    }
    archetypeResolvers.push(fn);
    pluginRevision += 1;
    return function unregisterArchetypeResolver() {
      const idx = archetypeResolvers.lastIndexOf(fn);
      if (idx !== -1) {
        archetypeResolvers.splice(idx, 1);
        pluginRevision += 1;
      }
    };
  }

  function evictChunk(chunkKey) {
    if (typeof chunkKey !== 'string' || chunkKey.length === 0) return false;
    const meta = chunkIndex.get(chunkKey);
    if (!meta) return false;

    for (const cellKey of meta.cells) {
      const bucket = buckets.get(cellKey);
      if (!bucket) continue;
      let writeIdx = 0;
      for (let i = 0; i < bucket.length; i++) {
        if (bucket[i].chunkKey !== chunkKey) {
          bucket[writeIdx++] = bucket[i];
        } else {
          totalBucketEntries -= 1;
        }
      }
      if (writeIdx === 0) {
        buckets.delete(cellKey);
      } else {
        bucket.length = writeIdx;
      }
    }

    buildingCount -= meta.recordCount;
    chunkIndex.delete(chunkKey);
    return true;
  }

  function indexChunk(chunkKey, buildings) {
    if (typeof chunkKey !== 'string' || chunkKey.length === 0) {
      throw new TypeError('chunkKey must be a non-empty string');
    }

    // Incremental update: replace previous records for this chunk cleanly.
    if (chunkIndex.has(chunkKey)) {
      evictChunk(chunkKey);
    }

    if (!buildings || typeof buildings[Symbol.iterator] !== 'function') {
      return { chunkKey, indexedCount: 0, skippedCount: 0, bucketCount: 0 };
    }

    const touchedCells = new Set();
    let indexedCount = 0;
    let skippedCount = 0;

    for (const raw of buildings) {
      const name = extractRealBuildingName(raw);
      if (!name) {
        skippedCount += 1;
        continue;
      }
      if (!activeProvenanceValidator(raw, { chunkKey, name })) {
        skippedCount += 1;
        continue;
      }

      const bounds = computeBounds(raw);
      if (!bounds) {
        skippedCount += 1;
        continue;
      }

      const id = raw.id != null ? String(raw.id) : `${chunkKey}#${indexedCount}`;
      const sourceKey =
        typeof raw.sourceKey === 'string' && raw.sourceKey.trim().length > 0
          ? raw.sourceKey.trim()
          : (typeof raw.assetSource?.key === 'string' && raw.assetSource.key.trim().length > 0
              ? raw.assetSource.key.trim()
              : null);
      const tags = normalizeTags(raw);
      const cx = (bounds.minX + bounds.maxX) * 0.5;
      const cz = (bounds.minZ + bounds.maxZ) * 0.5;
      const footprintWidthM = Number((bounds.maxX - bounds.minX).toFixed(1));
      const footprintDepthM = Number((bounds.maxZ - bounds.minZ).toFixed(1));
      const retailInfo = classifyRetail({
        name,
        tags,
        footprintWidthM: Number.isFinite(Number(raw.footprintWidthM)) ? Number(raw.footprintWidthM) : footprintWidthM,
        footprintDepthM: Number.isFinite(Number(raw.footprintDepthM)) ? Number(raw.footprintDepthM) : footprintDepthM,
      });

      const record = {
        id,
        sourceKey,
        chunkKey,
        name,
        tags,
        rawBuildingKind: typeof raw.buildingKind === 'string' ? raw.buildingKind : null,
        rawArchetype: typeof raw.archetype === 'string' ? raw.archetype : null,
        retailClass: retailInfo.retailClass,
        retailShopSubtype: retailInfo.shopSubtype,
        retailArchetypeId: retailInfo.archetypeId,
        retailBasis: retailInfo.basis,
        retailConfidence: retailInfo.confidence,
        buildingKind: null,
        archetype: null,
        pluginRevision: -1,
        cx,
        cz,
        minX: bounds.minX,
        maxX: bounds.maxX,
        minZ: bounds.minZ,
        maxZ: bounds.maxZ,
        footprintWidthM,
        footprintDepthM,
        dedupKey: sourceKey || `${chunkKey}:${id}`,
      };
      syncRecordPlugins(record);

      const minGx = Math.floor(bounds.minX / safeCellSizeM);
      const maxGx = Math.floor(bounds.maxX / safeCellSizeM);
      const minGz = Math.floor(bounds.minZ / safeCellSizeM);
      const maxGz = Math.floor(bounds.maxZ / safeCellSizeM);

      for (let gz = minGz; gz <= maxGz; gz++) {
        for (let gx = minGx; gx <= maxGx; gx++) {
          const cellKey = `${gx}_${gz}`;
          let bucket = buckets.get(cellKey);
          if (!bucket) {
            bucket = [];
            buckets.set(cellKey, bucket);
          }
          bucket.push(record);
          totalBucketEntries += 1;
          touchedCells.add(cellKey);
        }
      }

      indexedCount += 1;
    }

    if (indexedCount > 0) {
      chunkIndex.set(chunkKey, { cells: touchedCells, recordCount: indexedCount });
      buildingCount += indexedCount;
    }

    return {
      chunkKey,
      indexedCount,
      skippedCount,
      bucketCount: touchedCells.size,
    };
  }

  function queryNearby({
    x,
    z,
    maxDistanceM = BUILDING_DIRECTORY_DEFAULTS.defaultDistanceM,
    limit = BUILDING_DIRECTORY_DEFAULTS.defaultLimit,
    filter = null,
  } = {}) {
    const qx = Number(x);
    const qz = Number(z);
    if (!Number.isFinite(qx) || !Number.isFinite(qz)) return [];

    const rawRadius = maxDistanceM == null ? BUILDING_DIRECTORY_DEFAULTS.defaultDistanceM : Number(maxDistanceM);
    if (!Number.isFinite(rawRadius) || rawRadius < 0) return [];
    const radius = Math.min(safeMaxRadiusM, rawRadius);

    const rawLimit = limit == null ? BUILDING_DIRECTORY_DEFAULTS.defaultLimit : Number(limit);
    if (!Number.isFinite(rawLimit) || rawLimit <= 0) return [];
    const maxResults = Math.min(safeMaxResultsCap, Math.max(1, Math.floor(rawLimit)));

    const hasFilter = typeof filter === 'function';

    // Strict O(1) cell bounds: centerGx ± gridSpan eliminates floating-point boundary overshoot.
    const centerGx = Math.floor(qx / safeCellSizeM);
    const centerGz = Math.floor(qz / safeCellSizeM);
    const gridSpan = Math.min(maxGridSpan, Math.max(1, Math.ceil(radius / safeCellSizeM)));
    const minGx = centerGx - gridSpan;
    const maxGx = centerGx + gridSpan;
    const minGz = centerGz - gridSpan;
    const maxGz = centerGz + gridSpan;

    const topK = [];
    const seenBestDist = new Map();
    let cellsScanned = 0;
    let bucketsHit = 0;
    let recordsVisited = 0;

    for (let gz = minGz; gz <= maxGz; gz++) {
      for (let gx = minGx; gx <= maxGx; gx++) {
        cellsScanned += 1;
        const bucket = buckets.get(`${gx}_${gz}`);
        if (!bucket || bucket.length === 0) continue;
        bucketsHit += 1;

        const bucketLimit = Math.min(bucket.length, safeMaxPerBucket);
        for (let i = 0; i < bucketLimit; i++) {
          recordsVisited += 1;
          const b = bucket[i];

          const ddx = qx < b.minX ? b.minX - qx : (qx > b.maxX ? qx - b.maxX : 0);
          const ddz = qz < b.minZ ? b.minZ - qz : (qz > b.maxZ ? qz - b.maxZ : 0);
          const dist = Math.hypot(ddx, ddz);
          if (dist > radius) continue;

          const prevBest = seenBestDist.get(b.dedupKey);
          if (prevBest !== undefined && prevBest <= dist) continue;

          // Early reject before allocating view objects if top-K is already full and strictly better.
          let existingIdx = -1;
          if (prevBest !== undefined) {
            for (let j = 0; j < topK.length; j++) {
              if (topK[j].dedupKey === b.dedupKey) {
                existingIdx = j;
                break;
              }
            }
          } else if (topK.length >= maxResults) {
            const worst = topK[topK.length - 1];
            if (
              compareTopKEntries(dist, b.name, b.dedupKey, worst.exactDist, worst.item.name, worst.dedupKey) >= 0
            ) {
              continue;
            }
          }

          syncRecordPlugins(b);

          const item = {
            id: b.id,
            sourceKey: b.sourceKey,
            name: b.name,
            tags: { ...b.tags },
            buildingKind: b.buildingKind,
            archetype: b.archetype,
            retailClass: b.retailClass,
            retailShopSubtype: b.retailShopSubtype,
            retailArchetypeId: b.retailArchetypeId,
            retailBasis: b.retailBasis,
            retailConfidence: b.retailConfidence,
            distanceMeters: Number(dist.toFixed(1)),
            exactDistanceM: dist,
            footprintWidthM: b.footprintWidthM,
            footprintDepthM: b.footprintDepthM,
            cx: b.cx,
            cz: b.cz,
            chunkKey: b.chunkKey,
          };

          if (hasFilter && !filter(item)) continue;

          seenBestDist.set(b.dedupKey, dist);

          if (existingIdx !== -1) {
            topK.splice(existingIdx, 1);
          }

          // Fixed-length ordered top-K insertion (never collects all + .sort()).
          let insertAt = topK.length;
          while (
            insertAt > 0 &&
            compareTopKEntries(
              dist,
              item.name,
              b.dedupKey,
              topK[insertAt - 1].exactDist,
              topK[insertAt - 1].item.name,
              topK[insertAt - 1].dedupKey,
            ) < 0
          ) {
            insertAt -= 1;
          }

          topK.splice(insertAt, 0, { exactDist: dist, dedupKey: b.dedupKey, item });
          if (topK.length > maxResults) {
            topK.pop();
          }
        }
      }
    }

    const maxCellsBound = (2 * maxGridSpan + 1) ** 2;
    lastQuery = Object.freeze({
      cellsScanned,
      bucketsHit,
      recordsVisited,
      resultsReturned: topK.length,
      gridSpan,
      maxCellsBound,
      maxRecordsBound: maxCellsBound * safeMaxPerBucket,
    });

    const results = new Array(topK.length);
    for (let i = 0; i < topK.length; i++) {
      results[i] = topK[i].item;
    }
    return results;
  }

  function getStats() {
    const maxCellsBound = (2 * maxGridSpan + 1) ** 2;
    return {
      chunkCount: chunkIndex.size,
      buildingCount,
      bucketCount: buckets.size,
      totalBucketEntries,
      cellSizeM: safeCellSizeM,
      maxRadiusM: safeMaxRadiusM,
      maxResultsCap: safeMaxResultsCap,
      maxPerBucket: safeMaxPerBucket,
      maxGridSpan,
      maxCellsBound,
      maxRecordsBound: maxCellsBound * safeMaxPerBucket,
      classifierCount: classifiers.length,
      archetypeResolverCount: archetypeResolvers.length,
      lastQuery,
    };
  }

  function clear() {
    buckets.clear();
    chunkIndex.clear();
    buildingCount = 0;
    totalBucketEntries = 0;
    lastQuery = null;
  }

  return Object.freeze({
    indexChunk,
    evictChunk,
    queryNearby,
    registerClassifier,
    registerArchetypeResolver,
    getStats,
    clear,
  });
}
