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

function makeStraightMotorRoad(id, x0, x1, z, nodeIds, width = 10, tags = { highway: 'secondary', sidewalk: 'both' }) {
  const points = [];
  const nativeNodeIds = [];
  const spanCount = nodeIds.length - 1;
  for (let i = 0; i < spanCount; i++) {
    const xa = x0 + ((x1 - x0) * i) / spanCount;
    const xb = x0 + ((x1 - x0) * (i + 1)) / spanCount;
    if (i === 0) { points.push({ x: xa, y: 0, z }); nativeNodeIds.push(nodeIds[0]); }
    for (const f of [0.25, 0.5, 0.75]) {
      points.push({ x: xa + (xb - xa) * f, y: 0, z });
      nativeNodeIds.push(null);
    }
    points.push({ x: xb, y: 0, z });
    nativeNodeIds.push(nodeIds[i + 1]);
  }
  return prepareRoadSection({ id, kind: tags.highway, width, walkable: true, sourceTags: tags, points, nativeNodeIds }, { originX: 0, originZ: 0, terrain: { size: 512 } });
}

function buildThreeSpanBandFixture(roadTags = { highway: 'secondary', sidewalk: 'right' }, customizeRoad = null) {
  const road = makeStraightMotorRoad('band-local-relax', 0, 90, 0, [101, 102, 103, 104], 10, roadTags);
  if (customizeRoad) customizeRoad(road);
  const roadGraph = buildGraph({
    nodes: [[101, 0, 0, 0], [102, 30, 0, 0], [103, 60, 0, 0], [104, 90, 0, 0]],
    edges: [[101, 102, 30, false], [102, 103, 30, false], [103, 104, 30, false]],
  });
  return { road, roadGraph };
}

const isRouteCarriagewaySegment = (s) => s.role === 'carriageway' || (s.network === 'road' && !s.crossing);

async function buildThreeSpanGraph(road, roadGraph) {
  const { graph } = await buildWalkNetwork(roadGraph, [], {
    loadedRoads: [road],
    roadsideQuery: { surfaceAt: (p) => p.y, isWater: () => false, isBlocked: () => false, occupancyAt: () => null, segmentClear: () => true },
    standingAt: (p) => ({ y: p.y }),
    roadHeight: (p) => p.y,
    trace: (_a, b) => ({ allowed: true, last: b }),
  });
  return graph;
}

function assertLocalRelaxationOnly(route, graph, blockedSourceEdge) {
  assert.equal(route.reachable, true, 'route must remain reachable via sourceEdge-local carriageway relaxation');
  const rejectedBands = route.physicalValidation.rejected.filter((s) => s.network === 'local' && s.kind !== 'band-crossing');
  assert.ok(rejectedBands.length >= 1, 'physical trace must actually reject obstructed band segments');
  const carriagewaySegments = (route.segments ?? []).filter(isRouteCarriagewaySegment);
  assert.ok(carriagewaySegments.length > 0, `carriagewaySegments must be non-empty (non-vacuous relaxation proof), got ${carriagewaySegments.length}`);
  for (const seg of carriagewaySegments) {
    const graphSourceEdge = graph.edges[seg.edgeId]?.sourceEdge;
    assert.equal(seg.sourceEdge, blockedSourceEdge, 'relaxed carriageway segment must belong to the obstructed sourceEdge');
    assert.equal(graphSourceEdge, blockedSourceEdge, 'graph edge sourceEdge must match the obstructed sourceEdge');
    assert.equal(seg.onCarriageway, true);
    const mx = (seg.from.x + seg.to.x) / 2;
    assert.ok(mx < 30, `carriageway relaxation must not leak past the obstructed 30m span (got midpoint x=${mx.toFixed(2)})`);
  }
  // Adjacent unblocked native spans (x >= 30) never ride the carriageway and keep using their bands.
  const adjacentSegments = route.segments.filter((s) => Math.min(s.from.x, s.to.x) >= 30 - 1e-6);
  assert.ok(adjacentSegments.length > 0, 'expected adjacent unblocked span segments');
  for (const seg of adjacentSegments) assert.equal(seg.onCarriageway, false, 'adjacent unblocked span must stay off carriageway');
  const adjacentBandSegments = adjacentSegments.filter((s) => s.kind === 'sidewalk' || s.kind === 'walkway');
  assert.ok(adjacentBandSegments.length > 0, 'adjacent unblocked spans must still be walked on their sidewalk/walkway band');
  for (const seg of adjacentBandSegments) assert.equal(seg.onCarriageway, false);
  return carriagewaySegments;
}

