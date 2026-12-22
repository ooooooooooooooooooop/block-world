import assert from 'node:assert/strict';
import test from 'node:test';
import {
  auditSpawnZeroCostCoverage,
  DELIVERY_ROUTES,
  explainDeliveryPricing,
  getDeliveryRoute,
  SPAWN_ZERO_COST_STARTER_CANDIDATES,
} from '../src/delivery-routes.mjs';
import {createDeliveryProgress} from '../src/delivery.mjs';
import {advanceDelivery, beginDelivery, completeDelivery, createEconomyState} from '../src/economy-core.mjs';
import {openEconomyStore} from '../src/economy-store.mjs';
import {createScooterSession} from '../src/scooter-session.mjs';
import {indexedDBFixture} from './delivery-ledger.test.mjs';

const poziRoute = getDeliveryRoute('pozi-walk-starter');
const wuyiRoute = getDeliveryRoute('wuyi-walk-starter');

function walkSegment(progress, from, to, {speed = 3.4, dtMs = 50, kind = 'bike', mode = 'walk', longFrameAt = -1} = {}) {
  const dist = Math.hypot(to.x - from.x, to.z - from.z);
  const stepDist = speed * (dtMs / 1000);
  const steps = Math.max(2, Math.ceil(dist / stepDist));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = from.x + (to.x - from.x) * t;
    const y = from.y + (to.y - from.y) * t;
    const z = from.z + (to.z - from.z) * t;
    const frameDt = i === longFrameAt ? 180 : dtMs;
    progress.sample({x, y, z, mobility: {mode, speed, stopReason: null, distanceRidden: 0}}, frameDt, kind);
  }
}

function parkAt(progress, zone, {ticks = 12, dtMs = 50, kind = 'bike', mode = 'walk', residualSpeed = 0} = {}) {
  for (let i = 0; i < ticks; i++) {
    progress.sample(
      {x: zone.x, y: zone.y, z: zone.z, mobility: {mode, speed: residualSpeed, stopReason: null, distanceRidden: 0}},
      dtMs,
      kind,
    );
  }
}

function makeSessionHarness({fixture = indexedDBFixture(), route = poziRoute} = {}) {
  let state = {
    x: route.pickup.x,
    y: route.pickup.y,
    z: route.pickup.z,
    kind: 'bike',
    mobility: {mode: 'walk', vehicleKind: 'bike', speed: 0, distanceRidden: 0, stopReason: null},
    blocked: null,
    dtMs: 50,
    positionRevision: 1,
  };
  let canMoveFlag = true;
  let opSeq = 0;
  const world = {
    getState: () => state,
    getTravelState: () => state,
    getDeliveryEvidence: () => ({...state, mobility: {...state.mobility}}),
    setVehicleLoadout: () => {},
  };
  const session = createScooterSession({
    world,
    openStore: opts => openEconomyStore({...fixture, ...opts}),
    newOperationId: () => `r9a-op-${++opSeq}`,
    canMove: () => canMoveFlag,
  });
  return {
    session,
    fixture,
    setState(patch) {
      state = {...state, ...patch, mobility: {...state.mobility, ...(patch.mobility ?? {})}};
    },
    setCanMove(next) {
      canMoveFlag = next;
    },
    stepWalk(from, to, {speed = 3.4, dtMs = 50, longFrameAt = -1} = {}) {
      const dist = Math.hypot(to.x - from.x, to.z - from.z);
      const steps = Math.max(2, Math.ceil(dist / (speed * (dtMs / 1000))));
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        state = {
          ...state,
          x: from.x + (to.x - from.x) * t,
          y: from.y + (to.y - from.y) * t,
          z: from.z + (to.z - from.z) * t,
          dtMs: i === longFrameAt ? 160 : dtMs,
          mobility: {...state.mobility, mode: 'walk', speed},
        };
        session.sampleDelivery();
      }
    },
    stepPark(zone, {ticks = 12, dtMs = 50, residualSpeed = 0} = {}) {
      for (let i = 0; i < ticks; i++) {
        state = {
          ...state,
          x: zone.x,
          y: zone.y,
          z: zone.z,
          dtMs,
          mobility: {...state.mobility, mode: 'walk', speed: residualSpeed},
        };
        session.sampleDelivery();
      }
    },
  };
}

