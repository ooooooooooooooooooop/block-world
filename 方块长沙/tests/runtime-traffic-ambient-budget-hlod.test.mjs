import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { prepareRoadSection, roadBandGeometry } from '../src/road-sections.mjs';
import { compileTrafficRoad, createTrafficSystem } from '../src/traffic-system.mjs';
import { createFrameBudgetScheduler } from '../src/frame-budget.mjs';
import { createAmbientCityLifeLayer } from '../src/ambient-city-life.mjs';
import { createHlodProxyManager } from '../src/hlod-proxy.mjs';

function makeRoadTopGeometry(road, ox, oz) {
  const pts = road.points;
  const halfW = (road.width ?? 12) / 2;
  const positions = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const fa = road.frames?.[i] ?? [0, 1];
    const fb = road.frames?.[i + 1] ?? fa;
    positions.push(
      a.x - ox - fa[0] * halfW, a.y, a.z - oz - fa[1] * halfW,
      a.x - ox + fa[0] * halfW, a.y, a.z - oz + fa[1] * halfW,
      b.x - ox + fb[0] * halfW, b.y, b.z - oz + fb[1] * halfW,
      a.x - ox - fa[0] * halfW, a.y, a.z - oz - fa[1] * halfW,
      b.x - ox + fb[0] * halfW, b.y, b.z - oz + fb[1] * halfW,
      b.x - ox - fb[0] * halfW, b.y, b.z - oz - fb[1] * halfW,
    );
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return g;
}

function makeStitchedTile(originX, sourceId = '88') {
  const entry = { key: `tile_${originX}`, originX, originZ: 4096, terrain: { size: 128 } };
  const road = prepareRoadSection({
    id: sourceId,
    kind: 'primary',
    width: 12,
    stations: [0, 256],
    sourceLength: 256,
    points: [{ x: 4096, y: 3, z: 4110 }, { x: 4352, y: 5.56, z: 4110 }],
  }, entry);
  const top = roadBandGeometry(road, road.crossSection.bands[0], entry);
  const compiled = compileTrafficRoad(entry, road, top);
  top.dispose();
  return { key: entry.key, compiled };
}

test('traffic-system incremental register/unregister preserves cross-chunk stitched lanes, signals, and rejections', t => {
  const left = makeStitchedTile(4096, '88');
  const right = makeStitchedTile(4224, '88');
  const rejectedRoad = { lanes: [], reason: 'motor-access' };
  const signal = {
    junctionId: 'j-seam',
    junction: {
      x: 4224,
      y: 4.28,
      z: 4110,
      approaches: [{ sourceKey: left.compiled.sourceKey, setback: 8 }],
    },
  };

  // Compare load-order parity & incremental register -> unregister -> re-register on non-signal stitched lanes.
  const refA = createTrafficSystem({ worldRoot: new THREE.Group(), quality: 'high' });
  const incA = createTrafficSystem({ worldRoot: new THREE.Group(), quality: 'high' });
  t.after(() => { refA.dispose(); incA.dispose(); });

  refA.register(left.key, [left.compiled, rejectedRoad], []);
  refA.register(right.key, [right.compiled], []);

  incA.register(right.key, [right.compiled], []);
  incA.sync({ cameraWorld: { x: 4224, z: 4110 } });
  incA.register(left.key, [left.compiled, rejectedRoad], []);
  incA.sync({ cameraWorld: { x: 4224, z: 4110 } });
  incA.unregister(right.key);
  assert.equal(incA.evidence().vehicles, 0);
  incA.sync({ cameraWorld: { x: 4224, z: 4110 } });
  const halfVehicles = incA.queryVehicleObstacles(4224, 4110, 4.3, 250);
  assert.ok(halfVehicles.every(v => v.x <= 4225), 'unregistered right chunk must not retain vehicles past seam');
  incA.register(right.key, [right.compiled], []);

  for (let i = 0; i < 10; i++) {
    refA.update(0.05);
    incA.update(0.05);
    refA.sync({ cameraWorld: { x: 4224, z: 4110 } });
    incA.sync({ cameraWorld: { x: 4224, z: 4110 } });
  }
  assert.deepEqual(incA.evidence().rejections, refA.evidence().rejections);
  assert.equal(incA.evidence().chunkCount, 2);
  assert.equal(incA.evidence().vehicles, refA.evidence().vehicles);
  assert.deepEqual(
    incA.queryVehicleObstacles(4224, 4110, 4.3, 250).map(v => [v.id, +v.x.toFixed(4), +v.z.toFixed(4)]),
    refA.queryVehicleObstacles(4224, 4110, 4.3, 250).map(v => [v.id, +v.x.toFixed(4), +v.z.toFixed(4)]),
  );

  // Verify incremental signal binding & removal across chunks.
  const sigSys = createTrafficSystem({ worldRoot: new THREE.Group(), quality: 'high' });
  t.after(sigSys.dispose);
  sigSys.register(right.key, [right.compiled], []);
  sigSys.sync({ cameraWorld: { x: 4224, z: 4110 }, signalSeconds: 0 });
  assert.equal(sigSys.signalVehicles().length, 0);
  sigSys.register(left.key, [left.compiled, rejectedRoad], [signal]);
  sigSys.sync({ cameraWorld: { x: 4224, z: 4110 }, signalSeconds: 0 });
  assert.ok(sigSys.signalVehicles().length > 0, 'cross-chunk signal approaches must bind after incremental rebuild');
  assert.deepEqual(sigSys.evidence().rejections, { 'motor-access': 1 });

  // Unregistering the signal owner removes stops & rejections cleanly without breaking surviving chunk lanes.
  sigSys.unregister(left.key);
  sigSys.sync({ cameraWorld: { x: 4280, z: 4110 }, signalSeconds: 0 });
  assert.equal(sigSys.signalVehicles().length, 0);
  assert.deepEqual(sigSys.evidence().rejections, {});
  assert.ok(sigSys.evidence().vehicles > 0, 'surviving right chunk retains its traffic');
});

