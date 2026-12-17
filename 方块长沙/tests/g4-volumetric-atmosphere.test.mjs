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
  DAYTIME_CLARITY,
  DEFAULT_VOLUMETRIC_CONFIG,
  resolveDaytimeVeil,
  resolveSceneFogRange,
  VOLUMETRIC_RAYMARCH_SHADER,
  VOLUMETRIC_DENOISE_SHADER,
  VOLUMETRIC_UPSAMPLE_SHADER,
} from '../src/g4-volumetric-atmosphere.mjs';
import { resolveSceneFogRange as resolveSceneFogRangeFromFog } from '../src/height-river-fog.mjs';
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

// Independent reference copy of the HEAD (2ba5c828) pre-A1 formulas: used to lock mist/rain
// weather to the pre-clarity values. Analytic drift mean is 0.9 (matches DAYTIME_CLARITY).
function headVeilReference({ distanceM, cameraY, targetY, hour, weather, tier = 'high' }) {
  const { clamp, lerp, smoothstep } = THREE.MathUtils;
  const MORNING = -Math.log(0.65) / 1500;
  const WEATHER = { clear: 1, mist: 2.25, rain: 3 };
  const TIME = { day: 0.72, night: 0.70 };
  const LEVEL = 24;
  const avg = (scale, cam, tgt) => {
    const s = Math.max(0, cam - LEVEL) / scale;
    const e = Math.max(0, tgt - LEVEL) / scale;
    const d = Math.abs(e - s);
    return Math.exp(-Math.min(s, e)) * (d < 1e-3 ? 1 - 0.5 * d : (1 - Math.exp(-d)) / d);
  };
  const time = hour >= 6 && hour < 18 ? 'day' : 'night';
  const isNight = hour >= 18.5 || hour < 5.5;
  const morning = smoothstep(hour, 6.5, 8.5) * (1 - smoothstep(hour, 8.5, 12));
  const density = MORNING * lerp(TIME[time], 1, morning) * WEATHER[weather];
  const surfaceT = Math.exp(-density * distanceM * avg(180, cameraY, targetY));
  const rainNight = weather === 'rain' && isNight;
  const mistDensity = weather === 'mist' ? 0.95 : weather === 'rain' ? 0.72 : (isNight ? 0.42 : 0.38);
  const mistScale = rainNight ? 1 : 0.55;
  const aerialScale = rainNight ? 1 : 0.52;
  const steps = 256;
  const ds = distanceM / steps;
  let tau = 0;
  for (let i = 0; i < steps; i++) {
    const s = (i + 0.5) * ds;
    const h = Math.max(cameraY + (targetY - cameraY) * (s / distanceM), 0);
    const dayAerial = lerp(0.52 * 0.965, 0.52 * 1.12, Math.exp(-h / 160));
    const highAlt = lerp(dayAerial, 1, rainNight ? 1 : 0);
    tau += (mistDensity * mistScale * 0.012 * Math.exp(-h / 28) * 0.9 + 0.38 * 0.0022 * highAlt) * ds;
  }
  const start = lerp(65, 35, rainNight ? 1 : 0);
  const rate = lerp(0.0022, 0.0032, rainNight ? 1 : 0);
  const far = (1 - Math.exp(-Math.max(distanceM - start, 0) * rate))
    * clamp(0.38 * aerialScale, 0, 1)
    * lerp(0.55, 0.35, rainNight ? 1 : 0);
  const volT = Math.exp(-tau) * (1 - 0.5 * far);
  const presets = { low: [450, 1600], medium: [600, 2100], high: [700, 2600], ultra: [820, 3200] };
  const [fogNear, fogFar] = presets[tier];
  const near = weather === 'rain' ? Math.max(205, fogNear * 0.38) : fogNear * (weather === 'mist' ? 0.48 : 1);
  const farPlane = fogFar * (weather === 'mist' ? 0.72 : weather === 'rain' ? 0.40 : 1);
  const t = clamp((distanceM - near) / (farPlane - near), 0, 1);
  const sceneVeil = t * t * (3 - 2 * t);
  return 1 - surfaceT * volT * (1 - sceneVeil);
}

