import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import {
  BLOOM_KNEE,
  BLOOM_MIPS,
  BLOOM_MIPS_MEDIUM,
  BLOOM_THRESHOLD,
  createRenderPipeline,
  hdrSamples,
  resolveBloomMipCount,
  resolveBloomStrength,
} from '../src/render-pipeline.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PIPELINE_SRC_PATH = path.resolve(__dirname, '../src/render-pipeline.mjs');

function createFixture({ width = 1280, height = 720, timer = false } = {}) {
  let active = null;
  let activeQuery = null;
  let queries = 0;
  let w = width;
  let h = height;
  const targets = new Set();
  const draws = [];
  const halo = [];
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
    getQueryParameter: (_, key) => (key === 4 ? true : 200_000),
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
      const material = scene.children[0]?.material;
      draws.push({
        scene,
        camera,
        target: active,
        tone: this.toneMapping,
        strength: material?.uniforms?.strength?.value,
        bloomTexture: material?.uniforms?.bloom?.value,
        bloomThreshold: material?.uniforms?.bloomThreshold?.value,
        bloomKnee: material?.uniforms?.bloomKnee?.value,
        coarseWeight: material?.uniforms?.coarseWeight?.value,
        extract: material?.uniforms?.extract?.value,
      });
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
    halo,
    get queries() { return queries; },
    resetDraws() { draws.length = 0; },
    frame(options = {}) {
      return pipeline.render(scene, camera, { quality: 'high', ...options }, (v) => halo.push(v));
    },
    resize(nw, nh) { w = nw; h = nh; pipeline.resize(); },
  };
}

test('export contract is complete and source respects zero PointLight / zero rAF redlines', () => {
  assert.equal(BLOOM_MIPS, 6);
  assert.equal(BLOOM_MIPS_MEDIUM, 4);
  assert.equal(BLOOM_THRESHOLD, 1);
  assert.equal(BLOOM_KNEE, 0.5);
  assert.equal(typeof hdrSamples, 'function');
  assert.equal(typeof resolveBloomStrength, 'function');
  assert.equal(typeof resolveBloomMipCount, 'function');
  assert.equal(typeof createRenderPipeline, 'function');

  const source = fs.readFileSync(PIPELINE_SRC_PATH, 'utf8');
  assert.doesNotMatch(source, /\bPointLight\b/, 'render-pipeline.mjs must not add PointLight');
  assert.doesNotMatch(source, /\brequestAnimationFrame\b/, 'render-pipeline.mjs must not call requestAnimationFrame');
});

test('daytime and zero-strength bloom completely skip all 11 Bloom passes with zero HDR copy overhead', () => {
  const f = createFixture();
  try {
    // 1. Broad daylight (12:00) with no active passes -> direct zero-copy path
    assert.equal(f.frame({ hour: 12, glow: 0 }), false);
    assert.equal(f.draws.length, 1);
    assert.equal(f.targets.size, 0);
    let ev = f.pipeline.evidence();
    assert.equal(ev.bloomActive, false);
    assert.equal(ev.bloomMips, 0);
    assert.deepEqual(ev.passes, ['scene']);
    assert.equal(ev.extraDrawCalls, 0);

    // 2. Omitted top-level hour but daytime sample.hour (13.5) -> also skips Bloom
    f.resetDraws();
    assert.equal(f.frame({ sample: { hour: 13.5 } }), false);
    assert.equal(f.draws.length, 1);
    assert.equal(f.pipeline.evidence().bloomMips, 0);

    // 3. Explicit zero bloomStrength or zero glow even at night -> skips all Bloom passes
    f.resetDraws();
    assert.equal(f.frame({ hour: 19.05, bloomStrength: 0 }), false);
    assert.equal(f.draws.length, 1);
    assert.equal(f.pipeline.evidence().bloomMips, 0);

    f.resetDraws();
    assert.equal(f.frame({ hour: 19.05, glow: 0.0005 }), false);
    assert.equal(f.draws.length, 1);
    assert.equal(f.pipeline.evidence().bloomMips, 0);

    f.resetDraws();
    assert.equal(f.frame({ hour: 19.05, artProfileConfig: { bloom: { strength: 0 } } }), false);
    assert.equal(f.draws.length, 1);
    assert.equal(f.pipeline.evidence().bloomMips, 0);

    // 4. Daytime with an active afterScene pass runs HDR + composite, but still skips all 11 Bloom passes
    let aoCalls = 0;
    const removeAo = f.pipeline.addPass('afterScene', () => { aoCalls++; }, 'gtao');
    f.resetDraws();
    assert.equal(f.frame({ hour: 12, glow: 0 }), true);
    assert.equal(aoCalls, 1);
    ev = f.pipeline.evidence();
    assert.equal(ev.bloomActive, false);
    assert.equal(ev.bloomMips, 0);
    assert.deepEqual(ev.passes, ['scene', 'afterScene:gtao', 'composite']);
    assert.equal(f.draws.length, 2, 'only scene + composite draw, zero bloom draws');
    assert.equal(f.draws.at(-1).strength, 0);
    assert.equal(f.draws.at(-1).bloomTexture, null);
    removeAo();
  } finally {
    f.pipeline.dispose();
    assert.equal(f.targets.size, 0);
  }
});

