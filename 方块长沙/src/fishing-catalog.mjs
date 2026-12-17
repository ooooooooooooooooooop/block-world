// Species selection: https://yyj.moa.gov.cn/gzdt/201904/t20190418_6195156.htm
// Changsha reach survey: https://hunan.voc.com.cn/mobile/news/201208/27004547.html
// Sizes, rarity and encounter weights are game simulation values.
export const FISH_SIZE_TIERS = Object.freeze({
  standard: Object.freeze({ id: 'standard', label: '标准', minRatio: 0 }),
  trophy: Object.freeze({ id: 'trophy', label: '大货', minRatio: 0.72 }),
  king: Object.freeze({ id: 'king', label: '鱼王', minRatio: 0.92 }),
});

function buildSizeGrades(weightG, lengthCm, trophyRatio = 0.72, kingRatio = 0.92) {
  const [minW, maxW] = weightG;
  const [minL, maxL] = lengthCm;
  const at = (min, max, r) => Math.round(min + (max - min) * r);
  return Object.freeze({
    standard: Object.freeze({ minWeightG: minW, minLengthCm: minL, label: '标准' }),
    trophy: Object.freeze({ minWeightG: at(minW, maxW, trophyRatio), minLengthCm: at(minL, maxL, trophyRatio), label: '大货' }),
    king: Object.freeze({ minWeightG: at(minW, maxW, kingRatio), minLengthCm: at(minL, maxL, kingRatio), label: '鱼王' }),
  });
}

function entry({
  kind = 'fish', weightG, lengthCm, sizeGrades, visualProfile, fightRhythm, ...item
}) {
  const frozenWeight = Object.freeze(weightG);
  const frozenLength = Object.freeze(lengthCm);
  return Object.freeze({
    kind,
    ...item,
    weightG: frozenWeight,
    lengthCm: frozenLength,
    ...(kind === 'fish'
      ? { sizeGrades: sizeGrades ? Object.freeze(sizeGrades) : buildSizeGrades(frozenWeight, frozenLength) }
      : {}),
    ...(visualProfile ? { visualProfile: Object.freeze(visualProfile) } : {}),
    ...(fightRhythm ? { fightRhythm: Object.freeze(fightRhythm) } : {}),
  });
}

