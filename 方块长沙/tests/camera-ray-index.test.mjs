import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  findFirstOpaqueHit,
  getCameraRayIndexStats,
  resetCameraRayIndexStats,
  segmentIntersectsAabb,
} from '../src/camera-ray-index.mjs';

function makeRng(seed = 20261219) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function refFirstOpaqueHit(ray, meshes) {
  return ray.intersectObjects(meshes, false).find(({ object, face }) => {
    const material = Array.isArray(object.material)
      ? object.material[face?.materialIndex ?? 0]
      : object.material;
    return material && !material.transparent && material.opacity > 0;
  }) ?? null;
}

function buildTestScene() {
  const opaqueMat = new THREE.MeshBasicMaterial({ side: THREE.FrontSide });
  const doubleMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const backMat = new THREE.MeshBasicMaterial({ side: THREE.BackSide });
  const glassMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.35, side: THREE.DoubleSide });
  const zeroAlphaMat = new THREE.MeshBasicMaterial({ transparent: false, opacity: 0, side: THREE.DoubleSide });

  const meshes = [];

  // 1. Standard opaque box
  const wall1 = new THREE.Mesh(new THREE.BoxGeometry(6, 4, 0.5), opaqueMat);
  wall1.position.set(0, 2, -5);
  wall1.updateWorldMatrix(true, true);
  meshes.push(wall1);

  // 2. Transparent glass right in front of wall1 (must pass through!)
  const glass = new THREE.Mesh(new THREE.BoxGeometry(6, 4, 0.1), glassMat);
  glass.position.set(0, 2, -3);
  glass.updateWorldMatrix(true, true);
  meshes.push(glass);

  // 3. Multi-material box (some faces transparent, some opaque)
  const multiMats = [glassMat, opaqueMat, zeroAlphaMat, doubleMat, backMat, opaqueMat];
  const multiBox = new THREE.Mesh(new THREE.BoxGeometry(2.5, 2.5, 2.5), multiMats);
  multiBox.position.set(4, 1.25, -4);
  multiBox.rotation.set(0.2, 0.6, -0.1);
  multiBox.updateWorldMatrix(true, true);
  meshes.push(multiBox);

  // 4. Negative-scale mesh
  const negWall = new THREE.Mesh(new THREE.BoxGeometry(3, 3, 0.4), opaqueMat);
  negWall.position.set(-4, 1.5, -4);
  negWall.scale.set(-1, 1, 1);
  negWall.updateWorldMatrix(true, true);
  meshes.push(negWall);

  // 5. Large subdivided mesh (exercises BVH multi-level traversal)
  const bigGeo = new THREE.SphereGeometry(1.8, 16, 12);
  const bigMesh = new THREE.Mesh(bigGeo, doubleMat);
  bigMesh.position.set(0, 3, -9);
  bigMesh.updateWorldMatrix(true, true);
  meshes.push(bigMesh);

  // 6. Partial drawRange mesh
  const partialGeo = new THREE.BoxGeometry(3, 3, 3);
  partialGeo.setDrawRange(0, 18); // half the box
  const partialMesh = new THREE.Mesh(partialGeo, doubleMat);
  partialMesh.position.set(-6, 1.5, -8);
  partialMesh.updateWorldMatrix(true, true);
  meshes.push(partialMesh);

  // 7. InstancedMesh (fallback path)
  const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(1.5, 1.5, 1.5), opaqueMat, 2);
  inst.setMatrixAt(0, new THREE.Matrix4().makeTranslation(5, 1, -8));
  inst.setMatrixAt(1, new THREE.Matrix4().makeTranslation(-2, 1, -11));
  inst.instanceMatrix.needsUpdate = true;
  inst.computeBoundingBox();
  inst.computeBoundingSphere();
  inst.updateWorldMatrix(true, true);
  meshes.push(inst);

  return meshes;
}

