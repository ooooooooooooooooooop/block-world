import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  compactDetachedCameraOccluders,
  nearCameraOccluders,
  snapshotCameraOccluders,
} from '../src/camera-rig.mjs';
import { createCityWater } from '../src/city-water.mjs';
import { makeBlockPerson } from '../src/character.mjs';
import { createHospitalFacilityKit } from '../src/hospital-facilities.mjs';
import { HOSPITAL_PRECINCTS } from '../src/hospital-precincts.mjs';
import { createPeopleBatch } from '../src/people-batch.mjs';
import { createPixelPalette } from '../src/pixel-surfaces.mjs';
import { createPlanarReflection } from '../src/planar-reflection.mjs';
import { createSourceModelKit } from '../src/source-model-sites.mjs';
import { createWorldAmbientTransitBridge } from '../src/world-ambient-transit-bridge.mjs';
import { createWorld } from '../src/world.mjs';
import { rendererFactory } from './helpers/city-route-world.mjs';

function linearNearOccluders(records, point, radius) {
  const found = [];
  const r2 = radius * radius;
  const px = point.x, py = point.y, pz = point.z;
  for (let i = 0; i < records.length; i++) {
    const rec = records[i], b = rec.block, o = rec.offset;
    const dx = px < b[o] ? b[o] - px : (px > b[o + 3] ? px - b[o + 3] : 0);
    if (dx * dx > r2) continue;
    const dz = pz < b[o + 2] ? b[o + 2] - pz : (pz > b[o + 5] ? pz - b[o + 5] : 0);
    const d2 = dx * dx + dz * dz;
    if (d2 > r2) continue;
    const dy = py < b[o + 1] ? b[o + 1] - py : (py > b[o + 4] ? py - b[o + 4] : 0);
    if (d2 + dy * dy > r2) continue;
    found.push(rec.mesh.id);
  }
  found.sort((a, b) => a - b);
  return found;
}

