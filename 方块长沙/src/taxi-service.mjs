import { photoId } from './browser-crypto.mjs';
import { vehicleSpec } from './vehicle-contract.mjs';

function taxiTier(vehicleId, pricePercent, vibrationScale, roadNoiseScale, meterAnnouncement) {
  return Object.freeze({
    vehicleId, pricePercent, vibrationScale, roadNoiseScale, meterAnnouncement,
  });
}

export const TAXI_TIERS = Object.freeze({
  taxi: taxiTier('changsha-taxi', 100, 0.90, 0.85, 'voice'),
  economy: taxiTier('star-hatch', 100, 1, 1, 'app'),
  comfort: taxiTier('hybrid-sedan', 140, 0.62, 0.64, 'app'),
  luxury: taxiTier('urban-suv', 240, 0.36, 0.42, 'app'),
});

const HAIL_ROAD_CLASSES = new Set(['avenue', 'street']);
const ARRIVAL_RADIUS_METERS = 8;
const DEFAULT_MAX_POSITION_DRIFT = 4;
const DEFAULT_MAX_VERTICAL_DRIFT = 1;
const DEFAULT_ESTIMATED_SPEED_MPS = 9;

export const TAXI_PREFLIGHT_STATES = Object.freeze({
  CHECKING: 'checking',
  PICKUP_UNAVAILABLE: 'pickup-unavailable',
  UNREACHABLE: 'unreachable',
  INSUFFICIENT_FUNDS: 'insufficient-funds',
  CALLABLE: 'callable',
});

export const TAXI_FEATURED_DESTINATIONS = Object.freeze([
  Object.freeze({ key: 'pozi', zh: '坡子街', keywords: Object.freeze(['坡子街', 'pozi']) }),
  Object.freeze({ key: 'juzizhou', zh: '橘子洲', keywords: Object.freeze(['橘子洲', 'juzizhou', 'orange-isle']) }),
  Object.freeze({ key: 'yuelu-academy', zh: '岳麓书院', keywords: Object.freeze(['岳麓书院', 'yuelu-academy', 'yuelu_academy']) }),
]);

// Hours are decimal Changsha local time. This game tariff uses the brief's flat
// 2 coins/km in both periods. Platform tier percentages are gameplay estimates.
export function quoteTaxiFare({ distanceMeters, hour, tier = 'taxi' } = {}) {
  if (!Object.hasOwn(TAXI_TIERS, tier) || !validHour(hour) || !validDistance(distanceMeters)) {
    throw new RangeError('Invalid taxi fare input');
  }
  const baseFare = hour >= 5.5 && hour < 22 ? 8 : 10;
  const excessMeters = Math.max(0, distanceMeters - 2000);
  const fare = Math.ceil((baseFare * 1000 + excessMeters * 2) * TAXI_TIERS[tier].pricePercent / 100_000);
  if (!Number.isSafeInteger(fare)) throw new RangeError('Taxi fare exceeds the ledger range');
  return fare;
}

function validHour(hour) {
  return Number.isFinite(hour) && hour >= 0 && hour < 24;
}

function validDistance(distanceMeters) {
  return Number.isFinite(distanceMeters) && distanceMeters >= 0 && distanceMeters <= Number.MAX_SAFE_INTEGER;
}

function validPosition(pos) {
  return Number.isFinite(pos?.x) && Number.isFinite(pos?.z);
}

function copyPosition({ x, z }) {
  return Object.freeze({ x, z });
}

const failure = code => ({ ok: false, code });

