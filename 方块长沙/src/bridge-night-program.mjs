// Differentiated cross-river bridge night lighting programs and under-bridge emissive
// floodlight patch simulation (pure emissive + bloom, 0 dynamic point lights, 0 rAF).

import * as THREE from 'three';
import { findReservedGLSLWords, resolveNightFactor } from './night-city-atmosphere.mjs';
import { clamp } from './util/geom.mjs';

export const BRIDGE_NIGHT_PROVENANCE = 'authored-local';

export const BRIDGE_ERA_PRESETS = Object.freeze({
  historic: Object.freeze({
    era: 'historic',
    kelvin: 2900,
    rhythm: 'warm-breath',
    lampHex: 0xffd79a,
    lampDayHex: 0xece9df,
    lampNightHex: 0xfff1d6,
    archWashHex: 0xffbf75,
    waterGlowHex: 0xffa448,
    pulseHz: 0.08,
    pulseDepth: 0.14,
    waveSpeed: 0.04,
    archRibEmissive: 0.62,
    underGlowIntensity: 1.35,
  }),
  modern: Object.freeze({
    era: 'modern',
    kelvin: 5800,
    rhythm: 'cool-river-wave',
    lampHex: 0xb8e6ff,
    lampDayHex: 0xe6eef6,
    lampNightHex: 0xe3f4ff,
    archWashHex: 0x52d6ff,
    waterGlowHex: 0x3ec8ff,
    pulseHz: 0.22,
    pulseDepth: 0.28,
    waveSpeed: 0.18,
    archRibEmissive: 0.78,
    underGlowIntensity: 1.55,
  }),
});

const NOOP_RAYCAST = () => {};

function normalizeEra(rawEra, bridgeId = '') {
  if (rawEra === 'historic' || rawEra === 'old') return 'historic';
  if (rawEra === 'modern' || rawEra === 'new') return 'modern';
  const id = String(bridgeId || '').toLowerCase();
  if (id.includes('orange') || id.includes('juzizhou') || id.includes('historic')) return 'historic';
  if (id.includes('yinpenling') || id.includes('fuyuan') || id.includes('sanchaji') || id.includes('houzishi') || id.includes('modern')) {
    return 'modern';
  }
  return 'historic';
}

