import {peerIdOK, PROTOCOL_VERSION as v} from './room-protocol.mjs';
import {RIDE_INVITE_MS, vehicleProfile} from './scooter-contract.mjs';

export {RIDE_INVITE_MS};
const STAGING_MS = 60_000;
const RACE_MS = 180_000;
const FRESH_STATE_MS = 500;
const GATE_RADIUS = 4;
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const atGate = (sample, gate) => sample?.state?.mode === 'bike' &&
  distance(sample.state, gate) <= GATE_RADIUS &&
  (gate.y === undefined || Math.abs(sample.state.y - gate.y) <= GATE_RADIUS);

// Routes are supplied by the room host from verified delivery data. Only gate
// coordinates and IDs cross the wire.
function readGate(point) {
  const {x, y, z} = point ?? {};
  if (!Number.isFinite(x) || !Number.isFinite(z) || (y !== undefined && !Number.isFinite(y))) return null;
  return {x, z, ...(y !== undefined && {y})};
}

function readRoute(raw) {
  if (!peerIdOK(raw?.id)) return null;
  const start = readGate(raw.start), finish = readGate(raw.finish);
  if (!start || !finish) return null;
  const span = distance(start, finish);
  return Number.isFinite(span) && span > 2 * GATE_RADIUS ? {id: raw.id, start, finish} : null;
}

export function createRideChallengeRoutes(routes) {
  const result = new Map();
  if (!Array.isArray(routes)) return result;
  for (const raw of routes) {
    const route = readRoute(raw);
    if (route) result.set(route.id, route);
  }
  return result;
}

export function deliveryRideRoutes(deliveryRoutes) {
  if (!Array.isArray(deliveryRoutes)) return [];
  return deliveryRoutes
    .filter(route => route && typeof route === 'object')
    .map(route => ({id: route.routeId, start: route.pickup, finish: route.checkpoints?.at(-1)}));
}

const challengeStatuses = ['invited', 'staging', 'racing', 'finished', 'declined', 'cancelled', 'left', 'expired'];
const durationOK = value => Number.isSafeInteger(value) && value >= 0;

export function readRideChallengeEvent(raw) {
  if (!raw || raw.v !== v || raw.type !== 'ride_challenge' || !durationOK(raw.seq) ||
      !peerIdOK(raw.challengeId) || !challengeStatuses.includes(raw.status) ||
      !durationOK(raw.remainingMs) || !durationOK(raw.elapsedMs)) return null;
  const {participantIds, riders, winnerId} = raw;
  if (!Array.isArray(participantIds) || participantIds.length !== 2 || !participantIds.every(peerIdOK) ||
      participantIds[0] === participantIds[1] || !Array.isArray(riders) || riders.length !== 2 ||
      (winnerId !== null && !participantIds.includes(winnerId))) return null;
  const route = readRoute(raw.route);
  if (!route || !riders.every((rider, index) => rider?.peerId === participantIds[index] &&
      typeof rider.ready === 'boolean' && [null, 'bike', 'scooter'].includes(rider.vehicle) &&
      (rider.timeMs === null || durationOK(rider.timeMs)))) return null;
  const {seq, challengeId, status, remainingMs, elapsedMs} = raw;
  return {seq, challengeId, status, remainingMs, elapsedMs, route, participantIds: [...participantIds],
    riders: riders.map(({peerId, ready, vehicle, timeMs}) => ({peerId, ready, vehicle, timeMs})), winnerId};
}

