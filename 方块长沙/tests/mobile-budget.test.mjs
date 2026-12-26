import assert from 'node:assert/strict';
import test from 'node:test';
import {ACTIVITY_MODES, createActivityCoordinator} from '../src/activity-coordinator.mjs';
import {createMobileMemoryGovernor, detectMobileRenderProfile} from '../src/world-render-policy.mjs';

const MIB = 1024 ** 2;
const modes = ['walk', 'indoor', 'fishing', 'driving', 'driver_job', 'passenger', 'test_drive', 'delivery', 'carpool'];
const exclusiveActions = ['shortcut', 'quick_travel', 'load_save', 'board', 'swap_vehicle', 'switch_network'];

test('each activity owns the main slot until exit and leaves the phone available', () => {
  assert.deepEqual(ACTIVITY_MODES, modes);
  for (const mode of modes) {
    const changes = [];
    const coordinator = createActivityCoordinator({onChange: (snapshot, meta) => changes.push([snapshot, meta])});
    const initial = coordinator.getSnapshot();
    const meta = {assetKey: 'car-1'};
    assert.equal(coordinator.enter(mode, meta).ok, true);
    const active = coordinator.getSnapshot();
    assert.equal(active.mode, mode);
    assert.equal(active.generation, Number(mode !== 'walk'));
    if (mode !== 'walk') assert.deepEqual(changes, [[active, meta]]);
    for (const next of modes.slice(1)) {
      assert.equal(coordinator.canEnter(next), mode === 'walk');
      if (mode !== 'walk') {
        assert.deepEqual(coordinator.enter(next), {ok: false, reason: next === mode ? 'already_active' : 'activity_busy'});
      }
    }
    for (const action of exclusiveActions) {
      assert.deepEqual(coordinator.guardAction(action), mode === 'walk' ? {ok: true} : {ok: false, reason: 'activity_busy'});
    }
    assert.equal(coordinator.guardAction('phone').ok, true);
    assert.equal(coordinator.guardAction('exit').ok, true);
    assert.deepEqual(coordinator.getSnapshot(), active);
    const wrongMode = mode === 'walk' ? 'fishing' : 'walk';
    assert.deepEqual(coordinator.exit(wrongMode), {ok: false, reason: 'mode_mismatch'});
    assert.equal(coordinator.exit(mode).snapshot.mode, 'walk');
    assert.equal(coordinator.isCurrent(initial.generation, initial.sessionId), mode === 'walk');
  }
  assert.throws(() => createActivityCoordinator({initialMode: 'phone'}), RangeError);
  assert.equal(createActivityCoordinator().enter('phone').reason, 'unknown_mode');
});

test('generation and session both fence callbacks, including re-entry and disposal', () => {
  const coordinator = createActivityCoordinator({initialMode: 'fishing'});
  const first = coordinator.getSnapshot();
  assert.equal(coordinator.isCurrent(first.generation, first.sessionId), true);
  const otherWorld = createActivityCoordinator({initialMode: 'fishing'}).getSnapshot();
  assert.equal(coordinator.isCurrent(otherWorld.generation, otherWorld.sessionId), false);
  coordinator.exit('fishing');
  const next = coordinator.enter('fishing').snapshot;
  assert.equal(next.generation, first.generation + 2);
  assert.equal(coordinator.isCurrent(next.generation, first.sessionId), false);
  assert.equal(coordinator.isCurrent(first.generation, next.sessionId), false);
  assert.equal(coordinator.isCurrent(next.generation, next.sessionId), true);
  coordinator.dispose();
  assert.equal(coordinator.isCurrent(next.generation, next.sessionId), false);
  assert.equal(coordinator.enter('fishing').reason, 'disposed');
  assert.equal(coordinator.guardAction('exit').reason, 'disposed');
  assert.equal(coordinator.exit().reason, 'disposed');
});

