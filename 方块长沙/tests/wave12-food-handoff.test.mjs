import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { appBody } from './helpers/app-vm.mjs';
import * as i18n from '../src/i18n.mjs';
import { MILK_TEA_BRANDS } from '../src/changsha-milktea.mjs';
import { createEconomyState } from '../src/economy-core.mjs';
import { createFoodPlay } from '../src/food-play.mjs';
import {
  createEconomyCoreWallet,
  createFoodPurchaseHandoff,
  FOOD_HANDOFF_CODES,
} from '../src/food-purchase-handoff.mjs';
import { NIGHT_MARKET_STALL } from '../src/night-market.mjs';

const [youlanShop, orangeIsleShop, poziSweetsShop] = MILK_TEA_BRANDS;
const nearTea = shop => ({ x: shop.x, z: shop.z });
const nearNight = { x: NIGHT_MARKET_STALL.x, z: NIGHT_MARKET_STALL.z };
const farAway = { x: 99999, z: 99999 };

function setupBridge({ balance = 200, onFoodEvent = null, onBridgeEvent = null } = {}) {
  const foodEvents = [];
  const bridgeEvents = [];
  const foodPlay = createFoodPlay({
    onChange(state, event) {
      foodEvents.push({ state, event });
      onFoodEvent?.(state, event);
    },
  });
  const wallet = createEconomyCoreWallet({ ...createEconomyState(), balance });
  const handoff = createFoodPurchaseHandoff({
    foodPlay,
    wallet,
    onEvent(evt) {
      bridgeEvents.push(evt);
      onBridgeEvent?.(evt);
    },
  });
  return { foodPlay, wallet, handoff, foodEvents, bridgeEvents };
}

test('奶茶从选购、实付 1:1 扣款到交给 food-play 逐口喝完的完整闭环', async () => {
  const { foodPlay, wallet, handoff, foodEvents } = setupBridge({ balance: 100 });
  const order = {
    drinkId: 'orchid-latte',
    size: 'large', // +3
    sweetness: 'seven',
    ice: 'less',
    toppings: ['pecan', 'crystal-boba'], // +3 +2
  };
  // 17 + 3 + 3 + 2 = 25 元
  const res = await handoff.purchaseMilkTea({
    operationId: 'tea-e2e-1',
    order,
    playerPos: nearTea(youlanShop),
  });

  assert.equal(res.ok, true);
  assert.equal(res.replayed, false);
  assert.equal(res.chargedYuan, 25);
  assert.equal(res.netDeltaYuan, -25);
  assert.equal(res.balanceBefore, 100);
  assert.equal(res.balanceAfter, 75);
  assert.equal(wallet.getBalance(), 75);

  // 验证 food-play 状态机完整保留品牌、商品、杯型、甜度、冰度、加料
  const held = foodPlay.getState().held;
  assert.ok(held);
  assert.equal(held.id, 'milk-tea');
  assert.equal(held.heldVisual, 'tea-cup');
  assert.equal(held.biteCount, 4); // large = 4 sips
  assert.equal(held.milkTea.brandId, 'youlan');
  assert.equal(held.milkTea.brandName, '幽兰茶局');
  assert.equal(held.milkTea.drinkId, 'orchid-latte');
  assert.equal(held.milkTea.drinkName, '兰香拿铁');
  assert.equal(held.milkTea.cupSize, 'large');
  assert.equal(held.milkTea.sweetness, 'seven');
  assert.equal(held.milkTea.ice, 'less');
  assert.deepEqual(held.milkTea.toppings, ['pecan', 'crystal-boba']);
  assert.equal(foodPlay.getState().heldState, 'held');
  assert.equal(res.order.priceYuan, 25);

  // 逐口喝完（4 口），全程走 food-play 冻结接口
  const sip1 = await handoff.consumeHeld();
  assert.equal(sip1.ok, true);
  assert.equal(sip1.finished, false);
  assert.equal(sip1.remainingBites, 3);
  assert.equal(sip1.heldState, 'eating');

  const sip2 = await handoff.consumeHeld();
  assert.equal(sip2.remainingBites, 2);
  const sip3 = await handoff.consumeHeld();
  assert.equal(sip3.remainingBites, 1);
  assert.equal(sip3.heldState, 'last-bite');

  const sip4 = await handoff.consumeHeld();
  assert.equal(sip4.ok, true);
  assert.equal(sip4.finished, true);
  assert.equal(sip4.remainingBites, 0);
  assert.equal(sip4.held, null);
  assert.equal(sip4.heldState, 'finished');
  assert.equal(foodPlay.getState().held, null);
  assert.equal(handoff.getState().activeOrder, null);

  // 核实事件全部来自 food-play（1 hold + 4 bite）
  assert.deepEqual(
    foodEvents.map(item => item.event.type),
    ['hold', 'bite', 'bite', 'bite', 'bite'],
  );

  // 热饮吨吨桶（5 口，steam > 0）也能完整透传
  const hotBucket = await handoff.purchaseMilkTea({
    operationId: 'tea-e2e-hot-bucket',
    order: {
      drinkId: 'taro-milk', // 17
      size: 'bucket', // +7
      sweetness: 'half',
      ice: 'hot',
      toppings: ['cheese-foam'], // +4 -> 28 元
    },
    playerPos: nearTea(poziSweetsShop),
  });
  assert.equal(hotBucket.ok, true);
  assert.equal(hotBucket.chargedYuan, 28);
  assert.equal(wallet.getBalance(), 47);
  assert.equal(foodPlay.getState().held.biteCount, 5);
  assert.equal(foodPlay.getState().held.milkTea.isHot, true);
  assert.equal(foodPlay.getState().held.steam, 1);
});

