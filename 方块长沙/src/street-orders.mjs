import {ACTIVITIES} from './economy-catalog.mjs';
import {FOOD_PLAY_RADIUS, FOOD_RECIPES, NOODLE_STYLES} from './food-play.mjs';

export const STREET_ORDER_RADIUS = FOOD_PLAY_RADIUS;
export const STREET_ORDER_DELIVER_RADIUS = 4.5;
export const STREET_ORDER_CARRY_MAX_RADIUS = 18;
export const STREET_ORDER_COOK_DURATION_SECONDS = 12;
export const STREET_ORDER_COOK_TIMEOUT_SECONDS = 24;
export const STREET_ORDER_READY_TIMEOUT_SECONDS = 20;
export const STREET_ORDER_MAX_DURATION_SECONDS = 40;

const TARGET_HEAT = Object.freeze({min: 0.8, max: 1.12, ideal: 0.95, perfectTolerance: 0.1});
const ORDER_REWARDS = ACTIVITIES['street-stall-order'].rewards;

export const STREET_ORDER_REWARD_PROFILE = Object.freeze({
  activityId: 'street-stall-order',
  nominalDurationSeconds: Number((STREET_ORDER_COOK_DURATION_SECONDS * TARGET_HEAT.ideal).toFixed(2)),
  minCompletionSeconds: Number((STREET_ORDER_COOK_DURATION_SECONDS * TARGET_HEAT.min).toFixed(2)),
  minReward: ORDER_REWARDS.standard,
  standardReward: ORDER_REWARDS.good,
  maxReward: ORDER_REWARDS.excellent,
  rewardPerMinuteRange: Object.freeze([
    Math.round((ORDER_REWARDS.standard / (STREET_ORDER_COOK_DURATION_SECONDS * TARGET_HEAT.max)) * 60),
    Math.round((ORDER_REWARDS.excellent / (STREET_ORDER_COOK_DURATION_SECONDS * (TARGET_HEAT.ideal - TARGET_HEAT.perfectTolerance))) * 60),
  ]),
});

const VALID_NOODLE_STYLES = new Set(NOODLE_STYLES.map(option => option.id));

function validPosition(position) {
  return Number.isFinite(position?.x) && Number.isFinite(position?.z);
}

function withinRadius(a, b, radius) {
  return Math.hypot(a.x - b.x, a.z - b.z) <= radius;
}

function sameSelectionSet(a, b) {
  if (a.length !== b.length) return false;
  const setA = new Set(a);
  if (setA.size !== b.length) return false;
  return b.every(item => setA.has(item));
}

function defaultRequirements(interactionKind, sequenceNumber) {
  const recipe = FOOD_RECIPES[interactionKind];
  const ids = recipe.choices.map(choice => choice.id);
  if (interactionKind === 'food-noodles') {
    const style = NOODLE_STYLES[sequenceNumber % NOODLE_STYLES.length].id;
    const topping = ids[sequenceNumber % ids.length];
    return {
      requiredNoodleStyle: style,
      requiredSelections: [topping],
    };
  }
  const first = ids[sequenceNumber % ids.length];
  const second = ids[(sequenceNumber + 1) % ids.length];
  return {
    requiredNoodleStyle: null,
    requiredSelections: first === second ? [first] : [first, second],
  };
}

const HEAT_EPSILON = 1e-6;

export const STREET_ORDER_HEAT_CUES = Object.freeze({
  warming: Object.freeze({
    stage: 'warming',
    label: '刚下锅',
    cue: '刚起锅温，再等等火候',
    tone: 'cool',
  }),
  undercooked: Object.freeze({
    stage: 'undercooked',
    label: '火候偏生',
    cue: '还差一口火候，暂不能出锅',
    tone: 'cool',
  }),
  almost: Object.freeze({
    stage: 'almost',
    label: '渐入佳境',
    cue: '已可出锅，再等片刻火候正旺',
    tone: 'warm',
  }),
  prime: Object.freeze({
    stage: 'prime',
    label: '火候正旺',
    cue: '色香正好，现在出锅最地道',
    tone: 'prime',
  }),
  'well-done': Object.freeze({
    stage: 'well-done',
    label: '火候偏老',
    cue: '略微过火，抓紧出锅保口感',
    tone: 'warn',
  }),
  scorched: Object.freeze({
    stage: 'scorched',
    label: '微焦',
    cue: '已经微焦，赶紧起锅止损',
    tone: 'hot',
  }),
});

