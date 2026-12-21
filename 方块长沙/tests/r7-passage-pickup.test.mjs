import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { CHARACTER_BODY } from '../src/character.mjs';
import {
  createPassageCameraClearance,
  createThirdPersonRig,
  snapshotCameraOccluders,
  nearCameraOccluders,
} from '../src/camera-rig.mjs';
import { decorateWuyiEntrances } from '../src/wuyi-entrances.mjs';
import { GROUND_FLIGHTS, flightOffset } from '../src/wuyi-underground.mjs';
import { getDeliveryRoute } from '../src/delivery-routes.mjs';
import { createRideHud, deliveryPickupTarget } from '../src/game-hud.mjs';
import { setLocale } from '../src/i18n.mjs';

function createCameraRigFixture() {
  const camera = new THREE.PerspectiveCamera(65, 16 / 9, 0.1, 6000);
  return {
    camera,
    rig: createThirdPersonRig(camera),
    clearance: createPassageCameraClearance(camera),
  };
}

function createWuyiEntranceScene() {
  const root = new THREE.Group();
  const entry = { originX: -3072, originZ: 0, furniture: [], pedestrianPaths: [] };
  const mat = new THREE.MeshLambertMaterial();
  const materials = Object.fromEntries(
    ['cream', 'trim', 'clearGlass', 'pavement', 'hedge', 'leaf', 'dark', 'orange', 'glow', 'aqua', 'white', 'wood']
      .map(name => [name, mat]),
  );
  decorateWuyiEntrances(root, entry, () => 62.5, materials, () => {});
  const snapshots = snapshotCameraOccluders(root);
  return { root, entry, snapshots };
}

function createMockHudDoc() {
  const nodes = new Map();
  const makeNode = id => {
    const attrs = new Map();
    const listeners = new Map();
    const node = {
      id,
      hidden: false,
      textContent: '',
      innerHTML: '',
      setAttribute(name, value) { attrs.set(name, String(value)); },
      getAttribute(name) { return attrs.get(name) ?? null; },
      toggleAttribute(name, force) {
        const next = force ?? !attrs.has(name);
        if (next) attrs.set(name, '');
        else attrs.delete(name);
        return next;
      },
      addEventListener(type, fn, opts) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
        opts?.signal?.addEventListener?.('abort', () => listeners.get(type)?.delete(fn));
      },
      click(target = node) {
        for (const fn of [...(listeners.get('click') ?? [])]) {
          fn({ target });
        }
      },
      contains() { return false; },
      closest() { return null; },
      focus() {},
    };
    return node;
  };
  for (const id of [
    'delivery-board', 'delivery-toggle', 'delivery-details', 'delivery-status',
    'delivery-feedback', 'delivery-offers', 'delivery-cancel', 'delivery-direction',
    'delivery-action', 'ride-challenge', 'ride-challenge-status', 'ride-challenge-action',
    'touch-brake', 'touch-wheelie',
  ]) {
    nodes.set(id, makeNode(id));
  }
  return {
    getElementById(id) { return nodes.get(id) ?? null; },
    activeElement: null,
  };
}

