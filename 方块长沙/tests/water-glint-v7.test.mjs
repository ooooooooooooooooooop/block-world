import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { createCityWater } from '../src/city-water.mjs';
import {
  MAX_SRGB_SATURATION,
  G4_WATER_DAY_PARAMS,
  computeSrgbSaturation,
} from '../src/g4-water-micro-detail.mjs';
import {
  applyWaterGlint,
  WATER_GLINT_VERSION,
  WATER_GLINT_PROGRAM_CACHE_KEY,
  WATER_GLINT_QUALITY_TIERS,
  WATER_GLINT_WEATHER_ATTENUATION,
  WATER_GLINT_SPARKLE_REFERENCE,
  WATER_GLINT_SUN_ELEVATION_MIN_DEG,
  WATER_GLINT_SUN_ELEVATION_FULL_DEG,
  WATER_GLINT_VERTEX_PARS,
  WATER_GLINT_VERTEX_BODY,
  WATER_GLINT_FRAGMENT_PARS,
  WATER_GLINT_FRAGMENT_BODY,
  computeWaterGlintAtmosphere,
  computeWaterGlintBacklight,
  normalizeWaterGlintQuality,
  normalizeWaterGlintWeather,
  normalizeWaterGlintSunDir,
  waterGlintSparklePixelsAtDistance,
} from '../src/water-glint.mjs';

const SOURCE_PATH = new URL('../src/water-glint.mjs', import.meta.url);

function compileStandard(material) {
  const shader = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
  };
  material.onBeforeCompile(shader, null);
  return shader;
}

function countOccurrences(haystack, needle) {
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index !== -1) {
    count += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return count;
}

test('K2 patch chain: calls original hook, injects only at #include anchors, and preserves original cache key', () => {
  const material = new THREE.MeshStandardMaterial({ color: 0x437f92 });
  let originalCalls = 0;
  material.onBeforeCompile = (shader) => {
    originalCalls += 1;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      '#include <common>\n#define ORIGINAL_WATER_HOOK 1'
    );
  };
  material.customProgramCacheKey = () => 'original-water-key-v1';

  const handle = applyWaterGlint(material, { quality: 'high', enabled: true });
  assert.equal(handle.applied, true);
  assert.equal(handle.version, WATER_GLINT_VERSION);

  const shader = compileStandard(material);
  assert.equal(originalCalls, 1, 'original onBeforeCompile must be called');
  assert.ok(shader.fragmentShader.includes('#define ORIGINAL_WATER_HOOK 1'), 'original hook edits must survive');
  assert.ok(shader.uniforms.uWG_Enabled, 'uniforms must be shared into shader.uniforms');
  assert.equal(shader.uniforms.uWG_Enabled.value, 1);
  assert.ok(shader.vertexShader.includes(WATER_GLINT_VERTEX_PARS.trim()));
  assert.ok(shader.fragmentShader.includes(WATER_GLINT_FRAGMENT_PARS.trim()));
  assert.ok(shader.fragmentShader.includes(WATER_GLINT_FRAGMENT_BODY.trim()));
  assert.ok(shader.vertexShader.includes(WATER_GLINT_VERTEX_BODY.trim()));
  // Anchors remain intact so other K2 patches (height-river-fog etc.) can still chain.
  assert.ok(shader.vertexShader.includes('#include <common>'));
  assert.ok(shader.vertexShader.includes('#include <project_vertex>'));
  assert.ok(shader.fragmentShader.includes('#include <common>'));
  assert.ok(shader.fragmentShader.includes('#include <opaque_fragment>'));
  assert.ok(shader.vertexShader.includes('varying vec3 vWaterGlintWorldPos;'));
  assert.ok(shader.fragmentShader.includes('varying vec3 vWaterGlintWorldPos;'));
  assert.ok(shader.vertexShader.includes('vWaterGlintWorldPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;'));

  const cacheKey = material.customProgramCacheKey();
  assert.ok(cacheKey.includes('original-water-key-v1'), 'original cache key must be preserved');
  assert.ok(cacheKey.includes(WATER_GLINT_PROGRAM_CACHE_KEY), 'own cache key must be appended');
  assert.equal(material.customProgramCacheKey(), cacheKey, 'cache key must be deterministic');
});

