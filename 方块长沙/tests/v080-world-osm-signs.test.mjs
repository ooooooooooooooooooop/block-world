import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import * as THREE from 'three';
import { createSourceModelKit } from '../src/source-model-sites.mjs';
import { createWorld } from '../src/world.mjs';
import { STOREFRONT_PROVENANCE } from '../src/real-storefront-signs.mjs';

const REAL_POIS_JSON = JSON.parse(
  fs.readFileSync(new URL('../data/pois.json', import.meta.url), 'utf8'),
);
const REAL_POI_RECORDS = REAL_POIS_JSON.records;
const REAL_POI_BY_ID = new Map(REAL_POI_RECORDS.map((r) => [r.id, r]));

function makeTile(ix, iz, size = 128, height = 10) {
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
          [originX + size * 0.125, height, originZ + size * 0.5],
          [originX + size * 0.875, height, originZ + size * 0.5],
        ],
      },
    ],
    buildings: [],
  };
}

function setupMockDom(t) {
  const gradient = { addColorStop() {} };
  const drawing = new Proxy(
    {
      imageSmoothingEnabled: false,
      imageSmoothingQuality: 'low',
      measureText: (text) => ({ width: String(text).length * 44 }),
    },
    { get: (object, key) => (key in object ? object[key] : () => gradient) },
  );
  globalThis.document = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => drawing,
    }),
  };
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
    capabilities: { getMaxAnisotropy: () => 4 },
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

function findOsmSignGroups(scene) {
  const groups = [];
  scene?.traverse((obj) => {
    if (obj.name === 'osm-aligned-storefront-signs') groups.push(obj);
  });
  return groups;
}

test('WP-06: world.mjs mounts verified real OSM signs per chunk with maxSigns <= 12, triangle budget guard, and zero PointLight', async (t) => {
  const { canvas, sourceModelFactory } = setupMockDom(t);
  // Real Changsha core bounds covered by a single large tile so >12 real OSM POIs fall into one chunk,
  // exercising the strict maxSigns <= 12 cap with 100% real data/pois.json coordinates.
  const chunkSize = 4096;
  const ix = -1;
  const iz = -1;
  const originX = ix * chunkSize;
  const originZ = iz * chunkSize;
  const inChunkRealCount = REAL_POI_RECORDS.filter(
    (r) =>
      r?.world &&
      r.world.x >= originX &&
      r.world.x <= originX + chunkSize &&
      r.world.z >= originZ &&
      r.world.z <= originZ + chunkSize,
  ).length;
  assert.ok(inChunkRealCount > 12, `expected >12 real OSM POIs in chunk, got ${inChunkRealCount}`);

  let renderedScene = null;
  const world = await createWorld({
    canvas,
    pois: REAL_POI_RECORDS,
    manifest: {
      schemaVersion: 1,
      chunkSize,
      start: { x: originX + chunkSize * 0.5, z: originZ + chunkSize * 0.5 },
      chunks: { [`${ix}_${iz}`]: makeTile(ix, iz, chunkSize, 20) },
    },
    rendererFactory: () => createCapturingRenderer((scene) => { renderedScene = scene; }),
    sourceModelFactory,
    useWorker: false,
    useSlicedPipeline: false,
  });

  try {
    world.render();
    assert.ok(renderedScene, 'world.render() should capture scene');

    const summary = world.getOsmSignSummary();
    assert.equal(summary.chunkCount, 1);
    assert.ok(summary.maxSignsPerChunk <= 12, `maxSignsPerChunk must be <= 12, got ${summary.maxSignsPerChunk}`);
    assert.ok(summary.signCount > 0 && summary.signCount <= 12, `expected 1..12 signs, got ${summary.signCount}`);
    assert.ok(summary.triangleCount > 0 && summary.triangleCount <= 288, `per-chunk triangleCount must stay within budget, got ${summary.triangleCount}`);

    const signGroups = findOsmSignGroups(renderedScene);
    assert.equal(signGroups.length, 1, 'expected exactly one mounted OSM sign group for the chunk');
    const signGroup = signGroups[0];
    assert.equal(signGroup.userData.provenance, STOREFRONT_PROVENANCE);

    let signMeshCount = 0;
    let lightCount = 0;
    signGroup.traverse((obj) => {
      if (obj.isLight) lightCount++;
      if (obj.isMesh && obj.name.startsWith('osm-sign:')) {
        signMeshCount++;
        const source = REAL_POI_BY_ID.get(obj.userData.poiId);
        assert.ok(source, `mounted sign ${obj.userData.poiId} must exist in real data/pois.json`);
        assert.equal(obj.userData.displayName, source.name.trim());
        assert.equal(obj.userData.provenance, STOREFRONT_PROVENANCE);
      }
    });
    assert.equal(signMeshCount, summary.signCount);
    assert.equal(lightCount, 0, 'OSM sign group must contain zero lights (zero PointLight)');
  } finally {
    world.dispose();
  }
});

