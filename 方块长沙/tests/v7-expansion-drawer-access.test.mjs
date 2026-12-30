import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { appBody } from './helpers/app-vm.mjs';
import { createOverlayManager } from '../src/overlay-manager.mjs';
import {
  buildHomeLivingCard,
  buildPrecinctActivityCard,
  buildTransitRideCard,
} from '../src/expansion-panels-ui.mjs';

const stylesCss = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const bodySource = appBody()
  .replace(/^export\s+(?=(?:async\s+)?(?:function|const|let|var|class)\b)/gm, '')
  .replace(/\r?\nboot\(\)[\s\S]*$/, '');

class MiniEl {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.id = '';
    this.className = '';
    this.dataset = {};
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.hidden = false;
    this.disabled = false;
    this.inert = false;
    this.textContent = '';
    this.title = '';
    this.type = '';
    this.onclick = null;
    this.isConnected = true;
  }
  get firstChild() {
    return this.children[0] ?? null;
  }
  appendChild(child) {
    if (child) {
      child.parentNode = this;
      this.children.push(child);
    }
    return child;
  }
  append(...items) {
    for (const item of items) this.appendChild(item);
  }
  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx >= 0) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }
  replaceChildren(...items) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    for (const item of items) this.appendChild(item);
  }
  setAttribute(k, v) {
    this.attributes.set(k, String(v));
  }
  getAttribute(k) {
    return this.attributes.get(k) ?? null;
  }
  contains(node) {
    if (!node) return false;
    if (node === this) return true;
    return this.children.some(c => c.contains?.(node));
  }
  queryAll(pred) {
    const out = [];
    const walk = cur => {
      if (pred(cur)) out.push(cur);
      for (const c of cur.children ?? []) walk(c);
    };
    walk(this);
    return out;
  }
  focus() {}
  closest() {
    return null;
  }
}

function createFakeEnv({ lang = 'zh-CN' } = {}) {
  const body = new MiniEl('body');
  const welcome = new MiniEl('div');
  welcome.id = 'welcome';
  const toolbar = new MiniEl('div');
  toolbar.id = 'toolbar';
  const worldEl = new MiniEl('div');
  worldEl.id = 'world';
  const smartphoneShell = new MiniEl('dialog');
  smartphoneShell.id = 'smartphone-shell';
  smartphoneShell.open = false;
  smartphoneShell.close = () => { smartphoneShell.open = false; };
  const lightbox = new MiniEl('div');
  lightbox.id = 'postcard-lightbox';
  lightbox.hidden = true;
  const confirmDialog = new MiniEl('div');
  confirmDialog.id = 'confirm-dialog';
  confirmDialog.hidden = true;
  body.appendChild(welcome);
  body.appendChild(toolbar);
  body.appendChild(worldEl);
  body.appendChild(smartphoneShell);
  body.appendChild(lightbox);
  body.appendChild(confirmDialog);

  const listeners = new Map();
  const win = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    },
    dispatchEvent(event) {
      for (const fn of [...(listeners.get(event.type) ?? [])]) {
        fn(event);
        if (event.immediatePropagationStopped) break;
      }
    },
  };

  const doc = {
    body,
    documentElement: { dataset: {} },
    hidden: false,
    visibilityState: 'visible',
    activeElement: null,
    createElement: tag => new MiniEl(tag),
    createElementNS: (_ns, tag) => new MiniEl(tag),
    getElementById: id => body.queryAll(n => n.id === id)[0] ?? null,
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const overlays = createOverlayManager({ window: win, document: doc, worldEl });
  const toasts = [];
  const noop = () => {};

  const ctx = {
    console,
    setTimeout: () => 0,
    clearTimeout: () => {},
    Promise,
    Set,
    Map,
    URL,
    Date,
    JSON,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Error,
    TypeError,
    Event,
    EventTarget,
    performance,
    URLSearchParams,
    document: doc,
    window: win,
    overlays,
    toast: msg => toasts.push(String(msg)),
    clearToast: noop,
    createArrivalBannerTracker: () => ({ update() {} }),
    createExportLock: () => ({ lock: () => true, unlock() {} }),
    createUndergroundMapFocusState: () => ({}),
    createPlaySession: () => ({ panel: null, started: true, subscribe: () => noop }),
    createDialoguePicker: () => ({}),
    createEasterEggFeed: () => null,
    createActivityCoordinator: () => null,
    createVenueEntryInputGuard: () => ({}),
    streetLifeCatalog: { spots: [] },
    streetLifePlacesForMap: () => [],
    buildMetroSearchEntries: () => [],
    SURFACE_METRO_EXITS: [],
    dockVehicleKind: {},
    createAdaptiveStartupBudget: () => ({}),
    createBootPrefetchStateMachine: () => ({}),
    createSpawnHydrationCoordinator: () => ({}),
    RENTAL_SHOPS: [],
    MILK_TEA_BRANDS: [],
    NOODLE_SHOPS: [],
    getLocale: () => lang,
    setLocale: noop,
    t: s => s,
    localizedText: obj => (lang === 'en' ? obj.en : obj.zh),
    syncStaticLocale: noop,
    formatCoins: n => `${n} 长沙币`,
    applyHudEntryMap: noop,
    buildPisTicker: null,
    buildEmoteWheel: null,
    EMOTES: [],
  };

  return { body, welcome, toolbar, smartphoneShell, win, doc, overlays, toasts, ctx };
}

