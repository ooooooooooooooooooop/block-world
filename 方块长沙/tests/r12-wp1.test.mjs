import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { buildGraph, findRoute } from '../src/routes.mjs';
import { buildWalkNetwork, findWalkRoute } from '../src/walk-connections.mjs';
import { prepareRoadSection, roadBandGeometry } from '../src/road-sections.mjs';
import {
  compileTrafficRoad,
  computeBrakingDistance,
  createTrafficSystem,
  predictVehicleOccupancy,
} from '../src/traffic-system.mjs';
import { resolveAutoSprintSpeed } from '../src/actor-motion.mjs';
import { classifyAutoWalkStall, computePortraitWelcomeShot } from '../src/world.mjs';

test('WP1 routes compareByTotalDistance prefers shorter total route with approach over closer-snap detour', () => {
  // Real graph without synthetic edges:
  // Path A (long detour): n0(0,0) -> n1(0,200) -> n2(73,200) -> n3(73,1)  (snap=1m, route=472m)
  // Path B (same-shore walk): n0(0,0) -> n4(70.5,0)                       (snap=2.5m, route=70.5m)
  const graph = buildGraph({
    nodes: [
      ['n0', 0, 0, 0, { network: 'road' }],
      ['n1', 0, 0, 200, { network: 'road' }],
      ['n2', 73, 0, 200, { network: 'road' }],
      ['n3', 73, 0, 1, { network: 'road' }],
      ['n4', 70.5, 0, 0, { network: 'local' }],
    ],
    edges: [
      ['n0', 'n1', 200, false, { network: 'road' }],
      ['n1', 'n2', 73, false, { network: 'road' }],
      ['n2', 'n3', 199, false, { network: 'road' }],
      ['n0', 'n4', 70.5, false, { network: 'local', kind: 'walkway' }],
    ],
  });

  const legacy = findRoute(graph, { x: 0, y: 0, z: 0 }, { x: 73, y: 0, z: 0 });
  assert.equal(legacy.reachable, true);
  assert.ok(legacy.distance > 400, 'legacy snap-first route picks 1m-snap detour');

  const optimized = findRoute(
    graph,
    { x: 0, y: 0, z: 0 },
    { x: 73, y: 0, z: 0 },
    { allStarts: true, compareByTotalDistance: true },
  );
  assert.equal(optimized.reachable, true);
  assert.ok(optimized.distance < 80, `expected <80m same-shore walk, got ${optimized.distance}`);
  assert.equal(optimized.routeDiagnostics.compareByTotalDistance, true);
  assert.equal(optimized.routeDiagnostics.targetEdgeNetwork, 'local');
  assert.ok(optimized.routeDiagnostics.totalWithApproachDistance < 80);
});

test('WP1 routes disable nearest point on zero progress and preserve progress when partial advance exists', () => {
  // Disconnected components: start is on isolated stub [0,0]->[0.2,0], target is at (100,0)
  const zeroGraph = buildGraph({
    snapRadius: 20,
    nodes: [
      ['s0', 0, 0, 0],
      ['s1', 0.2, 0, 0],
      ['t0', 98, 0, 0],
      ['t1', 100, 0, 0],
    ],
    edges: [
      ['s0', 's1', 0.2],
      ['t0', 't1', 2],
    ],
  });
  const blockedZero = findRoute(zeroGraph, { x: 0, y: 0, z: 0 }, { x: 100, y: 0, z: 0 });
  assert.equal(blockedZero.reachable, false);
  assert.equal(blockedZero.reason, 'disconnected-road-network');
  assert.equal(blockedZero.zeroProgress, true);
  assert.equal(blockedZero.nearestPointDisabled, true);
  assert.ok(blockedZero.remainingDistance > 99);

  // Partial advance: start can walk 45m toward target before real disconnect
  const partialGraph = buildGraph({
    snapRadius: 20,
    nodes: [
      ['s0', 0, 0, 0],
      ['s1', 45, 0, 0],
      ['t0', 98, 0, 0],
      ['t1', 100, 0, 0],
    ],
    edges: [
      ['s0', 's1', 45],
      ['t0', 't1', 2],
    ],
  });
  const blockedPartial = findRoute(partialGraph, { x: 0, y: 0, z: 0 }, { x: 100, y: 0, z: 0 });
  assert.equal(blockedPartial.reachable, false);
  assert.equal(blockedPartial.zeroProgress, false);
  assert.equal(blockedPartial.nearestPointDisabled, false);
  assert.ok(Math.abs(blockedPartial.remainingDistance - 55) < 0.1);
});

