import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { MILK_TEA_BRANDS } from '../src/changsha-milktea.mjs';
import { createEconomyState, debitCityLife, ECONOMY_CODES as C, readEconomyState } from '../src/economy-core.mjs';
import { FASHION_ITEMS, FASHION_SHOP, quoteServiceTransaction } from '../src/fashion-barber.mjs';
import * as storeApi from '../src/economy-store.mjs';
import * as uiApi from '../src/economy-ui.mjs';
import { indexedDBFixture } from './delivery-ledger.test.mjs';

const { openEconomyStore } = storeApi;
const { commitCityLifeDebit, commitFoodOrder } = uiApi;

function oldSave() {
  const state = createEconomyState();
  for (const key of ['driver', 'homes', 'garageSlots', 'vehicleLocations', 'receipts']) delete state[key];
  return {
    ...state,
    schemaVersion: 1,
    balance: 542,
    inventory: { scooter: 1, 'iced-drink': 2 },
    vehiclePurchaseIds: { scooter: 'old-scooter' },
    orders: { 'old-scooter': { operationId: 'old-scooter', sku: 'scooter', quantity: 1, amount: 3999 } },
    operations: { 'old-scooter': 'purchase', 'old-run': 'begin-delivery' },
    settlements: { 'old-payment': { amount: 20 } },
    fishBasket: { 'old-fish': { catchId: 'old-fish', speciesId: 'crucian-carp', weightG: 400, lengthCm: 24 } },
    fishReceipts: { 'old-fish': { castId: 'old-fish', catchId: 'old-fish', status: 'kept' } },
    vehicleRental: { kind: 'scooter', remainingUses: 1 },
    delivery: { ...state.delivery, runId: 'old-run', routeId: 'old-route', status: 'active',
      acceptedAt: 42, nextCheckpoint: 1, activeRideMs: 5000, riddenDistance: 100 },
  };
}

test('v1 assets survive reading and migration, and the original is saved atomically', async t => {
  const legacy = oldSave();
  delete legacy.schemaVersion;
  const fixture = indexedDBFixture({ legacy });
  const store = openEconomyStore(fixture);
  t.after(() => store.close());

  const { snapshot } = await store.snapshot();
  for (const [key, value] of Object.entries(legacy)) assert.deepEqual(snapshot[key], value, key);
  assert.equal(snapshot.schemaVersion, 2);
  assert.deepEqual(snapshot.driver, { activeOrder: null, reputation: 0, historyReceiptIds: [] });
  for (const key of ['homes', 'garageSlots', 'vehicleLocations']) assert.deepEqual(snapshot[key], {});
  assert.deepEqual(snapshot.receipts, { operations: {}, business: {} });
  assert.deepEqual(fixture.committed(), legacy);
  assert.equal(readEconomyState({ ...legacy, schemaVersion: 1 }).snapshot.schemaVersion, 2);

  fixture.beforeCommit(tx => tx.abort());
  assert.equal((await commitCityLifeDebit(store, bill('after-upgrade'))).code, C.TRANSACTION_ABORTED);
  assert.deepEqual(fixture.committed(), legacy);
  assert.equal((await commitCityLifeDebit(store, bill('after-upgrade'))).ok, true);
  const committed = fixture.committed();
  assert.deepEqual(committed.legacySnapshot, legacy);
  assert.deepEqual(committed.operations, { ...legacy.operations, 'after-upgrade': 'taxi-fare' });
  assert.equal(committed.balance, legacy.balance - 8);
  for (const key of Object.keys(legacy).filter(key => !['operations', 'ledger', 'balance'].includes(key))) {
    assert.deepEqual(committed[key], legacy[key], key);
  }
});

test('city-life UI exports the store adapters and has no IndexedDB opening', async () => {
  const source = await readFile(new URL('../src/economy-ui.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /indexedDB\s*(?:\.\s*open|\[\s*['"]open['"]\s*\])/);
  for (const name of ['commitCityLifeDebit', 'commitFoodOrder', 'commitNoodleShiftPay']) {
    assert.equal(uiApi[name], storeApi[name]);
    assert.equal(uiApi[name].length, 3);
  }
});

function bill(operationId, settlementId = operationId, amount = 8) {
  return { operationId, kind: 'taxi-fare',
    quote: () => ({ ok: true, amount, label: 'Taxi', meta: { settlementId } }) };
}

