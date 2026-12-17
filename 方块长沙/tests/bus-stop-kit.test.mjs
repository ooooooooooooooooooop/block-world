import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createBusStopKit } from '../src/bus-stop-kit.mjs';
import { applyBusLivery, createSimpleBusModel, resolveBusLiveryColour } from '../src/bus-livery.mjs';

test('createBusStopKit builds shelter, pole, self-emissive electronic sign with authored-local ETA, 0 PointLight, idempotent dispose', () => {
  const scene = new THREE.Group();
  let clockMs = 8 * 3_600_000;

  const kit = createBusStopKit({
    stop: { id: 'stop:node:1001', name: '五一广场北', x: -2864, z: 124 },
    routes: [
      { id: 'bus:rel:1', lineRef: '立珊', to: '中南大学学生公寓', colour: '#c8372d', headway: { peakMinutes: 6, offPeakMinutes: 10 } },
      { id: 'bus:rel:2', lineRef: '大科城2', to: '高叶塘', colour: '#1e6fd9', headway: { peakMinutes: 8, offPeakMinutes: 12 } },
    ],
    now: () => clockMs,
    groundAt: () => 62.5,
    heading: 0.25,
  });

  scene.add(kit.root);

  // Position & groundAt
  assert.equal(kit.root.position.x, -2864);
  assert.equal(kit.root.position.y, 62.5);
  assert.equal(kit.root.position.z, 124);

  // Shelter, pole, electronic sign all exist
  assert.ok(kit.shelter && kit.shelter.children.length >= 6);
  assert.ok(kit.pole && kit.pole.children.length >= 3);
  assert.ok(kit.electronicSign && kit.electronicSign.children.length >= 2);

  // Electronic sign is self-emissive and has zero PointLight anywhere in subtree
  assert.ok(kit.screenMesh.material.emissiveIntensity > 0);
  let pointLightCount = 0;
  kit.root.traverse((obj) => {
    if (obj.isPointLight) pointLightCount += 1;
  });
  assert.equal(pointLightCount, 0, 'Bus stop kit must contain 0 PointLight');

  // Electronic sign displays "下一班约 X 分钟" and marks schedule as authored-local
  assert.equal(kit.scheduleSource, 'authored-local');
  const display = kit.getDisplayState();
  assert.equal(display.scheduleSource, 'authored-local');
  assert.equal(display.arrivals.length, 2);
  for (const item of display.arrivals) {
    assert.match(item.text, /^下一班约 \d+ 分钟$/);
    assert.equal(item.source, 'authored-local');
  }

  // Update advances arrival countdown without rAF
  clockMs += 3 * 60_000;
  const updated = kit.update(clockMs);
  assert.equal(updated.length, 2);
  assert.match(updated[0].text, /^下一班约 \d+ 分钟$/);

  // Idempotent dispose
  kit.dispose();
  kit.dispose();
  assert.equal(scene.children.length, 0);
  assert.equal(kit.getDisplayState().disposed, true);
  assert.deepEqual(kit.update(clockMs), []);
});

test('createBusStopKit defends against null, non-object, and NaN inputs', () => {
  assert.throws(() => createBusStopKit(null), TypeError);
  assert.throws(() => createBusStopKit({ stop: null }), TypeError);
  assert.throws(() => createBusStopKit({ stop: { x: Number.NaN, z: 10 } }), TypeError);
  assert.throws(() => createBusStopKit({ stop: { x: 0, z: 0 }, heading: Number.NaN }), RangeError);

  const kit = createBusStopKit({
    stop: { x: 10, z: 20 },
    routes: null,
    groundAt: () => Number.NaN,
    now: () => Number.NaN,
  });
  assert.equal(kit.root.position.y, 0);
  assert.deepEqual(kit.getDisplayState().arrivals, []);
  kit.dispose();
});

test('applyBusLivery clones materials, applies colour and route badges, and never mutates shared original materials', () => {
  // Build two buses sharing the exact same body material instance
  const sharedBodyMat = new THREE.MeshStandardMaterial({ color: 0x112233 });
  const sharedGlassMat = new THREE.MeshStandardMaterial({ color: 0x334455 });
  const originalHex = sharedBodyMat.color.getHex();

  function makeSharedBus(name) {
    const group = new THREE.Group();
    group.name = name;
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.5, 1.4, 10.6), sharedBodyMat);
    body.name = 'bus-body-lower';
    body.userData.paintable = true;
    const glass = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.0, 10.0), sharedGlassMat);
    glass.name = 'bus-windows';
    glass.userData.paintable = false;
    glass.position.y = 1.6;
    group.add(body, glass);
    return { root: group, body, glass };
  }

  const busA = makeSharedBus('bus-a');
  const busB = makeSharedBus('bus-b');

  const liveryA = applyBusLivery(busA, { lineRef: '立珊', colour: '#c8372d' });
  const liveryB = applyBusLivery(busB, { lineRef: '大科城2', colour: '#1e6fd9' });

  assert.equal(liveryA.ok, true);
  assert.equal(liveryB.ok, true);
  assert.equal(liveryA.label, '立珊');
  assert.equal(liveryB.label, '大科城2');

  // Shared original material must remain completely untouched
  assert.equal(sharedBodyMat.color.getHex(), originalHex, 'Original shared material must not be mutated');
  assert.notEqual(busA.body.material, sharedBodyMat, 'Bus A body material must be a clone');
  assert.notEqual(busB.body.material, sharedBodyMat, 'Bus B body material must be a clone');
  assert.notEqual(busA.body.material, busB.body.material);

  assert.equal(busA.body.material.color.getHex(), 0xc8372d);
  assert.equal(busB.body.material.color.getHex(), 0x1e6fd9);
  // Glass remains untouched
  assert.equal(busA.glass.material, sharedGlassMat);

  // Route badges attached (front, rear, left, right)
  assert.equal(liveryA.badges.length, 4);
  assert.equal(liveryB.badges.length, 4);

  // Disposing livery restores original material cleanly and is idempotent
  liveryA.dispose();
  liveryA.dispose();
  assert.equal(busA.body.material, sharedBodyMat);
  assert.equal(sharedBodyMat.color.getHex(), originalHex);

  liveryB.dispose();
  sharedBodyMat.dispose();
  sharedGlassMat.dispose();
});

test('applyBusLivery and createSimpleBusModel defend against invalid inputs', () => {
  assert.equal(applyBusLivery(null, { lineRef: '1' }).ok, false);
  assert.equal(applyBusLivery({}, { lineRef: '1' }).ok, false);

  const bus = createSimpleBusModel();
  assert.equal(applyBusLivery(bus, null).ok, false);
  assert.equal(applyBusLivery(bus, { lineRef: '' }).ok, false);

  const applied = applyBusLivery(bus, { lineRef: '7', colour: Number.NaN });
  assert.equal(applied.ok, true);
  assert.equal(applied.label, '7路');
  assert.equal(applied.colour, resolveBusLiveryColour({ lineRef: '7' }));

  applied.dispose();
  bus.dispose();
  bus.dispose();
});
