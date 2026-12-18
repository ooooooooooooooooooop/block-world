import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import {
  createCityClouds,
  evaluateBlueHourCloudGrade,
} from '../src/city-clouds.mjs';
import { resolveCityLighting } from '../src/city-lighting.mjs';
import { sampleTimeOfDay } from '../src/time-of-day.mjs';

function assertFiniteAndClamped(grade, label = '') {
  assert.equal(typeof grade, 'object', `${label}: must return object`);
  for (const key of ['undersideWarmMix', 'zenithIndigoMix', 'opacityScale', 'silverRimGain']) {
    assert.equal(typeof grade[key], 'number', `${label}.${key}: must be number`);
    assert.ok(Number.isFinite(grade[key]), `${label}.${key}: must be finite`);
  }
  assert.ok(grade.undersideWarmMix >= 0 && grade.undersideWarmMix <= 1, `${label}.undersideWarmMix out of [0,1]`);
  assert.ok(grade.zenithIndigoMix >= 0 && grade.zenithIndigoMix <= 1, `${label}.zenithIndigoMix out of [0,1]`);
  assert.ok(grade.opacityScale >= 0.35 && grade.opacityScale <= 1, `${label}.opacityScale out of [0.35,1]`);
  assert.ok(grade.silverRimGain >= 0.2 && grade.silverRimGain <= 1.5, `${label}.silverRimGain out of [0.2,1.5]`);
}

test('evaluateBlueHourCloudGrade produces warm amber underside and deep indigo zenith during blue hour (18.4h-19.6h incl. 19.05h)', () => {
  for (const hour of [18.4, 18.8, 19.05, 19.3, 19.6]) {
    const grade = evaluateBlueHourCloudGrade(hour, 'clear');
    assertFiniteAndClamped(grade, `blueHour(${hour})`);
    assert.ok(grade.undersideWarmMix >= 0.55, `expected rich warm underside at ${hour}h, got ${grade.undersideWarmMix}`);
    assert.ok(grade.zenithIndigoMix >= 0.55, `expected deep indigo zenith at ${hour}h, got ${grade.zenithIndigoMix}`);
    assert.ok(grade.silverRimGain > 1.05, `expected heightened grazing rim at ${hour}h, got ${grade.silverRimGain}`);
    assert.ok(grade.opacityScale >= 0.88 && grade.opacityScale <= 1.0, `expected solid atmospheric opacity at ${hour}h`);
  }

  const peak = evaluateBlueHourCloudGrade(19.05, 'clear');
  const wrappedPlus = evaluateBlueHourCloudGrade(19.05 + 24, 'clear');
  const wrappedMinus = evaluateBlueHourCloudGrade(19.05 - 24, 'clear');
  assert.ok(Math.abs(peak.undersideWarmMix - wrappedPlus.undersideWarmMix) < 1e-9);
  assert.ok(Math.abs(peak.zenithIndigoMix - wrappedMinus.zenithIndigoMix) < 1e-9);
});

test('evaluateBlueHourCloudGrade keeps midday (10.0h-16.0h incl. 12.0h) clean silver-white', () => {
  for (const hour of [10.0, 11.25, 12.0, 14.5, 16.0]) {
    const grade = evaluateBlueHourCloudGrade(hour, 'clear');
    assertFiniteAndClamped(grade, `midday(${hour})`);
    assert.equal(grade.undersideWarmMix, 0, `midday ${hour}h must have zero warm tint`);
    assert.equal(grade.zenithIndigoMix, 0, `midday ${hour}h must have zero indigo tint`);
    assert.equal(grade.opacityScale, 1, `midday ${hour}h must keep full opacityScale`);
    assert.equal(grade.silverRimGain, 1, `midday ${hour}h clear must keep neutral silverRimGain`);
  }
});

test('evaluateBlueHourCloudGrade softly dims deep night (21.5h+) to blend into night sky without glowing white', () => {
  for (const hour of [21.5, 22.5, 23.8, 1.5, 3.5]) {
    const grade = evaluateBlueHourCloudGrade(hour, 'clear');
    assertFiniteAndClamped(grade, `night(${hour})`);
    assert.equal(grade.undersideWarmMix, 0, `deep night ${hour}h must not carry sunset warm glow`);
    assert.ok(grade.opacityScale <= 0.65, `deep night ${hour}h must dim opacityScale, got ${grade.opacityScale}`);
    assert.ok(grade.silverRimGain <= 0.4, `deep night ${hour}h must suppress bright silver rim, got ${grade.silverRimGain}`);
    assert.ok(grade.zenithIndigoMix > 0.3, `deep night ${hour}h should blend into night indigo`);
  }
});

test('evaluateBlueHourCloudGrade dampens warm tint in rain, storm, and overcast weather', () => {
  const clear = evaluateBlueHourCloudGrade(19.05, 'clear');
  const overcast = evaluateBlueHourCloudGrade(19.05, 'overcast');
  const rain = evaluateBlueHourCloudGrade(19.05, 'rain');
  const storm = evaluateBlueHourCloudGrade(19.05, 'storm');
  const upperRain = evaluateBlueHourCloudGrade(19.05, '  RAIN  ');

  for (const [name, grade] of [['overcast', overcast], ['rain', rain], ['storm', storm], ['upperRain', upperRain]]) {
    assertFiniteAndClamped(grade, name);
    assert.ok(
      grade.undersideWarmMix < clear.undersideWarmMix * 0.35,
      `${name} must strongly converge warm tint vs clear (${grade.undersideWarmMix} vs ${clear.undersideWarmMix})`
    );
    assert.ok(
      grade.silverRimGain < clear.silverRimGain,
      `${name} must soften silver rim vs clear`
    );
  }
  assert.ok(storm.undersideWarmMix <= rain.undersideWarmMix);
  assert.ok(rain.undersideWarmMix <= overcast.undersideWarmMix);
  assert.deepEqual(upperRain, rain);
});

