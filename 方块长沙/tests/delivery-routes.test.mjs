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
  assert.equal(DELIVERY_ROUTES.length, 6);
  assert.equal(new Set(DELIVERY_ROUTES.map(route => route.routeId)).size, DELIVERY_ROUTES.length);
  assert.equal(new Set(DELIVERY_ROUTES.flatMap(route => route.roadIds)).size, DELIVERY_ROUTES.length);
  for (const id of ['fuqing-street', 'yichang-street', 'xuetangpo-road']) assert.ok(getDeliveryRoute(id), id);
  assert.ok(DELIVERY_ROUTES.some(route => route.chunkKeys.length > 1));
  for (const route of DELIVERY_ROUTES) {
    assert.equal(getDeliveryRoute(route.routeId), route);
    assert.ok(route.reward >= 45 && route.reward <= 80);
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
