import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { appBody } from './helpers/app-vm.mjs';
import {
  computeScaledLayout,
  createHudMotion,
  createLiveAnnouncer,
  haptic,
  resolveMotionPreference,
  safeAreaInsets,
} from '../src/hud-motion-a11y.mjs';

const appSource = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
const bodySource = appBody();

function makeDomFixture({ reducedMotion = false, vibrateLog = [] } = {}) {
  const document = new EventTarget();
  const window = new EventTarget();
  window.innerWidth = 1280;
  window.innerHeight = 720;

  class ClassList {
    constructor() {
      this.set = new Set();
    }
    add(...tokens) {
      for (const t of tokens) this.set.add(t);
    }
    remove(...tokens) {
      for (const t of tokens) this.set.delete(t);
    }
    contains(token) {
      return this.set.has(token);
    }
    toggle(token, force) {
      if (force === undefined) {
        if (this.set.has(token)) this.set.delete(token);
        else this.set.add(token);
      } else if (force) this.set.add(token);
      else this.set.delete(token);
    }
  }

  class Element extends EventTarget {
    hidden = false;
    dataset = {};
    options = [];
    children = [];
    style = {
      setProperty(k, v) {
        this[k] = v;
      },
    };
    attributes = new Map();
    classList = new ClassList();
    animateCalls = [];
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
    }
    removeAttribute(k) {
      this.attributes.delete(k);
    }
    getAttribute(k) {
      return this.attributes.get(k);
    }
    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) this.children.splice(idx, 1);
      child.parentNode = null;
    }
    remove() {
      this.parentNode?.removeChild?.(this);
    }
    animate(frames, opts) {
      this.animateCalls.push({ frames, opts });
      return { cancel() {}, finished: Promise.resolve() };
    }
    querySelectorAll() {
      return [];
    }
  }

  const walletBalance = new Element();
  const hudBalance = new Element();
  const toastEl = new Element();
  toastEl.setAttribute('role', 'status');
  const body = new Element();
  const docEl = new Element();
  docEl.dataset = {};
  document.body = body;
  document.documentElement = docEl;
  document.adoptedStyleSheets = [];
  document.createElement = () => new Element();

  const nodes = new Map([
    ['wallet-balance', walletBalance],
    ['hud-balance', hudBalance],
    ['toast', toastEl],
    ['language-setting', new Element()],
    ['welcome-language', new Element()],
  ]);
  document.getElementById = id => nodes.get(id) ?? null;

  let currentReduced = reducedMotion;
  const mqListeners = new Set();
  const matchMedia = query => ({
    matches: query === '(prefers-reduced-motion: reduce)' ? currentReduced : false,
    addEventListener(type, fn) {
      if (type === 'change') mqListeners.add(fn);
    },
    removeEventListener(type, fn) {
      mqListeners.delete(fn);
    },
  });

  const navigator = {
    vibrate(seq) {
      vibrateLog.push(seq);
      return true;
    },
  };

  return {
    document,
    window,
    walletBalance,
    hudBalance,
    toastEl,
    body,
    docEl,
    matchMedia,
    navigator,
    mqListeners,
    setReducedMotion(val) {
      currentReduced = Boolean(val);
      for (const fn of mqListeners) fn({ matches: currentReduced });
    },
  };
}

function makeBaseContext(overrides = {}) {
  let locale = 'zh-CN';
  const noop = () => {};
  return {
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
    Event,
    EventTarget,
    performance,
    URLSearchParams,
    Option: class {
      constructor(label, value) {
        Object.assign(this, { label, value });
      }
    },
    createArrivalBannerTracker: () => ({ update() {} }),
    createExportLock: () => ({ lock: () => true, unlock() {} }),
    createUndergroundMapFocusState: () => ({}),
    createPlaySession: () => ({ panel: null, started: false, subscribe: () => noop }),
    createDialoguePicker: () => ({}),
    createEasterEggFeed: () => null,
    createActivityCoordinator: () => null,
    RENTAL_SHOPS: [],
    MILK_TEA_BRANDS: [],
    NOODLE_SHOPS: [],
    getLocale: () => locale,
    setLocale: v => {
      locale = v;
    },
    t: s => s,
    localizedText: obj => (locale === 'en' ? obj.en : obj.zh),
    syncStaticLocale: noop,
    ...overrides,
  };
}

