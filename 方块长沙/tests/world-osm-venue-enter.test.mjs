import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createSourceModelKit } from '../src/source-model-sites.mjs';
import { createWorld } from '../src/world.mjs';
import { CHANGSHA_INTERIOR_PROVENANCE } from '../src/changsha-building-interiors.mjs';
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

// Fixed frontage doorway approach stance (door = doorCenter + n * 0.85; stance 2.05 m outside wall -> s = 1.2 m from door).
// Under the fixed-door contract, outdoor prompts and enterVenue/isAtDoor only fire inside this threshold zone,
// never at an arbitrary wall point 8m away from the derived frontage entrance.
function frontageDoorwayApproach(building) {
  const tile = makeTile(0, 0, 10, [building]);
  const entrance = computeBuildingEntrance(building, { roads: tile.roads, buildings: tile.buildings });
  const nx = entrance.outwardNormal.x, nz = entrance.outwardNormal.z;
  return {
    x: entrance.doorCenter.x + nx * 2.05,
    z: entrance.doorCenter.z + nz * 2.05,
    yaw: Math.atan2(-nx, nz),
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

function createCapturingRenderer(onRender) {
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
    render(scene, camera) {
      onRender?.(scene, camera);
    },
    setRenderTarget() {},
    clearDepth() {},
    setPixelRatio() {},
    setSize() {},
    dispose() {},
  };
}

const ARCHETYPE_CASES = [
  {
    expectedArchetype: 'shop-milktea-bar',
    building: {
      id: '800101',
      name: '茶颜悦色（太平街店）',
      height: 8,
      polygon: makeRectPolygon(56, 64, 10, 8),
      assetSource: {
        schemaVersion: 1,
        key: 'way/800101',
        tags: { building: 'commercial', shop: 'tea', amenity: 'cafe', brand: '茶颜悦色' },
      },
    },
  },
  {
    expectedArchetype: 'shop-noodle-house',
    building: {
      id: '800102',
      name: '坡子街老长沙米粉馆',
      height: 8,
      polygon: makeRectPolygon(56, 64, 10, 8),
      assetSource: {
        schemaVersion: 1,
        key: 'way/800102',
        tags: { building: 'commercial', amenity: 'restaurant' },
      },
    },
  },
  {
    expectedArchetype: 'shop-convenience-mart',
    building: {
      id: '800103',
      name: '芙蓉兴盛24小时便利店',
      height: 7,
      polygon: makeRectPolygon(56, 64, 11, 8),
      assetSource: {
        schemaVersion: 1,
        key: 'way/800103',
        tags: { building: 'retail', shop: 'convenience' },
      },
    },
  },
  {
    expectedArchetype: 'shop-street-barber',
    building: {
      id: '800104',
      name: '星城街头理发店',
      height: 7,
      polygon: makeRectPolygon(56, 64, 9, 7),
      assetSource: {
        schemaVersion: 1,
        key: 'way/800104',
        tags: { building: 'commercial', shop: 'hairdresser' },
      },
    },
  },
  {
    expectedArchetype: 'office-tower-lobby',
    building: {
      id: '800105',
      name: '五一金融中心写字楼',
      height: 42,
      polygon: makeRectPolygon(58, 64, 16, 12),
      assetSource: {
        schemaVersion: 1,
        key: 'way/800105',
        tags: { building: 'office', office: 'company' },
      },
    },
  },
  {
    expectedArchetype: 'changsha-modern-highrise-3br',
    building: {
      id: '800106',
      name: '橘洲雅苑',
      height: 28,
      polygon: makeRectPolygon(57, 64, 14, 12),
      assetSource: {
        schemaVersion: 1,
        key: 'way/800106',
        tags: { building: 'apartments', residential: 'apartments' },
      },
    },
  },
  {
    expectedArchetype: 'changsha-old-walkup-2br',
    building: {
      id: '800107',
      name: '芙蓉老小区步梯宿舍',
      height: 18,
      polygon: makeRectPolygon(55, 64, 10, 8),
      assetSource: {
        schemaVersion: 1,
        key: 'way/800107',
        tags: { building: 'apartments', residential: 'walkup' },
      },
    },
  },
  {
    expectedArchetype: 'changsha-riverview-flat',
    building: {
      id: '800108',
      name: '湘江滨江江景大平层',
      height: 36,
      polygon: makeRectPolygon(59, 64, 18, 14),
      assetSource: {
        schemaVersion: 1,
        key: 'way/800108',
        tags: { building: 'apartments', residential: 'apartments' },
      },
    },
  },
];

test('world.interact() maps all 8 Changsha OSM building archetypes into 3D multi-room interiors and disposes GPU resources on exit', async (t) => {
  const { canvas, sourceModelFactory } = setupMockDom(t);
  const originalNow = performance.now.bind(performance);
  let clockOffsetMs = 0;
  performance.now = () => originalNow() + clockOffsetMs;
  t.after(() => {
    performance.now = originalNow;
  });

  for (const { expectedArchetype, building } of ARCHETYPE_CASES) {
    let lastRenderedScene = null;
    const approach = frontageDoorwayApproach(building);
    const world = await createWorld({
      canvas,
      manifest: {
        schemaVersion: 1,
        chunkSize: 128,
        start: { x: approach.x, z: approach.z },
        chunks: { '0_0': makeTile(0, 0, 10, [building]) },
      },
      rendererFactory: () => createCapturingRenderer((scene) => { lastRenderedScene = scene; }),
      sourceModelFactory,
      useWorker: false,
      useSlicedPipeline: false,
    });

    try {
      assert.equal(await world.restore(approach), true, `${expectedArchetype}: doorway approach must restore`);
      const nearby = world.getNearbyBuildingDirectory(approach.x, approach.z, 18, 1);
      assert.equal(nearby.length, 1, `${expectedArchetype}: expected nearby named building`);
      assert.equal(nearby[0].name, building.name);

      const enterResult = world.interact();
      assert.equal(enterResult.found, false, `${expectedArchetype}: must not hijack NPC dialogue path`);
      assert.equal(enterResult.venueEntered, true, `${expectedArchetype}: interact() should enter OSM building`);
      assert.equal(enterResult.archetypeId, expectedArchetype);
      assert.equal(enterResult.venue.name, building.name);
      assert.equal(enterResult.venue.provenance, CHANGSHA_INTERIOR_PROVENANCE);

      const inside = world.getVenueInteraction();
      assert.ok(inside, `${expectedArchetype}: getVenueInteraction() must report active dynamic venue`);
      assert.equal(inside.inside, true);
      // Entry stance is deliberately nudged clear of the 1.4 m indoor exit-trigger overlap
      // (see enterVenue indoor stance separation), so we do not assert atExit here.
      assert.ok(Number.isFinite(inside.exitDist) && inside.exitDist < 4, `${expectedArchetype}: landing stays within entrance hall`);
      assert.equal(inside.venue.archetypeId, expectedArchetype);
      assert.ok(inside.venue.roomLayout.rooms.length >= 2, `${expectedArchetype}: must have multi-room layout`);

      // Render inside scene and inspect 3D rooms, zero PointLight, and track GPU resources.
      world.render();
      assert.ok(lastRenderedScene, `${expectedArchetype}: indoor scene must render`);
      assert.equal(lastRenderedScene.name, building.name);

      let pointLights = 0;
      const geometries = new Set();
      const materials = new Set();
      lastRenderedScene.traverse((node) => {
        if (node.isPointLight) pointLights += 1;
        if (node.geometry) geometries.add(node.geometry);
        for (const mat of [node.material].flat()) {
          if (mat) materials.add(mat);
        }
      });
      assert.equal(pointLights, 0, `${expectedArchetype}: indoor scene must contain strictly 0 PointLight`);
      assert.ok(geometries.size > 0 && materials.size > 0, `${expectedArchetype}: indoor scene must allocate meshes`);

      for (const room of inside.venue.roomLayout.rooms) {
        assert.ok(
          lastRenderedScene.getObjectByName(`room-floor-${room.id}`),
          `${expectedArchetype}: missing 3D floor mesh for room ${room.id}`,
        );
      }

      let disposedCount = 0;
      const expectedDisposals = geometries.size + materials.size;
      for (const res of [...geometries, ...materials]) {
        res.addEventListener('dispose', () => { disposedCount += 1; });
      }

      // Advance past door cooldown and exit (explicit programmatic exit: landing is nudged >1.4m from indoor entrance);
      // verify GPU resources are released and outdoor door prompt is ready.
      clockOffsetMs += 600;
      assert.equal(world.exitVenue({ explicit: true }), true, `${expectedArchetype}: exitVenue() must succeed`);
      const afterExit = world.getVenueInteraction();
      assert.ok(afterExit, `${expectedArchetype}: standing outside enterable OSM building should expose outdoor door prompt`);
      assert.equal(afterExit.inside, false, `${expectedArchetype}: must be outside after exitVenue()`);
      assert.equal(afterExit.venue.archetypeId, expectedArchetype);
      assert.equal(
        disposedCount,
        expectedDisposals,
        `${expectedArchetype}: exiting venue must dispose every indoor geometry and material`,
      );
    } finally {
      world.dispose();
    }
  }
});

test('world.interact() ignores unnamed or >18m distant OSM buildings', async (t) => {
  const { canvas, sourceModelFactory } = setupMockDom(t);
  const buildings = [
    {
      id: '800201',
      name: null,
      height: 8,
      polygon: makeRectPolygon(50, 64, 8, 8),
      assetSource: { schemaVersion: 1, key: 'way/800201', tags: { building: 'yes' } },
    },
    {
      id: '800202',
      name: '远方写字楼',
      height: 30,
      polygon: makeRectPolygon(90, 64, 10, 10),
      assetSource: { schemaVersion: 1, key: 'way/800202', tags: { building: 'office', office: 'company' } },
    },
  ];

  const world = await createWorld({
    canvas,
    manifest: {
      schemaVersion: 1,
      chunkSize: 128,
      start: { x: 40, z: 64 },
      chunks: { '0_0': makeTile(0, 0, 10, buildings) },
    },
    rendererFactory: () => createCapturingRenderer(),
    sourceModelFactory,
    useWorker: false,
    useSlicedPipeline: false,
  });
  t.after(() => world.dispose());

  const result = world.interact();
  assert.equal(result.found, false);
  assert.notEqual(result.venueEntered, true);
  assert.equal(world.getVenueInteraction(), null);
});

test('WP13-06 回归：8 类可进入 OSM 建筑室外 getVenueInteraction 返回推门候选，通过 portalId 连续进出恢复位置与朝向', async (t) => {
  const { canvas, sourceModelFactory } = setupMockDom(t);
  const originalNow = performance.now.bind(performance);
  let clockOffsetMs = 0;
  performance.now = () => originalNow() + clockOffsetMs;
  t.after(() => {
    performance.now = originalNow;
  });

  for (const { expectedArchetype, building } of ARCHETYPE_CASES) {
    const approach = frontageDoorwayApproach(building);
    const world = await createWorld({
      canvas,
      manifest: {
        schemaVersion: 1,
        chunkSize: 128,
        start: { x: approach.x, z: approach.z },
        chunks: { '0_0': makeTile(0, 0, 10, [building]) },
      },
      rendererFactory: () => createCapturingRenderer(),
      sourceModelFactory,
      useWorker: false,
      useSlicedPipeline: false,
    });

    try {
      assert.equal(await world.restore(approach), true, `${expectedArchetype}: doorway approach must restore`);
      const before = world.getState();
      // 室外靠近可进入 OSM 建筑时，getVenueInteraction() 必须返回推门进入候选
      const outdoorPortal = world.getVenueInteraction();
      assert.ok(outdoorPortal, `${expectedArchetype}: outdoor getVenueInteraction() must return candidate`);
      assert.equal(outdoorPortal.inside, false);
      assert.equal(outdoorPortal.venue.archetypeId, expectedArchetype);
      assert.equal(outdoorPortal.venue.name, building.name);
      assert.ok(outdoorPortal.venue.portalId.startsWith('venue:osm-'));

      // 模拟键盘 E / 触屏互动调用 world.enterVenue(portal.venue.portalId) 连续进出 2 次
      for (let round = 1; round <= 2; round += 1) {
        const portal = world.getVenueInteraction();
        assert.equal(portal?.inside, false, `${expectedArchetype} round ${round}: must be outside before enter`);
        assert.equal(
          world.enterVenue(portal.venue.portalId),
          true,
          `${expectedArchetype} round ${round}: enterVenue(portalId) must succeed`,
        );
        const inside = world.getVenueInteraction();
        assert.equal(inside?.inside, true, `${expectedArchetype} round ${round}: must be inside`);
        assert.equal(inside?.venue?.archetypeId, expectedArchetype);

        clockOffsetMs += 600;
        assert.equal(world.exitVenue({ explicit: true }), true, `${expectedArchetype} round ${round}: exitVenue() must succeed`);
        const after = world.getState();
        assert.ok(Math.abs(after.x - before.x) < 0.05, `${expectedArchetype} round ${round}: x must restore`);
        assert.ok(Math.abs(after.z - before.z) < 0.05, `${expectedArchetype} round ${round}: z must restore`);
        assert.ok(Math.abs(after.yaw - before.yaw) < 1e-6, `${expectedArchetype} round ${round}: yaw must restore`);
        clockOffsetMs += 600;
      }
    } finally {
      world.dispose();
    }
  }
});

test('WP13-06 回归：不可进入 OSM 建筑（无名/超距/废墟/变电站/私有/自定义拒绝）与摄影模式不返回无效推门提示', async (t) => {
  const { canvas, sourceModelFactory } = setupMockDom(t);
  const nonEnterableCases = [
    {
      label: 'ruins',
      building: {
        id: '800301',
        name: '废弃老厂房遗迹',
        height: 6,
        polygon: makeRectPolygon(52, 64, 10, 8),
        assetSource: { schemaVersion: 1, key: 'way/800301', tags: { building: 'ruins' } },
      },
    },
    {
      label: 'transformer_tower',
      building: {
        id: '800302',
        name: '配电房变电站',
        height: 5,
        polygon: makeRectPolygon(52, 64, 6, 6),
        assetSource: { schemaVersion: 1, key: 'way/800302', tags: { building: 'transformer_tower' } },
      },
    },
    {
      label: 'construction',
      building: {
        id: '800303',
        name: '在建工地围挡',
        height: 8,
        polygon: makeRectPolygon(52, 64, 8, 8),
        assetSource: { schemaVersion: 1, key: 'way/800303', tags: { building: 'construction' } },
      },
    },
  ];

  for (const { label, building } of nonEnterableCases) {
    const world = await createWorld({
      canvas,
      manifest: {
        schemaVersion: 1,
        chunkSize: 128,
        start: { x: 42, z: 64 },
        chunks: { '0_0': makeTile(0, 0, 10, [building]) },
      },
      rendererFactory: () => createCapturingRenderer(),
      sourceModelFactory,
      useWorker: false,
      useSlicedPipeline: false,
    });
    try {
      assert.equal(world.getVenueInteraction(), null, `${label}: non-enterable building must not return door prompt`);
    } finally {
      world.dispose();
    }
  }

  // 自定义 resolveArchetype 返回 null 时也必须不返回提示；摄影模式下应抑制室外推门提示
  const suppressedWorld = await createWorld({
    canvas,
    manifest: {
      schemaVersion: 1,
      chunkSize: 128,
      start: { x: 42, z: 64 },
      chunks: { '0_0': makeTile(0, 0, 10, [ARCHETYPE_CASES[0].building]) },
    },
    rendererFactory: () => createCapturingRenderer(),
    sourceModelFactory,
    useWorker: false,
    useSlicedPipeline: false,
    venueSessionOptions: { resolveArchetype: () => null },
  });
  try {
    assert.equal(suppressedWorld.getVenueInteraction(), null, 'resolveArchetype returning null must suppress prompt');
  } finally {
    suppressedWorld.dispose();
  }

  const photoApproach = frontageDoorwayApproach(ARCHETYPE_CASES[0].building);
  const photoWorld = await createWorld({
    canvas,
    manifest: {
      schemaVersion: 1,
      chunkSize: 128,
      start: { x: photoApproach.x, z: photoApproach.z },
      chunks: { '0_0': makeTile(0, 0, 10, [ARCHETYPE_CASES[0].building]) },
    },
    rendererFactory: () => createCapturingRenderer(),
    sourceModelFactory,
    useWorker: false,
    useSlicedPipeline: false,
  });
  try {
    assert.equal(await photoWorld.restore(photoApproach), true, 'photo world doorway approach must restore');
    assert.ok(photoWorld.getVenueInteraction(), 'normal mode should see outdoor OSM door prompt');
    photoWorld.setPhotoMode(true);
    assert.equal(photoWorld.getVenueInteraction(), null, 'photo mode must suppress outdoor OSM door prompt');
    photoWorld.setPhotoMode(false);
    assert.ok(photoWorld.getVenueInteraction(), 'leaving photo mode should restore outdoor OSM door prompt');
  } finally {
    photoWorld.dispose();
  }
});

test('static guard: world.mjs imports createOsmBuildingVenueSpec and preserves zero PointLight / zero rAF', async () => {
  const source = await readFile(new URL('../src/world.mjs', import.meta.url), 'utf8');
  assert.match(source, /import\s*\{[^}]*\bcreateOsmBuildingVenueSpec\b[^}]*\}\s*from\s*'\.\/venue-registry\.mjs'/);
  const forbidden = [...source.matchAll(/\b(?:PointLight|requestAnimationFrame)\s*(?:\?\.\s*)?\(/g)];
  assert.equal(forbidden.length, 0, 'world.mjs must have zero PointLight and zero requestAnimationFrame calls');
});
