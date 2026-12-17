import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createEconomyState, ECONOMY_CODES, settle} from '../src/economy-core.mjs';
import {createFoodPlay} from '../src/food-play.mjs';
import {
  createStreetOrders,
  STREET_ORDER_COOK_DURATION_SECONDS,
  STREET_ORDER_COOK_TIMEOUT_SECONDS,
  STREET_ORDER_MAX_DURATION_SECONDS,
  STREET_ORDER_RADIUS,
  STREET_ORDER_READY_TIMEOUT_SECONDS,
  STREET_ORDER_REWARD_PROFILE,
} from '../src/street-orders.mjs';
import {
  createStreetTricks,
  DEFAULT_STEP_INTERVAL,
  DEFAULT_TRICK_STEPS,
  DEFAULT_WINDOW_HALF,
} from '../src/street-tricks.mjs';

const {spots} = JSON.parse(readFileSync(new URL('../data/street-life.json', import.meta.url), 'utf8'));
const tofu = spots.find(spot => spot.interactionKind === 'food-stinky-tofu');
const noodles = spots.find(spot => spot.interactionKind === 'food-noodles');
const at = (spot, offset = 0) => ({x: spot.x + offset, z: spot.z});
const idealCookSeconds = Number((STREET_ORDER_COOK_DURATION_SECONDS * 0.95).toFixed(2));
const fastestExcellentCookSeconds = Number((STREET_ORDER_COOK_DURATION_SECONDS * 0.85).toFixed(2));
const fastestGoodCookSeconds = Number((STREET_ORDER_COOK_DURATION_SECONDS * 0.8).toFixed(2));

function runSimulatedOrder(spot, cookSeconds) {
  const orders = createStreetOrders();
  const options = spot.interactionKind === 'food-noodles'
    ? {requiredNoodleStyle: 'round', noodleStyle: 'round', requiredSelections: ['chili-pork']}
    : {requiredSelections: ['garlic-water', 'chili']};
  assert.equal(orders.accept(spot, at(spot), options), true);
  for (const id of options.requiredSelections) {
    assert.equal(orders.select(id), true);
  }
  assert.equal(orders.update(cookSeconds, at(spot)), true);
  assert.equal(orders.plate().ok, true);
  const result = orders.deliver(at(spot));
  assert.equal(result.ok, true);
  return result.completedActivity;
}

function runSimulatedTrick({fastest = false, goodOnly = false} = {}) {
  const origin = {x: -2770, z: -28};
  const tricks = createStreetTricks();
  assert.equal(tricks.start(origin), true);
  let result = null;
  const totalSteps = DEFAULT_TRICK_STEPS;
  for (let i = 0; i < totalSteps; i += 1) {
    const step = tricks.getState().currentStep;
    const isLast = i === totalSteps - 1;
    const targetTime = fastest && isLast ? step.windowStart : step.idealTime;
    const dt = Number((targetTime - tricks.getState().elapsedSeconds).toFixed(4));
    tricks.update(dt, origin);
    if (goodOnly && i >= totalSteps - 2) {
      // Miss last 2 steps (8/10 = 80% -> good)
      const pastWindow = Number((step.windowEnd + 0.05 - tricks.getState().elapsedSeconds).toFixed(4));
      result = tricks.update(pastWindow, origin);
    } else {
      result = tricks.input(step.action, origin);
    }
  }
  assert.equal(result.ok, true);
  return result.completedActivity;
}

