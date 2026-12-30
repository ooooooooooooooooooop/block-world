import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { Group, Object3D } from 'three';
import { runActorFrame } from '../src/actor-motion.mjs';
import { createContactShadows } from '../src/contact-shadows.mjs';
import { createEnvironmentLighting } from '../src/environment-lighting.mjs';
import { createFrameContext, createVisualStaggerPolicy } from '../src/frame-context.mjs';
import { createSourceModelKit } from '../src/source-model-sites.mjs';
import { createSpatialGrid, DEFAULT_SPATIAL_CELL_SIZE } from '../src/spatial-grid.mjs';
import { createWorld } from '../src/world.mjs';
import { rendererFactory } from './helpers/city-route-world.mjs';

function seededRandom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
}

function bounds(minX, minZ, maxX = minX, maxZ = minZ) {
  return { minX, minZ, maxX, maxZ };
}

test('10,000 seeded queries match independent linear scan and disabled grid in registration order', () => {
  assert.equal(DEFAULT_SPATIAL_CELL_SIZE, 16);
  const grid = createSpatialGrid();
  const linear = createSpatialGrid({ enabled: false });
  const random = seededRandom(0xB10C2026);
  const integer = (min, max) => min + Math.floor(random() * (max - min + 1));
  const world = [];
  for (let i = 0; i < 320; i++) {
    const id = `body-${320 - i}`;
    const x = integer(-256, 255);
    const z = integer(-256, 255);
    const extent = i % 5 === 0 ? 84 : 16;
    const box = bounds(x, z, x + integer(0, extent), z + integer(0, extent));
    const floor = integer(-2, 4);
    const yMin = floor * 4 + integer(-1, 1);
    const meta = { floor, yMin, yMax: yMin + integer(0, 6), owner: i % 8, data: i };
    world.push({ id, ...box, ...meta });
    for (const index of [grid, linear]) {
      if (i % 2 === 0) index.registerStatic(id, box, meta);
      else index.upsertDynamic(id, box, meta);
    }
  }
  const hits = [];
  const fullScan = [];
  for (let i = 0; i < 10_000; i++) {
    const x = integer(-280, 280);
    const z = integer(-280, 280);
    const box = bounds(x, z, x + integer(0, 96), z + integer(0, 96));
    const filter = {};
    if (i % 3 === 0) filter.floor = integer(-2, 4);
    if (i % 4 < 2) filter.yMin = integer(-10, 8);
    if (i % 4 === 1 || i % 4 === 2) filter.yMax = integer(8, 24);
    const expected = world.filter(entry =>
      !(entry.maxX < box.minX || entry.minX > box.maxX || entry.maxZ < box.minZ || entry.minZ > box.maxZ ||
        entry.yMax < filter.yMin || entry.yMin > filter.yMax) &&
      (!Object.hasOwn(filter, 'floor') || entry.floor === filter.floor)).map(entry => entry.id);
    assert.deepEqual(grid.queryInto(box, hits, filter).map(entry => entry.id), expected, `grid query ${i}`);
    assert.deepEqual(linear.queryInto(box, fullScan, filter).map(entry => entry.id), expected, `linear query ${i}`);
  }
  assert.equal(grid.overflowCount, 0, 'the seeded comparison must exercise the grid');
});

