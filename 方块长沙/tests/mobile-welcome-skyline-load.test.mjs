import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createFrameBudgetScheduler } from '../src/frame-budget.mjs';
import { createSourceModelKit } from '../src/source-model-sites.mjs';
import { createMobileMemoryGovernor, detectMobileRenderProfile } from '../src/world-render-policy.mjs';
import { createWorld } from '../src/world.mjs';
import { file, rendererFactory } from './helpers/city-route-world.mjs';

const worldSource = readFileSync(new URL('../src/world.mjs', import.meta.url), 'utf8');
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

function withMockEnv(t, { mobile = true, deviceMemory = mobile ? 8 : 16, onFetch }) {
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
    devicePixelRatio: mobile ? 2 : 2,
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
    if (String(url).includes('mock-chunks/')) return onFetch(url, init);
    try {
      return new Response(readFileSync(file(String(url))));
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

test('mobile welcome keeps first-frame neighborhood on -4_1, silently loads -4_0 once with legal visible priority, and retains it across eviction', async t => {
  const fetches = [];
  const deferred = new Map();
  const { canvas } = withMockEnv(t, {
    mobile: true,
    onFetch: async (url, init = {}) => {
      const match = String(url).match(/mock-chunks\/([^/]+)\.json$/);
      if (!match) return new Response('{}', { status: 404 });
      const key = match[1];
      fetches.push({ key, priority: init.priority ?? 'auto', signal: init.signal });
      if (key === '-4_0') {
        const entry = Promise.withResolvers();
        deferred.set(key, { ...entry, signal: init.signal });
        init.signal?.addEventListener('abort', () => {
          entry.reject(new DOMException('Aborted', 'AbortError'));
        });
        return entry.promise;
      }
      return Response.json(makeChunkPayload(key));
    },
  });

  const scheduler = createFrameBudgetScheduler({ enabled: false });
  const manifest = makeManifest(['0_0', '-4_1', '-4_0', '-5_1', '-3_0', '-3_1']);

  // Create world while -4_0 fetch is still pending: first-frame reveal must NOT wait for -4_0.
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
      useWorker: false,
      rendererFactory,
      sourceModelFactory: emptySourceModelFactory,
      welcomePreview: true,
    });
  } finally {
    pumping = false;
    await pumpLoop;
  }
  t.after(() => world.dispose());

  // Pump once to let queued background -4_0 start fetching.
  scheduler.beginFrame();
  world.pumpStreaming();
  await flushMicrotasks();

  const statusBeforeSkyline = world.getBetaRenderState();
  assert.equal(statusBeforeSkyline.welcomeChunksReady, true, 'mobile welcomeChunksReady must be true as soon as -4_1 is loaded');
  assert.equal(statusBeforeSkyline.neighborhoodReady, true, 'mobile neighborhood must remain [-4_1] only');
  assert.equal(statusBeforeSkyline.loadedChunks, 1, 'only -4_1 should be loaded before -4_0 finishes');

  const requestedKeys = fetches.map(f => f.key);
  assert.deepEqual(requestedKeys, ['-4_1', '-4_0'], 'mobile welcome should only fetch -4_1 and silent skyline -4_0');
  assert.equal(fetches[1].priority, 'high', '-4_0 must use explicit high priority so post-reveal skyline builds promptly without starvation');

  // Repeated welcome calls must not re-trigger -4_0.
  world.setWelcomePreview(true);
  scheduler.beginFrame();
  world.pumpStreaming();
  await flushMicrotasks();
  assert.equal(fetches.filter(f => f.key === '-4_0').length, 1, '-4_0 must only be triggered once');

  // Resolve -4_0 and pump through the sliced pipeline.
  deferred.get('-4_0').resolve(Response.json(makeChunkPayload('-4_0')));
  // Sliced ground conformance for -4_0 can exceed 60 5ms-burst frames under CPU contention; pump until published.
  for (let i = 0; i < 20_000 && world.getBetaRenderState().loadedChunks < 2; i++) {
    scheduler.beginFrame();
    world.pumpStreaming();
    await new Promise(resolve => setImmediate(resolve));
  }

  assert.equal(
    world.getBetaRenderState().loadedChunks,
    2,
    `-4_0 should be published alongside -4_1 (state=${JSON.stringify(world.getBetaRenderState())})`,
  );

  // Trigger eviction path via retryStreaming while still in welcome preview: -4_0 must be retained.
  world.retryStreaming();
  for (let i = 0; i < 4; i++) {
    scheduler.beginFrame();
    world.pumpStreaming();
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.equal(world.getBetaRenderState().loadedChunks, 2, '-4_0 must not be evicted while mobile welcome preview is active and memory is healthy');
  assert.equal(fetches.filter(f => f.key === '-4_0').length, 1, 'retryStreaming must not re-fetch -4_0');
});

