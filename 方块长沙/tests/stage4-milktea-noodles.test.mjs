import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import streetLife from '../data/street-life.json' with { type: 'json' };
import { buildMilkTeaFoodSpec, MILK_TEA_BRANDS, isNearMilkTeaShop, quoteMilkTeaOrder } from '../src/changsha-milktea.mjs';
import { createNoodleShopShift, isNearNoodleShop, NOODLE_SHOPS, NOODLE_STATIONS, quoteNoodleBowl } from '../src/noodle-shop.mjs';
import { commitFoodOrder, commitNoodleShiftPay, createEconomyUi } from '../src/economy-ui.mjs';
import { createEconomyState, ECONOMY_CODES as C } from '../src/economy-core.mjs';
import { openEconomyStore } from '../src/economy-store.mjs';
import { EN } from '../src/i18n-en.mjs';
import { setLocale } from '../src/i18n.mjs';
import { indexedDBFixture } from './delivery-ledger.test.mjs';

const [teaShop] = MILK_TEA_BRANDS;
const [noodleShop] = NOODLE_SHOPS;
const away = { x: 0, z: 0 };
const teaOrder = { drinkId: 'orchid-latte', size: 'large', sweetness: 'seven', ice: 'less',
  toppings: ['pecan', 'crystal-boba'] };
const fixture = (balance = 60) => indexedDBFixture({ legacy: { ...createEconomyState(), balance } });

test('three tea brands expose all twelve prices and their original street anchors', () => {
  assert.deepEqual(MILK_TEA_BRANDS.map(shop => Object.values(shop.drinks).map(drink => quoteMilkTeaOrder({ drinkId: drink.id }).amount)),
    [[17, 16, 18, 19], [14, 18, 15, 17], [16, 17, 12, 20]]);
  for (const shop of [...MILK_TEA_BRANDS, ...NOODLE_SHOPS]) {
    const anchor = streetLife.spots.find(({ id }) => id === shop.anchorId);
    assert.deepEqual([shop.x, shop.z, shop.estimated], [anchor.x, anchor.z, true]);
  }
  assert.equal(isNearMilkTeaShop(teaShop, teaShop.id), true);
  assert.equal(isNearMilkTeaShop(away, teaShop.id), false);
  assert.equal(quoteMilkTeaOrder({ ...teaOrder, pricingContext: { playerPos: away } }).code, 'OUT_OF_SHOP_RANGE');
  assert.equal(quoteMilkTeaOrder({ ...teaOrder, pricingContext: { shopId: 'pozi-sweets' } }).code, 'OUT_OF_SHOP_RANGE');
});

test('cup sizes and toppings add exact prices and display a full cup label', () => {
  const quote = quoteMilkTeaOrder(teaOrder);
  assert.equal(quote.amount, 25);
  assert.equal(quote.brandId, 'youlan');
  assert.equal(quote.brandName, '幽兰茶局');
  assert.equal(quote.drinkId, 'orchid-latte');
  assert.equal(quote.drinkName, '兰香拿铁');
  assert.equal(quote.size, 'large');
  assert.equal(quote.sweetness, 'seven');
  assert.equal(quote.ice, 'less');
  assert.deepEqual(quote.toppings, ['pecan', 'crystal-boba']);
  assert.equal(quote.cupLabel, '幽兰茶局·兰香拿铁（大杯 / 七分糖 / 少冰 / +碧根果碎+脆波波）');
  const spec = buildMilkTeaFoodSpec(quote);
  assert.equal(spec.ok, true);
  assert.equal(spec.interactionKind, 'food-milk-tea');
  assert.equal(spec.priceYuan, 25);
  assert.equal(spec.cupSize, 'large');
  assert.equal(spec.brandName, '幽兰茶局');
  assert.equal(spec.drinkName, '兰香拿铁');
  assert.deepEqual(spec.toppings, ['pecan', 'crystal-boba']);
  assert.equal(buildMilkTeaFoodSpec({ ...quote, priceYuan: 1 }).code, 'INVALID_FOOD_ORDER');
  assert.equal(quoteMilkTeaOrder({ ...teaOrder, size: 'bucket', toppings: ['pecan', 'crystal-boba', 'cheese-foam'] }).amount, 33);
  assert.equal(quoteMilkTeaOrder({ ...teaOrder, toppings: ['pecan', 'crystal-boba', 'cheese-foam', 'tea-jelly'] }).ok, false);
  assert.equal(quoteMilkTeaOrder({ ...teaOrder, toppings: ['pecan', 'pecan'] }).ok, false);
  assert.equal(quoteMilkTeaOrder({ drinkId: 'mulberry-slush', ice: 'hot' }).ok, false);
  assert.equal(quoteMilkTeaOrder({ ...teaOrder, ice: 'hot' }).effect.status, 'warm');
  assert.ok(quote.effect.walkSpeedBoost > 0 && quote.effect.durationSec > 30 && quote.effect.moodNote);
});

