import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildGraph,
  findRoute,
  findMultiCandidateRoute,
  findMultiCandidateRouteAsync,
} from '../src/routes.mjs';
import {
  isMandatoryRouteWaypoint,
  resolveWallSlideStep,
  resolveThirdPersonCameraAvoidance,
  rankRecoveryCandidates,
} from '../src/world.mjs';

function makeGraph(nodes, edges, snapRadius = 150) {
  return buildGraph({ nodes, edges, snapRadius });
}

test('R13-A1: 12m/31m off-road nearest points never disguise as direct arrival when interactionRadius is set', () => {
  const graph = makeGraph(
    [
      ['n0', 0, 62, 0],
      ['n1', 50, 62, 0],
    ],
    [['n0', 'n1', 50]],
  );
  const start = { x: 2, y: 62, z: 0 };

  const target12m = { x: 40, y: 62, z: 12 };
  const r12 = findRoute(graph, start, target12m, {
    interactionRadius: 3,
    maxTargetSnapDistance: 10,
  });
  assert.equal(r12.reachable, false);
  assert.equal(r12.reason, 'target-off-road-unreachable');
  assert.ok(r12.alternativePoint, 'should preserve alternativePoint');
  assert.ok(Math.abs(r12.lastReachableDistance - 12) < 0.1);

  const target31m = { x: 40, y: 62, z: 31 };
  const r31 = findRoute(graph, start, target31m, {
    interactionRadius: 3,
    targetEndTrace: (endPoint) => ({
      allowed: false,
      reason: 'building-collision',
      last: endPoint,
    }),
  });
  assert.equal(r31.reachable, false);
  assert.equal(r31.reason, 'building-collision');
  assert.ok(r31.alternativePoint);
  assert.ok(Math.abs(r31.lastReachableDistance - 31) < 0.1);
});

test('R13-A1: findRoute skips blocked closer projection and selects physically reachable entrance projection', () => {
  // Two parallel roads: z=0 (closer to target at z=2, but blocked by fence) and z=6 (reachable via gap)
  const graph = makeGraph(
    [
      ['a0', 0, 62, 0],
      ['a1', 30, 62, 0],
      ['b0', 0, 62, 6],
      ['b1', 30, 62, 6],
    ],
    [
      ['a0', 'a1', 30],
      ['a0', 'b0', 6],
      ['b0', 'b1', 30],
    ],
  );
  const start = { x: 0, y: 62, z: 0 };
  const target = { x: 25, y: 62, z: 2.5 };

  const routeWithRadius = (interactionRadius, maxTargetSnapDistance = 12) => findRoute(graph, start, target, {
    interactionRadius,
    maxTargetSnapDistance,
    targetEndTrace: (endPoint, tgt) => {
      // Fence blocks crossing from z < 1 toward target, while z >= 5 is open.
      if (endPoint.z < 1) {
        return { allowed: false, reason: 'street-furniture', last: endPoint };
      }
      return { allowed: true, last: { x: tgt.x, y: tgt.y, z: tgt.z } };
    },
  });

  const route = routeWithRadius(2.4);
  assert.equal(route.reachable, true);
  assert.ok(route.targetRoadPosition.z > 5.5, 'should pick the open entrance road at z=6');
  assert.equal(route.routeDiagnostics.rejectedEndTraceCount >= 1, true);

  // At exactly 2.5 m the blocked near road already permits interaction.
  const near = routeWithRadius(2.5, 3); // Exclude the fully walkable road 3.5 m away.
  assert.equal(near.reachable, true);
  assert.equal(near.targetRoadPosition.z, 0);
  assert.equal(near.exactTargetReached, false);
});

