import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { createWorld } from '../src/world.mjs';
import { createSourceModelKit } from '../src/source-model-sites.mjs';
import { VENUES, ensureChangshaBuildingInteriors, createOsmBuildingVenueSpec } from '../src/venue-registry.mjs';
import { createVenueInstance } from '../src/venue-runtime.mjs';
import { crossedStaticDoor, doorCoordinates, outdoorVenueInteraction, evaluateThresholdExit } from '../src/walk-safety.mjs';
import { computeBuildingEntrance } from '../src/world/retail-frontage.mjs';
import { streetPlayControls, resolveHudNavigation } from '../src/game-hud.mjs';
import { resolveUnifiedInteractionFrame } from '../src/actor-interaction.mjs';

await ensureChangshaBuildingInteriors();

const CHUNK_SIZE = 1024;
const chunkCache = new Map();
function loadChunk(key) {
  if (!chunkCache.has(key)) {
    chunkCache.set(key, JSON.parse(readFileSync(new URL(`../data/chunks/${key}.json`, import.meta.url), 'utf8')));
  }
  return chunkCache.get(key);
}
const manifestMeta = JSON.parse(readFileSync(new URL('../data/world-manifest.json', import.meta.url), 'utf8'));

const wrapPi = value => {
  let v = value;
  while (v > Math.PI) v -= Math.PI * 2;
  while (v < -Math.PI) v += Math.PI * 2;
  return v;
};

function pointInPoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / ((zj - zi) || 1e-12) + xi) inside = !inside;
  }
  return inside;
}

async function makeHarness(t, { start, chunkKeys }) {
  const clock = { now: 20000 };
  t.mock.method(performance, 'now', () => clock.now);
  const oldDocument = globalThis.document;
  const drawing = new Proxy({}, { get: (_, key) => key === 'measureText' ? () => ({ width: 20 }) : () => ({ addColorStop() {} }) });
  globalThis.document = { createElement: () => ({ getContext: () => drawing }) };
  t.after(() => { globalThis.document = oldDocument; });

  const keys = [...new Set(chunkKeys)];
  const chunks = Object.fromEntries(keys.map(key => [key, loadChunk(key)]));
  const manifest = { schemaVersion: 1, chunkSize: CHUNK_SIZE, terrain: manifestMeta.terrain, roadSections: manifestMeta.roadSections, start, chunks };
  const canvas = { style: {}, width: 800, height: 600, ownerDocument: { defaultView: { innerWidth: 800, innerHeight: 600 } } };
  let drawn = null;
  const rendererFactory = () => ({
    shadowMap: {}, xr: { enabled: false }, capabilities: { getMaxAnisotropy: () => 1 },
    state: { buffers: { depth: { getReversed: () => false } } },
    getRenderTarget: () => null, getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0,
    getClearColor: color => color.setHex(0),
    render: (scene, camera) => { drawn = { scene, camera }; },
    setRenderTarget() {}, clearDepth() {}, setPixelRatio() {}, setSize() {}, dispose() {},
  });
  const sourceModelFactory = options => createSourceModelKit({
    ...options,
    loadModels: async () => ({ catalog: { models: [], sites: [] }, dispose() {} }),
  });
  const world = await createWorld({ canvas, manifest, rendererFactory, sourceModelFactory, visualDetails: { renderPages: true } });
  t.after(() => world.dispose());
  if (start) await world.restore(start);

  const step = (input = {}, count = 1, dt = 1 / 60) => {
    for (let i = 0; i < count; i++) {
      clock.now += dt * 1000;
      world.update(dt, input);
    }
  };
  return { world, clock, step, drawn: () => drawn };
}

function hasActionButtons(venueSnap, action) {
  if (!venueSnap) return false;
  return streetPlayControls({ venue: venueSnap }).buttons.some(button => button.action === action);
}

// Walk toward an indoor local target using current indoor view yaw; returns last applied yaw.
function stepIndoorToward(harness, indoorYawRef, tx, tz, maxSteps = 400) {
  const { world, step } = harness;
  for (let i = 0; i < maxSteps && world.insideVenue; i++) {
    const p = world.getVenueInteraction().position;
    const dx = tx - p.x, dz = tz - p.z;
    if (Math.hypot(dx, dz) < 0.05) break;
    const wantYaw = Math.atan2(dx, -dz);
    const yawDelta = wrapPi(wantYaw - indoorYawRef.value);
    indoorYawRef.value += yawDelta;
    step({ forward: 1, yawDelta });
  }
  return indoorYawRef.value;
}

