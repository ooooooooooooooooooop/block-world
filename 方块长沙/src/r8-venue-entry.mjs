import { YUEFANG_MILKTEA_DISPLAY_SPEC } from './changsha-building-interiors.mjs';

const YUEFANG_RE = /yuefang|悦方/i;
const DEFAULT_PLAYER_RADIUS = 0.32;
const EXIT_GUARD_DISTANCE_M = 1.45;
const MIN_WALL_CLEARANCE_M = 0.36;
const EYE_HEIGHT_M = 1.58;
const STEP_SIZE_M = 0.24;

function isFiniteXZ(point) {
  return Boolean(point) && Number.isFinite(point.x) && Number.isFinite(point.z);
}

function dist2D(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function roundM(value) {
  return Math.round(value * 1000) / 1000;
}

/**
 * Matches only actual Yuefang ID MALL milk-tea / tea venues so ordinary venues
 * (static shops, non-Yuefang OSM tea bars, or Yuefang office/non-tea buildings)
 * keep their default entry behavior.
 */
export function isYuefangTeaVenue(venue) {
  if (!venue || typeof venue !== 'object') return false;
  const identity = `${venue.id ?? ''} ${venue.name ?? ''} ${venue.buildingName ?? ''} ${venue.communityName ?? ''}`;
  if (!YUEFANG_RE.test(identity)) return false;
  const archetypeId = venue.archetypeId ?? venue.roomLayout?.archetypeId ?? '';
  return archetypeId === YUEFANG_MILKTEA_DISPLAY_SPEC.archetypeId || venue.kind === 'tea';
}

function pointInBoxExpanded(x, z, box, pad = 0) {
  const dx = x - box.x;
  const dz = z - box.z;
  const cos = Number.isFinite(box.cos) ? box.cos : Math.cos(box.yaw || 0);
  const sin = Number.isFinite(box.sin) ? box.sin : Math.sin(box.yaw || 0);
  const lx = dx * cos - dz * sin;
  const lz = dx * sin + dz * cos;
  return Math.abs(lx) < box.halfX + pad && Math.abs(lz) < box.halfZ + pad;
}

function segmentIntersectsBox(ax, az, bx, bz, box, pad = 0) {
  const cos = Number.isFinite(box.cos) ? box.cos : Math.cos(box.yaw || 0);
  const sin = Number.isFinite(box.sin) ? box.sin : Math.sin(box.yaw || 0);
  const dx0 = ax - box.x;
  const dz0 = az - box.z;
  const dx1 = bx - box.x;
  const dz1 = bz - box.z;
  const x0 = dx0 * cos - dz0 * sin;
  const z0 = dx0 * sin + dz0 * cos;
  const x1 = dx1 * cos - dz1 * sin;
  const z1 = dx1 * sin + dz1 * cos;
  const vx = x1 - x0;
  const vz = z1 - z0;
  const hx = box.halfX + pad;
  const hz = box.halfZ + pad;

  let tMin = 0;
  let tMax = 1;
  for (const [p, d, extent] of [[x0, vx, hx], [z0, vz, hz]]) {
    if (Math.abs(d) < 1e-9) {
      if (Math.abs(p) > extent) return false;
      continue;
    }
    const t1 = (-extent - p) / d;
    const t2 = (extent - p) / d;
    const near = Math.min(t1, t2);
    const far = Math.max(t1, t2);
    tMin = Math.max(tMin, near);
    tMax = Math.min(tMax, far);
    if (tMin > tMax) return false;
  }
  return tMax >= 0 && tMin <= 1;
}

function isInsideFootprint(x, z, venue, clearance = MIN_WALL_CLEARANCE_M) {
  const layout = venue?.roomLayout;
  const width = layout?.footprint?.widthM ?? venue?.interior?.width ?? 0;
  const depth = layout?.footprint?.depthM ?? venue?.interior?.depth ?? 0;
  if (!(width > clearance * 2 && depth > clearance * 2)) return false;
  const halfW = width / 2;
  const halfD = depth / 2;
  if (Math.abs(x) > halfW - clearance || Math.abs(z) > halfD - clearance) return false;
  const rooms = Array.isArray(layout?.rooms) ? layout.rooms : [];
  if (rooms.length === 0) return true;
  const rx = x + halfW;
  const rz = z + halfD;
  return rooms.some((room) => {
    const b = room?.bounds;
    return Boolean(b)
      && rx >= b.x - 0.02
      && rx <= b.x + b.width + 0.02
      && rz >= b.z - 0.02
      && rz <= b.z + b.depth + 0.02;
  });
}

function isBlockedByColliders(x, z, colliders, radius = DEFAULT_PLAYER_RADIUS) {
  if (!Array.isArray(colliders)) return false;
  return colliders.some((box) => pointInBoxExpanded(x, z, box, radius + 0.02));
}

function hasWallSightline(from, to, colliders) {
  if (!Array.isArray(colliders) || colliders.length === 0) return true;
  for (const box of colliders) {
    const id = String(box.id ?? '');
    if (!/wall|exit-door/i.test(id)) continue;
    if (segmentIntersectsBox(from.x, from.z, to.x, to.z, box, 0.01)) return false;
  }
  return true;
}

function walkPolyline(resolveIndoorMove, start, waypoints, radius = DEFAULT_PLAYER_RADIUS) {
  let cur = { x: start.x, y: start.y ?? 0, z: start.z };
  for (const wp of waypoints) {
    const total = dist2D(cur, wp);
    if (total < 1e-4) continue;
    const steps = Math.max(1, Math.ceil(total / STEP_SIZE_M));
    for (let i = 0; i < steps; i++) {
      const remainX = wp.x - cur.x;
      const remainZ = wp.z - cur.z;
      const remain = Math.hypot(remainX, remainZ);
      if (remain < 1e-4) break;
      const stepLen = Math.min(STEP_SIZE_M, remain);
      const next = resolveIndoorMove(
        cur,
        { x: (remainX / remain) * stepLen, z: (remainZ / remain) * stepLen },
        radius,
      );
      if (!isFiniteXZ(next)) return cur;
      const moved = dist2D(cur, next);
      cur = next;
      if (moved < 0.005) break;
    }
  }
  return cur;
}

function canReachViaCollision(instance, start, target, radius = DEFAULT_PLAYER_RADIUS, tolerance = 0.28) {
  if (typeof instance?.resolveIndoorMove !== 'function') return true;
  const effectiveTol = Math.min(tolerance, Math.max(0.04, dist2D(start, target) * 0.35));
  const direct = walkPolyline(instance.resolveIndoorMove, start, [target], radius);
  if (dist2D(direct, target) <= effectiveTol) return true;

  // Try gentle lateral detours around floor fixtures such as waiting benches.
  const midZ = (start.z + target.z) / 2;
  for (const offsetX of [0.9, -0.9, 1.5, -1.5, 2.2, -2.2]) {
    const detourA = { x: start.x + offsetX, z: start.z };
    const detourB = { x: start.x + offsetX, z: target.z };
    const reached = walkPolyline(instance.resolveIndoorMove, start, [detourA, detourB, target], radius);
    if (dist2D(reached, target) <= effectiveTol) return true;

    const midDetour = { x: (start.x + target.x) / 2 + offsetX, z: midZ };
    const reachedMid = walkPolyline(instance.resolveIndoorMove, start, [midDetour, target], radius);
    if (dist2D(reachedMid, target) <= effectiveTol) return true;
  }
  return false;
}

function resolveCounterTarget(venue, instance) {
  const showcase = instance?.counterShowcase;
  if (showcase && isFiniteXZ(showcase.counter)) {
    return {
      counter: {
        x: showcase.counter.x,
        y: Number.isFinite(showcase.counter.y) ? showcase.counter.y : 1.04,
        z: showcase.counter.z,
        width: Number.isFinite(showcase.counter.width) ? showcase.counter.width : 1.7,
        depth: Number.isFinite(showcase.counter.depth) ? showcase.counter.depth : 0.7,
      },
      clerk: isFiniteXZ(showcase.clerk)
        ? { x: showcase.clerk.x, y: 1.52, z: showcase.clerk.z }
        : { x: showcase.counter.x, y: 1.52, z: showcase.counter.z - 0.78 },
      signboard: isFiniteXZ(showcase.signboard)
        ? {
            x: showcase.signboard.x,
            y: Number.isFinite(showcase.signboard.y) ? showcase.signboard.y : 2.38,
            z: showcase.signboard.z,
          }
        : { x: showcase.counter.x, y: 2.38, z: showcase.counter.z - 1.1 },
      frontNormal: isFiniteXZ(showcase.frontNormal) ? showcase.frontNormal : { x: 0, z: 1 },
    };
  }

  const layout = venue?.roomLayout;
  if (layout?.footprint && Array.isArray(layout.rooms)) {
    const halfW = layout.footprint.widthM / 2;
    const halfD = layout.footprint.depthM / 2;
    const preferredRoom = layout.rooms.find((r) => r.id === YUEFANG_MILKTEA_DISPLAY_SPEC.clerk.roomId)
      ?? layout.rooms.find((r) => r.role === 'checkout')
      ?? layout.rooms[0];
    const counterFixture = preferredRoom?.fixtures?.find((f) => /pos|counter/i.test(f.kind || ''))
      ?? preferredRoom?.fixtures?.[0];
    if (counterFixture) {
      const cx = counterFixture.x - halfW;
      const cz = counterFixture.z - halfD;
      const depth = Number.isFinite(counterFixture.depth) ? counterFixture.depth : 0.7;
      const width = Number.isFinite(counterFixture.width) ? counterFixture.width : 1.7;
      const clerkOffset = YUEFANG_MILKTEA_DISPLAY_SPEC.clerk.offsetFromCounterM;
      const roomMinZ = (preferredRoom.bounds?.z ?? 0) - halfD;
      return {
        counter: { x: cx, y: 1.04, z: cz, width, depth },
        clerk: {
          x: cx + clerkOffset.x,
          y: 1.52,
          z: Math.max(roomMinZ + 0.38, cz + clerkOffset.z),
        },
        signboard: { x: cx, y: 2.38, z: roomMinZ + 0.22 },
        frontNormal: { x: 0, z: 1 },
      };
    }
  }

  const stations = instance?.stations ?? venue?.stations ?? [];
  const orderStation = stations.find((s) => s.id === 'order') ?? stations[0];
  if (orderStation && isFiniteXZ(orderStation.position)) {
    const counterZ = Number.isFinite(venue?.interior?.counterZ)
      ? venue.interior.counterZ
      : orderStation.position.z - 0.9;
    return {
      counter: { x: orderStation.position.x, y: 1.04, z: counterZ, width: 1.8, depth: 0.7 },
      clerk: { x: orderStation.position.x, y: 1.52, z: counterZ - 0.78 },
      signboard: { x: orderStation.position.x, y: 2.38, z: counterZ - 1.1 },
      frontNormal: { x: 0, z: 1 },
    };
  }

  return null;
}

function computeCameraAngles(standPos, target) {
  // Aim toward the visual heart of the counter composition (clerk + counter top + signboard).
  const lookX = target.counter.x * 0.55 + target.clerk.x * 0.45;
  const lookZ = target.counter.z * 0.65 + target.clerk.z * 0.35;
  const dx = lookX - standPos.x;
  const dz = lookZ - standPos.z;
  const horiz = Math.hypot(dx, dz);
  if (horiz < 0.05) return null;

  // Match world.mjs camera convention: rotation.set(venuePitch, -venueYaw, 0, 'YXZ'), yaw = atan2(dx, -dz).
  const yaw = Math.atan2(dx, -dz);
  const focalY = target.counter.y * 0.35 + target.clerk.y * 0.45 + target.signboard.y * 0.2;
  const rawPitch = Math.atan2(focalY - EYE_HEIGHT_M, Math.max(0.8, horiz));
  const pitch = clamp(rawPitch, -0.1, 0.08);
  return {
    yaw: Number.isFinite(yaw) ? roundM(yaw) : 0,
    pitch: Number.isFinite(pitch) ? roundM(pitch) : 0,
  };
}

/**
 * Pure entry framing resolver for Yuefang ID MALL tea venues.
 * Returns null for non-Yuefang venues or when no valid framing can be resolved.
 * Coordinates are in indoor local metres and radians matching world.mjs camera sign conventions.
 */
export function resolveTeaEntry({ venue, instance = null, position = null } = {}) {
  if (!isYuefangTeaVenue(venue)) return null;

  const entrance = isFiniteXZ(instance?.entrance)
    ? instance.entrance
    : (isFiniteXZ(venue?.interior?.entrance) ? venue.interior.entrance : position);
  if (!isFiniteXZ(entrance)) return null;

  const target = resolveCounterTarget(venue, instance);
  if (!target) return null;

  const colliders = Array.isArray(instance?.colliders) ? instance.colliders : [];
  const stations = instance?.stations ?? venue?.stations ?? [];
  const orderStation = stations.find((s) => s.id === 'order') ?? stations[0] ?? null;
  const fnx = target.frontNormal.x;
  const fnz = target.frontNormal.z;
  const frontEdgeDist = target.counter.depth / 2;

  // Build deterministic candidate standing points in front of the counter,
  // prioritizing an unobstructed view from the entry axis outside the 1.4m exit zone.
  const candidates = [];
  const pushCandidate = (x, z, priority) => {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    candidates.push({ x: roundM(x), z: roundM(z), priority });
  };

  // Primary: along counter-front axis at comfortable framing distances (1.5m to 3.2m from counter center).
  for (const distFromCounter of [2.9, 2.6, 2.3, 2.0, 1.7, 3.2, 1.45]) {
    const baseX = target.counter.x + fnx * distFromCounter;
    const baseZ = target.counter.z + fnz * distFromCounter;
    pushCandidate(baseX, baseZ, 100);
    for (const lateral of [0.45, -0.45, 0.9, -0.9, 1.35, -1.35]) {
      pushCandidate(baseX + fnz * lateral, baseZ - fnx * lateral, 80 - Math.abs(lateral) * 10);
    }
  }

  // Secondary: step straight inward from entrance past the 1.4m exit guard.
  const dirToCounterX = target.counter.x - entrance.x;
  const dirToCounterZ = target.counter.z - entrance.z;
  const lenToCounter = Math.hypot(dirToCounterX, dirToCounterZ);
  if (lenToCounter > 0.2) {
    const ux = dirToCounterX / lenToCounter;
    const uz = dirToCounterZ / lenToCounter;
    for (const stepIn of [1.55, 1.85, 2.15, 1.25, 0.85, 0.45]) {
      pushCandidate(entrance.x + ux * stepIn, entrance.z + uz * stepIn, 70);
    }
  }

  // Final safe fallback: remain at the entrance itself with counter-facing yaw/pitch.
  pushCandidate(entrance.x, entrance.z, 10);

  const isInFrontOfCounter = (pt) => {
    const relX = pt.x - target.counter.x;
    const relZ = pt.z - target.counter.z;
    const alongFront = relX * fnx + relZ * fnz;
    return alongFront >= frontEdgeDist + DEFAULT_PLAYER_RADIUS + 0.08;
  };

  const evaluateCandidate = (pt, { requireOutsideExitGuard }) => {
    if (!isInsideFootprint(pt.x, pt.z, venue, MIN_WALL_CLEARANCE_M)) return null;
    if (isBlockedByColliders(pt.x, pt.z, colliders, DEFAULT_PLAYER_RADIUS)) return null;
    if (!isInFrontOfCounter(pt)) return null;

    const exitDist = dist2D(pt, entrance);
    if (requireOutsideExitGuard && exitDist <= EXIT_GUARD_DISTANCE_M) return null;

    if (!hasWallSightline(pt, target.counter, colliders)) return null;

    const angles = computeCameraAngles(pt, target);
    if (!angles) return null;

    // Verify collision-path reachability both from entrance to spot and back to exit radius (1.4m).
    if (exitDist > 0.08) {
      if (!canReachViaCollision(instance, entrance, pt, DEFAULT_PLAYER_RADIUS, 0.28)) return null;
      if (!canReachViaCollision(instance, pt, entrance, DEFAULT_PLAYER_RADIUS, 1.25)) return null;
    }

    const counterDist = dist2D(pt, target.counter);
    const stationDist = orderStation && isFiniteXZ(orderStation.position)
      ? dist2D(pt, orderStation.position)
      : Infinity;
    const insideStation = orderStation && stationDist <= (orderStation.radius ?? 0.85);
    const lateralOffset = Math.abs((pt.x - target.counter.x) * fnz - (pt.z - target.counter.z) * fnx);

    // Score prefers: outside exit guard, just outside station radius (shows counterHint, 1-2 steps to order),
    // centered on the counter front, comfortable 1.8m-3.0m framing distance, and close enough to entrance.
    let score = pt.priority;
    if (exitDist > EXIT_GUARD_DISTANCE_M) score += 120;
    if (!insideStation && stationDist <= 2.6) score += 40;
    score -= Math.abs(counterDist - 2.4) * 14;
    score -= lateralOffset * 18;
    score -= exitDist * 4;

    return {
      x: pt.x,
      z: pt.z,
      yaw: angles.yaw,
      pitch: angles.pitch,
      score,
    };
  };

  let best = null;
  for (const pt of candidates) {
    const result = evaluateCandidate(pt, { requireOutsideExitGuard: true });
    if (result && (!best || result.score > best.score)) best = result;
  }

  // Space-constrained fallback: preserve entrance/exit capability while still facing counter front.
  if (!best) {
    for (const pt of candidates) {
      const result = evaluateCandidate(pt, { requireOutsideExitGuard: false });
      if (result && (!best || result.score > best.score)) best = result;
    }
  }

  if (!best) {
    const fallbackAngles = computeCameraAngles(entrance, target);
    if (!fallbackAngles) return null;
    return {
      x: roundM(entrance.x),
      z: roundM(entrance.z),
      yaw: fallbackAngles.yaw,
      pitch: fallbackAngles.pitch,
    };
  }

  return {
    x: best.x,
    z: best.z,
    yaw: best.yaw,
    pitch: best.pitch,
  };
}