test('app.mjs statically imports hud-motion-a11y primitives and wires lifecycle hooks', () => {
  assert.match(
    appSource,
    /import\s*\{[^}]*\bcomputeScaledLayout\b[^}]*\bcreateHudMotion\b[^}]*\bcreateLiveAnnouncer\b[^}]*\bhaptic\b[^}]*\bsafeAreaInsets\b[^}]*\}\s*from\s*'\.\/hud-motion-a11y\.mjs'/,
  );
  assert.match(appSource, /disposeHudMotionAndA11y\(\)/);
  assert.match(appSource, /listen\(window,\s*'beforeunload'/);
  assert.match(appSource, /listen\(window,\s*'pagehide'/);
});

test('app.mjs runs safely in headless VM without location, matchMedia, navigator, or DOM', () => {
  const ctx = makeBaseContext({
    document: { getElementById: () => null },
  });
  assert.doesNotThrow(() => {
    runInNewContext(
      `${bodySource}
       ensureHudMotionAndA11y();
       syncWalletMotion(100, { initial: true });
       syncWalletMotion(125, { initial: false });
       toast('测试轻提示');
       disposeHudMotionAndA11y();`,
      ctx,
    );
  });
});

test('wallet delta triggers animateCounter, +/- sign feedback, haptic (respecting setting), and polite announcement', () => {
  const vibrateLog = [];
  const dom = makeDomFixture({ reducedMotion: false, vibrateLog });
  const storage = new Map();
  const localStorage = {
    getItem: k => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, String(v)),
  };

  const ctx = makeBaseContext({
    document: dom.document,
    window: dom.window,
    matchMedia: dom.matchMedia,
    navigator: dom.navigator,
    getComputedStyle: () => ({ getPropertyValue: () => '0px' }),
    localStorage,
    createHudMotion,
    createLiveAnnouncer,
    haptic,
    resolveMotionPreference,
    safeAreaInsets,
  });

  runInNewContext(
    `${bodySource}
     ensureHudMotionAndA11y();
     syncWalletMotion(100, { initial: true });
     syncWalletMotion(140, { initial: false });`,
    ctx,
  );

  assert.equal(dom.walletBalance.textContent, '140');
  assert.equal(dom.walletBalance.getAttribute('data-delta-sign'), 'positive');
  assert.equal(dom.hudBalance.getAttribute('data-delta-sign'), 'positive');
  assert.ok(dom.walletBalance.classList.contains('hm-tabular'));
  assert.ok(dom.walletBalance.classList.contains('hm-delta-positive'));
  assert.equal(vibrateLog.length, 1);

  const politeRegion = dom.body.children.find(c => c.getAttribute('data-hm-live') === 'polite');
  assert.ok(politeRegion);
  assert.match(politeRegion.textContent, /\+40/);

  // Turning off haptic setting suppresses subsequent vibrations
  storage.set('block-changsha-haptics-v1', 'false');
  runInNewContext(
    `syncWalletMotion(110, { initial: false });`,
    ctx,
  );
  assert.equal(dom.walletBalance.textContent, '110');
  assert.equal(dom.walletBalance.getAttribute('data-delta-sign'), 'negative');
  assert.ok(dom.walletBalance.classList.contains('hm-delta-negative'));
  assert.equal(vibrateLog.length, 1);
});

test('toast routes normal notices to polite and safety notices to assertive, and dispose cleans up DOM & listeners', () => {
  const dom = makeDomFixture({ reducedMotion: false });
  let fakeNow = 1000;
  const ctx = makeBaseContext({
    document: dom.document,
    window: dom.window,
    matchMedia: dom.matchMedia,
    navigator: dom.navigator,
    setTimeout: () => 0,
    clearTimeout: () => {},
    Date: { now: () => fakeNow },
    localStorage: { getItem: () => null },
    createHudMotion,
    createLiveAnnouncer: opts => createLiveAnnouncer({ ...opts, now: () => fakeNow }),
    haptic,
    resolveMotionPreference,
    safeAreaInsets,
  });

  runInNewContext(
    `${bodySource}
     toast('普通提示');`,
    ctx,
  );
  fakeNow += 300;
  runInNewContext(
    `toast('安全提醒：前方施工', { safety: true });`,
    ctx,
  );

  assert.equal(dom.toastEl.textContent, '安全提醒：前方施工');
  const politeRegion = dom.body.children.find(c => c.getAttribute('data-hm-live') === 'polite');
  const assertiveRegion = dom.body.children.find(c => c.getAttribute('data-hm-live') === 'assertive');
  assert.equal(politeRegion?.textContent, '普通提示');
  assert.equal(assertiveRegion?.textContent, '安全提醒：前方施工');

  // Verify reducedMotion sync & dispose cleanup
  assert.equal(dom.docEl.dataset.reducedMotion, 'false');
  dom.setReducedMotion(true);
  assert.equal(dom.docEl.dataset.reducedMotion, 'true');
  assert.equal(dom.mqListeners.size, 1);

  runInNewContext(
    `syncStaticLocale = () => {};
     setLocale('en');
     syncLocale();
     disposeHudMotionAndA11y();`,
    ctx,
  );

  assert.equal(dom.mqListeners.size, 0);
  assert.equal(dom.body.children.find(c => c.getAttribute('data-hm-live') === 'polite'), undefined);
  assert.equal(dom.body.children.find(c => c.getAttribute('data-hm-live') === 'assertive'), undefined);
});