const SENSORY_HINTS_BY_KIND = Object.freeze({
  'food-stinky-tofu': Object.freeze({
    warming: '油面刚起细泡，静待升温',
    undercooked: '外皮微黄，还没炸透',
    almost: '外酥泛金，油锅滋滋作响',
    prime: '外焦里嫩，正好起锅浇汁',
    'well-done': '焦边渐深，快捞出滤油',
    scorched: '油温过头，边角微焦',
  }),
  'food-noodles': Object.freeze({
    warming: '汤锅初沸，米粉刚散开',
    undercooked: '粉心微硬，再滚两滚',
    almost: '粉条软滑，米香四溢',
    prime: '爽滑弹牙，正是捞粉好时机',
    'well-done': '粉条渐软，抓紧捞碗盖码',
    scorched: '煮得偏绵，快起锅别坨了',
  }),
});

export function describeOrderHeat(heat, targetHeat = TARGET_HEAT, {
  phase = 'cooking',
  interactionKind = null,
  cookSeconds = 0,
  readySeconds = 0,
} = {}) {
  if (phase === 'idle' || !Number.isFinite(heat)) return null;
  const min = targetHeat?.min ?? TARGET_HEAT.min;
  const max = targetHeat?.max ?? TARGET_HEAT.max;
  const ideal = targetHeat?.ideal ?? TARGET_HEAT.ideal;
  const perfectTolerance = targetHeat?.perfectTolerance ?? TARGET_HEAT.perfectTolerance;
  let stage;
  if (heat > max + HEAT_EPSILON) {
    stage = 'scorched';
  } else if (Math.abs(heat - ideal) <= perfectTolerance + HEAT_EPSILON) {
    stage = 'prime';
  } else if (heat > ideal + perfectTolerance + HEAT_EPSILON) {
    stage = 'well-done';
  } else if (heat + HEAT_EPSILON >= min) {
    stage = 'almost';
  } else if (heat >= 0.35) {
    stage = 'undercooked';
  } else {
    stage = 'warming';
  }
  const base = STREET_ORDER_HEAT_CUES[stage];
  const sensoryHint = SENSORY_HINTS_BY_KIND[interactionKind]?.[stage] ?? base.cue;
  const progress = Number(Math.max(0, Math.min(1, heat / Math.max(HEAT_EPSILON, ideal))).toFixed(4));
  const remainingCookSeconds = phase === 'cooking'
    ? Number(Math.max(0, STREET_ORDER_COOK_TIMEOUT_SECONDS - cookSeconds).toFixed(2))
    : 0;
  const remainingReadySeconds = phase === 'ready'
    ? Number(Math.max(0, STREET_ORDER_READY_TIMEOUT_SECONDS - readySeconds).toFixed(2))
    : 0;
  return Object.freeze({
    ...base,
    sensoryHint,
    canPlate: phase === 'cooking' && heat + HEAT_EPSILON >= min,
    progress,
    remainingCookSeconds,
    remainingReadySeconds,
  });
}

function evaluateHeatQuality(heat, targetHeat) {
  if (heat > targetHeat.max + HEAT_EPSILON) {
    return {
      quality: 'ok',
      outcome: 'standard',
      qualityScore: 0.75,
      suggestedReward: STREET_ORDER_REWARD_PROFILE.minReward,
    };
  }
  if (Math.abs(heat - targetHeat.ideal) <= targetHeat.perfectTolerance + HEAT_EPSILON) {
    return {
      quality: 'perfect',
      outcome: 'excellent',
      qualityScore: 1,
      suggestedReward: STREET_ORDER_REWARD_PROFILE.maxReward,
    };
  }
  return {
    quality: 'good',
    outcome: 'good',
    qualityScore: 0.88,
    suggestedReward: STREET_ORDER_REWARD_PROFILE.standardReward,
  };
}

