import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildGraph, findRoute, findRouteAsync } from '../src/routes.mjs';
import { buildWalkNetwork, findWalkRoute, traceLoadedWalk } from '../src/walk-connections.mjs';

const p = (x, z = 0, y = 0) => ({ x, y, z });
const clearTrace = () => ({ allowed: true });

test('secondary qualified start projection on a connected component rescues an isolated nearest edge', async () => {
  // Edge 0 is an isolated 2-node stub 1m from start; edge 1 is the real connected road 4m from start.
  const graph = buildGraph({
    nodes: [
      [1, 0, 0, 1], [2, 10, 0, 1],
      [3, 0, 0, 4], [4, 100, 0, 4],
    ],
    edges: [
      [1, 2, 10],
      [3, 4, 100],
    ],
    snapRadius: 20,
  });

  const start = p(2, 0, 0);
  const target = p(90, 4, 0);
  const syncRoute = findRoute(graph, start, target, { maxStartDistance: 10 });
  const asyncRoute = await findRouteAsync(graph, start, target, { maxStartDistance: 10 });
  assert.deepEqual(asyncRoute, syncRoute);
  assert.equal(syncRoute.reachable, true);
  assert.equal(syncRoute.startSnapDistance, 4);
  assert.equal(syncRoute.distance, 88);
  assert.deepEqual(syncRoute.points[0], { x: 2, y: 0, z: 4 });
  assert.deepEqual(syncRoute.points.at(-1), { x: 90, y: 0, z: 4 });
});

test('buildWalkNetwork connects a local walk component to the dominant road component despite nearer isolated stubs', async () => {
  // Two isolated 2-node road stubs at z=1 and z=2; main connected road component (5 nodes) at z=5 leading to target at x=100.
  const roads = buildGraph({
    nodes: [
      [1, 0, 0, 1], [2, 10, 0, 1],
      [3, 0, 0, 2], [4, 10, 0, 2],
      [10, 0, 0, 5], [11, 25, 0, 5], [12, 50, 0, 5], [13, 75, 0, 5], [14, 100, 0, 5],
    ],
    edges: [
      [1, 2, 10],
      [3, 4, 10],
      [10, 11, 25], [11, 12, 25], [12, 13, 25], [13, 14, 25],
    ],
    snapRadius: 30,
  });
  const localRecord = {
    id: 'pavilion-plaza',
    spaceId: 'fixture:pavilion',
    kind: 'public-path',
    width: 2.4,
    source: 'fixture',
    points: [
      { x: 5, y: 0, z: -2, level: 'G', roadAccess: true },
      { x: 5, y: 0, z: 0, level: 'G', roadAccess: true },
    ],
  };
  const { graph } = await buildWalkNetwork(roads, [localRecord], {
    standingAt: pt => ({ y: pt.y }),
    roadHeight: pt => pt.y,
    trace: (a, b) => ({ allowed: true, last: b }),
    joinRadius: 0,
    roadRadius: 30,
  });

  const route = await findWalkRoute(graph, p(5, -2, 0), p(95, 5, 0), {
    maxStartDistance: 2,
    targetRadius: 2,
    trace: clearTrace,
  });
  assert.equal(route.reachable, true);
  assert.ok(route.points.at(-1).x > 90);
});

test('targetEndTrace prefers a reachable open public entrance over a closer walled-off edge', () => {
  // Target is at (50, 0, 2). Edge 0 at z=0 is 2m away (behind wall); edge 1 at z=6 is 4m away (open entrance).
  const graph = buildGraph({
    nodes: [
      [1, 0, 0, 0], [2, 100, 0, 0],
      [3, 0, 0, 6], [4, 100, 0, 6],
    ],
    edges: [
      [1, 2, 100],
      [1, 3, 6],
      [3, 4, 100],
    ],
    snapRadius: 20,
  });

  const route = findRoute(graph, p(0, 0, 0), p(50, 2, 0), {
    maxTargetSnapDistance: 10,
    targetEndTrace: (endPoint) => endPoint.z < 1
      ? { allowed: false, reason: 'building-collision', last: { x: 50, y: 0, z: 0.5 } }
      : { allowed: true },
  });
  assert.equal(route.reachable, true);
  assert.equal(route.targetRoadPosition.z, 6);
  assert.equal(route.targetSnapDistance, 4);
});

