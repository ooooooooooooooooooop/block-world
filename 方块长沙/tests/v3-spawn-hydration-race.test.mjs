import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { fixture } from './helpers/city-route-world.mjs';
import { createWorld } from '../src/world.mjs';
import {
  PERMANENT_SPAWN_REASONS,
  classifyFirstSpawnFailure,
  createSpawnHydrationCoordinator,
} from '../src/spawn-hydration-coordinator.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function createDeferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('V3 源码契约：app.mjs 接入生产协调器、world.mjs 区分动态占用与静态不安全落点', () => {
  assert.deepEqual(
    [...PERMANENT_SPAWN_REASONS].sort(),
    ['unknown-place', 'unsafe-landing', 'unverified-anchor']
  );
  assert.equal(PERMANENT_SPAWN_REASONS.has('landing-occupied'), false);
  assert.deepEqual(classifyFirstSpawnFailure('landing-occupied'), {
    permanent: false,
    reason: 'landing-occupied',
  });
  assert.deepEqual(classifyFirstSpawnFailure('unsafe-landing'), {
    permanent: true,
    reason: 'unsafe-landing',
  });

  const appSrc = fs.readFileSync(path.join(rootDir, 'src/app.mjs'), 'utf8');
  assert.match(appSrc, /import\s*\{createSpawnHydrationCoordinator\}\s*from\s*'\.\/spawn-hydration-coordinator\.mjs';/);
  assert.match(appSrc, /const spawnHydrationCoordinator=createSpawnHydrationCoordinator\(/);
  assert.match(appSrc, /function invalidateSpawnHydration\(\)/);
  assert.match(appSrc, /function hydrateSpawnChunkCoalesced\(/);

  // firstSpawn 分支委托给 spawnHydrationCoordinator.runFirstSpawnTravel，home 分支前后均调用 invalidateSpawnHydration
  const firstSpawnBlockIdx = appSrc.indexOf("if(firstSpawn?.target.kind==='anchor'&&!readProgress()){");
  assert.ok(firstSpawnBlockIdx > 0, '应存在 firstSpawn 传送分支');
  const firstSpawnBlock = appSrc.slice(firstSpawnBlockIdx, firstSpawnBlockIdx + 1200);
  assert.match(firstSpawnBlock, /spawnHydrationCoordinator\.runFirstSpawnTravel\(/);

  const homeBlockIdx = appSrc.indexOf('}else if(home){', firstSpawnBlockIdx);
  assert.ok(homeBlockIdx > 0, '应存在 home 传送分支');
  const homeBlock = appSrc.slice(homeBlockIdx, homeBlockIdx + 600);
  const invBeforeHome = homeBlock.indexOf('invalidateSpawnHydration();');
  const restoreHomeCall = homeBlock.indexOf('world.restoreHomeSpawn(');
  const homeFinallyIdx = homeBlock.indexOf('finally{');
  const invInHomeFinally = homeBlock.indexOf('invalidateSpawnHydration();', homeFinallyIdx);
  assert.ok(invBeforeHome > 0 && invBeforeHome < restoreHomeCall, 'home 传送前必须调用 invalidateSpawnHydration()');
  assert.ok(homeFinallyIdx > restoreHomeCall && invInHomeFinally > homeFinallyIdx, 'home finally 中必须调用 invalidateSpawnHydration()');

  const worldSrc = fs.readFileSync(path.join(rootDir, 'src/world.mjs'), 'utf8');
  assert.match(worldSrc, /let spawnChunkHydrateMeta\s*=\s*null;/);
  assert.match(worldSrc, /function clearSpawnHydrateCache\(\)/);
  assert.match(worldSrc, /spawnChunkHydrateMeta\?\.version\s*===\s*travelVersion\s*&&\s*spawnChunkHydrateMeta\?\.key\s*===\s*currentKey/);
  assert.match(worldSrc, /if\s*\(spawnChunkHydratePromise\s*===\s*selfPromise\)\s*clearSpawnHydrateCache\(\);/);
  assert.match(worldSrc, /return \{ok:false,reason:'unsafe-landing'\};/);
  assert.match(worldSrc, /return \{ok:false,reason:'landing-occupied'\};/);
  assert.match(worldSrc, /spawnChunkHydrated=true;\s*clearSpawnHydrateCache\(\);\s*return \{ok:true,reason:null,anchorId:anchor\.id\};/);
});

test('V3 竞态回归：旧 ensureSpawnChunkHydrated 飞行中 + quickTravelTo 失败（永久无效锚点）后，新代际水合必返回 true 且不被旧请求污染', async (t) => {
  const { options, manifest } = fixture(t);
  const startKey = `${Math.floor(manifest.start.x / manifest.chunkSize)}_${Math.floor(manifest.start.z / manifest.chunkSize)}`;
  const startChunkPath = manifest.chunks[startKey];
  assert.ok(startChunkPath, 'manifest 必须包含起点分块');

  const gate1 = createDeferred();
  let interceptStartFetch = false;
  let intercepted = false;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, ...rest) => {
    const s = String(url);
    if (interceptStartFetch && !intercepted && (s.includes(startChunkPath) || s.includes(startKey))) {
      intercepted = true;
      await gate1.promise;
    }
    return origFetch(url, ...rest);
  };
  t.after(() => { globalThis.fetch = origFetch; });

  options.welcomePreview = true;
  const world = await createWorld(options);
  try {
    // 1. 模拟 enterSinglePlayer() 预先启动旧水合（飞行中，尚未 settle）
    interceptStartFetch = true;
    const staleHydratePromise = world.ensureSpawnChunkHydrated();

    // 2. 模拟首次建角传送到永久无效锚点（unknown-place）
    const failedTravel = await world.quickTravelTo({ id: 'non-existent-poi', destinationAnchorId: 'bad-anchor' });
    assert.equal(failedTravel.ok, false);
    assert.equal(failedTravel.reason, 'unknown-place');
    assert.strictEqual(intercepted, true, '底层起点分块 fetch 必须已被拦截挂起');

    // 3. 传送失败绝不能误置 spawnChunkHydrated=true，且再次调用必须发起当前代际的新水合而非复用旧 Promise
    const freshHydratePromise = world.ensureSpawnChunkHydrated();
    assert.notEqual(freshHydratePromise, staleHydratePromise, '传送失败后绝不可复用飞行中的旧 Promise');

    // 4. 放行底层 chunk fetch 完成，验证旧请求返回 false、新请求返回 true 且不被旧请求污染
    gate1.resolve();
    const [staleResult, freshResult] = await Promise.all([staleHydratePromise, freshHydratePromise]);
    assert.equal(staleResult, false, '旧代际飞行请求应安全返回 false');
    assert.equal(freshResult, true, '新代际默认出生点水合必须返回 true');
    assert.equal(await world.ensureSpawnChunkHydrated(), true, '旧请求晚到后状态仍保持已水合');
  } finally {
    gate1.resolve();
    world.dispose();
  }
});

