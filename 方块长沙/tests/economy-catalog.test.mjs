import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIVITIES, CURRENCY, DEFAULT_FISHING_LOADOUT, FISHING_BAITS, FISHING_RODS, PRODUCTS,
} from '../src/economy-catalog.mjs';
import { createEconomyState, equip, purchase, use } from '../src/economy-core.mjs';

test('the eight launch products have fixed coin prices and executable effects', () => {
  assert.deepEqual(CURRENCY, { id: 'changsha-coin', name: '长沙币' });
  const prices = {
    'confetti-cannon': 15, 'funny-mask': 48, 'hot-milk-tea': 16, 'iced-drink': 15,
    'bubble-wand': 18, 'novelty-horn': 25, 'glow-bracelet': 12, 'bouncing-duck-hat': 35,
  };
  const toys = Object.entries(PRODUCTS).filter(([, item]) => !item.kind.startsWith('fishing-'));
  assert.deepEqual(Object.fromEntries(toys.map(([sku, item]) => [sku, item.price])), prices);
  const effects = toys.map(([sku, item]) => {
    assert.equal(Object.isFrozen(item), true);
    assert.equal(Object.isFrozen(item.effect), true);
    const sold = purchase({ ...createEconomyState(), balance: item.price }, { sku, operationId: 'buy' });
    assert.equal(sold.ok, true, sku);
    const activate = item.kind === 'wearable' ? equip : use;
    const activated = activate(sold.snapshot, { sku, operationId: 'activate' });
    assert.equal(activated.ok, true, sku);
    const [effect] = activated.effects;
    assert.equal(effect.sku, sku);
    assert.equal(effect.type, item.effect.type);
    return effect.type;
  });
  assert.deepEqual(new Set(effects), new Set([
    'burst-confetti', 'set-avatar-accessory', 'apply-drink-status', 'blow-bubbles', 'play-street-sound',
  ]));
  assert.deepEqual(Object.entries(PRODUCTS).filter(([, item]) => item.giftable).map(([sku]) => sku),
    ['hot-milk-tea', 'iced-drink']);
});

test('fishing gear offers permanent free defaults, differentiated rods and paid bait packs', () => {
  const { rodSku, baitSku } = DEFAULT_FISHING_LOADOUT;
  assert.equal(FISHING_RODS[rodSku].price, 0);
  assert.equal(FISHING_BAITS[baitSku].price, 0);
  assert.equal(Object.keys(FISHING_RODS).length, 3);
  assert.equal(FISHING_RODS['elastic-rod'].price, 98);
  assert.equal(FISHING_RODS['carbon-rod'].price, 198);
  const basic = FISHING_RODS[rodSku].effect;
  const elastic = FISHING_RODS['elastic-rod'].effect;
  const carbon = FISHING_RODS['carbon-rod'].effect;
  assert.ok(elastic.surgeMultiplier < basic.surgeMultiplier);
  assert.ok(elastic.reelSpeedMultiplier < basic.reelSpeedMultiplier);
  assert.ok(carbon.reelSpeedMultiplier > basic.reelSpeedMultiplier);
  assert.ok(carbon.lineControlMultiplier > basic.lineControlMultiplier);
  assert.ok(carbon.surgeMultiplier > basic.surgeMultiplier);
  assert.deepEqual(Object.fromEntries(Object.entries(FISHING_BAITS).map(([sku, item]) => [sku, item.price])), {
    'plain-bait': 0, 'quick-bait': 10, 'large-fish-bait': 15, 'surge-fish-bait': 12,
  });
  assert.ok(FISHING_BAITS['quick-bait'].effect.waitMultiplier < 1);
  assert.ok(FISHING_BAITS['large-fish-bait'].effect.largeFishOddsMultiplier > 1);
  assert.equal(FISHING_BAITS['surge-fish-bait'].effect.preferredFightPattern, 'surge');
  for (const [sku, item] of Object.entries({ ...FISHING_RODS, ...FISHING_BAITS })) {
    assert.equal(PRODUCTS[sku], item);
    assert.ok(Object.isFrozen(item.effect));
  }
});

test('each independent activity has a closed payout range of safe positive integers', () => {
  assert.equal(Object.isFrozen(ACTIVITIES), true);
  assert.deepEqual(Object.keys(ACTIVITIES), ['street-stall-order', 'street-skill-challenge']);
  const ranges = { 'street-stall-order': [15, 25], 'street-skill-challenge': [20, 35] };
  for (const [id, { rewards }] of Object.entries(ACTIVITIES)) {
    const [min, max] = ranges[id];
    assert.equal(Object.isFrozen(rewards), true);
    const amounts = Object.values(rewards);
    assert.ok(amounts.every(amount => Number.isSafeInteger(amount) && amount > 0));
    assert.equal(Math.min(...amounts), min);
    assert.equal(Math.max(...amounts), max);
  }
});
