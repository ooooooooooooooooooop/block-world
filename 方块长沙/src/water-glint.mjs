import * as THREE from 'three';
import {
  G4_WATER_DAY_PARAMS,
  MAX_SRGB_SATURATION,
  clampSrgbSaturation,
  computeSrgbSaturation,
  computeDayWindLayer,
  safeUniformNumber,
} from './water-day-params.mjs';

// WP-A7: physically motivated wind-ripple micro normals + sun glint path for the Xiangjiang water.
// K2 shader patch chain: wraps material.onBeforeCompile (calling the original hook), only replaces
// exact `#include <...>` anchors, and is idempotent across repeated applyWaterGlint() calls.
// The night neon reflection shaders live in city-water.mjs / g4-water-micro-detail.mjs and are untouched.

export const WATER_GLINT_VERSION = 1;
export const WATER_GLINT_PROGRAM_CACHE_KEY = 'water-glint-v1';

const DEFAULT_ON_BEFORE_COMPILE = THREE.Material.prototype.onBeforeCompile;
const DEFAULT_CUSTOM_PROGRAM_CACHE_KEY = THREE.Material.prototype.customProgramCacheKey;

export const WATER_GLINT_QUALITY_TIERS = Object.freeze({
  ultra: Object.freeze({ enabled: true, windLayers: 3, sparkle: true, gain: 1.0 }),
  high: Object.freeze({ enabled: true, windLayers: 3, sparkle: true, gain: 1.0 }),
  medium: Object.freeze({ enabled: true, windLayers: 2, sparkle: true, gain: 0.95 }),
  low: Object.freeze({ enabled: false, windLayers: 0, sparkle: false, gain: 0 }),
});

// Weather attenuation for the sun glint path. Rain/mist keep only a restrained remnant.
export const WATER_GLINT_WEATHER_ATTENUATION = Object.freeze({
  clear: 1.0,
  mist: 0.4,
  rain: 0.12,
});

// Sun elevation (degrees) gate: glint is fully off at/below 3 deg and ramps in up to 7 deg.
export const WATER_GLINT_SUN_ELEVATION_MIN_DEG = G4_WATER_DAY_PARAMS.glintSunElevationMinDeg;
export const WATER_GLINT_SUN_ELEVATION_FULL_DEG = G4_WATER_DAY_PARAMS.glintSunElevationFullDeg;

// Sparkle cell size contract: a cell is ~1.5 px tall at 1344x756 with a 55 deg vertical FOV.
export const WATER_GLINT_SPARKLE_REFERENCE = Object.freeze({
  resolutionWidth: 1344,
  resolutionHeight: 756,
  verticalFovDeg: 55,
  cellMeters: G4_WATER_DAY_PARAMS.sparkleCellMeters,
  targetPixels: 1.5,
  referenceDistanceMeters: Number(
    (
      (G4_WATER_DAY_PARAMS.sparkleCellMeters * 756) /
      (2 * 1.5 * Math.tan((55 * Math.PI) / 360))
    ).toFixed(2)
  ),
});

export const WATER_GLINT_SUN_DEFAULT = Object.freeze([0.32, 0.34, -0.88]);
export const WATER_GLINT_COLOUR_DEFAULT = 0xfff1d6;

export const WATER_GLINT_VERTEX_PARS = /* glsl */`
varying vec3 vWaterGlintWorldPos;
`;

export const WATER_GLINT_VERTEX_BODY = /* glsl */`
vWaterGlintWorldPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
`;

export const WATER_GLINT_FRAGMENT_PARS = /* glsl */`
uniform float uWG_Enabled;
uniform float uWG_Time;
uniform float uWG_WindLayers;
uniform vec3 uWG_SunDir;
uniform vec3 uWG_SunColor;
uniform float uWG_SunIntensity;
uniform float uWG_AtmoFade;
uniform vec2 uWG_WindDir;
uniform float uWG_WindAmp;
uniform float uWG_Roughness;
uniform float uWG_SparkleGain;
uniform float uWG_SparkleCell;
varying vec3 vWaterGlintWorldPos;
`;