test('street order completes accept -> heat/ingredients -> plate -> deliver with economy-catalog aligned completedActivity', () => {
  const events = [];
  let clock = 1000;
  const orders = createStreetOrders({
    now: () => clock,
    onChange: (state, event) => events.push({state, event}),
  });

  assert.equal(orders.accept(tofu, at(tofu), {requiredSelections: ['garlic-water', 'chili']}), true);
  assert.equal(orders.getState().phase, 'cooking');
  assert.equal(orders.getState().order.requiresPhoto, false);

  orders.select('garlic-water');
  orders.select('chili');
  orders.update(idealCookSeconds, at(tofu));
  assert.equal(orders.plate().ok, true);
  assert.equal(orders.getState().phase, 'ready');

  clock = 2500;
  const result = orders.deliver(at(tofu));
  assert.equal(result.ok, true);
  const {completedActivity} = result;
  assert.equal(completedActivity.activityId, 'street-stall-order');
  assert.equal(completedActivity.outcome, 'excellent');
  assert.equal(completedActivity.quality, 'perfect');
  assert.ok(completedActivity.settlementId.startsWith('street-order:taiping-tofu:'));
  assert.equal(completedActivity.requiresPhoto, false);
  assert.equal(completedActivity.suggestedReward, STREET_ORDER_REWARD_PROFILE.maxReward);
  assert.equal(completedActivity.durationSeconds, idealCookSeconds);
  assert.equal(
    completedActivity.rewardPerMinute,
    Math.round((completedActivity.suggestedReward / completedActivity.durationSeconds) * 60),
  );
  assert.equal(completedActivity.completedAt, 2500);
  assert.equal(orders.getState().phase, 'idle');
  assert.equal(orders.hasSettled(completedActivity.settlementId), true);
  assert.equal(events.at(-1).event.type, 'complete');
  assert.throws(() => { completedActivity.suggestedReward = 9999; }, TypeError);

  // Directly settle into WP2 economy-core without any adapter
  const settled = settle(createEconomyState(), completedActivity);
  assert.equal(settled.ok, true);
  assert.equal(settled.code, ECONOMY_CODES.OK);
  assert.equal(settled.snapshot.balance, completedActivity.suggestedReward);
  const duplicate = settle(settled.snapshot, completedActivity);
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.code, ECONOMY_CODES.DUPLICATE_SETTLEMENT);
});

test('early delivery before cooking/plating and undercooked plating are blocked without paying coins', () => {
  const orders = createStreetOrders();
  assert.deepEqual(orders.deliver(at(tofu)), {ok: false, reason: 'no-active-order'});

  assert.equal(orders.accept(tofu, at(tofu), {requiredSelections: ['chili']}), true);
  orders.select('chili');
  assert.deepEqual(orders.deliver(at(tofu)), {ok: false, reason: 'not-ready'});

  // Undercooked plating (heat = 4 / 12 = 0.33 < 0.80)
  orders.update(4, at(tofu));
  assert.equal(orders.plate().ok, false);
  assert.equal(orders.plate().reason, 'undercooked');
  assert.deepEqual(orders.deliver(at(tofu)), {ok: false, reason: 'not-ready'});
  assert.equal(orders.getState().lastCompleted, null);
});

test('wrong ingredients or wrong noodle style reject delivery until corrected', () => {
  const orders = createStreetOrders();
  assert.equal(orders.accept(noodles, at(noodles), {
    requiredNoodleStyle: 'round',
    noodleStyle: 'flat',
    requiredSelections: ['chili-pork'],
  }), true);
  orders.select('shredded-pork');
  orders.update(idealCookSeconds, at(noodles));
  assert.equal(orders.plate().ok, true);

  const wrongStyle = orders.deliver(at(noodles));
  assert.equal(wrongStyle.ok, false);
  assert.equal(wrongStyle.reason, 'wrong-noodle-style');
  assert.equal(orders.getState().lastCompleted, null);

  orders.cancel('manual');
  assert.equal(orders.accept(noodles, at(noodles), {
    requiredNoodleStyle: 'round',
    noodleStyle: 'round',
    requiredSelections: ['chili-pork'],
  }), true);
  orders.select('pickled-long-beans');
  orders.update(idealCookSeconds, at(noodles));
  assert.equal(orders.plate().ok, true);

  const wrongTopping = orders.deliver(at(noodles));
  assert.equal(wrongTopping.ok, false);
  assert.equal(wrongTopping.reason, 'wrong-ingredients');
  assert.equal(orders.getState().lastCompleted, null);
});

