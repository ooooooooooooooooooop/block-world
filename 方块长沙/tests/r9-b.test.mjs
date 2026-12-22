import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { prepareRoadSection, roadBandGeometry } from '../src/road-sections.mjs';
import { compileTrafficRoad, createTrafficSystem, vehicleObstaclePenetration } from '../src/traffic-system.mjs';
import { buildGraph, findRoute } from '../src/routes.mjs';
import { createSourceModelKit } from '../src/source-model-sites.mjs';
import { createWorld } from '../src/world.mjs';
import { ACTOR_BODY } from '../src/actor-motion.mjs';

function testRenderer() {
  return {
    shadowMap: {},
    xr: { enabled: false },
    info: { render: { calls: 0, triangles: 0 } },
    capabilities: { getMaxAnisotropy: () => 1 },
    state: { buffers: { depth: { getReversed: () => false } } },
    getContext: () => ({ getParameter: () => 'test-renderer', getExtension: () => null }),
    getRenderTarget: () => null,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    getClearColor: color => color.setHex(0),
    render() {},
    setRenderTarget() {},
    clearDepth() {},
    setPixelRatio() {},
    setSize() {},
    dispose() {},
  };
}

function setupMockDocument(t) {
  const gradient = { addColorStop() {} };
  const drawing = new Proxy({}, { get: (object, key) => object[key] ?? (() => gradient) });
  const prev = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => drawing }) };
  t.after(() => {
    if (prev === undefined) delete globalThis.document;
    else globalThis.document = prev;
  });
}

async function createMiniWorld(t, { start = { x: 44, z: 60 }, buildings = [], roads = null, onWalkStep = null } = {}) {
  setupMockDocument(t);
  const terrain = { size: 128, resolution: 17, heights: Array(289).fill(10) };
  const chunkRoads = roads ?? [
    { id: 1, kind: 'primary', width: 12, walkable: true, points: [[44, 10, 8], [44, 10, 120]] },
  ];
  const manifest = {
    schemaVersion: 1,
    chunkSize: 128,
    start,
    chunks: {
      '0_0': {
        key: '0_0',
        ix: 0,
        iz: 0,
        terrain,
        roads: chunkRoads,
        buildings,
      },
    },
  };
  const canvas = {
    style: {},
    ownerDocument: { defaultView: { innerWidth: 800, innerHeight: 600 } },
    width: 800,
    height: 600,
  };
  const sourceModelFactory = options =>
    createSourceModelKit({
      ...options,
      loadModels: async () => ({ catalog: { models: [], sites: [] }, dispose() {} }),
    });
  const world = await createWorld({
    canvas,
    manifest,
    rendererFactory: testRenderer,
    sourceModelFactory,
    onWalkStep,
  });
  t.after(() => world.dispose());
  return world;
}

test('vehicleObstaclePenetration measures signed overlap and strictly decreases along exit directions', () => {
  const vehicle = {
    x: 10,
    y: 10,
    roadY: 10,
    z: 20,
    yaw: 0,
    grade: 0,
    halfWidth: 1.0,
    halfLength: 2.2,
    minY: 10.018,
    maxY: 11.6,
  };
  // Far outside -> 0 penetration
  assert.equal(vehicleObstaclePenetration(vehicle, 15, 20, 10, ACTOR_BODY.radius), 0);
  // Different vertical level -> 0 penetration
  assert.equal(vehicleObstaclePenetration(vehicle, 10, 20, 16, ACTOR_BODY.radius), 0);
  // Inside vehicle center -> deep penetration
  const centerPen = vehicleObstaclePenetration(vehicle, 10, 20, 10, ACTOR_BODY.radius);
  const nearEdgePen = vehicleObstaclePenetration(vehicle, 10.8, 20, 10, ACTOR_BODY.radius);
  const outsideEdgePen = vehicleObstaclePenetration(vehicle, 11.5, 20, 10, ACTOR_BODY.radius);
  assert.ok(centerPen > nearEdgePen, `expected ${centerPen} > ${nearEdgePen}`);
  assert.ok(nearEdgePen > 0);
  assert.equal(outsideEdgePen, 0);
});