function approachFacadeCandidate(chunk, buildingId) {
  const b = chunk.buildings.find(item => String(item.id) === String(buildingId));
  // Door anchor is fixed on computeBuildingEntrance's frontage entrance (same anchor as storefront signage),
  // never projected onto whichever wall the player currently stands next to.
  const entrance = computeBuildingEntrance(b, { roads: chunk.roads ?? [], buildings: chunk.buildings ?? [] });
  const nx = entrance.outwardNormal.x, nz = entrance.outwardNormal.z;
  const doorX = entrance.doorCenter.x + nx * 0.85, doorZ = entrance.doorCenter.z + nz * 0.85;
  const points = [];
  for (const s of [1.6, 2.0, 2.4, 3.0]) {
    for (const u of [0, -0.4, 0.4, -0.8, 0.8]) {
      const x = doorX + nx * s + nz * u, z = doorZ + nz * s - nx * u;
      if (!pointInPoly(x, z, b.polygon)) points.push({ x, z, nx, nz });
    }
  }
  return { building: b, entrance, points };
}

async function walkOsmInFromApproach(harness, buildingId, cand) {
  const { world, step } = harness;
  await world.restore({ x: cand.x, z: cand.z, yaw: Math.atan2(cand.nx, cand.nz) });
  step({}, 2);
  const targetYaw = Math.atan2(-cand.nx, cand.nz);
  let steps = 0;
  for (let i = 0; i < 130 && !world.insideVenue; i++) {
    const travel = world.getTravelState();
    step({ forward: 1, yawDelta: targetYaw - travel.yaw });
    steps++;
  }
  assert.equal(world.insideVenue, true, `expected natural walk-in for OSM building ${buildingId} after ${steps} steps`);
}

const naturalReady = { armed: true, cooldownUntilSec: 0 };
function assertNoManualEntry(coords) {
  const venue = VENUES.find(v => v.id === 'pozi-noodles');
  for (const source of ['static-authored', 'osm-dynamic']) {
    const snap = outdoorVenueInteraction(venue, source, naturalReady, 1, coords, true);
    assert.equal(snap.visible, false, source);
    assert.equal(hasActionButtons(snap, 'venue-enter'), false, source);
    const frame = resolveUnifiedInteractionFrame({ venue: snap, from: { ...venue.door, y: 10 } });
    assert.equal(frame.candidates.some(c => c.action === 'venue-enter'), false, source);
  }
}

test('WP-B: head-on approach keeps natural doors button-free', () => {
  assertNoManualEntry({ s: 1, u: 0 });
});

test('WP-B: lateral approach never creates a manual entry candidate', () => {
  for (const u of [-1.5, -1.1, 1.1, 1.5]) assertNoManualEntry({ s: 1, u });
});

test('WP-B: slow inward crossing at 0.1 m/s enters without a button', () => {
  const coords = { s: -.201, u: 0 };
  for (const source of ['static-authored', true]) {
    assert.equal(crossedStaticDoor(source, naturalReady, 1, -.199, coords, .02), true);
  }
  assertNoManualEntry(coords);
});

test('WP-B: doorway rest never triggers entry or exit, walking back out does', () => {
  for (const s of [-.20, -.19, 0, .35]) {
    assert.equal(crossedStaticDoor(true, naturalReady, 1, s, { s, u: 0 }, .02), false);
    assertNoManualEntry({ s, u: 0 });
  }
  const entrance = { x: 0, z: 0 }, position = { x: 0, z: .19 };
  const rest = evaluateThresholdExit(naturalReady, entrance, position, null);
  assert.equal(rest.shouldExit, false);
  assert.equal(evaluateThresholdExit(rest, entrance, position, { x: 0, z: -.002 }).shouldExit, true);
});

