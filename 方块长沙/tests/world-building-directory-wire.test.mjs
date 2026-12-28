import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createSourceModelKit } from '../src/source-model-sites.mjs';
import { formatBuildingPlate } from '../src/game-hud.mjs';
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

function makeTile(ix, iz, height = 10, buildings = []) {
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
  };
}

function setupMockDom(t) {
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
        innerWidth: 1280,
        innerHeight: 720,
        devicePixelRatio: 1,
        navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', maxTouchPoints: 0 },
        matchMedia: () => ({ matches: false }),
      },
    },
    width: 1280,
    height: 720,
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

test('world.mjs wires createBuildingDirectory across chunk lifecycle and removes inline namedBuildingGrid', async () => {
  const source = await readFile(new URL('../src/world.mjs', import.meta.url), 'utf8');
  assert.match(
    source,
    /import\s*\{[^}]*\bcreateBuildingDirectory\b[^}]*\}\s*from\s*'\.\/world\/building-directory\.mjs'/,
    'world.mjs must import createBuildingDirectory from ./world/building-directory.mjs',
  );
  assert.match(source, /\bbuildingDirectoryOptions\s*=\s*null/, 'createWorld must accept buildingDirectoryOptions');
  assert.match(source, /buildingDirectory\.indexChunk\(/, 'publishChunk must index chunk buildings into buildingDirectory');
  assert.match(source, /buildingDirectory\.evictChunk\(/, 'detachChunk/discardChunkBuild must evict chunk from buildingDirectory');
  assert.match(source, /buildingDirectory\.clear\(/, 'dispose must clear buildingDirectory');
  assert.doesNotMatch(source, /\bnamedBuildingGrid\b/, 'legacy inline namedBuildingGrid must be cleanly removed from world.mjs');

  const queryBody = source.slice(
    source.indexOf('function getNearbyBuildingDirectory('),
    source.indexOf('// Additional queries preserve the published enumerable control surface.'),
  );
  assert.match(queryBody, /buildingDirectory\.queryNearby\(/, 'getNearbyBuildingDirectory must delegate to buildingDirectory.queryNearby');
  assert.doesNotMatch(queryBody, /entry\.buildings/, 'getNearbyBuildingDirectory must not scan entry.buildings');
  assert.doesNotMatch(queryBody, /\.polygon\b/, 'getNearbyBuildingDirectory must not touch polygon vertices');

  const forbidden = [...source.matchAll(/\b(?:PointLight|requestAnimationFrame)\s*(?:\?\.\s*)?\(/g)];
  assert.equal(forbidden.length, 0, 'world.mjs must maintain zero PointLight and zero requestAnimationFrame calls');
});

test('createWorld forwards buildingDirectoryOptions (custom classifier, archetypeResolver, maxResultsCap)', async (t) => {
  const { canvas, sourceModelFactory } = setupMockDom(t);
  const buildings = [
    {
      id: '7001',
      name: '星港航站楼',
      height: 16,
      polygon: makeRectPolygon(52, 64, 12, 10),
      assetSource: {
        schemaVersion: 1,
        key: 'way/7001',
        tags: { building: 'commercial', shop: 'tea', brand: '自定义品牌' },
      },
    },
    {
      id: '7002',
      name: '滨河书屋',
      height: 9,
      polygon: makeRectPolygon(66, 64, 10, 8),
      assetSource: {
        schemaVersion: 1,
        key: 'way/7002',
        tags: { building: 'commercial', amenity: 'library' },
      },
    },
    {
      id: '7003',
      name: '街角咖啡馆',
      height: 8,
      polygon: makeRectPolygon(78, 64, 8, 8),
      assetSource: {
        schemaVersion: 1,
        key: 'way/7003',
        tags: { building: 'commercial', amenity: 'cafe' },
      },
    },
  ];

  const world = await createWorld({
    canvas,
    manifest: {
      schemaVersion: 1,
      chunkSize: 128,
      start: { x: 42, z: 64 },
      chunks: { '0_0': makeTile(0, 0, 10, buildings) },
    },
    rendererFactory: testRenderer,
    sourceModelFactory,
    useWorker: false,
    useSlicedPipeline: false,
    buildingDirectoryOptions: {
      maxResultsCap: 2,
      classifier: (record) => (record.tags.brand === '自定义品牌' ? 'custom-flagship' : null),
      archetypeResolver: (record) => (record.buildingKind === 'custom-flagship' ? 'custom-flagship-interior' : null),
    },
  });
  t.after(() => world.dispose());

  const nearby = world.getNearbyBuildingDirectory(42, 64, 50, 8);
  assert.equal(nearby.length, 2, 'custom maxResultsCap=2 must override default cap');
  assert.equal(nearby[0].name, '星港航站楼');
  assert.equal(nearby[0].buildingKind, 'custom-flagship', 'custom classifier must classify building');
  assert.equal(nearby[0].archetype, 'custom-flagship-interior', 'custom archetypeResolver must resolve archetype');
  assert.equal(nearby[1].name, '滨河书屋');
  assert.equal(nearby[1].buildingKind, 'library', 'fallback classifier must handle unmatched buildings');
});

test('chunk eviction and world.dispose() synchronize buildingDirectory release', async (t) => {
  const { canvas, sourceModelFactory } = setupMockDom(t);
  const homeBuilding = {
    id: '7101',
    name: '起点茶馆',
    height: 8,
    polygon: makeRectPolygon(52, 64, 10, 8),
    assetSource: {
      schemaVersion: 1,
      key: 'way/7101',
      tags: { building: 'commercial', shop: 'tea' },
    },
  };
  const farChunks = {};
  const farCoords = [];
  for (let i = 1; i <= 10; i++) {
    const ix = i * 3;
    const iz = 30;
    const ox = ix * 128;
    const oz = iz * 128;
    farChunks[`${ix}_${iz}`] = makeTile(ix, iz, 10, i === 10 ? [
      {
        id: '7102',
        name: '远方书店',
        height: 10,
        polygon: makeRectPolygon(ox + 52, oz + 64, 10, 8),
        assetSource: {
          schemaVersion: 1,
          key: 'way/7102',
          tags: { building: 'commercial', shop: 'books' },
        },
      },
    ] : []);
    farCoords.push({ x: ox + 42, z: oz + 64 });
  }
  const lastFar = farCoords[farCoords.length - 1];

  const world = await createWorld({
    canvas,
    manifest: {
      schemaVersion: 1,
      chunkSize: 128,
      cacheLimit: 9,
      start: { x: 42, z: 64 },
      chunks: {
        '0_0': makeTile(0, 0, 10, [homeBuilding]),
        ...farChunks,
      },
    },
    rendererFactory: testRenderer,
    sourceModelFactory,
    useWorker: false,
    useSlicedPipeline: false,
  });

  try {
    const initialHome = world.getNearbyBuildingDirectory(42, 64, 28, 4);
    assert.equal(initialHome.length, 1);
    assert.equal(initialHome[0].name, '起点茶馆');

    for (const pos of farCoords) {
      const restored = await world.restore(pos);
      assert.equal(restored, true, 'world.restore to far chunk must succeed');
      world.pumpStreaming();
      world.update(0.05);
    }

    const nearFar = world.getNearbyBuildingDirectory(lastFar.x, lastFar.z, 28, 4);
    assert.equal(nearFar.length, 1);
    assert.equal(nearFar[0].name, '远方书店');

    const evictedHome = world.getNearbyBuildingDirectory(42, 64, 28, 4);
    assert.equal(evictedHome.length, 0, 'evicted chunk 0_0 buildings must be removed from buildingDirectory');
  } finally {
    world.dispose();
  }

  assert.deepEqual(
    world.getNearbyBuildingDirectory(lastFar.x, lastFar.z, 28, 4),
    [],
    'world.dispose() must clear buildingDirectory completely',
  );
});

test('HUD building plate and tryEnterNearbyOsmBuilding remain 100% field-compatible', async (t) => {
  const { canvas, sourceModelFactory } = setupMockDom(t);
  const teaShop = {
    id: '7201',
    name: '茶颜悦色（太平街店）',
    height: 8,
    polygon: makeRectPolygon(54, 64, 10, 8),
    assetSource: {
      schemaVersion: 1,
      key: 'way/7201',
      tags: { building: 'commercial', shop: 'tea', amenity: 'cafe', brand: '茶颜悦色' },
    },
  };

  const tile = makeTile(0, 0, 10, [teaShop]);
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
  });
  t.after(() => world.dispose());

  const [entry] = world.getNearbyBuildingDirectory(42, 64, 26, 3);
  assert.ok(entry, 'must return nearby building for HUD plate');
  assert.equal(entry.id, '7201');
  assert.equal(entry.sourceKey, 'way/7201');
  assert.equal(entry.name, '茶颜悦色（太平街店）');
  assert.equal(entry.buildingKind, 'tea');
  assert.equal(entry.distanceMeters, 7);
  assert.equal(entry.footprintWidthM, 10);
  assert.equal(entry.footprintDepthM, 8);
  assert.equal(entry.chunkKey, '0_0');
  assert.deepEqual(entry.tags, {
    building: 'commercial',
    shop: 'tea',
    amenity: 'cafe',
    brand: '茶颜悦色',
  });

  const plate = formatBuildingPlate(entry, 'zh');
  assert.ok(plate, 'formatBuildingPlate must accept delegated directory item');
  assert.equal(plate.title, '茶颜悦色（太平街店）');
  assert.equal(plate.buildingKind, 'tea');

  // Fixed-door entry contract: interact()/enterVenue enter only when standing in the doorway zone
  // (s in [0, 2.8], |u| <= 1.3 from the fixed frontage door shared with storefront signage), never from
  // an arbitrary nearest wall point 8m away. Keep the directory query above at (42, 64) for distanceMeters=7,
  // then step in front of the derived fixed entrance before invoking interact().
  const frontage = computeBuildingEntrance(tile.buildings[0], { roads: tile.roads, buildings: tile.buildings });
  const nx = frontage.outwardNormal.x, nz = frontage.outwardNormal.z;
  const doorwayApproach = {
    x: frontage.doorCenter.x + nx * 2.05,
    z: frontage.doorCenter.z + nz * 2.05,
    yaw: Math.atan2(-nx, nz),
  };
  assert.equal(await world.restore(doorwayApproach), true, 'doorway approach stance must restore');

  const entered = world.interact();
  assert.equal(entered.found, false);
  assert.equal(entered.venueEntered, true);
  assert.equal(entered.archetypeId, 'shop-milktea-bar');
  assert.equal(entered.venue.name, '茶颜悦色（太平街店）');
});