test('6C/6D passage & south stair tight clearance keeps forward navigable view instead of staring down at treads', () => {
  const { root, entry, snapshots } = createWuyiEntranceScene();
  const { camera, rig, clearance } = createCameraRigFixture();

  // 1) Tight corner in 6C / 6D / station-ne at level pitch (pitch = 0):
  // Camera must never pitch down steeper than -20 deg when avatar is hidden in a tight spot.
  const transitPaths = entry.pedestrianPaths.filter(
    p => p.id.includes('6C') || p.id.includes('6D') || p.id.includes('station'),
  );
  assert.ok(transitPaths.length >= 3);
  let checkedTightSpots = 0;
  for (const pathItem of transitPaths) {
    for (const pt of pathItem.points) {
      const x = pt.x - entry.originX;
      const z = pt.z - entry.originZ;
      const supportY = pt.y;
      const occluders = nearCameraOccluders(snapshots, root.matrixWorld, { x, y: supportY + CHARACTER_BODY.eyeY, z }, 6.8);
      const eye = clearance.eyeY({ x, z, supportY, feetY: supportY, occluders });
      for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
        clearance.setNear(0, { thirdPerson: true, occluders });
        rig.reset();
        const res = rig.update({
          x, y: supportY, z, yaw, pitch: 0, dt: 0, occluders, passageEyeY: eye,
          orbitMeters: 2.8, anchorHeight: CHARACTER_BODY.eyeY,
          eyeHeight: CHARACTER_BODY.eyeY, targetHeight: CHARACTER_BODY.shoulderY,
        });
        assert.equal(res.rayCount, 5);
        const lookDir = camera.getWorldDirection(new THREE.Vector3());
        const lookPitchDeg = Math.asin(THREE.MathUtils.clamp(lookDir.y, -1, 1)) * 180 / Math.PI;
        if (res.hideAvatar) {
          checkedTightSpots++;
          assert.ok(
            lookPitchDeg > -20,
            `expected forward navigable view in ${pathItem.id} (solved=${res.solvedDistance.toFixed(2)}), got pitch ${lookPitchDeg.toFixed(1)} deg`,
          );
        }
      }
    }
  }
  assert.ok(checkedTightSpots > 0, 'expected tight spots in 6C/6D passage to exercise hideAvatar forward blend');

  // 2) South grand stair (near escalator/rail where solvedDistance < 1.05):
  // Must stay navigable and never collapse into steep downward tread view.
  const flight = GROUND_FLIGHTS[0];
  const wx = -2833;
  const s = 17;
  const wz = flight.z + flight.dz * s;
  const supportY = 62.5 + flightOffset(flight, s) + 0.1;
  const x = wx - entry.originX;
  const z = wz - entry.originZ;
  const stairOccluders = nearCameraOccluders(snapshots, root.matrixWorld, { x, y: supportY + CHARACTER_BODY.eyeY, z }, 6.8);
  const stairEye = clearance.eyeY({ x, z, supportY, feetY: supportY, occluders: stairOccluders });
  clearance.setNear(0, { thirdPerson: true, occluders: stairOccluders });
  rig.reset();
  const tightRes = rig.update({
    x, y: supportY, z, yaw: Math.PI / 2, pitch: 0, dt: 0, occluders: stairOccluders, passageEyeY: stairEye,
    orbitMeters: 2.8, anchorHeight: CHARACTER_BODY.eyeY,
    eyeHeight: CHARACTER_BODY.eyeY, targetHeight: CHARACTER_BODY.shoulderY,
  });
  assert.equal(tightRes.blocked, true);
  assert.equal(tightRes.hideAvatar, true);
  const stairLookDir = camera.getWorldDirection(new THREE.Vector3());
  const stairPitchDeg = Math.asin(THREE.MathUtils.clamp(stairLookDir.y, -1, 1)) * 180 / Math.PI;
  assert.ok(stairPitchDeg > -20, `expected navigable stair pitch > -20 deg, got ${stairPitchDeg.toFixed(1)} deg`);

  // 3) Leaving obstruction smoothly recovers camera distance without overshooting.
  const recovered1 = rig.update({
    x, y: supportY, z, yaw: Math.PI / 2, pitch: 0, dt: 1 / 60, occluders: [], passageEyeY: null,
  });
  assert.ok(recovered1.solvedDistance > tightRes.solvedDistance);
  assert.ok(recovered1.solvedDistance < recovered1.idealDistance);
  let recovered = recovered1;
  for (let i = 0; i < 60; i++) {
    recovered = rig.update({
      x, y: supportY, z, yaw: Math.PI / 2, pitch: 0, dt: 1 / 60, occluders: [], passageEyeY: null,
    });
  }
  assert.ok(recovered.solvedDistance > 2.75 && recovered.solvedDistance <= recovered.idealDistance);
  assert.equal(recovered.hideAvatar, false);
});

