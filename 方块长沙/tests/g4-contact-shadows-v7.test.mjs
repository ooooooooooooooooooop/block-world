import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createRenderPipeline } from '../src/render-pipeline.mjs';
import {
  createG4ContactShadows,
  G4_CONTACT_SHADOWS_SLOT_DEFAULTS,
  G4_CONTACT_SHADOWS_PASS_NAME,
  G4_CONTACT_SHADOWS_MAX_STEPS,
  G4_CONTACT_SHADOWS_MIN_SUN_ELEVATION_DEG,
  G4_CONTACT_SHADOW_TRACE_SHADER,
  G4_CONTACT_SHADOW_COMPOSITE_SHADER,
} from '../src/g4-contact-shadows.mjs';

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

function makeContext(renderer, mainTarget) {
  const camera = new THREE.PerspectiveCamera(65, 800 / 600, 0.1, 1000);
  camera.updateMatrixWorld();
  return {
    renderer,
    camera,
    resolution: new THREE.Vector2(800, 600),
    colorTexture: mainTarget.texture,
    colorTarget: mainTarget,
    mainTarget,
    depthTexture: mainTarget.depthTexture ?? new THREE.DepthTexture(800, 600),
  };
}

function makeTargets(t) {
  const mainTarget = new THREE.WebGLRenderTarget(800, 600, {
    type: THREE.HalfFloatType,
    depthBuffer: true,
    depthTexture: new THREE.DepthTexture(800, 600),
  });
  t.after(() => mainTarget.dispose());
  return mainTarget;
}

test('K1 slot defaults match the masterplan g4g_contactShadows contract', () => {
  assert.equal(G4_CONTACT_SHADOWS_SLOT_DEFAULTS.enabled, false);
  assert.equal(G4_CONTACT_SHADOWS_SLOT_DEFAULTS.status, 'preview');
  assert.deepEqual(G4_CONTACT_SHADOWS_SLOT_DEFAULTS.byTier, {
    ultra: { enabled: true, steps: 12, scale: 0.5 },
    high: { enabled: true, steps: 8, scale: 0.5 },
    medium: { enabled: false, steps: 0, scale: 0.5 },
    low: { enabled: false, steps: 0, scale: 0.5 },
  });
  assert.equal(G4_CONTACT_SHADOWS_PASS_NAME, 'g4-contact-shadows');
  assert.equal(G4_CONTACT_SHADOWS_MAX_STEPS, 12);
  assert.equal(G4_CONTACT_SHADOWS_MIN_SUN_ELEVATION_DEG, 5);
});

test('contact shadow shaders march view-space sun direction along depth and bilaterally upsample', () => {
  assert.match(G4_CONTACT_SHADOW_TRACE_SHADER, /for \(int i = 1; i <= 12; i\+\+\)/);
  assert.match(G4_CONTACT_SHADOW_TRACE_SHADER, /if \(i > uSteps\) break;/);
  assert.match(G4_CONTACT_SHADOW_TRACE_SHADER, /uniform vec3 uSunDirView;/);
  assert.match(G4_CONTACT_SHADOW_TRACE_SHADER, /vec3 origin = p \+ n \* uNormalBias;/);
  assert.match(G4_CONTACT_SHADOW_TRACE_SHADER, /vec3 q = origin \+ sunDir \* t;/);
  assert.match(G4_CONTACT_SHADOW_TRACE_SHADER, /uThickness/);
  assert.match(G4_CONTACT_SHADOW_TRACE_SHADER, /smoothstep\(0\.02, 0\.15, ndl\)/);
  assert.match(G4_CONTACT_SHADOW_TRACE_SHADER, /linearDepth/);
  assert.match(G4_CONTACT_SHADOW_TRACE_SHADER, /uFadeStart/);
  assert.match(G4_CONTACT_SHADOW_TRACE_SHADER, /gl_FragColor = vec4\(clamp\(occlusion, 0\.0, 1\.0\), linearZ, 0\.0, 1\.0\);/);

  assert.match(G4_CONTACT_SHADOW_COMPOSITE_SHADER, /uniform sampler2D uHalfShadow;/);
  assert.match(G4_CONTACT_SHADOW_COMPOSITE_SHADER, /for \(int y = 0; y < 2; y\+\+\)/);
  assert.match(G4_CONTACT_SHADOW_COMPOSITE_SHADER, /for \(int x = 0; x < 2; x\+\+\)/);
  assert.match(G4_CONTACT_SHADOW_COMPOSITE_SHADER, /exp2\(-delta \* delta\)/);
  assert.match(G4_CONTACT_SHADOW_COMPOSITE_SHADER, /color\.rgb \*= 1\.0 - clamp\(occlusion \* uStrength, 0\.0, 0\.85\);/);
  assert.match(G4_CONTACT_SHADOW_COMPOSITE_SHADER, /gl_FragColor = vec4\(color\.rgb, color\.a\);/);
});