test('夜市三类小吃（臭豆腐、糖油粑粑、口味虾）从选购到吃完完整体验与票据核销', async () => {
  const { foodPlay, wallet, handoff, foodEvents } = setupBridge({ balance: 300 });

  // 1. 臭豆腐（大份 15 元 + 蒜水/剁椒/香菜 -> 坡子街满配）
  const tofu = await handoff.purchaseNightMarket({
    operationId: 'nm-tofu-1',
    order: {
      itemId: 'stinky-tofu',
      portionId: 'large',
      spiceId: 'changsha-hot',
      extras: ['garlic-broth', 'chopped-chili', 'cilantro'],
    },
    hour: 20,
    playerPos: nearNight,
  });
  assert.equal(tofu.ok, true);
  assert.equal(tofu.chargedYuan, 15);
  assert.equal(wallet.getBalance(), 285);
  assert.equal(foodPlay.getState().held.id, 'stinky-tofu');
  assert.deepEqual(foodPlay.getState().held.selections, ['garlic-water', 'chili', 'cilantro']);
  assert.equal(wallet.getState().nightMarketTickets['night-market:nm-tofu-1'].status, 'picked_up');

  for (let i = 0; i < 3; i++) {
    const step = await handoff.consumeHeld();
    assert.equal(step.ok, true);
    assert.equal(step.finished, i === 2);
  }
  assert.equal(wallet.getState().nightMarketTickets['night-market:nm-tofu-1'].status, 'eaten');

  // 2. 糖油粑粑（6 颗 10 元 + 桂花蜜 2 元 = 12 元）
  const baba = await handoff.purchaseNightMarket({
    operationId: 'nm-baba-1',
    order: { itemId: 'sugar-oil-baba', portionId: 'six', flavorId: 'osmanthus' },
    hour: 21,
    playerPos: nearNight,
  });
  assert.equal(baba.ok, true);
  assert.equal(baba.chargedYuan, 12);
  assert.equal(wallet.getBalance(), 273);
  assert.equal(foodPlay.getState().held.id, 'sugar-oil-baba');
  assert.deepEqual(foodPlay.getState().held.selections, ['osmanthus']);
  for (let i = 0; i < 3; i++) await handoff.consumeHeld();
  assert.equal(wallet.getState().nightMarketTickets['night-market:nm-baba-1'].status, 'eaten');

  // 3. 口味虾（一斤 88 元，蒜蓉，peel -> eat -> cleanup）
  foodEvents.length = 0;
  const crayfish = await handoff.purchaseNightMarket({
    operationId: 'nm-crayfish-1',
    order: { itemId: 'spicy-crayfish', portionId: 'one-jin', flavorId: 'garlic' },
    hour: 20, // 20:00 命中爆单窗口
    playerPos: nearNight,
  });
  assert.equal(crayfish.ok, true);
  assert.equal(crayfish.chargedYuan, 88);
  assert.equal(wallet.getBalance(), 185);
  assert.equal(crayfish.order.shellCount, 16);
  assert.deepEqual(foodPlay.getState().held.selections, ['garlic']);

  const c1 = await handoff.consumeHeld();
  const c2 = await handoff.consumeHeld();
  const c3 = await handoff.consumeHeld();
  assert.equal(c1.finished, false);
  assert.equal(c2.finished, false);
  assert.equal(c3.finished, true);
  assert.equal(foodPlay.getState().held, null);
  assert.equal(foodPlay.getState().heldState, 'finished');
  assert.deepEqual(
    foodEvents.filter(e => e.event.type === 'bite').map(e => e.event.stepKind),
    ['peel', 'eat', 'cleanup'],
  );
  assert.equal(wallet.getState().nightMarketTickets['night-market:nm-crayfish-1'].status, 'eaten');
});

test('余额不足与超范围：严格零扣款、不改变手持物、不生成票据', async () => {
  const { foodPlay, wallet, handoff } = setupBridge({ balance: 10 });

  const poorTea = await handoff.purchaseMilkTea({
    operationId: 'poor-tea',
    order: { drinkId: 'orchid-latte', size: 'medium', sweetness: 'half', ice: 'less', toppings: [] }, // 17 元
    playerPos: nearTea(youlanShop),
  });
  assert.equal(poorTea.ok, false);
  assert.equal(poorTea.code, FOOD_HANDOFF_CODES.INSUFFICIENT_FUNDS);
  assert.equal(poorTea.chargedYuan, 0);
  assert.equal(poorTea.netDeltaYuan, 0);
  assert.equal(wallet.getBalance(), 10);
  assert.equal(foodPlay.getState().held, null);

  const poorCrayfish = await handoff.purchaseNightMarket({
    operationId: 'poor-crayfish',
    order: { itemId: 'spicy-crayfish', portionId: 'half-jin', flavorId: 'braised' }, // 48 元
    playerPos: nearNight,
  });
  assert.equal(poorCrayfish.ok, false);
  assert.equal(poorCrayfish.code, FOOD_HANDOFF_CODES.INSUFFICIENT_FUNDS);
  assert.equal(wallet.getBalance(), 10);
  assert.equal(wallet.getState().nightMarketTickets?.['night-market:poor-crayfish'], undefined);
  assert.equal(foodPlay.getState().held, null);

  const farTea = await handoff.purchaseMilkTea({
    operationId: 'far-tea',
    order: { drinkId: 'mung-bean-milk' },
    playerPos: farAway,
  });
  assert.equal(farTea.ok, false);
  assert.equal(farTea.code, FOOD_HANDOFF_CODES.OUT_OF_SHOP_RANGE);
  assert.equal(wallet.getBalance(), 10);
});

test('取消交易：事前取消零扣款；异步扣款中途取消自动原子回滚退款', async () => {
  const { foodPlay, wallet, handoff } = setupBridge({ balance: 50 });

  // 事前显式取消
  const preCancel = await handoff.purchaseMilkTea({
    operationId: 'cancel-before',
    order: { drinkId: 'dancong-lemon' },
    playerPos: nearTea(orangeIsleShop),
    cancelled: true,
  });
  assert.equal(preCancel.ok, false);
  assert.equal(preCancel.code, FOOD_HANDOFF_CODES.PURCHASE_CANCELLED);
  assert.equal(wallet.getBalance(), 50);
  assert.equal(foodPlay.getState().held, null);

  // 异步扣款过程中触发 AbortController.abort() -> 必须退款且不交付
  const ac = new AbortController();
  let balance = 50;
  let refundCalls = 0;
  const asyncWallet = {
    getBalance: () => balance,
    async debit({ amount }) {
      balance -= amount;
      ac.abort(); // 模拟扣款刚落盘时用户取消
      return { ok: true, code: 'OK', amount, balanceBefore: 50, balanceAfter: balance };
    },
    async refund({ amount }) {
      refundCalls += 1;
      balance += amount;
      return { ok: true, code: 'OK', refundedYuan: amount, balanceAfter: balance };
    },
  };
  const asyncBridge = createFoodPurchaseHandoff({ foodPlay, wallet: asyncWallet });
  const midCancel = await asyncBridge.purchaseMilkTea({
    operationId: 'cancel-mid-flight',
    order: { drinkId: 'dancong-lemon' }, // 14 元
    playerPos: nearTea(orangeIsleShop),
    signal: ac.signal,
  });

  assert.equal(midCancel.ok, false);
  assert.equal(midCancel.code, FOOD_HANDOFF_CODES.PURCHASE_CANCELLED);
  assert.equal(midCancel.refunded, true);
  assert.equal(midCancel.chargedYuan, 14);
  assert.equal(midCancel.refundedYuan, 14);
  assert.equal(midCancel.netDeltaYuan, 0);
  assert.equal(refundCalls, 1);
  assert.equal(balance, 50);
  assert.equal(foodPlay.getState().held, null);
});

