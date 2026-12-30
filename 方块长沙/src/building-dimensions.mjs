import {buildingTags} from './building-assets.mjs';
// Source claims, processed estimates and named evidence overrides remain distinct.
export function positiveMetres(value) {
  if (typeof value==='number') return Number.isFinite(value)&&value>0?value:null;
  if (typeof value!=='string') return null;
  const match=value.trim().match(/^([+]?(?:\d+\.?\d*|\.\d+))\s*(?:m|米)?$/i);
  const parsed=match?Number(match[1]):NaN;
  return Number.isFinite(parsed)&&parsed>0?parsed:null;
}
const first=values=>values.map(positiveMetres).find(value=>value!=null)??null;
export function buildingIdentity(building) {
  const id=typeof building==='object'?(building?.id??building?.osmId??building?.osm_id??building?.tags?.['@id']):building;
  return String(id??'').replace(/^(?:way|relation|node)\//,'');
}
const SHA256_RE = /^[a-f0-9]{64}$/;
const KEY_RE = /^(?:way|relation)\/(\d+)$/;
const VALIDATED_CATALOGS = new WeakSet();
// A single data catalog is shared by all streamed instances. Estimates keep
// their own identity/variance and never become raw OSM height claims.
export function expandRuntimeHeightEvidence(catalog) {
  if (!catalog || catalog._runtimeCompact !== 1) return catalog;
  const src = catalog.entries;
  if (!src || typeof src !== 'object' || Array.isArray(src)) throw new TypeError('Invalid building height evidence catalog');
  const entries = {};
  for (const key in src) {
    if (!Object.prototype.hasOwnProperty.call(src, key)) continue;
    const match = KEY_RE.exec(key);
    const val = src[key];
    if (!match || !Array.isArray(val) || val.length < 2 || val.length > 3) {
      throw new TypeError('Invalid building height estimate ' + key);
    }
    const heightMeters = val[0], varianceMeters2 = val[1], footprintIoU = val.length === 3 ? val[2] : 1;
    if (typeof heightMeters !== 'number' || !Number.isFinite(heightMeters) || heightMeters <= 0 ||
      typeof varianceMeters2 !== 'number' || !Number.isFinite(varianceMeters2) || varianceMeters2 < 0 ||
      typeof footprintIoU !== 'number' || !Number.isFinite(footprintIoU) || footprintIoU <= 0 || footprintIoU > 1) {
      throw new TypeError('Invalid building height estimate ' + key);
    }
    entries[key] = {
      heightMeters,
      varianceMeters2,
      footprintIoU,
      recordId: 'osm' + match[1] + 'CHN',
    };
  }
  const {_runtimeCompact, _validated, ...rest} = catalog;
  const expanded = {...rest, entries};
  VALIDATED_CATALOGS.add(expanded);
  Object.defineProperty(expanded, '_validated', { value: true, writable: true, configurable: true, enumerable: false });
  return expanded;
}

export function validateBuildingHeightEvidence(catalog) {
  if (catalog == null) return null;
  if (catalog._runtimeCompact === 1) return expandRuntimeHeightEvidence(catalog);
  if (VALIDATED_CATALOGS.has(catalog)) return catalog;
  if (catalog.schemaVersion !== 1 || catalog.units !== 'metres' || catalog.method !== 'external-height-estimate' ||
    catalog.independentMeasurement !== false || catalog.reviewRequired !== true ||
    !SHA256_RE.test(catalog.sourceSha256 ?? '') || !catalog.provider || !catalog.license ||
    !catalog.entries || typeof catalog.entries !== 'object' || Array.isArray(catalog.entries)) {
    throw new TypeError('Invalid building height evidence catalog');
  }
  const policy = catalog.policy;
  if (!policy || ![policy.minFootprintIoU, policy.minHeightMeters, policy.maxRelativeStdDev].every(Number.isFinite) ||
    policy.minFootprintIoU < .95 || policy.minFootprintIoU > 1 || policy.minHeightMeters < 2.5 ||
    !(policy.maxRelativeStdDev > 0 && policy.maxRelativeStdDev <= .35)) throw new TypeError('Invalid building height eligibility policy');
  const minHeight = policy.minHeightMeters, minIoU = policy.minFootprintIoU, maxVarRatio = policy.maxRelativeStdDev * policy.maxRelativeStdDev;
  const entries = catalog.entries;
  for (const key in entries) {
    if (!Object.prototype.hasOwnProperty.call(entries, key)) continue;
    const entry = entries[key], match = KEY_RE.exec(key);
    if (!match || !entry || typeof entry !== 'object' || entry.recordId !== 'osm' + match[1] + 'CHN' ||
      typeof entry.heightMeters !== 'number' || !Number.isFinite(entry.heightMeters) || entry.heightMeters < minHeight ||
      typeof entry.varianceMeters2 !== 'number' || !Number.isFinite(entry.varianceMeters2) || entry.varianceMeters2 < 0 ||
      typeof entry.footprintIoU !== 'number' || !Number.isFinite(entry.footprintIoU) || entry.footprintIoU < minIoU || entry.footprintIoU > 1 ||
      entry.varianceMeters2 / (entry.heightMeters * entry.heightMeters) > maxVarRatio ||
      !SHA256_RE.test(entry.sourceFootprintSha256 ?? '')) throw new TypeError('Invalid building height estimate ' + key);
  }
  VALIDATED_CATALOGS.add(catalog);
  Object.defineProperty(catalog, '_validated', { value: true, writable: true, configurable: true, enumerable: false });
  return catalog;
}

export function partitionBuildingHeightEvidenceByChunk(catalog, chunkAssetKeysMap) {
  const validated = validateBuildingHeightEvidence(catalog);
  if (!validated) throw new TypeError('Invalid building height evidence catalog');
  if (validated.schemaVersion !== 1 || validated.units !== 'metres' ||
    validated.method !== 'external-height-estimate' ||
    !SHA256_RE.test(validated.sourceSha256 ?? '') ||
    typeof validated.provider !== 'string' || !validated.provider) {
    throw new TypeError('Invalid building height evidence catalog');
  }
  if (!chunkAssetKeysMap || typeof chunkAssetKeysMap !== 'object') {
    throw new TypeError('Invalid chunk asset key map');
  }
  const mapEntries = chunkAssetKeysMap instanceof Map
    ? [...chunkAssetKeysMap.entries()]
    : Object.entries(chunkAssetKeysMap);
  mapEntries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const meta = {
    schemaVersion: validated.schemaVersion,
    units: validated.units,
    method: validated.method,
    sourceSha256: validated.sourceSha256,
    provider: validated.provider,
  };
  const chunkKeys = [];
  const chunks = {};
  for (const [chunkKey, assetKeys] of mapEntries) {
    if (!assetKeys) continue;
    const matched = [];
    for (const key of assetKeys) {
      if (Object.prototype.hasOwnProperty.call(validated.entries, key)) matched.push(key);
    }
    if (!matched.length) continue;
    matched.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const entries = {};
    for (const key of matched) {
      const entry = validated.entries[key];
      entries[key] = entry.footprintIoU === 1
        ? [entry.heightMeters, entry.varianceMeters2]
        : [entry.heightMeters, entry.varianceMeters2, entry.footprintIoU];
    }
    chunkKeys.push(chunkKey);
    chunks[chunkKey] = { ...meta, _runtimeCompact: 1, chunkKey, entries };
  }
  return { index: { ...meta, chunkKeys }, chunks };
}

export function createChunkedHeightEvidenceResolver(config = {}) {
  const {
    index = null,
    loadChunkHeightEvidence = null,
    fallbackCatalog = null,
  } = config ?? {};
  if (!index) {
    if (fallbackCatalog) {
      const fallback = validateBuildingHeightEvidence(fallbackCatalog);
      return {
        index: null,
        hasChunk: () => false,
        isChunkLoaded: () => false,
        ensureChunk: async () => false,
        evictChunk: () => false,
        getEntry: (key) => (Object.prototype.hasOwnProperty.call(fallback.entries, key) ? fallback.entries[key] : null),
        asCatalog: () => fallback,
      };
    }
    return {
      index: null,
      hasChunk: () => false,
      isChunkLoaded: () => false,
      ensureChunk: async () => false,
      evictChunk: () => false,
      getEntry: () => null,
      asCatalog: () => null,
    };
  }
  if (typeof index !== 'object' || Array.isArray(index) ||
    index.schemaVersion !== 1 || index.units !== 'metres' ||
    index.method !== 'external-height-estimate' ||
    !SHA256_RE.test(index.sourceSha256 ?? '') ||
    typeof index.provider !== 'string' || !index.provider ||
    !Array.isArray(index.chunkKeys) ||
    !index.chunkKeys.every((k) => typeof k === 'string' && k.length > 0)) {
    throw new TypeError('Invalid building height evidence index identity');
  }
  if (index.chunkKeys.length > 0 && typeof loadChunkHeightEvidence !== 'function') {
    throw new TypeError('Height evidence chunk loader required');
  }
  let fallbackEntries = null;
  if (fallbackCatalog) {
    const fallback = validateBuildingHeightEvidence(fallbackCatalog);
    if (fallback.sourceSha256 !== index.sourceSha256) {
      throw new TypeError('Fallback height evidence sourceSha256 mismatch');
    }
    fallbackEntries = Object.create(null);
    for (const key in fallback.entries) {
      if (Object.prototype.hasOwnProperty.call(fallback.entries, key)) {
        fallbackEntries[key] = fallback.entries[key];
      }
    }
  }
  const frozenIndex = Object.freeze({
    ...index,
    chunkKeys: Object.freeze([...index.chunkKeys]),
  });
  const knownChunks = new Set(index.chunkKeys);
  const loadedChunks = new Set();
  const inflight = new Map();
  const chunkKeysMap = new Map();
  const entryRefCounts = new Map();
  const mergedEntries = Object.create(fallbackEntries);
  const catalogView = {
    schemaVersion: index.schemaVersion,
    units: index.units,
    method: index.method,
    sourceSha256: index.sourceSha256,
    provider: index.provider,
    entries: mergedEntries,
  };
  VALIDATED_CATALOGS.add(catalogView);
  Object.defineProperty(catalogView, '_validated', { value: true, writable: true, configurable: true, enumerable: false });
  return {
    index: frozenIndex,
    hasChunk: (chunkKey) => knownChunks.has(chunkKey),
    isChunkLoaded: (chunkKey) => loadedChunks.has(chunkKey),
    evictChunk(chunkKey) {
      inflight.delete(chunkKey);
      if (!loadedChunks.delete(chunkKey)) return false;
      const keys = chunkKeysMap.get(chunkKey);
      chunkKeysMap.delete(chunkKey);
      if (keys) {
        for (const key of keys) {
          const next = (entryRefCounts.get(key) ?? 0) - 1;
          if (next <= 0) {
            entryRefCounts.delete(key);
            delete mergedEntries[key];
          } else {
            entryRefCounts.set(key, next);
          }
        }
      }
      return true;
    },
    async ensureChunk(chunkKey) {
      if (!knownChunks.has(chunkKey)) return false;
      if (loadedChunks.has(chunkKey)) return true;
      if (inflight.has(chunkKey)) return inflight.get(chunkKey);
      let promise;
      promise = (async () => {
        const shard = await loadChunkHeightEvidence(chunkKey);
        if (inflight.get(chunkKey) !== promise) return false;
        if (!shard || typeof shard !== 'object' || Array.isArray(shard)) {
          throw new TypeError(`Invalid height evidence chunk payload for ${chunkKey}`);
        }
        if (typeof shard.chunkKey !== 'string' || shard.chunkKey !== chunkKey) {
          throw new TypeError(`Height evidence chunk key mismatch: expected ${chunkKey}, got ${shard.chunkKey}`);
        }
        if (shard.schemaVersion !== index.schemaVersion ||
          shard.units !== index.units ||
          shard.method !== index.method ||
          shard.provider !== index.provider ||
          shard.sourceSha256 !== index.sourceSha256) {
          throw new TypeError(`Height evidence chunk identity mismatch for ${chunkKey}`);
        }
        if (shard._runtimeCompact !== 1) {
          throw new TypeError(`Invalid height evidence chunk format for ${chunkKey}`);
        }
        const expanded = expandRuntimeHeightEvidence(shard);
        if (inflight.get(chunkKey) !== promise) return false;
        const keys = [];
        for (const key in expanded.entries) {
          if (Object.prototype.hasOwnProperty.call(expanded.entries, key)) {
            mergedEntries[key] = expanded.entries[key];
            entryRefCounts.set(key, (entryRefCounts.get(key) ?? 0) + 1);
            keys.push(key);
          }
        }
        chunkKeysMap.set(chunkKey, keys);
        loadedChunks.add(chunkKey);
        return true;
      })();
      inflight.set(chunkKey, promise);
      try {
        return await promise;
      } finally {
        if (inflight.get(chunkKey) === promise) inflight.delete(chunkKey);
      }
    },
    getEntry(key) {
      if (typeof key !== 'string') return null;
      return mergedEntries[key] ?? null;
    },
    asCatalog: () => catalogView,
  };
}

export function resolveBuildingDimensions(building,overrides={},heightEvidence=null) {
  const b=building&&typeof building==='object'?building:{},known=overrides[buildingIdentity(building)],p=b.heightProvenance;
  const tags=buildingTags(b),finish=result=>volumeDimensions(verticalDimensions(result,tags),b);
  const raw=first([b.sourceHeightMeters,b.heightTag,tags.height,b.rawHeightTag,p?.rawHeightTag,p?.normalizedHeightMeters]);
  const processed=first([b.height,b.heightMeters,p?.adoptedHeightMeters]);
  const levels=first([b.sourceLevels,b.levelsTag,tags['building:levels'],b.rawBuildingLevelsTag,p?.rawBuildingLevelsTag,b.levels])??known?.sourceLevels??null;
  const source=raw??(p?null:processed)??known?.sourceHeightMeters??null;
  if(known) return finish({heightMeters:known.heightMeters,levels:known.levels,sourceHeightMeters:source,decision:known.decision,reviewRequired:known.reviewRequired});
  const estimate=heightEvidence?.entries?.[b.assetSource?.key],method=b.heightSource??p?.method;
  if(estimate&&raw==null&&levels==null&&(processed==null||method==='default-estimate')&&!b.structure&&
    !tags['building:part']&&!['roof','carport'].includes(tags.building))return finish({
      heightMeters:estimate.heightMeters,levels:null,sourceHeightMeters:null,decision:'external-height-estimate',reviewRequired:true,
      heightEvidence:{provider:heightEvidence.provider,recordId:estimate.recordId,varianceMeters2:estimate.varianceMeters2,
        footprintIoU:estimate.footprintIoU,independentMeasurement:false}});
  const height=raw??processed;
  if(height!=null) {
    const estimated=/estimate/.test(b.heightSource??p?.method??'');
    return finish({heightMeters:height,levels,sourceHeightMeters:source,
      decision:estimated?'retain-processed-estimate-needs-review':height>=300?'retain-source-needs-identity-review':'retain-source',
      reviewRequired:estimated||height>=300||Boolean(p?.reviewRequired)});
  }
  if(levels!=null) return finish({heightMeters:levels*3.0,levels,sourceHeightMeters:null,decision:'levels-estimate-needs-review',reviewRequired:true});
  return finish({heightMeters:6,levels,sourceHeightMeters:null,decision:'default-no-valid-source-height',reviewRequired:true});
}

// Source dimensions and a derived solid are different things. A podium/tower
// band must not replace the source height, or restart the facade on every band.
function volumeDimensions(source,building){
  if(!building.volumeBounds)return source;
  const {minHeight,maxHeight}=building.volumeBounds,facade=building.facadeBounds??{minHeight:source.minHeightMeters,maxHeight:source.heightMeters};
  if(![minHeight,maxHeight,facade.minHeight,facade.maxHeight].every(Number.isFinite)||
    minHeight<0||maxHeight<=minHeight||minHeight<facade.minHeight-1e-6||maxHeight>facade.maxHeight+1e-6||
    Math.abs(facade.maxHeight-source.heightMeters)>1e-6||facade.minHeight<0||facade.minHeight>=facade.maxHeight){
    throw new RangeError(`Invalid derived building volume ${building.assetSource?.key??building.id}`);
  }
  return {...source,geometryTopMeters:maxHeight,minHeightMeters:minHeight,bodyHeightMeters:maxHeight-minHeight,
    facadeMinHeightMeters:facade.minHeight,facadeBodyHeightMeters:facade.maxHeight-facade.minHeight,
    minHeightBasis:'derived-solid-band; source facade and top retained',
    verticalWarnings:[...source.verticalWarnings,'derived-volume-requires-place-review'],reviewRequired:true};
}

function verticalDimensions(result,tags){
  const warnings=[],minLevel=positiveMetres(tags['building:min_level'])??0;
  let minHeight=positiveMetres(tags.min_height)??0,basis=minHeight>0?'source-min-height':'ground';
  if(!minHeight&&minLevel&&result.levels>minLevel){minHeight=result.heightMeters*minLevel/result.levels;basis='source-min-level; estimated floor pitch';warnings.push('min-level-height-estimate');}
  if(['roof','carport'].includes(tags.building)&&!minHeight){minHeight=Math.max(0,result.heightMeters-.3);basis='source-shelter-type; authored 0.3m canopy thickness';warnings.push('shelter-thickness-estimate');}
  if(minHeight>=result.heightMeters){warnings.push('min-height-not-below-top; retain top; ignore invalid gap');minHeight=0;basis='invalid-min-height';}
  if(minLevel&&!(result.levels>minLevel))warnings.push('min-level-not-below-level-count');
  const roofShape=tags['roof:shape']??null;
  if(roofShape&&!['flat','none'].includes(roofShape))warnings.push('non-flat-roof-needs-complete-geometry-source');
  return {...result,minHeightMeters:minHeight,bodyHeightMeters:result.heightMeters-minHeight,
    minHeightBasis:basis,minLevel,visibleLevels:result.levels!=null?(result.levels>minLevel?result.levels-minLevel:1):null,
    roofShape,sourceRoofHeightMeters:positiveMetres(tags['roof:height']),verticalWarnings:warnings,
    reviewRequired:result.reviewRequired||warnings.length>0};
}
