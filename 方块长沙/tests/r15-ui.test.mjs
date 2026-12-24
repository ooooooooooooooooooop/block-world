import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { streetPlayControls } from '../src/game-hud.mjs';
import { createEconomyUi, ECONOMY_KIND_LABELS } from '../src/economy-ui.mjs';
import { buildSharedRideSheet } from '../src/mobility-sheet-ui.mjs';
import { createOverlayManager } from '../src/overlay-manager.mjs';

function createFakeEl(tagName = 'div') {
  const attrs = new Map();
  const children = [];
  const listeners = new Map();
  return {
    tagName: tagName.toUpperCase(),
    className: '',
    textContent: '',
    innerHTML: '',
    hidden: false,
    disabled: false,
    dataset: {},
    style: {},
    children,
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.get(k) ?? null; },
    append(...nodes) { children.push(...nodes); },
    appendChild(node) { children.push(node); return node; },
    replaceChildren(...nodes) { children.length = 0; children.push(...nodes); },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    focus() {},
  };
}

function createFakeDoc() {
  return {
    activeElement: null,
    body: createFakeEl('body'),
    createElement(tag) { return createFakeEl(tag); },
    createElementNS(_ns, tag) { return createFakeEl(tag); },
    addEventListener() {},
    getElementById() { return null; },
  };
}

test('R15 WP-D: single [E] badge prefers counter service on overlap and skips distant exits', () => {
  const venue = { id: 'hospital-1', name: '口腔医院', kind: 'civic', portalId: 'p-hosp' };
  const overlap = streetPlayControls({
    venue: { venue, inside: true, station: { id: 'concierge' }, atExit: true, allowIndependentExit: true },
  });
  assert.equal(overlap.buttons.filter(b => b.key === true).length, 1);
  assert.equal(overlap.buttons.find(b => b.action === 'venue-service')?.key, true);
  assert.equal(overlap.buttons.find(b => b.action === 'venue-service')?.value, 'concierge');
  assert.equal(overlap.buttons.find(b => b.action === 'venue-exit')?.key, false);

  const far = streetPlayControls({
    venue: { venue, inside: true, station: null, atExit: false, allowIndependentExit: true },
  });
  assert.equal(far.buttons.filter(b => b.key === true).length, 0);
  assert.equal(far.buttons.find(b => b.action === 'venue-exit')?.key, false);
});

test('R15 WP-D: wuyi-tea candidate emits tea-menu action with wuyi-tea value', () => {
  const controls = streetPlayControls({
    candidate: { id: 'wuyi-tea', name: '湘韵茶铺', kind: 'tea' },
  });
  const btn = controls.buttons.find(b => b.action === 'tea-menu');
  assert.ok(btn, 'tea candidate must emit tea-menu action');
  assert.equal(btn.value, 'wuyi-tea');
  assert.equal(btn.key, true);
});

test('R15 WP-D: openTeaMenu opens dedicated tea catalog without fashion/vehicles/housing and clears serviceShopId', () => {
  const shopPanel = createFakeEl('section');
  const inventoryPanel = createFakeEl('section');
  const doc = createFakeDoc();
  const ui = createEconomyUi({
    doc,
    shopPanel,
    inventoryPanel,
    onServicePurchase: async () => ({ ok: true }),
    onFoodOrder: async () => ({ ok: true }),
  });

  // First simulate opening a normal shop and selecting a service shop
  ui.open('shop');
  assert.equal(ui.openTeaMenu('wuyi-tea'), true);
  assert.equal(shopPanel.hidden, false);
  assert.match(shopPanel.innerHTML, /湘韵茶铺/);
  assert.match(shopPanel.innerHTML, /data-tea-anchor="wuyi-tea"/);
  assert.match(shopPanel.innerHTML, /id="city-food-counter"/);
  assert.doesNotMatch(shopPanel.innerHTML, /id="city-service-shop"/);
  assert.doesNotMatch(shopPanel.innerHTML, /id="vehicle-picker"/);
  assert.doesNotMatch(shopPanel.innerHTML, /街头玩具与装扮/);

  // Reopening generic shop leaves tea mode cleanly
  ui.open('shop');
  assert.match(shopPanel.innerHTML, /街头小店/);
});

test('R15 WP-D: inventory shows zero-asset empty state without store catalog and labels phone as 手机', () => {
  assert.equal(ECONOMY_KIND_LABELS.phone, '手机');
  const shopPanel = createFakeEl('section');
  const inventoryPanel = createFakeEl('section');
  const ui = createEconomyUi({
    doc: createFakeDoc(),
    shopPanel,
    inventoryPanel,
  });
  ui.render({ balance: 0, inventory: {}, equipment: {}, fishBasket: {}, ledger: [] }, { available: true });
  assert.match(inventoryPanel.innerHTML, /data-inventory-empty="true"/);
  assert.doesNotMatch(inventoryPanel.innerHTML, /门店位置/);
  assert.doesNotMatch(inventoryPanel.innerHTML, /id="vehicle-picker"/);
});

test('R15 WP-D: buildSharedRideSheet shows earn button only when balance is insufficient', () => {
  const doc = createFakeDoc();
  let called = 0;
  const lowCard = buildSharedRideSheet(doc, {
    candidate: { vehicleKind: 'bike', shared: true, distance: 1.2, label: '共享单车' },
    balance: 0,
    requiredFare: 2,
    onOpenDelivery: () => { called += 1; },
  });
  const actionsLow = lowCard.children.find(c => c.className === 'v7-mobility-actions');
  const earnBtn = actionsLow?.children.find(c => c.dataset?.mobilityAction === 'open-delivery');
  assert.ok(earnBtn, 'must show earn button when balance is insufficient');
  assert.equal(earnBtn.textContent, '去顺路跑腿挣钱');
  earnBtn.onclick();
  assert.equal(called, 1);

  const okCard = buildSharedRideSheet(doc, {
    candidate: { vehicleKind: 'bike', shared: true, distance: 1.2, label: '共享单车' },
    balance: 20,
    requiredFare: 2,
    onOpenDelivery: () => { called += 1; },
  });
  const actionsOk = okCard.children.find(c => c.className === 'v7-mobility-actions');
  const noEarnBtn = actionsOk?.children.find(c => c.dataset?.mobilityAction === 'open-delivery');
  assert.equal(noEarnBtn, undefined, 'must not show earn button when balance is sufficient');
});

test('R15 WP-D: overlay-manager ignores defaultPrevented popstate', () => {
  const listeners = new Map();
  const win = {
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type) { listeners.delete(type); },
  };
  const doc = { hidden: false, visibilityState: 'visible', addEventListener() {}, removeEventListener() {}, activeElement: null };
  const manager = createOverlayManager({ window: win, document: doc });
  let closed = false;
  manager.open('shop-panel', { layer: 'modal', onClose: () => { closed = true; } });
  listeners.get('popstate')?.({ defaultPrevented: true });
  assert.equal(closed, false, 'defaultPrevented popstate must not close next overlay layer');
  manager.dispose();
});

test('R15 WP-D: index.html and styles.css meet R15 contract', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /id="start-button"[^>]*disabled/);
  assert.match(html, /id="phone-close-button"[^>]*>返回游戏</);

  const css = fs.readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(css, /data-sheet-collapsed="true"\]\)\s*\.map-view/);
  assert.match(css, /#route-card \.route-card-actions\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(css, /#route-card \.route-card-actions > button\s*\{[^}]*white-space:\s*nowrap/);
  assert.match(css, /#r13-work-orders \.r13-work-order-btn/);
  assert.match(css, /#phone-close-button/);
});
