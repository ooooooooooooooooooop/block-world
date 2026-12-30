import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import test from 'node:test';
import { createSha256, sha256, sha256Bytes } from '../src/browser-crypto.mjs';
import { createCityExperience, PHOTO_LOOKOUTS } from '../src/city-experience.mjs';
import { createEconomyState } from '../src/economy-core.mjs';
import { openEconomyStore } from '../src/economy-store.mjs';
import { createGameHud } from '../src/game-hud.mjs';
import {
  buyFurniture,
  createFurnitureLedger,
  FURNITURE_CATALOG,
  interactWithFurniture,
  moveFurniture,
  placeFurniture,
  validateFurnitureLedger,
  validateFurniturePlacement,
} from '../src/home-furniture.mjs';
import { HOUSING_CATALOG } from '../src/housing-catalog.mjs';
import { ITINERARIES } from '../src/itineraries.mjs';
import { createJourney } from '../src/journey.mjs';
import { isPortableImportRetry, portableImportFingerprints } from '../src/portable-import-guard.mjs';
import {
  canonicalSha256,
  exportPortableProfile,
  importPortableProfile,
  normalizePortableProfile,
  resolveProfileSyncDecision,
} from '../src/profile-portable.mjs';
import { indexedDBFixture } from './delivery-ledger.test.mjs';

function referenceSortedJson(value) {
  const sort = v => {
    if (Array.isArray(v)) return v.map(sort);
    if (v === null || typeof v !== 'object') return v;
    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) return v;
    return Object.fromEntries(Object.keys(v).sort().map(key => [key, sort(v[key])]));
  };
  return JSON.stringify(sort(value));
}

function referenceSha256Json(value) {
  return createHash('sha256').update(referenceSortedJson(value), 'utf8').digest('hex');
}

function buildProfile(balance = 1000, extraOps = 0) {
  const economy = createEconomyState();
  economy.balance = balance;
  for (let i = 0; i < extraOps; i++) {
    const id = `op-${i}`;
    economy.operations[id] = 'milk-tea';
    economy.receipts.operations[id] = {
      kind: 'milk-tea',
      fingerprint: `{"item":"youlan","i":${i}}`,
      entry: {
        id: `ledger:${i}`,
        at: 1700000000000 + i,
        kind: 'milk-tea',
        amount: -18,
        balanceAfter: balance,
        label: '茶颜悦色·幽兰拿铁',
        meta: { shopId: 'wuyi-1', operationId: id },
      },
    };
  }
  return normalizePortableProfile({
    schemaVersion: 3,
    profileId: 'regression-profile-1',
    catalogVersion: 'changsha-1',
    updatedAt: 1700001000000,
    avatarV2: {
      schemaVersion: 2,
      nickname: '星城漫步者',
      bodyMorph: { height: 180, build: 10 },
      customColors: { hair: '#3B2C28', shirt: '#4B8FBF' },
      pixelDecal: { v: 1, slot: 'chest', rgba: 'FF5533FF'.repeat(256) },
    },
    economy,
    cityState: {
      changsha: { position: { x: 10, y: 0, z: 20, yaw: 0.5, pitch: 0, worldVersion: 'v1' }, homeSpawnId: null },
    },
  });
}