test('an already paid legacy taxi bill can clear the caller retry without paying again', async t => {
  const operationId = 'taxi:old';
  const entry = { id: 'ledger:1', at: 42, kind: 'taxi-fare', amount: -8, balanceAfter: 20,
    label: 'Taxi', meta: { operationId, settlementId: operationId } };
  const legacy = { ...oldSave(), balance: 20, operations: { [operationId]: 'taxi-fare' }, ledger: [entry] };
  const fixture = indexedDBFixture({ legacy });
  const store = openEconomyStore(fixture);
  t.after(() => store.close());
  assert.deepEqual((await commitCityLifeDebit(store, bill(operationId))).receipt, entry);
  assert.equal((await commitCityLifeDebit(store, bill(operationId, operationId, 9))).code, C.DUPLICATE_OPERATION);
  assert.deepEqual(fixture.committed(), legacy);
});

test('v2 asset fields stay intact when an existing store operation commits', async t => {
  const assets = {
    driver: { activeOrder: { orderId: 'driver-1' }, reputation: 3, historyReceiptIds: ['driver-0'] },
    homes: { house: { ownership: 'owned' } },
    garageSlots: { 'house/a': 'old-scooter' },
    vehicleLocations: { 'old-scooter': { state: 'stored', homeId: 'house', slotId: 'a' } },
  };
  const fixture = indexedDBFixture({ legacy: { ...oldSave(), schemaVersion: 2, ...assets } });
  const store = openEconomyStore(fixture);
  t.after(() => store.close());
  assert.ok((await store.settle({ activityId: 'street-stall-order', settlementId: 'v2', outcome: 'good' })).ok);
  const committed = fixture.committed();
  for (const [key, value] of Object.entries(assets)) assert.deepEqual(committed[key], value, key);
  assert.equal(committed.legacySnapshot, undefined);
});

test('taxi operation and settlement IDs survive display rollover, reopen and a concurrent retry', async t => {
  const fixture = indexedDBFixture({ legacy: { ...createEconomyState(), balance: 32 } });
  const firstTab = openEconomyStore(fixture);
  const secondTab = openEconomyStore(fixture);
  t.after(() => { firstTab.close(); secondTab.close(); });
  const input = bill('op-fare', 'fare-1');
  const [first, retry] = await Promise.all([firstTab, secondTab].map(store => commitCityLifeDebit(store, input)));
  assert.ok(first.ok && retry.ok);
  assert.equal(retry.replayed, true);
  assert.deepEqual(retry.receipt, first.receipt);
  assert.deepEqual(retry.effects, []);
  assert.equal(fixture.openings.length, 2);
  assert.equal(fixture.committed().balance, 24);

  for (let index = 0; index < 200; index++) {
    assert.ok((await firstTab.settle({ activityId: 'street-stall-order', settlementId: `shift-${index}`, outcome: 'good' })).ok);
  }
  firstTab.close();
  secondTab.close();
  const reopened = openEconomyStore(fixture);
  t.after(() => reopened.close());
  const current = fixture.committed();
  assert.equal(current.ledger.length, 200);
  assert.ok(current.ledger.every(row => row.kind === 'activity'));
  assert.deepEqual((await commitCityLifeDebit(reopened, input)).receipt, first.receipt);
  assert.equal((await commitCityLifeDebit(reopened, bill('op-fare', 'fare-1', 9))).code, C.DUPLICATE_OPERATION);
  assert.equal((await commitCityLifeDebit(reopened, bill('different-op', 'fare-1'))).code, C.DUPLICATE_OPERATION);
  assert.deepEqual(fixture.committed(), current);
});

test('food replay returns the original receipt without location checks or new effects', async t => {
  const fixture = indexedDBFixture({ legacy: { ...createEconomyState(), balance: 40 } });
  const store = openEconomyStore(fixture);
  t.after(() => store.close());
  const request = { operationId: 'tea', kind: 'milk-tea', order: { drinkId: 'orchid-latte', size: 'medium' },
    playerPosition: () => MILK_TEA_BRANDS[0] };
  const paid = await commitFoodOrder(store, request);
  assert.equal(paid.effects[0].type, 'prepared-food');
  const retry = await commitFoodOrder(store, { ...request, order: { size: 'medium', drinkId: 'orchid-latte' },
    playerPosition: () => assert.fail('An already paid order was quoted again') });
  assert.deepEqual(retry.receipt, paid.receipt);
  assert.deepEqual(retry.effects, []);
  assert.equal((await commitFoodOrder(store, { ...request, order: { ...request.order, size: 'large' } })).code,
    C.DUPLICATE_OPERATION);
  assert.equal(fixture.openings.length, 1);
  assert.equal(fixture.committed().balance, paid.snapshot.balance);
});

