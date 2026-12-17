import {ACTIVITIES} from './economy-catalog.mjs';

export const TRICK_ACTIONS = Object.freeze(['step-left', 'step-right', 'hop', 'spin', 'clap']);
export const STREET_TRICK_MAX_RADIUS = 12;
export const DEFAULT_TRICK_STEPS = 10;
export const DEFAULT_STEP_INTERVAL = 1.5;
export const DEFAULT_WINDOW_HALF = 0.45;
export const MIN_DISTINCT_ACTIONS = 2;
export const MIN_TRICK_DURATION_SECONDS = 12;
export const MAX_TRICK_DURATION_SECONDS = 20.5;
export const MAX_WINDOW_HALF_RATIO = 0.45;
export const MIN_TRICK_EXCELLENT_RPM = 100;
export const MAX_TRICK_EXCELLENT_RPM = 215;

const TRICK_REWARDS = ACTIVITIES['street-skill-challenge'].rewards;
const DEFAULT_TRICK_NOMINAL_SECONDS = Number((DEFAULT_TRICK_STEPS * DEFAULT_STEP_INTERVAL).toFixed(2));
const DEFAULT_TRICK_MIN_COMPLETION_SECONDS = Number((DEFAULT_TRICK_NOMINAL_SECONDS - DEFAULT_WINDOW_HALF).toFixed(2));

export const STREET_TRICK_REWARD_PROFILE = Object.freeze({
  activityId: 'street-skill-challenge',
  nominalDurationSeconds: DEFAULT_TRICK_NOMINAL_SECONDS,
  minCompletionSeconds: DEFAULT_TRICK_MIN_COMPLETION_SECONDS,
  minReward: TRICK_REWARDS.standard,
  standardReward: TRICK_REWARDS.good,
  maxReward: TRICK_REWARDS.excellent,
  rewardPerMinuteRange: Object.freeze([
    Math.round((TRICK_REWARDS.standard / DEFAULT_TRICK_NOMINAL_SECONDS) * 60),
    Math.round((TRICK_REWARDS.excellent / DEFAULT_TRICK_MIN_COMPLETION_SECONDS) * 60),
  ]),
});

export const STREET_TRICK_PRESETS = Object.freeze({
  'changsha-square-dance': Object.freeze({
    id: 'changsha-square-dance',
    name: '星城广场舞节拍',
    subtitle: '湘江晚风四拍子 · 左右踩点拍手',
    bpm: 120,
    stepInterval: 1.4,
    windowHalf: 0.45,
    graceMisses: 1,
    easterEgg: false,
    flavorTag: '广场舞',
    sequence: Object.freeze([
      'step-left', 'step-right', 'clap', 'step-left', 'step-right',
      'hop', 'clap', 'spin', 'step-left', 'clap',
    ]),
  }),
  'huagu-step': Object.freeze({
    id: 'huagu-step',
    name: '花鼓戏身段彩蛋',
    subtitle: '刘海砍樵小锣鼓 · 亮相转身踏步',
    bpm: 108,
    stepInterval: 1.5,
    windowHalf: 0.42,
    graceMisses: 1,
    easterEgg: true,
    easterEggCaption: '一记漂亮的花鼓戏亮相！围观街坊连声喝彩',
    flavorTag: '花鼓戏彩蛋',
    sequence: Object.freeze([
      'step-left', 'spin', 'step-right', 'hop', 'clap',
      'spin', 'step-left', 'clap', 'hop', 'spin',
    ]),
  }),
});

export function getStreetTrickPreset(presetId) {
  if (typeof presetId !== 'string' || !Object.hasOwn(STREET_TRICK_PRESETS, presetId)) {
    return null;
  }
  return STREET_TRICK_PRESETS[presetId];
}

export function listStreetTrickPresets() {
  return Object.freeze(Object.values(STREET_TRICK_PRESETS));
}

export function computeComboMultiplier(streak) {
  if (!Number.isFinite(streak) || streak < 3) return 1;
  if (streak < 6) return 1.15;
  if (streak < 9) return 1.3;
  return 1.5;
}

const VALID_ACTIONS = new Set(TRICK_ACTIONS);

