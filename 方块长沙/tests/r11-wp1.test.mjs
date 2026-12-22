import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  beginCameraRayFrame,
  canUseFastIndex,
  canUseInstancedFastIndex,
  clearCameraRayIndexCache,
  findFirstOpaqueHit,
  getCameraRayFallbackReport,
  getCameraRayIndexStats,
  getOrBuildMeshBvh,
  pumpCameraRayBvhQueue,
  resetCameraRayIndexStats,
} from '../src/camera-ray-index.mjs';
import { prepareRoadSection, roadBandGeometry } from '../src/road-sections.mjs';
import { compileTrafficRoad, createTrafficSystem } from '../src/traffic-system.mjs';

function makeRng(seed = 20261222) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function refFirstOpaqueHit(ray, meshes, doubleSided = false) {
  const saved = [];
  if (doubleSided) {
    for (const mesh of meshes) {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        if (!m) continue;
        saved.push([m, m.side]);
        m.side = THREE.DoubleSide;
      }
    }
  }
  try {
    return ray.intersectObjects(meshes, false).find(({ object, face }) => {
      const material = Array.isArray(object.material)
        ? object.material[face?.materialIndex ?? 0]
        : object.material;
      return material && !material.transparent && material.opacity > 0;
    }) ?? null;
  } finally {
    for (const [m, side] of saved) m.side = side;
  }
}

/**
 * Build a hollow frame (wall with a central doorway/hole) as a single BufferGeometry.
 * If AABB were mistakenly treated as a solid wall, rays through the hole would false-hit.
 */
