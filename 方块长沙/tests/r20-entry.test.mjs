import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {appBody} from './helpers/app-vm.mjs';
import {DELIVERY_INTERACTION_ROUTES} from '../src/delivery-routes.mjs';
import {MILK_TEA_BRANDS, quoteMilkTeaOrder} from '../src/changsha-milktea.mjs';
import {NOODLE_MAINS, NOODLE_SHOPS, quoteNoodleBowl} from '../src/noodle-shop.mjs';
import {BARBER_SERVICES, BARBER_SHOP, FASHION_ITEMS, FASHION_SHOP, SERVICE_SHOPS, getShopCatalog} from '../src/fashion-barber.mjs';
import {streetLifePlacesForMap} from '../src/city-experience.mjs';
import {createSmartphoneOS, PHONE_APPS} from '../src/smartphone-os.mjs';
import {resolvePhoneLayoutMode} from '../src/overlay-manager.mjs';

const streetLifeCatalog = JSON.parse(readFileSync(new URL('../data/street-life.json', import.meta.url), 'utf8'));

function extractFn(src, signature) {
  const start = src.indexOf(signature);
  assert.notEqual(start, -1, `missing ${signature} in src/app.mjs`);
  let parenDepth = 0;
  let bodyStart = -1;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let escaped = false;
  for (let i = start; i < src.length; i++) {
    const ch = src[i];
    if (escaped) { escaped = false; continue; }
    if (ch === '\\') { escaped = true; continue; }
    if (inSingle) { if (ch === "'") inSingle = false; continue; }
    if (inDouble) { if (ch === '"') inDouble = false; continue; }
    if (inTemplate) { if (ch === '`') inTemplate = false; continue; }
    if (ch === "'") { inSingle = true; continue; }
    if (ch === '"') { inDouble = true; continue; }
    if (ch === '`') { inTemplate = true; continue; }
    if (bodyStart === -1) {
      if (ch === '(') parenDepth++;
      else if (ch === ')') parenDepth--;
      else if (ch === '{' && parenDepth === 0) { bodyStart = i; break; }
    }
  }
  assert.notEqual(bodyStart, -1, `missing body for ${signature}`);
  let depth = 0;
  inSingle = false;
  inDouble = false;
  inTemplate = false;
  escaped = false;
  for (let i = bodyStart; i < src.length; i++) {
    const ch = src[i];
    if (escaped) { escaped = false; continue; }
    if (ch === '\\') { escaped = true; continue; }
    if (inSingle) { if (ch === "'") inSingle = false; continue; }
    if (inDouble) { if (ch === '"') inDouble = false; continue; }
    if (inTemplate) { if (ch === '`') inTemplate = false; continue; }
    if (ch === "'") { inSingle = true; continue; }
    if (ch === '"') { inDouble = true; continue; }
    if (ch === '`') { inTemplate = true; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`unterminated function for ${signature}`);
}

function makeEl(id = '', tag = 'div') {
  const children = [];
  const listeners = new Map();
  const attrs = new Map();
  const el = {
    id,
    tagName: tag.toUpperCase(),
    className: '',
    hidden: false,
    disabled: false,
    textContent: '',
    dataset: {},
    focused: false,
    removed: false,
    onclick: null,
    open: false,
    children,
    parentElement: null,
    append(...nodes) {
      for (const n of nodes) {
        if (n && typeof n === 'object') n.parentElement = el;
        children.push(n);
      }
    },
    replaceChildren(...nodes) {
      children.length = 0;
      el.append(...nodes);
    },
    remove() { this.removed = true; },
    focus() { this.focused = true; },
    blur() { this.focused = false; },
    close() {
      this.open = false;
      this.dispatchEvent({type: 'close', target: this});
    },
    setAttribute(name, value) {
      attrs.set(name, String(value));
      if (name.startsWith('data-')) {
        const camel = name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        this.dataset[camel] = String(value);
      }
    },
    getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null; },
    hasAttribute(name) { return attrs.has(name); },
    removeAttribute(name) { attrs.delete(name); },
    toggleAttribute(name, force) {
      const next = force === undefined ? !attrs.has(name) : Boolean(force);
      if (next) attrs.set(name, '');
      else attrs.delete(name);
      return next;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(event) {
      const ev = event && typeof event === 'object' ? event : {type: String(event)};
      if (!(ev instanceof Event) && !ev.target) ev.target = el;
      let defaultPrevented = false;
      if (typeof ev.preventDefault !== 'function') {
        ev.preventDefault = () => { defaultPrevented = true; };
      }
      for (const fn of listeners.get(ev.type) ?? []) {
        fn(ev);
      }
      return !defaultPrevented && !ev.defaultPrevented;
    },
    querySelector(selector) {
      const mClass = selector.match(/^\.([\w-]+)$/);
      const mAttr = selector.match(/^\[([\w-]+)="([^"]+)"\]$/);
      const walk = node => {
        for (const child of node.children ?? []) {
          if (!child || typeof child !== 'object') continue;
          if (mClass && String(child.className || '').split(/\s+/).includes(mClass[1])) return child;
          if (mAttr) {
            const attrVal = child.getAttribute?.(mAttr[1]);
            const camel = mAttr[1].startsWith('data-')
              ? mAttr[1].slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())
              : null;
            const dataVal = camel ? child.dataset?.[camel] : undefined;
            if (attrVal === mAttr[2] || dataVal === mAttr[2]) return child;
          }
          const nested = walk(child);
          if (nested) return nested;
        }
        return null;
      };
      return walk(el);
    },
    click() {
      this.onclick?.();
      this.dispatchEvent({type: 'click', target: this});
    },
  };
  return el;
}

