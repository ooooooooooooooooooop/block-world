import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createChunkedHeightEvidenceResolver } from '../src/building-dimensions.mjs';
import { evaluateBlueHourSkyAccent } from '../src/sky-dome.mjs';
import { createSourceModelKit } from '../src/source-model-sites.mjs';
import { createWorld } from '../src/world.mjs';

const TEST_SHA = 'a'.repeat(64);

function makeTestRenderer(onRender = () => {}) {
  return {
    shadowMap: {},
    xr: { enabled: false },
    capabilities: { getMaxAnisotropy: () => 1 },
    state: { buffers: { depth: { getReversed: () => false } } },
    getRenderTarget: () => null,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    getClearColor: (color) => color.setHex(0),
    render(scene, camera) {
      onRender(scene, camera);
    },
    setRenderTarget() {},
    clearDepth() {},
    setPixelRatio() {},
    setSize() {},
    dispose() {},
  };
}

function setupMockDocument(t) {
  const gradient = { addColorStop() {} };
  const drawing = new Proxy({}, { get: (object, key) => object[key] ?? (() => gradient) });
  globalThis.document = { createElement: () => ({ getContext: () => drawing }) };
  t.after(() => { delete globalThis.document; });
}

function makeMinimalWorldInputs() {
  const terrain = { size: 128, resolution: 17, heights: Array(289).fill(10) };
  const chunk00 = {
    key: '0_0',
    ix: 0,
    iz: 0,
    terrain,
    roads: [{ id: 1, kind: 'residential', width: 12, walkable: true, points: [[44, 10, 12], [44, 10, 120]] }],
    buildings: [
      {
        id: 'way/777001',
        assetSource: { key: 'way/777001', tags: { building: 'yes' } },
        polygon: [[60, 40], [76, 40], [76, 56], [60, 56]],
      },
    ],
  };
  const chunk10 = {
    key: '1_0',
    ix: 1,
    iz: 0,
    terrain,
    roads: [],
    buildings: [],
  };
  const canvas = {
    style: {},
    ownerDocument: { defaultView: { innerWidth: 800, innerHeight: 600 } },
    width: 800,
    height: 600,
  };
  const sourceModelFactory = (options) =>
    createSourceModelKit({ ...options, loadModels: async () => ({ catalog: { models: [], sites: [] }, dispose() {} }) });
  const manifest = {
    schemaVersion: 1,
    chunkSize: 128,
    start: { x: 44, z: 64 },
    chunks: {
      '0_0': chunk00,
      '1_0': chunk10,
    },
  };
  return { canvas, manifest, sourceModelFactory };
}

function makeHeightIndexAndShards(sourceSha256 = TEST_SHA) {
  const meta = {
    schemaVersion: 1,
    units: 'metres',
    method: 'external-height-estimate',
    sourceSha256,
    provider: 'test-height-provider',
  };
  const index = { ...meta, chunkKeys: ['0_0', '1_0'] };
  const shards = {
    '0_0': {
      ...meta,
      _runtimeCompact: 1,
      chunkKey: '0_0',
      entries: {
        'way/777001': [27.5, 4.0, 0.99],
      },
    },
    '1_0': {
      ...meta,
      _runtimeCompact: 1,
      chunkKey: '1_0',
      entries: {
        'way/777002': [42.0, 6.0, 0.98],
      },
    },
  };
  return { index, shards };
}

test('world.mjs accepts buildingHeightEvidenceResolver alone, validates sourceSha256, and loads per-chunk shards via queueOptions.prepare', async (t) => {
  setupMockDocument(t);
  const { index, shards } = makeHeightIndexAndShards(TEST_SHA);

  // Mismatched sourceSha256 must reject with version mismatch error.
  const badResolver = createChunkedHeightEvidenceResolver({
    index,
    loadChunkHeightEvidence: async (key) => shards[key],
  });
  await assert.rejects(
    () => createWorld({
      canvas: {},
      manifest: { schemaVersion: 1 },
      buildingHeightEvidenceResolver: badResolver,
      buildingSourceSha256: 'b'.repeat(64),
    }),
    /源数据版本不一致/,
  );

  // Valid resolver with matching buildingSourceSha256 (and no monolithic buildingHeightEvidence) must succeed.
  const requestedChunks = [];
  const resolver = createChunkedHeightEvidenceResolver({
    index,
    loadChunkHeightEvidence: async (key) => {
      requestedChunks.push(key);
      return JSON.parse(JSON.stringify(shards[key]));
    },
  });

  const { canvas, manifest, sourceModelFactory } = makeMinimalWorldInputs();
  const world = await createWorld({
    canvas,
    manifest,
    buildingHeightEvidenceResolver: resolver,
    buildingSourceSha256: TEST_SHA,
    rendererFactory: () => makeTestRenderer(),
    sourceModelFactory,
  });
  t.after(world.dispose);

  // Wait for chunk 0_0 to finish preparing and building.
  for (let i = 0; i < 40 && !world.getLocalMap().buildings.length; i++) {
    world.pumpStreaming();
    await new Promise((r) => setTimeout(r, 15));
  }

  assert.equal(resolver.isChunkLoaded('0_0'), true, 'chunk 0_0 height shard must be loaded by queueOptions.prepare');
  assert.ok(requestedChunks.includes('0_0'), 'ensureChunk must have been invoked for chunk 0_0');

  const built = world.getLocalMap().buildings.find((b) => b.sourceKey === 'way/777001');
  assert.ok(built, 'building way/777001 should be built in chunk 0_0');
  assert.equal(built.height, 27.5, 'building height should come from per-chunk height evidence shard (27.5m, not 6m default)');
});