test('movement, floor changes, origin relocation and owner unloading leave zero stale hits', () => {
  const grid = createSpatialGrid();
  const hits = [];
  const west = bounds(-17, -1, -16, 0);
  const east = bounds(16, -1, 17, 0);
  const worldOrigin = bounds(0, 0);
  const ownerA = {};
  const ownerB = {};
  grid.registerStatic('wall-a', west, { owner: ownerA });
  grid.registerStatic('wall-b', east, { owner: ownerA });
  grid.registerStatic('transferred', east, { owner: ownerA });
  grid.registerStatic('transferred', worldOrigin, { owner: ownerB });
  const actor = grid.upsertDynamic('actor', west, { floor: -1, yMin: -4, yMax: -2 });
  let ghostHits = 0;
  for (let i = 0; i < 128; i++) {
    const from = i % 2 ? east : west;
    const to = i % 2 ? west : east;
    const newFloor = i % 2 ? -1 : 2;
    const oldFloor = i % 2 ? 2 : -1;
    assert.equal(grid.upsertDynamic('actor', to, { floor: newFloor, yMin: newFloor * 4, yMax: newFloor * 4 + 2 }), actor);
    ghostHits += grid.queryInto(from, hits, { floor: newFloor }).length;
    ghostHits += grid.queryInto(to, hits, { floor: oldFloor }).length;
    assert.deepEqual(grid.queryInto(to, hits, { floor: newFloor }), [actor]);
  }

  grid.upsertDynamic('actor', bounds(-15, 1, -14, 2), { floor: 0, yMin: 0, yMax: 2 });
  const writes = grid.cellWrites;
  grid.upsertDynamic('actor', bounds(-13, 1, -12, 2), { floor: 3, yMin: 12, yMax: 14 });
  assert.equal(grid.cellWrites, writes, 'same-cell movement and floor change leave buckets untouched');
  ghostHits += grid.queryInto(bounds(-15, 1), hits).length;
  ghostHits += grid.queryInto(bounds(-13, 1), hits, { yMax: 2 }).length;
  assert.deepEqual(grid.queryInto(bounds(-13, 1), hits, { floor: 3, yMin: 14 }), [actor]);

  const relocated = bounds(16_384, -20_480);
  grid.upsertDynamic('actor', relocated, { floor: 3 });
  ghostHits += grid.queryInto(bounds(-13, 1), hits).length;
  assert.deepEqual(grid.queryInto(relocated, hits), [actor]);
  assert.equal(grid.removeDynamic('actor'), true);
  assert.equal(grid.removeDynamic('actor'), false);
  ghostHits += grid.queryInto(relocated, hits).length;
  assert.equal(grid.removeOwner(ownerA), 2);
  assert.equal(grid.removeOwner(ownerA), 0);
  ghostHits += grid.queryInto(west, hits).length;
  ghostHits += grid.queryInto(east, hits).length;
  assert.deepEqual(grid.queryInto(worldOrigin, hits).map(entry => entry.id), ['transferred']);
  assert.equal(grid.removeOwner(ownerB), 1);
  ghostHits += grid.queryInto(worldOrigin, hits).length;
  assert.equal(ghostHits, 0);
});

test('250 km/h swept query includes a midpath obstacle missed at both endpoints', () => {
  const grid = createSpatialGrid();
  const hits = [];
  const x0 = -17;
  const x1 = x0 + (250 / 3.6) * 0.48;
  assert.ok(x1 - x0 > 2 * DEFAULT_SPATIAL_CELL_SIZE);
  grid.registerStatic('wall', bounds(-1, 0.75, 1, 2), { owner: 'road', floor: 0, yMin: 0, yMax: 2 });
  grid.registerStatic('overpass', bounds(-1, -1, 1, 1), { owner: 'road', floor: 1, yMin: 4, yMax: 6 });
  const filter = { floor: 0, yMin: 0, yMax: 1.5 };
  assert.equal(grid.queryInto(bounds(x0, -1, x0, 1), hits, filter).length, 0);
  assert.equal(grid.queryInto(bounds(x1, -1, x1, 1), hits, filter).length, 0);
  assert.deepEqual(grid.querySwept(x0, 0, x1, 0, 1, hits, filter).map(entry => entry.id), ['wall']);
  assert.deepEqual(grid.querySwept(x1, 0, x0, 0, 1, hits, filter).map(entry => entry.id), ['wall']);
});

