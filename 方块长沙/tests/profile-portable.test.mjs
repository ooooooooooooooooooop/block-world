import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createEconomyState, readEconomyState } from '../src/economy-core.mjs';
import {
  exportPortableProfile, importPortableProfile, normalizePortableProfile, resolveProfileSyncDecision,
} from '../src/profile-portable.mjs';
import { VEHICLE_CATALOG } from '../src/vehicle-contract.mjs';

function compareProgress(a, b) {
  return resolveProfileSyncDecision({ local: { profile: a }, cloud: { profile: b, rev: 4 }, baseRev: 4 });
}

test('sync ignores only root time and object key order, preserving JSON semantics', () => {
  const a = { updatedAt: 1, cityState: { x: 0, updatedAt: 7 }, ledger: [{ id: 1, n: 2 }, 3] };
  const b = { ledger: [{ n: 2, id: 1 }, 3], cityState: { updatedAt: 7, x: -0 }, updatedAt: 2 };
  assert.deepEqual(compareProgress(a, b), { action: 'none', baseRev: 4 });
  for (const changed of [
    { ...b, cityState: { ...b.cityState, updatedAt: 8 } },
    { ...b, cityState: { ...b.cityState, x: 1 } },
    { ...b, ledger: [...b.ledger].reverse() },
    { ...b, ledger: { ...b.ledger } },
    { ...b, ledger: [{ n: 2, other: 1 }, 3] },
    { ...b, ledger: [b.ledger[0], 4] },
    { ledger: b.ledger },
  ]) assert.deepEqual(compareProgress(a, changed), { action: 'upload', ifMatch: 4 });
  assert.equal(compareProgress({ missing: undefined, values: [, NaN, Infinity, undefined] },
    { values: [null, null, null, null] }).action, 'none');
  assert.equal(compareProgress({ time: new Date(0) }, { time: new Date(0).toJSON() }).action, 'none');
});

test('earlier differences and shared references cannot hide serialization errors', () => {
  const cyclic = {};
  cyclic.self = cyclic;
  for (const [tail, error] of [[{ id: 1n }, TypeError], [cyclic, RangeError]]) {
    const bad = { cityState: { x: 1 }, tail };
    const other = { cityState: { x: 2 } };
    assert.throws(() => compareProgress(bad, other), error);
    assert.throws(() => compareProgress(other, bad), error);
    assert.throws(() => compareProgress(bad, bad), error);
  }
  let reads = 0;
  const tail = { get value() { reads++; throw new Error('unreadable'); } };
  assert.throws(() => compareProgress({ cityState: 1 }, { cityState: 2, tail }), /unreadable/);
  assert.equal(reads, 1);
});

function demoProfile(economy = createEconomyState()) {
  return normalizePortableProfile({
    profileId: 'portable-test', appearance: { schemaVersion: 1, nickname: '长沙玩家', hairStyle: 3 },
    economy, cityState: { changsha: { explored: ['wuyi'] } }, catalogVersion: 'test', updatedAt: 10,
  });
}

test('all 24 legacy vehicle entries round-trip independently without creating ownership', () => {
  const catalog = Object.keys(VEHICLE_CATALOG);
  assert.equal(catalog.length, 24);
  for (const id of catalog) {
    const state = createEconomyState();
    state.inventory[id] = 1;
    state.vehiclePurchaseIds = { [id]: 'purchase-1' };
    state.vehicleConfigurations = { [id]: { livery: 'blue', options: { seatTrim: 'cloth' } } };
    const profile = demoProfile(state);
    const document = JSON.parse(exportPortableProfile(profile));
    const result = importPortableProfile(JSON.stringify(document), null);
    assert.equal(document.manifest.vehicleCount, 1, id);
    assert.deepEqual(result.profile.economy.inventory, { [id]: 1 }, id);
    assert.deepEqual(result.profile.economy.vehiclePurchaseIds, state.vehiclePurchaseIds, id);
    assert.deepEqual(result.profile.economy.vehicleConfigurations, state.vehicleConfigurations, id);
    assert.deepEqual(result.profile.economy.vehicleLoadout, profile.economy.vehicleLoadout, id);
    assert.equal(result.profile.avatarV2.nickname, '长沙玩家');
  }
  assert.deepEqual(demoProfile().economy.inventory, {});
  const legacyCore = {
    currency: createEconomyState().currency, balance: 12, inventory: {}, equipment: {},
    orders: {}, settlements: {}, operations: {},
  };
  assert.equal(Object.propertyIsEnumerable.call(readEconomyState(legacyCore).snapshot, 'homes'), false);
  assert.deepEqual(demoProfile(readEconomyState(legacyCore).snapshot).economy.homes, {});
});