// Use one session per ride. Drive the meter and arrival from the route simulation.
// The ledger adapter must atomically debit amount and record settlementId, then
// return { ok: true } both on commit and when replaying the same committed receipt.
export function createTaxiRideSession({ debitFare } = {}) {
  let ride = Object.freeze({ status: 'idle' });
  let settlement = null;
  let pendingDebit = null;

  function transition(fields) {
    ride = Object.freeze({ ...ride, ...fields });
    return { ok: true, ride };
  }

  function requestRide({ method, tier = method === 'hail' ? 'taxi' : 'economy', pickup,
    destination, roadClass, hour, balance } = {}) {
    if (ride.status !== 'idle') return failure('TAXI_RIDE_ACTIVE');
    if (!Object.hasOwn(TAXI_TIERS, tier) ||
        !((method === 'hail' && tier === 'taxi') || (method === 'app' && tier !== 'taxi'))) {
      return failure('INVALID_TAXI_SERVICE');
    }
    if (method === 'hail' && !HAIL_ROAD_CLASSES.has(roadClass)) return failure('TAXI_HAIL_ROAD_REQUIRED');
    if (!validPosition(pickup) || !validPosition(destination) || !validHour(hour)) {
      return failure('INVALID_TAXI_TRIP');
    }
    const startFare = quoteTaxiFare({ distanceMeters: 0, hour, tier });
    if (!Number.isSafeInteger(balance) || balance < startFare) return failure('INSUFFICIENT_FUNDS');
    const { vehicleId, vibrationScale, roadNoiseScale, meterAnnouncement } = TAXI_TIERS[tier];
    const experience = Object.freeze({
      vehicleId, vehicleName: vehicleSpec(vehicleId).name, vibrationScale, roadNoiseScale, meterAnnouncement,
    });
    return transition({
      status: 'requested', method, tier, pickup: copyPosition(pickup), destination: copyPosition(destination),
      hour, distanceMeters: 0, meterFare: startFare, experience,
    });
  }

  function board() {
    if (ride.status !== 'requested') return failure('TAXI_NOT_REQUESTED');
    return transition({ status: 'riding' });
  }

  function updateMeter(distanceMeters) {
    if (ride.status !== 'riding') return failure('TAXI_NOT_RIDING');
    if (!validDistance(distanceMeters) || distanceMeters < ride.distanceMeters) {
      return failure('INVALID_TAXI_DISTANCE');
    }
    const meterFare = quoteTaxiFare({ distanceMeters, hour: ride.hour, tier: ride.tier });
    return transition({ distanceMeters, meterFare });
  }

  function arrive(pos) {
    if (settlement) return { ok: true, ride, settlement };
    if (ride.status !== 'riding') return failure('TAXI_NOT_RIDING');
    if (!validPosition(pos) || Math.hypot(pos.x - ride.destination.x, pos.z - ride.destination.z) > ARRIVAL_RADIUS_METERS) {
      return failure('TAXI_DESTINATION_NOT_REACHED');
    }
    const settlementId = `taxi:${photoId()}`;
    settlement = Object.freeze({
      settlementId, amount: ride.meterFare, distanceMeters: ride.distanceMeters,
      method: ride.method, tier: ride.tier, experience: ride.experience,
    });
    return { ...transition({ status: 'arrived', settlementId }), settlement };
  }

  function settle() {
    if (ride.status === 'settled') return Promise.resolve({ ok: true, ride, settlement });
    if (pendingDebit) return pendingDebit;
    if (!settlement) return Promise.resolve(failure('TAXI_NOT_ARRIVED'));
    if (typeof debitFare !== 'function') return Promise.resolve(failure('TAXI_LEDGER_REQUIRED'));
    pendingDebit = Promise.resolve().then(async () => {
      const result = await debitFare(settlement);
      if (!result?.ok) return result ?? failure('TAXI_DEBIT_FAILED');
      return { ...transition({ status: 'settled' }), settlement };
    }).finally(() => { pendingDebit = null; });
    return pendingDebit;
  }

  return Object.freeze({ requestRide, board, updateMeter, arrive, settle, snapshot: () => ride });
}

function horizontalDistance(a, b) {
  return Math.hypot(b.x - a.x, b.z - a.z);
}

function copyPoint3D(pos) {
  if (!validPosition(pos)) return null;
  return Number.isFinite(pos.y)
    ? Object.freeze({ x: pos.x, y: pos.y, z: pos.z })
    : Object.freeze({ x: pos.x, z: pos.z });
}

