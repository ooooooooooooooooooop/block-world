import * as THREE from 'three';

export const LUT_SIZE = 32;
export const TONE_MAPPINGS = Object.freeze({
  agx: THREE.AgXToneMapping, aces: THREE.ACESFilmicToneMapping, neutral: THREE.NeutralToneMapping,
});

// The cube maps display-linear sRGB to display-linear sRGB. The GPU's
// output transform applies the sRGB transfer function after grading.
const presets = {
  morning: {lift:[0,.002,.004], gamma:1.025, gain:[1.025,1,.974], saturation:1.12, hue:-2, cool:.013, warm:.022},
  day: {lift:[0,0,0], gamma:1, gain:[1,1,.994], saturation:1.025, hue:0, cool:.004, warm:.007},
  sunset: {lift:[.002,0,.003], gamma:1.025, gain:[1.038,.996,.953], saturation:1.09, hue:2, cool:.012, warm:.031},
  night: {lift:[0,0,.001], gamma:.986, gain:[.975,1,1.035], saturation:1.09, hue:-2, cool:.022, warm:.010},
  'rain-night': {lift:[0,0,.002], gamma:.975, gain:[1.016,.983,1.048], saturation:1.15, hue:-3, cool:.030, warm:.006},
};
const {clamp, smoothstep, lerp} = THREE.MathUtils;
const luma = [.2126,.7152,.0722];

const GEN5_CINEMATIC_KEYFRAMES = Object.freeze([
  // 00:00 Deep Night: cool shadow indigo, warm streetlight highlight
  { hour: 0.0,  lift: [0.004, 0.007, 0.014], gamma: 1.015, gain: [0.985, 0.996, 1.032], saturation: 0.98, hue: -2, cool: 0.028, warm: 0.016, shoulderStart: 0.72, shoulderStrength: 0.36 },
  // 05:25 Dawn: cool slate shadows, rose-amber horizon highlights
  { hour: 5.25, lift: [0.006, 0.008, 0.014], gamma: 1.022, gain: [1.018, 0.998, 1.006], saturation: 0.96, hue: -1, cool: 0.024, warm: 0.024, shoulderStart: 0.72, shoulderStrength: 0.34 },
  // 06:50 Morning Xiangjiang Mist: soft cyan shadows, warm morning sun
  { hour: 6.5,  lift: [0.004, 0.006, 0.009], gamma: 1.018, gain: [1.022, 1.004, 0.984], saturation: 0.92, hue: -1, cool: 0.015, warm: 0.022, shoulderStart: 0.74, shoulderStrength: 0.30 },
  // 08:30 Clear Morning
  { hour: 8.5,  lift: [0.002, 0.004, 0.006], gamma: 1.012, gain: [1.012, 1.002, 0.988], saturation: 0.90, hue: -1, cool: 0.012, warm: 0.018, shoulderStart: 0.75, shoulderStrength: 0.28 },
  // 12:00 Midday Daylight: clean neutral-cool shadow, gentle warm highlight
  { hour: 12.0, lift: [0.000, 0.001, 0.002], gamma: 1.000, gain: [1.000, 1.000, 0.995], saturation: 0.88, hue: 0,  cool: 0.010, warm: 0.014, shoulderStart: 0.76, shoulderStrength: 0.26 },
  // 17:00 Golden Hour: cool shadow separation, rich golden highlights
  { hour: 17.0, lift: [0.003, 0.004, 0.008], gamma: 1.020, gain: [1.036, 1.002, 0.958], saturation: 0.95, hue: 1,  cool: 0.016, warm: 0.032, shoulderStart: 0.70, shoulderStrength: 0.38 },
  // 17:75 Fire-Cloud Sunset Peak: deep cobalt shadows, fiery amber-coral highlights
  { hour: 17.75,lift: [0.005, 0.005, 0.012], gamma: 1.028, gain: [1.048, 0.994, 0.936], saturation: 0.99, hue: 2,  cool: 0.022, warm: 0.040, shoulderStart: 0.68, shoulderStrength: 0.42 },
  // 18:50 Blue Hour: velvety cobalt shadows, warm tungsten/amber city highlights
  { hour: 18.5, lift: [0.006, 0.008, 0.016], gamma: 1.024, gain: [1.008, 0.992, 1.024], saturation: 0.97, hue: -2, cool: 0.030, warm: 0.028, shoulderStart: 0.70, shoulderStrength: 0.38 },
  // 19:25 Early Night
  { hour: 19.25,lift: [0.005, 0.008, 0.015], gamma: 1.018, gain: [1.008, 0.996, 1.004], saturation: 0.98, hue: -2, cool: 0.029, warm: 0.024, shoulderStart: 0.72, shoulderStrength: 0.36 },
  // 21:00 Night
  { hour: 21.0, lift: [0.004, 0.007, 0.014], gamma: 1.015, gain: [0.985, 0.996, 1.032], saturation: 0.98, hue: -2, cool: 0.028, warm: 0.016, shoulderStart: 0.72, shoulderStrength: 0.36 },
]);

