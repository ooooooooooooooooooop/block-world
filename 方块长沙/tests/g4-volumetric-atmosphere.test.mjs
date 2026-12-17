import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import {
  createG4VolumetricAtmosphere,
  computeRenderTargetBytes,
  computeEffectiveAerialScale,
  DEFAULT_VOLUMETRIC_CONFIG,
  VOLUMETRIC_RAYMARCH_SHADER,
  VOLUMETRIC_DENOISE_SHADER,
  VOLUMETRIC_UPSAMPLE_SHADER,
} from '../src/g4-volumetric-atmosphere.mjs';
import { resolveArtProfileConfig } from '../src/art-profile.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function createFixture(options = {}) {
  let registeredPass;
  let adds = 0;
  let removes = 0;
  let failAtDraw = -1;
  const mainTarget = new THREE.WebGLRenderTarget(1280, 720, {
    type: THREE.HalfFloatType,
    colorSpace: THREE.LinearSRGBColorSpace,
    depthBuffer: true,
    depthTexture: new THREE.DepthTexture(1280, 720, THREE.UnsignedIntType),
  });
  let currentTarget = mainTarget;
  const draws = [];
  const targetHistory = [];

  const pipeline = {
    addPass(stage, fn, name) {
      assert.equal(stage, 'afterScene');
      assert.equal(name, options.passName ?? 'g4-volumetric-atmosphere');
      registeredPass = fn;
      adds += 1;
      return () => {
        registeredPass = undefined;
        removes += 1;
      };
    },
  };

  const renderer = {
    autoClear: true,
    getRenderTarget: () => currentTarget,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    setRenderTarget(rt) {
      currentTarget = rt;
      targetHistory.push(rt);
    },
    render(scene) {
      if (failAtDraw === draws.length) {
        throw new Error('simulated volumetric draw failure');
      }
      const mesh = scene.children[0];
      const material = mesh.material;
      const boundTextures = [];
      for (const uniform of Object.values(material.uniforms)) {
        if (uniform?.value?.isTexture) boundTextures.push(uniform.value);
      }
      draws.push({
        target: currentTarget,
        material,
        boundTextures,
        steps: material.uniforms.uRaymarchSteps?.value,
        isRainNight: material.uniforms.uIsRainNight?.value,
        mistDensity: material.uniforms.uMistDensity?.value,
      });
    },
  };

  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.5, 900);
  camera.position.set(12, 18, 40);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();

  const input = {
    renderer,
    camera,
    resolution: new THREE.Vector2(1280, 720),
    depthTexture: mainTarget.depthTexture,
    colorTexture: mainTarget.texture,
    colorTarget: mainTarget,
    mainTarget,
  };

  const volumetric = createG4VolumetricAtmosphere(pipeline, options);

  return {
    volumetric,
    mainTarget,
    renderer,
    input,
    draws,
    targetHistory,
    hasPass: () => typeof registeredPass === 'function',
    run: () => (registeredPass ? registeredPass(input) : undefined),
    counts: () => ({ adds, removes }),
    failOnDraw: (index) => {
      failAtDraw = index;
    },
    cleanup: () => {
      volumetric.dispose();
      mainTarget.dispose();
    },
  };
}

test('low and medium tiers stay disabled with 0 draw calls and 0 allocatedBytes', (t) => {
  const fx = createFixture();
  t.after(fx.cleanup);

  assert.equal(fx.hasPass(), false);
  assert.equal(fx.volumetric.evidence().allocatedBytes, 0);
  assert.equal(fx.volumetric.evidence().bytes, 0);
  assert.equal(fx.volumetric.evidence().drawCallsPerFrame, 0);

  fx.volumetric.setQuality('low');
  assert.equal(fx.hasPass(), false);
  assert.equal(fx.run(), undefined);
  assert.equal(fx.draws.length, 0);
  assert.equal(fx.volumetric.evidence().raymarchSteps, 0);
  assert.equal(fx.volumetric.evidence().allocatedBytes, 0);

  fx.volumetric.setQuality('medium');
  assert.equal(fx.hasPass(), false);
  assert.equal(fx.run(), undefined);
  assert.equal(fx.draws.length, 0);
  assert.equal(fx.volumetric.evidence().raymarchSteps, 0);
  assert.equal(fx.volumetric.evidence().allocatedBytes, 0);
  assert.deepEqual(fx.counts(), { adds: 0, removes: 0 });
});