function createHollowFrameGeometry(outerW = 3, outerH = 3, holeW = 1.6, holeH = 1.8, depth = 0.25) {
  const boxes = [];
  const sideW = (outerW - holeW) * 0.5;
  const topH = (outerH - holeH) * 0.5;
  const left = new THREE.BoxGeometry(sideW, outerH, depth);
  left.translate(-(holeW + sideW) * 0.5, 0, 0);
  boxes.push(left);
  const right = new THREE.BoxGeometry(sideW, outerH, depth);
  right.translate((holeW + sideW) * 0.5, 0, 0);
  boxes.push(right);
  const top = new THREE.BoxGeometry(holeW, topH, depth);
  top.translate(0, (holeH + topH) * 0.5, 0);
  boxes.push(top);
  const bottom = new THREE.BoxGeometry(holeW, topH, depth);
  bottom.translate(0, -(holeH + topH) * 0.5, 0);
  boxes.push(bottom);

  let totalVerts = 0;
  for (const g of boxes) {
    const nonIdx = g.index ? g.toNonIndexed() : g;
    totalVerts += nonIdx.attributes.position.count;
  }
  const positions = new Float32Array(totalVerts * 3);
  let offset = 0;
  for (const g of boxes) {
    const nonIdx = g.index ? g.toNonIndexed() : g;
    positions.set(nonIdx.attributes.position.array, offset);
    offset += nonIdx.attributes.position.array.length;
    if (nonIdx !== g) nonIdx.dispose();
    g.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

function buildR11Scene() {
  const opaqueFront = new THREE.MeshBasicMaterial({ side: THREE.FrontSide });
  const opaqueBack = new THREE.MeshBasicMaterial({ side: THREE.BackSide });
  const opaqueDouble = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const glass = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.3, side: THREE.DoubleSide });
  const zeroAlpha = new THREE.MeshBasicMaterial({ transparent: false, opacity: 0, side: THREE.DoubleSide });

  const meshes = [];
  const dummy = new THREE.Object3D();

  // 1. Hollow doorway frames (InstancedMesh, tests holes + AABB not blocking)
  const hollowGeo = createHollowFrameGeometry(3.2, 3.0, 1.8, 2.0, 0.25);
  const hollowInst = new THREE.InstancedMesh(hollowGeo, opaqueDouble, 12);
  hollowInst.name = 'instanced-hollow-frames';
  for (let i = 0; i < 12; i++) {
    const col = i % 4;
    const row = Math.floor(i / 4);
    dummy.position.set(-6 + col * 4, 1.5, -4 - row * 4.5);
    dummy.rotation.set(0, (i % 3) * 0.35, 0);
    dummy.scale.set(1 + (i % 2) * 0.25, 0.9 + (i % 3) * 0.15, 1);
    dummy.updateMatrix();
    hollowInst.setMatrixAt(i, dummy.matrix);
  }
  hollowInst.instanceMatrix.needsUpdate = true;
  hollowInst.updateWorldMatrix(true, true);
  meshes.push(hollowInst);

  // 2. Dense slender railings (InstancedMesh, 48 posts + rails, non-uniform scale & negative scale)
  const railGeo = new THREE.BoxGeometry(1, 1, 1);
  const railInst = new THREE.InstancedMesh(railGeo, opaqueFront, 48);
  railInst.name = 'instanced-railings';
  for (let i = 0; i < 48; i++) {
    const x = -11 + i * 0.48;
    const isTopRail = i % 6 === 0;
    dummy.position.set(x, isTopRail ? 1.05 : 0.55, -1.8 + Math.sin(i * 0.3) * 0.4);
    dummy.rotation.set(0, (i % 5) * 0.08, 0);
    // Include negative non-uniform scale on some instances
    const signX = i % 7 === 0 ? -1 : 1;
    dummy.scale.set(isTopRail ? signX * 2.4 : signX * 0.07, isTopRail ? 0.06 : 1.1, 0.07);
    dummy.updateMatrix();
    railInst.setMatrixAt(i, dummy.matrix);
  }
  railInst.instanceMatrix.needsUpdate = true;
  railInst.updateWorldMatrix(true, true);
  meshes.push(railInst);

  // 3. Multi-material InstancedMesh (mix of glass, opaque, zero-alpha, BackSide, DoubleSide)
  const multiMats = [glass, opaqueFront, zeroAlpha, opaqueDouble, opaqueBack, opaqueFront];
  const multiGeo = new THREE.BoxGeometry(1.4, 1.8, 1.2);
  const multiInst = new THREE.InstancedMesh(multiGeo, multiMats, 18);
  multiInst.name = 'instanced-multi-mat';
  for (let i = 0; i < 18; i++) {
    dummy.position.set(-9 + (i % 6) * 3.6, 0.9 + Math.floor(i / 6) * 2.2, -7 - Math.floor(i / 6) * 3);
    dummy.rotation.set(0.15 * (i % 4), 0.45 * i, -0.1 * (i % 3));
    dummy.scale.set(0.7 + (i % 3) * 0.4, 1.3 - (i % 2) * 0.5, 0.5 + (i % 4) * 0.3);
    dummy.updateMatrix();
    multiInst.setMatrixAt(i, dummy.matrix);
  }
  multiInst.instanceMatrix.needsUpdate = true;
  multiInst.updateWorldMatrix(true, true);
  meshes.push(multiInst);

  // 4. Moving batch (will have matrixWorld + instanceMatrix + count mutated mid-run)
  const movingGeo = new THREE.CylinderGeometry(0.4, 0.55, 2.2, 8);
  const movingInst = new THREE.InstancedMesh(movingGeo, opaqueFront, 16);
  movingInst.name = 'instanced-moving-batch';
  for (let i = 0; i < 16; i++) {
    dummy.position.set(-7 + i * 0.95, 1.1, -3.5 + (i % 4) * 1.4);
    dummy.rotation.set(0, i * 0.25, 0);
    dummy.scale.set(1, 0.8 + (i % 3) * 0.2, 1.2);
    dummy.updateMatrix();
    movingInst.setMatrixAt(i, dummy.matrix);
  }
  movingInst.instanceMatrix.needsUpdate = true;
  movingInst.updateWorldMatrix(true, true);
  meshes.push(movingInst);

  // 5. BackSide regular mesh + non-uniform scaled regular mesh + transparent foreground
  const backMesh = new THREE.Mesh(new THREE.BoxGeometry(5, 3, 2), opaqueBack);
  backMesh.position.set(2, 1.5, -10);
  backMesh.scale.set(1.4, 0.8, -1.2);
  backMesh.updateWorldMatrix(true, true);
  meshes.push(backMesh);

  const glassWall = new THREE.Mesh(new THREE.BoxGeometry(16, 4, 0.1), glass);
  glassWall.position.set(0, 2, -2.5);
  glassWall.updateWorldMatrix(true, true);
  meshes.push(glassWall);

  return { meshes, hollowInst, railInst, multiInst, movingInst, backMesh };
}

