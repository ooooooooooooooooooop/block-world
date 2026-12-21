import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBudgetedChunkStreaming } from '../src/chunk-streaming.mjs';
import { createFrameBudgetScheduler } from '../src/frame-budget.mjs';
import { createResourceRegistry } from '../src/frame-metrics.mjs';
import { createWorld } from '../src/world.mjs';
import { fixture } from './helpers/city-route-world.mjs';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

function createDeferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeMinimalChunk(key, extra = {}) {
  return {
    key,
    terrain: { resolution: 2, size: 10, heights: [0, 0, 0, 0] },
    buildings: [],
    roads: [],
    ...extra,
  };
}

function flushMicrotasks(rounds = 6) {
  let p = Promise.resolve();
  for (let i = 0; i < rounds; i++) p = p.then(() => {});
  return p;
}

function pumpFrame(scheduler, world, tick = 0) {
  scheduler.beginFrame(tick * 16);
  scheduler.drainBudget('chunks', { budgetMs: 64 });
  world?.pumpStreaming?.();
}

function pumpUntilSettled(scheduler, world, targetPromise, maxTicks = 600) {
  let settled = false;
  targetPromise.finally(() => { settled = true; });
  return (async () => {
    for (let i = 0; i < maxTicks && !settled; i++) {
      pumpFrame(scheduler, world, i);
      await new Promise(resolve => setImmediate(resolve));
    }
    return targetPromise;
  })();
}

test('WP-1 单元竞态：createBudgetedChunkStreaming 非 lite 请求命中在途 welcomeLite 时必须中止旧任务并重建 full 任务', async () => {
  const scheduler = createFrameBudgetScheduler({ now: () => 0 });
  const resourceRegistry = createResourceRegistry();
  let welcomePreview = true;
  const fetchCalls = [];
  const gates = [];

  const streaming = createBudgetedChunkStreaming({
    scheduler,
    resourceRegistry,
    useWorker: false,
    sources: { '-4_1': '/chunks/-4_1.json' },
    keep: () => true,
    priority: () => 'near',
    isWelcomeLite: () => welcomePreview,
    fetchChunk: async (source, signal) => {
      const gate = createDeferred();
      const call = { source, signal, welcomePreviewAtStart: welcomePreview, gate };
      fetchCalls.push(call);
      gates.push(gate);
      await gate.promise;
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      return makeMinimalChunk('-4_1', { welcomeLite: call.welcomePreviewAtStart });
    },
    stageSteps: [
      ({ decoded, staged }) => {
        staged.entry = { key: decoded.parsed.key, welcomeLite: Boolean(decoded.parsed.welcomeLite) };
        return 'done';
      },
    ],
    onPublish: (_key, staged) => {
      if (staged.entry.welcomeLite && !welcomePreview) {
        throw new DOMException('Stale welcomeLite chunk', 'AbortError');
      }
      return staged.entry;
    },
    onDetach: () => {},
    onRollback: () => {},
  });

  try {
    // 1. welcomePreview=true 发起 welcomeLite 在途任务
    const litePromise = streaming.request('-4_1', false);
    pumpFrame(scheduler, null, 1);
    await flushMicrotasks();
    assert.equal(fetchCalls.length, 1, '应已发起第一笔 welcomeLite 请求');
    assert.equal(fetchCalls[0].signal.aborted, false);

    // 2. 切到 welcomePreview=false 后立刻发起 explicit full 请求
    welcomePreview = false;
    const fullPromise = streaming.request('-4_1', true);
    assert.notEqual(fullPromise, litePromise, '非 lite 请求绝不可复用在途 welcomeLite Promise');
    assert.equal(fetchCalls[0].signal.aborted, true, '旧 welcomeLite 任务必须同步收到 AbortSignal');

    // 放行旧请求收尾，验证旧任务 resolve(null) 且不误删新任务
    gates[0].resolve();
    const liteResult = await litePromise;
    assert.equal(liteResult, null, '被中止的旧 welcomeLite 任务应安全返回 null');
    assert.equal(streaming.has('-4_1'), true, '旧任务 finally 绝不可误删新 full 任务');

    // 推进并放行新 full 请求
    pumpFrame(scheduler, null, 2);
    await flushMicrotasks();
    assert.equal(fetchCalls.length, 2, '应已发起第二笔 full 请求');
    assert.equal(fetchCalls[1].signal.aborted, false);
    gates[1].resolve();
    for (let i = 0; i < 10; i++) {
      pumpFrame(scheduler, null, 3 + i);
      await flushMicrotasks();
    }
    const fullEntry = await fullPromise;
    assert.ok(fullEntry, '新 full 任务必须成功返回有效 entry');
    assert.equal(fullEntry.welcomeLite, false, '返回的 entry 必须为非 welcomeLite');
  } finally {
    for (const gate of gates) gate.resolve();
    streaming.dispose();
  }
});

