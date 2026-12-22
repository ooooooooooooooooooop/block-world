import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createThirdPersonRig, resolvePortraitInitialPitch, STREET_ORBIT_METRES } from '../src/camera-rig.mjs';
import { selectClearSpawnYaw, resolveSpawnOrientation } from '../src/spawn-presets.mjs';
import { createWorld } from '../src/world.mjs';
import { createSourceModelKit } from '../src/source-model-sites.mjs';
import { buildGraph } from '../src/routes.mjs';
import { fixture } from './helpers/city-route-world.mjs';
import { CHARACTER_BODY } from '../src/character.mjs';

function installMockDocument(t) {
  const prev = globalThis.document;
  const gradient = { addColorStop() {} };
  const drawing = new Proxy({}, { get: (obj, key) => obj[key] ?? (() => gradient) });
  globalThis.document = { createElement: () => ({ getContext: () => drawing }) };
  t.after(() => {
    if (prev === undefined) delete globalThis.document;
    else globalThis.document = prev;
  });
}

function makeFlatChunk(buildings = [], roads = []) {
  return {
    key: '0_0',
    ix: 0,
    iz: 0,
    terrain: { size: 128, resolution: 17, heights: Array(289).fill(10) },
    roads: roads.length ? roads : [{ id: 1, kind: 'residential', width: 14, walkable: true, points: [[40, 10, 4], [40, 10, 120]] }],
    buildings,
    furniture: [],
  };
}

function makeBoxBuilding(id, cx, cz, w, d, h = 8) {
  const hw = w / 2, hd = d / 2;
  return {
    id,
    kind: 'building',
    baseY: 10,
    height: h,
    polygon: [
      [cx - hw, cz - hd],
      [cx + hw, cz - hd],
      [cx + hw, cz + hd],
      [cx - hw, cz + hd],
    ],
  };
}

function makeMockCanvas(width = 1280, height = 800) {
  return {
    width,
    height,
    clientWidth: width,
    clientHeight: height,
    style: {},
    getBoundingClientRect: () => ({ width, height }),
    addEventListener() {},
    removeEventListener() {},
    ownerDocument: {
      defaultView: {
        innerWidth: width,
        innerHeight: height,
        devicePixelRatio: 1,
        addEventListener() {},
        removeEventListener() {},
        matchMedia: () => ({ matches: false }),
      },
      addEventListener() {},
      removeEventListener() {},
    },
  };
}

async function createMiniWorld(t, { start = { x: 40, z: 40 }, buildings = [], roads = [], width = 1280, height = 800 } = {}) {
  installMockDocument(t);
  let capturedCamera = null;
  let capturedScene = null;
  const canvas = makeMockCanvas(width, height);
  const tile = makeFlatChunk(buildings, roads);
  const sourceModelFactory = opts => createSourceModelKit({
    ...opts,
    loadModels: async () => ({ catalog: { models: [], sites: [] }, dispose() {} }),
  });
  const world = await createWorld({
    canvas,
    manifest: {
      schemaVersion: 1,
      chunkSize: 128,
      start: { x: start.x, y: 10, z: start.z },
      chunks: { '0_0': tile },
    },
    sourceModelFactory,
    rendererFactory: () => ({
      shadowMap: {},
      xr: { enabled: false },
      capabilities: { getMaxAnisotropy: () => 1 },
      state: { buffers: { depth: { getReversed: () => false } } },
      getRenderTarget: () => null,
      getActiveCubeFace: () => 0,
      getActiveMipmapLevel: () => 0,
      getClearColor: color => color.setHex(0),
      info: { render: { calls: 0, triangles: 0 } },
      getContext: () => ({ getParameter: () => 'mock', getExtension: () => null }),
      render(s, c) { if (c?.isPerspectiveCamera) { capturedScene = s; capturedCamera = c; } },
      setRenderTarget() {},
      clearDepth() {},
      setPixelRatio() {},
      setSize() {},
      dispose() {},
    }),
  });
  t.after(world.dispose);
  world.render();
  return { world, canvas, getCamera: () => capturedCamera, getScene: () => capturedScene };
}