test('10,000 fixed-seed rays match Three.js intersectObjects with zero false/missed hits', () => {
  const rng = makeRng(20261219);
  const meshes = buildTestScene();
  for (const mesh of meshes) mesh.geometry.computeBoundingBox();
  const ray = new THREE.Raycaster();
  const origin = new THREE.Vector3();
  const dir = new THREE.Vector3();

  resetCameraRayIndexStats();
  const TOTAL_RAYS = 10000;
  let missed = 0;
  let falsePos = 0;
  let maxDistErr = 0;
  let hitCount = 0;

  for (let i = 0; i < TOTAL_RAYS; i++) {
    origin.set((rng() - 0.5) * 18, rng() * 6 - 0.5, (rng() - 0.5) * 14);
    dir.set(rng() - 0.5, (rng() - 0.5) * 0.8, rng() - 0.5);
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, -1);
    dir.normalize();
    ray.set(origin, dir);
    ray.near = rng() < 0.2 ? 0 : rng() * 0.3;
    ray.far = 0.5 + rng() * 20;

    const expected = refFirstOpaqueHit(ray, meshes);
    const actual = findFirstOpaqueHit(ray, meshes);
    const snapshot = findFirstOpaqueHit(ray, meshes, { staticSnapshot: true });
    assert.equal(snapshot?.object, actual?.object);
    assert.equal(snapshot?.distance, actual?.distance);
    const blocked = findFirstOpaqueHit(ray, meshes, { staticSnapshot: true, anyHit: true });
    assert.equal(Boolean(blocked), Boolean(expected), 'anyHit parity on ray ' + i);

    if (expected && !actual) {
      missed++;
    } else if (!expected && actual) {
      falsePos++;
    } else if (expected && actual) {
      hitCount++;
      const err = Math.abs(expected.distance - actual.distance);
      if (err > maxDistErr) maxDistErr = err;
    }
  }

  const s = getCameraRayIndexStats();
  assert.equal(missed, 0, `missed ${missed} opaque hits out of ${TOTAL_RAYS}`);
  assert.equal(falsePos, 0, `false positive ${falsePos} hits out of ${TOTAL_RAYS}`);
  assert.ok(maxDistErr <= 1e-5, `max distance error ${maxDistErr} > 1e-5`);
  assert.ok(hitCount > 500, `expected substantial hits, got ${hitCount}`);
  assert.ok(s.rayQueries === 3 * TOTAL_RAYS);
  assert.ok(s.slabPassed > 0 && s.trianglesTested > 0);
});

test('transparent foreground never hides an opaque wall behind it', () => {
  const glass = new THREE.Mesh(
    new THREE.BoxGeometry(4, 4, 0.1),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.4 }),
  );
  glass.position.set(0, 2, -2);
  glass.updateWorldMatrix(true, true);

  const wall = new THREE.Mesh(
    new THREE.BoxGeometry(4, 4, 0.2),
    new THREE.MeshBasicMaterial({ transparent: false, opacity: 1 }),
  );
  wall.position.set(0, 2, -5);
  wall.updateWorldMatrix(true, true);

  const ray = new THREE.Raycaster(new THREE.Vector3(0, 2, 0), new THREE.Vector3(0, 0, -1), 0, 10);
  const hit = findFirstOpaqueHit(ray, [glass, wall]);
  assert.ok(hit, 'must hit opaque wall behind glass');
  assert.equal(hit.object, wall);
  assert.ok(Math.abs(hit.distance - 4.9) < 1e-5);
});

test('geometry, drawRange, matrix rebase and unload changes invalidate cache cleanly', () => {
  const wall = new THREE.Mesh(
    new THREE.BoxGeometry(4, 4, 0.2),
    new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
  );
  wall.position.set(0, 2, -5);
  wall.updateWorldMatrix(true, true);

  const ray = new THREE.Raycaster(new THREE.Vector3(0, 2, 0), new THREE.Vector3(0, 0, -1), 0, 20);
  const h1 = findFirstOpaqueHit(ray, [wall]);
  assert.ok(h1 && Math.abs(h1.distance - 4.9) < 1e-5);

  // drawRange = 0 => miss
  wall.geometry.setDrawRange(0, 0);
  assert.equal(findFirstOpaqueHit(ray, [wall]), null);
  wall.geometry.setDrawRange(0, Infinity);
  assert.ok(findFirstOpaqueHit(ray, [wall]));

  // vertex position mutation + needsUpdate
  const pos = wall.geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setZ(i, pos.getZ(i) - 2);
  pos.needsUpdate = true;
  wall.geometry.computeBoundingBox();
  const h2 = findFirstOpaqueHit(ray, [wall]);
  assert.ok(h2 && Math.abs(h2.distance - 6.9) < 1e-5);

  // matrixWorld rebase
  wall.position.set(0, 2, -3);
  wall.updateWorldMatrix(true, true);
  const h3 = findFirstOpaqueHit(ray, [wall]);
  assert.ok(h3 && Math.abs(h3.distance - 4.9) < 1e-5);

  // unload (empty list)
  assert.equal(findFirstOpaqueHit(ray, []), null);
});

test('singular matrix falls back safely without throwing', () => {
  const wall = new THREE.Mesh(
    new THREE.BoxGeometry(4, 4, 0.2),
    new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
  );
  wall.scale.set(0, 1, 1);
  wall.updateWorldMatrix(true, true);
  const ray = new THREE.Raycaster(new THREE.Vector3(0, 2, 0), new THREE.Vector3(0, 0, -1), 0, 10);
  assert.doesNotThrow(() => findFirstOpaqueHit(ray, [wall]));
});

test('segmentIntersectsAabb covers origin-in-box, zero-dir and negative-dir', () => {
  assert.equal(segmentIntersectsAabb(0, 0, 0, 0, 0, -1, 0, 10, -1, -1, -1, 1, 1, 1), true);
  assert.equal(segmentIntersectsAabb(5, 0, 0, 0, 0, -1, 0, 10, -1, -1, -1, 1, 1, 1), false);
  assert.equal(segmentIntersectsAabb(0, 0, 5, 0, 0, -1, 0, 2, -1, -1, -1, 1, 1, 1), false);
  assert.equal(segmentIntersectsAabb(0, 0, 5, 0, 0, -1, 0, 6, -1, -1, -1, 1, 1, 1), true);
});