test('all overflow paths return complete results and count only automatic fallbacks', () => {
  const hits = [];
  const grid = createSpatialGrid({ maxCellsPerEntry: 4, maxQueryCells: 4, maxCandidateVisits: 32 });
  const owner = 'oversized';
  grid.registerStatic('large', bounds(-64, -64, 64, 64), { owner });
  for (let i = 0; i < 34; i++) grid.upsertDynamic(i, bounds(i === 0 ? -1 : 1, 1));
  grid.removeDynamic(2); // Dense linear storage and cell buckets now differ from registration order.
  assert.deepEqual(grid.queryInto(bounds(-1, 0), hits).map(entry => entry.id), ['large']);
  assert.equal(grid.overflowCount, 1);
  assert.equal(grid.removeOwner(owner), 1);
  assert.equal(grid.queryInto(bounds(-1, 0), hits).length, 0);
  assert.equal(grid.overflowCount, 1);
  const expected = Array.from({ length: 34 }, (_, i) => i).filter(i => i !== 2);
  assert.deepEqual(grid.queryInto(bounds(-64, -64, 64, 64), hits).map(entry => entry.id), expected);
  assert.equal(grid.overflowCount, 2);
  assert.deepEqual(grid.queryInto(bounds(-1, 1, 1, 1), hits).map(entry => entry.id), expected);
  assert.equal(grid.overflowCount, 3, 'visit overflow must discard partial grid hits before scanning');
  grid.enabled = false;
  assert.deepEqual(grid.queryInto(bounds(-1, 1, 1, 1), hits).map(entry => entry.id), expected);
  assert.equal(grid.overflowCount, 3);
  grid.enabled = true;
  grid.upsertDynamic('extreme', bounds(Number.MAX_VALUE, 0));
  assert.deepEqual(grid.queryInto(bounds(Number.MAX_VALUE, 0), hits).map(entry => entry.id), ['extreme']);
  assert.equal(grid.removeDynamic('extreme'), true);
  assert.deepEqual(grid.queryInto(bounds(-1, 1), hits).map(entry => entry.id), [0]);
  assert.equal(grid.overflowCount, 4);
});

test('doubling remote population keeps local candidates and query P95 within 10%', t => {
  function populate(remoteCount) {
    const grid = createSpatialGrid();
    for (let i = 0; i < 24; i++) grid.upsertDynamic(i, bounds(i % 6 - 3, (i >> 2) - 3));
    for (let i = 0; i < remoteCount; i++) {
      const x = 1024 + (i % 40) * 16;
      const z = -1024 - Math.floor(i / 40) * 16;
      grid.upsertDynamic(24 + i, bounds(x, z, x + 1, z + 1));
    }
    return grid;
  }

  const small = populate(500);
  const large = populate(1000);
  const out = [];
  const queries = [bounds(-4, -4, 4, 4), bounds(-2, -2, 0, 0), bounds(0, 0, 4, 4), bounds(-18, 0, 4, 17)];
  for (const box of queries) {
    const expected = small.queryInto(box, out).map(entry => entry.id);
    assert.ok(expected.length > 0);
    const examined = small.lastCandidateCount;
    assert.deepEqual(large.queryInto(box, out).map(entry => entry.id), expected);
    assert.equal(large.lastCandidateCount, examined);
  }

  // Batch multiple queries per timer sample so each timed interval (~20-40 us)
  // spans hundreds of high-resolution clock ticks rather than ~4-5 ticks where
  // a single 0.1 us quantization step on Windows creates a 20% false jump.
  const queriesPerSample = 64;
  const samplesPerBlock = 256;
  const blocks = 5;
  function measureSample(grid, queryOffset) {
    const start = performance.now();
    for (let i = 0; i < queriesPerSample; i++) {
      grid.queryInto(queries[(queryOffset + i) & 3], out);
    }
    return (performance.now() - start) / queriesPerSample;
  }
  // Warm both populations symmetrically before collecting paired P95 blocks.
  for (let i = 0; i < 256; i++) {
    measureSample(small, i);
    measureSample(large, i);
  }
  const rank = Math.ceil(samplesPerBlock * 0.95) - 1;
  const smallTimes = new Float64Array(samplesPerBlock);
  const largeTimes = new Float64Array(samplesPerBlock);
  const blockResults = [];
  for (let b = 0; b < blocks; b++) {
    for (let i = 0; i < samplesPerBlock; i++) {
      const qOffset = (b * samplesPerBlock + i) & 3;
      if (((b + i) & 1) === 0) {
        smallTimes[i] = measureSample(small, qOffset);
        largeTimes[i] = measureSample(large, qOffset);
      } else {
        largeTimes[i] = measureSample(large, qOffset);
        smallTimes[i] = measureSample(small, qOffset);
      }
    }
    const baseline = Float64Array.from(smallTimes).sort()[rank];
    const expanded = Float64Array.from(largeTimes).sort()[rank];
    blockResults.push({ baseline, expanded, ratio: expanded / baseline });
  }
  blockResults.sort((a, b) => a.ratio - b.ratio);
  const median = blockResults[Math.floor(blockResults.length / 2)];
  t.diagnostic(
    `local query P95 (median of ${blocks} paired blocks, ${queriesPerSample} queries/sample): ` +
    `${(1000 * median.baseline).toFixed(3)} -> ${(1000 * median.expanded).toFixed(3)} us (ratio ${median.ratio.toFixed(3)})`,
  );
  assert.ok(median.expanded <= median.baseline * 1.1, `local query P95 ratio ${median.ratio.toFixed(3)} exceeds 1.10`);
  assert.equal(small.overflowCount + large.overflowCount, 0);
});

