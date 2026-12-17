import * as THREE from 'three';
import {
  cityFogComponents,
  resolveSceneFogRange,
  RIVER_MIST_HEIGHT_METERS,
} from './height-river-fog.mjs';

export { resolveSceneFogRange };

const VALID_QUALITIES = new Set(['low', 'medium', 'high', 'ultra']);
const VALID_WEATHERS = new Set(['clear', 'mist', 'rain']);
const PASS_STAGE = 'afterScene';
const DEFAULT_PASS_NAME = 'g4-volumetric-atmosphere';
const MAX_RAYMARCH_STEPS = 24;
const HIGH_RAYMARCH_STEPS = 16;

// Wave 7A A1 daylight clarity budget (single source of truth for runtime shaders,
// WP-Z tuning and the analytic veil table).
//   * Clear daytime is split into optical layers, each attenuating contrast by
//     exp(-tau); layers multiply, so total transmittance T = prod(T_i), veil = 1 - T.
//   * Surface river fog (height-river-fog): exponential density, scale height 180 m
//     above river level; the morning inversion excess is confined to the lowest
//     RIVER_MIST_HEIGHT_METERS (28 m) so an aerial overlook is not veiled.
//   * Volumetric atmosphere: raymarched low river mist + far-field aerial perspective
//     starting at aerialStartMeters (250 m), plus a closed-form far-field blend in
//     the upsample pass. Rain-night keeps its 1.0 scale (G4-P1 convention).
//   * scene.fog: linear three.js fog for stock fog materials; lit materials patched by
//     CITY_HEIGHT_RIVER_FOG_V1 replace the linear fog_fragment, so scene.fog near/far
//     only gate the solar cityFogHorizon there.
export const DAYTIME_CLARITY = Object.freeze({
  riverLevelMeters: 24,
  riverMistHeightMeters: RIVER_MIST_HEIGHT_METERS,
  riverFogScaleHeightMeters: 180,
  volumetricRiverBaseHeightMeters: 0,
  aerialStartMeters: 250,
  aerialRampMeters: 50,
  clearAerialScale: 0.40,
  clearMistScale: 0.30,
  volumetricAerialStrength: 0.38,
  volumetricAerialDensityCoefficient: 0.0022,
  volumetricAerialRate: 0.0022,
  volumetricAerialRateRainNight: 0.0032,
  volumetricAerialLegacyStartMeters: 65,
  volumetricAerialRainNightStartMeters: 35,
  volumetricDaytimeMistScale: 0.55,
  volumetricDaytimeAerialScale: 0.52,
  volumetricMistDensityCoefficient: 0.012,
  volumetricMistDriftMean: 0.9,
  farFieldInscatterWeight: 0.55,
  farFieldInscatterWeightRainNight: 0.35,
  sceneFogTier: 'high',
  clearDayVeilLimits: Object.freeze({
    250: 0.04,
    400: 0.10,
    800: 0.22,
  }),
});

export const DEFAULT_VOLUMETRIC_CONFIG = Object.freeze({
  enabled: true,
  raymarchSteps: MAX_RAYMARCH_STEPS,
  scatterAnisotropy: 0.62,
  riverMistHeightMeters: RIVER_MIST_HEIGHT_METERS,
  aerialPerspectiveStrength: 0.38,
  aerialStartMeters: DAYTIME_CLARITY.aerialStartMeters,
  clearAerialScale: DAYTIME_CLARITY.clearAerialScale,
  clearMistScale: DAYTIME_CLARITY.clearMistScale,
  daytimeMistDensityScale: 0.55,
  daytimeAerialPerspectiveScale: 0.52,
  riverBaseHeight: 0,
  maxDistance: 360,
});

export const VOLUMETRIC_VERTEX_SHADER = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const SHARED_DEPTH_GLSL = /* glsl */`
uniform sampler2D uSceneDepth;
uniform vec2 uClipPlanes;
uniform float uIsOrthographic;

float linearizeDepth(float depth) {
  float nearPlane = uClipPlanes.x;
  float farPlane = uClipPlanes.y;
  if (uIsOrthographic > 0.5) {
    return mix(nearPlane, farPlane, depth);
  }
  return nearPlane / max(1.0 - depth * (1.0 - nearPlane / max(farPlane, nearPlane + 1e-4)), 1e-6);
}
`;