test('parity regression: exact far boundary hit matches Three.js', () => {
  const wall = new THREE.Mesh(
    new THREE.BoxGeometry(2, 2, 2),
    new THREE.MeshBasicMaterial({ side: THREE.FrontSide }),
  );
  wall.position.set(0, 0, -6); // front face at z = -5
  wall.updateWorldMatrix(true, true);

  const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1), 0, 5);
  const expected = refFirstOpaqueHit(ray, [wall]);
  const actual = findFirstOpaqueHit(ray, [wall]);
  assert.ok(expected, 'Three.js should hit at exact far distance');
  assert.ok(actual, 'findFirstOpaqueHit must hit at exact far distance');
  assert.equal(actual.object, expected.object);
  assert.ok(Math.abs(actual.distance - expected.distance) <= 1e-6);
});

test('parity regression: tiny triangle is not culled by determinant epsilon', () => {
  const geo = new THREE.BufferGeometry();
  const s = 1e-4; // area ~ 5e-9 < 1e-7
  geo.setAttribute('position', new THREE.Float32BufferAttribute([
    -s, -s, -5,
    s, -s, -5,
    0, s, -5,
  ], 3));
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  mesh.updateWorldMatrix(true, true);

  const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1), 0, 10);
  const expected = refFirstOpaqueHit(ray, [mesh]);
  const actual = findFirstOpaqueHit(ray, [mesh]);
  assert.ok(expected, 'Three.js should hit tiny triangle');
  assert.ok(actual, 'findFirstOpaqueHit must hit tiny triangle');
  assert.ok(Math.abs(actual.distance - expected.distance) <= 1e-6);
});

test('parity regression: single material ignores partial geometry.groups', () => {
  const geo = new THREE.BoxGeometry(2, 2, 2);
  geo.clearGroups();
  geo.addGroup(0, 6, 0); // only one face (+X)
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  mesh.position.set(0, 0, -5);
  mesh.updateWorldMatrix(true, true);

  // Shoot at +Z front face which is outside the single group
  const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1), 0, 10);
  const expected = refFirstOpaqueHit(ray, [mesh]);
  const actual = findFirstOpaqueHit(ray, [mesh]);
  assert.ok(expected, 'Three.js should ignore groups for single material');
  assert.ok(actual, 'findFirstOpaqueHit must ignore groups for single material');
  assert.ok(Math.abs(actual.distance - expected.distance) <= 1e-6);
});

test('parity regression: top-level visible=false mesh matches intersectObjects(meshes, false)', () => {
  const hiddenWall = new THREE.Mesh(
    new THREE.BoxGeometry(4, 4, 0.2),
    new THREE.MeshBasicMaterial({ side: THREE.FrontSide }),
  );
  hiddenWall.visible = false;
  hiddenWall.position.set(0, 0, -5);
  hiddenWall.updateWorldMatrix(true, true);

  const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1), 0, 10);
  const expected = refFirstOpaqueHit(ray, [hiddenWall]);
  const actual = findFirstOpaqueHit(ray, [hiddenWall]);
  assert.ok(expected, 'Three.js intersectObjects(meshes, false) hits top-level visible=false mesh');
  assert.ok(actual, 'findFirstOpaqueHit must match top-level visible=false behavior');
  assert.ok(Math.abs(actual.distance - expected.distance) <= 1e-6);
});

test('parity regression: multi-material with empty geometry.groups produces no hit', () => {
  const geo = new THREE.BoxGeometry(2, 2, 2);
  geo.clearGroups();
  const mats = [
    new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
    new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
  ];
  const mesh = new THREE.Mesh(geo, mats);
  mesh.position.set(0, 0, -5);
  mesh.updateWorldMatrix(true, true);

  const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1), 0, 10);
  const expected = refFirstOpaqueHit(ray, [mesh]);
  const actual = findFirstOpaqueHit(ray, [mesh]);
  assert.equal(expected, null, 'Three.js should not hit multi-material mesh with no groups');
  assert.equal(actual, null, 'findFirstOpaqueHit must not hit multi-material mesh with no groups');
});

test('static snapshots refresh after rebase and never cull custom raycasters by geometry', () => {
  const wall = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  wall.geometry.computeBoundingBox();
  const ray = new THREE.Raycaster(new THREE.Vector3(0,0,3), new THREE.Vector3(0,0,-1), 0, 4);
  const options = { staticSnapshot: true, anyHit: true };
  wall.position.x = 20;
  wall.updateMatrixWorld();
  assert.equal(findFirstOpaqueHit(ray, [wall], options), null);
  wall.position.x = 0;
  wall.updateMatrixWorld();
  assert.equal(findFirstOpaqueHit(ray, [wall], options).object, wall);
  wall.position.x = 20;
  wall.updateMatrixWorld();
  wall.raycast = (r, hits) => hits.push({ distance: 1, object: wall });
  assert.equal(findFirstOpaqueHit(ray, [wall], options).distance, 1);
});
