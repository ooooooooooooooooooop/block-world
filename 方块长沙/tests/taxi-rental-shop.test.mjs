import assert from 'node:assert/strict';
import test from 'node:test';
import streetLife from '../data/street-life.json' with { type: 'json' };
import { canRentAtPosition, findNearestRentalShop, RENTAL_SHOPS, requiresRentalShop } from '../src/rental-shop.mjs';
import { createTaxiRideSession, quoteTaxiFare } from '../src/taxi-service.mjs';

const pickup = { x: -2800, z: 0 };
const destination = { x: -5100, z: 0 };
const hail = { method: 'hail', pickup, destination, roadClass: 'avenue', hour: 12, balance: 8 };

test('共享两轮街头可取，汽车、豪车和机车按车型到对应门店', () => {
  const [wuyi, xiangjiang, taiping] = RENTAL_SHOPS;
  for (const shop of RENTAL_SHOPS) {
    const anchor = streetLife.spots.find(spot => spot.id === shop.anchorId);
    assert.deepEqual([shop.x, shop.z, shop.estimated], [anchor.x, anchor.z, true]);
  }
  for (const id of ['bike', 'scooter', 'shared-bike', 'shared-ebike']) {
    assert.equal(requiresRentalShop(id), false);
    assert.deepEqual(canRentAtPosition(id, pickup), { ok: true, shop: null });
  }
  for (const [id, shop] of [['micro-ev', wuyi], ['shared-car', wuyi], ['cargo-van', wuyi],
    ...['sport-coupe', 'urban-suv', 'luxury-sedan', 'luxury-suv', 'hardcore-g', 'supercar']
      .map(id => [id, xiangjiang]), ['sport-moto', taiping], ['retro-moped', taiping]]) {
    assert.equal(requiresRentalShop(id), true, id);
    assert.deepEqual(canRentAtPosition(id, shop), { ok: true, shop });
    assert.deepEqual(canRentAtPosition(id, pickup), { ok: false, code: 'RENTAL_SHOP_REQUIRED', nearestShop: shop });
  }
  assert.equal(findNearestRentalShop(wuyi), wuyi);
  assert.equal(findNearestRentalShop(wuyi, 'luxury'), xiangjiang);
  assert.equal(canRentAtPosition('sport-coupe', wuyi).ok, false);
  assert.equal(canRentAtPosition('micro-ev', { x: wuyi.x + 18, z: wuyi.z }).ok, true);
  assert.equal(canRentAtPosition('micro-ev', { x: wuyi.x + 18.01, z: wuyi.z }).ok, false);
  assert.equal(canRentAtPosition('unknown', wuyi).code, 'UNKNOWN_VEHICLE');
});

test('05:30 和 22:00 切换起步价，续程按里程累计并向上取整', () => {
  const fare = (hour, distanceMeters, tier) => quoteTaxiFare({ hour, distanceMeters, tier });
  assert.deepEqual([5 + 29 / 60, 5.5, 21 + 59 / 60, 22, 0].map(hour => fare(hour, 2000)), [10, 8, 8, 10, 10]);
  assert.deepEqual([0, 1999, 2000, 2001, 2500, 2501, 3000, 4100].map(meters => fare(12, meters)),
    [8, 8, 8, 9, 9, 10, 10, 13]);
  assert.equal(fare(22, 3000), 12);
  assert.deepEqual(['economy', 'comfort', 'luxury'].map(tier => fare(12, 3000, tier)), [10, 14, 24]);
  assert.throws(() => fare(12, -1), RangeError);
  assert.throws(() => fare(24, 10), RangeError);
  assert.throws(() => fare(12, 10, 'toString'), RangeError);
});

