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
  for (const raw of routes) {
    const route = readRoute(raw);
    if (route) result.set(route.id, route);
  }
  return result;
}

export function deliveryRideRoutes(deliveryRoutes) {
  return deliveryRoutes.map(route => ({id: route.routeId, start: route.pickup, finish: route.checkpoints?.at(-1)}));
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