test('W4-1: trigger mounts to body (not hidden #toolbar), keeps lazy loading, syncs aria-expanded and locale', async () => {
  for (const [lang, expectedLabel] of [['zh-CN', '生活'], ['en', 'City Life']]) {
    const { body, welcome, toolbar, win, doc, ctx } = createFakeEnv({ lang });
    let dynamicImportCount = 0;
    let bridgesLoadCount = 0;

    const vmBody = bodySource.replace(
      "import('./expansion-panels-ui.mjs')",
      '_importExpansionPanelsUi()',
    );
    runInNewContext(
      `${vmBody}
       const __bridges = {
         transit: { getSnapshot: () => ({ active: false, mode: 'none' }) },
         intercity: { getSnapshot: () => ({ activeMode: null, maglev: { status: 'idle' }, rail: { state: 'idle' } }) },
         homeLiving: { getHomeState: () => ({ mounted: true, homeId: 'wuyi-studio' }), getToysState: () => ({}) },
         precincts: { update: () => ({ nearestPrecinct: null }) },
       };
       world = {
         getState: () => ({ x: 0, z: 0 }),
         ensureExpansionBridgesLoaded: async () => { _bridgesLoaded(); return __bridges; },
         getExpansionBridges: () => __bridges,
       };
       mountV7Overlays();`,
      {
        ...ctx,
        _bridgesLoaded: () => { bridgesLoadCount += 1; },
        _importExpansionPanelsUi: async () => {
          dynamicImportCount += 1;
          return { buildHomeLivingCard, buildPrecinctActivityCard, buildTransitRideCard };
        },
      },
    );

    const btn = doc.getElementById('expansion-drawer-button');
    assert.ok(btn, 'trigger button must exist');
    assert.equal(btn.parentNode, body, 'trigger button must be mounted to visible HUD root (body), not #toolbar');
    assert.equal(toolbar.children.length, 0, '#toolbar must remain untouched');
    assert.equal(welcome.children.length, 0, '#welcome must remain untouched');
    assert.equal(btn.children[0]?.textContent, expectedLabel);
    assert.equal(btn.getAttribute('aria-controls'), 'v7-expansion-drawer');
    assert.equal(btn.getAttribute('aria-expanded'), 'false');
    assert.equal(dynamicImportCount, 0, 'lazy import must not fire before click');
    assert.equal(bridgesLoadCount, 0, 'bridges must not load before click');

    // Click to open
    btn.onclick();
    await new Promise(r => setImmediate(r));
    assert.equal(dynamicImportCount, 1);
    assert.equal(bridgesLoadCount, 1);
    assert.equal(win.__v7ExpansionPanels.isOpen(), true);
    assert.equal(btn.getAttribute('aria-expanded'), 'true');

    // Click again to close
    btn.onclick();
    assert.equal(win.__v7ExpansionPanels.isOpen(), false);
    assert.equal(btn.getAttribute('aria-expanded'), 'false');
  }
});

