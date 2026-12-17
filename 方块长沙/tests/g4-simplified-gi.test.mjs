import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createRenderPipeline } from '../src/render-pipeline.mjs';
import {
  createG4SimplifiedGI,
  G4_GI_TRACE_SHADER,
  G4_GI_DENOISE_SHADER,
  G4_GI_COMPOSITE_SHADER,
  G4_GI_COMPOSITE_MODES,
  G4_GI_COMPOSITE_PARAMS,
  evaluateGiComposite,
} from '../src/g4-simplified-gi.mjs';

function createMockRenderer(width = 800, height = 600) {
  let bound = null;
  let activeFace = 0;
  let activeMip = 0;
  const targets = new Set();
  const draws = [];
  const renderInfo = { calls: 0 };
  const info = {
    render: renderInfo,
    autoReset: true,
    reset() {
      renderInfo.calls = 0;
    },
  };
  const gl = {
    FRAMEBUFFER: 1,
    FRAMEBUFFER_COMPLETE: 2,
    getExtension: () => null,
    getParameter: () => false,
    checkFramebufferStatus: () => 2,
  };
  const renderer = {
    info,
    autoClear: true,
    toneMapping: THREE.AgXToneMapping,
    toneMappingExposure: 1.0,
    capabilities: { maxSamples: 4 },
    extensions: { has: () => true },
    getContext: () => gl,
    getDrawingBufferSize: (size) => size.set(width, height),
    getRenderTarget: () => bound,
    getActiveCubeFace: () => activeFace,
    getActiveMipmapLevel: () => activeMip,
    setRenderTarget(value, face = 0, mip = 0) {
      bound = value;
      activeFace = face;
      activeMip = mip;
      if (value && !targets.has(value)) {
        targets.add(value);
        value.addEventListener('dispose', () => targets.delete(value));
      }
    },
    render(scene) {
      if (info.autoReset) info.reset();
      renderInfo.calls++;
      const mesh = scene.children[0];
      const material = mesh?.material;
      const uniforms = material?.uniforms ?? {};
      if (bound) {
        for (const u of Object.values(uniforms)) {
          if (u?.value && u.value.isTexture) {
            assert.notEqual(u.value, bound.texture, 'WebGL2 feedback loop: reading currently bound render target texture');
          }
        }
      }
      draws.push({
        target: bound,
        material,
        cacheKey: material?.customProgramCacheKey?.() ?? null,
        uniforms: Object.fromEntries(
          Object.entries(uniforms).map(([k, v]) => [k, v?.value])
        ),
      });
    },
  };
  return { renderer, draws, targets, getBound: () => bound };
}

test('G4 Simplified GI shaders encode normal reconstruction, 4-6 step trace, chunk probe, 3x3 denoise, and alpha preservation', () => {
  assert.match(G4_GI_TRACE_SHADER, /reconstructNormal/);
  assert.match(G4_GI_TRACE_SHADER, /for \(int i = 1; i <= 6; i\+\+\)/);
  assert.match(G4_GI_TRACE_SHADER, /uSkyBounceWeight/);
  assert.match(G4_GI_TRACE_SHADER, /uProbeSpacing/);
  assert.match(G4_GI_TRACE_SHADER, /uSkyProbeColor/);
  assert.match(G4_GI_TRACE_SHADER, /uGroundProbeColor/);

  assert.match(G4_GI_DENOISE_SHADER, /for \(int dy = -1; dy <= 1; dy\+\+\)/);
  assert.match(G4_GI_DENOISE_SHADER, /for \(int dx = -1; dx <= 1; dx\+\+\)/);

  assert.match(G4_GI_COMPOSITE_SHADER, /vec4 base = texture2D\(uColor, vUv\)/);
  assert.match(G4_GI_COMPOSITE_SHADER, /gl_FragColor = vec4\(base\.rgb \+ gi \* uGiStrength, base\.a\)/);
});

