/**
 * Changsha intercity rail ride session state machine.
 * States: idle -> settling -> ticketed -> gateIn -> onPlatform -> boarding -> riding <-> dwelling -> alighting
 * Zero PointLight, 0 rAF, async/sync idempotent ticket settlement & dispose().
 */

export const RAIL_RIDE_STATES = Object.freeze([
  'idle',
  'settling',
  'ticketed',
  'gateIn',
  'onPlatform',
  'boarding',
  'riding',
  'dwelling',
  'alighting',
]);

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNum(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function cleanString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function sampleRoutePose(route, distanceMeters, baseY = 0) {
  if (!route || !Array.isArray(route.polyline) || route.polyline.length < 2) return null;
  const poly = route.polyline;
  const cum = route.cumulative;
  const total = route.distanceMeters || 0;
  const clamped = Math.max(0, Math.min(total, isFiniteNum(distanceMeters) ? distanceMeters : 0));

  let lo = 0;
  let hi = cum.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= clamped) lo = mid;
    else hi = mid;
  }

  const segStart = cum[lo];
  const segEnd = cum[lo + 1];
  const segLen = Math.max(1e-6, segEnd - segStart);
  const t = Math.max(0, Math.min(1, (clamped - segStart) / segLen));

  const ax = poly[lo][0];
  const az = poly[lo][1];
  const bx = poly[lo + 1][0];
  const bz = poly[lo + 1][1];
  const x = ax + (bx - ax) * t;
  const z = az + (bz - az) * t;
  const dx = bx - ax;
  const dz = bz - az;
  const yaw = Math.hypot(dx, dz) > 1e-6 ? Math.atan2(dx, dz) : 0;

  return Object.freeze({
    x,
    y: isFiniteNum(baseY) ? baseY : 0,
    z,
    yaw,
    pitch: 0,
    distanceMeters: clamped,
    progress: total > 0 ? clamped / total : 0,
  });
}