export const GEN4_DAY_GRADE_KEYFRAMES = Object.freeze([
  // 05:30 Early Dawn Daylight: cool misty shadows, soft warm horizon highlights
  Object.freeze({ hour: 5.5,  lift: Object.freeze([0, 0, 0]), gamma: 1.008, gain: Object.freeze([1.014, 1.000, 0.984]), saturation: 0.88, hue: -1.0, cool: 0.016, warm: 0.019, shoulderStart: 0.74, shoulderStrength: 0.28 }),
  // 08:30 Clear Morning: crisp cool shadows, clear warm morning sunlight
  Object.freeze({ hour: 8.5,  lift: Object.freeze([0, 0, 0]), gamma: 1.006, gain: Object.freeze([1.022, 1.002, 0.972]), saturation: 0.90, hue: -0.5, cool: 0.013, warm: 0.025, shoulderStart: 0.75, shoulderStrength: 0.26 }),
  // 12:00 Midday Daylight: clean neutral-cool shadows, gentle warm highlights (aligned with Gen5)
  Object.freeze({ hour: 12.0, lift: Object.freeze([0, 0, 0]), gamma: 1.000, gain: Object.freeze([1.000, 1.000, 0.998]), saturation: 0.88, hue: 0.0,  cool: 0.010, warm: 0.014, shoulderStart: 0.77, shoulderStrength: 0.22 }),
  // 14:00 Early Afternoon Daylight: crisp natural saturation and balanced cool/warm separation
  Object.freeze({ hour: 14.0, lift: Object.freeze([0, 0, 0]), gamma: 1.000, gain: Object.freeze([1.001, 1.000, 0.997]), saturation: 0.89, hue: 0.0,  cool: 0.010, warm: 0.014, shoulderStart: 0.77, shoulderStrength: 0.22 }),
  // 17:00 Golden Hour: cool shadow separation, rich warm sunlight highlights with soft shoulder
  Object.freeze({ hour: 17.0, lift: Object.freeze([0, 0, 0]), gamma: 1.012, gain: Object.freeze([1.032, 1.001, 0.960]), saturation: 0.94, hue: 1.0,  cool: 0.018, warm: 0.032, shoulderStart: 0.72, shoulderStrength: 0.34 }),
  // 18:30 Late Dusk / Blue Hour Edge: deeper cobalt shadows, warm amber highlights with soft shoulder
  Object.freeze({ hour: 18.5, lift: Object.freeze([0, 0, 0]), gamma: 1.014, gain: Object.freeze([1.016, 0.997, 0.978]), saturation: 0.92, hue: -1.0, cool: 0.024, warm: 0.026, shoulderStart: 0.72, shoulderStrength: 0.32 }),
]);

function normalizeGradeHour(hour) {
  if (typeof hour !== 'number' || !Number.isFinite(hour)) return 12;
  return ((hour % 24) + 24) % 24;
}

export function resolveCinematicGradeRecipe(hour = 12, weather = 'clear') {
  const h = normalizeGradeHour(hour);
  const n = GEN5_CINEMATIC_KEYFRAMES.length;
  let prev = GEN5_CINEMATIC_KEYFRAMES[n - 1];
  let next = GEN5_CINEMATIC_KEYFRAMES[0];
  let span = 24 - prev.hour + next.hour;
  let offset = h >= prev.hour ? h - prev.hour : 24 - prev.hour + h;
  for (let i = 0; i < n - 1; i++) {
    const a = GEN5_CINEMATIC_KEYFRAMES[i];
    const b = GEN5_CINEMATIC_KEYFRAMES[i + 1];
    if (h >= a.hour && h < b.hour) {
      prev = a;
      next = b;
      span = b.hour - a.hour;
      offset = h - a.hour;
      break;
    }
  }
  const t = smoothstep(offset / Math.max(span, 1e-6), 0, 1);
  const lift = [0, 1, 2].map(i => lerp(prev.lift[i], next.lift[i], t));
  const gain = [0, 1, 2].map(i => lerp(prev.gain[i], next.gain[i], t));
  let saturation = lerp(prev.saturation, next.saturation, t);
  let cool = lerp(prev.cool, next.cool, t);
  let warm = lerp(prev.warm, next.warm, t);
  const gamma = lerp(prev.gamma, next.gamma, t);
  const hue = lerp(prev.hue, next.hue, t);
  const shoulderStart = lerp(prev.shoulderStart, next.shoulderStart, t);
  const shoulderStrength = lerp(prev.shoulderStrength, next.shoulderStrength, t);

  if (weather === 'mist') {
    saturation *= 0.90;
    cool += 0.004;
  } else if (weather === 'rain') {
    saturation *= 0.94;
    cool += 0.008;
    warm *= 0.72;
  }
  return { lift, gamma, gain, saturation, hue, cool, warm, shoulderStart, shoulderStrength };
}

function applyShoulderCompression(value, start, strength) {
  if (value <= start || strength <= 0) return value;
  const span = 1 - start;
  if (span <= 1e-6) return value;
  const u = (value - start) / span;
  const compressed = (u * (1 + strength)) / (1 + strength * u);
  return start + span * compressed;
}