test('default construction is disabled: no pass registered, 0 bytes, 0 draw calls', (t) => {
  const { renderer, draws } = createMockRenderer();
  const registered = [];
  const fakePipeline = {
    addPass(stage, pass, name) { registered.push({ stage, pass, name }); return () => {}; },
  };
  const cs = createG4ContactShadows(fakePipeline, { quality: 'high' });
  t.after(() => cs.dispose());

  assert.equal(registered.length, 0);
  const ev = cs.evidence();
  assert.equal(ev.enabled, false);
  assert.equal(ev.active, false);
  assert.equal(ev.registered, false);
  assert.equal(ev.allocatedBytes, 0);
  assert.equal(ev.bytes, 0);
  assert.equal(ev.drawCalls, 0);
  assert.equal(ev.targets, null);

  const mainTarget = makeTargets(t);
  const result = cs.pass(makeContext(renderer, mainTarget));
  assert.equal(result, undefined);
  assert.equal(draws.length, 0);
  assert.equal(cs.evidence().allocatedBytes, 0);
});

test('enabled high tier registers afterScene pass, draws half-res trace + full-res composite, and accounts bytes', (t) => {
  const { renderer, draws } = createMockRenderer();
  const registered = [];
  const fakePipeline = {
    addPass(stage, pass, name) {
      registered.push({ stage, pass, name });
      return () => { registered.splice(0, registered.length); };
    },
  };
  const cs = createG4ContactShadows(fakePipeline, { quality: 'high', enabled: true });
  t.after(() => cs.dispose());

  assert.equal(registered.length, 1);
  assert.equal(registered[0].stage, 'afterScene');
  assert.equal(registered[0].name, 'g4-contact-shadows');
  assert.equal(cs.evidence().allocatedBytes, 0, 'resources allocate lazily on first drawn frame');

  const mainTarget = makeTargets(t);
  const ctx = makeContext(renderer, mainTarget);
  renderer.setRenderTarget(mainTarget);
  const replacement = cs.pass(ctx);

  assert.ok(replacement?.isWebGLRenderTarget);
  assert.notEqual(replacement, mainTarget);
  assert.equal(draws.length, 2);
  for (const draw of draws) {
    assert.notEqual(draw.target, mainTarget, 'Must never write back to mainTarget');
    assert.equal(draw.target.depthBuffer, false);
    assert.equal(draw.target.texture.type, THREE.HalfFloatType);
    assert.equal(draw.target.texture.colorSpace, THREE.LinearSRGBColorSpace);
  }
  assert.deepEqual(
    draws.map((d) => [d.target.width, d.target.height]),
    [[400, 300], [800, 600]],
  );
  assert.equal(draws[0].target.texture.format, THREE.RGFormat);
  assert.equal(draws[1].target.texture.format, THREE.RGBAFormat);
  assert.deepEqual(
    draws.map((d) => d.cacheKey),
    ['g4-contact-shadows-trace-v1', 'g4-contact-shadows-composite-v1'],
  );
  assert.equal(draws[0].uniforms.uSteps, 8);
  assert.equal(draws[0].uniforms.uMaxDistance, 1);
  assert.equal(draws[0].uniforms.uThickness, 0.35);
  assert.ok(draws[0].uniforms.uSunDirView.isVector3);
  assert.ok(Math.abs(draws[0].uniforms.uSunDirView.length() - 1) < 1e-6);
  assert.equal(draws[0].uniforms.uProjection.elements.length, 16);
  assert.equal(draws[1].uniforms.uStrength, 0.55);
  assert.equal(draws[1].uniforms.uHalfSize.x, 400);
  assert.equal(draws[1].uniforms.uHalfSize.y, 300);
  assert.equal(renderer.getRenderTarget(), mainTarget);
  assert.equal(renderer.autoClear, true);

  // 400*300*2ch*2B (RG16F half) = 480,000; 800*600*4ch*2B (RGBA16F) = 3,840,000
  const ev = cs.evidence();
  assert.equal(ev.allocatedBytes, 4_320_000);
  assert.equal(ev.bytes, 4_320_000);
  assert.equal(ev.drawCalls, 2);
  assert.equal(ev.steps, 8);
  assert.equal(ev.resolutionScale, 0.5);
  assert.equal(ev.active, true);
  assert.deepEqual(ev.targets, { half: [400, 300], output: [800, 600] });

  cs.setQuality('ultra');
  draws.length = 0;
  const ultraOut = cs.pass(ctx);
  assert.ok(ultraOut?.isWebGLRenderTarget);
  assert.equal(draws[0].uniforms.uSteps, 12);
  assert.equal(cs.evidence().steps, 12);
  assert.equal(cs.evidence().allocatedBytes, 4_320_000);
});

