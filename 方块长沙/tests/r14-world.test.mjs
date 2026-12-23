import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { createVenueInstance, createVenueTransitionController } from '../src/venue-runtime.mjs';
import { getVenue } from '../src/venue-registry.mjs';
import { buildGraph, findRoute } from '../src/routes.mjs';
import { createBudgetedChunkStreaming, createSpawnPrefetchController } from '../src/chunk-streaming.mjs';
import { createChunkPipeline } from '../src/chunk-pipeline.mjs';
import { createFrameBudgetScheduler } from '../src/frame-budget.mjs';
import { createChunkBuildQueue } from '../src/world.mjs';

test('R14 WP-B: venue exit enforces 1.4m/cooldown for implicit exit and allows explicit exit from anywhere', () => {
  const venue = getVenue('youlan-tea');
  assert.ok(venue, 'youlan-tea venue must exist');
  let clock = 1000;
  let safeLandingAllowed = true;
  let disposedCount = 0;

  const controller = createVenueTransitionController({
    now: () => clock,
    checkOutdoorSafe: (candidate) => (safeLandingAllowed ? { x: candidate.x, y: 50, z: candidate.z } : null),
  });

  const outdoorPos = { x: venue.door.x + Math.sin(venue.door.yaw) * 0.6, y: 50, z: venue.door.z + Math.cos(venue.door.yaw) * 0.6 };
  const ticket = controller.beginEnter({ portalId: venue.portalId, position: outdoorPos, active: true });
  assert.ok(ticket);

  const rawInstance = createVenueInstance(THREE, { venueId: venue.id });
  const origDispose = rawInstance.dispose.bind(rawInstance);
  const instance = {
    ...rawInstance,
    dispose() {
      disposedCount++;
      origDispose();
    },
  };
  assert.ok(controller.completeEnter(ticket, instance, outdoorPos));
  assert.equal(controller.state, 'inside');

  // Walk > 1.4m away from entrance toward the counter
  controller.moveIndoor({ x: 0, z: -2.0 }, 0.32);
  const distFromDoor = Math.hypot(
    controller.position.x - instance.entrance.x,
    controller.position.z - instance.entrance.z,
  );
  assert.ok(distFromDoor > 1.4, `expected >1.4m from door, got ${distFromDoor}`);

  // Implicit exit during cooldown & >1.4m must fail
  assert.equal(controller.exit({ active: true }), null);
  assert.equal(controller.state, 'inside');

  // Even after cooldown expires, implicit exit at >1.4m must fail
  clock += 2000;
  assert.equal(controller.exit({ active: true, explicit: false }), null);
  assert.equal(controller.state, 'inside');

  // Explicit exit with no safe outdoor landing must fail WITHOUT destroying the session
  safeLandingAllowed = false;
  assert.equal(controller.exit({ active: true, explicit: true }), null);
  assert.equal(controller.state, 'inside');
  assert.equal(controller.instance, instance);
  assert.equal(disposedCount, 0);

  // Once outdoor landing becomes valid (e.g. after chunk reload), explicit exit succeeds even from far away
  safeLandingAllowed = true;
  const landing = controller.exit({ active: true, explicit: true });
  assert.ok(landing && Number.isFinite(landing.x) && Number.isFinite(landing.y) && Number.isFinite(landing.z));
  assert.equal(controller.state, 'outside');
  assert.equal(disposedCount, 1);

  // Repeated exit is idempotent and does not double-dispose
  assert.equal(controller.exit({ active: true, explicit: true }), null);
  assert.equal(disposedCount, 1);
});

test('R14 WP-B: implicit exit succeeds inside 1.4m boundary and explicit exit bypasses cooldown', () => {
  const venue = getVenue('youlan-tea');
  let clock = 5000;
  const controller = createVenueTransitionController({
    now: () => clock,
    checkOutdoorSafe: (c) => ({ x: c.x, y: 50, z: c.z }),
  });

  const outdoorPos = { x: venue.door.x + Math.sin(venue.door.yaw) * 0.5, y: 50, z: venue.door.z + Math.cos(venue.door.yaw) * 0.5 };
  const t1 = controller.beginEnter({ portalId: venue.portalId, position: outdoorPos, active: true });
  const i1 = createVenueInstance(THREE, { venueId: venue.id });
  assert.ok(controller.completeEnter(t1, i1, outdoorPos));

  // Immediately after entering (within cooldown), implicit exit fails, explicit exit succeeds
  assert.equal(controller.exit({ active: true, explicit: false }), null);
  const explicitLanding = controller.exit({ active: true, explicit: true });
  assert.ok(explicitLanding);
  assert.equal(controller.state, 'outside');

  // Re-enter after cooldown, move 1.35m from entrance, wait cooldown -> implicit exit succeeds
  clock += 2000;
  const t2 = controller.beginEnter({ portalId: venue.portalId, position: outdoorPos, active: true });
  const i2 = createVenueInstance(THREE, { venueId: venue.id });
  assert.ok(controller.completeEnter(t2, i2, outdoorPos));
  controller.moveIndoor({ x: 0, z: -1.3 }, 0.32);
  clock += 2000;
  const implicitLanding = controller.exit({ active: true, explicit: false });
  assert.ok(implicitLanding);
  assert.equal(controller.state, 'outside');
});

