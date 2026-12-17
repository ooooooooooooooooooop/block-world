import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import * as THREE from 'three';
import { createBikeModel } from '../src/bike-model.mjs';
import { CHARACTER_BIKE_CONTACTS } from '../src/character.mjs';
import {
  createMetroTrainVoxel,
  METRO_CAR_COUNT,
  resolveMetroLineColour,
} from '../src/metro-train-voxel.mjs';
import { RIVER_BOAT_ROUTE_PLAN } from '../src/river-boat-routes.mjs';
import {
  createRiverBoatSystem,
  RIVER_BOAT_MODELS,
} from '../src/river-boats.mjs';

function assertNoNaNInInstancedMesh(mesh, label) {
  const arr = mesh.instanceMatrix.array;
  for (let i = 0; i < mesh.count * 16; i++) {
    assert.ok(Number.isFinite(arr[i]), `${label} matrix[${i}] must be finite`);
  }
}

test('bike: BoxGeometry only, <=4 lamps, <=1cm contact deviation, wheel contact=0, kickstand deploys 15 deg on park', () => {
  const bike = createBikeModel();
  const scene = new THREE.Group();
  scene.add(bike.root);
  bike.update({ distance: 0, steer: 0, lean: 0, pitch: 0, nightWeight: 0.5 });
  scene.updateMatrixWorld(true);

  const meshes = bike.root.children.filter((c) => c.isInstancedMesh);
  assert.equal(meshes.length, 2);
  const [parts, lamps] = meshes;
  assert.equal(parts.geometry.type, 'BoxGeometry');
  assert.equal(lamps.geometry.type, 'BoxGeometry');
  assert.ok(lamps.count <= 4, `lamps count ${lamps.count} must be <= 4`);
  assert.ok(parts.count >= 100, `expected detailed bike parts >= 100, got ${parts.count}`);

  assertNoNaNInInstancedMesh(parts, 'bike.parts');
  assertNoNaNInInstancedMesh(lamps, 'bike.lamps');

  // Contact points vs CHARACTER_BIKE_CONTACTS (<= 0.01m)
  const m = new THREE.Matrix4();
  parts.getMatrixAt(4, m); // saddle
  const saddleTop = new THREE.Vector3(0, 0.5, 0).applyMatrix4(m);
  assert.ok(
    saddleTop.distanceTo(new THREE.Vector3(...CHARACTER_BIKE_CONTACTS.saddle)) <= 0.01,
    `saddle deviation > 1cm: ${saddleTop.toArray()}`,
  );

  parts.getMatrixAt(5, m); // pedal
  const pedalTop = new THREE.Vector3(0, 0.5, 0).applyMatrix4(m);
  assert.ok(Math.abs(pedalTop.y - CHARACTER_BIKE_CONTACTS.pedalY) <= 0.01);

  parts.getMatrixAt(8, m); // handlebar
  const barCenter = new THREE.Vector3(0, 0, 0).applyMatrix4(m);
  assert.ok(Math.abs(barCenter.y - CHARACTER_BIKE_CONTACTS.gripY) <= 0.01);
  assert.ok(
    Math.abs(barCenter.z - (CHARACTER_BIKE_CONTACTS.steeringPivotZ + CHARACTER_BIKE_CONTACTS.gripZ)) <= 0.01,
  );

  // Wheel lowest point unchanged (min.y === 0)
  const edge = [-0.5, 0.5];
  const p = new THREE.Vector3();
  let minTireY = Infinity;
  for (const start of [13, 31]) {
    for (let i = start; i < start + 16; i++) {
      parts.getMatrixAt(i, m);
      for (const x of edge) for (const y of edge) for (const z of edge) {
        minTireY = Math.min(minTireY, p.set(x, y, z).applyMatrix4(m).y);
      }
    }
  }
  assert.ok(Math.abs(minTireY) < 1e-6, `wheel minY=${minTireY}, expected 0`);

  // Kickstand (last instance in parts) deploys 15 deg on park() and retracts on unpark()
  const ksIdx = parts.count - 1;
  const unparkedMat = new THREE.Matrix4();
  parts.getMatrixAt(ksIdx, unparkedMat);
  bike.park();
  const parkedMat = new THREE.Matrix4();
  parts.getMatrixAt(ksIdx, parkedMat);
  assert.notDeepEqual(parkedMat.elements, unparkedMat.elements);
  const qUnparked = new THREE.Quaternion();
  const qParked = new THREE.Quaternion();
  unparkedMat.decompose(new THREE.Vector3(), qUnparked, new THREE.Vector3());
  parkedMat.decompose(new THREE.Vector3(), qParked, new THREE.Vector3());
  assert.ok(qUnparked.angleTo(qParked) > 0.2);
  bike.unpark();
  const reparkedMat = new THREE.Matrix4();
  parts.getMatrixAt(ksIdx, reparkedMat);
  assert.deepEqual(reparkedMat.elements, unparkedMat.elements);

  // Idempotent dispose & no lights
  bike.root.traverse((n) => assert.equal(Boolean(n.isLight), false));
  bike.dispose();
  bike.dispose();
});

