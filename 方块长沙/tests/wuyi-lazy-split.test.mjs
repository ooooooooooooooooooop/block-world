import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import * as THREE from 'three';
import {build} from 'esbuild';
import {createWuyiKit, isWuyiInteriorLoaded, loadWuyiInteriorData} from '../src/wuyi.mjs';
import {createBuildingGeometry} from '../src/building-facade.mjs';
import {resolveWuyiHeight} from '../src/wuyi-heights.mjs';
import {createWalkSurfaceIndex} from '../src/walk-spaces.mjs';
import {createPlanarIndex, furnitureBounds} from '../src/planar-index.mjs';

const wuyiSource = readFileSync(new URL('../src/wuyi.mjs', import.meta.url), 'utf8');
const chunk30 = JSON.parse(readFileSync(new URL('../data/chunks/-3_0.json', import.meta.url), 'utf8'));

function withCanvas(run) {
  const previous = globalThis.document;
  const doc = {
    documentElement: {},
    defaultView: {getComputedStyle: () => ({getPropertyValue: () => '"City Sans", sans-serif'})},
  };
  doc.createElement = () => {
    const canvas = {width: 256, height: 256, ownerDocument: doc};
    const context = new Proxy(
      {canvas, measureText: text => ({width: String(text).length * 20})},
      {get: (o, k) => (k in o ? o[k] : () => {})},
    );
    canvas.getContext = () => context;
    return canvas;
  };
  globalThis.document = doc;
  try {
    return run();
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
}

test('wuyi.mjs removes static imports of 3.1MB interior modules and uses dynamic import()', () => {
  assert.doesNotMatch(
    wuyiSource,
    /^\s*import\s+[^;]*wuyi-circulation-plan\.mjs/m,
    'wuyi-circulation-plan.mjs must not be statically imported',
  );
  assert.doesNotMatch(
    wuyiSource,
    /^\s*import\s+[^;]*wuyi-indoor-retail\.mjs/m,
    'wuyi-indoor-retail.mjs must not be statically imported',
  );
  assert.match(wuyiSource, /import\(['"]\.\/wuyi-circulation-plan\.mjs['"]\)/);
  assert.match(wuyiSource, /import\(['"]\.\/wuyi-indoor-retail\.mjs['"]\)/);
  assert.doesNotMatch(wuyiSource, /\bPointLight\b/);
  assert.doesNotMatch(wuyiSource, /\brequestAnimationFrame\b/);
});

test('cold-start createWuyiKit and non-IFS buildings do not load interior data chunks', () => {
  assert.equal(isWuyiInteriorLoaded(), false);
  withCanvas(() => {
    const kit = createWuyiKit();
    try {
      assert.equal(kit.isInteriorLoaded(), false);
      const building = chunk30.buildings.find(b => String(b.id) === '273260769');
      const entry = {key: '-3_0', originX: -3072, originZ: 0, group: new THREE.Group(), furniture: []};
      const geometry = createBuildingGeometry(building, entry, resolveWuyiHeight(building)).geometry;
      const group = kit.detailBuilding(building, geometry, 62.5, entry, {sampleGround: () => 62.5});
      assert.ok(group instanceof THREE.Group);
      assert.equal(isWuyiInteriorLoaded(), false);
      group.traverse(o => o.geometry?.dispose?.());
    } finally {
      kit.dispose();
    }
  });
});

test('IFS podium returns THREE.Group synchronously and hydrates interior, walk surfaces & collisions asynchronously', async () => {
  assert.equal(isWuyiInteriorLoaded(), false);
  const previous = globalThis.document;
  const doc = {
    documentElement: {},
    defaultView: {getComputedStyle: () => ({getPropertyValue: () => '"City Sans", sans-serif'})},
  };
  doc.createElement = () => {
    const canvas = {width: 256, height: 256, ownerDocument: doc};
    const context = new Proxy(
      {canvas, measureText: text => ({width: String(text).length * 20})},
      {get: (o, k) => (k in o ? o[k] : () => {})},
    );
    canvas.getContext = () => context;
    return canvas;
  };
  globalThis.document = doc;
  const kit = createWuyiKit();
  let group = null;
  const entry = {
    key: '-3_0',
    originX: -3072,
    originZ: 0,
    group: new THREE.Group(),
    buildings: [],
    furniture: [],
    walkBounds: new THREE.Box3(),
  };
  entry.group.position.set(entry.originX, 0, entry.originZ);
  try {
    const podium = chunk30.buildings.find(b => String(b.id) === '527545435');
    const geometry = createBuildingGeometry(podium, entry, resolveWuyiHeight(podium)).geometry;
    group = kit.detailBuilding(podium, geometry, 62.5, entry, {sampleGround: () => 62.5});
    assert.ok(group instanceof THREE.Group, 'detailBuilding must remain synchronous and return THREE.Group');
    assert.equal(typeof group.then, 'undefined');
    assert.equal(group.userData.interiorLoaded, false);
    assert.ok(group.userData.retailInstances?.length > 0);

    entry.group.add(group);
    for (const fp of group.userData.collisionFootprints) {
      entry.buildings.push({id: '527545435', chunkKey: '-3_0', volumeId: null, height: 60, sourceKey: 'way/527545435', ...fp});
    }
    const outlineBounds = ({polygon}) => ({
      minX: Math.min(...polygon.map(p => p[0])),
      maxX: Math.max(...polygon.map(p => p[0])),
      minZ: Math.min(...polygon.map(p => p[1])),
      maxZ: Math.max(...polygon.map(p => p[1])),
    });
    entry.buildingIndex = createPlanarIndex(entry.buildings, outlineBounds);
    entry.walkSurfaceIndex = createWalkSurfaceIndex(entry.group);
    entry.furniture.push(...entry.walkSurfaceIndex.obstacles);
    entry.furnitureIndex = createPlanarIndex(entry.furniture, furnitureBounds);
    const initialBuildingCount = entry.buildings.length;

    const p1 = kit.ensureLoaded();
    const p2 = loadWuyiInteriorData();
    assert.equal(p1, p2, 'concurrent ensureLoaded/loadWuyiInteriorData calls share one cached Promise');
    const loaded = await p1;
    // Allow detailBuilding's chained hydration microtask to finish.
    await new Promise(resolve => setImmediate(resolve));

    assert.equal(isWuyiInteriorLoaded(), true);
    assert.equal(kit.isInteriorLoaded(), true);
    assert.ok(loaded.IFS_CIRCULATION?.floors?.length > 0);
    assert.ok(loaded.IFS_INDOOR_RETAIL?.fronts?.length > 0);
    assert.equal(group.userData.interiorLoaded, true);
    assert.ok(group.userData.publicCirculation?.floors?.length > 0);
    assert.ok(group.userData.publicCirculation?.stairs?.length > 0);
    assert.ok(entry.buildings.length > initialBuildingCount, 'carved podium collision footprints refreshed');
    assert.ok(entry.walkSurfaceIndex.evidence().surfaces > 0, 'walk surface index refreshed with interior floors');

    // Subsequent detailBuilding calls after load are fully synchronous.
    const tower = chunk30.buildings.find(b => String(b.id) === '527545453');
    const towerEntry = {
      key: '-3_0',
      originX: -3072,
      originZ: 0,
      group: new THREE.Group(),
      buildingBases: new Map([['527545435', 62.5]]),
    };
    const towerGeo = createBuildingGeometry(tower, towerEntry, resolveWuyiHeight(tower)).geometry;
    const towerGroup = kit.detailBuilding(tower, towerGeo, 62.5, towerEntry, {sampleGround: () => 62.5});
    assert.ok(towerGroup instanceof THREE.Group);
    assert.equal(towerGroup.userData.interiorLoaded, true);
    assert.equal(towerGroup.userData.publicClearance?.ownerId, '527545435');
    towerGroup.traverse(o => o.geometry?.dispose?.());
  } finally {
    entry.walkSurfaceIndex?.dispose?.();
    group?.traverse?.(o => o.geometry?.dispose?.());
    kit.dispose();
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
});

test('esbuild splitting extracts wuyi-circulation-plan and wuyi-indoor-retail out of wuyi entry chunk', async () => {
  const result = await build({
    absWorkingDir: fileURLToPath(new URL('..', import.meta.url)),
    entryPoints: ['src/wuyi.mjs'],
    outdir: 'out',
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    write: false,
    metafile: true,
    external: ['three', 'node:fs/promises', 'node:path'],
  });
  const outputs = result.metafile.outputs;
  const entryPath = Object.keys(outputs).find(p => outputs[p].entryPoint === 'src/wuyi.mjs');
  assert.ok(entryPath, 'expected entry output for src/wuyi.mjs');
  const entryMeta = outputs[entryPath];
  const dynamicChunks = entryMeta.imports.filter(i => i.kind === 'dynamic-import');
  assert.ok(dynamicChunks.length >= 2, `expected >=2 dynamic-import chunks, got ${dynamicChunks.length}`);
  assert.ok(
    entryMeta.bytes < 600_000,
    `wuyi entry chunk should exclude 3.1MB interior data, got ${entryMeta.bytes} bytes`,
  );
  const splitBytes = dynamicChunks.reduce((sum, edge) => sum + (outputs[edge.path]?.bytes ?? 0), 0);
  assert.ok(splitBytes > 1_000_000, `expected >1MB split into dynamic chunks, got ${splitBytes} bytes`);
});
