import test from 'node:test';
import assert from 'node:assert/strict';
import { createEconomyState, creditWholeYuanBonus } from '../src/economy-core.mjs';
import { commitFoodOrder, commitNightMarketPickup, openEconomyStore } from '../src/economy-store.mjs';
import { NIGHT_MARKET_STALL } from '../src/night-market.mjs';
import { indexedDBFixture } from './delivery-ledger.test.mjs';

const OFFLINE_DB = 'block-changsha-economy-offline';
const order = { activityId: 'street-stall-order', settlementId: 'run-1', outcome: 'good' };
const buy = { operationId: 'buy-1', sku: 'confetti-cannon', quantity: 1 };

test('two connections compete atomically when only one purchase is affordable', async () => {
  const fixture = indexedDBFixture();
  const first = openEconomyStore(fixture);
  const second = openEconomyStore(fixture);
  assert.equal(Object.isFrozen(first), true);
  assert.deepEqual(Object.keys(first), [
    'snapshot', 'settle', 'purchase', 'use', 'equip', 'beginFishingCast', 'keepCatch',
    'releaseCatch', 'sellCatch', 'selectFishingGear', 'equipVehiclePart', 'beginVehicleRide',
    'endVehicleRide', 'beginDelivery', 'advanceDelivery', 'completeDelivery', 'cancelDelivery', 'close',
  ]);
  assert.equal((await first.settle(order)).snapshot.balance, 20);
  const results = await Promise.all([first.purchase(buy), second.purchase({ ...buy, operationId: 'buy-2' })]);
  assert.deepEqual(results.map(result => result.code).sort(), ['insufficient_funds', 'ok']);
  const { snapshot } = await second.snapshot();
  assert.equal(snapshot.balance, 5);
  assert.deepEqual(snapshot.inventory, { 'confetti-cannon': 1 });
  assert.equal(Object.keys(snapshot.orders).length, 1);
  assert.equal(Object.keys(snapshot.operations).length, 1);
  assert.deepEqual(fixture.openings, [
    { name: OFFLINE_DB, version: 1 }, { name: OFFLINE_DB, version: 1 },
  ]);
  first.close();
  second.close();
});

test('retries across connections and reloads grant neither duplicate money nor effects', async () => {
  const fixture = indexedDBFixture();
  const first = openEconomyStore(fixture);
  const second = openEconomyStore(fixture);
  const settlements = await Promise.all([first.settle(order), second.settle(order)]);
  assert.deepEqual(settlements.map(result => result.code).sort(), ['duplicate_settlement', 'ok']);
  const purchases = await Promise.all([first.purchase(buy), second.purchase(buy)]);
  assert.deepEqual(purchases.map(result => result.code).sort(), ['duplicate_operation', 'ok']);
  first.close();
  second.close();

  const reloaded = openEconomyStore(fixture);
  const action = { operationId: 'fire', sku: buy.sku };
  assert.equal((await reloaded.use(action)).effects[0].type, 'burst-confetti');
  const retry = await reloaded.use(action);
  assert.equal(retry.code, 'duplicate_operation');
  assert.deepEqual(retry.effects, []);
  assert.equal((await reloaded.use({ ...action, operationId: 'fire-2' })).code, 'insufficient_stock');
  assert.equal((await reloaded.settle(order)).code, 'duplicate_settlement');
  assert.equal((await reloaded.purchase(buy)).code, 'duplicate_operation');
  reloaded.close();
});

test('abort after writing rolls back wallet, stock, order and dedupe and allows retry', async () => {
  const fixture = indexedDBFixture();
  const store = openEconomyStore(fixture);
  const baseline = (await store.settle(order)).snapshot;
  fixture.beforeCommit((tx, draft) => {
    assert.equal(draft.balance, 5);
    assert.equal(draft.inventory[buy.sku], 1);
    assert.equal(draft.operations[buy.operationId], 'purchase');
    assert.equal(draft.orders[buy.operationId].sku, buy.sku);
    tx.abort();
  });
  assert.deepEqual(await store.purchase(buy), {
    ok: false, code: 'transaction_aborted', snapshot: null, effects: [],
  });
  assert.deepEqual((await store.snapshot()).snapshot, baseline);
  assert.equal((await store.purchase(buy)).ok, true);
  store.close();
});

