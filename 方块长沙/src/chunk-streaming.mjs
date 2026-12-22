// Offline chunk request gating and per-frame chunk build scheduling.
import { createChunkPipeline } from './chunk-pipeline.mjs';

/**
 * Only short-circuit chunk network requests when offline AND no Service Worker
 * controls the page. When a Service Worker controller is active, allow fetch()
 * so cached chunks in runtime storage can still be served offline.
 */
export function shouldShortCircuitOfflineChunkLoad(nav = globalThis.navigator) {
  return Boolean(nav && nav.onLine === false && !nav.serviceWorker?.controller);
}

export { createStartupScheduler as createChunkStreamingScheduler } from './startup-scheduler.mjs';

export function neighborPriority(key, { cx, cz, fx, fz, pinned, ahead, nearby, behind = false, lookaheadKeys = null }) {
  const [ix, iz] = key.split('_').map(Number);
  if (ix === cx && iz === cz) return 'underfoot';
  if (pinned) return 'explicit';
  const isLookahead = lookaheadKeys instanceof Set
    ? lookaheadKeys.has(key)
    : Array.isArray(lookaheadKeys) && lookaheadKeys.includes(key);
  if (ahead || isLookahead || (nearby && (ix - cx) * fx + (iz - cz) * fz > 0)) return 'near';
  if (behind) return 'visible';
  return nearby ? 'visible' : 'prefetch';
}

function hasAvailableChunk(availableChunks, key) {
  if (!availableChunks) return true;
  if (availableChunks instanceof Set) return availableChunks.has(key);
  if (availableChunks instanceof Map) return availableChunks.has(key);
  if (Array.isArray(availableChunks)) return availableChunks.includes(key);
  if (typeof availableChunks === 'object') return Boolean(availableChunks[key]);
  return true;
}

function hasLoadedChunk(loadedKeys, key) {
  if (!loadedKeys) return false;
  if (loadedKeys instanceof Set || loadedKeys instanceof Map) return loadedKeys.has(key);
  if (Array.isArray(loadedKeys)) return loadedKeys.includes(key);
  if (typeof loadedKeys === 'object') return Boolean(loadedKeys[key]);
  return false;
}

function listLoadedChunks(loadedKeys) {
  if (!loadedKeys) return [];
  if (loadedKeys instanceof Set) return [...loadedKeys];
  if (loadedKeys instanceof Map) return [...loadedKeys.keys()];
  if (Array.isArray(loadedKeys)) return loadedKeys.filter(k => typeof k === 'string');
  if (typeof loadedKeys === 'object') return Object.keys(loadedKeys).filter(k => Boolean(loadedKeys[k]));
  return [];
}

/**
 * Pure ride-mode chunk streaming planner.
 * Computes velocity-scaled lookahead prefetch keys, keeps current + trailing chunk
 * until replacement ahead chunks are ready, and bounds total resident chunks.
 */
