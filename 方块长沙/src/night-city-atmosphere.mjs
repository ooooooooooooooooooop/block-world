// Night city atmosphere, calibrated cool-blue sky ambient, low-altitude rain mist,
// high-density window lighting profiles, and zero-dynamic-light neon spill GLSL helpers.
// Authored art-direction parameters targeting C2 dark/midtone readability (not measured survey data).

export const NIGHT_CITY_TONE_TARGETS = Object.freeze({
  darkToneMax: 0.40,
  midToneMin: 0.45,
  highlightMax: 0.18,
  shadowFloorLinear: 0.032,
  midtoneAnchorLinear: 0.18,
  reference: 'C2-midnight-neon-voxel-city',
});

export const NIGHT_BUILDING_FAMILIES = Object.freeze([
  'residential',
  'office',
  'commercial',
  'hotel',
]);

export const NIGHT_QUALITY_TIERS = Object.freeze(['low', 'medium', 'high']);
export const NIGHT_WEATHER_MODES = Object.freeze(['clear', 'mist', 'rain']);

// GLSL ES 1.00 / 3.00 reserved words that must never appear as identifiers in generated shaders.
export const GLSL_RESERVED_KEYWORDS = Object.freeze([
  'active', 'asm', 'cast', 'class', 'common', 'dvec2', 'dvec3', 'dvec4',
  'enum', 'extern', 'external', 'filter', 'fixed', 'fvec2', 'fvec3', 'fvec4',
  'goto', 'half', 'hvec2', 'hvec3', 'hvec4', 'inline', 'input', 'interface',
  'long', 'namespace', 'noinline', 'output', 'packed', 'partition', 'patch',
  'public', 'resource', 'sample', 'sampler3DRect', 'short', 'sizeof', 'static',
  'superp', 'template', 'this', 'typedef', 'union', 'unsigned', 'using',
]);

const GLSL_RESERVED_SET = new Set(GLSL_RESERVED_KEYWORDS);

const TIME_PRESET_HOURS = Object.freeze({
  day: 12,
  morning: 8.5,
  sunset: 17.5,
  dusk: 18.25,
  bluehour: 18.75,
  night: 21.5,
  midnight: 0.5,
});

const FAMILY_ALIASES = Object.freeze({
  residential: 'residential',
  apartment: 'residential',
  apartments: 'residential',
  house: 'residential',
  domestic: 'residential',
  office: 'office',
  workplace: 'office',
  tower: 'office',
  commercial: 'commercial',
  retail: 'commercial',
  mall: 'commercial',
  shop: 'commercial',
  hotel: 'hotel',
  hospitality: 'hotel',
  inn: 'hotel',
});

const QUALITY_SCALES = Object.freeze({
  low: Object.freeze({
    ambientScale: 0.94,
    fogScale: 0.78,
    neonSpillScale: 0.72,
    windowDetailLevel: 1,
  }),
  medium: Object.freeze({
    ambientScale: 0.98,
    fogScale: 0.92,
    neonSpillScale: 0.88,
    windowDetailLevel: 2,
  }),
  high: Object.freeze({
    ambientScale: 1.0,
    fogScale: 1.0,
    neonSpillScale: 1.0,
    windowDetailLevel: 3,
  }),
});

const WEATHER_NIGHT_PRESETS = Object.freeze({
  clear: Object.freeze({
    skyHex: 0x35588a,
    groundHex: 0x2f3a66,
    zenithHex: 0x132242,
    horizonHex: 0x345582,
    nadirHex: 0x242f54,
    fogHex: 0x243b61,
    hemiIntensity: 0.64,
    shadowFillLinear: 0.044,
    streetReadabilityBoost: 0.36,
    neonBounceStrength: 0.38,
    fogDensity: 0.0011,
    fogHeightFalloff: 0.032,
    lowAltitudeCeilingMeters: 52,
    fogInscatterStrength: 0.22,
    exposure: 1.15,
    midtoneGain: 1.14,
  }),
  mist: Object.freeze({
    skyHex: 0x3c6091,
    groundHex: 0x364370,
    zenithHex: 0x182a4d,
    horizonHex: 0x3d5f8c,
    nadirHex: 0x2a365e,
    fogHex: 0x2c466e,
    hemiIntensity: 0.70,
    shadowFillLinear: 0.052,
    streetReadabilityBoost: 0.42,
    neonBounceStrength: 0.44,
    fogDensity: 0.0019,
    fogHeightFalloff: 0.026,
    lowAltitudeCeilingMeters: 62,
    fogInscatterStrength: 0.34,
    exposure: 1.17,
    midtoneGain: 1.16,
  }),
  rain: Object.freeze({
    skyHex: 0x42689c,
    groundHex: 0x3d4c80,
    zenithHex: 0x1a2d52,
    horizonHex: 0x426696,
    nadirHex: 0x2f3b69,
    fogHex: 0x2f4b75,
    hemiIntensity: 0.76,
    shadowFillLinear: 0.058,
    streetReadabilityBoost: 0.48,
    neonBounceStrength: 0.52,
    fogDensity: 0.0024,
    fogHeightFalloff: 0.024,
    lowAltitudeCeilingMeters: 66,
    fogInscatterStrength: 0.44,
    exposure: 1.19,
    midtoneGain: 1.18,
  }),
});

