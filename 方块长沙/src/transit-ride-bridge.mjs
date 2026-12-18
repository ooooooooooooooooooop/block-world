import { BUS_FARE_YUAN, createBusRideSession } from './bus-ride-session.mjs';
import { quoteMetroFare } from './metro-network.mjs';
import { createMetroRideSession } from './metro-ride-session.mjs';

export const TRANSIT_RIDE_MODES = Object.freeze(['none', 'bus', 'metro']);

const BUS_EYE_HEIGHT_M = 1.85;
const BUS_LOOK_AHEAD_M = 12.0;
const METRO_EYE_HEIGHT_M = 1.65;
const METRO_LOOK_AHEAD_M = 10.0;

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);

function fail(code, extra = {}) {
  return { ok: false, code, ...extra };
}

function safeNow(nowFn) {
  if (typeof nowFn !== 'function') return Date.now();
  try {
    const val = nowFn();
    return isFiniteNumber(val) && val >= 0 ? val : 0;
  } catch {
    return 0;
  }
}

function buildCameraAnchor(position, yaw, eyeHeight, lookAhead) {
  if (!position || !isFiniteNumber(position.x) || !isFiniteNumber(position.y) || !isFiniteNumber(position.z)) {
    return null;
  }
  const safeYaw = isFiniteNumber(yaw) ? yaw : 0;
  const fx = Math.sin(safeYaw);
  const fz = Math.cos(safeYaw);
  const camX = position.x;
  const camY = position.y + eyeHeight;
  const camZ = position.z;
  return {
    position: { x: camX, y: camY, z: camZ },
    lookAt: {
      x: camX + fx * lookAhead,
      y: camY,
      z: camZ + fz * lookAhead,
    },
    yaw: safeYaw,
    eyeHeight,
  };
}

function resolveBusRoute(busNetwork, { lineId, routeId, direction = 0 }) {
  if (typeof routeId === 'string' && routeId) {
    const direct = busNetwork.getRoute(routeId);
    if (direct) return { ok: true, route: direct };
  }

  if (typeof lineId === 'string' && lineId) {
    const direct = busNetwork.getRoute(lineId);
    if (direct) return { ok: true, route: direct };
  }

  const refKey = lineId !== undefined && lineId !== null ? String(lineId).trim() : '';
  if (!refKey || typeof busNetwork.getRoutesByRef !== 'function') {
    return fail('BUS_ROUTE_NOT_FOUND');
  }

  const candidates = busNetwork.getRoutesByRef(refKey);
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return fail('BUS_ROUTE_NOT_FOUND');
  }

  if (typeof direction === 'number') {
    if (!Number.isInteger(direction) || direction < 0 || direction >= candidates.length) {
      return fail('INVALID_BUS_DIRECTION', { availableDirections: candidates.length });
    }
    return { ok: true, route: candidates[direction] };
  }

  if (typeof direction === 'string' && direction.trim()) {
    const q = direction.trim();
    const matched = candidates.find(
      (r) => r.id === q || (typeof r.to === 'string' && r.to.includes(q)) || (typeof r.name === 'string' && r.name.includes(q)),
    );
    if (!matched) return fail('INVALID_BUS_DIRECTION', { availableDirections: candidates.length });
    return { ok: true, route: matched };
  }

  return { ok: true, route: candidates[0] };
}