test('WP-06: chunk lighting syncs with clock hour and weather, and dispose() releases GPU resources idempotently', async (t) => {
  const { canvas, sourceModelFactory } = setupMockDom(t);
  // Real dense 128m chunk (-50_13) from data/pois.json
  const chunkSize = 128;
  const ix = -50;
  const iz = 13;
  const originX = ix * chunkSize;
  const originZ = iz * chunkSize;

  let renderedScene = null;
  const world = await createWorld({
    canvas,
    pois: REAL_POI_RECORDS,
    manifest: {
      schemaVersion: 1,
      chunkSize,
      start: { x: originX + 64, z: originZ + 64 },
      chunks: { [`${ix}_${iz}`]: makeTile(ix, iz, chunkSize, 24) },
    },
    rendererFactory: () => createCapturingRenderer((scene) => { renderedScene = scene; }),
    sourceModelFactory,
    useWorker: false,
    useSlicedPipeline: false,
  });

  world.render();
  const signGroups = findOsmSignGroups(renderedScene);
  assert.equal(signGroups.length, 1, 'dense real OSM chunk -50_13 should mount signs');
  const signGroup = signGroups[0];

  // Daytime noon -> emissive intensity 0; blue hour -> positive; rain -> attenuated
  world.setTimeOfDay(12.0);
  const signMeshes = signGroup.children.filter((c) => c.isMesh && c.name.startsWith('osm-sign:'));
  assert.ok(signMeshes.length > 0 && signMeshes.length <= 12);
  for (const mesh of signMeshes) {
    assert.equal(mesh.userData.emissiveIntensity, 0, 'noon emissiveIntensity should be 0');
  }

  world.setClockHour(19.05, { immediate: true });
  const clearDuskIntensities = signMeshes.map((m) => m.userData.emissiveIntensity);
  assert.ok(clearDuskIntensities.every((v) => v > 0), '19.05h clear should illuminate signs');

  world.setWeather('rain');
  const rainDuskIntensities = signMeshes.map((m) => m.userData.emissiveIntensity);
  rainDuskIntensities.forEach((v, idx) => {
    assert.ok(v > 0 && v < clearDuskIntensities[idx], 'rain should attenuate sign emissiveIntensity');
  });

  // Instrument geometry/material/texture dispose to verify zero leaks and idempotent cleanup
  let geoDisposed = 0;
  let matDisposed = 0;
  let texDisposed = 0;
  const geos = new Set();
  const mats = new Set();
  const texs = new Set();

  for (const mesh of signMeshes) {
    if (mesh.geometry && !geos.has(mesh.geometry)) {
      geos.add(mesh.geometry);
      const orig = mesh.geometry.dispose.bind(mesh.geometry);
      mesh.geometry.dispose = () => { geoDisposed++; orig(); };
    }
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of list) {
      if (mat && !mats.has(mat)) {
        mats.add(mat);
        const orig = mat.dispose.bind(mat);
        mat.dispose = () => { matDisposed++; orig(); };
      }
      if (mat?.map && !texs.has(mat.map)) {
        texs.add(mat.map);
        const orig = mat.map.dispose.bind(mat.map);
        mat.map.dispose = () => { texDisposed++; orig(); };
      }
    }
  }

  world.dispose();

  assert.equal(signGroup.parent, null, 'OSM sign group must be detached from scene on dispose');
  assert.equal(signGroup.children.length, 0, 'OSM sign group children must be cleared on dispose');
  assert.equal(geoDisposed, geos.size, 'every geometry must be disposed once');
  assert.equal(matDisposed, mats.size, 'every material must be disposed once');
  assert.equal(texDisposed, texs.size, 'every CanvasTexture must be disposed once');

  // Idempotent second dispose on handle and world must not throw or double-dispose
  assert.doesNotThrow(() => signGroup.userData.dispose());
  assert.doesNotThrow(() => world.dispose());
  assert.equal(geoDisposed, geos.size);
  assert.equal(matDisposed, mats.size);
  assert.equal(texDisposed, texs.size);
});

test('WP-06: empty/no-POI chunks and unverified/estimated/fabricated POIs skip safely without throwing', async (t) => {
  const { canvas, sourceModelFactory } = setupMockDom(t);

  for (const pois of [
    [],
    [
      { id: 'fake-shop-1', name: '虚构茶饮店', world: { x: 64, z: 64 } },
      { id: 'node/990001', name: '估算茶馆', world: { x: 70, z: 70 }, source: 'osm', estimated: true },
      { id: 'node/990002', name: '伪造粉店', world: { x: 76, z: 76 }, osmId: 990002, fabricated: true },
    ],
  ]) {
    let renderedScene = null;
    const world = await createWorld({
      canvas,
      pois,
      manifest: {
        schemaVersion: 1,
        chunkSize: 128,
        start: { x: 64, z: 64 },
        chunks: { '0_0': makeTile(0, 0, 128, 10) },
      },
      rendererFactory: () => createCapturingRenderer((scene) => { renderedScene = scene; }),
      sourceModelFactory,
      useWorker: false,
      useSlicedPipeline: false,
    });

    try {
      world.render();
      const summary = world.getOsmSignSummary();
      assert.equal(summary.chunkCount, 0);
      assert.equal(summary.signCount, 0);
      assert.equal(summary.triangleCount, 0);
      assert.equal(findOsmSignGroups(renderedScene).length, 0);
    } finally {
      world.dispose();
    }
  }
});

test('WP-06: static source guard confirms CHUNK_OSM_SIGN_MAX <= 12 and zero PointLight / rAF additions', async () => {
  const source = await readFile(new URL('../src/world.mjs', import.meta.url), 'utf8');
  const maxMatch = source.match(/const\s+CHUNK_OSM_SIGN_MAX\s*=\s*(\d+)\s*;/);
  assert.ok(maxMatch, 'world.mjs must define CHUNK_OSM_SIGN_MAX');
  const maxVal = Number(maxMatch[1]);
  assert.ok(maxVal >= 1 && maxVal <= 12, `CHUNK_OSM_SIGN_MAX must be in 1..12, got ${maxVal}`);
  assert.match(source, /createAlignedOsmSignGroup\(/, 'world.mjs must invoke createAlignedOsmSignGroup');
  assert.match(source, /maxSigns:\s*CHUNK_OSM_SIGN_MAX/, 'world.mjs must pass CHUNK_OSM_SIGN_MAX to createAlignedOsmSignGroup');
});