test('Scenario A (single-sided sidewalk): partial band block x in (6,24) on a 30m edge relaxes only that sourceEdge; adjacent spans stay on sidewalk', async () => {
  const { road, roadGraph } = buildThreeSpanBandFixture({ highway: 'secondary', sidewalk: 'right' });
  const graph = await buildThreeSpanGraph(road, roadGraph);

  const plusZBandEdges = graph.edges.filter((e) => e.kind === 'sidewalk' && e.from.z > 0 && e.to.z > 0);
  assert.ok(plusZBandEdges.length >= 3, 'expected single-sided (+z) explicit sidewalk chain');
  assert.equal(graph.edges.some((e) => e.kind === 'sidewalk' && e.from.z < 0), false, 'left side must have no sidewalk band');
  const zBand = plusZBandEdges[0].from.z;

  const firstSpanEdge = graph.edges.find((e) => e.kind === 'sidewalk' && e.sourceEdge != null && Math.max(e.from.x, e.to.x) <= 30 + 1e-6 && e.from.x !== e.to.x);
  assert.ok(firstSpanEdge, 'expected band edge on first native span');
  const blockedSourceEdge = firstSpanEdge.sourceEdge;
  assert.equal(firstSpanEdge.sourceEdge, graph.edges.find((e) => e.network === 'road' && e.sourceEdge === blockedSourceEdge).sourceEdge);

  const opts = {
    edgeCost: (edge, dist) => scoreWalkRouteEdge(edge, dist),
    startAccept: (c) => c.point.z > 0,
    targetAccept: (c) => c.point.z > 0,
    targetRadius: 3,
    maxStartDistance: 4,
  };
  const start = { x: 1, y: 0, z: zBand };
  const target = { x: 89, y: 0, z: zBand };
  const baseline = await findWalkRoute(graph, start, target, { ...opts, trace: () => ({ allowed: true, reason: null }) });
  assert.equal(baseline.reachable, true);
  assert.equal(baseline.segments.filter(isRouteCarriagewaySegment).length, 0);

  // Partial local interval x in (6,24) inside a 30m native span (<85% edge coverage).
  const partialBlockTrace = (a, b, segment) => {
    const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
    const onBlockedBand = segment.kind === 'sidewalk' && Math.abs(mz - zBand) < 0.5 && mx > 6 && mx < 24;
    return onBlockedBand ? { allowed: false, reason: 'sidewalk-obstacle', last: a } : { allowed: true, reason: null };
  };
  const route = await findWalkRoute(graph, start, target, { ...opts, trace: partialBlockTrace });
  assertLocalRelaxationOnly(route, graph, blockedSourceEdge);
});

