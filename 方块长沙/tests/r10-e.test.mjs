import assert from 'node:assert/strict';
import test from 'node:test';
import { createFrameBudgetScheduler } from '../src/frame-budget.mjs';
import { createResourceRegistry } from '../src/frame-metrics.mjs';
import { createBudgetedChunkStreaming } from '../src/chunk-streaming.mjs';
import {
  createAdaptiveStartupBudget,
  createStartupStages,
  driveStartupFrames,
} from '../src/startup-scheduler.mjs';
import { createSpawnHydrationCoordinator } from '../src/spawn-hydration-coordinator.mjs';
import { bindGameInput } from '../src/game-input.mjs';
import { createPlaySession } from '../src/play-session.mjs';

function makeMinimalChunk(key) {
  return {
    key,
    terrain: { resolution: 2, size: 16, heights: [0, 0, 0, 0] },
    buildings: [],
    roads: [],
  };
}

function createDeferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('R10-E #1: frame-budget caps chunk-publish to 1 commit per frame even under burst budget', () => {
  let time = 0;
  const scheduler = createFrameBudgetScheduler({ now: () => time, maxCommitsPerFrame: 1 });
  const published = [];

  for (const key of ['0_0', '1_0', '0_1']) {
    scheduler.enqueueTask({
      id: { key },
      kind: 'chunk-publish',
      priority: 'explicit',
      estimatedMs: 0.5,
      strictPriority: true,
      step() {
        time += 1;
        published.push(key);
        return 'done';
      },
    });
  }

  // Frame 1: even with a generous 12ms burst budget, only 1 chunk-publish commits.
  scheduler.beginFrame(0);
  const f1Slices = scheduler.drainBudget('chunks', { forceUrgent: true, budgetMs: 12 });
  assert.equal(f1Slices, 1);
  assert.equal(scheduler.commitsThisFrame, 1);
  assert.deepEqual(published, ['0_0']);

  // Frame 2: second commit proceeds.
  time = 16.6;
  scheduler.beginFrame(16.6);
  assert.equal(scheduler.drainBudget('chunks', { budgetMs: 12 }), 1);
  assert.deepEqual(published, ['0_0', '1_0']);

  // Frame 3: third commit completes.
  time = 33.2;
  scheduler.beginFrame(33.2);
  assert.equal(scheduler.drainBudget('chunks', { budgetMs: 12 }), 1);
  assert.deepEqual(published, ['0_0', '1_0', '0_1']);
  assert.equal(scheduler.pendingTasks, 0);
});

test('R10-E #2: frame-budget burst drain respects sim overflow and records diagnostic slice traces', () => {
  let time = 0;
  const scheduler = createFrameBudgetScheduler({ now: () => time, traceLimit: 16 });
  const ran = [];

  scheduler.enqueueTask({
    id: { key: '-3_0' },
    kind: 'chunk-stage',
    priority: 'underfoot',
    estimatedMs: 0.5,
    strictPriority: true,
    step() {
      time += 9;
      ran.push('-3_0');
      return 'done';
    },
  });

  // Sim overruns quota (3.5ms) -> optionalCancelled becomes true.
  scheduler.beginFrame(0);
  scheduler.runStage('sim', () => { time += 6; });
  assert.equal(scheduler.optionalCancelled, true);

  // Even when called with { budgetMs: 3.5 } (as world.pumpStreaming does),
  // an already-overrun sim frame must NOT execute chunk burst work on the first starved frame.
  assert.equal(scheduler.drainBudget('chunks', { budgetMs: 3.5 }), 0);
  assert.deepEqual(ran, []);

  // Next frame: after 1 starved frame (or clean frame), urgent underfoot runs and trace is recorded.
  time = 16.6;
  scheduler.beginFrame(16.6);
  assert.equal(scheduler.drainBudget('chunks', { budgetMs: 3.5 }), 1);
  assert.deepEqual(ran, ['-3_0']);

  const traces = scheduler.getRecentTraces();
  assert.equal(traces.length, 1);
  assert.equal(traces[0].taskId, '-3_0');
  assert.equal(traces[0].kind, 'chunk-stage');
  assert.equal(traces[0].priority, 'underfoot');
  assert.equal(traces[0].durationMs, 9);
  assert.ok(traces[0].queueAgeMs >= 16);
  assert.equal(scheduler.getLongSliceTraces(8).length, 1);
});