test('WP-B pure rules: passable boolean crosses static & OSM doors, stationary motion never triggers', () => {
  const ready = { armed: true, cooldownUntilSec: 2 };
  assert.equal(crossedStaticDoor(true, ready, 3, 0, { s: -0.21, u: 0 }, 0.1), true);
  assert.equal(crossedStaticDoor('static-authored', ready, 3, 0, { s: -0.21, u: 0 }, 0.1), true);
  assert.equal(crossedStaticDoor('osm-dynamic', ready, 3, 0, { s: -0.21, u: 0 }, 0.1), false, 'legacy string tag without passable flag stays manual');
  assert.equal(crossedStaticDoor(true, ready, 3, -0.198, { s: -0.21, u: 0 }, 0.1), true);
  assert.equal(crossedStaticDoor(true, ready, 3, -0.21, { s: -0.21, u: 0 }, 0.1), false);
  assert.equal(crossedStaticDoor(true, { armed: false, cooldownUntilSec: 0 }, 3, 0.1, { s: -0.25, u: 0 }, 0.1), false, 'unarmed requires rearm');
  assert.equal(crossedStaticDoor(true, ready, 3, 0.1, { s: -0.25, u: 1.2 }, 0.1), false, 'lateral offset beyond 1.05m rejected');
  assert.equal(crossedStaticDoor(true, { armed: true, cooldownUntilSec: 3.5 }, 3, 0.1, { s: -0.3, u: 0 }, 0.1), false, 'cooldown blocks crossing');

  const v = { id: 'osm-x', portalId: 'venue:osm-x', door: { x: 0, z: 0, yaw: 0 } };
  const passableOsm = outdoorVenueInteraction(v, 'osm-dynamic', ready, 3, { s: 1.5, u: 0 }, true);
  assert.equal(passableOsm.autoPortalReason, 'approach');
  assert.equal(passableOsm.visible, false);
  assert.equal(passableOsm.autoPortalEligible, true);
  const unpassableOsm = outdoorVenueInteraction(v, 'osm-dynamic', ready, 3, { s: 1.5, u: 0 }, false);
  assert.equal(unpassableOsm.autoPortalReason, 'non-static-source');
  assert.equal(unpassableOsm.visible, true);

  const indoorExit = evaluateThresholdExit({ armed: true }, { x: 0, z: 0 }, { x: 0, z: 0.4 }, null);
  assert.equal(indoorExit.shouldExit, false, 'stationary in indoor doorway never triggers exit');

  // HUD buttons & unified interaction frame tri-state parity for exitButtonVisible:
  // 1) exitButtonVisible: false -> suppress venue-exit in both streetPlayControls and resolveUnifiedInteractionFrame, keep venue-service.
  const normalIndoor = { inside: true, venue: v, atExit: true, allowIndependentExit: true, station: { id: 'order' }, exitButtonVisible: false };
  const normalFrame = resolveUnifiedInteractionFrame({ from: { x: 0, y: 0, z: 0 }, yaw: 0, venue: normalIndoor, nowSec: 3 });
  const normalButtons = streetPlayControls({ venue: normalIndoor, interactionFrame: normalFrame }).buttons.map(b => b.action);
  const normalCandidates = normalFrame.candidates.map(c => c.action);
  assert.ok(normalButtons.includes('venue-service'), 'indoor venue-service button preserved');
  assert.ok(normalCandidates.includes('venue-service'), 'unified frame keeps venue-service');
  assert.ok(!normalButtons.includes('venue-exit'), 'no normal indoor venue-exit button when exitButtonVisible=false');
  assert.ok(!normalCandidates.includes('venue-exit'), 'unified frame omits venue-exit when exitButtonVisible=false');

  // 2) exitButtonVisible: true -> fallback recovery shows venue-exit in both.
  const fallbackIndoor = { inside: true, venue: v, atExit: false, allowIndependentExit: false, station: null, exitButtonVisible: true };
  const fallbackFrame = resolveUnifiedInteractionFrame({ from: { x: 0, y: 0, z: 0 }, yaw: 0, venue: fallbackIndoor, nowSec: 3 });
  assert.ok(streetPlayControls({ venue: fallbackIndoor, interactionFrame: fallbackFrame }).buttons.some(b => b.action === 'venue-exit'), 'fallback exitButtonVisible=true shows venue-exit button');
  assert.ok(fallbackFrame.candidates.some(c => c.action === 'venue-exit'), 'fallback exitButtonVisible=true emits venue-exit candidate');

  // 3) exitButtonVisible: undefined -> legacy contract compatibility (allowIndependentExit: true / atExit: true).
  const legacyIndoor = { inside: true, venue: v, atExit: false, allowIndependentExit: true, station: null };
  const legacyFrame = resolveUnifiedInteractionFrame({ from: { x: 0, y: 0, z: 0 }, yaw: 0, venue: legacyIndoor, nowSec: 3 });
  assert.ok(streetPlayControls({ venue: legacyIndoor, interactionFrame: legacyFrame }).buttons.some(b => b.action === 'venue-exit'), 'legacy undefined exitButtonVisible preserves allowIndependentExit=true button');
  assert.ok(legacyFrame.candidates.some(c => c.action === 'venue-exit'), 'legacy undefined exitButtonVisible preserves venue-exit candidate');

  // resolveHudNavigation tri-state: explicit third -> 第三人称, explicit first -> 第一人称, omitted -> legacy 第一人称.
  assert.deepEqual(resolveHudNavigation({ state: { cameraMode: 'third' }, inside: true }), { inside: true, bearing: '室内 · 第三人称' });
  assert.deepEqual(resolveHudNavigation({ state: { viewMode: 'third' }, inside: true }), { inside: true, bearing: '室内 · 第三人称' });
  assert.deepEqual(resolveHudNavigation({ state: { cameraMode: 'first' }, inside: true }), { inside: true, bearing: '室内 · 第一人称' });
  assert.deepEqual(resolveHudNavigation({ state: {}, inside: true }), { inside: true, bearing: '室内 · 第一人称' });
});