export const FISHING_SPECIES = Object.freeze([
  entry({id: 'topmouth-culter', name: '湘江翘嘴', nameEn: 'Xiang River Topmouth Culter',
    weightG: [240, 940], lengthCm: [25, 51], rarity: 'common', weight: 24,
    heldVisual: 'silver-culter', fightPattern: 'surge',
    ecologyNote: '喜在湘江中上层缓流追食小鱼虾，清晨与傍晚水面炸花最常见。',
    visualProfile: { bodyHex: 0x9ec4c2, accentHex: 0xdbe9ea, silhouette: 'slender-upturned', mark: '银白侧扁、下颌微翘' },
    fightRhythm: { style: 'double-surge', label: '双连突刺·水面洗鳃', burstBias: 1.0, recoveryBias: 0.95, cue: '连着两下快冲后短暂喘息，趁空收线。' },
    quip: '嘴角天生上扬，拍照都不用喊茄子。'}),
  entry({id: 'mandarin-fish', name: '桂鱼', nameEn: 'Mandarin Fish',
    weightG: [310, 1160], lengthCm: [21, 39], rarity: 'uncommon', weight: 9,
    heldVisual: 'spotted-mandarin-fish', fightPattern: 'surge',
    ecologyNote: '伏击于江岸乱石缝与桥墩阴影处，黄昏后掠食最积极。',
    visualProfile: { bodyHex: 0xd0a768, accentHex: 0x6f5127, silhouette: 'high-back-spotted', mark: '黄褐体侧布满深色云斑' },
    fightRhythm: { style: 'ambush-surge', label: '爆发猛拽·短促换向', burstBias: 1.08, recoveryBias: 1.0, cue: '中钩头几秒冲劲最猛，稳住别硬顶。' },
    quip: '一身斑点，像是自带了件花衬衫。'}),
  entry({id: 'grass-carp', name: '草鱼', nameEn: 'Grass Carp',
    weightG: [720, 2600], lengthCm: [33, 62], rarity: 'common', weight: 20,
    heldVisual: 'olive-grass-carp', fightPattern: 'sustained',
    ecologyNote: '常沿湘江水草带与洲头浅滩成群巡游，白天进食积极。',
    visualProfile: { bodyHex: 0x8b9c66, accentHex: 0xc2cda4, silhouette: 'cylindrical-olive', mark: '茶青长身、鳞片粗大匀称' },
    fightRhythm: { style: 'steady-run', label: '长腰耐力·沿江横窜', burstBias: 1.0, recoveryBias: 1.05, cue: '耐力足、爱贴岸横跑，匀着劲溜到翻白。' },
    quip: '这位刚吃完江底自助，正准备散步。'}),
  entry({id: 'crucian-carp', name: '鲫鱼', nameEn: 'Crucian Carp',
    weightG: [90, 420], lengthCm: [12, 27], rarity: 'common', weight: 22,
    heldVisual: 'bronze-crucian-carp', fightPattern: 'return',
    ecologyNote: '湘江近岸洄水湾常客，早晚轻口频频，四季皆能遇上。',
    visualProfile: { bodyHex: 0xc29e6c, accentHex: 0x85663d, silhouette: 'compact-bronze', mark: '青铜小扁身，背脊微拱' },
    fightRhythm: { style: 'light-return', label: '轻巧点漂·间歇回游', burstBias: 0.78, recoveryBias: 0.85, cue: '偶有朝岸边送漂回游，记得跟上收紧虚线。' }}),
  entry({id: 'common-carp', name: '鲤鱼', nameEn: 'Common Carp',
    weightG: [440, 2350], lengthCm: [26, 58], rarity: 'common', weight: 18,
    heldVisual: 'gold-common-carp', fightPattern: 'sustained',
    ecologyNote: '喜拱湘江泥沙底寻食，清晨与暮色时常在近岸冒鱼星。',
    visualProfile: { bodyHex: 0xd99e42, accentHex: 0x996120, silhouette: 'stout-gold', mark: '金黄厚身、尾鳍微带橘红' },
    fightRhythm: { style: 'bottom-grind', label: '贴底闷拽·厚重回拉', burstBias: 1.02, recoveryBias: 1.05, cue: '爱扎江底打转，稳住安全区慢慢牵离深水。' }}),
  entry({id: 'silver-carp', name: '鲢鱼', nameEn: 'Silver Carp',
    weightG: [590, 2050], lengthCm: [31, 57], rarity: 'uncommon', weight: 10,
    heldVisual: 'pearl-silver-carp', fightPattern: 'surge',
    ecologyNote: '滤食江水中上层浮游生物，晴暖午后常在江心成群翻浪。',
    visualProfile: { bodyHex: 0xc4d4da, accentHex: 0x849ca6, silhouette: 'bright-silver', mark: '通体银白透亮，眼位偏低' },
    fightRhythm: { style: 'surface-bolt', label: '惊跃急窜·连段加速', burstBias: 1.05, recoveryBias: 0.92, cue: '受惊容易急窜跳水，爆冲前先松半口线。' }}),
  entry({id: 'bighead-carp', name: '鳙鱼', nameEn: 'Bighead Carp',
    weightG: [880, 3150], lengthCm: [36, 68], rarity: 'uncommon', weight: 8,
    heldVisual: 'mottled-bighead-carp', fightPattern: 'sustained',
    ecologyNote: '多栖缓流深水区滤食，体大头宽，是长沙剁椒鱼头常客。',
    visualProfile: { bodyHex: 0x8a7d6d, accentHex: 0x584d41, silhouette: 'broad-head', mark: '褐灰斑纹配标志性宽大鱼头' },
    fightRhythm: { style: 'heavy-drag', label: '大头沉坠·稳步外拖', burstBias: 1.1, recoveryBias: 1.12, cue: '像拖着半桶江水，耐心控张力消耗体力。' }}),
  entry({id: 'catfish', name: '鲶鱼', nameEn: 'Amur Catfish',
    weightG: [530, 2580], lengthCm: [31, 69], rarity: 'uncommon', weight: 8,
    heldVisual: 'dark-amur-catfish', fightPattern: 'return',
    ecologyNote: '昼伏夜出，喜藏江堤石缝与阴暗深槽，雨夜觅食最凶。',
    visualProfile: { bodyHex: 0x4f585e, accentHex: 0x2e353a, silhouette: 'flat-whisker', mark: '青灰无鳞长身、扁头长须' },
    fightRhythm: { style: 'roll-return', label: '翻滚缠线·忽进忽退', burstBias: 0.95, recoveryBias: 1.0, cue: '喜欢贴底打滚再突然回游，别让鱼线松垮。' }}),
]);