test('R20 WP-C: entry warmup triggers asynchronously only when welcome is stable and creator is interactive, skips saveData/hidden/weak-network, and invalidates stale results without cancelling shared import', async () => {
  const rawAppSrc = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
  assert.match(rawAppSrc, /import\s*\{[^}]*warmEntryModules[^}]*\}\s*from\s*'\.\/gameplay-runtime-loader\.mjs'/);
  assert.match(rawAppSrc, /getStreetSnapshot:\s*streetLifeHudSnapshot\s*,\s*openStreetDetail:\s*openStreetLifeDetail/);
  const src = appBody();

  const fns = [
    extractFn(src, 'function invalidateEntryModuleWarmup('),
    extractFn(src, 'function isWelcomeEntryStableForWarmup('),
    extractFn(src, 'function scheduleEntryModuleWarmup('),
  ].join('\n');

  const welcomeEl = makeEl('welcome');
  let warmCalls = 0;
  let resolveWarm = null;
  let sideEffects = 0;
  const timers = [];

  const sandbox = {
    $: id => (id === 'welcome' ? welcomeEl : null),
    welcomeStableForWarmup: false,
    entryWarmGen: 0,
    entryWarmScheduled: null,
    entryWarmState: {status: 'idle', gen: 0, result: null},
    session: {started: false},
    enteringWorld: false,
    startingWorld: false,
    appSuspended: false,
    isCharacterCreatorOpen: () => false,
    setTimeout(fn) {
      const id = timers.length + 1;
      timers.push({id, fn, cleared: false});
      return id;
    },
    clearTimeout(id) {
      const entry = timers.find(t => t.id === id);
      if (entry) entry.cleared = true;
    },
    globalThis: {
      navigator: {connection: {saveData: false, effectiveType: '4g'}},
      document: {hidden: false},
    },
    warmEntryModules: () => {
      warmCalls += 1;
      return new Promise(resolve => { resolveWarm = resolve; });
    },
    createJourney: () => { sideEffects += 1; },
    saveProgress: () => { sideEffects += 1; },
    bindEconomy: () => { sideEffects += 1; },
    ensureGameplayHud: () => { sideEffects += 1; },
  };

  const api = runInNewContext(`${fns}\n({invalidateEntryModuleWarmup, isWelcomeEntryStableForWarmup, scheduleEntryModuleWarmup})`, sandbox);

  // Not ready yet -> deferred
  assert.equal(api.scheduleEntryModuleWarmup('early').status, 'deferred');
  assert.equal(warmCalls, 0);

  // Welcome stable + creator open
  sandbox.welcomeStableForWarmup = true;
  sandbox.isCharacterCreatorOpen = () => true;

  // Skip saveData / hidden / weak-network
  sandbox.globalThis.navigator.connection = {saveData: true, effectiveType: '4g'};
  assert.equal(api.scheduleEntryModuleWarmup('saveData').reason, 'saveData');

  sandbox.globalThis.navigator.connection = {saveData: false, effectiveType: '3g'};
  assert.equal(api.scheduleEntryModuleWarmup('weak').reason, 'weak-network');

  sandbox.globalThis.navigator.connection = {saveData: false, effectiveType: '4g'};
  sandbox.globalThis.document.hidden = true;
  assert.equal(api.scheduleEntryModuleWarmup('hidden').reason, 'hidden');
  assert.equal(warmCalls, 0);

  // Ready & normal network -> scheduled asynchronously (non-blocking) & coalesced
  sandbox.globalThis.document.hidden = false;
  const first = api.scheduleEntryModuleWarmup('creator-open');
  const second = api.scheduleEntryModuleWarmup('welcome-stable');
  assert.equal(first.status, 'scheduled');
  assert.equal(second.status, 'scheduled');
  assert.equal(timers.length, 1);
  assert.equal(warmCalls, 0, 'must not block synchronously');

  // Run scheduled timer -> invokes warmEntryModules without touching journey/save/economy/HUD
  timers[0].fn();
  await Promise.resolve();
  assert.equal(warmCalls, 1);
  assert.equal(sideEffects, 0);

  // Invalidate on anchor change / exit while warmEntryModules is still in flight
  const invalidated = api.invalidateEntryModuleWarmup('anchor-change');
  assert.equal(invalidated.status, 'invalidated');
  const genAfterInvalidate = sandbox.entryWarmGen;

  // Shared import finishes later: old result is ignored, state stays invalidated
  resolveWarm({status: 'ready', key: 'game-hud'});
  await new Promise(r => setImmediate(r));
  assert.equal(sandbox.entryWarmGen, genAfterInvalidate);
  assert.equal(sandbox.entryWarmState.status, 'invalidated');
  assert.equal(sideEffects, 0);
});