test('leaving mobile welcome preview aborts inflight -4_0 skyline prefetch immediately', async t => {
  const fetches = [];
  const { canvas } = withMockEnv(t, {
    mobile: true,
    onFetch: async (url, init = {}) => {
      const match = String(url).match(/mock-chunks\/([^/]+)\.json$/);
      if (!match) return new Response('{}', { status: 404 });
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
      useWorker: false,
      rendererFactory,
      sourceModelFactory: emptySourceModelFactory,
      welcomePreview: true,
    });
  } finally {
    pumping = false;
    await pumpLoop;
  }
  t.after(() => world.dispose());

  scheduler.beginFrame();
  world.pumpStreaming();
  await flushMicrotasks();

  const skylineFetch = fetches.find(f => f.key === '-4_0');
  assert.ok(skylineFetch, '-4_0 should have started fetching in background');
  assert.equal(skylineFetch.signal.aborted, false);

  world.setWelcomePreview(false, { skipSpawnHydrate: true });
  await flushMicrotasks();

  assert.equal(skylineFetch.signal.aborted, true, 'exiting welcome preview must abort inflight -4_0');
});

test('mobile memory pressure (stopPrefetch) drops -4_0 skyline retention while keeping -4_1 intact', async t => {
  const { canvas } = withMockEnv(t, {
    mobile: true,
    deviceMemory: 4,
    onFetch: async url => {
      const match = String(url).match(/mock-chunks\/([^/]+)\.json$/);
      if (!match) return new Response('{}', { status: 404 });
      return Response.json(makeChunkPayload(match[1]));
    },
  });

  const scheduler = createFrameBudgetScheduler({ enabled: false });
  const manifest = makeManifest(['0_0', '-4_1', '-4_0']);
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
      welcomePreview: true,
    });
  } finally {
    pumping = false;
    await pumpLoop;
  }
  t.after(() => world.dispose());

  for (let i = 0; i < 20; i++) {
    scheduler.beginFrame();
    world.pumpStreaming();
    await new Promise(resolve => setImmediate(resolve));
  }

  assert.equal(memoryGovernor.getSnapshot().stopPrefetch, true, 'real memory governor must enter stopPrefetch');
  const state = world.getBetaRenderState();
  assert.equal(state.welcomeChunksReady, true, '-4_1 must remain intact under memory pressure');
  assert.equal(state.loadedChunks, 1, 'under stopPrefetch memory pressure, -4_0 must not be force-retained');
});

test('mobile -4_0 skyline retries after fetch failure via retryStreaming instead of staying permanently latched', async t => {
  let skylineAttempts = 0;
  const { canvas } = withMockEnv(t, {
    mobile: true,
    onFetch: async url => {
      const match = String(url).match(/mock-chunks\/([^/]+)\.json$/);
      if (!match) return new Response('{}', { status: 404 });
      const key = match[1];
      if (key === '-4_0') {
        skylineAttempts += 1;
        if (skylineAttempts === 1) {
          return new Response('Service Unavailable', { status: 503 });
        }
      }
      return Response.json(makeChunkPayload(key));
    },
  });

  const scheduler = createFrameBudgetScheduler({ enabled: false });
  const manifest = makeManifest(['0_0', '-4_1', '-4_0', '-5_1', '-3_0', '-3_1']);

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
      useWorker: false,
      rendererFactory,
      sourceModelFactory: emptySourceModelFactory,
      welcomePreview: true,
      visualDetails: { mobileSkylineRetryBackoffMs: 0 },
    });
  } finally {
    pumping = false;
    await pumpLoop;
  }
  t.after(() => world.dispose());

  for (let i = 0; i < 12; i++) {
    scheduler.beginFrame();
    world.pumpStreaming();
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.equal(skylineAttempts, 1, 'initial -4_0 attempt should have run and failed');
  assert.equal(world.getBetaRenderState().loadedChunks, 1, 'only -4_1 should be loaded after first -4_0 failure');

  world.retryStreaming();
  // Sliced ground conformance for -4_0 can exceed 60 5ms-burst frames under CPU contention; pump until published.
  for (let i = 0; i < 20_000 && world.getBetaRenderState().loadedChunks < 2; i++) {
    scheduler.beginFrame();
    world.pumpStreaming();
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.equal(skylineAttempts, 2, '-4_0 must retry after failure when retryStreaming is invoked');
  assert.equal(world.getBetaRenderState().loadedChunks, 2, '-4_0 should publish on retry');
});