export function computeRideStreamingPlan({
  x = 0,
  z = 0,
  vx = 0,
  vz = 0,
  fx = 0,
  fz = 0,
  chunkSize = 1024,
  availableChunks = null,
  loadedKeys = null,
  maxResidentChunks = 9,
  lookaheadSeconds = 4.5,
  maxLookaheadChunks = 3,
} = {}) {
  const size = Number.isFinite(chunkSize) && chunkSize > 0 ? chunkSize : 1024;
  const residentCap = Math.max(3, Math.floor(Number.isFinite(maxResidentChunks) ? maxResidentChunks : 9));
  const maxSteps = Math.max(1, Math.min(4, Math.floor(Number.isFinite(maxLookaheadChunks) ? maxLookaheadChunks : 3)));
  const cx = Math.floor((Number.isFinite(x) ? x : 0) / size);
  const cz = Math.floor((Number.isFinite(z) ? z : 0) / size);
  const currentKey = `${cx}_${cz}`;

  const speed = Math.hypot(Number.isFinite(vx) ? vx : 0, Number.isFinite(vz) ? vz : 0);
  let dirX = 0;
  let dirZ = 0;
  if (speed > 0.25) {
    dirX = vx / speed;
    dirZ = vz / speed;
  } else {
    const fLen = Math.hypot(Number.isFinite(fx) ? fx : 0, Number.isFinite(fz) ? fz : 0);
    if (fLen > 1e-4) {
      dirX = fx / fLen;
      dirZ = fz / fLen;
    }
  }

  const hasDir = dirX !== 0 || dirZ !== 0;
  const lookaheadMeters = hasDir
    ? Math.min(maxSteps * size, Math.max(size * 0.75, speed * Math.max(1, Number.isFinite(lookaheadSeconds) ? lookaheadSeconds : 4.5)))
    : 0;
  const aheadKeys = [];
  const aheadSet = new Set();

  if (hasDir && lookaheadMeters > 0) {
    const sampleStep = Math.max(size * 0.4, 128);
    const samples = Math.max(1, Math.ceil(lookaheadMeters / sampleStep));
    for (let i = 1; i <= samples; i += 1) {
      const dist = Math.min(lookaheadMeters, i * sampleStep);
      const tx = Math.floor((x + dirX * dist) / size);
      const tz = Math.floor((z + dirZ * dist) / size);
      const key = `${tx}_${tz}`;
      if (key === currentKey || aheadSet.has(key)) continue;
      if (!hasAvailableChunk(availableChunks, key)) continue;
      aheadSet.add(key);
      aheadKeys.push(key);
      if (aheadKeys.length >= maxSteps + 1) break;
    }
    // At high speed (>14 m/s), include lateral flanking neighbor of the immediate ahead chunk to prevent diagonal gaps.
    if (speed >= 14 && aheadKeys.length > 0) {
      const [ax, az] = aheadKeys[0].split('_').map(Number);
      const sideX = Math.round(-dirZ);
      const sideZ = Math.round(dirX);
      for (const sign of [1, -1]) {
        const flankKey = `${ax + sideX * sign}_${az + sideZ * sign}`;
        if (flankKey !== currentKey && !aheadSet.has(flankKey) && hasAvailableChunk(availableChunks, flankKey)) {
          aheadSet.add(flankKey);
          aheadKeys.push(flankKey);
        }
      }
    }
  }

  let behindKey = null;
  if (hasDir) {
    const bx = cx - Math.round(dirX);
    const bz = cz - Math.round(dirZ);
    const candidate = `${bx}_${bz}`;
    if (candidate !== currentKey && hasAvailableChunk(availableChunks, candidate)) {
      behindKey = candidate;
    }
  }

  // Keep behind chunk protected until the immediate ahead replacement is loaded (or if behind is already loaded).
  const immediateAheadKey = aheadKeys[0] ?? null;
  const replacementReady = immediateAheadKey ? hasLoadedChunk(loadedKeys, immediateAheadKey) : true;
  const behindProtected = Boolean(behindKey && (!replacementReady || hasLoadedChunk(loadedKeys, behindKey)));

  const keepKeys = [];
  const priorityByKey = {};
  const addKeep = (key, rank) => {
    if (!key || Object.prototype.hasOwnProperty.call(priorityByKey, key)) return;
    if (keepKeys.length >= residentCap) return;
    keepKeys.push(key);
    priorityByKey[key] = rank;
  };

  if (hasAvailableChunk(availableChunks, currentKey)) {
    addKeep(currentKey, 'underfoot');
  }
  if (behindProtected && behindKey) {
    addKeep(behindKey, 'visible');
  }
  for (let i = 0; i < aheadKeys.length; i += 1) {
    const key = aheadKeys[i];
    const rank = i === 0 ? (speed >= 10 ? 'explicit' : 'near') : (i === 1 ? 'near' : 'prefetch');
    addKeep(key, rank);
  }

  // Fill remaining resident budget with immediate 3x3 neighbors closest to heading.
  const ringCandidates = [];
  for (let dz = -1; dz <= 1; dz += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      if (dx === 0 && dz === 0) continue;
      const key = `${cx + dx}_${cz + dz}`;
      if (Object.prototype.hasOwnProperty.call(priorityByKey, key)) continue;
      if (!hasAvailableChunk(availableChunks, key)) continue;
      const dot = hasDir ? dx * dirX + dz * dirZ : 0;
      ringCandidates.push({ key, dot, distSq: dx * dx + dz * dz });
    }
  }
  ringCandidates.sort((a, b) => b.dot - a.dot || a.distSq - b.distSq || a.key.localeCompare(b.key));
  for (const item of ringCandidates) {
    if (keepKeys.length >= residentCap) break;
    addKeep(item.key, item.dot > 0 ? 'near' : 'visible');
  }

  const protectedSet = new Set([currentKey, ...aheadKeys]);
  if (behindProtected && behindKey) protectedSet.add(behindKey);
  const keepSet = new Set(keepKeys);

  const loadedList = listLoadedChunks(loadedKeys);
  const evictCandidates = [];
  if (loadedList.length > residentCap) {
    const scored = [];
    for (const key of loadedList) {
      if (protectedSet.has(key)) continue;
      const [kx, kz] = key.split('_').map(Number);
      const distSq = Number.isFinite(kx) && Number.isFinite(kz)
        ? (kx - cx) ** 2 + (kz - cz) ** 2
        : 1e6;
      const inKeep = keepSet.has(key) ? 1 : 0;
      scored.push({ key, inKeep, distSq });
    }
    scored.sort((a, b) => a.inKeep - b.inKeep || b.distSq - a.distSq || a.key.localeCompare(b.key));
    const excess = loadedList.length - residentCap;
    for (let i = 0; i < Math.min(excess, scored.length); i += 1) {
      evictCandidates.push(scored[i].key);
    }
  }

  return Object.freeze({
    currentKey,
    behindKey,
    behindProtected,
    replacementReady,
    speed,
    lookaheadMeters,
    maxResidentChunks: residentCap,
    aheadKeys: Object.freeze(aheadKeys),
    keepKeys: Object.freeze(keepKeys),
    priorityByKey: Object.freeze(priorityByKey),
    evictCandidates: Object.freeze(evictCandidates),
  });
}

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/**
 * Manages target-driven spawn prefetching:
 * - Cancels stale in-flight requests immediately when spawn target changes.
 * - Reuses completed or in-flight downloads for identical chunk sources.
 */
