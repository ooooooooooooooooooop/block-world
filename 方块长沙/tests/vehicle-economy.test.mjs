import assert from 'node:assert/strict';
import test from 'node:test';
import { deriveDeliverySettlementId } from '../src/delivery-contract.mjs';
import { PRODUCTS, quoteProduct, quoteVehicleRental } from '../src/economy-catalog.mjs';
import { createEconomyState } from '../src/economy-core.mjs';
import { openEconomyStore } from '../src/economy-store.mjs';
import {
  normalizeLedgerEntry, quoteVehicleTradeIn, resolveUniversalVehicleEntitlement, VEHICLE_CATALOG,
} from '../src/vehicle-contract.mjs';
import { indexedDBFixture } from './delivery-ledger.test.mjs';

const NOW = Date.now();
const PRICING = { shopId: 'taiping-stall', hour: 8, weather: 'rain' };
const INITIAL_BALANCE = 5_000_000;
const funded = (balance = INITIAL_BALANCE) => ({ ...createEconomyState(), balance });
const ownership = (snapshot, vehicleId, nowMs = NOW) =>
  resolveUniversalVehicleEntitlement(snapshot, vehicleId, nowMs).mode;

const fixedPriceModels = new Set(Object.values(VEHICLE_CATALOG).filter(v => v.fixedPrice).map(v => v.id));
for (const { id: vehicleId, price, singleRentalPrice, dayRentalPrice } of Object.values(VEHICLE_CATALOG)) {
  test(`${vehicleId}: purchase, trial, both rental modes and trade-in`, async t => {
    const store = openEconomyStore({ ...indexedDBFixture({ legacy: funded() }), canMountVehicle: () => true });
    t.after(() => store.close());
    const trial = { operationId: 'trial', vehicleId, nowMs: NOW, durationMs: 500 };
    const rent = { operationId: 'rent', vehicleId, nowMs: NOW, mode: 'single-rent', pricingContext: PRICING };
    const buy = { operationId: 'buy', sku: vehicleId, pricingContext: PRICING };
    const trade = { operationId: 'trade', vehicleId, nowMs: NOW };

    if (price === 0) {
      assert.equal(vehicleId, 'bike');
      assert.equal((await store.purchase(buy)).code, 'unknown_sku');
      assert.equal((await store.startTestDrive(trial)).code, 'vehicle_required');
      assert.equal((await store.rentVehicle(rent)).code, 'vehicle_required');
      assert.equal((await store.tradeInVehicle(trade)).code, 'vehicle_required');
      const { snapshot } = await store.snapshot();
      assert.equal(ownership(snapshot, vehicleId), 'free');
      assert.equal(snapshot.balance, INITIAL_BALANCE);
      assert.deepEqual(snapshot.ledger, []);
      return;
    }

    assert.equal(PRODUCTS[vehicleId].effect.modelId, vehicleId);
    assert.equal(quoteProduct(vehicleId), price);
    const priceScale = fixedPriceModels.has(vehicleId) ? 1 : 0.88;
    const purchasePrice = Math.round(price * priceScale);
    assert.equal(quoteProduct(vehicleId, PRICING), purchasePrice);
    const started = await store.startTestDrive(trial);
    assert.equal(started.ok, true);
    assert.equal(started.snapshot.balance, INITIAL_BALANCE);
    assert.deepEqual(started.snapshot.inventory, {});
    assert.deepEqual(started.snapshot.ledger, []);
    assert.equal(ownership(started.snapshot, vehicleId), 'test-drive');
    assert.equal(ownership(started.snapshot, vehicleId, NOW + 500), 'free');
    assert.equal((await store.startTestDrive(trial)).code, 'duplicate_operation');
    assert.equal((await store.tradeInVehicle(trade)).code, 'vehicle_required');

    const single = await store.rentVehicle(rent);
    assert.equal(single.ok, true);
    const singlePrice = Math.round(singleRentalPrice * priceScale);
    assert.equal(single.snapshot.balance, INITIAL_BALANCE - singlePrice);
    assert.equal(ownership(single.snapshot, vehicleId), 'single-rent');
    assert.equal(single.snapshot.vehicleRental.remainingUses, 1);
    assert.equal((await store.rentVehicle({ ...rent, operationId: 'overlap' })).code, 'vehicle_rental_active');
    const ride = { operationId: 'ride', kind: vehicleId };
    const mounted = await store.beginVehicleRide(ride);
    assert.equal(mounted.ok, true);
    assert.equal(ownership(mounted.snapshot, vehicleId), 'free');
    assert.equal((await store.endVehicleRide(ride)).ok, true);

    const day = await store.rentVehicle({ ...rent, operationId: 'day', mode: 'day-rent' });
    assert.equal(day.ok, true);
    const dayPrice = Math.round(dayRentalPrice * priceScale);
    assert.equal(day.snapshot.ledger.at(-1).amount, -dayPrice);
    assert.equal(ownership(day.snapshot, vehicleId), 'day-rent');
    assert.equal(ownership(day.snapshot, vehicleId, NOW + 86_400_000), 'free');
    const dayMounted = await store.beginVehicleRide({ ...ride, operationId: 'day-ride' });
    assert.equal(dayMounted.ok, true);
    assert.equal(ownership(dayMounted.snapshot, vehicleId), 'day-rent');
    assert.equal((await store.tradeInVehicle(trade)).code, 'vehicle_required');

    const purchased = await store.purchase(buy);
    assert.equal(purchased.ok, true);
    assert.equal(ownership(purchased.snapshot, vehicleId), 'owned');
    const sold = await store.tradeInVehicle({ ...trade, paidPrice: price * 100 });
    assert.equal(sold.ok, true);
    assert.equal(ownership(sold.snapshot, vehicleId), 'free');
    const reclaimed = quoteVehicleTradeIn(vehicleId, purchasePrice);
    assert.deepEqual(sold.snapshot.ledger.map(row => row.amount), [-singlePrice, -dayPrice, -purchasePrice, reclaimed]);
    assert.equal(sold.snapshot.balance, INITIAL_BALANCE - singlePrice - dayPrice - purchasePrice + reclaimed);
    assert.equal((await store.tradeInVehicle(trade)).code, 'duplicate_operation');
    assert.equal((await store.tradeInVehicle({ ...trade, operationId: 'another-sale' })).code, 'vehicle_required');
  });
}

