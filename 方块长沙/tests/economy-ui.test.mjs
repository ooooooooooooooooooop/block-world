import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { ACTIVITIES, PRODUCTS, quoteProduct, quoteVehicleRental, SCOOTER_RENTAL_SKU, VEHICLE_PRODUCTS } from '../src/economy-catalog.mjs';
import {
  beginFishingCast, createEconomyState, ECONOMY_CODES, equip, equipVehiclePart, gift, keepCatch,
  purchase, releaseCatch, rentVehicle, selectFishingGear, sellCatch, settle, startTestDrive, tradeInVehicle, use,
} from '../src/economy-core.mjs';
import { createEconomyUi, formatEconomyError, VEHICLE_CATEGORY_LABELS } from '../src/economy-ui.mjs';
import { quoteCatch } from '../src/fish-market.mjs';
import { quoteNightMarketOrder } from '../src/night-market.mjs';
import { streetPlayControls } from '../src/game-hud.mjs';
import { DEFAULT_LOCALE, setLocale } from '../src/i18n.mjs';
import { SCOOTER_PERFORMANCE_PARTS } from '../src/scooter-contract.mjs';
import { requiresRentalShop } from '../src/rental-shop.mjs';
import { quoteVehicleTradeIn, VEHICLE_CATALOG, VEHICLE_CATEGORIES } from '../src/vehicle-contract.mjs';

const atStorefront = () => ({ atDealer: true, atShop: true, atFishMarket: true });

function gearFixture(inventory, fishingLoadout, commit) {
  const doc = makeMockDoc();
  const calls = [];
  let avatar = { nickname: '江边' };
  const ui = createEconomyUi({
    doc, getLocationContext: atStorefront, getAppearance: () => avatar,
    onSelectFishingGear: request => {
      calls.push(request);
      return commit ? commit(request) : selectFishingGear(ui.getState().snapshot, {
        ...request, requirePaidGear: true, operationId: 'gear-' + calls.length,
      });
    },
  });
  const state = { ...createEconomyState(), inventory, ...(fishingLoadout && { fishingLoadout }) };
  ui.render(state);
  ui.open('shop');
  return { ui, state, calls, html: () => doc.getElementById('shop-panel').innerHTML,
    changePlayer() { avatar = { nickname: '新角色' }; ui.render({ ...state }); } };
}

for (const rodSku of ['rod-rental', 'bamboo-rod']) {
  for (const baitFirst of [false, true]) {
    test(`paid gear pairs once: ${rodSku}, bait first ${baitFirst}`, async () => {
      const baitSku = 'plain-bait-pack';
      const { ui, state, calls, html } = gearFixture({ [rodSku]: 1, [baitSku]: 20 });
      const actions = [['select-rod', rodSku], ['select-bait', baitSku]];
      if (baitFirst) actions.reverse();
      const before = structuredClone(state);
      assert.equal((await ui.handleAction(...actions[0])).draft, true);
      ui.render(structuredClone(state));
      assert.match(html(), baitFirst ? /待配竿/ : /待配饵/);
      assert.doesNotMatch(html(), /is-equipped" data-sku="(?:rod-rental|bamboo-rod|plain-bait-pack)"/);
      assert.deepEqual(ui.getState().snapshot, before);
      assert.deepEqual(calls, []);
      assert.equal((await ui.handleAction(...actions[1])).ok, true);
      assert.deepEqual(calls, [{ rodSku, baitSku }]);
      const equipped = ui.getState().snapshot;
      assert.deepEqual(equipped.fishingLoadout, { rodSku, baitSku });
      assert.deepEqual(equipped.inventory, before.inventory);
      assert.equal(equipped.balance, before.balance);
      assert.doesNotMatch(html(), /待配[竿饵]/);
      const cast = beginFishingCast(equipped, { castId: 'first', requirePaidGear: true, ruleVersion: 2 });
      assert.equal(cast.ok, true);
      assert.equal(cast.snapshot.inventory[baitSku], 19);
      assert.equal(cast.snapshot.inventory[rodSku] ?? 0, rodSku === 'rod-rental' ? 0 : 1);
    });
  }
}

test('one piece, expired stock and default gear never commit a partial pair', async () => {
  const rodSku = 'rod-rental', baitSku = 'quick-bait';
  for (const rodOnly of [true, false]) {
    const { ui, calls, html } = gearFixture({ [rodOnly ? rodSku : baitSku]: 1 }, { rodSku, baitSku });
    await ui.handleAction(rodOnly ? 'select-rod' : 'select-bait', rodOnly ? rodSku : baitSku);
    assert.match(html(), rodOnly ? /待配饵/ : /待配竿/);
    assert.equal((await ui.handleAction(rodOnly ? 'select-bait' : 'select-rod', rodOnly ? baitSku : rodSku)).code,
      ECONOMY_CODES.INSUFFICIENT_STOCK);
    assert.equal((await ui.handleAction('select-rod', 'basic-rod')).code, ECONOMY_CODES.UNKNOWN_SKU);
    assert.equal((await ui.handleAction('select-bait', 'plain-bait')).code, ECONOMY_CODES.UNKNOWN_SKU);
    assert.deepEqual(calls, []);
  }
});

test('draft follows explicit choices, expires on panel close, player change or stock loss', async () => {
  const { ui, state, calls, html, changePlayer } = gearFixture({
    'bamboo-rod': 1, 'carbon-rod': 1, 'quick-bait': 1, 'plain-bait-pack': 20,
  });
  for (let n = 0; n < 3; n++) {
    await ui.handleAction('select-bait', 'quick-bait');
    ui.close();
    ui.open('shop');
    assert.doesNotMatch(html(), /待配竿/);
  }
  await ui.handleAction('select-rod', 'carbon-rod');
  changePlayer();
  await ui.handleAction('select-bait', 'quick-bait');
  ui.render({ ...state, inventory: { ...state.inventory, 'quick-bait': 0 } });
  await ui.handleAction('select-rod', 'bamboo-rod');
  await ui.handleAction('select-rod', 'carbon-rod');
  assert.deepEqual(calls, []);
  await ui.handleAction('select-bait', 'plain-bait-pack');
  await ui.handleAction('select-rod', 'bamboo-rod');
  ui.render({ ...ui.getState().snapshot, inventory: state.inventory });
  await ui.handleAction('select-bait', 'quick-bait');
  assert.deepEqual(calls, [
    { rodSku: 'carbon-rod', baitSku: 'plain-bait-pack' },
    { rodSku: 'bamboo-rod', baitSku: 'plain-bait-pack' },
    { rodSku: 'bamboo-rod', baitSku: 'quick-bait' },
  ]);
});

test('pending selection rejects repeats and failure restores latest stock without replacing gear', async () => {
  const { promise, resolve } = Promise.withResolvers();
  const pair = { rodSku: 'bamboo-rod', baitSku: 'plain-bait-pack' };
  const { ui, calls, state, html } = gearFixture({
    'bamboo-rod': 1, 'plain-bait-pack': 20, 'quick-bait': 1,
  }, pair, () => promise);
  const selecting = ui.handleAction('select-bait', 'quick-bait');
  assert.equal((await ui.handleAction('select-bait', 'quick-bait')).code, ECONOMY_CODES.DUPLICATE_OPERATION);
  const latest = { ...state, inventory: { ...state.inventory, 'quick-bait': 0 } };
  resolve({ ok: false, code: ECONOMY_CODES.INSUFFICIENT_STOCK, snapshot: latest });
  assert.equal((await selecting).ok, false);
  assert.deepEqual(ui.getState().snapshot, latest);
  assert.deepEqual(ui.getState().snapshot.fishingLoadout, pair);
  assert.doesNotMatch(html(), /data-economy-action="select-bait" data-sku="quick-bait"/);
  assert.equal(calls.length, 1);
});

test('old character response cannot equip a new character or erase their inventory', async () => {
  const { promise, resolve } = Promise.withResolvers();
  const { ui, state, changePlayer } = gearFixture({ 'bamboo-rod': 1, 'plain-bait-pack': 20 }, null, () => promise);
  await ui.handleAction('select-rod', 'bamboo-rod');
  const pending = ui.handleAction('select-bait', 'plain-bait-pack');
  changePlayer();
  const next = createEconomyState();
  ui.render(next);
  resolve(selectFishingGear(state, { requirePaidGear: true, rodSku: 'bamboo-rod',
    baitSku: 'plain-bait-pack', operationId: 'previous' }));
  await pending;
  assert.deepEqual(ui.getState().snapshot, next);
});

test('aborted first pair remains retryable with no automatic fallback to scarce bait', async () => {
  const { ui, calls, html, state } = gearFixture({
    'rod-rental': 1, 'plain-bait-pack': 20, 'large-fish-bait': 1,
  }, null, () => { throw Error('aborted'); });
  await ui.handleAction('select-rod', 'rod-rental');
  assert.equal((await ui.handleAction('select-bait', 'plain-bait-pack')).code, ECONOMY_CODES.TRANSACTION_ABORTED);
  assert.match(html(), /待配饵/);
  await ui.handleAction('select-bait', 'plain-bait-pack');
  assert.deepEqual(calls, Array(2).fill({ rodSku: 'rod-rental', baitSku: 'plain-bait-pack' }));
  assert.deepEqual(ui.getState().snapshot, state);
});

function makeMockElement(id) {
  const listeners = new Map();
  const attributes = new Map();
  const el = {
    id,
    hidden: true,
    innerHTML: '',
    textContent: '',
    focused: false,
    focus() {
      this.focused = true;
      if (this._doc) this._doc.activeElement = this;
    },
    setAttribute(name, value) {
      attributes.set(name, String(value));
    },
    getAttribute(name) {
      return attributes.get(name) ?? null;
    },
    addEventListener(type, fn, options) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
      options?.signal?.addEventListener?.('abort', () => listeners.get(type)?.delete(fn));
    },
    dispatch(type, event = {}) {
      for (const fn of listeners.get(type) ?? []) fn(event);
    },
    querySelectorAll() {
      return [];
    },
  };
  return el;
}