export const WATER_GLINT_FRAGMENT_BODY = /* glsl */`
{
  if (uWG_Enabled > 0.5) {
    vec2 wgPxz = vWaterGlintWorldPos.xz;
    vec3 wgToCam = cameraPosition - vWaterGlintWorldPos;
    float wgViewDist = length(wgToCam);
    vec3 wgV = wgToCam / max(wgViewDist, 1e-4);

    // Backlight gate: when the sun sits behind the camera (same horizontal azimuth as the
    // surface-to-camera vector) the sun glint path is exactly zero.
    vec2 wgLxz = uWG_SunDir.xz;
    vec2 wgVxz = wgV.xz;
    float wgLh = length(wgLxz);
    float wgVh = length(wgVxz);
    float wgAzimuth = (wgLh > 1e-4 && wgVh > 1e-4)
      ? smoothstep(0.0, 0.15, clamp(-dot(wgLxz, wgVxz) / (wgLh * wgVh), -1.0, 1.0))
      : 0.0;

    // 2-3 layers of world-space directional wind ripples: wavelengths 2.6 m / 1.1 m / 0.42 m.
    // Deep-water dispersion omega = sqrt(g * k) keeps crests travelling at physical speed.
    vec2 wgDir = length(uWG_WindDir) > 1e-4 ? normalize(uWG_WindDir) : vec2(0.55, 0.83);
    vec2 wgDir2 = normalize(vec2(wgDir.x * 0.82 - wgDir.y * 0.57, wgDir.x * 0.57 + wgDir.y * 0.82));
    vec2 wgDir3 = normalize(vec2(wgDir.x * 0.64 + wgDir.y * 0.77, -wgDir.x * 0.77 + wgDir.y * 0.64));
    float wgK1 = 6.2831853 / 2.6;
    float wgK2 = 6.2831853 / 1.1;
    float wgK3 = 6.2831853 / 0.42;
    float wgPh1 = dot(wgPxz, wgDir) * wgK1 - uWG_Time * 4.87;
    float wgPh2 = dot(wgPxz, wgDir2) * wgK2 - uWG_Time * 7.49;
    float wgPh3 = dot(wgPxz, wgDir3) * wgK3 - uWG_Time * 12.11;
    float wgW1 = 1.0 - smoothstep(0.55, 1.45, fwidth(wgPh1));
    float wgW2 = (uWG_WindLayers > 1.5 ? 1.0 : 0.0) * (1.0 - smoothstep(0.55, 1.45, fwidth(wgPh2)));
    float wgW3 = (uWG_WindLayers > 2.5 ? 1.0 : 0.0) * (1.0 - smoothstep(0.55, 1.45, fwidth(wgPh3)));
    float wgAmp = clamp(uWG_WindAmp, 0.0, 2.0);
    float wgMacroFade = 1.0 - smoothstep(120.0, 420.0, wgViewDist);
    vec2 wgSlope = (
      wgDir * (wgW1 * 0.035 * cos(wgPh1)) +
      wgDir2 * (wgW2 * 0.026 * cos(wgPh2)) +
      wgDir3 * (wgW3 * 0.016 * cos(wgPh3))
    ) * wgAmp * wgMacroFade;
    vec3 wgN = normalize(vec3(-wgSlope.x, 1.0, -wgSlope.y));

    // Microfacet GGX specular lobe (Smith-Schlick visibility, Schlick Fresnel F0 = 0.02).
    vec3 wgH = normalize(wgV + uWG_SunDir);
    float wgNdotH = max(dot(wgN, wgH), 0.0);
    float wgNdotL = max(dot(wgN, uWG_SunDir), 0.0);
    float wgNdotV = max(dot(wgN, wgV), 1e-3);
    float wgRough = clamp(uWG_Roughness, 0.02, 1.0);
    float wgAlpha = wgRough * wgRough;
    float wgAlpha2 = wgAlpha * wgAlpha;
    float wgDDen = wgNdotH * wgNdotH * (wgAlpha2 - 1.0) + 1.0;
    float wgD = wgAlpha2 / max(3.14159265 * wgDDen * wgDDen, 1e-5);
    float wgK = wgAlpha * 0.5;
    float wgG = (wgNdotL / (wgNdotL * (1.0 - wgK) + wgK + 1e-5))
              * (wgNdotV / (wgNdotV * (1.0 - wgK) + wgK + 1e-5));
    float wgGgx = wgD * wgG / max(4.0 * wgNdotL * wgNdotV, 1e-4) * wgNdotL;
    float wgFresnel = 0.02 + 0.98 * pow(1.0 - clamp(dot(wgH, wgV), 0.0, 1.0), 5.0);
    float wgSpec = min(wgGgx * wgFresnel, 4.0);

    // Thresholded sparkle: world-grid anchored cells (1-2 px at 1344x756 reference), with
    // per-cell phases that evolve continuously in time (no per-frame randomness).
    vec2 wgPx = fwidth(wgPxz);
    float wgFoot = max(max(wgPx.x, wgPx.y), 1e-4);
    float wgCellPx = uWG_SparkleCell / wgFoot;
    float wgSparkleLod = smoothstep(0.75, 1.25, wgCellPx) * (1.0 - smoothstep(2.25, 3.5, wgCellPx));
    vec2 wgCell = floor(wgPxz / max(uWG_SparkleCell, 1e-3));
    vec3 wgHash = fract(vec3(wgCell.xyx) * vec3(0.1031, 0.1030, 0.0973));
    wgHash += dot(wgHash, wgHash.yzx + 33.33);
    wgHash = fract((wgHash.xxy + wgHash.yzz) * wgHash.zyx);
    float wgPhase = uWG_Time * (1.6 + 2.4 * wgHash.y) + wgHash.z * 6.2831853;
    float wgTwinkle = 0.5 + 0.5 * sin(wgPhase);
    float wgSparkle = smoothstep(0.78, 0.98, wgTwinkle) * wgSparkleLod * uWG_SparkleGain;

    float wgEnv = uWG_Enabled * uWG_AtmoFade * uWG_SunIntensity * wgAzimuth;
    float wgEnergy = wgSpec * (1.0 + wgSparkle * 2.2) * wgEnv;
    float wgGlint = wgEnergy / (1.0 + wgEnergy * 0.55);
    gl_FragColor.rgb = min(gl_FragColor.rgb + uWG_SunColor * wgGlint, vec3(0.98));
  }
}
`;