test('R20 WP-C: attemptId isolation across retries, R14 marks preserved, required module missing stops entry, single-bind retry, and mask vs input gate separation', async () => {
  const src = appBody();
  const fns = [
    extractFn(src, 'function entryNow('),
    extractFn(src, 'function createConfirmAttempt('),
    extractFn(src, 'function publishEntryAttemptsSnapshot('),
    extractFn(src, 'function beginEntryTiming('),
    extractFn(src, 'function finishEntryTiming('),
    extractFn(src, 'function recordEnterFrameTiming('),
    extractFn(src, 'function setEnterLoadingStage('),
    extractFn(src, 'function markEnterPhase('),
    extractFn(src, 'async function enterWorld('),
  ].join('\n');

  let clock = 100;
  const marks = [];
  const measures = [];
  const nodes = {
    loading: makeEl('loading'),
    'loading-text': makeEl('loading-text'),
    welcome: makeEl('welcome'),
    world: makeEl('world'),
    hud: makeEl('hud'),
  };
  let retryBtn = null;
  let retryClicks = 0;

  const sandbox = {
    $: id => (id === 'loading-retry' ? retryBtn : (nodes[id] ?? null)),
    t: s => s,
    document: {
      activeElement: makeEl('other'),
      createElement: () => {
        retryBtn = makeEl('loading-retry');
        retryBtn.remove = () => { retryBtn.removed = true; retryBtn = null; };
        return retryBtn;
      },
    },
    performance: {
      now: () => { clock += 5; return clock; },
      mark: name => marks.push(name),
      measure: (name, a, b) => measures.push([name, a, b]),
    },
    globalThis: {},
    entryAttemptGen: 1,
    entryAttemptSeq: 0,
    entryAttemptHistory: [],
    activeEntryTiming: null,
    enteringWorld: false,
    pendingEnterRetry: null,
    appSuspended: false,
    hudIds: ['hud'],
    last: 0,
    hud: null,
    journey: null,
    input: {},
    economyUi: {},
    scooterSession: {},
    session: {started: false, start() { this.started = true; }},
    bootOrchestrator: {markMilestone() {}, markPhase() {}},
    world: {
      isSpawnChunkHydrated: () => true,
      setWelcomePreview() {},
      getState: () => ({x: 0, y: 0, z: 0, blocked: false}),
    },
    setWelcomeEntryDisabled() {},
    setTargetStage() {},
    resetEnterWorldState() {},
    yieldNextRenderSlice: async () => {},
    syncAudioActivity() {},
    ensureGameplayRuntime: async () => null,
    ensureGameplayHud: async () => null,
    scheduleTick() {},
    waitFirstWorldFrame: async () => {},
    showDesktopKeyHint() {},
    scheduleDeferredEnterWork() {},
    console: {error() {}, warn() {}},
  };

  const api = runInNewContext(
    `${fns}\n({createConfirmAttempt, beginEntryTiming, finishEntryTiming, setEnterLoadingStage, enterWorld})`,
    sandbox,
  );

  // Attempt 1: required module missing (hud/journey null) -> stops entry, keeps mask, binds retry once
  const attempt1 = api.createConfirmAttempt('creator-confirm');
  const timing1 = api.beginEntryTiming({mode: 'default', id: 'wuyi', label: '五一广场', chunkKey: '-3_0'}, attempt1);
  sandbox.pendingEnterRetry = () => { retryClicks += 1; };
  const ok1 = await api.enterWorld();
  assert.equal(ok1, false);
  assert.equal(timing1.outcome, 'failed');
  assert.equal(timing1.failureReason, 'required-module-missing');
  assert.equal(nodes.loading.hidden, false);
  assert.ok(retryBtn, 'retry button must be shown when required module is missing');

  // Verify single-bind retry guard against rapid double clicks
  api.setEnterLoadingStage('retry-test', {retry: true, onRetry: () => { retryClicks += 1; }});
  const btnRef = retryBtn;
  btnRef.click();
  btnRef.click();
  assert.equal(retryClicks, 1, 'rapid double-click on retry must only fire once');

  // Attempt 2: world blocked -> entry gate rejects and preserves attempt 1 history
  const attempt2 = api.createConfirmAttempt('start');
  assert.notEqual(attempt2.attemptId, attempt1.attemptId);
  assert.ok(attempt2.confirmedAtMs > attempt1.confirmedAtMs);
  const timing2 = api.beginEntryTiming({mode: 'default', id: 'wuyi', label: '五一广场', chunkKey: '-3_0'}, attempt2);
  sandbox.hud = {update() {}};
  sandbox.journey = {};
  sandbox.world.getState = () => ({x: 0, y: 0, z: 0, blocked: {code: 'blocked'}});
  const ok2 = await api.enterWorld();
  assert.equal(ok2, false);
  assert.equal(timing2.outcome, 'failed');
  assert.equal(timing2.failureReason, 'entry-gate-incomplete');
  assert.equal(timing2.checks.spawnVisualReady, false);

  // Attempt 3: all gates pass -> separates maskHiddenAtMs and inputReadyAtMs, preserves R14 marks
  const attempt3 = api.createConfirmAttempt('start');
  const timing3 = api.beginEntryTiming({mode: 'default', id: 'wuyi', label: '五一广场', chunkKey: '-3_0'}, attempt3);
  sandbox.world.getState = () => ({x: 0, y: 0, z: 0, blocked: false});
  const ok3 = await api.enterWorld();
  assert.equal(ok3, true);
  assert.equal(timing3.outcome, 'ok');
  assert.equal(nodes.loading.hidden, true);
  assert.equal(nodes.welcome.hidden, true);
  assert.equal(nodes.world.focused, true);
  assert.ok(Number.isFinite(timing3.maskHiddenAtMs));
  assert.ok(Number.isFinite(timing3.inputReadyAtMs));
  assert.ok(timing3.inputReadyAtMs >= timing3.maskHiddenAtMs);
  assert.equal(sandbox.globalThis.__r20EntryAttempts.length, 3);
  assert.equal(sandbox.globalThis.__r20EntryAttempts[0].confirmedAt, attempt1.confirmedAtMs);
  assert.ok(marks.includes('r14-confirm-resident'));
  assert.ok(marks.includes('r14-enter-world-start'));
  assert.ok(marks.includes('r14-enter-movable'));
  assert.ok(measures.some(([name]) => name === 'r14-confirm-to-movable'));
});

