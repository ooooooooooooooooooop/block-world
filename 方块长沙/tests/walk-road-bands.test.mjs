import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildGraph, findRoute } from '../src/routes.mjs';
import { prepareRoadSection } from '../src/road-sections.mjs';
import { buildWalkNetwork, findWalkRoute } from '../src/walk-connections.mjs';
import {
  collectRoadBands,
  collectRoadBandsAsync,
  extractNativeNodeSpans,
  measureRouteCarriagewayMetrics,
  segmentOverlapsCarriagewayLongitudinally,
} from '../src/walk-road-bands.mjs';
import { scoreWalkRouteEdge } from '../src/world.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(__dirname, '../data');

function pointInPolygon(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const zi = poly[i][1];
    const xj = poly[j][0];
    const zj = poly[j][1];
    if (((zi > z) !== (zj > z)) && (x < ((xj - xi) * (z - zi)) / (zj - zi) + xi)) {
      inside = !inside;
    }
  }
  return inside;
}

function loadProductionFixture() {
  const chunk = JSON.parse(fs.readFileSync(path.join(dataDir, 'chunks/-3_0.json'), 'utf8'));
  const rawGraph = JSON.parse(fs.readFileSync(path.join(dataDir, 'graph.json'), 'utf8'));

  const targetIds = new Set(['391300066', '308723459']);
  const entry = { originX: chunk.ix * 512, originZ: chunk.iz * 512, terrain: { size: 512 } };
  const loadedRoads = chunk.roads
    .filter((r) => targetIds.has(String(r.id)))
    .map((r) => {
      const points = r.points.map(([x, y, z]) => ({ x, y, z }));
      return prepareRoadSection({ ...r, points, groundConforming: r.elevationMode === 'ground' }, entry);
    });

  const nodeIdSet = new Set();
  for (const r of loadedRoads) {
    for (const id of r.nativeNodeIds ?? []) {
      if (id != null) nodeIdSet.add(id);
    }
  }
  const nodes = rawGraph.nodes.filter((n) => nodeIdSet.has(n[0]));
  const edges = rawGraph.edges.filter((e) => nodeIdSet.has(e[0]) && nodeIdSet.has(e[1]));
  const roadGraph = buildGraph({ nodes, edges, snapRadius: rawGraph.snapRadius ?? 150 });

  const buildings = (chunk.buildings ?? [])
    .map((b) => b.footprint ?? b.polygon)
    .filter((poly) => Array.isArray(poly) && poly.length >= 3);
  const waters = (chunk.water ?? [])
    .map((w) => ({ polygon: w.polygon ?? w.footprint, holes: w.holes ?? [] }))
    .filter((w) => Array.isArray(w.polygon) && w.polygon.length >= 3);

  const roadsideQuery = {
    surfaceAt: (p) => p.y,
    isWater: (p) => waters.some((w) => pointInPolygon(p.x, p.z, w.polygon) && !w.holes.some((h) => pointInPolygon(p.x, p.z, h))),
    isBlocked: (p) => buildings.some((poly) => pointInPolygon(p.x, p.z, poly)),
  };

  return { loadedRoads, roadGraph, roadsideQuery };
}