function makeMockDoc() {
  const listeners = new Map();
  const elements = new Map();
  const doc = {
    activeElement: null,
    getElementById(id) {
      if (!elements.has(id)) {
        const el = makeMockElement(id);
        el._doc = doc;
        elements.set(id, el);
      }
      return elements.get(id);
    },
    addEventListener(type, fn, options) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
      options?.signal?.addEventListener?.('abort', () => listeners.get(type)?.delete(fn));
    },
    dispatch(type, event = {}) {
      for (const fn of listeners.get(type) ?? []) fn(event);
    },
  };
  return doc;
}

test('economy-ui renders catalog products, activities, live wallet balance and empty inventory', () => {
  const doc = makeMockDoc();
  const ui = createEconomyUi({ doc });
  const initial = createEconomyState();
  ui.render(initial);

  assert.equal(doc.getElementById('wallet-balance').textContent, '0');
  assert.match(doc.getElementById('wallet-button').getAttribute('aria-label'), /0 长沙币/);

  const shopHtml = doc.getElementById('shop-panel').innerHTML;
  for (const [sku, item] of Object.entries(PRODUCTS)) {
    if (sku === 'basic-rod' || sku === 'plain-bait') continue;
    assert.match(shopHtml, new RegExp(`data-sku="${sku}"`), `missing sku ${sku}`);
    assert.ok(shopHtml.includes(item.name), `missing product name ${item.name}`);
  }
  assert.ok(shopHtml.includes(ACTIVITIES['street-stall-order'].name));
  assert.ok(!shopHtml.includes(ACTIVITIES['street-skill-challenge'].name));

  const invHtml = doc.getElementById('inventory-panel').innerHTML;
  assert.match(invHtml, /背包还是空的/);
  ui.dispose();
});

test('deferred panels keep the wallet live and open synchronously with current errors, locale and inventory', t => {
  const doc = makeMockDoc();
  const shop = doc.getElementById('shop-panel');
  const bag = doc.getElementById('inventory-panel');
  const trigger = doc.getElementById('shop-button');
  const ui = createEconomyUi({ doc, deferHiddenPanels: true });
  t.after(() => { ui.dispose(); setLocale(DEFAULT_LOCALE); });
  shop.innerHTML = 'template';
  ui.render(null, { available: false, errorCode: ECONOMY_CODES.DB_UNAVAILABLE });
  assert.equal(doc.getElementById('wallet-balance').textContent, '--');
  assert.equal(shop.innerHTML, 'template');
  ui.open('shop', trigger);
  assert.ok(shop.innerHTML.includes(formatEconomyError(ECONOMY_CODES.DB_UNAVAILABLE)));
  const unavailable = shop.innerHTML;
  ui.close();

  const initial = { ...createEconomyState(), balance: 80 };
  ui.render(initial, { available: true, errorCode: null });
  const state = purchase(initial, { operationId: 'deferred-buy', sku: 'glow-bracelet', quantity: 1 }).snapshot;
  ui.render(state);
  assert.equal(doc.getElementById('wallet-balance').textContent, '68');
  assert.match(doc.getElementById('wallet-button').getAttribute('aria-label'), /68 长沙币/);
  const phone = {};
  ui.renderPhoneWallet(phone);
  assert.match(phone.innerHTML, /-12 长沙币[\s\S]*68 长沙币/);
  setLocale('en');
  ui.render();
  assert.equal(shop.innerHTML, unavailable);
  assert.equal(bag.innerHTML, '');
  ui.open('inventory');
  assert.match(bag.innerHTML, /My Inventory[\s\S]*data-sku="glow-bracelet"/);
  assert.equal(shop.innerHTML, unavailable);
  const controls = ['first', 'last'].map(id => doc.getElementById(id));
  for (const control of controls) control.hidden = false;
  shop.querySelectorAll = () => controls;
  ui.open('shop', trigger);
  assert.match(shop.innerHTML, /Street Shop/);
  assert.ok(!shop.innerHTML.includes(formatEconomyError(ECONOMY_CODES.DB_UNAVAILABLE)));
  assert.equal(doc.activeElement, controls[0]);
  doc.dispatch('keydown', { key: 'Tab', shiftKey: true });
  assert.equal(doc.activeElement, controls[1]);
  doc.dispatch('keydown', { key: 'Tab' });
  assert.equal(doc.activeElement, controls[0]);
  doc.dispatch('keydown', { key: 'Escape' });
  assert.equal(doc.activeElement, trigger);
  assert.ok(shop.hidden && bag.hidden);
});

test('deferred inventory updates equipped items and fish sales without building the shop', async t => {
  const doc = makeMockDoc();
  let state = { ...createEconomyState(), inventory: { 'glow-bracelet': 1 } };
  state = beginFishingCast(state, { castId: 'deferred-fish' }).snapshot;
  state = keepCatch(state, { catchId: 'deferred-fish', speciesId: 'crayfish', weightG: 52, lengthCm: 11 }).snapshot;
  const ui = createEconomyUi({
    doc, deferHiddenPanels: true, getLocationContext: atStorefront,
    onEquip: request => {
      const result = equip(state, { ...request, operationId: 'deferred-equip' });
      state = result.snapshot;
      return result;
    },
    onSellCatch: request => sellCatch(state, request),
  });
  t.after(() => ui.dispose());
  ui.render(state);
  ui.open('inventory');
  const bag = doc.getElementById('inventory-panel');
  assert.match(bag.innerHTML, /data-catch-id="deferred-fish"/);
  assert.ok((await ui.handleAction('equip', 'glow-bracelet')).ok);
  assert.match(bag.innerHTML, /已装备/);
  assert.ok((await ui.handleAction('sell-catch', 'deferred-fish')).ok);
  assert.doesNotMatch(bag.innerHTML, /data-catch-id="deferred-fish"/);
  assert.equal(doc.getElementById('shop-panel').innerHTML, '');
});

test('deferred shop preserves tea choices and refreshes live snack quotes across direct switches until shop close', async t => {
  const doc = makeMockDoc();
  const shop = doc.getElementById('shop-panel');
  const section = {};
  shop.querySelector = selector => selector === '#city-food-counter' ? section : null;
  const pick = (foodField, value) => shop.dispatch('change', { target: { dataset: { foodField }, value, checked: true } });
  let quotes = 0, quoteId = 'initial';
  const ui = createEconomyUi({
    doc, deferHiddenPanels: true, onFoodOrder() {}, onNightMarketPickup() {},
    getLocationContext: () => ({ foodShops: ['youlan'], atNightMarket: true }),
    quoteSnack(order) { quotes++; return { ...quoteNightMarketOrder(order), quoteId }; },
  });
  t.after(() => ui.dispose());
  ui.render({ ...createEconomyState(), balance: 16 });
  ui.openTeaMenu();
  assert.match(shop.innerHTML, /value="oolong-milk" checked/);
  pick('drinkId', 'orchid-latte');
  ui.render({ ...createEconomyState(), balance: 15 });
  assert.match(shop.innerHTML, /value="orchid-latte" checked/);
  assert.match(shop.innerHTML, /还差 2 长沙币/);
  ui.close();
  ui.open('shop');
  await ui.handleAction('open-food', 'night-market');
  pick('share', 'sugar-oil-baba');
  assert.match(section.outerHTML, /拼单合计 16 长沙币/);
  const beforeSwitch = quotes;
  ui.open('inventory');
  assert.ok(shop.hidden && quotes > beforeSwitch);
  ui.open('shop');
  assert.match(shop.innerHTML, /拼单合计 16 长沙币/);
  ui.close();
  const afterClose = quotes;
  ui.render();
  assert.equal(quotes, afterClose);
  ui.open('shop');
  await ui.handleAction('open-food', 'night-market');
  assert.doesNotMatch(shop.innerHTML, /拼单合计/);
  quoteId = 'changed';
  assert.equal((await ui.handleAction('buy-food', 'night-market')).code, ECONOMY_CODES.QUOTE_CHANGED);
});