test('night and low sun elevation auto-deactivate the pass even when enabled', (t) => {
  const { renderer, draws } = createMockRenderer();
  const cs = createG4ContactShadows({ addPass: () => () => {} }, { quality: 'high', enabled: true });
  t.after(() => cs.dispose());
  const mainTarget = makeTargets(t);
  const ctx = makeContext(renderer, mainTarget);

  cs.pass(ctx);
  assert.equal(draws.length, 2);
  assert.equal(cs.evidence().active, true);

  // Sun below the 5-degree threshold.
  cs.setConfig({ sunElevationDeg: 2 });
  let ev = cs.evidence();
  assert.equal(ev.active, false);
  assert.equal(ev.night, true);
  assert.equal(ev.drawCalls, 0);
  const before = draws.length;
  assert.equal(cs.pass(ctx), undefined);
  assert.equal(draws.length, before, 'must draw nothing at night');

  // Exactly 5 degrees is not > 5.
  cs.setConfig({ sunElevationDeg: 5 });
  assert.equal(cs.evidence().active, false);
  assert.equal(cs.pass(ctx), undefined);

  // Night hour gate.
  cs.setConfig({ sunElevationDeg: 45, hour: 22 });
  assert.equal(cs.evidence().active, false);
  assert.equal(cs.evidence().night, true);
  assert.equal(cs.pass(ctx), undefined);

  // Explicit isNight gate.
  cs.setConfig({ hour: 12, isNight: true });
  assert.equal(cs.evidence().active, false);
  assert.equal(cs.pass(ctx), undefined);

  // Downward view-space sun direction transformed through an upright camera.
  cs.setConfig({ isNight: false, sunElevationDeg: null, sunDirView: [0, -0.9, 0.2] });
  assert.equal(cs.pass(ctx), undefined);
  assert.equal(draws.length, before);
  ev = cs.evidence();
  assert.equal(ev.active, false);
  assert.equal(ev.night, true);
  assert.ok(ev.sunElevationDeg < 5);

  // Restore daytime sun above the threshold.
  cs.setConfig({ sunDirView: [-0.4, 0.7, -0.59] });
  assert.ok(cs.pass(ctx)?.isWebGLRenderTarget);
  assert.equal(draws.length, before + 2);
  assert.equal(cs.evidence().active, true);
  assert.equal(cs.evidence().night, false);
});

test('medium and low tiers are disabled with 0 bytes; dispose and resize zero out resources', (t) => {
  const { renderer, draws } = createMockRenderer();
  let passActive = false;
  const fakePipeline = {
    addPass() { passActive = true; return () => { passActive = false; }; },
  };
  const cs = createG4ContactShadows(fakePipeline, { quality: 'high', enabled: true });
  const mainTarget = makeTargets(t);
  const ctx = makeContext(renderer, mainTarget);

  cs.pass(ctx);
  assert.equal(cs.evidence().allocatedBytes, 4_320_000);

  cs.setQuality('medium');
  assert.equal(passActive, false);
  assert.equal(cs.pass(ctx), undefined);
  assert.equal(cs.evidence().allocatedBytes, 0);
  assert.equal(cs.evidence().targets, null);
  assert.equal(cs.evidence().steps, 0);

  cs.setQuality('low');
  assert.equal(passActive, false);
  assert.equal(cs.evidence().allocatedBytes, 0);

  cs.setQuality('high');
  assert.equal(passActive, true);
  cs.pass(ctx);
  assert.equal(cs.evidence().allocatedBytes, 4_320_000);

  // Disable through setConfig (active alias supported).
  cs.setConfig({ active: false });
  assert.equal(passActive, false);
  assert.equal(cs.evidence().allocatedBytes, 0);
  assert.equal(cs.evidence().enabled, false);

  cs.setConfig({ enabled: true, steps: 6, strength: 0.4, maxDistanceM: 0.8, thickness: 0.25 });
  draws.length = 0;
  cs.pass(ctx);
  assert.equal(draws[0].uniforms.uSteps, 6);
  assert.equal(draws[0].uniforms.uMaxDistance, 0.8);
  assert.equal(draws[0].uniforms.uThickness, 0.25);
  assert.equal(draws[1].uniforms.uStrength, 0.4);

  cs.resize(1600, 1200);
  assert.deepEqual(cs.evidence().targets, { half: [800, 600], output: [1600, 1200] });
  cs.resize(0, 0);
  assert.equal(cs.evidence().allocatedBytes, 0);
  assert.equal(cs.evidence().targets, null);

  cs.pass(ctx);
  assert.ok(cs.evidence().allocatedBytes > 0);
  cs.dispose();
  const ev = cs.evidence();
  assert.equal(ev.disposed, true);
  assert.equal(ev.allocatedBytes, 0);
  assert.equal(ev.bytes, 0);
  assert.equal(ev.targets, null);
  assert.equal(ev.drawCalls, 0);
  assert.equal(passActive, false);
  const before = draws.length;
  assert.equal(cs.pass(ctx), undefined);
  assert.equal(draws.length, before);
});