test('Pozi starter: sprinting on foot (RUN_SPEED=6.4 m/s with default bike kind) and long frames still reach 0m settlement without leaving zone', () => {
  const ledger = {getRoute: id => getDeliveryRoute(id)};
  const began = beginDelivery(createEconomyState(), {operationId: 'pozi-sprint', routeId: poziRoute.routeId}, ledger);
  assert.ok(began.ok, began.code);
  const progress = createDeliveryProgress(poziRoute, began.snapshot.delivery);
  Object.assign(ledger, {verifyCheckpoint: progress.verifyCheckpoint, canComplete: progress.canComplete});

  // Sprint at 6.4 m/s (world.mjs passes kind='bike' while mobility.mode='walk') with a 180ms long frame mid-way.
  walkSegment(progress, poziRoute.pickup, poziRoute.checkpoints[0], {speed: 6.4, dtMs: 50, kind: 'bike', longFrameAt: 10});
  const midPending = progress.getAdvanceInput();
  assert.equal(midPending?.checkpointId, 'mid-street');
  let adv = advanceDelivery(began.snapshot, midPending, ledger);
  assert.ok(adv.ok, adv.code);
  assert.ok(progress.acknowledge(adv.snapshot.delivery));

  walkSegment(progress, poziRoute.checkpoints[0], poziRoute.checkpoints[1], {speed: 6.4, dtMs: 50, kind: 'bike', longFrameAt: 15});
  const endPending = progress.getAdvanceInput();
  assert.equal(endPending?.checkpointId, 'handoff');
  adv = advanceDelivery(adv.snapshot, endPending, ledger);
  assert.ok(adv.ok, adv.code);
  assert.ok(progress.acknowledge(adv.snapshot.delivery));

  // Even with residual vehicle speed > STOP_SPEED while on foot, actual frame displacement is 0 so parking completes.
  parkAt(progress, poziRoute.checkpoints[1], {ticks: 12, dtMs: 50, kind: 'bike', residualSpeed: 0.8});
  assert.equal(progress.getStageState().deliveryStage, 'ready');
  const complete = progress.getCompleteInput();
  assert.ok(complete);
  const paid = completeDelivery(adv.snapshot, complete, ledger);
  assert.ok(paid.ok, paid.code);
  assert.equal(paid.snapshot.balance, poziRoute.reward);
});

test('Late mid-street ack arriving after player is already stationary at 0m handoff queues final checkpoint without leaving zone', () => {
  const ledger = {getRoute: id => getDeliveryRoute(id)};
  const began = beginDelivery(createEconomyState(), {operationId: 'pozi-late-ack', routeId: poziRoute.routeId}, ledger);
  assert.ok(began.ok, began.code);
  const progress = createDeliveryProgress(poziRoute, began.snapshot.delivery);
  Object.assign(ledger, {verifyCheckpoint: progress.verifyCheckpoint, canComplete: progress.canComplete});

  // Walk past mid-street and keep walking all the way to handoff BEFORE mid-street ack resolves.
  walkSegment(progress, poziRoute.pickup, poziRoute.checkpoints[0], {speed: 3.4, dtMs: 50});
  const midPending = progress.getAdvanceInput();
  assert.equal(midPending?.checkpointId, 'mid-street');
  walkSegment(progress, poziRoute.checkpoints[0], poziRoute.checkpoints[1], {speed: 3.4, dtMs: 50});
  // Player stops stationary at 0m handoff while mid-street ack is still in flight.
  parkAt(progress, poziRoute.checkpoints[1], {ticks: 12, dtMs: 50});
  assert.equal(progress.getStageState().deliveryStage, 'awaiting-ack');

  // Now the late mid-street ack finally lands.
  let adv = advanceDelivery(began.snapshot, midPending, ledger);
  assert.ok(adv.ok, adv.code);
  assert.ok(progress.acknowledge(adv.snapshot.delivery));

  // Without moving or exiting the zone, handoff is immediately queued!
  const endPending = progress.getAdvanceInput();
  assert.equal(endPending?.checkpointId, 'handoff');
  adv = advanceDelivery(adv.snapshot, endPending, ledger);
  assert.ok(adv.ok, adv.code);
  assert.ok(progress.acknowledge(adv.snapshot.delivery));

  // Player was already parked at 0m during the ack wait, so ready immediately.
  assert.equal(progress.getStageState().deliveryStage, 'ready');
  const complete = progress.getCompleteInput();
  assert.ok(complete);
  const paid = completeDelivery(adv.snapshot, complete, ledger);
  assert.ok(paid.ok, paid.code);
  assert.equal(paid.snapshot.balance, poziRoute.reward);
});

