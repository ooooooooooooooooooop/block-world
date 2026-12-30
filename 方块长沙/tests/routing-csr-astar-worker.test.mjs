import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Worker as NodeWorker } from 'node:worker_threads';
import {
  buildGraph,
  buildGraphAsync,
  createRouteWorkerClient,
  deserializeGraphCSR,
  findMultiCandidateRoute,
  findMultiCandidateRouteAsync,
  findRoute,
  findRouteAsync,
  loadGraphViaWorker,
  routeProjections,
  serializeGraphCSR,
  stableWalkPolicy,
} from '../src/routes.mjs';
import { buildWalkNetwork, findWalkRoute } from '../src/walk-connections.mjs';

function makeGridGraph(cols, rows, step = 20, { extraIsolatedStubNear = null, nonAdmissible = false } = {}) {
  const nodes = [];
  const edges = [];
  const idOf = (gx, gz) => 10000000000 + gz * cols + gx; // >32-bit OSM-scale IDs
  for (let gz = 0; gz < rows; gz++) {
    for (let gx = 0; gx < cols; gx++) {
      nodes.push([idOf(gx, gz), gx * step, 0, gz * step]);
    }
  }
  for (let gz = 0; gz < rows; gz++) {
    for (let gx = 0; gx < cols; gx++) {
      const w = nonAdmissible ? step * 0.5 : step;
      if (gx + 1 < cols) edges.push([idOf(gx, gz), idOf(gx + 1, gz), w]);
      if (gz + 1 < rows) edges.push([idOf(gx, gz), idOf(gx, gz + 1), w]);
    }
  }
  if (extraIsolatedStubNear) {
    const { x, z } = extraIsolatedStubNear;
    nodes.push([99999999901, x - 2, 0, z]);
    nodes.push([99999999902, x + 2, 0, z]);
    edges.push([99999999901, 99999999902, 4]);
  }
  return buildGraph({ nodes, edges, snapRadius: 150 });
}

test('CSR graph + A* matches exact Dijkstra across short, medium, multi-candidate, edgeCost, segmentAccept, and compareByTotalDistance', async () => {
  const g = makeGridGraph(30, 30, 20);
  assert.equal(g._isCsr, true);
  assert.equal(g.isEuclideanAdmissible, true);
  assert.equal(g.nodeCount, 900);
  assert.equal(g.nodes.size, 900);
  assert.equal(g.edges.length, g.edgeCount);
  // >32-bit OSM node ID lookup
  const corner = g.nodes.get(10000000000 + 29 * 30 + 29);
  assert.deepEqual({ x: corner.x, y: corner.y, z: corner.z }, { x: 580, y: 0, z: 580 });

  const start = { x: 5, y: 0, z: 0 };
  const targets = [
    { id: 'short', x: 85, y: 0, z: 60 },
    { id: 'medium', x: 345, y: 0, z: 280 },
    { id: 'far', x: 575, y: 0, z: 580 },
  ];

  for (const target of targets) {
    const astar = findRoute(g, start, target, { [stableWalkPolicy]: true });
    const fullDijkstra = findRoute(g, start, target, { edgeCost: (_e, d) => d });
    assert.equal(astar.reachable, true);
    assert.ok(Math.abs(astar.distance - fullDijkstra.distance) < 1e-9, `${target.id}: ${astar.distance} vs ${fullDijkstra.distance}`);
    assert.equal(astar.targetSnapDistance, fullDijkstra.targetSnapDistance);

    const astarTotal = findRoute(g, start, target, { [stableWalkPolicy]: true, compareByTotalDistance: true });
    const fullTotal = findRoute(g, start, target, { edgeCost: (_e, d) => d, compareByTotalDistance: true });
    assert.ok(Math.abs(astarTotal.distance - fullTotal.distance) < 1e-9);
  }

  // Custom segmentAccept & edgeCost parity
  const blockedEdge = findRoute(g, start, targets[0], { [stableWalkPolicy]: true }).segments[1].edgeId;
  const rSegFast = findRoute(g, start, targets[0], { [stableWalkPolicy]: true, segmentAccept: (e) => e.id !== blockedEdge });
  const rSegFull = findRoute(g, start, targets[0], { edgeCost: (_e, d) => d, segmentAccept: (e) => e.id !== blockedEdge });
  assert.equal(rSegFast.reachable, true);
  assert.ok(Math.abs(rSegFast.distance - rSegFull.distance) < 1e-9);
  assert.ok(rSegFast.segments.every((s) => s.edgeId !== blockedEdge));

  // Multi-candidate sync + async parity
  const multiSync = findMultiCandidateRoute(g, start, targets, { [stableWalkPolicy]: true });
  const multiAsync = await findMultiCandidateRouteAsync(g, start, targets, { [stableWalkPolicy]: true });
  assert.equal(multiSync.reachable, true);
  assert.equal(multiSync.selectedCandidate.id, 'short');
  assert.equal(multiSync.candidateAttempts.length, 3);
  assert.deepEqual(multiAsync, multiSync);
});

