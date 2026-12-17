import { photoId } from './browser-crypto.mjs';

const DEFAULT_CRUISE_SPEED_MPS = 140 / 3.6; // ~38.89 m/s (140 km/h per OSM maxspeed=140)
const PORTAL_TRANSITION_SECONDS = 1.5;

const DEFAULT_STATIONS = [
  { id: 'maglev-south', name: '磁浮高铁站', world: { x: 6028.163, z: 5356.267 }, outOfBounds: false, distanceFromStartMeters: 85.17 },
  { id: 'maglev-langli', name: '磁浮㮾梨', world: { x: 12489.08, z: 4051.17 }, outOfBounds: true, distanceFromStartMeters: 7683.46 },
  { id: 'maglev-airport', name: '磁浮机场站', world: { x: 20881.999, z: 573.767 }, outOfBounds: true, distanceFromStartMeters: 18606.62 },
];

const STATION_ORDER = {
  'maglev-south': 0,
  'maglev-langli': 1,
  'maglev-airport': 2,
};

const FARE_MATRIX = {
  'maglev-south': { 'maglev-south': 0, 'maglev-langli': 10, 'maglev-airport': 20 },
  'maglev-langli': { 'maglev-south': 10, 'maglev-langli': 0, 'maglev-airport': 10 },
  'maglev-airport': { 'maglev-south': 20, 'maglev-langli': 10, 'maglev-airport': 0 },
};

const fail = (code) => ({ ok: false, code });

function getStationIndex(stationId) {
  if (typeof stationId !== 'string' || !Object.hasOwn(STATION_ORDER, stationId)) {
    return -1;
  }
  return STATION_ORDER[stationId];
}

function finiteOr(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function yawBetween(from, to) {
  return Math.atan2(from.x - to.x, from.z - to.z);
}

/**
 * Quote Changsha Maglev Express fare in integer yuan (1 Changsha coin = 1 CNY).
 * Full trip (磁浮高铁站 <-> 磁浮机场站) = 20 yuan; either end <-> 磁浮㮾梨 = 10 yuan.
 */
export function quoteMaglevFare(fromStationId, toStationId) {
  if (typeof fromStationId !== 'string' || typeof toStationId !== 'string') return null;
  if (fromStationId === toStationId) return null;
  const row = FARE_MATRIX[fromStationId];
  if (!row || !Object.hasOwn(row, toStationId)) return null;
  return row[toStationId];
}

function isValidTrackPoint(p) {
  return (
    p !== null
    && typeof p === 'object'
    && !p.outOfBounds
    && p.world !== null
    && typeof p.world === 'object'
    && Number.isFinite(p.world.x)
    && Number.isFinite(p.world.z)
  );
}

function buildInBoundsPath(transitData) {
  const rawPoints = transitData?.maglev?.track?.points;
  const boundary = transitData?.maglev?.track?.worldEntryBoundary;
  if (Array.isArray(rawPoints) && rawPoints.length > 0) {
    const pts = rawPoints
      .filter(isValidTrackPoint)
      .map(p => ({ x: p.world.x, y: 12, z: p.world.z }));
    if (boundary && typeof boundary === 'object' && Number.isFinite(boundary.x) && Number.isFinite(boundary.z)) {
      pts.push({ x: boundary.x, y: 12, z: boundary.z });
    }
    if (pts.length >= 2) return pts;
  }
  return [
    { x: 6028.163, y: 12, z: 5356.267 },
    { x: 10337.457, y: 12, z: 4198.536 },
  ];
}

function pathLength(points) {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
  }
  return total;
}

function samplePath(points, distanceMeters) {
  if (!points.length) return { position: { x: 0, y: 0, z: 0 }, yaw: 0 };
  if (points.length === 1 || distanceMeters <= 0) {
    const yaw = points.length > 1 ? yawBetween(points[0], points[1]) : 0;
    return { position: { ...points[0] }, yaw };
  }
  let remaining = distanceMeters;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const seg = Math.hypot(b.x - a.x, b.z - a.z);
    if (seg <= 0) continue;
    if (remaining <= seg) {
      const t = remaining / seg;
      return {
        position: {
          x: a.x + (b.x - a.x) * t,
          y: a.y + (b.y - a.y) * t,
          z: a.z + (b.z - a.z) * t,
        },
        yaw: yawBetween(a, b),
      };
    }
    remaining -= seg;
  }
  const last = points[points.length - 1];
  const prev = points[points.length - 2];
  return { position: { ...last }, yaw: yawBetween(prev, last) };
}

/**
 * Create a Changsha Maglev Express ride session.
 * State machine:
 *   Outbound: idle -> ticketed -> boarding -> riding -> portalTransition -> arrivedPortal
 *   Return (from arrivedPortal, billed separately): arrivedPortal -> ticketed -> boarding -> riding -> arrived
 */
