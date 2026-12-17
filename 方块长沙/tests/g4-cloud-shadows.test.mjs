import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createRenderPipeline } from '../src/render-pipeline.mjs';
import {
  createG4CloudShadows,
  G4_CLOUD_SHADOW_SHADER,
} from '../src/g4-cloud-shadows.mjs';
import { createCityClouds, cloudLayoutUniforms } from '../src/city-clouds.mjs';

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
            assert.notEqual(
              u.value,
              bound.texture,
              'WebGL2 feedback loop: reading currently bound render target texture'
            );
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

test('G4 Cloud Shadows shader encodes dual-layer periodic FBM, orthographic/perspective depth, and alpha preservation', () => {
  assert.match(G4_CLOUD_SHADOW_SHADER, /periodicFbm/);
  assert.match(G4_CLOUD_SHADOW_SHADER, /uLoopPeriodSec/);
  assert.match(G4_CLOUD_SHADOW_SHADER, /uIsOrthographic/);
  assert.match(G4_CLOUD_SHADOW_SHADER, /uInverseProjection/);
  assert.match(G4_CLOUD_SHADOW_SHADER, /uInverseView/);
  assert.match(G4_CLOUD_SHADOW_SHADER, /vec4 base = texture2D\(uColor, vUv\)/);
  assert.match(G4_CLOUD_SHADOW_SHADER, /gl_FragColor = vec4\(shadedRgb, base\.a\)/);
});

test('G4 Cloud Shadows prevents WebGL2 feedback loops with alias double-buffering and never writes back to mainTarget', (t) => {
  const { renderer, draws } = createMockRenderer(800, 600);
  const registered = [];
  const fakePipeline = {
    addPass(stage, pass, name) {
      registered.push({ stage, pass, name });
      return () => {};
    },
  };

  const clouds = createG4CloudShadows(fakePipeline, { quality: 'high' });
  t.after(() => clouds.dispose());

  assert.equal(registered.length, 1);
  assert.equal(registered[0].stage, 'afterScene');
  assert.equal(registered[0].name, 'g4-cloud-shadows');
  assert.equal(clouds.evidence().allocatedBytes, 0);
  assert.equal(clouds.evidence().loopPeriodSec, 5.5);
  assert.equal(clouds.evidence().pointLights, 0);

  const mainTarget = new THREE.WebGLRenderTarget(800, 600, { type: THREE.HalfFloatType });
  const depthTexture = new THREE.DepthTexture(800, 600);
  t.after(() => {
    mainTarget.dispose();
    depthTexture.dispose();
  });

  renderer.setRenderTarget(mainTarget);
  const camera = new THREE.PerspectiveCamera(60, 800 / 600, 0.1, 1000);
  camera.updateMatrixWorld();

  const firstOut = clouds.pass({
    renderer,
    camera,
    resolution: new THREE.Vector2(800, 600),
    colorTexture: mainTarget.texture,
    colorTarget: mainTarget,
    mainTarget,
    depthTexture,
    timeSec: 1.25,
  });

  assert.ok(firstOut?.isWebGLRenderTarget);
  assert.notEqual(firstOut, mainTarget);
  assert.equal(draws.length, 1);
  assert.equal(firstOut.depthBuffer, false);
  assert.equal(firstOut.texture.type, THREE.HalfFloatType);
  assert.equal(firstOut.texture.colorSpace, THREE.LinearSRGBColorSpace);
  assert.equal(draws[0].cacheKey, 'g4-cloud-shadows-v1');
  assert.equal(draws[0].material.uniforms.uColor.value, null, 'Texture uniforms must be cleared after render');
  assert.equal(draws[0].material.uniforms.uDepth.value, null, 'Depth uniform must be cleared after render');
  assert.equal(renderer.getRenderTarget(), mainTarget);
  assert.equal(renderer.autoClear, true);

  // Alias double-buffering check: passing firstOut as input colorTarget/colorTexture must switch to alt target
  const secondOut = clouds.pass({
    renderer,
    camera,
    resolution: new THREE.Vector2(800, 600),
    colorTexture: firstOut.texture,
    colorTarget: firstOut,
    mainTarget,
    depthTexture,
    timeSec: 5.5,
  });

  assert.ok(secondOut?.isWebGLRenderTarget);
  assert.notEqual(secondOut, firstOut, 'Alias double-buffering must switch to outputTargetAlt');
  assert.notEqual(secondOut, mainTarget);
  assert.equal(draws.length, 2);
  assert.equal(clouds.evidence().allocatedBytes, 800 * 600 * 8 * 2);
});