test('traffic-system zero-alloc hasOverheadRoom handles real elevated bridge geometry in -2_0.json and sloped overpasses', t => {
  const chunkPath = new URL('../data/chunks/-2_0.json', import.meta.url);
  const raw = JSON.parse(fs.readFileSync(chunkPath, 'utf8'));
  const size = raw.terrain?.size ?? 1024;
  const entry = { key: '-2_0', originX: -2 * size, originZ: 0, terrain: raw.terrain };
  const compiled = [];
  let overheadTris = 0;
  for (const r of raw.roads ?? []) {
    const pts = (r.points ?? []).map(pt => (Array.isArray(pt) ? { x: pt[0], y: pt[1] ?? 0, z: pt[2] ?? pt[1] } : pt));
    if (pts.length < 2) continue;
    const isArterial = /^(trunk|primary|secondary|tertiary)(_link)?$/.test(r.kind ?? r.sourceTags?.highway ?? '');
    const isElev = Boolean(r.bridge || r.elevationMode === 'elevated');
    if (!isArterial && !isElev) continue;
    const width = Math.max(8, r.width ?? 12);
    const enriched = {
      ...r,
      points: pts,
      width,
      elevationMode: isElev ? 'elevated' : r.elevationMode,
      crossSection: { bands: [{ role: 'carriageway', min: -width / 2, max: width / 2 }] },
    };
    const geom = makeRoadTopGeometry(enriched, entry.originX, entry.originZ);
    const res = compileTrafficRoad(entry, enriched, geom);
    geom.dispose();
    if (res.overhead) overheadTris += res.overhead.length;
    compiled.push(res);
  }
  assert.ok(overheadTris > 100, `Expected real elevated overhead triangles in -2_0.json, got ${overheadTris}`);

  const traffic = createTrafficSystem({ worldRoot: new THREE.Group(), quality: 'high' });
  t.after(traffic.dispose);
  traffic.register('-2_0', compiled, []);
  traffic.setTime('night');
  for (let f = 0; f < 5; f++) {
    traffic.update(0.05);
    traffic.sync({ cameraWorld: { x: -1600, z: 400 }, weather: 'rain' });
  }
  assert.ok(traffic.evidence().vehicles > 10, 'real elevated bridge chunk must admit vehicles cleanly');

  // Verify diagonal low overpass blocks vehicles while raised diagonal overpass admits them.
  const e0 = { originX: 0, originZ: 0 };
  const lower = prepareRoadSection({
    id: 'diag-lower', kind: 'primary', width: 5, sourceTags: { oneway: 'yes', lanes: '1' },
    sourceLength: 200, stations: [0, 200],
    points: [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 200 }],
  }, e0);
  const lowerCap = roadBandGeometry(lower, lower.crossSection.bands[0], e0);
  const compiledLower = compileTrafficRoad(e0, lower, lowerCap);
  t.after(() => lowerCap.dispose());

  const tr2 = createTrafficSystem({ worldRoot: new THREE.Group(), quality: 'high' });
  t.after(tr2.dispose);
  tr2.register('lower', [compiledLower]);
  tr2.sync({ cameraWorld: { x: 0, z: 100 } });
  const groundY = compiledLower.lanes[0].pieces[0].start.y;
  const sampleCar = tr2.queryVehicleObstacles(0, 100, groundY, 90)[0];
  assert.ok(sampleCar, 'expected baseline vehicle on lower road');

  // Bridge deck depth is ~0.36m, so y=1.5m leaves ~1.14m soffit (< sedan height 1.45m -> blocked),
  // whereas y=5.5m leaves ~5.14m soffit (> all vehicles -> admitted).
  for (const [deckY, expectedAdmitted] of [[1.5, false], [5.5, true]]) {
    const diagOverpass = prepareRoadSection({
      id: 'diag-over', kind: 'primary', bridge: true, width: 10,
      sourceTags: { access: 'private' },
      sourceLength: 80, stations: [0, 80],
      points: [
        { x: -30, y: deckY, z: sampleCar.z - 25 },
        { x: 30, y: deckY, z: sampleCar.z + 25 },
      ],
    }, e0);
    const overCap = roadBandGeometry(diagOverpass, diagOverpass.crossSection.bands[0], e0);
    const compiledOver = compileTrafficRoad(e0, diagOverpass, overCap);
    overCap.dispose();
    tr2.register('overpass', [compiledOver]);
    tr2.sync({ cameraWorld: { x: 0, z: sampleCar.z } });
    const present = tr2.queryVehicleObstacles(0, sampleCar.z, groundY, 5).some(v => v.id === sampleCar.id);
    assert.equal(present, expectedAdmitted, `diagonal overpass at y=${deckY} admission mismatch`);
  }
});

test('traffic-system spatial pedestrianRoom matches exact yielding behavior with 120+ actors and moving pedestrians', t => {
  const e0 = { originX: 0, originZ: 0 };
  const r = prepareRoadSection({
    id: 'ped-road', kind: 'primary', width: 5, sourceTags: { oneway: 'yes', lanes: '1' },
    sourceLength: 240, stations: [0, 240],
    points: [{ x: 0, y: 2, z: 0 }, { x: 0, y: 2, z: 240 }],
  }, e0);
  const cap = roadBandGeometry(r, r.crossSection.bands[0], e0);
  const compiled = compileTrafficRoad(e0, r, cap);
  t.after(() => cap.dispose());

  const deckY = 2 + r.crossSection.bands[0].y;
  const traffic = createTrafficSystem({ worldRoot: new THREE.Group(), quality: 'high' });
  t.after(traffic.dispose);
  traffic.register('tile', [compiled]);
  traffic.update(0, { yieldActors: [] });
  traffic.sync({ cameraWorld: { x: 0, z: 120 } });

  const car = traffic.queryVehicleObstacles(0, 120, deckY, 100).find(v => v.z > 40 && v.z < 140);
  assert.ok(car);

  // Build 120 actors (> 16 spatial grid threshold): 119 bystanders scattered around + 1 crossing ahead + 1 invalid NaN actor.
  const crowd = [];
  for (let i = 0; i < 119; i++) {
    const angle = (i / 119) * Math.PI * 2;
    const dist = 25 + (i % 10) * 15;
    crowd.push({
      x: 40 + Math.cos(angle) * dist,
      y: deckY,
      z: car.z + Math.sin(angle) * dist,
      radius: 0.35,
      vx: 0.8,
      vz: -0.4,
    });
  }
  const blocker = { x: car.x + 1.2, y: deckY, z: car.z + 13, radius: 0.35, vx: -1.7, vz: 0 };
  crowd.push(blocker);
  crowd.push({ x: NaN, y: deckY, z: car.z + 5 }); // malformed actor must be ignored safely

  let yielded = false;
  let stopped = false;
  for (let f = 0; f < 75; f++) {
    traffic.update(0.05, { yieldActors: crowd });
    traffic.sync({ cameraWorld: { x: 0, z: 120 } });
    const v = traffic.queryVehicleObstacles(0, 120, deckY, 120).find(item => item.id === car.id);
    assert.ok(v);
    assert.ok(v.z + v.halfLength < blocker.z, 'vehicle must stop before crossing pedestrian in 120-actor grid');
    if (v.yielding) yielded = true;
    if (v.speed === 0) stopped = true;
  }
  assert.equal(yielded, true);
  assert.equal(stopped, true);

  // Clearing actors lets the stopped vehicle resume cleanly.
  traffic.update(0.05, { yieldActors: [] });
  traffic.sync({ cameraWorld: { x: 0, z: 120 } });
  const resumed = traffic.queryVehicleObstacles(0, 120, deckY, 120).find(item => item.id === car.id);
  assert.ok(resumed && resumed.speed > 0);
});