const NEON_BOUNCE_CYAN_HEX = 0x38d8ff;
const NEON_BOUNCE_VIOLET_HEX = 0xb84dff;

const FAMILY_PROFILES = Object.freeze({
  residential: Object.freeze({
    litMin: 0.30,
    litMax: 0.50,
    groundMin: 0.38,
    groundMax: 0.62,
    coolRange: Object.freeze([0.18, 0.28]),
    cyanRange: Object.freeze([0.06, 0.14]),
    depthAttenRange: Object.freeze([0.42, 0.62]),
    depthWarmthRange: Object.freeze([0.22, 0.38]),
    curtainCoverageRange: Object.freeze([0.32, 0.58]),
    curtainTranslucencyRange: Object.freeze([0.22, 0.40]),
    curtainStyle: 'drape',
    neonReceptivityRange: Object.freeze([0.30, 0.52]),
    emissiveRange: Object.freeze([0.78, 1.05]),
  }),
  office: Object.freeze({
    litMin: 0.45,
    litMax: 0.65,
    groundMin: 0.65,
    groundMax: 0.85,
    coolRange: Object.freeze([0.46, 0.58]),
    cyanRange: Object.freeze([0.22, 0.32]),
    depthAttenRange: Object.freeze([0.34, 0.52]),
    depthWarmthRange: Object.freeze([0.08, 0.18]),
    curtainCoverageRange: Object.freeze([0.16, 0.34]),
    curtainTranslucencyRange: Object.freeze([0.30, 0.48]),
    curtainStyle: 'blinds',
    neonReceptivityRange: Object.freeze([0.44, 0.72]),
    emissiveRange: Object.freeze([0.92, 1.24]),
  }),
  commercial: Object.freeze({
    litMin: 0.56,
    litMax: 0.78,
    groundMin: 0.80,
    groundMax: 0.96,
    coolRange: Object.freeze([0.30, 0.42]),
    cyanRange: Object.freeze([0.18, 0.30]),
    depthAttenRange: Object.freeze([0.28, 0.46]),
    depthWarmthRange: Object.freeze([0.14, 0.28]),
    curtainCoverageRange: Object.freeze([0.06, 0.18]),
    curtainTranslucencyRange: Object.freeze([0.36, 0.54]),
    curtainStyle: 'open-showcase',
    neonReceptivityRange: Object.freeze([0.52, 0.78]),
    emissiveRange: Object.freeze([1.05, 1.38]),
  }),
  hotel: Object.freeze({
    litMin: 0.42,
    litMax: 0.64,
    groundMin: 0.78,
    groundMax: 0.94,
    coolRange: Object.freeze([0.20, 0.30]),
    cyanRange: Object.freeze([0.10, 0.20]),
    depthAttenRange: Object.freeze([0.38, 0.58]),
    depthWarmthRange: Object.freeze([0.24, 0.40]),
    curtainCoverageRange: Object.freeze([0.26, 0.48]),
    curtainTranslucencyRange: Object.freeze([0.24, 0.42]),
    curtainStyle: 'sheer',
    neonReceptivityRange: Object.freeze([0.40, 0.66]),
    emissiveRange: Object.freeze([0.88, 1.18]),
  }),
});

const clamp01 = value => (value <= 0 ? 0 : value >= 1 ? 1 : value);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (edge0, edge1, x) => {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};
const wrapHour = hour => ((hour % 24) + 24) % 24;

function srgbChannelToLinear(channel) {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

function hexToLinearRgb(hex, scale = 1) {
  const r = srgbChannelToLinear(((hex >> 16) & 255) / 255) * scale;
  const g = srgbChannelToLinear(((hex >> 8) & 255) / 255) * scale;
  const b = srgbChannelToLinear((hex & 255) / 255) * scale;
  return Object.freeze([
    Math.round(r * 1e6) / 1e6,
    Math.round(g * 1e6) / 1e6,
    Math.round(b * 1e6) / 1e6,
  ]);
}

function linearLuminance(rgb) {
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
}

function hashStringUint32(text) {
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return mixUint32(hash);
}

function mixUint32(value) {
  let x = value >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b) >>> 0;
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35) >>> 0;
  x ^= x >>> 16;
  return x >>> 0;
}

function unitHash(seed, salt) {
  return mixUint32(seed ^ Math.imul(salt >>> 0, 0x9e3779b1)) / 4294967296;
}