export function createMaglevRideSession(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const transitData = opts.transitData && typeof opts.transitData === 'object' ? opts.transitData : null;
  const onSettle = typeof opts.onSettle === 'function' ? opts.onSettle : null;
  const cruiseSpeedMps = Math.max(5, finiteOr(opts.cruiseSpeedMps, DEFAULT_CRUISE_SPEED_MPS));
  const portalTransitionSeconds = Math.max(0.1, finiteOr(opts.portalTransitionSeconds, PORTAL_TRANSITION_SECONDS));
  const rawStations = transitData?.maglev?.stations;
  const validStations = Array.isArray(rawStations)
    ? rawStations.filter(s => s && typeof s === 'object')
    : [];
  const stations = validStations.length ? validStations : DEFAULT_STATIONS;
  const outboundPath = buildInBoundsPath(transitData);
  const inboundPath = outboundPath.slice().reverse();
  const inBoundsTotalMeters = pathLength(outboundPath);

  let status = 'idle';
  let direction = 'outbound';
  let fromStationId = null;
  let toStationId = null;
  let fareYuan = 0;
  let tripSeq = 0;
  let totalPaidYuan = 0;
  let settlementId = null;
  let receipt = null;
  let pendingSettlement = null;
  let settlementError = null;
  let settledTrips = new Map();
  let distanceTraveledMeters = 0;
  let portalElapsed = 0;
  let position = { ...outboundPath[0] };
  let yaw = yawBetween(outboundPath[0], outboundPath[1]);
  let disposed = false;

  const model = opts.model && typeof opts.model === 'object' ? opts.model : null;
  const scene = opts.scene && typeof opts.scene === 'object' ? opts.scene : null;

  function isPreviousTripUnsettled() {
    return tripSeq > 0 && (
      receipt?.settled !== true
      || receipt?.tripSeq !== tripSeq
      || pendingSettlement !== null
    );
  }

  function syncModel(speed = 0, night = false) {
    if (!model?.root) return;
    model.root.position.set(position.x, position.y, position.z);
    model.root.rotation.y = yaw;
    model.update?.({ speed, direction, night });
  }

  function snapshot() {
    return {
      status,
      direction,
      fromStationId,
      toStationId,
      fareYuan,
      tripSeq,
      tripCount: tripSeq,
      totalPaidYuan,
      settlementId,
      settlement: receipt,
      settlementError,
      distanceTraveledMeters: Number(distanceTraveledMeters.toFixed(3)),
      inBoundsTotalMeters: Number(inBoundsTotalMeters.toFixed(3)),
      position: { ...position },
      yaw,
      sourceTag: 'osm-mapped',
    };
  }

  function buyTicket(params = {}) {
    if (disposed) return fail('MAGLEV_SESSION_DISPOSED');
    if (!params || typeof params !== 'object') return fail('INVALID_MAGLEV_REQUEST');
    const isReturnFromPortal = status === 'arrivedPortal';
    if (status !== 'idle' && !isReturnFromPortal && status !== 'arrived') {
      return fail('MAGLEV_RIDE_ACTIVE');
    }
    if (isPreviousTripUnsettled()) {
      return fail('settlement-pending');
    }

    const from = typeof params.fromStationId === 'string'
      ? params.fromStationId
      : (isReturnFromPortal ? toStationId : 'maglev-south');
    const to = typeof params.toStationId === 'string'
      ? params.toStationId
      : (isReturnFromPortal ? 'maglev-south' : 'maglev-airport');

    const fare = quoteMaglevFare(from, to);
    if (!Number.isSafeInteger(fare) || fare <= 0) return fail('INVALID_MAGLEV_ROUTE');
    const fromIndex = getStationIndex(from);
    const toIndex = getStationIndex(to);
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return fail('INVALID_MAGLEV_ROUTE');
    if (!Number.isSafeInteger(params.balance) || params.balance < fare) return fail('INSUFFICIENT_FUNDS');
    if (!onSettle) return fail('MAGLEV_LEDGER_REQUIRED');

    const nextDirection = toIndex > fromIndex ? 'outbound' : 'inbound';
    if (isReturnFromPortal && nextDirection !== 'inbound') {
      return fail('MAGLEV_RETURN_DIRECTION_REQUIRED');
    }

    direction = nextDirection;
    fromStationId = from;
    toStationId = to;
    fareYuan = fare;
    tripSeq += 1;
    settlementId = `maglev:${tripSeq}:${photoId()}`;
    receipt = null;
    pendingSettlement = null;
    settlementError = null;
    distanceTraveledMeters = 0;
    portalElapsed = 0;

    const activePath = direction === 'outbound' ? outboundPath : inboundPath;
    const initial = samplePath(activePath, 0);
    position = initial.position;
    yaw = initial.yaw;
    if (model?.root && scene?.add && !model.root.parent) {
      scene.add(model.root);
    }
    syncModel(0, Boolean(params.night));

    status = 'ticketed';
    return { ok: true, ride: snapshot() };
  }

  function board() {
    if (disposed) return fail('MAGLEV_SESSION_DISPOSED');
    if (status !== 'ticketed') return fail('MAGLEV_NOT_TICKETED');
    status = 'boarding';
    return { ok: true, ride: snapshot() };
  }

  function depart() {
    if (disposed) return fail('MAGLEV_SESSION_DISPOSED');
    if (status !== 'boarding') return fail('MAGLEV_NOT_BOARDING');
    status = 'riding';
    return { ok: true, ride: snapshot() };
  }

  function step(dt, stepOpts = {}) {
    if (disposed) return snapshot();
    const safeDt = finiteOr(dt, 0);
    if (safeDt <= 0) return snapshot();
    const night = Boolean(stepOpts && typeof stepOpts === 'object' ? stepOpts.night : false);

    if (status === 'riding') {
      distanceTraveledMeters = Math.min(inBoundsTotalMeters, distanceTraveledMeters + cruiseSpeedMps * safeDt);
      const activePath = direction === 'outbound' ? outboundPath : inboundPath;
      const sample = samplePath(activePath, distanceTraveledMeters);
      position = sample.position;
      yaw = sample.yaw;
      syncModel(cruiseSpeedMps, night);

      if (distanceTraveledMeters >= inBoundsTotalMeters) {
        if (direction === 'outbound') {
          status = 'portalTransition';
          portalElapsed = 0;
        } else {
          status = 'arrived';
          syncModel(0, night);
        }
      }
    } else if (status === 'portalTransition') {
      portalElapsed += safeDt;
      if (portalElapsed >= portalTransitionSeconds) {
        status = 'arrivedPortal';
        syncModel(0, night);
      }
    }

    return snapshot();
  }

  async function settle() {
    if (disposed) return fail('MAGLEV_SESSION_DISPOSED');
    if (!settlementId || fareYuan <= 0) return fail('MAGLEV_NO_ACTIVE_TICKET');
    if (settledTrips.has(settlementId)) {
      const existing = settledTrips.get(settlementId);
      if (existing.tripSeq === tripSeq) {
        receipt = existing;
      }
      return { ok: true, settlement: existing };
    }
    if (
      pendingSettlement
      && pendingSettlement.tripSeq === tripSeq
      && pendingSettlement.settlementId === settlementId
    ) {
      return pendingSettlement.promise;
    }

    settlementError = null;
    const currentTripSeq = tripSeq;
    const currentId = settlementId;
    const currentFare = fareYuan;
    const currentFrom = fromStationId;
    const currentTo = toStationId;
    const currentDirection = direction;
    const payload = {
      tripSeq: currentTripSeq,
      settlementId: currentId,
      amountYuan: currentFare,
      fromStationId: currentFrom,
      toStationId: currentTo,
      direction: currentDirection,
      tripNumber: currentTripSeq,
    };

    const isCurrentTrip = () => !disposed && currentTripSeq === tripSeq && currentId === settlementId;

    const promise = Promise.resolve()
      .then(() => onSettle(payload))
      .then((res) => {
        if (!isCurrentTrip()) {
          return { ok: false, code: 'stale-settlement', tripSeq: currentTripSeq, settlementId: currentId };
        }
        if (res && res.ok === false) {
          settlementError = res.code || 'MAGLEV_SETTLEMENT_FAILED';
          return { ok: false, code: settlementError };
        }
        const committed = Object.freeze({
          settled: true,
          tripSeq: currentTripSeq,
          settlementId: currentId,
          amountYuan: currentFare,
          fromStationId: currentFrom,
          toStationId: currentTo,
          direction: currentDirection,
          tripNumber: currentTripSeq,
          ledger: res ?? { ok: true },
        });
        settledTrips.set(currentId, committed);
        receipt = committed;
        totalPaidYuan += currentFare;
        return { ok: true, settlement: committed };
      })
      .catch((err) => {
        if (!isCurrentTrip()) {
          return { ok: false, code: 'stale-settlement', tripSeq: currentTripSeq, settlementId: currentId };
        }
        settlementError = err?.message || 'MAGLEV_SETTLEMENT_ERROR';
        return { ok: false, code: settlementError };
      })
      .finally(() => {
        if (
          pendingSettlement
          && pendingSettlement.tripSeq === currentTripSeq
          && pendingSettlement.settlementId === currentId
        ) {
          pendingSettlement = null;
        }
      });

    pendingSettlement = {
      tripSeq: currentTripSeq,
      settlementId: currentId,
      promise,
    };

    return promise;
  }

  function requestReturnTrip(params = {}) {
    if (disposed) return fail('MAGLEV_SESSION_DISPOSED');
    if (status !== 'arrivedPortal') return fail('MAGLEV_NOT_AT_PORTAL');
    if (isPreviousTripUnsettled()) return fail('settlement-pending');
    return buyTicket({
      ...(params && typeof params === 'object' ? params : {}),
      fromStationId: toStationId,
      toStationId: params?.toStationId ?? 'maglev-south',
    });
  }

  function finishRide() {
    if (disposed) return fail('MAGLEV_SESSION_DISPOSED');
    if (status !== 'arrived' && status !== 'arrivedPortal') return fail('MAGLEV_NOT_ARRIVED');
    status = 'idle';
    return { ok: true, ride: snapshot() };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    model?.dispose?.();
  }

  return {
    stations: stations.map(s => ({ ...s })),
    buyTicket,
    board,
    depart,
    step,
    settle,
    requestReturnTrip,
    finishRide,
    getSnapshot: snapshot,
    dispose,
    isDisposed: () => disposed,
  };
}