test('vehicle cards separate catalog groups and use confirmed purchase, selection, swap and reset receipts', async () => {
  const doc = makeMockDoc();
  const paint = 'scooter-paint-xiangjiang-blue';
  const upgrade = 'scooter-paint-chili-red';
  const balance = quoteProduct('scooter') + quoteProduct(paint) + quoteProduct(upgrade) + 10;
  let state = { ...createEconomyState(), balance };
  let operation = 0;
  let allowSelection = false;
  const commit = (fn, request) => {
    const result = fn(state, { ...request, operationId: `vehicle-${++operation}` });
    if (result.ok) state = result.snapshot;
    return result;
  };
  const ui = createEconomyUi({
    doc, getLocationContext: atStorefront, onPurchase: request => commit(purchase, request),
    onEquipVehiclePart: request => commit(equipVehiclePart, request),
    onSelectVehicle: async () => ({ ok: allowSelection, code: allowSelection ? ECONOMY_CODES.OK : ECONOMY_CODES.VEHICLE_REQUIRED }),
  });
  ui.render(state);
  const shop = doc.getElementById('shop-panel');
  const bag = doc.getElementById('inventory-panel');
  const street = shop.innerHTML.split('aria-label="街头玩具与装扮"')[1].split('</section>')[0];
  for (const sku of Object.keys(VEHICLE_PRODUCTS)) assert.ok(!street.includes(sku), sku);
  assert.match(shop.innerHTML, /需要电驴/);
  assert.ok(!bag.innerHTML.includes(paint));
  assert.equal((await ui.handleAction('purchase', 'scooter')).ok, true);
  assert.equal((await ui.handleAction('select-vehicle', 'scooter')).ok, false);
  assert.equal(ui.getPreferredVehicle(), 'bike');
  allowSelection = true;
  assert.equal((await ui.handleAction('select-vehicle', 'scooter')).ok, true);
  assert.equal(ui.getPreferredVehicle(), 'scooter');
  assert.equal((await ui.handleAction('purchase', paint)).ok, true);
  assert.equal((await ui.handleAction('purchase', upgrade)).ok, true);
  assert.equal(doc.getElementById('wallet-balance').textContent, '10');
  assert.match(shop.innerHTML, /余额不足/);
  assert.equal((await ui.handleAction('equip-vehicle-part', paint)).ok, true);
  assert.match(bag.innerHTML, /原厂车漆/);
  assert.match(bag.innerHTML, /<dt>当前装备<\/dt><dd>湘江蓝车漆/);
  assert.match(bag.innerHTML, /替换同槽配件/);
  assert.equal((await ui.handleAction('equip-vehicle-part', upgrade)).ok, true);
  assert.match(bag.innerHTML, /已将湘江蓝车漆换为辣椒红车漆/);
  assert.equal((await ui.handleAction('equip-vehicle-part', 'scooter-stock-paint')).ok, true);
  assert.match(bag.innerHTML, /<dt>当前装备<\/dt><dd>原厂车漆/);
  assert.match(bag.innerHTML, /data-sku="scooter-paint-xiangjiang-blue"/);
  ui.dispose();
});

test('shop displays interval-based shared transport rates and lets owners restore both performance slots', async () => {
  const doc = makeMockDoc();
  let state = { ...createEconomyState(), inventory: {
    scooter: 1, [SCOOTER_PERFORMANCE_PARTS.tire]: 1, [SCOOTER_PERFORMANCE_PARTS.suspension]: 1,
  } };
  let sequence = 0;
  const ui = createEconomyUi({ doc, getLocationContext: atStorefront, onEquipVehiclePart({ sku }) {
    const result = equipVehiclePart(state, { sku, operationId: `performance-${++sequence}` });
    if (result.ok) state = result.snapshot;
    return result;
  } });
  try {
    ui.render(state);
    const shop = doc.getElementById('shop-panel');
    const bag = doc.getElementById('inventory-panel');
    const sharedCard = shop.innerHTML.match(/<article[^>]+data-shared-mobility>[\s\S]*?<\/article>/)?.[0];
    assert.match(sharedCard, /<h4>共享出行<\/h4>/);
    assert.match(sharedCard, /<dt>丑团单车<\/dt>\s*<dd>2 长沙币\/30 分钟<\/dd>/);
    assert.match(sharedCard, /<dt>拜拜电单车<\/dt>\s*<dd>3 长沙币\/15 分钟<\/dd>/);
    assert.match(sharedCard, /<dt>来活分时汽车<\/dt>\s*<dd>5 长沙币\/15 分钟 \+ 1 长沙币\/公里（最低 15 长沙币）<\/dd>/);
    assert.doesNotMatch(bag.innerHTML, /data-shared-mobility/);

    for (const [slot, factory, upgrade] of [
      ['tire', '原厂轮胎', '全天候雨胎'], ['suspension', '原厂后簧', '强化后簧'],
    ]) {
      const sku = SCOOTER_PERFORMANCE_PARTS[slot];
      assert.match(bag.innerHTML, new RegExp(`<dt>原厂</dt><dd>${factory}</dd>`));
      assert.match(bag.innerHTML, new RegExp(`<dt>候选件</dt><dd>${upgrade}</dd>`));
      assert.equal((await ui.handleAction('equip-vehicle-part', sku)).ok, true);
      assert.match(bag.innerHTML, new RegExp(`<dt>当前装备</dt><dd>${upgrade}</dd>`));
      const resetSku = `scooter-stock-${slot}`;
      assert.match(bag.innerHTML, new RegExp(`data-economy-action="equip-vehicle-part" data-sku="${resetSku}"`));
      assert.equal((await ui.handleAction('equip-vehicle-part', resetSku)).ok, true);
      assert.match(bag.innerHTML, new RegExp(`<dt>当前装备</dt><dd>${factory}</dd>`));
    }
  } finally {
    ui.dispose();
  }
});

