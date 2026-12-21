import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { createWorld } from '../src/world.mjs';
import { createRenderPipeline } from '../src/render-pipeline.mjs';
import { fixture } from './helpers/city-route-world.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const appSrc = fs.readFileSync(path.join(rootDir, 'src', 'app.mjs'), 'utf8');

function createDeferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function flushMicrotasks(rounds = 8) {
  let p = Promise.resolve();
  for (let i = 0; i < rounds; i++) p = p.then(() => {});
  return p;
}

function extractLazyPanelCoordinator(src) {
  const start = src.indexOf('function createLazyPanelCoordinator(');
  assert.ok(start >= 0, 'Expected function createLazyPanelCoordinator in src/app.mjs');
  const bodyStart = src.indexOf('){', start);
  assert.ok(bodyStart > start, 'Expected function body brace for createLazyPanelCoordinator');
  let depth = 0;
  let end = -1;
  for (let i = bodyStart + 1; i < src.length; i++) {
    const ch = src[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }
  assert.ok(end > start, 'Expected balanced braces for createLazyPanelCoordinator');
  const fnSrc = src.slice(start, end);
  return new Function(`${fnSrc}\nreturn createLazyPanelCoordinator;`)();
}

test('返修项 1：五一分块数据快于 wuyi.mjs 动态导入时，prepare 必须等待模块就绪并完整渲染五一精细建筑', async (t) => {
  const { options, manifest } = fixture(t);
  const wuyiGate = createDeferred();
  let wuyiLoadStarted = 0;
  let wuyiChunkFetchedAt = 0;
  let wuyiModuleResolvedAt = 0;
  let detailHits = 0;
  let decorateHits = 0;
  const detailedIds = [];

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, ...rest) => {
    const res = await origFetch(url, ...rest);
    if (String(url).includes('-3_0')) {
      wuyiChunkFetchedAt = Date.now();
    }
    return res;
  };
  t.after(() => { globalThis.fetch = origFetch; });

  const wuyiModuleLoader = async () => {
    wuyiLoadStarted += 1;
    await wuyiGate.promise;
    const realMod = await import('../src/wuyi.mjs');
    wuyiModuleResolvedAt = Date.now();
    return {
      ...realMod,
      createWuyiKit(kitOpts) {
        const kit = realMod.createWuyiKit(kitOpts);
        return {
          ...kit,
          detailBuilding(...args) {
            const result = kit.detailBuilding(...args);
            if (result) {
              detailHits += 1;
              if (args[0]?.id != null) detailedIds.push(String(args[0].id));
            }
            return result;
          },
          decorate(...args) {
            const result = kit.decorate(...args);
            if (result) decorateHits += 1;
            return result;
          },
        };
      },
    };
  };

  // 将出生点置于五一分块 -3_0（平和堂附近），确保首帧直接请求五一分块
  const wuyiManifest = {
    ...manifest,
    start: { x: -2780, z: 200 },
  };
  const worldPromise = createWorld({
    ...options,
    manifest: wuyiManifest,
    welcomePreview: false,
    useWorker: false,
    useSlicedPipeline: false,
    wuyiModuleLoader,
  });

  // 等待 -3_0 分块数据先于 wuyi.mjs 返回
  for (let i = 0; i < 40 && (wuyiChunkFetchedAt === 0 || wuyiLoadStarted === 0); i++) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.ok(wuyiLoadStarted >= 1, '应已并行启动 wuyi.mjs 动态加载');
  assert.ok(wuyiChunkFetchedAt > 0, '五一分块数据应已先于 wuyi.mjs 到达');
  assert.equal(detailHits, 0, 'wuyi.mjs 尚未就绪前不应跳过构建');

  // 放行延迟到达的 wuyi.mjs
  await new Promise(resolve => setTimeout(resolve, 20));
  wuyiGate.resolve();

  const world = await worldPromise;
  try {
    assert.ok(wuyiModuleResolvedAt >= wuyiChunkFetchedAt, 'wuyi.mjs 必须晚于分块数据到达以复现竞态');
    assert.ok(detailHits > 0, 'wuyi.mjs 晚到后仍必须调用真实 detailBuilding() 渲染五一精细建筑');
    assert.ok(decorateHits > 0, 'wuyi.mjs 晚到后仍必须调用真实 decorate() 渲染五一商圈装饰');
    assert.ok(detailedIds.includes('52072595'), '应包含平和堂 (52072595) 精细建筑');
  } finally {
    world.dispose();
  }
});