export const FISHING_CATCH_POOL = Object.freeze([
  ...FISHING_SPECIES,
  entry({id: 'crayfish', kind: 'crustacean', name: '小龙虾', nameEn: 'Crayfish',
    lengthCm: [11, 11], weightG: [52, 52], rarity: 'common', weight: 10,
    heldVisual: 'red-crayfish', fightPattern: 'return',
    quip: '两只钳子举得老高，好像它才是钓鱼的。'}),
  entry({id: 'orange-isle-slipper', kind: 'souvenir', name: '一只沾着橘子洲沙子的旧拖鞋', nameEn: 'Sandy Orange Isle Slipper',
    lengthCm: [25, 25], weightG: [140, 140], rarity: 'uncommon', weight: 5,
    heldVisual: 'sandy-slipper', fightPattern: 'drift',
    quip: '左脚漂到了这里，右脚可能还在橘子洲。'}),
  entry({id: 'ferry-ticket', kind: 'souvenir', name: '半张湿漉漉的轮渡旧船票', nameEn: 'Soggy Half of an Old Ferry Ticket',
    lengthCm: [5, 5], weightG: [2, 2], rarity: 'rare', weight: 3,
    heldVisual: 'torn-ferry-ticket', fightPattern: 'drift',
    quip: '只剩半张票，江风倒是管够。'}),
  entry({id: 'bottled-night-breeze', kind: 'souvenir', name: '湘江夜风瓶', nameEn: 'Bottled Xiang River Night Breeze',
    lengthCm: [14, 14], weightG: [170, 170], rarity: 'rare', weight: 1,
    heldVisual: 'glowing-breeze-bottle', fightPattern: 'drift',
    quip: '瓶盖一松，漏出来一小口昨晚的江风。'}),
]);

const extraSpeciesV2 = [
  entry({id: 'yellow-catfish', name: '黄鸭叫', nameEn: 'Yellow Catfish',
    weightG: [70, 300], lengthCm: [14, 29], rarity: 'uncommon', weight: 9,
    heldVisual: 'golden-yellow-catfish', fightPattern: 'return',
    ecologyNote: '喜栖湘江乱石泥底与桥墩回水湾，黄昏至深夜最活跃，咬钩干脆常发“嘎嘎”胸鳍摩擦声。',
    visualProfile: { bodyHex: 0xe2b63f, accentHex: 0x3b3526, silhouette: 'slim-barbel', mark: '明黄腹侧配黑褐云斑与三对短须' },
    fightRhythm: { style: 'dart-return', label: '高频点顿·回游钻石缝', burstBias: 0.85, recoveryBias: 0.9, cue: '连串轻抖后突然朝近岸回游，小心松线脱钩。' },
    quip: '金黄的肚皮一翻，露出一点江底的泥。'}),
  entry({id: 'black-carp', name: '湘江大青鱼', nameEn: 'Black Carp',
    weightG: [2200, 6800], lengthCm: [53, 94], rarity: 'rare', weight: 4,
    heldVisual: 'ink-black-carp', fightPattern: 'sustained',
    ecologyNote: '偏爱湘江主航道深潭与螺蛳富集砾石底，个体硕大沉稳，常在晨昏贴底巡游。',
    visualProfile: { bodyHex: 0x2e3a44, accentHex: 0x7e8f9a, silhouette: 'torpedo-giant', mark: '乌青宽背配铁灰大鳞，尾柄粗壮有力' },
    fightRhythm: { style: 'deep-surge', label: '沉底打桩·长距爆冲', burstBias: 1.25, recoveryBias: 1.2, cue: '先如挂底般闷沉，蓄力后持续向外江深水爆冲。' },
    quip: '黑背在近岸翻了个身，溅起一圈白花。'}),
];

// Relative encounter multipliers, in dawn/day/sunset/night order. No closed hours.
const encounterWeightsV2 = {
  'topmouth-culter': [1.55, 0.8, 1.5, 0.65],
  'mandarin-fish': [0.85, 0.65, 1.55, 1.15],
  'grass-carp': [1.25, 1.2, 0.9, 0.6],
  'crucian-carp': [1.5, 1.0, 1.15, 0.8],
  'common-carp': [1.2, 0.9, 1.15, 1.0],
  'silver-carp': [0.9, 1.35, 1.05, 0.55],
  'bighead-carp': [1.05, 1.25, 1.0, 0.65],
  'catfish': [0.75, 0.55, 1.15, 1.65],
  'yellow-catfish': [0.9, 0.55, 1.25, 1.85],
  'black-carp': [1.05, 0.8, 1.25, 0.95],
};

export const FISHING_CATCH_POOL_V2 = Object.freeze([...FISHING_CATCH_POOL, ...extraSpeciesV2].map(item => {
  if (item.kind !== 'fish') return item;
  const [dawn, day, sunset, night] = encounterWeightsV2[item.id];
  return Object.freeze({...item, encounterWeights: Object.freeze({dawn, day, sunset, night})});
}));

const speciesByIdV2 = new Map(FISHING_CATCH_POOL_V2.map(item => [item.id, item]));

export function getFishingSpeciesProfile(speciesId) {
  if (typeof speciesId !== 'string' || !speciesId) return null;
  return speciesByIdV2.get(speciesId) ?? null;
}