test('failure stages cleanly distinguish no-node, layer mismatch, closed entrance, disconnected river, and physical rejection', async () => {
  const graph = buildGraph({
    nodes: [
      [1, 0, 0, 0], [2, 40, 0, 0],
      [3, 100, 0, 0], [4, 140, 0, 0],
      [5, 0, 8, 0], [6, 40, 8, 0],
    ],
    edges: [
      [1, 2, 40],
      [3, 4, 40],
      [5, 6, 40],
    ],
    snapRadius: 10,
  });

  // 1) No nearby road node at target
  const noNode = findRoute(graph, p(5, 0, 0), p(500, 500, 0));
  assert.equal(noNode.reachable, false);
  assert.equal(noNode.reason, 'no-nearby-road-node');

  // 2) Start layer mismatch (stacked floors at same XZ)
  const startLayer = findRoute(graph, p(10, 0, 4), p(35, 0, 0));
  assert.equal(startLayer.reachable, false);
  assert.equal(startLayer.reason, 'unreachable-start-layer');

  // 3) Target layer mismatch (explicit elevated target with only ground edges nearby)
  const targetLayer = findRoute(graph, p(10, 0, 0), p(120, 0, 8), { maxTargetVertical: 1.25 });
  assert.equal(targetLayer.reachable, false);
  assert.equal(targetLayer.reason, 'unreachable-target-layer');

  // 4) Closed entrance (same-layer edges exist, rejected by targetAccept)
  const closedEntrance = findRoute(graph, p(10, 0, 0), p(35, 0, 0), { targetAccept: () => false });
  assert.equal(closedEntrance.reachable, false);
  assert.equal(closedEntrance.reason, 'target-access-rejected');

  // 5) Across river (disconnected components) reports truthful riverbank lastReachablePoint
  const acrossRiver = findRoute(graph, p(5, 0, 0), p(110, 0, 0));
  assert.equal(acrossRiver.reachable, false);
  assert.equal(acrossRiver.reason, 'disconnected-road-network');
  assert.deepEqual(acrossRiver.lastReachablePoint, { x: 40, y: 0, z: 0 });
  assert.equal(acrossRiver.lastReachableDistance, 70);

  // 6) Physical validation failure distinguishes from graph disconnection and keeps rejectReason + truthful lastReachablePoint
  const blocked = await findWalkRoute(graph, p(5, 0, 0), p(35, 0, 0), {
    trace: () => ({ allowed: false, reason: 'water-hazard', last: { x: 18, y: 0, z: 0 } }),
  });
  assert.equal(blocked.reachable, false);
  assert.equal(blocked.reason, 'physical-validation-failed');
  assert.equal(blocked.rejectReason, 'water-hazard');
  assert.deepEqual(blocked.lastReachablePoint, { x: 18, y: 0, z: 0 });
  assert.equal(blocked.lastReachableDistance, 17);
});

test('one-way reverse never travels against flow and never fabricates backward lastReachablePoint', () => {
  const graph = buildGraph({
    nodes: [[1, 0, 0, 0], [2, 100, 0, 0]],
    edges: [[1, 2, 100, true]],
    snapRadius: 5,
  });
  const reverse = findRoute(graph, p(80, 0, 0), p(20, 0, 0));
  assert.equal(reverse.reachable, false);
  assert.equal(reverse.reason, 'disconnected-road-network');
  // Cannot move backward along one-way edge: closest reachable point is at start (x=80), not x=20
  assert.equal(reverse.lastReachablePoint.x, 80);
  assert.equal(reverse.lastReachableDistance, 60);
});

test('trace cache invalidates across rebuilt graphs and never caches deferred unloaded segments', async () => {
  const graphA = buildGraph({ nodes: [[1, 0, 0, 0], [2, 20, 0, 0]], edges: [[1, 2, 20]], snapRadius: 5 });
  const graphB = buildGraph({ nodes: [[1, 0, 0, 0], [2, 20, 0, 0]], edges: [[1, 2, 20]], snapRadius: 5 });
  const sharedCache = new Map();

  // 1) Cache populated on graphA must not poison graphB
  const rA = await findWalkRoute(graphA, p(2, 0, 0), p(18, 0, 0), {
    cache: sharedCache,
    trace: () => ({ allowed: true }),
  });
  assert.equal(rA.reachable, true);
  assert.equal(rA.physicalValidation.computed, 1);

  const rB = await findWalkRoute(graphB, p(2, 0, 0), p(18, 0, 0), {
    cache: sharedCache,
    trace: () => ({ allowed: false, reason: 'building-collision', last: p(10, 0, 0) }),
  });
  assert.equal(rB.reachable, false);
  assert.equal(rB.rejectReason, 'building-collision');
  assert.ok(rB.physicalValidation.computed > 0);
  assert.equal(rB.physicalValidation.reused, 0);

  // 2) Deferred unloaded segment must not be cached once chunks load on the same graph
  let chunkLoaded = false;
  const deferCache = new Map();
  const trace = (a, b) => traceLoadedWalk(a, b, {
    chunkSize: 10,
    isLoaded: pt => chunkLoaded || pt.x < 10,
    heightAt: () => 0,
    trace: (u, v) => ({ allowed: !(v.x > 12), reason: 'road-barrier', last: p(12, 0, 0) }),
  });
  const pending = await findWalkRoute(graphA, p(2, 0, 0), p(18, 0, 0), { cache: deferCache, trace });
  assert.equal(pending.reachable, true);
  assert.equal(pending.physicalValidation.deferred.length, 1);

  chunkLoaded = true;
  const afterLoad = await findWalkRoute(graphA, p(2, 0, 0), p(18, 0, 0), { cache: deferCache, trace });
  assert.equal(afterLoad.reachable, false);
  assert.equal(afterLoad.rejectReason, 'road-barrier');
  assert.equal(afterLoad.physicalValidation.reused, 0);
});