test('WP1: 10,000 fixed-seed rays match Three.js across holes, railings, backfaces, multi-material, non-uniform scale, moving batches and near/far clip with <=5% fallback', () => {
  clearCameraRayIndexCache();
  resetCameraRayIndexStats();

  const rng = makeRng(20261222);
  const { meshes, movingInst } = buildR11Scene();
  const ray = new THREE.Raycaster();
  const origin = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const dummy = new THREE.Object3D();

  // Warmup BVHs cleanly for steady-state parity & fallback ratio measurement
  for (const m of meshes) {
    assert.equal(canUseFastIndex(m), true, `expected fast index support for ${m.name || m.type}`);
    if (m.isInstancedMesh) {
      assert.equal(canUseInstancedFastIndex(m), true);
    }
    getOrBuildMeshBvh(m.geometry, 100000, Array.isArray(m.material));
  }

  resetCameraRayIndexStats();
  beginCameraRayFrame(1);

  const TOTAL_RAYS = 10000;
  let missed = 0;
  let falsePos = 0;
  let objectMismatch = 0;
  let instanceMismatch = 0;
  let maxDistErr = 0;
  let hitCount = 0;
  let instancedHitCount = 0;

  for (let i = 0; i < TOTAL_RAYS; i++) {
    // Periodically move batch matrixWorld, mutate instanceMatrix and change count
    if (i === 2500) {
      movingInst.position.set(1.75, 0.3, -1.2);
      movingInst.rotation.set(0, 0.4, 0);
      movingInst.updateWorldMatrix(true, true);
    } else if (i === 5000) {
      for (let k = 0; k < 12; k++) {
        dummy.position.set(-5 + k * 0.9, 1.3, -5 + (k % 3) * 1.1);
        dummy.rotation.set(0.1, k * 0.3, 0);
        dummy.scale.set(0.9, 1.15, 0.8);
        dummy.updateMatrix();
        movingInst.setMatrixAt(k, dummy.matrix);
      }
      movingInst.count = 12;
      movingInst.instanceMatrix.needsUpdate = true;
    } else if (i === 7500) {
      movingInst.count = 16;
      movingInst.position.set(-0.8, 0, 0.6);
      movingInst.updateWorldMatrix(true, true);
    }

    if (i % 50 === 0) beginCameraRayFrame(1 + Math.floor(i / 50));

    origin.set((rng() - 0.5) * 24, rng() * 6 - 0.5, 4 - rng() * 20);
    dir.set(rng() - 0.5, (rng() - 0.5) * 0.7, rng() - 0.5);
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, -1);
    dir.normalize();
    ray.set(origin, dir);
    ray.near = rng() < 0.25 ? 0 : rng() * 1.2;
    ray.far = ray.near + 0.4 + rng() * 22;

    const doubleSided = (i % 10) === 0;
    const expected = refFirstOpaqueHit(ray, meshes, doubleSided);
    const actual = findFirstOpaqueHit(ray, meshes, { doubleSided });

    if (expected && !actual) {
      missed++;
    } else if (!expected && actual) {
      falsePos++;
    } else if (expected && actual) {
      hitCount++;
      if (actual.object.isInstancedMesh) instancedHitCount++;
      const err = Math.abs(expected.distance - actual.distance);
      if (err > maxDistErr) maxDistErr = err;
      if (actual.object !== expected.object) objectMismatch++;
      if (actual.instanceId !== expected.instanceId) instanceMismatch++;
    }
  }

  const s = getCameraRayIndexStats();
  const report = getCameraRayFallbackReport();

  assert.equal(missed, 0, `missed ${missed} opaque hits out of ${TOTAL_RAYS}`);
  assert.equal(falsePos, 0, `false positive ${falsePos} hits out of ${TOTAL_RAYS}`);
  assert.equal(objectMismatch, 0, `object mismatch ${objectMismatch}`);
  assert.equal(instanceMismatch, 0, `instanceId mismatch ${instanceMismatch}`);
  assert.ok(maxDistErr <= 1e-3, `max distance error ${maxDistErr} > 1mm (1e-3)`);
  assert.ok(hitCount > 1500, `expected >1500 hits, got ${hitCount}`);
  assert.ok(instancedHitCount > 1000, `expected >1000 instanced hits, got ${instancedHitCount}`);
  assert.ok(report.fallbackRatio <= 0.05, `expected fallbackRatio <= 5%, got ${(report.fallbackRatio * 100).toFixed(2)}%`);
  assert.equal(s.fallbackCasts, 0, `expected 0 fallback casts on warmed standard scene, got ${s.fallbackCasts}`);
  assert.ok(s.instancedHits > 1000, `expected instancedHits > 1000, got ${s.instancedHits}`);
  assert.ok(s.instancedIndexBuilds >= 3, `expected cache rebuilds on moving batch mutations, got ${s.instancedIndexBuilds}`);
});