test('WP-C venue instance avatar is mesh-built, gait-synced, point-light free and cleanly disposed', () => {
  const venue = VENUES.find(item => item.id === 'pozi-noodles');
  const inst = createVenueInstance(THREE, { venue, quality: 'high', playerAppearance: { shirtColor: 2, hairStyle: 1 } });
  const avatar = inst.playerAvatar;
  assert.ok(avatar, 'playerAvatar mounted');
  assert.equal(avatar.visible, false, 'hidden until enabled');
  let meshCount = 0, pointLights = 0;
  inst.scene.traverse(node => {
    if (node.isPointLight) pointLights++;
    if (node.isMesh) meshCount++;
  });
  assert.equal(pointLights, 0);
  inst.syncPlayerAvatar({ position: { x: 1, y: 0, z: 2 }, yaw: 0.4, moving: true, dt: 1 / 60, visible: true });
  assert.equal(avatar.visible, true);
  assert.ok(Math.abs(avatar.position.x - 1) < 1e-9 && Math.abs(avatar.position.z - 2) < 1e-9);
  inst.syncPlayerAvatar({ position: { x: 1, y: 0, z: 2 }, yaw: 0.4, moving: false, dt: 1 / 60, visible: false });
  assert.equal(avatar.visible, false);
  assert.ok(meshCount > 5);
  inst.dispose();
  assert.equal(inst.scene.children.length, 0);
  assert.equal(inst.disposed, true);
  assert.ok(VENUES.some(Boolean));
  assert.ok(typeof createOsmBuildingVenueSpec === 'function');
});

