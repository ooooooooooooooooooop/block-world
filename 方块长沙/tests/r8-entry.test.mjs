import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createChunkPipeline } from '../src/chunk-pipeline.mjs';
import { createFrameBudgetScheduler } from '../src/frame-budget.mjs';
import { createResourceRegistry } from '../src/frame-metrics.mjs';
import { createDestinationReadiness } from '../src/destination-readiness.mjs';
import { createSpawnHydrationCoordinator } from '../src/spawn-hydration-coordinator.mjs';
import { driveStartupFrames } from '../src/startup-scheduler.mjs';

const appSource = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
const worldSource = readFileSync(new URL('../src/world.mjs', import.meta.url), 'utf8');

function extractSlice(startMarker, endMarker) {
  const start = appSource.indexOf(startMarker);
  assert.ok(start >= 0, `missing start marker: ${startMarker}`);
  const end = appSource.indexOf(endMarker, start);
  assert.ok(end > start, `missing end marker: ${endMarker}`);
  return appSource.slice(start, end);
}

function makeChunkPayload(key) {
  return {
    key,
    terrain: { resolution: 2, size: 10, heights: [0, 0, 0, 0] },
    buildings: [],
    roads: [],
  };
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

function buildStartHarness({
  firstSpawn = null,
  home = null,
  leaseResult = { ok: true, snapshot: { homeSpawnId: home?.id ?? null } },
  restoreHomeImpl = async () => true,
  quickTravelImpl = async () => ({ ok: true, reason: null, anchorId: firstSpawn?.target?.anchorId ?? 'anchor' }),
  ensureHydratedImpl = async () => true,
  rafFires = false,
  stallTimeoutMs = null,
} = {}) {
  const driverCode = extractSlice('let spawnHydrationAbort=null;', 'function bindWelcomeStarts');
  const stageAndFlowCode = extractSlice('let enteringWorld=false;', 'let selectedPhoneCameraFilter=');
  const schedCode = extractSlice('function scheduleTick()', 'function tick(');

  const elements = new Map([
    ['loading', createMockElement('loading', { hidden: true })],
    ['loading-text', createMockElement('loading-text')],
    ['welcome', createMockElement('welcome', { hidden: false })],
    ['start-button', createMockElement('start-button', { disabled: false })],
    ['topbar', createMockElement('topbar', { hidden: true })],
  ]);

  const $ = (id) => {
    if (id === 'loading-retry') {
      return elements.get('loading').children.find((c) => c.id === 'loading-retry') ?? null;
    }
    return elements.get(id) ?? null;
  };
  const document = { createElement: (tag) => createMockElement(tag) };

  const stages = [];
  const toasts = [];
  const previewCalls = [];
  const prefetchCalls = [];
  const quickTravelCalls = [];
  const restoreHomeCalls = [];
  let leaseCalls = 0;
  let drainCalls = 0;
  let enterWorldCalls = 0;
  let saveProgressCalls = 0;
  let sessionStarted = false;
  let worldHydrated = false;
  let onDrainHook = null;

  const session = {
    get started() { return sessionStarted; },
    start() { sessionStarted = true; },
  };

  const frameScheduler = {
    beginFrame() {},
    drainBudget(queueName) {
      if (queueName === 'chunks') {
        drainCalls += 1;
        onDrainHook?.(drainCalls);
      }
      return 1;
    },
  };

  const world = {
    getState() { return { x: -4000, y: 60, z: 50, yaw: 0, pitch: -0.1 }; },
    setWelcomePreview(enabled, opts) { previewCalls.push({ enabled, opts }); },
    setPlayerAppearance() {},
    pumpStreaming() {},
    prefetchChunk(key, opts) {
      prefetchCalls.push({ key, opts });
      return Promise.resolve({ key });
    },
    isSpawnChunkHydrated() { return worldHydrated; },
    ensureSpawnChunkHydrated() {
      return ensureHydratedImpl({
        onDrain(fn) { onDrainHook = fn; },
        markHydrated() { worldHydrated = true; },
      });
    },
    quickTravelTo(params) {
      quickTravelCalls.push(params);
      return quickTravelImpl(params, {
        onDrain(fn) { onDrainHook = fn; },
        markHydrated() { worldHydrated = true; },
      });
    },
    restoreHomeSpawn(homeId) {
      restoreHomeCalls.push(homeId);
      return restoreHomeImpl(homeId, {
        onDrain(fn) { onDrainHook = fn; },
        markHydrated() { worldHydrated = true; },
      });
    },
    scheduleSpawnCameraWarmup() {},
  };

  const spawnHydrationCoordinator = createSpawnHydrationCoordinator({
    getWorld: () => world,
  });

  const scooterSession = {
    async commit(fn) {
      leaseCalls += 1;
      fn({ refreshHousingLeases: () => {} });
      return typeof leaseResult === 'function' ? leaseResult(leaseCalls) : leaseResult;
    },
    entitlement: () => ({ source: 'none' }),
    select: async () => {},
  };

  let nextRaf = 1;
  const requestAnimationFrame = (cb) => {
    const id = nextRaf++;
    if (rafFires) setTimeout(() => cb(Date.now()), 4);
    return id;
  };
  const cancelAnimationFrame = () => {};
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
    'scooterSession',
    '__recordStage',
    '__onEnterWorld',
    '__init',
    `
      let tickFrame = 0;
      let appSuspended = false;
      let graphicsPaused = false;
      let resumingJourney = false;
      let pendingStart = null;
      let hud = { update() {} };
      let journey = { snapshot: () => ({ discoveries: {} }), exploration: {} };
      let hudReadyPromise = null;
      let backgroundSystemsPromise = null;
      let economyUi = true;
      let economyReady = Promise.resolve();
      let phoneEconomy = __init.home ? { homeSpawnId: __init.home.id } : null;
      let firstSpawn = __init.firstSpawn;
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
      function invalidateSpawnHydration(){ return spawnHydrationCoordinator.invalidate(); }
      ${driverCode}
      if (Number.isFinite(__init.stallTimeoutMs)) entryStallTimeoutMs = __init.stallTimeoutMs;
      ${wrappedStageCode}
      ${schedCode}
      const origEnter = enterWorld;
      enterWorld = async function enterWorldSpy() {
        __onEnterWorld();
        return origEnter();
      };
      return {
        start,
        enterWorld,
        setFirstSpawn: (next) => { firstSpawn = next; invalidateEntryPrewarm(); },
        setAppSuspended: (v) => { appSuspended = Boolean(v); },
        getState: () => ({
          sessionStarted: session.started,
          startingWorld,
          resumingJourney,
          entryAttemptGen,
          spawnHydrationAbort,
          timing: activeEntryTiming,
        }),
      };
    `,
  );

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
    () => null,
    () => { saveProgressCalls += 1; },
    () => 'v1',
    () => {},
    () => {},
    (disabled) => { elements.get('start-button').disabled = Boolean(disabled); },
    async () => {},
    async () => {},
    () => null,
    async () => {},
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
    async () => {},
    async () => {},
    () => {},
    () => {},
    () => {},
    async () => {},
    (id) => (home && home.id === id ? home : null),
    () => false,
    scooterSession,
    (s) => stages.push(s),
    () => { enterWorldCalls += 1; },
    { firstSpawn, home, stallTimeoutMs },
  );

  return {
    api,
    $,
    elements,
    stages,
    toasts,
    previewCalls,
    prefetchCalls,
    quickTravelCalls,
    restoreHomeCalls,
    getMetrics: () => ({
      leaseCalls,
      drainCalls,
      enterWorldCalls,
      saveProgressCalls,
    }),
  };
}

