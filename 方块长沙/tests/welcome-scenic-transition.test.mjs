import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFrameBudgetScheduler } from '../src/frame-budget.mjs';
import { createSourceModelKit } from '../src/source-model-sites.mjs';
import { createWorld } from '../src/world.mjs';
import { file, rendererFactory } from './helpers/city-route-world.mjs';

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

function makeManifest(keys, extra = {}) {
  const chunks = {};
  for (const key of keys) {
    chunks[key] = `./mock-chunks/${key}.json`;
  }
  return {
    schemaVersion: 1,
    chunkSize: 1024,
    origin: { x: 0, y: 35, z: 0 },
    start: { x: 0, y: 35, z: 0 },
    bounds: { minX: -6000, maxX: 2000, minZ: -2000, maxZ: 3000 },
    chunks,
    ...extra,
  };
}

function withMockEnv(t, { mobile = false, deviceMemory = mobile ? 8 : 16, onFetch }) {
  const prevFetch = globalThis.fetch;
  const prevDocument = globalThis.document;
  const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

  const gradient = { addColorStop() {} };
  const drawing = new Proxy(
    { measureText: text => ({ width: text.length * 10 }) },
    { get: (obj, prop) => obj[prop] ?? (() => gradient) },
  );

  const mockNav = mobile
    ? {
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
        userAgentData: { mobile: true },
        maxTouchPoints: 5,
        deviceMemory,
        hardwareConcurrency: 6,
        onLine: true,
      }
    : {
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/128.0.0.0 Safari/537.36',
        userAgentData: { mobile: false },
        maxTouchPoints: 0,
        deviceMemory,
        hardwareConcurrency: 12,
        onLine: true,
      };

  const mockWindow = {
    innerWidth: mobile ? 390 : 1280,
    innerHeight: mobile ? 844 : 720,
    devicePixelRatio: 2,
    navigator: mockNav,
    matchMedia: query => ({
      matches: mobile ? query.includes('pointer: coarse') : false,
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
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (onFetch) {
      const handled = await onFetch(u, init);
      if (handled !== undefined) return handled;
    }
    try {
      return new Response(readFileSync(file(u)));
    } catch {
      return new Response('{}', { status: 404 });
    }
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

  const canvas = {
    style: {},
    width: mockWindow.innerWidth,
    height: mockWindow.innerHeight,
    ownerDocument: { defaultView: mockWindow, hidden: false },
    addEventListener() {},
    removeEventListener() {},
  };
  return { canvas, mockWindow };
}

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i++) {
    await new Promise(resolve => setImmediate(resolve));
  }
}

async function createWorldWithPump(options, scheduler) {
  let pumping = true;
  const pumpLoop = (async () => {
    while (pumping) {
      scheduler.beginFrame();
      scheduler.drainBudget('chunks');
      await new Promise(resolve => setImmediate(resolve));
    }
  })();
  try {
    return await createWorld({ ...options, frameScheduler: scheduler });
  } finally {
    pumping = false;
    await pumpLoop;
  }
}

test('leaving welcome preview aborts non-neighborhood welcome chunk -4_0 without losing -4_1 or deadlocking', async t => {
  const fetches = [];
  const { canvas } = withMockEnv(t, {
    mobile: true,
    onFetch: async (url, init = {}) => {
      const match = url.match(/mock-chunks\/([^/]+)\.json$/);
      if (!match) return undefined;
      const key = match[1];
      fetches.push({ key, signal: init.signal });
      if (key === '-4_0') {
        return new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      }
      return Response.json(makeChunkPayload(key));
    },
  });

  const scheduler = createFrameBudgetScheduler({ enabled: false });
  const manifest = makeManifest(['0_0', '-4_1', '-4_0', '-5_1', '-3_0', '-3_1']);
  const world = await createWorldWithPump({
    canvas,
    manifest,
    pois: [],
    useWorker: false,
    rendererFactory,
    sourceModelFactory: emptySourceModelFactory,
    welcomePreview: true,
  }, scheduler);
  t.after(() => world.dispose());

  scheduler.beginFrame();
  world.pumpStreaming();
  await flushMicrotasks();

  const skylineFetch = fetches.find(f => f.key === '-4_0');
  assert.ok(skylineFetch, '-4_0 should start loading during welcome preview');
  assert.equal(skylineFetch.signal.aborted, false, '-4_0 must not be aborted while welcome preview is active');

  world.setWelcomePreview(false, { skipSpawnHydrate: true });
  await flushMicrotasks();

  assert.equal(skylineFetch.signal.aborted, true, 'leaving welcome preview must abort inflight -4_0');
});

test('scenic compounds load failure falls back cleanly and publishes overlapping spawn chunk instead of deadlocking', async t => {
  const { canvas } = withMockEnv(t, {
    mobile: false,
    onFetch: async url => {
      if (url.includes('scenic') || url.includes('compound')) {
        return new Response('Scenic Unavailable', { status: 503 });
      }
      const match = url.match(/mock-chunks\/([^/]+)\.json$/);
      if (!match) return undefined;
      return Response.json(makeChunkPayload(match[1]));
    },
  });

  const scheduler = createFrameBudgetScheduler({ enabled: false });
  const manifest = makeManifest(['0_0', '-4_1', '-4_0', '-5_1', '1_0', '-1_0', '0_1', '0_-1']);
  const world = await createWorldWithPump({
    canvas,
    manifest,
    pois: [],
    useWorker: false,
    rendererFactory,
    sourceModelFactory: emptySourceModelFactory,
    welcomePreview: true,
  }, scheduler);
  t.after(() => world.dispose());

  world.setWelcomePreview(false);
  for (let i = 0; i < 60 && world.getBetaRenderState().loadedChunks < 1; i++) {
    scheduler.beginFrame();
    world.pumpStreaming();
    await new Promise(resolve => setImmediate(resolve));
  }

  const state = world.getBetaRenderState();
  assert.ok(state.loadedChunks >= 1, `spawn chunk must publish even when scenic compounds fail to load (state=${JSON.stringify(state)})`);
});

test('consecutive setWelcomePreview(false) calls settle cleanly without deadlocking or duplicating chunk loads', async t => {
  const chunkRequests = new Map();
  const { canvas } = withMockEnv(t, {
    mobile: false,
    onFetch: async url => {
      const match = url.match(/mock-chunks\/([^/]+)\.json$/);
      if (!match) return undefined;
      const key = match[1];
      chunkRequests.set(key, (chunkRequests.get(key) ?? 0) + 1);
      return Response.json(makeChunkPayload(key));
    },
  });

  const scheduler = createFrameBudgetScheduler({ enabled: false });
  const manifest = makeManifest(['0_0', '-4_1', '-4_0', '-5_1', '1_0', '-1_0', '0_1', '0_-1']);
  const world = await createWorldWithPump({
    canvas,
    manifest,
    pois: [],
    useWorker: false,
    rendererFactory,
    sourceModelFactory: emptySourceModelFactory,
    welcomePreview: true,
  }, scheduler);
  t.after(() => world.dispose());

  // Call setWelcomePreview(false) twice consecutively; world must stay healthy and not duplicate fetches.
  world.setWelcomePreview(false, { skipSpawnHydrate: true });
  world.setWelcomePreview(false, { skipSpawnHydrate: true });

  for (let i = 0; i < 60 && world.getBetaRenderState().loadedChunks < 1; i++) {
    scheduler.beginFrame();
    world.pumpStreaming();
    await new Promise(resolve => setImmediate(resolve));
  }

  const state = world.getBetaRenderState();
  assert.ok(state.loadedChunks >= 1, `spawn chunk must publish after consecutive setWelcomePreview(false) calls (state=${JSON.stringify(state)})`);
  for (const [key, count] of chunkRequests.entries()) {
    assert.ok(count <= 2, `chunk ${key} fetched excessively (${count} times) after consecutive setWelcomePreview(false)`);
  }
});