function finiteOr(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

function clampFinite(value, min, max, fallback = min) {
  const safe = Number.isFinite(value) ? value : fallback;
  return clamp(safe, min, max);
}

function round4(value) {
  const safe = Number.isFinite(value) ? value : 0;
  return Math.round(safe * 1e4) / 1e4;
}

function smoothstep(edge0, edge1, x) {
  if (!Number.isFinite(x) || edge1 <= edge0) return 0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function normalizeHour24(hour) {
  if (!Number.isFinite(hour)) return 12;
  const wrapped = ((hour % 24) + 24) % 24;
  return Number.isFinite(wrapped) ? wrapped : 12;
}

function normalizeBridgeWeather(weather) {
  const raw = weather && typeof weather === 'object'
    ? (weather.type ?? weather.mode ?? weather.weather ?? '')
    : weather;
  const key = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (key === 'heavy-rain' || key === 'heavy_rain' || key === 'storm' || key === 'rainstorm') return 'heavy-rain';
  if (key === 'rain' || key === 'rainy' || key === 'drizzle' || key === 'shower') return 'rain';
  if (key === 'fog' || key === 'foggy' || key === 'mist' || key === 'misty' || key === 'haze' || key === 'smog') return 'mist';
  if (key === 'overcast' || key === 'cloudy') return 'overcast';
  return 'clear';
}

const WEATHER_ATTENUATION_MAP = Object.freeze({
  clear: 1.0,
  overcast: 0.94,
  mist: 0.82,
  rain: 0.78,
  'heavy-rain': 0.72,
});

const WEATHER_DESAT_MAP = Object.freeze({
  clear: 0.0,
  overcast: 0.04,
  mist: 0.12,
  rain: 0.1,
  'heavy-rain': 0.15,
});

function hexToRgb01(hex) {
  const safe = Number.isInteger(hex) ? clamp(hex, 0, 0xffffff) : 0;
  return {
    r: ((safe >> 16) & 0xff) / 255,
    g: ((safe >> 8) & 0xff) / 255,
    b: (safe & 0xff) / 255,
  };
}

function rgb01ToHex(rgb) {
  const r = Math.round(clampFinite(rgb.r, 0, 1, 0) * 255);
  const g = Math.round(clampFinite(rgb.g, 0, 1, 0) * 255);
  const b = Math.round(clampFinite(rgb.b, 0, 1, 0) * 255);
  return (r << 16) | (g << 8) | b;
}

function mixRgb01(a, b, t) {
  const w = clampFinite(t, 0, 1, 0);
  return {
    r: clampFinite(a.r + (b.r - a.r) * w, 0, 1, 0),
    g: clampFinite(a.g + (b.g - a.g) * w, 0, 1, 0),
    b: clampFinite(a.b + (b.b - a.b) * w, 0, 1, 0),
  };
}

function desaturateRgb01(rgb, amount) {
  const w = clampFinite(amount, 0, 1, 0);
  if (w <= 0) return rgb;
  const lum = rgb.r * 0.299 + rgb.g * 0.587 + rgb.b * 0.114;
  return {
    r: clampFinite(rgb.r + (lum - rgb.r) * w, 0, 1, 0),
    g: clampFinite(rgb.g + (lum - rgb.g) * w, 0, 1, 0),
    b: clampFinite(rgb.b + (lum - rgb.b) * w, 0, 1, 0),
  };
}

const BLUE_HOUR_PRIMARY_RGB = Object.freeze(hexToRgb01(0xffb84d)); // High-craft warm amber gold
const DEEP_NIGHT_PRIMARY_RGB = Object.freeze(hexToRgb01(0xf5c26b)); // Composed warm gold
const BLUE_HOUR_SECONDARY_RGB = Object.freeze(hexToRgb01(0x5aa9c8)); // Xiangjiang cool river cyan-blue accent
const DEEP_NIGHT_SECONDARY_RGB = Object.freeze(hexToRgb01(0x3e7e9e)); // Deep Xiangjiang cool undertone

/**
 * Pure evaluator for Juzizhou & Xiangjiang cross-river arch bridge blue-hour & deep-night palette.
 * - Blue hour (18.4h–19.6h, peaking around 19.05h): warm amber-gold primary + subtle cool Xiangjiang river accent.
 * - Deep night: composed warm-gold breathing cadence (locked static when reducedMotion is true).
 * - Noon / daytime (e.g. 12.0h): automatically extinguished (all intensities strictly 0).
 * - Rain/mist weather: moderated attenuation & subtle desaturation to prevent bloom overexposure.
 */
export function evaluateBridgeNightPalette(hour, weather = 'clear', phase = 0, reducedMotion = false) {
  const normalizedHour = normalizeHour24(hour);
  const weatherMode = normalizeBridgeWeather(weather);
  const isReducedMotion = Boolean(reducedMotion);
  const safePhase = Number.isFinite(phase) ? phase % (Math.PI * 2) : 0;

  const nightFactor = clampFinite(resolveNightFactor(normalizedHour), 0, 1, 0);
  const weatherAttenuation = WEATHER_ATTENUATION_MAP[weatherMode] ?? 1.0;
  const desat = WEATHER_DESAT_MAP[weatherMode] ?? 0.0;

  // Blue-hour bell curve centered on 18.4h–19.6h (plateau 18.65h–19.35h covering 19.05h).
  const blueRise = smoothstep(18.0, 18.65, normalizedHour);
  const blueFall = 1 - smoothstep(19.35, 20.1, normalizedHour);
  const blueHourWeight = nightFactor > 0
    ? clampFinite(blueRise * blueFall, 0, 1, 0)
    : 0;

  // Deep-night curve: smoothly enters after 19.35h, holds steady across midnight, exits before dawn.
  const deepEvening = normalizedHour >= 19.2 ? smoothstep(19.35, 20.15, normalizedHour) : 0;
  const deepMorning = normalizedHour <= 5.5 ? (1 - smoothstep(4.2, 5.4, normalizedHour)) : 0;
  const deepNightWeight = nightFactor > 0
    ? clampFinite(Math.max(deepEvening, deepMorning), 0, 1, 0)
    : 0;

  const active = nightFactor > 0.0001;
  const stage = !active
    ? 'day'
    : blueHourWeight >= 0.45
      ? 'blue-hour'
      : deepNightWeight >= 0.5
        ? 'deep-night'
        : 'twilight';

  // Interpolate primary (warm amber-gold) and secondary (cool Xiangjiang river tint).
  const rawPrimary = mixRgb01(DEEP_NIGHT_PRIMARY_RGB, BLUE_HOUR_PRIMARY_RGB, blueHourWeight);
  const rawSecondary = mixRgb01(DEEP_NIGHT_SECONDARY_RGB, BLUE_HOUR_SECONDARY_RGB, blueHourWeight);
  const primaryRgb = desaturateRgb01(rawPrimary, desat);
  const secondaryRgb = desaturateRgb01(rawSecondary, desat * 0.85);
  const waterReflectionRgb = mixRgb01(primaryRgb, secondaryRgb, 0.3 + blueHourWeight * 0.18);

  const primaryHex = rgb01ToHex(primaryRgb);
  const secondaryHex = rgb01ToHex(secondaryRgb);
  const waterReflectionHex = rgb01ToHex(waterReflectionRgb);

  // Composed warm-gold breathing cadence in deep night; ultra-subtle in blue hour; locked static if reducedMotion.
  const breathDepth = clampFinite(0.04 + deepNightWeight * 0.07, 0, 0.14, 0);
  const breathFactor = (!active || isReducedMotion)
    ? 1.0
    : clampFinite(1 + Math.sin(safePhase) * breathDepth, 0.75, 1.25, 1.0);

  if (!active) {
    return Object.freeze({
      hour: round4(normalizedHour),
      weather: weatherMode,
      stage,
      active: false,
      reducedMotion: isReducedMotion,
      nightFactor: 0,
      blueHourWeight: 0,
      deepNightWeight: 0,
      weatherAttenuation: round4(weatherAttenuation),
      breathFactor: 1,
      primaryHex,
      secondaryHex,
      waterReflectionHex,
      primaryRgb: Object.freeze({
        r: round4(primaryRgb.r),
        g: round4(primaryRgb.g),
        b: round4(primaryRgb.b),
      }),
      secondaryRgb: Object.freeze({
        r: round4(secondaryRgb.r),
        g: round4(secondaryRgb.g),
        b: round4(secondaryRgb.b),
      }),
      primaryIntensity: 0,
      secondaryIntensity: 0,
      lampEmissiveIntensity: 0,
      archWashIntensity: 0,
      waterGlowIntensity: 0,
    });
  }

  // Blue hour elevates golden warmth + river cool contrast; deep night settles into composed warm cadence.
  const basePrimary = (0.78 + blueHourWeight * 0.16) * nightFactor;
  const baseSecondary = (0.32 + blueHourWeight * 0.28) * nightFactor;

  const primaryIntensity = clampFinite(basePrimary * weatherAttenuation * breathFactor, 0, 1.5, 0);
  const secondaryIntensity = clampFinite(baseSecondary * weatherAttenuation * breathFactor, 0, 1.2, 0);
  const lampEmissiveIntensity = clampFinite(
    nightFactor * (3.85 + blueHourWeight * 0.45) * weatherAttenuation * breathFactor,
    0,
    5.0,
    0,
  );
  const archWashIntensity = clampFinite(primaryIntensity * 0.85, 0, 1.5, 0);
  const waterGlowIntensity = clampFinite((primaryIntensity * 0.58 + secondaryIntensity * 0.62) * 1.12, 0, 1.6, 0);

  return Object.freeze({
    hour: round4(normalizedHour),
    weather: weatherMode,
    stage,
    active: true,
    reducedMotion: isReducedMotion,
    nightFactor: round4(nightFactor),
    blueHourWeight: round4(blueHourWeight),
    deepNightWeight: round4(deepNightWeight),
    weatherAttenuation: round4(weatherAttenuation),
    breathFactor: round4(breathFactor),
    primaryHex,
    secondaryHex,
    waterReflectionHex,
    primaryRgb: Object.freeze({
      r: round4(primaryRgb.r),
      g: round4(primaryRgb.g),
      b: round4(primaryRgb.b),
    }),
    secondaryRgb: Object.freeze({
      r: round4(secondaryRgb.r),
      g: round4(secondaryRgb.g),
      b: round4(secondaryRgb.b),
    }),
    primaryIntensity: round4(primaryIntensity),
    secondaryIntensity: round4(secondaryIntensity),
    lampEmissiveIntensity: round4(lampEmissiveIntensity),
    archWashIntensity: round4(archWashIntensity),
    waterGlowIntensity: round4(waterGlowIntensity),
  });
}

/**
 * Resolves a deterministic bridge night lighting program from config/metadata.
 */
export function resolveBridgeNightProgram(bridgeInput) {
  const input = bridgeInput && typeof bridgeInput === 'object' ? bridgeInput : {};
  const np = input.nightProgram && typeof input.nightProgram === 'object' ? input.nightProgram : input;
  const bridgeId = input.id != null ? String(input.id) : np.bridgeId != null ? String(np.bridgeId) : 'bridge-default';
  const era = normalizeEra(np.era ?? input.era, bridgeId);
  const base = BRIDGE_ERA_PRESETS[era];

  return Object.freeze({
    bridgeId,
    era,
    provenance: BRIDGE_NIGHT_PROVENANCE,
    kelvin: finiteOr(np.kelvin, base.kelvin),
    rhythm: typeof np.rhythm === 'string' && np.rhythm ? np.rhythm : base.rhythm,
    lampHex: Number.isInteger(np.lampHex) ? np.lampHex : base.lampHex,
    lampDayHex: Number.isInteger(np.lampDayHex) ? np.lampDayHex : base.lampDayHex,
    lampNightHex: Number.isInteger(np.lampNightHex) ? np.lampNightHex : base.lampNightHex,
    archWashHex: Number.isInteger(np.archWashHex) ? np.archWashHex : base.archWashHex,
    waterGlowHex: Number.isInteger(np.waterGlowHex) ? np.waterGlowHex : base.waterGlowHex,
    pulseHz: clamp(finiteOr(np.pulseHz, base.pulseHz), 0.01, 2.0),
    pulseDepth: clamp(finiteOr(np.pulseDepth, base.pulseDepth), 0, 0.6),
    waveSpeed: clamp(finiteOr(np.waveSpeed, base.waveSpeed), 0, 2.0),
    archRibEmissive: clamp(finiteOr(np.archRibEmissive, base.archRibEmissive), 0, 4.0),
    underGlowIntensity: clamp(finiteOr(np.underGlowIntensity, base.underGlowIntensity), 0, 4.0),
  });
}

/**
 * Evaluates instantaneous bridge night lighting state without any scene graph mutation.
 */
export function sampleBridgeNightState(bridgeInput, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const program = resolveBridgeNightProgram(bridgeInput);
  const reducedMotion = Boolean(opts.reducedMotion);
  const timeSec = Number.isFinite(opts.timeSec) ? opts.timeSec : 0;

  const hasExplicitHour = Number.isFinite(opts.hour);
  const rawNight = Number.isFinite(opts.nightFactor)
    ? clampFinite(opts.nightFactor, 0, 1, 0)
    : hasExplicitHour
      ? clampFinite(resolveNightFactor(opts.hour), 0, 1, 0)
      : 1;

  // Derive an equivalent hour when callers only provide nightFactor so palette curves stay unified.
  const effectiveHour = hasExplicitHour
    ? opts.hour
    : rawNight <= 0
      ? 12.0
      : rawNight >= 1
        ? 22.0
        : 16.75 + rawNight * (19.5 - 16.75);

  const phase = Number.isFinite(opts.phase)
    ? opts.phase
    : timeSec * program.pulseHz * Math.PI * 2;

  const palette = evaluateBridgeNightPalette(effectiveHour, opts.weather, phase, reducedMotion);

  if (rawNight <= 0 || !palette.active) {
    return Object.freeze({
      ...program,
      nightFactor: 0,
      pulseFactor: 1,
      weatherAttenuation: palette.weatherAttenuation,
      reducedMotion,
      primaryHex: palette.primaryHex,
      secondaryHex: palette.secondaryHex,
      palette,
      lampEmissiveIntensity: 0,
      archWashIntensity: 0,
      waterGlowIntensity: 0,
    });
  }

  const wave = Math.sin(phase);
  const pulseFactor = reducedMotion
    ? 1
    : round4(clampFinite(1 - program.pulseDepth * 0.5 + program.pulseDepth * 0.5 * wave, 0.4, 1.4, 1));

  const weatherScale = palette.weatherAttenuation;
  const blueLift = 1 + palette.blueHourWeight * 0.12;
  const lampEmissiveIntensity = round4(clampFinite(rawNight * 4.5 * weatherScale * palette.breathFactor, 0, 6.0, 0));
  const archWashIntensity = round4(
    clampFinite(rawNight * program.archRibEmissive * pulseFactor * weatherScale * blueLift, 0, 4.0, 0),
  );
  const waterGlowIntensity = round4(
    clampFinite(rawNight * program.underGlowIntensity * pulseFactor * weatherScale * blueLift, 0, 4.0, 0),
  );

  return Object.freeze({
    ...program,
    nightFactor: round4(rawNight),
    pulseFactor,
    weatherAttenuation: weatherScale,
    reducedMotion,
    primaryHex: palette.primaryHex,
    secondaryHex: palette.secondaryHex,
    palette,
    lampEmissiveIntensity,
    archWashIntensity,
    waterGlowIntensity,
  });
}

function toVec3(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (Array.isArray(raw)) {
    const x = Number(raw[0]);
    const y = raw.length >= 3 ? Number(raw[1]) : 0;
    const z = raw.length >= 3 ? Number(raw[2]) : Number(raw[1]);
    return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) ? { x, y, z } : null;
  }
  const x = Number(raw.x);
  const y = Number.isFinite(Number(raw.y)) ? Number(raw.y) : 0;
  const z = Number(raw.z);
  return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) ? { x, y, z } : null;
}