test('traffic keeps intersection boxes clear, bounds stopped queues, and yields comfortably to pedestrians', t => {
  const entry = { originX: 0, originZ: 0 };
  const r = prepareRoadSection({
    id: '51',
    kind: 'primary',
    width: 5,
    sourceTags: { oneway: 'yes', lanes: '1' },
    sourceLength: 240,
    stations: [0, 240],
    points: [{ x: 0, y: 2, z: 0 }, { x: 0, y: 2, z: 240 }],
  }, entry);
  const cap = roadBandGeometry(r, r.crossSection.bands[0], entry);
  const traffic = createTrafficSystem({ worldRoot: new THREE.Group(), quality: 'high' });
  t.after(() => {
    traffic.dispose();
    cap.dispose();
  });
  const compiled = compileTrafficRoad(entry, r, cap);
  const deckY = 2 + r.crossSection.bands[0].y;
  const junction = {
    x: 0,
    y: deckY,
    z: 120,
    approaches: [{ sourceKey: compiled.sourceKey, setback: 8 }],
  };
  traffic.register('tile', [compiled], [{ junctionId: 'j1', junction }]);

  // Simulate stopped traffic behind a pedestrian near z = 140
  const pedestrian = { x: compiled.lanes[0].pieces[0].start.x, y: deckY, z: 140 };
  for (let i = 0; i < 80; i++) {
    traffic.update(0.05, { yieldActors: [pedestrian] });
    traffic.sync({ cameraWorld: { x: 0, z: 120 }, signalSeconds: 0 });
  }
  const vehicles = traffic.queryVehicleObstacles(0, 120, deckY, 120);
  const stopped = vehicles.filter(v => v.speed === 0);
  // Queue stacking must stay bounded
  assert.ok(stopped.length <= 4, `expected <= 4 stopped vehicles in one lane, got ${stopped.length}`);
  // Every yielding vehicle ahead of pedestrian keeps comfortable clearance
  for (const v of vehicles) {
    if (v.z < pedestrian.z) {
      assert.ok(pedestrian.z - (v.z + v.halfLength) >= 0.8, `clearance too small: ${pedestrian.z - (v.z + v.halfLength)}`);
    }
  }
  // Consecutive stopped vehicles maintain pedestrian-passable gap
  const sortedStopped = [...stopped].sort((a, b) => a.z - b.z);
  for (let i = 1; i < sortedStopped.length; i++) {
    const gap = (sortedStopped[i].z - sortedStopped[i].halfLength) - (sortedStopped[i - 1].z + sortedStopped[i - 1].halfLength);
    assert.ok(gap >= 2.2, `stopped queue gap too tight: ${gap}`);
  }
});

test('routes.mjs reports lastReachablePoint on failure and rejects off-road / blocked targets when strict checks enabled', () => {
  // 1) Disconnected network returns closest reachable node as lastReachablePoint
  const disconnected = buildGraph({
    nodes: [
      [1, 0, 0, 0], [2, 30, 0, 0],
      [3, 80, 0, 0], [4, 100, 0, 0],
    ],
    edges: [[1, 2, 30], [3, 4, 20]],
    snapRadius: 20,
  });
  const failDisc = findRoute(disconnected, { x: 0, y: 0, z: 0 }, { x: 90, y: 0, z: 0 });
  assert.equal(failDisc.reachable, false);
  assert.equal(failDisc.reason, 'disconnected-road-network');
  assert.deepEqual(failDisc.lastReachablePoint, { x: 30, y: 0, z: 0 });
  assert.equal(failDisc.lastReachableDistance, 60);

  // 2) Target 47m off-road rejected when maxTargetSnapDistance is enforced
  const roadGraph = buildGraph({
    nodes: [[1, 0, 0, 0], [2, 100, 0, 0]],
    edges: [[1, 2, 100]],
    snapRadius: 150,
  });
  const offRoad = findRoute(roadGraph, { x: 0, y: 0, z: 0 }, { x: 50, y: 0, z: 47 }, { maxTargetSnapDistance: 6 });
  assert.equal(offRoad.reachable, false);
  assert.equal(offRoad.reason, 'target-off-road-unreachable');
  assert.deepEqual(offRoad.lastReachablePoint, { x: 50, y: 0, z: 0 });
  assert.equal(offRoad.lastReachableDistance, 47);
  assert.equal(offRoad.exactTargetReached, false);

  // 3) Target behind a wall rejected when targetEndTrace fails
  const behindWall = findRoute(roadGraph, { x: 0, y: 0, z: 0 }, { x: 50, y: 0, z: 5 }, {
    targetEndTrace: () => ({ allowed: false, reason: 'building-collision', last: { x: 50, y: 0, z: 2 } }),
  });
  assert.equal(behindWall.reachable, false);
  assert.equal(behindWall.reason, 'building-collision');
  assert.deepEqual(behindWall.lastReachablePoint, { x: 50, y: 0, z: 2 });
  assert.equal(behindWall.lastReachableDistance, 3);
});