function buildBusPis(busState, route, routeStops) {
  if (!busState || !route) return null;
  const lineLabel = route.lineRef ? `${route.lineRef}路` : (route.name || route.id);
  const curName = busState.currentStopName || '';
  const nextName = busState.nextStopName || '';
  const terminus = route.to || routeStops[routeStops.length - 1]?.stop?.name || '';
  const isArriving = busState.status === 'dwelling' || busState.status === 'alighting' || !nextName;

  let zh;
  let en;
  if (busState.status === 'alighting') {
    zh = `车辆已到达${curName}，请带好随身物品下车。`;
    en = `Arrived at ${curName}. Please take your belongings when alighting.`;
  } else if (busState.status === 'boarding' || busState.status === 'dwelling') {
    zh = nextName
      ? `欢迎乘坐${lineLabel}（开往${terminus}），当前站：${curName}，下一站：${nextName}。`
      : `当前站：${curName}，终点站即将到达。`;
    en = nextName
      ? `${lineLabel} bound for ${terminus}. Current stop: ${curName}, next: ${nextName}.`
      : `Current stop: ${curName}.`;
  } else {
    zh = nextName
      ? `前方到站：${nextName}，请下车的乘客提前做好准备。`
      : `车辆行驶中，当前站：${curName}。`;
    en = nextName
      ? `Next stop: ${nextName}. Please prepare to alight.`
      : `In transit from ${curName}.`;
  }

  const curIdx = busState.currentStopIndex;
  const routeStrip = Array.isArray(routeStops)
    ? routeStops.map((entry, idx) => {
        let state = 'upcoming';
        if (idx < curIdx) state = 'passed';
        else if (idx === curIdx) state = 'current';
        else if (idx === curIdx + 1) state = 'next';
        return {
          stationId: entry.stopId,
          name: entry.stop?.name ?? entry.stopId,
          state,
        };
      })
    : [];

  return {
    zh,
    en,
    lineName: lineLabel,
    currentStopName: curName,
    nextStopName: nextName,
    isArriving,
    isTransfer: false,
    routeStrip,
  };
}

function invokeDebit(onDebitFare, payload) {
  if (typeof onDebitFare !== 'function') {
    return { ok: true, amountYuan: payload.amountYuan, settlementId: payload.settlementId };
  }
  try {
    const res = onDebitFare(payload);
    if (res && typeof res.then === 'function') {
      return res;
    }
    if (res === undefined || res === true) {
      return { ok: true, amountYuan: payload.amountYuan, settlementId: payload.settlementId };
    }
    if (res === false) {
      return fail('FARE_DEBIT_REJECTED');
    }
    return res;
  } catch (err) {
    return fail('FARE_DEBIT_FAILED', { message: err?.message ?? String(err) });
  }
}

function normalizeMetroDebitOutcome(res, payload) {
  if (res === true || res?.ok === true) {
    return {
      ok: true,
      settled: true,
      amountYuan: payload.amountYuan,
      settlementId: payload.settlementId,
      result: res,
    };
  }
  const code = isPlainObject(res) && typeof res.code === 'string' && res.code
    ? res.code
    : 'FARE_DEBIT_REJECTED';
  return {
    ok: false,
    settled: false,
    reason: 'debit-failed',
    code,
    amountYuan: 0,
    settlementId: payload.settlementId,
  };
}

function normalizeMetroDebitError(err, payload) {
  return {
    ok: false,
    settled: false,
    reason: 'debit-failed',
    code: 'FARE_DEBIT_FAILED',
    message: err?.message ?? String(err),
    amountYuan: 0,
    settlementId: payload.settlementId,
  };
}

function invokeMetroDebit(onDebitFare, payload) {
  if (typeof onDebitFare !== 'function') {
    return {
      ok: true,
      settled: true,
      amountYuan: payload.amountYuan,
      settlementId: payload.settlementId,
    };
  }
  try {
    const res = onDebitFare(payload);
    if (res && typeof res.then === 'function') {
      return {
        pending: true,
        ok: false,
        settled: false,
        promise: Promise.resolve(res).then(
          (resolved) => normalizeMetroDebitOutcome(resolved, payload),
          (err) => normalizeMetroDebitError(err, payload),
        ),
      };
    }
    return normalizeMetroDebitOutcome(res, payload);
  } catch (err) {
    return normalizeMetroDebitError(err, payload);
  }
}

/**
 * Create a unified transit ride bridge for Changsha urban bus (2-yuan flat fare)
 * and Changsha Metro (real tiered distance fare + 3D authored car interior + 12-stop LED strip).
 *
 * Designed for thin wiring in world.mjs / app.mjs, headless-safe, zero dynamic lights, no animation-frame loops.
 */
