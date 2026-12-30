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
