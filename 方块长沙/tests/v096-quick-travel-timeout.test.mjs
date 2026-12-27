import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const worldSrc = readFileSync(new URL('../src/world.mjs', import.meta.url), 'utf8');
const appSrc = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');

function sliceBetween(src, startMarker, endMarker) {
  const start = src.indexOf(startMarker);
  const end = src.indexOf(endMarker, start + startMarker.length);
  assert.ok(start >= 0, `missing start marker: ${startMarker}`);
  assert.ok(end > start, `missing end marker: ${endMarker}`);
  return src.slice(start, end);
}

function buildQuickTravelHarness({
  hydrateImpl = async () => null,
  compoundsImpl = async () => null,
  retainImpl = async () => {},
  scenicCompoundsLoaded = false,
} = {}) {
  const qtCode = sliceBetween(worldSrc, 'async function quickTravelTo(', 'async function restore(');
  const initialPlayer = { x: 10, y: 1, z: 20, groundY: 1, yaw: 0.25, pitch: 0, safe: { x: 10, y: 1, z: 20 } };
  const player = { ...initialPlayer, safe: { ...initialPlayer.safe } };
  const targetPoi = { id: 'poi-orange-isle', name: '橘子洲' };
  const anchor = {
    id: 'orange-isle:entrance:main',
    public: true,
    role: 'entrance',
    world: { x: 200, y: 5, z: 300 },
  };
  let positionSetCalls = 0;
  let lastRunOptions = null;

  const ctx = {
    AbortController,
    Promise,
    Number,
    Math,
    Object,
    setTimeout,
    clearTimeout,
    disposed: false,
    travelVersion: 0,
    welcomePreview: false,
    scenicCompoundsLoadFailed: false,
    spawnChunkHydrateMeta: null,
    spawnChunkHydrated: false,
    manualPitchTouched: true,
    pendingCameraPortalTransition: false,
    renderOriginX: 0,
    renderOriginZ: 0,
    weather: 'clear',
    orbitDistance: 5,
    playerAnchors: { eyeY: 1.6, shoulderY: 1.4 },
    camera: { aspect: 1.5 },
    ACTOR_BODY: { height: 1.8, radius: 0.35, gap: 0.1 },
    pois: [targetPoi],
    player,
    moveVelocity: { x: 0, z: 0 },
    footsteps: [],
    chunkSources: { '1_1': true },
    placeBindings: { destination: () => anchor },
    blocksVehicleOrTravel: () => false,
    clearSpawnHydrateCache: () => {},
    hydrateWorldGameplayModules: hydrateImpl,
    isScenicCompoundsLoaded: () => scenicCompoundsLoaded,
    ensureWorldScenicCompounds: compoundsImpl,
    destinationReadiness: {
      run: async (_place, fn, opts) => {
        lastRunOptions = opts;
        return fn(retainImpl);
      },
    },
    scenicDestination: () => anchor,
    fittedConnections: () => [],
    supportChunkKeys: () => ['1_1'],
    compoundSupportOwners: () => [],
    findEntry: () => null,
    nearestRoadSurface: () => ({ role: 'footway', y: 5 }),
    standingSupport: () => ({ y: 5 }),
    streetscapeKit: { getSignalTime: () => 0 },
    traffic: { sync: () => {} },
    vehicleAt: () => false,
    refreshActorBodies: () => [],
    resolveQuickTravelView: () => ({ yaw: 1.2, pitch: -0.1 }),
    resolveSpawnOrientation: () => null,
    clampCameraPitch: (p) => p,
    resolvePortraitInitialPitch: () => ({ adjusted: false, pitch: 0 }),
    resetBike: () => {},
    endInteraction: () => {},
    interactionLatch: { clear: () => {} },
    stride: { reset: () => {} },
    exitStreetPlay: () => {},
    playerMade: {
      root: {
        position: { set: () => { positionSetCalls++; } },
        rotation: { y: 0 },
      },
      pose: () => {},
    },
    vehiclePositionReset: () => {},
    rebaseIfNeeded: () => {},
    cameraRig: { reset: () => {} },
    requestNeighborhood: () => {},
    updateCamera: () => {},
    setRoute: () => {},
  };

  const quickTravelTo = runInNewContext(`(${qtCode})`, ctx);
  return {
    quickTravelTo,
    player,
    initialPlayer,
    targetPoi,
    getPositionSetCalls: () => positionSetCalls,
    getLastRunOptions: () => lastRunOptions,
  };
}

