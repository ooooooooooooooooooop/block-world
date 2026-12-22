import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorld } from '../src/world.mjs';
import { createSourceModelKit } from '../src/source-model-sites.mjs';
import {
  ACTOR_INTERACTION_RULES,
  INTERACTION_HINT_MAX_DISTANCE,
  INTERACTION_STABILITY_RULES,
  createInteractionTargetLatch,
} from '../src/actor-interaction.mjs';
import { resolveSpawnOrientation } from '../src/spawn-presets.mjs';
import { createFrameBudgetScheduler } from '../src/frame-budget.mjs';

function testRenderer() {
  return {
    shadowMap: {},
    xr: { enabled: false },
    capabilities: { getMaxAnisotropy: () => 1 },
    state: { buffers: { depth: { getReversed: () => false } } },
    getRenderTarget: () => null,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    getClearColor: color => color.setHex(0),
    render() {},
    setRenderTarget() {},
    clearDepth() {},
    setPixelRatio() {},
    setSize() {},
    dispose() {},
  };
}

function makeCanvas() {
  return {
    style: {},
    ownerDocument: { defaultView: { innerWidth: 1280, innerHeight: 800 } },
    width: 1280,
    height: 800,
  };
}

function installMockDocument(t) {
  const prev = globalThis.document;
  const gradient = { addColorStop() {} };
  const drawing = new Proxy({}, { get: (obj, key) => obj[key] ?? (() => gradient) });
  globalThis.document = { createElement: () => ({ getContext: () => drawing }) };
  t.after(() => {
    if (prev === undefined) delete globalThis.document;
    else globalThis.document = prev;
  });
}

function makeFlatWorld(t, { start = { x: 40, z: 40 }, buildings = [], furniture = [], roads = [], frameScheduler = null, onWalkStep } = {}) {
  installMockDocument(t);
  const terrain = { size: 128, resolution: 17, heights: Array(289).fill(10) };
  const tile = {
    key: '0_0',
    ix: 0,
    iz: 0,
    terrain,
    roads: roads.length ? roads : [{ id: 1, kind: 'residential', width: 14, walkable: true, points: [[40, 10, 4], [40, 10, 120]] }],
    buildings,
    furniture,
  };
  const manifest = {
    schemaVersion: 1,
    chunkSize: 128,
    start,
    chunks: { '0_0': tile },
  };
  const sourceModelFactory = options => createSourceModelKit({
    ...options,
    loadModels: async () => ({ catalog: { models: [], sites: [] }, dispose() {} }),
  });
  return createWorld({
    canvas: makeCanvas(),
    manifest,
    rendererFactory: testRenderer,
    sourceModelFactory,
    ...(frameScheduler ? { frameScheduler } : {}),
    ...(onWalkStep ? { onWalkStep } : {}),
  });
}

function makeBoxBuilding(id, cx, cz, halfW, halfD, baseY = 10, height = 6) {
  return {
    id,
    kind: 'building',
    baseY,
    height,
    polygon: [
      [cx - halfW, cz - halfD],
      [cx + halfW, cz - halfD],
      [cx + halfW, cz + halfD],
      [cx - halfW, cz + halfD],
    ],
  };
}

test('R10-B: getTravelState exposes null remainingMeters when idle, targetId when active, and rejects stale routes', async t => {
  const world = await makeFlatWorld(t, { start: { x: 40, z: 40 } });
  t.after(world.dispose);

  const idle = world.getTravelState();
  assert.equal(idle.phase, 'idle');
  assert.equal(idle.remainingMeters, null, 'idle remainingMeters must be null');
  assert.equal(idle.estimatedSeconds, null, 'idle estimatedSeconds must be null');
  assert.equal(idle.targetId, null);

  world.setRoute({
    reachable: true,
    targetId: 'delivery:wuyi-milk-tea',
    points: [{ x: 40, y: 10, z: 40 }, { x: 40, y: 10, z: 75 }],
  });
  const active = world.getTravelState();
  assert.equal(active.phase, 'ready');
  assert.equal(active.targetId, 'delivery:wuyi-milk-tea');
  assert.ok(Math.abs(active.remainingMeters - 35) < 0.2);

  // Stale route with older travelVersion must not overwrite the newer target
  world.setRoute({
    reachable: true,
    targetId: 'stale-old-target',
    travelVersion: 0,
    points: [{ x: 40, y: 10, z: 40 }, { x: 40, y: 10, z: 50 }],
  });
  assert.equal(world.getTravelState().targetId, 'delivery:wuyi-milk-tea', 'stale route must not overwrite active target');
});

