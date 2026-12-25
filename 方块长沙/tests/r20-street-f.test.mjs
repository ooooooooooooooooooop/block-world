import test from 'node:test';
import assert from 'node:assert/strict';
import { createEconomyUi } from '../src/economy-ui.mjs';
import { quoteMilkTeaOrder } from '../src/changsha-milktea.mjs';
import { quoteNightMarketOrder } from '../src/night-market.mjs';

function counter(balance = 50) {
  const calls = [], events = {}, section = {};
  const doc = { activeElement: null };
  const location = { atShop: true, foodShops: ['youlan'], atNightMarket: true };
  const prices = { delta: 0, expiresAt: Infinity };
  const panel = {
    addEventListener(type, listener) { events[type] = listener; },
    querySelector: selector => selector === '#city-food-counter' ? section : null,
    querySelectorAll: () => [],
    focus() { doc.activeElement = panel; },
  };
  const trigger = { focus() { doc.activeElement = trigger; } };
  const ui = createEconomyUi({
    doc, shopPanel: panel, getLocationContext: () => location,
    getPricingContext: () => ({ hour: 12, weather: 'clear' }),
    quoteTea(order) {
      const quote = quoteMilkTeaOrder(order);
      return { ...quote, amount: quote.amount + prices.delta, expiresAt: prices.expiresAt };
    },
    quoteSnack: order => ({ ...quoteNightMarketOrder(order), expiresAt: prices.expiresAt }),
    onNightMarketPickup: async () => ({ ok: true }),
    onFoodOrder(kind, order) { calls.push({ kind, order }); return { ok: true }; },
    onPurchase(order) { calls.push(order); return { ok: true }; },
  });
  ui.render({ balance, inventory: { 'rod-rental': 2, 'plain-bait-pack': 17 } });
  return { ui, calls, doc, panel, events, location, trigger, prices,
    pick(foodField, value) {
      events.change({ target: { dataset: { foodField }, value, checked: true } });
      return section.outerHTML;
    },
    buy: (kind = 'milk-tea') => ui.handleAction('buy-food', kind),
  };
}

test('R20 茶单展示分店、过敏原和实际配方，第四种小料不入单', async () => {
  const c = counter();
  c.ui.openTeaMenu();
  assert.match(c.panel.innerHTML, /五一广场.*湘韵茶铺/);
  assert.match(c.panel.innerHTML, /基价 17 长沙币\s+· 过敏信息 · 含乳制品、含坚果/);
  c.pick('size', 'large');
  c.pick('sweetness', 'seven');
  c.pick('ice', 'less');
  const html = c.pick('toppings', 'brown-pearl');
  assert.match(html, /v7-receipt-amount">22 长沙币/);
  c.pick('toppings', 'pecan');
  c.pick('toppings', 'crystal-boba');
  c.pick('toppings', 'fourth');
  assert.ok((await c.buy()).ok);
  const { order } = c.calls[0];
  assert.deepEqual(order.toppings, ['brown-pearl', 'pecan', 'crystal-boba']);
  assert.equal(order.anchorId, 'wuyi-tea');
  assert.equal(order.sweetness, 'seven');
  assert.equal(order.ice, 'less');
  assert.equal(order.pricingContext.hour, 12);
});

test('R20 价格变化和过期均先更新报价，二次确认才交单，未知店拒绝', async () => {
  const c = counter();
  c.ui.openTeaMenu();
  c.prices.delta = 1;
  assert.equal((await c.buy()).code, 'quote_changed');
  assert.match(c.panel.innerHTML, /价格已更新/);
  assert.equal(c.calls.length, 0);
  await c.buy();
  assert.equal(c.calls[0].order.expectedAmount, 18);
  c.prices.expiresAt = 1;
  c.ui.render();
  c.prices.expiresAt = Infinity;
  assert.equal((await c.buy()).code, 'quote_changed');
  assert.equal(c.calls.length, 1);
  await c.buy();
  c.ui.openTeaMenu('unknown-branch');
  assert.equal((await c.buy()).code, 'OUT_OF_SHOP_RANGE');
  assert.equal(c.calls.length, 2);
});

test('R20 臭豆腐与粑粑分摊，按当前菜品逐项出票，离摊不交单', async () => {
  const c = counter();
  await c.ui.handleAction('open-food', 'night-market');
  assert.match(c.panel.innerHTML, /糖油粑粑 3 颗 6 长沙币.*6 片 10 长沙币.*10 片 15 长沙币/);
  c.pick('portionId', 'large');
  c.pick('spiceId', 'medium');
  c.pick('extras', 'garlic-broth');
  const html = c.pick('share', 'sugar-oil-baba');
  assert.match(html, /本次支付.*中辣.*灌汤蒜水.*15 长沙币.*另付.*糖油粑粑.*6 长沙币/);
  assert.match(html, /拼单合计 21 长沙币/);
  c.location.atNightMarket = false;
  assert.equal((await c.buy('night-market')).code, 'OUT_OF_SHOP_RANGE');
  assert.equal(c.calls.length, 0);
  c.location.atNightMarket = true;
  await c.buy('night-market');
  await c.buy('night-market');
  assert.deepEqual(c.calls.map(({ order }) => order.expectedAmount), [15, 6]);
});

test('R20 普通饵整包与单份、租竿次数和买断；余额不足拦截三类交易', async () => {
  const c = counter(9);
  c.ui.open('shop');
  assert.match(c.panel.innerHTML, /首付 20 长沙币.*0\.50 元/);
  assert.match(c.panel.innerHTML, /普通鱼饵（20 份装）[\s\S]*?10 长沙币[\s\S]*?剩余 17 份 · 可用 17 竿/);
  assert.match(c.panel.innerHTML, /租一次 · 剩余 2 次/);
  assert.match(c.panel.innerHTML, /买断 · 可重复使用/);
  assert.equal((await c.ui.handleAction('purchase', 'rod-rental')).code, 'insufficient_funds');
  await c.ui.handleAction('open-food', 'night-market');
  assert.match(c.panel.innerHTML, /还差 1 长沙币/);
  assert.equal((await c.buy('night-market')).code, 'insufficient_funds');
  c.ui.openTeaMenu();
  assert.match(c.panel.innerHTML, /还差 7 长沙币/);
  assert.equal((await c.buy()).code, 'insufficient_funds');
  assert.equal(c.calls.length, 0);
});

test('R20 键盘退出及触屏关闭均还焦原入口，未提交不扣款', async () => {
  const c = counter();
  c.ui.openTeaMenu('wuyi-tea', c.trigger);
  c.pick('size', 'large');
  c.events.keydown({ key: 'Escape' });
  assert.equal(c.doc.activeElement, c.trigger);
  assert.equal((await c.buy()).ok, false);
  c.ui.open('shop', c.trigger);
  assert.equal(c.doc.activeElement, c.panel);
  c.events.click({ pointerType: 'touch', target: { closest: selector => selector === '[data-close]' } });
  assert.equal(c.doc.activeElement, c.trigger);
  assert.equal(c.calls.length, 0);
});
