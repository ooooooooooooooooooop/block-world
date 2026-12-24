import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { driveStartupFrames } from '../src/startup-scheduler.mjs';

const appSource = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');

function extractSlice(startMarker, endMarker) {
  const start = appSource.indexOf(startMarker);
  assert.ok(start >= 0, `missing start marker: ${startMarker}`);
  const end = appSource.indexOf(endMarker, start);
  assert.ok(end > start, `missing end marker: ${endMarker}`);
  return appSource.slice(start, end);
}

function createMockElement(id, extra = {}) {
  const children = [];
  return {
    id,
    hidden: false,
    disabled: false,
    textContent: '',
    value: '',
    checked: false,
    onclick: null,
    dataset: {},
    children,
    append(child) {
      children.push(child);
      child._parent = this;
    },
    remove() {
      if (this._parent) {
        const idx = this._parent.children.indexOf(this);
        if (idx >= 0) this._parent.children.splice(idx, 1);
        this._parent = null;
      }
    },
    ...extra,
  };
}

function buildContinueHarness({
  savedState = {
    worldVersion: 'v1',
    x: -2850,
    y: 62.4,
    z: 97.5,
    yaw: 0.5,
    pitch: -0.1,
    visited: ['wuyi'],
    mobility: { mode: 'walk', vehicleKind: 'bike', distanceRidden: 120 },
    weather: 'clear',
    viewMode: 'third',
    cameraFov: 65,
    characterIdentity: { nickname: '老市民' },
  },
  currentWorldVersion = 'v1',
  initialTickFrame = 0,
  rafFires = false,
  worldRestoreImpl,
  worldEnsureHydratedImpl,
  enterWorldImpl,
  hudInitiallyReady = true,
  hudReadyPromise = null,
  ensureRuntimeImpl = async () => {},
  ensureHudImpl = async () => {},
} = {}) {
  const driverCode = extractSlice('let spawnHydrationAbort=null;', 'function bindWelcomeStarts');
  const stageAndFlowCode = extractSlice('let enteringWorld=false;', 'let selectedPhoneCameraFilter=');
  const schedCode = extractSlice('function scheduleTick()', 'function tick(');

  const elements = new Map([
    ['loading', createMockElement('loading', { hidden: true })],
    ['loading-text', createMockElement('loading-text')],
    ['welcome', createMockElement('welcome', { hidden: false })],
    ['start-button', createMockElement('start-button', { disabled: false })],
    ['view-setting', createMockElement('view-setting')],
    ['photo-zoom', createMockElement('photo-zoom')],
    ['photo-ratio', createMockElement('photo-ratio')],
    ['photo-npcs', createMockElement('photo-npcs')],
    ['topbar', createMockElement('topbar', { hidden: true })],
  ]);

  const $ = (id) => {
    if (id === 'loading-retry') {
      return elements.get('loading').children.find((c) => c.id === 'loading-retry') ?? null;
    }
    return elements.get(id) ?? null;
  };

  const document = {
    createElement(tag) {
      return createMockElement(tag);
    },
  };

  const stages = [];
  const bootStatuses = [];
  const toasts = [];
  const previewCalls = [];
  const restoreCalls = [];
  const cancelledRafs = [];
  const scheduledTicks = [];
  let drainCalls = 0;
  let beginFrameCalls = 0;
  let nextRafId = 100;
  let tickFrame = initialTickFrame;
  let sessionStarted = false;
  let enterWorldCalls = 0;
  let saveProgressCalls = 0;
  let albumRestoreCalls = 0;
  let welcomeWarmupCalls = 0;
  let hydrateCalls = 0;
  let worldHydrated = false;
  let storedSave = savedState ? JSON.parse(JSON.stringify(savedState)) : null;

  const session = {
    get started() { return sessionStarted; },
    start() { sessionStarted = true; },
  };

  const frameScheduler = {
    beginFrame() {
      beginFrameCalls += 1;
    },
    drainBudget(queueName) {
      if (queueName === 'chunks') {
        drainCalls += 1;
        onDrainHook?.(drainCalls);
      }
      return 1;
    },
  };

  let onDrainHook = null;

  const world = {
    getState() { return { x: -2800, y: 62, z: 90, yaw: 0, pitch: -0.12 }; },
    setWelcomePreview(enabled, opts) { previewCalls.push({ enabled, opts }); },
    setPlayerAppearance() {},
    pumpStreaming() {},
    isSpawnChunkHydrated() { return worldHydrated; },
    ensureSpawnChunkHydrated() {
      hydrateCalls += 1;
      if (worldEnsureHydratedImpl) {
        return worldEnsureHydratedImpl({
          onDrain(fn) { onDrainHook = fn; },
          markHydrated() { worldHydrated = true; },
        });
      }
      worldHydrated = true;
      return Promise.resolve(true);
    },
    restore(resume) {
      restoreCalls.push(resume);
      if (worldRestoreImpl) {
        return worldRestoreImpl(resume, {
          onDrain(fn) { onDrainHook = fn; },
          markHydrated() { worldHydrated = true; },
        });
      }
      worldHydrated = true;
      return Promise.resolve(true);
    },
    scheduleSpawnCameraWarmup() { welcomeWarmupCalls += 1; },
    restoreClock() {},
    getClockState() { return { weather: 'clear' }; },
    setCameraMode() {},
    setCameraFov() {},
  };

  const spawnHydrationCoordinator = {
    invalidate() {},
    hydrateCoalesced() { return world.ensureSpawnChunkHydrated(); },
  };

  const requestAnimationFrame = (cb) => {
    const id = nextRafId++;
    scheduledTicks.push({ id, name: cb?.name || 'anonymous' });
    if (rafFires) {
      setTimeout(() => cb(Date.now()), 4);
    }
    return id;
  };
  const cancelAnimationFrame = (id) => {
    cancelledRafs.push(id);
  };
  function tick() {}

  const wrappedStageCode = stageAndFlowCode.replace(
    'if(label)label.textContent=messageText;',
    'if(label)label.textContent=messageText;__recordStage({messageText,retry,loadingHidden:Boolean(loading?.hidden)});',
  );

  const factory = new Function(
    '$',
    'document',
    'frameScheduler',
    'session',
    'spawnHydrationCoordinator',
    'driveStartupFrames',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'tick',
    'world',
    'manifest',
    't',
    'localizedText',
    'toast',
    'activityAllowed',
    'readProgress',
    'saveProgress',
    'worldVersion',
    'queueWelcomeEntry',
    'setWelcomeBootStatus',
    'setWelcomeEntryDisabled',
    'bindEconomy',
    'releaseStaleGarageVehicles',
    'readPendingTaxiReceipt',
    'restoreAlbumProgress',
    'createJourney',
    'syncClockControls',
    'syncWeatherControls',
    'syncPhotographyOptions',
    'setPhotographyFilter',
    'setPhoneCameraFilter',
    'normalizePlayerAppearance',
    'normalizeCharacterIdentityV2',
    'loadCharacterCreatorModule',
    'showPanel',
    'resumeDestination',
    'planRoute',
    'ensureGameplayRuntime',
    'ensureGameplayHud',
    'loadGameplayModules',
    'mountV7Overlays',
    'syncAudioActivity',
    'waitFirstWorldFrame',
    'housingSpec',
    'isGaragedVehicle',
    '__recordStage',
    '__enterWorldOverride',
    '__initState',
    `
      let tickFrame = __initState.tickFrame;
      let appSuspended = false;
      let graphicsPaused = false;
      let resumingJourney = false;
      const input = null;
      const showDesktopKeyHint = () => {};
      let pendingStart = null;
      let hud = __initState.hudInitiallyReady ? { update() {} } : null;
      let bootOrchestrator = null;
      let journey = __initState.hudInitiallyReady ? { snapshot: () => ({ discoveries: {} }), exploration: {} } : null;
      let hudReadyPromise = __initState.hudReadyPromise;
      let backgroundSystemsPromise = null;
      let economyUi = true;
      let economyReady = Promise.resolve();
      let phoneEconomy = null;
      let scooterSession = { entitlement: () => ({ source: 'none' }), select: async () => {} };
      let firstSpawn = null;
      let characterCreator = null;
      let playerAppearance = null;
      let trail = null;
      let lastWalkPosition = null;
      let arrivalBanner = { reset() {} };
      let announcedDiscoveries = new Set();
      let hudIds = ['topbar'];
      let last = 0;
      let taxiReceipt = null;
      let manualTimeOrWeatherSwitch = false;
      let visited = new Set();
      let pois = [];
      let viewMode = 'third';
      ${driverCode}
      ${wrappedStageCode}
      ${schedCode}
      if (__enterWorldOverride) {
        const origEnterWorld = enterWorld;
        enterWorld = async function enterWorldProxy() {
          return __enterWorldOverride(origEnterWorld);
        };
      }
      return {
        continueJourney,
        start,
        enterWorld,
        hydrateSpawnChunkCoalesced,
        driveWithStartupFrames,
        scheduleTick,
        getState: () => ({
          tickFrame,
          resumingJourney,
          pendingStart,
          enteringWorld,
          spawnHydrationAbort,
          sessionStarted: session.started,
        }),
        setAppSuspended: (v) => { appSuspended = Boolean(v); },
      };
    `,
  );

  let hudReady = hudInitiallyReady;
  const api = factory(
    $,
    document,
    frameScheduler,
    session,
    spawnHydrationCoordinator,
    driveStartupFrames,
    requestAnimationFrame,
    cancelAnimationFrame,
    tick,
    world,
    { start: { x: -2853, z: 97 } },
    (s) => s,
    ({ zh }) => zh,
    (msg) => toasts.push(msg),
    () => true,
    () => storedSave,
    () => { saveProgressCalls += 1; },
    () => currentWorldVersion,
    () => {},
    (msg) => bootStatuses.push(msg),
    (disabled) => { elements.get('start-button').disabled = Boolean(disabled); },
    async () => {},
    async () => {},
    () => null,
    async () => { albumRestoreCalls += 1; },
    () => ({ snapshot: () => ({ discoveries: {} }), exploration: {} }),
    () => {},
    () => {},
    () => {},
    () => {},
    () => {},
    (v) => v ?? { nickname: '新市民' },
    (v) => v ?? { nickname: '新市民' },
    async () => ({ readPlayerAppearance: (v) => v }),
    () => {},
    () => null,
    async () => {},
    async () => { await ensureRuntimeImpl(); },
    async () => { await ensureHudImpl(); hudReady = true; },
    () => {},
    () => {},
    () => {},
    async () => {},
    () => null,
    () => false,
    (entry) => stages.push(entry),
    enterWorldImpl
      ? (orig) => {
          enterWorldCalls += 1;
          return enterWorldImpl(orig);
        }
      : (orig) => {
          enterWorldCalls += 1;
          return orig();
        },
    { tickFrame: initialTickFrame, hudInitiallyReady, hudReadyPromise },
  );

  return {
    api,
    elements,
    $,
    stages,
    bootStatuses,
    toasts,
    previewCalls,
    restoreCalls,
    cancelledRafs,
    scheduledTicks,
    getMetrics: () => ({
      drainCalls,
      beginFrameCalls,
      enterWorldCalls,
      saveProgressCalls,
      albumRestoreCalls,
      welcomeWarmupCalls,
      hydrateCalls,
      hudReady,
      storedSave,
    }),
  };
}