test('evaluateBlueHourCloudGrade safely falls back on invalid inputs (NaN/Infinity/null/non-number)', () => {
  const expectedFallback = {
    undersideWarmMix: 0,
    zenithIndigoMix: 0,
    opacityScale: 1,
    silverRimGain: 1,
  };
  for (const invalidHour of [NaN, Infinity, -Infinity, null, undefined, '19.05', {}, []]) {
    const grade = evaluateBlueHourCloudGrade(invalidHour, 'clear');
    assertFiniteAndClamped(grade, `invalid(${String(invalidHour)})`);
    assert.deepEqual(grade, expectedFallback);
  }
  // Invalid weather argument should gracefully default to clear
  const clearRef = evaluateBlueHourCloudGrade(19.05, 'clear');
  assert.deepEqual(evaluateBlueHourCloudGrade(19.05, null), clearRef);
  assert.deepEqual(evaluateBlueHourCloudGrade(19.05, 123), clearRef);
});

test('createCityClouds integrates blue-hour grading with zero extra DrawCalls, zero PointLights, and GLSL ES 1.00 safety', () => {
  const source = fs.readFileSync(new URL('../src/city-clouds.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\bPointLight\b/, 'city-clouds must keep zero PointLight');
  assert.doesNotMatch(source, /\brequestAnimationFrame\b/, 'city-clouds must keep zero requestAnimationFrame');

  const scene = new THREE.Scene();
  const clouds = createCityClouds(scene, { cloudCount: 6, cloudShadeContrast: 0.8 });

  // Exactly 1 InstancedMesh child, 0 PointLights
  assert.equal(scene.children.length, 1);
  assert.equal(scene.children[0], clouds.mesh);
  let pointLights = 0;
  scene.traverse(obj => {
    if (obj.isPointLight) pointLights += 1;
  });
  assert.equal(pointLights, 0);

  // Verify shader compilation hook stays GLSL ES 1.00 compliant and exposes blue-hour uniforms
  const mockShader = {
    uniforms: {},
    vertexShader: 'void main() {\n#include <project_vertex>\n}',
    fragmentShader: 'void main() {\n  vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;\n}',
  };
  clouds.mesh.material.onBeforeCompile(mockShader);
  assert.ok('uCloudBlueHourWarm' in mockShader.uniforms);
  assert.ok('uCloudBlueHourIndigo' in mockShader.uniforms);
  assert.ok('uCloudBlueHourOpacity' in mockShader.uniforms);
  assert.ok('uCloudSilverRimGain' in mockShader.uniforms);
  assert.match(mockShader.fragmentShader, /uniform float uCloudBlueHourWarm;/);
  assert.match(mockShader.fragmentShader, /uniform float uCloudBlueHourIndigo;/);
  assert.match(mockShader.fragmentShader, /uniform float uCloudBlueHourOpacity;/);
  assert.match(mockShader.fragmentShader, /uniform float uCloudSilverRimGain;/);
  assert.doesNotMatch(mockShader.fragmentShader, /\btexelFetch\b|\btexture\(/);

  // Midday sample (12.0h clear)
  const middaySample = sampleTimeOfDay(12.0, 'clear', resolveCityLighting);
  clouds.setLightingSample(middaySample);
  const middayUniforms = clouds.mesh.material.userData.cloudUniforms;
  assert.equal(middayUniforms.uCloudBlueHourWarm.value, 0);
  assert.equal(middayUniforms.uCloudBlueHourIndigo.value, 0);
  assert.equal(middayUniforms.uCloudBlueHourOpacity.value, 1);
  assert.equal(middayUniforms.uCloudSilverRimGain.value, 1);
  const middayOpacity = clouds.mesh.material.opacity;

  // Blue hour sample (19.05h clear)
  const blueHourSample = sampleTimeOfDay(19.05, 'clear', resolveCityLighting);
  clouds.setLightingSample(blueHourSample);
  assert.ok(middayUniforms.uCloudBlueHourWarm.value >= 0.55);
  assert.ok(middayUniforms.uCloudBlueHourIndigo.value >= 0.55);
  assert.ok(middayUniforms.uCloudSilverRimGain.value > 1.05);
  assert.ok(clouds.evidence().dayFactor > 0.3, '19.05h blue hour must keep directional cloud shading active');
  assert.equal(clouds.evidence().blueHourGrade.undersideWarmMix, middayUniforms.uCloudBlueHourWarm.value);

  // Blue hour in rain converges warm tint and turns off dayFactor
  const blueHourRainSample = sampleTimeOfDay(19.05, 'rain', resolveCityLighting);
  clouds.setLightingSample(blueHourRainSample);
  assert.ok(middayUniforms.uCloudBlueHourWarm.value < 0.2);
  assert.equal(clouds.evidence().dayFactor, 0);

  // Deep night sample (22.5h clear) dims opacity and suppresses warm glow
  const nightSample = sampleTimeOfDay(22.5, 'clear', resolveCityLighting);
  clouds.setLightingSample(nightSample);
  assert.equal(middayUniforms.uCloudBlueHourWarm.value, 0);
  assert.ok(middayUniforms.uCloudBlueHourOpacity.value <= 0.65);
  assert.ok(clouds.mesh.material.opacity < middayOpacity, 'deep night clouds must dim relative to midday');
  assert.equal(clouds.evidence().dayFactor, 0);

  clouds.dispose();
});
