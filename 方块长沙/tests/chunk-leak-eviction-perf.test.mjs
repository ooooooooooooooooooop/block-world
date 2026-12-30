import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createCityMaterialLibrary } from '../src/city-materials.mjs';
import { createImmutableRenderPool } from '../src/immutable-render-pool.mjs';
import {
  COVER_LAYERS,
  coverArrayTexture,
  coverMaterial,
  featherGreenSurface,
  naturalGroundMargins,
  readGroundCover,
} from '../src/ground-cover.mjs';
import { createPixelPalette, surfacePixels } from '../src/pixel-surfaces.mjs';
import {
  createChunkedBuildingExteriorResolver,
  partitionBuildingExteriorsByChunk,
} from '../src/building-exteriors.mjs';
import {
  createChunkedHeightEvidenceResolver,
  partitionBuildingHeightEvidenceByChunk,
  resolveBuildingDimensions,
} from '../src/building-dimensions.mjs';
import { createRenderPages, mergePageBatch } from '../src/render-pages.mjs';
import { createResourcePool } from '../src/resource-pool.mjs';
import { createFrameBudgetScheduler } from '../src/frame-budget.mjs';
import { createResourceRegistry } from '../src/frame-metrics.mjs';
import { createChunkPipeline } from '../src/chunk-pipeline.mjs';
import { createBudgetedChunkStreaming } from '../src/chunk-streaming.mjs';
import { createChunkDecodeStepper, decodeChunkPayload } from '../src/chunk-worker.mjs';

const makeCoverRuns = pairs => Buffer.from(pairs.flat()).toString('base64');
const makeCoverPayload = (cells, extra = {}) => ({
  schemaVersion: 1,
  cell: 8,
  size: 2,
  layers: COVER_LAYERS,
  runs: makeCoverRuns(cells),
  ...extra,
});

function virtualFrames(options = {}) {
  let time = 0;
  let raf = 0;
  const scheduler = createFrameBudgetScheduler({ ...options, now: () => time });
  return {
    scheduler,
    add: ms => { time += ms; },
    begin() {
      time = Math.max(time, raf);
      const id = scheduler.beginFrame(raf);
      raf += 1000 / 60;
      return id;
    },
    drain(max = 50) {
      for (let i = 0; scheduler.pendingTasks && i < max; i++) {
        this.begin();
        scheduler.drainBudget();
      }
      assert.equal(scheduler.pendingTasks, 0, 'expected tasks to drain within frame cap');
    },
  };
}

function makeSimpleChunk(key) {
  return {
    key,
    terrain: { resolution: 2, size: 16, heights: [[0, 1], [2, 3]] },
    buildings: [{ id: 1, polygon: [[1, 2], [3, 2], [1, 4]], height: 5 }],
  };
}

test('city-materials drops disposed non-immutable materials and preserves immutable shared pool refcounting', () => {
  const lib = createCityMaterialLibrary();
  const matA = lib.create(0xffffff);
  const matB = lib.create(0x8090a0, { roughness: 0.4, metalness: 0.1 });
  assert.deepEqual(lib.evidence().counts, { diffuse: 1, standard: 1 });

  let matADisposed = 0;
  let matBDisposed = 0;
  matA.addEventListener('dispose', () => matADisposed++);
  matB.addEventListener('dispose', () => matBDisposed++);

  matA.dispose();
  assert.equal(matADisposed, 1);
  assert.deepEqual(lib.evidence().counts, { diffuse: 0, standard: 1 });

  // Disposing library only disposes still-live owned materials (no double-dispose on matA).
  lib.dispose();
  assert.equal(matADisposed, 1);
  assert.equal(matBDisposed, 1);
  assert.deepEqual(lib.evidence().counts, { diffuse: 0, standard: 0 });

  // Shared external pool: immutable refcount must survive lib1.dispose() until lib2.dispose().
  const sharedPool = createImmutableRenderPool();
  const lib1 = createCityMaterialLibrary({ pool: sharedPool });
  const lib2 = createCityMaterialLibrary({ pool: sharedPool });
  const shared1 = lib1.create(0xccddee, { immutable: true, roughness: 0.5, metalness: 0.0 });
  const shared1Again = lib1.create(0xccddee, { immutable: true, roughness: 0.5, metalness: 0.0 });
  const shared2 = lib2.create(0xccddee, { immutable: true, roughness: 0.5, metalness: 0.0 });
  assert.equal(shared1, shared1Again);
  assert.equal(shared1, shared2);

  let sharedDisposals = 0;
  shared1.addEventListener('dispose', () => sharedDisposals++);
  lib1.dispose();
  assert.equal(sharedDisposals, 0, 'material still retained by lib2 must not be disposed');
  assert.equal(sharedPool.stats().liveMaterials, 1);
  lib2.dispose();
  assert.equal(sharedDisposals, 1, 'material must be disposed when last owner releases');
  assert.equal(sharedPool.stats().liveMaterials, 0);
  sharedPool.dispose();
});

