import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createRenderPipeline } from '../src/render-pipeline.mjs';
import { createColorGrading } from '../src/color-grading.mjs';
import {
  QUALITY_TIERS,
  QUALITY_TIER_BUDGETS,
  createQualityGovernor,
} from '../src/quality-governor.mjs';
import { computePercentile } from '../src/frame-metrics.mjs';
import { createCascadedShadows } from '../src/cascaded-shadows.mjs';
import { createWorld } from '../src/world.mjs';
import { createSourceModelKit } from '../src/source-model-sites.mjs';

function makePipelineFixture({ float = true, failAll = false, parallelCompile = false, width = 1280, height = 720 } = {}) {
  let active = null;
  let w = width;
  let h = height;
  const targets = new Set();
  const compileCalls = [];
  const renderInfo = { calls: 0 };
  const info = { render: renderInfo, autoReset: true, reset() { renderInfo.calls = 0; } };
  const gl = {
    FRAMEBUFFER: 1,
    FRAMEBUFFER_COMPLETE: 2,
    getExtension: () => null,
    getParameter: () => false,
    checkFramebufferStatus: () => (failAll ? 0 : 2),
  };
  const renderer = {
    info,
    autoClear: true,
    toneMapping: THREE.AgXToneMapping,
    toneMappingExposure: 1.0,
    capabilities: { maxSamples: 4 },
    extensions: {
      has: (name) => {
        if (name === 'EXT_color_buffer_float') return float;
        if (name === 'KHR_parallel_shader_compile') return parallelCompile;
        return false;
      },
    },
    getRenderTarget: () => active,
    getContext: () => gl,
    getDrawingBufferSize: (size) => size.set(w, h),
    setRenderTarget(value) {
      active = value;
      if (value && !targets.has(value)) {
        targets.add(value);
        value.addEventListener('dispose', () => targets.delete(value));
      }
    },
    render() {
      if (info.autoReset) info.reset();
      renderInfo.calls++;
    },
    ...(parallelCompile ? {
      compileAsync(scene, camera) {
        compileCalls.push({
          target: active,
          toneMapping: this.toneMapping,
          material: scene.children[0]?.material,
          camera,
        });
        return Promise.resolve();
      },
    } : {}),
  };
  const pipeline = createRenderPipeline(renderer);
  return {
    renderer,
    pipeline,
    targets,
    compileCalls,
    resize(nw, nh) { w = nw; h = nh; pipeline.resize(); },
  };
}

test('withWarmupTarget configures NoToneMapping on HDR and outputCurve + grading.bind on Direct/Mobile/Low, restoring state on return and throw', () => {
  const f = makePipelineFixture();
  try {
    // 1. HDR path: binds HDR target and forces THREE.NoToneMapping, restoring AgXToneMapping afterward
    let observedHdr = null;
    const hdrResult = f.pipeline.withWarmupTarget({ quality: 'high', hour: 20, toneMapping: 'agx', lutEnabled: true }, (usedHdr) => {
      observedHdr = {
        usedHdr,
        target: f.renderer.getRenderTarget(),
        toneMapping: f.renderer.toneMapping,
      };
      return 'hdr-ok';
    });
    assert.equal(hdrResult, 'hdr-ok');
    assert.equal(observedHdr.usedHdr, true);
    assert.ok(observedHdr.target?.isWebGLRenderTarget);
    assert.equal(observedHdr.toneMapping, THREE.NoToneMapping);
    assert.equal(f.renderer.getRenderTarget(), null);
    assert.equal(f.renderer.toneMapping, THREE.AgXToneMapping);

    // 2. Direct/Mobile/Low path with AgX + LUT: sets CustomToneMapping and binds scene materials
    const scene = new THREE.Scene();
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff });
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(), mat));
    let observedDirect = null;
    const directRes = f.pipeline.withWarmupTarget(
      { quality: 'low', hour: 12, toneMapping: 'agx', lutEnabled: true, scene, sceneRevision: 1 },
      (usedHdr) => {
        observedDirect = {
          usedHdr,
          target: f.renderer.getRenderTarget(),
          toneMapping: f.renderer.toneMapping,
        };
        const shader = { uniforms: {} };
        mat.onBeforeCompile(shader, f.renderer);
        observedDirect.hasGradeUniforms = Boolean(shader.uniforms.cityToneCurve && shader.uniforms.cityLutEnabled);
        observedDirect.cityToneCurve = shader.uniforms.cityToneCurve?.value;
        observedDirect.cityLutEnabled = shader.uniforms.cityLutEnabled?.value;
        return 'direct-ok';
      },
    );
    assert.equal(directRes, 'direct-ok');
    assert.equal(observedDirect.usedHdr, false);
    assert.equal(observedDirect.target, null);
    assert.equal(observedDirect.toneMapping, THREE.CustomToneMapping);
    assert.equal(observedDirect.hasGradeUniforms, true);
    assert.equal(observedDirect.cityToneCurve, 0);
    assert.equal(observedDirect.cityLutEnabled, true);
    assert.equal(f.renderer.toneMapping, THREE.AgXToneMapping);

    // 3. Direct path with single material binding (O(1) per-material warmup)
    const singleMat = new THREE.MeshStandardMaterial({ color: 0x88aacc });
    let singleBound = false;
    f.pipeline.withWarmupTarget(
      { quality: 'low', toneMapping: 'aces', lutEnabled: true, material: singleMat },
      (usedHdr) => {
        assert.equal(usedHdr, false);
        assert.equal(f.renderer.toneMapping, THREE.CustomToneMapping);
        const shader = { uniforms: {} };
        singleMat.onBeforeCompile(shader, f.renderer);
        singleBound = shader.uniforms.cityToneCurve?.value === 1 && shader.uniforms.cityLutEnabled?.value === true;
      },
    );
    assert.equal(singleBound, true);

    // 4. Direct path with ACES + LUT disabled uses native ACESFilmicToneMapping
    f.pipeline.withWarmupTarget({ quality: 'low', toneMapping: 'aces', lutEnabled: false }, (usedHdr) => {
      assert.equal(usedHdr, false);
      assert.equal(f.renderer.toneMapping, THREE.ACESFilmicToneMapping);
    });
    assert.equal(f.renderer.toneMapping, THREE.AgXToneMapping);

    // 5. Exception safety: restores toneMapping and renderTarget even when fn throws
    assert.throws(() => {
      f.pipeline.withWarmupTarget({ quality: 'high', hour: 20, toneMapping: 'agx' }, () => {
        assert.equal(f.renderer.toneMapping, THREE.NoToneMapping);
        throw new Error('warmup-abort');
      });
    }, /warmup-abort/);
    assert.equal(f.renderer.getRenderTarget(), null);
    assert.equal(f.renderer.toneMapping, THREE.AgXToneMapping);

    mat.dispose();
    singleMat.dispose();
  } finally {
    f.pipeline.dispose();
  }

  // 6. Bad condition: framebuffer allocation fails -> falls back to direct warmup with CustomToneMapping & restores cleanly
  const bad = makePipelineFixture({ failAll: true });
  try {
    const mat = new THREE.MeshStandardMaterial();
    let fallbackState = null;
    bad.pipeline.withWarmupTarget(
      { quality: 'high', hour: 20, toneMapping: 'agx', lutEnabled: true, material: mat },
      (usedHdr) => {
        const shader = { uniforms: {} };
        mat.onBeforeCompile(shader, bad.renderer);
        fallbackState = {
          usedHdr,
          toneMapping: bad.renderer.toneMapping,
          target: bad.renderer.getRenderTarget(),
          bound: Boolean(shader.uniforms.cityToneCurve),
        };
      },
    );
    assert.deepEqual(fallbackState, {
      usedHdr: false,
      toneMapping: THREE.CustomToneMapping,
      target: null,
      bound: true,
    });
    assert.equal(bad.renderer.toneMapping, THREE.AgXToneMapping);
    mat.dispose();
  } finally {
    bad.pipeline.dispose();
  }

  // 7. warmupScreenPasses syncs options.toneMapping ('agx') before compiling output composite
  const par = makePipelineFixture({ parallelCompile: true });
  try {
    par.pipeline.warmupScreenPasses({ quality: 'high', hour: 20, toneMapping: 'agx', lutEnabled: false });
    const compositeCall = par.compileCalls.at(-1);
    assert.equal(compositeCall.target, null);
    assert.equal(compositeCall.toneMapping, THREE.CustomToneMapping);
    assert.equal(par.renderer.toneMapping, THREE.AgXToneMapping);
  } finally {
    par.pipeline.dispose();
  }
});

