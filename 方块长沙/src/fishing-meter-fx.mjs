import { FISHING_CATCH_POOL_V2 } from './fishing-catalog.mjs';

function clamp01(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(1, num));
}

function clamp(value, min, max) {
  const num = Number(value);
  if (!Number.isFinite(num)) return min;
  return Math.max(min, Math.min(max, num));
}

function round4(value) {
  const rounded = Number(value.toFixed(4));
  return rounded === 0 ? 0 : rounded;
}

function smoothstep(edge0, edge1, x) {
  if (edge1 === edge0) return x >= edge1 ? 1 : 0;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function normalizeHour(hour) {
  if (hour === null || hour === undefined || hour === '') return 12;
  const num = Number(hour);
  if (!Number.isFinite(num)) return 12;
  return ((num % 24) + 24) % 24;
}

const BOBBER_CADENCE_PROFILES = Object.freeze({
  light: Object.freeze({
    nibbleEnd: 0.5,
    dipEnd: 0.9,
    cycleSec: 1.55,
    nibbleAmp: 0.14,
    nibbleFreq: 5.2,
    nibbleLiftBias: 0.05,
    dipDepth: -0.34,
    sinkDepth: -0.56,
    rippleScale: 0.68,
  }),
  medium: Object.freeze({
    nibbleEnd: 0.75,
    dipEnd: 1.35,
    cycleSec: 2.25,
    nibbleAmp: 0.17,
    nibbleFreq: 3.6,
    nibbleLiftBias: 0,
    dipDepth: -0.46,
    sinkDepth: -0.78,
    rippleScale: 0.85,
  }),
  heavy: Object.freeze({
    nibbleEnd: 1.05,
    dipEnd: 1.9,
    cycleSec: 3.1,
    nibbleAmp: 0.22,
    nibbleFreq: 2.1,
    nibbleLiftBias: -0.06,
    dipDepth: -0.58,
    sinkDepth: -0.96,
    rippleScale: 1,
  }),
  trophy: Object.freeze({
    nibbleEnd: 1.2,
    dipEnd: 2.15,
    cycleSec: 3.45,
    nibbleAmp: 0.25,
    nibbleFreq: 1.8,
    nibbleLiftBias: -0.08,
    dipDepth: -0.64,
    sinkDepth: -1,
    rippleScale: 1,
  }),
});

export function evaluateBobberBiteCadence(phaseSec, weightClass = 'medium', reducedMotion = false) {
  const rawPhase = Number(phaseSec);
  const safePhase = Number.isFinite(rawPhase) && rawPhase > 0 ? rawPhase : 0;
  const normalizedWeight = typeof weightClass === 'string'
    && Object.prototype.hasOwnProperty.call(BOBBER_CADENCE_PROFILES, weightClass)
    ? weightClass
    : 'medium';
  const profile = BOBBER_CADENCE_PROFILES[normalizedWeight];
  const reduced = Boolean(reducedMotion);
  const t = safePhase % profile.cycleSec;

  let stage = 'nibble';
  let verticalOffset = 0;
  let rippleIntensity = 0;
  let strikeWindowOpen = false;

  if (t < profile.nibbleEnd) {
    stage = 'nibble';
    const u = clamp01(t / profile.nibbleEnd);
    if (reduced) {
      verticalOffset = clamp(-profile.nibbleAmp * (0.45 + 0.35 * u) + profile.nibbleLiftBias * 0.5, -1, 1);
      rippleIntensity = clamp01((0.18 + 0.14 * u) * profile.rippleScale);
    } else {
      const osc = Math.sin(u * Math.PI * profile.nibbleFreq);
      const env = Math.sin(u * Math.PI);
      verticalOffset = clamp(
        profile.nibbleLiftBias - profile.nibbleAmp * (0.35 + 0.65 * Math.abs(osc)) * (0.55 + 0.45 * env),
        -1,
        1,
      );
      rippleIntensity = clamp01((0.16 + 0.24 * Math.abs(osc) * (0.6 + 0.4 * u)) * profile.rippleScale);
    }
  } else if (t < profile.dipEnd) {
    stage = 'dip';
    const u = clamp01((t - profile.nibbleEnd) / (profile.dipEnd - profile.nibbleEnd));
    const drop = smoothstep(0, 0.35, u);
    if (reduced) {
      verticalOffset = clamp(profile.dipDepth * (0.55 + 0.45 * drop), -1, 1);
      rippleIntensity = clamp01((0.42 + 0.14 * drop) * profile.rippleScale);
    } else {
      const tremor = u > 0.35 ? Math.sin((u - 0.35) * Math.PI * 6) * 0.035 : 0;
      verticalOffset = clamp(profile.dipDepth * (0.35 + 0.65 * drop) + tremor, -1, 1);
      rippleIntensity = clamp01((0.38 + 0.26 * drop + Math.abs(tremor) * 1.4) * profile.rippleScale);
    }
  } else {
    stage = 'sink';
    strikeWindowOpen = true;
    const u = clamp01((t - profile.dipEnd) / (profile.cycleSec - profile.dipEnd));
    const plunge = smoothstep(0, 0.22, u);
    if (reduced) {
      verticalOffset = clamp(profile.dipDepth + (profile.sinkDepth - profile.dipDepth) * plunge, -1, 1);
      rippleIntensity = clamp01((0.68 + 0.22 * plunge) * profile.rippleScale);
    } else {
      const surge = Math.sin(u * Math.PI * 4) * 0.045 * (1 - 0.4 * u);
      verticalOffset = clamp(
        profile.dipDepth + (profile.sinkDepth - profile.dipDepth) * plunge - Math.abs(surge),
        -1,
        1,
      );
      rippleIntensity = clamp01((0.72 + 0.28 * plunge) * profile.rippleScale);
    }
  }

  return {
    verticalOffset: round4(verticalOffset),
    rippleIntensity: round4(rippleIntensity),
    stage,
    strikeWindowOpen,
  };
}

export function evaluateLineTensionFeedback(params = {}) {
  const input = params && typeof params === 'object' ? params : {};
  const tension = clamp01(input.tension ?? 0);
  const fishStrength = clamp01(input.fishStrength ?? 0);
  const inputRodBend = clamp01(input.rodBend ?? 0);
  const hour = normalizeHour(input.hour);
  const reducedMotion = Boolean(input.reducedMotion);

  const computedArc = clamp01(
    Math.pow(tension, 0.85) * (0.68 + 0.32 * fishStrength) + fishStrength * tension * 0.12,
  );
  const rodArc = clamp01(Math.max(inputRodBend, computedArc));
  const dragProgress = clamp01(tension * 0.88 + tension * fishStrength * 0.12);

  let dragAlertLevel = 'none';
  if (tension >= 0.82 || (tension >= 0.76 && fishStrength >= 0.7)) {
    dragAlertLevel = 'critical';
  } else if (tension >= 0.62 || (tension >= 0.55 && fishStrength >= 0.75)) {
    dragAlertLevel = 'warn';
  }
  const dragAlert = dragAlertLevel !== 'none';

  let handleVibration = 0;
  if (!reducedMotion && tension > 0.05) {
    const loadFactor = smoothstep(0.15, 0.95, tension);
    const alertBoost = dragAlertLevel === 'critical' ? 0.24 : (dragAlertLevel === 'warn' ? 0.1 : 0);
    handleVibration = clamp01(loadFactor * (0.35 + 0.55 * fishStrength) + alertBoost);
  }

  let nightBobberGlow = 0;
  if (hour >= 19.4 || hour <= 5.2) {
    nightBobberGlow = 1;
  } else if (hour > 18.0 && hour < 19.4) {
    nightBobberGlow = smoothstep(18.0, 19.4, hour);
  } else if (hour > 5.2 && hour < 6.5) {
    nightBobberGlow = 1 - smoothstep(5.2, 6.5, hour);
  }
  nightBobberGlow = clamp01(nightBobberGlow);

  const bobberTipColor = nightBobberGlow >= 0.35
    ? '#39ff88'
    : (nightBobberGlow > 0 ? '#ffaa33' : '#ff5a36');

  return {
    rodArc: round4(rodArc),
    handleVibration: round4(handleVibration),
    dragAlertLevel,
    dragAlert,
    dragProgress: round4(dragProgress),
    nightBobberGlow: round4(nightBobberGlow),
    bobberTipColor,
    reducedMotion,
  };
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

  const tensionFeedback = evaluateLineTensionFeedback({
    tension: showTension ? (meterState?.tension ?? 0) : 0,
    fishStrength: opts.fishStrength ?? meterState?.fishStrength ?? 0,
    rodBend: opts.rodBend ?? meterState?.rodBend ?? 0,
    hour: opts.hour ?? meterState?.hour,
    reducedMotion,
  });

  const rawBobberPhase = opts.bobberPhaseSec ?? meterState?.bobberPhaseSec;
  const hasBobberPhase = rawBobberPhase !== undefined && rawBobberPhase !== null;
  const bobberCadence = (biteFlash || hasBobberPhase)
    ? evaluateBobberBiteCadence(
      hasBobberPhase ? rawBobberPhase : 0,
      opts.weightClass ?? meterState?.weightClass ?? 'medium',
      reducedMotion,
    )
    : null;

  return {
    zone,
    jitterPx,
    pulse,
    biteFlash,
    trophyTier,
    reducedMotion,
    tensionFeedback,
    bobberCadence,
    cssVars: {
      '--fx-jitter': `${jitterPx}px`,
      '--fx-pulse': fxPulse,
      '--fx-bite': fxBite,
      '--fx-trophy': fxTrophy,
      '--fx-rod-arc': tensionFeedback.rodArc.toFixed(3),
      '--fx-handle-vib': tensionFeedback.handleVibration.toFixed(3),
      '--fx-drag-progress': tensionFeedback.dragProgress.toFixed(3),
      '--fx-night-glow': tensionFeedback.nightBobberGlow.toFixed(3),
      '--fx-bobber-offset': bobberCadence ? bobberCadence.verticalOffset.toFixed(3) : '0.000',
      '--fx-bobber-ripple': bobberCadence ? bobberCadence.rippleIntensity.toFixed(3) : '0.000',
    },
    dataset: {
      fxZone: zone,
      fxBite,
      fxTrophy,
      fxPulse,
      fxReducedMotion: reducedMotion ? '1' : '0',
      fxDragAlert: tensionFeedback.dragAlertLevel,
      fxNightGlow: tensionFeedback.nightBobberGlow > 0.05 ? '1' : '0',
      fxBiteStage: bobberCadence ? bobberCadence.stage : 'idle',
      fxStrikeWindow: bobberCadence?.strikeWindowOpen ? '1' : '0',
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