test('R14 WP-B: hospital interiors render triage desk, waiting benches, department sign with 0 PointLights', () => {
  const singleHospital = {
    id: 'test-community-hospital',
    portalId: 'portal-test-hospital',
    name: '五一社区医院门诊部',
    kind: 'hospital',
    door: { x: 0, y: 50, z: 0, yaw: 0 },
    outdoorReturnPoints: [{ x: 0, y: 50, z: 1.2 }],
    interior: { width: 8.6, depth: 7.4, height: 3.4, counterZ: -2.0, entrance: { x: 0, y: 0, z: 2.9 } },
    stations: [{ id: 'triage', position: { x: 0, y: 0, z: -1.1 }, radius: 1.2 }],
  };
  const singleInst = createVenueInstance(THREE, { venue: singleHospital });
  const singleNames = [];
  let pointLights = 0;
  singleInst.scene.traverse((obj) => {
    if (obj.name) singleNames.push(obj.name);
    if (obj.isPointLight) pointLights++;
  });
  assert.equal(pointLights, 0, 'hospital single-room must add 0 PointLights');
  assert.ok(singleNames.some((n) => n.includes('hospital-triage-screen')), 'triage screen present');
  assert.ok(singleNames.some((n) => n.includes('hospital-department-board-frame')), 'department board present');
  assert.ok(singleNames.some((n) => n.includes('hospital-waiting-bench')), 'waiting benches present');
  // Entrance aisle must remain walkable
  const moved = singleInst.resolveIndoorMove(singleInst.entrance, { x: 0, z: -1.2 }, 0.32);
  assert.ok(moved.z < singleInst.entrance.z - 0.8, 'central hospital aisle must remain clear');
  singleInst.dispose();

  // Multi-room hospital (OSM office-tower-lobby archetype with hospital name)
  const multiHospital = {
    id: 'osm-xiangya-hospital',
    portalId: 'portal-xiangya-hospital',
    name: '湘雅医院门诊大楼',
    buildingName: '湘雅医院门诊大楼',
    kind: 'office',
    archetypeId: 'office-tower-lobby',
    door: { x: 0, y: 50, z: 0, yaw: 0 },
    outdoorReturnPoints: [{ x: 0, y: 50, z: 1.5 }],
    interior: { width: 10, depth: 8, height: 3.6, counterZ: -1.5, entrance: { x: 0, y: 0, z: 3.2 } },
    roomLayout: {
      footprint: { widthM: 10, depthM: 8 },
      rooms: [
        {
          id: 'lobby',
          role: 'reception',
          floorHeightM: 3.6,
          floorFinish: 'polished-granite-tile',
          bounds: { x: 0, z: 0, width: 10, depth: 8 },
          doorways: [{ id: 'main', axis: 'x', x: 5, z: 8, widthM: 1.8, heightM: 2.3, connectsTo: 'exterior', edge: 'south' }],
          fixtures: [],
        },
      ],
      windows: [],
    },
    stations: [],
  };
  const multiInst = createVenueInstance(THREE, { venue: multiHospital });
  const multiNames = [];
  let multiPointLights = 0;
  multiInst.scene.traverse((obj) => {
    if (obj.name) multiNames.push(obj.name);
    if (obj.isPointLight) multiPointLights++;
  });
  assert.equal(multiPointLights, 0, 'hospital multi-room must add 0 PointLights');
  assert.ok(multiNames.some((n) => n.includes('hospital-triage-desk')), 'multi-room triage desk present');
  assert.ok(multiNames.some((n) => n.includes('hospital-department-board-frame')), 'multi-room department board present');
  assert.ok(multiNames.some((n) => n.includes('hospital-waiting-bench')), 'multi-room waiting benches present');
  multiInst.dispose();
});

