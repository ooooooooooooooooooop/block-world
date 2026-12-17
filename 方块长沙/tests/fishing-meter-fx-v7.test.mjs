import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  FISHING_TROPHY_THRESHOLDS_G,
  applyFishingFx,
  fishingFxState,
  resolveTensionZone,
  resolveTrophyTier,
} from '../src/fishing-meter-fx.mjs';
import { FISHING_CATCH_POOL_V2 } from '../src/fishing-catalog.mjs';

const readLayer = (name) => {
  const css = readFileSync('styles.css', 'utf8');
  const m = css.match(new RegExp(`/\\* V7:BEGIN ${name} \\*/([\\s\\S]*?)/\\* V7:END ${name} \\*/`));
  return m ? m[1] : readFileSync(`styles-v7/${name}.css`, 'utf8');
};

test('resolveTensionZone & fishingFxState enforce zone boundary truth table', () => {
  const cases = [
    { showTension: false, tension: 0.9, safeMin: 0.28, safeMax: 0.72, expectedZone: 'ok', expectedPulse: false },
    { showTension: true, tension: 0.0, safeMin: 0.28, safeMax: 0.72, expectedZone: 'slack', expectedPulse: false },
    { showTension: true, tension: 0.279, safeMin: 0.28, safeMax: 0.72, expectedZone: 'slack', expectedPulse: false },
    { showTension: true, tension: 0.28, safeMin: 0.28, safeMax: 0.72, expectedZone: 'ok', expectedPulse: false },
    { showTension: true, tension: 0.609, safeMin: 0.28, safeMax: 0.72, expectedZone: 'ok', expectedPulse: false },
    { showTension: true, tension: 0.61, safeMin: 0.28, safeMax: 0.72, expectedZone: 'strain', expectedPulse: false },
    { showTension: true, tension: 0.72, safeMin: 0.28, safeMax: 0.72, expectedZone: 'strain', expectedPulse: false },
    { showTension: true, tension: 0.721, safeMin: 0.28, safeMax: 0.72, expectedZone: 'danger', expectedPulse: true },
    { showTension: true, tension: 1.0, safeMin: 0.28, safeMax: 0.72, expectedZone: 'danger', expectedPulse: true },
    { showTension: true, tension: 0.45, safeMin: 0.28, safeMax: 0.72, surgeWarning: true, expectedZone: 'strain', expectedPulse: false },
  ];

  for (const c of cases) {
    const meter = {
      phase: c.showTension ? 'fighting' : 'waiting',
      showTension: c.showTension,
      tension: c.tension,
      safeMin: c.safeMin,
      safeMax: c.safeMax,
      surgeWarning: Boolean(c.surgeWarning),
    };
    assert.equal(resolveTensionZone(meter), c.expectedZone);
    const fx = fishingFxState(meter, { reducedMotion: false });
    assert.equal(fx.zone, c.expectedZone);
    assert.equal(fx.pulse, c.expectedPulse);
    assert.equal(fx.dataset.fxZone, c.expectedZone);
    if (c.expectedZone === 'danger') {
      assert.ok(fx.jitterPx >= 2, 'danger zone should jitter >= 2px');
      assert.equal(fx.cssVars['--fx-jitter'], `${fx.jitterPx}px`);
    } else if (c.expectedZone === 'strain') {
      assert.equal(fx.jitterPx, 1);
    } else {
      assert.equal(fx.jitterPx, 0);
    }
  }
});

test('reducedMotion disables jitterPx and pulse in danger and strain zones', () => {
  const dangerMeter = {
    phase: 'fighting',
    showTension: true,
    tension: 0.95,
    safeMin: 0.28,
    safeMax: 0.72,
  };
  const fx = fishingFxState(dangerMeter, { reducedMotion: true });
  assert.equal(fx.zone, 'danger');
  assert.equal(fx.jitterPx, 0);
  assert.equal(fx.pulse, false);
  assert.equal(fx.cssVars['--fx-jitter'], '0px');
  assert.equal(fx.cssVars['--fx-pulse'], '0');
  assert.equal(fx.dataset.fxReducedMotion, '1');
});

