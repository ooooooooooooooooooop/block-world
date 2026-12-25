import assert from 'node:assert/strict';
import test from 'node:test';
import { createFrameBudgetScheduler } from '../src/frame-budget.mjs';
import { createSourceModelKit } from '../src/source-model-sites.mjs';
import { createMobileMemoryGovernor, detectMobileRenderProfile } from '../src/world-render-policy.mjs';
import { createWorld } from '../src/world.mjs';
import { rendererFactory } from './helpers/city-route-world.mjs';

const emptySourceModelFactory = options =>
  createSourceModelKit({
    ...options,
    loadModels: async () => ({
      catalog: { schemaVersion: 1, models: [], sites: [] },
      ids: () => [],
      get: () => null,
      load: async () => null,
      dispose() {},
    }),
  });

function makeChunkPayload(key) {
  const [ix, iz] = key.split('_').map(Number);
  return {
    key,
    ix,
    iz,
    terrain: {
      size: 1024,
      resolution: 17,
      heights: Array(17 * 17).fill(35),
    },
    roads: [],
    buildings: [],
    water: [],
    pois: [],
  };
}

function makeManifest(keys) {
  const chunks = {};
  for (const key of keys) chunks[key] = `./mock-chunks/${key}.json`;
  return {
    schemaVersion: 1,
    chunkSize: 1024,
    origin: { x: 0, y: 35, z: 0 },
    start: { x: 0, y: 35, z: 0 },
    bounds: { minX: -6000, maxX: 2000, minZ: -2000, maxZ: 3000 },
    chunks,
  };
}

function withMobileMockEnv(t, { onFetch }) {
  const prevFetch = globalThis.fetch;
  const prevDocument = globalThis.document;
  const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

  const gradient = { addColorStop() {} };
  const drawing = new Proxy(
    { measureText: text => ({ width: text.length * 10 }) },
    { get: (obj, prop) => obj[prop] ?? (() => gradient) },
  );

  const mockNav = {
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    userAgentData: { mobile: true },
    maxTouchPoints: 5,
    deviceMemory: 4,
    hardwareConcurrency: 6,
    onLine: true,
  };

  const mockWindow = {
    innerWidth: 390,
    innerHeight: 844,
    devicePixelRatio: 2,
    navigator: mockNav,
    matchMedia: query => ({
      matches: query.includes('pointer: coarse'),
      addEventListener() {},
      removeEventListener() {},
    }),
  };

  Object.defineProperty(globalThis, 'navigator', { value: mockNav, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'window', { value: mockWindow, configurable: true, writable: true });
  globalThis.document = {
    hidden: false,
    createElement: () => ({ getContext: () => drawing }),
  };
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).includes('mock-chunks/')) return onFetch(url, init);
    return new Response('{}', { status: 404 });
  };

  t.after(() => {
    globalThis.fetch = prevFetch;
    if (prevDocument !== undefined) globalThis.document = prevDocument;
    else delete globalThis.document;
    if (prevNavigator) Object.defineProperty(globalThis, 'navigator', prevNavigator);
    else delete globalThis.navigator;
    if (prevWindow) Object.defineProperty(globalThis, 'window', prevWindow);
    else delete globalThis.window;
  });

  return {
    canvas: {
      style: {},
      width: mockWindow.innerWidth,
      height: mockWindow.innerHeight,
      ownerDocument: { defaultView: mockWindow, hidden: false },
      addEventListener() {},
      removeEventListener() {},
    },
  };
}

test('mobile memory pressure keeps an explicitly loaded neighborhood chunk pinned', async t => {
  const keys = ['-1_-1', '0_-1', '1_-1', '-1_0', '0_0', '1_0', '-1_1', '0_1', '1_1'];
  const { canvas } = withMobileMockEnv(t, {
    onFetch: async url => {
      const match = String(url).match(/mock-chunks\/([^/]+)\.json$/);
      if (!match) return new Response('{}', { status: 404 });
      return Response.json(makeChunkPayload(match[1]));
    },
  });

  const scheduler = createFrameBudgetScheduler({ enabled: false });
  const manifest = makeManifest(keys);
  const memoryGovernor = createMobileMemoryGovernor({
    ...detectMobileRenderProfile({ isMobileUA: true, deviceMemoryGb: 4 }),
    geometryHighBytes: 1,
    geometryLowBytes: 1,
  });

  let pumping = true;
  const pumpLoop = (async () => {
    while (pumping) {
      scheduler.beginFrame();
      scheduler.drainBudget('chunks');
      await new Promise(resolve => setImmediate(resolve));
    }
  })();

  let world;
  try {
    world = await createWorld({
      canvas,
      manifest,
      pois: [],
      frameScheduler: scheduler,
      memoryGovernor,
      useWorker: false,
      rendererFactory,
      sourceModelFactory: emptySourceModelFactory,
      welcomePreview: false,
    });
  } finally {
    pumping = false;
    await pumpLoop;
  }
  t.after(() => world.dispose());

  const pump = async (count = 1) => {
    for (let i = 0; i < count; i++) {
      scheduler.beginFrame();
      world.pumpStreaming();
      world.update(1 / 60, {}, false);
      await new Promise(resolve => setImmediate(resolve));
    }
  };
  const residentKeys = () => world.debug.getVisibleSurfaceEvidence().map(entry => entry.owner);

  await pump(20);
  assert.equal(memoryGovernor.getSnapshot().stopPrefetch, true, 'real memory governor must enter stopPrefetch');
  assert.ok(residentKeys().includes('0_0'), 'current chunk stays resident');

  // Shared-dock tracking loads the destination chunk explicitly even while stopPrefetch is active.
  const loaded = world.prefetchChunk('1_0', { priority: 'explicit' });
  await pump(30);
  await loaded;
  await pump(20);

  assert.ok(residentKeys().includes('1_0'), 'neighborhood destination chunk must not be evicted by the memory governor');
  assert.equal(world.getBetaRenderState().loadedChunks, 2, 'only the working-set chunks stay resident');
});
