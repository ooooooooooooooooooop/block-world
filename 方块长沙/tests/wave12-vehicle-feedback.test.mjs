import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { VEHICLE_CATALOG } from '../src/vehicle-contract.mjs';
import { createVehicleModel } from '../src/vehicle-models.mjs';

const matrix = new THREE.Matrix4();

function instanceScale(mesh, index) {
  mesh.getMatrixAt(index, matrix);
  const e = matrix.elements;
  return Math.hypot(e[0], e[1], e[2]) + Math.hypot(e[4], e[5], e[6]) + Math.hypot(e[8], e[9], e[10]);
}

test('all 24 vehicles keep 0 PointLights, shared BoxGeometry, and opaque materials', t => {
  for (const id of Object.keys(VEHICLE_CATALOG)) {
    const vehicle = createVehicleModel(id);
    t.after(vehicle.dispose);
    const boxGeometries = new Set();
    let pointLights = 0;
    vehicle.root.traverse(node => {
      if (node.isPointLight || node.isLight) pointLights++;
      if (node.isMesh) {
        assert.ok(node.isInstancedMesh, `${id}: expected InstancedMesh for ${node.name}`);
        if (node.geometry.type === 'BoxGeometry') boxGeometries.add(node.geometry);
        assert.equal(Boolean(node.material.transparent), false, `${id}:${node.name} must stay opaque`);
      }
    });
    assert.equal(pointLights, 0, `${id}: must add 0 lights`);
    assert.equal(boxGeometries.size, 1, `${id}: must share one BoxGeometry`);
    const state = vehicle.getFeedbackState();
    assert.equal(state.counts.pointLights, 0);
  }
});

test('brake lights use emissive expression and report unwired vs explicit state', t => {
  for (const id of ['bike', 'scooter', 'sport-moto', 'changsha-taxi', 'food-van', 'supercar']) {
    const scene = new THREE.Group();
    const vehicle = createVehicleModel(id);
    t.after(vehicle.dispose);
    scene.add(vehicle.root);

    const brakeMesh = vehicle.root.getObjectByName('fx-brake-lamps');
    assert.ok(brakeMesh?.isInstancedMesh, `${id}: fx-brake-lamps exists`);

    vehicle.update({ speed: 8, dt: 0.016 });
    assert.equal(brakeMesh.visible, false);
    assert.equal(brakeMesh.material.emissiveIntensity, 0);
    assert.equal(vehicle.getFeedbackState().wiring.braking, 'unwired');

    vehicle.update({ speed: 6, braking: true, dt: 0.016 });
    assert.equal(brakeMesh.visible, true);
    assert.ok(brakeMesh.material.emissiveIntensity > 1.0);
    assert.equal(vehicle.getFeedbackState().wiring.braking, 'explicit');
    assert.equal(vehicle.getFeedbackState().braking, true);

    vehicle.update({ speed: 6, braking: false, dt: 0.016 });
    assert.equal(brakeMesh.visible, false);
    assert.equal(brakeMesh.material.emissiveIntensity, 0);
  }
});

test('turn signals support explicit left/right switching, hazard, blink cycle, and steer fallback', t => {
  const vehicle = createVehicleModel('changsha-taxi');
  t.after(vehicle.dispose);
  const turnMesh = vehicle.root.getObjectByName('fx-turn-signals');
  assert.ok(turnMesh?.isInstancedMesh);
  assert.equal(turnMesh.count, 4);

  // Unwired when neither turnSignal nor significant steer is present.
  vehicle.update({ steer: 0.01, dt: 0.016 });
  assert.equal(turnMesh.visible, false);
  assert.equal(vehicle.getFeedbackState().wiring.turnSignal, 'unwired');

  // Steer fallback when explicit turnSignal is omitted.
  vehicle.update({ steer: 0.18, dt: 0.016 });
  assert.equal(turnMesh.visible, true);
  assert.equal(vehicle.getFeedbackState().turnSignal, 'left');
  assert.equal(vehicle.getFeedbackState().wiring.turnSignal, 'steer-fallback');
  assert.ok(instanceScale(turnMesh, 0) > 0 && instanceScale(turnMesh, 1) > 0);
  assert.equal(instanceScale(turnMesh, 2), 0);
  assert.equal(instanceScale(turnMesh, 3), 0);

  // Switch immediately to right.
  vehicle.update({ turnSignal: 'right', steer: 0, dt: 0.016 });
  assert.equal(turnMesh.visible, true);
  assert.equal(vehicle.getFeedbackState().turnSignal, 'right');
  assert.equal(vehicle.getFeedbackState().wiring.turnSignal, 'explicit');
  assert.equal(instanceScale(turnMesh, 0), 0);
  assert.equal(instanceScale(turnMesh, 1), 0);
  assert.ok(instanceScale(turnMesh, 2) > 0 && instanceScale(turnMesh, 3) > 0);

  // Advance into OFF half-cycle (period 0.72s, duty 0.5 -> 0.36s..0.72s is off).
  for (let i = 0; i < 4; i++) vehicle.update({ turnSignal: 'right', dt: 0.1 });
  assert.equal(vehicle.getFeedbackState().blinkOn, false);
  assert.equal(turnMesh.visible, false);

  // Advance back into ON half-cycle.
  for (let i = 0; i < 4; i++) vehicle.update({ turnSignal: 'right', dt: 0.1 });
  assert.equal(vehicle.getFeedbackState().blinkOn, true);
  assert.equal(turnMesh.visible, true);

  // Hazard lights activate both sides.
  vehicle.update({ turnSignal: 'hazard', dt: 0.016 });
  assert.equal(turnMesh.visible, true);
  for (let i = 0; i < 4; i++) assert.ok(instanceScale(turnMesh, i) > 0);
});

