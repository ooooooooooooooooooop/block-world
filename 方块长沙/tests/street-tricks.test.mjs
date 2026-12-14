import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createEconomyState, ECONOMY_CODES, settle} from '../src/economy-core.mjs';
import {
  createStreetTricks,
  DEFAULT_STEP_INTERVAL,
  DEFAULT_TRICK_STEPS,
  STREET_TRICK_MAX_RADIUS,
  STREET_TRICK_REWARD_PROFILE,
} from '../src/street-tricks.mjs';
import {
  createStreetOrders,
  STREET_ORDER_COOK_DURATION_SECONDS,
} from '../src/street-orders.mjs';

const origin = {x: -2770, z: -28};
const sequence = [
  'step-left', 'hop', 'spin', 'step-right', 'clap',
  'hop', 'step-left', 'spin', 'clap', 'step-right',
];
const {spots} = JSON.parse(readFileSync(new URL('../data/street-life.json', import.meta.url), 'utf8'));
const tofu = spots.find(spot => spot.interactionKind === 'food-stinky-tofu');

test('street trick completes with distinct timed inputs and emits economy-catalog aligned completedActivity', () => {
  const events = [];
  let clock = 5000;
  const tricks = createStreetTricks({
    now: () => clock,
    onChange: (state, event) => events.push({state, event}),
  });

  assert.equal(tricks.start(origin, {sequence}), true);
  assert.equal(tricks.getState().phase, 'active');

  let finalResult = null;
  for (let i = 0; i < sequence.length; i += 1) {
    tricks.update(DEFAULT_STEP_INTERVAL, origin);
    finalResult = tricks.input(sequence[i], origin);
  }

  assert.equal(finalResult.ok, true);
  const {completedActivity} = finalResult;
  assert.equal(completedActivity.activityId, 'street-skill-challenge');
  assert.equal(completedActivity.outcome, 'excellent');
  assert.equal(completedActivity.quality, 'perfect');
  assert.ok(completedActivity.settlementId.startsWith('street-trick:'));
  assert.equal(completedActivity.validHits, sequence.length);
  assert.ok(completedActivity.distinctActions >= 4);
  assert.equal(completedActivity.durationSeconds, DEFAULT_TRICK_STEPS * DEFAULT_STEP_INTERVAL);
  assert.equal(completedActivity.suggestedReward, STREET_TRICK_REWARD_PROFILE.maxReward);
  assert.equal(
    completedActivity.rewardPerMinute,
    Math.round((completedActivity.suggestedReward / completedActivity.durationSeconds) * 60),
  );
  assert.equal(completedActivity.requiresPhoto, false);
  assert.equal(completedActivity.completedAt, 5000);
  assert.equal(tricks.getState().phase, 'idle');
  assert.equal(tricks.hasSettled(completedActivity.settlementId), true);
  assert.equal(events.at(-1).event.type, 'complete');
  assert.throws(() => { completedActivity.suggestedReward = 0; }, TypeError);

  // Directly settle into WP2 economy-core without any adapter
  const settled = settle(createEconomyState(), completedActivity);
  assert.equal(settled.ok, true);
  assert.equal(settled.code, ECONOMY_CODES.OK);
  assert.equal(settled.snapshot.balance, completedActivity.suggestedReward);
});

test('idle timeout yields zero coins and returns no completedActivity', () => {
  const events = [];
  const tricks = createStreetTricks({onChange: (state, event) => events.push(event)});

  assert.equal(tricks.start(origin, {sequence}), true);
  const outcome = tricks.update(30, origin);
  assert.deepEqual(outcome, {ok: false, reason: 'idle-timeout'});
  assert.equal(tricks.getState().phase, 'idle');
  assert.equal(tricks.getState().lastCompleted, null);
  assert.equal(events.at(-1).type, 'fail');
});

