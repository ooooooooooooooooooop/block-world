import {
  createLoopChallengeRoutes,
  createLoopChallengeTracker,
  deliveryLoopRoutes,
} from './ride-challenge.mjs';
import {vehicleSpec} from './vehicle-contract.mjs';

export const SOLO_RIDE_SELF_ID = 'solo-rider';
export const SOLO_RIDE_REQUIRE_VEHICLE_ZH = '请先骑上单车或电驴再开启环形挑战';
export const SOLO_RIDE_REQUIRE_VEHICLE_EN = 'Mount a bike or scooter first to start a loop challenge';

const MAX_STEP_DT_MS = 2000;
const BICYCLE_CATEGORIES = new Set(['bicycle']);
const SCOOTER_CATEGORIES = new Set(['ebike', 'moped', 'motorcycle']);

function distance2D(a, b) {
  if (!a || !b || !Number.isFinite(a.x) || !Number.isFinite(a.z) || !Number.isFinite(b.x) || !Number.isFinite(b.z)) {
    return Infinity;
  }
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function isAtGate(position, gate, gateRadius) {
  if (!position || !gate || !Number.isFinite(gateRadius)) return false;
  if (distance2D(position, gate) > gateRadius) return false;
  if (gate.y !== undefined && Number.isFinite(position.y) && Math.abs(position.y - gate.y) > gateRadius) {
    return false;
  }
  return true;
}

export function resolveSoloRideEligibility({
  travelState = null,
  insideVenue = false,
  inTransit = false,
} = {}) {
  if (insideVenue) {
    return Object.freeze({ok: false, reason: 'inside-venue', message: SOLO_RIDE_REQUIRE_VEHICLE_ZH});
  }
  if (inTransit || travelState?.inTransit) {
    return Object.freeze({ok: false, reason: 'in-transit', message: SOLO_RIDE_REQUIRE_VEHICLE_ZH});
  }
  const mobility = travelState?.mobility;
  if (!mobility || mobility.mode !== 'ride') {
    return Object.freeze({ok: false, reason: 'not-riding', message: SOLO_RIDE_REQUIRE_VEHICLE_ZH});
  }
  const rawKind = typeof mobility.vehicleKind === 'string' && mobility.vehicleKind.trim()
    ? mobility.vehicleKind.trim()
    : 'bike';
  const spec = vehicleSpec(rawKind);
  if (rawKind === 'bike' || (spec && BICYCLE_CATEGORIES.has(spec.category))) {
    return Object.freeze({ok: true, rideKind: 'bike', vehicleKind: rawKind});
  }
  if (rawKind === 'scooter' || (spec && SCOOTER_CATEGORIES.has(spec.category))) {
    return Object.freeze({ok: true, rideKind: 'scooter', vehicleKind: rawKind});
  }
  return Object.freeze({ok: false, reason: 'unsupported-vehicle', message: SOLO_RIDE_REQUIRE_VEHICLE_ZH});
}

function countRouteTargets(route) {
  if (!route || !Array.isArray(route.checkpoints)) return 0;
  const perLap = route.closedLoop ? route.checkpoints.length : Math.max(0, route.checkpoints.length - 1);
  return perLap * route.laps;
}

export function createSoloRideChallenge({
  deliveryRoutes = [],
  laps = 2,
  selfId = SOLO_RIDE_SELF_ID,
  now = () => Date.now(),
} = {}) {
  const safeLaps = Number.isInteger(laps) && laps >= 1 && laps <= 20 ? laps : 2;
  const riderId = typeof selfId === 'string' && selfId.trim() ? selfId.trim() : SOLO_RIDE_SELF_ID;
  const bestTimesMs = new Map();
  let routeMap = new Map();
  let orderedRoutes = [];
  let selectedRouteId = null;
  let manualSelection = false;
  let runSeq = 0;
  let active = null;

  function setDeliveryRoutes(rawDeliveryRoutes) {
    const loopDefs = deliveryLoopRoutes(rawDeliveryRoutes, {laps: safeLaps});
    routeMap = createLoopChallengeRoutes(loopDefs);
    orderedRoutes = [...routeMap.values()];
    if (!orderedRoutes.length) {
      selectedRouteId = null;
    } else if (!selectedRouteId || !routeMap.has(selectedRouteId)) {
      selectedRouteId = orderedRoutes[0].id;
    }
    return orderedRoutes.length;
  }

  setDeliveryRoutes(deliveryRoutes);

  function listRoutes() {
    return [...orderedRoutes];
  }

  function getSelectedRoute() {
    if (!orderedRoutes.length) return null;
    return routeMap.get(selectedRouteId) ?? orderedRoutes[0];
  }

  function selectRoute(routeId, {manual = true} = {}) {
    if (typeof routeId !== 'string' || !routeMap.has(routeId)) return null;
    selectedRouteId = routeId;
    if (manual) manualSelection = true;
    return routeMap.get(routeId);
  }

  function cycleRoute(step = 1) {
    if (!orderedRoutes.length) return null;
    const currentIndex = orderedRoutes.findIndex(item => item.id === selectedRouteId);
    const delta = Number.isInteger(step) && step !== 0 ? step : 1;
    const nextIndex = ((currentIndex < 0 ? 0 : currentIndex) + delta % orderedRoutes.length + orderedRoutes.length) % orderedRoutes.length;
    selectedRouteId = orderedRoutes[nextIndex].id;
    manualSelection = true;
    return orderedRoutes[nextIndex];
  }

  function pickNearestRoute(position, {force = false} = {}) {
    if (!orderedRoutes.length || !position) return getSelectedRoute();
    if (manualSelection && !force && selectedRouteId && routeMap.has(selectedRouteId)) {
      return routeMap.get(selectedRouteId);
    }
    let best = null;
    let bestDist = Infinity;
    for (const candidate of orderedRoutes) {
      const startGate = candidate.checkpoints?.[0];
      const dist = distance2D(position, startGate);
      if (dist < bestDist) {
        bestDist = dist;
        best = candidate;
      }
    }
    if (best) selectedRouteId = best.id;
    return best ?? getSelectedRoute();
  }

  function readNow(atMs) {
    const raw = atMs === undefined ? now() : atMs;
    return Number.isFinite(raw) ? raw : 0;
  }

  function buildActiveSnapshot() {
    if (!active) return null;
    const stats = active.tracker.getRiderStats(riderId);
    const completedSplits = stats?.splits.length ?? 0;
    const nextCheckpointIndex = active.status === 'staging'
      ? 0
      : active.status === 'finished'
        ? null
        : (stats ? stats.nextCheckpointIndex : (active.route.checkpoints.length > 1 ? 1 : 0));
    const nextGate = nextCheckpointIndex !== null ? (active.route.checkpoints[nextCheckpointIndex] ?? null) : null;
    return Object.freeze({
      challengeId: active.challengeId,
      selfId: riderId,
      status: active.status,
      routeId: active.route.id,
      routeName: active.route.name,
      rideKind: active.rideKind,
      vehicleKind: active.vehicleKind,
      laps: active.route.laps,
      currentLap: active.status === 'staging' ? 1 : (stats?.currentLap ?? 1),
      completedSplits,
      totalTargets: active.totalTargets,
      nextCheckpointIndex,
      nextGate: nextGate ? Object.freeze({...nextGate}) : null,
      gateRadius: active.route.gateRadius,
      elapsedMs: active.status === 'finished' && Number.isFinite(active.totalTimeMs)
        ? active.totalTimeMs
        : Math.floor(active.activeElapsedMs),
      totalTimeMs: active.totalTimeMs,
      bestTimeMs: bestTimesMs.get(active.route.id) ?? null,
      summary: stats?.summary ?? null,
    });
  }

  function start({
    routeId = null,
    travelState = null,
    insideVenue = false,
    inTransit = false,
    atMs,
  } = {}) {
    const eligibility = resolveSoloRideEligibility({travelState, insideVenue, inTransit});
    if (!eligibility.ok) {
      return {ok: false, reason: eligibility.reason, message: eligibility.message};
    }
    const route = routeId ? routeMap.get(routeId) : getSelectedRoute();
    if (!route) {
      return {ok: false, reason: 'no-routes', message: '当前暂无可用环形路线'};
    }
    const tracker = createLoopChallengeTracker(route);
    if (!tracker) {
      return {ok: false, reason: 'invalid-route', message: '当前路线不可用'};
    }
    selectedRouteId = route.id;
    runSeq += 1;
    const timestamp = readNow(atMs);
    const startGate = route.checkpoints[0];
    const atStart = isAtGate(travelState, startGate, route.gateRadius);
    active = {
      challengeId: `solo-loop-${runSeq}`,
      route,
      tracker,
      rideKind: eligibility.rideKind,
      vehicleKind: eligibility.vehicleKind,
      status: atStart ? 'racing' : 'staging',
      lastStepAtMs: timestamp,
      activeElapsedMs: 0,
      totalTimeMs: null,
      totalTargets: countRouteTargets(route),
    };
    if (atStart) {
      tracker.start(0);
    }
    return {
      ok: true,
      startedImmediately: atStart,
      state: buildActiveSnapshot(),
    };
  }

  function leave() {
    if (!active) return {ok: true, wasActive: false};
    active = null;
    return {ok: true, wasActive: true};
  }

  function step({
    travelState = null,
    paused = false,
    insideVenue = false,
    inTransit = false,
    atMs,
  } = {}) {
    if (!active) return {changed: false, event: 'idle', state: null};
    const timestamp = readNow(atMs);
    const rawDt = timestamp - active.lastStepAtMs;
    const dt = Number.isFinite(rawDt) ? Math.max(0, Math.min(MAX_STEP_DT_MS, rawDt)) : 0;
    active.lastStepAtMs = timestamp;

    if (active.status === 'finished') {
      return {changed: false, event: 'finished-idle', state: buildActiveSnapshot()};
    }
    // Pausing freezes race progress, but cannot defer a dismount.
    const eligibility = resolveSoloRideEligibility({travelState, insideVenue, inTransit});
    if (!eligibility.ok) {
      active = null;
      return {
        changed: true,
        event: 'dismounted',
        reason: eligibility.reason,
        message: '已下车，单人环形挑战已结束',
        state: null,
      };
    }

    if (paused) {
      return {changed: false, event: 'paused', state: buildActiveSnapshot()};
    }

    if (active.status === 'staging') {
      const startGate = active.route.checkpoints[0];
      if (isAtGate(travelState, startGate, active.route.gateRadius)) {
        active.status = 'racing';
        active.activeElapsedMs = 0;
        active.tracker.start(0);
        return {changed: true, event: 'race-started', state: buildActiveSnapshot()};
      }
      return {changed: false, event: 'staging', state: buildActiveSnapshot()};
    }

    active.activeElapsedMs += dt;
    const sample = active.tracker.recordSample(
      riderId,
      {x: travelState.x, y: travelState.y, z: travelState.z},
      Math.floor(active.activeElapsedMs),
    );
    if (!sample.ok) {
      return {
        changed: false,
        event: 'racing',
        reason: sample.reason,
        expectedCheckpoint: sample.expectedCheckpoint ?? null,
        state: buildActiveSnapshot(),
      };
    }
    if (sample.finished) {
      active.status = 'finished';
      active.totalTimeMs = sample.totalTimeMs;
      const prevBest = bestTimesMs.get(active.route.id);
      if (!Number.isFinite(prevBest) || sample.totalTimeMs < prevBest) {
        bestTimesMs.set(active.route.id, sample.totalTimeMs);
      }
      return {
        changed: true,
        event: 'finished',
        split: sample.split,
        completedLapMs: sample.completedLapMs,
        totalTimeMs: sample.totalTimeMs,
        state: buildActiveSnapshot(),
      };
    }
    return {
      changed: true,
      event: sample.completedLapMs !== null ? 'lap' : 'checkpoint',
      split: sample.split,
      completedLapMs: sample.completedLapMs,
      state: buildActiveSnapshot(),
    };
  }

  function getHudChallenge() {
    const snap = buildActiveSnapshot();
    if (!snap) return null;
    return {
      challengeId: snap.challengeId,
      selfId: snap.selfId,
      participantIds: [snap.selfId],
      status: snap.status,
      route: {id: snap.routeId},
      ride: {kind: snap.rideKind},
      riders: [{
        peerId: snap.selfId,
        ready: snap.status !== 'staging',
        vehicle: snap.rideKind,
        timeMs: snap.status === 'finished' ? snap.totalTimeMs : null,
      }],
      winnerId: null,
      solo: true,
      elapsedMs: snap.elapsedMs,
      laps: snap.laps,
      currentLap: snap.currentLap,
      completedSplits: snap.completedSplits,
      totalTargets: snap.totalTargets,
      nextCheckpointIndex: snap.nextCheckpointIndex,
      nextGate: snap.nextGate,
      bestTimeMs: snap.bestTimeMs,
      summary: snap.summary,
    };
  }

  function isActive() {
    return Boolean(active);
  }

  function getState() {
    return buildActiveSnapshot();
  }

  function getBestTimeMs(routeId) {
    return bestTimesMs.get(routeId) ?? null;
  }

  return {
    setDeliveryRoutes,
    listRoutes,
    getSelectedRoute,
    selectRoute,
    cycleRoute,
    pickNearestRoute,
    start,
    leave,
    step,
    isActive,
    getState,
    getHudChallenge,
    getBestTimeMs,
  };
}

export function formatSoloRideTelemetry({
  state = null,
  selectedRoute = null,
  playerPos = null,
  locale = 'zh-CN',
  translate = text => text,
} = {}) {
  const isEn = typeof locale === 'string' && locale.toLowerCase().startsWith('en');
  if (!state) {
    const routeName = selectedRoute ? translate(selectedRoute.name) : '';
    const dist = selectedRoute?.checkpoints?.[0] && playerPos
      ? Math.round(distance2D(playerPos, selectedRoute.checkpoints[0]))
      : null;
    const distText = Number.isFinite(dist) ? (isEn ? `${dist}m` : `距起点 ${dist}m`) : '';
    if (isEn) {
      return [routeName ? `Loop: ${routeName}` : 'Solo Loop', distText].filter(Boolean).join(' · ');
    }
    return [routeName ? `单人环形 · ${routeName}` : '单人环形挑战', distText].filter(Boolean).join(' · ');
  }
  const distToNext = state.nextGate && playerPos ? Math.round(distance2D(playerPos, state.nextGate)) : null;
  if (state.status === 'staging') {
    const distLabel = Number.isFinite(distToNext)
      ? (isEn ? `Start ${distToNext}m` : `距起点 ${distToNext}m`)
      : '';
    return isEn
      ? [distLabel, 'Ride to start gate'].filter(Boolean).join(' · ')
      : [distLabel, '骑到起点自动开表'].filter(Boolean).join(' · ');
  }
  if (state.status === 'racing') {
    const sec = (Math.max(0, state.elapsedMs) / 1000).toFixed(1);
    const lapPart = isEn ? `Lap ${state.currentLap}/${state.laps}` : `第 ${state.currentLap}/${state.laps} 圈`;
    const cpPart = isEn ? `CP ${state.completedSplits}/${state.totalTargets}` : `检查点 ${state.completedSplits}/${state.totalTargets}`;
    const nextPart = Number.isFinite(distToNext) ? (isEn ? `Next ${distToNext}m` : `下一点 ${distToNext}m`) : '';
    return [lapPart, cpPart, nextPart, `${sec}s`].filter(Boolean).join(' · ');
  }
  if (state.status === 'finished') {
    const totalSec = Number.isFinite(state.totalTimeMs) ? (state.totalTimeMs / 1000).toFixed(2) : '0.00';
    const bestSec = Number.isFinite(state.bestTimeMs) ? (state.bestTimeMs / 1000).toFixed(2) : null;
    if (isEn) {
      return bestSec ? `Finished ${totalSec}s · Best ${bestSec}s` : `Finished ${totalSec}s`;
    }
    return bestSec ? `完赛 ${totalSec} 秒 · 最佳 ${bestSec} 秒` : `完赛 ${totalSec} 秒`;
  }
  return '';
}