test('previous output fed back as input ping-pongs to an alt target without a feedback loop', (t) => {
  const { renderer, draws } = createMockRenderer();
  const cs = createG4ContactShadows({ addPass: () => () => {} }, { quality: 'high', enabled: true });
  t.after(() => cs.dispose());
  const mainTarget = makeTargets(t);

  const camera = new THREE.PerspectiveCamera(65, 800 / 600, 0.1, 1000);
  camera.updateMatrixWorld();

  const firstOut = cs.pass({
    renderer, camera, resolution: new THREE.Vector2(800, 600),
    colorTexture: mainTarget.texture, colorTarget: mainTarget, depthTexture: mainTarget.depthTexture,
  });
  assert.ok(firstOut?.isWebGLRenderTarget);
  assert.equal(cs.evidence().allocatedBytes, 4_320_000);

  const secondOut = cs.pass({
    renderer, camera, resolution: new THREE.Vector2(800, 600),
    colorTexture: firstOut.texture, depthTexture: mainTarget.depthTexture,
  });
  assert.ok(secondOut?.isWebGLRenderTarget);
  assert.notEqual(secondOut, firstOut);
  assert.notEqual(secondOut.texture, firstOut.texture);
  assert.equal(secondOut.depthBuffer, false);
  assert.equal(secondOut.texture.type, THREE.HalfFloatType);
  assert.equal(secondOut.texture.colorSpace, THREE.LinearSRGBColorSpace);
  // Alt output adds 800 * 600 * 8 = 3,840,000 bytes.
  assert.equal(cs.evidence().allocatedBytes, 8_160_000);
  assert.deepEqual(cs.evidence().targets.outputAlt, [800, 600]);

  const thirdOut = cs.pass({
    renderer, camera, resolution: new THREE.Vector2(800, 600),
    colorTexture: secondOut.texture, colorTarget: secondOut, depthTexture: mainTarget.depthTexture,
  });
  assert.equal(thirdOut, firstOut);
  assert.equal(cs.evidence().allocatedBytes, 8_160_000);
  assert.equal(draws.length, 6);
});

test('integrates cleanly with createRenderPipeline afterScene stage', (t) => {
  const { renderer } = createMockRenderer(800, 600);
  const pipeline = createRenderPipeline(renderer);
  const cs = createG4ContactShadows(pipeline, {
    quality: 'high',
    enabled: true,
    config: { sunElevationDeg: 40 },
  });
  t.after(() => {
    cs.dispose();
    pipeline.dispose();
  });

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(65, 800 / 600, 0.1, 1000);
  camera.updateMatrixWorld();

  const ok = pipeline.render(scene, camera, { quality: 'high', hour: 14 });
  assert.equal(ok, true);

  const pipelineEvidence = pipeline.evidence();
  assert.ok(pipelineEvidence.passes.includes('afterScene:g4-contact-shadows'));
  assert.equal(cs.evidence().allocatedBytes, 4_320_000);
  assert.equal(cs.evidence().drawCalls, 2);

  cs.dispose();
  assert.equal(cs.evidence().allocatedBytes, 0);
  pipeline.render(scene, camera, { quality: 'high', hour: 14 });
  assert.ok(!pipeline.evidence().passes.includes('afterScene:g4-contact-shadows'));
});