// =========================================================================
// (a) journey CoW cached read-only view & revision isolation
// =========================================================================
test('journey readonlySnapshot caches unchanged views and isolates observeDistance from subtree cloning', () => {
  const journey = createJourney();
  journey.discover({ id: 'poi-1', name: '五一广场' });
  journey.savedPhoto({
    id: 'photo-1',
    place: '五一广场',
    createdAt: '2026-10-01T12:00:00Z',
    visibleSubjects: [{ objectId: 'osm:way/1001', name: '平和堂', visibleSamples: 5 }],
  });
  journey.talk({ found: true, npcId: 'npc-1', name: '王师傅', place: '五一广场', message: '欢迎来长沙' });
  journey.mergeQuest('q1', { stage: 1 });
  journey.mergeNpcMemory('aman', { met: true });
  journey.grantUnlock('retro-stamp');
  journey.recordStreetFind('food', 'stinky-tofu');
  journey.track('visit:poi-1');

  const revBefore = journey.revision;
  const contentRevBefore = journey.contentRevision;
  const distRevBefore = journey.distanceRevision;

  const snap1 = journey.readonlySnapshot();
  const snap2 = journey.peek();
  assert.equal(snap1, snap2, 'unchanged readonlySnapshot / peek must return identical cached reference');
  assert.deepEqual(snap1, journey.snapshot());

  // Non-increasing or invalid observeDistance must be a no-op with zero revision bump
  journey.observeDistance(0, 0);
  journey.observeDistance(NaN, -5);
  assert.equal(journey.revision, revBefore);
  assert.equal(journey.distanceRevision, distRevBefore);
  assert.equal(journey.readonlySnapshot(), snap1);

  // Walking observeDistance bumps ONLY distanceRevision and reuses all heavy subtrees
  journey.observeDistance(42.5, 10);
  assert.equal(journey.contentRevision, contentRevBefore);
  assert.equal(journey.distanceRevision, distRevBefore + 1);
  assert.equal(journey.revision, revBefore + 1);

  const snapAfterWalk = journey.readonlySnapshot();
  assert.notEqual(snapAfterWalk, snap1);
  assert.equal(snap1.distance, 0, 'prior readonlySnapshot must remain immutable');
  assert.equal(snapAfterWalk.distance, 42.5);
  assert.equal(snapAfterWalk.distanceRidden, 10);
  assert.equal(snapAfterWalk.photos, snap1.photos, 'walking must reuse photos reference');
  assert.equal(snapAfterWalk.discoveries, snap1.discoveries, 'walking must reuse discoveries reference');
  assert.equal(snapAfterWalk.subjects, snap1.subjects, 'walking must reuse subjects reference');
  assert.equal(snapAfterWalk.encounters, snap1.encounters, 'walking must reuse encounters reference');
  assert.equal(snapAfterWalk.quests, snap1.quests, 'walking must reuse quests reference');
  assert.equal(snapAfterWalk.npcMemory, snap1.npcMemory, 'walking must reuse npcMemory reference');
  assert.equal(snapAfterWalk.unlocks, snap1.unlocks, 'walking must reuse unlocks reference');
  assert.equal(snapAfterWalk.streetFinds, snap1.streetFinds, 'walking must reuse streetFinds reference');
  assert.equal(snapAfterWalk.photoStamps, snap1.photoStamps, 'walking must reuse photoStamps reference');
  assert.equal(snapAfterWalk.explorationV1, snap1.explorationV1, 'walking must reuse explorationV1 reference');
  assert.deepEqual(snapAfterWalk, journey.snapshot());
});