test('mid-journey unload/cancellation aborts cooperatively and yields within budget', async () => {
  const nodes = [];
  const edges = [];
  for (let i = 0; i < 60; i++) {
    nodes.push([i, i * 2, 0, 0]);
    if (i > 0) edges.push([i - 1, i, 2]);
  }
  const graph = buildGraph({ nodes, edges, snapRadius: 5 });

  // Cancellation mid-search
  let checks = 0;
  await assert.rejects(
    findWalkRoute(graph, p(0, 0, 0), p(118, 0, 0), {
      budgetMs: 0.001,
      isCurrent: () => ++checks < 3,
      trace: clearTrace,
    }),
    /navigation-environment-changed/
  );

  // Cooperative yielding preserves sync/async equivalence
  const asyncRes = await findWalkRoute(graph, p(0, 0, 0), p(118, 0, 0), {
    budgetMs: 0.001,
    trace: clearTrace,
  });
  const syncRes = findRoute(graph, p(0, 0, 0), p(118, 0, 0));
  assert.equal(asyncRes.reachable, true);
  assert.ok(asyncRes.physicalValidation.yieldCount > 0);
  assert.equal(asyncRes.distance, syncRes.distance);
  assert.deepEqual(asyncRes.points, syncRes.points);
});

test('real Changsha graph connects Wuyi work point, Dufu east/corridor, Pozi Street, and riverside fish market', () => {
  const graph = buildGraph(JSON.parse(readFileSync(new URL('../data/graph.json', import.meta.url))));
  const manifest = JSON.parse(readFileSync(new URL('../data/world-manifest.json', import.meta.url)));
  const wuyiStart = graph.nodes.get(manifest.start.source.roadNodeId);
  const wuyiPickup = { x: -2853.4260349200063, y: 62.420942698546256, z: 97.48472684064662 };
  const dufuEast = graph.nodes.get(12097223136);
  // Point between Dufu isolated 8-node footway cluster (comp 1681, ~33.1m) and main road (comp 1, ~35.3m)
  const dufuNearIsolated = { x: -3596, y: 34.4, z: 1283 };
  const poziNoY = { x: -3094.543, z: 723.84 };
  const poziWrongY = { x: -3094.543, y: 0, z: 723.84 };
  const fishMarket = { x: -3632.25, z: 1330 };

  // 1) Wuyi start -> Wuyi work pickup
  const rWuyi = findRoute(graph, wuyiStart, wuyiPickup, { maxStartDistance: 24 });
  assert.equal(rWuyi.reachable, true);
  assert.ok(rWuyi.distance > 0 && rWuyi.distance < 100);

  // 2) Dufu east -> Pozi Street (2D map target)
  const rDufuPozi = findRoute(graph, dufuEast, poziNoY, { maxStartDistance: 24 });
  assert.equal(rDufuPozi.reachable, true);
  assert.ok(rDufuPozi.distance > 500 && rDufuPozi.distance < 1500);

  // 3) Dufu east -> Pozi Street with explicit wrong y=0 reports unreachable-target-layer (not no-nearby-road-node)
  const rDufuPoziY0 = findRoute(graph, dufuEast, poziWrongY, { maxStartDistance: 24, maxTargetVertical: 1.25 });
  assert.equal(rDufuPoziY0.reachable, false);
  assert.equal(rDufuPoziY0.reason, 'unreachable-target-layer');

  // 4) Dufu near isolated footway cluster -> Pozi Street & Fish Market via secondary connected start projection
  const rNearIsoPozi = findRoute(graph, dufuNearIsolated, poziNoY, { maxStartDistance: 24, maxStartVertical: 1.5 });
  assert.equal(rNearIsoPozi.reachable, true);
  const rNearIsoFish = findRoute(graph, dufuNearIsolated, fishMarket, { maxStartDistance: 24, maxStartVertical: 1.5 });
  assert.equal(rNearIsoFish.reachable, true);
});
