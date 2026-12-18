import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import {
  cityFogComponents,
  createHeightRiverFog,
  evaluateRiverFogBlueHourGrade,
} from '../src/height-river-fog.mjs';

const FOG_SOURCE = readFileSync(new URL('../src/height-river-fog.mjs', import.meta.url), 'utf8');

function compileLambert(material) {
  const shader = { ...THREE.ShaderLib.lambert, uniforms: {} };
  material.onBeforeCompile(shader);
  return shader;
}

function assertFiniteClampedGrade(grade, label) {
  for (const key of ['indigoTintWeight', 'horizonWarmMix', 'foregroundClarityBoost', 'riverMistDensityScale']) {
    assert.ok(Number.isFinite(grade[key]), `${label}: ${key} must be finite, got ${grade[key]}`);
  }
  assert.ok(grade.indigoTintWeight >= 0 && grade.indigoTintWeight <= 0.75, `${label}: indigoTintWeight out of range`);
  assert.ok(grade.horizonWarmMix >= 0 && grade.horizonWarmMix <= 0.35, `${label}: horizonWarmMix out of range`);
  assert.ok(
    grade.foregroundClarityBoost >= 0 && grade.foregroundClarityBoost <= 0.65,
    `${label}: foregroundClarityBoost out of range`,
  );
  assert.ok(
    grade.riverMistDensityScale >= 0.75 && grade.riverMistDensityScale <= 1.15,
    `${label}: riverMistDensityScale out of range`,
  );
}

test('noon 12.0h stays crisp and neutral across clear and inclement weather', () => {
  for (const weather of ['clear', 'mist', 'fog', 'rain', 'storm']) {
    const grade = evaluateRiverFogBlueHourGrade(12.0, weather);
    assertFiniteClampedGrade(grade, `noon-${weather}`);
    assert.equal(grade.indigoTintWeight, 0);
    assert.equal(grade.horizonWarmMix, 0);
    assert.equal(grade.foregroundClarityBoost, 0);
    assert.equal(grade.riverMistDensityScale, 1);
  }
});

test('19.05h blue hour keeps foreground crisp with deep indigo and subtle amber skyline transition', () => {
  const grade = evaluateRiverFogBlueHourGrade(19.05, 'clear');
  assertFiniteClampedGrade(grade, 'blue-hour-clear');
  assert.ok(grade.foregroundClarityBoost > 0.25, 'near Du Fu Pavilion & riverfront must stay crisp');
  assert.ok(grade.indigoTintWeight > 0.4, 'mid/far Xiangjiang & Yuelu skyline should carry soft deep indigo');
  assert.ok(grade.horizonWarmMix > 0.08 && grade.horizonWarmMix < grade.indigoTintWeight,
    'amber horizon rim should remain subtle and secondary to indigo');
  assert.ok(grade.riverMistDensityScale < 1 && grade.riverMistDensityScale >= 0.75,
    'clear blue hour river mist should ease slightly to avoid dead gray haze');

  // Modulo-24 hour wrapping consistency
  assert.deepEqual(evaluateRiverFogBlueHourGrade(-4.95, 'clear'), grade);
  assert.deepEqual(evaluateRiverFogBlueHourGrade(43.05, 'clear'), grade);
});

test('deep night retains gentle cool depth without warm horizon glow or density drift', () => {
  const blueHour = evaluateRiverFogBlueHourGrade(19.05, 'clear');
  for (const hour of [23.0, 2.0]) {
    const night = evaluateRiverFogBlueHourGrade(hour, 'clear');
    assertFiniteClampedGrade(night, `night-${hour}`);
    assert.equal(night.horizonWarmMix, 0);
    assert.ok(night.indigoTintWeight > 0 && night.indigoTintWeight < blueHour.indigoTintWeight);
    assert.ok(night.foregroundClarityBoost > 0 && night.foregroundClarityBoost < blueHour.foregroundClarityBoost);
    assert.equal(night.riverMistDensityScale, 1);
  }
});

test('rain, storm, fog and mist smoothly attenuate blue hour grade without gray-white washout', () => {
  const clear = evaluateRiverFogBlueHourGrade(19.05, 'clear');
  for (const weather of ['mist', 'fog', 'rain', 'storm']) {
    const grade = evaluateRiverFogBlueHourGrade(19.05, weather);
    assertFiniteClampedGrade(grade, `blue-hour-${weather}`);
    assert.ok(grade.indigoTintWeight > 0 && grade.indigoTintWeight < clear.indigoTintWeight);
    assert.ok(grade.horizonWarmMix > 0 && grade.horizonWarmMix < clear.horizonWarmMix);
    assert.ok(grade.foregroundClarityBoost > 0 && grade.foregroundClarityBoost < clear.foregroundClarityBoost);
    assert.ok(grade.riverMistDensityScale >= 0.75 && grade.riverMistDensityScale <= 1.0);
  }
  // Storm suppresses warm horizon glow more strongly than mist
  const mist = evaluateRiverFogBlueHourGrade(19.05, 'mist');
  const storm = evaluateRiverFogBlueHourGrade(19.05, 'storm');
  assert.ok(storm.horizonWarmMix < mist.horizonWarmMix);
  // Case/whitespace normalization
  assert.deepEqual(evaluateRiverFogBlueHourGrade(19.05, ' Rain '), evaluateRiverFogBlueHourGrade(19.05, 'rain'));
  assert.deepEqual(evaluateRiverFogBlueHourGrade(19.05, 'STORM'), storm);
});

