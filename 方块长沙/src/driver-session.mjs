import { TAXI_TIERS, quoteTaxiFare } from './taxi-service.mjs';

export const DRIVER_VEHICLE_ELIGIBILITY = Object.freeze(Object.fromEntries(
  Object.entries({
    'changsha-taxi': ['taxi', 'economy'],
    'blue-taxi': ['taxi', 'economy'],
    'star-hatch': ['economy'],
    'city-hatchback': ['economy'],
    'hybrid-sedan': ['economy', 'comfort'],
    'urban-suv': ['comfort', 'luxury'],
    'sport-coupe': ['comfort', 'luxury'],
    'luxury-suv': ['luxury'],
    'luxury-sedan': ['luxury'],
    'hardcore-g': ['luxury'],
  }).map(([id, tiers]) => [id, Object.freeze(tiers)]),
));

const fail = code => ({ ok: false, code });
const STOP_SPEED_MPS = 0.5;
const MAX_STEP_SEC = 1;
const MAX_STEP_M = 50;
const MM_PER_M = 1000;
const STOP_TIME_TOLERANCE = 1e-9;
const MAX_ESTIMATE_M = 1_000_000;
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,119}$/.test(value);
const validEdge = value => validId(value) || (Number.isSafeInteger(value) && value >= 0);
const validPoint = pos => Number.isFinite(pos?.x) && Number.isFinite(pos?.z) &&
  Math.abs(pos.x) <= 1e9 && Math.abs(pos.z) <= 1e9;
const metresBetween = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

// The host supplies an entitlement resolved from inventory or a verified lease.
// A normal shop rental needs an explicit commercial-use term and lease expiry.
export function getDriverVehicleEligibility(vehicleId, entitlement, nowMs = Date.now()) {
  const tiers = Object.hasOwn(DRIVER_VEHICLE_ELIGIBILITY, vehicleId) && DRIVER_VEHICLE_ELIGIBILITY[vehicleId];
  if (!tiers || entitlement?.kind !== vehicleId) return fail('VEHICLE_INELIGIBLE');
  const owned = entitlement.source === 'owned' && entitlement.mode === 'owned';
  const commercialLease = entitlement.source === 'rental' &&
    ['single-rent', 'day-rent'].includes(entitlement.mode) && entitlement.commercialUse === true &&
    Number.isSafeInteger(entitlement.expiresAt) && nowMs < entitlement.expiresAt;
  return owned || commercialLease ? { ok: true, tiers } : fail('VEHICLE_INELIGIBLE');
}

function normalizeOrder(input) {
  if (!validId(input?.orderId) || !Object.hasOwn(TAXI_TIERS, input.tier) ||
      !Number.isFinite(input.hour) || input.hour < 0 || input.hour >= 24 ||
      !validPoint(input.pickup) || !validPoint(input.destination) ||
      !Number.isFinite(input.estimatedDistanceM) || input.estimatedDistanceM <= 0 ||
      input.estimatedDistanceM > MAX_ESTIMATE_M ||
      input.estimatedDistanceM + 0.001 < metresBetween(input.pickup, input.destination) ||
      (input.expiresAt !== undefined && !Number.isSafeInteger(input.expiresAt))) return null;
  const { orderId, tier, hour, pickup, destination, estimatedDistanceM, expiresAt } = input;
  return Object.freeze({
    orderId, tier, hour, estimatedDistanceM, expiresAt,
    pickup: Object.freeze({ x: pickup.x, z: pickup.z }),
    destination: Object.freeze({ x: destination.x, z: destination.z }),
  });
}