export const VOLUMETRIC_RAYMARCH_SHADER = /* glsl */`
${SHARED_DEPTH_GLSL}
uniform mat4 uInverseProjection;
uniform mat4 uCameraWorldMatrix;
uniform vec3 uCameraPosition;
uniform vec2 uQuarterSize;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uMistColor;
uniform vec2 uSunScreenPos;
uniform float uSunVisible;
uniform int uRaymarchSteps;
uniform float uScatterAnisotropy;
uniform float uRiverMistHeight;
uniform float uRiverBaseHeight;
uniform float uMistDensity;
uniform float uAerialPerspectiveStrength;
uniform float uDaytimeMistScale;
uniform float uDaytimeAerialScale;
uniform float uIsRainNight;
uniform float uMaxDistance;
uniform float uFrameIndex;
uniform float uAerialStart;
uniform float uClearClarity;
uniform float uClearAerialScale;
uniform float uClearMistScale;
varying vec2 vUv;

float interleavedGradientNoise(vec2 pixel) {
  vec2 shifted = pixel + vec2(uFrameIndex * 5.588238, uFrameIndex * 3.141592);
  return fract(52.9829189 * fract(dot(shifted, vec2(0.06711056, 0.00583715))));
}

float henyeyGreenstein(float cosTheta, float g) {
  float g2 = g * g;
  float denom = max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4);
  return (1.0 - g2) / (12.56637061 * pow(denom, 1.5));
}

vec3 reconstructWorldPos(vec2 uv, float depth) {
  vec4 clip = vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  vec4 view = uInverseProjection * clip;
  vec3 viewPos = view.xyz / max(abs(view.w), 1e-6);
  return (uCameraWorldMatrix * vec4(viewPos, 1.0)).xyz;
}

float sampleSunShaftVisibility(vec2 uv, float frac) {
  if (uSunVisible <= 0.001) return 0.35;
  vec2 probeUv = mix(uv, uSunScreenPos, clamp(frac * 0.65, 0.0, 0.85));
  if (probeUv.x < 0.0 || probeUv.x > 1.0 || probeUv.y < 0.0 || probeUv.y > 1.0) {
    return 0.45;
  }
  float probeDepth = texture2D(uSceneDepth, probeUv).r;
  // Sky or distant horizon along the sun vector lets Tyndall shafts pass through.
  return smoothstep(0.965, 0.9995, probeDepth);
}

void main() {
  if (uRaymarchSteps <= 0) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  float rawDepth = texture2D(uSceneDepth, vUv).r;
  bool isSky = rawDepth >= 0.99999;
  vec3 rayOrigin = uIsOrthographic > 0.5 ? reconstructWorldPos(vUv, 0.0) : uCameraPosition;
  vec3 worldTarget = reconstructWorldPos(vUv, isSky ? 1.0 : rawDepth);
  vec3 rayVec = worldTarget - rayOrigin;
  float sceneDist = length(rayVec);
  vec3 rayDir = rayVec / max(sceneDist, 1e-5);
  float marchDist = min(isSky ? uMaxDistance : sceneDist, uMaxDistance);

  if (marchDist <= 0.05) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  float stepsF = float(uRaymarchSteps);
  float stepLen = marchDist / stepsF;
  float jitter = interleavedGradientNoise(gl_FragCoord.xy);
  float cosTheta = dot(rayDir, normalize(uSunDir));
  float forwardPhase = henyeyGreenstein(cosTheta, clamp(uScatterAnisotropy, -0.92, 0.92));
  float isoPhase = 0.07957747; // 1 / (4 * PI)
  float phase = mix(isoPhase, forwardPhase, 0.78);
  float rainNight = clamp(uIsRainNight, 0.0, 1.0);
  float nightAtten = 1.0 - 0.85 * rainNight;
  float mistScale = mix(clamp(uDaytimeMistScale, 0.0, 2.0), 1.0, rainNight);
  float aerialScale = clamp(uDaytimeAerialScale, 0.0, 2.0);
  // Clear-day clarity path: exactly neutral (clarity == 0) outside clear weather and
  // always locked off in rain-night.
  float clarity = clamp(uClearClarity, 0.0, 1.0) * (1.0 - rainNight);
  float clearAerialScale = mix(1.0, clamp(uClearAerialScale, 0.0, 2.0), clarity);
  float mistScaleEffective = mix(mistScale, clamp(uClearMistScale, 0.0, 2.0), clarity);
  float aerialStart = max(uAerialStart, 0.0);
  float mistScaleHeight = max(uRiverMistHeight, 1.0);
  float baseMistDensity = max(uMistDensity, 0.0) * mistScaleEffective * 0.012;
  float aerialDensity = max(uAerialPerspectiveStrength, 0.0) * 0.0022;
  float clearAerialDensity = aerialDensity * clearAerialScale;

  vec3 inscatter = vec3(0.0);
  float transmittance = 1.0;

  for (int i = 0; i < ${MAX_RAYMARCH_STEPS}; i++) {
    if (i >= uRaymarchSteps) break;
    float frac = (float(i) + jitter) / stepsF;
    float dist = frac * marchDist;
    vec3 samplePos = rayOrigin + rayDir * dist;

    // Xiangjiang low-altitude morning/river mist exponential height falloff.
    float heightAboveRiver = max(samplePos.y - uRiverBaseHeight, 0.0);
    float riverMist = exp(-heightAboveRiver / mistScaleHeight);
    float dayAerialFactor = mix(aerialScale * 0.965, aerialScale * 1.12, exp(-heightAboveRiver / 160.0));
    float highAltAtten = mix(dayAerialFactor, 1.0, rainNight);
    float drift = 0.85 + 0.15 * sin(samplePos.x * 0.023 + samplePos.z * 0.019);
    float aerialGate = mix(1.0, smoothstep(aerialStart, aerialStart + 50.0, dist), clarity);
    float localDensity = baseMistDensity * riverMist * drift + clearAerialDensity * highAltAtten * aerialGate;

    float shaftVis = mix(0.35, sampleSunShaftVisibility(vUv, frac), uSunVisible) * nightAtten;
    vec3 sunScatter = uSunColor * (phase * mix(5.2, 4.5, rainNight) * shaftVis);
    vec3 ambientScatter = uMistColor * mix(0.26, 0.68, rainNight);
    vec3 scatterRadiance = sunScatter + ambientScatter;

    float stepExtinction = localDensity * stepLen;
    float stepTrans = exp(-stepExtinction);
    inscatter += transmittance * scatterRadiance * (1.0 - stepTrans);
    transmittance *= stepTrans;
    if (transmittance < 0.02) break;
  }

  gl_FragColor = vec4(inscatter, clamp(transmittance, 0.0, 1.0));
}
`;

export const VOLUMETRIC_DENOISE_SHADER = /* glsl */`
${SHARED_DEPTH_GLSL}
uniform sampler2D uQuarterVolumetric;
uniform vec2 uQuarterTexel;
varying vec2 vUv;

void main() {
  float centerDepth = linearizeDepth(texture2D(uSceneDepth, vUv).r);
  vec4 accum = vec4(0.0);
  float weightSum = 0.0;

  for (int dy = -1; dy <= 1; dy++) {
    for (int dx = -1; dx <= 1; dx++) {
      vec2 offset = vec2(float(dx), float(dy));
      vec2 tapUv = clamp(vUv + offset * uQuarterTexel, uQuarterTexel * 0.5, 1.0 - uQuarterTexel * 0.5);
      vec4 tapVol = texture2D(uQuarterVolumetric, tapUv);
      float tapDepth = linearizeDepth(texture2D(uSceneDepth, tapUv).r);
      float spatialWeight = exp(-0.5 * dot(offset, offset));
      float depthDiff = abs(centerDepth - tapDepth) / (0.25 + 0.04 * centerDepth);
      float depthWeight = exp(-depthDiff * depthDiff);
      float w = spatialWeight * depthWeight;
      accum += tapVol * w;
      weightSum += w;
    }
  }

  gl_FragColor = weightSum > 1e-5 ? (accum / weightSum) : texture2D(uQuarterVolumetric, vUv);
}
`;

