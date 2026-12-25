import test from 'node:test';
import assert from 'node:assert/strict';
import { FISH_SALE_PREFIX, getMarketSpecies, quoteCatch, quoteFishMarketV2, quoteFishSale } from '../src/fish-market.mjs';
import { FISHING_CATCH_POOL, FISHING_CATCH_POOL_V2 } from '../src/fishing-catalog.mjs';
import { beginFishingCast, createEconomyState, keepCatch, sellCatch } from '../src/economy-core.mjs';
import { exportPortableProfile, importPortableProfile } from '../src/profile-portable.mjs';
import { resolveUniversalVehicleEntitlement } from '../src/vehicle-contract.mjs';

test('every market species uses its per-jin rate and the five-coin floor', () => {
  assert.equal(FISH_SALE_PREFIX, 'fish-sale:');
  const expectedPayoutsAtWeightLimits = {
    'topmouth-culter': [19, 75],
    'mandarin-fish': [28, 104],
    'grass-carp': [16, 57],
    'crucian-carp': [5, 12],
    'common-carp': [9, 47],
    'silver-carp': [9, 33],
    'bighead-carp': [19, 69],
    'catfish': [23, 114],
    'crayfish': [5, 5],
  };
  const fish = FISHING_CATCH_POOL.filter(({ kind }) => kind === 'fish' || kind === 'crustacean');
  assert.deepEqual(fish.map(({ id }) => id).sort(), Object.keys(expectedPayoutsAtWeightLimits).sort());
  for (const { id, weightG: [light, heavy], lengthCm: [lengthCm] } of fish) {
    const quote = weight => quoteCatch({ speciesId: id, weightG: weight, lengthCm });
    assert.deepEqual([quote(light), quote(heavy)], expectedPayoutsAtWeightLimits[id], id);
    assert.equal(quote(light - 1), null, id);
    assert.equal(quote(heavy + 1), null, id);
  }
  assert.equal(quoteCatch({ speciesId: 'crucian-carp', weightG: 374, lengthCm: 24 }), 10);
  assert.equal(quoteCatch({ speciesId: 'crucian-carp', weightG: 375, lengthCm: 24 }), 11);
});

