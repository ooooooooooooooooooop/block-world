import { NEXT_GEN5_DUSK_PROFILE_ID } from './art-profile.mjs';

const clamp01 = (v) => (v <= 0 ? 0 : v >= 1 ? 1 : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (edge0, edge1, x) => {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};

function normalizeHour(hour) {
  if (typeof hour !== 'number' || !Number.isFinite(hour)) return 12;
  return ((hour % 24) + 24) % 24;
}

function normalizeWeather(weather) {
  return weather === 'mist' || weather === 'rain' ? weather : 'clear';
}

function lerpHexColor(hexA, hexB, t) {
  const k = clamp01(t);
  const ar = (hexA >> 16) & 0xff;
  const ag = (hexA >> 8) & 0xff;
  const ab = hexA & 0xff;
  const br = (hexB >> 16) & 0xff;
  const bg = (hexB >> 8) & 0xff;
  const bb = hexB & 0xff;
  const r = Math.round(lerp(ar, br, k)) & 0xff;
  const g = Math.round(lerp(ag, bg, k)) & 0xff;
  const b = Math.round(lerp(ab, bb, k)) & 0xff;
  return (r << 16) | (g << 8) | b;
}

// 24h cyclic keyframes for Next-Gen5 Dusk & Cinematic Sky Atmosphere:
// Deep night -> Dawn -> Morning Xiangjiang Mist -> Clear Day -> Golden Hour -> Fire-Cloud Sunset -> Blue Hour -> Night.
const GEN5_SKY_KEYFRAMES = Object.freeze([
  {
    hour: 0.0,
    top: 0x081024,
    horizon: 0x223456,
    bottom: 0x18253f,
    halo: 0x7da4e8,
    sunsetBand: 0.0,
    cloudUnderTint: 0x2f4368,
    starVisibility: 0.96,
    cityDome: { color: 0xffa860, intensity: 0.34, elevation: 0.14 },
    riverMist: 0.18,
    moonGlow: 0.85,
  },
  {
    hour: 4.5,
    top: 0x0a142c,
    horizon: 0x263a60,
    bottom: 0x1b2945,
    halo: 0x86aae8,
    sunsetBand: 0.0,
    cloudUnderTint: 0x34486e,
    starVisibility: 0.78,
    cityDome: { color: 0xffa65e, intensity: 0.32, elevation: 0.14 },
    riverMist: 0.36,
    moonGlow: 0.72,
  },
  {
    hour: 4.85,
    top: 0x122248,
    horizon: 0x765872,
    bottom: 0x363b58,
    halo: 0xc88d8c,
    sunsetBand: 0.16,
    cloudUnderTint: 0x8a6476,
    starVisibility: 0.56,
    cityDome: { color: 0xffa35d, intensity: 0.25, elevation: 0.13 },
    riverMist: 0.50,
    moonGlow: 0.46,
  },
  {
    hour: 5.25,
    top: 0x1b3366,
    horizon: 0xc68470,
    bottom: 0x5c5368,
    halo: 0xffa678,
    sunsetBand: 0.38,
    cloudUnderTint: 0xf08c6c,
    starVisibility: 0.28,
    cityDome: { color: 0xffa05c, intensity: 0.18, elevation: 0.12 },
    riverMist: 0.65,
    moonGlow: 0.22,
  },
  {
    hour: 6.25,
    top: 0x2c6db8,
    horizon: 0xf2c69c,
    bottom: 0x8ea9b8,
    halo: 0xffcf94,
    sunsetBand: 0.42,
    cloudUnderTint: 0xffb885,
    starVisibility: 0.0,
    cityDome: { color: 0xffb978, intensity: 0.05, elevation: 0.10 },
    riverMist: 0.88,
    moonGlow: 0.0,
  },
  {
    hour: 7.75,
    top: 0x2e8fd6,
    horizon: 0xbfe2f0,
    bottom: 0x98c2d1,
    halo: 0xffe8c4,
    sunsetBand: 0.10,
    cloudUnderTint: 0xffe3c4,
    starVisibility: 0.0,
    cityDome: { color: 0xffcfa0, intensity: 0.0, elevation: 0.08 },
    riverMist: 0.74,
    moonGlow: 0.0,
  },
  {
    hour: 10.5,
    top: 0x3596df,
    horizon: 0xa6dcf2,
    bottom: 0x97bdcf,
    halo: 0xfff4de,
    sunsetBand: 0.0,
    cloudUnderTint: 0xe3f1ff,
    starVisibility: 0.0,
    cityDome: { color: 0xfff0dd, intensity: 0.0, elevation: 0.08 },
    riverMist: 0.12,
    moonGlow: 0.0,
  },
  {
    hour: 14.5,
    top: 0x3694dc,
    horizon: 0xaadbf0,
    bottom: 0x99bdce,
    halo: 0xfff1d6,
    sunsetBand: 0.0,
    cloudUnderTint: 0xe8f2fc,
    starVisibility: 0.0,
    cityDome: { color: 0xffe8cc, intensity: 0.0, elevation: 0.08 },
    riverMist: 0.08,
    moonGlow: 0.0,
  },
  {
    hour: 16.75,
    top: 0x3f73b8,
    horizon: 0xf4c082,
    bottom: 0xa09195,
    halo: 0xffae5c,
    sunsetBand: 0.48,
    cloudUnderTint: 0xffad6c,
    starVisibility: 0.0,
    cityDome: { color: 0xffb36c, intensity: 0.02, elevation: 0.09 },
    riverMist: 0.14,
    moonGlow: 0.0,
  },
  {
    hour: 17.5,
    top: 0x3c589c,
    horizon: 0xff9454,
    bottom: 0x946a76,
    halo: 0xff7b3c,
    sunsetBand: 0.88,
    cloudUnderTint: 0xff6b42,
    starVisibility: 0.0,
    cityDome: { color: 0xff9e54, intensity: 0.08, elevation: 0.10 },
    riverMist: 0.22,
    moonGlow: 0.0,
  },
  {
    hour: 18.0,
    top: 0x2c4282,
    horizon: 0xf27652,
    bottom: 0x7b526a,
    halo: 0xff6238,
    sunsetBand: 0.96,
    cloudUnderTint: 0xff5738,
    starVisibility: 0.04,
    cityDome: { color: 0xff9c52, intensity: 0.16, elevation: 0.12 },
    riverMist: 0.26,
    moonGlow: 0.08,
  },
  {
    hour: 18.5,
    top: 0x1a306b,
    horizon: 0x8d638c,
    bottom: 0x4c4066,
    halo: 0xd87a70,
    sunsetBand: 0.54,
    cloudUnderTint: 0xa66384,
    starVisibility: 0.28,
    cityDome: { color: 0xffa458, intensity: 0.26, elevation: 0.13 },
    riverMist: 0.28,
    moonGlow: 0.36,
  },
  {
    hour: 19.25,
    top: 0x0f1d45,
    horizon: 0x3a4c78,
    bottom: 0x273558,
    halo: 0x8aa8e0,
    sunsetBand: 0.10,
    cloudUnderTint: 0x4b5c86,
    starVisibility: 0.72,
    cityDome: { color: 0xffa860, intensity: 0.33, elevation: 0.14 },
    riverMist: 0.24,
    moonGlow: 0.68,
  },
  {
    hour: 21.0,
    top: 0x091229,
    horizon: 0x25385c,
    bottom: 0x1a2744,
    halo: 0x84a8ea,
    sunsetBand: 0.0,
    cloudUnderTint: 0x31456b,
    starVisibility: 0.94,
    cityDome: { color: 0xffa860, intensity: 0.35, elevation: 0.14 },
    riverMist: 0.20,
    moonGlow: 0.85,
  },
]);

function sampleKeyframes(hour) {
  const n = GEN5_SKY_KEYFRAMES.length;
  let prev = GEN5_SKY_KEYFRAMES[n - 1];
  let next = GEN5_SKY_KEYFRAMES[0];
  let span = 24 - prev.hour + next.hour;
  let offset = hour >= prev.hour ? hour - prev.hour : 24 - prev.hour + hour;

  for (let i = 0; i < n - 1; i++) {
    const a = GEN5_SKY_KEYFRAMES[i];
    const b = GEN5_SKY_KEYFRAMES[i + 1];
    if (hour >= a.hour && hour < b.hour) {
      prev = a;
      next = b;
      span = b.hour - a.hour;
      offset = hour - a.hour;
      break;
    }
  }

  const t = smoothstep(0, 1, offset / Math.max(span, 1e-6));
  return {
    top: lerpHexColor(prev.top, next.top, t),
    horizon: lerpHexColor(prev.horizon, next.horizon, t),
    bottom: lerpHexColor(prev.bottom, next.bottom, t),
    halo: lerpHexColor(prev.halo, next.halo, t),
    sunsetBand: lerp(prev.sunsetBand, next.sunsetBand, t),
    cloudUnderTint: lerpHexColor(prev.cloudUnderTint, next.cloudUnderTint, t),
    starVisibility: lerp(prev.starVisibility, next.starVisibility, t),
    cityDome: {
      color: lerpHexColor(prev.cityDome.color, next.cityDome.color, t),
      intensity: lerp(prev.cityDome.intensity, next.cityDome.intensity, t),
      elevation: lerp(prev.cityDome.elevation, next.cityDome.elevation, t),
    },
    riverMist: lerp(prev.riverMist, next.riverMist, t),
    moonGlow: lerp(prev.moonGlow, next.moonGlow, t),
  };
}

function applyLegacyCompatiblePalette(hour, weather) {
  // Minimal fallback for non-gen5 callers; never alters legacy CITY_LIGHTING.
  const nightW = (hour >= 19 || hour < 5.25) ? 1 : (hour >= 17.5 ? smoothstep(17.5, 19, hour) : 0);
  const sunsetW = smoothstep(16.5, 17.5, hour) * (1 - smoothstep(17.5, 19.0, hour));
  const top = lerpHexColor(0x3999df, 0x0c142b, nightW);
  const horizon = lerpHexColor(lerpHexColor(0xa8dcf1, 0xf5bc85, sunsetW), 0x304266, nightW);
  const bottom = lerpHexColor(lerpHexColor(0x9cbfce, 0x9e959c, sunsetW), 0x293957, nightW);
  const halo = lerpHexColor(lerpHexColor(0xfff5df, 0xff9d4d, sunsetW), 0x8eb4ff, nightW);
  return {
    top,
    horizon,
    bottom,
    halo,
    sunsetBand: weather === 'rain' ? sunsetW * 0.12 : sunsetW * 0.56,
    cloudUnderTint: halo,
    starVisibility: weather === 'rain' ? 0 : weather === 'mist' ? nightW * 0.35 : nightW * 0.85,
    cityDome: { color: 0xffa860, intensity: 0, elevation: 0.12 },
  };
}

/**
 * Resolves the atmospheric sky palette for a given hour, weather, and art profile.
 * Full dusk/golden/blue-hour/fire-cloud/city-dome/river-mist richness activates
 * only when profileId === 'next-gen5-dusk-preview'.
 */
export function resolveSkyPalette(options = {}) {
  const { hour = 12, weather = 'clear', profileId = NEXT_GEN5_DUSK_PROFILE_ID } = options ?? {};
  const safeHour = normalizeHour(hour);
  const safeWeather = normalizeWeather(weather);

  if (profileId !== NEXT_GEN5_DUSK_PROFILE_ID) {
    return applyLegacyCompatiblePalette(safeHour, safeWeather);
  }

  const base = sampleKeyframes(safeHour);
  const morningMistBoost = smoothstep(5.25, 6.75, safeHour) * (1 - smoothstep(8.25, 10.25, safeHour));

  if (safeWeather === 'mist') {
    const mistHorizon = lerpHexColor(base.horizon, 0xd8eaf2, 0.28 + 0.18 * morningMistBoost);
    return {
      top: lerpHexColor(base.top, mistHorizon, 0.32),
      horizon: mistHorizon,
      bottom: lerpHexColor(base.bottom, mistHorizon, 0.26),
      halo: lerpHexColor(base.halo, mistHorizon, 0.22),
      sunsetBand: Number((base.sunsetBand * 0.72).toFixed(4)),
      cloudUnderTint: lerpHexColor(base.cloudUnderTint, mistHorizon, 0.25),
      starVisibility: Number((base.starVisibility * 0.35).toFixed(4)),
      cityDome: {
        color: lerpHexColor(base.cityDome.color, 0xffb87a, 0.2),
        intensity: Number(clamp01(base.cityDome.intensity * 1.15).toFixed(4)),
        elevation: Number((base.cityDome.elevation * 1.15).toFixed(4)),
      },
      riverMist: Number(clamp01(base.riverMist * 1.35 + 0.22 * morningMistBoost).toFixed(4)),
      moonGlow: Number((base.moonGlow * 0.45).toFixed(4)),
    };
  }

  if (safeWeather === 'rain') {
    const rainNightWeight = smoothstep(0.10, 0.65, base.starVisibility);
    const rainTint = lerpHexColor(0x5c7288, 0x152544, rainNightWeight);
    return {
      top: lerpHexColor(base.top, rainTint, 0.64),
      horizon: lerpHexColor(base.horizon, rainTint, 0.76),
      bottom: lerpHexColor(base.bottom, rainTint, 0.70),
      halo: lerpHexColor(base.halo, rainTint, 0.65),
      sunsetBand: Number((base.sunsetBand * 0.15).toFixed(4)),
      cloudUnderTint: lerpHexColor(base.cloudUnderTint, rainTint, 0.60),
      starVisibility: 0,
      cityDome: {
        color: lerpHexColor(rainTint, lerpHexColor(base.cityDome.color, 0xc874b8, 0.28), rainNightWeight),
        intensity: Number(clamp01(base.cityDome.intensity * lerp(0.3, 1.2, rainNightWeight)).toFixed(4)),
        elevation: Number((base.cityDome.elevation * 1.1).toFixed(4)),
      },
      riverMist: Number(clamp01(base.riverMist * 1.25).toFixed(4)),
      moonGlow: 0,
    };
  }

  // Clear weather: subtle morning Xiangjiang river mist warmth on horizon
  const horizon = morningMistBoost > 0.001
    ? lerpHexColor(base.horizon, 0xd4eaf2, 0.18 * morningMistBoost)
    : base.horizon;

  return {
    top: base.top,
    horizon,
    bottom: base.bottom,
    halo: base.halo,
    sunsetBand: Number(base.sunsetBand.toFixed(4)),
    cloudUnderTint: base.cloudUnderTint,
    starVisibility: Number(base.starVisibility.toFixed(4)),
    cityDome: {
      color: base.cityDome.color,
      intensity: Number(base.cityDome.intensity.toFixed(4)),
      elevation: Number(base.cityDome.elevation.toFixed(4)),
    },
    riverMist: Number(base.riverMist.toFixed(4)),
    moonGlow: Number(base.moonGlow.toFixed(4)),
  };
}