test('high (16 steps) and ultra (24 steps) isolate linear HDR output, prevent feedback loops, and preserve alpha', (t) => {
  const fx = createFixture();
  t.after(fx.cleanup);

  fx.volumetric.setQuality('high');
  assert.equal(fx.hasPass(), true);
  assert.deepEqual(fx.counts(), { adds: 1, removes: 0 });

  const replacement = fx.run();
  assert.ok(replacement?.isWebGLRenderTarget, 'afterScene pass must return a replacement WebGLRenderTarget');
  assert.notEqual(replacement, fx.input.colorTarget, 'must never write back to colorTarget');
  assert.notEqual(replacement, fx.input.mainTarget, 'must never write back to mainTarget');
  assert.equal(replacement.depthBuffer, false, 'output target must not carry a depth attachment');
  assert.equal(replacement.depthTexture, null);
  assert.equal(replacement.texture.type, THREE.HalfFloatType);
  assert.equal(replacement.texture.colorSpace, THREE.LinearSRGBColorSpace);
  assert.deepEqual([replacement.width, replacement.height], [1280, 720]);

  assert.equal(fx.draws.length, 3);
  const [raymarchDraw, denoiseDraw, upsampleDraw] = fx.draws;

  // Verify 1/4-resolution targets and strict no-feedback-loop binding.
  assert.deepEqual([raymarchDraw.target.width, raymarchDraw.target.height], [320, 180]);
  assert.deepEqual([denoiseDraw.target.width, denoiseDraw.target.height], [320, 180]);
  assert.equal(upsampleDraw.target, replacement);
  assert.equal(raymarchDraw.steps, 16);

  for (const draw of fx.draws) {
    assert.notEqual(draw.target, fx.input.colorTarget, 'never bind colorTarget for writing');
    assert.notEqual(draw.target, fx.input.mainTarget, 'never bind mainTarget for writing');
    assert.equal(draw.target.depthBuffer, false, 'no internal target may allocate depth');
    assert.equal(
      draw.boundTextures.includes(draw.target.texture),
      false,
      'must never sample from the same target currently bound for writing',
    );
  }

  // Verify Alpha preservation contract (1 - reflectivity) and NoBlending in upsample shader.
  assert.equal(upsampleDraw.material.blending, THREE.NoBlending);
  assert.equal(upsampleDraw.material.toneMapped, false);
  assert.match(VOLUMETRIC_UPSAMPLE_SHADER, /vec4\s+sceneSample\s*=\s*texture2D\(uSceneColor,\s*vUv\)/);
  assert.match(VOLUMETRIC_UPSAMPLE_SHADER, /gl_FragColor\s*=\s*vec4\(composedRgb,\s*sceneSample\.a\)/);

  // Verify renderer state restored after pass.
  assert.equal(fx.renderer.getRenderTarget(), fx.mainTarget);
  assert.equal(fx.renderer.autoClear, true);

  // Switch to ultra -> 24 steps, reuses same registration.
  fx.volumetric.setQuality('ultra');
  assert.deepEqual(fx.counts(), { adds: 1, removes: 0 });
  const ultraOutput = fx.run();
  assert.equal(ultraOutput, replacement);
  assert.equal(fx.draws[3].steps, 24);
  assert.equal(fx.volumetric.evidence().raymarchSteps, 24);
});