function normalizeMotion(input) {
  if (!validPoint(input) || !validId(input.vehicleId) || !validEdge(input.edgeId) ||
      !Number.isSafeInteger(input.fastTravelGen) || input.fastTravelGen < 0 ||
      !Number.isFinite(input.speedMps) || Math.abs(input.speedMps) > 150 ||
      !Number.isFinite(input.dtSec) || input.dtSec <= 0 || input.dtSec > MAX_STEP_SEC ||
      (input.vehicleInstanceId !== undefined && !validId(input.vehicleInstanceId))) return null;
  const { x, z, speedMps, dtSec, edgeId, fastTravelGen, vehicleId, vehicleInstanceId } = input;
  return { x, z, speedMps, dtSec, edgeId, fastTravelGen, vehicleId, vehicleInstanceId };
}

function newMeter() {
  return { rawMm: 0, eligibleMm: 0, rawRemainderMm: 0, eligibleRemainderMm: 0, hardBrakes: 0, brakingHard: false };
}

function addDistance(meter, key, metres) {
  // Keep the integer total and carry sub-mm quantization across fixed steps.
  const remainderKey = key === 'rawMm' ? 'rawRemainderMm' : 'eligibleRemainderMm';
  const millimetres = metres * MM_PER_M + meter[remainderKey];
  const wholeMm = Math.round(millimetres);
  meter[key] += wholeMm;
  meter[remainderKey] = millimetres - wholeMm;
}

