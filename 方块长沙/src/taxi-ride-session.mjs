import { photoId } from './browser-crypto.mjs';
import { TAXI_TIERS, quoteTaxiFare } from './taxi-service.mjs';
import { vehicleSpec } from './vehicle-contract.mjs';
import { createVehicleModel as buildVehicleModel } from './vehicle-models.mjs';

const TICK = 1 / 60;
const DISPATCH_TICKS = 36;
const BOARDING_TICKS = 48;
const HAIL_ROADS = new Set(['avenue', 'street']);
const fail = code => ({ ok: false, code });
const horizontalDistance = (from, to) => Math.hypot(to.x - from.x, to.z - from.z);
const validPoint = point => Number.isFinite(point?.x) && Number.isFinite(point?.z) &&
  (point.y === undefined || Number.isFinite(point.y));

function roadPoints(route) {
  const points = route?.points ?? route;
  if (route?.reachable === false || !Array.isArray(points) || points.length < 2) return null;
  const copy = [];
  for (const point of points) {
    if (!validPoint(point)) return null;
    if (!copy.length || horizontalDistance(copy.at(-1), point) > 0) {
      copy.push({ x: point.x, y: point.y ?? 0, z: point.z });
    }
  }
  return copy.length >= 2 ? copy : null;
}

function yawTo(from, to) {
  return Math.atan2(from.x - to.x, from.z - to.z);
}

function interpolate(from, to, fraction) {
  return {
    x: from.x + (to.x - from.x) * fraction,
    y: from.y + (to.y - from.y) * fraction,
    z: from.z + (to.z - from.z) * fraction,
  };
}