test('journey CoW invalidates contentRevision on all content & exploration mutations while keeping prior views immutable', () => {
  const journey = createJourney();
  const initial = journey.readonlySnapshot();

  // 1. discover + duplicate no-op
  const r0 = journey.contentRevision;
  assert.equal(journey.discover({ id: 'wuyi', name: '五一广场' }), true);
  assert.equal(journey.contentRevision, r0 + 1);
  assert.equal(journey.discover({ id: 'wuyi', name: '五一广场' }), false);
  assert.equal(journey.contentRevision, r0 + 1);
  assert.deepEqual(initial.discoveries, {}, 'CoW must not mutate prior readonlySnapshot.discoveries');

  const afterDisc = journey.readonlySnapshot();
  assert.ok(afterDisc.discoveries.wuyi);

  // 2. savedPhoto + hydration + throwing identity mismatch
  const r1 = journey.contentRevision;
  assert.throws(() => journey.savedPhoto({
    id: 'bad',
    visibleSubjects: [{ objectId: 'osm:node/1', osmType: 'way', osmId: '1', name: '冲突', visibleSamples: 2 }],
  }), /identity mismatch/);
  assert.equal(journey.contentRevision, r1, 'failed savedPhoto must not bump revision');
  assert.equal(journey.savedPhoto({ id: 'p1', place: '太平街', visibleSubjects: [] }), true);
  assert.equal(journey.contentRevision, r1 + 1);
  assert.equal(Object.keys(afterDisc.photos).length, 0, 'CoW must not mutate prior readonlySnapshot.photos');
  assert.equal(journey.savedPhoto({ id: 'p1', time: 'night' }), true);
  assert.equal(journey.contentRevision, r1 + 2);
  assert.equal(journey.savedPhoto({ id: 'p1', time: 'day' }), false);
  assert.equal(journey.contentRevision, r1 + 2);

  // 3. talk, recordPhotoStamps, recordStreetFind, mergeQuest, mergeNpcMemory, grantUnlock, track
  const beforeMisc = journey.readonlySnapshot();
  const r2 = journey.contentRevision;
  assert.equal(journey.talk({ found: true, npcId: 'n1', name: '李姐', message: '你好' }), true);
  assert.equal(journey.talk({ found: true, npcId: 'n1', name: '李姐', message: '你好' }), false);
  journey.recordPhotoStamps([{ id: PHOTO_LOOKOUTS[0].id }]);
  journey.recordPhotoStamps([{ id: PHOTO_LOOKOUTS[0].id }]); // duplicate no-op
  assert.equal(journey.recordStreetFind('catch', 'crucian'), true);
  journey.mergeQuest('act1', { step: 2 });
  journey.mergeNpcMemory('chen', { greeted: true });
  assert.equal(journey.grantUnlock('film-1'), true);
  assert.equal(journey.grantUnlock('film-1'), false);
  journey.track('visit:wuyi');
  journey.track('visit:wuyi'); // duplicate no-op
  assert.equal(journey.contentRevision, r2 + 7);
  assert.deepEqual(beforeMisc.encounters, {});
  assert.deepEqual(beforeMisc.photoStamps, []);
  assert.deepEqual(beforeMisc.streetFinds.catch, {});

  // 4. exploration mutations invalidate journey.contentRevision & explorationV1
  const beforeExp = journey.readonlySnapshot();
  const rExp = journey.contentRevision;
  const itinerary = ITINERARIES[0];
  assert.equal(journey.exploration.start(itinerary.id), true);
  assert.equal(journey.contentRevision, rExp + 1);
  assert.equal(beforeExp.explorationV1.active, null);
  assert.equal(journey.readonlySnapshot().explorationV1.active.id, itinerary.id);
  assert.ok(journey.exploration.go());
  assert.equal(journey.readonlySnapshot().explorationV1.active.paused, false);
  journey.exploration.pause();
  assert.equal(journey.readonlySnapshot().explorationV1.active.paused, true);
  assert.equal(journey.exploration.cross('芙蓉区'), true);
  assert.equal(journey.exploration.cross('芙蓉区'), false);
  assert.ok(journey.readonlySnapshot().explorationV1.crossings['芙蓉区']);
  journey.exploration.end();
  assert.equal(journey.readonlySnapshot().explorationV1.active, null);
  assert.deepEqual(journey.readonlySnapshot(), journey.snapshot());

  // 5. snapshot() remains an isolated mutable copy
  const mutable = journey.snapshot();
  mutable.discoveries.wuyi.name = 'MUTATED';
  assert.equal(journey.readonlySnapshot().discoveries.wuyi.name, '五一广场');
  assert.equal(journey.snapshot().discoveries.wuyi.name, '五一广场');
});