export function createRideChallenges({routes, now, newId, members, publish}) {
  const sessions = new Map();
  const assigned = new Map();
  let seq = 0;
  const participant = (session, id) => session.ids.includes(id);
  function message(session, at, type = 'ride_challenge') {
    const {id, ids, route, status, deadline, startedAt, ready, vehicles, times} = session;
    const [a, b] = ids;
    const first = times.get(a), second = times.get(b);
    let winnerId = null;
    if (status === 'finished' && first !== second) winnerId = (first ?? Infinity) < (second ?? Infinity) ? a : b;
    return {v, type, seq: seq++, challengeId: id, route, status, participantIds: [...ids],
      remainingMs: Math.max(0, Math.ceil(deadline - at)),
      elapsedMs: startedAt === undefined ? 0 : Math.floor(at - startedAt),
      riders: ids.map(peerId => ({peerId, ready: ready.has(peerId), vehicle: vehicles.get(peerId) ?? null,
        timeMs: times.get(peerId) ?? null})), winnerId};
  }
  function send(session, at) {
    publish(message(session, at), session.accepted ? null : session.ids);
  }
  function end(session, status, at) {
    session.status = status;
    session.deadline = at;
    sessions.delete(session.id);
    for (const id of session.ids) assigned.delete(id);
    send(session, at);
  }
  function sweep(at = now()) {
    for (const session of sessions.values()) {
      if (session.deadline <= at) {
        end(session, session.status === 'racing' && session.times.size ? 'finished' : 'expired', at);
      } else if (session.status === 'staging') updateStart(session, at);
    }
  }
  function updateStart(session, at) {
    const ready = new Set();
    for (const id of session.ids) {
      const sample = members.get(id);
      if (sample && at - sample.stateAt < FRESH_STATE_MS && atGate(sample, session.route.start)) ready.add(id);
    }
    const changed = session.ids.some(id => ready.has(id) !== session.ready.has(id));
    session.ready = ready;
    if (ready.size === 2) {
      session.status = 'racing';
      session.startedAt = at;
      session.deadline = at + RACE_MS;
      for (const id of session.ids) session.vehicles.set(id, members.get(id).state.ride?.kind ?? 'bike');
    }
    if (changed) send(session, at);
  }
  function act(id, action) {
    const at = now();
    sweep(at);
    if (action.type === 'ride_invite') {
      const {targetId, routeId} = action;
      const route = routes.get(routeId);
      if (!route || id === targetId || !members.get(targetId)?.supported ||
          assigned.has(id) || assigned.has(targetId)) return false;
      const session = {id: newId(), ids: [id, targetId], route, status: 'invited', deadline: at + RIDE_INVITE_MS,
        ready: new Set(), vehicles: new Map(), times: new Map(), accepted: false};
      sessions.set(session.id, session);
      for (const peerId of session.ids) assigned.set(peerId, session);
      send(session, at);
      return true;
    }
    const session = sessions.get(action.challengeId);
    if (!session || !participant(session, id)) return false;
    if (action.type === 'ride_reply') {
      if (session.status !== 'invited' || id !== session.ids[1]) return false;
      if (!action.accepted) end(session, 'declined', at);
      else {
        session.accepted = true;
        session.status = 'staging';
        session.deadline = at + STAGING_MS;
        send(session, at);
        updateStart(session, at);
      }
    } else if (action.type === 'ride_cancel') end(session, 'cancelled', at);
    else if (action.type === 'ride_leave') end(session, 'left', at);
    else return false;
    return true;
  }
  function sample(id) {
    const session = assigned.get(id);
    if (!session) return;
    const at = now();
    sweep(at);
    if (session !== assigned.get(id) || session.status !== 'racing' || session.times.has(id)) return;
    const peer = members.get(id);
    const kind = session.vehicles.get(id);
    const minMs = 1000 * (distance(session.route.start, session.route.finish) - 2 * GATE_RADIUS) /
      vehicleProfile(kind).speed.sprint;
    if (at - session.startedAt < minMs || !atGate(peer, session.route.finish) ||
        (peer.state.ride?.kind ?? 'bike') !== kind) return;
    session.times.set(id, Math.floor(at - session.startedAt));
    if (session.times.size === 2) end(session, 'finished', at);
    else send(session, at);
  }
  return {act, sample, sweep, snapshots() {
    const at = now();
    sweep(at);
    return [...sessions.values()].filter(session => session.accepted).map(session => message(session, at));
  }, drop(id) {
    const session = assigned.get(id);
    if (session) end(session, 'left', now());
  }};
}

function readLoopRoute(raw) {
  if (!raw || typeof raw !== 'object' || !peerIdOK(raw.id)) return null;
  if (!Array.isArray(raw.checkpoints) || raw.checkpoints.length < 2) return null;
  const checkpoints = [];
  for (const point of raw.checkpoints) {
    const gate = readGate(point);
    if (!gate) return null;
    checkpoints.push(Object.freeze(gate));
  }
  const closedLoop = raw.closedLoop !== false;
  const laps = raw.laps === undefined ? 1 : raw.laps;
  if (!Number.isInteger(laps) || laps < 1 || laps > 20) return null;
  const gateRadius = raw.gateRadius === undefined ? GATE_RADIUS : raw.gateRadius;
  if (!Number.isFinite(gateRadius) || gateRadius <= 0 || gateRadius > 50) return null;

  const segmentDistances = [];
  for (let i = 1; i < checkpoints.length; i += 1) {
    const seg = distance(checkpoints[i - 1], checkpoints[i]);
    if (!Number.isFinite(seg) || seg <= 0) return null;
    segmentDistances.push(Number(seg.toFixed(3)));
  }
  if (closedLoop) {
    const closing = distance(checkpoints[checkpoints.length - 1], checkpoints[0]);
    if (!Number.isFinite(closing) || closing <= 0) return null;
    segmentDistances.push(Number(closing.toFixed(3)));
  }
  const lapDistanceMeters = Number(segmentDistances.reduce((sum, item) => sum + item, 0).toFixed(3));
  const totalDistanceMeters = Number((lapDistanceMeters * laps).toFixed(3));
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : raw.id;
  return Object.freeze({
    id: raw.id,
    name,
    laps,
    closedLoop,
    gateRadius,
    checkpoints: Object.freeze(checkpoints),
    segmentDistances: Object.freeze(segmentDistances),
    lapDistanceMeters,
    totalDistanceMeters,
  });
}