test('camera-rig CSR grid matches linear scan bit-for-bit across dense chunks, boundaries, compaction, and bad inputs', () => {
  const root = new THREE.Group();
  root.position.set(-2560, 0, 512);
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mat = new THREE.MeshBasicMaterial();

  // 1,600 meshes across a 512m chunk including negative offsets, multi-storey Y,
  // large multi-cell spans, and exact 16m cell boundary placements.
  for (let i = 0; i < 1600; i++) {
    const mesh = new THREE.Mesh(geo, mat);
    const sx = i % 40 === 0 ? 36 : 1 + (i % 5);
    const sy = 2 + (i % 7);
    const sz = i % 53 === 0 ? 28 : 1 + (i % 4);
    mesh.scale.set(sx, sy, sz);
    const x = i < 20 ? (i * 16) : (((i * 73.13) % 512) - 128);
    const z = i < 20 ? (i * 16) : (((i * 197.47) % 512) - 128);
    const y = (i % 4) * 5;
    mesh.position.set(x, y, z);
    root.add(mesh);
  }
  root.updateMatrixWorld(true);

  const records = snapshotCameraOccluders(root);
  assert.equal(records.length, 1600);
  // WeakMap index must not pollute array keys or serialization.
  assert.equal(Object.keys(records).length, 1600);

  const queries = [
    [{ x: 0, y: 2, z: 0 }, 0],
    [{ x: 16, y: 2, z: 16 }, 0.5],
    [{ x: 64, y: 3, z: 64 }, 6.8],
    [{ x: 128, y: 5, z: 96 }, 16],
    [{ x: 200, y: 2, z: 150 }, 34],
    [{ x: -120, y: 1, z: -120 }, 12],
    [{ x: 380, y: 12, z: 380 }, 85],
    [{ x: 150, y: 2, z: 150 }, 450],
    [{ x: 5000, y: 2, z: 5000 }, 10],
  ];
  for (let i = 0; i < 40; i++) {
    queries.push([
      { x: -128 + ((i * 41.7) % 512), y: (i % 5) * 3, z: -128 + ((i * 89.3) % 512) },
      (i % 2 === 0) ? 6.8 : 24.5,
    ]);
  }

  for (const [pt, radius] of queries) {
    const expected = linearNearOccluders(records, pt, radius);
    const actualMeshes = nearCameraOccluders(records, root.matrixWorld, pt, radius);
    const actual = actualMeshes.map(m => m.id).sort((a, b) => a - b);
    assert.deepEqual(actual, expected, `mismatch at ${JSON.stringify(pt)} r=${radius}`);
    // Verify no duplicate meshes returned when spanning multiple cells.
    assert.equal(new Set(actual).size, actual.length);
  }

  // Verify parity after compactDetachedCameraOccluders replaces meshes in-place.
  for (const rec of records) rec.mesh.removeFromParent();
  compactDetachedCameraOccluders(records);
  for (const [pt, radius] of queries.slice(0, 8)) {
    const expected = linearNearOccluders(records, pt, radius);
    const actual = nearCameraOccluders(records, root.matrixWorld, pt, radius).map(m => m.id).sort((a, b) => a - b);
    assert.deepEqual(actual, expected, `post-compact mismatch at ${JSON.stringify(pt)} r=${radius}`);
  }

  // Bad condition 1: non-finite bounds safely fall back to linear scan.
  const badBlock = new Float64Array(150 * 22);
  const ident = new THREE.Matrix4();
  const badRecords = [];
  for (let i = 0; i < 150; i++) {
    const o = i * 22;
    badBlock[o] = i === 10 ? NaN : i * 2;
    badBlock[o + 1] = 0;
    badBlock[o + 2] = i * 2;
    badBlock[o + 3] = i * 2 + 1;
    badBlock[o + 4] = 2;
    badBlock[o + 5] = i * 2 + 1;
    ident.toArray(badBlock, o + 6);
    badRecords.push({ block: badBlock, offset: o, mesh: { id: i, matrixWorld: new THREE.Matrix4() } });
  }
  const badActual = nearCameraOccluders(badRecords, ident, { x: 4, y: 1, z: 4 }, 6).map(m => m.id).sort((a, b) => a - b);
  assert.deepEqual(badActual, linearNearOccluders(badRecords, { x: 4, y: 1, z: 4 }, 6));

  // Bad condition 2: huge 100km span dynamically scales cell size without OOM.
  const wideBlock = new Float64Array(150 * 22);
  const wideRecords = [];
  for (let i = 0; i < 150; i++) {
    const o = i * 22;
    const x = i === 149 ? 100000 : i * 10;
    wideBlock[o] = x; wideBlock[o + 1] = 0; wideBlock[o + 2] = x;
    wideBlock[o + 3] = x + 2; wideBlock[o + 4] = 4; wideBlock[o + 5] = x + 2;
    ident.toArray(wideBlock, o + 6);
    wideRecords.push({ block: wideBlock, offset: o, mesh: { id: i, matrixWorld: new THREE.Matrix4() } });
  }
  const wideActual = nearCameraOccluders(wideRecords, ident, { x: 50, y: 1, z: 50 }, 15).map(m => m.id).sort((a, b) => a - b);
  assert.deepEqual(wideActual, linearNearOccluders(wideRecords, { x: 50, y: 1, z: 50 }, 15));

  // Bad condition 3: adversarial giant overlapping AABBs hit entry cap and fall back cleanly.
  const giantBlock = new Float64Array(200 * 22);
  const giantRecords = [];
  for (let i = 0; i < 200; i++) {
    const o = i * 22;
    giantBlock[o] = 0; giantBlock[o + 1] = 0; giantBlock[o + 2] = 0;
    giantBlock[o + 3] = 512; giantBlock[o + 4] = 5; giantBlock[o + 5] = 512;
    ident.toArray(giantBlock, o + 6);
    giantRecords.push({ block: giantBlock, offset: o, mesh: { id: i, matrixWorld: new THREE.Matrix4() } });
  }
  const giantActual = nearCameraOccluders(giantRecords, ident, { x: 256, y: 2, z: 256 }, 10);
  assert.equal(giantActual.length, 200);

  // Bad condition 4: Infinity radius falls back cleanly without NaN cell math.
  const infActual = nearCameraOccluders(records, root.matrixWorld, { x: 0, y: 0, z: 0 }, Infinity);
  assert.equal(infActual.length, 1600);

  geo.dispose();
  mat.dispose();
});