export function buildCinematicGradeLutData(options = {}) {
  const { hour = 12, weather = 'clear' } = options ?? {};
  const recipe = resolveCinematicGradeRecipe(hour, weather);
  const data = new Uint16Array(LUT_SIZE ** 3 * 4);
  const angle = THREE.MathUtils.degToRad(recipe.hue);
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const input = [0, 0, 0], color = [0, 0, 0];
  for (let b = 0, offset = 0; b < LUT_SIZE; b++) {
    for (let g = 0; g < LUT_SIZE; g++) {
      for (let r = 0; r < LUT_SIZE; r++) {
        input[0] = r / (LUT_SIZE - 1);
        input[1] = g / (LUT_SIZE - 1);
        input[2] = b / (LUT_SIZE - 1);
        for (let c = 0; c < 3; c++) {
          const base = clamp((input[c] + recipe.lift[c] * (1 - input[c])) ** (1 / recipe.gamma) * recipe.gain[c], 0, 1);
          color[c] = applyShoulderCompression(base, recipe.shoulderStart, recipe.shoulderStrength);
        }
        const y = color[0] * luma[0] + color[1] * luma[1] + color[2] * luma[2];
        const u = color[2] - y, v = color[0] - y;
        const blue = (cos * u - sin * v) * recipe.saturation;
        const red = (sin * u + cos * v) * recipe.saturation;
        const shadow = recipe.cool * smoothstep(y, 0, 0.08) * (1 - smoothstep(y, 0.07, 0.52));
        const highlight = recipe.warm * smoothstep(y, 0.4, 1);
        color[0] = y + red - shadow * 0.46 + highlight;
        color[1] = y - (red * luma[0] + blue * luma[2]) / luma[1] + shadow * 0.08 + highlight * 0.38;
        color[2] = y + blue + shadow - highlight * 0.48;
        for (const value of color) data[offset++] = THREE.DataUtils.toHalfFloat(clamp(value, 0, 1));
        data[offset++] = 0x3c00;
      }
    }
  }
  return data;
}