test('low passage roof aligns desiredY to passageEyeY and pulls boom in immediately when blocked', () => {
  const { camera, rig } = createCameraRigFixture();
  const roof = new THREE.Mesh(new THREE.BoxGeometry(10, 0.2, 10), new THREE.MeshBasicMaterial());
  roof.position.set(0, 1.85, 0);
  roof.updateMatrixWorld(true);
  const closeWall = new THREE.Mesh(new THREE.BoxGeometry(6, 4, 0.2), new THREE.MeshBasicMaterial());
  closeWall.position.set(0, 1.5, 0.5);
  closeWall.updateMatrixWorld(true);

  const res = rig.update({
    x: 0, y: 0, z: 0, yaw: 0, pitch: 0, dt: 0,
    occluders: [roof, closeWall],
    passageEyeY: 1.55,
  });
  assert.equal(res.blocked, true);
  assert.ok(res.solvedDistance <= 0.3);
  assert.ok(camera.position.y <= 1.55 + 1e-6);
  const lookDir = camera.getWorldDirection(new THREE.Vector3());
  const pitchDeg = Math.asin(THREE.MathUtils.clamp(lookDir.y, -1, 1)) * 180 / Math.PI;
  assert.ok(Math.abs(pitchDeg) < 2, `expected level forward gaze at very tight clearance, got ${pitchDeg.toFixed(2)} deg`);
});

test('deliveryPickupTarget reads route.pickup dynamically, computes relative direction across yaw turns, and guards zero/missing yaw', () => {
  const route = getDeliveryRoute('wuyi-walk-starter');
  assert.ok(route?.pickup, 'wuyi-walk-starter route must exist');
  const px = route.pickup.x;
  const pz = route.pickup.z;

  // Player 63m east of pickup (pickup is due west: dx = -63, dz = 0)
  const cases = [
    { yaw: -Math.PI / 2, expected: '正前方' },
    { yaw: -3 * Math.PI / 4, expected: '右前方' },
    { yaw: Math.PI, expected: '右侧' },
    { yaw: Math.PI / 2, expected: '身后' },
    { yaw: 0, expected: '左侧' },
    { yaw: -Math.PI / 4, expected: '左前方' },
  ];
  for (const { yaw, expected } of cases) {
    const info = deliveryPickupTarget({ x: px + 63, y: route.pickup.y, z: pz, yaw }, route);
    assert.equal(info.relativeDirection, expected);
    assert.equal(info.label, '西');
    assert.equal(info.isGroundPickup, true);
    assert.match(info.line, new RegExp(`地面取货 · ${expected} · 西 · 直线 63 米`));
  }

  // Zero distance: must not fabricate relative direction
  const zeroInfo = deliveryPickupTarget({ x: px, y: route.pickup.y, z: pz, yaw: 0 }, route);
  assert.equal(zeroInfo.relativeDirection, '');
  assert.doesNotMatch(zeroInfo.line, /正前方|右前方|左前方|右侧|左侧|右后方|左后方|身后/);

  // Missing / NaN yaw: must not fabricate relative direction
  const noYawInfo = deliveryPickupTarget({ x: px + 40, y: route.pickup.y, z: pz }, route);
  assert.equal(noYawInfo.relativeDirection, '');
  assert.doesNotMatch(noYawInfo.line, /正前方|右前方|左前方|右侧|左侧|右后方|左后方|身后/);
  const nanYawInfo = deliveryPickupTarget({ x: px + 40, y: route.pickup.y, z: pz, yaw: Number.NaN }, route);
  assert.equal(nanYawInfo.relativeDirection, '');

  // Unverified / non-surface route must not receive 地面取货 tag
  const customUnderground = { routeId: 'custom-ug', name: '地下测试点', surface: false, pickup: { x: px, y: 56, z: pz } };
  const ugInfo = deliveryPickupTarget({ x: px + 20, y: 56, z: pz, yaw: 0 }, customUnderground);
  assert.equal(ugInfo.isGroundPickup, false);
  assert.doesNotMatch(ugInfo.line, /地面取货/);
});

