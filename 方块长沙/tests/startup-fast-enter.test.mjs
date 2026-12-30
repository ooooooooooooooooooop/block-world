import assert from 'node:assert/strict';
import test from 'node:test';
import { createAdaptiveStartupBudget, driveStartupFrames } from '../src/startup-scheduler.mjs';
import { createSpawnHydrationCoordinator } from '../src/spawn-hydration-coordinator.mjs';
import { createFrameBudgetScheduler } from '../src/frame-budget.mjs';

test('W2-2 #1: ENTERING phase relaxes admission budget while keeping WELCOME and PLAYING strictly isolated', () => {
  const controller = createAdaptiveStartupBudget();
  const scheduler = createFrameBudgetScheduler({ now: () => 0 });

  // ENTERING desktop & mobile relaxed budgets
  const tDesk = controller.authorize('spawn', { phase: 'ENTERING', isMobile: false });
  assert.equal(controller.computeBudgetMs(scheduler, { recentFrameMs: 16 }), 48);
  assert.equal(controller.computeBudgetMs(scheduler, { recentFrameMs: 150 }), 24);
  controller.release(tDesk);

  const tMob = controller.authorize('spawn', { phase: 'ENTERING', isMobile: true });
  assert.equal(controller.computeBudgetMs(scheduler, { recentFrameMs: 16 }), 32);
  assert.equal(controller.computeBudgetMs(scheduler, { recentFrameMs: 150 }), 16);
  controller.release(tMob);

  // WELCOME_REVEALING unchanged
  const tRev = controller.authorize('-4_1', { phase: 'WELCOME_REVEALING', isMobile: false });
  const revBudget = controller.computeBudgetMs(scheduler, { recentFrameMs: 16 });
  assert.ok(revBudget > 2 && revBudget <= 10);
  controller.release(tRev);

  // PLAYING strictly returns null (zero impact on gameplay)
  const tPlay = controller.authorize('spawn', { phase: 'PLAYING', isMobile: false });
  assert.equal(controller.computeBudgetMs(scheduler, { recentFrameMs: 16 }), null);
  controller.release(tPlay);
});

test('W2-2 #2: ENTERING respects documentHidden and memoryPressure guardrails', () => {
  const controller = createAdaptiveStartupBudget();
  const scheduler = createFrameBudgetScheduler({ now: () => 0 });

  const token = controller.authorize('spawn', { phase: 'ENTERING', isMobile: false });
  assert.equal(controller.computeBudgetMs(scheduler, { documentHidden: true }), 2);
  assert.equal(controller.computeBudgetMs(scheduler, { memoryPressure: true }), 10);
  controller.release(token);

  const mobToken = controller.authorize('spawn', { phase: 'ENTERING', isMobile: true });
  assert.equal(controller.computeBudgetMs(scheduler, { documentHidden: true }), 2);
  assert.equal(controller.computeBudgetMs(scheduler, { memoryPressure: true }), 7);
  controller.release(mobToken);
});

test('W2-2 #3: driveStartupFrames fast-continues spawn entry via macrotask and yields to rAF on paintIntervalMs', async () => {
  let clock = 0;
  let remaining = 6;
  let rafSchedules = 0;
  let fastTimerSchedules = 0;
  const budgetsSeen = [];
  const forceUrgentSeen = [];
  let resolveReady;
  const ready = new Promise(resolve => { resolveReady = resolve; });

  const scheduler = {
    frameBudgetMs: 16.6,
    beginFrame() {},
    reserveRenderMs: () => 5,
    drainBudget(stage, opts) {
      assert.equal(stage, 'chunks');
      if (remaining <= 0) return 0;
      budgetsSeen.push(opts.budgetMs);
      forceUrgentSeen.push(opts.forceUrgent);
      clock += 35;
      remaining -= 1;
      if (remaining <= 0) resolveReady('hydrated');
      return 3;
    },
  };

  const result = await driveStartupFrames(ready, {
    scheduler,
    targetKey: 'spawn',
    isMobile: false,
    documentHidden: false,
    memoryPressure: false,
    paintIntervalMs: 100,
    fallbackDelayMs: 28,
    now: () => clock,
    requestFrame(cb) {
      rafSchedules += 1;
      return setTimeout(() => {
        clock += 16;
        cb(clock);
      }, 2);
    },
    cancelFrame: id => clearTimeout(id),
    setTimer(cb, ms) {
      if (ms === 0) {
        fastTimerSchedules += 1;
        return setTimeout(cb, 0);
      }
      return setTimeout(cb, ms);
    },
    clearTimer: id => clearTimeout(id),
  });

  assert.equal(result, 'hydrated');
  assert.equal(remaining, 0);
  assert.ok(budgetsSeen.every(b => b >= 32), `Expected relaxed ENTERING budgets, got ${JSON.stringify(budgetsSeen)}`);
  assert.ok(forceUrgentSeen.every(v => v === true), 'Expected forceUrgent=true during foreground ENTERING');
  assert.ok(fastTimerSchedules >= 2, `Expected macrotask fast-continue calls, got ${fastTimerSchedules}`);
  assert.ok(rafSchedules >= 2, `Expected periodic rAF yields for paint, got ${rafSchedules}`);
});

