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

export function neighborPriority(key, { cx, cz, fx, fz, pinned, ahead, nearby }) {
  const [ix, iz] = key.split('_').map(Number);
  if (ix === cx && iz === cz) return 'underfoot';
  if (pinned) return 'explicit';
  if (ahead || (nearby && (ix - cx) * fx + (iz - cz) * fz > 0)) return 'near';
  return nearby ? 'visible' : 'prefetch';
}

// Adapt the pipeline's rejecting request API to the world's nullable load result.
export function createBudgetedChunkStreaming({
  scheduler, resourceRegistry, useWorker, createWorker, sources, keep, priority, prepare,
  fetchChunk, onChange, onError, stageSteps, onPublish, onDetach, onRollback,
  maxBackgroundChunks = 2, maxStartsPerFrame = 1, maxCoverHiddenChunks = maxBackgroundChunks + 2,
  maxUploadBytesPerFrame, maxMaterialVariantsPerFrame, isCoverHidden = null,
  isWelcomeLite = null,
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
        const data = typeof source === 'string' ? fetchChunk(source, signal, highPriority ? 'high' : 'auto') : source;
        const [payload] = await Promise.all([data, dependency]);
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

export function prefetchSpawnChunk(manifest) {
  const size = Number(manifest.chunkSize) || 1024;
  const x = Math.floor(manifest.start?.x / size), z = Math.floor(manifest.start?.z / size);
  const key = `${x}_${z}`, source = manifest.chunks?.[key];
  if (typeof source !== 'string' || shouldShortCircuitOfflineChunkLoad()) return null;
  return fetchChunkBytes(source, undefined, 'high').then(data => ({source, data}));
}