test('G4 Cloud Shadows preserves aliased input target across resolution changes (32x32 -> 64x64) without disposing it and accounts exact per-target bytes', (t) => {
  const { renderer, draws } = createMockRenderer(64, 64);
  const fakePipeline = { addPass: () => () => {} };
  const clouds = createG4CloudShadows(fakePipeline, { quality: 'high' });
  t.after(() => clouds.dispose());

  const mainTarget = new THREE.WebGLRenderTarget(32, 32, { type: THREE.HalfFloatType });
  const depthTexture32 = new THREE.DepthTexture(32, 32);
  const depthTexture64 = new THREE.DepthTexture(64, 64);
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
  camera.updateMatrixWorld();
  t.after(() => {
    mainTarget.dispose();
    depthTexture32.dispose();
    depthTexture64.dispose();
  });

  // Pass 1: 32x32 -> writes into outputTarget (32x32)
  const firstOut = clouds.pass({
    renderer,
    camera,
    resolution: new THREE.Vector2(32, 32),
    colorTexture: mainTarget.texture,
    colorTarget: mainTarget,
    mainTarget,
    depthTexture: depthTexture32,
    timeSec: 1.0,
  });
  assert.equal(firstOut.width, 32);
  assert.equal(firstOut.height, 32);
  assert.equal(clouds.evidence().allocatedBytes, 32 * 32 * 8);

  // Attach dispose spy and content marker on firstOut (which will be sampled as aliased input at 64x64)
  let firstOutDisposed = 0;
  firstOut.addEventListener('dispose', () => {
    firstOutDisposed++;
  });
  firstOut.texture.userData = { sentinel: '32x32-content' };

  // Pass 2: aliased input firstOut (32x32) -> new resolution 64x64
  const secondOut = clouds.pass({
    renderer,
    camera,
    resolution: new THREE.Vector2(64, 64),
    colorTexture: firstOut.texture,
    colorTarget: firstOut,
    mainTarget,
    depthTexture: depthTexture64,
    timeSec: 2.0,
  });

  assert.notEqual(secondOut, firstOut);
  assert.notEqual(secondOut.texture, firstOut.texture);
  assert.equal(firstOutDisposed, 0, 'Aliased input target must not be disposed before sampling');
  assert.equal(firstOut.width, 32, 'Aliased input target width must remain 32');
  assert.equal(firstOut.height, 32, 'Aliased input target height must remain 32');
  assert.equal(firstOut.texture.userData.sentinel, '32x32-content');
  assert.equal(secondOut.width, 64);
  assert.equal(secondOut.height, 64);
  assert.equal(draws.length, 2);
  assert.equal(draws[1].target, secondOut);
  assert.equal(draws[1].uniforms.uColor, firstOut.texture);

  const ev = clouds.evidence();
  assert.equal(ev.allocatedBytes, 32 * 32 * 8 + 64 * 64 * 8);
  assert.equal(ev.bytes, 32 * 32 * 8 + 64 * 64 * 8);
  assert.deepEqual(ev.targets, { output: [32, 32], outputAlt: [64, 64] });

  // Pass 3 (reverse alias): aliased input secondOut (64x64) -> 48x48 resizes only outputTarget, preserving secondOut
  let secondOutDisposed = 0;
  secondOut.addEventListener('dispose', () => {
    secondOutDisposed++;
  });
  const thirdOut = clouds.pass({
    renderer,
    camera,
    resolution: new THREE.Vector2(48, 48),
    colorTexture: secondOut.texture,
    colorTarget: secondOut,
    mainTarget,
    depthTexture: depthTexture64,
    timeSec: 3.0,
  });

  assert.equal(thirdOut, firstOut);
  assert.equal(secondOutDisposed, 0, 'Aliased alt input target must not be disposed before sampling');
  assert.equal(secondOut.width, 64);
  assert.equal(secondOut.height, 64);
  assert.equal(thirdOut.width, 48);
  assert.equal(thirdOut.height, 48);
  const ev3 = clouds.evidence();
  assert.equal(ev3.allocatedBytes, 48 * 48 * 8 + 64 * 64 * 8);
  assert.deepEqual(ev3.targets, { output: [48, 48], outputAlt: [64, 64] });
});