test('Production counterexamples (Huangxing Rd 391300066 + Wuyi Ave 308723459): 0% longitudinal carriageway & 0% near-axis overlap', async () => {
  const { loadedRoads, roadGraph, roadsideQuery } = loadProductionFixture();
  assert.equal(loadedRoads.length, 2, 'expected both production roads 391300066 and 308723459');

  const wuyi = loadedRoads.find((r) => String(r.id) === '308723459');
  const huangxing = loadedRoads.find((r) => String(r.id) === '391300066');

  // Verify consecutive non-null span extraction retains intermediate null points on Wuyi Ave
  const wuyiSpans = extractNativeNodeSpans(wuyi, (id) => roadGraph.nodes.has(id));
  const wuyiCounterSpan = wuyiSpans.find(
    (s) => (s.fromId === 13771849611 && s.toId === 13892440191) || (s.fromId === 13892440191 && s.toId === 13771849611),
  );
  assert.ok(wuyiCounterSpan, 'expected span 13771849611 -> 13892440191 on Wuyi Ave');
  assert.equal(wuyiCounterSpan.pointIndices.length, 4, 'must retain both intermediate null points (4 vertices total)');

  // Build walking network with real production chunk roads & geometry queries
  const { graph, evidence } = await buildWalkNetwork(roadGraph, [], {
    loadedRoads,
    roadsideQuery,
    standingAt: (p) => ({ y: p.y }),
    roadHeight: (p) => p.y,
    trace: (_a, b) => ({ allowed: true, last: b }),
  });

  assert.equal(graph.hasWalkingBands, true);
  assert.ok(evidence.roadBands.explicitSidewalkSpans > 0, 'Wuyi Ave must produce explicit sidewalk spans');
  assert.ok(evidence.roadBands.derivedRoadsideSpans > 0, 'Huangxing Rd (sidewalk=unknown) must produce verified derived-roadside spans');

  // Verify derived-roadside edges are honestly labelled and never pretend to be surveyed sidewalks
  const derivedEdges = graph.edges.filter((e) => e.kind === 'derived-roadside');
  assert.ok(derivedEdges.length > 0);
  for (const e of derivedEdges) {
    assert.equal(e.derived, true);
    assert.equal(e.basis, 'scene-derived-roadside-safety-band');
    assert.equal(e.onCarriageway, false);
  }

  // Verify carriageway centreline edges are independently marked regardless of sidewalk presence,
  // and that derived-roadside NEVER falsely sets hasSidewalk = true (honest engineering contract).
  const carriagewayEdges = graph.edges.filter((e) => e.network === 'road' && e.role === 'carriageway');
  assert.ok(carriagewayEdges.length >= 4);
  const explicitCwEdges = carriagewayEdges.filter((e) => e.hasSidewalk === true);
  const derivedOnlyCwEdges = carriagewayEdges.filter((e) => e.hasDerivedRoadside === true && e.hasSidewalk !== true);
  assert.ok(explicitCwEdges.length > 0, 'Wuyi Ave carriageway edges must set hasSidewalk = true');
  assert.ok(derivedOnlyCwEdges.length > 0, 'Huangxing Rd carriageway edges must set hasDerivedRoadside = true without falsely setting hasSidewalk = true');
  for (const e of carriagewayEdges) {
    assert.equal(e.onCarriageway, true);
    assert.equal(e.carriageway, true);
    assert.ok(scoreWalkRouteEdge(e, e.distance) > e.distance * 2.0, 'scoreWalkRouteEdge must penalize carriageway edges');
  }

  // Route spanning all 3 production counterexample segments (72.77m) + normal sidewalk control (11.53m):
  // Start on Wuyi Ave north/right sidewalk near node 13771849611 -> Target on Huangxing Rd roadside near node 13771849610
  const nStart = roadGraph.nodes.get(13771849611);
  const nTarget = roadGraph.nodes.get(13771849610);
  const startPt = { x: nStart.x, y: nStart.y, z: nStart.z - 7.3 };
  const targetPt = { x: nTarget.x + 5.6, y: nTarget.y, z: nTarget.z };

  const route = await findWalkRoute(graph, startPt, targetPt, {
    trace: () => ({ allowed: true, reason: null }),
    edgeCost: (edge, dist) => scoreWalkRouteEdge(edge, dist),
  });

  assert.equal(route.reachable, true, 'walking route across Wuyi Ave + Huangxing Rd must be reachable');
  assert.equal(route.segments.some((s) => s.onCarriageway), false, 'no segment may walk longitudinally on carriageway');
  assert.ok(route.segments.some((s) => s.kind === 'sidewalk'), 'must use explicit sidewalk on Wuyi Ave');
  assert.ok(route.segments.some((s) => s.kind === 'derived-roadside'), 'must use derived-roadside on Huangxing Rd');
  assert.ok(route.segments.some((s) => s.kind === 'sidewalk-continuation'), 'must use same-side continuation at junction 13892440190 instead of zig-zagging to centreline');

  const metrics = measureRouteCarriagewayMetrics(route.points, loadedRoads, { axisThreshold: 0.5 });
  assert.ok(metrics.totalLength > 70, `expected route >70m, got ${metrics.totalLength.toFixed(2)}m`);
  assert.equal(metrics.longitudinalCarriagewayRatio, 0, `expected 0% longitudinal carriageway occupancy, got ${(metrics.longitudinalCarriagewayRatio * 100).toFixed(2)}%`);
  assert.equal(metrics.nearAxisRatio, 0, `expected 0% near-axis (<=0.5m) occupancy, got ${(metrics.nearAxisRatio * 100).toFixed(2)}%`);

  // Normal sidewalk control segment: 13892440191 -> 13892440190 must still stay on explicit sidewalk
  const nCtrlA = roadGraph.nodes.get(13892440191);
  const nCtrlB = roadGraph.nodes.get(13892440190);
  const ctrlRoute = await findWalkRoute(
    graph,
    { x: nCtrlA.x, y: nCtrlA.y, z: nCtrlA.z - 7.3 },
    { x: nCtrlB.x, y: nCtrlB.y, z: nCtrlB.z - 7.3 },
    {
      trace: () => ({ allowed: true, reason: null }),
      edgeCost: (edge, dist) => scoreWalkRouteEdge(edge, dist),
    },
  );
  assert.equal(ctrlRoute.reachable, true);
  assert.equal(ctrlRoute.segments.some((s) => s.onCarriageway), false);
  assert.ok(ctrlRoute.segments.every((s) => s.kind === 'sidewalk' && s.derived === false));

  // Vehicle / bike planning on native roadGraph must remain completely unchanged
  const driveRoute = findRoute(roadGraph, nStart, nTarget);
  assert.equal(driveRoute.reachable, true);
  const expectedDist = 36.430184780240495 + 11.532144728807792 + 10.287057360717576 + 26.052674903784823;
  assert.ok(Math.abs(driveRoute.distance - expectedDist) < 0.05, `vehicle/bike route distance changed: ${driveRoute.distance} vs ${expectedDist}`);
});

