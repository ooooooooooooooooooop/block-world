import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {createSourceModelKit} from '../src/source-model-sites.mjs';
import {createWorld} from '../src/world.mjs';

function testRenderer(render = () => {}) {
  return {
    info: {render: {calls: 0, triangles: 0}},
    shadowMap: {},
    xr: {enabled: false},
    capabilities: {getMaxAnisotropy: () => 1},
    state: {buffers: {depth: {getReversed: () => false}}},
    getContext: () => ({getParameter: () => '', getExtension: () => null}),
    getRenderTarget: () => null,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    getClearColor: (color) => color.setHex(0),
    render,
    setRenderTarget() {},
    clearDepth() {},
    setPixelRatio() {},
    setSize() {},
    dispose() {},
  };
}

function makeTile(ix, iz, height = 10) {
  const size = 128;
  const ox = ix * size;
  const oz = iz * size;
  return {
    key: `${ix}_${iz}`,
    ix,
    iz,
    terrain: {size, resolution: 17, heights: Array(289).fill(height)},
    roads: [
      {
        id: Math.abs(ix * 31 + iz) + 1,
        kind: 'residential',
        width: 12,
        walkable: true,
        points: [
          [ox + 44, height, oz + 12],
          [ox + 44, height, oz + 120],
        ],
      },
    ],
  };
}

async function createMinimalWorld(t, extraOptions = {}) {
  const gradient = {addColorStop() {}};
  const drawing = new Proxy({}, {get: (object, key) => object[key] ?? (() => gradient)});
  globalThis.document = {createElement: () => ({getContext: () => drawing})};
  t.after(() => {
    delete globalThis.document;
  });

  const canvas = {
    style: {},
    ownerDocument: {defaultView: {innerWidth: 800, innerHeight: 600}},
    width: 800,
    height: 600,
  };
  const sourceModelFactory = (options) =>
    createSourceModelKit({
      ...options,
      loadModels: async () => ({catalog: {models: [], sites: []}, dispose() {}}),
    });
  const manifest = extraOptions.manifest ?? {
    schemaVersion: 1,
    chunkSize: 128,
    start: {x: 44, z: 120},
    chunks: {
      '0_0': makeTile(0, 0, 10),
    },
  };
  const world = await createWorld({
    canvas,
    manifest,
    rendererFactory: () => testRenderer(),
    sourceModelFactory,
    ...extraOptions,
  });
  return world;
}

test('world.mjs lazy-loads all 4 expansion bridges via dynamic import(), exposes non-enumerable helpers, and disposes cleanly', async (t) => {
  const world = await createMinimalWorld(t, {welcomePreview: true});
  let disposed = false;
  t.after(() => {
    if (!disposed) world.dispose();
  });

  // 1. Non-enumerable API exposure preserves world-api-snapshot
  for (const name of ['getExpansionBridges', 'ensureExpansionBridgesLoaded']) {
    const descriptor = Object.getOwnPropertyDescriptor(world, name);
    assert.ok(descriptor, `${name} should exist on world`);
    assert.equal(descriptor.enumerable, false, `${name} must be non-enumerable`);
    assert.equal(typeof world[name], 'function');
    assert.equal(Object.keys(world).includes(name), false);
  }

  // 2. Welcome screen loads 0 expansion bridges
  assert.equal(world.getExpansionBridges(), null, 'welcome screen must not instantiate expansion bridges');
  world.update(0.05);
  assert.equal(world.getExpansionBridges(), null, 'update() during welcome screen must keep expansion bridges unloaded');

  // 3. Exiting welcome screen triggers background dynamic import of all 4 bridges
  world.setWelcomePreview(false);
  const bridges = await world.ensureExpansionBridgesLoaded();
  assert.ok(bridges, 'ensureExpansionBridgesLoaded() should resolve to the 4 bridges');
  assert.equal(world.getExpansionBridges(), bridges);
  assert.deepEqual(Object.keys(bridges).sort(), ['homeLiving', 'intercity', 'precincts', 'transit']);
  assert.equal(typeof bridges.transit.step, 'function');
  assert.equal(typeof bridges.transit.dispose, 'function');
  assert.equal(typeof bridges.homeLiving.update, 'function');
  assert.equal(typeof bridges.homeLiving.dispose, 'function');
  assert.equal(typeof bridges.intercity.update, 'function');
  assert.equal(typeof bridges.intercity.dispose, 'function');
  assert.equal(typeof bridges.precincts.update, 'function');
  assert.equal(typeof bridges.precincts.dispose, 'function');

  assert.equal(bridges.transit.getActiveMode(), 'none');
  assert.equal(bridges.homeLiving.getHomeState().mounted, false);
  assert.deepEqual(bridges.precincts.getMountedPrecinctIds(), []);
  assert.ok(bridges.intercity.group.parent, 'intercity bridge group should be attached to worldRoot');

  // 4. Active update outside welcome screen syncs intercity clock/weather & keeps distant precincts unmounted
  world.setClockHour(21.5, {playing: false, immediate: true});
  world.setWeather('rain');
  world.update(0.05);
  const intercitySnap = bridges.intercity.getSnapshot();
  assert.equal(intercitySnap.weather, 'rain');
  assert.ok(Math.abs(intercitySnap.clockHour - 21.5) < 0.05, `expected clockHour ~21.5, got ${intercitySnap.clockHour}`);
  assert.deepEqual(bridges.precincts.getMountedPrecinctIds(), []);

  // 5. Dispose cleans up all 4 bridges
  world.dispose();
  disposed = true;
  assert.equal(world.getExpansionBridges(), null);
  assert.equal(bridges.homeLiving.getHomeState().disposed, true);
  assert.equal(bridges.intercity.isDisposed(), true);
  assert.equal(bridges.intercity.group.parent, null);
  assert.equal(bridges.precincts.disposed, true);
  assert.deepEqual(bridges.precincts.getMountedPrecinctIds(), []);
  const transitAfterDispose = bridges.transit.alight();
  assert.equal(transitAfterDispose.ok, false);
  assert.equal(transitAfterDispose.code, 'BRIDGE_DISPOSED');
  assert.equal(await world.ensureExpansionBridgesLoaded(), null, 'ensureExpansionBridgesLoaded after dispose returns null');
});

