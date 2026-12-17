// Deterministic hourly window-life vignettes and authored-local rooftop light programs.
// Driven on the GPU by shader time uniforms (0 per-frame CPU traversal, 0 dynamic point lights, 0 rAF).

import {
  evalWindowHash21,
  findReservedGLSLWords,
  normalizeBuildingFamily,
  resolveNightFactor,
  sampleBuildingWindowProfile,
} from './night-city-atmosphere.mjs';

export const WINDOW_LIFE_PROVENANCE = 'authored-local';

export const CURTAIN_SWATCHES = Object.freeze([
  Object.freeze({ id: 'linen-warm', style: 'drape', linearTint: Object.freeze([0.96, 0.88, 0.74]), opacity: 0.42 }),
  Object.freeze({ id: 'dusty-rose', style: 'drape', linearTint: Object.freeze([0.92, 0.70, 0.68]), opacity: 0.46 }),
  Object.freeze({ id: 'sage-mist', style: 'drape', linearTint: Object.freeze([0.72, 0.86, 0.76]), opacity: 0.44 }),
  Object.freeze({ id: 'slate-indigo', style: 'drape', linearTint: Object.freeze([0.60, 0.70, 0.88]), opacity: 0.50 }),
  Object.freeze({ id: 'sheer-ivory', style: 'sheer', linearTint: Object.freeze([0.98, 0.96, 0.90]), opacity: 0.30 }),
  Object.freeze({ id: 'venetian-cool', style: 'blinds', linearTint: Object.freeze([0.78, 0.84, 0.92]), opacity: 0.48 }),
]);

export const ROOFTOP_SHOW_PATTERNS = Object.freeze([
  'changsha-wave',
  'xiangjiang-aurora',
  'wuyi-pulse',
  'skyline-chase',
]);

const ROOFTOP_PALETTES = Object.freeze([
  Object.freeze({ primary: Object.freeze([0.22, 0.86, 1.0]), secondary: Object.freeze([0.72, 0.32, 1.0]) }),
  Object.freeze({ primary: Object.freeze([1.0, 0.42, 0.72]), secondary: Object.freeze([0.28, 0.84, 1.0]) }),
  Object.freeze({ primary: Object.freeze([1.0, 0.74, 0.28]), secondary: Object.freeze([0.94, 0.34, 0.58]) }),
  Object.freeze({ primary: Object.freeze([0.36, 0.94, 0.78]), secondary: Object.freeze([0.48, 0.54, 1.0]) }),
]);