test('WP-1 单元竞态：cancelWelcomeLite() 无视 explicit 与 keep(key) 立即中止全部 welcomeLite 任务，且不影响非 lite 任务', async () => {
  const scheduler = createFrameBudgetScheduler({ now: () => 0 });
  const resourceRegistry = createResourceRegistry();
  const signals = new Map();
  const gates = [];

  const streaming = createBudgetedChunkStreaming({
    scheduler,
    resourceRegistry,
    useWorker: false,
    sources: { '-4_1': '/chunks/-4_1.json', '-3_0': '/chunks/-3_0.json' },
    keep: () => true,
    priority: () => 'near',
    isWelcomeLite: key => key === '-4_1',
    fetchChunk: async (source, signal) => {
      const gate = createDeferred();
      signals.set(source, signal);
      gates.push(gate);
      await gate.promise;
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const key = source.includes('-4_1') ? '-4_1' : '-3_0';
      return makeMinimalChunk(key, { source });
    },
    stageSteps: [
      ({ decoded, staged }) => {
        staged.entry = { source: decoded.parsed.source };
        return 'done';
      },
    ],
    onPublish: (_key, staged) => staged.entry,
    onDetach: () => {},
    onRollback: () => {},
  });

  try {
    const litePromise = streaming.request('-4_1', true); // explicit=true 且 keep()=true
    const fullPromise = streaming.request('-3_0', true);
    pumpFrame(scheduler, null, 1);
    await flushMicrotasks();

    assert.equal(signals.get('/chunks/-4_1.json')?.aborted, false);
    assert.equal(signals.get('/chunks/-3_0.json')?.aborted, false);

    streaming.cancelWelcomeLite();
    assert.equal(signals.get('/chunks/-4_1.json')?.aborted, true, 'welcomeLite 任务即使 explicit/keep 也必须被中止');
    assert.equal(signals.get('/chunks/-3_0.json')?.aborted, false, '非 lite 任务绝不可被 cancelWelcomeLite 误伤');
    assert.equal(streaming.has('-4_1'), false);
    assert.equal(streaming.has('-3_0'), true);

    for (const gate of gates) gate.resolve();
    assert.equal(await litePromise, null);
    for (let i = 0; i < 10; i++) {
      pumpFrame(scheduler, null, 2 + i);
      await flushMicrotasks();
    }
    const fullResult = await fullPromise;
    assert.deepEqual(fullResult, { source: '/chunks/-3_0.json' });
  } finally {
    for (const gate of gates) gate.resolve();
    streaming.dispose();
  }
});

