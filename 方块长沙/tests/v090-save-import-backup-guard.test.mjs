import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizePortableProfile } from '../src/profile-portable.mjs';
import { readEconomyState, settle } from '../src/economy-core.mjs';
import { portableImportFingerprints, isPortableImportRetry } from '../src/portable-import-guard.mjs';

const source = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
const section = (start, end) => {
  const a = source.indexOf(start), b = source.indexOf(end, a);
  assert.ok(a >= 0 && b > a);
  return source.slice(a, b);
};
const profile = balance => normalizePortableProfile({
  profileId: 'player', balance, cityState: { changsha: { position: { x: balance, z: 2, worldVersion: 'v' } } },
});

// Exercise the app's real transaction callbacks and post-commit refresh.
// The two-key ledger double drains requests synchronously before completion.
function fixture(original, started = true) {
  const rows = new Map([['offline', original.economy]]);
  const puts = [], ui = [];
  let ids = 0;
  const indexedDB = {
    open() {
      const request = { result: { close() {}, transaction() {
        const pending = [], draft = new Map(rows);
        let aborted = false;
        const tx = {
          abort() { aborted = true; },
          objectStore: () => ({
            transaction: tx,
            get(key) {
              const read = {};
              pending.push(() => {
                read.result = structuredClone(draft.get(key));
                read.onsuccess();
              });
              return read;
            },
            put(value, key) {
              puts.push(key);
              draft.set(key, structuredClone(value));
            },
          }),
        };
        queueMicrotask(() => {
          while (pending.length && !aborted) pending.shift()();
          if (aborted) return tx.onabort();
          draft.forEach((value, key) => rows.set(key, value));
          tx.oncomplete();
        });
        return tx;
      } } };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  };
  const store = {
    snapshot() { ui.push('snapshot'); return readEconomyState(rows.get('offline')); },
    close() {},
  };
  const env = {
    indexedDB, normalizePortableProfile, readEconomyState, portableImportFingerprints, isPortableImportRetry,
    newEconomyOperationId: () => 'import-' + ++ids,
    session: { started }, scooterSession: started ? { commit: work => work(store) } : null,
    openEconomyStore: () => store, ensureGameplayRuntime() {}, portableProfileReady: () => true,
    worldVersion: () => 'v', readProgress: () => null, PROGRESS_KEY: 'progress',
    world: {
      setPlayerAppearance: avatar => ui.push(avatar),
      restoreStreetToyEquipment: equipment => ui.push(equipment),
      restore: point => ui.push(point.x),
    },
    localStorage: { setItem: (_, json) => ui.push(JSON.parse(json).portableImport) },
    syncWelcomeSave: point => ui.push(point.portableImport),
  };
  const apply = new Function(...Object.keys(env), [
    '"use strict"; let portableId, profileMetadata, playerAppearance;',
    section('function portableLedger(', 'function portableProgress('),
    section('function importedProgress(', 'async function joinPublicCity('),
    'return applyLocalPortableProfile;',
  ].join('\n'))(...Object.values(env));
  return { apply, rows, puts, ui, record: () => rows.get('portable-profile') };
}

test('20 first imports and 100 retries preserve the original record byte for byte with zero retry puts', async () => {
  for (let i = 1; i <= 20; i++) {
    const before = profile(i), incoming = profile(100 + i);
    const started = i % 2 === 0;
    const f = fixture(before, started);
    await f.apply(incoming, before);
    assert.deepEqual(f.puts, ['offline', 'portable-profile']);
    assert.deepEqual(f.record().backup, before);
    assert.equal(f.record().importId, 'import-1');
    const bytes = JSON.stringify(f.record());
    f.puts.length = 0;
    for (let n = 1; n <= 5; n++) {
      f.ui.length = 0;
      const economy = Object.fromEntries(Object.entries(incoming.economy).reverse());
      await f.apply({ ...incoming, economy, importId: 'retry-' + n, updatedAt: n,
        exportedAt: n, importedAt: n }, incoming);
      assert.deepEqual(f.puts, []);
      assert.equal(JSON.stringify(f.record()), bytes);
      assert.deepEqual(f.ui, ['snapshot', incoming.avatarV2, {}, ...(started ? [100 + i] : []),
        'import-1', 'import-1']);
    }
  }
});

test('a settlement after preview is backed up on rollback, and retries retain that backup', async () => {
  const before = profile(1), incoming = profile(2), f = fixture(before);
  await f.apply(incoming, before);
  const result = settle(f.rows.get('offline'), {
    activityId: 'street-stall-order', settlementId: 'new-order', outcome: 'good',
  });
  assert.ok(result.ok);
  f.rows.set('offline', result.snapshot);
  await f.apply(incoming, incoming);
  assert.equal(f.record().importId, 'import-2');
  assert.deepEqual(f.record().backup, normalizePortableProfile({ ...incoming, economy: result.snapshot }));
  assert.equal(f.record().backup.economy.balance, 22);
  assert.equal(f.rows.get('offline').balance, 2);
  f.puts.length = 0;
  await f.apply(incoming, incoming);
  assert.deepEqual(f.puts, []);
});

test('a different position with identical economy is a new import', async () => {
  const before = profile(1), incoming = profile(2), f = fixture(before);
  await f.apply(incoming, before);
  await f.apply({ ...incoming, cityState: profile(3).cityState }, incoming);
  assert.equal(f.record().importId, 'import-2');
  assert.deepEqual(f.record().backup, incoming);
  assert.equal(f.record().cityState.changsha.position.x, 3);
});

test('equal balances cannot mask ledger, receipt, order, equipment or asset changes', () => {
  const p = profile(10);
  const incoming = portableImportFingerprints(p, p.economy);
  const existing = { ...incoming, importId: 'first' };
  assert.equal(isPortableImportRetry(existing, incoming, p.economy), true);
  assert.equal(isPortableImportRetry({ importId: 'legacy' }, incoming, p.economy), false);
  assert.equal(isPortableImportRetry(existing, incoming, undefined), false);
  for (const change of [
    { ledger: [{ at: 1 }] }, { receipts: { operations: {}, business: { a: 1 } } },
    { orders: { a: 'active' } }, { settlements: { a: 'done' } }, { driver: { activeOrder: 'a' } },
    { equipment: { toy: 'a' } }, { inventory: { bike: 1 } }, { vehicleLocations: { a: 'stored' } },
    { delivery: { phase: 'pickup' } }, { fishReceipts: { a: 1 } }, { nightMarketRushCents: 9 },
  ]) {
    assert.equal(isPortableImportRetry(existing, incoming, { ...p.economy, ...change }), false,
      Object.keys(change)[0]);
  }
});