test('planar-reflection preserves oblique clip matrix when camera.far > 700 and tracks dynamic scene changes', t => {
  const cityWater = createCityWater({ material: new THREE.MeshLambertMaterial(), quality: 'ultra' });
  const planar = createPlanarReflection({ uniforms: cityWater.uniforms });
  t.after(() => { planar.release(); cityWater.dispose(); });

  // Ultra camera has far = 2200 > 700.
  const camera = new THREE.PerspectiveCamera(65, 16 / 9, 0.1, 2200);
  camera.position.set(0, 6, 8);
  camera.lookAt(0, 0, -12);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();

  const scene = new THREE.Scene();
  const chunkGroup = new THREE.Group();
  chunkGroup.name = 'chunk-0';
  const buildingA = new THREE.Mesh();
  buildingA.userData.building = true;
  const nonReflective = new THREE.Mesh();
  nonReflective.name = 'sidewalk-prop';
  chunkGroup.add(buildingA, nonReflective);
  scene.add(chunkGroup);

  let capturedMirror = null;
  const observed = [];
  const renderer = {
    autoClear: true,
    shadowMap: { autoUpdate: false, needsUpdate: false },
    getRenderTarget: () => null,
    setRenderTarget: () => {},
    render(_, mirror) {
      capturedMirror = mirror;
      const onLayer = [];
      scene.traverse(o => { if (o.isMesh && o.layers.test(mirror.layers)) onLayer.push(o); });
      observed.push(onLayer);
    },
  };
  const res = new THREE.Vector2(800, 600);
  const runPass = (extra = {}) => {
    planar.prepare({ coverage: 0.35, quality: 'ultra', waterY: 2.0, originX: 0, originZ: 0, ...extra });
    planar.pass({ renderer, scene, camera, resolution: res, force: true });
  };

  // Pass 1: verify oblique clip plane is NOT overwritten by far = 700 clamping!
  runPass();
  assert.ok(capturedMirror);
  assert.equal(capturedMirror.far, 700);
  const project = y => new THREE.Vector3(0, y, -10).project(capturedMirror);
  assert.ok(project(2.0).z < -1, `water plane y=2.0 must be clipped (z=${project(2.0).z})`);
  assert.ok(project(2.1).z > -1, `above-water y=2.1 must survive clip (z=${project(2.1).z})`);
  assert.ok(project(10.0).z < 1, `nearby building y=10 must be inside far=700 (z=${project(10.0).z})`);
  assert.deepEqual(observed.at(-1), [buildingA]);
  assert.equal(buildingA.layers.mask, 1);

  // Pass 2: dynamic addition inside nested group invalidates cache automatically (no sceneRevision needed).
  const buildingB = new THREE.Mesh();
  buildingB.name = 'landmark-pavilion';
  chunkGroup.add(buildingB);
  runPass();
  assert.deepEqual(observed.at(-1), [buildingA, buildingB]);
  assert.equal(buildingB.layers.mask, 1);

  // Pass 3: ancestor group visibility toggle hides both without rebuilding cache, then restores!
  chunkGroup.visible = false;
  runPass();
  assert.deepEqual(observed.at(-1), []);
  chunkGroup.visible = true;
  runPass();
  assert.deepEqual(observed.at(-1), [buildingA, buildingB]);

  // Pass 4: individual visibility toggle and dynamic onBeforeRender hook.
  buildingA.visible = false;
  runPass();
  assert.deepEqual(observed.at(-1), [buildingB]);
  buildingA.visible = true;
  buildingB.onBeforeRender = () => {};
  runPass();
  assert.deepEqual(observed.at(-1), [buildingA]);
  buildingB.onBeforeRender = THREE.Object3D.prototype.onBeforeRender;

  // Pass 5: non-reflective/decorative transient add/remove (e.g. ripples/particles)
  // does not break cache, and dynamic removal of a reflective mesh drops it cleanly.
  const transientRipple = new THREE.Mesh();
  transientRipple.name = 'g4-water-ripples-and-wakes';
  scene.add(transientRipple);
  runPass();
  assert.deepEqual(observed.at(-1), [buildingA, buildingB]);
  scene.remove(transientRipple);
  chunkGroup.remove(buildingA);
  runPass();
  assert.deepEqual(observed.at(-1), [buildingB]);

  // Pass 5b: adding an empty container then mounting a reflective mesh inside it later invalidates cleanly.
  const lateGroup = new THREE.Group();
  scene.add(lateGroup);
  runPass();
  assert.deepEqual(observed.at(-1), [buildingB]);
  const lateBuilding = new THREE.Mesh();
  lateBuilding.userData.building = true;
  lateGroup.add(lateBuilding);
  runPass();
  assert.deepEqual(observed.at(-1), [buildingB, lateBuilding]);
  scene.remove(lateGroup);
  runPass();
  assert.deepEqual(observed.at(-1), [buildingB]);

  // Pass 6: release() detaches watchers cleanly without leaving listeners on scene/chunkGroup.
  planar.release();
  assert.equal(scene._listeners?.childadded?.length ?? 0, 0);
  assert.equal(chunkGroup._listeners?.childadded?.length ?? 0, 0);
});

