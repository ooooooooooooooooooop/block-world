import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  QUALITY_TIERS,
  QUALITY_TIER_BUDGETS,
  getQualityTierBudget,
  isPassAllowedForTier,
  isSunOnlyPassAtNight,
} from '../src/quality-governor.mjs';
import { bloomBatchLimit } from '../src/selective-bloom.mjs';
import { createRenderPipeline } from '../src/render-pipeline.mjs';

function createNightFixture({ width = 1280, height = 800, timer = false } = {}) {
  let active = null;
  let activeQuery = null;
  let queries = 0;
  let w = width;
  let h = height;
  const targets = new Set();
  const draws = [];
  const renderInfo = { calls: 0 };
  const info = { render: renderInfo, autoReset: true, reset() { renderInfo.calls = 0; } };
  const gl = {
    FRAMEBUFFER: 1,
    FRAMEBUFFER_COMPLETE: 2,
    CURRENT_QUERY: 3,
    QUERY_RESULT_AVAILABLE: 4,
    getExtension: () => (timer ? { TIME_ELAPSED_EXT: 5, GPU_DISJOINT_EXT: 6 } : null),
    getParameter: () => false,
    getQuery: () => activeQuery,
    getQueryParameter: (_, key) => (key === 4 ? true : 150_000),
    createQuery: () => { queries++; return {}; },
    deleteQuery: () => { queries--; },
    beginQuery: (_, q) => { activeQuery = q; },
    endQuery: () => { activeQuery = null; },
    checkFramebufferStatus: () => 2,
  };
  const renderer = {
    info,
    autoClear: true,
    toneMapping: THREE.ACESFilmicToneMapping,
    toneMappingExposure: 1.05,
    capabilities: { maxSamples: 4 },
    extensions: { has: () => true },
    getRenderTarget: () => active,
    getContext: () => gl,
    getDrawingBufferSize: (size) => size.set(w, h),
    setRenderTarget(value) {
      active = value;
      if (value && !targets.has(value)) {
        targets.add(value);
        value.addEventListener('dispose', () => {
          assert.ok(targets.delete(value), 'RenderTarget disposed twice');
        });
      }
    },
    render(scene, camera) {
      if (info.autoReset) info.reset();
      renderInfo.calls++;
      draws.push({ scene, camera, target: active });
    },
  };
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const pipeline = createRenderPipeline(renderer);
  return {
    renderer,
    scene,
    camera,
    pipeline,
    draws,
    targets,
    get queries() { return queries; },
    resetDraws() { draws.length = 0; },
    frame(options = {}) {
      return pipeline.render(scene, camera, { quality: 'high', hour: 23.05, glow: 1.0, ...options });
    },
    resize(nw, nh) { w = nw; h = nh; pipeline.resize(); },
  };
}

test('four-tier budgets and bloomBatchLimit remain strictly monotonic (no high > ultra inversion)', () => {
  assert.deepEqual(QUALITY_TIERS, ['ultra', 'high', 'medium', 'low']);

  const budgets = QUALITY_TIERS.map((tier) => getQualityTierBudget(tier));
  for (let i = 1; i < budgets.length; i++) {
    const higher = budgets[i - 1];
    const lower = budgets[i];
    assert.ok(lower.vramBudgetMiB <= higher.vramBudgetMiB, `${lower.tier} VRAM must not exceed ${higher.tier}`);
    assert.ok(lower.maxDrawCalls <= higher.maxDrawCalls, `${lower.tier} drawCalls must not exceed ${higher.tier}`);
    assert.ok(lower.maxDpr <= higher.maxDpr, `${lower.tier} maxDpr must not exceed ${higher.tier}`);
    assert.ok(lower.csm.cascades <= higher.csm.cascades, `${lower.tier} CSM cascades must not exceed ${higher.tier}`);
    assert.ok(lower.csm.mapSize <= higher.csm.mapSize, `${lower.tier} CSM mapSize must not exceed ${higher.tier}`);
    assert.ok(lower.gtao.scale <= higher.gtao.scale, `${lower.tier} GTAO scale must not exceed ${higher.tier}`);
    assert.ok(lower.planarReflection.scale <= higher.planarReflection.scale, `${lower.tier} reflection scale must not exceed ${higher.tier}`);
    assert.ok(lower.g4GiScale <= higher.g4GiScale, `${lower.tier} g4GiScale must not exceed ${higher.tier}`);
    assert.ok(lower.g4VolumetricScale <= higher.g4VolumetricScale, `${lower.tier} g4VolumetricScale must not exceed ${higher.tier}`);
  }

  // selective-bloom legacy batch limit must be monotonic across all 4 tiers (including ultra)
  for (const mobile of [false, true]) {
    const limits = QUALITY_TIERS.map((quality) => bloomBatchLimit({ quality, hour: 23.05, mobile }));
    assert.ok(limits[0] >= limits[1] && limits[1] >= limits[2] && limits[2] >= limits[3],
      `bloomBatchLimit(mobile=${mobile}) must be non-increasing across ultra/high/medium/low, got ${limits.join(',')}`);
    assert.ok(limits[0] > 0 && limits[1] > 0, 'ultra and high must allow night bloom batches');
  }
});