test('V3 生产协调器回归：直接执行 createSpawnHydrationCoordinator 覆盖 5 种竞态与错误分级场景', async () => {
  function createAppAdapter() {
    let firstSpawn = { id: 'dufu', target: { kind: 'anchor', poiId: 'dufu-poi', anchorId: 'dufu-anchor' } };
    let welcomePreview = true;
    let completeEnterCalls = 0;
    let authorizeCalls = 0;
    let releaseCalls = 0;
    let worldEnsureCalls = 0;
    let worldHydrated = false;
    const pendingWorldHydrations = [];
    const warnings = [];
    const toasts = [];

    const world = {
      setWelcomePreview(v) { welcomePreview = Boolean(v); },
      ensureSpawnChunkHydrated() {
        worldEnsureCalls += 1;
        if (pendingWorldHydrations.length > 0) {
          return pendingWorldHydrations.shift();
        }
        if (worldHydrated) return Promise.resolve(true);
        worldHydrated = true;
        return Promise.resolve(true);
      },
      async quickTravelTo() {
        return { ok: true, reason: null, anchorId: 'dufu-anchor' };
      },
    };

    const coordinator = createSpawnHydrationCoordinator({
      getWorld: () => world,
      onBeforeHydrate: () => {
        authorizeCalls += 1;
        return { tokenId: authorizeCalls };
      },
      onHydrateSuccess: () => {
        completeEnterCalls += 1;
      },
      onHydrateFinally: () => {
        releaseCalls += 1;
      },
    });

    async function runStart(quickTravelImpl) {
      world.quickTravelTo = quickTravelImpl;
      if (firstSpawn?.target.kind === 'anchor') {
        const outcome = await coordinator.runFirstSpawnTravel({
          target: firstSpawn.target,
          quickTravel: (params) => world.quickTravelTo(params),
          setWelcomePreview: (enabled, opts) => world.setWelcomePreview(enabled, opts),
          onPermanentFailure: ({ poiId, anchorId, reason }) => {
            warnings.push({ type: 'permanent', poiId, anchorId, reason });
            firstSpawn = null;
            toasts.push('所选落点暂不可用，将从城市起点进入。');
          },
          onTransientFailure: ({ poiId, anchorId, reason, error }) => {
            warnings.push({ type: 'transient', poiId, anchorId, reason, error: error?.message ?? null });
          },
        });
        if (outcome.abortStart) {
          toasts.push('起点地形暂未就绪，请稍后重试。');
          return { entered: false, outcome };
        }
      }
      const hydrated = Boolean(await coordinator.hydrateCoalesced());
      if (!hydrated) {
        world.setWelcomePreview(true);
        return { entered: false, outcome: { status: 'hydration-failed' } };
      }
      return { entered: true, outcome: { status: 'entered' } };
    }

    return {
      coordinator,
      runStart,
      enqueueWorldHydration(p) { pendingWorldHydrations.push(p); },
      markWorldHydrated() { worldHydrated = true; },
      getState: () => ({
        firstSpawn,
        welcomePreview,
        completeEnterCalls,
        authorizeCalls,
        releaseCalls,
        worldEnsureCalls,
        warnings,
        toasts,
        hasInFlight: coordinator.hasInFlight(),
        generation: coordinator.getGeneration(),
      }),
    };
  }

  // 场景 ①：旧请求晚到不误清当前在途新请求，也不误触发 completeEnter
  {
    const a = createAppAdapter();
    const staleGate = createDeferred();
    const freshGate = createDeferred();
    a.enqueueWorldHydration(staleGate.promise);
    a.enqueueWorldHydration(freshGate.promise);

    const stalePromise = a.coordinator.hydrateCoalesced();
    assert.equal(a.coordinator.hasInFlight(), true);

    a.coordinator.invalidate();
    assert.equal(a.coordinator.hasInFlight(), false);

    const freshPromise = a.coordinator.hydrateCoalesced();
    assert.notEqual(freshPromise, stalePromise);
    assert.equal(a.coordinator.hasInFlight(), true);

    // 旧请求先结束返回 true，不应清空 freshPromise，也不应触发 onHydrateSuccess
    staleGate.resolve(true);
    assert.equal(await stalePromise, true);
    assert.equal(a.getState().completeEnterCalls, 0, '旧代际请求晚到绝不可误触发 completeEnter');
    assert.equal(a.coordinator.hasInFlight(), true, '旧代际请求 finally 绝不可误清当前新代际在途状态');
    assert.strictEqual(a.coordinator.hydrateCoalesced(), freshPromise, '当前新代际请求应仍被复用');

    // 新请求完成才触发一次 completeEnter 并清理在途状态
    freshGate.resolve(true);
    assert.equal(await freshPromise, true);
    assert.equal(a.getState().completeEnterCalls, 1);
    assert.equal(a.coordinator.hasInFlight(), false);
    assert.equal(a.getState().releaseCalls, 2, '两代际预算令牌均应释放');
  }

  // 场景 ②：旧请求飞行中 + 成功传送
  {
    const a = createAppAdapter();
    const staleGate = createDeferred();
    a.enqueueWorldHydration(staleGate.promise);
    const stalePromise = a.coordinator.hydrateCoalesced();
    await Promise.resolve();

    const result = await a.runStart(async () => {
      a.markWorldHydrated();
      return { ok: true, reason: null, anchorId: 'dufu-anchor' };
    });
    assert.equal(result.entered, true);
    assert.equal(a.getState().welcomePreview, false);
    assert.equal(a.getState().completeEnterCalls, 1);

    staleGate.resolve(false);
    assert.equal(await stalePromise, false);
    assert.equal(a.getState().completeEnterCalls, 1);
  }

  // 场景 ③：永久失败（unknown-place / unverified-anchor / unsafe-landing）-> 清空 firstSpawn 并降级默认落点重水合
  for (const reason of ['unknown-place', 'unverified-anchor', 'unsafe-landing']) {
    const a = createAppAdapter();
    const staleGate = createDeferred();
    a.enqueueWorldHydration(staleGate.promise);
    const stalePromise = a.coordinator.hydrateCoalesced();
    await Promise.resolve();

    const result = await a.runStart(async () => ({ ok: false, reason }));
    assert.equal(result.entered, true, `${reason} 应降级默认落点并成功进入`);
    assert.equal(a.getState().firstSpawn, null, `${reason} 必须清空 firstSpawn`);
    assert.equal(a.getState().warnings.length, 1);
    assert.equal(a.getState().warnings[0].type, 'permanent');
    assert.equal(a.getState().warnings[0].reason, reason);
    assert.equal(a.getState().worldEnsureCalls, 2, '应绕过旧请求发起新代际默认落点水合');

    staleGate.resolve(false);
    assert.equal(await stalePromise, false);
  }

  // 场景 ④：临时加载失败（异常 / navigation-cancelled）-> 保留 firstSpawn，重试可成功进入
  for (const impl of [
    async () => { throw new Error('network timeout'); },
    async () => ({ ok: false, reason: 'navigation-cancelled' }),
  ]) {
    const a = createAppAdapter();
    const staleGate = createDeferred();
    a.enqueueWorldHydration(staleGate.promise);
    const stalePromise = a.coordinator.hydrateCoalesced();
    await Promise.resolve();

    const firstAttempt = await a.runStart(impl);
    assert.equal(firstAttempt.entered, false);
    assert.equal(firstAttempt.outcome.status, 'transient-failure');
    assert.equal(a.getState().welcomePreview, true);
    assert.notEqual(a.getState().firstSpawn, null, '临时失败必须保留 firstSpawn');
    assert.equal(a.getState().firstSpawn.id, 'dufu');

    const retryAttempt = await a.runStart(async () => {
      a.markWorldHydrated();
      return { ok: true, reason: null, anchorId: 'dufu-anchor' };
    });
    assert.equal(retryAttempt.entered, true);

    staleGate.resolve(false);
    assert.equal(await stalePromise, false);
  }

  // 场景 ⑤：动态占用 landing-occupied -> 走临时失败分支，保留 firstSpawn 供重试
  {
    const a = createAppAdapter();
    const staleGate = createDeferred();
    a.enqueueWorldHydration(staleGate.promise);
    const stalePromise = a.coordinator.hydrateCoalesced();
    await Promise.resolve();

    const occupiedAttempt = await a.runStart(async () => ({ ok: false, reason: 'landing-occupied' }));
    assert.equal(occupiedAttempt.entered, false);
    assert.equal(occupiedAttempt.outcome.status, 'transient-failure');
    assert.equal(occupiedAttempt.outcome.reason, 'landing-occupied');
    assert.equal(occupiedAttempt.outcome.clearFirstSpawn, false);
    assert.equal(a.getState().welcomePreview, true);
    assert.notEqual(a.getState().firstSpawn, null, 'landing-occupied 绝不可清空 firstSpawn');
    assert.equal(a.getState().firstSpawn.id, 'dufu');
    assert.equal(a.getState().warnings.length, 1);
    assert.equal(a.getState().warnings[0].type, 'transient');
    assert.equal(a.getState().warnings[0].reason, 'landing-occupied');

    // 车辆/角色移开后二次重试成功进入选定出生点
    const retryAttempt = await a.runStart(async () => {
      a.markWorldHydrated();
      return { ok: true, reason: null, anchorId: 'dufu-anchor' };
    });
    assert.equal(retryAttempt.entered, true);
    assert.equal(a.getState().welcomePreview, false);

    staleGate.resolve(false);
    assert.equal(await stalePromise, false);
  }
});