test('inactive or zero-intensity registered passes (GI / SSR / TiltShift) skip full-screen execution and avoid unnecessary HDR copy', () => {
  const f = createFixture({ timer: true });
  try {
    let giRuns = 0;
    let ssrRuns = 0;
    let tiltRuns = 0;
    let dynamicRuns = 0;

    const giPass = () => { giRuns++; };
    giPass.intensity = 0;

    const ssrPass = () => { ssrRuns++; };
    ssrPass.enabled = false;

    const tiltPass = () => { tiltRuns++; };
    tiltPass.isActive = () => false;

    const dynamicPass = () => { dynamicRuns++; };

    f.pipeline.addPass('afterScene', giPass, 'g4-simplified-gi');
    f.pipeline.addPass('beforeBloom', ssrPass, 'ssr');
    f.pipeline.addPass('beforeComposite', tiltPass, 'g4TaaTiltShift');
    f.pipeline.addPass('afterBloom', dynamicPass, 'customEffect');

    // In daytime with all passes disabled (customEffect disabled via passIntensities: 0),
    // pipeline takes zero-copy direct path and invokes zero passes.
    assert.equal(f.frame({ hour: 12, glow: 0, passIntensities: { customEffect: 0 } }), false);
    assert.equal(giRuns, 0);
    assert.equal(ssrRuns, 0);
    assert.equal(tiltRuns, 0);
    assert.equal(dynamicRuns, 0);
    assert.equal(f.draws.length, 1);
    assert.equal(f.targets.size, 0);
    const evDirect = f.pipeline.evidence();
    assert.deepEqual(evDirect.passes, ['scene']);
    assert.deepEqual(evDirect.skippedPasses.sort(), [
      'afterBloom:customEffect',
      'afterScene:g4-simplified-gi',
      'beforeBloom:ssr',
      'beforeComposite:g4TaaTiltShift',
    ]);

    // At 19.05h night, Bloom runs normally while inactive GI/SSR/TiltShift remain skipped (zero calls, not in passes)
    f.resetDraws();
    assert.equal(f.frame({ hour: 19.05, glow: 0.903, disabledPasses: ['customEffect'] }), true);
    assert.equal(giRuns, 0);
    assert.equal(ssrRuns, 0);
    assert.equal(tiltRuns, 0);
    assert.equal(dynamicRuns, 0);
    const evNight = f.pipeline.evidence();
    assert.deepEqual(evNight.passes, ['scene', 'bloomDown', 'bloomUp', 'composite']);
    assert.equal(evNight.skippedPasses.length, 4);

    // Turning GI intensity back on immediately activates it on the next frame
    giPass.intensity = 0.65;
    f.resetDraws();
    assert.equal(f.frame({ hour: 19.05, glow: 0.903, disabledPasses: ['customEffect'] }), true);
    assert.equal(giRuns, 1);
    assert.ok(f.pipeline.evidence().passes.includes('afterScene:g4-simplified-gi'));
  } finally {
    f.pipeline.dispose();
    assert.equal(f.targets.size, 0);
    assert.equal(f.queries, 0);
  }
});