test('R13-A1: multi-candidate real entrance search picks accessible entrance and preserves reason/alternative when all fail', async () => {
  const graph = makeGraph(
    [
      ['s0', 0, 62, 0],
      ['s1', 40, 62, 0],
      ['s2', 40, 62, 20],
    ],
    [
      ['s0', 's1', 40],
      ['s1', 's2', 20],
    ],
  );
  const start = { x: 0, y: 62, z: 0 };

  // Candidate 0 is 18m off-road (unreachable); Candidate 1 is real street-side entrance on s1-s2.
  const candidates = [
    { id: 'tea-back-wall', x: 20, y: 62, z: 18 },
    { id: 'tea-front-door', x: 40.5, y: 62, z: 12 },
  ];
  const res = await findMultiCandidateRouteAsync(graph, start, candidates, {
    interactionRadius: 3,
    maxTargetSnapDistance: 8,
    targetEndTrace: (endPoint, tgt) => {
      const d = Math.hypot(endPoint.x - tgt.x, endPoint.z - tgt.z);
      return d <= 3 ? { allowed: true, last: tgt } : { allowed: false, reason: 'building-collision', last: endPoint };
    },
  });
  assert.equal(res.reachable, true);
  assert.equal(res.selectedCandidate.id, 'tea-front-door');
  assert.equal(res.candidateAttempts.length, 2);
  assert.equal(res.candidateAttempts[0].reachable, false);
  assert.equal(res.candidateAttempts[1].reachable, true);

  // When all candidates fail (wrong floor or >12m off-road), return reachable:false with alternativePoint.
  const unreachable = findMultiCandidateRoute(
    graph,
    start,
    [
      { id: 'upper-deck', x: 20, y: 68, z: 0 },
      { id: 'courtyard-locked', x: 20, y: 62, z: 18 },
    ],
    { interactionRadius: 3, maxTargetSnapDistance: 8, maxTargetVertical: 0.9 },
  );
  assert.equal(unreachable.reachable, false);
  assert.ok(unreachable.reason);
  assert.ok(unreachable.alternativePoint);
  assert.equal(unreachable.candidateAttempts.length, 2);
});

test('R13-A2: mandatory waypoints are identified and never skipped', () => {
  assert.equal(isMandatoryRouteWaypoint({ x: 0, y: 62, z: 0, network: 'road' }), false);
  assert.equal(isMandatoryRouteWaypoint({ x: 0, y: 62, z: 0, mandatory: true }), true);
  assert.equal(isMandatoryRouteWaypoint({ x: 0, y: 62, z: 0, mustVisit: true }), true);
  assert.equal(isMandatoryRouteWaypoint({ x: 0, y: 62, z: 0, kind: 'waypoint' }), true);
  assert.equal(isMandatoryRouteWaypoint({ x: 0, y: 62, z: 0, kind: 'pickup' }), true);
  assert.equal(isMandatoryRouteWaypoint({ x: 0, y: 62, z: 0, kind: 'handoff' }), true);
  assert.equal(isMandatoryRouteWaypoint({ x: 0, y: 62, z: 0, anchorId: 'wuyi-mid' }), true);
});

test('R13-A3: manual wall sliding supports oblique tangent projection, stops head-on without drift, blocks corners, and rejects water/high steps', () => {
  // Wall along z = 0 (solid for z >= 0, open for z < 0).
  const wallClearance = (_x, z) => -z;
  const wallMoveIssue = (_x, z) => (z >= -0.0001 ? { code: 'building-collision' } : null);

  // 1) Oblique hit (~45 deg into wall): slides tangentially along +x without penetrating z >= 0.
  const oblique = resolveWallSlideStep({
    x: 0, z: -0.05, nx: 0.1, nz: 0.05, moveDt: 0.05,
    issueCode: 'building-collision',
    clearance: wallClearance,
    moveIssue: wallMoveIssue,
  });
  assert.equal(oblique.slid, true);
  assert.equal(oblique.reason, 'tangent-projection');
  assert.ok(oblique.x > 0.05, 'should keep tangential +x progress');
  assert.ok(oblique.z < 0, 'must not penetrate wall');

  // 2) Head-on push (90 deg into wall): must stop cleanly with zero sideways drift.
  const headOn = resolveWallSlideStep({
    x: 0, z: -0.05, nx: 0, nz: 0.05, moveDt: 0.05,
    issueCode: 'building-collision',
    clearance: wallClearance,
    moveIssue: wallMoveIssue,
  });
  assert.equal(headOn.slid, false);
  assert.equal(headOn.reason, 'head-on');
  assert.equal(headOn.x, 0);
  assert.equal(headOn.z, -0.05);

  // 3) Near head-on (within deadzone <4.6 deg): still no sideways drift.
  const nearHeadOn = resolveWallSlideStep({
    x: 0, z: -0.05, nx: 0.004, nz: 0.05, moveDt: 0.05,
    issueCode: 'building-collision',
    clearance: wallClearance,
    moveIssue: wallMoveIssue,
  });
  assert.equal(nearHeadOn.slid, false);
  assert.equal(nearHeadOn.reason, 'head-on');

  // 4) Inner corner (both x >= 0 and z >= 0 are solid): no penetration.
  const cornerMoveIssue = (x, z) => (x >= -0.0001 || z >= -0.0001 ? { code: 'building-collision' } : null);
  const corner = resolveWallSlideStep({
    x: -0.02, z: -0.02, nx: 0.05, nz: 0.05, moveDt: 0.05,
    issueCode: 'building-collision',
    clearance: wallClearance,
    moveIssue: cornerMoveIssue,
  });
  assert.equal(corner.slid, false);
  assert.equal(corner.x, -0.02);
  assert.equal(corner.z, -0.02);

  // 5) Water edge and high step must refuse sliding even on oblique input.
  for (const disallowed of ['water-collision', 'step-too-high', 'incomplete-body-support', 'missing-chunk']) {
    const res = resolveWallSlideStep({
      x: 0, z: -0.05, nx: 0.1, nz: 0.05, moveDt: 0.05,
      issueCode: disallowed,
      clearance: wallClearance,
      moveIssue: wallMoveIssue,
    });
    assert.equal(res.slid, false);
    assert.equal(res.reason, 'disallowed-issue');
  }
});

