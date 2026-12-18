import test from 'node:test';
import assert from 'node:assert/strict';
import { createEconomyState } from '../src/economy-core.mjs';
import { createEconomyStore, openEconomyStore } from '../src/economy-store.mjs';
import { FURNITURE_CATALOG } from '../src/home-furniture.mjs';
import {
  exportPortableProfile,
  importPortableProfile,
  normalizePortableProfile,
} from '../src/profile-portable.mjs';
import { indexedDBFixture } from './delivery-ledger.test.mjs';

const NOW_MS = Date.UTC(2026, 5, 1, 10, 0, 0);

function fundedFixture(balance = 10_000) {
  const base = createEconomyState();
  base.balance = balance;
  return indexedDBFixture({ legacy: base });
}

test('full lifecycle: purchase, place, move, interact (lamp & fan), remove, reload and subscriber events', async () => {
  assert.equal(createEconomyStore, openEconomyStore);
  const fixture = fundedFixture(10_000);
  const store = createEconomyStore(fixture);

  // Preserve frozen store and original enumerable keys contract.
  assert.equal(Object.isFrozen(store), true);
  assert.deepEqual(Object.keys(store), [
    'snapshot', 'settle', 'purchase', 'use', 'equip', 'beginFishingCast', 'keepCatch',
    'releaseCatch', 'sellCatch', 'selectFishingGear', 'equipVehiclePart', 'beginVehicleRide',
    'endVehicleRide', 'beginDelivery', 'advanceDelivery', 'completeDelivery', 'cancelDelivery', 'close',
  ]);

  const events = [];
  const unsubscribe = store.subscribe(res => {
    events.push({ code: res.code, types: res.effects.map(e => e.type) });
  });
  // A throwing subscriber must not break commits or other subscribers.
  store.subscribe(() => {
    throw new Error('subscriber failure should be isolated');
  });

  // 1. Lease wuyi-studio (has slots '1' and '2').
  const leaseRes = await store.signHousingContract({
    homeId: 'wuyi-studio',
    mode: 'monthly',
    periods: 1,
    operationId: 'lease-wuyi-1',
    nowMs: NOW_MS,
  });
  assert.equal(leaseRes.ok, true);
  const balanceAfterLease = leaseRes.snapshot.balance;

  // 2. Buy floor-lamp via standard store.purchase (1:1 Changsha retail price: 259 CNY)
  //    and oscillating-fan via store.buyFurniture (199 CNY).
  const buyLamp = await store.purchase({ operationId: 'buy-lamp-1', sku: 'floor-lamp' });
  assert.equal(buyLamp.ok, true);
  assert.equal(buyLamp.snapshot.balance, balanceAfterLease - FURNITURE_CATALOG['floor-lamp'].price);
  assert.equal(buyLamp.snapshot.inventory['floor-lamp'], 1);

  const buyFan = await store.buyFurniture({ operationId: 'buy-fan-1', furnitureId: 'oscillating-fan' });
  assert.equal(buyFan.ok, true);
  assert.equal(buyFan.price, 199);
  assert.equal(buyFan.owned, 1);
  assert.equal(
    buyFan.snapshot.balance,
    balanceAfterLease - FURNITURE_CATALOG['floor-lamp'].price - FURNITURE_CATALOG['oscillating-fan'].price,
  );

  // 3. Place floor-lamp and oscillating-fan in slot '1'.
  const placeLamp = await store.placeFurniture({
    homeId: 'wuyi-studio',
    slotId: '1',
    furnitureId: 'floor-lamp',
    instanceId: 'lamp-living-1',
    x: -0.6,
    z: -0.8,
    yaw: 0,
    operationId: 'place-lamp-1',
    nowMs: NOW_MS,
  });
  assert.equal(placeLamp.ok, true);
  assert.equal(placeLamp.instanceId, 'lamp-living-1');
  assert.deepEqual(placeLamp.placement.interactions, { toggle: 'off' });

  const placeFan = await store.placeFurniture({
    homeId: 'wuyi-studio',
    slotId: '1',
    furnitureId: 'oscillating-fan',
    instanceId: 'fan-living-1',
    x: 0.6,
    z: 0.8,
    yaw: Math.PI / 2,
    operationId: 'place-fan-1',
    nowMs: NOW_MS,
  });
  assert.equal(placeFan.ok, true);
  assert.deepEqual(placeFan.placement.interactions, { toggle: 'off' });

  // 4. Move floor-lamp to slot '2'.
  const movedLamp = await store.moveFurniture({
    homeId: 'wuyi-studio',
    instanceId: 'lamp-living-1',
    slotId: '2',
    x: 0.25,
    z: -1.0,
    yaw: Math.PI,
    operationId: 'move-lamp-1',
    nowMs: NOW_MS,
  });
  assert.equal(movedLamp.ok, true);
  assert.equal(movedLamp.placement.slotId, '2');
  assert.equal(movedLamp.placement.x, 0.25);
  assert.equal(movedLamp.placement.z, -1.0);

  // 5. Interact: turn on floor-lamp (toggle cycling) and oscillating-fan (explicit 'on').
  const lampOn = await store.interactWithFurniture({
    homeId: 'wuyi-studio',
    instanceId: 'lamp-living-1',
    type: 'toggle',
    operationId: 'interact-lamp-on',
    nowMs: NOW_MS,
  });
  assert.equal(lampOn.ok, true);
  assert.deepEqual(lampOn.interaction, { type: 'toggle', value: 'on' });
  assert.equal(lampOn.placement.interactions.toggle, 'on');

  const fanOn = await store.interactWithFurniture({
    homeId: 'wuyi-studio',
    instanceId: 'fan-living-1',
    type: 'toggle',
    value: 'on',
    operationId: 'interact-fan-on',
    nowMs: NOW_MS,
  });
  assert.equal(fanOn.ok, true);
  assert.deepEqual(fanOn.interaction, { type: 'toggle', value: 'on' });

  // Verify getHomePlacements returns both placements with updated coordinates and states.
  const beforeRemove = await store.getHomePlacements('wuyi-studio');
  assert.equal(beforeRemove.ok, true);
  assert.equal(beforeRemove.homeId, 'wuyi-studio');
  assert.equal(beforeRemove.list.length, 2);
  assert.equal(beforeRemove.placements['lamp-living-1'].slotId, '2');
  assert.equal(beforeRemove.placements['lamp-living-1'].interactions.toggle, 'on');
  assert.equal(beforeRemove.placements['fan-living-1'].interactions.toggle, 'on');

  // 6. Remove oscillating-fan back to inventory and verify it can be placed again.
  const removedFan = await store.removeFurniture({
    homeId: 'wuyi-studio',
    instanceId: 'fan-living-1',
    operationId: 'remove-fan-1',
    nowMs: NOW_MS,
  });
  assert.equal(removedFan.ok, true);
  assert.equal(removedFan.instanceId, 'fan-living-1');
  assert.equal(removedFan.removed.furnitureId, 'oscillating-fan');
  assert.equal(removedFan.snapshot.inventory['oscillating-fan'], 1);

  const afterRemove = await store.getHomePlacements('wuyi-studio');
  assert.equal(afterRemove.list.length, 1);
  assert.equal(afterRemove.placements['fan-living-1'], undefined);

  const rePlaceFan = await store.placeFurniture({
    homeId: 'wuyi-studio',
    slotId: '2',
    furnitureId: 'oscillating-fan',
    instanceId: 'fan-bedroom-2',
    x: -0.5,
    z: 1.0,
    yaw: 0,
    operationId: 'place-fan-2',
    nowMs: NOW_MS,
  });
  assert.equal(rePlaceFan.ok, true);

  // Verify subscriber received every persisted mutation and stops after unsubscribe.
  assert.deepEqual(events.map(e => e.types[0]), [
    undefined, // signHousingContract has empty effects
    'purchase-completed',
    'furniture-bought',
    'furniture-placed',
    'furniture-placed',
    'furniture-moved',
    'furniture-interacted',
    'furniture-interacted',
    'furniture-removed',
    'furniture-placed',
  ]);
  unsubscribe();
  const countBeforeUnsub = events.length;
  const fanToggleAfterUnsub = await store.interactWithFurniture({
    homeId: 'wuyi-studio',
    instanceId: 'fan-bedroom-2',
    type: 'toggle',
    operationId: 'interact-fan-2-on',
    nowMs: NOW_MS,
  });
  assert.equal(fanToggleAfterUnsub.ok, true);
  assert.equal(events.length, countBeforeUnsub);

  store.close();

  // 7. Reload store from IndexedDB and confirm all furniture state persisted.
  const reopened = openEconomyStore(fixture);
  const reloadedPlacements = await reopened.getHomePlacements('wuyi-studio');
  assert.equal(reloadedPlacements.ok, true);
  assert.equal(reloadedPlacements.list.length, 2);
  assert.equal(reloadedPlacements.placements['lamp-living-1'].interactions.toggle, 'on');
  assert.equal(reloadedPlacements.placements['fan-bedroom-2'].interactions.toggle, 'on');
  reopened.close();
});