test('walking out of range cancels cooking order or blocks delivery without paying coins', () => {
  const events = [];
  const orders = createStreetOrders({onChange: (state, event) => events.push(event)});

  assert.equal(orders.accept(tofu, at(tofu), {requiredSelections: ['cilantro']}), true);
  assert.equal(orders.update(0.5, at(tofu, STREET_ORDER_RADIUS + 0.5)), true);
  assert.equal(orders.getState().phase, 'idle');
  assert.equal(events.at(-1).type, 'cancel');
  assert.equal(events.at(-1).reason, 'distance');
  assert.equal(orders.getState().lastCompleted, null);

  assert.equal(orders.accept(tofu, at(tofu), {requiredSelections: ['cilantro']}), true);
  orders.select('cilantro');
  orders.update(idealCookSeconds, at(tofu));
  assert.equal(orders.plate().ok, true);
  assert.deepEqual(orders.deliver(at(tofu, 8)), {ok: false, reason: 'out-of-range'});
  assert.equal(orders.getState().lastCompleted, null);

  assert.equal(orders.update(0.5, at(tofu, 25)), true);
  assert.equal(orders.getState().phase, 'idle');
  assert.equal(orders.getState().lastCompleted, null);
});

test('duplicate settlement and already-eaten linked food are strictly blocked', () => {
  const foodPlay = createFoodPlay();
  const orders = createStreetOrders({foodPlay});

  foodPlay.start(tofu, at(tofu));
  foodPlay.update(3, at(tofu));
  foodPlay.serve();
  assert.equal(orders.getState().lastCompleted, null);

  foodPlay.bite();
  assert.equal(orders.accept(tofu, at(tofu), {requiredSelections: ['chili'], settlementId: 'order-fixed-1'}), true);
  orders.select('chili');
  orders.update(idealCookSeconds, at(tofu));
  assert.equal(orders.plate().ok, true);
  assert.deepEqual(orders.deliver(at(tofu)), {ok: false, reason: 'already-eaten'});

  foodPlay.stow();
  const done = orders.deliver(at(tofu));
  assert.equal(done.ok, true);
  assert.equal(done.completedActivity.settlementId, 'order-fixed-1');

  assert.deepEqual(orders.deliver(at(tofu)), {ok: false, reason: 'no-active-order'});
  assert.equal(orders.accept(tofu, at(tofu), {requiredSelections: ['chili'], settlementId: 'order-fixed-1'}), false);
});