test('WP-B/C static enclosed shop: no enter/exit buttons, doorway stop safe, 1.2s cooldown no bounce, cameraMode kept third', async t => {
  const venue = VENUES.find(item => item.id === 'wuyi-fashion');
  const door = venue.door;
  const start = { x: door.x + Math.sin(door.yaw) * 2, z: door.z + Math.cos(door.yaw) * 2, yaw: -door.yaw };
  const key = `${Math.floor(start.x / CHUNK_SIZE)}_${Math.floor(start.z / CHUNK_SIZE)}`;
  const harness = await makeHarness(t, { start, chunkKeys: [key] });
  const { world, clock, step } = harness;
  assert.equal(world.debug.getState().cameraMode, 'third');

  let enterButtons = 0;
  for (let i = 0; i < 120 && !world.insideVenue; i++) {
    step({ forward: 1, yawDelta: -door.yaw - world.getTravelState().yaw });
    const snap = world.getVenueInteraction();
    if (snap && !snap.inside && (snap.visible || hasActionButtons(snap, 'venue-enter'))) enterButtons++;
  }
  assert.equal(world.insideVenue, true, 'walked into static enclosed shop naturally');
  assert.equal(enterButtons, 0, 'zero 进店 button frames on passable static door');

  // Camera / avatar checks in third person.
  step({ forward: 1 }, 20);
  world.render();
  const indoorCam = harness.drawn().camera;
  const avatar = harness.drawn().scene.getObjectByName('venue-player-avatar');
  assert.ok(avatar?.visible, 'third-person indoor avatar visible');
  assert.ok(indoorCam.userData.indoorBoomLength >= 0.5 && indoorCam.userData.indoorBoomLength <= 2.8, `boom=${indoorCam.userData.indoorBoomLength}`);
  assert.equal(world.debug.getState().cameraMode, 'third', 'enterVenue did not force cameraMode');
  const snapIn = world.getVenueInteraction();
  assert.ok(!hasActionButtons(snapIn, 'venue-exit'), 'no normal indoor 出门 button');

  // Walk away from entry-bounce zone first so threshold exit is armed.
  step({ forward: 1 }, 50);
  assert.ok(Math.hypot(world.getVenueInteraction().position.x - venue.interior.entrance.x, world.getVenueInteraction().position.z - venue.interior.entrance.z) > 1.45);
  // Walk toward doorway and stop in the debounce band (1.15m < dist <= 1.32m): stationary must not exit.
  const indoorYaw = { value: world.getVenueEntryDiagnostics().entryYaw };
  for (let i = 0; i < 600 && world.insideVenue; i++) {
    const p = world.getVenueInteraction().position;
    const ex = venue.interior.entrance;
    const dist = Math.hypot(p.x - ex.x, p.z - ex.z);
    if (dist <= 1.32) break;
    stepIndoorToward(harness, indoorYaw, ex.x, ex.z, 1);
  }
  const stopPos = world.getVenueInteraction().position;
  const stoppedDist = Math.hypot(stopPos.x - venue.interior.entrance.x, stopPos.z - venue.interior.entrance.z);
  assert.ok(stoppedDist > 1.15 && stoppedDist <= 1.45, `stopped in doorway debounce band (dist=${stoppedDist.toFixed(3)})`);
  step({}, 35);
  assert.equal(world.insideVenue, true, 'standing still in doorway does not exit');

  // Walk out through doorway -> natural exit, 1.2s cooldown, zero bounce-back.
  const ex = venue.interior.entrance;
  stepIndoorToward(harness, indoorYaw, ex.x, ex.z, 200);
  assert.equal(world.insideVenue, false, 'walking back out through opening exits naturally');
  assert.equal(world.debug.getState().cameraMode, 'third', 'exitVenue kept third person');
  const exitedAt = clock.now;
  const exitSnap = world.getVenueInteraction();
  if (exitSnap) assert.equal(exitSnap.autoPortalReason, 'cooldown');
  // Push toward door during cooldown -> must not bounce back in.
  for (let i = 0; i < 45; i++) {
    step({ forward: 1, yawDelta: -door.yaw - world.getTravelState().yaw });
    assert.equal(world.insideVenue, false, `no bounce-back during cooldown frame ${i}`);
  }
  while (clock.now - exitedAt < 1250) step({}, 1);
  assert.notEqual(world.getVenueInteraction()?.autoPortalReason, 'cooldown', 'cooldown expires after 1.2s');

  // First-person static entry & exit also keep first person and hide avatar.
  world.setCameraMode('first');
  await world.restore({ x: start.x, z: start.z, yaw: start.yaw });
  step({}, 2);
  for (let i = 0; i < 120 && !world.insideVenue; i++) step({ forward: 1, yawDelta: -door.yaw - world.getTravelState().yaw });
  assert.equal(world.insideVenue, true);
  assert.equal(world.debug.getState().cameraMode, 'first');
  world.render();
  assert.equal(harness.drawn().scene.getObjectByName('venue-player-avatar')?.visible, false, 'first-person hides own indoor avatar');
  assert.equal(resolveHudNavigation({ state: world.debug.getState(), inside: true }).bearing, '室内 · 第一人称');
  const fy = { value: world.getVenueEntryDiagnostics().entryYaw };
  step({ forward: 1 }, 60); // step out of the 1.45 m rearm zone so natural exit arms
  stepIndoorToward(harness, fy, ex.x, ex.z, 500);
  assert.equal(world.insideVenue, false, 'first-person natural walk-out works');
  assert.equal(world.debug.getState().cameraMode, 'first', 'natural walk-out did not switch first-person camera');
});