test('coverMaterial and featherGreenSurface extract scalars and clear shader hooks on dispose', () => {
  const palette = createPixelPalette();
  const array = coverArrayTexture(surfacePixels);
  const lib = createCityMaterialLibrary();
  const cover = readGroundCover(makeCoverPayload([[4, 4]]), 16);
  const entry = { originX: -1024, originZ: 2048, terrain: { size: 16 } };
  const margins = naturalGroundMargins(entry, [{ polygon: [[-1020, 2050], [-1012, 2050], [-1012, 2058]] }], []);
  assert.ok(margins);

  const coverMat = coverMaterial(array, cover, entry, { createMaterial: lib.create, margins });
  const greenMat = featherGreenSurface(new THREE.MeshLambertMaterial({ map: palette.texture('grass') }), entry, margins);

  // Mutating entry after creation must not change compiled uniforms (scalars were extracted up front).
  entry.originX = 999999;
  entry.originZ = -999999;
  entry.terrain.size = 999999;

  const compile = m => {
    const shader = { uniforms: {}, vertexShader: '#include <begin_vertex>', fragmentShader: '#include <map_fragment>' };
    m.onBeforeCompile(shader);
    return shader;
  };
  const coverShader = compile(coverMat);
  const greenShader = compile(greenMat);
  assert.deepEqual(coverShader.uniforms.coverOrigin.value.toArray(), [-1024, 2048]);
  assert.equal(coverShader.uniforms.coverChunk.value, 16);
  assert.equal(coverShader.uniforms.coverMargins.value, margins);
  assert.deepEqual(greenShader.uniforms.greenOrigin.value.toArray(), [-1024, 2048]);
  assert.equal(greenShader.uniforms.greenChunk.value, 16);
  assert.equal(greenShader.uniforms.greenMargins.value, margins);

  let marginsDisposed = 0;
  let indexDisposed = 0;
  margins.addEventListener('dispose', () => marginsDisposed++);
  coverShader.uniforms.coverIndex.value.addEventListener('dispose', () => indexDisposed++);

  greenMat.dispose();
  assert.equal(greenMat.onBeforeCompile, THREE.Material.prototype.onBeforeCompile);
  assert.equal(marginsDisposed, 0, 'featherGreenSurface must not dispose margins owned by coverMaterial');

  coverMat.dispose();
  assert.equal(coverMat.onBeforeCompile, THREE.Material.prototype.onBeforeCompile);
  assert.equal(marginsDisposed, 1);
  assert.equal(indexDisposed, 1);
  assert.equal(lib.evidence().counts.diffuse, 0);

  lib.dispose();
  array.dispose();
  palette.dispose();
});

