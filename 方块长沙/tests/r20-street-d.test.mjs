import assert from 'node:assert/strict';
import test from 'node:test';
import streetLife from '../data/street-life.json' with { type: 'json' };
import { createEconomyState } from '../src/economy-core.mjs';
import { createFoodPlay } from '../src/food-play.mjs';
import { createEconomyCoreWallet, createFoodPurchaseHandoff } from '../src/food-purchase-handoff.mjs';
import {
  NIGHT_MARKET_STALL as pozi, advanceNightMarketPickup, buildNightMarketFoodSpec,
  getNightMarketStall, quoteNightMarketCombo, quoteNightMarketOrder, recordNightMarketPickup,
} from '../src/night-market.mjs';

const tofu = { itemId: 'stinky-tofu', spiceId: 'changsha-hot', extras: ['garlic-broth'] };
const baba = { itemId: 'sugar-oil-baba' };
const quote = (spot = pozi) => quoteNightMarketOrder({ ...tofu, spotId: spot.id, playerPos: spot });
const pickup = (state, spotId, operationId = 'A', playerPos = pozi) =>
  advanceNightMarketPickup(state, { action: 'pickup', operationId, playerPos, spotId });

test('模拟黄兴分摊与坡子街重叠，同一坐标仍须在出票摊领取，重放不复制', t => {
  const branch = { ...streetLife.spots.find(s => s.id === pozi.id), id: 'test-huangxing-tofu',
    label: '黄兴中心广场测试摊', serviceId: pozi.id, x: pozi.x + 1 };
  streetLife.spots.push(branch);
  t.after(() => streetLife.spots.splice(streetLife.spots.indexOf(branch), 1));
  assert.equal(getNightMarketStall(branch.id).x, branch.x);
  const order = quote(branch);
  assert.equal(order.stallId, branch.id);
  assert.ok(order.mealLabel.startsWith(branch.label));
  const first = recordNightMarketPickup({}, order, 'A');
  assert.equal(first.ticket.steam, 0);
  assert.equal(recordNightMarketPickup(first.snapshot, quote(), 'A').ok, false);
  const state = structuredClone(recordNightMarketPickup(first.snapshot, quote(), 'B').snapshot);
  for (const id of [pozi.id, undefined, 'unknown']) assert.equal(pickup(state, id).ok, false);
  assert.equal(pickup(state, branch.id, 'B').ok, false);
  assert.equal(buildNightMarketFoodSpec(first.ticket, { stallId: pozi.id }).ok, false);
  const result = pickup(state, branch.id);
  assert.equal(result.replayed, false);
  assert.equal(result.ticket.steam, 1);
  assert.equal(buildNightMarketFoodSpec(result.ticket).stallId, branch.id);
  const saved = structuredClone(result.snapshot);
  const duplicate = pickup(saved, branch.id);
  assert.equal(duplicate.replayed, true);
  assert.equal(duplicate.snapshot, saved);
  assert.equal(duplicate.effect, undefined);
  assert.equal(pickup(saved, pozi.id, 'B').code, 'HANDS_FULL');
  const eaten = advanceNightMarketPickup(saved, { operationId: 'A', action: 'eat' });
  assert.equal(eaten.ticket.steam, 0);
  assert.equal(pickup(eaten.snapshot, branch.id).replayed, true);
  assert.equal(pickup(eaten.snapshot, pozi.id, 'B').replayed, false);
});

test('旧档缺摊号仅落坡子街，未知摊、异业点、错坐标和矛盾标识拒绝', () => {
  const state = structuredClone(recordNightMarketPickup({}, quote(), 'A').snapshot);
  const order = state.nightMarketTickets['night-market:A'].order;
  delete order.stallId;
  assert.equal(buildNightMarketFoodSpec(order).stallId, pozi.id);
  assert.equal(pickup(state, undefined).ok, true);
  const other = getNightMarketStall('taiping-tofu');
  assert.equal(quote(other).ok, true);
  assert.equal(quoteNightMarketOrder({ ...tofu, stallId: other.id, playerPos: pozi }).code, 'OUT_OF_SHOP_RANGE');
  for (const id of ['unknown', 'taiping-noodles', null, '']) {
    order.stallId = id;
    assert.equal(buildNightMarketFoodSpec(order).ok, false);
    assert.equal(pickup(state, id).ok, false);
    assert.equal(quoteNightMarketOrder({ ...tofu, stallId: id, playerPos: pozi }).ok, false);
  }
  assert.equal(quoteNightMarketOrder({ ...tofu, stallId: pozi.id, spotId: other.id, playerPos: pozi }).ok, false);
});

test('分摊拼单逐项还原份量、辣度、蒜水与价格，拒绝混摊', () => {
  const other = getNightMarketStall('taiping-tofu');
  const options = { stallId: other.id, playerPos: other };
  for (const [portionId, pieces, amount] of [['small', 6, 10], ['large', 10, 15]]) {
    const combo = quoteNightMarketCombo({ ...options, items: [{ ...tofu, portionId }, baba] });
    assert.equal(combo.amount, amount + 6);
    assert.deepEqual(combo.items.map(i => i.amount), [amount, 6]);
    const spec = buildNightMarketFoodSpec(combo, { itemIndex: 0 });
    assert.equal(spec.stallId, other.id);
    assert.ok(spec.portionName.includes(pieces + ' 片'));
    assert.equal(spec.spiceId, tofu.spiceId);
    assert.deepEqual(spec.selections, ['garlic-water']);
    assert.equal(buildNightMarketFoodSpec(combo, { itemIndex: 1 }).priceYuan, 6);
  }
  assert.equal(quoteNightMarketCombo({ ...options, items: [tofu, { ...baba, spotId: pozi.id }] }).ok, false);
});

test('整份交给明确同意者恰好一次，吃过后重载仍不可送，热气和余量同步归零', () => {
  const play = createFoodPlay();
  const spec = buildNightMarketFoodSpec(quote());
  assert.ok(play.hold(spec));
  const friend = { id: 'friend', consent: true };
  assert.equal(play.deliver({ id: 'friend' }), false);
  assert.equal(play.deliver({ ...friend, consent: false }, { consent: true }), false);
  assert.equal(play.deliver(null, { consent: true }), false);
  assert.equal(play.deliver(friend), true);
  assert.equal(play.deliver(friend), false);
  assert.ok(play.hold(spec));
  for (const n of [3, 2, 1]) {
    const held = play.getState().held;
    assert.equal(held.biteCount, n);
    assert.equal(held.steam, n / 3);
    assert.equal(held.stallId, pozi.id);
    assert.equal(held.spiceId, tofu.spiceId);
    assert.ok(play.bite());
    if (n > 1) assert.ok(play.restore(JSON.parse(JSON.stringify(play.getState()))));
    assert.equal(play.deliver(friend), false);
  }
  assert.equal(play.getState().held, null);
  assert.equal(play.bite(), false);
});

test('提交前取消夜市订单，真钱包余额不变且不出餐', async () => {
  const wallet = createEconomyCoreWallet({ ...createEconomyState(), balance: 30 });
  const foodPlay = createFoodPlay();
  const bridge = createFoodPurchaseHandoff({ wallet, foodPlay });
  const result = await bridge.purchaseNightMarket({
    operationId: 'cancel-tofu', order: tofu, cancelled: true, playerPos: pozi,
  });
  assert.equal(result.code, 'PURCHASE_CANCELLED');
  assert.equal(wallet.getBalance(), 30);
  assert.equal(foodPlay.getState().held, null);
});