test('grading.bindScene skips traversal when sceneRevision is unchanged, binds hidden nodes on mount, and re-binds on increment', () => {
  const renderer = {};
  const grading = createColorGrading(renderer);
  const scene = new THREE.Scene();
  const visibleMat = new THREE.MeshStandardMaterial();
  const hiddenMat = new THREE.MeshStandardMaterial();
  const visibleMesh = new THREE.Mesh(new THREE.BoxGeometry(), visibleMat);
  const hiddenMesh = new THREE.Mesh(new THREE.BoxGeometry(), hiddenMat);
  hiddenMesh.visible = false;
  scene.add(visibleMesh, hiddenMesh);

  let traverseCalls = 0;
  let traverseVisibleCalls = 0;
  const origTraverse = scene.traverse.bind(scene);
  const origTraverseVisible = scene.traverseVisible.bind(scene);
  scene.traverse = (cb) => { traverseCalls++; return origTraverse(cb); };
  scene.traverseVisible = (cb) => { traverseVisibleCalls++; return origTraverseVisible(cb); };

  grading.sync({ toneMapping: 'agx', lutEnabled: false });

  // First bind at rev 1 traverses once and binds BOTH visible and hidden meshes
  grading.bindScene(scene, 1);
  assert.equal(traverseCalls, 1);
  assert.equal(traverseVisibleCalls, 0);

  // Subsequent 50 frames at rev 1 do ZERO traversals
  for (let i = 0; i < 50; i++) grading.bindScene(scene, 1);
  assert.equal(traverseCalls, 1);

  // Hidden mesh becoming visible later already has valid grading uniforms!
  hiddenMesh.visible = true;
  const hiddenShader = { uniforms: {} };
  hiddenMat.onBeforeCompile(hiddenShader, renderer);
  assert.equal(hiddenShader.uniforms.cityToneCurve.value, 0);

  // New mesh mounted + revision increment triggers re-bind
  const addedMat = new THREE.MeshStandardMaterial();
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(), addedMat));
  grading.bindScene(scene, 2);
  assert.equal(traverseCalls, 2);
  const addedShader = { uniforms: {} };
  addedMat.onBeforeCompile(addedShader, renderer);
  assert.equal(addedShader.uniforms.cityToneCurve.value, 0);

  // overrideMaterial is bound even when sceneRevision is unchanged
  const overrideMat = new THREE.MeshStandardMaterial();
  scene.overrideMaterial = overrideMat;
  grading.bindScene(scene, 2);
  assert.equal(traverseCalls, 2);
  const overrideShader = { uniforms: {} };
  overrideMat.onBeforeCompile(overrideShader, renderer);
  assert.equal(overrideShader.uniforms.cityToneCurve.value, 0);
  scene.overrideMaterial = null;

  // Backwards compatibility: omitting sceneRevision always uses traverseVisible
  grading.bindScene(scene);
  grading.bindScene(scene);
  assert.equal(traverseVisibleCalls, 2);

  // release() resets cached revisions so next rev 2 bind re-traverses cleanly
  grading.release();
  grading.bindScene(scene, 2);
  assert.equal(traverseCalls, 3);

  // Integration through renderPipeline.render() in direct mode
  const f = makePipelineFixture();
  try {
    const pScene = new THREE.Scene();
    const pCam = new THREE.PerspectiveCamera();
    let pTraversals = 0;
    const origPTraverse = pScene.traverse.bind(pScene);
    pScene.traverse = (cb) => { pTraversals++; return origPTraverse(cb); };
    for (let i = 0; i < 20; i++) {
      f.pipeline.render(pScene, pCam, { quality: 'low', toneMapping: 'agx', lutEnabled: true, sceneRevision: 7 });
    }
    assert.equal(pTraversals, 1, 'steady-state direct frames with same sceneRevision traverse only once');
    f.pipeline.render(pScene, pCam, { quality: 'low', toneMapping: 'agx', lutEnabled: true, sceneRevision: 8 });
    assert.equal(pTraversals, 2, 'incrementing sceneRevision triggers a single re-bind');
  } finally {
    f.pipeline.dispose();
  }

  visibleMat.dispose();
  hiddenMat.dispose();
  addedMat.dispose();
  overrideMat.dispose();
});