test('people-batch dirty-slot updates, color-on-change, addUpdateRange, compaction, and rayHits parity', t => {
  const surfaces = createPixelPalette();
  const batch = createPeopleBatch({ surfaces, maxPeople: 8, idOf: a => a.id });
  const actors = [];
  for (let i = 0; i < 6; i++) {
    const person = makeBlockPerson({ isNpc: true, shirt: 0x3366aa + i * 0x111100, variant: i, surfaces });
    const parts = [];
    person.root.traverse(o => { if (o.isMesh) parts.push(o); });
    person.root.position.set(i * 4, 0, 0);
    person.root.updateMatrixWorld(true);
    actors.push({ id: `npc-${i}`, root: person.root, parts, _batchDirty: true });
  }
  t.after(() => {
    batch.dispose();
    for (const a of actors) {
      for (const p of a.parts) p.geometry.dispose();
      for (const m of new Set(a.parts.map(p => p.material))) m.dispose();
    }
    surfaces.dispose();
  });

  const simulateGpuUpload = () => {
    for (const mesh of batch.root.children) {
      mesh.instanceMatrix.onUploadCallback?.();
      mesh.geometry.attributes.instancePartSize?.onUploadCallback?.();
      mesh.instanceColor?.onUploadCallback?.();
    }
  };

  // Frame 1: initial full upload of all 6 actors.
  assert.equal(batch.update(actors), true);
  assert.ok(actors.every(a => a._batchDirty === false));
  const cloth = batch.root.getObjectByName('people-cloth');
  const clothPerActor = actors[0].parts.filter(p => p.userData.renderEnabled !== false && p.material.userData.pixelSurface === 'cloth').length;
  assert.ok(cloth.count > clothPerActor);
  assert.equal(cloth.instanceMatrix.updateRanges.length, 1);
  assert.equal(cloth.instanceColor.updateRanges.length, 1);
  cloth.computeBoundingSphere();
  const savedSphere = cloth.boundingSphere;
  simulateGpuUpload();

  // Frame 2: zero actors dirty -> zero buffer uploads!
  const matVersionBefore = cloth.instanceMatrix.version;
  const colVersionBefore = cloth.instanceColor.version;
  const sizeVersionBefore = cloth.geometry.attributes.instancePartSize.version;
  assert.equal(batch.update(actors), false);
  assert.equal(cloth.instanceMatrix.version, matVersionBefore);
  assert.equal(cloth.instanceColor.version, colVersionBefore);
  assert.equal(cloth.geometry.attributes.instancePartSize.version, sizeVersionBefore);

  // Frame 3: move ONLY actor[2] -> narrow updateRange on matrix ONLY, zero color/size upload, boundingSphere preserved!
  actors[2].root.position.set(8, 0, 3);
  actors[2].root.updateMatrixWorld(true);
  actors[2]._batchDirty = true;
  assert.equal(batch.update(actors), true);
  assert.equal(actors[2]._batchDirty, false);
  assert.equal(cloth.instanceMatrix.version, matVersionBefore + 1);
  assert.equal(cloth.instanceColor.version, colVersionBefore, 'color must not upload when only transform moved');
  assert.equal(cloth.geometry.attributes.instancePartSize.version, sizeVersionBefore, 'partSize must not upload when scale did not change');
  assert.equal(cloth.boundingSphere, savedSphere, 'non-frustum-culled batch must not clear boundingSphere on update');
  assert.equal(cloth.instanceMatrix.updateRanges.length, 1);
  assert.ok(cloth.instanceMatrix.updateRanges[0].count < cloth.count * 16, 'matrix updateRange must be narrower than full batch');
  simulateGpuUpload();

  // Frame 4: rayHits lazily refreshes boundingSphere and finds moved actor[2] with exact ownerId!
  const ray = new THREE.Raycaster(new THREE.Vector3(8, 1.1, 8), new THREE.Vector3(0, 0, -1));
  const hits = batch.rayHits(ray);
  assert.ok(hits.length > 0 && hits[0].ownerId === 'npc-2', `expected hit on npc-2, got ${hits[0]?.ownerId}`);

  // Frame 5: color mutation on one part uploads ONLY that slot's color!
  const shirt = actors[1].parts.find(p => p.name === 'shirt-body');
  shirt.material.color.setHex(0xff2244);
  actors[1]._batchDirty = true;
  const colV2 = cloth.instanceColor.version;
  assert.equal(batch.update(actors), true);
  assert.equal(cloth.instanceColor.version, colV2 + 1);
  assert.equal(cloth.instanceColor.updateRanges.length, 1);
  assert.ok(cloth.instanceColor.updateRanges[0].count <= clothPerActor * 3);
  simulateGpuUpload();

  // Frame 6: remove actor[0] -> compaction preserves remaining owners and rayHits!
  const remaining = actors.slice(1);
  assert.equal(batch.update(remaining), true);
  const rayMoved = new THREE.Raycaster(new THREE.Vector3(8, 1.1, 8), new THREE.Vector3(0, 0, -1));
  const compactedHits = batch.rayHits(rayMoved);
  assert.ok(compactedHits.length > 0 && compactedHits[0].ownerId === 'npc-2');
  assert.equal(cloth.userData.instanceOwners.includes('npc-0'), false);

  // Bad condition: exceeding budget throws and recovers cleanly on next valid update.
  const tooMany = Array.from({ length: 12 }, (_, idx) => ({ ...actors[idx % actors.length], id: `over-${idx}` }));
  assert.throws(() => batch.update(tooMany), /budget exceeded/);
  assert.doesNotThrow(() => batch.update(remaining));
});

