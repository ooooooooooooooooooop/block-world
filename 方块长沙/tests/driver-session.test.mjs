import test from 'node:test';
import assert from 'node:assert/strict';
import { createDriverSession, DRIVER_VEHICLE_ELIGIBILITY, getDriverVehicleEligibility } from '../src/driver-session.mjs';
import { quoteTaxiFare } from '../src/taxi-service.mjs';
import { resolveUniversalVehicleEntitlement } from '../src/vehicle-contract.mjs';

const owned = kind => ({ kind, source: 'owned', mode: 'owned' });
const vehicleId = 'hybrid-sedan';
const trip = (overrides = {}) => ({
  orderId: 'cs-001', tier: 'comfort', hour: 21.99, estimatedDistanceM: 2000,
  pickup: { x: 0, z: 0 }, destination: { x: 2000, z: 0 }, ...overrides,
});
const motion = (x, speedMps, extra = {}) => ({
  x, z: 0, speedMps, dtSec: 1, edgeId: 'main', vehicleId, fastTravelGen: 0, ...extra,
});

function start(order = trip(), options = {}) {
  const session = createDriverSession({ orders: [order], ...options });
  assert.equal(session.snapshot().status, 'idle');
  assert.equal(session.offerOrder(order.orderId).status, 'offered');
  assert.equal(session.acceptOrder({ vehicleId, entitlement: owned(vehicleId) }).status, 'accepted');
  assert.equal(session.startPickup().status, 'pickup');
  return session;
}

function board(session) {
  session.sampleMotion(motion(-30, 0));
  session.sampleMotion(motion(-15, 15));
  session.sampleMotion(motion(0, 0));
  for (let step = 0; step < 3; step++) {
    assert.equal(session.sampleMotion(motion(0, 0, { dtSec: 0.25 })).status, 'pickup');
  }
  const boarded = session.sampleMotion(motion(0, 0, { dtSec: 0.25 }));
  assert.equal(boarded.status, 'onboard');
  assert.equal(boarded.rawDistanceM, 0);
  assert.equal(boarded.billableDistanceM, 0);
}

function driveTo(session, length) {
  for (let x = 25; x < length; x += 25) session.sampleMotion(motion(x, 25));
  session.sampleMotion(motion(length, 25));
  assert.equal(session.sampleMotion(motion(length, 0)).status, 'driving');
  const arrived = session.sampleMotion(motion(length, 0));
  assert.equal(arrived.status, 'arrived');
  return arrived.settlement;
}

test('explicit tiers, verified ownership and commercial lease eligibility', () => {
  const expected = {
    'changsha-taxi': ['taxi', 'economy'],
    'blue-taxi': ['taxi', 'economy'],
    'star-hatch': ['economy'],
    'city-hatchback': ['economy'],
    'hybrid-sedan': ['economy', 'comfort'],
    'urban-suv': ['comfort', 'luxury'],
    'sport-coupe': ['comfort', 'luxury'],
    'luxury-suv': ['luxury'],
    'luxury-sedan': ['luxury'],
    'hardcore-g': ['luxury'],
  };
  assert.deepEqual(DRIVER_VEHICLE_ELIGIBILITY, expected);
  for (const [id, tiers] of Object.entries(expected)) {
    assert.deepEqual(getDriverVehicleEligibility(id, owned(id)), { ok: true, tiers });
  }
  const resolved = resolveUniversalVehicleEntitlement({ inventory: { [vehicleId]: 1 } }, vehicleId);
  assert.equal(getDriverVehicleEligibility(vehicleId, resolved).ok, true);
  for (const id of ['bike', 'scooter', 'skateboard', 'heavy-adv', 'cargo-trike', 'canopy-trike',
    'shared-car', 'shared-bike', 'supercar', 'toString']) {
    assert.equal(getDriverVehicleEligibility(id, owned(id)).code, 'VEHICLE_INELIGIBLE');
  }
  const lease = { kind: vehicleId, source: 'rental', mode: 'day-rent', commercialUse: true, expiresAt: 100 };
  assert.equal(getDriverVehicleEligibility(vehicleId, lease, 99).ok, true);
  assert.equal(getDriverVehicleEligibility(vehicleId, { ...lease, mode: 'single-rent' }, 99).ok, true);
  assert.equal(getDriverVehicleEligibility(vehicleId, lease, 100).code, 'VEHICLE_INELIGIBLE');
  for (const proof of [undefined, owned('star-hatch'), { ...lease, commercialUse: false },
    { ...lease, source: 'test-drive', mode: 'test-drive' }, { ...lease, source: 'shared', mode: 'shared' }]) {
    assert.equal(getDriverVehicleEligibility(vehicleId, proof, 99).code, 'VEHICLE_INELIGIBLE');
  }
});