test('G4 Cloud Shadows supports both PerspectiveCamera and OrthographicCamera via uIsOrthographic', (t) => {
  const { renderer, draws } = createMockRenderer(640, 360);
  const fakePipeline = { addPass: () => () => {} };
  const clouds = createG4CloudShadows(fakePipeline, { quality: 'high' });
  t.after(() => clouds.dispose());

  const mainTarget = new THREE.WebGLRenderTarget(640, 360, { type: THREE.HalfFloatType });
  const depthTexture = new THREE.DepthTexture(640, 360);
  t.after(() => {
    mainTarget.dispose();
    depthTexture.dispose();
  });

  const persp = new THREE.PerspectiveCamera(55, 640 / 360, 0.5, 1200);
  persp.updateMatrixWorld();
  clouds.pass({
    renderer,
    camera: persp,
    resolution: new THREE.Vector2(640, 360),
    colorTexture: mainTarget.texture,
    colorTarget: mainTarget,
    depthTexture,
  });
  assert.equal(draws[0].uniforms.uIsOrthographic, 0.0);

  const ortho = new THREE.OrthographicCamera(-100, 100, 100, -100, 0.1, 1000);
  ortho.updateMatrixWorld();
  clouds.pass({
    renderer,
    camera: ortho,
    resolution: new THREE.Vector2(640, 360),
    colorTexture: mainTarget.texture,
    colorTarget: mainTarget,
    depthTexture,
  });
  assert.equal(draws[1].uniforms.uIsOrthographic, 1.0);
});

test('G4 Cloud Shadows automatically skips draw calls during rain and night', (t) => {
  const { renderer, draws } = createMockRenderer(800, 600);
  const fakePipeline = { addPass: () => () => {} };
  const clouds = createG4CloudShadows(fakePipeline, { quality: 'high' });
  t.after(() => clouds.dispose());

  const mainTarget = new THREE.WebGLRenderTarget(800, 600, { type: THREE.HalfFloatType });
  const depthTexture = new THREE.DepthTexture(800, 600);
  const camera = new THREE.PerspectiveCamera(60, 800 / 600, 0.1, 1000);
  camera.updateMatrixWorld();
  t.after(() => {
    mainTarget.dispose();
    depthTexture.dispose();
  });

  const baseCtx = {
    renderer,
    camera,
    resolution: new THREE.Vector2(800, 600),
    colorTexture: mainTarget.texture,
    colorTarget: mainTarget,
    depthTexture,
  };

  // Clear daytime draws 1 pass
  const dayOut = clouds.pass({ ...baseCtx, time: 'day', weather: 'clear', hour: 10 });
  assert.ok(dayOut?.isWebGLRenderTarget);
  assert.equal(draws.length, 1);
  assert.equal(clouds.evidence().drawCalls, 1);

  // Rain skips draw
  const rainOut = clouds.pass({ ...baseCtx, time: 'day', weather: 'rain' });
  assert.equal(rainOut, undefined);
  assert.equal(draws.length, 1);
  assert.equal(clouds.evidence().drawCalls, 0);
  assert.equal(clouds.evidence().effectiveStrength, 0);

  // Night mode skips draw
  const nightOut = clouds.pass({ ...baseCtx, time: 'night', weather: 'clear' });
  assert.equal(nightOut, undefined);
  assert.equal(draws.length, 1);
  assert.equal(clouds.evidence().drawCalls, 0);

  // Night hour (22:00 and 03:00) skips draw
  assert.equal(clouds.pass({ ...baseCtx, time: 'day', weather: 'clear', hour: 22 }), undefined);
  assert.equal(clouds.pass({ ...baseCtx, time: 'day', weather: 'clear', hour: 3 }), undefined);
  assert.equal(draws.length, 1);
});

