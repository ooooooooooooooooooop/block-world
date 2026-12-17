import * as THREE from 'three';
import { XIANGJIANG_BANK_ANCHORS } from './city-water.mjs';

export const G4_WATER_MICRO_VERSION = 1;
export const MAX_SRGB_SATURATION = 0.48;
const SAFE_SRGB_SATURATION = 0.44;
const DEFAULT_SEED = 20261217;
const DEFAULT_WATER_Y = 0.06;
const MAX_DRAW_CALLS = 2;
const NOOP_RAYCAST = () => {};

// Boundary validation table for every quality-tier parameter (guards against NaN / out-of-range tiers).
const TIER_PARAM_BOUNDS = Object.freeze({
  maxRipples: Object.freeze({ min: 0, max: 512, integer: true }),
  maxBoatWakes: Object.freeze({ min: 0, max: 64, integer: true }),
  maxNeonStreaks: Object.freeze({ min: 0, max: 512, integer: true }),
  rippleSpawnRate: Object.freeze({ min: 0, max: 200, integer: false }),
  waveDetail: Object.freeze({ min: 0, max: 1, integer: false }),
  shimmerOctaves: Object.freeze({ min: 0, max: 4, integer: true }),
  puddleWeight: Object.freeze({ min: 0, max: 1, integer: false }),
  voxelRes: Object.freeze({ min: 0, max: 64, integer: true }),
});
export const G4_WATER_TIER_PARAM_BOUNDS = TIER_PARAM_BOUNDS;

const ZERO_ATMOSPHERE = Object.freeze({
  hour: 0,
  phase01: 0,
  diurnal: 0,
  active: false,
  windDirX: 1,
  windDirZ: 0,
  windStrength: 0,
  windNorm: 0,
  windAlong: 0,
  windShear: 0,
  shimmerGain: 0,
  shoreWashGain: 0,
  shimmerPhaseOffset: 0,
});

const ZERO_SHORE_WASH = Object.freeze({
  active: false,
  gain: 0,
  phase: 0,
  anchorZ: 0,
  westX: 0,
  eastX: 0,
  shoreProximity: 0,
  windAlong: 0,
});

function clampFinite(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

// XIANGJIANG_BANK_ANCHORS exports frozen [x, z] shoreline crossing pairs.
// Group them into per-Z rows so shoreline sampling and wash phase share one bank reference.
const XIANGJIANG_BANK_ROWS = (() => {
  const byZ = new Map();
  for (let i = 0; i < XIANGJIANG_BANK_ANCHORS.length; i += 1) {
    const anchor = XIANGJIANG_BANK_ANCHORS[i];
    if (!Array.isArray(anchor) || anchor.length < 2) continue;
    const x = anchor[0];
    const z = anchor[1];
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    let row = byZ.get(z);
    if (!row) {
      row = { z, minX: x, maxX: x };
      byZ.set(z, row);
    } else {
      if (x < row.minX) row.minX = x;
      if (x > row.maxX) row.maxX = x;
    }
  }
  return Object.freeze(
    [...byZ.values()]
      .sort((a, b) => a.z - b.z)
      .map((row) => Object.freeze(row))
  );
})();

function findNearestBankRow(z) {
  const target = Number.isFinite(z) ? z : 0;
  if (XIANGJIANG_BANK_ROWS.length === 0) {
    return { z: target, minX: -120, maxX: 120 };
  }
  let best = XIANGJIANG_BANK_ROWS[0];
  let bestDist = Math.abs(best.z - target);
  for (let i = 1; i < XIANGJIANG_BANK_ROWS.length; i += 1) {
    const row = XIANGJIANG_BANK_ROWS[i];
    const dist = Math.abs(row.z - target);
    if (dist < bestDist) {
      bestDist = dist;
      best = row;
    }
  }
  return best;
}

const SAFE_UNIFORM_ABS_MAX = 1e6;

export function safeUniformNumber(value, fallback = 0) {
  const safeFallback =
    typeof fallback === 'number' && Number.isFinite(fallback) && Number.isFinite(Math.fround(fallback))
      ? THREE.MathUtils.clamp(fallback, -SAFE_UNIFORM_ABS_MAX, SAFE_UNIFORM_ABS_MAX)
      : 0;
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isFinite(Math.fround(value))) {
    return safeFallback;
  }
  return THREE.MathUtils.clamp(value, -SAFE_UNIFORM_ABS_MAX, SAFE_UNIFORM_ABS_MAX);
}

// Elegant, low-saturation Changsha Wuyi / Xiangjiang night reflection palette.
// Every color is constrained strictly below MAX_SRGB_SATURATION (0.48) — no neon/fluorescent blow-out.
export const NEON_REFLECTION_PALETTE = Object.freeze({
  warmGold: Object.freeze([0xc9b086, 0xd1b990, 0xbfa078]),
  softMagenta: Object.freeze([0xc28e9f, 0xb88498, 0xc799a8]),
  coolCyan: Object.freeze([0x7ea9bd, 0x8ab3c4, 0x7399b0]),
});

export const RIPPLE_PALETTE = Object.freeze({
  riverRain: 0xa8bcc9,
  puddleRain: 0xc2b8a8,
  boatWake: 0xb4c6cc,
});

export const G4_WATER_MICRO_QUALITY_TIERS = Object.freeze({
  ultra: Object.freeze({
    enabled: true,
    maxRipples: 160,
    maxBoatWakes: 12,
    maxNeonStreaks: 144,
    rippleSpawnRate: 48,
    waveDetail: 1.0,
    shimmerOctaves: 3,
    puddleWeight: 1.0,
    voxelRes: 24,
  }),
  high: Object.freeze({
    enabled: true,
    maxRipples: 112,
    maxBoatWakes: 10,
    maxNeonStreaks: 96,
    rippleSpawnRate: 34,
    waveDetail: 0.85,
    shimmerOctaves: 3,
    puddleWeight: 0.85,
    voxelRes: 20,
  }),
  medium: Object.freeze({
    enabled: true,
    maxRipples: 64,
    maxBoatWakes: 6,
    maxNeonStreaks: 56,
    rippleSpawnRate: 20,
    waveDetail: 0.65,
    shimmerOctaves: 2,
    puddleWeight: 0.6,
    voxelRes: 16,
  }),
  low: Object.freeze({
    enabled: false,
    maxRipples: 0,
    maxBoatWakes: 0,
    maxNeonStreaks: 0,
    rippleSpawnRate: 0,
    waveDetail: 0,
    shimmerOctaves: 0,
    puddleWeight: 0,
    voxelRes: 0,
  }),
});

// WP-A7: day-time wind ripple layer + water glint linkage parameters.
// The night neon reflection path (ripple/wake + neon streak shaders below) is intentionally untouched;
// these parameters only describe the daylight wind-ripple normal layer consumed by water-glint.mjs.
const DAY_WIND_WAVELENGTHS = Object.freeze([2.6, 1.1, 0.42]);

export const G4_WATER_DAY_PARAMS = Object.freeze({
  version: 1,
  windLayersMax: 3,
  windWavelengths: DAY_WIND_WAVELENGTHS,
  windWavelengthMin: 0.4,
  windWavelengthMax: 3.0,
  windAmplitudeBase: 0.35,
  windAmplitudePerSpeed: 0.32,
  windAmplitudeMin: 0.35,
  windAmplitudeMax: 1.45,
  windSpeedMin: 0.15,
  windSpeedMax: 3.5,
  glintRoughness: 0.085,
  glintSunElevationMinDeg: 3.0,
  glintSunElevationFullDeg: 7.0,
  sparkleCellMeters: 0.14,
  sparklePixelRange: Object.freeze([1.0, 2.0]),
  byTier: Object.freeze({
    ultra: Object.freeze({ windLayers: 3, windDetail: 1.0, glintEnabled: true }),
    high: Object.freeze({ windLayers: 3, windDetail: 0.85, glintEnabled: true }),
    medium: Object.freeze({ windLayers: 2, windDetail: 0.65, glintEnabled: true }),
    low: Object.freeze({ windLayers: 0, windDetail: 0, glintEnabled: false }),
  }),
});

// Deterministic daylight wind-ripple amplitude derived from wind speed and quality tier.
// Low tier resolves to exact zeros (zero-cost off).
export function computeDayWindLayer(input = {}) {
  const opts = input ?? {};
  const rawTier = typeof opts.qualityTier === 'string' ? opts.qualityTier.trim().toLowerCase() : 'high';
  const tierName = Object.hasOwn(G4_WATER_DAY_PARAMS.byTier, rawTier) ? rawTier : 'high';
  const tier = G4_WATER_DAY_PARAMS.byTier[tierName];
  const windSpeed = clampFinite(opts.windSpeed, 0, G4_WATER_DAY_PARAMS.windSpeedMax, 1.0);
  const active = Boolean(tier.glintEnabled && tier.windLayers > 0);
  const windAmplitude = active
    ? clampFinite(
        G4_WATER_DAY_PARAMS.windAmplitudeBase + G4_WATER_DAY_PARAMS.windAmplitudePerSpeed * windSpeed,
        G4_WATER_DAY_PARAMS.windAmplitudeMin,
        G4_WATER_DAY_PARAMS.windAmplitudeMax,
        G4_WATER_DAY_PARAMS.windAmplitudeMin
      )
    : 0;
  return {
    active,
    tier: tierName,
    windLayers: active ? tier.windLayers : 0,
    windDetail: active ? tier.windDetail : 0,
    windSpeed,
    windAmplitude,
    wavelengths: active ? DAY_WIND_WAVELENGTHS.slice(0, tier.windLayers) : [],
    glintEnabled: active,
  };
}

