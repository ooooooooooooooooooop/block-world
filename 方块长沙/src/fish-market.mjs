import { resolvePricingTimeBand } from './economy-catalog.mjs';
import { FISHING_CATCH_POOL, FISHING_CATCH_POOL_V2 } from './fishing-catalog.mjs';

export const FISH_SALE_ACTIVITY_ID = 'fish-sale';
export const FISH_SALE_PREFIX = FISH_SALE_ACTIVITY_ID + ':';

const marketSpecies = new Map(FISHING_CATCH_POOL
  .filter(({ kind }) => kind === 'fish' || kind === 'crustacean')
  .map(species => [species.id, species]));

// Game reference prices in coins per jin (500 g), based on retail price ranges.
const pricePerJin = new Map([
  ['topmouth-culter', 40],
  ['mandarin-fish', 45],
  ['grass-carp', 11],
  ['crucian-carp', 14],
  ['common-carp', 10],
  ['silver-carp', 8],
  ['bighead-carp', 11],
  ['catfish', 22],
  ['crayfish', 23],
]);
const gramsPerJin = 500;
const minimumSalePrice = 5;

// Acquisition reference for the game, using dated wholesale/producer quotes.
// Changsha Mawangdui, Sep 9–15 2023: https://www.fx361.com/page/2023/1112/22817636.shtml
// Changsha Mawangdui, Nov 3 2026 (carp 500–999 g, black carp ≥2 kg): https://www.sohu.com/a/1096631696_121123895
// For species without a local matched quote, use Hunan producer references:
// Changde Anxiang, Dec 14 2026 (culter): https://www.cnhnb.com/hangqing/cdlist-2001421-127811/
// Yueyang Junshan, Mar 17 2020 (catfish): https://hn.rednet.cn/content/2020/03/18/6870222.html
// Rates apply uniformly within each simulated species. They are not live prices.
const acquisitionYuanPerJin = new Map([
  ['topmouth-culter', 7.65],
  ['mandarin-fish', 108.67 / 2],
  ['grass-carp', 14.5 / 2],
  ['crucian-carp', 15 / 2],
  ['common-carp', 14 / 2],
  ['silver-carp', 7.5 / 2],
  ['bighead-carp', 17 / 2],
  ['catfish', 6],
  ['yellow-catfish', 27.5 / 2],
  ['black-carp', 18.5 / 2],
]);
const fishSpeciesV2 = new Set(FISHING_CATCH_POOL_V2.filter(({kind}) => kind === 'fish').map(({id}) => id));

export function quoteFishMarketV2(catchItem, context = null) {
  if (!catchItem || typeof catchItem !== 'object') return null;
  const { id, speciesId = id, kind, weightG, weightGrams = weightG } = catchItem;
  if ((kind !== undefined && kind !== 'fish') || !fishSpeciesV2.has(speciesId)
    || typeof weightGrams !== 'number' || !Number.isFinite(weightGrams) || weightGrams <= 0) return null;
  const pricePerJinYuan = acquisitionYuanPerJin.get(speciesId);
  if (pricePerJinYuan === undefined) return null;
  const { appliedPremiumPercent } = resolveMarketPremium(context);
  const rawYuan = weightGrams * pricePerJinYuan / gramsPerJin;
  const amount = Math.round(rawYuan * ((100 + appliedPremiumPercent) / 100));
  return Number.isSafeInteger(amount) ? Math.max(1, amount) : null;
}

export function quoteFishSale(catchItem, context = {}, options = {}) {
  if (!catchItem || typeof catchItem !== 'object') return null;
  const ruleVersion = options?.ruleVersion === 2 || catchItem.ruleVersion === 2 ? 2 : 1;
  if (ruleVersion === 2) return quoteFishMarketV2(catchItem, context);
  return quoteCatch(catchItem, context);
}

const stallPremium = new Map([
  ['wuyi-shop', 4],
  ['taiping-stall', 5],
  ['riverside-kiosk', -4],
]);
const stallLabels = new Map([
  ['wuyi-shop', '五一广场商铺溢价'],
  ['taiping-stall', '太平街夜市摊位溢价'],
  ['riverside-kiosk', '江边亭便捷收购折价'],
]);
const marketPremium = new Map([
  ['morning', 8], ['midday', -3], ['evening', 2], ['late-night', 5],
]);
const marketTimeLabels = new Map([
  ['morning', '早市鲜货溢价'],
  ['midday', '午市平销微调'],
  ['evening', '晚市餐桌需求溢价'],
  ['late-night', '夜市宵夜摊溢价'],
]);
const speciesV2ById = new Map(FISHING_CATCH_POOL_V2
  .filter(({ kind }) => kind === 'fish')
  .map(species => [species.id, species]));

function isInRange(value, [min, max]) {
  return Number.isFinite(value) && value >= min && value <= max;
}

export function getMarketSpecies(speciesId) {
  return marketSpecies.get(speciesId) ?? null;
}

