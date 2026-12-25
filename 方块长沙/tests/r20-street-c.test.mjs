import test from 'node:test';
import assert from 'node:assert/strict';
import streetLife from '../data/street-life.json' with { type: 'json' };
import {
  MILK_TEA_BRANDS, buildDrinkOrderTicket, buildMilkTeaFoodSpec, canPickupMilkTea,
  evaluateSipExperience, isNearMilkTeaShop, quoteMilkTeaOrder, resolveMilkTeaShop,
} from '../src/changsha-milktea.mjs';
import { createFoodPlay } from '../src/food-play.mjs';
import { createEconomyCoreWallet, createFoodPurchaseHandoff } from '../src/food-purchase-handoff.mjs';

const original = MILK_TEA_BRANDS[0];
const order = { drinkId: 'orchid-latte', size: 'large', toppings: ['brown-pearl'], sweetness: 'half', ice: 'less' };

// Synthetic counters exist only in this test process. Two share a pickup radius.
function fixture(t) {
  const spots = ['test-tea-a', 'test-tea-b', 'test-lemon'].map((id, i) => ({
    id, kind: 'tea', label: '模拟茶亭' + i, district: '模拟街区',
    serviceId: i === 2 ? 'orange-isle' : 'youlan', x: original.x + 100 + i, z: original.z,
  }));
  const start = streetLife.spots.length;
  streetLife.spots.push(...spots);
  t.after(() => streetLife.spots.splice(start, spots.length));
  return spots;
}

test('R20 C 旧档只认旧锚点，未知、错品牌、冲突分店均不回退', t => {
  const [a, b, lemon] = fixture(t);
  const old = { ...order, shopId: original.id };
  assert.equal(buildMilkTeaFoodSpec(old).branchId, original.anchorId);
  assert.ok(canPickupMilkTea(old, original.anchorId, original));
  assert.equal(canPickupMilkTea(old, a.id, a), false);
  assert.equal(resolveMilkTeaShop(a.id).x, a.x);
  assert.equal(isNearMilkTeaShop(original, a.id), false);
  assert.equal(isNearMilkTeaShop(a, original.id), false);
  assert.equal(isNearMilkTeaShop(a, original.id, a.id), true);
  assert.equal(quoteMilkTeaOrder({ drinkId: 'dancong-lemon', branchId: lemon.id }).shopId, lemon.id);
  for (const fields of [{ shopId: 'missing' }, { branchId: 'missing' }, { branchId: null },
    { anchorId: lemon.id }, { branchId: a.id, pricingContext: { branchId: b.id } },
    { branchId: a.id, pricingContext: { playerPos: original } }]) {
    assert.equal(quoteMilkTeaOrder({ ...order, ...fields }).code, 'OUT_OF_SHOP_RANGE');
  }
  assert.equal(buildDrinkOrderTicket({ ...order, branchId: 'missing' }).ok, false);
});

test('R20 C 同半径也不可跨店取杯，杯签、票据与余量保留配方', t => {
  const [a, b] = fixture(t);
  const quote = quoteMilkTeaOrder({ ...order, shopId: original.id, branchId: a.id, pricingContext: { playerPos: a } });
  const spec = buildMilkTeaFoodSpec(JSON.parse(JSON.stringify(quote)));
  assert.equal(spec.shopId, a.id);
  assert.equal(spec.brandId, original.id);
  assert.ok(canPickupMilkTea(spec, a.id, a));
  assert.equal(canPickupMilkTea(spec, b.id, a), false);
  assert.equal(canPickupMilkTea(spec, a.id, original), false);
  assert.equal(canPickupMilkTea(spec, original.anchorId, original), false);
  assert.match(spec.cupLabel, /模拟茶亭0.*兰香拿铁.*大杯.*半糖.*少冰.*黑糖珍珠/);
  const ticket = buildDrinkOrderTicket(spec);
  assert.equal(ticket.branchId, a.id);
  assert.match(ticket.storeTitle, /模拟茶亭0/);
  assert.deepEqual([1, 2, 6].map(sipIndex => evaluateSipExperience({ drink: spec, sipIndex }).remainingLabel),
    ['剩余 5/6 口', '剩余 4/6 口', '剩余 0/6 口']);
});

test('R20 C 目录原价、过敏信息、三种上限和同价换料复核', () => {
  const pricingContext = { weather: 'rain', timeBand: 'night' };
  const quote = quoteMilkTeaOrder({ ...order, pricingContext });
  const { base, size, toppings, total, marketStatus } = quote.priceBreakdown;
  assert.deepEqual([base, size, toppings[0].price, total, quote.amount, marketStatus], [17, 3, 2, 22, 22, '未核市价']);
  assert.deepEqual(quote.allergenNotes, ['含乳制品', '含坚果']);
  assert.deepEqual(buildMilkTeaFoodSpec(quote).effect, quote.effect);
  for (const change of [{ toppings: ['tea-jelly'] }, { pricingContext: { weather: 'hot' } }, { sweetness: 'zero' }]) {
    assert.deepEqual(buildMilkTeaFoodSpec({ ...quote, ...change }),
      { ok: false, code: 'STALE_QUOTE', requiresConfirmation: true });
  }
  const three = ['pecan', 'cheese-foam', 'tea-jelly'];
  const fruit = quoteMilkTeaOrder({ drinkId: 'dancong-lemon', toppings: three });
  assert.deepEqual(fruit.allergenNotes, ['含乳制品', '含坚果']);
  for (const toppings of [[...three, 'brown-pearl'], ['pecan', 'pecan']]) {
    assert.equal(quoteMilkTeaOrder({ ...order, toppings }).ok, false);
  }
});

test('R20 C 真实钱包取消、过期和离柜零扣款，确认后重放只交付一次', async t => {
  const [a] = fixture(t);
  const wallet = createEconomyCoreWallet({ balance: 50 });
  const foodPlay = createFoodPlay();
  const handoff = createFoodPurchaseHandoff({ wallet, foodPlay });
  const quote = quoteMilkTeaOrder({ ...order, branchId: a.id, pricingContext: { weather: 'rain' } });
  const input = { operationId: 'r20-tea', playerPos: a, order: { ...order, branchId: a.id,
    quoteKey: quote.quoteKey, quoteContext: quote.quoteContext } };
  assert.equal((await handoff.purchaseMilkTea({ ...input, cancelled: true })).code, 'PURCHASE_CANCELLED');
  assert.equal((await handoff.purchaseMilkTea({ ...input, playerPos: original })).code, 'OUT_OF_SHOP_RANGE');
  assert.equal((await handoff.purchaseMilkTea({ ...input, order: { ...input.order, size: 'medium' } })).code, 'STALE_QUOTE');
  assert.equal(wallet.getBalance(), 50);
  assert.equal(foodPlay.getState().held, null);
  const paid = await handoff.purchaseMilkTea(input);
  assert.ok(paid.ok, paid.code);
  assert.equal(paid.spec.branchId, a.id);
  assert.equal(wallet.getState().ledger.at(-1).meta.shopId, a.id);
  assert.ok((await handoff.purchaseMilkTea(input)).replayed);
  assert.equal(wallet.getBalance(), 28);
  assert.equal(wallet.getState().ledger.length, 1);
});
