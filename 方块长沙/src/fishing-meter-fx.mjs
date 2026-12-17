import { FISHING_CATCH_POOL_V2 } from './fishing-catalog.mjs';

function clamp01(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(1, num));
}

function linearQuantile(sortedValues, q) {
  if (!sortedValues.length) return 0;
  const pos = clamp01(q) * (sortedValues.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sortedValues[lo];
  const frac = pos - lo;
  return Math.round(sortedValues[lo] + (sortedValues[hi] - sortedValues[lo]) * frac);
}

function computeTrophyThresholds() {
  const fishWeights = [];
  for (const item of FISHING_CATCH_POOL_V2) {
    if (item?.kind !== 'fish' || !Array.isArray(item.weightG)) continue;
    for (const w of item.weightG) {
      if (Number.isFinite(w) && w > 0) fishWeights.push(w);
    }
  }
  fishWeights.sort((a, b) => a - b);
  return Object.freeze({
    tier1: linearQuantile(fishWeights, 0.5),
    tier2: linearQuantile(fishWeights, 0.75),
    tier3: linearQuantile(fishWeights, 0.9),
    source: 'FISHING_CATCH_POOL_V2 fish weightG quantiles (Q50/Q75/Q90)',
  });
}

export const FISHING_TROPHY_THRESHOLDS_G = computeTrophyThresholds();

export function resolveTrophyTier(catchWeightG) {
  const weight = typeof catchWeightG === 'number' ? catchWeightG : Number.NaN;
  if (!Number.isFinite(weight) || weight <= 0) return 0;
  if (weight >= FISHING_TROPHY_THRESHOLDS_G.tier3) return 3;
  if (weight >= FISHING_TROPHY_THRESHOLDS_G.tier2) return 2;
  if (weight >= FISHING_TROPHY_THRESHOLDS_G.tier1) return 1;
  return 0;
}

export function resolveTensionZone(meterState) {
  if (!meterState?.showTension) return 'ok';
  const tension = clamp01(meterState.tension ?? 0.5);
  const safeMin = clamp01(meterState.safeMin ?? 0.28);
  const safeMax = clamp01(meterState.safeMax ?? 0.72);
  if (tension < safeMin || meterState.tensionZone === 'slack') return 'slack';
  if (tension > safeMax || meterState.tensionZone === 'danger') return 'danger';
  const safeSpan = Math.max(0, safeMax - safeMin);
  const strainStart = safeMin + safeSpan * 0.75;
  if (safeSpan > 0 && tension >= strainStart) return 'strain';
  if (meterState.surgeWarning) return 'strain';
  return 'ok';
}

export function fishingFxState(meterState, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const reducedMotion = Boolean(opts.reducedMotion);
  const showTension = Boolean(meterState?.showTension);
  const zone = resolveTensionZone(meterState);
  const biteFlash = meterState?.phase === 'biting';
  const trophyTier = resolveTrophyTier(opts.catchWeightG);

  let jitterPx = 0;
  let pulse = false;
  if (!reducedMotion && showTension) {
    if (zone === 'strain') {
      jitterPx = 1;
    } else if (zone === 'danger') {
      const tension = clamp01(meterState?.tension ?? 0.5);
      const safeMax = clamp01(meterState?.safeMax ?? 0.72);
      const dangerSpan = Math.max(0.01, 1 - safeMax);
      const excessRatio = clamp01((tension - safeMax) / dangerSpan);
      jitterPx = 2 + Math.round(excessRatio * 2);
      pulse = true;
    }
  }

  const fxBite = biteFlash ? '1' : '0';
  const fxTrophy = String(trophyTier);
  const fxPulse = pulse ? '1' : '0';

  return {
    zone,
    jitterPx,
    pulse,
    biteFlash,
    trophyTier,
    reducedMotion,
    cssVars: {
      '--fx-jitter': `${jitterPx}px`,
      '--fx-pulse': fxPulse,
      '--fx-bite': fxBite,
      '--fx-trophy': fxTrophy,
    },
    dataset: {
      fxZone: zone,
      fxBite,
      fxTrophy,
      fxPulse,
      fxReducedMotion: reducedMotion ? '1' : '0',
    },
  };
}

export function applyFishingFx(el, fxState, options = {}) {
  if (!el || !fxState) return;
  const opts = options && typeof options === 'object' ? options : {};
  const wasBiting = el.dataset?.fxBite === '1';

  if (el.dataset && fxState.dataset) {
    for (const [key, value] of Object.entries(fxState.dataset)) {
      el.dataset[key] = String(value);
    }
  }

  if (el.style?.setProperty && fxState.cssVars) {
    for (const [prop, value] of Object.entries(fxState.cssVars)) {
      el.style.setProperty(prop, String(value));
    }
  }

  const reduced = Boolean(fxState.reducedMotion || opts.reducedMotion);
  if (fxState.biteFlash && !wasBiting && opts.haptics === true && !reduced) {
    const nav = opts.navigator ?? globalThis?.navigator;
    try {
      nav?.vibrate?.([35, 30, 55]);
    } catch {
      // Ignore haptics errors in restricted contexts.
    }
  }
}
