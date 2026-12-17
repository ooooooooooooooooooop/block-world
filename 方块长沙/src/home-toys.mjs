const TAU = Math.PI * 2;

export const DIALECT_ENTRIES = Object.freeze([
  Object.freeze({
    id: 'baman',
    phrase: '霸蛮',
    pinyin: 'bà mán',
    meaning: '不管多难也要硬扛着做下去的那股倔劲',
    scene: '五一广场早高峰挤地铁时心里默念',
    en: 'Stubborn grit to push through anything',
  }),
  Object.freeze({
    id: 'lingfan',
    phrase: '灵泛',
    pinyin: 'líng fàn',
    meaning: '脑筋转得快、手脚利索又机灵',
    scene: '巷口老板收摊找零一气呵成',
    en: 'Sharp, quick-witted and nimble',
  }),
  Object.freeze({
    id: 'ce',
    phrase: '策',
    pinyin: 'cè',
    meaning: '天南地北地聊、插科打诨地闲谈',
    scene: '江边吹风时和街坊坐在石阶上',
    en: 'Chatting idly and trading banter',
  }),
  Object.freeze({
    id: 'qiafan',
    phrase: '恰饭',
    pinyin: 'qià fàn',
    meaning: '吃饭、下馆子，长沙人见面最实在的问候',
    scene: '中午十二点坡子街飘出油香',
    en: 'Having a meal; the warmest street greeting',
  }),
  Object.freeze({
    id: 'niaosai',
    phrase: '嬲塞',
    pinyin: 'niǎo sāi',
    meaning: '厉害、痛快、真叫人服气',
    scene: '单车一口气骑上岳麓山坡顶',
    en: 'Awesome, impressive, top-notch',
  }),
  Object.freeze({
    id: 'geza',
    phrase: '咯杂',
    pinyin: 'gē zá',
    meaning: '这下、眼下、就在这一刻',
    scene: '刚出锅的糖油粑粑趁热咬第一口',
    en: 'Right now, at this very moment',
  }),
  Object.freeze({
    id: 'yunwei',
    phrase: '韵味',
    pinyin: 'yùn wèi',
    meaning: '有味道、舒服、耐看耐琢磨',
    scene: '傍晚橘子洲头江风吹过树梢',
    en: 'Full of local charm and easy comfort',
  }),
  Object.freeze({
    id: 'banman',
    phrase: '拌蛮',
    pinyin: 'bàn mán',
    meaning: '偶尔犯点小拗、跟自己较点小劲',
    scene: '下点小雨也照样出门溜达',
    en: 'A playful streak of wilful stubbornness',
  }),
]);

export const CHIME_NOTES = Object.freeze(['宫', '商', '角', '徵', '羽']);

export const SPINNER_SLICES = Object.freeze([
  '坡子街臭豆腐',
  '火宫殿糖油粑粑',
  '冬瓜山肉肠',
  '南门口嗦粉',
  '文庙坪刮凉粉',
  '太平街茶饮',
]);

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function hashSeed(seed) {
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    const int = Math.trunc(seed);
    return int >= 0 ? int : -int;
  }
  if (seed instanceof Date && Number.isFinite(seed.getTime())) {
    const y = seed.getFullYear();
    const m = seed.getMonth() + 1;
    const d = seed.getDate();
    return y * 10000 + m * 100 + d;
  }
  if (typeof seed === 'string' && seed.length > 0) {
    let hash = 2166136261;
    for (let i = 0; i < seed.length; i++) {
      hash ^= seed.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }
  return 0;
}

export function getDialectEntries() {
  return DIALECT_ENTRIES;
}

export function pickDialectSlip(seedOrDate = 0) {
  const index = hashSeed(seedOrDate) % DIALECT_ENTRIES.length;
  return DIALECT_ENTRIES[index];
}

export function createWindChimeState(options = {}) {
  const { cooldownMs = 280 } = options && typeof options === 'object' ? options : {};
  const safeCooldown = Number.isFinite(cooldownMs) && cooldownMs >= 0 ? cooldownMs : 280;
  return Object.freeze({
    sway: 0,
    velocity: 0,
    chimeCount: 0,
    activeNote: null,
    lastChimeMs: -Infinity,
    cooldownMs: safeCooldown,
  });
}