test('DAYTIME_CLARITY is frozen and resolveDaytimeVeil satisfies the clear-day veil budget at 250/400/800 m', () => {
  assert.ok(Object.isFrozen(DAYTIME_CLARITY));
  assert.ok(Object.isFrozen(DAYTIME_CLARITY.clearDayVeilLimits));
  assert.equal(DAYTIME_CLARITY.riverMistHeightMeters, 28);
  assert.equal(DAYTIME_CLARITY.aerialStartMeters, 250);
  assert.deepEqual({ ...DAYTIME_CLARITY.clearDayVeilLimits }, { 250: 0.04, 400: 0.10, 800: 0.22 });

  const view = { cameraY: 261, targetY: 40 };
  // Table: distance x clear/mist/rain x 8.5h/13h (H1 aerial overlook geometry)
  const snapshot = {
    clear: { 8.5: { 250: 0.0373, 400: 0.0861, 800: 0.2073 }, 13: { 250: 0.0359, 400: 0.0840, 800: 0.2037 } },
    mist: { 8.5: { 250: 0.2276, 400: 0.3414, 800: 0.6532 }, 13: { 250: 0.2090, 400: 0.3158, 800: 0.6257 } },
    rain: { 8.5: { 250: 0.2414, 400: 0.4080, 800: 0.9041 }, 13: { 250: 0.2169, 400: 0.3772, 800: 0.8939 } },
  };
  for (const hour of [8.5, 13]) {
    for (const weather of ['clear', 'mist', 'rain']) {
      let previous = -1;
      for (const distanceM of [250, 400, 800]) {
        const v = resolveDaytimeVeil({ distanceM, ...view, hour, weather });
        assert.equal(v.weather, weather);
        assert.equal(v.clarity, weather === 'clear');
        assert.equal(v.rainNight, false);
        // Rounded table snapshot (documentation + regression lock)
        assert.ok(
          Math.abs(v.veil - snapshot[weather][hour][distanceM]) < 6e-4,
          `${weather} ${hour}h ${distanceM}m veil ${v.veil} != table ${snapshot[weather][hour][distanceM]}`,
        );
        // Layers compose multiplicatively: T = T_surface * T_volumetric * T_sceneFog
        const t = v.layers.surfaceFog.transmittance * v.layers.volumetric.transmittance * v.layers.sceneFog.transmittance;
        assert.ok(Math.abs(t - v.transmittance) < 1e-12);
        assert.ok(Math.abs(v.veil - (1 - t)) < 1e-12);
        assert.ok(Math.abs(v.hookedMaterialsVeil - (1 - v.layers.surfaceFog.transmittance * v.layers.volumetric.transmittance)) < 1e-12);
        // Hooked lit materials bypass stock linear scene.fog; the analytic layer is stock-only
        assert.equal(v.layers.sceneFog.appliesToHookedMaterials, false);
        assert.ok(v.veil >= v.hookedMaterialsVeil - 1e-12);
        if (weather === 'clear') {
          assert.ok(v.veil <= DAYTIME_CLARITY.clearDayVeilLimits[distanceM] + 1e-12,
            `clear ${hour}h ${distanceM}m veil ${v.veil} exceeds ${DAYTIME_CLARITY.clearDayVeilLimits[distanceM]}`);
          assert.equal(v.sceneFogVeil, 0, 'clear daytime scene fog starts beyond 800 m (near >= 805)');
        } else {
          // Regression lock: mist/rain keep the pre-A1 HEAD values
          assert.ok(Math.abs(v.veil - headVeilReference({ distanceM, ...view, hour, weather })) < 1e-9,
            `${weather} ${hour}h ${distanceM}m drift from HEAD reference`);
        }
        // Veil grows monotonically with distance
        assert.ok(v.veil > previous + 1e-4);
        previous = v.veil;
      }
    }
  }

  // Clear-day morning excess is confined to the 28 m low layer: the aerial overlook
  // (261 m -> 40 m) gains less than 1% veil at 800 m from the 8.5h inversion
  const morning = resolveDaytimeVeil({ distanceM: 800, ...view, hour: 8.5, weather: 'clear' });
  const noon = resolveDaytimeVeil({ distanceM: 800, ...view, hour: 13, weather: 'clear' });
  assert.ok(morning.layers.surfaceFog.morningOpticalDepth > 0);
  assert.equal(noon.layers.surfaceFog.morningOpticalDepth, 0);
  assert.ok(morning.layers.surfaceFog.morningOpticalDepth < 0.01);
  assert.ok(morning.veil - noon.veil < 0.01);
  assert.ok(morning.layers.surfaceFog.baseOpticalDepth > 0);
  assert.ok(Math.abs(
    morning.layers.surfaceFog.opticalDepth
      - morning.layers.surfaceFog.baseOpticalDepth
      - morning.layers.surfaceFog.morningOpticalDepth,
  ) < 1e-12);
  // Low riverside view (R1) keeps the morning low mist: morning optical depth is several times larger
  const low = resolveDaytimeVeil({ distanceM: 800, cameraY: 43.6, targetY: 40.6, hour: 8.5, weather: 'clear' });
  assert.ok(low.layers.surfaceFog.morningOpticalDepth > morning.layers.surfaceFog.morningOpticalDepth * 2);
  assert.ok(low.surfaceFogVeil > noon.surfaceFogVeil);

  // Clear daytime pushes the stock linear scene.fog start beyond 800 m so it contributes 0
  assert.ok(morning.layers.sceneFog.near >= 805);
  assert.equal(morning.layers.sceneFog.near, resolveSceneFogRange({ tier: 'high', weather: 'clear', hour: 8.5 }).near);

  // Rain-night: volumetric scales locked to 1.0 (G4-P1 convention)
  const rainNight = resolveDaytimeVeil({ distanceM: 800, ...view, hour: 22, weather: 'rain' });
  assert.equal(rainNight.rainNight, true);
  assert.equal(rainNight.clarity, false);
  assert.equal(rainNight.layers.volumetric.rainNight, true);
  assert.equal(rainNight.layers.volumetric.aerialScaleEffective, 1);
  assert.equal(rainNight.layers.volumetric.mistScaleEffective, 1);
  assert.ok(Math.abs(rainNight.veil - headVeilReference({ distanceM: 800, ...view, hour: 22, weather: 'rain' })) < 1e-9);
  // Mist and rain daytime keep the previous daytime scales (0.55 / 0.52), not the clear scales
  const mist = resolveDaytimeVeil({ distanceM: 400, ...view, hour: 13, weather: 'mist' });
  assert.equal(mist.layers.volumetric.aerialScaleEffective, 0.52);
  assert.equal(mist.layers.volumetric.mistScaleEffective, 0.55);
  const clear = resolveDaytimeVeil({ distanceM: 400, ...view, hour: 13, weather: 'clear' });
  assert.equal(clear.layers.volumetric.aerialScaleEffective, 0.40);
  assert.equal(clear.layers.volumetric.mistScaleEffective, 0.30);
});