async function pumpUntilCondition(scheduler, world, predicate, maxTicks = 240, label = 'condition') {
  for (let i = 0; i < maxTicks; i++) {
    if (predicate()) return true;
    pumpFrame(scheduler, world, i);
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.ok(predicate(), `在 ${maxTicks} 帧有界超时内未满足预期条件: ${label}`);
  return true;
}

test('WP-1 集成竞态（dufu / pozi）：在途 welcomeLite 真实受控阻塞，切 welcomePreview=false 后必收 abort 并新建 full 请求成功', async (t) => {
  const cases = [
    {
      name: 'dufu',
      chunkKey: '-4_1',
      poiId: 'cs-prd-8fd28c3acb',
      anchorId: 'xiangjiang-night:cs-prd-8fd28c3acb:arrival',
      // 将启动 await 的 requiredChunk 指向同属欢迎页画面的 -5_1，
      // 让 -4_1 保持在途 welcomeLite 请求状态以便在退出欢迎页前真实拦截并验证 abort。
      welcomeDirectorOptions: { requiredChunk: '-5_1', extraChunks: ['-5_1', '-4_1', '-4_0'] },
    },
    {
      name: 'pozi',
      chunkKey: '-4_0',
      poiId: 'cs-prd-713a4d0628',
      anchorId: 'old-town:cs-prd-713a4d0628:arrival',
      welcomeDirectorOptions: null,
    },
  ];

  for (const tc of cases) {
    await t.test(`路径 ${tc.name} (${tc.chunkKey})`, async (st) => {
      const { options, manifest } = fixture(st);
      const chunkPath = manifest.chunks[tc.chunkKey];
      assert.ok(chunkPath, `manifest 必须包含 ${tc.chunkKey}`);

      const scheduler = createFrameBudgetScheduler({ now: () => 0 });
      const origFetch = globalThis.fetch;
      const chunkGate = createDeferred();
      let holdTargetFetch = true;
      let exitedWelcome = false;
      let interceptedBeforeExit = 0;
      let abortedBeforeFull = 0;
      let postExitFetches = 0;

      globalThis.fetch = async (url, init, ...rest) => {
        const s = String(url);
        if (s.includes(chunkPath) || s.includes(`/${tc.chunkKey}.`)) {
          if (exitedWelcome) {
            postExitFetches += 1;
          } else if (holdTargetFetch && interceptedBeforeExit === 0) {
            interceptedBeforeExit += 1;
            const signal = init?.signal;
            await new Promise((resolve) => {
              if (signal?.aborted) { resolve(); return; }
              const onAbort = () => resolve();
              signal?.addEventListener?.('abort', onAbort, { once: true });
              chunkGate.promise.then(() => {
                signal?.removeEventListener?.('abort', onAbort);
                resolve();
              });
            });
            if (signal?.aborted) {
              abortedBeforeFull += 1;
              throw new DOMException('Aborted', 'AbortError');
            }
          }
        }
        return origFetch(url, init, ...rest);
      };
      st.after(() => { globalThis.fetch = origFetch; });

      options.welcomePreview = true;
      options.frameScheduler = scheduler;
      options.useWorker = false;
      if (tc.welcomeDirectorOptions) {
        options.welcomeDirectorOptions = tc.welcomeDirectorOptions;
      }

      const world = await pumpUntilSettled(scheduler, null, createWorld(options));
      try {
        // 触发欢迎页 welcomeLite 分块加载，循环推进直到目标分块真实进入受控阻塞态
        world.setWelcomePreview(true);
        await pumpUntilCondition(
          scheduler,
          world,
          () => interceptedBeforeExit >= 1,
          240,
          `${tc.name} (${tc.chunkKey}) 退出欢迎页前进入受控阻塞态`,
        );
        assert.ok(interceptedBeforeExit >= 1, `${tc.name} 切出欢迎页前必须真实拦截到在途 welcomeLite 请求`);

        // 切出欢迎页：旧 welcomeLite 请求必须同步收到 abort，随后发起并完成新的 full 请求
        holdTargetFetch = false;
        exitedWelcome = true;
        world.setWelcomePreview(false, { skipSpawnHydrate: true });
        await flushMicrotasks();
        assert.ok(abortedBeforeFull >= 1, `${tc.name} 被拦截的旧 welcomeLite 请求必须真实收到 abort`);

        const travelPromise = world.quickTravelTo({
          id: tc.poiId,
          destinationAnchorId: tc.anchorId,
        });
        chunkGate.resolve();
        const travel = await pumpUntilSettled(scheduler, world, travelPromise);
        assert.equal(travel.ok, true, `${tc.name} 首次 quickTravelTo 必须成功，实际: ${JSON.stringify(travel)}`);
        assert.equal(travel.reason, null);
        assert.ok(postExitFetches >= 1, `${tc.name} 退出欢迎页后必须真实发起并完成新的 full 请求`);
        assert.equal(world.getState().blocked, null, `${tc.name} 进入后不应处于 blocked 状态`);
      } finally {
        chunkGate.resolve();
        world.dispose();
      }
    });
  }
});

test('WP-1 集成竞态（wuyi -3_0 独立回归）：在途预水合跨 welcomePreview 切换与 scenicCompounds 延迟加载中途切出均必成功', async (t) => {
  await t.test('路径 wuyi (-3_0)：welcomePreview=true 预水合在途阻塞后切 welcomePreview=false 必返回 true', async (st) => {
    const { options, manifest } = fixture(st);
    const chunkPath = manifest.chunks['-3_0'];
    assert.ok(chunkPath, 'manifest 必须包含 -3_0');

    const scheduler = createFrameBudgetScheduler({ now: () => 0 });
    const origFetch = globalThis.fetch;
    const chunkGate = createDeferred();
    let holdTargetFetch = true;
    let interceptedBeforeExit = 0;

    globalThis.fetch = async (url, init, ...rest) => {
      const s = String(url);
      if (s.includes(chunkPath) || s.includes('/-3_0.')) {
        if (holdTargetFetch && interceptedBeforeExit === 0) {
          interceptedBeforeExit += 1;
          const signal = init?.signal;
          await new Promise((resolve) => {
            if (signal?.aborted) { resolve(); return; }
            const onAbort = () => resolve();
            signal?.addEventListener?.('abort', onAbort, { once: true });
            chunkGate.promise.then(() => {
              signal?.removeEventListener?.('abort', onAbort);
              resolve();
            });
          });
          if (signal?.aborted) {
            throw new DOMException('Aborted', 'AbortError');
          }
        }
      }
      return origFetch(url, init, ...rest);
    };
    st.after(() => { globalThis.fetch = origFetch; });

    options.welcomePreview = true;
    options.frameScheduler = scheduler;
    options.useWorker = false;

    const world = await pumpUntilSettled(scheduler, null, createWorld(options));
    try {
      // 模拟 app.mjs enterSinglePlayer()：在 welcomePreview=true 时预先启动出生分块水合
      const preHydrate = world.ensureSpawnChunkHydrated();
      await pumpUntilCondition(
        scheduler,
        world,
        () => interceptedBeforeExit >= 1,
        240,
        'wuyi (-3_0) 退出欢迎页前进入受控阻塞态',
      );
      assert.ok(interceptedBeforeExit >= 1, 'wuyi 切出欢迎页前必须真实拦截到 -3_0 预水合请求');

      holdTargetFetch = false;
      world.setWelcomePreview(false);
      const confirmHydrate = world.ensureSpawnChunkHydrated();
      assert.strictEqual(confirmHydrate, preHydrate, '同代际预水合在途时应复用同一 Promise');

      chunkGate.resolve();
      const hydrated = await pumpUntilSettled(scheduler, world, confirmHydrate);
      assert.equal(hydrated, true, 'wuyi 首次 ensureSpawnChunkHydrated 必须返回 true');
      assert.equal(world.getState().blocked, null, 'wuyi 进入后不应处于 blocked 状态');
    } finally {
      chunkGate.resolve();
      world.dispose();
    }
  });

  await t.test('路径 wuyi (-3_0)：还原浏览器 scenicCompounds 延迟加载，构建中途切出欢迎页自动重试并返回 true', async () => {
    const script = `
      globalThis.__SCENIC_COMPOUNDS_DEFER_LOAD__ = true;
      const assert = (await import('node:assert/strict')).default;
      const { createFrameBudgetScheduler } = await import('./src/frame-budget.mjs');
      const { createWorld } = await import('./src/world.mjs');
      const { fixture } = await import('./tests/helpers/city-route-world.mjs');
      const { isScenicCompoundsLoaded } = await import('./src/scenic-compounds-loader.mjs');

      assert.equal(isScenicCompoundsLoaded(), false, '初始必须模拟浏览器端 scenicCompounds 未加载');
      const cleanups = [];
      const { options, manifest } = fixture({ after: fn => cleanups.push(fn) });
      const origFetch = globalThis.fetch;
      let targetFetches = 0;
      globalThis.fetch = async (url, init, ...rest) => {
        const s = String(url);
        if (s.includes(manifest.chunks['-3_0']) || s.includes('/-3_0.')) {
          targetFetches += 1;
        }
        return origFetch(url, init, ...rest);
      };

      const scheduler = createFrameBudgetScheduler({ now: () => performance.now() });
      options.welcomePreview = true;
      options.frameScheduler = scheduler;
      options.useWorker = false;
      const pump = (w, budget = 64) => {
        scheduler.beginFrame(performance.now());
        scheduler.drainBudget('chunks', { budgetMs: budget });
        w?.pumpStreaming?.();
      };

      let created = false;
      const wp = createWorld(options);
      wp.finally(() => { created = true; });
      for (let i = 0; i < 600 && !created; i++) {
        pump(null, 64);
        await new Promise(r => setImmediate(r));
      }
      const world = await wp;
      try {
        const preHydrate = world.ensureSpawnChunkHydrated();
        let preSettled = false;
        preHydrate.finally(() => { preSettled = true; });
        for (let i = 0; i < 40 && !preSettled; i++) {
          pump(world, 0.5);
          await new Promise(r => setImmediate(r));
          if (targetFetches >= 1 && i >= 4) break;
        }
        assert.ok(targetFetches >= 1, '切出欢迎页前 -3_0 必须已发起首次 fetch');
        assert.equal(preSettled, false, '切出欢迎页前 -3_0 必须仍处于在途构建态');
        assert.equal(isScenicCompoundsLoaded(), false, '切出欢迎页前 scenicCompounds 必须仍处于延迟态');

        world.setWelcomePreview(false);
        const confirmHydrate = world.ensureSpawnChunkHydrated();
        let settled = false;
        confirmHydrate.finally(() => { settled = true; });
        for (let i = 0; i < 600 && !settled; i++) {
          pump(world, 64);
          await new Promise(r => setImmediate(r));
        }
        const hydrated = await confirmHydrate;
        assert.equal(hydrated, true, 'scenicCompounds 切出中止后 hydrateSpawnChunk 必须自动重试并返回 true');
        assert.equal(world.getState().blocked, null, '重试完成后不应处于 blocked 状态');
        assert.ok(targetFetches >= 2, '旧 -3_0 因 stale scenic 中止后必须真实触发第二次 full fetch');
        assert.equal(isScenicCompoundsLoaded(), true, '重试后 scenicCompounds 必须已加载完成');
      } finally {
        world.dispose();
        for (const fn of cleanups.reverse()) fn();
      }
    `;
    await execFileAsync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: projectRoot,
      timeout: 30000,
    });
  });
});