test('R13-A4: recovery ranking requires >=3m verified exit, penalizes recent stuck spots, and avoids 1m trap loops', () => {
  const stuckHistory = [{ x: 0, y: 62, z: 0, t: 10 }, { x: 1.1, y: 62, z: 0.2, t: 15 }];
  const candidates = [
    // Only 1.5m exit -> must be rejected outright
    { id: 'short-exit', x: 1.5, y: 62, z: 0, distance: 1.5, maxExitMeters: 1.5, continuousExitCount: 1, vehicleClearance: 5, predictedVehicleClearance: 5, onCarriageway: false },
    // 1.1m from recent stuck spot -> heavily penalized
    { id: 'repeat-trap', x: 1.2, y: 62, z: 0.3, distance: 1.24, maxExitMeters: 3.0, continuousExitCount: 1, vehicleClearance: 4, predictedVehicleClearance: 4, onCarriageway: false },
    // On carriageway with low vehicle clearance
    { id: 'road-risky', x: 3.5, y: 62, z: 0, distance: 3.5, maxExitMeters: 3.0, continuousExitCount: 2, vehicleClearance: 0.9, predictedVehicleClearance: 0.9, onCarriageway: true },
    // Open sidewalk 4.5m away with >=3m multi-direction exit and full clearance
    { id: 'open-sidewalk', x: 4.5, y: 62, z: 1.0, distance: 4.6, maxExitMeters: 3.0, continuousExitCount: 4, vehicleClearance: 4.5, predictedVehicleClearance: 4.5, onCarriageway: false, exitConnectsToRoute: true, forwardProgressVerified: true },
  ];

  const ranked = rankRecoveryCandidates(candidates, { stuckHistory, minExitMeters: 3.0 });
  assert.equal(ranked.some(r => r.candidate.id === 'short-exit'), false, 'candidates with <3m exit must be filtered out');
  assert.equal(ranked[0].candidate.id, 'open-sidewalk', 'open sidewalk away from stuck history must rank first');
  assert.ok(ranked[0].score > ranked.find(r => r.candidate.id === 'repeat-trap').score + 100);

  // No valid >=3m candidates -> empty ranking (clean no-safe-spot-nearby)
  const none = rankRecoveryCandidates([candidates[0]], { stuckHistory, minExitMeters: 3.0 });
  assert.equal(none.length, 0);
});