function validPosition(position) {
  return Number.isFinite(position?.x) && Number.isFinite(position?.z);
}

function buildDefaultSequence(seed, length = DEFAULT_TRICK_STEPS) {
  const sequence = [];
  let previous = null;
  for (let i = 0; i < length; i += 1) {
    let idx = (seed + i * 2 + (i % 2)) % TRICK_ACTIONS.length;
    if (TRICK_ACTIONS[idx] === previous) {
      idx = (idx + 1) % TRICK_ACTIONS.length;
    }
    previous = TRICK_ACTIONS[idx];
    sequence.push(previous);
  }
  return sequence;
}

function isValidSequence(sequence) {
  if (!Array.isArray(sequence) || sequence.length < 4) return false;
  if (!sequence.every(action => VALID_ACTIONS.has(action))) return false;
  if (new Set(sequence).size < MIN_DISTINCT_ACTIONS) return false;
  for (let i = 1; i < sequence.length; i += 1) {
    if (sequence[i] === sequence[i - 1]) return false;
  }
  return true;
}

function evaluateTrickQuality(validHits, perfectHits, totalSteps) {
  const hitRatio = validHits / totalSteps;
  const perfectRatio = perfectHits / totalSteps;
  if (hitRatio >= 0.95 && perfectRatio >= 0.65) {
    return {
      quality: 'perfect',
      outcome: 'excellent',
      qualityScore: 1,
      suggestedReward: STREET_TRICK_REWARD_PROFILE.maxReward,
    };
  }
  if (hitRatio >= 0.8) {
    return {
      quality: 'good',
      outcome: 'good',
      qualityScore: 0.88,
      suggestedReward: STREET_TRICK_REWARD_PROFILE.standardReward,
    };
  }
  return {
    quality: 'ok',
    outcome: 'standard',
    qualityScore: 0.74,
    suggestedReward: STREET_TRICK_REWARD_PROFILE.minReward,
  };
}

/**
 * Street rhythm / movement trick challenge income loop.
 * Requires distinct sequential inputs within timing windows and active completion.
 * Idle waiting, repeated single-key mashing, leaving range, or rapid start/cancel yield zero coins.
 */