test('welcomePreview with director chunk loads -4_1 directly, defers -3_0 until exit, and hydrates spawn + bridges on exit', async (t) => {
  const manifest = {
    schemaVersion: 1,
    chunkSize: 128,
    origin: {x: 0, y: 33, z: 0},
    // Spawn inside -3_0 (-384..-256, 0..128) while welcome director targets -4_1
    start: {x: -340, z: 64},
    chunks: {
      '-3_0': makeTile(-3, 0, 22),
      '-4_1': makeTile(-4, 1, 18),
    },
  };
  const world = await createMinimalWorld(t, {welcomePreview: true, manifest});
  t.after(() => world.dispose());

  const loadedChunkKeys = () => world.getSceneEvidence().walkSpaces.map((entry) => entry.key);

  // Welcome screen must directly load -4_1 and MUST NOT load -3_0 or the 4 expansion bridges
  assert.deepEqual(loadedChunkKeys(), ['-4_1'], 'welcome screen should load only Du Fu Pavilion chunk -4_1');
  assert.equal(world.getState().activeChunks, 1);
  assert.equal(world.getExpansionBridges(), null, 'welcome screen must not load expansion bridges');

  world.update(0.05);
  assert.deepEqual(loadedChunkKeys(), ['-4_1'], 'update() during welcome screen must keep -3_0 unloaded');
  assert.equal(world.getExpansionBridges(), null);

  // Exiting welcome screen hydrates -3_0, samples real terrain groundY (22), and loads 4 bridges
  world.setWelcomePreview(false);
  const bridges = await world.ensureExpansionBridgesLoaded();
  assert.ok(bridges, 'exiting welcome screen should load expansion bridges');

  for (let i = 0; i < 40 && !loadedChunkKeys().includes('-3_0'); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.ok(loadedChunkKeys().includes('-3_0'), 'exiting welcome screen must hydrate spawn chunk -3_0');
  // Allow hydration microtask after chunk commit to settle
  await new Promise((resolve) => setTimeout(resolve, 20));
  const stateAfterExit = world.getState();
  assert.equal(stateAfterExit.y, 22, 'hydrated spawn chunk should set player y from terrain');
});

test('dispose() during in-flight ensureExpansionBridgesLoaded() prevents mounting and leaks', async (t) => {
  const world = await createMinimalWorld(t, {welcomePreview: true});
  const pending = world.ensureExpansionBridgesLoaded();
  world.dispose();
  const result = await pending;
  assert.equal(result, null, 'disposing while loading must resolve to null without mounting bridges');
  assert.equal(world.getExpansionBridges(), null);
});

test('world.mjs removes static imports for all 4 expansion bridges, wires neonTrim.updateRhythm, and adds zero PointLight or rAF', async () => {
  const files = [
    'src/world.mjs',
    'src/transit-ride-bridge.mjs',
    'src/home-living-bridge.mjs',
    'src/intercity-rail-bridge.mjs',
    'src/precinct-life-bridge.mjs',
  ];
  for (const file of files) {
    const source = await readFile(file, 'utf8');
    const forbidden = [...source.matchAll(/\b(?:PointLight|requestAnimationFrame)\s*(?:\?\.\s*)?\(/g)];
    assert.equal(forbidden.length, 0, `${file} must not call PointLight or requestAnimationFrame`);
  }

  const worldSource = await readFile('src/world.mjs', 'utf8');
  for (const mod of [
    'transit-ride-bridge.mjs',
    'home-living-bridge.mjs',
    'intercity-rail-bridge.mjs',
    'precinct-life-bridge.mjs',
  ]) {
    const staticImport = new RegExp(`^\\s*import\\s+[^;]*['"]\\.\\/${mod.replace('.', '\\.')}['"]`, 'm');
    assert.equal(staticImport.test(worldSource), false, `world.mjs must not statically import ${mod}`);
    const dynamicImport = new RegExp(`import\\(['"]\\.\\/${mod.replace('.', '\\.')}['"]\\)`);
    assert.equal(dynamicImport.test(worldSource), true, `world.mjs must dynamically import ${mod}`);
  }
  assert.match(
    worldSource,
    /entry\.neonTrim\?\.updateRhythm\?\.\(/,
    'world.mjs should invoke entry.neonTrim?.updateRhythm?.(...) during neonTrim sync',
  );
});
