import { FISHING_CATCH_POOL } from './fishing-catalog.mjs';

export const FISH_SALE_ACTIVITY_ID = 'fish-sale';
export const FISH_SALE_PREFIX = FISH_SALE_ACTIVITY_ID + ':';

const marketSpecies = new Map(FISHING_CATCH_POOL
  .filter(({ kind }) => kind === 'fish' || kind === 'crustacean')
  .map(species => [species.id, species]));

// Fixed game reference prices in coins per jin (500 g), based on retail price ranges.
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

function isInRange(value, [min, max]) {
  return Number.isFinite(value) && value >= min && value <= max;
}

export function getMarketSpecies(speciesId) {
  return marketSpecies.get(speciesId) ?? null;
}

// The catalog validates both measurements. The quote uses the recorded weight.
export function quoteCatch(catchData) {
  const { speciesId, weightG, lengthCm } = catchData ?? {};
  const species = getMarketSpecies(speciesId);
  if (!species || !isInRange(weightG, species.weightG) || !isInRange(lengthCm, species.lengthCm)) return null;
  const rate = pricePerJin.get(species.id);
  if (rate === undefined) return null;
  return Math.max(minimumSalePrice, Math.round(weightG * rate / gramsPerJin));
}