test('R8 WP-A #1: chunk-pipeline 原地升优先级，已排队同 key 收到 explicit 后越过低优块优先完成', async () => {
  let nowMs = 0;
  const scheduler = createFrameBudgetScheduler({ now: () => nowMs });
  const resourceRegistry = createResourceRegistry();
  const publishedOrder = [];
  let allowStartLow = false;

  const pipeline = createChunkPipeline({
    scheduler,
    resourceRegistry,
    useWorker: false,
    sliceTargetMs: 0.5,
    canStart: (_key, priority) => priority === 'explicit' || priority === 'underfoot' || allowStartLow,
    stageSteps: [
      ({ key, staged }) => {
        staged.key = key;
        return 'done';
      },
    ],
    onPublish: (key, staged) => {
      publishedOrder.push(key);
      return staged;
    },
  });

  try {
    const lowA = pipeline.requestChunk('-9_9', makeChunkPayload('-9_9'), { priority: 'prefetch' });
    const targetPozi = pipeline.requestChunk('-4_0', makeChunkPayload('-4_0'), { priority: 'prefetch' });
    assert.equal(pipeline.getPendingPriority('-4_0'), 'prefetch');

    // 同 key 收到 explicit 提权：复用同一 Promise 并原地升为 explicit
    const promoted = pipeline.requestChunk('-4_0', makeChunkPayload('-4_0'), { explicit: true });
    assert.strictEqual(promoted, targetPozi, '同 key 提权必须复用同一 Promise');
    assert.equal(pipeline.getPendingPriority('-4_0'), 'explicit');
    assert.equal(pipeline.priorityPromotions, 1);

    // 即使低优块仍被 canStart 拦住，已提权的 -4_0 必须立即推进并发布
    for (let i = 0; i < 12; i++) {
      nowMs += 16;
      scheduler.beginFrame(nowMs);
      scheduler.drainBudget('chunks', { budgetMs: 8 });
    }
    const poziResult = await promoted;
    assert.deepEqual(poziResult, { key: '-4_0' });
    assert.deepEqual(publishedOrder, ['-4_0'], '提权后的显式出生块必须先于低优块完成');

    // 放开低优块后，-9_9 也正常完成
    allowStartLow = true;
    for (let i = 0; i < 12; i++) {
      nowMs += 16;
      scheduler.beginFrame(nowMs);
      scheduler.drainBudget('chunks', { budgetMs: 8 });
    }
    assert.deepEqual(await lowA, { key: '-9_9' });
    assert.deepEqual(publishedOrder, ['-4_0', '-9_9']);
  } finally {
    await pipeline.dispose();
  }
});