test('conflict detection, access checks, idempotency and rollback protect persisted furniture state', async () => {
  const fixture = fundedFixture(10_000);
  const store = openEconomyStore(fixture);
  let notifications = 0;
  store.subscribe(() => { notifications += 1; });

  // Buy two floor lamps before leasing any home.
  assert.equal((await store.buyFurniture({ operationId: 'buy-1', furnitureId: 'floor-lamp' })).ok, true);
  assert.equal((await store.buyFurniture({ operationId: 'buy-2', furnitureId: 'floor-lamp' })).ok, true);
  assert.equal(notifications, 2);

  // Placing without home access fails and does not notify subscribers.
  const noAccess = await store.placeFurniture({
    homeId: 'taiping-loft',
    slotId: '1',
    furnitureId: 'floor-lamp',
    instanceId: 'lamp-a',
    x: 0,
    z: 0,
    operationId: 'place-no-access',
    nowMs: NOW_MS,
  });
  assert.equal(noAccess.ok, false);
  assert.equal(noAccess.code, 'home-access-required');
  assert.equal(notifications, 2);

  // Lease taiping-loft (nightly: 188 + 200 deposit).
  assert.equal((await store.signHousingContract({
    homeId: 'taiping-loft',
    mode: 'nightly',
    periods: 1,
    operationId: 'lease-taiping',
    nowMs: NOW_MS,
  })).ok, true);
  assert.equal(notifications, 3);

  // Place first lamp successfully.
  assert.equal((await store.placeFurniture({
    homeId: 'taiping-loft',
    slotId: '1',
    furnitureId: 'floor-lamp',
    instanceId: 'lamp-a',
    x: 0,
    z: 0,
    operationId: 'place-a',
    nowMs: NOW_MS,
  })).ok, true);
  assert.equal(notifications, 4);

  // Duplicate operationId is rejected.
  const dup = await store.placeFurniture({
    homeId: 'taiping-loft',
    slotId: '1',
    furnitureId: 'floor-lamp',
    instanceId: 'lamp-b',
    x: 0.7,
    z: 0,
    operationId: 'place-a',
    nowMs: NOW_MS,
  });
  assert.equal(dup.ok, false);
  assert.equal(dup.code, 'duplicate-operation');

  // Overlapping placement is rejected with conflictId.
  const overlap = await store.placeFurniture({
    homeId: 'taiping-loft',
    slotId: '1',
    furnitureId: 'floor-lamp',
    instanceId: 'lamp-b',
    x: 0.1,
    z: 0.1,
    operationId: 'place-overlap',
    nowMs: NOW_MS,
  });
  assert.equal(overlap.ok, false);
  assert.equal(overlap.code, 'overlap');
  assert.equal(overlap.conflictId, 'lamp-a');

  // Out-of-bounds placement is rejected.
  const oob = await store.placeFurniture({
    homeId: 'taiping-loft',
    slotId: '1',
    furnitureId: 'floor-lamp',
    instanceId: 'lamp-b',
    x: 5,
    z: 0,
    operationId: 'place-oob',
    nowMs: NOW_MS,
  });
  assert.equal(oob.ok, false);
  assert.equal(oob.code, 'out-of-bounds');

  // Unknown home query returns unknown-home.
  const badHome = await store.getHomePlacements('nonexistent-home');
  assert.equal(badHome.ok, false);
  assert.equal(badHome.code, 'unknown-home');

  // Removing unknown instance fails.
  const badRemove = await store.removeFurniture({
    homeId: 'taiping-loft',
    instanceId: 'missing-id',
    operationId: 'remove-missing',
    nowMs: NOW_MS,
  });
  assert.equal(badRemove.ok, false);
  assert.equal(badRemove.code, 'unknown-instance');

  // Failed operations never notify subscribers.
  assert.equal(notifications, 4);

  // Aborted IndexedDB transaction rolls back and does not notify subscribers.
  fixture.beforeCommit(tx => tx.abort());
  const aborted = await store.interactWithFurniture({
    homeId: 'taiping-loft',
    instanceId: 'lamp-a',
    type: 'toggle',
    operationId: 'interact-aborted',
    nowMs: NOW_MS,
  });
  assert.equal(aborted.ok, false);
  assert.equal(aborted.code, 'transaction_aborted');
  assert.equal(notifications, 4);

  const afterAbort = await store.getHomePlacements('taiping-loft');
  assert.equal(afterAbort.placements['lamp-a'].interactions.toggle, 'off');

  store.close();
});