function routePointsList(route) {
  const pts = route?.points ?? route;
  if (route?.reachable === false || !Array.isArray(pts) || pts.length < 2) return null;
  for (const pt of pts) {
    if (!validPosition(pt)) return null;
  }
  return pts;
}

function computeRouteDistance(route) {
  if (Number.isFinite(route?.distance) && route.distance >= 0) return route.distance;
  const pts = routePointsList(route);
  if (!pts) return null;
  let total = 0;
  for (let i = 1; i < pts.length; i += 1) {
    total += horizontalDistance(pts[i - 1], pts[i]);
  }
  return total;
}

function normalizePickupSuggestion(candidate, origin) {
  if (!candidate || !validPosition(candidate)) return null;
  const distanceMeters = Number.isFinite(candidate.distanceMeters)
    ? Math.max(0, candidate.distanceMeters)
    : (validPosition(origin) ? horizontalDistance(origin, candidate) : null);
  return Object.freeze({
    x: candidate.x,
    ...(Number.isFinite(candidate.y) ? { y: candidate.y } : {}),
    z: candidate.z,
    ...(typeof candidate.label === 'string' && candidate.label.trim() ? { label: candidate.label.trim() } : {}),
    ...(typeof candidate.roadClass === 'string' ? { roadClass: candidate.roadClass } : {}),
    walkable: candidate.walkable !== false,
    distanceMeters: distanceMeters === null ? null : Math.round(distanceMeters * 10) / 10,
  });
}

function matchesFeaturedKeyword(poi, spec) {
  const haystack = `${poi?.id ?? ''} ${poi?.name ?? ''} ${poi?.label ?? ''} ${poi?.district ?? ''}`.toLowerCase();
  return spec.keywords.some(kw => haystack.includes(kw.toLowerCase()));
}

function normalizeDestinationEntry(poi, start, { isFeatured = false, maxServiceDistance = 15000 } = {}) {
  if (!poi) return null;
  const targetWorld = copyPoint3D(poi.targetWorld ?? poi.world ?? poi);
  if (!targetWorld) return null;
  const legalDropoff = copyPoint3D(poi.legalDropoff ?? poi.dropoff ?? poi.roadAccess);
  const dropoffWorld = legalDropoff ?? targetWorld;
  const rawRemainder = Number.isFinite(poi.walkRemainderMeters) && poi.walkRemainderMeters >= 0
    ? poi.walkRemainderMeters
    : (legalDropoff ? horizontalDistance(legalDropoff, targetWorld) : 0);
  const walkRemainderMeters = Math.round(rawRemainder * 10) / 10;
  const distanceMeters = validPosition(start)
    ? Math.round(horizontalDistance(start, dropoffWorld) * 10) / 10
    : null;
  const outOfServiceRange = distanceMeters !== null && Number.isFinite(maxServiceDistance) && distanceMeters > maxServiceDistance;
  const dropoffLabel = typeof poi.dropoffLabel === 'string' && poi.dropoffLabel.trim()
    ? poi.dropoffLabel.trim()
    : (walkRemainderMeters > 0 ? '合法下客处' : null);

  return Object.freeze({
    id: poi.id ?? `${poi.name ?? 'dest'}:${Math.round(dropoffWorld.x)}:${Math.round(dropoffWorld.z)}`,
    name: poi.name ?? poi.label ?? '地图目的地',
    world: dropoffWorld,
    targetWorld,
    distanceMeters,
    walkRemainderMeters,
    dropoffLabel,
    isFeatured: Boolean(isFeatured),
    outOfServiceRange,
    reason: outOfServiceRange ? '超出当前城际叫车服务范围' : null,
  });
}

/**
 * Merges map target, featured Changsha landmarks (坡子街 / 橘子洲 / 岳麓书院), and nearby POIs
 * without fabricating any unmapped coordinates.
 */