test('game-hud works with real createJourney cached views and reflects discoveries immediately', () => {
  const elements = new Map();
  const innerHtmlWrites = Object.create(null);
  const noop = () => {};
  const makeEl = id => {
    let html = '';
    return {
      id, className: '', hidden: true, dataset: {},
      style: { display: '', setProperty: noop, getPropertyValue: () => '' },
      width: 0, height: 0, clientWidth: 196,
      addEventListener: noop, removeEventListener: noop,
      setAttribute: noop, getAttribute: () => null,
      querySelector: () => null, querySelectorAll: () => [],
      getContext: () => ({}),
      textContent: '',
      get innerHTML() { return html; },
      set innerHTML(v) { innerHtmlWrites[id] = (innerHtmlWrites[id] || 0) + 1; html = String(v); },
    };
  };
  const prevDoc = globalThis.document;
  globalThis.document = {
    hidden: true,
    body: { dataset: {} },
    documentElement: { style: { setProperty: noop } },
    createElement: tag => makeEl(`created:${tag}`),
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, makeEl(id));
      return elements.get(id);
    },
  };
  try {
    const pois = [
      { id: 'p-a', name: '甲地', district: '芙蓉区', world: { x: 200, z: 0 } },
      { id: 'p-b', name: '乙地', district: '天心区', world: { x: 300, z: 0 } },
    ];
    const journey = createJourney({ pois });
    journey.discover(pois[0]);
    const state = {
      x: 0, z: 0, yaw: 0, time: 'day', weather: 'clear', clock: { hour: 10, weather: 'clear' },
      distanceWalked: 10,
      visitTargets: Object.fromEntries(pois.map(p => [p.id, { poiId: p.id, name: p.name, world: { ...p.world }, pointRole: 'entrance' }])),
      arrivals: [], place: null, nearestPoi: null,
    };
    const hud = createGameHud({
      world: { getState: () => state, getLocalMapRevision: () => 0 },
      pois,
      getJourney: () => journey,
      experience: createCityExperience(pois),
      onTrack() {},
      onPhoto() {},
    });
    hud.update(state);
    const stampsBeforeWalk = innerHtmlWrites['travel-stamps'] || 0;
    const placesBeforeWalk = innerHtmlWrites['guide-places'] || 0;
    for (let i = 1; i <= 20; i++) {
      hud.update({ ...state, x: i, distanceWalked: 10 + i });
    }
    assert.equal(innerHtmlWrites['travel-stamps'], stampsBeforeWalk);
    assert.equal(innerHtmlWrites['guide-places'], placesBeforeWalk);

    journey.discover(pois[1]);
    hud.update({ ...state, x: 21, distanceWalked: 31 });
    assert.equal(innerHtmlWrites['travel-stamps'], stampsBeforeWalk + 1);
    assert.equal(innerHtmlWrites['guide-places'], placesBeforeWalk + 1);
    assert.match(elements.get('guide-places').innerHTML, /乙地/);
    hud.dispose();
  } finally {
    globalThis.document = prevDoc;
  }
});

// =========================================================================
// (b) sameProgress parity (normalized, mixed, raw/getter/prototype) & copyData
// =========================================================================
test('sameProgress preserves exact parity across normalized, mixed, mutated, and adversarial raw inputs', () => {
  const cmp = (a, b) => resolveProfileSyncDecision({
    local: { profile: a },
    cloud: { profile: b, rev: 7 },
    baseRev: 7,
  });

  // Normalized vs normalized: identical except updatedAt
  const normA = buildProfile(5000, 120);
  const normB = buildProfile(5000, 120);
  normB.updatedAt += 99999;
  assert.deepEqual(cmp(normA, normB), { action: 'none', baseRev: 7 });

  // Normalized vs shallow spread { ...normA, updatedAt }
  assert.deepEqual(cmp(normA, { ...normA, updatedAt: 42 }), { action: 'none', baseRev: 7 });

  // Normalized cityState change (fast short-circuit path)
  const normMoved = buildProfile(5000, 120);
  normMoved.cityState.changsha.position.x += 0.25;
  assert.deepEqual(cmp(normA, normMoved), { action: 'upload', ifMatch: 7 });

  // Normalized economy change
  const normSpent = buildProfile(4999, 120);
  assert.deepEqual(cmp(normA, normSpent), { action: 'upload', ifMatch: 7 });

  // Normalized avatar change
  const normAvatar = buildProfile(5000, 120);
  normAvatar.avatarV2.nickname = '另一位旅人';
  assert.deepEqual(cmp(normA, normAvatar), { action: 'upload', ifMatch: 7 });

  // Mixed normalized vs structuredClone / JSON.parse
  const parsedSame = JSON.parse(JSON.stringify(normA));
  parsedSame.updatedAt += 1;
  assert.deepEqual(cmp(normA, parsedSame), { action: 'none', baseRev: 7 });
  const parsedMoved = JSON.parse(JSON.stringify(normA));
  parsedMoved.cityState.changsha.position.z -= 1;
  assert.deepEqual(cmp(normA, parsedMoved), { action: 'upload', ifMatch: 7 });

  // Adversarial: bolted-on BigInt / getter on a normalized profile MUST STILL THROW (never hidden!)
  const poisonedRoot = buildProfile(5000, 10);
  poisonedRoot.tail = { id: 1n };
  assert.throws(() => cmp(poisonedRoot, normMoved), TypeError);

  const poisonedSubtree = buildProfile(5000, 10);
  poisonedSubtree.economy = { id: 1n };
  assert.throws(() => cmp(poisonedSubtree, normMoved), TypeError);

  // Raw non-enumerable own property must not match enumerable property on other side
  const a = { cityState: { x: 1 }, extra: 1 };
  const b = { cityState: { x: 1 }, other: 2 };
  Object.defineProperty(b, 'extra', { value: 1, enumerable: false });
  assert.deepEqual(cmp(a, b), { action: 'upload', ifMatch: 7 });

  // Raw getter read count == 1 even when cityState differs earlier
  let getterReads = 0;
  const getterObj = { cityState: { x: 2 }, tail: { get boom() { getterReads++; throw new Error('boom-getter'); } } };
  assert.throws(() => cmp({ cityState: { x: 1 } }, getterObj), /boom-getter/);
  assert.equal(getterReads, 1);

  // Custom prototype & Date toJSON parity
  class Box { constructor(v) { this.v = v; } }
  assert.deepEqual(cmp({ box: new Box(1) }, { box: { v: 1 } }), { action: 'none', baseRev: 7 });
  assert.deepEqual(cmp({ at: new Date(12345) }, { at: new Date(12345).toJSON() }), { action: 'none', baseRev: 7 });
});

