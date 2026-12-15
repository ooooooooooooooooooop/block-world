import test from 'node:test';
import assert from 'node:assert/strict';
import { openEconomyStore } from '../src/economy-store.mjs';

const OFFLINE_DB = 'block-changsha-economy-offline';
const order = { activityId: 'street-stall-order', settlementId: 'run-1', outcome: 'good' };
const buy = { operationId: 'buy-1', sku: 'confetti-cannon', quantity: 1 };

// The adapter serializes transactions across connections. A put succeeds on the
// private draft before the simulated commit can be delayed or aborted.
function indexedDBFixture({ failUpgrade = false, legacy } = {}) {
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

test('two connections compete atomically when only one purchase is affordable', async () => {
  const fixture = indexedDBFixture();
  const first = openEconomyStore(fixture);
  const second = openEconomyStore(fixture);
  assert.equal(Object.isFrozen(first), true);
  assert.deepEqual(Object.keys(first), [
    'snapshot', 'settle', 'purchase', 'use', 'equip', 'beginFishingCast', 'keepCatch',
    'releaseCatch', 'sellCatch', 'selectFishingGear', 'close',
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
