import assert from 'node:assert/strict';
import { test } from 'node:test';
import streetLife from '../data/street-life.json' with { type: 'json' };
import {
  advanceNightMarketPickup, buildNightMarketFoodSpec, createNightMarketPickupTicket, isNearNightMarketStall,
  NIGHT_MARKET_STALL, quoteNightMarketOrder, recordNightMarketPickup, settleNightMarketRushReward,
} from '../src/night-market.mjs';

const { x, z } = NIGHT_MARKET_STALL;
const near = { x, z };
const far = { x: x + 100, z };
const reload = state => JSON.parse(JSON.stringify(state));
const quote = (options = {}) => quoteNightMarketOrder({ itemId: 'stinky-tofu', playerPos: near, ...options });

test('臭豆腐两种份量、三档辣度及免费配料逐项核价，餐贴冻结', () => {
  const extras = ['garlic-broth', 'chopped-chili', 'cilantro'];
  for (const [portionId, amount] of [['small', 10], ['large', 15]]) {
    for (const spiceId of ['mild', 'medium', 'changsha-hot']) {
      const order = quote({ portionId, spiceId, extras });
      assert.equal(order.ok, true);
      assert.equal(order.amount, amount);
      assert.equal(order.priceYuan, amount);
      assert.equal(order.unitPrice, amount);
      assert.equal(order.quantity, 1);
      assert.equal(order.spice.id, spiceId);
      assert.deepEqual(order.extras.map(extra => [extra.id, extra.price]), extras.map(id => [id, 0]));
    }
  }
  const order = quote({ portionId: 'large', spiceId: 'changsha-hot', extras });
  assert.equal(order.mealLabel, '坡子街夜市·老长沙臭豆腐（大份 10 片 / 长沙重辣 / 灌汤蒜水 / 老坛剁椒 / 香菜萝卜干）');
  extras.pop();
  assert.equal(order.extras.length, 3);
  assert.throws(() => { order.portion.price = 99; }, TypeError);
  assert.throws(() => order.extras.pop(), TypeError);
  assert.throws(() => { order.amount = 99; }, TypeError);
});

test('糖油粑粑两种份量与桂花蜜加价逐项核价', () => {
  for (const [portionId, unitPrice, portionLabel] of [['three', 6, '3 颗'], ['six', 10, '6 颗']]) {
    for (const [flavorId, surcharge, flavorLabel] of [['brown-sugar', 0, '老红糖原味'], ['osmanthus', 2, '桂花蜜浇头']]) {
      const order = quote({ itemId: 'sugar-oil-baba', portionId, flavorId });
      assert.equal(order.portion.price, unitPrice);
      assert.equal(order.flavor.price, surcharge);
      assert.equal(order.amount, unitPrice + surcharge);
      assert.equal(order.unitPrice, order.amount);
      assert.equal(order.mealLabel, `坡子街夜市·手工现炸糖油粑粑（${portionLabel} / ${flavorLabel}）`);
    }
  }
});

test('口味虾三种重量与三种口味逐项核价，保留对应剥壳总数', () => {
  const portions = [['half-jin', 48, 8, '半斤体验份'], ['one-jin', 88, 16, '一斤整份'], ['two-jin', 168, 32, '双人两斤盆']];
  const flavors = [['shiso-spicy', '紫苏麻辣'], ['garlic', '浓郁蒜蓉'], ['braised', '长沙油焖']];
  for (const [portionId, amount, shellCount, portionLabel] of portions) {
    for (const [flavorId, flavorLabel] of flavors) {
      const order = quote({ itemId: 'spicy-crayfish', portionId, flavorId });
      assert.equal(order.amount, amount);
      assert.equal(order.shellCount, shellCount);
      assert.equal(order.mealLabel, `坡子街夜市·坡子街夜宵口味虾（${portionLabel} / ${flavorLabel}）`);
    }
  }
});