test('aborted settlement, use and equip leave their operation available for retry', async () => {
  const fixture = indexedDBFixture();
  const store = openEconomyStore(fixture);
  const challenge = { activityId: 'street-skill-challenge', settlementId: 'skill', outcome: 'excellent' };
  fixture.beforeCommit(tx => tx.abort());
  assert.equal((await store.settle(challenge)).code, 'transaction_aborted');
  assert.equal((await store.snapshot()).snapshot.balance, 0);
  assert.equal((await store.settle(challenge)).snapshot.balance, 35);

  const bracelet = { operationId: 'bracelet', sku: 'glow-bracelet' };
  await store.purchase(bracelet);
  const wear = { ...bracelet, operationId: 'wear-bracelet' };
  fixture.beforeCommit(tx => tx.abort());
  assert.equal((await store.equip(wear)).code, 'transaction_aborted');
  assert.deepEqual((await store.snapshot()).snapshot.equipment, {});
  assert.deepEqual((await store.equip(wear)).snapshot.equipment, { wrist: bracelet.sku });

  await store.settle(order);
  await store.purchase(buy);
  const fire = { operationId: 'fire', sku: buy.sku };
  fixture.beforeCommit(tx => tx.abort());
  assert.equal((await store.use(fire)).code, 'transaction_aborted');
  assert.equal((await store.snapshot()).snapshot.inventory[buy.sku], 1);
  assert.equal((await store.use(fire)).effects[0].type, 'burst-confetti');
  store.close();
});

test('result and effects arrive only after the commit event', async () => {
  const fixture = indexedDBFixture();
  const store = openEconomyStore(fixture);
  const { promise: staged, resolve: signalStaged } = Promise.withResolvers();
  const { promise: commit, resolve: allowCommit } = Promise.withResolvers();
  fixture.beforeCommit((_tx, draft) => {
    signalStaged(draft);
    return commit;
  });
  let returned = false;
  const pending = store.settle(order).then(result => {
    returned = true;
    return result;
  });
  const draft = await staged;
  assert.equal(draft.balance, 20);
  assert.equal(fixture.committed(), undefined);
  assert.equal(returned, false);
  allowCommit();
  const result = await pending;
  assert.equal(result.effects[0].amount, 20);
  result.snapshot.balance = 999;
  assert.equal((await store.snapshot()).snapshot.balance, 20);
  store.close();
});

test('equipment and drink gifting persist through the frozen store methods', async () => {
  const fixture = indexedDBFixture();
  const store = openEconomyStore(fixture);
  for (let i = 0; i < 3; i++) {
    await store.settle({ activityId: 'street-skill-challenge', settlementId: String(i), outcome: 'excellent' });
  }
  assert.equal((await store.purchase({ operationId: 'mask', sku: 'funny-mask' })).ok, true);
  assert.equal((await store.purchase({ operationId: 'another-mask', sku: 'funny-mask' })).code, 'already_owned');
  assert.equal((await store.equip({ operationId: 'wear', sku: 'funny-mask' })).effects[0].slot, 'head');
  assert.equal((await store.purchase({ operationId: 'tea', sku: 'iced-drink' })).ok, true);
  const gift = await store.use({ operationId: 'share', sku: 'iced-drink', target: 'friend' });
  assert.equal(gift.effects[0].status, 'cool');
  assert.equal(gift.effects[0].target, 'friend');
  store.close();
  const reloaded = openEconomyStore(fixture);
  const { snapshot } = await reloaded.snapshot();
  assert.equal(snapshot.balance, 42);
  assert.deepEqual(snapshot.equipment, { head: 'funny-mask' });
  assert.deepEqual(snapshot.inventory, { 'funny-mask': 1 });
  reloaded.close();
});

test('missing, blocked and failed-upgrade databases report unavailable', async () => {
  const blocked = {
    open() {
      const request = {};
      queueMicrotask(() => request.onblocked());
      return request;
    },
  };
  for (const indexedDB of [
    null, blocked, indexedDBFixture({ failUpgrade: true }).indexedDB,
    { open() { throw new Error('browser denied access'); } },
  ]) {
    const store = openEconomyStore({ indexedDB });
    const expected = { ok: false, code: 'db_unavailable', snapshot: null, effects: [] };
    assert.deepEqual(await store.snapshot(), expected);
    assert.deepEqual(await store.settle(order), expected);
    assert.deepEqual(await store.purchase(buy), expected);
    store.close();
  }
});

