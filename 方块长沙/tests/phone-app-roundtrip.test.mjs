import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createSmartphoneOS, PHONE_APPS } from '../src/smartphone-os.mjs';
import { createPlaySession } from '../src/play-session.mjs';
import { resolveSplitViewState } from '../src/phone-app-features.mjs';
import { resolvePhoneLayoutMode } from '../src/overlay-manager.mjs';
import { restoreModalFocus } from '../src/game-input.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const app = read('src/app.mjs'), hud = read('src/game-hud.mjs');
const ids = [...read('index.html').matchAll(/data-phone-app="([^"]+)"/g)].map(m => m[1]);
const external = { garage: 'shop-panel', friends: 'friends-panel', bag: 'inventory-panel', map: 'map-panel' };
function part(start, end, src = app) {
  const a = src.indexOf(start), b = src.indexOf(end, a);
  assert.ok(a >= 0 && b > a, start);
  return src.slice(a, b);
}

function fixture() {
  const noop = () => {}, session = createPlaySession(), nodes = new Map(), $ = id => nodes.get(id);
  const phoneOS = createSmartphoneOS({ phoneId: 'fold-pro' });
  const window = { innerWidth: 360, innerHeight: 720, addEventListener: noop,
    getComputedStyle: () => ({ visibility: 'visible' }) };
  const document = { createElement: make, querySelector: () => null, defaultView: window };
  function make(tag, id) {
    const attrs = new Set(), listeners = new Map(), fields = new Map();
    const el = {
      id, dataset: {}, children: [], ownerDocument: document, isConnected: true,
      get childNodes() { return this.children; },
      get lastElementChild() { return this.children.at(-1); },
      append(...items) { this.children.push(...items); },
      replaceChildren(...items) { this.children = items; },
      contains(item) { return this.children.includes(item); },
      before(item) { this.parent.children.unshift(item); item.parent = this.parent; },
      remove() { this.parent.children = this.parent.children.filter(x => x !== this); },
      setAttribute(key) { attrs.add(key); }, removeAttribute(key) { attrs.delete(key); },
      toggleAttribute(key, on) { if (on) attrs.add(key); else attrs.delete(key); },
      hasAttribute: key => attrs.has(key),
      querySelector(key) {
        if (key === '[data-close]') return this.children.at(-1);
        if (key === 'button') return this.children[0];
        if (key.startsWith('[data-taxi-') || key === '.phone-status') {
          if (!fields.has(key)) fields.set(key, make('div'));
          return fields.get(key);
        }
        return null;
      },
      closest: () => null, matches: () => false, getClientRects: () => [{}],
      focus() { document.activeElement = this; }, blur: noop,
      addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
      dispatchEvent(e) { for (const fn of listeners.get(e.type) ?? []) fn(e); return !e.defaultPrevented; },
      click() { this.onclick?.({ currentTarget: this }); this.dispatchEvent({ type: 'click', target: this }); },
    };
    if (id) nodes.set(id, el);
    return el;
  }
  const panelIds = Object.values(external);
  for (const id of ['smartphone-shell','phone-toggle','phone-home','phone-app-view','phone-app-title',
    'phone-app-content','phone-back-button','phone-home-button','phone-close-button','delivery-board',
    'world','inventory-button','friends-button','map-button','minimap-button','wallet-button','shop-button',...panelIds]) make('div', id);
  for (const id of panelIds) {
    const close = make('button');
    close.parent = $(id);
    $(id).append(close);
    $(id).hidden = true;
  }
  const shell = $('smartphone-shell'), home = $('phone-home'), view = $('phone-app-view');
  view.hidden = true;
  shell.showModal = () => { assert.equal(session.panel, null); shell.open = true; };
  shell.close = () => { shell.open = false; };
  for (const id of ids) {
    const button = make('button');
    button.dataset.phoneApp = id;
    button.closest = () => button;
    button.click = () => shell.dispatchEvent({ type: 'click', target: button });
    home.append(button);
  }
  const ctx = { $, document, window, session, phoneOS, PHONE_APPS, resolveSplitViewState, resolvePhoneLayoutMode,
    emoteWheel: null,
    MutationObserver: class {
      constructor(fn) { this.fn = fn; }
      observe(panel) { this.panel = panel; panel.refresh = this.fn; }
      disconnect() { delete this.panel.refresh; }
    },
    AbortController, CustomEvent, Option: class {}, requestAnimationFrame: fn => fn(),
    t: x => x, localizedText: x => x.zh, escapeHtml: String, getLocale: () => 'zh-CN',
    panelIds, panelRevision: 0, toastEpoch: 0, graphicsPaused: false, appSuspended: false,
    economyPanels: { 'shop-panel': 'shop', 'inventory-panel': 'inventory' },
    economyUi: { open: noop, close: noop, renderPhoneWallet: noop },
    visible: id => Boolean($(id) && !$(id).hidden), audioInForeground: () => session.started,
    focusModal: el => { assert.ok(!shell.open); el.focus(); }, restoreModalFocus,
    world: { getTravelState: () => ({}), getClockState: () => ({ hour: 9 }),
      getSharedRideCandidate: noop, getNearestVehicle: noop },
    PHONE_CATALOG: {}, TAXI_PHONE_TIERS: {}, driverOrders: [], driverLoading: true, pois: [],
    getDriverVehicleEligibility: () => ({}), driverEntitlement: () => ({}), driverJobLine: noop,
    taxiRideControls: () => ({ buttons: [] }), quoteTaxiFare: () => 0, buildTaxiSheet: make,
    buildSharedRideSheet: make, performance, mapData: true, ensureMap: noop, yieldNextRenderSlice: noop,
    undergroundMapFocus: { shouldAutoFocus: () => false }, isUndergroundMapActive: () => false,
    listen: (target, type, fn) => target.addEventListener(type, fn),
  };
  for (const key of ['welcomePanel','parentModal','panelReturnFocus','planningPoi','quickTravelRequest','startup',
    'audioEventBridge','activities','input','scooterSession','overlays','phoneEconomy','route','_gameHudMod',
    'driverSession','driverError','friendsPanel','taxiPlanning','taxiReceipt','taxiPreflightState',
    'mapController','selectedMetro','selectedPoi']) ctx[key] = null;
  for (const key of ['clearToast','syncModalOverlay','syncPhoneStatus','dismissDeliveryCompletedBanner',
    'syncStreetPlay','release','cancelStreetTouch','syncPhotoFilter','stopMapDrawing','drawMap',
    'mountVehicleComparison','populatePhoneCameraSelect','paintPhoneMap','nearVehicleShop','taxiDisplay',
    'formatCoins','syncUndergroundMapFocus','renderPoiList','clearMapClusterPicker','syncMapRouteBanner']) ctx[key] = noop;
  const api = runInNewContext([
    part('const ACTIVE_PHONE_BINDINGS', 'export function paintPhoneMap', hud),
    part('function bindSmartphone(', 'function restoreFishingLoadout('),
    part('let sharedTransition,sharedEndAt,sharedRideMeterTimer', 'let fishingLoadout'),
    part('function explorationVisible()', 'function release('),
    part('function closeToolsMenu(', 'function syncClockControls('),
    part('let mapInitialFocusApplied=', 'let mapNearestOnly='),
    'const hud=bindPhone(null,()=>{}); bindSmartphone(listen);',
    part('for(const [button,panel] of [[\'wallet-button\'', "$('camera-button').onclick"),
    part("$('friends-button').onclick=e=>showPanel('friends-panel'", ';') + ';',
    part('function handleAction(action,value){', 'if(session.panel)return;') + '}',
    '({dismissPanel,showPanel,closePanels,handleAction})',
  ].join('\n'), ctx);
  session.start();
  const flush = () => shell.dispatchEvent({ type: 'close' });
  function checkHome() {
    assert.ok(shell.open && !home.hidden && view.hidden);
    assert.equal(session.panel, null);
    assert.equal(phoneOS.getState().activeAppId, null);
    assert.equal(home.children.filter(b => !b.disabled && !b.hidden).length, 11);
  }
  function open(id) {
    if (!shell.open) $('phone-toggle').click();
    checkHome();
    home.children.find(b => b.dataset.phoneApp === id).click();
    if (!shell.open) flush();
  }
  return { ...api, $, open, shell, checkHome, session, document, phoneOS, ctx, flush,
    back: id => $(id).children.find(b => b.textContent === '返回手机') };
}