test('Scenario A (dual simultaneous block): both sidewalks blocked in x in (6,24) relax only that sourceEdge', async () => {
  const { road, roadGraph } = buildThreeSpanBandFixture({ highway: 'secondary', sidewalk: 'both' });
  const graph = await buildThreeSpanGraph(road, roadGraph);
  const firstSpanEdge = graph.edges.find((e) => e.kind === 'sidewalk' && e.sourceEdge != null && Math.max(e.from.x, e.to.x) <= 30 + 1e-6 && e.from.x !== e.to.x);
  const blockedSourceEdge = firstSpanEdge.sourceEdge;
  const startBand = graph.edges.find((e) => e.kind === 'sidewalk' && e.sourceEdge === blockedSourceEdge && e.from.x >= 0);
  const startZ = startBand.from.z;

  const dualBlockTrace = (a, b, segment) => {
    const mx = (a.x + b.x) / 2;
    if (segment.kind === 'sidewalk' && mx > 6 && mx < 24) return { allowed: false, reason: 'dual-sidewalk-obstacle', last: a };
    return { allowed: true, reason: null };
  };
  const route = await findWalkRoute(graph, { x: 1, y: 0, z: startZ }, { x: 89, y: 0, z: startZ }, {
    trace: dualBlockTrace,
    edgeCost: (edge, dist) => scoreWalkRouteEdge(edge, dist),
    targetRadius: 4,
    maxStartDistance: 6,
  });
  assertLocalRelaxationOnly(route, graph, blockedSourceEdge);
  // Rejected both-side sidewalks must actually appear in trace evidence (non-vacuous dual blockage).
  const rejectedSides = new Set(route.physicalValidation.rejected.filter((s) => s.kind === 'sidewalk').map((s) => s.side));
  assert.equal(rejectedSides.size, 2, `both left and right sidewalks must be physically rejected, got sides=${[...rejectedSides]}`);
});

test('Scenario C: explicit walkway role band triggers local relaxation; carriageway-longitudinal-shortcut rejection never relaxes carriageway', async () => {
  const { road, roadGraph } = buildThreeSpanBandFixture({ highway: 'secondary', sidewalk: 'no' }, (r) => {
    const cwBand = r.crossSection.bands.find((b) => b.role === 'carriageway');
    r.crossSection = {
      ...r.crossSection,
      bands: [cwBand, { role: 'walkway', side: 'right', min: 5.1, max: 7.4, y: 0.15, basis: 'test-explicit-walkway' }],
      sidewalkStates: { left: 'no', right: 'no' },
    };
  });
  const graph = await buildThreeSpanGraph(road, roadGraph);
  const walkwayEdges = graph.edges.filter((e) => e.kind === 'walkway');
  assert.ok(walkwayEdges.length >= 3, 'expected explicit walkway band edges');
  const zBand = walkwayEdges[0].from.z;
  const blockedSourceEdge = walkwayEdges.find((e) => Math.max(e.from.x, e.to.x) <= 30 + 1e-6 && e.from.x !== e.to.x).sourceEdge;

  const opts = {
    edgeCost: (edge, dist) => scoreWalkRouteEdge(edge, dist),
    startAccept: (c) => c.point.z > 0,
    targetAccept: (c) => c.point.z > 0,
    targetRadius: 3,
    maxStartDistance: 4,
  };
  const start = { x: 1, y: 0, z: zBand };
  const target = { x: 89, y: 0, z: zBand };
  const blockedWalkway = (reason) => (a, b, segment) => {
    const mx = (a.x + b.x) / 2;
    return segment.kind === 'walkway' && mx > 6 && mx < 24
      ? { allowed: false, reason, last: a }
      : { allowed: true, reason: null };
  };

  const relaxed = await findWalkRoute(graph, start, target, { ...opts, trace: blockedWalkway('walkway-obstacle') });
  assertLocalRelaxationOnly(relaxed, graph, blockedSourceEdge);

  // Same spatial blockage reported as carriageway-longitudinal-shortcut must never release carriageway lanes.
  const shortcutRoute = await findWalkRoute(graph, start, target, { ...opts, trace: blockedWalkway('carriageway-longitudinal-shortcut') });
  const shortcutRejections = shortcutRoute.physicalValidation.rejected.filter((r) => r.rejectReason === 'carriageway-longitudinal-shortcut');
  assert.ok(shortcutRejections.length >= 1, 'shortcut-reason band rejections must be exercised');
  const shortcutCarriageways = (shortcutRoute.segments ?? []).filter(isRouteCarriagewaySegment);
  assert.equal(shortcutCarriageways.length, 0, 'carriageway-longitudinal-shortcut must never release motor vehicle lanes');
});