test('explicit close and IndexedDB version changes stop further access', async () => {
  const fixture = indexedDBFixture();
  const closed = openEconomyStore(fixture);
  assert.deepEqual(closed.close(), { ok: true, code: 'ok', snapshot: null, effects: [] });
  assert.equal((await closed.snapshot()).code, 'store_closed');
  const outdated = openEconomyStore(fixture);
  assert.equal((await outdated.snapshot()).ok, true);
  fixture.connections.at(-1).onversionchange();
  assert.equal((await outdated.snapshot()).code, 'db_unavailable');
  outdated.close();
});

const fish = { catchId: 'cast-1', speciesId: 'topmouth-culter', weightG: 590, lengthCm: 38 };
const cast = { castId: fish.catchId };

test('a persisted legacy ledger migrates in place and retains its original dedupe receipts', async () => {
  const before = indexedDBFixture();
  const previous = openEconomyStore(before);
  await previous.settle({ ...order, outcome: 'excellent' });
  await previous.purchase({ operationId: 'tea', sku: 'iced-drink' });
  previous.close();
  const legacy = before.committed();
  delete legacy.fishBasket;
  delete legacy.fishReceipts;
  delete legacy.fishingLoadout;
  const fixture = indexedDBFixture({ legacy });
  const store = openEconomyStore(fixture);
  const loaded = (await store.snapshot()).snapshot;
  assert.deepEqual(loaded.fishBasket, {});
  assert.deepEqual(loaded.fishReceipts, {});
  assert.equal((await store.settle(order)).code, 'duplicate_settlement');
  assert.equal((await store.purchase({ operationId: 'tea', sku: 'iced-drink' })).code, 'duplicate_operation');
  assert.equal((await store.beginFishingCast(cast)).ok, true);
  const migrated = fixture.committed();
  for (const key of Object.keys(legacy)) assert.deepEqual(migrated[key], legacy[key]);
  assert.equal(migrated.fishReceipts[fish.catchId].status, 'cast');
  assert.deepEqual(fixture.openings, [{ name: OFFLINE_DB, version: 1 }]);
  store.close();
});

test('two connections race to keep and sell one fish, then reload and replay all three actions', async () => {
  const fixture = indexedDBFixture();
  const first = openEconomyStore(fixture);
  const second = openEconomyStore(fixture);
  assert.equal((await first.beginFishingCast(cast)).ok, true);
  const kept = await Promise.all([first.keepCatch(fish), second.keepCatch(fish)]);
  assert.deepEqual(kept.map(result => result.code).sort(), ['catch_already_resolved', 'ok']);
  const sales = await Promise.all([first.sellCatch(fish), second.sellCatch({ ...fish, amount: 9999 })]);
  assert.deepEqual(sales.map(result => result.code).sort(), ['duplicate_settlement', 'ok']);
  const sale = sales.find(result => result.ok);
  assert.equal(sale.snapshot.balance, 47);
  assert.equal(sale.effects[0].amount, sale.snapshot.balance);
  first.close();
  second.close();

  const reload = openEconomyStore(fixture);
  assert.equal((await reload.beginFishingCast(cast)).code, 'duplicate_cast');
  assert.equal((await reload.keepCatch(fish)).code, 'catch_already_resolved');
  const replay = await reload.sellCatch(fish);
  assert.equal(replay.code, 'duplicate_settlement');
  assert.deepEqual(replay.effects, []);
  assert.deepEqual(replay.snapshot, sale.snapshot);
  reload.close();
});

test('release and sale are mutually exclusive in either transaction order', async () => {
  for (const firstAction of ['releaseCatch', 'sellCatch']) {
    const fixture = indexedDBFixture();
    const first = openEconomyStore(fixture);
    const second = openEconomyStore(fixture);
    await first.beginFishingCast(cast);
    await first.keepCatch(fish);
    const releaseFirst = firstAction === 'releaseCatch';
    const secondAction = releaseFirst ? 'sellCatch' : 'releaseCatch';
    const [winner, loser] = await Promise.all([first[firstAction](fish), second[secondAction](fish)]);
    assert.equal(winner.ok, true);
    assert.equal(loser.code, releaseFirst ? 'catch_not_in_basket' : 'catch_already_resolved');
    const snapshot = fixture.committed();
    assert.deepEqual(snapshot.fishBasket, {});
    assert.equal(snapshot.fishReceipts[fish.catchId].status, releaseFirst ? 'released' : 'sold');
    assert.equal(snapshot.balance > 0, !releaseFirst);
    assert.equal((await second.keepCatch(fish)).code, 'catch_already_resolved');
    first.close();
    second.close();
  }
});

