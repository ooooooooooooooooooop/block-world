import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { ACTIVITIES, PRODUCTS } from '../src/economy-catalog.mjs';
import { createEconomyState, ECONOMY_CODES, equip, gift, purchase, settle, use } from '../src/economy-core.mjs';
import { createEconomyUi, formatEconomyError } from '../src/economy-ui.mjs';
import { streetPlayControls } from '../src/game-hud.mjs';
import { DEFAULT_LOCALE, setLocale } from '../src/i18n.mjs';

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

test('economy-ui renders all 8 products, 2 activities, live wallet balance and empty inventory', () => {
  const doc = makeMockDoc();
  const ui = createEconomyUi({ doc });
  const initial = createEconomyState();
  ui.render(initial);

  assert.equal(doc.getElementById('wallet-balance').textContent, '0');
  assert.match(doc.getElementById('wallet-button').getAttribute('aria-label'), /0 长沙币/);

  const shopHtml = doc.getElementById('shop-panel').innerHTML;
  for (const [sku, item] of Object.entries(PRODUCTS)) {
    assert.match(shopHtml, new RegExp(`data-sku="${sku}"`), `missing sku ${sku}`);
    assert.ok(shopHtml.includes(item.name), `missing product name ${item.name}`);
  }
  for (const activity of Object.values(ACTIVITIES)) {
    assert.ok(shopHtml.includes(activity.name), `missing activity name ${activity.name}`);
  }

  const invHtml = doc.getElementById('inventory-panel').innerHTML;
  assert.match(invHtml, /背包还是空的/);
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

  // Buy hot milk tea (8) x2
  const buyTea1 = await ui.handleAction('purchase', 'hot-milk-tea');
  assert.equal(buyTea1.ok, true);
  assert.equal(doc.getElementById('wallet-balance').textContent, '87');
  await ui.handleAction('purchase', 'hot-milk-tea');
  assert.equal(doc.getElementById('wallet-balance').textContent, '79');

  // Buy glow bracelet (35) and equip it
  const buyBracelet = await ui.handleAction('purchase', 'glow-bracelet');
  assert.equal(buyBracelet.ok, true);
  assert.equal(doc.getElementById('wallet-balance').textContent, '44');
  const eqRes = await ui.handleAction('equip', 'glow-bracelet');
  assert.equal(eqRes.ok, true);
  assert.match(doc.getElementById('inventory-panel').innerHTML, /已装备/);

  // Use one hot milk tea and gift the other
  const useRes = await ui.handleAction('use', 'hot-milk-tea');
  assert.equal(useRes.ok, true);
  const giftRes = await ui.handleAction('gift', 'hot-milk-tea');
  assert.equal(giftRes.ok, true);
  assert.deepEqual(events.at(-1), ['gift', 'hot-milk-tea', 'npc:zhou']);

  // Trying to buy funny-mask (80) with balance 44 shows insufficient funds error
  const failBuy = await ui.handleAction('purchase', 'funny-mask');
  assert.equal(failBuy.ok, false);
  assert.equal(failBuy.code, ECONOMY_CODES.INSUFFICIENT_FUNDS);
  assert.ok(doc.getElementById('shop-panel').innerHTML.includes(formatEconomyError(ECONOMY_CODES.INSUFFICIENT_FUNDS)));

  // Gifting when no target nearby returns invalid_target
  await ui.handleAction('purchase', 'iced-drink');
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
  for (const id of ['journey-button', 'camera-button', 'album-button', 'guide-button', 'touch-photo']) {
    assert.match(toolsMenuMatch[0], new RegExp(`id="${id}"`), `${id} must be inside #tools-menu`);
  }
  const touchActionsMatch = html.match(/<div id="touch-actions">[\s\S]*?<\/div>/);
  assert.ok(touchActionsMatch);
  assert.doesNotMatch(touchActionsMatch[0], /id="touch-photo"/);
});

test('streetPlayControls removes catch-photo/photo and provides sandbox street actions', () => {
  const fishingCaught = streetPlayControls({
    spot: { interactionKind: 'river-fishing' },
    river: { phase: 'caught', catch: { name: '湘江翘嘴', nameEn: 'Topmouth culter' }, quip: '好大一条！' },
  });
  assert.deepEqual(fishingCaught.buttons.map(b => b.action), ['hold', 'release', 'exit']);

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