test('non-admissible edge distances (< Euclidean) automatically disable A* heuristic and preserve exact Dijkstra optimum', () => {
  const g = makeGridGraph(10, 10, 20, { nonAdmissible: true });
  assert.equal(g.isEuclideanAdmissible, false);
  const start = { x: 0, y: 0, z: 0 };
  const target = { x: 180, y: 0, z: 180 };
  const rFast = findRoute(g, start, target, { [stableWalkPolicy]: true });
  const rFull = findRoute(g, start, target, { edgeCost: (_e, d) => d });
  assert.equal(rFast.reachable, true);
  assert.ok(Math.abs(rFast.distance - 180) < 1e-9);
  assert.ok(Math.abs(rFast.distance - rFull.distance) < 1e-9);
});

test('disconnected stub near target does not poison settlement, and large-component disjoint query uses exact ring fallback', () => {
  // 25x25 = 625 nodes (>512 triggers concentric grid ring fallback on disjoint unreachable queries!)
  // Place stub at x=110, z=5 (between vertical roads x=100 & x=120, distance 5m from horizontal road z=0)
  const g = makeGridGraph(25, 25, 20, { extraIsolatedStubNear: { x: 110, z: 5 } });
  const start = { x: 0, y: 0, z: 0 };

  // Target sits directly on the disconnected stub (z=5, distance 0 to stub, distance 5 to real road at z=0)
  const poisonedTarget = { x: 110, y: 0, z: 5 };
  const r = findRoute(g, start, poisonedTarget, { [stableWalkPolicy]: true });
  assert.equal(r.reachable, true);
  assert.ok(Math.abs(r.targetSnapDistance - 5) < 1e-9, 'must skip closer isolated stub and snap to reachable road at z=0');
  assert.ok(Math.abs(r.distance - 110) < 1e-9);

  // Pure disjoint target: stub far outside main grid at x=700, z=240 (main grid ends at x=480)
  const gDisjoint = buildGraph({
    nodes: [
      ...Array.from({ length: 625 }, (_, i) => [i, (i % 25) * 20, 0, Math.floor(i / 25) * 20]),
      [9000, 700, 0, 240],
      [9001, 720, 0, 240],
    ],
    edges: [
      ...Array.from({ length: 25 }, (_, gz) =>
        Array.from({ length: 24 }, (_, gx) => [gz * 25 + gx, gz * 25 + gx + 1, 20]),
      ).flat(),
      ...Array.from({ length: 24 }, (_, gz) =>
        Array.from({ length: 25 }, (_, gx) => [gz * 25 + gx, (gz + 1) * 25 + gx, 20]),
      ).flat(),
      [9000, 9001, 20],
    ],
    snapRadius: 50,
  });
  const unreachRing = findRoute(gDisjoint, { x: 0, y: 0, z: 0 }, { x: 705, y: 0, z: 240 }, { [stableWalkPolicy]: true });
  const unreachFull = findRoute(gDisjoint, { x: 0, y: 0, z: 0 }, { x: 705, y: 0, z: 240 }, { edgeCost: (_e, d) => d });
  assert.equal(unreachRing.reachable, false);
  assert.equal(unreachRing.reason, 'disconnected-road-network');
  assert.ok(Math.abs(unreachRing.lastReachableDistance - unreachFull.lastReachableDistance) < 1e-9);
  assert.deepEqual(unreachRing.lastReachablePoint, unreachFull.lastReachablePoint);
});

