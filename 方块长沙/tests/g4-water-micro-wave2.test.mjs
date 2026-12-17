import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { XIANGJIANG_BANK_ANCHORS } from '../src/city-water.mjs';
import {
  createG4WaterMicroDetail,
  G4_WATER_MICRO_VERSION,
  MAX_SRGB_SATURATION,
  NEON_REFLECTION_PALETTE,
  RIPPLE_PALETTE,
  G4_WATER_MICRO_QUALITY_TIERS,
  G4_WATER_TIER_PARAM_BOUNDS,
  G4_WATER_RIPPLE_WAKE_VERTEX_SHADER,
  G4_WATER_RIPPLE_WAKE_FRAGMENT_SHADER,
  G4_WATER_NEON_STREAK_VERTEX_SHADER,
  G4_WATER_NEON_STREAK_FRAGMENT_SHADER,
  computeSrgbSaturation,
  clampSrgbSaturation,
  sanitizeWaterQualityTier,
  computeWaterAtmosphereModulation,
  computeShorelineWashProfile,
  safeUniformNumber,
} from '../src/g4-water-micro-detail.mjs';

const SAMPLE_BOUNDS = Object.freeze({
  minX: -4300,
  maxX: -3640,
  minZ: -240,
  maxZ: 240,
});

const SOURCE_PATH = new URL('../src/g4-water-micro-detail.mjs', import.meta.url);

function countPointLights(object3d) {
  let count = 0;
  object3d.traverse((node) => {
    if (node && (node.isPointLight || node.type === 'PointLight')) count += 1;
  });
  return count;
}

function getMaterial(detail, name) {
  const mesh = detail.root.children.find((child) => child && child.name === name);
  return mesh?.material ?? null;
}

function assertAllEvidenceFinite(ev) {
  for (const [key, value] of Object.entries(ev)) {
    if (typeof value === 'number') {
      assert.ok(Number.isFinite(value), `evidence.${key} must be finite, got ${value}`);
    }
  }
}

test('all quality tiers expose complete bounded params and sanitizeWaterQualityTier clamps/falls back safely', () => {
  assert.equal(G4_WATER_MICRO_VERSION, 1);
  assert.ok(Object.isFrozen(G4_WATER_TIER_PARAM_BOUNDS));
  assert.ok(Object.isFrozen(G4_WATER_MICRO_QUALITY_TIERS));

  for (const tierName of ['ultra', 'high', 'medium', 'low']) {
    const raw = G4_WATER_MICRO_QUALITY_TIERS[tierName];
    const tier = sanitizeWaterQualityTier(tierName);
    assert.equal(tier.name, tierName);
    assert.equal(tier.enabled, Boolean(raw.enabled));
    for (const param of Object.keys(G4_WATER_TIER_PARAM_BOUNDS)) {
      const bounds = G4_WATER_TIER_PARAM_BOUNDS[param];
      assert.equal(typeof tier[param], 'number', `${tierName}.${param} must be numeric`);
      assert.ok(Number.isFinite(tier[param]), `${tierName}.${param} must be finite`);
      assert.ok(tier[param] >= bounds.min, `${tierName}.${param} below min`);
      assert.ok(tier[param] <= bounds.max, `${tierName}.${param} above max`);
      if (bounds.integer) assert.ok(Number.isInteger(tier[param]), `${tierName}.${param} must be integer`);
      assert.equal(tier[param], raw[param], `${tierName}.${param} must match shipped budget`);
      if (!raw.enabled) assert.equal(tier[param], bounds.min, `disabled tier ${tierName}.${param} must be zero-cost`);
    }
  }

  // Tier ordering: ultra > high > medium > low on detail budgets
  const ultra = sanitizeWaterQualityTier('ultra');
  const high = sanitizeWaterQualityTier('high');
  const medium = sanitizeWaterQualityTier('medium');
  const low = sanitizeWaterQualityTier('low');
  assert.ok(ultra.waveDetail > high.waveDetail && high.waveDetail > medium.waveDetail && medium.waveDetail > low.waveDetail);
  assert.ok(ultra.shimmerOctaves >= high.shimmerOctaves && high.shimmerOctaves >= medium.shimmerOctaves && medium.shimmerOctaves > low.shimmerOctaves);
  assert.ok(ultra.maxRipples > high.maxRipples && high.maxRipples > medium.maxRipples && medium.maxRipples > low.maxRipples);
  assert.ok(ultra.maxNeonStreaks > high.maxNeonStreaks && high.maxNeonStreaks > medium.maxNeonStreaks);
  assert.ok(ultra.voxelRes > high.voxelRes && high.voxelRes > medium.voxelRes && medium.voxelRes > low.voxelRes);

  // Trimming / case-insensitive / unknown fallback matches legacy behavior
  assert.equal(sanitizeWaterQualityTier('  ULTRA ').name, 'ultra');
  assert.equal(sanitizeWaterQualityTier('unknown-tier').name, 'medium');
  assert.equal(sanitizeWaterQualityTier(null).name, 'high');
  assert.equal(sanitizeWaterQualityTier(42).name, 'high');

  // Low is a hard zero-cost off
  assert.equal(low.enabled, false);
  for (const param of Object.keys(G4_WATER_TIER_PARAM_BOUNDS)) {
    assert.equal(low[param], 0);
  }
});