// Order candidates are vetted by the host against its road graph. Report the
// graph's stable physical edge ID (same ID in both directions). Graph edges
// are straight; edge progress here is the projection along first travel.
// onSettle must atomically journal settlementKey and replay an existing credit.
// confirmCheckpoint must verify the persisted revision and live simulation
// continuity, including the same vehicle and position/tick for a motion checkpoint.
export function createDriverSession({
  orders = [], now = Date.now, onSettle, confirmCheckpoint, isEdgeTransitionValid,
} = {}) {
  const candidates = new Map();
  for (const candidate of orders) {
    const order = normalizeOrder(candidate);
    if (order && !candidates.has(order.orderId)) candidates.set(order.orderId, order);
  }

  let status = 'idle';
  let order, vehicleId, vehicleInstanceId, leaseExpiresAt, last, receipt, capReason;
  let stoppedSec = 0;
  let requiresReview = false;
  let meter = newMeter();
  let pendingSettlement;
  const edgeProgress = new Map();
  const auditFlags = new Set();

  const quote = distanceMeters => quoteTaxiFare({ distanceMeters, hour: order.hour, tier: order.tier });
  const budgetMm = () => Math.floor(order.estimatedDistanceM * 1600);
  const billableMm = () => order ? Math.min(meter.eligibleMm, budgetMm()) : 0;

  function snapshot() {
    return {
      status, order, vehicleId, vehicleInstanceId, rawDistanceM: meter.rawMm / MM_PER_M,
      billableDistanceM: billableMm() / MM_PER_M, capReason, auditFlags: [...auditFlags],
      requiresReview, settlement: receipt, incomeLabel: '车费毛收入',
    };
  }

  function listAvailableOrders() {
    const time = now();
    return [...candidates.values()].filter(item => item.expiresAt === undefined || time < item.expiresAt)
      .map(item => ({ ...item, estimatedFareYuan: quoteTaxiFare({
        distanceMeters: item.estimatedDistanceM, hour: item.hour, tier: item.tier,
      }) }));
  }

  function offerOrder(orderId) {
    if (status !== 'idle') return fail('DRIVER_ORDER_ACTIVE');
    order = candidates.get(orderId);
    if (!order) return fail('INVALID_DRIVER_ORDER');
    status = 'offered';
    return expire() ? fail('DRIVER_ORDER_EXPIRED') : { ok: true, ...snapshot() };
  }

  function expire() {
    if (status !== 'offered' || order.expiresAt === undefined || now() < order.expiresAt) return false;
    status = 'expired';
    return true;
  }

  function acceptOrder({ vehicleId: id, entitlement, vehicleInstanceId: instanceId } = {}) {
    if (status !== 'offered') return fail('DRIVER_ORDER_NOT_OFFERED');
    if (expire()) return fail('DRIVER_ORDER_EXPIRED');
    const eligibility = getDriverVehicleEligibility(id, entitlement, now());
    if (!eligibility.ok || !eligibility.tiers.includes(order.tier) ||
        (instanceId !== undefined && !validId(instanceId))) return fail('VEHICLE_INELIGIBLE');
    vehicleId = id;
    vehicleInstanceId = instanceId;
    leaseExpiresAt = entitlement.source === 'rental' ? entitlement.expiresAt : undefined;
    status = 'accepted';
    return { ok: true, ...snapshot() };
  }

  function startPickup() {
    if (status !== 'accepted') return fail('DRIVER_ORDER_NOT_ACCEPTED');
    status = 'pickup';
    return { ok: true, ...snapshot() };
  }

  function flagDiscontinuity(flag) {
    auditFlags.add(flag);
    requiresReview = true;
    stoppedSec = 0;
    return snapshot();
  }

  function recordDistance(from, to, metres) {
    if (!metres) {
      if (Math.abs(to.speedMps) > STOP_SPEED_MPS) auditFlags.add('NO_DISPLACEMENT');
      return;
    }
    addDistance(meter, 'rawMm', metres);
    if (from.speedMps === 0 && to.speedMps === 0) return;
    if (to.speedMps < -STOP_SPEED_MPS || from.speedMps < -STOP_SPEED_MPS) {
      auditFlags.add('REVERSAL');
      return;
    }

    const dx = to.x - from.x;
    const dz = to.z - from.z;
    let progress = edgeProgress.get(to.edgeId);
    if (!progress) {
      progress = { x: from.x, z: from.z, unitX: dx / metres, unitZ: dz / metres, furthestM: 0 };
      edgeProgress.set(to.edgeId, progress);
    } else if (from.edgeId !== to.edgeId) {
      auditFlags.add('REPEATED_EDGE');
      return;
    }

    const projection = (to.x - progress.x) * progress.unitX + (to.z - progress.z) * progress.unitZ;
    const gain = Math.max(0, projection - progress.furthestM);
    progress.furthestM = Math.max(progress.furthestM, projection);
    if (gain <= 1e-9) {
      auditFlags.add('REPEATED_DISTANCE');
      return;
    }
    addDistance(meter, 'eligibleMm', Math.min(gain, metres));
  }

  function freezeReceipt() {
    const ratingReasons = [];
    const detour = capReason !== undefined;
    if (meter.hardBrakes) ratingReasons.push(`急刹 ${meter.hardBrakes} 次`);
    else ratingReasons.push('全程无急刹');
    if (detour) ratingReasons.push('绕路超出合理里程，已限制计费里程');
    ratingReasons.push('终点停稳后下车');
    const billableDistanceM = billableMm() / MM_PER_M;
    return Object.freeze({
      settlementKey: `driver:${order.orderId}`, orderId: order.orderId,
      fareYuan: quote(billableDistanceM), rawDistanceM: meter.rawMm / MM_PER_M, billableDistanceM,
      tier: order.tier, rating: Math.max(1, 5 - Math.min(3, meter.hardBrakes) - Number(detour)),
      ratingReasons: Object.freeze(ratingReasons), ledgerScope: 'offline',
    });
  }

  function sampleMotion(input) {
    if (!['pickup', 'onboard', 'driving'].includes(status) || requiresReview) return snapshot();
    const motion = normalizeMotion(input);
    if (!motion) return flagDiscontinuity('INVALID_MOTION');
    if (motion.vehicleId !== vehicleId || motion.vehicleInstanceId !== vehicleInstanceId) {
      return flagDiscontinuity('VEHICLE_CHANGED');
    }
    if (leaseExpiresAt !== undefined && now() >= leaseExpiresAt) return flagDiscontinuity('LEASE_EXPIRED');
    const from = last;
    if (from && motion.fastTravelGen !== from.fastTravelGen) return flagDiscontinuity('FAST_TRAVEL');
    const metres = from ? metresBetween(from, motion) : 0;
    if (from && (metres > MAX_STEP_M ||
        metres > Math.max(Math.abs(from.speedMps), Math.abs(motion.speedMps)) * motion.dtSec + 0.01)) {
      return flagDiscontinuity('POSITION_JUMP');
    }
    if (from && from.edgeId !== motion.edgeId && isEdgeTransitionValid &&
        isEdgeTransitionValid(from.edgeId, motion.edgeId) !== true) {
      return flagDiscontinuity('ROAD_DISCONTINUITY');
    }
    last = motion;

    if (status === 'onboard') status = 'driving';
    const pickingUp = status === 'pickup';
    const stop = pickingUp ? order.pickup : order.destination;
    const radius = pickingUp ? 8 : 10;
    const stopped = from && Math.abs(from.speedMps) <= STOP_SPEED_MPS &&
      Math.abs(motion.speedMps) <= STOP_SPEED_MPS && metres <= STOP_SPEED_MPS * motion.dtSec &&
      metresBetween(from, stop) <= radius && metresBetween(motion, stop) <= radius;
    stoppedSec = stopped ? stoppedSec + motion.dtSec : 0;

    if (!pickingUp) {
      recordDistance(from, motion, metres);
      const brakingHard = Math.abs(from.speedMps) - Math.abs(motion.speedMps) >= 4 * motion.dtSec;
      if (brakingHard && !meter.brakingHard && Math.abs(from.speedMps) >= 3) meter.hardBrakes++;
      meter.brakingHard = brakingHard;
      if (meter.rawMm > budgetMm()) {
        auditFlags.add('DETOUR');
        capReason = 'DETOUR_LIMIT';
      }
    }
    if (stoppedSec + STOP_TIME_TOLERANCE >= 1) {
      stoppedSec = 0;
      if (!pickingUp && billableMm() === 0) return snapshot();
      status = pickingUp ? 'onboard' : 'arrived';
      if (status === 'arrived') receipt = freezeReceipt();
    }
    return snapshot();
  }

  function settle() {
    if (status === 'paid') return Promise.resolve({ ok: true, settlement: receipt });
    if (pendingSettlement) return pendingSettlement;
    if (status !== 'arrived') return Promise.resolve(fail('DRIVER_NOT_ARRIVED'));
    if (typeof onSettle !== 'function') return Promise.resolve(fail('DRIVER_LEDGER_REQUIRED'));
    status = 'settling';
    pendingSettlement = Promise.resolve().then(async () => {
      const result = await onSettle(receipt);
      if (result?.ok !== true) return fail(result?.code ?? 'DRIVER_CREDIT_FAILED');
      status = 'paid';
      return { ok: true, settlement: receipt };
    }).catch(() => fail('DRIVER_CREDIT_FAILED')).finally(() => {
      if (status === 'settling') status = 'arrived';
      pendingSettlement = undefined;
    });
    return pendingSettlement;
  }

  function cancel() {
    if (!['offered', 'accepted', 'pickup', 'onboard', 'driving'].includes(status)) {
      return fail('DRIVER_CANNOT_CANCEL');
    }
    status = 'cancelled';
    return { ok: true, ...snapshot() };
  }

  function serializeCheckpoint() {
    return structuredClone({
      version: 1, status, order, vehicleId, vehicleInstanceId, leaseExpiresAt, last,
      stoppedSec, requiresReview, meter, capReason, auditFlags: [...auditFlags],
      edgeProgress: [...edgeProgress],
    });
  }

  function restoreCheckpoint(checkpoint) {
    if (status !== 'idle') return fail('DRIVER_ORDER_ACTIVE');
    let cp;
    try {
      cp = structuredClone(checkpoint);
    } catch {
      // Malformed data follows the same fail-closed path as a stale checkpoint.
    }
    const savedOrder = normalizeOrder(cp?.order);
    if (!savedOrder || !validCheckpoint(cp, savedOrder) || !confirmsContinuity(confirmCheckpoint, cp)) {
      status = 'cancelled';
      auditFlags.add('CHECKPOINT_DISCONTINUITY');
      return fail('DRIVER_CHECKPOINT_DISCONTINUITY');
    }
    order = savedOrder;
    ({ status, vehicleId, vehicleInstanceId, leaseExpiresAt, stoppedSec, requiresReview, meter, capReason } = cp);
    last = cp.last && normalizeMotion(cp.last);
    for (const entry of cp.edgeProgress) edgeProgress.set(...entry);
    for (const flag of cp.auditFlags) auditFlags.add(flag);
    if (['arrived', 'settling', 'paid'].includes(status)) {
      receipt = freezeReceipt();
      if (status === 'settling') status = 'arrived';
    }
    expire();
    return { ok: true, ...snapshot() };
  }

  return Object.freeze({
    listAvailableOrders, offerOrder, acceptOrder, startPickup, sampleMotion, expire, snapshot,
    settle, cancel, serializeCheckpoint, restoreCheckpoint,
  });
}