test('mobile -4_0 skyline retries after abort when returning to welcome preview', async t => {
  let skylineAttempts = 0;
  const { canvas } = withMockEnv(t, {
    mobile: true,
    onFetch: async (url, init = {}) => {
      const match = String(url).match(/mock-chunks\/([^/]+)\.json$/);
      if (!match) return new Response('{}', { status: 404 });
      const key = match[1];
      if (key === '-4_0') {
        skylineAttempts += 1;
        if (skylineAttempts === 1) {
          return new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => {
              reject(new DOMException('Aborted', 'AbortError'));
            });
          });
        }
      }
      return Response.json(makeChunkPayload(key));
    },
  });

  const scheduler = createFrameBudgetScheduler({ enabled: false });
  const manifest = makeManifest(['0_0', '-4_1', '-4_0', '-5_1', '-3_0', '-3_1']);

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
      useWorker: false,
      rendererFactory,
      sourceModelFactory: emptySourceModelFactory,
      welcomePreview: true,
    });
  } finally {
    pumping = false;
    await pumpLoop;
  }
  t.after(() => world.dispose());

  scheduler.beginFrame();
  world.pumpStreaming();
  await flushMicrotasks();
  assert.equal(skylineAttempts, 1, 'initial -4_0 skyline fetch should start');

  // Leave welcome preview -> aborts inflight -4_0 without permanently latching it off.
  world.setWelcomePreview(false, { skipSpawnHydrate: true });
  await flushMicrotasks();

  // Return to welcome preview -> must retry -4_0 and succeed.
  world.setWelcomePreview(true);
  // Sliced ground conformance for -4_0 can exceed 60 5ms-burst frames under CPU contention; pump until published.
  for (let i = 0; i < 20_000 && world.getBetaRenderState().loadedChunks < 2; i++) {
    scheduler.beginFrame();
    world.pumpStreaming();
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.equal(skylineAttempts, 2, 'returning to welcome preview must retry aborted -4_0');
  assert.equal(world.getBetaRenderState().loadedChunks, 2, '-4_0 should publish after returning to welcome preview');
});