export function createStreetTricks(config = {}) {
  const safeConfig = config && typeof config === 'object' ? config : {};
  const onChange = typeof safeConfig.onChange === 'function' ? safeConfig.onChange : undefined;
  const now = typeof safeConfig.now === 'function' ? safeConfig.now : () => Date.now();
  const idPrefix = typeof safeConfig.idPrefix === 'string' && safeConfig.idPrefix.trim()
    ? safeConfig.idPrefix.trim()
    : 'street-trick';
  let seq = 0;
  let phase = 'idle';
  let challenge = null;
  let origin = null;
  let elapsedSeconds = 0;
  let stepIndex = 0;
  let validHits = 0;
  let perfectHits = 0;
  let misses = 0;
  let streak = 0;
  let maxStreak = 0;
  let comboScore = 0;
  let graceRemaining = 0;
  let graceUsed = 0;
  let lastFeedback = null;
  let lastInputAction = null;
  let repeatedKeyRejects = 0;
  let distinctHitActions = new Set();
  let lastCompleted = null;
  const settledIds = new Set();
  let state = makeSnapshot();

  function makeSnapshot() {
    const currentStep = challenge && stepIndex < challenge.steps.length ? challenge.steps[stepIndex] : null;
    return Object.freeze({
      phase,
      challengeId: challenge?.id ?? null,
      settlementId: challenge?.settlementId ?? null,
      presetId: challenge?.presetId ?? null,
      presetName: challenge?.presetName ?? null,
      elapsedSeconds,
      stepIndex,
      totalSteps: challenge?.steps.length ?? 0,
      currentStep: currentStep ? Object.freeze({...currentStep}) : null,
      validHits,
      perfectHits,
      misses,
      streak,
      maxStreak,
      comboMultiplier: computeComboMultiplier(streak),
      comboScore,
      graceRemaining,
      graceUsed,
      lastFeedback,
      distinctHitCount: distinctHitActions.size,
      repeatedKeyRejects,
      lastCompleted,
    });
  }

  function publish(type, details = {}) {
    state = makeSnapshot();
    onChange?.(state, Object.freeze({type, ...details}));
  }

  function resetActive() {
    phase = 'idle';
    challenge = null;
    origin = null;
    elapsedSeconds = 0;
    stepIndex = 0;
    validHits = 0;
    perfectHits = 0;
    misses = 0;
    streak = 0;
    maxStreak = 0;
    comboScore = 0;
    graceRemaining = 0;
    graceUsed = 0;
    lastFeedback = null;
    lastInputAction = null;
    repeatedKeyRejects = 0;
    distinctHitActions = new Set();
  }

  function applyMistakeFeedback(reason, extra = {}) {
    if (graceRemaining > 0 && streak > 0) {
      graceRemaining -= 1;
      graceUsed += 1;
      streak = Math.max(1, Math.floor(streak / 2));
      lastFeedback = Object.freeze({
        kind: 'grace-saved',
        reason,
        usedGrace: true,
        graceRemaining,
        preservedStreak: streak,
        message: '节奏微偏，已触发容错缓冲，稳住接上下一拍！',
        ...extra,
      });
      return lastFeedback;
    }
    streak = 0;
    const messages = {
      'early-input': '稍微抢拍了，等节拍靠近中心再按',
      'late-input': '晚了一拍，直接跟上下一个动作',
      'wrong-action': '动作按错啦，看清下一步提示',
      'repeated-key': '连续重复按键无效，切换不同动作继续',
      'timeout-miss': '错过这一拍，稳住节奏跟上下一拍',
    };
    lastFeedback = Object.freeze({
      kind: 'miss-recovery',
      reason,
      usedGrace: false,
      graceRemaining,
      preservedStreak: 0,
      message: messages[reason] ?? '调整节奏，继续下一拍',
      ...extra,
    });
    return lastFeedback;
  }

  function start(startPosition, options = {}) {
    if (phase !== 'idle') return false;
    if (!validPosition(startPosition)) return false;
    const safeOptions = options && typeof options === 'object' ? options : {};
    const preset = safeOptions.presetId !== undefined ? getStreetTrickPreset(safeOptions.presetId) : null;
    if (safeOptions.presetId !== undefined && !preset) return false;

    const interval = safeOptions.stepInterval ?? preset?.stepInterval ?? DEFAULT_STEP_INTERVAL;
    const windowHalf = safeOptions.windowHalf ?? preset?.windowHalf ?? DEFAULT_WINDOW_HALF;
    if (
      !Number.isFinite(interval)
      || interval <= 0.5
      || !Number.isFinite(windowHalf)
      || windowHalf <= 0.1
      || windowHalf > interval * MAX_WINDOW_HALF_RATIO
    ) {
      return false;
    }

    const rawSteps = safeOptions.steps ?? DEFAULT_TRICK_STEPS;
    if (!safeOptions.sequence && !preset && (!Number.isInteger(rawSteps) || rawSteps < 4)) {
      return false;
    }
    const sequence = safeOptions.sequence
      ?? (preset ? [...preset.sequence] : buildDefaultSequence(seq, rawSteps));
    if (!isValidSequence(sequence)) return false;
    const minActualDuration = Number((sequence.length * interval - windowHalf).toFixed(4));
    if (minActualDuration < MIN_TRICK_DURATION_SECONDS || minActualDuration > MAX_TRICK_DURATION_SECONDS) {
      return false;
    }
    const maxPossibleExcellentRpm = (TRICK_REWARDS.excellent / minActualDuration) * 60;
    if (maxPossibleExcellentRpm < MIN_TRICK_EXCELLENT_RPM || maxPossibleExcellentRpm > MAX_TRICK_EXCELLENT_RPM) {
      return false;
    }

    const rawGrace = safeOptions.graceMisses ?? preset?.graceMisses ?? 0;
    const configuredGrace = Number.isInteger(rawGrace) && rawGrace >= 0 ? Math.min(rawGrace, 3) : 0;

    seq += 1;
    const challengeId = `${idPrefix}:${seq}`;
    const settlementId = typeof safeOptions.settlementId === 'string' && safeOptions.settlementId.trim()
      ? safeOptions.settlementId.trim()
      : challengeId;
    if (settledIds.has(settlementId)) return false;

    const steps = sequence.map((action, index) => {
      const idealTime = Number(((index + 1) * interval).toFixed(4));
      return {
        index,
        action,
        idealTime,
        windowStart: Number((idealTime - windowHalf).toFixed(4)),
        windowEnd: Number((idealTime + windowHalf).toFixed(4)),
      };
    });

    origin = {x: startPosition.x, z: startPosition.z};
    challenge = {
      id: challengeId,
      settlementId,
      presetId: preset?.id ?? null,
      presetName: preset?.name ?? null,
      easterEgg: Boolean(preset?.easterEgg),
      easterEggCaption: preset?.easterEggCaption ?? null,
      stepInterval: interval,
      steps,
      minRequiredHits: Math.ceil(steps.length * 0.65),
    };
    phase = 'active';
    elapsedSeconds = 0;
    stepIndex = 0;
    validHits = 0;
    perfectHits = 0;
    misses = 0;
    streak = 0;
    maxStreak = 0;
    comboScore = 0;
    graceRemaining = configuredGrace;
    graceUsed = 0;
    lastFeedback = null;
    lastInputAction = null;
    repeatedKeyRejects = 0;
    distinctHitActions = new Set();
    publish('start', {challengeId, settlementId, presetId: challenge.presetId});
    return true;
  }

  function cancel(reason = 'manual') {
    if (phase !== 'active' || !challenge) return false;
    const challengeId = challenge.id;
    resetActive();
    publish('cancel', {reason, challengeId});
    return true;
  }

  function finalizeIfDone() {
    if (!challenge || stepIndex < challenge.steps.length) return null;

    if (settledIds.has(challenge.settlementId)) {
      const settlementId = challenge.settlementId;
      resetActive();
      publish('fail', {reason: 'already-settled', settlementId});
      return {ok: false, reason: 'already-settled', settlementId};
    }

    if (validHits === 0) {
      const challengeId = challenge.id;
      resetActive();
      publish('fail', {reason: 'idle-timeout', challengeId});
      return {ok: false, reason: 'idle-timeout'};
    }

    if (distinctHitActions.size < MIN_DISTINCT_ACTIONS) {
      const challengeId = challenge.id;
      resetActive();
      publish('fail', {reason: 'insufficient-action-variety', challengeId});
      return {ok: false, reason: 'insufficient-action-variety'};
    }

    if (validHits < challenge.minRequiredHits) {
      const challengeId = challenge.id;
      resetActive();
      publish('fail', {reason: 'insufficient-hits', challengeId});
      return {ok: false, reason: 'insufficient-hits'};
    }

    const evaluation = evaluateTrickQuality(validHits, perfectHits, challenge.steps.length);
    const nominalDurationSeconds = Number((challenge.steps.length * challenge.stepInterval).toFixed(3));
    const rewardPerMinute = Math.round((evaluation.suggestedReward / elapsedSeconds) * 60);
    const maxComboMultiplier = computeComboMultiplier(maxStreak);
    const easterEggTriggered = Boolean(challenge.easterEgg && validHits / challenge.steps.length >= 0.8);
    const completedActivity = Object.freeze({
      activityId: STREET_TRICK_REWARD_PROFILE.activityId,
      settlementId: challenge.settlementId,
      challengeId: challenge.id,
      presetId: challenge.presetId,
      presetName: challenge.presetName,
      outcome: evaluation.outcome,
      quality: evaluation.quality,
      qualityScore: evaluation.qualityScore,
      validHits,
      totalSteps: challenge.steps.length,
      distinctActions: distinctHitActions.size,
      maxStreak,
      maxComboMultiplier,
      comboScore,
      graceUsed,
      easterEggTriggered,
      easterEggCaption: easterEggTriggered ? challenge.easterEggCaption : null,
      durationSeconds: Number(elapsedSeconds.toFixed(3)),
      nominalDurationSeconds,
      suggestedReward: evaluation.suggestedReward,
      rewardPerMinute,
      requiresPhoto: false,
      completedAt: now(),
    });

    settledIds.add(challenge.settlementId);
    lastCompleted = completedActivity;
    resetActive();
    publish('complete', {completedActivity});
    return {ok: true, completedActivity};
  }

  function update(dtSeconds, player) {
    if (phase !== 'active' || !challenge || !validPosition(player)) return null;
    if (Math.hypot(player.x - origin.x, player.z - origin.z) > STREET_TRICK_MAX_RADIUS) {
      cancel('distance');
      return {ok: false, reason: 'distance'};
    }
    if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) return null;

    elapsedSeconds = Number((elapsedSeconds + dtSeconds).toFixed(4));
    let missedNow = 0;
    let feedback = null;
    while (stepIndex < challenge.steps.length && elapsedSeconds > challenge.steps[stepIndex].windowEnd) {
      misses += 1;
      feedback = applyMistakeFeedback('timeout-miss');
      stepIndex += 1;
      missedNow += 1;
    }

    if (stepIndex >= challenge.steps.length) {
      return finalizeIfDone();
    }

    publish(missedNow > 0 ? 'miss' : 'tick', missedNow > 0 ? {missedNow, feedback} : {});
    return null;
  }

  function input(action, player) {
    if (phase !== 'active' || !challenge) {
      return {ok: false, reason: 'no-active-challenge'};
    }
    if (!VALID_ACTIONS.has(action)) {
      return {ok: false, reason: 'invalid-action'};
    }
    if (player !== undefined) {
      if (!validPosition(player) || Math.hypot(player.x - origin.x, player.z - origin.z) > STREET_TRICK_MAX_RADIUS) {
        cancel('distance');
        return {ok: false, reason: 'distance'};
      }
    }

    const step = challenge.steps[stepIndex];
    if (!step) {
      return {ok: false, reason: 'no-active-challenge'};
    }

    const isRepeatedSameKey = lastInputAction === action;
    lastInputAction = action;

    if (elapsedSeconds < step.windowStart) {
      const reason = isRepeatedSameKey ? 'repeated-key' : 'early-input';
      if (isRepeatedSameKey) repeatedKeyRejects += 1;
      const feedback = applyMistakeFeedback(reason, {action});
      publish('reject', {reason, action, feedback});
      return {ok: false, reason, feedback};
    }

    if (elapsedSeconds > step.windowEnd) {
      misses += 1;
      const feedback = applyMistakeFeedback('late-input', {action});
      stepIndex += 1;
      const done = finalizeIfDone();
      if (done) return done;
      publish('miss', {reason: 'late-input', action, feedback});
      return {ok: false, reason: 'late-input', feedback};
    }

    if (action !== step.action) {
      if (isRepeatedSameKey) repeatedKeyRejects += 1;
      const reason = isRepeatedSameKey ? 'repeated-key' : 'wrong-action';
      const feedback = applyMistakeFeedback(reason, {action, expected: step.action});
      publish('reject', {reason, action, expected: step.action, feedback});
      return {ok: false, reason, expected: step.action, feedback};
    }

    const timingDelta = Math.abs(elapsedSeconds - step.idealTime);
    const hitGrade = timingDelta <= 0.15 ? 'perfect' : 'good';
    validHits += 1;
    if (hitGrade === 'perfect') perfectHits += 1;
    streak += 1;
    maxStreak = Math.max(maxStreak, streak);
    const comboMultiplier = computeComboMultiplier(streak);
    const stepPoints = Math.round((hitGrade === 'perfect' ? 100 : 75) * comboMultiplier);
    comboScore += stepPoints;
    lastFeedback = Object.freeze({
      kind: 'hit',
      hitGrade,
      streak,
      comboMultiplier,
      stepPoints,
      message: hitGrade === 'perfect' ? '精准卡点！' : '稳稳接住！',
    });
    distinctHitActions.add(action);
    stepIndex += 1;

    const done = finalizeIfDone();
    if (done) return done;

    publish('hit', {action, hitGrade, streak, comboMultiplier, stepPoints});
    return {ok: true, hitGrade, streak, comboMultiplier, stepPoints};
  }

  return {
    start,
    update,
    input,
    cancel,
    hasSettled: settlementId => settledIds.has(settlementId),
    getState: () => state,
  };
}
