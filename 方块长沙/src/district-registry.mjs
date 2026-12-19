export const DEFAULT_DISTRICT_CHUNKS = Object.freeze({
  // Welcome chunk (杜甫江阁): intentionally minimal, never preloads heavy district modules.
  '-4_1': Object.freeze([]),
  // 五一广场核心及邻接块
  '-3_0': Object.freeze(['wuyi', 'old-street', 'ambient-city-life']),
  '-2_0': Object.freeze(['wuyi', 'ambient-city-life']),
  '-3_-1': Object.freeze(['wuyi', 'old-street']),
  '-2_-1': Object.freeze(['wuyi']),
  // 橘子洲及沿江水体块
  '-5_0': Object.freeze(['juzizhou', 'water-micro-detail']),
  '-5_1': Object.freeze(['juzizhou', 'water-micro-detail']),
  '-4_0': Object.freeze(['water-micro-detail']),
});

export const DEFAULT_DISTRICT_LOADERS = Object.freeze({
  wuyi: () => import('./wuyi.mjs'),
  juzizhou: () => import('./juzizhou-fireworks.mjs'),
  'old-street': () => import('./old-street-vignettes.mjs'),
  'ambient-city-life': () => import('./ambient-city-life.mjs'),
  'water-micro-detail': () => import('./g4-water-micro-detail.mjs'),
});

export function createDistrictRegistry(
  loaders = DEFAULT_DISTRICT_LOADERS,
  chunkRoutes = DEFAULT_DISTRICT_CHUNKS,
) {
  const loaded = new Map();
  const pending = new Map();

  function resolveDistrictsForChunk(chunkKey) {
    if (typeof chunkKey !== 'string' || !chunkKey) return [];
    const mapped = Object.hasOwn(chunkRoutes, chunkKey) ? chunkRoutes[chunkKey] : null;
    if (!Array.isArray(mapped) || !mapped.length) return [];
    return [...new Set(mapped.filter(id => typeof id === 'string' && Object.hasOwn(loaders, id)))];
  }

  function isDistrictLoaded(id) {
    return loaded.has(id);
  }

  function getLoadedDistricts() {
    return [...loaded.keys()];
  }

  function loadDistrict(id) {
    if (loaded.has(id)) return Promise.resolve(loaded.get(id));
    if (pending.has(id)) return pending.get(id);
    const loader = Object.hasOwn(loaders, id) ? loaders[id] : null;
    if (typeof loader !== 'function') {
      return Promise.reject(new Error(`Unknown district module: ${id}`));
    }
    const promise = Promise.resolve()
      .then(() => loader())
      .then(mod => {
        pending.delete(id);
        loaded.set(id, mod);
        return mod;
      })
      .catch(error => {
        pending.delete(id);
        loaded.delete(id);
        throw error;
      });
    pending.set(id, promise);
    return promise;
  }

  function prefetchDistrictForChunk(chunkKey) {
    const ids = resolveDistrictsForChunk(chunkKey);
    if (!ids.length) return Promise.resolve([]);
    return Promise.allSettled(ids.map(id => loadDistrict(id)));
  }

  return {
    resolveDistrictsForChunk,
    loadDistrict,
    isDistrictLoaded,
    getLoadedDistricts,
    prefetchDistrictForChunk,
  };
}