test('wet spray activates only on valid road surface with sufficient speed and turns off when rain stops', t => {
  const vehicle = createVehicleModel('urban-suv');
  t.after(vehicle.dispose);
  const sprayMesh = vehicle.root.getObjectByName('fx-wet-spray');
  assert.ok(sprayMesh?.isInstancedMesh);

  // Unwired road surface -> disabled even when wet & fast.
  vehicle.update({ wetness: 1, speed: 10, dt: 0.016 });
  assert.equal(sprayMesh.visible, false);
  assert.equal(vehicle.getFeedbackState().wiring.roadSurface, 'unwired');

  // Off-road surface -> disabled.
  vehicle.update({ wetness: 1, speed: 10, roadSurface: 'grass', dt: 0.016 });
  assert.equal(sprayMesh.visible, false);
  assert.equal(vehicle.getFeedbackState().validRoadSurface, false);

  // Valid road surface but speed too low -> disabled.
  vehicle.update({ wetness: 1, speed: 1.0, roadSurface: 'avenue', dt: 0.016 });
  assert.equal(sprayMesh.visible, false);

  // Valid road + wet + speed >= 2.0 m/s -> enabled.
  vehicle.update({ wetness: 1, speed: 9, roadSurface: 'avenue', dt: 0.05 });
  assert.equal(sprayMesh.visible, true);
  assert.equal(vehicle.getFeedbackState().sprayActive, true);
  assert.ok(vehicle.getFeedbackState().sprayIntensity > 0);

  // Rain stops -> spray turns off immediately.
  vehicle.update({ wetness: 0, speed: 9, roadSurface: 'avenue', dt: 0.05 });
  assert.equal(sprayMesh.visible, false);
  assert.equal(vehicle.getFeedbackState().sprayActive, false);
});

test('parking suppresses all feedback fx and unparking restores them', t => {
  const scene = new THREE.Group();
  const vehicle = createVehicleModel('scooter');
  t.after(vehicle.dispose);
  scene.add(vehicle.root);

  const brakeMesh = vehicle.root.getObjectByName('fx-brake-lamps');
  const turnMesh = vehicle.root.getObjectByName('fx-turn-signals');
  const sprayMesh = vehicle.root.getObjectByName('fx-wet-spray');

  const activePose = {
    braking: true,
    turnSignal: 'left',
    wetness: 1,
    roadSurface: 'street',
    speed: 7,
    dt: 0.016,
  };
  vehicle.update(activePose);
  assert.equal(brakeMesh.visible, true);
  assert.equal(turnMesh.visible, true);
  assert.equal(sprayMesh.visible, true);

  vehicle.park();
  assert.equal(brakeMesh.visible, false);
  assert.equal(turnMesh.visible, false);
  assert.equal(sprayMesh.visible, false);
  assert.equal(vehicle.getFeedbackState().parked, true);

  // Updating while parked must keep fx off.
  vehicle.update(activePose);
  assert.equal(brakeMesh.visible, false);
  assert.equal(turnMesh.visible, false);
  assert.equal(sprayMesh.visible, false);

  vehicle.unpark();
  vehicle.update(activePose);
  assert.equal(brakeMesh.visible, true);
  assert.equal(turnMesh.visible, true);
  assert.equal(sprayMesh.visible, true);
});

test('vehicle switching and disposal isolate state and dispose fx resources cleanly', () => {
  const scene = new THREE.Group();
  const first = createVehicleModel('changsha-taxi');
  scene.add(first.root);
  first.update({ braking: true, turnSignal: 'right', wetness: 1, roadSurface: 'avenue', speed: 12, dt: 0.05 });

  const fxMeshes = [
    first.root.getObjectByName('fx-brake-lamps'),
    first.root.getObjectByName('fx-turn-signals'),
    first.root.getObjectByName('fx-wet-spray'),
  ];
  const disposals = new Map();
  for (const mesh of fxMeshes) {
    for (const res of [mesh, mesh.material]) {
      disposals.set(res, 0);
      res.addEventListener('dispose', () => disposals.set(res, disposals.get(res) + 1));
    }
  }

  first.dispose();
  first.dispose();
  first.update({ braking: true });
  assert.equal(scene.children.length, 0);
  assert.equal(first.root.children.length, 0);
  assert.ok([...disposals.values()].every(count => count === 1));

  // Switching to a second vehicle starts with clean default feedback state.
  const second = createVehicleModel('heavy-adv');
  scene.add(second.root);
  second.update({ dt: 0.016 });
  const state = second.getFeedbackState();
  assert.equal(state.braking, false);
  assert.equal(state.turnSignal, 'off');
  assert.equal(state.sprayActive, false);
  second.dispose();
});
