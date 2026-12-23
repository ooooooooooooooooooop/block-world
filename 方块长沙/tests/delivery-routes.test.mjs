import assert from 'node:assert/strict';
import test from 'node:test';
import {DELIVERY_ROUTES, getDeliveryRoute, quoteDeliveryOffer} from '../src/delivery-routes.mjs';
import {createDeliveryProgress, qualifyDeliveryPickup} from '../src/delivery.mjs';
import {advanceDelivery, beginDelivery, completeDelivery, createEconomyState} from '../src/economy-core.mjs';

const fixtureRoute = {
  routeId:'test-route', version:1, minRideMs:1800, minRideDistance:8, reward:48,
  pickup:{x:0,y:0,z:0,radius:.4,verticalTolerance:.4},
  checkpoints:[
    {id:'turn',x:4,y:0,z:0,radius:.4,verticalTolerance:.4},
    {id:'handoff',x:8,y:0,z:0,radius:.4,verticalTolerance:.4},
  ],
};
const run = {runId:'test-run', routeId:fixtureRoute.routeId, routeVersion:1, status:'active'};
const pose = (x, z, distanceRidden, {mode = 'ride', speed = 4, stopReason = null, y = 0} = {}) =>
  ({x, y, z, mobility:{mode,speed,stopReason,distanceRidden}});

test('delivery routes expose bounded rewards and ledger IDs with source anchors', () => {
  assert.equal(DELIVERY_ROUTES.length, 12);
  assert.equal(new Set(DELIVERY_ROUTES.map(route => route.routeId)).size, DELIVERY_ROUTES.length);
  assert.equal(new Set(DELIVERY_ROUTES.flatMap(route => route.roadIds)).size, DELIVERY_ROUTES.length);
  for (const id of [
    'fuqing-street', 'yichang-street', 'xuetangpo-road', 'tongtai-street',
    'maojiaqiao-alley', 'dujiatang-road',
    'wuyi-walk-starter', 'pozi-walk-starter',
    'dufu-walk-starter', 'orange-isle-walk-starter', 'yuelu-walk-starter', 'houhu-walk-starter',
  ]) assert.ok(getDeliveryRoute(id), id);
  assert.ok(DELIVERY_ROUTES.some(route => route.chunkKeys.length > 1));
  for (const route of DELIVERY_ROUTES) {
    assert.equal(getDeliveryRoute(route.routeId), route);
    if (route.walkable) {
      assert.ok(route.reward >= 5 && route.reward <= 12, route.routeId);
    } else {
      assert.ok(route.reward >= 8 && route.reward <= 15, `${route.routeId}: ${route.reward}`);
    }
    assert.deepEqual(route.sourceNodeIds, [route.pickup, ...route.checkpoints].map(zone => zone.sourceNodeId));
    assert.equal(new Set(route.checkpoints.map(zone => zone.id)).size, route.checkpoints.length);
    assert.ok(Date.parse(route.verifiedAt) > 0);
  }
  assert.equal(getDeliveryRoute('unknown-route'), null);
});

test('pickup requires proximity on the same level, with a current run version', () => {
  assert.deepEqual(qualifyDeliveryPickup(fixtureRoute, pose(0,0,0), run.runId),
    {operationId:run.runId, routeId:run.routeId});
  assert.equal(qualifyDeliveryPickup(fixtureRoute, pose(5,0,0), run.runId), null);
  assert.equal(qualifyDeliveryPickup(fixtureRoute, pose(0,0,0,{y:1}), run.runId), null);
  assert.equal(createDeliveryProgress(fixtureRoute, {...run, routeVersion:2}), null);
});