export function createTransitRideBridge(options = {}) {
  const opts = isPlainObject(options) ? options : {};
  const scene = opts.scene && typeof opts.scene.add === 'function' ? opts.scene : null;
  const groundAt = typeof opts.groundAt === 'function' ? opts.groundAt : null;
  const busNetwork = isPlainObject(opts.busNetwork) ? opts.busNetwork : null;
  const metroNetwork = isPlainObject(opts.metroNetwork) ? opts.metroNetwork : null;
  const onDebitFare = typeof opts.onDebitFare === 'function' ? opts.onDebitFare : null;
  const now = typeof opts.now === 'function' ? opts.now : () => Date.now();
  const trainSpeedMps = isFiniteNumber(opts.trainSpeedMps) && opts.trainSpeedMps > 0
    ? opts.trainSpeedMps
    : undefined;
  const createBusModel = typeof opts.createBusModel === 'function' ? opts.createBusModel : null;

  let disposed = false;
  let activeMode = 'none';
  let activeSession = null;
  let activeBusMeta = null;
  let activeMetroMeta = null;
  let activeMetroDebitState = null;
  let lastFare = Object.freeze({
    model: null,
    currency: 'CNY',
    amountYuan: 0,
    estimatedYuan: 0,
    settled: false,
    settlementId: null,
    distanceMeters: 0,
  });

  function clearActiveSession() {
    if (activeSession) {
      try {
        activeSession.dispose?.();
      } catch {
        // ignore cleanup error
      }
      activeSession = null;
    }
    activeMode = 'none';
    activeBusMeta = null;
    activeMetroMeta = null;
    activeMetroDebitState = null;
  }

  function settleAndReleaseActive() {
    if (activeMode === 'none' || !activeSession) {
      clearActiveSession();
      return null;
    }

    const prevMode = activeMode;
    let alightedSnap = null;
    try {
      if (prevMode === 'bus') {
        const res = activeSession.alight();
        const ride = res?.ride ?? activeSession.getState();
        alightedSnap = {
          mode: 'bus',
          position: ride?.position ? { ...ride.position } : null,
          stopId: ride?.currentStopId ?? null,
          stopName: ride?.currentStopName ?? null,
          fare: buildBusFareDetail(ride),
        };
        lastFare = alightedSnap.fare;
      } else if (prevMode === 'metro') {
        const debitState = activeMetroDebitState;
        const ride = activeSession.alight();
        const fare = buildMetroFareDetail(ride);
        const expectedFareYuan = isFiniteNumber(ride?.settlement?.fareYuan)
          ? ride.settlement.fareYuan
          : (isFiniteNumber(ride?.fareYuan) ? ride.fareYuan : fare.estimatedYuan);
        alightedSnap = {
          mode: 'metro',
          position: ride?.position ? { ...ride.position } : null,
          stopId: ride?.currentStationId ?? null,
          stopName: ride?.announcement?.currentStopName ?? null,
          fare,
          expectedFareYuan,
          debit: debitState?.lastDebit ?? ride?.settlement?.debit ?? null,
          debitPromise: debitState?.pendingPromise ?? null,
        };
        lastFare = alightedSnap.fare;
      }
    } finally {
      clearActiveSession();
    }
    return alightedSnap;
  }

  function buildBusFareDetail(busState) {
    const flatFare = Number.isSafeInteger(busNetwork?.fares?.fareYuan)
      ? busNetwork.fares.fareYuan
      : BUS_FARE_YUAN;
    const settled = Boolean(busState?.fareSettled);
    return {
      model: 'flat',
      currency: busNetwork?.fares?.currency ?? 'CNY',
      amountYuan: settled ? (busState.fareYuan ?? flatFare) : 0,
      estimatedYuan: flatFare,
      settled,
      settlementId: busState?.settlement?.settlementId ?? null,
      distanceMeters: Math.round((busState?.traveledMeters ?? 0) * 100) / 100,
    };
  }

  function buildMetroFareDetail(metroState) {
    const dist = isFiniteNumber(metroState?.distanceMeters) ? metroState.distanceMeters : 0;
    const debit = metroState?.settlement?.debit;
    const debitOk = debit ? debit.ok === true : true;
    const settled = Boolean(metroState?.settled) && debitOk;
    const quoted = metroNetwork?.quoteMetroFare?.(dist) ?? quoteMetroFare(dist) ?? 2;
    const amountYuan = settled
      ? (isFiniteNumber(metroState?.settlement?.fareYuan) ? metroState.settlement.fareYuan : (metroState?.fareYuan ?? quoted))
      : 0;
    return {
      model: 'tiered-distance',
      currency: 'CNY',
      amountYuan,
      estimatedYuan: settled ? amountYuan : (isFiniteNumber(metroState?.fareYuan) ? metroState.fareYuan : quoted),
      settled,
      settlementId: metroState?.settlement?.settlementKey ?? metroState?.settlement?.settlementId ?? null,
      distanceMeters: Math.round(dist * 100) / 100,
    };
  }

  function getActiveMode() {
    return activeMode;
  }

  function getSnapshot() {
    if (activeMode === 'bus' && activeSession) {
      const s = activeSession.getState();
      const route = activeBusMeta?.route ?? null;
      const routeStops = activeBusMeta?.routeStops ?? [];
      const pos = s.position ? { ...s.position } : null;
      const fare = buildBusFareDetail(s);
      return {
        mode: 'bus',
        active: true,
        disposed,
        status: s.status,
        lineId: s.lineRef ?? route?.lineRef ?? null,
        routeId: s.routeId ?? route?.id ?? null,
        lineName: s.routeName ?? route?.name ?? null,
        lineColour: s.colour ?? route?.colour ?? null,
        direction: route?.to ?? null,
        currentStopId: s.currentStopId,
        currentStopName: s.currentStopName,
        nextStopId: s.nextStopId,
        nextStopName: s.nextStopName,
        currentStopIndex: s.currentStopIndex,
        totalStops: routeStops.length,
        distanceMeters: s.distanceMeters,
        traveledMeters: s.traveledMeters,
        pose: pos ? { position: pos, yaw: s.yaw } : null,
        cameraAnchor: buildCameraAnchor(pos, s.yaw, BUS_EYE_HEIGHT_M, BUS_LOOK_AHEAD_M),
        pis: buildBusPis(s, route, routeStops),
        fare,
        interiorDomain: null,
        raw: s,
      };
    }

    if (activeMode === 'metro' && activeSession) {
      const s = activeSession.snapshot();
      const pos = s.position ? { ...s.position } : null;
      const curNode = s.currentStationId ? metroNetwork?.stationGraph?.nodes?.[s.currentStationId] : null;
      const nextNode = s.nextStationId ? metroNetwork?.stationGraph?.nodes?.[s.nextStationId] : null;
      const toNode = s.toStationId ? metroNetwork?.stationGraph?.nodes?.[s.toStationId] : null;
      const fare = buildMetroFareDetail(s);
      const ann = s.announcement;
      const pis = ann
        ? {
            zh: ann.zh,
            en: ann.en,
            lineName: ann.lineName,
            currentStopName: ann.currentStopName,
            nextStopName: ann.nextStopName,
            isArriving: s.status === 'dwelling' || s.status === 'alighting' || !s.nextStationId,
            isTransfer: Boolean(ann.isTransfer),
            routeStrip: Array.isArray(s.routeStrip) ? s.routeStrip : [],
          }
        : null;

      return {
        mode: 'metro',
        active: true,
        disposed,
        status: s.status,
        lineId: s.lineId ?? activeMetroMeta?.lineId ?? null,
        routeId: null,
        lineName: s.lineName ?? null,
        lineColour: s.lineColour ?? null,
        direction: toNode?.name ?? s.toStationId ?? null,
        currentStopId: s.currentStationId,
        currentStopName: curNode?.name ?? ann?.currentStopName ?? null,
        nextStopId: s.nextStationId,
        nextStopName: nextNode?.name ?? (s.nextStationId ? ann?.nextStopName ?? null : null),
        currentStopIndex: s.currentStopIndex,
        totalStops: s.totalStops,
        distanceMeters: s.distanceMeters,
        traveledMeters: s.distanceMeters,
        pose: pos ? { position: pos, yaw: s.yaw } : null,
        cameraAnchor: buildCameraAnchor(pos, s.yaw, METRO_EYE_HEIGHT_M, METRO_LOOK_AHEAD_M),
        pis,
        fare,
        interiorDomain: s.interiorDomain ?? null,
        raw: s,
      };
    }

    return {
      mode: 'none',
      active: false,
      disposed,
      status: 'idle',
      lineId: null,
      routeId: null,
      lineName: null,
      lineColour: null,
      direction: null,
      currentStopId: null,
      currentStopName: null,
      nextStopId: null,
      nextStopName: null,
      currentStopIndex: -1,
      totalStops: 0,
      distanceMeters: 0,
      traveledMeters: 0,
      pose: null,
      cameraAnchor: null,
      pis: null,
      fare: { ...lastFare },
      interiorDomain: null,
      raw: null,
    };
  }

  function boardBus(params = {}) {
    if (disposed) return fail('BRIDGE_DISPOSED');
    if (!isPlainObject(params)) return fail('INVALID_BUS_REQUEST');
    if (!busNetwork || typeof busNetwork.getRoute !== 'function' || typeof busNetwork.getRouteStops !== 'function') {
      return fail('BUS_NETWORK_UNAVAILABLE');
    }

    const resolved = resolveBusRoute(busNetwork, params);
    if (!resolved.ok) return resolved;
    const { route } = resolved;

    const routeStops = busNetwork.getRouteStops(route.id);
    if (!Array.isArray(routeStops) || routeStops.length < 2) {
      return fail('BUS_ROUTE_NO_STOPS');
    }

    let resolvedStopIndex;
    if (typeof params.stopId === 'string' && params.stopId) {
      resolvedStopIndex = routeStops.findIndex((entry) => entry.stopId === params.stopId);
      if (resolvedStopIndex < 0) return fail('STOP_NOT_ON_ROUTE');
    } else {
      resolvedStopIndex = params.stopIndex === undefined ? 0 : params.stopIndex;
      if (!Number.isInteger(resolvedStopIndex) || resolvedStopIndex < 0 || resolvedStopIndex >= routeStops.length) {
        return fail('INVALID_STOP_INDEX', { totalStops: routeStops.length });
      }
    }

    if (resolvedStopIndex >= routeStops.length - 1) {
      return fail('BUS_TERMINUS_STOP');
    }

    const boardStopEntry = routeStops[resolvedStopIndex];

    // Switch safely: settle and release any previously active session first.
    settleAndReleaseActive();

    const session = createBusRideSession({
      network: busNetwork,
      scene,
      groundAt,
      now: () => safeNow(now),
      createBusModel,
      onSettle(receipt) {
        return invokeDebit(onDebitFare, {
          mode: 'bus',
          amountYuan: receipt.fareYuan,
          fareYuan: receipt.fareYuan,
          currency: receipt.currency ?? 'CNY',
          settlementId: receipt.settlementId,
          lineId: route.lineRef,
          routeId: route.id,
          fromStopId: receipt.boardStopId,
          fromStopName: boardStopEntry.stop?.name ?? null,
          timestamp: receipt.timestamp,
          receipt,
        });
      },
    });

    const waitRes = session.waitAtStop({ stopId: boardStopEntry.stopId, routeId: route.id });
    if (!waitRes.ok) {
      session.dispose();
      return waitRes;
    }

    const boardRes = session.board();
    if (boardRes && typeof boardRes.then === 'function') {
      activeSession = session;
      activeMode = 'bus';
      activeBusMeta = { route, routeStops };
      return boardRes.then((resolvedBoard) => {
        if (!resolvedBoard?.ok) {
          if (activeSession === session) {
            clearActiveSession();
          } else {
            session.dispose();
          }
          return resolvedBoard ?? fail('BUS_FARE_DEBIT_FAILED');
        }
        lastFare = buildBusFareDetail(resolvedBoard.ride);
        return {
          ok: true,
          mode: 'bus',
          settlement: resolvedBoard.settlement,
          snapshot: getSnapshot(),
        };
      });
    }

    if (!boardRes.ok) {
      session.dispose();
      return boardRes;
    }

    activeSession = session;
    activeMode = 'bus';
    activeBusMeta = { route, routeStops };
    lastFare = buildBusFareDetail(boardRes.ride);

    return {
      ok: true,
      mode: 'bus',
      settlement: boardRes.settlement,
      snapshot: getSnapshot(),
    };
  }

  function boardMetro(params = {}) {
    if (disposed) return fail('BRIDGE_DISPOSED');
    if (!isPlainObject(params)) return fail('INVALID_METRO_REQUEST');
    if (!metroNetwork || typeof metroNetwork.shortestPath !== 'function' || !metroNetwork.stationGraph?.nodes) {
      return fail('METRO_NETWORK_UNAVAILABLE');
    }

    const fromId = params.fromStationId ?? params.fromId;
    const toId = params.toStationId ?? params.toId;
    const requestedLineId = typeof params.lineId === 'string' && params.lineId.trim() ? params.lineId.trim() : null;

    if (requestedLineId && Array.isArray(metroNetwork.lines)) {
      const lineExists = metroNetwork.lines.some((l) => l.id === requestedLineId);
      if (!lineExists) return fail('METRO_LINE_NOT_FOUND');
    }

    if (typeof fromId !== 'string' || !fromId || typeof toId !== 'string' || !toId) {
      return fail('INVALID_STOP');
    }

    if (params.balance !== undefined && (!isFiniteNumber(params.balance) || params.balance < 2)) {
      return fail('INSUFFICIENT_FUNDS');
    }

    const pathPreview = metroNetwork.shortestPath(fromId, toId);
    if (!pathPreview || !Array.isArray(pathPreview.stationIds) || pathPreview.stationIds.length < 2) {
      return fail('ROUTE_NOT_FOUND');
    }

    // Switch safely: settle and release any previously active session first.
    settleAndReleaseActive();

    const metroDebitState = {
      lastDebit: null,
      pendingPromise: null,
    };
    const session = createMetroRideSession({
      network: metroNetwork,
      scene,
      groundAt,
      now: () => safeNow(now),
      ...(trainSpeedMps !== undefined ? { trainSpeedMps } : {}),
      onSettle(payload) {
        if (isFiniteNumber(payload?.fareYuan) && payload.fareYuan > 0) {
          const debitRes = invokeMetroDebit(onDebitFare, {
            mode: 'metro',
            amountYuan: payload.fareYuan,
            fareYuan: payload.fareYuan,
            currency: 'CNY',
            settlementId: payload.settlementKey,
            lineId: requestedLineId ?? pathPreview.edges?.[0]?.lineId ?? null,
            fromStationId: payload.fromStationId,
            toStationId: payload.toStationId,
            plannedToStationId: payload.plannedToStationId,
            distanceMeters: payload.distanceMeters,
            timestamp: payload.settledAt,
            receipt: payload,
          });
          if (debitRes.pending && debitRes.promise) {
            metroDebitState.lastDebit = {
              ok: false,
              settled: false,
              pending: true,
              reason: 'debit-pending',
            };
            metroDebitState.pendingPromise = debitRes.promise.then((resolved) => {
              metroDebitState.lastDebit = resolved;
              return resolved;
            });
          } else {
            metroDebitState.lastDebit = debitRes;
            metroDebitState.pendingPromise = null;
          }
        } else {
          metroDebitState.lastDebit = {
            ok: true,
            settled: true,
            amountYuan: 0,
            settlementId: payload?.settlementKey ?? null,
          };
          metroDebitState.pendingPromise = null;
        }
        return {
          ...payload,
          debit: metroDebitState.lastDebit,
        };
      },
    });

    const beginRes = session.begin({
      fromId,
      toId,
      ...(params.balance !== undefined ? { balance: params.balance } : {}),
    });

    if (!beginRes.ok) {
      session.dispose();
      return beginRes;
    }

    activeSession = session;
    activeMode = 'metro';
    activeMetroMeta = {
      lineId: requestedLineId ?? beginRes.ride?.lineId ?? null,
      fromStationId: fromId,
      toStationId: toId,
    };
    activeMetroDebitState = metroDebitState;
    lastFare = buildMetroFareDetail(beginRes.ride);

    return {
      ok: true,
      mode: 'metro',
      snapshot: getSnapshot(),
    };
  }

  function step(dtSec) {
    if (disposed || activeMode === 'none' || !activeSession) {
      return getSnapshot();
    }
    if (!isFiniteNumber(dtSec) || dtSec < 0) {
      return getSnapshot();
    }

    if (activeMode === 'bus') {
      const state = activeSession.step(dtSec);
      lastFare = buildBusFareDetail(state);
      if (state.status === 'alighting' || state.status === 'idle') {
        clearActiveSession();
      }
      return getSnapshot();
    }

    if (activeMode === 'metro') {
      const state = activeSession.update(dtSec);
      lastFare = buildMetroFareDetail(state);
      if (state.status === 'exited' || state.status === 'idle') {
        clearActiveSession();
      }
      return getSnapshot();
    }

    return getSnapshot();
  }

  function skipToNextStop() {
    if (disposed) return fail('BRIDGE_DISPOSED', { snapshot: getSnapshot() });
    if (activeMode === 'none' || !activeSession) {
      return fail('NO_ACTIVE_RIDE', { snapshot: getSnapshot() });
    }

    if (activeMode === 'bus') {
      const res = activeSession.skipToNextStop();
      if (!res.ok) return { ...res, snapshot: getSnapshot() };
      lastFare = buildBusFareDetail(res.ride);
      const finished = res.ride.status === 'alighting' || res.ride.status === 'idle';
      if (finished) {
        clearActiveSession();
      }
      return {
        ok: true,
        mode: activeMode,
        finished,
        snapshot: getSnapshot(),
      };
    }

    if (activeMode === 'metro') {
      const debitState = activeMetroDebitState;
      const state = activeSession.skipToNextStop();
      lastFare = buildMetroFareDetail(state);
      const finished = state.status === 'exited' || state.status === 'idle';
      if (finished) {
        clearActiveSession();
        if (debitState?.pendingPromise) {
          const expectedFareYuan = isFiniteNumber(state?.settlement?.fareYuan)
            ? state.settlement.fareYuan
            : (isFiniteNumber(state?.fareYuan) ? state.fareYuan : lastFare.estimatedYuan);
          return debitState.pendingPromise.then((debitResult) => {
            lastFare = {
              ...lastFare,
              settled: debitResult.ok === true,
              amountYuan: debitResult.ok === true ? expectedFareYuan : 0,
            };
            if (debitResult.ok !== true) {
              return {
                ok: false,
                settled: false,
                reason: debitResult.reason ?? 'debit-failed',
                code: debitResult.code ?? 'FARE_DEBIT_FAILED',
                mode: 'metro',
                finished,
                fare: lastFare,
                snapshot: getSnapshot(),
              };
            }
            return {
              ok: true,
              settled: true,
              mode: 'metro',
              finished,
              fare: lastFare,
              snapshot: getSnapshot(),
            };
          });
        }
        if (debitState?.lastDebit && debitState.lastDebit.ok !== true) {
          return {
            ok: false,
            settled: false,
            reason: debitState.lastDebit.reason ?? 'debit-failed',
            code: debitState.lastDebit.code ?? 'FARE_DEBIT_FAILED',
            mode: 'metro',
            finished,
            fare: lastFare,
            snapshot: getSnapshot(),
          };
        }
      }
      return {
        ok: true,
        mode: activeMode,
        finished,
        snapshot: getSnapshot(),
      };
    }

    return fail('NO_ACTIVE_RIDE', { snapshot: getSnapshot() });
  }

  function finalizeAlightResult(released) {
    const debit = released?.debit ?? null;
    if (debit && debit.ok !== true) {
      return {
        ok: false,
        alighted: true,
        settled: false,
        reason: debit.reason ?? 'debit-failed',
        code: debit.code ?? 'FARE_DEBIT_FAILED',
        mode: released?.mode ?? 'none',
        position: released?.position ?? null,
        stopId: released?.stopId ?? null,
        stopName: released?.stopName ?? null,
        fare: released?.fare ?? { ...lastFare },
        snapshot: getSnapshot(),
      };
    }
    return {
      ok: true,
      alighted: true,
      settled: Boolean((released?.fare ?? lastFare)?.settled),
      mode: released?.mode ?? 'none',
      position: released?.position ?? null,
      stopId: released?.stopId ?? null,
      stopName: released?.stopName ?? null,
      fare: released?.fare ?? { ...lastFare },
      snapshot: getSnapshot(),
    };
  }

  function alight() {
    if (disposed) return fail('BRIDGE_DISPOSED', { snapshot: getSnapshot() });
    if (activeMode === 'none' || !activeSession) {
      return {
        ok: true,
        alreadyIdle: true,
        mode: 'none',
        fare: { ...lastFare },
        snapshot: getSnapshot(),
      };
    }

    const released = settleAndReleaseActive();
    if (released?.debitPromise) {
      return released.debitPromise.then((debitResult) => {
        const updatedFare = {
          ...released.fare,
          settled: debitResult.ok === true,
          amountYuan: debitResult.ok === true ? released.expectedFareYuan : 0,
        };
        lastFare = updatedFare;
        return finalizeAlightResult({
          ...released,
          debit: debitResult,
          fare: updatedFare,
        });
      });
    }
    return finalizeAlightResult(released);
  }

  function dispose() {
    if (disposed) return;
    clearActiveSession();
    disposed = true;
  }

  return {
    boardBus,
    boardMetro,
    step,
    skipToNextStop,
    alight,
    getActiveMode,
    getSnapshot,
    dispose,
  };
}
