import { VEHICLE_CATALOG, vehicleSpec } from './vehicle-contract.mjs';
import { SCOOTER_PERFORMANCE_PARTS } from './scooter-contract.mjs';
import { PHONE_CATALOG, STARTER_PHONE_ID } from './phone-catalog.mjs';
import { FURNITURE_CATALOG } from './home-furniture.mjs';

export const CURRENCY = Object.freeze({ id: 'changsha-coin', name: '长沙币' });

function product(name, price, kind, effect, options = {}) {
  return Object.freeze({ name, price, kind, effect: Object.freeze(effect), ...options });
}

export const DEFAULT_FISHING_LOADOUT = Object.freeze({
  rodSku: 'basic-rod',
  baitSku: 'plain-bait',
});

const basicRodEffect = { type: 'fishing-rod', surgeMultiplier: 1, reelSpeedMultiplier: 1, lineControlMultiplier: 1 };
export const FISHING_ROD_RENTAL_SKU = 'rod-rental';
const paidFishingRods = {
  [FISHING_ROD_RENTAL_SKU]: product('入门竿单次租用', 10, 'fishing-rod', basicRodEffect),
  'bamboo-rod': product('入门竹竿', 45, 'fishing-rod', basicRodEffect),
};
const paidPlainBait = {
  'plain-bait-pack': product('普通鱼饵（20 份装）', 10, 'fishing-bait',
    { type: 'fishing-bait' }, { unitsPerPurchase: 20 }),
};

// Keep v0.3 menu enumeration stable while allowing direct lookups for paid gear.
function fishingGear(legacy, additions) {
  return Object.freeze(Object.defineProperties(legacy,
    Object.fromEntries(Object.entries(additions).map(([sku, value]) => [sku, { value }]))));
}

export const FISHING_RODS = fishingGear({
  'basic-rod': product('基础竿', 0, 'fishing-rod',
    basicRodEffect),
  'elastic-rod': product('弹性竿', 98, 'fishing-rod',
    { type: 'fishing-rod', surgeMultiplier: 0.78, reelSpeedMultiplier: 0.9, lineControlMultiplier: 1 }),
  'carbon-rod': product('碳素竿', 198, 'fishing-rod',
    { type: 'fishing-rod', surgeMultiplier: 1.12, reelSpeedMultiplier: 1.25, lineControlMultiplier: 1.15 }),
}, paidFishingRods);

export const FISHING_BAITS = fishingGear({
  'plain-bait': product('普通饵', 0, 'fishing-bait', { type: 'fishing-bait' }),
  'quick-bait': product('快口饵', 10, 'fishing-bait',
    { type: 'fishing-bait', waitMultiplier: 0.75 }),
  'large-fish-bait': product('大鱼饵', 15, 'fishing-bait',
    { type: 'fishing-bait', largeFishOddsMultiplier: 1.6 }),
  'surge-fish-bait': product('急冲鱼饵', 12, 'fishing-bait',
    { type: 'fishing-bait', preferredFightPattern: 'surge', preferredFightOddsMultiplier: 1.8 }),
}, paidPlainBait);

function sharedRate(name, intervalMinutes, intervalFee, minimumFee = 0, perKm = 0) {
  return Object.freeze({
    name, category: 'shared', intervalMs: intervalMinutes * 60_000, intervalFee, minimumFee, perKm,
    startFee: 0, hourlyRate: intervalFee * (60 / intervalMinutes),
  });
}

export const SHARED_MOBILITY_RATES = Object.freeze({
  'shared-bike': sharedRate('丑团单车', 30, 2),
  'shared-ebike': sharedRate('拜拜电单车', 15, 3),
  'shared-car': sharedRate('来活分时汽车', 15, 5, 15, 1),
});

export function quoteSharedRideFee(kind, durationMs, distanceKm = 0) {
  if (typeof kind !== 'string' || !Object.hasOwn(SHARED_MOBILITY_RATES, kind) ||
      !Number.isSafeInteger(durationMs) || durationMs < 0 ||
      !Number.isFinite(distanceKm) || distanceKm < 0 || distanceKm > Number.MAX_SAFE_INTEGER) return null;
  const { intervalMs, intervalFee, minimumFee, perKm } = SHARED_MOBILITY_RATES[kind];
  const timeFee = Math.ceil(durationMs / intervalMs) * intervalFee;
  // The ledger uses whole coins, so round the combined fare once.
  const fee = Math.max(minimumFee, Math.round(timeFee + distanceKm * perKm));
  return Number.isSafeInteger(fee) ? fee : null;
}

export const SCOOTER_SKU = 'scooter';
export const SCOOTER_RENTAL_SKU = 'scooter-rental';

function scooterPart(name, price, slot) {
  return product(name, price, 'vehicle-part', { type: 'equip-vehicle-part', slot }, { slot });
}

