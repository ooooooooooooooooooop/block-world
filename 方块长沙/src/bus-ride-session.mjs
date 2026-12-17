import { applyBusLivery, createSimpleBusModel } from './bus-livery.mjs';
import { BUS_FLAT_FARE_YUAN } from './bus-network.mjs';

export const BUS_RIDE_STATES = Object.freeze([
  'idle',
  'waitingAtStop',
  'boarding',
  'riding',
  'dwelling',
  'alighting',
]);

export const BUS_FARE_YUAN = BUS_FLAT_FARE_YUAN;

const CRUISE_SPEED_MPS = 10.0;
const BOARDING_SECONDS = 1.5;
const DWELL_SECONDS = 4.0;
const MAX_STEP_DT = 120;

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const fail = (code, extra = {}) => ({ ok: false, code, ...extra });

function safeGroundY(groundAt, x, z) {
  if (typeof groundAt !== 'function' || !isFiniteNumber(x) || !isFiniteNumber(z)) return 0;
  try {
    const y = groundAt(x, z);
    return isFiniteNumber(y) ? y : 0;
  } catch {
    return 0;
  }
}

function safeNow(nowFn) {
  if (typeof nowFn !== 'function') return 0;
  try {
    const value = nowFn();
    return isFiniteNumber(value) && value >= 0 ? value : 0;
  } catch {
    return 0;
  }
}

function validateNetwork(network) {
  return (
    isPlainObject(network) &&
    typeof network.getRoute === 'function' &&
    typeof network.getStop === 'function' &&
    typeof network.getRouteStops === 'function' &&
    typeof network.sampleRoutePosition === 'function' &&
    typeof network.estimateNextBusMinutes === 'function'
  );
}

/**
 * Create a Changsha flat-fare (2 yuan) bus ride state machine:
 * idle -> waitingAtStop -> boarding (idempotent 2-yuan fare on board) -> riding <-> dwelling -> alighting
 */