test('qualityGovernor O(1) ring buffer matches brute-force sorted oracle across 60/120/240/1000Hz and exposes getState/evaluate', () => {
  // Deterministic PRNG for reproducible stress testing
  let seed = 0x51a7c0de;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };

  for (const hz of [60, 120, 240, 1000]) {
    const dt = 1000 / hz;
    const gov = createQualityGovernor({ initialTier: 'high' });

    // Brute-force reference oracle matching the original sorted implementation
    const oracleWindowMs = 3_000;
    let oracleTierIdx = QUALITY_TIERS.indexOf('high');
    let oracleSamples = [];
    let oracleNow = 0;
    let oracleHasClock = false;
    let oracleDownStreak = 0;
    let oracleUpStreak = 0;
    let oracleCooldown = 0;
    let oracleTransitions = 0;

    // 14 seconds total covering spikes, steady slowdown (triggers downgrade), cooldown, fast recovery, and pause
    const totalSteps = Math.min(Math.round(hz * 14), 5000);
    for (let i = 0; i < totalSteps; i++) {
      const tSec = (i * dt) / 1000;
      // Inject an inactive frame midway to test window clear parity
      if (i === Math.floor(totalSteps * 0.55)) {
        gov.recordFrame(0, { active: false });
        oracleSamples = [];
        oracleDownStreak = 0;
        oracleUpStreak = 0;
        continue;
      }
      let frameMs;
      if (tSec < 2) frameMs = 13 + rand() * 4;
      else if (tSec < 7.5) frameMs = 19.5 + (i % 7) * 0.8 + rand() * 2;
      else if (tSec < 9) frameMs = 14 + rand() * 3;
      else frameMs = 7 + rand() * 3;

      const prevOracleNow = oracleNow;
      oracleNow += dt;
      const stepMs = oracleHasClock ? Math.max(0, oracleNow - prevOracleNow) : dt;
      oracleHasClock = true;
      gov.recordFrame(frameMs, { nowMs: oracleNow, dtMs: dt });

      oracleSamples.push({ t: oracleNow, ms: frameMs });
      const cutoff = oracleNow - oracleWindowMs;
      while (oracleSamples.length && oracleSamples[0].t < cutoff) oracleSamples.shift();
      const vals = oracleSamples.map(s => s.ms);
      const p95 = computePercentile(vals, 95);
      if (oracleCooldown > 0) {
        oracleCooldown = Math.max(0, oracleCooldown - stepMs);
        oracleDownStreak = 0;
        oracleUpStreak = 0;
      } else if (p95 > 18.5) {
        oracleDownStreak += stepMs;
        oracleUpStreak = 0;
        if (oracleDownStreak >= 4_000 && oracleTierIdx < QUALITY_TIERS.length - 1) {
          oracleTierIdx++;
          oracleSamples = [];
          oracleDownStreak = 0;
          oracleUpStreak = 0;
          oracleCooldown = 2_000;
          oracleTransitions++;
        }
      } else if (p95 < 11.0) {
        oracleUpStreak += stepMs;
        oracleDownStreak = 0;
        if (oracleUpStreak >= 15_000 && oracleTierIdx > 0) {
          oracleTierIdx--;
          oracleSamples = [];
          oracleDownStreak = 0;
          oracleUpStreak = 0;
          oracleCooldown = 2_000;
          oracleTransitions++;
        }
      } else {
        oracleDownStreak = 0;
        oracleUpStreak = 0;
      }

      // Periodically verify full exact parity on percentiles, streaks, and state
      if (i % Math.max(1, Math.floor(hz / 4)) === 0 || i === totalSteps - 1) {
        const state = gov.getState();
        const telemetry = gov.getTelemetry();
        const evaluated = gov.evaluate();
        assert.equal(state.tier, QUALITY_TIERS[oracleTierIdx], `hz=${hz} step=${i} tier mismatch`);
        assert.equal(state.effectiveTier, state.tier);
        assert.equal(evaluated.effectiveTier, state.tier);
        assert.equal(telemetry.windowSampleCount, oracleSamples.length, `hz=${hz} step=${i} sample count mismatch`);
        assert.equal(telemetry.transitionCount, oracleTransitions, `hz=${hz} step=${i} transitions mismatch`);
        assert.ok(Math.abs(telemetry.downgradeStreakMs - oracleDownStreak) < 1e-6);
        assert.ok(Math.abs(telemetry.upgradeStreakMs - oracleUpStreak) < 1e-6);
        const expVals = oracleSamples.map(s => s.ms);
        assert.equal(telemetry.p50Ms, computePercentile(expVals, 50), `hz=${hz} step=${i} p50 mismatch`);
        assert.equal(telemetry.p95Ms, computePercentile(expVals, 95), `hz=${hz} step=${i} p95 mismatch`);
        assert.equal(telemetry.maxMs, computePercentile(expVals, 100), `hz=${hz} step=${i} max mismatch`);
      }
    }
  }
});