test('Derived roadside selects only safe side when one side is blocked by building or water, and detours/falls back honestly when both sides are blocked', async () => {
  const entry = { originX: 0, originZ: 0, terrain: { size: 512 } };
  // Straight eastbound road along z=0, width=9m (halfW=4.5), sidewalk=unknown
  // Right side is +Z (z > 4.5), left side is -Z (z < -4.5)
  const road = prepareRoadSection({
    id: 'unknown-motor-1',
    kind: 'secondary',
    width: 9,
    walkable: true,
    sourceTags: { highway: 'secondary', lanes: '2', surface: 'asphalt' },
    points: [
      { x: 0, y: 0, z: 0 },
      { x: 20, y: 0, z: 0 },
      { x: 40, y: 0, z: 0 },
    ],
    nativeNodeIds: [101, null, 102],
  }, entry);

  const roadGraph = buildGraph({
    nodes: [
      [101, 0, 0, 0],
      [102, 40, 0, 0],
    ],
    edges: [
      [101, 102, 40, false],
    ],
  });

  // Case 1: Right side (+Z) has a building, left side (-Z) is clear -> only left derived-roadside accepted
  const buildingOnRight = await buildWalkNetwork(roadGraph, [], {
    loadedRoads: [road],
    roadsideQuery: {
      surfaceAt: (p) => p.y,
      isBlocked: (p) => p.z > 4.5,
      isWater: () => false,
    },
    standingAt: (p) => ({ y: p.y }),
    roadHeight: (p) => p.y,
    trace: (_a, b) => ({ allowed: true, last: b }),
  });
  const rightBlockedBands = buildingOnRight.graph.edges.filter((e) => e.kind === 'derived-roadside');
  assert.ok(rightBlockedBands.length > 0, 'safe left side must be built');
  assert.ok(rightBlockedBands.every((e) => e.side === 'left' && e.from.z < -4.5 && e.to.z < -4.5), 'building-blocked right side must never be selected');

  // Case 2: Left side (-Z) is water, right side (+Z) is clear -> only right derived-roadside accepted
  const waterOnLeft = await buildWalkNetwork(roadGraph, [], {
    loadedRoads: [road],
    roadsideQuery: {
      surfaceAt: (p) => p.y,
      isBlocked: () => false,
      isWater: (p) => p.z < -4.5,
    },
    standingAt: (p) => ({ y: p.y }),
    roadHeight: (p) => p.y,
    trace: (_a, b) => ({ allowed: true, last: b }),
  });
  const leftWaterBands = waterOnLeft.graph.edges.filter((e) => e.kind === 'derived-roadside');
  assert.ok(leftWaterBands.length > 0, 'safe right side must be built');
  assert.ok(leftWaterBands.every((e) => e.side === 'right' && e.from.z > 4.5 && e.to.z > 4.5), 'water-blocked left side must never be selected');

  // Case 3: Both sides blocked (building + water), but a safe parallel footway detour exists
  const detourGraph = buildGraph({
    nodes: [
      [101, 0, 0, 0],
      [102, 40, 0, 0],
      [201, 0, 0, -14],
      [202, 40, 0, -14],
    ],
    edges: [
      [101, 102, 40, false],
      [101, 201, 14, false],
      [201, 202, 40, false],
      [202, 102, 14, false],
    ],
  });
  const footway = prepareRoadSection({
    id: 'safe-footway',
    kind: 'footway',
    width: 3,
    walkable: true,
    sourceTags: { highway: 'footway' },
    points: [
      { x: 0, y: 0, z: -14 },
      { x: 40, y: 0, z: -14 },
    ],
    nativeNodeIds: [201, 202],
  }, entry);

  const bothBlocked = await buildWalkNetwork(detourGraph, [], {
    loadedRoads: [road, footway],
    roadsideQuery: {
      surfaceAt: (p) => p.y,
      isBlocked: (p) => p.z > 4.5,
      isWater: (p) => p.z < -4.5 && p.z > -10,
    },
    standingAt: (p) => ({ y: p.y }),
    roadHeight: (p) => p.y,
    trace: (_a, b) => ({ allowed: true, last: b }),
  });

  assert.equal(bothBlocked.graph.edges.filter((e) => e.kind === 'derived-roadside').length, 0, 'must not fabricate roadside bands when both sides are blocked');
  // Carriageway edge still marked onCarriageway: true even without any sidewalk
  const cwEdge = bothBlocked.graph.edges.find((e) => e.network === 'road' && e.fromId === 101 && e.toId === 102);
  assert.equal(cwEdge.role, 'carriageway');
  assert.equal(cwEdge.onCarriageway, true);
  assert.ok(!cwEdge.hasSidewalk);

  // With scoreWalkRouteEdge, pedestrian detours via safe footway (40+14+14=68 < 40*2.15=86)
  const safeDetour = await findWalkRoute(
    bothBlocked.graph,
    { x: 0, y: 0, z: 0 },
    { x: 40, y: 0, z: 0 },
    {
      trace: () => ({ allowed: true, reason: null }),
      edgeCost: (edge, dist) => scoreWalkRouteEdge(edge, dist),
    },
  );
  assert.equal(safeDetour.reachable, true);
  assert.equal(safeDetour.segments.some((s) => s.onCarriageway), false, 'must detour via safe footway instead of walking on un-sidewalked carriageway');
});

