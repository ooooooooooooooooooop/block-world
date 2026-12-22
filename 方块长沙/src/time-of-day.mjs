import * as THREE from 'three';

export const PRESET_HOURS = Object.freeze({ day: 12, sunset: 17.5, night: 21 });
export const DAY_LENGTH_SECONDS = 3600;
export const REALTIME_TIME_SCALE = 24;

export const wrapHour = hour => ((hour % 24) + 24) % 24;
export const advanceHour = (hour, dt) => wrapHour(hour + 24 * dt / DAY_LENGTH_SECONDS);
export function realtimeHourFromDate(now = new Date()) {
  const date = new Date(now);
  const seconds = date.getHours() * 3600 + date.getMinutes() * 60 +
    date.getSeconds() + date.getMilliseconds() / 1000;
  return seconds * REALTIME_TIME_SCALE / 3600 % 24;
}

export function realtimeClock() {
  return { kind: 'realtime', hour: realtimeHourFromDate(), playing: true };
}

const smooth = t => t * t * (3 - 2 * t);

export function presetClock(time) {
  return { kind: 'preset', hour: Object.hasOwn(PRESET_HOURS,time) ? PRESET_HOURS[time] : PRESET_HOURS.day, playing: false };
}

export function readClock(save) {
  const clock = save?.clockV1;
  if (!save || clock?.kind === 'realtime') return realtimeClock();
  if (clock?.kind === 'clock' && Number.isFinite(clock.hour)) {
    return { kind: 'clock', hour: wrapHour(clock.hour), playing: clock.playing === true };
  }
  return presetClock(save?.time);
}

export function formatClockHour(hour) {
  const minutes = Math.min(1439, Math.floor(wrapHour(hour) * 60 + 1e-9));
  const pad = value => String(value).padStart(2, '0');
  return pad(Math.floor(minutes / 60)) + ':' + pad(minutes % 60);
}

// Authored sky and celestial path. During each zero-intensity interval the
// directional light travels from the setting body to the next rising body.
const points = [
  // hour, phase, light palette, azimuth, elevation, key scale, window glow
  [4.5, '夜晚', 'night', 278, 8, .55, 1],
  [5, '黎明', 'night', 285, 0, 0, .92],
  [5.5, '黎明', 'sunset', 102, 0, 0, .55],
  [8.5, '清晨', 'morning', 113, 32, 1, 0],
  [12, '正午', 'day', 168, 68, 1, 0],
  [12.5, '正午', 'day', 175, 70, 1, 0],
  [17.5, '黄昏', 'sunset', 255, 18, 1, .35],
  [18.5, '蓝调时分', 'sunset', 268, 0, 0, .72],
  [19, '蓝调时分', 'night', 420, 0, 0, .9],
  [21, '夜晚', 'night', 440, 31, 1, 1],
  [22.5, '深夜', 'night', 462, 42, 1, 1],
  [24, '夜晚', 'night', 528, 53, 1, 1],
  [28.5, '夜晚', 'night', 638, 8, .55, 1],
];

// Preset hours coincide with the authored clock points.
export function presetFacadeGlow(mode) {
  return points.find(([hour]) => hour === PRESET_HOURS[mode]).at(-1);
}

/**
 * Independent time-of-day display phase label, decoupled from lighting
 * interpolation control points so late-morning hours (e.g. 11:59) never
 * display "清晨" while preserving identical sky/sun interpolation.
 */
export function resolveTimeOfDayPhase(value) {
  const hour = wrapHour(value);
  if (hour < 5) return '深夜';
  if (hour < 6.5) return '黎明';
  if (hour < 9) return '清晨';
  if (hour < 12) return '上午';
  if (hour < 14) return '正午';
  if (hour < 17.5) return '下午';
  if (hour < 19) return '黄昏';
  if (hour < 20.5) return '蓝调时分';
  if (hour < 22.5) return '夜晚';
  return '深夜';
}

const blend = THREE.MathUtils.lerp;
const pmremMode = palette => palette === 'morning' ? 'day' : palette;
const color = (a, b, weight) => new THREE.Color(a).lerp(new THREE.Color(b), weight);

export function cityShadowMode(time, weather) {
  if (weather !== 'rain') return 'full';
  return time === 'night' ? 'off' : 'rain';
}

export function sampleTimeOfDay(value, weather, resolveLighting) {
  const hour = wrapHour(value);
  const ringHour = hour < points[0][0] ? hour + 24 : hour;
  const end = points.findIndex(point => point[0] > ringHour);
  const [from, , a, azA, elA, keyA, glowA] = points[end - 1];
  const [to, , b, azB, elB, keyB, glowB] = points[end];
  const phase = resolveTimeOfDayPhase(hour);
  const s = smooth((ringHour - from) / (to - from));
  const x = resolveLighting(a, weather), y = resolveLighting(b, weather);
  const palette = {};
  for (const name of ['top', 'horizon', 'bottom', 'skyLight', 'groundLight', 'keyColor', 'haloColor']) {
    palette[name] = color(x[name], y[name], s);
  }
  for (const name of ['hemi', 'fill', 'sunsetBand', 'discRadiusDeg', 'nightWeight', 'exposure']) {
    palette[name] = blend(x[name], y[name], s);
  }
  const keyScale = blend(keyA, keyB, s);
  palette.key = blend(x.key, y.key, s) * keyScale;
  palette.haloStrength = blend(x.haloStrength, y.haloStrength, s) * keyScale;
  palette.sunsetBand *= keyScale;
  palette.azimuthDeg = wrapHour(blend(azA, azB, s) / 15) * 15;
  palette.elevationDeg = blend(elA, elB, s);
  palette.cloud = {
    color: color(x.cloud.color, y.cloud.color, s),
    emissive: color(x.cloud.emissive, y.cloud.emissive, s),
    emissiveIntensity: blend(x.cloud.emissiveIntensity, y.cloud.emissiveIntensity, s),
    opacity: blend(x.cloud.opacity, y.cloud.opacity, s),
  };
  const facade = blend(glowA, glowB, s);
  const lamp = smooth(facade);
  const time = hour >= 19 || hour < 5.5 ? 'night' : hour >= 17 || hour < 7 ? 'sunset' : 'day';
  return {
    hour, phase, time, weather, palette, keyScale, shadowMode: cityShadowMode(time, weather),
    pmrem: { a: pmremMode(a), b: pmremMode(b), weight: s },
    glow: { facade, landmark: facade, lamp, boat: facade, traffic: lamp, npc: facade },
  };
}

export function blendPreset(values, sample) {
  const { a, b, weight } = sample.pmrem;
  return blend(values[a], values[b], weight);
}