test('browse without a vehicle, reject wrong tier, freeze offered data and expire unaccepted offers', () => {
  let time = 1;
  const candidate = trip({ expiresAt: 2 });
  const session = createDriverSession({ orders: [candidate], now: () => time });
  candidate.pickup.x = 100;
  assert.equal(session.listAvailableOrders()[0].pickup.x, 0);
  session.offerOrder(candidate.orderId);
  assert.equal(session.acceptOrder().code, 'VEHICLE_INELIGIBLE');
  assert.equal(session.acceptOrder({ vehicleId: 'star-hatch', entitlement: owned('star-hatch') }).code,
    'VEHICLE_INELIGIBLE');
  time = 2;
  assert.equal(session.listAvailableOrders().length, 0);
  assert.equal(session.acceptOrder({ vehicleId, entitlement: owned(vehicleId) }).code, 'DRIVER_ORDER_EXPIRED');
  assert.equal(session.snapshot().status, 'expired');
});

for (const hour of [5.499, 5.5, 21.999, 22]) {
  for (const distance of [1999.999, 2000, 2000.001]) {
    test(`driver settlement matches the shared tariff at ${hour}h and ${distance}m`, async () => {
      const order = trip({ tier: 'economy', hour, estimatedDistanceM: distance, destination: { x: distance, z: 0 } });
      const credits = [];
      const session = start(order, { onSettle: receipt => { credits.push(receipt); return { ok: true }; } });
      order.hour = hour < 22 ? 22 : 21.999;
      board(session);
      const receipt = driveTo(session, distance);
      assert.deepEqual(receipt, {
        settlementKey: 'driver:cs-001', orderId: 'cs-001', ledgerScope: 'offline', tier: 'economy',
        rawDistanceM: distance, billableDistanceM: distance, rating: 4,
        ratingReasons: ['急刹 1 次', '终点停稳后下车'],
        fareYuan: quoteTaxiFare({ distanceMeters: distance, hour, tier: 'economy' }),
      });
      assert.ok(Object.isFrozen(receipt) && Object.isFrozen(receipt.ratingReasons));
      const first = session.settle();
      assert.equal(session.snapshot().status, 'settling');
      assert.equal(first, session.settle());
      assert.deepEqual(await first, { ok: true, settlement: receipt });
      assert.equal(session.snapshot().status, 'paid');
      assert.equal((await session.settle()).settlement, receipt);
      assert.deepEqual(credits, [receipt]);
    });
  }
}

test('stationary rotation, backward travel and repeated edge loops earn no additional distance', () => {
  const session = start();
  board(session);
  session.sampleMotion(motion(0, 10));
  assert.equal(session.sampleMotion(motion(10, 10)).billableDistanceM, 10);
  assert.equal(session.sampleMotion(motion(0, -10)).billableDistanceM, 10);
  session.sampleMotion(motion(0, 10));
  assert.equal(session.sampleMotion(motion(10, 10)).billableDistanceM, 10);
  assert.equal(session.sampleMotion(motion(5, 10)).billableDistanceM, 10);
  session.sampleMotion(motion(10, 10, { z: 5, edgeId: 'cross' }));
  session.sampleMotion(motion(8, 10, { z: 5, edgeId: 'turn' }));
  const result = session.sampleMotion(motion(8, 10));
  assert.ok(result.rawDistanceM > result.billableDistanceM);
  assert.ok(result.auditFlags.includes('NO_DISPLACEMENT'));
  assert.ok(result.auditFlags.includes('REVERSAL'));
  assert.ok(result.auditFlags.includes('REPEATED_DISTANCE'));
  assert.ok(result.auditFlags.includes('REPEATED_EDGE'));
  assert.equal(session.sampleMotion(motion(9, 10)).billableDistanceM, result.billableDistanceM);
});

test('millimetre metering carries sub-millimetre steps across a checkpoint', () => {
  const source = start();
  board(source);
  for (let i = 1; i <= 51; i++) source.sampleMotion(motion(i / 2500, 0.024, { dtSec: 1 / 60 }));
  const resumed = createDriverSession({ confirmCheckpoint: () => true });
  assert.equal(resumed.restoreCheckpoint(JSON.parse(JSON.stringify(source.serializeCheckpoint()))).ok, true);
  for (let i = 52; i <= 100; i++) resumed.sampleMotion(motion(i / 2500, 0.024, { dtSec: 1 / 60 }));
  assert.equal(resumed.snapshot().rawDistanceM, 0.04);
  assert.equal(resumed.snapshot().billableDistanceM, 0.04);
});