test('WP1 R7 #1: continueJourney reveals #loading synchronously before first await, updates stages, and blocks concurrent re-entry', { timeout: 3000 }, async () => {
  let resolveRestore;
  const harness = buildContinueHarness({
    initialTickFrame: 17,
    rafFires: false,
    worldRestoreImpl: (_resume, { markHydrated }) => new Promise((resolve) => {
      resolveRestore = () => {
        markHydrated();
        resolve(true);
      };
    }),
  });

  const p1 = harness.api.continueJourney();
  // Immediately after synchronous invocation (before first await):
  assert.equal(harness.elements.get('loading').hidden, false, '#loading must be visible synchronously before first await');
  assert.equal(harness.elements.get('start-button').disabled, true, '#start-button must be disabled during continue');
  assert.equal(harness.api.getState().resumingJourney, true, 'resumingJourney guard must be active immediately');
  assert.equal(harness.stages[0]?.messageText, '正在准备系统…');

  // Concurrent click while in-flight must be ignored (no second restore call)
  const p2 = harness.api.continueJourney();
  await p2;

  // Wait until world.restore is reached
  for (let i = 0; i < 20 && harness.restoreCalls.length === 0; i++) {
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.equal(harness.restoreCalls.length, 1, 'concurrent continueJourney must only call world.restore once');
  assert.ok(harness.cancelledRafs.includes(17), 'existing tickFrame must be cancelled before restore driver takes over');

  resolveRestore();
  await p1;

  const stageTexts = harness.stages.map((s) => s.messageText);
  assert.ok(stageTexts.includes('正在准备系统…'), 'must report system stage');
  assert.ok(stageTexts.includes('正在恢复存档进度…'), 'must report save restore stage');
  assert.ok(stageTexts.includes('正在加载出生街景…'), 'must report street loading stage');
  assert.ok(stageTexts.includes('正在准备街景…'), 'must report enterWorld scene stage');
  assert.equal(harness.elements.get('loading').hidden, true, '#loading must hide after enterWorld completes');
  assert.equal(harness.elements.get('welcome').hidden, true, '#welcome must hide after enterWorld completes');
  assert.equal(harness.api.getState().sessionStarted, true);
  assert.equal(harness.api.getState().resumingJourney, false);
  assert.equal(harness.api.getState().spawnHydrationAbort, null);
  assert.equal(harness.elements.get('start-button').disabled, false);
});

test('WP1 R7 #2: stalled rAF + static cover (tickFrame=0) advances world.restore via 28ms fallback timer and starts main tick loop on entry', { timeout: 3000 }, async () => {
  const harness = buildContinueHarness({
    initialTickFrame: 0, // static cover (prefers-reduced-motion: reduce) has no active tickFrame
    rafFires: false,     // rAF never fires (background tab / throttled)
    worldRestoreImpl: (_resume, { onDrain, markHydrated }) => new Promise((resolve) => {
      onDrain((count) => {
        if (count >= 2) {
          markHydrated();
          resolve(true);
        }
      });
    }),
  });

  await harness.api.continueJourney();

  const metrics = harness.getMetrics();
  assert.ok(metrics.drainCalls >= 2, '28ms fallback timer must drive chunks queue during world.restore when rAF is stalled');
  assert.ok(metrics.beginFrameCalls >= 2, 'frameScheduler.beginFrame must be driven by fallback timer');
  assert.equal(metrics.enterWorldCalls, 1);
  assert.equal(harness.api.getState().sessionStarted, true);
  assert.equal(harness.api.getState().spawnHydrationAbort, null);
  assert.ok(harness.api.getState().tickFrame >= 100, 'main tick loop must be scheduled after entering world from static cover');
  assert.equal(harness.scheduledTicks.find(frame => frame.id === harness.api.getState().tickFrame)?.name, 'tick');
});

test('WP1 R7 #3: rejected world.restore cleans up timers/state, preserves save, never calls enterWorld, and retry button re-runs continueJourney', { timeout: 3000 }, async () => {
  let attempt = 0;
  const harness = buildContinueHarness({
    initialTickFrame: 0,
    rafFires: false,
    worldRestoreImpl: (_resume, { onDrain, markHydrated }) => {
      attempt += 1;
      if (attempt === 1) {
        return new Promise((_resolve, reject) => {
          onDrain(() => reject(new Error('chunk-io-timeout')));
        });
      }
      return new Promise((resolve) => {
        onDrain(() => {
          markHydrated();
          resolve(true);
        });
      });
    },
  });

  await harness.api.continueJourney();

  assert.equal(harness.getMetrics().enterWorldCalls, 0, 'failed restore must never skip to enterWorld()');
  assert.equal(harness.api.getState().sessionStarted, false);
  assert.equal(harness.api.getState().resumingJourney, false);
  assert.equal(harness.api.getState().spawnHydrationAbort, null, 'abort handle must be cleaned up on rejection');
  assert.equal(harness.elements.get('start-button').disabled, false, 'start button must be re-enabled on failure');
  assert.equal(harness.elements.get('loading').hidden, false, '#loading must stay visible with retry action');
  assert.ok(harness.getMetrics().storedSave !== null, 'failed restore must never wipe saved progress');
  assert.equal(harness.previewCalls.at(-1)?.enabled, true, 'welcome preview must be restored on failure');

  const retryBtn = harness.$('loading-retry');
  assert.ok(retryBtn, 'actionable #loading-retry button must be rendered on failure');

  // Trigger retry via the button onclick and wait for completion
  retryBtn.onclick();
  for (let i = 0; i < 40 && !harness.elements.get('loading').hidden; i++) {
    await new Promise((r) => setTimeout(r, 15));
  }

  assert.equal(attempt, 2, 'retry button must re-run continueJourney and call world.restore again');
  assert.equal(harness.getMetrics().enterWorldCalls, 1, 'enterWorld must be called only after retry succeeds');
  assert.equal(harness.api.getState().sessionStarted, true);
  assert.equal(harness.elements.get('loading').hidden, true);
  assert.equal(harness.$('loading-retry'), null, 'retry button must be removed after retry starts');
});

test('WP1 R7 #4: version-changed save falls back to safeStart with 28ms driver and preserves progress', { timeout: 3000 }, async () => {
  let restoreAttempt = 0;
  const harness = buildContinueHarness({
    currentWorldVersion: 'v2-new',
    initialTickFrame: 0,
    rafFires: false,
    worldRestoreImpl: (_resume, { onDrain, markHydrated }) => {
      restoreAttempt += 1;
      return new Promise((resolve) => {
        onDrain(() => {
          if (restoreAttempt === 1) {
            resolve(false); // manifest.start fails, triggers safeStart fallback
          } else {
            markHydrated();
            resolve(true);
          }
        });
      });
    },
  });

  await harness.api.continueJourney();

  assert.equal(harness.restoreCalls.length, 2, 'version-changed save must attempt manifest.start then safeStart');
  assert.equal(harness.restoreCalls[0].x, -2853, 'first restore uses manifest.start.x');
  assert.equal(harness.restoreCalls[1].x, -2800, 'fallback restore uses safeStart.x');
  assert.equal(harness.restoreCalls[1].y, 62, 'fallback restore uses safeStart.y');
  assert.ok(harness.toasts.some((msg) => msg.includes('地图已更新')), 'must notify player about safe start fallback');
  assert.equal(harness.api.getState().sessionStarted, true);
  assert.equal(harness.getMetrics().albumRestoreCalls, 1, 'album progress must still be restored');
});

test('WP1 R7 #5: missing save falls back to start() and new-save path hydrates via 28ms driver', { timeout: 3000 }, async () => {
  const harness = buildContinueHarness({
    savedState: null,
    initialTickFrame: 0,
    rafFires: false,
    worldEnsureHydratedImpl: ({ onDrain, markHydrated }) => new Promise((resolve) => {
      onDrain(() => {
        markHydrated();
        resolve(true);
      });
    }),
  });

  await harness.api.continueJourney();

  assert.equal(harness.restoreCalls.length, 0, 'missing save must not call world.restore');
  assert.equal(harness.getMetrics().hydrateCalls, 1, 'new-save start() must hydrate spawn chunk');
  assert.ok(harness.getMetrics().drainCalls >= 1, 'new-save hydration must be driven by 28ms fallback timer');
  assert.equal(harness.getMetrics().enterWorldCalls, 1);
  assert.equal(harness.getMetrics().saveProgressCalls, 1);
  assert.equal(harness.api.getState().sessionStarted, true);
});

test('WP1 R7 #6: app.mjs shared-ride onRefresh passes incrementing refreshSeq only on explicit user refresh', () => {
  const block = extractSlice("if(appId==='shared-ride'){", "if(appId==='taxi'){");
  assert.match(block, /let sharedRideRefreshSeq=0;/);
  assert.match(block, /const renderSharedRide=\(refreshSeq=0,expectedToken=\+\+sharedRideQueryToken\)=>\{/);
  assert.match(block, /\brefreshSeq,/);
  assert.match(block, /onRefresh:\(\)=>\{if\(!current\(\)\)return;clearSharedRideMeterTimer\(\);renderSharedRide\(\+\+sharedRideRefreshSeq,\+\+sharedRideQueryToken\);\}/);
  assert.match(block, /renderSharedRide\(\);\s*return;/);
});

test('WP1 R7 #7: version-changed save with both manifest.start and safeStart returning false blocks enterWorld, keeps save, and retries cleanly', { timeout: 3000 }, async () => {
  let restoreAttempt = 0;
  const harness = buildContinueHarness({
    currentWorldVersion: 'v2-new',
    initialTickFrame: 0,
    rafFires: false,
    worldRestoreImpl: (_resume, { onDrain, markHydrated }) => {
      restoreAttempt += 1;
      return new Promise((resolve) => {
        onDrain(() => {
          if (restoreAttempt <= 2) {
            resolve(false);
          } else {
            markHydrated();
            resolve(true);
          }
        });
      });
    },
  });

  await harness.api.continueJourney();

  assert.equal(harness.restoreCalls.length, 2, 'must try manifest.start and safeStart once each');
  assert.equal(harness.getMetrics().enterWorldCalls, 0, 'double false restore must never call enterWorld()');
  assert.equal(harness.api.getState().sessionStarted, false, 'sessionStarted must remain false');
  assert.equal(harness.api.getState().resumingJourney, false, 'resumingJourney guard must reset');
  assert.equal(harness.api.getState().spawnHydrationAbort, null, 'driver must be stopped');
  assert.ok(harness.getMetrics().storedSave !== null, 'original save must be preserved');
  assert.equal(harness.previewCalls.at(-1)?.enabled, true, 'welcome preview must be restored');
  assert.equal(harness.elements.get('loading').hidden, false, '#loading must stay visible with retry');
  assert.equal(harness.elements.get('start-button').disabled, false, 'start button must be re-enabled');
  assert.ok(!harness.toasts.some((msg) => msg.includes('已保留生活进度并返回安全起点')), 'must not claim safe start succeeded');

  const retryBtn = harness.$('loading-retry');
  assert.ok(retryBtn, 'actionable #loading-retry button must be shown');

  retryBtn.onclick();
  for (let i = 0; i < 40 && !harness.elements.get('loading').hidden; i++) {
    await new Promise((r) => setTimeout(r, 15));
  }

  assert.equal(restoreAttempt, 3, 'clicking retry must re-run continueJourney and restore again');
  assert.equal(harness.getMetrics().enterWorldCalls, 1, 'enterWorld must run once retry succeeds');
  assert.equal(harness.api.getState().sessionStarted, true, 'sessionStarted must become true after retry');
  assert.equal(harness.elements.get('loading').hidden, true);
});

test('WP1 R7 #8: superseded driveWithStartupFrames settling late never clears takeover driver or triggers scheduleTick', async () => {
  const harness = buildContinueHarness({
    initialTickFrame: 17,
    rafFires: false,
  });

  let resolveFirst;
  let resolveSecond;
  const p1 = new Promise((resolve) => { resolveFirst = resolve; });
  const p2 = new Promise((resolve) => { resolveSecond = resolve; });

  const d1 = harness.api.driveWithStartupFrames(p1, { targetKey: 'spawn' });
  const firstAbort = harness.api.getState().spawnHydrationAbort;
  assert.ok(firstAbort, 'first driver must install abort controller');

  const d2 = harness.api.driveWithStartupFrames(p2, { targetKey: 'restore', takeover: true });
  const secondAbort = harness.api.getState().spawnHydrationAbort;
  assert.ok(secondAbort && secondAbort !== firstAbort, 'takeover must install a new abort controller');
  assert.equal(firstAbort.signal.aborted, true, 'first abort controller must be aborted on takeover');

  // Settle superseded first promise while second driver is still active
  resolveFirst(true);
  await d1;

  assert.strictEqual(harness.api.getState().spawnHydrationAbort, secondAbort, 'late first finally must not clear takeover controller');
  assert.equal(harness.api.getState().tickFrame, 0, 'late first finally must not resume tickFrame during takeover');
  assert.ok(!harness.scheduledTicks.some((entry) => entry.name === 'tick'), 'late first finally must not call scheduleTick()');

  // Now complete second driver and verify normal cleanup
  resolveSecond(true);
  await d2;
  assert.equal(harness.api.getState().spawnHydrationAbort, null, 'second driver must clear its own controller on completion');
  assert.ok(harness.api.getState().tickFrame >= 100, 'takeover driver must inherit hadTickFrame responsibility and restore scheduleTick');
});

test('WP1 R7 #9: takeover driver settling BEFORE superseded driver transfers hadTickFrame cleanly and superseded driver never triggers scheduleTick', async () => {
  // Case A: takeover driver finishes first while unsuspended -> inherits hadTickFrame and restores tick once;
  // late superseded driver settling afterwards must never schedule another tick.
  const normalHarness = buildContinueHarness({
    initialTickFrame: 17,
    rafFires: false,
  });

  let resolveFirstA;
  let resolveSecondA;
  const d1A = normalHarness.api.driveWithStartupFrames(
    new Promise((resolve) => { resolveFirstA = resolve; }),
    { targetKey: 'spawn' },
  );
  const d2A = normalHarness.api.driveWithStartupFrames(
    new Promise((resolve) => { resolveSecondA = resolve; }),
    { targetKey: 'restore', takeover: true },
  );

  resolveSecondA(true);
  await d2A;
  assert.equal(normalHarness.api.getState().spawnHydrationAbort, null, 'takeover driver clears active abort on completion');
  assert.ok(normalHarness.api.getState().tickFrame >= 100, 'takeover driver must restore scheduleTick via inherited hadTickFrame');
  const tickCountAfterSecondA = normalHarness.scheduledTicks.filter((e) => e.name === 'tick').length;
  assert.equal(tickCountAfterSecondA, 1, 'takeover driver should schedule tick exactly once');

  resolveFirstA(true);
  await d1A;
  assert.equal(
    normalHarness.scheduledTicks.filter((e) => e.name === 'tick').length,
    1,
    'superseded driver settling after takeover driver must not trigger scheduleTick',
  );

  // Case B: takeover driver finishes first while appSuspended=true (so tickFrame stays 0 and spawnHydrationAbort becomes null),
  // then appSuspended returns to false before superseded driver settles -> superseded driver must STILL not trigger scheduleTick.
  const suspendedHarness = buildContinueHarness({
    initialTickFrame: 23,
    rafFires: false,
  });

  let resolveFirstB;
  let resolveSecondB;
  const d1B = suspendedHarness.api.driveWithStartupFrames(
    new Promise((resolve) => { resolveFirstB = resolve; }),
    { targetKey: 'spawn' },
  );
  const d2B = suspendedHarness.api.driveWithStartupFrames(
    new Promise((resolve) => { resolveSecondB = resolve; }),
    { targetKey: 'restore', takeover: true },
  );

  suspendedHarness.api.setAppSuspended(true);
  resolveSecondB(true);
  await d2B;
  assert.equal(suspendedHarness.api.getState().spawnHydrationAbort, null, 'takeover driver clears active abort even when suspended');
  assert.equal(suspendedHarness.api.getState().tickFrame, 0, 'takeover driver must not schedule tick while suspended');
  assert.equal(suspendedHarness.scheduledTicks.filter((e) => e.name === 'tick').length, 0);

  suspendedHarness.api.setAppSuspended(false);
  resolveFirstB(true);
  await d1B;
  assert.equal(suspendedHarness.api.getState().tickFrame, 0, 'superseded driver settling late after abort cleared must not schedule tick');
  assert.equal(
    suspendedHarness.scheduledTicks.filter((e) => e.name === 'tick').length,
    0,
    'superseded driver must never call scheduleTick when !spawnHydrationAbort',
  );
});