test('R20 WP-C: openStreetDetail(work) renders real delivery DOM via bindSmartphone renderPhonePanes when phone is closed or on another app', () => {
  const src = appBody();
  const fns = [
    extractFn(src, 'function bindSmartphone('),
    extractFn(src, 'function resolveStreetShopLowestOffer('),
    extractFn(src, 'function isWuyiTeaPlace('),
    extractFn(src, 'function getReadOnlyMapPlaces('),
    extractFn(src, 'function streetLifeHudSnapshot('),
    extractFn(src, 'function openStreetLifeDetail('),
  ].join('\n');

  const walkableRoute = DELIVERY_INTERACTION_ROUTES.find(r => r.walkable === true);
  assert.ok(walkableRoute, 'expected walkable delivery route');

  const shell = makeEl('smartphone-shell', 'dialog');
  const statusBar = makeEl('', 'div');
  statusBar.className = 'phone-status';
  const phoneHome = makeEl('phone-home', 'div');
  const phoneAppView = makeEl('phone-app-view', 'div');
  phoneAppView.hidden = true;
  const phoneAppTitle = makeEl('phone-app-title', 'h3');
  const phoneAppContent = makeEl('phone-app-content', 'div');
  const deliveryAppBtn = makeEl('', 'button');
  deliveryAppBtn.setAttribute('data-phone-app', 'delivery');
  const walletAppBtn = makeEl('', 'button');
  walletAppBtn.setAttribute('data-phone-app', 'wallet');
  phoneHome.append(deliveryAppBtn, walletAppBtn);
  shell.append(statusBar, phoneHome, phoneAppView, phoneAppContent);

  const phoneToggle = makeEl('phone-toggle', 'button');
  const phoneBack = makeEl('phone-back-button', 'button');
  const phoneHomeBtn = makeEl('phone-home-button', 'button');
  const nodes = {
    'smartphone-shell': shell,
    'phone-toggle': phoneToggle,
    'phone-home': phoneHome,
    'phone-app-view': phoneAppView,
    'phone-app-title': phoneAppTitle,
    'phone-app-content': phoneAppContent,
    'phone-back-button': phoneBack,
    'phone-home-button': phoneHomeBtn,
  };

  // Mimic game-hud.mjs click wiring: toggle opens shell; clicking [data-phone-app] dispatches phone-app-open
  phoneToggle.addEventListener('click', () => { shell.open = true; });
  for (const btn of [deliveryAppBtn, walletAppBtn]) {
    btn.addEventListener('click', () => {
      shell.dispatchEvent(new CustomEvent('phone-app-open', {
        bubbles: true,
        cancelable: true,
        detail: {
          appId: btn.dataset.phoneApp,
          closePhone: () => shell.close(),
          content: phoneAppContent,
        },
      }));
    });
  }

  const placedDeliveryTargets = [];
  let walletRenders = 0;
  let forbiddenCalls = 0;
  const activeRoute = {poiId: 'existing-route', reachable: true};
  const phoneOS = createSmartphoneOS();

  const sandbox = {
    $: id => nodes[id] ?? null,
    t: s => s,
    CustomEvent,
    window: {
      innerWidth: 1280,
      innerHeight: 720,
      addEventListener() {},
    },
    document: {
      createElement: tag => makeEl('', tag),
      querySelector: sel => shell.querySelector(sel),
    },
    PHONE_APPS,
    phoneOS,
    resolveSplitViewState: () => ({ok: false, splitView: null, unfolded: false}),
    resolvePhoneLayoutMode,
    session: {panel: null},
    closePanels() {},
    toastEpoch: 0,
    clearToast() {},
    overlays: {open() {}, close() {}},
    syncModalOverlay() {},
    syncPhoneStatus() {},
    syncPhoneApps: undefined,
    renderPhoneModels: undefined,
    taxiPhoneRefresh: undefined,
    driverPhoneRefresh: undefined,
    dismissDeliveryCompletedBanner() {},
    clearSharedRideMeterTimer() {},
    explorationVisible: () => true,
    graphicsPaused: false,
    appSuspended: false,
    scooterSession: null,
    economyUi: {
      renderPhoneWallet(target) {
        walletRenders += 1;
        const card = makeEl('', 'div');
        card.setAttribute('data-wallet-rendered', 'true');
        card.textContent = '钱包余额';
        target.replaceChildren(card);
      },
    },
    hud: {
      update() {},
      placePhoneDelivery(target) {
        placedDeliveryTargets.push(target);
        if (!target) return;
        const list = makeEl('', 'div');
        list.setAttribute('data-delivery-list', 'true');
        list.textContent = walkableRoute.name;
        target.append(list);
      },
    },
    world: {
      getVenueInteraction: () => ({inside: false}),
      getTravelState: () => ({x: MILK_TEA_BRANDS[0].x, z: MILK_TEA_BRANDS[0].z}),
      getState: () => ({x: MILK_TEA_BRANDS[0].x, z: MILK_TEA_BRANDS[0].z}),
      getMapPlaces: () => [],
    },
    pois: [],
    mapController: null,
    streetLifeMapPlaces: [],
    metroSearchMapPlaces: [],
    phoneEconomy: {balance: 0},
    deliveryHudState: () => ({
      run: null,
      offers: [{...walkableRoute, quotedReward: 8, pickupDistance: 45, canPickup: true, pickupState: 'ready'}],
    }),
    economyPricingContext: () => ({timeBand: 'day', weather: 'clear'}),
    _milkTeaMod: {quoteMilkTeaOrder},
    _noodleShopMod: {NOODLE_MAINS, quoteNoodleBowl},
    _fashionBarberMod: {getShopCatalog},
    MILK_TEA_BRANDS,
    NOODLE_SHOPS,
    SERVICE_SHOPS,
    BARBER_SHOP,
    BARBER_SERVICES,
    FASHION_ITEMS,
    mapCategoryFilter: 'all',
    selectedPoi: null,
    selectedMetro: null,
    route: activeRoute,
    visible: () => false,
    renderPoiList() {},
    openMap() {},
    selectPoi() {},
    deliveryAction: () => { forbiddenCalls += 1; },
    planRoute: () => { forbiddenCalls += 1; },
    cancelRoute: () => { forbiddenCalls += 1; },
  };

  const api = runInNewContext(
    `${fns}\n({bindSmartphone, openStreetLifeDetail})`,
    sandbox,
  );
  api.bindSmartphone((target, type, fn) => target?.addEventListener?.(type, fn));

  // Case 1: Phone starts closed -> opens phone and renders real delivery pane + list DOM
  assert.equal(shell.open, false);
  const resFromClosed = api.openStreetLifeDetail('work', walkableRoute.routeId);
  assert.equal(resFromClosed.ok, true);
  assert.equal(resFromClosed.opened, 'phone-delivery');
  assert.equal(shell.open, true);
  assert.equal(phoneOS.getState().activeAppId, 'delivery');
  assert.equal(phoneHome.hidden, true);
  assert.equal(phoneAppView.hidden, false);
  assert.equal(phoneAppTitle.textContent, PHONE_APPS.delivery.name);
  const pane1 = phoneAppContent.querySelector('[data-phone-pane-app="delivery"]');
  assert.ok(pane1, 'delivery pane must be rendered into phone-app-content');
  assert.ok(pane1.querySelector('[data-delivery-list="true"]'), 'delivery work list DOM must be mounted');

  // Case 2: Phone is open on another app (wallet) -> switches to delivery and replaces wallet DOM
  walletAppBtn.click();
  assert.equal(phoneOS.getState().activeAppId, 'wallet');
  assert.ok(phoneAppContent.querySelector('[data-wallet-rendered="true"]'));
  assert.equal(phoneAppContent.querySelector('[data-delivery-list="true"]'), null);
  assert.equal(walletRenders, 1);

  const resFromWallet = api.openStreetLifeDetail('work', walkableRoute.routeId);
  assert.equal(resFromWallet.ok, true);
  assert.equal(resFromWallet.opened, 'phone-delivery');
  assert.equal(phoneOS.getState().activeAppId, 'delivery');
  assert.equal(phoneAppContent.querySelector('[data-wallet-rendered="true"]'), null, 'old wallet DOM must be replaced');
  const pane2 = phoneAppContent.querySelector('[data-phone-pane-app="delivery"]');
  assert.ok(pane2 && pane2.querySelector('[data-delivery-list="true"]'), 'delivery list DOM must be re-rendered after switching from wallet');
  assert.equal(sandbox.route, activeRoute);
  assert.equal(forbiddenCalls, 0);
});