test('chunked building exteriors and height evidence resolvers evict chunks safely including shared keys and inflight races', async () => {
  const ring = (x, z) => [[x, z], [x + 10, z], [x + 10, z + 10], [x, z + 10], [x, z]];
  const makeSrc = (id, x, h) => ({
    id,
    height: h,
    heightSource: 'default-estimate',
    heightProvenance: { method: 'default-estimate' },
    assetSource: { key: `way/${id}`, tags: { building: 'yes' } },
    baseDatum: { x, z: 0, elevation: 10 },
    polygon: ring(x, 0),
  });
  const a = makeSrc('101', 0, 20);
  const shared = makeSrc('102', 10, 15);
  const b = makeSrc('103', 20, 25);
  const sha = 'a'.repeat(64);
  const syntheticExteriors = {
    schemaVersion: 1,
    units: 'metres',
    method: 'exposed-source-surfaces',
    coordinateStepMeters: 0.01,
    sourceSha256: sha,
    records: [
      { source: a, neighbours: [{ peer: 1, walls: [], caps: [] }] },
      { source: shared, neighbours: [{ peer: 0, walls: [], caps: [] }, { peer: 2, walls: [], caps: [] }] },
      { source: b, neighbours: [{ peer: 1, walls: [], caps: [] }] },
    ],
  };
  const syntheticHeight = {
    schemaVersion: 1,
    units: 'metres',
    method: 'external-height-estimate',
    provider: 'TestAtlas',
    license: 'CC-BY-4.0',
    sourceSha256: sha,
    independentMeasurement: false,
    reviewRequired: true,
    policy: { minFootprintIoU: 0.95, minHeightMeters: 2.5, maxRelativeStdDev: 0.35 },
    entries: {
      'way/101': { heightMeters: 22, varianceMeters2: 1, footprintIoU: 1, recordId: 'osm101CHN', sourceFootprintSha256: 'b'.repeat(64) },
      'way/102': { heightMeters: 18, varianceMeters2: 1, footprintIoU: 1, recordId: 'osm102CHN', sourceFootprintSha256: 'b'.repeat(64) },
      'way/103': { heightMeters: 28, varianceMeters2: 1, footprintIoU: 1, recordId: 'osm103CHN', sourceFootprintSha256: 'b'.repeat(64) },
    },
  };

  // way/102 straddles both 0_0 and 1_0.
  const chunkMap = {
    '0_0': new Set(['way/101', 'way/102']),
    '1_0': new Set(['way/102', 'way/103']),
  };
  const extPart = partitionBuildingExteriorsByChunk(syntheticExteriors, chunkMap);
  const hePart = partitionBuildingHeightEvidenceByChunk(syntheticHeight, chunkMap);

  let releaseInflightExt;
  let releaseInflightHe;
  let extLoads = 0;
  let heLoads = 0;
  const extRes = createChunkedBuildingExteriorResolver({
    index: extPart.index,
    resolveDimensions: resolveBuildingDimensions,
    resolveBase: s => s.baseDatum.elevation,
    loadChunkExteriors: async k => {
      extLoads++;
      if (k === '1_0' && extLoads === 2) await new Promise(r => { releaseInflightExt = r; });
      return JSON.parse(JSON.stringify(extPart.chunks[k]));
    },
  });
  const heRes = createChunkedHeightEvidenceResolver({
    index: hePart.index,
    loadChunkHeightEvidence: async k => {
      heLoads++;
      if (k === '1_0' && heLoads === 2) await new Promise(r => { releaseInflightHe = r; });
      return JSON.parse(JSON.stringify(hePart.chunks[k]));
    },
  });

  await extRes.ensureChunk('0_0');
  await heRes.ensureChunk('0_0');
  assert.equal(extRes.isChunkLoaded('0_0'), true);
  assert.equal(heRes.isChunkLoaded('0_0'), true);
  assert.ok(extRes.forBuilding(a));
  assert.equal(heRes.getEntry('way/101')?.heightMeters, 22);

  // Evicting while another chunk is in-flight prevents late resolution from sticking.
  const pendingExt = extRes.ensureChunk('1_0');
  const pendingHe = heRes.ensureChunk('1_0');
  assert.equal(extRes.evictChunk('1_0'), false);
  assert.equal(heRes.evictChunk('1_0'), false);
  releaseInflightExt();
  releaseInflightHe();
  assert.equal(await pendingExt, false);
  assert.equal(await pendingHe, false);
  assert.equal(extRes.isChunkLoaded('1_0'), false);
  assert.equal(heRes.isChunkLoaded('1_0'), false);

  // Load 1_0 cleanly alongside 0_0.
  assert.equal(await extRes.ensureChunk('1_0'), true);
  assert.equal(await heRes.ensureChunk('1_0'), true);
  assert.ok(extRes.forBuilding(shared));
  assert.equal(heRes.getEntry('way/102')?.heightMeters, 18);

  // Evict 0_0: way/101 disappears, while shared way/102 stays alive via 1_0!
  assert.equal(extRes.evictChunk('0_0'), true);
  assert.equal(extRes.evictChunk('0_0'), false, 'idempotent eviction');
  assert.equal(heRes.evictChunk('0_0'), true);
  assert.equal(heRes.evictChunk('0_0'), false, 'idempotent eviction');
  assert.equal(extRes.isChunkLoaded('0_0'), false);
  assert.equal(heRes.isChunkLoaded('0_0'), false);
  assert.equal(extRes.forBuilding(a), null);
  assert.equal(heRes.getEntry('way/101'), null);
  assert.ok(extRes.forBuilding(shared), 'shared building remains resolvable while 1_0 is resident');
  assert.equal(heRes.getEntry('way/102')?.heightMeters, 18);

  // Evict 1_0: shared way/102 and way/103 are freed.
  assert.equal(extRes.evictChunk('1_0'), true);
  assert.equal(heRes.evictChunk('1_0'), true);
  assert.equal(extRes.forBuilding(shared), null);
  assert.equal(heRes.getEntry('way/102'), null);
  assert.equal(heRes.getEntry('way/103'), null);

  // Reloading 0_0 after eviction restores full resolution.
  assert.equal(await extRes.ensureChunk('0_0'), true);
  assert.equal(await heRes.ensureChunk('0_0'), true);
  assert.ok(extRes.forBuilding(a));
  assert.equal(heRes.getEntry('way/101')?.heightMeters, 22);
});