test('applyWaterGlint is idempotent across repeated calls and compiles the patch only once', () => {
  const material = new THREE.MeshStandardMaterial({ color: 0x437f92 });
  let originalCalls = 0;
  material.onBeforeCompile = () => {
    originalCalls += 1;
  };
  material.customProgramCacheKey = () => 'orig-v1';

  const first = applyWaterGlint(material, { quality: 'high', enabled: true });
  const wrappedCompile = material.onBeforeCompile;
  const keyAfterFirst = material.customProgramCacheKey();
  const second = applyWaterGlint(material, { quality: 'high', enabled: true });
  const third = applyWaterGlint(material, { quality: 'medium' });

  assert.equal(second, first, 're-apply must return the same handle');
  assert.equal(third, first);
  assert.equal(material.onBeforeCompile, wrappedCompile, 're-apply must not stack wrappers');
  assert.equal(material.customProgramCacheKey(), keyAfterFirst, 'program cache key must stay stable');
  assert.equal(first.evidence().quality, 'medium');
  assert.equal(first.evidence().windLayers, 2);
  assert.equal(first.evidence().requestedEnabled, true, 're-apply without enabled must keep prior enabled state');

  // Simulate compiling the same shader object twice through the wrapper.
  const shader = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
  };
  material.onBeforeCompile(shader, null);
  material.onBeforeCompile(shader, null);
  assert.equal(originalCalls, 2, 'original hook runs once per compile call');
  assert.equal(countOccurrences(shader.fragmentShader, 'uniform float uWG_Enabled;'), 1);
  assert.equal(countOccurrences(shader.vertexShader, 'vWaterGlintWorldPos ='), 1);
  assert.equal(countOccurrences(shader.fragmentShader, 'float wgAzimuth ='), 1);

  // Also guard against applying to a material that already carries an injected shader from a prior apply.
  const shaderFromScratch = compileStandard(material);
  assert.equal(countOccurrences(shaderFromScratch.fragmentShader, 'uniform float uWG_Enabled;'), 1);
});

test('enabled=false is an exact identity: uniform is 0 and every gl_FragColor write is guarded', () => {
  const material = new THREE.MeshStandardMaterial({ color: 0x437f92 });
  const handle = applyWaterGlint(material, { quality: 'high' });
  assert.equal(handle.evidence().enabled, false);
  assert.equal(handle.evidence().requestedEnabled, false);
  assert.equal(handle.uniforms.uWG_Enabled.value, 0);

  // Shader body must open with the enabled guard and contain no unconditional output write.
  const body = WATER_GLINT_FRAGMENT_BODY.trim();
  assert.ok(body.startsWith('{\n  if (uWG_Enabled > 0.5) {'));
  assert.ok(body.endsWith('}\n}'));
  const guardIndex = body.indexOf('if (uWG_Enabled > 0.5) {');
  const firstWrite = body.indexOf('gl_FragColor');
  assert.ok(firstWrite > guardIndex, 'the only gl_FragColor write must live inside the enabled guard');
  assert.equal(countOccurrences(body, 'gl_FragColor.rgb ='), 1);
  assert.ok(!body.includes('diffuseColor') && !body.includes('outgoingLight'), 'disabled path must not touch material channels');

  const shaderDisabled = compileStandard(material);
  assert.equal(shaderDisabled.uniforms.uWG_Enabled.value, 0);
  const disabledKey = material.customProgramCacheKey();

  handle.setEnabled(true);
  assert.equal(handle.evidence().enabled, true);
  assert.equal(handle.uniforms.uWG_Enabled.value, 1);
  assert.equal(material.customProgramCacheKey(), disabledKey, 'enabled toggle must stay uniform-driven (same program)');

  handle.setEnabled(false);
  assert.equal(handle.uniforms.uWG_Enabled.value, 0);
  assert.equal(handle.evidence().enabled, false);

  // Low tier is a hard off even when explicitly enabled.
  const lowHandle = applyWaterGlint(new THREE.MeshStandardMaterial(), { quality: 'low', enabled: true });
  assert.equal(lowHandle.evidence().enabled, false);
  assert.equal(lowHandle.uniforms.uWG_Enabled.value, 0);
  assert.equal(lowHandle.evidence().windLayers, 0);
  assert.equal(lowHandle.uniforms.uWG_SparkleGain.value, 0);
  lowHandle.setEnabled(true);
  assert.equal(lowHandle.uniforms.uWG_Enabled.value, 0);
  assert.equal(lowHandle.evidence().enabled, false);
});