test('3,000 frames reuse query, friend and scratch references and retain only dirty ranges', () => {
  const grid = createSpatialGrid();
  const box = bounds(-1, -1, 1, 1);
  const actor = grid.upsertDynamic('actor', box);
  const frame = createFrameContext({ vectorCapacity: 2, boxCapacity: 1, matrixCapacity: 1 });
  const { candidates, nearActors, shadowMovers, friendMap, dirtyRangeTracker } = frame;
  const vector = frame.takeVector();
  assert.notEqual(frame.takeVector(), vector);
  assert.throws(() => frame.takeVector(), RangeError);
  const scratchBox = frame.takeBox();
  const matrix = frame.takeMatrix();
  for (let i = 0; i < 3000; i++) {
    frame.beginFrame();
    assert.equal(frame.candidates, candidates);
    assert.equal(frame.nearActors, nearActors);
    assert.equal(frame.shadowMovers, shadowMovers);
    assert.equal(frame.friendMap, friendMap);
    assert.equal(candidates.length + nearActors.length + shadowMovers.length + friendMap.size, 0);
    assert.equal(frame.takeVector(), vector);
    assert.equal(frame.takeBox(), scratchBox);
    assert.equal(frame.takeMatrix(), matrix);
    assert.equal(grid.queryInto(box, candidates), candidates);
    assert.equal(candidates.length, 1);
    assert.equal(candidates[0], actor);
    friendMap.set('friend', vector);
    nearActors.push(actor);
    shadowMovers.push(actor);
    assert.equal(dirtyRangeTracker.hasDirty, false);
  }
  dirtyRangeTracker.mark(12);
  dirtyRangeTracker.mark(9, 11);
  assert.equal(dirtyRangeTracker.hasDirty, true);
  assert.equal(dirtyRangeTracker.minDirty, 9);
  assert.equal(dirtyRangeTracker.maxDirty, 12);
  frame.beginFrame();
  assert.equal(dirtyRangeTracker.hasDirty, true, 'a skipped upload must preserve pending dirty slots');
  dirtyRangeTracker.reset();
  assert.equal(dirtyRangeTracker.hasDirty, false);

  vector.set(1, 2, 3);
  friendMap.set('friend', vector);
  const snapshot = frame.snapshotForUI({ friendMap });
  frame.beginFrame();
  frame.takeVector().set(4, 5, 6);
  assert.deepEqual(snapshot.friendMap.get('friend'), { x: 1, y: 2, z: 3 });
  assert.equal(friendMap.size, 0);
});

test('visual refresh ignores staggering for nearby or forced entities and spreads all other work', () => {
  const { shouldRefresh } = createVisualStaggerPolicy();
  const force = { forceImmediate: true };
  for (let frame = 0; frame < 60; frame++) {
    assert.equal(shouldRefresh('near', 35, frame), true);
    for (const id of ['approach', 'dialogue', 'pickup', 'camera-cut', 'network-friend']) {
      assert.equal(shouldRefresh(id, 200, frame, force), true);
    }
  }
  for (const [distance, period] of [[35.01, 4], [100, 4], [100.01, 12]]) {
    const intLoads = Array(60).fill(0);
    const stringLoads = Array(60).fill(0);
    for (let id = 0; id < 1200; id++) {
      let integerRefreshes = 0;
      let stringRefreshes = 0;
      const stringId = `traffic-west-${id}`;
      for (let frame = 0; frame < 60; frame++) {
        if (shouldRefresh((id - 600) * 12, distance, frame)) {
          intLoads[frame]++;
          integerRefreshes++;
        }
        if (shouldRefresh(stringId, distance, frame)) {
          stringLoads[frame]++;
          stringRefreshes++;
        }
      }
      assert.equal(integerRefreshes, 60 / period);
      assert.equal(stringRefreshes, 60 / period);
    }
    const average = 1200 / period;
    assert.ok(intLoads.every(load => load >= average * 0.75 && load <= average * 1.25));
    assert.ok(stringLoads.every(load => load >= average * 0.75 && load <= average * 1.25));
  }
  const custom = createVisualStaggerPolicy({ nearDist: 5, midDist: 20, baseHz: 30, midHz: 10, farHz: 5 });
  assert.equal(custom.shouldRefresh(0, 5, 1), true);
  assert.equal(custom.shouldRefresh(0, 20, 3), true);
  assert.equal(custom.shouldRefresh(0, 21, 3), false);
  assert.equal(custom.shouldRefresh(0, 21, 6), true);
});

