const hasText = value => typeof value === 'string' && value.trim().length > 0;
const nonnegative = value => Number.isFinite(value) && value >= 0;

function precedes(candidate, current) {
  if (!current) return true;
  if (candidate.ready !== current.ready) return candidate.ready;
  const a = candidate.distanceM ?? Infinity;
  const b = current.distanceM ?? Infinity;
  return a === b ? candidate.id < current.id : a < b;
}

function select(rows, isOffer) {
  if (!Array.isArray(rows)) return null;
  let best = null;
  for (const row of rows) {
    if (!hasText(row?.id) || !hasText(row.name)) continue;
    const {id, name, distanceM, ready, rewardYuan, item, priceYuan} = row;
    const candidate = {id, name, distanceM: nonnegative(distanceM) ? distanceM : null};
    if (isOffer) {
      // The delivery snapshot supplies active, zero-cost walking routes only.
      if (row.walkable !== true || typeof ready !== 'boolean' ||
          !nonnegative(rewardYuan) || row.requiresPayment === true ||
          (row.upfrontYuan ?? 0) !== 0 || row.expired === true) continue;
      Object.assign(candidate, {walkable: true, ready, rewardYuan});
    } else if (hasText(item) && nonnegative(priceYuan)) {
      Object.assign(candidate, {item, priceYuan});
    }
    if (precedes(candidate, best)) best = candidate;
  }
  return best;
}

// distanceM is straight-line distance, never a route length. Keep yuan unrounded
// for the HUD formatter. An unknown distance carries no proximity claim.
export function selectStreetLife(snapshot) {
  return {
    offer: select(snapshot?.offers, true),
    place: select(snapshot?.places, false),
  };
}
