import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

import {
  NONGEO_EMISSIVE_BY_TIME,
  NONGEO_PROP_MAX_BYTES,
  validateNonGeoPropCatalog,
  prepareNonGeoProp,
  buildNonGeoColliders,
  createNonGeoPropKit,
} from '../src/nongeo-props.mjs';

const GAME_ROOT = resolve(fileURLToPath(new URL('../', import.meta.url)));
const NONGEO_DIR = resolve(GAME_ROOT, 'assets/models/nongeo-props');

function sha256Hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function parseGlbJsonChunk(buffer) {
  assert.ok(buffer.byteLength >= 20, 'GLB too small');
  const magic = buffer.readUInt32LE(0);
  const version = buffer.readUInt32LE(4);
  assert.equal(magic, 0x46546c67, 'Invalid GLB magic');
  assert.equal(version, 2, 'Expected glTF 2.0 binary');
  const chunkLen = buffer.readUInt32LE(12);
  const chunkType = buffer.readUInt32LE(16);
  assert.equal(chunkType, 0x4e4f534a, 'First GLB chunk must be JSON');
  return JSON.parse(buffer.subarray(20, 20 + chunkLen).toString('utf8'));
}

function makeSampleScene({ withSourceEmissive = true } = {}) {
  const scene = new THREE.Group();
  const baseGeom = new THREE.BoxGeometry(0.94, 0.06, 0.6);
  const baseMat = new THREE.MeshStandardMaterial({
    name: 'stone_slab',
    color: 0x999999,
  });
  const baseMesh = new THREE.Mesh(baseGeom, baseMat);
  baseMesh.name = 'part_0';
  baseMesh.position.set(0, 0.53, 0); // intentionally offset so min.y != 0 before alignment
  scene.add(baseMesh);

  const lanternGeom = new THREE.BoxGeometry(0.188, 0.266, 0.188);
  const lanternMat = new THREE.MeshStandardMaterial({
    name: withSourceEmissive ? 'Mat_LanternPaper' : 'flat_palette',
    color: 0xc8c8c8,
    emissive: withSourceEmissive ? new THREE.Color(0xffc261) : new THREE.Color(0x000000),
  });
  const lanternMesh = new THREE.Mesh(lanternGeom, lanternMat);
  lanternMesh.name = 'part_2';
  lanternMesh.position.set(0.46, 1.775, 0);
  scene.add(lanternMesh);

  return scene;
}