test('Opening phone / background blur (resetMotion) and reload at 0m recover cleanly, while teleport (resetPosition) still blocks stationary settle', async () => {
  const fixture = indexedDBFixture();
  const h = makeSessionHarness({fixture, route: poziRoute});
  await h.session.initialize();
  assert.equal(h.session.view().deliveryStage, 'idle');

  const beginRes = await h.session.beginDelivery(poziRoute.routeId);
  assert.ok(beginRes.ok, beginRes.code);
  assert.equal(h.session.view().deliveryStage, 'enroute');

  // Walk to mid-street and commit.
  h.stepWalk(poziRoute.pickup, poziRoute.checkpoints[0], {speed: 4.0});
  assert.equal(h.session.view().advancePending, true);
  assert.equal(h.session.view().deliveryStage, 'awaiting-ack');
  const midAdv = await h.session.advanceDelivery();
  assert.ok(midAdv.ok, midAdv.code);

  // Walk to handoff and simulate opening phone right before advanceDelivery runs.
  h.stepWalk(poziRoute.checkpoints[0], poziRoute.checkpoints[1], {speed: 4.0});
  h.setCanMove(false);
  h.session.resetMotion(); // Phone opened -> calls pause(), NOT destructive reset().
  assert.equal(h.session.view().reason, 'input_blocked');

  // Close phone while still standing at 0m handoff (no need to exit zone!).
  assert.equal(h.session.advanceDelivery(), undefined);
  h.setCanMove(true);
  assert.equal(h.session.view().reason, 'checkpoint_ack_pending');
  const endAdv = await h.session.advanceDelivery();
  assert.ok(endAdv.ok, endAdv.code);
  assert.equal(h.session.view().deliveryStage, 'parking');
  assert.equal(h.session.view().reason, 'park_stabilizing');

  // Stand still for 600ms (1 anchor tick after pause + 12 x 50ms = 600ms) -> becomes ready.
  h.stepPark(poziRoute.checkpoints[1], {ticks: 13, dtMs: 50});
  const readyView = h.session.view();
  assert.equal(readyView.deliveryStage, 'ready');
  assert.equal(readyView.canComplete, true);
  assert.equal(readyView.parkProgress, 1);
  assert.deepEqual(readyView.remaining, {distanceMeters: 0, timeMs: 0, checkpoints: 0});

  // Simulate reload (new session over same persisted IndexedDB fixture) at 0m handoff.
  h.session.dispose();
  const reloaded = makeSessionHarness({fixture, route: poziRoute});
  reloaded.setState({x: poziRoute.checkpoints[1].x, y: poziRoute.checkpoints[1].y, z: poziRoute.checkpoints[1].z});
  await reloaded.session.initialize();
  reloaded.stepPark(poziRoute.checkpoints[1], {ticks: 13, dtMs: 50});
  assert.equal(reloaded.session.view().canComplete, true);
  assert.equal(reloaded.session.view().deliveryStage, 'ready');

  // Genuine teleport (resetPosition) must still reject stationary completion.
  reloaded.session.resetPosition();
  reloaded.stepPark(poziRoute.checkpoints[1], {ticks: 12, dtMs: 50});
  assert.equal(reloaded.session.view().canComplete, false);
  assert.equal(reloaded.session.view().reason, 'motion_reset');
  reloaded.session.dispose();
});

test('Concurrent completeDelivery (double-click / E + button), aborted tx retry, and reload settle atomically once', async () => {
  const fixture = indexedDBFixture();
  const h = makeSessionHarness({fixture, route: poziRoute});
  await h.session.initialize();
  assert.ok((await h.session.beginDelivery(poziRoute.routeId)).ok);

  h.stepWalk(poziRoute.pickup, poziRoute.checkpoints[0], {speed: 3.4});
  assert.ok((await h.session.advanceDelivery()).ok);
  h.stepWalk(poziRoute.checkpoints[0], poziRoute.checkpoints[1], {speed: 3.4});
  // Intentionally do NOT call advanceDelivery() before parking; completeDelivery() should flush final pending ack.
  h.stepPark(poziRoute.checkpoints[1], {ticks: 12, dtMs: 50});

  // First attempt fails on transaction abort -> balance stays 0, retry succeeds.
  fixture.beforeCommit(tx => tx.abort());
  const aborted = await h.session.completeDelivery();
  assert.equal(aborted.ok, false);
  assert.equal(fixture.committed().balance, 0);

  // Concurrent E-key + button double-click settle only once.
  const [r1, r2] = await Promise.all([h.session.completeDelivery(), h.session.completeDelivery()]);
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  assert.equal(r1, r2); // serialized dedupe returns the same promise

  // Subsequent click after completion is rejected as duplicate_settlement.
  const r3 = await h.session.completeDelivery();
  assert.equal(r3.ok, false);
  assert.equal(r3.code, 'duplicate_settlement');

  const committed = fixture.committed();
  assert.equal(committed.balance, poziRoute.reward);
  assert.equal(committed.ledger.filter(e => e.kind === 'delivery').length, 1);
  assert.equal(h.session.view().deliveryStage, 'completed');
  assert.equal(h.session.view().parkProgress, 1);
  h.session.dispose();

  // Reopen after refresh -> balance and ledger stay exact, cannot re-settle.
  const reopened = makeSessionHarness({fixture, route: poziRoute});
  await reopened.session.initialize();
  assert.equal(reopened.session.view().deliveryStage, 'completed');
  assert.equal((await reopened.session.completeDelivery()).code, 'duplicate_settlement');
  assert.equal(fixture.committed().balance, poziRoute.reward);
  assert.equal(fixture.committed().ledger.filter(e => e.kind === 'delivery').length, 1);
  reopened.session.dispose();
});