test('single-key mashing, too-short sequence, and rapid start/cancel toggling yield zero coins', () => {
  const tricks = createStreetTricks();

  // Reject single-key or too-short duration sequences
  assert.equal(tricks.start(origin, {sequence: ['hop', 'hop', 'hop', 'hop', 'hop', 'hop', 'hop', 'hop']}), false);
  assert.equal(tricks.start(origin, {sequence: ['hop', 'spin', 'clap', 'hop'], stepInterval: 1.5}), false);
  // Reject wide-window shortcut (4 steps * 3s - 1.49s = 10.51s < 12s, and windowHalf > interval * 0.45)
  assert.equal(tricks.start(origin, {sequence: ['hop', 'spin', 'clap', 'hop'], stepInterval: 3, windowHalf: 1.49}), false);
  // Reject over-long interval that drops fastest excellent RPM below 100 (> 1.5x slower than street orders)
  assert.equal(tricks.start(origin, {sequence: ['hop', 'spin', 'clap', 'hop'], stepInterval: 6}), false);

  // Rapid start / cancel toggling yields no reward
  for (let i = 0; i < 5; i += 1) {
    assert.equal(tricks.start(origin, {sequence}), true);
    assert.equal(tricks.cancel('manual'), true);
  }
  assert.equal(tricks.getState().lastCompleted, null);

  // Mashing a single key ('hop') in place across all windows fails action-variety / hits checks
  assert.equal(tricks.start(origin, {sequence}), true);
  let lastOutcome = null;
  for (let i = 0; i < sequence.length; i += 1) {
    const tick = tricks.update(DEFAULT_STEP_INTERVAL, origin);
    if (tick) lastOutcome = tick;
    const res = tricks.input('hop', origin);
    if (res && res.reason !== 'wrong-action' && res.reason !== 'repeated-key') lastOutcome = res;
  }
  const finish = tricks.update(5, origin);
  if (finish) lastOutcome = finish;
  assert.equal(tricks.getState().phase, 'idle');
  assert.equal(tricks.getState().lastCompleted, null);
  assert.ok(lastOutcome && lastOutcome.ok === false);
});

test('leaving challenge area cancels without reward and duplicate settlement is blocked', () => {
  const tricks = createStreetTricks();

  assert.equal(tricks.start(origin, {sequence}), true);
  const moved = tricks.update(DEFAULT_STEP_INTERVAL, {x: origin.x + STREET_TRICK_MAX_RADIUS + 1, z: origin.z});
  assert.deepEqual(moved, {ok: false, reason: 'distance'});
  assert.equal(tricks.getState().phase, 'idle');
  assert.equal(tricks.getState().lastCompleted, null);

  assert.equal(tricks.start(origin, {sequence, settlementId: 'trick-fixed-1'}), true);
  let result = null;
  for (let i = 0; i < sequence.length; i += 1) {
    tricks.update(DEFAULT_STEP_INTERVAL, origin);
    result = tricks.input(sequence[i], origin);
  }
  assert.equal(result.ok, true);
  assert.equal(result.completedActivity.settlementId, 'trick-fixed-1');

  assert.deepEqual(tricks.input('hop', origin), {ok: false, reason: 'no-active-challenge'});
  assert.equal(tricks.start(origin, {sequence, settlementId: 'trick-fixed-1'}), false);
});

test('real simulated reward per minute between street tricks and street orders stays within 1.5x', () => {
  const tricks = createStreetTricks();
  assert.equal(tricks.start(origin, {sequence}), true);
  let trickDone = null;
  for (let i = 0; i < sequence.length; i += 1) {
    tricks.update(DEFAULT_STEP_INTERVAL, origin);
    trickDone = tricks.input(sequence[i], origin);
  }
  assert.equal(trickDone.ok, true);

  const orders = createStreetOrders();
  const atTofu = {x: tofu.x, z: tofu.z};
  assert.equal(orders.accept(tofu, atTofu, {requiredSelections: ['garlic-water', 'chili']}), true);
  orders.select('garlic-water');
  orders.select('chili');
  orders.update(Number((STREET_ORDER_COOK_DURATION_SECONDS * 0.95).toFixed(2)), atTofu);
  assert.equal(orders.plate().ok, true);
  const orderDone = orders.deliver(atTofu);
  assert.equal(orderDone.ok, true);

  const trickRealRpm = (trickDone.completedActivity.suggestedReward / trickDone.completedActivity.durationSeconds) * 60;
  const orderRealRpm = (orderDone.completedActivity.suggestedReward / orderDone.completedActivity.durationSeconds) * 60;
  const ratio = Math.max(trickRealRpm, orderRealRpm) / Math.min(trickRealRpm, orderRealRpm);
  assert.ok(ratio <= 1.5, `Expected real RPM ratio <= 1.5x, got ${ratio.toFixed(3)} (${trickRealRpm.toFixed(1)} vs ${orderRealRpm.toFixed(1)})`);
});