test('idling after plating (3600s via update or wall-clock) and cooking/total timeouts auto-expire with zero coins', () => {
  const events = [];
  let clock = 10_000;
  const orders = createStreetOrders({
    now: () => clock,
    onChange: (state, event) => events.push(event),
  });

  // 1. Plated then idle 3600s via update(): auto-expires, deliver blocked, 0 coins
  assert.equal(orders.accept(tofu, at(tofu), {requiredSelections: ['chili']}), true);
  orders.select('chili');
  orders.update(idealCookSeconds, at(tofu));
  assert.equal(orders.plate().ok, true);
  assert.equal(orders.update(3600, at(tofu)), true);
  assert.equal(orders.getState().phase, 'idle');
  assert.equal(events.at(-1).type, 'expire');
  assert.deepEqual(orders.deliver(at(tofu)), {ok: false, reason: 'no-active-order'});
  assert.equal(orders.getState().lastCompleted, null);

  // 2. Plated then idle past delivery window via wall-clock now() without update(): expires on deliver()
  assert.equal(orders.accept(tofu, at(tofu), {requiredSelections: ['chili']}), true);
  orders.select('chili');
  orders.update(idealCookSeconds, at(tofu));
  assert.equal(orders.plate().ok, true);
  clock += 3600_000;
  const expiredDelivery = orders.deliver(at(tofu));
  assert.equal(expiredDelivery.ok, false);
  assert.equal(expiredDelivery.reason, 'expired');
  assert.equal(orders.getState().phase, 'idle');
  assert.equal(orders.getState().lastCompleted, null);

  // 3. Cooking idle past STREET_ORDER_COOK_TIMEOUT_SECONDS expires automatically
  assert.equal(orders.accept(tofu, at(tofu), {requiredSelections: ['chili']}), true);
  orders.select('chili');
  assert.equal(orders.update(STREET_ORDER_COOK_TIMEOUT_SECONDS + 1, at(tofu)), true);
  assert.equal(orders.getState().phase, 'idle');
  assert.equal(events.at(-1).type, 'expire');
  assert.equal(events.at(-1).reason, 'cook-timeout');
  assert.equal(orders.plate().ok, false);
  assert.equal(orders.getState().lastCompleted, null);

  // 4. Total lifecycle cap expires even when cooking < cook timeout and ready < ready timeout
  assert.equal(orders.accept(tofu, at(tofu), {requiredSelections: ['chili']}), true);
  orders.select('chili');
  const cookPart = STREET_ORDER_COOK_TIMEOUT_SECONDS - 1;
  assert.equal(orders.update(cookPart, at(tofu)), true);
  assert.equal(orders.plate().ok, true);
  const readyPart = STREET_ORDER_MAX_DURATION_SECONDS - cookPart + 1;
  assert.ok(readyPart <= STREET_ORDER_READY_TIMEOUT_SECONDS);
  assert.equal(orders.update(readyPart, at(tofu)), true);
  assert.equal(orders.getState().phase, 'idle');
  assert.equal(events.at(-1).type, 'expire');
  assert.equal(events.at(-1).reason, 'order-timeout');
  assert.equal(orders.getState().lastCompleted, null);
});

test('real simulated reward-per-minute ratio between street orders and street tricks stays within 1.5x', () => {
  const tofuIdeal = runSimulatedOrder(tofu, idealCookSeconds);
  const noodlesIdeal = runSimulatedOrder(noodles, idealCookSeconds);
  const tofuFastestExcellent = runSimulatedOrder(tofu, fastestExcellentCookSeconds);
  const noodlesFastestGood = runSimulatedOrder(noodles, fastestGoodCookSeconds);

  const trickIdeal = runSimulatedTrick({fastest: false});
  const trickFastest = runSimulatedTrick({fastest: true});
  const trickGood = runSimulatedTrick({goodOnly: true});

  const realRpm = activity => (activity.suggestedReward / activity.durationSeconds) * 60;

  assert.ok(tofuIdeal.durationSeconds >= 10, `Unexpectedly short order duration: ${tofuIdeal.durationSeconds}s`);
  assert.ok(
    trickIdeal.durationSeconds >= DEFAULT_TRICK_STEPS * DEFAULT_STEP_INTERVAL - DEFAULT_WINDOW_HALF,
    `Unexpectedly short trick duration: ${trickIdeal.durationSeconds}s`,
  );

  const pairs = [
    ['tofu-ideal vs trick-ideal', realRpm(tofuIdeal), realRpm(trickIdeal)],
    ['noodles-ideal vs trick-ideal', realRpm(noodlesIdeal), realRpm(trickIdeal)],
    ['tofu-fastest-excellent vs trick-fastest-excellent', realRpm(tofuFastestExcellent), realRpm(trickFastest)],
    ['tofu-fastest-excellent vs trick-ideal', realRpm(tofuFastestExcellent), realRpm(trickIdeal)],
    ['noodles-good vs trick-good', realRpm(noodlesFastestGood), realRpm(trickGood)],
  ];

  for (const [label, a, b] of pairs) {
    const ratio = Math.max(a, b) / Math.min(a, b);
    assert.ok(ratio <= 1.5, `${label}: expected real RPM ratio <= 1.5x, got ${ratio.toFixed(3)} (${a.toFixed(1)} vs ${b.toFixed(1)})`);
  }
});