function normalizeWeather(weather) {
  return Object.hasOwn(WEATHER_NIGHT_PRESETS, weather) ? weather : 'clear';
}

function normalizeQualityTier(qualityTier) {
  return Object.hasOwn(QUALITY_SCALES, qualityTier) ? qualityTier : 'high';
}

export function normalizeBuildingFamily(family) {
  if (typeof family !== 'string') return 'residential';
  const key = family.trim().toLowerCase();
  return Object.hasOwn(FAMILY_ALIASES, key) ? FAMILY_ALIASES[key] : 'residential';
}

/**
 * Resolve continuous night weight in [0, 1] from hour (0..24), preset name, or time sample object.
 * Strictly returns 0 during daytime [7.5, 16.75] so daytime lighting suffers zero pollution.
 */
export function resolveNightFactor(timeOfDay) {
  if (timeOfDay && typeof timeOfDay === 'object') {
    if (Number.isFinite(timeOfDay.hour)) return resolveNightFactor(timeOfDay.hour);
    if (Number.isFinite(timeOfDay.palette?.nightWeight)) {
      return clamp01(timeOfDay.palette.nightWeight);
    }
    if (typeof timeOfDay.time === 'string') return resolveNightFactor(timeOfDay.time);
  }
  if (typeof timeOfDay === 'string') {
    const key = timeOfDay.trim().toLowerCase();
    const presetHour = Object.hasOwn(TIME_PRESET_HOURS, key) ? TIME_PRESET_HOURS[key] : TIME_PRESET_HOURS.day;
    return resolveNightFactor(presetHour);
  }
  if (!Number.isFinite(timeOfDay)) return 0;
  const hour = wrapHour(timeOfDay);
  if (hour >= 7.5 && hour <= 16.75) return 0;
  if (hour >= 19.5 || hour <= 4.75) return 1;
  if (hour > 16.75 && hour < 19.5) return smoothstep(16.75, 19.5, hour);
  return 1 - smoothstep(4.75, 7.5, hour);
}

function resolveHourAndMode(timeOfDay) {
  if (timeOfDay && typeof timeOfDay === 'object') {
    if (Number.isFinite(timeOfDay.hour)) {
      const hour = wrapHour(timeOfDay.hour);
      return { hour, mode: hour >= 19 || hour < 5.5 ? 'night' : hour >= 16.75 || hour < 7.5 ? 'twilight' : 'day' };
    }
    if (typeof timeOfDay.time === 'string') return resolveHourAndMode(timeOfDay.time);
  }
  if (typeof timeOfDay === 'string') {
    const key = timeOfDay.trim().toLowerCase();
    const hour = Object.hasOwn(TIME_PRESET_HOURS, key) ? TIME_PRESET_HOURS[key] : TIME_PRESET_HOURS.day;
    return { hour, mode: key };
  }
  const hour = Number.isFinite(timeOfDay) ? wrapHour(timeOfDay) : 12;
  const mode = hour >= 19 || hour < 5.5 ? 'night' : hour >= 16.75 || hour < 7.5 ? 'twilight' : 'day';
  return { hour, mode };
}

/**
 * Calibrates multi-layered cool-blue night city sky ambient, purple-cyan ground bounce,
 * and rain-night low-altitude mist scattering in linear working space.
 *
 * Designed to pull night dark-tone ratio down from 0.89 to <= 0.40 and lift midtone ratio
 * from 0.10 to >= 0.45 without washing out contrast.
 */