test('R8 WP-A #2: chunk-pipeline 限制后台低优块与显式出生块竞争，按 deadline 切片且防饥饿', async () => {
  let nowMs = 0;
  const scheduler = createFrameBudgetScheduler({ now: () => nowMs });
  const resourceRegistry = createResourceRegistry();
  const stageLog = [];
  let urgentStepsLeft = 6;
  let deadlineRespected = true;

  const pipeline = createChunkPipeline({
    scheduler,
    resourceRegistry,
    useWorker: false,
    sliceTargetMs: 0.5,
    maxStarveYields: 3,
    stageSteps: [
      ({ key, staged, deadline, sliceDeadline, defer }) => {
        if (sliceDeadline > deadline + 1e-6) deadlineRespected = false;
        stageLog.push(key);
        staged.key = key;
        if (key === '-4_0' && urgentStepsLeft > 0) {
          urgentStepsLeft -= 1;
          // 模拟紧急块每帧消耗完自身切片后让出到下一帧，此时同帧剩余预算轮到后台块
          defer();
          return 'continue';
        }
        return 'done';
      },
    ],
    onPublish: (_key, staged) => staged,
  });

  try {
    const bgPromise = pipeline.requestChunk('-8_8', makeChunkPayload('-8_8'), { priority: 'prefetch' });
    // 先把后台块推到 staging 状态
    nowMs += 16;
    scheduler.beginFrame(nowMs);
    scheduler.drainBudget('chunks', { budgetMs: 0.2 });

    // 随后紧急出生块到达
    const urgentPromise = pipeline.requestChunk('-4_0', makeChunkPayload('-4_0'), { priority: 'explicit' });

    for (let i = 0; i < 30; i++) {
      nowMs += 16;
      scheduler.beginFrame(nowMs);
      scheduler.drainBudget('chunks', { budgetMs: 2 });
    }

    const [urgentRes, bgRes] = await Promise.all([urgentPromise, bgPromise]);
    assert.deepEqual(urgentRes, { key: '-4_0' });
    assert.deepEqual(bgRes, { key: '-8_8' }, '后台块在防饥饿机制下必须最终完成');
    assert.equal(deadlineRespected, true, '所有切片的 sliceDeadline 绝不可超过 ctx.deadline');
    assert.ok(pipeline.backgroundYields >= 3, '后台块应在紧急块活跃期间让出预算');
    assert.ok(stageLog.filter((k) => k === '-4_0').length >= 6);
  } finally {
    await pipeline.dispose();
  }
});