test('Curved road with intermediate null nativeNodeIds preserves polyline curve rather than collapsing to chord', () => {
  const entry = { originX: 0, originZ: 0, terrain: { size: 512 } };
  const curved = prepareRoadSection({
    id: 'curved-road',
    kind: 'secondary',
    width: 10,
    walkable: true,
    sourceTags: { highway: 'secondary', sidewalk: 'both' },
    points: [
      { x: 0, y: 0, z: 0 },
      { x: 10, y: 0, z: 6 },
      { x: 20, y: 0, z: 8 },
      { x: 30, y: 0, z: 6 },
      { x: 40, y: 0, z: 0 },
    ],
    nativeNodeIds: [501, null, null, null, 502],
  }, entry);

  const liveRoadNodes = new Map([
    [501, { id: 501, x: 0, y: 0, z: 0 }],
    [502, { id: 502, x: 40, y: 0, z: 0 }],
  ]);

  const { bandsByPair } = collectRoadBands([curved], {
    liveRoadNodes,
    roadHeight: (p) => p.y,
  });
  const spans = bandsByPair.get('501/502') ?? [];
  assert.equal(spans.length, 2, 'both left and right explicit sidewalks should be generated');
  for (const span of spans) {
    assert.equal(span.points.length, 5, 'curved span must preserve all 5 polyline vertices');
    // Middle vertex must reflect curve bulge (not lie on straight chord between endpoints)
    const mid = span.points[2];
    const chordZ = (span.points[0].z + span.points[4].z) / 2;
    assert.ok(Math.abs(mid.z - chordZ) > 5, `expected curved midpoint offset >5m from chord, got ${Math.abs(mid.z - chordZ).toFixed(2)}m`);
  }
});

