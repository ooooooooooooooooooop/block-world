import * as THREE from 'three';
import { QUALITY_TIERS } from './quality-governor.mjs';

const SPEED_OF_SOUND_MPS = 343;
const GRAVITY_MPS2 = 9.81;
const CHANGSHA_UTC_OFFSET_MS = 8 * 3600 * 1000;
const WATER_LEVEL_Y_DEFAULT = 24.0;
const MAX_SUBSTEP_DT = 1 / 30;
const MAX_FRAME_DT = 0.25;
export const MAX_PENDING_EVENTS = 128;

/**
 * Wentian Platform OSM anchor from src/orange-south-tip.mjs (node/4393297493).
 */
const WENTIAN_ANCHOR = Object.freeze({
  id: 'wentian-platform',
  osmNode: 'node/4393297493',
  x: -4446.420,
  y: 29.4,
  z: 3500.610,
  provenance: 'sourced',
  sourceUrl: 'https://www.openstreetmap.org/node/4393297493',
  note: '引用 src/orange-south-tip.mjs 问天台 OSM 节点坐标',
});

/**
 * Estimated launch site south-east of Wentian Platform over the Xiangjiang riverfront.
 */
export const JUZIZHOU_LAUNCH_ESTIMATE = Object.freeze({
  anchor: WENTIAN_ANCHOR,
  offset: Object.freeze({ x: -18.0, y: -3.4, z: 96.0 }),
  position: Object.freeze({
    x: WENTIAN_ANCHOR.x - 18.0,
    y: WENTIAN_ANCHOR.y - 3.4,
    z: WENTIAN_ANCHOR.z + 96.0,
  }),
  waterLevelY: WATER_LEVEL_Y_DEFAULT,
  spreadRadius: 42.0,
  provenance: 'estimated',
  sourceUrl: null,
  note: '基于问天台 OSM 锚点 node/4393297493 向南偏西江面延伸估算，实际燃放点未测绘',
});

/**
 * Default fireworks schedule rules (Changsha local time UTC+8).
 */
export const FIREWORKS_SCHEDULE = Object.freeze([
  Object.freeze({
    id: 'weekly-saturday-evening',
    labelKey: 'schedule.weekly_saturday',
    kind: 'weekly',
    dayOfWeek: 6,
    startMinute: 20 * 60 + 30,
    durationS: 1200,
    preWindowS: 300,
    postWindowS: 300,
    finaleS: 120,
    enabled: true,
    provenance: 'authored-local',
    sourceUrl: null,
    note: '待核实长沙橘子洲官方燃放公告',
  }),
  Object.freeze({
    id: 'holiday-new-year-day',
    labelKey: 'schedule.holiday_new_year',
    kind: 'holiday',
    month: 1,
    day: 1,
    startMinute: 20 * 60 + 30,
    durationS: 1200,
    preWindowS: 300,
    postWindowS: 300,
    finaleS: 150,
    enabled: true,
    provenance: 'authored-local',
    sourceUrl: null,
    note: '待核实长沙橘子洲官方燃放公告（元旦假日预设）',
  }),
  Object.freeze({
    id: 'holiday-labor-day',
    labelKey: 'schedule.holiday_labor_day',
    kind: 'holiday',
    month: 5,
    day: 1,
    startMinute: 20 * 60 + 30,
    durationS: 1200,
    preWindowS: 300,
    postWindowS: 300,
    finaleS: 150,
    enabled: true,
    provenance: 'authored-local',
    sourceUrl: null,
    note: '待核实长沙橘子洲官方燃放公告（五一假日预设）',
  }),
  Object.freeze({
    id: 'holiday-national-day',
    labelKey: 'schedule.holiday_national_day',
    kind: 'holiday',
    month: 10,
    day: 1,
    startMinute: 20 * 60 + 30,
    durationS: 1200,
    preWindowS: 300,
    postWindowS: 300,
    finaleS: 180,
    enabled: true,
    provenance: 'authored-local',
    sourceUrl: null,
    note: '待核实长沙橘子洲官方燃放公告（国庆假日预设）',
  }),
  Object.freeze({
    id: 'daily-evening-experience',
    labelKey: 'schedule.daily_evening',
    kind: 'daily',
    startMinute: 20 * 60,
    durationS: 1800,
    preWindowS: 300,
    postWindowS: 300,
    finaleS: 90,
    enabled: true,
    provenance: 'authored-local',
    sourceUrl: null,
    note: '游戏内每晚常规体验场次（非官方真实燃放公告）',
  }),
]);

/**
 * Metal-salt pyrotechnic emission palettes with separate color-temperature curve parameters.
 */
export const METAL_SALT_PALETTES = Object.freeze({
  strontium_red: Object.freeze({
    key: 'strontium_red',
    salt: 'Sr(NO3)2 / SrCO3',
    rgb: Object.freeze([1.0, 0.11, 0.13]),
    emberRgb: Object.freeze([0.52, 0.06, 0.02]),
    hdrPeak: 3.1,
    provenance: 'sourced',
    sourceUrl: 'https://en.wikipedia.org/wiki/Pyrotechnic_colorant',
    note: '锶盐红光发射特征（~650nm）',
  }),
  barium_green: Object.freeze({
    key: 'barium_green',
    salt: 'Ba(NO3)2 / BaCl2',
    rgb: Object.freeze([0.16, 0.98, 0.30]),
    emberRgb: Object.freeze([0.38, 0.14, 0.04]),
    hdrPeak: 2.9,
    provenance: 'sourced',
    sourceUrl: 'https://en.wikipedia.org/wiki/Pyrotechnic_colorant',
    note: '钡盐翠绿发射特征（~520nm）',
  }),
  copper_blue: Object.freeze({
    key: 'copper_blue',
    salt: 'CuCl / CuO',
    rgb: Object.freeze([0.14, 0.44, 1.0]),
    emberRgb: Object.freeze([0.22, 0.10, 0.28]),
    hdrPeak: 2.8,
    provenance: 'sourced',
    sourceUrl: 'https://en.wikipedia.org/wiki/Pyrotechnic_colorant',
    note: '铜盐靛蓝发射特征（~455nm）',
  }),
  sodium_yellow: Object.freeze({
    key: 'sodium_yellow',
    salt: 'NaNO3 / Na3AlF6',
    rgb: Object.freeze([1.0, 0.78, 0.12]),
    emberRgb: Object.freeze([0.58, 0.18, 0.02]),
    hdrPeak: 3.3,
    provenance: 'sourced',
    sourceUrl: 'https://en.wikipedia.org/wiki/Pyrotechnic_colorant',
    note: '钠盐金黄发射特征（~589nm）',
  }),
  titanium_white: Object.freeze({
    key: 'titanium_white',
    salt: 'Ti / Al / Mg',
    rgb: Object.freeze([0.98, 0.97, 0.94]),
    emberRgb: Object.freeze([0.62, 0.26, 0.08]),
    hdrPeak: 3.8,
    provenance: 'sourced',
    sourceUrl: 'https://en.wikipedia.org/wiki/Pyrotechnic_colorant',
    note: '钛铝金属高温白闪辐射特征',
  }),
  calcium_orange: Object.freeze({
    key: 'calcium_orange',
    salt: 'CaCl2 / CaSO4',
    rgb: Object.freeze([1.0, 0.40, 0.08]),
    emberRgb: Object.freeze([0.54, 0.10, 0.02]),
    hdrPeak: 3.0,
    provenance: 'sourced',
    sourceUrl: 'https://en.wikipedia.org/wiki/Pyrotechnic_colorant',
    note: '钙盐橙红发射特征（~615nm）',
  }),
});

/**
 * Curated two-tone Juzizhou firework palettes for multi-layer shells and willow trails.
 */