test('allocatedBytes accurately tracks 1/4-res raymarch, denoise, and full-res output targets and zeroes on downgrade/dispose', (t) => {
  const fx = createFixture();
  t.after(fx.cleanup);

  fx.volumetric.setQuality('high');
  // Lazy allocation: 0 bytes before first render.
  assert.equal(fx.volumetric.evidence().allocatedBytes, 0);
  assert.equal(fx.volumetric.evidence().bytes, 0);

  fx.run();
  // 1280x720 full + two 320x180 quarter RGBA16F (8 bytes/px) targets.
  const expected1280 = (2 * 320 * 180 + 1280 * 720) * 8;
  const ev1 = fx.volumetric.evidence();
  assert.equal(ev1.allocatedBytes, expected1280);
  assert.equal(ev1.bytes, expected1280);
  assert.equal(fx.volumetric.allocatedBytes, expected1280);
  assert.equal(fx.volumetric.bytes, expected1280);
  assert.equal(ev1.targets.count, 3);
  assert.equal(ev1.targets.quarter.bytes + ev1.targets.denoise.bytes + ev1.targets.output.bytes, expected1280);

  // Resize to 1920x1080 -> quarter 480x270.
  fx.input.resolution.set(1920, 1080);
  fx.run();
  const expected1080 = (2 * 480 * 270 + 1920 * 1080) * 8;
  assert.equal(fx.volumetric.evidence().allocatedBytes, expected1080);
  assert.equal(fx.volumetric.evidence().bytes, expected1080);

  // Downgrading to medium immediately releases GPU targets and zeroes allocatedBytes.
  fx.volumetric.setQuality('medium');
  assert.equal(fx.hasPass(), false);
  assert.equal(fx.volumetric.evidence().allocatedBytes, 0);
  assert.equal(fx.volumetric.evidence().bytes, 0);
  assert.equal(fx.volumetric.evidence().targets.count, 0);

  // Re-enabling on ultra allocates again, then dispose() permanently zeroes.
  fx.volumetric.setQuality('ultra');
  const out = fx.run();
  assert.equal(computeRenderTargetBytes(out), 1920 * 1080 * 8);
  assert.equal(fx.volumetric.evidence().allocatedBytes, expected1080);

  let disposedEvents = 0;
  const latestTargets = new Set(fx.draws.slice(-3).map((d) => d.target));
  for (const rt of latestTargets) {
    rt.addEventListener('dispose', () => {
      disposedEvents += 1;
    });
  }

  fx.volumetric.dispose();
  assert.equal(disposedEvents, 3);
  assert.equal(fx.volumetric.evidence().disposed, true);
  assert.equal(fx.volumetric.evidence().allocatedBytes, 0);
  assert.equal(fx.volumetric.evidence().bytes, 0);
  assert.equal(fx.volumetric.allocatedBytes, 0);

  // Post-dispose quality changes must remain no-op.
  fx.volumetric.setQuality('ultra');
  assert.equal(fx.hasPass(), false);
  assert.equal(fx.volumetric.evidence().allocatedBytes, 0);
});

test('setConfig integrates art-profile nextGenSlots and setSunAndWeather supports day, dusk, and rain-night', (t) => {
  const fx = createFixture();
  t.after(fx.cleanup);

  const gen4High = resolveArtProfileConfig('next-gen4-preview', 'high').nextGenSlots.g4b_volumetricAtmosphere;
  fx.volumetric.setConfig(gen4High);
  fx.volumetric.setQuality('high');
  assert.equal(fx.hasPass(), true);

  // Daylight
  fx.volumetric.setSunAndWeather({
    sunDir: [0.4, 0.8, 0.45],
    color: 0xfff5e6,
    mistDensity: 0.35,
    isRainNight: false,
  });
  fx.run();
  let ev = fx.volumetric.evidence();
  assert.equal(ev.isRainNight, false);
  assert.equal(ev.mistDensity, 0.35);
  assert.equal(ev.scatterAnisotropy, gen4High.scatterAnisotropy);
  assert.equal(ev.riverMistHeightMeters, gen4High.riverMistHeightMeters);
  assert.equal(ev.aerialPerspectiveStrength, gen4High.aerialPerspectiveStrength);
  assert.equal(fx.draws[0].isRainNight, 0);
  assert.equal(fx.draws[0].mistDensity, 0.35);

  // Dusk
  fx.volumetric.setSunAndWeather({
    sunDir: new THREE.Vector3(-0.9, 0.25, -0.35),
    color: '#ffb16f',
    mistDensity: 0.65,
    isRainNight: false,
  });
  fx.run();
  ev = fx.volumetric.evidence();
  assert.equal(ev.mistDensity, 0.65);
  assert.equal(ev.colorHex, '#ffb16f');

  // Rain night
  fx.volumetric.setSunAndWeather({
    sunDir: { x: 0.3, y: 0.6, z: 0.7 },
    color: 0xbcd1ff,
    mistDensity: 0.85,
    isRainNight: true,
  });
  fx.run();
  ev = fx.volumetric.evidence();
  assert.equal(ev.isRainNight, true);
  assert.equal(fx.draws[6].isRainNight, 1);
  assert.equal(fx.draws[6].mistDensity, 0.85);

  // Disabled slot from legacy-gen1 immediately releases targets and zeroes allocatedBytes.
  const legacySlot = resolveArtProfileConfig('legacy-gen1', 'ultra').nextGenSlots.g4b_volumetricAtmosphere;
  fx.volumetric.setConfig(legacySlot);
  assert.equal(fx.hasPass(), false);
  assert.equal(fx.volumetric.evidence().allocatedBytes, 0);
  assert.equal(fx.volumetric.evidence().bytes, 0);
});