test('R14 WP-B: off-road 3.8m start connects cleanly and wall-blocked near candidate yields to front-door candidate', async () => {
  // Two parallel road segments connected at x=0:
  // - South road (z=0, x: 0..30) is near the back wall of a shop at (20, 2.0)
  // - North road (z=10, x: 0..30) connects via plaza to the shop's front entrance at (20, 2.0)
  const graph = buildGraph({
    nodes: [
      [1, 0, 0, 0],
      [2, 30, 0, 0],
      [3, 0, 0, 10],
      [4, 30, 0, 10],
    ],
    edges: [
      [1, 2, 30],
      [1, 3, 10],
      [3, 4, 30],
    ],
    snapRadius: 20,
  });

  // Start is 3.8m off-road from south road (z = -3.8)
  const startPos = { x: 0, y: 0, z: -3.8 };
  const shopDoor = { x: 20, y: 0, z: 2.0 };

  const route = findRoute(graph, startPos, shopDoor, {
    maxStartDistance: 24,
    targetRadius: 20,
    maxTargetSnapDistance: 12,
    interactionRadius: 3.0,
    allStarts: true,
    compareByTotalDistance: true,
    startAccept: (c) => c.horizontalDistance <= 5.0,
    // Simulate a solid wall along z = 1.0 between south road (z=0) and shopDoor (z=2.0):
    // approaching from z=0 stops at z=0.8 (blocked, 1.2m -> wait, put wall at z=-1 or shop at z=4.5 so blocked gap > 3m)
    targetEndTrace: (endPoint, targetPos) => {
      if (endPoint.z < 1.5) {
        // Wall at z=0.5 blocks south road -> stopped at z=0.4, distance to z=4.5 would be >3m; here return blocked at z=0.4 (1.6m from 2.0 -> use shop at z=4.2 below)
        return { allowed: false, reason: 'building-wall', last: { x: endPoint.x, y: 0, z: -2.0 } };
      }
      // North road (z=10) has an open plaza walk right up to 1.2m from shop door (within 3m interactionRadius)
      return { allowed: true, last: { x: targetPos.x, y: 0, z: targetPos.z + 1.2 } };
    },
  });

  assert.equal(route.reachable, true, 'must route around wall to front-door candidate');
  assert.ok(route.startSnapDistance >= 3.7 && route.startSnapDistance <= 3.9, `expected ~3.8m off-road start, got ${route.startSnapDistance}`);
  assert.ok(route.targetRoadPosition.z > 9.5, `expected north front-door road (z=10), got z=${route.targetRoadPosition.z}`);
  assert.ok(route.routeDiagnostics.rejectedEndTraceCount >= 1, 'wall-blocked near candidate must be rejected');
});

test('R14 WP-B: dual-consumer chunk streaming prevents premature abort and supports safe re-entry', async () => {
  const scheduler = createFrameBudgetScheduler({ enabled: false });
  let fetchCalls = 0;
  let abortCount = 0;
  const resolvers = new Map();

  const streaming = createBudgetedChunkStreaming({
    scheduler,
    useWorker: false,
    sources: { '-4_0': '/chunks/-4_0.json', '-3_-1': '/chunks/-3_-1.json' },
    keep: () => false,
    priority: () => 'visible',
    fetchChunk: (source, signal) => {
      fetchCalls++;
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => {
          abortCount++;
          reject(new DOMException('aborted', 'AbortError'));
        });
        resolvers.set(source, () => resolve({
          key: source.includes('-4_0') ? '-4_0' : '-3_-1',
          terrain: { resolution: 2, size: 16, heights: [0, 0, 0, 0] },
        }));
      });
    },
    stageSteps: [({ decoded, staged }) => { staged.entry = { ground: true, decoded }; return 'done'; }],
    onPublish: (_key, staged) => staged.entry,
    onDetach: () => {},
    onRollback: () => {},
  });

  // Two consumers share the same chunk request
  const p1 = streaming.request('-4_0', false, { consumer: 'neighborhood', keepAliveMs: 0 });
  const p2 = streaming.request('-4_0', false, { consumer: 'route', keepAliveMs: 0 });
  assert.equal(p1, p2, 'dual consumers must reuse the exact same promise');

  // Drive scheduler to start fetch
  scheduler.beginFrame(16, 16);
  streaming.pump();

  // cancelStale while dual consumers hold the chunk must NOT abort it
  streaming.cancelStale();
  assert.equal(abortCount, 0, 'dual-consumer chunk must not be aborted by cancelStale');

  // Releasing only the first consumer must NOT abort it
  assert.equal(streaming.releaseConsumer('-4_0', 'neighborhood'), false);
  assert.equal(abortCount, 0, 'releasing 1 of 2 consumers must keep request alive');

  // Resolve the fetch and pump to publish
  resolvers.get('/chunks/-4_0.json')?.();
  for (let i = 0; i < 6; i++) {
    await new Promise(setImmediate);
    scheduler.beginFrame(32 + i * 16, 16);
    streaming.pump();
  }
  const result = await p1;
  assert.ok(result?.ground === true);
  assert.equal(fetchCalls, 1, 'must fetch only once');

  // Second chunk: release last consumer cancels it cleanly, then re-entry succeeds
  const p3 = streaming.request('-3_-1', false, { consumer: 'neighborhood', keepAliveMs: 0 });
  scheduler.beginFrame(200, 16);
  streaming.pump();
  assert.equal(streaming.releaseConsumer('-3_-1', 'neighborhood'), true);
  assert.equal(await p3, null);
  assert.equal(abortCount, 1);

  const diag = streaming.getDiagnostics();
  assert.ok(diag.some((d) => d.key === '-3_-1' && d.cancelReason === 'last-consumer-released'));

  // Re-enter '-3_-1' after cancellation
  const p4 = streaming.request('-3_-1', true, { consumer: 'explicit', keepAliveMs: 2500 });
  scheduler.beginFrame(250, 16);
  streaming.pump();
  resolvers.get('/chunks/-3_-1.json')?.();
  for (let i = 0; i < 6; i++) {
    await new Promise(setImmediate);
    scheduler.beginFrame(270 + i * 16, 16);
    streaming.pump();
  }
  const res4 = await p4;
  assert.ok(res4?.ground === true, 're-entry after cancellation must succeed');
  streaming.dispose();
});

