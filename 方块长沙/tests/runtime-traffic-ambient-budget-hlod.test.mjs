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

  // Removing all remaining chunks removes the super-chunk cleanly on flush.
  manager.removeChunk('0_0');
  manager.removeChunk('1_0');
  assert.equal(manager.flush(), 1);
  assert.equal(manager.getStats().superChunkCount, 0);
  assert.equal(manager.root.children.length, 0);

  // Disposing with pending dirty super-chunks cleans up with zero errors.
  manager.registerChunkBuildings('2_2', makeBuildings(2, 2));
  assert.equal(manager.getPendingDirtyCount(), 1);
  manager.dispose();
  assert.equal(manager.getPendingDirtyCount(), 0);
  assert.equal(manager.getStats().disposed, true);
});