test('摊位复用估算锚点，报价与领取都限制在摊位范围内', () => {
  const anchor = streetLife.spots.find(spot => spot.id === 'pozi-tofu');
  assert.equal(NIGHT_MARKET_STALL.anchorId, anchor.id);
  assert.equal(NIGHT_MARKET_STALL.estimated, true);
  assert.deepEqual(NIGHT_MARKET_STALL.sourceEdge, anchor.sourceEdge);
  assert.deepEqual(near, { x: anchor.x, z: anchor.z });
  assert.equal(isNearNightMarketStall({ x: x + NIGHT_MARKET_STALL.radiusMeters, z }, anchor.id), true);
  assert.equal(isNearNightMarketStall({ x: x + NIGHT_MARKET_STALL.radiusMeters + 0.01, z }, anchor.id), false);
  assert.equal(isNearNightMarketStall(near, 'wuyi-tea'), false);
  for (const playerPos of [undefined, far, { x: Infinity, z }]) {
    assert.equal(quote({ playerPos }).code, 'OUT_OF_SHOP_RANGE');
  }
  const { snapshot } = recordNightMarketPickup({}, quote(), 'nearby');
  const pickup = advanceNightMarketPickup(snapshot, { operationId: 'nearby', action: 'pickup', playerPos: far });
  assert.equal(pickup.code, 'OUT_OF_SHOP_RANGE');
  assert.equal(snapshot.nightMarketTickets['night-market:nearby'].status, 'pending');
});

test('三个品类全天同价，18:00 起到次日 02:00 前启用夜市氛围', () => {
  for (const itemId of ['stinky-tofu', 'sugar-oil-baba', 'spicy-crayfish']) {
    const dayOrder = quote({ itemId, hour: 12 });
    for (const [hour, ambiance] of [[0, 'peak-night'], [1.99, 'peak-night'], [2, 'daytime'],
      [12, 'daytime'], [17.99, 'daytime'], [18, 'peak-night'], [23.99, 'peak-night']]) {
      const order = quote({ itemId, hour });
      assert.equal(order.ok, true);
      assert.equal(order.ambiance, ambiance);
      assert.equal(order.amount, dayOrder.amount);
      assert.ok(order.moodNote && order.warmthBoost > 0 && order.durationSec > 0);
      assert.equal(Object.hasOwn(order, 'walkSpeedBoost'), false);
    }
  }
});

test('无效菜单组合和伪造报价无法出票', () => {
  for (const options of [
    { itemId: '__proto__' }, { portionId: 'one-jin' }, { spiceId: 'none' }, { flavorId: 'osmanthus' },
    { extras: ['cilantro', 'cilantro'] }, { extras: ['fried-egg'] }, { extras: 'cilantro' },
    { itemId: 'sugar-oil-baba', spiceId: 'medium' }, { itemId: 'spicy-crayfish', extras: ['garlic-broth'] },
    { hour: 24 }, { hour: NaN },
  ]) assert.equal(quote(options).code, 'INVALID_FOOD_ORDER');
  assert.equal(createNightMarketPickupTicket({ ...quote(), amount: 0 }, 'order').code, 'INVALID_FOOD_ORDER');
  assert.equal(createNightMarketPickupTicket(quote(), ' ').code, 'INVALID_FOOD_ORDER');
});

