import test from 'node:test';
import assert from 'node:assert/strict';
import { PRODUCTS, quoteSharedRideFee } from '../src/economy-catalog.mjs';
import { settlementOffer, formatCoins } from '../src/r17-offers.mjs';
import { createEconomyState, ECONOMY_CODES as C } from '../src/economy-core.mjs';
import { createEconomyUi, commitFoodOrder } from '../src/economy-ui.mjs';
import { MILK_TEA_BRANDS, quoteMilkTeaOrder } from '../src/changsha-milktea.mjs';
import { openEconomyStore } from '../src/economy-store.mjs';
import { indexedDBFixture } from './delivery-ledger.test.mjs';

test('R17 单车推荐与真实分段报价、商品目录一致', () => {
  assert.deepEqual([0, 1, 1800000, 1800001].map(ms => quoteSharedRideFee('shared-bike', ms)), [0, 2, 2, 4]);
  for (const balance of [1.5, 1.99, 2, 20]) {
    const offer = settlementOffer(balance, quoteSharedRideFee);
    assert.equal(offer.price, 2);
    assert.equal(offer.affordable, balance >= 2);
    assert.equal(offer.products.length, balance === 20 ? 1 : 0);
    for (const { id, price } of offer.products) {
      assert.equal(PRODUCTS[id].price, price);
      assert.ok(price > 0 && price <= balance);
    }
  }
  assert.equal(settlementOffer(20, () => null).affordable, false);
  const atWuyi = balance => settlementOffer(balance, quoteSharedRideFee, { shopId: 'wuyi-shop' });
  assert.equal(settlementOffer(10).products[0].price, 10);
  assert.deepEqual(atWuyi(10).products, []);
  assert.equal(atWuyi(11).products[0].price, 11);
  assert.equal(formatCoins(1.99), '1.99 长沙币');
});

test('R17 茶单选配、离柜重验、档案与双击扣款', async () => {
  const [shop] = MILK_TEA_BRANDS;
  const amount = quoteMilkTeaOrder({ drinkId: 'orchid-latte', toppings: ['pecan'] }).amount;
  const state = { ...createEconomyState(), balance: amount };
  const db = indexedDBFixture({ legacy: state });
  const store = openEconomyStore(db);
  const section = {};
  let change, calls = 0, nearby = true;
  const panel = {
    querySelector: selector => selector === '#city-food-counter' ? section : null,
    querySelectorAll: () => [],
    addEventListener(type, fn) { if (type === 'change') change = fn; },
  };
  const ui = createEconomyUi({
    shopPanel: panel,
    getLocationContext: () => ({ foodShops: nearby ? [shop.id] : [] }),
    onFoodOrder: (kind, order) => commitFoodOrder(store, {
      kind, order, operationId: 'tea-' + ++calls, playerPosition: () => shop,
    }, db.indexedDB),
  });
  const buy = () => ui.handleAction('buy-food', 'milk-tea');
  const disabled = /data-sku="milk-tea" disabled/;
  ui.render({ ...state, balance: amount - 0.01 });
  await ui.handleAction('open-food', 'milk-tea');
  assert.doesNotMatch(panel.innerHTML, disabled);
  change({ target: { dataset: { foodField: 'toppings' }, value: 'pecan', checked: true } });
  assert.match(section.outerHTML, disabled);
  assert.match(section.outerHTML, /还差 0\.01 长沙币/);
  assert.equal((await buy()).code, C.INSUFFICIENT_FUNDS);
  ui.render(state, { available: false });
  assert.match(panel.innerHTML, disabled);
  assert.equal((await buy()).code, C.DB_UNAVAILABLE);
  ui.render(state, { available: true });
  assert.doesNotMatch(panel.innerHTML, disabled);
  nearby = false;
  assert.equal((await buy()).code, 'OUT_OF_SHOP_RANGE');
  assert.match(panel.innerHTML, /请靠近所选茶铺柜台/);
  assert.equal(calls, 0);
  nearby = true;
  ui.render(state);
  const first = buy(), second = buy();
  assert.match(panel.innerHTML, /订单处理中/);
  assert.equal((await second).code, C.DUPLICATE_OPERATION);
  assert.equal((await first).snapshot.balance, 0);
  assert.equal(calls, 1);
  assert.equal(db.committed().ledger.length, 1);
});