test('桌面 11 个 App 逐一打开并回到同一手机桌面，再退出', () => {
  assert.deepEqual([...ids].sort(), Object.keys(PHONE_APPS).sort());
  const h = fixture();
  for (const id of ids) {
    h.open(id);
    if (external[id]) {
      assert.equal(h.session.panel, external[id]);
      assert.equal(h.shell.open, false);
      h.back(external[id]).click();
      assert.equal(h.$(external[id]).hidden, true);
    } else {
      assert.equal(h.phoneOS.getState().activeAppId, id);
      assert.equal(h.$('phone-app-view').hidden, false);
      h.$('phone-home-button').click();
    }
    h.checkHome();
  }
  h.$('phone-home-button').click();
  h.flush();
  assert.equal(h.shell.open, false);
});

test('手机面板关闭或被直接入口替换后，旧按钮失效，工具栏关闭恢复世界焦点', () => {
  for (const [id, panel] of Object.entries(external)) {
    const h = fixture();
    h.open(id);
    const stale = h.back(panel);
    h.dismissPanel();
    h.$(panel.replace('-panel', '-button')).click();
    assert.equal(h.session.panel, panel);
    assert.equal(h.back(panel), undefined);
    stale.click();
    assert.equal(h.session.panel, panel);
    h.handleAction('back');
    assert.equal(h.document.activeElement.id, 'world');
    assert.equal(h.shell.open, false);
  }
});

