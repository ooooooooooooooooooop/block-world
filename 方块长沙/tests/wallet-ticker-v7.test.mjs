import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createWalletTicker,
  easeOutCubic,
  formatWalletDelta,
} from '../src/wallet-ticker.mjs';

function createMockEl() {
  const attrs = new Map();
  const classes = new Set();
  return {
    textContent: '',
    classList: {
      add: (...names) => names.forEach(n => classes.add(n)),
      remove: (...names) => names.forEach(n => classes.delete(n)),
      contains: n => classes.has(n),
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.get(k) ?? null;
    },
    removeAttribute(k) {
      attrs.delete(k);
    },
  };
}

const readLayer = name => {
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  const m = css.match(new RegExp(`/\\* V7:BEGIN ${name} \\*/([\\s\\S]*?)/\\* V7:END ${name} \\*/`));
  return m ? m[1] : readFileSync(new URL(`../styles-v7/${name}.css`, import.meta.url), 'utf8');
};

test('easeOutCubic and formatWalletDelta produce exact monotonic curve and signed integer formatting', () => {
  assert.equal(easeOutCubic(0), 0);
  assert.equal(easeOutCubic(1), 1);
  assert.ok(easeOutCubic(0.5) > 0.5 && easeOutCubic(0.5) < 1);
  assert.equal(formatWalletDelta(12), '+12');
  assert.equal(formatWalletDelta(-8), '\u22128');
  assert.equal(formatWalletDelta(1250), '+1,250');
  assert.equal(formatWalletDelta(-3400), '\u22123,400');
  assert.equal(formatWalletDelta(0), '0');
});

test('tick sequence monotonically approaches target for gains and losses and lands on exact integer with thousands grouping', () => {
  const el = createMockEl();
  const badgeEl = createMockEl();
  const ticker = createWalletTicker({ el, badgeEl, durationMs: 620 });

  // Initial set writes immediately without animation or badge
  ticker.set(1000, { initial: true });
  assert.equal(el.textContent, '1,000');
  assert.equal(ticker.isAnimating(), false);
  assert.equal(badgeEl.getAttribute('data-delta-sign'), null);

  // Positive gain: 1000 -> 1500
  ticker.set(1500);
  assert.equal(ticker.isAnimating(), true);
  assert.equal(badgeEl.textContent, '+500');
  assert.equal(badgeEl.getAttribute('data-delta-sign'), 'positive');
  assert.equal(badgeEl.getAttribute('aria-hidden'), 'true');

  let prev = 1000;
  let sawIntermediate = false;
  for (let i = 0; i < 12; i += 1) {
    const val = ticker.tick(60);
    assert.ok(val >= prev, `gain must be monotonic non-decreasing: ${val} < ${prev}`);
    assert.ok(val <= 1500, `gain must not overshoot: ${val} > 1500`);
    if (val > 1000 && val < 1500) sawIntermediate = true;
    prev = val;
  }
  assert.equal(sawIntermediate, true, 'should visit intermediate values before settling');
  assert.equal(prev, 1500);
  assert.equal(el.textContent, '1,500');
  assert.equal(ticker.isAnimating(), false);

  // Negative spend: 1500 -> 1492 (-8)
  ticker.set(1492);
  assert.equal(ticker.isAnimating(), true);
  assert.equal(badgeEl.textContent, '\u22128');
  assert.equal(badgeEl.getAttribute('data-delta-sign'), 'negative');

  prev = 1500;
  for (let i = 0; i < 15; i += 1) {
    const val = ticker.tick(50);
    assert.ok(val <= prev, `loss must be monotonic non-increasing: ${val} > ${prev}`);
    assert.ok(val >= 1492, `loss must not undershoot: ${val} < 1492`);
    prev = val;
  }
  assert.equal(prev, 1492);
  assert.equal(el.textContent, '1,492');
  assert.equal(ticker.isAnimating(), false);
});

test('consecutive income continues rolling from current displayed value without jumping', () => {
  const el = createMockEl();
  const badgeEl = createMockEl();
  const ticker = createWalletTicker({ el, badgeEl, durationMs: 600 });

  ticker.set(100, { initial: true });
  ticker.set(500);
  const pulse1 = badgeEl.getAttribute('data-delta-pulse');
  const mid = ticker.tick(150);
  assert.ok(mid > 100 && mid < 500, `expected mid value between 100 and 500, got ${mid}`);
  assert.equal(ticker.isAnimating(), true);

  // Second income arrives mid-roll: +300 -> target 800
  const snap = ticker.set(800);
  assert.equal(snap.from, mid, 'must continue rolling from current displayed value');
  assert.equal(snap.to, 800);
  assert.equal(snap.delta, 300);
  assert.equal(badgeEl.textContent, '+300');
  assert.equal(badgeEl.getAttribute('data-delta-sign'), 'positive');
  const pulse2 = badgeEl.getAttribute('data-delta-pulse');
  assert.notEqual(pulse2, pulse1, 'consecutive update should alternate pulse attribute to retrigger CSS animation');

  let prev = mid;
  for (let i = 0; i < 12; i += 1) {
    const val = ticker.tick(60);
    assert.ok(val >= prev, `continued roll must remain monotonic: ${val} < ${prev}`);
    assert.ok(val <= 800);
    prev = val;
  }
  assert.equal(prev, 800);
  assert.equal(el.textContent, '800');
  assert.equal(ticker.isAnimating(), false);
});