test('R20 WP-C: real street-life.json shared-anchor shops never open sibling spots, snapshot has no side effects or duplicate deliveryHudState calls, and bounds nearby POIs', () => {
  const src = appBody();
  const fns = [
    extractFn(src, 'function resolveStreetShopLowestOffer('),
    extractFn(src, 'function isWuyiTeaPlace('),
    extractFn(src, 'function getReadOnlyMapPlaces('),
    extractFn(src, 'function streetLifeHudSnapshot('),
    extractFn(src, 'function openStreetLifeDetail('),
  ].join('\n');

  const walkableRoute = DELIVERY_INTERACTION_ROUTES.find(r => r.walkable === true);
  const vehicleRoute = DELIVERY_INTERACTION_ROUTES.find(r => !r.walkable);
  assert.ok(walkableRoute && vehicleRoute, 'expected both walkable and vehicle delivery routes');

  const realStreetLifePlaces = streetLifePlacesForMap(streetLifeCatalog);
  const extraPois = Array.from({length: 25}, (_, i) => ({
    id: `poi-extra-${i}`,
    name: `周边点位${i}`,
    district: '五一广场',
    world: {x: MILK_TEA_BRANDS[0].x + (i + 1) * 20, z: MILK_TEA_BRANDS[0].z},
  }));
  extraPois.push({id: 'poi-no-coord', name: '无坐标资料点'});

  const activeRoute = {poiId: 'existing-route', reachable: true};
  let deliveryState = {
    run: null,
    offers: [
      {...walkableRoute, quotedReward: 8, pickupDistance: 45, canPickup: true, pickupState: 'ready'},
      {...vehicleRoute, quotedReward: 12, pickupDistance: 30, canPickup: false, pickupState: 'far'},
    ],
  };
  let deliveryHudStateCalls = 0;
  let hudUpdates = 0;
  let openMapCalls = 0;
  const selectPoiCalls = [];
  let forbiddenCalls = 0;
  let mapVisible = true;
  const sentinelDeliveryTargets = Object.freeze([{id: 'sentinel-unchanged'}]);

  const sandbox = {
    $: () => null,
    window: {__blockChangshaDeliveryTargets: sentinelDeliveryTargets},
    world: {
      getVenueInteraction: () => ({inside: false}),
      getTravelState: () => ({x: MILK_TEA_BRANDS[0].x + 30, z: MILK_TEA_BRANDS[0].z + 40}),
      getState: () => ({x: MILK_TEA_BRANDS[0].x + 30, z: MILK_TEA_BRANDS[0].z + 40}),
      getMapPlaces: () => [
        ...extraPois,
        {id: 'delivery:temp:1', name: '临时取货点', deliveryTargetKind: 'pickup', world: {x: 0, z: 0}},
      ],
    },
    pois: [],
    mapController: null,
    streetLifeMapPlaces: realStreetLifePlaces,
    metroSearchMapPlaces: [],
    graphicsPaused: false,
    appSuspended: false,
    phoneEconomy: {balance: 0},
    deliveryHudState: () => {
      deliveryHudStateCalls += 1;
      return deliveryState;
    },
    getUnifiedMapPlaces: () => {
      throw new Error('streetLifeHudSnapshot / openStreetLifeDetail must not call getUnifiedMapPlaces');
    },
    economyPricingContext: () => ({timeBand: 'day', weather: 'clear'}),
    _milkTeaMod: {quoteMilkTeaOrder},
    _noodleShopMod: {NOODLE_MAINS, quoteNoodleBowl},
    _fashionBarberMod: {getShopCatalog},
    MILK_TEA_BRANDS,
    NOODLE_SHOPS,
    SERVICE_SHOPS,
    BARBER_SHOP,
    BARBER_SERVICES,
    FASHION_ITEMS,
    hud: {update() { hudUpdates += 1; }},
    phoneOS: null,
    syncPhoneApps() {},
    mapCategoryFilter: 'all',
    selectedPoi: null,
    selectedMetro: null,
    route: activeRoute,
    visible: id => (id === 'map-panel' ? mapVisible : false),
    renderPoiList() {},
    openMap: () => { openMapCalls += 1; },
    selectPoi: p => { selectPoiCalls.push(p); },
    deliveryAction: () => { forbiddenCalls += 1; },
    planRoute: () => { forbiddenCalls += 1; },
    cancelRoute: () => { forbiddenCalls += 1; },
  };

  const api = runInNewContext(
    `${fns}\n({resolveStreetShopLowestOffer, isWuyiTeaPlace, getReadOnlyMapPlaces, streetLifeHudSnapshot, openStreetLifeDetail})`,
    sandbox,
  );

  // 1) Snapshot calls deliveryHudState exactly once, never mutates __blockChangshaDeliveryTargets, and bounds nearby POIs
  const snap = api.streetLifeHudSnapshot();
  assert.equal(deliveryHudStateCalls, 1, 'streetLifeHudSnapshot must call deliveryHudState exactly once');
  assert.equal(sandbox.window.__blockChangshaDeliveryTargets, sentinelDeliveryTargets, 'must not overwrite __blockChangshaDeliveryTargets');
  assert.equal(snap.offers.length, 2);
  assert.equal(snap.places.some(p => p.id === 'delivery:temp:1'), false, 'temporary delivery pins excluded');

  const catalogCount = MILK_TEA_BRANDS.length + NOODLE_SHOPS.length + SERVICE_SHOPS.length;
  assert.ok(snap.places.length <= catalogCount + 12, `expected bounded nearby POIs, got ${snap.places.length}`);

  const youlanPlace = snap.places.find(p => p.id === 'youlan');
  assert.ok(youlanPlace, 'youlan brand uses its own exact id');
  assert.equal(Math.round(youlanPlace.distanceM), 50);
  assert.ok(typeof youlanPlace.item === 'string' && youlanPlace.item.length > 0);
  assert.ok(Number.isFinite(youlanPlace.priceYuan) && youlanPlace.priceYuan > 0);

  // 2) Shared-anchor shops (real data/street-life.json): barber / fashion / pozi-noodles never mis-open sibling spots
  const barberRes = api.openStreetLifeDetail('place', 'xingcheng-barber');
  assert.equal(barberRes.ok, true);
  assert.equal(selectPoiCalls.at(-1).id, 'xingcheng-barber');
  assert.equal(selectPoiCalls.at(-1).name, BARBER_SHOP.name);
  assert.equal(selectPoiCalls.at(-1).world.x, BARBER_SHOP.x);
  assert.equal(selectPoiCalls.at(-1).world.z, BARBER_SHOP.z);
  assert.notEqual(selectPoiCalls.at(-1).id, 'street:taiping-noodles');

  const fashionRes = api.openStreetLifeDetail('place', 'wuyi-fashion');
  assert.equal(fashionRes.ok, true);
  assert.equal(selectPoiCalls.at(-1).id, 'wuyi-fashion');
  assert.equal(selectPoiCalls.at(-1).name, FASHION_SHOP.name);
  assert.equal(selectPoiCalls.at(-1).world.x, FASHION_SHOP.x);
  assert.equal(selectPoiCalls.at(-1).world.z, FASHION_SHOP.z);
  assert.notEqual(selectPoiCalls.at(-1).id, 'street:wuyi-tea');

  const poziNoodleShop = NOODLE_SHOPS.find(s => s.id === 'pozi-noodles');
  const poziRes = api.openStreetLifeDetail('place', 'pozi-noodles');
  assert.equal(poziRes.ok, true);
  assert.equal(selectPoiCalls.at(-1).id, 'pozi-noodles');
  assert.equal(selectPoiCalls.at(-1).name, poziNoodleShop.name);
  assert.equal(selectPoiCalls.at(-1).world.x, poziNoodleShop.x);
  assert.equal(selectPoiCalls.at(-1).world.z, poziNoodleShop.z);
  assert.notEqual(selectPoiCalls.at(-1).id, 'street:pozi-tofu');

  // Exact unified street spot IDs still open their exact street-life spot
  const streetTeaRes = api.openStreetLifeDetail('place', 'street:wuyi-tea');
  assert.equal(streetTeaRes.ok, true);
  assert.equal(selectPoiCalls.at(-1).id, 'street:wuyi-tea');
  assert.match(selectPoiCalls.at(-1).name, /湘韵茶铺/);

  const streetTofuRes = api.openStreetLifeDetail('place', 'street:pozi-tofu');
  assert.equal(streetTofuRes.ok, true);
  assert.equal(selectPoiCalls.at(-1).id, 'street:pozi-tofu');
  assert.match(selectPoiCalls.at(-1).name, /坡子街炸豆腐/);

  const streetNoodleRes = api.openStreetLifeDetail('place', 'street:taiping-noodles');
  assert.equal(streetNoodleRes.ok, true);
  assert.equal(selectPoiCalls.at(-1).id, 'street:taiping-noodles');
  assert.match(selectPoiCalls.at(-1).name, /长沙米粉/);

  assert.equal(sandbox.window.__blockChangshaDeliveryTargets, sentinelDeliveryTargets);
  assert.equal(deliveryHudStateCalls, 1, 'place detail lookup must not call deliveryHudState');

  // 3) Expired work ID & expired place ID refresh HUD without opening anything
  deliveryState = {run: {status: 'active', routeId: walkableRoute.routeId}, offers: []};
  const expiredWork = api.openStreetLifeDetail('work', walkableRoute.routeId);
  assert.equal(expiredWork.ok, false);
  assert.equal(expiredWork.expired, true);
  assert.equal(expiredWork.refreshed, true);
  assert.equal(hudUpdates, 1);

  const expiredPlace = api.openStreetLifeDetail('place', 'non-existent-place');
  assert.equal(expiredPlace.ok, false);
  assert.equal(expiredPlace.expired, true);
  assert.equal(hudUpdates, 2);
  assert.equal(openMapCalls, 0);
  assert.equal(sandbox.route, activeRoute);
  assert.equal(forbiddenCalls, 0);
});