function countActiveStatusRoles(rootNodes) {
  let count = 0;
  const visit = node => {
    if (!node) return;
    if (node.getAttribute?.('role') === 'status' && node.getAttribute?.('aria-hidden') !== 'true') {
      count += 1;
    }
    for (const child of node.children ?? []) visit(child);
  };
  for (const root of rootNodes) visit(root);
  return count;
}

test('toast avoids duplicate visual stack and duplicate role=status, and syncs clearToast + timeout cleanup', () => {
  const dom = makeDomFixture({ reducedMotion: true });
  let fakeNow = 2000;
  let scheduled = [];
  let nextTimerId = 1;
  const ctx = makeBaseContext({
    document: dom.document,
    window: dom.window,
    matchMedia: dom.matchMedia,
    navigator: dom.navigator,
    setTimeout: (fn, ms) => {
      const id = nextTimerId++;
      scheduled.push({ id, fn, ms, cleared: false });
      return id;
    },
    clearTimeout: id => {
      const item = scheduled.find(t => t.id === id);
      if (item) item.cleared = true;
    },
    Date: { now: () => fakeNow },
    localStorage: { getItem: () => null },
    createHudMotion,
    createLiveAnnouncer: opts => createLiveAnnouncer({ ...opts, now: () => fakeNow }),
    haptic,
    resolveMotionPreference,
    safeAreaInsets,
  });

  runInNewContext(
    `${bodySource}
     toast('普通状态提示');`,
    ctx,
  );

  assert.equal(dom.toastEl.textContent, '普通状态提示');
  assert.equal(dom.toastEl.classList.contains('show'), true);
  assert.equal(
    dom.body.children.some(c => String(c.className || '').includes('toast-stack')),
    false,
    'must not render duplicate hm-toast-stack when legacy #toast is present',
  );
  assert.equal(
    countActiveStatusRoles([dom.toastEl, dom.body]),
    1,
    'must have exactly one active role=status live region',
  );

  // Explicit clearToast clears legacy element and show class
  runInNewContext(`clearToast();`, ctx);
  assert.equal(dom.toastEl.textContent, '');
  assert.equal(dom.toastEl.classList.contains('show'), false);
  assert.equal(scheduled.at(-1)?.cleared, true);

  // Timeout expiry also clears legacy element and show class
  fakeNow += 500;
  runInNewContext(`toast('定时自动消失');`, ctx);
  assert.equal(dom.toastEl.textContent, '定时自动消失');
  assert.equal(dom.toastEl.classList.contains('show'), true);
  const activeTimer = scheduled.at(-1);
  assert.equal(activeTimer?.ms, 4400);
  activeTimer.fn();
  assert.equal(dom.toastEl.textContent, '');
  assert.equal(dom.toastEl.classList.contains('show'), false);
});

test('fallback hudMotion.pushToast path dismisses on clearToast and timeout without duplicate role=status', () => {
  const dom = makeDomFixture({ reducedMotion: true });
  const origGetById = dom.document.getElementById;
  dom.document.getElementById = id => (id === 'toast' ? null : origGetById(id));

  let fakeNow = 3000;
  let scheduled = [];
  let nextTimerId = 1;
  const ctx = makeBaseContext({
    document: dom.document,
    window: dom.window,
    matchMedia: dom.matchMedia,
    navigator: dom.navigator,
    setTimeout: (fn, ms) => {
      const id = nextTimerId++;
      scheduled.push({ id, fn, ms, cleared: false });
      return id;
    },
    clearTimeout: id => {
      const item = scheduled.find(t => t.id === id);
      if (item) item.cleared = true;
    },
    Date: { now: () => fakeNow },
    localStorage: { getItem: () => null },
    createHudMotion,
    createLiveAnnouncer: opts => createLiveAnnouncer({ ...opts, now: () => fakeNow }),
    haptic,
    resolveMotionPreference,
    safeAreaInsets,
  });

  runInNewContext(
    `${bodySource}
     toast('无旧元素回退提示');`,
    ctx,
  );

  const stack = dom.body.children.find(c => String(c.className || '').includes('toast-stack'));
  assert.ok(stack, 'fallback should mount hm-toast-stack when #toast is absent');
  assert.equal(stack.children.length, 1);
  assert.equal(
    countActiveStatusRoles([dom.body]),
    1,
    'fallback toast must not create duplicate active role=status alongside liveAnnouncer',
  );

  // clearToast synchronously dismisses fallback toast
  runInNewContext(`clearToast();`, ctx);
  assert.equal(stack.children.length, 0);

  // Timeout expiry synchronously dismisses fallback toast
  fakeNow += 500;
  runInNewContext(`toast('回退定时关闭');`, ctx);
  assert.equal(stack.children.length, 1);
  scheduled.at(-1).fn();
  assert.equal(stack.children.length, 0);
});