test('shaders implement Henyey-Greenstein, river mist decay, IGN jitter, bilateral denoise/upsample, and zero PointLights', (t) => {
  const fx = createFixture();
  t.after(fx.cleanup);

  assert.match(VOLUMETRIC_RAYMARCH_SHADER, /henyeyGreenstein/);
  assert.match(VOLUMETRIC_RAYMARCH_SHADER, /interleavedGradientNoise/);
  assert.match(VOLUMETRIC_RAYMARCH_SHADER, /exp\(-heightAboveRiver\s*\/\s*mistScaleHeight\)/);
  assert.match(VOLUMETRIC_RAYMARCH_SHADER, /uAerialPerspectiveStrength/);
  assert.match(VOLUMETRIC_DENOISE_SHADER, /depthWeight/);
  assert.match(VOLUMETRIC_UPSAMPLE_SHADER, /exp\(-normDelta \* normDelta\)/);

  const srcPath = path.resolve(__dirname, '../src/g4-volumetric-atmosphere.mjs');
  const srcText = fs.readFileSync(srcPath, 'utf8');
  assert.doesNotMatch(srcText, /\bPointLight\b/, 'module must never instantiate or reference PointLight');
  assert.equal(fx.volumetric.evidence().pointLights, 0);
});

test('guards missing depth/perspective camera and restores renderer state on draw failure', (t) => {
  const fx = createFixture();
  t.after(fx.cleanup);

  fx.volumetric.setQuality('high');
  fx.input.depthTexture = null;
  assert.equal(fx.run(), undefined);
  assert.equal(fx.draws.length, 0);
  assert.equal(fx.volumetric.evidence().allocatedBytes, 0);

  fx.input.depthTexture = fx.mainTarget.depthTexture;
  fx.failOnDraw(1);
  assert.throws(() => fx.run(), /simulated volumetric draw failure/);
  assert.equal(fx.renderer.getRenderTarget(), fx.mainTarget);
  assert.equal(fx.renderer.autoClear, true);
});

