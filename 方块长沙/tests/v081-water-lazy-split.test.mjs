import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import * as waterDayParams from '../src/water-day-params.mjs';
import * as g4WaterMicroDetail from '../src/g4-water-micro-detail.mjs';
import {
  applyWaterGlint,
  computeWaterGlintAtmosphere,
} from '../src/water-glint.mjs';

const WATER_DAY_PARAMS_PATH = new URL('../src/water-day-params.mjs', import.meta.url);
const WATER_GLINT_PATH = new URL('../src/water-glint.mjs', import.meta.url);
const G4_WATER_MICRO_PATH = new URL('../src/g4-water-micro-detail.mjs', import.meta.url);

// Reference THREE.Color implementation mirroring the pre-split algorithm for <= 1e-6 equivalence checks.
function referenceComputeSrgbSaturation(hexOrColor) {
  const rgb = { r: 0, g: 0, b: 0 };
  if (hexOrColor instanceof THREE.Color) {
    hexOrColor.getRGB(rgb, THREE.SRGBColorSpace);
  } else {
    new THREE.Color(hexOrColor).getRGB(rgb, THREE.SRGBColorSpace);
  }
  const r = Math.min(1, Math.max(0, rgb.r));
  const g = Math.min(1, Math.max(0, rgb.g));
  const b = Math.min(1, Math.max(0, rgb.b));
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta <= 1e-6) return 0;
  const l = (max + min) * 0.5;
  const hslSat = delta / (1 - Math.abs(2 * l - 1) || 1);
  const hsvSat = max > 1e-6 ? delta / max : 0;
  return Math.max(hslSat, hsvSat);
}

function referenceClampSrgbSaturation(hexOrColor, maxSaturation = 0.44) {
  const limit = Math.min(0.48, Math.max(0, Number(maxSaturation) || 0.44));
  const rgb = { r: 0, g: 0, b: 0 };
  if (hexOrColor instanceof THREE.Color) {
    hexOrColor.getRGB(rgb, THREE.SRGBColorSpace);
  } else {
    new THREE.Color(hexOrColor).getRGB(rgb, THREE.SRGBColorSpace);
  }
  let r = Math.min(1, Math.max(0, rgb.r));
  let g = Math.min(1, Math.max(0, rgb.g));
  let b = Math.min(1, Math.max(0, rgb.b));
  const c = new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
  let sat = referenceComputeSrgbSaturation(c);
  if (sat > limit) {
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    let guard = 0;
    while (sat > limit + 1e-4 && guard < 12) {
      const pull = Math.min(0.95, (limit / sat) * 0.96);
      r = luma + (r - luma) * pull;
      g = luma + (g - luma) * pull;
      b = luma + (b - luma) * pull;
      c.setRGB(r, g, b, THREE.SRGBColorSpace);
      sat = referenceComputeSrgbSaturation(c);
      guard += 1;
    }
  }
  return c;
}