test('world presents only the final substep, keeps simulation and single-step updates compatible, and reuses the friend map', async t => {
  const drawing = new Proxy({}, { get: () => () => ({ addColorStop() {} }) });
  const previousDocument = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => drawing }) };
  t.after(() => {
    if (previousDocument) globalThis.document = previousDocument;
    else delete globalThis.document;
  });
  let now = performance.now();
  t.mock.method(performance, 'now', () => now);
  function options(onState, onWalkStep) {
    return {
      onState, onWalkStep,
      canvas: { style: {}, ownerDocument: { defaultView: { innerWidth: 800, innerHeight: 600 } } },
      visualDetails: { distantNpcLod: false },
      sourceModelFactory: options => createSourceModelKit({
        ...options, loadModels: async () => ({ catalog: { models: [], sites: [] }, dispose() {} }),
      }),
      manifest: { schemaVersion: 1, chunkSize: 128, start: { x: 44, z: 60 }, chunks: {
        '0_0': { key: '0_0', ix: 0, iz: 0, terrain: { size: 128, resolution: 17, heights: Array(289).fill(10) },
          roads: [{ id: 1, kind: 'residential', width: 12, walkable: true, points: [[44, 10, 12], [44, 10, 120]] }],
        },
      } },
    };
  }
  const updates = [], walkSteps = [], referenceSteps = [];
  let camera;
  const batched = await createWorld({
    ...options(state => updates.push(state), (...args) => walkSteps.push(args)),
    rendererFactory: () => ({ ...rendererFactory(), render(scene, view) { camera = view; } }),
  });
  t.after(batched.dispose);
  const standalone = await createWorld({
    ...options(undefined, (...args) => referenceSteps.push(args)), rendererFactory,
  });
  t.after(standalone.dispose);
  batched.render(0);
  const cameraUpdates = t.mock.method(camera, 'lookAt').mock;
  const intervals = [
    { dt: .08, input: { forward: 1, yawDelta: .01 } },
    { dt: .03, input: { forward: 1, jump: true } },
  ];
  const steps = [];
  runActorFrame(intervals, (...step) => steps.push(step));
  assert.equal(steps.length, 3);
  updates.length = 0;
  now += 110;
  for (const [index, [dt, input]] of steps.entries()) {
    const final = index === steps.length - 1;
    batched.update(dt, input, true, now, final);
    standalone.update(dt, input, true, now);
    assert.deepEqual(batched.getMapPose(), standalone.getMapPose());
    assert.equal(cameraUpdates.callCount(), Number(final));
    assert.equal(updates.length, Number(final));
  }
  assert.ok(walkSteps.length > 1);
  assert.deepEqual(walkSteps, referenceSteps);
  assert.equal(batched.getIntersectionSignalTime(), standalone.getIntersectionSignalTime());
  assert.deepEqual(batched.getNpcStates(), standalone.getNpcStates());
  assert.deepEqual(batched.getRideDisplay(), standalone.getRideDisplay());
  assert.equal(updates[0].z, batched.getMapPose().z);
  now += 110;
  batched.update(.03, { yawDelta: .03 });
  assert.equal(cameraUpdates.callCount(), 2);
  assert.equal(updates.length, 2);

  const first = { id: 'wp3b-peer-a', root: new Object3D() };
  const second = { id: 'wp3b-peer-b', root: new Object3D() };
  let actors = [first, second];
  batched.attachFriends(() => ({ actors: () => actors, frame() {}, dispose() {} }));
  assert.equal(batched.setStreetPeerPresentation(first.id, {}), true);
  assert.equal(batched.setStreetPeerPresentation(second.id, {}), true);
  const peerMaps = [];
  const set = Map.prototype.set;
  const spy = t.mock.method(Map.prototype, 'set', function (id, value) {
    if (id === second.id && value === second) peerMaps.push(this);
    return set.call(this, id, value);
  });
  try {
    batched.render(now);
    actors = [second];
    batched.render(now + 1);
  } finally {
    spy.mock.restore();
  }
  assert.equal(peerMaps.length, 2);
  assert.equal(peerMaps[0], peerMaps[1]);
  assert.equal(peerMaps[1].has(first.id), false);
  assert.equal(batched.removeStreetPeerPresentation(first.id), false);
});