test('G4 Simplified GI isolates HDR output without colorTarget/mainTarget writeback and preserves stable cache keys', (t) => {
  const { renderer, draws } = createMockRenderer(800, 600);
  const registered = [];
  const fakePipeline = {
    addPass(stage, pass, name) {
      registered.push({ stage, pass, name });
      return () => {};
    },
  };

  const gi = createG4SimplifiedGI(fakePipeline, { quality: 'high' });
  t.after(() => gi.dispose());

  assert.equal(registered.length, 1);
  assert.equal(registered[0].stage, 'afterScene');
  assert.equal(registered[0].name, 'g4-simplified-gi');
  assert.equal(gi.evidence().allocatedBytes, 0);

  const mainTarget = new THREE.WebGLRenderTarget(800, 600, { type: THREE.HalfFloatType });
  const depthTexture = new THREE.DepthTexture(800, 600);
  t.after(() => {
    mainTarget.dispose();
    depthTexture.dispose();
  });

  renderer.setRenderTarget(mainTarget);
  const camera = new THREE.PerspectiveCamera(60, 800 / 600, 0.1, 1000);
  camera.updateMatrixWorld();

  const replacement = gi.pass({
    renderer,
    camera,
    resolution: new THREE.Vector2(800, 600),
    colorTexture: mainTarget.texture,
    colorTarget: mainTarget,
    mainTarget,
    depthTexture,
  });

  assert.ok(replacement?.isWebGLRenderTarget);
  assert.notEqual(replacement, mainTarget);
  assert.equal(draws.length, 3);
  for (const draw of draws) {
    assert.notEqual(draw.target, mainTarget, 'Must never write back to mainTarget/colorTarget');
    assert.equal(draw.target.depthBuffer, false);
    assert.equal(draw.target.texture.type, THREE.HalfFloatType);
    assert.equal(draw.target.texture.colorSpace, THREE.LinearSRGBColorSpace);
  }
  assert.deepEqual(
    draws.map((d) => [d.target.width, d.target.height]),
    [[400, 300], [400, 300], [800, 600]]
  );
  assert.deepEqual(
    draws.map((d) => d.cacheKey),
    ['g4-simplified-gi-trace-v1', 'g4-simplified-gi-denoise-v1', 'g4-simplified-gi-composite-v1']
  );
  assert.equal(renderer.getRenderTarget(), mainTarget);
  assert.equal(renderer.autoClear, true);
});

test('G4 Simplified GI enforces low-tier 0 draw calls, exact allocatedBytes accounting, and dispose() zeroing', () => {
  const { renderer, draws } = createMockRenderer(800, 600);
  let passActive = false;
  const fakePipeline = {
    addPass() {
      passActive = true;
      return () => {
        passActive = false;
      };
    },
  };

  const gi = createG4SimplifiedGI(fakePipeline, { quality: 'high' });
  const mainTarget = new THREE.WebGLRenderTarget(800, 600, { type: THREE.HalfFloatType });
  const depthTexture = new THREE.DepthTexture(800, 600);
  const camera = new THREE.PerspectiveCamera(60, 800 / 600, 0.1, 1000);
  camera.updateMatrixWorld();

  const ctx = {
    renderer,
    camera,
    resolution: new THREE.Vector2(800, 600),
    colorTexture: mainTarget.texture,
    colorTarget: mainTarget,
    mainTarget,
    depthTexture,
  };

  // High: 1/2 res (400x300) * 2 targets * 8B + full res (800x600) * 8B = 1,920,000 + 3,840,000 = 5,760,000
  gi.pass(ctx);
  let ev = gi.evidence();
  assert.equal(ev.allocatedBytes, 5_760_000);
  assert.equal(ev.bytes, 5_760_000);
  assert.equal(ev.drawCalls, 3);
  assert.equal(ev.steps, 5);
  assert.equal(ev.resolutionScale, 0.5);

  // Medium: 1/4 res (200x150) * 2 targets * 8B + full res (800x600) * 8B = 480,000 + 3,840,000 = 4,320,000
  gi.setQuality('medium');
  gi.pass(ctx);
  ev = gi.evidence();
  assert.equal(ev.allocatedBytes, 4_320_000);
  assert.equal(ev.bytes, 4_320_000);
  assert.equal(ev.steps, 4);
  assert.equal(ev.resolutionScale, 0.25);

  // Low tier: 0 draw calls, 0 allocations, GPU resources released
  const drawsBeforeLow = draws.length;
  gi.setQuality('low');
  assert.equal(passActive, false);
  assert.equal(gi.pass(ctx), undefined);
  assert.equal(draws.length, drawsBeforeLow);
  ev = gi.evidence();
  assert.equal(ev.allocatedBytes, 0);
  assert.equal(ev.bytes, 0);
  assert.equal(ev.drawCalls, 0);
  assert.equal(ev.active, false);

  // Re-enable at ultra, then disable via setConfig({ enabled: false })
  gi.setQuality('ultra');
  assert.equal(passActive, true);
  gi.pass(ctx);
  ev = gi.evidence();
  assert.equal(ev.allocatedBytes, 5_760_000);
  assert.equal(ev.steps, 6);

  const drawsBeforeDisable = draws.length;
  gi.setConfig({ enabled: false, skyBounceWeight: 0.2 });
  assert.equal(passActive, false);
  assert.equal(gi.pass(ctx), undefined);
  assert.equal(draws.length, drawsBeforeDisable);
  ev = gi.evidence();
  assert.equal(ev.allocatedBytes, 0);
  assert.equal(ev.bytes, 0);
  assert.equal(ev.enabled, false);

  // Re-enable, render, then dispose()
  gi.setConfig({ enabled: true });
  gi.pass(ctx);
  assert.ok(gi.evidence().allocatedBytes > 0);
  gi.dispose();
  ev = gi.evidence();
  assert.equal(ev.disposed, true);
  assert.equal(ev.allocatedBytes, 0);
  assert.equal(ev.bytes, 0);
  assert.equal(ev.targets, null);

  mainTarget.dispose();
  depthTexture.dispose();
});