test('经济面板重建标题栏后保留唯一返回入口，切换面板后解除监听', () => {
  for (const id of ['garage','bag']) {
    const h = fixture();
    h.open(id);
    const panel = h.$(external[id]), button = h.back(panel.id);
    panel.replaceChildren(panel.lastElementChild);
    panel.refresh();
    panel.refresh();
    assert.equal(h.back(panel.id), button);
    assert.equal(panel.children.length, 2);
    h.handleAction('map');
    assert.equal(panel.refresh, undefined);
    assert.equal(h.back('map-panel'), undefined);
    button.click();
    assert.equal(h.session.panel, 'map-panel');
    assert.equal(h.shell.open, false);
  }
});

test('地图导航成功只关原面板，快捷键再次打开无手机来源', () => {
  const h = fixture();
  h.open('map');
  const originPanel = h.session.panel;
  runInNewContext(part('const closeOriginPanel=', ';};') + ';};closeOriginPanel()', {
    closePanel: true, isCurrent: () => true, originPanel, session: h.session,
    panelRevision: h.ctx.panelRevision, originRevision: h.ctx.panelRevision, closePanels: h.closePanels,
  });
  assert.equal(h.session.panel, null);
  assert.equal(h.shell.open, false);
  assert.equal(h.document.activeElement.id, 'world');
  for (const action of ['map','inventory']) {
    h.handleAction(action);
    assert.equal(h.session.panel, action + '-panel');
    assert.equal(h.back(h.session.panel), undefined);
    h.handleAction('back');
    assert.equal(h.document.activeElement.id, 'world');
    assert.equal(h.shell.open, false);
  }
});

test('司机接单和窄屏双屏经 Home 或返回后释放刷新函数和分屏属性', () => {
  for (const key of ['phone-home-button','phone-back-button']) {
    const h = fixture();
    h.open('taxi');
    h.$('phone-app-content').children[0].children[1].click();
    assert.equal(typeof h.ctx.driverPhoneRefresh, 'function');
    h.$(key).click();
    assert.equal(h.ctx.driverPhoneRefresh, undefined);
    h.checkHome();
    h.shell.querySelector('.phone-status').children[0].click();
    assert.ok(h.shell.hasAttribute('data-phone-tabs'));
    h.$(key).click();
    assert.ok(!h.shell.hasAttribute('data-phone-tabs'));
    h.checkHome();
  }
});