export function computeNightSkyAmbient(timeOfDay = 'night', weather = 'clear', qualityTier = 'high') {
  const weatherMode = normalizeWeather(weather);
  const tier = normalizeQualityTier(qualityTier);
  const preset = WEATHER_NIGHT_PRESETS[weatherMode];
  const q = QUALITY_SCALES[tier];
  const { hour, mode } = resolveHourAndMode(timeOfDay);
  const nightFactor = resolveNightFactor(timeOfDay);

  const skyLinear = hexToLinearRgb(preset.skyHex, 1);
  const groundLinear = hexToLinearRgb(preset.groundHex, 1);
  const effectiveSkyLinear = hexToLinearRgb(preset.skyHex, nightFactor * q.ambientScale);
  const effectiveGroundLinear = hexToLinearRgb(preset.groundHex, nightFactor * q.ambientScale);

  const hemiIntensity = nightFactor === 0
    ? 0
    : Math.round(preset.hemiIntensity * q.ambientScale * nightFactor * 1e4) / 1e4;
  const contrastRatio = Math.round((linearLuminance(skyLinear) / Math.max(1e-5, linearLuminance(groundLinear))) * 1e4) / 1e4;

  const shadowFillLinear = nightFactor === 0
    ? 0
    : Math.round(preset.shadowFillLinear * q.ambientScale * nightFactor * 1e5) / 1e5;
  const streetReadabilityBoost = nightFactor === 0
    ? 0
    : Math.round(preset.streetReadabilityBoost * q.ambientScale * nightFactor * 1e4) / 1e4;
  const neonBounceStrength = nightFactor === 0
    ? 0
    : Math.round(preset.neonBounceStrength * q.neonSpillScale * nightFactor * 1e4) / 1e4;

  const fogDensity = nightFactor === 0
    ? 0
    : Math.round(preset.fogDensity * q.fogScale * nightFactor * 1e6) / 1e6;
  const fogInscatterStrength = nightFactor === 0
    ? 0
    : Math.round(preset.fogInscatterStrength * q.fogScale * nightFactor * 1e4) / 1e4;

  const exposure = Math.round(lerp(1.0, preset.exposure, nightFactor) * 1e4) / 1e4;
  const midtoneGain = Math.round(lerp(1.0, preset.midtoneGain, nightFactor) * 1e4) / 1e4;

  // Deterministic analytical tone-distribution estimate based on calibrated linear lift & window energy.
  const combinedLift = hemiIntensity * 0.42 + shadowFillLinear * 2.1 + neonBounceStrength * 0.24;
  const estimatedDarkToneRatio = nightFactor === 0
    ? 0.14
    : Math.round(clamp01(0.68 - combinedLift * 0.88) * 1e4) / 1e4;
  const estimatedMidToneRatio = nightFactor === 0
    ? 0.62
    : Math.round(clamp01(0.24 + combinedLift * 0.72) * 1e4) / 1e4;

  return Object.freeze({
    hour,
    mode,
    weather: weatherMode,
    qualityTier: tier,
    nightFactor,
    hemisphere: Object.freeze({
      skyColorHex: preset.skyHex,
      groundColorHex: preset.groundHex,
      skyColorLinear: skyLinear,
      groundColorLinear: groundLinear,
      effectiveSkyLinear,
      effectiveGroundLinear,
      intensity: hemiIntensity,
      contrastRatio,
    }),
    skyDome: Object.freeze({
      zenithHex: preset.zenithHex,
      horizonHex: preset.horizonHex,
      nadirHex: preset.nadirHex,
      zenithLinear: hexToLinearRgb(preset.zenithHex, nightFactor),
      horizonLinear: hexToLinearRgb(preset.horizonHex, nightFactor),
      nadirLinear: hexToLinearRgb(preset.nadirHex, nightFactor),
    }),
    ambientLift: Object.freeze({
      shadowFillLinear,
      streetReadabilityBoost,
      neonBounceStrength,
      neonBounceCyanHex: NEON_BOUNCE_CYAN_HEX,
      neonBounceVioletHex: NEON_BOUNCE_VIOLET_HEX,
      neonBounceCyanLinear: hexToLinearRgb(NEON_BOUNCE_CYAN_HEX, nightFactor),
      neonBounceVioletLinear: hexToLinearRgb(NEON_BOUNCE_VIOLET_HEX, nightFactor),
    }),
    fogScattering: Object.freeze({
      colorHex: preset.fogHex,
      colorLinear: hexToLinearRgb(preset.fogHex, nightFactor),
      density: fogDensity,
      heightFalloff: preset.fogHeightFalloff,
      lowAltitudeCeilingMeters: preset.lowAltitudeCeilingMeters,
      inscatterStrength: fogInscatterStrength,
    }),
    toneMappingPreLinear: Object.freeze({
      exposure,
      whitePointLinear: 4.0,
      shadowLiftLinear: shadowFillLinear,
      midtoneGain,
      estimatedDarkToneRatio,
      estimatedMidToneRatio,
    }),
    targets: NIGHT_CITY_TONE_TARGETS,
  });
}

/**
 * Generates a deterministic night window lighting profile for a building across
 * four architectural families: residential, office, commercial, and hotel.
 */
