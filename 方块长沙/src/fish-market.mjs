import { resolvePricingTimeBand } from './economy-catalog.mjs';
import { FISHING_CATCH_POOL } from './fishing-catalog.mjs';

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