test('render-pages drains 120 empty pages in 1 frame without consuming maxPagesPerFrame on desktop and mobile', () => {
  const mat = new THREE.MeshLambertMaterial({ color: 0xcccccc });
  const geomA = new THREE.BoxGeometry(2, 2, 2);
  const geomB = new THREE.BoxGeometry(3, 1, 2);
  try {
    for (const maxPagesPerFrame of [2, 1]) {
      const frames = virtualFrames();
      let swapCount = 0;
      const rp = createRenderPages({
        enabled: true,
        scheduler: frames.scheduler,
        maxPagesPerFrame,
        onSwap: () => { swapCount++; },
      });

      // Populate 120 distinct 64m render pages for an evicted chunk.
      const evictedItems = [];
      for (let i = 0; i < 120; i++) {
        evictedItems.push({
          domain: 'static-shell',
          x: (i % 12) * 80,
          y: 0,
          z: Math.floor(i / 12) * 80,
          geometry: i % 2 ? geomA : geomB,
          material: mat,
          materialSignature: mat.uuid,
        });
      }
      rp.upsertOwner('evicted-chunk', evictedItems);
      rp.commitDirtyPages();
      assert.equal(rp.getStats().pageCount, 120);

      // Evict the 120-page owner AND add a brand-new 1-page owner on the same frame.
      let afterLastCalled = 0;
      swapCount = 0;
      rp.removeOwner('evicted-chunk');
      rp.afterLastPage('evicted-chunk', () => { afterLastCalled++; });
      rp.upsertOwner('incoming-chunk', [{
        domain: 'static-shell',
        x: 5000,
        y: 0,
        z: 5000,
        geometry: geomA,
        material: mat,
        materialSignature: mat.uuid,
      }]);
      assert.equal(afterLastCalled, 0, 'retirement waits for scheduled drain');

      // Single frame must tear down all 120 empty pages AND still have budget to commit the incoming page!
      frames.begin();
      frames.scheduler.drainBudget();
      assert.equal(afterLastCalled, 1, `all 120 empty pages must release in 1 frame (maxPagesPerFrame=${maxPagesPerFrame})`);
      assert.equal(rp.getStats().pageCount, 1, 'incoming chunk page committed on the same frame');
      assert.equal(rp.getStats().dirtyPages, 0);
      assert.ok(swapCount <= 2, `coalesced onSwap expected <= 2 calls, got ${swapCount}`);
      rp.dispose();
    }
  } finally {
    geomA.dispose();
    geomB.dispose();
    mat.dispose();
  }
});