export function createLoopChallengeRoutes(routes) {
  const result = new Map();
  if (!Array.isArray(routes)) return result;
  for (const raw of routes) {
    const route = readLoopRoute(raw);
    if (route) result.set(route.id, route);
  }
  return result;
}

export function deliveryLoopRoutes(deliveryRoutes, options = {}) {
  if (!Array.isArray(deliveryRoutes)) return [];
  const safeOptions = options && typeof options === 'object' ? options : {};
  const laps = Number.isInteger(safeOptions.laps) && safeOptions.laps >= 1 && safeOptions.laps <= 20
    ? safeOptions.laps
    : 2;
  return deliveryRoutes
    .filter(route => route && typeof route === 'object' && route.pickup && Array.isArray(route.checkpoints))
    .map(route => ({
      id: route.routeId,
      name: typeof route.name === 'string' && route.name.trim() ? route.name.trim() : route.routeId,
      laps,
      checkpoints: [route.pickup, ...route.checkpoints],
    }));
}

export function summarizeLoopSplits(splits, lapTimesMs = []) {
  const validSplits = Array.isArray(splits)
    ? splits.filter(item => item && typeof item === 'object' && Number.isFinite(item.splitMs) && item.splitMs >= 0)
    : [];
  const validLaps = Array.isArray(lapTimesMs)
    ? lapTimesMs.filter(value => Number.isFinite(value) && value >= 0)
    : [];
  const totalMs = validSplits.reduce((sum, item) => sum + item.splitMs, 0);
  const completedSplits = validSplits.length;
  const averageSplitMs = completedSplits ? Math.round(totalMs / completedSplits) : null;
  let fastestSplit = null;
  let slowestSplit = null;
  for (const split of validSplits) {
    if (!fastestSplit || split.splitMs < fastestSplit.splitMs) fastestSplit = split;
    if (!slowestSplit || split.splitMs > slowestSplit.splitMs) slowestSplit = split;
  }
  const bestLapMs = validLaps.length ? Math.min(...validLaps) : null;
  const averageLapMs = validLaps.length
    ? Math.round(validLaps.reduce((sum, value) => sum + value, 0) / validLaps.length)
    : null;
  let consistencyScore = null;
  if (validLaps.length >= 2 && averageLapMs > 0) {
    const variance = validLaps.reduce((sum, value) => sum + (value - averageLapMs) ** 2, 0) / validLaps.length;
    const cv = Math.sqrt(variance) / averageLapMs;
    consistencyScore = Math.max(0, Math.min(100, Math.round((1 - cv) * 100)));
  } else if (validLaps.length === 1) {
    consistencyScore = 100;
  }
  return Object.freeze({
    completedSplits,
    completedLaps: validLaps.length,
    totalMs: Math.round(totalMs),
    averageSplitMs,
    fastestSplit: fastestSplit ? Object.freeze({...fastestSplit}) : null,
    slowestSplit: slowestSplit ? Object.freeze({...slowestSplit}) : null,
    bestLapMs,
    averageLapMs,
    consistencyScore,
  });
}