test('deliveryPickupTarget classifies all 8 relative directions accurately in Chinese and English at yaw=0', () => {
  const baseRoute = getDeliveryRoute('wuyi-walk-starter');
  const origin = { x: 0, y: 62.5, z: 0, yaw: 0 };
  const directions = [
    { dx: 0, dz: -1, zh: '正前方', en: 'Ahead' },
    { dx: 1, dz: -1, zh: '右前方', en: 'Front-right' },
    { dx: 1, dz: 0, zh: '右侧', en: 'Right' },
    { dx: 1, dz: 1, zh: '右后方', en: 'Back-right' },
    { dx: 0, dz: 1, zh: '身后', en: 'Behind' },
    { dx: -1, dz: 1, zh: '左后方', en: 'Back-left' },
    { dx: -1, dz: 0, zh: '左侧', en: 'Left' },
    { dx: -1, dz: -1, zh: '左前方', en: 'Front-left' },
  ];

  for (const { dx, dz, zh } of directions) {
    const route = { ...baseRoute, pickup: { ...baseRoute.pickup, x: dx * 20, z: dz * 20 } };
    const info = deliveryPickupTarget(origin, route);
    assert.equal(info.relativeDirection, zh, `expected zh=${zh} for (${dx},${dz}) at yaw=0`);
    assert.match(info.line, new RegExp(`地面取货 · ${zh} ·`));
  }

  try {
    setLocale('en');
    const enBaseRoute = getDeliveryRoute('fuqing-street');
    for (const { dx, dz, zh, en } of directions) {
      const route = { ...enBaseRoute, pickup: { ...enBaseRoute.pickup, x: dx * 20, z: dz * 20 } };
      const info = deliveryPickupTarget(origin, route);
      assert.equal(info.relativeDirection, zh, `relativeDirection token remains canonical for (${dx},${dz})`);
      assert.match(info.line, new RegExp(`Street-level pickup · ${en} ·`), `expected en=${en} for (${dx},${dz}) at yaw=0`);
      assert.doesNotMatch(info.line, /\p{Script=Han}/u);
    }
  } finally {
    setLocale('zh-CN');
  }
});

test('deliveryPickupTarget distinguishes underground, sunken, stairs, null, and English locale', () => {
  const route = getDeliveryRoute('wuyi-walk-starter');
  const state = { x: route.pickup.x + 25, y: 56.2, z: route.pickup.z, yaw: -3 * Math.PI / 4 };

  const ug = deliveryPickupTarget(state, route, { location: { level: 'underground', spaceId: 'wuyi-portal-6C' } });
  assert.equal(ug.level, 'underground');
  assert.match(ug.line, /你在地下通道，请返回地面取货/);

  const sunken = deliveryPickupTarget(state, route, { location: { level: 'sunken', spaceId: 'wuyi-sunken-commercial' } });
  assert.equal(sunken.level, 'sunken');
  assert.match(sunken.line, /你在下沉广场，请返回地面取货/);

  const stairs = deliveryPickupTarget(state, route, { location: { level: 'stairs', spaceId: 'wuyi-sunken-commercial' } });
  assert.equal(stairs.level, 'stairs');
  assert.match(stairs.line, /你在地下通道楼梯，请返回地面取货/);

  // null must NOT be treated as surveyed ground or emit an underground warning
  const unknown = deliveryPickupTarget(state, route, { location: { level: null, spaceId: null } });
  assert.equal(unknown.level, null);
  assert.equal(unknown.levelHint, '');
  assert.doesNotMatch(unknown.line, /地下通道|下沉广场|已在地面/);

  // Bilingual English check
  try {
    setLocale('en');
    const enRoute = getDeliveryRoute('fuqing-street');
    const enState = { x: enRoute.pickup.x + 25, y: enRoute.pickup.y - 6, z: enRoute.pickup.z, yaw: -3 * Math.PI / 4 };
    const enInfo = deliveryPickupTarget(enState, enRoute, { location: { level: 'underground', spaceId: 'wuyi-portal-6C' } });
    assert.match(enInfo.line, /Street-level pickup/);
    assert.match(enInfo.line, /Front-right/);
    assert.match(enInfo.line, /underground passage; return to street level/i);
    assert.doesNotMatch(enInfo.line, /\p{Script=Han}/u);
  } finally {
    setLocale('zh-CN');
  }
});