test('concurrent overlapping findRouteAsync searches share scratch pool safely and release on abort', async () => {
  const g = makeGridGraph(20, 20, 20);
  const s1 = { x: 0, y: 0, z: 0 }, t1 = { x: 380, y: 0, z: 380 };
  const s2 = { x: 380, y: 0, z: 0 }, t2 = { x: 0, y: 0, z: 380 };
  const yieldStep = () => new Promise((r) => setImmediate(r));

  let abortTicks = 0;
  const aborted = findRouteAsync(g, s1, t1, {
    checkpoint: async () => {
      await yieldStep();
      if (++abortTicks === 2) throw new Error('cancelled-search');
    },
  });
  const [r1, r2] = await Promise.all([
    findRouteAsync(g, s1, t1, { [stableWalkPolicy]: true, checkpoint: yieldStep }),
    findRouteAsync(g, s2, t2, { [stableWalkPolicy]: true, checkpoint: yieldStep }),
    assert.rejects(aborted, /cancelled-search/),
  ]);
  assert.equal(r1.reachable, true);
  assert.equal(r2.reachable, true);
  assert.ok(Math.abs(r1.distance - 760) < 1e-9);
  assert.ok(Math.abs(r2.distance - 760) < 1e-9);
  // All pooled scratch slots must be released (not leaked by the aborted search)
  assert.ok(g._scratchPool.every((slot) => !slot.inUse));
});

test('sparse spatial grid handles extreme coordinate spans and mixed string/numeric/zero/negative node IDs', () => {
  const g = buildGraph({
    nodes: [
      [0, 0, 0, 0],
      [-5, 20, 0, 0],
      ['remote-a', 1e8, 0, 1e8],
      ['remote-b', 1e8 + 30, 0, 1e8],
    ],
    edges: [
      [0, -5, 20],
      ['remote-a', 'remote-b', 30],
    ],
    snapRadius: 50,
  });
  assert.equal(g.gridMode, 'sparse');
  assert.equal(g.nodes.get(0).x, 0);
  assert.equal(g.nodes.get(-5).x, 20);
  assert.equal(g.nodes.get('remote-a').x, 1e8);
  const rLocal = findRoute(g, { x: 2, y: 0, z: 0 }, { x: 18, y: 0, z: 0 });
  assert.equal(rLocal.reachable, true);
  assert.ok(Math.abs(rLocal.distance - 16) < 1e-9);
  const rRemote = findRoute(g, { x: 1e8 + 5, y: 0, z: 1e8 }, { x: 1e8 + 25, y: 0, z: 1e8 });
  assert.equal(rRemote.reachable, true);
  assert.ok(Math.abs(rRemote.distance - 20) < 1e-9);

  // CSR serialize/deserialize preserves sparse grid + string IDs
  const { csr } = serializeGraphCSR(g, { transfer: false });
  const restored = deserializeGraphCSR(csr);
  assert.deepEqual(findRoute(restored, { x: 1e8 + 5, y: 0, z: 1e8 }, { x: 1e8 + 25, y: 0, z: 1e8 }), rRemote);
});