test('high tier strictly enforces QUALITY_TIER_BUDGETS (skips ultra-only SSR) so high pass count never exceeds ultra', () => {
  assert.equal(QUALITY_TIER_BUDGETS.ultra.ssr.enabled, true);
  assert.equal(QUALITY_TIER_BUDGETS.high.ssr.enabled, false);
  assert.equal(isPassAllowedForTier('ultra', 'ssr'), true);
  assert.equal(isPassAllowedForTier('ultra', 'ssrComposite'), true);
  assert.equal(isPassAllowedForTier('high', 'ssr'), false);
  assert.equal(isPassAllowedForTier('high', 'ssrComposite'), false);
  assert.equal(isPassAllowedForTier('high', 'gtao'), true);
  assert.equal(isPassAllowedForTier('medium', 'gtao'), false);
  assert.equal(isPassAllowedForTier('medium', 'g4-volumetric-atmosphere'), false);

  const f = createNightFixture({ timer: true });
  const counts = {};
  const register = (stage, name) => {
    counts[name] = 0;
    f.pipeline.addPass(stage, () => { counts[name]++; }, name);
  };
  register('afterScene', 'g4-simplified-gi');
  register('afterScene', 'gtao');
  register('afterScene', 'g4-volumetric-atmosphere');
  register('afterScene', 'g4-cloud-shadows');
  register('afterScene', 'g4-contact-shadows');
  register('beforeBloom', 'ssr');
  register('afterBloom', 'ssrComposite');
  register('beforeComposite', 'g4TaaTiltShift');

  try {
    // Ultra at night: runs SSR + ssrComposite, skips sun-only cloud/contact shadows at 23:05
    assert.equal(f.frame({ quality: 'ultra', taaActive: true }), true);
    const evUltra = f.pipeline.evidence();
    assert.ok(evUltra.passes.includes('beforeBloom:ssr'));
    assert.ok(evUltra.passes.includes('afterBloom:ssrComposite'));
    assert.ok(!evUltra.passes.includes('afterScene:g4-cloud-shadows'));
    assert.ok(!evUltra.passes.includes('afterScene:g4-contact-shadows'));
    assert.ok(evUltra.skippedPasses.includes('afterScene:g4-cloud-shadows'));
    assert.ok(evUltra.skippedPasses.includes('afterScene:g4-contact-shadows'));

    // High at night: skips ultra-only SSR & ssrComposite + sun-only night shadows
    Object.keys(counts).forEach((k) => { counts[k] = 0; });
    assert.equal(f.frame({ quality: 'high', taaActive: true }), true);
    const evHigh = f.pipeline.evidence();
    assert.equal(counts.ssr, 0, 'high tier must not execute ultra-only ssr pass');
    assert.equal(counts.ssrComposite, 0, 'high tier must not execute ultra-only ssrComposite pass');
    assert.equal(counts['g4-cloud-shadows'], 0, 'deep night must skip sun-only cloud shadows');
    assert.equal(counts['g4-contact-shadows'], 0, 'deep night must skip sun-only contact shadows');
    assert.equal(counts.gtao, 1, 'high tier preserves GTAO');
    assert.equal(counts['g4-simplified-gi'], 1, 'high tier preserves GI');
    assert.equal(counts['g4-volumetric-atmosphere'], 1, 'high tier preserves volumetric atmosphere');
    assert.equal(counts.g4TaaTiltShift, 1, 'high tier preserves TAA');
    assert.ok(evHigh.passes.length < evUltra.passes.length,
      `high active passes (${evHigh.passes.length}) must be strictly fewer than ultra (${evUltra.passes.length})`);

    // Medium at night: skips GTAO, volumetric, SSR, sun-only shadows
    Object.keys(counts).forEach((k) => { counts[k] = 0; });
    assert.equal(f.frame({ quality: 'medium', taaActive: true }), true);
    const evMedium = f.pipeline.evidence();
    assert.equal(counts.gtao, 0);
    assert.equal(counts['g4-volumetric-atmosphere'], 0);
    assert.ok(evMedium.passes.length < evHigh.passes.length,
      `medium active passes (${evMedium.passes.length}) must be fewer than high (${evHigh.passes.length})`);

    // Daytime (12:00): sun-only passes are active again
    assert.equal(isSunOnlyPassAtNight('g4-cloud-shadows', { hour: 12 }), false);
    assert.equal(isSunOnlyPassAtNight('g4-contact-shadows', { hour: 12 }), false);
    Object.keys(counts).forEach((k) => { counts[k] = 0; });
    assert.equal(f.frame({ quality: 'high', hour: 12, glow: 0, taaActive: true }), true);
    assert.equal(counts['g4-cloud-shadows'], 1);
    assert.equal(counts['g4-contact-shadows'], 1);
  } finally {
    f.pipeline.dispose();
    assert.equal(f.targets.size, 0);
    assert.equal(f.queries, 0);
  }
});