test('G4 Cloud Shadows enforces low/medium 0-byte release, exact allocatedBytes accounting, and dispose() zeroing', () => {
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

  const clouds = createG4CloudShadows(fakePipeline, { quality: 'high' });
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

  // High: full res (800x600) * 8B = 3,840,000
  clouds.pass(ctx);
  let ev = clouds.evidence();
  assert.equal(ev.allocatedBytes, 3_840_000);
  assert.equal(ev.bytes, 3_840_000);
  assert.equal(ev.drawCalls, 1);
  assert.equal(ev.pointLights, 0);
  assert.equal(ev.enabled, true);

  // Medium tier: 0 draw calls, 0 allocations, GPU resources released
  const drawsBeforeMedium = draws.length;
  clouds.setQuality('medium');
  assert.equal(passActive, false);
  assert.equal(clouds.pass(ctx), undefined);
  assert.equal(draws.length, drawsBeforeMedium);
  ev = clouds.evidence();
  assert.equal(ev.allocatedBytes, 0);
  assert.equal(ev.bytes, 0);
  assert.equal(ev.drawCalls, 0);
  assert.equal(ev.active, false);

  // Low tier: 0 draw calls, 0 allocations
  clouds.setQuality('low');
  assert.equal(passActive, false);
  assert.equal(clouds.pass(ctx), undefined);
  ev = clouds.evidence();
  assert.equal(ev.allocatedBytes, 0);
  assert.equal(ev.bytes, 0);
  assert.equal(ev.drawCalls, 0);
  assert.equal(ev.active, false);

  // Re-enable at ultra, then disable via setConfig({ enabled: false })
  clouds.setQuality('ultra');
  assert.equal(passActive, true);
  clouds.pass(ctx);
  ev = clouds.evidence();
  assert.equal(ev.allocatedBytes, 3_840_000);
  assert.equal(ev.drawCalls, 1);

  clouds.setConfig({ enabled: false });
  assert.equal(passActive, false);
  assert.equal(clouds.pass(ctx), undefined);
  ev = clouds.evidence();
  assert.equal(ev.allocatedBytes, 0);
  assert.equal(ev.bytes, 0);
  assert.equal(ev.enabled, false);

  // Re-enable, render, then dispose()
  clouds.setConfig({ enabled: true });
  clouds.pass(ctx);
  assert.ok(clouds.evidence().allocatedBytes > 0);
  clouds.dispose();
  ev = clouds.evidence();
  assert.equal(ev.disposed, true);
  assert.equal(ev.allocatedBytes, 0);
  assert.equal(ev.bytes, 0);
  assert.equal(ev.targets, null);
  assert.equal(ev.pointLights, 0);

  mainTarget.dispose();
  depthTexture.dispose();
});

test('G4 Cloud Shadows integrates cleanly with createRenderPipeline afterScene stage', (t) => {
  const { renderer, targets } = createMockRenderer(800, 600);
  const pipeline = createRenderPipeline(renderer);
  const clouds = createG4CloudShadows(pipeline, { quality: 'high' });

  t.after(() => {
    clouds.dispose();
    pipeline.dispose();
  });

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 800 / 600, 0.1, 1000);
  camera.updateMatrixWorld();

  const rendered = pipeline.render(scene, camera, {
    quality: 'high',
    hour: 10,
    enabled: false,
  });

  assert.equal(rendered, true);
  const pipeEvidence = pipeline.evidence();
  assert.ok(pipeEvidence.passes.includes('afterScene:g4-cloud-shadows'));
  assert.equal(clouds.evidence().drawCalls, 1);
  assert.equal(clouds.evidence().pointLights, 0);

  clouds.dispose();
  pipeline.dispose();
  assert.equal(clouds.evidence().allocatedBytes, 0);
  assert.equal(pipeline.bytes, 0);
  assert.equal(targets.size, 0);
});