const legacyVehicleProducts = {
  [SCOOTER_SKU]: product(VEHICLE_CATALOG[SCOOTER_SKU].name, VEHICLE_CATALOG[SCOOTER_SKU].price,
    'vehicle', { type: 'own-vehicle', modelId: SCOOTER_SKU }),
  [SCOOTER_RENTAL_SKU]: product('电驴单次租用券', VEHICLE_CATALOG[SCOOTER_SKU].singleRentalPrice,
    'vehicle-rental', { type: 'rent-vehicle', modelId: SCOOTER_SKU }),
  'scooter-paint-xiangjiang-blue': scooterPart('湘江蓝车漆', 120, 'paint'),
  'scooter-paint-chili-red': scooterPart('辣椒红车漆', 120, 'paint'),
  'scooter-horn-dual': scooterPart('双音电子喇叭', 40, 'horn'),
  'scooter-rear-delivery-box': scooterPart('橙色配送尾箱', 90, 'rear'),
  'scooter-rear-utility-box': scooterPart('实用尾箱', 70, 'rear'),
  'scooter-front-rattan-basket': scooterPart('藤纹前篮', 55, 'front'),
  'scooter-wind-plaid-quilt': scooterPart('格纹挡风被', 75, 'wind'),
  [SCOOTER_PERFORMANCE_PARTS.tire]: scooterPart('全天候雨胎', 160, 'tire'),
  [SCOOTER_PERFORMANCE_PARTS.suspension]: scooterPart('强化后簧', 180, 'suspension'),
};

const additionalVehicleProducts = Object.fromEntries(
  Object.values(VEHICLE_CATALOG)
    .filter(({ id, price }) => price > 0 && !Object.hasOwn(legacyVehicleProducts, id))
    .map(({ id, name, price }) => [id, product(name, price, 'vehicle', { type: 'own-vehicle', modelId: id })]),
);

// Keep the legacy scooter shop's enumeration stable while supporting all vehicle lookups.
export const VEHICLE_PRODUCTS = Object.freeze(Object.defineProperties(
  legacyVehicleProducts,
  Object.fromEntries(Object.entries(additionalVehicleProducts).map(([id, value]) => [id, { value }])),
));

const phoneProduct = phone => product(phone.name, phone.price, 'phone',
  { type: 'equip-phone', phoneId: phone.id }, { slot: 'phone' });
const phoneProducts = Object.fromEntries(Object.values(PHONE_CATALOG)
  .filter(phone => phone.price > 0).map(phone => [phone.id, phoneProduct(phone)]));

export const FURNITURE_PRODUCTS = Object.freeze(Object.fromEntries(
  Object.values(FURNITURE_CATALOG).map((item) => [
    item.id,
    product(item.name, item.price, 'home-furniture', { type: 'own-home-furniture', furnitureId: item.id }, {
      category: item.category,
      dimensions: item.dimensions,
    }),
  ]),
));

const baseProducts = Object.defineProperty({
  'confetti-cannon': product('彩纸炮', 15, 'consumable',
    { type: 'burst-confetti', particleCount: 48 }),
  'funny-mask': product('滑稽头套', 48, 'wearable',
    { type: 'set-avatar-accessory', accessory: 'funny-mask' }, { slot: 'head' }),
  'hot-milk-tea': product('鲜奶茶', 16, 'consumable',
    { type: 'apply-drink-status', status: 'warm', durationMs: 30_000 }, { giftable: true }),
  'iced-drink': product('冰饮', 15, 'consumable',
    { type: 'apply-drink-status', status: 'cool', durationMs: 30_000 }, { giftable: true }),
  'bubble-wand': product('泡泡棒', 18, 'reusable',
    { type: 'blow-bubbles', bubbleCount: 12 }),
  'novelty-horn': product('搞怪喇叭', 25, 'reusable',
    { type: 'play-street-sound', sound: 'novelty-horn' }),
  'glow-bracelet': product('发光手环', 12, 'wearable',
    { type: 'set-avatar-accessory', accessory: 'glow-bracelet' }, { slot: 'wrist' }),
  'bouncing-duck-hat': product('弹跳鸭帽', 35, 'wearable',
    { type: 'set-avatar-accessory', accessory: 'bouncing-duck-hat', animation: 'bounce' }, { slot: 'head' }),
  'folding-stool': product('折叠小马扎', 25, 'reusable',
    { type: 'use-street-toy', gesture: 'sit-stool' }),
  'glow-wand': product('荧光应援棒', 18, 'reusable',
    { type: 'use-street-toy', gesture: 'cheer-wave', particleKind: 'glow' }),
  'mini-fan': product('便携小风扇', 35, 'reusable',
    { type: 'use-street-toy', gesture: 'cool-breeze', particleKind: 'frost', status: 'cool', durationMs: 25_000 }),
  'badminton-racket': product('街头羽毛球拍', 45, 'reusable',
    { type: 'use-street-toy', gesture: 'racket-swing' }),
  ...FISHING_RODS,
  ...FISHING_BAITS,
  ...paidFishingRods,
  ...paidPlainBait,
  ...VEHICLE_PRODUCTS,
  ...additionalVehicleProducts,
  ...phoneProducts,
}, STARTER_PHONE_ID, { value: phoneProduct(PHONE_CATALOG[STARTER_PHONE_ID]) });

