import assert from 'node:assert/strict';
import test from 'node:test';
import { createChunkStreamingScheduler, shouldShortCircuitOfflineChunkLoad } from '../src/chunk-streaming.mjs';
import { createSourceModelKit } from '../src/source-model-sites.mjs';
import { createWorld } from '../src/world.mjs';

function testRenderer() {
  return {
    shadowMap: {}, xr: { enabled: false }, capabilities: { getMaxAnisotropy: () => 1 },
    state: { buffers: { depth: { getReversed: () => false } } }, getRenderTarget: () => null,
    getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0, getClearColor: color => color.setHex(0),
    render() {}, setRenderTarget() {}, clearDepth() {}, setPixelRatio() {}, setSize() {}, dispose() {},
  };
}

function setupMockCanvas(t, { withRaf = false } = {}) {
  const originalDocument = globalThis.document;
  const gradient = { addColorStop() {} };
  const drawing = new Proxy({}, { get: (object, key) => object[key] ?? (() => gradient) });
  globalThis.document = { createElement: () => ({ getContext: () => drawing }) };
  t.after(() => {
    if (originalDocument) globalThis.document = originalDocument;
    else delete globalThis.document;
  });
  const defaultView = {
    innerWidth: 800,
    innerHeight: 600,
    ...(withRaf ? { requestAnimationFrame: () => 1 } : {}),
  };
  return { style: {}, ownerDocument: { defaultView }, width: 800, height: 600 };
}

test('shouldShortCircuitOfflineChunkLoad only short-circuits offline without SW controller', () => {
  assert.equal(shouldShortCircuitOfflineChunkLoad(undefined), false);
  assert.equal(shouldShortCircuitOfflineChunkLoad({ onLine: true }), false);
  assert.equal(shouldShortCircuitOfflineChunkLoad({ onLine: false }), true);
  assert.equal(shouldShortCircuitOfflineChunkLoad({ onLine: false, serviceWorker: { controller: null } }), true);
  assert.equal(shouldShortCircuitOfflineChunkLoad({ onLine: false, serviceWorker: { controller: { state: 'activated' } } }), false);
  assert.equal(shouldShortCircuitOfflineChunkLoad({ onLine: true, serviceWorker: { controller: { state: 'activated' } } }), false);
});

test('createChunkStreamingScheduler preserves 1/0 contract, defers only pre-first-frame, and clears on restore/dispose', () => {
  let queued = 2;
  let currentKey = '0_0';
  const scheduler = createChunkStreamingScheduler({
    pump: () => (queued > 0 ? (queued--, 1) : 0),
    hasNeighborhoodInflight: () => queued > 0,
    currentChunkKey: () => currentKey,
  });

  scheduler.beginStartup('0_0');
  assert.equal(scheduler.getStartupChunk(), '0_0');
  // Before first frame renders, defer neighbor builds so welcome screen paints first.
  assert.equal(scheduler.pump(), 0);
  assert.equal(queued, 2);

  // After first frame renders, immediately pump one chunk per frame without idle delay.
  scheduler.markFirstFrameRendered();
  assert.equal(scheduler.pump(), 1);
  assert.equal(scheduler.getStartupChunk(), '0_0');
  assert.equal(scheduler.pump(), 1);
  assert.equal(scheduler.pump(), 0);

  queued = 1;
  scheduler.beginStartup('0_0');
  currentKey = '1_0';
  assert.equal(scheduler.pump(0), 1);
  assert.equal(scheduler.getStartupChunk(), null);

  // clearStartup() immediately lifts deferral even before first frame.
  let queued2 = 1;
  const scheduler2 = createChunkStreamingScheduler({
    pump: () => (queued2 > 0 ? (queued2--, 1) : 0),
    hasNeighborhoodInflight: () => queued2 > 0,
    currentChunkKey: () => '0_0',
  });
  scheduler2.beginStartup('0_0');
  assert.equal(scheduler2.pump(), 0);
  scheduler2.clearStartup();
  assert.equal(scheduler2.getStartupChunk(), null);
  assert.equal(scheduler2.pump(), 1);
  assert.equal(scheduler2.pump(), 0);

  // dispose() stops further pumping.
  queued2 = 1;
  scheduler2.dispose();
  assert.equal(scheduler2.pump(), 0);
});