test('cascaded-shadows map sizes align with QUALITY_TIER_BUDGETS across ultra/high/medium and resize on high <-> ultra switch', () => {
  const scene = new THREE.Scene();
  const sun = new THREE.DirectionalLight();
  scene.add(sun, sun.target);
  const cascades = createCascadedShadows(scene, sun);
  const lights = [sun, ...cascades.farLights];
  try {
    cascades.setMode('full');

    cascades.setQuality('high');
    assert.deepEqual(lights.map(l => l.shadow.mapSize.x), [
      QUALITY_TIER_BUDGETS.high.csm.mapSize,
      QUALITY_TIER_BUDGETS.high.csm.mapSize,
      QUALITY_TIER_BUDGETS.high.csm.mapSize,
    ]);
    assert.equal(sun.shadow.mapSize.x, 1536);

    cascades.setQuality('ultra');
    assert.deepEqual(lights.map(l => l.shadow.mapSize.x), [
      QUALITY_TIER_BUDGETS.ultra.csm.mapSize,
      QUALITY_TIER_BUDGETS.ultra.csm.mapSize,
      QUALITY_TIER_BUDGETS.ultra.csm.mapSize,
    ]);
    assert.equal(sun.shadow.mapSize.x, 2048);

    // Switching back ultra -> high must not be skipped even though both share CASCADE_SPLITS.high
    cascades.setQuality('high');
    assert.deepEqual(lights.map(l => l.shadow.mapSize.x), [1536, 1536, 1536]);

    cascades.setQuality('medium');
    assert.deepEqual(lights.filter(l => l.castShadow).map(l => l.shadow.mapSize.x), [
      QUALITY_TIER_BUDGETS.medium.csm.mapSize,
      QUALITY_TIER_BUDGETS.medium.csm.mapSize,
    ]);
    assert.equal(sun.shadow.mapSize.x, 1024);

    // Unknown quality does not throw or corrupt state
    cascades.setQuality('nonexistent');
    assert.equal(sun.shadow.mapSize.x, 1024);
  } finally {
    cascades.release();
  }
});

test('renderPipeline reuses RTs across high <-> ultra and medium <-> high without redundant teardown, and releaseTargets preserves LUTs', () => {
  const f = makePipelineFixture();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  try {
    // 1. High night with TAA active -> 1 main + 6 mips = 7 allocations
    assert.equal(f.pipeline.render(scene, camera, { quality: 'high', hour: 20, taaActive: true, lutEnabled: true }), true);
    const allocAfterHigh = f.pipeline.evidence().rtAllocations;
    assert.equal(allocAfterHigh, 7);
    const lutBytes = f.pipeline.bytes - (12 * 1280 * 720 + [
      [640, 360], [320, 180], [160, 90], [80, 45], [40, 23], [20, 12],
    ].reduce((s, [w, h]) => s + 8 * w * h, 0));
    assert.equal(lutBytes, 5 * 32 ** 3 * 8);

    // 2. Switch high -> ultra -> high (same resolution, TAA active): ZERO new RT allocations
    assert.equal(f.pipeline.render(scene, camera, { quality: 'ultra', hour: 20, taaActive: true, lutEnabled: true }), true);
    assert.equal(f.pipeline.evidence().rtAllocations, allocAfterHigh);
    assert.equal(f.pipeline.render(scene, camera, { quality: 'high', hour: 20, taaActive: true, lutEnabled: true }), true);
    assert.equal(f.pipeline.evidence().rtAllocations, allocAfterHigh);

    // 3. Switch high -> medium (6 mips -> 4 mips): ZERO new allocations (prefix reused!)
    assert.equal(f.pipeline.render(scene, camera, { quality: 'medium', hour: 20, taaActive: true, lutEnabled: true }), true);
    assert.equal(f.pipeline.evidence().rtAllocations, allocAfterHigh);
    assert.equal(f.pipeline.evidence().bloomMips, 4);

    // 4. Switch medium -> high (4 mips -> 6 mips): ONLY 2 new mip allocations (reuses main + 4 mips)
    assert.equal(f.pipeline.render(scene, camera, { quality: 'high', hour: 20, taaActive: true, lutEnabled: true }), true);
    assert.equal(f.pipeline.evidence().rtAllocations, allocAfterHigh + 2);

    // 5. Switch MSAA 4 -> 2 without TAA at same resolution: ONLY 1 new main allocation (reuses 4 mips!)
    assert.equal(f.pipeline.render(scene, camera, { quality: 'high', hour: 20, taaActive: false, lutEnabled: true }), true);
    const allocBeforeMediumMsaa = f.pipeline.evidence().rtAllocations;
    assert.equal(f.pipeline.render(scene, camera, { quality: 'medium', hour: 20, taaActive: false, lutEnabled: true }), true);
    assert.equal(f.pipeline.evidence().rtAllocations, allocBeforeMediumMsaa + 1, 'only main RT reallocated for sample count change; 4 mips reused');

    // 6. releaseTargets frees HDR targets while retaining resident 3D LUT cubes
    f.pipeline.releaseTargets();
    assert.equal(f.targets.size, 0);
    assert.equal(f.pipeline.bytes, 5 * 32 ** 3 * 8);
  } finally {
    f.pipeline.dispose();
    assert.equal(f.targets.size, 0);
  }
});