test('v0.9.6 WP-2 #1: 底层阶段永不 resolve 时，Promise.race 在 timeoutMs 内真正打断并返回 timeout', async () => {
  const never = () => new Promise(() => {});

  // 1a. hydrate 永久挂起
  {
    const h = buildQuickTravelHarness({ hydrateImpl: never });
    const t0 = Date.now();
    const res = await h.quickTravelTo(h.targetPoi, { timeoutMs: 80 });
    const elapsed = Date.now() - t0;
    assert.deepEqual({ ...res }, { ok: false, reason: 'timeout' });
    assert.ok(elapsed >= 50 && elapsed < 1000, `hydrate 挂起应在 ~80ms 返回，实际 ${elapsed}ms`);
  }

  // 1b. compounds 永久挂起
  {
    const h = buildQuickTravelHarness({ compoundsImpl: never });
    const t0 = Date.now();
    const res = await h.quickTravelTo(h.targetPoi, { timeoutMs: 80 });
    const elapsed = Date.now() - t0;
    assert.deepEqual({ ...res }, { ok: false, reason: 'timeout' });
    assert.ok(elapsed >= 50 && elapsed < 1000, `compounds 挂起应在 ~80ms 返回，实际 ${elapsed}ms`);
  }

  // 1c. destinationReadiness retain(load) 永久挂起
  {
    const h = buildQuickTravelHarness({ retainImpl: never });
    const t0 = Date.now();
    const res = await h.quickTravelTo(h.targetPoi, { timeoutMs: 80 });
    const elapsed = Date.now() - t0;
    assert.deepEqual({ ...res }, { ok: false, reason: 'timeout' });
    assert.ok(elapsed >= 50 && elapsed < 1000, `retain 挂起应在 ~80ms 返回，实际 ${elapsed}ms`);
  }
});

test('v0.9.6 WP-2 #2: 超时后晚到 resolve 绝不修改玩家坐标', async () => {
  let releaseRetain;
  const retainPromise = new Promise((resolve) => { releaseRetain = resolve; });
  const h = buildQuickTravelHarness({ retainImpl: () => retainPromise });

  const res = await h.quickTravelTo(h.targetPoi, { timeoutMs: 60 });
  assert.deepEqual({ ...res }, { ok: false, reason: 'timeout' });

  // 模拟底层加载在超时后晚到完成
  releaseRetain();
  await new Promise((r) => setTimeout(r, 40));

  assert.equal(h.player.x, h.initialPlayer.x, '晚到 resolve 不得修改 player.x');
  assert.equal(h.player.y, h.initialPlayer.y, '晚到 resolve 不得修改 player.y');
  assert.equal(h.player.z, h.initialPlayer.z, '晚到 resolve 不得修改 player.z');
  assert.equal(h.getPositionSetCalls(), 0, '晚到 resolve 不得更新角色位置');
});