export function resolveMarketPremium(context = null) {
  const safeContext = context && typeof context === 'object' ? context : {};
  const { shopId = null, weather = 'clear' } = safeContext;
  const timeBand = resolvePricingTimeBand(safeContext);
  const timePremiumPercent = marketPremium.get(timeBand) ?? 0;
  const stallPremiumPercent = stallPremium.get(shopId) ?? 0;
  const weatherPremiumPercent = weather === 'rain' ? 4 : 0;
  const rawPremiumPercent = timePremiumPercent + stallPremiumPercent + weatherPremiumPercent;
  const appliedPremiumPercent = Math.min(15, Math.max(-15, rawPremiumPercent));

  const breakdown = [];
  if (timePremiumPercent !== 0) {
    breakdown.push(Object.freeze({
      key: 'time',
      band: timeBand,
      label: marketTimeLabels.get(timeBand) ?? '时段行情',
      percent: timePremiumPercent,
    }));
  }
  if (stallPremiumPercent !== 0) {
    breakdown.push(Object.freeze({
      key: 'stall',
      shopId,
      label: stallLabels.get(shopId) ?? '摊位行情',
      percent: stallPremiumPercent,
    }));
  }
  if (weatherPremiumPercent !== 0) {
    breakdown.push(Object.freeze({
      key: 'weather',
      weather,
      label: '雨天江货紧俏溢价',
      percent: weatherPremiumPercent,
    }));
  }

  return Object.freeze({
    timeBand,
    shopId,
    weather,
    timePremiumPercent,
    stallPremiumPercent,
    weatherPremiumPercent,
    rawPremiumPercent,
    appliedPremiumPercent,
    clamped: rawPremiumPercent !== appliedPremiumPercent,
    breakdown: Object.freeze(breakdown),
  });
}

// The catalog validates both measurements. The quote uses the recorded weight.
export function quoteCatch(catchData, context = {}) {
  if (!catchData || typeof catchData !== 'object') return null;
  const { speciesId, weightG, lengthCm } = catchData;
  const species = getMarketSpecies(speciesId);
  if (!species || !isInRange(weightG, species.weightG) || !isInRange(lengthCm, species.lengthCm)) return null;
  const rate = pricePerJin.get(species.id);
  if (rate === undefined) return null;
  // Morning buyers pay for freshness, and rain reduces the day's supply.
  const { appliedPremiumPercent } = resolveMarketPremium(context);
  const basePrice = weightG * rate / gramsPerJin;
  return Math.max(minimumSalePrice, Math.round(basePrice * ((100 + appliedPremiumPercent) / 100)));
}

export function explainCatchQuote(catchData, context = {}) {
  if (!catchData || typeof catchData !== 'object') return null;
  const { speciesId, weightG, lengthCm } = catchData;
  const species = getMarketSpecies(speciesId);
  if (!species || !isInRange(weightG, species.weightG) || !isInRange(lengthCm, species.lengthCm)) return null;
  const rate = pricePerJin.get(species.id);
  if (rate === undefined) return null;
  const premium = resolveMarketPremium(context);
  const weightJin = weightG / gramsPerJin;
  const basePrice = weightG * rate / gramsPerJin;
  const adjustedPrice = Math.round(basePrice * ((100 + premium.appliedPremiumPercent) / 100));
  const finalPrice = Math.max(minimumSalePrice, adjustedPrice);

  return Object.freeze({
    speciesId: species.id,
    speciesName: species.name,
    weightG,
    weightJin,
    pricePerJin: rate,
    basePrice,
    timeBand: premium.timeBand,
    shopId: premium.shopId,
    weather: premium.weather,
    factors: Object.freeze({
      timePremiumPercent: premium.timePremiumPercent,
      stallPremiumPercent: premium.stallPremiumPercent,
      weatherPremiumPercent: premium.weatherPremiumPercent,
      rawPremiumPercent: premium.rawPremiumPercent,
      appliedPremiumPercent: premium.appliedPremiumPercent,
      clamped: premium.clamped,
    }),
    breakdown: premium.breakdown,
    minimumFloorApplied: adjustedPrice < minimumSalePrice,
    finalPrice,
    pricingScale: '1:1-cny-changsha',
  });
}

export function explainFishMarketV2Quote(catchItem, context = null) {
  if (!catchItem || typeof catchItem !== 'object') return null;
  const { id, speciesId = id, kind, weightG, weightGrams = weightG } = catchItem;
  if ((kind !== undefined && kind !== 'fish') || !fishSpeciesV2.has(speciesId)
    || typeof weightGrams !== 'number' || !Number.isFinite(weightGrams) || weightGrams <= 0) return null;
  const pricePerJinYuan = acquisitionYuanPerJin.get(speciesId);
  if (pricePerJinYuan === undefined) return null;
  const premium = resolveMarketPremium(context);
  const weightJin = weightGrams / gramsPerJin;
  const rawYuan = weightGrams * pricePerJinYuan / gramsPerJin;
  const adjustedYuan = rawYuan * ((100 + premium.appliedPremiumPercent) / 100);
  const rounded = Math.round(adjustedYuan);
  if (!Number.isSafeInteger(rounded)) return null;
  const finalPrice = Math.max(1, rounded);
  const species = speciesV2ById.get(speciesId);
  return Object.freeze({
    speciesId,
    speciesName: species?.name ?? speciesId,
    weightG: weightGrams,
    weightJin,
    acquisitionYuanPerJin: pricePerJinYuan,
    rawYuan,
    timeBand: premium.timeBand,
    shopId: premium.shopId,
    weather: premium.weather,
    appliedPremiumPercent: premium.appliedPremiumPercent,
    factors: Object.freeze({
      timePremiumPercent: premium.timePremiumPercent,
      stallPremiumPercent: premium.stallPremiumPercent,
      weatherPremiumPercent: premium.weatherPremiumPercent,
      rawPremiumPercent: premium.rawPremiumPercent,
      appliedPremiumPercent: premium.appliedPremiumPercent,
      clamped: premium.clamped,
    }),
    breakdown: premium.breakdown,
    minimumFloorApplied: rounded < 1,
    finalPrice,
    pricingScale: '1:1-cny-changsha-wholesale',
  });
}