test('world.mjs accepts buildingHeightEvidenceResolver without buildingSourceSha256 and supports raw config objects', async (t) => {
  setupMockDocument(t);
  const { index, shards } = makeHeightIndexAndShards(TEST_SHA);
  const requestedChunks = [];
  const { canvas, manifest, sourceModelFactory } = makeMinimalWorldInputs();

  const world = await createWorld({
    canvas,
    manifest,
    buildingHeightEvidenceResolver: {
      index,
      loadChunkHeightEvidence: async (key) => {
        requestedChunks.push(key);
        return JSON.parse(JSON.stringify(shards[key]));
      },
    },
    rendererFactory: () => makeTestRenderer(),
    sourceModelFactory,
  });
  t.after(world.dispose);

  for (let i = 0; i < 40 && !world.getLocalMap().buildings.length; i++) {
    world.pumpStreaming();
    await new Promise((r) => setTimeout(r, 15));
  }

  assert.ok(requestedChunks.includes('0_0'), 'raw resolver config should be instantiated and ensureChunk called');
  const built = world.getLocalMap().buildings.find((b) => b.sourceKey === 'way/777001');
  assert.ok(built);
  assert.equal(built.height, 27.5);
});

test('world.mjs wires createSkyDomeUniforms and updateSkyDomeUniforms into the real render loop', async (t) => {
  setupMockDocument(t);
  const { canvas, manifest, sourceModelFactory } = makeMinimalWorldInputs();
  let skyMesh = null;

  const world = await createWorld({
    canvas,
    manifest,
    rendererFactory: () => makeTestRenderer((scene) => {
      skyMesh = scene.getObjectByName('city-sky') ?? skyMesh;
    }),
    sourceModelFactory,
  });
  t.after(world.dispose);

  // 19.05h clear blue hour
  world.setTimeOfDay(19.05);
  world.update(0.5);
  world.render();

  assert.ok(skyMesh, 'city-sky mesh should be rendered in scene');
  const uniforms = skyMesh.material?.uniforms;
  assert.ok(uniforms?.uSkyTime, 'uSkyTime uniform must be attached to city-sky material');
  assert.ok(uniforms?.uBlueHourHorizonWarmth, 'uBlueHourHorizonWarmth uniform must be attached');
  assert.ok(uniforms?.uBlueHourIndigoDepth, 'uBlueHourIndigoDepth uniform must be attached');
  assert.ok(uniforms?.uBlueHourStarTwinkle, 'uBlueHourStarTwinkle uniform must be attached');

  const expectedBlue = evaluateBlueHourSkyAccent(19.05, 'clear');
  const t1 = uniforms.uSkyTime.value;
  assert.ok(Number.isFinite(t1) && t1 > 0, `expected uSkyTime > 0 after update, got ${t1}`);
  assert.equal(uniforms.uBlueHourHorizonWarmth.value, expectedBlue.horizonWarmth);
  assert.equal(uniforms.uBlueHourIndigoDepth.value, expectedBlue.indigoDepth);
  assert.equal(uniforms.uBlueHourStarTwinkle.value, expectedBlue.starTwinkleGain);
  assert.ok(uniforms.uBlueHourIndigoDepth.value > 0.7);
  assert.ok(uniforms.uBlueHourStarTwinkle.value > 0.8);

  // Advancing frame time must advance uSkyTime
  world.update(0.5);
  world.render();
  assert.ok(uniforms.uSkyTime.value > t1, `expected uSkyTime to advance from ${t1}, got ${uniforms.uSkyTime.value}`);

  // 12.0h noon zeroes out blue-hour accents
  world.setTimeOfDay(12.0);
  world.render();
  assert.equal(uniforms.uBlueHourHorizonWarmth.value, 0);
  assert.equal(uniforms.uBlueHourIndigoDepth.value, 0);
  assert.equal(uniforms.uBlueHourStarTwinkle.value, 0);

  // 19.05h rain attenuates star twinkle to 0
  world.setTimeOfDay(19.05);
  world.setWeather('rain');
  world.render();
  assert.equal(uniforms.uBlueHourStarTwinkle.value, 0);
});

test('world.mjs source wires chunked height resolver & sky dome uniforms without adding PointLight or rAF', async () => {
  const source = await readFile(new URL('../src/world.mjs', import.meta.url), 'utf8');
  assert.match(source, /buildingHeightEvidenceResolver\s*=\s*null/);
  assert.match(source, /heightEvidenceResolver\?\.ensureChunk/);
  assert.match(source, /updateSkyDomeUniforms\s*\(/);
  assert.match(source, /createSkyDomeUniforms\s*\(/);
  assert.equal(/\bPointLight\s*(?:\?\.\s*)?\(/.test(source), false, 'world.mjs must have 0 PointLight calls');
  assert.equal(/\brequestAnimationFrame\s*(?:\?\.\s*)?\(/.test(source), false, 'world.mjs must have 0 requestAnimationFrame calls');
});