test('巡游扬招限制路面，叫车余额按起步价校验，网约档位有不同乘坐参数', () => {
  const session = createTaxiRideSession();
  assert.equal(session.requestRide({ ...hail, roadClass: 'alley' }).code, 'TAXI_HAIL_ROAD_REQUIRED');
  assert.equal(session.requestRide({ ...hail, balance: 7 }).code, 'INSUFFICIENT_FUNDS');
  assert.equal(session.requestRide({ ...hail, hour: 22, balance: 9 }).code, 'INSUFFICIENT_FUNDS');
  assert.equal(session.requestRide({ ...hail, tier: 'luxury' }).code, 'INVALID_TAXI_SERVICE');
  assert.equal(session.requestRide({ ...hail, method: 'app', tier: 'taxi' }).code, 'INVALID_TAXI_SERVICE');
  assert.equal(session.snapshot().status, 'idle');
  assert.equal(session.requestRide({ ...hail, roadClass: 'street' }).ride.experience.meterAnnouncement, 'voice');

  const rides = ['economy', 'comfort', 'luxury'].map(tier => createTaxiRideSession().requestRide({
    ...hail, method: 'app', tier, roadClass: 'alley', balance: 20,
  }).ride);
  assert.deepEqual(rides.map(ride => ride.meterFare), [8, 12, 20]);
  const experiences = rides.map(ride => ride.experience);
  assert.equal(new Set(experiences.map(profile => profile.vehicleId)).size, 3);
  assert.ok(experiences[1].vibrationScale < experiences[0].vibrationScale);
  assert.ok(experiences[2].roadNoiseScale < experiences[1].roadNoiseScale);
});

test('抵达冻结跳表和结算键，并发结算共享一次扣费', async () => {
  let balance = 30;
  let debitCalls = 0;
  const ledger = new Map();
  const debitFare = async ({ settlementId, amount }) => {
    debitCalls += 1;
    if (ledger.has(settlementId)) return { ok: true };
    balance -= amount;
    ledger.set(settlementId, amount);
    return { ok: true };
  };
  const session = createTaxiRideSession({ debitFare });
  assert.equal((await session.settle()).code, 'TAXI_NOT_ARRIVED');
  assert.equal(session.requestRide(hail).ride.meterFare, 8);
  assert.equal(session.updateMeter(0).code, 'TAXI_NOT_RIDING');
  assert.equal(session.board().ride.status, 'riding');
  assert.equal(session.arrive(pickup).code, 'TAXI_DESTINATION_NOT_REACHED');
  assert.equal(session.updateMeter(1000).ride.meterFare, 8);
  assert.equal(session.updateMeter(2300).ride.meterFare, 9);
  assert.equal(session.updateMeter(1800).code, 'INVALID_TAXI_DISTANCE');
  const { settlement } = session.arrive(destination);
  assert.match(settlement.settlementId, /^taxi:/);
  assert.equal(session.arrive(destination).settlement, settlement);
  assert.equal(session.updateMeter(5000).code, 'TAXI_NOT_RIDING');
  assert.equal(settlement.amount, 9);
  assert.equal(settlement.experience.vehicleId, 'changsha-taxi');
  const results = await Promise.all([session.settle(), session.settle()]);
  assert.equal(results[0], results[1]);
  assert.equal((await session.settle()).settlement, settlement);
  assert.equal(balance, 21);
  assert.equal(debitCalls, 1);
  assert.deepEqual([...ledger], [[settlement.settlementId, 9]]);

  const next = createTaxiRideSession();
  next.requestRide(hail);
  next.board();
  next.updateMeter(2300);
  assert.notEqual(next.arrive(destination).settlement.settlementId, settlement.settlementId);
});

test('扣费失败可使用原结算键重试', async () => {
  const keys = [];
  const session = createTaxiRideSession({ debitFare: ({ settlementId }) => {
    keys.push(settlementId);
    return keys.length === 1 ? { ok: false, code: 'INSUFFICIENT_FUNDS' } : { ok: true };
  } });
  session.requestRide(hail);
  session.board();
  session.updateMeter(2300);
  const { settlement } = session.arrive(destination);
  assert.equal((await session.settle()).code, 'INSUFFICIENT_FUNDS');
  assert.equal(session.snapshot().status, 'arrived');
  assert.equal((await session.settle()).ride.status, 'settled');
  assert.deepEqual(keys, [settlement.settlementId, settlement.settlementId]);
});
