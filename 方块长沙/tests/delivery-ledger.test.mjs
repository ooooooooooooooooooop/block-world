import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveDeliverySettlementId } from '../src/delivery-contract.mjs';
import { PRODUCTS } from '../src/economy-catalog.mjs';
import { openEconomyStore } from '../src/economy-store.mjs';
import { DEFAULT_VEHICLE_LOADOUT, resolveVehicleEntitlement } from '../src/scooter-contract.mjs';

// The adapter serializes transactions across connections. A put succeeds on the
// private draft before the simulated commit can be delayed or aborted.
export function indexedDBFixture({ failUpgrade = false, legacy } = {}) {
  let committed = new Map(legacy ? [['offline', structuredClone(legacy)]] : []);
  let initialized = Boolean(legacy);
  let transactionQueue = Promise.resolve();
  let beforeCommit;
  const openings = [];
  const connections = [];
  const indexedDB = {
    open(name, version) {
      openings.push({ name, version });
      const request = {};
      let closed = false;
      const db = {
        createObjectStore(store) {
          assert.equal(store, 'ledger');
          if (failUpgrade) throw new Error('schema write failed');
        },
        close() { closed = true; },
        transaction(store, mode) {
          assert.equal(closed, false);
          assert.equal(store, 'ledger');
          assert.ok(['readonly', 'readwrite'].includes(mode));
          const pending = [];
          let aborted = false;
          const tx = {
            abort() { aborted = true; },
            objectStore(name) {
              assert.equal(name, store);
              return {
                get(key) {
                  assert.equal(key, 'offline');
                  const read = {};
                  pending.push(draft => {
                    read.result = structuredClone(draft.get(key));
                    read.onsuccess();
                  });
                  return read;
                },
                put(value, key) {
                  assert.equal(mode, 'readwrite');
                  assert.equal(key, 'offline');
                  const write = {};
                  const copy = structuredClone(value);
                  pending.push(draft => {
                    draft.set(key, copy);
                    write.onsuccess?.();
                  });
                  return write;
                },
              };
            },
          };
          transactionQueue = transactionQueue.then(async () => {
            const draft = new Map(committed);
            while (pending.length > 0 && !aborted) pending.shift()(draft);
            if (mode === 'readwrite' && beforeCommit) {
              const hook = beforeCommit;
              beforeCommit = undefined;
              await hook(tx, draft.get('offline'));
            }
            if (aborted) {
              tx.onabort();
              return;
            }
            if (mode === 'readwrite') committed = draft;
            tx.oncomplete();
          });
          return tx;
        },
      };
      connections.push(db);
      queueMicrotask(() => {
        request.result = db;
        if (!initialized) {
          let aborted = false;
          request.transaction = { abort() { aborted = true; } };
          request.onupgradeneeded();
          if (aborted) {
            request.onerror();
            return;
          }
          initialized = true;
        }
        request.onsuccess();
      });
      return request;
    },
  };
  return {
    indexedDB, openings, connections,
    beforeCommit(hook) { beforeCommit = hook; },
    committed() { return structuredClone(committed.get('offline')); },
  };
}

const legacy = {
  namespace: 'offline', currency: 'changsha-coin', balance: PRODUCTS.scooter.price + 20, inventory: { 'iced-drink': 1 },
  equipment: {}, orders: { old: { sku: 'iced-drink' } }, settlements: {}, operations: { old: 'purchase' },
};
const order = { operationId: 'run-a', routeId: 'test-route' };
const complete = { runId: order.operationId, settlementId: deriveDeliverySettlementId(order.operationId) };
const leg = (checkpointId, activeRideMs = 10_000, riddenDistance = 100) =>
  ({ runId: complete.runId, checkpointId, evidence: { activeRideMs, riddenDistance } });
const route = {
  routeId: order.routeId, version: 1, checkpoints: [{ id: 'mid' }, { id: 'finish' }],
  minRideMs: 20_000, minRideDistance: 200, reward: 60,
};

function worldFixture() {
  let verifiedLeg;
  return {
    version: route.version,
    parked: false,
    vehicleKind: 'bike',
    pricingContext: { hour: 12, weather: 'clear' },
    getVehicleKind() { return this.vehicleKind; },
    getPricingContext() { return this.pricingContext; },
    getRoute(id) { return id === route.routeId ? { ...route, version: this.version } : null; },
    verifyCheckpoint(run, input) {
      return verifiedLeg?.runId === run.runId && verifiedLeg.checkpointId === input.checkpointId &&
        verifiedLeg.evidence.activeRideMs === input.evidence.activeRideMs &&
        verifiedLeg.evidence.riddenDistance === input.evidence.riddenDistance;
    },
    canComplete() { return this.parked; },
    advance(store, input) {
      verifiedLeg = input;
      return store.advanceDelivery(input);
    },
  };
}

