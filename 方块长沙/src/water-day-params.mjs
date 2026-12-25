// Pure, zero-THREE / zero-city-water daylight water parameters and sRGB saturation helpers.
// Extracted from g4-water-micro-detail.mjs so water-glint.mjs does not statically pull
// the lazy-loaded g4-water-micro-detail module into the initial bundle.

export const MAX_SRGB_SATURATION = 0.48;
export const SAFE_SRGB_SATURATION = 0.44;
const SAFE_UNIFORM_ABS_MAX = 1e6;

function clampNumber(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function clampFinite(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return clampNumber(n, min, max);
}

export function safeUniformNumber(value, fallback = 0) {
  const safeFallback =
    typeof fallback === 'number' && Number.isFinite(fallback) && Number.isFinite(Math.fround(fallback))
      ? clampNumber(fallback, -SAFE_UNIFORM_ABS_MAX, SAFE_UNIFORM_ABS_MAX)
      : 0;
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isFinite(Math.fround(value))) {
    return safeFallback;
  }
  return clampNumber(value, -SAFE_UNIFORM_ABS_MAX, SAFE_UNIFORM_ABS_MAX);
}

// WP-A7: day-time wind ripple layer + water glint linkage parameters.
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

function srgbToLinear(c) {
  return c < 0.04045 ? c * 0.0773993808 : Math.pow(c * 0.9478672986 + 0.0521327014, 2.4);
}

function linearToSrgb(c) {
  return c < 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 0.41666) - 0.055;
}

function extractSrgbChannels(hexOrColor) {
  if (hexOrColor && typeof hexOrColor === 'object') {
    // Duck-typing for THREE.Color instances (or compatible objects exposing getRGB(target, colorSpace))
    if (typeof hexOrColor.getRGB === 'function') {
      const rgb = { r: 0, g: 0, b: 0 };
      hexOrColor.getRGB(rgb, 'srgb');
      return {
        r: clampNumber(Number(rgb.r) || 0, 0, 1),
        g: clampNumber(Number(rgb.g) || 0, 0, 1),
        b: clampNumber(Number(rgb.b) || 0, 0, 1),
      };
    }
    // Plain linear-sRGB { r, g, b } object (e.g. returned by clampSrgbSaturation)
    if (
      typeof hexOrColor.r === 'number' &&
      typeof hexOrColor.g === 'number' &&
      typeof hexOrColor.b === 'number'
    ) {
      return {
        r: clampNumber(linearToSrgb(Math.max(0, hexOrColor.r)), 0, 1),
        g: clampNumber(linearToSrgb(Math.max(0, hexOrColor.g)), 0, 1),
        b: clampNumber(linearToSrgb(Math.max(0, hexOrColor.b)), 0, 1),
      };
    }
  }
  if (typeof hexOrColor === 'number' && Number.isFinite(hexOrColor)) {
    const hex = Math.floor(hexOrColor);
    return {
      r: clampNumber(linearToSrgb(srgbToLinear(((hex >> 16) & 255) / 255)), 0, 1),
      g: clampNumber(linearToSrgb(srgbToLinear(((hex >> 8) & 255) / 255)), 0, 1),
      b: clampNumber(linearToSrgb(srgbToLinear((hex & 255) / 255)), 0, 1),
    };
  }
  if (typeof hexOrColor === 'string') {
    const hexMatch = /^(?:#|0x)?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hexOrColor.trim());
    if (hexMatch) {
      let digits = hexMatch[1];
      if (digits.length === 3) {
        digits = digits[0] + digits[0] + digits[1] + digits[1] + digits[2] + digits[2];
      }
      const hex = Number.parseInt(digits, 16);
      return {
        r: clampNumber(linearToSrgb(srgbToLinear(((hex >> 16) & 255) / 255)), 0, 1),
        g: clampNumber(linearToSrgb(srgbToLinear(((hex >> 8) & 255) / 255)), 0, 1),
        b: clampNumber(linearToSrgb(srgbToLinear((hex & 255) / 255)), 0, 1),
      };
    }
  }
  return { r: 0, g: 0, b: 0 };
}

function srgbSaturationFromChannels(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta <= 1e-6) return 0;
  const l = (max + min) * 0.5;
  const hslSat = delta / (1 - Math.abs(2 * l - 1) || 1);
  const hsvSat = max > 1e-6 ? delta / max : 0;
  return Math.max(hslSat, hsvSat);
}

export function computeSrgbSaturation(hexOrColor) {
  const { r, g, b } = extractSrgbChannels(hexOrColor);
  return srgbSaturationFromChannels(r, g, b);
}

export function clampSrgbSaturation(hexOrColor, maxSaturation = SAFE_SRGB_SATURATION) {
  const limit = Math.min(MAX_SRGB_SATURATION, Math.max(0, Number(maxSaturation) || SAFE_SRGB_SATURATION));
  let { r, g, b } = extractSrgbChannels(hexOrColor);
  let lin = {
    r: srgbToLinear(r),
    g: srgbToLinear(g),
    b: srgbToLinear(b),
  };
  let sat = computeSrgbSaturation(lin);
  if (sat > limit) {
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    let guard = 0;
    while (sat > limit + 1e-4 && guard < 12) {
      const pull = Math.min(0.95, (limit / sat) * 0.96);
      r = luma + (r - luma) * pull;
      g = luma + (g - luma) * pull;
      b = luma + (b - luma) * pull;
      lin = {
        r: srgbToLinear(clampNumber(r, 0, 1)),
        g: srgbToLinear(clampNumber(g, 0, 1)),
        b: srgbToLinear(clampNumber(b, 0, 1)),
      };
      sat = computeSrgbSaturation(lin);
      guard += 1;
    }
  }
  return lin;
}