export const JUZIZHOU_FIREWORK_PALETTES = Object.freeze({
  changsha_warm_gold_chrysanthemum: Object.freeze({
    key: 'changsha_warm_gold_chrysanthemum',
    labelZh: '长沙暖金菊',
    labelEn: 'Changsha Warm Gold Chrysanthemum',
    shellType: 'chrysanthemum',
    primaryRgb: Object.freeze([1.0, 0.82, 0.28]),
    secondaryRgb: Object.freeze([1.0, 0.46, 0.14]),
    rgb: Object.freeze([1.0, 0.82, 0.28]),
    emberRgb: Object.freeze([0.64, 0.24, 0.04]),
    hdrPeak: 3.1,
    provenance: 'authored-local',
    sourceUrl: null,
    note: '橘子洲多层暖金菊双色渐变配色',
  }),
  xiangjiang_vermilion_peony: Object.freeze({
    key: 'xiangjiang_vermilion_peony',
    labelZh: '湘江朱红牡丹',
    labelEn: 'Xiangjiang Vermilion Peony',
    shellType: 'peony',
    primaryRgb: Object.freeze([1.0, 0.18, 0.16]),
    secondaryRgb: Object.freeze([1.0, 0.56, 0.22]),
    rgb: Object.freeze([1.0, 0.18, 0.16]),
    emberRgb: Object.freeze([0.56, 0.10, 0.03]),
    hdrPeak: 3.0,
    provenance: 'authored-local',
    sourceUrl: null,
    note: '湘江夜空朱红牡丹双色渐变配色',
  }),
  guojin_purple_gold_ring: Object.freeze({
    key: 'guojin_purple_gold_ring',
    labelZh: '国金紫金星环',
    labelEn: 'IFS Purple-Gold Star Ring',
    shellType: 'saturn_ring',
    primaryRgb: Object.freeze([0.74, 0.32, 1.0]),
    secondaryRgb: Object.freeze([1.0, 0.80, 0.26]),
    rgb: Object.freeze([0.74, 0.32, 1.0]),
    emberRgb: Object.freeze([0.48, 0.20, 0.36]),
    hdrPeak: 2.9,
    provenance: 'authored-local',
    sourceUrl: null,
    note: '国金紫金星环双色对比渐变配色',
  }),
  emerald_willow: Object.freeze({
    key: 'emerald_willow',
    labelZh: '翡翠垂柳',
    labelEn: 'Emerald Willow',
    shellType: 'willow',
    primaryRgb: Object.freeze([0.16, 0.96, 0.52]),
    secondaryRgb: Object.freeze([0.92, 0.82, 0.30]),
    rgb: Object.freeze([0.16, 0.96, 0.52]),
    emberRgb: Object.freeze([0.68, 0.34, 0.06]),
    hdrPeak: 2.85,
    provenance: 'authored-local',
    sourceUrl: null,
    note: '翡翠入魂金丝垂柳双色渐变配色',
  }),
});

/**
 * Eight distinct aerial shell archetypes with independent physics and star distributions.
 */
export const SHELL_TYPES = Object.freeze({
  peony: Object.freeze({
    key: 'peony',
    starCount: 96,
    speedMin: 28,
    speedMax: 40,
    trailScale: 0.7,
    lifeMin: 1.5,
    lifeMax: 2.3,
    drag: 0.036,
    gravityScale: 0.85,
    size: 1.35,
  }),
  chrysanthemum: Object.freeze({
    key: 'chrysanthemum',
    starCount: 128,
    speedMin: 36,
    speedMax: 52,
    trailScale: 1.9,
    lifeMin: 2.0,
    lifeMax: 2.9,
    drag: 0.028,
    gravityScale: 0.92,
    size: 1.45,
  }),
  willow: Object.freeze({
    key: 'willow',
    starCount: 108,
    speedMin: 22,
    speedMax: 34,
    trailScale: 2.4,
    lifeMin: 3.4,
    lifeMax: 4.8,
    drag: 0.022,
    gravityScale: 1.18,
    size: 1.2,
  }),
  saturn_ring: Object.freeze({
    key: 'saturn_ring',
    starCount: 92,
    speedMin: 32,
    speedMax: 40,
    trailScale: 1.1,
    lifeMin: 1.7,
    lifeMax: 2.5,
    drag: 0.032,
    gravityScale: 0.82,
    size: 1.35,
  }),
  strobe: Object.freeze({
    key: 'strobe',
    starCount: 84,
    speedMin: 26,
    speedMax: 38,
    trailScale: 0.85,
    lifeMin: 2.2,
    lifeMax: 3.2,
    drag: 0.034,
    gravityScale: 0.88,
    size: 1.5,
  }),
  crackle: Object.freeze({
    key: 'crackle',
    starCount: 76,
    speedMin: 24,
    speedMax: 36,
    trailScale: 0.95,
    lifeMin: 1.4,
    lifeMax: 2.1,
    drag: 0.038,
    gravityScale: 0.95,
    size: 1.4,
  }),
  thousand_flower: Object.freeze({
    key: 'thousand_flower',
    starCount: 64,
    subShellCount: 8,
    subStarsPerShell: 18,
    speedMin: 28,
    speedMax: 38,
    trailScale: 1.3,
    lifeMin: 1.2,
    lifeMax: 1.8,
    drag: 0.030,
    gravityScale: 0.9,
    size: 1.3,
  }),
  waterfall: Object.freeze({
    key: 'waterfall',
    starCount: 112,
    speedMin: 8,
    speedMax: 18,
    trailScale: 2.6,
    lifeMin: 3.2,
    lifeMax: 4.5,
    drag: 0.018,
    gravityScale: 1.05,
    size: 1.15,
  }),
});

export const FIREWORKS_QUALITY_PRESETS = Object.freeze({
  ultra: Object.freeze({ maxStars: 6000, maxSmokePuffs: 180, starScale: 1.0, enableSecondary: true, enableTrails: true }),
  high: Object.freeze({ maxStars: 3600, maxSmokePuffs: 110, starScale: 0.78, enableSecondary: true, enableTrails: true }),
  medium: Object.freeze({ maxStars: 1800, maxSmokePuffs: 56, starScale: 0.52, enableSecondary: true, enableTrails: true }),
  low: Object.freeze({ maxStars: 720, maxSmokePuffs: 24, starScale: 0.34, enableSecondary: false, enableTrails: false }),
});

const I18N_MESSAGES = Object.freeze({
  'zh-CN': Object.freeze({
    'title': '橘子洲夜空焰火',
    'schedule.weekly_saturday': '周六晚间常态燃放时段',
    'schedule.daily_evening': '每晚常规体验时段',
    'schedule.holiday_new_year': '元旦夜场燃放时段',
    'schedule.holiday_labor_day': '五一夜场燃放时段',
    'schedule.holiday_national_day': '国庆夜场燃放时段',
    'phase.pre': '临近起爆',
    'phase.show': '正在燃放',
    'phase.finale': '终场齐射',
    'phase.post': '已结束',
    'act.opening': '开场序幕',
    'act.buildup': '中段铺陈',
    'act.climax': '高潮华章',
    'act.finale': '终场齐射',
    'shell.peony': '牡丹弹',
    'shell.chrysanthemum': '菊花弹',
    'shell.willow': '垂柳弹',
    'shell.saturn_ring': '土星环弹',
    'shell.strobe': '频闪星弹',
    'shell.crackle': '噼啪碎星弹',
    'shell.thousand_flower': '千轮二次爆',
    'shell.waterfall': '高空垂帘',
    'color.strontium_red': '锶红',
    'color.barium_green': '钡绿',
    'color.copper_blue': '铜蓝',
    'color.sodium_yellow': '钠黄',
    'color.titanium_white': '钛白闪',
    'color.calcium_orange': '钙橙',
    'cancel.weather-rain': '降雨天气取消燃放',
    'cancel.override-cancelled': '节假日或临时公告取消燃放',
    'cancel.off-schedule': '不在计划燃放时段内',
    'cancel.invalid-date': '无效时间输入',
  }),
  en: Object.freeze({
    'title': 'Orange Isle Night Sky Fireworks',
    'schedule.weekly_saturday': 'Saturday Evening Regular Slot',
    'schedule.daily_evening': 'Nightly Regular Experience Slot',
    'schedule.holiday_new_year': 'New Year Holiday Slot',
    'schedule.holiday_labor_day': 'Labor Day Holiday Slot',
    'schedule.holiday_national_day': 'National Day Holiday Slot',
    'phase.pre': 'Standing By',
    'phase.show': 'Active Show',
    'phase.finale': 'Grand Finale',
    'phase.post': 'Concluded',
    'act.opening': 'Opening',
    'act.buildup': 'Buildup',
    'act.climax': 'Climax',
    'act.finale': 'Grand Finale',
    'shell.peony': 'Peony',
    'shell.chrysanthemum': 'Chrysanthemum',
    'shell.willow': 'Willow',
    'shell.saturn_ring': 'Saturn Ring',
    'shell.strobe': 'Strobe',
    'shell.crackle': 'Crackle',
    'shell.thousand_flower': 'Thousand-Flower',
    'shell.waterfall': 'Waterfall Curtain',
    'color.strontium_red': 'Strontium Red',
    'color.barium_green': 'Barium Green',
    'color.copper_blue': 'Copper Blue',
    'color.sodium_yellow': 'Sodium Yellow',
    'color.titanium_white': 'Titanium White',
    'color.calcium_orange': 'Calcium Orange',
    'cancel.weather-rain': 'Cancelled due to rain',
    'cancel.override-cancelled': 'Cancelled by schedule override',
    'cancel.off-schedule': 'Outside scheduled window',
    'cancel.invalid-date': 'Invalid date input',
  }),
});

/**
 * Localizes module-internal keys into Simplified Chinese or English.
 */