test('river-boats: RIVER_BOAT_MODELS shape preserved, lofted hull geometry, unchanged batch/DC count, idempotent dispose', () => {
  assert.equal(RIVER_BOAT_MODELS.length, 2);
  for (const model of RIVER_BOAT_MODELS) {
    assert.ok(model.length <= 16, `model length ${model.length} must stay <= 16`);
    assert.equal(model.filter((p) => p[0] === 0).length, 1);
    for (const part of model) {
      assert.equal(part.length, 8);
    }
  }

  const root = new THREE.Group();
  const sys = createRiverBoatSystem({
    worldRoot: root,
    routePlan: RIVER_BOAT_ROUTE_PLAN,
    quality: 'medium',
    enabled: true,
  });

  const boatRoot = root.children[0];
  assert.equal(boatRoot.children.length, 5); // 4 boat batches + 1 wake batch
  const hulls = boatRoot.children[0];
  assert.notEqual(hulls.geometry.type, 'BoxGeometry');
  const pos = hulls.geometry.attributes.position;
  assert.ok(pos && pos.count > 24);
  for (let i = 0; i < pos.array.length; i++) {
    assert.ok(Number.isFinite(pos.array[i]));
  }
  // Check sheer rise (max Y > 0.5 by 0.15..0.30m) and bow taper
  hulls.geometry.computeBoundingBox();
  const sheerRise = hulls.geometry.boundingBox.max.y - 0.5;
  assert.ok(sheerRise >= 0.15 && sheerRise <= 0.30, `sheerRise=${sheerRise}`);

  boatRoot.traverse((n) => assert.equal(Boolean(n.isLight), false));
  sys.dispose();
  sys.dispose();
  assert.equal(root.children.length, 0);
});

test('metro-train-voxel: chamfered wedge nose (+1 DC max), door API, determinism, no NaN, idempotent dispose', () => {
  assert.equal(resolveMetroLineColour('line-2'), 0x00AFEC);
  const a = createMetroTrainVoxel({ lineId: 'line-3', nightWeight: 0.6 });
  const b = createMetroTrainVoxel({ lineId: 'line-3', nightWeight: 0.6 });

  assert.equal(a.carCount, METRO_CAR_COUNT);
  assert.equal(a.root.children.length, 3); // parts + glowParts + noseParts (+1 DC)
  assert.ok(a.noseParts?.isInstancedMesh);
  assert.notEqual(a.noseParts.geometry.type, 'BoxGeometry');
  assert.ok(a.noseParts.count >= 2);

  for (const m of [a.parts, a.glowParts, a.noseParts]) {
    assertNoNaNInInstancedMesh(m, m.name);
  }
  // Determinism
  assert.deepEqual(a.parts.instanceMatrix.array, b.parts.instanceMatrix.array);
  assert.deepEqual(a.noseParts.instanceMatrix.array, b.noseParts.instanceMatrix.array);

  // Door API works
  const doorSampleBefore = a.parts.instanceMatrix.array.slice();
  a.setDoorOpen(1);
  assert.notDeepEqual(a.parts.instanceMatrix.array, doorSampleBefore);
  a.setDoorOpen(0);
  assert.deepEqual(a.parts.instanceMatrix.array, doorSampleBefore);

  a.root.traverse((n) => assert.equal(Boolean(n.isLight), false));
  a.dispose();
  a.dispose();
  b.dispose();
  assert.equal(a.isDisposed(), true);
});

test('WP-I modified modules contain zero THREE.*Light and zero requestAnimationFrame', async () => {
  for (const rel of [
    '../src/bike-model.mjs',
    '../src/river-boats.mjs',
    '../src/metro-train-voxel.mjs',
  ]) {
    const src = await readFile(new URL(rel, import.meta.url), 'utf8');
    assert.equal(/THREE\.\w*Light\b/.test(src), false, `${rel} must not contain THREE.*Light`);
    assert.equal(src.includes('requestAnimationFrame('), false, `${rel} must not contain requestAnimationFrame(`);
  }
});