test('world wires qualityGovernor auto-downgrade, getState().effectiveTier in getRenderStats, and respects manual/photo locks', async (t) => {
  const gradient = { addColorStop() {} };
  const drawing = new Proxy({ measureText: (text) => ({ width: text.length * 10 }) }, {
    get: (obj, key) => (key === 'getImageData' ? undefined : obj[key] ?? (() => gradient)),
  });
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    key: '0_0',
    terrain: { resolution: 17, size: 128, heights: Array(289).fill(10) },
  }));
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  globalThis.document = { createElement: () => ({ getContext: () => drawing }) };
  t.after(() => {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
  });

  let activeTarget = null;
  let drawWidth = 640;
  let drawHeight = 360;
  let dpr = 1;
  const renderInfo = { calls: 0, triangles: 0 };
  const info = { render: renderInfo, autoReset: true, reset() { renderInfo.calls = 0; renderInfo.triangles = 0; } };
  const gl = {
    FRAMEBUFFER: 1,
    FRAMEBUFFER_COMPLETE: 2,
    getExtension: () => null,
    getParameter: () => false,
    checkFramebufferStatus: () => 2,
  };
  const hdrRendererFactory = () => ({
    shadowMap: {},
    xr: { enabled: false },
    autoClear: true,
    toneMapping: THREE.AgXToneMapping,
    toneMappingExposure: 1,
    info,
    capabilities: { getMaxAnisotropy: () => 1, maxSamples: 4 },
    extensions: { has: (name) => name === 'EXT_color_buffer_float' },
    state: { buffers: { depth: { getReversed: () => false } } },
    getContext: () => gl,
    getDrawingBufferSize: (size) => size.set(Math.round(drawWidth * dpr), Math.round(drawHeight * dpr)),
    getRenderTarget: () => activeTarget,
    setRenderTarget(target) { activeTarget = target; },
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    getClearColor: (color) => color.setHex(0),
    render() {
      if (info.autoReset) info.reset();
      renderInfo.calls++;
    },
    clearDepth() {},
    setPixelRatio(ratio) { dpr = ratio; },
    setSize(w, h) { drawWidth = w; drawHeight = h; },
    dispose() {},
  });

  const canvas = {
    style: {},
    width: 640,
    height: 360,
    ownerDocument: { hidden: false, defaultView: { innerWidth: 640, innerHeight: 360, devicePixelRatio: 1 } },
  };
  const sourceModelFactory = (options) => createSourceModelKit({
    ...options,
    loadModels: async () => ({ catalog: { models: [], sites: [] }, dispose() {} }),
  });

  const world = await createWorld({
    canvas,
    manifest: { schemaVersion: 1, start: { x: 64, z: 64 }, chunkSize: 128, chunks: { '0_0': 'spawn.json' } },
    pois: [],
    rendererFactory: hdrRendererFactory,
    sourceModelFactory,
    visualDetails: { canopyFoliage: false, streetPresence: false },
  });
  t.after(() => world.dispose());

  // Initially unlocked on 'high'
  assert.equal(world.debug.qualityGovernor.getState().effectiveTier, 'high');
  assert.equal(world.debug.qualityGovernor.getState().locked, false);
  assert.equal(world.getRenderStats().activeQuality, 'high');

  // Calling render() with no timestamp does not feed governor or downgrade
  for (let i = 0; i < 10; i++) world.render();
  assert.equal(world.debug.qualityGovernor.getState().totalFrames, 0);
  assert.equal(world.getRenderStats().activeQuality, 'high');

  // Sustained slow frames (500ms/frame for >4s) auto-downgrade high -> medium -> low
  let now = 1000;
  world.render(now); // seed clock
  for (let i = 0; i < 10; i++) {
    now += 500;
    world.render(now);
  }
  assert.equal(world.debug.qualityGovernor.getState().effectiveTier, 'medium');
  assert.equal(world.getRenderStats().activeQuality, 'medium');
  assert.equal(world.getBetaRenderState().activeQuality, 'medium');

  // Continue slow frames through 2s cooldown + 4s hold -> medium -> low
  for (let i = 0; i < 14; i++) {
    now += 500;
    world.render(now);
  }
  assert.equal(world.debug.qualityGovernor.getState().effectiveTier, 'low');
  assert.equal(world.getRenderStats().activeQuality, 'low');

  // Manual setQuality('high') locks tier and blocks further auto-downgrade
  world.setQuality('high');
  assert.equal(world.debug.qualityGovernor.getState().locked, true);
  assert.equal(world.getRenderStats().activeQuality, 'high');
  for (let i = 0; i < 16; i++) {
    now += 500;
    world.render(now);
  }
  assert.equal(world.getRenderStats().activeQuality, 'high', 'manual quality lock must block auto-downgrade');
});