test('WP1 回归：水合返回假值或抛错时不误触发 onHydrateSuccess 且可重试；app.mjs 延后撤罩', async () => {
  let successCalls = 0;
  let releaseCalls = 0;
  let attempt = 0;
  const coordinator = createSpawnHydrationCoordinator({
    getWorld: () => ({
      async ensureSpawnChunkHydrated() {
        attempt += 1;
        if (attempt === 1) return false;
        if (attempt === 2) throw new Error('chunk-fetch-failed');
        return true;
      },
    }),
    onBeforeHydrate: () => ({ attempt }),
    onHydrateSuccess: () => { successCalls += 1; },
    onHydrateFinally: () => { releaseCalls += 1; },
  });

  // 1) 返回 false 不应触发 onHydrateSuccess
  assert.equal(await coordinator.hydrateCoalesced(), false);
  assert.equal(successCalls, 0);
  assert.equal(releaseCalls, 1);
  assert.equal(coordinator.hasInFlight(), false);

  // 2) 抛错不应触发 onHydrateSuccess 且清理在途状态
  await assert.rejects(() => coordinator.hydrateCoalesced(), /chunk-fetch-failed/);
  assert.equal(successCalls, 0);
  assert.equal(releaseCalls, 2);
  assert.equal(coordinator.hasInFlight(), false);

  // 3) 重试返回 true 正常触发一次 onHydrateSuccess
  assert.equal(await coordinator.hydrateCoalesced(), true);
  assert.equal(successCalls, 1);
  assert.equal(releaseCalls, 3);
  assert.equal(coordinator.hasInFlight(), false);

  const appSrc = fs.readFileSync(path.join(rootDir, 'src/app.mjs'), 'utf8');
  const enterWorldStart = appSrc.indexOf('async function enterWorld(){');
  const enterWorldBody = appSrc.slice(enterWorldStart, enterWorldStart + 900);
  assert.match(enterWorldBody, /world\.setWelcomePreview\?\.\(false,\{skipSpawnHydrate:true\}\);/);
  const tickIdx = enterWorldBody.indexOf('scheduleTick();');
  const waitFrameIdx = enterWorldBody.indexOf('await waitFirstWorldFrame();');
  const hideWelcomeIdx = enterWorldBody.indexOf("$('welcome').hidden=true;");
  assert.ok(tickIdx > 0 && waitFrameIdx > tickIdx && hideWelcomeIdx > waitFrameIdx, 'enterWorld 必须在 scheduleTick() 并等待首帧绘制后再隐藏 #welcome');

  const waitStart = appSrc.indexOf('let firstWorldFrameWaiter=null;');
  const waitEnd = appSrc.indexOf('\nfunction scheduleTick(){', waitStart);
  assert.ok(waitStart > 0 && waitEnd > waitStart, 'app.mjs 应定义 waitFirstWorldFrame 首帧等待器');
  const waitApi = runInNewContext(`${appSrc.slice(waitStart, waitEnd)}; ({ waitFirstWorldFrame, notifyFirstWorldFrame });`, {
    appSuspended: false,
    graphicsPaused: false,
    requestAnimationFrame: () => 1,
    setTimeout,
    clearTimeout,
  });

  // 正常首帧渲染通知后立即 resolve
  let resolvedByFrame = false;
  const p1 = waitApi.waitFirstWorldFrame(200).then(() => { resolvedByFrame = true; });
  await Promise.resolve();
  assert.equal(resolvedByFrame, false, '首帧未绘制完成前不应提前撤罩');
  waitApi.notifyFirstWorldFrame();
  await p1;
  assert.equal(resolvedByFrame, true);

  // 若 rAF 未触发则按超时保底释放，绝不卡死在欢迎遮罩
  await waitApi.waitFirstWorldFrame(15);

  const startHydrateIdx = appSrc.indexOf('if(world?.ensureSpawnChunkHydrated){');
  const startHydrateBody = appSrc.slice(startHydrateIdx, startHydrateIdx + 600);
  assert.match(startHydrateBody, /world\.setWelcomePreview\?\.\(false,\{skipSpawnHydrate:true\}\);/);
});
