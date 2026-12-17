import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createAircraftVoxel } from '../src/aircraft-voxel.mjs';
import { createMaglevVoxel } from '../src/maglev-voxel.mjs';
import { createAirportEdgePortal } from '../src/airport-edge-portal.mjs';

function countPointLights(root) {
  let count = 0;
  root.traverse((obj) => {
    if (obj.isPointLight || obj.type === 'PointLight') count += 1;
  });
  return count;
}

test('createAircraftVoxel uses emissive-only lights (0 PointLight) and idempotent dispose()', () => {
  const aircraft = createAircraftVoxel({ scale: 1 });
  assert.equal(countPointLights(aircraft.root), 0);

  aircraft.update({
    position: { x: 10500, y: 1200, z: 900 },
    headingDeg: 176.86,
    pitchDeg: 5,
    lights: {
      navPortRed: { intensity: 1 },
      navStarboardGreen: { intensity: 1 },
      tailWhite: { intensity: 0.9 },
      strobe: { active: true, intensity: 1 },
      beacon: { active: true, intensity: 0.8 },
      landing: { active: true, intensity: 0.7 },
    },
    contrail: { active: true, opacity: 0.6, lengthMeters: 240 },
  });

  assert.equal(aircraft.root.position.x, 10500);
  assert.equal(aircraft.root.position.y, 1200);
  const contrailMesh = aircraft.root.getObjectByName('contrail-1');
  assert.equal(contrailMesh.visible, true);

  // Defensive update with null/NaN
  aircraft.update(null);
  aircraft.update({ position: { x: NaN, y: Infinity, z: undefined }, headingDeg: NaN });
  assert.equal(aircraft.root.position.x, 10500);

  // Idempotent dispose
  assert.equal(aircraft.isDisposed(), false);
  aircraft.dispose();
  assert.equal(aircraft.isDisposed(), true);
  assert.doesNotThrow(() => aircraft.dispose());
  assert.doesNotThrow(() => aircraft.update({ position: { x: 0, y: 0, z: 0 } }));
});

test('createMaglevVoxel builds red-white trainset with 0 PointLight and idempotent dispose()', () => {
  const train = createMaglevVoxel({ cars: 3 });
  assert.equal(countPointLights(train.root), 0);
  assert.ok(train.root.getObjectByName('car-0-body'));
  assert.ok(train.root.getObjectByName('car-1-stripe'));
  assert.ok(train.root.getObjectByName('front-nose-tip'));

  train.update(null);
  train.update({ night: true, direction: 'inbound' });

  train.dispose();
  assert.equal(train.isDisposed(), true);
  assert.doesNotThrow(() => train.dispose());
});

test('createAirportEdgePortal exposes flightProducts: [], 0 PointLight, and idempotent dispose()', () => {
  const scene = new THREE.Scene();
  const portal = createAirportEdgePortal(null);
  scene.add(portal.root);

  assert.equal(countPointLights(portal.root), 0);
  assert.equal(portal.sourceTag, 'authored-local');
  assert.deepEqual(portal.flightProducts, []);
  assert.equal(portal.canPurchaseFlight(), false);

  const boardClear = portal.update(11, 'clear');
  assert.ok(Array.isArray(boardClear) && boardClear.length >= 4);
  assert.ok(boardClear.every(row => row.sourceTag === 'authored-local'));

  const boardStorm = portal.update(NaN, 'storm');
  assert.ok(boardStorm.every(row => row.status === '天气延误'));

  portal.dispose();
  assert.equal(portal.isDisposed(), true);
  assert.equal(portal.root.parent, null);
  assert.doesNotThrow(() => portal.dispose());
});