test('G4 Simplified GI integrates cleanly with createRenderPipeline afterScene stage', (t) => {
  const { renderer, targets } = createMockRenderer(800, 600);
  const pipeline = createRenderPipeline(renderer);
  const gi = createG4SimplifiedGI(pipeline, {
    quality: 'high',
    config: { enabled: true, skyBounceWeight: 0.34, probeSpacingMeters: 12 },
  });
  t.after(() => {
    gi.dispose();
    pipeline.dispose();
  });

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 800 / 600, 0.1, 1000);
  camera.updateMatrixWorld();

  const ok = pipeline.render(scene, camera, { quality: 'high', hour: 14 });
  assert.equal(ok, true);

  const pipelineEvidence = pipeline.evidence();
  assert.ok(pipelineEvidence.passes.includes('afterScene:g4-simplified-gi'));
  assert.equal(gi.evidence().allocatedBytes, 5_760_000);
  assert.ok(targets.size >= 4);

  gi.dispose();
  assert.equal(gi.evidence().allocatedBytes, 0);
});

test('G4 Simplified GI avoids feedback loop when previous output texture or target is fed back as input', (t) => {
  const { renderer, draws } = createMockRenderer(800, 600);
  const fakePipeline = {
    addPass() {
      return () => {};
    },
  };

  const gi = createG4SimplifiedGI(fakePipeline, { quality: 'high' });
  const mainTarget = new THREE.WebGLRenderTarget(800, 600, { type: THREE.HalfFloatType });
  const depthTexture = new THREE.DepthTexture(800, 600);
  t.after(() => {
    gi.dispose();
    mainTarget.dispose();
    depthTexture.dispose();
  });

  const camera = new THREE.PerspectiveCamera(60, 800 / 600, 0.1, 1000);
  camera.updateMatrixWorld();

  // First pass: normal input, only outputTarget allocated (5,760,000 bytes)
  const firstOut = gi.pass({
    renderer,
    camera,
    resolution: new THREE.Vector2(800, 600),
    colorTexture: mainTarget.texture,
    colorTarget: mainTarget,
    depthTexture,
  });
  assert.ok(firstOut?.isWebGLRenderTarget);
  assert.equal(gi.evidence().allocatedBytes, 5_760_000);

  // Second pass: feed previous outputTarget.texture back as colorTexture (without colorTarget)
  const secondOut = gi.pass({
    renderer,
    camera,
    resolution: new THREE.Vector2(800, 600),
    colorTexture: firstOut.texture,
    depthTexture,
  });
  assert.ok(secondOut?.isWebGLRenderTarget);
  assert.notEqual(secondOut, firstOut);
  assert.notEqual(secondOut.texture, firstOut.texture);
  assert.equal(secondOut.depthBuffer, false);
  assert.equal(secondOut.texture.type, THREE.HalfFloatType);
  assert.equal(secondOut.texture.colorSpace, THREE.LinearSRGBColorSpace);
  // Alt output target adds 800 * 600 * 8 = 3,840,000 bytes -> 9,600,000 bytes
  assert.equal(gi.evidence().allocatedBytes, 9_600_000);
  assert.deepEqual(gi.evidence().targets.outputAlt, [800, 600]);

  // Third pass: feed secondOut back as both colorTexture and colorTarget -> ping-pong back to firstOut
  const thirdOut = gi.pass({
    renderer,
    camera,
    resolution: new THREE.Vector2(800, 600),
    colorTexture: secondOut.texture,
    colorTarget: secondOut,
    depthTexture,
  });
  assert.equal(thirdOut, firstOut);
  assert.equal(gi.evidence().allocatedBytes, 9_600_000);
  assert.equal(draws.length, 9);

  // Low tier / disable / dispose must still zero out allocatedBytes including outputTargetAlt
  gi.setQuality('low');
  assert.equal(gi.evidence().allocatedBytes, 0);
  assert.equal(gi.evidence().targets, null);

  gi.setQuality('high');
  gi.pass({
    renderer,
    camera,
    resolution: new THREE.Vector2(800, 600),
    colorTexture: mainTarget.texture,
    colorTarget: mainTarget,
    depthTexture,
  });
  assert.equal(gi.evidence().allocatedBytes, 5_760_000);

  gi.dispose();
  assert.equal(gi.evidence().allocatedBytes, 0);
});