test('19.05h blue-hour night preserves full ultra/high Bloom fidelity while medium/mobile uses 4-mip optimized chain', () => {
  const f = createFixture();
  try {
    const routeBBloom = {
      mips: 6,
      threshold: 0.82,
      knee: 0.65,
      strength: 2.35,
      coarseWeights: [0.96, 0.94, 0.82, 0.66, 0.52],
    };

    // 1. Ultra at 19.05h: full 6 mips (6 down + 5 up = 11 bloom draws) + artProfile bloom synced
    assert.equal(
      f.frame({ quality: 'ultra', hour: 19.05, glow: 0.903, artProfileConfig: { bloom: routeBBloom } }),
      true,
    );
    assert.equal(f.draws.length, 13, '1 scene + 6 down + 5 up + 1 composite');
    assert.equal(f.pipeline.evidence().bloomActive, true);
    assert.equal(f.pipeline.evidence().bloomMips, 6);
    assert.equal(f.draws[1].extract, true);
    assert.equal(f.draws[1].bloomThreshold, 0.82);
    assert.equal(f.draws[1].bloomKnee, 0.65);
    assert.equal(f.draws.at(-1).strength, 2.35);
    assert.ok(f.draws.at(-1).bloomTexture?.isTexture);

    // 2. High at 19.05h: full 6 mips preserved for cinema blue-hour look
    f.resetDraws();
    assert.equal(f.frame({ quality: 'high', hour: 19.05, glow: 0.903 }), true);
    assert.equal(f.draws.length, 13);
    assert.equal(f.pipeline.evidence().bloomMips, 6);
    assert.equal(f.draws.at(-1).strength, 1.25);

    // 3. Medium at 19.05h: 4 mips (4 down + 3 up = 7 bloom draws, saving 4 passes & 2 RTs)
    f.resetDraws();
    assert.equal(
      f.frame({ quality: 'medium', hour: 19.05, glow: 0.903, artProfileConfig: { bloom: routeBBloom } }),
      true,
    );
    assert.equal(f.draws.length, 9, '1 scene + 4 down + 3 up + 1 composite');
    assert.equal(f.pipeline.evidence().bloomMips, 4);
    assert.equal(f.pipeline.evidence().msaa, 2);
    assert.equal(f.draws[1].extract, true, 'level 0 keeps Karis extraction');
    const upDraws = f.draws.slice(5, 8);
    assert.equal(upDraws.length, 3);
    assert.ok(upDraws.every((d) => d.coarseWeight > 0 && d.coarseWeight < 1));

    // 4. Hot-switch medium -> ultra -> low -> high without RT leaks or stale bloom bindings
    assert.equal(f.frame({ quality: 'ultra', hour: 19.05, glow: 0.903 }), true);
    assert.equal(f.pipeline.evidence().bloomMips, 6);
    assert.equal(f.targets.size, 7, '1 main + 6 bloom mips');

    assert.equal(f.frame({ quality: 'low', hour: 19.05, glow: 0.903 }), false);
    assert.equal(f.pipeline.evidence().bloomMips, 0);
    assert.equal(f.targets.size, 0, 'low tier releases all HDR targets');

    assert.equal(f.frame({ quality: 'high', hour: 19.05, glow: 0.903 }), true);
    assert.equal(f.pipeline.evidence().bloomMips, 6);
    assert.equal(f.targets.size, 7);
  } finally {
    f.pipeline.dispose();
    assert.equal(f.targets.size, 0);
  }
});
