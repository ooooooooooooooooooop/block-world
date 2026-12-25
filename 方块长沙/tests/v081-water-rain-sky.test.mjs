import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { createCityWater } from '../src/city-water.mjs';
import { resolveCityLighting } from '../src/city-lighting.mjs';
import { sampleTimeOfDay } from '../src/time-of-day.mjs';

function compileLambert(material, sharedUniforms = {}) {
  const shader = {
    uniforms: sharedUniforms,
    vertexShader: THREE.ShaderLib.lambert.vertexShader,
    fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
  };
  material.onBeforeCompile(shader);
  return shader;
}

function splitTopLevelArgs(argText) {
  const args = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < argText.length; i += 1) {
    const ch = argText[i];
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if (ch === ')' || ch === ']' || ch === '}') depth -= 1;
    else if (ch === ',' && depth === 0) {
      args.push(argText.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = argText.slice(start).trim();
  if (tail) args.push(tail);
  return args;
}

test('WP-V081-04 static contract: fragment uniform uCityRainNight, 9-arg sampleCitySky, zero PointLight/RenderTarget', () => {
  const source = readFileSync(new URL('../src/city-water.mjs', import.meta.url), 'utf8');

  assert.match(source, /uniform\s+float\s+uCityRainNight\s*;/);

  const callMatch = source.match(/vec3\s+wSkyRefl\s*=\s*sampleCitySky\(([^;]+)\)\s*;/);
  assert.ok(callMatch, 'city-water.mjs must assign wSkyRefl from sampleCitySky(...)');
  const args = splitTopLevelArgs(callMatch[1]);
  assert.equal(args.length, 9, `expected 9 sampleCitySky args, got ${args.length}: ${args.join(', ')}`);
  assert.equal(args[8], 'uCityRainNight');

  assert.equal(/\bPointLight\b/.test(source), false, 'city-water.mjs must not add PointLight');
  assert.equal(/\bWebGLRenderTarget\b/.test(source), false, 'city-water.mjs must not add RenderTarget');

  for (const quality of ['low', 'medium', 'high', 'ultra']) {
    const water = createCityWater({ material: new THREE.MeshLambertMaterial(), quality });
    const shader = compileLambert(water.material);
    assert.match(shader.fragmentShader, /uniform\s+float\s+uCityRainNight\s*;/);
    assert.match(
      shader.fragmentShader,
      /sampleCitySky\(wReflDir,\s*uSunDir,\s*uSkyTop,\s*uHorizon,\s*uSkyBottom,\s*uHaloColor,\s*uHaloStrength \* 0\.42,\s*uSunsetBand,\s*uCityRainNight\)/,
    );
    assert.equal(shader.uniforms.uCityRainNight, water.uniforms.uCityRainNight);
    water.dispose();
  }
});

test('WP-V081-04 runtime sync: rainNight updates uCityRainNight without staying 0, clears on sunny sky, and guards NaN/out-of-range', (t) => {
  const water = createCityWater({ material: new THREE.MeshLambertMaterial(), quality: 'high' });
  t.after(() => water.dispose());

  // Default daytime clear starts at 0.
  assert.equal(water.uniforms.uCityRainNight.value, 0);

  // Discrete setTime: rain + night drives uCityRainNight > 0; clear resets to 0.
  water.setTime('night', 'rain');
  const expectedNightWeight = resolveCityLighting('night', 'rain').nightWeight;
  assert.ok(water.uniforms.uCityRainNight.value > 0, 'rain night must raise uCityRainNight above 0');
  assert.equal(water.uniforms.uCityRainNight.value, expectedNightWeight);

  water.setTime('night', 'rain', 0.64);
  assert.equal(water.uniforms.uCityRainNight.value, 0.64);

  water.setTime('day', 'clear');
  assert.equal(water.uniforms.uCityRainNight.value, 0);

  // Continuous setLightingSample: real rain-night sample updates uCityRainNight > 0.
  const rainNightSample = sampleTimeOfDay(21.5, 'rain', resolveCityLighting);
  water.setLightingSample(rainNightSample);
  assert.ok(water.uniforms.uCityRainNight.value > 0);
  assert.equal(water.uniforms.uCityRainNight.value, rainNightSample.palette.nightWeight);

  // Explicit rainNight weight on sample or 2nd arg strictly equals passed weight.
  water.setLightingSample({ ...rainNightSample, rainNight: 0.73 });
  assert.equal(water.uniforms.uCityRainNight.value, 0.73);
  water.setLightingSample(rainNightSample, 0.42);
  assert.equal(water.uniforms.uCityRainNight.value, 0.42);

  // Clear daytime sample resets uCityRainNight to 0.
  const clearNoonSample = sampleTimeOfDay(12.0, 'clear', resolveCityLighting);
  water.setLightingSample(clearNoonSample);
  assert.equal(water.uniforms.uCityRainNight.value, 0);

  // Boundary & fault inputs: NaN, Infinity, negative, >1.
  water.setTime('night', 'rain', Number.NaN);
  assert.equal(water.uniforms.uCityRainNight.value, 0);
  water.setTime('night', 'rain', Number.POSITIVE_INFINITY);
  assert.equal(water.uniforms.uCityRainNight.value, 0);
  water.setTime('night', 'rain', 1.75);
  assert.equal(water.uniforms.uCityRainNight.value, 1);
  water.setTime('night', 'rain', -0.35);
  assert.equal(water.uniforms.uCityRainNight.value, 0);

  water.setLightingSample({ ...rainNightSample, rainNight: Number.NaN });
  assert.equal(water.uniforms.uCityRainNight.value, 0);
  water.setLightingSample({ ...rainNightSample, rainNight: 2.5 });
  assert.equal(water.uniforms.uCityRainNight.value, 1);
  water.setLightingSample({ ...rainNightSample, rainNight: -0.5 });
  assert.equal(water.uniforms.uCityRainNight.value, 0);
});

test('WP-V081-04 shared atmosphereUniforms.uCityRainNight reuse and non-destructive default sync', (t) => {
  const sharedRainNight = { value: 0.58 };
  const water = createCityWater({
    material: new THREE.MeshLambertMaterial(),
    quality: 'medium',
    atmosphereUniforms: { uCityRainNight: sharedRainNight },
  });
  t.after(() => water.dispose());

  // Reuses the exact shared uniform object and initial setTime('day') does not clobber it.
  assert.equal(water.uniforms.uCityRainNight, sharedRainNight);
  assert.equal(water.uniforms.uCityRainNight.value, 0.58);

  // External updates propagate immediately through shared reference.
  sharedRainNight.value = 0.87;
  assert.equal(water.uniforms.uCityRainNight.value, 0.87);

  // Calling setTime / setLightingSample without explicit rainNight preserves shared uniform.
  water.setTime('night', 'rain');
  assert.equal(water.uniforms.uCityRainNight.value, 0.87);
  const rainNightSample = sampleTimeOfDay(21.5, 'rain', resolveCityLighting);
  water.setLightingSample(rainNightSample);
  assert.equal(water.uniforms.uCityRainNight.value, 0.87);

  // Explicit weight still writes through to shared uniform with [0, 1] clamp.
  water.setLightingSample(rainNightSample, 0.36);
  assert.equal(sharedRainNight.value, 0.36);
  water.setTime('day', 'clear', 0);
  assert.equal(sharedRainNight.value, 0);

  // Missing / malformed atmosphereUniforms safely falls back to local { value: 0 }.
  const fallbackWater = createCityWater({
    material: new THREE.MeshLambertMaterial(),
    atmosphereUniforms: { uCityRainNight: null },
  });
  t.after(() => fallbackWater.dispose());
  assert.equal(fallbackWater.uniforms.uCityRainNight.value, 0);
  fallbackWater.setTime('night', 'rain');
  assert.ok(fallbackWater.uniforms.uCityRainNight.value > 0);
});