async function createActorTestWorld(t, options = {}) {
  const terrain = { size: 256, resolution: 17, heights: Array(289).fill(10) };
  const road = (id, x, z0, z1) => ({
    id, kind: 'residential', width: 12, walkable: true, points: [[x, 10, z0], [x, 10, z1]],
  });
  const world = await createWorld({
    canvas: { style: {}, ownerDocument: { defaultView: { innerWidth: 800, innerHeight: 600 } } },
    rendererFactory, budgetNpcCorridorWidths: false, useSlicedPipeline: false,
    sourceModelFactory: options => createSourceModelKit({
      ...options, loadModels: async () => ({ catalog: { models: [], sites: [] }, dispose() {} }),
    }),
    visualDetails: { streamingRenderDetails: true },
    manifest: {
      schemaVersion: 1, chunkSize: 256, start: { x: 44, z: 60 },
      chunks: {
        '0_0': { key: '0_0', ix: 0, iz: 0, terrain, roads: [
          road(101, 44, 12, 110), road(102, 105, 44, 120), road(103, 180, 44, 120),
        ] },
        '16_0': { key: '16_0', ix: 16, iz: 0, terrain },
      },
    },
    ...options,
  });
  t.after(world.dispose);
  return world;
}

function setupActorTestDocument(t) {
  const drawing = new Proxy({}, { get: () => () => ({ addColorStop() {} }) });
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'document');
  globalThis.document = { createElement: () => ({ getContext: () => drawing }) };
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'document', descriptor);
    else delete globalThis.document;
  });
}

test('production actor grid follows NPCs across cells and clears retired and disposed entries', async t => {
  setupActorTestDocument(t);
  let scene;
  const world = await createActorTestWorld(t, {
    rendererFactory: () => ({ ...rendererFactory(), render(value) { scene = value; } }),
  });
  const idsIn = world.debug.inspectActorSpatialGrid;
  const all = bounds(-256, -256, 4608, 512);
  const square = ({ x, z }) => {
    const x0 = Math.floor(x / 16) * 16, z0 = Math.floor(z / 16) * 16;
    return bounds(x0, z0, x0 + 16 - 1e-8, z0 + 16 - 1e-8);
  };
  const initial = world.getNpcStates();
  assert.ok(initial.length >= 3);
  assert.deepEqual(idsIn(all), initial.map(npc => npc.id));
  let crossed = false;
  for (let frame = 0; frame < 240 && !crossed; frame++) {
    world.update(.05);
    for (const [index, npc] of world.getNpcStates().entries()) {
      const oldCell = square(initial[index]), newCell = square(npc);
      if (oldCell.minX === newCell.minX && oldCell.minZ === newCell.minZ) continue;
      assert.ok(idsIn(newCell).includes(npc.id));
      assert.ok(!idsIn(oldCell).includes(npc.id));
      crossed = true;
    }
  }
  assert.ok(crossed, 'fixture must exercise an authoritative cell crossing');
  world.render();
  const npcRigPool = world.debug.getRoomTestContext().npcRigPool ?? scene;
  const position = npcRigPool.getObjectByName('block-person-npc').position;
  const original = position.clone();
  const [movedId] = idsIn(bounds(original.x, original.z));
  assert.ok(movedId);
  position.set(240, original.y, 240);
  assert.deepEqual(idsIn(bounds(240, 240)), [movedId]);
  assert.deepEqual(idsIn(bounds(original.x, original.z)), []);
  position.copy(original);
  assert.deepEqual(idsIn(bounds(original.x, original.z)), [movedId]);
  assert.equal(await world.restore({ x: 4140, z: 60 }), true);
  assert.deepEqual(world.getNpcStates(), []);
  position.set(240, original.y, 240);
  assert.deepEqual(idsIn(all), []);
  assert.equal(await world.restore({ x: 44, z: 60 }), true);
  world.update(0);
  assert.ok(idsIn(all).length > 0, 'dispose must start with a populated grid');
  world.dispose();
  assert.deepEqual(idsIn(all), []);
});

