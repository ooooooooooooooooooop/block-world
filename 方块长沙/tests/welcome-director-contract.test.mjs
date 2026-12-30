import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createWelcomeDirector,
  VALID_CHUNK_PRIORITIES,
  MAX_WELCOME_BURST_BUDGET_MS,
  WELCOME_DIRECTOR_DEFAULTS,
} from '../src/world/welcome-director.mjs';

const VALID_PRIORITY_SET = new Set(VALID_CHUNK_PRIORITIES);

function assertPlanContract(plan, { expectedMaxBudget = MAX_WELCOME_BURST_BUDGET_MS, allowNullBudget = false } = {}) {
  assert.equal(Object.isFrozen(plan), true, 'chunk plan must be frozen');
  assert.equal(Object.isFrozen(plan.keepKeys), true, 'keepKeys must be frozen');
  assert.equal(Object.isFrozen(plan.priorityByKey), true, 'priorityByKey must be frozen');

  if (allowNullBudget && plan.burstBudgetMs === null) {
    // Playing mode hands burst budget back to scheduler defaults.
  } else {
    assert.equal(typeof plan.burstBudgetMs, 'number');
    assert.ok(plan.burstBudgetMs > 0 && plan.burstBudgetMs <= expectedMaxBudget,
      `burstBudgetMs (${plan.burstBudgetMs}) must be in (0, ${expectedMaxBudget}]`);
  }

  for (const key of plan.keepKeys) {
    assert.ok(Object.prototype.hasOwnProperty.call(plan.priorityByKey, key), `missing priority for ${key}`);
  }
  for (const [key, priority] of Object.entries(plan.priorityByKey)) {
    assert.notEqual(priority, 'pinned', `illegal priority "pinned" for ${key}`);
    assert.ok(VALID_PRIORITY_SET.has(priority), `priority "${priority}" for ${key} must be in valid enum`);
  }
}

test('desktop welcome director tracks 3 target chunks and distinguishes requiredReady vs neighborhoodReady', () => {
  const director = createWelcomeDirector({ isMobile: false });
  const initial = director.getReadinessSnapshot();

  assert.equal(Object.isFrozen(initial), true);
  assert.equal(Object.isFrozen(initial.failedRequired), true);
  assert.equal(Object.isFrozen(initial.targetChunks), true);
  assert.equal(Object.isFrozen(initial.postRevealChunks), true);

  assert.deepEqual(initial, {
    mode: 'welcome',
    requiredReady: false,
    neighborhoodReady: false,
    canRevealLiveScene: false,
    pendingRequired: 1,
    failedRequired: [],
    generation: 0,
    targetChunks: ['-4_1', '-4_0', '-5_1'],
    postRevealChunks: [],
  });

  // Only required chunk ready: requiredReady turns true, neighborhoodReady stays false.
  const partial = director.reportChunkStates(
    new Map([
      ['-4_1', 'ready'],
      ['-4_0', 'loading'],
      ['-5_1', 'pending'],
    ]),
    initial.generation,
  );
  assert.equal(partial.requiredReady, true);
  assert.equal(partial.neighborhoodReady, false);
  assert.equal(partial.pendingRequired, 0);
  assert.deepEqual(partial.failedRequired, []);

  // While -4_0 / -5_1 are still pending after reveal, desktop welcome keeps 6ms burst budget.
  const partialPlan = director.getChunkPlan({ isMobile: false, requiredReady: true, lowMemory: false });
  assertPlanContract(partialPlan);
  assert.deepEqual(partialPlan.keepKeys, ['-4_1', '-4_0', '-5_1']);
  assert.deepEqual(partialPlan.priorityByKey, {
    '-4_1': 'underfoot',
    '-4_0': 'explicit',
    '-5_1': 'explicit',
  });
  assert.equal(partialPlan.burstBudgetMs, 6);

  // All 3 desktop chunks ready -> burstBudgetMs immediately drops back to null (default scheduler budget).
  const full = director.reportChunkStates(
    {
      '-4_1': { loaded: true },
      '-4_0': { status: 'published' },
      '-5_1': 'loaded',
    },
    initial.generation,
  );
  assert.equal(full.requiredReady, true);
  assert.equal(full.neighborhoodReady, true);
  assert.equal(full.pendingRequired, 0);
  assert.deepEqual(full.failedRequired, []);

  const fullPlan = director.getChunkPlan({ isMobile: false, requiredReady: true, lowMemory: false });
  assertPlanContract(fullPlan, { allowNullBudget: true });
  assert.deepEqual(fullPlan.keepKeys, ['-4_1', '-4_0', '-5_1']);
  assert.deepEqual(fullPlan.priorityByKey, {
    '-4_1': 'underfoot',
    '-4_0': 'explicit',
    '-5_1': 'explicit',
  });
  assert.equal(fullPlan.burstBudgetMs, null);
});