function clampFinite(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function smoothstep(edge0, edge1, x) {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function hashCompileSource(source) {
  const text = String(source ?? '');
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16)}${(h2 >>> 0).toString(16)}`;
}

export function normalizeWaterGlintQuality(quality) {
  const key = typeof quality === 'string' ? quality.trim().toLowerCase() : 'high';
  return Object.hasOwn(WATER_GLINT_QUALITY_TIERS, key) ? key : 'high';
}

export function normalizeWaterGlintWeather(weather) {
  const key = typeof weather === 'string' ? weather.trim().toLowerCase() : 'clear';
  return Object.hasOwn(WATER_GLINT_WEATHER_ATTENUATION, key) ? key : 'clear';
}

export function normalizeWaterGlintSunDir(dir, out = new THREE.Vector3()) {
  let x;
  let y;
  let z;
  if (Array.isArray(dir)) {
    [x, y, z] = dir;
  } else if (dir && typeof dir === 'object') {
    ({ x, y, z } = dir);
  }
  const nx = Number(x);
  const ny = Number(y);
  const nz = Number(z);
  let vx = nx;
  let vy = ny;
  let vz = nz;
  let len = Math.hypot(vx, vy, vz);
  if (!Number.isFinite(len) || len < 1e-6) {
    [vx, vy, vz] = WATER_GLINT_SUN_DEFAULT;
    len = Math.hypot(vx, vy, vz);
  }
  return out.set(vx / len, vy / len, vz / len);
}

// Pure, testable mirror of the shader's sun-facing gate: returns 0 when the sun sits behind
// the camera (light + view lie on the same horizontal side), 1 when it lies across the water.
export function computeWaterGlintBacklight(sunDir, viewDir) {
  const sun = normalizeWaterGlintSunDir(sunDir, new THREE.Vector3());
  const lx = sun.x;
  const lz = sun.z;
  const vx = Number(viewDir?.x);
  const vz = Number(viewDir?.z);
  if (!Number.isFinite(vx) || !Number.isFinite(vz)) return 0;
  const lh = Math.hypot(lx, lz);
  const vh = Math.hypot(vx, vz);
  if (lh < 1e-4 || vh < 1e-4) return 0;
  const cosAz = (lx * vx + lz * vz) / (lh * vh);
  return smoothstep(0.0, 0.15, Math.min(1, Math.max(-1, -cosAz)));
}

// Pure atmosphere evaluation (sun elevation gate + weather attenuation + saturation-clamped sun colour).
export function computeWaterGlintAtmosphere({
  sunDir,
  weather = 'clear',
  sunColour = WATER_GLINT_COLOUR_DEFAULT,
  sunIntensity = 1,
} = {}) {
  const dir = normalizeWaterGlintSunDir(sunDir, new THREE.Vector3());
  const elevationDeg = (Math.asin(Math.min(1, Math.max(-1, dir.y))) * 180) / Math.PI;
  const elevationFactor = smoothstep(
    WATER_GLINT_SUN_ELEVATION_MIN_DEG,
    WATER_GLINT_SUN_ELEVATION_FULL_DEG,
    elevationDeg
  );
  const weatherKey = normalizeWaterGlintWeather(weather);
  const weatherFactor = WATER_GLINT_WEATHER_ATTENUATION[weatherKey];
  const intensity = clampFinite(sunIntensity, 0, 4, 1);
  const clampedColour = clampSrgbSaturation(sunColour, MAX_SRGB_SATURATION);
  const colour = new THREE.Color().setRGB(clampedColour.r, clampedColour.g, clampedColour.b);
  const colourSaturation = computeSrgbSaturation(colour);
  const atmoFade = elevationFactor * weatherFactor;
  return {
    sunDir: dir,
    elevationDeg,
    elevationFactor,
    weather: weatherKey,
    weatherFactor,
    sunIntensity: intensity,
    atmoFade,
    gain: atmoFade * intensity,
    colour,
    colourSaturation,
  };
}

// Pixel height of one world-anchored sparkle cell at a given view distance.
export function waterGlintSparklePixelsAtDistance(distanceMeters, {
  resolutionHeight = WATER_GLINT_SPARKLE_REFERENCE.resolutionHeight,
  verticalFovDeg = WATER_GLINT_SPARKLE_REFERENCE.verticalFovDeg,
  cellMeters = WATER_GLINT_SPARKLE_REFERENCE.cellMeters,
} = {}) {
  const dist = Math.max(1e-3, Number.isFinite(Number(distanceMeters)) ? Number(distanceMeters) : 1);
  const height = Math.max(1, Number.isFinite(Number(resolutionHeight)) ? Number(resolutionHeight) : 756);
  const fov = clampFinite(verticalFovDeg, 1, 179, 55);
  const cell = Math.max(1e-4, Number.isFinite(Number(cellMeters)) ? Number(cellMeters) : 0.14);
  return (cell * height) / (2 * dist * Math.tan((fov * Math.PI) / 360));
}

export function applyWaterGlint(material, options = {}) {
  if (!material || typeof material !== 'object') {
    throw new TypeError('Three.js Material instance is required');
  }
  const opts = options ?? {};
  const { quality = 'high', enabled = false, roughness, sparkleGain } = opts;

  const existingHandle = material.userData?.waterGlintHandle;
  if (existingHandle?.applied) {
    const next = {};
    if (Object.hasOwn(opts, 'quality')) next.quality = opts.quality;
    if (Object.hasOwn(opts, 'enabled')) next.enabled = opts.enabled;
    if (opts.roughness !== undefined) next.roughness = opts.roughness;
    if (opts.sparkleGain !== undefined) next.sparkleGain = opts.sparkleGain;
    existingHandle.configure(next);
    return existingHandle;
  }

  const tierName = normalizeWaterGlintQuality(quality);
  const tier = WATER_GLINT_QUALITY_TIERS[tierName];

  const initialSunColour = clampSrgbSaturation(WATER_GLINT_COLOUR_DEFAULT, MAX_SRGB_SATURATION);
  const uniforms = {
    uWG_Enabled: { value: 0 },
    uWG_Time: { value: 0 },
    uWG_WindLayers: { value: tier.windLayers },
    uWG_SunDir: { value: new THREE.Vector3(...WATER_GLINT_SUN_DEFAULT).normalize() },
    uWG_SunColor: { value: new THREE.Color().setRGB(initialSunColour.r, initialSunColour.g, initialSunColour.b) },
    uWG_SunIntensity: { value: 1 },
    uWG_AtmoFade: { value: 0 },
    uWG_WindDir: { value: new THREE.Vector2(Math.sin(0.42), Math.cos(0.42)) },
    uWG_WindAmp: { value: computeDayWindLayer({ qualityTier: tierName, windSpeed: 1.0 }).windAmplitude },
    uWG_Roughness: { value: clampFinite(roughness, 0.02, 1.0, G4_WATER_DAY_PARAMS.glintRoughness) },
    uWG_SparkleGain: { value: tier.sparkle ? clampFinite(sparkleGain, 0, 4, tier.gain) : 0 },
    uWG_SparkleCell: { value: G4_WATER_DAY_PARAMS.sparkleCellMeters },
  };

  const state = {
    quality: tierName,
    requestedEnabled: enabled === true,
    enabled: false,
    weather: 'clear',
    sunDir: new THREE.Vector3(...WATER_GLINT_SUN_DEFAULT).normalize(),
    sunColour: new THREE.Color(WATER_GLINT_COLOUR_DEFAULT),
    sunIntensity: 1,
    sunElevationDeg: 0,
    elevationFactor: 0,
    weatherFactor: 1,
    atmoFade: 0,
    gain: 0,
    sunColourSaturation: 0,
    windSpeed: 1.0,
    windDirRad: 0.42,
    windAmplitude: 0,
    windLayers: tier.windLayers,
    time: 0,
    patchAnchors: Object.freeze([]),
  };

  function syncUniforms() {
    uniforms.uWG_Enabled.value = state.enabled ? 1 : 0;
    uniforms.uWG_Time.value = safeUniformNumber(state.time, 0);
    uniforms.uWG_WindLayers.value = state.windLayers;
    uniforms.uWG_SunDir.value.copy(state.sunDir);
    uniforms.uWG_SunColor.value.copy(state.sunColour);
    uniforms.uWG_SunIntensity.value = safeUniformNumber(state.sunIntensity, 1);
    uniforms.uWG_AtmoFade.value = safeUniformNumber(state.atmoFade, 0);
    uniforms.uWG_WindAmp.value = safeUniformNumber(state.windAmplitude, 0);
  }

  function refreshAtmosphere() {
    const atmo = computeWaterGlintAtmosphere({
      sunDir: state.sunDir,
      weather: state.weather,
      sunColour: state.sunColour,
      sunIntensity: state.sunIntensity,
    });
    state.sunDir.copy(atmo.sunDir);
    state.sunColour.copy(atmo.colour);
    state.sunIntensity = atmo.sunIntensity;
    state.sunElevationDeg = atmo.elevationDeg;
    state.elevationFactor = atmo.elevationFactor;
    state.weatherFactor = atmo.weatherFactor;
    state.atmoFade = atmo.atmoFade;
    state.gain = atmo.gain;
    state.sunColourSaturation = atmo.colourSaturation;
    syncUniforms();
  }

  const origCompile = material.onBeforeCompile;
  const origCacheKey = material.customProgramCacheKey;
  const hasCustomCacheKey =
    typeof origCacheKey === 'function' && origCacheKey !== DEFAULT_CUSTOM_PROGRAM_CACHE_KEY;
  const hasCustomCompile =
    typeof origCompile === 'function' && origCompile !== DEFAULT_ON_BEFORE_COMPILE;
  const origObcHash = hasCustomCompile ? hashCompileSource(origCompile.toString()) : '';
  const origCompileKey = origObcHash ? `obc:${origObcHash}` : '';

  function applyToShader(shader) {
    if (!shader || typeof shader.vertexShader !== 'string' || typeof shader.fragmentShader !== 'string') {
      throw new TypeError('Shader object with vertexShader and fragmentShader strings is required');
    }
    shader.uniforms = Object.assign(shader.uniforms ?? {}, uniforms);
    const anchors = [];

    if (!shader.vertexShader.includes('vWaterGlintWorldPos')) {
      const nextVertex = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${WATER_GLINT_VERTEX_PARS}`)
        .replace('#include <project_vertex>', `#include <project_vertex>\n${WATER_GLINT_VERTEX_BODY}`);
      if (nextVertex !== shader.vertexShader) anchors.push('vertex');
      shader.vertexShader = nextVertex;
    }

    if (!shader.fragmentShader.includes('uWG_Enabled')) {
      const nextFragment = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${WATER_GLINT_FRAGMENT_PARS}`)
        .replace('#include <opaque_fragment>', `#include <opaque_fragment>\n${WATER_GLINT_FRAGMENT_BODY}`);
      if (nextFragment !== shader.fragmentShader) anchors.push('fragment');
      shader.fragmentShader = nextFragment;
    }

    state.patchAnchors = Object.freeze(anchors.slice());
    return shader;
  }

  const handle = {
    version: WATER_GLINT_VERSION,
    applied: true,
    programCacheKey: WATER_GLINT_PROGRAM_CACHE_KEY,
    uniforms,
    origCompile: typeof origCompile === 'function' ? origCompile : null,
    origCacheKey: hasCustomCacheKey ? origCacheKey : null,
    origCompileKey,
    configure(next = {}) {
      const nextTierName = normalizeWaterGlintQuality(next.quality ?? state.quality);
      const nextTier = WATER_GLINT_QUALITY_TIERS[nextTierName];
      state.quality = nextTierName;
      state.windLayers = nextTier.windLayers;
      uniforms.uWG_WindLayers.value = nextTier.windLayers;
      uniforms.uWG_SparkleGain.value = nextTier.sparkle
        ? clampFinite(next.sparkleGain, 0, 4, next.sparkleGain === undefined ? nextTier.gain : (uniforms.uWG_SparkleGain.value || nextTier.gain))
        : 0;
      if (next.roughness !== undefined) {
        uniforms.uWG_Roughness.value = clampFinite(next.roughness, 0.02, 1.0, G4_WATER_DAY_PARAMS.glintRoughness);
      }
      if (next.enabled !== undefined) state.requestedEnabled = next.enabled === true;
      state.enabled = Boolean(nextTier.enabled && state.requestedEnabled);
      const windLayer = computeDayWindLayer({ qualityTier: state.quality, windSpeed: state.windSpeed });
      state.windAmplitude = windLayer.windAmplitude;
      state.windLayers = windLayer.windLayers;
      refreshAtmosphere();
      return handle;
    },
    setEnabled(flag) {
      state.requestedEnabled = Boolean(flag);
      const tierNow = WATER_GLINT_QUALITY_TIERS[state.quality];
      state.enabled = Boolean(tierNow.enabled && state.requestedEnabled);
      uniforms.uWG_Enabled.value = state.enabled ? 1 : 0;
      return state.enabled;
    },
    setSun(dir, colour, intensity = 1) {
      const sun = normalizeWaterGlintSunDir(dir, new THREE.Vector3());
      const colourSource = colour ?? state.sunColour;
      const atmo = computeWaterGlintAtmosphere({
        sunDir: sun,
        weather: state.weather,
        sunColour: colourSource,
        sunIntensity: intensity,
      });
      state.sunDir.copy(atmo.sunDir);
      state.sunColour.copy(atmo.colour);
      state.sunIntensity = atmo.sunIntensity;
      state.sunElevationDeg = atmo.elevationDeg;
      state.elevationFactor = atmo.elevationFactor;
      state.weatherFactor = atmo.weatherFactor;
      state.atmoFade = atmo.atmoFade;
      state.gain = atmo.gain;
      state.sunColourSaturation = atmo.colourSaturation;
      syncUniforms();
      return {
        gain: state.gain,
        elevationDeg: state.sunElevationDeg,
        elevationFactor: state.elevationFactor,
        weatherFactor: state.weatherFactor,
        colourSaturation: state.sunColourSaturation,
      };
    },
    setWeather(weather) {
      state.weather = normalizeWaterGlintWeather(weather);
      refreshAtmosphere();
      return state.weatherFactor;
    },
    setWind(speed, dirRad = state.windDirRad) {
      const windLayer = computeDayWindLayer({ qualityTier: state.quality, windSpeed: speed });
      state.windSpeed = windLayer.windSpeed;
      state.windAmplitude = windLayer.windAmplitude;
      const rad = Number.isFinite(Number(dirRad)) ? Number(dirRad) : state.windDirRad;
      state.windDirRad = rad;
      uniforms.uWG_WindDir.value.set(Math.sin(rad), Math.cos(rad));
      uniforms.uWG_WindAmp.value = safeUniformNumber(state.windAmplitude, 0);
      return { windSpeed: state.windSpeed, windAmplitude: state.windAmplitude, windLayers: state.windLayers };
    },
    setTime(seconds) {
      state.time = safeUniformNumber(seconds, state.time);
      uniforms.uWG_Time.value = state.time;
      return state.time;
    },
    evidence() {
      return {
        version: WATER_GLINT_VERSION,
        applied: true,
        enabled: state.enabled,
        requestedEnabled: state.requestedEnabled,
        quality: state.quality,
        windLayers: state.windLayers,
        windSpeed: Number(state.windSpeed.toFixed(4)),
        windAmplitude: Number(state.windAmplitude.toFixed(4)),
        windDirRad: Number(state.windDirRad.toFixed(4)),
        weather: state.weather,
        weatherFactor: Number(state.weatherFactor.toFixed(4)),
        sunElevationDeg: Number(state.sunElevationDeg.toFixed(4)),
        elevationFactor: Number(state.elevationFactor.toFixed(4)),
        atmoFade: Number(state.atmoFade.toFixed(4)),
        gain: Number(state.gain.toFixed(4)),
        sunIntensity: Number(state.sunIntensity.toFixed(4)),
        sunColourSaturation: Number(state.sunColourSaturation.toFixed(4)),
        maxSrgbSaturation: MAX_SRGB_SATURATION,
        roughness: Number(uniforms.uWG_Roughness.value.toFixed(4)),
        sparkleGain: Number(uniforms.uWG_SparkleGain.value.toFixed(4)),
        sparkleCellMeters: uniforms.uWG_SparkleCell.value,
        sparkleReferencePixels: WATER_GLINT_SPARKLE_REFERENCE.targetPixels,
        programCacheKey: WATER_GLINT_PROGRAM_CACHE_KEY,
        patchAnchors: state.patchAnchors,
        uniformsValid: Object.values(uniforms).every((u) => {
          const v = u.value;
          if (typeof v === 'number') return Number.isFinite(v) && Number.isFinite(Math.fround(v));
          if (v && typeof v === 'object' && 'x' in v) {
            return Number.isFinite(v.x) && Number.isFinite(v.y) && (v.z === undefined || Number.isFinite(v.z));
          }
          return true;
        }),
        identityWhenDisabled: true,
      };
    },
  };

  const wrappedCompile = function onBeforeCompileWaterGlint(shader, renderer) {
    if (typeof handle.origCompile === 'function') {
      handle.origCompile.call(this, shader, renderer);
    }
    applyToShader(shader);
  };
  material.onBeforeCompile = wrappedCompile;

  material.customProgramCacheKey = function customProgramCacheKeyWaterGlint() {
    let customBase = '';
    if (handle.origCacheKey) {
      const shouldRestoreCompile =
        handle.origCompile !== null && this.onBeforeCompile === wrappedCompile;
      if (shouldRestoreCompile) {
        this.onBeforeCompile = handle.origCompile;
      }
      try {
        customBase = String(handle.origCacheKey.call(this) ?? '');
      } finally {
        if (shouldRestoreCompile) {
          this.onBeforeCompile = wrappedCompile;
        }
      }
    }
    const parts = [];
    if (customBase) parts.push(customBase);
    if (handle.origCompileKey) parts.push(handle.origCompileKey);
    parts.push(handle.programCacheKey);
    return parts.join('|');
  };

  material.userData = {
    ...(material.userData ?? {}),
    waterGlintApplied: true,
    waterGlintHandle: handle,
    waterGlintUniforms: handle.uniforms,
    waterGlintProgramKey: WATER_GLINT_PROGRAM_CACHE_KEY,
  };

  handle.configure({ quality: tierName, enabled, roughness, sparkleGain });
  return handle;
}