test('color-grading bindScene catches deeply nested dynamic runtime additions, in-place material swaps, and cleans up listeners on remove/release', () => {
  const f = makePipelineFixture();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const worldRoot = new THREE.Group();
  const avatarRoot = new THREE.Group();
  const handGroup = new THREE.Group();
  const existingMesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  avatarRoot.add(handGroup);
  worldRoot.add(avatarRoot, existingMesh);
  scene.add(worldRoot);

  let fullSceneTraversals = 0;
  const origTraverse = scene.traverse.bind(scene);
  scene.traverse = (cb) => { fullSceneTraversals++; return origTraverse(cb); };

  try {
    // 1. Initial direct() frame at rev=10 traverses scene once and installs subtree observers
    f.pipeline.render(scene, camera, { quality: 'low', toneMapping: 'agx', lutEnabled: true, sceneRevision: 10 });
    assert.equal(fullSceneTraversals, 1);

    // 2. Dynamic nested avatar decoration (custom onBeforeCompile preserved!) added WITHOUT bumping sceneRevision
    let customHookCalls = 0;
    const cupMat = new THREE.MeshStandardMaterial({ color: 0xffaa66 });
    cupMat.onBeforeCompile = () => { customHookCalls++; };
    const cupGroup = new THREE.Group();
    const cupMesh = new THREE.Mesh(new THREE.BoxGeometry(), cupMat);
    cupGroup.add(cupMesh);
    handGroup.add(cupGroup);

    // 3. Dynamic fireworks mesh & furniture subtree added WITHOUT bumping sceneRevision
    const fireworkMat = new THREE.MeshStandardMaterial({ color: 0xff3344 });
    const fireworkMesh = new THREE.Mesh(new THREE.BoxGeometry(), fireworkMat);
    worldRoot.add(fireworkMesh);

    const furnitureGroup = new THREE.Group();
    const sofaMat = new THREE.MeshStandardMaterial({ color: 0x6688aa });
    furnitureGroup.add(new THREE.Mesh(new THREE.BoxGeometry(), sofaMat));
    scene.add(furnitureGroup);

    // Steady-state direct() frame at SAME sceneRevision=10 does ZERO full-scene traversals!
    f.pipeline.render(scene, camera, { quality: 'low', toneMapping: 'agx', lutEnabled: true, sceneRevision: 10 });
    assert.equal(fullSceneTraversals, 1, 'dynamic child additions must not trigger full-scene traversal');

    // Every dynamically added material is ALREADY bound with grading uniforms & preserves custom hooks
    for (const [label, mat] of [['avatar cup', cupMat], ['firework', fireworkMat], ['furniture', sofaMat]]) {
      const shader = { uniforms: {} };
      mat.onBeforeCompile(shader, f.renderer);
      assert.ok(shader.uniforms.cityToneCurve, `${label} must receive cityToneCurve uniform`);
      assert.equal(shader.uniforms.cityToneCurve.value, 0, `${label} must receive AgX curve`);
      assert.equal(shader.uniforms.cityLutEnabled.value, true, `${label} must receive LUT enabled flag`);
    }
    assert.equal(customHookCalls, 1, 'custom onBeforeCompile hook on dynamic mesh must be preserved');

    // 4. In-place mesh.material swap (e.g. fishing fish/rod swap) without childadded or sceneRevision bump
    const swappedFishMat = new THREE.MeshStandardMaterial({ color: 0x33ccaa });
    existingMesh.material = swappedFishMat;
    const prevTone = f.renderer.toneMapping;
    f.renderer.toneMapping = THREE.CustomToneMapping;
    try {
      const swappedShader = { uniforms: {} };
      swappedFishMat.onBeforeCompile(swappedShader, f.renderer);
      assert.ok(swappedShader.uniforms.cityToneCurve, 'in-place swapped material must receive grading uniforms under CustomToneMapping');
      assert.equal(swappedShader.uniforms.cityToneCurve.value, 0);
      assert.equal(swappedShader.uniforms.cityLutEnabled.value, true);
    } finally {
      f.renderer.toneMapping = prevTone;
    }

    // 5. Removing a subtree detaches its childadded/childremoved listeners cleanly (no leak)
    scene.remove(furnitureGroup);
    const orphanMat = new THREE.MeshStandardMaterial();
    furnitureGroup.add(new THREE.Mesh(new THREE.BoxGeometry(), orphanMat));
    const orphanShader = { uniforms: {} };
    // Compile with non-CustomToneMapping renderer mock to prove listener was detached (not bound)
    orphanMat.onBeforeCompile(orphanShader, f.renderer);
    assert.equal(orphanShader.uniforms.cityToneCurve, undefined, 'removed subtree must have childadded listener detached');

    // 6. release() detaches all remaining listeners on the scene
    f.pipeline.release();
    const afterReleaseMat = new THREE.MeshStandardMaterial();
    worldRoot.add(new THREE.Mesh(new THREE.BoxGeometry(), afterReleaseMat));
    const afterReleaseShader = { uniforms: {} };
    afterReleaseMat.onBeforeCompile(afterReleaseShader, f.renderer);
    assert.equal(afterReleaseShader.uniforms.cityToneCurve, undefined, 'release() must detach all subtree listeners');

    for (const m of [existingMesh.material, cupMat, fireworkMat, sofaMat, swappedFishMat, orphanMat, afterReleaseMat]) {
      m.dispose();
    }
  } finally {
    f.pipeline.dispose();
  }
});