test('返修项 1（容错）：wuyi.mjs 离线加载失败时不触发 unhandledrejection 且不阻断五一分块构建', async (t) => {
  const { options, manifest } = fixture(t);
  const unhandled = [];
  const onUnhandled = reason => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  t.after(() => process.off('unhandledRejection', onUnhandled));

  const world = await createWorld({
    ...options,
    manifest: { ...manifest, start: { x: -2780, z: 200 } },
    welcomePreview: false,
    useWorker: false,
    useSlicedPipeline: false,
    wuyiModuleLoader: async () => {
      throw new Error('simulated offline wuyi import failure');
    },
  });
  try {
    await flushMicrotasks();
    assert.equal(unhandled.length, 0, 'wuyi.mjs 加载失败绝不可触发 unhandledrejection');
  } finally {
    world.dispose();
  }
});

test('返修项 2（源码契约）：app.mjs 四处 lan-panel.mjs 入口统一接入 createLazyPanelCoordinator，消除裸 .then()', () => {
  assert.match(appSrc, /function createLazyPanelCoordinator\s*\(/);
  assert.match(appSrc, /const carpoolPanelLoader=createLazyPanelCoordinator\(/);
  assert.match(appSrc, /const onlinePanelsLoader=createLazyPanelCoordinator\(/);
  assert.match(appSrc, /const lanPanelLoader=createLazyPanelCoordinator\(/);
  assert.doesNotMatch(appSrc, /void\s+loadLanPanelModule\(\)\.then\(/);
  assert.doesNotMatch(appSrc, /void\s+ensureOnlinePanelsLoaded\(\)\.then\(/);
  assert.doesNotMatch(appSrc, /void\s+lanPanelPromise\.then\(/);
});

test('返修项 2（生产逻辑回归）：失败零 unhandledrejection + 触发错误反馈 + 失败后重试成功 + 连续点击合并为单次打开', async (t) => {
  const createLazyPanelCoordinator = extractLazyPanelCoordinator(appSrc);
  const unhandled = [];
  const onUnhandled = reason => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  t.after(() => process.off('unhandledRejection', onUnhandled));

  // ① 动态导入失败不触发 unhandledrejection 且触发错误反馈
  let attempts = 0;
  const errors = [];
  const opened = [];
  const gate1 = createDeferred();
  const gate2 = createDeferred();

  const coordinator = createLazyPanelCoordinator({
    load: async () => {
      attempts += 1;
      if (attempts === 1) {
        await gate1.promise;
        throw new Error('network error loading lan-panel.mjs');
      }
      await gate2.promise;
      return {
        open(target) { opened.push(target); },
        requireAccount(_trigger, resume) { resume?.(); return false; },
      };
    },
    onError: err => errors.push(err.message),
  });

  // 第一次点击期间失败
  const pFail = coordinator.run(panel => panel.open('first-attempt'));
  gate1.reject(new Error('network error loading lan-panel.mjs'));
  const failRes = await pFail;
  await flushMicrotasks();

  assert.equal(failRes, null, '失败时协调器应安全返回 null');
  assert.equal(unhandled.length, 0, '绝不可触发 unhandledrejection');
  assert.deepEqual(errors, ['network error loading lan-panel.mjs'], '必须向用户触发错误反馈');
  assert.equal(opened.length, 0, '失败时不应打开面板');
  assert.equal(coordinator.getInstance(), null, '失败后实例缓存必须为空');

  // ② 失败后重试 + ③ 加载期间连续点击 3 次，合并为仅执行最新一次打开
  const pRetry1 = coordinator.run(panel => panel.open('click-1'));
  const pRetry2 = coordinator.run(panel => panel.open('click-2'));
  const pRetry3 = coordinator.run(panel => panel.open('click-3'));
  assert.equal(pRetry1, pRetry2, '在途加载应共享同一 Promise');
  assert.equal(pRetry2, pRetry3, '在途加载应共享同一 Promise');

  gate2.resolve();
  const inst = await pRetry3;
  await flushMicrotasks();

  assert.equal(attempts, 2, '失败清缓存后重试应发起第 2 次加载，且 3 次连续点击不重复加载');
  assert.ok(inst, '重试后应返回真实面板实例');
  assert.deepEqual(opened, ['click-3'], '加载期间连续点击 3 次必须合并为单次打开且仅执行最新动作');
  assert.equal(unhandled.length, 0, '全程零 unhandledrejection');

  // 已加载后再次点击同步生效
  coordinator.run(panel => panel.open('after-loaded'));
  assert.deepEqual(opened, ['click-3', 'after-loaded']);
});

test('返修项 2（requireAccount 场景）：加载失败给出清晰提示并允许再次点击成功触发登录', async (t) => {
  const createLazyPanelCoordinator = extractLazyPanelCoordinator(appSrc);
  const unhandled = [];
  const onUnhandled = reason => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  t.after(() => process.off('unhandledRejection', onUnhandled));

  let attempts = 0;
  const toasts = [];
  let resumed = 0;
  let signInCalls = 0;
  const loader = createLazyPanelCoordinator({
    load: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('chunk 503');
      return {
        requireAccount(trigger, resume) {
          signInCalls += 1;
          if (trigger === 'auto-pass') return false;
          resume?.();
          return true;
        },
      };
    },
    onError: () => toasts.push('default-error'),
  });

  function requireAccount(trigger, resume) {
    const loaded = loader.getInstance();
    if (loaded) return loaded.requireAccount(trigger, resume);
    void loader.run(
      panel => { if (!panel.requireAccount(trigger, resume)) resume?.(); },
      { onError: () => toasts.push('登录面板加载失败，请再次点击重试。') },
    );
    return true;
  }

  assert.equal(requireAccount('btn-1', () => { resumed += 1; }), true);
  await flushMicrotasks();
  assert.deepEqual(toasts, ['登录面板加载失败，请再次点击重试。']);
  assert.equal(unhandled.length, 0);
  assert.equal(signInCalls, 0);

  // 再次点击重试成功
  assert.equal(requireAccount('btn-2', () => { resumed += 1; }), true);
  await flushMicrotasks();
  assert.equal(attempts, 2);
  assert.equal(signInCalls, 1);
  assert.equal(resumed, 1);
  assert.equal(unhandled.length, 0);
});

test('返修项 3：render-pipeline withWarmupTarget 降级分支纳入 finally，异常时仍恢复 renderTarget 与 toneMapping', () => {
  const initialTarget = { id: 'initial-rt' };
  let currentTarget = initialTarget;
  const renderer = {
    toneMapping: THREE.ACESFilmicToneMapping,
    toneMappingExposure: 1,
    capabilities: { maxSamples: 4 },
    extensions: { has: () => false },
    getRenderTarget: () => currentTarget,
    setRenderTarget(target) { currentTarget = target; },
    getDrawingBufferSize(out) { return out.set(800, 600); },
    getContext: () => ({}),
  };

  const pipeline = createRenderPipeline(renderer);

  // 1) !willUseHdrTarget 降级分支正常返回且修改了状态
  let receivedFlag = null;
  pipeline.withWarmupTarget({ quality: 'low' }, isHdr => {
    receivedFlag = isHdr;
    renderer.setRenderTarget({ id: 'mutated-rt' });
    renderer.toneMapping = THREE.NoToneMapping;
  });
  assert.equal(receivedFlag, false, 'quality=low 应走降级分支 fn(false)');
  assert.equal(currentTarget, initialTarget, '降级分支正常结束后必须恢复 renderTarget');
  assert.equal(renderer.toneMapping, THREE.ACESFilmicToneMapping, '降级分支正常结束后必须恢复 toneMapping');

  // 2) !willUseHdrTarget 降级分支抛出异常
  assert.throws(() => {
    pipeline.withWarmupTarget({ quality: 'low' }, () => {
      renderer.setRenderTarget({ id: 'mutated-on-throw' });
      renderer.toneMapping = THREE.LinearToneMapping;
      throw new Error('warmup callback boom');
    });
  }, /warmup callback boom/);
  assert.equal(currentTarget, initialTarget, '降级分支抛错后仍必须恢复 renderTarget');
  assert.equal(renderer.toneMapping, THREE.ACESFilmicToneMapping, '降级分支抛错后仍必须恢复 toneMapping');
});
