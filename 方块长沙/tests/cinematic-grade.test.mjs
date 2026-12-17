import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as THREE from 'three';
import {
  LUT_SIZE,
  buildCinematicGradeLutData,
  createColorGrading,
  makeCinematicColorLut,
  makeColorLut,
  resolveCinematicGradeRecipe,
} from '../src/color-grading.mjs';
import {
  DEFAULT_ART_PROFILE_ID,
  NEXT_GEN4_PROFILE_ID,
  NEXT_GEN5_DUSK_PROFILE_ID,
  ROUTE_B_PROFILE_ID,
  hasArtProfile,
  listArtProfiles,
  resolveArtProfileConfig,
} from '../src/art-profile.mjs';

const BASELINE_LUT_HASHES = {
  'legacy-gen1': {
    morning: 'de75035065031da25272cb0291117a3f18a5ece8c2efb85c62c6e1374f5e085d',
    day: '082181695cd7fc08e4227f4d62b98399006ef20aaab2bfc4cd9161df7671da1d',
    sunset: '85e4934a29d4e57796ac64706f3f6fc804d0ee41bd2c81684119f5e232d06a4c',
    night: 'eeaaed5e35018bcdc6c6db3d12c975f087624496b74ac9584302acecb2c9f8f6',
    'rain-night': '767da7fa8824f6ecd564a2bb0c0f6a8314e749a61a6da45db74c1dc772a302b3',
  },
  'route-b-2024': {
    morning: '7486e8726a8289256eb16a9403716c4a87ba06e539c3a4b5ac100dff7e447ee9',
    day: '98d977ad2c7563e8457033d453ba2995fcdab089f7834ecd52550cb182f55d36',
    sunset: '3f963276548e0069cfc3cfa198ea67fad02196350e7395171dde564ce8ee8f0a',
    night: 'b79cc9f2f0e45bca2a3fcf4dc2ba1d5171b556772905bf87148bf1ee5123ed8e',
    'rain-night': 'cbdbbab44845c148aee38ff8254410c887dc238823155d238eb8f9059d0134e4',
  },
  'next-gen4-preview': {
    morning: '7486e8726a8289256eb16a9403716c4a87ba06e539c3a4b5ac100dff7e447ee9',
    day: '98d977ad2c7563e8457033d453ba2995fcdab089f7834ecd52550cb182f55d36',
    sunset: '3f963276548e0069cfc3cfa198ea67fad02196350e7395171dde564ce8ee8f0a',
    night: 'b79cc9f2f0e45bca2a3fcf4dc2ba1d5171b556772905bf87148bf1ee5123ed8e',
    'rain-night': 'cbdbbab44845c148aee38ff8254410c887dc238823155d238eb8f9059d0134e4',
  },
};

function hashUint16Lut(data) {
  return createHash('sha256').update(Buffer.from(data.buffer, data.byteOffset, data.byteLength)).digest('hex');
}

function readGrayVoxel(data, idx) {
  const offset = 4 * (idx + LUT_SIZE * idx + LUT_SIZE * LUT_SIZE * idx);
  return [
    THREE.DataUtils.fromHalfFloat(data[offset]),
    THREE.DataUtils.fromHalfFloat(data[offset + 1]),
    THREE.DataUtils.fromHalfFloat(data[offset + 2]),
  ];
}