test('quotes reject unknown species and invalid measurements and ignore caller pricing fields', () => {
  const catchData = { speciesId: 'topmouth-culter', weightG: 590, lengthCm: 38 };
  const price = quoteCatch(catchData);
  assert.equal(price, 47);
  assert.equal(quoteCatch({ ...catchData, amount: 12345, rarity: 'rare', pricePerJin: 999 }), price);
  for (const speciesId of ['constructor', 'invented-species', 'orange-isle-slipper']) {
    assert.equal(getMarketSpecies(speciesId), null);
    assert.equal(quoteCatch({ ...catchData, speciesId }), null);
  }
  for (const value of [0, -1, NaN, Infinity, '10', Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(quoteCatch({ ...catchData, weightG: value }), null);
    assert.equal(quoteCatch({ ...catchData, lengthCm: value }), null);
  }
});

test('dual-track quotes keep v1 and v2 fish distinct and survive portable cross-mode profile transfer', () => {
  const legacyCrayfish = { catchId: 'legacy-crayfish', speciesId: 'crayfish', weightG: 52, lengthCm: 11 };
  const legacyCulter = { catchId: 'legacy-culter', speciesId: 'topmouth-culter', weightG: 590, lengthCm: 38 };
  const v2BlackCarp = { catchId: 'v2-black-carp', speciesId: 'black-carp', weightG: 3000, lengthCm: 65 };

  assert.equal(quoteCatch(legacyCrayfish), 5);
  assert.equal(quoteFishMarketV2(legacyCrayfish), null);
  assert.equal(quoteCatch(v2BlackCarp), null);
  assert.equal(quoteFishMarketV2(v2BlackCarp), 56);
  assert.ok(FISHING_CATCH_POOL_V2.some(item => item.id === 'black-carp'));

  let state = {
    ...createEconomyState(),
    balance: 200,
    inventory: { 'bamboo-rod': 1, 'plain-bait-pack': 15, scooter: 1 },
    fishingLoadout: { rodSku: 'bamboo-rod', baitSku: 'plain-bait-pack' },
  };
  state = beginFishingCast(state, { castId: legacyCrayfish.catchId, requirePaidGear: true }).snapshot;
  state = keepCatch(state, legacyCrayfish).snapshot;
  state = beginFishingCast(state, { castId: legacyCulter.catchId, requirePaidGear: true }).snapshot;
  state = keepCatch(state, legacyCulter).snapshot;
  state = beginFishingCast(state, { castId: v2BlackCarp.catchId, requirePaidGear: true, ruleVersion: 2 }).snapshot;
  state = keepCatch(state, v2BlackCarp).snapshot;

  const exported = exportPortableProfile({
    schemaVersion: 3, profileId: 'portable-fisher', catalogVersion: '1', updatedAt: 1000,
    avatarV2: {}, cityState: {}, economy: state,
  });
  const imported = importPortableProfile(exported, null);
  assert.equal(imported.requiresConfirmation, false);
  const loaded = imported.profile.economy;
  assert.equal(resolveUniversalVehicleEntitlement(loaded, 'scooter').mode, 'owned');
  assert.equal(loaded.inventory['bamboo-rod'], 1);
  assert.equal(loaded.inventory['plain-bait-pack'], 12);

  // Legacy v1 catches sell cleanly at standard stalls; v2 catches settle at wholesale rates.
  const soldCrayfish = sellCatch(loaded, { catchId: legacyCrayfish.catchId }, { shopId: 'taiping-stall' });
  assert.equal(soldCrayfish.ok, true);
  assert.equal(soldCrayfish.snapshot.balance, 205);
  const soldCulterV1 = sellCatch(soldCrayfish.snapshot, { catchId: legacyCulter.catchId }, { shopId: 'wuyi-shop' });
  assert.equal(soldCulterV1.ok, true);
  assert.equal(soldCulterV1.snapshot.balance, 205 + quoteCatch(legacyCulter, { shopId: 'wuyi-shop' }));
  const soldBlackCarp = sellCatch(soldCulterV1.snapshot, { catchId: v2BlackCarp.catchId }, { shopId: 'dufu-fishing' });
  assert.equal(soldBlackCarp.ok, true);
  assert.equal(soldBlackCarp.snapshot.balance, soldCulterV1.snapshot.balance + quoteFishMarketV2(v2BlackCarp));

  // Player-edited portable profile remains allowed once confirmed (no economy anti-cheat).
  const edited = JSON.parse(exported);
  edited.profile.economy.balance = 9999;
  const confirmed = importPortableProfile(JSON.stringify(edited), null, { confirmEdited: true });
  assert.equal(confirmed.checksumMismatch, true);
  assert.equal(confirmed.requiresConfirmation, false);
  assert.equal(confirmed.profile.economy.balance, 9999);
});

test('quoteFishSale and sellCatch handle legacy v1 crayfish at dufu-fishing without downgrading invalid v2 catches', () => {
  const legacyCrayfish = { catchId: 'legacy-crayfish-dufu', speciesId: 'crayfish', weightG: 52, lengthCm: 11 };
  const v2BlackCarp = { catchId: 'v2-black-carp-dufu', speciesId: 'black-carp', weightG: 3000, lengthCm: 65 };
  const dufuContext = { shopId: 'dufu-fishing', hour: 9, weather: 'clear' };

  // Legacy v1 crayfish falls back cleanly to v1 quoteCatch at dufu-fishing.
  const expectedLegacyQuote = quoteCatch(legacyCrayfish, dufuContext);
  assert.equal(expectedLegacyQuote, 5);
  assert.equal(quoteFishSale(legacyCrayfish, dufuContext), expectedLegacyQuote);

  // V2 fish strictly uses quoteFishMarketV2 with dynamic pricing context (dufu morning +8%: 55.5 * 1.08 = 59.94 -> 60).
  const expectedV2Quote = quoteFishMarketV2(v2BlackCarp, dufuContext);
  assert.equal(expectedV2Quote, 60);
  assert.equal(quoteFishSale({ ...v2BlackCarp, ruleVersion: 2 }, dufuContext), 60);
  assert.equal(quoteFishSale(v2BlackCarp, dufuContext, { ruleVersion: 2 }), 60);

  // Dynamic market context differentiates peak (morning + rain + taiping-stall, clamped +15%) vs trough (midday + clear + riverside-kiosk, -7%).
  const morningRainTaiping = { shopId: 'taiping-stall', hour: 8, weather: 'rain' };
  const middayClearRiverside = { shopId: 'riverside-kiosk', hour: 13, weather: 'clear' };
  assert.equal(quoteFishMarketV2(v2BlackCarp, morningRainTaiping), 64);
  assert.equal(quoteFishMarketV2(v2BlackCarp, middayClearRiverside), 52);
  assert.ok(quoteFishMarketV2(v2BlackCarp, morningRainTaiping) > quoteFishMarketV2(v2BlackCarp, middayClearRiverside));

  // V2 non-fish or invalid records must NEVER downgrade to v1 quoteCatch.
  assert.equal(quoteFishSale({ ...legacyCrayfish, ruleVersion: 2 }, dufuContext), null);
  assert.equal(quoteFishSale(legacyCrayfish, dufuContext, { ruleVersion: 2 }), null);
  assert.equal(quoteFishSale({ speciesId: 'unknown-fish', weightG: 500, lengthCm: 30 }, dufuContext), null);
  assert.equal(quoteFishSale({ speciesId: 'black-carp', weightG: -10, lengthCm: 50, ruleVersion: 2 }, dufuContext), null);

  let state = {
    ...createEconomyState(),
    balance: 100,
    inventory: { 'bamboo-rod': 1, 'plain-bait-pack': 10 },
    fishingLoadout: { rodSku: 'bamboo-rod', baitSku: 'plain-bait-pack' },
  };
  state = beginFishingCast(state, { castId: legacyCrayfish.catchId, requirePaidGear: true }).snapshot;
  state = keepCatch(state, legacyCrayfish).snapshot;
  state = beginFishingCast(state, { castId: v2BlackCarp.catchId, requirePaidGear: true, ruleVersion: 2 }).snapshot;
  state = keepCatch(state, v2BlackCarp).snapshot;

  // Sell legacy v1 crayfish at dufu-fishing with expectedUnitPrice.
  const soldLegacy = sellCatch(
    state,
    { catchId: legacyCrayfish.catchId, expectedUnitPrice: expectedLegacyQuote },
    dufuContext,
  );
  assert.equal(soldLegacy.ok, true);
  assert.equal(soldLegacy.snapshot.balance, 100 + expectedLegacyQuote);
  assert.equal(soldLegacy.effects[0].amount, expectedLegacyQuote);
  // Duplicate sale is rejected.
  assert.equal(sellCatch(soldLegacy.snapshot, { catchId: legacyCrayfish.catchId }, dufuContext).code, 'duplicate_settlement');

  // Sell v2 black-carp at dufu-fishing with expectedUnitPrice.
  const soldV2 = sellCatch(
    soldLegacy.snapshot,
    { catchId: v2BlackCarp.catchId, expectedUnitPrice: expectedV2Quote },
    dufuContext,
  );
  assert.equal(soldV2.ok, true);
  assert.equal(soldV2.snapshot.balance, 100 + expectedLegacyQuote + expectedV2Quote);
  assert.equal(soldV2.effects[0].amount, expectedV2Quote);

  // Tampered/corrupted v2 crayfish in basket must be rejected with INVALID_CATCH (no fallback to v1).
  const corruptedV2State = {
    ...soldV2.snapshot,
    fishBasket: {
      ...soldV2.snapshot.fishBasket,
      'corrupt-v2-crayfish': { catchId: 'corrupt-v2-crayfish', speciesId: 'crayfish', weightG: 52, lengthCm: 11, ruleVersion: 2 },
      'corrupt-v1-weight': { catchId: 'corrupt-v1-weight', speciesId: 'crayfish', weightG: 0, lengthCm: 11 },
    },
    fishReceipts: {
      ...soldV2.snapshot.fishReceipts,
      'corrupt-v2-crayfish': { castId: 'corrupt-v2-crayfish', catchId: 'corrupt-v2-crayfish', rodSku: 'bamboo-rod', baitSku: 'plain-bait-pack', status: 'kept', ruleVersion: 2 },
      'corrupt-v1-weight': { castId: 'corrupt-v1-weight', catchId: 'corrupt-v1-weight', rodSku: 'bamboo-rod', baitSku: 'plain-bait-pack', status: 'kept' },
    },
  };
  assert.equal(sellCatch(corruptedV2State, { catchId: 'corrupt-v2-crayfish' }, dufuContext).code, 'invalid_catch');
  assert.equal(sellCatch(corruptedV2State, { catchId: 'corrupt-v1-weight' }, dufuContext).code, 'invalid_catch');
});
