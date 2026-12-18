import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import {
  createCanopyFoliage,
  evaluateCanopyBlueHourTint,
} from '../src/canopy-foliage.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

const compileMaterial = (material) => {
  const shader = { ...THREE.ShaderLib.lambert, uniforms: {} };
  material.onBeforeCompile(shader);
  return shader;
};

test('evaluateCanopyBlueHourTint gives cool blue rim tint at 19.05h and zeroes at 12.0h noon', () => {
  const blueHour = evaluateCanopyBlueHourTint(19.05, 'clear', false);
  assert.ok(blueHour.skyRimGain > 0.2, `expected skyRimGain > 0.2 at 19.05h, got ${blueHour.skyRimGain}`);
  assert.ok(blueHour.shadowDeepen > 0.1, `expected shadowDeepen > 0.1 at 19.05h, got ${blueHour.shadowDeepen}`);
  assert.ok(blueHour.breezeScale > 0 && blueHour.breezeScale <= 1);

  const noon = evaluateCanopyBlueHourTint(12.0, 'clear', false);
  assert.equal(noon.skyRimGain, 0);
  assert.equal(noon.shadowDeepen, 0);
  assert.equal(noon.breezeScale, 1);
});

test('evaluateCanopyBlueHourTint damps breeze in rain and locks breezeScale to 0 under reducedMotion', () => {
  const clearDusk = evaluateCanopyBlueHourTint(19.05, 'clear', false);
  const rainDusk = evaluateCanopyBlueHourTint(19.05, 'rain', false);
  const mistDusk = evaluateCanopyBlueHourTint(19.05, 'mist', false);
  assert.ok(rainDusk.breezeScale < clearDusk.breezeScale, 'rain must damp breezeScale below clear');
  assert.ok(rainDusk.breezeScale > 0 && rainDusk.breezeScale < 0.8);
  assert.ok(mistDusk.breezeScale < clearDusk.breezeScale);

  for (const hour of [12.0, 19.05, 5.45, 0]) {
    for (const weather of ['clear', 'mist', 'rain']) {
      const reduced = evaluateCanopyBlueHourTint(hour, weather, true);
      assert.equal(reduced.breezeScale, 0, `reducedMotion must lock breezeScale to 0 at ${hour}h/${weather}`);
      assert.ok(Number.isFinite(reduced.skyRimGain) && reduced.skyRimGain >= 0);
      assert.ok(Number.isFinite(reduced.shadowDeepen) && reduced.shadowDeepen >= 0);
    }
  }
});

test('evaluateCanopyBlueHourTint guards against non-finite and invalid inputs', () => {
  for (const badHour of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, undefined, null, '19']) {
    for (const badWeather of ['clear', undefined, null, 42, 'typhoon']) {
      const res = evaluateCanopyBlueHourTint(badHour, badWeather, false);
      assert.ok(Number.isFinite(res.skyRimGain) && res.skyRimGain >= 0 && res.skyRimGain <= 1);
      assert.ok(Number.isFinite(res.breezeScale) && res.breezeScale >= 0 && res.breezeScale <= 1);
      assert.ok(Number.isFinite(res.shadowDeepen) && res.shadowDeepen >= 0 && res.shadowDeepen <= 1);

      const reduced = evaluateCanopyBlueHourTint(badHour, badWeather, true);
      assert.equal(reduced.breezeScale, 0);
    }
  }
});

test('createCanopyFoliage wires blue-hour uniforms without changing -city-crown-v3 cache key or season uniforms', () => {
  const canopy = createCanopyFoliage();
  const material = new THREE.MeshLambertMaterial();
  material.customProgramCacheKey = () => 'craft-base';
  canopy.apply(material);
  const shader = compileMaterial(material);

  assert.equal(material.customProgramCacheKey(), 'craft-base-city-crown-v3');
  assert.match(shader.fragmentShader, /uCrownBlueRim/);
  assert.match(shader.fragmentShader, /uCrownShadowDeepen/);

  // 19.05h blue hour
  canopy.sync({ time: 'sunset', weather: 'clear', hour: 19.05 });
  const expectedDusk = evaluateCanopyBlueHourTint(19.05, 'clear', false);
  assert.equal(shader.uniforms.uCrownBlueRim.value, expectedDusk.skyRimGain);
  assert.equal(shader.uniforms.uCrownShadowDeepen.value, expectedDusk.shadowDeepen);
  assert.ok(Math.abs(shader.uniforms.uCrownBreeze.value - 0.10 * expectedDusk.breezeScale) < 1e-12);

  // 12.0h noon resets blue-hour rim/shadow to 0
  canopy.sync({ time: 'day', weather: 'clear', hour: 12.0 });
  assert.equal(shader.uniforms.uCrownBlueRim.value, 0);
  assert.equal(shader.uniforms.uCrownShadowDeepen.value, 0);
  assert.equal(shader.uniforms.uCrownBreeze.value, 0.10);

  // reducedMotion locks breeze to 0 even at 19.05h rain
  canopy.sync({ time: 'sunset', weather: 'rain', hour: 19.05, reducedMotion: true });
  assert.equal(shader.uniforms.uCrownBreeze.value, 0);

  // 24-solar-term setSeason remains operational
  canopy.setSeason({ evergreen: [1.05, 1.0, 0.95], flush: 0.5 });
  assert.equal(shader.uniforms.uSeasonFlush.value, 0.5);
  assert.equal(material.customProgramCacheKey(), 'craft-base-city-crown-v3');

  canopy.dispose();
  material.dispose();
});

test('canopy-foliage.mjs contains zero PointLight and zero requestAnimationFrame', () => {
  const source = readFileSync(resolve(__dirname, '../src/canopy-foliage.mjs'), 'utf8');
  assert.equal(/\bPointLight\b/.test(source), false, 'PointLight is forbidden in canopy-foliage.mjs');
  assert.equal(/\brequestAnimationFrame\b/.test(source), false, 'requestAnimationFrame is forbidden in canopy-foliage.mjs');
});