test('重复点击幂等防重：并发双击与事后重试只扣一次钱、只送一次货，改单号内容拒绝', async () => {
  let holdCalls = 0;
  const realFoodPlay = createFoodPlay();
  const spyFoodPlay = {
    ...realFoodPlay,
    hold(spec) {
      holdCalls += 1;
      return realFoodPlay.hold(spec);
    },
  };
  let balance = 100;
  let debitCalls = 0;
  const asyncWallet = {
    getBalance: () => balance,
    async debit({ amount }) {
      debitCalls += 1;
      await Promise.resolve();
      balance -= amount;
      return { ok: true, code: 'OK', amount, balanceBefore: balance + amount, balanceAfter: balance };
    },
    async refund({ amount }) {
      balance += amount;
      return { ok: true, code: 'OK', refundedYuan: amount, balanceAfter: balance };
    },
  };
  const bridge = createFoodPurchaseHandoff({ foodPlay: spyFoodPlay, wallet: asyncWallet });
  const req = {
    operationId: 'double-click-tea',
    order: { drinkId: 'orchid-latte', size: 'medium', sweetness: 'half', ice: 'less', toppings: [] }, // 17 元
    playerPos: nearTea(youlanShop),
  };

  // 并发双击
  const [r1, r2] = await Promise.all([bridge.purchaseMilkTea(req), bridge.purchaseMilkTea(req)]);
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  assert.equal(r1.replayed, false);
  assert.equal(r2.replayed, true);
  assert.equal(r1.chargedYuan, 17);
  assert.equal(r2.chargedYuan, 0);
  assert.equal(debitCalls, 1);
  assert.equal(holdCalls, 1);
  assert.equal(balance, 83);

  // 事后再次重试同 operationId
  const r3 = await bridge.purchaseMilkTea(req);
  assert.equal(r3.ok, true);
  assert.equal(r3.replayed, true);
  assert.equal(r3.chargedYuan, 0);
  assert.equal(debitCalls, 1);
  assert.equal(holdCalls, 1);
  assert.equal(balance, 83);

  // 同 operationId 篡改订单参数 -> 拒绝 DUPLICATE_OPERATION
  const tampered = await bridge.purchaseMilkTea({
    ...req,
    order: { ...req.order, size: 'bucket' },
  });
  assert.equal(tampered.ok, false);
  assert.equal(tampered.code, FOOD_HANDOFF_CODES.DUPLICATE_OPERATION);
  assert.equal(debitCalls, 1);
  assert.equal(balance, 83);
});

test('手持占用保护与两段式夜市取票：满手不扣款不覆盖，吃完后顺利取餐', async () => {
  const { foodPlay, wallet, handoff } = setupBridge({ balance: 100 });

  // 先买一杯奶茶拿在手里（17 元）
  const tea = await handoff.purchaseMilkTea({
    operationId: 'hold-first-tea',
    order: { drinkId: 'orchid-latte' },
    playerPos: nearTea(youlanShop),
  });
  assert.equal(tea.ok, true);
  assert.equal(wallet.getBalance(), 83);

  // 满手直接买第二杯奶茶 -> 事前拦截 HANDS_FULL，零扣款，不覆盖原奶茶
  const blockedTea = await handoff.purchaseMilkTea({
    operationId: 'blocked-second-tea',
    order: { drinkId: 'dancong-lemon' },
    playerPos: nearTea(orangeIsleShop),
  });
  assert.equal(blockedTea.ok, false);
  assert.equal(blockedTea.code, FOOD_HANDOFF_CODES.HANDS_FULL);
  assert.equal(blockedTea.chargedYuan, 0);
  assert.equal(wallet.getBalance(), 83);
  assert.equal(foodPlay.getState().held.milkTea.drinkId, 'orchid-latte');

  // 满手一键买夜市小吃 -> HANDS_FULL，零扣款
  const blockedNight = await handoff.purchaseNightMarket({
    operationId: 'blocked-night-now',
    order: { itemId: 'stinky-tofu', portionId: 'small' },
    playerPos: nearNight,
  });
  assert.equal(blockedNight.ok, false);
  assert.equal(blockedNight.code, FOOD_HANDOFF_CODES.HANDS_FULL);
  assert.equal(wallet.getBalance(), 83);

  // 两段式下单取票（immediatePickup: false）：满手也可先买票（10 元）
  const ticketRes = await handoff.purchaseNightMarket({
    operationId: 'two-step-tofu',
    order: { itemId: 'stinky-tofu', portionId: 'small', extras: ['garlic-broth'] },
    immediatePickup: false,
    playerPos: nearNight,
  });
  assert.equal(ticketRes.ok, true);
  assert.equal(ticketRes.pendingPickup, true);
  assert.equal(ticketRes.chargedYuan, 10);
  assert.equal(wallet.getBalance(), 73);
  assert.equal(foodPlay.getState().held.id, 'milk-tea');

  // 满手凭票取餐 -> HANDS_FULL，票据保持 pending
  const pickupBlocked = await handoff.pickupNightMarket({
    operationId: 'two-step-tofu',
    playerPos: nearNight,
  });
  assert.equal(pickupBlocked.ok, false);
  assert.equal(pickupBlocked.code, FOOD_HANDOFF_CODES.HANDS_FULL);
  assert.equal(wallet.getState().nightMarketTickets['night-market:two-step-tofu'].status, 'pending');

  // 喝完奶茶（中杯 3 口）
  for (let i = 0; i < 3; i++) await handoff.consumeHeld();
  assert.equal(foodPlay.getState().held, null);

  // 空手后凭票取餐成功并进入 food-play
  const pickupOk = await handoff.pickupNightMarket({
    operationId: 'two-step-tofu',
    playerPos: nearNight,
  });
  assert.equal(pickupOk.ok, true);
  assert.equal(foodPlay.getState().held.id, 'stinky-tofu');
  assert.deepEqual(foodPlay.getState().held.selections, ['garlic-water']);
  assert.equal(wallet.getState().nightMarketTickets['night-market:two-step-tofu'].status, 'picked_up');
});