export function buildTaxiDestinationOptions({
  start = null,
  pois = [],
  mapTarget = null,
  featuredSpecs = TAXI_FEATURED_DESTINATIONS,
  maxNearby = 12,
  minDistance = 120,
  maxDistance = 4200,
  maxServiceDistance = 15000,
} = {}) {
  const results = [];
  const seen = new Set();
  const pushUnique = (entry) => {
    if (!entry) return;
    const key = String(entry.id || `${Math.round(entry.world.x)}:${Math.round(entry.world.z)}`);
    if (seen.has(key)) return;
    seen.add(key);
    results.push(entry);
  };

  if (mapTarget) {
    pushUnique(normalizeDestinationEntry(mapTarget, start, { isFeatured: false, maxServiceDistance }));
  }

  const validPois = Array.isArray(pois) ? pois.filter(p => validPosition(p?.world ?? p)) : [];

  for (const spec of featuredSpecs) {
    const match = validPois.find(poi => matchesFeaturedKeyword(poi, spec));
    if (match) {
      pushUnique(normalizeDestinationEntry(match, start, { isFeatured: true, maxServiceDistance }));
    }
  }

  if (validPosition(start)) {
    const nearby = validPois
      .map(poi => ({ poi, dist: horizontalDistance(start, poi.world ?? poi) }))
      .filter(item => item.dist > minDistance && item.dist < maxDistance)
      .sort((a, b) => a.dist - b.dist)
      .slice(0, maxNearby);
    for (const { poi } of nearby) {
      pushUnique(normalizeDestinationEntry(poi, start, { isFeatured: false, maxServiceDistance }));
    }
  } else {
    for (const poi of validPois.slice(0, maxNearby)) {
      pushUnique(normalizeDestinationEntry(poi, null, { isFeatured: false, maxServiceDistance }));
    }
  }

  return Object.freeze(results);
}

/**
 * Unified honest taxi preflight evaluator shared by UI view models and dispatch submission.
 * Never reports callable unless pickup road/route, trip route, version freshness, and balance all pass.
 */