test('取餐票据跨重载延续，满手保留待取餐，同一订单只领取和生效一次', () => {
  const order = quote({ itemId: 'spicy-crayfish', portionId: 'one-jin' });
  const operationId = 'paid-crayfish';
  const ticket = createNightMarketPickupTicket(order, operationId);
  assert.equal(ticket.status, 'pending');
  assert.equal(ticket.order.shellCount, 16);
  const preparedFood = { kind: 'noodles' };
  const booked = recordNightMarketPickup({ preparedFood }, order, operationId);
  assert.deepEqual(booked.ticket, ticket);
  assert.equal(booked.snapshot.preparedFood, preparedFood);

  const pending = reload(booked.snapshot);
  const pickup = { operationId, action: 'pickup', playerPos: near };
  const eat = { operationId, action: 'eat' };
  assert.equal(advanceNightMarketPickup(pending, pickup).code, 'HANDS_FULL');
  assert.equal(advanceNightMarketPickup(pending, eat).code, 'NIGHT_MARKET_NOT_HELD');
  assert.deepEqual(pending.preparedFood, preparedFood);

  const held = advanceNightMarketPickup({ ...pending, preparedFood: null }, pickup);
  assert.equal(held.replayed, false);
  assert.equal(held.ticket.status, 'picked_up');
  assert.equal(held.snapshot.preparedFood, null);
  const resumed = reload(held.snapshot);
  const duplicate = advanceNightMarketPickup(resumed, pickup);
  assert.equal(duplicate.replayed, true);
  assert.equal(duplicate.snapshot, resumed);
  assert.equal(duplicate.ticket.status, 'picked_up');

  const second = recordNightMarketPickup(resumed, quote(), 'second');
  assert.equal(advanceNightMarketPickup(second.snapshot, { ...pickup, operationId: 'second' }).code, 'HANDS_FULL');
  const eaten = advanceNightMarketPickup(second.snapshot, eat);
  assert.equal(eaten.ticket.status, 'eaten');
  assert.deepEqual(eaten.effect, { moodNote: order.moodNote, warmthBoost: order.warmthBoost, durationSec: order.durationSec });

  const saved = reload(eaten.snapshot);
  for (const attempt of [advanceNightMarketPickup(saved, pickup), advanceNightMarketPickup(saved, eat),
    recordNightMarketPickup(saved, undefined, operationId)]) {
    assert.equal(attempt.replayed, true);
    assert.equal(attempt.ticket.status, 'eaten');
    assert.equal(attempt.snapshot, saved);
    assert.equal(attempt.effect, undefined);
  }
  assert.equal(advanceNightMarketPickup(saved, { ...pickup, operationId: 'second' }).ticket.status, 'picked_up');
});

test('buildNightMarketFoodSpec 精确映射三类夜市小吃的食品规格、配料与 1:1 实付价格并拒绝伪造价格', () => {
  const tofuQuote = quote({
    itemId: 'stinky-tofu',
    portionId: 'large',
    spiceId: 'changsha-hot',
    extras: ['garlic-broth', 'chopped-chili', 'cilantro'],
  });
  const tofuSpec = buildNightMarketFoodSpec(tofuQuote);
  assert.equal(tofuSpec.ok, true);
  assert.equal(tofuSpec.interactionKind, 'food-stinky-tofu');
  assert.equal(tofuSpec.id, 'stinky-tofu');
  assert.equal(tofuSpec.priceYuan, 15);
  assert.equal(tofuSpec.portionId, 'large');
  assert.equal(tofuSpec.spiceId, 'changsha-hot');
  assert.deepEqual(tofuSpec.selections, ['garlic-water', 'chili', 'cilantro']);

  const babaQuote = quote({ itemId: 'sugar-oil-baba', portionId: 'six', flavorId: 'osmanthus' });
  const babaSpec = buildNightMarketFoodSpec(babaQuote);
  assert.equal(babaSpec.ok, true);
  assert.equal(babaSpec.interactionKind, 'food-sugar-oil-baba');
  assert.equal(babaSpec.priceYuan, 12);
  assert.equal(babaSpec.flavorId, 'osmanthus');
  assert.deepEqual(babaSpec.selections, ['osmanthus']);

  const crayfishQuote = quote({ itemId: 'spicy-crayfish', portionId: 'one-jin', flavorId: 'garlic' });
  const ticket = createNightMarketPickupTicket(crayfishQuote, 'spec-crayfish');
  const crayfishSpec = buildNightMarketFoodSpec(ticket);
  assert.equal(crayfishSpec.ok, true);
  assert.equal(crayfishSpec.interactionKind, 'food-spicy-crayfish');
  assert.equal(crayfishSpec.priceYuan, 88);
  assert.equal(crayfishSpec.shellCount, 16);
  assert.equal(crayfishSpec.ticketId, ticket.id);
  assert.deepEqual(crayfishSpec.selections, ['garlic']);

  assert.equal(buildNightMarketFoodSpec({ ...tofuQuote, amount: 1 }).code, 'INVALID_FOOD_ORDER');
  assert.equal(buildNightMarketFoodSpec({ ...crayfishQuote, priceYuan: 9 }).code, 'INVALID_FOOD_ORDER');
});