test('production indexed and full-scan interaction and avoidance agree', async t => {
  setupActorTestDocument(t);
  const indexed = await createActorTestWorld(t);
  const scanned = await createActorTestWorld(t, { actorSpatialGridEnabled: false });
  const target = indexed.getNpcStates().find(npc => npc.pathId === 101);
  const yaw = target.direction === 1 ? 0 : Math.PI;
  for (const world of [indexed, scanned]) {
    assert.equal(await world.restore({ x: target.x, z: target.z + target.direction * 2.5, yaw }), true);
    assert.equal(world.getInteractionCandidate()?.id, target.id);
    assert.equal(world.interact().npcId, target.id);
  }
  let blockedByActor = false;
  for (let frame = 0; frame < 85; frame++) {
    if (frame === 12) indexed.debug.actorSpatialGridEnabled = false;
    if (frame === 17) indexed.debug.actorSpatialGridEnabled = true;
    for (const world of [indexed, scanned]) world.update(1 / 60, { forward: 1 });
    assert.deepEqual(indexed.getMapPose(), scanned.getMapPose());
    assert.deepEqual(indexed.getNpcStates(), scanned.getNpcStates());
    assert.deepEqual(indexed.getInteractionCandidate(), scanned.getInteractionCandidate());
    blockedByActor ||= indexed.getState().blocked?.code === 'actor-collision';
  }
  assert.ok(blockedByActor, JSON.stringify({
    player: indexed.getMapPose(), blocked: indexed.getState().blocked, target,
  }));
});

test('production visual staggering preserves smooth movement and forces a camera-cut refresh', async t => {
  setupActorTestDocument(t);
  let scene;
  const world = await createActorTestWorld(t, {
    rendererFactory: () => ({ ...rendererFactory(), render(value) { scene = value; } }),
  });
  world.update(1 / 60);
  world.render();
  const actors = [];
  const npcRigPool = world.debug.getRoomTestContext().npcRigPool ?? scene;
  npcRigPool.traverse(root => {
    if (root.name !== 'block-person-npc') return;
    const distance = Math.hypot(root.position.x - 44, root.position.z - 60);
    actors.push({ root, distance, pose: t.mock.method(root.children[0].rotation, 'set').mock });
  });
  assert.ok(actors.some(actor => actor.distance <= 35));
  assert.ok(actors.some(actor => actor.distance > 35 && actor.distance <= 100));
  assert.ok(actors.some(actor => actor.distance > 100));
  let movedWithoutPose = false;
  for (let frame = 0; frame < 60; frame++) {
    const before = actors.map(({ root, pose }) => [root.position.clone(), pose.callCount()]);
    world.update(1 / 60);
    movedWithoutPose ||= actors.some(({ root, pose }, index) =>
      !root.position.equals(before[index][0]) && pose.callCount() === before[index][1]);
  }
  assert.ok(movedWithoutPose, 'authoritative position must advance on skipped visual frames');
  for (const { distance, pose } of actors) {
    assert.equal(pose.callCount(), distance <= 35 ? 60 : distance <= 100 ? 15 : 5);
  }
  const counts = actors.map(({ pose }) => pose.callCount());
  world.update(.005, { yawDelta: Math.PI / 2 }, true, 100, false);
  world.update(.005, {}, true, 100, true);
  assert.deepEqual(actors.map(({ pose }) => pose.callCount()), counts.map(count => count + 1));
  for (let s = 0; s < 8; s++) world.update(.005, { forceImmediate: true }, true, 100, s === 7);
  assert.deepEqual(actors.map(({ pose }) => pose.callCount()), counts.map(count => count + 2));
});