export const VOLUMETRIC_UPSAMPLE_SHADER = /* glsl */`
${SHARED_DEPTH_GLSL}
uniform sampler2D uSceneColor;
uniform sampler2D uVolumetric;
uniform vec2 uQuarterSize;
uniform vec3 uMistColor;
uniform float uAerialPerspectiveStrength;
uniform float uDaytimeAerialScale;
uniform float uIsRainNight;
uniform float uAerialStart;
uniform float uClearClarity;
uniform float uClearAerialScale;
varying vec2 vUv;

void main() {
  vec4 sceneSample = texture2D(uSceneColor, vUv);
  float rawDepth = texture2D(uSceneDepth, vUv).r;
  float centerDepth = linearizeDepth(rawDepth);

  // Depth-aware 2x2 bilateral upsample from 1/4 resolution volumetric buffer.
  vec2 p = vUv * uQuarterSize - 0.5;
  vec2 base = floor(p) + 0.5;
  vec2 f = fract(p);

  vec4 weightedSum = vec4(0.0);
  float weightTotal = 0.0;
  vec4 nearestVol = vec4(0.0, 0.0, 0.0, 1.0);
  float minDepthDelta = 1e20;

  for (int y = 0; y < 2; y++) {
    for (int x = 0; x < 2; x++) {
      vec2 tap = vec2(float(x), float(y));
      vec2 tapUv = clamp((base + tap) / uQuarterSize, vec2(0.0), vec2(1.0));
      vec4 vol = texture2D(uVolumetric, tapUv);
      float tapDepth = linearizeDepth(texture2D(uSceneDepth, tapUv).r);
      float depthDelta = abs(centerDepth - tapDepth);
      if (depthDelta < minDepthDelta) {
        minDepthDelta = depthDelta;
        nearestVol = vol;
      }
      vec2 bilinear = mix(1.0 - f, f, tap);
      float normDelta = depthDelta / (0.20 + 0.03 * centerDepth);
      float weight = bilinear.x * bilinear.y * exp(-normDelta * normDelta);
      weightedSum += vol * weight;
      weightTotal += weight;
    }
  }

  vec4 volumetric = weightTotal > 1e-4 ? (weightedSum / weightTotal) : nearestVol;
  vec3 inscatter = volumetric.rgb;
  float transmittance = clamp(volumetric.a, 0.0, 1.0);

  // Far-field aerial perspective blending for non-sky geometry.
  if (rawDepth < 0.99999 && uAerialPerspectiveStrength > 0.0) {
    float rainNight = clamp(uIsRainNight, 0.0, 1.0);
    float aerialScale = mix(clamp(uDaytimeAerialScale, 0.0, 2.0), 1.0, rainNight);
    float clarity = clamp(uClearClarity, 0.0, 1.0) * (1.0 - rainNight);
    float aerialStart = mix(mix(65.0, max(uAerialStart, 0.0), clarity), 35.0, rainNight);
    float aerialRate = mix(0.0022, 0.0032, rainNight);
    float clearAerialScale = mix(1.0, clamp(uClearAerialScale, 0.0, 2.0), clarity);
    float aerialFactor = (1.0 - exp(-max(centerDepth - aerialStart, 0.0) * aerialRate))
      * clamp(uAerialPerspectiveStrength * aerialScale, 0.0, 1.0)
      * clearAerialScale
      * mix(0.55, 0.35, rainNight);
    inscatter += uMistColor * aerialFactor * transmittance;
    transmittance *= (1.0 - aerialFactor * 0.5);
  }

  vec3 composedRgb = sceneSample.rgb * transmittance + inscatter;
  // Strictly preserve input RGBA16F alpha (1 - reflectivity) for downstream SSR.
  gl_FragColor = vec4(composedRgb, sceneSample.a);
}
`;

function bytesPerPixelForTarget(rt) {
  if (!rt) return 0;
  const format = rt.texture?.format ?? THREE.RGBAFormat;
  const type = rt.texture?.type ?? THREE.HalfFloatType;
  let channels = 4;
  if (format === THREE.RedFormat) channels = 1;
  else if (format === THREE.RGFormat) channels = 2;
  else if (format === THREE.RGBFormat) channels = 3;

  let bytesPerChannel = 2;
  if (type === THREE.UnsignedByteType || type === THREE.ByteType) bytesPerChannel = 1;
  else if (type === THREE.FloatType || type === THREE.UnsignedIntType || type === THREE.IntType) bytesPerChannel = 4;

  const colorBpp = channels * bytesPerChannel;
  const depthBpp = rt.depthBuffer ? 4 : 0;
  const sampleFactor = 1 + Math.max(0, rt.samples ?? 0);
  return (colorBpp + depthBpp) * sampleFactor;
}

export function computeRenderTargetBytes(rt) {
  if (!rt || rt.width <= 0 || rt.height <= 0) return 0;
  return rt.width * rt.height * bytesPerPixelForTarget(rt);
}

export function computeEffectiveAerialScale(
  heightAboveRiver,
  daytimeAerialPerspectiveScale = DEFAULT_VOLUMETRIC_CONFIG.daytimeAerialPerspectiveScale,
  isRainNight = false,
) {
  if (isRainNight) return 1.0;
  const h = Math.max(Number(heightAboveRiver) || 0, 0);
  const base = THREE.MathUtils.clamp(Number(daytimeAerialPerspectiveScale) || 0, 0, 2);
  const expFactor = Math.exp(-h / 160.0);
  return base * 0.965 + (base * 1.12 - base * 0.965) * expFactor;
}

function veilClamp(value, lo, hi) {
  return Math.min(Math.max(value, lo), hi);
}

function veilSmoothstep(edge0, edge1, x) {
  const span = edge1 - edge0;
  const t = span > 0 ? veilClamp((x - edge0) / span, 0, 1) : (x >= edge1 ? 1 : 0);
  return t * t * (3 - 2 * t);
}

// Ray-averaged exp(-altitudeAboveLevel / scale), equal to the GLSL city fog factor.
function meanHeightFactor(cameraY, targetY, level, scale) {
  const start = Math.max(0, cameraY - level) / scale;
  const end = Math.max(0, targetY - level) / scale;
  const delta = Math.abs(end - start);
  const lowest = Math.min(start, end);
  const average = delta < 0.001 ? 1 - 0.5 * delta : (1 - Math.exp(-delta)) / delta;
  return Math.exp(-lowest) * average;
}