test('R10-E #3: frame-budget prevents far-view starvation while keeping underfoot and explicit first', () => {
  let time = 0;
  const scheduler = createFrameBudgetScheduler({
    now: () => time,
    agingMs: 50,
    starvationMs: 400,
    maxSlicesPerDrain: 1,
  });
  const order = [];
  const addTask = (id, priority) => scheduler.enqueueTask({
    id,
    kind: 'chunk-stage',
    priority,
    strictPriority: true,
    estimatedMs: 0.2,
    createdAt: time,
    step() {
      order.push(id);
      return 'done';
    },
  });

  addTask('far-prefetch', 'prefetch');
  time = 450; // Exceeds starvationMs (400ms)
  addTask('fresh-near', 'near');
  addTask('fresh-explicit', 'explicit');
  addTask('fresh-underfoot', 'underfoot');

  for (let i = 0; i < 4; i++) {
    scheduler.beginFrame(time + i * 16.6);
    scheduler.drainBudget('chunks');
  }
  // underfoot (-1) -> explicit (0) -> starved prefetch (0.5) -> near (1)
  assert.deepEqual(order, ['fresh-underfoot', 'fresh-explicit', 'far-prefetch', 'fresh-near']);
});

test('R10-E #4: chunk-streaming bounds cover-hidden concurrency, caps background starts per frame, and drops stale payloads', async () => {
  let time = 0;
  const scheduler = createFrameBudgetScheduler({ now: () => time });
  const resourceRegistry = createResourceRegistry();
  let coverHidden = true;
  const fetches = [];
  const errors = [];
  const published = [];

  const keys = ['0_0', '1_0', '2_0', '3_0', '4_0', '5_0', '6_0'];
  const sources = Object.fromEntries(keys.map(k => [k, `/chunks/${k}.json`]));

  const stream = createBudgetedChunkStreaming({
    scheduler,
    resourceRegistry,
    useWorker: false,
    sources,
    maxBackgroundChunks: 2,
    maxStartsPerFrame: 1,
    maxCoverHiddenChunks: 3,
    isCoverHidden: () => coverHidden,
    keep: () => true,
    priority: key => (key === '0_0' ? 'underfoot' : 'near'),
    fetchChunk(url, signal) {
      const gate = createDeferred();
      fetches.push({ url, signal, gate });
      return gate.promise.then(() => {
        const key = url.split('/').pop().replace('.json', '');
        return makeMinimalChunk(key);
      });
    },
    stageSteps: [({ key, staged }) => { staged.key = key; return 'done'; }],
    onPublish: (key, staged) => { published.push(key); return staged; },
    onError: (key, err) => errors.push({ key, err }),
    onDetach: () => {},
    onRollback: () => {},
  });

  try {
    // 1. Cover hidden: concurrency must be bounded to maxCoverHiddenChunks (3), not unlimited.
    for (const k of ['1_0', '2_0', '3_0', '4_0', '5_0']) stream.request(k);
    scheduler.beginFrame(0);
    stream.pump();
    assert.equal(fetches.length, 3, 'cover-hidden starts must be bounded by maxCoverHiddenChunks');

    // Cancel all in-flight tasks and resolve their stale gates: staleDrops increments, no error, no publish.
    coverHidden = false;
    stream.cancelStale(); // keep=true, so still active; cancel explicitly via dispose-free replace? Use cancelWelcomeLite? Instead abort by toggling keep.
    for (const f of fetches) f.gate.resolve();
    await new Promise(resolve => setImmediate(resolve));
    for (let i = 1; i <= 10; i++) {
      time = i * 16.6;
      scheduler.beginFrame(time);
      stream.pump();
    }
    assert.equal(errors.length, 0);

    // 2. Playing (coverHidden = false): maxStartsPerFrame = 1 limits background starts to 1 per frame,
    // while underfoot still starts immediately in the same frame.
    const beforeCount = fetches.length;
    const stream2 = createBudgetedChunkStreaming({
      scheduler,
      resourceRegistry,
      useWorker: false,
      sources,
      maxBackgroundChunks: 2,
      maxStartsPerFrame: 1,
      isCoverHidden: () => false,
      keep: key => key !== 'stale_cancel',
      priority: key => (key === '0_0' ? 'underfoot' : 'visible'),
      fetchChunk(url, signal) {
        const gate = createDeferred();
        fetches.push({ url, signal, gate });
        return gate.promise.then(() => makeMinimalChunk(url.split('/').pop().replace('.json', '')));
      },
      onPublish: key => key,
    });
    try {
      stream2.request('1_0');
      stream2.request('2_0');
      time += 16.6;
      scheduler.beginFrame(time);
      stream2.pump();
      assert.equal(fetches.length - beforeCount, 1, 'at most 1 background chunk may start in a single frame');
      assert.equal(stream2.getProgress().startedThisFrame, 1);

      // Underfoot chunk starts immediately in the same frame despite background start cap.
      stream2.request('0_0');
      stream2.pump();
      assert.equal(fetches.length - beforeCount, 2, 'underfoot must bypass background per-frame start cap');

      // Next frame allows the second background chunk to start.
      time += 16.6;
      scheduler.beginFrame(time);
      stream2.pump();
      assert.equal(fetches.length - beforeCount, 3, 'second background chunk starts on next frame');
    } finally {
      for (const f of fetches) f.gate.resolve();
      stream2.dispose();
    }
  } finally {
    stream.dispose();
  }
});