export const G4_WATER_RIPPLE_WAKE_VERTEX_SHADER = /* glsl */`
attribute vec4 aState;
attribute vec3 aColor;

varying vec2 vUv;
varying vec4 vState;
varying vec3 vColor;
varying float vWakeAspect;

void main() {
  vUv = uv;
  vState = aState;
  vColor = aColor;
  float instWidth = length(vec3(instanceMatrix[0][0], instanceMatrix[0][1], instanceMatrix[0][2]));
  float instLength = length(vec3(instanceMatrix[2][0], instanceMatrix[2][1], instanceMatrix[2][2]));
  vWakeAspect = instWidth / max(instLength, 0.001);
  vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

export const G4_WATER_RIPPLE_WAKE_FRAGMENT_SHADER = /* glsl */`
uniform float uTime;
uniform float uNightFactor;
uniform float uWaveDetail;
uniform float uVoxelRes;
uniform vec2 uWindDir;
uniform float uWindStrength;
uniform float uTimeOfDay;
uniform float uShoreWash;

varying vec2 vUv;
varying vec4 vState;
varying vec3 vColor;
varying float vWakeAspect;

void main() {
  float age = clamp(vState.x, 0.0, 1.0);
  float kind = vState.y;
  float seed = vState.z;
  float intensity = clamp(vState.w, 0.0, 1.0);

  if (intensity <= 0.001) discard;

  float seedPhase = seed * 6.2831853;
  float detail = clamp(uWaveDetail, 0.0, 1.0);
  vec2 windVec = length(uWindDir) > 0.0001 ? normalize(uWindDir) : vec2(0.55, 0.83);
  float windAmt = clamp(uWindStrength, 0.0, 2.0);
  // Diurnal factor: 1.0 at midnight -> 0.0 at noon (deterministic from uTimeOfDay phase)
  float diurnal = 0.5 + 0.5 * cos(clamp(uTimeOfDay, 0.0, 1.0) * 6.2831853);
  float todMod = mix(0.86, 1.0, diurnal);

  if (kind < 0.5) {
    // Raindrop multi-wave voxelized concentric ripple rings
    vec2 centered = vUv * 2.0 - 1.0;
    float res = max(uVoxelRes, 8.0);
    vec2 quant = (floor(centered * res) + 0.5) / res;
    vec2 p = mix(centered, quant, 0.58);
    float dist = length(p);
    if (dist > 0.98) discard;

    // Finer voxel grid for blocky layered micro-ripple interference
    vec2 quantFine = (floor(centered * res * 2.0) + 0.5) / (res * 2.0);
    vec2 pFine = mix(centered, quantFine, 0.42);
    float distFine = length(pFine);

    // Ease-out radial expansion for primary and trailing secondary wave
    float ease1 = 1.0 - (1.0 - age) * (1.0 - age);
    float r1 = mix(0.08, 0.88, ease1);
    float w1 = mix(0.065, 0.042, age);
    float k1 = (dist - r1) / max(w1, 0.015);
    float ring1 = exp(-k1 * k1);

    float age2 = clamp((age - 0.22) / 0.78, 0.0, 1.0);
    float ease2 = 1.0 - (1.0 - age2) * (1.0 - age2);
    float r2 = mix(0.06, 0.72, ease2);
    float k2 = (dist - r2) / 0.048;
    float ring2 = step(0.22, age) * exp(-k2 * k2) * 0.62 * detail;

    // Seed-driven dual-frequency micro-ripple interference on the fine voxel grid
    float microFreqA = 15.0 + seed * 7.0;
    float microFreqB = microFreqA * 1.6180339;
    float microA = sin((distFine - r1 * 0.82) * microFreqA - uTime * 6.2 + seedPhase);
    float microB = sin((distFine - r2 * 0.55) * microFreqB + uTime * 4.15 - seedPhase * 1.7);
    float microInterference = microA * microB;
    float mk1 = (dist - r1) / 0.24;
    float mk2 = (dist - r2) / 0.18;
    float microMask = clamp(exp(-mk1 * mk1) + exp(-mk2 * mk2) * step(0.22, age) * 0.55, 0.0, 1.0);
    float microDetail = microInterference * microMask * 0.24 * detail;

    // Subtle droplet impact crown sparkle at early lifetime
    float impact = (1.0 - smoothstep(0.0, 0.18, age)) * exp(-dist * dist * 42.0) * 0.75;

    // Directional rain-night sky specular accent steered deterministically by wind direction
    vec2 dir = dist > 0.001 ? p / dist : vec2(0.0, 1.0);
    vec2 skyDir = vec2(0.55, 0.83) + windVec * (0.35 * windAmt);
    skyDir = length(skyDir) > 0.0001 ? normalize(skyDir) : vec2(0.55, 0.83);
    float crestSpec = 0.72 + 0.28 * clamp(dot(dir, skyDir), -1.0, 1.0);

    float lifeFade = smoothstep(0.0, 0.12, age) * (1.0 - smoothstep(0.55, 1.0, age));
    float ringEnergy = clamp(ring1 + ring2 + microDetail * 0.6, 0.0, 1.0);
    float washPulse = 1.0 + 0.06 * clamp(uShoreWash, 0.0, 1.0) * sin(uTime * 1.7 + seedPhase);
    float alpha = clamp(ringEnergy * lifeFade * washPulse + impact * (0.85 + 0.15 * detail), 0.0, 1.0) * intensity * 0.72;
    if (alpha < 0.015) discard;

    vec3 col = vColor * crestSpec * mix(0.92, 0.78, uNightFactor) * todMod;
    gl_FragColor = vec4(min(col, vec3(0.90)), alpha);
  } else {
    // Boat V-shaped Kelvin wake ripples (vUv.y: 0 at stern -> 1 trailing behind)
    float tail = clamp(vUv.y, 0.0, 1.0);
    float side = abs(vUv.x * 2.0 - 1.0);

    // Physical metric aspect conversion: wake width / length so 19.47 deg (tan = 0.353553) is exact
    float aspect = max(vWakeAspect, 0.05);
    float halfAspect = 0.5 * aspect;
    float kelvinTan = 0.353553;
    float kelvinUvSlope = kelvinTan / max(halfAspect, 0.025);
    float sternUv = 0.06;

    // Subtle voxel step along wake arms for miniature consistency
    float res = max(uVoxelRes, 8.0);
    float qTail = mix(tail, (floor(tail * res) + 0.5) / res, 0.35);
    // Lateral wind shear skims the trailing limbs of the wake
    float sideW = clamp(side - windVec.x * 0.08 * windAmt * qTail, 0.0, 1.4);
    float armPos = min(0.90, sternUv + qTail * kelvinUvSlope);
    float armWidth = 0.065 + qTail * 0.075;
    float ok1 = (sideW - armPos) / armWidth;
    float outerArm = exp(-ok1 * ok1);

    // Inner secondary divergent wave arm
    float innerPos = min(0.72, sternUv * 0.5 + qTail * (kelvinUvSlope * 0.60));
    float ik1 = (sideW - innerPos) / (armWidth * 0.85);
    float innerArm = exp(-ik1 * ik1) * 0.45 * detail;

    // Kelvin-angle foam edge decay (19.47 deg half-angle, tan = 0.353553) along the trailing foam rim
    float lateralNorm = max(sideW - sternUv, 0.0) * halfAspect;
    float kelvinSlope = clamp(lateralNorm / max(qTail, 0.045), 0.0, 2.0);
    float kelvinK = (kelvinSlope - 0.353553) / 0.14;
    float kelvinEdge = exp(-kelvinK * kelvinK);
    float kelvinDecay = 1.0 / (1.0 + qTail * 2.2);
    float foamK = (sideW - armPos) / max(armWidth * 0.52, 0.02);
    float foamEdge = exp(-foamK * foamK);
    float foamCadence = 0.55 + 0.45 * sin(seed * 17.0 + qTail * 27.0 - uTime * 2.9 + sideW * 9.0);
    float foamEdgeLayer = foamEdge * kelvinDecay * (0.65 + 0.35 * kelvinEdge) * foamCadence * 0.52 * detail;

    // Seed-driven dual-frequency micro interference inside the wake wash
    float wakeMicroA = sin(qTail * 44.0 - uTime * 5.2 + seed * 12.0 + sideW * 7.0);
    float wakeMicroB = sin(qTail * 27.0 + uTime * 3.4 - seed * 9.0 - sideW * 15.0);
    float wakeMicro = wakeMicroA * wakeMicroB * 0.14 * detail * smoothstep(0.02, 0.18, qTail);

    // Animated foam cadence sliding down the wake (wind-modulated flow speed)
    float wakeFlow = uTime * 3.8 * (0.72 + 0.28 * windAmt);
    float phase = qTail * 18.0 - wakeFlow + seedPhase;
    float cadence = 0.62 + 0.38 * cos(phase - sideW * 5.0);

    // Center propeller wash turbulence near stern
    float wash = exp(-sideW * sideW * 24.0) * (1.0 - smoothstep(0.0, 0.55, tail)) * 0.42;

    float envelope = smoothstep(0.0, 0.09, tail) * (1.0 - smoothstep(0.52, 1.0, tail));
    float wakeMask = ((outerArm + innerArm + foamEdgeLayer) * cadence + wash + wakeMicro) * envelope;
    float alpha = clamp(wakeMask * intensity * mix(0.66, 0.42, uNightFactor), 0.0, 0.78);
    if (alpha < 0.015) discard;

    vec3 wakeCol = vColor * mix(1.0, 0.58, uNightFactor) * todMod;
    gl_FragColor = vec4(min(wakeCol, vec3(0.88)), alpha);
  }
}
`;

export const G4_WATER_NEON_STREAK_VERTEX_SHADER = /* glsl */`
attribute vec4 aStreakParams;
attribute vec3 aStreakColor;

