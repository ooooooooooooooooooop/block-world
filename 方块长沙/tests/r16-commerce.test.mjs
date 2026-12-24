import assert from 'node:assert/strict';
import test from 'node:test';
import { quoteNightMarketOrder, NIGHT_MARKET_STALL } from '../src/night-market.mjs';
import { findNearestSharedDock } from '../src/shared-dock-locator.mjs';
import { SHARED_MOBILITY_RATES } from '../src/economy-catalog.mjs';
import { describeSharedRateRule } from '../src/mobility-sheet-ui.mjs';

test('r16-commerce: night-market prices 3pc original at 6 yuan and osmanthus at 8 yuan, rejects remote', () => {
  const original = quoteNightMarketOrder({
    itemId: 'sugar-oil-baba',
    portionId: 'three',
    flavorId: 'brown-sugar',
    playerPos: NIGHT_MARKET_STALL,
  });
  assert.equal(original.ok, true);
  assert.equal(original.amount, 6);

  const osmanthus = quoteNightMarketOrder({
    itemId: 'sugar-oil-baba',
    portionId: 'three',
    flavorId: 'osmanthus',
    playerPos: NIGHT_MARKET_STALL,
  });
  assert.equal(osmanthus.ok, true);
  assert.equal(osmanthus.amount, 8);

  const remote = quoteNightMarketOrder({
    itemId: 'sugar-oil-baba',
    portionId: 'three',
    flavorId: 'brown-sugar',
    playerPos: { x: NIGHT_MARKET_STALL.x + 20, y: NIGHT_MARKET_STALL.y, z: NIGHT_MARKET_STALL.z },
  });
  assert.equal(remote.ok, false);
  assert.equal(remote.code, 'OUT_OF_SHOP_RANGE');
});

test('r16-commerce: findNearestSharedDock isolates shared-bike and shared-ebike strictly', () => {
  const docks = [
    { id: 'ebike-near', kind: 'scooter-dock', x: 10, z: 0, name: '电单车点' },
    { id: 'bike-far', kind: 'bike-dock', x: 50, z: 0, name: '单车点' },
  ];
  const ebike = findNearestSharedDock({
    from: { x: 0, z: 0 },
    activeDocks: docks,
    vehicleKind: 'shared-ebike',
  });
  assert.equal(ebike?.id, 'ebike-near');
  assert.equal(ebike?.vehicleKind, 'shared-ebike');
  assert.match(ebike?.rateText ?? '', /3.*15/);

  const bike = findNearestSharedDock({
    from: { x: 0, z: 0 },
    activeDocks: docks,
    vehicleKind: 'shared-bike',
  });
  assert.equal(bike?.id, 'bike-far');
  assert.equal(bike?.vehicleKind, 'shared-bike');
  assert.match(bike?.rateText ?? '', /2.*30/);

  const missingBike = findNearestSharedDock({
    from: { x: 0, z: 0 },
    activeDocks: [docks[0]],
    vehicleKind: 'shared-bike',
  });
  assert.equal(missingBike, null);
});

test('r16-commerce: shared mobility rate rules match 1:1 Changsha pricing', () => {
  assert.equal(SHARED_MOBILITY_RATES['shared-bike'].intervalFee, 2);
  assert.equal(SHARED_MOBILITY_RATES['shared-ebike'].intervalFee, 3);
  assert.match(describeSharedRateRule('shared-bike'), /2/);
  assert.match(describeSharedRateRule('shared-ebike'), /3/);
});