test('WP-04: settleNightMarketRushReward 分币池 nightMarketRushCents 满 100 分结转整数元并校验非法分币池', () => {
  const eatOrder = (state, order, opId) => {
    const booked = recordNightMarketPickup(state, order, opId);
    assert.equal(booked.ok, true);
    const picked = advanceNightMarketPickup(booked.snapshot, { operationId: opId, action: 'pickup', playerPos: near });
    assert.equal(picked.ok, true);
    const eaten = advanceNightMarketPickup(picked.snapshot, { operationId: opId, action: 'eat' });
    assert.equal(eaten.ok, true);
    return eaten.snapshot;
  };

  // Sub-1-yuan rush reward stays in nightMarketRushCents with wholeYuan === 0.
  const smallOrder = quote({ itemId: 'stinky-tofu', portionId: 'small', hour: 20 });
  assert.ok(smallOrder.rushRewardYuan > 0 && smallOrder.rushRewardYuan < 1);
  const firstEaten = eatOrder({}, smallOrder, 'pool-1');
  const firstSettled = settleNightMarketRushReward(firstEaten, 'pool-1');
  assert.equal(firstSettled.ok, true);
  assert.equal(firstSettled.replayed, false);
  const expectedFirstCents = Math.round(smallOrder.rushRewardYuan * 100);
  assert.equal(firstSettled.wholeYuan, 0);
  assert.equal(firstSettled.creditedCents, expectedFirstCents);
  assert.equal(firstSettled.pendingCents, expectedFirstCents);
  assert.equal(firstSettled.snapshot.nightMarketRushCents, expectedFirstCents);

  // Replay does not double-count cents or alter pendingCents.
  const firstReplay = settleNightMarketRushReward(firstSettled.snapshot, 'pool-1');
  assert.equal(firstReplay.ok, true);
  assert.equal(firstReplay.replayed, true);
  assert.equal(firstReplay.wholeYuan, 0);
  assert.equal(firstReplay.creditedYuan, 0);
  assert.equal(firstReplay.creditedCents, 0);
  assert.equal(firstReplay.pendingCents, expectedFirstCents);
  assert.equal(firstReplay.snapshot, firstSettled.snapshot);

  // Seed pool to 85 cents so the next small order crosses 100 cents and yields wholeYuan === 1.
  const secondEaten = eatOrder({ ...firstSettled.snapshot, nightMarketRushCents: 85 }, smallOrder, 'pool-2');
  const secondSettled = settleNightMarketRushReward(secondEaten, 'pool-2');
  assert.equal(secondSettled.ok, true);
  assert.equal(secondSettled.replayed, false);
  assert.equal(secondSettled.wholeYuan, Math.floor((85 + expectedFirstCents) / 100));
  assert.ok(secondSettled.wholeYuan >= 1);
  assert.equal(secondSettled.pendingCents, (85 + expectedFirstCents) % 100);
  assert.equal(secondSettled.snapshot.nightMarketRushCents, secondSettled.pendingCents);

  // Large rush order (two-jin crayfish 168 yuan -> 3.36..5.04 yuan) yields multiple whole yuan directly.
  const largeOrder = quote({ itemId: 'spicy-crayfish', portionId: 'two-jin', hour: 20 });
  const largeEaten = eatOrder({}, largeOrder, 'pool-large');
  const largeSettled = settleNightMarketRushReward(largeEaten, 'pool-large');
  const largeCents = Math.round(largeOrder.rushRewardYuan * 100);
  assert.equal(largeSettled.ok, true);
  assert.equal(largeSettled.wholeYuan, Math.floor(largeCents / 100));
  assert.ok(largeSettled.wholeYuan >= 3);
  assert.equal(largeSettled.pendingCents, largeCents % 100);
  assert.equal(largeSettled.snapshot.nightMarketRushCents, largeCents % 100);

  // Rejects corrupted nightMarketRushCents (negative, float, NaN, overflow).
  for (const badCents of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
    const bad = settleNightMarketRushReward({ ...firstEaten, nightMarketRushCents: badCents }, 'pool-1');
    assert.equal(bad.ok, false, `badCents=${badCents} must fail`);
    assert.equal(bad.code, 'INVALID_RUSH_CENTS');
    assert.equal(bad.wholeYuan, 0);
    assert.equal(bad.creditedCents, 0);
  }
});