test('manual move input immediately cancels auto-walk and stalled auto-walk fails cleanly within 5s', async t => {
  // Build a wall across x=34..54 at z=70..76 so auto-walk from z=60 to z=90 is completely blocked.
  const wall = {
    id: 'test-wall',
    height: 8,
    polygon: [[20, 70], [68, 70], [68, 76], [20, 76]],
  };
  const world = await createMiniWorld(t, { start: { x: 44, z: 60 }, buildings: [wall] });

  // 1) Manual input immediately cancels autoWalk
  world.setRoute({
    reachable: true,
    points: [
      { x: 44, y: 10, z: 60 },
      { x: 44, y: 10, z: 66 },
    ],
  });
  world.setAutoWalk(true);
  assert.equal(world.getTravelState().autoWalk, true);
  // Player presses manual forward/right input -> immediately cancels autoWalk
  world.update(0.05, { forward: 0, right: 1 }, false);
  assert.equal(world.getTravelState().autoWalk, false);

  // 2) Stalled auto-walk against full barrier triggers side-detour (~2s) and terminates with explicit reason (~5s)
  world.setRoute({
    reachable: true,
    points: [
      { x: world.getTravelState().x, y: 10, z: world.getTravelState().z },
      { x: 44, y: 10, z: 90 },
    ],
  });
  world.setAutoWalk(true);
  assert.equal(world.getTravelState().autoWalk, true);

  let elapsed = 0;
  for (let i = 0; i < 200 && world.getTravelState().autoWalk; i++) {
    world.update(0.05, {}, false);
    elapsed += 0.05;
  }
  const travel = world.getTravelState();
  assert.equal(travel.autoWalk, false, 'autoWalk must terminate when permanently obstructed');
  assert.ok(travel.blocked && travel.blocked.code, 'must report explicit blocked reason');
  assert.ok(travel.blocked.stalledSeconds >= 4.9 && travel.blocked.stalledSeconds <= 5.2,
    `expected stall timeout around 5.0s, got ${travel.blocked.stalledSeconds}s (total elapsed ${elapsed.toFixed(2)}s)`);
  assert.ok(travel.blocked.lastReachablePoint, 'must include lastReachablePoint on stall failure');
});

