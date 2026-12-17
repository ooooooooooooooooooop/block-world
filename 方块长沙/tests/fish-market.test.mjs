import test from 'node:test';
import assert from 'node:assert/strict';
import { FISH_SALE_PREFIX, getMarketSpecies, quoteCatch } from '../src/fish-market.mjs';
import { FISHING_CATCH_POOL } from '../src/fishing-catalog.mjs';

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
