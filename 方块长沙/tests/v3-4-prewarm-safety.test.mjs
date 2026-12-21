import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { createWorld } from '../src/world.mjs';
import { createRenderPipeline } from '../src/render-pipeline.mjs';
import { fixture, rendererFactory } from './helpers/city-route-world.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const worldSrc = fs.readFileSync(path.join(rootDir, 'src', 'world.mjs'), 'utf8');
const pipelineSrc = fs.readFileSync(path.join(rootDir, 'src', 'render-pipeline.mjs'), 'utf8');

function flushAsync(rounds = 8) {
  let p = Promise.resolve();
  for (let i = 0; i < rounds; i++) p = p.then(() => {});
  return p;
}

function makeFakeElement(tag = 'div') {
  const listeners = new Map();
  const children = [];
  return {
    tagName: tag.toUpperCase(),
    style: {},
    dataset: {},
    className: '',
    textContent: '',
    value: '',
    checked: false,
    children,
    parentNode: null,
    appendChild(child) {
      child.parentNode = this;
      children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx >= 0) children.splice(idx, 1);
      child.parentNode = null;
      return child;
    },
    remove() {
      this.parentNode?.removeChild?.(this);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(evt) {
      for (const fn of listeners.get(evt.type) ?? []) fn(evt);
    },
    setAttribute() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
}

test('返修项 1（P0）：预热 shadow 阶段同步抛异常时不逃逸、不卡死且保留 shadowMap.needsUpdate = true', async (t) => {
  const { options } = fixture(t);
  let shadowRenderAttempts = 0;
  let needsUpdateAfterShadowThrow = null;
  let compileCalls = 0;
  const customRenderer = () => {
    const base = rendererFactory();
    const shadowMap = {
      enabled: true,
      needsUpdate: false,
      render() {
        shadowRenderAttempts += 1;
        throw new Error('simulated shadowMap.render synchronous failure');
      },
    };
    return {
      ...base,
      shadowMap,
      compile() { compileCalls += 1; },
      getSize(v) { return v.set(800, 600); },
      getDrawingBufferSize(v) { return v.set(800, 600); },
    };
  };

  let rendererRef = null;
  const world = await createWorld({
    ...options,
    welcomePreview: true,
    useWorker: false,
    useSlicedPipeline: false,
    rendererFactory: (...args) => {
      rendererRef = customRenderer(...args);
      return rendererRef;
    },
  });

  try {
    let becameReady = false;
    for (let i = 0; i < 40; i++) {
      assert.doesNotThrow(() => world.render(16 * (i + 1)), 'render() 绝不可让预热同步异常逃逸');
      if (shadowRenderAttempts === 1 && needsUpdateAfterShadowThrow === null) {
        needsUpdateAfterShadowThrow = rendererRef.shadowMap.needsUpdate;
      }
      if (world.getBetaRenderState().welcomeShadersReady) {
        becameReady = true;
        break;
      }
    }
    assert.ok(compileCalls >= 0);
    assert.equal(shadowRenderAttempts, 1, 'shadow 阶段异常后必须推进到下一阶段，绝不重复卡死在 shadow 阶段');
    assert.equal(needsUpdateAfterShadowThrow, true, 'shadow 阶段异常时必须保留 renderer.shadowMap.needsUpdate = true 供正式渲染恢复');
    assert.equal(becameReady, true, '预热异常隔离后必须推进至 ready 并放行正式渲染');
  } finally {
    world.dispose();
  }
});

test('返修项 1（P0）：预热 materials 阶段同步抛异常时推进至后续阶段并最终放行正式渲染', async (t) => {
  const { options } = fixture(t);
  let compileAttempts = 0;
  const customRenderer = () => ({
    ...rendererFactory(),
    compile() {
      compileAttempts += 1;
      throw new Error('simulated compile synchronous failure');
    },
    getSize(v) { return v.set(800, 600); },
    getDrawingBufferSize(v) { return v.set(800, 600); },
  });

  const world = await createWorld({
    ...options,
    welcomePreview: true,
    useWorker: false,
    useSlicedPipeline: false,
    rendererFactory: customRenderer,
  });

  try {
    let becameReady = false;
    for (let i = 0; i < 20; i++) {
      assert.doesNotThrow(() => world.render(16 * (i + 1)));
      if (world.getBetaRenderState().welcomeShadersReady) {
        becameReady = true;
        break;
      }
    }
    assert.ok(compileAttempts >= 1, '应已触发 materials 阶段 compile 异常');
    assert.equal(becameReady, true, 'materials 异常隔离后必须推进到 ready 放行正式渲染');
  } finally {
    world.dispose();
  }
});

test('返修项 1（源码契约）：预热各阶段与 render 外层均具备独立异常隔离与明确失败原因', () => {
  assert.match(worldSrc, /welcomePrewarmFallbackReason\s*=\s*'materials-error'/);
  assert.match(worldSrc, /welcomePrewarmFallbackReason\s*=\s*'shadow-error'/);
  assert.match(worldSrc, /welcomePrewarmFallbackReason\s*=\s*'planar-error'/);
  assert.match(worldSrc, /welcomePrewarmFallbackReason\s*=\s*'post-error'/);
  assert.match(worldSrc, /welcomePrewarmFallbackReason\s*=\s*'warmup-error'/);
});

test('返修项 2（P1）：水面与城市微细节动态 import 回调按 g4SyncGen 与实时画质/配置校验，切低画质后不误挂载', async (t) => {
  assert.match(worldSrc, /let g4SyncGen\s*=\s*0;/);
  assert.match(worldSrc, /const gen\s*=\s*\+\+g4SyncGen;/);
  assert.match(worldSrc, /gen !== g4SyncGen/);

  const { options } = fixture(t);
  const world = await createWorld({
    ...options,
    welcomePreview: false,
    useWorker: false,
    useSlicedPipeline: false,
    artProfile: 'legacy',
    quality: 'low',
  });

  try {
    // 1) 切到 gen4 + high 发起动态 import，在微任务完成前立即切回 low
    world.setArtProfile('next-gen4-showcase', { qualityTier: 'high' });
    world.setQuality('low');

    await new Promise(resolve => setTimeout(resolve, 60));
    await flushAsync();

    assert.equal(world.debug.g4.waterMicroDetail, null, '切回 low 后过期 waterMicroDetail 异步回调绝不可挂载');
    assert.equal(world.debug.g4.cityLifeMicro, null, '切回 low 后过期 cityLifeMicro 异步回调绝不可挂载');

    // 2) 切到 high 后在微任务完成前立刻升级为 ultra，确认按实时 ultra 挂载
    world.setQuality('high');
    world.setQuality('ultra');

    await new Promise(resolve => setTimeout(resolve, 80));
    await flushAsync();

    assert.ok(world.debug.g4.waterMicroDetail, '最新代际应成功挂载 waterMicroDetail');
    assert.ok(world.debug.g4.cityLifeMicro, '最新代际应成功挂载 cityLifeMicro');
  } finally {
    world.dispose();
  }
});

test('返修项 3（P1）：Cinema HUD 加载期间 setVisible(false) 与连续 toggle / F8 保持最新期望可见性', async (t) => {
  assert.match(worldSrc, /let cinemaHudDesiredVisible\s*=\s*null;/);

  const { options } = fixture(t);
  const keyListeners = new Set();
  const fakeBody = makeFakeElement('body');
  const fakeDoc = {
    body: fakeBody,
    defaultView: {
      innerWidth: 800,
      innerHeight: 600,
      addEventListener(type, fn) { if (type === 'keydown') keyListeners.add(fn); },
      removeEventListener(type, fn) { if (type === 'keydown') keyListeners.delete(fn); },
    },
    createElement(tag) { return makeFakeElement(tag); },
  };

  // 场景 A：setVisible(true) 后在加载期间立刻 setVisible(false)
  const worldA = await createWorld({
    ...options,
    canvas: { ...options.canvas, ownerDocument: fakeDoc },
    welcomePreview: false,
    useWorker: false,
    useSlicedPipeline: false,
  });
  try {
    worldA.debug.g4CinemaHud.setVisible(true);
    worldA.debug.g4CinemaHud.setVisible(false);
    await new Promise(resolve => setTimeout(resolve, 60));
    await flushAsync();
    assert.equal(worldA.debug.g4CinemaHud.isVisible(), false, '加载期间 setVisible(false) 后绝不可误打开');
    worldA.debug.g4CinemaHud.setVisible(true);
    assert.equal(worldA.debug.g4CinemaHud.isVisible(), true, '实例就绪后再次 setVisible(true) 应同步打开');
  } finally {
    worldA.dispose();
  }

  // 场景 B：未就绪时连续 toggle() 两次（开 -> 关）
  const worldB = await createWorld({
    ...options,
    canvas: { ...options.canvas, ownerDocument: fakeDoc },
    welcomePreview: false,
    useWorker: false,
    useSlicedPipeline: false,
  });
  try {
    worldB.debug.g4CinemaHud.toggle();
    worldB.debug.g4CinemaHud.toggle();
    await new Promise(resolve => setTimeout(resolve, 60));
    await flushAsync();
    assert.equal(worldB.debug.g4CinemaHud.isVisible(), false, '加载期间连续 toggle 两次应保持关闭');

    // 场景 C：未就绪时连续按 3 次 F8（开 -> 关 -> 开）
    worldB.dispose();
  } finally {
    worldB.dispose();
  }

  keyListeners.clear();
  const worldC = await createWorld({
    ...options,
    canvas: { ...options.canvas, ownerDocument: fakeDoc },
    welcomePreview: false,
    useWorker: false,
    useSlicedPipeline: false,
  });
  try {
    for (let i = 0; i < 3; i++) {
      for (const fn of [...keyListeners]) fn({ key: 'F8', preventDefault() {} });
    }
    await new Promise(resolve => setTimeout(resolve, 60));
    await flushAsync();
    assert.equal(worldC.debug.g4CinemaHud.isVisible(), true, '加载期间连续 3 次 F8 应最终保持打开');
  } finally {
    worldC.dispose();
  }
});

test('返修项 4（MINOR）：render-pipeline 失败的后处理 Pass 记入独立 failedPostPasses 并在 contextRestored/dispose 清理', () => {
  assert.match(pipelineSrc, /let failedPostPasses\s*=\s*new WeakSet\(\);/);
  assert.match(pipelineSrc, /warmedPostPasses\.has\(pass\) \|\| failedPostPasses\.has\(pass\)/);

  const renderer = {
    capabilities: { isWebGL2: true, maxSamples: 4 },
    extensions: { has: () => true },
    getContext: () => ({
      FRAMEBUFFER: 36160,
      FRAMEBUFFER_COMPLETE: 36053,
      checkFramebufferStatus: () => 36053,
      getError: () => 0,
    }),
    getDrawingBufferSize: (v) => v.set(640, 360),
    getRenderTarget: () => null,
    setRenderTarget() {},
    render() {},
    toneMapping: THREE.ACESFilmicToneMapping,
    autoClear: true,
  };
  const pipeline = createRenderPipeline(renderer);
  let failingCalls = 0;
  let okCalls = 0;
  const failingPass = () => {
    failingCalls += 1;
    throw new Error('simulated post pass error');
  };
  const okPass = () => {
    okCalls += 1;
  };
  pipeline.addPass('afterScene', failingPass, 'failingPass');
  pipeline.addPass('afterScene', okPass, 'okPass');

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const opts = { quality: 'high', bloom: true };

  // 第一次预热：failingPass 抛错被记入 failedPostPasses，okPass 成功记入 warmedPostPasses
  assert.equal(pipeline.warmupPostPassesStep(scene, camera, opts, 4), true);
  assert.equal(failingCalls, 1);
  assert.equal(okCalls, 1);

  // 第二次预热：两者均不再重复执行（失败的 Pass 不会无限重试）
  assert.equal(pipeline.warmupPostPassesStep(scene, camera, opts, 4), true);
  assert.equal(failingCalls, 1, '失败的 Pass 必须被 failedPostPasses 跳过，不再无限重试');
  assert.equal(okCalls, 1);

  // contextRestored 清理 warmedPostPasses 与 failedPostPasses 后重新允许预热尝试
  pipeline.contextRestored();
  assert.equal(pipeline.warmupPostPassesStep(scene, camera, opts, 4), true);
  assert.equal(failingCalls, 2, 'contextRestored 后应清理 failedPostPasses 并允许重新预热');
  assert.equal(okCalls, 2);

  pipeline.dispose();
});
