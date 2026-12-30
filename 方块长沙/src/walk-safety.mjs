export const SERVICE_COUNTER_MAX_DIST = 3.5;
export const DOOR_THRESHOLD_EXIT_RADIUS = 1.15;
export const DOOR_THRESHOLD_REARM_RADIUS = 1.45;
export const RIDE_CLEARANCE_LOOKAHEAD_M = 5.0;

/**
 * Compute horizontal distance between two XZ points.
 */
export function xzDistance(a, b) {
  if (!a || !b) return Infinity;
  const ax = Number(a.x), az = Number(a.z);
  const bx = Number(b.x), bz = Number(b.z);
  if (![ax, az, bx, bz].every(Number.isFinite)) return Infinity;
  return Math.hypot(ax - bx, az - bz);
}

/**
 * Filter indoor service stations by maxDistance (<= 3.5m default) and
 * same-room wall occlusion, then select the nearest eligible station.
 */
export function selectNearestServiceStation(position, stations, {
  maxDistance = SERVICE_COUNTER_MAX_DIST,
  isBlockedByWall = null,
} = {}) {
  if (!position || !Number.isFinite(Number(position.x)) || !Number.isFinite(Number(position.z)) || !Array.isArray(stations)) {
    return { station: null, dist: null, atStation: false };
  }
  const limit = Number.isFinite(maxDistance) ? Math.max(0, maxDistance) : SERVICE_COUNTER_MAX_DIST;
  const candidates = [];
  for (const station of stations) {
    if (!station || !station.position) continue;
    const dist = xzDistance(position, station.position);
    if (!Number.isFinite(dist) || dist > limit) continue;
    if (typeof isBlockedByWall === 'function' && isBlockedByWall(position, station.position)) continue;
    candidates.push({ station, dist });
  }
  if (!candidates.length) {
    return { station: null, dist: null, atStation: false };
  }
  candidates.sort((a, b) => a.dist - b.dist);
  const best = candidates[0];
  return {
    station: best.station,
    dist: Number(best.dist.toFixed(3)),
    atStation: true,
  };
}

/**
 * Evaluate natural walk-through doorway exit with anti-bounce guard.
 * No artificial airwall or bike restriction is imposed: walking across the
 * doorway threshold naturally pushes the door open once armed.
 */
export function evaluateThresholdExit(state, entrance, position, moveDelta = null, {
  exitRadius = DOOR_THRESHOLD_EXIT_RADIUS,
  rearmRadius = DOOR_THRESHOLD_REARM_RADIUS,
  explicit = false,
} = {}) {
  if (explicit) {
    return { shouldExit: true, armed: false, reason: 'explicit' };
  }
  const prevArmed = Boolean(state?.armed);
  const dist = xzDistance(entrance, position);
  if (!Number.isFinite(dist)) {
    return { shouldExit: false, armed: prevArmed, reason: 'invalid-position' };
  }
  if (!prevArmed) {
    const nextArmed = dist > rearmRadius;
    return {
      shouldExit: false,
      armed: nextArmed,
      reason: nextArmed ? 'armed-inside' : 'entry-bounce-guard',
    };
  }
  if (dist <= exitRadius) {
    const mag = moveDelta ? Math.hypot(moveDelta.x, moveDelta.z) : 0;
    if (!Number.isFinite(mag) || mag <= 1e-4) {
      return { shouldExit: false, armed: true, reason: 'stationary' };
    }
    if (dist > 1e-4) {
      const toDoorX = (entrance.x - position.x) / dist;
      const toDoorZ = (entrance.z - position.z) / dist;
      const dot = (moveDelta.x / mag) * toDoorX + (moveDelta.z / mag) * toDoorZ;
      if (dot < -0.25) {
        return { shouldExit: false, armed: true, reason: 'moving-inward' };
      }
    }
    return { shouldExit: true, armed: false, reason: 'threshold-walkthrough' };
  }
  return { shouldExit: false, armed: true, reason: 'inside' };
}

/**
 * Frozen replan distance cap:
 *   candidate <= r + min(60, max(12, 0.25 * r))
 * For r=423: max = 423 + 60 = 483 (483 allowed, 851 rejected).
 */
export function maxAllowedReplanDistance(frozenRemainingMeters) {
  const r = Number(frozenRemainingMeters);
  if (!Number.isFinite(r) || r < 0) return Infinity;
  return r + Math.min(60, Math.max(12, 0.25 * r));
}

export function isReplanWithinLimit(candidateDistance, frozenRemainingMeters) {
  const d = Number(candidateDistance);
  if (!Number.isFinite(d) || d < 0) return false;
  return d <= maxAllowedReplanDistance(frozenRemainingMeters);
}

/**
 * Missing hasSidewalk must NEVER be inferred as safe.
 */