test('nongeo-props catalog.json satisfies schema, osmBound=false, zero osm keys, <=5MB, and disk SHA256', async () => {
  const catalogPath = resolve(NONGEO_DIR, 'catalog.json');
  const raw = await readFile(catalogPath, 'utf8');
  assert.equal(raw.charCodeAt(0) === 0xfeff, false, 'catalog.json must be UTF-8 without BOM');

  const catalog = JSON.parse(raw);
  validateNonGeoPropCatalog(catalog);

  assert.equal(catalog.schemaVersion, 1);
  assert.equal(catalog.version, 'nongeo-props-wp12');
  assert.equal(catalog.assetClass, 'non-geographic-decorative-prop');
  assert.equal(catalog.osmBound, false);
  assert.equal(/\bosm:(?:node|way|relation)\//i.test(raw), false, 'catalog must contain zero osm: keys');
  assert.equal(/"objectId"\s*:|"sourceKey"\s*:/.test(raw), false, 'catalog must contain no objectId/sourceKey');

  assert.ok(catalog.models.length >= 1);
  const bollard = catalog.models.find(m => m.id === 'nongeo_bollard_lantern');
  assert.ok(bollard, 'nongeo_bollard_lantern must exist in catalog');
  assert.equal(bollard.osmBound, false);
  assert.equal(bollard.pointLights, 0);
  assert.ok(bollard.bytes > 0 && bollard.bytes <= NONGEO_PROP_MAX_BYTES);

  const glbRel = bollard.url.replace(/^\.\/assets\/models\/nongeo-props\//, '');
  const glbBytes = await readFile(resolve(NONGEO_DIR, glbRel));
  assert.equal(glbBytes.byteLength, bollard.bytes);
  assert.ok(glbBytes.byteLength <= NONGEO_PROP_MAX_BYTES);
  assert.equal(sha256Hex(glbBytes), bollard.sha256);

  assert.ok(Array.isArray(catalog.dependencies) && catalog.dependencies.length >= 2);
  for (const dep of catalog.dependencies) {
    const depBytes = await readFile(resolve(NONGEO_DIR, dep.path));
    assert.ok(depBytes.byteLength <= NONGEO_PROP_MAX_BYTES);
    assert.equal(sha256Hex(depBytes), dep.sha256, `SHA256 mismatch for dependency ${dep.path}`);
  }

  assert.equal(bollard.emissiveParts, undefined, 'catalog should rely on native GLB emissive, not manual emissiveParts patch');
  const gltfJson = parseGlbJsonChunk(glbBytes);
  const materials = gltfJson.materials || [];
  assert.ok(materials.length >= 6, `expected >= 6 preserved materials in GLB, got ${materials.length}`);
  assert.equal(materials.some(m => m.name === 'flat_palette'), false, 'GLB must not contain flat_palette');
  const paperMat = materials.find(m => m.name === 'Mat_LanternPaper');
  assert.ok(paperMat, 'Mat_LanternPaper must exist in GLB materials');
  assert.ok(Array.isArray(paperMat.emissiveFactor) && paperMat.emissiveFactor.some(v => v > 0.1), 'Mat_LanternPaper must have non-zero emissiveFactor');
});

test('prepareNonGeoProp preserves source emissive, emits zero PointLights, and bottom-center aligns min.y === 0', () => {
  const scene = makeSampleScene({ withSourceEmissive: true });
  const prepared = prepareNonGeoProp(scene, {
    id: 'test_bollard',
    unitsPerMetre: 1,
  });

  try {
    assert.equal(prepared.pointLightCount, 0);
    assert.ok(Math.abs(prepared.alignedMinY) < 1e-6, `expected alignedMinY === 0, got ${prepared.alignedMinY}`);
    assert.equal(prepared.emissiveMaterials.length, 1);
    const emMat = prepared.emissiveMaterials[0];
    assert.ok(emMat.isMeshLambertMaterial);
    assert.equal(emMat.emissive.getHexString(), 'ffc261');
    assert.equal(emMat.emissiveIntensity, NONGEO_EMISSIVE_BY_TIME.day);
    assert.equal(prepared.emissiveParts[0].emissiveSource, 'glb-material');

    const group = new THREE.Group();
    for (const part of prepared.parts) group.add(new THREE.Mesh(part.geometry, part.material));
    let pointLights = 0;
    group.traverse(obj => { if (obj.isPointLight) pointLights++; });
    assert.equal(pointLights, 0);
  } finally {
    prepared.dispose();
  }
});

test('createNonGeoPropKit setTime adjusts emissiveIntensity for day, dusk, sunset, and night and mounts safely', async () => {
  const scene = makeSampleScene({ withSourceEmissive: false });
  const mockCatalog = {
    schemaVersion: 1,
    version: 'nongeo-props-wp12',
    assetClass: 'non-geographic-decorative-prop',
    osmBound: false,
    models: [
      {
        id: 'nongeo_bollard_lantern',
        url: './assets/models/nongeo-props/nongeo_bollard_lantern.glb',
        license: 'CC0/original procedural geometry',
        unitsPerMetre: 1,
        osmBound: false,
        pointLights: 0,
        bytes: 51856,
        emissiveParts: [
          { partName: 'part_2', role: 'lantern_paper', emissiveHex: '#ffc261', colorHex: '#f5e3ba' },
        ],
      },
    ],
  };

  const kit = createNonGeoPropKit({
    start: { x: -2864, z: 124 },
    chunkSize: 1024,
    loadCatalog: async () => mockCatalog,
    loadGltf: async () => ({ scene, animations: [] }),
  });

  await kit.ready;

  const entry = {
    key: '-3_0',
    originX: -3072,
    originZ: 0,
    terrain: { size: 1024 },
    buildings: [],
    roads: [],
    group: new THREE.Group(),
  };

  const mounted = kit.decorate(entry, () => 62.5);
  assert.ok(mounted, 'prop should mount in spawn chunk -3_0');
  assert.equal(mounted.groundY, 62.5);
  assert.ok(Math.abs(mounted.propMinY - 62.5) < 1e-6);
  assert.equal(mounted.group.userData.nonGeoDecorativeProp, true);
  assert.equal(mounted.group.userData.osmBound, false);
  assert.equal(mounted.group.userData.assetId, 'nongeo_bollard_lantern');

  let pointLights = 0;
  entry.group.traverse(obj => { if (obj.isPointLight) pointLights++; });
  assert.equal(pointLights, 0);

  kit.setTime('day');
  assert.equal(kit.evidence().emissiveIntensity, 0.15);

  kit.setTime('dusk');
  assert.equal(kit.evidence().emissiveIntensity, 0.75);

  kit.setTime('night');
  assert.equal(kit.evidence().emissiveIntensity, 1.45);

  kit.setTime('sunset');
  assert.equal(kit.evidence().emissiveIntensity, 0.75);

  kit.releaseEntry(entry);
  assert.equal(kit.evidence().instances.length, 0);
  kit.dispose();
});

test('createNonGeoPropKit degrades gracefully when catalog loading fails', async () => {
  const kit = createNonGeoPropKit({
    start: { x: -2864, z: 124 },
    chunkSize: 1024,
    loadCatalog: async () => { throw new Error('offline test stub'); },
  });
  await kit.ready;
  const ev = kit.evidence();
  assert.equal(ev.loaded, false);
  assert.match(ev.warning, /offline test stub/);
  assert.equal(ev.pointLightCount, 0);
  kit.dispose();
});

test('createNonGeoPropKit disposes raw GLTF geometry, material, and texture when disposed mid-load', async () => {
  const scene = makeSampleScene({ withSourceEmissive: true });
  const tex = new THREE.Texture();
  let disposedGeo = 0, disposedMat = 0, disposedTex = 0;
  scene.traverse(obj => {
    if (!obj.isMesh) return;
    obj.material.map = tex;
    const origGeoDispose = obj.geometry.dispose.bind(obj.geometry);
    obj.geometry.dispose = () => { disposedGeo++; origGeoDispose(); };
    const origMatDispose = obj.material.dispose.bind(obj.material);
    obj.material.dispose = () => { disposedMat++; origMatDispose(); };
  });
  const origTexDispose = tex.dispose.bind(tex);
  tex.dispose = () => { disposedTex++; origTexDispose(); };

  let resolveGltf;
  const gltfPromise = new Promise(r => { resolveGltf = r; });
  const kit = createNonGeoPropKit({
    start: { x: -2864, z: 124 },
    chunkSize: 1024,
    loadCatalog: async () => ({
      schemaVersion: 1,
      version: 'nongeo-props-wp12',
      assetClass: 'non-geographic-decorative-prop',
      osmBound: false,
      models: [{
        id: 'nongeo_bollard_lantern',
        url: './assets/models/nongeo-props/nongeo_bollard_lantern.glb',
        license: 'CC0/original procedural geometry',
        unitsPerMetre: 1,
        osmBound: false,
        pointLights: 0,
        bytes: 51856,
      }],
    }),
    loadGltf: () => gltfPromise,
  });

  await Promise.resolve();
  kit.dispose();
  resolveGltf({ scene, animations: [] });
  await kit.ready;

  assert.equal(kit.evidence().loaded, false);
  assert.equal(disposedGeo, 2, 'both raw geometries must be disposed');
  assert.equal(disposedMat, 2, 'both raw materials must be disposed');
  assert.equal(disposedTex, 1, 'raw texture must be disposed when disposed before prepare');
});

test('createNonGeoPropKit disposes raw GLTF resources when prepare fails on animated asset', async () => {
  const scene = makeSampleScene({ withSourceEmissive: true });
  let disposedGeo = 0, disposedMat = 0;
  scene.traverse(obj => {
    if (!obj.isMesh) return;
    const origGeoDispose = obj.geometry.dispose.bind(obj.geometry);
    obj.geometry.dispose = () => { disposedGeo++; origGeoDispose(); };
    const origMatDispose = obj.material.dispose.bind(obj.material);
    obj.material.dispose = () => { disposedMat++; origMatDispose(); };
  });

  const kit = createNonGeoPropKit({
    start: { x: -2864, z: 124 },
    chunkSize: 1024,
    loadCatalog: async () => ({
      schemaVersion: 1,
      version: 'nongeo-props-wp12',
      assetClass: 'non-geographic-decorative-prop',
      osmBound: false,
      models: [{
        id: 'animated_bad_prop',
        url: './assets/models/nongeo-props/nongeo_bollard_lantern.glb',
        license: 'CC0/original procedural geometry',
        unitsPerMetre: 1,
        osmBound: false,
        pointLights: 0,
        bytes: 51856,
      }],
    }),
    loadGltf: async () => ({ scene, animations: [{}] }),
  });

  await kit.ready;
  assert.equal(kit.evidence().loaded, false);
  assert.match(kit.evidence().warning, /Animated nongeo prop unsupported/);
  assert.equal(disposedGeo, 2);
  assert.equal(disposedMat, 2);
  kit.dispose();
});

test('buildNonGeoColliders rotates/translates boxes, aligns minY/maxY, sets osmBound=false, and rejects degenerate boxes', () => {
  const placement = { x: 100, y: 62.5, z: 200, yaw: Math.PI / 2 };
  const boxes = [
    [-0.5, 0.0, -0.25, 1.5, 1.8, 0.75],
  ];
  const colliders = buildNonGeoColliders(placement, boxes, 'nongeo_bollard_lantern');
  assert.equal(colliders.length, 1);
  const c = colliders[0];
  // local center is (0.5, 0.25); rotated by yaw=+pi/2: x' = +localZ = 0.25, z' = -localX = -0.5
  assert.ok(Math.abs(c.x - 100.25) < 1e-9, `expected x=100.25, got ${c.x}`);
  assert.ok(Math.abs(c.z - 199.5) < 1e-9, `expected z=199.5, got ${c.z}`);
  assert.ok(Math.abs(c.alongX - Math.cos(Math.PI / 2)) < 1e-9);
  assert.ok(Math.abs(c.alongZ - (-Math.sin(Math.PI / 2))) < 1e-9);
  assert.equal(c.halfAlong, 1.0);
  assert.equal(c.halfAcross, 0.5);
  assert.equal(c.minY, 62.5);
  assert.equal(c.maxY, 64.3);
  assert.equal(c.kind, 'nongeo-prop-solid');
  assert.equal(c.id, 'nongeo_bollard_lantern:solid:0');
  assert.equal(c.nonGeoDecorativeProp, true);
  assert.equal(c.osmBound, false);

  assert.throws(() => buildNonGeoColliders(placement, [[0, 0, 0, 0, 1, 1]], 'bad'), TypeError);
  assert.throws(() => buildNonGeoColliders(placement, [[1, 0, 0, 0, 1, 1]], 'bad'), TypeError);
  assert.throws(() => buildNonGeoColliders(placement, [[0, 0, 0, NaN, 1, 1]], 'bad'), TypeError);
  assert.throws(() => buildNonGeoColliders({ x: NaN, y: 0, z: 0, yaw: 0 }, boxes, 'bad'), TypeError);
});

test('createNonGeoPropKit mounts/releases/disposes colliders without deleting existing furniture and sets castShadow=true, receiveShadow=false', async () => {
  const existingBench = {
    x: -2860,
    z: 120,
    halfX: 0.8,
    halfZ: 0.4,
    minY: 62.5,
    maxY: 63.3,
    kind: 'bench',
    id: 'existing-bench-1',
  };
  const sampleBoxes = [
    [-0.5, 0.0, -0.5, 0.5, 1.5, 0.5],
    [0.5, 1.0, -0.25, 1.0, 2.0, 0.25],
  ];
  const makeKit = onCollidersChanged => createNonGeoPropKit({
    start: { x: -2864, z: 124 },
    chunkSize: 1024,
    onCollidersChanged,
    loadCatalog: async () => ({
      schemaVersion: 1,
      version: 'nongeo-props-wp12',
      assetClass: 'non-geographic-decorative-prop',
      osmBound: false,
      models: [{
        id: 'nongeo_bollard_lantern',
        url: './assets/models/nongeo-props/nongeo_bollard_lantern.glb',
        collisionUrl: './assets/models/nongeo-props/nongeo_bollard_lantern.collision.json',
        license: 'CC0/original procedural geometry',
        unitsPerMetre: 1,
        osmBound: false,
        pointLights: 0,
        bytes: 54156,
      }],
    }),
    loadGltf: async () => ({ scene: makeSampleScene({ withSourceEmissive: true }), animations: [] }),
    loadCollision: async () => ({ schemaVersion: 1, units: 'metres', boxes: sampleBoxes }),
  });

  // 1) Test releaseEntry preserves existing furniture
  const changedEntries = [];
  const kit1 = makeKit(entry => changedEntries.push(entry));
  await kit1.ready;

  const entry1 = {
    key: '-3_0',
    originX: -3072,
    originZ: 0,
    terrain: { size: 1024 },
    buildings: [],
    roads: [],
    furniture: [existingBench],
    group: new THREE.Group(),
  };

  const mounted1 = kit1.decorate(entry1, () => 62.5);
  assert.ok(mounted1);
  assert.equal(mounted1.colliderCount, 2);
  assert.equal(kit1.evidence().instances[0].colliderCount, 2);
  assert.equal(entry1.furniture.length, 3);
  assert.equal(entry1.furniture[0], existingBench);
  assert.equal(entry1.furniture.filter(f => f.kind === 'nongeo-prop-solid').length, 2);
  assert.equal(changedEntries.length, 1);
  assert.equal(changedEntries[0], entry1);

  let meshCount = 0;
  mounted1.group.traverse(obj => {
    if (!obj.isMesh) return;
    meshCount++;
    assert.equal(obj.castShadow, true, 'nongeo mesh must castShadow=true');
    assert.equal(obj.receiveShadow, false, 'nongeo mesh must receiveShadow=false to avoid shadow acne');
  });
  assert.equal(meshCount, 2);

  kit1.releaseEntry(entry1);
  assert.equal(entry1.furniture.length, 1);
  assert.equal(entry1.furniture[0], existingBench);
  assert.equal(changedEntries.length, 2);
  kit1.dispose();

  // 2) Test dispose also removes colliders without touching existing furniture
  const changedEntries2 = [];
  const kit2 = makeKit(entry => changedEntries2.push(entry));
  await kit2.ready;
  const entry2 = {
    key: '-3_0',
    originX: -3072,
    originZ: 0,
    terrain: { size: 1024 },
    buildings: [],
    roads: [],
    furniture: [existingBench],
    group: new THREE.Group(),
  };
  kit2.decorate(entry2, () => 62.5);
  assert.equal(entry2.furniture.length, 3);
  assert.equal(changedEntries2.length, 1);

  kit2.dispose();
  assert.equal(entry2.furniture.length, 1);
  assert.equal(entry2.furniture[0], existingBench);
  assert.equal(changedEntries2.length, 2);
});

test('createNonGeoPropKit defers load when offline and recovers on online event and cleans up listener on dispose', async (t) => {
  const origAdd = globalThis.addEventListener;
  const origRemove = globalThis.removeEventListener;
  const onlineListeners = new Set();
  let removedListeners = 0;

  globalThis.addEventListener = (type, listener) => {
    if (type === 'online' && typeof listener === 'function') onlineListeners.add(listener);
  };
  globalThis.removeEventListener = (type, listener) => {
    if (type === 'online' && onlineListeners.delete(listener)) removedListeners++;
  };
  t.after(() => {
    if (origAdd === undefined) delete globalThis.addEventListener;
    else globalThis.addEventListener = origAdd;
    if (origRemove === undefined) delete globalThis.removeEventListener;
    else globalThis.removeEventListener = origRemove;
  });

  let offline = true;
  let catalogCalls = 0;
  let resolveGltfDone;
  const gltfDone = new Promise(resolve => { resolveGltfDone = resolve; });

  const kit = createNonGeoPropKit({
    start: { x: -2864, z: 124 },
    chunkSize: 1024,
    shouldDeferLoad: () => offline,
    loadCatalog: async () => {
      catalogCalls++;
      return {
        schemaVersion: 1,
        version: 'nongeo-props-wp12',
        assetClass: 'non-geographic-decorative-prop',
        osmBound: false,
        models: [{
          id: 'nongeo_bollard_lantern',
          url: './assets/models/nongeo-props/nongeo_bollard_lantern.glb',
          license: 'CC0/original procedural geometry',
          unitsPerMetre: 1,
          osmBound: false,
          pointLights: 0,
          bytes: 51856,
        }],
      };
    },
    loadGltf: async () => {
      const result = { scene: makeSampleScene({ withSourceEmissive: true }), animations: [] };
      resolveGltfDone();
      return result;
    },
  });

  await kit.ready;
  assert.equal(catalogCalls, 0);
  assert.equal(kit.evidence().loaded, false);
  assert.equal(kit.evidence().warning, 'offline without service worker');
  assert.equal(onlineListeners.size, 1);

  const entry = {
    key: '-3_0',
    originX: -3072,
    originZ: 0,
    terrain: { size: 1024 },
    buildings: [],
    roads: [],
    group: new THREE.Group(),
  };

  assert.equal(kit.decorate(entry, () => 62.5), null);
  assert.equal(catalogCalls, 0);
  assert.equal(kit.evidence().instances.length, 0);

  offline = false;
  for (const listener of [...onlineListeners]) listener();
  await gltfDone;
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(catalogCalls, 1);
  assert.equal(kit.evidence().loaded, true);
  assert.equal(kit.evidence().warning, null);
  assert.equal(kit.evidence().pointLightCount, 0);
  assert.equal(kit.evidence().instances.length, 1);
  assert.equal(entry.group.children.length, 1);

  kit.dispose();
  assert.equal(removedListeners, 1);
  assert.equal(onlineListeners.size, 0);
});

test('createNonGeoPropKit recovers on next decorate() when back online without online event', async () => {
  let offline = true;
  let catalogCalls = 0;
  let resolveGltfDone;
  const gltfDone = new Promise(resolve => { resolveGltfDone = resolve; });

  const kit = createNonGeoPropKit({
    start: { x: -2864, z: 124 },
    chunkSize: 1024,
    shouldDeferLoad: () => offline,
    loadCatalog: async () => {
      catalogCalls++;
      return {
        schemaVersion: 1,
        version: 'nongeo-props-wp12',
        assetClass: 'non-geographic-decorative-prop',
        osmBound: false,
        models: [{
          id: 'nongeo_bollard_lantern',
          url: './assets/models/nongeo-props/nongeo_bollard_lantern.glb',
          license: 'CC0/original procedural geometry',
          unitsPerMetre: 1,
          osmBound: false,
          pointLights: 0,
          bytes: 51856,
        }],
      };
    },
    loadGltf: async () => {
      const result = { scene: makeSampleScene({ withSourceEmissive: true }), animations: [] };
      resolveGltfDone();
      return result;
    },
  });

  await kit.ready;
  assert.equal(catalogCalls, 0);
  assert.equal(kit.evidence().loaded, false);

  const entry = {
    key: '-3_0',
    originX: -3072,
    originZ: 0,
    terrain: { size: 1024 },
    buildings: [],
    roads: [],
    group: new THREE.Group(),
  };

  assert.equal(kit.decorate(entry, () => 62.5), null);
  assert.equal(catalogCalls, 0);

  offline = false;
  assert.equal(kit.decorate(entry, () => 62.5), null);
  await gltfDone;
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(catalogCalls, 1);
  assert.equal(kit.evidence().loaded, true);
  assert.equal(kit.evidence().warning, null);
  assert.equal(kit.evidence().pointLightCount, 0);
  assert.equal(kit.evidence().instances.length, 1);
  assert.equal(entry.group.children.length, 1);

  kit.dispose();
});