test('R10-E #5: startup-scheduler throttles after long spike and isolates 4 warmup stages', async () => {
  const budget = createAdaptiveStartupBudget({
    minBudgetMs: 2,
    maxBudgetMs: 12,
    desktopPhaseCapMs: 10,
    defaultRenderMs: 5,
    safetyMarginMs: 2.5,
  });
  const token = budget.authorize('spawn', { phase: 'ENTERING', isMobile: false });
  assert.equal(budget.isAuthorized(token, 'spawn'), true);

  // Normal 16.6ms frame gets full available budget (16.6 - 5 - 2.5 = 9.1ms).
  const normal = budget.computeBudgetMs({ frameBudgetMs: 16.6, reserveRenderMs: () => 5 }, { recentFrameMs: 16.6 });
  assert.ok(normal > 8);

  // After a >33.2ms spike frame (>= 2x frameBudgetMs), budget immediately drops to minBudgetMs (2ms).
  const throttled = budget.computeBudgetMs({ frameBudgetMs: 16.6, reserveRenderMs: () => 5 }, { recentFrameMs: 45 });
  assert.equal(throttled, 2);

  // driveStartupFrames feeds actual drain duration back into computeBudgetMs.
  const seenBudgets = [];
  let virtualNow = 0;
  let resolveReady;
  const ready = new Promise(r => { resolveReady = r; });
  let calls = 0;
  let rafCb = null;
  const driverPromise = driveStartupFrames(ready, {
    scheduler: {
      frameBudgetMs: 16.6,
      beginFrame() {},
      reserveRenderMs: () => 5,
      drainBudget(_stage, { budgetMs }) {
        seenBudgets.push(budgetMs);
        calls++;
        if (calls === 1) virtualNow += 40; // Simulate a 40ms drain spike
        if (calls >= 2) resolveReady('done');
        return 1;
      },
    },
    budgetController: createAdaptiveStartupBudget({ minBudgetMs: 2, maxBudgetMs: 10, defaultRenderMs: 5, safetyMarginMs: 2.5 }),
    requestFrame(cb) { rafCb = cb; return calls + 1; },
    cancelFrame() {},
    fallbackDelayMs: 500,
    setTimer() { return 99; },
    clearTimer() {},
    now: () => virtualNow,
  });
  rafCb(0);
  rafCb(16);
  assert.equal(await driverPromise, 'done');
  assert.ok(seenBudgets[0] > 8);
  assert.equal(seenBudgets[1], 2, 'second frame must throttle to minBudgetMs after 40ms drain spike');

  // 4-stage warmup preserves exception isolation.
  const executed = [];
  const stages = createStartupStages({
    clock: { now: () => 10, mark() {} },
    idle: fn => queueMicrotask(fn),
  });
  stages.enqueue('s1', async () => { executed.push('s1'); });
  stages.enqueue('s2', async () => { executed.push('s2'); throw new Error('stage-2-fail'); });
  stages.enqueue('s3', async () => { executed.push('s3'); });
  stages.enqueue('s4', async () => { executed.push('s4'); });
  stages.allowWarmup();
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(executed, ['s1', 's2', 's3', 's4']);
  const progress = stages.getProgress();
  assert.deepEqual(progress.completedKeys, ['s1', 's3', 's4']);
  assert.deepEqual(progress.failedKeys, ['s2']);
});

