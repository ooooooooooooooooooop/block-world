import streetLife from '../data/street-life.json' with { type: 'json' };

function listing(id, name, anchorId, areaM2, terms, floor, bays) {
  const { district, x, z, yaw } = streetLife.spots.find(spot => spot.id === anchorId);
  const slots = bays.map(([width, length, height], index) => Object.freeze({
    id: String(index + 1), floor, width, length, height,
    x: (index - (bays.length - 1) / 2) * 3.25, z: 0,
  }));
  return Object.freeze({
    id, name, anchorId, district, areaM2, estimated: true,
    anchor: Object.freeze({ x, z, yaw }),
    interiorSource: 'authored-local', priceBasis: 'listing-reference',
    terms: Object.freeze(Object.fromEntries(Object.entries(terms).map(([mode, [rate, deposit]]) =>
      [mode, Object.freeze({ rate, deposit })]))),
    parkingIncluded: true, slots: Object.freeze(slots),
  });
}

// Prices are the brief's listing references, in whole CNY at 1:1.
// The anchor is a street-life reference, and the bays use interior-local metres.
export const HOUSING_CATALOG = Object.freeze({
  'taiping-loft': listing('taiping-loft', '太平街老城青年公寓', 'taiping-noodles', 32,
    { nightly: [188, 200], monthly: [1850, 1850] }, 'ground', [[2.55, 5, 2.1]]),
  'wuyi-studio': listing('wuyi-studio', '五一商圈精装一居', 'wuyi-tea', 48,
    { monthly: [2800, 2800], purchase: [680000, 0] }, 'B1', [[2.55, 5.1, 2.05], [2.7, 5.25, 2.05]]),
  'xiangjiang-flat': listing('xiangjiang-flat', '湘江风光带江景大平层', 'xiangjiang-promenade-tea', 142,
    { monthly: [6500, 6500], purchase: [2680000, 0] }, 'B1', [[2.65, 5.2, 2.2], [2.8, 5.4, 2.35], [2.9, 5.6, 2.35]]),
});

export function housingSpec(homeId) {
  return Object.hasOwn(HOUSING_CATALOG, homeId) ? HOUSING_CATALOG[homeId] : null;
}

const shanghaiClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Shanghai', calendar: 'gregory', numberingSystem: 'latn',
  year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric',
  minute: 'numeric', second: 'numeric', fractionalSecondDigits: 3, hourCycle: 'h23',
});

// Four-digit civil years keep the clock and persisted dates in the same range.
const isTime = value => Number.isSafeInteger(value) && value >= 0 && value < Date.UTC(9999, 0, 1);
const isTerm = value => Number.isSafeInteger(value) && value > 0;

function localAsUtc(ms) {
  const parts = Object.fromEntries(shanghaiClock.formatToParts(ms).map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour,
    parts.minute, parts.second, parts.fractionalSecond);
}

// Nights end at the local midnight after the last covered calendar date.
// Monthly terms keep the local signing time and clamp the day in the destination month.
export function computeLeaseExpiry(startsAt, mode, periods = 1) {
  if (!isTime(startsAt) || !isTerm(periods) || (mode !== 'nightly' && mode !== 'monthly')) return null;
  const localStart = new Date(localAsUtc(startsAt));
  const year = localStart.getUTCFullYear();
  const month = localStart.getUTCMonth();
  const day = localStart.getUTCDate();
  let localExpiry;
  if (mode === 'nightly') {
    localExpiry = Date.UTC(year, month, day + periods);
  } else {
    const lastDay = new Date(Date.UTC(year, month + periods + 1, 0)).getUTCDate();
    localStart.setUTCMonth(month + periods, Math.min(day, lastDay));
    localExpiry = localStart.getTime();
  }
  if (!isTime(localExpiry)) return null;
  const firstPass = 2 * localExpiry - localAsUtc(localExpiry);
  const expiresAt = localExpiry - (localAsUtc(firstPass) - firstPass);
  return isTime(expiresAt) && expiresAt > startsAt ? expiresAt : null;
}

export function quoteHousingContract({ homeId, mode, periods = 1, startsAt } = {}) {
  const home = housingSpec(homeId);
  const term = home && Object.hasOwn(home.terms, mode) && home.terms[mode];
  if (!term || !isTerm(periods) || (startsAt != null && !isTime(startsAt)) ||
      (mode === 'purchase' && periods !== 1)) return null;
  const subtotal = term.rate * periods;
  const total = subtotal + term.deposit;
  const expiresAt = mode === 'purchase' ? null : computeLeaseExpiry(startsAt, mode, periods);
  if (!Number.isSafeInteger(total) || (mode !== 'purchase' && expiresAt === null)) return null;
  return {
    homeId, mode, periods, unitPrice: term.rate, subtotal, deposit: term.deposit, total,
    startsAt: startsAt ?? null, expiresAt, slotIds: home.slots.map(slot => slot.id),
  };
}

export function evaluateLeaseStatus(lease, nowMs, lastSeenMs) {
  const clockRollback = isTime(nowMs) && isTime(lastSeenMs) && nowMs < lastSeenMs;
  const observed = isTime(lastSeenMs) ? lastSeenMs : null;
  const lastSeen = isTime(nowMs) ? Math.max(nowMs, observed ?? nowMs) : observed;
  let status = 'invalid';
  if (isTime(nowMs) && isTime(lease?.startsAt) && isTime(lease.expiresAt) && lease.expiresAt > lease.startsAt) {
    if (isTime(lease.endedAt)) status = 'ended';
    else if (lastSeen < lease.startsAt) status = 'pending';
    else status = lastSeen < lease.expiresAt ? 'active' : 'expired';
  }
  const active = status === 'active';
  return { status, lastSeenMs: lastSeen, clockRollback, canOccupy: active, canUseGarage: active, charge: 0 };
}

// Persist the returned lease and apply the refund in the same economy transaction.
export function endHousingLease(lease, nowMs, lastSeenMs) {
  const evaluated = evaluateLeaseStatus(lease, nowMs, lastSeenMs);
  if (!['active', 'expired'].includes(evaluated.status)) {
    return { ...evaluated, lease, refund: 0 };
  }
  const refund = Number.isSafeInteger(lease.deposit) && lease.deposit > 0 && lease.depositRefunded !== true
    ? lease.deposit : 0;
  const ended = { ...lease, endedAt: evaluated.lastSeenMs, depositRefunded: true };
  return { ...evaluateLeaseStatus(ended, nowMs, evaluated.lastSeenMs), lease: ended, refund };
}