function integrateVolumetricRay({ distanceM, cameraY, targetY, clarity, rainNight, mistDensity }) {
  const C = DAYTIME_CLARITY;
  const aerialScaleEffective = rainNight ? 1 : (clarity ? C.clearAerialScale : C.volumetricDaytimeAerialScale);
  const mistScaleEffective = rainNight ? 1 : (clarity ? C.clearMistScale : C.volumetricDaytimeMistScale);
  if (distanceM <= 0) {
    return { mistOpticalDepth: 0, aerialOpticalDepth: 0, farFieldFactor: 0, aerialScaleEffective, mistScaleEffective };
  }
  const aerialBaseDensity = Math.max(C.volumetricAerialStrength, 0) * C.volumetricAerialDensityCoefficient;
  const aerialMultiplier = clarity ? C.clearAerialScale : 1;
  const mistDensityBase = Math.max(mistDensity, 0) * mistScaleEffective * C.volumetricMistDensityCoefficient;
  const aerialStart = C.aerialStartMeters;
  const ramp = Math.max(C.aerialRampMeters, 1e-3);
  const steps = 256;
  const ds = distanceM / steps;
  let mistOpticalDepth = 0;
  let aerialOpticalDepth = 0;
  for (let i = 0; i < steps; i++) {
    const s = (i + 0.5) * ds;
    const h = cameraY + (targetY - cameraY) * (s / distanceM) - C.volumetricRiverBaseHeightMeters;
    const hAbove = Math.max(h, 0);
    const dayAerialFactor =
      C.volumetricDaytimeAerialScale * 0.965
      + (C.volumetricDaytimeAerialScale * 1.12 - C.volumetricDaytimeAerialScale * 0.965) * Math.exp(-hAbove / 160);
    const highAltAtten = rainNight ? 1 : dayAerialFactor;
    const aerialGate = clarity ? veilSmoothstep(aerialStart, aerialStart + ramp, s) : 1;
    aerialOpticalDepth += aerialBaseDensity * aerialMultiplier * highAltAtten * aerialGate * ds;
    mistOpticalDepth += mistDensityBase * Math.exp(-hAbove / RIVER_MIST_HEIGHT_METERS) * C.volumetricMistDriftMean * ds;
  }
  const farStart = rainNight
    ? C.volumetricAerialRainNightStartMeters
    : (clarity ? C.aerialStartMeters : C.volumetricAerialLegacyStartMeters);
  const farRate = rainNight ? C.volumetricAerialRateRainNight : C.volumetricAerialRate;
  const farScale = rainNight ? 1 : C.volumetricDaytimeAerialScale;
  const farStrength = veilClamp(C.volumetricAerialStrength * farScale, 0, 1) * (clarity ? C.clearAerialScale : 1);
  const farWeight = rainNight ? C.farFieldInscatterWeightRainNight : C.farFieldInscatterWeight;
  const farFieldFactor = (1 - Math.exp(-Math.max(distanceM - farStart, 0) * farRate)) * farStrength * farWeight;
  return { mistOpticalDepth, aerialOpticalDepth, farFieldFactor, aerialScaleEffective, mistScaleEffective };
}

// Analytic three-layer daytime veil table for tuning and regression locks.
// Inputs: distanceM (ray distance along the line of sight), cameraY / targetY (world Y of
// the eye and the surface point), hour (0..24), weather ('clear'|'mist'|'rain').
export function resolveDaytimeVeil(params = {}) {
  const {
    distanceM = 0,
    cameraY = DAYTIME_CLARITY.riverLevelMeters,
    targetY = DAYTIME_CLARITY.riverLevelMeters,
    hour = 12,
    weather = 'clear',
  } = params ?? {};
  const C = DAYTIME_CLARITY;
  const safeDistance = Number.isFinite(distanceM) ? Math.max(0, distanceM) : 0;
  const safeCameraY = Number.isFinite(cameraY) ? cameraY : C.riverLevelMeters;
  const safeTargetY = Number.isFinite(targetY) ? targetY : C.riverLevelMeters;
  const safeHour = Number.isFinite(hour) ? ((hour % 24) + 24) % 24 : 12;
  const safeWeather = weather === 'mist' ? 'mist' : weather === 'rain' ? 'rain' : 'clear';
  const isNight = safeHour >= 18.5 || safeHour < 5.5;
  const rainNight = safeWeather === 'rain' && isNight;
  // Clear weather uses the clarity budget; mist and rain keep their previous values.
  const clarity = safeWeather === 'clear';
  const time = safeHour >= 6 && safeHour < 18 ? 'day' : 'night';
  const mistDensity = safeWeather === 'mist' ? 0.95 : safeWeather === 'rain' ? 0.72 : (isNight ? 0.42 : 0.38);

  // Layer 1: height-river-fog surface layer (180 m scale height, 28 m morning low layer).
  const fogComponents = cityFogComponents({ time, weather: safeWeather, hour: safeHour, interior: false, profileId: null });
  const level = C.riverLevelMeters;
  const heightFactor = meanHeightFactor(safeCameraY, safeTargetY, level, C.riverFogScaleHeightMeters);
  const lowHeightFactor = meanHeightFactor(safeCameraY, safeTargetY, level, RIVER_MIST_HEIGHT_METERS);
  const baseOpticalDepth = (clarity ? fogComponents.baseDensity : fogComponents.totalDensity) * safeDistance * heightFactor;
  const morningOpticalDepth = clarity
    ? fogComponents.morningExcessDensity * safeDistance * lowHeightFactor
    : 0;
  const surfaceTransmittance = Math.exp(-(baseOpticalDepth + morningOpticalDepth));

  // Layer 2: volumetric atmosphere (raymarched mist + aerial perspective + far-field blend).
  const volumetric = integrateVolumetricRay({
    distanceM: safeDistance,
    cameraY: safeCameraY,
    targetY: safeTargetY,
    clarity,
    rainNight,
    mistDensity,
  });
  const volumetricTransmittance = Math.exp(-(volumetric.mistOpticalDepth + volumetric.aerialOpticalDepth))
    * (1 - 0.5 * volumetric.farFieldFactor);

  // Layer 3: stock three.js linear fog (only applied to materials NOT patched by
  // CITY_HEIGHT_RIVER_FOG_V1; patched lit materials use the surface layer above).
  const range = resolveSceneFogRange({ tier: C.sceneFogTier, weather: safeWeather, hour: safeHour });
  const sceneFogVeil = veilSmoothstep(range.near, range.far, safeDistance);
  const sceneFogTransmittance = 1 - sceneFogVeil;

  const transmittance = surfaceTransmittance * volumetricTransmittance * sceneFogTransmittance;
  const hookedTransmittance = surfaceTransmittance * volumetricTransmittance;
  return {
    distanceM: safeDistance,
    cameraY: safeCameraY,
    targetY: safeTargetY,
    hour: safeHour,
    weather: safeWeather,
    clarity,
    rainNight,
    veil: 1 - transmittance,
    transmittance,
    surfaceFogVeil: 1 - surfaceTransmittance,
    volumetricVeil: 1 - volumetricTransmittance,
    sceneFogVeil,
    hookedMaterialsVeil: 1 - hookedTransmittance,
    layers: {
      surfaceFog: {
        veil: 1 - surfaceTransmittance,
        transmittance: surfaceTransmittance,
        opticalDepth: baseOpticalDepth + morningOpticalDepth,
        baseOpticalDepth,
        morningOpticalDepth,
        heightFactor,
        lowHeightFactor,
      },
      volumetric: {
        veil: 1 - volumetricTransmittance,
        transmittance: volumetricTransmittance,
        mistOpticalDepth: volumetric.mistOpticalDepth,
        aerialOpticalDepth: volumetric.aerialOpticalDepth,
        farFieldFactor: volumetric.farFieldFactor,
        aerialScaleEffective: volumetric.aerialScaleEffective,
        mistScaleEffective: volumetric.mistScaleEffective,
        rainNight,
      },
      sceneFog: {
        veil: sceneFogVeil,
        transmittance: sceneFogTransmittance,
        near: range.near,
        far: range.far,
        appliesToHookedMaterials: false,
      },
    },
  };
}

