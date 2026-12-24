import test from 'node:test';
import assert from 'node:assert/strict';
import { createEconomyUi } from '../src/economy-ui.mjs';
import { createEconomyState, ECONOMY_CODES as C } from '../src/economy-core.mjs';
import { MILK_TEA_BRANDS } from '../src/changsha-milktea.mjs';
import { createFoodPlay } from '../src/food-play.mjs';
import { createEconomyCoreWallet, createFoodPurchaseHandoff } from '../src/food-purchase-handoff.mjs';

function counter(balance) {
  const wallet = createEconomyCoreWallet({ ...createEconomyState(), balance });
  const events = [];
  const foodPlay = createFoodPlay({ onChange: (_, event) => events.push(event) });
  const handoff = createFoodPurchaseHandoff({ wallet, foodPlay });
  let change, calls = 0;
  const section = {};
  const panel = {
    querySelector: selector => selector === '#city-food-counter' ? section : null,
    querySelectorAll: () => [],
    addEventListener(type, fn) { if (type === 'change') change = fn; },
  };
  const ui = createEconomyUi({
    shopPanel: panel,
    getLocationContext: () => ({ foodShops: ['youlan'], atNightMarket: false }),
    onNightMarketPickup() {},
    onFoodOrder: async (kind, order) => {
      const result = await handoff.purchaseMilkTea({
        operationId: 'tea-' + ++calls, order, playerPos: MILK_TEA_BRANDS[0],
      });
      return { ...result, snapshot: wallet.getState() };
    },
  });
  ui.render(wallet.getState());
  return { ui, panel, wallet, foodPlay, handoff, events, calls: () => calls,
    buy: () => ui.handleAction('buy-food', 'milk-tea'),
    pick(foodField, value) {
      change({ target: { dataset: { foodField }, value, checked: true } });
      return section.outerHTML;
    },
  };
}

test('R18 五一柜台按真实差额报价，余额不足不交单', async () => {
  for (const balance of [0, 8, 15, 15.99]) {
    const c = counter(balance);
    c.ui.openTeaMenu();
    assert.match(c.panel.innerHTML, /最低价 16 长沙币/);
    assert.ok(c.panel.innerHTML.includes('还差 ' + Number((16 - balance).toFixed(2)) + ' 长沙币'));
    assert.equal((await c.buy()).code, C.INSUFFICIENT_FUNDS);
    assert.equal(c.calls(), 0);
    assert.equal(c.wallet.getBalance(), balance);
    assert.equal(c.foodPlay.getState().held, null);
  }
});

test('R18 两入口 16 元乌龙、17 元兰香，双击只扣一杯，第一口有反馈', async () => {
  for (const balance of [16, 17]) {
    const c = counter(balance);
    if (balance === 16) c.ui.openTeaMenu();
    else await c.ui.handleAction('open-food', 'milk-tea');
    assert.equal(c.calls(), 0);
    const first = c.buy();
    assert.equal((await c.buy()).code, C.DUPLICATE_OPERATION);
    assert.equal((await first).chargedYuan, balance);
    assert.equal(c.calls(), 1);
    assert.equal(c.wallet.getBalance(), 0);
    assert.equal(c.wallet.getState().ledger.length, 1);
    const { held } = c.foodPlay.getState();
    assert.equal(held.heldVisual, 'tea-cup');
    assert.equal(held.milkTea.drinkId, balance === 16 ? 'oolong-milk' : 'orchid-latte');
    assert.equal((await c.handoff.consumeHeld()).remainingBites, 2);
    assert.ok(c.events.at(-1).bubble.zh.length > 0);
  }
});

test('R18 切店计入大杯与碧根果，刷新不改手选，热饮排除冰镇绿豆沙', async () => {
  const c = counter(22);
  await c.ui.handleAction('open-food', 'milk-tea');
  c.pick('size', 'large');
  c.pick('toppings', 'pecan');
  c.pick('shopId', 'pozi-sweets');
  assert.match(c.pick('shopId', 'youlan'), /value="oolong-milk" checked/);
  c.pick('drinkId', 'orchid-latte');
  c.ui.render({ ...c.wallet.getState(), balance: 16 });
  assert.match(c.panel.innerHTML, /value="orchid-latte" checked/);
  assert.match(c.panel.innerHTML, /还差 7 长沙币/);
  c.pick('ice', 'hot');
  assert.match(c.pick('shopId', 'pozi-sweets'), /value="brown-sugar-mochi" checked/);
  c.pick('ice', 'normal');
  c.ui.openTeaMenu('pozi-tofu');
  assert.match(c.panel.innerHTML, /value="mung-bean-milk" checked/);
});

test('R18 坡子街两份小吃同时可见，离摊仍禁止下单', async () => {
  const c = counter(10);
  await c.ui.handleAction('open-food', 'night-market');
  assert.match(c.panel.innerHTML, /糖油粑粑 3 颗 6 长沙币 .*臭豆腐 小份 6 片 10 长沙币/);
  assert.match(c.panel.innerHTML, /data-sku="night-market" disabled/);
});