function extractSpanEndpoints(span) {
  if (!span || typeof span !== 'object') return null;
  if (Array.isArray(span.points) && span.points.length >= 2) {
    const a = toVec3(span.points[0]);
    const b = toVec3(span.points[span.points.length - 1]);
    if (a && b) {
      const width = Number.isFinite(span.width) && span.width > 2 ? span.width : 16;
      const rise = Number.isFinite(span.rise) && span.rise > 0 ? span.rise : 4.5;
      return { a, b, width, rise };
    }
  }
  const a = toVec3(span.start ?? span.fromPoint ?? span.a);
  const b = toVec3(span.end ?? span.toPoint ?? span.b);
  if (a && b) {
    const width = Number.isFinite(span.width) && span.width > 2 ? span.width : 16;
    const rise = Number.isFinite(span.rise) && span.rise > 0 ? span.rise : 4.5;
    return { a, b, width, rise };
  }
  return null;
}

/**
 * Builds under-bridge emissive patch floodlight simulation (arch soffit wash + river surface glow).
 * Strictly pure emissive + bloom: 0 dynamic point lights, 0 rAF.
 */
export function createBridgeUnderGlowPatches(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const program = resolveBridgeNightProgram({
    id: opts.bridgeId,
    era: opts.era,
    nightProgram: opts.nightProgram,
  });

  const group = new THREE.Group();
  group.name = 'bridge-under-glow-patches';
  group.userData = {
    decorative: true,
    decorativeVisual: true,
    estimated: true,
    derivedFrom: 'bridge-night-program',
    era: program.era,
  };
  group.raycast = NOOP_RAYCAST;

  const rawSpans = Array.isArray(opts.bridgeSpans) ? opts.bridgeSpans : [];
  const spans = rawSpans.map(extractSpanEndpoints).filter(Boolean);
  const waterY = Number.isFinite(opts.waterY) ? opts.waterY : 0.35;
  const tier = opts.qualityTier === 'low' || opts.qualityTier === 'medium' || opts.qualityTier === 'high'
    ? opts.qualityTier
    : 'high';
  const patchesPerSpan = tier === 'low' ? 1 : tier === 'medium' ? 2 : 3;

  const geometry = new THREE.PlaneGeometry(1, 1);
  geometry.rotateX(-Math.PI / 2);

  const material = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
  });

  let patchMesh = null;
  let patchCount = 0;

  if (spans.length > 0) {
    // Each span gets `patchesPerSpan` arch-soffit wash patches + `patchesPerSpan` river-reflection patches.
    const maxPatches = spans.length * patchesPerSpan * 2;
    patchMesh = new THREE.InstancedMesh(geometry, material, maxPatches);
    patchMesh.name = 'bridge-under-glow-instanced';
    patchMesh.userData = {
      decorative: true,
      decorativeVisual: true,
      estimated: true,
      derivedFrom: 'bridge-night-program',
    };
    patchMesh.raycast = NOOP_RAYCAST;

    const archColor = new THREE.Color(program.archWashHex);
    const waterColor = new THREE.Color(program.waterGlowHex);
    const mat = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);

    for (const span of spans) {
      const dx = span.b.x - span.a.x;
      const dz = span.b.z - span.a.z;
      const len = Math.hypot(dx, dz);
      if (!(len > 1)) continue;
      const yaw = Math.atan2(dx, dz);
      quat.setFromAxisAngle(up, yaw);

      const segLen = Math.min(len / patchesPerSpan, 24);
      for (let i = 0; i < patchesPerSpan; i++) {
        const t = (i + 0.5) / patchesPerSpan;
        const px = span.a.x + dx * t;
        const py = span.a.y + (span.b.y - span.a.y) * t;
        const pz = span.a.z + dz * t;

        // 1. Under-arch soffit upward/downward emissive wash patch
        pos.set(px, py - Math.max(0.8, span.rise * 0.32), pz);
        scale.set(span.width * 0.72, 1, segLen * 0.85);
        mat.compose(pos, quat, scale);
        patchMesh.setMatrixAt(patchCount, mat);
        patchMesh.setColorAt(patchCount, archColor);
        patchCount++;

        // 2. River surface emissive bounce patch below the arch
        pos.set(px, waterY, pz);
        scale.set(span.width * 1.15, 1, segLen * 1.1);
        mat.compose(pos, quat, scale);
        patchMesh.setMatrixAt(patchCount, mat);
        patchMesh.setColorAt(patchCount, waterColor);
        patchCount++;
      }
    }

    patchMesh.count = patchCount;
    patchMesh.instanceMatrix.needsUpdate = true;
    if (patchMesh.instanceColor) patchMesh.instanceColor.needsUpdate = true;
    patchMesh.computeBoundingBox();
    patchMesh.computeBoundingSphere();
    group.add(patchMesh);
  }

  let currentNight = clampFinite(
    Number.isFinite(opts.nightFactor)
      ? opts.nightFactor
      : Number.isFinite(opts.hour)
        ? resolveNightFactor(opts.hour)
        : 0,
    0,
    1,
    0,
  );
  let currentStage = 'day';
  let disposed = false;
  const whiteTint = new THREE.Color(0xffffff);

  function applyState(nightFactor, timeSec = 0, weather = 'clear', hour = undefined, reducedMotion = false) {
    const state = sampleBridgeNightState(program, {
      nightFactor: Number.isFinite(hour) && !Number.isFinite(nightFactor) ? undefined : nightFactor,
      hour,
      timeSec,
      weather,
      reducedMotion,
    });
    currentNight = state.nightFactor;
    currentStage = state.palette.stage;
    const visible = currentNight > 0.001 && patchCount > 0;
    group.visible = visible;
    material.opacity = visible ? clampFinite(state.waterGlowIntensity * 0.24, 0, 0.75, 0) : 0;
    if (visible && program.era === 'historic') {
      // Gently tint historic arch/water emissive patches with blue-hour amber-gold & river balance.
      material.color.setHex(state.palette.waterReflectionHex).lerp(whiteTint, 0.55);
    } else {
      material.color.setHex(0xffffff);
    }
    return state;
  }

  applyState(currentNight, 0, opts.weather, opts.hour, Boolean(opts.reducedMotion));

  function update({ nightFactor, hour, timeSec, weather, reducedMotion } = {}) {
    if (disposed) return;
    const nextNight = Number.isFinite(nightFactor)
      ? clampFinite(nightFactor, 0, 1, currentNight)
      : Number.isFinite(hour)
        ? clampFinite(resolveNightFactor(hour), 0, 1, currentNight)
        : currentNight;
    applyState(
      nextNight,
      Number.isFinite(timeSec) ? timeSec : 0,
      weather,
      Number.isFinite(hour) ? hour : undefined,
      Boolean(reducedMotion),
    );
  }

  function getStats() {
    return {
      drawCalls: patchMesh && patchCount > 0 ? 1 : 0,
      patchCount,
      era: program.era,
      kelvin: program.kelvin,
      nightFactor: currentNight,
      stage: currentStage,
      opacity: material.opacity,
      disposed,
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (patchMesh) {
      group.remove(patchMesh);
      patchMesh.dispose();
      patchMesh = null;
    }
    geometry.dispose();
    material.dispose();
    group.clear();
  }

  return {
    group,
    program,
    update,
    dispose,
    getStats,
  };
}

