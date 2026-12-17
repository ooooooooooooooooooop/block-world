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
export function createStreetTricks({onChange, now = () => Date.now(), idPrefix = 'street-trick'} = {}) {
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
      elapsedSeconds,
      stepIndex,
      totalSteps: challenge?.steps.length ?? 0,
      currentStep: currentStep ? Object.freeze({...currentStep}) : null,
      validHits,
      perfectHits,
      misses,
      streak,
      maxStreak,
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
    lastInputAction = null;
    repeatedKeyRejects = 0;
    distinctHitActions = new Set();
  }

  function start(startPosition, options = {}) {
    if (phase !== 'idle') return false;
    if (!validPosition(startPosition)) return false;

    const interval = options.stepInterval ?? DEFAULT_STEP_INTERVAL;
    const windowHalf = options.windowHalf ?? DEFAULT_WINDOW_HALF;
    if (
      !Number.isFinite(interval)
      || interval <= 0.5
      || !Number.isFinite(windowHalf)
      || windowHalf <= 0.1
      || windowHalf > interval * MAX_WINDOW_HALF_RATIO
    ) {
      return false;
    }

    const sequence = options.sequence ?? buildDefaultSequence(seq, options.steps ?? DEFAULT_TRICK_STEPS);
    if (!isValidSequence(sequence)) return false;
    const minActualDuration = Number((sequence.length * interval - windowHalf).toFixed(4));
    if (minActualDuration < MIN_TRICK_DURATION_SECONDS || minActualDuration > MAX_TRICK_DURATION_SECONDS) {
      return false;
    }
    const maxPossibleExcellentRpm = (TRICK_REWARDS.excellent / minActualDuration) * 60;
    if (maxPossibleExcellentRpm < MIN_TRICK_EXCELLENT_RPM || maxPossibleExcellentRpm > MAX_TRICK_EXCELLENT_RPM) {
      return false;
    }

    seq += 1;
    const challengeId = `${idPrefix}:${seq}`;
    const settlementId = typeof options.settlementId === 'string' && options.settlementId.trim()
      ? options.settlementId.trim()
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
    lastInputAction = null;
    repeatedKeyRejects = 0;
    distinctHitActions = new Set();
    publish('start', {challengeId, settlementId});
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
    const completedActivity = Object.freeze({
      activityId: STREET_TRICK_REWARD_PROFILE.activityId,
      settlementId: challenge.settlementId,
      challengeId: challenge.id,
      outcome: evaluation.outcome,
      quality: evaluation.quality,
      qualityScore: evaluation.qualityScore,
      validHits,
      totalSteps: challenge.steps.length,
      distinctActions: distinctHitActions.size,
      maxStreak,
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
    while (stepIndex < challenge.steps.length && elapsedSeconds > challenge.steps[stepIndex].windowEnd) {
      misses += 1;
      streak = 0;
      stepIndex += 1;
      missedNow += 1;
    }

    if (stepIndex >= challenge.steps.length) {
      return finalizeIfDone();
    }

    publish(missedNow > 0 ? 'miss' : 'tick', missedNow > 0 ? {missedNow} : {});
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
      streak = 0;
      if (isRepeatedSameKey) repeatedKeyRejects += 1;
      publish('reject', {reason: isRepeatedSameKey ? 'repeated-key' : 'early-input', action});
      return {ok: false, reason: isRepeatedSameKey ? 'repeated-key' : 'early-input'};
    }

    if (elapsedSeconds > step.windowEnd) {
      misses += 1;
      streak = 0;
      stepIndex += 1;
      const done = finalizeIfDone();
      if (done) return done;
      publish('miss', {reason: 'late-input', action});
      return {ok: false, reason: 'late-input'};
    }

    if (action !== step.action) {
      streak = 0;
      if (isRepeatedSameKey) repeatedKeyRejects += 1;
      const reason = isRepeatedSameKey ? 'repeated-key' : 'wrong-action';
      publish('reject', {reason, action, expected: step.action});
      return {ok: false, reason, expected: step.action};
    }

    const timingDelta = Math.abs(elapsedSeconds - step.idealTime);
    const hitGrade = timingDelta <= 0.15 ? 'perfect' : 'good';
    validHits += 1;
    if (hitGrade === 'perfect') perfectHits += 1;
    streak += 1;
    maxStreak = Math.max(maxStreak, streak);
    distinctHitActions.add(action);
    stepIndex += 1;

    const done = finalizeIfDone();
    if (done) return done;

    publish('hit', {action, hitGrade, streak});
    return {ok: true, hitGrade, streak};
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