function confirmsContinuity(confirmCheckpoint, checkpoint) {
  try {
    return confirmCheckpoint?.(structuredClone(checkpoint)) === true;
  } catch {
    return false;
  }
}

function validCheckpoint(cp, order) {
  if (cp.version !== 1 || !['offered', 'accepted', 'pickup', 'onboard', 'driving',
    'arrived', 'settling', 'paid', 'expired', 'cancelled'].includes(cp.status) ||
      typeof cp.requiresReview !== 'boolean' || cp.requiresReview ||
      !Number.isFinite(cp.stoppedSec) || cp.stoppedSec < 0 || cp.stoppedSec >= 1 ||
      !Array.isArray(cp.auditFlags) || !cp.auditFlags.every(validId) ||
      !Array.isArray(cp.edgeProgress) ||
      (cp.capReason !== undefined && cp.capReason !== 'DETOUR_LIMIT')) return false;
  const hasStarted = ['onboard', 'driving', 'arrived', 'settling', 'paid'].includes(cp.status);
  const last = cp.last && normalizeMotion(cp.last);
  if ((hasStarted && !last) || (cp.last !== undefined && (!last || last.vehicleId !== cp.vehicleId ||
      last.vehicleInstanceId !== cp.vehicleInstanceId))) return false;
  if ((!['offered', 'expired', 'cancelled'].includes(cp.status) || cp.vehicleId !== undefined) &&
      (!Object.hasOwn(DRIVER_VEHICLE_ELIGIBILITY, cp.vehicleId) ||
      !DRIVER_VEHICLE_ELIGIBILITY[cp.vehicleId].includes(order.tier))) return false;
  if ((cp.vehicleInstanceId !== undefined && !validId(cp.vehicleInstanceId)) ||
      (cp.leaseExpiresAt !== undefined && !Number.isSafeInteger(cp.leaseExpiresAt))) return false;
  const meter = cp.meter;
  if (!meter || ![meter.rawMm, meter.eligibleMm, meter.hardBrakes].every(
    value => Number.isSafeInteger(value) && value >= 0,
  ) || meter.eligibleMm > meter.rawMm || typeof meter.brakingHard !== 'boolean' ||
      ![meter.rawRemainderMm, meter.eligibleRemainderMm].every(
        value => Number.isFinite(value) && Math.abs(value) <= 0.5,
      ) ||
      (cp.capReason === 'DETOUR_LIMIT') !== (meter.rawMm > Math.floor(order.estimatedDistanceM * 1600))) return false;
  return cp.edgeProgress.every(entry => {
    if (!Array.isArray(entry) || entry.length !== 2 || !validEdge(entry[0])) return false;
    const progress = entry[1];
    return validPoint(progress) && Math.abs(Math.hypot(progress.unitX, progress.unitZ) - 1) < 1e-9 &&
      Number.isFinite(progress.furthestM) && progress.furthestM >= 0;
  });
}
