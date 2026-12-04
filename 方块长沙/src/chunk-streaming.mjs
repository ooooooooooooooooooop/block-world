// Offline chunk request gating and per-frame chunk build scheduling.

/**
 * Only short-circuit chunk network requests when offline AND no Service Worker
 * controls the page. When a Service Worker controller is active, allow fetch()
 * so cached chunks in runtime storage can still be served offline.
 */
export function shouldShortCircuitOfflineChunkLoad(nav = globalThis.navigator) {
  return Boolean(nav && nav.onLine === false && !nav.serviceWorker?.controller);
}

export { createStartupScheduler as createChunkStreamingScheduler } from './startup-scheduler.mjs';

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