test('R10-B: auto-walk stops cleanly within 8s with structured recoveryActions when completely boxed, and manual input takes over on same frame', async t => {
  // Wall directly across the road at z = 44 blocking progress from z = 40 to z = 70
  const wall = makeBoxBuilding('blocker-wall', 40, 44, 18, 1.2);
  const world = await makeFlatWorld(t, { start: { x: 40, z: 40 }, buildings: [wall] });
  t.after(world.dispose);

  world.setRoute({
    reachable: true,
    targetId: 'poi:blocked-dest',
    points: [{ x: 40, y: 10, z: 40 }, { x: 40, y: 10, z: 70 }],
  });
  world.setAutoWalk(true);
  assert.equal(world.getTravelState().autoWalk, true);

  let elapsed = 0;
  for (let i = 0; i < 160 && world.getTravelState().autoWalk; i++) {
    world.update(0.05, {}, false);
    elapsed += 0.05;
  }
  const stopped = world.getTravelState();
  assert.equal(stopped.autoWalk, false, 'auto-walk must stop when completely blocked');
  assert.ok(elapsed <= 8.05, `auto-walk must fail cleanly within 8s (took ${elapsed.toFixed(2)}s)`);
  assert.ok(stopped.blocked && typeof stopped.blocked.code === 'string', 'blocked.code must be populated');
  assert.equal(stopped.blocked.recoverable, true);
  assert.ok(Array.isArray(stopped.blocked.recoveryActions) && stopped.blocked.recoveryActions.includes('recover-nearby'));
  assert.ok(stopped.blocked.lastReachablePoint && Number.isFinite(stopped.blocked.lastReachablePoint.x));

  // Verify instant same-frame manual takeover
  world.setRoute({
    reachable: true,
    targetId: 'poi:manual-takeover',
    points: [{ x: 40, y: 10, z: 40 }, { x: 40, y: 10, z: 70 }],
  });
  world.setAutoWalk(true);
  assert.equal(world.getTravelState().autoWalk, true);
  world.update(0.05, { forward: -1 }, false);
  assert.equal(world.getTravelState().autoWalk, false, 'manual input must take over on the exact same frame');
});

test('R10-B: recoverNearby does not falsely return already-safe in a tight 1.5m pocket and guarantees >=3m continuous exit', async t => {
  // Build a tight 1.8m x 1.8m pocket around (40, 40) where 0.65m is walkable in one direction
  // (which previously caused a false already-safe!) but NO 3.0m continuous exit exists inside.
  const pocketWalls = [
    makeBoxBuilding('pocket-n', 40, 38.2, 2.8, 0.5),
    makeBoxBuilding('pocket-s', 40, 41.8, 2.8, 0.5),
    makeBoxBuilding('pocket-w', 38.2, 40, 0.5, 2.8),
    makeBoxBuilding('pocket-e', 41.8, 40, 0.5, 2.8),
  ];
  let walkStepCount = 0;
  const world = await makeFlatWorld(t, {
    start: { x: 40, z: 40 },
    buildings: pocketWalls,
    onWalkStep: () => { walkStepCount++; },
  });
  t.after(world.dispose);

  assert.equal(Object.keys(world).includes('recoverNearby'), false, 'recoverNearby must stay non-enumerable');

  const distBefore = world.getState().distanceWalked;
  const result = world.recoverNearby();
  assert.equal(result.ok, true, 'recoverNearby should escape the cramped pocket to open ground');
  assert.equal(result.reason, 'recovered', 'must NOT falsely return already-safe when trapped in a <3m pocket');
  assert.ok(result.movedMeters > 0.5 && result.movedMeters <= 18);
  assert.ok(result.continuousExitMeters >= 3.0, `expected >=3m continuous exit, got ${result.continuousExitMeters}`);
  assert.ok(result.continuousExitCount >= 1);
  assert.equal(world.getState().distanceWalked, distBefore, 'recoverNearby must never manufacture distanceWalked');
  assert.equal(walkStepCount, 0, 'recoverNearby must never fire onWalkStep');

  // Verify player can actually walk continuously after recovery
  const afterPos = world.getTravelState();
  let walked = 0;
  for (let angleIdx = 0; angleIdx < 8 && walked < 2.8; angleIdx++) {
    const yaw = (angleIdx * Math.PI * 2) / 8;
    const startX = world.getTravelState().x;
    const startZ = world.getTravelState().z;
    // Turn player to face angle and walk forward for ~1.5s
    const curYaw = world.getTravelState().yaw;
    world.update(0.05, { yawDelta: yaw - curYaw }, false);
    for (let step = 0; step < 35; step++) {
      world.update(0.05, { forward: 1 }, false);
    }
    walked = Math.hypot(world.getTravelState().x - startX, world.getTravelState().z - startZ);
  }
  assert.ok(walked >= 2.8, `player must be able to walk continuously after recovery (walked ${walked.toFixed(2)}m from ${afterPos.x.toFixed(1)},${afterPos.z.toFixed(1)})`);
});