const clamp01 = (v) => (v <= 0 ? 0 : v >= 1 ? 1 : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (e0, e1, x) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

function sanitizeHour(hourInput) {
  if (hourInput && typeof hourInput === 'object') {
    if (Number.isFinite(hourInput.hour)) return sanitizeHour(hourInput.hour);
    return 21.5;
  }
  if (typeof hourInput === 'string') {
    const parsed = Number(hourInput);
    if (Number.isFinite(parsed)) return ((parsed % 24) + 24) % 24;
    const key = hourInput.trim().toLowerCase();
    const presets = { day: 12, morning: 8.5, sunset: 17.5, dusk: 18.25, night: 21.5, midnight: 0.5 };
    return Object.hasOwn(presets, key) ? presets[key] : 21.5;
  }
  if (!Number.isFinite(hourInput)) return 21.5;
  return ((hourInput % 24) + 24) % 24;
}

function toLateNightAxis(hour) {
  // Maps [0, 7.5) -> [24, 31.5) so 22:00..02:00 is continuous [22, 26].
  return hour < 7.5 ? hour + 24 : hour;
}

function hashIdUint32(text) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Computes hourly occupancy multiplier in [0, 1].
 * Strictly monotonically decreasing from 22:00 -> 02:00 for residential, hotel, office, and upper commercial.
 */
export function computeHourlyTurnoffCurve(hourInput, familyInput = 'residential') {
  const hour = sanitizeHour(hourInput);
  const family = normalizeBuildingFamily(familyInput);
  const nightFactor = resolveNightFactor(hour);
  if (nightFactor <= 0) return 0;

  const h = toLateNightAxis(hour);

  if (family === 'commercial') {
    // Upper commercial floors dim 22:00 -> 02:00, while ground-floor supper shops stay open.
    if (h <= 22.0) return nightFactor;
    if (h <= 26.0) {
      const t = (h - 22.0) / 4.0;
      const curve = 1.0 - 0.82 * (0.3 * t + 0.7 * smoothstep(0, 1, t));
      return Math.round(curve * nightFactor * 1e4) / 1e4;
    }
    return Math.round(0.18 * nightFactor * 1e4) / 1e4;
  }

  if (family === 'office') {
    // Office peaks 18:30-20:30, winds down 20:30-22:00, and monotonically dims 22:00 -> 02:00.
    if (h <= 20.5) return Math.round(0.95 * nightFactor * 1e4) / 1e4;
    if (h <= 22.0) {
      const t = (h - 20.5) / 1.5;
      return Math.round(lerp(0.95, 0.44, t) * nightFactor * 1e4) / 1e4;
    }
    if (h <= 26.0) {
      const t = (h - 22.0) / 4.0;
      const curve = 0.44 - 0.36 * (0.35 * t + 0.65 * smoothstep(0, 1, t));
      return Math.round(curve * nightFactor * 1e4) / 1e4;
    }
    return Math.round(0.08 * nightFactor * 1e4) / 1e4;
  }

  if (family === 'hotel') {
    if (h <= 22.0) return nightFactor;
    if (h <= 26.0) {
      const t = (h - 22.0) / 4.0;
      const curve = 1.0 - 0.76 * (0.35 * t + 0.65 * smoothstep(0, 1, t));
      return Math.round(curve * nightFactor * 1e4) / 1e4;
    }
    return Math.round(0.24 * nightFactor * 1e4) / 1e4;
  }

  // Residential: warm peak 19:30-22:00, strictly monotonic floor-by-floor turn-off 22:00 -> 02:00.
  if (h <= 22.0) return nightFactor;
  if (h <= 26.0) {
    const t = (h - 22.0) / 4.0;
    const curve = 1.0 - 0.90 * (0.35 * t + 0.65 * smoothstep(0, 1, t));
    return Math.round(curve * nightFactor * 1e4) / 1e4;
  }
  return Math.round(0.10 * nightFactor * 1e4) / 1e4;
}

/**
 * Per-floor turn-off weight that preserves strict monotonicity over 22:00 -> 02:00
 * while creating realistic floor-by-floor staggering.
 */
export function evaluateFloorTurnoffWeight(hourInput, floorIndex = 1, totalFloors = 12, familyInput = 'residential') {
  const hour = sanitizeHour(hourInput);
  const family = normalizeBuildingFamily(familyInput);
  const f = Math.max(0, Math.floor(Number(floorIndex) || 0));
  const total = Math.max(1, Math.floor(Number(totalFloors) || 12));
  const baseCurve = computeHourlyTurnoffCurve(hour, family);
  if (baseCurve <= 0) return 0;

  const h = toLateNightAxis(hour);
  if (h <= 22.0 || h > 26.0) return baseCurve;

  // Floor factor in [0.82, 1.0] that never increases with hour: upper floors dim slightly earlier.
  const t = clamp01((h - 22.0) / 4.0);
  const floorNorm = clamp01(f / Math.max(1, total - 1));
  const floorPenalty = 0.18 * t * floorNorm;
  return Math.round(clamp01(baseCurve * (1 - floorPenalty)) * 1e4) / 1e4;
}

/**
 * Evaluates late-night supper-hour ground-floor shop retention (夜宵时段底商仍亮).
 */
export function evaluateSupperGroundRetention(hourInput, familyInput = 'commercial') {
  const hour = sanitizeHour(hourInput);
  const family = normalizeBuildingFamily(familyInput);
  const nightFactor = resolveNightFactor(hour);
  if (nightFactor <= 0) return { active: false, rateMultiplier: 0 };

  const h = toLateNightAxis(hour);
  const isSupperWindow = h >= 21.0 && h <= 27.0; // 21:00 -> 03:00
  if (!isSupperWindow) {
    return { active: false, rateMultiplier: nightFactor };
  }
  if (family === 'commercial' || family === 'hotel') {
    const lateFade = h <= 25.0 ? 1.0 : lerp(1.0, 0.72, clamp01((h - 25.0) / 2.0));
    return {
      active: true,
      rateMultiplier: Math.round(lateFade * nightFactor * 1e4) / 1e4,
    };
  }
  // Mixed-use residential ground floors also keep some late-night snack/convenience shops lit.
  const resFade = h <= 24.5 ? 0.85 : lerp(0.85, 0.45, clamp01((h - 24.5) / 2.5));
  return {
    active: true,
    rateMultiplier: Math.round(resFade * nightFactor * 1e4) / 1e4,
  };
}

/**
 * Evaluates office cleaning crew floor-by-floor sweep lighting (写字楼保洁逐层扫灯).
 */
export function evaluateOfficeCleaningSweep(buildingId, hourInput, totalFloors = 16) {
  const idText = buildingId == null ? 'anonymous-office' : String(buildingId);
  const hour = sanitizeHour(hourInput);
  const floors = Math.max(2, Math.floor(Number(totalFloors) || 16));
  const h = toLateNightAxis(hour);

  // Cleaning sweep operates 20:30 -> 01:00 (20.5 .. 25.0)
  const active = h >= 20.5 && h <= 25.0;
  if (!active) {
    return Object.freeze({
      active: false,
      cleaningFloor: -1,
      bandWidth: 1.5,
      direction: 1,
      tintLinear: Object.freeze([0.88, 0.95, 1.0]),
      intensityBoost: 0,
    });
  }

  const seed = hashIdUint32(`cleaning:${idText}`);
  const direction = (seed & 1) === 0 ? 1 : -1;
  const phaseShift = ((seed >>> 1) % 100) / 100 * 0.25;
  const rawProgress = clamp01(((h - 20.5) / 4.5 + phaseShift) % 1.0);
  const sweepNorm = direction > 0 ? rawProgress : 1 - rawProgress;
  const cleaningFloor = Math.max(1, Math.min(floors - 1, Math.round(1 + sweepNorm * (floors - 2))));

  return Object.freeze({
    active: true,
    cleaningFloor,
    bandWidth: 1.5,
    direction,
    tintLinear: Object.freeze([0.88, 0.95, 1.0]),
    intensityBoost: 1.28,
  });
}

/**
 * Evaluates optional rooftop light program (楼顶灯光节目), tagged 'authored-local'.
 */
export function sampleRooftopLightProgram(buildingId, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const idText = buildingId == null ? 'anonymous-building' : String(buildingId);
  const family = normalizeBuildingFamily(opts.family);
  const hour = sanitizeHour(opts.hour);
  const heightMeters = Number.isFinite(opts.heightMeters) && opts.heightMeters > 0 ? opts.heightMeters : 24;
  const isLandmark = opts.isLandmark === true;
  const explicitEnable = opts.enabled === true ? true : opts.enabled === false ? false : null;

  const eligible = explicitEnable !== null
    ? explicitEnable
    : isLandmark || (heightMeters >= 45 && (family === 'commercial' || family === 'office' || family === 'hotel'));

  const h = toLateNightAxis(hour);
  const startHour = 19.5;
  const endHour = 23.25;
  const inSchedule = h >= startHour && h <= endHour;
  const active = eligible && inSchedule;

  const seed = hashIdUint32(`rooftop:${idText}`);
  const patternIndex = seed % ROOFTOP_SHOW_PATTERNS.length;
  const palette = ROOFTOP_PALETTES[(seed >>> 3) % ROOFTOP_PALETTES.length];
  const speedHz = Math.round((0.18 + ((seed >>> 6) % 25) * 0.01) * 1e4) / 1e4;

  let envelope = 0;
  if (active) {
    const fadeIn = smoothstep(startHour, startHour + 0.25, h);
    const fadeOut = 1 - smoothstep(endHour - 0.25, endHour, h);
    envelope = Math.round(fadeIn * fadeOut * 1e4) / 1e4;
  }

  return Object.freeze({
    eligible,
    active,
    provenance: WINDOW_LIFE_PROVENANCE,
    schedule: Object.freeze({
      startHour,
      endHour,
      label: WINDOW_LIFE_PROVENANCE,
    }),
    pattern: ROOFTOP_SHOW_PATTERNS[patternIndex],
    patternId: patternIndex,
    primaryColorLinear: palette.primary,
    secondaryColorLinear: palette.secondary,
    speedHz,
    intensity: active ? Math.round(1.65 * envelope * 1e4) / 1e4 : 0,
    shaderUniforms: Object.freeze({
      uRooftopShowActive: active ? envelope : 0,
      uRooftopSpeed: speedHz,
      uRooftopPatternId: patternIndex,
    }),
  });
}

/**
 * Deterministic per-building, per-hour, per-window-cell life vignette sampler.
 */
export function sampleWindowLifeVignette(buildingId, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const idText = buildingId == null ? 'anonymous-building' : String(buildingId);
  const family = normalizeBuildingFamily(opts.family);
  const hour = sanitizeHour(opts.hour);
  const f = Math.max(0, Math.floor(Number.isFinite(Number(opts.floorIndex)) ? Number(opts.floorIndex) : 0));
  const b = Math.floor(Number.isFinite(Number(opts.bayIndex)) ? Number(opts.bayIndex) : 0);
  const totalFloors = Math.max(1, Math.floor(Number.isFinite(Number(opts.totalFloors)) ? Number(opts.totalFloors) : 12));

  const profile = sampleBuildingWindowProfile(idText, family);
  const seedNorm = profile.seedNormalized;
  const isGround = f === 0;

  const litRoll = evalWindowHash21(Math.fround(b + 3.1), Math.fround(f + 7.7), Math.fround(seedNorm));
  const curtainRoll = evalWindowHash21(Math.fround(b + 67.1), Math.fround(f + 29.5), Math.fround(seedNorm + 4.53));
  const tvRoll = evalWindowHash21(Math.fround(b + 13.7), Math.fround(f + 43.9), Math.fround(seedNorm + 6.17));

  const floorTurnoffWeight = isGround
    ? evaluateSupperGroundRetention(hour, family).rateMultiplier
    : evaluateFloorTurnoffWeight(hour, f, totalFloors, family);

  const supper = isGround ? evaluateSupperGroundRetention(hour, family) : { active: false, rateMultiplier: 0 };
  const cleaning = family === 'office'
    ? evaluateOfficeCleaningSweep(idText, hour, totalFloors)
    : Object.freeze({ active: false, cleaningFloor: -1, bandWidth: 1.5, direction: 1, tintLinear: Object.freeze([0.88, 0.95, 1.0]), intensityBoost: 0 });

  const isCleaningFloor = cleaning.active && !isGround && Math.abs(f - cleaning.cleaningFloor) <= 0.6;
  const baseRate = isGround ? profile.groundFloorLitRate : profile.upperFloorLitRate;
  const effectiveRate = isCleaningFloor
    ? Math.max(baseRate * floorTurnoffWeight, 0.88)
    : baseRate * floorTurnoffWeight;

  const lit = effectiveRate > 0 && litRoll < effectiveRate;

  // Curtain color & geometry variation
  const swatchIdx = Math.floor(curtainRoll * CURTAIN_SWATCHES.length) % CURTAIN_SWATCHES.length;
  const swatch = CURTAIN_SWATCHES[swatchIdx];
  const curtainBlocked = curtainRoll < profile.curtain.coverage;
  const curtainDrop = Math.round(lerp(0.28, 0.82, (curtainRoll * 17.31) % 1) * 1e4) / 1e4;
  const sideSpan = Math.round(lerp(0.16, 0.42, (curtainRoll * 13.73) % 1) * 1e4) / 1e4;

  // Residential TV blue-light micro-flicker (uniform uTime driven on GPU)
  const h = toLateNightAxis(hour);
  const tvHourWindow = h >= 19.0 && h <= 23.75;
  const tvActive = lit && family === 'residential' && !isGround && tvHourWindow && tvRoll < 0.28;
  const tvFreqHz = Math.round((1.6 + ((tvRoll * 29.3) % 1) * 2.4) * 1e4) / 1e4;
  const tvPhase = Math.round(((tvRoll * 71.7) % 1) * Math.PI * 2 * 1e4) / 1e4;

  // Compute representative linear color & intensity
  let baseRgb = isGround && supper.active
    ? [1.0, 0.74, 0.38]
    : isCleaningFloor
      ? [...cleaning.tintLinear]
      : tvActive
        ? [0.42, 0.72, 1.0]
        : [...profile.paletteLinear.warmYellow];

  if (curtainBlocked && !isGround) {
    baseRgb = baseRgb.map((c, i) => lerp(c, swatch.linearTint[i], swatch.opacity));
  }

  const intensity = lit
    ? Math.round(
        profile.emissiveIntensity *
        (isCleaningFloor ? cleaning.intensityBoost : 1.0) *
        (curtainBlocked ? profile.curtain.translucency : 1.0) *
        1e4,
      ) / 1e4
    : 0;

  const emissiveLinear = Object.freeze(baseRgb.map((c) => Math.round(c * intensity * 1e4) / 1e4));

  const rooftopProgram = sampleRooftopLightProgram(idText, {
    family,
    hour,
    heightMeters: opts.heightMeters,
    isLandmark: opts.isLandmark,
    enabled: opts.rooftopShow,
  });

  return Object.freeze({
    buildingId: idText,
    family,
    hour,
    floorIndex: f,
    bayIndex: b,
    lit,
    isGround,
    floorTurnoffWeight,
    supperShopActive: Boolean(lit && isGround && supper.active),
    tvActive,
    tvFlicker: Object.freeze({
      active: tvActive,
      tintLinear: Object.freeze([0.42, 0.72, 1.0]),
      freqHz: tvFreqHz,
      depth: tvActive ? 0.18 : 0,
      phase: tvPhase,
    }),
    curtain: Object.freeze({
      id: swatch.id,
      style: swatch.style,
      blocked: curtainBlocked,
      linearTint: swatch.linearTint,
      opacity: swatch.opacity,
      dropFraction: curtainDrop,
      sideSpan,
    }),
    cleaning: Object.freeze({
      active: cleaning.active,
      isCleaningFloor,
      cleaningFloor: cleaning.cleaningFloor,
      intensityBoost: isCleaningFloor ? cleaning.intensityBoost : 0,
    }),
    rooftopProgram,
    intensity,
    emissiveLinear,
  });
}

/**
 * Generates pure GLSL helpers for shader-time-driven TV flicker, curtain tinting,
 * and rooftop light shows (zero CPU per-frame loop).
 */
export function buildWindowLifeGLSL(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const prefix = typeof opts.prefix === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(opts.prefix)
    ? opts.prefix
    : 'wl';
  const includeUniforms = opts.includeUniforms !== false;

  const uniformDeclarations = /* glsl */`
uniform float uTime;
uniform float uRooftopShowActive;
uniform float uRooftopSpeed;
uniform float uRooftopPatternId;
`.trim();

  const glslBody = /* glsl */`
vec3 ${prefix}EvalTvFlicker(vec2 cellIndex, float buildingSeed, float timeSec, float tvActive) {
  if (tvActive <= 0.001) {
    return vec3(0.0);
  }
  float phase = fract((cellIndex.x * 0.37 + cellIndex.y * 0.73 + buildingSeed) * 1.618) * 6.28318;
  float waveA = sin(timeSec * 3.1 + phase);
  float waveB = sin(timeSec * 7.3 + phase * 1.7);
  float flicker = 0.82 + 0.18 * (0.65 * waveA + 0.35 * waveB);
  return vec3(0.42, 0.72, 1.00) * (flicker * tvActive);
}

vec3 ${prefix}ApplyCurtainTint(vec3 roomCol, vec2 paneUv, vec3 curtainTint, float curtainOpacity, float sideSpan) {
  float drapeMask = max(step(paneUv.x, sideSpan), step(1.0 - sideSpan, paneUv.x));
  float foldShade = 0.88 + 0.12 * sin(paneUv.x * 24.0);
  vec3 tinted = mix(roomCol, roomCol * curtainTint * foldShade, clamp(curtainOpacity, 0.0, 0.85));
  return mix(roomCol, tinted, drapeMask);
}

vec3 ${prefix}EvalRooftopLightShow(vec3 worldPos, float timeSec, float showActive, float speedHz, vec3 primaryCol, vec3 secondaryCol) {
  if (showActive <= 0.001) {
    return vec3(0.0);
  }
  float sweep = sin(worldPos.x * 0.12 + worldPos.z * 0.09 - timeSec * speedHz * 6.28318) * 0.5 + 0.5;
  float pulse = 0.72 + 0.28 * sin(timeSec * speedHz * 3.14159);
  return mix(primaryCol, secondaryCol, sweep) * (showActive * pulse);
}
`.trim();

  const code = includeUniforms ? `${uniformDeclarations}\n\n${glslBody}` : glslBody;
  const reserved = findReservedGLSLWords(code);
  if (reserved.length) {
    throw new Error(`Reserved GLSL keyword(s) in window life GLSL: ${reserved.join(', ')}`);
  }

  return Object.freeze({
    version: 1,
    prefix,
    uniformDeclarations,
    code,
    entryPoints: Object.freeze({
      tvFlicker: `${prefix}EvalTvFlicker`,
      curtainTint: `${prefix}ApplyCurtainTint`,
      rooftopLightShow: `${prefix}EvalRooftopLightShow`,
    }),
  });
}
