import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import * as THREE from 'three';

import { appBody } from './helpers/app-vm.mjs';
import { createOverlayManager } from '../src/overlay-manager.mjs';
import {
  buildHomeLivingCard,
  buildPrecinctActivityCard,
  buildTransitRideCard,
} from '../src/expansion-panels-ui.mjs';
import { createPrecinctLifeBridge } from '../src/precinct-life-bridge.mjs';
import { getCampusPrecinct } from '../src/campus-precincts.mjs';

const bodySource = appBody()
  .replace(/^export\s+(?=(?:async\s+)?(?:function|const|let|var|class)\b)/gm, '')
  .replace(/\r?\nboot\(\)[\s\S]*$/, '')
  .replace("import('./expansion-panels-ui.mjs')", '_importExpansionPanelsUi()')
  .replace('function toast(message,options={}){', 'function _origToast(message,options={}){');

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
    this._listeners = new Map();
  }
  get firstChild() {
    return this.children[0] ?? null;
  }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }
  click() {
    if (typeof this.onclick === 'function') this.onclick();
    for (const fn of this._listeners.get('click') ?? []) fn({ target: this, currentTarget: this });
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

async function mountPrecinctDrawer({ lang = 'zh-CN', precincts, pos = { x: 0, z: 0 } }) {
  const body = new MiniEl('body');
  const worldEl = new MiniEl('div');
  worldEl.id = 'world';
  body.appendChild(worldEl);

  const listeners = new Map();
  const win = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener() {},
    dispatchEvent() {},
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
    _precincts: precincts,
    _pos: pos,
    _importExpansionPanelsUi: async () => ({
      buildHomeLivingCard,
      buildPrecinctActivityCard,
      buildTransitRideCard,
    }),
  };

  runInNewContext(
    `${bodySource}
     const __bridges = {
       transit: { getSnapshot: () => ({ active: false, mode: 'none' }) },
       intercity: { getSnapshot: () => ({ activeMode: null, maglev: { status: 'idle' }, rail: { state: 'idle' } }) },
       homeLiving: { getHomeState: () => ({ mounted: false }), getToysState: () => ({}) },
       precincts: _precincts,
     };
     world = {
       getState: () => _pos,
       ensureExpansionBridgesLoaded: async () => __bridges,
       getExpansionBridges: () => __bridges,
     };
     mountV7Overlays();
     globalThis.__openPrecinct = () => expansionPanels.open('precinct');`,
    ctx,
  );

  await ctx.__openPrecinct();
  const drawer = doc.getElementById('v7-expansion-drawer');
  const findAction = action => drawer.queryAll(n => n.dataset?.action === action)[0] ?? null;
  return { drawer, toasts, findAction };
}

test('W6-1: real precinct bridge basketball & 400m track produce readable toast feedback and 10 unique settlementIds', async () => {
  const hunnu = getCampusPrecinct('yuelu-hunnu');
  assert.ok(hunnu);
  const parent = new THREE.Group();
  const realBridge = createPrecinctLifeBridge({ THREE, parent, sampleGroundY: () => 12 });

  const shotCalls = [];
  const runCalls = [];
  const settledIds = new Set();

  const spiedBridge = {
    update: p => realBridge.update(p),
    shootBasketball: args => {
      const res = realBridge.shootBasketball(args);
      shotCalls.push({ args, res });
      return res;
    },
    runTrack400m: args => {
      const res = realBridge.runTrack400m({ ...args, settledIds });
      if (res.ok && res.completedActivity?.dedupeKey) {
        settledIds.add(res.completedActivity.dedupeKey);
      }
      runCalls.push({ args, res });
      return res;
    },
    quoteHospitalSupply: args => realBridge.quoteHospitalSupply(args),
    triggerHospitalExperience: args => realBridge.triggerHospitalExperience(args),
  };

  const { toasts, findAction } = await mountPrecinctDrawer({
    lang: 'zh-CN',
    precincts: spiedBridge,
    pos: { x: hunnu.anchorWorld.x + 10, z: hunnu.anchorWorld.z + 10 },
  });

  const shootBtn = findAction('shoot-basketball');
  const trackBtn = findAction('run-track-400m');
  assert.ok(shootBtn, 'shoot-basketball button must render in campus precinct');
  assert.ok(trackBtn, 'run-track-400m button must render in campus precinct');

  // Click basketball 10 times
  for (let i = 0; i < 10; i++) shootBtn.click();
  assert.equal(shotCalls.length, 10);
  for (const c of shotCalls) {
    assert.equal(c.res.ok, true);
    assert.equal(Number.isFinite(c.args.power), true);
    assert.equal(Number.isFinite(c.args.arcDeg), true);
  }
  const bbToasts = toasts.slice(0, 10);
  assert.equal(bbToasts.length, 10);
  assert.ok(bbToasts[0].includes('+'), `expected points in basketball toast, got: ${bbToasts[0]}`);
  assert.ok(bbToasts[0].includes('空心') || bbToasts[0].includes('打板'), `expected outcome in toast, got: ${bbToasts[0]}`);

  // Click 400m track 10 times rapidly
  for (let i = 0; i < 10; i++) trackBtn.click();
  assert.equal(runCalls.length, 10);
  const ids = runCalls.map(c => c.args.settlementId);
  assert.equal(new Set(ids).size, 10, '10 rapid track clicks must produce 10 unique settlementIds');
  for (const c of runCalls) {
    assert.equal(c.args.durationSeconds, 92);
    assert.equal(c.args.laps, 1);
    assert.equal(c.res.ok, true);
    assert.equal(Boolean(c.res.duplicate), false);
  }
  const trackToasts = toasts.slice(10, 20);
  assert.equal(trackToasts.length, 10);
  assert.ok(trackToasts[0].includes('92s'), `expected duration in track toast, got: ${trackToasts[0]}`);
  assert.ok(trackToasts[0].includes("3'50\"/km"), `expected pace in track toast, got: ${trackToasts[0]}`);
  assert.ok(trackToasts[0].includes('稳步配速跑者'), `expected honorTitle in track toast, got: ${trackToasts[0]}`);

  realBridge.dispose();
});

