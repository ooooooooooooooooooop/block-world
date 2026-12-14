import test from 'node:test';
import assert from 'node:assert/strict';
import { ACTIVITIES, CURRENCY, PRODUCTS } from '../src/economy-catalog.mjs';
import { createEconomyState, equip, purchase, use } from '../src/economy-core.mjs';

test('the eight launch products have fixed coin prices and executable effects', () => {
  assert.deepEqual(CURRENCY, { id: 'changsha-coin', name: '长沙币' });
  const prices = {
    'confetti-cannon': 20, 'funny-mask': 80, 'hot-milk-tea': 8, 'iced-drink': 8,
    'bubble-wand': 25, 'novelty-horn': 30, 'glow-bracelet': 35, 'bouncing-duck-hat': 45,
  };
  assert.deepEqual(Object.fromEntries(Object.entries(PRODUCTS).map(([sku, item]) => [sku, item.price])), prices);
  const effects = Object.entries(PRODUCTS).map(([sku, item]) => {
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