export function isEdgeSidewalkKnown(edge) {
  return Boolean(edge) && typeof edge.hasSidewalk === 'boolean';
}

export function isEdgeSafeForWalk(edge, { allowUnknown = false } = {}) {
  if (!edge) return false;
  if (edge.hasSidewalk === true) return true;
  if (edge.hasSidewalk === false) return false;
  return allowUnknown;
}

/**
 * Pick a safe fallback reachable point from already-walked path points.
 * Filters out start-projection zero-progress points and camera-occluded spots.
 */
export function pickFallbackReachablePoint(pathPoints, start, target, {
  minProgressM = 0.5,
  isPointSafe = () => true,
  hasCameraLineOfSight = () => true,
} = {}) {
  if (!Array.isArray(pathPoints) || !pathPoints.length) {
    return {
      point: null,
      remainingGap: xzDistance(start, target),
      reason: 'no-walked-points',
      layer: start?.level ?? null,
    };
  }
  for (let i = pathPoints.length - 1; i >= 0; i--) {
    const p = pathPoints[i];
    if (!p || !Number.isFinite(Number(p.x)) || !Number.isFinite(Number(p.z))) continue;
    const progress = xzDistance(start, p);
    if (progress < minProgressM) continue;
    if (!isPointSafe(p)) continue;
    if (!hasCameraLineOfSight(p)) continue;
    const y = Number.isFinite(Number(p.y)) ? Number(p.y) : (Number.isFinite(Number(start?.y)) ? Number(start.y) : 0);
    return {
      point: { x: Number(p.x), y, z: Number(p.z), ...(p.level != null ? { level: p.level } : {}) },
      remainingGap: Number(xzDistance(p, target).toFixed(3)),
      reason: 'fallback-safe-visible',
      layer: p.level ?? start?.level ?? null,
    };
  }
  return {
    point: null,
    remainingGap: Number(xzDistance(start, target).toFixed(3)),
    reason: 'no-visible-safe-progress-point',
    layer: start?.level ?? null,
  };
}

/**
 * Sweep forward lookaheadM (default 5m) along heading for a ride candidate
 * (bike or ebike), verifying obstacle clearance and dismount validity.
 */
export function evaluateRideCandidateClearance(origin, heading, {
  vehicleKind = 'bike',
  lookaheadM = RIDE_CLEARANCE_LOOKAHEAD_M,
  stepM = 0.5,
  probe = null,
  dismountCheck = null,
} = {}) {
  if (!origin || !Number.isFinite(Number(origin.x)) || !Number.isFinite(Number(origin.z)) || !Number.isFinite(Number(heading))) {
    return { ok: false, clearDistance: 0, reason: 'invalid-candidate', vehicleKind, heading, origin };
  }
  if (typeof dismountCheck === 'function' && !dismountCheck(origin, heading)) {
    return { ok: false, clearDistance: 0, reason: 'dismount-blocked', vehicleKind, heading, origin };
  }
  const fx = Math.sin(heading);
  const fz = -Math.cos(heading);
  const y = Number.isFinite(Number(origin.y)) ? Number(origin.y) : 0;
  let clearDistance = 0;
  for (let d = stepM; d <= lookaheadM + 1e-6; d += stepM) {
    const sample = { x: origin.x + fx * d, y, z: origin.z + fz * d };
    if (typeof probe === 'function') {
      const res = probe(sample, d, heading, vehicleKind);
      if (res === false || (res && res.allowed === false) || (res && res.reason)) {
        return {
          ok: false,
          clearDistance: Number(clearDistance.toFixed(3)),
          reason: (res && res.reason) || 'forward-blocked',
          vehicleKind,
          heading,
          origin,
        };
      }
    }
    clearDistance = d;
  }
  return {
    ok: true,
    clearDistance: Number(Math.min(lookaheadM, clearDistance).toFixed(3)),
    reason: null,
    vehicleKind,
    heading,
    origin,
  };
}

/**
 * Select the first candidate ride pose (origin + heading) that satisfies
 * approachability, dismount validity, and full forward clearance using real
 * spatial collision probes, and return a bound preparation token.
 */
