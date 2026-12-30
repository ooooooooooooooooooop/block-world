// Loop riding is also available offline. Keep the room protocol out of the solo import graph.
export const GATE_RADIUS = 4;
export const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
export function readGate(point) {
  const {x, y, z} = point ?? {};
  if (!Number.isFinite(x) || !Number.isFinite(z) || (y !== undefined && !Number.isFinite(y))) return null;
  return {x, z, ...(y !== undefined && {y})};
}

function readLoopRoute(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !/^[\w-]{1,40}$/.test(raw.id)) return null;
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