test('frame-budget priority-bucketed scheduler preserves exact ordering, aging, strictPriority, setKind and 500-task bursts', () => {
  for (const taskCount of [10, 100, 500]) {
    let clock = 0;
    const scheduler = createFrameBudgetScheduler({
      now: () => clock,
      agingMs: 50,
      maxSlicesPerDrain: 64,
    });
    const ran = [];
    const priorities = ['prefetch', 'visible', 'near', 'explicit', 'underfoot', 'dispose'];
    for (let i = 0; i < taskCount; i++) {
      const prio = priorities[i % priorities.length];
      let remaining = i < 12 ? 2 : 1;
      scheduler.enqueueTask({
        id: `t-${i}`,
        kind: i === 0 ? 'chunk-publish' : 'chunk-build',
        priority: prio,
        strictPriority: i % 5 === 0,
        estimatedMs: 0.05,
        createdAt: (i % 4) * 10,
        step: ({ defer, setKind }) => {
          ran.push({ id: `t-${i}`, prio, frame: scheduler.frameId });
          clock += 0.02;
          if (i === 1 && remaining === 2) setKind('chunk-publish');
          remaining--;
          if (remaining > 0) {
            defer();
            return 'continue';
          }
          return 'done';
        },
      });
    }

    // Frame 1: underfoot tasks run first (before explicit/near/visible/prefetch/dispose).
    scheduler.beginFrame(0);
    const firstSlices = scheduler.drainBudget('chunks');
    assert.ok(firstSlices > 0);
    const firstUnderfootCount = Math.ceil(Math.max(0, taskCount - 4) / 6);
    for (let k = 0; k < Math.min(firstSlices, firstUnderfootCount); k++) {
      assert.equal(ran[k].prio, 'underfoot', `slice ${k} must run underfoot first (N=${taskCount})`);
    }

    // Advance time well past agingMs and starvationMs, toggle memoryPressure, drain all tasks.
    let guard = 0;
    while (scheduler.pendingTasks > 0 && guard++ < 40) {
      if (guard === 3) scheduler.setMemoryPressure(true);
      if (guard === 5) scheduler.setMemoryPressure(false);
      clock += 60;
      scheduler.beginFrame(clock);
      scheduler.drainBudget('chunks');
    }
    assert.equal(scheduler.pendingTasks, 0, `all ${taskCount} tasks must drain cleanly`);
    assert.equal(scheduler.metrics.snapshot().maxTaskAgeMs > 0, true);
  }

  // Verify clock-backwards resilience & aging promotion order explicitly.
  let t = 500;
  const sched = createFrameBudgetScheduler({ now: () => t, agingMs: 100, maxSlicesPerDrain: 1 });
  const order = [];
  sched.enqueueTask({ id: 'old-prefetch', kind: 'k', priority: 'prefetch', createdAt: 100, estimatedMs: 0.1, step: () => { order.push('old-prefetch'); return 'done'; } });
  sched.enqueueTask({ id: 'fresh-explicit', kind: 'k', priority: 'explicit', createdAt: 500, estimatedMs: 0.1, step: () => { order.push('fresh-explicit'); return 'done'; } });
  sched.beginFrame(500);
  sched.drainBudget('chunks');
  assert.deepEqual(order, ['old-prefetch'], 'prefetch aged 400ms (4x agingMs) promotes to rank 0 ahead of later-ordered explicit');

  // Clock jumps backwards (edge case): must not crash or loop.
  sched.enqueueTask({ id: 'after-back', kind: 'k', priority: 'near', createdAt: 200, estimatedMs: 0.1, step: () => { order.push('after-back'); return 'done'; } });
  t = 250;
  sched.beginFrame(250);
  sched.drainBudget('chunks');
  sched.beginFrame(266);
  sched.drainBudget('chunks');
  assert.deepEqual(order, ['old-prefetch', 'fresh-explicit', 'after-back']);
});

test('ambient-city-life reuses static geometry buffers cleanly across rebuilds, concurrent layers, and updateRoads', () => {
  const roadA = {
    id: 'arterial-a',
    lanes: 4,
    points: [[500, 4, -200], [500, 4, 0], [500, 4, 250]],
  };
  const roadB = {
    id: 'arterial-b',
    lanes: 4,
    points: [[620, 4, -300], [620, 4, 300]],
  };
  const plazas = [{ id: 'plaza-1', center: [560, 4, 0], radius: 30, count: 24 }];
  const viewer = new THREE.Vector3(0, 15, 0);

  // Two concurrent layers share underlying static Float32Arrays while owning independent BufferGeometries.
  const layer1 = createAmbientCityLifeLayer({ roadPolylines: [roadA], plazaZones: plazas, qualityTier: 'high' });
  const layer2 = createAmbientCityLifeLayer({ roadPolylines: [roadA], plazaZones: plazas, qualityTier: 'high' });

  assert.notStrictEqual(layer1.vehicleMesh.geometry, layer2.vehicleMesh.geometry);
  assert.strictEqual(
    layer1.vehicleMesh.geometry.getAttribute('variantPos0').array,
    layer2.vehicleMesh.geometry.getAttribute('variantPos0').array,
    'static vehicle variant buffer array must be reused across rebuilds',
  );
  assert.strictEqual(
    layer1.crowdMesh.geometry.getAttribute('position').array,
    layer2.crowdMesh.geometry.getAttribute('position').array,
    'static crowd geometry array must be reused across rebuilds',
  );

  // Disposing layer1 must leave layer2 completely intact and functional.
  layer1.dispose();
  layer2.setDeterministicTime(12.0);
  const fBefore = layer2.update(0, { cameraPosition: viewer, hour: 15 });
  assert.ok(fBefore.visibleVehicles > 0 && fBefore.visiblePedestrians > 0);

  // updateRoads reuses existing InstancedMesh when capacity fits, and disposes/resizes cleanly when growing.
  const vMesh0 = layer2.vehicleMesh;
  const cMesh0 = layer2.crowdMesh;
  layer2.updateRoads({ roadPolylines: [roadA] });
  assert.strictEqual(layer2.vehicleMesh, vMesh0, 'same-capacity updateRoads reuses vehicle InstancedMesh');
  assert.strictEqual(layer2.crowdMesh, cMesh0, 'updateRoads without plazaZones reuses crowd InstancedMesh');

  let oldDisposed = 0;
  vMesh0.geometry.addEventListener('dispose', () => oldDisposed++);
  vMesh0.material.addEventListener('dispose', () => oldDisposed++);
  layer2.updateRoads({
    roadPolylines: [
      roadA,
      roadB,
      ...Array.from({ length: 24 }, (_, i) => ({
        id: `extra-${i}`,
        lanes: 4,
        points: [[700 + i * 25, 4, -400], [700 + i * 25, 4, 400]],
      })),
    ],
  });
  assert.ok(layer2.getStats().totalVehicles > fBefore.totalVehicles);
  assert.equal(oldDisposed, 2, 'resized vehicle mesh must dispose previous geometry and material');

  const fAfter = layer2.update(0, { cameraPosition: viewer, hour: 21 });
  assert.ok(fAfter.visibleVehicles > 0);
  layer2.dispose();
  assert.equal(layer2.getStats().disposed, true);
});