test('qualityGovernor hysteresis prevents high <-> medium oscillation under noisy 30-50ms and alternating jitter frames', () => {
  // 1. Noisy 30-50ms sustained frames: strictly monotonic downgrade high -> medium -> low, 0 oscillations
  const transitionsNoisy = [];
  const govNoisy = createQualityGovernor({
    initialTier: 'high',
    onTierChange: (ev) => transitionsNoisy.push(ev),
  });
  let t = 0;
  for (let i = 0; i < 1500; i++) {
    const ms = 30 + ((i * 7) % 21); // 30..50ms noisy
    t += ms;
    govNoisy.recordFrame(ms, { nowMs: t, dtMs: ms });
  }
  assert.equal(govNoisy.getTier(), 'low');
  assert.deepEqual(transitionsNoisy.map(e => `${e.from}->${e.to}`), ['high->medium', 'medium->low']);
  assert.equal(transitionsNoisy.filter(e => e.reason === 'auto-upgrade').length, 0);

  // 2. Alternating fast/slow jitter bursts (8ms for 1.5s, 28ms for 1.5s over 60s): 0 ping-pong oscillations
  const transitionsJitter = [];
  const govJitter = createQualityGovernor({
    initialTier: 'high',
    onTierChange: (ev) => transitionsJitter.push(ev),
  });
  t = 0;
  for (let step = 0; step < 3600; step++) {
    const phaseMs = (step * 16.67) % 3000;
    const ms = phaseMs < 1500 ? 8.5 : 28;
    t += 16.67;
    govJitter.recordFrame(ms, { nowMs: t, dtMs: 16.67 });
  }
  // Every transition (if any) must be monotonic — never upgrading immediately after downgrading
  for (let i = 1; i < transitionsJitter.length; i++) {
    assert.notEqual(
      transitionsJitter[i].to,
      transitionsJitter[i - 1].from,
      `oscillation detected: ${transitionsJitter[i - 1].from}->${transitionsJitter[i - 1].to}->${transitionsJitter[i].to}`,
    );
  }
});

test('world qualityGovernor rejects isolated tab-resume/GC spikes & hidden frames, and honors explicit same-tier manual/artBench/photo locks', async (t) => {
  const gradient = { addColorStop() {} };
  const drawing = new Proxy({ measureText: (text) => ({ width: text.length * 10 }) }, {
    get: (obj, key) => (key === 'getImageData' ? undefined : obj[key] ?? (() => gradient)),
  });
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    key: '0_0',
    terrain: { resolution: 17, size: 128, heights: Array(289).fill(10) },
  }));
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  globalThis.document = { createElement: () => ({ getContext: () => drawing }) };
  t.after(() => {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
  });

  const makeMockWorld = async (visualDetails = {}) => {
    let activeTarget = null;
    const renderInfo = { calls: 0, triangles: 0 };
    const info = { render: renderInfo, autoReset: true, reset() { renderInfo.calls = 0; renderInfo.triangles = 0; } };
    const gl = { FRAMEBUFFER: 1, FRAMEBUFFER_COMPLETE: 2, getExtension: () => null, getParameter: () => false, checkFramebufferStatus: () => 2 };
    const canvas = {
      style: {},
      width: 640,
      height: 360,
      ownerDocument: { hidden: false, visibilityState: 'visible', defaultView: { innerWidth: 640, innerHeight: 360, devicePixelRatio: 1 } },
    };
    const world = await createWorld({
      canvas,
      manifest: { schemaVersion: 1, start: { x: 64, z: 64 }, chunkSize: 128, chunks: { '0_0': 'spawn.json' } },
      pois: [],
      rendererFactory: () => ({
        shadowMap: {}, xr: { enabled: false }, autoClear: true,
        toneMapping: THREE.AgXToneMapping, toneMappingExposure: 1, info,
        capabilities: { getMaxAnisotropy: () => 1, maxSamples: 4 },
        extensions: { has: (name) => name === 'EXT_color_buffer_float' },
        state: { buffers: { depth: { getReversed: () => false } } },
        getContext: () => gl,
        getDrawingBufferSize: (size) => size.set(640, 360),
        getRenderTarget: () => activeTarget,
        setRenderTarget(target) { activeTarget = target; },
        getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0,
        getClearColor: (color) => color.setHex(0),
        render() { if (info.autoReset) info.reset(); renderInfo.calls++; },
        clearDepth() {}, setPixelRatio() {}, setSize() {}, dispose() {},
      }),
      sourceModelFactory: (options) => createSourceModelKit({
        ...options,
        loadModels: async () => ({ catalog: { models: [], sites: [] }, dispose() {} }),
      }),
      visualDetails: { canopyFoliage: false, streetPresence: false, ...visualDetails },
    });
    return { world, canvas };
  };

  // 1. Isolated GC / OS-sleep / tab-resume spikes (600ms, 1200ms, 4000ms) + hidden frames must NOT downgrade healthy desktop
  const { world, canvas } = await makeMockWorld();
  t.after(() => world.dispose());
  let now = 1000;
  world.render(now);
  for (let burst = 0; burst < 6; burst++) {
    // 15 healthy 16.7ms frames
    for (let i = 0; i < 15; i++) {
      now += 16.7;
      world.render(now);
    }
    // Single isolated OS-sleep / GC pause frame (600ms..1800ms)
    now += 600 + burst * 250;
    world.render(now);
  }
  assert.equal(world.getRenderStats().activeQuality, 'high', 'isolated tab-resume/GC stalls must not trigger false downgrade');
  assert.equal(world.debug.qualityGovernor.getState().transitionCount, 0);

  // Hidden tab frames clear window & never downgrade
  canvas.ownerDocument.hidden = true;
  canvas.ownerDocument.visibilityState = 'hidden';
  for (let i = 0; i < 20; i++) {
    now += 500;
    world.render(now);
  }
  assert.equal(world.getRenderStats().activeQuality, 'high');
  canvas.ownerDocument.hidden = false;
  canvas.ownerDocument.visibilityState = 'visible';

  // 2. Explicit setQuality('high') when ALREADY on 'high' still permanently locks 'manual' & survives photoMode toggle
  world.setQuality('high');
  assert.equal(world.debug.qualityGovernor.getState().locked, true);
  assert.ok(world.debug.qualityGovernor.getState().lockReasons.includes('manual'));
  world.setPhotoMode(true);
  assert.ok(world.debug.qualityGovernor.getState().lockReasons.includes('photo'));
  world.setPhotoMode(false);
  assert.equal(world.debug.qualityGovernor.getState().locked, true, 'exiting photoMode must preserve manual lock');
  assert.deepEqual(world.debug.qualityGovernor.getState().lockReasons, ['manual']);
  for (let i = 0; i < 15; i++) {
    now += 500;
    world.render(now);
  }
  assert.equal(world.getRenderStats().activeQuality, 'high', 'same-tier manual setQuality must block auto-downgrade');

  // 3. artBench lock blocks auto-downgrade from startup
  const { world: benchWorld } = await makeMockWorld({ artBench: true });
  t.after(() => benchWorld.dispose());
  assert.equal(benchWorld.debug.qualityGovernor.getState().locked, true);
  assert.ok(benchWorld.debug.qualityGovernor.getState().lockReasons.includes('art-bench'));
  let bt = 1000;
  benchWorld.render(bt);
  for (let i = 0; i < 15; i++) {
    bt += 500;
    benchWorld.render(bt);
  }
  assert.equal(benchWorld.getRenderStats().activeQuality, 'high', 'artBench lock must block auto-downgrade');

  // 4. Rapid ultra -> high CSM resize (2048 -> 1536) forces immediate near-shadow re-init on frame 1 (zero null-shadow GL_INVALID_OPERATION)
  benchWorld.setTime('day', true, false);
  benchWorld.setWeather('clear');
  benchWorld.setQuality('ultra');
  benchWorld.render(bt + 16);
  const roomScene = benchWorld.debug.getRoomTestContext().scene;
  const sunLight = roomScene.children.find(c => c.isDirectionalLight && !c.name?.startsWith('city-sun-shadow'));
  assert.equal(sunLight.shadow.mapSize.x, 2048);
  // Simulate rendered shadow map from ultra, then switch ultra -> high within 16ms (< 260ms throttle interval)
  sunLight.shadow.map = new THREE.WebGLRenderTarget(2048, 2048);
  benchWorld.setQuality('high');
  assert.equal(sunLight.shadow.mapSize.x, 1536);
  assert.equal(sunLight.shadow.map, null, 'cascades.setQuality must release stale 2048 shadow map');
  benchWorld.render(bt + 32);
  assert.equal(sunLight.shadow.needsUpdate, true, 'must bypass 260ms shadow throttle when sun.shadow.map is null');
});