test('trophyTier thresholds match FISHING_CATCH_POOL_V2 fish weightG quantiles', () => {
  const weights = FISHING_CATCH_POOL_V2
    .filter((item) => item.kind === 'fish')
    .flatMap((item) => item.weightG)
    .sort((a, b) => a - b);

  const q = (p) => {
    const pos = p * (weights.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    return lo === hi ? weights[lo] : Math.round(weights[lo] + (weights[hi] - weights[lo]) * (pos - lo));
  };

  assert.equal(FISHING_TROPHY_THRESHOLDS_G.tier1, q(0.5));
  assert.equal(FISHING_TROPHY_THRESHOLDS_G.tier2, q(0.75));
  assert.equal(FISHING_TROPHY_THRESHOLDS_G.tier3, q(0.9));

  assert.equal(resolveTrophyTier(null), 0);
  assert.equal(resolveTrophyTier(0), 0);
  assert.equal(resolveTrophyTier(FISHING_TROPHY_THRESHOLDS_G.tier1 - 1), 0);
  assert.equal(resolveTrophyTier(FISHING_TROPHY_THRESHOLDS_G.tier1), 1);
  assert.equal(resolveTrophyTier(FISHING_TROPHY_THRESHOLDS_G.tier2 - 1), 1);
  assert.equal(resolveTrophyTier(FISHING_TROPHY_THRESHOLDS_G.tier2), 2);
  assert.equal(resolveTrophyTier(FISHING_TROPHY_THRESHOLDS_G.tier3 - 1), 2);
  assert.equal(resolveTrophyTier(FISHING_TROPHY_THRESHOLDS_G.tier3), 3);

  const fx = fishingFxState({ phase: 'caught', showTension: false }, { catchWeightG: FISHING_TROPHY_THRESHOLDS_G.tier3 });
  assert.equal(fx.trophyTier, 3);
  assert.equal(fx.dataset.fxTrophy, '3');
  assert.equal(fx.cssVars['--fx-trophy'], '3');
});

test('biteFlash and applyFishingFx write dataset/cssVars and gate haptics on preference & rising edge', () => {
  const props = new Map();
  const el = {
    dataset: {},
    style: {
      setProperty(k, v) {
        props.set(k, v);
      },
    },
  };

  const vibrateCalls = [];
  const mockNav = { vibrate: (pattern) => vibrateCalls.push(pattern) };

  const bitingFx = fishingFxState({ phase: 'biting', showTension: false }, { reducedMotion: false });
  assert.equal(bitingFx.biteFlash, true);
  assert.equal(bitingFx.dataset.fxBite, '1');

  // Haptics off by default
  applyFishingFx(el, bitingFx, { navigator: mockNav });
  assert.equal(el.dataset.fxBite, '1');
  assert.equal(props.get('--fx-bite'), '1');
  assert.equal(vibrateCalls.length, 0);

  // Reset to non-biting, then trigger rising edge with haptics: true
  const idleFx = fishingFxState({ phase: 'waiting', showTension: false }, { reducedMotion: false });
  applyFishingFx(el, idleFx, { haptics: true, navigator: mockNav });
  applyFishingFx(el, bitingFx, { haptics: true, navigator: mockNav });
  assert.equal(vibrateCalls.length, 1);

  // Repeated frame while still biting does not re-vibrate
  applyFishingFx(el, bitingFx, { haptics: true, navigator: mockNav });
  assert.equal(vibrateCalls.length, 1);

  // Reduced motion suppresses haptics even on rising edge
  applyFishingFx(el, idleFx, { haptics: true, navigator: mockNav });
  const reducedBitingFx = fishingFxState({ phase: 'biting', showTension: false }, { reducedMotion: true });
  applyFishingFx(el, reducedBitingFx, { haptics: true, navigator: mockNav });
  assert.equal(vibrateCalls.length, 1);
});

test('source has no requestAnimationFrame or PointLight and CSS includes reduced-motion fallback', () => {
  const src = readFileSync('src/fishing-meter-fx.mjs', 'utf8');
  assert.equal(/\brequestAnimationFrame\b/.test(src), false);
  assert.equal(/\bPointLight\b/.test(src), false);

  const css = readLayer('fishing-fx');
  assert.ok(css.includes('@keyframes fx-needle-jitter'));
  assert.ok(css.includes('@keyframes fx-danger-pulse'));
  assert.ok(css.includes('0.45s'));
  assert.ok(css.includes('conic-gradient'));
  assert.ok(css.includes('prefers-reduced-motion: reduce'));
  assert.ok(css.includes('outline: 2px solid'));
});