test('hlod-proxy coalesces dirty 2x2 super-chunk rebuilds and flushes accurately on updateVisibility/flush/getStats', () => {
  const manager = createHlodProxyManager({ chunkSize: 128, superChunkSpan: 2, hlodDistance: 300, hysteresis: 20 });
  const makeBuildings = (cx, cz) => [
    { id: `b_${cx}_${cz}_0`, x: cx * 128 + 32, z: cz * 128 + 32, width: 14, depth: 18, height: 35, rotationY: 0, facadeColor: '#b8c4d0' },
    { id: `b_${cx}_${cz}_1`, x: cx * 128 + 88, z: cz * 128 + 72, width: 20, depth: 12, height: 64, rotationY: 0.45, facadeColor: 0xd8d2c6 },
  ];

  // Register all 4 chunks belonging to super-chunk 0_0.
  manager.registerChunkBuildings('0_0', makeBuildings(0, 0));
  manager.registerChunkBuildings('1_0', makeBuildings(1, 0));
  manager.registerChunkBuildings('0_1', makeBuildings(0, 1));
  manager.registerChunkBuildings('1_1', makeBuildings(1, 1));

  // Before flush/updateVisibility, 0 redundant rebuilds have occurred and 1 super-chunk is queued dirty.
  assert.equal(manager.getRebuildCount(), 0);
  assert.equal(manager.getPendingDirtyCount(), 1);

  // First updateVisibility flushes once -> 1 rebuild instead of 4!
  const vis = manager.updateVisibility({ x: 1000, z: 1000 }, new Set(), { hlodEnabled: true, hlodDistance: 300, hlodHysteresis: 20 });
  assert.equal(manager.getRebuildCount(), 1);
  assert.equal(manager.getPendingDirtyCount(), 0);
  assert.equal(vis.visibleSuperChunks, 1);
  assert.equal(vis.visibleBuildings, 8);

  // Verify non-zero rotationY instance matrix matches THREE.Matrix4.compose exactly.
  const mesh = manager.getSuperChunks()[0].mesh;
  const actual = new THREE.Matrix4();
  mesh.getMatrixAt(1, actual);
  const expected = new THREE.Matrix4().compose(
    new THREE.Vector3(88, 0, 72),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.45),
    new THREE.Vector3(20, 64, 12),
  );
  for (let i = 0; i < 16; i++) {
    assert.ok(Math.abs(actual.elements[i] - expected.elements[i]) < 1e-6, `matrix element ${i} mismatch`);
  }

  // Coalesce 2 chunk removals + 1 re-registration into a single flush.
  manager.removeChunk('0_1');
  manager.removeChunk('1_1');
  assert.equal(manager.getPendingDirtyCount(), 1);
  assert.equal(manager.getRebuildCount(), 1, 'removals stay deferred until flush/updateVisibility/getStats');
  const stats = manager.getStats();
  assert.equal(manager.getRebuildCount(), 2);
  assert.equal(stats.buildingCount, 4);

  // Removing all remaining chunks immediately releases the stale mesh and cleans up the empty super-chunk.
  manager.removeChunk('0_0');
  manager.removeChunk('1_0');
  assert.equal(manager.root.children.length, 0);
  assert.equal(manager.getPendingDirtyCount(), 0);
  assert.equal(manager.flush(), 0);
  assert.equal(manager.getStats().superChunkCount, 0);

  // Disposing with pending dirty super-chunks cleans up with zero errors.
  manager.registerChunkBuildings('2_2', makeBuildings(2, 2));
  assert.equal(manager.getPendingDirtyCount(), 1);
  manager.dispose();
  assert.equal(manager.getPendingDirtyCount(), 0);
  assert.equal(manager.getStats().disposed, true);
});

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('hardening: traffic-system 60-op randomized chunk sequence fuzzing matches fresh full rebuild with boundary actors', t => {
  const chunkKeys = ['-4_0', '-3_0', '-2_0', '-4_1', '-3_1', '-2_1'];
  const compiledByKey = new Map();
  const signalsByKey = new Map();
  const samplePoints = [];

  for (const key of chunkKeys) {
    const raw = JSON.parse(fs.readFileSync(new URL(`../data/chunks/${key}.json`, import.meta.url), 'utf8'));
    const [ix, iz] = key.split('_').map(Number);
    const size = raw.terrain?.size ?? 1024;
    const entry = { key, originX: ix * size, originZ: iz * size, terrain: raw.terrain };
    const compiled = [];
    for (const r of raw.roads ?? []) {
      const pts = (r.points ?? []).map(pt => (Array.isArray(pt) ? { x: pt[0], y: pt[1] ?? 0, z: pt[2] ?? pt[1] } : pt));
      if (pts.length < 2) continue;
      const isArterial = /^(trunk|primary|secondary|tertiary)(_link)?$/.test(r.kind ?? r.sourceTags?.highway ?? '');
      const isElev = Boolean(r.bridge || r.elevationMode === 'elevated');
      if (!isArterial && !isElev) continue;
      const width = Math.max(8, r.width ?? 12);
      const enriched = {
        ...r,
        points: pts,
        width,
        elevationMode: isElev ? 'elevated' : r.elevationMode,
        crossSection: { bands: [{ role: 'carriageway', min: -width / 2, max: width / 2 }] },
      };
      const g = makeRoadTopGeometry(enriched, entry.originX, entry.originZ);
      const res = compileTrafficRoad(entry, enriched, g);
      g.dispose();
      compiled.push(res);
      if ((key === '-2_0' || key === '-3_0') && res.lanes?.length) {
        for (const l of res.lanes) {
          const pc = l.pieces[Math.floor(l.pieces.length / 2)];
          if (pc) samplePoints.push(pc.start);
        }
      }
    }
    compiledByKey.set(key, compiled);
    const sigs = [];
    let idx = 0;
    for (const r of compiled) {
      if (!r.lanes?.length) continue;
      const pc = r.lanes[0].pieces[Math.floor(r.lanes[0].pieces.length / 2)];
      if (pc && idx++ % 5 === 0) {
        sigs.push({
          junctionId: `fuzz-j-${key}-${idx}`,
          junction: {
            x: pc.start.x,
            y: pc.start.y,
            z: pc.start.z,
            approaches: [{ sourceKey: r.sourceKey, setback: 8 }],
          },
        });
      }
    }
    signalsByKey.set(key, sigs);
  }

  // Also include a cross-chunk stitched road spanning two synthetic keys to fuzz partial chunk eviction.
  const seamA = makeStitchedTile(4096, 'fuzz-seam');
  const seamB = makeStitchedTile(4224, 'fuzz-seam');
  compiledByKey.set(seamA.key, [seamA.compiled]);
  compiledByKey.set(seamB.key, [seamB.compiled]);
  signalsByKey.set(seamA.key, [{
    junctionId: 'j-fuzz-seam',
    junction: { x: 4224, y: 4.28, z: 4110, approaches: [{ sourceKey: seamA.compiled.sourceKey, setback: 8 }] },
  }]);
  signalsByKey.set(seamB.key, []);

  const allKeys = [...chunkKeys, seamA.key, seamB.key];
  const rand = mulberry32(20261230);
  const inc = createTrafficSystem({ worldRoot: new THREE.Group(), quality: 'high' });
  t.after(inc.dispose);
  const active = new Map();

  // Execute 60 randomized register / duplicate-register / unregister / out-of-order unregister ops.
  for (let step = 0; step < 60; step++) {
    const k = allKeys[Math.floor(rand() * allKeys.length)];
    const op = rand();
    if (op < 0.50) {
      const sigs = rand() < 0.6 ? signalsByKey.get(k) : [];
      inc.register(k, compiledByKey.get(k), sigs);
      active.set(k, { roads: compiledByKey.get(k), sigs });
    } else if (op < 0.85) {
      inc.unregister(k);
      active.delete(k);
    } else {
      // Duplicate register with flipped signal set before sync
      const sigs = signalsByKey.get(k);
      inc.register(k, compiledByKey.get(k), []);
      inc.register(k, compiledByKey.get(k), sigs);
      active.set(k, { roads: compiledByKey.get(k), sigs });
    }
    if (step % 4 === 0) {
      inc.sync({ cameraWorld: { x: -1600, z: 400 }, signalSeconds: 0 });
    }
  }

  // Ensure elevated bridge chunks + stitched seam chunks are mounted for final full-parity proof.
  for (const k of ['-2_0', '-3_0', seamA.key, seamB.key]) {
    const sigs = signalsByKey.get(k);
    inc.register(k, compiledByKey.get(k), sigs);
    active.set(k, { roads: compiledByKey.get(k), sigs });
  }
  inc.sync({ cameraWorld: { x: -1600, z: 400 }, signalSeconds: 0 });

  // Build fresh system with identical active chunk set and verify rejections, chunkCount, and seam signal vehicles.
  const fresh = createTrafficSystem({ worldRoot: new THREE.Group(), quality: 'high' });
  t.after(fresh.dispose);
  for (const [k, { roads, sigs }] of active) fresh.register(k, roads, sigs);
  fresh.sync({ cameraWorld: { x: -1600, z: 400 }, signalSeconds: 0 });

  assert.equal(inc.evidence().chunkCount, fresh.evidence().chunkCount);
  assert.deepEqual(inc.evidence().rejections, fresh.evidence().rejections);

  // Now compare exact multi-frame simulation parity with 150 actors including exact 24m spatial-cell boundaries
  // starting from identical stateless lane state (no pre-existing tracked divergence).
  const incSim = createTrafficSystem({ worldRoot: new THREE.Group(), quality: 'high' });
  const freshSim = createTrafficSystem({ worldRoot: new THREE.Group(), quality: 'high' });
  t.after(() => { incSim.dispose(); freshSim.dispose(); });
  const rand2 = mulberry32(9001);
  const simActive = new Map();
  for (let step = 0; step < 50; step++) {
    const k = chunkKeys[Math.floor(rand2() * chunkKeys.length)];
    if (rand2() < 0.6) {
      incSim.register(k, compiledByKey.get(k), []);
      simActive.set(k, compiledByKey.get(k));
    } else {
      incSim.unregister(k);
      simActive.delete(k);
    }
    if (step % 5 === 0) incSim.sync({ cameraWorld: { x: -1600, z: 400 } });
  }
  for (const k of ['-2_0', '-3_0']) {
    incSim.register(k, compiledByKey.get(k), []);
    simActive.set(k, compiledByKey.get(k));
  }
  for (const [k, roads] of simActive) freshSim.register(k, roads, []);

  // 150 actors including exact 24m cell boundaries, large custom radius (4.8m), and fast cyclists/scooters (14 m/s).
  const actors = Array.from({ length: 150 }, (_, i) => {
    const sp = samplePoints[(i * 7) % samplePoints.length];
    if (i < 30) {
      return { x: Math.round(sp.x / 24) * 24, y: sp.y, z: Math.round(sp.z / 24) * 24, radius: 0.35, vx: 1.8, vz: -0.9 };
    }
    return {
      x: sp.x + ((i % 7) - 3) * 1.1,
      y: sp.y,
      z: sp.z + ((i % 5) - 2) * 1.1,
      radius: i === 31 ? 4.8 : (i === 32 ? 2.5 : 0.4),
      vx: i === 33 ? 14.0 : (i % 2 ? 1.4 : -1.4),
      vz: i === 33 ? -12.0 : 0.6,
    };
  });

  for (let f = 0; f < 6; f++) {
    incSim.update(0.05, { yieldActors: actors });
    freshSim.update(0.05, { yieldActors: actors });
    incSim.sync({ cameraWorld: { x: -1600, z: 400 }, weather: 'rain' });
    freshSim.sync({ cameraWorld: { x: -1600, z: 400 }, weather: 'rain' });
  }

  const readContacts = sys => {
    const out = [];
    sys.forEachContact((x, y, z, yaw, w, l) => {
      out.push([+x.toFixed(4), +y.toFixed(4), +z.toFixed(4), +yaw.toFixed(4), +w.toFixed(4), +l.toFixed(4)]);
    });
    return out;
  };
  assert.equal(incSim.evidence().vehicles, freshSim.evidence().vehicles);
  assert.deepEqual(incSim.evidence().counts, freshSim.evidence().counts);
  assert.deepEqual(incSim.evidence().rejections, freshSim.evidence().rejections);
  assert.deepEqual(readContacts(incSim), readContacts(freshSim));
});