test('Scenario B: real -3_0.json production roads 308723459 + 391300066 with 25m station blockage stay reachable without global lane fallback', async () => {
  const { loadedRoads, roadGraph, roadsideQuery } = loadProductionFixture();
  assert.deepEqual(loadedRoads.map((r) => String(r.id)).sort(), ['308723459', '391300066']);
  const { graph } = await buildWalkNetwork(roadGraph, [], {
    loadedRoads,
    roadsideQuery,
    standingAt: (p) => ({ y: p.y }),
    roadHeight: (p) => p.y,
    trace: (_a, b) => ({ allowed: true, last: b }),
  });
  assert.equal(graph.hasWalkingBands, true);

  const cases = [
    { center: { x: -2858.0, z: 117.2 }, start: { x: -2858, y: 62.5, z: 80 }, target: { x: -2862, y: 62.5, z: 165 } },
    { center: { x: -2870.7, z: 228.6 }, start: { x: -2862, y: 62.5, z: 195 }, target: { x: -2862, y: 62.5, z: 265 } },
  ];
  for (const { center, start, target } of cases) {
    // Station footprint blocks sidewalk/roadside local bands inside 25m radius; native road
    // centreline traceLoaded still proves the finished carriageway surface.
    const stationTrace = (a, b, segment) => {
      if (segment.network === 'road') return { allowed: true, reason: null };
      for (let s = 0; s <= 6; s++) {
        const t = s / 6, x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
        if (Math.hypot(x - center.x, z - center.z) < 25) {
          return { allowed: false, reason: 'station-obstacle', last: { x, y: a.y, z } };
        }
      }
      return { allowed: true, reason: null };
    };
    const route = await findWalkRoute(graph, start, target, {
      trace: stationTrace,
      edgeCost: (edge, dist) => scoreWalkRouteEdge(edge, dist),
      targetRadius: 30,
      maxStartDistance: 30,
    });
    assert.equal(route.reachable, true, `25m station blockage at (${center.x},${center.z}) must stay reachable, got reason=${route.reason}`);
    assert.ok(route.physicalValidation.rejected.length > 0, 'station obstacle must physically reject band segments (non-vacuous)');
    assert.ok(route.physicalValidation.attempts >= 2, 'local relaxation attempts must run after trace rejection');
    const rejectedBandSourceEdges = new Set(
      route.physicalValidation.rejected
        .filter((s) => s.network === 'local' && s.kind !== 'band-crossing' && s.rejectReason !== 'carriageway-longitudinal-shortcut' && s.sourceEdge != null)
        .map((s) => s.sourceEdge),
    );
    assert.ok(rejectedBandSourceEdges.size > 0, 'at least one band sourceEdge must be rejected');
    const cwSegments = (route.segments ?? []).filter(isRouteCarriagewaySegment);
    for (const seg of cwSegments) {
      assert.ok(rejectedBandSourceEdges.has(seg.sourceEdge), `carriageway segment on sourceEdge=${seg.sourceEdge} must map to a rejected band sourceEdge (never global fallback)`);
    }
  }
});

test('necessary band-crossing is preserved across carriageway without longitudinal lane travel', async () => {
  const road = makeStraightMotorRoad('crossing-preserve-road', 0, 40, 0, [301, 302], 10);
  const roadGraph = buildGraph({
    nodes: [[301, 0, 0, 0], [302, 40, 0, 0]],
    edges: [[301, 302, 40, false]],
  });
  const { graph } = await buildWalkNetwork(roadGraph, [], {
    loadedRoads: [road],
    roadsideQuery: { surfaceAt: (p) => p.y },
    standingAt: (p) => ({ y: p.y }),
    roadHeight: (p) => p.y,
    trace: (_a, b) => ({ allowed: true, last: b }),
  });

  const southBand = graph.edges.find((e) => e.kind === 'sidewalk' && e.from.z < 0);
  const northBand = graph.edges.find((e) => e.kind === 'sidewalk' && e.from.z > 0);
  assert.ok(southBand && northBand, 'both explicit sidewalks expected');
  const route = await findWalkRoute(
    graph,
    { x: 20, y: southBand.from.y, z: southBand.from.z },
    { x: 20, y: northBand.from.y, z: northBand.from.z },
    {
      trace: () => ({ allowed: true, reason: null }),
      edgeCost: (edge, dist) => scoreWalkRouteEdge(edge, dist),
      startAccept: (c) => c.point.z < 0,
      targetAccept: (c) => c.point.z > 0,
      targetRadius: 4,
      maxStartDistance: 4,
    },
  );
  assert.equal(route.reachable, true);
  const crossings = route.segments.filter((s) => s.kind === 'band-crossing');
  assert.ok(crossings.length >= 2, 'expected band-crossing links to enter and leave opposite sidewalks');
  assert.ok(crossings.every((s) => s.crossing === true));
  assert.equal(route.segments.some((s) => s.onCarriageway), false, 'crossing route must not be flagged onCarriageway');
  for (const s of route.segments) {
    assert.equal(segmentOverlapsCarriagewayLongitudinally(s.from, s.to, [road]), false, `segment must not longitudinally ride lane: ${s.kind}`);
  }
  const metrics = measureRouteCarriagewayMetrics(route.points, [road]);
  assert.equal(metrics.longitudinalCarriagewayRatio, 0);
});