test('WP1 findWalkRoute avoids longitudinal carriageway walking when sidewalk band exists', async () => {
  const graph = buildGraph({
    nodes: [
      ['r0', 0, 0, 0, { network: 'road' }],
      ['r1', 60, 0, 0, { network: 'road' }],
      ['w0', 0, 0, 4, { network: 'local' }],
      ['w1', 60, 0, 4, { network: 'local' }],
    ],
    edges: [
      ['r0', 'r1', 60, false, { network: 'road', hasSidewalk: true }],
      ['r0', 'w0', 4, false, { network: 'local', kind: 'band-crossing' }],
      ['r1', 'w1', 4, false, { network: 'local', kind: 'band-crossing' }],
      ['w0', 'w1', 60, false, { network: 'local', kind: 'sidewalk' }],
    ],
  });
  graph.hasWalkingBands = true;

  const route = await findWalkRoute(
    graph,
    { x: 0, y: 0, z: 3.5 },
    { x: 60, y: 0, z: 3.5 },
    { trace: () => ({ allowed: true, reason: null }) },
  );
  assert.equal(route.reachable, true);
  assert.equal(route.segments.some(s => s.onCarriageway), false);
  assert.ok(route.segments.some(s => s.kind === 'sidewalk'));
});

test('WP1 findWalkRoute independently marks carriageway segments as onCarriageway even when hasSidewalk is false', async () => {
  const graph = buildGraph({
    nodes: [
      ['r0', 0, 0, 0, { network: 'road' }],
      ['r1', 40, 0, 0, { network: 'road' }],
    ],
    edges: [
      ['r0', 'r1', 40, false, { network: 'road', role: 'carriageway', onCarriageway: true, carriageway: true, carriagewayLength: 40 }],
    ],
  });

  const route = await findWalkRoute(
    graph,
    { x: 0, y: 0, z: 0 },
    { x: 40, y: 0, z: 0 },
    { trace: () => ({ allowed: true, reason: null }) },
  );
  assert.equal(route.reachable, true);
  assert.equal(route.segments.length, 1);
  assert.equal(route.segments[0].onCarriageway, true);
  assert.equal(route.segments[0].role, 'carriageway');
});

test('WP1 buildWalkNetwork attaches distant roadAccess entrances on long pedestrian street components', async () => {
  // Simulate a 260m historic pedestrian street merged with a landmark threshold at z=260,
  // where two northern points (z=0, z=10) consume the first 2 component road-contact slots.
  const roads = buildGraph({
    nodes: [
      [1, 0, 0, 0],
      [2, 0, 0, 10],
      [3, 0, 0, 260],
      [4, 0, 0, 400],
    ],
    edges: [
      [1, 2, 10, false],
      [2, 3, 250, false],
      [3, 4, 140, false],
    ],
  });
  const street = {
    id: 'historic-street',
    spaceId: 'precinct',
    kind: 'public-floor-path',
    width: 4,
    source: 'test-street',
    points: [
      { x: 0.1, y: 0, z: 0, roadAccess: true },
      { x: 0.1, y: 0, z: 10, roadAccess: true },
      { x: 2.0, y: 0, z: 260, roadAccess: true },
    ],
  };
  const threshold = {
    id: 'landmark-threshold',
    spaceId: 'precinct',
    kind: 'public-floor-path',
    width: 3,
    source: 'test-threshold',
    points: [
      { x: 2.0, y: 0, z: 260, roadAccess: true },
      { x: 4.0, y: 0, z: 260, roadAccess: true },
    ],
  };
  const { graph, evidence } = await buildWalkNetwork(roads, [street, threshold], {
    standingAt: p => ({ y: p.y }),
    roadHeight: () => 0,
    trace: (_a, b) => ({ allowed: true, last: b }),
    joinRadius: 5,
  });
  const contacts = evidence.accepted.filter(e => e.kind === 'road-contact');
  assert.ok(contacts.length >= 3, `expected distant south entrance to get a road-contact, got ${contacts.length}`);

  // Walking from z=400 (south) to landmark-threshold at z=260 should take ~144m, not overshoot to z=0 and backtrack (~660m).
  const route = await findWalkRoute(
    graph,
    { x: 0, y: 0, z: 400 },
    { x: 4, y: 0, z: 260 },
    {
      trace: () => ({ allowed: true, reason: null }),
      targetAccept: c => c.edge.record === 'landmark-threshold',
    },
  );
  assert.equal(route.reachable, true);
  assert.ok(route.distance < 170, `expected direct south entry <170m, got ${route.distance.toFixed(1)}m`);
});