test('mergePageBatch matches Three.js clone+applyMatrix4+mergeGeometries across affine, non-uniform, mirrored, tangent and Uint32 cases', () => {
  const compareMerged = (items, pageX, pageZ, label) => {
    const copies = items.map(it => {
      const c = it.geometry.clone();
      const pm = it.transform.clone().setPosition(
        it.transform.elements[12] - pageX,
        it.transform.elements[13],
        it.transform.elements[14] - pageZ,
      );
      c.applyMatrix4(pm);
      return c;
    });
    const expected = mergeGeometries(copies);
    copies.forEach(c => c.dispose());

    const gen = mergePageBatch(items, pageX, pageZ);
    let step;
    while (!(step = gen.next()).done) {}
    const actual = step.value;

    try {
      assert.ok(actual, `${label}: expected non-null geometry`);
      assert.equal(Boolean(actual.index), Boolean(expected.index), `${label}: index presence`);
      if (expected.index) {
        assert.equal(actual.index.array.constructor, expected.index.array.constructor, `${label}: index typed array type`);
        assert.deepEqual(Array.from(actual.index.array), Array.from(expected.index.array), `${label}: index values`);
      }
      assert.deepEqual(Object.keys(actual.attributes).sort(), Object.keys(expected.attributes).sort(), `${label}: attribute keys`);
      for (const name of Object.keys(expected.attributes)) {
        const expAttr = expected.attributes[name];
        const actAttr = actual.attributes[name];
        assert.equal(actAttr.itemSize, expAttr.itemSize, `${label}.${name}: itemSize`);
        assert.equal(actAttr.normalized, expAttr.normalized, `${label}.${name}: normalized`);
        assert.equal(actAttr.array.constructor, expAttr.array.constructor, `${label}.${name}: constructor`);
        assert.equal(actAttr.array.length, expAttr.array.length, `${label}.${name}: length`);
        for (let i = 0; i < expAttr.array.length; i++) {
          assert.ok(
            Math.abs(actAttr.array[i] - expAttr.array[i]) <= 1e-5,
            `${label}.${name}[${i}]: actual=${actAttr.array[i]} expected=${expAttr.array[i]}`,
          );
        }
      }
    } finally {
      expected.dispose();
      actual?.dispose();
    }
  };

  // Case 1: Indexed geometries with translation-only, rotation, non-uniform scale, mirrored (det < 0), tangent(4), and color(Uint8 normalized).
  const makeRichGeom = (w, h, d, nonUnitNormal = false) => {
    const g = new THREE.BoxGeometry(w, h, d);
    const vCount = g.attributes.position.count;
    if (nonUnitNormal) {
      const nArr = g.attributes.normal.array;
      for (let i = 0; i < nArr.length; i++) nArr[i] *= 3.0;
    }
    const tangents = new Float32Array(vCount * 4);
    const colors = new Uint8Array(vCount * 3);
    for (let i = 0; i < vCount; i++) {
      tangents[i * 4] = 1;
      tangents[i * 4 + 1] = 0.25;
      tangents[i * 4 + 2] = -0.5;
      tangents[i * 4 + 3] = i % 2 === 0 ? 1 : -1;
      colors[i * 3] = (i * 17) & 255;
      colors[i * 3 + 1] = (i * 31) & 255;
      colors[i * 3 + 2] = (i * 53) & 255;
    }
    g.setAttribute('tangent', new THREE.BufferAttribute(tangents, 4));
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3, true));
    return g;
  };

  const g1 = makeRichGeom(2, 3, 4, true);
  const g2 = makeRichGeom(1, 5, 2);
  const g3 = makeRichGeom(4, 2, 1);
  const g4 = makeRichGeom(3, 3, 3);
  const richItems = [
    { geometry: g1, transform: new THREE.Matrix4().makeTranslation(130, 5, -60) },
    {
      geometry: g2,
      transform: new THREE.Matrix4().compose(
        new THREE.Vector3(140, 2, -55),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, 1.1, -0.4)),
        new THREE.Vector3(1, 3.5, 0.5),
      ),
    },
    {
      geometry: g3,
      transform: new THREE.Matrix4().compose(
        new THREE.Vector3(125, -4, -70),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.5, 0.7, 0.2)),
        new THREE.Vector3(-2, 1.5, 0.75), // negative determinant mirrored scale!
      ),
    },
    {
      geometry: g4,
      transform: new THREE.Matrix4().set(
        1, 0.2, 0, 128,
        0, 1.5, 0.1, 3,
        0.1, 0, 0.8, -64,
        0.001, 0, 0, 1.05, // projective row
      ),
    },
  ];
  compareMerged(richItems, 128, -64, 'rich-indexed-transforms');
  [g1, g2, g3, g4].forEach(g => g.dispose());

  // Case 2: Non-indexed geometries.
  const ni1 = new THREE.BoxGeometry(2, 2, 2).toNonIndexed();
  const ni2 = new THREE.BoxGeometry(3, 1, 4).toNonIndexed();
  compareMerged([
    { geometry: ni1, transform: new THREE.Matrix4().makeTranslation(10, 0, 20) },
    { geometry: ni2, transform: new THREE.Matrix4().makeRotationY(0.8).setPosition(15, 3, 25) },
  ], 0, 0, 'non-indexed');
  ni1.dispose();
  ni2.dispose();

  // Case 3: >65535 vertices upgrades index buffer to Uint32Array cleanly.
  const bigGeom = new THREE.PlaneGeometry(10, 10, 200, 200); // 40,401 vertices each -> 80,802 merged!
  const bigItems = [
    { geometry: bigGeom, transform: new THREE.Matrix4().makeTranslation(0, 0, 0) },
    { geometry: bigGeom, transform: new THREE.Matrix4().makeTranslation(20, 0, 0) },
  ];
  const bigGen = mergePageBatch(bigItems, 0, 0);
  let bigRes;
  while (!(bigRes = bigGen.next()).done) {}
  assert.ok(bigRes.value.index.array instanceof Uint32Array, 'expected Uint32Array when merged vertices > 65535');
  assert.equal(bigRes.value.attributes.position.count, 80802);
  bigRes.value.dispose();
  bigGeom.dispose();

  // Case 4: Incompatible attributes return null cleanly.
  const compatA = new THREE.BoxGeometry(1, 1, 1);
  const compatB = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
  const badGen = mergePageBatch([
    { geometry: compatA, transform: new THREE.Matrix4() },
    { geometry: compatB, transform: new THREE.Matrix4() },
  ], 0, 0);
  let badRes;
  while (!(badRes = badGen.next()).done) {}
  assert.equal(badRes.value, null);
  compatA.dispose();
  compatB.dispose();
});

