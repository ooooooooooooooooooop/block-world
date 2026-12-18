import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import {
  createCityWater,
  evaluateWaterBlueHourAccent,
} from '../src/city-water.mjs';

const CITY_WATER_SOURCE_PATH = new URL('../src/city-water.mjs', import.meta.url);

function compileLambert(material) {
  const shader = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.lambert.vertexShader,
    fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
  };
  material.onBeforeCompile(shader, null);
  return shader;
}

function makeLightingSample(hour, weather = 'clear', time = 'sunset') {
  return {
    time,
    weather,
    hour,
    palette: {
      azimuthDeg: 255,
      elevationDeg: 10,
      top: new THREE.Color(0x1b2b4a),
      horizon: new THREE.Color(0x4c6288),
      bottom: new THREE.Color(0x283650),
      keyColor: new THREE.Color(0xffb577),
      haloColor: new THREE.Color(0xff9c52),
      haloStrength: 0.45,
      sunsetBand: 0.4,
      nightWeight: hour >= 19 || hour < 6 ? 0.85 : 0.0,
    },
    pmrem: { a: 'sunset', b: 'night', weight: 0.6 },
    keyScale: 0.75,
  };
}

test('evaluateWaterBlueHourAccent zeroes at 12.0h noon, peaks around 19.05h blue hour, and attenuates in rain/mist', () => {
  for (const weather of ['clear', 'mist', 'rain']) {
    const noon = evaluateWaterBlueHourAccent(12.0, weather);
    assert.deepEqual(noon, {
      shoreWarmGain: 0,
      bridgeGlowGain: 0,
      shimmerAmplitude: 0,
    });
  }

  const blueHourClear = evaluateWaterBlueHourAccent(19.05, 'clear');
  const lateNightClear = evaluateWaterBlueHourAccent(22.5, 'clear');
  const blueHourMist = evaluateWaterBlueHourAccent(19.05, 'mist');
  const blueHourRain = evaluateWaterBlueHourAccent(19.05, 'rain');

  assert.ok(blueHourClear.shoreWarmGain > lateNightClear.shoreWarmGain);
  assert.ok(blueHourClear.bridgeGlowGain > lateNightClear.bridgeGlowGain);
  assert.ok(blueHourClear.shimmerAmplitude > lateNightClear.shimmerAmplitude);

  assert.ok(blueHourRain.shoreWarmGain > 0 && blueHourRain.shoreWarmGain < blueHourMist.shoreWarmGain);
  assert.ok(blueHourMist.shoreWarmGain < blueHourClear.shoreWarmGain);
  assert.ok(blueHourRain.bridgeGlowGain > 0 && blueHourRain.bridgeGlowGain < blueHourClear.bridgeGlowGain);
  assert.ok(blueHourRain.shimmerAmplitude > 0 && blueHourRain.shimmerAmplitude < blueHourClear.shimmerAmplitude);
});

test('evaluateWaterBlueHourAccent guards non-finite inputs and wraps modulo 24h hours', () => {
  for (const badHour of [NaN, Infinity, -Infinity, null, undefined, '', 'not-a-number', true, {}]) {
    const res = evaluateWaterBlueHourAccent(badHour, 'clear');
    assert.deepEqual(res, {
      shoreWarmGain: 0,
      bridgeGlowGain: 0,
      shimmerAmplitude: 0,
    });
  }

  const base = evaluateWaterBlueHourAccent(19.05, 'clear');
  const wrappedNeg = evaluateWaterBlueHourAccent(-4.95, 'clear');
  const wrappedPos = evaluateWaterBlueHourAccent(43.05, 'clear');
  assert.ok(Math.abs(wrappedNeg.shoreWarmGain - base.shoreWarmGain) < 1e-12);
  assert.ok(Math.abs(wrappedPos.shoreWarmGain - base.shoreWarmGain) < 1e-12);
  assert.ok(Math.abs(wrappedPos.bridgeGlowGain - base.bridgeGlowGain) < 1e-12);
  assert.ok(Math.abs(wrappedPos.shimmerAmplitude - base.shimmerAmplitude) < 1e-12);
});

