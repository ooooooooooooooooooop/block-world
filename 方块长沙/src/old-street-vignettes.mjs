import * as THREE from 'three';
import { QUALITY_TIERS } from './quality-governor.mjs';

export const VIGNETTE_KINDS = Object.freeze([
  'noodle-steam',
  'stinky-tofu-smoke',
  'sugar-oil-baba',
  'bbq-charcoal',
  'street-performer',
  'teahouse-zipai',
]);

export const PERFORMER_STYLES = Object.freeze([
  'guitar',
  'erhu',
  'changsha-tanci',
  'huaguxi',
]);

export const TEAHOUSE_ACTIVITIES = Object.freeze([
  'zipai',
  'mahjong',
  'enamel-tea',
]);

export const QUALITY_PROFILES = Object.freeze({
  ultra: Object.freeze({
    maxParticlesPerEmitter: 28,
    maxSparksPerBbq: 16,
    activationRadius: 110,
    spawnScale: 1.0,
  }),
  high: Object.freeze({
    maxParticlesPerEmitter: 20,
    maxSparksPerBbq: 12,
    activationRadius: 85,
    spawnScale: 0.85,
  }),
  medium: Object.freeze({
    maxParticlesPerEmitter: 12,
    maxSparksPerBbq: 8,
    activationRadius: 60,
    spawnScale: 0.65,
  }),
  low: Object.freeze({
    maxParticlesPerEmitter: 6,
    maxSparksPerBbq: 4,
    activationRadius: 40,
    spawnScale: 0.45,
  }),
});

export const PROVENANCE_RECORDS = Object.freeze({
  'noodle-steam': Object.freeze({
    provenance: 'authored-local',
    sourceUrl: null,
    note: '待核实：长沙老街粉店常规营业时段、早餐高峰曲线及堂食落座提示（未核实价格置 null）',
  }),
  'stinky-tofu-smoke': Object.freeze({
    provenance: 'authored-local',
    sourceUrl: null,
    note: '待核实：长沙老街臭豆腐油锅摊常规营业时段与贴屋檐油烟滞留观感（未核实价格置 null）',
  }),
  'sugar-oil-baba': Object.freeze({
    provenance: 'authored-local',
    sourceUrl: null,
    note: '待核实：长沙老街糖油粑粑摊常规营业时段与焦糖热汽观感（未核实价格置 null）',
  }),
  'bbq-charcoal': Object.freeze({
    provenance: 'authored-local',
    sourceUrl: null,
    note: '待核实：长沙老街夜宵炭火烧烤跨午夜营业时段与堂食落座提示（未核实价格置 null）',
  }),
  'street-performer': Object.freeze({
    provenance: 'authored-local',
    sourceUrl: null,
    note: '待核实：长沙老街街头弹唱/二胡/长沙弹词/湖南花鼓戏演出时段及自愿打赏提示（未核实金额置 null）',
  }),
  'teahouse-zipai': Object.freeze({
    provenance: 'authored-local',
    sourceUrl: null,
    note: '待核实：长沙老茶馆字牌跑胡子/麻将/搪瓷杯茶午后聚集时段与茶位费（未核实价格置 null）',
  }),
});

const PERFORMER_STYLE_META = Object.freeze({
  guitar: Object.freeze({ pose: 'strum', tempoMin: 84, tempoMax: 108 }),
  erhu: Object.freeze({ pose: 'bow', tempoMin: 66, tempoMax: 82 }),
  'changsha-tanci': Object.freeze({ pose: 'clapper', tempoMin: 92, tempoMax: 114 }),
  huaguxi: Object.freeze({ pose: 'sing', tempoMin: 100, tempoMax: 124 }),
});

const TEAHOUSE_POSES = Object.freeze(['shuffle', 'slap-card', 'sip']);

const LOCALIZED_STRINGS = Object.freeze({
  'zh-CN': Object.freeze({
    'vignette.noodle-steam': '老街米粉汤锅',
    'vignette.stinky-tofu-smoke': '油锅臭豆腐摊',
    'vignette.sugar-oil-baba': '焦糖糖油粑粑锅',
    'vignette.bbq-charcoal': '夜宵炭火烧烤摊',
    'vignette.street-performer': '巷口街头艺人',
    'vignette.teahouse-zipai': '老茶馆字牌茶座',
    'performer.guitar': '吉他弹唱',
    'performer.erhu': '二胡拉弦',
    'performer.changsha-tanci': '长沙弹词',
    'performer.huaguxi': '湖南花鼓戏片段',
    'teahouse.zipai': '字牌跑胡子',
    'teahouse.mahjong': '麻将桌',
    'teahouse.enamel-tea': '搪瓷杯清茶',
    'interact.sit.noodle': '坐下嗦粉',
    'interact.watch.tofu': '看炸臭豆腐',
    'interact.watch.baba': '看熬糖油粑粑',
    'interact.sit.bbq': '坐下吃夜宵',
    'interact.tip.performer': '驻足打赏',
    'interact.sit.teahouse': '落座喝茶看牌',
    'audio.noodle-broth-simmer': '骨汤滚沸与捞粉声',
    'audio.oil-sizzle': '油锅滋滋与铁铲按压声',
    'audio.syrup-simmer': '糖浆咕嘟与锅铲翻动声',
    'audio.charcoal-crackle': '炭火噼啪与扇风呼响',
    'audio.street-music': '街头曲艺与弹唱声',
    'audio.teahouse-chatter': '洗牌落桌与茶馆闲谈声',
  }),
  en: Object.freeze({
    'vignette.noodle-steam': 'Old-Street Rice Noodle Kettle',
    'vignette.stinky-tofu-smoke': 'Stinky Tofu Oil-Pan Stall',
    'vignette.sugar-oil-baba': 'Sugar-Oil Baba Griddle',
    'vignette.bbq-charcoal': 'Late-Night Charcoal BBQ',
    'vignette.street-performer': 'Alley Street Performer',
    'vignette.teahouse-zipai': 'Old Teahouse Zipai Table',
    'performer.guitar': 'Acoustic Guitar Singing',
    'performer.erhu': 'Erhu Fiddle',
    'performer.changsha-tanci': 'Changsha Tanci Ballad',
    'performer.huaguxi': 'Hunan Huaguxi Excerpt',
    'teahouse.zipai': 'Zipai Paohuzi Cards',
    'teahouse.mahjong': 'Mahjong Table',
    'teahouse.enamel-tea': 'Enamel-Mug Tea',
    'interact.sit.noodle': 'Sit by the noodle pot',
    'interact.watch.tofu': 'Watch tofu frying',
    'interact.watch.baba': 'Watch sugar-oil baba simmering',
    'interact.sit.bbq': 'Sit by the charcoal grill',
    'interact.tip.performer': 'Leave a tip',
    'interact.sit.teahouse': 'Sit for tea and cards',
    'audio.noodle-broth-simmer': 'Simmering noodle broth and ladle clink',
    'audio.oil-sizzle': 'Deep-fryer sizzle and skimmer press',
    'audio.syrup-simmer': 'Caramel syrup simmer and spatula turn',
    'audio.charcoal-crackle': 'Charcoal crackle and fan whoosh',
    'audio.street-music': 'Street ballad and instrument melody',
    'audio.teahouse-chatter': 'Card shuffle, table slap, and teahouse chatter',
  }),
});

