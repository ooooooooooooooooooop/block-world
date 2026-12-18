import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  evaluateBlueHourSkyAccent,
  createSkyDomeUniforms,
  updateSkyDomeUniforms,
  sampleCitySkyGLSL,
  ENV_SKY_FRAGMENT_SHADER,
  VISIBLE_SKY_FRAGMENT_SHADER,
} from '../src/sky-dome.mjs';

test('evaluateBlueHourSkyAccent highlights 19.05h blue hour and zeroes out at 12.0h noon', () => {
  const blueHour = evaluateBlueHourSkyAccent(19.05, 'clear');
  assert.ok(Number.isFinite(blueHour.horizonWarmth) && blueHour.horizonWarmth > 0.7, `expected horizonWarmth > 0.7, got ${blueHour.horizonWarmth}`);
  assert.ok(Number.isFinite(blueHour.indigoDepth) && blueHour.indigoDepth > 0.7, `expected indigoDepth > 0.7, got ${blueHour.indigoDepth}`);
  assert.ok(Number.isFinite(blueHour.starTwinkleGain) && blueHour.starTwinkleGain > 0.8, `expected starTwinkleGain > 0.8, got ${blueHour.starTwinkleGain}`);

  const noon = evaluateBlueHourSkyAccent(12.0, 'clear');
  assert.deepEqual(noon, { horizonWarmth: 0, indigoDepth: 0, starTwinkleGain: 0 });

  assert.deepEqual(evaluateBlueHourSkyAccent(Number.NaN, 'clear'), { horizonWarmth: 0, indigoDepth: 0, starTwinkleGain: 0 });
  assert.deepEqual(evaluateBlueHourSkyAccent(Number.POSITIVE_INFINITY, 'clear'), { horizonWarmth: 0, indigoDepth: 0, starTwinkleGain: 0 });
  assert.deepEqual(evaluateBlueHourSkyAccent(null, 'clear'), { horizonWarmth: 0, indigoDepth: 0, starTwinkleGain: 0 });
});

test('evaluateBlueHourSkyAccent attenuates star twinkle in rain, fog, and mist', () => {
  const clear = evaluateBlueHourSkyAccent(19.05, 'clear');
  const rain = evaluateBlueHourSkyAccent(19.05, 'rain');
  const mist = evaluateBlueHourSkyAccent(19.05, 'mist');
  const fog = evaluateBlueHourSkyAccent(19.05, 'fog');

  assert.equal(rain.starTwinkleGain, 0);
  assert.ok(rain.starTwinkleGain < clear.starTwinkleGain);
  assert.ok(mist.starTwinkleGain < clear.starTwinkleGain);
  assert.ok(fog.starTwinkleGain < clear.starTwinkleGain);
  assert.ok(rain.horizonWarmth < clear.horizonWarmth);
});

test('sky-dome fragment shader includes triangular dither, finite clamp, and zero isnan/isinf', () => {
  for (const glsl of [sampleCitySkyGLSL, ENV_SKY_FRAGMENT_SHADER, VISIBLE_SKY_FRAGMENT_SHADER]) {
    assert.equal(/\bisnan\b|\bisinf\b/.test(glsl), false, 'GLSL ES 1.00 forbids isnan/isinf');
  }
  assert.match(VISIBLE_SKY_FRAGMENT_SHADER, /0\.5\s*\/\s*255\.0/);
  assert.match(VISIBLE_SKY_FRAGMENT_SHADER, /citySkyDither\s*\(/);
  assert.match(VISIBLE_SKY_FRAGMENT_SHADER, /clamp\s*\(\s*c\s*\+\s*vec3\s*\(\s*triDither\s*\)/);
  assert.match(VISIBLE_SKY_FRAGMENT_SHADER, /uniform\s+float\s+uSkyTime\s*;/);
  assert.match(VISIBLE_SKY_FRAGMENT_SHADER, /uniform\s+float\s+uBlueHourHorizonWarmth\s*;/);
  assert.match(VISIBLE_SKY_FRAGMENT_SHADER, /uniform\s+float\s+uBlueHourIndigoDepth\s*;/);
  assert.match(VISIBLE_SKY_FRAGMENT_SHADER, /uniform\s+float\s+uBlueHourStarTwinkle\s*;/);
  assert.match(
    VISIBLE_SKY_FRAGMENT_SHADER,
    /float\s+twinkle\s*=[^;]*uBlueHourStarTwinkle[^;]*uSkyTime/,
  );
});

test('createSkyDomeUniforms & updateSkyDomeUniforms drive uSkyTime and uBlueHour* across time, 19.05h blue hour, and 12.0h noon', () => {
  const defaults = createSkyDomeUniforms();
  assert.equal(defaults.uSkyTime.value, 0.0);
  assert.equal(defaults.uBlueHourHorizonWarmth.value, 0.0);
  assert.equal(defaults.uBlueHourIndigoDepth.value, 0.0);
  assert.equal(defaults.uBlueHourStarTwinkle.value, 1.0);

  updateSkyDomeUniforms(defaults, { time: 1.25 });
  assert.equal(defaults.uSkyTime.value, 1.25);
  updateSkyDomeUniforms(defaults, { time: 4.5 });
  assert.equal(defaults.uSkyTime.value, 4.5);

  const blueUniforms = createSkyDomeUniforms();
  updateSkyDomeUniforms(blueUniforms, { hour: 19.05, weather: 'clear', time: 2.0 });
  const expectedBlue = evaluateBlueHourSkyAccent(19.05, 'clear');
  assert.equal(blueUniforms.uSkyTime.value, 2.0);
  assert.equal(blueUniforms.uBlueHourHorizonWarmth.value, expectedBlue.horizonWarmth);
  assert.equal(blueUniforms.uBlueHourIndigoDepth.value, expectedBlue.indigoDepth);
  assert.equal(blueUniforms.uBlueHourStarTwinkle.value, expectedBlue.starTwinkleGain);

  const noonUniforms = createSkyDomeUniforms();
  updateSkyDomeUniforms(noonUniforms, { hour: 12.0, weather: 'clear', time: 2.0 });
  assert.equal(noonUniforms.uBlueHourHorizonWarmth.value, 0);
  assert.equal(noonUniforms.uBlueHourIndigoDepth.value, 0);
  assert.equal(noonUniforms.uBlueHourStarTwinkle.value, 0);

  assert.notEqual(blueUniforms.uBlueHourHorizonWarmth.value, noonUniforms.uBlueHourHorizonWarmth.value);
  assert.notEqual(blueUniforms.uBlueHourIndigoDepth.value, noonUniforms.uBlueHourIndigoDepth.value);
  assert.notEqual(blueUniforms.uBlueHourStarTwinkle.value, noonUniforms.uBlueHourStarTwinkle.value);
});

test('sky-dome.mjs introduces 0 PointLight, 0 requestAnimationFrame, and 0 RenderTarget', async () => {
  const source = await readFile(new URL('../src/sky-dome.mjs', import.meta.url), 'utf8');
  assert.equal(/\bPointLight\b/.test(source), false);
  assert.equal(/\brequestAnimationFrame\b/.test(source), false);
  assert.equal(/\bRenderTarget\b|\bWebGLRenderTarget\b/.test(source), false);
});