test('createRideHud pickup marker lifecycle: locate, dedupe, switch, accept, cancel-locate, and dispose', () => {
  const doc = createMockHudDoc();
  const routeA = getDeliveryRoute('wuyi-walk-starter');
  const routeB = getDeliveryRoute('pozi-walk-starter');
  const markerEvents = [];
  let currentLevel = 'underground';
  let delivery = {
    loading: false,
    offers: [
      { ...routeA, pickupDistance: 25, canPickup: false, pickupState: 'far' },
      { ...routeB, pickupDistance: 420, canPickup: false, pickupState: 'far' },
    ],
  };

  const hud = createRideHud({
    doc,
    getDeliveryState: () => delivery,
    getPlayerLocation: () => ({ level: currentLevel, spaceId: currentLevel === 'underground' ? 'wuyi-portal-6C' : null }),
    onPickupMarkerChange: payload => markerEvents.push(payload),
  });

  const state = { x: routeA.pickup.x + 25, y: 56.2, z: routeA.pickup.z, yaw: -Math.PI / 2 };
  hud.update(state);
  // Before locate: no marker emitted
  assert.equal(markerEvents.length, 0);

  // Locate routeA
  doc.getElementById('delivery-offers').click({
    closest: () => ({ dataset: { deliveryRoute: routeA.routeId, deliveryPickup: 'far' }, disabled: false }),
  });
  assert.equal(markerEvents.length, 1);
  assert.equal(markerEvents[0].routeId, routeA.routeId);
  assert.equal(markerEvents[0].point.x, routeA.pickup.x);
  assert.equal(markerEvents[0].point.z, routeA.pickup.z);
  assert.match(doc.getElementById('delivery-status').textContent, /你在地下通道，请返回地面取货/);

  // Turning yaw updates HUD text immediately without re-emitting identical marker payload
  hud.update({ ...state, yaw: Math.PI / 2 });
  assert.equal(markerEvents.length, 1);
  assert.match(doc.getElementById('delivery-status').textContent, /身后/);

  // Switch locate target to routeB
  doc.getElementById('delivery-offers').click({
    closest: () => ({ dataset: { deliveryRoute: routeB.routeId, deliveryPickup: 'far' }, disabled: false }),
  });
  assert.equal(markerEvents.length, 2);
  assert.equal(markerEvents[1].routeId, routeB.routeId);

  // Cancel locate clears marker
  doc.getElementById('delivery-offers').click({
    closest: sel => (sel === '[data-delivery-action="clear-locate"]'
      ? { dataset: { deliveryAction: 'clear-locate' } }
      : null),
  });
  assert.equal(markerEvents.length, 3);
  assert.equal(markerEvents[2], null);

  // Re-locate routeA, then accept order -> marker must clear
  doc.getElementById('delivery-offers').click({
    closest: () => ({ dataset: { deliveryRoute: routeA.routeId, deliveryPickup: 'far' }, disabled: false }),
  });
  assert.equal(markerEvents.length, 4);
  assert.equal(markerEvents[3].routeId, routeA.routeId);

  delivery = {
    run: { status: 'active', routeId: routeA.routeId, runId: 'run-r7-1', nextCheckpoint: 0 },
  };
  hud.update({ ...routeA.pickup, yaw: 0 });
  assert.equal(markerEvents.length, 5);
  assert.equal(markerEvents[4], null);

  // Locate again and dispose -> marker must clear
  delivery = {
    loading: false,
    locatedRouteId: routeA.routeId,
    offers: [{ ...routeA, pickupDistance: 40, canPickup: false, pickupState: 'far' }],
  };
  currentLevel = null;
  hud.update(state);
  assert.equal(markerEvents.length, 6);
  assert.equal(markerEvents[5].routeId, routeA.routeId);

  hud.dispose();
  assert.equal(markerEvents.length, 7);
  assert.equal(markerEvents[6], null);
});

test('world.mjs pickup marker uses zero PointLight, lazy creation, depthTest, and worldRoot floating-origin placement', () => {
  const worldSrc = fs.readFileSync(path.resolve('src/world.mjs'), 'utf8');
  const start = worldSrc.indexOf('function ensureDeliveryPickupMarker()');
  const end = worldSrc.indexOf('function getWuyiLocationAt(point)');
  assert.ok(start > 0 && end > start, 'ensureDeliveryPickupMarker block must exist in world.mjs');
  const block = worldSrc.slice(start, end);
  assert.doesNotMatch(block, /new\s+THREE\.PointLight\b|PointLight\s*\(/, 'pickup marker must never create a PointLight');
  assert.match(block, /depthTest:\s*true/, 'pickup marker materials must keep depthTest enabled');
  assert.match(block, /worldRoot\.add\(marker\)/, 'pickup marker must attach to worldRoot for floating-origin compatibility');
  assert.match(block, /baseY \+ 0\.06/, 'pickup marker must apply slight vertical lift to prevent Z-fighting');
});