test('resource-pool isolates keys across kinds without JSON.stringify and drains LRU evictions accurately', () => {
  const reg = createResourceRegistry();
  const pool = createResourcePool({ maxPoolBytes: 100, resourceRegistry: reg });
  const disposed = [];
  const geo = pool.acquire('geometry', 'same-sig', () => ({ tag: 'g', dispose: () => disposed.push('g') }), { owner: 'c1', bytes: 60 });
  const tex = pool.acquire('texture', 'same-sig', () => ({ tag: 't', dispose: () => disposed.push('t') }), { owner: 'c1', bytes: 60 });
  assert.notEqual(geo, tex);
  assert.equal(pool.release('geometry', 'same-sig', { owner: 'c1' }), true);
  assert.equal(pool.release('texture', 'same-sig', { owner: 'c1' }), true);
  assert.deepEqual(pool.getStats(), { coldBytes: 60, pendingBytes: 60, coldCount: 1, pendingCount: 1 });
  assert.equal(pool.drainEvictions(2), 2);
  assert.deepEqual(disposed, ['g', 't']);
  assert.equal(reg.auditLeaks().ok, true);
});

test('cancelStale reuses warm Worker without kill/respawn thrash and discards stale replies by requestGen', async () => {
  let spawned = 0;
  let terminated = 0;
  const pendingReplies = [];
  class WarmWorker {
    constructor() { spawned++; this.terminated = false; }
    postMessage(msg) {
      pendingReplies.push(() => {
        if (this.terminated) return;
        this.onmessage?.({ data: decodeChunkPayload(msg.payload, msg) });
      });
    }
    terminate() {
      if (!this.terminated) {
        this.terminated = true;
        terminated++;
      }
    }
  }

  const registry = createResourceRegistry();
  const frames = virtualFrames();
  const keepSet = new Set();
  const sources = {};
  for (let i = 0; i < 12; i++) sources[`${i}_0`] = makeSimpleChunk(`${i}_0`);
  const published = [];

  const stream = createBudgetedChunkStreaming({
    scheduler: frames.scheduler,
    resourceRegistry: registry,
    useWorker: true,
    createWorker: () => new WarmWorker(),
    sources,
    keep: k => keepSet.has(k),
    priority: k => keepSet.has(k) ? 'near' : 'prefetch',
    fetchChunk: async src => src,
    maxBackgroundChunks: 2,
    onPublish: k => { published.push(k); return { key: k }; },
    onDetach: () => {},
    onRollback: () => {},
  });

  // 10 rapid stale cancels while worker decode is in flight -> 0 worker kills!
  for (let i = 0; i < 10; i++) {
    keepSet.clear();
    keepSet.add(`${i}_0`);
    stream.request(`${i}_0`, false, { keepAliveMs: 0 });
    frames.begin();
    frames.scheduler.drainBudget();
    await new Promise(r => setImmediate(r));
    frames.begin();
    frames.scheduler.drainBudget();
    keepSet.delete(`${i}_0`);
    stream.cancelStale({ ignoreLookahead: true });
    while (pendingReplies.length) pendingReplies.shift()();
    await new Promise(r => setImmediate(r));
  }

  assert.equal(spawned, 1, 'warm worker must be reused across stale cancels');
  assert.equal(terminated, 0, 'cancelStale must not terminate the worker');
  assert.deepEqual(published, [], 'stale replies must never publish ghost chunks');

  // Now keep chunk 11_0 -> decodes cleanly on the same warm worker!
  keepSet.add('11_0');
  const finalReq = stream.request('11_0', true);
  frames.begin();
  frames.scheduler.drainBudget();
  await new Promise(r => setImmediate(r));
  frames.begin();
  frames.scheduler.drainBudget();
  while (pendingReplies.length) pendingReplies.shift()();
  frames.drain();
  const res = await finalReq;
  assert.equal(res?.key, '11_0');
  assert.equal(spawned, 1);
  assert.equal(terminated, 0);
  stream.dispose();
  assert.equal(terminated, 1);
});