test('local-delta buildWalkNetwork bridges disjoint base components, splits edges without tombstones, and keeps base immutable across revisions', async () => {
  // Two disconnected base road components separated by a 10m gap
  const base = buildGraph({
    nodes: [
      [1, 0, 10, 0], [2, 100, 10, 0],
      [3, 0, 10, 20], [4, 100, 10, 20],
    ],
    edges: [
      [1, 2, 100, false],
      [3, 4, 100, true], // one-way
    ],
    snapRadius: 15,
  });
  const baseBefore = JSON.stringify({ nodes: [...base.nodes.values()], edges: base.edges });
  assert.equal(findRoute(base, { x: 10, y: 10, z: 0 }, { x: 90, y: 10, z: 20 }).reachable, false);

  const bridgeConn = {
    id: 'footbridge',
    spaceId: 'plaza',
    kind: 'walkway',
    owner: '0_0',
    source: 'test',
    width: 3,
    points: [
      { x: 50, y: 0, z: 1, roadAccess: true },
      { x: 50, y: 0, z: 19, roadAccess: true },
    ],
  };

  // Revision 1: roadHeight shifts ground to y=0, bridge connects the two disjoint base components and splits both base edges!
  const rev1 = await buildWalkNetwork(base, [bridgeConn], {
    roadHeight: () => 0,
    standingAt: (p) => ({ y: 0 }),
    trace: (_a, b) => ({ allowed: true, last: b }),
    joinRadius: 0,
  });
  assert.equal(rev1.graph._isOverlay, true);
  assert.equal(rev1.graph.base, base);
  assert.equal(rev1.evidence.roadHeightBindings, 4);
  assert.equal(rev1.graph.nodes.get(1).y, 0);
  // Zero tombstones: every index in rev1.graph.edges is a live edge with matching id
  for (let i = 0; i < rev1.graph.edges.length; i++) {
    assert.equal(rev1.graph.edges[i].id, i);
  }
  // Forward cross-component route succeeds via the bridge and one-way road [3 -> 4]
  const rFwd = await findWalkRoute(rev1.graph, { x: 10, y: 0, z: 0 }, { x: 90, y: 0, z: 20 }, {
    trace: () => ({ allowed: true }),
  });
  assert.equal(rFwd.reachable, true);
  assert.ok(rFwd.segments.some((s) => s.record === 'footbridge'));
  // Reverse against one-way edge [3 -> 4] remains unreachable
  const rRev = findRoute(rev1.graph, { x: 90, y: 0, z: 20 }, { x: 10, y: 0, z: 0 }, { maxStartDistance: 2, targetRadius: 2 });
  assert.equal(rRev.reachable, false);

  // Revision 2: chunk unloads bridgeConn and restores roadHeight to y=10 — no phantom links or leaked height overrides!
  const rev2 = await buildWalkNetwork(base, [], {
    roadHeight: (p) => p.y,
    standingAt: (p) => ({ y: p.y }),
    trace: () => ({ allowed: true }),
  });
  assert.equal(rev2.evidence.localNodes, 0);
  assert.equal(rev2.graph.nodes.get(1).y, 10);
  assert.equal(findRoute(rev2.graph, { x: 10, y: 10, z: 0 }, { x: 90, y: 10, z: 20 }).reachable, false);

  // Base graph remained 100% immutable throughout
  assert.equal(JSON.stringify({ nodes: [...base.nodes.values()], edges: base.edges }), baseBefore);
});