test('createCityWater wires blue-hour uniforms across setTime and setLightingSample with finite clamping', () => {
  const water = createCityWater({
    material: new THREE.MeshLambertMaterial({ color: 0x437f92 }),
    quality: 'high',
  });

  try {
    water.setTime('day', 'clear');
    assert.equal(water.uniforms.uShoreWarmGain.value, 0);
    assert.equal(water.uniforms.uBridgeGlowGain.value, 0);
    assert.equal(water.uniforms.uShimmerAmplitude.value, 0);

    water.setTime('night', 'clear');
    const nightClearShore = water.uniforms.uShoreWarmGain.value;
    assert.ok(nightClearShore > 0);
    assert.ok(water.uniforms.uBridgeGlowGain.value > 0);
    assert.ok(water.uniforms.uShimmerAmplitude.value > 0);

    water.setTime('night', 'rain');
    assert.ok(water.uniforms.uShoreWarmGain.value < nightClearShore);

    water.setLightingSample(makeLightingSample(19.05, 'clear', 'sunset'));
    const blueClear = water.evidence().blueHourAccent;
    assert.ok(blueClear.shoreWarmGain > nightClearShore);
    assert.equal(water.uniforms.uShoreWarmGain.value, blueClear.shoreWarmGain);
    assert.equal(water.uniforms.uBridgeGlowGain.value, blueClear.bridgeGlowGain);
    assert.equal(water.uniforms.uShimmerAmplitude.value, blueClear.shimmerAmplitude);

    water.setLightingSample(makeLightingSample(19.05, 'rain', 'sunset'));
    assert.ok(water.uniforms.uShoreWarmGain.value < blueClear.shoreWarmGain);

    water.setLightingSample(makeLightingSample(NaN, 'clear', 'day'));
    assert.equal(water.uniforms.uShoreWarmGain.value, 0);
    assert.equal(water.uniforms.uBridgeGlowGain.value, 0);
    assert.equal(water.uniforms.uShimmerAmplitude.value, 0);
  } finally {
    water.dispose();
  }
});

test('city-water shader injects clamped blue-hour uniforms without GLSL isnan/isinf and keeps low tier valid', () => {
  for (const quality of ['low', 'medium', 'high']) {
    const water = createCityWater({
      material: new THREE.MeshLambertMaterial({ color: 0x437f92 }),
      quality,
    });
    try {
      const shader = compileLambert(water.material);
      assert.ok(shader.uniforms.uShoreWarmGain);
      assert.ok(shader.uniforms.uBridgeGlowGain);
      assert.ok(shader.uniforms.uShimmerAmplitude);
      assert.doesNotMatch(shader.fragmentShader, /\bisnan\b|\bisinf\b/);
      if (quality !== 'low') {
        assert.match(shader.fragmentShader, /clamp\(uShoreWarmGain,\s*0\.0,\s*0\.55\)/);
        assert.match(shader.fragmentShader, /clamp\(uShimmerAmplitude,\s*0\.0,\s*0\.40\)/);
        assert.match(shader.fragmentShader, /clamp\(uBridgeGlowGain,\s*0\.0,\s*0\.45\)/);
      }
    } finally {
      water.dispose();
    }
  }
});

test('city-water source adds zero PointLights, zero rAF loops, and zero WebGLRenderTarget allocations', () => {
  const source = readFileSync(CITY_WATER_SOURCE_PATH, 'utf8');
  assert.equal(/requestAnimationFrame/.test(source), false);
  assert.equal(/new\s+(THREE\.)?PointLight/.test(source), false);
  assert.equal(/new\s+(THREE\.)?WebGLRenderTarget/.test(source), false);
});
