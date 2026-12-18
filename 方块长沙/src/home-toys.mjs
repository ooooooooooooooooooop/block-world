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

function normalizeHomeWeather(weather) {
  const raw = weather && typeof weather === 'object'
    ? (weather.kind ?? weather.type ?? weather.mode ?? weather.weather ?? '')
    : weather;
  const key = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (key === 'storm' || key === 'thunderstorm' || key === 'rainstorm' || key === 'heavy-rain' || key === 'heavy_rain') {
    return 'storm';
  }
  if (key === 'rain' || key === 'rainy' || key === 'drizzle' || key === 'light-rain' || key === 'shower') {
    return 'rain';
  }
  if (key === 'fog' || key === 'foggy' || key === 'mist') {
    return 'fog';
  }
  if (key === 'overcast' || key === 'cloudy') {
    return 'overcast';
  }
  return 'clear';
}

function normalizeClockHour(hour, fallback) {
  if (typeof hour !== 'number' || !Number.isFinite(hour)) return fallback;
  const wrapped = hour % 24;
  return wrapped < 0 ? wrapped + 24 : wrapped;
}

export function evaluateWindowChimeMood(options = {}) {
  const { weather = 'clear', hour = 19, windLevel = 0.4 } =
    options && typeof options === 'object' ? options : {};
  const w = normalizeHomeWeather(weather);
  const h = normalizeClockHour(hour, 19);
  const wind = typeof windLevel === 'number' && Number.isFinite(windLevel)
    ? clamp(windLevel, 0, 1)
    : 0.4;

  const isBlueHour = h >= 18.2 && h <= 20.2;
  const isNight = h >= 20.2 || h < 5.5;
  const isMorning = h >= 5.5 && h < 11.5;

  let timbre;
  let noteTempoBpm;
  let volumeScale;
  let moodTextZh;
  let moodTextEn;

  if (w === 'storm') {
    timbre = 'deep-storm-bronze';
    noteTempoBpm = Math.round(clamp(56 + wind * 44, 48, 116));
    volumeScale = Number(clamp(0.45 + wind * 0.35, 0.35, 0.88).toFixed(3));
    moodTextZh = '窗外骤雨敲打阳台，屋檐下的风铃沉稳回响，关紧半扇窗正好听雨发呆。';
    moodTextEn = 'Heavy rain drums along the balcony while the eaves chime hums low and steady—just right for listening indoors.';
  } else if (w === 'rain' && (isNight || isBlueHour)) {
    timbre = 'soft-rain-porcelain';
    noteTempoBpm = Math.round(clamp(44 + wind * 28, 38, 86));
    volumeScale = Number(clamp(0.38 + wind * 0.28, 0.3, 0.78).toFixed(3));
    moodTextZh = '长沙雨夜细密温柔，风铃裹着檐下滴答雨声轻晃，音色柔和空灵。';
    moodTextEn = 'Soft Changsha night rain accompanies the porcelain chimes; every gentle sway rings airy and soothing beside the dripping eaves.';
  } else if (w === 'rain') {
    timbre = 'soft-rain-porcelain';
    noteTempoBpm = Math.round(clamp(50 + wind * 32, 42, 96));
    volumeScale = Number(clamp(0.42 + wind * 0.3, 0.34, 0.82).toFixed(3));
    moodTextZh = '窗外淅沥落雨，湿润的青苔气息飘进窗台，风铃伴着雨点不紧不慢地响。';
    moodTextEn = 'Daytime rain drifts past the sill with damp moss air, and the chimes keep an unhurried rhythm with the raindrops.';
  } else if (w === 'fog') {
    timbre = 'warm-mist-ceramic';
    noteTempoBpm = Math.round(clamp(42 + wind * 24, 36, 78));
    volumeScale = Number(clamp(0.34 + wind * 0.24, 0.28, 0.72).toFixed(3));
    moodTextZh = '江雾漫过街巷，风铃像浸在温润白雾里，轻碰一下便漾开悠长尾音。';
    moodTextEn = 'River mist softens the lanes outside; each gentle tap of the ceramic chime lingers in the quiet haze.';
  } else if (isBlueHour) {
    timbre = 'crisp-river-glass';
    noteTempoBpm = Math.round(clamp(62 + wind * 36, 48, 108));
    volumeScale = Number(clamp(0.55 + wind * 0.35, 0.4, 0.95).toFixed(3));
    moodTextZh = '蓝调时刻的湘江晚风穿窗而过，风铃清脆悠扬，橘子洲头的暮色正慢慢落进屋里。';
    moodTextEn = 'Blue-hour Xiang River breeze slips through the window; the glass chimes ring crisp and unhurried as twilight settles into the room.';
  } else if (w === 'overcast') {
    timbre = 'warm-mist-ceramic';
    noteTempoBpm = Math.round(clamp(54 + wind * 30, 44, 92));
    volumeScale = Number(clamp(0.46 + wind * 0.3, 0.36, 0.84).toFixed(3));
    moodTextZh = '云层低垂的阴天最适合窝在窗边，微风推着风铃轻轻作响，屋里安稳又松弛。';
    moodTextEn = 'Under low overcast skies, a mild breeze nudges the window chime into a calm, steady murmur.';
  } else if (isNight) {
    timbre = 'gentle-night-jade';
    noteTempoBpm = Math.round(clamp(48 + wind * 26, 40, 84));
    volumeScale = Number(clamp(0.4 + wind * 0.28, 0.32, 0.78).toFixed(3));
    moodTextZh = '夜深后的老城区渐渐安静下来，晚风偶尔拨动风铃，清润舒缓不扰人眠。';
    moodTextEn = 'As the old quarter settles for the night, stray breezes coax calm, mellow notes from the window chime.';
  } else if (isMorning) {
    timbre = 'soft-dawn-copper';
    noteTempoBpm = Math.round(clamp(64 + wind * 34, 54, 106));
    volumeScale = Number(clamp(0.5 + wind * 0.3, 0.4, 0.88).toFixed(3));
    moodTextZh = '清晨微凉的穿堂风拂过窗台，风铃清越透亮，像在招呼你下楼嗦碗热粉。';
    moodTextEn = 'Cool morning air drifts across the sill; clear chime notes ring out like a gentle nudge to head downstairs for noodles.';
  } else {
    timbre = 'bright-bamboo-sun';
    noteTempoBpm = Math.round(clamp(78 + wind * 42, 68, 128));
    volumeScale = Number(clamp(0.6 + wind * 0.34, 0.48, 0.98).toFixed(3));
    moodTextZh = '晴朗午后的阳光洒在窗台，风铃清亮轻快，连屋里的空气都跟着明朗起来。';
    moodTextEn = 'Bright afternoon sunlight warms the windowsill while the chimes tap out a crisp, lively cadence.';
  }

  return Object.freeze({
    timbre,
    noteTempoBpm,
    volumeScale,
    moodTextZh,
    moodTextEn,
  });
}