test('GI compositeMode=0 keeps the HEAD additive shader path and default uniforms', (t) => {
  const { renderer, draws } = createMockRenderer(800, 600);
  const fakePipeline = { addPass() { return () => {}; } };
  const gi = createG4SimplifiedGI(fakePipeline, { quality: 'high' });
  const mainTarget = new THREE.WebGLRenderTarget(800, 600, { type: THREE.HalfFloatType });
  const depthTexture = new THREE.DepthTexture(800, 600);
  t.after(() => {
    gi.dispose();
    mainTarget.dispose();
    depthTexture.dispose();
  });
  const camera = new THREE.PerspectiveCamera(60, 800 / 600, 0.1, 1000);
  camera.updateMatrixWorld();
  gi.pass({
    renderer, camera, resolution: new THREE.Vector2(800, 600),
    colorTexture: mainTarget.texture, colorTarget: mainTarget, depthTexture,
  });
  const composite = draws[2].uniforms;
  assert.equal(composite.uGiCompositeMode, 0);
  assert.equal(gi.evidence().compositeMode, G4_GI_COMPOSITE_MODES.ADDITIVE);
  assert.equal(composite.uSize.x, 800);
  assert.equal(composite.uSize.y, 600);
  assert.equal(composite.uNear, 0.1);
  assert.equal(composite.uFar, 1000);
  // Shader additive branch is byte-identical to HEAD formula and early-returns before contrast math.
  assert.match(G4_GI_COMPOSITE_SHADER, /if \(uGiCompositeMode < 0\.5\) \{\s*gl_FragColor = vec4\(base\.rgb \+ gi \* uGiStrength, base\.a\);\s*return;\s*\}/);
  // JS reference at mode 0 reproduces the HEAD additive result exactly.
  const ref = evaluateGiComposite([0.8, 0.8, 0.8], [0.1, 0.1, 0.1], { compositeMode: 0, giStrength: 1 });
  for (const channel of ref.rgb) assert.ok(Math.abs(channel - 0.9) < 1e-12);
  assert.equal(ref.mode, 0);
  assert.equal(ref.albedoProxy, 1);
  assert.equal(ref.shoulder, 1);
});