test('aborted bait spending and sale roll back all fishing and wallet changes before a retry', async () => {
  const fixture = indexedDBFixture();
  const first = openEconomyStore(fixture);
  const second = openEconomyStore(fixture);
  await first.settle(order);
  const baitSku = 'quick-bait';
  await first.purchase({ sku: baitSku, operationId: 'bait' });
  await first.selectFishingGear({ rodSku: 'basic-rod', baitSku, operationId: 'select' });
  const beforeCast = fixture.committed();
  fixture.beforeCommit((tx, draft) => {
    assert.equal(draft.inventory[baitSku], undefined);
    assert.equal(draft.fishReceipts[fish.catchId].status, 'cast');
    tx.abort();
  });
  assert.equal((await first.beginFishingCast(cast)).code, 'transaction_aborted');
  assert.deepEqual(fixture.committed(), beforeCast);
  const castResults = await Promise.all([second.beginFishingCast(cast), first.beginFishingCast(cast)]);
  assert.deepEqual(castResults.map(result => result.code).sort(), ['duplicate_cast', 'ok']);
  assert.equal((await first.beginFishingCast({ castId: 'another' })).code, 'insufficient_stock');
  await first.keepCatch(fish);
  const beforeSale = fixture.committed();

  fixture.beforeCommit((tx, draft) => {
    assert.ok(draft.balance > beforeSale.balance);
    assert.deepEqual(draft.fishBasket, {});
    assert.equal(draft.fishReceipts[fish.catchId].status, 'sold');
    assert.equal(Object.keys(draft.settlements).length, 2);
    tx.abort();
  });
  const aborted = await second.sellCatch(fish);
  assert.equal(aborted.code, 'transaction_aborted');
  assert.deepEqual(aborted.effects, []);
  assert.deepEqual(fixture.committed(), beforeSale);
  assert.equal((await first.sellCatch(fish)).ok, true);
  first.close();
  second.close();
});

