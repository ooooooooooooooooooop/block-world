/**
 * 通用空间近距 / 门户室内驻留管理器。
 *
 * 状态机：'unloaded' -> 'hydrating' -> 'resident' -> 'evicting' -> 'unloaded'
 * 滞后防抖：
 *   - 距任一 portal <= radiusHydrate 触发水合；
 *   - 处于 'resident' 且距所有 portal >= radiusEvict 持续 >= evictCooldownMs 才触发回收；
 *   - 冷却期内再次靠近（< radiusEvict）立即取消回收计时。
 * 代次保护：
 *   - 异步水合返回时若已 dispose()、代次已切换或被取消，丢弃过期结果，绝不挂载泄漏。
 */

function extractXZ(point) {
  if (!point) return null;
  if (Array.isArray(point)) {
    const x = Number(point[0]);
    const z = Number(point[1]);
    return Number.isFinite(x) && Number.isFinite(z) ? [x, z] : null;
  }
  const x = Number(point.x);
  const z = Number(point.z);
  return Number.isFinite(x) && Number.isFinite(z) ? [x, z] : null;
}

function minPortalDistance(playerPos, portals) {
  const player = extractXZ(playerPos);
  if (!player || !portals.length) return Infinity;
  let minDist = Infinity;
  for (const portal of portals) {
    const p = extractXZ(portal);
    if (!p) continue;
    const dist = Math.hypot(player[0] - p[0], player[1] - p[1]);
    if (dist < minDist) minDist = dist;
  }
  return minDist;
}

export function createIndoorResidencyManager({
  loadData,
  hydrate,
  evict,
  discard,
  portals = [],
  radiusHydrate = 90,
  radiusEvict = 160,
  evictCooldownMs = 8000,
} = {}) {
  let state = 'unloaded';
  let disposed = false;
  let generation = 0;
  let activeHydratePromise = null;
  let evictSinceMs = null;
  let lastReason = null;

  function getState() {
    return state;
  }

  function cancelEvictTimer() {
    evictSinceMs = null;
  }

  function requestHydrate(reason = 'explicit') {
    if (disposed) return Promise.resolve(null);
    if (state === 'resident') return Promise.resolve({ state: 'resident', reason });
    if (activeHydratePromise) return activeHydratePromise;

    cancelEvictTimer();
    const myGen = ++generation;
    state = 'hydrating';
    lastReason = reason;

    let rawPromise;
    try {
      rawPromise = typeof loadData === 'function' ? loadData() : null;
    } catch (error) {
      if (!disposed && myGen === generation && state === 'hydrating') {
        state = 'unloaded';
      }
      return Promise.reject(error);
    }

    const promise = Promise.resolve(rawPromise)
      .then((data) => {
        if (disposed || myGen !== generation || state !== 'hydrating') {
          if (typeof discard === 'function' && data !== undefined && data !== null) {
            discard(data, { reason: disposed ? 'disposed' : 'stale-generation', generation: myGen });
          }
          return null;
        }
        const result = typeof hydrate === 'function' ? hydrate(data, { reason, generation: myGen }) : data;
        if (typeof hydrate === 'function' && (result === null || result === false)) {
          state = 'unloaded';
          return result;
        }
        state = 'resident';
        return result;
      })
      .finally(() => {
        if (activeHydratePromise === promise) {
          activeHydratePromise = null;
        }
      });

    // Ensure state reverts cleanly if loadData/hydrate throws.
    promise.catch(() => {
      if (!disposed && myGen === generation && state === 'hydrating') {
        state = 'unloaded';
      }
    });

    activeHydratePromise = promise;
    return promise;
  }

  function requestEvict(reason = 'explicit') {
    if (disposed) return false;
    cancelEvictTimer();

    if (state === 'hydrating') {
      // Advance generation so in-flight hydrate discards its result on completion.
      generation += 1;
      activeHydratePromise = null;
      state = 'unloaded';
      lastReason = reason;
      return true;
    }

    if (state !== 'resident') return false;

    generation += 1;
    state = 'evicting';
    lastReason = reason;
    try {
      if (typeof evict === 'function') {
        evict({ reason, generation });
      }
    } finally {
      state = 'unloaded';
    }
    return true;
  }

  function update(playerPos, nowMs = Date.now()) {
    if (disposed) return state;
    const dist = minPortalDistance(playerPos, portals);

    if (state === 'unloaded') {
      cancelEvictTimer();
      if (dist <= radiusHydrate) {
        requestHydrate('proximity');
      }
      return state;
    }

    if (state === 'resident') {
      if (dist >= radiusEvict) {
        if (evictSinceMs === null) {
          evictSinceMs = nowMs;
        } else if (nowMs - evictSinceMs >= evictCooldownMs) {
          requestEvict('cooldown');
        }
      } else {
        cancelEvictTimer();
      }
      return state;
    }

    return state;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    generation += 1;
    activeHydratePromise = null;
    cancelEvictTimer();
    const prevState = state;
    state = 'evicting';
    try {
      if (prevState === 'resident' && typeof evict === 'function') {
        evict({ reason: 'dispose', generation });
      }
    } finally {
      state = 'unloaded';
    }
  }

  return {
    update,
    requestHydrate,
    requestEvict,
    getState,
    dispose,
    get isDisposed() {
      return disposed;
    },
    get lastReason() {
      return lastReason;
    },
    get evictPending() {
      return evictSinceMs !== null;
    },
    portals,
    radiusHydrate,
    radiusEvict,
    evictCooldownMs,
  };
}