test('WP1: hollow frame rays pass cleanly through the hole (AABB never blocks as solid wall)', () => {
  clearCameraRayIndexCache();
  const geo = createHollowFrameGeometry(4, 4, 2, 2, 0.2);
  const inst = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), 3);
  inst.setMatrixAt(0, new THREE.Matrix4().makeTranslation(0, 0, -5));
  inst.setMatrixAt(1, new THREE.Matrix4().makeTranslation(6, 0, -5));
  inst.setMatrixAt(2, new THREE.Matrix4().makeTranslation(-6, 0, -5));
  inst.instanceMatrix.needsUpdate = true;
  inst.updateWorldMatrix(true, true);

  // Ray right through the center hole of instance 0 => must MISS
  const holeRay = new THREE.Raycaster(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1), 0, 20);
  assert.equal(findFirstOpaqueHit(holeRay, [inst]), null);
  assert.equal(refFirstOpaqueHit(holeRay, [inst]), null);

  // Ray hitting the left jamb of instance 0 => must HIT instanceId 0
  const jambRay = new THREE.Raycaster(new THREE.Vector3(-1.5, 0, 0), new THREE.Vector3(0, 0, -1), 0, 20);
  const hit = findFirstOpaqueHit(jambRay, [inst]);
  const ref = refFirstOpaqueHit(jambRay, [inst]);
  assert.ok(hit && ref);
  assert.equal(hit.instanceId, 0);
  assert.equal(hit.instanceId, ref.instanceId);
  assert.ok(Math.abs(hit.distance - ref.distance) <= 1e-5);
});

