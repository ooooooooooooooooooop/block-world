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

export function quoteFishMarketV2(catchItem) {
  const {id, speciesId = id, kind, weightG, weightGrams = weightG} = catchItem ?? {};
  if ((kind !== undefined && kind !== 'fish') || !fishSpeciesV2.has(speciesId)
    || !Number.isFinite(weightGrams) || weightGrams <= 0) return null;
  const pricePerJinYuan = acquisitionYuanPerJin.get(speciesId);
  if (pricePerJinYuan === undefined) return null;
  const amount = Math.round(weightGrams * pricePerJinYuan / gramsPerJin);
  return Number.isSafeInteger(amount) ? Math.max(1, amount) : null;
}

const stallPremium = new Map([
  ['wuyi-shop', 4],
  ['taiping-stall', 5],
  ['riverside-kiosk', -4],
]);
const marketPremium = new Map([
  ['morning', 8], ['midday', -3], ['evening', 2], ['late-night', 5],
]);

function isInRange(value, [min, max]) {
  return Number.isFinite(value) && value >= min && value <= max;
}

export function getMarketSpecies(speciesId) {
  return marketSpecies.get(speciesId) ?? null;
}

// The catalog validates both measurements. The quote uses the recorded weight.
export function quoteCatch(catchData, context = {}) {
  const { speciesId, weightG, lengthCm } = catchData ?? {};
  const species = getMarketSpecies(speciesId);
  if (!species || !isInRange(weightG, species.weightG) || !isInRange(lengthCm, species.lengthCm)) return null;
  const rate = pricePerJin.get(species.id);
  if (rate === undefined) return null;
  const { shopId, weather } = context ?? {};
  // Morning buyers pay for freshness, and rain reduces the day's supply.
  const premium = (stallPremium.get(shopId) ?? 0)
    + (marketPremium.get(resolvePricingTimeBand(context ?? {})) ?? 0)
    + (weather === 'rain' ? 4 : 0);
  const percent = Math.min(15, Math.max(-15, premium));
  const basePrice = weightG * rate / gramsPerJin;
  return Math.max(minimumSalePrice, Math.round(basePrice * ((100 + percent) / 100)));
}