test('G4 Cloud Shadows shares cloudLayoutUniforms with city-clouds without increasing allocatedBytes', (t) => {
  const { renderer, draws } = createMockRenderer(800, 600);
  const fakePipeline = { addPass: () => () => {} };
  const clouds = createG4CloudShadows(fakePipeline, { quality: 'high' });
  t.after(() => clouds.dispose());

  const shared = cloudLayoutUniforms();
  assert.match(G4_CLOUD_SHADOW_SHADER, /uCloudAltitude/);
  assert.match(G4_CLOUD_SHADOW_SHADER, /uCloudDriftSpeed/);
  assert.match(G4_CLOUD_SHADOW_SHADER, /uCloudMinRadius/);
  assert.match(G4_CLOUD_SHADOW_SHADER, /uCloudMaxRadius/);
  assert.match(G4_CLOUD_SHADOW_SHADER, /uCloudCount/);

  const mainTarget = new THREE.WebGLRenderTarget(800, 600, { type: THREE.HalfFloatType });
  const depthTexture = new THREE.DepthTexture(800, 600);
  const camera = new THREE.PerspectiveCamera(60, 800 / 600, 0.1, 1000);
  camera.updateMatrixWorld();
  t.after(() => {
    mainTarget.dispose();
    depthTexture.dispose();
  });

  clouds.pass({
    renderer,
    camera,
    resolution: new THREE.Vector2(800, 600),
    colorTexture: mainTarget.texture,
    colorTarget: mainTarget,
    mainTarget,
    depthTexture,
    timeSec: 1.5,
  });

  assert.equal(draws.length, 1);
  assert.equal(draws[0].uniforms.uCloudAltitude, shared.uCloudAltitude.value);
  assert.equal(draws[0].uniforms.uCloudDriftSpeed, shared.uCloudDriftSpeed.value);
  assert.equal(draws[0].uniforms.uCloudMinRadius, shared.uCloudMinRadius.value);
  assert.equal(draws[0].uniforms.uCloudMaxRadius, shared.uCloudMaxRadius.value);
  assert.equal(draws[0].uniforms.uCloudCount, shared.uCloudCount.value);
  assert.equal(clouds.evidence().allocatedBytes, 800 * 600 * 8);
});

test('G4 Cloud Shadows uses single drift source and stays in exact phase sync with city-clouds', (t) => {
  assert.match(G4_CLOUD_SHADOW_SHADER, /float driftAngle = uCloudDriftAngle;/);
  assert.doesNotMatch(G4_CLOUD_SHADOW_SHADER, /uCloudDriftAngle\s*\+\s*uTime/);

  const { renderer, draws } = createMockRenderer(800, 600);
  const fakePipeline = { addPass: () => () => {} };
  const cloudShadows = createG4CloudShadows(fakePipeline, { quality: 'high' });
  const scene = new THREE.Scene();
  const skyClouds = createCityClouds(scene, { cloudCount: 4 });
  const mainTarget = new THREE.WebGLRenderTarget(800, 600, { type: THREE.HalfFloatType });
  const depthTexture = new THREE.DepthTexture(800, 600);
  const camera = new THREE.PerspectiveCamera(60, 800 / 600, 0.1, 1000);
  camera.updateMatrixWorld();

  t.after(() => {
    cloudShadows.dispose();
    skyClouds.dispose();
    mainTarget.dispose();
    depthTexture.dispose();
  });

  // Advance sky clouds across multiple frames and share their accumulated uCloudDriftAngle
  skyClouds.update(0.25, 100, 200, 0, 0, 0);
  skyClouds.update(0.25, 100, 200, 0, 0, 0);
  const skyUniforms = skyClouds.mesh.material.userData.cloudUniforms;
  const expectedAngle = skyUniforms.uCloudDriftAngle.value;
  assert.equal(expectedAngle, skyClouds.mesh.rotation.y);
  assert.ok(expectedAngle > 0);

  // Even with a large timeSec, passing cloudDriftAngle must not double-drift
  cloudShadows.pass({
    renderer,
    camera,
    resolution: new THREE.Vector2(800, 600),
    colorTexture: mainTarget.texture,
    colorTarget: mainTarget,
    mainTarget,
    depthTexture,
    timeSec: 12.5,
    cloudDriftAngle: expectedAngle,
    cloudRingCenter: skyUniforms.uCloudRingCenter.value,
  });

  assert.equal(draws.length, 1);
  assert.equal(draws[0].uniforms.uCloudDriftAngle, expectedAngle);
  assert.deepEqual(draws[0].uniforms.uCloudRingCenter.toArray(), [100, 200]);

  // Fallback when cloudDriftAngle is omitted: compute single drift angle from timeSec
  cloudShadows.pass({
    renderer,
    camera,
    resolution: new THREE.Vector2(800, 600),
    colorTexture: mainTarget.texture,
    colorTarget: mainTarget,
    mainTarget,
    depthTexture,
    timeSec: 10.0,
  });

  const shared = cloudLayoutUniforms();
  const fallbackExpected = 10.0 * (shared.uCloudDriftSpeed.value / shared.uCloudAngularScale.value);
  assert.equal(draws.length, 2);
  assert.equal(draws[1].uniforms.uCloudDriftAngle, fallbackExpected);
});