test('R13-A5: third-person camera avoids vehicle backpack close-up via sidestep/lift and smooth-recovers after wall pull-in', () => {
  // 1) Vehicle behind player blocks direct arm at 0.7m: camera should sidestep/lift instead of zooming into backpack.
  const vehicleAvoid = resolveThirdPersonCameraAvoidance({
    anchorX: 0, anchorY: 62, anchorZ: 0,
    shoulderY: 63.42,
    camX: 0, camY: 63.8, camZ: 2.8,
    desiredArm: 2.8,
    minSafeArm: 1.65,
    staticHitDist: Infinity,
    vehicleHitDist: 0.7,
    probeCandidate: (cx, _cy, _cz) => (Math.abs(cx) < 0.5 ? { distance: 0.7 } : null),
    dt: 0,
  });
  assert.equal(vehicleAvoid.vehicleOccluded, true);
  assert.match(vehicleAvoid.strategy, /^vehicle-sidestep/);
  assert.ok(vehicleAvoid.appliedArm >= 1.65, 'should keep safe arm so head and feet stay visible');
  assert.equal(vehicleAvoid.headAndFeetVisible, true);

  // 2) Static wall at 1.2m: pulls in fast, then smooth-recovers when clear.
  const wallHit = resolveThirdPersonCameraAvoidance({
    anchorX: 0, anchorY: 62, anchorZ: 0,
    shoulderY: 63.42,
    camX: 0, camY: 63.8, camZ: 2.8,
    desiredArm: 2.8,
    minSafeArm: 1.65,
    staticHitDist: 1.2,
    vehicleHitDist: Infinity,
    dt: 0,
  });
  assert.equal(wallHit.strategy, 'wall-pull-in');
  assert.ok(wallHit.appliedArm < 1.2);

  // Recovery after 1 frame (dt=0.05s) must be smooth (between pulled-in arm and desired arm, not instant snap).
  const recoverStep1 = resolveThirdPersonCameraAvoidance({
    anchorX: 0, anchorY: 62, anchorZ: 0,
    shoulderY: 63.42,
    camX: 0, camY: 63.8, camZ: 2.8,
    desiredArm: 2.8,
    minSafeArm: 1.65,
    staticHitDist: Infinity,
    vehicleHitDist: Infinity,
    prevState: wallHit.state,
    dt: 0.05,
  });
  assert.equal(recoverStep1.strategy, 'clear');
  assert.ok(recoverStep1.appliedArm > wallHit.appliedArm + 0.1, 'should start recovering');
  assert.ok(recoverStep1.appliedArm < 2.6, 'should recover smoothly rather than snapping in 1 frame');
});

test('R13-A6 & real graph sample: real data/graph.json Wuyi neighborhood routing and world.mjs PointLight/stats invariants', () => {
  const graphPath = path.resolve(process.cwd(), 'data/graph.json');
  const rawGraph = JSON.parse(fs.readFileSync(graphPath, 'utf8'));
  const graph = buildGraph(rawGraph);

  // Real Wuyi starter pickup -> handoff nodes from src/delivery-routes.mjs
  const wuyiPickup = { x: -2853.4260349200063, y: 62.420942698546256, z: 97.48472684064662 };
  const wuyiHandoff = { x: -2816.589109948471, y: 62.13985449638505, z: 3.4915255194456796 };
  const realRoute = findRoute(graph, wuyiPickup, wuyiHandoff, {
    maxStartDistance: 12,
    interactionRadius: 4,
    maxTargetSnapDistance: 8,
  });
  assert.equal(realRoute.reachable, true);
  assert.ok(realRoute.distance > 50 && realRoute.distance < 350, `expected realistic Wuyi walk distance, got ${realRoute.distance}`);

  // Fault sample on real graph: unreachable upper-level target (+15m vertical offset)
  const wrongLayer = findRoute(graph, wuyiPickup, { x: wuyiHandoff.x, y: wuyiHandoff.y + 15, z: wuyiHandoff.z }, {
    maxStartDistance: 12,
    maxTargetVertical: 0.9,
    interactionRadius: 4,
  });
  assert.equal(wrongLayer.reachable, false);
  assert.equal(wrongLayer.reason, 'unreachable-target-layer');

  // Verify world.mjs exposes extended read-only stats fields and adds zero PointLight
  const worldSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/world.mjs'), 'utf8');
  assert.match(worldSrc, /extendedGetRenderStats/);
  assert.match(worldSrc, /frameIndex:\s*renderFrameCount/);
  assert.match(worldSrc, /activeQuality/);
  assert.equal(/new\s+THREE\.PointLight\b/.test(worldSrc), false, 'src/world.mjs must never instantiate THREE.PointLight');
});