export function localize(key, locale = 'zh-CN') {
  if (typeof key !== 'string' || !key) return '';
  const lang = typeof locale === 'string' && locale.toLowerCase().startsWith('en') ? 'en' : 'zh-CN';
  const table = LOCALIZED_STRINGS[lang];
  if (Object.hasOwn(table, key)) return table[key];
  const fallback = LOCALIZED_STRINGS['zh-CN'];
  return Object.hasOwn(fallback, key) ? fallback[key] : key;
}

function clamp(v, lo, hi) {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0, edge1, x) {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function normalizeHour(hour) {
  if (!Number.isFinite(hour)) return 12;
  const wrapped = ((hour % 24) + 24) % 24;
  return wrapped === 24 ? 0 : wrapped;
}

function createPrng(seed) {
  let s = (Number.isFinite(seed) ? Math.floor(seed) : 1337) >>> 0;
  if (s === 0) s = 0x9e3779b9;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function parsePosition(raw) {
  if (Array.isArray(raw)) {
    return {
      x: Number.isFinite(raw[0]) ? raw[0] : 0,
      y: Number.isFinite(raw[1]) ? raw[1] : 0,
      z: Number.isFinite(raw[2]) ? raw[2] : 0,
    };
  }
  if (raw && typeof raw === 'object') {
    return {
      x: Number.isFinite(raw.x) ? raw.x : 0,
      y: Number.isFinite(raw.y) ? raw.y : 0,
      z: Number.isFinite(raw.z) ? raw.z : 0,
    };
  }
  return { x: 0, y: 0, z: 0 };
}

function parseCameraPosition(raw) {
  if (!raw) return null;
  if (Array.isArray(raw)) {
    if (!Number.isFinite(raw[0]) || !Number.isFinite(raw[1]) || !Number.isFinite(raw[2])) return null;
    return { x: raw[0], y: raw[1], z: raw[2] };
  }
  if (typeof raw === 'object') {
    if (!Number.isFinite(raw.x) || !Number.isFinite(raw.y) || !Number.isFinite(raw.z)) return null;
    return { x: raw.x, y: raw.y, z: raw.z };
  }
  return null;
}

function parseWind(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return { x: clamp(raw, -12, 12), z: 0 };
  }
  if (Array.isArray(raw)) {
    const x = Number.isFinite(raw[0]) ? raw[0] : 0;
    const z = Number.isFinite(raw.length >= 3 ? raw[2] : raw[1]) ? (raw.length >= 3 ? raw[2] : raw[1]) : 0;
    return { x: clamp(x, -12, 12), z: clamp(z, -12, 12) };
  }
  if (raw && typeof raw === 'object') {
    const x = Number.isFinite(raw.x) ? raw.x : 0;
    const z = Number.isFinite(raw.z) ? raw.z : 0;
    return { x: clamp(x, -12, 12), z: clamp(z, -12, 12) };
  }
  return { x: 0.25, z: 0.08 };
}

function parseRainFactor(weather) {
  if (typeof weather === 'number') return clamp(weather, 0, 1);
  if (typeof weather === 'string') {
    const w = weather.toLowerCase();
    if (w.includes('storm') || w.includes('heavy')) return 1.0;
    if (w.includes('rain')) return 0.8;
    if (w.includes('drizzle') || w.includes('shower')) return 0.5;
    if (w.includes('mist') || w.includes('fog') || w.includes('humid')) return 0.35;
    return 0;
  }
  if (weather && typeof weather === 'object') {
    if (Number.isFinite(weather.rain)) return clamp(weather.rain, 0, 1);
    if (Number.isFinite(weather.intensity) && String(weather.kind ?? weather.type ?? '').toLowerCase().includes('rain')) {
      return clamp(weather.intensity, 0, 1);
    }
    return parseRainFactor(weather.kind ?? weather.type ?? weather.name ?? '');
  }
  return 0;
}

function evaluateWindowBell(h, start, peakStart, peakEnd, end) {
  if (h <= start || h >= end) return 0;
  if (h < peakStart) return smoothstep(start, peakStart, h);
  if (h <= peakEnd) return 1;
  return 1 - smoothstep(peakEnd, end, h);
}

/**
 * Operating-hour intensity curve for each Changsha old-street vignette kind.
 * Strictly returns 0 outside operating hours.
 */
export function evaluateOperatingIntensity(kind, hour) {
  const h = normalizeHour(hour);
  switch (kind) {
    case 'noodle-steam': {
      // Breakfast rush peak (06:00-10:30), lunch (10:30-14:00), light supper (17:00-21:00)
      if (h < 5.75 || h >= 21.0) return 0;
      const breakfast = evaluateWindowBell(h, 5.75, 6.75, 9.25, 10.75);
      const lunch = 0.65 * evaluateWindowBell(h, 10.25, 11.5, 13.0, 14.0);
      const supper = 0.45 * evaluateWindowBell(h, 17.0, 18.0, 19.75, 21.0);
      return clamp(Math.max(breakfast, lunch, supper), 0, 1);
    }
    case 'stinky-tofu-smoke': {
      // Late morning through late evening (10:30-23:30)
      if (h < 10.5 || h >= 23.5) return 0;
      const dayBase = 0.55 * evaluateWindowBell(h, 10.5, 11.5, 22.5, 23.5);
      const eveningPeak = evaluateWindowBell(h, 15.0, 17.5, 21.5, 23.5);
      return clamp(Math.max(dayBase, eveningPeak), 0, 1);
    }
    case 'sugar-oil-baba': {
      // Morning-to-evening snack stall (08:00-21:30)
      if (h < 8.0 || h >= 21.5) return 0;
      const morning = 0.85 * evaluateWindowBell(h, 8.0, 9.0, 11.0, 12.5);
      const afternoon = evaluateWindowBell(h, 13.5, 15.0, 18.5, 21.5);
      const midday = 0.4 * evaluateWindowBell(h, 11.5, 12.25, 13.5, 14.5);
      return clamp(Math.max(morning, afternoon, midday), 0, 1);
    }
    case 'bbq-charcoal': {
      // Night-snack BBQ wrapping across midnight (18:00-02:30)
      const shifted = h < 6 ? h + 24 : h;
      if (shifted < 18.0 || shifted >= 26.5) return 0;
      return clamp(evaluateWindowBell(shifted, 18.0, 19.75, 25.0, 26.5), 0, 1);
    }
    case 'street-performer': {
      // Afternoon and evening street repertoire (14:00-22:30)
      if (h < 14.0 || h >= 22.5) return 0;
      const afternoon = 0.55 * evaluateWindowBell(h, 14.0, 15.0, 17.0, 18.0);
      const evening = evaluateWindowBell(h, 16.5, 18.0, 21.25, 22.5);
      return clamp(Math.max(afternoon, evening), 0, 1);
    }
    case 'teahouse-zipai': {
      // Old teahouse: morning warm-up, strong afternoon peak, evening wind-down (09:00-21:30)
      if (h < 9.0 || h >= 21.5) return 0;
      const morning = 0.55 * evaluateWindowBell(h, 9.0, 9.75, 11.25, 12.25);
      const afternoon = evaluateWindowBell(h, 12.0, 13.5, 18.0, 20.0);
      const evening = 0.45 * evaluateWindowBell(h, 18.5, 19.25, 20.5, 21.5);
      return clamp(Math.max(morning, afternoon, evening), 0, 1);
    }
    default:
      return 0;
  }
}

function buildSoftNoiseTexture(createCanvas, mode = 'puff') {
  const size = 64;
  if (typeof createCanvas === 'function') {
    try {
      const canvas = createCanvas(size, size);
      if (canvas) {
        if (typeof canvas.width === 'number') canvas.width = size;
        if (typeof canvas.height === 'number') canvas.height = size;
        const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
        if (ctx) {
          ctx.clearRect?.(0, 0, size, size);
          const half = size * 0.5;
          if (typeof ctx.createRadialGradient === 'function') {
            const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
            if (mode === 'spark') {
              grad.addColorStop(0, 'rgba(255,255,255,1)');
              grad.addColorStop(0.3, 'rgba(255,235,170,0.9)');
              grad.addColorStop(0.7, 'rgba(255,140,40,0.35)');
              grad.addColorStop(1, 'rgba(255,90,10,0)');
            } else if (mode === 'glow') {
              grad.addColorStop(0, 'rgba(255,245,220,0.95)');
              grad.addColorStop(0.45, 'rgba(255,180,100,0.45)');
              grad.addColorStop(1, 'rgba(255,120,40,0)');
            } else {
              grad.addColorStop(0, 'rgba(255,255,255,0.88)');
              grad.addColorStop(0.42, 'rgba(248,250,252,0.52)');
              grad.addColorStop(0.76, 'rgba(235,240,245,0.16)');
              grad.addColorStop(1, 'rgba(230,235,240,0)');
            }
            ctx.fillStyle = grad;
            ctx.fillRect?.(0, 0, size, size);
          }
          if (mode === 'puff' && typeof ctx.beginPath === 'function' && typeof ctx.arc === 'function') {
            const rand = createPrng(mode === 'puff' ? 4099 : 8191);
            for (let i = 0; i < 10; i++) {
              const ang = rand() * Math.PI * 2;
              const rad = (0.08 + rand() * 0.22) * size;
              const cx = half + Math.cos(ang) * rad;
              const cy = half + Math.sin(ang) * rad;
              const r = (0.12 + rand() * 0.16) * size;
              ctx.fillStyle = `rgba(255,255,255,${(0.06 + rand() * 0.08).toFixed(3)})`;
              ctx.beginPath();
              ctx.arc(cx, cy, r, 0, Math.PI * 2);
              ctx.fill?.();
            }
          }
          const tex = new THREE.CanvasTexture(canvas);
          tex.needsUpdate = true;
          tex.wrapS = THREE.ClampToEdgeWrapping;
          tex.wrapT = THREE.ClampToEdgeWrapping;
          return tex;
        }
      }
    } catch {
      // Fall through to deterministic DataTexture when injected createCanvas fails.
    }
  }

  const data = new Uint8Array(size * size * 4);
  const half = (size - 1) * 0.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (x - half) / half;
      const ny = (y - half) / half;
      const r = Math.hypot(nx, ny);
      let a = 0;
      if (r < 1) {
        if (mode === 'spark') {
          a = Math.pow(1 - r, 2.2);
        } else if (mode === 'glow') {
          a = Math.pow(1 - r, 1.8);
        } else {
          const lobe = 0.85 + 0.15 * Math.sin(nx * 5.2 + ny * 3.7) * Math.cos(ny * 4.3 - nx * 2.9);
          a = clamp(Math.pow(1 - r, 1.65) * lobe, 0, 1);
        }
      }
      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = Math.round(a * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.needsUpdate = true;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function createInstancedQuadMaterial(texture, blending) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: texture },
    },
    vertexShader: [
      'attribute float aOpacity;',
      'attribute vec3 aTint;',
      'varying vec2 vUv;',
      'varying float vOpacity;',
      'varying vec3 vTint;',
      'void main() {',
      '  vUv = uv;',
      '  vOpacity = aOpacity;',
      '  vTint = aTint;',
      '  vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);',
      '  gl_Position = projectionMatrix * mvPosition;',
      '}',
    ].join('\n'),
    fragmentShader: [
      'uniform sampler2D uMap;',
      'varying vec2 vUv;',
      'varying float vOpacity;',
      'varying vec3 vTint;',
      'void main() {',
      '  vec4 tex = texture2D(uMap, vUv);',
      '  float alpha = tex.a * vOpacity;',
      '  if (alpha < 0.004) discard;',
      '  gl_FragColor = vec4(tex.rgb * vTint, alpha);',
      '}',
    ].join('\n'),
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending,
  });
}

