import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import {
  createFarSkyline,
  evaluateSkylineNightGrade,
} from '../src/far-skyline.mjs';

function compileFarShader(material) {
  const shader = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.basic.vertexShader,
    fragmentShader: THREE.ShaderLib.basic.fragmentShader,
  };
  material.onBeforeCompile(shader);
  return shader;
}

const SAMPLE_DATA = {
  chunkSize: 100,
  buildings: [
    ['way/low', 80, 40, 0, 18, 16, 36, 0],
    ['way/tower', 240, 60, 0, 32, 30, 180, 0.2],
  ],
};

test('19.05h blue hour enhances warm/cool window hierarchy, supertall beacons, and horizon blend', () => {
  const blueHour = evaluateSkylineNightGrade(19.05, 'clear');
  const earlyDusk = evaluateSkylineNightGrade(18.0, 'clear');
  const lateNight = evaluateSkylineNightGrade(23.5, 'clear');
  const preDawn = evaluateSkylineNightGrade(2.0, 'clear');

  for (const sample of [blueHour, earlyDusk, lateNight, preDawn]) {
    assert.ok(Number.isFinite(sample.windowWarmth) && sample.windowWarmth >= 0 && sample.windowWarmth <= 1);
    assert.ok(Number.isFinite(sample.beaconPulseGain) && sample.beaconPulseGain >= 0 && sample.beaconPulseGain <= 1);
    assert.ok(Number.isFinite(sample.horizonBlend) && sample.horizonBlend >= 0 && sample.horizonBlend <= 1);
  }

  assert.ok(blueHour.windowWarmth > 0.85, `expected strong 19.05h warmth, got ${blueHour.windowWarmth}`);
  assert.ok(blueHour.windowWarmth > earlyDusk.windowWarmth, '19.05h blue hour must peak above early dusk');
  assert.ok(blueHour.windowWarmth > lateNight.windowWarmth, '19.05h blue hour must peak above late-night relaxation');
  assert.ok(blueHour.beaconPulseGain > 0.75, `expected active supertall beacons at 19.05h, got ${blueHour.beaconPulseGain}`);
  assert.ok(blueHour.horizonBlend > 0.5, `expected noticeable blue-hour horizon blend, got ${blueHour.horizonBlend}`);
  assert.ok(lateNight.beaconPulseGain >= blueHour.beaconPulseGain, 'deep night keeps supertall beacons prominent');
});

test('noon 12.0h and daytime core hours zero out night grade to preserve daytime floor rhythm', () => {
  for (const hour of [7.5, 9.0, 12.0, 14.5, 17.5]) {
    for (const weather of ['clear', 'rain', 'fog', 'storm']) {
      const grade = evaluateSkylineNightGrade(hour, weather);
      assert.deepEqual(grade, {
        windowWarmth: 0,
        beaconPulseGain: 0,
        horizonBlend: 0,
      }, `expected zero grade at ${hour}h (${weather})`);
    }
  }
});

test('rain, fog, and storm softly attenuate night grade to prevent overexposure', () => {
  for (const hour of [19.05, 23.0]) {
    const clear = evaluateSkylineNightGrade(hour, 'clear');
    const overcast = evaluateSkylineNightGrade(hour, 'overcast');
    const rain = evaluateSkylineNightGrade(hour, 'rain');
    const fog = evaluateSkylineNightGrade(hour, 'fog');
    const storm = evaluateSkylineNightGrade(hour, 'storm');

    for (const dampened of [overcast, rain, fog, storm]) {
      assert.ok(dampened.windowWarmth > 0 && dampened.windowWarmth < clear.windowWarmth);
      assert.ok(dampened.beaconPulseGain > 0 && dampened.beaconPulseGain < clear.beaconPulseGain);
      assert.ok(dampened.horizonBlend > 0 && dampened.horizonBlend < clear.horizonBlend);
    }
    assert.ok(storm.windowWarmth < rain.windowWarmth, 'storm attenuates more strongly than light rain');
    assert.ok(fog.windowWarmth < overcast.windowWarmth, 'fog attenuates more strongly than overcast');
  }
});