test('已支付但交付失败的原子回滚与退款一致性：禁止吞钱、禁止残留脏票据或脏手持', async () => {
  // 场景 A：foodPlay.hold 返回 false（奶茶 + 夜市），使用 economy-core 原子快照回滚
  const realFood = createFoodPlay();
  const rejectFood = { ...realFood, hold: () => false };
  const walletA = createEconomyCoreWallet({ ...createEconomyState(), balance: 100 });
  const bridgeA = createFoodPurchaseHandoff({ foodPlay: rejectFood, wallet: walletA });

  const teaFail = await bridgeA.purchaseMilkTea({
    operationId: 'fail-hold-tea',
    order: { drinkId: 'orchid-latte' }, // 17 元
    playerPos: nearTea(youlanShop),
  });
  assert.equal(teaFail.ok, false);
  assert.equal(teaFail.code, FOOD_HANDOFF_CODES.DELIVERY_FAILED_REFUNDED);
  assert.equal(teaFail.rolledBack, true);
  assert.equal(teaFail.refunded, true);
  assert.equal(teaFail.chargedYuan, 17);
  assert.equal(teaFail.refundedYuan, 17);
  assert.equal(teaFail.netDeltaYuan, 0);
  assert.equal(walletA.getBalance(), 100);
  assert.equal(walletA.getState().ledger.length, 0);
  assert.equal(realFood.getState().held, null);

  const nmFail = await bridgeA.purchaseNightMarket({
    operationId: 'fail-hold-nm',
    order: { itemId: 'spicy-crayfish', portionId: 'half-jin' }, // 48 元
    playerPos: nearNight,
  });
  assert.equal(nmFail.ok, false);
  assert.equal(nmFail.code, FOOD_HANDOFF_CODES.DELIVERY_FAILED_REFUNDED);
  assert.equal(nmFail.rolledBack, true);
  assert.equal(nmFail.netDeltaYuan, 0);
  assert.equal(walletA.getBalance(), 100);
  assert.equal(walletA.getState().nightMarketTickets?.['night-market:fail-hold-nm'], undefined);

  // 场景 B：foodPlay.hold 抛异常 + 异步钱包走 refund() 补偿退款
  let balanceB = 60;
  const refundedOps = [];
  const throwingFood = {
    ...createFoodPlay(),
    hold() {
      throw new Error('VISUAL_MOUNT_ERROR');
    },
  };
  const refundWallet = {
    getBalance: () => balanceB,
    async debit({ amount }) {
      balanceB -= amount;
      return { ok: true, code: 'OK', amount, balanceBefore: 60, balanceAfter: balanceB };
    },
    async refund({ refundOperationId, amount }) {
      refundedOps.push({ refundOperationId, amount });
      balanceB += amount;
      return { ok: true, code: 'OK', refundedYuan: amount, balanceAfter: balanceB };
    },
  };
  const bridgeB = createFoodPurchaseHandoff({ foodPlay: throwingFood, wallet: refundWallet });
  const throwRes = await bridgeB.purchaseMilkTea({
    operationId: 'throw-hold-tea',
    order: { drinkId: 'berry-cheese' }, // 20 元
    playerPos: nearTea(poziSweetsShop),
  });
  assert.equal(throwRes.ok, false);
  assert.equal(throwRes.code, FOOD_HANDOFF_CODES.DELIVERY_FAILED_REFUNDED);
  assert.equal(throwRes.refunded, true);
  assert.equal(throwRes.chargedYuan, 20);
  assert.equal(throwRes.refundedYuan, 20);
  assert.equal(throwRes.netDeltaYuan, 0);
  assert.equal(balanceB, 60);
  assert.deepEqual(refundedOps, [{ refundOperationId: 'refund:throw-hold-tea', amount: 20 }]);

  // 场景 C：退款也失败时必须明确暴露 DELIVERY_FAILED_REFUND_PENDING，绝不静默吞钱
  let balanceC = 60;
  const brokenRefundWallet = {
    getBalance: () => balanceC,
    async debit({ amount }) {
      balanceC -= amount;
      return { ok: true, code: 'OK', amount, balanceBefore: 60, balanceAfter: balanceC };
    },
    async refund() {
      return { ok: false, code: 'LEDGER_LOCKED', refundedYuan: 0 };
    },
  };
  const bridgeC = createFoodPurchaseHandoff({ foodPlay: throwingFood, wallet: brokenRefundWallet });
  const pendingRes = await bridgeC.purchaseMilkTea({
    operationId: 'refund-broken-tea',
    order: { drinkId: 'berry-cheese' },
    playerPos: nearTea(poziSweetsShop),
  });
  assert.equal(pendingRes.ok, false);
  assert.equal(pendingRes.code, FOOD_HANDOFF_CODES.DELIVERY_FAILED_REFUND_PENDING);
  assert.equal(pendingRes.refundPending, true);
  assert.equal(pendingRes.refundedYuan, 0);

  // 场景 D：两段式夜市取餐时 hold 失败 -> 票据原子恢复为 pending，可稍后重试取餐不吞钱
  let shouldFailHold = true;
  const realFoodD = createFoodPlay();
  const flakyFood = {
    ...realFoodD,
    hold(spec) {
      if (shouldFailHold) return false;
      return realFoodD.hold(spec);
    },
  };
  const walletD = createEconomyCoreWallet({ ...createEconomyState(), balance: 100 });
  const bridgeD = createFoodPurchaseHandoff({ foodPlay: flakyFood, wallet: walletD });
  const issued = await bridgeD.purchaseNightMarket({
    operationId: 'flaky-pickup-baba',
    order: { itemId: 'sugar-oil-baba', portionId: 'three' }, // 6 元
    immediatePickup: false,
    playerPos: nearNight,
  });
  assert.equal(issued.ok, true);
  assert.equal(walletD.getBalance(), 94);

  const failedPickup = await bridgeD.pickupNightMarket({
    operationId: 'flaky-pickup-baba',
    playerPos: nearNight,
  });
  assert.equal(failedPickup.ok, false);
  assert.equal(failedPickup.code, FOOD_HANDOFF_CODES.DELIVERY_FAILED_TICKET_RESTORED);
  assert.equal(failedPickup.rolledBack, true);
  assert.equal(walletD.getState().nightMarketTickets['night-market:flaky-pickup-baba'].status, 'pending');

  shouldFailHold = false;
  const retryPickup = await bridgeD.pickupNightMarket({
    operationId: 'flaky-pickup-baba',
    playerPos: nearNight,
  });
  assert.equal(retryPickup.ok, true);
  assert.equal(realFoodD.getState().held.id, 'sugar-oil-baba');
  assert.equal(walletD.getBalance(), 94);
});

test('递送互斥与打断：严格委托 food-play，完整食品可递送、咬过不可递送、打断释放双手', async () => {
  const { foodPlay, wallet, handoff } = setupBridge({ balance: 100 });

  // 1. 买完未咬过 -> 可递送
  await handoff.purchaseMilkTea({
    operationId: 'deliver-intact-tea',
    order: { drinkId: 'oolong-milk' }, // 16 元
    playerPos: nearTea(youlanShop),
  });
  const delivered = handoff.deliverHeld({ id: 'npc-friend', x: 0, z: 0 }, { player: { x: 0, z: 0 } });
  assert.equal(delivered.ok, true);
  assert.equal(delivered.held, null);
  assert.equal(delivered.heldState, 'delivered');
  assert.equal(foodPlay.getState().held, null);
  assert.equal(wallet.getBalance(), 84);

  // 2. 买完咬一口 -> 递送必须被 food-play 拒绝
  await handoff.purchaseNightMarket({
    operationId: 'deliver-bitten-tofu',
    order: { itemId: 'stinky-tofu', portionId: 'small' }, // 10 元
    playerPos: nearNight,
  });
  const firstBite = await handoff.consumeHeld();
  assert.equal(firstBite.remainingBites, 2);

  const deniedDeliver = handoff.deliverHeld('npc-friend');
  assert.equal(deniedDeliver.ok, false);
  assert.equal(deniedDeliver.code, FOOD_HANDOFF_CODES.DELIVER_NOT_ALLOWED);
  assert.equal(foodPlay.getState().held.biteCount, 2);

  // 3. 打断 -> 委托 foodPlay.interrupt 并释放双手，之后可再次购买
  const interrupted = handoff.interruptHeld('switch-activity');
  assert.equal(interrupted.ok, true);
  assert.equal(interrupted.held, null);
  assert.equal(interrupted.heldState, 'interrupted');
  assert.equal(foodPlay.getState().held, null);

  const nextBuy = await handoff.purchaseMilkTea({
    operationId: 'after-interrupt-tea',
    order: { drinkId: 'dancong-lemon' }, // 14 元
    playerPos: nearTea(orangeIsleShop),
  });
  assert.equal(nextBuy.ok, true);
  assert.equal(wallet.getBalance(), 60);
});