export function localize(key, locale = 'zh-CN') {
  const safeKey = typeof key === 'string' ? key : '';
  const normalizedLocale = typeof locale === 'string' && locale.toLowerCase().startsWith('en') ? 'en' : 'zh-CN';
  const table = I18N_MESSAGES[normalizedLocale];
  if (Object.hasOwn(table, safeKey)) return table[safeKey];
  if (Object.hasOwn(I18N_MESSAGES['zh-CN'], safeKey)) return I18N_MESSAGES['zh-CN'][safeKey];
  return safeKey;
}

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : (value > max ? max : value);
}

function toValidDate(input) {
  if (input instanceof Date) {
    return Number.isFinite(input.getTime()) ? input : null;
  }
  if (typeof input === 'number' && Number.isFinite(input)) {
    const d = new Date(input);
    return Number.isFinite(d.getTime()) ? d : null;
  }
  if (typeof input === 'string' && input.trim().length > 0) {
    const d = new Date(input);
    return Number.isFinite(d.getTime()) ? d : null;
  }
  return null;
}

function changshaCalendarParts(date) {
  const shifted = new Date(date.getTime() + CHANGSHA_UTC_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    dayOfWeek: shifted.getUTCDay(),
    minuteOfDay: shifted.getUTCHours() * 60 + shifted.getUTCMinutes() + shifted.getUTCSeconds() / 60,
    isoDate: `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(shifted.getUTCDate()).padStart(2, '0')}`,
  };
}

function buildChangshaDate(year, month, day, minuteOfDay) {
  const hours = Math.floor(minuteOfDay / 60);
  const mins = Math.floor(minuteOfDay % 60);
  const secs = Math.round((minuteOfDay - Math.floor(minuteOfDay)) * 60);
  const utcMs = Date.UTC(year, month - 1, day, hours, mins, secs) - CHANGSHA_UTC_OFFSET_MS;
  return new Date(utcMs);
}

function normalizeWeather(weather) {
  if (typeof weather === 'string') return weather.trim().toLowerCase();
  if (weather && typeof weather === 'object') {
    const raw = weather.type ?? weather.condition ?? weather.kind ?? weather.state;
    if (typeof raw === 'string') return raw.trim().toLowerCase();
  }
  return 'clear';
}

function matchOverride(overrides, parts) {
  if (!Array.isArray(overrides)) return null;
  for (const item of overrides) {
    if (!item || typeof item !== 'object') continue;
    if (typeof item.date === 'string' && item.date === parts.isoDate) return item;
    if (Number.isFinite(item.month) && Number.isFinite(item.day) && item.month === parts.month && item.day === parts.day) {
      if (!Number.isFinite(item.year) || item.year === parts.year) return item;
    }
  }
  return null;
}

function matchRuleForDay(rules, parts) {
  if (!Array.isArray(rules)) return null;
  let weeklyMatch = null;
  let dailyMatch = null;
  for (const rule of rules) {
    if (!rule || typeof rule !== 'object' || rule.enabled === false) continue;
    if (typeof rule.date === 'string' && rule.date === parts.isoDate) return rule;
    if (rule.kind === 'holiday' && rule.month === parts.month && rule.day === parts.day) {
      if (!Number.isFinite(rule.year) || rule.year === parts.year) return rule;
    }
    if (!weeklyMatch && (rule.kind === 'weekly' || Number.isFinite(rule.dayOfWeek)) && rule.dayOfWeek === parts.dayOfWeek) {
      weeklyMatch = rule;
    }
    if (!dailyMatch && rule.kind === 'daily') {
      dailyMatch = rule;
    }
  }
  return weeklyMatch ?? dailyMatch;
}

/**
 * Resolves whether fireworks are active for a given date, schedule, overrides, and weather.
 */
export function resolveFireworksWindow(date, options = {}) {
  const validDate = toValidDate(date);
  if (!validDate) {
    return {
      active: false,
      startsAt: null,
      endsAt: null,
      phase: 'post',
      visibilityFactor: 0,
      cancelledReason: 'invalid-date',
    };
  }

  const safeOpts = options && typeof options === 'object' ? options : {};
  const schedule = Array.isArray(safeOpts.schedule) ? safeOpts.schedule : FIREWORKS_SCHEDULE;
  const overrides = Array.isArray(safeOpts.overrides) ? safeOpts.overrides : null;
  const weatherKind = normalizeWeather(safeOpts.weather);

  const parts = changshaCalendarParts(validDate);
  const override = matchOverride(overrides, parts);
  if (override && override.cancelled === true) {
    return {
      active: false,
      startsAt: null,
      endsAt: null,
      phase: 'post',
      visibilityFactor: 0,
      cancelledReason: typeof override.reason === 'string' ? override.reason : 'override-cancelled',
      ruleId: override.id ?? 'override',
    };
  }

  const baseRule = matchRuleForDay(schedule, parts);
  const rule = override ? { ...(baseRule ?? {}), ...override } : baseRule;

  if (!rule || rule.enabled === false) {
    return {
      active: false,
      startsAt: null,
      endsAt: null,
      phase: 'post',
      visibilityFactor: weatherKind === 'rain' ? 0 : (weatherKind === 'mist' || weatherKind === 'fog' ? 0.42 : 1),
      cancelledReason: 'off-schedule',
    };
  }

  const startMinute = Number.isFinite(rule.startMinute) ? rule.startMinute : 20 * 60 + 30;
  const durationS = clamp(Number.isFinite(rule.durationS) ? rule.durationS : 1200, 60, 7200);
  const preWindowS = clamp(Number.isFinite(rule.preWindowS) ? rule.preWindowS : 300, 0, 3600);
  const postWindowS = clamp(Number.isFinite(rule.postWindowS) ? rule.postWindowS : 300, 0, 3600);
  const finaleS = clamp(Number.isFinite(rule.finaleS) ? rule.finaleS : Math.min(120, durationS * 0.15), 10, durationS);

  const startsAt = buildChangshaDate(parts.year, parts.month, parts.day, startMinute);
  const endsAt = new Date(startsAt.getTime() + durationS * 1000);
  const nowMs = validDate.getTime();
  const startMs = startsAt.getTime();
  const endMs = endsAt.getTime();
  const finaleStartMs = endMs - finaleS * 1000;

  let phase = 'post';
  if (nowMs >= startMs - preWindowS * 1000 && nowMs < startMs) {
    phase = 'pre';
  } else if (nowMs >= startMs && nowMs < finaleStartMs) {
    phase = 'show';
  } else if (nowMs >= finaleStartMs && nowMs < endMs) {
    phase = 'finale';
  } else if (nowMs >= endMs && nowMs <= endMs + postWindowS * 1000) {
    phase = 'post';
  }

  if (weatherKind === 'rain' || weatherKind === 'heavy-rain' || weatherKind === 'storm') {
    return {
      active: false,
      startsAt,
      endsAt,
      phase,
      visibilityFactor: 0,
      cancelledReason: 'weather-rain',
      ruleId: rule.id ?? null,
    };
  }

  const visibilityFactor = weatherKind === 'mist' || weatherKind === 'fog' ? 0.42 : 1.0;
  const active = phase === 'show' || phase === 'finale';

  return {
    active,
    startsAt,
    endsAt,
    phase,
    visibilityFactor,
    ...(active || phase === 'pre' ? {} : { cancelledReason: 'off-schedule' }),
    ruleId: rule.id ?? null,
  };
}