export function createLoopChallengeTracker(rawRoute) {
  const route = readLoopRoute(rawRoute);
  if (!route) return null;
  const riders = new Map();
  let startedAt = null;

  function pointAtGate(position, gate) {
    if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.z)) return false;
    if (distance(position, gate) > route.gateRadius) return false;
    if (gate.y !== undefined && Number.isFinite(position.y) && Math.abs(position.y - gate.y) > route.gateRadius) {
      return false;
    }
    return true;
  }

  function buildSequence() {
    const targets = [];
    for (let lap = 1; lap <= route.laps; lap += 1) {
      for (let i = 1; i < route.checkpoints.length; i += 1) {
        targets.push({lap, checkpointIndex: i, gate: route.checkpoints[i], segmentIndex: i - 1, closesLap: !route.closedLoop && i === route.checkpoints.length - 1});
      }
      if (route.closedLoop) {
        targets.push({
          lap,
          checkpointIndex: 0,
          gate: route.checkpoints[0],
          segmentIndex: route.checkpoints.length - 1,
          closesLap: true,
        });
      }
    }
    return targets;
  }

  const targetSequence = buildSequence();

  function ensureRider(riderId) {
    let record = riders.get(riderId);
    if (!record) {
      record = {
        riderId,
        nextTargetIndex: 0,
        lastCheckpointAt: startedAt,
        lapStartAt: startedAt,
        splits: [],
        lapTimesMs: [],
        finished: false,
        totalTimeMs: null,
      };
      riders.set(riderId, record);
    }
    return record;
  }

  function start(atMs = 0) {
    if (!Number.isFinite(atMs) || atMs < 0) return {ok: false, reason: 'invalid-timestamp'};
    startedAt = Math.floor(atMs);
    riders.clear();
    return {ok: true, startedAt, routeId: route.id, totalTargets: targetSequence.length};
  }

  function recordSample(riderId, position, atMs) {
    if (startedAt === null) return {ok: false, reason: 'not-started'};
    if (typeof riderId !== 'string' || !riderId.trim()) return {ok: false, reason: 'invalid-rider'};
    if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.z)) {
      return {ok: false, reason: 'invalid-position'};
    }
    const existingRider = riders.get(riderId);
    if (existingRider?.finished) return {ok: false, reason: 'already-finished'};

    const lastTimestampMs = existingRider ? existingRider.lastCheckpointAt : startedAt;
    if (!Number.isFinite(atMs)) {
      return {ok: false, code: 'NON_MONOTONIC_TIME', reason: 'non-monotonic-time', lastTimestampMs};
    }
    const nowMs = Math.floor(atMs);
    if (nowMs < lastTimestampMs) {
      return {ok: false, code: 'NON_MONOTONIC_TIME', reason: 'non-monotonic-time', lastTimestampMs, timestampMs: nowMs};
    }

    const rider = existingRider ?? ensureRider(riderId);

    const target = targetSequence[rider.nextTargetIndex];
    if (!target || !pointAtGate(position, target.gate)) {
      return {ok: false, reason: 'not-at-checkpoint', expectedCheckpoint: target?.checkpointIndex ?? null};
    }

    const splitMs = nowMs - rider.lastCheckpointAt;
    const elapsedMs = nowMs - startedAt;
    const segmentDistanceM = route.segmentDistances[target.segmentIndex] ?? 0;
    const speedMps = splitMs > 0 ? Number((segmentDistanceM / (splitMs / 1000)).toFixed(2)) : null;

    const splitRecord = Object.freeze({
      index: rider.nextTargetIndex,
      lap: target.lap,
      checkpointIndex: target.checkpointIndex,
      segmentDistanceM,
      splitMs,
      elapsedMs,
      speedMps,
    });
    rider.splits.push(splitRecord);
    rider.lastCheckpointAt = nowMs;
    rider.nextTargetIndex += 1;

    let completedLapMs = null;
    if (target.closesLap) {
      completedLapMs = Math.max(0, nowMs - rider.lapStartAt);
      rider.lapTimesMs.push(completedLapMs);
      rider.lapStartAt = nowMs;
    }

    if (rider.nextTargetIndex >= targetSequence.length) {
      rider.finished = true;
      rider.totalTimeMs = elapsedMs;
    }

    return {
      ok: true,
      split: splitRecord,
      completedLapMs,
      finished: rider.finished,
      totalTimeMs: rider.totalTimeMs,
    };
  }

  function getRiderStats(riderId) {
    if (typeof riderId !== 'string' || !riders.has(riderId)) return null;
    const rider = riders.get(riderId);
    const nextTarget = targetSequence[rider.nextTargetIndex] ?? null;
    return Object.freeze({
      riderId: rider.riderId,
      routeId: route.id,
      finished: rider.finished,
      totalTimeMs: rider.totalTimeMs,
      currentLap: nextTarget ? nextTarget.lap : route.laps,
      nextCheckpointIndex: nextTarget ? nextTarget.checkpointIndex : null,
      splits: Object.freeze([...rider.splits]),
      lapTimesMs: Object.freeze([...rider.lapTimesMs]),
      summary: summarizeLoopSplits(rider.splits, rider.lapTimesMs),
    });
  }

  function getLeaderboard() {
    const entries = [...riders.keys()].map(id => getRiderStats(id));
    entries.sort((a, b) => {
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      if (a.finished && b.finished) return (a.totalTimeMs ?? Infinity) - (b.totalTimeMs ?? Infinity);
      if (a.splits.length !== b.splits.length) return b.splits.length - a.splits.length;
      const aLast = a.splits.at(-1)?.elapsedMs ?? Infinity;
      const bLast = b.splits.at(-1)?.elapsedMs ?? Infinity;
      return aLast - bLast || a.riderId.localeCompare(b.riderId);
    });
    return Object.freeze(entries);
  }

  return {
    route,
    start,
    recordSample,
    getRiderStats,
    getLeaderboard,
  };
}