test('tea receipt is atomic, idempotent and publishes a drink effect only on commit', async () => {
  const db = fixture(30);
  const store = openEconomyStore(db);
  const input = { operationId: 'tea1', kind: 'milk-tea', order: teaOrder, playerPosition: () => teaShop };
  const debit = request => commitFoodOrder(store, { ...input, ...request }, db.indexedDB);
  assert.equal((await debit({ playerPosition: () => away })).code, 'OUT_OF_SHOP_RANGE');
  db.beforeCommit(tx => tx.abort());
  const aborted = await debit();
  assert.equal(aborted.code, C.TRANSACTION_ABORTED);
  assert.deepEqual(aborted.effects, []);
  assert.equal(db.committed().balance, 30);
  const [first, retry, second] = await Promise.all([debit(), debit(), debit({ operationId: 'tea2' })]);
  assert.equal(first.effects[0].type, 'prepared-food');
  assert.equal(first.effects[0].status, 'cool');
  assert.equal(first.snapshot.ledger.at(-1).amount, -25);
  assert.equal(first.snapshot.ledger.at(-1).meta.shopId, teaShop.id);
  assert.deepEqual(retry.effects, []);
  assert.equal(second.code, C.INSUFFICIENT_FUNDS);
  assert.equal(db.committed().balance, 5);
  assert.equal(db.committed().ledger.length, 1);
  store.close();
});

test('noodle menu prices, flat and round noodles, free sides and exact extras', () => {
  const mains = ['shredded-pork', 'chili-pork', 'spicy-beef', 'sour-gizzard', 'double-combo'];
  assert.deepEqual(mains.map(main => quoteNoodleBowl({ main }).amount), [12, 16, 20, 18, 24]);
  const sides = ['sour-beans', 'chopped-chili', 'scallion'];
  const bowl = quoteNoodleBowl({ noodle: 'round', sides, extras: ['fried-egg', 'braised-egg', 'tiger-pepper', 'dry-mix'] });
  assert.equal(bowl.amount, 22);
  assert.match(bowl.bowlLabel, /圆粉.*酸豆角.*剁椒.*煎蛋.*卤蛋.*虎皮青椒.*干捞拌粉/);
  assert.match(quoteNoodleBowl().bowlLabel, /长沙扁粉/);
  assert.equal(quoteNoodleBowl({ sides }).amount, 12);
  assert.equal(quoteNoodleBowl({ pricingContext: { playerPos: away } }).code, 'OUT_OF_SHOP_RANGE');
  assert.equal(isNearNoodleShop(noodleShop, noodleShop.id), true);
  assert.equal(isNearNoodleShop(noodleShop, 'taiping-noodles'), false);
  assert.ok(bowl.effect.staminaRecovery > quoteNoodleBowl().effect.staminaRecovery);
});

test('the diner receipt debits the personal wallet and grants satiety after commit', async () => {
  const db = fixture();
  const store = openEconomyStore(db);
  const result = await commitFoodOrder(store, {
    operationId: 'bowl1', kind: 'noodles', playerPosition: () => noodleShop,
    order: { main: 'double-combo', sides: ['chopped-chili'] },
  }, db.indexedDB);
  assert.equal(result.snapshot.balance, 36);
  assert.equal(result.effects[0].satiety, 100);
  assert.equal(db.committed().ledger.at(-1).amount, -24);
  store.close();
});

test('a solo shift enforces the station order and credits once even on retry', async () => {
  const db = fixture();
  const store = openEconomyStore(db);
  const shopId = NOODLE_SHOPS[1].id;
  const shift = createNoodleShopShift({ mode: 'solo', shopId, participants: ['self'] });
  const { order } = shift.spawnOrder(3);
  assert.equal(shift.advanceStep(order.id, 'serve', 'self').code, 'NOODLE_WRONG_STEP');
  const steps = NOODLE_STATIONS.map(station => shift.advanceStep(order.id, station, 'self'));
  assert.deepEqual(steps.map(result => result.order.nextStation), ['boil', 'top', 'serve', null]);
  const { event } = steps.at(-1);
  assert.equal(event.eventId, order.id);
  assert.equal(event.receipts.length, 1);
  const [receipt] = event.receipts;
  assert.deepEqual(receipt, { eventId: order.id, id: `${order.id}:self`, cityId: 'changsha',
    shopId, actorId: 'self', amount: 4, kind: 'noodle-shift', provenance: 'solo' });
  assert.equal(shift.advanceStep(order.id, 'serve', 'self').ok, false);
  db.beforeCommit(tx => tx.abort());
  assert.equal((await commitNoodleShiftPay(store, receipt, 'self')).code, C.TRANSACTION_ABORTED);
  assert.equal(db.committed().balance, 60);
  const [paid, retry] = await Promise.all([commitNoodleShiftPay(store, receipt, 'self'),
    commitNoodleShiftPay(store, structuredClone(receipt), 'self')]);
  assert.equal(paid.ok, true);
  assert.equal(retry.replayed, true);
  assert.equal(db.committed().balance, 64);
  assert.equal(db.committed().ledger.length, 1);
  store.close();
});

