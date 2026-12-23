import * as THREE from 'three';
import { QUALITY_TIERS } from './quality-governor.mjs';

const DEG_TO_RAD = Math.PI / 180;
const MS_PER_DAY = 86_400_000;
const SPEED_OF_SOUND_MPS = 343;
const FALLBACK_UTC_MS = Date.UTC(2026, 0, 1, 0, 0, 0);
const MEAN_SOLAR_RATE_DEG_PER_DAY = 360 / 365.24219;

const clamp = (v, min, max) => (v < min ? min : v > max ? max : v);
const clamp01 = (v) => (v <= 0 ? 0 : v >= 1 ? 1 : v);
const finiteOr = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep01 = (t) => {
  const k = clamp01(t);
  return k * k * (3 - 2 * k);
};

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

function normalizeAngle360(deg) {
  const mod = deg % 360;
  return mod < 0 ? mod + 360 : mod;
}

function wrapAngleDiff180(a, b) {
  return ((a - b + 540) % 360 + 360) % 360 - 180;
}

const MAX_SAFE_DATE_MS = 8.6e15;

function resolveTimestampMs(date) {
  if (date instanceof Date) {
    const t = date.getTime();
    return Number.isFinite(t) && Math.abs(t) <= MAX_SAFE_DATE_MS ? t : FALLBACK_UTC_MS;
  }
  if (typeof date === 'number' && Number.isFinite(date) && Math.abs(date) <= MAX_SAFE_DATE_MS) {
    return date;
  }
  if (typeof date === 'string' && date.trim().length > 0) {
    const parsed = Date.parse(date);
    if (Number.isFinite(parsed) && Math.abs(parsed) <= MAX_SAFE_DATE_MS) return parsed;
  }
  return FALLBACK_UTC_MS;
}

/**
 * Meeus (Astronomical Algorithms, Ch. 25) low-precision apparent solar longitude in degrees [0, 360).
 */
export function computeApparentSolarLongitude(utcMs) {
  const ms = finiteOr(utcMs, FALLBACK_UTC_MS);
  const jd = ms / MS_PER_DAY + 2440587.5;
  const t = (jd - 2451545.0) / 36525.0;
  const t2 = t * t;

  const l0 = 280.46646 + 36000.76983 * t + 0.0003032 * t2;
  const mDeg = 357.52911 + 35999.05029 * t - 0.0001537 * t2;
  const mRad = mDeg * DEG_TO_RAD;

  const c =
    (1.914602 - 0.004817 * t - 0.000014 * t2) * Math.sin(mRad) +
    (0.019993 - 0.000101 * t) * Math.sin(2 * mRad) +
    0.000289 * Math.sin(3 * mRad);

  const trueLong = l0 + c;
  const omega = (125.04 - 1934.136 * t) * DEG_TO_RAD;
  const apparentLong = trueLong - 0.00569 - 0.00478 * Math.sin(omega);
  return normalizeAngle360(apparentLong);
}

function solveSolarLongitudeTime(approxMs, targetDeg) {
  let tMs = approxMs;
  const epsMs = 60_000;
  for (let i = 0; i < 6; i++) {
    const lam = computeApparentSolarLongitude(tMs);
    const err = wrapAngleDiff180(lam, targetDeg);
    if (Math.abs(err) < 1e-7) break;
    const lamPlus = computeApparentSolarLongitude(tMs + epsMs);
    const lamMinus = computeApparentSolarLongitude(tMs - epsMs);
    const dLamPerMs = wrapAngleDiff180(lamPlus, lamMinus) / (2 * epsMs);
    const slope = Math.abs(dLamPerMs) > 1e-12 ? dLamPerMs : MEAN_SOLAR_RATE_DEG_PER_DAY / MS_PER_DAY;
    tMs -= err / slope;
  }
  return tMs;
}

export const SOLAR_TERMS = Object.freeze([
  { index: 0, key: 'lichun', longitudeDeg: 315, nameZh: '立春', nameEn: 'Start of Spring' },
  { index: 1, key: 'yushui', longitudeDeg: 330, nameZh: '雨水', nameEn: 'Rain Water' },
  { index: 2, key: 'jingzhe', longitudeDeg: 345, nameZh: '惊蛰', nameEn: 'Awakening of Insects' },
  { index: 3, key: 'chunfen', longitudeDeg: 0, nameZh: '春分', nameEn: 'Spring Equinox' },
  { index: 4, key: 'qingming', longitudeDeg: 15, nameZh: '清明', nameEn: 'Pure Brightness' },
  { index: 5, key: 'guyu', longitudeDeg: 30, nameZh: '谷雨', nameEn: 'Grain Rain' },
  { index: 6, key: 'lixia', longitudeDeg: 45, nameZh: '立夏', nameEn: 'Start of Summer' },
  { index: 7, key: 'xiaoman', longitudeDeg: 60, nameZh: '小满', nameEn: 'Grain Buds' },
  { index: 8, key: 'mangzhong', longitudeDeg: 75, nameZh: '芒种', nameEn: 'Grain in Ear' },
  { index: 9, key: 'xiazhi', longitudeDeg: 90, nameZh: '夏至', nameEn: 'Summer Solstice' },
  { index: 10, key: 'xiaoshu', longitudeDeg: 105, nameZh: '小暑', nameEn: 'Minor Heat' },
  { index: 11, key: 'dashu', longitudeDeg: 120, nameZh: '大暑', nameEn: 'Major Heat' },
  { index: 12, key: 'liqiu', longitudeDeg: 135, nameZh: '立秋', nameEn: 'Start of Autumn' },
  { index: 13, key: 'chushu', longitudeDeg: 150, nameZh: '处暑', nameEn: 'End of Heat' },
  { index: 14, key: 'bailu', longitudeDeg: 165, nameZh: '白露', nameEn: 'White Dew' },
  { index: 15, key: 'qiufen', longitudeDeg: 180, nameZh: '秋分', nameEn: 'Autumn Equinox' },
  { index: 16, key: 'hanlu', longitudeDeg: 195, nameZh: '寒露', nameEn: 'Cold Dew' },
  { index: 17, key: 'shuangjiang', longitudeDeg: 210, nameZh: '霜降', nameEn: 'Frost\'s Descent' },
  { index: 18, key: 'lidong', longitudeDeg: 225, nameZh: '立冬', nameEn: 'Start of Winter' },
  { index: 19, key: 'xiaoxue', longitudeDeg: 240, nameZh: '小雪', nameEn: 'Minor Snow' },
  { index: 20, key: 'daxue', longitudeDeg: 255, nameZh: '大雪', nameEn: 'Major Snow' },
  { index: 21, key: 'dongzhi', longitudeDeg: 270, nameZh: '冬至', nameEn: 'Winter Solstice' },
  { index: 22, key: 'xiaohan', longitudeDeg: 285, nameZh: '小寒', nameEn: 'Minor Cold' },
  { index: 23, key: 'dahan', longitudeDeg: 300, nameZh: '大寒', nameEn: 'Major Cold' },
]);

/**
 * Computes the current 24-solar-term state for any date using Meeus apparent solar longitude.
 */
export function computeSolarTerm(date) {
  const tMs = resolveTimestampMs(date);
  const lambda = computeApparentSolarLongitude(tMs);
  const shifted = normalizeAngle360(lambda - 315);
  let index = Math.floor(shifted / 15) % 24;
  if (index < 0) index += 24;

  let term = SOLAR_TERMS[index];
  let nextTerm = SOLAR_TERMS[(index + 1) % 24];

  const diffFromStart = wrapAngleDiff180(lambda, term.longitudeDeg);
  let startsAtMs = solveSolarLongitudeTime(tMs - (diffFromStart / MEAN_SOLAR_RATE_DEG_PER_DAY) * MS_PER_DAY, term.longitudeDeg);

  // Guard boundary rounding right around exact transition instants
  if (tMs < startsAtMs - 1) {
    index = (index + 23) % 24;
    term = SOLAR_TERMS[index];
    nextTerm = SOLAR_TERMS[(index + 1) % 24];
    const prevDiff = wrapAngleDiff180(lambda, term.longitudeDeg);
    startsAtMs = solveSolarLongitudeTime(tMs - (prevDiff / MEAN_SOLAR_RATE_DEG_PER_DAY) * MS_PER_DAY, term.longitudeDeg);
  }

  let nextAtMs = solveSolarLongitudeTime(startsAtMs + 15.2 * MS_PER_DAY, nextTerm.longitudeDeg);
  if (tMs >= nextAtMs) {
    index = (index + 1) % 24;
    term = SOLAR_TERMS[index];
    nextTerm = SOLAR_TERMS[(index + 1) % 24];
    startsAtMs = nextAtMs;
    nextAtMs = solveSolarLongitudeTime(startsAtMs + 15.2 * MS_PER_DAY, nextTerm.longitudeDeg);
  }

  const spanMs = Math.max(1, nextAtMs - startsAtMs);
  const progress = clamp01((tMs - startsAtMs) / spanMs);

  return {
    index: term.index,
    key: term.key,
    nameZh: term.nameZh,
    nameEn: term.nameEn,
    startsAt: new Date(startsAtMs),
    nextAt: new Date(nextAtMs),
    progress,
  };
}