test('existing legacy-gen1, route-b-2024, and next-gen4-preview LUT Uint16 hashes remain byte-for-byte identical', () => {
  assert.equal(DEFAULT_ART_PROFILE_ID, 'legacy-gen1');
  assert.deepEqual(
    listArtProfiles().map((p) => p.id),
    [DEFAULT_ART_PROFILE_ID, ROUTE_B_PROFILE_ID, NEXT_GEN4_PROFILE_ID],
  );
  assert.equal(hasArtProfile(NEXT_GEN5_DUSK_PROFILE_ID), true);

  for (const name of ['morning', 'day', 'sunset', 'night', 'rain-night']) {
    const lut = makeColorLut(name);
    assert.equal(hashUint16Lut(lut.image.data), BASELINE_LUT_HASHES['legacy-gen1'][name]);
    lut.dispose();
  }

  for (const pid of [ROUTE_B_PROFILE_ID, NEXT_GEN4_PROFILE_ID]) {
    const cfg = resolveArtProfileConfig(pid, 'high');
    const dayLut = cfg.daylight.lut;
    const rainNightLut = cfg.rainNight.lut;
    const recipes = {
      morning: { ...dayLut, saturation: Math.min(dayLut.saturation ?? 0.84, 0.88), warm: Math.max(dayLut.warm ?? 0.008, 0.012) },
      day: dayLut,
      sunset: { lift: dayLut.lift, gamma: 1.025, gain: [1.038, 0.996, 0.953], saturation: 0.94, hue: 2, cool: 0.012, warm: 0.031 },
      night: {
        lift: [rainNightLut.lift[0] * 0.78, rainNightLut.lift[1] * 0.78, rainNightLut.lift[2] * 0.82],
        gamma: Math.max(1.02, rainNightLut.gamma - 0.01),
        gain: rainNightLut.gain,
        saturation: rainNightLut.saturation,
        hue: rainNightLut.hue,
        cool: rainNightLut.cool,
        warm: rainNightLut.warm,
      },
      'rain-night': rainNightLut,
    };
    for (const [name, recipe] of Object.entries(recipes)) {
      const lut = makeColorLut(name, recipe);
      assert.equal(hashUint16Lut(lut.image.data), BASELINE_LUT_HASHES[pid][name]);
      lut.dispose();
    }
  }
});

test('cinematic hourly LUT for next-gen5-dusk-preview is continuous over 0.25h steps, bounded in [0,1], and strictly monotonic in luminance', () => {
  const midGrayColors = [];
  for (let i = 0; i < 96; i++) {
    const hour = i * 0.25;
    const data = buildCinematicGradeLutData({ hour, weather: 'clear' });
    assert.equal(data.length, LUT_SIZE ** 3 * 4);

    // Every channel in [0, 1] and alpha == 1.0 (0x3c00)
    for (let j = 0; j < data.length; j += 4) {
      for (let c = 0; c < 3; c++) {
        const val = THREE.DataUtils.fromHalfFloat(data[j + c]);
        assert.ok(Number.isFinite(val) && val >= 0 && val <= 1, `out of [0,1] at hour=${hour}: ${val}`);
      }
      assert.equal(data[j + 3], 0x3c00);
    }

    // Strict luminance monotonicity along the neutral gray ramp (0..31)
    let prevLuma = -1;
    for (let k = 0; k < LUT_SIZE; k++) {
      const [r, g, b] = readGrayVoxel(data, k);
      const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      assert.ok(y >= prevLuma - 1e-4, `luminance inversion at hour=${hour}, step=${k}: ${y} < ${prevLuma}`);
      prevLuma = y;
    }

    // Cool shadows (B > R) and warm highlights (R > B) at dusk/blue hour
    const shadow = readGrayVoxel(data, 3);
    const highlight = readGrayVoxel(data, 26);
    if (hour >= 17.0 && hour <= 19.5) {
      assert.ok(shadow[2] > shadow[0], `expected cool shadow at hour=${hour}`);
      assert.ok(highlight[0] > highlight[2], `expected warm highlight at hour=${hour}`);
    }

    midGrayColors.push(readGrayVoxel(data, 16));
  }

  // Continuity check across 0.25h steps
  for (let i = 0; i < 96; i++) {
    const a = midGrayColors[i];
    const b = midGrayColors[(i + 1) % 96];
    const maxDiff = Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
    assert.ok(maxDiff <= 0.03, `LUT continuity jump at step ${i}: ${maxDiff}`);
  }

  // Null/NaN defense for all new exported functions
  assert.deepEqual(resolveCinematicGradeRecipe(Number.NaN, null), resolveCinematicGradeRecipe(12, 'clear'));
  assert.deepEqual(resolveCinematicGradeRecipe(null, undefined), resolveCinematicGradeRecipe(12, 'clear'));
  assert.deepEqual(resolveCinematicGradeRecipe(null, null), resolveCinematicGradeRecipe(12, 'clear'));
  assert.doesNotThrow(() => {
    const nullData = buildCinematicGradeLutData(null);
    assert.equal(nullData.length, LUT_SIZE ** 3 * 4);
    const nullTexA = makeCinematicColorLut(null);
    assert.equal(nullTexA.isData3DTexture, true);
    nullTexA.dispose();
    const nullTexB = makeCinematicColorLut(null, null);
    assert.equal(nullTexB.isData3DTexture, true);
    nullTexB.dispose();
  });
});