// Routes use world metres and may be arrays or routes.mjs results. Plan from a
// nearby road junction to the pickup, then start the passenger route there.
// onSettle must atomically debit fareYuan and journal settlementId, accepting
// the same ID on retry. The session keeps the receipt even on adapter failure.
export function createTaxiRideSession({ scene, createVehicleModel = buildVehicleModel, onSettle } = {}) {
  let status = 'idle';
  let elapsed = 0, phaseTicks = 0;
  let tier, hour, spec, model, position, yaw, passengerRoute, path, nextPoint, rideId;
  let distanceMeters = 0, pickupMeters = 0, fareYuan = 0;
  let seat, pullingOver = false, pullOverEstimated = false, disposed = false;
  let receipt, pendingSettlement, settlementError;

  function snapshot() {
    return {
      status, tier, vehicleId: spec?.id, position: position && { ...position }, yaw,
      distanceKm: distanceMeters / 1000, fareYuan, pullingOver, pullOverEstimated,
      settlement: receipt, settlementError,
    };
  }

  function setPath(points) {
    path = points;
    nextPoint = 1;
  }

  function requestRide({ method, tier: requestedTier = method === 'hail' ? 'taxi' : 'economy',
    hour: localHour, balance, pickupRoute, rideRoute, roadClass, seat: requestedSeat = 'rear' } = {}) {
    if (disposed || status !== 'idle') return fail('TAXI_RIDE_ACTIVE');
    if (!Object.hasOwn(TAXI_TIERS, requestedTier) ||
        (method !== undefined && method !== (requestedTier === 'taxi' ? 'hail' : 'app'))) {
      return fail('INVALID_TAXI_SERVICE');
    }
    if (requestedTier === 'taxi' && !HAIL_ROADS.has(roadClass)) return fail('TAXI_HAIL_ROAD_REQUIRED');
    if (!Number.isFinite(localHour) || localHour < 0 || localHour >= 24 ||
        (requestedSeat !== 'rear' && requestedSeat !== 'front')) return fail('INVALID_TAXI_TRIP');
    const approach = roadPoints(pickupRoute);
    const trip = roadPoints(rideRoute);
    if (!approach || !trip || horizontalDistance(approach.at(-1), trip[0]) > 0.01 ||
        Math.abs(approach.at(-1).y - trip[0].y) > 0.01) return fail('INVALID_TAXI_ROUTE');
    const startFare = quoteTaxiFare({ distanceMeters: 0, hour: localHour, tier: requestedTier });
    if (!Number.isSafeInteger(balance) || balance < startFare) return fail('INSUFFICIENT_FUNDS');
    if (typeof onSettle !== 'function') return fail('TAXI_LEDGER_REQUIRED');

    const chosenSpec = vehicleSpec(requestedTier === 'luxury' ? 'luxury-sedan' : TAXI_TIERS[requestedTier].vehicleId);
    rideId = `taxi:${photoId()}`;
    model = createVehicleModel(chosenSpec.id);
    model.root.traverse(node => { node.userData.renderDomain = 'dynamic-entity'; });
    spec = chosenSpec;
    tier = requestedTier;
    hour = localHour;
    seat = requestedSeat;
    passengerRoute = trip;
    position = approach[0];
    yaw = yawTo(position, approach[1]);
    setPath(approach);
    syncModel(0, 0);
    scene?.add(model.root);
    status = 'dispatching';
    phaseTicks = DISPATCH_TICKS;
    return { ok: true, ride: snapshot() };
  }

  function board() {
    if (status !== 'boarding') return fail('TAXI_NOT_BOARDING');
    passengerRoute[0] = position;
    setPath(passengerRoute);
    status = 'riding';
    fareYuan = quoteTaxiFare({ distanceMeters, hour, tier });
    return { ok: true, ride: snapshot() };
  }

  function syncModel(speed, distance) {
    model.root.position.set(position.x, position.y, position.z);
    model.root.rotation.y = yaw;
    model.update?.({ speed, distance });
  }

  function advance(speed, alreadyTraveled) {
    let budget = speed * TICK;
    let traveled = 0;
    while (budget > 0 && nextPoint < path.length) {
      const target = path[nextPoint];
      const remaining = horizontalDistance(position, target);
      if (remaining > 0) yaw = yawTo(position, target);
      const moved = Math.min(budget, remaining);
      if (moved === remaining) {
        position = target;
        nextPoint++;
      } else {
        position = interpolate(position, target, moved / remaining);
      }
      traveled += moved;
      budget -= moved;
    }
    syncModel(nextPoint < path.length ? speed : 0, alreadyTraveled + traveled);
    return traveled;
  }

  function removeVehicle() {
    if (!model) return;
    const current = model;
    model = null;
    current.dispose();
  }

  function settle() {
    if (status === 'settled') return Promise.resolve({ ok: true, settlement: receipt });
    if (pendingSettlement) return pendingSettlement;
    if (!receipt) return Promise.resolve(fail('TAXI_NOT_ARRIVED'));
    settlementError = undefined;
    pendingSettlement = Promise.resolve().then(async () => {
      const result = await onSettle(receipt);
      if (result !== undefined && result?.ok !== true) {
        settlementError = result?.code ?? 'TAXI_DEBIT_FAILED';
        return fail(settlementError);
      }
      status = 'settled';
      removeVehicle();
      return { ok: true, settlement: receipt };
    }).catch(() => {
      settlementError = 'TAXI_DEBIT_FAILED';
      return fail(settlementError);
    }).finally(() => { pendingSettlement = null; });
    return pendingSettlement;
  }

  function finish() {
    receipt ??= Object.freeze({ settlementId: rideId, fareYuan, distanceKm: distanceMeters / 1000,
      tier, vehicleId: spec.id });
    return settle();
  }

  function tick() {
    switch (status) {
      case 'dispatching':
        if (--phaseTicks === 0) status = 'arriving';
        break;
      case 'arriving':
        pickupMeters += advance(8, pickupMeters);
        if (nextPoint === path.length) {
          status = 'boarding';
          phaseTicks = BOARDING_TICKS;
        }
        break;
      case 'boarding':
        if (--phaseTicks === 0) board();
        break;
      case 'riding':
        distanceMeters += advance(pullingOver ? 4 : spec.dynamics.cruiseSpeed, pickupMeters + distanceMeters);
        fareYuan = quoteTaxiFare({ distanceMeters: Math.round(distanceMeters * 1e6) / 1e6, hour, tier });
        if (nextPoint === path.length) finish();
        break;
    }
  }

  // dt is elapsed seconds from the host simulation. No independent frame loop.
  function step(dt) {
    if (!Number.isFinite(dt) || dt < 0) throw new RangeError('Invalid taxi time step');
    if (disposed || status === 'idle' || status === 'cancelled' || receipt) return snapshot();
    elapsed += dt;
    while (elapsed >= TICK - 1e-12 && !receipt) {
      elapsed -= TICK;
      tick();
    }
    return snapshot();
  }

  // A vetted curb path can be supplied by the caller. For an authored route
  // without curb data, a short right-hand turnout is a gameplay estimate.
  function requestPullOver(curbRoute) {
    if (status !== 'riding' || receipt) return fail('TAXI_NOT_RIDING');
    if (pullingOver) return { ok: true, ride: snapshot() };
    let turnout;
    if (curbRoute !== undefined) {
      turnout = roadPoints(curbRoute);
      if (!turnout || horizontalDistance(position, turnout[0]) > 0.01 ||
          Math.abs(position.y - turnout[0].y) > 0.01) return fail('INVALID_TAXI_ROUTE');
      turnout[0] = position;
    } else {
      const target = path[nextPoint];
      const remaining = horizontalDistance(position, target);
      const from = remaining < 12 && nextPoint + 1 < path.length ? target : position;
      const to = from === target ? path[nextPoint + 1] : target;
      const length = horizontalDistance(from, to);
      const ahead = length ? interpolate(from, to, Math.min(1, 12 / length)) : to;
      const heading = length ? yawTo(from, to) : yaw;
      const curb = { ...ahead, x: ahead.x + 2 * Math.cos(heading), z: ahead.z - 2 * Math.sin(heading) };
      turnout = from === position ? [position, curb] : [position, from, curb];
    }
    setPath(turnout);
    pullingOver = true;
    pullOverEstimated = curbRoute === undefined;
    return { ok: true, ride: snapshot() };
  }

  function getPassengerCameraState({ roadBump = 0 } = {}) {
    if (status !== 'riding') return null;
    const { rideFeel, driveFeel, dimensions } = spec;
    // The current catalog stores suspension/isolation under driveFeel.
    const suspensionFilter = rideFeel.suspensionFilter ?? driveFeel.suspensionComfort;
    const cabinIsolation = rideFeel.cabinIsolation ?? driveFeel.cabinIsolation;
    const forward = seat === 'front' ? dimensions.wheelbase * 0.18
      : -dimensions.wheelbase * (rideFeel.seatView === 'executive-lounge' ? 0.31 : 0.24);
    const right = dimensions.width * (seat === 'front' ? 0.20 : 0.17);
    const bump = Number.isFinite(roadBump) ? roadBump * (1 - suspensionFilter) : 0;
    const eye = {
      x: position.x + right * Math.cos(yaw) - forward * Math.sin(yaw),
      y: position.y + dimensions.height * 0.81 + bump,
      z: position.z - right * Math.sin(yaw) - forward * Math.cos(yaw),
    };
    return { position: eye, yaw, seat, seatView: rideFeel.seatView, suspensionFilter, cabinIsolation,
      target: { x: eye.x - 6 * Math.sin(yaw), y: eye.y, z: eye.z - 6 * Math.cos(yaw) },
      fareYuan, distanceKm: distanceMeters / 1000, tier, comfortScore: rideFeel.passengerComfort };
  }

  function cancel() {
    if (status === 'riding' || receipt) return finish();
    if (status !== 'settled') status = 'cancelled';
    removeVehicle();
    return { ok: true, ride: snapshot() };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    cancel();
    removeVehicle();
  }

  return Object.freeze({ requestRide, step, board, cancel, requestPullOver, getPassengerCameraState,
    settle, snapshot, dispose, get vehicleRoot() { return model?.root ?? null; } });
}