test('WP-V081-02 static boundary: water-glint has zero g4-water-micro-detail imports and water-day-params has zero three/city-water imports', () => {
  const waterGlintSrc = readFileSync(WATER_GLINT_PATH, 'utf8');
  const waterDayParamsSrc = readFileSync(WATER_DAY_PARAMS_PATH, 'utf8');
  const g4MicroSrc = readFileSync(G4_WATER_MICRO_PATH, 'utf8');

  assert.equal(
    /import[\s\S]*?['"]\.\/g4-water-micro-detail\.mjs['"]/.test(waterGlintSrc),
    false,
    'water-glint.mjs must not import ./g4-water-micro-detail.mjs'
  );
  assert.match(
    waterGlintSrc,
    /from\s+['"]\.\/water-day-params\.mjs['"]/,
    'water-glint.mjs must import shared daylight params from ./water-day-params.mjs'
  );

  assert.equal(
    /from\s+['"]three['"]|import\s*\(\s*['"]three['"]\s*\)/.test(waterDayParamsSrc),
    false,
    'water-day-params.mjs must have zero three imports'
  );
  assert.equal(
    /city-water\.mjs/.test(waterDayParamsSrc),
    false,
    'water-day-params.mjs must have zero city-water.mjs imports'
  );
  assert.equal(/new\s+(THREE\.)?PointLight/.test(waterDayParamsSrc), false);
  assert.equal(/requestAnimationFrame/.test(waterDayParamsSrc), false);
  assert.equal(g4MicroSrc.includes('uWG_'), false);
});

test('WP-V081-02 numerical equivalence (<= 1e-6) for computeSrgbSaturation, clampSrgbSaturation, and safeUniformNumber', () => {
  const samples = [
    0xff00ff,
    0x00ff00,
    0x00ffff,
    0xff2200,
    0xffff00,
    0xfff1d6,
    0xc9b086,
    0x7ea9bd,
    0x000000,
    0xffffff,
    0x808080,
    new THREE.Color(0xff00ff),
    new THREE.Color(0x00ff00),
    new THREE.Color(0xff2200),
    new THREE.Color(0xc9b086),
  ];

  for (const sample of samples) {
    const label = sample instanceof THREE.Color ? `THREE.Color(#${sample.getHexString()})` : `0x${sample.toString(16)}`;
    const actualSat = waterDayParams.computeSrgbSaturation(sample);
    const expectedSat = referenceComputeSrgbSaturation(sample);
    assert.ok(
      Math.abs(actualSat - expectedSat) <= 1e-6,
      `computeSrgbSaturation(${label}) drifted: actual=${actualSat}, expected=${expectedSat}`
    );

    for (const limit of [0.44, 0.48]) {
      const actualClamped = waterDayParams.clampSrgbSaturation(sample, limit);
      const expectedClamped = referenceClampSrgbSaturation(sample, limit);

      assert.equal(actualClamped.isColor, undefined, 'pure clampSrgbSaturation must return plain { r, g, b }');
      assert.ok(
        Math.abs(actualClamped.r - expectedClamped.r) <= 1e-6,
        `clampSrgbSaturation(${label}, ${limit}).r drifted: ${actualClamped.r} vs ${expectedClamped.r}`
      );
      assert.ok(
        Math.abs(actualClamped.g - expectedClamped.g) <= 1e-6,
        `clampSrgbSaturation(${label}, ${limit}).g drifted: ${actualClamped.g} vs ${expectedClamped.g}`
      );
      assert.ok(
        Math.abs(actualClamped.b - expectedClamped.b) <= 1e-6,
        `clampSrgbSaturation(${label}, ${limit}).b drifted: ${actualClamped.b} vs ${expectedClamped.b}`
      );

      const roundTripSat = waterDayParams.computeSrgbSaturation(actualClamped);
      const expectedRoundTripSat = referenceComputeSrgbSaturation(expectedClamped);
      assert.ok(
        Math.abs(roundTripSat - expectedRoundTripSat) <= 1e-6,
        `round-trip saturation(${label}, ${limit}) drifted: ${roundTripSat} vs ${expectedRoundTripSat}`
      );
      assert.ok(roundTripSat <= waterDayParams.MAX_SRGB_SATURATION);
    }
  }

  // safeUniformNumber equivalence & Float32 guard
  assert.equal(waterDayParams.safeUniformNumber(42.5, 0), 42.5);
  assert.equal(waterDayParams.safeUniformNumber(1e7, 0), 1e6);
  assert.equal(waterDayParams.safeUniformNumber(-1e7, 0), -1e6);
  assert.equal(waterDayParams.safeUniformNumber(1e100, 3.5), 3.5);
  assert.equal(waterDayParams.safeUniformNumber(-1e100, -3.5), -3.5);
  assert.equal(waterDayParams.safeUniformNumber(NaN, 12.25), 12.25);
  assert.equal(waterDayParams.safeUniformNumber(Infinity, Infinity), 0);
  assert.equal(waterDayParams.safeUniformNumber('bad', -2e6), -1e6);
});

test('WP-V081-02 shared symbols are strictly identical (===) and water-glint preserves THREE.Color uniform contract', () => {
  const sharedKeys = [
    'MAX_SRGB_SATURATION',
    'safeUniformNumber',
    'G4_WATER_DAY_PARAMS',
    'computeDayWindLayer',
    'computeSrgbSaturation',
    'clampSrgbSaturation',
  ];
  for (const key of sharedKeys) {
    assert.strictEqual(
      g4WaterMicroDetail[key],
      waterDayParams[key],
      `exported ${key} must be strictly identical between g4-water-micro-detail and water-day-params`
    );
  }

  const atmo = computeWaterGlintAtmosphere({
    sunDir: { x: 0.2, y: 0.34, z: -0.92 },
    weather: 'clear',
    sunColour: 0xff00ff,
    sunIntensity: 1,
  });
  assert.equal(atmo.colour.isColor, true, 'computeWaterGlintAtmosphere().colour must remain a THREE.Color');
  assert.ok(atmo.colourSaturation <= waterDayParams.MAX_SRGB_SATURATION);

  const handle = applyWaterGlint(new THREE.MeshStandardMaterial(), { quality: 'high', enabled: true });
  assert.equal(handle.uniforms.uWG_SunColor.value.isColor, true, 'uWG_SunColor.value must remain a THREE.Color');
});