export function createRailRideSession(options = {}) {
  const opts = isRecord(options) ? options : {};
  const network = isRecord(opts.network) && opts.network.valid === true ? opts.network : null;
  const debitFare = typeof opts.debitFare === 'function'
    ? opts.debitFare
    : (typeof opts.onSettle === 'function' ? opts.onSettle : null);
  const defaultFareTable = isRecord(opts.fareTable) ? opts.fareTable : null;
  let onTransition = typeof opts.onTransition === 'function' ? opts.onTransition : null;

  const boardingDurationSec = isFiniteNum(opts.boardingDurationSec) && opts.boardingDurationSec > 0 ? opts.boardingDurationSec : 4;
  const dwellDurationSec = isFiniteNum(opts.dwellDurationSec) && opts.dwellDurationSec > 0 ? opts.dwellDurationSec : 18;
  const baseElevationY = isFiniteNum(opts.baseElevationY) ? opts.baseElevationY : 9.0;

  let disposed = false;
  let state = 'idle';
  let seq = 0;
  let tripSeq = 0;
  let settlementError = null;
  let pendingSettlement = null;
  let route = null;
  let ticket = null;
  let receipt = null;
  let currentStopIndex = 0;
  let distanceMeters = 0;
  let speedKmh = 0;
  let timerSec = 0;
  let alightedStop = null;
  let earlyAlight = false;
  let pose = null;

  const settledReceipts = new Map();
  const cancelledFingerprints = new Map();

  function buildFingerprint(r, fareYuan) {
    return Object.freeze({
      fromStopId: r.fromStation.id,
      toStopId: r.toStation.id,
      fareYuan,
      lineId: r.lineId,
    });
  }

  function fingerprintMatches(fp, r, fareYuan) {
    return Boolean(
      fp
      && fp.fromStopId === r.fromStation.id
      && fp.toStopId === r.toStation.id
      && fp.fareYuan === fareYuan
      && (!fp.lineId || fp.lineId === r.lineId)
    );
  }

  function snapshot() {
    const stops = route ? route.stops : [];
    const currentStop = stops[currentStopIndex] || null;
    const nextStop = currentStopIndex + 1 < stops.length ? stops[currentStopIndex + 1] : null;
    return Object.freeze({
      state,
      status: state,
      disposed,
      tripSeq,
      settlementError,
      ticket,
      receipt,
      lineId: route ? route.lineId : null,
      lineName: route ? route.lineName : null,
      service: route ? route.service : null,
      stops: route ? route.stops : Object.freeze([]),
      currentStopIndex,
      currentStop,
      nextStop,
      alightedStop,
      earlyAlight,
      distanceMeters,
      totalDistanceMeters: route ? route.distanceMeters : 0,
      progress: route && route.distanceMeters > 0 ? distanceMeters / route.distanceMeters : 0,
      speedKmh,
      pose,
    });
  }

  function transitionTo(nextState, reason = '') {
    const prev = state;
    state = nextState;
    if (onTransition) {
      try {
        onTransition({ from: prev, to: nextState, reason, snapshot: snapshot() });
      } catch {
        // Guard against user listener throwing
      }
    }
  }

  function fail(code, extra = {}) {
    return Object.freeze({ ok: false, code, state, status: state, ...extra });
  }

  function commitTicketedState(r, quote, ticketId, settlementId, commitReceipt) {
    route = r;
    currentStopIndex = 0;
    distanceMeters = 0;
    speedKmh = 0;
    timerSec = 0;
    alightedStop = null;
    earlyAlight = false;
    pose = sampleRoutePose(route, 0, baseElevationY);
    receipt = commitReceipt;
    ticket = Object.freeze({
      ticketId,
      settlementId,
      lineId: r.lineId,
      lineName: r.lineName,
      service: r.service,
      fromStationId: r.fromStation.id,
      fromStationName: r.fromStation.name,
      toStationId: r.toStation.id,
      toStationName: r.toStation.name,
      fare: quote.amount,
      currency: quote.currency,
      verified: true,
      distanceKm: quote.distanceKm,
      stopCount: r.stops.length,
    });
    transitionTo('ticketed', 'ticket-purchased');
  }

  function begin(params = {}) {
    if (disposed) return fail('session-disposed');
    if (!network) return fail('invalid-rail-network');
    if (!isRecord(params)) return fail('invalid-params');

    const fromStationId = cleanString(params.fromStationId ?? params.from);
    const toStationId = cleanString(params.toStationId ?? params.to);
    const lineId = cleanString(params.lineId);
    const operationId = cleanString(params.operationId);
    const fareTable = isRecord(params.fareTable) ? params.fareTable : defaultFareTable;

    // Idempotent replay / conflict check when settling with same operationId
    if (state === 'settling') {
      if (pendingSettlement && operationId && pendingSettlement.settlementId === operationId) {
        const quote = network.quoteFare(fromStationId, toStationId, { lineId, fareTable });
        if (!quote.ok) {
          return fail(quote.code, {
            verified: quote.verified,
            sellable: quote.sellable,
            currency: quote.currency,
            distanceKm: quote.distanceKm,
          });
        }
        if (!fingerprintMatches(pendingSettlement.fingerprint, quote.route, quote.amount)) {
          return fail('settlement-conflict');
        }
        return Object.freeze({
          ok: true,
          pending: true,
          idempotent: true,
          code: 'settlement-pending',
          state,
          status: state,
          tripSeq: pendingSettlement.tripSeq,
          settlementId: pendingSettlement.settlementId,
          promise: pendingSettlement.promise,
          snapshot: snapshot(),
        });
      }
      return fail('session-active');
    }

    // Idempotent replay / conflict check when already ticketed with same settlementId
    if (state === 'ticketed' && ticket && operationId && ticket.settlementId === operationId) {
      const quote = network.quoteFare(fromStationId, toStationId, { lineId, fareTable });
      if (!quote.ok) {
        return fail(quote.code, {
          verified: quote.verified,
          sellable: quote.sellable,
          currency: quote.currency,
          distanceKm: quote.distanceKm,
        });
      }
      if (!fingerprintMatches(receipt, quote.route, quote.amount)) {
        return fail('settlement-conflict');
      }
      return Object.freeze({
        ok: true,
        code: 'ok',
        idempotent: true,
        state,
        status: state,
        tripSeq,
        ticket,
        receipt,
        snapshot: snapshot(),
      });
    }
    if (state !== 'idle') return fail('session-active');

    const quote = network.quoteFare(fromStationId, toStationId, { lineId, fareTable });
    if (!quote.ok) {
      return fail(quote.code, {
        verified: quote.verified,
        sellable: quote.sellable,
        currency: quote.currency,
        distanceKm: quote.distanceKm,
      });
    }

    const r = quote.route;
    const ticketId = cleanString(params.ticketId) || `CS-IC-${String(++seq).padStart(4, '0')}`;
    const settlementId = operationId || `rail-ticket:${r.lineId}:${r.fromStation.id}:${r.toStation.id}:${ticketId}`;
    const fingerprint = buildFingerprint(r, quote.amount);

    const existingReceipt = settledReceipts.get(settlementId) || null;
    if (existingReceipt) {
      if (!fingerprintMatches(existingReceipt, r, quote.amount)) {
        return fail('settlement-conflict');
      }
      settlementError = null;
      const currentTripSeq = ++tripSeq;
      commitTicketedState(r, quote, ticketId, settlementId, existingReceipt);
      return Object.freeze({
        ok: true,
        code: 'ok',
        idempotent: true,
        tripSeq: currentTripSeq,
        state,
        status: state,
        ticket,
        receipt,
        snapshot: snapshot(),
      });
    }

    const prevCancelledFp = cancelledFingerprints.get(settlementId) || null;
    if (prevCancelledFp && !fingerprintMatches(prevCancelledFp, r, quote.amount)) {
      return fail('settlement-conflict');
    }

    settlementError = null;
    const currentTripSeq = ++tripSeq;
    let commitReceipt = null;

    if (debitFare) {
      let res;
      try {
        res = debitFare({
          settlementId,
          amount: quote.amount,
          fareYuan: quote.amount,
          currency: quote.currency,
          fromStationId: r.fromStation.id,
          toStationId: r.toStation.id,
          fromStopId: r.fromStation.id,
          toStopId: r.toStation.id,
          lineId: r.lineId,
          tripSeq: currentTripSeq,
        });
      } catch (err) {
        settlementError = cleanString(err?.message) || 'payment-error';
        return fail('payment-error', { settlementError });
      }

      const isThenable = res !== null && (typeof res === 'object' || typeof res === 'function') && typeof res.then === 'function';
      if (isThenable) {
        transitionTo('settling', 'settlement-pending');
        const isCurrentPending = () => (
          !disposed
          && state === 'settling'
          && tripSeq === currentTripSeq
          && pendingSettlement !== null
          && pendingSettlement.tripSeq === currentTripSeq
          && pendingSettlement.settlementId === settlementId
        );

        const promise = Promise.resolve(res).then(
          (settledRes) => {
            if (!isCurrentPending()) {
              return Object.freeze({
                ok: false,
                code: 'stale-settlement',
                stale: true,
                tripSeq: currentTripSeq,
                settlementId,
                state,
                status: state,
                snapshot: snapshot(),
              });
            }
            pendingSettlement = null;
            if (!isRecord(settledRes) || settledRes.ok !== true) {
              settlementError = cleanString(settledRes?.code) || 'payment-failed';
              transitionTo('idle', 'settlement-failed');
              return fail(settlementError, { settlementError, tripSeq: currentTripSeq, settlementId });
            }
            const asyncReceipt = Object.freeze({
              settlementId,
              amount: quote.amount,
              fareYuan: quote.amount,
              currency: quote.currency,
              fromStopId: r.fromStation.id,
              toStopId: r.toStation.id,
              fromStationId: r.fromStation.id,
              toStationId: r.toStation.id,
              lineId: r.lineId,
              verified: true,
              replayed: Boolean(settledRes.replayed),
            });
            settledReceipts.set(settlementId, asyncReceipt);
            commitTicketedState(r, quote, ticketId, settlementId, asyncReceipt);
            return Object.freeze({
              ok: true,
              code: 'ok',
              idempotent: false,
              tripSeq: currentTripSeq,
              state,
              status: state,
              ticket,
              receipt,
              snapshot: snapshot(),
            });
          },
          (err) => {
            if (!isCurrentPending()) {
              return Object.freeze({
                ok: false,
                code: 'stale-settlement',
                stale: true,
                tripSeq: currentTripSeq,
                settlementId,
                state,
                status: state,
                snapshot: snapshot(),
              });
            }
            pendingSettlement = null;
            settlementError = cleanString(err?.message) || 'payment-error';
            transitionTo('idle', 'settlement-error');
            return fail('payment-error', { settlementError, tripSeq: currentTripSeq, settlementId });
          }
        );

        pendingSettlement = {
          tripSeq: currentTripSeq,
          settlementId,
          fingerprint,
          promise,
        };

        return Object.freeze({
          ok: true,
          pending: true,
          code: 'settlement-pending',
          state,
          status: state,
          tripSeq: currentTripSeq,
          settlementId,
          promise,
          snapshot: snapshot(),
        });
      }

      if (!isRecord(res) || res.ok !== true) {
        settlementError = cleanString(res?.code) || 'payment-failed';
        return fail(settlementError, { settlementError });
      }
      commitReceipt = Object.freeze({
        settlementId,
        amount: quote.amount,
        fareYuan: quote.amount,
        currency: quote.currency,
        fromStopId: r.fromStation.id,
        toStopId: r.toStation.id,
        fromStationId: r.fromStation.id,
        toStationId: r.toStation.id,
        lineId: r.lineId,
        verified: true,
        replayed: Boolean(res.replayed),
      });
    } else {
      commitReceipt = Object.freeze({
        settlementId,
        amount: quote.amount,
        fareYuan: quote.amount,
        currency: quote.currency,
        fromStopId: r.fromStation.id,
        toStopId: r.toStation.id,
        fromStationId: r.fromStation.id,
        toStationId: r.toStation.id,
        lineId: r.lineId,
        verified: true,
        replayed: false,
      });
    }

    settledReceipts.set(settlementId, commitReceipt);
    commitTicketedState(r, quote, ticketId, settlementId, commitReceipt);
    return Object.freeze({
      ok: true,
      code: 'ok',
      idempotent: false,
      tripSeq: currentTripSeq,
      state,
      status: state,
      ticket,
      receipt,
      snapshot: snapshot(),
    });
  }

  function cancelSettlement() {
    if (disposed) return fail('session-disposed');
    if (state !== 'settling') return fail('invalid-transition');
    if (pendingSettlement?.settlementId && pendingSettlement?.fingerprint) {
      cancelledFingerprints.set(pendingSettlement.settlementId, pendingSettlement.fingerprint);
    }
    pendingSettlement = null;
    tripSeq += 1;
    settlementError = 'settlement-cancelled';
    transitionTo('idle', 'settlement-cancelled');
    return Object.freeze({ ok: true, code: 'ok', state, status: state, snapshot: snapshot() });
  }

  function gateIn() {
    if (disposed) return fail('session-disposed');
    if (state !== 'ticketed') return fail('invalid-transition');
    transitionTo('gateIn', 'ticket-verified-at-gate');
    return Object.freeze({ ok: true, code: 'ok', state, snapshot: snapshot() });
  }

  function enterPlatform() {
    if (disposed) return fail('session-disposed');
    if (state !== 'gateIn') return fail('invalid-transition');
    transitionTo('onPlatform', 'arrived-on-platform');
    return Object.freeze({ ok: true, code: 'ok', state, snapshot: snapshot() });
  }

  function board() {
    if (disposed) return fail('session-disposed');
    if (state !== 'onPlatform') return fail('invalid-transition');
    timerSec = boardingDurationSec;
    speedKmh = 0;
    transitionTo('boarding', 'doors-open-boarding');
    return Object.freeze({ ok: true, code: 'ok', state, snapshot: snapshot() });
  }

  function depart() {
    if (disposed) return fail('session-disposed');
    if (state !== 'boarding' && state !== 'dwelling') return fail('invalid-transition');
    if (!route || currentStopIndex >= route.stops.length - 1) return fail('already-at-destination');
    timerSec = 0;
    transitionTo('riding', 'train-departed');
    return Object.freeze({ ok: true, code: 'ok', state, snapshot: snapshot() });
  }

  function update(dt) {
    if (disposed) return fail('session-disposed');
    const safeDt = isFiniteNum(dt) && dt > 0 ? Math.min(dt, 600) : 0;
    if (safeDt === 0 || !route) {
      return Object.freeze({ ok: true, code: 'ok', state, snapshot: snapshot() });
    }

    if (state === 'boarding') {
      timerSec -= safeDt;
      if (timerSec <= 0) {
        timerSec = 0;
        transitionTo('riding', 'boarding-complete');
      }
    } else if (state === 'dwelling') {
      timerSec -= safeDt;
      if (timerSec <= 0) {
        timerSec = 0;
        if (currentStopIndex < route.stops.length - 1) {
          transitionTo('riding', 'dwell-complete');
        } else {
          alightedStop = route.stops[currentStopIndex] || null;
          earlyAlight = false;
          transitionTo('alighting', 'arrived-destination');
        }
      }
    } else if (state === 'riding') {
      const nextIdx = Math.min(route.stops.length - 1, currentStopIndex + 1);
      const nextStop = route.stops[nextIdx];
      const targetDist = nextStop ? nextStop.distanceMeters : route.distanceMeters;
      const cruiseKmh = Math.min(160, route.maxSpeedKmh || 140);
      const remaining = Math.max(0, targetDist - distanceMeters);
      // Smooth approach speed profile near stations
      const targetSpeedKmh = remaining < 300 ? Math.max(35, cruiseKmh * (remaining / 300)) : cruiseKmh;
      speedKmh = targetSpeedKmh;
      const stepMeters = (speedKmh * 1000 / 3600) * safeDt;
      distanceMeters = Math.min(targetDist, distanceMeters + stepMeters);
      pose = sampleRoutePose(route, distanceMeters, baseElevationY);

      if (distanceMeters >= targetDist - 1e-3) {
        distanceMeters = targetDist;
        currentStopIndex = nextIdx;
        speedKmh = 0;
        pose = sampleRoutePose(route, distanceMeters, baseElevationY);
        if (currentStopIndex >= route.stops.length - 1) {
          alightedStop = route.stops[currentStopIndex] || null;
          earlyAlight = false;
          transitionTo('alighting', 'arrived-destination');
        } else {
          timerSec = dwellDurationSec;
          transitionTo('dwelling', 'arrived-intermediate-stop');
        }
      }
    }

    return Object.freeze({ ok: true, code: 'ok', state, snapshot: snapshot() });
  }

  function skipToNextStop() {
    if (disposed) return fail('session-disposed');
    if (!route) return fail('no-active-route');
    if (state !== 'boarding' && state !== 'riding' && state !== 'dwelling') {
      return fail('invalid-transition');
    }
    const nextIdx = Math.min(route.stops.length - 1, currentStopIndex + 1);
    const nextStop = route.stops[nextIdx];
    currentStopIndex = nextIdx;
    distanceMeters = nextStop ? nextStop.distanceMeters : route.distanceMeters;
    speedKmh = 0;
    pose = sampleRoutePose(route, distanceMeters, baseElevationY);

    if (currentStopIndex >= route.stops.length - 1) {
      timerSec = 0;
      alightedStop = route.stops[currentStopIndex] || null;
      earlyAlight = false;
      transitionTo('alighting', 'skipped-to-destination');
    } else {
      timerSec = dwellDurationSec;
      transitionTo('dwelling', 'skipped-to-intermediate-stop');
    }
    return Object.freeze({ ok: true, code: 'ok', state, snapshot: snapshot() });
  }

  function alight() {
    if (disposed) return fail('session-disposed');
    if (state === 'riding') return fail('train-in-motion');
    if (state !== 'dwelling' && state !== 'alighting' && state !== 'boarding') {
      return fail('invalid-transition');
    }
    const stop = route ? (route.stops[currentStopIndex] || null) : null;
    if (state !== 'alighting') {
      alightedStop = stop;
      earlyAlight = Boolean(route && currentStopIndex < route.stops.length - 1);
      speedKmh = 0;
      timerSec = 0;
      transitionTo('alighting', earlyAlight ? 'early-alight' : 'destination-alight');
    }
    return Object.freeze({
      ok: true,
      code: 'ok',
      state,
      alightedStop,
      earlyAlight,
      pose,
      ticket,
      receipt,
      snapshot: snapshot(),
    });
  }

  function finish() {
    if (disposed) return fail('session-disposed');
    if (state !== 'alighting') return fail('invalid-transition');
    pendingSettlement = null;
    tripSeq += 1;
    settlementError = null;
    route = null;
    ticket = null;
    receipt = null;
    currentStopIndex = 0;
    distanceMeters = 0;
    speedKmh = 0;
    timerSec = 0;
    alightedStop = null;
    earlyAlight = false;
    pose = null;
    transitionTo('idle', 'exited-station');
    return Object.freeze({ ok: true, code: 'ok', state, status: state, snapshot: snapshot() });
  }

  function dispose() {
    if (disposed) return Object.freeze({ ok: true, alreadyDisposed: true });
    disposed = true;
    pendingSettlement = null;
    tripSeq += 1;
    settlementError = null;
    onTransition = null;
    route = null;
    ticket = null;
    receipt = null;
    pose = null;
    alightedStop = null;
    state = 'idle';
    return Object.freeze({ ok: true, alreadyDisposed: false });
  }

  return Object.freeze({
    begin,
    cancelSettlement,
    gateIn,
    enterGate: gateIn,
    enterPlatform,
    reachPlatform: enterPlatform,
    board,
    startBoarding: board,
    depart,
    update,
    skipToNextStop,
    alight,
    finish,
    exitStation: finish,
    getState: () => state,
    getSnapshot: snapshot,
    isDisposed: () => disposed,
    dispose,
  });
}