/**
 * Changsha local phenology records with explicit data provenance.
 */
export const PHENOLOGY = Object.freeze([
  Object.freeze({
    id: 'camphor-spring-shedding',
    species: 'camphor',
    titleKey: 'phenology.camphorSpringShedding',
    termRange: Object.freeze([3, 5]), // 春分 -> 谷雨 (late Mar to late Apr)
    provenance: 'authored-local',
    sourceUrl: null,
    note: '长沙城区香樟为常绿树种，但在春分至谷雨抽新芽期集中脱落老叶，常见红黄老叶铺满人行道（反直觉春季落叶）。待对照长沙市园林局物候观测台账核实峰值周次。',
  }),
  Object.freeze({
    id: 'meiyu-plum-rain',
    species: 'weather',
    titleKey: 'phenology.meiyuSeason',
    termRange: Object.freeze([8, 9]), // 芒种 -> 夏至 (early Jun to early Jul)
    provenance: 'authored-local',
    sourceUrl: null,
    note: '湘江流域芒种至夏至梅雨期，连阴雨与闷湿雾气偏多，远景对流云系抬升并伴随持续低云雨幡。待对照湖南省气候中心历年入梅/出梅统计核实。',
  }),
  Object.freeze({
    id: 'midsummer-convection',
    species: 'weather',
    titleKey: 'phenology.midsummerConvection',
    termRange: Object.freeze([10, 12]), // 小暑 -> 立秋 (Jul to mid Aug)
    provenance: 'authored-local',
    sourceUrl: null,
    note: '盛夏午后强热力对流多发期，14:00-19:00 城郊及湘江对岸地平线常出现孤立积雨云单体、云内闪与短时阵风。待对照长沙站逐小时雷暴日数统计核实。',
  }),
  Object.freeze({
    id: 'osmanthus-autumn-bloom',
    species: 'osmanthus',
    titleKey: 'phenology.osmanthusBloom',
    termRange: Object.freeze([15, 16]), // 秋分 -> 寒露 (late Sep to mid Oct)
    provenance: 'authored-local',
    sourceUrl: null,
    note: '长沙街头与校园金桂、银桂在秋分至寒露集中开放并随秋风飘落细碎花瓣，常受“秋老虎”回暖影响出现头茬与二茬花期。待对照本地园林物候记录核实。',
  }),
  Object.freeze({
    id: 'sycamore-ginkgo-gold',
    species: 'ginkgo',
    titleKey: 'phenology.sycamoreGinkgoGold',
    termRange: Object.freeze([17, 19]), // 霜降 -> 小雪 (late Oct to late Nov)
    provenance: 'authored-local',
    sourceUrl: null,
    note: '霜降至小雪期间长沙行道树法国梧桐转焦黄落叶，银杏林呈明快金黄色并成片飘落扇形叶。待对照城区行道树秋色指数核实。',
  }),
  Object.freeze({
    id: 'yuelu-maple-crimson',
    species: 'maple',
    titleKey: 'phenology.yueluMapleCrimson',
    termRange: Object.freeze([18, 20]), // 立冬 -> 大雪 (Nov to mid Dec)
    provenance: 'authored-local',
    sourceUrl: null,
    note: '岳麓山爱晚亭一带枫香林于立冬前后开始转红，小雪至大雪进入红叶盛期，其余季节保持亚热带常绿或青绿叶冠。待对照岳麓山林区红叶物候监测核实。',
  }),
  Object.freeze({
    id: 'winter-sleet-chill',
    species: 'weather',
    titleKey: 'phenology.winterSleet',
    termRange: Object.freeze([21, 2]), // 冬至 -> 惊蛰 (late Dec to Feb)
    provenance: 'estimated',
    sourceUrl: null,
    note: '长沙冬季湿冷，冬至前后至立春偶发雨夹雪或冻雨过程，树冠色泽偏暗灰绿，落叶速率回落、远景雷暴概率极低。待对照冬季降雪/冻雨气候均值核实。',
  }),
]);