test('WP-1 已发布 welcomeLite entry 升级：欢迎页期间已落盘的 welcomeLite 分块退出后同步淘汰并升级为 full 分块', async (t) => {
  const { options, manifest } = fixture(t);
  const targetKey = '-4_1';
  const chunkPath = manifest.chunks[targetKey];
  assert.ok(chunkPath, `manifest 必须包含 ${targetKey}`);

  const origFetch = globalThis.fetch;
  let targetFetches = 0;
  globalThis.fetch = async (url, init, ...rest) => {
    const s = String(url);
    if (s.includes(chunkPath) || s.includes(`/${targetKey}.`)) {
      targetFetches += 1;
    }
    return origFetch(url, init, ...rest);
  };
  t.after(() => { globalThis.fetch = origFetch; });

  const scheduler = createFrameBudgetScheduler({ now: () => 0 });
  options.welcomePreview = true;
  options.frameScheduler = scheduler;
  options.useWorker = false;

  const world = await pumpUntilSettled(scheduler, null, createWorld(options));
  try {
    // 1. 欢迎页期间让 -4_1（杜甫江阁，非玩家初始出生分块 -3_0）先以 welcomeLite 完成首次 fetch 并发布
    world.setWelcomePreview(true);
    await pumpUntilCondition(
      scheduler,
      world,
      () => {
        const status = world.getBetaRenderState();
        return status.welcomeChunksReady && status.inflightChunks === 0;
      },
      240,
      '欢迎页期间 -4_1 welcomeLite 发布就绪',
    );
    const preExitFetchCount = targetFetches;
    const preExitStatus = world.getBetaRenderState();
    assert.equal(preExitFetchCount, 1, '退出欢迎页前 -4_1 必须恰好完成 1 次 welcomeLite fetch');
    assert.equal(preExitStatus.welcomeChunksReady, true, '退出欢迎页前 -4_1 必须已发布就绪');
    assert.ok(preExitStatus.residentChunks >= 1, '退出欢迎页前必须已有已发布的 welcomeLite 分块驻留');

    // 2. 切到 playing 后显式验证已发布的 -4_1 welcomeLite 分块被淘汰
    // （welcomePreview=false 时 welcomeChunksReady 等价于 entries.has('-4_1') && !failed.has('-4_1')）
    world.setWelcomePreview(false, { skipSpawnHydrate: true });
    await pumpUntilCondition(
      scheduler,
      world,
      () => world.getBetaRenderState().welcomeChunksReady === false,
      240,
      '退出欢迎页后已发布 welcomeLite 分块 (-4_1) 必须被同步淘汰',
    );
    assert.equal(world.getBetaRenderState().welcomeChunksReady, false, '退出欢迎页后 -4_1 welcomeLite 分块必须已从常驻表淘汰');

    // 3. 传送到 -4_1 的 dufu 锚点，验证触发二次 full 重载并具备完整落点能力
    const travelPromise = world.quickTravelTo({
      id: 'cs-prd-8fd28c3acb',
      destinationAnchorId: 'xiangjiang-night:cs-prd-8fd28c3acb:arrival',
    });
    const travel = await pumpUntilSettled(scheduler, world, travelPromise);
    const postExitFetchCount = targetFetches;
    assert.ok(
      postExitFetchCount > preExitFetchCount,
      `退出欢迎页后必须触发 -4_1 二次 full 重载 (pre=${preExitFetchCount}, post=${postExitFetchCount})`,
    );
    assert.equal(world.getBetaRenderState().welcomeChunksReady, true, '二次 full 重载后 -4_1 必须重新发布就绪');
    assert.equal(travel.ok, true, `已发布 welcomeLite 分块升级后 quickTravelTo 必须成功，实际: ${JSON.stringify(travel)}`);
    assert.equal(travel.reason, null);
    assert.equal(world.getState().blocked, null);
  } finally {
    world.dispose();
  }
});