test('normalizePortableProfile strips ASCII & Unicode-case excluded keys without double-normalizing extensions', () => {
  const raw = buildProfile(200, 5);
  raw.cityState.changsha = {
    'SESSION-ID': 'drop-1',
    'Access Token': 'drop-2',
    '__PROTO__': { bad: true },
    'Room Locks': { a: 1 },
    'to\u212Aen': 'kelvin-sign-drops-as-token',
    'op-0': 'keep-digit-hyphen',
    'chengdu:tea': 3,
    'sessionNote': 'keep-longer-safe-key',
    '茶颜': 'keep-unicode',
  };
  const normalized = normalizePortableProfile(raw);
  assert.deepEqual(normalized.cityState.changsha, {
    'op-0': 'keep-digit-hyphen',
    'chengdu:tea': 3,
    'sessionNote': 'keep-longer-safe-key',
    '茶颜': 'keep-unicode',
  });
  assert.deepEqual(normalized.avatarV2.bodyMorph, raw.avatarV2.bodyMorph);
  assert.deepEqual(normalized.avatarV2.customColors, raw.avatarV2.customColors);
  assert.deepEqual(normalized.avatarV2.pixelDecal, raw.avatarV2.pixelDecal);
});

// =========================================================================
// (c) sha256Bytes NIST & multi-block parity + portableImportFingerprints
// =========================================================================
test('sha256Bytes and createSha256 match NIST test vectors, block boundaries, subarrays, and 2.28 MB payload', async () => {
  const enc = new TextEncoder();
  const vectors = [
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    ['abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq', '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'],
    ['abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu', 'cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1'],
    ['a'.repeat(1_000_000), 'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0'],
  ];
  for (const [msg, expected] of vectors) {
    const bytes = enc.encode(msg);
    assert.equal(sha256Bytes(bytes), expected);
    assert.equal(await sha256(bytes, {}), expected);
    const stream = createSha256();
    stream.updateString(msg);
    assert.equal(stream.digest(), expected);
  }

  for (const size of [0, 1, 54, 55, 56, 57, 63, 64, 65, 119, 120, 127, 128, 129, 16385, 65537, 2_280_000]) {
    const bytes = randomBytes(size);
    const expected = createHash('sha256').update(bytes).digest('hex');
    assert.equal(sha256Bytes(bytes), expected, `size=${size}`);
  }

  // Subarray with non-zero byteOffset must hash only the view slice
  const backing = randomBytes(256);
  const slice = backing.subarray(37, 193);
  const expectedSlice = createHash('sha256').update(slice).digest('hex');
  assert.equal(sha256Bytes(slice), expectedSlice);

  // Streaming chunked arbitrary boundaries + multi-byte UTF-8
  const unicodeMsg = '方块长沙🏮五一广场"quoted"\\slash\n\t'.repeat(500);
  const unicodeBytes = enc.encode(unicodeMsg);
  const expectedUnicode = createHash('sha256').update(unicodeBytes).digest('hex');
  for (const chunkSize of [1, 7, 63, 64, 65, 1024]) {
    const h = createSha256();
    for (let i = 0; i < unicodeBytes.length; i += chunkSize) {
      h.updateBytes(unicodeBytes, i, Math.min(unicodeBytes.length, i + chunkSize));
    }
    assert.equal(h.digest(), expectedUnicode, `chunkSize=${chunkSize}`);
  }
});