test('settlement allows exit and locks only its repeated activity, actions and assets', () => {
  const coordinator = createActivityCoordinator();
  const delivery = coordinator.enter('delivery', {activityKey: 'order-1', assetKey: 'car-1'}).snapshot;
  assert.equal(coordinator.setSettling(true, {...delivery, actionKinds: ['confirm_delivery'], assetKeys: ['package-1']}).ok, true);
  assert.equal(coordinator.setSettling(true, delivery).reason, 'settling');
  assert.equal(coordinator.getSnapshot().settling, true);
  assert.equal(coordinator.guardAction('exit').ok, true);
  assert.equal(coordinator.exit('delivery').ok, true);
  assert.equal(coordinator.isCurrent(delivery.generation, delivery.sessionId), false);
  assert.equal(coordinator.setSettling(true, delivery).reason, 'stale_session');
  assert.equal(coordinator.guardAction('quick_travel').ok, true);
  assert.equal(coordinator.guardAction('swap_vehicle', {assetKey: 'car-1'}).reason, 'settling');
  assert.equal(coordinator.guardAction('board', {assetKey: 'package-1'}).reason, 'settling');
  assert.equal(coordinator.guardAction('swap_vehicle', {assetKey: 'car-2'}).ok, true);
  assert.equal(coordinator.guardAction('confirm_delivery').reason, 'settling');
  assert.equal(coordinator.enter('delivery', {activityKey: 'order-1'}).reason, 'settling');
  assert.equal(coordinator.enter('delivery', {activityKey: 'order-2', assetKey: 'car-2'}).ok, true);
  coordinator.exit('delivery');
  assert.equal(coordinator.enter('driving', {assetKey: 'car-1'}).reason, 'settling');
  const fishing = coordinator.enter('fishing').snapshot;
  assert.equal(coordinator.setSettling(true, fishing).ok, true);
  assert.equal(coordinator.setSettling(false, {...delivery, generation: fishing.generation}).reason, 'stale_session');
  assert.equal(coordinator.setSettling(false, delivery).ok, true);
  assert.equal(coordinator.setSettling(false, delivery).reason, 'stale_session');
  assert.equal(coordinator.isCurrent(fishing.generation, fishing.sessionId), true);
  assert.equal(coordinator.getSnapshot().settling, true);
  assert.equal(coordinator.setSettling(false, fishing).snapshot.settling, false);
});

const normalMobile = () => detectMobileRenderProfile({isMobileUA: true, deviceMemoryGb: 8});

test('mobile profiles cover Safari, 4 GB Android, missing memory and fine-pointer touchscreen PCs', () => {
  const safari = detectMobileRenderProfile({isMobileUA: true, isAppleMobile: true, maxTouchPoints: 5, shortSidePx: 390});
  const android = detectMobileRenderProfile({isMobileUA: true, coarsePointer: true, maxTouchPoints: 5,
    shortSidePx: 412, deviceMemoryGb: 4});
  const tablet = detectMobileRenderProfile({isMobileUA: false, coarsePointer: true, maxTouchPoints: 5, shortSidePx: 820});
  assert.deepEqual(safari, normalMobile());
  assert.deepEqual(tablet, android);
  assert.deepEqual(android, {mobile: true, weak: true, quality: 'low', antialias: false, maxDpr: 1,
    maxPixels: 900_000, maxChunks: 9, geometryHighBytes: 64 * MIB, geometryLowBytes: 48 * MIB,
    textureHighBytes: 48 * MIB, textureLowBytes: 36 * MIB});
  assert.deepEqual(safari, {...android, weak: false, antialias: true, maxDpr: 2.0, maxPixels: 1_850_000, maxChunks: 12,
    geometryHighBytes: 80 * MIB, geometryLowBytes: 64 * MIB});
  assert.deepEqual(detectMobileRenderProfile({isMobileUA: false, coarsePointer: false, maxTouchPoints: 10,
    shortSidePx: 800, deviceMemoryGb: 16}), {mobile: false, quality: 'high'});
});

test('geometry pressure alone evicts through its low water mark in visibility, distance and LRU order', () => {
  const governor = createMobileMemoryGovernor(normalMobile());
  const chunks = [
    {key: 'pinned', geometryBytes: 58 * MIB},
    {key: 'hidden-old', geometryBytes: 10 * MIB, distance: 80, lastUsed: 1},
    {key: 'hidden-new', geometryBytes: 10 * MIB, distance: 80, lastUsed: 2},
    {key: 'visible', geometryBytes: 4 * MIB, distance: 200, visible: true},
    {key: 'hidden-near', geometryBytes: 2 * MIB, distance: 20},
  ];
  const plan = governor.planEviction({chunks, pinnedKeys: new Set(['pinned'])});
  assert.equal(plan.stopPrefetch, true);
  assert.deepEqual(plan.evictKeys, ['hidden-old', 'hidden-new']);
  assert.deepEqual(plan.remaining, {chunks: 3, geometryBytes: 64 * MIB, textureBytes: 0});
  assert.equal(plan.blocked, false);
  // The real snapshot may reflect only part of the plan on the next call.
  assert.deepEqual(governor.planEviction({chunks: chunks.filter(chunk => chunk.key !== 'hidden-old'),
    pinnedKeys: new Set(['pinned'])}).evictKeys, ['hidden-new']);
  assert.equal(governor.planEviction({chunks: chunks.filter(chunk => !plan.evictKeys.includes(chunk.key))}).stopPrefetch, false);
});