test('V3.2 回归（dufu -4_1 / pozi -4_0）：还原浏览器 scenicCompounds 延迟加载，setWelcomePreview(false, { skipSpawnHydrate: true }) 后立即 quickTravelTo 一次成功', async (t) => {
  const cases = [
    {
      name: 'dufu',
      chunkKey: '-4_1',
      poiId: 'cs-prd-8fd28c3acb',
      anchorId: 'xiangjiang-night:cs-prd-8fd28c3acb:arrival',
    },
    {
      name: 'pozi',
      chunkKey: '-4_0',
      poiId: 'cs-prd-713a4d0628',
      anchorId: 'old-town:cs-prd-713a4d0628:arrival',
    },
  ];

  for (const tc of cases) {
    await t.test(`首次建角直传 ${tc.name} (${tc.chunkKey})`, async () => {
      const script = `
        globalThis.__SCENIC_COMPOUNDS_DEFER_LOAD__ = true;
        const assert = (await import('node:assert/strict')).default;
        const { createFrameBudgetScheduler } = await import('./src/frame-budget.mjs');
        const { createWorld } = await import('./src/world.mjs');
        const { fixture } = await import('./tests/helpers/city-route-world.mjs');
        const { isScenicCompoundsLoaded } = await import('./src/scenic-compounds-loader.mjs');

        assert.equal(isScenicCompoundsLoaded(), false, '初始必须模拟浏览器端 scenicCompounds 未加载');
        const cleanups = [];
        const { options } = fixture({ after: fn => cleanups.push(fn) });
        const scheduler = createFrameBudgetScheduler({ now: () => performance.now() });
        options.welcomePreview = true;
        options.frameScheduler = scheduler;
        options.useWorker = false;
        const pump = (w, budget = 64) => {
          scheduler.beginFrame(performance.now());
          scheduler.drainBudget('chunks', { budgetMs: budget });
          w?.pumpStreaming?.();
        };

        let created = false;
        const wp = createWorld(options);
        wp.finally(() => { created = true; });
        for (let i = 0; i < 600 && !created; i++) {
          pump(null, 64);
          await new Promise(r => setImmediate(r));
        }
        const world = await wp;
        try {
          assert.equal(isScenicCompoundsLoaded(), false, '切出欢迎页前 scenicCompounds 必须仍处于延迟态');
          world.setWelcomePreview(false, { skipSpawnHydrate: true });
          const travelPromise = world.quickTravelTo({
            id: ${JSON.stringify(tc.poiId)},
            destinationAnchorId: ${JSON.stringify(tc.anchorId)},
          });
          let settled = false;
          travelPromise.finally(() => { settled = true; });
          for (let i = 0; i < 600 && !settled; i++) {
            pump(world, 64);
            await new Promise(r => setImmediate(r));
          }
          const travel = await travelPromise;
          assert.equal(travel.ok, true, ${JSON.stringify(`${tc.name} (${tc.chunkKey}) 首次 quickTravelTo 必须一次成功`)} + ': ' + JSON.stringify(travel));
          assert.equal(travel.reason, null);
          assert.equal(world.getState().blocked, null);
          assert.equal(isScenicCompoundsLoaded(), true, '传送完成后 scenicCompounds 必须已加载');
        } finally {
          world.dispose();
          for (const fn of cleanups.reverse()) fn();
        }
      `;
      await execFileAsync(process.execPath, ['--input-type=module', '-e', script], {
        cwd: projectRoot,
        timeout: 30000,
      });
    });
  }
});
