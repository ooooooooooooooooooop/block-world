export const QUALITY_TIERS = Object.freeze(['ultra', 'high', 'medium', 'low']);

export const HARD_LOCK_MODES = Object.freeze(['photo', 'recording', 'art-bench', 'manual']);

/**
 * Route B v2 four-tier quality budget table.
 * Strictly aligned with VRAM caps (1700 / 1300 / 560 / 160 MiB),
 * Draw Call caps (1400 / 1100 / 650 / 380), shader program delta caps,
 * and CSM / GTAO / planar reflection / SSR / HLOD switches.
 */
export const QUALITY_TIER_BUDGETS = Object.freeze({
  ultra: Object.freeze({
    tier: 'ultra',
    vramBudgetMiB: 1700,
    maxDrawCalls: 1400,
    maxShaderProgramDelta: 12,
    maxDpr: 2.0,
    targetFrameMs: 11.0,
    csm: Object.freeze({ enabled: true, cascades: 3, mapSize: 2048, splits: Object.freeze([0.5, 28, 160, 900]) }),
    gtao: Object.freeze({ enabled: true, scale: 0.75, samples: 8 }),
    planarReflection: Object.freeze({ enabled: true, scale: 0.5 }),
    ssr: Object.freeze({ enabled: true, maxSteps: 32, scale: 0.5 }),
    hlod: Object.freeze({ enabled: true, distance: 1100, hysteresis: 48 }),
    hlodEnabled: true,
    hlodDistance: 1100,
    hlodHysteresis: 48,
    taaReplacesMsaa: true,
    g4GiScale: 1.0,
    g4VolumetricScale: 0.5,
  }),
  high: Object.freeze({
    tier: 'high',
    vramBudgetMiB: 1300,
    maxDrawCalls: 1100,
    maxShaderProgramDelta: 8,
    maxDpr: 1.5,
    targetFrameMs: 11.0,
    csm: Object.freeze({ enabled: true, cascades: 3, mapSize: 1536, splits: Object.freeze([0.5, 28, 160, 900]) }),
    gtao: Object.freeze({ enabled: true, scale: 0.5, samples: 6 }),
    planarReflection: Object.freeze({ enabled: true, scale: 0.35 }),
    ssr: Object.freeze({ enabled: false, maxSteps: 0, scale: 0 }),
    hlod: Object.freeze({ enabled: true, distance: 850, hysteresis: 40 }),
    hlodEnabled: true,
    hlodDistance: 850,
    hlodHysteresis: 40,
    taaReplacesMsaa: true,
    g4GiScale: 0.5,
    g4VolumetricScale: 0.25,
  }),
  medium: Object.freeze({
    tier: 'medium',
    vramBudgetMiB: 560,
    maxDrawCalls: 650,
    maxShaderProgramDelta: 4,
    maxDpr: 1.25,
    targetFrameMs: 14.0,
    csm: Object.freeze({ enabled: true, cascades: 2, mapSize: 1024, splits: Object.freeze([0.5, 60, 420]) }),
    gtao: Object.freeze({ enabled: false, scale: 0, samples: 0 }),
    planarReflection: Object.freeze({ enabled: false, scale: 0 }),
    ssr: Object.freeze({ enabled: false, maxSteps: 0, scale: 0 }),
    hlod: Object.freeze({ enabled: true, distance: 600, hysteresis: 32 }),
    hlodEnabled: true,
    hlodDistance: 600,
    hlodHysteresis: 32,
    taaReplacesMsaa: true,
    g4GiScale: 0.25,
    g4VolumetricScale: 0,
  }),
  low: Object.freeze({
    tier: 'low',
    vramBudgetMiB: 160,
    maxDrawCalls: 380,
    maxShaderProgramDelta: 0,
    maxDpr: 1.0,
    targetFrameMs: 16.6,
    csm: Object.freeze({ enabled: false, cascades: 0, mapSize: 0, splits: Object.freeze([]) }),
    gtao: Object.freeze({ enabled: false, scale: 0, samples: 0 }),
    planarReflection: Object.freeze({ enabled: false, scale: 0 }),
    ssr: Object.freeze({ enabled: false, maxSteps: 0, scale: 0 }),
    hlod: Object.freeze({ enabled: true, distance: 400, hysteresis: 24 }),
    hlodEnabled: true,
    hlodDistance: 400,
    hlodHysteresis: 24,
    taaReplacesMsaa: false,
    g4GiScale: 0,
    g4VolumetricScale: 0,
  }),
});