const SNACK_CRAVING_PROFILES = Object.freeze([
  Object.freeze({
    id: 'stinky-tofu',
    defaultName: '坡子街臭豆腐',
    keywords: Object.freeze(['臭豆腐', 'tofu']),
    budgetMinYuan: 10,
    budgetMaxYuan: 15,
    budgetHintZh: '1:1 现实预算：10–15 长沙币（小份 6 片 10 元 / 大份 10 片 15 元）',
    budgetHintEn: '1:1 Changsha budget: ¥10–15 (6 pcs ¥10 / 10 pcs ¥15)',
    servedHot: true,
    rainyNightZh: '雨夜里转到滚烫臭豆腐太治愈了！油锅滋滋冒热气，咬开脆黑外壳灌满热蒜水和紫苏辣汁，撑伞拎回屋里香得整条巷子都知道。',
    rainyNightEn: 'Landing on piping-hot stinky tofu on a rainy night hits peak comfort—crisp crust bursting with garlicky chili broth as you carry it home under an umbrella.',
    lateNightZh: '深夜转盘停在臭豆腐，满屋子仿佛都飘起老油锅的蒜蓉辣香，趁热咬开灌汤脆壳最过瘾。',
    lateNightEn: 'Late-night spin lands on stinky tofu—sizzling garlic-chili broth inside a crisp black shell hits the spot right away.',
    dayZh: '转到坡子街臭豆腐，热腾腾的脆壳吸满蒜水剁椒，端在手里边走边吃就是地道长沙味。',
    dayEn: 'Pozi Street stinky tofu—hot, crispy pockets soaked in garlic broth and chopped chili for an unmistakable Changsha bite.',
  }),
  Object.freeze({
    id: 'sugar-oil-baba',
    defaultName: '火宫殿糖油粑粑',
    keywords: Object.freeze(['糖油粑粑', '糖油', 'sugar-oil', 'sugar_oil']),
    budgetMinYuan: 6,
    budgetMaxYuan: 10,
    budgetHintZh: '1:1 现实预算：6–10 长沙币（3 颗 6 元 / 6 颗 10 元）',
    budgetHintEn: '1:1 Changsha budget: ¥6–10 (3 pcs ¥6 / 6 pcs ¥10)',
    servedHot: true,
    rainyNightZh: '雨夜微凉时转到刚出锅的糖油粑粑，琥珀色老红糖壳还冒着甜丝丝的热气，咬一口软糯暖胃，整个人瞬间松弛下来。',
    rainyNightEn: 'Freshly fried sugar-oil rice cakes on a cool rainy night—warm amber brown-sugar glaze and soft glutinous center bring instant calm.',
    lateNightZh: '夜里嘴馋甜口转到糖油粑粑，趁热拉出细糖丝，外脆里糯甜而不腻，睡前吃几颗特别踏实。',
    lateNightEn: 'A late-night sweet craving answered by warm sugar-oil rice cakes—glossy caramel threads and tender glutinous rice.',
    dayZh: '转到火宫殿糖油粑粑，刚起锅的糯米团裹着老红糖桂花香，咬第一口最是软糯熨帖。',
    dayEn: 'Fresh sugar-oil rice cakes glazed in brown sugar and osmanthus—soft, chewy, and best eaten piping hot.',
  }),
  Object.freeze({
    id: 'spicy-crayfish',
    defaultName: '口味虾',
    keywords: Object.freeze(['口味虾', '小龙虾', 'crayfish']),
    budgetMinYuan: 48,
    budgetMaxYuan: 88,
    budgetHintZh: '1:1 现实预算：48–88 长沙币（半斤体验份 48 元 / 一斤整份 88 元）',
    budgetHintEn: '1:1 Changsha budget: ¥48–88 (half-jin ¥48 / full jin ¥88)',
    servedHot: true,
    rainyNightZh: '窗外落着雨、转盘指向热辣口味虾，紫苏和油焖红汤的香气像要溢出来，戴上手套慢剥一整盆最解乏。',
    rainyNightEn: 'Rain outside and spicy crayfish on the wheel—rich shiso-braised broth and slow shell-peeling make a rainy evening fly by.',
    lateNightZh: '夜宵黄金档转到口味虾，紫苏与辣椒的鲜香直往心里钻，慢慢剥虾配口冰饮才算长沙夜晚正篇。',
    lateNightEn: 'Prime late-night hours for Changsha spicy crayfish—fragrant shiso, bold heat, and unhurried peeling.',
    dayZh: '白日里转到口味虾，已经开始惦记傍晚夜市开炉后的第一锅油焖紫苏鲜香了。',
    dayEn: 'Spinning spicy crayfish in daylight already sets your mind on the first simmering pot once evening stalls fire up.',
  }),
  Object.freeze({
    id: 'milk-tea',
    defaultName: '茶颜悦色',
    keywords: Object.freeze(['茶颜悦色', '太平街茶饮', '茶饮', '奶茶', 'milktea']),
    budgetMinYuan: 15,
    budgetMaxYuan: 18,
    budgetHintZh: '1:1 现实预算：15–18 长沙币（现萃中杯鲜茶 15–18 元）',
    budgetHintEn: '1:1 Changsha budget: ¥15–18 (medium fresh-brewed milk tea)',
    servedHot: false,
    rainyNightZh: '雨夜里转到一杯热茶颜悦色，绵密奶油顶化进乌龙茶汤里，捧在手心听着风铃慢慢抿，安逸得很。',
    rainyNightEn: 'A warm cup of Sexy Tea on a rainy night—velvety cream melting into oolong while you listen to the window chimes.',
    lateNightZh: '晚风正好时转到茶颜悦色，来一杯半糖轻茶底，碧根果碎和奶香恰好抚平一天的忙碌。',
    lateNightEn: 'A light-tea cup with toasted pecans and whipped cream rounds out a breezy Changsha evening.',
    dayZh: '转盘指到茶颜悦色，趁着日头正好买杯冰爽鲜茶，捧着在老街树荫下溜达最顺手。',
    dayEn: 'An iced fresh-brewed cup with pecan cream—easy to sip while strolling through shaded Changsha lanes.',
  }),
  Object.freeze({
    id: 'dongguashan-sausage',
    defaultName: '冬瓜山肉肠',
    keywords: Object.freeze(['冬瓜山肉肠', '肉肠', 'sausage']),
    budgetMinYuan: 3,
    budgetMaxYuan: 10,
    budgetHintZh: '1:1 现实预算：3–10 长沙币（单根 3 元 / 三根一份 9–10 元）',
    budgetHintEn: '1:1 Changsha budget: ¥3–10 (¥3 per skewer / ¥9–10 for three)',
    servedHot: true,
    rainyNightZh: '雨夜转到冬瓜山肉肠，炭火铁盘上滋滋冒油的焦香仿佛隔着雨幕飘来，趁热撒把辣椒面咬下去太暖和。',
    rainyNightEn: 'Charcoal-sizzled Dongguashan sausage on a rainy night—smoky, juicy, dusted with chili powder, and deeply comforting.',
    lateNightZh: '这个点转到冬瓜山肉肠，满脑子都是油润爆汁的炭烤焦香，三块钱一根解馋又毫无负担。',
    lateNightEn: 'Late-night spin lands on Dongguashan sausage—charred, savory, and satisfying at just ¥3 a skewer.',
    dayZh: '转到冬瓜山肉肠，外皮微脆、内里带点甜香肉汁，拿在手里趁热吃最地道。',
    dayEn: 'Dongguashan grilled sausage—lightly crisp outside with a hint of sweet-savory char inside.',
  }),
  Object.freeze({
    id: 'rice-noodles',
    defaultName: '南门口嗦粉',
    keywords: Object.freeze(['南门口嗦粉', '嗦粉', '米粉', 'noodle']),
    budgetMinYuan: 10,
    budgetMaxYuan: 16,
    budgetHintZh: '1:1 现实预算：10–16 长沙币（原汤肉丝粉 10 元 / 加码牛肉粉 15–16 元）',
    budgetHintEn: '1:1 Changsha budget: ¥10–16 (shredded pork ¥10 / braised beef ¥15–16)',
    servedHot: true,
    rainyNightZh: '深夜外头正下着雨，转盘一停就指到南门口嗦粉——端起一碗滚烫骨头汤宽粉配剁椒酸豆角，连雨夜的湿冷都能一口吸溜化开。',
    rainyNightEn: 'Late rain outside and the wheel lands on Nanmenkou rice noodles—a steaming bowl of bone-broth flat noodles with pickled beans melts the chill in one slurp.',
    lateNightZh: '夜深肚空时转到南门口嗦粉，热汤滚烫、宽粉顺滑，自己舀一勺酸豆角和剁椒，吃完浑身暖洋洋。',
    lateNightEn: 'A late-night bowl of silky flat rice noodles in steaming bone broth with pickled beans—pure warmth.',
    morningZh: '清晨转到南门口嗦粉太懂长沙人了！趁着粉店头锅原汤刚开，加勺剁椒和酸菜，热腾腾嗦完一整天都有精神。',
    morningEn: 'Morning rice noodles on the wheel—catching the first pot of bone broth with chopped chili starts a Changsha day right.',
    dayZh: '转到南门口嗦粉，不论啥时候来一碗滑溜宽粉配码子，都是最稳妥的家常满足感。',
    dayEn: 'Nanmenkou rice noodles—silky flat noodles with savory toppings deliver dependable comfort any hour of the day.',
  }),
  Object.freeze({
    id: 'mung-bean-jelly',
    defaultName: '文庙坪刮凉粉',
    keywords: Object.freeze(['刮凉粉', '凉粉', 'jelly']),
    budgetMinYuan: 6,
    budgetMaxYuan: 8,
    budgetHintZh: '1:1 现实预算：6–8 长沙币（手刮凉粉 6–8 元）',
    budgetHintEn: '1:1 Changsha budget: ¥6–8 (hand-scraped bowl ¥6–8)',
    servedHot: false,
    rainyNightZh: '雨夜里转到文庙坪刮凉粉，凉润爽滑配一勺香辣红油和蒜水，清口开胃一点也不腻。',
    rainyNightEn: 'Cool, silky scraped mung bean jelly on a rainy night—bright chili oil and garlic water keep it crisp and light.',
    lateNightZh: '夜宵不想太油腻时转到刮凉粉刚刚好，花生碎、萝卜干拌匀，酸辣滑溜几口就能光碗。',
    lateNightEn: 'When you want a lighter late-night bite, scraped mung bean jelly with peanuts and pickled radish hits the mark.',
    dayZh: '晴天午后转到文庙坪刮凉粉再合适不过！滑溜凉粉拌上秘制辣油、蒜水和花生碎，酸辣爽口一口降暑。',
    dayEn: 'A bright afternoon calls for Wenmiaoping scraped mung bean jelly—silky ribbons tossed with chili oil, garlic water, and crushed peanuts.',
  }),
]);