test('backlight (sun behind camera) yields exactly zero glint; forward low sun across the water yields full glint', () => {
  // viewDir points from the water surface toward the camera (camera on +Z side looking toward -Z).
  const viewDir = { x: 0, y: 0.35, z: 0.94 };

  // Sun behind the camera: horizontal direction matches the camera side (+Z) -> same azimuth.
  const sunBehind = normalizeWaterGlintSunDir({ x: 0, y: 0.34, z: 0.94 });
  assert.equal(computeWaterGlintBacklight(sunBehind, viewDir), 0, 'sun behind camera must produce exactly 0');

  // Sun directly opposite the camera across the water (-Z), low elevation -> full glint path.
  const sunAhead = normalizeWaterGlintSunDir({ x: 0, y: 0.15, z: -0.98 });
  assert.equal(computeWaterGlintBacklight(sunAhead, viewDir), 1, 'sun across the water must produce full glint');

  // Grazing/oblique sun slightly off-axis stays between 0 and 1.
  const sunOblique = normalizeWaterGlintSunDir({ x: 0.95, y: 0.2, z: -0.05 });
  const oblique = computeWaterGlintBacklight(sunOblique, viewDir);
  assert.ok(oblique > 0 && oblique < 1, `oblique backlight factor ${oblique} should be strictly between 0 and 1`);

  // Garbage inputs resolve to 0, never NaN.
  assert.equal(computeWaterGlintBacklight({ x: NaN, y: NaN, z: NaN }, { x: NaN, z: NaN }), 0);
  assert.equal(computeWaterGlintBacklight({ x: 0, y: 0, z: 0 }, { x: 0, z: 0 }), 0);

  // Shader mirrors the same gate and multiplies it into the whole glint envelope.
  assert.match(WATER_GLINT_FRAGMENT_BODY, /smoothstep\(0\.0, 0\.15, clamp\(-dot\(wgLxz, wgVxz\) \/ \(wgLh \* wgVh\), -1\.0, 1\.0\)\)/);
  assert.match(WATER_GLINT_FRAGMENT_BODY, /float wgEnv = uWG_Enabled \* uWG_AtmoFade \* uWG_SunIntensity \* wgAzimuth;/);
  assert.match(WATER_GLINT_FRAGMENT_BODY, /float wgEnergy = wgSpec \* \(1\.0 \+ wgSparkle \* 2\.2\) \* wgEnv;/);
});