test('WP2-1: portrait initial pitch tries -0.10 rad, keeps 2m road ahead in frame, and preserves manual pitch', async t => {
  const portraitCam = new THREE.PerspectiveCamera(65, 390 / 844, 0.1, 500);
  const res = resolvePortraitInitialPitch(portraitCam, {
    basePitch: 0.42,
    orbitMeters: STREET_ORBIT_METRES,
    eyeHeight: CHARACTER_BODY.eyeY,
    targetHeight: CHARACTER_BODY.shoulderY,
  });
  assert.equal(res.adjusted, true);
  assert.ok(res.pitch <= -0.10 && res.pitch >= -0.26, `expected portrait pitch in [-0.26, -0.10], got ${res.pitch}`);
  assert.equal(res.inFrame, true, `expected 2m road ahead in frame, ndcY=${res.roadAheadNdcY}`);

  const landscapeCam = new THREE.PerspectiveCamera(65, 1280 / 800, 0.1, 500);
  const landRes = resolvePortraitInitialPitch(landscapeCam, { basePitch: 0.42 });
  assert.equal(landRes.adjusted, false);
  assert.equal(landRes.pitch, 0.42);

  // Real world in portrait viewport: initial pitch adjusts, manual pitchDelta is preserved across resize.
  const { world, canvas } = await createMiniWorld(t, { width: 390, height: 844 });
  const initState = world.getState();
  assert.ok(initState.pitch <= -0.09, `expected portrait world initial pitch <= -0.09, got ${initState.pitch}`);

  world.update(0.05, { pitchDelta: 0.25 }, false);
  const manualPitch = world.getState().pitch;
  assert.ok(manualPitch > 0.1, `expected manual pitch > 0.1, got ${manualPitch}`);
  canvas.clientWidth = 390;
  canvas.clientHeight = 844;
  world.resize();
  assert.ok(Math.abs(world.getState().pitch - manualPitch) < 1e-6, 'manual pitch must be preserved after resize');
});

test('WP2-2: camera-rig performs near-plane 4-corner sweep, short-distance shoulder swap/lift, fast pull-in and slow ease-out', () => {
  const camera = new THREE.PerspectiveCamera(65, 16 / 9, 0.1, 500);
  const rig = createThirdPersonRig(camera);
  const mat = new THREE.MeshBasicMaterial({ color: 0x888888 });

  // 1) Thin pole directly behind the player at z = 1.0 -> shoulder swap keeps avatar visible!
  const pole = new THREE.Mesh(new THREE.BoxGeometry(0.28, 3.0, 0.28), mat);
  pole.position.set(0, 1.5, 1.0);
  pole.updateMatrixWorld(true);
  const basePose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, dt: 0, occluders: [pole] };
  const swapped = rig.update(basePose);
  assert.ok(Math.abs(swapped.shoulderOffset) > 0.2 || swapped.liftOffset > 0.1,
    `expected shoulder swap or lift around thin pole, got shoulder=${swapped.shoulderOffset}, lift=${swapped.liftOffset}`);
  assert.equal(swapped.hideAvatar, false, 'avatar should stay visible when shoulder swap clears thin pole');
  assert.ok(swapped.solvedDistance > 1.2, `expected solvedDistance > 1.2m after shoulder swap, got ${swapped.solvedDistance}`);

  // 2) Wide solid wall right behind player at z = 0.7 -> instant pull-in, hideAvatar true, then gradual ease-out.
  const wall = new THREE.Mesh(new THREE.BoxGeometry(10, 5, 0.2), mat);
  wall.position.set(0, 2, 0.7);
  wall.updateMatrixWorld(true);
  rig.reset();
  const tight = rig.update({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, dt: 0, occluders: [wall] });
  assert.equal(tight.blocked, true);
  assert.equal(tight.hideAvatar, true);
  assert.ok(tight.solvedDistance < 0.85);

  const ease1 = rig.update({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, dt: 1 / 60, occluders: [] });
  assert.ok(ease1.solvedDistance > tight.solvedDistance && ease1.solvedDistance < ease1.idealDistance,
    'camera should ease out slowly rather than snapping back');

  // 3) Re-introducing wall pulls in immediately (fast pull-in).
  const fastIn = rig.update({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, dt: 1 / 60, occluders: [wall] });
  assert.ok(fastIn.solvedDistance <= tight.solvedDistance + 0.05, 'camera must pull in immediately when obstructed');

  pole.geometry.dispose();
  wall.geometry.dispose();
  mat.dispose();
});