test('WP1 traffic braking distance, predicted occupancy, and crosswalk pedestrian yield', () => {
  assert.equal(computeBrakingDistance(0, 3), 0);
  assert.ok(Math.abs(computeBrakingDistance(9, 3) - 13.5) < 1e-6);

  const moving = { x: 0, y: 0, z: 0, roadY: 0, grade: 0, yaw: 0, speed: 9, halfLength: 2.2, halfWidth: 0.95, minY: 0, maxY: 1.5 };
  const predMoving = predictVehicleOccupancy(moving, 1.2, 3.0);
  assert.ok(predMoving.forwardReach >= 13.5);
  assert.ok(predMoving.halfLength > moving.halfLength + 6);

  const stopped = { ...moving, speed: 0 };
  const predStopped = predictVehicleOccupancy(stopped, 1.2, 3.0);
  assert.equal(predStopped.forwardReach, 0);
  assert.equal(predStopped.halfLength, stopped.halfLength);

  // Build a straight 160m two-lane road with standard section geometry
  const entry = { originX: -256, originZ: -256, terrain: { size: 512 } };
  const road = prepareRoadSection({
    id: 'wp1-test-road',
    kind: 'secondary',
    width: 10,
    sourceTags: { highway: 'secondary', lanes: '2', oneway: 'no' },
    sourceLength: 160,
    stations: [0, 160],
    points: [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 160 }],
  }, entry);
  const topGeo = roadBandGeometry(road, road.crossSection.bands[0], entry);
  const compiled = compileTrafficRoad(entry, road, topGeo);
  assert.equal(compiled.lanes.length, 2);

  const worldRoot = new THREE.Group();
  const traffic = createTrafficSystem({ worldRoot, quality: 'medium', enabled: true });
  traffic.register('c0', [compiled]);

  // Step once with a stationary pedestrian off-carriageway (on sidewalk) -> no false-positive yield
  traffic.update(0.1, { yieldActors: [{ x: 12, y: 0, z: 80, radius: 0.47 }] });
  traffic.sync({ cameraWorld: { x: 0, z: 80 } });
  const initial = traffic.queryVehicleObstacles(0, 80, 0, 80);
  assert.ok(initial.length > 0, 'expected spawned traffic vehicles');
  assert.equal(initial.every(v => !v.yielding), true, 'off-carriageway pedestrian must not cause false-positive yield');
  const lead = initial.find(v => Math.cos(v.yaw) > 0.5) ?? initial[0];
  const dirZ = Math.cos(lead.yaw) >= 0 ? 1 : -1;

  // Predicted corridor ahead of moving vehicle hits; other floor does not
  const aheadHits = traffic.queryPredictedVehicleObstacles(lead.x, lead.z + dirZ * 8, 0, 0.6, 1.2);
  assert.ok(aheadHits.some(v => v.id === lead.id), 'predicted corridor should cover braking reach ahead');
  const wrongFloorHits = traffic.queryPredictedVehicleObstacles(lead.x, lead.z + dirZ * 8, 6.0, 0.6, 1.2);
  assert.equal(wrongFloorHits.length, 0, 'different floor must not false-positive');

  // Place a pedestrian inside the crosswalk ahead of the vehicle and step simulation
  const pedX = lead.x;
  const pedZ = lead.z + dirZ * (lead.halfLength + 6.5);
  for (let i = 0; i < 20; i++) {
    traffic.update(0.1, { yieldActors: [{ x: pedX, y: 0, z: pedZ, radius: 0.47 }] });
    traffic.sync({ cameraWorld: { x: 0, z: 80 } });
  }
  const after = traffic.queryVehicleObstacles(pedX, pedZ, 0, 15).find(v => v.id === lead.id);
  assert.ok(after, 'vehicle should remain tracked');
  assert.ok(after.speed < 2.0 || after.yielding, `vehicle should yield/brake for crosswalk pedestrian, got speed=${after.speed}, yielding=${after.yielding}`);
  assert.equal(traffic.vehiclePenetrationAt(pedX, pedZ, 0, 0.47), 0, 'yielding vehicle must not penetrate pedestrian');

  traffic.dispose();
  topGeo.dispose();
});