test('legacy scooter trade-in uses the recorded payment and a later sale uses the new receipt', async t => {
  const sku = 'scooter';
  const oldOrder = { operationId: 'old', sku, quantity: 1, amount: 100 };
  const legacy = {
    ...funded(), inventory: { scooter: 1 }, orders: { old: oldOrder }, operations: { old: 'purchase' },
  };
  delete legacy.ledger;
  const store = openEconomyStore({ ...indexedDBFixture({ legacy }), pricingContext: PRICING });
  t.after(() => store.close());
  assert.deepEqual((await store.snapshot()).snapshot.ledger, []);
  const trade = { operationId: 'trade-old', vehicleId: sku, nowMs: NOW };
  const original = await store.tradeInVehicle(trade);
  assert.equal(original.snapshot.balance - legacy.balance, 70);
  const purchase = await store.purchase({ operationId: '2', sku });
  const paidPrice = quoteProduct(sku, PRICING);
  assert.equal(purchase.snapshot.balance, original.snapshot.balance - paidPrice);
  const again = await store.tradeInVehicle({ ...trade, operationId: 'trade-new' });
  assert.equal(again.snapshot.balance - purchase.snapshot.balance, quoteVehicleTradeIn(sku, paidPrice));
  assert.ok(again.snapshot.balance < original.snapshot.balance);
  assert.equal(again.snapshot.ledger.at(-1).meta.paidPrice, paidPrice);

  const unverified = { ...funded(), inventory: { scooter: 1 } };
  const missingReceipt = openEconomyStore(indexedDBFixture({ legacy: unverified }));
  t.after(() => missingReceipt.close());
  assert.equal((await missingReceipt.tradeInVehicle(trade)).code, 'vehicle_payment_unverified');
  assert.deepEqual((await missingReceipt.snapshot()).snapshot.inventory, unverified.inventory);
});