test('texture pressure alone reclaims cold resources first and pins all required allocations', () => {
  const governor = createMobileMemoryGovernor(normalMobile());
  const pinnedKeys = new Set(['standing', 'door-return', 'owner', 'resident-display']);
  const plan = governor.planEviction({pinnedKeys,
    fixedBytes: {textureBytes: 4 * MIB},
    reclaimable: [{key: 'resident-display', textureBytes: 4 * MIB}, {key: 'cold-pool', textureBytes: 12 * MIB}],
    chunks: [{key: 'standing', textureBytes: 12 * MIB}, {key: 'door-return', textureBytes: 8 * MIB},
      {key: 'owner', textureBytes: 8 * MIB}, {key: 'geometry-only', geometryBytes: 8 * MIB},
      {key: 'old-display', textureBytes: 8 * MIB, visible: true}],
  });
  assert.equal(plan.stopPrefetch, true);
  assert.deepEqual(plan.releaseKeys, ['cold-pool']);
  assert.deepEqual(plan.evictKeys, ['old-display']);
  assert.equal(plan.remaining.textureBytes, 36 * MIB);
  assert.equal(plan.blocked, false);
  const pinnedOverBudget = governor.planEviction({pinnedKeys, chunks: [{key: 'owner', textureBytes: 52 * MIB}]});
  assert.equal(pinnedOverBudget.blocked, true);
  assert.deepEqual(pinnedOverBudget.evictKeys, []);
});

test('count pressure acts independently, and combined byte pressure must clear both low marks', () => {
  const governor = createMobileMemoryGovernor(normalMobile());
  const chunks = Array.from({length: 13}, (_, i) => ({key: i, distance: i}));
  const countPlan = governor.planEviction({chunks, pinnedKeys: new Set([12])});
  assert.deepEqual(countPlan.evictKeys, [11]);
  assert.equal(countPlan.remaining.chunks, 12);
  const dualPlan = governor.planEviction({fixedBytes: {geometryBytes: 64 * MIB, textureBytes: 36 * MIB},
    chunks: [{key: 'geometry', geometryBytes: 17 * MIB}, {key: 'texture', textureBytes: 13 * MIB}]});
  assert.deepEqual(dualPlan.evictKeys, ['geometry', 'texture']);
  assert.equal(dualPlan.blocked, false);
});

test('frame P95 lowers one tier per 3 s and restores one per 30 s of active stability', () => {
  const governor = createMobileMemoryGovernor(normalMobile());
  const frames = (count, interval) => {
    for (let i = 0; i < count; i++) governor.sampleFrame(interval);
    return governor.getSnapshot().tier;
  };
  assert.equal(frames(49, 60), 0);
  assert.equal(frames(1, 60), 1);
  assert.equal(governor.getSnapshot().maxDpr, 1.5);
  assert.equal(frames(50, 60), 2);
  assert.equal(governor.getSnapshot().maxDpr, 1.25);
  assert.equal(frames(599, 50), 2);
  assert.equal(frames(1, 50), 1);
  assert.equal(frames(300, 50), 1);
  governor.sampleFrame(60_000, {active: false});
  assert.equal(frames(599, 50), 1);
  assert.equal(frames(1, 50), 0);
  frames(1, 100);
  assert.equal(frames(145, 20), 0);
});

test('memory pressure interrupts the timing required for an upgrade', () => {
  const governor = createMobileMemoryGovernor(normalMobile());
  const frames = (count, interval) => {
    for (let i = 0; i < count; i++) governor.sampleFrame(interval);
  };
  frames(50, 60);
  frames(300, 50);
  governor.planEviction({fixedBytes: {textureBytes: 50 * MIB}});
  frames(600, 50);
  assert.equal(governor.getSnapshot().tier, 1);
  governor.planEviction();
  frames(300, 50);
  assert.equal(governor.getSnapshot().tier, 1);
  frames(300, 50);
  assert.equal(governor.getSnapshot().tier, 0);
});