test('rejectedDerivedReasons partitions rejections and cross-carriageway overlap never fabricates a side band', async () => {
  const sumReasons = (s) => Object.values(s.rejectedDerivedReasons).reduce((a, b) => a + b, 0);
  const expectedKeys = ['missingNodes', 'missingSurface', 'verticalDelta', 'water', 'blocked', 'occupancy', 'slopeOrStep', 'segmentClear'];
  const unknownRoad = makeStraightMotorRoad('unknown-sw-parallel', 0, 40, 0, [401, 402], 10, { highway: 'secondary' });
  const neighborRoad = makeStraightMotorRoad('neighbor-carriageway', -10, 50, 11, [501, 502], 12.4, { highway: 'secondary', lanes: '2' });
  const liveRoadNodes = new Map([[401, { id: 401, x: 0, y: 0, z: 0 }], [402, { id: 402, x: 40, y: 0, z: 0 }], [501, { id: 501, x: -10, y: 0, z: 11 }], [502, { id: 502, x: 50, y: 0, z: 11 }]]);

  // Parallel neighbor carriageway spans z in [11-6.2, 11+6.2] = [4.8, 17.2]; +z side candidates sit at z ~ 5.8..7.1 inside it.
  const crossOverlap = collectRoadBands([unknownRoad, neighborRoad], {
    liveRoadNodes,
    roadHeight: (p) => p.y,
    roadsideQuery: { surfaceAt: (p) => p.y },
  });
  const spans = crossOverlap.bandsByPair.get('401/402') ?? [];
  assert.equal(spans.length, 1, 'only the non-overlapping outer side of 401/402 may be derived');
  assert.ok(spans[0].points.every((p) => p.z < -5), 'surviving derived band must be on outer (-z) side, clear of neighbor carriageway');
  assert.ok(crossOverlap.stats.rejectedDerivedSides >= 1);
  assert.ok(crossOverlap.stats.rejectedDerivedReasons.segmentClear >= 1, 'parallel carriageway overlap must be reported');
  assert.equal(sumReasons(crossOverlap.stats), crossOverlap.stats.rejectedDerivedSides);

  // Both sides obstructed by distinct causes: building (+z) and water (-z), plus occupancy-only probe.
  const both = collectRoadBands([unknownRoad], {
    liveRoadNodes,
    roadHeight: (p) => p.y,
    roadsideQuery: {
      surfaceAt: (p) => p.y,
      isBlocked: (p) => p.z > 0,
      isWater: (p) => p.z < 0,
    },
  });
  assert.equal(both.stats.derivedRoadsideSpans, 0, 'must not fabricate a band when both sides are obstructed');
  assert.equal(both.stats.rejectedDerivedSides, 2);
  assert.deepEqual(Object.keys(both.stats.rejectedDerivedReasons).sort(), [...expectedKeys].sort());
  assert.ok(both.stats.rejectedDerivedReasons.blocked >= 1);
  assert.ok(both.stats.rejectedDerivedReasons.water >= 1);
  assert.equal(sumReasons(both.stats), both.stats.rejectedDerivedSides);

  const occOnly = collectRoadBands([unknownRoad], {
    liveRoadNodes,
    roadHeight: (p) => p.y,
    roadsideQuery: { surfaceAt: (p) => p.y, occupancyAt: () => ({ code: 'street-furniture' }) },
  });
  assert.equal(occOnly.stats.derivedRoadsideSpans, 0);
  assert.equal(occOnly.stats.rejectedDerivedSides, 2);
  assert.equal(occOnly.stats.rejectedDerivedReasons.occupancy, 2);
  assert.equal(sumReasons(occOnly.stats), occOnly.stats.rejectedDerivedSides);
});


