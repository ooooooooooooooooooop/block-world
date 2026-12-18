import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createSourceModelKit } from '../src/source-model-sites.mjs';
import { createWorld } from '../src/world.mjs';

function testRenderer() {
  return {
    shadowMap: {},
    xr: { enabled: false },
    info: { render: { calls: 0, triangles: 0 }, memory: { geometries: 0, textures: 0 } },
    capabilities: { getMaxAnisotropy: () => 1 },
    getContext: () => ({ getExtension: () => null, getParameter: () => 0 }),
    state: { buffers: { depth: { getReversed: () => false } } },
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

function makeTile(ix, iz, height = 20, buildings = []) {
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
        width: 10,
        walkable: true,
        points: [
          [originX + 20, height, originZ + 64],
          [originX + 108, height, originZ + 64],
        ],
      },
    ],
    buildings,
  };
}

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

function setupMockDom(t, { devicePixelRatio = 2 } = {}) {
  const gradient = { addColorStop() {} };
  const drawing = new Proxy({}, { get: (object, key) => object[key] ?? (() => gradient) });
  globalThis.document = { createElement: () => ({ getContext: () => drawing }) };
  t.after(() => {
    delete globalThis.document;
  });
  const canvas = {
    style: {},
    ownerDocument: {
      defaultView: {
        innerWidth: 1440,
        innerHeight: 900,
        devicePixelRatio,
        navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', maxTouchPoints: 0 },
        matchMedia: () => ({ matches: false }),
      },
    },
    width: 1440,
    height: 900,
  };
  const sourceModelFactory = (options) =>
    createSourceModelKit({
      ...options,
      loadModels: async () => ({ catalog: { models: [], sites: [] }, dispose() {} }),
    });
  return { canvas, sourceModelFactory };
}

test('welcomePreview keeps and streams desktop welcome backdrop chunks (-4_0, -5_1) once -4_1 is ready, and desktop defaults to high quality', async (t) => {
  const { canvas, sourceModelFactory } = setupMockDom(t, { devicePixelRatio: 2 });
  const backdropKeys = ['-4_0', '-5_1'];
  const chunks = {
    '-4_1': makeTile(-4, 1, 18),
    '-4_0': makeTile(-4, 0, 19),
    '-5_1': makeTile(-5, 1, 17),
    '-3_0': makeTile(-3, 0, 22),
    '-4_2': makeTile(-4, 2, 18),
    '-5_0': makeTile(-5, 0, 17),
    '-3_1': makeTile(-3, 1, 21),
    '2_2': makeTile(2, 2, 25),
  };
  const manifest = {
    schemaVersion: 1,
    chunkSize: 128,
    origin: { x: 0, y: 33, z: 0 },
    start: { x: -340, z: 64 },
    chunks,
  };

  const world = await createWorld({
    canvas,
    manifest,
    rendererFactory: testRenderer,
    sourceModelFactory,
    useWorker: false,
    useSlicedPipeline: false,
    welcomePreview: true,
  });
  t.after(() => world.dispose());

  // Desktop default quality must be 'high' with DPR capped at 1.5 (not degraded to low/medium).
  assert.equal(world.getQuality(), 'high');
  assert.equal(world.getBetaRenderState().activeQuality, 'high');
  assert.equal(world.getBetaRenderState().dpr, 1.5);

  // -4_1 is immediately ready for fast first-frame reveal while backdrop chunks queue in background.
  assert.equal(world.getBetaRenderState().welcomeChunksReady, true);
  const betaState = world.getBetaRenderState();
  assert.ok(betaState.loadedChunks + betaState.inflightChunks >= 1 + backdropKeys.length, 'backdrop chunks should be loaded or queued for background streaming');

  const loadedKeys = () => world.getSceneEvidence().walkSpaces.map((entry) => entry.key);
  for (let i = 0; i < 40; i += 1) {
    world.pumpStreaming();
    const keys = loadedKeys();
    if (backdropKeys.every((k) => keys.includes(k))) break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }

  // Trigger update ticks under welcomePreview to ensure evictChunks does NOT evict the 6 backdrop chunks.
  world.update(0.05);
  world.update(0.05);

  const finalKeys = loadedKeys();
  assert.ok(finalKeys.includes('-4_1'), 'required welcome chunk -4_1 must stay loaded');
  for (const key of backdropKeys) {
    assert.ok(finalKeys.includes(key), `backdrop chunk ${key} must be loaded and kept in welcomePreview`);
  }
  assert.ok(!finalKeys.includes('2_2'), 'unrelated far chunk 2_2 must not be loaded in welcomePreview');
  assert.equal(world.getBetaRenderState().welcomeChunksReady, true);
});