test('v0.8.2 Core H: setEnterLoadingStage is vm-sandbox safe without timers, shows elapsed/15s retry, and never re-shows #loading after hide', async () => {
  const src = appBody();
  const fnSrc = extractFn(src, 'function setEnterLoadingStage(');

  // 1) Pure timer-less vm sandbox (no setTimeout/setInterval/clearTimeout/clearInterval)
  {
    const loading = makeEl('loading');
    const label = makeEl('loading-text');
    let retryBtn = null;
    const sandbox = {
      $: id => (id === 'loading' ? loading : id === 'loading-text' ? label : id === 'loading-retry' ? retryBtn : null),
      t: s => s,
      document: {
        createElement: () => {
          retryBtn = makeEl('loading-retry');
          retryBtn.remove = () => { retryBtn.removed = true; retryBtn = null; };
          return retryBtn;
        },
      },
      globalThis: {},
      enterWorld: () => {},
    };
    const setStage = runInNewContext(`${fnSrc}\nsetEnterLoadingStage`, sandbox);
    assert.doesNotThrow(() => setStage('准备基础系统（后台服务）…'));
    assert.equal(loading.hidden, false);
    assert.equal(label.textContent, '准备基础系统（后台服务）…');
    assert.equal(retryBtn, null);
  }

  // 2) Fake timers: elapsed update, 15s timeout retry with single-fire guard, token invalidation, and no mask pop-back after hide
  {
    const loading = makeEl('loading');
    const label = makeEl('loading-text');
    let retryBtn = null;
    let retryClicks = 0;
    let nowMs = 10000;
    const intervals = [];
    const timeouts = [];
    const clearedIntervals = [];
    const clearedTimeouts = [];

    const sandbox = {
      $: id => (id === 'loading' ? loading : id === 'loading-text' ? label : id === 'loading-retry' ? retryBtn : null),
      t: s => s,
      Date: {now: () => nowMs},
      document: {
        createElement: () => {
          retryBtn = makeEl('loading-retry');
          retryBtn.remove = () => { retryBtn.removed = true; retryBtn = null; };
          return retryBtn;
        },
      },
      globalThis: {
        setInterval(fn, ms) {
          const entry = {id: intervals.length + 1, fn, ms, cleared: false};
          intervals.push(entry);
          return entry.id;
        },
        clearInterval(id) {
          clearedIntervals.push(id);
          const entry = intervals.find(t => t.id === id);
          if (entry) entry.cleared = true;
        },
        setTimeout(fn, ms) {
          const entry = {id: timeouts.length + 1, fn, ms, cleared: false};
          timeouts.push(entry);
          return entry.id;
        },
        clearTimeout(id) {
          clearedTimeouts.push(id);
          const entry = timeouts.find(t => t.id === id);
          if (entry) entry.cleared = true;
        },
      },
      enterWorld: () => { retryClicks += 1; },
    };

    const setStage = runInNewContext(`${fnSrc}\nsetEnterLoadingStage`, sandbox);

    // Stage 1: starts 1s elapsed + 15s timeout
    setStage('加载街区功能模块…', {onRetry: () => { retryClicks += 1; }});
    assert.equal(intervals.length, 1);
    assert.equal(intervals[0].ms, 1000);
    assert.equal(timeouts.length, 1);
    assert.equal(timeouts[0].ms, 15000);

    // After 3s while visible -> elapsed text updates
    nowMs += 3000;
    intervals[0].fn();
    assert.equal(label.textContent, '加载街区功能模块… (3s)');

    // After 15s while still visible -> shows #loading-retry with single-fire guard
    timeouts[0].fn();
    assert.ok(retryBtn, 'timeout must reveal #loading-retry');
    const btnRef = retryBtn;
    btnRef.click();
    btnRef.click();
    assert.equal(retryClicks, 1, 'timeout retry button must preserve single-fire guard');

    // Stage 2: hides #loading directly (simulating enterWorld completion) -> stale callbacks MUST NOT re-show mask or recreate retry
    setStage('准备首帧…');
    assert.equal(intervals.length, 2);
    assert.equal(timeouts.length, 2);
    loading.hidden = true;
    nowMs += 5000;
    intervals[1].fn();
    timeouts[1].fn();
    assert.equal(loading.hidden, true, 'elapsed/timeout callback must never re-show hidden #loading');
    assert.equal(label.textContent, '准备首帧…', 'hidden #loading must not be mutated by stale elapsed tick');
    assert.equal(retryBtn, null, 'hidden #loading must not recreate #loading-retry on timeout');
    assert.ok(clearedIntervals.includes(2));
    assert.ok(clearedTimeouts.includes(2));

    // Stage 3: _clear() invalidates token immediately
    setStage('加载出生街景…');
    setStage._clear();
    nowMs += 2000;
    intervals[2].fn();
    timeouts[2].fn();
    assert.equal(label.textContent, '加载出生街景…');
    assert.equal(retryBtn, null);
  }
});