function hashSeed(seed) {
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    return (Math.floor(seed) >>> 0) || 0x9e3779b9;
  }
  const str = String(seed ?? 'juzizhou-2026');
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createMulberry32(seed) {
  let state = hashSeed(seed);
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const COLOR_KEYS = Object.keys(METAL_SALT_PALETTES);
const ACT_SHELL_POOLS = Object.freeze({
  opening: ['peony', 'saturn_ring', 'chrysanthemum', 'strobe'],
  buildup: ['peony', 'chrysanthemum', 'willow', 'saturn_ring', 'strobe', 'crackle'],
  climax: ['chrysanthemum', 'thousand_flower', 'saturn_ring', 'crackle', 'strobe', 'willow'],
  finale: ['chrysanthemum', 'thousand_flower', 'willow', 'waterfall', 'crackle', 'peony'],
});

function evaluateIntensity(curve, tNorm, act) {
  if (typeof curve === 'function') {
    const v = curve(tNorm, act);
    if (Number.isFinite(v)) return clamp(v, 0.2, 2.0);
  } else if (Array.isArray(curve) && curve.length > 0) {
    const idx = clamp(Math.floor(tNorm * (curve.length - 1)), 0, curve.length - 1);
    const v = curve[idx];
    if (Number.isFinite(v)) return clamp(v, 0.2, 2.0);
  }
  if (act === 'opening') return 0.78;
  if (act === 'buildup') return 0.92;
  if (act === 'climax') return 1.35;
  return 1.75;
}

/**
 * Generates a deterministic four-act fireworks launch sequence for a given seed and duration.
 */
export function createShowSequence(options = {}) {
  const safeOpts = options && typeof options === 'object' ? options : {};
  const seed = safeOpts.seed ?? 20261214;
  const durationS = clamp(Number.isFinite(safeOpts.durationS) ? safeOpts.durationS : 1200, 10, 7200);
  const intensityCurve = safeOpts.intensityCurve ?? null;
  const rand = createMulberry32(seed);

  const events = [];
  let timeS = 0.6;
  let seqId = 0;

  while (timeS < durationS - 0.5) {
    const tNorm = timeS / durationS;
    const act = tNorm < 0.15
      ? 'opening'
      : (tNorm < 0.60 ? 'buildup' : (tNorm < 0.85 ? 'climax' : 'finale'));

    const intensity = evaluateIntensity(intensityCurve, tNorm, act);
    const pool = ACT_SHELL_POOLS[act];
    const salvoCount = act === 'finale'
      ? Math.max(2, Math.round(2 + rand() * 3 * intensity))
      : (act === 'climax' && rand() < 0.45 ? 2 : (act === 'opening' && timeS < 4 ? 2 : 1));

    const sharedColor = COLOR_KEYS[Math.floor(rand() * COLOR_KEYS.length)];

    for (let s = 0; s < salvoCount; s++) {
      const shellType = act === 'finale' && s === 0 && rand() < 0.22
        ? 'waterfall'
        : pool[Math.floor(rand() * pool.length)];

      const colorKey = salvoCount > 1 && rand() < 0.65
        ? sharedColor
        : COLOR_KEYS[Math.floor(rand() * COLOR_KEYS.length)];
      const secondaryColorKey = COLOR_KEYS[(COLOR_KEYS.indexOf(colorKey) + 1 + Math.floor(rand() * (COLOR_KEYS.length - 1))) % COLOR_KEYS.length];

      const spread = JUZIZHOU_LAUNCH_ESTIMATE.spreadRadius;
      const launchOffset = {
        x: (rand() - 0.5) * spread * 1.4,
        z: (rand() - 0.5) * spread * 0.8,
      };
      const launchSpeed = shellType === 'waterfall'
        ? 58 + rand() * 14
        : (66 + rand() * 28 + (act === 'finale' ? 8 : 0));
      const fuseDelayS = shellType === 'waterfall'
        ? 2.2 + rand() * 0.5
        : 2.3 + rand() * 1.0;

      events.push({
        id: `fw-${seqId++}`,
        timeS: Number((timeS + s * 0.14).toFixed(3)),
        act,
        shellType,
        colorKey,
        secondaryColorKey,
        launchOffset,
        azimuthRad: (rand() - 0.5) * 0.34,
        elevationRad: Math.PI * 0.5 - (0.04 + rand() * 0.14),
        launchSpeed,
        fuseDelayS,
        scale: act === 'finale' ? 1.08 + rand() * 0.28 : 0.85 + rand() * 0.32,
        priority: act === 'finale' ? 3 : (act === 'climax' ? 2 : 1),
        hasWhistle: shellType === 'crackle' || shellType === 'strobe' || rand() < 0.22,
      });
    }

    const baseGap = act === 'opening' ? 2.4 : (act === 'buildup' ? 2.0 : (act === 'climax' ? 1.25 : 0.72));
    const jitter = (0.65 + rand() * 0.7) / Math.max(0.5, intensity);
    timeS += Math.max(0.35, baseGap * jitter);
  }

  events.sort((a, b) => a.timeS - b.timeS);
  return events;
}

function generateNoiseData(size, seed = 1337) {
  const rand = createMulberry32(seed);
  const grid = new Float32Array(size * size);
  for (let i = 0; i < grid.length; i++) grid[i] = rand();

  const sampleBilinear = (x, y, freq) => {
    const fx = (x / size) * freq;
    const fy = (y / size) * freq;
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    const tx = fx - ix;
    const ty = fy - iy;
    const x0 = ((ix % freq) + freq) % freq;
    const y0 = ((iy % freq) + freq) % freq;
    const x1 = (x0 + 1) % freq;
    const y1 = (y0 + 1) % freq;
    const v00 = grid[y0 * size + x0];
    const v10 = grid[y0 * size + x1];
    const v01 = grid[y1 * size + x0];
    const v11 = grid[y1 * size + x1];
    const a = v00 + (v10 - v00) * tx;
    const b = v01 + (v11 - v01) * tx;
    return a + (b - a) * ty;
  };

  const rgba = new Uint8Array(size * size * 4);
  const half = size * 0.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - half) / half;
      const dy = (y - half) / half;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const radial = clamp(1 - dist, 0, 1);
      const fbm = sampleBilinear(x, y, 4) * 0.55 + sampleBilinear(x, y, 8) * 0.30 + sampleBilinear(x, y, 16) * 0.15;
      const alpha = clamp(Math.pow(radial, 1.45) * (0.45 + fbm * 0.75), 0, 1);
      const idx = (y * size + x) * 4;
      rgba[idx] = 225;
      rgba[idx + 1] = 228;
      rgba[idx + 2] = 235;
      rgba[idx + 3] = Math.round(alpha * 255);
    }
  }
  return rgba;
}

function createSmokeTexture(createCanvas) {
  const size = 64;
  const rgba = generateNoiseData(size, 4096);
  if (typeof createCanvas === 'function') {
    const canvas = createCanvas(size, size);
    if (canvas && typeof canvas.getContext === 'function') {
      const ctx = canvas.getContext('2d');
      if (ctx && typeof ctx.createImageData === 'function' && typeof ctx.putImageData === 'function') {
        const img = ctx.createImageData(size, size);
        img.data.set(rgba);
        ctx.putImageData(img, 0, 0);
        const tex = new THREE.CanvasTexture(canvas);
        tex.needsUpdate = true;
        return tex;
      }
    }
  }
  const dataTex = new THREE.DataTexture(rgba, size, size, THREE.RGBAFormat);
  dataTex.needsUpdate = true;
  return dataTex;
}

const STAR_VERTEX_SHADER = `
  attribute vec3 instancePos;
  attribute vec3 instanceVel;
  attribute vec3 instanceColor;
  attribute float instanceSize;
  attribute float instanceTrail;
  varying vec2 vUv;
  varying vec3 vColor;

  void main() {
    vUv = uv;
    vColor = instanceColor;
    vec4 mvCenter = modelViewMatrix * vec4(instancePos, 1.0);
    vec3 viewVel = (modelViewMatrix * vec4(instanceVel, 0.0)).xyz;
    float speed2d = length(viewVel.xy);
    vec2 dir = speed2d > 0.001 ? normalize(viewVel.xy) : vec2(0.0, 1.0);
    vec2 right = vec2(dir.y, -dir.x);
    float stretch = instanceSize * (1.0 + clamp(speed2d * 0.045 * instanceTrail, 0.0, 14.0));
    vec2 localOffset = right * (position.x * instanceSize) + dir * (position.y * stretch);
    mvCenter.xy += localOffset;
    gl_Position = projectionMatrix * mvCenter;
  }
`;

const STAR_FRAGMENT_SHADER = `
  varying vec2 vUv;
  varying vec3 vColor;

  void main() {
    vec2 centered = vUv * 2.0 - 1.0;
    float d2 = dot(centered, centered);
    float core = exp(-d2 * 4.2);
    float halo = exp(-d2 * 1.4) * 0.35;
    float alpha = clamp(core + halo, 0.0, 1.0);
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(vColor * (core * 1.15 + halo), alpha);
  }
`;

const SMOKE_VERTEX_SHADER = `
  attribute vec3 instancePos;
  attribute vec3 instanceColor;
  attribute float instanceSize;
  attribute float instanceAlpha;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vUv = uv;
    vColor = instanceColor;
    vAlpha = instanceAlpha;
    vec4 mvCenter = modelViewMatrix * vec4(instancePos, 1.0);
    mvCenter.xy += position.xy * instanceSize;
    gl_Position = projectionMatrix * mvCenter;
  }
`;

const SMOKE_FRAGMENT_SHADER = `
  uniform sampler2D uMap;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec4 tex = texture2D(uMap, vUv);
    float a = tex.a * vAlpha;
    if (a < 0.005) discard;
    gl_FragColor = vec4(vColor * tex.rgb, a);
  }
`;