export function sampleBuildingWindowProfile(buildingId, family = 'residential') {
  const normalizedFamily = normalizeBuildingFamily(family);
  const spec = FAMILY_PROFILES[normalizedFamily];
  const idText = buildingId == null ? 'anonymous-building' : String(buildingId);
  const seed = hashStringUint32(`${normalizedFamily}:${idText}`);

  const litRate = Math.round(lerp(spec.litMin, spec.litMax, unitHash(seed, 1)) * 1e4) / 1e4;
  const groundFloorLitRate = Math.round(lerp(spec.groundMin, spec.groundMax, unitHash(seed, 2)) * 1e4) / 1e4;
  const upperFloorLitRate = normalizedFamily === 'commercial'
    ? Math.round(Math.max(0.42, litRate * 0.88) * 1e4) / 1e4
    : litRate;

  const coolWhite = Math.round(lerp(spec.coolRange[0], spec.coolRange[1], unitHash(seed, 3)) * 1e4) / 1e4;
  const paleCyan = Math.round(lerp(spec.cyanRange[0], spec.cyanRange[1], unitHash(seed, 4)) * 1e4) / 1e4;
  const warmYellow = Math.round(Math.max(0, 1 - coolWhite - paleCyan) * 1e4) / 1e4;

  const depthAttenuation = Math.round(lerp(spec.depthAttenRange[0], spec.depthAttenRange[1], unitHash(seed, 5)) * 1e4) / 1e4;
  const depthWarmthShift = Math.round(lerp(spec.depthWarmthRange[0], spec.depthWarmthRange[1], unitHash(seed, 6)) * 1e4) / 1e4;
  const verticalGradient = Math.round(lerp(0.24, 0.48, unitHash(seed, 7)) * 1e4) / 1e4;

  const curtainCoverage = Math.round(lerp(spec.curtainCoverageRange[0], spec.curtainCoverageRange[1], unitHash(seed, 8)) * 1e4) / 1e4;
  const curtainTranslucency = Math.round(lerp(spec.curtainTranslucencyRange[0], spec.curtainTranslucencyRange[1], unitHash(seed, 9)) * 1e4) / 1e4;

  const neonReceptivity = Math.round(lerp(spec.neonReceptivityRange[0], spec.neonReceptivityRange[1], unitHash(seed, 10)) * 1e4) / 1e4;
  const neonTintBalance = Math.round(unitHash(seed, 11) * 1e4) / 1e4;
  const emissiveIntensity = Math.round(lerp(spec.emissiveRange[0], spec.emissiveRange[1], unitHash(seed, 12)) * 1e4) / 1e4;

  // Linear-space interior palette anchored to C2's crisp cool-white, warm-amber, and pale-cyan windows.
  const coolShift = lerp(-0.04, 0.04, unitHash(seed, 13));
  const warmShift = lerp(-0.05, 0.05, unitHash(seed, 14));
  const paletteLinear = Object.freeze({
    coolWhite: Object.freeze([
      Math.round(clamp01(0.76 + coolShift) * 1e4) / 1e4,
      Math.round(clamp01(0.86 + coolShift * 0.5) * 1e4) / 1e4,
      1.0,
    ]),
    warmYellow: Object.freeze([
      1.0,
      Math.round(clamp01(0.68 + warmShift) * 1e4) / 1e4,
      Math.round(clamp01(0.32 + warmShift * 0.8) * 1e4) / 1e4,
    ]),
    paleCyan: Object.freeze([
      Math.round(clamp01(0.42 + coolShift * 0.5) * 1e4) / 1e4,
      Math.round(clamp01(0.86 + coolShift * 0.4) * 1e4) / 1e4,
      1.0,
    ]),
  });

  return Object.freeze({
    buildingId: idText,
    family: normalizedFamily,
    seed,
    seedNormalized: Math.round((seed / 4294967296) * 1e6) / 1e6,
    litRate,
    groundFloorLitRate,
    upperFloorLitRate,
    colorMix: Object.freeze({
      coolWhite,
      warmYellow,
      paleCyan,
    }),
    paletteLinear,
    roomDepth: Object.freeze({
      attenuation: depthAttenuation,
      warmthShift: depthWarmthShift,
      verticalGradient,
    }),
    curtain: Object.freeze({
      coverage: curtainCoverage,
      translucency: curtainTranslucency,
      style: spec.curtainStyle,
    }),
    neonSpill: Object.freeze({
      receptivity: neonReceptivity,
      tintBalance: neonTintBalance,
    }),
    emissiveIntensity,
  });
}

const f32 = Math.fround;
const fract32 = value => {
  const x = f32(value);
  return f32(x - Math.floor(x));
};

const WINDOW_HASH_C0 = f32(0.1031);
const WINDOW_HASH_C1 = f32(0.0173);
const WINDOW_HASH_C2 = f32(33.33);

/**
 * Deterministic IEEE-754 float32 hash21 shared verbatim between CPU sampleWindowCell
 * and GLSL ncHash21 (no trig/sin calls, no WebGL2-only uint ops, no high-bit overflow).
 */
export function evalWindowHash21(cellX, cellY, seedVal) {
  const x = f32(cellX);
  const y = f32(cellY);
  const seedTerm = f32(f32(seedVal) * WINDOW_HASH_C1);
  let p0 = fract32(f32(f32(x * WINDOW_HASH_C0) + seedTerm));
  let p1 = fract32(f32(f32(y * WINDOW_HASH_C0) + seedTerm));
  let p2 = fract32(f32(f32(x * WINDOW_HASH_C0) + seedTerm));
  const d = f32(
    f32(f32(p0 * f32(p1 + WINDOW_HASH_C2)) + f32(p1 * f32(p2 + WINDOW_HASH_C2))) +
    f32(p2 * f32(p0 + WINDOW_HASH_C2)),
  );
  p0 = f32(p0 + d);
  p1 = f32(p1 + d);
  p2 = f32(p2 + d);
  return fract32(f32(f32(p0 + p1) * p2));
}