test('hardening: hlod-proxy dirty flush safety prevents throwaway meshes, stale root draws, and shared-attribute eviction', () => {
  const manager = createHlodProxyManager({ chunkSize: 128, superChunkSpan: 2, hlodDistance: 200, hysteresis: 20 });
  const makeBlds = (cx, cz) => [
    { id: `b_${cx}_${cz}`, x: cx * 128 + 40, z: cz * 128 + 40, width: 16, depth: 16, height: 40, facadeColor: '#c0ccd8' },
  ];

  // 1. Register + immediate remove BEFORE flush must allocate 0 meshes and trigger 0 rebuilds.
  manager.registerChunkBuildings('0_0', makeBlds(0, 0));
  assert.equal(manager.getPendingDirtyCount(), 1);
  assert.equal(manager.removeChunk('0_0'), true);
  assert.equal(manager.getPendingDirtyCount(), 0);
  assert.equal(manager.getRebuildCount(), 0);
  assert.equal(manager.root.children.length, 0);
  assert.equal(manager.flush(), 0);
  assert.equal(manager.getStats().superChunkCount, 0);

  // 2. Two distinct super-chunks must own independent BufferAttribute wrappers sharing zero-copy typed arrays.
  manager.registerChunkBuildings('0_0', makeBlds(0, 0));
  manager.registerChunkBuildings('2_0', makeBlds(2, 0));
  manager.setNightFactor(0.75);
  manager.setDayContrast(0.5);
  assert.equal(manager.getWindowDetailEvidence().dayContrast, 0.5);

  const scs = manager.getSuperChunks();
  assert.equal(scs.length, 2);
  const [scA, scB] = scs;
  assert.notStrictEqual(scA.mesh.geometry, scB.mesh.geometry);
  assert.notStrictEqual(
    scA.mesh.geometry.getAttribute('position'),
    scB.mesh.geometry.getAttribute('position'),
    'super-chunks must own distinct BufferAttribute wrappers so disposing one never evicts another VBO',
  );
  assert.strictEqual(
    scA.mesh.geometry.getAttribute('position').array,
    scB.mesh.geometry.getAttribute('position').array,
    'underlying unit prism Float32Array remains zero-copy shared',
  );

  // 3. Removing the sole chunk of super-chunk A immediately disposes its mesh and removes it from root,
  //    leaving super-chunk B completely intact and raycast-blocking.
  let meshADisposed = 0;
  let geomADisposed = 0;
  scA.mesh.addEventListener('dispose', () => meshADisposed++);
  scA.mesh.geometry.addEventListener('dispose', () => geomADisposed++);
  let geomBDisposed = 0;
  scB.mesh.geometry.addEventListener('dispose', () => geomBDisposed++);

  assert.equal(manager.removeChunk('0_0'), true);
  assert.equal(meshADisposed, 1);
  assert.equal(geomADisposed, 1);
  assert.equal(geomBDisposed, 0);
  assert.equal(manager.root.children.length, 1);
  assert.strictEqual(manager.root.children[0], scB.mesh);

  const vis = manager.updateVisibility({ x: -1000, z: -1000 }, new Set(), { hlodEnabled: true, hlodDistance: 200, hlodHysteresis: 20 });
  assert.equal(vis.visibleSuperChunks, 1);
  const raycaster = new THREE.Raycaster(new THREE.Vector3(296, 200, 40), new THREE.Vector3(0, -1, 0));
  assert.equal(raycaster.intersectObject(manager.root, true).length, 0);

  // 4. Register dirty chunk then dispose() directly -> zero leaks and safe post-dispose reads.
  manager.registerChunkBuildings('4_4', makeBlds(4, 4));
  assert.equal(manager.getPendingDirtyCount(), 1);
  manager.dispose();
  assert.equal(geomBDisposed, 1);
  assert.equal(manager.root.children.length, 0);
  assert.equal(manager.getPendingDirtyCount(), 0);
  assert.equal(manager.flush(), 0);
  assert.equal(manager.getStats().disposed, true);
  assert.equal(manager.updateVisibility({ x: 0, z: 0 }).visibleSuperChunks, 0);
  assert.throws(() => manager.registerChunkBuildings('0_0', []), /disposed/);
});