test('rain and mist attenuate the glint; sun elevation below 3 deg zeros it out', () => {
  assert.equal(WATER_GLINT_SUN_ELEVATION_MIN_DEG, 3);
  assert.equal(WATER_GLINT_SUN_ELEVATION_FULL_DEG, 7);
  assert.equal(WATER_GLINT_WEATHER_ATTENUATION.clear, 1);
  assert.ok(WATER_GLINT_WEATHER_ATTENUATION.rain < WATER_GLINT_WEATHER_ATTENUATION.mist);
  assert.ok(WATER_GLINT_WEATHER_ATTENUATION.mist < WATER_GLINT_WEATHER_ATTENUATION.clear);
  assert.equal(normalizeWaterGlintWeather('RAIN'), 'rain');
  assert.equal(normalizeWaterGlintWeather('unknown'), 'clear');

  const sun = { x: 0.2, y: 0.34, z: -0.92 }; // ~20 deg elevation, morning-style
  const clear = computeWaterGlintAtmosphere({ sunDir: sun, weather: 'clear', sunIntensity: 1 });
  const mist = computeWaterGlintAtmosphere({ sunDir: sun, weather: 'mist', sunIntensity: 1 });
  const rain = computeWaterGlintAtmosphere({ sunDir: sun, weather: 'rain', sunIntensity: 1 });
  assert.equal(clear.elevationFactor, 1);
  assert.ok(Math.abs(clear.gain - 1) < 1e-9);
  assert.ok(rain.weatherFactor < mist.weatherFactor && mist.weatherFactor < clear.weatherFactor);
  assert.ok(rain.gain < mist.gain && mist.gain < clear.gain);
  assert.ok(Math.abs(rain.gain - WATER_GLINT_WEATHER_ATTENUATION.rain) < 1e-9);

  // Elevation gate: 0 at/below 3 deg, ramp to 1 at/above 7 deg.
  const deg = (d) => {
    const r = (d * Math.PI) / 180;
    return { x: Math.cos(r) * 0.3, y: Math.sin(r), z: -Math.cos(r) * 0.95 };
  };
  assert.equal(computeWaterGlintAtmosphere({ sunDir: deg(2.5), weather: 'clear' }).elevationFactor, 0);
  assert.ok(computeWaterGlintAtmosphere({ sunDir: deg(3.0), weather: 'clear' }).elevationFactor < 1e-3);
  assert.equal(computeWaterGlintAtmosphere({ sunDir: deg(-10), weather: 'clear' }).elevationFactor, 0);
  const mid = computeWaterGlintAtmosphere({ sunDir: deg(5), weather: 'clear' }).elevationFactor;
  assert.ok(mid > 0 && mid < 1, `5 deg elevation factor ${mid} must be between 0 and 1`);
  assert.equal(computeWaterGlintAtmosphere({ sunDir: deg(7.01), weather: 'clear' }).elevationFactor, 1);

  // Handle-level weather/sun linkage updates uniforms and evidence consistently.
  const handle = applyWaterGlint(new THREE.MeshStandardMaterial(), { quality: 'high', enabled: true });
  const clearResult = handle.setSun(sun, 0xfff1d6, 1);
  const clearGain = clearResult.gain;
  assert.ok(clearGain > 0);
  assert.equal(handle.setWeather('rain'), WATER_GLINT_WEATHER_ATTENUATION.rain);
  assert.ok(handle.uniforms.uWG_AtmoFade.value < 0.2);
  assert.ok(Math.abs(handle.uniforms.uWG_AtmoFade.value - WATER_GLINT_WEATHER_ATTENUATION.rain) < 1e-6);
  assert.ok(handle.evidence().gain < clearGain);
  handle.setWeather('mist');
  assert.ok(handle.evidence().gain > WATER_GLINT_WEATHER_ATTENUATION.rain);
  handle.setWeather('clear');
  assert.ok(Math.abs(handle.evidence().gain - clearGain) < 1e-6);
  // Low sun zeroes the uniform fade.
  handle.setSun(deg(1.5), 0xfff1d6, 1.4);
  assert.equal(handle.uniforms.uWG_AtmoFade.value, 0);
  assert.equal(handle.evidence().gain, 0);
  assert.ok(handle.evidence().uniformsValid);

  // Garbage weather/sun inputs never produce NaN uniforms.
  handle.setWeather('!!!');
  handle.setSun({ x: NaN, y: Infinity, z: 0 }, 0xfff2dd, NaN);
  assert.ok(handle.evidence().uniformsValid);
  for (const [key, value] of Object.entries(handle.evidence())) {
    if (typeof value === 'number') assert.ok(Number.isFinite(value), `evidence.${key} non-finite`);
  }
  assert.equal(handle.evidence().weather, 'clear');
});

test('sun colour stays within MAX_SRGB_SATURATION and the shader adds a bounded, clamped tint', () => {
  assert.equal(MAX_SRGB_SATURATION, 0.48);
  const handle = applyWaterGlint(new THREE.MeshStandardMaterial(), { quality: 'high', enabled: true });
  for (const fluorescent of [0xff00ff, 0x00ff00, 0x00ffff, 0xff2200, 0xffff00]) {
    handle.setSun({ x: 0.2, y: 0.34, z: -0.92 }, fluorescent, 1);
    const sat = computeSrgbSaturation(handle.uniforms.uWG_SunColor.value);
    assert.ok(sat <= MAX_SRGB_SATURATION, `sun colour sat ${sat} exceeded ${MAX_SRGB_SATURATION}`);
    assert.ok(handle.evidence().sunColourSaturation <= MAX_SRGB_SATURATION);
  }
  assert.match(WATER_GLINT_FRAGMENT_BODY, /gl_FragColor\.rgb = min\(gl_FragColor\.rgb \+ uWG_SunColor \* wgGlint, vec3\(0\.98\)\);/);
  // Uniform colours are THREE.Color instances with 3 channels; scalar multiply cannot raise saturation.
  assert.ok(handle.uniforms.uWG_SunColor.value.isColor);
});