test('chunk-pipeline allows bounded Worker respawn on transient error and disables Worker permanently after maxWorkerRetries', async () => {
  // Part 1: 1 transient crash -> failed chunk retries locally, subsequent chunks respawn fresh worker!
  {
    const frames = virtualFrames();
    let spawned = 0;
    let failCount = 1;
    const pipe = createChunkPipeline({
      scheduler: frames.scheduler,
      useWorker: true,
      maxWorkerRetries: 3,
      createWorker: () => {
        spawned++;
        const w = {
          onmessage: null, onerror: null, onmessageerror: null,
          postMessage(msg) {
            if (failCount > 0) {
              failCount--;
              queueMicrotask(() => w.onerror?.(new Error('transient worker crash')));
              return;
            }
            const res = decodeChunkPayload(msg.payload, msg);
            queueMicrotask(() => w.onmessage?.({ data: res }));
          },
          terminate() {},
        };
        return w;
      },
      onPublish: key => key,
    });

    const p1 = pipe.requestChunk('0_0', makeSimpleChunk('0_0'));
    const p2 = pipe.requestChunk('1_0', makeSimpleChunk('1_0'));
    const p3 = pipe.requestChunk('2_0', makeSimpleChunk('2_0'));
    for (let i = 0; i < 60 && frames.scheduler.pendingTasks > 0; i++) {
      frames.begin();
      frames.scheduler.drainBudget();
      await new Promise(r => setImmediate(r));
    }
    assert.deepEqual(await Promise.all([p1, p2, p3]), ['0_0', '1_0', '2_0']);
    assert.equal(spawned, 2, 'must respawn once after transient failure');
    assert.equal(pipe.workerFallbacks, 1);
    assert.equal(pipe.degradedMainThreadDecodes, 1, 'only the failed chunk falls back locally');
    await pipe.dispose();
  }

  // Part 2: 3 consecutive crashes (maxWorkerRetries=3) -> stops spawning broken workers permanently!
  {
    const frames = virtualFrames();
    let spawned = 0;
    const pipe = createChunkPipeline({
      scheduler: frames.scheduler,
      useWorker: true,
      maxWorkerRetries: 3,
      createWorker: () => {
        spawned++;
        const w = {
          onmessage: null, onerror: null, onmessageerror: null,
          postMessage() { queueMicrotask(() => w.onerror?.(new Error('permanent crash'))); },
          terminate() {},
        };
        return w;
      },
      onPublish: key => key,
    });

    const keys = ['0_0', '1_0', '2_0', '3_0', '4_0'];
    const reqs = [];
    for (const k of keys) {
      reqs.push(pipe.requestChunk(k, makeSimpleChunk(k)));
      for (let i = 0; i < 30 && frames.scheduler.pendingTasks > 0; i++) {
        frames.begin();
        frames.scheduler.drainBudget();
        await new Promise(r => setImmediate(r));
      }
    }
    assert.deepEqual(await Promise.all(reqs), keys);
    assert.equal(spawned, 3, 'must cap worker respawns at maxWorkerRetries');
    assert.equal(pipe.workerFallbacks, 3);
    assert.equal(pipe.degradedMainThreadDecodes, 5);
    await pipe.dispose();
  }
});