test('createColorGrading activates continuous hourly LUT interpolation on next-gen5-dusk-preview without extra passes', () => {
  const renderer = {};
  const grading = createColorGrading(renderer);
  const gen5Config = resolveArtProfileConfig(NEXT_GEN5_DUSK_PROFILE_ID, 'high');

  grading.sync({
    toneMapping: 'agx',
    lutEnabled: true,
    sample: { hour: 18.25, time: 'sunset', weather: 'clear' },
    artProfileConfig: gen5Config,
  });

  const ev = grading.evidence();
  assert.equal(ev.enabled, true);
  assert.equal(ev.size, LUT_SIZE);
  assert.ok(ev.weight > 0 && ev.weight < 1);
  assert.ok(grading.uniforms.cityLutA.value.isData3DTexture);
  assert.ok(grading.uniforms.cityLutB.value.isData3DTexture);
  assert.notStrictEqual(grading.uniforms.cityLutA.value, grading.uniforms.cityLutB.value);

  // Rain 96-point continuity (0.25h steps, including 05:00 -> 05:30): no rainWeight or LUT jump
  const rainWeights = [];
  const rainBlendedMid = [];
  for (let i = 0; i < 96; i++) {
    const hour = i * 0.25;
    grading.sync({
      toneMapping: 'agx',
      lutEnabled: true,
      sample: { hour, weather: 'rain' },
      artProfileConfig: gen5Config,
    });
    const stepEv = grading.evidence();
    rainWeights.push(stepEv.rainWeight);
    const aMid = readGrayVoxel(grading.uniforms.cityLutA.value.image.data, 16);
    const bMid = readGrayVoxel(grading.uniforms.cityLutB.value.image.data, 16);
    const rMid = readGrayVoxel(grading.uniforms.cityLutRain.value.image.data, 16);
    const w = grading.uniforms.cityLutBlend.value;
    const rw = grading.uniforms.cityLutRainBlend.value;
    rainBlendedMid.push([0, 1, 2].map((c) => {
      const base = aMid[c] + (bMid[c] - aMid[c]) * w;
      return base + (rMid[c] - base) * rw;
    }));
  }
  for (let i = 0; i < 96; i++) {
    const next = (i + 1) % 96;
    const wDiff = Math.abs(rainWeights[i] - rainWeights[next]);
    assert.ok(wDiff <= 0.20, `rainWeight jump at step ${i} (${i * 0.25}h): ${wDiff}`);
    const rgbDiff = Math.max(
      Math.abs(rainBlendedMid[i][0] - rainBlendedMid[next][0]),
      Math.abs(rainBlendedMid[i][1] - rainBlendedMid[next][1]),
      Math.abs(rainBlendedMid[i][2] - rainBlendedMid[next][2]),
    );
    assert.ok(rgbDiff <= 0.03, `rain blended LUT jump at step ${i} (${i * 0.25}h): ${rgbDiff}`);
  }
  assert.ok(rainWeights[18] === 1 && rainWeights[21] < 1 && rainWeights[21] > 0 && rainWeights[26] === 0);

  const singleLut = makeCinematicColorLut(18.25, 'clear');
  assert.equal(singleLut.isData3DTexture, true);
  singleLut.dispose();
  grading.release();
});