test('route-worker.mjs: off-thread loadUrl zero-copy CSR transfer, findRoute, multi-candidate, cancellation, and no-Worker fallback', async (t) => {
  const sampleRaw = {
    nodes: [
      [101, 0, 0, 0],
      [102, 50, 0, 0],
      [103, 100, 0, 0],
      [104, 100, 0, 50],
    ],
    edges: [
      [101, 102, 50],
      [102, 103, 50],
      [103, 104, 50],
    ],
    snapRadius: 25,
  };
  const referenceGraph = buildGraph(sampleRaw);
  const expectedRoute = findRoute(referenceGraph, { x: 5, y: 0, z: 0 }, { x: 100, y: 0, z: 45 });

  let failNext = false;
  let delayMs = 0;
  const server = http.createServer((req, res) => {
    const respond = () => {
      if (failNext) {
        failNext = false;
        res.writeHead(500);
        res.end('server-error');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(sampleRaw));
    };
    if (delayMs > 0) setTimeout(respond, delayMs);
    else respond();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/graph.json`;

  const workerUrl = new URL('../src/route-worker.mjs', import.meta.url).href;
  const createNodeWorkerAdapter = () => {
    const script = `
      import { parentPort } from 'node:worker_threads';
      globalThis.self = { postMessage: (msg, transfer) => parentPort.postMessage(msg, transfer) };
      await import(${JSON.stringify(workerUrl)});
      parentPort.on('message', (data) => self.onmessage({ data }));
    `;
    const nw = new NodeWorker(new URL(`data:text/javascript,${encodeURIComponent(script)}`), { type: 'module' });
    const adapter = {
      onmessage: null,
      onerror: null,
      postMessage(msg, transfer) { nw.postMessage(msg, transfer); },
      terminate() { return nw.terminate(); },
    };
    nw.on('message', (data) => adapter.onmessage?.({ data }));
    nw.on('error', (err) => adapter.onerror?.(err));
    return adapter;
  };

  // 1. One-shot loadGraphViaWorker (zero-copy Transferable CSR + worker termination)
  const loadedGraph = await loadGraphViaWorker(url, { createWorker: createNodeWorkerAdapter });
  assert.equal(loadedGraph._isCsr, true);
  assert.equal(loadedGraph.nodeCount, 4);
  assert.equal(loadedGraph.edgeCount, 3);
  assert.deepEqual(findRoute(loadedGraph, { x: 5, y: 0, z: 0 }, { x: 100, y: 0, z: 45 }), expectedRoute);
  assert.deepEqual(routeProjections(loadedGraph, { x: 25, y: 0, z: 1 }, 25), routeProjections(referenceGraph, { x: 25, y: 0, z: 1 }, 25));

  // 2. Persistent worker client: loadUrl(keepInWorker:true) + off-thread findRoute & findMultiCandidateRoute
  const client = createRouteWorkerClient({ createWorker: createNodeWorkerAdapter });
  t.after(() => client.dispose());
  const loadRes = await client.loadUrl(url, { keepInWorker: true }).promise;
  assert.equal(loadRes.nodeCount, 4);
  assert.equal(loadRes.graph.nodeCount, 4);

  const workerRoute = await client.findRoute({ x: 5, y: 0, z: 0 }, { x: 100, y: 0, z: 45 }).promise;
  assert.deepEqual(workerRoute, expectedRoute);

  const workerMulti = await client.findMultiCandidateRoute({ x: 5, y: 0, z: 0 }, [
    { id: 'near', x: 45, y: 0, z: 0 },
    { id: 'far', x: 100, y: 0, z: 45 },
  ]).promise;
  assert.equal(workerMulti.reachable, true);
  assert.equal(workerMulti.selectedCandidate.id, 'near');

  // 3. Cancellation on delayed in-flight loadUrl aborts cleanly and keeps worker usable
  delayMs = 150;
  const inflight = client.loadUrl(url, { keepInWorker: false });
  assert.equal(inflight.cancel(), true);
  await assert.rejects(inflight.promise, (err) => err?.cancelled === true && err?.name === 'AbortError');
  delayMs = 0;

  // Worker remains healthy after cancellation
  const afterCancelRoute = await client.findRoute({ x: 5, y: 0, z: 0 }, { x: 100, y: 0, z: 45 }).promise;
  assert.equal(afterCancelRoute.reachable, true);

  // 4. Bad condition: HTTP 500 rejects cleanly
  failNext = true;
  await assert.rejects(loadGraphViaWorker(url, { createWorker: createNodeWorkerAdapter }), /500/);

  // 5. No-Worker fallback returns null gracefully (caller falls back to main-thread buildGraphAsync)
  const prevWorker = globalThis.Worker;
  try {
    delete globalThis.Worker;
    const fallback = await loadGraphViaWorker(url);
    assert.equal(fallback, null);
    const fallbackGraph = await buildGraphAsync(sampleRaw);
    assert.deepEqual(findRoute(fallbackGraph, { x: 5, y: 0, z: 0 }, { x: 100, y: 0, z: 45 }), expectedRoute);
  } finally {
    if (prevWorker !== undefined) globalThis.Worker = prevWorker;
  }
});