test('chunk-pipeline resetWorld guards concurrent re-entrancy and invokes onReset to flush empty render pages', async () => {
  const frames = virtualFrames();
  const reg = createResourceRegistry();
  const rp = createRenderPages({ enabled: true, scheduler: frames.scheduler, maxPagesPerFrame: 1 });
  const mat = new THREE.MeshLambertMaterial({ color: 0x999999 });
  const geom = new THREE.BoxGeometry(2, 2, 2);

  let pipeRef;
  let reentrantPromise = null;
  let reentrantSettledBeforeRelease = false;
  let releasedPages = false;
  const pipe = createChunkPipeline({
    scheduler: frames.scheduler,
    resourceRegistry: reg,
    useWorker: false,
    stageSteps: [({ key, staged, trackResource }) => {
      staged.owner = { key };
      const items = Array.from({ length: 10 }, (_, i) => ({
        domain: 'static-shell',
        x: i * 80,
        y: 0,
        z: 0,
        geometry: geom,
        material: mat,
        materialSignature: mat.uuid,
      }));
      rp.upsertOwner(staged.owner, items);
      rp.commitDirtyPages();
      trackResource({ kind: 'geometry', id: Symbol(key), bytes: 64, release: () => {} });
    }],
    onPublish: (_key, staged) => staged.owner,
    onDetach: (_key, owner) => {
      let done = false;
      rp.removeOwner(owner);
      rp.afterLastPage(owner, () => {
        done = true;
        releasedPages = true;
      });
      if (!reentrantPromise) {
        reentrantPromise = pipeRef.resetWorld();
        reentrantPromise.then(() => {
          if (!done) reentrantSettledBeforeRelease = true;
        });
      }
      return () => done;
    },
    onReset: () => rp.flushEmptyPages(),
  });
  pipeRef = pipe;

  const req = pipe.requestChunk('0_0', makeSimpleChunk('0_0'));
  frames.drain();
  await req;
  assert.equal(rp.getStats().pageCount, 10);

  const resetPromise = pipe.resetWorld();
  assert.equal(rp.getStats().pageCount, 0, 'onReset flushed all empty render pages synchronously');
  assert.equal(releasedPages, true);
  assert.equal(reentrantPromise, resetPromise, 're-entrant resetWorld must return the active teardown promise');

  frames.drain();
  await Promise.all([resetPromise, reentrantPromise]);
  assert.equal(reentrantSettledBeforeRelease, false);
  assert.equal(reg.auditLeaks().ok, true);

  rp.dispose();
  geom.dispose();
  mat.dispose();
  await pipe.dispose();
});

test('chunk-worker measureObjectBytes matches exact UTF-8 byte length across Unicode, escapes, surrogate boundaries and dense chunk JSON', () => {
  const identity = { key: '0_0', worldGen: 0, requestGen: 1 };
  const base = makeSimpleChunk('0_0');

  // Construct payload with multi-byte CJK, 4-byte emoji surrogate pairs straddling slice boundary (256 chars),
  // sparse array holes, undefined, NaN, escaped control chars, and nested objects.
  const paddedAscii = 'a'.repeat(250);
  const tricky = {
    ...base,
    asciiPad: paddedAscii,
    boundaryEmoji: '🚲🚲🚲长沙湘江橘子洲',
    controls: '"\u0000\u001f\\\n\t',
    arr: [undefined, , NaN, Infinity, -0, true, false, null, '🚲'],
    omitted: undefined,
  };
  const expectedTrickyBytes = Buffer.byteLength(JSON.stringify(tricky), 'utf8');
  for (const batchSize of [1, 2, 256]) {
    const stepper = createChunkDecodeStepper(tricky, identity, { batchSize });
    let res;
    while (!(res = stepper.step())) {}
    assert.equal(res.ok, true);
    assert.equal(res.byteLength, expectedTrickyBytes, `byteLength mismatch at batchSize=${batchSize}`);
  }

  // Custom toJSON support.
  const custom = { ...base, toJSON: () => ({ msg: '长沙🚲' }) };
  assert.equal(
    decodeChunkPayload(custom, identity).byteLength,
    Buffer.byteLength(JSON.stringify(custom), 'utf8'),
  );

  // Real dense production chunk (-3_1.json).
  const denseRaw = readFileSync(new URL('../data/chunks/-3_1.json', import.meta.url));
  const denseObj = JSON.parse(denseRaw.toString('utf8'));
  const expectedDense = Buffer.byteLength(JSON.stringify(denseObj), 'utf8');
  const decodedDense = decodeChunkPayload(denseObj, { key: '-3_1', worldGen: 0, requestGen: 2 });
  assert.equal(decodedDense.ok, true);
  assert.equal(decodedDense.byteLength, expectedDense);
});