/**
 * Street stall short-order income loop:
 * accept -> choose toppings/seasonings & monitor heat -> plate -> deliver.
 * Free cooking via createFoodPlay().serve() remains unpaid self-serve.
 * Never binds to photography or group photos.
 */
export function createStreetOrders({onChange, foodPlay = null, now = () => Date.now(), idPrefix = 'street-order'} = {}) {
  let seq = 0;
  let phase = 'idle';
  let order = null;
  let stall = null;
  let deliverPoint = null;
  let cookSeconds = 0;
  let readySeconds = 0;
  let elapsedSeconds = 0;
  let acceptedAt = null;
  let platedAt = null;
  let heat = 0;
  let platedHeat = null;
  let noodleStyle = null;
  let selections = [];
  let lastCompleted = null;
  const settledIds = new Set();
  let state = makeSnapshot();

  function makeSnapshot() {
    const activeHeat = phase === 'ready' ? platedHeat : heat;
    const heatFeedback = order
      ? describeOrderHeat(activeHeat, order.targetHeat, {
        phase,
        interactionKind: stall?.interactionKind ?? order.interactionKind,
        cookSeconds,
        readySeconds,
      })
      : null;
    return Object.freeze({
      phase,
      order: order ? Object.freeze({
        ...order,
        requiredSelections: Object.freeze([...order.requiredSelections]),
        targetHeat: Object.freeze({...order.targetHeat}),
      }) : null,
      stallId: stall?.id ?? null,
      interactionKind: stall?.interactionKind ?? null,
      heat,
      platedHeat,
      heatStage: heatFeedback?.stage ?? null,
      heatLabel: heatFeedback?.label ?? null,
      heatFeedback,
      readySeconds,
      elapsedSeconds,
      noodleStyle,
      selections: Object.freeze([...selections]),
      lastCompleted,
    });
  }

  function publish(type, details = {}) {
    state = makeSnapshot();
    onChange?.(state, Object.freeze({type, ...details}));
  }

  function resetActive() {
    phase = 'idle';
    order = null;
    stall = null;
    deliverPoint = null;
    cookSeconds = 0;
    readySeconds = 0;
    elapsedSeconds = 0;
    acceptedAt = null;
    platedAt = null;
    heat = 0;
    platedHeat = null;
    noodleStyle = null;
    selections = [];
  }

  function getWallElapsedSeconds(sinceMs) {
    if (!Number.isFinite(sinceMs)) return 0;
    const delta = (now() - sinceMs) / 1000;
    return Number.isFinite(delta) && delta > 0 ? delta : 0;
  }

  function getExpirationReason() {
    if (phase === 'idle' || !order) return null;
    const wallElapsed = getWallElapsedSeconds(acceptedAt);
    const totalElapsed = Math.max(elapsedSeconds, wallElapsed);
    if (totalElapsed > STREET_ORDER_MAX_DURATION_SECONDS) {
      return 'order-timeout';
    }
    if (phase === 'cooking' && Math.max(cookSeconds, wallElapsed) > STREET_ORDER_COOK_TIMEOUT_SECONDS) {
      return 'cook-timeout';
    }
    if (phase === 'ready') {
      const wallReady = getWallElapsedSeconds(platedAt);
      if (Math.max(readySeconds, wallReady) > STREET_ORDER_READY_TIMEOUT_SECONDS) {
        return 'delivery-timeout';
      }
    }
    return null;
  }

  function expire(reason) {
    if (phase === 'idle' || !order) return false;
    const expiredOrderId = order.id;
    resetActive();
    publish('expire', {reason, orderId: expiredOrderId});
    return true;
  }

  function accept(spot, player, options = {}) {
    if (phase !== 'idle') return false;
    if (typeof spot?.id !== 'string' || !spot.id || !validPosition(spot) || !validPosition(player)) return false;
    if (!Object.hasOwn(FOOD_RECIPES, spot.interactionKind)) return false;
    if (!withinRadius(spot, player, STREET_ORDER_RADIUS)) return false;

    const recipe = FOOD_RECIPES[spot.interactionKind];
    const defaults = defaultRequirements(spot.interactionKind, seq);
    const validChoiceIds = new Set(recipe.choices.map(choice => choice.id));

    const requiredSelections = Array.isArray(options.requiredSelections)
      ? [...new Set(options.requiredSelections)]
      : defaults.requiredSelections;
    if (!requiredSelections.length || !requiredSelections.every(id => validChoiceIds.has(id))) return false;
    if (spot.interactionKind === 'food-noodles' && requiredSelections.length !== 1) return false;

    const requiredNoodleStyle = spot.interactionKind === 'food-noodles'
      ? (options.requiredNoodleStyle ?? defaults.requiredNoodleStyle)
      : null;
    if (spot.interactionKind === 'food-noodles' && !VALID_NOODLE_STYLES.has(requiredNoodleStyle)) return false;

    const initialStyle = spot.interactionKind === 'food-noodles'
      ? (options.noodleStyle ?? requiredNoodleStyle)
      : null;
    if (spot.interactionKind === 'food-noodles' && !VALID_NOODLE_STYLES.has(initialStyle)) return false;

    const customPoint = options.deliverPoint;
    if (customPoint !== undefined && !validPosition(customPoint)) return false;

    seq += 1;
    const orderId = `${idPrefix}:${spot.id}:${seq}`;
    const settlementId = typeof options.settlementId === 'string' && options.settlementId.trim()
      ? options.settlementId.trim()
      : orderId;
    if (settledIds.has(settlementId)) return false;

    stall = {id: spot.id, interactionKind: spot.interactionKind, x: spot.x, z: spot.z};
    deliverPoint = customPoint ? {x: customPoint.x, z: customPoint.z} : {x: spot.x, z: spot.z};
    order = {
      id: orderId,
      settlementId,
      stallId: spot.id,
      interactionKind: spot.interactionKind,
      cookDuration: STREET_ORDER_COOK_DURATION_SECONDS,
      targetHeat: {...TARGET_HEAT},
      requiredNoodleStyle,
      requiredSelections,
      requiresPhoto: false,
    };
    phase = 'cooking';
    cookSeconds = 0;
    readySeconds = 0;
    elapsedSeconds = 0;
    acceptedAt = now();
    platedAt = null;
    heat = 0;
    platedHeat = null;
    noodleStyle = initialStyle;
    selections = [];
    publish('accept', {orderId, settlementId});
    return true;
  }

  function setNoodleStyle(style) {
    if (phase !== 'cooking' || order?.interactionKind !== 'food-noodles') return false;
    const expireReason = getExpirationReason();
    if (expireReason) {
      expire(expireReason);
      return false;
    }
    if (!VALID_NOODLE_STYLES.has(style) || noodleStyle === style) return false;
    noodleStyle = style;
    publish('style', {noodleStyle});
    return true;
  }

  function select(id) {
    if (phase !== 'cooking' || !order) return false;
    const expireReason = getExpirationReason();
    if (expireReason) {
      expire(expireReason);
      return false;
    }
    const recipe = FOOD_RECIPES[order.interactionKind];
    if (!recipe.choices.some(choice => choice.id === id)) return false;
    if (order.interactionKind === 'food-noodles') {
      if (selections[0] === id) return false;
      selections = [id];
    } else {
      selections = selections.includes(id)
        ? selections.filter(choice => choice !== id)
        : [...selections, id];
    }
    publish('select', {selectionId: id});
    return true;
  }

  function cancel(reason = 'manual') {
    if (phase === 'idle') return false;
    const cancelledOrderId = order.id;
    resetActive();
    publish('cancel', {reason, orderId: cancelledOrderId});
    return true;
  }

  function update(dtSeconds, player) {
    if (phase === 'idle' || !order || !validPosition(player)) return false;
    if (phase === 'cooking' && !withinRadius(stall, player, STREET_ORDER_RADIUS)) {
      return cancel('distance');
    }
    if (phase === 'ready' && !withinRadius(deliverPoint, player, STREET_ORDER_CARRY_MAX_RADIUS)) {
      return cancel('distance');
    }
    if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) {
      const expireReason = getExpirationReason();
      if (expireReason) return expire(expireReason);
      return false;
    }
    elapsedSeconds += dtSeconds;
    if (phase === 'cooking') {
      cookSeconds += dtSeconds;
      heat = Number((cookSeconds / order.cookDuration).toFixed(6));
    } else if (phase === 'ready') {
      readySeconds += dtSeconds;
    }
    const expireReason = getExpirationReason();
    if (expireReason) {
      return expire(expireReason);
    }
    publish('progress');
    return true;
  }

  function plate() {
    if (phase !== 'cooking' || !order) return {ok: false, reason: 'not-cooking'};
    const expireReason = getExpirationReason();
    if (expireReason) {
      expire(expireReason);
      return {ok: false, reason: 'expired', expireReason};
    }
    if (heat + HEAT_EPSILON < order.targetHeat.min) {
      return {ok: false, reason: 'undercooked', heat, minHeat: order.targetHeat.min};
    }
    platedHeat = heat;
    readySeconds = 0;
    platedAt = now();
    phase = 'ready';
    const {quality, outcome} = evaluateHeatQuality(platedHeat, order.targetHeat);
    publish('plate', {heat: platedHeat, quality, outcome});
    return {ok: true, heat: platedHeat, quality, outcome};
  }

  function deliver(player, options = {}) {
    if (!order || phase === 'idle') {
      return {ok: false, reason: 'no-active-order'};
    }
    const expireReason = getExpirationReason();
    if (expireReason) {
      expire(expireReason);
      return {ok: false, reason: 'expired', expireReason};
    }
    if (phase !== 'ready') {
      return {ok: false, reason: 'not-ready'};
    }
    if (settledIds.has(order.settlementId)) {
      return {ok: false, reason: 'already-settled', settlementId: order.settlementId};
    }
    if (!validPosition(player) || !withinRadius(deliverPoint, player, STREET_ORDER_DELIVER_RADIUS)) {
      return {ok: false, reason: 'out-of-range'};
    }
    const linkedFood = options.foodPlay ?? foodPlay;
    if (linkedFood) {
      const foodState = linkedFood.getState();
      if (['eating', 'last-bite', 'finished'].includes(foodState.heldState)) {
        return {ok: false, reason: 'already-eaten'};
      }
    }
    if (order.interactionKind === 'food-noodles' && noodleStyle !== order.requiredNoodleStyle) {
      return {
        ok: false,
        reason: 'wrong-noodle-style',
        expected: order.requiredNoodleStyle,
        actual: noodleStyle,
      };
    }
    if (!sameSelectionSet(selections, order.requiredSelections)) {
      return {
        ok: false,
        reason: 'wrong-ingredients',
        expected: [...order.requiredSelections],
        actual: [...selections],
      };
    }

    const evaluation = evaluateHeatQuality(platedHeat, order.targetHeat);
    const actualDurationSeconds = Math.max(elapsedSeconds, getWallElapsedSeconds(acceptedAt));
    const nominalDurationSeconds = STREET_ORDER_REWARD_PROFILE.nominalDurationSeconds;
    const rewardPerMinute = Math.round((evaluation.suggestedReward / actualDurationSeconds) * 60);
    const completedActivity = Object.freeze({
      activityId: STREET_ORDER_REWARD_PROFILE.activityId,
      settlementId: order.settlementId,
      orderId: order.id,
      stallId: order.stallId,
      interactionKind: order.interactionKind,
      outcome: evaluation.outcome,
      quality: evaluation.quality,
      qualityScore: evaluation.qualityScore,
      durationSeconds: Number(actualDurationSeconds.toFixed(3)),
      nominalDurationSeconds,
      suggestedReward: evaluation.suggestedReward,
      rewardPerMinute,
      requiresPhoto: false,
      completedAt: now(),
    });

    settledIds.add(order.settlementId);
    lastCompleted = completedActivity;
    resetActive();
    publish('complete', {completedActivity});
    return {ok: true, completedActivity};
  }

  return {
    accept,
    setNoodleStyle,
    select,
    update,
    plate,
    deliver,
    cancel,
    hasSettled: settlementId => settledIds.has(settlementId),
    getState: () => state,
  };
}