varying vec2 vUv;
varying vec4 vParams;
varying vec3 vColor;

void main() {
  vUv = uv;
  vParams = aStreakParams;
  vColor = aStreakColor;
  vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

export const G4_WATER_NEON_STREAK_FRAGMENT_SHADER = /* glsl */`
uniform float uTime;
uniform float uWindSpeed;
uniform float uNightOpacity;
uniform float uShimmerOctaves;
uniform vec2 uWindDir;
uniform float uTimeOfDay;
uniform float uShimmerGain;
uniform float uShoreWash;
uniform float uShorePhase;

varying vec2 vUv;
varying vec4 vParams;
varying vec3 vColor;

void main() {
  if (uNightOpacity <= 0.005) discard;
  // Low tier (shimmerOctaves = 0) is a zero-cost hard off in the shader itself
  if (uShimmerOctaves < 0.5) discard;

  float phase = vParams.x;
  float lengthMeters = max(vParams.y, 4.0);
  float shimmerSpeed = vParams.z;
  float baseOpacity = vParams.w;

  // vUv.y = 0 at shoreline edge -> 1 extending outward into river
  float along = clamp(vUv.y, 0.0, 1.0);
  float across = vUv.x * 2.0 - 1.0;

  // Wind direction + speed drive horizontal water shear creating delicate shimmer ribbons
  vec2 windVec = length(uWindDir) > 0.0001 ? normalize(uWindDir) : vec2(0.55, 0.83);
  float wind = clamp(uWindSpeed, 0.15, 3.5);
  float octaves = clamp(uShimmerOctaves, 0.0, 4.0);
  float detailGain = clamp(uShimmerGain, 0.0, 1.4);
  float windAlong = windVec.x * 0.6 + windVec.y * 0.4;
  float t = uTime * shimmerSpeed * (0.65 + 0.35 * wind) + windAlong * lengthMeters * 0.12;
  float wave1 = sin(along * lengthMeters * 0.72 + t + phase);
  float wave2 = sin(along * lengthMeters * 1.48 - t * 1.35 + phase * 2.13);
  float wave3 = octaves > 2.5
    ? sin(along * lengthMeters * 2.65 + t * 2.05 + phase * 3.7) * 0.45
    : 0.0;
  float wave4 = octaves > 1.5
    ? sin(along * lengthMeters * 3.91 - t * 2.7 + phase * 5.3 + windAlong * 1.7) * 0.22
    : 0.0;

  float shear = (wave1 * 0.24 + wave2 * 0.14 + wave3 * 0.08 + wave4 * 0.06) * (0.35 + 0.65 * along) * clamp(wind * 0.6, 0.3, 1.3);
  float qAlong = (floor(along * 28.0) + 0.5) / 28.0;
  float bandAcross = abs(across + shear);

  // Narrow tapered reflection filament
  float halfWidth = mix(0.28, 0.58, along);
  float fk = bandAcross / max(halfWidth, 0.1);
  float filament = exp(-fk * fk);

  // Fine broken horizontal reflection dashes (voxelized water facet sparkle)
  float facetWave = 0.54 + 0.46 * cos(qAlong * 42.0 - t * 1.9 + phase * 1.7);
  float shimmerPulse = 0.72 + 0.28 * sin(t * 0.85 + phase * 4.3);

  // Shoreline lapping micro-waves anchored to the Xiangjiang bank profile via uShorePhase
  float washBandK = along / 0.16;
  float washBand = exp(-washBandK * washBandK);
  float washBreaker = 0.5 + 0.5 * sin(uTime * (1.6 + 0.35 * wind) + uShorePhase + across * 2.2);
  float washRipple = 0.5 + 0.5 * sin(along * 34.0 - uTime * 2.3 + uShorePhase * 1.7);
  float shoreWash = washBand * (0.6 + 0.4 * washBreaker) * (0.55 + 0.45 * washRipple) * clamp(uShoreWash, 0.0, 1.0) * 0.42;

  // Diurnal modulation: 1.0 at midnight -> 0.0 at noon
  float diurnal = 0.5 + 0.5 * cos(clamp(uTimeOfDay, 0.0, 1.0) * 6.2831853);
  float todMod = mix(0.86, 1.0, diurnal);

  float longitudinalFade = smoothstep(0.0, 0.08, along) * pow(1.0 - along, 1.35);
  float streakAlpha = filament * facetWave * shimmerPulse * longitudinalFade * baseOpacity * uNightOpacity * detailGain;
  float alpha = streakAlpha + shoreWash * filament * baseOpacity * uNightOpacity;
  if (alpha < 0.012) discard;

  // Keep highlights tasteful and never fluorescent
  vec3 tint = mix(vColor * 0.78, vColor * 1.06, facetWave * (1.0 - along * 0.5)) * todMod;
  gl_FragColor = vec4(min(tint, vec3(0.88)), clamp(alpha, 0.0, 0.72));
}
`;

export function computeSrgbSaturation(hexOrColor) {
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

export function clampSrgbSaturation(hexOrColor, maxSaturation = SAFE_SRGB_SATURATION) {
  const limit = Math.min(MAX_SRGB_SATURATION, Math.max(0, Number(maxSaturation) || SAFE_SRGB_SATURATION));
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
  let sat = computeSrgbSaturation(c);
  if (sat > limit) {
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    let guard = 0;
    while (sat > limit + 1e-4 && guard < 12) {
      const pull = Math.min(0.95, (limit / sat) * 0.96);
      r = luma + (r - luma) * pull;
      g = luma + (g - luma) * pull;
      b = luma + (b - luma) * pull;
      c.setRGB(r, g, b, THREE.SRGBColorSpace);
      sat = computeSrgbSaturation(c);
      guard += 1;
    }
  }
  return c;
}

export function sanitizeWaterQualityTier(tier) {
  const key = typeof tier === 'string' ? tier.trim().toLowerCase() : 'high';
  const name = Object.hasOwn(G4_WATER_MICRO_QUALITY_TIERS, key) ? key : 'medium';
  const base = G4_WATER_MICRO_QUALITY_TIERS[name];
  const enabled = Boolean(base.enabled);
  const result = { name, enabled };
  for (const param of Object.keys(TIER_PARAM_BOUNDS)) {
    const bounds = TIER_PARAM_BOUNDS[param];
    let value = clampFinite(base[param], bounds.min, bounds.max, bounds.min);
    if (bounds.integer) value = Math.round(value);
    if (!enabled) value = bounds.min;
    result[param] = value;
  }
  return result;
}

function resolveQualityTier(tier) {
  return sanitizeWaterQualityTier(tier);
}

function normalizeAtmosphereHour(hour, timeOfDay, isNight, isRainNight) {
  if (Number.isFinite(hour)) return ((hour % 24) + 24) % 24;
  if (typeof timeOfDay === 'number' && Number.isFinite(timeOfDay)) {
    const t = timeOfDay;
    if (t >= 0 && t <= 1) return t * 24;
    return ((t % 24) + 24) % 24;
  }
  if (typeof timeOfDay === 'string') {
    const key = timeOfDay.trim().toLowerCase();
    if (key === 'day' || key === 'noon' || key === 'morning') return 12;
    if (key === 'dusk' || key === 'evening' || key === 'sunset') return 19.2;
    if (key === 'dawn' || key === 'sunrise') return 5.8;
    if (key === 'night' || key === 'midnight') return 23;
  }
  if (isNight || isRainNight) return 23;
  return 12;
}

function resolveWindDirectionVector(opts, phase01) {
  let dx = NaN;
  let dz = NaN;
  const wd = opts.windDirection;
  if (wd && typeof wd === 'object' && !Array.isArray(wd)) {
    dx = Number.isFinite(wd.x) ? wd.x : NaN;
    dz = Number.isFinite(wd.z) ? wd.z : NaN;
  } else if (Array.isArray(wd) && wd.length >= 2) {
    dx = Number.isFinite(wd[0]) ? wd[0] : NaN;
    dz = Number.isFinite(wd[1]) ? wd[1] : NaN;
  } else if (Number.isFinite(wd)) {
    // Heading convention matches boats: dirX = sin(heading), dirZ = cos(heading)
    dx = Math.sin(wd);
    dz = Math.cos(wd);
  }
  if (!Number.isFinite(dx) && !Number.isFinite(dz)) {
    if (Number.isFinite(opts.windDirX) || Number.isFinite(opts.windDirZ)) {
      dx = Number.isFinite(opts.windDirX) ? opts.windDirX : 0;
      dz = Number.isFinite(opts.windDirZ) ? opts.windDirZ : 0;
    }
  }
  if (!Number.isFinite(dx)) dx = 0;
  if (!Number.isFinite(dz)) dz = 0;
  let len = Math.hypot(dx, dz);
  if (!Number.isFinite(len) || len < 1e-4) {
    // Deterministic prevailing Xiangjiang corridor wind (north-south channel, slight east drift)
    const angle = 0.42 + 0.35 * Math.sin(phase01 * Math.PI * 2);
    dx = Math.sin(angle);
    dz = Math.cos(angle);
    len = Math.hypot(dx, dz) || 1;
  }
  return { x: dx / len, z: dz / len };
}

// Deterministic wind-direction & time-of-day modulation for water shimmer / shore wash.
// Low tier (waveDetail = 0 or shimmerOctaves = 0) resolves to exact zeros (zero overhead).
export function computeWaterAtmosphereModulation(input = {}) {
  const opts = input ?? {};
  const hour = normalizeAtmosphereHour(
    opts.hour,
    opts.timeOfDay,
    Boolean(opts.isNight),
    Boolean(opts.isRainNight)
  );
  const phase01 = hour / 24;
  const wind = resolveWindDirectionVector(opts, phase01);
  const windStrength = clampFinite(opts.windSpeed, 0.15, 3.5, 1.0);
  const windNorm = Math.min(windStrength, 2.0) / 2.0;
  const waveDetail = clampFinite(opts.waveDetail, 0, 1, 0);
  const shimmerOctaves = Math.round(clampFinite(opts.shimmerOctaves, 0, 4, 0));
  const active = waveDetail > 0 && shimmerOctaves > 0;
  // 1.0 at midnight -> 0.0 at noon
  const diurnal = 0.5 + 0.5 * Math.cos(phase01 * Math.PI * 2);
  const octaveFactor = 0.65 + 0.35 * Math.min(1, shimmerOctaves / 3);
  const shimmerGain = active
    ? clampFinite(
        (0.78 + 0.22 * diurnal) *
          (0.7 + 0.3 * windNorm) *
          octaveFactor *
          (0.75 + 0.25 * waveDetail),
        0,
        1.35,
        0
      )
    : 0;
  const shoreWashGain = active
    ? clampFinite(
        (0.45 + 0.55 * waveDetail) *
          (0.55 + 0.45 * Math.min(1, shimmerOctaves / 3)) *
          (0.6 + 0.4 * windNorm),
        0,
        1,
        0
      )
    : 0;
  const windShear = active
    ? clampFinite((0.35 + 0.65 * windNorm) * (0.6 + 0.4 * waveDetail), 0, 1.5, 0)
    : 0;
  const windAlong = wind.x * 0.6 + wind.z * 0.4;
  const shimmerPhaseOffset = active ? windAlong * 1.25 : 0;
  return {
    hour,
    phase01,
    diurnal,
    active,
    windDirX: wind.x,
    windDirZ: wind.z,
    windStrength,
    windNorm,
    windAlong,
    windShear,
    shimmerGain,
    shoreWashGain,
    shimmerPhaseOffset,
  };
}

// Deterministic shoreline lapping micro-wave profile anchored to the sampled Xiangjiang bank rows.
export function computeShorelineWashProfile(input = {}) {
  const opts = input ?? {};
  const waveDetail = clampFinite(opts.waveDetail, 0, 1, 0);
  const shimmerOctaves = Math.round(clampFinite(opts.shimmerOctaves, 0, 4, 0));
  const active = waveDetail > 0 && shimmerOctaves > 0;
  const cameraPos = opts.cameraPos;
  const camZ = Number.isFinite(cameraPos?.z) ? cameraPos.z : 0;
  const bankRow = findNearestBankRow(camZ);
  const westX = bankRow.minX;
  const eastX = bankRow.maxX;
  const rowZ = bankRow.z;
  const riverWidth = Math.max(1, eastX - westX);
  const camX = Number.isFinite(cameraPos?.x) ? cameraPos.x : (westX + eastX) * 0.5;
  const nearestShoreDist = Math.min(Math.abs(camX - westX), Math.abs(camX - eastX));
  const shoreProximity = clampFinite(1 - nearestShoreDist / Math.max(riverWidth * 0.5, 1), 0, 1, 0);
  const windDirX = Number.isFinite(opts.windDirX) ? opts.windDirX : 0;
  const windDirZ = Number.isFinite(opts.windDirZ) ? opts.windDirZ : 1;
  const time = Number.isFinite(opts.time) ? opts.time : 0;
  const windAlong = windDirX * 0.6 + windDirZ * 0.4;
  const twoPi = Math.PI * 2;
  const rawPhase = time * 0.85 + camZ * 0.017 + rowZ * 0.011 + windAlong * 1.1 + shoreProximity * 0.6;
  const phase = active ? ((rawPhase % twoPi) + twoPi) % twoPi : 0;
  const gain = active
    ? clampFinite(
        (0.4 + 0.6 * shoreProximity) *
          (0.55 + 0.45 * waveDetail) *
          (0.6 + 0.4 * Math.min(1, shimmerOctaves / 3)),
        0,
        1,
        0
      )
    : 0;
  return {
    active,
    gain,
    phase,
    anchorZ: rowZ,
    westX,
    eastX,
    shoreProximity,
    windAlong,
  };
}

function createRng(seed) {
  let s = (Math.imul(Number(seed) | 0, 0x9e3779b1) ^ 0x85ebca6b) >>> 0;
  if (s === 0) s = 0x6d2b79f5;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleXiangjiangBoundsNear(cameraPos) {
  const camZ = Number.isFinite(cameraPos?.z) ? cameraPos.z : 0;
  const row = findNearestBankRow(camZ);
  const westX = row.minX;
  const eastX = row.maxX;
  const halfSpanZ = 180;
  return {
    minX: Math.min(westX, eastX),
    maxX: Math.max(westX, eastX),
    minZ: camZ - halfSpanZ,
    maxZ: camZ + halfSpanZ,
  };
}

function normalizeRiverBounds(riverBounds, cameraPos) {
  if (
    riverBounds &&
    Number.isFinite(riverBounds.minX) &&
    Number.isFinite(riverBounds.maxX) &&
    Number.isFinite(riverBounds.minZ) &&
    Number.isFinite(riverBounds.maxZ) &&
    riverBounds.maxX > riverBounds.minX &&
    riverBounds.maxZ > riverBounds.minZ
  ) {
    return {
      minX: riverBounds.minX,
      maxX: riverBounds.maxX,
      minZ: riverBounds.minZ,
      maxZ: riverBounds.maxZ,
    };
  }
  return sampleXiangjiangBoundsNear(cameraPos);
}

function computeGeometryBytes(geometry) {
  if (!geometry) return 0;
  let total = 0;
  const attrs = geometry.attributes ?? {};
  for (const key of Object.keys(attrs)) {
    const arr = attrs[key]?.array;
    if (arr && Number.isFinite(arr.byteLength)) total += arr.byteLength;
  }
  if (geometry.index?.array && Number.isFinite(geometry.index.array.byteLength)) {
    total += geometry.index.array.byteLength;
  }
  return total;
}

function computeInstancedMeshBytes(mesh) {
  if (!mesh) return 0;
  let bytes = computeGeometryBytes(mesh.geometry);
  if (mesh.instanceMatrix?.array && Number.isFinite(mesh.instanceMatrix.array.byteLength)) {
    bytes += mesh.instanceMatrix.array.byteLength;
  }
  if (mesh.instanceColor?.array && Number.isFinite(mesh.instanceColor.array.byteLength)) {
    bytes += mesh.instanceColor.array.byteLength;
  }
  return bytes;
}

function normalizeBoatInput(raw, index) {
  if (!raw || typeof raw !== 'object') return null;
  const x = Number.isFinite(raw.x) ? raw.x : Number(raw.position?.x);
  const z = Number.isFinite(raw.z) ? raw.z : Number(raw.position?.z);
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;

  let dirX = Number(raw.dirX ?? raw.direction?.x);
  let dirZ = Number(raw.dirZ ?? raw.direction?.z);
  if (!Number.isFinite(dirX) || !Number.isFinite(dirZ) || (dirX === 0 && dirZ === 0)) {
    const heading = Number.isFinite(raw.heading) ? raw.heading : 0;
    dirX = Math.sin(heading);
    dirZ = Math.cos(heading);
  }
  const len = Math.hypot(dirX, dirZ) || 1;
  dirX /= len;
  dirZ /= len;

  const speed = Number.isFinite(raw.speed) ? Math.max(0, raw.speed) : 4.2;
  const width = Number.isFinite(raw.width) ? Math.max(2.0, raw.width) : 7.5;
  const length = Number.isFinite(raw.length) ? Math.max(6.0, raw.length) : 24.0;
  const seed = Number.isFinite(raw.seed) ? raw.seed : ((index * 0.371) % 1);
  return { x, z, dirX, dirZ, speed, width, length, seed };
}

export function createG4WaterMicroDetail(options = {}) {
  const opts = options ?? {};
  const waterY = clampFinite(opts.waterY, -1000, 1000, DEFAULT_WATER_Y);
  const baseWindSpeed = clampFinite(opts.windSpeed, 0.1, 3.5, 1.0);
  const enableDefaultBoatWakes = opts.enableDefaultBoatWakes !== false;
  const customPuddleAreas = Array.isArray(opts.puddleAreas) ? opts.puddleAreas : null;
  const rng = createRng(opts.seed ?? DEFAULT_SEED);

  // Pre-sanitized color palettes (guaranteed <= MAX_SRGB_SATURATION)
  const neonColors = [
    ...NEON_REFLECTION_PALETTE.warmGold,
    ...NEON_REFLECTION_PALETTE.warmGold, // slight warm-gold bias for Wuyi / Du Fu Pavilion skyline
    ...NEON_REFLECTION_PALETTE.softMagenta,
    ...NEON_REFLECTION_PALETTE.coolCyan,
  ].map((hex) => clampSrgbSaturation(hex, SAFE_SRGB_SATURATION));

  const riverRippleColor = clampSrgbSaturation(RIPPLE_PALETTE.riverRain, SAFE_SRGB_SATURATION);
  const puddleRippleColor = clampSrgbSaturation(RIPPLE_PALETTE.puddleRain, SAFE_SRGB_SATURATION);
  const boatWakeColor = clampSrgbSaturation(RIPPLE_PALETTE.boatWake, SAFE_SRGB_SATURATION);

  const maxSrgbSaturation = Math.max(
    ...neonColors.map((c) => computeSrgbSaturation(c)),
    computeSrgbSaturation(riverRippleColor),
    computeSrgbSaturation(puddleRippleColor),
    computeSrgbSaturation(boatWakeColor)
  );

  const root = new THREE.Group();
  root.name = 'g4-water-micro-detail';
  root.frustumCulled = false;

  let attachedScene = null;
  let disposed = false;
  let qualityConfig = resolveQualityTier(opts.qualityTier ?? opts.quality ?? 'high');

  // GPU objects (allocated only when qualityConfig.enabled && !disposed)
  let rippleWakeGeometry = null;
  let rippleWakeMaterial = null;
  let rippleWakeMesh = null;
  let rippleStateAttr = null;
  let rippleColorAttr = null;

  let neonStreakGeometry = null;
  let neonStreakMaterial = null;
  let neonStreakMesh = null;
  let neonParamsAttr = null;
  let neonColorAttr = null;

  let allocatedBytes = 0;

  // Simulation pools (zero-allocation per frame once initialized)
  const ripples = [];
  let rippleSpawnCarry = 0;
  let activeRipplesCount = 0;
  let activeWakesCount = 0;
  let activeNeonStreaksCount = 0;

  let externalBoatsMode = false;
  let boatWakes = [];
  let neonLayoutKey = '';
  let neonSlots = [];

  let lastTime = 0;
  let lastIsRainNight = false;
  let lastNightOpacity = 0;
  let lastWindSpeed = baseWindSpeed;
  let currentBounds = qualityConfig.enabled ? normalizeRiverBounds(opts.riverBounds, opts.cameraPos) : null;
  let lastAtmosphere = qualityConfig.enabled
    ? computeWaterAtmosphereModulation({
        windSpeed: baseWindSpeed,
        waveDetail: qualityConfig.waveDetail,
        shimmerOctaves: qualityConfig.shimmerOctaves,
        isNight: true,
      })
    : ZERO_ATMOSPHERE;
  let lastShoreWash = qualityConfig.enabled
    ? computeShorelineWashProfile({
        time: 0,
        windDirX: lastAtmosphere.windDirX,
        windDirZ: lastAtmosphere.windDirZ,
        waveDetail: qualityConfig.waveDetail,
        shimmerOctaves: qualityConfig.shimmerOctaves,
      })
    : ZERO_SHORE_WASH;
  let lastDayWind = computeDayWindLayer({
    qualityTier: qualityConfig.name,
    windSpeed: baseWindSpeed,
  });

  const scratchDummy = new THREE.Object3D();

  function releaseGpuResources() {
    if (rippleWakeMesh) {
      root.remove(rippleWakeMesh);
      rippleWakeMesh.dispose();
      rippleWakeMesh = null;
    }
    if (rippleWakeGeometry) {
      rippleWakeGeometry.dispose();
      rippleWakeGeometry = null;
    }
    if (rippleWakeMaterial) {
      rippleWakeMaterial.dispose();
      rippleWakeMaterial = null;
    }
    rippleStateAttr = null;
    rippleColorAttr = null;

    if (neonStreakMesh) {
      root.remove(neonStreakMesh);
      neonStreakMesh.dispose();
      neonStreakMesh = null;
    }
    if (neonStreakGeometry) {
      neonStreakGeometry.dispose();
      neonStreakGeometry = null;
    }
    if (neonStreakMaterial) {
      neonStreakMaterial.dispose();
      neonStreakMaterial = null;
    }
    neonParamsAttr = null;
    neonColorAttr = null;

    ripples.length = 0;
    neonSlots.length = 0;
    neonLayoutKey = '';
    rippleSpawnCarry = 0;
    activeRipplesCount = 0;
    activeWakesCount = 0;
    activeNeonStreaksCount = 0;
    allocatedBytes = 0;
    root.visible = false;
  }

  function applyMaterialUniforms() {
    if (rippleWakeMaterial) {
      const u = rippleWakeMaterial.uniforms;
      u.uTime.value = safeUniformNumber(lastTime, 0);
      u.uNightFactor.value = lastIsRainNight ? 1.0 : 0.0;
      u.uWaveDetail.value = safeUniformNumber(qualityConfig.waveDetail, 0);
      u.uVoxelRes.value = safeUniformNumber(qualityConfig.voxelRes, 8);
      if (u.uWindDir) {
        u.uWindDir.value.set(
          safeUniformNumber(lastAtmosphere.windDirX, 0),
          safeUniformNumber(lastAtmosphere.windDirZ, 1)
        );
      }
      if (u.uWindStrength) u.uWindStrength.value = safeUniformNumber(lastAtmosphere.windStrength, baseWindSpeed);
      if (u.uTimeOfDay) u.uTimeOfDay.value = safeUniformNumber(lastAtmosphere.phase01, 0);
      if (u.uShoreWash) u.uShoreWash.value = safeUniformNumber(lastShoreWash.gain, 0);
    }
    if (neonStreakMaterial) {
      const u = neonStreakMaterial.uniforms;
      u.uTime.value = safeUniformNumber(lastTime, 0);
      u.uWindSpeed.value = safeUniformNumber(lastWindSpeed, baseWindSpeed);
      u.uNightOpacity.value = safeUniformNumber(lastNightOpacity, 0);
      u.uShimmerOctaves.value = safeUniformNumber(qualityConfig.shimmerOctaves, 0);
      if (u.uWindDir) {
        u.uWindDir.value.set(
          safeUniformNumber(lastAtmosphere.windDirX, 0),
          safeUniformNumber(lastAtmosphere.windDirZ, 1)
        );
      }
      if (u.uTimeOfDay) u.uTimeOfDay.value = safeUniformNumber(lastAtmosphere.phase01, 0);
      if (u.uShimmerGain) u.uShimmerGain.value = safeUniformNumber(lastAtmosphere.shimmerGain, 0);
      if (u.uShoreWash) u.uShoreWash.value = safeUniformNumber(lastShoreWash.gain, 0);
      if (u.uShorePhase) u.uShorePhase.value = safeUniformNumber(lastShoreWash.phase, 0);
    }
  }

  function areUniformsFinite() {
    let ok = true;
    for (const material of [rippleWakeMaterial, neonStreakMaterial]) {
      if (!material?.uniforms) continue;
      for (const key of Object.keys(material.uniforms)) {
        const value = material.uniforms[key]?.value;
        if (typeof value === 'number') {
          if (!Number.isFinite(value) || !Number.isFinite(Math.fround(value))) ok = false;
        } else if (value && typeof value === 'object' && 'x' in value && 'y' in value) {
          if (
            !Number.isFinite(value.x) || !Number.isFinite(Math.fround(value.x)) ||
            !Number.isFinite(value.y) || !Number.isFinite(Math.fround(value.y))
          ) {
            ok = false;
          }
        }
      }
    }
    return ok;
  }

  function allocateGpuResources() {
    releaseGpuResources();
    if (disposed || !qualityConfig.enabled) {
      return;
    }

    const totalRippleWakeCapacity = qualityConfig.maxRipples + qualityConfig.maxBoatWakes;
    if (totalRippleWakeCapacity > 0) {
      const basePlane = new THREE.PlaneGeometry(1, 1);
      basePlane.rotateX(-Math.PI / 2);
      rippleWakeGeometry = new THREE.InstancedBufferGeometry();
      rippleWakeGeometry.index = basePlane.index;
      rippleWakeGeometry.attributes.position = basePlane.attributes.position;
      rippleWakeGeometry.attributes.normal = basePlane.attributes.normal;
      rippleWakeGeometry.attributes.uv = basePlane.attributes.uv;
      basePlane.dispose();

      const stateArray = new Float32Array(totalRippleWakeCapacity * 4);
      const colorArray = new Float32Array(totalRippleWakeCapacity * 3);
      rippleStateAttr = new THREE.InstancedBufferAttribute(stateArray, 4);
      rippleStateAttr.setUsage(THREE.DynamicDrawUsage);
      rippleColorAttr = new THREE.InstancedBufferAttribute(colorArray, 3);
      rippleColorAttr.setUsage(THREE.DynamicDrawUsage);
      rippleWakeGeometry.setAttribute('aState', rippleStateAttr);
      rippleWakeGeometry.setAttribute('aColor', rippleColorAttr);

      rippleWakeMaterial = new THREE.ShaderMaterial({
        vertexShader: G4_WATER_RIPPLE_WAKE_VERTEX_SHADER,
        fragmentShader: G4_WATER_RIPPLE_WAKE_FRAGMENT_SHADER,
        uniforms: {
          uTime: { value: lastTime },
          uNightFactor: { value: lastIsRainNight ? 1.0 : 0.0 },
          uWaveDetail: { value: qualityConfig.waveDetail },
          uVoxelRes: { value: qualityConfig.voxelRes },
          uWindDir: { value: new THREE.Vector2(lastAtmosphere.windDirX, lastAtmosphere.windDirZ) },
          uWindStrength: { value: lastAtmosphere.windStrength },
          uTimeOfDay: { value: lastAtmosphere.phase01 },
          uShoreWash: { value: lastShoreWash.gain },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });

      rippleWakeMesh = new THREE.InstancedMesh(
        rippleWakeGeometry,
        rippleWakeMaterial,
        totalRippleWakeCapacity
      );
      rippleWakeMesh.name = 'g4-water-ripples-and-wakes';
      rippleWakeMesh.frustumCulled = false;
      rippleWakeMesh.raycast = NOOP_RAYCAST;
      rippleWakeMesh.count = 0;
      rippleWakeMesh.visible = false;
      rippleWakeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      root.add(rippleWakeMesh);
    }

    if (qualityConfig.maxNeonStreaks > 0) {
      const streakPlane = new THREE.PlaneGeometry(1, 1);
      streakPlane.rotateX(-Math.PI / 2);
      neonStreakGeometry = new THREE.InstancedBufferGeometry();
      neonStreakGeometry.index = streakPlane.index;
      neonStreakGeometry.attributes.position = streakPlane.attributes.position;
      neonStreakGeometry.attributes.normal = streakPlane.attributes.normal;
      neonStreakGeometry.attributes.uv = streakPlane.attributes.uv;
      streakPlane.dispose();

      const paramsArray = new Float32Array(qualityConfig.maxNeonStreaks * 4);
      const colorArray = new Float32Array(qualityConfig.maxNeonStreaks * 3);
      neonParamsAttr = new THREE.InstancedBufferAttribute(paramsArray, 4);
      neonParamsAttr.setUsage(THREE.DynamicDrawUsage);
      neonColorAttr = new THREE.InstancedBufferAttribute(colorArray, 3);
      neonColorAttr.setUsage(THREE.DynamicDrawUsage);
      neonStreakGeometry.setAttribute('aStreakParams', neonParamsAttr);
      neonStreakGeometry.setAttribute('aStreakColor', neonColorAttr);

      neonStreakMaterial = new THREE.ShaderMaterial({
        vertexShader: G4_WATER_NEON_STREAK_VERTEX_SHADER,
        fragmentShader: G4_WATER_NEON_STREAK_FRAGMENT_SHADER,
        uniforms: {
          uTime: { value: lastTime },
          uWindSpeed: { value: lastWindSpeed },
          uNightOpacity: { value: lastNightOpacity },
          uShimmerOctaves: { value: qualityConfig.shimmerOctaves },
          uWindDir: { value: new THREE.Vector2(lastAtmosphere.windDirX, lastAtmosphere.windDirZ) },
          uTimeOfDay: { value: lastAtmosphere.phase01 },
          uShimmerGain: { value: lastAtmosphere.shimmerGain },
          uShoreWash: { value: lastShoreWash.gain },
          uShorePhase: { value: lastShoreWash.phase },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });

      neonStreakMesh = new THREE.InstancedMesh(
        neonStreakGeometry,
        neonStreakMaterial,
        qualityConfig.maxNeonStreaks
      );
      neonStreakMesh.name = 'g4-water-neon-streaks';
      neonStreakMesh.frustumCulled = false;
      neonStreakMesh.raycast = NOOP_RAYCAST;
      neonStreakMesh.count = 0;
      neonStreakMesh.visible = false;
      neonStreakMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      root.add(neonStreakMesh);
    }

    allocatedBytes = computeInstancedMeshBytes(rippleWakeMesh) + computeInstancedMeshBytes(neonStreakMesh);
    applyMaterialUniforms();
    root.visible = true;
  }

  function rebuildNeonStreakSlots(bounds) {
    if (!neonStreakMesh || !qualityConfig.enabled) return;
    const key = `${Math.round(bounds.minX / 8)}:${Math.round(bounds.maxX / 8)}:${Math.round(bounds.minZ / 8)}:${Math.round(bounds.maxZ / 8)}:${qualityConfig.maxNeonStreaks}`;
    if (key === neonLayoutKey && neonSlots.length > 0) return;
    neonLayoutKey = key;
    neonSlots = [];

    const count = qualityConfig.maxNeonStreaks;
    const spanZ = Math.max(40, bounds.maxZ - bounds.minZ);
    const riverWidth = Math.max(30, bounds.maxX - bounds.minX);
    // 65% along East bank (Wuyi Square / Du Fu Pavilion side), 35% along West bank (Orange Isle / Yuelu side)
    const eastCount = Math.ceil(count * 0.65);

    for (let i = 0; i < count; i += 1) {
      const isEast = i < eastCount;
      const sideIndex = isEast ? i : i - eastCount;
      const sideTotal = Math.max(1, isEast ? eastCount : count - eastCount);
      const t = (sideIndex + 0.15 + rng() * 0.7) / sideTotal;
      const z = bounds.minZ + t * spanZ;
      const lengthMeters = Math.min(riverWidth * 0.32, 14 + rng() * 34);
      const widthMeters = 1.6 + rng() * 3.4;
      const inset = 1.2 + rng() * 4.5;
      const x = isEast
        ? bounds.maxX - inset - lengthMeters * 0.5
        : bounds.minX + inset + lengthMeters * 0.5;
      const color = neonColors[Math.floor(rng() * neonColors.length)];
      const phase = rng() * Math.PI * 2;
      const shimmerSpeed = 1.1 + rng() * 1.4;
      const baseOpacity = isEast ? (0.48 + rng() * 0.34) : (0.34 + rng() * 0.26);

      neonSlots.push({
        x,
        z,
        isEast,
        widthMeters,
        lengthMeters,
        phase,
        shimmerSpeed,
        baseOpacity,
        color,
      });

      scratchDummy.position.set(x, waterY + 0.015, z);
      // Orient vUv.y=0 at shoreline edge and vUv.y=1 extending inward toward river center
      scratchDummy.rotation.set(0, isEast ? -Math.PI / 2 : Math.PI / 2, 0);
      scratchDummy.scale.set(widthMeters, 1, lengthMeters);
      scratchDummy.updateMatrix();
      neonStreakMesh.setMatrixAt(i, scratchDummy.matrix);

      neonParamsAttr.setXYZW(i, phase, lengthMeters, shimmerSpeed, baseOpacity);
      neonColorAttr.setXYZ(i, color.r, color.g, color.b);
    }

    neonStreakMesh.instanceMatrix.needsUpdate = true;
    neonParamsAttr.needsUpdate = true;
    neonColorAttr.needsUpdate = true;
  }

  function spawnRipple(bounds, cameraPos) {
    const isPuddle = rng() < (0.28 * qualityConfig.puddleWeight);
    let x;
    let z;
    let maxRadius;
    let y;

    if (isPuddle) {
      if (customPuddleAreas && customPuddleAreas.length > 0) {
        const area = customPuddleAreas[Math.floor(rng() * customPuddleAreas.length)];
        const minX = Number.isFinite(area?.minX) ? area.minX : bounds.maxX + 2;
        const maxX = Number.isFinite(area?.maxX) ? area.maxX : minX + 12;
        const minZ = Number.isFinite(area?.minZ) ? area.minZ : bounds.minZ;
        const maxZ = Number.isFinite(area?.maxZ) ? area.maxZ : bounds.maxZ;
        x = minX + rng() * Math.max(1, maxX - minX);
        z = minZ + rng() * Math.max(1, maxZ - minZ);
        y = Number.isFinite(area?.y) ? area.y : waterY + 0.04;
      } else {
        // Riverside promenade puddle strip along east/west embankments
        const eastSide = rng() < 0.72;
        const offset = 2.0 + rng() * 11.0;
        x = eastSide ? bounds.maxX + offset : bounds.minX - offset;
        const focusZ = Number.isFinite(cameraPos?.z)
          ? THREE.MathUtils.clamp(cameraPos.z, bounds.minZ, bounds.maxZ)
          : (bounds.minZ + bounds.maxZ) * 0.5;
        const spreadZ = Math.min(140, (bounds.maxZ - bounds.minZ) * 0.5);
        z = THREE.MathUtils.clamp(focusZ + (rng() * 2 - 1) * spreadZ, bounds.minZ, bounds.maxZ);
        y = waterY + 0.04;
      }
      maxRadius = 0.45 + rng() * 0.65;
    } else {
      // Main Xiangjiang water surface, biased slightly near camera for visible miniature detail
      const focusX = Number.isFinite(cameraPos?.x)
        ? THREE.MathUtils.clamp(cameraPos.x, bounds.minX, bounds.maxX)
        : (bounds.minX + bounds.maxX) * 0.5;
      const focusZ = Number.isFinite(cameraPos?.z)
        ? THREE.MathUtils.clamp(cameraPos.z, bounds.minZ, bounds.maxZ)
        : (bounds.minZ + bounds.maxZ) * 0.5;
      const spanX = Math.min(180, (bounds.maxX - bounds.minX) * 0.5);
      const spanZ = Math.min(180, (bounds.maxZ - bounds.minZ) * 0.5);
      x = THREE.MathUtils.clamp(focusX + (rng() * 2 - 1) * spanX, bounds.minX + 1, bounds.maxX - 1);
      z = THREE.MathUtils.clamp(focusZ + (rng() * 2 - 1) * spanZ, bounds.minZ + 1, bounds.maxZ - 1);
      y = waterY + 0.02;
      maxRadius = 1.15 + rng() * 1.95;
    }

    const duration = isPuddle ? (0.65 + rng() * 0.55) : (0.95 + rng() * 0.85);
    const color = isPuddle ? puddleRippleColor : riverRippleColor;
    ripples.push({
      x,
      y,
      z,
      age: 0,
      duration,
      maxRadius,
      seed: rng(),
      intensity: isPuddle ? (0.62 + rng() * 0.25) : (0.72 + rng() * 0.28),
      color,
    });
  }

  function buildDefaultBoatWakes(bounds, time) {
    if (!enableDefaultBoatWakes) return [];
    const midX = (bounds.minX + bounds.maxX) * 0.5;
    const channelHalf = Math.min(48, Math.max(10, (bounds.maxX - bounds.minX) * 0.16));
    const spanZ = Math.max(80, bounds.maxZ - bounds.minZ);
    const speed = 5.5;
    const p1 = ((time * speed) % spanZ + spanZ) % spanZ;
    const p2 = ((time * speed * 0.82 + spanZ * 0.5) % spanZ + spanZ) % spanZ;
    return [
      {
        x: midX + channelHalf * 0.45,
        z: bounds.minZ + p1,
        dirX: 0,
        dirZ: 1,
        speed,
        width: 8.5,
        length: 26,
        seed: 0.17,
      },
      {
        x: midX - channelHalf * 0.45,
        z: bounds.maxZ - p2,
        dirX: 0,
        dirZ: -1,
        speed: speed * 0.82,
        width: 7.5,
        length: 22,
        seed: 0.63,
      },
    ];
  }

  function syncRippleWakeMesh() {
    if (!rippleWakeMesh || !qualityConfig.enabled) {
      activeRipplesCount = 0;
      activeWakesCount = 0;
      return;
    }

    let cursor = 0;
    const rippleCap = Math.min(ripples.length, qualityConfig.maxRipples);
    for (let i = 0; i < rippleCap; i += 1) {
      const r = ripples[i];
      const ageNorm = THREE.MathUtils.clamp(r.age / r.duration, 0, 1);
      const diameter = r.maxRadius * 2;
      scratchDummy.position.set(r.x, r.y, r.z);
      scratchDummy.rotation.set(0, r.seed * Math.PI * 2, 0);
      scratchDummy.scale.set(diameter, 1, diameter);
      scratchDummy.updateMatrix();
      rippleWakeMesh.setMatrixAt(cursor, scratchDummy.matrix);
      rippleStateAttr.setXYZW(cursor, ageNorm, 0.0, r.seed, r.intensity);
      rippleColorAttr.setXYZ(cursor, r.color.r, r.color.g, r.color.b);
      cursor += 1;
    }
    activeRipplesCount = cursor;

    const wakeCap = Math.min(boatWakes.length, qualityConfig.maxBoatWakes);
    let writtenWakes = 0;
    for (let i = 0; i < wakeCap; i += 1) {
      const b = boatWakes[i];
      if (!b || b.speed <= 0.05) continue;
      // Place quad center behind stern so vUv.y=0 touches stern and vUv.y=1 trails behind
      const cx = b.x - b.dirX * (b.length * 0.5);
      const cz = b.z - b.dirZ * (b.length * 0.5);
      const yaw = Math.atan2(-b.dirX, -b.dirZ);
      const wakeQuadWidth = Math.max(b.width, b.length * 0.90);
      scratchDummy.position.set(cx, waterY + 0.025, cz);
      scratchDummy.rotation.set(0, yaw, 0);
      scratchDummy.scale.set(wakeQuadWidth, 1, b.length);
      scratchDummy.updateMatrix();
      rippleWakeMesh.setMatrixAt(cursor, scratchDummy.matrix);
      const speedIntensity = THREE.MathUtils.clamp(b.speed / 6.0, 0.25, 1.0);
      rippleStateAttr.setXYZW(cursor, 0.5, 1.0, b.seed, speedIntensity);
      rippleColorAttr.setXYZ(cursor, boatWakeColor.r, boatWakeColor.g, boatWakeColor.b);
      cursor += 1;
      writtenWakes += 1;
    }
    activeWakesCount = writtenWakes;

    rippleWakeMesh.count = cursor;
    rippleWakeMesh.visible = cursor > 0;
    if (cursor > 0) {
      rippleWakeMesh.instanceMatrix.needsUpdate = true;
      rippleStateAttr.needsUpdate = true;
      rippleColorAttr.needsUpdate = true;
    }
  }

  function updateBoatWakes(boats, dt = 0) {
    if (disposed || !qualityConfig.enabled) {
      activeWakesCount = 0;
      return 0;
    }
    externalBoatsMode = true;
    const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;
    if (step > 0) {
      lastTime += step;
      if (rippleWakeMaterial) rippleWakeMaterial.uniforms.uTime.value = safeUniformNumber(lastTime, 0);
    }

    const list = Array.isArray(boats) ? boats : [];
    const normalized = [];
    for (let i = 0; i < list.length; i += 1) {
      const item = normalizeBoatInput(list[i], i);
      if (item) normalized.push(item);
    }
    boatWakes = normalized;

    if (!qualityConfig.enabled) {
      activeWakesCount = 0;
      return 0;
    }
    syncRippleWakeMesh();
    return activeWakesCount;
  }

  function setQuality(tier) {
    if (disposed) return qualityConfig.name;
    const next = resolveQualityTier(tier);
    const prevName = qualityConfig.name;
    qualityConfig = next;

    if (!next.enabled) {
      releaseGpuResources();
      lastAtmosphere = ZERO_ATMOSPHERE;
      lastShoreWash = ZERO_SHORE_WASH;
      lastNightOpacity = 0;
      lastDayWind = computeDayWindLayer({ qualityTier: 'low', windSpeed: 0 });
      return qualityConfig.name;
    }

    if (prevName !== next.name || !rippleWakeMesh || !neonStreakMesh) {
      if (!currentBounds) {
        currentBounds = normalizeRiverBounds(opts.riverBounds, opts.cameraPos);
      }
      allocateGpuResources();
      applyMaterialUniforms();
      rebuildNeonStreakSlots(currentBounds);
      syncRippleWakeMesh();
      if (neonStreakMesh) {
        neonStreakMesh.count = lastNightOpacity > 0.005 ? neonSlots.length : 0;
        neonStreakMesh.visible = neonStreakMesh.count > 0;
        activeNeonStreaksCount = neonStreakMesh.count;
      }
    }
    return qualityConfig.name;
  }

  function attach(scene) {
    if (disposed || !scene || typeof scene.add !== 'function') return root;
    if (attachedScene && attachedScene !== scene && typeof attachedScene.remove === 'function') {
      attachedScene.remove(root);
    }
    attachedScene = scene;
    scene.add(root);
    return root;
  }

  function update(dt, state = {}) {
    if (disposed) return;
    const s = state ?? {};

    if (typeof s.qualityTier === 'string' && s.qualityTier.trim().toLowerCase() !== qualityConfig.name) {
      setQuality(s.qualityTier);
    }

    if (!qualityConfig.enabled) {
      // Low tier: zero-cost off, short-circuit immediately before any bounds normalization or modulation math
      lastAtmosphere = ZERO_ATMOSPHERE;
      lastShoreWash = ZERO_SHORE_WASH;
      lastNightOpacity = 0;
      lastDayWind = computeDayWindLayer({ qualityTier: 'low', windSpeed: 0 });
      activeRipplesCount = 0;
      activeWakesCount = 0;
      activeNeonStreaksCount = 0;
      root.visible = false;
      return;
    }

    const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;
    lastTime = Number.isFinite(s.time) && Number.isFinite(Math.fround(s.time))
      ? safeUniformNumber(s.time, lastTime)
      : lastTime + step;
    lastIsRainNight = Boolean(s.isRainNight);
    const isNight = Boolean(s.isNight || s.isRainNight);
    lastWindSpeed = clampFinite(s.windSpeed, 0.1, 3.5, baseWindSpeed);
    lastDayWind = computeDayWindLayer({ qualityTier: qualityConfig.name, windSpeed: lastWindSpeed });
    currentBounds = normalizeRiverBounds(s.riverBounds, s.cameraPos);

    // Deterministic wind-direction & time-of-day modulation (tiered by waveDetail / shimmerOctaves)
    lastAtmosphere = computeWaterAtmosphereModulation({
      windSpeed: lastWindSpeed,
      windDirection: s.windDirection,
      windDirX: s.windDirX,
      windDirZ: s.windDirZ,
      hour: s.hour,
      timeOfDay: s.timeOfDay,
      isNight,
      isRainNight: lastIsRainNight,
      waveDetail: qualityConfig.waveDetail,
      shimmerOctaves: qualityConfig.shimmerOctaves,
    });
    lastShoreWash = computeShorelineWashProfile({
      cameraPos: s.cameraPos,
      time: lastTime,
      windDirX: lastAtmosphere.windDirX,
      windDirZ: lastAtmosphere.windDirZ,
      waveDetail: qualityConfig.waveDetail,
      shimmerOctaves: qualityConfig.shimmerOctaves,
    });

    // 1. Raindrop ripple lifecycle (active only during rain night or explicit rainIntensity > 0)
    const rainActive = lastIsRainNight || (Number.isFinite(s.rainIntensity) && s.rainIntensity > 0.05);
    const rainWeight = lastIsRainNight
      ? (Number.isFinite(s.rainIntensity) ? THREE.MathUtils.clamp(s.rainIntensity, 0.2, 1.5) : 1.0)
      : (Number.isFinite(s.rainIntensity) ? THREE.MathUtils.clamp(s.rainIntensity, 0, 1.5) : 0);

    // Advance & expire existing ripples
    for (let i = ripples.length - 1; i >= 0; i -= 1) {
      ripples[i].age += step;
      if (ripples[i].age >= ripples[i].duration || !rainActive) {
        // On daylight transition, gently accelerate fade-out or clear immediately if dt === 0
        if (!rainActive) {
          ripples[i].age += Math.max(step * 4.0, 0.35);
        }
        if (ripples[i].age >= ripples[i].duration) {
          ripples.splice(i, 1);
        }
      }
    }

    if (rainActive) {
      const rate = qualityConfig.rippleSpawnRate * rainWeight;
      // Seed an immediate initial wave when entering rain night so first frame is never empty
      if (ripples.length === 0) {
        const seedBatch = Math.min(qualityConfig.maxRipples, Math.max(8, Math.round(rate * 0.45)));
        for (let i = 0; i < seedBatch; i += 1) {
          spawnRipple(currentBounds, s.cameraPos);
          ripples[ripples.length - 1].age = rng() * ripples[ripples.length - 1].duration * 0.7;
        }
      } else if (step > 0) {
        rippleSpawnCarry += rate * step;
        const spawnCount = Math.floor(rippleSpawnCarry);
        rippleSpawnCarry -= spawnCount;
        for (let i = 0; i < spawnCount && ripples.length < qualityConfig.maxRipples; i += 1) {
          spawnRipple(currentBounds, s.cameraPos);
        }
      }
    } else {
      rippleSpawnCarry = 0;
    }

    // 2. Boat wakes (external boats take priority; otherwise built-in Xiangjiang channel cruisers)
    if (Array.isArray(s.boats)) {
      updateBoatWakes(s.boats, 0);
    } else if (!externalBoatsMode) {
      boatWakes = buildDefaultBoatWakes(currentBounds, lastTime);
    }

    // 3. Shoreline neon reflection shimmer streaks (visible on rain-night / night)
    const targetNightOpacity = lastIsRainNight ? 1.0 : (isNight ? 0.78 : 0.0);
    lastNightOpacity = targetNightOpacity;

    applyMaterialUniforms();
    syncRippleWakeMesh();

    if (neonStreakMesh) {
      if (lastNightOpacity > 0.005) {
        rebuildNeonStreakSlots(currentBounds);
        neonStreakMesh.count = neonSlots.length;
        neonStreakMesh.visible = neonSlots.length > 0;
        activeNeonStreaksCount = neonStreakMesh.count;
      } else {
        neonStreakMesh.count = 0;
        neonStreakMesh.visible = false;
        activeNeonStreaksCount = 0;
      }
    }

    root.visible = (rippleWakeMesh?.visible || neonStreakMesh?.visible) ?? false;
  }

  function dispose() {
    if (disposed) return;
    releaseGpuResources();
    boatWakes = [];
    ripples.length = 0;
    neonSlots.length = 0;
    neonLayoutKey = '';
    externalBoatsMode = false;
    lastAtmosphere = ZERO_ATMOSPHERE;
    lastShoreWash = ZERO_SHORE_WASH;
    lastTime = 0;
    lastIsRainNight = false;
    lastNightOpacity = 0;
    lastWindSpeed = baseWindSpeed;
    lastDayWind = computeDayWindLayer({ qualityTier: 'low', windSpeed: 0 });
    if (attachedScene && typeof attachedScene.remove === 'function') {
      attachedScene.remove(root);
    }
    if (root.parent && typeof root.parent.remove === 'function') {
      root.parent.remove(root);
    }
    attachedScene = null;
    root.visible = false;
    disposed = true;
  }

  function countPointLightsInRoot() {
    let count = 0;
    root.traverse((obj) => {
      if (obj && (obj.isPointLight || obj.type === 'PointLight')) {
        count += 1;
      }
    });
    return count;
  }

  function evidence() {
    const drawCalls =
      (rippleWakeMesh && rippleWakeMesh.visible && rippleWakeMesh.count > 0 ? 1 : 0) +
      (neonStreakMesh && neonStreakMesh.visible && neonStreakMesh.count > 0 ? 1 : 0);

    return {
      version: G4_WATER_MICRO_VERSION,
      drawCalls,
      maxDrawCalls: MAX_DRAW_CALLS,
      pointLights: countPointLightsInRoot(),
      allocatedBytes,
      activeRipples: activeRipplesCount,
      activeWakes: activeWakesCount,
      activeNeonStreaks: activeNeonStreaksCount,
      qualityTier: qualityConfig.name,
      isRainNight: lastIsRainNight,
      attached: Boolean(attachedScene && !disposed),
      disposed,
      maxSrgbSaturation: Number(maxSrgbSaturation.toFixed(4)),
      windDirX: Number(lastAtmosphere.windDirX.toFixed(4)),
      windDirZ: Number(lastAtmosphere.windDirZ.toFixed(4)),
      windStrength: Number(lastAtmosphere.windStrength.toFixed(4)),
      timeOfDayPhase: Number(lastAtmosphere.phase01.toFixed(4)),
      diurnalFactor: Number(lastAtmosphere.diurnal.toFixed(4)),
      shimmerGain: Number(lastAtmosphere.shimmerGain.toFixed(4)),
      shoreWashGain: Number(lastShoreWash.gain.toFixed(4)),
      shoreWashPhase: Number(lastShoreWash.phase.toFixed(4)),
      shoreAnchorZ: Number(lastShoreWash.anchorZ.toFixed(2)),
      dayWindLayers: lastDayWind.windLayers,
      dayWindDetail: Number(lastDayWind.windDetail.toFixed(4)),
      dayWindSpeed: Number(lastDayWind.windSpeed.toFixed(4)),
      dayWindAmplitude: Number(lastDayWind.windAmplitude.toFixed(4)),
      dayWindWavelengths: lastDayWind.wavelengths,
      dayGlintLinked: lastDayWind.glintEnabled,
      dayGlintRoughness: G4_WATER_DAY_PARAMS.glintRoughness,
      daySparkleCellMeters: G4_WATER_DAY_PARAMS.sparkleCellMeters,
      uniformsValid: areUniformsFinite(),
    };
  }

  function dayParams() {
    return { ...lastDayWind, wavelengths: lastDayWind.wavelengths.slice() };
  }

  // Initial GPU allocation if starting above 'low'
  if (qualityConfig.enabled) {
    allocateGpuResources();
    rebuildNeonStreakSlots(currentBounds);
  } else {
    root.visible = false;
  }

  return {
    root,
    attach,
    update,
    updateBoatWakes,
    setQuality,
    dispose,
    evidence,
    dayParams,
  };
}