export function evaluateTaxiPreflight(input = {}) {
  const {
    position = null,
    originPosition = null,
    maxPositionDrift = DEFAULT_MAX_POSITION_DRIFT,
    maxVerticalDrift = DEFAULT_MAX_VERTICAL_DRIFT,
    destination = null,
    tier = 'economy',
    method,
    hour = 12,
    balance = null,
    mobilityMode = 'walk',
    roadClass = null,
    pickupRoute,
    rideRoute,
    pickupPoint = null,
    suggestedPickup = null,
    dropoffPoint = null,
    walkRemainderMeters: explicitWalkRemainder = null,
    quoteVersion = 0,
    latestVersion = null,
    checking = false,
    serviceAvailable = true,
    activeRide = false,
    pendingReceipt = false,
    fareBufferMeters = 0,
  } = input && typeof input === 'object' ? input : {};

  const safeTier = Object.hasOwn(TAXI_TIERS, tier) ? tier : 'economy';
  const safeHour = validHour(hour) ? hour : 12;
  const resolvedMethod = method ?? (safeTier === 'taxi' ? 'hail' : 'app');
  const currentPos = copyPoint3D(position);
  const basePos = copyPoint3D(originPosition);
  const startFare = quoteTaxiFare({ distanceMeters: 0, hour: safeHour, tier: safeTier });
  const effectiveBalance = Number.isFinite(balance) ? balance : null;
  const pickupSuggestion = normalizePickupSuggestion(suggestedPickup ?? pickupPoint, currentPos);
  const pickupWalkMeters = pickupSuggestion?.distanceMeters ?? null;

  const destWorld = copyPoint3D(destination?.world ?? destination);
  const targetWorld = copyPoint3D(destination?.targetWorld ?? destination?.world ?? destination);
  const tripPoints = routePointsList(rideRoute);
  const routeDropoff = tripPoints ? copyPoint3D(tripPoints.at(-1)) : null;
  const resolvedDropoff = copyPoint3D(dropoffPoint)
    ?? copyPoint3D(destination?.legalDropoff ?? destination?.dropoff)
    ?? routeDropoff
    ?? destWorld;

  let walkRemainderMeters = 0;
  if (Number.isFinite(explicitWalkRemainder) && explicitWalkRemainder >= 0) {
    walkRemainderMeters = Math.round(explicitWalkRemainder * 10) / 10;
  } else if (Number.isFinite(rideRoute?.walkRemainderMeters) && rideRoute.walkRemainderMeters >= 0) {
    walkRemainderMeters = Math.round(rideRoute.walkRemainderMeters * 10) / 10;
  } else if (Number.isFinite(destination?.walkRemainderMeters) && destination.walkRemainderMeters >= 0) {
    walkRemainderMeters = Math.round(destination.walkRemainderMeters * 10) / 10;
  } else if (resolvedDropoff && targetWorld) {
    const gap = horizontalDistance(resolvedDropoff, targetWorld);
    walkRemainderMeters = gap > 1 ? Math.round(gap * 10) / 10 : 0;
  }

  const tripDistanceMeters = computeRouteDistance(rideRoute);
  const quoteDistance = tripDistanceMeters !== null
    ? tripDistanceMeters + (Number.isFinite(fareBufferMeters) && fareBufferMeters > 0 ? fareBufferMeters : 0)
    : null;
  const estimatedFare = quoteDistance !== null
    ? quoteTaxiFare({ distanceMeters: quoteDistance, hour: safeHour, tier: safeTier })
    : null;
  const requiredFare = estimatedFare !== null ? Math.max(startFare, estimatedFare) : startFare;
  const etaSeconds = tripDistanceMeters !== null
    ? Math.max(1, Math.ceil(tripDistanceMeters / DEFAULT_ESTIMATED_SPEED_MPS))
    : null;

  const buildResult = (status, reasonCode, reasonText, extra = {}) => {
    const callable = status === TAXI_PREFLIGHT_STATES.CALLABLE && !extra.stale;
    const deficit = status === TAXI_PREFLIGHT_STATES.INSUFFICIENT_FUNDS
      ? (effectiveBalance === null ? requiredFare : Math.max(0, requiredFare - effectiveBalance))
      : 0;
    return Object.freeze({
      status,
      callable,
      stale: Boolean(extra.stale),
      reasonCode,
      reasonText,
      quoteVersion,
      position: currentPos,
      tier: safeTier,
      method: resolvedMethod,
      startFare,
      estimatedFare,
      requiredFare,
      balance: effectiveBalance,
      deficit,
      pickupPoint: pickupSuggestion,
      pickupWalkMeters,
      dropoffPoint: resolvedDropoff,
      walkRemainderMeters,
      tripDistanceMeters: tripDistanceMeters === null ? null : Math.round(tripDistanceMeters * 10) / 10,
      etaSeconds,
    });
  };

  if (latestVersion !== null && quoteVersion < latestVersion) {
    return buildResult(TAXI_PREFLIGHT_STATES.CHECKING, 'STALE_QUOTE', '位置或行程已变化，正在重新核验报价…', { stale: true });
  }
  if (basePos && currentPos) {
    const drift = horizontalDistance(basePos, currentPos);
    const vDrift = Number.isFinite(basePos.y) && Number.isFinite(currentPos.y)
      ? Math.abs(basePos.y - currentPos.y)
      : 0;
    if (drift > maxPositionDrift || vDrift > maxVerticalDrift) {
      return buildResult(TAXI_PREFLIGHT_STATES.CHECKING, 'POSITION_CHANGED', '上车位置已移动，正在重新核验接驾路线…', { stale: true });
    }
  }
  if (checking) {
    return buildResult(TAXI_PREFLIGHT_STATES.CHECKING, 'CHECKING', '正在检查接驾道路与路线…');
  }
  if (serviceAvailable === false) {
    return buildResult(TAXI_PREFLIGHT_STATES.PICKUP_UNAVAILABLE, 'TAXI_SERVICE_UNAVAILABLE', '当前暂不可使用叫车服务。');
  }
  if (activeRide) {
    return buildResult(TAXI_PREFLIGHT_STATES.PICKUP_UNAVAILABLE, 'TAXI_RIDE_ACTIVE', '当前已有进行中的打车行程。');
  }
  if (pendingReceipt) {
    return buildResult(TAXI_PREFLIGHT_STATES.PICKUP_UNAVAILABLE, 'TAXI_UNPAID_BILL', '请先结清上一笔未支付车费。');
  }
  if (mobilityMode !== 'walk') {
    return buildResult(TAXI_PREFLIGHT_STATES.PICKUP_UNAVAILABLE, 'TAXI_WALK_REQUIRED', '请先下车步行至路边，再呼叫出租车。');
  }
  if (!destWorld) {
    return buildResult(TAXI_PREFLIGHT_STATES.UNREACHABLE, 'TAXI_DESTINATION_REQUIRED', '请先选择有效的目的地。');
  }
  if (destination?.outOfServiceRange) {
    return buildResult(
      TAXI_PREFLIGHT_STATES.UNREACHABLE,
      'TAXI_OUT_OF_RANGE',
      destination.reason || '目的地超出当前叫车服务范围。'
    );
  }
  if (!((resolvedMethod === 'hail' && safeTier === 'taxi') || (resolvedMethod === 'app' && safeTier !== 'taxi'))) {
    return buildResult(TAXI_PREFLIGHT_STATES.PICKUP_UNAVAILABLE, 'INVALID_TAXI_SERVICE', '所选车型与叫车方式不匹配。');
  }
  if (safeTier === 'taxi' && !HAIL_ROAD_CLASSES.has(roadClass)) {
    const tip = pickupSuggestion && pickupWalkMeters !== null
      ? `当前非主路，建议步行约 ${Math.round(pickupWalkMeters)} 米至${pickupSuggestion.label ?? '附近可上车点'}。`
      : '请在可接驾的主路或街道旁呼叫巡游出租车。';
    return buildResult(TAXI_PREFLIGHT_STATES.PICKUP_UNAVAILABLE, 'TAXI_HAIL_ROAD_REQUIRED', tip);
  }
  if (pickupRoute === undefined && rideRoute === undefined) {
    return buildResult(TAXI_PREFLIGHT_STATES.CHECKING, 'CHECKING', '正在核验接驾道路与行程路线…');
  }

  const validPickup = routePointsList(pickupRoute);
  if (!validPickup) {
    const tip = pickupSuggestion && pickupWalkMeters !== null
      ? `当前位置车辆无法直接接驾，建议步行约 ${Math.round(pickupWalkMeters)} 米至${pickupSuggestion.label ?? '附近可上车点'}。`
      : '当前位置无法接驾，请移动到附近可通车道路旁。';
    return buildResult(TAXI_PREFLIGHT_STATES.PICKUP_UNAVAILABLE, 'TAXI_PICKUP_UNREACHABLE', tip);
  }

  if (!tripPoints) {
    return buildResult(TAXI_PREFLIGHT_STATES.UNREACHABLE, 'INVALID_TAXI_ROUTE', '未找到可通车的路线，请换一个目的地或上车点。');
  }

  if (effectiveBalance === null || effectiveBalance < requiredFare) {
    const gap = effectiveBalance === null ? requiredFare : Math.max(0, requiredFare - effectiveBalance);
    return buildResult(
      TAXI_PREFLIGHT_STATES.INSUFFICIENT_FUNDS,
      'INSUFFICIENT_FUNDS',
      `余额不足，预计车费 ${requiredFare} 长沙币，还差 ${gap} 长沙币。`
    );
  }

  const readyText = walkRemainderMeters > 0
    ? `可呼叫 · 车辆停靠合法下客处，下车后需步行约 ${Math.round(walkRemainderMeters)} 米`
    : '可呼叫';
  return buildResult(TAXI_PREFLIGHT_STATES.CALLABLE, null, readyText);
}