test('foodPlay.onChange 抛错原子回滚：奶茶与夜市均恢复余额与原手持，杜绝退款后仍手持白嫖', async () => {
  // 1. 空手买奶茶，onChange 在 hold 与回滚 restore 均抛错 -> 余额恢复且 held 必须为 null
  let throwAllOnChange = true;
  const foodTea = createFoodPlay({
    onChange(_state, event) {
      if (throwAllOnChange && (event.type === 'hold' || event.type === 'restore' || event.type === 'interrupt')) {
        throw new Error(`UI_RENDER_BOOM:${event.type}`);
      }
    },
  });
  const walletTea = createEconomyCoreWallet({ ...createEconomyState(), balance: 100 });
  const bridgeTea = createFoodPurchaseHandoff({ foodPlay: foodTea, wallet: walletTea });

  const teaErr = await bridgeTea.purchaseMilkTea({
    operationId: 'onchange-throw-tea',
    order: { drinkId: 'orchid-latte', size: 'large' }, // 20 元
    playerPos: nearTea(youlanShop),
  });
  assert.equal(teaErr.ok, false);
  assert.equal(teaErr.code, FOOD_HANDOFF_CODES.DELIVERY_FAILED_REFUNDED);
  assert.equal(teaErr.refunded, true);
  assert.equal(teaErr.netDeltaYuan, 0);
  assert.equal(walletTea.getBalance(), 100);
  assert.equal(walletTea.getState().ledger.length, 0);
  assert.equal(foodTea.getState().held, null);
  assert.equal(teaErr.held, null);

  // 2. 空手买夜市立即取餐，onChange 抛错 -> 余额恢复、票据清除、held 必须为 null
  const nmErr = await bridgeTea.purchaseNightMarket({
    operationId: 'onchange-throw-nm',
    order: { itemId: 'spicy-crayfish', portionId: 'half-jin', flavorId: 'garlic' }, // 48 元
    playerPos: nearNight,
  });
  assert.equal(nmErr.ok, false);
  assert.equal(nmErr.code, FOOD_HANDOFF_CODES.DELIVERY_FAILED_REFUNDED);
  assert.equal(nmErr.refunded, true);
  assert.equal(nmErr.netDeltaYuan, 0);
  assert.equal(walletTea.getBalance(), 100);
  assert.equal(walletTea.getState().ledger.length, 0);
  assert.equal(walletTea.getState().nightMarketTickets?.['night-market:onchange-throw-nm'], undefined);
  assert.equal(foodTea.getState().held, null);
  assert.equal(nmErr.held, null);

  // 3. 原先手里拿着已喝一口的奶茶，replace 购买夜市小吃时 onChange 抛错 -> 余额恢复且精准恢复原奶茶
  throwAllOnChange = false;
  const firstTea = await bridgeTea.purchaseMilkTea({
    operationId: 'prev-held-tea',
    order: { drinkId: 'dancong-lemon', size: 'medium' }, // 14 元，3 口
    playerPos: nearTea(orangeIsleShop),
  });
  assert.equal(firstTea.ok, true);
  await bridgeTea.consumeHeld(); // 喝掉 1 口，剩 2 口
  assert.equal(foodTea.getState().held.id, 'milk-tea');
  assert.equal(foodTea.getState().held.biteCount, 2);
  assert.equal(walletTea.getBalance(), 86);

  throwAllOnChange = true;
  const replaceFail = await bridgeTea.purchaseNightMarket({
    operationId: 'onchange-throw-replace-nm',
    order: { itemId: 'stinky-tofu', portionId: 'large' }, // 15 元
    playerPos: nearNight,
    onHandsFull: 'replace',
  });
  assert.equal(replaceFail.ok, false);
  assert.equal(replaceFail.code, FOOD_HANDOFF_CODES.DELIVERY_FAILED_REFUNDED);
  assert.equal(walletTea.getBalance(), 86);
  assert.equal(foodTea.getState().held.id, 'milk-tea');
  assert.equal(foodTea.getState().held.milkTea.drinkId, 'dancong-lemon');
  assert.equal(foodTea.getState().held.biteCount, 2);
  assert.equal(foodTea.getState().heldState, 'eating');

  // 4. 两段式夜市取餐时 onChange 抛错 -> 票据恢复 pending 且手里绝不残留臭豆腐
  throwAllOnChange = false;
  bridgeTea.interruptHeld('clear-before-two-step');
  assert.equal(foodTea.getState().held, null);

  const ticketIssued = await bridgeTea.purchaseNightMarket({
    operationId: 'onchange-two-step-tofu',
    order: { itemId: 'stinky-tofu', portionId: 'small' }, // 10 元
    immediatePickup: false,
    playerPos: nearNight,
  });
  assert.equal(ticketIssued.ok, true);
  assert.equal(walletTea.getBalance(), 76);

  throwAllOnChange = true;
  const pickupErr = await bridgeTea.pickupNightMarket({
    operationId: 'onchange-two-step-tofu',
    playerPos: nearNight,
  });
  assert.equal(pickupErr.ok, false);
  assert.equal(pickupErr.code, FOOD_HANDOFF_CODES.DELIVERY_FAILED_TICKET_RESTORED);
  assert.equal(walletTea.getState().nightMarketTickets['night-market:onchange-two-step-tofu'].status, 'pending');
  assert.equal(foodTea.getState().held, null);
});