export function selectClearRidePose(candidates, {
  vehicleKind = 'scooter',
  frameId = null,
  shared = false,
  lookaheadM = RIDE_CLEARANCE_LOOKAHEAD_M,
  stepM = 0.5,
  nowMs = Date.now(),
  ttlMs = 15_000,
  probe,
  dismountCheck,
  canApproach = null,
} = {}) {
  if (typeof probe !== 'function' || typeof dismountCheck !== 'function') {
    return { ok: false, reason: 'missing-clearance-probe', clearDistance: 0, token: null };
  }
  const list = Array.isArray(candidates) ? candidates : [];
  let bestClear = 0;
  let lastReason = 'ride-blocked';
  for (const cand of list) {
    if (!cand || !Number.isFinite(Number(cand.x)) || !Number.isFinite(Number(cand.z)) || !Number.isFinite(Number(cand.heading))) {
      continue;
    }
    const origin = {
      x: Number(cand.x),
      y: Number.isFinite(Number(cand.y)) ? Number(cand.y) : 0,
      z: Number(cand.z),
    };
    const heading = Number(cand.heading);
    if (typeof canApproach === 'function') {
      const approach = canApproach(origin, heading, cand);
      if (approach === false || (approach && approach.allowed === false)) {
        lastReason = (approach && approach.reason) || 'approach-blocked';
        continue;
      }
      if (approach && Number.isFinite(Number(approach.y))) {
        origin.y = Number(approach.y);
      }
    }
    const clearance = evaluateRideCandidateClearance(origin, heading, {
      vehicleKind,
      lookaheadM,
      stepM,
      probe: (sample, d, h, k) => probe(sample, d, h, k, origin),
      dismountCheck: (o, h) => dismountCheck(o, h, vehicleKind),
    });
    if (clearance.clearDistance > bestClear) bestClear = clearance.clearDistance;
    if (clearance.ok) {
      const resolvedFrameId = cand.frameId ?? frameId ?? null;
      const expiresAt = Number(nowMs) + Math.max(1000, Number(ttlMs) || 15_000);
      const token = Object.freeze({
        id: `ride-prep-${Number(nowMs)}-${Math.round(origin.x * 10)}-${Math.round(origin.z * 10)}`,
        frameId: resolvedFrameId,
        candidateId: resolvedFrameId,
        vehicleKind,
        shared: Boolean(shared),
        x: origin.x,
        y: origin.y,
        z: origin.z,
        heading,
        origin: Object.freeze({ ...origin }),
        expiresAt,
      });
      return {
        ok: true,
        reason: null,
        clearDistance: clearance.clearDistance,
        token,
      };
    }
    if (clearance.reason) lastReason = clearance.reason;
  }
  return {
    ok: false,
    reason: lastReason,
    clearDistance: Number(bestClear.toFixed(3)),
    token: null,
  };
}

export function verifyCommittedLandingPose(prep, actualPose, {
  maxHorizontalDrift = 0.05,
  maxVerticalDrift = 0.05,
} = {}) {
  if (!prep || typeof prep !== 'object' || !actualPose || typeof actualPose !== 'object') {
    return { ok: false, reason: 'invalid-landing-pose', horizontalDrift: null, verticalDrift: null };
  }
  const prepY = Number.isFinite(Number(prep.y)) ? Number(prep.y) : 0;
  const actualY = Number(actualPose.y);
  if (!Number.isFinite(actualY)) {
    return { ok: false, reason: 'invalid-landing-pose', horizontalDrift: null, verticalDrift: null };
  }
  const verticalDrift = Math.abs(actualY - prepY);
  if (verticalDrift > maxVerticalDrift) {
    return {
      ok: false,
      reason: 'landing-height-drift',
      horizontalDrift: null,
      verticalDrift: Number(verticalDrift.toFixed(4)),
    };
  }
  let horizontalDrift = 0;
  if (actualPose.x !== undefined || actualPose.z !== undefined) {
    const prepX = Number(prep.x);
    const prepZ = Number(prep.z);
    const actualX = Number(actualPose.x);
    const actualZ = Number(actualPose.z);
    if (!Number.isFinite(prepX) || !Number.isFinite(prepZ) || !Number.isFinite(actualX) || !Number.isFinite(actualZ)) {
      return { ok: false, reason: 'invalid-landing-pose', horizontalDrift: null, verticalDrift: Number(verticalDrift.toFixed(4)) };
    }
    horizontalDrift = Math.hypot(actualX - prepX, actualZ - prepZ);
    if (horizontalDrift > maxHorizontalDrift) {
      return {
        ok: false,
        reason: 'landing-pose-drift',
        horizontalDrift: Number(horizontalDrift.toFixed(4)),
        verticalDrift: Number(verticalDrift.toFixed(4)),
      };
    }
  }
  return {
    ok: true,
    reason: null,
    horizontalDrift: Number(horizontalDrift.toFixed(4)),
    verticalDrift: Number(verticalDrift.toFixed(4)),
  };
}

function ridePrepTokensMatch(token, expectedToken) {
  return token === expectedToken;
}

/**
 * Re-verify a bound ride preparation token at commit time: checks expectedToken
 * identity (preventing forged/replaced or consumed tokens), expiry, and re-runs
 * the real forward clearance probe + dismount check on the exact bound
 * (x, y, z, heading) without re-selecting another vehicle or pose.
 */