test('OSM building name/tags are preserved in entry.buildings and exposed accurately by getNearbyBuildingDirectory', async (t) => {
  const { canvas, sourceModelFactory } = setupMockDom(t);
  const buildings = [
    {
      id: '900101',
      name: '茶颜悦色（太平街店）',
      height: 8,
      polygon: makeRectPolygon(52, 64, 10, 8),
      assetSource: {
        schemaVersion: 1,
        key: 'way/900101',
        tags: {
          building: 'commercial',
          shop: 'tea',
          brand: '茶颜悦色',
          amenity: 'cafe',
          ignored_tag: 'should-not-leak',
        },
      },
    },
    {
      id: '900102',
      name: '橘洲雅苑',
      height: 24,
      polygon: makeRectPolygon(68, 64, 14, 12),
      assetSource: {
        schemaVersion: 1,
        key: 'way/900102',
        tags: {
          building: 'apartments',
          residential: 'apartments',
        },
      },
    },
    {
      id: '900103',
      name: null,
      height: 6,
      polygon: makeRectPolygon(46, 64, 6, 6),
      assetSource: {
        schemaVersion: 1,
        key: 'way/900103',
        tags: {
          building: 'yes',
        },
      },
    },
    {
      id: '900104',
      name: '远方大厦',
      height: 36,
      polygon: makeRectPolygon(115, 64, 10, 10),
      assetSource: {
        schemaVersion: 1,
        key: 'way/900104',
        tags: {
          building: 'office',
          office: 'company',
        },
      },
    },
  ];

  const manifest = {
    schemaVersion: 1,
    chunkSize: 128,
    start: { x: 40, z: 64 },
    chunks: {
      '0_0': makeTile(0, 0, 10, buildings),
    },
  };

  const world = await createWorld({
    canvas,
    manifest,
    rendererFactory: testRenderer,
    sourceModelFactory,
    useWorker: false,
    useSlicedPipeline: false,
  });
  t.after(() => world.dispose());

  // Method is non-enumerable so Object.keys(world) snapshot remains intact.
  assert.equal(typeof world.getNearbyBuildingDirectory, 'function');
  assert.equal(Object.prototype.propertyIsEnumerable.call(world, 'getNearbyBuildingDirectory'), false);

  // Default arguments query around player (40, 64) within 28m.
  const nearby = world.getNearbyBuildingDirectory();
  assert.equal(nearby.length, 2, 'must return only the 2 named buildings within 28m and exclude unnamed/far ones');

  assert.equal(nearby[0].name, '茶颜悦色（太平街店）');
  assert.equal(nearby[0].sourceKey, 'way/900101');
  assert.equal(nearby[0].chunkKey, '0_0');
  assert.equal(nearby[0].buildingKind, 'tea');
  assert.equal(nearby[0].distanceMeters, 7);
  assert.equal(nearby[0].footprintWidthM, 10);
  assert.equal(nearby[0].footprintDepthM, 8);
  assert.deepEqual(nearby[0].tags, {
    building: 'commercial',
    shop: 'tea',
    brand: '茶颜悦色',
    amenity: 'cafe',
  });

  assert.equal(nearby[1].name, '橘洲雅苑');
  assert.equal(nearby[1].sourceKey, 'way/900102');
  assert.equal(nearby[1].chunkKey, '0_0');
  assert.equal(nearby[1].buildingKind, 'apartments');
  assert.equal(nearby[1].distanceMeters, 21);
  assert.equal(nearby[1].footprintWidthM, 14);
  assert.equal(nearby[1].footprintDepthM, 12);
  assert.deepEqual(nearby[1].tags, {
    building: 'apartments',
    residential: 'apartments',
  });

  // Explicit coordinates near the far office building return it accurately.
  const nearOffice = world.getNearbyBuildingDirectory(105, 64, 15);
  assert.equal(nearOffice.length, 1);
  assert.equal(nearOffice[0].name, '远方大厦');
  assert.equal(nearOffice[0].buildingKind, 'company');
  assert.equal(nearOffice[0].tags.office, 'company');
  assert.equal(nearOffice[0].distanceMeters, 5);
});