/**
 * Emits pure GLSL helpers for shader-time-driven bridge lighting rhythms.
 */
export function buildBridgeNightPulseGLSL(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const prefix = typeof opts.prefix === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(opts.prefix)
    ? opts.prefix
    : 'bn';

  const code = /* glsl */`
float ${prefix}EvalBridgeRhythm(float spanPos, float timeSec, float pulseHz, float pulseDepth, float waveSpeed) {
  float wave = sin(spanPos * waveSpeed - timeSec * pulseHz * 6.28318) * 0.5 + 0.5;
  return mix(1.0 - pulseDepth, 1.0, wave);
}

vec3 ${prefix}EvalBridgeUnderGlow(vec3 baseCol, float spanPos, float timeSec, float nightWeight, float pulseHz, float pulseDepth, float waveSpeed) {
  if (nightWeight <= 0.0001) {
    return vec3(0.0);
  }
  float rhythm = ${prefix}EvalBridgeRhythm(spanPos, timeSec, pulseHz, pulseDepth, waveSpeed);
  return baseCol * (rhythm * nightWeight);
}
`.trim();

  const reserved = findReservedGLSLWords(code);
  if (reserved.length) {
    throw new Error(`Reserved GLSL keyword(s) in bridge night GLSL: ${reserved.join(', ')}`);
  }

  return Object.freeze({
    version: 1,
    prefix,
    code,
    entryPoints: Object.freeze({
      rhythm: `${prefix}EvalBridgeRhythm`,
      underGlow: `${prefix}EvalBridgeUnderGlow`,
    }),
  });
}