test('prevents feedback loop via lazy-allocated alias output target and tracks its bytes until downgrade/dispose', (t) => {
  const fx = createFixture();
  t.after(fx.cleanup);

  fx.volumetric.setQuality('high');

  // Frame 1: normal mainTarget input -> allocates primary outputTarget only (3 targets).
  const out1 = fx.run();
  assert.ok(out1?.isWebGLRenderTarget);
  const expectedBase = (2 * 320 * 180 + 1280 * 720) * 8;
  assert.equal(fx.volumetric.evidence().targets.count, 3);
  assert.equal(fx.volumetric.evidence().targets.outputAlt, null);
  assert.equal(fx.volumetric.evidence().allocatedBytes, expectedBase);

  // Frame 2: feed out1.texture / out1 back as colorTexture / colorTarget -> must switch to lazy outputTargetAlt.
  fx.input.colorTexture = out1.texture;
  fx.input.colorTarget = out1;
  const out2 = fx.run();
  assert.ok(out2?.isWebGLRenderTarget);
  assert.notEqual(out2, out1, 'must switch away from aliased primary outputTarget');
  assert.notEqual(out2.texture, out1.texture);
  assert.equal(out2.depthBuffer, false);
  assert.equal(out2.texture.type, THREE.HalfFloatType);
  assert.equal(out2.texture.colorSpace, THREE.LinearSRGBColorSpace);

  const upsampleDraw2 = fx.draws[5];
  assert.equal(upsampleDraw2.target, out2);
  assert.equal(upsampleDraw2.boundTextures.includes(out2.texture), false, 'never sample write target');
  assert.equal(upsampleDraw2.boundTextures.includes(out1.texture), true, 'safely sample previous output');

  const expectedWithAlt = (2 * 320 * 180 + 2 * 1280 * 720) * 8;
  const evAlt = fx.volumetric.evidence();
  assert.equal(evAlt.targets.count, 4);
  assert.equal(evAlt.targets.outputAlt.bytes, 1280 * 720 * 8);
  assert.equal(evAlt.allocatedBytes, expectedWithAlt);
  assert.equal(fx.volumetric.allocatedBytes, expectedWithAlt);

  // Frame 3: feed only colorTexture = out1.texture (without colorTarget) -> still detects texture alias.
  fx.input.colorTarget = undefined;
  fx.input.colorTexture = out1.texture;
  const out3 = fx.run();
  assert.equal(out3, out2);

  // Frame 4: feed out2 back -> ping-pongs cleanly to out1 with no extra allocation.
  fx.input.colorTexture = out2.texture;
  fx.input.colorTarget = out2;
  const out4 = fx.run();
  assert.equal(out4, out1);
  assert.equal(fx.volumetric.evidence().targets.count, 4);
  assert.equal(fx.volumetric.evidence().allocatedBytes, expectedWithAlt);

  // Downgrade to medium -> releases all 4 targets and zeroes allocatedBytes.
  fx.volumetric.setQuality('medium');
  assert.equal(fx.volumetric.evidence().allocatedBytes, 0);
  assert.equal(fx.volumetric.evidence().targets.count, 0);

  // Re-enable, trigger alt allocation, then dispose() -> all 4 targets disposed and bytes zeroed.
  fx.volumetric.setQuality('ultra');
  fx.input.colorTexture = fx.mainTarget.texture;
  fx.input.colorTarget = fx.mainTarget;
  const reOut1 = fx.run();
  fx.input.colorTexture = reOut1.texture;
  fx.input.colorTarget = reOut1;
  const reOut2 = fx.run();
  assert.notEqual(reOut2, reOut1);
  assert.equal(fx.volumetric.evidence().targets.count, 4);

  let disposedCount = 0;
  const allTargets = new Set([
    ...fx.draws.slice(-6).map((d) => d.target),
  ]);
  for (const rt of allTargets) {
    rt.addEventListener('dispose', () => {
      disposedCount += 1;
    });
  }
  fx.volumetric.dispose();
  assert.equal(disposedCount, 4);
  assert.equal(fx.volumetric.evidence().allocatedBytes, 0);
});

test('supports orthographic camera linear depth and guards invalid or reversed-depth cameras', (t) => {
  const fx = createFixture();
  t.after(fx.cleanup);

  assert.match(VOLUMETRIC_RAYMARCH_SHADER, /uniform float uIsOrthographic;/);
  assert.match(VOLUMETRIC_RAYMARCH_SHADER, /mix\(nearPlane,\s*farPlane,\s*depth\)/);
  assert.match(VOLUMETRIC_DENOISE_SHADER, /uIsOrthographic/);
  assert.match(VOLUMETRIC_UPSAMPLE_SHADER, /uIsOrthographic/);

  const orthoCamera = new THREE.OrthographicCamera(-60, 60, 35, -35, 0.5, 450);
  orthoCamera.position.set(10, 40, 20);
  orthoCamera.lookAt(0, 0, 0);
  orthoCamera.updateMatrixWorld();
  orthoCamera.updateProjectionMatrix();

  fx.volumetric.setQuality('high');
  const perspectiveCamera = fx.input.camera;
  fx.input.camera = orthoCamera;

  const outOrtho = fx.run();
  assert.ok(outOrtho?.isWebGLRenderTarget);
  assert.equal(fx.draws.length, 3);
  for (const draw of fx.draws) {
    assert.equal(draw.material.uniforms.uIsOrthographic.value, 1);
  }
  assert.equal(fx.volumetric.evidence().lastFrameDrawCalls, 3);

  // Switch back to perspective -> uIsOrthographic resets to 0.
  fx.input.camera = perspectiveCamera;
  fx.run();
  assert.equal(fx.draws.length, 6);
  for (const draw of fx.draws.slice(3)) {
    assert.equal(draw.material.uniforms.uIsOrthographic.value, 0);
  }

  // Unsupported / reversed-depth camera must still be skipped safely.
  fx.input.camera = { isPerspectiveCamera: false, isOrthographicCamera: false };
  assert.equal(fx.run(), undefined);
  assert.equal(fx.draws.length, 6);

  fx.input.camera = { isPerspectiveCamera: true, reversedDepth: true };
  assert.equal(fx.run(), undefined);
  assert.equal(fx.draws.length, 6);
});