export function createSpawnPrefetchController({
  fetchChunk = fetchChunkBytes,
  maxCachedEntries = 4,
  now = nowMs,
} = {}) {
  const cacheCap = Math.max(1, Math.floor(Number.isFinite(maxCachedEntries) ? maxCachedEntries : 4));
  const completedCache = new Map();
  let active = null;
  let hits = 0;
  let misses = 0;
  let cancelled = 0;
  let totalNetworkMs = 0;
  let lastNetworkMs = 0;

  function touchCache(source, value) {
    if (completedCache.has(source)) completedCache.delete(source);
    completedCache.set(source, value);
    while (completedCache.size > cacheCap) {
      const oldestKey = completedCache.keys().next().value;
      completedCache.delete(oldestKey);
    }
  }

  function cancelActive() {
    if (!active) return false;
    const current = active;
    active = null;
    if (!current.settled) {
      cancelled += 1;
      try {
        current.controller.abort(new DOMException('Superseded by newer spawn target', 'AbortError'));
      } catch {
        // ignore abort errors
      }
      return true;
    }
    return false;
  }

  function resolveKey(manifest, target) {
    const size = Number(manifest?.chunkSize) || 1024;
    if (typeof target === 'string' && target.length > 0) return target;
    const pt = target && typeof target === 'object' ? target : manifest?.start;
    if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.z)) return null;
    return `${Math.floor(pt.x / size)}_${Math.floor(pt.z / size)}`;
  }

  function selectTarget(manifest, target) {
    const key = resolveKey(manifest, target);
    const source = key ? manifest?.chunks?.[key] : null;
    if (typeof source !== 'string' || shouldShortCircuitOfflineChunkLoad()) {
      cancelActive();
      return null;
    }
    if (completedCache.has(source)) {
      hits += 1;
      const data = completedCache.get(source);
      touchCache(source, data);
      if (active && active.source !== source) cancelActive();
      return Promise.resolve({ key, source, data, reused: true });
    }
    if (active && active.source === source && !active.settled) {
      hits += 1;
      return active.promise;
    }
    cancelActive();
    misses += 1;
    const controller = new AbortController();
    const startedAt = now();
    const record = { key, source, controller, settled: false, promise: null };
    let fetchPromise;
    try {
      fetchPromise = Promise.resolve(fetchChunk(source, controller.signal, 'high'));
    } catch (error) {
      fetchPromise = Promise.reject(error);
    }
    record.promise = fetchPromise
      .then(data => {
        record.settled = true;
        const elapsed = Math.max(0, now() - startedAt);
        lastNetworkMs = elapsed;
        totalNetworkMs += elapsed;
        touchCache(source, data);
        if (active === record) active = null;
        return { key, source, data, reused: false };
      })
      .catch(error => {
        record.settled = true;
        if (active === record) active = null;
        if (error?.name === 'AbortError' || controller.signal.aborted) return null;
        throw error;
      });
    active = record;
    return record.promise;
  }

  async function reuseOrFetch(source, signal, priority = 'auto') {
    if (typeof source !== 'string') return source;
    if (completedCache.has(source)) {
      hits += 1;
      const data = completedCache.get(source);
      touchCache(source, data);
      return data;
    }
    if (active && active.source === source && !active.settled) {
      hits += 1;
      const result = await active.promise;
      if (result && result.data !== undefined) return result.data;
    }
    misses += 1;
    const startedAt = now();
    const data = await fetchChunk(source, signal, priority);
    const elapsed = Math.max(0, now() - startedAt);
    lastNetworkMs = elapsed;
    totalNetworkMs += elapsed;
    touchCache(source, data);
    return data;
  }

  function clear() {
    cancelActive();
    completedCache.clear();
  }

  function getState() {
    return Object.freeze({
      activeKey: active ? active.key : null,
      activeSource: active ? active.source : null,
      cachedCount: completedCache.size,
      hits,
      misses,
      cancelled,
      lastNetworkMs,
      totalNetworkMs,
    });
  }

  return Object.freeze({
    selectTarget,
    reuseOrFetch,
    cancelActive,
    clear,
    getState,
  });
}