test('R8 WP-A #3: app.mjs 消费 restoreHomeSpawn 返回 false/reject 与租约失败，绝不静默落错点且可原地重试', async () => {
  // 3a: restoreHomeSpawn 返回 false -> 中止进入、不落默认点、提供重试，重试成功进入
  {
    let attempt = 0;
    const h = buildStartHarness({
      home: { id: 'pozi-apt', name: '坡子街公寓', expectedChunk: '-4_0' },
      restoreHomeImpl: async (_homeId, { markHydrated }) => {
        attempt += 1;
        if (attempt === 1) return false;
        markHydrated();
        return true;
      },
    });

    await h.api.start();
    assert.equal(h.getMetrics().enterWorldCalls, 0, 'restoreHomeSpawn 返回 false 时绝不可静默进入默认出生点');
    assert.equal(h.getMetrics().leaseCalls, 1, '首次尝试仅刷新一次租约');
    assert.equal(h.api.getState().sessionStarted, false);
    assert.equal(h.previewCalls.at(-1)?.enabled, true, '失败后必须恢复欢迎预览');
    const retryBtn = h.$('loading-retry');
    assert.ok(retryBtn, '必须展示原地重试按钮');
    assert.match(h.$('loading-text').textContent, /坡子街公寓/);

    // 点击原地重试按钮 -> 第二次成功进入
    retryBtn.onclick();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(h.getMetrics().enterWorldCalls, 1, '重试成功后应进入世界');
    assert.equal(h.api.getState().sessionStarted, true);
  }

  // 3b: restoreHomeSpawn 抛错（reject）-> 安全收尾不落错点
  {
    const h = buildStartHarness({
      home: { id: 'pozi-apt', name: '坡子街公寓', expectedChunk: '-4_0' },
      restoreHomeImpl: async () => { throw new Error('chunk-decode-timeout'); },
    });
    await h.api.start();
    assert.equal(h.getMetrics().enterWorldCalls, 0);
    assert.ok(h.$('loading-retry'), 'reject 后必须提供原地重试按钮');
    assert.equal(h.api.getState().timing.outcome, 'failed');
    assert.equal(h.api.getState().timing.failureReason, 'chunk-decode-timeout');
  }

  // 3c: refreshHousingLeases 返回 ok:false -> 不调用 restoreHomeSpawn，不静默落错点
  {
    const h = buildStartHarness({
      home: { id: 'pozi-apt', name: '坡子街公寓', expectedChunk: '-4_0' },
      leaseResult: { ok: false, code: 'lease-network-error' },
    });
    await h.api.start();
    assert.equal(h.restoreHomeCalls.length, 0, '租约刷新失败时不应调用 restoreHomeSpawn');
    assert.equal(h.getMetrics().enterWorldCalls, 0);
    assert.ok(h.$('loading-retry'));
  }
});