/**
 * Tracks quoteVersion and player position drift so stale async preflight responses
 * are discarded and final dispatch re-verifies before creating a ride or charging.
 */
export function createTaxiPreflightController({
  maxPositionDrift = DEFAULT_MAX_POSITION_DRIFT,
  maxVerticalDrift = DEFAULT_MAX_VERTICAL_DRIFT,
} = {}) {
  let currentVersion = 0;
  let originPosition = null;
  let currentPreflight = evaluateTaxiPreflight({ checking: true, quoteVersion: 0 });

  function hasDrifted(pos) {
    if (!originPosition || !validPosition(pos)) return false;
    const drift = horizontalDistance(originPosition, pos);
    const vDrift = Number.isFinite(originPosition.y) && Number.isFinite(pos.y)
      ? Math.abs(originPosition.y - pos.y)
      : 0;
    return drift > maxPositionDrift || vDrift > maxVerticalDrift;
  }

  function beginCheck(params = {}) {
    currentVersion += 1;
    originPosition = copyPoint3D(params.position);
    currentPreflight = evaluateTaxiPreflight({
      ...params,
      checking: true,
      quoteVersion: currentVersion,
      latestVersion: currentVersion,
    });
    return {
      quoteVersion: currentVersion,
      preflight: currentPreflight,
    };
  }

  function invalidateOnPositionChange(position, extra = {}) {
    if (!validPosition(position)) return false;
    if (originPosition && !hasDrifted(position)) return false;
    currentVersion += 1;
    originPosition = copyPoint3D(position);
    currentPreflight = evaluateTaxiPreflight({
      ...extra,
      position,
      checking: true,
      quoteVersion: currentVersion,
      latestVersion: currentVersion,
    });
    return true;
  }

  function commitCheckResult(quoteVersion, input = {}) {
    const livePos = input.currentPosition ?? input.position;
    if (quoteVersion !== currentVersion || (livePos && hasDrifted(livePos))) {
      return {
        accepted: false,
        stale: true,
        quoteVersion: currentVersion,
        preflight: currentPreflight,
      };
    }
    const evaluated = evaluateTaxiPreflight({
      ...input,
      position: livePos ?? originPosition,
      originPosition,
      maxPositionDrift,
      maxVerticalDrift,
      quoteVersion,
      latestVersion: currentVersion,
      checking: false,
    });
    if (evaluated.stale) {
      return {
        accepted: false,
        stale: true,
        quoteVersion: currentVersion,
        preflight: currentPreflight,
      };
    }
    currentPreflight = evaluated;
    return {
      accepted: true,
      stale: false,
      quoteVersion: currentVersion,
      preflight: currentPreflight,
    };
  }

  function verifyBeforeSubmit(latestInput = {}) {
    const submitVersion = latestInput.quoteVersion ?? currentPreflight?.quoteVersion ?? currentVersion;
    const verified = evaluateTaxiPreflight({
      ...latestInput,
      originPosition: latestInput.originPosition ?? originPosition,
      maxPositionDrift,
      maxVerticalDrift,
      quoteVersion: submitVersion,
      latestVersion: currentVersion,
      checking: false,
    });
    if (!verified.callable || verified.stale) {
      return {
        ok: false,
        code: verified.reasonCode ?? 'INVALID_TAXI_ROUTE',
        preflight: verified,
      };
    }
    currentPreflight = verified;
    return {
      ok: true,
      preflight: verified,
    };
  }

  function getSnapshot() {
    return {
      quoteVersion: currentVersion,
      originPosition,
      preflight: currentPreflight,
    };
  }

  return Object.freeze({
    beginCheck,
    invalidateOnPositionChange,
    commitCheckResult,
    verifyBeforeSubmit,
    getSnapshot,
  });
}