test('R10-B: diagonal push against a wall/railing slides smoothly tangentially without freezing or tunneling', async t => {
  // Long north-south wall along x = 42 (face at x = 41.5)
  const railing = makeBoxBuilding('railing-east', 42.2, 40, 0.7, 15);
  const world = await makeFlatWorld(t, { start: { x: 40.9, z: 40 }, buildings: [railing] });
  t.after(world.dispose);

  // Player yaw = 0 faces -Z, right = +X. Push diagonally forward-right into the east wall.
  const startZ = world.getTravelState().z;
  for (let i = 0; i < 30; i++) {
    world.update(0.05, { forward: 1, right: 0.85 }, false);
  }
  const end = world.getTravelState();
  assert.ok(startZ - end.z > 1.5, `diagonal push along railing must slide tangentially along -Z (moved ${(startZ - end.z).toFixed(2)}m)`);
  assert.ok(end.x < 41.5, `player must never tunnel through railing (x=${end.x.toFixed(2)})`);
});

test('R10-B: interaction target latch holds briefly, releases past invalidation distance, and blocks through-wall holds', () => {
  const latch = createInteractionTargetLatch({
    holdDurationSec: INTERACTION_STABILITY_RULES.holdDurationSec,
    releaseRadius: INTERACTION_STABILITY_RULES.releaseRadius,
  });
  const from = { x: 0, y: 10, z: 0 };
  const npcA = { id: 'npc-a', root: { position: { x: 0, y: 10, z: -3 } } };
  let wallBlocked = false;
  const canReach = () => !wallBlocked;

  // Acquire target
  const t0 = latch.resolve({ nowSec: 1.0, from, yaw: 0, npc: npcA, canReach });
  assert.equal(t0.kind, 'npc');
  assert.equal(t0.npc, npcA);
  assert.equal(t0.latched, false);

  // Brief flicker out of fresh radius within hold window (0.2s later) keeps latched target
  npcA.root.position.z = -5.4;
  const t1 = latch.resolve({ nowSec: 1.2, from, yaw: 0, npc: null, canReach });
  assert.equal(t1.kind, 'npc');
  assert.equal(t1.latched, true);

  // Moving past releaseRadius (6.2m) invalidates immediately
  npcA.root.position.z = -6.8;
  const t2 = latch.resolve({ nowSec: 1.25, from, yaw: 0, npc: null, canReach });
  assert.equal(t2.kind, 'none');

  // Re-acquire and place a wall between player and NPC -> must drop immediately (no through-wall hold)
  npcA.root.position.z = -3.0;
  latch.resolve({ nowSec: 2.0, from, yaw: 0, npc: npcA, canReach });
  wallBlocked = true;
  const t3 = latch.resolve({ nowSec: 2.1, from, yaw: 0, npc: null, canReach });
  assert.equal(t3.kind, 'none', 'through-wall latch must be rejected immediately');
});

test('R10-B: interact() suppresses 79m-away empty hints via INTERACTION_HINT_MAX_DISTANCE cap', async t => {
  const world = await makeFlatWorld(t, { start: { x: 40, z: 40 } });
  t.after(world.dispose);
  assert.ok(INTERACTION_HINT_MAX_DISTANCE <= 24);
  const res = world.interact({ touch: false });
  assert.equal(res.found, false);
  assert.doesNotMatch(res.message ?? '', /79\s*米|8\d\s*米|90\s*米/, 'must never show 79m+ empty hint');
});

test('R10-B: WP-E frame budget handoff schedules secondary chunk mounts via frameScheduler without blocking publish', async t => {
  const scheduler = createFrameBudgetScheduler({ frameBudgetMs: 8 });
  const pump = setInterval(() => {
    scheduler.beginFrame();
    scheduler.drainBudget('chunks', { budgetMs: 20 });
  }, 5);
  t.after(() => clearInterval(pump));
  const world = await makeFlatWorld(t, { start: { x: 40, z: 40 }, frameScheduler: scheduler });
  t.after(world.dispose);
  clearInterval(pump);
  // Drain any remaining scheduled secondary mount tasks cleanly without error
  scheduler.beginFrame();
  scheduler.drainBudget('chunks', { budgetMs: 20 });
  assert.equal(world.getTravelState().loading, false);
});

test('R10-B: WP-F spawn orientation applies at Wuyi initial spawn and restore() preserves saved camera orientation', async t => {
  const wuyiSpec = resolveSpawnOrientation('wuyi', { yaw: 0, pitch: 0 });
  assert.equal(wuyiSpec.adjusted, true);
  assert.equal(wuyiSpec.preserveRestoreCamera, true);

  const world = await makeFlatWorld(t, { start: { x: 40, z: 40 } });
  t.after(world.dispose);

  const savedYaw = 1.234;
  const savedPitch = -0.15;
  const ok = await world.restore({ x: 40, y: 10, z: 40, yaw: savedYaw, pitch: savedPitch });
  assert.equal(ok, true);
  const state = world.getState();
  assert.ok(Math.abs(state.yaw - savedYaw) < 1e-6, 'restore() must preserve saved camera yaw');
  assert.ok(Math.abs(state.pitch - savedPitch) < 1e-6, 'restore() must preserve saved camera pitch');
});