test('detour budget caps gross fare while preserving observed distance and rating reasons', () => {
  const session = start(trip({ tier: 'comfort', estimatedDistanceM: 50, destination: { x: 50, z: 0 } }));
  board(session);
  session.sampleMotion(motion(0, 25, { z: 25, edgeId: 'north' }));
  session.sampleMotion(motion(25, 25, { z: 25, edgeId: 'east' }));
  session.sampleMotion(motion(50, 25, { z: 25, edgeId: 'east' }));
  session.sampleMotion(motion(50, 25, { edgeId: 'south' }));
  session.sampleMotion(motion(50, 0, { edgeId: 'south' }));
  const arrived = session.sampleMotion(motion(50, 0, { edgeId: 'south' }));
  assert.equal(arrived.rawDistanceM, 100);
  assert.equal(arrived.billableDistanceM, 80);
  assert.equal(arrived.capReason, 'DETOUR_LIMIT');
  assert.equal(arrived.incomeLabel, '车费毛收入');
  assert.equal(arrived.settlement.rating, 3);
  assert.match(arrived.settlement.ratingReasons.join(' '), /绕路/);
  assert.equal(arrived.settlement.fareYuan, quoteTaxiFare({ distanceMeters: 80, hour: 21.99, tier: 'comfort' }));
});

test('discontinuities pause the meter for review and cannot settle', async () => {
  for (const [input, auditFlag] of [
    [motion(60, 70), 'POSITION_JUMP'],
    [motion(20, 5), 'POSITION_JUMP'],
    [motion(2, 2, { vehicleId: 'star-hatch' }), 'VEHICLE_CHANGED'],
    [motion(2, 2, { vehicleInstanceId: 'another-instance' }), 'VEHICLE_CHANGED'],
    [motion(2, 2, { fastTravelGen: 1 }), 'FAST_TRAVEL'],
    [motion(2, 2, { dtSec: 2 }), 'INVALID_MOTION'],
    [motion(2, 2, { edgeId: 'unconnected-road' }), 'ROAD_DISCONTINUITY'],
  ]) {
    const session = start(trip(), { isEdgeTransitionValid: () => false });
    board(session);
    const result = session.sampleMotion(input);
    assert.deepEqual(result.auditFlags, [auditFlag]);
    assert.equal(result.requiresReview, true);
    assert.equal(session.sampleMotion(motion(10, 10)).billableDistanceM, 0);
    assert.equal((await session.settle()).code, 'DRIVER_NOT_ARRIVED');
    assert.equal(session.cancel().status, 'cancelled');
  }
});

test('JSON checkpoint resumes confirmed continuity with no retroactive mileage', () => {
  const source = start();
  board(source);
  source.sampleMotion(motion(0.0004, 1));
  source.sampleMotion(motion(10, 10));
  const checkpoint = JSON.parse(JSON.stringify(source.serializeCheckpoint()));
  const session = createDriverSession({
    confirmCheckpoint: saved => saved.order.orderId === 'cs-001' && saved.last.x === 10,
  });
  assert.equal(session.restoreCheckpoint(checkpoint).status, 'driving');
  assert.equal(session.sampleMotion(motion(5, 5)).billableDistanceM, 10);
  assert.equal(session.sampleMotion(motion(15, 10)).billableDistanceM, 15);
  assert.equal(session.sampleMotion(motion(15, 0, { fastTravelGen: 1 })).requiresReview, true);
});

test('missing continuity, corrupted data and interrupted checkpoints cancel without payment', async () => {
  const source = start();
  board(source);
  const checkpoint = source.serializeCheckpoint();
  source.sampleMotion(motion(51, 60));
  let credits = 0;
  for (const [cp, confirmCheckpoint] of [
    [checkpoint, undefined],
    [checkpoint, () => false],
    [checkpoint, () => { throw Error('stale world revision'); }],
    [{ ...checkpoint, last: undefined }, () => true],
    [source.serializeCheckpoint(), () => true],
  ]) {
    const session = createDriverSession({ confirmCheckpoint, onSettle: () => { credits++; } });
    assert.equal(session.restoreCheckpoint(cp).code, 'DRIVER_CHECKPOINT_DISCONTINUITY');
    assert.equal(session.snapshot().status, 'cancelled');
    assert.equal(session.snapshot().billableDistanceM, 0);
    assert.equal((await session.settle()).code, 'DRIVER_NOT_ARRIVED');
  }
  assert.equal(credits, 0);
});

test('failed and interrupted settlement retries the same journal key and receipt', async () => {
  const order = trip({ estimatedDistanceM: 25, destination: { x: 25, z: 0 } });
  const source = start(order, { onSettle: () => { throw Error('storage failure'); } });
  board(source);
  const frozen = driveTo(source, 25);
  const pending = source.settle();
  const checkpoint = JSON.parse(JSON.stringify(source.serializeCheckpoint()));
  assert.equal(checkpoint.status, 'settling');
  assert.equal((await pending).code, 'DRIVER_CREDIT_FAILED');
  assert.equal(source.snapshot().status, 'arrived');
  const session = createDriverSession({
    confirmCheckpoint: () => true,
    onSettle: receipt => {
      assert.deepEqual(receipt, frozen);
      return { ok: true };
    },
  });
  assert.equal(session.restoreCheckpoint(checkpoint).status, 'arrived');
  assert.equal((await session.settle()).ok, true);
  assert.equal(session.snapshot().status, 'paid');
});