test('freight quotes and pickup eligibility follow cargo slots while the bike keeps its free single', () => {
  const route = getDeliveryRoute('fuqing-street');
  const dry = {hour:12, weather:'clear'};
  const wetNight = {hour:23, weather:'rain'};
  const quote = (cargoTier, pricingContext) => quoteDeliveryOffer(route.routeId, {cargoTier, pricingContext});
  assert.equal(quote('single', dry).reward, route.reward);
  assert.equal(quote('single', wetNight).reward, route.reward);
  assert.equal(quote('single', wetNight).minCargoSlots, 0);
  assert.equal(quote('batch', dry).cargoWeightKg, 80);
  assert.equal(quote('batch', dry).minCargoSlots, 3);
  assert.equal(quote('bulk', dry).cargoWeightKg, 220);
  assert.equal(quote('bulk', dry).minCargoSlots, 6);
  assert.ok(quote('bulk', wetNight).reward > quote('bulk', dry).reward);
  assert.equal(quote('constructor', dry), null);
  assert.equal(quoteDeliveryOffer('unknown-route'), null);

  const pickup = (cargoTier, vehicleKind) => qualifyDeliveryPickup(route, route.pickup, run.runId,
    {cargoTier, vehicleKind});
  assert.equal(pickup('single', 'bike').cargoTier, 'single');
  assert.equal(pickup('batch', 'bike'), null);
  assert.equal(pickup('bulk', 'bike'), null);
  assert.equal(pickup('batch', 'micro-ev'), null);
  for (const vehicleKind of ['cargo-trike', 'canopy-trike', 'changsha-taxi']) {
    assert.equal(pickup('batch', vehicleKind).cargoTier, 'batch');
    assert.equal(pickup('bulk', vehicleKind), null);
  }
  assert.equal(pickup('bulk', 'food-van').cargoTier, 'bulk');
});

test('freight progress exposes the locked load and requires a vehicle that can carry it', () => {
  const progress = createDeliveryProgress(fixtureRoute, {...run, cargoTier:'bulk',
    cargoWeightKg:220, lockedReward:192});
  assert.equal(progress.cargoWeightKg, 220);
  progress.sample(pose(2.5,0,0), 100, 'bike');
  progress.sample(pose(4,0,1.5), 100, 'bike');
  assert.equal(progress.getAdvanceInput(), null);
  progress.sample(pose(2.5,0,0), 100, 'food-van');
  progress.sample(pose(4,0,1.5), 100, 'food-van');
  assert.equal(progress.getAdvanceInput().checkpointId, 'turn');
  assert.equal(createDeliveryProgress(fixtureRoute, run).cargoWeightKg, 0);
  assert.equal(createDeliveryProgress(fixtureRoute, {...run, cargoTier:'bulk', cargoWeightKg:220}), null);
});

test('a detour can earn ordered checkpoints and a parked delivery pays the free bike once', () => {
  const ledger = {getRoute:() => fixtureRoute};
  let result = beginDelivery(createEconomyState(), {operationId:run.runId, routeId:run.routeId}, ledger);
  assert.ok(result.ok, result.code);
  const progress = createDeliveryProgress(fixtureRoute, result.snapshot.delivery);
  Object.assign(ledger, {verifyCheckpoint:progress.verifyCheckpoint, canComplete:progress.canComplete});
  let x = 0, z = 0, distance = 0;
  progress.sample(pose(x,z,distance), 100);
  function drive(dx, dz, steps) {
    for (let step = 0; step < steps; step++) {
      x += dx; z += dz; distance += Math.hypot(dx,dz);
      progress.sample(pose(x,z,distance), 100);
    }
  }
  function commit(checkpointId) {
    const pending = progress.getAdvanceInput();
    assert.equal(pending?.checkpointId, checkpointId);
    assert.equal(advanceDelivery(result.snapshot, {...pending,
      evidence:{...pending.evidence, riddenDistance:pending.evidence.riddenDistance + 1}}, ledger).ok, false);
    result = advanceDelivery(result.snapshot, pending, ledger);
    assert.ok(result.ok, result.code);
    assert.ok(progress.acknowledge(result.snapshot.delivery));
    assert.equal(progress.acknowledge(result.snapshot.delivery), false);
  }
  // Reach the final zone first via a parallel street, then loop back to the turn.
  drive(0,.4,10);
  drive(.4,0,20);
  drive(0,-.4,10);
  assert.equal(progress.getAdvanceInput(), null);
  drive(-.4,0,10);
  commit('turn');
  drive(.4,0,10);
  commit('handoff');
  assert.equal(progress.getCompleteInput(), null);
  for (let tick = 0; tick < 6; tick++) progress.sample(pose(x,z,distance,{speed:0}), 100);
  const complete = progress.getCompleteInput();
  assert.ok(complete);
  const paid = completeDelivery(result.snapshot, complete, ledger);
  assert.ok(paid.ok, paid.code);
  assert.equal(paid.snapshot.balance, fixtureRoute.reward);
  assert.equal(completeDelivery(paid.snapshot, complete, ledger).ok, false);
  progress.reset();
  for (let tick = 0; tick < 10; tick++) progress.sample(pose(x,z,distance,{speed:0}), 100);
  assert.equal(progress.getCompleteInput(), null);
});

