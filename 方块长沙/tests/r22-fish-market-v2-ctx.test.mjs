import test from 'node:test';
import assert from 'node:assert/strict';
import {
  explainFishMarketV2Quote,
  quoteFishMarketV2,
  quoteFishSale,
  resolveMarketPremium,
} from '../src/fish-market.mjs';
import { beginFishingCast, createEconomyState, keepCatch, sellCatch } from '../src/economy-core.mjs';

test('resolveMarketPremium applies time, stall, and weather factors with [-15, +15] clamping', () => {
  const empty = resolveMarketPremium();
  assert.equal(empty.appliedPremiumPercent, 0);
  assert.equal(empty.rawPremiumPercent, 0);
  assert.equal(empty.timeBand, undefined);
  assert.equal(empty.shopId, null);
  assert.equal(empty.weather, 'clear');
  assert.equal(empty.clamped, false);
  assert.deepEqual(empty.breakdown, []);
  assert.equal(Object.isFrozen(empty), true);
  assert.equal(Object.isFrozen(empty.breakdown), true);

  // Non-object / null context safely resolves to 0% without throwing.
  for (const invalidCtx of [null, undefined, {}, 'rain', 42, false]) {
    const res = resolveMarketPremium(invalidCtx);
    assert.equal(res.appliedPremiumPercent, 0);
    assert.equal(res.breakdown.length, 0);
  }

  // Morning (+8) + taiping-stall (+5) + rain (+4) = +17 -> clamped to +15.
  const peak = resolveMarketPremium({ shopId: 'taiping-stall', hour: 8, weather: 'rain' });
  assert.equal(peak.timeBand, 'morning');
  assert.equal(peak.timePremiumPercent, 8);
  assert.equal(peak.stallPremiumPercent, 5);
  assert.equal(peak.weatherPremiumPercent, 4);
  assert.equal(peak.rawPremiumPercent, 17);
  assert.equal(peak.appliedPremiumPercent, 15);
  assert.equal(peak.clamped, true);
  assert.equal(peak.breakdown.length, 3);
  assert.deepEqual(
    peak.breakdown.map(item => [item.key, item.percent]),
    [['time', 8], ['stall', 5], ['weather', 4]],
  );

  // Midday (-3) + riverside-kiosk (-4) + clear (0) = -7.
  const trough = resolveMarketPremium({ shopId: 'riverside-kiosk', hour: 13, weather: 'clear' });
  assert.equal(trough.timeBand, 'midday');
  assert.equal(trough.rawPremiumPercent, -7);
  assert.equal(trough.appliedPremiumPercent, -7);
  assert.equal(trough.clamped, false);
  assert.equal(trough.breakdown.length, 2);

  // Explicit timeBand overrides invalid hour; invalid hour without timeBand yields 0% time premium.
  const lateNight = resolveMarketPremium({ timeBand: 'late-night', hour: 99, weather: 'clear' });
  assert.equal(lateNight.timeBand, 'late-night');
  assert.equal(lateNight.appliedPremiumPercent, 5);

  const badHour = resolveMarketPremium({ hour: 25, weather: 'clear' });
  assert.equal(badHour.timeBand, undefined);
  assert.equal(badHour.appliedPremiumPercent, 0);
});

test('quoteFishMarketV2 and quoteFishSale keep no-context 1:1 compatibility and apply dynamic context premiums', () => {
  const v2BlackCarp = { catchId: 'r22-black-carp', speciesId: 'black-carp', weightG: 3000, lengthCm: 65 };
  const v2YellowCatfish = { catchId: 'r22-yellow-catfish', speciesId: 'yellow-catfish', weightG: 400, lengthCm: 24 };

  // Backward compatibility: no context or empty context => 0% premium.
  // black-carp 3000g: 3000 * (18.5/2) / 500 = 55.5 -> 56
  assert.equal(quoteFishMarketV2(v2BlackCarp), 56);
  assert.equal(quoteFishMarketV2(v2BlackCarp, null), 56);
  assert.equal(quoteFishMarketV2(v2BlackCarp, {}), 56);
  assert.equal(quoteFishSale({ ...v2BlackCarp, ruleVersion: 2 }, {}), 56);

  // dufu-fishing morning (hour: 9, +8%): 55.5 * 1.08 = 59.94 -> 60
  const dufuMorning = { shopId: 'dufu-fishing', hour: 9, weather: 'clear' };
  assert.equal(quoteFishMarketV2(v2BlackCarp, dufuMorning), 60);
  assert.equal(quoteFishSale({ ...v2BlackCarp, ruleVersion: 2 }, dufuMorning), 60);
  assert.equal(quoteFishSale(v2BlackCarp, dufuMorning, { ruleVersion: 2 }), 60);

  // Morning + rain + taiping-stall (+15% clamped): 55.5 * 1.15 = 63.825 -> 64
  const peakCtx = { shopId: 'taiping-stall', hour: 8, weather: 'rain' };
  assert.equal(quoteFishMarketV2(v2BlackCarp, peakCtx), 64);
  assert.equal(quoteFishSale(v2BlackCarp, peakCtx, { ruleVersion: 2 }), 64);

  // Midday + clear + riverside-kiosk (-7%): 55.5 * 0.93 = 51.615 -> 52
  const troughCtx = { shopId: 'riverside-kiosk', hour: 13, weather: 'clear' };
  assert.equal(quoteFishMarketV2(v2BlackCarp, troughCtx), 52);
  assert.equal(quoteFishSale(v2BlackCarp, troughCtx, { ruleVersion: 2 }), 52);

  // yellow-catfish 400g: 400 * (27.5/2) / 500 = 11.0
  assert.equal(quoteFishMarketV2(v2YellowCatfish), 11);
  assert.equal(quoteFishMarketV2(v2YellowCatfish, peakCtx), 13);   // 11 * 1.15 = 12.65 -> 13
  assert.equal(quoteFishMarketV2(v2YellowCatfish, troughCtx), 10); // 11 * 0.93 = 10.23 -> 10
});