test('mobile welcome director loads required chunk first, then schedules -4_0 post-reveal skyline chunk', () => {
  const director = createWelcomeDirector({ isMobile: true });
  const initial = director.getReadinessSnapshot();

  assert.deepEqual(initial.targetChunks, ['-4_1']);
  assert.deepEqual(initial.postRevealChunks, ['-4_0']);
  assert.equal(initial.requiredReady, false);
  assert.equal(initial.neighborhoodReady, false);
  assert.equal(initial.pendingRequired, 1);

  // Before reveal (requiredReady = false): only keep -4_1 with 5ms mobile burst budget.
  const preRevealPlan = director.getChunkPlan({ isMobile: true, requiredReady: false, lowMemory: false });
  assertPlanContract(preRevealPlan);
  assert.deepEqual(preRevealPlan.keepKeys, ['-4_1']);
  assert.deepEqual(preRevealPlan.priorityByKey, { '-4_1': 'underfoot' });
  assert.equal(preRevealPlan.burstBudgetMs, 5);

  // Required chunk arrives: mobile welcome can reveal and accelerate -4_0 skyline backfill with explicit priority + 5ms budget.
  const revealed = director.reportChunkStates({ '-4_1': 'ready', '-4_0': 'inflight' }, initial.generation);
  assert.equal(revealed.requiredReady, true);
  assert.equal(revealed.neighborhoodReady, true);
  assert.equal(revealed.pendingRequired, 0);

  const postRevealPlan = director.getChunkPlan({ isMobile: true, requiredReady: true, lowMemory: false });
  assertPlanContract(postRevealPlan);
  assert.deepEqual(postRevealPlan.keepKeys, ['-4_1', '-4_0']);
  assert.deepEqual(postRevealPlan.priorityByKey, {
    '-4_1': 'underfoot',
    '-4_0': 'explicit',
  });
  assert.equal(postRevealPlan.burstBudgetMs, 5);

  // Once both -4_1 and -4_0 are ready, mobile welcome immediately drops burstBudgetMs back to null.
  director.reportChunkStates({ '-4_1': 'ready', '-4_0': 'ready' }, initial.generation);
  const allReadyPlan = director.getChunkPlan({ isMobile: true, requiredReady: true, lowMemory: false });
  assertPlanContract(allReadyPlan, { allowNullBudget: true });
  assert.deepEqual(allReadyPlan.keepKeys, ['-4_1', '-4_0']);
  assert.equal(allReadyPlan.burstBudgetMs, null);
});

test('required chunk failure populates failedRequired and blocks readiness', () => {
  const director = createWelcomeDirector({ isMobile: false });
  const { generation } = director.getReadinessSnapshot();

  const failedSnap = director.reportChunkStates(
    {
      '-4_1': { failed: true, status: 'failed' },
      '-4_0': 'ready',
      '-5_1': 'ready',
    },
    generation,
  );

  assert.equal(failedSnap.requiredReady, false);
  assert.equal(failedSnap.neighborhoodReady, false);
  assert.equal(failedSnap.pendingRequired, 0);
  assert.deepEqual(failedSnap.failedRequired, ['-4_1']);
  assert.equal(Object.isFrozen(failedSnap.failedRequired), true);
});

test('slow loading keeps pendingRequired accurate and does not trigger premature post-reveal backfill', () => {
  const director = createWelcomeDirector({ isMobile: true });
  const { generation } = director.getReadinessSnapshot();

  const slow1 = director.reportChunkStates({ '-4_1': 'inflight' }, generation);
  assert.equal(slow1.requiredReady, false);
  assert.equal(slow1.neighborhoodReady, false);
  assert.equal(slow1.pendingRequired, 1);
  assert.deepEqual(slow1.failedRequired, []);

  const slow2 = director.reportChunkStates({}, generation);
  assert.equal(slow2.requiredReady, false);
  assert.equal(slow2.pendingRequired, 1);

  // Uses director's internal requiredReady when omitted from getChunkPlan.
  const plan = director.getChunkPlan({ isMobile: true, lowMemory: false });
  assertPlanContract(plan);
  assert.deepEqual(plan.keepKeys, ['-4_1']);
});