export function verifyRidePrepToken(token, {
  expectedToken,
  nowMs = Date.now(),
  lookaheadM = RIDE_CLEARANCE_LOOKAHEAD_M,
  stepM = 0.5,
  probe,
  dismountCheck,
} = {}) {
  const hasExpectedOption = arguments[1] && typeof arguments[1] === 'object' && Object.prototype.hasOwnProperty.call(arguments[1], 'expectedToken');
  if (hasExpectedOption) {
    if (!expectedToken || typeof expectedToken !== 'object') {
      return { ok: false, reason: 'token-consumed', clearDistance: 0 };
    }
    if (!token || typeof token !== 'object' || !ridePrepTokensMatch(token, expectedToken)) {
      return { ok: false, reason: 'token-mismatch', clearDistance: 0 };
    }
  }
  if (!token || typeof token !== 'object') {
    return { ok: false, reason: 'missing-ride-token', clearDistance: 0 };
  }
  if (typeof probe !== 'function' || typeof dismountCheck !== 'function') {
    return { ok: false, reason: 'missing-clearance-probe', clearDistance: 0 };
  }
  if (!Number.isFinite(Number(token.x)) || !Number.isFinite(Number(token.z)) || !Number.isFinite(Number(token.heading))) {
    return { ok: false, reason: 'invalid-ride-token', clearDistance: 0 };
  }
  if (Number.isFinite(Number(token.expiresAt)) && Number(nowMs) > Number(token.expiresAt)) {
    return { ok: false, reason: 'ride-prep-expired', clearDistance: 0 };
  }
  const origin = {
    x: Number(token.x),
    y: Number.isFinite(Number(token.y)) ? Number(token.y) : 0,
    z: Number(token.z),
  };
  const heading = Number(token.heading);
  const vehicleKind = token.vehicleKind || 'scooter';
  const clearance = evaluateRideCandidateClearance(origin, heading, {
    vehicleKind,
    lookaheadM,
    stepM,
    probe: (sample, d, h, k) => probe(sample, d, h, k, origin),
    dismountCheck: (o, h) => dismountCheck(o, h, vehicleKind),
  });
  if (!clearance.ok) {
    return {
      ok: false,
      reason: clearance.reason || 'ride-blocked',
      clearDistance: clearance.clearDistance,
    };
  }
  return {
    ok: true,
    reason: null,
    clearDistance: clearance.clearDistance,
    token,
  };
}


export function doorCoordinates({x, z, yaw}, at) {
  const dx = at.x - x, dz = at.z - z;
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  return { s: dx * sin + dz * cos, u: dx * cos - dz * sin };
}

// Projecting the 0.45 m exit point back from world coordinates can round down.
const DOOR_REARM_EPS = 1e-9;
export function rearmStaticDoor(state, {s, u}, nowSec) {
  return nowSec >= state.cooldownUntilSec && (s >= .45 - DOOR_REARM_EPS || Math.abs(u) > 1.35);
}

// doorSource may be a source tag or a direct passable boolean (true for both fixed and stable OSM doors).
function isCrossableDoorSource(doorSource) {
  return doorSource === true || doorSource === 'static-authored';
}

export function crossedStaticDoor(doorSource, state, nowSec, prevS, {s, u}, dt) {
  return isCrossableDoorSource(doorSource) && state.armed === true && nowSec >= state.cooldownUntilSec
    && prevS > -.20 && s <= -.20 && Math.abs(u) <= 1.05
    && dt > 1e-4 && prevS - s > 1e-4;
}

export function outdoorVenueInteraction(venue, doorSource, state, nowSec, {s, u}, passable) {
  const sourceKind = doorSource === true ? 'osm-dynamic' : doorSource;
  // true identifies a stable OSM anchor even while passage is blocked.
  // Legacy string callers only establish a physical OSM door when passable.
  const thresholdManaged = isCrossableDoorSource(doorSource)
    || (sourceKind === 'osm-dynamic' && Boolean(passable));
  const autoPortalReason = !thresholdManaged ? 'non-static-source'
    : !passable ? 'portal-blocked'
    : nowSec < state.cooldownUntilSec ? 'cooldown'
    : !state.armed ? 'not-armed'
    : Math.abs(u) > 1.05 ? 'outside-lateral'
    : s <= -.20 ? 'inside-threshold'
    : s <= .25 ? 'neutral' : 'approach';
  const autoPortalEligible = autoPortalReason === 'neutral' || autoPortalReason === 'approach';
  // A physical door stays button-free even when this step cannot trigger entry.
  const visible = !thresholdManaged;
  const blockedReason = !thresholdManaged || !passable ? autoPortalReason : null;
  return {venue, inside: false, doorSource: sourceKind, autoPortalEligible, autoPortalReason, blockedReason, visible};
}