// economy-store.test.mjs also imports the transaction fixture from this file.
if (import.meta.main) {
  test('two connections can only buy the scooter once and migrate the legacy ledger', async () => {
    const fixture = indexedDBFixture({ legacy });
    const first = openEconomyStore(fixture);
    const second = openEconomyStore(fixture);
    const { snapshot } = await first.snapshot();
    assert.deepEqual(snapshot.vehicleLoadout, DEFAULT_VEHICLE_LOADOUT);
    assert.equal(snapshot.vehicleRental, null);
    assert.equal(snapshot.vehicleRide, null);
    assert.equal(snapshot.delivery.status, 'idle');
    const results = await Promise.all([
      first.purchase({ operationId: 'scooter-a', sku: 'scooter' }),
      second.purchase({ operationId: 'scooter-b', sku: 'scooter' }),
    ]);
    assert.deepEqual(results.map(result => result.code).sort(), ['already_owned', 'ok']);
    const migrated = fixture.committed();
    assert.equal(migrated.balance, 20);
    assert.deepEqual(migrated.inventory, { ...legacy.inventory, scooter: 1 });
    assert.deepEqual(migrated.orders.old, legacy.orders.old);
    assert.equal(migrated.operations.old, 'purchase');
    assert.equal(resolveVehicleEntitlement(migrated, 'bike').source, 'free');
    first.close();
    second.close();
  });

  test('delivery rejects forged amounts, invalid ride evidence, stale versions and unparked handoff', async () => {
    const deliveryWorld = worldFixture();
    const fixture = indexedDBFixture({ legacy });
    const store = openEconomyStore({ ...fixture, deliveryWorld });
    assert.equal((await store.beginDelivery({ ...order, amount: 99999 })).code, 'invalid_delivery_input');
    assert.equal((await store.beginDelivery({ ...order, routeId: 'fake' })).code, 'unknown_delivery_route');
    assert.equal((await store.beginDelivery({ ...order, operationId: 'old' })).code, 'duplicate_operation');
    assert.equal((await store.beginDelivery(order)).ok, true);
    assert.equal((await store.beginDelivery(order)).code, 'duplicate_operation');
    assert.equal((await store.beginDelivery({ ...order, operationId: 'run-b' })).code, 'delivery_active');
    assert.equal((await store.advanceDelivery(leg('finish'))).code, 'invalid_checkpoint');
    assert.equal((await store.advanceDelivery(leg('mid'))).code, 'invalid_ride_evidence');
    assert.equal((await deliveryWorld.advance(store, leg('mid', 0, 0))).code, 'invalid_ride_evidence');
    assert.equal((await deliveryWorld.advance(store, leg('mid'))).ok, true);
    assert.equal((await store.advanceDelivery(leg('mid'))).code, 'invalid_checkpoint');
    assert.equal((await deliveryWorld.advance(store, leg('finish', 1, 1))).code, 'delivery_incomplete');
    assert.equal((await store.completeDelivery(complete)).code, 'delivery_incomplete');
    assert.equal((await deliveryWorld.advance(store, leg('finish'))).ok, true);

    assert.equal((await store.settle({
      activityId: 'street-delivery', settlementId: complete.settlementId, outcome: 'excellent',
    })).code, 'unknown_activity');
    assert.equal((await store.completeDelivery({ ...complete, amount: 99999 })).code, 'invalid_delivery_input');
    assert.equal((await store.completeDelivery({ ...complete, settlementId: 'forged' })).code, 'invalid_delivery_input');
    assert.equal((await store.completeDelivery(complete)).code, 'invalid_delivery_endpoint');
    deliveryWorld.parked = true;
    deliveryWorld.version++;
    assert.equal((await store.completeDelivery(complete)).code, 'delivery_version_changed');
    assert.equal(fixture.committed().balance, legacy.balance);
    assert.equal((await store.cancelDelivery({ runId: complete.runId })).snapshot.delivery.status, 'cancelled');
    assert.equal((await store.completeDelivery(complete)).code, 'no_active_delivery');
    assert.equal((await store.beginDelivery(order)).code, 'duplicate_operation');
    store.close();
  });

  test('the ledger checks freight capacity and entitlement while single delivery remains free', async () => {
    const deliveryWorld = worldFixture();
    const fixture = indexedDBFixture({ legacy: { ...legacy, inventory: { 'cargo-trike': 1 } } });
    const store = openEconomyStore({ ...fixture, deliveryWorld });
    const bulk = { ...order, cargoTier: 'bulk' };
    assert.equal((await store.beginDelivery(bulk)).code, 'delivery_vehicle_capacity');
    deliveryWorld.vehicleKind = 'food-van';
    assert.equal((await store.beginDelivery(bulk)).code, 'delivery_vehicle_capacity');
    deliveryWorld.vehicleKind = 'cargo-trike';
    assert.equal((await store.beginDelivery(bulk)).code, 'delivery_vehicle_capacity');
    assert.equal((await store.beginDelivery({ ...bulk, lockedReward: 99999 })).code, 'invalid_delivery_input');
    assert.equal((await store.beginDelivery({ ...bulk, pricingContext: { weather: 'rain' } })).code,
      'invalid_delivery_input');
    const batch = await store.beginDelivery({ ...order, cargoTier: 'batch' });
    assert.equal(batch.ok, true);
    assert.equal(batch.snapshot.delivery.cargoWeightKg, 80);
    assert.equal(batch.snapshot.delivery.lockedReward, route.reward * 2);
    await store.cancelDelivery({ runId: order.operationId });
    deliveryWorld.vehicleKind = 'bike';
    const single = await store.beginDelivery({ ...order, operationId: 'single' });
    assert.equal(single.ok, true);
    assert.equal(single.snapshot.delivery.cargoTier, 'single');
    assert.equal(single.snapshot.delivery.lockedReward, route.reward);
    store.close();
  });

  test('freight locks its quote across weather changes and reopening, and settles atomically only once', async () => {
    const deliveryWorld = worldFixture();
    deliveryWorld.vehicleKind = 'food-van';
    const fixture = indexedDBFixture({ legacy: { ...legacy, inventory: { 'food-van': 1 } } });
    const opts = { ...fixture, deliveryWorld };
    const initial = openEconomyStore(opts);
    const accepted = await initial.beginDelivery({ ...order, cargoTier: 'bulk' });
    assert.equal(accepted.ok, true);
    const lockedReward = route.reward * 4;
    assert.equal(accepted.snapshot.delivery.lockedReward, lockedReward);
    assert.equal(accepted.snapshot.delivery.cargoWeightKg, 220);
    deliveryWorld.pricingContext.hour = 23;
    deliveryWorld.pricingContext.weather = 'rain';
    await deliveryWorld.advance(initial, leg('mid'));
    initial.close();

    const first = openEconomyStore(opts);
    const second = openEconomyStore(opts);
    const reloaded = (await first.snapshot()).snapshot.delivery;
    assert.equal(reloaded.runId, complete.runId);
    assert.equal(reloaded.nextCheckpoint, 1);
    assert.equal(reloaded.activeRideMs, 10_000);
    assert.equal(reloaded.riddenDistance, 100);
    assert.equal(reloaded.lockedReward, lockedReward);
    assert.equal(reloaded.cargoWeightKg, 220);
    await deliveryWorld.advance(second, leg('finish'));
    deliveryWorld.parked = true;

    const before = fixture.committed();
    fixture.beforeCommit((tx, draft) => {
      assert.equal(draft.balance, legacy.balance + lockedReward);
      assert.equal(draft.delivery.status, 'completed');
      const [receipt] = Object.values(draft.settlements);
      assert.equal(receipt.settlementId, complete.settlementId);
      assert.equal(receipt.amount, lockedReward);
      assert.equal(draft.ledger.at(-1).amount, lockedReward);
      assert.equal(draft.ledger.at(-1).balanceAfter, draft.balance);
      tx.abort();
    });
    assert.equal((await first.completeDelivery(complete)).code, 'transaction_aborted');
    assert.deepEqual(fixture.committed(), before);
    const results = await Promise.all([first.completeDelivery(complete), second.completeDelivery(complete)]);
    assert.deepEqual(results.map(result => result.code).sort(), ['duplicate_settlement', 'ok']);
    assert.equal(results.find(result => result.ok).effects[0].amount, lockedReward);
    assert.equal(fixture.committed().ledger.length, 1);
    const next = await first.beginDelivery({ ...order, operationId: 'new-run', cargoTier: 'bulk' });
    assert.equal(next.snapshot.delivery.lockedReward, Math.round(lockedReward * 1.27));
    first.close();
    second.close();

    const reopened = openEconomyStore(opts);
    assert.equal((await reopened.completeDelivery(complete)).code, 'duplicate_settlement');
    assert.equal((await reopened.snapshot()).snapshot.balance, legacy.balance + lockedReward);
    reopened.close();
  });

  test('a legacy active delivery without a quote can finish at its original fixed reward', async () => {
    const deliveryWorld = worldFixture();
    deliveryWorld.parked = true;
    deliveryWorld.pricingContext = { hour: 23, weather: 'rain' };
    const fixture = indexedDBFixture({ legacy: {
      ...legacy,
      operations: { ...legacy.operations, [order.operationId]: 'begin-delivery' },
      delivery: { runId: order.operationId, routeId: route.routeId, routeVersion: route.version,
        status: 'active', nextCheckpoint: 2, activeRideMs: 20_000, riddenDistance: 200 },
    } });
    const store = openEconomyStore({ ...fixture, deliveryWorld });
    const result = await store.completeDelivery(complete);
    assert.equal(result.ok, true);
    assert.equal(result.snapshot.balance, legacy.balance + route.reward);
    store.close();
  });

  test('rental consumes once after mount checks and commit, persists the ride, and never enables parts', async () => {
    const fixture = indexedDBFixture({ legacy });
    let mountClear = false;
    const opts = { ...fixture, canMountScooter: () => mountClear };
    const first = openEconomyStore(opts);
    const second = openEconomyStore(opts);
    const ticket = { operationId: 'ticket', sku: 'scooter-rental' };
    const ride = { operationId: 'ride', kind: 'scooter' };
    assert.equal((await first.purchase(ticket)).ok, true);
    assert.equal((await second.purchase({ ...ticket, operationId: 'ticket-2' })).code, 'already_owned');
    assert.equal((await first.beginVehicleRide(ride)).code, 'mount_failed');
    assert.equal(fixture.committed().vehicleRental.remainingUses, 1);
    assert.equal((await first.purchase({ operationId: 'paint', sku: 'scooter-paint-chili-red' })).code,
      'vehicle_required');
    assert.equal((await first.equipVehiclePart({ operationId: 'equip', sku: 'scooter-paint-chili-red' })).code,
      'vehicle_required');
    mountClear = true;
    fixture.beforeCommit(tx => tx.abort());
    assert.equal((await first.beginVehicleRide(ride)).code, 'transaction_aborted');
    assert.equal(fixture.committed().vehicleRental.remainingUses, 1);
    const results = await Promise.all([first.beginVehicleRide(ride), second.beginVehicleRide(ride)]);
    assert.deepEqual(results.map(result => result.code).sort(), ['duplicate_operation', 'ok']);
    assert.equal(results.find(result => result.ok).effects[0].source, 'rental');
    assert.equal((await second.beginVehicleRide({ ...ride, operationId: 'second-ride' })).code, 'ride_active');
    first.close();
    second.close();

    const reopened = openEconomyStore(opts);
    const { snapshot } = await reopened.snapshot();
    assert.equal(snapshot.vehicleRental, null);
    assert.equal(snapshot.vehicleRide.operationId, ride.operationId);
    assert.equal(snapshot.inventory.scooter, undefined);
    assert.equal((await reopened.endVehicleRide({ operationId: 'other' })).code, 'no_active_ride');
    assert.equal((await reopened.endVehicleRide(ride)).snapshot.vehicleRide, null);
    assert.equal((await reopened.beginVehicleRide(ride)).code, 'duplicate_operation');
    assert.equal((await reopened.beginVehicleRide({ ...ride, operationId: 'second-ride' })).code, 'vehicle_required');
    reopened.close();
  });

  test('database unavailability leaves the free bike mount available and blocks ledger writes', async () => {
    const store = openEconomyStore({ indexedDB: null });
    assert.equal((await store.snapshot()).code, 'db_unavailable');
    assert.equal((await store.beginDelivery(order)).code, 'db_unavailable');
    const ride = await store.beginVehicleRide({ kind: 'bike' });
    assert.equal(ride.ok, true);
    assert.equal(ride.effects[0].source, 'free');
    assert.deepEqual(ride.effects[0].loadout, DEFAULT_VEHICLE_LOADOUT);
    store.close();
  });

  test('R14 WP-C: delivery display, locked quote, settlement, and ledger stay consistent without double-pay', async () => {
    const deliveryWorld = worldFixture();
    const fixture = indexedDBFixture({ legacy });
    const store = openEconomyStore({ ...fixture, deliveryWorld });
    const started = await store.beginDelivery(order);
    assert.equal(started.ok, true);
    assert.equal(started.snapshot.delivery.lockedReward, route.reward);
    await deliveryWorld.advance(store, leg('mid'));
    await deliveryWorld.advance(store, leg('finish'));
    deliveryWorld.parked = true;
    const settled = await store.completeDelivery(complete);
    assert.equal(settled.ok, true);
    assert.equal(settled.effects[0].amount, route.reward);
    assert.equal(settled.snapshot.ledger.at(-1).amount, route.reward);
    assert.equal(settled.snapshot.balance, legacy.balance + route.reward);
    // Re-settling the same runId (even with another settlementId) must not pay twice.
    const dupSame = await store.completeDelivery(complete);
    assert.equal(dupSame.ok, false);
    assert.equal(dupSame.code, 'duplicate_settlement');
    assert.equal((await store.snapshot()).snapshot.balance, legacy.balance + route.reward);
    store.close();
  });
}