test('daytime clear atmosphere reduces mist and aerial perspective by 40%-50% while keeping rain-night untouched', (t) => {
  const fx = createFixture();
  t.after(fx.cleanup);

  const gen4Ultra = resolveArtProfileConfig('next-gen4-preview', 'ultra').nextGenSlots.g4b_volumetricAtmosphere;
  fx.volumetric.setConfig(gen4Ultra);
  fx.volumetric.setQuality('ultra');

  // Clear daytime (e.g. 08:30 overlook)
  fx.volumetric.setSunAndWeather({
    sunDir: [0.45, 0.52, 0.72],
    color: 0xfff5e6,
    mistDensity: 0.38,
    isRainNight: false,
  });
  fx.run();

  const dayEv = fx.volumetric.evidence();
  assert.equal(dayEv.isRainNight, false);
  assert.equal(dayEv.pointLights, 0);
  assert.ok(
    dayEv.effectiveMistDensity <= 0.38 * 0.6 && dayEv.effectiveMistDensity >= 0.38 * 0.5,
    `expected daytime effectiveMistDensity in [0.19, 0.228], got ${dayEv.effectiveMistDensity}`,
  );
  assert.ok(
    dayEv.effectiveAerialPerspectiveStrength <= 0.38 * 0.6 && dayEv.effectiveAerialPerspectiveStrength >= 0.38 * 0.5,
    `expected daytime effectiveAerialPerspectiveStrength in [0.19, 0.228], got ${dayEv.effectiveAerialPerspectiveStrength}`,
  );

  const [dayRaymarch, , dayUpsample] = fx.draws;
  assert.equal(dayRaymarch.material.uniforms.uDaytimeMistScale.value, gen4Ultra.daytimeMistDensityScale);
  assert.equal(dayRaymarch.material.uniforms.uDaytimeAerialScale.value, gen4Ultra.daytimeAerialPerspectiveScale);
  assert.equal(dayUpsample.material.uniforms.uDaytimeAerialScale.value, gen4Ultra.daytimeAerialPerspectiveScale);

  // Rain-night (e.g. Wuyi Square / Pozi Street rain-night) must remain completely unchanged
  fx.volumetric.setSunAndWeather({
    sunDir: [0.3, 0.6, 0.7],
    color: 0xbcd1ff,
    mistDensity: 0.72,
    isRainNight: true,
  });
  fx.run();

  const nightEv = fx.volumetric.evidence();
  assert.equal(nightEv.isRainNight, true);
  assert.equal(nightEv.effectiveMistDensity, 0.72);
  assert.equal(nightEv.effectiveAerialPerspectiveStrength, 0.38);
  assert.equal(nightEv.pointLights, 0);

  const expectedNightMist = new THREE.Color(0.10, 0.16, 0.27).lerp(new THREE.Color(0xbcd1ff), 0.18);
  assert.equal(nightEv.mistColorHex, `#${expectedNightMist.getHexString()}`);

  assert.match(VOLUMETRIC_RAYMARCH_SHADER, /uDaytimeMistScale/);
  assert.match(VOLUMETRIC_RAYMARCH_SHADER, /uDaytimeAerialScale/);
  assert.match(VOLUMETRIC_RAYMARCH_SHADER, /dayAerialFactor/);
  assert.match(VOLUMETRIC_RAYMARCH_SHADER, /highAltAtten/);
  assert.match(VOLUMETRIC_RAYMARCH_SHADER, /aerialDensity\s*=\s*max\(uAerialPerspectiveStrength,\s*0\.0\)\s*\*\s*0\.0022;/);
  assert.match(VOLUMETRIC_UPSAMPLE_SHADER, /uDaytimeAerialScale/);
});

test('effective aerial perspective scale stays within [0.50, 0.60] across 0m/160m/261m in daytime and 1.0 in rain-night', () => {
  const scale = DEFAULT_VOLUMETRIC_CONFIG.daytimeAerialPerspectiveScale;
  for (const heightMeters of [0, 160, 261]) {
    const dayScale = computeEffectiveAerialScale(heightMeters, scale, false);
    assert.ok(
      dayScale >= 0.50 && dayScale <= 0.60,
      `expected daytime effective aerial scale at ${heightMeters}m in [0.50, 0.60], got ${dayScale}`,
    );
    const nightScale = computeEffectiveAerialScale(heightMeters, scale, true);
    assert.equal(nightScale, 1.0, `rain-night effective aerial scale at ${heightMeters}m must stay 1.0`);
  }
});