test('evaluateSkylineNightGrade guards against invalid inputs and wraps cyclic hours', () => {
  for (const invalidHour of [NaN, Infinity, -Infinity, null, undefined, '19.05', {}, true, []]) {
    const grade = evaluateSkylineNightGrade(invalidHour, 'clear');
    assert.deepEqual(grade, {
      windowWarmth: 0,
      beaconPulseGain: 0,
      horizonBlend: 0,
    });
  }

  const ref = evaluateSkylineNightGrade(19.05, 'clear');
  const wrappedNeg = evaluateSkylineNightGrade(19.05 - 24, 'clear');
  const wrappedPos = evaluateSkylineNightGrade(19.05 + 48, 'clear');
  assert.ok(Math.abs(wrappedNeg.windowWarmth - ref.windowWarmth) < 1e-12);
  assert.ok(Math.abs(wrappedPos.windowWarmth - ref.windowWarmth) < 1e-12);
  assert.ok(Math.abs(wrappedNeg.beaconPulseGain - ref.beaconPulseGain) < 1e-12);
  assert.ok(Math.abs(wrappedPos.horizonBlend - ref.horizonBlend) < 1e-12);

  for (const weirdWeather of [null, undefined, 42, {}, '   ', 'unknown-mode']) {
    const grade = evaluateSkylineNightGrade(19.05, weirdWeather);
    assert.deepEqual(grade, ref);
  }
});

test('far skyline night shader stays single-DrawCall, GLSL ES 1.00 safe, and syncs blue-hour uniforms', () => {
  const scene = new THREE.Scene();
  const skyline = createFarSkyline(scene, SAMPLE_DATA);

  assert.equal(scene.children.length, 1);
  assert.equal(skyline.mesh.count, SAMPLE_DATA.buildings.length);
  assert.equal(skyline.mesh.geometry.getAttribute('position').count, 24);
  assert.equal(skyline.mesh.geometry.index.count, 36);
  assert.equal(skyline.getWindowDetailEvidence().addedDrawCalls, 0);
  assert.equal(skyline.getWindowDetailEvidence().addedBytes, 0);
  assert.equal(skyline.getWindowDetailEvidence().addedTextures, 0);

  const shader = compileFarShader(skyline.mesh.material);
  assert.ok(shader.fragmentShader.includes('uNightWindowWarmth'));
  assert.ok(shader.fragmentShader.includes('uNightBeaconGain'));
  assert.ok(shader.fragmentShader.includes('uNightHorizonBlend'));
  assert.ok(shader.fragmentShader.includes('uNightHorizonColor'));
  assert.ok(shader.fragmentShader.includes('vFarBuildingHeight'));
  assert.ok(shader.fragmentShader.includes('clamp(diffuseColor.rgb, vec3(0.0), vec3(1.5))'));
  assert.ok(!/\bisnan\b|\bisinf\b/.test(shader.vertexShader), 'vertex shader must stay GLSL ES 1.00 compatible');
  assert.ok(!/\bisnan\b|\bisinf\b/.test(shader.fragmentShader), 'fragment shader must stay GLSL ES 1.00 compatible');

  const horizon = new THREE.Color(0x1b2d4a);
  skyline.sync(0, 0, [], horizon, 0.9, { hour: 19.05, weather: 'clear', phase: 1.25 });
  const uniforms = skyline.getNightUniforms();
  const expectedBlue = evaluateSkylineNightGrade(19.05, 'clear');
  assert.equal(uniforms.uNightWindowWarmth.value, expectedBlue.windowWarmth);
  assert.equal(uniforms.uNightBeaconGain.value, expectedBlue.beaconPulseGain);
  assert.equal(uniforms.uNightHorizonBlend.value, expectedBlue.horizonBlend);
  assert.equal(uniforms.uNightPhase.value, 1.25);
  assert.deepEqual(uniforms.uNightHorizonColor.value.toArray(), horizon.toArray());

  skyline.setNightGrade(12.0, 'clear');
  assert.equal(uniforms.uNightWindowWarmth.value, 0);
  assert.equal(uniforms.uNightBeaconGain.value, 0);
  assert.equal(uniforms.uNightHorizonBlend.value, 0);

  skyline.dispose();
});

test('far-skyline.mjs enforces zero PointLight and zero requestAnimationFrame constraints', async () => {
  const source = await readFile(new URL('../src/far-skyline.mjs', import.meta.url), 'utf8');
  assert.ok(!source.includes('PointLight'), 'far-skyline.mjs must not create or reference PointLight');
  assert.ok(!source.includes('requestAnimationFrame'), 'far-skyline.mjs must not schedule requestAnimationFrame');
  assert.ok(!/\bisnan\b|\bisinf\b/.test(source), 'far-skyline.mjs must not emit non-ES1.00 isnan/isinf');
});
