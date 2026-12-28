import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createSourceModelKit } from '../src/source-model-sites.mjs';
import { createWorld } from '../src/world.mjs';
import { computeBuildingEntrance } from '../src/world/retail-frontage.mjs';

function makeRectPolygon(cx, cz, width, depth) {
  const hw = width / 2;
  const hd = depth / 2;
  return [
    [cx - hw, cz - hd],
    [cx + hw, cz - hd],
    [cx + hw, cz + hd],
    [cx - hw, cz + hd],
    [cx - hw, cz - hd],
  ];
}

function makeTile(ix, iz, { height = 10, buildings = [], water = [] } = {}) {
  const size = 128;
  const originX = ix * size;
  const originZ = iz * size;
  return {
    key: `${ix}_${iz}`,
    ix,
    iz,
    terrain: { size, resolution: 17, heights: Array(289).fill(height) },
    roads: [
      {
        id: Math.abs(ix * 31 + iz * 17) + 1,
        kind: 'residential',
        width: 12,
        walkable: true,
        points: [
          [originX + 16, height, originZ + 64],
          [originX + 112, height, originZ + 64],
        ],
      },
    ],
    buildings,
    water,
  };
}

function setupMockDom(t) {
  const gradient = { addColorStop() {} };
  const drawing = new Proxy({}, { get: (object, key) => object[key] ?? (() => gradient) });
  globalThis.document = { createElement: () => ({ getContext: () => drawing }) };
  t.after(() => {
    delete globalThis.document;
  });

  const listeners = new Map();
  const canvas = {
    style: {},
    ownerDocument: {
      defaultView: {
        innerWidth: 1280,
        innerHeight: 720,
        devicePixelRatio: 1,
        navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', maxTouchPoints: 0 },
        matchMedia: () => ({ matches: false }),
      },
    },
    width: 1280,
    height: 720,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type) {
      for (const fn of listeners.get(type) ?? []) fn({});
    },
  };

  const sourceModelFactory = (options) =>
    createSourceModelKit({
      ...options,
      loadModels: async () => ({ catalog: { models: [], sites: [] }, dispose() {} }),
    });

  return { canvas, sourceModelFactory };
}

function testRenderer() {
  return {
    shadowMap: {},
    xr: { enabled: false },
    info: { render: { calls: 0, triangles: 0 }, memory: { geometries: 0, textures: 0 } },
    capabilities: { getMaxAnisotropy: () => 1 },
    getContext: () => ({ getExtension: () => null, getParameter: () => 0 }),
    state: { buffers: { depth: { getReversed: () => false } } },
    renderLists: { dispose() {} },
    getRenderTarget: () => null,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    getClearColor: (color) => color.setHex(0),
    render() {},
    setRenderTarget() {},
    clearDepth() {},
    setPixelRatio() {},
    setSize() {},
    dispose() {},
  };
}

async function flushMicrotasks() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