test('不同 operationId 并发订单隔离：失败订单回滚仅撤销自身，绝不抹掉并发成功订单的扣款与账本', async () => {
  // 场景 1：同一 handoff 并发两笔不同 operationId（订单 A 交付失败回滚，订单 B 成功）
  const baseWallet = createEconomyCoreWallet({ ...createEconomyState(), balance: 200 });
  const foodPlay = createFoodPlay({
    onChange(state, event) {
      if (event.type === 'hold' && state.held?.milkTea?.drinkId === 'orchid-latte') {
        throw new Error('FAIL_ORDER_A_DELIVERY');
      }
    },
  });
  const handoff = createFoodPurchaseHandoff({ foodPlay, wallet: baseWallet });

  const [resA, resB] = await Promise.all([
    handoff.purchaseMilkTea({
      operationId: 'concurrent-fail-A',
      order: { drinkId: 'orchid-latte', size: 'medium' }, // 17 元，交付失败应回滚
      playerPos: nearTea(youlanShop),
    }),
    handoff.purchaseNightMarket({
      operationId: 'concurrent-ok-B',
      order: { itemId: 'stinky-tofu', portionId: 'large' }, // 15 元，应成功
      playerPos: nearNight,
    }),
  ]);

  assert.equal(resA.ok, false);
  assert.equal(resA.code, FOOD_HANDOFF_CODES.DELIVERY_FAILED_REFUNDED);
  assert.equal(resB.ok, true);
  assert.equal(resB.chargedYuan, 15);
  assert.equal(baseWallet.getBalance(), 185);
  assert.equal(foodPlay.getState().held?.id, 'stinky-tofu');
  assert.deepEqual(
    baseWallet.getState().ledger.map(entry => entry.meta.operationId),
    ['concurrent-ok-B'],
  );
  assert.equal(baseWallet.getState().ledger[0].balanceAfter, 185);
  assert.equal(Object.hasOwn(baseWallet.getState().operations, 'concurrent-fail-A'), false);
  assert.equal(Object.hasOwn(baseWallet.getState().operations, 'concurrent-ok-B'), true);
  assert.equal(baseWallet.getState().nightMarketTickets['night-market:concurrent-ok-B'].status, 'picked_up');

  // 场景 2：显式交错时序（A 先扣款 -> B 成功扣款落盘 -> A 交付失败执行 rollbackFood）
  // 验证 createEconomyCoreWallet.rollbackFood 是按单笔补偿，而非整库快照覆盖
  const sharedWallet = createEconomyCoreWallet({ ...createEconomyState(), balance: 200 });
  let releaseOrderA;
  const orderAGate = new Promise(resolve => { releaseOrderA = resolve; });
  let orderADebited;
  const orderADebitedReady = new Promise(resolve => { orderADebited = resolve; });

  const asyncWalletA = {
    getState: () => sharedWallet.getState(),
    getBalance: () => sharedWallet.getBalance(),
    async debitFood(args) {
      const res = sharedWallet.debitFood(args);
      orderADebited();
      await orderAGate; // 扣款后挂起，等订单 B 完成扣款再继续交付并触发回滚
      return res;
    },
    rollbackFood: token => sharedWallet.rollbackFood(token),
    advanceNightMarket: args => sharedWallet.advanceNightMarket(args),
    rollbackNightMarket: token => sharedWallet.rollbackNightMarket(token),
  };

  const failingFoodA = createFoodPlay({
    onChange(_state, event) {
      if (event.type === 'hold') throw new Error('LATE_DELIVERY_FAIL_A');
    },
  });
  const okFoodB = createFoodPlay();

  const bridgeA = createFoodPurchaseHandoff({ foodPlay: failingFoodA, wallet: asyncWalletA });
  const bridgeB = createFoodPurchaseHandoff({ foodPlay: okFoodB, wallet: sharedWallet });

  const promiseA = bridgeA.purchaseMilkTea({
    operationId: 'interleaved-fail-A',
    order: { drinkId: 'berry-cheese', size: 'medium' }, // 20 元
    playerPos: nearTea(poziSweetsShop),
  });

  await orderADebitedReady;
  assert.equal(sharedWallet.getBalance(), 180);

  // 在 A 尚未回滚时，订单 B 并发完成扣款与交付（48 元）
  const interleavedB = await bridgeB.purchaseNightMarket({
    operationId: 'interleaved-ok-B',
    order: { itemId: 'spicy-crayfish', portionId: 'half-jin', flavorId: 'braised' }, // 48 元
    playerPos: nearNight,
  });
  assert.equal(interleavedB.ok, true);
  assert.equal(sharedWallet.getBalance(), 132);

  // 放行订单 A：交付抛错并触发 rollbackFood
  releaseOrderA();
  const interleavedA = await promiseA;
  assert.equal(interleavedA.ok, false);
  assert.equal(interleavedA.code, FOOD_HANDOFF_CODES.DELIVERY_FAILED_REFUNDED);
  assert.equal(interleavedA.rolledBack, true);
  assert.equal(failingFoodA.getState().held, null);

  // 关键断言：订单 A 的 20 元退回，订单 B 的 48 元扣款、账本与票据完整保留
  assert.equal(sharedWallet.getBalance(), 152);
  const state = sharedWallet.getState();
  assert.deepEqual(
    state.ledger.map(entry => ({ op: entry.meta.operationId, amount: entry.amount, balanceAfter: entry.balanceAfter })),
    [{ op: 'interleaved-ok-B', amount: -48, balanceAfter: 152 }],
  );
  assert.equal(Object.hasOwn(state.operations, 'interleaved-fail-A'), false);
  assert.equal(Object.hasOwn(state.operations, 'interleaved-ok-B'), true);
  assert.equal(Object.hasOwn(state.receipts.operations, 'interleaved-fail-A'), false);
  assert.equal(Object.hasOwn(state.receipts.operations, 'interleaved-ok-B'), true);
  assert.equal(state.nightMarketTickets['night-market:interleaved-ok-B'].status, 'picked_up');
  assert.equal(okFoodB.getState().held?.id, 'spicy-crayfish');
});