test('buildingDirectory delegation and getNearbyBuildingDirectory limit cap (default 8, hard cap 16)', async (t) => {
  const source = await readFile(new URL('../src/world.mjs', import.meta.url), 'utf8');
  assert.match(source, /createBuildingDirectory\(/, 'world.mjs must instantiate L3 building-directory.mjs');
  assert.match(source, /buildingDirectory\.indexChunk\(/, 'world.mjs must index chunks via buildingDirectory.indexChunk');
  const queryBody = source.slice(
    source.indexOf('function getNearbyBuildingDirectory('),
    source.indexOf('// Additional queries preserve the published enumerable control surface.'),
  );
  assert.match(queryBody, /buildingDirectory\.queryNearby\(/, 'getNearbyBuildingDirectory must delegate to buildingDirectory.queryNearby');
  assert.doesNotMatch(queryBody, /entry\.buildings/, 'getNearbyBuildingDirectory must not scan entry.buildings');
  assert.doesNotMatch(queryBody, /\.polygon\b/, 'getNearbyBuildingDirectory must not iterate polygon vertices at query time');

  const { canvas, sourceModelFactory } = setupMockDom(t);
  const buildings = [];
  // 20 named buildings spaced across 40m grid cells around (64, 64), plus 4 unnamed ones.
  for (let i = 0; i < 20; i++) {
    const col = i % 5;
    const row = Math.floor(i / 5);
    const bx = 24 + col * 20;
    const bz = 34 + row * 20;
    buildings.push({
      id: `910${String(i).padStart(3, '0')}`,
      name: `测试商铺${String(i + 1).padStart(2, '0')}`,
      height: 10,
      polygon: makeRectPolygon(bx, bz, 8, 6),
      assetSource: {
        schemaVersion: 1,
        key: `way/910${String(i).padStart(3, '0')}`,
        tags: { building: 'commercial', shop: 'convenience' },
      },
    });
  }
  for (let i = 0; i < 4; i++) {
    buildings.push({
      id: `920${i}`,
      name: null,
      height: 8,
      polygon: makeRectPolygon(60 + i * 3, 64, 4, 4),
      assetSource: { schemaVersion: 1, key: `way/920${i}`, tags: { building: 'yes' } },
    });
  }

  const world = await createWorld({
    canvas,
    manifest: {
      schemaVersion: 1,
      chunkSize: 128,
      start: { x: 64, z: 64 },
      chunks: { '0_0': makeTile(0, 0, 10, buildings) },
    },
    rendererFactory: testRenderer,
    sourceModelFactory,
    useWorker: false,
    useSlicedPipeline: false,
  });
  t.after(() => world.dispose());

  const defaultLimited = world.getNearbyBuildingDirectory(64, 64, 60);
  assert.equal(defaultLimited.length, 8, 'default limit must cap results at 8');
  for (let i = 1; i < defaultLimited.length; i++) {
    assert.ok(defaultLimited[i].distanceMeters >= defaultLimited[i - 1].distanceMeters, 'results must be sorted by distanceMeters ascending');
  }

  const customLimited = world.getNearbyBuildingDirectory(64, 64, 60, 5);
  assert.equal(customLimited.length, 5, 'explicit limit=5 must return 5 results');

  const hardCapped = world.getNearbyBuildingDirectory(64, 64, 60, 99);
  assert.equal(hardCapped.length, 16, 'limit above 16 must be clamped to hard cap 16');
  assert.equal(hardCapped[0].footprintWidthM, 8);
  assert.equal(hardCapped[0].footprintDepthM, 6);
});

test('src/world.mjs maintains zero PointLight and zero requestAnimationFrame calls', async () => {
  const source = await readFile(new URL('../src/world.mjs', import.meta.url), 'utf8');
  const matches = [...source.matchAll(/\b(?:PointLight|requestAnimationFrame)\s*(?:\?\.\s*)?\(/g)];
  assert.equal(matches.length, 0, `src/world.mjs must not call PointLight or requestAnimationFrame`);
});