test('W6-1: basketball hit/miss outcomes (swish, bank, 3PT, rim-out, airball, legacy message) & English locale', async () => {
  const campusStub = { id: 'yuelu-hunnu', kind: 'campus', name: '湖南师大', distanceMeters: 15 };
  const cannedShots = [
    { ok: true, made: true, outcome: 'swish', isThreePointer: true, pointsEarned: 4, nextStreak: 1, tip: '漂亮！远投空心刷网！' },
    { ok: true, made: true, outcome: 'bank', isThreePointer: false, pointsEarned: 2, nextStreak: 2, tip: '稳健打板入筐！' },
    { ok: true, made: false, outcome: 'rim-out', isThreePointer: false, pointsEarned: 0, nextStreak: 0, tip: '力度稍大一点，手腕再柔和些' },
    { ok: true, made: false, outcome: 'airball', isThreePointer: false, pointsEarned: 0, nextStreak: 0, tip: '没关系，先找准篮筐节奏再来一球！' },
    { ok: true, message: 'legacy-shot-message' },
    { ok: false, reason: 'invalid-shot-params' },
  ];

  // zh-CN
  let idxZh = 0;
  const zhEnv = await mountPrecinctDrawer({
    lang: 'zh-CN',
    precincts: {
      update: () => ({ nearestPrecinct: campusStub }),
      shootBasketball: () => cannedShots[idxZh++],
      runTrack400m: () => ({ ok: false, reason: 'duplicate-settlement' }),
    },
  });
  for (let i = 0; i < cannedShots.length; i++) zhEnv.findAction('shoot-basketball').click();
  zhEnv.findAction('run-track-400m').click();

  assert.match(zhEnv.toasts[0], /三分空心入网.*\+4分.*远投空心刷网/);
  assert.match(zhEnv.toasts[1], /两分打板入筐.*\+2分.*2连中.*稳健打板入筐/);
  assert.match(zhEnv.toasts[2], /打铁弹出.*力度稍大一点/);
  assert.match(zhEnv.toasts[3], /三不沾.*找准篮筐节奏/);
  assert.equal(zhEnv.toasts[4], 'legacy-shot-message');
  assert.match(zhEnv.toasts[5], /投篮失败.*invalid-shot-params/);
  assert.match(zhEnv.toasts[6], /400m 跑圈失败.*duplicate-settlement/);

  // English locale
  let idxEn = 0;
  const enEnv = await mountPrecinctDrawer({
    lang: 'en',
    precincts: {
      update: () => ({ nearestPrecinct: campusStub }),
      shootBasketball: () => cannedShots[idxEn++],
      runTrack400m: () => ({
        ok: true,
        completedActivity: {
          durationSeconds: 92,
          paceLabel: "3'50\"/km",
          grade: 'steady-runner',
          honorTitle: '稳步配速跑者',
        },
      }),
    },
  });
  for (let i = 0; i < 4; i++) enEnv.findAction('shoot-basketball').click();
  enEnv.findAction('run-track-400m').click();

  assert.match(enEnv.toasts[0], /3PT Swish \+4 pts/);
  assert.match(enEnv.toasts[1], /2PT Bank shot \+2 pts · 2 streak/);
  assert.match(enEnv.toasts[2], /Rim out · adjust power and arc angle/);
  assert.match(enEnv.toasts[3], /Airball · find your rhythm/);
  assert.match(enEnv.toasts[4], /400m Lap #1 · 92s · Pace 3'50"\/km · Steady Runner/);
});

test('W6-1: precincts unavailable or throwing yields honest readable toast without crashing', async () => {
  const campusStub = { id: 'yuelu-hunnu', kind: 'campus', name: '湖南师大', distanceMeters: 15 };

  // Missing shootBasketball / runTrack400m methods
  const notReadyEnv = await mountPrecinctDrawer({
    lang: 'zh-CN',
    precincts: { update: () => ({ nearestPrecinct: campusStub }) },
  });
  notReadyEnv.findAction('shoot-basketball').click();
  notReadyEnv.findAction('run-track-400m').click();
  assert.equal(notReadyEnv.toasts.length, 2);
  assert.match(notReadyEnv.toasts[0], /尚未就绪/);
  assert.match(notReadyEnv.toasts[1], /尚未就绪/);

  // Throwing bridge methods must not be swallowed silently
  const throwingEnv = await mountPrecinctDrawer({
    lang: 'en',
    precincts: {
      update: () => ({ nearestPrecinct: campusStub }),
      shootBasketball: () => { throw new Error('court-offline'); },
      runTrack400m: () => { throw new Error('track-offline'); },
    },
  });
  throwingEnv.findAction('shoot-basketball').click();
  throwingEnv.findAction('run-track-400m').click();
  assert.equal(throwingEnv.toasts.length, 2);
  assert.match(throwingEnv.toasts[0], /Basketball shot error: court-offline/);
  assert.match(throwingEnv.toasts[1], /400m track error: track-offline/);
});