test('R8 WP-A #4: 非默认出生点（坡子街）经 28ms 驱动推进、单点提权预热、展示真实地点阶段并记录阶段计时', async () => {
  const poziPreset = {
    id: 'pozi',
    name: { zh: '坡子街', en: 'Pozi Street' },
    target: { kind: 'anchor', poiId: 'cs-prd-713a4d0628', anchorId: 'old-town:cs-prd-713a4d0628:arrival' },
    expectedChunk: '-4_0',
  };

  let resolveTravel;
  const h = buildStartHarness({
    firstSpawn: poziPreset,
    rafFires: false, // 模拟 rAF 暂停/节流，验证 28ms 兜底驱动能推进 quickTravelTo
    quickTravelImpl: (_params, { onDrain, markHydrated }) => new Promise((resolve) => {
      onDrain((count) => {
        if (count >= 2) {
          markHydrated();
          resolve({ ok: true, reason: null, anchorId: poziPreset.target.anchorId });
        }
      });
      resolveTravel = resolve;
    }),
  });

  // 同时触发重复点击（二次 start()），验证并发防重入
  const p1 = h.api.start();
  const p2 = h.api.start();
  await Promise.all([p1, p2]);
  assert.ok(resolveTravel);

  assert.equal(h.quickTravelCalls.length, 1, '重复点击 start() 绝不可触发两次 quickTravelTo');
  assert.deepEqual(h.prefetchCalls, [{ key: '-4_0', opts: { priority: 'explicit' } }], '离开欢迎态后只为单个最新选中点发起 explicit 预热');
  assert.ok(h.getMetrics().drainCalls >= 2, '坡子街 quickTravelTo 必须由 28ms 启动帧驱动推进');
  assert.equal(h.getMetrics().enterWorldCalls, 1);
  assert.ok(h.stages.some((s) => s.messageText.includes('坡子街') && s.messageText.includes('加载出生街景')), 'loading-text 必须展示真实目标地点与阶段');

  const timing = h.api.getState().timing;
  assert.equal(timing.outcome, 'ok');
  assert.equal(timing.targetLabel, '坡子街');
  assert.equal(timing.targetChunkKey, '-4_0');
  assert.ok(Number.isFinite(timing.stages.travelMs));
  assert.ok(Number.isFinite(timing.totalMs));
});

test('R8 WP-A #5: 切后台挂起安全收尾并可原地重试，且欢迎态 enterSinglePlayer 严守零懒块契约', async () => {
  // 5a: 切后台挂起后收尾并提供重试，切回前台点击重试成功进入
  const dufuPreset = {
    id: 'dufu',
    name: { zh: '杜甫江阁东广场', en: 'Dufu Pavilion East Plaza' },
    target: { kind: 'anchor', poiId: 'cs-prd-8fd28c3acb', anchorId: 'xiangjiang-night:cs-prd-8fd28c3acb:arrival' },
    expectedChunk: '-4_1',
  };
  let callCount = 0;
  const h = buildStartHarness({
    firstSpawn: dufuPreset,
    quickTravelImpl: async (_params, { markHydrated }) => {
      callCount += 1;
      if (callCount === 1) {
        h.api.setAppSuspended(true);
        return { ok: true, reason: null, anchorId: dufuPreset.target.anchorId };
      }
      markHydrated();
      return { ok: true, reason: null, anchorId: dufuPreset.target.anchorId };
    },
  });

  await h.api.start();
  assert.equal(h.getMetrics().enterWorldCalls, 0, '切后台挂起时必须中止进入并等待重试');
  assert.equal(h.api.getState().timing.outcome, 'suspended');
  const retryBtn = h.$('loading-retry');
  assert.ok(retryBtn);

  // 回到前台并点击原地重试
  h.api.setAppSuspended(false);
  retryBtn.onclick();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(h.getMetrics().enterWorldCalls, 1, '切回前台点击重试后必须成功进入');

  // 5b: V3.4 契约：enterSinglePlayer 打开捏人面板时绝不在欢迎态提前调用 hydrateSpawnChunkCoalesced
  const enterSingleSlice = extractSlice('function enterSinglePlayer(){', 'const button=$(\'start-button\');');
  assert.equal(enterSingleSlice.includes('hydrateSpawnChunkCoalesced'), false, '欢迎/捏人态绝不可预取懒块');
});