test('WP-B/C OSM dynamic shops (春天百货 + 平和堂百货): locked facade door, button-less entry/exit, third-person avatar', async t => {
  const harness = await makeHarness(t, { start: { x: -2910, z: 245, yaw: 0 }, chunkKeys: ['-3_0'] });
  const { world, step } = harness;
  const chunk = loadChunk('-3_0');

  for (const [index, buildingId] of ['645931098', '52072595'].entries()) {
    const { building, points } = approachFacadeCandidate(chunk, buildingId);
    assert.equal(buildingId, String(building.id));
    let found = null;
    for (const cand of points) {
      await world.restore({ x: cand.x, z: cand.z, yaw: Math.atan2(cand.nx, cand.nz) });
      step({}, 2);
      const inter = world.getVenueInteraction();
      if (inter && !inter.inside && inter.doorSource === 'osm-dynamic' && String(inter.building?.id) === String(buildingId)) {
        found = { cand, inter };
        break;
      }
    }
    assert.ok(found, `found stable OSM door candidate for ${buildingId}`);

    // 1) Outside approach: door is visible:false (no 进店 button), autoPortalEligible true.
    assert.equal(found.inter.visible, false, `OSM ${buildingId} normal approach hides 进店 button`);
    assert.equal(hasActionButtons(found.inter, 'venue-enter'), false);

    // 2) Door position/orientation locked in world space — rotating view must not move it.
    const lockedDoor = { ...found.inter.venue.door };
    step({ yawDelta: 0.7 }, 4);
    step({ yawDelta: -1.1 }, 4);
    const afterTurn = world.getVenueInteraction();
    assert.ok(afterTurn && Math.abs(afterTurn.venue.door.x - lockedDoor.x) < 1e-9
      && Math.abs(afterTurn.venue.door.z - lockedDoor.z) < 1e-9
      && Math.abs(afterTurn.venue.door.yaw - lockedDoor.yaw) < 1e-9, 'door anchor does not drift with player yaw');

    // 3) Natural walk-in with no button.
    const targetYaw = Math.atan2(-found.cand.nx, found.cand.nz);
    let buttonFrames = 0;
    for (let i = 0; i < 130 && !world.insideVenue; i++) {
      step({ forward: 1, yawDelta: targetYaw - world.getTravelState().yaw });
      const s = world.getVenueInteraction();
      if (s && !s.inside && (s.visible || hasActionButtons(s, 'venue-enter'))) buttonFrames++;
    }
    assert.equal(world.insideVenue, true, `natural OSM entry for ${building.name}`);
    assert.equal(buttonFrames, 0, 'zero 进店 button frames while entering OSM shop');
    assert.equal(world.debug.getState().cameraMode, 'third', 'enterVenue kept third-person cameraMode');

    // 4) Indoor third-person avatar visible & synced, landing clear of exit trigger & facing open space.
    world.render();
    const avatar = harness.drawn().scene.getObjectByName('venue-player-avatar');
    assert.ok(avatar?.visible, 'indoor avatar visible on OSM third-person entry');
    const inPos = world.getVenueInteraction().position;
    assert.ok(Math.hypot(avatar.position.x - inPos.x, avatar.position.z - inPos.z) < 1e-6, 'avatar position synced with player');
    assert.ok(world.getVenueEntryDiagnostics().exitOverlap === false, 'entry landing out of exit overlap');
    assert.ok(!hasActionButtons(world.getVenueInteraction(), 'venue-exit'), 'no 出门 button inside OSM shop');
    assert.equal(resolveHudNavigation({ state: world.debug.getState(), inside: true }).bearing, '室内 · 第三人称');

    const beforeMove = { ...inPos };
    step({ forward: 1 }, 20);
    const afterMove = world.getVenueInteraction().position;
    assert.ok(Math.hypot(afterMove.x - beforeMove.x, afterMove.z - beforeMove.z) > 0.5, 'spawn facing direction is walkable, not jammed into a wall');

    // 5) Natural walk-out through opening -> cooldown, no bounce-back, stays third person.
    const indoorYaw = { value: world.getVenueEntryDiagnostics().entryYaw };
    const ex = world.getVenueInteraction().entryDiagnostics.entrance;
    // Re-align yaw ref to actual current heading using entry yaw plus known turn (we did not rotate yawDelta yet).
    stepIndoorToward(harness, indoorYaw, ex.x, ex.z, 450);
    assert.equal(world.insideVenue, false, `natural OSM walk-out exit for ${building.name}`);
    assert.equal(world.debug.getState().cameraMode, 'third');
    const { s: exitS } = doorCoordinates(lockedDoor, world.getTravelState());
    assert.ok(exitS > 0, `landed outside threshold (s=${exitS.toFixed(3)})`);
    for (let i = 0; i < 40; i++) {
      step({ forward: 1, yawDelta: targetYaw - world.getTravelState().yaw });
      assert.equal(world.insideVenue, false, 'no immediate bounce back into OSM shop');
    }
    if (index === 0) step({}, 90); // pass 1.2s cooldown & settle before next shop
    assert.ok(!world.insideVenue, 'remains outside after cooldown without walking in');
  }
});

