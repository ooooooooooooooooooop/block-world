import test from 'node:test';
import assert from 'node:assert/strict';
import { quoteProduct, quoteSharedRideFee, SHARED_MOBILITY_RATES } from '../src/economy-catalog.mjs';
import { createEconomyState } from '../src/economy-core.mjs';
import { openEconomyStore } from '../src/economy-store.mjs';
import { indexedDBFixture } from './delivery-ledger.test.mjs';

const hour = 3_600_000;
const quarterHour = hour / 4;
const nowMs = 1_800_000_000_000;

test('shared rides charge per started interval and cars also charge for distance with a minimum', () => {
  assert.deepEqual(Object.keys(SHARED_MOBILITY_RATES), ['shared-bike', 'shared-ebike', 'shared-car']);
  for (const [kind, intervalMs, fee] of [
    ['shared-bike', hour / 2, 2], ['shared-ebike', quarterHour, 3],
  ]) {
    assert.equal(quoteSharedRideFee(kind, 0), 0);
    assert.equal(quoteSharedRideFee(kind, 1), fee);
    assert.equal(quoteSharedRideFee(kind, intervalMs, 10), fee);
    assert.equal(quoteSharedRideFee(kind, intervalMs + 1), 2 * fee);
  }
  assert.equal(quoteSharedRideFee('shared-car', 0), 15);
  assert.equal(quoteSharedRideFee('shared-car', quarterHour, 9), 15);
  assert.equal(quoteSharedRideFee('shared-car', quarterHour, 11), 16);
  assert.equal(quoteSharedRideFee('shared-car', hour), 20);
  assert.equal(quoteSharedRideFee('shared-car', hour + 1), 25);
  assert.equal(quoteSharedRideFee('shared-car', hour, 7), 27);
  assert.equal(quoteSharedRideFee('shared-car', hour, 7.4), 27);
  assert.equal(quoteSharedRideFee('shared-car', hour, 7.5), 28);
  assert.equal(quoteSharedRideFee('bike', hour), null);
  assert.equal(quoteSharedRideFee('shared-car', -1), null);
  assert.equal(quoteSharedRideFee('shared-car', Infinity), null);
  for (const distance of [-1, Infinity, NaN, '7', Number.MAX_SAFE_INTEGER]) {
    assert.equal(quoteSharedRideFee('shared-car', hour, distance), null);
  }
});

test('shared ride rejects an unaffordable scan and persists a funded ride without charging before return', async t => {
  for (const [kind, requiredBalance] of Object.entries({ 'shared-bike': 2, 'shared-ebike': 3, 'shared-car': 15 })) {
    const fixture = indexedDBFixture({ legacy: { ...createEconomyState(), balance: requiredBalance - 1 } });
    const store = openEconomyStore(fixture);
    t.after(() => store.close());
    const start = { operationId: `scan:${kind}`, kind, nowMs };
    assert.equal((await store.startSharedRide(start)).code, 'insufficient_funds');
    assert.equal(fixture.committed().operations[start.operationId], undefined);
    const funded = await store.settle({
      activityId: 'street-stall-order', settlementId: 'shift', outcome: 'standard',
    });
    const { snapshot } = await store.startSharedRide(start);
    assert.deepEqual(snapshot.sharedRide, { rideId: start.operationId, kind, startedAt: nowMs });
    assert.equal(snapshot.balance, funded.snapshot.balance);
    assert.deepEqual(snapshot.ledger, funded.snapshot.ledger);
    assert.equal((await store.startSharedRide(start)).code, 'duplicate_operation');
    assert.equal((await store.startSharedRide({ ...start, operationId: 'another-scan' })).code, 'ride_active');
  }
});