test('WP-04: creditWholeYuanBonus uses namespaced idempotency key, preserves integer balance, and returns effects: []', () => {
  const base = {
    ...createEconomyState(),
    balance: 50,
    operations: { 'op-same-id': 'night-market' },
  };
  const first = creditWholeYuanBonus(base, {
    operationId: 'op-same-id',
    amountYuan: 2,
    reason: '夜市爆单加奖',
    meta: { waveId: 'pozi-rush-n-120' },
    now: 1_700_000_000_000,
  });
  assert.equal(first.ok, true);
  assert.equal(first.code, 'ok');
  assert.equal(first.replayed, false);
  assert.equal(first.creditedYuan, 2);
  assert.deepEqual(first.effects, []);
  assert.equal(first.snapshot.balance, 52);
  assert.equal(Number.isInteger(first.snapshot.balance), true);
  assert.equal(first.snapshot.operations['op-same-id'], 'night-market');
  assert.equal(first.snapshot.operations['night-market-bonus:op-same-id'], 'night-market-bonus');
  assert.equal(first.snapshot.ledger.at(-1).kind, 'night-market-bonus');
  assert.equal(first.snapshot.ledger.at(-1).amount, 2);
  assert.equal(first.snapshot.ledger.at(-1).balanceAfter, 52);

  // Idempotent replay does not credit again and explicitly returns effects: [].
  const replay = creditWholeYuanBonus(first.snapshot, {
    operationId: 'op-same-id',
    amountYuan: 2,
    now: 1_700_000_000_000,
  });
  assert.equal(replay.ok, true);
  assert.equal(replay.replayed, true);
  assert.equal(replay.creditedYuan, 0);
  assert.deepEqual(replay.effects, []);
  assert.equal(replay.snapshot.balance, 52);
  assert.equal(replay.snapshot.ledger.length, first.snapshot.ledger.length);

  // Rejects decimal, zero, negative, NaN, Infinity, overflow, bad ID, and bad state.
  for (const badAmount of [0, -1, 0.24, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
    const res = creditWholeYuanBonus(base, { operationId: `bad-${String(badAmount)}`, amountYuan: badAmount });
    assert.equal(res.ok, false, `amountYuan=${badAmount} must be rejected`);
    assert.deepEqual(res.effects, []);
  }
  assert.equal(creditWholeYuanBonus(base, { operationId: ' ', amountYuan: 1 }).code, 'invalid_id');
  assert.equal(creditWholeYuanBonus(base, null).code, 'invalid_id');
  assert.equal(creditWholeYuanBonus({ ...base, balance: 10.5 }, { operationId: 'x', amountYuan: 1 }).code, 'invalid_state');
  assert.equal(
    creditWholeYuanBonus({ ...base, nightMarketRushCents: -5 }, { operationId: 'x', amountYuan: 1 }).code,
    'invalid_state',
  );
});

test('WP-04: store.settleNightMarketRushReward pools cents, credits whole yuan atomically, and rolls back on abort', async () => {
  const fixture = indexedDBFixture();
  const store = openEconomyStore(fixture);
  const near = () => ({ x: NIGHT_MARKET_STALL.x, z: NIGHT_MARKET_STALL.z });

  // Fund player with 200 yuan.
  for (let i = 0; i < 6; i++) {
    await store.settle({ activityId: 'street-skill-challenge', settlementId: `nm-fund-${i}`, outcome: 'excellent' });
  }
  const startBalance = (await store.snapshot()).snapshot.balance;
  assert.equal(Number.isInteger(startBalance), true);

  // Helper to buy, pick up, and eat a night-market rush order at hour 20.
  const buyAndEat = async (operationId, orderInput) => {
    const paid = await commitFoodOrder(store, {
      operationId,
      kind: 'night-market',
      order: { hour: 20, ...orderInput },
      playerPosition: near,
    });
    assert.equal(paid.ok, true);
    const picked = await commitNightMarketPickup(store, {
      operationId,
      action: 'pickup',
      playerPosition: near,
    });
    assert.equal(picked.ok, true);
    const eaten = await commitNightMarketPickup(store, {
      operationId,
      action: 'eat',
      playerPosition: near,
    });
    assert.equal(eaten.ok, true);
    return eaten;
  };

  // 1. Sub-1-yuan reward: enters nightMarketRushCents without polluting integer balance or ledger.
  await buyAndEat('nm-small-1', { itemId: 'stinky-tofu', portionId: 'small', spiceId: 'mild' });
  const beforeSmallSettle = (await store.snapshot()).snapshot;
  const ledgerLenBefore = beforeSmallSettle.ledger.length;
  const smallRes = await store.settleNightMarketRushReward({ operationId: 'nm-small-1' });
  assert.equal(smallRes.ok, true);
  assert.equal(smallRes.code, 'ok');
  assert.equal(smallRes.replayed, false);
  assert.equal(smallRes.creditedYuan, 0);
  assert.equal(smallRes.wholeYuan, 0);
  assert.ok(smallRes.creditedCents >= 20 && smallRes.creditedCents <= 30);
  assert.equal(smallRes.pendingCents, smallRes.creditedCents);
  assert.deepEqual(smallRes.effects, []);
  assert.equal(smallRes.snapshot.balance, beforeSmallSettle.balance);
  assert.equal(Number.isInteger(smallRes.snapshot.balance), true);
  assert.equal(smallRes.snapshot.nightMarketRushCents, smallRes.pendingCents);
  assert.equal(smallRes.snapshot.nightMarketRushRewards['night-market:nm-small-1'].claimed, true);
  assert.equal(smallRes.snapshot.ledger.length, ledgerLenBefore);

  // 2. Accumulate small orders until crossing 100 cents -> atomic +1 yuan wallet credit.
  let totalCentsEarned = smallRes.creditedCents;
  let totalWholeCredited = 0;
  let crossedOpId = null;
  for (let i = 2; i <= 6 && totalWholeCredited === 0; i++) {
    const opId = `nm-small-${i}`;
    await buyAndEat(opId, { itemId: 'stinky-tofu', portionId: 'small', spiceId: 'mild' });
    const balBefore = (await store.snapshot()).snapshot.balance;
    const res = await store.settleNightMarketRushReward({ operationId: opId });
    assert.equal(res.ok, true);
    assert.deepEqual(res.effects, []);
    totalCentsEarned += res.creditedCents;
    totalWholeCredited += res.creditedYuan;
    assert.equal(res.snapshot.balance, balBefore + res.creditedYuan);
    assert.equal(Number.isInteger(res.snapshot.balance), true);
    assert.equal(res.snapshot.nightMarketRushCents, totalCentsEarned % 100);
    if (res.creditedYuan > 0) {
      crossedOpId = opId;
      assert.equal(res.snapshot.operations[opId], 'night-market');
      assert.equal(res.snapshot.operations[`night-market-bonus:${opId}`], 'night-market-bonus');
      assert.equal(res.snapshot.ledger.at(-1).kind, 'night-market-bonus');
      assert.equal(res.snapshot.ledger.at(-1).amount, res.creditedYuan);
    }
  }
  assert.ok(totalWholeCredited >= 1 && crossedOpId !== null);

  // 3. Replay on the crossed operation (both live and after reload) credits 0 and returns effects: [].
  const liveReplay = await store.settleNightMarketRushReward({ operationId: crossedOpId });
  assert.equal(liveReplay.ok, true);
  assert.equal(liveReplay.replayed, true);
  assert.equal(liveReplay.creditedYuan, 0);
  assert.equal(liveReplay.creditedCents, 0);
  assert.deepEqual(liveReplay.effects, []);

  // 4. Atomic transaction abort rolls back claimed + nightMarketRushCents + balance + ledger, then retry succeeds.
  await buyAndEat('nm-abort-1', { itemId: 'spicy-crayfish', portionId: 'one-jin', flavorId: 'garlic' });
  const beforeAbort = (await store.snapshot()).snapshot;
  fixture.beforeCommit((tx, draft) => {
    assert.equal(draft.nightMarketRushRewards['night-market:nm-abort-1'].claimed, true);
    assert.ok(draft.balance > beforeAbort.balance);
    assert.equal(draft.operations['night-market-bonus:nm-abort-1'], 'night-market-bonus');
    tx.abort();
  });
  const aborted = await store.settleNightMarketRushReward({ operationId: 'nm-abort-1' });
  assert.equal(aborted.ok, false);
  assert.equal(aborted.code, 'transaction_aborted');
  assert.deepEqual(aborted.effects, []);
  const afterAbort = (await store.snapshot()).snapshot;
  assert.equal(afterAbort.balance, beforeAbort.balance);
  assert.equal(afterAbort.nightMarketRushCents, beforeAbort.nightMarketRushCents);
  assert.equal(afterAbort.nightMarketRushRewards['night-market:nm-abort-1'].claimed, false);
  assert.equal(Object.hasOwn(afterAbort.operations, 'night-market-bonus:nm-abort-1'), false);

  const retried = await store.settleNightMarketRushReward({ operationId: 'nm-abort-1' });
  assert.equal(retried.ok, true);
  assert.equal(retried.replayed, false);
  assert.ok(retried.creditedYuan >= 1);
  assert.equal(retried.snapshot.balance, beforeAbort.balance + retried.creditedYuan);
  assert.equal(Number.isInteger(retried.snapshot.balance), true);
  assert.deepEqual(retried.effects, []);

  // Invalid inputs are cleanly rejected with effects: [].
  const missing = await store.settleNightMarketRushReward({ operationId: 'non-existent' });
  assert.equal(missing.ok, false);
  assert.equal(missing.creditedYuan, 0);
  assert.deepEqual(missing.effects, []);
  const badInput = await store.settleNightMarketRushReward(null);
  assert.equal(badInput.ok, false);
  assert.equal(badInput.creditedYuan, 0);
  assert.deepEqual(badInput.effects, []);

  store.close();

  // Reload persistence check.
  const reloaded = openEconomyStore(fixture);
  const reloadedReplay = await reloaded.settleNightMarketRushReward({ operationId: 'nm-abort-1' });
  assert.equal(reloadedReplay.ok, true);
  assert.equal(reloadedReplay.replayed, true);
  assert.equal(reloadedReplay.creditedYuan, 0);
  assert.equal(reloadedReplay.creditedCents, 0);
  assert.deepEqual(reloadedReplay.effects, []);
  assert.equal(reloadedReplay.snapshot.balance, retried.snapshot.balance);
  assert.equal(reloadedReplay.snapshot.nightMarketRushCents, retried.snapshot.nightMarketRushCents);
  reloaded.close();
});
