import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import {
  createMetroTrainVoxel,
  METRO_CAR_COUNT,
  METRO_LINE_COLOURS,
} from '../src/metro-train-voxel.mjs';
import {
  buildPlatformScreenDoors,
  buildStationNameSign,
  buildArrivalDisplayScreen,
  buildFareGates,
  createMetroStationKit,
} from '../src/metro-station-kit.mjs';

test('createMetroTrainVoxel builds 6-car instanced train with line colours and idempotent dispose', () => {
  const scene = new THREE.Scene();
  for (let line = 1; line <= 6; line++) {
    const lineId = `line-${line}`;
    const train = createMetroTrainVoxel({ lineId, nightWeight: 0.8 });
    assert.equal(train.carCount, METRO_CAR_COUNT);
    assert.equal(train.lineColour, METRO_LINE_COLOURS[lineId]);
    assert.equal(train.parts.isInstancedMesh, true);
    assert.equal(train.glowParts.isInstancedMesh, true);

    scene.add(train.root);
    train.setPose({ x: 100, y: 5, z: -200, yaw: 1.2 });
    assert.equal(train.root.position.x, 100);
    assert.equal(train.root.position.y, 5);
    assert.equal(train.root.position.z, -200);
    assert.equal(train.root.rotation.y, 1.2);

    train.setDoorOpen(1);
    train.setNightWeight(0.2);

    train.dispose();
    train.dispose(); // idempotent
    assert.equal(train.isDisposed(), true);
    assert.equal(scene.children.length, 0);
  }
});

test('metro-station-kit builders honour groundAt, yaw, and idempotent dispose', () => {
  const scene = new THREE.Scene();
  const groundAt = (x, z) => x * 0.01 + z * 0.02 + 10;

  const psd = buildPlatformScreenDoors({ x: 100, z: 50, yaw: 0.5, lineId: 'line-2', groundAt });
  assert.equal(psd.root.position.y, groundAt(100, 50));
  assert.equal(psd.root.rotation.y, 0.5);
  psd.setDoorOpen(0.8);

  const sign = buildStationNameSign({ x: 100, z: 50, yaw: 0.5, stationName: '五一广场', groundAt });
  assert.equal(sign.root.position.y, groundAt(100, 50));

  const screen = buildArrivalDisplayScreen({ x: 100, z: 50, yaw: 0.5, etaSeconds: 30, groundAt });
  screen.update({ etaSeconds: 10, statusText: '即将进站' });
  screen.setNightWeight(1.0);

  const gates = buildFareGates({ x: 100, z: 50, yaw: 0.5, gateCount: 4, mode: 'entry', groundAt });
  gates.setGateOpen(1);

  const kit = createMetroStationKit({ x: 10, z: 20, yaw: 1.0, lineId: 'line-4', groundAt });
  scene.add(psd.root, sign.root, screen.root, gates.root, kit.root);
  assert.equal(scene.children.length, 5);

  psd.dispose(); psd.dispose();
  sign.dispose(); sign.dispose();
  screen.dispose(); screen.dispose();
  gates.dispose(); gates.dispose();
  kit.dispose(); kit.dispose();
  assert.equal(scene.children.length, 0);
});

test('voxel train and station kit defend against null, non-object, and NaN inputs', () => {
  const train = createMetroTrainVoxel(null);
  train.setPose(null);
  train.setPose({ x: NaN, y: NaN, z: NaN, yaw: NaN });
  train.setDoorOpen(NaN);
  train.setNightWeight(NaN);
  train.dispose();

  for (const fn of [
    buildPlatformScreenDoors,
    buildStationNameSign,
    buildArrivalDisplayScreen,
    buildFareGates,
    createMetroStationKit,
  ]) {
    const obj = fn(null);
    assert.ok(obj.root.isGroup);
    obj.dispose();
    obj.dispose();

    const objNan = fn({ x: NaN, z: NaN, yaw: NaN, doorCount: NaN, gateCount: NaN });
    assert.equal(Number.isFinite(objNan.root.position.x), true);
    assert.equal(Number.isFinite(objNan.root.position.z), true);
    objNan.dispose();
  }
});

test('WP-17 runtime modules contain zero PointLight and zero requestAnimationFrame', async () => {
  const files = [
    '../src/metro-network.mjs',
    '../src/metro-ride-session.mjs',
    '../src/metro-train-voxel.mjs',
    '../src/metro-station-kit.mjs',
  ];
  for (const rel of files) {
    const src = await readFile(new URL(rel, import.meta.url), 'utf8');
    assert.equal(src.includes('PointLight('), false, `${rel} must not contain PointLight(`);
    assert.equal(src.includes('requestAnimationFrame('), false, `${rel} must not contain requestAnimationFrame(`);
  }
});