test('explainFishMarketV2Quote exposes breakdown, premium metadata, and 1:1 wholesale scale', () => {
  const v2BlackCarp = { speciesId: 'black-carp', weightG: 3000 };

  const baseExplain = explainFishMarketV2Quote(v2BlackCarp);
  assert.ok(baseExplain);
  assert.equal(baseExplain.finalPrice, 56);
  assert.equal(baseExplain.appliedPremiumPercent, 0);
  assert.equal(baseExplain.timeBand, undefined);
  assert.equal(baseExplain.shopId, null);
  assert.equal(baseExplain.weather, 'clear');
  assert.deepEqual(baseExplain.breakdown, []);
  assert.equal(baseExplain.pricingScale, '1:1-cny-changsha-wholesale');
  assert.equal(baseExplain.minimumFloorApplied, false);

  const peakCtx = { shopId: 'taiping-stall', hour: 8, weather: 'rain' };
  const peakExplain = explainFishMarketV2Quote(v2BlackCarp, peakCtx);
  assert.ok(peakExplain);
  assert.equal(peakExplain.finalPrice, 64);
  assert.equal(peakExplain.appliedPremiumPercent, 15);
  assert.equal(peakExplain.timeBand, 'morning');
  assert.equal(peakExplain.shopId, 'taiping-stall');
  assert.equal(peakExplain.weather, 'rain');
  assert.equal(peakExplain.factors.rawPremiumPercent, 17);
  assert.equal(peakExplain.factors.clamped, true);
  assert.equal(peakExplain.breakdown.length, 3);
  assert.equal(peakExplain.pricingScale, '1:1-cny-changsha-wholesale');

  // Minimum floor (1 coin) still applies on tiny weight under negative premium.
  const tinyExplain = explainFishMarketV2Quote(
    { speciesId: 'silver-carp', weightG: 1 },
    { shopId: 'riverside-kiosk', hour: 13, weather: 'clear' },
  );
  assert.ok(tinyExplain);
  assert.equal(tinyExplain.minimumFloorApplied, true);
  assert.equal(tinyExplain.finalPrice, 1);

  // Invalid / non-fish / overflow inputs return null without fallback.
  assert.equal(explainFishMarketV2Quote({ speciesId: 'crayfish', weightG: 52 }, peakCtx), null);
  assert.equal(explainFishMarketV2Quote({ speciesId: 'black-carp', weightG: 0 }, peakCtx), null);
  assert.equal(explainFishMarketV2Quote({ speciesId: 'black-carp', weightG: 1e20 }, peakCtx), null);
  assert.equal(quoteFishMarketV2({ speciesId: 'black-carp', kind: 'trash', weightG: 3000 }, peakCtx), null);
});

test('sellCatch settles V2 catches with dynamic context premiums and rejects stale expectedUnitPrice', () => {
  const peakFish = { catchId: 'r22-sell-peak', speciesId: 'black-carp', weightG: 3000, lengthCm: 65 };
  const troughFish = { catchId: 'r22-sell-trough', speciesId: 'black-carp', weightG: 3000, lengthCm: 65 };
  const peakCtx = { shopId: 'taiping-stall', hour: 8, weather: 'rain' };
  const troughCtx = { shopId: 'riverside-kiosk', hour: 13, weather: 'clear' };

  let state = {
    ...createEconomyState(),
    balance: 100,
    inventory: { 'bamboo-rod': 1, 'plain-bait-pack': 10 },
    fishingLoadout: { rodSku: 'bamboo-rod', baitSku: 'plain-bait-pack' },
  };
  state = beginFishingCast(state, { castId: peakFish.catchId, requirePaidGear: true, ruleVersion: 2 }).snapshot;
  state = keepCatch(state, peakFish).snapshot;
  state = beginFishingCast(state, { castId: troughFish.catchId, requirePaidGear: true, ruleVersion: 2 }).snapshot;
  state = keepCatch(state, troughFish).snapshot;

  // Stale base quote (56) is rejected when selling in peak morning+rain+taiping context (64).
  const stale = sellCatch(state, { catchId: peakFish.catchId, expectedUnitPrice: 56 }, peakCtx);
  assert.equal(stale.ok, false);
  assert.equal(stale.snapshot.balance, 100);

  // Exact peak quote (64) settles cleanly.
  const soldPeak = sellCatch(state, { catchId: peakFish.catchId, expectedUnitPrice: 64 }, peakCtx);
  assert.equal(soldPeak.ok, true);
  assert.equal(soldPeak.snapshot.balance, 164);
  assert.equal(soldPeak.effects[0].amount, 64);

  // Duplicate settlement is rejected.
  assert.equal(sellCatch(soldPeak.snapshot, { catchId: peakFish.catchId }, peakCtx).code, 'duplicate_settlement');

  // Exact trough quote (52) settles cleanly.
  const soldTrough = sellCatch(soldPeak.snapshot, { catchId: troughFish.catchId, expectedUnitPrice: 52 }, troughCtx);
  assert.equal(soldTrough.ok, true);
  assert.equal(soldTrough.snapshot.balance, 216);
  assert.equal(soldTrough.effects[0].amount, 52);
});