test('v0.8.2 Core H: creator runtime prewarm & deferred enterWorld map prewarm honor weak-network/saveData/hidden guards and start() stage split preserves test locks', async () => {
  const rawAppSrc = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
  const src = appBody();

  // 1) Verify canBackgroundPrewarm guard behavior
  const guardFn = extractFn(src, 'function canBackgroundPrewarm(');
  const guardSandbox = {
    globalThis: {
      document: {hidden: false},
      navigator: {connection: {saveData: false, effectiveType: '4g'}},
    },
  };
  const canPrewarm = runInNewContext(`${guardFn}\ncanBackgroundPrewarm`, guardSandbox);
  assert.equal(canPrewarm(), true);
  guardSandbox.globalThis.document.hidden = true;
  assert.equal(canPrewarm(), false);
  guardSandbox.globalThis.document.hidden = false;
  guardSandbox.globalThis.navigator.connection = {saveData: true, effectiveType: '4g'};
  assert.equal(canPrewarm(), false);
  for (const effectiveType of ['slow-2g', '2g', '3g']) {
    guardSandbox.globalThis.navigator.connection = {saveData: false, effectiveType};
    assert.equal(canPrewarm(), false, `expected ${effectiveType} to skip prewarm`);
  }
  guardSandbox.globalThis.navigator.connection = {saveData: false, effectiveType: '4g'};
  assert.equal(canPrewarm(), true);

  // 2) Verify openCharacterCreator schedules 120ms non-blocking ensureGameplayRuntime prewarm without touching pendingCharacterCreatorOptions
  assert.match(
    rawAppSrc,
    /openCharacterCreator=async options=>\{[\s\S]*?await ensureCharacterCreator\(\);[\s\S]*?globalThis\.setTimeout\?\.\(\(\)=>\{[\s\S]*?ensureGameplayRuntime\(\)\.catch\(\(\)=>\{\}\)[\s\S]*?\},120\);[\s\S]*?\};\s*\r?\n\s*if\(pendingCharacterCreatorOptions\)\{/,
  );

  // 3) Verify start() stage split & preserved locks
  assert.match(rawAppSrc, /准备基础系统（后台服务）…/);
  assert.match(rawAppSrc, /加载街区功能模块…/);
  assert.match(rawAppSrc, /async function start\(\)[\s\S]*?await ensureGameplayRuntime\(\);await ensureGameplayHud\(\);/);
  assert.match(rawAppSrc, /async function continueJourney\(\)[\s\S]*?await ensureGameplayRuntime\(\);await ensureGameplayHud\(\);/);

  // 4) Verify enterWorld() appends guarded non-blocking ensureMap() task to scheduleDeferredEnterWork
  const enterFn = extractFn(src, 'async function enterWorld(');
  let capturedTasks = null;
  let ensureMapCalls = 0;
  const nodes = {
    loading: makeEl('loading'),
    'loading-text': makeEl('loading-text'),
    welcome: makeEl('welcome'),
    world: makeEl('world'),
    hud: makeEl('hud'),
  };
  const enterSandbox = {
    $: id => nodes[id] ?? null,
    t: s => s,
    document: {activeElement: null},
    performance: {now: () => 100, mark() {}, measure() {}},
    globalThis: {
      document: {hidden: false},
      navigator: {connection: {saveData: false, effectiveType: '4g'}},
    },
    entryNow: () => 100,
    enteringWorld: false,
    pendingEnterRetry: null,
    activeEntryTiming: null,
    appSuspended: false,
    hudIds: ['hud'],
    last: 0,
    hud: {update() {}},
    journey: {},
    input: {},
    economyUi: {},
    scooterSession: null,
    session: {started: false, start() { this.started = true; }},
    bootOrchestrator: {markMilestone() {}, markPhase() {}},
    world: {
      isSpawnChunkHydrated: () => true,
      setWelcomePreview() {},
      getState: () => ({x: 0, y: 0, z: 0, blocked: false}),
    },
    setWelcomeEntryDisabled() {},
    setTargetStage() {},
    setEnterLoadingStage: Object.assign(() => {}, {_clear() {}}),
    resetEnterWorldState() {},
    yieldNextRenderSlice: async () => {},
    syncAudioActivity() {},
    ensureGameplayRuntime: async () => null,
    ensureGameplayHud: async () => null,
    scheduleTick() {},
    waitFirstWorldFrame: async () => {},
    markEnterPhase() {},
    recordEnterFrameTiming() {},
    finishEntryTiming() {},
    showDesktopKeyHint() {},
    loadGameplayModules: async () => {},
    mountV7Overlays: async () => {},
    bindEconomy: async () => {},
    releaseStaleGarageVehicles: async () => {},
    readPendingTaxiReceipt: () => null,
    ensureMap: async () => {
      ensureMapCalls += 1;
      throw new Error('simulated-map-error');
    },
    scheduleDeferredEnterWork(tasks) { capturedTasks = tasks; },
    console: {error() {}, warn() {}},
  };
  const runEnter = runInNewContext(`${guardFn}\n${enterFn}\nenterWorld`, enterSandbox);
  assert.equal(await runEnter(), true);
  assert.ok(Array.isArray(capturedTasks) && capturedTasks.length >= 4);

  const mapTask = capturedTasks.at(-1);
  // Weak network / saveData / hidden skips ensureMap
  enterSandbox.globalThis.navigator.connection = {saveData: true, effectiveType: '4g'};
  mapTask();
  enterSandbox.globalThis.navigator.connection = {saveData: false, effectiveType: '3g'};
  mapTask();
  enterSandbox.globalThis.navigator.connection = {saveData: false, effectiveType: '4g'};
  enterSandbox.globalThis.document.hidden = true;
  mapTask();
  assert.equal(ensureMapCalls, 0);

  // Normal network invokes ensureMap and swallows rejection non-blockingly
  enterSandbox.globalThis.document.hidden = false;
  assert.doesNotThrow(() => mapTask());
  await new Promise(r => setImmediate(r));
  assert.equal(ensureMapCalls, 1);
});