test('portable profile export/import preserves purchased furniture, placements, interactions and operation dedupe', async () => {
  const sourceFixture = fundedFixture(10_000);
  const sourceStore = openEconomyStore(sourceFixture);

  await sourceStore.signHousingContract({
    homeId: 'wuyi-studio',
    mode: 'monthly',
    periods: 1,
    operationId: 'lease-portable-1',
    nowMs: NOW_MS,
  });
  await sourceStore.purchase({ operationId: 'buy-lamp-p', sku: 'floor-lamp' });
  await sourceStore.buyFurniture({ operationId: 'buy-fan-p', furnitureId: 'oscillating-fan' });
  await sourceStore.placeFurniture({
    homeId: 'wuyi-studio',
    slotId: '1',
    furnitureId: 'floor-lamp',
    instanceId: 'portable-lamp',
    x: -0.5,
    z: -0.5,
    yaw: 0.5,
    operationId: 'place-lamp-p',
    nowMs: NOW_MS,
  });
  await sourceStore.placeFurniture({
    homeId: 'wuyi-studio',
    slotId: '2',
    furnitureId: 'oscillating-fan',
    instanceId: 'portable-fan',
    x: 0.4,
    z: 0.9,
    yaw: 1.25,
    operationId: 'place-fan-p',
    nowMs: NOW_MS,
  });
  await sourceStore.interactWithFurniture({
    homeId: 'wuyi-studio',
    instanceId: 'portable-lamp',
    type: 'toggle',
    value: 'on',
    operationId: 'lamp-on-p',
    nowMs: NOW_MS,
  });
  await sourceStore.interactWithFurniture({
    homeId: 'wuyi-studio',
    instanceId: 'portable-fan',
    type: 'toggle',
    value: 'on',
    operationId: 'fan-on-p',
    nowMs: NOW_MS,
  });

  const { snapshot: exportedEconomy } = await sourceStore.snapshot();
  sourceStore.close();

  // Export portable character profile (shared across offline / LAN / official / community modes).
  const profile = normalizePortableProfile({
    profileId: 'changsha-traveler-1',
    avatarV2: { schemaVersion: 2, nickname: '五一广场住户' },
    economy: exportedEconomy,
    cityState: { changsha: { lastHome: 'wuyi-studio' } },
    catalogVersion: 'wp-e6-test',
    updatedAt: NOW_MS,
  });
  const exportedJson = exportPortableProfile(profile);

  // Import into a brand-new store instance.
  const imported = importPortableProfile(exportedJson, null);
  assert.equal(imported.checksumMismatch, false);
  assert.equal(imported.requiresConfirmation, false);
  assert.ok(imported.profile);

  const targetFixture = indexedDBFixture({ legacy: imported.profile.economy });
  const targetStore = openEconomyStore(targetFixture);

  const restored = await targetStore.getHomePlacements('wuyi-studio');
  assert.equal(restored.ok, true);
  assert.equal(restored.list.length, 2);
  assert.deepEqual(restored.placements['portable-lamp'], {
    furnitureId: 'floor-lamp',
    slotId: '1',
    x: -0.5,
    z: -0.5,
    yaw: 0.5,
    interactions: { toggle: 'on' },
  });
  assert.deepEqual(restored.placements['portable-fan'], {
    furnitureId: 'oscillating-fan',
    slotId: '2',
    x: 0.4,
    z: 0.9,
    yaw: 1.25,
    interactions: { toggle: 'on' },
  });

  // Deduplication survives portable export/import.
  const replayed = await targetStore.interactWithFurniture({
    homeId: 'wuyi-studio',
    instanceId: 'portable-lamp',
    type: 'toggle',
    operationId: 'lamp-on-p',
    nowMs: NOW_MS,
  });
  assert.equal(replayed.ok, false);
  assert.equal(replayed.code, 'duplicate-operation');

  // Imported profile remains interactive: toggle fan off and remove lamp cleanly.
  const fanOff = await targetStore.interactWithFurniture({
    homeId: 'wuyi-studio',
    instanceId: 'portable-fan',
    type: 'toggle',
    operationId: 'fan-off-after-import',
    nowMs: NOW_MS,
  });
  assert.equal(fanOff.ok, true);
  assert.equal(fanOff.placement.interactions.toggle, 'off');

  const removeLamp = await targetStore.removeFurniture({
    homeId: 'wuyi-studio',
    instanceId: 'portable-lamp',
    operationId: 'remove-lamp-after-import',
    nowMs: NOW_MS,
  });
  assert.equal(removeLamp.ok, true);
  assert.equal(removeLamp.snapshot.inventory['floor-lamp'], 1);

  const finalPlacements = await targetStore.getHomePlacements('wuyi-studio');
  assert.equal(finalPlacements.list.length, 1);
  assert.equal(finalPlacements.placements['portable-fan'].interactions.toggle, 'off');

  targetStore.close();
});

test('global operationId prevents double-debit when purchase and buyFurniture share an operationId', async () => {
  const fixture = fundedFixture(10_000);
  const store = createEconomyStore(fixture);

  const first = await store.purchase({
    sku: 'floor-lamp',
    operationId: 'shared-op-001',
    nowMs: NOW_MS,
  });
  assert.equal(first.ok, true);
  assert.equal(first.snapshot.balance, 10_000 - FURNITURE_CATALOG['floor-lamp'].price);

  const second = await store.buyFurniture({
    furnitureId: 'floor-lamp',
    operationId: 'shared-op-001',
    nowMs: NOW_MS,
  });
  assert.equal(second.ok, false);
  assert.equal(second.code, 'duplicate-operation');
  assert.equal(second.snapshot.balance, 10_000 - FURNITURE_CATALOG['floor-lamp'].price);

  store.close();
});