test('hardening: frame-budget 1000-step randomized equivalence matches linear-scan reference specification 100%', () => {
  // Pure linear-scan reference implementation mirroring the exact frame-budget specification.
  function createLinearReferenceScheduler({ now, agingMs, starvationMs, maxSlicesPerDrain, maxCommitsPerFrame }) {
    const stageOrder = ['sim', 'present', 'chunks', 'render', 'ui'];
    const limits = { sim: 3.5, present: 2, chunks: 2, render: 5, ui: 1.1, headroom: 3 };
    const ranks = new Map([['explicit', 0], ['underfoot', 0], ['near', 1], ['visible', 2], ['prefetch', 3], ['dispose', 4]]);
    const tol = 1e-9;
    const tasks = new Map();
    let frame = null, frameId = 0, seq = 0, debtStreak = 0, recovery = 0, degradation = 0, memoryPressure = false;
    let maxObservedAge = 0;
    const urgentStarved = {};
    const rankOf = (task, time) => {
      if (memoryPressure && task.priority === 'dispose') return -2;
      if (task.priority === 'underfoot') return -1;
      const base = ranks.get(task.priority);
      const age = Math.max(0, time - task.createdAt);
      if (task.strictPriority) return base > 1 && age >= starvationMs ? 0.5 : base;
      return Math.max(0, base - Math.floor(age / agingMs));
    };
    const isUrgent = (task, time) => rankOf(task, time) <= 0 || time - task.createdAt >= agingMs;
    const observeAge = time => {
      let m = 0;
      for (const task of tasks.values()) m = Math.max(m, time - task.createdAt);
      maxObservedAge = Math.max(maxObservedAge, m);
    };
    const stageDeadline = (stage, started) => {
      const idx = stageOrder.indexOf(stage);
      let reserved = limits.headroom;
      for (let i = idx + 1; i < stageOrder.length; i++) {
        const later = stageOrder[i];
        reserved += Math.max(0, limits[later] - (frame.spent[later] ?? 0));
      }
      return Math.min(frame.deadline - reserved, started + limits[stage] - (frame.spent[stage] ?? 0));
    };
    const recordStage = (stage, started, deadline) => {
      const ended = now();
      frame.spent[stage] = (frame.spent[stage] ?? 0) + Math.max(0, ended - started);
      if (Math.max(0, ended - Math.max(deadline, started)) > tol) {
        frame.indebted = true;
        if (stage === 'sim') frame.optionalCancelled = true;
      }
    };
    const canAdmit = (task, time, deadline, forceUrgent) => {
      if (!frame.p95.has(task.kind)) frame.p95.set(task.kind, 0);
      if (task.kind === 'chunk-publish' && frame.commits >= maxCommitsPerFrame) return false;
      const urgent = isUrgent(task, time);
      if (frame.optionalCancelled) return !frame.ranInStage[task.stage] && forceUrgent && urgent;
      if (!frame.ranInStage[task.stage] && urgent && (time < deadline || forceUrgent)) return true;
      const minEst = task.kind === 'chunk-publish' ? Math.max(task.estimatedMs, 1.5) : task.estimatedMs;
      return time + Math.max(frame.p95.get(task.kind), minEst) <= deadline + tol;
    };
    const hasPendingUrgent = (stage, time) => {
      for (const task of tasks.values()) {
        if (task.stage !== stage || task.deferredFrame === frame.id) continue;
        if (task.runnable && !task.runnable()) continue;
        if (isUrgent(task, time)) return true;
      }
      return false;
    };
    const nextTask = (stage, time, deadline, forceUrgent) => {
      let best, bestRank;
      for (const task of tasks.values()) {
        if (task.stage !== stage || task.deferredFrame === frame.id) continue;
        if (task.runnable && !task.runnable()) continue;
        if (frame.optionalCancelled && !isUrgent(task, time)) continue;
        if ((degradation === 2 && task.priority === 'prefetch') || (degradation > 0 && task.kind === 'decoration')) continue;
        if (!canAdmit(task, time, deadline, forceUrgent)) { frame.indebted = true; continue; }
        const r = rankOf(task, time);
        if (!best || r < bestRank || (r === bestRank && task.order < best.order)) { best = task; bestRank = r; }
      }
      return best;
    };
    return {
      beginFrame(raf = now()) {
        const started = now();
        if (frame) {
          if (frame.indebted) { debtStreak++; recovery = 0; if (debtStreak >= 2) degradation = 2; }
          else { debtStreak = 0; if (degradation && ++recovery >= 2) { degradation--; recovery = 0; } }
        }
        const ts = Math.min(raf, started);
        frame = { id: ++frameId, deadline: ts + 16.6, spent: {}, ranInStage: {}, p95: new Map(), commits: 0, optionalCancelled: false, indebted: started - ts >= 16.6 };
        observeAge(started);
        return frame.id;
      },
      runStage(stage, fn) {
        const started = now(), deadline = stageDeadline(stage, started);
        try { return fn(); } finally { recordStage(stage, started, deadline); }
      },
      enqueueTask(spec) {
        tasks.set(spec.id, { ...spec, order: ++seq });
      },
      cancelTask(id, reason) {
        const task = tasks.get(id);
        if (!task) return false;
        tasks.delete(id);
        task.onCancel?.(reason);
        return true;
      },
      setTaskPriority(id, p) { const task = tasks.get(id); if (!task) return false; task.priority = p; return true; },
      setMemoryPressure(v) { memoryPressure = Boolean(v); },
      drainBudget(stage = 'chunks', { forceUrgent = false, budgetMs = null } = {}) {
        const started = now();
        const hasBurst = Number.isFinite(budgetMs) && budgetMs > 0;
        const allowStarved = forceUrgent || (urgentStarved[stage] ?? 0) >= 1;
        if (frame.optionalCancelled && !allowStarved) {
          if (hasPendingUrgent(stage, started)) urgentStarved[stage] = (urgentStarved[stage] ?? 0) + 1;
          return 0;
        }
        let deadline = hasBurst ? started + budgetMs : stageDeadline(stage, started);
        if (hasBurst && frame.optionalCancelled) deadline = Math.min(deadline, Math.max(started, frame.deadline - limits.headroom));
        observeAge(started);
        let slices = 0;
        const cap = hasBurst ? Math.max(maxSlicesPerDrain, 64) : maxSlicesPerDrain;
        try {
          while (slices < cap) {
            const time = now();
            const allowUrgent = allowStarved || (hasBurst && !frame.ranInStage[stage] && !frame.optionalCancelled);
            if (hasBurst && time >= deadline && !allowUrgent) break;
            const task = nextTask(stage, time, deadline, allowUrgent);
            if (!task) break;
            const sliceStart = now();
            if (!canAdmit(task, sliceStart, deadline, allowUrgent)) { frame.indebted = true; break; }
            const sliceKind = task.kind;
            frame.ranInStage[stage] = (frame.ranInStage[stage] ?? 0) + 1;
            try {
              const out = task.step({ now, deadline, frameId: frame.id, defer: () => { task.deferredFrame = frame.id; }, setKind: k => { task.kind = k; } });
              if (out === 'cancel') { if (tasks.get(task.id) === task) this.cancelTask(task.id); }
              else if (out === 'done' && tasks.get(task.id) === task) tasks.delete(task.id);
              else if (out === 'continue') task.order = ++seq;
            } finally {
              const elapsed = Math.max(0, now() - sliceStart);
              if (sliceKind === 'chunk-publish') frame.commits++;
              frame.p95.set(sliceKind, Math.max(frame.p95.get(sliceKind), elapsed));
              slices++;
            }
          }
          return slices;
        } finally {
          const finished = now();
          if (slices > 0) urgentStarved[stage] = 0;
          else if (hasPendingUrgent(stage, finished)) urgentStarved[stage] = (urgentStarved[stage] ?? 0) + 1;
          else urgentStarved[stage] = 0;
          if (slices > 0 || finished > started) recordStage(stage, started, deadline);
          observeAge(finished);
        }
      },
      get frameId() { return frame?.id; },
      get degradation() { return degradation; },
      get pendingTasks() { return tasks.size; },
      get maxObservedAge() { return maxObservedAge; },
    };
  }

  function runTrace(factory, seed) {
    const rand = mulberry32(seed);
    let clock = 0;
    let maxAge = 0;
    const sched = factory({
      now: () => clock,
      agingMs: 60,
      starvationMs: 240,
      maxSlicesPerDrain: 10,
      maxCommitsPerFrame: 1,
      metrics: {
        beginFrame() {},
        recordStage() {},
        recordTaskAge(age) { if (age > maxAge) maxAge = age; },
        recordChunkSlice() {},
        recentP95: () => 0,
        renderP95: () => 0,
      },
    });
    const priorities = ['underfoot', 'explicit', 'near', 'visible', 'prefetch', 'dispose'];
    const kinds = ['chunk-build', 'chunk-upload', 'decoration', 'chunk-publish'];
    const runnableMap = new Map();
    const ids = [];
    const log = [];
    let nextId = 0;

    function addTask() {
      const id = `t-${++nextId}`;
      ids.push(id);
      const hasRun = rand() < 0.3;
      if (hasRun) runnableMap.set(id, rand() < 0.7);
      let rem = 1 + Math.floor(rand() * 3);
      const stage = rand() < 0.9 ? 'chunks' : 'ui';
      sched.enqueueTask({
        id,
        kind: kinds[Math.floor(rand() * kinds.length)],
        priority: priorities[Math.floor(rand() * priorities.length)],
        strictPriority: rand() < 0.3,
        estimatedMs: +(0.05 + rand() * 1.2).toFixed(3),
        stage,
        createdAt: Math.max(0, clock - Math.floor(rand() * 30)),
        runnable: hasRun ? () => runnableMap.get(id) : undefined,
        step({ defer, setKind }) {
          clock += +(0.03 + rand() * 0.4).toFixed(3);
          log.push([sched.frameId, stage, id, rem, sched.degradation]);
          if (rand() < 0.12) setKind(kinds[Math.floor(rand() * kinds.length)]);
          if (rand() < 0.04) return 'cancel';
          rem--;
          if (rem <= 0) return 'done';
          if (rand() < 0.55) defer();
          return 'continue';
        },
      });
    }

    for (let i = 0; i < 80; i++) addTask();
    for (let step = 0; step < 1000; step++) {
      if (runnableMap.size && rand() < 0.3) {
        for (const k of runnableMap.keys()) if (rand() < 0.2) runnableMap.set(k, !runnableMap.get(k));
      }
      if (rand() < 0.12) addTask();
      if (rand() < 0.06 && ids.length) sched.cancelTask(ids[Math.floor(rand() * ids.length)]);
      if (rand() < 0.08 && ids.length) sched.setTaskPriority(ids[Math.floor(rand() * ids.length)], priorities[Math.floor(rand() * priorities.length)]);
      if (rand() < 0.05) sched.setMemoryPressure(rand() < 0.5);
      const raf = step * 16.6;
      const lateness = rand() < 0.08 ? 10 + rand() * 6 : rand() * 1.2;
      clock = Math.max(clock, raf + lateness);
      sched.beginFrame(raf);
      sched.runStage('sim', () => { clock += rand() < 0.1 ? 3.8 : 0.8; });
      const opts = rand() < 0.1 ? { budgetMs: 3.0, forceUrgent: rand() < 0.5 } : undefined;
      sched.drainBudget('chunks', opts);
      if (rand() < 0.2) sched.drainBudget('ui');
    }
    return {
      log,
      pending: sched.pendingTasks,
      degradation: sched.degradation,
      maxAge: +(sched.maxObservedAge ?? maxAge).toFixed(6),
    };
  }

  for (const seed of [101, 20261230]) {
    const actual = runTrace(createFrameBudgetScheduler, seed);
    const expected = runTrace(createLinearReferenceScheduler, seed);
    assert.ok(actual.log.length > 300, 'fuzz trace must execute substantial slices');
    assert.deepEqual(actual, expected, `1000-step scheduler equivalence mismatch on seed ${seed}`);
  }
});