test('mixed city assets, lease times, vehicle positions and deduplication survive export', () => {
  const economy = createEconomyState();
  economy.homes = {
    'legacy-flat': { owned: true },
    'chengdu:flat-1': { lease: { homeId: 'chengdu:flat-1', expiresAt: 5000 }, custom: { paint: 'red' } },
  };
  economy.inventory['chengdu:tea'] = 7;
  economy.equipment.mug = 'chengdu:tea';
  economy.garageSlots = { 'chengdu:flat-1:slot-1': 'purchase-1' };
  economy.vehicleLocations = {
    'purchase-1': { state: 'stored', homeId: 'chengdu:flat-1', slotId: 'slot-1', vehicleId: 'scooter' },
  };
  economy.driver.activeOrder = { id: 'driver-1', cityId: 'chengdu' };
  economy.delivery = { id: 'delivery-1', cityId: 'chengdu' };
  economy.vehicleRental = { kind: 'scooter', mode: 'single-rent', remainingUses: 1, expiresAt: 9000 };
  economy.operations.op = 'buy';
  economy.settlements['order-1'] = true;
  economy.receipts.business['order-1'] = { fare: 15 };
  const profile = demoProfile(economy);
  profile.cityState.chengdu = { restorePoint: { x: 1, z: 2 }, 'chengdu:custom': ['foo'] };
  const result = importPortableProfile(exportPortableProfile(profile), null);
  assert.deepEqual(result.profile, profile);
  assert.deepEqual(result.profile.economy.homes, economy.homes);
  assert.deepEqual(result.profile.economy.equipment, economy.equipment);
  assert.equal(result.profile.economy.inventory['chengdu:tea'], 7);
});

test('UTF-8 digest, self-edited safe balance, preview and backup', () => {
  const current = demoProfile();
  const exported = JSON.parse(exportPortableProfile(current));
  const sort = value => Array.isArray(value) ? value.map(sort)
    : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sort(value[key])]))
      : value;
  assert.equal(exported.sha256, createHash('sha256').update(JSON.stringify(sort(exported.profile)), 'utf8').digest('hex'));
  exported.profile.economy.balance = Number.MAX_SAFE_INTEGER;
  exported.profile.economy.inventory.scooter = 1;
  exported.profile.economy.homes['chengdu:flat-1'] = { owned: true };
  const changed = JSON.stringify(exported);
  const preview = importPortableProfile(changed, current);
  assert.equal(preview.requiresConfirmation, true);
  assert.equal(preview.profile, null);
  assert.deepEqual(preview.preview, {
    balance: { before: 0, after: Number.MAX_SAFE_INTEGER, delta: Number.MAX_SAFE_INTEGER },
    vehicleCount: { before: 0, after: 1, delta: 1 },
    homeCount: { before: 0, after: 1, delta: 1 },
  });
  const result = importPortableProfile(changed, current, { confirmEdited: true });
  assert.equal(result.profile.economy.balance, Number.MAX_SAFE_INTEGER);
  assert.deepEqual(result.backup, current);
  assert.notEqual(result.backup.economy, current.economy);
  for (const invalid of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, null]) {
    exported.profile.economy.balance = invalid;
    assert.throws(() => importPortableProfile(JSON.stringify(exported), current, { confirmEdited: true }), /balance/);
  }
});