function createHdrTarget(width, height) {
  return new THREE.WebGLRenderTarget(Math.max(1, width), Math.max(1, height), {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    colorSpace: THREE.LinearSRGBColorSpace,
    depthBuffer: false,
    stencilBuffer: false,
    samples: 0,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
}

function makePassMaterial(fragmentShader, uniforms) {
  return new THREE.ShaderMaterial({
    vertexShader: VOLUMETRIC_VERTEX_SHADER,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    blending: THREE.NoBlending,
  });
}

function normalizeQuality(tier) {
  return VALID_QUALITIES.has(tier) ? tier : 'low';
}

function resolveRaymarchSteps(tier, config) {
  if (!config.enabled || (tier !== 'high' && tier !== 'ultra')) return 0;
  const tierCap = tier === 'ultra' ? MAX_RAYMARCH_STEPS : HIGH_RAYMARCH_STEPS;
  if (Number.isFinite(config.raymarchSteps) && config.raymarchSteps > 0) {
    return Math.min(tierCap, Math.max(1, Math.round(config.raymarchSteps)));
  }
  return tierCap;
}

function parseColor(input, target) {
  if (input == null) return;
  if (input.isColor) {
    target.copy(input);
    return;
  }
  if (typeof input === 'number' || typeof input === 'string') {
    target.set(input);
    return;
  }
  if (Array.isArray(input) && input.length >= 3) {
    target.setRGB(Number(input[0]) || 0, Number(input[1]) || 0, Number(input[2]) || 0);
    return;
  }
  if (typeof input === 'object' && Number.isFinite(input.r) && Number.isFinite(input.g) && Number.isFinite(input.b)) {
    target.setRGB(input.r, input.g, input.b);
  }
}

function parseDirection(input, target) {
  if (input == null) return;
  let x;
  let y;
  let z;
  if (input.isVector3 || (typeof input === 'object' && !Array.isArray(input))) {
    x = Number(input.x);
    y = Number(input.y);
    z = Number(input.z);
  } else if (Array.isArray(input) && input.length >= 3) {
    x = Number(input[0]);
    y = Number(input[1]);
    z = Number(input[2]);
  }
  if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
    const lenSq = x * x + y * y + z * z;
    if (lenSq > 1e-8) {
      target.set(x, y, z).normalize();
    }
  }
}

function deriveMistColor(sunColor, isRainNight, target) {
  if (isRainNight) {
    target.setRGB(0.10, 0.16, 0.27);
    target.lerp(sunColor, 0.18);
  } else {
    target.setRGB(0.46, 0.66, 0.84);
    target.lerp(sunColor, 0.28);
  }
}

function createResources(width, height) {
  const quarterWidth = Math.max(1, Math.ceil(width / 4));
  const quarterHeight = Math.max(1, Math.ceil(height / 4));

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));

  const sceneDepth = { value: null };
  const clipPlanes = { value: new THREE.Vector2(0.1, 1000) };
  const isOrthographic = { value: 0 };
  const quarterSize = { value: new THREE.Vector2(quarterWidth, quarterHeight) };
  const mistColor = { value: new THREE.Color(0.68, 0.79, 0.88) };
  const aerialPerspectiveStrength = { value: DEFAULT_VOLUMETRIC_CONFIG.aerialPerspectiveStrength };
  const daytimeMistScale = { value: DEFAULT_VOLUMETRIC_CONFIG.daytimeMistDensityScale };
  const daytimeAerialScale = { value: DEFAULT_VOLUMETRIC_CONFIG.daytimeAerialPerspectiveScale };
  const isRainNight = { value: 0 };
  const aerialStart = { value: DEFAULT_VOLUMETRIC_CONFIG.aerialStartMeters };
  const clearClarity = { value: 0 };
  const clearAerialScale = { value: DEFAULT_VOLUMETRIC_CONFIG.clearAerialScale };
  const clearMistScale = { value: DEFAULT_VOLUMETRIC_CONFIG.clearMistScale };

  const raymarchMaterial = makePassMaterial(VOLUMETRIC_RAYMARCH_SHADER, {
    uSceneDepth: sceneDepth,
    uClipPlanes: clipPlanes,
    uIsOrthographic: isOrthographic,
    uInverseProjection: { value: new THREE.Matrix4() },
    uCameraWorldMatrix: { value: new THREE.Matrix4() },
    uCameraPosition: { value: new THREE.Vector3() },
    uQuarterSize: quarterSize,
    uSunDir: { value: new THREE.Vector3(0.45, 0.65, 0.61).normalize() },
    uSunColor: { value: new THREE.Color(0xfff5e6) },
    uMistColor: mistColor,
    uSunScreenPos: { value: new THREE.Vector2(0.5, 0.5) },
    uSunVisible: { value: 1 },
    uRaymarchSteps: { value: HIGH_RAYMARCH_STEPS },
    uScatterAnisotropy: { value: DEFAULT_VOLUMETRIC_CONFIG.scatterAnisotropy },
    uRiverMistHeight: { value: DEFAULT_VOLUMETRIC_CONFIG.riverMistHeightMeters },
    uRiverBaseHeight: { value: DEFAULT_VOLUMETRIC_CONFIG.riverBaseHeight },
    uMistDensity: { value: 0.45 },
    uAerialPerspectiveStrength: aerialPerspectiveStrength,
    uDaytimeMistScale: daytimeMistScale,
    uDaytimeAerialScale: daytimeAerialScale,
    uIsRainNight: isRainNight,
    uAerialStart: aerialStart,
    uClearClarity: clearClarity,
    uClearAerialScale: clearAerialScale,
    uClearMistScale: clearMistScale,
    uMaxDistance: { value: DEFAULT_VOLUMETRIC_CONFIG.maxDistance },
    uFrameIndex: { value: 0 },
  });

  const denoiseMaterial = makePassMaterial(VOLUMETRIC_DENOISE_SHADER, {
    uSceneDepth: sceneDepth,
    uClipPlanes: clipPlanes,
    uIsOrthographic: isOrthographic,
    uQuarterVolumetric: { value: null },
    uQuarterTexel: { value: new THREE.Vector2(1 / quarterWidth, 1 / quarterHeight) },
  });

  const upsampleMaterial = makePassMaterial(VOLUMETRIC_UPSAMPLE_SHADER, {
    uSceneDepth: sceneDepth,
    uClipPlanes: clipPlanes,
    uIsOrthographic: isOrthographic,
    uSceneColor: { value: null },
    uVolumetric: { value: null },
    uQuarterSize: quarterSize,
    uMistColor: mistColor,
    uAerialPerspectiveStrength: aerialPerspectiveStrength,
    uDaytimeAerialScale: daytimeAerialScale,
    uIsRainNight: isRainNight,
    uAerialStart: aerialStart,
    uClearClarity: clearClarity,
    uClearAerialScale: clearAerialScale,
  });

  const scene = new THREE.Scene();
  const screenCamera = new THREE.Camera();
  const mesh = new THREE.Mesh(geometry, raymarchMaterial);
  mesh.frustumCulled = false;
  scene.add(mesh);

  const quarterTarget = createHdrTarget(quarterWidth, quarterHeight);
  const denoiseTarget = createHdrTarget(quarterWidth, quarterHeight);
  const outputTarget = createHdrTarget(width, height);

  return {
    geometry,
    scene,
    screenCamera,
    mesh,
    raymarchMaterial,
    denoiseMaterial,
    upsampleMaterial,
    quarterTarget,
    denoiseTarget,
    outputTarget,
    outputTargetAlt: null,
  };
}