test('reducedMotion jumps directly to final value on set and settles immediately if toggled mid-roll', () => {
  let reduced = true;
  const el = createMockEl();
  const badgeEl = createMockEl();
  const ticker = createWalletTicker({
    el,
    badgeEl,
    durationMs: 620,
    reducedMotion: () => reduced,
  });

  ticker.set(200, { initial: true });
  ticker.set(212);
  assert.equal(el.textContent, '212');
  assert.equal(ticker.isAnimating(), false);
  assert.equal(badgeEl.textContent, '+12');
  assert.equal(badgeEl.getAttribute('data-delta-sign'), 'positive');

  // Toggle reducedMotion off -> animate -> toggle reducedMotion on mid-roll
  reduced = false;
  ticker.set(300);
  assert.equal(ticker.isAnimating(), true);
  const mid = ticker.tick(100);
  assert.ok(mid > 212 && mid < 300);

  reduced = true;
  const settled = ticker.tick(16);
  assert.equal(settled, 300);
  assert.equal(el.textContent, '300');
  assert.equal(ticker.isAnimating(), false);
});

test('dispose is idempotent, stops rolling, clears badge attributes, and null DOM is safe', () => {
  const el = createMockEl();
  const badgeEl = createMockEl();
  const ticker = createWalletTicker({ el, badgeEl, durationMs: 500 });
  ticker.set(50, { initial: true });
  ticker.set(150);
  ticker.tick(100);
  ticker.dispose();
  ticker.dispose();

  assert.equal(ticker.isAnimating(), false);
  assert.equal(badgeEl.getAttribute('data-delta-sign'), null);
  assert.equal(badgeEl.textContent, '');
  const before = el.textContent;
  ticker.set(999);
  ticker.tick(500);
  assert.equal(el.textContent, before);

  // Headless mode (no DOM elements)
  const headless = createWalletTicker({ durationMs: 200 });
  headless.set(10, { initial: true });
  headless.set(60);
  assert.equal(headless.isAnimating(), true);
  assert.equal(headless.tick(200), 60);
  assert.equal(headless.isAnimating(), false);
});

test('source redlines: wallet-ticker.mjs has no rAF, timers, PointLight, or bench-only branches', () => {
  const src = readFileSync(new URL('../src/wallet-ticker.mjs', import.meta.url), 'utf8');
  const forbidden = [
    'request' + 'AnimationFrame',
    'Point' + 'Light',
    'set' + 'Interval',
    'set' + 'Timeout',
    'isArtBenchContext',
    'artBench',
  ];
  for (const term of forbidden) {
    assert.equal(src.includes(term), false, `forbidden term found in wallet-ticker.mjs: ${term}`);
  }
});

test('hud-motion CSS layer (K4 dual-source) defines delta sign colors, 1.6s keyframes, tabular-nums, and reduced-motion fade', () => {
  const css = readLayer('hud-motion');
  assert.match(css, /\[data-delta-sign="positive"\]/);
  assert.match(css, /var\(--v7-jade/);
  assert.match(css, /\[data-delta-sign="negative"\]/);
  assert.match(css, /var\(--v7-cinnabar/);
  assert.match(css, /@keyframes\s+v7-wallet-delta-rise-a/);
  assert.match(css, /1\.6s/);
  assert.match(css, /font-variant-numeric:\s*tabular-nums/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(css, /@keyframes\s+v7-wallet-delta-fade-a[\s\S]*?opacity:\s*0[\s\S]*?opacity:\s*1/);

  // Ensure reduced-motion fade keyframes contain no transform displacement
  const fadeBlock = css.match(/@keyframes\s+v7-wallet-delta-fade-a\s*\{[\s\S]*?\}\s*\}/);
  assert.ok(fadeBlock, 'missing v7-wallet-delta-fade-a keyframes');
  assert.equal(fadeBlock[0].includes('transform'), false, 'reduced-motion fade keyframes must not use transform');
});