test('portableImportFingerprints, canonicalSha256, and isPortableImportRetry match reference across all paths and mutations', () => {
  const profile = buildProfile(8888, 60);
  profile.cityState.changsha.notes = '引号"反斜杠\\控制符\n\t表情🏮';
  profile.cityState.changsha.orderCheck = { z: 1, a: [true, false, null, 0, '茶颜'] };

  // 1. Same-ref fast path: storedEconomy === profile.economy
  const fpSame = portableImportFingerprints(profile, profile.economy);
  const rootPayload = {
    schemaVersion: profile.schemaVersion,
    profileId: profile.profileId,
    avatarV2: profile.avatarV2,
    catalogVersion: profile.catalogVersion,
    cityState: profile.cityState,
    economy: profile.economy,
  };
  assert.equal(fpSame.importFingerprint, referenceSha256Json(rootPayload));
  assert.equal(fpSame.importedEconomyFingerprint, referenceSha256Json(profile.economy));

  // 2. App-style shallow spread path: shared subtrees replayed from call-local cache
  const spreadEconomy = {
    ...profile.economy,
    vehicleRide: null,
    sharedRide: null,
    homeSpawnId: null,
  };
  const fpSpread = portableImportFingerprints(profile, spreadEconomy);
  assert.equal(fpSpread.importFingerprint, referenceSha256Json(rootPayload));
  assert.equal(fpSpread.importedEconomyFingerprint, referenceSha256Json(spreadEconomy));
  assert.notEqual(fpSpread.importedEconomyFingerprint, fpSame.importedEconomyFingerprint);

  // 3. Independent economy object path
  const clonedEconomy = structuredClone(spreadEconomy);
  const fpIndependent = portableImportFingerprints(profile, clonedEconomy);
  assert.deepEqual(fpIndependent, fpSpread);

  // 4. Retry guard detects live mutation (no stale digest cache!)
  const existing = { ...fpSpread, importId: 'imp-1' };
  assert.equal(isPortableImportRetry(existing, fpSpread, spreadEconomy), true);
  spreadEconomy.balance += 1;
  assert.equal(isPortableImportRetry(existing, fpSpread, spreadEconomy), false);

  // 5. Edge values in canonicalSha256: Date, undefined, lone surrogate, boxed primitives
  const edgeObj = {
    b: undefined,
    a: new Date(1700000000000),
    c: [undefined, NaN, Infinity, -0, () => {}, 'lone:\ud800'],
    d: new String('boxed'),
    e: new Number(42),
    f: new Boolean(true),
  };
  assert.equal(canonicalSha256(edgeObj), referenceSha256Json(edgeObj));

  // 6. Export/import round-trip checksum & >8 MiB multi-byte UTF-8 rejection
  const exported = exportPortableProfile(profile);
  const imported = importPortableProfile(exported, profile);
  assert.equal(imported.checksumMismatch, false);
  assert.equal(imported.requiresConfirmation, false);
  assert.deepEqual(imported.profile, profile);

  // 3,000,000 CJK chars = 9,000,000 UTF-8 bytes (> 8 MiB) even though .length < 8 MiB!
  assert.throws(() => importPortableProfile('长'.repeat(3_000_000), null), /8 MiB/);
});

