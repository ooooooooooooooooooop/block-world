import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { resolveCityLighting } from '../src/city-lighting.mjs';
import { sampleTimeOfDay } from '../src/time-of-day.mjs';
import {
  createCityWater,
  evaluateWaterBlueHourAccent,
} from '../src/city-water.mjs';

function compileLambert(material) {
  const shader = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.lambert.vertexShader,
    fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
  };
  material.onBeforeCompile(shader);
  return shader;
}

test('evaluateWaterBlueHourAccent peaks softly at 19.05h blue hour, zeroes at 12.0h noon, and attenuates in rain', () => {
  const noon = evaluateWaterBlueHourAccent(12.0, 'clear');
  assert.deepEqual(noon, { shoreWarmGain: 0, bridgeGlowGain: 0, shimmerAmplitude: 0 });
  assert.deepEqual(evaluateWaterBlueHourAccent(10.0, 'clear'), { shoreWarmGain: 0, bridgeGlowGain: 0, shimmerAmplitude: 0 });
  assert.deepEqual(evaluateWaterBlueHourAccent(12.0, 'rain'), { shoreWarmGain: 0, bridgeGlowGain: 0, shimmerAmplitude: 0 });

  const blueStart = evaluateWaterBlueHourAccent(18.5, 'clear');
  const blueHero = evaluateWaterBlueHourAccent(19.05, 'clear');
  const night = evaluateWaterBlueHourAccent(21.5, 'clear');
  const lateNight = evaluateWaterBlueHourAccent(23.5, 'clear');

  for (const sample of [blueStart, blueHero, night, lateNight]) {
    assert.ok(Number.isFinite(sample.shoreWarmGain) && sample.shoreWarmGain > 0 && sample.shoreWarmGain <= 0.55);
    assert.ok(Number.isFinite(sample.bridgeGlowGain) && sample.bridgeGlowGain > 0 && sample.bridgeGlowGain <= 0.45);
    assert.ok(Number.isFinite(sample.shimmerAmplitude) && sample.shimmerAmplitude > 0 && sample.shimmerAmplitude <= 0.40);
  }

  // 19.05h hero blue hour has a gentle lift over both 18.5h and 23.5h.
  assert.ok(blueHero.shoreWarmGain > blueStart.shoreWarmGain);
  assert.ok(blueHero.shoreWarmGain > lateNight.shoreWarmGain);
  assert.ok(blueHero.bridgeGlowGain > blueStart.bridgeGlowGain);
  assert.ok(blueHero.shimmerAmplitude > lateNight.shimmerAmplitude);

  // Rain & mist attenuate gains to prevent wet-surface overexposure.
  const blueMist = evaluateWaterBlueHourAccent(19.05, 'mist');
  const blueRain = evaluateWaterBlueHourAccent(19.05, 'rain');
  assert.ok(blueMist.shoreWarmGain < blueHero.shoreWarmGain && blueMist.shoreWarmGain > 0);
  assert.ok(blueRain.shoreWarmGain < blueMist.shoreWarmGain && blueRain.shoreWarmGain > 0);
  assert.ok(blueRain.bridgeGlowGain < blueHero.bridgeGlowGain * 0.5);
  assert.ok(blueRain.shimmerAmplitude < blueHero.shimmerAmplitude * 0.5);

  // 24h wrap-around & garbage input defense.
  for (const wrapped of [evaluateWaterBlueHourAccent(19.05 + 24, 'clear'), evaluateWaterBlueHourAccent(19.05 - 24, 'clear')]) {
    assert.ok(Math.abs(wrapped.shoreWarmGain - blueHero.shoreWarmGain) < 1e-12);
    assert.ok(Math.abs(wrapped.bridgeGlowGain - blueHero.bridgeGlowGain) < 1e-12);
    assert.ok(Math.abs(wrapped.shimmerAmplitude - blueHero.shimmerAmplitude) < 1e-12);
  }
  for (const bad of [NaN, Infinity, -Infinity, null, undefined, 'not-a-number']) {
    assert.deepEqual(evaluateWaterBlueHourAccent(bad, 'clear'), {
      shoreWarmGain: 0,
      bridgeGlowGain: 0,
      shimmerAmplitude: 0,
    });
  }
});

test('createCityWater wires blue-hour uniforms, clamps shader output, and avoids isnan/isinf', (t) => {
  const water = createCityWater({ material: new THREE.MeshLambertMaterial(), quality: 'high' });
  t.after(() => water.dispose());

  const sBlueHero = sampleTimeOfDay(19.05, 'clear', resolveCityLighting);
  const sBlueRain = sampleTimeOfDay(19.05, 'rain', resolveCityLighting);
  const sNoon = sampleTimeOfDay(12.0, 'clear', resolveCityLighting);

  water.setLightingSample(sBlueHero);
  const heroExpected = evaluateWaterBlueHourAccent(19.05, 'clear');
  assert.equal(water.uniforms.uShoreWarmGain.value, heroExpected.shoreWarmGain);
  assert.equal(water.uniforms.uBridgeGlowGain.value, heroExpected.bridgeGlowGain);
  assert.equal(water.uniforms.uShimmerAmplitude.value, heroExpected.shimmerAmplitude);
  assert.deepEqual(water.evidence().blueHourAccent, heroExpected);

  water.setLightingSample(sBlueRain);
  assert.ok(water.uniforms.uShoreWarmGain.value < heroExpected.shoreWarmGain);
  assert.ok(water.uniforms.uBridgeGlowGain.value < heroExpected.bridgeGlowGain);
  assert.ok(water.uniforms.uShimmerAmplitude.value < heroExpected.shimmerAmplitude);

  water.setLightingSample(sNoon);
  assert.equal(water.uniforms.uShoreWarmGain.value, 0);
  assert.equal(water.uniforms.uBridgeGlowGain.value, 0);
  assert.equal(water.uniforms.uShimmerAmplitude.value, 0);

  for (const quality of ['low', 'medium', 'high', 'ultra']) {
    const qWater = createCityWater({ material: new THREE.MeshLambertMaterial(), quality });
    qWater.setTime('night', 'rain');
    const shader = compileLambert(qWater.material);
    assert.doesNotMatch(shader.fragmentShader, /\b(isnan|isinf)\b/i);
    assert.match(shader.fragmentShader, /wColor = clamp\(wColor, vec3\(0\.0\), vec3\(4\.0\)\);/);
    if (quality !== 'low') {
      assert.match(shader.fragmentShader, /uniform float uShoreWarmGain;/);
      assert.match(shader.fragmentShader, /uniform float uBridgeGlowGain;/);
      assert.match(shader.fragmentShader, /uniform float uShimmerAmplitude;/);
      assert.match(shader.fragmentShader, /wBankGlow = wBankGlow \/ \(vec3\(1\.0\) \+ wBankGlow \* 1\.15\);/);
    }
    qWater.dispose();
  }
});

test('city-water.mjs enforces zero PointLight, zero requestAnimationFrame, and zero RenderTarget', async () => {
  const source = await readFile(new URL('../src/city-water.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\bPointLight\b/);
  assert.doesNotMatch(source, /\brequestAnimationFrame\b/);
  assert.doesNotMatch(source, /\bWebGLRenderTarget\b/);
  assert.doesNotMatch(source, /\b(isnan|isinf)\b/i);
});
