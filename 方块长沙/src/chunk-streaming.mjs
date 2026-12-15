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

const priorities = ['explicit', 'underfoot', 'near', 'visible', 'prefetch'];

// Adapt the pipeline's rejecting request API to the world's nullable load result.
export function createBudgetedChunkStreaming({
  scheduler, resourceRegistry, useWorker, createWorker, sources, keep, priority, prepare,
  fetchChunk, onChange, onError, stageSteps, onPublish, onDetach, onRollback,
}) {
  const tasks = new Map();
  const pipeline = createChunkPipeline({
    scheduler, resourceRegistry, useWorker, createWorker, stageSteps, onPublish, onDetach, onRollback,
    onError: (error, key) => onError?.(key, error, 'building'),
  });
  function promote(key, task, next) {
    if (priorities.indexOf(next) >= priorities.indexOf(task.priority)) return;
    task.priority = next;
    pipeline.requestChunk(key, undefined, { priority: next });
  }
  return {
    request(key, explicit = false) {
      const source = sources[key];
      if (!source) return Promise.resolve(null);
      const rank = explicit ? 'explicit' : priority(key);
      const existing = tasks.get(key);
      if (existing) {
        promote(key, existing, rank);
        return existing.promise;
      }
      const task = { priority: rank, phase: 'fetching' };
      task.promise = pipeline.requestChunk(key, async signal => {
        let dependency;
        try { dependency = prepare?.(key); }
        catch (error) { task.phase = 'building'; throw error; }
        const highPriority = task.priority === 'explicit' || task.priority === 'underfoot';
        const data = typeof source === 'string' ? fetchChunk(source, signal, highPriority ? 'high' : 'auto') : source;
        const [payload] = await Promise.all([data, dependency]);
        task.phase = 'building';
        return payload;
      }, { priority: rank }).catch(error => {
        if (error.name !== 'AbortError') onError?.(key, error, task.phase);
        return null;
      }).finally(() => {
        if (tasks.get(key) === task) tasks.delete(key);
        onChange?.();
      });
      tasks.set(key, task);
      onChange?.();
      return task.promise;
    },
    cancelStale() {
      for (const [key, task] of tasks) {
        if (task.priority === 'explicit') continue;
        if (keep(key)) promote(key, task, priority(key));
        else if (pipeline.cancelChunk(key)) tasks.delete(key);
      }
    },
    pump() { return scheduler.drainBudget('chunks'); },
    has: key => tasks.has(key),
    get size() { return tasks.size; },
    retire: key => pipeline.retireChunk(key),
    dispose() { void pipeline.dispose().catch(() => {}); },
  };
}

export async function fetchChunkBytes(source, signal, priority = 'auto') {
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