test('R14 WP-B: SpawnPrefetchController and ChunkPipeline preserve shared in-flight requests across consumers', async () => {
  // 1. SpawnPrefetchController shared request protection
  let prefetchAborted = 0;
  let resolvePrefetch;
  const ctrl = createSpawnPrefetchController({
    fetchChunk: (_src, signal) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => {
        prefetchAborted++;
        reject(new DOMException('aborted', 'AbortError'));
      });
      resolvePrefetch = () => resolve({ ok: true });
    }),
  });
  const manifest = { chunkSize: 1024, chunks: { '-4_0': '/c/-4_0.json', '-3_-1': '/c/-3_-1.json' } };
  const pSel = ctrl.selectTarget(manifest, '-4_0');
  const pReuse = ctrl.reuseOrFetch('/c/-4_0.json', undefined, 'high', { consumer: 'stream-1' });
  // Switching target while stream-1 is consuming must not abort the shared download
  ctrl.cancelActive('target-changed', 'prefetch');
  assert.equal(prefetchAborted, 0, 'shared prefetch must not abort while stream consumer is active');
  resolvePrefetch();
  const [r1, r2] = await Promise.all([pSel, pReuse]);
  assert.equal(r1.data.ok, true);
  assert.equal(r2.ok, true);

  // 2. ChunkPipeline dual consumer cancel + ChunkBuildQueue dual consumer protection
  const pipeline = createChunkPipeline({
    useWorker: false,
    useSlicedPipeline: false,
    stageSteps: [({ decoded, staged }) => { staged.entry = { ok: 1, decoded }; return 'done'; }],
    onPublish: (_key, staged) => staged.entry,
    onDetach: () => {},
  });
  let resolvePipe;
  const pp1 = pipeline.requestChunk('-4_0', () => new Promise((r) => { resolvePipe = () => r({ key: '-4_0', terrain: { resolution: 2, size: 16, heights: [0, 0, 0, 0] } }); }), { consumer: 'c1' });
  const pp2 = pipeline.requestChunk('-4_0', () => Promise.resolve({ key: '-4_0', terrain: { resolution: 2, size: 16, heights: [0, 0, 0, 0] } }), { consumer: 'c2' });
  assert.equal(pp1, pp2);
  assert.equal(pipeline.cancelChunk('-4_0', undefined, { consumer: 'c1' }), false);
  resolvePipe();
  assert.equal((await pp1).ok, 1);
  assert.ok(pipeline.getDiagnostics().some((d) => d.key === '-4_0' && d.ready === true));
  await pipeline.dispose();

  // 3. createChunkBuildQueue dual consumer
  let qAborted = 0;
  let resolveQ;
  let keepChunk = false;
  const queue = createChunkBuildQueue({
    sources: { '-4_0': '/c/-4_0.json' },
    build: (_k, d) => d,
    keep: () => keepChunk,
    priority: () => 0,
    fetchChunk: (_src, signal) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => { qAborted++; reject(new Error('aborted')); });
      resolveQ = () => resolve({ ok: 'q' });
    }),
  });
  const qp1 = queue.request('-4_0', false, { consumer: 'a' });
  const qp2 = queue.request('-4_0', false, { consumer: 'b' });
  assert.equal(qp1, qp2);
  await Promise.resolve();
  queue.cancelStale();
  assert.equal(qAborted, 0);
  assert.equal(queue.releaseConsumer('-4_0', 'a'), false);
  keepChunk = true;
  resolveQ();
  await new Promise(setImmediate);
  queue.pump();
  assert.deepEqual(await qp1, { ok: 'q' });
  assert.ok(queue.getDiagnostics().some((d) => d.key === '-4_0' && d.ready === true));
  queue.dispose();
});
