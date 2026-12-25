import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { createEconomyState, purchase, use } from '../src/economy-core.mjs';
import { openEconomyStore, commitFoodOrder, commitNightMarketPickup } from '../src/economy-store.mjs';
import { createStreetToys, LOCAL_STREET_TOY_PROPS } from '../src/street-toys.mjs';
import { createEasterEggFeed } from '../src/changsha-easter-eggs.mjs';
import { createDialoguePicker } from '../src/npc-dialogue.mjs';
import { NIGHT_MARKET_STALL, quoteNightMarketOrder } from '../src/night-market.mjs';

function makePlayerRoot() {
  const root = new THREE.Group();
  for (const slot of ['head', 'wrist', 'hand']) {
    const mount = new THREE.Group();
    mount.name = `street-toy-${slot}`;
    root.add(mount);
  }
  return root;
}

function createMemoryIndexedDB() {
  const stores = new Map();
  return {
    open(name) {
      const req = { result: null, error: null, onupgradeneeded: null, onsuccess: null, onerror: null };
      queueMicrotask(() => {
        let storeMap = stores.get(name);
        const needUpgrade = !storeMap;
        if (needUpgrade) {
          storeMap = new Map();
          stores.set(name, storeMap);
        }
        const db = {
          objectStoreNames: { contains: (n) => storeMap.has(n) },
          createObjectStore(n) {
            if (!storeMap.has(n)) storeMap.set(n, new Map());
            return {};
          },
          transaction(storeName) {
            const tx = { oncomplete: null, onabort: null, abort() { queueMicrotask(() => tx.onabort?.()); } };
            const bucket = storeMap.get(storeName) ?? new Map();
            storeMap.set(storeName, bucket);
            let pending = 0;
            const maybeComplete = () => {
              if (pending === 0) queueMicrotask(() => tx.oncomplete?.());
            };
            tx.objectStore = () => ({
              get(key) {
                pending += 1;
                const getReq = { result: undefined, onsuccess: null };
                queueMicrotask(() => {
                  getReq.result = bucket.has(key) ? structuredClone(bucket.get(key)) : undefined;
                  getReq.onsuccess?.();
                  pending -= 1;
                  maybeComplete();
                });
                return getReq;
              },
              put(val, key) {
                bucket.set(key, structuredClone(val));
              },
            });
            return tx;
          },
          close() {},
        };
        req.result = db;
        if (needUpgrade) req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };
}

test('WP-07: all 4 street toys pass real purchase + use -> streetToys.applyEffects with zero TypeError and zero PointLight', () => {
  const scene = new THREE.Group();
  const playerRoot = makePlayerRoot();
  const events = [];
  const toys = createStreetToys({
    parent: scene,
    playerRoot,
    onEvent: (ev) => events.push(ev),
    random: () => 0.5,
  });
  toys.setView({ x: 0, y: 0, z: 0, yaw: 0 });

  const skus = ['folding-stool', 'glow-wand', 'mini-fan', 'badminton-racket'];
  let state = { ...createEconomyState(), balance: 500 };

  for (const sku of skus) {
    const prop = LOCAL_STREET_TOY_PROPS[sku];
    const buyRes = purchase(state, { sku, operationId: `wp07-buy-${sku}` });
    assert.equal(buyRes.ok, true, `${sku} purchase failed`);
    state = buyRes.snapshot;

    const useRes = use(state, { sku, operationId: `wp07-use-${sku}` });
    assert.equal(useRes.ok, true, `${sku} use failed`);
    state = useRes.snapshot;

    assert.doesNotThrow(() => {
      const applied = toys.applyEffects(useRes);
      assert.equal(applied, true, `${sku} applyEffects must return true`);
    });

    assert.equal(playerRoot.userData.streetToyHand, true, `${sku} must mount hand prop`);
    assert.equal(playerRoot.userData.streetToyPose?.kind, prop.gesture, `${sku} gesture mismatch`);
    if (sku === 'mini-fan') {
      assert.equal(toys.getState().status, 'cool', 'mini-fan must apply cool status');
    }
  }

  // Boundary/fault: unknown effect type must be safely ignored without falling back to 'drink'
  assert.doesNotThrow(() => {
    const ignored = toys.applyEffects({
      ok: true,
      effects: [{ type: 'unknown-future-effect', sku: 'folding-stool', target: 'self' }],
    });
    assert.equal(ignored, false, 'unknown effect must be ignored cleanly');
  });

  // Zero PointLight added
  assert.equal(scene.getObjectsByProperty('isPointLight', true).length, 0);
  assert.equal(playerRoot.getObjectsByProperty('isPointLight', true).length, 0);

  toys.dispose();
});

test('WP-07: app.mjs gates rawVenue on explorationVisible(), aligns easter egg activity/recentAction, and passes NPC context', async () => {
  const source = await readFile(new URL('../src/app.mjs', import.meta.url), 'utf8');

  // 1. v0.7.1 MINOR-1 closure: rawVenue gated by session.started && explorationVisible()
  assert.match(
    source,
    /const rawVenue=session\.started&&explorationVisible\(\)\?world\.getVenueInteraction\?\.\(\):null;/,
    'rawVenue must be gated by session.started && explorationVisible()',
  );

  // 2. Easter egg activity key mapping walk->walking, ride->riding + recentAction + line fallback
  assert.match(source, /EASTER_EGG_ACTIVITY_MAP=Object\.freeze\(\{walk:'walking',ride:'riding'\}\)/);
  assert.match(source, /activity:mappedActivity/);
  assert.match(source, /recentAction:currentEasterEggAction\(now\)/);
  assert.match(source, /eggResult\?\.egg\?\.line\?\?eggResult\?\.egg\?\.text/);

  // 3. NPC dialogue pickOptions passes hour, district, and held
  assert.match(
    source,
    /const pickOptions=\{\s*zoneId,role:persona,time:currentTime,weather:state\.weather,npcSeed:result\.npcSeed,\s*hour:Number\.isFinite\(npcClockHour\)\?npcClockHour:null,\s*district:npcDistrict,\s*held:npcHeld\?/,
    'NPC dialogue pickOptions must forward hour, district, and held state',
  );

  // 4. Night market rush reward atomic settlement via scooterSession.commit(store => store.settleNightMarketRushReward(...))
  assert.match(
    source,
    /scooterSession\.commit\(store=>store\.settleNightMarketRushReward\(\{operationId:rushOpId\}\)\)/,
    'app.mjs must settle night market rush reward atomically through scooterSession.commit',
  );
  assert.match(source, /creditedYuan/);
  assert.match(source, /creditedCents/);
  assert.match(source, /pendingCents/);
});

test('WP-07: runtime easter egg feed scores walking/riding + recentAction higher than unmapped walk/ride', () => {
  const unmappedFeed = createEasterEggFeed({ seed: 7, cooldownSeconds: 0 });
  const mappedFeed = createEasterEggFeed({ seed: 7, cooldownSeconds: 0 });

  const unmapped = unmappedFeed.evaluateTrigger({
    nowSeconds: 100,
    district: 'wuyi',
    hour: 10,
    weather: 'clear',
    activity: 'walk',
  });
  const mapped = mappedFeed.evaluateTrigger({
    nowSeconds: 100,
    district: 'wuyi',
    hour: 10,
    weather: 'clear',
    activity: 'walking',
    recentAction: 'order-noodles',
  });

  assert.equal(mapped.triggered, true);
  assert.ok(mapped.egg.line && mapped.egg.line.length > 0, 'egg must expose non-empty line');
  assert.ok(mapped.score >= unmapped.score + 60, `mapped walking+recentAction (${mapped.score}) must beat unmapped walk (${unmapped.score}) by +25/+45`);
});

test('WP-07: runtime NPC dialogue picker consumes hour and district context without throwing on held metadata', () => {
  const picker = createDialoguePicker(null, null, { useLocalFallback: true });
  const res = picker.pick({
    zoneId: 'wuyi',
    role: 'citizen',
    time: 'night',
    weather: 'clear',
    npcSeed: 42,
    hour: 21,
    district: '芙蓉区',
    held: { kind: 'food', sku: 'hot-milk-tea', name: '鲜奶茶' },
  });
  assert.ok(res && typeof res.greeting === 'string' && res.greeting.length > 0);
});

test('WP-07: runtime night market rush reward settles atomically into change pool and credits whole yuan idempotently', async () => {
  const store = openEconomyStore({ indexedDB: createMemoryIndexedDB() });
  try {
    // Seed enough balance via legitimate settlements (20 + 20 = 40 coins)
    for (const settlementId of ['wp07-seed-1', 'wp07-seed-2']) {
      const seedRes = await store.settle({
        activityId: 'street-stall-order',
        settlementId,
        outcome: 'good',
      });
      assert.equal(seedRes.ok, true);
    }

    const near = () => ({ x: NIGHT_MARKET_STALL.x, z: NIGHT_MARKET_STALL.z });

    const place1 = await commitFoodOrder(store, {
      operationId: 'wp07-rush-1',
      kind: 'night-market',
      order: { hour: 20, itemId: 'stinky-tofu', portionId: 'small', spiceId: 'mild' },
      playerPosition: near,
    });
    assert.equal(place1.ok, true);

    const pick1 = await commitNightMarketPickup(store, {
      operationId: 'wp07-rush-1',
      action: 'pickup',
      playerPosition: near,
    });
    assert.equal(pick1.ok, true);

    const eat1 = await commitNightMarketPickup(store, {
      operationId: 'wp07-rush-1',
      action: 'eat',
      playerPosition: near,
    });
    assert.equal(eat1.ok, true);
    assert.equal(eat1.ticket.status, 'eaten');

    const settle1 = await store.settleNightMarketRushReward({ operationId: 'wp07-rush-1' });
    assert.equal(settle1.ok, true);
    assert.equal(settle1.replayed, false);
    assert.equal(settle1.creditedYuan, 0);
    assert.ok(settle1.creditedCents > 0);
    assert.equal(settle1.pendingCents, settle1.creditedCents);
    assert.equal(Number.isSafeInteger(settle1.snapshot.balance), true);
    assert.equal(Number.isSafeInteger(settle1.pendingCents), true);

    // Replay must be idempotent with zero double-credit
    const replay1 = await store.settleNightMarketRushReward({ operationId: 'wp07-rush-1' });
    assert.equal(replay1.ok, true);
    assert.equal(replay1.replayed, true);
    assert.equal(replay1.creditedYuan, 0);
    assert.equal(replay1.creditedCents, 0);
  } finally {
    store.close();
  }
});