// =========================================================================
// (d) home-furniture targeted validation & overlap parity
// =========================================================================
test('home-furniture place/move preserve exact overlap & conflictId detection while buy/interact/remove skip O(P^2) scans', async () => {
  const homeId = 'wuyi-studio';
  let ledger = createFurnitureLedger({
    balance: 500_000,
    housingOwnership: { 'wuyi-studio': true, 'taiping-loft': true },
  });
  for (let i = 0; i < 6; i++) {
    const bought = buyFurniture(ledger, { furnitureId: 'solid-wood-coffee-table', operationId: `buy-tbl-${i}` });
    assert.equal(bought.ok, true);
    ledger = bought.snapshot;
  }

  // Place two rotated tables cleanly separated, then verify rotated overlap detection
  const p1 = placeFurniture(ledger, {
    homeId, slotId: '1', furnitureId: 'solid-wood-coffee-table', instanceId: 'tbl-1',
    x: 0, z: -1.0, yaw: Math.PI / 4, operationId: 'place-1',
  });
  assert.equal(p1.ok, true);
  ledger = p1.snapshot;

  const p2Overlap = placeFurniture(ledger, {
    homeId, slotId: '1', furnitureId: 'solid-wood-coffee-table', instanceId: 'tbl-2',
    x: 0.35, z: -0.7, yaw: -Math.PI / 4, operationId: 'place-2-bad',
  });
  assert.equal(p2Overlap.ok, false);
  assert.equal(p2Overlap.code, 'overlap');
  assert.equal(p2Overlap.conflictId, 'tbl-1');

  const p2Ok = placeFurniture(ledger, {
    homeId, slotId: '1', furnitureId: 'solid-wood-coffee-table', instanceId: 'tbl-2',
    x: 0, z: 1.0, yaw: Math.PI / 4, operationId: 'place-2-ok',
  });
  assert.equal(p2Ok.ok, true);
  ledger = p2Ok.snapshot;

  // Move tbl-2 into tbl-1 must detect overlap with conflictId === 'tbl-1'
  const moveOverlap = moveFurniture(ledger, {
    homeId, instanceId: 'tbl-2', slotId: '1', x: 0.2, z: -0.9, yaw: 0, operationId: 'move-bad',
  });
  assert.equal(moveOverlap.ok, false);
  assert.equal(moveOverlap.code, 'overlap');
  assert.equal(moveOverlap.conflictId, 'tbl-1');

  // Move tbl-2 to slot 2 at same coordinates as tbl-1 succeeds (different slot)
  const moveOtherSlot = moveFurniture(ledger, {
    homeId, instanceId: 'tbl-2', slotId: '2', x: 0, z: -1.0, yaw: Math.PI / 4, operationId: 'move-ok',
  });
  assert.equal(moveOtherSlot.ok, true);
  ledger = moveOtherSlot.snapshot;
  assert.equal(validateFurnitureLedger(ledger), true);

  // Corrupted target record on interactWithFurniture / moveFurniture still returns invalid-ledger
  const corruptRecord = {
    ...ledger,
    furniturePlacements: {
      ...ledger.furniturePlacements,
      [homeId]: {
        ...ledger.furniturePlacements[homeId],
        'tbl-1': { ...ledger.furniturePlacements[homeId]['tbl-1'], interactions: { store: 'illegal-state' } },
      },
    },
  };
  assert.equal(interactWithFurniture(corruptRecord, {
    homeId, instanceId: 'tbl-1', type: 'store', operationId: 'int-corrupt',
  }).code, 'invalid-ledger');
  assert.equal(moveFurniture(corruptRecord, {
    homeId, instanceId: 'tbl-1', x: 0, z: 0, yaw: 0, operationId: 'move-corrupt',
  }).code, 'invalid-ledger');

  // Store-level test with large historical operations + 40 placed items preserves dedupe & rollback
  const base = createEconomyState();
  base.balance = 500_000;
  base.homes = {
    [homeId]: { owned: true, furniturePlacements: {} },
    'taiping-loft': { owned: true, furniturePlacements: {} },
  };
  const spec = FURNITURE_CATALOG['electric-kettle'];
  const slot = HOUSING_CATALOG[homeId].slots[0];
  let count = 0;
  for (let x = -slot.width / 2 + 0.25; x <= slot.width / 2 - 0.25 && count < 40; x += 0.3) {
    for (let z = -slot.length / 2 + 0.25; z <= slot.length / 2 - 0.25 && count < 40; z += 0.3) {
      base.homes[homeId].furniturePlacements[`k-${count}`] = {
        furnitureId: spec.id, slotId: slot.id, x: +x.toFixed(3), z: +z.toFixed(3), yaw: 0, interactions: { toggle: 'off' },
      };
      count++;
    }
  }
  base.inventory[spec.id] = count + 5;
  for (let i = 0; i < 250; i++) {
    base.operations[`hist-fop-${i}`] = 'furniture';
    base.receipts.operations[`hist-fop-${i}`] = { action: 'interact', homeId, instanceId: 'k-0', type: 'toggle', value: 'off' };
  }

  const fixture = indexedDBFixture({ legacy: base });
  const store = openEconomyStore(fixture);

  // Historical operation dedupe must still work even though toFurnitureLedger skips scanning history!
  const dupHist = await store.interactWithFurniture({
    homeId, instanceId: 'k-0', type: 'toggle', operationId: 'hist-fop-42',
  });
  assert.equal(dupHist.ok, false);
  assert.equal(dupHist.code, 'duplicate-operation');

  // New interact, buy, remove succeed and preserve all 250 historical receipt operations
  const toggled = await store.interactWithFurniture({
    homeId, instanceId: 'k-0', type: 'toggle', operationId: 'new-int-1',
  });
  assert.equal(toggled.ok, true);
  assert.equal(toggled.interaction.value, 'boiling');
  assert.equal(toggled.snapshot.receipts.operations['hist-fop-42'].action, 'interact');
  assert.equal(toggled.snapshot.receipts.operations['new-int-1'].value, 'boiling');

  const boughtStore = await store.buyFurniture({ furnitureId: 'floor-lamp', operationId: 'new-buy-1' });
  assert.equal(boughtStore.ok, true);
  assert.equal(boughtStore.snapshot.inventory['floor-lamp'], 1);
  assert.equal(boughtStore.snapshot.homes[homeId].furniturePlacements['k-0'].interactions.toggle, 'boiling');

  // Abort rollback still protects state
  fixture.beforeCommit(tx => tx.abort());
  const abortedRemove = await store.removeFurniture({
    homeId, instanceId: 'k-0', operationId: 'new-rem-1',
  });
  assert.equal(abortedRemove.ok, false);
  assert.equal(abortedRemove.code, 'transaction_aborted');
  assert.ok((await store.getHomePlacements(homeId)).placements['k-0']);

  // Retry remove after abort succeeds
  const removed = await store.removeFurniture({
    homeId, instanceId: 'k-0', operationId: 'new-rem-1',
  });
  assert.equal(removed.ok, true);
  assert.equal((await store.getHomePlacements(homeId)).placements['k-0'], undefined);
  assert.equal(Object.keys((await store.getHomePlacements(homeId)).placements).length, count - 1);

  // Verify placement validity helper parity on boundary coordinates
  assert.equal(validateFurniturePlacement({
    homeId, slotId: '1', furnitureId: 'floor-lamp', x: 0, z: 0, yaw: 0,
    placements: [{ instanceId: 'other', slotId: '1', furnitureId: 'floor-lamp', x: 0.39, z: 0, yaw: 0 }],
  }).code, 'overlap');
  assert.equal(validateFurniturePlacement({
    homeId, slotId: '1', furnitureId: 'floor-lamp', x: 0, z: 0, yaw: 0,
    placements: [{ instanceId: 'other', slotId: '1', furnitureId: 'floor-lamp', x: 0.41, z: 0, yaw: 0 }],
  }).ok, true);

  store.close();
});