test('segmentOverlapsCarriagewayLongitudinally rejects longitudinal carriageway shortcuts and permits short perpendicular crossings', () => {
  const entry = { originX: 0, originZ: 0, terrain: { size: 512 } };
  const road = prepareRoadSection({
    id: 'shortcut-check-road',
    kind: 'secondary',
    width: 10,
    walkable: true,
    sourceTags: { highway: 'secondary' },
    points: [
      { x: 0, y: 0, z: 0 },
      { x: 50, y: 0, z: 0 },
    ],
    nativeNodeIds: [1, 2],
  }, entry);

  // Longitudinal 20m shortcut along carriageway centreline -> rejected
  assert.equal(
    segmentOverlapsCarriagewayLongitudinally({ x: 5, y: 0, z: 0.5 }, { x: 25, y: 0, z: 0.5 }, [road]),
    true,
  );
  // Perpendicular crossing across carriageway -> allowed
  assert.equal(
    segmentOverlapsCarriagewayLongitudinally({ x: 20, y: 0, z: -6 }, { x: 20, y: 0, z: 6 }, [road]),
    false,
  );
  // Parallel walk outside carriageway on sidewalk -> allowed
  assert.equal(
    segmentOverlapsCarriagewayLongitudinally({ x: 5, y: 0, z: 6.5 }, { x: 25, y: 0, z: 6.5 }, [road]),
    false,
  );
  // Disjoint far-away segment -> fast AABB rejection returns false
  assert.equal(
    segmentOverlapsCarriagewayLongitudinally({ x: 500, y: 0, z: 500 }, { x: 520, y: 0, z: 500 }, [road]),
    false,
  );
});

test('collectRoadBandsAsync invokes cooperative checkpoint hook on multi-span road sets', async () => {
  const entry = { originX: 0, originZ: 0, terrain: { size: 512 } };
  const liveRoadNodes = new Map();
  const points = [];
  const nativeNodeIds = [];
  for (let i = 0; i <= 20; i++) {
    const id = 9000 + i;
    points.push({ x: i * 10, y: 0, z: 0 });
    nativeNodeIds.push(id);
    liveRoadNodes.set(id, { id, x: i * 10, y: 0, z: 0 });
  }
  const road = prepareRoadSection({
    id: 'multi-span-road',
    kind: 'secondary',
    width: 10,
    walkable: true,
    sourceTags: { highway: 'secondary', sidewalk: 'both' },
    points,
    nativeNodeIds,
  }, entry);

  let checkpoints = 0;
  const result = await collectRoadBandsAsync([road], {
    liveRoadNodes,
    roadHeight: (p) => p.y,
    checkpoint: async () => { checkpoints++; },
  });
  assert.ok(checkpoints >= 1, `expected checkpoint hook to be called, got ${checkpoints}`);
  assert.equal(result.stats.explicitSidewalkSpans, 40);
});