test('transient and dangerous fields are removed at every depth', () => {
  const profile = demoProfile();
  profile.session = 'session';
  profile.photos = ['image'];
  profile.economy.inventory = JSON.parse('{"__proto__":123,"constructor":1,"token":9,"chengdu:tea":3}');
  profile.cityState.chengdu = JSON.parse('{"__proto__":{"polluted":true},"constructor":{},"session":1,"token":"t","passengers":["peer"],"seat":"front","roomLocks":{},"chat":[],"parked":true}');
  const result = importPortableProfile(JSON.stringify(profile), null);
  assert.deepEqual(result.profile.economy.inventory, { 'chengdu:tea': 3 });
  assert.deepEqual(result.profile.cityState.chengdu, { parked: true });
  assert.equal(Object.prototype.polluted, undefined);
  assert.equal(Object.hasOwn(result.profile, 'session'), false);
  assert.equal(Object.hasOwn(result.profile, 'photos'), false);
  assert.equal(JSON.parse(exportPortableProfile(profile)).profile.cityState.chengdu.parked, true);
});

test('only one-sided changes sync automatically, while independent saves and 412 keep both copies', () => {
  const local = { profile: demoProfile(), dirty: true };
  const cloud = { profile: demoProfile(), rev: 3 };
  cloud.profile.economy.balance = 15;
  cloud.profile.updatedAt = 1;
  assert.equal(resolveProfileSyncDecision({ local }).ifNoneMatch, '*');
  assert.equal(resolveProfileSyncDecision({ cloud }).action, 'download');
  assert.equal(resolveProfileSyncDecision({ local, cloud, baseRev: 3 }).ifMatch, 3);
  assert.equal(resolveProfileSyncDecision({ local: { ...local, dirty: false }, cloud, baseRev: 2 }).action, 'download');
  const conflict = { action: 'conflict', local, cloud, choices: ['local', 'cloud', 'copy'] };
  assert.deepEqual(resolveProfileSyncDecision({ local, cloud }), conflict);
  assert.deepEqual(resolveProfileSyncDecision({ local, cloud, baseRev: 2 }), conflict);
  assert.deepEqual(resolveProfileSyncDecision({ local, cloud: { status: 412, current: cloud }, baseRev: 3 }), conflict);
  assert.equal(resolveProfileSyncDecision({ local, cloud: { ...cloud, profile: {
    ...local.profile, updatedAt: 200,
  } } }).action, 'none');
});

test('portable v3 preserves original avatar extensions across cities and repeated file exports',()=>{
  const original=demoProfile();
  const fresh={...original,avatarV2:{...original.avatarV2,bodyMorph:{height:198,legs:82},
    customColors:{skin:'#000000',shirt:'#00ff00',shoes:'#ff0000'},
    pixelDecal:{v:1,slot:'chest',rgba:'00FF00FF'+'00000000'.repeat(255)}},
    cityState:{...original.cityState,demo:{explored:['market']}},
  };
  const document=exportPortableProfile(fresh);
  const imported=importPortableProfile(document,original);
  assert.equal(imported.checksumMismatch,false);
  assert.equal(imported.profile.schemaVersion,3);
  assert.equal(imported.profile.avatarV2.schemaVersion,2);
  assert.equal(imported.profile.avatarV2.customColors.shirt,'#00FF00');
  assert.equal(imported.profile.avatarV2.pixelDecal.rgba,fresh.avatarV2.pixelDecal.rgba);
  assert.deepEqual(imported.profile.cityState,fresh.cityState);
  assert.deepEqual(imported.backup,original);
  assert.equal(exportPortableProfile(imported.profile),document);
});

test('portable import refuses invalid extensions before copying even after edited-file confirmation',()=>{
  const original=demoProfile();
  const edited=JSON.parse(exportPortableProfile(original));
  edited.profile.avatarV2.pixelDecal={v:1,slot:'chest',rgba:'00000001'.repeat(256)};
  assert.throws(()=>importPortableProfile(JSON.stringify(edited),original,{confirmEdited:true}),/character extension/);
  assert.throws(()=>importPortableProfile('X'.repeat(8*1024*1024+1),original),/8 MiB/);
  const deep={};
  let child=deep;
  for(let i=0;i<80;i++)child=child.child={};
  edited.profile.avatarV2={bodyMorph:{height:deep}};
  assert.throws(()=>normalizePortableProfile(edited.profile),/character extension: height/);
  assert.deepEqual(original,demoProfile());
});