test('resolveSceneFogRange is exported from both modules and keeps clear-day near >= preset', () => {
  assert.equal(resolveSceneFogRange, resolveSceneFogRangeFromFog);
  for (const tier of ['ultra', 'high', 'medium', 'low']) {
    const r = resolveSceneFogRange({ tier, weather: 'clear', hour: 10 });
    const r0 = resolveSceneFogRange({ tier, weather: 'clear', hour: 22 });
    assert.ok(r.near >= r0.near && r.far >= r0.far);
    assert.deepEqual(resolveSceneFogRange({ tier, weather: 'rain', hour: 10 }), {
      near: Math.max(205, r0.near * 0.38), far: r0.far * 0.40,
    });
    assert.deepEqual(resolveSceneFogRange({ tier, weather: 'mist', hour: 10 }), {
      near: r0.near * 0.48, far: r0.far * 0.72,
    });
  }
});

test('A1 uniforms: unknown/mist/rain weather keeps uClearClarity 0; clear daytime enables it; setConfig/evidence expose new fields', (t) => {
  const fx = createFixture();
  t.after(fx.cleanup);
  fx.volumetric.setQuality('ultra');

  // Default state: weather unknown -> clarity path strictly neutral, all HEAD-era uniforms identical
  let ev = fx.volumetric.evidence();
  assert.equal(ev.weather, null);
  assert.equal(ev.clearClarityActive, false);
  assert.equal(ev.aerialStartMeters, 250);
  assert.equal(ev.clearAerialScale, 0.40);
  assert.equal(ev.clearMistScale, 0.30);
  fx.run();
  const [ray0, , up0] = fx.draws;
  const ru0 = ray0.material.uniforms;
  const uu0 = up0.material.uniforms;
  const headRaymarch = {
    uScatterAnisotropy: 0.62, uRiverMistHeight: 28, uRiverBaseHeight: 0, uMistDensity: 0.45,
    uAerialPerspectiveStrength: 0.38, uDaytimeMistScale: 0.55, uDaytimeAerialScale: 0.52,
    uIsRainNight: 0, uMaxDistance: 360, uRaymarchSteps: 24,
  };
  for (const [name, expected] of Object.entries(headRaymarch)) {
    assert.equal(ru0[name].value, expected, `raymarch ${name} must equal HEAD default`);
  }
  const headUpsample = { uAerialPerspectiveStrength: 0.38, uDaytimeAerialScale: 0.52, uIsRainNight: 0 };
  for (const [name, expected] of Object.entries(headUpsample)) {
    assert.equal(uu0[name].value, expected, `upsample ${name} must equal HEAD default`);
  }
  // Exactly four new raymarch uniforms and three new upsample uniforms are added
  const headRaymarchNames = new Set([...Object.keys(headRaymarch), ...['uSceneDepth', 'uClipPlanes', 'uIsOrthographic', 'uInverseProjection', 'uCameraWorldMatrix', 'uCameraPosition', 'uQuarterSize', 'uSunDir', 'uSunColor', 'uMistColor', 'uSunScreenPos', 'uSunVisible', 'uFrameIndex']]);
  const addedRaymarch = Object.keys(ru0).filter((name) => !headRaymarchNames.has(name)).sort();
  assert.deepEqual(addedRaymarch, ['uAerialStart', 'uClearAerialScale', 'uClearClarity', 'uClearMistScale']);
  const headUpsampleNames = new Set([...Object.keys(headUpsample), ...['uSceneDepth', 'uClipPlanes', 'uIsOrthographic', 'uSceneColor', 'uVolumetric', 'uQuarterSize', 'uMistColor']]);
  const addedUpsample = Object.keys(uu0).filter((name) => !headUpsampleNames.has(name)).sort();
  assert.deepEqual(addedUpsample, ['uAerialStart', 'uClearAerialScale', 'uClearClarity']);
  // New uniforms default to their documented values; clarity off
  assert.equal(ru0.uAerialStart.value, 250);
  assert.equal(ru0.uClearClarity.value, 0);
  assert.equal(ru0.uClearAerialScale.value, 0.40);
  assert.equal(ru0.uClearMistScale.value, 0.30);
  assert.equal(uu0.uAerialStart.value, 250);
  assert.equal(uu0.uClearClarity.value, 0);
  assert.equal(uu0.uClearAerialScale.value, 0.40);

  // Mist / rain keep clarity neutral
  for (const mode of ['mist', 'rain']) {
    fx.volumetric.setWeather(mode);
    fx.run();
    const rd = fx.draws[fx.draws.length - 3];
    const ud = fx.draws[fx.draws.length - 1];
    assert.equal(rd.material.uniforms.uClearClarity.value, 0, `${mode} raymarch clarity must be 0`);
    assert.equal(ud.material.uniforms.uClearClarity.value, 0, `${mode} upsample clarity must be 0`);
    ev = fx.volumetric.evidence();
    assert.equal(ev.weather, mode);
    assert.equal(ev.clearClarityActive, false);
  }
  // Invalid weather modes are ignored
  fx.volumetric.setWeather('snow');
  fx.volumetric.setSunAndWeather({ weather: 'fog', isRainNight: false });
  assert.equal(fx.volumetric.evidence().weather, 'rain');

  // Clear weather enables clarity on both passes; HEAD-era uniforms stay untouched
  fx.volumetric.setSunAndWeather({ sunDir: [0.4, 0.8, 0.45], color: 0xfff5e6, mistDensity: 0.38, isRainNight: false, weather: 'clear' });
  fx.run();
  const rayC = fx.draws[fx.draws.length - 3].material.uniforms;
  const upC = fx.draws[fx.draws.length - 1].material.uniforms;
  assert.equal(rayC.uClearClarity.value, 1);
  assert.equal(upC.uClearClarity.value, 1);
  assert.equal(upC.uAerialStart.value, 250);
  assert.equal(rayC.uDaytimeMistScale.value, 0.55);
  assert.equal(rayC.uDaytimeAerialScale.value, 0.52);
  ev = fx.volumetric.evidence();
  assert.equal(ev.weather, 'clear');
  assert.equal(ev.clearClarityActive, true);
  // Evidence legacy formulas unchanged
  assert.equal(ev.effectiveMistDensity, 0.38 * 0.55);
  assert.ok(Math.abs(ev.effectiveAerialPerspectiveStrength - 0.38 * 0.52) < 1e-12);

  // Clear weather at rain-night locks clarity back to 0 and volumetric scale to 1.0
  fx.volumetric.setSunAndWeather({ weather: 'clear', isRainNight: true, mistDensity: 0.72 });
  fx.run();
  assert.equal(fx.draws[fx.draws.length - 3].material.uniforms.uClearClarity.value, 0);
  assert.equal(fx.draws[fx.draws.length - 1].material.uniforms.uClearClarity.value, 0);
  ev = fx.volumetric.evidence();
  assert.equal(ev.clearClarityActive, false);
  assert.equal(ev.isRainNight, true);
  assert.equal(ev.effectiveMistDensity, 0.72);
  assert.equal(ev.effectiveAerialPerspectiveStrength, 0.38);
  assert.equal(computeEffectiveAerialScale(261, 0.52, true), 1.0);

  // Rain-night rain weather stays locked at 1.0 with clarity 0
  fx.volumetric.setSunAndWeather({ weather: 'rain', isRainNight: true, mistDensity: 0.72 });
  fx.run();
  assert.equal(fx.draws[fx.draws.length - 3].material.uniforms.uClearClarity.value, 0);
  assert.equal(fx.volumetric.evidence().weather, 'rain');

  // setConfig accepts the new tuning fields (clamped/validated) and null resets to defaults
  fx.volumetric.setConfig({ aerialStartMeters: 300, clearAerialScale: 0.75, clearMistScale: 5, daytimeMistDensityScale: 0.55 });
  ev = fx.volumetric.evidence();
  assert.equal(ev.aerialStartMeters, 300);
  assert.equal(ev.clearAerialScale, 0.75);
  assert.equal(ev.clearMistScale, 2, 'clearMistScale must clamp to [0, 2]');
  fx.volumetric.setConfig({ aerialStartMeters: -5, clearAerialScale: 0.6 });
  assert.equal(fx.volumetric.evidence().aerialStartMeters, 300, 'negative aerialStartMeters must be ignored');
  assert.equal(fx.volumetric.evidence().clearAerialScale, 0.6);
  fx.run();
  assert.equal(fx.draws[fx.draws.length - 3].material.uniforms.uAerialStart.value, 300);
  assert.equal(fx.draws[fx.draws.length - 1].material.uniforms.uClearAerialScale.value, 0.6);
  fx.volumetric.setConfig(null);
  ev = fx.volumetric.evidence();
  assert.equal(ev.aerialStartMeters, 250);
  assert.equal(ev.clearAerialScale, 0.40);
  assert.equal(ev.clearMistScale, 0.30);
  assert.equal(DEFAULT_VOLUMETRIC_CONFIG.aerialStartMeters, 250);
  assert.equal(DEFAULT_VOLUMETRIC_CONFIG.clearAerialScale, 0.40);
  assert.equal(DEFAULT_VOLUMETRIC_CONFIG.clearMistScale, 0.30);
});