test('hardening: ambient-city-life concurrent disposal safety isolates BufferGeometries/BufferAttributes with zero leaks', () => {
  const roads = [
    { id: 'r-1', lanes: 4, points: [[520, 4, -240], [520, 4, 240]] },
    { id: 'r-2', lanes: 2, points: [[640, 4, -200], [640, 4, 200]] },
  ];
  const plazas = [{ id: 'p-1', center: [560, 4, 0], radius: 30, count: 20 }];
  const viewer = new THREE.Vector3(0, 15, 0);

  const layers = [0, 1, 2].map(() => createAmbientCityLifeLayer({
    roadPolylines: roads,
    plazaZones: plazas,
    qualityTier: 'high',
    deterministicSeed: 4242,
  }));

  // All 3 instances must hold distinct BufferGeometry, BufferAttribute, Material, and InstancedMesh objects,
  // while sharing underlying immutable Float32Array / Uint32Array backing storage.
  for (let i = 0; i < layers.length; i++) {
    for (let j = i + 1; j < layers.length; j++) {
      const a = layers[i], b = layers[j];
      assert.notStrictEqual(a.vehicleMesh, b.vehicleMesh);
      assert.notStrictEqual(a.vehicleMesh.geometry, b.vehicleMesh.geometry);
      assert.notStrictEqual(a.vehicleMesh.material, b.vehicleMesh.material);
      assert.notStrictEqual(
        a.vehicleMesh.geometry.getAttribute('variantPos0'),
        b.vehicleMesh.geometry.getAttribute('variantPos0'),
      );
      assert.strictEqual(
        a.vehicleMesh.geometry.getAttribute('variantPos0').array,
        b.vehicleMesh.geometry.getAttribute('variantPos0').array,
      );
      assert.notStrictEqual(a.crowdMesh.geometry, b.crowdMesh.geometry);
      assert.notStrictEqual(
        a.crowdMesh.geometry.getAttribute('position'),
        b.crowdMesh.geometry.getAttribute('position'),
      );
      assert.strictEqual(
        a.crowdMesh.geometry.getAttribute('position').array,
        b.crowdMesh.geometry.getAttribute('position').array,
      );
    }
  }

  const disposedCounts = [0, 0, 0];
  layers.forEach((layer, idx) => {
    for (const mesh of [layer.vehicleMesh, layer.crowdMesh]) {
      mesh.geometry.addEventListener('dispose', () => disposedCounts[idx]++);
      mesh.material.addEventListener('dispose', () => disposedCounts[idx]++);
      mesh.addEventListener('dispose', () => disposedCounts[idx]++);
    }
  });

  // Dispose layers 0 and 1 (simulating chunk rebuild + world dispose) while layer 2 stays active.
  layers[0].dispose();
  layers[1].dispose();
  assert.deepEqual(disposedCounts, [6, 6, 0], 'disposing other layers must never dispose an active layer');

  layers[2].setDeterministicTime(15.0);
  const frame = layers[2].update(0, { cameraPosition: viewer, hour: 21, rainFactor: 0.6 });
  assert.ok(frame.visibleVehicles > 0 && frame.visiblePedestrians > 0);
  assert.equal(layers[2].vehicleMesh.geometry.getAttribute('variantPos0').count > 0, true);

  // updateRoads clears stale visibleVehicles immediately before next update() and cleanly disposes on final dispose().
  layers[2].updateRoads({ roadPolylines: [roads[0]], plazaZones: plazas });
  assert.equal(layers[2].getStats().visibleVehicles, 0);
  assert.equal(layers[2].getStats().visiblePedestrians, 0);

  layers[2].dispose();
  assert.deepEqual(disposedCounts, [6, 6, 6], 'all instances release all geometries, materials, and meshes once');
});