function sampleBuildingWallPoints27(b) {
  // 27 evenly spaced perimeter stations projected onto their nearest wall edge, offset 1.5 m outward.
  const ring = b.polygon[0][0] === b.polygon[b.polygon.length - 1][0] && b.polygon[0][1] === b.polygon[b.polygon.length - 1][1]
    ? b.polygon.slice(0, -1) : b.polygon;
  const segs = [];
  let perimeter = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[j], [bx, bz] = ring[i];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-6) continue;
    segs.push({ ax, az, bx, bz, dx: bx - ax, dz: bz - az, len, start: perimeter });
    perimeter += len;
  }
  const points = [];
  for (let k = 0; k < 27; k++) {
    const target = (k + 0.5) * perimeter / 27;
    const seg = segs.find(s => target >= s.start && target <= s.start + s.len) ?? segs[segs.length - 1];
    const t = Math.max(0, Math.min(1, (target - seg.start) / seg.len));
    const qx = seg.ax + seg.dx * t, qz = seg.az + seg.dz * t;
    let nx = seg.dz / seg.len, nz = -seg.dx / seg.len;
    if (pointInPoly(qx + nx * 1.5, qz + nz * 1.5, b.polygon)) { nx = -nx; nz = -nz; }
    points.push({ qx, qz, nx, nz, distToFrontage: null });
  }
  // Ensure the specific back-wall probe (-2927.6, 238.5) is represented among the 27 samples:
  // replace the station closest to it with its wall-projected outward neighbour.
  const probeX = -2927.6, probeZ = 238.5;
  let nearestIdx = 0, nearestD = Infinity;
  points.forEach((p, idx) => {
    const d = Math.hypot(p.qx - probeX, p.qz - probeZ);
    if (d < nearestD) { nearestD = d; nearestIdx = idx; }
  });
  const backSeg = segs.reduce((best, s) => {
    const tt = Math.max(0, Math.min(1, ((probeX - s.ax) * s.dx + (probeZ - s.az) * s.dz) / (s.len * s.len)));
    const d = Math.hypot(probeX - (s.ax + s.dx * tt), probeZ - (s.az + s.dz * tt));
    return !best || d < best.d ? { s, tt, d } : best;
  }, null);
  const bqx = backSeg.s.ax + backSeg.s.dx * backSeg.tt, bqz = backSeg.s.az + backSeg.s.dz * backSeg.tt;
  let bnx = backSeg.s.dz / backSeg.s.len, bnz = -backSeg.s.dx / backSeg.s.len;
  if (pointInPoly(bqx + bnx * 1.5, bqz + bnz * 1.5, b.polygon)) { bnx = -bnx; bnz = -bnz; }
  points[nearestIdx] = { qx: bqx, qz: bqz, nx: bnx, nz: bnz };
  return points;
}