test('shared return is atomic across connections, including failed commit and duplicate retries', async t => {
  const fixture = indexedDBFixture({ legacy: { ...createEconomyState(), balance: 15 } });
  const first = openEconomyStore(fixture);
  const second = openEconomyStore(fixture);
  t.after(() => { first.close(); second.close(); });
  const started = await first.startSharedRide({ operationId: 'scan', kind: 'shared-car', nowMs });
  const rideId = started.snapshot.sharedRide.rideId;
  const returning = { operationId: 'return', rideId, nowMs: nowMs + hour, distanceKm: 7 };
  assert.equal((await second.settleSharedRide({ ...returning, rideId: 'other' })).code, 'no_active_ride');
  assert.equal((await second.settleSharedRide({ ...returning, nowMs: nowMs - 1 })).code, 'invalid_vehicle_input');
  assert.equal((await second.settleSharedRide({ ...returning, distanceKm: -1 })).code, 'invalid_vehicle_input');
  assert.equal((await second.settleSharedRide(returning)).code, 'insufficient_funds');
  assert.deepEqual((await second.snapshot()).snapshot, started.snapshot);

  const funded = await first.settle({
    activityId: 'street-skill-challenge', settlementId: 'shift', outcome: 'standard',
  });
  fixture.beforeCommit(tx => tx.abort());
  assert.equal((await second.settleSharedRide(returning)).code, 'transaction_aborted');
  assert.deepEqual((await first.snapshot()).snapshot, funded.snapshot);
  const [returned, replay] = await Promise.all([
    second.settleSharedRide(returning), first.settleSharedRide(returning),
  ]);
  assert.equal(returned.code, 'ok');
  assert.equal(replay.code, 'duplicate_operation');
  assert.equal((await first.settleSharedRide({ ...returning, operationId: 'retry-new-id' })).code, 'no_active_ride');
  const { snapshot } = await first.snapshot();
  assert.equal(snapshot.sharedRide, null);
  assert.equal(snapshot.balance, 8);
  assert.equal(snapshot.ledger.length, 2);
  const bill = snapshot.ledger.at(-1);
  assert.equal(bill.kind, 'shared-ride');
  assert.equal(bill.amount, -27);
  assert.equal(bill.balanceAfter, 8);
  assert.equal(bill.at, returning.nowMs);
  assert.deepEqual(bill.meta, {
    rideId, kind: 'shared-car', operationId: 'return', startedAt: nowMs, endedAt: returning.nowMs,
    durationMs: hour, distanceKm: 7,
  });
});

test('strict fishing requires paid gear and consumes one bait while preserving a purchased rod', async t => {
  const store = openEconomyStore(indexedDBFixture({ legacy: { ...createEconomyState(), balance: 60 } }));
  t.after(() => store.close());
  const cast = { castId: 'cast', requirePaidGear: true, rodSku: 'bamboo-rod', baitSku: 'plain-bait-pack' };
  assert.equal(quoteProduct(cast.rodSku), 45);
  assert.equal(quoteProduct(cast.baitSku), 10);
  assert.equal((await store.beginFishingCast({ castId: 'default-gear', requirePaidGear: true })).code,
    'insufficient_stock');
  assert.equal((await store.beginFishingCast(cast)).code, 'insufficient_stock');
  assert.equal((await store.purchase({ operationId: 'buy-rod', sku: cast.rodSku })).code, 'ok');
  assert.equal((await store.beginFishingCast(cast)).code, 'insufficient_stock');
  const purchased = await store.purchase({ operationId: 'buy-bait', sku: cast.baitSku });
  assert.equal(purchased.code, 'ok');
  assert.equal(purchased.snapshot.balance, 5);
  assert.equal(purchased.snapshot.inventory[cast.baitSku], 20);
  assert.equal((await store.beginFishingCast({ ...cast, rodSku: 'basic-rod' })).code, 'insufficient_stock');
  assert.equal((await store.beginFishingCast({ ...cast, baitSku: 'plain-bait' })).code, 'insufficient_stock');
  const gear = { rodSku: cast.rodSku, baitSku: cast.baitSku };
  assert.equal((await store.selectFishingGear({ operationId: 'select-gear', ...gear })).code, 'ok');
  const selectedCast = { castId: cast.castId, requirePaidGear: true };
  assert.equal((await store.beginFishingCast(selectedCast)).snapshot.inventory[cast.baitSku], 19);
  assert.equal((await store.beginFishingCast(cast)).code, 'duplicate_cast');
  for (let index = 2; index <= 20; index += 1) {
    const next = await store.beginFishingCast({ ...cast, castId: `cast-${index}` });
    assert.equal(next.code, 'ok');
    assert.equal(next.snapshot.inventory[cast.baitSku] ?? 0, 20 - index);
    assert.equal(next.snapshot.inventory[cast.rodSku], 1);
  }
  assert.equal((await store.beginFishingCast({ ...cast, castId: 'cast-21' })).code, 'insufficient_stock');
  assert.equal((await store.beginFishingCast({
    castId: 'legacy-cast', rodSku: 'basic-rod', baitSku: 'plain-bait',
  })).code, 'ok');
});