// 24 solar-term ecological keyframes (strictly aligned with SOLAR_TERMS 0..23)
// Colors use low-saturation subtropical palettes (0xRRGGBB).
const TERM_ECOLOGY = Object.freeze([
  // 0: 立春
  { camphor: 0x45663e, maple: 0x5c5e44, ginkgo: 0x6b6a4e, osmanthus: 0x476640, sycamore: 0x6f684e, fallRate: 0.14, petalKind: 'none', stormPropensity: 0.08 },
  // 1: 雨水
  { camphor: 0x4c6f42, maple: 0x5a6845, ginkgo: 0x68724b, osmanthus: 0x4a6b42, sycamore: 0x6c704c, fallRate: 0.16, petalKind: 'none', stormPropensity: 0.14 },
  // 2: 惊蛰
  { camphor: 0x587a47, maple: 0x5c7447, ginkgo: 0x6a7c4b, osmanthus: 0x527446, sycamore: 0x6e7b4d, fallRate: 0.24, petalKind: 'camphor-leaf', stormPropensity: 0.24 },
  // 3: 春分 (香樟开始大规模换叶)
  { camphor: 0x7a8a4b, maple: 0x5d7c49, ginkgo: 0x70844c, osmanthus: 0x577948, sycamore: 0x6c804e, fallRate: 0.72, petalKind: 'camphor-leaf', stormPropensity: 0.30 },
  // 4: 清明 (香樟春季换叶高峰，红黄老叶铺地)
  { camphor: 0x8d8249, maple: 0x5a7f48, ginkgo: 0x6e884b, osmanthus: 0x597d49, sycamore: 0x6a844f, fallRate: 0.92, petalKind: 'camphor-leaf', stormPropensity: 0.36 },
  // 5: 谷雨 (香樟新叶成林，换叶渐收)
  { camphor: 0x69884a, maple: 0x567c46, ginkgo: 0x648349, osmanthus: 0x547a47, sycamore: 0x64814c, fallRate: 0.56, petalKind: 'camphor-leaf', stormPropensity: 0.42 },
  // 6: 立夏
  { camphor: 0x527742, maple: 0x4f7642, ginkgo: 0x597c45, osmanthus: 0x4d7343, sycamore: 0x597a46, fallRate: 0.14, petalKind: 'none', stormPropensity: 0.45 },
  // 7: 小满
  { camphor: 0x496f3d, maple: 0x4b703f, ginkgo: 0x537542, osmanthus: 0x486e3f, sycamore: 0x527343, fallRate: 0.10, petalKind: 'none', stormPropensity: 0.48 },
  // 8: 芒种 (梅雨期)
  { camphor: 0x446a3a, maple: 0x486c3d, ginkgo: 0x4f7140, osmanthus: 0x456a3d, sycamore: 0x4e6f41, fallRate: 0.08, petalKind: 'none', stormPropensity: 0.54 },
  // 9: 夏至 (梅雨后期转盛夏)
  { camphor: 0x416738, maple: 0x46693c, ginkgo: 0x4d6f3f, osmanthus: 0x43683b, sycamore: 0x4c6d40, fallRate: 0.08, petalKind: 'none', stormPropensity: 0.62 },
  // 10: 小暑 (盛夏强对流期)
  { camphor: 0x436839, maple: 0x486b3d, ginkgo: 0x507040, osmanthus: 0x45693c, sycamore: 0x506e41, fallRate: 0.09, petalKind: 'none', stormPropensity: 0.78 },
  // 11: 大暑 (盛夏午后强对流峰值)
  { camphor: 0x476a3b, maple: 0x4b6d3f, ginkgo: 0x557342, osmanthus: 0x486b3e, sycamore: 0x557143, fallRate: 0.11, petalKind: 'none', stormPropensity: 0.88 },
  // 12: 立秋
  { camphor: 0x4a6c3d, maple: 0x506e41, ginkgo: 0x5c7544, osmanthus: 0x4d6e40, sycamore: 0x5c7344, fallRate: 0.14, petalKind: 'none', stormPropensity: 0.74 },
  // 13: 处暑
  { camphor: 0x4c6d3f, maple: 0x557043, ginkgo: 0x677a47, osmanthus: 0x547143, sycamore: 0x667546, fallRate: 0.18, petalKind: 'none', stormPropensity: 0.52 },
  // 14: 白露
  { camphor: 0x4e6d41, maple: 0x5c7246, ginkgo: 0x77824a, osmanthus: 0x647845, sycamore: 0x737949, fallRate: 0.24, petalKind: 'osmanthus-petal', stormPropensity: 0.34 },
  // 15: 秋分 (桂花初盛)
  { camphor: 0x4f6d42, maple: 0x657247, ginkgo: 0x8c8b4b, osmanthus: 0x8f8a48, sycamore: 0x837b4b, fallRate: 0.58, petalKind: 'osmanthus-petal', stormPropensity: 0.22 },
  // 16: 寒露 (桂花盛落)
  { camphor: 0x4d6b41, maple: 0x736c45, ginkgo: 0xa69447, osmanthus: 0x9b8f48, sycamore: 0x947d4a, fallRate: 0.74, petalKind: 'osmanthus-petal', stormPropensity: 0.16 },
  // 17: 霜降 (银杏/梧桐转黄)
  { camphor: 0x4b6840, maple: 0x83613e, ginkgo: 0xc2a241, osmanthus: 0x667245, sycamore: 0xa88246, fallRate: 0.78, petalKind: 'ginkgo-leaf', stormPropensity: 0.12 },
  // 18: 立冬 (岳麓山枫叶开始转红，银杏梧桐落叶盛)
  { camphor: 0x48643e, maple: 0x9b4c34, ginkgo: 0xc9a53e, osmanthus: 0x566b43, sycamore: 0xa67943, fallRate: 0.86, petalKind: 'ginkgo-leaf', stormPropensity: 0.10 },
  // 19: 小雪 (岳麓红枫盛期)
  { camphor: 0x45603c, maple: 0xb63b2d, ginkgo: 0xb8913d, osmanthus: 0x4e6640, sycamore: 0x936b41, fallRate: 0.84, petalKind: 'maple-leaf', stormPropensity: 0.08 },
  // 20: 大雪 (岳麓红枫末盛期)
  { camphor: 0x425c3a, maple: 0xa83a2c, ginkgo: 0x94793f, osmanthus: 0x49613e, sycamore: 0x7d6143, fallRate: 0.62, petalKind: 'maple-leaf', stormPropensity: 0.06 },
  // 21: 冬至 (冬季雨雪偶发)
  { camphor: 0x3f5838, maple: 0x76523e, ginkgo: 0x756846, osmanthus: 0x455c3c, sycamore: 0x6d5c46, fallRate: 0.28, petalKind: 'none', stormPropensity: 0.05 },
  // 22: 小寒
  { camphor: 0x3d5537, maple: 0x615644, ginkgo: 0x676148, osmanthus: 0x435a3b, sycamore: 0x655c48, fallRate: 0.16, petalKind: 'none', stormPropensity: 0.05 },
  // 23: 大寒
  { camphor: 0x405a39, maple: 0x5c5945, ginkgo: 0x68634a, osmanthus: 0x445d3c, sycamore: 0x67604a, fallRate: 0.14, petalKind: 'none', stormPropensity: 0.06 },
]);

/**
 * Samples smoothly interpolated Changsha phenology state for any date.
 */
export function samplePhenology(date) {
  const solarTerm = computeSolarTerm(date);
  const curr = TERM_ECOLOGY[solarTerm.index];
  const next = TERM_ECOLOGY[(solarTerm.index + 1) % 24];
  const t = smoothstep01(solarTerm.progress);

  const foliageTint = {
    camphor: lerpHexColor(curr.camphor, next.camphor, t),
    maple: lerpHexColor(curr.maple, next.maple, t),
    ginkgo: lerpHexColor(curr.ginkgo, next.ginkgo, t),
    osmanthus: lerpHexColor(curr.osmanthus, next.osmanthus, t),
    sycamore: lerpHexColor(curr.sycamore, next.sycamore, t),
  };

  const fallRate = lerp(curr.fallRate, next.fallRate, t);
  const stormPropensity = lerp(curr.stormPropensity, next.stormPropensity, t);
  const petalKind = t < 0.5
    ? (curr.petalKind !== 'none' ? curr.petalKind : next.petalKind)
    : (next.petalKind !== 'none' ? next.petalKind : curr.petalKind);

  return {
    solarTerm,
    foliageTint,
    fallRate,
    petalKind,
    stormPropensity,
  };
}

// ---- 24-solar-term crown palette (WP-F) -------------------------------------
// All keys below are stylised estimates (provenance: 'authored-estimate'):
// the summer camphor reference green is a palette anchor, not a measured
// reflectance, and deciduous-tree shares / species splits are illustrative
// fractions rather than any street-tree inventory.
const SEASON_CANOPY_PROVENANCE = 'authored-estimate';
const CAMPHOR_SUMMER_REF = Object.freeze([0x41 / 255, 0x67 / 255, 0x38 / 255]); // 0x416738
const LUMA_WEIGHTS = Object.freeze([0.2126, 0.7152, 0.0722]); // Rec.709 relative luminance
const SEASON_COEFF_MIN = 0.75;
const SEASON_COEFF_MAX = 1.9;
const SEASON_LUMA_MIN = 0.85;
const SEASON_LUMA_MAX = 1.35;
const SEASON_SHARE_MIN = 0.18;
const SEASON_SHARE_MAX = 0.28;
const SEASON_BLOOM_HEX = 0xe7b53c; // osmanthus gold (authored-estimate)
const SEASON_BLOOM_RGB = Object.freeze([
  ((SEASON_BLOOM_HEX >> 16) & 0xff) / 255,
  ((SEASON_BLOOM_HEX >> 8) & 0xff) / 255,
  (SEASON_BLOOM_HEX & 0xff) / 255,
]);
// Deciduous colour expression gate per solar term 0..23: 0 through spring and
// summer (deciduous multipliers stay at 1), peaking around 霜降–小雪 (17–19).
const TERM_DECIDUOUS_GATE = Object.freeze([
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0.12, 0.32, 0.55, 0.75, 0.9, 1, 1, 1, 0.82, 0.52, 0.3, 0.1,
]);
// Young-leaf flush peak: 春分 -> 谷雨 (indices 3–5), authored-estimate.
const TERM_FLUSH = Object.freeze([
  0, 0, 0.3, 0.75, 1, 0.65, 0.1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
]);
// Camphor spring old-leaf shedding within camphor-spring-shedding [3,5].
const TERM_OLD_LEAF = Object.freeze([
  0, 0, 0.25, 0.7, 1, 0.65, 0.1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
]);
// Osmanthus bloom within osmanthus-autumn-bloom (秋分 15 -> 寒露 16).
const TERM_BLOOM = Object.freeze([
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.2, 0.78, 1, 0.32, 0, 0, 0, 0, 0, 0,
]);

function unitRgbFromHex(hex) {
  return [((hex >> 16) & 0xff) / 255, ((hex >> 8) & 0xff) / 255, (hex & 0xff) / 255];
}

function relativeLuma(rgb) {
  return LUMA_WEIGHTS[0] * rgb[0] + LUMA_WEIGHTS[1] * rgb[1] + LUMA_WEIGHTS[2] * rgb[2];
}