test('LAN co-op issues a single event with individual shares for the contributors', async t => {
  const dbB = fixture(), dbC = fixture(20);
  const storeB = openEconomyStore(dbB), storeC = openEconomyStore(dbC);
  t.after(() => { storeB.close(); storeC.close(); });
  const shift = createNoodleShopShift({ mode: 'lan-coop', participants: ['a', 'b', 'c'] });
  const { order } = shift.spawnOrder(7);
  assert.equal(shift.lockStation('order', 'a').ok, true);
  assert.equal(shift.advanceStep(order.id, 'order', 'b').code, 'NOODLE_STATION_TAKEN');
  assert.equal(shift.releaseStation('order', 'b'), false);
  assert.equal(shift.removeParticipant('a'), true);
  assert.equal(shift.advanceStep(order.id, 'order', 'b').ok, true);
  assert.equal(shift.advanceStep(order.id, 'boil', 'outsider').code, 'NOODLE_ACTOR_REQUIRED');
  shift.advanceStep(order.id, 'boil', 'b');
  shift.advanceStep(order.id, 'top', 'b');
  const { event } = shift.advanceStep(order.id, 'serve', 'c');
  assert.equal(event.eventId, order.id);
  assert.deepEqual(event.receipts.map(({ actorId, amount }) => [actorId, amount]), [['b', 4], ['c', 1]]);
  assert.ok(event.receipts.every(receipt => receipt.eventId === event.eventId && receipt.provenance === 'coop'));
  assert.equal(shift.advanceStep(order.id, 'serve', 'c').ok, false);
  const [payB, payC] = event.receipts;
  for (const receipt of [event, payC, { ...payB, amount: 5 }, { ...payB, receipts: event.receipts }]) {
    assert.equal((await commitNoodleShiftPay(storeB, receipt, 'b')).code, C.INVALID_OUTCOME);
  }
  assert.equal((await commitNoodleShiftPay(storeB, payB, 'a')).code, C.INVALID_OUTCOME);
  assert.equal((await commitNoodleShiftPay(storeB, payB, 'b')).snapshot.balance, 64);
  assert.equal((await commitNoodleShiftPay(storeC, payC, 'c')).snapshot.balance, 21);
  assert.equal((await commitNoodleShiftPay(storeB, { ...payB, amount: 3 }, 'b')).code, C.DUPLICATE_OPERATION);
  assert.equal(dbB.committed().ledger.length, 1);
  assert.equal(dbC.committed().ledger.length, 1);
});

test('shop UI exposes both menus and renders original menu labels in English', async () => {
  const panel = { innerHTML: '', querySelector: () => null };
  const ui = createEconomyUi({ shopPanel: panel, onFoodOrder: () => {}, onNoodleShift: () => {} });
  ui.render(createEconomyState());
  assert.match(panel.innerHTML, /长沙茶饮定制.*坡子街米粉铺/);
  try {
    setLocale('en');
    await ui.handleAction('open-food', 'milk-tea');
    assert.match(panel.innerHTML, /Orchid Tea House/);
    assert.match(panel.innerHTML, /Crushed Pecans/);
    await ui.handleAction('open-food', 'noodles');
    assert.match(panel.innerHTML, /Pickled Long Beans/);
    assert.match(panel.innerHTML, /Start Solo Shift/);
    assert.match(panel.innerHTML, /LAN Co-op/);
    assert.doesNotMatch(quoteNoodleBowl().label(name => EN[name] ?? name), /\p{Script=Han}/u);
    const dictionary = await readFile(new URL('../src/i18n-en.mjs', import.meta.url), 'utf8');
    const keys = [...dictionary.matchAll(/^  "([^"]+)":/gm)].map(match => match[1]);
    assert.equal(new Set(keys).size, keys.length);
    assert.ok(Object.values(EN).every(value => !/\p{Script=Han}/u.test(value)));
  } finally { setLocale('zh-CN'); }
});

test('new modules add neither lights nor frame loops', async () => {
  for (const path of ['changsha-milktea.mjs', 'noodle-shop.mjs', 'economy-ui.mjs']) {
    const source = await readFile(new URL('../src/' + path, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /\bPointLight\b|\brequestAnimationFrame\b|backdrop-filter/);
  }
});