test('WP1: equal-distance tie-breaking preserves original mesh & instanceId order', () => {
  clearCameraRayIndexCache();
  const geo = new THREE.BoxGeometry(2, 2, 2);
  const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });

  // Coincident instances: instance 0 and instance 1 at exact same position, plus instance 2 slightly further
  const inst = new THREE.InstancedMesh(geo, mat, 3);
  inst.setMatrixAt(0, new THREE.Matrix4().makeTranslation(0, 0, -6));
  inst.setMatrixAt(1, new THREE.Matrix4().makeTranslation(0, 0, -6));
  inst.setMatrixAt(2, new THREE.Matrix4().makeTranslation(0, 0, -6));
  inst.instanceMatrix.needsUpdate = true;
  inst.updateWorldMatrix(true, true);

  const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1), 0, 20);
  const ref = refFirstOpaqueHit(ray, [inst]);
  const actual = findFirstOpaqueHit(ray, [inst]);
  assert.ok(ref && actual);
  assert.equal(actual.instanceId, ref.instanceId);
  assert.equal(actual.instanceId, 0);

  // Two distinct meshes at exact same distance: earlier mesh in list wins
  const m1 = new THREE.Mesh(geo, mat);
  m1.position.set(0, 0, -6);
  m1.updateWorldMatrix(true, true);
  const m2 = new THREE.Mesh(geo, mat);
  m2.position.set(0, 0, -6);
  m2.updateWorldMatrix(true, true);
  const refM = refFirstOpaqueHit(ray, [m1, m2]);
  const actM = findFirstOpaqueHit(ray, [m1, m2]);
  assert.equal(actM.object, refM.object);
  assert.equal(actM.object, m1);
});

test('WP1: 3-bucket fallback telemetry records unsupportedType, singularMatrix, bvhNotReady with object, instance, triangle, ray and slowestFrame stats', () => {
  clearCameraRayIndexCache();
  resetCameraRayIndexStats();
  beginCameraRayFrame(10);

  const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });

  // 1. unsupportedType: custom raycast override
  const customMesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), mat);
  customMesh.name = 'custom-raycast-mesh';
  customMesh.position.set(0, 0, -5);
  customMesh.raycast = function customRaycast(rc, hits) {
    THREE.Mesh.prototype.raycast.call(this, rc, hits);
  };
  customMesh.updateWorldMatrix(true, true);

  // 2. singularMatrix: InstancedMesh with a singular instance matrix
  const singInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, 4);
  singInst.name = 'singular-instanced-mesh';
  singInst.setMatrixAt(0, new THREE.Matrix4().makeTranslation(0, 0, -6));
  singInst.setMatrixAt(1, new THREE.Matrix4().makeScale(0, 1, 1));
  singInst.setMatrixAt(2, new THREE.Matrix4().makeTranslation(2, 0, -6));
  singInst.setMatrixAt(3, new THREE.Matrix4().makeTranslation(-2, 0, -6));
  singInst.instanceMatrix.needsUpdate = true;
  singInst.updateWorldMatrix(true, true);

  // 3. bvhNotReady: high-poly mesh with tiny build budget so BVH remains incomplete
  const hiGeo = new THREE.IcosahedronGeometry(1.5, 7); // 20 * (7+1)^2 = 1280 triangles
  const hiMesh = new THREE.Mesh(hiGeo, mat);
  hiMesh.name = 'high-poly-unready';
  hiMesh.position.set(0, 0, -8);
  hiMesh.updateWorldMatrix(true, true);

  const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1), 0, 20);
  const hit = findFirstOpaqueHit(ray, [customMesh, singInst, hiMesh], {
    buildBudget: 16,
    frameBuildBudgetMs: 0.001,
  });
  assert.ok(hit, 'must still hit nearest opaque mesh');
  assert.equal(hit.object, customMesh);

  // Also test hiMesh directly while unready so it hits bvhNotReady bucket
  const hitHi = findFirstOpaqueHit(ray, [hiMesh], {
    buildBudget: 16,
    frameBuildBudgetMs: 0.001,
  });
  assert.ok(hitHi && hitHi.object === hiMesh);

  const report = getCameraRayFallbackReport();
  assert.equal(report.buckets.unsupportedType.rays, 1);
  assert.equal(report.buckets.unsupportedType.objects[0].name, 'custom-raycast-mesh');
  assert.equal(report.buckets.unsupportedType.objects[0].instanceCount, 1);
  assert.ok(report.buckets.unsupportedType.objects[0].triangleCount >= 12);

  assert.equal(report.buckets.singularMatrix.rays, 1);
  assert.equal(report.buckets.singularMatrix.objects[0].name, 'singular-instanced-mesh');
  assert.equal(report.buckets.singularMatrix.objects[0].instanceCount, 4);

  assert.ok(report.buckets.bvhNotReady.rays >= 1);
  assert.equal(report.buckets.bvhNotReady.objects[0].name, 'high-poly-unready');
  assert.ok(report.buckets.bvhNotReady.objects[0].triangleCount > 500);
  assert.ok(report.slowestFallbackFrameMs >= 0);
  assert.ok(report.buckets.bvhNotReady.slowestFrameMs >= 0);
});