test('v0.9.6 WP-2 #3: 正常路径按序触发 4 阶段 onProgress，且保持函数长度 1 与 includeDeparture:false', async () => {
  const h = buildQuickTravelHarness();
  assert.equal(h.quickTravelTo.length, 1, 'quickTravelTo 形参计数必须保持 1');

  const events = [];
  const res = await h.quickTravelTo(h.targetPoi, {
    timeoutMs: 2000,
    onProgress: (ev) => events.push({ ...ev }),
  });

  assert.equal(res.ok, true);
  assert.equal(res.anchorId, 'orange-isle:entrance:main');
  assert.equal(h.getLastRunOptions()?.includeDeparture, false, '必须保持 includeDeparture: false');
  assert.deepEqual(events, [
    { stage: 'hydrate', label: '正在准备场景模块…' },
    { stage: 'compounds', label: '正在加载片区建筑…' },
    { stage: 'chunks', label: '正在加载目的地周边…' },
    { stage: 'landing', label: '正在定位安全落点…' },
  ]);
  assert.equal(h.player.x, 200);
  assert.equal(h.player.y, 5);
  assert.equal(h.player.z, 300);
});

test('v0.9.6 WP-2 #4: app.mjs 计时器清理、状态文案就地刷新、超时映射与 #poi-search blur', async () => {
  const stateCode = sliceBetween(appSrc, 'const QUICK_TRAVEL_STAGE_LABELS=', 'let trail,passportLedger');
  const qtUiCode = sliceBetween(appSrc, 'function cancelQuickTravel(){', 'function routeArrived(');

  let blurCount = 0;
  let selectPoiCalls = 0;
  const toasts = [];
  const intervals = [];
  const clearedIntervals = [];
  let nextIntervalId = 1;
  let nowMs = 10_000;

  const statusTextNode = { textContent: '' };
  const statusNode = {
    querySelector: (sel) => (sel === '.quick-travel-status-text' ? statusTextNode : null),
    lastElementChild: statusTextNode,
    textContent: '',
  };
  const poiDetailNode = {
    querySelector: (sel) => (sel === '.quick-travel-status' ? statusNode : null),
  };
  const poiSearchNode = { blur: () => { blurCount++; } };

  let resolveWorldTravel;
  let capturedOnProgress = null;

  const ctx = {
    AbortController,
    Date: { now: () => nowMs },
    Math,
    document: { hidden: false },
    setInterval: (fn, ms) => {
      const id = nextIntervalId++;
      intervals.push({ id, fn, ms });
      return id;
    },
    clearInterval: (id) => { clearedIntervals.push(id); },
    $: (id) => ({ 'poi-detail': poiDetailNode, 'poi-search': poiSearchNode }[id] ?? null),
    t: (s) => s,
    // Exercise the Chinese fallback without a localizedText stub.
    message: (strings, ...vals) => strings.reduce((acc, s, i) => acc + s + (vals[i] ?? ''), ''),
    toast: (msg) => toasts.push(msg),
    visible: () => true,
    taxiPassenger: false,
    friendsPanel: null,
    activityAllowed: () => true,
    cancelRoute: () => {},
    quickTravelRequest: null,
    panelRevision: 1,
    routePlanRequest: 1,
    session: { panel: 'map-panel' },
    selectedPoi: { id: 'poi-1', name: '五一广场' },
    selectPoi: () => {
      selectPoiCalls++;
      statusTextNode.textContent = ctx.formatQuickTravelStatus();
    },
    world: {
      quickTravelTo: (_target, opts) => {
        capturedOnProgress = opts.onProgress;
        return new Promise((resolve) => { resolveWorldTravel = resolve; });
      },
    },
  };

  const api = runInNewContext(
    `${stateCode}\n${qtUiCode}\n;({ quickTravelState, formatQuickTravelStatus, quickTravel, cancelQuickTravel })`,
    ctx
  );

  const poi = { id: 'poi-1', name: '五一广场' };
  const travelPromise = api.quickTravel(poi, poi);

  // 启动瞬间：blur、写入初始文案、启动 1000ms 计时器
  assert.equal(blurCount, 1, 'quickTravel 启动必须调用 poi-search.blur()');
  assert.equal(selectPoiCalls, 1, '启动时仅渲染一次详情');
  assert.equal(statusTextNode.textContent, '正在准备场景模块…（已等待 0 秒）');
  assert.equal(intervals.length, 1);
  assert.equal(intervals[0].ms, 1000);

  // 1 秒后定时刷新：仅更新文本节点，不重建 DOM（selectPoiCalls 不增加）
  nowMs += 2000;
  intervals[0].fn();
  assert.equal(selectPoiCalls, 1, '计时器刷新不得重建 #poi-detail DOM');
  assert.equal(statusTextNode.textContent, '正在准备场景模块…（已等待 2 秒）');

  // onProgress 刷新阶段文案
  capturedOnProgress({ stage: 'chunks', label: '正在加载目的地周边…' });
  assert.equal(statusTextNode.textContent, '正在加载目的地周边…（已等待 2 秒）');

  // 超时返回：映射中文提示、清理 timer、复位按钮状态
  resolveWorldTravel({ ok: false, reason: 'timeout' });
  await travelPromise;

  assert.equal(api.quickTravelState.timerId, null, '超时后 timerId 必须置空');
  assert.deepEqual(clearedIntervals, [1], '超时后必须 clearInterval');
  assert.equal(selectPoiCalls, 2, '超时后必须复位按钮状态');
  assert.ok(
    toasts.includes('加载超时，请检查网络或稍后重试。'),
    `超时必须提示中文文案，实际: ${JSON.stringify(toasts)}`
  );

  // 再次启动并手动取消：验证 cancelQuickTravel 清理计时器
  const travelPromise2 = api.quickTravel(poi, poi);
  assert.equal(intervals.length, 2);
  api.cancelQuickTravel();
  assert.equal(api.quickTravelState.timerId, null, 'cancelQuickTravel 后 timerId 必须置空');
  assert.ok(clearedIntervals.includes(2), 'cancelQuickTravel 必须 clearInterval');
  resolveWorldTravel({ ok: false, reason: 'navigation-cancelled' });
  await travelPromise2;
});