function normaliseCrownCoeff(rgbUnit) {
  const ref = CAMPHOR_SUMMER_REF;
  let c = [0, 1, 2].map((i) => clamp(rgbUnit[i] / ref[i], SEASON_COEFF_MIN, SEASON_COEFF_MAX));
  // First pull luminance back into range by uniform scaling, then nudge the
  // dominant green channel (falling back to red/blue) so both constraints hold.
  for (let iter = 0; iter < 3; iter++) {
    const luma = relativeLuma(c);
    if (luma >= SEASON_LUMA_MIN && luma <= SEASON_LUMA_MAX) break;
    const target = clamp(luma, SEASON_LUMA_MIN, SEASON_LUMA_MAX);
    const scale = target / luma;
    c = c.map((v) => clamp(v * scale, SEASON_COEFF_MIN, SEASON_COEFF_MAX));
  }
  let luma = relativeLuma(c);
  if (luma < SEASON_LUMA_MIN || luma > SEASON_LUMA_MAX) {
    let remaining = clamp(luma, SEASON_LUMA_MIN, SEASON_LUMA_MAX) - luma;
    for (const idx of [1, 0, 2]) {
      if (Math.abs(remaining) < 1e-12) break;
      const weight = LUMA_WEIGHTS[idx];
      if (remaining > 0) {
        const add = Math.min(remaining / weight, SEASON_COEFF_MAX - c[idx]);
        c[idx] += add;
        remaining -= add * weight;
      } else {
        const sub = Math.min(-remaining / weight, c[idx] - SEASON_COEFF_MIN);
        c[idx] -= sub;
        remaining += sub * weight;
      }
    }
    luma = relativeLuma(c);
  }
  return c;
}

/**
 * Samples the multiplicative crown-season payload for 24 solar terms.
 * Returns per-channel multipliers and mask strengths for canopy-foliage setSeason.
 */
export function sampleCanopySeason(date) {
  const solarTerm = computeSolarTerm(date);
  const pheno = samplePhenology(date);
  const currIdx = solarTerm.index;
  const nextIdx = (currIdx + 1) % 24;
  const t = smoothstep01(solarTerm.progress);

  const evergreen = normaliseCrownCoeff(unitRgbFromHex(pheno.foliageTint.camphor));
  const sycamore = unitRgbFromHex(pheno.foliageTint.sycamore);
  const ginkgo = unitRgbFromHex(pheno.foliageTint.ginkgo);
  // Deciduous crowns are a stylised sycamore/ginkgo blend; the shader then
  // picks per-crown between ginkgo-leaning and sycamore-leaning tints.
  const deciduousRaw = normaliseCrownCoeff([
    (sycamore[0] + ginkgo[0]) * 0.5,
    (sycamore[1] + ginkgo[1]) * 0.5,
    (sycamore[2] + ginkgo[2]) * 0.5,
  ]);
  const gate = lerp(TERM_DECIDUOUS_GATE[currIdx], TERM_DECIDUOUS_GATE[nextIdx], t);
  const deciduous = deciduousRaw.map((v) => lerp(1, v, gate));
  const deciduousShare = lerp(SEASON_SHARE_MIN, SEASON_SHARE_MAX, gate);
  const flush = clamp01(lerp(TERM_FLUSH[currIdx], TERM_FLUSH[nextIdx], t));
  const oldLeaf = clamp01(lerp(TERM_OLD_LEAF[currIdx], TERM_OLD_LEAF[nextIdx], t));
  const bloomAmount = clamp01(lerp(TERM_BLOOM[currIdx], TERM_BLOOM[nextIdx], t));

  return {
    evergreen,
    deciduous,
    deciduousShare,
    flush,
    oldLeaf,
    bloom: [SEASON_BLOOM_RGB[0], SEASON_BLOOM_RGB[1], SEASON_BLOOM_RGB[2]],
    bloomAmount,
    termIndex: currIdx,
    provenance: SEASON_CANOPY_PROVENANCE,
  };
}

// Grounded-leaf retention and fade curve: retention grows with fallRate,
// and the final 30% of the grounded lifetime fades the leaf out.
export function groundRetentionSeconds(fallRate) {
  return lerp(3.5, 22, clamp01(finiteOr(fallRate, 0)));
}

export function groundLeafFade(ageSeconds, retentionSeconds) {
  const life = Math.max(1e-6, finiteOr(retentionSeconds, 3.5));
  const age = clamp(finiteOr(ageSeconds, 0), 0, life);
  return clamp01((life - age) / (0.3 * life));
}

function hashUint32(x) {
  let h = x >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

function unitRandomFromInts(a, b, c, d) {
  let h = hashUint32(a ^ 0x9e3779b9);
  h = hashUint32(h ^ (b + 0x7f4a7c15));
  h = hashUint32(h ^ (c + 0x6a09e667));
  h = hashUint32(h ^ (d + 0xbb67ae85));
  return h / 4294967296;
}

function resolveSeedInt(seed) {
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    return Math.trunc(seed) | 0;
  }
  if (typeof seed === 'string' && seed.length > 0) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < seed.length; i++) {
      h = Math.imul(h ^ seed.charCodeAt(i), 16777619) >>> 0;
    }
    return h | 0;
  }
  return 2026;
}

/**
 * Deterministic distant horizon thunderstorm cell sampler.
 * Strictly horizon-only: never alters local player weather.
 */
export function sampleDistantStorm(date, hour, seed, stormPropensity) {
  const tMs = resolveTimestampMs(date);
  const dayBucket = Math.floor(tMs / MS_PER_DAY);
  const hNorm = ((finiteOr(hour, 15) % 24) + 24) % 24;
  const hourBucket = Math.floor(hNorm * 2); // 30-min storm cell cadence
  const seedInt = resolveSeedInt(seed);
  const baseProp = clamp01(finiteOr(stormPropensity, 0.35));

  // Changsha afternoon convective diurnal factor (peaks around 16:00)
  const afternoonDelta = Math.abs(hNorm - 16);
  const diurnalFactor = clamp(1.15 - afternoonDelta * 0.085, 0.32, 1.15);
  const effectiveProb = clamp01(baseProp * diurnalFactor);

  const roll = unitRandomFromInts(dayBucket, hourBucket, seedInt, 11);
  if (effectiveProb <= 0.02 || roll > effectiveProb) {
    return {
      active: false,
      azimuthRad: 0,
      azimuthDeg: 0,
      distanceM: 6500,
      intensity: 0,
      lifecyclePhase: 'none',
      lifecycleProgress: 0,
      cloudTopM: 0,
      thunderDelayS: 6500 / SPEED_OF_SOUND_MPS,
      flashRatePerMin: 0,
    };
  }

  const rAz = unitRandomFromInts(dayBucket, hourBucket, seedInt, 23);
  const rDist = unitRandomFromInts(dayBucket, hourBucket, seedInt, 37);
  const rInt = unitRandomFromInts(dayBucket, hourBucket, seedInt, 53);
  const rLife = unitRandomFromInts(dayBucket, hourBucket, seedInt, 71);

  const azimuthRad = rAz * Math.PI * 2;
  const azimuthDeg = (azimuthRad * 180) / Math.PI;
  const distanceM = lerp(2400, 9200, rDist);
  const lifecycleProgress = clamp01((hNorm * 2 - hourBucket) * 0.55 + rLife * 0.45);
  const lifecyclePhase =
    lifecycleProgress < 0.28 ? 'developing' : lifecycleProgress < 0.76 ? 'mature' : 'dissipating';
  const lifecycleGain =
    lifecyclePhase === 'developing'
      ? lerp(0.45, 0.9, lifecycleProgress / 0.28)
      : lifecyclePhase === 'mature'
        ? 1.0
        : lerp(1.0, 0.25, (lifecycleProgress - 0.76) / 0.24);

  const intensity = clamp01(lerp(0.35, 1.0, rInt) * effectiveProb * lifecycleGain);
  const cloudTopM = lerp(8800, 13600, intensity);
  const thunderDelayS = distanceM / SPEED_OF_SOUND_MPS;
  const flashRatePerMin = Math.round(lerp(2, 16, intensity));

  return {
    active: true,
    azimuthRad,
    azimuthDeg,
    distanceM,
    intensity,
    lifecyclePhase,
    lifecycleProgress,
    cloudTopM,
    thunderDelayS,
    flashRatePerMin,
  };
}