test('R8 WP-A #6: restoreHomeSpawn 永久 pending 超时后释放 startingWorld、展示 #loading-retry 且点击重试可成功进入世界', async () => {
  let attempt = 0;
  const h = buildStartHarness({
    home: { id: 'pozi-apt', name: '坡子街公寓', expectedChunk: '-4_0' },
    stallTimeoutMs: 45,
    restoreHomeImpl: (_homeId, { markHydrated }) => {
      attempt += 1;
      if (attempt === 1) return new Promise(() => {});
      markHydrated();
      return Promise.resolve(true);
    },
  });

  const genBefore = h.api.getState().entryAttemptGen;
  await h.api.start();

  assert.equal(h.api.getState().startingWorld, false, '超时退出后必须立即释放 startingWorld 锁');
  assert.equal(h.api.getState().resumingJourney, false, '超时退出后必须释放 resumingJourney 锁');
  assert.equal(h.api.getState().spawnHydrationAbort, null, '超时退出后必须清理驱动 AbortController');
  assert.equal(h.api.getState().sessionStarted, false, '超时退出后不可静默进入世界');
  assert.equal(h.getMetrics().enterWorldCalls, 0, '超时退出后不可调用 enterWorld');
  assert.ok(h.api.getState().entryAttemptGen > genBefore + 1, '超时退出后必须递进/失效旧代 entryAttemptGen');
  assert.equal(h.previewCalls.at(-1)?.enabled, true, '超时退出后必须恢复欢迎预览');
  assert.equal(h.api.getState().timing.outcome, 'failed');
  assert.equal(h.api.getState().timing.failureReason, 'entry-stall-timeout');

  const retryBtn = h.$('loading-retry');
  assert.ok(retryBtn, '超时退出后必须展示 #loading-retry 原地重试按钮');

  // 点击原地重试按钮 -> 重新调用 start() 并成功进入世界
  retryBtn.onclick();
  await new Promise((r) => setTimeout(r, 60));

  assert.equal(h.restoreHomeCalls.length, 2, '点击重试后必须重新调用 restoreHomeSpawn');
  assert.equal(h.api.getState().startingWorld, false);
  assert.equal(h.api.getState().sessionStarted, true, '重试成功后必须进入世界');
  assert.equal(h.getMetrics().enterWorldCalls, 1, '重试成功后 enterWorld 应仅调用一次');
  assert.equal(h.api.getState().timing.outcome, 'ok');
});

test('R8 WP-A #7: 旧挂起 restoreHomeSpawn Promise 在重试开始/完成后迟到 resolve，被代际守卫忽略且不污染新状态', async () => {
  let attempt = 0;
  let resolveStaleHome = null;
  let resolveRetryHome = null;

  const h = buildStartHarness({
    home: { id: 'pozi-apt', name: '坡子街公寓', expectedChunk: '-4_0' },
    stallTimeoutMs: 45,
    restoreHomeImpl: (_homeId, { markHydrated }) => {
      attempt += 1;
      if (attempt === 1) {
        return new Promise((resolve) => {
          resolveStaleHome = resolve;
        });
      }
      return new Promise((resolve) => {
        resolveRetryHome = () => {
          markHydrated();
          resolve(true);
        };
      });
    },
  });

  await h.api.start();
  assert.equal(typeof resolveStaleHome, 'function');
  assert.equal(h.api.getState().startingWorld, false);
  const staleInvalidatedGen = h.api.getState().entryAttemptGen;
  const retryBtn = h.$('loading-retry');
  assert.ok(retryBtn, '首次挂起超时后应展示重试按钮');

  // 触发重试，并在重试进行中让旧的挂起 Promise 迟到 resolve
  retryBtn.onclick();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(h.restoreHomeCalls.length, 2, '重试应已发起第二次 restoreHomeSpawn');
  assert.ok(h.api.getState().entryAttemptGen > staleInvalidatedGen, '重试必须分配更新的 entryAttemptGen');

  resolveStaleHome(true);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(h.getMetrics().enterWorldCalls, 0, '旧请求在重试进行中迟到 resolve 绝不可提前触发 enterWorld');
  assert.equal(h.api.getState().sessionStarted, false);

  // 完成重试并进入世界
  resolveRetryHome();
  await new Promise((r) => setTimeout(r, 50));

  assert.equal(h.api.getState().sessionStarted, true);
  assert.equal(h.getMetrics().enterWorldCalls, 1, '重试成功后 enterWorld 仅应触发一次');
  assert.equal(h.getMetrics().saveProgressCalls, 1, 'saveProgress 仅应触发一次');
  assert.equal(h.api.getState().timing.outcome, 'ok');
  assert.equal(h.elements.get('loading').hidden, true, '成功后 loading 遮罩应隐藏');
  assert.equal(h.elements.get('welcome').hidden, true, '成功后 welcome 面板应隐藏');
});