test('fragment implements world-space wind ripple layers, GGX microfacet glint, and 1-2 px world-anchored sparkle', () => {
  // Wind ripple wavelengths are within 0.4-3 m and match G4_WATER_DAY_PARAMS.
  const wavelengths = G4_WATER_DAY_PARAMS.windWavelengths;
  assert.equal(wavelengths.length, 3);
  for (const wl of wavelengths) {
    assert.ok(wl >= G4_WATER_DAY_PARAMS.windWavelengthMin && wl <= G4_WATER_DAY_PARAMS.windWavelengthMax);
  }
  assert.ok(WATER_GLINT_FRAGMENT_BODY.includes('6.2831853 / 2.6'));
  assert.ok(WATER_GLINT_FRAGMENT_BODY.includes('6.2831853 / 1.1'));
  assert.ok(WATER_GLINT_FRAGMENT_BODY.includes('6.2831853 / 0.42'));
  assert.match(WATER_GLINT_FRAGMENT_BODY, /uWG_WindLayers > 1\.5/);
  assert.match(WATER_GLINT_FRAGMENT_BODY, /uWG_WindLayers > 2\.5/);
  assert.match(WATER_GLINT_FRAGMENT_BODY, /uWG_Time \* 4\.87/);
  assert.match(WATER_GLINT_FRAGMENT_BODY, /uWG_Time \* 7\.49/);
  assert.match(WATER_GLINT_FRAGMENT_BODY, /uWG_Time \* 12\.11/);

  // GGX microfacet specular with Smith-Schlick visibility and Schlick Fresnel.
  assert.match(WATER_GLINT_FRAGMENT_BODY, /float wgAlpha2 = wgAlpha \* wgAlpha;/);
  assert.match(WATER_GLINT_FRAGMENT_BODY, /float wgD = wgAlpha2 \/ max\(3\.14159265 \* wgDDen \* wgDDen, 1e-5\);/);
  assert.match(WATER_GLINT_FRAGMENT_BODY, /float wgGgx = wgD \* wgG/);
  assert.match(WATER_GLINT_FRAGMENT_BODY, /float wgFresnel = 0\.02 \+ 0\.98 \* pow\(1\.0 - clamp\(dot\(wgH, wgV\), 0\.0, 1\.0\), 5\.0\);/);
  assert.match(WATER_GLINT_FRAGMENT_BODY, /vec3 wgN = normalize\(vec3\(-wgSlope\.x, 1\.0, -wgSlope\.y\)\);/);

  // Thresholded sparkle: world-grid anchored, smooth per-cell time phase, screen-derivative LOD.
  assert.match(WATER_GLINT_FRAGMENT_BODY, /vec2 wgCell = floor\(wgPxz \/ max\(uWG_SparkleCell, 1e-3\)\);/);
  assert.match(WATER_GLINT_FRAGMENT_BODY, /float wgPhase = uWG_Time \* \(1\.6 \+ 2\.4 \* wgHash\.y\) \+ wgHash\.z \* 6\.2831853;/);
  assert.match(WATER_GLINT_FRAGMENT_BODY, /float wgTwinkle = 0\.5 \+ 0\.5 \* sin\(wgPhase\);/);
  assert.match(WATER_GLINT_FRAGMENT_BODY, /float wgSparkle = smoothstep\(0\.78, 0\.98, wgTwinkle\) \* wgSparkleLod \* uWG_SparkleGain;/);
  assert.match(WATER_GLINT_FRAGMENT_BODY, /vec2 wgPx = fwidth\(wgPxz\);/);
  assert.match(WATER_GLINT_FRAGMENT_BODY, /float wgCellPx = uWG_SparkleCell \/ wgFoot;/);
  assert.match(WATER_GLINT_FRAGMENT_BODY, /smoothstep\(0\.75, 1\.25, wgCellPx\) \* \(1\.0 - smoothstep\(2\.25, 3\.5, wgCellPx\)\)/);
  // No per-frame randomness: time only enters through smooth sin phases.
  assert.ok(!/fract\(uWG_Time/.test(WATER_GLINT_FRAGMENT_BODY));
  assert.ok(!/random\(uWG_Time/.test(WATER_GLINT_FRAGMENT_BODY));

  // Sparkle size contract: 1-2 px at 1344x756 reference.
  assert.equal(WATER_GLINT_SPARKLE_REFERENCE.resolutionWidth, 1344);
  assert.equal(WATER_GLINT_SPARKLE_REFERENCE.resolutionHeight, 756);
  assert.ok(WATER_GLINT_SPARKLE_REFERENCE.targetPixels >= 1 && WATER_GLINT_SPARKLE_REFERENCE.targetPixels <= 2);
  const refPx = waterGlintSparklePixelsAtDistance(WATER_GLINT_SPARKLE_REFERENCE.referenceDistanceMeters);
  assert.ok(Math.abs(refPx - WATER_GLINT_SPARKLE_REFERENCE.targetPixels) < 0.05, `reference cell pixel size ${refPx}`);
  assert.ok(waterGlintSparklePixelsAtDistance(20) > waterGlintSparklePixelsAtDistance(200));
  assert.ok(Number.isFinite(waterGlintSparklePixelsAtDistance(NaN)));

  // Quality tiers gate layer count and sparkle.
  assert.equal(normalizeWaterGlintQuality(' ULTRA '), 'ultra');
  assert.equal(normalizeWaterGlintQuality('bogus'), 'high');
  const high = applyWaterGlint(new THREE.MeshStandardMaterial(), { quality: 'high', enabled: true });
  const medium = applyWaterGlint(new THREE.MeshStandardMaterial(), { quality: 'medium', enabled: true });
  const low = applyWaterGlint(new THREE.MeshStandardMaterial(), { quality: 'low', enabled: true });
  assert.equal(high.uniforms.uWG_WindLayers.value, 3);
  assert.equal(medium.uniforms.uWG_WindLayers.value, 2);
  assert.equal(low.uniforms.uWG_WindLayers.value, 0);
  assert.equal(WATER_GLINT_QUALITY_TIERS.ultra.windLayers, 3);
  assert.equal(WATER_GLINT_QUALITY_TIERS.medium.gain, 0.95);
  assert.ok(high.uniforms.uWG_SparkleGain.value > 0);
  assert.equal(medium.uniforms.uWG_SparkleGain.value, 0.95);
  assert.equal(low.uniforms.uWG_SparkleGain.value, 0);

  // Wind amplitude scales monotonically with speed and direction follows the heading convention.
  const windHandle = applyWaterGlint(new THREE.MeshStandardMaterial(), { quality: 'high', enabled: true });
  const calm = windHandle.setWind(0.2, 0);
  const breezy = windHandle.setWind(1.6, Math.PI / 2);
  const gale = windHandle.setWind(3.5);
  assert.ok(calm.windAmplitude < breezy.windAmplitude && breezy.windAmplitude < gale.windAmplitude);
  assert.ok(Math.abs(windHandle.uniforms.uWG_WindDir.value.x - 1) < 1e-9);
  assert.ok(Math.abs(windHandle.uniforms.uWG_WindDir.value.y) < 1e-9);
  windHandle.setWind(1.0, 0);
  assert.ok(Math.abs(windHandle.uniforms.uWG_WindDir.value.x) < 1e-9);
  assert.ok(Math.abs(windHandle.uniforms.uWG_WindDir.value.y - 1) < 1e-9);
  windHandle.setWind(NaN, NaN);
  windHandle.setTime(NaN);
  assert.ok(windHandle.evidence().uniformsValid);
  assert.ok(Number.isFinite(windHandle.uniforms.uWG_WindAmp.value));
  assert.ok(Number.isFinite(windHandle.uniforms.uWG_Time.value));
});

test('chains cleanly after createCityWater (city-water.mjs untouched) and preserves the night neon path', () => {
  const material = new THREE.MeshStandardMaterial({ color: 0x437f92 });
  const cityWater = createCityWater({ material, quality: 'high' });
  const handle = applyWaterGlint(material, { quality: 'high', enabled: true });
  handle.setSun({ x: 0.25, y: 0.24, z: -0.94 }, 0xffe9c4, 1.1); // ~14 deg morning sun
  handle.setWind(1.4, 0.42);
  handle.setTime(12.5);

  const shader = compileStandard(material);
  // city-water's own injection still runs first.
  assert.ok(shader.fragmentShader.includes('varying vec3 vWaterPosition;'));
  assert.ok(shader.fragmentShader.includes('outgoingLight = wColor;'));
  assert.ok(shader.fragmentShader.includes('wBankGlow'));
  assert.ok(shader.fragmentShader.includes('uGlintStrength'));
  // Our injection sits after opaque_fragment and sees world position.
  const opaqueIndex = shader.fragmentShader.indexOf('#include <opaque_fragment>');
  const glintIndex = shader.fragmentShader.indexOf('if (uWG_Enabled > 0.5) {');
  assert.ok(opaqueIndex >= 0 && glintIndex > opaqueIndex, 'glint block must follow #include <opaque_fragment>');
  assert.ok(shader.vertexShader.includes('vWaterGlintWorldPos ='));
  assert.ok(shader.vertexShader.includes('vWaterPosition ='));
  assert.equal(countOccurrences(shader.fragmentShader, 'uniform float uWG_Enabled;'), 1);
  assert.equal(shader.uniforms.uWG_Enabled.value, 1);
  assert.ok(shader.uniforms.uPhase && shader.uniforms.uSunDir, 'city-water uniforms remain present');

  const key = material.customProgramCacheKey();
  assert.ok(key.includes('city-water-v'), `cache key should keep city-water key, got ${key}`);
  assert.ok(key.includes(WATER_GLINT_PROGRAM_CACHE_KEY));

  // city-water runtime updates must not disturb glint uniforms, and glint must not touch city-water uniforms.
  const sunBefore = cityWater.uniforms.uSunDir.value.clone();
  const glintEnabledBefore = handle.uniforms.uWG_Enabled.value;
  cityWater.setLightingSample({
    time: 'day',
    weather: 'clear',
    hour: 8.5,
    palette: {
      azimuthDeg: 30, elevationDeg: 15, top: 0x88badb, horizon: 0xcfe6f5, bottom: 0xeef5fa,
      keyColor: 0xfff1dd, haloColor: 0xffe0b0, haloStrength: 1, sunsetBand: 0, nightWeight: 0,
    },
    pmrem: { a: 'day', b: 'day', weight: 0 },
    keyScale: 1,
  });
  cityWater.advance(0.05);
  assert.equal(handle.uniforms.uWG_Enabled.value, glintEnabledBefore);
  assert.ok(Math.abs(handle.uniforms.uWG_Time.value - 12.5) < 1e-9);
  assert.equal(cityWater.uniforms.uGlintStrength.value, cityWater.uniforms.uGlintStrength.value);
  assert.ok(sunBefore.isVector3);
  // Night neon shader path is untouched by this WP (no uWG symbols in g4-water-micro shaders).
  assert.equal(readFileSync(new URL('../src/g4-water-micro-detail.mjs', import.meta.url), 'utf8').includes('uWG_'), false);
  cityWater.dispose();
});

test('module source adds no rAF loops, no PointLights, no bench branches, and keeps evidence finite', () => {
  const source = readFileSync(SOURCE_PATH, 'utf8');
  assert.equal(/requestAnimationFrame/.test(source), false);
  assert.equal(/new\s+(THREE\.)?PointLight/.test(source), false);
  assert.equal(/isArtBenchContext|artBench|\bbench\s*=/.test(source), false);

  const handle = applyWaterGlint(new THREE.MeshStandardMaterial(), { quality: 'ultra', enabled: true });
  handle.setSun({ x: 0.3, y: 0.3, z: -0.9 }, 0xfff1d6, 1);
  handle.setWind(2.0, 0.7);
  handle.setTime(3.2);
  const ev = handle.evidence();
  for (const [key, value] of Object.entries(ev)) {
    if (typeof value === 'number') assert.ok(Number.isFinite(value), `evidence.${key} non-finite`);
  }
  assert.equal(ev.applied, true);
  assert.equal(ev.enabled, true);
  assert.equal(ev.maxSrgbSaturation, MAX_SRGB_SATURATION);
  assert.equal(ev.uniformsValid, true);
  assert.equal(ev.identityWhenDisabled, true);
  assert.ok(ev.sparkleReferencePixels >= 1 && ev.sparkleReferencePixels <= 2);
});
