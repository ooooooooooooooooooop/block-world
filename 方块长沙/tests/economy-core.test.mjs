import test from 'node:test';
import assert from 'node:assert/strict';
import { createEconomyState, equip, gift, purchase, settle, use } from '../src/economy-core.mjs';

const order = { activityId: 'street-stall-order', settlementId: 'run-1', outcome: 'good' };
const buy = { operationId: 'buy-1', sku: 'confetti-cannon', quantity: 1 };
const funded = balance => ({ ...createEconomyState(), balance });

test('settles only catalog outcomes and dedupes by activity and run', () => {
  const initial = Object.freeze(createEconomyState());
  const completed = settle(initial, { ...order, amount: Number.MAX_SAFE_INTEGER });
  assert.equal(completed.ok, true);
  assert.equal(completed.snapshot.balance, 20);
  assert.equal(completed.effects[0].amount, 20);
  assert.equal(initial.balance, 0);
  assert.deepEqual(initial.settlements, {});

  const duplicate = settle(completed.snapshot, { ...order, outcome: 'excellent' });
  assert.deepEqual(duplicate, {
    ok: false, code: 'duplicate_settlement', snapshot: completed.snapshot, effects: [],
  });
  const challenge = settle(completed.snapshot, { ...order, activityId: 'street-skill-challenge' });
  assert.equal(challenge.snapshot.balance, 47);
  assert.equal(settle(initial, { ...order, activityId: 'photo' }).code, 'unknown_activity');
  assert.equal(settle(initial, { ...order, activityId: 'constructor' }).code, 'unknown_activity');
  assert.equal(settle(initial, { ...order, outcome: 25 }).code, 'invalid_outcome');
  assert.equal(settle(initial, { ...order, settlementId: '' }).code, 'invalid_id');
});

test('rejects unsafe amounts, negative wallet states and overdrafts', () => {
  for (const balance of [-1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(settle(funded(balance), order).code, 'invalid_state');
    assert.equal(purchase(funded(balance), buy).code, 'invalid_state');
  }
  for (const quantity of [0, -1, 0.5, NaN, Infinity, '1', Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(purchase(funded(20), { ...buy, quantity }).code, 'invalid_quantity');
  }
  const max = Number.MAX_SAFE_INTEGER;
  assert.equal(settle(funded(max - 20), order).snapshot.balance, max);
  assert.equal(settle(funded(max - 19), order).code, 'amount_overflow');
  assert.equal(purchase(funded(max), { ...buy, quantity: max }).code, 'amount_overflow');
  assert.equal(purchase({ ...funded(20), inventory: { [buy.sku]: max } }, buy).code, 'amount_overflow');
  assert.equal(purchase(funded(19), buy).code, 'insufficient_funds');
  assert.equal(purchase(funded(20), buy).snapshot.balance, 0);
});

test('purchase and use record operation IDs and consume only once', () => {
  const initial = funded(40);
  const purchased = purchase(initial, buy);
  assert.equal(purchased.snapshot.balance, 20);
  assert.deepEqual(purchased.snapshot.orders[buy.operationId], { ...buy, amount: 20 });
  assert.equal(purchase(purchased.snapshot, buy).code, 'duplicate_operation');
  assert.equal(use(purchased.snapshot, buy).code, 'duplicate_operation');

  const action = { operationId: 'fire-1', sku: buy.sku };
  const used = use(purchased.snapshot, action);
  assert.deepEqual(used.effects, [
    { type: 'burst-confetti', particleCount: 48, sku: buy.sku, target: 'self' },
  ]);
  assert.deepEqual(used.snapshot.inventory, {});
  assert.equal(purchased.snapshot.inventory[buy.sku], 1);
  assert.equal(use(used.snapshot, action).code, 'duplicate_operation');
  assert.equal(use(used.snapshot, { ...action, operationId: 'fire-2' }).code, 'insufficient_stock');
});

test('permanent assets are unique and equipment replaces only its own slot', () => {
  const mask = { operationId: 'buy-mask', sku: 'funny-mask' };
  assert.equal(purchase(funded(160), { ...mask, quantity: 2 }).code, 'invalid_quantity');
  const bought = purchase(funded(160), mask).snapshot;
  assert.equal(purchase(bought, { ...mask, operationId: 'buy-other-mask' }).code, 'already_owned');
  assert.equal(use(bought, { ...mask, operationId: 'use-mask' }).code, 'not_usable');
  const dressed = equip(bought, { ...mask, operationId: 'equip-mask' });
  assert.equal(dressed.snapshot.equipment.head, mask.sku);
  assert.equal(dressed.snapshot.inventory[mask.sku], 1);
  assert.equal(dressed.effects[0].accessory, mask.sku);
  assert.equal(equip(dressed.snapshot, { ...mask, operationId: 'equip-mask' }).code, 'duplicate_operation');
  assert.equal(equip(dressed.snapshot, { ...mask, operationId: 'equip-again' }).code, 'already_equipped');
  const hat = { operationId: 'buy-hat', sku: 'bouncing-duck-hat' };
  const swapped = equip(purchase(dressed.snapshot, hat).snapshot, { ...hat, operationId: 'equip-hat' });
  assert.equal(swapped.snapshot.equipment.head, hat.sku);
  assert.equal(swapped.snapshot.inventory[mask.sku], 1);
});

test('reusable toys keep their stock and gifted drinks emit a recipient status', () => {
  const tea = { operationId: 'buy-tea', sku: 'hot-milk-tea', quantity: 2 };
  const owningTea = purchase(funded(50), tea).snapshot;
  assert.equal(gift(owningTea, { ...tea, operationId: 'gift-tea' }).code, 'invalid_target');
  const gifted = gift(owningTea, { ...tea, operationId: 'gift-tea', target: 'friend-1' });
  assert.equal(gifted.snapshot.inventory[tea.sku], 1);
  assert.equal(gifted.snapshot.balance, 34);
  assert.deepEqual(gifted.effects, [{
    type: 'apply-drink-status', status: 'warm', durationMs: 30_000, sku: tea.sku, target: 'friend-1',
  }]);
  const horn = { operationId: 'buy-horn', sku: 'novelty-horn' };
  const owningHorn = purchase(gifted.snapshot, horn).snapshot;
  assert.equal(use(owningHorn, { ...horn, operationId: 'gift-horn', target: 'friend-1' }).code, 'not_giftable');
  const honked = use(owningHorn, { ...horn, operationId: 'honk' });
  assert.equal(honked.snapshot.inventory[horn.sku], 1);
  assert.equal(honked.effects[0].type, 'play-street-sound');
});