test('world mounts NPCs in detached npcRigPool, freezes scene/worldRoot matrices, and aligns across rebaseIfNeeded', async t => {
  const drawing = new Proxy({}, { get: () => () => ({ addColorStop() {} }) });
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  globalThis.document = { createElement: () => ({ getContext: () => drawing }) };
  t.after(() => {
    if (desc) Object.defineProperty(globalThis, 'document', desc);
    else delete globalThis.document;
  });

  const terrain = { size: 256, resolution: 17, heights: Array(289).fill(10) };
  const road = (id, x, z0, z1) => ({
    id, kind: 'residential', width: 12, walkable: true, points: [[x, 10, z0], [x, 10, z1]],
  });
  const world = await createWorld({
    canvas: { style: {}, ownerDocument: { defaultView: { innerWidth: 800, innerHeight: 600 } } },
    rendererFactory,
    budgetNpcCorridorWidths: false,
    useSlicedPipeline: false,
    sourceModelFactory: options => createSourceModelKit({
      ...options, loadModels: async () => ({ catalog: { models: [], sites: [] }, dispose() {} }),
    }),
    visualDetails: { streamingRenderDetails: true },
    manifest: {
      schemaVersion: 1, chunkSize: 256, start: { x: 44, z: 60 },
      chunks: {
        '0_0': { key: '0_0', ix: 0, iz: 0, terrain, roads: [road(101, 44, 12, 110)] },
        '16_0': { key: '16_0', ix: 16, iz: 0, terrain, roads: [road(201, 4140, 12, 110)] },
      },
    },
  });
  t.after(world.dispose);

  world.update(1 / 60);
  world.render();
  const { scene, npcRigPool } = world.debug.getRoomTestContext();
  assert.equal(scene.matrixAutoUpdate, false, 'scene.matrixAutoUpdate must be frozen');
  assert.ok(npcRigPool, 'npcRigPool must be exposed in debug context');
  assert.equal(npcRigPool.parent, null, 'npcRigPool must stay off-scene');
  assert.equal(scene.getObjectByName('block-person-npc'), undefined, 'no invisible NPC skeletons inside scene');
  assert.ok(npcRigPool.children.length > 0, 'NPC skeletons must be mounted in npcRigPool');
  const firstNpc = npcRigPool.children[0];
  assert.equal(firstNpc.parent, npcRigPool);

  // Find worldRoot (child of scene containing city-people)
  const peopleRoot = scene.getObjectByName('city-people');
  const worldRoot = peopleRoot.parent;
  assert.equal(worldRoot.matrixAutoUpdate, false, 'worldRoot.matrixAutoUpdate must be frozen');

  // Trigger rebaseIfNeeded() by restoring > 2048m away to chunk 16_0 (x = 4140).
  assert.equal(await world.restore({ x: 4140, z: 60 }), true);
  world.update(1 / 60);
  world.render();
  assert.ok(Math.abs(worldRoot.position.x) >= 2048, `expected floating-origin rebase, got x=${worldRoot.position.x}`);
  assert.deepEqual(npcRigPool.position.toArray().map(v => v + 0), worldRoot.position.toArray().map(v => v + 0));
  assert.deepEqual(npcRigPool.matrixWorld.elements.map(v => v + 0), worldRoot.matrixWorld.elements.map(v => v + 0));
  assert.equal(firstNpc.parent, null, 'parked NPC from evicted chunk must have parent === null');
  assert.ok(npcRigPool.children.length > 0, 'new chunk NPCs must mount in npcRigPool');
  // Verify NPC world matrix reflects the rebased npcRigPool offset.
  const rebasedNpc = npcRigPool.children[0];
  assert.ok(Math.abs(rebasedNpc.matrixWorld.elements[12] - (rebasedNpc.position.x + worldRoot.position.x)) < 1e-5);
});