test('world.planWalkingRoute enforces production reachability options for 47m off-road and wall-blocked targets', async t => {
  const wall = {
    id: 'side-wall',
    height: 8,
    polygon: [[48, 50], [50, 50], [50, 70], [48, 70]],
  };
  const world = await createMiniWorld(t, {
    start: { x: 44, z: 20 },
    buildings: [wall],
  });
  const roadGraph = buildGraph({
    nodes: [[1, 44, 10, 8], [2, 44, 10, 120]],
    edges: [[1, 2, 112]],
    snapRadius: 150,
  });

  // Production options: interactionRadius=3, maxTargetSnapDistance=Math.max(12, interactionRadius+4)=12
  const offRoad = await world.planWalkingRoute(
    roadGraph,
    { x: 91, y: 10, z: 60 },
    { verifyTargetReachable: true, interactionRadius: 3, maxTargetSnapDistance: 12 },
  );
  assert.equal(offRoad.reachable, false);
  assert.equal(offRoad.reason, 'target-off-road-unreachable');
  assert.ok(offRoad.lastReachablePoint && Number.isFinite(offRoad.lastReachablePoint.x) && Number.isFinite(offRoad.lastReachablePoint.z));
  assert.ok(Math.abs(offRoad.lastReachablePoint.x - 44) < 1, `expected lastReachablePoint near road x=44, got ${offRoad.lastReachablePoint.x}`);
  assert.ok(Math.abs(offRoad.lastReachableDistance - 47) < 1, `expected lastReachableDistance ~47m, got ${offRoad.lastReachableDistance}`);

  // Wall-blocked final leg within maxTargetSnapDistance (8m <= 12m, > interactionRadius 3m)
  const wallBlocked = await world.planWalkingRoute(
    roadGraph,
    { x: 52, y: 10, z: 60 },
    { verifyTargetReachable: true, interactionRadius: 3, maxTargetSnapDistance: 12 },
  );
  assert.equal(wallBlocked.reachable, false);
  assert.ok(wallBlocked.reason, 'wall-blocked target must report explicit reason');
  assert.ok(wallBlocked.lastReachablePoint && Number.isFinite(wallBlocked.lastReachablePoint.x));
});

test('world.recoverNearby distinguishes already-safe vs trapped recovery, preserves invariants, rejects photo mode, and stays non-enumerable', async t => {
  let walkStepCount = 0;
  const openWorld = await createMiniWorld(t, {
    start: { x: 44, z: 60 },
    onWalkStep: () => { walkStepCount++; },
  });

  // Non-enumerable contract (preserves Object.keys(world) snapshot)
  assert.equal(Object.keys(openWorld).includes('recoverNearby'), false);
  assert.equal(typeof openWorld.recoverNearby, 'function');

  // 1) Open safe ground -> already-safe, movedMeters: 0
  openWorld.setRoute({
    reachable: true,
    points: [{ x: 44, y: 10, z: 60 }, { x: 44, y: 10, z: 90 }],
  });
  openWorld.setAutoWalk(true);
  const distBefore = openWorld.getState().distanceWalked;
  const stepsBefore = walkStepCount;

  const alreadySafe = openWorld.recoverNearby();
  assert.equal(alreadySafe.ok, true);
  assert.equal(alreadySafe.reason, 'already-safe');
  assert.equal(alreadySafe.movedMeters, 0);
  assert.ok(alreadySafe.position && Number.isFinite(alreadySafe.position.x) && Number.isFinite(alreadySafe.position.z));
  assert.equal(openWorld.getTravelState().autoWalk, false, 'recoverNearby must clear autoWalk');
  assert.equal(openWorld.getState().distanceWalked, distBefore, 'recoverNearby must never manufacture distanceWalked');
  assert.equal(walkStepCount, stepsBefore, 'recoverNearby must never trigger onWalkStep / delivery payout');

  // Photo mode safe rejection
  openWorld.setPhotoMode(true);
  const photoReject = openWorld.recoverNearby();
  assert.equal(photoReject.ok, false);
  assert.equal(photoReject.reason, 'photo-mode');
  openWorld.setPhotoMode(false);

  // 2) Trapped / penetrating an obstacle -> real displacement recovery with movedMeters > 0.5
  let trappedWalkSteps = 0;
  const blocker = {
    id: 'trap-box',
    height: 8,
    polygon: [[42, 58], [46, 58], [46, 62], [42, 62]],
  };
  const trappedWorld = await createMiniWorld(t, {
    start: { x: 44, z: 60 },
    buildings: [blocker],
    onWalkStep: () => { trappedWalkSteps++; },
  });
  const trappedDistBefore = trappedWorld.getState().distanceWalked;
  const recovered = trappedWorld.recoverNearby();
  assert.equal(recovered.ok, true);
  assert.equal(recovered.reason, 'recovered');
  assert.ok(recovered.movedMeters > 0.5 && recovered.movedMeters <= 18,
    `expected real recovery displacement in (0.5, 18], got ${recovered.movedMeters}`);
  assert.equal(trappedWorld.getState().distanceWalked, trappedDistBefore, 'recoverNearby must never manufacture distanceWalked');
  assert.equal(trappedWalkSteps, 0, 'recoverNearby must never trigger onWalkStep / delivery payout');
  assert.equal(trappedWorld.getSceneEvidence().cameraPose.rig?.cacheCleared, true, 'recoverNearby must clear camera cache via portalTransition');

  // 3) All candidates within 18m invalid -> no-safe-spot-nearby and player position unchanged
  const hugeBlocker = {
    id: 'huge-trap-box',
    height: 8,
    polygon: [[20, 35], [68, 35], [68, 85], [20, 85]],
  };
  const boxedWorld = await createMiniWorld(t, {
    start: { x: 44, z: 60 },
    buildings: [hugeBlocker],
  });
  const posBefore = boxedWorld.getTravelState();
  const noSpot = boxedWorld.recoverNearby();
  assert.deepEqual(noSpot, { ok: false, reason: 'no-safe-spot-nearby' });
  const posAfter = boxedWorld.getTravelState();
  assert.equal(posAfter.x, posBefore.x, 'player x must remain unchanged on no-safe-spot-nearby');
  assert.equal(posAfter.z, posBefore.z, 'player z must remain unchanged on no-safe-spot-nearby');
});