test('ledger records one signed, validated movement per successful operation and retains the newest 200', async t => {
  const fixture = indexedDBFixture();
  const runId = 'cargo-run';
  const route = {
    routeId: 'route', version: 1, checkpoints: [{ id: 'finish' }], minRideMs: 1, minRideDistance: 1, reward: 50,
  };
  const store = openEconomyStore({
    ...fixture,
    deliveryWorld: { getRoute: () => route, verifyCheckpoint: () => true, canComplete: () => true },
  });
  t.after(() => store.close());
  const activity = { activityId: 'street-stall-order', settlementId: '摊位一', outcome: 'good' };
  assert.ok((await store.settle(activity)).ok);
  assert.equal((await store.settle(activity)).code, 'duplicate_settlement');
  assert.ok((await store.purchase({ operationId: '道具购买', sku: 'confetti-cannon' })).ok);
  assert.ok((await store.beginDelivery({ operationId: runId, routeId: route.routeId })).ok);
  assert.ok((await store.advanceDelivery({
    runId, checkpointId: 'finish', evidence: { activeRideMs: 1, riddenDistance: 1 },
  })).ok);
  assert.ok((await store.completeDelivery({ runId, settlementId: deriveDeliverySettlementId(runId) })).ok);
  const catchId = 'fish';
  assert.ok((await store.beginFishingCast({ castId: catchId })).ok);
  assert.ok((await store.keepCatch({ catchId, speciesId: 'topmouth-culter', weightG: 590, lengthCm: 38 })).ok);
  assert.ok((await store.sellCatch({ catchId })).ok);
  const rented = await store.rentVehicle({
    operationId: 'rent', vehicleId: 'skateboard', mode: 'day-rent', nowMs: NOW,
  });
  assert.ok(rented.ok);
  const rows = rented.snapshot.ledger;
  assert.deepEqual(rows.map(({ kind }) => kind), ['activity', 'purchase', 'delivery', 'fish-sale', 'rent-vehicle']);
  assert.deepEqual(rows.map(({ amount }) => amount), [20, -15, 50, 47, -15]);
  let balance = 0;
  for (const row of rows) {
    assert.deepEqual(normalizeLedgerEntry(row), row);
    balance += row.amount;
    assert.equal(row.balanceAfter, balance);
  }
  assert.equal(balance, rented.snapshot.balance);
  for (let index = 0; index < 200; index += 1) {
    assert.ok((await store.settle({ ...activity, settlementId: `activity-${index}` })).ok);
  }
  const { snapshot } = await store.snapshot();
  assert.equal(snapshot.ledger.length, 200);
  assert.equal(new Set(snapshot.ledger.map(row => row.id)).size, 200);
  assert.equal(snapshot.ledger[0].meta.settlementId, 'activity-0');
  assert.equal(snapshot.ledger.reduce((sum, row) => sum + row.amount, balance), snapshot.balance);
});

test('failed IndexedDB commits roll back ownership, balance, ledger and operation dedupe', async t => {
  const fixture = indexedDBFixture({ legacy: funded(350) });
  const store = openEconomyStore(fixture);
  const other = openEconomyStore(fixture);
  t.after(() => { store.close(); other.close(); });
  const vehicleId = 'skateboard';
  const trial = { operationId: 'trial', vehicleId, nowMs: NOW, durationMs: 100 };
  const rent = { operationId: 'rent', vehicleId, mode: 'day-rent', nowMs: NOW, pricingContext: PRICING };
  const buy = { operationId: 'buy', sku: vehicleId };
  const trade = { operationId: 'trade', vehicleId, nowMs: NOW };
  for (const [method, input, delta] of [
    ['startTestDrive', trial, 0],
    ['rentVehicle', rent, -quoteVehicleRental(vehicleId, rent.mode, PRICING)],
    ['purchase', buy, -quoteProduct(vehicleId)],
    ['tradeInVehicle', trade, quoteVehicleTradeIn(vehicleId)],
  ]) {
    const baseline = (await other.snapshot()).snapshot;
    let draft;
    fixture.beforeCommit((tx, staged) => { draft = staged; tx.abort(); });
    assert.equal((await store[method](input)).code, 'transaction_aborted');
    assert.equal(draft.balance, baseline.balance + delta);
    assert.equal(draft.ledger.length, baseline.ledger.length + (delta === 0 ? 0 : 1));
    assert.ok(Object.hasOwn(draft.operations, input.operationId));
    assert.deepEqual((await other.snapshot()).snapshot, baseline);
    const results = await Promise.all([store[method](input), other[method](input)]);
    assert.deepEqual(results.map(result => result.code).sort(), ['duplicate_operation', 'ok']);
  }
});