function resolveLaunchOrigin(launchSite) {
  const def = JUZIZHOU_LAUNCH_ESTIMATE.position;
  if (!launchSite || typeof launchSite !== 'object') {
    return { x: def.x, y: def.y, z: def.z };
  }
  const src = launchSite.position && typeof launchSite.position === 'object' ? launchSite.position : launchSite;
  return {
    x: Number.isFinite(src.x) ? src.x : def.x,
    y: Number.isFinite(src.y) ? src.y : def.y,
    z: Number.isFinite(src.z) ? src.z : def.z,
  };
}

function resolveVec3(input, fallback) {
  if (!input || typeof input !== 'object') return { ...fallback };
  return {
    x: Number.isFinite(input.x) ? input.x : fallback.x,
    y: Number.isFinite(input.y) ? input.y : fallback.y,
    z: Number.isFinite(input.z) ? input.z : fallback.z,
  };
}

/**
 * Pure spark brightness, size, trail, and color-transition profile for ascent, bloom, and willow trails.
 * All outputs are strictly finite and bounded to prevent overexposure or NaN propagation.
 */
export function sampleFireworkSparkProfile(ageNorm, kind = 'normal') {
  const t = typeof ageNorm === 'number' && Number.isFinite(ageNorm)
    ? clamp(ageNorm, 0, 1)
    : 1;
  const normKind = typeof kind === 'string' ? kind.trim().toLowerCase() : 'normal';

  let brightness;
  let sizeScale;
  let trailScale;
  let hotMix;
  let secondaryMix;
  let emberMix;

  if (normKind === 'ascent') {
    brightness = Math.pow(1 - t, 1.35) * 0.95;
    sizeScale = 0.95 - 0.55 * t;
    trailScale = 1.15 - 0.55 * t;
    hotMix = t < 0.25 ? 1 - t / 0.25 : 0;
    secondaryMix = clamp(t * 1.4, 0, 1);
    emberMix = clamp((t - 0.20) / 0.80, 0, 1);
  } else if (normKind === 'chrysanthemum') {
    brightness = t < 0.12
      ? 0.72 + 0.36 * (t / 0.12)
      : 1.08 * Math.pow(clamp(1 - (t - 0.12) / 0.88, 0, 1), 1.45);
    sizeScale = t < 0.15
      ? 0.95 + 0.38 * (t / 0.15)
      : 1.33 - 0.83 * ((t - 0.15) / 0.85);
    trailScale = 1.15 + 0.35 * Math.sin(t * Math.PI);
    hotMix = t < 0.16 ? 1 - t / 0.16 : 0;
    secondaryMix = clamp((t - 0.12) / 0.45, 0, 1);
    emberMix = clamp((t - 0.58) / 0.42, 0, 1);
  } else if (normKind === 'willow') {
    brightness = t < 0.10
      ? 0.68 + 0.32 * (t / 0.10)
      : 1.0 * Math.pow(clamp(1 - (t - 0.10) / 0.90, 0, 1), 0.95);
    sizeScale = 1.12 - 0.67 * Math.pow(t, 0.85);
    trailScale = 1.20 + 0.60 * Math.sin(Math.min(1, t * 1.1) * Math.PI * 0.85);
    hotMix = t < 0.12 ? 1 - t / 0.12 : 0;
    secondaryMix = clamp((t - 0.10) / 0.38, 0, 1);
    emberMix = clamp((t - 0.38) / 0.62, 0, 1);
  } else if (normKind === 'peony') {
    brightness = t < 0.10
      ? 0.70 + 0.35 * (t / 0.10)
      : 1.05 * Math.pow(clamp(1 - (t - 0.10) / 0.90, 0, 1), 1.55);
    sizeScale = t < 0.14
      ? 0.92 + 0.36 * (t / 0.14)
      : 1.28 - 0.83 * ((t - 0.14) / 0.86);
    trailScale = 0.95 - 0.40 * t;
    hotMix = t < 0.14 ? 1 - t / 0.14 : 0;
    secondaryMix = clamp((t - 0.15) / 0.45, 0, 1);
    emberMix = clamp((t - 0.65) / 0.35, 0, 1);
  } else if (normKind === 'saturn_ring') {
    brightness = t < 0.10
      ? 0.70 + 0.32 * (t / 0.10)
      : 1.02 * Math.pow(clamp(1 - (t - 0.10) / 0.90, 0, 1), 1.30);
    sizeScale = 1.10 - 0.60 * t;
    trailScale = 1.05 - 0.30 * t;
    hotMix = t < 0.12 ? 1 - t / 0.12 : 0;
    secondaryMix = clamp((t - 0.18) / 0.45, 0, 1);
    emberMix = clamp((t - 0.66) / 0.34, 0, 1);
  } else if (normKind === 'waterfall') {
    brightness = t < 0.12
      ? 0.65 + 0.32 * (t / 0.12)
      : 0.97 * Math.pow(clamp(1 - (t - 0.12) / 0.88, 0, 1), 1.05);
    sizeScale = 1.05 - 0.55 * t;
    trailScale = 1.35 + 0.35 * (1 - t);
    hotMix = t < 0.12 ? 1 - t / 0.12 : 0;
    secondaryMix = clamp((t - 0.15) / 0.45, 0, 1);
    emberMix = clamp((t - 0.45) / 0.55, 0, 1);
  } else {
    brightness = t < 0.10
      ? 0.65 + 0.35 * (t / 0.10)
      : 1.0 * Math.pow(clamp(1 - (t - 0.10) / 0.90, 0, 1), 1.35);
    sizeScale = 1.10 - 0.62 * t;
    trailScale = 1.0 - 0.35 * t;
    hotMix = t < 0.14 ? 1 - t / 0.14 : 0;
    secondaryMix = clamp((t - 0.16) / 0.48, 0, 1);
    emberMix = clamp((t - 0.70) / 0.30, 0, 1);
  }

  return {
    brightness: clamp(t >= 1 ? 0 : brightness, 0, 1.15),
    sizeScale: clamp(sizeScale, 0.25, 1.45),
    trailScale: clamp(trailScale, 0.35, 1.85),
    hotMix: clamp(hotMix, 0, 1),
    secondaryMix: clamp(secondaryMix, 0, 1),
    emberMix: clamp(t >= 1 ? 1 : emberMix, 0, 1),
  };
}

function computeStarColor(palette, ageNorm, strobeMul, visibilityFactor, out, profileInput = null) {
  const profile = profileInput ?? sampleFireworkSparkProfile(ageNorm, 'normal');
  const primary = palette.primaryRgb ?? palette.rgb;
  const secondary = palette.secondaryRgb ?? primary;
  const ember = palette.emberRgb ?? primary;

  const midR = primary[0] * (1 - profile.secondaryMix) + secondary[0] * profile.secondaryMix;
  const midG = primary[1] * (1 - profile.secondaryMix) + secondary[1] * profile.secondaryMix;
  const midB = primary[2] * (1 - profile.secondaryMix) + secondary[2] * profile.secondaryMix;

  const baseR = midR * (1 - profile.emberMix) + ember[0] * profile.emberMix;
  const baseG = midG * (1 - profile.emberMix) + ember[1] * profile.emberMix;
  const baseB = midB * (1 - profile.emberMix) + ember[2] * profile.emberMix;

  const r = baseR * (1 - profile.hotMix) + 1.0 * profile.hotMix;
  const g = baseG * (1 - profile.hotMix) + 0.98 * profile.hotMix;
  const b = baseB * (1 - profile.hotMix) + 0.93 * profile.hotMix;

  const safePeak = clamp(palette.hdrPeak ?? 3.0, 0.5, 3.8);
  const safeStrobe = clamp(strobeMul, 0, 1.5);
  const hdr = safePeak * profile.brightness * safeStrobe * clamp(visibilityFactor, 0.05, 1.0);
  out[0] = clamp(r * hdr, 0, 4.5);
  out[1] = clamp(g * hdr, 0, 4.5);
  out[2] = clamp(b * hdr, 0, 4.5);
}

/**
 * Creates the Juzizhou fireworks simulation, renderer group, and external event bridge.
 */