const LOCALE_TABLE = Object.freeze({
  zh: Object.freeze({
    'phenology.camphorSpringShedding': '香樟春季换叶落叶',
    'phenology.meiyuSeason': '湘江流域梅雨期',
    'phenology.midsummerConvection': '盛夏午后强对流多发期',
    'phenology.osmanthusBloom': '秋桂飘香落花期',
    'phenology.sycamoreGinkgoGold': '梧桐银杏秋黄落叶期',
    'phenology.yueluMapleCrimson': '岳麓山红枫转色盛期',
    'phenology.winterSleet': '冬季偶发雨雪湿冷期',
    'foliage.camphor': '香樟',
    'foliage.maple': '岳麓红枫',
    'foliage.ginkgo': '银杏',
    'foliage.osmanthus': '桂花',
    'foliage.sycamore': '法国梧桐',
    'storm.distantThunderstorm': '远景雷暴单体',
    'storm.intracloudFlash': '积雨云内闪',
    'storm.cloudToGround': '远景云地闪',
    'storm.virgaCurtain': '远方雨幡',
  }),
  en: Object.freeze({
    'phenology.camphorSpringShedding': 'Camphor Spring Leaf-Flush & Shedding',
    'phenology.meiyuSeason': 'Xiangjiang Meiyu Plum-Rain Season',
    'phenology.midsummerConvection': 'Midsummer Afternoon Convective Storms',
    'phenology.osmanthusBloom': 'Autumn Osmanthus Blossom & Petal Fall',
    'phenology.sycamoreGinkgoGold': 'Sycamore & Ginkgo Autumn Gold',
    'phenology.yueluMapleCrimson': 'Yuelu Mountain Maple Crimson Peak',
    'phenology.winterSleet': 'Winter Occasional Sleet & Chill',
    'foliage.camphor': 'Camphor',
    'foliage.maple': 'Yuelu Maple',
    'foliage.ginkgo': 'Ginkgo',
    'foliage.osmanthus': 'Osmanthus',
    'foliage.sycamore': 'London Plane',
    'storm.distantThunderstorm': 'Distant Thunderstorm Cell',
    'storm.intracloudFlash': 'Intracloud Cumulonimbus Flash',
    'storm.cloudToGround': 'Distant Cloud-to-Ground Bolt',
    'storm.virgaCurtain': 'Distant Virga Curtain',
  }),
});

/**
 * Built-in bilingual localizer ('zh' / 'en') without touching external i18n files.
 */
export function localize(key, locale = 'zh') {
  if (key == null) return '';
  const k = String(key);
  const lang = typeof locale === 'string' && locale.toLowerCase().startsWith('en') ? 'en' : 'zh';
  if (k.startsWith('solarTerm.')) {
    const termKey = k.slice('solarTerm.'.length);
    const term = SOLAR_TERMS.find((item) => item.key === termKey);
    if (term) return lang === 'en' ? term.nameEn : term.nameZh;
  }
  return LOCALE_TABLE[lang][k] ?? k;
}

export const QUALITY_CONFIG = Object.freeze({
  ultra: Object.freeze({ maxParticles: 320, lightningDepth: 4, lightningBranches: 5, maxLightningPoints: 80, virgaColumns: 6, cloudFlash: true }),
  high: Object.freeze({ maxParticles: 200, lightningDepth: 3, lightningBranches: 4, maxLightningPoints: 48, virgaColumns: 4, cloudFlash: true }),
  medium: Object.freeze({ maxParticles: 110, lightningDepth: 2, lightningBranches: 2, maxLightningPoints: 24, virgaColumns: 3, cloudFlash: true }),
  low: Object.freeze({ maxParticles: 48, lightningDepth: 1, lightningBranches: 1, maxLightningPoints: 12, virgaColumns: 2, cloudFlash: false }),
});

function resolveQualityTier(tier) {
  return QUALITY_TIERS.includes(tier) ? tier : 'high';
}

function createCamphorGeometry() {
  // Voxel diamond-oval leaf
  const geo = new THREE.BoxGeometry(0.11, 0.014, 0.17);
  return geo;
}

function createMapleGeometry() {
  // Stylized 3-lobe voxel maple leaf merged into one BufferGeometry
  const geo = new THREE.BufferGeometry();
  const verts = new Float32Array([
    // Central lobe
    -0.035, 0, -0.04, 0.035, 0, -0.04, 0.0, 0.008, 0.11,
    // Left lobe
    -0.02, 0, -0.02, -0.11, 0.006, 0.04, -0.01, 0, 0.04,
    // Right lobe
    0.02, 0, -0.02, 0.01, 0, 0.04, 0.11, 0.006, 0.04,
    // Base stem quad
    -0.012, -0.004, -0.09, 0.012, -0.004, -0.09, 0, 0, -0.02,
  ]);
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.computeVertexNormals();
  return geo;
}

function createGinkgoGeometry() {
  // Fan-wedge voxel ginkgo leaf
  const geo = new THREE.BufferGeometry();
  const verts = new Float32Array([
    0, -0.005, -0.07, -0.09, 0.006, 0.06, 0, 0.006, 0.08,
    0, -0.005, -0.07, 0, 0.006, 0.08, 0.09, 0.006, 0.06,
  ]);
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.computeVertexNormals();
  return geo;
}

function createOsmanthusGeometry() {
  // Tiny 4-petal crosslet floret
  const geo = new THREE.BufferGeometry();
  const s = 0.042;
  const t = 0.015;
  const verts = new Float32Array([
    -s, 0, -t, s, 0, -t, s, 0, t,
    -s, 0, -t, s, 0, t, -s, 0, t,
    -t, 0.004, -s, t, 0.004, -s, t, 0.004, s,
    -t, 0.004, -s, t, 0.004, s, -t, 0.004, s,
  ]);
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.computeVertexNormals();
  return geo;
}