export const PRODUCTS = Object.freeze(Object.defineProperties(
  baseProducts,
  Object.fromEntries(Object.entries(FURNITURE_PRODUCTS).map(([id, value]) => [id, { value }])),
));

const shopMarkup = new Map([
  ['wuyi-shop', 6],
  ['taiping-stall', -6],
  ['riverside-kiosk', 3],
  ['vehicle-dealer', 4],
]);
const timeMarkup = new Map([
  ['morning', -3], ['midday', 0], ['evening', 3], ['late-night', 5],
]);

// An explicit band takes precedence over a clock hour in [0, 24).
export function resolvePricingTimeBand({ timeBand, hour } = {}) {
  if (timeMarkup.has(timeBand)) return timeBand;
  if (!Number.isFinite(hour) || hour < 0 || hour >= 24) return undefined;
  if (hour < 6 || hour >= 22) return 'late-night';
  if (hour < 11) return 'morning';
  if (hour < 17) return 'midday';
  return 'evening';
}

export function quoteProduct(sku, context = {}) {
  if (typeof sku !== 'string' || !Object.hasOwn(PRODUCTS, sku)) return null;
  const { price, effect, kind } = PRODUCTS[sku];
  if (kind === 'phone' || kind === 'home-furniture') return price;
  const vehicle = effect.type === 'own-vehicle' ? vehicleSpec(effect.modelId) : null;
  if (vehicle?.fixedPrice) return vehicle.price;
  return quotePrice(price, context, effect.status);
}

export function quoteVehicleRental(vehicleId, mode, context) {
  const model = vehicleSpec(vehicleId);
  if (!model || !(model.price > 0) || (mode !== 'single-rent' && mode !== 'day-rent')) return null;
  const price = mode === 'single-rent' ? model.singleRentalPrice : model.dayRentalPrice;
  if (!(price > 0)) return null;
  return model.fixedPrice ? price : quotePrice(price, context);
}

function quotePrice(price, context, status) {
  if (price === 0) return 0;

  const { shopId, weather } = context ?? {};
  // Rain increases demand for warm drinks and reduces demand for other goods.
  const rainMarkup = status === 'warm' ? 6 : status === 'cool' ? -5 : -3;
  const markup = (shopMarkup.get(shopId) ?? 0)
    + (timeMarkup.get(resolvePricingTimeBand(context ?? {})) ?? 0)
    + (weather === 'rain' ? rainMarkup : 0);
  const percent = Math.min(15, Math.max(-15, markup));
  return Math.max(1, Math.round(price * (100 + percent) / 100));
}

export const STARTER_FIRST_CUP_TARGETS = Object.freeze({
  pricingScale: '1:1-cny-changsha',
  targetWindowSeconds: Object.freeze([90, 120]),
  milkTeaYuan: 16,
  largeStinkyTofuYuan: 15,
});

function activityPacing(spec) {
  return Object.freeze({
    pricingScale: '1:1-cny-changsha',
    includesTurnover: true,
    ...spec,
    effectiveRpmRange: Object.freeze([...spec.effectiveRpmRange]),
  });
}

function activity(name, rewards, pacing = null) {
  return Object.freeze({
    name,
    rewards: Object.freeze(rewards),
    ...(pacing ? { pacing: activityPacing(pacing) } : {}),
  });
}

// Gameplay supplies a completed run's outcome. Only the catalog sets its payout.
// Single-round payouts reflect realistic Changsha odd-job work including customer wait / turnover intervals,
// not continuous back-to-back cooking RPM without cooldown.
export const ACTIVITIES = Object.freeze({
  'street-stall-order': activity(
    '街头摊位短单',
    { standard: 15, good: 20, excellent: 25 },
    {
      activeSeconds: 11.4,
      turnoverSeconds: 84,
      effectiveCycleSeconds: 95.4,
      effectiveRpmRange: [9, 16],
      basisNote: '单轮短单报酬按含等客/翻台间隔的现实工时折算（1 长沙币 = 1 元人民币），非无冷却连续刷单常驻时薪。',
    },
  ),
  'street-skill-challenge': activity(
    '街头技巧挑战',
    { standard: 20, good: 27, excellent: 35 },
    {
      activeSeconds: 15,
      turnoverSeconds: 95,
      effectiveCycleSeconds: 110,
      effectiveRpmRange: [11, 19],
      basisNote: '单轮街头技巧挑战按含围观聚客与休整间隔的现实工时折算（1 长沙币 = 1 元人民币），非无冷却连续刷单常驻时薪。',
    },
  ),
});