test('vehicle dealer groups all 24 models, preserves the scooter pass and renders confirmed transactions', async () => {
  const doc = makeMockDoc();
  const shop = doc.getElementById('shop-panel');
  const bag = doc.getElementById('inventory-panel');
  const pricing = { shopId: 'vehicle-dealer', hour: 23 };
  const startingBalance = 5000;
  let state = { ...createEconomyState(), balance: startingBalance };
  let operation = 0;
  function commit(fn, request) {
    const result = fn(state, { ...request, operationId: `dealer-${++operation}` }, pricing);
    if (result.ok) state = result.snapshot;
    return result;
  }
  const ui = createEconomyUi({
    doc, getLocationContext: atStorefront, getPricingContext: () => pricing,
    onPurchase: request => commit(purchase, request),
    onStartTestDrive: request => commit(startTestDrive, request),
    onRentVehicle: request => commit(rentVehicle, request),
    onTradeInVehicle: request => commit(tradeInVehicle, request),
  });
  try {
    ui.render(state);
    assert.deepEqual([...shop.innerHTML.matchAll(/data-vehicle-category="([^"]+)"/g)].map(match => match[1]), ['shared', ...VEHICLE_CATEGORIES]);
    const sections = [...shop.innerHTML.matchAll(/<section[^>]+data-vehicle-category="([^"]+)">([\s\S]*?)<\/section>/g)];
    const models = sections.flatMap(([, category, section]) => {
      assert.ok(section.includes(VEHICLE_CATEGORY_LABELS[category]));
      const articles = [...section.matchAll(/<article class="economy-card" data-sku="([^"]+)">([\s\S]*?)<\/article>/g)];
      const group = articles.filter(([, sku]) => Object.hasOwn(VEHICLE_CATALOG, sku));
      assert.deepEqual(group.map(([, sku]) => sku), Object.values(VEHICLE_CATALOG).filter(model => model.category === category).map(model => model.id));
      return group;
    });
    assert.equal(models.length, 24);
    for (const [, sku, markup] of models) {
      assert.ok(markup.includes(`<h3>${VEHICLE_CATALOG[sku].name}</h3>`), sku);
      assert.match(markup, /<p class="economy-card-desc">[^<]+<\/p>/, sku);
      assert.equal(markup.includes('租用此车请到专门租车门店提车和还车。'), requiresRentalShop(sku), sku);
      const actions = [...markup.matchAll(/data-economy-action="([^"]+)"/g)].map(match => match[1]);
      assert.deepEqual(actions, sku === 'bike' ? ['select-vehicle'] : ['test-drive', 'single-rent', 'day-rent', 'purchase', 'trade-in-vehicle']);
      if (VEHICLE_CATALOG[sku].fixedPrice) {
        const { dayRentalPrice, price } = VEHICLE_CATALOG[sku];
        assert.ok(markup.includes(`日租 · ${dayRentalPrice} 长沙币`));
        assert.ok(markup.includes(`${price} 长沙币`));
      }
    }
    assert.ok(shop.innerHTML.includes(`data-economy-action="purchase" data-sku="${SCOOTER_RENTAL_SKU}"`));
    assert.match(bag.innerHTML, /暂无收支记录/);

    const sku = 'folding-bike';
    const dayRate = quoteVehicleRental(sku, 'day-rent', pricing);
    const buyPrice = quoteProduct(sku, pricing);
    const tradeCredit = quoteVehicleTradeIn(sku, buyPrice);
    assert.ok(shop.innerHTML.includes(`日租 · ${dayRate} 长沙币`));
    assert.equal((await ui.handleAction('test-drive', sku)).ok, true);
    assert.equal(ui.getPreferredVehicle(), sku);
    assert.equal(state.ledger.length, 0);
    assert.equal((await ui.handleAction('day-rent', sku)).ok, true);
    assert.equal(state.vehicleRental.mode, 'day-rent');
    assert.equal((await ui.handleAction('purchase', sku)).ok, true);
    assert.match(bag.innerHTML, /data-sku="folding-bike" aria-pressed="true"/);
    assert.equal((await ui.handleAction('trade-in-vehicle', sku)).ok, true);
    assert.equal(ui.getPreferredVehicle(), 'bike');
    assert.equal((await ui.handleAction('single-rent', 'skateboard')).ok, true);
    const singleRate = quoteVehicleRental('skateboard', 'single-rent', pricing);
    const finalBalance = startingBalance - dayRate - buyPrice + tradeCredit - singleRate;
    assert.equal(state.balance, finalBalance);

    setLocale('en');
    ui.render(state);
    const ledger = bag.innerHTML.slice(bag.innerHTML.indexOf('<h3 id="economy-ledger-title"'));
    assert.match(ledger, /Transaction history/);
    assert.match(ledger, /<time datetime="\d{4}-\d{2}-\d{2}T/);
    const singleRide = ledger.indexOf('Single ride · Last Place Street Skateboard');
    assert.ok(singleRide >= 0 && singleRide < ledger.indexOf('Trade in · Big Cloth Half-Fold Bike'));
    assert.ok(ledger.includes(`<td>+${tradeCredit} Changsha Coins</td>`));
    assert.ok(ledger.includes(`<td>-${buyPrice} Changsha Coins</td>`));
    assert.ok(ledger.includes(`<td>${finalBalance} Changsha Coins</td>`));
    assert.doesNotMatch(shop.innerHTML + bag.innerHTML, /\p{Script=Han}/u);
  } finally {
    setLocale(DEFAULT_LOCALE);
    ui.dispose();
  }
});

test('phone actions check the matching live location before calling any transaction', async () => {
  const doc = makeMockDoc();
  let location = {};
  const calls = [];
  const record = action => request => {
    calls.push({ action, request });
    return { ok: true };
  };
  const ui = createEconomyUi({
    doc,
    getLocationContext: () => location,
    shopLocations: [{ id: 'dealer', name: '五一广场车行' }],
    onLocateShop: record('locate'),
    onPurchase: record('purchase'),
    onSelectVehicle: record('select-vehicle'),
    onEquipVehiclePart: record('equip-vehicle-part'),
    onStartTestDrive: record('test-drive'),
    onRentVehicle: record('rent'),
    onTradeInVehicle: record('trade-in-vehicle'),
    onSellCatch: record('sell-catch'),
  });
  ui.render({
    ...createEconomyState(), balance: 5000,
    fishBasket: { fish: { speciesId: 'topmouth-culter', weightG: 500, lengthCm: 36 } },
  });
  const dealerActions = [
    ['purchase', 'scooter'], ['purchase', 'scooter-rental'], ['purchase', 'scooter-paint-chili-red'],
    ['select-vehicle', 'bike'], ['equip-vehicle-part', 'scooter-stock-paint'],
    ['test-drive', 'scooter'], ['single-rent', 'scooter'], ['day-rent', 'scooter'], ['trade-in-vehicle', 'scooter'],
  ];
  for (const args of dealerActions) {
    assert.equal((await ui.handleAction(...args)).code, 'dealer_required', args.join(' '));
  }
  assert.equal((await ui.handleAction('purchase', 'bamboo-rod')).code, 'shop_required');
  assert.equal((await ui.handleAction('sell-catch', 'fish')).code, 'fish_market_required');
  assert.match(doc.getElementById('shop-panel').innerHTML, /请前往对应门店办理.*鱼获收购点/);
  assert.equal(calls.length, 0);
  assert.equal((await ui.handleAction('locate-shop', 'dealer')).ok, true);

  location = { atDealer: true };
  assert.equal((await ui.handleAction('sell-catch', 'fish')).code, 'fish_market_required');
  for (const args of dealerActions) assert.equal((await ui.handleAction(...args)).ok, true, args.join(' '));
  location = { atShop: true };
  assert.equal((await ui.handleAction('purchase', 'bamboo-rod')).ok, true);
  assert.equal((await ui.handleAction('purchase', 'scooter')).code, 'dealer_required');
  location = { atFishMarket: true };
  assert.equal((await ui.handleAction('sell-catch', 'fish')).ok, true);
  assert.equal(calls.length, dealerActions.length + 3);
  ui.dispose();
});

test('purchase and fish sale submit the same quotes shown in the panels', async () => {
  const doc = makeMockDoc();
  const sku = 'carbon-rod';
  const catchId = 'market-fish';
  const fish = { speciesId: 'mandarin-fish', weightG: 600, lengthCm: 30 };
  const context = { hour: 7, weather: 'rain' };
  const purchasePrice = quoteProduct(sku, context);
  const fishPrice = quoteCatch(fish, context);
  const calls = [];
  const ok = request => {
    calls.push(request);
    return { ok: true };
  };
  const ui = createEconomyUi({ doc, getLocationContext: atStorefront, getPricingContext: () => context, onPurchase: ok, onSellCatch: ok });
  ui.render({ ...createEconomyState(), balance: 500, fishBasket: { [catchId]: fish } });
  const shop = doc.getElementById('shop-panel').innerHTML;
  const bag = doc.getElementById('inventory-panel').innerHTML;
  assert.match(shop, new RegExp(`data-sku="${sku}">[^]*?economy-price">${purchasePrice} 长沙币`));
  assert.match(bag, new RegExp(`data-catch-id="${catchId}"[^]*?economy-price">${fishPrice} 长沙币`));
  await ui.handleAction('purchase', sku);
  await ui.handleAction('sell-catch', catchId);
  assert.deepEqual(calls, [{ sku, quantity: 1, expectedUnitPrice: purchasePrice }, { catchId, expectedUnitPrice: fishPrice }]);
  ui.dispose();
});

test('economy-ui handles purchase, use, equip and gift callbacks with live snapshot updates', async () => {
  const doc = makeMockDoc();
  let state = settle(createEconomyState(), {
    activityId: 'street-skill-challenge',
    settlementId: 'run-1',
    outcome: 'excellent',
  }).snapshot;
  state = settle(state, {
    activityId: 'street-skill-challenge',
    settlementId: 'run-2',
    outcome: 'excellent',
  }).snapshot;
  state = settle(state, {
    activityId: 'street-stall-order',
    settlementId: 'order-1',
    outcome: 'excellent',
  }).snapshot;
  // Total balance: 35 + 35 + 25 = 95

  let opSeq = 0;
  const nextOp = () => `op-${++opSeq}`;
  const events = [];
  let nearbyTarget = { id: 'npc:zhou', name: '周姨' };

  const ui = createEconomyUi({
    doc,
    getLocationContext: atStorefront,
    getGiftTarget: () => nearbyTarget,
    onPurchase: async ({ sku, quantity }) => {
      events.push(['purchase', sku, quantity]);
      const res = purchase(state, { operationId: nextOp(), sku, quantity });
      if (res.ok) state = res.snapshot;
      return res;
    },
    onUse: async ({ sku }) => {
      events.push(['use', sku]);
      const res = use(state, { operationId: nextOp(), sku, target: 'self' });
      if (res.ok) state = res.snapshot;
      return res;
    },
    onEquip: async ({ sku }) => {
      events.push(['equip', sku]);
      const res = equip(state, { operationId: nextOp(), sku });
      if (res.ok) state = res.snapshot;
      return res;
    },
    onGift: async ({ sku, target }) => {
      events.push(['gift', sku, target]);
      const res = gift(state, { operationId: nextOp(), sku, target });
      if (res.ok) state = res.snapshot;
      return res;
    },
  });

  ui.render(state);
  assert.equal(doc.getElementById('wallet-balance').textContent, '95');

  // Buy hot milk tea (16) x2
  const buyTea1 = await ui.handleAction('purchase', 'hot-milk-tea');
  assert.equal(buyTea1.ok, true);
  assert.equal(doc.getElementById('wallet-balance').textContent, '79');
  await ui.handleAction('purchase', 'hot-milk-tea');
  assert.equal(doc.getElementById('wallet-balance').textContent, '63');

  // Buy glow bracelet (12) and equip it
  const buyBracelet = await ui.handleAction('purchase', 'glow-bracelet');
  assert.equal(buyBracelet.ok, true);
  assert.equal(doc.getElementById('wallet-balance').textContent, '51');
  const eqRes = await ui.handleAction('equip', 'glow-bracelet');
  assert.equal(eqRes.ok, true);
  assert.match(doc.getElementById('inventory-panel').innerHTML, /已装备/);

  // Use one hot milk tea and gift the other
  const useRes = await ui.handleAction('use', 'hot-milk-tea');
  assert.equal(useRes.ok, true);
  const giftRes = await ui.handleAction('gift', 'hot-milk-tea');
  assert.equal(giftRes.ok, true);
  assert.deepEqual(events.at(-1), ['gift', 'hot-milk-tea', 'npc:zhou']);

  // Buy iced-drink (15) -> balance 36; trying to buy funny-mask (48) shows insufficient funds error
  await ui.handleAction('purchase', 'iced-drink');
  assert.equal(doc.getElementById('wallet-balance').textContent, '36');
  const failBuy = await ui.handleAction('purchase', 'funny-mask');
  assert.equal(failBuy.ok, false);
  assert.equal(failBuy.code, ECONOMY_CODES.INSUFFICIENT_FUNDS);
  assert.ok(doc.getElementById('shop-panel').innerHTML.includes(formatEconomyError(ECONOMY_CODES.INSUFFICIENT_FUNDS)));

  // Gifting when no target nearby returns invalid_target
  nearbyTarget = null;
  const failGift = await ui.handleAction('gift', 'iced-drink');
  assert.equal(failGift.ok, false);
  assert.equal(failGift.code, ECONOMY_CODES.INVALID_TARGET);
  assert.ok(doc.getElementById('inventory-panel').innerHTML.includes(formatEconomyError(ECONOMY_CODES.INVALID_TARGET)));

  ui.dispose();
});

test('economy-ui surfaces unavailable state and supports Escape close with focus restoration', async () => {
  const doc = makeMockDoc();
  const closed = [];
  const ui = createEconomyUi({
    doc,
    available: false,
    getLocationContext: atStorefront,
    onClose: id => closed.push(id),
  });
  ui.render(null, { available: false });

  assert.equal(doc.getElementById('wallet-balance').textContent, '--');
  assert.ok(doc.getElementById('shop-panel').innerHTML.includes(formatEconomyError(ECONOMY_CODES.DB_UNAVAILABLE)));
  const res = await ui.handleAction('purchase', 'hot-milk-tea');
  assert.equal(res.ok, false);
  assert.equal(res.code, ECONOMY_CODES.DB_UNAVAILABLE);

  const trigger = makeMockElement('shop-button');
  trigger._doc = doc;
  ui.open('shop', trigger);
  assert.equal(doc.getElementById('shop-panel').hidden, false);
  assert.equal(doc.getElementById('inventory-panel').hidden, true);
  assert.equal(doc.getElementById('shop-panel').focused, true);

  let prevented = false;
  doc.dispatch('keydown', { key: 'Escape', preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(doc.getElementById('shop-panel').hidden, true);
  assert.equal(trigger.focused, true);
  assert.deepEqual(closed, ['shop-panel']);
  ui.dispose();
});

test('economy-ui renders completely in English without leftover Han characters', () => {
  const doc = makeMockDoc();
  let state = settle(createEconomyState(), {
    activityId: 'street-skill-challenge',
    settlementId: 'en-run',
    outcome: 'excellent',
  }).snapshot;
  state = purchase(state, { operationId: 'en-buy-1', sku: 'hot-milk-tea', quantity: 1 }).snapshot;
  state = purchase(state, { operationId: 'en-buy-2', sku: 'bubble-wand', quantity: 1 }).snapshot;

  const ui = createEconomyUi({ doc });
  try {
    setLocale('en');
    ui.render(state);
    const shopHtml = doc.getElementById('shop-panel').innerHTML;
    const invHtml = doc.getElementById('inventory-panel').innerHTML;
    const walletLabel = doc.getElementById('wallet-button').getAttribute('aria-label');
    assert.doesNotMatch(shopHtml, /\p{Script=Han}/u);
    assert.doesNotMatch(invHtml, /\p{Script=Han}/u);
    assert.doesNotMatch(walletLabel, /\p{Script=Han}/u);
    assert.match(shopHtml, /Street Shop/);
    assert.match(shopHtml, /<dt>Ugly Crew Bikes<\/dt>\s*<dd>2 Changsha Coins\/30 min<\/dd>/);
    assert.match(shopHtml, /<dt>Bye-Bye E-Bikes<\/dt>\s*<dd>3 Changsha Coins\/15 min<\/dd>/);
    assert.match(shopHtml, /<dt>Here Comes a Job Car Share<\/dt>\s*<dd>5 Changsha Coins\/15 min \+ 1 Changsha Coins\/km \(minimum 15 Changsha Coins\)<\/dd>/);
    assert.match(shopHtml, /Plain Bait \(20 Portions\)<\/h3>\s*<span class="economy-price">10 Changsha Coins<\/span>/);
    assert.match(shopHtml, /20 portions per pack \(enough for 20 casts\)\. Each cast uses one portion\./);
    assert.match(invHtml, /My Inventory/);
  } finally {
    setLocale(DEFAULT_LOCALE);
    ui.dispose();
  }
});

test('index.html downgrades legacy tourist tools into #tools-menu and removes main-screen story card', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /id="(?:objectives|story-objective|story-note|story-show|story-guide)"/);
  assert.doesNotMatch(html, /拍完照片后存入相册/);
  assert.match(html, /id="wallet-button"[\s\S]*id="wallet-balance"/);
  assert.match(html, /id="inventory-button"/);
  assert.match(html, /id="shop-button"/);
  assert.match(html, /id="shop-panel"/);
  assert.match(html, /id="inventory-panel"/);
  assert.match(html, /id="guide-autoplay-button"[^>]*aria-checked="false"[^>]*>自动播报：关闭/);
  assert.match(html, /id="npc-photo"[^>]*class="secondary"/);

  const toolsMenuMatch = html.match(/<details id="tools-menu"[\s\S]*?<\/details>/);
  assert.ok(toolsMenuMatch, 'missing #tools-menu');
  for (const id of ['tasks-button', 'journey-button', 'camera-button', 'album-button', 'guide-button', 'touch-photo']) {
    assert.match(toolsMenuMatch[0], new RegExp(`id="${id}"`), `${id} must be inside #tools-menu`);
  }
  assert.equal(Array.from(html.matchAll(/id="tasks-button"/g)).length, 1);
  assert.match(toolsMenuMatch[0], /id="tasks-button"[^>]*>[\s\S]*?<kbd>J<\/kbd><\/button>/);
  assert.match(html, /id="tasks-panel"/);
  const touchActionsMatch = html.match(/<div id="touch-actions">[\s\S]*?<\/div>/);
  assert.ok(touchActionsMatch);
  assert.doesNotMatch(touchActionsMatch[0], /id="touch-photo"/);
});

test('economy-ui offers only paid fishing gear and preserves the fish basket and market', async () => {
  const doc = makeMockDoc();
  let state = createEconomyState();
  for (let i = 1; i <= 4; i++) {
    state = settle(state, {
      activityId: 'street-skill-challenge',
      settlementId: `fish-seed-${i}`,
      outcome: 'excellent',
    }).snapshot;
  }
  // Balance: 140
  state = beginFishingCast(state, { castId: 'cast-1' }).snapshot;
  state = keepCatch(state, { catchId: 'cast-1', speciesId: 'topmouth-culter', weightG: 500, lengthCm: 36 }).snapshot;
  state = beginFishingCast(state, { castId: 'cast-2' }).snapshot;
  state = keepCatch(state, { catchId: 'cast-2', speciesId: 'crayfish', weightG: 52, lengthCm: 11 }).snapshot;

  let opSeq = 0;
  const nextOp = () => `fish-op-${++opSeq}`;
  const ui = createEconomyUi({
    doc,
    getLocationContext: atStorefront,
    onPurchase: async ({ sku, quantity }) => {
      const res = purchase(state, { operationId: nextOp(), sku, quantity });
      if (res.ok) state = res.snapshot;
      return res;
    },
    onSelectFishingGear: async ({ rodSku, baitSku }) => {
      const res = selectFishingGear(state, { operationId: nextOp(), rodSku, baitSku, requirePaidGear: true });
      if (res.ok) state = res.snapshot;
      return res;
    },
    onSellCatch: async ({ catchId }) => {
      const res = sellCatch(state, { catchId });
      if (res.ok) state = res.snapshot;
      return res;
    },
    onReleaseCatch: async ({ catchId }) => {
      const res = releaseCatch(state, { catchId });
      if (res.ok) state = res.snapshot;
      return res;
    },
  });

  ui.render(state);
  const shopHtml = doc.getElementById('shop-panel').innerHTML;
  const invHtml = doc.getElementById('inventory-panel').innerHTML;
  for (const sku of ['rod-rental', 'bamboo-rod', 'plain-bait-pack', 'elastic-rod', 'carbon-rod', 'quick-bait', 'large-fish-bait', 'surge-fish-bait']) {
    assert.match(shopHtml, new RegExp(`data-sku="${sku}"`), `shop missing ${sku}`);
  }
  assert.match(shopHtml, /id="fish-market"/);
  assert.match(invHtml, /id="fish-basket"/);
  assert.match(shopHtml, /湘江翘嘴/);
  assert.match(invHtml, /小龙虾/);
  assert.doesNotMatch(shopHtml + invHtml, /data-sku="(?:basic-rod|plain-bait)"|切回免费|免费骑行|免费单车/);

  for (const sku of ['bamboo-rod', 'rod-rental', 'plain-bait-pack']) {
    assert.equal((await ui.handleAction('purchase', sku)).ok, true);
  }
  assert.equal(doc.getElementById('wallet-balance').textContent, '75');
  assert.equal(state.inventory['plain-bait-pack'], 20);
  assert.match(doc.getElementById('inventory-panel').innerHTML, /剩余 20/);

  assert.equal((await ui.handleAction('select-rod', 'bamboo-rod')).ok, true);
  assert.equal((await ui.handleAction('select-bait', 'plain-bait-pack')).ok, true);
  assert.equal((await ui.handleAction('select-rod', 'basic-rod')).code, ECONOMY_CODES.UNKNOWN_SKU);
  assert.equal((await ui.handleAction('select-bait', 'plain-bait')).code, ECONOMY_CODES.UNKNOWN_SKU);
  assert.deepEqual(state.fishingLoadout, { rodSku: 'bamboo-rod', baitSku: 'plain-bait-pack' });

  // Sell topmouth-culter (500g * 40 / 500 = 40 coins) and release crayfish
  const sellRes = await ui.handleAction('sell-catch', 'cast-1');
  assert.equal(sellRes.ok, true);
  assert.equal(doc.getElementById('wallet-balance').textContent, '115');
  assert.equal(Object.hasOwn(state.fishBasket, 'cast-1'), false);

  const relRes = await ui.handleAction('release-catch', 'cast-2');
  assert.equal(relRes.ok, true);
  assert.equal(doc.getElementById('wallet-balance').textContent, '115');
  assert.equal(Object.keys(state.fishBasket).length, 0);

  // Verify full English rendering with fish in basket
  state = beginFishingCast(state, { castId: 'cast-en' }).snapshot;
  state = keepCatch(state, { catchId: 'cast-en', speciesId: 'mandarin-fish', weightG: 600, lengthCm: 30 }).snapshot;
  try {
    setLocale('en');
    ui.render(state);
    assert.doesNotMatch(doc.getElementById('shop-panel').innerHTML, /\p{Script=Han}/u);
    assert.doesNotMatch(doc.getElementById('inventory-panel').innerHTML, /\p{Script=Han}/u);
    assert.match(doc.getElementById('shop-panel').innerHTML, /Mandarin Fish/);
    assert.match(doc.getElementById('inventory-panel').innerHTML, /Fish Basket/);
  } finally {
    setLocale(DEFAULT_LOCALE);
  }
  ui.dispose();
});

test('streetPlayControls removes catch-photo/photo and provides sandbox street actions', () => {
  const fishingCaught = streetPlayControls({
    spot: { interactionKind: 'river-fishing' },
    river: { phase: 'caught', catch: { id: 'topmouth-culter', kind: 'fish', name: '湘江翘嘴', nameEn: 'Topmouth culter', weightG: 500, lengthCm: 36, rarity: 'common' }, quip: '好大一条！' },
  });
  assert.deepEqual(fishingCaught.buttons.map(b => b.action), ['keep', 'hold', 'release', 'exit']);

  const heldFood = streetPlayControls({ held: { kind: 'food' }, toy: { sku: 'bubble-wand' } });
  assert.deepEqual(heldFood.buttons.map(b => b.action), ['bite', 'share', 'stow', 'use-toy']);

  const benchCandidate = streetPlayControls({ candidate: { interactionKind: 'river-bench' } });
  assert.equal(benchCandidate.buttons[0].label, '坐下');
  const benchSeated = streetPlayControls({ spot: { interactionKind: 'river-bench' }, river: { bench: { line: '吹风' } } });
  assert.equal(benchSeated.buttons[0].label, '起身');

  const stallCandidate = streetPlayControls({ candidate: { interactionKind: 'food-stinky-tofu' } });
  assert.deepEqual(stallCandidate.buttons.map(b => b.action), ['interact', 'accept-order']);

  const orderReady = streetPlayControls({ order: { phase: 'ready' } });
  assert.deepEqual(orderReady.buttons.map(b => b.action), ['deliver']);
});

test('rod-rental allows repeat rentals while permanent rods stay owned, and dufu-fishing sells legacy crayfish and v2 fish with exact UI-to-ledger quotes', async () => {
  const doc = makeMockDoc();
  let state = { ...createEconomyState(), balance: 400 };

  // Seed legacy v1 crayfish in fish basket (without ruleVersion: 2)
  state = beginFishingCast(state, { castId: 'legacy-crayfish-1' }).snapshot;
  state = keepCatch(state, { catchId: 'legacy-crayfish-1', speciesId: 'crayfish', weightG: 52, lengthCm: 11 }).snapshot;

  const basePricing = { shopId: 'riverside-kiosk', hour: 9, weather: 'clear' };
  const fishMarketPricing = { shopId: 'dufu-fishing' };
  let opSeq = 0;
  const nextOp = () => `wp13-op-${++opSeq}`;
  const recordedExpectedPrices = [];

  const ui = createEconomyUi({
    doc,
    getPricingContext: () => basePricing,
    getLocationContext: () => ({
      atShop: true,
      atDealer: true,
      atFishMarket: true,
      fishMarketPricing,
    }),
    onPurchase: async ({ sku, quantity, expectedUnitPrice }) => {
      const res = purchase(state, { operationId: nextOp(), sku, quantity, expectedUnitPrice }, basePricing);
      if (res.ok) state = res.snapshot;
      return res;
    },
    onSelectFishingGear: async ({ rodSku, baitSku }) => {
      const res = selectFishingGear(state, { operationId: nextOp(), rodSku, baitSku, requirePaidGear: true });
      if (res.ok) state = res.snapshot;
      return res;
    },
    onSellCatch: async ({ catchId, expectedUnitPrice }) => {
      recordedExpectedPrices.push({ catchId, expectedUnitPrice });
      const res = sellCatch(state, { catchId, expectedUnitPrice }, { ...basePricing, ...fishMarketPricing });
      if (res.ok) state = res.snapshot;
      return res;
    },
    onReleaseCatch: async ({ catchId }) => {
      const res = releaseCatch(state, { catchId });
      if (res.ok) state = res.snapshot;
      return res;
    },
  });

  ui.render(state);

  // 1. Rent rod-rental once -> button stays enabled (not alreadyOwned), rent again -> stock increments to 2.
  const rent1 = await ui.handleAction('purchase', 'rod-rental');
  assert.equal(rent1.ok, true);
  assert.equal(state.inventory['rod-rental'], 1);
  const shopAfterFirstRent = doc.getElementById('shop-panel').innerHTML;
  const rentalBtnMatch = shopAfterFirstRent.match(/<button[^>]*data-economy-action="purchase"[^>]*data-sku="rod-rental"[^>]*>([^<]+)<\/button>/);
  assert.ok(rentalBtnMatch, 'rod-rental purchase button should render');
  assert.doesNotMatch(rentalBtnMatch[0], /\sdisabled(?:\s|>)/, 'rod-rental must remain enabled after first rental');
  assert.equal(rentalBtnMatch[1], '租用');

  const rent2 = await ui.handleAction('purchase', 'rod-rental');
  assert.equal(rent2.ok, true);
  assert.equal(state.inventory['rod-rental'], 2);

  // 2. Permanent rods (bamboo-rod / elastic-rod / carbon-rod) become disabled/alreadyOwned after purchase.
  const buyBamboo = await ui.handleAction('purchase', 'bamboo-rod');
  assert.equal(buyBamboo.ok, true);
  assert.equal(state.inventory['bamboo-rod'], 1);
  const shopAfterBamboo = doc.getElementById('shop-panel').innerHTML;
  const bambooBtnMatch = shopAfterBamboo.match(/<button[^>]*data-economy-action="purchase"[^>]*data-sku="bamboo-rod"[^>]*>([^<]+)<\/button>/);
  assert.ok(bambooBtnMatch);
  assert.match(bambooBtnMatch[0], /\sdisabled(?:\s|>)/, 'permanent rod button must be disabled once owned');
  assert.equal(bambooBtnMatch[1], '已拥有');
  const dupBamboo = purchase(state, { operationId: nextOp(), sku: 'bamboo-rod', quantity: 1 }, basePricing);
  assert.equal(dupBamboo.code, ECONOMY_CODES.ALREADY_OWNED);

  // 3. Buy bait, select rod-rental + paid bait, cast v2, keep v2 fish -> rental stock decrements 2 -> 1.
  assert.equal((await ui.handleAction('purchase', 'plain-bait-pack')).ok, true);
  assert.equal((await ui.handleAction('select-rod', 'rod-rental')).ok, true);
  assert.equal((await ui.handleAction('select-bait', 'plain-bait-pack')).ok, true);
  const castV2 = beginFishingCast(state, { castId: 'v2-black-carp-1', requirePaidGear: true, ruleVersion: 2 });
  assert.equal(castV2.ok, true);
  assert.equal(castV2.snapshot.inventory['rod-rental'], 1);
  assert.equal(castV2.snapshot.inventory['plain-bait-pack'], 19);
  const keptV2 = keepCatch(castV2.snapshot, { catchId: 'v2-black-carp-1', speciesId: 'black-carp', weightG: 3000, lengthCm: 65 });
  assert.equal(keptV2.ok, true);
  state = keptV2.snapshot;
  ui.render(state);

  // 4. Sell legacy v1 crayfish at dufu-fishing: UI displayed quote === expectedUnitPrice === ledger payout.
  const shopBeforeSell = doc.getElementById('shop-panel').innerHTML;
  const crayfishCard = shopBeforeSell.match(/<article[^>]*data-catch-id="legacy-crayfish-1"[\s\S]*?<\/article>/);
  assert.ok(crayfishCard, 'legacy crayfish card should render in fish market');
  assert.match(crayfishCard[0], /5 长沙币/);
  assert.doesNotMatch(crayfishCard[0], /data-economy-action="sell-catch"[^>]*disabled/);

  const balanceBeforeLegacySell = state.balance;
  const sellLegacyRes = await ui.handleAction('sell-catch', 'legacy-crayfish-1');
  assert.equal(sellLegacyRes.ok, true);
  const legacyExpected = recordedExpectedPrices.find(item => item.catchId === 'legacy-crayfish-1').expectedUnitPrice;
  const legacyPaid = state.balance - balanceBeforeLegacySell;
  assert.equal(legacyExpected, 5);
  assert.equal(legacyPaid, legacyExpected);

  // 5. Sell v2 black-carp at dufu-fishing: UI displayed quote === expectedUnitPrice === ledger payout (60).
  const balanceBeforeV2Sell = state.balance;
  const sellV2Res = await ui.handleAction('sell-catch', 'v2-black-carp-1');
  assert.equal(sellV2Res.ok, true);
  const v2Expected = recordedExpectedPrices.find(item => item.catchId === 'v2-black-carp-1').expectedUnitPrice;
  const v2Paid = state.balance - balanceBeforeV2Sell;
  assert.equal(v2Expected, 60);
  assert.equal(v2Paid, v2Expected);

  // 6. Duplicate sell attempt is rejected.
  const dupSell = await ui.handleAction('sell-catch', 'v2-black-carp-1');
  assert.equal(dupSell.ok, false);
  assert.equal(dupSell.code, ECONOMY_CODES.CATCH_NOT_IN_BASKET);

  ui.dispose();
});

test('streetPlayControls shows dynamic food labels with primary interact key and supports en locale', () => {
  const crayfish1 = streetPlayControls({
    held: { kind: 'food', visual: 'spicy-crayfish' },
    food: { held: { id: 'spicy-crayfish', biteCount: 3 } },
  });
  assert.equal(crayfish1.buttons[0].action, 'bite');
  assert.equal(crayfish1.buttons[0].label, '剥虾壳');
  assert.equal(crayfish1.buttons[0].key, true);

  const crayfish2 = streetPlayControls({
    held: { kind: 'food', visual: 'spicy-crayfish' },
    food: { held: { id: 'spicy-crayfish', biteCount: 2 } },
  });
  assert.equal(crayfish2.buttons[0].label, '吃虾肉');
  assert.equal(crayfish2.buttons[0].key, true);

  const crayfish3 = streetPlayControls({
    held: { kind: 'food', visual: 'spicy-crayfish' },
    food: { held: { id: 'spicy-crayfish', biteCount: 1 } },
  });
  assert.equal(crayfish3.buttons[0].label, '擦擦手');
  assert.equal(crayfish3.buttons[0].key, true);

  const milkTea = streetPlayControls({
    held: { kind: 'food', visual: 'tea-cup' },
    food: { held: { id: 'milk-tea', biteCount: 3 } },
  });
  assert.equal(milkTea.buttons[0].label, '喝一口');
  assert.equal(milkTea.buttons[0].key, true);

  const baba = streetPlayControls({
    held: { kind: 'food', visual: 'sugar-oil-baba' },
    food: { held: { id: 'sugar-oil-baba', biteCount: 3 } },
  });
  assert.equal(baba.buttons[0].label, '咬一口');
  assert.equal(baba.buttons[0].key, true);

  const noodles = streetPlayControls({
    held: { kind: 'food', visual: 'noodle-bowl' },
    food: { held: { id: 'rice-noodles', biteCount: 3 } },
  });
  assert.equal(noodles.buttons[0].label, '嗦一口');
  assert.equal(noodles.buttons[0].key, true);

  // When a candidate claims the primary key, bite does not duplicate key: true
  const withCandidate = streetPlayControls({
    candidate: { interactionKind: 'river-bench' },
    held: { kind: 'food', visual: 'noodle-bowl' },
    food: { held: { id: 'rice-noodles', biteCount: 3 } },
  });
  const biteBtn = withCandidate.buttons.find(b => b.action === 'bite');
  assert.equal(biteBtn.label, '嗦一口');
  assert.equal(biteBtn.key, false);

  try {
    setLocale('en');
    const enCrayfish = streetPlayControls({
      held: { kind: 'food', visual: 'spicy-crayfish' },
      food: { held: { id: 'spicy-crayfish', biteCount: 3 } },
    });
    assert.equal(enCrayfish.buttons[0].label, 'Peel shell');
    assert.doesNotMatch(enCrayfish.buttons.map(b => b.label).join(' '), /\p{Script=Han}/u);
  } finally {
    setLocale(DEFAULT_LOCALE);
  }
});

test('night-market panel night-eat does not falsely report 已吃完 on first bites and reports finished on final bite', async () => {
  const doc = makeMockDoc();
  const baseState = {
    ...createEconomyState(),
    balance: 100,
    nightMarketHeldTicketId: 'night-market:op-cray-1',
    nightMarketTickets: {
      'night-market:op-cray-1': {
        id: 'night-market:op-cray-1',
        operationId: 'op-cray-1',
        status: 'picked_up',
        order: { itemId: 'spicy-crayfish', portionId: 'half-jin', spiceId: 'medium', flavorId: 'shiso-spicy', extras: [], amount: 48 },
      },
    },
  };
  const responses = [
    { ok: true, finished: false, remainingBites: 2, stepKind: 'peel', nextAction: { zh: '吃虾肉', en: 'Eat tail' }, snapshot: baseState },
    { ok: true, finished: false, remainingBites: 1, stepKind: 'eat', nextAction: { zh: '擦擦手', en: 'Wipe hands' }, snapshot: baseState },
    {
      ok: true,
      finished: true,
      remainingBites: 0,
      stepKind: 'cleanup',
      nextAction: null,
      snapshot: {
        ...baseState,
        nightMarketHeldTicketId: null,
        nightMarketTickets: {
          'night-market:op-cray-1': { ...baseState.nightMarketTickets['night-market:op-cray-1'], status: 'eaten' },
        },
      },
    },
  ];
  let callIndex = 0;
  const ui = createEconomyUi({
    doc,
    getLocationContext: () => ({ atNightMarket: true, foodShops: [] }),
    onFoodOrder: async () => ({ ok: true, snapshot: baseState }),
    onNightMarketPickup: async () => responses[callIndex++],
  });
  ui.render(baseState);
  await ui.handleAction('open-food', 'night-market');

  // Bite 1: peel shell -> must NOT say 已吃完
  await ui.handleAction('night-eat', 'op-cray-1');
  const html1 = doc.getElementById('shop-panel').innerHTML;
  assert.doesNotMatch(html1, /已吃完/);
  assert.match(html1, /剥完虾壳，还剩 2 步/);

  // Bite 2: eat tail -> must NOT say 已吃完
  await ui.handleAction('night-eat', 'op-cray-1');
  const html2 = doc.getElementById('shop-panel').innerHTML;
  assert.doesNotMatch(html2, /已吃完/);
  assert.match(html2, /吃完虾肉，还剩 1 步/);

  // Bite 3: cleanup / final step -> now says 已吃完。
  await ui.handleAction('night-eat', 'op-cray-1');
  const html3 = doc.getElementById('shop-panel').innerHTML;
  assert.match(html3, /已吃完。/);

  ui.dispose();
});

test('WP-03: inventory reads real vehiclePurchaseIds, vehicleRental and homes fields and hides expired/empty assets', () => {
  const doc = makeMockDoc();
  const bag = doc.getElementById('inventory-panel');
  const ui = createEconomyUi({
    doc,
    onHousingAction: async () => ({ ok: true, code: ECONOMY_CODES.OK }),
  });
  try {
    // 1. Empty state: no vehicles, no housing, shows empty note
    const emptyState = createEconomyState();
    ui.render(emptyState);
    assert.match(bag.innerHTML, /data-inventory-empty="true"/);
    assert.doesNotMatch(bag.innerHTML, /id="private-garage"/);
    assert.doesNotMatch(bag.innerHTML, /data-vehicle-category=/);

    // 2. Purchased vehicle (vehiclePurchaseIds + inventory)
    const purchased = purchase(
      { ...createEconomyState(), balance: 3000 },
      { operationId: 'wp03-buy-bike', sku: 'folding-bike', quantity: 1 },
    );
    assert.equal(purchased.ok, true);
    assert.equal(purchased.snapshot.vehiclePurchaseIds['folding-bike'], 'wp03-buy-bike');
    ui.render(purchased.snapshot);
    assert.doesNotMatch(bag.innerHTML, /data-inventory-empty="true"/);
    assert.match(bag.innerHTML, /data-sku="folding-bike"/);
    assert.match(bag.innerHTML, /大布·对半折/);

    // 3. Active vehicleRental renders in inventory; expired vehicleRental does not
    const nowMs = Date.now();
    const rented = rentVehicle(
      { ...createEconomyState(), balance: 500 },
      { operationId: 'wp03-rent-scooter', vehicleId: 'scooter', mode: 'day-rent', nowMs },
    );
    assert.equal(rented.ok, true);
    ui.render(rented.snapshot);
    assert.doesNotMatch(bag.innerHTML, /data-inventory-empty="true"/);
    assert.match(bag.innerHTML, /data-sku="scooter"/);

    const expiredRentalState = {
      ...createEconomyState(),
      vehicleRental: { kind: 'scooter', mode: 'day-rent', expiresAt: nowMs - 60_000 },
    };
    ui.render(expiredRentalState);
    assert.match(bag.innerHTML, /data-inventory-empty="true"/);
    assert.doesNotMatch(bag.innerHTML, /data-sku="scooter"/);

    // 4. Owned home and active leased home render in #private-garage; refunded expired lease does not
    const leasedHomeState = {
      ...createEconomyState(),
      homes: {
        'taiping-loft': {
          owned: false,
          lease: { mode: 'monthly', startedAt: nowMs - 3_600_000, expiresAt: nowMs + 86_400_000, deposit: 1850, depositRefunded: false },
        },
      },
    };
    ui.render(leasedHomeState);
    assert.doesNotMatch(bag.innerHTML, /data-inventory-empty="true"/);
    assert.match(bag.innerHTML, /id="private-garage"/);
    assert.match(bag.innerHTML, /太平街老城青年公寓/);
    assert.match(bag.innerHTML, /data-economy-action="home-end" data-sku="taiping-loft"/);

    const ownedHomeState = {
      ...createEconomyState(),
      homes: {
        'wuyi-studio': { owned: true },
      },
    };
    ui.render(ownedHomeState);
    assert.doesNotMatch(bag.innerHTML, /data-inventory-empty="true"/);
    assert.match(bag.innerHTML, /id="private-garage"/);
    assert.match(bag.innerHTML, /五一商圈精装一居/);
    assert.match(bag.innerHTML, /data-economy-action="home-spawn" data-sku="wuyi-studio"/);

    const endedLeaseState = {
      ...createEconomyState(),
      homes: {
        'taiping-loft': {
          owned: false,
          lease: { mode: 'nightly', startedAt: nowMs - 172_800_000, expiresAt: nowMs - 86_400_000, deposit: 200, depositRefunded: true },
        },
      },
    };
    ui.render(endedLeaseState);
    assert.match(bag.innerHTML, /data-inventory-empty="true"/);
    assert.doesNotMatch(bag.innerHTML, /id="private-garage"/);
  } finally {
    ui.dispose();
  }
});

test('WP-03: handleAction(open-fishing-gear) opens shop fishing gear section without UNKNOWN_SKU even from teaShopMode', async () => {
  const doc = makeMockDoc();
  const shop = doc.getElementById('shop-panel');
  let scrolledBlock = null;
  let focusedFishingControl = false;
  const mockFishingControl = {
    hidden: false,
    focus() {
      focusedFishingControl = true;
    },
  };
  const mockFishingSection = {
    scrollIntoView(opts) {
      scrolledBlock = opts?.block ?? 'default';
    },
    querySelectorAll() {
      return [mockFishingControl];
    },
  };
  shop.querySelector = selector => (selector === '#fishing-gear-section' ? mockFishingSection : null);

  const ui = createEconomyUi({
    doc,
    getLocationContext: () => ({ atShop: false, atDealer: false, atFishMarket: false }),
  });
  try {
    ui.render({ ...createEconomyState(), balance: 100 });
    // Enter teaShopMode first to ensure open-fishing-gear exits tea-only view
    ui.openTeaMenu('wuyi-tea');
    assert.doesNotMatch(shop.innerHTML, /id="fishing-gear-section"/);

    const result = await ui.handleAction('open-fishing-gear');
    assert.equal(result.ok, true);
    assert.equal(result.code, ECONOMY_CODES.OK);
    assert.equal(ui.getState().openPanel, 'shop');
    assert.equal(ui.getState().errorCode, null);
    assert.equal(shop.hidden, false);
    assert.equal(doc.getElementById('inventory-panel').hidden, true);
    assert.equal(scrolledBlock, 'start');
    assert.equal(focusedFishingControl, true);
    assert.match(shop.innerHTML, /id="fishing-gear-section"/);
    assert.match(shop.innerHTML, /data-sku="rod-rental"/);
    assert.match(shop.innerHTML, /data-sku="plain-bait-pack"/);
    assert.doesNotMatch(shop.innerHTML, /data-sku="(?:basic-rod|plain-bait)"/);
    assert.doesNotMatch(shop.innerHTML, /商品不存在/);
  } finally {
    ui.dispose();
  }
});