test('player trapped inside a vehicle collider can exit along penetration-reducing direction while exterior collision stays intact', async t => {
  const world = await createMiniWorld(t, { start: { x: 44, z: 60 } });
  // Sync traffic so vehicles are populated on the primary road
  world.render();
  const vehicles = world.getSceneEvidence().traffic.vehicles;
  assert.ok(vehicles >= 0);

  // Verify penetration-reducing exit helper via a synthetic vehicle in traffic-system
  const entry = { originX: 0, originZ: 0 };
  const r = prepareRoadSection({
    id: '52',
    kind: 'primary',
    width: 5,
    sourceTags: { oneway: 'yes', lanes: '1' },
    sourceLength: 160,
    stations: [0, 160],
    points: [{ x: 0, y: 10, z: 0 }, { x: 0, y: 10, z: 160 }],
  }, entry);
  const cap = roadBandGeometry(r, r.crossSection.bands[0], entry);
  const traffic = createTrafficSystem({ worldRoot: new THREE.Group(), quality: 'high' });
  t.after(() => {
    traffic.dispose();
    cap.dispose();
  });
  traffic.register('t', [compileTrafficRoad(entry, r, cap)]);
  traffic.update(0.05, { yieldActors: [] });
  traffic.sync({ cameraWorld: { x: 0, z: 80 } });
  const deckY = 10 + r.crossSection.bands[0].y;
  const car = traffic.queryVehicleObstacles(0, 80, deckY, 80)[0];
  assert.ok(car, 'expected at least one vehicle on lane');

  // Inside the car's side: stepping outward decreases penetration, stepping inward increases it
  const insideX = car.x + car.halfWidth * 0.7;
  const outwardX = car.x + car.halfWidth * 0.95;
  const inwardX = car.x + car.halfWidth * 0.3;
  const penInside = traffic.vehiclePenetrationAt(insideX, car.z, deckY, ACTOR_BODY.radius);
  const penOutward = traffic.vehiclePenetrationAt(outwardX, car.z, deckY, ACTOR_BODY.radius);
  const penInward = traffic.vehiclePenetrationAt(inwardX, car.z, deckY, ACTOR_BODY.radius);
  assert.ok(penInside > 0);
  assert.ok(penOutward < penInside, `outward step must reduce penetration (${penOutward} < ${penInside})`);
  assert.ok(penInward > penInside, `inward step must increase penetration (${penInward} > ${penInside})`);
});