test('stationary input, walk, resets, jumps, missing chunks and wall time earn no progress', () => {
  const progress = createDeliveryProgress(fixtureRoute, run);
  progress.sample(pose(0,0,0), 50);
  progress.sample(pose(0,0,.4), 50);
  progress.sample(pose(.4,0,.4,{mode:'walk'}), 50);
  progress.reset();
  progress.sample(pose(4,0,900), 50);
  progress.sample(pose(8,0,904), 50);
  progress.sample(pose(8,0,904), 90_000);
  progress.sample(pose(4,0,904,{stopReason:'chunk-unavailable'}), 50);
  assert.deepEqual(progress.getProgress(), {nextCheckpoint:0,activeRideMs:0,riddenDistance:0,parked:false});
  assert.equal(progress.getAdvanceInput(), null);
  assert.equal(progress.getCompleteInput(), null);
  progress.sample(pose(3.8,0,910), 50);
  progress.sample(pose(4,0,910.2), 50);
  assert.equal(progress.getAdvanceInput().checkpointId, 'turn');
});

test('wuyi and pozi spawns have nearby walkable starter deliveries with full walk settlement and idempotency', () => {
  const wuyiSpawn = {x:-2863.980269607032, z:124.30498019312871};
  const poziSpawn = {x:-3094.543, z:723.84};

  const wuyiStarter = getDeliveryRoute('wuyi-walk-starter');
  const poziStarter = getDeliveryRoute('pozi-walk-starter');
  assert.ok(wuyiStarter?.walkable);
  assert.ok(poziStarter?.walkable);

  const wuyiDist = Math.hypot(wuyiStarter.pickup.x - wuyiSpawn.x, wuyiStarter.pickup.z - wuyiSpawn.z);
  const poziDist = Math.hypot(poziStarter.pickup.x - poziSpawn.x, poziStarter.pickup.z - poziSpawn.z);
  assert.ok(wuyiDist <= 120, `wuyi pickup too far: ${wuyiDist}`);
  assert.ok(poziDist <= 120, `pozi pickup too far: ${poziDist}`);
  assert.ok(wuyiStarter.length >= 100 && wuyiStarter.length <= 250);
  assert.ok(poziStarter.length >= 100 && poziStarter.length <= 250);

  // Zero-yuan foot pickup works without any vehicle.
  assert.deepEqual(
    qualifyDeliveryPickup(wuyiStarter, wuyiStarter.pickup, 'walk-run-1', {vehicleKind:'foot'}),
    {operationId:'walk-run-1', routeId:'wuyi-walk-starter'},
  );
  assert.deepEqual(
    qualifyDeliveryPickup(poziStarter, poziStarter.pickup, 'walk-run-2', {vehicleKind:'foot'}),
    {operationId:'walk-run-2', routeId:'pozi-walk-starter'},
  );

  // Full walk lifecycle: pickup -> mid-street -> handoff -> pause -> settle once.
  const ledger = {getRoute:id => getDeliveryRoute(id)};
  let state = createEconomyState();
  let began = beginDelivery(state, {operationId:'walk-run-1', routeId:wuyiStarter.routeId}, ledger);
  assert.ok(began.ok, began.code);
  const progress = createDeliveryProgress(wuyiStarter, began.snapshot.delivery);
  Object.assign(ledger, {verifyCheckpoint:progress.verifyCheckpoint, canComplete:progress.canComplete});

  const walkSegment = (from, to, steps) => {
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      progress.sample({
        x: from.x + (to.x - from.x) * t,
        y: from.y + (to.y - from.y) * t,
        z: from.z + (to.z - from.z) * t,
        mobility: {mode:'walk', speed:1.4, stopReason:null, distanceRidden:0},
      }, 100, 'foot');
    }
  };
  walkSegment(wuyiStarter.pickup, wuyiStarter.checkpoints[0], 680);
  const midPending = progress.getAdvanceInput();
  assert.equal(midPending?.checkpointId, 'mid-street');
  let adv = advanceDelivery(began.snapshot, midPending, ledger);
  assert.ok(adv.ok, adv.code);
  assert.ok(progress.acknowledge(adv.snapshot.delivery));

  walkSegment(wuyiStarter.checkpoints[0], wuyiStarter.checkpoints[1], 320);
  const endPending = progress.getAdvanceInput();
  assert.equal(endPending?.checkpointId, 'handoff');
  adv = advanceDelivery(adv.snapshot, endPending, ledger);
  assert.ok(adv.ok, adv.code);
  assert.ok(progress.acknowledge(adv.snapshot.delivery));

  // Pause at handoff zone for PARK_MS (600ms).
  const end = wuyiStarter.checkpoints[1];
  for (let i = 0; i < 6; i++) {
    progress.sample({x:end.x, y:end.y, z:end.z, mobility:{mode:'walk', speed:0, stopReason:null, distanceRidden:0}}, 100, 'foot');
  }
  const complete = progress.getCompleteInput();
  assert.ok(complete);
  const paid = completeDelivery(adv.snapshot, complete, ledger);
  assert.ok(paid.ok, paid.code);
  assert.equal(paid.snapshot.balance, wuyiStarter.reward);

  // Duplicate settlement must be rejected and balance unchanged.
  const dup = completeDelivery(paid.snapshot, complete, ledger);
  assert.equal(dup.ok, false);
  assert.equal(paid.snapshot.balance, wuyiStarter.reward);
});

test('R14 WP-C: vehicle delivery routes remove ungrounded 61-80 fixed tiers and keep wuyi-walk-starter stable', () => {
  const wuyi = getDeliveryRoute('wuyi-walk-starter');
  assert.equal(wuyi.length, 104.3);
  assert.equal(wuyi.reward, 8);

  const fuqing = getDeliveryRoute('fuqing-street');
  const yichang = getDeliveryRoute('yichang-street');
  const xuetangpo = getDeliveryRoute('xuetangpo-road');
  assert.equal(fuqing.reward, 10);
  assert.equal(yichang.reward, 12);
  assert.equal(xuetangpo.reward, 12);
  for (const r of [fuqing, yichang, xuetangpo]) {
    assert.ok(r.reward < 61, `${r.routeId} should not use legacy 61-80 tier`);
    assert.equal(r.pricingMeta.pricingStatus, 'pending-tariff-review');
    assert.equal(r.pricingMeta.pricingEvidence.claimsOneToOne, false);
    assert.equal(r.pricingMeta.pricingEvidence.excludesConsumerFreightRate, true);
    assert.equal(r.pricingMeta.pricingEvidence.feeBreakdown.legacyInflatedTierRemoved, true);
  }
});