test('static wiring: world.mjs delegates to createAtmosphereController and createVenueSession with zero PointLight/rAF', async () => {
  const source = await readFile(new URL('../src/world.mjs', import.meta.url), 'utf8');

  assert.match(
    source,
    /import\s*\{[^}]*\bcreateAtmosphereController\b[^}]*\}\s*from\s*'\.\/render\/atmosphere-controller\.mjs'/,
    'world.mjs must import createAtmosphereController from ./render/atmosphere-controller.mjs',
  );
  assert.match(
    source,
    /import\s*\{[^}]*\bcreateVenueSession\b[^}]*\}\s*from\s*'\.\/gameplay\/venue-session\.mjs'/,
    'world.mjs must import createVenueSession from ./gameplay/venue-session.mjs',
  );
  assert.match(source, /\batmosphereControllerOptions\s*=\s*null/, 'createWorld must accept atmosphereControllerOptions');
  assert.match(source, /\bvenueSessionOptions\s*=\s*null/, 'createWorld must accept venueSessionOptions');

  assert.doesNotMatch(source, /\bchunkWaterBounds\s*=\s*new\s+Map\b/, 'legacy inline chunkWaterBounds Map must be removed');
  assert.doesNotMatch(source, /for\s*\(\s*const\s+boxes\s+of\s+chunkWaterBounds\.values\(\)/, 'legacy inline water distance loop must be removed');
  assert.match(source, /atmosphereController\.setChunkWaterBounds\(/);
  assert.match(source, /atmosphereController\.removeChunkWaterBounds\(/);
  assert.match(source, /atmosphereController\.clearWaterBounds\(/);
  assert.match(source, /atmosphereController\.syncFrame\(/);
  assert.match(source, /atmosphereController\.onContextLost\(/);
  assert.match(source, /atmosphereController\.onContextRestored\(/);
  assert.match(source, /atmosphereController\.dispose\(/);

  assert.match(source, /venueSession\.enter\(/);
  assert.match(source, /venueSession\.exit\(/);
  assert.match(source, /venueSession\.cancel\(/);
  assert.match(source, /venueSession\.dispose\(/);

  const forbidden = [...source.matchAll(/\b(?:PointLight|requestAnimationFrame)\s*(?:\?\.\s*)?\(/g)];
  assert.equal(forbidden.length, 0, 'world.mjs must have zero PointLight and zero requestAnimationFrame calls');
});

test('atmosphereController wiring: supports option injection, rain-night/water proximity, context lifecycle, chunk eviction and dispose', async (t) => {
  const { canvas, sourceModelFactory } = setupMockDom(t);
  const adapterSyncs = [];
  let contextLostCalls = 0;
  let contextRestoredCalls = 0;
  let adapterDisposed = 0;

  const waterTile = makeTile(0, 0, {
    water: [
      {
        id: 'w-home',
        sourceKey: 'water/w-home',
        surface: { mode: 'level', level: 9.2 },
        polygon: makeRectPolygon(80, 64, 30, 30),
      },
    ],
  });

  const farChunks = {};
  const farCoords = [];
  for (let i = 1; i <= 10; i++) {
    const ix = i * 4;
    const iz = 40;
    farChunks[`${ix}_${iz}`] = makeTile(ix, iz);
    farCoords.push({ x: ix * 128 + 42, z: iz * 128 + 64 });
  }

  const world = await createWorld({
    canvas,
    manifest: {
      schemaVersion: 1,
      chunkSize: 128,
      cacheLimit: 9,
      start: { x: 42, z: 64 },
      chunks: {
        '0_0': waterTile,
        ...farChunks,
      },
    },
    rendererFactory: testRenderer,
    sourceModelFactory,
    useWorker: false,
    useSlicedPipeline: false,
    atmosphereControllerOptions: {
      waterProximityRadiusM: 120,
      rules: [
        (state) => (state.isRainNight ? { mistDensity: Math.min(2, state.mistDensity + 0.15) } : null),
      ],
      adapters: {
        probe: {
          sync(state) {
            adapterSyncs.push(state);
          },
          onContextLost() {
            contextLostCalls += 1;
          },
          onContextRestored() {
            contextRestoredCalls += 1;
          },
          dispose() {
            adapterDisposed += 1;
          },
        },
      },
    },
  });

  try {
    world.setTimeMode('night');
    world.setWeather('rain');
    world.update(0.05);

    const evidence = world.getAtmosphereEvidence();
    assert.equal(evidence.waterProximityRadiusM, 120, 'atmosphereControllerOptions must be forwarded');
    assert.equal(evidence.waterChunkCount, 1, 'water chunk must be indexed in atmosphereController');
    assert.ok(adapterSyncs.length > 0, 'injected atmosphere adapter must receive sync calls');
    const latest = adapterSyncs[adapterSyncs.length - 1];
    assert.equal(latest.isNight, true);
    assert.equal(latest.isRain, true);
    assert.equal(latest.isRainNight, true);
    assert.equal(latest.nearWater, true, 'camera near water box must report nearWater=true');

    // WebGL context lost / restored delegation
    canvas.dispatch('webglcontextlost');
    assert.equal(contextLostCalls, 1);
    assert.equal(world.getAtmosphereEvidence().contextLost, true);
    canvas.dispatch('webglcontextrestored');
    assert.equal(contextRestoredCalls, 1);
    assert.equal(world.getAtmosphereEvidence().contextLost, false);

    // Chunk eviction removes water bounds from atmosphereController
    for (const pos of farCoords) {
      const ok = await world.restore(pos);
      assert.equal(ok, true);
      world.pumpStreaming();
      world.update(0.05);
    }
    const afterEvict = world.getAtmosphereEvidence();
    assert.equal(afterEvict.waterChunkCount, 0, 'evicted water chunk must be removed from atmosphereController');
    assert.equal(afterEvict.lastState.nearWater, false, 'far away after water eviction must report nearWater=false');
  } finally {
    world.dispose();
  }

  const disposedEvidence = world.getAtmosphereEvidence();
  assert.equal(disposedEvidence.disposed, true);
  assert.equal(disposedEvidence.waterChunkCount, 0);
  assert.equal(adapterDisposed, 1, 'world.dispose() must dispose atmosphereController adapters');
});

test('venueSession wiring: forwards venueSessionOptions, tracks session state & support chunk leases, and releases on exit/dispose', async (t) => {
  const { canvas, sourceModelFactory } = setupMockDom(t);
  const originalNow = performance.now.bind(performance);
  let clockOffsetMs = 0;
  performance.now = () => originalNow() + clockOffsetMs;
  t.after(() => {
    performance.now = originalNow;
  });

  const teaShop = {
    id: '9001',
    name: '茶颜悦色（测试店）',
    height: 8,
    polygon: makeRectPolygon(56, 64, 10, 8),
    assetSource: {
      schemaVersion: 1,
      key: 'way/9001',
      tags: { building: 'commercial', shop: 'tea', brand: '茶颜悦色' },
    },
  };

  // 1. Custom enterRadiusM too small (distance from x=42 to building edge x=51 is 9m > 5m) blocks entry.
  const tightWorld = await createWorld({
    canvas,
    manifest: {
      schemaVersion: 1,
      chunkSize: 128,
      start: { x: 42, z: 64 },
      chunks: { '0_0': makeTile(0, 0, { buildings: [teaShop] }) },
    },
    rendererFactory: testRenderer,
    sourceModelFactory,
    useWorker: false,
    useSlicedPipeline: false,
    venueSessionOptions: { enterRadiusM: 5 },
  });
  try {
    const blocked = tightWorld.interact();
    assert.notEqual(blocked.venueEntered, true, 'custom enterRadiusM=5 must block building at 9m');
    assert.equal(tightWorld.getVenueSessionSnapshot().state, 'idle');
  } finally {
    tightWorld.dispose();
  }

  // 2. Full enter -> exit -> re-enter -> dispose lifecycle with custom hooks & lease tracking.
  let acquiredLeases = 0;
  let releasedLeases = 0;
  let enterHookCalls = 0;
  let exitHookCalls = 0;
  const tile = makeTile(0, 0, { buildings: [teaShop] });

  const world = await createWorld({
    canvas,
    manifest: {
      schemaVersion: 1,
      chunkSize: 128,
      start: { x: 42, z: 64 },
      chunks: { '0_0': tile },
    },
    rendererFactory: testRenderer,
    sourceModelFactory,
    useWorker: false,
    useSlicedPipeline: false,
    venueSessionOptions: {
      enterRadiusM: 18,
      resolveArchetype: () => 'shop-noodle-house',
      acquireSupportLease: (chunks) => {
        acquiredLeases += 1;
        return {
          chunkKeys: chunks,
          release() {
            releasedLeases += 1;
          },
        };
      },
      onEnter: () => {
        enterHookCalls += 1;
      },
      onExit: () => {
        exitHookCalls += 1;
      },
    },
  });

  try {
    const { doorCenter, outwardNormal } = computeBuildingEntrance(teaShop, {
      roads: tile.roads, buildings: tile.buildings,
    });
    const { x: nx, z: nz } = outwardNormal;
    assert.equal(await world.restore({
      x: doorCenter.x + nx * 2.05,
      z: doorCenter.z + nz * 2.05,
      yaw: Math.atan2(-nx, nz),
    }), true, 'way/9001 doorway approach stance must restore');
    const entered = world.interact();
    assert.equal(entered.venueEntered, true);
    assert.equal(entered.archetypeId, 'shop-noodle-house', 'custom resolveArchetype option must be honored');

    await flushMicrotasks();
    const insideSnap = world.getVenueSessionSnapshot();
    assert.equal(insideSnap.state, 'inside');
    assert.equal(insideSnap.isDynamic, true);
    assert.ok(insideSnap.leasedChunks.includes('0_0'), 'support chunk 0_0 must be leased while inside');
    assert.equal(acquiredLeases, 1);
    assert.equal(enterHookCalls, 1);

    clockOffsetMs += 600;
    assert.equal(world.exitVenue(), true);
    await flushMicrotasks();

    const exitedSnap = world.getVenueSessionSnapshot();
    assert.equal(exitedSnap.state, 'idle');
    assert.equal(exitedSnap.leasedChunks.length, 0);
    assert.equal(releasedLeases, 1, 'exitVenue() must release support chunk lease');
    assert.equal(exitHookCalls, 1);

    // Re-enter and dispose directly while inside to verify deterministic lease cleanup on dispose().
    clockOffsetMs += 600;
    const reEntered = world.interact();
    assert.equal(reEntered.venueEntered, true);
    await flushMicrotasks();
    assert.equal(acquiredLeases, 2);
    assert.equal(world.getVenueSessionSnapshot().state, 'inside');
  } finally {
    world.dispose();
  }

  assert.equal(releasedLeases, 2, 'world.dispose() must release active venueSession lease deterministically');
  assert.equal(world.getVenueSessionSnapshot().state, 'idle');
});