test('a rod rental pays for one cast and rolls back alongside bait if commit fails', async t => {
  const fixture = indexedDBFixture({ legacy: { ...createEconomyState(), balance: 30 } });
  const store = openEconomyStore(fixture);
  t.after(() => store.close());
  const cast = { castId: 'cast', requirePaidGear: true, rodSku: 'rod-rental', baitSku: 'plain-bait-pack' };
  const rent = { operationId: 'rent', sku: cast.rodSku };
  assert.equal(quoteProduct(rent.sku), 10);
  assert.equal((await store.purchase(rent)).snapshot.balance, 20);
  assert.equal((await store.purchase({ operationId: 'bait', sku: cast.baitSku, quantity: 2 })).code, 'ok');
  const before = (await store.snapshot()).snapshot;
  assert.equal(before.balance, 0);
  assert.equal(before.inventory[cast.baitSku], 40);
  fixture.beforeCommit(tx => tx.abort());
  assert.equal((await store.beginFishingCast(cast)).code, 'transaction_aborted');
  assert.deepEqual((await store.snapshot()).snapshot, before);
  assert.deepEqual((await store.beginFishingCast(cast)).snapshot.inventory, { 'plain-bait-pack': 39 });
  assert.equal((await store.beginFishingCast({ ...cast, castId: 'cast-2' })).code, 'insufficient_stock');
});

test('rain tires and heavy suspension persist, can be reset independently, and stay in inventory', async t => {
  const original = { ...createEconomyState(), balance: 3000 };
  const store = openEconomyStore(indexedDBFixture({ legacy: original }));
  t.after(() => store.close());
  const tire = 'scooter-tire-rain';
  const suspension = 'scooter-suspension-heavy';
  assert.equal((await store.equipVehiclePart({ operationId: 'no-scooter', sku: tire })).code, 'vehicle_required');
  assert.equal((await store.purchase({ operationId: 'buy-scooter', sku: 'scooter' })).code, 'ok');
  assert.equal((await store.equipVehiclePart({ operationId: 'no-tire', sku: tire })).code, 'insufficient_stock');
  for (const sku of [tire, suspension]) {
    assert.equal((await store.purchase({ operationId: `buy:${sku}`, sku })).code, 'ok');
    assert.equal((await store.equipVehiclePart({ operationId: `equip:${sku}`, sku })).code, 'ok');
  }
  const installed = (await store.snapshot()).snapshot.vehicleLoadout;
  assert.equal(installed.tire, tire);
  assert.equal(installed.suspension, suspension);
  const resetTire = await store.equipVehiclePart({ operationId: 'stock-tire', sku: 'scooter-stock-tire' });
  assert.equal(resetTire.snapshot.vehicleLoadout.tire, null);
  assert.equal(resetTire.snapshot.vehicleLoadout.suspension, suspension);
  assert.equal((await store.equipVehiclePart({
    operationId: 'stock-suspension', sku: 'scooter-stock-suspension',
  })).code, 'ok');
  const { snapshot } = await store.snapshot();
  assert.deepEqual(snapshot.vehicleLoadout, { ...original.vehicleLoadout, modelId: 'scooter' });
  assert.deepEqual(snapshot.inventory, { scooter: 1, [tire]: 1, [suspension]: 1 });
});