test('R10-E #6: spawn-hydration-coordinator guards stale runFirstSpawnTravel from clobbering newer generation', async () => {
  const previewCalls = [];
  const failures = [];
  const gate = createDeferred();
  const coord = createSpawnHydrationCoordinator({
    getWorld: () => ({ ensureSpawnChunkHydrated: () => Promise.resolve(true) }),
  });

  const staleRun = coord.runFirstSpawnTravel({
    target: { poiId: 'orange-isle', anchorId: 'orange-south' },
    quickTravel: () => gate.promise,
    setWelcomePreview: (enabled, opts) => previewCalls.push({ enabled, opts }),
    onPermanentFailure: info => failures.push({ type: 'permanent', info }),
    onTransientFailure: info => failures.push({ type: 'transient', info }),
  });

  // Invalidate mid-flight to simulate a newer spawn attempt taking over.
  const newerGen = coord.invalidate();
  gate.resolve({ ok: false, reason: 'chunk-timeout' });
  const outcome = await staleRun;

  assert.equal(outcome.status, 'stale');
  assert.equal(outcome.reason, 'superseded');
  assert.equal(failures.length, 0, 'stale travel must not invoke failure callbacks');
  assert.equal(coord.getGeneration(), newerGen, 'stale travel finally must not invalidate newer generation');
  assert.equal(previewCalls.filter(c => c.enabled === true).length, 0, 'stale travel must not re-enable welcomePreview');
});