// Adapt the pipeline's rejecting request API to the world's nullable load result.
export function createBudgetedChunkStreaming({
  scheduler, resourceRegistry, useWorker, createWorker, sources, keep, priority, prepare,
  fetchChunk, onChange, onError, stageSteps, onPublish, onDetach, onRollback,
  maxBackgroundChunks = 2, maxStartsPerFrame = 1, maxCoverHiddenChunks = maxBackgroundChunks + 2,
  maxUploadBytesPerFrame, maxMaterialVariantsPerFrame, isCoverHidden = null,
  isWelcomeLite = null, prefetchController = null,
}) {
  const tasks = new Map();
  const active = new Set();
  if (!Number.isSafeInteger(maxBackgroundChunks) || maxBackgroundChunks < 1) throw new RangeError('Invalid background chunk limit');
  if (!Number.isSafeInteger(maxStartsPerFrame) || maxStartsPerFrame < 1) throw new RangeError('Invalid per-frame start limit');
  if (!Number.isSafeInteger(maxCoverHiddenChunks) || maxCoverHiddenChunks < 1) throw new RangeError('Invalid cover-hidden chunk limit');
  let lastStartFrameId = null;
  let startsInFrame = 0;
  let totalStarts = 0;
  let staleDrops = 0;
  let cancelledStale = 0;
  let lastNetworkMs = 0;
  let totalNetworkMs = 0;
  const critical = rank => rank === 'explicit' || rank === 'underfoot';
  function syncStartFrame() {
    const fid = scheduler?.frameId ?? null;
    if (fid !== null && fid !== lastStartFrameId) {
      lastStartFrameId = fid;
      startsInFrame = 0;
    }
  }
  function canStart(key, rank) {
    syncStartFrame();
    if (rank === 'underfoot') return true;
    const coverHidden = typeof isCoverHidden === 'function' ? Boolean(isCoverHidden()) : Boolean(isCoverHidden);
    if (coverHidden) {
      return active.size < maxCoverHiddenChunks;
    }
    if (scheduler?.frameId != null && !critical(rank) && startsInFrame >= maxStartsPerFrame) {
      return false;
    }
    let background = 0, destinations = 0;
    for (const task of active) {
      if (!critical(task.priority)) background++;
      else if (task.priority === 'explicit') destinations++;
    }
    if (background + destinations >= maxBackgroundChunks + 1) return false;
    return critical(rank) || background < maxBackgroundChunks;
  }
  const pipeline = createChunkPipeline({
    scheduler, resourceRegistry, useWorker, createWorker, stageSteps, onPublish, onDetach, onRollback,
    canStart, maxUploadBytesPerFrame, maxMaterialVariantsPerFrame, isCoverHidden,
    onError: (error, key) => onError?.(key, error, 'building'),
  });
  function rankFor(key, explicit) {
    const next = priority(key);
    return explicit && next !== 'underfoot' ? 'explicit' : next;
  }
  function refresh(key, task) {
    const next = rankFor(key, task.explicit);
    if (task.priority === next) return;
    task.priority = next;
    pipeline.reprioritize(key, next);
  }
  function cancel(key, task) {
    task.cancelled = true;
    cancelledStale++;
    if (!pipeline.cancelChunk(key, undefined, { interruptDecode: true })) return;
    tasks.delete(key);
    active.delete(task);
  }
  return {
    request(key, explicit = false, { replace = false } = {}) {
      const source = sources[key];
      if (!source) return Promise.resolve(null);
      const rank = rankFor(key, explicit);
      const welcomeLite = Boolean(isWelcomeLite?.(key, explicit));
      const existing = tasks.get(key);
      if (existing) {
        if (existing.welcomeLite && !welcomeLite) {
          cancel(key, existing);
        } else {
          existing.explicit ||= explicit;
          refresh(key, existing);
          return existing.promise;
        }
      }
      const task = { explicit, welcomeLite, priority: rank, phase: 'fetching', cancelled: false };
      task.promise = pipeline.requestChunk(key, async signal => {
        if (task.cancelled || signal?.aborted) {
          staleDrops++;
          throw new DOMException('Chunk request cancelled', 'AbortError');
        }
        syncStartFrame();
        if (!critical(task.priority)) startsInFrame++;
        totalStarts++;
        active.add(task);
        let dependency;
        try { dependency = prepare?.(key); }
        catch (error) { task.phase = 'building'; throw error; }
        const highPriority = task.priority === 'explicit' || task.priority === 'underfoot';
        const netStart = nowMs();
        const data = typeof source === 'string'
          ? (prefetchController?.reuseOrFetch
            ? prefetchController.reuseOrFetch(source, signal, highPriority ? 'high' : 'auto')
            : fetchChunk(source, signal, highPriority ? 'high' : 'auto'))
          : source;
        const [payload] = await Promise.all([data, dependency]);
        if (typeof source === 'string') {
          const elapsed = Math.max(0, nowMs() - netStart);
          lastNetworkMs = elapsed;
          totalNetworkMs += elapsed;
        }
        if (task.cancelled || signal?.aborted) {
          staleDrops++;
          throw new DOMException('Chunk request cancelled', 'AbortError');
        }
        task.phase = 'building';
        return payload;
      }, { priority: rank, replace }).catch(error => {
        if (error.name !== 'AbortError' && !task.cancelled) onError?.(key, error, task.phase);
        return null;
      }).finally(() => {
        active.delete(task);
        if (tasks.get(key) === task) tasks.delete(key);
        onChange?.();
      });
      tasks.set(key, task);
      onChange?.();
      return task.promise;
    },
    cancelWelcomeLite() {
      for (const [key, task] of [...tasks]) {
        if (task.welcomeLite) cancel(key, task);
      }
    },
    cancelStale() {
      for (const [key, task] of tasks) {
        if (task.explicit || keep(key)) refresh(key, task);
        else cancel(key, task);
      }
      // A turn can leave every speculative slot occupied by former front
      // neighbors. Reclaim outstanding lower-priority fetches (prefetch first,
      // then visible) for waiting forward/urgent edges without array churn.
      let waitingNeeded = 0;
      let hasWaitingUrgent = false;
      for (const task of tasks.values()) {
        if (active.has(task)) continue;
        if (task.priority === 'near' || task.priority === 'explicit' || task.priority === 'underfoot') {
          waitingNeeded++;
          if (critical(task.priority)) hasWaitingUrgent = true;
        }
      }
      if (waitingNeeded > 0 && !canStart(undefined, hasWaitingUrgent ? 'explicit' : 'near')) {
        for (const victimPriority of ['prefetch', 'visible']) {
          if (waitingNeeded <= 0) break;
          for (const [key, task] of tasks) {
            if (waitingNeeded <= 0) break;
            if (active.has(task) && task.phase === 'fetching' && task.priority === victimPriority) {
              cancel(key, task);
              waitingNeeded--;
            }
          }
        }
      }
    },
    getProgress() {
      syncStartFrame();
      let fetching = 0, building = 0, urgentPending = 0, backgroundPending = 0;
      for (const task of tasks.values()) {
        if (task.phase === 'building') building++;
        else fetching++;
        if (critical(task.priority) || task.priority === 'near') urgentPending++;
        else backgroundPending++;
      }
      const prefetchState = prefetchController?.getState?.() ?? null;
      return {
        pending: tasks.size,
        active: active.size,
        fetching,
        building,
        urgentPending,
        backgroundPending,
        startedThisFrame: startsInFrame,
        totalStarts,
        staleDrops,
        cancelledStale,
        prefetchHits: prefetchState?.hits ?? 0,
        lastNetworkMs,
        totalNetworkMs,
        maxStartsPerFrame,
        maxBackgroundChunks,
      };
    },
    pump() { return scheduler.drainBudget('chunks'); },
    createUploadBatch: pipeline.createUploadBatch,
    has: key => tasks.has(key),
    get size() { return tasks.size; },
    retire: key => pipeline.retireChunk(key),
    dispose() { void pipeline.dispose().catch(() => {}); },
  };
}

export async function fetchChunkBytes(source, signal, priority = 'auto') {
  if (signal?.aborted) {
    throw signal.reason ?? new DOMException('Chunk fetch aborted', 'AbortError');
  }
  const timeout = AbortSignal.timeout(10000);
  const response = await fetch(source, {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    cache: 'default', priority,
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} loading ${source}`);
  return response.arrayBuffer ? response.arrayBuffer() : response.json();
}

export function prefetchSpawnChunk(manifest, options = undefined) {
  if (options?.controller?.selectTarget) {
    return options.controller.selectTarget(manifest, options.chunkKey ?? options.point ?? manifest?.start);
  }
  const size = Number(manifest.chunkSize) || 1024;
  const pt = options?.point ?? manifest.start;
  const key = typeof options?.chunkKey === 'string' && options.chunkKey.length > 0
    ? options.chunkKey
    : `${Math.floor(pt?.x / size)}_${Math.floor(pt?.z / size)}`;
  const source = manifest.chunks?.[key];
  if (typeof source !== 'string' || shouldShortCircuitOfflineChunkLoad()) return null;
  return fetchChunkBytes(source, options?.signal, 'high').then(data => ({source, data}));
}