const HEAT_SOURCE_OFFSETS = Object.freeze({
  'noodle-steam': Object.freeze([0.0, 0.92, 0.0]),
  'stinky-tofu-smoke': Object.freeze([0.22, 0.94, 0.0]),
  'sugar-oil-baba': Object.freeze([0.18, 0.90, 0.0]),
  'bbq-charcoal': Object.freeze([0.0, 0.84, 0.0]),
  'street-performer': Object.freeze([0.0, 0.0, 0.0]),
  'teahouse-zipai': Object.freeze([0.0, 0.78, 0.0]),
});

/**
 * Local [dx, dy, dz] offset (before facing rotation) from stall origin to
 * the top surface center of its heat/steam source (pot, charcoal grill, kettle).
 * All offsets are authored estimates aligned with old-street-stalls.mjs.
 */
export function getHeatSourceOffset(kind) {
  const off = HEAT_SOURCE_OFFSETS[kind];
  return off ? [off[0], off[1], off[2]] : [0, 0, 0];
}

const EMITTER_CONFIGS = Object.freeze({
  'noodle-steam': Object.freeze({
    color: [0.95, 0.96, 0.98],
    baseOpacity: 0.52,
    spawnRate: 8.5,
    lifeMin: 1.3,
    lifeMax: 2.2,
    vyMin: 0.95,
    vyMax: 1.5,
    sizeStart: 0.24,
    sizeEnd: 0.92,
    spreadRadius: 0.22,
    windWeight: 0.42,
    eaveHeight: 0,
    rainDensityMul: 1.4,
    rainLifeMul: 1.45,
    audioCategory: 'noodle-broth-simmer',
    audioMaxDist: 22,
    interactionKind: 'sit',
    interactionLabelKey: 'interact.sit.noodle',
    hasGlow: false,
    hasSparks: false,
  }),
  'stinky-tofu-smoke': Object.freeze({
    color: [0.56, 0.65, 0.74],
    baseOpacity: 0.48,
    spawnRate: 5.5,
    lifeMin: 3.1,
    lifeMax: 4.6,
    vyMin: 0.35,
    vyMax: 0.62,
    sizeStart: 0.28,
    sizeEnd: 1.35,
    spreadRadius: 0.26,
    windWeight: 0.78,
    eaveHeight: 2.55,
    rainDensityMul: 1.28,
    rainLifeMul: 1.35,
    audioCategory: 'oil-sizzle',
    audioMaxDist: 24,
    interactionKind: 'watch',
    interactionLabelKey: 'interact.watch.tofu',
    hasGlow: false,
    hasSparks: false,
  }),
  'sugar-oil-baba': Object.freeze({
    color: [0.96, 0.88, 0.75],
    baseOpacity: 0.44,
    spawnRate: 5.8,
    lifeMin: 1.9,
    lifeMax: 3.0,
    vyMin: 0.55,
    vyMax: 0.9,
    sizeStart: 0.22,
    sizeEnd: 0.88,
    spreadRadius: 0.2,
    windWeight: 0.52,
    eaveHeight: 0,
    rainDensityMul: 1.32,
    rainLifeMul: 1.38,
    audioCategory: 'syrup-simmer',
    audioMaxDist: 20,
    interactionKind: 'watch',
    interactionLabelKey: 'interact.watch.baba',
    hasGlow: true,
    glowColor: [0.95, 0.58, 0.18],
    glowScale: 0.82,
    glowBaseOpacity: 0.42,
    glowPulseHz: 0.75,
    hasSparks: false,
  }),
  'bbq-charcoal': Object.freeze({
    color: [0.64, 0.67, 0.72],
    baseOpacity: 0.46,
    spawnRate: 6.4,
    lifeMin: 2.3,
    lifeMax: 3.6,
    vyMin: 0.68,
    vyMax: 1.15,
    sizeStart: 0.25,
    sizeEnd: 1.22,
    spreadRadius: 0.34,
    windWeight: 0.68,
    eaveHeight: 0,
    rainDensityMul: 1.25,
    rainLifeMul: 1.3,
    audioCategory: 'charcoal-crackle',
    audioMaxDist: 28,
    interactionKind: 'sit',
    interactionLabelKey: 'interact.sit.bbq',
    hasGlow: true,
    glowColor: [1.0, 0.34, 0.08],
    glowScale: 1.05,
    glowBaseOpacity: 0.62,
    glowPulseHz: 0.55,
    hasSparks: true,
  }),
  'street-performer': Object.freeze({
    color: null,
    baseOpacity: 0,
    spawnRate: 0,
    audioCategory: 'street-music',
    audioMaxDist: 38,
    interactionKind: 'tip',
    interactionLabelKey: 'interact.tip.performer',
    hasGlow: false,
    hasSparks: false,
  }),
  'teahouse-zipai': Object.freeze({
    color: [0.92, 0.94, 0.95],
    baseOpacity: 0.26,
    spawnRate: 1.6,
    lifeMin: 1.4,
    lifeMax: 2.3,
    vyMin: 0.32,
    vyMax: 0.52,
    sizeStart: 0.1,
    sizeEnd: 0.36,
    spreadRadius: 0.08,
    windWeight: 0.35,
    eaveHeight: 0,
    rainDensityMul: 1.25,
    rainLifeMul: 1.3,
    audioCategory: 'teahouse-chatter',
    audioMaxDist: 26,
    interactionKind: 'sit',
    interactionLabelKey: 'interact.sit.teahouse',
    hasGlow: false,
    hasSparks: false,
  }),
});