test('RenderTarget reuse avoids reallocating steady-state or prefix bloom mips and prevents duplicate pass submission', () => {
  const f = createNightFixture();
  try {
    let seenCount = 0;
    const dupPass = (ctx) => {
      seenCount++;
      assert.deepEqual(ctx.resolution.toArray(), [1280, 800]);
      // Mutate resolution to verify subsequent passes still receive intact dimensions
      ctx.resolution.set(1, 1);
    };
    let secondRes = null;
    const secondPass = (ctx) => {
      secondRes = ctx.resolution.toArray();
    };
    // Registering the same pass function twice must not submit it twice
    f.pipeline.addPass('afterScene', dupPass, 'gtao');
    f.pipeline.addPass('afterScene', dupPass, 'gtao-duplicate-ignored');
    f.pipeline.addPass('beforeComposite', secondPass, 'g4TaaTiltShift');

    // Frame 1 on high (taaActive=true): 1 main + 6 bloom mips = 7 allocations
    assert.equal(f.frame({ quality: 'high', taaActive: true }), true);
    assert.equal(seenCount, 1, 'duplicate pass registration must not invoke twice');
    assert.deepEqual(secondRes, [1280, 800], 'reused resolution vector must be refreshed per pass');
    assert.equal(f.pipeline.evidence().rtAllocations, 7);

    // Steady-state frames on high allocate zero additional RTs
    for (let i = 0; i < 5; i++) {
      assert.equal(f.frame({ quality: 'high', taaActive: true }), true);
    }
    assert.equal(f.pipeline.evidence().rtAllocations, 7, 'steady-state frames must reuse all RTs');

    // Switching high (6 mips) -> medium (4 mips) at same resolution + taaActive reuses main + 4 prefix mips (0 new allocations!)
    assert.equal(f.frame({ quality: 'medium', taaActive: true }), true);
    assert.equal(f.targets.size, 5, '1 main + 4 bloom mips');
    assert.equal(f.pipeline.evidence().rtAllocations, 7, 'shrinking bloom mips must reuse prefix targets with 0 allocations');

    // Growing back medium (4 mips) -> high (6 mips) allocates ONLY the 2 missing tail mips (not all 6)
    assert.equal(f.frame({ quality: 'high', taaActive: true }), true);
    assert.equal(f.targets.size, 7, '1 main + 6 bloom mips');
    assert.equal(f.pipeline.evidence().rtAllocations, 9, 'growing 4 -> 6 mips must allocate only 2 tail targets');
  } finally {
    f.pipeline.dispose();
    assert.equal(f.targets.size, 0);
  }
});