export function createJuzizhouFireworks(options = {}) {
  const safeOpts = options && typeof options === 'object' ? options : {};
  const origin = resolveLaunchOrigin(safeOpts.launchSite);
  const waterLevelY = Number.isFinite(safeOpts.waterLevelY) ? safeOpts.waterLevelY : JUZIZHOU_LAUNCH_ESTIMATE.waterLevelY;
  let currentTier = QUALITY_TIERS.includes(safeOpts.quality) ? safeOpts.quality : 'high';
  let reducedMotion = Boolean(safeOpts.reducedMotion);
  let disposed = false;

  const maxCapStars = FIREWORKS_QUALITY_PRESETS.ultra.maxStars;
  const maxCapSmoke = FIREWORKS_QUALITY_PRESETS.ultra.maxSmokePuffs;

  const root = new THREE.Group();
  root.name = 'juzizhou-fireworks';

  const starQuadGeo = new THREE.PlaneGeometry(1, 1);
  const starPosArr = new Float32Array(maxCapStars * 3);
  const starVelArr = new Float32Array(maxCapStars * 3);
  const starColorArr = new Float32Array(maxCapStars * 3);
  const starSizeArr = new Float32Array(maxCapStars);
  const starTrailArr = new Float32Array(maxCapStars);

  const starPosAttr = new THREE.InstancedBufferAttribute(starPosArr, 3);
  const starVelAttr = new THREE.InstancedBufferAttribute(starVelArr, 3);
  const starColorAttr = new THREE.InstancedBufferAttribute(starColorArr, 3);
  const starSizeAttr = new THREE.InstancedBufferAttribute(starSizeArr, 1);
  const starTrailAttr = new THREE.InstancedBufferAttribute(starTrailArr, 1);
  starPosAttr.setUsage(THREE.DynamicDrawUsage);
  starVelAttr.setUsage(THREE.DynamicDrawUsage);
  starColorAttr.setUsage(THREE.DynamicDrawUsage);
  starSizeAttr.setUsage(THREE.DynamicDrawUsage);
  starTrailAttr.setUsage(THREE.DynamicDrawUsage);

  starQuadGeo.setAttribute('instancePos', starPosAttr);
  starQuadGeo.setAttribute('instanceVel', starVelAttr);
  starQuadGeo.setAttribute('instanceColor', starColorAttr);
  starQuadGeo.setAttribute('instanceSize', starSizeAttr);
  starQuadGeo.setAttribute('instanceTrail', starTrailAttr);

  const starMaterial = new THREE.ShaderMaterial({
    vertexShader: STAR_VERTEX_SHADER,
    fragmentShader: STAR_FRAGMENT_SHADER,
    side: THREE.FrontSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const starMesh = new THREE.InstancedMesh(starQuadGeo, starMaterial, maxCapStars);
  starMesh.name = 'juzizhou-fireworks-stars';
  starMesh.frustumCulled = false;
  starMesh.count = 0;
  root.add(starMesh);

  const smokeTexture = createSmokeTexture(safeOpts.createCanvas);
  const smokeGeo = new THREE.PlaneGeometry(1, 1);
  const smokePosArr = new Float32Array(maxCapSmoke * 3);
  const smokeColorArr = new Float32Array(maxCapSmoke * 3);
  const smokeSizeArr = new Float32Array(maxCapSmoke);
  const smokeAlphaArr = new Float32Array(maxCapSmoke);

  const smokePosAttr = new THREE.InstancedBufferAttribute(smokePosArr, 3);
  const smokeColorAttr = new THREE.InstancedBufferAttribute(smokeColorArr, 3);
  const smokeSizeAttr = new THREE.InstancedBufferAttribute(smokeSizeArr, 1);
  const smokeAlphaAttr = new THREE.InstancedBufferAttribute(smokeAlphaArr, 1);
  smokePosAttr.setUsage(THREE.DynamicDrawUsage);
  smokeColorAttr.setUsage(THREE.DynamicDrawUsage);
  smokeSizeAttr.setUsage(THREE.DynamicDrawUsage);
  smokeAlphaAttr.setUsage(THREE.DynamicDrawUsage);

  smokeGeo.setAttribute('instancePos', smokePosAttr);
  smokeGeo.setAttribute('instanceColor', smokeColorAttr);
  smokeGeo.setAttribute('instanceSize', smokeSizeAttr);
  smokeGeo.setAttribute('instanceAlpha', smokeAlphaAttr);

  const smokeMaterial = new THREE.ShaderMaterial({
    uniforms: { uMap: { value: smokeTexture } },
    vertexShader: SMOKE_VERTEX_SHADER,
    fragmentShader: SMOKE_FRAGMENT_SHADER,
    side: THREE.FrontSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });

  const smokeMesh = new THREE.InstancedMesh(smokeGeo, smokeMaterial, maxCapSmoke);
  smokeMesh.name = 'juzizhou-fireworks-smoke';
  smokeMesh.frustumCulled = false;
  smokeMesh.count = 0;
  root.add(smokeMesh);

  const rand = createMulberry32(safeOpts.seed ?? 20261214);
  const activeShells = [];
  const activeStars = [];
  const activeSmoke = [];
  const recentBursts = [];
  const pendingEvents = [];

  const skyFlash = {
    intensity: 0,
    color: new THREE.Color(0, 0, 0),
    decay: 3.6,
  };

  let lastWindowKey = '';
  let showSequence = [];
  let nextEventIdx = 0;
  let simClockS = 0;
  let lastCameraPos = resolveVec3(safeOpts.viewerHint, { x: WENTIAN_ANCHOR.x, y: WENTIAN_ANCHOR.y + 2, z: WENTIAN_ANCHOR.z });
  let lastVisibility = 1.0;

  function preset() {
    return FIREWORKS_QUALITY_PRESETS[currentTier] ?? FIREWORKS_QUALITY_PRESETS.high;
  }

  function pushAudioEvent(type, worldPos, baseGain) {
    const dx = worldPos.x - lastCameraPos.x;
    const dy = worldPos.y - lastCameraPos.y;
    const dz = worldPos.z - lastCameraPos.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const delayS = dist / SPEED_OF_SOUND_MPS;
    const atten = 1 / (1 + dist * 0.0022);
    if (pendingEvents.length >= MAX_PENDING_EVENTS) {
      pendingEvents.splice(0, pendingEvents.length - MAX_PENDING_EVENTS + 1);
    }
    pendingEvents.push({
      type,
      at: simClockS,
      delayS: Number(delayS.toFixed(4)),
      gain: Number(clamp(baseGain * atten, 0.02, 1.0).toFixed(4)),
      position: { x: worldPos.x, y: worldPos.y, z: worldPos.z },
    });
  }

  function spawnStar(params) {
    const cap = preset().maxStars;
    if (activeStars.length >= cap) {
      let dropIdx = -1;
      let lowestPriority = params.priority ?? 1;
      for (let i = 0; i < activeStars.length; i++) {
        if (activeStars[i].priority < lowestPriority) {
          lowestPriority = activeStars[i].priority;
          dropIdx = i;
          break;
        }
      }
      if (dropIdx >= 0) {
        activeStars.splice(dropIdx, 1);
      } else {
        return;
      }
    }
    activeStars.push(params);
  }

  function spawnSmokePuff(pos, baseRadius) {
    const cap = preset().maxSmokePuffs;
    if (activeSmoke.length >= cap) {
      activeSmoke.shift();
    }
    activeSmoke.push({
      x: pos.x + (rand() - 0.5) * 6,
      y: pos.y + (rand() - 0.5) * 4,
      z: pos.z + (rand() - 0.5) * 6,
      vx: (rand() - 0.5) * 1.6,
      vy: 1.2 + rand() * 1.5,
      vz: (rand() - 0.5) * 1.6,
      age: 0,
      life: 7.5 + rand() * 5.0,
      size: baseRadius * (0.75 + rand() * 0.6),
      maxAlpha: 0.24 + rand() * 0.14,
    });
  }

  const CURATED_BY_SHELL = Object.freeze({
    chrysanthemum: JUZIZHOU_FIREWORK_PALETTES.changsha_warm_gold_chrysanthemum,
    peony: JUZIZHOU_FIREWORK_PALETTES.xiangjiang_vermilion_peony,
    saturn_ring: JUZIZHOU_FIREWORK_PALETTES.guojin_purple_gold_ring,
    willow: JUZIZHOU_FIREWORK_PALETTES.emerald_willow,
  });

  function detonateShell(shell) {
    const spec = SHELL_TYPES[shell.shellType] ?? SHELL_TYPES.peony;
    const curatedPalette = CURATED_BY_SHELL[shell.shellType] ?? null;
    const useCurated = curatedPalette !== null && (!shell.isSubShell || rand() < 0.5);
    const palette = useCurated
      ? curatedPalette
      : (METAL_SALT_PALETTES[shell.colorKey] ?? METAL_SALT_PALETTES.strontium_red);
    const secPalette = METAL_SALT_PALETTES[shell.secondaryColorKey] ?? palette;
    const q = preset();
    const count = Math.max(8, Math.round(spec.starCount * q.starScale * (shell.isSubShell ? 0.35 : 1.0)));
    const trailMul = q.enableTrails ? spec.trailScale : 0.25;

    const ringNormal = new THREE.Vector3(rand() - 0.5, 0.35 + rand() * 0.85, rand() - 0.5).normalize();
    const tangentA = new THREE.Vector3(1, 0, 0);
    if (Math.abs(ringNormal.dot(tangentA)) > 0.9) tangentA.set(0, 0, 1);
    tangentA.crossVectors(ringNormal, tangentA).normalize();
    const tangentB = new THREE.Vector3().crossVectors(ringNormal, tangentA).normalize();

    const isMultiLayerChrysanthemum = shell.shellType === 'chrysanthemum' && !shell.isSubShell;
    const outerLayerCount = isMultiLayerChrysanthemum ? Math.round(count * 0.68) : count;

    for (let i = 0; i < count; i++) {
      let dirX = 0;
      let dirY = 0;
      let dirZ = 0;
      if (shell.shellType === 'saturn_ring' && i < count * 0.72) {
        const angle = (i / (count * 0.72)) * Math.PI * 2 + (rand() - 0.5) * 0.08;
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        dirX = tangentA.x * c + tangentB.x * s;
        dirY = tangentA.y * c + tangentB.y * s;
        dirZ = tangentA.z * c + tangentB.z * s;
      } else if (shell.shellType === 'waterfall') {
        dirX = (rand() - 0.5) * 1.6;
        dirY = (rand() - 0.7) * 0.35;
        dirZ = (rand() - 0.5) * 0.9;
      } else {
        const u = rand() * 2 - 1;
        const phi = rand() * Math.PI * 2;
        const r = Math.sqrt(Math.max(0, 1 - u * u));
        dirX = r * Math.cos(phi);
        dirY = u;
        dirZ = r * Math.sin(phi);
      }

      const isInnerChrysanthemum = isMultiLayerChrysanthemum && i >= outerLayerCount;
      const layerSpeedScale = isInnerChrysanthemum ? 0.58 : 1.0;
      const speed = (spec.speedMin + rand() * (spec.speedMax - spec.speedMin)) * shell.scale * (shell.isSubShell ? 0.58 : 1.0) * layerSpeedScale;
      const starPalette = shell.shellType === 'saturn_ring' && i >= count * 0.72
        ? secPalette
        : (isInnerChrysanthemum ? secPalette : palette);

      spawnStar({
        x: shell.x,
        y: shell.y,
        z: shell.z,
        vx: shell.vx * 0.25 + dirX * speed,
        vy: shell.vy * 0.25 + dirY * speed,
        vz: shell.vz * 0.25 + dirZ * speed,
        age: 0,
        life: (spec.lifeMin + rand() * (spec.lifeMax - spec.lifeMin)) * (isInnerChrysanthemum ? 0.82 : 1.0),
        drag: spec.drag,
        gravityScale: spec.gravityScale,
        size: spec.size * shell.scale * (isInnerChrysanthemum ? 0.88 : 1.0),
        trail: trailMul,
        palette: starPalette,
        kind: shell.shellType,
        mode: shell.shellType === 'strobe' ? 'strobe' : (shell.shellType === 'crackle' ? 'crackle' : 'normal'),
        phase: rand() * Math.PI * 2,
        crackleDone: false,
        priority: shell.priority,
      });
    }

    if (shell.shellType === 'thousand_flower' && !shell.isSubShell && q.enableSecondary) {
      const subCount = spec.subShellCount ?? 8;
      for (let k = 0; k < subCount; k++) {
        const u = rand() * 2 - 1;
        const phi = (k / subCount) * Math.PI * 2 + rand() * 0.3;
        const r = Math.sqrt(Math.max(0, 1 - u * u));
        const subSpeed = 26 + rand() * 14;
        activeShells.push({
          x: shell.x,
          y: shell.y,
          z: shell.z,
          vx: r * Math.cos(phi) * subSpeed,
          vy: u * subSpeed + 6,
          vz: r * Math.sin(phi) * subSpeed,
          age: 0,
          fuseDelayS: 0.42 + rand() * 0.28,
          shellType: 'peony',
          colorKey: k % 2 === 0 ? shell.colorKey : shell.secondaryColorKey,
          secondaryColorKey: shell.colorKey,
          scale: shell.scale * 0.68,
          priority: shell.priority,
          isSubShell: true,
        });
      }
    }

    spawnSmokePuff(shell, 18 * shell.scale);
    if (!shell.isSubShell) {
      spawnSmokePuff(shell, 24 * shell.scale);
    }

    const flashBoost = (shell.isSubShell ? 0.35 : 0.95) * shell.scale * (reducedMotion ? 0.45 : 1.0) * lastVisibility;
    skyFlash.intensity = Math.min(2.8, skyFlash.intensity + flashBoost);
    skyFlash.color.setRGB(palette.rgb[0], palette.rgb[1], palette.rgb[2]);

    recentBursts.unshift({
      position: { x: shell.x, y: shell.y, z: shell.z },
      mirrorPosition: { x: shell.x, y: 2 * waterLevelY - shell.y, z: shell.z },
      color: { r: palette.rgb[0], g: palette.rgb[1], b: palette.rgb[2] },
      intensity: flashBoost,
      ageS: 0,
    });
    if (recentBursts.length > 8) recentBursts.length = 8;

    pushAudioEvent('boom', shell, shell.isSubShell ? 0.45 : 0.92);
  }

  function launchFromEvent(ev) {
    const startX = origin.x + ev.launchOffset.x;
    const startY = origin.y;
    const startZ = origin.z + ev.launchOffset.z;
    const horiz = Math.cos(ev.elevationRad) * ev.launchSpeed;
    const vx = Math.sin(ev.azimuthRad) * horiz;
    const vy = Math.sin(ev.elevationRad) * ev.launchSpeed;
    const vz = Math.cos(ev.azimuthRad) * horiz;

    activeShells.push({
      x: startX,
      y: startY,
      z: startZ,
      vx,
      vy,
      vz,
      age: 0,
      fuseDelayS: ev.fuseDelayS,
      shellType: ev.shellType,
      colorKey: ev.colorKey,
      secondaryColorKey: ev.secondaryColorKey,
      scale: ev.scale,
      priority: ev.priority,
      isSubShell: false,
      tailAccum: 0,
    });

    if (ev.hasWhistle) {
      pushAudioEvent('whistle', { x: startX, y: startY, z: startZ }, 0.55);
    }
  }

  function stepSimulation(dt, windVec) {
    for (let i = activeShells.length - 1; i >= 0; i--) {
      const sh = activeShells[i];
      sh.age += dt;
      const rx = sh.vx - windVec.x;
      const ry = sh.vy - windVec.y;
      const rz = sh.vz - windVec.z;
      const speed = Math.sqrt(rx * rx + ry * ry + rz * rz);
      const dragK = 0.0045;
      sh.vx += (-dragK * speed * rx) * dt;
      sh.vy += (-GRAVITY_MPS2 - dragK * speed * ry) * dt;
      sh.vz += (-dragK * speed * rz) * dt;
      sh.x += sh.vx * dt;
      sh.y += sh.vy * dt;
      sh.z += sh.vz * dt;

      if (!sh.isSubShell) {
        sh.tailAccum = (sh.tailAccum ?? 0) + dt;
        if (sh.tailAccum >= 0.045) {
          sh.tailAccum = 0;
          spawnStar({
            x: sh.x,
            y: sh.y,
            z: sh.z,
            vx: (rand() - 0.5) * 2.5 - sh.vx * 0.08,
            vy: (rand() - 0.5) * 2.5 - sh.vy * 0.08,
            vz: (rand() - 0.5) * 2.5 - sh.vz * 0.08,
            age: 0,
            life: 0.35 + rand() * 0.2,
            drag: 0.06,
            gravityScale: 0.4,
            size: 0.75,
            trail: 0.8,
            palette: METAL_SALT_PALETTES.sodium_yellow,
            kind: 'ascent',
            mode: 'normal',
            phase: 0,
            crackleDone: true,
            priority: 0,
          });
        }
      }

      if (sh.age >= sh.fuseDelayS) {
        activeShells.splice(i, 1);
        detonateShell(sh);
      }
    }

    for (let i = activeStars.length - 1; i >= 0; i--) {
      const st = activeStars[i];
      st.age += dt;
      if (st.age >= st.life) {
        activeStars.splice(i, 1);
        continue;
      }
      const rx = st.vx - windVec.x;
      const ry = st.vy - windVec.y;
      const rz = st.vz - windVec.z;
      const speed = Math.sqrt(rx * rx + ry * ry + rz * rz);
      st.vx += (-st.drag * speed * rx) * dt;
      st.vy += (-GRAVITY_MPS2 * st.gravityScale - st.drag * speed * ry) * dt;
      st.vz += (-st.drag * speed * rz) * dt;
      st.x += st.vx * dt;
      st.y += st.vy * dt;
      st.z += st.vz * dt;

      if (st.mode === 'crackle' && !st.crackleDone && st.age / st.life >= 0.76) {
        st.crackleDone = true;
        if (rand() < 0.14) {
          pushAudioEvent('crackle', st, 0.35);
        }
      }
    }

    for (let i = activeSmoke.length - 1; i >= 0; i--) {
      const sm = activeSmoke[i];
      sm.age += dt;
      if (sm.age >= sm.life) {
        activeSmoke.splice(i, 1);
        continue;
      }
      sm.x += (sm.vx + windVec.x * 0.65) * dt;
      sm.y += (sm.vy + windVec.y * 0.25) * dt;
      sm.z += (sm.vz + windVec.z * 0.65) * dt;
      sm.size += 3.2 * dt;
    }

    for (let i = recentBursts.length - 1; i >= 0; i--) {
      recentBursts[i].ageS += dt;
      recentBursts[i].intensity *= Math.exp(-2.8 * dt);
      if (recentBursts[i].ageS > 2.0 || recentBursts[i].intensity < 0.01) {
        recentBursts.splice(i, 1);
      }
    }

    skyFlash.intensity *= Math.exp(-skyFlash.decay * dt);
    if (skyFlash.intensity < 0.002) skyFlash.intensity = 0;
  }

  function syncInstanceBuffers() {
    const tmpRgb = [0, 0, 0];
    const starCount = Math.min(activeStars.length, maxCapStars);
    for (let i = 0; i < starCount; i++) {
      const st = activeStars[i];
      const i3 = i * 3;
      starPosArr[i3] = st.x;
      starPosArr[i3 + 1] = st.y;
      starPosArr[i3 + 2] = st.z;
      starVelArr[i3] = st.vx;
      starVelArr[i3 + 1] = st.vy;
      starVelArr[i3 + 2] = st.vz;
      const ageNorm = st.life > 0 ? clamp(st.age / st.life, 0, 1) : 1;
      const profile = sampleFireworkSparkProfile(ageNorm, st.kind ?? 'normal');
      starSizeArr[i] = clamp(st.size * profile.sizeScale, 0.05, 6.0);
      starTrailArr[i] = clamp(st.trail * profile.trailScale, 0.05, 6.0);

      let strobeMul = 1.0;
      if (!reducedMotion && st.mode === 'strobe') {
        strobeMul = Math.sin(st.age * 28 + st.phase) > 0 ? 1.35 : 0.12;
      } else if (!reducedMotion && st.mode === 'crackle' && ageNorm > 0.72) {
        strobeMul = Math.sin(st.age * 48 + st.phase) > 0.2 ? 1.45 : 0.2;
      }
      computeStarColor(st.palette, ageNorm, strobeMul, lastVisibility, tmpRgb, profile);
      starColorArr[i3] = tmpRgb[0];
      starColorArr[i3 + 1] = tmpRgb[1];
      starColorArr[i3 + 2] = tmpRgb[2];
    }
    starMesh.count = starCount;
    starPosAttr.needsUpdate = true;
    starVelAttr.needsUpdate = true;
    starColorAttr.needsUpdate = true;
    starSizeAttr.needsUpdate = true;
    starTrailAttr.needsUpdate = true;

    const smokeCount = Math.min(activeSmoke.length, maxCapSmoke);
    for (let i = 0; i < smokeCount; i++) {
      const sm = activeSmoke[i];
      const i3 = i * 3;
      smokePosArr[i3] = sm.x;
      smokePosArr[i3 + 1] = sm.y;
      smokePosArr[i3 + 2] = sm.z;
      smokeSizeArr[i] = sm.size;

      const t = sm.age / sm.life;
      const env = t < 0.12 ? t / 0.12 : 1 - (t - 0.12) / 0.88;
      smokeAlphaArr[i] = clamp(sm.maxAlpha * env * lastVisibility, 0, 0.5);

      let lr = 0.12;
      let lg = 0.13;
      let lb = 0.16;
      for (let b = 0; b < recentBursts.length; b++) {
        const burst = recentBursts[b];
        const dx = sm.x - burst.position.x;
        const dy = sm.y - burst.position.y;
        const dz = sm.z - burst.position.z;
        const dist2 = dx * dx + dy * dy + dz * dz;
        const falloff = burst.intensity / (1 + dist2 * 0.0012);
        lr += burst.color.r * falloff;
        lg += burst.color.g * falloff;
        lb += burst.color.b * falloff;
      }
      smokeColorArr[i3] = clamp(lr, 0, 1.5);
      smokeColorArr[i3 + 1] = clamp(lg, 0, 1.5);
      smokeColorArr[i3 + 2] = clamp(lb, 0, 1.5);
    }
    smokeMesh.count = smokeCount;
    smokePosAttr.needsUpdate = true;
    smokeColorAttr.needsUpdate = true;
    smokeSizeAttr.needsUpdate = true;
    smokeAlphaAttr.needsUpdate = true;
  }

  function update(dt, ctx = {}) {
    if (disposed) return;
    if (!Number.isFinite(dt) || dt <= 0) return;
    const rawDt = Math.min(dt, MAX_FRAME_DT);
    const safeCtx = ctx && typeof ctx === 'object' ? ctx : {};

    if (safeCtx.cameraPosition) {
      lastCameraPos = resolveVec3(safeCtx.cameraPosition, lastCameraPos);
    }
    const windVec = resolveVec3(safeCtx.wind, { x: 2.2, y: 0.0, z: 0.8 });

    if (safeCtx.weather === 'rain') {
      activeShells.length = 0;
      lastVisibility = 0;
    }

    if (safeCtx.date !== undefined) {
      const win = resolveFireworksWindow(safeCtx.date, {
        schedule: safeOpts.schedule,
        overrides: safeOpts.overrides,
        weather: safeCtx.weather,
      });
      lastVisibility = win.visibilityFactor;
      if (win.cancelledReason === 'weather-rain') {
        activeShells.length = 0;
      } else if (win.active && win.startsAt && win.endsAt) {
        const key = `${win.startsAt.toISOString()}_${win.ruleId ?? ''}`;
        if (key !== lastWindowKey) {
          lastWindowKey = key;
          const durationS = (win.endsAt.getTime() - win.startsAt.getTime()) / 1000;
          showSequence = createShowSequence({ seed: key, durationS });
          nextEventIdx = 0;
        }
        const elapsedS = (toValidDate(safeCtx.date).getTime() - win.startsAt.getTime()) / 1000;
        while (nextEventIdx < showSequence.length && showSequence[nextEventIdx].timeS <= elapsedS) {
          if (elapsedS - showSequence[nextEventIdx].timeS <= 1.5) {
            launchFromEvent(showSequence[nextEventIdx]);
          }
          nextEventIdx++;
        }
      }
    }

    simClockS += rawDt;
    let remaining = rawDt;
    while (remaining > 1e-6) {
      const step = Math.min(remaining, MAX_SUBSTEP_DT);
      stepSimulation(step, windVec);
      remaining -= step;
    }

    syncInstanceBuffers();
  }

  function setQuality(tier) {
    if (typeof tier === 'string' && QUALITY_TIERS.includes(tier)) {
      currentTier = tier;
      const capStars = preset().maxStars;
      const capSmoke = preset().maxSmokePuffs;
      if (activeStars.length > capStars) activeStars.length = capStars;
      if (activeSmoke.length > capSmoke) activeSmoke.length = capSmoke;
      syncInstanceBuffers();
    }
  }

  function setReducedMotion(enabled) {
    reducedMotion = Boolean(enabled);
  }

  function getSkyFlash() {
    return {
      intensity: skyFlash.intensity,
      color: skyFlash.color.clone(),
      decay: skyFlash.decay,
    };
  }

  function getReflectionHints() {
    return {
      waterLevelY,
      bursts: recentBursts.map(b => ({
        position: { ...b.position },
        mirrorPosition: { ...b.mirrorPosition },
        color: { ...b.color },
        intensity: Number(b.intensity.toFixed(4)),
      })),
    };
  }

  function drainEvents() {
    if (pendingEvents.length === 0) return [];
    const out = pendingEvents.slice();
    pendingEvents.length = 0;
    return out;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    activeShells.length = 0;
    activeStars.length = 0;
    activeSmoke.length = 0;
    recentBursts.length = 0;
    pendingEvents.length = 0;
    skyFlash.intensity = 0;
    skyFlash.color.setRGB(0, 0, 0);
    lastWindowKey = '';
    showSequence = [];
    nextEventIdx = 0;
    starMesh.count = 0;
    smokeMesh.count = 0;
    starMesh.dispose();
    smokeMesh.dispose();
    starQuadGeo.dispose();
    starMaterial.dispose();
    smokeGeo.dispose();
    smokeMaterial.dispose();
    smokeTexture.dispose();
    root.clear();
  }

  return {
    root,
    update,
    setQuality,
    setReducedMotion,
    getSkyFlash,
    getReflectionHints,
    drainEvents,
    dispose,
  };
}