test('W4-1: Escape closes drawer via overlays without stealing modal priority, and smartphone/panel auto-closes drawer', async () => {
  const { smartphoneShell, win, doc, overlays, ctx } = createFakeEnv();
  const vmBody = bodySource.replace(
    "import('./expansion-panels-ui.mjs')",
    '_importExpansionPanelsUi()',
  );

  const hooks = runInNewContext(
    `${vmBody}
     const __bridges = {
       transit: { getSnapshot: () => ({ active: false, mode: 'none' }) },
       intercity: { getSnapshot: () => ({ activeMode: null, maglev: { status: 'idle' }, rail: { state: 'idle' } }) },
       homeLiving: { getHomeState: () => ({ mounted: true }), getToysState: () => ({}) },
       precincts: { update: () => ({ nearestPrecinct: null }) },
     };
     overlays = _overlays;
     world = {
       getState: () => ({ x: 0, z: 0 }),
       ensureExpansionBridgesLoaded: async () => __bridges,
       getExpansionBridges: () => __bridges,
     };
     mountV7Overlays();
     ({ syncModalOverlay, session });`,
    {
      ...ctx,
      _overlays: overlays,
      _importExpansionPanelsUi: async () => ({
        buildHomeLivingCard,
        buildPrecinctActivityCard,
        buildTransitRideCard,
      }),
    },
  );

  // 1) Open drawer -> Escape closes it and stops propagation
  await win.__v7ExpansionPanels.open('transit');
  assert.equal(win.__v7ExpansionPanels.isOpen(), true);

  let prevented = false;
  let stopped = false;
  win.dispatchEvent({
    type: 'keydown',
    key: 'Escape',
    code: 'Escape',
    repeat: false,
    defaultPrevented: false,
    preventDefault() { prevented = true; this.defaultPrevented = true; },
    stopImmediatePropagation() { stopped = true; this.immediatePropagationStopped = true; },
  });
  assert.equal(prevented, true, 'overlays must preventDefault on Escape');
  assert.equal(stopped, true, 'overlays must stopImmediatePropagation so settings panel does not open');
  assert.equal(win.__v7ExpansionPanels.isOpen(), false);
  assert.equal(doc.getElementById('expansion-drawer-button').getAttribute('aria-expanded'), 'false');

  // 2) Modal priority & mutual exclusion: opening npc-dialog (modal) auto-closes drawer, and Escape closes modal
  await win.__v7ExpansionPanels.open('home');
  let modalClosed = false;
  overlays.open('npc-dialog', { layer: 'modal', onClose: () => { modalClosed = true; } });
  assert.equal(win.__v7ExpansionPanels.isOpen(), false, 'opening higher-priority modal must auto-close drawer');
  win.dispatchEvent({
    type: 'keydown',
    key: 'Escape',
    code: 'Escape',
    repeat: false,
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
    stopImmediatePropagation() { this.immediatePropagationStopped = true; },
  });
  assert.equal(modalClosed, true, 'higher-priority modal must close on Escape');

  // 3) Opening smartphone auto-closes drawer via syncModalOverlay
  smartphoneShell.open = true;
  hooks.syncModalOverlay();
  assert.equal(win.__v7ExpansionPanels.isOpen(), false, 'opening smartphone must auto-close drawer');
  smartphoneShell.open = false;

  // 4) Opening map panel auto-closes drawer via syncModalOverlay
  await win.__v7ExpansionPanels.open('precinct');
  assert.equal(win.__v7ExpansionPanels.isOpen(), true);
  hooks.session.panel = 'map-panel';
  hooks.syncModalOverlay();
  assert.equal(win.__v7ExpansionPanels.isOpen(), false, 'opening map-panel must auto-close drawer');
});