test('R8.1 回归 #8: quickTravelTo 经 destinationReadiness(includeDeparture:false) 只加载目标块，绝不阻塞在未加载的默认起点块', async () => {
  const loadedKeys = [];
  const gate = createDestinationReadiness({
    limit: 4,
    initialKeys: (_poi, { includeDeparture = true } = {}) =>
      includeDeparture ? ['-3_0', '-4_0'] : ['-4_0'],
    dependentKeys: () => [],
    load: async (key) => {
      loadedKeys.push(key);
      return { key };
    },
    evict: () => {},
  });

  // 1. 快速传送（includeDeparture: false）不得请求默认起点 -3_0
  await gate.run({ id: 'pozi' }, async () => {
    assert.equal(gate.isPinned('-4_0'), true, '目标分块 -4_0 必须在传送期间保持 pin');
    assert.equal(gate.isPinned('-3_0'), false, '默认起点 -3_0 在快速传送期间绝不可被 pin');
    return { ok: true };
  }, { includeDeparture: false });
  assert.deepEqual(loadedKeys, ['-4_0'], 'quickTravelTo 仅应加载目标落点分块 -4_0');

  // 2. 步行寻路（默认 includeDeparture: true）保留出发点 -3_0
  loadedKeys.length = 0;
  await gate.run({ id: 'pozi' }, async () => ({ reachable: true }));
  assert.deepEqual(loadedKeys, ['-3_0', '-4_0'], '步行寻路必须保留出发点与目的地双端分块');

  // 3. 源码契约：world.mjs quickTravelTo 必须显式传入 includeDeparture:false
  const qtStart = worldSource.indexOf('async function quickTravelTo(');
  const qtEnd = worldSource.indexOf('async function restore(', qtStart);
  assert.ok(qtStart >= 0 && qtEnd > qtStart, 'world.mjs 必须包含 quickTravelTo');
  const qtBody = worldSource.slice(qtStart, qtEnd);
  assert.match(qtBody, /includeDeparture\s*:\s*false/, 'quickTravelTo 必须向 destinationReadiness.run 传递 includeDeparture:false');
});

test('R8.1 回归 #9: 确认落户退出欢迎态传递 deferNeighborhoodReload:true，避免旧起点 9 块邻域抢占非默认出生点预算', async () => {
  const poziPreset = {
    id: 'pozi',
    name: { zh: '坡子街', en: 'Pozi Street' },
    expectedChunk: '-4_0',
    target: { kind: 'anchor', poiId: 'cs-prd-713a4d0628', anchorId: 'old-town:cs-prd-713a4d0628:arrival' },
  };
  const h = buildStartHarness({
    firstSpawn: poziPreset,
    quickTravelImpl: async (_params, { markHydrated }) => {
      markHydrated();
      return { ok: true, reason: null, anchorId: poziPreset.target.anchorId };
    },
  });

  await h.api.start();
  const exitCalls = h.previewCalls.filter((c) => c.enabled === false);
  assert.ok(exitCalls.length >= 1, 'start() 退出欢迎页必须调用 setWelcomePreview(false, ...)');
  assert.equal(
    exitCalls[0]?.opts?.deferNeighborhoodReload,
    true,
    'start() 首次退出欢迎页必须传 deferNeighborhoodReload:true 以避免旧起点 9 块邻域提前入队',
  );
  assert.equal(
    exitCalls[0]?.opts?.skipSpawnHydrate,
    true,
    'start() 首次退出欢迎页必须同时保留 skipSpawnHydrate:true',
  );

  // 源码契约：world.mjs 退出欢迎页路径必须尊重 deferNeighborhoodReload
  assert.match(
    worldSource,
    /if\s*\(!options\?\.deferNeighborhoodReload\)\s*requestNeighborhood\(\)/,
    'syncWelcomeDirectorState 退出欢迎页时必须遵守 options?.deferNeighborhoodReload',
  );
  assert.match(
    worldSource,
    /const\s+deferNeighborhood\s*=\s*Boolean\(options\?\.deferNeighborhoodReload\)/,
    'setWelcomePreview 必须读取 options?.deferNeighborhoodReload 跳过旧邻域重载',
  );
});