export function createOldStreetVignettes(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  let currentQuality = QUALITY_TIERS.includes(opts.quality) ? opts.quality : 'high';
  let reducedMotion = Boolean(opts.reducedMotion);
  let disposed = false;
  let elapsedTime = 0;
  let lastHour = 12;

  const rawSites = Array.isArray(opts.sites) ? opts.sites : [];
  const sites = [];

  for (let i = 0; i < rawSites.length; i++) {
    const raw = rawSites[i];
    if (!raw || typeof raw !== 'object') continue;
    if (!VIGNETTE_KINDS.includes(raw.kind)) continue;
    const seed = Number.isFinite(raw.seed) ? Math.floor(raw.seed) : (i + 1) * 7919;
    const rand = createPrng(seed);
    const position = parsePosition(raw.position);
    const facing = Number.isFinite(raw.facing) ? raw.facing : 0;
    const cfg = EMITTER_CONFIGS[raw.kind];
    const [hdx, hdy, hdz] = getHeatSourceOffset(raw.kind);
    const cosF = Math.cos(facing);
    const sinF = Math.sin(facing);
    const heatWorldOffset = {
      x: hdx * cosF + hdz * sinF,
      y: hdy,
      z: -hdx * sinF + hdz * cosF,
    };

    const site = {
      id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `${raw.kind}-${i}`,
      kind: raw.kind,
      position,
      facing,
      heatWorldOffset,
      seed,
      rand,
      cfg,
      scheduleIntensity: 0,
      distance: null,
      active: false,
      spawnCarry: 0,
      smokePoolOffset: 0,
      smokePoolCap: 0,
      sparkPoolOffset: 0,
      sparkPoolCap: 0,
      // BBQ fan-gust state
      fanCooldown: 3.5 + rand() * 5.0,
      fanGustRemaining: 0,
      // Performer state
      style: null,
      pose: null,
      tempo: null,
      beatPhase: rand(),
      // Teahouse state
      activity: null,
      poseTimer: 1.8 + rand() * 2.2,
      poseIndex: Math.floor(rand() * TEAHOUSE_POSES.length),
      climaxCooldown: 5.0 + rand() * 7.0,
      climaxRemaining: 0,
      climaxStrength: 0,
      // Audio cache
      audioGain: 0,
      accentEvent: null,
    };

    if (raw.kind === 'street-performer') {
      const style = PERFORMER_STYLES.includes(raw.style)
        ? raw.style
        : PERFORMER_STYLES[Math.floor(rand() * PERFORMER_STYLES.length)];
      const meta = PERFORMER_STYLE_META[style];
      site.style = style;
      site.pose = meta.pose;
      site.tempo = Math.round(meta.tempoMin + rand() * (meta.tempoMax - meta.tempoMin));
    } else if (raw.kind === 'teahouse-zipai') {
      site.activity = TEAHOUSE_ACTIVITIES.includes(raw.activity)
        ? raw.activity
        : TEAHOUSE_ACTIVITIES[Math.floor(rand() * TEAHOUSE_ACTIVITIES.length)];
      site.pose = TEAHOUSE_POSES[site.poseIndex];
      site.tempo = Math.round(52 + rand() * 24);
    }

    sites.push(site);
  }

  // Compute fixed pool capacities based on ultra tier so runtime never reallocates.
  const ultraProfile = QUALITY_PROFILES.ultra;
  let totalSmokeSlots = 0;
  let totalGlowSlots = 0;
  let totalSparkSlots = 0;

  for (let i = 0; i < sites.length; i++) {
    const s = sites[i];
    if (s.cfg.spawnRate > 0) {
      s.smokePoolOffset = totalSmokeSlots;
      s.smokePoolCap = s.kind === 'teahouse-zipai'
        ? Math.max(4, Math.floor(ultraProfile.maxParticlesPerEmitter * 0.25))
        : ultraProfile.maxParticlesPerEmitter;
      totalSmokeSlots += s.smokePoolCap;
    }
    if (s.cfg.hasGlow) {
      totalGlowSlots += 1;
    }
    if (s.cfg.hasSparks) {
      s.sparkPoolOffset = totalSparkSlots;
      s.sparkPoolCap = ultraProfile.maxSparksPerBbq;
      totalSparkSlots += s.sparkPoolCap;
    }
  }

  // Pre-allocated flat typed-array particle pools (zero per-frame heap allocation).
  const smokeAlive = new Uint8Array(totalSmokeSlots);
  const smokeAge = new Float32Array(totalSmokeSlots);
  const smokeLife = new Float32Array(totalSmokeSlots);
  const smokePx = new Float32Array(totalSmokeSlots);
  const smokePy = new Float32Array(totalSmokeSlots);
  const smokePz = new Float32Array(totalSmokeSlots);
  const smokeVx = new Float32Array(totalSmokeSlots);
  const smokeVy = new Float32Array(totalSmokeSlots);
  const smokeVz = new Float32Array(totalSmokeSlots);
  const smokeSize0 = new Float32Array(totalSmokeSlots);
  const smokeSize1 = new Float32Array(totalSmokeSlots);
  const smokeSpin = new Float32Array(totalSmokeSlots);
  const smokeSpinRate = new Float32Array(totalSmokeSlots);
  const smokeBaseAlpha = new Float32Array(totalSmokeSlots);

  const sparkAlive = new Uint8Array(totalSparkSlots);
  const sparkAge = new Float32Array(totalSparkSlots);
  const sparkLife = new Float32Array(totalSparkSlots);
  const sparkPx = new Float32Array(totalSparkSlots);
  const sparkPy = new Float32Array(totalSparkSlots);
  const sparkPz = new Float32Array(totalSparkSlots);
  const sparkVx = new Float32Array(totalSparkSlots);
  const sparkVy = new Float32Array(totalSparkSlots);
  const sparkVz = new Float32Array(totalSparkSlots);
  const sparkSize = new Float32Array(totalSparkSlots);

  // Scene graph & GPU resources.
  const root = new THREE.Group();
  root.name = 'old-street-vignettes';

  const ownedGeometries = [];
  const ownedMaterials = [];
  const ownedTextures = [];

  const puffTexture = totalSmokeSlots > 0 ? buildSoftNoiseTexture(opts.createCanvas, 'puff') : null;
  const glowTexture = totalGlowSlots > 0 ? buildSoftNoiseTexture(opts.createCanvas, 'glow') : null;
  const sparkTexture = totalSparkSlots > 0 ? buildSoftNoiseTexture(opts.createCanvas, 'spark') : null;
  if (puffTexture) ownedTextures.push(puffTexture);
  if (glowTexture) ownedTextures.push(glowTexture);
  if (sparkTexture) ownedTextures.push(sparkTexture);

  let smokeMesh = null;
  let smokeOpacityAttr = null;
  let smokeTintAttr = null;

  if (totalSmokeSlots > 0) {
    const geom = new THREE.PlaneGeometry(1, 1);
    const opacities = new Float32Array(totalSmokeSlots);
    const tints = new Float32Array(totalSmokeSlots * 3);
    smokeOpacityAttr = new THREE.InstancedBufferAttribute(opacities, 1);
    smokeTintAttr = new THREE.InstancedBufferAttribute(tints, 3);
    smokeOpacityAttr.setUsage(THREE.DynamicDrawUsage);
    smokeTintAttr.setUsage(THREE.DynamicDrawUsage);
    geom.setAttribute('aOpacity', smokeOpacityAttr);
    geom.setAttribute('aTint', smokeTintAttr);

    const mat = createInstancedQuadMaterial(puffTexture, THREE.NormalBlending);
    smokeMesh = new THREE.InstancedMesh(geom, mat, totalSmokeSlots);
    smokeMesh.name = 'vignette-smoke-pool';
    smokeMesh.count = 0;
    smokeMesh.frustumCulled = false;
    smokeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    root.add(smokeMesh);

    ownedGeometries.push(geom);
    ownedMaterials.push(mat);
  }

  let glowMesh = null;
  let glowOpacityAttr = null;
  let glowTintAttr = null;

  if (totalGlowSlots > 0) {
    const geom = new THREE.PlaneGeometry(1, 1);
    const opacities = new Float32Array(totalGlowSlots);
    const tints = new Float32Array(totalGlowSlots * 3);
    glowOpacityAttr = new THREE.InstancedBufferAttribute(opacities, 1);
    glowTintAttr = new THREE.InstancedBufferAttribute(tints, 3);
    glowOpacityAttr.setUsage(THREE.DynamicDrawUsage);
    glowTintAttr.setUsage(THREE.DynamicDrawUsage);
    geom.setAttribute('aOpacity', glowOpacityAttr);
    geom.setAttribute('aTint', glowTintAttr);

    const mat = createInstancedQuadMaterial(glowTexture, THREE.AdditiveBlending);
    glowMesh = new THREE.InstancedMesh(geom, mat, totalGlowSlots);
    glowMesh.name = 'vignette-emissive-glow-pool';
    glowMesh.count = 0;
    glowMesh.frustumCulled = false;
    glowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    root.add(glowMesh);

    ownedGeometries.push(geom);
    ownedMaterials.push(mat);
  }

  let sparkMesh = null;
  let sparkOpacityAttr = null;
  let sparkTintAttr = null;

  if (totalSparkSlots > 0) {
    const geom = new THREE.PlaneGeometry(1, 1);
    const opacities = new Float32Array(totalSparkSlots);
    const tints = new Float32Array(totalSparkSlots * 3);
    sparkOpacityAttr = new THREE.InstancedBufferAttribute(opacities, 1);
    sparkTintAttr = new THREE.InstancedBufferAttribute(tints, 3);
    sparkOpacityAttr.setUsage(THREE.DynamicDrawUsage);
    sparkTintAttr.setUsage(THREE.DynamicDrawUsage);
    geom.setAttribute('aOpacity', sparkOpacityAttr);
    geom.setAttribute('aTint', sparkTintAttr);

    const mat = createInstancedQuadMaterial(sparkTexture, THREE.AdditiveBlending);
    sparkMesh = new THREE.InstancedMesh(geom, mat, totalSparkSlots);
    sparkMesh.name = 'vignette-spark-pool';
    sparkMesh.count = 0;
    sparkMesh.frustumCulled = false;
    sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    root.add(sparkMesh);

    ownedGeometries.push(geom);
    ownedMaterials.push(mat);
  }

  // Reusable scratch matrix elements (zero allocations in update loop).
  const _mat = new THREE.Matrix4();

  function writeBillboardMatrix(targetMesh, instanceIndex, px, py, pz, scaleX, scaleY, spin, camPos) {
    let fx = 0;
    let fy = 0;
    let fz = 1;
    if (camPos) {
      fx = camPos.x - px;
      fy = camPos.y - py;
      fz = camPos.z - pz;
      const len = Math.hypot(fx, fy, fz);
      if (len > 1e-5) {
        fx /= len;
        fy /= len;
        fz /= len;
      } else {
        fx = 0;
        fy = 0;
        fz = 1;
      }
    }

    // Compute right = normalize(worldUp x forward)
    let rx = fz;
    let ry = 0;
    let rz = -fx;
    let rLen = Math.hypot(rx, ry, rz);
    if (rLen < 1e-4) {
      rx = 1;
      ry = 0;
      rz = 0;
    } else {
      rx /= rLen;
      rz /= rLen;
    }

    // up = forward x right
    const ux = fy * rz - fz * ry;
    const uy = fz * rx - fx * rz;
    const uz = fx * ry - fy * rx;

    const c = Math.cos(spin);
    const s = Math.sin(spin);
    const bx0 = (rx * c + ux * s) * scaleX;
    const bx1 = (ry * c + uy * s) * scaleX;
    const bx2 = (rz * c + uz * s) * scaleX;

    const by0 = (-rx * s + ux * c) * scaleY;
    const by1 = (-ry * s + uy * c) * scaleY;
    const by2 = (-rz * s + uz * c) * scaleY;

    const e = _mat.elements;
    e[0] = bx0; e[1] = bx1; e[2] = bx2; e[3] = 0;
    e[4] = by0; e[5] = by1; e[6] = by2; e[7] = 0;
    e[8] = fx;  e[9] = fy;  e[10] = fz; e[11] = 0;
    e[12] = px; e[13] = py; e[14] = pz; e[15] = 1;

    targetMesh.setMatrixAt(instanceIndex, _mat);
  }

  function spawnSmokeSlot(site, slotIndex, rainFactor) {
    const cfg = site.cfg;
    const r = site.rand;
    const angle = r() * Math.PI * 2;
    const radius = r() * cfg.spreadRadius;
    const lifeMul = 1 + rainFactor * (cfg.rainLifeMul - 1);
    const densityMul = 1 + rainFactor * (cfg.rainDensityMul - 1);

    smokeAlive[slotIndex] = 1;
    smokeAge[slotIndex] = 0;
    smokeLife[slotIndex] = (cfg.lifeMin + r() * (cfg.lifeMax - cfg.lifeMin)) * lifeMul;
    smokePx[slotIndex] = site.position.x + site.heatWorldOffset.x + Math.cos(angle) * radius;
    smokePy[slotIndex] = site.position.y + site.heatWorldOffset.y + 0.04 + r() * 0.08;
    smokePz[slotIndex] = site.position.z + site.heatWorldOffset.z + Math.sin(angle) * radius;
    smokeVx[slotIndex] = (r() - 0.5) * 0.18;
    smokeVy[slotIndex] = cfg.vyMin + r() * (cfg.vyMax - cfg.vyMin);
    smokeVz[slotIndex] = (r() - 0.5) * 0.18;
    smokeSize0[slotIndex] = cfg.sizeStart * (0.85 + r() * 0.3);
    smokeSize1[slotIndex] = cfg.sizeEnd * (0.85 + r() * 0.35);
    smokeSpin[slotIndex] = r() * Math.PI * 2;
    smokeSpinRate[slotIndex] = (r() - 0.5) * (reducedMotion ? 0.15 : 0.65);
    smokeBaseAlpha[slotIndex] = clamp(cfg.baseOpacity * densityMul * site.scheduleIntensity, 0, 0.92);
  }

  function spawnSparkBurst(site, activeSparkCap, count) {
    const r = site.rand;
    let spawned = 0;
    for (let k = 0; k < activeSparkCap && spawned < count; k++) {
      const idx = site.sparkPoolOffset + k;
      if (sparkAlive[idx]) continue;
      const angle = r() * Math.PI * 2;
      const speedH = 0.25 + r() * 0.75;
      sparkAlive[idx] = 1;
      sparkAge[idx] = 0;
      sparkLife[idx] = 0.45 + r() * 0.65;
      sparkPx[idx] = site.position.x + site.heatWorldOffset.x + (r() - 0.5) * 0.45;
      sparkPy[idx] = site.position.y + site.heatWorldOffset.y + 0.06;
      sparkPz[idx] = site.position.z + site.heatWorldOffset.z + (r() - 0.5) * 0.45;
      sparkVx[idx] = Math.cos(angle) * speedH;
      sparkVy[idx] = 1.6 + r() * 2.0;
      sparkVz[idx] = Math.sin(angle) * speedH;
      sparkSize[idx] = 0.055 + r() * 0.055;
      spawned++;
    }
  }

  function update(dt, ctx = {}) {
    if (disposed) return;

    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;
    const context = ctx && typeof ctx === 'object' ? ctx : {};
    const hour = normalizeHour(context.hour);
    lastHour = hour;
    const rainFactor = parseRainFactor(context.weather);
    const wind = parseWind(context.wind);
    const camPos = parseCameraPosition(context.cameraPosition);
    const profile = QUALITY_PROFILES[currentQuality];

    elapsedTime += safeDt;

    let smokeDrawCount = 0;
    let glowDrawCount = 0;
    let sparkDrawCount = 0;

    for (let i = 0; i < sites.length; i++) {
      const site = sites[i];
      const cfg = site.cfg;
      const sched = evaluateOperatingIntensity(site.kind, hour);
      site.scheduleIntensity = sched;

      let dist = null;
      if (camPos) {
        dist = Math.hypot(
          site.position.x - camPos.x,
          site.position.y - camPos.y,
          site.position.z - camPos.z,
        );
      }
      site.distance = dist;

      const withinRadius = dist === null || dist <= profile.activationRadius;
      const isActive = sched > 0 && withinRadius;
      site.active = isActive;
      site.accentEvent = null;

      // Audio cue gain with smooth distance attenuation.
      if (sched > 0) {
        const maxDist = Math.min(cfg.audioMaxDist, profile.activationRadius);
        const atten = dist === null ? 1 : 1 - smoothstep(4.0, Math.max(5.0, maxDist), dist);
        site.audioGain = clamp(sched * atten, 0, 1);
      } else {
        site.audioGain = 0;
      }

      // 1. Update emitter smoke/steam pool.
      if (site.smokePoolCap > 0) {
        const siteMaxSmoke = site.kind === 'teahouse-zipai'
          ? Math.max(2, Math.min(site.smokePoolCap, Math.floor(profile.maxParticlesPerEmitter * 0.25)))
          : Math.min(site.smokePoolCap, profile.maxParticlesPerEmitter);

        // Trim excess slots if quality was downgraded.
        for (let k = siteMaxSmoke; k < site.smokePoolCap; k++) {
          smokeAlive[site.smokePoolOffset + k] = 0;
        }

        if (isActive && safeDt > 0) {
          const rainSpawnBoost = 1 + rainFactor * (cfg.rainDensityMul - 1);
          const rate = cfg.spawnRate * profile.spawnScale * sched * rainSpawnBoost;
          site.spawnCarry += rate * safeDt;
          while (site.spawnCarry >= 1) {
            site.spawnCarry -= 1;
            let placed = false;
            for (let k = 0; k < siteMaxSmoke; k++) {
              const idx = site.smokePoolOffset + k;
              if (!smokeAlive[idx]) {
                spawnSmokeSlot(site, idx, rainFactor);
                placed = true;
                break;
              }
            }
            if (!placed) {
              site.spawnCarry = 0;
              break;
            }
          }
        } else if (!isActive) {
          site.spawnCarry = 0;
        }

        for (let k = 0; k < siteMaxSmoke; k++) {
          const idx = site.smokePoolOffset + k;
          if (!smokeAlive[idx]) continue;

          if (sched <= 0 || !withinRadius) {
            smokeAlive[idx] = 0;
            continue;
          }

          smokeAge[idx] += safeDt;
          const life = smokeLife[idx];
          if (smokeAge[idx] >= life || life <= 0) {
            smokeAlive[idx] = 0;
            continue;
          }

          const t = smokeAge[idx] / life;
          const relY = smokePy[idx] - site.position.y;
          let vy = smokeVy[idx];
          let windMul = cfg.windWeight;

          // Stinky-tofu oil smoke stalls and lingers horizontally beneath street eaves.
          if (cfg.eaveHeight > 0 && relY >= cfg.eaveHeight) {
            vy *= Math.exp(-3.5 * safeDt);
            smokeVy[idx] = vy;
            windMul *= 1.45;
          }

          smokePx[idx] += (smokeVx[idx] + wind.x * windMul) * safeDt;
          smokePy[idx] += vy * safeDt;
          smokePz[idx] += (smokeVz[idx] + wind.z * windMul) * safeDt;
          smokeSpin[idx] += smokeSpinRate[idx] * safeDt;

          const size = smokeSize0[idx] + (smokeSize1[idx] - smokeSize0[idx]) * Math.pow(t, 0.78);
          const fadeIn = smoothstep(0, 0.14, t);
          const fadeOut = 1 - smoothstep(0.55, 1.0, t);
          const alpha = smokeBaseAlpha[idx] * fadeIn * fadeOut;

          if (alpha > 0.004 && smokeMesh) {
            writeBillboardMatrix(
              smokeMesh,
              smokeDrawCount,
              smokePx[idx],
              smokePy[idx],
              smokePz[idx],
              size,
              size,
              smokeSpin[idx],
              camPos,
            );
            smokeOpacityAttr.array[smokeDrawCount] = alpha;
            const cOff = smokeDrawCount * 3;
            smokeTintAttr.array[cOff] = cfg.color[0];
            smokeTintAttr.array[cOff + 1] = cfg.color[1];
            smokeTintAttr.array[cOff + 2] = cfg.color[2];
            smokeDrawCount++;
          }
        }
      }

      // 2. Update BBQ fan-gust & spark pool.
      let gustBoost = 0;
      if (cfg.hasSparks) {
        const siteMaxSparks = Math.min(site.sparkPoolCap, profile.maxSparksPerBbq);
        for (let k = siteMaxSparks; k < site.sparkPoolCap; k++) {
          sparkAlive[site.sparkPoolOffset + k] = 0;
        }

        if (isActive && safeDt > 0) {
          if (site.fanGustRemaining > 0) {
            site.fanGustRemaining = Math.max(0, site.fanGustRemaining - safeDt);
            gustBoost = 1;
            site.accentEvent = 'fan-gust';
          } else {
            site.fanCooldown -= safeDt * (reducedMotion ? 0.35 : 1.0);
            if (site.fanCooldown <= 0) {
              site.fanGustRemaining = reducedMotion ? 0.35 : 0.75;
              site.fanCooldown = (5.0 + site.rand() * 6.0) * (reducedMotion ? 2.2 : 1.0);
              const burstCount = reducedMotion
                ? Math.max(1, Math.floor(siteMaxSparks * 0.25))
                : Math.max(3, Math.floor(siteMaxSparks * 0.7));
              spawnSparkBurst(site, siteMaxSparks, burstCount);
              gustBoost = 1;
              site.accentEvent = 'fan-gust';
            }
          }
        } else if (!isActive) {
          site.fanGustRemaining = 0;
        }

        for (let k = 0; k < siteMaxSparks; k++) {
          const idx = site.sparkPoolOffset + k;
          if (!sparkAlive[idx]) continue;
          if (sched <= 0 || !withinRadius) {
            sparkAlive[idx] = 0;
            continue;
          }
          sparkAge[idx] += safeDt;
          const life = sparkLife[idx];
          if (sparkAge[idx] >= life || life <= 0) {
            sparkAlive[idx] = 0;
            continue;
          }
          const t = sparkAge[idx] / life;
          sparkVy[idx] -= 1.85 * safeDt;
          sparkPx[idx] += (sparkVx[idx] + wind.x * 0.85) * safeDt;
          sparkPy[idx] += sparkVy[idx] * safeDt;
          sparkPz[idx] += (sparkVz[idx] + wind.z * 0.85) * safeDt;

          const flicker = reducedMotion
            ? 0.85
            : 0.7 + 0.3 * Math.sin(elapsedTime * 28 + idx * 1.7);
          const alpha = clamp((1 - t) * flicker * sched * (reducedMotion ? 0.55 : 0.95), 0, 1);

          if (alpha > 0.004 && sparkMesh) {
            const sz = sparkSize[idx] * (1 - 0.35 * t);
            writeBillboardMatrix(
              sparkMesh,
              sparkDrawCount,
              sparkPx[idx],
              sparkPy[idx],
              sparkPz[idx],
              sz,
              sz * 1.5,
              0,
              camPos,
            );
            sparkOpacityAttr.array[sparkDrawCount] = alpha;
            const cOff = sparkDrawCount * 3;
            sparkTintAttr.array[cOff] = 1.0;
            sparkTintAttr.array[cOff + 1] = 0.65 - 0.3 * t;
            sparkTintAttr.array[cOff + 2] = 0.16;
            sparkDrawCount++;
          }
        }
      }

      // 3. Update emissive additive glow (caramel pan / charcoal embers) without dynamic light objects.
      if (cfg.hasGlow && isActive && glowMesh) {
        const pulseAmp = reducedMotion ? 0.04 : 0.18;
        const pulse = 1 + pulseAmp * Math.sin(elapsedTime * Math.PI * 2 * cfg.glowPulseHz + site.seed * 0.01);
        const gustMul = 1 + gustBoost * (reducedMotion ? 0.12 : 0.42);
        const alpha = clamp(cfg.glowBaseOpacity * sched * pulse * gustMul, 0, 0.95);
        const scale = cfg.glowScale * (0.94 + 0.08 * pulse) * (1 + gustBoost * 0.12);

        writeBillboardMatrix(
          glowMesh,
          glowDrawCount,
          site.position.x + site.heatWorldOffset.x,
          site.position.y + site.heatWorldOffset.y + 0.03,
          site.position.z + site.heatWorldOffset.z,
          scale,
          scale,
          0,
          camPos,
        );
        glowOpacityAttr.array[glowDrawCount] = alpha;
        const cOff = glowDrawCount * 3;
        glowTintAttr.array[cOff] = cfg.glowColor[0];
        glowTintAttr.array[cOff + 1] = cfg.glowColor[1];
        glowTintAttr.array[cOff + 2] = cfg.glowColor[2];
        glowDrawCount++;
      }

      // 4. Update street-performer rhythm & pose hint.
      if (site.kind === 'street-performer') {
        if (isActive && safeDt > 0) {
          const beatsPerSec = site.tempo / 60;
          site.beatPhase = (site.beatPhase + safeDt * beatsPerSec) % 1;
        }
      }

      // 5. Update teahouse zipai/mahjong pose cycle & occasional table-slap climax.
      if (site.kind === 'teahouse-zipai') {
        if (isActive && safeDt > 0) {
          const beatsPerSec = site.tempo / 60;
          site.beatPhase = (site.beatPhase + safeDt * beatsPerSec) % 1;

          if (site.climaxRemaining > 0) {
            site.climaxRemaining = Math.max(0, site.climaxRemaining - safeDt);
            site.pose = 'slap-card';
            site.climaxStrength = clamp(site.climaxRemaining / 0.85, 0, 1);
            site.accentEvent = 'table-slap';
            site.audioGain = clamp(site.audioGain * 1.25, 0, 1);
          } else {
            site.climaxStrength = 0;
            site.climaxCooldown -= safeDt;
            if (site.climaxCooldown <= 0) {
              site.climaxRemaining = 0.85;
              site.climaxStrength = 1;
              site.climaxCooldown = 6.0 + site.rand() * 8.0;
              site.pose = 'slap-card';
              site.accentEvent = 'table-slap';
              site.audioGain = clamp(site.audioGain * 1.25, 0, 1);
            } else {
              site.poseTimer -= safeDt;
              if (site.poseTimer <= 0) {
                site.poseIndex = (site.poseIndex + 1) % TEAHOUSE_POSES.length;
                site.pose = TEAHOUSE_POSES[site.poseIndex];
                site.poseTimer = 2.0 + site.rand() * 2.6;
              }
            }
          }
        } else if (!isActive) {
          site.climaxRemaining = 0;
          site.climaxStrength = 0;
        }
      }
    }

    if (smokeMesh) {
      smokeMesh.count = smokeDrawCount;
      smokeMesh.instanceMatrix.needsUpdate = true;
      smokeOpacityAttr.needsUpdate = true;
      smokeTintAttr.needsUpdate = true;
    }
    if (glowMesh) {
      glowMesh.count = glowDrawCount;
      glowMesh.instanceMatrix.needsUpdate = true;
      glowOpacityAttr.needsUpdate = true;
      glowTintAttr.needsUpdate = true;
    }
    if (sparkMesh) {
      sparkMesh.count = sparkDrawCount;
      sparkMesh.instanceMatrix.needsUpdate = true;
      sparkOpacityAttr.needsUpdate = true;
      sparkTintAttr.needsUpdate = true;
    }
  }

  function setQuality(tier) {
    if (typeof tier === 'string' && QUALITY_TIERS.includes(tier)) {
      currentQuality = tier;
    }
    return currentQuality;
  }

  function setReducedMotion(flag) {
    reducedMotion = Boolean(flag);
    return reducedMotion;
  }

  function getNpcPoseHints() {
    if (disposed) return [];
    const hints = [];
    for (let i = 0; i < sites.length; i++) {
      const s = sites[i];
      if (s.kind === 'street-performer') {
        hints.push({
          siteId: s.id,
          kind: s.kind,
          style: s.style,
          pose: s.pose,
          tempo: s.tempo,
          beatPhase: s.beatPhase,
          intensity: s.active ? s.scheduleIntensity : 0,
          active: s.active,
          position: { x: s.position.x, y: s.position.y, z: s.position.z },
          facing: s.facing,
        });
      } else if (s.kind === 'teahouse-zipai') {
        hints.push({
          siteId: s.id,
          kind: s.kind,
          activity: s.activity,
          pose: s.pose,
          tempo: s.tempo,
          beatPhase: s.beatPhase,
          climaxActive: s.active && s.climaxRemaining > 0,
          climaxType: s.active && s.climaxRemaining > 0 ? 'table-slap' : null,
          climaxStrength: s.active ? s.climaxStrength : 0,
          intensity: s.active ? s.scheduleIntensity : 0,
          active: s.active,
          position: { x: s.position.x, y: s.position.y, z: s.position.z },
          facing: s.facing,
        });
      }
    }
    return hints;
  }

  function getAudioCues() {
    if (disposed) return [];
    const profile = QUALITY_PROFILES[currentQuality];
    const cues = [];
    for (let i = 0; i < sites.length; i++) {
      const s = sites[i];
      cues.push({
        siteId: s.id,
        kind: s.kind,
        category: s.cfg.audioCategory,
        subCategory: s.style ?? s.activity ?? null,
        active: s.audioGain > 0,
        gain: s.audioGain,
        distance: s.distance,
        maxDistance: Math.min(s.cfg.audioMaxDist, profile.activationRadius),
        hour: lastHour,
        scheduleIntensity: s.scheduleIntensity,
        tempo: s.tempo,
        accentEvent: s.accentEvent,
        labelKey: `audio.${s.cfg.audioCategory}`,
      });
    }
    return cues;
  }

  function getInteractionDescriptors() {
    if (disposed) return [];
    const descriptors = [];
    for (let i = 0; i < sites.length; i++) {
      const s = sites[i];
      const prov = PROVENANCE_RECORDS[s.kind];
      descriptors.push({
        id: `vignette:${s.id}:${s.cfg.interactionKind}`,
        siteId: s.id,
        vignetteKind: s.kind,
        kind: s.cfg.interactionKind,
        priceCny: null,
        labelKey: s.cfg.interactionLabelKey,
        active: s.active,
        position: { x: s.position.x, y: s.position.y, z: s.position.z },
        provenance: {
          provenance: prov.provenance,
          sourceUrl: prov.sourceUrl,
          note: prov.note,
        },
      });
    }
    return descriptors;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;

    for (let i = 0; i < ownedGeometries.length; i++) {
      ownedGeometries[i].dispose();
    }
    for (let i = 0; i < ownedMaterials.length; i++) {
      ownedMaterials[i].dispose();
    }
    for (let i = 0; i < ownedTextures.length; i++) {
      ownedTextures[i].dispose();
    }
    ownedGeometries.length = 0;
    ownedMaterials.length = 0;
    ownedTextures.length = 0;

    if (smokeMesh) {
      smokeMesh.count = 0;
      if (typeof smokeMesh.dispose === 'function') smokeMesh.dispose();
    }
    if (glowMesh) {
      glowMesh.count = 0;
      if (typeof glowMesh.dispose === 'function') glowMesh.dispose();
    }
    if (sparkMesh) {
      sparkMesh.count = 0;
      if (typeof sparkMesh.dispose === 'function') sparkMesh.dispose();
    }
    root.clear();
  }

  return {
    root,
    update,
    setQuality,
    setReducedMotion,
    getNpcPoseHints,
    getAudioCues,
    getInteractionDescriptors,
    dispose,
  };
}