export const DEFAULT_GOVERNOR_POLICY = Object.freeze({
  initialTier: 'high',
  windowMs: 3_000,
  downgradeThresholdMs: 18.5,
  downgradeHoldMs: 4_000,
  upgradeThresholdMs: 11.0,
  upgradeHoldMs: 15_000,
  cooldownMs: 2_000,
  maxHistory: 32,
  statsIntervalMs: 250,
});

function assertValidTier(tier) {
  if (!Object.hasOwn(QUALITY_TIER_BUDGETS, tier)) {
    throw new RangeError(`Unknown quality tier: ${String(tier)}`);
  }
  return tier;
}

export function getQualityTierBudget(tier) {
  return QUALITY_TIER_BUDGETS[assertValidTier(tier)];
}

const SUN_ONLY_PASSES = new Set(['g4-cloud-shadows', 'g4-contact-shadows']);

/**
 * Checks whether a named post-processing pass is permitted under the quality
 * tier budget table (`QUALITY_TIER_BUDGETS`). Prevents lower tiers such as
 * `high` from executing `ultra`-only passes (e.g. SSR) that cause tier
 * performance inversions.
 */
export function isPassAllowedForTier(tier, passName) {
  if (!tier || !Object.hasOwn(QUALITY_TIER_BUDGETS, tier)) return true;
  const budget = QUALITY_TIER_BUDGETS[tier];
  switch (passName) {
    case 'ssr':
    case 'ssrComposite':
      return Boolean(budget.ssr?.enabled);
    case 'gtao':
      return Boolean(budget.gtao?.enabled);
    case 'planarReflection':
      return Boolean(budget.planarReflection?.enabled);
    case 'g4-simplified-gi':
      return Number(budget.g4GiScale) > 0;
    case 'g4-volumetric-atmosphere':
      return Number(budget.g4VolumetricScale) > 0;
    default:
      return true;
  }
}

/**
 * Identifies sun-driven shadow passes (`g4-cloud-shadows`, `g4-contact-shadows`)
 * that produce zero visual contribution during deep night hours, allowing the
 * render pipeline to skip dispatch and GPU timer query overhead.
 */
export function isSunOnlyPassAtNight(passName, options = {}) {
  if (!SUN_ONLY_PASSES.has(passName)) return false;
  const hour = Number.isFinite(options?.hour)
    ? options.hour
    : (Number.isFinite(options?.sample?.hour) ? options.sample.hour : NaN);
  if (Number.isFinite(hour)) {
    return hour >= 19.5 || hour < 5.0;
  }
  return options?.sample?.time === 'night';
}

export function checkTierBudgetCompliance(tier, metrics = {}) {
  const budget = getQualityTierBudget(tier);
  const violations = [];

  const vramMiB = Number(metrics.vramMiB);
  const drawCalls = Number(metrics.drawCalls);
  const shaderProgramDelta = Number(metrics.shaderProgramDelta);

  if (Number.isFinite(vramMiB) && vramMiB > budget.vramBudgetMiB) {
    violations.push({
      metric: 'vramMiB',
      actual: vramMiB,
      limit: budget.vramBudgetMiB,
      excess: vramMiB - budget.vramBudgetMiB,
    });
  }
  if (Number.isFinite(drawCalls) && drawCalls > budget.maxDrawCalls) {
    violations.push({
      metric: 'drawCalls',
      actual: drawCalls,
      limit: budget.maxDrawCalls,
      excess: drawCalls - budget.maxDrawCalls,
    });
  }
  if (Number.isFinite(shaderProgramDelta) && shaderProgramDelta > budget.maxShaderProgramDelta) {
    violations.push({
      metric: 'shaderProgramDelta',
      actual: shaderProgramDelta,
      limit: budget.maxShaderProgramDelta,
      excess: shaderProgramDelta - budget.maxShaderProgramDelta,
    });
  }

  return {
    ok: violations.length === 0,
    tier: budget.tier,
    violations,
    headroom: {
      vramMiB: Number.isFinite(vramMiB) ? budget.vramBudgetMiB - vramMiB : budget.vramBudgetMiB,
      drawCalls: Number.isFinite(drawCalls) ? budget.maxDrawCalls - drawCalls : budget.maxDrawCalls,
      shaderProgramDelta: Number.isFinite(shaderProgramDelta)
        ? budget.maxShaderProgramDelta - shaderProgramDelta
        : budget.maxShaderProgramDelta,
    },
  };
}