function matchSnackProfile(sliceName) {
  const raw = typeof sliceName === 'string' ? sliceName.trim() : '';
  const lower = raw.toLowerCase();
  if (raw.length > 0) {
    for (const profile of SNACK_CRAVING_PROFILES) {
      if (profile.keywords.some(kw => lower.includes(kw))) {
        return { profile, displayName: raw };
      }
    }
  }
  return { profile: null, displayName: raw || '街头热夜宵' };
}

export function evaluateSnackWheelCraving(options = {}) {
  const { sliceName = '', hour = 22, weather = 'clear' } =
    options && typeof options === 'object' ? options : {};
  const w = normalizeHomeWeather(weather);
  const h = normalizeClockHour(hour, 22);
  const isRainy = w === 'rain' || w === 'storm';
  const isLateNight = h >= 21 || h < 4;
  const isMorning = h >= 5.5 && h < 10.5;
  const isSunnyAfternoon = w === 'clear' && h >= 11.5 && h < 17.5;

  const { profile, displayName } = matchSnackProfile(sliceName);

  if (!profile) {
    const cozyScore = Number(clamp(0.76 + (isLateNight ? 0.08 : 0) + (isRainy ? 0.06 : 0), 0.5, 0.96).toFixed(2));
    return Object.freeze({
      snackId: 'custom-snack',
      sliceName: displayName,
      cozyScore,
      budgetMinYuan: 8,
      budgetMaxYuan: 18,
      budgetHintZh: '1:1 现实预算：8–18 长沙币（老街现做小吃常规价）',
      budgetHintEn: '1:1 Changsha budget: ¥8–18 (typical old-street snack price)',
      cravingTextZh: isRainy && isLateNight
        ? `深夜细雨里转到「${displayName}」，披件外套下楼拎份热乎的回来慢慢吃，屋里立马有烟火气。`
        : `转盘停在「${displayName}」，顺着嘴馋去街口转一圈，花十几块钱就能买回实打实的快乐。`,
      cravingTextEn: isRainy && isLateNight
        ? `Late rain outside and the wheel picks "${displayName}"—grabbing a warm bite downstairs fills the room with cozy street aroma.`
        : `The wheel stops on "${displayName}"—a quick stroll down the lane brings back simple, authentic Changsha comfort.`,
    });
  }

  let cozyScore = 0.82;
  let cravingTextZh = profile.dayZh;
  let cravingTextEn = profile.dayEn;

  if (isRainy && isLateNight) {
    cozyScore = profile.servedHot ? (profile.id === 'rice-noodles' ? 0.98 : 0.97) : 0.89;
    cravingTextZh = profile.rainyNightZh;
    cravingTextEn = profile.rainyNightEn;
  } else if (isRainy) {
    cozyScore = profile.servedHot ? 0.93 : 0.86;
    cravingTextZh = profile.rainyNightZh;
    cravingTextEn = profile.rainyNightEn;
  } else if (isMorning && profile.morningZh) {
    cozyScore = 0.96;
    cravingTextZh = profile.morningZh;
    cravingTextEn = profile.morningEn;
  } else if (isLateNight) {
    cozyScore = profile.servedHot ? 0.95 : 0.88;
    cravingTextZh = profile.lateNightZh;
    cravingTextEn = profile.lateNightEn;
  } else if (isSunnyAfternoon && !profile.servedHot) {
    cozyScore = 0.94;
    cravingTextZh = profile.dayZh;
    cravingTextEn = profile.dayEn;
  }

  return Object.freeze({
    snackId: profile.id,
    sliceName: displayName,
    cozyScore: Number(clamp(cozyScore, 0, 1).toFixed(2)),
    budgetMinYuan: profile.budgetMinYuan,
    budgetMaxYuan: profile.budgetMaxYuan,
    budgetHintZh: profile.budgetHintZh,
    budgetHintEn: profile.budgetHintEn,
    cravingTextZh,
    cravingTextEn,
  });
}