function createVirgaTexture(createCanvas) {
  const width = 32;
  const height = 64;
  if (typeof createCanvas === 'function') {
    const canvas = createCanvas(width, height);
    const ctx = canvas?.getContext?.('2d');
    if (ctx) {
      const grad = ctx.createLinearGradient(0, 0, 0, height);
      grad.addColorStop(0.0, 'rgba(130, 155, 190, 0.0)');
      grad.addColorStop(0.22, 'rgba(140, 165, 200, 0.42)');
      grad.addColorStop(0.75, 'rgba(120, 145, 180, 0.16)');
      grad.addColorStop(1.0, 'rgba(110, 135, 170, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
      // Soft horizontal feathering
      const tex = new THREE.CanvasTexture(canvas);
      tex.needsUpdate = true;
      return tex;
    }
  }
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const v = y / (height - 1);
    const vertFade = Math.sin(v * Math.PI) * (1 - v * 0.45);
    for (let x = 0; x < width; x++) {
      const u = (x / (width - 1)) * 2 - 1;
      const horizFade = Math.max(0, 1 - u * u);
      const alpha = Math.round(clamp01(vertFade * horizFade * 0.45) * 255);
      const idx = (y * width + x) * 4;
      data[idx] = 138;
      data[idx + 1] = 162;
      data[idx + 2] = 196;
      data[idx + 3] = alpha;
    }
  }
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

const SPECIES_LIST = Object.freeze(['camphor', 'maple', 'ginkgo', 'osmanthus']);
const SPECIES_PARAMS = Object.freeze({
  camphor: { fallSpeed: 1.15, flutterAmp: 0.42, flutterFreq: 2.8, baseScale: 1.0 },
  maple: { fallSpeed: 0.85, flutterAmp: 0.62, flutterFreq: 2.1, baseScale: 1.12 },
  ginkgo: { fallSpeed: 0.95, flutterAmp: 0.54, flutterFreq: 2.5, baseScale: 1.0 },
  osmanthus: { fallSpeed: 0.52, flutterAmp: 0.72, flutterFreq: 3.4, baseScale: 0.88 },
});

const MAX_POOL_PER_SPECIES = 120;
const MAX_LIGHTNING_SEGMENTS = 128;
const HORIZON_DISTANCE_SCENE = 420;

/**
 * Creates the seasonal ecology & distant thunderstorm Three.js subsystem.
 */
export function createSeasonalEcology({
  quality = 'high',
  reducedMotion = false,
  createCanvas = null,
  emitterVolumes = null,
  seed = 2026,
} = {}) {
  let currentQuality = resolveQualityTier(quality);
  let isReducedMotion = Boolean(reducedMotion);
  const defaultStormSeed = resolveSeedInt(seed);
  let disposed = false;

  const root = new THREE.Group();
  root.name = 'SeasonalEcologyRoot';

  const geometries = [];
  const materials = [];
  const textures = [];

  // Pre-allocated scratch objects (zero per-frame heap allocation)
  const _mat4 = new THREE.Matrix4();
  const _pos = new THREE.Vector3();
  const _quat = new THREE.Quaternion();
  const _euler = new THREE.Euler();
  const _scale = new THREE.Vector3();
  const _color = new THREE.Color(0xffffff);

  // Particle meshes (one InstancedMesh per distinct voxel leaf/floret geometry)
  const leafMaterial = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    emissive: 0x384434,
    emissiveIntensity: 0.35,
    side: THREE.DoubleSide,
    transparent: false,
  });
  materials.push(leafMaterial);

  const speciesGeos = {
    camphor: createCamphorGeometry(),
    maple: createMapleGeometry(),
    ginkgo: createGinkgoGeometry(),
    osmanthus: createOsmanthusGeometry(),
  };
  for (const geo of Object.values(speciesGeos)) geometries.push(geo);

  const leafMeshes = {};
  const pools = {};
  for (const species of SPECIES_LIST) {
    const mesh = new THREE.InstancedMesh(speciesGeos[species], leafMaterial, MAX_POOL_PER_SPECIES);
    mesh.name = `SeasonalLeafMesh_${species}`;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Pre-allocate instanceColor buffer up front for strict zero-growth reuse
    mesh.setColorAt(0, _color);
    if (mesh.instanceColor) mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    mesh.count = 0;
    root.add(mesh);
    leafMeshes[species] = mesh;

    pools[species] = {
      cursor: 0,
      activeCount: 0,
      x: new Float32Array(MAX_POOL_PER_SPECIES),
      y: new Float32Array(MAX_POOL_PER_SPECIES),
      z: new Float32Array(MAX_POOL_PER_SPECIES),
      vx: new Float32Array(MAX_POOL_PER_SPECIES),
      vy: new Float32Array(MAX_POOL_PER_SPECIES),
      vz: new Float32Array(MAX_POOL_PER_SPECIES),
      rx: new Float32Array(MAX_POOL_PER_SPECIES),
      ry: new Float32Array(MAX_POOL_PER_SPECIES),
      rz: new Float32Array(MAX_POOL_PER_SPECIES),
      srx: new Float32Array(MAX_POOL_PER_SPECIES),
      sry: new Float32Array(MAX_POOL_PER_SPECIES),
      srz: new Float32Array(MAX_POOL_PER_SPECIES),
      phase: new Float32Array(MAX_POOL_PER_SPECIES),
      groundAge: new Float32Array(MAX_POOL_PER_SPECIES),
      groundLife: new Float32Array(MAX_POOL_PER_SPECIES),
      alive: new Uint8Array(MAX_POOL_PER_SPECIES),
      grounded: new Uint8Array(MAX_POOL_PER_SPECIES),
      scale: new Float32Array(MAX_POOL_PER_SPECIES),
      colorHex: new Uint32Array(MAX_POOL_PER_SPECIES),
    };
  }

  // Distant thunderstorm horizon rig (emissive / additive blending only; zero dynamic lights)
  const stormGroup = new THREE.Group();
  stormGroup.name = 'DistantStormRig';
  stormGroup.visible = false;
  root.add(stormGroup);

  const cloudGeo = new THREE.BoxGeometry(96, 26, 36);
  geometries.push(cloudGeo);
  const cloudMat = new THREE.MeshBasicMaterial({
    color: 0x3b4963,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  materials.push(cloudMat);
  const cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
  cloudMesh.position.set(0, 74, 0);
  stormGroup.add(cloudMesh);

  const cloudGlowMat = new THREE.MeshBasicMaterial({
    color: 0x9ec5ff,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  materials.push(cloudGlowMat);
  const cloudGlowMesh = new THREE.Mesh(cloudGeo, cloudGlowMat);
  cloudGlowMesh.position.set(0, 74, 0);
  cloudGlowMesh.scale.set(1.06, 1.08, 1.06);
  stormGroup.add(cloudGlowMesh);

  // Fractal lightning LineSegments (pre-allocated buffer)
  const boltPositions = new Float32Array(MAX_LIGHTNING_SEGMENTS * 6);
  const boltGeo = new THREE.BufferGeometry();
  const boltPosAttr = new THREE.BufferAttribute(boltPositions, 3);
  boltPosAttr.setUsage(THREE.DynamicDrawUsage);
  boltGeo.setAttribute('position', boltPosAttr);
  boltGeo.setDrawRange(0, 0);
  geometries.push(boltGeo);

  const boltMat = new THREE.LineBasicMaterial({
    color: 0xe6f2ff,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  materials.push(boltMat);
  const boltLines = new THREE.LineSegments(boltGeo, boltMat);
  boltLines.frustumCulled = false;
  stormGroup.add(boltLines);

  // Distant virga rain curtains
  const virgaTex = createVirgaTexture(createCanvas);
  textures.push(virgaTex);
  const virgaGeo = new THREE.PlaneGeometry(18, 66);
  geometries.push(virgaGeo);
  const virgaMat = new THREE.MeshBasicMaterial({
    map: virgaTex,
    transparent: true,
    opacity: 0.45,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  materials.push(virgaMat);
  const virgaMeshes = [];
  for (let i = 0; i < 6; i++) {
    const m = new THREE.Mesh(virgaGeo, virgaMat);
    m.position.set((i - 2.5) * 14, 34, (i % 2 === 0 ? -4 : 4));
    stormGroup.add(m);
    virgaMeshes.push(m);
  }

  let simTime = 0;
  let spawnAccum = 0;
  let prngState = (0x51a7b39f ^ (defaultStormSeed >>> 0)) >>> 0;
  let skyFlash = 0;
  let stormFlashCooldown = 2.0;
  let boltTimelineTimer = -1;
  let activeStormKind = 'intracloud';
  let lastPhenology = null;
  let lastStorm = null;
  let lastActiveParticles = 0;
  let lastGroundedParticles = 0;
  const pendingEvents = [];

  function nextRand() {
    prngState = (Math.imul(prngState, 1664525) + 1013904223) >>> 0;
    return prngState / 4294967296;
  }

  function writeFractalBolt(depth, branches, maxPoints) {
    const maxSegs = Math.min(MAX_LIGHTNING_SEGMENTS, Math.max(2, Math.floor(finiteOr(maxPoints, 48) / 2)));
    let segCount = 0;
    const branchQueue = [];

    // Iteratively subdivide main trunk using midpoint displacement
    let trunk = [{ x0: (nextRand() - 0.5) * 28, y0: 66, z0: 0, x1: (nextRand() - 0.5) * 20, y1: 4, z1: 0 }];
    const maxDepth = clamp(depth, 1, 4);
    let disp = 10;
    for (let iter = 0; iter < maxDepth; iter++) {
      const nextTrunk = [];
      for (let i = 0; i < trunk.length; i++) {
        const s = trunk[i];
        const mx = (s.x0 + s.x1) * 0.5 + (nextRand() - 0.5) * disp;
        const my = (s.y0 + s.y1) * 0.5;
        const mz = (s.z0 + s.z1) * 0.5 + (nextRand() - 0.5) * disp * 0.4;
        nextTrunk.push({ x0: s.x0, y0: s.y0, z0: s.z0, x1: mx, y1: my, z1: mz });
        nextTrunk.push({ x0: mx, y0: my, z0: mz, x1: s.x1, y1: s.y1, z1: s.z1 });
        if (iter <= 2 && branchQueue.length < branches) {
          branchQueue.push({
            x0: mx, y0: my, z0: mz,
            x1: mx + (nextRand() - 0.5) * 24,
            y1: Math.max(8, my - 18 - nextRand() * 14),
            z1: mz + (nextRand() - 0.5) * 8,
          });
        }
      }
      trunk = nextTrunk;
      disp *= 0.52;
    }

    for (let i = 0; i < trunk.length && segCount < maxSegs; i++) {
      const s = trunk[i];
      const o = segCount * 6;
      boltPositions[o] = s.x0; boltPositions[o + 1] = s.y0; boltPositions[o + 2] = s.z0;
      boltPositions[o + 3] = s.x1; boltPositions[o + 4] = s.y1; boltPositions[o + 5] = s.z1;
      segCount++;
    }

    for (let b = 0; b < branchQueue.length && segCount + 2 <= maxSegs; b++) {
      const br = branchQueue[b];
      const mx = (br.x0 + br.x1) * 0.5 + (nextRand() - 0.5) * 4;
      const my = (br.y0 + br.y1) * 0.5;
      const mz = (br.z0 + br.z1) * 0.5;
      let o = segCount * 6;
      boltPositions[o] = br.x0; boltPositions[o + 1] = br.y0; boltPositions[o + 2] = br.z0;
      boltPositions[o + 3] = mx; boltPositions[o + 4] = my; boltPositions[o + 5] = mz;
      segCount++;
      o = segCount * 6;
      boltPositions[o] = mx; boltPositions[o + 1] = my; boltPositions[o + 2] = mz;
      boltPositions[o + 3] = br.x1; boltPositions[o + 4] = br.y1; boltPositions[o + 5] = br.z1;
      segCount++;
    }

    boltPosAttr.needsUpdate = true;
    boltGeo.setDrawRange(0, segCount * 2);
  }

  function spawnParticle(species, camPos, tintHex) {
    const pool = pools[species];
    if (!pool) return false;
    const idx = pool.cursor;
    pool.cursor = (pool.cursor + 1) % MAX_POOL_PER_SPECIES;
    const wasAlive = pool.alive[idx] === 1;

    let sx = camPos.x + (nextRand() - 0.5) * 28;
    let sy = camPos.y + 6 + nextRand() * 6;
    let sz = camPos.z + (nextRand() - 0.5) * 28;

    if (Array.isArray(emitterVolumes) && emitterVolumes.length > 0) {
      const vol = emitterVolumes[Math.floor(nextRand() * emitterVolumes.length)];
      if (vol && Number.isFinite(vol.x) && Number.isFinite(vol.z)) {
        const radius = Math.max(0.5, finiteOr(vol.radius, 8));
        const height = Math.max(0.5, finiteOr(vol.height, 6));
        sx = vol.x + (nextRand() - 0.5) * radius * 2;
        sy = finiteOr(vol.y, 4) + nextRand() * height;
        sz = vol.z + (nextRand() - 0.5) * radius * 2;
      }
    }

    pool.x[idx] = sx;
    pool.y[idx] = sy;
    pool.z[idx] = sz;
    pool.vx[idx] = (nextRand() - 0.5) * 0.4;
    pool.vy[idx] = -SPECIES_PARAMS[species].fallSpeed * lerp(0.82, 1.18, nextRand());
    pool.vz[idx] = (nextRand() - 0.5) * 0.4;
    pool.rx[idx] = nextRand() * Math.PI * 2;
    pool.ry[idx] = nextRand() * Math.PI * 2;
    pool.rz[idx] = nextRand() * Math.PI * 2;
    pool.srx[idx] = (nextRand() - 0.5) * 3.4;
    pool.sry[idx] = (nextRand() - 0.5) * 3.4;
    pool.srz[idx] = (nextRand() - 0.5) * 3.4;
    pool.phase[idx] = nextRand() * Math.PI * 2;
    pool.groundAge[idx] = 0;
    pool.groundLife[idx] = 0;
    pool.alive[idx] = 1;
    pool.grounded[idx] = 0;
    pool.scale[idx] = SPECIES_PARAMS[species].baseScale * lerp(0.85, 1.2, nextRand());
    pool.colorHex[idx] = tintHex >>> 0;
    return !wasAlive;
  }

  function pickSpeciesForPhenology(pheno) {
    const r = nextRand();
    if (pheno.petalKind === 'osmanthus-petal') return r < 0.72 ? 'osmanthus' : 'camphor';
    if (pheno.petalKind === 'maple-leaf') return r < 0.68 ? 'maple' : 'ginkgo';
    if (pheno.petalKind === 'ginkgo-leaf') return r < 0.6 ? 'ginkgo' : 'maple';
    if (pheno.petalKind === 'camphor-leaf') return r < 0.8 ? 'camphor' : 'ginkgo';
    return r < 0.6 ? 'camphor' : 'ginkgo';
  }

  function resolveGroundY(x, z, groundAtFn, fallback) {
    if (groundAtFn) {
      const sampled = groundAtFn(x, z);
      if (Number.isFinite(sampled)) return sampled;
    }
    return fallback;
  }

  function update(dt, ctx = {}) {
    if (disposed) return;
    const stepDt = clamp(finiteOr(dt, 0), 0, 0.25);
    simTime += stepDt;

    const safeCtx = ctx && typeof ctx === 'object' ? ctx : {};
    const pheno = samplePhenology(safeCtx.date);
    const cfg = QUALITY_CONFIG[currentQuality];

    const camRaw = safeCtx.cameraPosition;
    const camX = finiteOr(camRaw?.x, 0);
    const camY = finiteOr(camRaw?.y, 2);
    const camZ = finiteOr(camRaw?.z, 0);
    const camPos = { x: camX, y: camY, z: camZ };

    const windRaw = safeCtx.wind;
    const windX = finiteOr(Array.isArray(windRaw) ? windRaw[0] : windRaw?.x, 0.4);
    const windZ = finiteOr(Array.isArray(windRaw) ? windRaw[1] : windRaw?.z, 0.15);

    const hasHour = Number.isFinite(safeCtx.hour);
    const hourVal = hasHour ? ((safeCtx.hour % 24) + 24) % 24 : 12;
    const isNightOrDark = (hasHour && (hourVal < 6.0 || hourVal >= 19.0))
      || (Number.isFinite(safeCtx.sunIntensity) && safeCtx.sunIntensity <= 0.12);

    // 1. Spawn & update falling leaves/petals
    const motionScale = isReducedMotion ? 0.35 : 1.0;
    const maxParticles = Math.max(8, Math.round(cfg.maxParticles * motionScale));
    if (isNightOrDark) {
      for (const species of SPECIES_LIST) {
        const pool = pools[species];
        const mesh = leafMeshes[species];
        pool.activeCount = 0;
        mesh.count = 0;
        mesh.visible = false;
      }
      lastActiveParticles = 0;
      lastGroundedParticles = 0;
      lastPhenology = pheno;
    } else {
      let totalAlive = 0;
      for (const species of SPECIES_LIST) {
        const aliveArr = pools[species].alive;
        for (let i = 0; i < MAX_POOL_PER_SPECIES; i++) totalAlive += aliveArr[i];
      }

      const spawnRate = pheno.fallRate * (maxParticles / 6.0);
      spawnAccum += spawnRate * stepDt;
      let toSpawn = Math.min(8, Math.floor(spawnAccum));
      spawnAccum -= toSpawn;

      while (toSpawn-- > 0 && totalAlive < maxParticles) {
        const sp = pickSpeciesForPhenology(pheno);
        const tint = pheno.foliageTint[sp] ?? pheno.foliageTint.camphor;
        if (spawnParticle(sp, camPos, tint)) totalAlive++;
      }

      // Landing height: ctx.groundAt(x,z) (preferred) -> ctx.groundY ->
      // camera eye height minus 1.65 m (roughly chest/ground offset). Never an
      // absolute 0.03, which sank leaves through elevated old-town terrain.
      const groundAtFn = typeof safeCtx.groundAt === 'function' ? safeCtx.groundAt : null;
      const groundYFallback = Number.isFinite(safeCtx.groundY) ? safeCtx.groundY : camY - 1.65;
      const rainWet = safeCtx.weather === 'rain';
      const retentionNow = groundRetentionSeconds(pheno.fallRate);
      let renderedTotal = 0;
      let groundedTotal = 0;
      for (const species of SPECIES_LIST) {
        const pool = pools[species];
        const mesh = leafMeshes[species];
        mesh.visible = true;
        const spParams = SPECIES_PARAMS[species];
        let visibleCount = 0;

        for (let i = 0; i < MAX_POOL_PER_SPECIES; i++) {
          if (!pool.alive[i]) continue;

          if (!pool.grounded[i]) {
            const flutter = Math.sin(simTime * spParams.flutterFreq + pool.phase[i]) * spParams.flutterAmp * motionScale;
            pool.x[i] += (pool.vx[i] + windX + flutter) * stepDt;
            pool.y[i] += pool.vy[i] * stepDt;
            pool.z[i] += (pool.vz[i] + windZ + flutter * 0.5) * stepDt;
            pool.rx[i] += pool.srx[i] * motionScale * stepDt;
            pool.ry[i] += pool.sry[i] * motionScale * stepDt;
            pool.rz[i] += pool.srz[i] * motionScale * stepDt;

            const groundHere = resolveGroundY(pool.x[i], pool.z[i], groundAtFn, groundYFallback);
            if (pool.y[i] <= groundHere) {
              pool.y[i] = groundHere;
              pool.grounded[i] = 1;
              pool.rx[i] = 0;
              pool.rz[i] = 0;
              // Lying flat: keep only a deterministic y-axis yaw per landing.
              pool.ry[i] = (pool.phase[i] * 1.6180339887 + i * 0.7548776662) % (Math.PI * 2);
              pool.groundLife[i] = retentionNow;
            }
          } else {
            pool.groundAge[i] += stepDt;
            const life = pool.groundLife[i] > 0 ? pool.groundLife[i] : retentionNow;
            if (pool.groundAge[i] >= life) {
              pool.alive[i] = 0;
              continue;
            }
          }

          if (renderedTotal >= maxParticles) {
            pool.alive[i] = 0;
            continue;
          }

          const camDist = Math.hypot(pool.x[i] - camX, pool.y[i] - camY, pool.z[i] - camZ);
          if (!pool.grounded[i] && camDist < 4.0) continue;
          if (pool.grounded[i] && camDist < 1.2) continue;
          const nearFade = !pool.grounded[i] && camDist < 8.0 ? smoothstep01((camDist - 4.0) / 4.0) : 1.0;
          const maxScaleForAngle = (camDist * 0.011) / 0.17;

          const life = pool.groundLife[i] > 0 ? pool.groundLife[i] : retentionNow;
          const fade = pool.grounded[i] ? groundLeafFade(pool.groundAge[i], life) : 1.0;
          const sc = Math.min(pool.scale[i] * fade * nearFade, maxScaleForAngle);
          if (sc <= 1e-4) continue;
          _pos.set(pool.x[i], pool.y[i], pool.z[i]);
          _euler.set(pool.rx[i], pool.ry[i], pool.rz[i]);
          _quat.setFromEuler(_euler);
          _scale.set(sc, sc, sc);
          _mat4.compose(_pos, _quat, _scale);
          mesh.setMatrixAt(visibleCount, _mat4);
          _color.setHex(pool.colorHex[i]);
          if (rainWet && pool.grounded[i]) _color.multiplyScalar(0.78);
          mesh.setColorAt(visibleCount, _color);
          if (pool.grounded[i]) groundedTotal++;
          visibleCount++;
          renderedTotal++;
        }

        pool.activeCount = visibleCount;
        mesh.count = visibleCount;
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
      lastActiveParticles = renderedTotal;
      lastGroundedParticles = groundedTotal;
      lastPhenology = pheno;
    }

    // 2. Distant horizon thunderstorm cell
    const stormSeed = safeCtx.stormSeed !== undefined ? safeCtx.stormSeed : defaultStormSeed;
    const storm = sampleDistantStorm(safeCtx.date, safeCtx.hour, stormSeed, pheno.stormPropensity);
    lastStorm = storm;
    stormGroup.visible = storm.active;

    if (storm.active) {
      const sx = camX + Math.sin(storm.azimuthRad) * HORIZON_DISTANCE_SCENE;
      const sz = camZ + Math.cos(storm.azimuthRad) * HORIZON_DISTANCE_SCENE;
      stormGroup.position.set(sx, 0, sz);
      stormGroup.lookAt(camX, 0, camZ);

      for (let i = 0; i < virgaMeshes.length; i++) {
        virgaMeshes[i].visible = i < cfg.virgaColumns;
      }
      virgaMat.opacity = clamp(0.18 + storm.intensity * 0.36, 0.1, 0.55);

      if (isReducedMotion) {
        // Gentle slow sky glow without strobing or fractal bolts
        boltMat.opacity = 0;
        boltGeo.setDrawRange(0, 0);
        const swell = (Math.sin(simTime * 1.4) * 0.5 + 0.5) * 0.16 * storm.intensity;
        skyFlash = swell;
        cloudGlowMat.opacity = swell * 1.2;
      } else {
        stormFlashCooldown -= stepDt;
        if (stormFlashCooldown <= 0) {
          const interval = 60 / Math.max(2, storm.flashRatePerMin);
          stormFlashCooldown = interval * lerp(0.55, 1.45, nextRand());
          boltTimelineTimer = 0;
          activeStormKind = nextRand() < 0.42 ? 'cloud-to-ground' : 'intracloud';
          if (activeStormKind === 'cloud-to-ground') {
            writeFractalBolt(cfg.lightningDepth, cfg.lightningBranches, cfg.maxLightningPoints);
          } else {
            boltGeo.setDrawRange(0, 0);
          }
          if (pendingEvents.length >= 128) {
            pendingEvents.shift();
          }
          pendingEvents.push({
            type: 'thunder',
            kind: activeStormKind,
            distanceM: storm.distanceM,
            delayS: storm.thunderDelayS,
            azimuthRad: storm.azimuthRad,
            intensity: storm.intensity,
            timestampS: simTime,
          });
        }

        if (boltTimelineTimer >= 0) {
          boltTimelineTimer += stepDt;
          // Multi-return-stroke envelope (0..0.28s)
          let strokeAmp = 0;
          if (boltTimelineTimer < 0.05) strokeAmp = 1.0;
          else if (boltTimelineTimer < 0.09) strokeAmp = 0.2;
          else if (boltTimelineTimer < 0.14) strokeAmp = 0.78;
          else if (boltTimelineTimer < 0.18) strokeAmp = 0.15;
          else if (boltTimelineTimer < 0.24) strokeAmp = 0.46;
          else if (boltTimelineTimer < 0.34) strokeAmp = lerp(0.3, 0, (boltTimelineTimer - 0.24) / 0.1);
          else boltTimelineTimer = -1;

          skyFlash = clamp01(strokeAmp * (0.45 + 0.55 * storm.intensity));
          cloudGlowMat.opacity = cfg.cloudFlash ? skyFlash * 0.85 : 0;
          boltMat.opacity = activeStormKind === 'cloud-to-ground' ? strokeAmp : 0;
        } else {
          skyFlash = Math.max(0, skyFlash - stepDt * 4.5);
          cloudGlowMat.opacity = cfg.cloudFlash ? skyFlash * 0.85 : 0;
          boltMat.opacity = 0;
        }
      }
    } else {
      skyFlash = Math.max(0, skyFlash - stepDt * 4.5);
      cloudGlowMat.opacity = 0;
      boltMat.opacity = 0;
    }
  }

  function setQuality(tier) {
    currentQuality = resolveQualityTier(tier);
    const maxPts = QUALITY_CONFIG[currentQuality].maxLightningPoints;
    if (boltGeo.drawRange.count > maxPts) {
      boltGeo.setDrawRange(0, maxPts);
    }
  }

  function setReducedMotion(flag) {
    isReducedMotion = Boolean(flag);
    if (isReducedMotion) {
      boltMat.opacity = 0;
      boltGeo.setDrawRange(0, 0);
      skyFlash = Math.min(skyFlash, 0.16);
    }
  }

  function getSkyFlash() {
    return skyFlash;
  }

  function getState() {
    const cfg = QUALITY_CONFIG[currentQuality];
    return {
      quality: currentQuality,
      reducedMotion: isReducedMotion,
      disposed,
      activeParticles: lastActiveParticles,
      groundedParticles: lastGroundedParticles,
      maxParticles: cfg.maxParticles,
      lightningPoints: boltGeo.drawRange.count,
      maxLightningPoints: cfg.maxLightningPoints,
      skyFlash,
      lastPhenology,
      lastStorm,
    };
  }

  function drainEvents() {
    if (pendingEvents.length === 0) return [];
    return pendingEvents.splice(0, pendingEvents.length);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    skyFlash = 0;
    lastActiveParticles = 0;
    lastGroundedParticles = 0;
    lastPhenology = null;
    lastStorm = null;
    boltGeo.setDrawRange(0, 0);
    pendingEvents.length = 0;
    for (const mesh of Object.values(leafMeshes)) mesh.dispose?.();
    for (const geo of geometries) geo.dispose();
    for (const mat of materials) mat.dispose();
    for (const tex of textures) tex.dispose();
    root.clear();
  }

  return {
    root,
    update,
    setQuality,
    setReducedMotion,
    getSkyFlash,
    getState,
    drainEvents,
    dispose,
  };
}