test('desktop welcome uses welcome-director 3-chunk plan, reveals on -4_1, and sets high.maxDpr to 1.5', async t => {
  const requested = new Set();
  const deferredExtra = new Map();
  const { canvas } = withMockEnv(t, {
    mobile: false,
    onFetch: async url => {
      const match = String(url).match(/mock-chunks\/([^/]+)\.json$/);
      if (!match) return new Response('{}', { status: 404 });
      const key = match[1];
      requested.add(key);
      if (key === '-4_0' || key === '-5_1') {
        const entry = Promise.withResolvers();
        deferredExtra.set(key, entry);
        return entry.promise;
      }
      return Response.json(makeChunkPayload(key));
    },
  });

  const manifest = makeManifest(['0_0', '-4_1', '-4_0', '-5_1', '-3_0', '-3_1']);
  const world = await createWorld({
    canvas,
    manifest,
    pois: [],
    useWorker: false,
    rendererFactory,
    sourceModelFactory: emptySourceModelFactory,
    welcomePreview: true,
  });
  t.after(() => world.dispose());

  await flushMicrotasks();
  assert.equal(world.getBetaRenderState().welcomeChunksReady, true, 'welcomeChunksReady must turn true as soon as required -4_1 is ready');

  for (const [key, entry] of deferredExtra) {
    entry.resolve(Response.json(makeChunkPayload(key)));
  }
  for (let i = 0; i < 60 && world.getBetaRenderState().loadedChunks < 3; i++) {
    world.pumpStreaming();
    await new Promise(resolve => setImmediate(resolve));
  }

  for (const key of ['-4_1', '-4_0', '-5_1']) {
    assert.equal(
      requested.has(key),
      true,
      `desktop welcome must load ${key} (requested=${JSON.stringify([...requested])}, state=${JSON.stringify(world.getBetaRenderState())})`,
    );
  }
  for (const heavyKey of ['-3_0', '-3_1']) {
    assert.equal(
      requested.has(heavyKey),
      false,
      `desktop welcome must drop heavy chunk ${heavyKey} (requested=${JSON.stringify([...requested])})`,
    );
  }
  assert.equal(world.getBetaRenderState().loadedChunks, 3);
  assert.equal(world.getBetaRenderState().welcomeChunksReady, true);
  assert.match(worldSource, /high:\s*\{\s*maxDpr:\s*1\.5\b/, 'desktop and mobile high.maxDpr must be unified at 1.5');
  assert.match(worldSource, /ultra:\s*\{\s*maxDpr:\s*2\.0\b/, 'ultra.maxDpr must remain 2.0');
});

test('world.mjs wires welcome-director.mjs into production streaming, caches water bounds, and forbids illegal pinned priority', () => {
  assert.match(
    worldSource,
    /import\s*\{[^}]*createWelcomeDirector[^}]*\}\s*from\s*['"]\.\/world\/welcome-director\.mjs['"]/,
  );
  assert.match(worldSource, /welcomeDirector\.getChunkPlan\(/);
  assert.match(worldSource, /welcomeDirector\.setMode\(/);
  assert.match(worldSource, /chunkWaterBounds/);
  assert.match(worldSource, /g4WaterMicroRoot/);
  assert.doesNotMatch(worldSource, /['"]pinned['"]/, 'must never use illegal chunk streaming priority "pinned"');
  const syncG4Start = worldSource.indexOf('function syncG4Environment(');
  const syncG4End = worldSource.indexOf('const g4CinemaHud =', syncG4Start);
  assert.ok(syncG4Start > 0 && syncG4End > syncG4Start);
  const syncG4Body = worldSource.slice(syncG4Start, syncG4End);
  assert.doesNotMatch(syncG4Body, /getObjectByName\(/, 'syncG4Environment must not traverse scene graph per frame');
  assert.doesNotMatch(syncG4Body, /wb\?\.polygon/, 'syncG4Environment must use cached water AABBs instead of scanning polygon vertices per frame');
});

test('playing mode streams and publishes multiple neighbor chunks cleanly without deadlocking', async t => {
  const { canvas } = withMockEnv(t, {
    mobile: false,
    onFetch: async url => {
      const match = String(url).match(/mock-chunks\/([^/]+)\.json$/);
      if (!match) return new Response('{}', { status: 404 });
      return Response.json(makeChunkPayload(match[1]));
    },
  });

  const scheduler = createFrameBudgetScheduler({ enabled: false });
  const manifest = makeManifest(['0_0', '1_0', '-1_0', '0_1', '0_-1']);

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

  // Render first frame so startup-scheduler unlocks post-first-frame neighbor streaming.
  world.render();

  let prevLoaded = world.getBetaRenderState().loadedChunks;
  for (let i = 0; i < 40 && prevLoaded < 5; i++) {
    scheduler.beginFrame();
    world.pumpStreaming();
    await flushMicrotasks(2);
    prevLoaded = world.getBetaRenderState().loadedChunks;
  }
  const finalState = world.getBetaRenderState();
  assert.ok(finalState.loadedChunks >= 3, `playing mode must continue publishing chunks without deadlock, loaded=${finalState.loadedChunks}`);
  assert.equal(finalState.failedChunks, 0, 'playing mode must not fail chunk builds');
});