test('W4-1: maglev & rail onSkipStop / onAlight drive intercity bridge cleanly without getting stuck', async () => {
  const { win, overlays, toasts, ctx } = createFakeEnv();
  const vmBody = bodySource.replace(
    "import('./expansion-panels-ui.mjs')",
    '_importExpansionPanelsUi()',
  );

  let maglevStatus = 'riding';
  let activeMode = 'maglev';
  let stepCalls = 0;
  let alightCalls = 0;

  runInNewContext(
    `${vmBody}
     overlays = _overlays;
     toast = _toast;
     world = {
       getState: () => ({ x: 0, z: 0 }),
       ensureExpansionBridgesLoaded: async () => __bridges,
       getExpansionBridges: () => __bridges,
     };
     mountV7Overlays();`,
    {
      ...ctx,
      _overlays: overlays,
      _toast: msg => toasts.push(String(msg)),
      __bridges: {
        transit: { getSnapshot: () => ({ active: false, mode: 'none' }) },
        intercity: {
          getSnapshot: () => ({
            activeMode,
            maglev: {
              status: maglevStatus,
              fromStationId: 'maglev-south',
              toStationId: 'maglev-airport',
              fareYuan: 20,
            },
            rail: { state: 'idle' },
          }),
          step: dt => {
            stepCalls += 1;
            if (maglevStatus === 'riding' && dt >= 100) maglevStatus = 'portalTransition';
            else if (maglevStatus === 'portalTransition') maglevStatus = 'arrivedPortal';
            return { activeMode, maglev: { status: maglevStatus } };
          },
          alight: () => {
            alightCalls += 1;
            if (maglevStatus !== 'arrived' && maglevStatus !== 'arrivedPortal') {
              return { ok: false, code: 'MAGLEV_NOT_ARRIVED' };
            }
            maglevStatus = 'idle';
            activeMode = null;
            return { ok: true, mode: 'maglev' };
          },
        },
        homeLiving: { getHomeState: () => ({ mounted: true }), getToysState: () => ({}) },
        precincts: { update: () => ({ nearestPrecinct: null }) },
      },
      _importExpansionPanelsUi: async () => ({
        buildHomeLivingCard,
        buildPrecinctActivityCard,
        buildTransitRideCard,
      }),
    },
  );

  const card1 = await win.__v7ExpansionPanels.open('transit');
  assert.equal(card1.dataset.mode, 'maglev');

  // Click skip-stop while riding -> advances to arrivedPortal + toast
  const skipBtn = card1.queryAll(n => n.dataset?.action === 'skip-stop')[0];
  assert.ok(skipBtn && !skipBtn.disabled, 'maglev skip-stop should be enabled while riding');
  skipBtn.onclick();
  await new Promise(r => setImmediate(r));
  assert.equal(maglevStatus, 'arrivedPortal');
  assert.ok(stepCalls >= 2);
  assert.ok(toasts.some(m => m.includes('磁浮')));

  // Reset to riding and click alight directly -> must auto-advance and alight cleanly!
  maglevStatus = 'riding';
  const card2 = await win.__v7ExpansionPanels.render('transit');
  const alightBtn = card2.queryAll(n => n.dataset?.action === 'alight')[0];
  await alightBtn.onclick();
  await new Promise(r => setImmediate(r));
  assert.equal(alightCalls, 1);
  assert.equal(maglevStatus, 'idle');
  assert.equal(activeMode, null);
});

test('W4-1: styles.css keeps #toolbar hidden, preserves V7:BEGIN marker, and sizes #expansion-drawer-button >= 44x44', () => {
  assert.match(stylesCss, /\/\* V7:BEGIN expansion-panels \*\//);
  assert.match(stylesCss, /#toolbar[^{]*\{[^}]*display\s*:\s*none\s*!important/);
  assert.match(stylesCss, /#expansion-drawer-button\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/s);
  assert.match(stylesCss, /body\[data-play-mode="explore"\]\[data-panel=""\]:not\(\.photo-mode\)\s+#expansion-drawer-button/);
});