export function pluckWindChime(state, gustStrength = 0.65, nowMs = 0) {
  const base = state ?? createWindChimeState();
  const strength = clamp(Number.isFinite(gustStrength) ? gustStrength : 0.65, 0.1, 1.5);
  const time = Number.isFinite(nowMs) ? nowMs : 0;
  const canRing = !Number.isFinite(base.lastChimeMs) || (time - base.lastChimeMs) >= base.cooldownMs;
  const nextCount = canRing ? base.chimeCount + 1 : base.chimeCount;
  const note = canRing ? CHIME_NOTES[(nextCount - 1) % CHIME_NOTES.length] : base.activeNote;
  const direction = nextCount % 2 === 0 ? -1 : 1;
  return Object.freeze({
    ...base,
    sway: clamp(base.sway + direction * strength * 0.25, -1, 1),
    velocity: clamp(base.velocity + direction * strength * 3.2, -6, 6),
    chimeCount: nextCount,
    activeNote: note,
    lastChimeMs: canRing ? time : base.lastChimeMs,
  });
}

export function stepWindChime(state, dtSeconds) {
  const base = state ?? createWindChimeState();
  if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) return base;
  const dt = Math.min(dtSeconds, 0.25);
  const stiffness = 14;
  const damping = 2.6;
  let sway = base.sway;
  let velocity = base.velocity;
  const steps = Math.max(1, Math.ceil(dt / 0.02));
  const h = dt / steps;
  for (let i = 0; i < steps; i++) {
    const accel = -stiffness * sway - damping * velocity;
    velocity += accel * h;
    sway += velocity * h;
  }
  const settled = Math.abs(sway) < 0.002 && Math.abs(velocity) < 0.005;
  return Object.freeze({
    ...base,
    sway: settled ? 0 : clamp(sway, -1, 1),
    velocity: settled ? 0 : velocity,
    activeNote: settled ? null : base.activeNote,
  });
}

function normalizeAngle(rad) {
  const wrapped = rad % TAU;
  return wrapped < 0 ? wrapped + TAU : wrapped;
}

function sliceAtAngle(slices, angle) {
  const norm = normalizeAngle(angle);
  const index = Math.floor((norm / TAU) * slices.length) % slices.length;
  return slices[index];
}

export function getSpinnerSlices() {
  return SPINNER_SLICES;
}

export function createSpinnerState(slices = SPINNER_SLICES) {
  const normalized = Array.isArray(slices)
    ? slices.map(item => String(item ?? '').trim()).filter(Boolean)
    : [];
  const list = Object.freeze(normalized.length > 0 ? normalized : [...SPINNER_SLICES]);
  return Object.freeze({
    slices: list,
    angle: 0,
    velocity: 0,
    spinning: false,
    spinCount: 0,
    selectedSlice: list[0],
  });
}

export function spinToyWheel(state, impulse = 14, seed = 0) {
  const base = state ?? createSpinnerState();
  const baseImpulse = clamp(Number.isFinite(impulse) ? impulse : 14, 4, 36);
  const jitter = ((hashSeed(seed) % 100) / 100) * 3.5;
  const velocity = baseImpulse + jitter;
  return Object.freeze({
    ...base,
    velocity,
    spinning: true,
    spinCount: base.spinCount + 1,
  });
}

export function stepToyWheel(state, dtSeconds) {
  const base = state ?? createSpinnerState();
  if (!base.spinning || !Number.isFinite(dtSeconds) || dtSeconds <= 0) return base;
  const dt = Math.min(dtSeconds, 0.5);
  const friction = 2.4;
  const nextVelocity = base.velocity * Math.exp(-friction * dt);
  const avgVelocity = (base.velocity + nextVelocity) * 0.5;
  const nextAngle = normalizeAngle(base.angle + avgVelocity * dt);
  const stopped = nextVelocity < 0.15;
  return Object.freeze({
    ...base,
    angle: nextAngle,
    velocity: stopped ? 0 : nextVelocity,
    spinning: !stopped,
    selectedSlice: sliceAtAngle(base.slices, nextAngle),
  });
}

export function summarizeHomeToys(options = {}) {
  const { chime, spinner, seedOrDate = 0 } = options && typeof options === 'object' ? options : {};
  const chimeState = chime ?? createWindChimeState();
  const spinnerState = spinner ?? createSpinnerState();
  const slip = pickDialectSlip(seedOrDate);
  return Object.freeze({
    dialectId: slip.id,
    dialectPhrase: slip.phrase,
    chimeCount: chimeState.chimeCount,
    activeNote: chimeState.activeNote,
    spinCount: spinnerState.spinCount,
    spinning: spinnerState.spinning,
    selectedSlice: spinnerState.selectedSlice,
  });
}