test('v0.9.6 WP-2 #5: app.mjs 源码契约（全路径 stopQuickTravelTimer、blur 调用、清除重复工程黑话）', () => {
  const closePanelsCode = sliceBetween(appSrc, 'function closePanels(', 'function showPanel(');
  assert.match(closePanelsCode, /\$\('poi-search'\)\?\.blur\?\.\(\)/, 'closePanels 必须 blur poi-search');
  assert.match(closePanelsCode, /stopQuickTravelTimer\(\)/, 'closePanels 必须调用 stopQuickTravelTimer()');

  const selectFromUserCode = sliceBetween(appSrc, 'function selectPoiFromUser(', 'function selectPoi(');
  assert.match(selectFromUserCode, /\$\('poi-search'\)\?\.blur\?\.\(\)/, 'selectPoiFromUser 必须 blur poi-search');

  const renderPoiCode = sliceBetween(appSrc, 'function renderPoiSelection(', 'const narrativeEn=');
  assert.match(renderPoiCode, /if\(changed\)\{[\s\S]*?stopQuickTravelTimer\(\)/, '切换 POI 必须调用 stopQuickTravelTimer()');

  assert.equal(appSrc.includes('终点位于已建公共入口前。'), false, 'app.mjs 不得保留旧工程黑话“终点位于已建公共入口前。”');
  assert.equal(appSrc.includes('终点位于来源位置附近道路。'), false, 'app.mjs 不得保留旧工程黑话“终点位于来源位置附近道路。”');
  assert.equal(appSrc.includes('终点就在公共入口处。'), true, 'app.mjs 必须包含新文案“终点就在公共入口处。”');
  assert.equal(appSrc.includes('终点在附近街边。'), true, 'app.mjs 必须包含新文案“终点在附近街边。”');
});

test('v0.9.6 WP-2 #6: 英文界面下快速前往 4 阶段文案、已等待计时与超时提示全程显示英文（无中文回退）', async () => {
  const stateCode = sliceBetween(appSrc, 'const QUICK_TRAVEL_STAGE_LABELS=', 'let trail,passportLedger');
  const qtUiCode = sliceBetween(appSrc, 'function cancelQuickTravel(){', 'function routeArrived(');

  const toasts = [];
  const intervals = [];
  let nextIntervalId = 1;
  let nowMs = 20_000;

  const statusTextNode = { textContent: '' };
  const statusNode = {
    querySelector: (sel) => (sel === '.quick-travel-status-text' ? statusTextNode : null),
    lastElementChild: statusTextNode,
    textContent: '',
  };
  const poiDetailNode = {
    querySelector: (sel) => (sel === '.quick-travel-status' ? statusNode : null),
  };

  let resolveWorldTravel;
  let capturedOnProgress = null;

  const ctx = {
    AbortController,
    Date: { now: () => nowMs },
    Math,
    document: { hidden: false },
    setInterval: (fn, ms) => {
      const id = nextIntervalId++;
      intervals.push({ id, fn, ms });
      return id;
    },
    clearInterval: () => {},
    $: (id) => ({ 'poi-detail': poiDetailNode, 'poi-search': { blur: () => {} } }[id] ?? null),
    t: (s) => s,
    localizedText: (entry) => (typeof entry === 'string' ? entry : entry.en),
    message: (strings, ...vals) => strings.reduce((acc, s, i) => acc + s + (vals[i] ?? ''), ''),
    toast: (msg) => toasts.push(msg),
    visible: () => true,
    taxiPassenger: false,
    friendsPanel: null,
    activityAllowed: () => true,
    cancelRoute: () => {},
    quickTravelRequest: null,
    panelRevision: 1,
    routePlanRequest: 1,
    session: { panel: 'map-panel' },
    selectedPoi: { id: 'poi-1', name: 'Wuyi Square' },
    selectPoi: () => {
      statusTextNode.textContent = ctx.formatQuickTravelStatus();
    },
    world: {
      quickTravelTo: (_target, opts) => {
        capturedOnProgress = opts.onProgress;
        return new Promise((resolve) => { resolveWorldTravel = resolve; });
      },
    },
  };

  const api = runInNewContext(
    `${stateCode}\n${qtUiCode}\n;({ formatQuickTravelStatus, quickTravel })`,
    ctx
  );

  const poi = { id: 'poi-1', name: 'Wuyi Square' };
  const travelPromise = api.quickTravel(poi, poi);

  assert.equal(statusTextNode.textContent, 'Preparing scene modules… (0s elapsed)');
  assert.doesNotMatch(statusTextNode.textContent, /[\u4e00-\u9fff]/);

  nowMs += 3000;
  intervals[0].fn();
  assert.equal(statusTextNode.textContent, 'Preparing scene modules… (3s elapsed)');

  const stageChecks = [
    { stage: 'hydrate', label: '正在准备场景模块…', expected: 'Preparing scene modules… (3s elapsed)' },
    { stage: 'compounds', label: '正在加载片区建筑…', expected: 'Loading district buildings… (3s elapsed)' },
    { stage: 'chunks', label: '正在加载目的地周边…', expected: 'Loading destination surroundings… (3s elapsed)' },
    { stage: 'landing', label: '正在定位安全落点…', expected: 'Locating safe landing spot… (3s elapsed)' },
  ];
  for (const item of stageChecks) {
    capturedOnProgress({ stage: item.stage, label: item.label });
    assert.equal(statusTextNode.textContent, item.expected);
    assert.doesNotMatch(statusTextNode.textContent, /[\u4e00-\u9fff]/);
  }

  resolveWorldTravel({ ok: false, reason: 'timeout' });
  await travelPromise;

  const timeoutToast = toasts[toasts.length - 1];
  assert.equal(timeoutToast, 'Loading timed out. Please check your connection or try again later.');
  assert.doesNotMatch(timeoutToast, /[\u4e00-\u9fff]/);
});

test('v0.9.6 WP-2 #7: 首次进场透传 timeoutMs=45000，地图主动快速前往使用 timeoutMs=15000', async () => {
  // 1) 地图主动快速前往默认 15000ms，并支持 opts.timeoutMs 覆盖
  const stateCode = sliceBetween(appSrc, 'const QUICK_TRAVEL_STAGE_LABELS=', 'let trail,passportLedger');
  const qtUiCode = sliceBetween(appSrc, 'function cancelQuickTravel(){', 'function routeArrived(');
  const recordedTimeouts = [];

  const ctx = {
    AbortController,
    Date,
    Math,
    document: { hidden: false },
    setInterval: () => 1,
    clearInterval: () => {},
    $: () => ({ blur: () => {}, querySelector: () => null }),
    t: (s) => s,
    localizedText: (entry) => (typeof entry === 'string' ? entry : entry.zh),
    message: (strings, ...vals) => strings.reduce((acc, s, i) => acc + s + (vals[i] ?? ''), ''),
    toast: () => {},
    visible: () => true,
    taxiPassenger: false,
    friendsPanel: null,
    activityAllowed: () => true,
    cancelRoute: () => {},
    quickTravelRequest: null,
    panelRevision: 1,
    routePlanRequest: 1,
    session: { panel: 'map-panel' },
    selectedPoi: { id: 'poi-1', name: '五一广场' },
    selectPoi: () => {},
    world: {
      quickTravelTo: async (_target, opts) => {
        recordedTimeouts.push(opts.timeoutMs);
        return { ok: false, reason: 'navigation-cancelled' };
      },
    },
  };

  const api = runInNewContext(`${stateCode}\n${qtUiCode}\n;({ quickTravel })`, ctx);
  const poi = { id: 'poi-1', name: '五一广场' };
  await api.quickTravel(poi, poi);
  await api.quickTravel(poi, poi, { timeoutMs: 25000 });
  assert.deepEqual(recordedTimeouts, [15000, 25000], '地图主动快速前往默认 15000ms 且支持可选 timeoutMs 透传');

  // 2) 首次进场 runFirstSpawnTravel -> quickTravel 显式透传 entryStallTimeoutMs (45000)
  const entryTimeoutMatch = appSrc.match(/let entryStallTimeoutMs\s*=\s*(\d+)\s*;/);
  assert.ok(entryTimeoutMatch, 'app.mjs 应定义 entryStallTimeoutMs');
  assert.equal(Number(entryTimeoutMatch[1]), 45000, 'entryStallTimeoutMs 应为 45000');

  const firstSpawnBlock = sliceBetween(
    appSrc,
    'const travelOutcome=await spawnHydrationCoordinator.runFirstSpawnTravel({',
    'timing.stages.travelMs='
  );
  const qtPropMatch = firstSpawnBlock.match(/quickTravel:([^\r\n]+),/);
  assert.ok(qtPropMatch, 'runFirstSpawnTravel 应传入 quickTravel 回调');

  const firstSpawnCalls = [];
  const firstSpawnQuickTravel = runInNewContext(`(${qtPropMatch[1]})`, {
    entryStallTimeoutMs: Number(entryTimeoutMatch[1]),
    driveEntryStep: (p) => p,
    world: {
      quickTravelTo: async (params, opts) => {
        firstSpawnCalls.push({ params, opts });
        return { ok: true };
      },
    },
  });

  await firstSpawnQuickTravel({ id: 'poi-orange-isle', destinationAnchorId: 'anchor-1' });
  await firstSpawnQuickTravel({ id: 'poi-orange-isle', destinationAnchorId: 'anchor-1' }, { timeoutMs: 60000 });
  assert.equal(firstSpawnCalls[0].opts.timeoutMs, 45000, '首次进场默认必须透传 45000ms 超时预算');
  assert.equal(firstSpawnCalls[1].opts.timeoutMs, 60000, '首次进场 quickTravel 应支持显式 opts.timeoutMs 覆盖');
});