test('WP1 auto-walk sprint multiplier respects cap and safety bypass modes', () => {
  const base = 3.2;
  assert.equal(resolveAutoSprintSpeed(base, { sprintMultiplier: 1, maxSpeed: 6.4 }), 3.2);
  assert.ok(Math.abs(resolveAutoSprintSpeed(base, { sprintMultiplier: 1.5, maxSpeed: 6.4 }) - 4.8) < 1e-6);
  assert.equal(resolveAutoSprintSpeed(base, { sprintMultiplier: 3.0, maxSpeed: 6.4 }), 6.4);
  // Follow / yield modes never accelerate past safe bypass speed
  assert.equal(resolveAutoSprintSpeed(1.5, { sprintMultiplier: 2.0, maxSpeed: 6.4, bypassType: 'follow' }), 1.5);
  assert.equal(resolveAutoSprintSpeed(1.5, { sprintMultiplier: 2.0, maxSpeed: 6.4, bypassType: 'yield' }), 1.5);
  assert.equal(resolveAutoSprintSpeed(1.5, { sprintMultiplier: 2.0, maxSpeed: 6.4, bypassType: 'yield-wait' }), 1.5);
  // Invalid inputs safely fall back
  assert.equal(resolveAutoSprintSpeed(base, { sprintMultiplier: NaN, maxSpeed: 6.4 }), base);
});

test('WP1 stall classifier separates signal, chunk, dynamic congestion, and static disconnect', () => {
  assert.equal(classifyAutoWalkStall({ waitingForChunk: true, vehicleBlocked: true }), 'waiting-chunk');
  assert.equal(classifyAutoWalkStall({ waitingForSignal: true }), 'waiting-signal');
  assert.equal(classifyAutoWalkStall({ vehicleBlocked: true }), 'dynamic-congestion');
  assert.equal(classifyAutoWalkStall({ actorBlocked: true }), 'dynamic-congestion');
  assert.equal(classifyAutoWalkStall({ staticReason: 'building-collision' }), 'static-disconnect');
});

test('WP1 portrait welcome director framing adapts cleanly across portrait aspect ratios', () => {
  const narrow = computePortraitWelcomeShot(390 / 844);
  const medium = computePortraitWelcomeShot(360 / 640);
  const tall = computePortraitWelcomeShot(360 / 880);

  for (const shot of [narrow, medium, tall]) {
    assert.ok(shot.fov >= 62 && shot.fov <= 76, `FOV ${shot.fov} out of safe range [62, 76]`);
    assert.ok(Number.isFinite(shot.position.x) && Number.isFinite(shot.position.y) && Number.isFinite(shot.position.z));
    assert.ok(Number.isFinite(shot.target.x) && Number.isFinite(shot.target.y) && Number.isFinite(shot.target.z));
  }
  // Narrower portrait pulls further back to preserve both pavilion and riverfront
  const distNarrow = Math.hypot(narrow.position.x - narrow.target.x, narrow.position.z - narrow.target.z);
  const distMedium = Math.hypot(medium.position.x - medium.target.x, medium.position.z - medium.target.z);
  assert.ok(distNarrow > distMedium, `expected narrow portrait (${distNarrow}) to pull back further than medium (${distMedium})`);
});
