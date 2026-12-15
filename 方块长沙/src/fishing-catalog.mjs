// Species selection: https://yyj.moa.gov.cn/gzdt/201904/t20190418_6195156.htm
// Changsha reach survey: https://hunan.voc.com.cn/mobile/news/201208/27004547.html
// Sizes, rarity and encounter weights are game simulation values.
function entry({kind = 'fish', weightG, lengthCm, ...item}) {
  return Object.freeze({
    kind, ...item, weightG: Object.freeze(weightG), lengthCm: Object.freeze(lengthCm),
  });
}

export const FISHING_SPECIES = Object.freeze([
  entry({id: 'topmouth-culter', name: '湘江翘嘴', nameEn: 'Xiang River Topmouth Culter',
    weightG: [240, 940], lengthCm: [25, 51], rarity: 'common', weight: 24,
    heldVisual: 'silver-culter', fightPattern: 'surge',
    quip: '嘴角天生上扬，拍照都不用喊茄子。'}),
  entry({id: 'mandarin-fish', name: '桂鱼', nameEn: 'Mandarin Fish',
    weightG: [310, 1160], lengthCm: [21, 39], rarity: 'uncommon', weight: 9,
    heldVisual: 'spotted-mandarin-fish', fightPattern: 'surge',
    quip: '一身斑点，像是自带了件花衬衫。'}),
  entry({id: 'grass-carp', name: '草鱼', nameEn: 'Grass Carp',
    weightG: [720, 2600], lengthCm: [33, 62], rarity: 'common', weight: 20,
    heldVisual: 'olive-grass-carp', fightPattern: 'sustained',
    quip: '这位刚吃完江底自助，正准备散步。'}),
  entry({id: 'crucian-carp', name: '鲫鱼', nameEn: 'Crucian Carp',
    weightG: [90, 420], lengthCm: [12, 27], rarity: 'common', weight: 22,
    heldVisual: 'bronze-crucian-carp', fightPattern: 'return'}),
  entry({id: 'common-carp', name: '鲤鱼', nameEn: 'Common Carp',
    weightG: [440, 2350], lengthCm: [26, 58], rarity: 'common', weight: 18,
    heldVisual: 'gold-common-carp', fightPattern: 'sustained'}),
  entry({id: 'silver-carp', name: '鲢鱼', nameEn: 'Silver Carp',
    weightG: [590, 2050], lengthCm: [31, 57], rarity: 'uncommon', weight: 10,
    heldVisual: 'pearl-silver-carp', fightPattern: 'surge'}),
  entry({id: 'bighead-carp', name: '鳙鱼', nameEn: 'Bighead Carp',
    weightG: [880, 3150], lengthCm: [36, 68], rarity: 'uncommon', weight: 8,
    heldVisual: 'mottled-bighead-carp', fightPattern: 'sustained'}),
  entry({id: 'catfish', name: '鲶鱼', nameEn: 'Amur Catfish',
    weightG: [530, 2580], lengthCm: [31, 69], rarity: 'uncommon', weight: 8,
    heldVisual: 'dark-amur-catfish', fightPattern: 'return'}),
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
    heldVisual: 'dark-amur-catfish', fightPattern: 'return',
    quip: '金黄的肚皮一翻，露出一点江底的泥。'}),
  entry({id: 'black-carp', name: '湘江大青鱼', nameEn: 'Black Carp',
    weightG: [2200, 6800], lengthCm: [53, 94], rarity: 'rare', weight: 4,
    heldVisual: 'olive-grass-carp', fightPattern: 'sustained',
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

// Signed pull in game units. Negative values mean the fish swims toward shore.
export function fishingPull(pattern, seconds) {
  if (pattern === 'surge') {
    const cycle = seconds % 2.4;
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