test('夜市趁热吃回归：await consumeHeld 校验成败并在最后一口传递 ticketResult 与消费效果', async () => {
  const appSource = await readFile(new URL('../src/app.mjs', import.meta.url), 'utf8');
  const fnMatch = appSource.match(/async function completeNightMarketPickup\([\s\S]*?\n\}/);
  assert.ok(fnMatch, 'src/app.mjs should define completeNightMarketPickup');
  const fnBody = fnMatch[0];
  assert.match(fnBody, /await\s+handoff\.consumeHeld\s*\(/);
  assert.doesNotMatch(fnBody, /(?<!await\s)handoff\.consumeHeld\s*\(/);
  assert.match(fnBody, /!consumeResult\?\.ok/);
  assert.match(fnBody, /ticketResult/);
  assert.match(appSource, /if\(action==='night-eat'\)\{[\s\S]*?completeNightMarketPickup\('eat',value\)\.catch\(/);

  // 端到端验证异步钱包下的最后一口 ticketResult / effects 传递与失败不误报
  const baseWallet = createEconomyCoreWallet({ ...createEconomyState(), balance: 100 });
  const foodPlay = createFoodPlay();
  let failEatAdvance = false;
  const asyncWallet = {
    getState: () => baseWallet.getState(),
    getBalance: () => baseWallet.getBalance(),
    debitFood: args => baseWallet.debitFood(args),
    rollbackFood: token => baseWallet.rollbackFood(token),
    rollbackNightMarket: token => baseWallet.rollbackNightMarket(token),
    async advanceNightMarket(args) {
      await Promise.resolve();
      if (args.action === 'eat' && failEatAdvance) {
        return { ok: false, code: 'NIGHT_MARKET_NOT_HELD', effects: [], snapshot: baseWallet.getState() };
      }
      return baseWallet.advanceNightMarket(args);
    },
  };
  const handoff = createFoodPurchaseHandoff({ foodPlay, wallet: asyncWallet });

  const issued = await handoff.purchaseNightMarket({
    operationId: 'nm-hot-eat-1',
    order: { itemId: 'stinky-tofu', portionId: 'small' },
    immediatePickup: false,
    playerPos: nearNight,
  });
  assert.equal(issued.ok, true);

  // 第 1 口（含取餐）：未吃完，ticketResult 为 null
  const p1 = await handoff.pickupNightMarket({ operationId: 'nm-hot-eat-1', playerPos: nearNight });
  assert.equal(p1.ok, true);
  const b1 = await handoff.consumeHeld();
  assert.equal(b1.ok, true);
  assert.equal(b1.finished, false);
  assert.equal(b1.ticketResult, null);

  // 第 2 口：仍未吃完
  const b2 = await handoff.consumeHeld();
  assert.equal(b2.ok, true);
  assert.equal(b2.finished, false);
  assert.equal(b2.ticketResult, null);

  // 第 3 口（最后一口）：必须等待 ticketResult 完成且携带 night-market-food 消费效果
  const b3 = await handoff.consumeHeld();
  assert.equal(b3.ok, true);
  assert.equal(b3.finished, true);
  assert.equal(b3.ticketResult?.ok, true);
  assert.equal(b3.ticketResult?.ticket?.status, 'eaten');
  assert.ok(b3.ticketResult?.effects?.some(item => item.type === 'night-market-food'));

  // 空手再次 consumeHeld 必须失败，不可误报成功
  const emptyConsume = await handoff.consumeHeld();
  assert.equal(emptyConsume.ok, false);
  assert.equal(emptyConsume.code, FOOD_HANDOFF_CODES.NO_HELD_FOOD);

  // 最后一口核销票据失败时 ticketResult.ok === false 必须显式暴露
  const issued2 = await handoff.purchaseNightMarket({
    operationId: 'nm-hot-eat-fail',
    order: { itemId: 'sugar-oil-baba', portionId: 'three' },
    immediatePickup: true,
    playerPos: nearNight,
  });
  assert.equal(issued2.ok, true);
  await handoff.consumeHeld();
  await handoff.consumeHeld();
  failEatAdvance = true;
  const lastFail = await handoff.consumeHeld();
  assert.equal(lastFail.finished, true);
  assert.equal(lastFail.ticketResult?.ok, false);
  assert.equal(lastFail.ticketResult?.code, 'NIGHT_MARKET_NOT_HELD');
});

test('交付桥模块遵守零灯光零帧循环与反游客红线', async () => {
  const source = await readFile(new URL('../src/food-purchase-handoff.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\bPointLight\b|\brequestAnimationFrame\b|backdrop-filter/);
  assert.doesNotMatch(source, /打卡|明信片|印章|摆拍|教程|新手引导|签到|体力/);
});

test('WP13-04 回归：收起手持物解锁 HANDS_FULL 再买奶茶、保留并恢复夜市票据逐口核销', async () => {
  const wallet = createEconomyCoreWallet({ ...createEconomyState(), balance: 200 });
  const foodPlay = createFoodPlay();
  const handoff = createFoodPurchaseHandoff({
    foodPlay,
    wallet,
    isHandsFull: () => Boolean(foodPlay.getState().held),
  });

  // 1. 购买并取餐口味虾（48 元，3 步）
  const issued = await handoff.purchaseNightMarket({
    operationId: 'wp13-stow-crayfish',
    order: { itemId: 'spicy-crayfish', portionId: 'half-jin', flavorId: 'shiso-spicy' },
    immediatePickup: false,
    playerPos: nearNight,
  });
  assert.equal(issued.ok, true);
  const picked = await handoff.pickupNightMarket({ operationId: 'wp13-stow-crayfish', playerPos: nearNight });
  assert.equal(picked.ok, true);
  assert.equal(foodPlay.getState().held?.id, 'spicy-crayfish');
  assert.equal(foodPlay.getState().held?.biteCount, 3);

  // 2. 第 1 步剥虾壳（剩余 2 步，票据仍为 picked_up）
  const step1 = await handoff.consumeHeld();
  assert.equal(step1.ok, true);
  assert.equal(step1.finished, false);
  assert.equal(step1.remainingBites, 2);
  assert.equal(step1.stepKind, 'peel');
  assert.equal(step1.nextAction?.zh, '吃虾肉');
  assert.equal(wallet.getState().nightMarketTickets['night-market:wp13-stow-crayfish'].status, 'picked_up');

  // 3. 收起手持物：foodPlay.held 立即清空，票据保持 picked_up 不丢失不静默销票
  const stowed = handoff.stowHeld();
  assert.equal(stowed.ok, true);
  assert.equal(stowed.ticketPreserved, true);
  assert.equal(foodPlay.getState().held, null);
  assert.equal(foodPlay.getState().heldState, 'stowed');
  assert.equal(wallet.getState().nightMarketTickets['night-market:wp13-stow-crayfish'].status, 'picked_up');

  // 4. 收起后再买奶茶不再触发 HANDS_FULL 死锁
  const teaBuy = await handoff.purchaseMilkTea({
    operationId: 'wp13-tea-after-stow',
    order: { drinkId: 'orchid-latte', size: 'medium' },
    playerPos: nearTea(youlanShop),
  });
  assert.equal(teaBuy.ok, true);
  assert.equal(foodPlay.getState().held?.id, 'milk-tea');

  // 持有奶茶时尝试恢复夜市票据应拒绝（HANDS_FULL）
  const resumeWhileHoldingTea = await handoff.pickupNightMarket({
    operationId: 'wp13-stow-crayfish',
    playerPos: nearNight,
  });
  assert.equal(resumeWhileHoldingTea.ok, false);
  assert.equal(resumeWhileHoldingTea.code, FOOD_HANDOFF_CODES.HANDS_FULL);

  // 喝完奶茶清空双手（不误销夜市票据）
  while (foodPlay.getState().held) {
    const sip = await handoff.consumeHeld();
    assert.equal(sip.ok, true);
  }
  assert.equal(wallet.getState().nightMarketTickets['night-market:wp13-stow-crayfish'].status, 'picked_up');

  // 5. 恢复收起的夜市口味虾：保留剩余 2 步并逐口核销为 eaten
  const resumed = await handoff.pickupNightMarket({
    operationId: 'wp13-stow-crayfish',
    playerPos: nearNight,
  });
  assert.equal(resumed.ok, true);
  assert.equal(resumed.resumed, true);
  assert.equal(foodPlay.getState().held?.id, 'spicy-crayfish');
  assert.equal(foodPlay.getState().held?.biteCount, 2);

  const step2 = await handoff.consumeHeld();
  assert.equal(step2.ok, true);
  assert.equal(step2.finished, false);
  assert.equal(step2.remainingBites, 1);
  assert.equal(step2.stepKind, 'eat');
  assert.equal(step2.nextAction?.zh, '擦擦手');

  const step3 = await handoff.consumeHeld();
  assert.equal(step3.ok, true);
  assert.equal(step3.finished, true);
  assert.equal(step3.remainingBites, 0);
  assert.equal(step3.stepKind, 'cleanup');
  assert.equal(step3.ticketResult?.ok, true);
  assert.equal(step3.ticketResult?.ticket?.status, 'eaten');
  assert.equal(wallet.getState().nightMarketHeldTicketId, null);
  assert.equal(foodPlay.getState().held, null);
});

test('WP13-04 回归：world.mjs stow 同步 foodPlay.stow，app.mjs 消除双按钮并接入米粉堂食 3D 碗嗦粉', async () => {
  const [worldSource, appSource] = await Promise.all([
    readFile(new URL('../src/world.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../src/app.mjs', import.meta.url), 'utf8'),
  ]);

  // 断点 2：world.mjs stow 必须同步 foodPlay.stow() 且 restore 恢复 3D 表现
  assert.match(worldSource, /if\(action==='stow'&&\(streetHeld\|\|foodPlay\.getState\(\)\.held\)\)\{[\s\S]*?foodPlay\.stow\(\)/);
  assert.match(worldSource, /if\(\(event\.type==='hold'\|\|event\.type==='restore'\)&&state\.held\)\{/);

  // 断点 1 & 3：app.mjs 持有食物时不并列输出 night-eat，且 bite 与 interact 统一走 consumeHeldFood()
  assert.match(appSource, /const holdingFood=state\.held\?\.kind==='food'\|\|Boolean\(state\.food\?\.held\);/);
  assert.match(appSource, /if\(heldTicket\?\.status==='picked_up'&&!state\.spot&&!holdingFood\)/);
  assert.match(appSource, /if\(action==='bite'\)\{[\s\S]*?consumeHeldFood\(\)/);
  assert.match(appSource, /if\(state\?\.held\?\.kind==='food'\|\|Boolean\(getHeldFood\(\)\)\)\{[\s\S]*?return streetAction\('bite'\);/);

  // 断点 5：米粉店下单堂食扣款成功后接入 foodPlay.hold 生成 noodle-bowl 且检查 HANDS_FULL
  assert.match(appSource, /if\(!tea&&world\?\.foodPlay&&getHeldFood\(\)\)\{[\s\S]*?return economyResult\('HANDS_FULL'\);/);
  assert.match(appSource, /world\.foodPlay\.hold\(\{[\s\S]*?interactionKind:'food-noodles'[\s\S]*?id:'rice-noodles'/);

  // 米粉堂食手持 3D 碗多口嗦粉闭环验证
  const foodPlay = createFoodPlay();
  const wallet = createEconomyCoreWallet({ ...createEconomyState(), balance: 100 });
  const handoff = createFoodPurchaseHandoff({ foodPlay, wallet });
  const held = foodPlay.hold({
    interactionKind: 'food-noodles',
    id: 'rice-noodles',
    noodleStyle: 'round',
    selections: ['chili-pork'],
  });
  assert.equal(held, true);
  assert.equal(foodPlay.getState().held?.heldVisual, 'noodle-bowl');
  assert.equal(foodPlay.getState().held?.biteCount, 3);
  const s1 = await handoff.consumeHeld();
  assert.equal(s1.ok, true);
  assert.equal(s1.finished, false);
  assert.equal(s1.remainingBites, 2);
  assert.equal(s1.stepKind, 'slurp');
  const s2 = await handoff.consumeHeld();
  assert.equal(s2.ok, true);
  assert.equal(s2.remainingBites, 1);
  const s3 = await handoff.consumeHeld();
  assert.equal(s3.ok, true);
  assert.equal(s3.finished, true);
  assert.equal(s3.remainingBites, 0);
  assert.equal(foodPlay.getState().held, null);
});

test('WP13-04 异族返修回归：收起夜市小吃 → 买堂食米粉 → 嗦完 3 口米粉 → 再恢复夜市小吃吃完核销', async () => {
  const wallet = createEconomyCoreWallet({ ...createEconomyState(), balance: 200 });
  const foodPlay = createFoodPlay();
  const handoff = createFoodPurchaseHandoff({
    foodPlay,
    wallet,
    isHandsFull: () => Boolean(foodPlay.getState().held),
  });
  let syncCalls = 0;
  let actBiteCalls = 0;

  const stubNode = { hidden: true, style: {}, dataset: {}, children: [], options: [], setAttribute() {}, removeAttribute() {}, replaceChildren() {}, querySelector() { return stubNode; } };
  const harness = runInNewContext(appBody() + `
    foodHandoff = __handoff;
    foodHandoffWorld = __world;
    world = __world;
    scooterSession = { view: () => ({ snapshot: __wallet.getState() }) };
    nightMarketPosition = () => __nearNight;
    syncStreetPlay = () => { __onSync(); };
    Object.defineProperty(globalThis, '__syncPhoneEconomy', {
      value: () => { phoneEconomy = __wallet.getState(); },
    });
    phoneEconomy = __wallet.getState();
    ({ consumeHeldFood, syncPhoneEconomy: () => { phoneEconomy = __wallet.getState(); } });
  `, {
    ...i18n,
    __handoff: handoff,
    __wallet: wallet,
    __nearNight: nearNight,
    __onSync: () => { syncCalls += 1; },
    __world: {
      foodPlay,
      actStreetPlay(action) {
        if (action === 'bite') {
          actBiteCalls += 1;
          return foodPlay.bite();
        }
        return false;
      },
    },
    document: { getElementById: () => stubNode, createElement: () => stubNode, body: { classList: { add() {}, remove() {} } } },
    performance,
    economyCodes: { OK: 'OK', TRANSACTION_ABORTED: 'TRANSACTION_ABORTED' },
    economyResult: (code, snapshot = null, effects = []) => ({ ok: code === 'OK', code, snapshot, effects }),
    createPlaySession: () => ({ panel: null, started: true, photography: false, snapshot: () => ({ movement: true }) }),
    createDialoguePicker: () => null,
    createArrivalBannerTracker: () => ({ update() {} }),
    createUndergroundMapFocusState: () => ({}),
    RENTAL_SHOPS: [],
  });

  // 1. 购买并取餐夜市臭豆腐（3 步），吃第 1 口后收起（剩 2 口，票据保持 picked_up）
  const issued = await handoff.purchaseNightMarket({
    operationId: 'wp13-combo-tofu',
    order: { itemId: 'stinky-tofu', portionId: 'small' },
    immediatePickup: true,
    playerPos: nearNight,
  });
  assert.equal(issued.ok, true);
  harness.syncPhoneEconomy();
  const firstNightBite = await harness.consumeHeldFood();
  assert.equal(firstNightBite.ok, true);
  assert.equal(firstNightBite.remainingBites, 2);

  const stowed = handoff.stowHeld();
  assert.equal(stowed.ok, true);
  assert.equal(foodPlay.getState().held, null);
  harness.syncPhoneEconomy();
  assert.equal(wallet.getState().nightMarketTickets['night-market:wp13-combo-tofu'].status, 'picked_up');

  // 2. 购买堂食米粉（直接 foodPlay.hold()，无 activeOrder）
  const heldNoodles = foodPlay.hold({
    interactionKind: 'food-noodles',
    id: 'rice-noodles',
    noodleStyle: 'round',
    selections: ['chili-pork'],
  });
  assert.equal(heldNoodles, true);
  assert.equal(foodPlay.getState().held?.id, 'rice-noodles');
  assert.equal(foodPlay.getState().held?.biteCount, 3);
  assert.equal(handoff.getState().activeOrder, null);

  // 3. 连续嗦完 3 口米粉：必须优先消费当前手持米粉，绝不误走夜市恢复触发 HANDS_FULL
  for (let expectedRemaining = 2; expectedRemaining >= 0; expectedRemaining -= 1) {
    const slurp = await harness.consumeHeldFood();
    assert.equal(slurp.ok, true, `noodle slurp remaining=${expectedRemaining} must succeed`);
    assert.notEqual(slurp.code, FOOD_HANDOFF_CODES.HANDS_FULL);
    assert.equal(foodPlay.getState().held?.biteCount ?? 0, expectedRemaining);
  }
  assert.equal(actBiteCalls, 3);
  assert.equal(foodPlay.getState().held, null);
  assert.equal(wallet.getState().nightMarketTickets['night-market:wp13-combo-tofu'].status, 'picked_up');

  // 4. 空手后再触发 consumeHeldFood()：进入夜市恢复分支，恢复剩余 2 口并吃掉第 2 口
  harness.syncPhoneEconomy();
  const resumedEat = await harness.consumeHeldFood();
  assert.equal(resumedEat.ok, true);
  assert.equal(resumedEat.resumed, true);
  assert.equal(resumedEat.finished, false);
  assert.equal(resumedEat.remainingBites, 1);
  assert.equal(foodPlay.getState().held?.id, 'stinky-tofu');

  // 5. 最后一口吃掉并核销夜市票据为 eaten
  harness.syncPhoneEconomy();
  const finalEat = await harness.consumeHeldFood();
  assert.equal(finalEat.ok, true);
  assert.equal(finalEat.finished, true);
  assert.equal(finalEat.remainingBites, 0);
  assert.equal(finalEat.ticketResult?.ok, true);
  assert.equal(finalEat.ticketResult?.ticket?.status, 'eaten');
  assert.equal(wallet.getState().nightMarketHeldTicketId, null);
  assert.equal(foodPlay.getState().held, null);
  assert.ok(syncCalls >= 4);
});