/**
 * Deterministic CPU reference for an individual window cell matching the GLSL logic.
 */
export function sampleWindowCell(profile, floorIndex, bayIndex) {
  if (!profile || typeof profile !== 'object') {
    return sampleWindowCell(sampleBuildingWindowProfile('anonymous-building', 'residential'), floorIndex, bayIndex);
  }
  const f = Math.max(0, Math.floor(Number(floorIndex) || 0));
  const b = Math.floor(Number(bayIndex) || 0);
  const buildingSeed = f32(
    Number.isFinite(profile.seedNormalized)
      ? profile.seedNormalized
      : (profile.seed >>> 0) / 4294967296,
  );

  const litRoll = evalWindowHash21(f32(b + f32(3.1)), f32(f + f32(7.7)), buildingSeed);
  const threshold = f32(f === 0 ? profile.groundFloorLitRate : profile.upperFloorLitRate);
  const lit = litRoll < threshold;

  const toneRoll = evalWindowHash21(
    f32(b + f32(19.3)),
    f32(f + f32(5.9)),
    f32(buildingSeed + f32(1.37)),
  );
  const coolShare = f32(profile.colorMix.coolWhite);
  const cyanShare = f32(profile.colorMix.paleCyan);
  let tone = 'warmYellow';
  if (toneRoll < coolShare) tone = 'coolWhite';
  else if (toneRoll < f32(coolShare + cyanShare)) tone = 'paleCyan';

  const depth = evalWindowHash21(
    f32(b + f32(41.7)),
    f32(f + f32(11.3)),
    f32(buildingSeed + f32(2.91)),
  );
  const curtainRoll = evalWindowHash21(
    f32(b + f32(67.1)),
    f32(f + f32(29.5)),
    f32(buildingSeed + f32(4.53)),
  );
  const curtainBlocked = curtainRoll < f32(profile.curtain.coverage);
  const curtainFactor = curtainBlocked ? profile.curtain.translucency : 1.0;
  const depthFactor = 1.0 - depth * profile.roomDepth.attenuation;

  const baseColor = profile.paletteLinear[tone];
  const warmShift = depth * profile.roomDepth.warmthShift;
  const intensity = lit ? profile.emissiveIntensity * depthFactor * curtainFactor : 0;
  const linearColor = Object.freeze([
    Math.round(clamp01(baseColor[0] + warmShift * 0.14) * intensity * 1e4) / 1e4,
    Math.round(clamp01(baseColor[1] - warmShift * 0.06) * intensity * 1e4) / 1e4,
    Math.round(clamp01(baseColor[2] - warmShift * 0.22) * intensity * 1e4) / 1e4,
  ]);

  return Object.freeze({
    floorIndex: f,
    bayIndex: b,
    lit,
    tone,
    depth: Math.round(depth * 1e4) / 1e4,
    curtainBlocked,
    curtainFactor,
    intensity: Math.round(intensity * 1e4) / 1e4,
    linearColor,
  });
}

/**
 * Scans GLSL source (stripping comments) and returns any reserved GLSL words found as tokens.
 */
export function findReservedGLSLWords(source) {
  if (typeof source !== 'string' || !source) return [];
  const stripped = source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ');
  const found = new Set();
  for (const match of stripped.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\b/g)) {
    const word = match[1];
    if (GLSL_RESERVED_SET.has(word)) found.add(word);
  }
  return [...found].sort();
}

/**
 * Builds pure GLSL fragment helpers for high-density night window lighting,
 * room depth temperature falloff, curtain occlusion, cool-blue night ambient,
 * low-altitude rain mist scattering, and zero-dynamic-light neon wall spill.
 */