export function makeCinematicColorLut(hour = 12, weather = 'clear') {
  const safeWeather = weather === 'mist' || weather === 'rain' ? weather : 'clear';
  const data = buildCinematicGradeLutData({ hour, weather: safeWeather });
  const texture = new THREE.Data3DTexture(data, LUT_SIZE, LUT_SIZE, LUT_SIZE);
  texture.name = `city-lut-gen5-${normalizeGradeHour(hour).toFixed(2)}-${safeWeather}`;
  texture.format = THREE.RGBAFormat;
  texture.type = THREE.HalfFloatType;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function linearToSrgbChannel(c) {
  const x = clamp(c, 0, 1);
  return x <= 0.0031308 ? 12.92 * x : 1.055 * (x ** (1 / 2.4)) - 0.055;
}

function hsvSaturation(r, g, b) {
  const max = Math.max(r, g, b);
  if (max <= 1e-7) return 0;
  const min = Math.min(r, g, b);
  return (max - min) / max;
}

function isOversaturatedGreenUnit(r, g, b, margin = 0) {
  const sat = hsvSaturation(r, g, b);
  return g >= (166 - margin) / 255 && (g - Math.max(r, b)) >= (51 - margin) / 255 && sat >= 0.75 - margin * 0.005;
}

export function resolveGen4DayGrade(hour = 12, weather = 'clear') {
  const first = GEN4_DAY_GRADE_KEYFRAMES[0];
  const last = GEN4_DAY_GRADE_KEYFRAMES[GEN4_DAY_GRADE_KEYFRAMES.length - 1];
  const h = clamp(normalizeGradeHour(hour), first.hour, last.hour);
  let prev = last;
  let next = last;
  let span = 1;
  let offset = 0;
  for (let i = 0; i < GEN4_DAY_GRADE_KEYFRAMES.length - 1; i++) {
    const a = GEN4_DAY_GRADE_KEYFRAMES[i];
    const b = GEN4_DAY_GRADE_KEYFRAMES[i + 1];
    if (h >= a.hour && h < b.hour) {
      prev = a;
      next = b;
      span = b.hour - a.hour;
      offset = h - a.hour;
      break;
    }
  }
  const t = smoothstep(offset / Math.max(span, 1e-6), 0, 1);
  const lift = [0, 1, 2].map(i => lerp(prev.lift[i], next.lift[i], t));
  const gain = [0, 1, 2].map(i => lerp(prev.gain[i], next.gain[i], t));
  let saturation = lerp(prev.saturation, next.saturation, t);
  let cool = lerp(prev.cool, next.cool, t);
  let warm = lerp(prev.warm, next.warm, t);
  const gamma = lerp(prev.gamma, next.gamma, t);
  const hue = lerp(prev.hue, next.hue, t);
  const shoulderStart = lerp(prev.shoulderStart, next.shoulderStart, t);
  const shoulderStrength = lerp(prev.shoulderStrength, next.shoulderStrength, t);

  if (weather === 'mist') {
    saturation *= 0.92;
    cool += 0.003;
  } else if (weather === 'rain') {
    saturation *= 0.94;
    cool += 0.005;
    warm *= 0.72;
  }
  return { lift, gamma, gain, saturation, hue, cool, warm, shoulderStart, shoulderStrength };
}

function protectGen4DayVoxel(input, color) {
  const r0 = clamp(color[0], 0, 1);
  const g0 = clamp(color[1], 0, 1);
  const b0 = clamp(color[2], 0, 1);

  const inSatLin = hsvSaturation(input[0], input[1], input[2]);
  const inSatLin8 = hsvSaturation(
    Math.round(input[0] * 255),
    Math.round(input[1] * 255),
    Math.round(input[2] * 255),
  );
  const inSrgbR = linearToSrgbChannel(input[0]);
  const inSrgbG = linearToSrgbChannel(input[1]);
  const inSrgbB = linearToSrgbChannel(input[2]);
  const inSatSrgb = hsvSaturation(inSrgbR, inSrgbG, inSrgbB);
  const inGreenLin = isOversaturatedGreenUnit(input[0], input[1], input[2], 0);
  const inGreenSrgb = isOversaturatedGreenUnit(inSrgbR, inSrgbG, inSrgbB, 0);

  const maxSatLin = Math.min(1, inSatLin + 0.074);
  const maxSatLin8 = Math.min(1, inSatLin8 + 0.078);
  const maxSatSrgb = Math.min(1, inSatSrgb + 0.074);

  const q8 = (v) => Math.round(THREE.DataUtils.fromHalfFloat(THREE.DataUtils.toHalfFloat(v)) * 255);

  const isValid = (r, g, b) => {
    if (hsvSaturation(r, g, b) > maxSatLin) return false;
    if (hsvSaturation(q8(r), q8(g), q8(b)) > maxSatLin8) return false;
    if (!inGreenLin && isOversaturatedGreenUnit(r, g, b, 2)) return false;
    const sr = linearToSrgbChannel(r);
    const sg = linearToSrgbChannel(g);
    const sb = linearToSrgbChannel(b);
    if (hsvSaturation(sr, sg, sb) > maxSatSrgb) return false;
    if (!inGreenSrgb && isOversaturatedGreenUnit(sr, sg, sb, 2)) return false;
    return true;
  };

  if (isValid(r0, g0, b0)) {
    color[0] = r0;
    color[1] = g0;
    color[2] = b0;
    return;
  }

  const yOut = clamp(r0 * luma[0] + g0 * luma[1] + b0 * luma[2], 0, 1);
  let lo = 0;
  let hi = 1;
  for (let iter = 0; iter < 10; iter++) {
    const mid = (lo + hi) * 0.5;
    const cr = clamp(yOut + (r0 - yOut) * mid, 0, 1);
    const cg = clamp(yOut + (g0 - yOut) * mid, 0, 1);
    const cb = clamp(yOut + (b0 - yOut) * mid, 0, 1);
    if (isValid(cr, cg, cb)) lo = mid;
    else hi = mid;
  }
  color[0] = clamp(yOut + (r0 - yOut) * lo, 0, 1);
  color[1] = clamp(yOut + (g0 - yOut) * lo, 0, 1);
  color[2] = clamp(yOut + (b0 - yOut) * lo, 0, 1);
}

export function buildGen4DayGradeLutData(options = {}) {
  const { hour = 12, weather = 'clear' } = options ?? {};
  const recipe = resolveGen4DayGrade(hour, weather);
  const data = new Uint16Array(LUT_SIZE ** 3 * 4);
  const angle = THREE.MathUtils.degToRad(recipe.hue);
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const input = [0, 0, 0], color = [0, 0, 0];
  for (let b = 0, offset = 0; b < LUT_SIZE; b++) {
    for (let g = 0; g < LUT_SIZE; g++) {
      for (let r = 0; r < LUT_SIZE; r++) {
        input[0] = r / (LUT_SIZE - 1);
        input[1] = g / (LUT_SIZE - 1);
        input[2] = b / (LUT_SIZE - 1);
        for (let c = 0; c < 3; c++) {
          const base = clamp((input[c] + recipe.lift[c] * (1 - input[c])) ** (1 / recipe.gamma) * recipe.gain[c], 0, 1);
          color[c] = applyShoulderCompression(base, recipe.shoulderStart, recipe.shoulderStrength);
        }
        const y = color[0] * luma[0] + color[1] * luma[1] + color[2] * luma[2];
        const u = color[2] - y, v = color[0] - y;
        const blue = (cos * u - sin * v) * recipe.saturation;
        const red = (sin * u + cos * v) * recipe.saturation;
        const shadow = recipe.cool * smoothstep(y, 0.05, 0.16) * (1 - smoothstep(y, 0.14, 0.50));
        const highlight = recipe.warm * smoothstep(y, 0.42, 1);
        color[0] = y + red - shadow * 0.46 + highlight;
        color[1] = y - (red * luma[0] + blue * luma[2]) / luma[1] + shadow * 0.08 + highlight * 0.38;
        color[2] = y + blue + shadow - highlight * 0.48;
        protectGen4DayVoxel(input, color);
        for (const value of color) data[offset++] = THREE.DataUtils.toHalfFloat(clamp(value, 0, 1));
        data[offset++] = 0x3c00;
      }
    }
  }
  return data;
}

export function makeGen4DayGradeLut(hour = 12, weather = 'clear') {
  const safeWeather = weather === 'mist' || weather === 'rain' ? weather : 'clear';
  const clampedHour = clamp(normalizeGradeHour(hour), GEN4_DAY_GRADE_KEYFRAMES[0].hour, GEN4_DAY_GRADE_KEYFRAMES[GEN4_DAY_GRADE_KEYFRAMES.length - 1].hour);
  const data = buildGen4DayGradeLutData({ hour: clampedHour, weather: safeWeather });
  const texture = new THREE.Data3DTexture(data, LUT_SIZE, LUT_SIZE, LUT_SIZE);
  texture.name = `city-lut-gen4-day-${clampedHour.toFixed(2)}-${safeWeather}`;
  texture.format = THREE.RGBAFormat;
  texture.type = THREE.HalfFloatType;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function makeColorLut(name, overrideRecipe = null) {
  const recipe = overrideRecipe ?? (Object.hasOwn(presets,name) && presets[name]);
  if (!recipe) throw new RangeError(`Unknown colour grade: ${name}`);
  const data = new Uint16Array(LUT_SIZE ** 3 * 4);
  const angle = THREE.MathUtils.degToRad(recipe.hue);
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const input = [0,0,0], color = [0,0,0];
  for (let b=0, offset=0; b<LUT_SIZE; b++) {
    for (let g=0; g<LUT_SIZE; g++) {
      for (let r=0; r<LUT_SIZE; r++) {
        input[0]=r/(LUT_SIZE-1); input[1]=g/(LUT_SIZE-1); input[2]=b/(LUT_SIZE-1);
        for (let c=0;c<3;c++) {
          color[c] = (input[c]+recipe.lift[c]*(1-input[c])) ** (1/recipe.gamma) * recipe.gain[c];
        }
        const y = color[0]*luma[0]+color[1]*luma[1]+color[2]*luma[2];
        // Rotate the two chroma coordinates around fixed Rec.709 luma.
        const u=color[2]-y, v=color[0]-y;
        const blue=(cos*u-sin*v)*recipe.saturation, red=(sin*u+cos*v)*recipe.saturation;
        const shadow=recipe.cool*smoothstep(y,0,.08)*(1-smoothstep(y,.07,.52));
        const highlight=recipe.warm*smoothstep(y,.4,1);
        color[0]=y+red-shadow*.46+highlight;
        color[1]=y-(red*luma[0]+blue*luma[2])/luma[1]+shadow*.08+highlight*.38;
        color[2]=y+blue+shadow-highlight*.48;
        for (const value of color) data[offset++]=THREE.DataUtils.toHalfFloat(clamp(value,0,1));
        data[offset++]=0x3c00;
      }
    }
  }
  const texture = new THREE.Data3DTexture(data,LUT_SIZE,LUT_SIZE,LUT_SIZE);
  texture.name = `city-lut-${name}`;
  texture.format=THREE.RGBAFormat;
  texture.type=THREE.HalfFloatType;
  texture.minFilter=texture.magFilter=THREE.LinearFilter;
  texture.needsUpdate=true;
  return texture;
}

export function gradingBlend({pmrem, hour, time='day', weather}={}) {
  const from = pmrem?.a ?? time, to = pmrem?.b ?? from;
  // PMREM aliases morning to day because both share the same environment map.
  const a = from === 'day' && hour >= 8.5 && hour < 12 ? 'morning' : from;
  const b = to === 'day' && hour >= 5.5 && hour < 8.5 ? 'morning' : to;
  const weight=clamp(pmrem?.weight ?? 0,0,1);
  const night=lerp(Number(a==='night'),Number(b==='night'),weight);
  return {a,b,weight,rainWeight:weather==='rain' ? night : 0};
}

const gradeGLSL = /* glsl */`
uniform highp sampler3D cityLutA, cityLutB, cityLutRain;
uniform float cityLutBlend, cityLutRainBlend;
uniform int cityToneCurve;
uniform bool cityLutEnabled;
// Display-linear adaptation of the AgX Punchy look. The power keeps black
// anchored and darkens raised shadows, and luma-based saturation restores chroma.
vec3 cityAgXPunchy(vec3 color) {
  vec3 curve = pow(AgXToneMapping(color), vec3(1.35));
  curve += 0.40 * curve * (1.0 - curve) * smoothstep(0.025, 0.20, curve);
  float luma = dot(curve, vec3(0.2126, 0.7152, 0.0722));
  return clamp(mix(vec3(luma), curve, 1.4), 0.0, 1.0);
}
vec3 CustomToneMapping(vec3 color) {
  vec3 mapped;
  if (cityToneCurve == 1) mapped = ACESFilmicToneMapping(color);
  else if (cityToneCurve == 2) mapped = NeutralToneMapping(color);
  else mapped = cityAgXPunchy(color);
  if (!cityLutEnabled) return mapped;
  vec3 uvw = (clamp(mapped,0.0,1.0)*31.0+0.5)/32.0;
  if (cityLutRainBlend >= 1.0) return texture(cityLutRain,uvw).rgb;
  vec3 graded = texture(cityLutA,uvw).rgb;
  if (cityLutBlend > 0.0)
    graded = mix(graded,texture(cityLutB,uvw).rgb,cityLutBlend);
  if (cityLutRainBlend > 0.0)
    graded = mix(graded,texture(cityLutRain,uvw).rgb,cityLutRainBlend);
  return graded;
}`;

const rendererGrades = new WeakMap();
const boundMaterials = new WeakMap();
const wrappedMaterials = new WeakSet();
let installed = false;

export function createColorGrading(renderer) {
  if (!installed) {
    const chunk = THREE.ShaderChunk.tonemapping_pars_fragment;
    const identity = 'vec3 CustomToneMapping( vec3 color ) { return color; }';
    if (!chunk.includes(identity)) throw new Error('Three.js custom tone mapping shader changed');
    THREE.ShaderChunk.tonemapping_pars_fragment = chunk.replace(identity,gradeGLSL);
    // Safety net for in-place mesh.material swaps (e.g. fishing gear, furniture states, avatar recolors)
    // that assign a brand-new standard material without emitting childadded or bumping sceneRevision.
    const baseProtoCompile = THREE.Material.prototype.onBeforeCompile;
    THREE.Material.prototype.onBeforeCompile = function(shader, activeRenderer) {
      baseProtoCompile.call(this, shader, activeRenderer);
      if (this.toneMapped && activeRenderer?.toneMapping === THREE.CustomToneMapping) {
        const gradeUniforms = rendererGrades.get(activeRenderer);
        if (gradeUniforms) Object.assign(shader.uniforms, gradeUniforms);
      }
    };
    installed=true;
  }
  const uniforms = {
    cityLutA:{value:null},cityLutB:{value:null},cityLutRain:{value:null},
    cityLutBlend:{value:0},cityLutRainBlend:{value:0},cityToneCurve:{value:0},cityLutEnabled:{value:false},
  };
  rendererGrades.set(renderer,uniforms);
  let bound=boundMaterials.get(renderer);
  if (!bound) boundMaterials.set(renderer,bound=new WeakSet());
  let textures;
  let activeProfileKey = 'legacy-gen1';
  let blend;
  let boundSceneRevisions = new WeakMap();
  const observedNodes = new Set();

  function bindNodeMaterials(node) {
    const material = node?.material;
    if (Array.isArray(material)) material.forEach(bind);
    else bind(material);
  }

  function onChildAdded(event) {
    observeSubtree(event?.child);
  }

  function onChildRemoved(event) {
    unobserveSubtree(event?.child);
  }

  function observeSubtree(root) {
    if (!root) return;
    const visit = (node) => {
      bindNodeMaterials(node);
      if (typeof node.addEventListener === 'function' && !observedNodes.has(node)) {
        observedNodes.add(node);
        node.addEventListener('childadded', onChildAdded);
        node.addEventListener('childremoved', onChildRemoved);
      }
    };
    if (typeof root.traverse === 'function') root.traverse(visit);
    else visit(root);
  }

  function unobserveSubtree(root) {
    if (!root || observedNodes.size === 0) return;
    const detach = (node) => {
      if (observedNodes.delete(node) && typeof node.removeEventListener === 'function') {
        node.removeEventListener('childadded', onChildAdded);
        node.removeEventListener('childremoved', onChildRemoved);
      }
    };
    if (typeof root.traverse === 'function') root.traverse(detach);
    else detach(root);
  }

  function clearObservedNodes() {
    for (const node of observedNodes) {
      if (typeof node.removeEventListener === 'function') {
        node.removeEventListener('childadded', onChildAdded);
        node.removeEventListener('childremoved', onChildRemoved);
      }
    }
    observedNodes.clear();
  }

  function resolveLutRecipes(artProfileConfig) {
    if (!artProfileConfig || (artProfileConfig.profileId !== 'route-b-2024' && artProfileConfig.profileId !== 'next-gen4-preview')) {
      return presets;
    }
    const dayLut = artProfileConfig.daylight?.lut ?? presets.day;
    const rainNightLut = artProfileConfig.rainNight?.lut ?? presets['rain-night'];
    return {
      morning: { ...dayLut, saturation: Math.min(dayLut.saturation ?? 0.84, 0.88), warm: Math.max(dayLut.warm ?? 0.008, 0.012) },
      day: dayLut,
      sunset: { ...presets.sunset, saturation: Math.min(presets.sunset.saturation, 0.94), lift: dayLut.lift ?? presets.sunset.lift },
      night: {
        lift: [
          (rainNightLut.lift?.[0] ?? 0.012) * 0.95,
          (rainNightLut.lift?.[1] ?? 0.015) * 0.95,
          (rainNightLut.lift?.[2] ?? 0.024) * 1.00,
        ],
        gamma: Math.max(1.05, rainNightLut.gamma ?? 1.04),
        gain: rainNightLut.gain ?? presets.night.gain,
        saturation: rainNightLut.saturation ?? 0.96,
        hue: rainNightLut.hue ?? -2,
        cool: rainNightLut.cool ?? 0.024,
        warm: rainNightLut.warm ?? 0.012,
      },
      'rain-night': rainNightLut,
    };
  }

  function bind(material) {
    if (!material?.toneMapped || bound.has(material)) return;
    bound.add(material);
    if (wrappedMaterials.has(material)) return;
    // Preserve the material's existing shader hooks and program cache identity.
    const descriptor=Object.getOwnPropertyDescriptor(material,'onBeforeCompile');
    let compile=material.onBeforeCompile;
    const cacheKey=material.customProgramCacheKey;
    const withGrade=function(shader,activeRenderer) {
      (descriptor?.get?.call(this) ?? compile).call(this,shader,activeRenderer);
      if (boundMaterials.get(activeRenderer)?.has(this)) {
        Object.assign(shader.uniforms,rendererGrades.get(activeRenderer));
      }
    };
    Object.defineProperty(material,'onBeforeCompile',{
      configurable:true,get:()=>withGrade,
      set(next) {
        if (descriptor?.set) descriptor.set.call(this,next);
        else compile=next;
      },
    });
    if (cacheKey === THREE.Material.prototype.customProgramCacheKey) {
      material.customProgramCacheKey=()=>compile.toString();
    }
    wrappedMaterials.add(material);
  }

  return {
    uniforms,
    sync({toneMapping='aces',lutEnabled=false,sample,artProfileConfig=null}) {
      uniforms.cityToneCurve.value=toneMapping==='aces' ? 1 : toneMapping==='neutral' ? 2 : 0;
      uniforms.cityLutEnabled.value=lutEnabled;
      blend=undefined;
      if (!lutEnabled) return;
      const isGen4DayGrade =
        artProfileConfig?.profileId === 'next-gen4-preview' &&
        Boolean(artProfileConfig?.nextGenSlots?.g4f_cinematicDayGrade?.active);
      const nextProfileKey = isGen4DayGrade
        ? 'next-gen4-preview:day-grade'
        : (
          artProfileConfig?.profileId === 'route-b-2024' ||
          artProfileConfig?.profileId === 'next-gen4-preview' ||
          artProfileConfig?.profileId === 'next-gen5-dusk-preview'
        )
          ? artProfileConfig.profileId
          : 'legacy-gen1';
      if (textures && nextProfileKey !== activeProfileKey) {
        Object.values(textures).forEach(texture=>texture.dispose());
        textures = undefined;
      }
      if (!textures) {
        activeProfileKey = nextProfileKey;
        if (nextProfileKey === 'next-gen5-dusk-preview') {
          textures = {};
          for (const kf of GEN5_CINEMATIC_KEYFRAMES) {
            textures[`h_${kf.hour}`] = makeCinematicColorLut(kf.hour, 'clear');
          }
          const rainNightLut = artProfileConfig?.rainNight?.lut ?? presets['rain-night'];
          textures['rain-night'] = makeColorLut('rain-night', rainNightLut);
        } else if (nextProfileKey === 'next-gen4-preview:day-grade') {
          textures = {};
          for (const kf of GEN4_DAY_GRADE_KEYFRAMES) {
            textures[`g4d_${kf.hour}`] = makeGen4DayGradeLut(kf.hour, 'clear');
          }
          const activeRecipes = resolveLutRecipes(artProfileConfig);
          textures.night = makeColorLut('night', activeRecipes.night);
          textures['rain-night'] = makeColorLut('rain-night', activeRecipes['rain-night']);
        } else {
          const activeRecipes = resolveLutRecipes(artProfileConfig);
          textures=Object.fromEntries(Object.keys(presets).map(name=>[name,makeColorLut(name, activeRecipes[name])]));
        }
        // Allocate the whole resident set once, so time transitions require no
        // uploads and the byte count includes every resident cube.
        for (const texture of Object.values(textures)) renderer.initTexture?.(texture);
      }
      if (activeProfileKey === 'next-gen4-preview:day-grade') {
        const fallbackHour = sample?.time === 'morning' ? 8.5 : sample?.time === 'sunset' ? 17.5 : sample?.time === 'night' ? 21 : 12;
        const h = normalizeGradeHour(Number.isFinite(sample?.hour) ? sample.hour : fallbackHour);
        const firstKf = GEN4_DAY_GRADE_KEYFRAMES[0];
        const lastKf = GEN4_DAY_GRADE_KEYFRAMES[GEN4_DAY_GRADE_KEYFRAMES.length - 1];
        const DUSK_NIGHT_END_HOUR = 19.0;
        const DAWN_NIGHT_END_HOUR = 5.0;
        const sampleNightWeight = sample?.palette?.nightWeight;
        const hasNightWeight = Number.isFinite(sampleNightWeight);
        if (h >= firstKf.hour && h <= lastKf.hour) {
          let prev = lastKf;
          let next = lastKf;
          let span = 1;
          let offset = 0;
          for (let i = 0; i < GEN4_DAY_GRADE_KEYFRAMES.length - 1; i++) {
            const a = GEN4_DAY_GRADE_KEYFRAMES[i];
            const b = GEN4_DAY_GRADE_KEYFRAMES[i + 1];
            if (h >= a.hour && h < b.hour) {
              prev = a;
              next = b;
              span = b.hour - a.hour;
              offset = h - a.hour;
              break;
            }
          }
          const weight = smoothstep(offset / Math.max(span, 1e-6), 0, 1);
          blend = { a: `g4d_${prev.hour}`, b: `g4d_${next.hour}`, weight, rainWeight: 0 };
        } else if (h > lastKf.hour && h < 19.5) {
          const weight = smoothstep(h, lastKf.hour, DUSK_NIGHT_END_HOUR);
          const nightFade = hasNightWeight ? clamp(sampleNightWeight, 0, 1) : weight;
          const rainWeight = sample?.weather === 'rain' ? nightFade : 0;
          blend = { a: `g4d_${lastKf.hour}`, b: 'night', weight, rainWeight };
        } else if (h > 4.5 && h < firstKf.hour) {
          const weight = smoothstep(h, DAWN_NIGHT_END_HOUR, firstKf.hour);
          const nightFade = hasNightWeight ? clamp(sampleNightWeight, 0, 1) : (1 - weight);
          const rainWeight = sample?.weather === 'rain' ? nightFade : 0;
          blend = { a: 'night', b: `g4d_${firstKf.hour}`, weight, rainWeight };
        } else {
          const rainWeight = sample?.weather === 'rain' ? 1 : 0;
          blend = { a: 'night', b: 'night', weight: 0, rainWeight };
        }
        uniforms.cityLutA.value = textures[blend.a];
        uniforms.cityLutB.value = textures[blend.b];
        uniforms.cityLutRain.value = textures['rain-night'];
        uniforms.cityLutBlend.value = blend.a === blend.b ? 0 : blend.weight;
        uniforms.cityLutRainBlend.value = blend.rainWeight;
        return;
      }
      if (activeProfileKey === 'next-gen5-dusk-preview') {
        const fallbackHour = sample?.time === 'morning' ? 8.5 : sample?.time === 'sunset' ? 17.5 : sample?.time === 'night' ? 21 : 12;
        const h = normalizeGradeHour(Number.isFinite(sample?.hour) ? sample.hour : fallbackHour);
        const n = GEN5_CINEMATIC_KEYFRAMES.length;
        let prev = GEN5_CINEMATIC_KEYFRAMES[n - 1];
        let next = GEN5_CINEMATIC_KEYFRAMES[0];
        let span = 24 - prev.hour + next.hour;
        let offset = h >= prev.hour ? h - prev.hour : 24 - prev.hour + h;
        for (let i = 0; i < n - 1; i++) {
          const a = GEN5_CINEMATIC_KEYFRAMES[i];
          const b = GEN5_CINEMATIC_KEYFRAMES[i + 1];
          if (h >= a.hour && h < b.hour) {
            prev = a;
            next = b;
            span = b.hour - a.hour;
            offset = h - a.hour;
            break;
          }
        }
        const weight = smoothstep(offset / Math.max(span, 1e-6), 0, 1);
        const nightFactor =
          h < 4.5 || h >= 19.5
            ? 1
            : h < 6.5
              ? 1 - smoothstep(h, 4.5, 6.5)
              : h >= 17.5
                ? smoothstep(h, 17.5, 19.5)
                : 0;
        const rainWeight = sample?.weather === 'rain' ? nightFactor : 0;
        blend = { a: `h_${prev.hour}`, b: `h_${next.hour}`, weight, rainWeight };
        uniforms.cityLutA.value = textures[blend.a];
        uniforms.cityLutB.value = textures[blend.b];
        uniforms.cityLutRain.value = textures['rain-night'];
        uniforms.cityLutBlend.value = blend.a === blend.b ? 0 : blend.weight;
        uniforms.cityLutRainBlend.value = blend.rainWeight;
        return;
      }
      blend=gradingBlend(sample);
      uniforms.cityLutA.value=textures[blend.a] ?? textures.day;
      uniforms.cityLutB.value=textures[blend.b] ?? textures.day;
      uniforms.cityLutRain.value=textures['rain-night'];
      uniforms.cityLutBlend.value=blend.a===blend.b ? 0 : blend.weight;
      uniforms.cityLutRainBlend.value=blend.rainWeight;
    },
    bindMaterial: bind,
    bindScene(scene, sceneRevision) {
      if (!scene) return;
      const hasRevision = sceneRevision !== undefined && sceneRevision !== null;
      if (hasRevision && boundSceneRevisions.get(scene) === sceneRevision) {
        bind(scene.overrideMaterial);
        return;
      }
      if (hasRevision && typeof scene.traverse === 'function') {
        observeSubtree(scene);
      } else {
        scene.traverseVisible(bindNodeMaterials);
      }
      bind(scene.overrideMaterial);
      if (hasRevision) boundSceneRevisions.set(scene, sceneRevision);
    },
    evidence:()=>blend ? {enabled:true,size:LUT_SIZE,...blend} : {enabled:false},
    get bytes() {
      return textures ? Object.values(textures).reduce((sum,texture)=>sum+texture.image.data.byteLength,0) : 0;
    },
    release() {
      if (textures) Object.values(textures).forEach(texture=>texture.dispose());
      textures=blend=undefined;
      clearObservedNodes();
      boundSceneRevisions = new WeakMap();
      uniforms.cityLutEnabled.value=false;
      uniforms.cityLutA.value=uniforms.cityLutB.value=uniforms.cityLutRain.value=null;
    },
  };
}