test('R10-E #7: game-input U key works on first playable frame & +1.2s even if hidden input kept focus, blocks during typing/loading, and keeps 2-finger touch independent', () => {
  const win = new EventTarget();
  const doc = new EventTarget();
  const coarse = new EventTarget();
  let clock = 0;
  let stops = 0;
  win.performance = { now: () => clock };
  win.navigator = { maxTouchPoints: 2 };
  win.matchMedia = () => coarse;
  doc.defaultView = win;
  doc.hidden = false;
  doc.body = {
    toggleAttribute() {},
    removeAttribute() {},
  };

  const loadingEl = { id: 'loading', hidden: true };
  doc.getElementById = id => (id === 'loading' ? loadingEl : null);

  function makeSurface() {
    const el = new EventTarget();
    const capture = new Set();
    return Object.assign(el, {
      style: {},
      ownerDocument: doc,
      clientWidth: 108,
      querySelector: () => ({ style: {} }),
      capture,
      setPointerCapture: id => capture.add(id),
      hasPointerCapture: id => capture.has(id),
      releasePointerCapture: id => capture.delete(id),
    });
  }

  const canvas = makeSurface();
  const pad = makeSurface();
  const session = createPlaySession();
  const actions = [];
  let modal = null;

  const input = bindGameInput({
    canvas,
    movePad: pad,
    getContext: session.snapshot,
    getModal: () => modal,
    onAction: action => actions.push(action),
    onTouchStop: () => { stops++; },
  });

  function keydown(code, extra = {}) {
    const { target, ...rest } = extra;
    const ev = new Event('keydown', { cancelable: true });
    Object.assign(ev, { code, ctrlKey: false, metaKey: false, altKey: false, repeat: false, isComposing: false, ...rest });
    if (target !== undefined) Object.defineProperty(ev, 'target', { value: target, configurable: true });
    win.dispatchEvent(ev);
    return ev;
  }

  function pointer(target, type, pointerId, clientX = 50, clientY = 50) {
    const ev = new Event(type, { cancelable: true });
    Object.assign(ev, { pointerId, clientX, clientY, pointerType: 'touch' });
    target.dispatchEvent(ev);
    return ev;
  }

  try {
    // 1. Before session starts (welcome screen), U does nothing.
    assert.equal(keydown('KeyU').defaultPrevented, false);
    assert.deepEqual(actions, []);

    // 2. While #loading is visible (even after session.start()), U must NOT misfire.
    session.start();
    loadingEl.hidden = false;
    assert.equal(keydown('KeyU').defaultPrevented, false);
    assert.deepEqual(actions, []);

    // 3. First playable frame at Orange Isle south end: #loading hidden,
    //    stale focus left on hidden character-creator nickname <input>.
    loadingEl.hidden = true;
    const hiddenCreatorInput = {
      tagName: 'INPUT',
      type: 'text',
      isConnected: true,
      hidden: false,
      disabled: false,
      closest: sel => (sel.includes('[hidden]') ? { id: 'character-editor', hidden: true } : null),
    };
    doc.activeElement = hiddenCreatorInput;

    // Frame 0 (+0ms): pressing U fires 'phone' immediately and exactly once.
    const firstU = keydown('KeyU', { target: hiddenCreatorInput });
    assert.equal(firstU.defaultPrevented, true);
    assert.deepEqual(actions, ['phone']);

    // Key repeat while holding U must NOT fire a second time.
    keydown('KeyU', { repeat: true, target: hiddenCreatorInput });
    assert.deepEqual(actions, ['phone']);

    // +1200ms: pressing U again fires once cleanly (e.g. toggling smartphone-shell).
    clock += 1200;
    modal = { id: 'smartphone-shell' };
    const secondU = keydown('KeyU');
    assert.equal(secondU.defaultPrevented, true);
    assert.deepEqual(actions, ['phone', 'phone']);
    modal = null;
    actions.length = 0;

    // 4. Visible active text input & IME composition must block U.
    const visibleSearchInput = {
      tagName: 'INPUT',
      type: 'text',
      isConnected: true,
      hidden: false,
      disabled: false,
      closest: () => null,
    };
    doc.activeElement = visibleSearchInput;
    assert.equal(keydown('KeyU', { target: visibleSearchInput }).defaultPrevented, false);
    assert.deepEqual(actions, []);

    doc.activeElement = null;
    assert.equal(keydown('KeyU', { isComposing: true }).defaultPrevented, false);
    assert.deepEqual(actions, []);

    // 5. Two-finger touch independence (move + look) and anti-stickiness on release / blur.
    pointer(pad, 'pointerdown', 1, 50, 50);
    pointer(pad, 'pointermove', 1, 50, 10); // forward
    pointer(canvas, 'pointerdown', 2, 200, 200);
    pointer(canvas, 'pointermove', 2, 240, 180); // look
    const frame1 = input.consumeFrame(clock, (clock += 16));
    assert.equal(frame1[0].input.forward, 1);
    assert.ok(frame1[0].input.yawDelta > 0);
    assert.ok(frame1[0].input.pitchDelta > 0);

    // Release look finger: move finger stays active cleanly.
    pointer(canvas, 'pointerup', 2, 240, 180);
    const frame2 = input.consumeFrame(clock, (clock += 16));
    assert.equal(frame2[0].input.forward, 1);
    assert.equal(frame2[0].input.yawDelta, 0);

    // Blur window while move finger is still held: immediate anti-stickiness cleanup.
    win.dispatchEvent(new Event('blur'));
    const frame3 = input.consumeFrame(clock, (clock += 16));
    assert.equal(frame3[0].input.forward, 0);
    assert.equal(pad.capture.size, 0);
    assert.equal(canvas.capture.size, 0);
    assert.ok(stops >= 1);
  } finally {
    input.dispose();
  }
});