test('W2-2 #4: driveStartupFrames throttles when documentHidden or memoryPressure is active and recovers when cleared', async () => {
  let hidden = true;
  let memPressure = false;
  let clock = 0;
  let step = 0;
  const budgets = [];
  const fastDelays = [];
  let fastDelaysWhileRestricted = 0;
  let resolveReady;
  const ready = new Promise(resolve => { resolveReady = resolve; });

  const scheduler = {
    frameBudgetMs: 16.6,
    beginFrame() {},
    reserveRenderMs: () => 5,
    drainBudget(_stage, opts) {
      budgets.push(opts.budgetMs);
      step += 1;
      if (step === 1) {
        hidden = false;
        memPressure = true;
      } else if (step === 2) {
        memPressure = false;
      } else if (step >= 3) {
        resolveReady('done');
      }
      return 1;
    },
  };

  const result = await driveStartupFrames(ready, {
    scheduler,
    targetKey: 'spawn',
    isMobile: false,
    documentHidden: () => hidden,
    memoryPressure: () => memPressure,
    paintIntervalMs: 200,
    fallbackDelayMs: 10,
    now: () => clock,
    requestFrame(cb) {
      return setTimeout(() => {
        clock += 16;
        cb(clock);
      }, 2);
    },
    cancelFrame: id => clearTimeout(id),
    setTimer(cb, ms) {
      if (ms === 0) {
        fastDelays.push(ms);
        if (step < 3) fastDelaysWhileRestricted += 1;
      }
      return setTimeout(cb, ms);
    },
    clearTimer: id => clearTimeout(id),
  });

  assert.equal(result, 'done');
  assert.equal(budgets[0], 2, 'documentHidden must fall back to minBudgetMs');
  assert.equal(budgets[1], 10, 'memoryPressure must fall back to conservative desktop cap');
  assert.equal(budgets[2], 48, 'Clearing both flags must restore relaxed ENTERING budget');
  assert.equal(fastDelaysWhileRestricted, 0, 'Hidden and memoryPressure steps must not use 0ms fast-continue');
});

test('W2-2 #5: rapid repeat clicks coalesce hydration and generation invalidation cancels stale completion', async () => {
  let ensureCalls = 0;
  let beforeCalls = 0;
  let successCalls = 0;
  let finallyCalls = 0;
  const resolvers = [];

  const coordinator = createSpawnHydrationCoordinator({
    getWorld: () => ({
      ensureSpawnChunkHydrated() {
        ensureCalls += 1;
        return new Promise(resolve => { resolvers.push(resolve); });
      },
    }),
    onBeforeHydrate: ({ generation }) => {
      beforeCalls += 1;
      return { generation };
    },
    onHydrateSuccess: () => { successCalls += 1; },
    onHydrateFinally: () => { finallyCalls += 1; },
  });

  // Simulate rapid double/triple clicks on "默认直接进城"
  const p1 = coordinator.hydrateCoalesced();
  const p2 = coordinator.hydrateCoalesced();
  const p3 = coordinator.hydrateCoalesced();
  assert.strictEqual(p1, p2);
  assert.strictEqual(p2, p3);
  assert.equal(ensureCalls, 1);
  assert.equal(beforeCalls, 1);

  // Invalidate generation before stale request resolves
  const nextGen = coordinator.invalidate();
  assert.equal(nextGen, 1);
  assert.equal(coordinator.hasInFlight(), false);

  const pFresh = coordinator.hydrateCoalesced();
  assert.notEqual(pFresh, p1);
  assert.equal(ensureCalls, 2);

  // Stale resolves first: must not trigger onHydrateSuccess or clear pFresh
  resolvers[0](true);
  assert.equal(await p1, true);
  assert.equal(successCalls, 0);
  assert.equal(coordinator.hasInFlight(), true);

  // Fresh resolves: triggers onHydrateSuccess exactly once and cleans up
  resolvers[1](true);
  assert.equal(await pFresh, true);
  assert.equal(successCalls, 1);
  assert.equal(finallyCalls, 2);
  assert.equal(coordinator.hasInFlight(), false);
});

test('W2-2 #6: AbortSignal and contextLost release tokens and leave zero leaked frames/timers', async () => {
  const activeFrames = new Set();
  const activeTimers = new Set();
  let nextId = 1;
  const ac = new AbortController();
  const controller = createAdaptiveStartupBudget();

  const pending = driveStartupFrames(new Promise(resolve => setTimeout(() => resolve('aborted'), 15)), {
    scheduler: {
      frameBudgetMs: 16.6,
      beginFrame() {},
      reserveRenderMs: () => 5,
      drainBudget: () => 1,
    },
    targetKey: 'spawn',
    budgetController: controller,
    phase: 'ENTERING',
    signal: ac.signal,
    requestFrame() {
      const id = nextId++;
      activeFrames.add(id);
      return id;
    },
    cancelFrame(id) { activeFrames.delete(id); },
    setTimer(_cb, _ms) {
      const id = nextId++;
      activeTimers.add(id);
      return id;
    },
    clearTimer(id) { activeTimers.delete(id); },
  });

  ac.abort();
  await pending;
  assert.equal(controller.active, false);
  assert.equal(activeFrames.size, 0);
  assert.equal(activeTimers.size, 0);
});