test('real safety business call sites route to assertive while normal business notices stay polite', () => {
  const dom = makeDomFixture({ reducedMotion: true });
  let fakeNow = 4000;
  let failStorage = false;
  const localStorage = {
    getItem: () => null,
    setItem: () => {
      if (failStorage) throw new Error('QuotaExceededError');
    },
  };
  const ctx = makeBaseContext({
    document: dom.document,
    window: dom.window,
    matchMedia: dom.matchMedia,
    navigator: dom.navigator,
    localStorage,
    PROGRESS_KEY: 'block-changsha-progress-v1',
    createPlaySession: () => ({ panel: null, started: true, subscribe: () => () => {} }),
    normalizePhotoFilter: v => v || 'natural',
    createHudMotion,
    createLiveAnnouncer: opts => createLiveAnnouncer({ ...opts, now: () => fakeNow }),
    haptic,
    resolveMotionPreference,
    safeAreaInsets,
  });

  // 1) Normal saveProgress(true) stays polite
  runInNewContext(
    `${bodySource}
     world = {
       getState: () => ({ x: 0, y: 0, z: 0, distanceWalked: 0 }),
       getClockState: () => ({ time: 'day', weather: 'clear', kind: 'realtime', hour: 12, playing: true }),
       getPhotoResumeFov: () => 65,
     };
     manifest = { version: 1 };
     visited = new Set();
     journey = { observeDistance() {}, snapshot: () => ({}) };
     audio = { preferences: () => ({ enabled: true }) };
     const dummyInput = { value: '1', checked: false };
     const origGet = document.getElementById;
     document.getElementById = id => origGet(id) ?? dummyInput;
     saveProgress(true);`,
    ctx,
  );

  const politeRegion = dom.body.children.find(c => c.getAttribute('data-hm-live') === 'polite');
  const assertiveRegion = dom.body.children.find(c => c.getAttribute('data-hm-live') === 'assertive');
  assert.match(politeRegion?.textContent || '', /生活进度已保存/);
  assert.equal(assertiveRegion?.textContent || '', '');

  // 2) Real storage failure in saveProgress() routes to assertive
  failStorage = true;
  fakeNow += 400;
  runInNewContext(`saveProgress(true);`, ctx);
  assert.match(assertiveRegion?.textContent || '', /浏览器未能保存进度/);

  // 3) Real audio storage failure in saveAudioPreferences() routes to assertive
  fakeNow += 400;
  runInNewContext(`saveAudioPreferences();`, ctx);
  assert.match(assertiveRegion?.textContent || '', /声音设置暂未保存/);

  // 4) Static verification of key safety business call sites in app.mjs
  assert.match(appSource, /result\.reason==='unsafe-landing'\?\{safety:true\}:undefined/);
  assert.match(appSource, /toast\(t\('联机已断开。'\),\{safety:true\}\)/);
  assert.match(appSource, /toast\(t\('无法连接联机服，请检查地址后重试。'\),\{safety:true\}\)/);
  assert.match(appSource, /if\(state\.blocked\.message\)toast\(state\.blocked\.message,\{safety:true\}\)/);
});

test('src/app.mjs respects redlines: no backdrop-filter, no forbidden tourism terms, no extra rAF/PointLight', () => {
  assert.equal(/backdrop-filter/i.test(appSource), false, 'app.mjs must not use backdrop-filter');
  const addedRegion = appSource.slice(
    appSource.indexOf('let hudMotion=null'),
    appSource.indexOf('function economyGiftTarget()'),
  );
  assert.equal(/\brequestAnimationFrame\b/.test(addedRegion), false, 'no new requestAnimationFrame in HUD motion wiring');
  assert.equal(/\bPointLight\b/.test(addedRegion), false, 'no new PointLight in HUD motion wiring');
  for (const forbidden of ['打卡', '摆拍', '游客评分']) {
    assert.equal(addedRegion.includes(forbidden), false, `forbidden term ${forbidden} found in added code`);
  }
});