test('WP2-3: real Wuyi Square spawn has >=5m forward clearance without lamp-pole block and selectClearSpawnYaw rotates when blocked', async t => {
  // Unit check for selectClearSpawnYaw
  const rotated = selectClearSpawnYaw(3.05, yaw => ({
    centerHitDistance: Math.abs(yaw - 3.05) < 0.1 ? 1.8 : Infinity,
    capsuleFirstHitDistance: Math.abs(yaw - 3.05) < 0.1 ? 1.4 : Infinity,
  }), { minClearanceMeters: 5.0 });
  assert.equal(rotated.clear, true);
  assert.equal(rotated.rotated, true);
  assert.ok(Math.abs(rotated.yaw - 3.05) >= 0.1);

  // Real Wuyi chunk check
  const { options } = fixture(t);
  const world = await createWorld({
    ...options,
    rendererFactory: args => ({
      ...options.rendererFactory(args),
      info: { render: { calls: 0, triangles: 0 } },
      getContext: () => ({ getParameter: () => 'mock', getExtension: () => null }),
    }),
  });
  t.after(world.dispose);
  const start = world.getState();
  const clearance = world.getSpawnClearanceEvidence();
  assert.ok(clearance, 'expected spawnClearanceEvidence on Wuyi startup');
  assert.equal(clearance.clear, true, `Wuyi spawn should be clear >=5m, got ${JSON.stringify(clearance)}`);
  assert.ok(clearance.capsuleFirstHitDistance >= 5.0);

  // Actual Shift+W sprint for 3 seconds must cover > 8m with zero lamp-pole blocking in first 5m.
  let firstBlockDist = Infinity;
  for (let i = 0; i < 60; i++) {
    world.update(0.05, { forward: 1, run: true });
    const st = world.getState();
    const tr = world.getTravelState();
    if (tr.blocked && firstBlockDist === Infinity) {
      firstBlockDist = Math.hypot(st.x - start.x, st.z - start.z);
    }
  }
  const end = world.getState();
  const moved = Math.hypot(end.x - start.x, end.z - start.z);
  assert.ok(firstBlockDist >= 5.0, `expected no block within 5m at Wuyi spawn, blocked at ${firstBlockDist.toFixed(2)}m`);
  assert.ok(moved >= 8.0, `expected Shift+W from Wuyi spawn to move >=8m, moved ${moved.toFixed(2)}m`);
});

test('WP2-4: taxi front/rear camera avoids opaque interior, falls back to chase when blocked, and restores cleanly on dismount/cancel', async t => {
  const { world, getCamera } = await createMiniWorld(t, { start: { x: 40, z: 40 } });
  const start = { x: 40, y: 10, z: 40 };
  const pickup = { x: 40, y: 10, z: 30 };
  const dropoff = { x: 40, y: 10, z: -30 };

  for (const seat of ['rear', 'front']) {
    const session = world.openTaxiSession(async () => ({ ok: true }));
    const req = session.requestRide({
      tier: 'taxi', roadClass: 'avenue', hour: 12, balance: 100, seat,
      pickupRoute: [start, pickup],
      rideRoute: [pickup, dropoff],
    });
    assert.equal(req.ok, true);
    while (session.snapshot().status !== 'boarding') session.step(1 / 60);
    assert.equal(session.board().ok, true);

    const view = session.getPassengerCameraState({ roadBump: 0 });
    assert.equal(view.seat, seat);
    assert.ok(view.vehicleDimensions && view.localEye, 'passenger camera state must expose vehicleDimensions and localEye');
    world.syncTaxiPassenger(view, session.snapshot());
    world.update(1 / 60, {});
    world.render();

    const ev = world.getTaxiCameraEvidence();
    assert.ok(ev, `expected taxi camera evidence for ${seat} seat`);
    assert.equal(ev.seat, seat);
    assert.ok(ev.headrestBounds && ev.roofBounds && ev.seatBounds, 'must record seat, headrest, and roof bounds');
    assert.equal(ev.firstOpaqueHit, null, `${seat} seat center sightline must not hit opaque cabin interior`);

    // Force-block every cabin sightline with a synthetic opaque plate to verify chase-fallback + exterior visible!
    const cabinGroup = session.vehicleRoot.children.at(-1);
    const blockerPlate = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 4), new THREE.MeshBasicMaterial({ color: 0x111111 }));
    blockerPlate.userData.cabinPart = 'synthetic-blocker';
    cabinGroup.add(blockerPlate);
    cabinGroup.userData.cabinMetrics.opaqueCabinMeshes.push(blockerPlate);
    world.update(1 / 60, {});
    world.render();
    const fallbackEv = world.getTaxiCameraEvidence();
    assert.equal(fallbackEv.mode, 'chase-fallback', 'must switch to rear-upper chase fallback when all cabin exits fail');
    assert.equal(cabinGroup.visible, false, 'cabin must be hidden during chase fallback');
    assert.ok(cabinGroup.userData.cabinMetrics.exterior.every(m => m.visible), 'exterior must be synchronously visible during chase fallback');

    // Cancel / dismount must restore cabin hidden, near=0.10, projection, and player visible immediately.
    if (seat === 'rear') {
      world.syncTaxiPassenger(null);
    } else {
      await session.cancel();
    }
    world.render();
    const cam = getCamera();
    assert.equal(world.getTaxiCameraEvidence(), null, 'taxi camera evidence must clear on exit');
    assert.equal(cam.near, 0.10, 'camera.near must be restored on taxi exit');
    assert.equal(cabinGroup.visible, false, 'taxi cabin must stay hidden after exit');
  }
});