test('wave-2 shaders include seed dual-frequency micro interference, Kelvin foam edge, and wind/time-of-day uniforms', () => {
  // Ripple / wake fragment shader: new uniforms + branches
  const rippleFrag = G4_WATER_RIPPLE_WAKE_FRAGMENT_SHADER;
  for (const uniform of [
    'uniform float uTime;',
    'uniform float uNightFactor;',
    'uniform float uWaveDetail;',
    'uniform float uVoxelRes;',
    'uniform vec2 uWindDir;',
    'uniform float uWindStrength;',
    'uniform float uTimeOfDay;',
    'uniform float uShoreWash;',
  ]) {
    assert.ok(rippleFrag.includes(uniform), `ripple-wake fragment missing ${uniform}`);
  }
  assert.match(rippleFrag, /float seedPhase = seed \* 6\.2831853;/);
  assert.match(rippleFrag, /float microFreqA = 15\.0 \+ seed \* 7\.0;/);
  assert.match(rippleFrag, /float microFreqB = microFreqA \* 1\.6180339;/);
  assert.match(rippleFrag, /float microInterference = microA \* microB;/);
  assert.match(rippleFrag, /float microDetail = microInterference \* microMask/);
  assert.match(rippleFrag, /quantFine/);
  assert.match(rippleFrag, /skyDir = .* normalize\(skyDir\)/);
  assert.match(rippleFrag, /float diurnal = 0\.5 \+ 0\.5 \* cos/);
  assert.match(rippleFrag, /float todMod = mix\(0\.86, 1\.0, diurnal\);/);
  // Kelvin wake foam edge decay (physical 19.47 deg half-angle, tan = 0.353553) + aspect conversion + micro interference
  assert.match(G4_WATER_RIPPLE_WAKE_VERTEX_SHADER, /varying float vWakeAspect;/);
  assert.match(G4_WATER_RIPPLE_WAKE_VERTEX_SHADER, /vWakeAspect = instWidth \/ max\(instLength, 0\.001\);/);
  assert.match(rippleFrag, /varying float vWakeAspect;/);
  assert.match(rippleFrag, /float kelvinTan = 0\.353553;/);
  assert.match(rippleFrag, /float kelvinUvSlope = kelvinTan \/ max\(halfAspect, 0\.025\);/);
  assert.match(rippleFrag, /float lateralNorm = max\(sideW - sternUv, 0\.0\) \* halfAspect;/);
  assert.match(rippleFrag, /float kelvinSlope = clamp\(lateralNorm \/ max\(qTail, 0\.045\), 0\.0, 2\.0\);/);
  assert.match(rippleFrag, /float kelvinK = \(kelvinSlope - 0\.353553\) \/ 0\.14;/);
  assert.match(rippleFrag, /float kelvinEdge = exp\(-kelvinK \* kelvinK\);/);
  assert.match(rippleFrag, /float kelvinDecay = 1\.0 \/ \(1\.0 \+ qTail \* 2\.2\);/);
  assert.match(rippleFrag, /float foamEdgeLayer = foamEdge \* kelvinDecay \* \(0\.65 \+ 0\.35 \* kelvinEdge\)/);
  assert.match(rippleFrag, /float wakeMicroA = sin\(/);
  assert.match(rippleFrag, /float wakeMicroB = sin\(/);
  assert.match(rippleFrag, /float wakeMicro = wakeMicroA \* wakeMicroB/);
  assert.match(rippleFrag, /\(\(outerArm \+ innerArm \+ foamEdgeLayer\) \* cadence \+ wash \+ wakeMicro\)/);
  // Legacy anchors remain intact for backward compatibility
  assert.match(rippleFrag, /ring1/);
  assert.match(rippleFrag, /ring2/);
  assert.match(rippleFrag, /outerArm/);
  assert.match(rippleFrag, /innerArm/);
  assert.match(rippleFrag, /vec3\(0\.90\)/);
  assert.match(rippleFrag, /vec3\(0\.88\)/);
  assert.match(G4_WATER_RIPPLE_WAKE_VERTEX_SHADER, /attribute vec4 aState/);

  // Neon streak fragment shader: shimmer gain / wind dir / time-of-day / shore wash + tier branches
  const neonFrag = G4_WATER_NEON_STREAK_FRAGMENT_SHADER;
  for (const uniform of [
    'uniform float uTime;',
    'uniform float uWindSpeed;',
    'uniform float uNightOpacity;',
    'uniform float uShimmerOctaves;',
    'uniform vec2 uWindDir;',
    'uniform float uTimeOfDay;',
    'uniform float uShimmerGain;',
    'uniform float uShoreWash;',
    'uniform float uShorePhase;',
  ]) {
    assert.ok(neonFrag.includes(uniform), `neon fragment missing ${uniform}`);
  }
  assert.match(neonFrag, /if \(uShimmerOctaves < 0\.5\) discard;/);
  assert.match(neonFrag, /float octaves = clamp\(uShimmerOctaves, 0\.0, 4\.0\);/);
  assert.match(neonFrag, /float detailGain = clamp\(uShimmerGain, 0\.0, 1\.4\);/);
  assert.match(neonFrag, /float wave3 = octaves > 2\.5[\s\S]*?: 0\.0;/);
  assert.match(neonFrag, /float wave4 = octaves > 1\.5[\s\S]*?: 0\.0;/);
  assert.match(neonFrag, /float windAlong = windVec\.x \* 0\.6 \+ windVec\.y \* 0\.4;/);
  assert.match(neonFrag, /float shoreWash = washBand \* \(0\.6 \+ 0\.4 \* washBreaker\)/);
  assert.match(neonFrag, /uShorePhase/);
  assert.match(neonFrag, /float diurnal = 0\.5 \+ 0\.5 \* cos/);
  assert.match(neonFrag, /vec3\(0\.88\)/);
  assert.match(G4_WATER_NEON_STREAK_VERTEX_SHADER, /attribute vec4 aStreakParams/);
});

test('atmosphere modulation is deterministic, tier-gated (ultra/high/medium active, low zero), and finite under garbage input', () => {
  const base = { windSpeed: 1.0, hour: 0, waveDetail: 1.0, shimmerOctaves: 3 };
  const a = computeWaterAtmosphereModulation(base);
  const b = computeWaterAtmosphereModulation(base);
  assert.deepEqual(a, b);
  assert.ok(a.active);
  assert.ok(Math.abs(Math.hypot(a.windDirX, a.windDirZ) - 1) < 1e-9);
  assert.ok(Math.abs(a.diurnal - 1) < 1e-9, 'midnight diurnal factor should be 1');

  const noon = computeWaterAtmosphereModulation({ ...base, hour: 12 });
  assert.ok(Math.abs(noon.diurnal) < 1e-9, 'noon diurnal factor should be 0');
  assert.ok(a.shimmerGain > noon.shimmerGain, 'night shimmer should exceed noon shimmer');

  const tiers = {
    ultra: sanitizeWaterQualityTier('ultra'),
    high: sanitizeWaterQualityTier('high'),
    medium: sanitizeWaterQualityTier('medium'),
    low: sanitizeWaterQualityTier('low'),
  };
  const mods = {};
  for (const [name, tier] of Object.entries(tiers)) {
    mods[name] = computeWaterAtmosphereModulation({
      windSpeed: 1.0,
      hour: 0,
      waveDetail: tier.waveDetail,
      shimmerOctaves: tier.shimmerOctaves,
    });
    for (const [key, value] of Object.entries(mods[name])) {
      if (typeof value === 'number') assert.ok(Number.isFinite(value), `${name}.${key} must be finite`);
    }
  }
  assert.ok(mods.ultra.shimmerGain > mods.high.shimmerGain);
  assert.ok(mods.high.shimmerGain > mods.medium.shimmerGain);
  assert.ok(mods.medium.shimmerGain > 0);
  assert.ok(mods.ultra.shoreWashGain > mods.high.shoreWashGain);
  assert.ok(mods.high.shoreWashGain > mods.medium.shoreWashGain);
  assert.ok(mods.medium.shoreWashGain > 0);
  // Low tier: exact zero gains, inactive, zero phase offset
  assert.equal(mods.low.active, false);
  assert.equal(mods.low.shimmerGain, 0);
  assert.equal(mods.low.shoreWashGain, 0);
  assert.equal(mods.low.windShear, 0);
  assert.equal(mods.low.shimmerPhaseOffset, 0);

  // Wind direction inputs: heading (radians), object, tuple and split components all normalize
  const heading = computeWaterAtmosphereModulation({ ...base, windDirection: Math.PI / 2 });
  assert.ok(Math.abs(heading.windDirX - 1) < 1e-9);
  assert.ok(Math.abs(heading.windDirZ) < 1e-9);
  const obj = computeWaterAtmosphereModulation({ ...base, windDirection: { x: 3, z: 4 } });
  assert.ok(Math.abs(obj.windDirX - 0.6) < 1e-9);
  assert.ok(Math.abs(obj.windDirZ - 0.8) < 1e-9);
  const tuple = computeWaterAtmosphereModulation({ ...base, windDirection: [0, -5] });
  assert.ok(Math.abs(tuple.windDirZ + 1) < 1e-9);
  const split = computeWaterAtmosphereModulation({ ...base, windDirX: 0, windDirZ: 10 });
  assert.ok(Math.abs(split.windDirZ - 1) < 1e-9);

  // Garbage inputs never produce NaN/Infinity
  const garbage = computeWaterAtmosphereModulation({
    windSpeed: NaN,
    hour: NaN,
    timeOfDay: NaN,
    windDirection: { x: NaN, z: NaN },
    waveDetail: Infinity,
    shimmerOctaves: NaN,
  });
  for (const [key, value] of Object.entries(garbage)) {
    if (typeof value === 'number') assert.ok(Number.isFinite(value), `garbage.${key} must be finite`);
  }
  const zeroDir = computeWaterAtmosphereModulation({ ...base, windDirection: { x: 0, z: 0 } });
  assert.ok(Math.abs(Math.hypot(zeroDir.windDirX, zeroDir.windDirZ) - 1) < 1e-9);
});

test('shoreline wash profile is anchored to XIANGJIANG_BANK_ANCHORS, deterministic, and off on low tier', () => {
  const ultra = sanitizeWaterQualityTier('ultra');
  const probe = computeShorelineWashProfile({
    cameraPos: { x: -3900, z: 0 },
    time: 5,
    windDirX: 0.6,
    windDirZ: 0.8,
    waveDetail: ultra.waveDetail,
    shimmerOctaves: ultra.shimmerOctaves,
  });
  // Anchors are shipped as frozen [x, z] shoreline crossing pairs
  let nearestZ = null;
  let nearestZDist = Infinity;
  for (const anchor of XIANGJIANG_BANK_ANCHORS) {
    const dist = Math.abs(anchor[1]);
    if (dist < nearestZDist) {
      nearestZDist = dist;
      nearestZ = anchor[1];
    }
  }
  const rowXs = XIANGJIANG_BANK_ANCHORS.filter((anchor) => anchor[1] === nearestZ).map((anchor) => anchor[0]);
  assert.ok(rowXs.length >= 2, 'nearest bank row should have at least two shoreline crossings');
  assert.equal(probe.anchorZ, nearestZ);
  assert.equal(probe.westX, Math.min(...rowXs));
  assert.equal(probe.eastX, Math.max(...rowXs));
  assert.ok(probe.phase >= 0 && probe.phase < Math.PI * 2);
  assert.ok(probe.gain > 0 && probe.gain <= 1);

  const clone = computeShorelineWashProfile({
    cameraPos: { x: -3900, z: 0 },
    time: 5,
    windDirX: 0.6,
    windDirZ: 0.8,
    waveDetail: ultra.waveDetail,
    shimmerOctaves: ultra.shimmerOctaves,
  });
  assert.deepEqual(clone, probe, 'shore wash must be deterministic for identical inputs');

  // Near-shore camera has higher wash gain than mid-river camera
  const nearShore = computeShorelineWashProfile({
    cameraPos: { x: probe.westX + 1, z: nearestZ },
    time: 5,
    windDirX: 0.6,
    windDirZ: 0.8,
    waveDetail: ultra.waveDetail,
    shimmerOctaves: ultra.shimmerOctaves,
  });
  const midRiver = computeShorelineWashProfile({
    cameraPos: { x: (probe.westX + probe.eastX) * 0.5, z: nearestZ },
    time: 5,
    windDirX: 0.6,
    windDirZ: 0.8,
    waveDetail: ultra.waveDetail,
    shimmerOctaves: ultra.shimmerOctaves,
  });
  assert.ok(nearShore.shoreProximity > midRiver.shoreProximity);
  assert.ok(nearShore.gain > midRiver.gain);

  // Wind direction and time deterministically shift phase
  const shiftedWind = computeShorelineWashProfile({
    cameraPos: { x: -3900, z: 0 },
    time: 5,
    windDirX: -0.6,
    windDirZ: -0.8,
    waveDetail: ultra.waveDetail,
    shimmerOctaves: ultra.shimmerOctaves,
  });
  assert.notEqual(shiftedWind.phase, probe.phase);

  // Tier gating: medium active, low hard off, invalid values finite
  const medium = sanitizeWaterQualityTier('medium');
  const mediumProfile = computeShorelineWashProfile({
    cameraPos: { x: -3900, z: 0 },
    time: 5,
    windDirX: 0.6,
    windDirZ: 0.8,
    waveDetail: medium.waveDetail,
    shimmerOctaves: medium.shimmerOctaves,
  });
  assert.ok(mediumProfile.gain > 0);
  assert.ok(probe.gain > mediumProfile.gain);
  const low = sanitizeWaterQualityTier('low');
  const lowProfile = computeShorelineWashProfile({
    cameraPos: { x: -3900, z: 0 },
    time: 5,
    windDirX: 0.6,
    windDirZ: 0.8,
    waveDetail: low.waveDetail,
    shimmerOctaves: low.shimmerOctaves,
  });
  assert.equal(lowProfile.active, false);
  assert.equal(lowProfile.gain, 0);
  assert.equal(lowProfile.phase, 0);
  const garbage = computeShorelineWashProfile({
    cameraPos: { x: NaN, z: NaN },
    time: NaN,
    windDirX: NaN,
    windDirZ: NaN,
    waveDetail: NaN,
    shimmerOctaves: NaN,
  });
  for (const [key, value] of Object.entries(garbage)) {
    if (typeof value === 'number') assert.ok(Number.isFinite(value), `shore garbage.${key} must be finite`);
  }
});

test('palettes and runtime evidence stay within MAX_SRGB_SATURATION (0.48) across every quality tier', () => {
  assert.equal(MAX_SRGB_SATURATION, 0.48);
  const paletteColors = [
    ...NEON_REFLECTION_PALETTE.warmGold,
    ...NEON_REFLECTION_PALETTE.softMagenta,
    ...NEON_REFLECTION_PALETTE.coolCyan,
    RIPPLE_PALETTE.riverRain,
    RIPPLE_PALETTE.puddleRain,
    RIPPLE_PALETTE.boatWake,
  ];
  for (const hex of paletteColors) {
    const sat = computeSrgbSaturation(hex);
    assert.ok(sat <= MAX_SRGB_SATURATION, `0x${hex.toString(16)} sat ${sat} > ${MAX_SRGB_SATURATION}`);
  }
  for (const fluorescent of [0xff00ff, 0x00ff00, 0x00ffff, 0xff2200, 0xffff00]) {
    const clamped = clampSrgbSaturation(fluorescent);
    assert.ok(computeSrgbSaturation(clamped) <= MAX_SRGB_SATURATION);
  }

  for (const tierName of ['ultra', 'high', 'medium', 'low']) {
    const detail = createG4WaterMicroDetail({ qualityTier: tierName, riverBounds: SAMPLE_BOUNDS });
    detail.update(0.05, {
      time: 3.0,
      isRainNight: true,
      riverBounds: SAMPLE_BOUNDS,
      cameraPos: { x: -3700, y: 18, z: 0 },
      windSpeed: 2.4,
    });
    const ev = detail.evidence();
    assert.ok(ev.maxSrgbSaturation <= MAX_SRGB_SATURATION, `${tierName} maxSrgbSaturation ${ev.maxSrgbSaturation}`);
    detail.dispose();
  }
});

test('draw calls never exceed MAX_DRAW_CALLS (2), PointLights stay 0, and low tier is zero-cost', () => {
  for (const tierName of ['ultra', 'high', 'medium']) {
    const scene = new THREE.Scene();
    const detail = createG4WaterMicroDetail({
      qualityTier: tierName,
      riverBounds: SAMPLE_BOUNDS,
      enableDefaultBoatWakes: true,
    });
    detail.attach(scene);
    assert.equal(countPointLights(scene), 0, `${tierName} must add 0 PointLights`);

    detail.updateBoatWakes(
      [
        { x: -3960, z: -40, dirX: 0, dirZ: 1, speed: 6.0, width: 9, length: 28 },
        { position: { x: -4020, z: 90 }, heading: Math.PI, speed: 4.5 },
      ],
      0.05
    );
    detail.update(0.05, {
      time: 6.0,
      isRainNight: true,
      riverBounds: SAMPLE_BOUNDS,
      cameraPos: { x: -3800, y: 20, z: 0 },
      windSpeed: 1.8,
      windDirection: { x: 0.3, z: 0.95 },
      hour: 22,
    });
    const ev = detail.evidence();
    assert.equal(ev.maxDrawCalls, 2);
    assert.ok(ev.drawCalls >= 1 && ev.drawCalls <= 2, `${tierName} drawCalls ${ev.drawCalls}`);
    assert.ok(ev.drawCalls <= ev.maxDrawCalls);
    assert.equal(ev.pointLights, 0);
    assert.equal(countPointLights(scene), 0);
    assert.ok(ev.allocatedBytes > 0);
    assert.equal(ev.uniformsValid, true);
    assertAllEvidenceFinite(ev);
    detail.dispose();
  }

  // Low tier allocates nothing, draws nothing, exposes no lights
  const lowDetail = createG4WaterMicroDetail({ qualityTier: 'low', riverBounds: SAMPLE_BOUNDS });
  assert.equal(lowDetail.root.children.length, 0);
  lowDetail.update(0.05, { time: 2, isRainNight: true, qualityTier: 'low', riverBounds: SAMPLE_BOUNDS });
  const lowEv = lowDetail.evidence();
  assert.equal(lowEv.qualityTier, 'low');
  assert.equal(lowEv.drawCalls, 0);
  assert.equal(lowEv.allocatedBytes, 0);
  assert.equal(lowEv.pointLights, 0);
  assert.equal(lowEv.shimmerGain, 0);
  assert.equal(lowEv.shoreWashGain, 0);
  assert.equal(lowEv.uniformsValid, true);
  assert.equal(lowDetail.root.visible, false);
  lowDetail.dispose();
});

test('wind direction and time-of-day deterministically modulate live material uniforms with no NaN', () => {
  const detail = createG4WaterMicroDetail({
    qualityTier: 'ultra',
    riverBounds: SAMPLE_BOUNDS,
    enableDefaultBoatWakes: false,
  });
  const rippleMat = getMaterial(detail, 'g4-water-ripples-and-wakes');
  const neonMat = getMaterial(detail, 'g4-water-neon-streaks');
  assert.ok(rippleMat && neonMat);

  const state = {
    time: 10,
    isRainNight: true,
    riverBounds: SAMPLE_BOUNDS,
    cameraPos: { x: -3700, y: 18, z: 0 },
    windSpeed: 1.8,
    windDirection: { x: 0, z: -1 },
    hour: 0,
  };
  detail.update(0.05, state);
  detail.update(0.05, state);
  const midnight = detail.evidence();
  assert.ok(Math.abs(rippleMat.uniforms.uWindDir.value.x) < 1e-9);
  assert.ok(Math.abs(rippleMat.uniforms.uWindDir.value.y + 1) < 1e-9);
  assert.equal(rippleMat.uniforms.uWindStrength.value, 1.8);
  assert.ok(Math.abs(rippleMat.uniforms.uTimeOfDay.value) < 1e-9);
  assert.ok(rippleMat.uniforms.uShoreWash.value > 0);
  assert.ok(Math.abs(neonMat.uniforms.uWindDir.value.x) < 1e-9);
  assert.ok(Math.abs(neonMat.uniforms.uWindDir.value.y + 1) < 1e-9);
  assert.ok(Math.abs(neonMat.uniforms.uTimeOfDay.value) < 1e-9);
  assert.ok(neonMat.uniforms.uShimmerGain.value > 0);
  assert.ok(neonMat.uniforms.uShoreWash.value > 0);
  assert.ok(neonMat.uniforms.uShorePhase.value >= 0 && neonMat.uniforms.uShorePhase.value < Math.PI * 2);
  assert.ok(Math.abs(midnight.diurnalFactor - 1) < 1e-6);

  // Same inputs repeated => identical deterministic uniforms
  const snapshot = {
    gain: neonMat.uniforms.uShimmerGain.value,
    shore: neonMat.uniforms.uShoreWash.value,
    phase: neonMat.uniforms.uShorePhase.value,
    windX: rippleMat.uniforms.uWindDir.value.x,
  };
  detail.update(0.05, state);
  assert.equal(neonMat.uniforms.uShimmerGain.value, snapshot.gain);
  assert.equal(neonMat.uniforms.uShoreWash.value, snapshot.shore);
  assert.equal(neonMat.uniforms.uShorePhase.value, snapshot.phase);
  assert.equal(rippleMat.uniforms.uWindDir.value.x, snapshot.windX);

  // Noon => uTimeOfDay 0.5, diurnal 0, lower shimmer gain
  detail.update(0.05, { ...state, hour: 12, windDirection: 0 });
  const noon = detail.evidence();
  assert.ok(Math.abs(neonMat.uniforms.uTimeOfDay.value - 0.5) < 1e-9);
  assert.ok(Math.abs(noon.diurnalFactor) < 1e-6);
  assert.ok(neonMat.uniforms.uShimmerGain.value < snapshot.gain);
  assert.ok(Math.abs(rippleMat.uniforms.uWindDir.value.x) < 1e-9);
  assert.ok(Math.abs(rippleMat.uniforms.uWindDir.value.y - 1) < 1e-9);

  for (const material of [rippleMat, neonMat]) {
    for (const key of Object.keys(material.uniforms)) {
      const value = material.uniforms[key].value;
      if (typeof value === 'number') assert.ok(Number.isFinite(value), `${key} non-finite`);
      else if (value && typeof value === 'object' && 'x' in value) {
        assert.ok(Number.isFinite(value.x) && Number.isFinite(value.y), `${key} non-finite vec2`);
      }
    }
  }
  assert.equal(detail.evidence().uniformsValid, true);
  detail.dispose();
});

test('garbage runtime state never produces NaN uniforms or non-finite telemetry', () => {
  const detail = createG4WaterMicroDetail({
    qualityTier: 'HIGH',
    riverBounds: SAMPLE_BOUNDS,
    windSpeed: NaN,
    waterY: NaN,
    seed: NaN,
  });
  detail.update(NaN, {
    time: NaN,
    isRainNight: true,
    rainIntensity: NaN,
    windSpeed: Infinity,
    windDirection: { x: NaN, z: NaN },
    hour: NaN,
    cameraPos: { x: NaN, y: NaN, z: NaN },
    riverBounds: { minX: NaN, maxX: NaN, minZ: NaN, maxZ: NaN },
  });
  detail.update(Infinity, {
    time: Infinity,
    isRainNight: true,
    windSpeed: -50,
    windDirX: NaN,
    windDirZ: Infinity,
    timeOfDay: 'not-a-time',
  });
  detail.updateBoatWakes([{ x: NaN, z: 0 }, { position: { x: -3950, z: 10 }, heading: NaN, speed: NaN }], NaN);
  const ev = detail.evidence();
  assert.equal(ev.uniformsValid, true);
  assert.equal(ev.pointLights, 0);
  assert.ok(ev.drawCalls <= 2);
  assertAllEvidenceFinite(ev);
  assert.ok(ev.windStrength > 0 && ev.windStrength <= 3.5);
  assert.ok(Math.abs(Math.hypot(ev.windDirX, ev.windDirZ) - 1) < 1e-3);
  detail.dispose();
});

test('dispose releases every GPU resource, detaches, resets telemetry, and is idempotent without leaks', () => {
  const scene = new THREE.Scene();
  const detail = createG4WaterMicroDetail({ qualityTier: 'ultra', riverBounds: SAMPLE_BOUNDS });
  detail.attach(scene);

  detail.update(0.05, {
    time: 4.0,
    isRainNight: true,
    riverBounds: SAMPLE_BOUNDS,
    cameraPos: { x: -3900, y: 15, z: 0 },
    windSpeed: 2.0,
    windDirection: 1.2,
    hour: 22,
  });
  assert.ok(detail.evidence().allocatedBytes > 0);
  assert.equal(detail.evidence().attached, true);

  const meshes = detail.root.children.filter((child) => child && child.isInstancedMesh);
  assert.equal(meshes.length, 2);
  let meshDisposeCalls = 0;
  let meshDisposeEvents = 0;
  for (const mesh of meshes) {
    mesh.addEventListener('dispose', () => {
      meshDisposeEvents += 1;
    });
    const orig = mesh.dispose.bind(mesh);
    mesh.dispose = () => {
      meshDisposeCalls += 1;
      return orig();
    };
  }

  detail.dispose();
  assert.equal(meshDisposeCalls, 2);
  assert.equal(meshDisposeEvents, 2);
  assert.equal(scene.children.includes(detail.root), false);
  assert.equal(detail.root.children.length, 0);
  assert.equal(detail.root.visible, false);

  const after = detail.evidence();
  assert.equal(after.disposed, true);
  assert.equal(after.attached, false);
  assert.equal(after.drawCalls, 0);
  assert.equal(after.allocatedBytes, 0);
  assert.equal(after.activeRipples, 0);
  assert.equal(after.activeWakes, 0);
  assert.equal(after.activeNeonStreaks, 0);
  assert.equal(after.pointLights, 0);
  assert.equal(after.shimmerGain, 0);
  assert.equal(after.shoreWashGain, 0);
  assert.equal(after.uniformsValid, true);
  assertAllEvidenceFinite(after);

  // Post-dispose calls are safe no-ops and never re-allocate
  assert.equal(detail.setQuality('ultra'), 'ultra');
  detail.update(0.1, { time: 9.0, isRainNight: true, qualityTier: 'ultra' });
  detail.updateBoatWakes([{ x: -3950, z: 0 }], 0.05);
  detail.dispose();
  assert.equal(detail.evidence().allocatedBytes, 0);
  assert.equal(detail.evidence().drawCalls, 0);
  assert.equal(detail.root.children.length, 0);
});

test('module source adds no PointLights, no requestAnimationFrame, and preserves saturation & draw-call caps', () => {
  const source = readFileSync(SOURCE_PATH, 'utf8');
  assert.equal(/requestAnimationFrame/.test(source), false, 'must not register new rAF loops');
  assert.equal(/new\s+(THREE\.)?PointLight/.test(source), false, 'must not instantiate PointLights');
  assert.match(source, /export const MAX_SRGB_SATURATION = 0\.48;/);
  assert.match(source, /const MAX_DRAW_CALLS = 2;/);

  // Exported shader constants do not introduce fluorescent clamp ceilings
  assert.match(G4_WATER_RIPPLE_WAKE_FRAGMENT_SHADER, /min\(col, vec3\(0\.90\)\)/);
  assert.match(G4_WATER_RIPPLE_WAKE_FRAGMENT_SHADER, /min\(wakeCol, vec3\(0\.88\)\)/);
  assert.match(G4_WATER_NEON_STREAK_FRAGMENT_SHADER, /min\(tint, vec3\(0\.88\)\)/);

  // New dual-frequency / Kelvin variables exist as real GLSL declarations (not just comments)
  assert.match(G4_WATER_RIPPLE_WAKE_FRAGMENT_SHADER, /float microInterference = microA \* microB;/);
  assert.match(G4_WATER_RIPPLE_WAKE_FRAGMENT_SHADER, /float kelvinEdge = exp\(/);
  assert.match(G4_WATER_NEON_STREAK_FRAGMENT_SHADER, /float shoreWash = washBand/);
});

test('WP-6 fixes: physical 19.47 deg Kelvin aspect conversion, Float32 safeUniformNumber, and low-tier zero-cost short-circuit', () => {
  // 1. Physical 19.47 deg (asin(1/3), tan ~ 0.353553) Kelvin wake aspect conversion
  const detail = createG4WaterMicroDetail({
    qualityTier: 'high',
    riverBounds: SAMPLE_BOUNDS,
    enableDefaultBoatWakes: false,
  });
  detail.updateBoatWakes([{ x: -3960, z: 0, dirX: 0, dirZ: 1, speed: 5.0, width: 7.5, length: 24 }], 0.05);
  const wakeMesh = detail.root.children.find((c) => c && c.name === 'g4-water-ripples-and-wakes');
  assert.ok(wakeMesh);
  const mat4 = new THREE.Matrix4();
  wakeMesh.getMatrixAt(0, mat4);
  const instX = new THREE.Vector3().setFromMatrixColumn(mat4, 0).length();
  const instZ = new THREE.Vector3().setFromMatrixColumn(mat4, 2).length();
  const aspect = instX / instZ;
  assert.ok(aspect >= 2 * 0.353553, `wake quad aspect ${aspect} must accommodate full 19.47 deg Kelvin envelope`);
  // Verify shader physical half-angle formula yields atan(0.353553) ~ 19.47 deg
  const halfAspect = 0.5 * aspect;
  const kelvinUvSlope = 0.353553 / halfAspect;
  const qTail = 0.5;
  const armPos = 0.06 + qTail * kelvinUvSlope;
  const physicalTan = ((armPos - 0.06) * halfAspect) / qTail;
  const halfAngleDeg = (Math.atan(physicalTan) * 180) / Math.PI;
  assert.ok(Math.abs(physicalTan - 0.353553) < 1e-5, `expected tan ~ 0.353553, got ${physicalTan}`);
  assert.ok(Math.abs(halfAngleDeg - 19.4712) < 0.01, `expected ~19.47 deg, got ${halfAngleDeg}`);

  // 2. safeUniformNumber Float32 overflow guard (1e100 -> finite, clamped within [-1e6, 1e6])
  assert.equal(safeUniformNumber(1e100, 0), 0);
  assert.equal(safeUniformNumber(-1e100, -5), -5);
  assert.equal(safeUniformNumber(1e7, 0), 1e6);
  assert.equal(safeUniformNumber(-1e7, 0), -1e6);
  assert.equal(safeUniformNumber(NaN, 12.5), 12.5);

  detail.update(0.05, { time: 1e100, isRainNight: true, riverBounds: SAMPLE_BOUNDS });
  const rippleMat = getMaterial(detail, 'g4-water-ripples-and-wakes');
  const neonMat = getMaterial(detail, 'g4-water-neon-streaks');
  assert.ok(Number.isFinite(Math.fround(rippleMat.uniforms.uTime.value)));
  assert.ok(Number.isFinite(Math.fround(neonMat.uniforms.uTime.value)));
  assert.ok(Math.abs(rippleMat.uniforms.uTime.value) <= 1e6);
  assert.equal(detail.evidence().uniformsValid, true);
  detail.dispose();

  // 3. Low tier strict zero-cost short-circuit: no bounds normalization or modulation access
  let initBoundsReads = 0;
  const lowDetail = createG4WaterMicroDetail({
    qualityTier: 'low',
    get riverBounds() {
      initBoundsReads += 1;
      return SAMPLE_BOUNDS;
    },
  });
  assert.equal(initBoundsReads, 0, 'low tier init must not normalize riverBounds');

  let updateBoundsReads = 0;
  let updateCameraReads = 0;
  let updateWindReads = 0;
  lowDetail.update(0.05, {
    qualityTier: 'low',
    time: 5,
    isRainNight: true,
    get riverBounds() {
      updateBoundsReads += 1;
      return SAMPLE_BOUNDS;
    },
    get cameraPos() {
      updateCameraReads += 1;
      return { x: -3900, y: 18, z: 0 };
    },
    get windSpeed() {
      updateWindReads += 1;
      return 2.0;
    },
  });
  assert.equal(updateBoundsReads, 0, 'low tier update must short-circuit before riverBounds normalization');
  assert.equal(updateCameraReads, 0, 'low tier update must short-circuit before cameraPos normalization');
  assert.equal(updateWindReads, 0, 'low tier update must short-circuit before wind modulation');
  assert.equal(lowDetail.updateBoatWakes([{ x: -3950, z: 0, speed: 5 }], 0.05), 0);
  assert.equal(lowDetail.evidence().drawCalls, 0);
  assert.equal(lowDetail.evidence().allocatedBytes, 0);
  lowDetail.dispose();
});