export function createG4VolumetricAtmosphere(renderPipeline, options = {}) {
  const passName = typeof options.passName === 'string' && options.passName.trim()
    ? options.passName.trim()
    : DEFAULT_PASS_NAME;

  let quality = 'low';
  let disposed = false;
  let removePass;
  let resources;
  let frameIndex = 0;
  let lastFrameDrawCalls = 0;

  const config = {
    ...DEFAULT_VOLUMETRIC_CONFIG,
    riverBaseHeight: Number.isFinite(options.riverBaseHeight)
      ? options.riverBaseHeight
      : DEFAULT_VOLUMETRIC_CONFIG.riverBaseHeight,
    maxDistance: Number.isFinite(options.maxDistance) && options.maxDistance > 0
      ? options.maxDistance
      : DEFAULT_VOLUMETRIC_CONFIG.maxDistance,
  };

  const weather = {
    sunDir: new THREE.Vector3(0.45, 0.65, 0.61).normalize(),
    color: new THREE.Color(0xfff5e6),
    mistColor: new THREE.Color(),
    customMistColor: false,
    mistDensity: 0.45,
    isRainNight: false,
    // Unknown until the caller reports a weather mode: the clear-day clarity path stays
    // strictly neutral (uClearClarity = 0) so existing callers keep HEAD-identical output.
    weather: null,
  };
  deriveMistColor(weather.color, weather.isRainNight, weather.mistColor);

  const sunWorldPoint = new THREE.Vector3();
  const sunNdc = new THREE.Vector3();
  const viewForward = new THREE.Vector3();

  function isActive() {
    return !disposed && config.enabled && (quality === 'high' || quality === 'ultra');
  }

  function release() {
    if (!resources) {
      lastFrameDrawCalls = 0;
      return;
    }
    const {
      geometry,
      raymarchMaterial,
      denoiseMaterial,
      upsampleMaterial,
      quarterTarget,
      denoiseTarget,
      outputTarget,
      outputTargetAlt,
    } = resources;
    raymarchMaterial.uniforms.uSceneDepth.value = null;
    denoiseMaterial.uniforms.uQuarterVolumetric.value = null;
    upsampleMaterial.uniforms.uSceneColor.value = null;
    upsampleMaterial.uniforms.uVolumetric.value = null;
    for (const resource of [
      geometry,
      raymarchMaterial,
      denoiseMaterial,
      upsampleMaterial,
      quarterTarget,
      denoiseTarget,
      outputTarget,
      outputTargetAlt,
    ]) {
      resource?.dispose();
    }
    resources = undefined;
    lastFrameDrawCalls = 0;
  }

  function syncPassRegistration() {
    if (isActive()) {
      if (!removePass && renderPipeline && typeof renderPipeline.addPass === 'function') {
        removePass = renderPipeline.addPass(PASS_STAGE, volumetricPass, passName);
      }
    } else {
      if (removePass) {
        removePass();
        removePass = undefined;
      }
      release();
    }
  }

  function computeAllocatedBytes() {
    if (!resources) return 0;
    return computeRenderTargetBytes(resources.quarterTarget)
      + computeRenderTargetBytes(resources.denoiseTarget)
      + computeRenderTargetBytes(resources.outputTarget)
      + computeRenderTargetBytes(resources.outputTargetAlt);
  }

  function volumetricPass({ renderer, camera, depthTexture, resolution, colorTexture, colorTarget }) {
    lastFrameDrawCalls = 0;
    if (!isActive() || !renderer || !depthTexture || !colorTexture) return;
    const isPerspective = Boolean(camera?.isPerspectiveCamera);
    const isOrthographic = Boolean(camera?.isOrthographicCamera);
    if ((!isPerspective && !isOrthographic) || camera.reversedDepth) return;
    const width = Math.floor(resolution?.x ?? 0);
    const height = Math.floor(resolution?.y ?? 0);
    if (width <= 0 || height <= 0) return;

    const steps = resolveRaymarchSteps(quality, config);
    if (steps <= 0) return;

    resources ??= createResources(width, height);
    const {
      scene,
      screenCamera,
      mesh,
      raymarchMaterial,
      denoiseMaterial,
      upsampleMaterial,
      quarterTarget,
      denoiseTarget,
      outputTarget,
    } = resources;

    // Anti-feedback-loop alias double buffering: switch to lazy-allocated alt target when input aliases primary output.
    const primaryAliasesInput = colorTexture === outputTarget.texture || colorTarget === outputTarget;
    let activeOut = outputTarget;
    if (primaryAliasesInput) {
      resources.outputTargetAlt ??= createHdrTarget(width, height);
      activeOut = resources.outputTargetAlt;
    }

    const quarterWidth = Math.max(1, Math.ceil(width / 4));
    const quarterHeight = Math.max(1, Math.ceil(height / 4));
    if (quarterTarget.width !== quarterWidth || quarterTarget.height !== quarterHeight) {
      quarterTarget.setSize(quarterWidth, quarterHeight);
      denoiseTarget.setSize(quarterWidth, quarterHeight);
    }
    if (outputTarget.width !== width || outputTarget.height !== height) {
      outputTarget.setSize(width, height);
    }
    if (resources.outputTargetAlt && (resources.outputTargetAlt.width !== width || resources.outputTargetAlt.height !== height)) {
      resources.outputTargetAlt.setSize(width, height);
    }

    // Project sun direction to screen UV for Tyndall shaft visibility probing.
    camera.getWorldDirection(viewForward);
    const sunAlign = viewForward.dot(weather.sunDir);
    const sunVisible = THREE.MathUtils.clamp((sunAlign + 0.15) / 0.55, 0, 1);
    sunWorldPoint.copy(camera.position).addScaledVector(weather.sunDir, Math.max(camera.far * 0.5, 100));
    sunNdc.copy(sunWorldPoint).project(camera);

    const ru = raymarchMaterial.uniforms;
    ru.uSceneDepth.value = depthTexture;
    ru.uClipPlanes.value.set(camera.near, camera.far);
    ru.uIsOrthographic.value = isOrthographic ? 1 : 0;
    ru.uInverseProjection.value.copy(camera.projectionMatrixInverse);
    ru.uCameraWorldMatrix.value.copy(camera.matrixWorld);
    ru.uCameraPosition.value.copy(camera.position);
    ru.uQuarterSize.value.set(quarterWidth, quarterHeight);
    ru.uSunDir.value.copy(weather.sunDir);
    ru.uSunColor.value.copy(weather.color);
    ru.uMistColor.value.copy(weather.mistColor);
    ru.uSunScreenPos.value.set(sunNdc.x * 0.5 + 0.5, sunNdc.y * 0.5 + 0.5);
    ru.uSunVisible.value = sunVisible;
    ru.uRaymarchSteps.value = steps;
    ru.uScatterAnisotropy.value = config.scatterAnisotropy;
    ru.uRiverMistHeight.value = config.riverMistHeightMeters;
    ru.uRiverBaseHeight.value = config.riverBaseHeight;
    ru.uMistDensity.value = weather.mistDensity;
    ru.uAerialPerspectiveStrength.value = config.aerialPerspectiveStrength;
    ru.uDaytimeMistScale.value = config.daytimeMistDensityScale;
    ru.uDaytimeAerialScale.value = config.daytimeAerialPerspectiveScale;
    ru.uIsRainNight.value = weather.isRainNight ? 1 : 0;
    // Clear-day clarity: neutral (0) for unknown/mist/rain weather and rain-night; the
    // uniform objects below are shared with the upsample material.
    ru.uAerialStart.value = config.aerialStartMeters;
    ru.uClearClarity.value = weather.weather === 'clear' && !weather.isRainNight ? 1 : 0;
    ru.uClearAerialScale.value = config.clearAerialScale;
    ru.uClearMistScale.value = config.clearMistScale;
    ru.uMaxDistance.value = Math.min(config.maxDistance, Math.max(camera.far, 1));
    ru.uFrameIndex.value = frameIndex;
    frameIndex = (frameIndex + 1) % 64;

    const du = denoiseMaterial.uniforms;
    du.uQuarterVolumetric.value = quarterTarget.texture;
    du.uQuarterTexel.value.set(1 / quarterWidth, 1 / quarterHeight);

    const uu = upsampleMaterial.uniforms;
    uu.uSceneColor.value = colorTexture;
    uu.uVolumetric.value = denoiseTarget.texture;

    const previousTarget = renderer.getRenderTarget?.() ?? null;
    const previousFace = renderer.getActiveCubeFace?.() ?? 0;
    const previousMip = renderer.getActiveMipmapLevel?.() ?? 0;
    const previousAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    try {
      // Pass 1: 1/4-res volumetric raymarch (strictly into internal quarterTarget).
      mesh.material = raymarchMaterial;
      renderer.setRenderTarget(quarterTarget);
      renderer.render(scene, screenCamera);

      // Pass 2: 1/4-res depth-aware bilateral denoise (strictly into internal denoiseTarget).
      mesh.material = denoiseMaterial;
      renderer.setRenderTarget(denoiseTarget);
      renderer.render(scene, screenCamera);

      // Pass 3: Full-res depth-aware bilateral upsample & HDR composite into isolated non-aliasing output target.
      mesh.material = upsampleMaterial;
      renderer.setRenderTarget(activeOut);
      renderer.render(scene, screenCamera);

      lastFrameDrawCalls = 3;
      return activeOut;
    } finally {
      renderer.setRenderTarget(previousTarget, previousFace, previousMip);
      renderer.autoClear = previousAutoClear;
      ru.uSceneDepth.value = null;
      uu.uSceneColor.value = null;
    }
  }

  function setQuality(tier) {
    if (disposed) return;
    quality = normalizeQuality(tier);
    syncPassRegistration();
  }

  function setConfig(slot) {
    if (disposed) return;
    if (slot == null) {
      Object.assign(config, DEFAULT_VOLUMETRIC_CONFIG);
      syncPassRegistration();
      return;
    }
    if (typeof slot !== 'object') {
      throw new TypeError('setConfig expects an object or null');
    }
    if (typeof slot.enabled === 'boolean') {
      config.enabled = slot.enabled;
    }
    if (Number.isFinite(slot.raymarchSteps) && slot.raymarchSteps >= 0) {
      config.raymarchSteps = Math.round(slot.raymarchSteps);
    }
    if (Number.isFinite(slot.scatterAnisotropy)) {
      config.scatterAnisotropy = THREE.MathUtils.clamp(slot.scatterAnisotropy, -0.92, 0.92);
    }
    if (Number.isFinite(slot.riverMistHeightMeters) && slot.riverMistHeightMeters > 0) {
      config.riverMistHeightMeters = slot.riverMistHeightMeters;
    }
    if (Number.isFinite(slot.aerialPerspectiveStrength)) {
      config.aerialPerspectiveStrength = THREE.MathUtils.clamp(slot.aerialPerspectiveStrength, 0, 1);
    }
    if (Number.isFinite(slot.aerialStartMeters) && slot.aerialStartMeters >= 0) {
      config.aerialStartMeters = slot.aerialStartMeters;
    }
    if (Number.isFinite(slot.clearAerialScale)) {
      config.clearAerialScale = THREE.MathUtils.clamp(slot.clearAerialScale, 0, 2);
    }
    if (Number.isFinite(slot.clearMistScale)) {
      config.clearMistScale = THREE.MathUtils.clamp(slot.clearMistScale, 0, 2);
    }
    if (Number.isFinite(slot.daytimeMistDensityScale)) {
      config.daytimeMistDensityScale = THREE.MathUtils.clamp(slot.daytimeMistDensityScale, 0, 2);
    }
    if (Number.isFinite(slot.daytimeAerialPerspectiveScale)) {
      config.daytimeAerialPerspectiveScale = THREE.MathUtils.clamp(slot.daytimeAerialPerspectiveScale, 0, 2);
    }
    if (Number.isFinite(slot.riverBaseHeight)) {
      config.riverBaseHeight = slot.riverBaseHeight;
    }
    if (Number.isFinite(slot.maxDistance) && slot.maxDistance > 0) {
      config.maxDistance = slot.maxDistance;
    }
    syncPassRegistration();
  }

  function setWeather(mode) {
    if (disposed) return;
    if (VALID_WEATHERS.has(mode)) weather.weather = mode;
  }

  function setSunAndWeather({ sunDir, color, mistColor, mistDensity, isRainNight, weather: weatherMode } = {}) {
    if (disposed) return;
    parseDirection(sunDir, weather.sunDir);
    parseColor(color, weather.color);
    if (typeof weatherMode === 'string' && VALID_WEATHERS.has(weatherMode)) {
      weather.weather = weatherMode;
    }
    if (typeof isRainNight === 'boolean') {
      weather.isRainNight = isRainNight;
    }
    if (mistColor != null) {
      parseColor(mistColor, weather.mistColor);
      weather.customMistColor = true;
    } else if (!weather.customMistColor || color != null || typeof isRainNight === 'boolean') {
      weather.customMistColor = false;
      deriveMistColor(weather.color, weather.isRainNight, weather.mistColor);
    }
    if (Number.isFinite(mistDensity)) {
      weather.mistDensity = THREE.MathUtils.clamp(mistDensity, 0, 4);
    }
  }

  function evidence() {
    const active = isActive();
    const allocatedBytes = computeAllocatedBytes();
    const quarterBytes = computeRenderTargetBytes(resources?.quarterTarget);
    const denoiseBytes = computeRenderTargetBytes(resources?.denoiseTarget);
    const outputBytes = computeRenderTargetBytes(resources?.outputTarget);
    const outputAltBytes = computeRenderTargetBytes(resources?.outputTargetAlt);
    const targetCount = resources ? (resources.outputTargetAlt ? 4 : 3) : 0;
    return {
      active,
      disposed,
      stage: PASS_STAGE,
      passName,
      quality,
      enabled: config.enabled,
      raymarchSteps: resolveRaymarchSteps(quality, config),
      scatterAnisotropy: config.scatterAnisotropy,
      riverMistHeightMeters: config.riverMistHeightMeters,
      aerialPerspectiveStrength: config.aerialPerspectiveStrength,
      aerialStartMeters: config.aerialStartMeters,
      clearAerialScale: config.clearAerialScale,
      clearMistScale: config.clearMistScale,
      weather: weather.weather,
      clearClarityActive: weather.weather === 'clear' && !weather.isRainNight,
      daytimeMistDensityScale: config.daytimeMistDensityScale,
      daytimeAerialPerspectiveScale: config.daytimeAerialPerspectiveScale,
      mistDensity: weather.mistDensity,
      effectiveMistDensity: weather.isRainNight
        ? weather.mistDensity
        : weather.mistDensity * config.daytimeMistDensityScale,
      effectiveAerialPerspectiveStrength: weather.isRainNight
        ? config.aerialPerspectiveStrength
        : config.aerialPerspectiveStrength * config.daytimeAerialPerspectiveScale,
      isRainNight: weather.isRainNight,
      sunDir: [weather.sunDir.x, weather.sunDir.y, weather.sunDir.z],
      colorHex: `#${weather.color.getHexString()}`,
      mistColorHex: `#${weather.mistColor.getHexString()}`,
      pointLights: 0,
      outputIsolated: true,
      preservesAlpha: true,
      drawCallsPerFrame: active ? 3 : 0,
      lastFrameDrawCalls,
      allocatedBytes,
      bytes: allocatedBytes,
      targets: {
        count: targetCount,
        quarter: resources
          ? { width: resources.quarterTarget.width, height: resources.quarterTarget.height, bytes: quarterBytes }
          : null,
        denoise: resources
          ? { width: resources.denoiseTarget.width, height: resources.denoiseTarget.height, bytes: denoiseBytes }
          : null,
        output: resources
          ? { width: resources.outputTarget.width, height: resources.outputTarget.height, bytes: outputBytes }
          : null,
        outputAlt: resources?.outputTargetAlt
          ? { width: resources.outputTargetAlt.width, height: resources.outputTargetAlt.height, bytes: outputAltBytes }
          : null,
      },
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (removePass) {
      removePass();
      removePass = undefined;
    }
    release();
  }

  if (options.config != null) {
    setConfig(options.config);
  }
  if (options.quality != null) {
    setQuality(options.quality);
  }

  return {
    setQuality,
    setConfig,
    setWeather,
    setSunAndWeather,
    release,
    dispose,
    evidence,
    get allocatedBytes() {
      return computeAllocatedBytes();
    },
    get bytes() {
      return computeAllocatedBytes();
    },
  };
}