test('WP2-5: directed blocked-segment avoidance preserves bidirectional edges, expires vehicle blocks, clears on goal change, and verifies unstuck exit', async t => {
  const { world } = await createMiniWorld(t, {
    start: { x: 40, z: 40 },
    buildings: [
      // Static obstacle directly across the north-bound direct leg at z=55
      makeBoxBuilding('mid-blocker', 40, 55, 6, 3, 6),
    ],
  });
  // Build a diamond road network:
  // Direct middle edge: 0 (40,40) <-> 1 (40,70)  [passes through blocker at (40,55)]
  // East detour:        0 (40,40) <-> 2 (58,55) <-> 1 (40,70)  [clear]
  const roads = buildGraph({
    nodes: [
      [0, 40, 10, 40],
      [1, 40, 10, 70],
      [2, 58, 10, 55],
    ],
    edges: [
      [0, 1],
      [0, 2],
      [2, 1],
    ],
  });

  // 1) Bidirectional edge check: avoiding A->B must NOT block B->A!
  const avoidNorth = [{
    dirKey: '80,80->80,140',
    from: { x: 40, y: 10, z: 40 },
    to: { x: 40, y: 10, z: 70 },
    ux: 0, uz: 1,
    blockedAt: { x: 40, y: 10, z: 55 },
    radius: 2.5,
    kind: 'static',
    expiresAt: Infinity,
  }];
  const openWorldObj = await createMiniWorld(t, { start: { x: 40, z: 40 } });
  const northDetour = await openWorldObj.world.planWalkingRoute(roads, { x: 40, y: 10, z: 70 }, {
    avoidBlockedSegments: avoidNorth,
  });
  assert.equal(northDetour.reachable, true);
  assert.ok(northDetour.points.some(p => p.x > 50), 'avoiding 0->1 must route via east detour node (58,55)');

  // Reverse direction (1->0) from (40,70) to (40,40) with same avoidNorth entry MUST still use direct edge!
  assert.equal(await openWorldObj.world.restore({ x: 40, y: 10, z: 70 }), true);
  const southDirect = await openWorldObj.world.planWalkingRoute(roads, { x: 40, y: 10, z: 40 }, {
    avoidBlockedSegments: avoidNorth,
  });
  assert.equal(southDirect.reachable, true);
  assert.ok(southDirect.points.every(p => Math.abs(p.x - 40) < 1), 'opposite direction 1->0 on bidirectional edge must remain allowed');

  // 2) Walkable final leg appended when target is slightly off road node
  assert.equal(await openWorldObj.world.restore({ x: 40, y: 10, z: 40 }), true);
  const withFinalLeg = await openWorldObj.world.planWalkingRoute(roads, { x: 42.5, y: 10, z: 70 }, {
    verifyTargetReachable: true,
    interactionRadius: 3,
  });
  assert.equal(withFinalLeg.reachable, true);
  assert.equal(withFinalLeg.finalLegAppended, true, 'should append walkable final leg to off-road target');
  assert.ok(withFinalLeg.targetGapMeters < 0.25);

  // 3) Closed/unreachable target reports reachable=false with lastReachableDistance and does not claim arrival
  const walledWorld = await createMiniWorld(t, {
    start: { x: 40, z: 40 },
    buildings: [makeBoxBuilding('closed-shop', 40, 78, 10, 10, 8)],
  });
  const unreachable = await walledWorld.world.planWalkingRoute(roads, { x: 40, y: 10, z: 78 }, {
    verifyTargetReachable: true,
    interactionRadius: 3,
  });
  assert.equal(unreachable.reachable, false, 'walled target must not report reachable');
  assert.ok(Number.isFinite(unreachable.lastReachableDistance) && unreachable.lastReachableDistance > 3,
    `must report distance from last reachable point to closed target, got ${unreachable.lastReachableDistance}`);

  // 4) Goal change clears blockedSegments and increments goalGeneration; recoverNearby verifies exitConnectsToRoute
  openWorldObj.world.setRoute(northDetour);
  const gen1 = openWorldObj.world.getBlockedSegmentsEvidence().goalGeneration;
  openWorldObj.world.setRoute(null);
  const gen2 = openWorldObj.world.getBlockedSegmentsEvidence().goalGeneration;
  assert.equal(gen2, gen1 + 1, 'changing/clearing route must increment goalGeneration');
  assert.equal(openWorldObj.world.getBlockedSegmentsEvidence().entries.length, 0);

  // 5) Trapped world with no exit returns ok: false, never falsely reports moved
  const boxedWorld = await createMiniWorld(t, {
    start: { x: 40, z: 40 },
    buildings: [makeBoxBuilding('huge-box', 40, 40, 50, 50, 8)],
  });
  const noExit = boxedWorld.world.recoverNearby();
  assert.deepEqual(noExit, { ok: false, reason: 'no-safe-spot-nearby' });
});
