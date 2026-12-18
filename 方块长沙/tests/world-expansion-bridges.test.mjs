import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {createSourceModelKit} from '../src/source-model-sites.mjs';
import {createWorld} from '../src/world.mjs';

function testRenderer(render = () => {}) {
  return {
    shadowMap: {},
    xr: {enabled: false},
    capabilities: {getMaxAnisotropy: () => 1},
    state: {buffers: {depth: {getReversed: () => false}}},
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

async function createMinimalWorld(t, extraOptions = {}) {
  const gradient = {addColorStop() {}};
  const drawing = new Proxy({}, {get: (object, key) => object[key] ?? (() => gradient)});
  globalThis.document = {createElement: () => ({getContext: () => drawing})};
  t.after(() => {
    delete globalThis.document;
  });

  const terrain = {size: 128, resolution: 17, heights: Array(289).fill(10)};
  const tile = (iz, points) => ({
    key: `0_${iz}`,
    ix: 0,
    iz,
    terrain,
    roads: [{id: iz + 1, kind: 'residential', width: 12, walkable: true, points}],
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
  const manifest = {
    schemaVersion: 1,
    chunkSize: 128,
    start: {x: 44, z: 120},
    chunks: {
      '0_0': tile(0, [
        [44, 10, 12],
        [44, 10, 129],
      ]),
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

test('world.mjs wires all 4 expansion bridges, exposes getExpansionBridges non-enumerably, and disposes cleanly', async (t) => {
  const world = await createMinimalWorld(t, {welcomePreview: true});
  let disposed = false;
  t.after(() => {
    if (!disposed) world.dispose();
  });

  // 1. Non-enumerable API exposure preserves world-api-snapshot
  const descriptor = Object.getOwnPropertyDescriptor(world, 'getExpansionBridges');
  assert.ok(descriptor, 'getExpansionBridges should exist on world');
  assert.equal(descriptor.enumerable, false, 'getExpansionBridges must be non-enumerable');
  assert.equal(typeof world.getExpansionBridges, 'function');
  assert.equal(Object.keys(world).includes('getExpansionBridges'), false);

  // 2. All 4 bridges instantiated & wired
  const bridges = world.getExpansionBridges();
  assert.deepEqual(Object.keys(bridges).sort(), ['homeLiving', 'intercity', 'precincts', 'transit']);
  assert.equal(typeof bridges.transit.step, 'function');
  assert.equal(typeof bridges.transit.dispose, 'function');
  assert.equal(typeof bridges.homeLiving.update, 'function');
  assert.equal(typeof bridges.homeLiving.dispose, 'function');
  assert.equal(typeof bridges.intercity.update, 'function');
  assert.equal(typeof bridges.intercity.dispose, 'function');
  assert.equal(typeof bridges.precincts.update, 'function');
  assert.equal(typeof bridges.precincts.dispose, 'function');

  // 3. Zero extra overhead / zero geometry mounting on welcome screen
  assert.equal(bridges.transit.getActiveMode(), 'none');
  assert.equal(bridges.homeLiving.getHomeState().mounted, false);
  assert.deepEqual(bridges.precincts.getMountedPrecinctIds(), []);
  assert.ok(bridges.intercity.group.parent, 'intercity bridge group should be attached to worldRoot');

  world.update(0.05);
  assert.deepEqual(bridges.precincts.getMountedPrecinctIds(), []);

  // 4. Active update outside welcome screen syncs intercity clock/weather & keeps distant precincts unmounted
  world.setWelcomePreview(false);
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
  assert.equal(bridges.homeLiving.getHomeState().disposed, true);
  assert.equal(bridges.intercity.isDisposed(), true);
  assert.equal(bridges.intercity.group.parent, null);
  assert.equal(bridges.precincts.disposed, true);
  assert.deepEqual(bridges.precincts.getMountedPrecinctIds(), []);
  const transitAfterDispose = bridges.transit.alight();
  assert.equal(transitAfterDispose.ok, false);
  assert.equal(transitAfterDispose.code, 'BRIDGE_DISPOSED');
});

test('world.mjs wires neonTrim.updateRhythm and adds zero PointLight or requestAnimationFrame calls', async () => {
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
  assert.match(
    worldSource,
    /entry\.neonTrim\?\.updateRhythm\?\.\(/,
    'world.mjs should invoke entry.neonTrim?.updateRhythm?.(...) during neonTrim sync',
  );
});