export function classifyFishCatch(speciesOrId, weightG, lengthCm = null) {
  const species = typeof speciesOrId === 'string'
    ? getFishingSpeciesProfile(speciesOrId)
    : (speciesOrId && typeof speciesOrId === 'object' ? getFishingSpeciesProfile(speciesOrId.id ?? speciesOrId.speciesId) : null);
  const w = typeof weightG === 'number' ? weightG : Number.NaN;
  if (!species || species.kind !== 'fish' || !species.sizeGrades || !Number.isFinite(w) || w <= 0) return null;
  const [minW, maxW] = species.weightG;
  const len = typeof lengthCm === 'number' ? lengthCm : Number.NaN;
  const hasLen = Number.isFinite(len) && len > 0;
  const sizeRatio = maxW > minW ? Math.max(0, Math.min(1, (w - minW) / (maxW - minW))) : 0;
  const { trophy, king } = species.sizeGrades;
  let tier = 'standard';
  if (w >= king.minWeightG || (hasLen && len >= king.minLengthCm)) tier = 'king';
  else if (w >= trophy.minWeightG || (hasLen && len >= trophy.minLengthCm)) tier = 'trophy';
  return Object.freeze({
    speciesId: species.id,
    tier,
    label: FISH_SIZE_TIERS[tier].label,
    sizeRatio,
    weightG: w,
    lengthCm: hasLen ? len : null,
    thresholds: species.sizeGrades,
  });
}

// Signed pull in game units. Negative values mean the fish swims toward shore.
export function fishingPull(pattern, seconds, speciesId = null) {
  if (typeof pattern !== 'string' || typeof seconds !== 'number' || !Number.isFinite(seconds)) {
    return 0;
  }
  const rhythm = getFishingSpeciesProfile(speciesId)?.fightRhythm ?? null;
  if (!rhythm) {
    if (pattern === 'surge') {
      const cycle = ((seconds % 2.4) + 2.4) % 2.4;
      const pulse = cycle % 0.44;
      return cycle < 0.88 && pulse < 0.24 ? 0.08 + 0.90 * Math.sin(Math.PI * pulse / 0.24) : 0.08;
    }
    if (pattern === 'sustained') {
      return 0.73 + 0.16 * Math.sin(seconds * 1.25);
    }
    if (pattern === 'return') {
      return 0.14 + 0.76 * Math.sin(seconds * Math.PI * 2 / 4.2);
    }
    return 0;
  }

  const burstBias = Number.isFinite(rhythm.burstBias) ? rhythm.burstBias : 1;
  const recoveryBias = Number.isFinite(rhythm.recoveryBias) && rhythm.recoveryBias > 0 ? rhythm.recoveryBias : 1;
  const { style } = rhythm;

  if (pattern === 'surge') {
    const cyclePeriod = 2.4 * recoveryBias;
    const cycle = ((seconds % cyclePeriod) + cyclePeriod) % cyclePeriod;
    const pulse = cycle % 0.44;
    const activeWindow = style === 'ambush-surge' ? 0.66 : 0.88;
    const pulseWidth = style === 'ambush-surge' ? 0.22 : 0.24;
    if (cycle >= activeWindow || pulse >= pulseWidth) return 0.08;
    const boltJitter = style === 'surface-bolt' ? 0.06 * burstBias * Math.sin(seconds * 11) : 0;
    return 0.08 + 0.90 * burstBias * Math.sin(Math.PI * pulse / pulseWidth) + boltJitter;
  }
  if (pattern === 'sustained') {
    const base = 0.73 * (0.88 + 0.12 * burstBias)
      + 0.16 * burstBias * Math.sin(seconds * (1.25 / recoveryBias));
    if (style === 'deep-surge') {
      return base + 0.14 * burstBias * Math.max(0, Math.sin(seconds * (0.75 / recoveryBias) - 0.6));
    }
    if (style === 'heavy-drag') {
      return base + 0.05 * burstBias;
    }
    if (style === 'bottom-grind') {
      return base + 0.05 * burstBias * Math.sin(seconds * (2.3 / recoveryBias));
    }
    return base;
  }
  if (pattern === 'return') {
    const period = 4.2 * recoveryBias;
    const base = 0.14 + 0.76 * burstBias * Math.sin(seconds * Math.PI * 2 / period);
    if (style === 'dart-return') {
      return base + 0.14 * burstBias * Math.sin(seconds * (9.5 / recoveryBias)) * Math.cos(seconds * 2.1);
    }
    if (style === 'roll-return') {
      return base + 0.08 * burstBias * Math.sin(seconds * (4.8 / recoveryBias));
    }
    return base;
  }
  return 0;
}
