const SKY_BLUE_HOUR_CLAMP = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

const skySmoothstep = (edge0, edge1, x) => {
  if (edge1 === edge0) return x >= edge1 ? 1 : 0;
  const t = SKY_BLUE_HOUR_CLAMP((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * Pure helper evaluating blue-hour sky accent weights for horizon warmth,
 * zenith indigo depth, and star twinkle visibility.
 * - 18.5h–19.5h blue hour: enhances zenith indigo & soft warm horizon transition
 * - 12.0h noon: returns exact 0s to keep crisp clear daylight sky
 * - Rain / fog / mist weather: automatically attenuates star twinkle gain
 */
export function evaluateBlueHourSkyAccent(hour, weather = 'clear') {
  if (!Number.isFinite(hour)) {
    return { horizonWarmth: 0, indigoDepth: 0, starTwinkleGain: 0 };
  }
  const h = ((hour % 24) + 24) % 24;
  const w = typeof weather === 'string' ? weather.trim().toLowerCase() : 'clear';
  const isRain = w === 'rain' || w === 'storm' || w === 'drizzle' || w === 'heavy_rain';
  const isFog = w === 'fog' || w === 'mist' || w === 'haze';

  const blueIn = skySmoothstep(17.8, 18.55, h);
  const blueOut = 1 - skySmoothstep(19.45, 20.3, h);
  const bluePeak = blueIn * blueOut;

  const horizonWeatherFactor = isRain ? 0.35 : isFog ? 0.65 : 1.0;
  const indigoWeatherFactor = isRain ? 0.72 : isFog ? 0.82 : 1.0;
  const starWeatherFactor = isRain ? 0.0 : isFog ? 0.22 : 1.0;

  const nightWindow = h >= 12
    ? skySmoothstep(18.1, 19.0, h)
    : 1 - skySmoothstep(4.8, 6.0, h);

  const horizonWarmth = SKY_BLUE_HOUR_CLAMP(bluePeak * horizonWeatherFactor, 0, 1);
  const indigoDepth = SKY_BLUE_HOUR_CLAMP(bluePeak * indigoWeatherFactor, 0, 1);
  const starTwinkleGain = SKY_BLUE_HOUR_CLAMP(nightWindow * starWeatherFactor, 0, 1);

  return {
    horizonWarmth,
    indigoDepth,
    starTwinkleGain,
  };
}

/**
 * Create sky-dome time and blue-hour accent uniforms with safe defaults
 * (`0.0` / `1.0`) so callers omitting new parameters keep working.
 */
export function createSkyDomeUniforms(overrides = {}) {
  const opts = overrides && typeof overrides === 'object' ? overrides : {};
  const hasHour = opts.hour !== undefined;
  const accent = hasHour
    ? evaluateBlueHourSkyAccent(opts.hour, opts.weather ?? 'clear')
    : { horizonWarmth: 0.0, indigoDepth: 0.0, starTwinkleGain: 1.0 };

  const rawTime = opts.uSkyTime ?? opts.time;
  const rawWarmth = opts.uBlueHourHorizonWarmth;
  const rawIndigo = opts.uBlueHourIndigoDepth;
  const rawTwinkle = opts.uBlueHourStarTwinkle;

  return {
    uSkyTime: { value: Number.isFinite(rawTime) ? rawTime : 0.0 },
    uBlueHourHorizonWarmth: {
      value: Number.isFinite(rawWarmth) ? SKY_BLUE_HOUR_CLAMP(rawWarmth, 0, 1) : accent.horizonWarmth,
    },
    uBlueHourIndigoDepth: {
      value: Number.isFinite(rawIndigo) ? SKY_BLUE_HOUR_CLAMP(rawIndigo, 0, 1) : accent.indigoDepth,
    },
    uBlueHourStarTwinkle: {
      value: Number.isFinite(rawTwinkle) ? SKY_BLUE_HOUR_CLAMP(rawTwinkle, 0, 1) : accent.starTwinkleGain,
    },
  };
}

/**
 * Update sky-dome time and blue-hour accent uniforms from `{ time, hour, weather }`.
 */
export function updateSkyDomeUniforms(uniforms, options = {}) {
  if (!uniforms || typeof uniforms !== 'object') return uniforms;
  const opts = options && typeof options === 'object' ? options : {};

  const setUniform = (name, val) => {
    if (!Number.isFinite(val)) return;
    if (uniforms[name] && typeof uniforms[name] === 'object' && 'value' in uniforms[name]) {
      uniforms[name].value = val;
    } else {
      uniforms[name] = { value: val };
    }
  };

  const timeVal = opts.time ?? opts.skyTime ?? opts.uSkyTime;
  if (Number.isFinite(timeVal)) {
    setUniform('uSkyTime', timeVal);
  }

  if (opts.hour !== undefined) {
    const accent = evaluateBlueHourSkyAccent(opts.hour, opts.weather ?? 'clear');
    setUniform('uBlueHourHorizonWarmth', accent.horizonWarmth);
    setUniform('uBlueHourIndigoDepth', accent.indigoDepth);
    setUniform('uBlueHourStarTwinkle', accent.starTwinkleGain);
  }

  return uniforms;
}

// Shared linear-space sky scattering function used by visible sky dome, PMREM sky, and water reflections.
export const sampleCitySkyGLSL = /* glsl */`
#ifndef CITY_SKY_SAMPLER
#define CITY_SKY_SAMPLER
vec3 sampleCitySky(
  vec3 dir,
  vec3 sunDir,
  vec3 skyTop,
  vec3 horizon,
  vec3 skyBottom,
  vec3 haloColor,
  float haloStrength,
  float sunsetBand,
  float rainNight
) {
  vec3 d = normalize(dir);
  float h = d.y;
  vec3 c = h >= 0.0
    ? mix(horizon, skyTop, pow(h, 0.39))
    : mix(horizon, skyBottom, min(1.0, -h * 2.0));
  float horizonBlend = 1.0 - smoothstep(0.0, 0.025, abs(h));
  c = mix(c, horizon, horizonBlend);

  float mu = dot(d, sunDir);
  const float g = 0.80;
  const float g2 = g * g;
  const float oneMinusG = 1.0 - g;
  float mieDenom = max(1.0 + g2 - 2.0 * g * mu, 1e-4);
  float M = pow((oneMinusG * oneMinusG) / mieDenom, 1.5);
  float band = exp(-abs(h - 0.08) / 0.09) * pow(max(mu, 0.0), 4.0) * sunsetBand;
  float aboveHorizon = smoothstep(0.0, 0.035, h);
  c += haloColor * (M * haloStrength + band) * aboveHorizon;
  if (rainNight <= 0.0) return c;
  // Low cloud catches the city glow below the darker overcast ceiling.
  float ceiling = smoothstep(0.04, 0.42, h);
  float glowHeight = (h - 0.055) / 0.13;
  float glow = exp(-glowHeight * glowHeight);
  vec3 overcast = mix(c, vec3(0.008, 0.007, 0.013), ceiling * 0.72);
  overcast += vec3(0.036, 0.025, 0.052) * glow;
  float azimuth = atan(d.z, d.x);
  float ceilingY = 0.19 + 0.031 * sin(azimuth * 6.0) + 0.011 * cos(azimuth * 17.0);
  overcast *= 1.0 - 0.19 * smoothstep(ceilingY - 0.05, ceilingY + 0.07, h)
    * (1.0 - smoothstep(0.34, 0.62, h));
  return mix(c, overcast, rainNight);
}
vec3 sampleCitySky(vec3 dir, vec3 sunDir, vec3 skyTop, vec3 horizon, vec3 skyBottom,
  vec3 haloColor, float haloStrength, float sunsetBand) {
  return sampleCitySky(dir, sunDir, skyTop, horizon, skyBottom, haloColor, haloStrength, sunsetBand, 0.0);
}
#endif
`;

export const SKY_VERTEX_SHADER = /* glsl */`
varying vec3 vSkyDirection;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vSkyDirection = world.xyz - cameraPosition;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

export const VISIBLE_SKY_VERTEX_SHADER = SKY_VERTEX_SHADER.replace(
  'gl_Position = projectionMatrix * viewMatrix * world;',
  'gl_Position = projectionMatrix * viewMatrix * world; gl_Position.z = gl_Position.w * 0.99999;'
);

export const ENV_SKY_FRAGMENT_SHADER = /* glsl */`
varying vec3 vSkyDirection;
uniform vec3 top;
uniform vec3 horizon;
uniform vec3 bottom;
uniform vec3 uSunDir;
uniform vec3 uHaloColor;
uniform float uHaloStrength;
uniform float uSunsetBand;
${sampleCitySkyGLSL}
void main() {
  vec3 c = sampleCitySky(vSkyDirection, uSunDir, top, horizon, bottom, uHaloColor, uHaloStrength, uSunsetBand, 0.0);
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
// Skyline stations selected by apparent elevation in westward bearing bins
// from the Du Fu observation point. Heights are existing 16 m chunk DEM
// samples (-8..-6, -1..3), not a second terrain surface or surveyed ridge.
export const YUELU_SKYLINE = [
  [-5824,159.79,-64],[-5872,159.2,-16],[-5952,170.18,160],[-6016,187.43,240],
  [-6096,203.4,336],[-6144,215.36,384],[-6144,214.22,448],[-6384,230.07,624],
  [-6496,244.52,752],[-6592,264.69,880],[-6656,285.58,960],[-6656,284.07,1024],
  [-7040,295.71,1280],[-7088,295.86,1328],[-7168,285.01,1520],[-7296,274.41,1696],
  [-7296,260.24,1888],[-7040,242.01,2112],[-7024,232.47,2176],[-6912,205.57,2384],
  [-6784,202.53,2560],[-6592,199.63,2656],[-6592,199.89,2688],[-6640,172.23,2832],
  [-5504,107.44,2368],[-5536,104.42,2464],[-5568,94.74,2592],[-5568,97.12,2768],
  [-5568,105.34,2816],[-5568,92.53,2880],[-5392,67.4,2816],[-6528,46.59,4064],[-6528,50.26,4096],
].map(point=>Object.freeze(point));

export const VISIBLE_SKY_FRAGMENT_SHADER = /* glsl */`
varying vec3 vSkyDirection;
uniform vec3 top;
uniform vec3 horizon;
uniform vec3 bottom;
uniform vec3 uSunDir;
uniform vec3 uKeyColor;
uniform vec3 uHaloColor;
uniform float uHaloStrength;
uniform float uSunsetBand;
uniform float uDiscCosInner;
uniform float uDiscCosOuter;
uniform float uNight;
uniform float uSkyRain;
uniform float uCityRainNight;
uniform vec3 uRidgeCamera;
uniform float uRidgeStrength;
uniform float uRidgeFar;
uniform vec3 uRidgePoints[${YUELU_SKYLINE.length}];
uniform float uGen5Enabled;
uniform vec3 uCloudUnderTint;
uniform float uStarVisibility;
uniform vec3 uCityDomeColor;
uniform float uCityDomeIntensity;
uniform float uCityDomeElevation;
uniform vec3 uMoonDir;
uniform float uMoonGlow;
uniform float uSkyTime;
uniform float uBlueHourHorizonWarmth;
uniform float uBlueHourIndigoDepth;
uniform float uBlueHourStarTwinkle;
${sampleCitySkyGLSL}
vec2 yueluRidge(vec3 d, float aa) {
  if (uRidgeStrength <= 0.0 || d.x >= -0.58 || d.y < 0.0 || d.y > 0.22) return vec2(0.0);
  float az = atan(d.z, d.x);
  float crestDetail = 0.0020 * sin(az * 64.0 + 0.7) + 0.0010 * sin(az * 138.0 - 1.2);
  float coverage = 0.0;
  float ridgeRatio = 0.0;
  for (int i = 1; i < ${YUELU_SKYLINE.length}; i++) {
    vec3 a = uRidgePoints[i-1] - uRidgeCamera;
    vec3 b = uRidgePoints[i] - uRidgeCamera;
    vec3 edge = b - a;
    float det = edge.x * d.z - edge.z * d.x;
    if (abs(det) < 0.001) continue;
    float t = (a.z * d.x - a.x * d.z) / det;
    if (t < 0.0 || t > 1.0) continue;
    vec3 hit = mix(a, b, t);
    float range = length(hit.xz);
    float slope = d.y / max(length(d.xz), 1e-4);
    float ends = smoothstep(0.0, 2.0, float(i-1) + t) *
      (1.0 - smoothstep(${YUELU_SKYLINE.length-4}.0, ${YUELU_SKYLINE.length-1}.0, float(i-1) + t));
    float ridgeSlope = max(0.002, hit.y / range + crestDetail * ends);
    float cap = 1.0 - smoothstep(ridgeSlope - aa, ridgeSlope + aa, slope);
    float layer = cap * ends * (1.0 - smoothstep(uRidgeFar * 0.8, uRidgeFar, range));
    if (layer > coverage) {
      coverage = layer;
      ridgeRatio = clamp(slope / ridgeSlope, 0.0, 1.0);
    }
  }
  return vec2(coverage * uRidgeStrength, ridgeRatio);
}
float cityStarHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float citySkyDither(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}
void main() {
  float dirLen = length(vSkyDirection);
  vec3 d = dirLen > 1e-5 ? vSkyDirection / dirLen : vec3(0.0, 1.0, 0.0);
  vec3 dFw = fwidth(d);
  float starGridFw = 72.0 * max(length(dFw.xz), dFw.y) / max(length(d.xz), 1e-4);
  vec3 c = sampleCitySky(d, uSunDir, top, horizon, bottom, uHaloColor, uHaloStrength, uSunsetBand, uCityRainNight);
  vec2 ridge = yueluRidge(d, max(dFw.y, 0.0006));
  if (ridge.x > 0.001) {
    vec3 ridgeBase = mix(horizon * vec3(0.66, 0.70, 0.80), top * vec3(0.42, 0.50, 0.68), 0.35);
    vec3 ridgeCrest = mix(top * vec3(0.28, 0.34, 0.50), horizon * vec3(0.36, 0.40, 0.54), 0.45);
    float sunRim = smoothstep(0.76, 1.0, ridge.y) * pow(max(dot(d, uSunDir), 0.0), 3.0) * uSunsetBand;
    vec3 ridgeColor = mix(ridgeBase, ridgeCrest, smoothstep(0.08, 0.92, ridge.y)) + uHaloColor * (0.14 * sunRim);
    c = mix(c, ridgeColor, ridge.x);
  }
  float aboveHorizon = smoothstep(0.0, 0.035, d.y);
  float mu = dot(d, uSunDir);
  if (uGen5Enabled > 0.5) {
    // Fire-cloud underside glow in the sunset/dawn band.
    if (uSunsetBand > 0.01 && d.y > 0.01 && d.y < 0.48) {
      float az = atan(d.z, d.x);
      float cloudWave = 0.5 + 0.3 * sin(az * 7.0 + d.y * 18.0) + 0.2 * cos(az * 15.0 - d.y * 27.0);
      float cloudBand = smoothstep(0.02, 0.11, d.y) * (1.0 - smoothstep(0.18, 0.45, d.y));
      float sunFocus = pow(max(mu, 0.0), 2.2) * 0.65 + 0.35;
      c += uCloudUnderTint * (cloudWave * cloudBand * sunFocus * uSunsetBand * 0.42) * (1.0 - uSkyRain * 0.8);
    }
    // Warm urban horizon light dome during blue hour and night.
    if (uCityDomeIntensity > 0.001) {
      float domeSpan = max(uCityDomeElevation, 0.03);
      float domeFalloff = exp(-max(d.y, 0.0) / domeSpan) * smoothstep(-0.04, 0.02, d.y);
      c += uCityDomeColor * (domeFalloff * uCityDomeIntensity);
    }
    // Blue-hour zenith indigo richness and soft horizon transition.
    float blueHourFactor = clamp(uSunsetBand * smoothstep(0.02, 0.45, uNight) * 2.2, 0.0, 1.0);
    float indigoWeight = max(blueHourFactor, clamp(uBlueHourIndigoDepth, 0.0, 1.0));
    float horizonWeight = max(blueHourFactor, clamp(uBlueHourHorizonWarmth, 0.0, 1.0));
    if (indigoWeight > 0.001) {
      float zenithIndigo = smoothstep(0.15, 0.85, max(d.y, 0.0));
      c = mix(c, c * vec3(0.86, 0.92, 1.12) + vec3(0.004, 0.008, 0.024), zenithIndigo * indigoWeight * 0.35 * (1.0 - uSkyRain * 0.5));
    }
    if (horizonWeight > 0.001) {
      float softHorizon = exp(-max(d.y, 0.0) / 0.11) * smoothstep(-0.02, 0.025, d.y);
      c += vec3(0.038, 0.022, 0.016) * (softHorizon * horizonWeight * 0.32 * (1.0 - uSkyRain * 0.65));
    }
  }
  float disc = smoothstep(uDiscCosOuter, uDiscCosInner, mu) * aboveHorizon;
  c += uKeyColor * disc * mix(2.2, 1.1, uNight);

  if (uGen5Enabled > 0.5) {
    if (uMoonGlow > 0.001 && uSkyRain == 0.0 && d.y > 0.02) {
      float moonMu = dot(d, normalize(uMoonDir));
      float moonDisc = smoothstep(0.99945, 0.99972, moonMu) * aboveHorizon;
      float moonHalo = pow(max(moonMu, 0.0), 48.0) * 0.22 * aboveHorizon;
      c += vec3(0.88, 0.93, 1.0) * (moonDisc * 1.45 + moonHalo) * uMoonGlow;
    }
    if (uStarVisibility > 0.001 && uSkyRain == 0.0 && d.y > 0.12) {
      float az = atan(d.z, d.x);
      float el = asin(clamp(d.y, -1.0, 1.0));
      vec2 grid = vec2(az * 72.0, el * 72.0);
      vec2 cell = floor(grid);
      vec2 local = fract(grid) - 0.5;
      float rnd = cityStarHash(cell);
      if (rnd > 0.980) {
        float starCore = 1.0 - smoothstep(0.05, 0.23, length(local));
        float elevFade = smoothstep(0.12, 0.28, d.y) * (1.0 - smoothstep(0.90, 0.985, abs(d.y)));
        float aa = 1.0 - smoothstep(0.35, 0.95, starGridFw);
        float bright = 0.45 + 0.55 * fract(rnd * 97.31);
        float twinkle = 0.82 + 0.18 * uBlueHourStarTwinkle * sin(uSkyTime * 1.8 + rnd * 191.7 + d.x * 11.0 + d.z * 13.0);
        vec3 starTint = mix(vec3(0.78, 0.87, 1.0), vec3(1.0, 0.92, 0.80), fract(rnd * 53.7));
        c += starTint * (starCore * elevFade * aa * bright * twinkle * 1.05 * uStarVisibility);
      }
    }
  } else if (uNight > 0.001 && d.y > 0.18) {
    if (uSkyRain == 0.0) {
      float az = atan(d.z, d.x);
      float el = asin(clamp(d.y, -1.0, 1.0));
      vec2 grid = vec2(az * 72.0, el * 72.0);
      vec2 cell = floor(grid);
      vec2 local = fract(grid) - 0.5;
      float rnd = cityStarHash(cell);
      if (rnd > 0.985) {
        float starCore = 1.0 - smoothstep(0.06, 0.24, length(local));
        float elevFade = smoothstep(0.18, 0.32, d.y) * (1.0 - smoothstep(0.90, 0.985, abs(d.y)));
        float aa = 1.0 - smoothstep(0.35, 0.95, starGridFw);
        float bright = 0.55 + 0.45 * fract(rnd * 97.31);
        c += vec3(0.82, 0.90, 1.0) * (starCore * elevFade * aa * bright * 0.95 * uNight * smoothstep(0.001, 0.01, uNight));
      }
    }
  }

  // Lightweight triangular dither (+-0.5/255) to prevent 8-bit sky gradient banding + finite-value clamp.
  float ditherA = citySkyDither(gl_FragCoord.xy);
  float ditherB = citySkyDither(gl_FragCoord.xy + vec2(0.37, 0.71));
  float triDither = (ditherA - ditherB) * (0.5 / 255.0);
  c = clamp(c + vec3(triDither), vec3(0.0), vec3(64.0));

  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