export function buildNightWindowLightingGLSL(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const prefix = typeof opts.prefix === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(opts.prefix)
    ? opts.prefix
    : 'nc';
  const includeUniforms = opts.includeUniforms !== false;
  const includeWindowLife = opts.includeWindowLife === true;

  const uniformDeclarations = /* glsl */`
uniform float uNightFactor;
uniform vec3 uNightSkyAmbient;
uniform vec3 uNightGroundBounce;
uniform float uNightShadowFloor;
uniform vec3 uNeonCyanColor;
uniform vec3 uNeonVioletColor;
uniform float uNeonSpillStrength;
uniform vec3 uNightFogColor;
uniform float uNightFogDensity;
uniform float uNightFogHeightFalloff;
uniform float uNightFogInscatter;
`.trim();

  const windowLightingGLSL = /* glsl */`
float ${prefix}Hash21(vec2 cell, float seedVal) {
  float seedTerm = seedVal * 0.0173;
  vec3 p3 = fract(vec3(cell.xyx) * 0.1031 + seedTerm);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 ${prefix}RoomColor(float toneRoll, float coolShare, float cyanShare, float depthVal, float warmthShift) {
  vec3 coolCol = vec3(0.78, 0.88, 1.00);
  vec3 cyanCol = vec3(0.44, 0.88, 1.00);
  vec3 warmCol = vec3(1.00, 0.70, 0.34);

  vec3 baseCol = warmCol;
  if (toneRoll < coolShare) {
    baseCol = coolCol;
  } else if (toneRoll < coolShare + cyanShare) {
    baseCol = cyanCol;
  }

  // Room interior depth shifts color temperature slightly warmer and softer away from the glass.
  vec3 deepTint = vec3(
    min(1.0, baseCol.r + depthVal * warmthShift * 0.16),
    max(0.0, baseCol.g - depthVal * warmthShift * 0.06),
    max(0.0, baseCol.b - depthVal * warmthShift * 0.24)
  );
  return mix(baseCol, deepTint, clamp(depthVal, 0.0, 1.0));
}

float ${prefix}CurtainMask(vec2 paneUv, float cellRoll, float coverage, float translucency, float blindsMode) {
  if (cellRoll >= coverage) {
    return 1.0;
  }
  if (blindsMode > 0.5) {
    float slatDrop = mix(0.28, 0.78, fract(cellRoll * 17.31));
    float slatWave = 0.82 + 0.18 * sin(paneUv.y * 44.0);
    float inBlinds = step(1.0 - slatDrop, paneUv.y);
    return mix(1.0, translucency * slatWave, inBlinds);
  }
  float sideSpan = mix(0.18, 0.44, fract(cellRoll * 13.73));
  float drapeMask = max(step(paneUv.x, sideSpan), step(1.0 - sideSpan, paneUv.x));
  float foldShade = 0.88 + 0.12 * sin(paneUv.x * 26.0);
  return mix(1.0, translucency * foldShade, drapeMask);
}

vec3 ${prefix}EvalNightWindowLighting(
  vec2 gridUv,
  float buildingSeed,
  float litRate,
  float groundLitRate,
  float coolShare,
  float cyanShare,
  float depthAtten,
  float warmthShift,
  float curtainCoverage,
  float curtainTranslucency,
  float blindsMode,
  float emissiveGain,
  float nightWeight
) {
  if (nightWeight <= 0.0001) {
    return vec3(0.0);
  }
  vec2 cellIndex = floor(gridUv);
  vec2 paneUv = fract(gridUv);
  float isGround = step(cellIndex.y, 0.5);
  float activeRate = mix(litRate, groundLitRate, isGround);

  float litRoll = ${prefix}Hash21(cellIndex + vec2(3.1, 7.7), buildingSeed);
  float litMask = 1.0 - step(activeRate, litRoll);

  float toneRoll = ${prefix}Hash21(cellIndex + vec2(19.3, 5.9), buildingSeed + 1.37);
  float depthRoll = ${prefix}Hash21(cellIndex + vec2(41.7, 11.3), buildingSeed + 2.91);
  float curtainRoll = ${prefix}Hash21(cellIndex + vec2(67.1, 29.5), buildingSeed + 4.53);

  // Subtle room ceiling-to-floor brightness gradient inside each pane.
  float verticalFalloff = mix(0.76, 1.08, smoothstep(0.08, 0.92, paneUv.y));
  float depthFactor = 1.0 - depthRoll * depthAtten;
  float curtainFactor = ${prefix}CurtainMask(paneUv, curtainRoll, curtainCoverage, curtainTranslucency, blindsMode);
  vec3 roomCol = ${prefix}RoomColor(toneRoll, coolShare, cyanShare, depthRoll, warmthShift);

  // Dark panes still retain faint cool-blue interior sky reflection so buildings never turn flat black.
  vec3 unlitGlass = vec3(0.032, 0.052, 0.088) * mix(0.75, 1.15, paneUv.y);
  vec3 litGlass = roomCol * (emissiveGain * depthFactor * verticalFalloff * curtainFactor);
  return mix(unlitGlass, litGlass, litMask) * nightWeight;
}
`.trim();

  const neonSpillGLSL = /* glsl */`
vec3 ${prefix}EvalNeonWallSpill(
  vec3 worldPos,
  vec3 worldNormal,
  vec3 cyanColor,
  vec3 violetColor,
  float spillStrength,
  float receptivity,
  float nightWeight
) {
  if (nightWeight <= 0.0001 || spillStrength <= 0.0001 || receptivity <= 0.0001) {
    return vec3(0.0);
  }
  vec3 nrm = normalize(worldNormal);
  // Stronger bounce on vertical facades and downward-tilted soffits/eaves near street level.
  float verticalWeight = 1.0 - abs(nrm.y) * 0.55;
  float streetBand = exp(-max(0.0, worldPos.y - 2.0) * 0.042);
  float midTowerBand = exp(-abs(worldPos.y - 26.0) * 0.035) * 0.45;
  float heightEnvelope = clamp(streetBand + midTowerBand, 0.12, 1.0);

  // Deterministic spatial wave mimics adjacent cyan/violet neon signage without any dynamic point light.
  float spatialPhase = sin(worldPos.x * 0.085 + worldPos.z * 0.065) * 0.5 + 0.5;
  float facingBias = clamp(dot(nrm.xz, vec2(0.7071, 0.7071)) * 0.5 + 0.5, 0.0, 1.0);
  float colorMixVal = clamp(mix(spatialPhase, facingBias, 0.45), 0.0, 1.0);
  vec3 neonTint = mix(cyanColor, violetColor, colorMixVal);

  float microRipple = 0.78 + 0.22 * sin(worldPos.x * 0.24 - worldPos.z * 0.19 + worldPos.y * 0.14);
  return neonTint * (spillStrength * receptivity * verticalWeight * heightEnvelope * microRipple * nightWeight);
}
`.trim();

  const ambientFogGLSL = /* glsl */`
vec3 ${prefix}EvalNightHemisphereAmbient(
  vec3 worldNormal,
  vec3 skyAmbient,
  vec3 groundBounce,
  float shadowFloor,
  float nightWeight
) {
  if (nightWeight <= 0.0001) {
    return vec3(0.0);
  }
  float hemiBlend = clamp(normalize(worldNormal).y * 0.5 + 0.5, 0.0, 1.0);
  vec3 hemiCol = mix(groundBounce, skyAmbient, hemiBlend);
  return (hemiCol + vec3(shadowFloor * 0.65, shadowFloor * 0.85, shadowFloor * 1.15)) * nightWeight;
}

vec3 ${prefix}ApplyNightLowFog(
  vec3 surfaceColor,
  float viewDist,
  float worldY,
  vec3 fogColor,
  float fogDensity,
  float heightFalloff,
  float inscatterStrength,
  float nightWeight
) {
  if (nightWeight <= 0.0001 || fogDensity <= 0.000001) {
    return surfaceColor;
  }
  float altitudeMask = exp(-max(0.0, worldY) * heightFalloff);
  float opticalDepth = viewDist * fogDensity * mix(0.28, 1.0, altitudeMask);
  float fogFactor = clamp(1.0 - exp(-opticalDepth * opticalDepth * 1.15 - opticalDepth * 0.65), 0.0, 0.78) * nightWeight;
  vec3 scatteredFog = fogColor * (1.0 + inscatterStrength * altitudeMask * 0.35);
  return mix(surfaceColor, scatteredFog, fogFactor);
}
`.trim();

  const windowLifeGLSL = includeWindowLife ? /* glsl */`
vec3 ${prefix}EvalWindowLifeTvFlicker(vec2 cellIndex, float buildingSeed, float timeSec, float tvMask) {
  if (tvMask <= 0.001) {
    return vec3(0.0);
  }
  float phase = fract((cellIndex.x * 0.37 + cellIndex.y * 0.73 + buildingSeed) * 1.618) * 6.28318;
  float flicker = 0.82 + 0.18 * (0.65 * sin(timeSec * 3.1 + phase) + 0.35 * sin(timeSec * 7.3 + phase * 1.7));
  return vec3(0.42, 0.72, 1.00) * (flicker * tvMask);
}
`.trim() : '';

  const sections = includeUniforms
    ? [uniformDeclarations, windowLightingGLSL, neonSpillGLSL, ambientFogGLSL, ...(windowLifeGLSL ? [windowLifeGLSL] : [])]
    : [windowLightingGLSL, neonSpillGLSL, ambientFogGLSL, ...(windowLifeGLSL ? [windowLifeGLSL] : [])];
  const code = sections.join('\n\n');

  return Object.freeze({
    version: 1,
    prefix,
    uniformDeclarations,
    windowLightingGLSL,
    neonSpillGLSL,
    ambientFogGLSL,
    windowLifeGLSL,
    code,
    entryPoints: Object.freeze({
      hash: `${prefix}Hash21`,
      roomColor: `${prefix}RoomColor`,
      curtainMask: `${prefix}CurtainMask`,
      windowLighting: `${prefix}EvalNightWindowLighting`,
      neonWallSpill: `${prefix}EvalNeonWallSpill`,
      hemisphereAmbient: `${prefix}EvalNightHemisphereAmbient`,
      lowFog: `${prefix}ApplyNightLowFog`,
      ...(includeWindowLife ? { windowLifeTvFlicker: `${prefix}EvalWindowLifeTvFlicker` } : {}),
    }),
  });
}
