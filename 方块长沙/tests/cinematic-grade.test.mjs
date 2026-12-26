import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as THREE from 'three';
import {
  GEN4_DAY_GRADE_KEYFRAMES,
  LUT_SIZE,
  buildCinematicGradeLutData,
  buildGen4DayGradeLutData,
  createColorGrading,
  makeCinematicColorLut,
  makeColorLut,
  makeGen4DayGradeLut,
  resolveCinematicGradeRecipe,
  resolveGen4DayGrade,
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
    night: 'adee8ecff7a82b7792678d66d84731de56cb42ff1693b2b0624254d21e909f3f',
    'rain-night': 'a3ed10931d6d0cb583c09f18b037ef7c973e5a59c6ee06e27df92ce67c09ac95',
  },
  'next-gen4-preview': {
    morning: '7486e8726a8289256eb16a9403716c4a87ba06e539c3a4b5ac100dff7e447ee9',
    day: '98d977ad2c7563e8457033d453ba2995fcdab089f7834ecd52550cb182f55d36',
    sunset: '3f963276548e0069cfc3cfa198ea67fad02196350e7395171dde564ce8ee8f0a',
    night: 'adee8ecff7a82b7792678d66d84731de56cb42ff1693b2b0624254d21e909f3f',
    'rain-night': 'a3ed10931d6d0cb583c09f18b037ef7c973e5a59c6ee06e27df92ce67c09ac95',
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
  assert.equal(DEFAULT_ART_PROFILE_ID, NEXT_GEN4_PROFILE_ID);
  assert.deepEqual(
    listArtProfiles().map((p) => p.id),
    ['legacy-gen1', ROUTE_B_PROFILE_ID, NEXT_GEN4_PROFILE_ID],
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
        lift: [
          (rainNightLut.lift?.[0] ?? 0.012) * 0.95,
          (rainNightLut.lift?.[1] ?? 0.015) * 0.95,
          (rainNightLut.lift?.[2] ?? 0.024) * 1.00,
        ],
        gamma: Math.max(1.05, rainNightLut.gamma ?? 1.04),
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

const BASELINE_GEN5_LUT_HASHES = {
  8.5: '79f618110b52ae5a4f25376491ef9a414669997d50b2cf71b3e8ef86c98fb167',
  12: '567a93437ebc4af0c018a2b3055e6147c5a9e4b30906a20fe8b94b1d3c990201',
  17.75: '9a1bb2dff0b259411b2d1be05e4643e866736a8cf5ec3495dc640f354cfd8ea6',
  18.5: '7ee7f205ebccba86b5a46b8974d56e82fc84600cd1dce27b3f1b37c5da9cfdd7',
  21: '42671affac6529198c7e26acc549fe445cf64477cf75c4a703e55b7e30c318cf',
};

function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(c) {
  const x = Math.max(0, Math.min(1, c));
  return x <= 0.0031308 ? 12.92 * x : 1.055 * (x ** (1 / 2.4)) - 0.055;
}

function sampleLutTrilinear(data, r, g, b) {
  const maxIdx = LUT_SIZE - 1;
  const fx = Math.max(0, Math.min(1, r)) * maxIdx;
  const fy = Math.max(0, Math.min(1, g)) * maxIdx;
  const fz = Math.max(0, Math.min(1, b)) * maxIdx;
  const x0 = Math.floor(fx), x1 = Math.min(maxIdx, x0 + 1), dx = fx - x0;
  const y0 = Math.floor(fy), y1 = Math.min(maxIdx, y0 + 1), dy = fy - y0;
  const z0 = Math.floor(fz), z1 = Math.min(maxIdx, z0 + 1), dz = fz - z0;
  const at = (x, y, z, c) => THREE.DataUtils.fromHalfFloat(data[4 * (x + LUT_SIZE * y + LUT_SIZE * LUT_SIZE * z) + c]);
  const out = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const c00 = at(x0, y0, z0, c) * (1 - dx) + at(x1, y0, z0, c) * dx;
    const c10 = at(x0, y1, z0, c) * (1 - dx) + at(x1, y1, z0, c) * dx;
    const c01 = at(x0, y0, z1, c) * (1 - dx) + at(x1, y0, z1, c) * dx;
    const c11 = at(x0, y1, z1, c) * (1 - dx) + at(x1, y1, z1, c) * dx;
    const c0 = c00 * (1 - dy) + c10 * dy;
    const c1 = c01 * (1 - dy) + c11 * dy;
    out[c] = c0 * (1 - dz) + c1 * dz;
  }
  return out;
}

function hsvSat8(r, g, b) {
  const max = Math.max(r, g, b);
  if (!max) return 0;
  return (max - Math.min(r, g, b)) / max;
}

function isOversaturatedGreen8(r, g, b) {
  return g >= 166 && (g - Math.max(r, b)) >= 51 && hsvSat8(r, g, b) >= 0.75;
}

test('next-gen5-dusk-preview LUT Uint16 hashes remain byte-for-byte identical', () => {
  for (const [hourStr, expectedHash] of Object.entries(BASELINE_GEN5_LUT_HASHES)) {
    const data = buildCinematicGradeLutData({ hour: Number(hourStr), weather: 'clear' });
    assert.equal(hashUint16Lut(data), expectedHash, `gen5 LUT hash drifted at hour=${hourStr}`);
  }
});

test('next-gen4-preview with g4f_cinematicDayGrade off matches HEAD LUT hashes byte-for-byte', () => {
  const renderer = {};
  const grading = createColorGrading(renderer);
  const baseCfg = resolveArtProfileConfig(NEXT_GEN4_PROFILE_ID, 'high');
  const explicitlyOffCfg = {
    ...baseCfg,
    nextGenSlots: {
      ...baseCfg.nextGenSlots,
      g4f_cinematicDayGrade: { enabled: false, active: false },
    },
  };

  for (const cfg of [explicitlyOffCfg]) {
    const cases = [
      { key: 'morning', sample: { hour: 8.5, time: 'morning', weather: 'clear' } },
      { key: 'day', sample: { hour: 13.0, time: 'day', weather: 'clear' } },
      { key: 'sunset', sample: { hour: 17.5, time: 'sunset', weather: 'clear' } },
      { key: 'night', sample: { hour: 21.0, time: 'night', weather: 'clear' } },
      { key: 'rain-night', sample: { hour: 23.0, time: 'night', weather: 'rain' } },
    ];
    for (const { key, sample } of cases) {
      grading.sync({ toneMapping: 'agx', lutEnabled: true, sample, artProfileConfig: cfg });
      const activeTex = key === 'rain-night' ? grading.uniforms.cityLutRain.value : grading.uniforms.cityLutA.value;
      assert.equal(
        hashUint16Lut(activeTex.image.data),
        BASELINE_LUT_HASHES['next-gen4-preview'][key],
        `gen4 flag-off LUT hash drifted for ${key}`,
      );
    }
  }
  grading.release();
});

test('WP-A4 GEN4_DAY_GRADE_KEYFRAMES and g4f_cinematicDayGrade deliver 8.5h/13h/17h split-tone color temperatures and night preservation', () => {
  assert.ok(Array.isArray(GEN4_DAY_GRADE_KEYFRAMES) && GEN4_DAY_GRADE_KEYFRAMES.length >= 5);
  assert.equal(GEN4_DAY_GRADE_KEYFRAMES[0].hour, 5.5);
  assert.equal(GEN4_DAY_GRADE_KEYFRAMES[GEN4_DAY_GRADE_KEYFRAMES.length - 1].hour, 18.5);
  assert.ok(Object.isFrozen(GEN4_DAY_GRADE_KEYFRAMES));

  // Null/NaN and out-of-range clamping defense
  assert.deepEqual(resolveGen4DayGrade(Number.NaN, null), resolveGen4DayGrade(12, 'clear'));
  assert.deepEqual(resolveGen4DayGrade(null, undefined), resolveGen4DayGrade(12, 'clear'));
  assert.deepEqual(resolveGen4DayGrade(2.0, 'clear'), resolveGen4DayGrade(5.5, 'clear'));
  assert.deepEqual(resolveGen4DayGrade(22.0, 'clear'), resolveGen4DayGrade(18.5, 'clear'));

  // Continuity and strict luminance monotonicity across 5.5..18.5h (0.25h steps)
  const midGrays = [];
  for (let h = 5.5; h <= 18.5 + 1e-9; h += 0.25) {
    const data = buildGen4DayGradeLutData({ hour: h, weather: 'clear' });
    let prevY = -1;
    for (let k = 0; k < LUT_SIZE; k++) {
      const [r, g, b] = readGrayVoxel(data, k);
      const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      assert.ok(y >= prevY - 1e-4, `luminance inversion at hour=${h}, step=${k}: ${y} < ${prevY}`);
      prevY = y;
    }
    midGrays.push(readGrayVoxel(data, 16));
  }
  for (let i = 0; i < midGrays.length - 1; i++) {
    const a = midGrays[i], b = midGrays[i + 1];
    const diff = Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
    assert.ok(diff <= 0.03, `gen4 day grade continuity jump at step ${i}: ${diff}`);
  }

  // Activate g4f_cinematicDayGrade on next-gen4-preview
  const renderer = {};
  const grading = createColorGrading(renderer);
  const baseCfg = resolveArtProfileConfig(NEXT_GEN4_PROFILE_ID, 'high');
  const activeCfg = {
    ...baseCfg,
    nextGenSlots: {
      ...baseCfg.nextGenSlots,
      g4f_cinematicDayGrade: { enabled: true, active: true },
    },
  };

  const sampleGradeGray = (hour, idx) => {
    grading.sync({ toneMapping: 'agx', lutEnabled: true, sample: { hour, weather: 'clear' }, artProfileConfig: activeCfg });
    const a = readGrayVoxel(grading.uniforms.cityLutA.value.image.data, idx);
    const b = readGrayVoxel(grading.uniforms.cityLutB.value.image.data, idx);
    const w = grading.uniforms.cityLutBlend.value;
    return [0, 1, 2].map((c) => a[c] + (b[c] - a[c]) * w);
  };

  // 8.5h Clear Morning: cool shadow (B > R), clear warm highlight (R > B)
  const sh85 = sampleGradeGray(8.5, 5);
  const hi85 = sampleGradeGray(8.5, 26);
  assert.ok(sh85[2] > sh85[0], `expected cool shadow at 8.5h, got ${sh85}`);
  assert.ok(hi85[0] > hi85[2], `expected warm highlight at 8.5h, got ${hi85}`);

  // 13.0h Midday Daylight: clean neutral-cool shadow, gentle warm highlight aligned with Gen5, noticeably less warm than 8.5h/17h
  const sh13 = sampleGradeGray(13.0, 5);
  const md13 = sampleGradeGray(13.0, 16);
  const hi13 = sampleGradeGray(13.0, 26);
  assert.ok(sh13[2] >= sh13[0], `expected neutral-cool shadow at 13h, got ${sh13}`);
  assert.ok(Math.abs(md13[0] - md13[2]) < 0.01, `expected neutral midday midtone at 13h, got ${md13}`);
  assert.ok(Math.abs(hi13[0] - hi13[2]) < 0.025, `expected gently warm midday highlight at 13h, got ${hi13}`);
  assert.ok((hi85[0] - hi85[2]) > (hi13[0] - hi13[2]) + 0.02, '8.5h should be noticeably warmer in highlights than 13h');

  // v0.8.5 WP-A keyframe contract: midday de-grayed and dusk split-tone enhanced with soft shoulder preserved
  const kf12 = GEN4_DAY_GRADE_KEYFRAMES.find((k) => k.hour === 12.0);
  const kf14 = GEN4_DAY_GRADE_KEYFRAMES.find((k) => k.hour === 14.0);
  const kf17 = GEN4_DAY_GRADE_KEYFRAMES.find((k) => k.hour === 17.0);
  const kf185 = GEN4_DAY_GRADE_KEYFRAMES.find((k) => k.hour === 18.5);
  assert.ok(kf12.saturation >= 0.88 && kf12.saturation <= 0.90);
  assert.ok(kf14.saturation >= 0.88 && kf14.saturation <= 0.90);
  assert.equal(kf12.cool, 0.010);
  assert.equal(kf12.warm, 0.014);
  assert.equal(kf14.cool, 0.010);
  assert.equal(kf14.warm, 0.014);
  assert.equal(kf17.saturation, 0.94);
  assert.equal(kf17.warm, 0.032);
  assert.equal(kf17.cool, 0.018);
  assert.ok(kf17.shoulderStart <= 0.75 && kf17.shoulderStrength >= 0.30);
  assert.equal(kf185.saturation, 0.92);
  assert.equal(kf185.warm, 0.026);
  assert.equal(kf185.cool, 0.024);
  assert.ok(kf185.shoulderStart <= 0.75 && kf185.shoulderStrength >= 0.30);

  // 17.0h Golden Hour: cool shadow (B > R), strong warm highlight (R > B) > 13h
  const sh17 = sampleGradeGray(17.0, 5);
  const hi17 = sampleGradeGray(17.0, 26);
  assert.ok(sh17[2] > sh17[0], `expected cool shadow at 17h, got ${sh17}`);
  assert.ok(hi17[0] > hi17[2], `expected warm highlight at 17h, got ${hi17}`);
  assert.ok((hi17[0] - hi17[2]) > (hi13[0] - hi13[2]) + 0.03, '17h should be noticeably warmer in highlights than 13h');

  // Night (21h / 23h) preserves next-gen4-preview night & rain-night byte-for-byte
  grading.sync({ toneMapping: 'agx', lutEnabled: true, sample: { hour: 21.0, time: 'night', weather: 'clear' }, artProfileConfig: activeCfg });
  assert.equal(hashUint16Lut(grading.uniforms.cityLutA.value.image.data), BASELINE_LUT_HASHES['next-gen4-preview'].night);
  assert.equal(grading.uniforms.cityLutRainBlend.value, 0);

  grading.sync({ toneMapping: 'agx', lutEnabled: true, sample: { hour: 23.0, time: 'night', weather: 'rain' }, artProfileConfig: activeCfg });
  assert.equal(hashUint16Lut(grading.uniforms.cityLutRain.value.image.data), BASELINE_LUT_HASHES['next-gen4-preview']['rain-night']);
  assert.equal(grading.uniforms.cityLutRainBlend.value, 1);

  grading.release();
});

test('WP-A4 saturation protection holds across sRGB cube sampling with zero newly oversaturated greens', () => {
  const testHours = [5.5, 7.0, 8.5, 11.0, 13.0, 15.5, 17.0, 18.5];
  const weathers = ['clear', 'mist', 'rain'];
  const gridSteps = 16;

  for (const weather of weathers) {
    for (const hour of testHours) {
      const lut = makeGen4DayGradeLut(hour, weather);
      const data = lut.image.data;

      let satDeltaSum = 0;
      let maxSatDelta = -Infinity;
      let newOversatGreens = 0;
      let count = 0;

      // Encoded sRGB cube sampling (matches scripts/lib/image-metrics.mjs line 65 8-bit sRGB domain)
      for (let bi = 0; bi < gridSteps; bi++) {
        for (let gi = 0; gi < gridSteps; gi++) {
          for (let ri = 0; ri < gridSteps; ri++) {
            const inR8 = Math.round((ri / (gridSteps - 1)) * 255);
            const inG8 = Math.round((gi / (gridSteps - 1)) * 255);
            const inB8 = Math.round((bi / (gridSteps - 1)) * 255);
            const linIn = [srgbToLinear(inR8 / 255), srgbToLinear(inG8 / 255), srgbToLinear(inB8 / 255)];
            const linOut = sampleLutTrilinear(data, linIn[0], linIn[1], linIn[2]);
            const outR8 = Math.round(linearToSrgb(linOut[0]) * 255);
            const outG8 = Math.round(linearToSrgb(linOut[1]) * 255);
            const outB8 = Math.round(linearToSrgb(linOut[2]) * 255);

            const satIn = hsvSat8(inR8, inG8, inB8);
            const satOut = hsvSat8(outR8, outG8, outB8);
            const delta = satOut - satIn;
            satDeltaSum += delta;
            if (delta > maxSatDelta) maxSatDelta = delta;

            if (!isOversaturatedGreen8(inR8, inG8, inB8) && isOversaturatedGreen8(outR8, outG8, outB8)) {
              newOversatGreens++;
            }
            count++;
          }
        }
      }

      const meanSatDelta = satDeltaSum / count;
      assert.ok(meanSatDelta <= 0.03, `mean saturation delta ${meanSatDelta.toFixed(4)} > 0.03 at hour=${hour} (${weather})`);
      assert.ok(maxSatDelta <= 0.08, `max HSV saturation delta ${maxSatDelta.toFixed(4)} > 0.08 at hour=${hour} (${weather})`);
      assert.equal(newOversatGreens, 0, `newly oversaturated greens=${newOversatGreens} at hour=${hour} (${weather})`);

      // Also verify every voxel in the 32^3 display-linear LUT itself obeys the same caps
      let linSatDeltaSum = 0;
      let linMaxSatDelta = -Infinity;
      let linNewGreens = 0;
      let offset = 0;
      for (let b = 0; b < LUT_SIZE; b++) {
        for (let g = 0; g < LUT_SIZE; g++) {
          for (let r = 0; r < LUT_SIZE; r++) {
            const ir = Math.round((r / (LUT_SIZE - 1)) * 255);
            const ig = Math.round((g / (LUT_SIZE - 1)) * 255);
            const ib = Math.round((b / (LUT_SIZE - 1)) * 255);
            const or = Math.round(THREE.DataUtils.fromHalfFloat(data[offset]) * 255);
            const og = Math.round(THREE.DataUtils.fromHalfFloat(data[offset + 1]) * 255);
            const ob = Math.round(THREE.DataUtils.fromHalfFloat(data[offset + 2]) * 255);
            assert.equal(data[offset + 3], 0x3c00);
            offset += 4;

            const delta = hsvSat8(or, og, ob) - hsvSat8(ir, ig, ib);
            linSatDeltaSum += delta;
            if (delta > linMaxSatDelta) linMaxSatDelta = delta;
            if (!isOversaturatedGreen8(ir, ig, ib) && isOversaturatedGreen8(or, og, ob)) {
              linNewGreens++;
            }
          }
        }
      }
      assert.ok(linSatDeltaSum / (LUT_SIZE ** 3) <= 0.03, `linear mean sat delta > 0.03 at hour=${hour} (${weather})`);
      assert.ok(linMaxSatDelta <= 0.08, `linear max sat delta ${linMaxSatDelta.toFixed(4)} > 0.08 at hour=${hour} (${weather})`);
      assert.equal(linNewGreens, 0, `linear newly oversaturated greens=${linNewGreens} at hour=${hour} (${weather})`);

      lut.dispose();
    }
  }
});