test('invalid hour and weather inputs fall back safely to finite clamped values', () => {
  const neutral = {
    indigoTintWeight: 0,
    horizonWarmMix: 0,
    foregroundClarityBoost: 0,
    riverMistDensityScale: 1,
  };
  for (const badHour of [NaN, Infinity, -Infinity, null, undefined, '19.05', {}]) {
    const grade = evaluateRiverFogBlueHourGrade(badHour, 'clear');
    assertFiniteClampedGrade(grade, `bad-hour-${String(badHour)}`);
    assert.deepEqual(grade, neutral);
  }
  const clearBlueHour = evaluateRiverFogBlueHourGrade(19.05, 'clear');
  for (const badWeather of [null, undefined, 123, '', 'unknown-weather']) {
    const grade = evaluateRiverFogBlueHourGrade(19.05, badWeather);
    assertFiniteClampedGrade(grade, `bad-weather-${String(badWeather)}`);
    assert.deepEqual(grade, clearBlueHour);
  }
});

test('createHeightRiverFog wires blue hour grade into uniforms and resets cleanly for noon and interior', () => {
  const fog = createHeightRiverFog();
  const material = new THREE.MeshLambertMaterial();
  fog.attach(new THREE.Mesh(undefined, material));
  const shader = compileLambert(material);

  assert.ok(shader.uniforms.uCityFogIndigoTint);
  assert.ok(shader.uniforms.uCityFogHorizonWarm);
  assert.ok(shader.uniforms.uCityFogForegroundClarity);

  // 19.05h clear blue hour
  const expectedBlue = evaluateRiverFogBlueHourGrade(19.05, 'clear');
  const blueComponents = cityFogComponents({ time: 'sunset', weather: 'clear', hour: 19.05 });
  fog.sync({ x: 0, z: 0, time: 'sunset', weather: 'clear', hour: 19.05, interior: false });
  assert.equal(shader.uniforms.uCityFogIndigoTint.value, expectedBlue.indigoTintWeight);
  assert.equal(shader.uniforms.uCityFogHorizonWarm.value, expectedBlue.horizonWarmMix);
  assert.equal(shader.uniforms.uCityFogForegroundClarity.value, expectedBlue.foregroundClarityBoost);
  assert.ok(
    Math.abs(shader.uniforms.uCityFogStrength.value - blueComponents.baseDensity * expectedBlue.riverMistDensityScale) < 1e-12,
  );

  // 12.0h noon clear
  fog.sync({ x: 0, z: 0, time: 'day', weather: 'clear', hour: 12.0, interior: false });
  assert.equal(shader.uniforms.uCityFogIndigoTint.value, 0);
  assert.equal(shader.uniforms.uCityFogHorizonWarm.value, 0);
  assert.equal(shader.uniforms.uCityFogForegroundClarity.value, 0);

  // Interior disables blue hour uniforms completely
  fog.sync({ x: 0, z: 0, time: 'sunset', weather: 'clear', hour: 19.05, interior: true });
  assert.equal(shader.uniforms.uCityFogStrength.value, 0);
  assert.equal(shader.uniforms.uCityFogIndigoTint.value, 0);
  assert.equal(shader.uniforms.uCityFogHorizonWarm.value, 0);
  assert.equal(shader.uniforms.uCityFogForegroundClarity.value, 0);

  fog.dispose();
  material.dispose();
});

test('GLSL ES 1.00 compliance (no isnan/isinf) and zero PointLight / zero rAF constraints', () => {
  assert.doesNotMatch(FOG_SOURCE, /\b(?:isnan|isinf)\s*\(/);
  assert.doesNotMatch(FOG_SOURCE, /\bPointLight\b/);
  assert.doesNotMatch(FOG_SOURCE, /\brequestAnimationFrame\b/);

  const fog = createHeightRiverFog();
  const material = new THREE.MeshLambertMaterial();
  fog.attach(new THREE.Mesh(undefined, material));
  const shader = compileLambert(material);
  assert.doesNotMatch(shader.vertexShader, /\b(?:isnan|isinf)\s*\(/);
  assert.doesNotMatch(shader.fragmentShader, /\b(?:isnan|isinf)\s*\(/);
  assert.match(shader.fragmentShader, /\buCityFogIndigoTint\b/);
  assert.match(shader.fragmentShader, /\buCityFogHorizonWarm\b/);
  assert.match(shader.fragmentShader, /\buCityFogForegroundClarity\b/);
  fog.dispose();
  material.dispose();
});
