import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MOTION_TOKENS,
  solveSpring,
  contrastRatio,
  meetsWcag,
  resolveMotionPreference,
  createLiveAnnouncer,
  createHudMotion,
  formatSignedDelta,
  haptic,
  safeAreaInsets,
  computeScaledLayout,
  localize,
} from '../src/hud-motion-a11y.mjs';

function createMockElement(tagName = 'div') {
  const attrs = new Map();
  const classes = new Set();
  const listeners = new Map();
  const animations = [];
  const node = {
    tagName: tagName.toUpperCase(),
    children: [],
    parentNode: null,
    style: {},
    textContent: '',
    type: '',
    animations,
    classList: {
      add: (...names) => names.forEach(n => classes.add(n)),
      remove: (...names) => names.forEach(n => classes.delete(n)),
      contains: n => classes.has(n),
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.get(k) ?? null; },
    appendChild(child) {
      child.parentNode = node;
      node.children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = node.children.indexOf(child);
      if (idx >= 0) node.children.splice(idx, 1);
      child.parentNode = null;
    },
    remove() {
      node.parentNode?.removeChild?.(node);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(evt) {
      for (const fn of listeners.get(evt.type) ?? []) fn(evt);
    },
    animate(keyframes, options) {
      const anim = {
        keyframes,
        options,
        cancelled: false,
        finished: Promise.resolve(),
        cancel() { anim.cancelled = true; },
      };
      animations.push(anim);
      return anim;
    },
  };
  Object.defineProperty(node, 'className', {
    get: () => [...classes].join(' '),
    set: val => {
      classes.clear();
      String(val).split(/\s+/).filter(Boolean).forEach(n => classes.add(n));
    },
  });
  return node;
}

function createMockDocument({ withAdoptedStyleSheets = true } = {}) {
  const head = createMockElement('head');
  const body = createMockElement('body');
  const docListeners = new Map();
  const doc = {
    head,
    body,
    documentElement: body,
    createElement: tag => createMockElement(tag),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    dispatchEvent(evt) {
      for (const fn of docListeners.get(evt.type) ?? []) fn(evt);
    },
  };
  if (withAdoptedStyleSheets) {
    doc.adoptedStyleSheets = [];
  }
  return doc;
}

class MockCSSStyleSheet {
  constructor() {
    this.cssText = '';
  }
  replaceSync(text) {
    this.cssText = text;
  }
}

test('MOTION_TOKENS exposes all five semantic tiers', () => {
  for (const tier of ['enter', 'exit', 'emphasis', 'ticker', 'letterbox']) {
    const token = MOTION_TOKENS[tier];
    assert.ok(token, `missing tier ${tier}`);
    assert.ok(Number.isFinite(token.durationMs) && token.durationMs > 0);
    assert.match(token.easing, /^cubic-bezier\(/);
    assert.ok(token.spring.stiffness > 0);
    assert.ok(token.spring.damping > 0);
    assert.ok(token.spring.mass > 0);
  }
});

test('solveSpring handles underdamped, critically damped, overdamped, and t=0/NaN', () => {
  // Exact t=0
  const atZero = solveSpring({ stiffness: 300, damping: 20, mass: 1, from: 10, to: 100, velocity: 5 }, 0);
  assert.equal(atZero.value, 10);
  assert.equal(atZero.velocity, 5);
  assert.equal(atZero.settled, false);

  // Underdamped overshoots target 100 from 0
  let maxVal = -Infinity;
  for (let t = 0.01; t <= 0.6; t += 0.01) {
    const s = solveSpring({ stiffness: 320, damping: 12, mass: 1, from: 0, to: 100 }, t);
    if (s.value > maxVal) maxVal = s.value;
  }
  assert.ok(maxVal > 100, `underdamped should overshoot 100, got ${maxVal}`);
  const underEnd = solveSpring({ stiffness: 320, damping: 12, mass: 1, from: 0, to: 100 }, 5);
  assert.equal(underEnd.settled, true);
  assert.equal(underEnd.value, 100);

  // Critically damped (zeta = 1 -> damping = 2 * sqrt(k*m) = 20 for k=100, m=1)
  let prevCrit = 0;
  for (let t = 0.02; t <= 1.0; t += 0.02) {
    const s = solveSpring({ stiffness: 100, damping: 20, mass: 1, from: 0, to: 100 }, t);
    assert.ok(s.value >= prevCrit - 1e-9, 'critically damped should be monotonic from rest');
    assert.ok(s.value <= 100 + 1e-9, 'critically damped should not overshoot from rest');
    prevCrit = s.value;
  }
  assert.equal(solveSpring({ stiffness: 100, damping: 20, mass: 1, from: 0, to: 100 }, 4).settled, true);

  // Overdamped (zeta > 1)
  let prevOver = 0;
  for (let t = 0.02; t <= 1.0; t += 0.02) {
    const s = solveSpring({ stiffness: 100, damping: 40, mass: 1, from: 0, to: 100 }, t);
    assert.ok(s.value >= prevOver - 1e-9, 'overdamped should be monotonic from rest');
    assert.ok(s.value <= 100 + 1e-9, 'overdamped should not overshoot from rest');
    prevOver = s.value;
  }
  assert.equal(solveSpring({ stiffness: 100, damping: 40, mass: 1, from: 0, to: 100 }, 6).settled, true);

  // Extreme overdamped stability (stiffness=100, damping=1e10, mass=1, t=1e10)
  const extremeMid = solveSpring({ stiffness: 100, damping: 1e10, mass: 1, from: 0, to: 100 }, 1e8);
  assert.ok(Number.isFinite(extremeMid.value) && extremeMid.value > 50 && extremeMid.value < 100);
  const extremeEnd = solveSpring({ stiffness: 100, damping: 1e10, mass: 1, from: 0, to: 100 }, 1e10);
  assert.equal(extremeEnd.settled, true);
  assert.equal(extremeEnd.value, 100);
  assert.equal(extremeEnd.velocity, 0);

  // Null/NaN safety
  const safe = solveSpring(null, Number.NaN);
  assert.equal(safe.value, 0);
  assert.equal(safe.settled, true);
});

test('contrastRatio and meetsWcag follow WCAG 2.x relative luminance including alpha compositing', () => {
  assert.equal(contrastRatio('#ffffff', '#000000'), 21);
  assert.equal(contrastRatio('#fff', '#000'), 21);
  assert.equal(contrastRatio('rgb(255, 255, 255)', 'rgb(0, 0, 0)'), 21);
  assert.equal(contrastRatio('#336699', '#336699'), 1);

  // Alpha channel compositing (#rgba, #rrggbbaa, rgba())
  assert.equal(contrastRatio('#0000', '#ffffff'), 1);
  assert.equal(meetsWcag('#0000', '#ffffff', { level: 'AA' }), false);
  assert.equal(contrastRatio('#00000000', '#ffffff'), 1);
  assert.equal(meetsWcag('#00000000', '#ffffff', { level: 'AA' }), false);
  assert.equal(contrastRatio('rgba(0, 0, 0, 0)', '#ffffff'), 1);
  assert.equal(meetsWcag('rgba(0, 0, 0, 0)', '#ffffff', { level: 'AA' }), false);
  assert.equal(contrastRatio('#000f', '#ffff'), 21);
  assert.equal(contrastRatio('rgba(0, 0, 0, 1)', '#ffffff'), 21);
  const semi = contrastRatio('rgba(0, 0, 0, 0.5)', '#ffffff');
  assert.ok(semi > 3 && semi < 4.5, `expected semi-transparent black on white between 3 and 4.5, got ${semi}`);
  assert.equal(meetsWcag('rgba(0, 0, 0, 0.5)', '#ffffff', { level: 'AA' }), false);
  assert.equal(meetsWcag('rgba(0, 0, 0, 0.5)', '#ffffff', { level: 'AA', largeText: true }), true);

  assert.equal(meetsWcag('#ffffff', '#000000', { level: 'AAA' }), true);
  assert.equal(meetsWcag('#767676', '#ffffff', { level: 'AA' }), true);
  assert.equal(meetsWcag('#767676', '#ffffff', { level: 'AAA' }), false);
  assert.equal(meetsWcag('#949494', '#ffffff', { level: 'AA', largeText: true }), true);
  assert.equal(meetsWcag('#949494', '#ffffff', { level: 'AA', largeText: false }), false);

  assert.equal(contrastRatio(null, '#000'), 1);
  assert.equal(meetsWcag(null, '#000'), false);
});

test('resolveMotionPreference degrades safely without matchMedia and reads queries when present', () => {
  assert.deepEqual(resolveMotionPreference(), {
    reducedMotion: false,
    prefersContrast: false,
    forcedColors: false,
  });
  assert.deepEqual(resolveMotionPreference(null), {
    reducedMotion: false,
    prefersContrast: false,
    forcedColors: false,
  });

  const resolved = resolveMotionPreference({
    matchMedia: q => ({
      matches: q.includes('prefers-reduced-motion') || q.includes('forced-colors'),
    }),
  });
  assert.deepEqual(resolved, {
    reducedMotion: true,
    prefersContrast: false,
    forcedColors: true,
  });
});

test('createLiveAnnouncer queues, deduplicates, rate-limits, gates assertive to safety, and disposes cleanly', () => {
  let clock = 1000;
  const doc = createMockDocument();
  const announcer = createLiveAnnouncer({
    document: doc,
    now: () => clock,
    minIntervalMs: 300,
    defaultDedupeMs: 1500,
  });

  const politeNode = doc.body.children.find(n => n.getAttribute('data-hm-live') === 'polite');
  const assertiveNode = doc.body.children.find(n => n.getAttribute('data-hm-live') === 'assertive');
  assert.ok(politeNode && assertiveNode);

  // Non-safety assertive is downgraded to polite
  const r1 = announcer.announce('普通提示', { politeness: 'assertive' });
  assert.equal(r1.accepted, true);
  assert.equal(r1.politeness, 'polite');
  assert.equal(politeNode.textContent, '普通提示');

  // Dedupe within window
  clock += 100;
  const rDup = announcer.announce('普通提示');
  assert.equal(rDup.accepted, false);
  assert.equal(rDup.reason, 'duplicate');

  // Rate-limited -> queued; consecutive duplicate B while queued must be deduplicated
  const r2 = announcer.announce('第二条提示');
  assert.equal(r2.accepted, true);
  assert.equal(r2.queued, true);
  assert.equal(announcer.getQueueLength(), 1);

  clock += 50;
  const r2Dup = announcer.announce('第二条提示');
  assert.equal(r2Dup.accepted, false);
  assert.equal(r2Dup.reason, 'duplicate');
  assert.equal(announcer.getQueueLength(), 1);

  // Advance clock past minIntervalMs and flush twice: B must emit once and never twice
  clock += 350;
  const flushed1 = announcer.flush();
  assert.equal(flushed1?.text, '第二条提示');
  assert.equal(politeNode.textContent, '第二条提示');
  assert.equal(announcer.getQueueLength(), 0);
  clock += 350;
  assert.equal(announcer.flush(), null);

  // Safety event uses assertive
  clock += 400;
  const rSafe = announcer.announce('前方路口信号注意', { politeness: 'assertive', safety: true });
  assert.equal(rSafe.accepted, true);
  assert.equal(rSafe.politeness, 'assertive');
  assert.equal(assertiveNode.textContent, '前方路口信号注意');

  // Idempotent dispose removes nodes
  announcer.dispose();
  announcer.dispose();
  assert.equal(doc.body.children.length, 0);
  assert.equal(announcer.announce('after dispose').accepted, false);
});

test('createHudMotion injects styles (adoptedStyleSheets and <style data-hm> fallback) and disposes cleanly', () => {
  const doc1 = createMockDocument({ withAdoptedStyleSheets: true });
  const hud1 = createHudMotion({ document: doc1, CSSStyleSheet: MockCSSStyleSheet });
  assert.equal(doc1.adoptedStyleSheets.length, 1);
  assert.match(doc1.adoptedStyleSheets[0].cssText, /\.hm-toast-stack/);
  hud1.dispose();
  hud1.dispose();
  assert.equal(doc1.adoptedStyleSheets.length, 0);

  const doc2 = createMockDocument({ withAdoptedStyleSheets: false });
  const hud2 = createHudMotion({ document: doc2 });
  const styleEl = doc2.head.children.find(n => n.tagName === 'STYLE');
  assert.ok(styleEl);
  assert.equal(styleEl.getAttribute('data-hm'), 'hm-');
  hud2.dispose();
  assert.equal(doc2.head.children.length, 0);

  // Non-hm- styleNamespace must fall back to hm-
  const doc3 = createMockDocument({ withAdoptedStyleSheets: true });
  const hud3 = createHudMotion({ document: doc3, CSSStyleSheet: MockCSSStyleSheet, styleNamespace: 'x-' });
  assert.equal(hud3.styleNamespace, 'hm-');
  assert.match(doc3.adoptedStyleSheets[0].cssText, /\.hm-toast-stack/);
  assert.equal(doc3.adoptedStyleSheets[0].cssText.includes('.x-'), false);
  hud3.dispose();

  // Valid hm- prefixed custom namespace is preserved
  const doc4 = createMockDocument({ withAdoptedStyleSheets: true });
  const hud4 = createHudMotion({ document: doc4, CSSStyleSheet: MockCSSStyleSheet, styleNamespace: 'hm-alt-' });
  assert.equal(hud4.styleNamespace, 'hm-alt-');
  assert.match(doc4.adoptedStyleSheets[0].cssText, /\.hm-alt-toast-stack/);
  hud4.dispose();
});

test('createHudMotion letterbox, tabular counter, toast stack (Esc + cap), press feedback, and reducedMotion', () => {
  const doc = createMockDocument({ withAdoptedStyleSheets: true });
  let reduced = false;
  const hud = createHudMotion({
    document: doc,
    CSSStyleSheet: MockCSSStyleSheet,
    matchMedia: q => ({ matches: reduced && q.includes('prefers-reduced-motion') }),
    maxToasts: 3,
  });

  // Letterbox open/close
  const lbOpen = hud.setLetterbox(true, { heightPx: 64 });
  assert.equal(lbOpen.open, true);
  assert.equal(lbOpen.heightPx, 64);
  const topBar = doc.body.children.find(n => n.classList.contains('hm-letterbox-top'));
  assert.ok(topBar);
  assert.equal(topBar.style.height, '64px');

  // Counter with tabular-nums and +/- sign
  const counterEl = createMockElement('span');
  hud.animateCounter(counterEl, { from: 100, to: 125.5, showDelta: true });
  assert.equal(counterEl.classList.contains('hm-tabular'), true);
  assert.equal(counterEl.classList.contains('hm-delta-positive'), true);
  assert.equal(counterEl.textContent, '+¥25.50');
  assert.equal(formatSignedDelta(-12.5), '−¥12.50');

  // Toast cap = 3 & Esc dismisses newest
  hud.pushToast({ id: 't1', title: '1' });
  hud.pushToast({ id: 't2', title: '2' });
  hud.pushToast({ id: 't3', title: '3' });
  hud.pushToast({ id: 't4', title: '4' });
  assert.deepEqual(hud.getToasts().map(t => t.id), ['t2', 't3', 't4']);
  doc.dispatchEvent({ type: 'keydown', key: 'Escape' });
  assert.deepEqual(hud.getToasts().map(t => t.id), ['t2', 't3']);

  // Press feedback & focus-visible class
  const btn = createMockElement('button');
  hud.bindPressFeedback(btn);
  assert.equal(btn.classList.contains('hm-pressable'), true);
  assert.equal(btn.classList.contains('hm-focus-ring'), true);
  btn.dispatchEvent({ type: 'pointerdown' });
  assert.equal(btn.animations.length, 1);

  // Reduced motion: zero transform in keyframes
  reduced = true;
  const reducedBtn = createMockElement('button');
  hud.bindPressFeedback(reducedBtn);
  reducedBtn.dispatchEvent({ type: 'pointerdown' });
  for (const frame of reducedBtn.animations[0].keyframes) {
    assert.equal('transform' in frame, false, 'reducedMotion keyframes must not contain transform');
  }
  hud.setLetterbox(false);
  for (const frame of topBar.animations.at(-1).keyframes) {
    assert.equal('transform' in frame, false, 'reducedMotion letterbox must not contain transform');
  }

  hud.dispose();
  assert.equal(doc.body.children.length, 0);
});

test('haptic, safeAreaInsets, computeScaledLayout (200% scale non-overflow), and localize', () => {
  assert.equal(haptic('tap', { enabled: false, navigator: { vibrate: () => true } }), false);
  assert.equal(haptic('tap', { enabled: true, navigator: null }), false);
  let vibrated = null;
  assert.equal(haptic('success', { enabled: true, navigator: { vibrate: p => { vibrated = p; return true; } } }), true);
  assert.deepEqual(vibrated, [12, 30, 18]);

  assert.deepEqual(safeAreaInsets(), { top: 0, right: 0, bottom: 0, left: 0 });
  const insets = safeAreaInsets({
    document: { documentElement: {} },
    getComputedStyle: () => ({
      getPropertyValue: p => (p === '--safe-area-inset-top' ? '24px' : '0px'),
    }),
  });
  assert.equal(insets.top, 24);

  // 200% font scale must not overflow on mobile or desktop
  const mobile200 = computeScaledLayout({ viewportWidth: 360, viewportHeight: 640, fontScale: 2.0 });
  assert.equal(mobile200.overflows, false);
  assert.ok(mobile200.hudMaxWidth <= mobile200.availableWidth);
  assert.equal(mobile200.compactMode, true);

  const desktop200 = computeScaledLayout({ viewportWidth: 1280, viewportHeight: 720, fontScale: 2.0 });
  assert.equal(desktop200.overflows, false);
  assert.ok(desktop200.hudMaxWidth <= desktop200.availableWidth);

  // Ultra-narrow 200px viewport at 200% font scale must honestly report overflow and never exceed availableWidth
  const narrow200 = computeScaledLayout({ viewportWidth: 200, viewportHeight: 640, fontScale: 2.0 });
  assert.equal(narrow200.viewportWidth, 200);
  assert.equal(narrow200.availableWidth, 200);
  assert.ok(narrow200.hudMaxWidth <= narrow200.availableWidth);
  assert.equal(narrow200.overflows, true);

  // Bilingual localize
  assert.equal(localize('toast.close', 'zh-CN'), '关闭提示');
  assert.equal(localize('toast.close', 'en'), 'Dismiss notice');
  assert.equal(localize(null, 'en'), '');
});

test('createHudMotion keeps toast and letterbox visible during exit animation and cleans up on finish or dispose', async () => {
  const pendingAnims = [];
  const doc = createMockDocument({ withAdoptedStyleSheets: true });
  const origCreate = doc.createElement;
  doc.createElement = tag => {
    const el = origCreate(tag);
    el.animate = (keyframes, options) => {
      let resolveFinished;
      const finished = new Promise(resolve => { resolveFinished = resolve; });
      const anim = {
        keyframes,
        options,
        cancelled: false,
        finished,
        finish() { resolveFinished(); },
        cancel() {
          anim.cancelled = true;
          resolveFinished();
        },
      };
      el.animations.push(anim);
      pendingAnims.push(anim);
      return anim;
    };
    return el;
  };

  let reduced = false;
  const hud = createHudMotion({
    document: doc,
    CSSStyleSheet: MockCSSStyleSheet,
    matchMedia: q => ({ matches: reduced && q.includes('prefers-reduced-motion') }),
  });

  // Toast exit remains in DOM until exit animation finishes
  hud.pushToast({ id: 'tx', title: 'Exit visible' });
  const stack = doc.body.children.find(n => n.classList.contains('hm-toast-stack'));
  assert.equal(stack.children.length, 1);
  const toastNode = stack.children[0];
  hud.dismissToast('tx');
  assert.equal(hud.getToasts().length, 0);
  assert.equal(stack.children.length, 1, 'toast node must stay mounted while exit animation plays');
  toastNode.animations.at(-1).finish();
  await toastNode.animations.at(-1).finished;
  assert.equal(stack.children.length, 0, 'toast node must be removed after exit animation finishes');

  // Letterbox close keeps bar height until exit animation finishes
  hud.setLetterbox(true, { heightPx: 60 });
  const topBar = doc.body.children.find(n => n.classList.contains('hm-letterbox-top'));
  const bottomBar = doc.body.children.find(n => n.classList.contains('hm-letterbox-bottom'));
  assert.equal(topBar.style.height, '60px');
  hud.setLetterbox(false);
  assert.equal(topBar.style.height, '60px', 'top letterbox must keep height while closing animation plays');
  assert.equal(bottomBar.style.height, '60px', 'bottom letterbox must keep height while closing animation plays');
  topBar.animations.at(-1).finish();
  bottomBar.animations.at(-1).finish();
  await Promise.all([topBar.animations.at(-1).finished, bottomBar.animations.at(-1).finished]);
  assert.equal(topBar.style.height, '0px');
  assert.equal(bottomBar.style.height, '0px');

  // Reduced motion cleans up synchronously
  reduced = true;
  hud.pushToast({ id: 'tr', title: 'Reduced' });
  assert.equal(stack.children.length, 1);
  hud.dismissToast('tr');
  assert.equal(stack.children.length, 0, 'reducedMotion must remove toast synchronously');

  hud.setLetterbox(true, { heightPx: 48 });
  assert.equal(topBar.style.height, '48px');
  hud.setLetterbox(false);
  assert.equal(topBar.style.height, '0px', 'reducedMotion must collapse letterbox synchronously');

  // dispose() cancels in-flight exit animations and immediately removes nodes
  reduced = false;
  hud.pushToast({ id: 'td', title: 'Dispose mid-exit' });
  const disposeNode = stack.children[0];
  hud.dismissToast('td');
  const inFlightExit = disposeNode.animations.at(-1);
  assert.equal(stack.children.length, 1);
  hud.dispose();
  assert.equal(inFlightExit.cancelled, true);
  assert.equal(stack.children.length, 0);
  assert.equal(doc.body.children.length, 0);
});

test('animateCounter delegates to optional ticker while preserving default behavior and MOTION_TOKENS', () => {
  const doc = createMockDocument({ withAdoptedStyleSheets: true });
  const hud = createHudMotion({ document: doc, CSSStyleSheet: MockCSSStyleSheet });
  const el = createMockElement('span');

  const calls = [];
  const fakeTicker = {
    set(next, opts) {
      calls.push({ next, opts });
      el.textContent = `rolling:${next}`;
    },
  };

  const res = hud.animateCounter(el, { from: 100, to: 150, ticker: fakeTicker });
  assert.deepEqual(calls, [{ next: 150, opts: { initial: false } }]);
  assert.equal(res.from, 100);
  assert.equal(res.to, 150);
  assert.equal(res.delta, 50);
  assert.equal(el.textContent, 'rolling:150');
  assert.equal(el.classList.contains('hm-tabular'), true);
  assert.equal(el.classList.contains('hm-delta-positive'), true);
  assert.equal(el.getAttribute('data-delta-sign'), 'positive');
  assert.equal(el.animations.length, 0, 'delegated ticker should not trigger legacy jump animation');

  // Default path without ticker remains unchanged
  const legacyEl = createMockElement('span');
  const legacyRes = hud.animateCounter(legacyEl, { from: 50, to: 40, showDelta: true });
  assert.equal(legacyRes.text, '−¥10.00');
  assert.equal(legacyEl.textContent, '−¥10.00');
  assert.equal(legacyEl.getAttribute('data-delta-sign'), 'negative');
  assert.equal(legacyEl.animations.length, 1);

  assert.equal(MOTION_TOKENS.ticker.durationMs, 360);
  hud.dispose();
});

test('source redlines: no forbidden globals/timers/CSS or legacy tourism terms', () => {
  const src = readFileSync(new URL('../src/hud-motion-a11y.mjs', import.meta.url), 'utf8');
  const forbidden = [
    'request' + 'AnimationFrame',
    'Point' + 'Light',
    'set' + 'Interval',
    'set' + 'Timeout',
    'backdrop' + '-filter',
    '漫游',
    '旅游',
    '游客',
    '出门逛长沙',
    '自由游玩体验',
  ];
  for (const term of forbidden) {
    assert.equal(src.includes(term), false, `forbidden term found: ${term}`);
  }
});