test('curbAccess port links split side band interior segments and attach laterally off carriageway', async () => {
  const road = makeStraightMotorRoad('curb-access-port-road', 0, 40, 0, [301, 302], 10);
  const roadGraph = buildGraph({
    nodes: [[301, 0, 0, 0], [302, 40, 0, 0]],
    edges: [[301, 302, 40, false]],
  });
  // Road-access entry point at x=15 (interior of band span [0,40] and interior of chain segment [0,10] or [10,20]).
  const record = {
    id: 'curb-port-entry',
    kind: 'entry',
    spaceId: 'curb-port-space',
    owner: 'test',
    points: [{ x: 15, y: 0, z: 8, roadAccess: true }, { x: 15, y: 0, z: 14 }],
  };
  const { graph, evidence } = await buildWalkNetwork(roadGraph, [record], {
    loadedRoads: [road],
    standingAt: (p) => ({ y: p.y }),
    roadHeight: (p) => p.y,
    roadsideQuery: { surfaceAt: (p) => p.y },
    trace: (a, b) => ({ allowed: true, last: b }),
  });

  const curbLinks = graph.edges.filter((e) => e.curbAccess === true);
  assert.ok(curbLinks.length >= 1, 'expected at least one curbAccess port link');
  assert.equal(evidence.roadContacts, 1, 'single port on the road edge');

  for (const link of curbLinks) {
    assert.equal(link.kind, 'band-crossing');
    assert.equal(link.role, 'band-crossing');
    assert.equal(link.onCarriageway, false, 'curbAccess lateral link never rides carriageway');
    assert.equal(link.crossing, true);
    assert.match(String(link.to.id ?? link.to), /^walk-band-port:/, 'links to an interior split node on the band');
    assert.ok(Math.abs(link.from.x - link.to.x) < 1e-6, 'lateral link runs perpendicular to the parallel band (dx = 0)');
    assert.ok(Math.abs(link.from.z - link.to.z) > 1, 'lateral link bridges curb to side band');

    // Side band interior was split: two band chain edges meet at qId whose x equals port x (15), not an old vertex (0/10/20/40).
    const qId = link.to.id;
    const bandNeighbors = graph.edges
      .filter((e) => e.kind === 'sidewalk' && (e.from.id === qId || e.to.id === qId))
      .map((e) => (e.from.id === qId ? e.to : e.from));
    assert.equal(bandNeighbors.length, 2, 'split node has exactly two adjacent band-chain neighbors');
    const xs = bandNeighbors.map((n) => n.x).sort((a, b) => a - b);
    assert.ok(xs[0] < 15 - 1e-6 && xs[1] > 15 + 1e-6, `band chain split around x=15, got ${xs.join(',')}`);
    assert.ok(bandNeighbors.every((n) => n.z === link.to.z), 'split neighbors stay on the same side band line');
  }

  assert.equal(segmentOverlapsCarriagewayLongitudinally(
    { x: curbLinks[0].from.x, y: curbLinks[0].from.y, z: curbLinks[0].from.z },
    { x: curbLinks[0].to.x, y: curbLinks[0].to.y, z: curbLinks[0].to.z },
    [road],
  ), false, 'curbAccess link is transverse, never longitudinal carriageway travel');
});