export function createBusRideSession({
  network,
  onSettle,
  groundAt = null,
  scene = null,
  now = () => 0,
  createBusModel = null,
} = {}) {
  if (!validateNetwork(network)) {
    throw new TypeError('createBusRideSession requires a valid bus network instance');
  }

  let status = 'idle';
  let disposed = false;
  let sessionSeq = 0;
  let rideSeq = 0;
  let rideId = null;
  let route = null;
  let routeStops = [];
  let boardStopIndex = -1;
  let currentStopIndex = -1;
  let distanceMeters = 0;
  let traveledMeters = 0;
  let segmentIndex = 0;
  let position = null;
  let yaw = 0;
  let waitRemainingSeconds = 0;
  let busArrived = false;
  let boardingRemainingSeconds = 0;
  let dwellRemainingSeconds = 0;
  let stopsRidden = 0;
  let crossedGaps = [];

  let fareSettled = false;
  let pendingSettlement = null;
  let settlementReceipt = null;
  let settlementError = null;

  let busModel = null;
  let busLivery = null;

  function currentStopEntry() {
    if (currentStopIndex < 0 || currentStopIndex >= routeStops.length) return null;
    return routeStops[currentStopIndex];
  }

  function nextStopEntry() {
    const nextIdx = currentStopIndex + 1;
    if (nextIdx < 0 || nextIdx >= routeStops.length) return null;
    return routeStops[nextIdx];
  }

  function snapshot() {
    const curStop = currentStopEntry();
    const nxtStop = nextStopEntry();
    return {
      status,
      disposed,
      rideId,
      routeId: route?.id ?? null,
      lineRef: route?.lineRef ?? null,
      routeName: route?.name ?? null,
      colour: route?.colour ?? null,
      boardStopId: boardStopIndex >= 0 ? routeStops[boardStopIndex]?.stopId ?? null : null,
      currentStopId: curStop?.stopId ?? null,
      currentStopName: curStop?.stop?.name ?? null,
      currentStopIndex,
      nextStopId: nxtStop?.stopId ?? null,
      nextStopName: nxtStop?.stop?.name ?? null,
      stopsRidden,
      distanceMeters,
      traveledMeters,
      segmentIndex,
      position: position ? { ...position } : null,
      yaw,
      waitRemainingSeconds,
      busArrived,
      dwellRemainingSeconds,
      fareYuan: fareSettled ? BUS_FARE_YUAN : 0,
      fareSettled,
      settlement: settlementReceipt,
      settlementError,
      crossedGaps: [...crossedGaps],
    };
  }

  function detachBusModel() {
    if (busLivery) {
      try {
        busLivery.dispose();
      } catch {
        // ignore cleanup error
      }
      busLivery = null;
    }
    if (busModel) {
      try {
        busModel.root?.removeFromParent?.();
        busModel.dispose?.();
      } catch {
        // ignore cleanup error
      }
      busModel = null;
    }
  }

  function syncBusModel() {
    if (!busModel?.root || !position) return;
    busModel.root.position.set(position.x, position.y, position.z);
    busModel.root.rotation.y = yaw;
  }

  function spawnBusModel() {
    if (!scene || !route || busModel) return;
    const factory = typeof createBusModel === 'function' ? createBusModel : createSimpleBusModel;
    busModel = factory(route);
    if (busModel?.root) {
      busLivery = applyBusLivery(busModel, { lineRef: route.lineRef, colour: route.colour });
      syncBusModel();
      scene.add?.(busModel.root);
    }
  }

  function updatePoseFromDistance(dist) {
    if (!route) return;
    const prevSeg = segmentIndex;
    const sampled = network.sampleRoutePosition(route.id, dist);
    if (!sampled) return;

    if (sampled.segmentIndex > prevSeg && Array.isArray(route.gaps)) {
      for (const gap of route.gaps) {
        if (gap.afterSegmentIndex >= prevSeg && gap.afterSegmentIndex < sampled.segmentIndex) {
          crossedGaps.push(gap);
        }
      }
    }

    distanceMeters = sampled.distanceMeters;
    segmentIndex = sampled.segmentIndex;
    yaw = sampled.yaw;
    position = {
      x: sampled.x,
      y: safeGroundY(groundAt, sampled.x, sampled.z),
      z: sampled.z,
    };
    syncBusModel();
  }

  function resetInternal() {
    sessionSeq += 1;
    detachBusModel();
    status = 'idle';
    rideId = null;
    route = null;
    routeStops = [];
    boardStopIndex = -1;
    currentStopIndex = -1;
    distanceMeters = 0;
    traveledMeters = 0;
    segmentIndex = 0;
    position = null;
    yaw = 0;
    waitRemainingSeconds = 0;
    busArrived = false;
    boardingRemainingSeconds = 0;
    dwellRemainingSeconds = 0;
    stopsRidden = 0;
    crossedGaps = [];
    fareSettled = false;
    pendingSettlement = null;
    settlementReceipt = null;
    settlementError = null;
  }

  function waitAtStop(arg1, arg2) {
    if (disposed) return fail('BUS_SESSION_DISPOSED');
    if (status !== 'idle') return fail('BUS_SESSION_ACTIVE');

    let stopId;
    let routeId;
    if (isPlainObject(arg1)) {
      stopId = arg1.stopId;
      routeId = arg1.routeId;
    } else if (typeof arg1 === 'string') {
      stopId = arg1;
      routeId = arg2;
    } else {
      return fail('INVALID_WAIT_REQUEST');
    }

    if (typeof stopId !== 'string' || !stopId || typeof routeId !== 'string' || !routeId) {
      return fail('INVALID_WAIT_REQUEST');
    }

    const foundRoute = network.getRoute(routeId);
    const foundStop = network.getStop(stopId);
    if (!foundRoute || !foundStop) return fail('BUS_ROUTE_OR_STOP_NOT_FOUND');

    const seq = network.getRouteStops(routeId);
    const idx = seq.findIndex((entry) => entry.stopId === stopId);
    if (idx < 0) return fail('STOP_NOT_ON_ROUTE');
    if (idx >= seq.length - 1) return fail('BUS_TERMINUS_STOP');

    sessionSeq += 1;
    rideSeq += 1;
    rideId = `bus:${rideSeq}:${foundRoute.lineRef}:${stopId}`;
    route = foundRoute;
    routeStops = seq;
    boardStopIndex = idx;
    currentStopIndex = idx;
    distanceMeters = seq[idx].distanceMeters;
    traveledMeters = 0;
    stopsRidden = 0;
    crossedGaps = [];
    fareSettled = false;
    settlementReceipt = null;
    settlementError = null;

    const eta = network.estimateNextBusMinutes(routeId, { nowMs: safeNow(now), stopIndex: idx });
    waitRemainingSeconds = eta ? eta.remainingSeconds : 60;
    busArrived = false;
    status = 'waitingAtStop';

    updatePoseFromDistance(distanceMeters);
    return { ok: true, ride: snapshot() };
  }

  function buildReceipt() {
    if (!settlementReceipt) {
      const fareYuan = Number.isSafeInteger(network.fares?.fareYuan) ? network.fares.fareYuan : BUS_FARE_YUAN;
      settlementReceipt = Object.freeze({
        settlementId: `${rideId}:fare`,
        fareYuan,
        currency: network.fares?.currency ?? 'CNY',
        routeId: route.id,
        lineRef: route.lineRef,
        boardStopId: routeStops[boardStopIndex]?.stopId ?? null,
        timestamp: safeNow(now),
      });
    }
    return settlementReceipt;
  }

  function finishBoardingSuccess() {
    fareSettled = true;
    settlementError = null;
    status = 'boarding';
    busArrived = true;
    waitRemainingSeconds = 0;
    boardingRemainingSeconds = BOARDING_SECONDS;
    spawnBusModel();
    return { ok: true, settlement: settlementReceipt, ride: snapshot() };
  }

  function board() {
    if (disposed) return fail('BUS_SESSION_DISPOSED');
    if (status !== 'waitingAtStop' && status !== 'boarding') {
      return fail('BUS_NOT_AT_STOP');
    }
    if (fareSettled) {
      return { ok: true, alreadySettled: true, settlement: settlementReceipt, ride: snapshot() };
    }
    if (pendingSettlement) {
      return pendingSettlement;
    }
    if (typeof onSettle !== 'function') {
      return fail('BUS_LEDGER_REQUIRED');
    }

    const capturedSeq = sessionSeq;
    const receipt = buildReceipt();
    settlementError = null;
    status = 'boarding';
    busArrived = true;
    waitRemainingSeconds = 0;

    let result;
    try {
      result = onSettle(receipt);
    } catch {
      if (disposed) return fail('BUS_SESSION_DISPOSED');
      if (capturedSeq !== sessionSeq) return fail('BUS_SESSION_STALE', { settlement: receipt });
      settlementError = 'BUS_FARE_DEBIT_FAILED';
      return fail(settlementError, { settlement: receipt });
    }

    if (result && typeof result.then === 'function') {
      const settlementPromise = result
        .then((resolved) => {
          if (disposed) return fail('BUS_SESSION_DISPOSED');
          if (capturedSeq !== sessionSeq) return fail('BUS_SESSION_STALE', { settlement: receipt });
          if (resolved !== undefined && resolved?.ok !== true) {
            settlementError = resolved?.code ?? 'BUS_FARE_DEBIT_FAILED';
            return fail(settlementError, { settlement: receipt });
          }
          return finishBoardingSuccess();
        })
        .catch(() => {
          if (disposed) return fail('BUS_SESSION_DISPOSED');
          if (capturedSeq !== sessionSeq) return fail('BUS_SESSION_STALE', { settlement: receipt });
          settlementError = 'BUS_FARE_DEBIT_FAILED';
          return fail(settlementError, { settlement: receipt });
        })
        .finally(() => {
          if (capturedSeq === sessionSeq) {
            pendingSettlement = null;
          }
        });
      if (capturedSeq === sessionSeq) {
        pendingSettlement = settlementPromise;
      }
      return settlementPromise;
    }

    if (disposed) return fail('BUS_SESSION_DISPOSED');
    if (capturedSeq !== sessionSeq) return fail('BUS_SESSION_STALE', { settlement: receipt });

    if (result !== undefined && result?.ok !== true) {
      settlementError = result?.code ?? 'BUS_FARE_DEBIT_FAILED';
      return fail(settlementError, { settlement: receipt });
    }

    return finishBoardingSuccess();
  }

  function snapPositionToStop(stopEntry) {
    const stop = stopEntry?.stop;
    if (!stop || !isFiniteNumber(stop.x) || !isFiniteNumber(stop.z)) return;
    position = {
      x: stop.x,
      y: safeGroundY(groundAt, stop.x, stop.z),
      z: stop.z,
    };
  }

  function enterAlighting() {
    sessionSeq += 1;
    pendingSettlement = null;
    status = 'alighting';
    dwellRemainingSeconds = 0;
    boardingRemainingSeconds = 0;
    detachBusModel();
    return { ok: true, ride: snapshot() };
  }

  function step(dt) {
    if (disposed || !isFiniteNumber(dt) || dt < 0) return snapshot();
    if (status === 'idle' || status === 'alighting') return snapshot();

    let remaining = Math.min(dt, MAX_STEP_DT);

    while (remaining > 1e-9) {
      if (status === 'waitingAtStop') {
        if (waitRemainingSeconds > remaining) {
          waitRemainingSeconds -= remaining;
          remaining = 0;
        } else {
          remaining -= waitRemainingSeconds;
          waitRemainingSeconds = 0;
          busArrived = true;
          spawnBusModel();
          break;
        }
      } else if (status === 'boarding') {
        if (!fareSettled) break;
        if (boardingRemainingSeconds > remaining) {
          boardingRemainingSeconds -= remaining;
          remaining = 0;
        } else {
          remaining -= boardingRemainingSeconds;
          boardingRemainingSeconds = 0;
          status = 'riding';
        }
      } else if (status === 'dwelling') {
        if (dwellRemainingSeconds > remaining) {
          dwellRemainingSeconds -= remaining;
          remaining = 0;
        } else {
          remaining -= dwellRemainingSeconds;
          dwellRemainingSeconds = 0;
          if (currentStopIndex >= routeStops.length - 1) {
            enterAlighting();
            break;
          }
          status = 'riding';
        }
      } else if (status === 'riding') {
        const target = nextStopEntry();
        if (!target) {
          enterAlighting();
          break;
        }
        const distToNext = Math.max(0, target.distanceMeters - distanceMeters);
        const maxMove = CRUISE_SPEED_MPS * remaining;
        if (maxMove < distToNext - 1e-6) {
          traveledMeters += maxMove;
          updatePoseFromDistance(distanceMeters + maxMove);
          remaining = 0;
        } else {
          const usedTime = distToNext / CRUISE_SPEED_MPS;
          remaining = Math.max(0, remaining - usedTime);
          traveledMeters += distToNext;
          currentStopIndex += 1;
          stopsRidden += 1;
          updatePoseFromDistance(target.distanceMeters);
          if (currentStopIndex >= routeStops.length - 1) {
            enterAlighting();
            break;
          }
          status = 'dwelling';
          dwellRemainingSeconds = DWELL_SECONDS;
        }
      } else {
        break;
      }
    }

    return snapshot();
  }

  function skipToNextStop() {
    if (disposed) return fail('BUS_SESSION_DISPOSED');
    if (status === 'idle' || status === 'alighting') return fail('BUS_NOT_ACTIVE');

    if (status === 'waitingAtStop') {
      waitRemainingSeconds = 0;
      busArrived = true;
      spawnBusModel();
      return { ok: true, ride: snapshot() };
    }

    if (status === 'boarding' && !fareSettled) {
      return fail('BUS_FARE_NOT_SETTLED');
    }

    const target = nextStopEntry();
    if (!target) {
      return enterAlighting();
    }

    const delta = Math.max(0, target.distanceMeters - distanceMeters);
    traveledMeters += delta;
    currentStopIndex += 1;
    stopsRidden += 1;
    updatePoseFromDistance(target.distanceMeters);

    if (currentStopIndex >= routeStops.length - 1) {
      return enterAlighting();
    }

    status = 'dwelling';
    dwellRemainingSeconds = DWELL_SECONDS;
    return { ok: true, ride: snapshot() };
  }

  function alight() {
    if (disposed) return fail('BUS_SESSION_DISPOSED');
    if (status === 'idle') return fail('BUS_NOT_RIDING');
    if (status === 'alighting') {
      return { ok: true, alreadyAlighting: true, ride: snapshot() };
    }
    if (status === 'waitingAtStop') {
      resetInternal();
      return { ok: true, cancelledWait: true, ride: snapshot() };
    }
    if (status === 'riding') {
      const target = nextStopEntry();
      if (target) {
        const delta = Math.max(0, target.distanceMeters - distanceMeters);
        traveledMeters += delta;
        currentStopIndex += 1;
        stopsRidden += 1;
        updatePoseFromDistance(target.distanceMeters);
        snapPositionToStop(target);
      } else {
        snapPositionToStop(currentStopEntry());
      }
      const res = enterAlighting();
      return { ...res, alightedAtNextStop: Boolean(target) };
    }
    snapPositionToStop(currentStopEntry());
    return enterAlighting();
  }

  function reset() {
    if (disposed) return fail('BUS_SESSION_DISPOSED');
    resetInternal();
    return { ok: true, ride: snapshot() };
  }

  function dispose() {
    if (disposed) return;
    resetInternal();
    disposed = true;
  }

  return {
    waitAtStop,
    board,
    step,
    skipToNextStop,
    alight,
    reset,
    getState: snapshot,
    dispose,
  };
}