test('immediate enter increments generation and drops stale async chunk callbacks without polluting state', () => {
  const director = createWelcomeDirector({ isMobile: false });
  const welcomeGen = director.getReadinessSnapshot().generation;
  assert.equal(welcomeGen, 0);

  // Idempotent setMode does not bump generation.
  assert.equal(director.setMode('welcome').generation, 0);

  // User clicks "Enter immediately" while welcome chunks are still in flight.
  const playingSnap = director.setMode('playing');
  assert.equal(playingSnap.mode, 'playing');
  assert.equal(playingSnap.generation, 1);
  assert.equal(playingSnap.requiredReady, false);
  assert.equal(playingSnap.neighborhoodReady, false);
  assert.equal(playingSnap.pendingRequired, 0);
  assert.deepEqual(playingSnap.targetChunks, []);
  assert.deepEqual(playingSnap.postRevealChunks, []);

  // Playing plan hands burst budget back to default scheduler and keeps no welcome pins.
  const playingPlan = director.getChunkPlan({ isMobile: false, requiredReady: true, lowMemory: false });
  assertPlanContract(playingPlan, { allowNullBudget: true });
  assert.deepEqual(playingPlan.keepKeys, []);
  assert.deepEqual(playingPlan.priorityByKey, {});
  assert.equal(playingPlan.burstBudgetMs, null);

  // Stale callback from welcomeGen=0 arrives late -> must be silently dropped.
  const afterStale = director.reportChunkStates(
    { '-4_1': 'ready', '-4_0': 'ready', '-5_1': 'ready' },
    welcomeGen,
  );
  assert.equal(afterStale, playingSnap);
  assert.equal(director.getReadinessSnapshot().mode, 'playing');
  assert.equal(director.getReadinessSnapshot().requiredReady, false);
  assert.equal(director.getReadinessSnapshot().generation, 1);

  // Switching back to welcome bumps generation again and rejects both gen 0 and gen 1 callbacks.
  const secondWelcome = director.setMode('welcome');
  assert.equal(secondWelcome.mode, 'welcome');
  assert.equal(secondWelcome.generation, 2);
  assert.equal(secondWelcome.requiredReady, false);

  director.reportChunkStates({ '-4_1': 'ready' }, 0);
  director.reportChunkStates({ '-4_1': 'ready' }, 1);
  assert.equal(director.getReadinessSnapshot().requiredReady, false);

  const currentAccepted = director.reportChunkStates({ '-4_1': 'ready' }, 2);
  assert.equal(currentAccepted.requiredReady, true);
  assert.equal(currentAccepted.generation, 2);
});

test('lowMemory pauses mobile post-reveal skyline backfill and trims desktop extra backdrop chunks', () => {
  const mobileDirector = createWelcomeDirector({ isMobile: true });
  const mobileLowMemPlan = mobileDirector.getChunkPlan({
    isMobile: true,
    requiredReady: true,
    lowMemory: true,
  });
  assertPlanContract(mobileLowMemPlan);
  assert.deepEqual(mobileLowMemPlan.keepKeys, ['-4_1']);
  assert.deepEqual(mobileLowMemPlan.priorityByKey, { '-4_1': 'underfoot' });

  const desktopDirector = createWelcomeDirector({ isMobile: false });
  const desktopLowMemPlan = desktopDirector.getChunkPlan({
    isMobile: false,
    requiredReady: true,
    lowMemory: true,
  });
  assertPlanContract(desktopLowMemPlan);
  assert.deepEqual(desktopLowMemPlan.keepKeys, ['-4_1']);
  assert.deepEqual(desktopLowMemPlan.priorityByKey, { '-4_1': 'underfoot' });
});

test('enforces safe burstBudgetMs <= 6, valid mode guards, and snapshot immutability', () => {
  assert.equal(WELCOME_DIRECTOR_DEFAULTS.welcomeBurstBudgetMs, 6);
  assert.equal(WELCOME_DIRECTOR_DEFAULTS.mobileWelcomeBurstBudgetMs, 5);
  assert.ok(WELCOME_DIRECTOR_DEFAULTS.welcomeBurstBudgetMs <= 6);
  assert.ok(WELCOME_DIRECTOR_DEFAULTS.mobileWelcomeBurstBudgetMs <= 6);

  assert.throws(
    () => createWelcomeDirector({ welcomeBurstBudgetMs: 12 }),
    RangeError,
    '12ms welcome burst budget must be rejected',
  );
  assert.throws(
    () => createWelcomeDirector({ mobileWelcomeBurstBudgetMs: 8 }),
    RangeError,
    '8ms mobile welcome burst budget must be rejected',
  );
  assert.throws(
    () => createWelcomeDirector({ welcomeBurstBudgetMs: 0 }),
    RangeError,
  );
  assert.throws(
    () => createWelcomeDirector({ initialMode: 'lobby' }),
    RangeError,
  );

  const director = createWelcomeDirector();
  assert.throws(() => director.setMode('invalid'), RangeError);

  const snap = director.getReadinessSnapshot();
  assert.throws(() => {
    snap.requiredReady = true;
  }, TypeError);
  assert.throws(() => {
    snap.targetChunks.push('-9_9');
  }, TypeError);
});