test('offline with active SW controller allows cached chunk fetch and enters backoff on cache miss', async (t) => {
  const canvas = setupMockCanvas(t);
  const connection = { onLine: false, serviceWorker: { controller: { state: 'activated' } } };
  t.mock.getter(globalThis, 'navigator', () => connection);
  const realNow = performance.now.bind(performance);
  let elapsed = 0;
  t.mock.method(performance, 'now', () => realNow() + elapsed);

  const terrain = { size: 128, resolution: 17, heights: Array(289).fill(10) };
  const tile = (iz, points) => ({
    key: `0_${iz}`, ix: 0, iz, terrain,
    roads: [{ id: iz + 1, kind: 'residential', width: 12, walkable: true, points }],
  });

  const requestedUrls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    requestedUrls.push(String(url));
    if (String(url) === '/cached-start.json') {
      return { ok: true, json: async () => tile(0, [[44, 10, 12], [44, 10, 129]]) };
    }
    // Simulate SW cache miss while offline.
    throw new TypeError('Failed to fetch');
  });

  const sourceModelFactory = options => createSourceModelKit({
    ...options,
    loadModels: async () => ({ catalog: { models: [], sites: [] }, dispose() {} }),
  });
  const manifest = {
    schemaVersion: 1,
    chunkSize: 128,
    start: { x: 44, z: 120 },
    chunks: { '0_0': '/cached-start.json', '0_1': '/uncached-ahead.json' },
  };
  const world = await createWorld({ canvas, manifest, rendererFactory: testRenderer, sourceModelFactory });
  t.after(world.dispose);
  const settle = () => new Promise(resolve => setImmediate(resolve));
  await settle();

  // Start chunk loaded via fetch() even though navigator.onLine === false.
  const initial = world.getState();
  assert.equal(initial.blocked, null);
  assert.ok(Number.isFinite(initial.y));
  assert.ok(requestedUrls.includes('/cached-start.json'));
  assert.equal(requestedUrls.filter(u => u === '/uncached-ahead.json').length, 1);

  // Walking toward uncached neighbor stops safely and respects 2000ms backoff.
  assert.equal(await world.restore({ ...initial, yaw: Math.PI }), true);
  await settle();
  for (let i = 0; i < 160; i++) world.update(0.05, { forward: 1 }, false);
  const stopped = world.getState();
  assert.equal(stopped.blocked?.code, 'chunk-unavailable');
  assert.ok(stopped.z > initial.z && stopped.z < 128 && world.getStandingSupport(stopped));
  assert.equal(requestedUrls.filter(u => u === '/uncached-ahead.json').length, 1);

  // After backoff expires, next update attempts again.
  elapsed += 2001;
  world.update(0, {});
  await settle();
  assert.equal(requestedUrls.filter(u => u === '/uncached-ahead.json').length, 2);
});

test('world.getState() guards non-finite player.groundY when start chunk fails offline without SW', async (t) => {
  const canvas = setupMockCanvas(t);
  t.mock.getter(globalThis, 'navigator', () => ({ onLine: false }));
  let fetches = 0;
  t.mock.method(globalThis, 'fetch', async () => { fetches++; return { ok: false, status: 503 }; });
  const sourceModelFactory = options => createSourceModelKit({
    ...options,
    loadModels: async () => ({ catalog: { models: [], sites: [] }, dispose() {} }),
  });
  const manifest = {
    schemaVersion: 1,
    chunkSize: 128,
    start: { x: 44, z: 64 },
    chunks: { '0_0': '/missing-offline.json' },
  };
  const world = await createWorld({ canvas, manifest, rendererFactory: testRenderer, sourceModelFactory });
  t.after(world.dispose);

  assert.equal(fetches, 0);
  const state = world.getState();
  assert.equal(state.blocked?.code, 'start-chunk-invalid');
  assert.equal(state.activeChunks, 0);
});

test('world.restore() clears startupChunk deferral so pumpStreaming pumps immediately before first render', async (t) => {
  const canvas = setupMockCanvas(t, { withRaf: true });
  const terrain = { size: 128, resolution: 17, heights: Array(289).fill(10) };
  const tile = (iz, points) => ({
    key: `0_${iz}`, ix: 0, iz, terrain,
    roads: [{ id: iz + 1, kind: 'residential', width: 12, walkable: true, points }],
  });
  const sourceModelFactory = options => createSourceModelKit({
    ...options,
    loadModels: async () => ({ catalog: { models: [], sites: [] }, dispose() {} }),
  });
  const manifest = {
    schemaVersion: 1,
    chunkSize: 128,
    start: { x: 44, z: 120 },
    chunks: {
      '0_0': tile(0, [[44, 10, 12], [44, 10, 129]]),
      '0_1': tile(1, [[44, 10, 127], [44, 10, 246]]),
    },
  };
  const world = await createWorld({ canvas, manifest, rendererFactory: testRenderer, sourceModelFactory });
  t.after(world.dispose);

  // Before first render(), startupChunk defers neighbor build.
  assert.equal(world.pumpStreaming(), 0);
  // restore() clears startupChunk so pumpStreaming immediately builds queued neighbor.
  const pose = world.getState();
  assert.equal(await world.restore(pose), true);
  assert.equal(world.pumpStreaming(), 1);
  assert.equal(world.pumpStreaming(), 0);
});