test('withWarmupTarget and warmupScreenPasses handle null options, absent compileAsync, synchronous throws, and async rejections gracefully', async () => {
  // 1. Absent compileAsync -> warmupScreenPasses returns null safely; null options in withWarmupTarget never throw
  const noAsync = makePipelineFixture({ parallelCompile: false });
  try {
    assert.equal(noAsync.pipeline.warmupScreenPasses({ quality: 'high', hour: 20 }), null);
    let ran = false;
    noAsync.pipeline.withWarmupTarget(null, (usedHdr) => {
      ran = true;
      assert.equal(usedHdr, true);
      assert.equal(noAsync.renderer.toneMapping, THREE.NoToneMapping);
    });
    assert.equal(ran, true);
    assert.equal(noAsync.renderer.toneMapping, THREE.AgXToneMapping);
  } finally {
    noAsync.pipeline.dispose();
  }

  // 2. Synchronously throwing compileAsync -> warmupScreenPasses does not throw & restores toneMapping/target
  const syncThrow = makePipelineFixture({ parallelCompile: true });
  syncThrow.renderer.compileAsync = () => { throw new Error('driver-sync-error'); };
  try {
    const p = syncThrow.pipeline.warmupScreenPasses({ quality: 'high', hour: 20, toneMapping: 'agx' });
    await assert.doesNotReject(() => Promise.resolve(p));
    assert.equal(syncThrow.renderer.getRenderTarget(), null);
    assert.equal(syncThrow.renderer.toneMapping, THREE.AgXToneMapping);
  } finally {
    syncThrow.pipeline.dispose();
  }

  // 3. Asynchronously rejecting compileAsync -> warmupScreenPasses resolves cleanly with zero unhandled rejection & restores state
  const asyncReject = makePipelineFixture({ parallelCompile: true });
  asyncReject.renderer.compileAsync = () => Promise.reject(new Error('driver-async-reject'));
  try {
    const p = asyncReject.pipeline.warmupScreenPasses({ quality: 'high', hour: 20, toneMapping: 'agx', lutEnabled: true });
    await assert.doesNotReject(() => Promise.resolve(p));
    assert.equal(asyncReject.renderer.getRenderTarget(), null);
    assert.equal(asyncReject.renderer.toneMapping, THREE.AgXToneMapping);
  } finally {
    asyncReject.pipeline.dispose();
  }
});