test('GI compositeMode=1 preserves contrast on bright 0.8 / shadow 0.2 with GI 0.1 and never crushes shadows', () => {
  // Shader encodes albedo proxy, AO term, shoulder, and contact-preserving contribution.
  assert.match(G4_GI_COMPOSITE_SHADER, /uniform float uGiCompositeMode;/);
  assert.match(G4_GI_COMPOSITE_SHADER, /float albedoProxy = clamp\(baseLum \/ 0\.5000, 0\.0, 1\.0\);/);
  assert.match(G4_GI_COMPOSITE_SHADER, /float aoTerm = giAoTerm\(vUv, giLinearDepth\(depth\)\);/);
  assert.match(G4_GI_COMPOSITE_SHADER, /float shoulder = 1\.0 - 0\.6000 \* smoothstep\(/);
  assert.match(G4_GI_COMPOSITE_SHADER, /vec3 giContribution = gi \* albedoProxy \* \(1\.0 - aoTerm\) \* uGiStrength \* shoulder;/);
  assert.match(G4_GI_COMPOSITE_SHADER, /gl_FragColor = vec4\(base\.rgb \+ giContribution, base\.a\);/);

  const opts = { giStrength: 1 };
  const brightBase = 0.8;
  const shadowBase = 0.2;
  const gi = 0.1;
  const head = {
    bright: evaluateGiComposite(brightBase, gi, { ...opts, compositeMode: 0 }).rgb[0],
    shadow: evaluateGiComposite(shadowBase, gi, { ...opts, compositeMode: 0 }).rgb[0],
  };
  const next = {
    bright: evaluateGiComposite(brightBase, gi, { ...opts, compositeMode: 1 }),
    shadow: evaluateGiComposite(shadowBase, gi, { ...opts, compositeMode: 1 }),
  };
  const headContrast = head.bright / head.shadow;
  const nextContrast = next.bright.rgb[0] / next.shadow.rgb[0];
  // Contrast expands (never compresses) relative to HEAD additive composite.
  assert.ok(nextContrast >= headContrast, `contrast ${nextContrast} < HEAD ${headContrast}`);
  // Shadow stays lifted above base and is never crushed toward black.
  assert.ok(next.shadow.rgb[0] > shadowBase);
  const shadowNonCrushRatio = (base) => evaluateGiComposite(base, gi, { ...opts, compositeMode: 1 }).rgb[0] / base;
  const headShadowNonCrushRatio = (base) => evaluateGiComposite(base, gi, { ...opts, compositeMode: 0 }).rgb[0] / base;
  for (const base of [0.02, 0.05, 0.1, 0.2, 0.4]) {
    assert.ok(shadowNonCrushRatio(base) >= 1, `shadow at ${base} was crushed`);
    // Relative lift is reduced (contrast preserved) but never below base, and non-crush never regresses to black.
    assert.ok(shadowNonCrushRatio(base) <= headShadowNonCrushRatio(base));
    assert.ok(evaluateGiComposite(base, gi, { ...opts, compositeMode: 1 }).rgb[0] >= base * 0.999);
  }
  // Albedo proxy is normalized by reference luminance and capped at 1.
  assert.equal(next.bright.albedoProxy, 1);
  assert.equal(next.shadow.albedoProxy, shadowBase / G4_GI_COMPOSITE_PARAMS.albedoRefLuminance);
  // Shoulder attenuates bright contributions but never removes them.
  assert.ok(next.bright.shoulder < 1 && next.bright.shoulder > 0);
  assert.equal(next.shadow.shoulder, 1);
  // AO term reduces the contribution in occluded pixels.
  const occluded = evaluateGiComposite(brightBase, gi, { ...opts, compositeMode: 1, aoTerm: 0.5 });
  assert.ok(occluded.rgb[0] < next.bright.rgb[0] && occluded.rgb[0] > brightBase);
});

test('GI setConfig({compositeMode}) syncs uniform + evidence and keeps allocatedBytes unchanged', (t) => {
  const { renderer, draws } = createMockRenderer(800, 600);
  const fakePipeline = { addPass() { return () => {}; } };
  const gi = createG4SimplifiedGI(fakePipeline, { quality: 'high' });
  const mainTarget = new THREE.WebGLRenderTarget(800, 600, { type: THREE.HalfFloatType });
  const depthTexture = new THREE.DepthTexture(800, 600);
  t.after(() => {
    gi.dispose();
    mainTarget.dispose();
    depthTexture.dispose();
  });
  const camera = new THREE.PerspectiveCamera(60, 800 / 600, 0.1, 1000);
  camera.updateMatrixWorld();
  const ctx = {
    renderer, camera, resolution: new THREE.Vector2(800, 600),
    colorTexture: mainTarget.texture, colorTarget: mainTarget, depthTexture,
  };
  gi.pass(ctx);
  assert.equal(gi.evidence().allocatedBytes, 5_760_000);
  gi.setConfig({ compositeMode: 1 });
  assert.equal(gi.evidence().compositeMode, 1);
  assert.equal(gi.evidence().config.compositeMode, 1);
  gi.pass(ctx);
  assert.equal(draws[draws.length - 1].uniforms.uGiCompositeMode, 1);
  assert.equal(gi.evidence().allocatedBytes, 5_760_000);
  assert.equal(gi.evidence().config.compositeMode, 1);
  gi.setConfig({ compositeMode: 0 });
  assert.equal(gi.evidence().compositeMode, 0);
  assert.equal(gi.evidence().allocatedBytes, 5_760_000);
});