test('防任意墙穿墙：春天百货 27 墙点门位固定唯一，背墙撞墙绝不进店，临街固定入口零按钮进出', async t => {
  const harness = await makeHarness(t, { start: { x: -2927.6, z: 236.9, yaw: 0 }, chunkKeys: ['-3_0'] });
  const { world, step } = harness;
  const chunk = loadChunk('-3_0');
  const buildingId = '645931098';
  const building = chunk.buildings.find(item => String(item.id) === buildingId);
  const entrance = computeBuildingEntrance(building, { roads: chunk.roads ?? [], buildings: chunk.buildings });
  const fnx = entrance.outwardNormal.x, fnz = entrance.outwardNormal.z;
  const fixedDoorX = entrance.doorCenter.x + fnx * 0.85;
  const fixedDoorZ = entrance.doorCenter.z + fnz * 0.85;

  const samples = sampleBuildingWallPoints27(building);
  assert.equal(samples.length, 27);
  const doorKeys = new Set();
  const wallPromptDoors = [];
  let sameBuildingPromptCount = 0;

  for (const sample of samples) {
    const standOffs = [1.5, 1.8, 2.2, 2.8];
    const primary = { x: sample.qx + sample.nx * standOffs[0], z: sample.qz + sample.nz * standOffs[0], yaw: Math.atan2(sample.nx, sample.nz) };
    const alternativeSpawns = standOffs.slice(1).map(d => ({ x: sample.qx + sample.nx * d, z: sample.qz + sample.nz * d, yaw: primary.yaw }));
    const ok = await world.restore(primary, { alternativeSpawns });
    assert.equal(ok, true, `wall sample near (${sample.qx.toFixed(1)}, ${sample.qz.toFixed(1)}) must have a walkable outdoor stance`);
    step({}, 2);
    const inter = world.getVenueInteraction();
    if (inter && !inter.inside && inter.venue?.door) {
      if (String(inter.building?.id) === String(buildingId)) {
        sameBuildingPromptCount++;
        const { x, z } = inter.venue.door;
        doorKeys.add(`${x.toFixed(4)}:${z.toFixed(4)}`);
        wallPromptDoors.push({ x, z });
        assert.ok(Math.hypot(x - fixedDoorX, z - fixedDoorZ) < 1e-3,
          `door prompt at (${x.toFixed(2)}, ${z.toFixed(2)}) must equal fixed frontage door (${fixedDoorX.toFixed(2)}, ${fixedDoorZ.toFixed(2)})`);
      }
    }

    // Walk straight into this exterior wall for 0.63 s (38 steps at 1/60 s): never enter 春天百货.
    const inwardYaw = Math.atan2(-sample.nx, sample.nz);
    for (let i = 0; i < 38 && !world.insideVenue; i++) {
      step({ forward: 1, yawDelta: inwardYaw - world.getTravelState().yaw });
      const snap = world.getVenueInteraction();
      if (snap && !snap.inside && String(snap.building?.id) === String(buildingId) && snap.venue?.door) {
        const { x, z } = snap.venue.door;
        doorKeys.add(`${x.toFixed(4)}:${z.toFixed(4)}`);
      }
    }
    assert.equal(world.insideVenue, false, `never enter indoors by walking into arbitrary wall near (${sample.qx.toFixed(1)}, ${sample.qz.toFixed(1)})`);
  }
  assert.ok(doorKeys.size <= 1, `door position never drifts across 27 wall probes (uniqueDoorCount=${doorKeys.size})`);
  assert.ok(sameBuildingPromptCount === 0 || doorKeys.size === 1);

  // Dedicated back-wall probe at (-2927.6, 238.5) (~99 m from fixed frontage door): straight walk into wall never enters.
  const backWallDistToDoor = Math.hypot(-2927.6 - fixedDoorX, 238.5 - fixedDoorZ);
  assert.ok(backWallDistToDoor > 80, `back wall is far from fixed frontage entrance (dist=${backWallDistToDoor.toFixed(2)} m)`);
  const backOk = await world.restore({ x: -2927.6, z: 236.6, yaw: 0 });
  assert.equal(backOk, true, 'back wall stance must restore successfully');
  step({}, 2);
  const backPrompt = world.getVenueInteraction();
  assert.ok(!backPrompt || String(backPrompt.building?.id) !== String(buildingId),
    'back wall must not expose 春天百货 outdoor getVenueInteraction prompt');
  for (let i = 0; i < 60 && !world.insideVenue; i++) {
    // South wall outward normal points toward negative z -> walk toward positive z into the building.
    step({ forward: 1, yawDelta: Math.PI - world.getTravelState().yaw });
  }
  assert.equal(world.insideVenue, false, 'back wall collision walk (1.0s) never enters venue (insideVenue === false)');

  // Positive control: in front of the unique fixed frontage entrance, natural threshold cross enters & exits with 0 buttons.
  await new Promise(resolve => setTimeout(resolve, 0));
  while (stepCooldownActive(world)) step({}, 5);
  const frontStart = { x: fixedDoorX + fnx * 2.2, z: fixedDoorZ + fnz * 2.2, yaw: Math.atan2(fnx, fnz) };
  await world.restore(frontStart);
  step({}, 2);
  const frontSnap = world.getVenueInteraction();
  assert.ok(frontSnap && !frontSnap.inside && String(frontSnap.building?.id) === String(buildingId), 'fixed frontage approach exposes OSM candidate');
  assert.equal(hasActionButtons(frontSnap, 'venue-enter'), false, 'no 进店 button at fixed frontage approach');
  const fixedDoorLocked = { ...frontSnap.venue.door };
  assert.ok(Math.hypot(fixedDoorLocked.x - fixedDoorX, fixedDoorLocked.z - fixedDoorZ) < 1e-6);

  let enterButtons = 0;
  const inwardFrontYaw = Math.atan2(-fnx, fnz);
  for (let i = 0; i < 150 && !world.insideVenue; i++) {
    step({ forward: 1, yawDelta: inwardFrontYaw - world.getTravelState().yaw });
    const s = world.getVenueInteraction();
    if (s && !s.inside && (s.visible || hasActionButtons(s, 'venue-enter'))) enterButtons++;
  }
  assert.equal(world.insideVenue, true, 'natural walk across fixed frontage threshold enters without buttons (insideVenue === true)');
  assert.equal(enterButtons, 0, 'enterButtons === 0 during fixed frontage entry');
  assert.ok(!hasActionButtons(world.getVenueInteraction(), 'venue-exit'), 'no 出门 button indoors');

  // Walk away from entry bounce zone then walk out through doorway -> natural exit with 0 buttons.
  const indoorYaw = { value: world.getVenueEntryDiagnostics().entryYaw };
  const ex = world.getVenueInteraction().entryDiagnostics.entrance;
  step({ forward: 1 }, 50);
  let exitButtons = 0;
  for (let i = 0; i < 450 && world.insideVenue; i++) {
    stepIndoorToward(harness, indoorYaw, ex.x, ex.z, 1);
    const snap = world.getVenueInteraction();
    if (snap && hasActionButtons(snap, 'venue-exit')) exitButtons++;
  }
  assert.equal(world.insideVenue, false, 'walking back out of fixed doorway exits naturally (insideVenue === false)');
  assert.equal(exitButtons, 0, 'exitButtons === 0 during natural exit');
});

function stepCooldownActive(world) {
  const snap = world.getVenueInteraction();
  return Boolean(snap && snap.autoPortalReason === 'cooldown');
}