/**
 * Adaptive 4-tier quality governor (`ultra / high / medium / low`):
 * - 3-second sliding window p95 frame-time tracking
 * - Continuous 4s of p95 > 18.5 ms steps down one tier
 * - Continuous 15s of p95 < 11.0 ms steps up one tier
 * - Deadband [11.0, 18.5] ms + post-switch cooldown prevent oscillation
 * - Hard tier locks for photo / recording / art-bench / manual modes
 */
export function createQualityGovernor(options = {}) {
  const windowMs = Number.isFinite(options.windowMs) && options.windowMs > 0
    ? options.windowMs : DEFAULT_GOVERNOR_POLICY.windowMs;
  const downgradeThresholdMs = Number.isFinite(options.downgradeThresholdMs) && options.downgradeThresholdMs > 0
    ? options.downgradeThresholdMs : DEFAULT_GOVERNOR_POLICY.downgradeThresholdMs;
  const downgradeHoldMs = Number.isFinite(options.downgradeHoldMs) && options.downgradeHoldMs > 0
    ? options.downgradeHoldMs : DEFAULT_GOVERNOR_POLICY.downgradeHoldMs;
  const upgradeThresholdMs = Number.isFinite(options.upgradeThresholdMs) && options.upgradeThresholdMs > 0
    ? options.upgradeThresholdMs : DEFAULT_GOVERNOR_POLICY.upgradeThresholdMs;
  const upgradeHoldMs = Number.isFinite(options.upgradeHoldMs) && options.upgradeHoldMs > 0
    ? options.upgradeHoldMs : DEFAULT_GOVERNOR_POLICY.upgradeHoldMs;
  const cooldownMs = Number.isFinite(options.cooldownMs) && options.cooldownMs >= 0
    ? options.cooldownMs : DEFAULT_GOVERNOR_POLICY.cooldownMs;
  const maxHistory = Number.isInteger(options.maxHistory) && options.maxHistory >= 1
    ? options.maxHistory : DEFAULT_GOVERNOR_POLICY.maxHistory;
  const statsIntervalMs = Number.isFinite(options.statsIntervalMs) && options.statsIntervalMs >= 0
    ? options.statsIntervalMs : DEFAULT_GOVERNOR_POLICY.statsIntervalMs;

  if (upgradeThresholdMs >= downgradeThresholdMs) {
    throw new RangeError('upgradeThresholdMs must be strictly less than downgradeThresholdMs');
  }

  const onTierChange = typeof options.onTierChange === 'function' ? options.onTierChange : null;

  let tierIndex = QUALITY_TIERS.indexOf(assertValidTier(options.initialTier ?? DEFAULT_GOVERNOR_POLICY.initialTier));
  // Ordered map of active lock reason -> explicit target tier (or null if locking current tier)
  const activeLocks = new Map();
  let cachedLockReasons = Object.freeze([]);
  let cachedLockTargets = Object.freeze({});

  // Fixed-capacity power-of-two typed-array ring buffer (auto-grows on overflow)
  let ringCapacity = 1024;
  let ringMask = ringCapacity - 1;
  let ringTimes = new Float64Array(ringCapacity);
  let ringValues = new Float64Array(ringCapacity);
  let sortScratch = new Float64Array(ringCapacity);
  let ringHead = 0;
  let ringTail = 0;
  let ringCount = 0;
  // Exact O(1) threshold counters for nearest-rank p95 comparisons:
  // p95 > downgradeThresholdMs  <=>  aboveDowngradeCount >= ringCount - p95Index
  // p95 < upgradeThresholdMs    <=>  belowUpgradeCount >= p95Index + 1
  let aboveDowngradeCount = 0;
  let belowUpgradeCount = 0;
  const cachedStats = { p50Ms: 0, p95Ms: 0, maxMs: 0 };
  let statsDirty = false;
  let lastStatsMs = -Infinity;

  let currentTimeMs = 0;
  let hasClock = false;
  let downgradeStreakMs = 0;
  let upgradeStreakMs = 0;
  let cooldownRemainingMs = 0;
  let totalFrames = 0;
  let transitionCount = 0;
  let lastTransition = null;
  const history = [];
  let cachedHistory = Object.freeze([]);

  function currentTier() {
    return QUALITY_TIERS[tierIndex];
  }

  function isLocked() {
    return activeLocks.size > 0;
  }

  function syncLockCaches() {
    cachedLockReasons = Object.freeze(Array.from(activeLocks.keys()));
    cachedLockTargets = Object.freeze(Object.fromEntries(activeLocks));
  }

  function resolveActiveLockTarget() {
    let resolved = null;
    for (const [reason, tier] of activeLocks.entries()) {
      if (tier != null) {
        resolved = { reason, tier };
      }
    }
    return resolved;
  }

  function syncTierToActiveLocks(transitionReason) {
    const target = resolveActiveLockTarget();
    if (target) {
      applyTier(target.tier, transitionReason ?? `lock:${target.reason}`);
    }
  }

  function clearStreaks() {
    downgradeStreakMs = 0;
    upgradeStreakMs = 0;
  }

  function clearWindow() {
    ringHead = 0;
    ringTail = 0;
    ringCount = 0;
    aboveDowngradeCount = 0;
    belowUpgradeCount = 0;
    cachedStats.p50Ms = 0;
    cachedStats.p95Ms = 0;
    cachedStats.maxMs = 0;
    statsDirty = false;
    lastStatsMs = -Infinity;
    clearStreaks();
  }

  function growRing() {
    const nextCapacity = ringCapacity * 2;
    const nextTimes = new Float64Array(nextCapacity);
    const nextValues = new Float64Array(nextCapacity);
    if (ringCount > 0) {
      if (ringHead + ringCount <= ringCapacity) {
        nextTimes.set(ringTimes.subarray(ringHead, ringHead + ringCount), 0);
        nextValues.set(ringValues.subarray(ringHead, ringHead + ringCount), 0);
      } else {
        const firstPart = ringCapacity - ringHead;
        nextTimes.set(ringTimes.subarray(ringHead, ringCapacity), 0);
        nextTimes.set(ringTimes.subarray(0, ringCount - firstPart), firstPart);
        nextValues.set(ringValues.subarray(ringHead, ringCapacity), 0);
        nextValues.set(ringValues.subarray(0, ringCount - firstPart), firstPart);
      }
    }
    ringTimes = nextTimes;
    ringValues = nextValues;
    sortScratch = new Float64Array(nextCapacity);
    ringCapacity = nextCapacity;
    ringMask = nextCapacity - 1;
    ringHead = 0;
    ringTail = ringCount;
  }

  function recordTransition(from, to, reason, p95Ms) {
    const event = Object.freeze({
      from,
      to,
      reason,
      atMs: currentTimeMs,
      p95Ms,
    });
    transitionCount++;
    lastTransition = event;
    history.push(event);
    if (history.length > maxHistory) history.shift();
    cachedHistory = Object.freeze(history.slice());
    onTierChange?.(event, QUALITY_TIER_BUDGETS[to]);
    return event;
  }

  function applyTier(nextTier, reason, p95Ms = null) {
    const validated = assertValidTier(nextTier);
    const nextIndex = QUALITY_TIERS.indexOf(validated);
    if (nextIndex === tierIndex) return false;
    const prevTier = currentTier();
    tierIndex = nextIndex;
    clearWindow();
    cooldownRemainingMs = reason === 'auto-downgrade' || reason === 'auto-upgrade' ? cooldownMs : 0;
    recordTransition(prevTier, validated, reason, p95Ms);
    return true;
  }

  function pushSample(tMs, frameMs) {
    if (ringCount === ringCapacity) growRing();
    ringTimes[ringTail] = tMs;
    ringValues[ringTail] = frameMs;
    ringTail = (ringTail + 1) & ringMask;
    ringCount++;
    if (frameMs > downgradeThresholdMs) aboveDowngradeCount++;
    else if (frameMs < upgradeThresholdMs) belowUpgradeCount++;
    statsDirty = true;
  }

  function pruneWindow(nowMs) {
    const cutoff = nowMs - windowMs;
    while (ringCount > 0 && ringTimes[ringHead] < cutoff) {
      const oldMs = ringValues[ringHead];
      if (oldMs > downgradeThresholdMs) aboveDowngradeCount--;
      else if (oldMs < upgradeThresholdMs) belowUpgradeCount--;
      ringHead = (ringHead + 1) & ringMask;
      ringCount--;
      statsDirty = true;
    }
  }

  function computeWindowStats() {
    if (ringCount === 0) {
      cachedStats.p50Ms = 0;
      cachedStats.p95Ms = 0;
      cachedStats.maxMs = 0;
      statsDirty = false;
      lastStatsMs = currentTimeMs;
      return cachedStats;
    }
    if (ringHead + ringCount <= ringCapacity) {
      sortScratch.set(ringValues.subarray(ringHead, ringHead + ringCount), 0);
    } else {
      const firstPart = ringCapacity - ringHead;
      sortScratch.set(ringValues.subarray(ringHead, ringCapacity), 0);
      sortScratch.set(ringValues.subarray(0, ringCount - firstPart), firstPart);
    }
    const view = sortScratch.subarray(0, ringCount);
    view.sort();
    cachedStats.p50Ms = view[Math.max(0, Math.ceil(ringCount * 50 / 100) - 1)];
    cachedStats.p95Ms = view[Math.max(0, Math.ceil(ringCount * 95 / 100) - 1)];
    cachedStats.maxMs = view[ringCount - 1];
    statsDirty = false;
    lastStatsMs = currentTimeMs;
    return cachedStats;
  }

  function ensureWindowStats() {
    return statsDirty ? computeWindowStats() : cachedStats;
  }

  function buildFastSnapshot() {
    const tier = currentTier();
    return {
      tier,
      effectiveTier: tier,
      tierIndex,
      budget: QUALITY_TIER_BUDGETS[tier],
      locked: isLocked(),
      lockReasons: cachedLockReasons,
      lockTargets: cachedLockTargets,
      windowMs,
      windowSampleCount: ringCount,
      p50Ms: cachedStats.p50Ms,
      p95Ms: cachedStats.p95Ms,
      maxMs: cachedStats.maxMs,
      downgradeThresholdMs,
      upgradeThresholdMs,
      downgradeHoldMs,
      upgradeHoldMs,
      downgradeStreakMs,
      upgradeStreakMs,
      cooldownRemainingMs,
      totalFrames,
      transitionCount,
      lastTransition,
      history: cachedHistory,
    };
  }

  /**
   * Feeds one rendered frame time (ms) into the 3s sliding window.
   * Inactive/paused frames clear the window and streaks without changing tier.
   */
  function recordFrame(frameTimeMs, { nowMs, dtMs, active = true } = {}) {
    if (!active || !Number.isFinite(frameTimeMs) || frameTimeMs <= 0) {
      clearWindow();
      return buildFastSnapshot();
    }

    let stepMs;
    if (Number.isFinite(nowMs)) {
      stepMs = hasClock ? Math.max(0, nowMs - currentTimeMs) : (Number.isFinite(dtMs) && dtMs > 0 ? dtMs : frameTimeMs);
      currentTimeMs = nowMs;
    } else {
      stepMs = Number.isFinite(dtMs) && dtMs > 0 ? dtMs : frameTimeMs;
      currentTimeMs += stepMs;
    }
    hasClock = true;
    totalFrames++;

    pushSample(currentTimeMs, frameTimeMs);
    pruneWindow(currentTimeMs);

    if (statsDirty && (currentTimeMs - lastStatsMs >= statsIntervalMs)) {
      computeWindowStats();
    }

    // Hard lock prevents any automatic downgrade or upgrade
    if (isLocked()) {
      clearStreaks();
      return buildFastSnapshot();
    }

    // Cooldown debounce after a recent automatic tier switch
    if (cooldownRemainingMs > 0) {
      cooldownRemainingMs = Math.max(0, cooldownRemainingMs - stepMs);
      clearStreaks();
      return buildFastSnapshot();
    }

    const p95Index = Math.max(0, Math.ceil(ringCount * 95 / 100) - 1);
    const p95AboveDowngrade = ringCount > 0 && aboveDowngradeCount >= (ringCount - p95Index);
    const p95BelowUpgrade = ringCount > 0 && belowUpgradeCount >= (p95Index + 1);

    if (p95AboveDowngrade) {
      downgradeStreakMs += stepMs;
      upgradeStreakMs = 0;
      if (downgradeStreakMs >= downgradeHoldMs && tierIndex < QUALITY_TIERS.length - 1) {
        const { p95Ms } = ensureWindowStats();
        applyTier(QUALITY_TIERS[tierIndex + 1], 'auto-downgrade', p95Ms);
      }
    } else if (p95BelowUpgrade) {
      upgradeStreakMs += stepMs;
      downgradeStreakMs = 0;
      if (upgradeStreakMs >= upgradeHoldMs && tierIndex > 0) {
        const { p95Ms } = ensureWindowStats();
        applyTier(QUALITY_TIERS[tierIndex - 1], 'auto-upgrade', p95Ms);
      }
    } else {
      // Inside hysteresis deadband [upgradeThresholdMs, downgradeThresholdMs]
      clearStreaks();
    }

    return buildFastSnapshot();
  }

  function lockTier(reason, tier = null) {
    const key = String(reason ?? '').trim();
    if (!key) throw new TypeError('Lock reason must be a non-empty string');
    const targetTier = tier != null ? assertValidTier(tier) : null;
    activeLocks.delete(key);
    activeLocks.set(key, targetTier);
    syncLockCaches();
    syncTierToActiveLocks(targetTier != null ? `lock:${key}` : undefined);
    clearStreaks();
    return getTelemetry();
  }

  function unlockTier(reason) {
    const key = String(reason ?? '').trim();
    if (!key || !activeLocks.has(key)) return getTelemetry();
    activeLocks.delete(key);
    syncLockCaches();
    syncTierToActiveLocks(`unlock:${key}`);
    clearStreaks();
    return getTelemetry();
  }

  function setModeLock(mode, active, tier = null) {
    const key = String(mode ?? '').trim();
    if (!HARD_LOCK_MODES.includes(key)) {
      throw new RangeError(`Unsupported lock mode: ${String(mode)}`);
    }
    return active ? lockTier(key, tier) : unlockTier(key);
  }

  function setPhotoModeLock(active, tier = null) {
    return setModeLock('photo', Boolean(active), tier);
  }

  function setRecordingLock(active, tier = null) {
    return setModeLock('recording', Boolean(active), tier);
  }

  function setArtBenchLock(active, tier = null) {
    return setModeLock('art-bench', Boolean(active), tier);
  }

  function setManualTier(tier) {
    return lockTier('manual', assertValidTier(tier));
  }

  function resumeAuto({ clearModeLocks = false } = {}) {
    if (clearModeLocks) {
      activeLocks.clear();
      syncLockCaches();
    } else if (activeLocks.delete('manual')) {
      syncLockCaches();
      syncTierToActiveLocks('unlock:manual');
    }
    clearStreaks();
    return getTelemetry();
  }

  function getTier() {
    return currentTier();
  }

  function getTierConfig(tier = currentTier()) {
    return getQualityTierBudget(tier);
  }

  function checkBudget(metrics = {}) {
    return checkTierBudgetCompliance(currentTier(), metrics);
  }

  function getState() {
    const stats = ensureWindowStats();
    const tier = currentTier();
    return {
      tier,
      effectiveTier: tier,
      tierIndex,
      budget: QUALITY_TIER_BUDGETS[tier],
      locked: isLocked(),
      lockReasons: cachedLockReasons,
      lockTargets: cachedLockTargets,
      windowMs,
      windowSampleCount: ringCount,
      p50Ms: stats.p50Ms,
      p95Ms: stats.p95Ms,
      maxMs: stats.maxMs,
      downgradeStreakMs,
      upgradeStreakMs,
      cooldownRemainingMs,
      totalFrames,
      transitionCount,
      lastTransition,
    };
  }

  function evaluate() {
    ensureWindowStats();
    return getState();
  }

  function getTelemetry() {
    const stats = ensureWindowStats();
    const tier = currentTier();
    return {
      tier,
      effectiveTier: tier,
      tierIndex,
      budget: QUALITY_TIER_BUDGETS[tier],
      locked: isLocked(),
      lockReasons: Array.from(activeLocks.keys()),
      lockTargets: Object.fromEntries(activeLocks),
      windowMs,
      windowSampleCount: ringCount,
      p50Ms: stats.p50Ms,
      p95Ms: stats.p95Ms,
      maxMs: stats.maxMs,
      downgradeThresholdMs,
      upgradeThresholdMs,
      downgradeHoldMs,
      upgradeHoldMs,
      downgradeStreakMs,
      upgradeStreakMs,
      cooldownRemainingMs,
      totalFrames,
      transitionCount,
      lastTransition,
      history: history.slice(),
    };
  }

  function reset({ tier } = {}) {
    if (tier != null) {
      tierIndex = QUALITY_TIERS.indexOf(assertValidTier(tier));
    }
    activeLocks.clear();
    syncLockCaches();
    clearWindow();
    currentTimeMs = 0;
    hasClock = false;
    cooldownRemainingMs = 0;
    totalFrames = 0;
    transitionCount = 0;
    lastTransition = null;
    history.length = 0;
    cachedHistory = Object.freeze([]);
    return getTelemetry();
  }

  return {
    recordFrame,
    lockTier,
    unlockTier,
    setModeLock,
    setPhotoModeLock,
    setRecordingLock,
    setArtBenchLock,
    setManualTier,
    resumeAuto,
    getTier,
    getState,
    evaluate,
    getTierConfig,
    checkBudget,
    getTelemetry,
    reset,
  };
}