test('WP1: shared 2ms frame budget avoids synchronous full BVH build and unready InstancedMesh only tests coarse-culled instances with zero missed hits', () => {
  clearCameraRayIndexCache();
  resetCameraRayIndexStats();
  beginCameraRayFrame(1);

  const hiGeo = new THREE.IcosahedronGeometry(0.6, 7); // 20 * (7+1)^2 = 1280 triangles
  const triCount = hiGeo.attributes.position.count / 3;
  assert.ok(triCount >= 1000, `expected high-poly geometry, got ${triCount} tris`);

  const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const COUNT = 120;
  const inst = new THREE.InstancedMesh(hiGeo, mat, COUNT);
  inst.name = 'large-instanced-batch';
  const m = new THREE.Matrix4();
  for (let i = 0; i < COUNT; i++) {
    const col = i % 12;
    const row = Math.floor(i / 12);
    m.makeTranslation((col - 5.5) * 4, 0, -4 - row * 4);
    inst.setMatrixAt(i, m);
  }
  inst.instanceMatrix.needsUpdate = true;
  inst.updateWorldMatrix(true, true);

  // Aim straight at instance (col=5, row=0) => x=-2, z=-4 => id=5
  const ray = new THREE.Raycaster(new THREE.Vector3(-2, 0, 2), new THREE.Vector3(0, 0, -1), 0, 60);
  const expected = refFirstOpaqueHit(ray, [inst]);
  assert.ok(expected && expected.instanceId === 5);

  // Query with tiny budget so BVH is NOT built synchronously
  const actual = findFirstOpaqueHit(ray, [inst], {
    buildBudget: 16,
    frameBuildBudgetMs: 0.001,
  });
  assert.ok(actual, 'unready BVH must never miss a wall');
  assert.equal(actual.instanceId, expected.instanceId);
  assert.ok(Math.abs(actual.distance - expected.distance) <= 1e-5);

  const bvhState = getOrBuildMeshBvh(hiGeo, 0, false, 0);
  assert.equal(bvhState.ready, false, 'must not synchronously finish full BVH tree under tiny budget');

  // Verify ONLY coarse-culled instances were triangle-tested (not all 120 instances!)
  const s = getCameraRayIndexStats();
  assert.ok(
    s.trianglesTested < triCount * 5,
    `expected only coarse-culled instances tested (<${triCount * 5} tris), got ${s.trianglesTested}`,
  );

  // Pump BVH queue across frames until ready, then verify 0 fallback
  let loops = 0;
  while (!getOrBuildMeshBvh(hiGeo, 0, false, 0).ready && loops < 100) {
    pumpCameraRayBvhQueue(2.0, 2048);
    loops++;
  }
  assert.equal(getOrBuildMeshBvh(hiGeo, 0, false, 0).ready, true);

  resetCameraRayIndexStats();
  beginCameraRayFrame(2);
  const steadyHit = findFirstOpaqueHit(ray, [inst]);
  assert.ok(steadyHit && steadyHit.instanceId === 5);
  assert.equal(getCameraRayIndexStats().fallbackCasts, 0);
});