test('NPC character pose never leaks unbatched cap/cameraProp mesh visibility, and static hospital/viaduct subgroups freeze cleanly', () => {
  const surfaces = createPixelPalette();
  const npc = makeBlockPerson({ isNpc: true, variant: 2, surfaces, appearance: { outerwear: 2 } });
  const meshes = [];
  npc.root.traverse(o => { if (o.isMesh) { meshes.push(o); o.visible = false; } });
  npc.pose({ mode: 'walk', phase: 0.5 });
  assert.ok(meshes.every(m => m.visible === false), 'capParts must not flip back to visible=true on NPCs');
  npc.pose({ mode: 'photo', phase: 0 });
  assert.equal(npc.root.getObjectByName('travel-camera').visible, false, 'cameraProp group must stay hidden on NPCs');
  assert.ok(meshes.every(m => m.visible === false));
  const camParts = meshes.filter(m => m.name.startsWith('camera-'));
  assert.ok(camParts.every(m => m.userData.renderEnabled === true), 'peopleBatch renderEnabled must still track photo prop');
  for (const m of meshes) m.geometry.dispose();
  for (const mat of new Set(meshes.map(m => m.material))) mat.dispose();
  surfaces.dispose();

  // Hospital static precinct matrix freeze + groundY move compatibility.
  const kit = createHospitalFacilityKit();
  const parent = new THREE.Group();
  const precinctRoot = kit.buildPrecinctGroup(HOSPITAL_PRECINCTS[0]);
  parent.add(precinctRoot);
  assert.equal(precinctRoot.matrixAutoUpdate, false);
  precinctRoot.position.y = 42.5;
  parent.updateMatrixWorld(false);
  const sampleChild = precinctRoot.children[0];
  assert.equal(sampleChild.matrixAutoUpdate, false);
  assert.ok(Math.abs(sampleChild.matrixWorld.elements[13] - (sampleChild.position.y + 42.5)) < 1e-5);
  kit.dispose();

  // Ambient transit bridge static viaduct matrix freeze + floating-origin shift.
  const bridgeParent = new THREE.Group();
  const bridge = createWorldAmbientTransitBridge({ parent: bridgeParent, quality: 'high' });
  const viaduct = bridge.group.getObjectByName('rail-viaduct-kit');
  assert.ok(viaduct);
  assert.equal(viaduct.matrixAutoUpdate, false);
  bridge.update(0, { renderOriginX: 2048, renderOriginZ: -512, hour: 12 });
  bridgeParent.updateMatrixWorld(false);
  assert.equal(viaduct.matrixWorld.elements[12], -2048);
  assert.equal(viaduct.matrixWorld.elements[14], 512);
  bridge.dispose();
});