test('contact shadows upload only changed slots and preserve pending ranges through stationary frames', t => {
  const root = new Group(), playerRoot = new Object3D(), bikeRoot = new Object3D();
  playerRoot.visible = bikeRoot.visible = false;
  const shadows = createContactShadows(root, 4);
  t.after(shadows.dispose);
  const frame = {
    npcs: [], player: { groundY: 0 }, playerRoot, bikeRoot,
    traffic: { forEachContact(visit) { visit(1, 0, 0, 0, 1, 2); visit(5, 0, 0, 0, 1, length); } },
    surfaceAt: (x, z, y) => y, time: 'day', weather: 'clear', sunIntensity: 2,
  };
  let length = 2;
  const mesh = root.getObjectByName('contact-shadow-movers');
  const matrices = mesh.instanceMatrix;
  const writes = t.mock.method(mesh, 'setMatrixAt').mock;
  shadows.sync(frame);
  assert.deepEqual(matrices.updateRanges, [{ start: 0, count: 32 }]);
  assert.equal(writes.callCount(), 2);
  matrices.onUploadCallback();
  const version = matrices.version;
  shadows.sync(frame);
  assert.equal(writes.callCount(), 2);
  assert.equal(matrices.version, version);
  assert.deepEqual(matrices.updateRanges, []);
  length = 3;
  shadows.sync(frame);
  assert.equal(writes.callCount(), 3);
  assert.deepEqual(matrices.updateRanges, [{ start: 16, count: 16 }]);
  shadows.sync(frame);
  assert.equal(writes.callCount(), 3);
  assert.deepEqual(matrices.updateRanges, [{ start: 16, count: 16 }]);
});

test('street lights skip daylight and reuse one bounded decal batch on movement and ties', t => {
  let surfaceReads = 0;
  const lighting = createEnvironmentLighting(new Group(), {
    sampleSurface(x, z, reference) { surfaceReads++; return reference; },
  });
  t.after(lighting.dispose);
  const emitters = ['f', 'e', 'd', 'c', 'b', 'a'].map((id, index) => ({
    id, x: index < 2 ? 20 : 2, y: 3, z: 0, range: 30, color: 0xffffff, intensity: 4,
  }));
  emitters.filter = emitters.sort = emitters.slice = () => assert.fail('selection must use the reusable ranking');
  let reads = 0;
  const fastPath = new Proxy(emitters, { get(target, key) { reads++; return Reflect.get(target, key); } });
  lighting.update({ x: 0, z: 0 }, fastPath);
  assert.equal(reads, 0);
  const [mesh] = lighting.root.children;
  assert.equal(lighting.root.children.length, 1);
  lighting.root.traverse(object => assert.ok(!object.isPointLight));
  assert.ok(mesh.isInstancedMesh);
  assert.equal(mesh.instanceMatrix.count, 256);
  lighting.setTime('night');
  lighting.update({ x: 0, z: 0 }, fastPath);
  assert.deepEqual(lighting.evidence().selected.map(e => e.id), ['a', 'b', 'c', 'd', 'e', 'f']);
  assert.equal(lighting.evidence().visible, emitters.length);
  assert.equal(lighting.evidence().drawCalls, 1);
  const sampled = surfaceReads;
  const matrixVersion = mesh.instanceMatrix.version;
  assert.ok(sampled > 0);
  reads = 0;
  lighting.update({ x: 1, z: 0 }, fastPath);
  assert.equal(reads, 1, 'small motion should only check emitter count');
  assert.equal(mesh.instanceMatrix.version, matrixVersion);
  lighting.update({ x: 20, z: 0 }, fastPath);
  assert.deepEqual(lighting.evidence().selected.map(e => e.id), ['e', 'f', 'a', 'b', 'c', 'd']);
  assert.equal(surfaceReads, sampled, 'ranking changes should reuse fitted receivers');
  assert.deepEqual(lighting.root.children, [mesh]);
  lighting.setLightingSample({ time: 'day', glow: { lamp: 0 } });
  reads = 0;
  lighting.update({ x: 0, z: 0 }, fastPath);
  assert.equal(reads, 0);
  assert.equal(lighting.evidence().visible, 0);
});