test('WP1: InstancedMesh cache invalidates on matrix version, count, geometry change and clearCache', () => {
  clearCameraRayIndexCache();
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const inst = new THREE.InstancedMesh(geo, mat, 2);
  inst.setMatrixAt(0, new THREE.Matrix4().makeTranslation(0, 0, -5));
  inst.setMatrixAt(1, new THREE.Matrix4().makeTranslation(0, 0, -10));
  inst.instanceMatrix.needsUpdate = true;
  inst.updateWorldMatrix(true, true);

  const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1), 0, 20);
  const h1 = findFirstOpaqueHit(ray, [inst]);
  assert.ok(h1 && h1.instanceId === 0 && Math.abs(h1.distance - 4.5) < 1e-5);

  // Move instance 0 out of the way (matrix version bump)
  inst.setMatrixAt(0, new THREE.Matrix4().makeTranslation(20, 0, -5));
  inst.instanceMatrix.needsUpdate = true;
  const h2 = findFirstOpaqueHit(ray, [inst]);
  assert.ok(h2 && h2.instanceId === 1 && Math.abs(h2.distance - 9.5) < 1e-5);

  // Shrink count to 1 => instance 1 disappears
  inst.count = 1;
  assert.equal(findFirstOpaqueHit(ray, [inst]), null);

  // Restore count and mutate geometry drawRange
  inst.count = 2;
  geo.setDrawRange(0, 0);
  assert.equal(findFirstOpaqueHit(ray, [inst]), null);
  geo.setDrawRange(0, Infinity);
  const h3 = findFirstOpaqueHit(ray, [inst]);
  assert.ok(h3 && h3.instanceId === 1);

  // Unload / cache clear
  clearCameraRayIndexCache();
  const h4 = findFirstOpaqueHit(ray, [inst]);
  assert.ok(h4 && h4.instanceId === 1);
});

test('WP1: traffic-system sync separates candidate, transform and upload timing without altering traffic output', () => {
  const entry = { originX: 0, originZ: 0 };
  const section = prepareRoadSection({
    id: 'r11-wp1-road',
    kind: 'primary',
    width: 12,
    sourceTags: { lanes: '4' },
    sourceLength: 240,
    stations: [0, 240],
    points: [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 240 }],
  }, entry);
  const geom = roadBandGeometry(section, section.crossSection.bands[0], entry);
  const compiled = compileTrafficRoad(entry, section, geom);
  geom.dispose();

  const root = new THREE.Group();
  const traffic = createTrafficSystem({ worldRoot: root });
  traffic.register('chunk-wp1', [compiled]);

  for (let frame = 0; frame < 6; frame++) {
    traffic.update(0.016);
    traffic.sync({ cameraWorld: { x: 0, z: 100 + frame * 2 }, renderOriginX: 0, renderOriginZ: 0 });
  }

  const syncStats = traffic.getSyncStats();
  const ev = traffic.evidence();

  assert.equal(syncStats.calls, 6);
  assert.ok(syncStats.last.vehicleCount > 0, `expected vehicles spawned, got ${syncStats.last.vehicleCount}`);
  assert.ok(syncStats.last.candidateCount >= syncStats.last.vehicleCount);
  assert.ok(Number.isFinite(syncStats.last.candidateMs) && syncStats.last.candidateMs >= 0);
  assert.ok(Number.isFinite(syncStats.last.transformMs) && syncStats.last.transformMs >= 0);
  assert.ok(Number.isFinite(syncStats.last.uploadMs) && syncStats.last.uploadMs >= 0);
  assert.ok(Number.isFinite(syncStats.last.totalMs) && syncStats.last.totalMs >= 0);
  assert.ok(
    syncStats.last.candidateMs + syncStats.last.transformMs + syncStats.last.uploadMs <= syncStats.last.totalMs + 0.5,
    'phase timings must sum within total sync duration',
  );
  assert.ok(syncStats.max.totalMs >= syncStats.last.totalMs);
  assert.equal(ev.syncTiming.calls, 6);
  assert.equal(ev.vehicles, syncStats.last.vehicleCount);

  traffic.resetSyncStats();
  assert.equal(traffic.getSyncStats().calls, 0);

  traffic.dispose();
});