test('Skipping checkpoints and stationary distance farming are rejected; all 12 routes have consistent shortest-path thresholds', () => {
  // All 12 active routes: shortest cut-corner path >= minRideDistance (never forces circling to pad distance).
  for (const r of DELIVERY_ROUTES) {
    const pts = [r.pickup, ...r.checkpoints];
    let minCut = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const d = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z);
      minCut += Math.max(0, d - pts[i].radius - pts[i + 1].radius);
    }
    assert.ok(minCut >= r.minRideDistance, `${r.routeId}: minCut ${minCut} < minRideDistance ${r.minRideDistance}`);
  }

  // Skipping mid-street and going straight to handoff earns no checkpoint advance.
  const ledger = {getRoute: id => getDeliveryRoute(id)};
  const began = beginDelivery(createEconomyState(), {operationId: 'skip-test', routeId: wuyiRoute.routeId}, ledger);
  const progress = createDeliveryProgress(wuyiRoute, began.snapshot.delivery);
  walkSegment(progress, wuyiRoute.pickup, wuyiRoute.checkpoints[1], {speed: 3.4, dtMs: 50});
  parkAt(progress, wuyiRoute.checkpoints[1], {ticks: 15, dtMs: 50});
  assert.equal(progress.getAdvanceInput(), null);
  assert.equal(progress.getCompleteInput(), null);
  assert.equal(progress.getStageState().remaining.checkpoints, 2);
});

test('10 CNY vs 78 CNY pricing explanation and spawn zero-cost starter coverage audit are explicit and sourced', () => {
  const poziPrice = explainDeliveryPricing('pozi-walk-starter');
  const yichangPrice = explainDeliveryPricing('yichang-street');
  assert.equal(poziPrice.reward, 10);
  assert.equal(poziPrice.pricingStatus, 'verified-1to1');
  assert.equal(poziPrice.deliveryMode, 'foot-or-bike');
  assert.match(poziPrice.pricingBasis, /1:1/);

  assert.equal(yichangPrice.reward, 78);
  assert.equal(yichangPrice.pricingStatus, 'pending-tariff-review');
  assert.equal(yichangPrice.deliveryMode, 'vehicle-required');
  assert.doesNotMatch(yichangPrice.cargoCategory, /挂牌待核/);
  assert.doesNotMatch(yichangPrice.tariffNote, /挂牌待核/);
  assert.match(yichangPrice.pricingBasis, /8–10 元/);

  // All 6 spawns are now covered by active walkable zero-cost starter routes in DELIVERY_ROUTES (12 total).
  assert.equal(DELIVERY_ROUTES.length, 12);
  for (const spawnId of ['wuyi', 'pozi', 'dufu', 'orange-isle', 'yuelu', 'houhu']) {
    const audit = auditSpawnZeroCostCoverage(spawnId);
    assert.equal(audit.covered, true, `${spawnId} must be covered`);
    assert.ok(audit.activeRouteId && getDeliveryRoute(audit.activeRouteId)?.walkable, `${spawnId} active route must be walkable`);
    assert.ok(audit.pickupDistanceMeters <= 120, `${spawnId} pickup too far: ${audit.pickupDistanceMeters}`);
    assert.equal(audit.blockedByLegacyTest, undefined);
  }
  assert.equal(SPAWN_ZERO_COST_STARTER_CANDIDATES.length, 4);
  for (const item of SPAWN_ZERO_COST_STARTER_CANDIDATES) {
    assert.equal(item.source, 'data/graph.json');
    assert.equal(item.gameSetting, true);
    assert.equal(item.candidateRoute.walkable, true);
    assert.strictEqual(getDeliveryRoute(item.candidateRoute.routeId), item.candidateRoute);
    assert.ok(item.candidateRoute.reward >= 5 && item.candidateRoute.reward <= 12);
  }
});