for (const explicitIntent of [false, true]) {
  test(`appearance debit replays after spending the full balance (${explicitIntent ? 'explicit intent' : 'legacy caller'})`, async t => {
    const item = FASHION_ITEMS.find(entry => entry.id === 'canvas-cap');
    const intent = { shopId: FASHION_SHOP.id, itemId: item.id, changes: {} };
    const initial = { ...createEconomyState(), balance: item.priceYuan };
    const fixture = indexedDBFixture({ legacy: initial });
    const store = openEconomyStore(fixture);
    t.after(() => store.close());

    function quoteAt(playerPos) {
      return state => {
        const order = quoteServiceTransaction({ ...intent, playerPos, balance: state.balance });
        return order.ok ? { ...order, amount: order.priceYuan, label: item.name,
          meta: { shopId: intent.shopId, itemId: intent.itemId } } : order;
      };
    }

    const input = { operationId: 'service:cap', kind: 'appearance-service', quote: quoteAt(FASHION_SHOP),
      ...(explicitIntent ? { intent } : {}) };
    let state = initial;
    const debitCore = input => {
      const result = debitCityLife(state, input);
      state = result.snapshot ?? state;
      return result;
    };
    const debitStore = input => commitCityLifeDebit(store, input);
    for (const debit of [debitCore, debitStore]) {
      const paid = await debit(input);
      assert.equal(paid.ok, true);
      assert.equal(paid.snapshot.balance, 0);
      assert.equal(paid.snapshot.ledger.length, 1);
      assert.equal(input.quote(paid.snapshot).code, 'INSUFFICIENT_FUNDS');
      const retry = explicitIntent ? { ...input, intent: { changes: {}, itemId: item.id, shopId: FASHION_SHOP.id },
        quote: () => assert.fail('An already paid service was quoted again') } : input;
      const away = quoteAt({ x: FASHION_SHOP.x + FASHION_SHOP.radiusMeters + 1, z: FASHION_SHOP.z });
      assert.equal(away(paid.snapshot).code, 'OUT_OF_SHOP_RANGE');
      for (const request of [retry, { ...input, quote: away }]) {
        const result = await debit(request);
        assert.equal(result.ok, true);
        assert.equal(result.code, 'ok');
        assert.equal(result.replayed, true);
        assert.deepEqual(result.receipt, paid.receipt);
        assert.deepEqual(result.effects, []);
        assert.deepEqual(result.snapshot, paid.snapshot);
      }

      const conflict = explicitIntent ? { ...retry, intent: { ...intent, itemId: 'cotton-tee' } }
        : { ...input, quote: () => ({ ...input.quote(initial), amount: item.priceYuan + 1 }) };
      assert.equal((await debit(conflict)).code, C.DUPLICATE_OPERATION);
      assert.equal((await debit({ ...input, kind: 'taxi-fare', quote: away })).code, C.DUPLICATE_OPERATION);
      if (!explicitIntent) {
        assert.equal((await debit({ ...input, quote: () => ({ ok: false, code: 'UNKNOWN_SERVICE_ITEM' }) })).code,
          C.DUPLICATE_OPERATION);
      }
    }
    const stored = fixture.committed();
    assert.equal(stored.balance, 0);
    assert.equal(stored.ledger.length, 1);
  });
}

test('unavailable storage, blocked opens and security exceptions degrade without quoting', async t => {
  for (const indexedDB of [undefined, null,
    { open() { throw new DOMException('Private storage disabled', 'SecurityError'); } },
    { open() {
      const request = {};
      queueMicrotask(() => request.onerror());
      return request;
    } },
    { open() {
      const request = {};
      queueMicrotask(() => request.onblocked());
      return request;
    } },
  ]) {
    const store = openEconomyStore({ indexedDB });
    t.after(() => store.close());
    const result = await commitCityLifeDebit(store, { ...bill('taxi-1'),
      quote: () => assert.fail('Quote ran without storage') });
    assert.deepEqual(result, { ok: false, code: C.DB_UNAVAILABLE, snapshot: null, effects: [] });
  }
});

test('versionchange closes the connection and subsequent city-life writes degrade', async t => {
  const fixture = indexedDBFixture();
  const store = openEconomyStore(fixture);
  t.after(() => store.close());
  assert.ok((await store.snapshot()).ok);
  fixture.connections[0].onversionchange();
  assert.throws(() => fixture.connections[0].transaction('ledger', 'readwrite'));
  assert.equal((await commitCityLifeDebit(store, bill('taxi-1'))).code, C.DB_UNAVAILABLE);
});
