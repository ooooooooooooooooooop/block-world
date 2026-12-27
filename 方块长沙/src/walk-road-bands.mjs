import { ACTOR_BODY } from './actor-motion.mjs';

const WALKING_ROAD_RE = /^(footway|path|pedestrian|steps|bridleway|cycleway)$/;
const MOTOR_ROAD_RE = /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service)(_link)?$/;

export const ROADSIDE_SAFETY_MARGIN = 0.55;
export const ROADSIDE_CANDIDATE_MARGINS = Object.freeze([0.55, 0.35, 0.85]);
export const ROADSIDE_MAX_SLOPE = 0.35;
export const ROADSIDE_MAX_STEP = 0.72;
export const ROADSIDE_SAMPLE_STEP = 2.0;

const horizontal = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const distance3D = (a, b) => Math.hypot(a.x - b.x, (a.y ?? 0) - (b.y ?? 0), a.z - b.z);

export function pairKey(a, b) {
  return [String(a), String(b)].sort().join('/');
}

/**
 * Determine whether a loaded road represents a motorized carriageway whose
 * centreline carries vehicular traffic (independent of whether sidewalks exist).
 */
export function isMotorizedCarriagewayRoad(road) {
  if (!road) return false;
  const tags = road.sourceTags ?? {};
  const kind = road.kind ?? tags.highway ?? '';
  if (WALKING_ROAD_RE.test(kind) || road.areaSpine || tags.area === 'yes') return false;
  if (tags.highway && WALKING_ROAD_RE.test(tags.highway)) return false;
  const access = tags.motorcar ?? tags.motor_vehicle ?? tags.vehicle ?? tags.access;
  if (access === 'no' || access === 'private') return false;
  const bands = road.crossSection?.bands;
  if (Array.isArray(bands) && bands.length > 0) {
    return bands.some((band) => band?.role === 'carriageway');
  }
  return MOTOR_ROAD_RE.test(kind);
}

/**
 * Resolve the carriageway cross-section band for a motorized road.
 */
export function getCarriagewayBand(road) {
  if (!isMotorizedCarriagewayRoad(road)) return null;
  const explicit = road.crossSection?.bands?.find((band) => band?.role === 'carriageway');
  if (explicit && Number.isFinite(explicit.min) && Number.isFinite(explicit.max) && explicit.max > explicit.min) {
    return explicit;
  }
  const width = Number(road.crossSection?.width ?? road.width);
  if (!Number.isFinite(width) || width <= 0) return null;
  return {
    role: 'carriageway',
    side: 'centre',
    min: -width / 2,
    max: width / 2,
    y: 0,
  };
}

/**
 * Determine whether a side of a motorized road has unknown sidewalk status
 * (neither explicitly present nor explicitly absent).
 */
export function hasUnknownSidewalk(road, side) {
  if (side !== 'left' && side !== 'right') return false;
  const bands = road.crossSection?.bands ?? [];
  if (bands.some((b) => (b?.role === 'sidewalk' || b?.role === 'walkway') && b?.side === side)) {
    return false;
  }
  const states = road.crossSection?.sidewalkStates;
  if (states && side in states) {
    return states[side] === 'unknown' || states[side] == null;
  }
  const tags = road.sourceTags ?? {};
  const direct = tags[`sidewalk:${side}`] ?? tags['sidewalk:both'];
  if (direct != null) return direct === 'unknown';
  const both = tags.sidewalk;
  if (both == null) return true;
  if (both === 'both' || both === side || both === 'no' || both === 'none' || both === 'left' || both === 'right') {
    return false;
  }
  return both === 'unknown';
}

/**
 * Extract consecutive spans between non-null native graph nodes along a road's
 * sampled polyline, retaining all intermediate interpolated points and frames
 * so curved roads preserve true geometry instead of collapsing to chords.
 */
export function extractNativeNodeSpans(road, hasNode) {
  if (!road || !Array.isArray(road.points) || !Array.isArray(road.nativeNodeIds)) return [];
  if (road.points.length < 2 || road.nativeNodeIds.length !== road.points.length) return [];
  const checkNode = typeof hasNode === 'function' ? hasNode : (id) => id != null;
  const anchors = [];
  for (let i = 0; i < road.points.length; i++) {
    const id = road.nativeNodeIds[i];
    if (id != null && checkNode(id)) {
      anchors.push({ index: i, id });
    }
  }
  const spans = [];
  for (let k = 1; k < anchors.length; k++) {
    const start = anchors[k - 1];
    const end = anchors[k];
    if (start.id === end.id) continue;
    const pointIndices = [];
    for (let idx = start.index; idx <= end.index; idx++) {
      pointIndices.push(idx);
    }
    spans.push({
      fromId: start.id,
      toId: end.id,
      startIdx: start.index,
      endIdx: end.index,
      pointIndices,
    });
  }
  return spans;
}

function buildOffsetPoints(road, span, { offset, bandY = 0, liveRoadNodes, roadHeight, maxVerticalDelta = 1.25 }) {
  if (!Array.isArray(road.frames) || road.frames.length !== road.points.length) return null;
  const pts = [];
  for (let pIdx = 0; pIdx < span.pointIndices.length; pIdx++) {
    const k = span.pointIndices[pIdx];
    const raw = road.points[k];
    const frame = road.frames[k];
    if (!raw || !frame) return null;
    if (pIdx === 0 || pIdx === span.pointIndices.length - 1) {
      const nodeId = pIdx === 0 ? span.fromId : span.toId;
      const node = liveRoadNodes?.get(nodeId);
      if (!node) return null;
      if (horizontal(raw, node) > 0.02 || Math.abs(raw.y + bandY - node.y) > maxVerticalDelta) {
        return null;
      }
    }
    const candidate = {
      x: raw.x + frame[0] * offset,
      z: raw.z + frame[1] * offset,
      y: raw.y + bandY,
    };
    const resolvedY = typeof roadHeight === 'function' ? roadHeight(candidate) : candidate.y;
    if (!Number.isFinite(resolvedY) || Math.abs(resolvedY - candidate.y) > maxVerticalDelta) {
      return null;
    }
    pts.push({ x: candidate.x, y: resolvedY, z: candidate.z });
  }
  return pts.length >= 2 ? pts : null;
}

/**
 * Build an explicit sidewalk or walkway polyline over a full native-node span.
 */
export function buildExplicitBandSpan(road, band, span, { liveRoadNodes, roadHeight, maxVerticalDelta = 1.25 } = {}) {
  if (!band || !['sidewalk', 'walkway'].includes(band.role)) return null;
  if (!(band.max - band.min >= 2 * ACTOR_BODY.radius)) return null;
  const offset = (band.max + band.min) / 2;
  const points = buildOffsetPoints(road, span, {
    offset,
    bandY: Number.isFinite(band.y) ? band.y : 0,
    liveRoadNodes,
    roadHeight,
    maxVerticalDelta,
  });
  if (!points) return null;
  return {
    ids: [span.fromId, span.toId],
    points,
    road,
    band: {
      ...band,
      derived: false,
    },
    startIdx: span.startIdx,
    endIdx: span.endIdx,
    offset,
  };
}

function validateRoadsidePoint(pt, refY, { surfaceAt, isWater, isBlocked, occupancyAt, maxVerticalDelta }) {
  if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.z)) return null;
  const y = typeof surfaceAt === 'function' ? surfaceAt(pt) : pt.y;
  if (!Number.isFinite(y)) return null;
  if (Number.isFinite(refY) && Math.abs(y - refY) > maxVerticalDelta) return null;
  const probe = { x: pt.x, y, z: pt.z };
  if (typeof isWater === 'function' && isWater(probe)) return null;
  if (typeof isBlocked === 'function' && isBlocked(probe)) return null;
  if (typeof occupancyAt === 'function' && occupancyAt(probe)) return null;
  return probe;
}

function validateRoadsidePolyline(points, query, { maxVerticalDelta = 1.25, maxSlope = ROADSIDE_MAX_SLOPE, maxStep = ROADSIDE_MAX_STEP, sampleStep = ROADSIDE_SAMPLE_STEP } = {}) {
  if (!Array.isArray(points) || points.length < 2) return false;
  const surfaceAt = query?.surfaceAt ?? null;
  const isWater = query?.isWater ?? null;
  const isBlocked = query?.isBlocked ?? null;
  const occupancyAt = query?.occupancyAt ?? null;
  const segmentClear = query?.segmentClear ?? null;

  for (let i = 0; i < points.length; i++) {
    const validated = validateRoadsidePoint(points[i], points[i].y, {
      surfaceAt,
      isWater,
      isBlocked,
      occupancyAt,
      maxVerticalDelta,
    });
    if (!validated) return false;
    points[i] = validated;
  }

  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const segLen = horizontal(a, b);
    const dy = Math.abs(b.y - a.y);
    if (segLen > 0.05 && dy / segLen > maxSlope) return false;
    if (segLen <= sampleStep && dy > maxStep) return false;

    const steps = Math.max(1, Math.ceil(segLen / sampleStep));
    let prev = a;
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const sample = {
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        z: a.z + (b.z - a.z) * t,
      };
      const checked = validateRoadsidePoint(sample, sample.y, {
        surfaceAt,
        isWater,
        isBlocked,
        occupancyAt,
        maxVerticalDelta,
      });
      if (!checked) return false;
      const subLen = horizontal(prev, checked);
      const subDy = Math.abs(checked.y - prev.y);
      if (subDy > maxStep || (subLen > 0.05 && subDy / subLen > maxSlope)) return false;
      prev = checked;
    }
    const tailLen = horizontal(prev, b);
    const tailDy = Math.abs(b.y - prev.y);
    if (tailDy > maxStep || (tailLen > 0.05 && tailDy / tailLen > maxSlope)) return false;

    if (typeof segmentClear === 'function' && !segmentClear(a, b)) {
      return false;
    }
  }
  return true;
}

/**
 * Build a scene-derived roadside safety band for a motorized road with
 * sidewalk === 'unknown'. Never claims to be a surveyed sidewalk.
 * Rejects any side blocked by buildings, water, steep slopes, or missing ground.
 */
export function buildDerivedRoadsideSpan(
  road,
  side,
  span,
  {
    liveRoadNodes,
    roadHeight,
    roadsideQuery = null,
    maxVerticalDelta = 1.25,
    maxSlope = ROADSIDE_MAX_SLOPE,
    maxStep = ROADSIDE_MAX_STEP,
    candidateMargins = ROADSIDE_CANDIDATE_MARGINS,
  } = {},
) {
  if (road?.walkable === false || road?.tunnel) return null;
  if (!hasUnknownSidewalk(road, side)) return null;
  const carriageway = getCarriagewayBand(road);
  if (!carriageway) return null;

  const sign = side === 'right' ? 1 : -1;
  const edgeOffset = side === 'right' ? carriageway.max : carriageway.min;
  const bandY = Number.isFinite(carriageway.y) ? carriageway.y : 0;
  const surfaceAt = roadsideQuery?.surfaceAt ?? roadHeight;

  for (const margin of candidateMargins) {
    if (!(margin >= 0.25)) continue;
    const offset = edgeOffset + sign * (ACTOR_BODY.radius + margin);
    const points = buildOffsetPoints(road, span, {
      offset,
      bandY,
      liveRoadNodes,
      roadHeight: surfaceAt,
      maxVerticalDelta,
    });
    if (!points) continue;
    const ok = validateRoadsidePolyline(points, {
      ...roadsideQuery,
      surfaceAt,
    }, { maxVerticalDelta, maxSlope, maxStep });
    if (!ok) continue;

    return {
      ids: [span.fromId, span.toId],
      points,
      road,
      band: {
        role: 'derived-roadside',
        kind: 'derived-roadside',
        side,
        min: Math.min(edgeOffset, offset + sign * ACTOR_BODY.radius),
        max: Math.max(edgeOffset, offset + sign * ACTOR_BODY.radius),
        y: bandY,
        derived: true,
        basis: 'scene-derived-roadside-safety-band',
        margin,
      },
      startIdx: span.startIdx,
      endIdx: span.endIdx,
      offset,
    };
  }
  return null;
}

function* collectRoadBandsWork(
  loadedRoads,
  {
    liveRoadNodes,
    roadHeight,
    roadsideQuery = null,
    maxVerticalDelta = 1.25,
    maxSlope = ROADSIDE_MAX_SLOPE,
    maxStep = ROADSIDE_MAX_STEP,
  } = {},
) {
  const bandsByPair = new Map();
  const carriagewayPairs = new Map();
  const stats = {
    explicitSidewalkSpans: 0,
    derivedRoadsideSpans: 0,
    rejectedDerivedSides: 0,
    carriagewaySpans: 0,
  };

  const hasNode = (id) => Boolean(liveRoadNodes?.has(id));
  let processedSpans = 0;

  for (const road of loadedRoads ?? []) {
    if (!road || !Array.isArray(road.points) || !Array.isArray(road.nativeNodeIds)) continue;
    const spans = extractNativeNodeSpans(road, hasNode);
    if (!spans.length) continue;

    const motorized = isMotorizedCarriagewayRoad(road);
    const carriageway = motorized ? getCarriagewayBand(road) : null;
    const lanes = Number(road.sourceTags?.lanes) || null;
    const cwWidth = carriageway ? carriageway.max - carriageway.min : (Number(road.width) || null);

    if (motorized) {
      for (const span of spans) {
        const pk = pairKey(span.fromId, span.toId);
        if (!carriagewayPairs.has(pk)) {
          carriagewayPairs.set(pk, {
            roadId: road.id ?? null,
            sourceKey: road.sourceKey ?? null,
            kind: road.kind ?? road.sourceTags?.highway ?? null,
            width: cwWidth,
            lanes,
            hasExplicitSidewalk: false,
            hasDerivedRoadside: false,
          });
          stats.carriagewaySpans++;
        }
      }
    }

    if (road.walkable === false || !Array.isArray(road.frames) || road.frames.length !== road.points.length) {
      continue;
    }

    const explicitBands = (road.crossSection?.bands ?? []).filter(
      (b) => ['sidewalk', 'walkway'].includes(b?.role) && b.max - b.min >= 2 * ACTOR_BODY.radius,
    );

    for (const span of spans) {
      if (++processedSpans % 16 === 0) yield;
      const pk = pairKey(span.fromId, span.toId);
      const cwInfo = carriagewayPairs.get(pk);

      for (const band of explicitBands) {
        const built = buildExplicitBandSpan(road, band, span, {
          liveRoadNodes,
          roadHeight,
          maxVerticalDelta,
        });
        if (!built) continue;
        if (!bandsByPair.has(pk)) bandsByPair.set(pk, []);
        bandsByPair.get(pk).push(built);
        stats.explicitSidewalkSpans++;
        if (cwInfo) cwInfo.hasExplicitSidewalk = true;
      }

      if (motorized && !road.tunnel) {
        for (const side of ['left', 'right']) {
          if (!hasUnknownSidewalk(road, side)) continue;
          const derived = buildDerivedRoadsideSpan(road, side, span, {
            liveRoadNodes,
            roadHeight,
            roadsideQuery,
            maxVerticalDelta,
            maxSlope,
            maxStep,
          });
          if (derived) {
            if (!bandsByPair.has(pk)) bandsByPair.set(pk, []);
            bandsByPair.get(pk).push(derived);
            stats.derivedRoadsideSpans++;
            if (cwInfo) cwInfo.hasDerivedRoadside = true;
          } else {
            stats.rejectedDerivedSides++;
          }
        }
      }
    }
  }

  return { bandsByPair, carriagewayPairs, stats };
}

/**
 * Collect all explicit sidewalk/walkway spans, verified derived roadside safety
 * bands (for unknown-sidewalk motorized roads), and independent carriageway
 * pair identities across loaded roads.
 */
export function collectRoadBands(loadedRoads, options = {}) {
  const work = collectRoadBandsWork(loadedRoads, options);
  let step;
  do {
    step = work.next();
  } while (!step.done);
  return step.value;
}

/**
 * Cooperative async variant of collectRoadBands that yields to a caller-provided
 * frame-budget checkpoint hook during heavy chunk assemblies.
 */
export async function collectRoadBandsAsync(loadedRoads, { checkpoint, ...options } = {}) {
  const work = collectRoadBandsWork(loadedRoads, options);
  let step = work.next();
  while (!step.done) {
    if (typeof checkpoint === 'function') await checkpoint();
    step = work.next();
  }
  return step.value;
}

function pointToSegment2D(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  if (len2 <= 1e-12) {
    return { dist: Math.hypot(px - ax, pz - az), t: 0, ux: 0, uz: 0 };
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2));
  const len = Math.sqrt(len2);
  return {
    dist: Math.hypot(px - (ax + dx * t), pz - (az + dz * t)),
    t,
    ux: dx / len,
    uz: dz / len,
  };
}

const roadBoundsCache = new WeakMap();

function getRoadPolylineBounds(road) {
  const cached = roadBoundsCache.get(road);
  if (cached) return cached;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  const sb = road.sectionBounds;
  if (sb && Number.isFinite(sb.minX) && Number.isFinite(sb.maxX) && Number.isFinite(sb.minZ) && Number.isFinite(sb.maxZ)) {
    minX = sb.minX;
    maxX = sb.maxX;
    minZ = sb.minZ;
    maxZ = sb.maxZ;
  } else {
    for (const p of road.points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
  }
  const bounds = { minX, maxX, minZ, maxZ };
  roadBoundsCache.set(road, bounds);
  return bounds;
}

/**
 * Pure geometric check: does a straight walking segment (e.g. start/end
 * connector or finalLeg) longitudinally occupy a motorized carriageway?
 * Uses fast road-level and segment-level AABB spatial pre-filtering to skip
 * disjoint roads and segments before sampling.
 */
export function segmentOverlapsCarriagewayLongitudinally(
  from,
  to,
  loadedRoads,
  { minLength = 4.0, longitudinalAngleDeg = 35, carriagewayMargin = 0.25 } = {},
) {
  if (!from || !to || !Array.isArray(loadedRoads) || !loadedRoads.length) return false;
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const segLen = Math.hypot(dx, dz);
  if (!(segLen >= minLength)) return false;

  const segMinX = Math.min(from.x, to.x);
  const segMaxX = Math.max(from.x, to.x);
  const segMinZ = Math.min(from.z, to.z);
  const segMaxZ = Math.max(from.z, to.z);
  const hasY = Number.isFinite(from.y) && Number.isFinite(to.y);
  const segMinY = hasY ? Math.min(from.y, to.y) - 1.5 : -Infinity;
  const segMaxY = hasY ? Math.max(from.y, to.y) + 1.5 : Infinity;

  const candidateRoads = [];
  for (const road of loadedRoads) {
    if (!isMotorizedCarriagewayRoad(road)) continue;
    const cw = getCarriagewayBand(road);
    if (!cw || !Array.isArray(road.points) || road.points.length < 2) continue;
    const halfW = Math.max(Math.abs(cw.min), Math.abs(cw.max)) - carriagewayMargin;
    if (halfW <= 0) continue;

    const rb = getRoadPolylineBounds(road);
    if (
      rb.maxX + halfW < segMinX ||
      rb.minX - halfW > segMaxX ||
      rb.maxZ + halfW < segMinZ ||
      rb.minZ - halfW > segMaxZ
    ) {
      continue;
    }

    const segs = [];
    for (let i = 1; i < road.points.length; i++) {
      const a = road.points[i - 1];
      const b = road.points[i];
      const minX = Math.min(a.x, b.x) - halfW;
      const maxX = Math.max(a.x, b.x) + halfW;
      const minZ = Math.min(a.z, b.z) - halfW;
      const maxZ = Math.max(a.z, b.z) + halfW;
      if (maxX < segMinX || minX > segMaxX || maxZ < segMinZ || minZ > segMaxZ) continue;
      if (hasY && (Math.max(a.y, b.y) < segMinY || Math.min(a.y, b.y) > segMaxY)) continue;
      segs.push({ a, b, minX, maxX, minZ, maxZ });
    }
    if (segs.length) {
      candidateRoads.push({ halfW, segs });
    }
  }
  if (!candidateRoads.length) return false;

  const ux = dx / segLen;
  const uz = dz / segLen;
  const minCos = Math.cos((longitudinalAngleDeg * Math.PI) / 180);
  const samples = Math.max(3, Math.ceil(segLen / 1.5) + 1);
  let onCarriagewaySamples = 0;

  for (let s = 0; s < samples; s++) {
    const t = s / (samples - 1);
    const px = from.x + dx * t;
    const pz = from.z + dz * t;
    const py = hasY ? from.y + (to.y - from.y) * t : null;

    let hit = false;
    for (const { halfW, segs } of candidateRoads) {
      for (const { a, b, minX, maxX, minZ, maxZ } of segs) {
        if (px < minX || px > maxX || pz < minZ || pz > maxZ) continue;
        const proj = pointToSegment2D(px, pz, a.x, a.z, b.x, b.z);
        if (proj.dist > halfW) continue;
        if (py != null) {
          const ry = a.y + (b.y - a.y) * proj.t;
          if (Math.abs(py - ry) > 1.5) continue;
        }
        const alignment = Math.abs(ux * proj.ux + uz * proj.uz);
        if (alignment >= minCos) {
          hit = true;
          break;
        }
      }
      if (hit) break;
    }
    if (hit) onCarriagewaySamples++;
    if (onCarriagewaySamples * 2 >= samples) return true;
    if ((onCarriagewaySamples + (samples - 1 - s)) * 2 < samples) return false;
  }

  return onCarriagewaySamples * 2 >= samples;
}

/**
 * Measure longitudinal carriageway occupancy and near-axis overlap for a
 * walking route against a set of loaded motorized roads.
 */
export function measureRouteCarriagewayMetrics(
  points,
  loadedRoads,
  { axisThreshold = 0.5, longitudinalAngleDeg = 35, sampleStep = 1.0 } = {},
) {
  if (!Array.isArray(points) || points.length < 2) {
    return {
      totalLength: 0,
      longitudinalCarriagewayLength: 0,
      longitudinalCarriagewayRatio: 0,
      nearAxisLength: 0,
      nearAxisRatio: 0,
    };
  }
  const motorRoads = (loadedRoads ?? [])
    .filter((r) => isMotorizedCarriagewayRoad(r) && Array.isArray(r.points) && r.points.length >= 2)
    .map((road) => {
      const cw = getCarriagewayBand(road);
      return {
        road,
        halfW: cw ? Math.max(Math.abs(cw.min), Math.abs(cw.max)) : (Number(road.width) || 0) / 2,
      };
    })
    .filter((item) => item.halfW > 0);

  const minCos = Math.cos((longitudinalAngleDeg * Math.PI) / 180);
  let totalLength = 0;
  let longitudinalCarriagewayLength = 0;
  let nearAxisLength = 0;

  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const segLen = Math.hypot(dx, dz);
    if (segLen <= 1e-6) continue;
    totalLength += segLen;
    const ux = dx / segLen;
    const uz = dz / segLen;
    const subSteps = Math.max(1, Math.ceil(segLen / sampleStep));
    const subLen = segLen / subSteps;

    for (let s = 0; s < subSteps; s++) {
      const t = (s + 0.5) / subSteps;
      const px = a.x + dx * t;
      const pz = a.z + dz * t;
      const py = Number.isFinite(a.y) && Number.isFinite(b.y) ? a.y + (b.y - a.y) * t : null;

      let onLongitudinalCw = false;
      let nearAxis = false;

      for (const { road, halfW } of motorRoads) {
        for (let j = 1; j < road.points.length; j++) {
          const p0 = road.points[j - 1];
          const p1 = road.points[j];
          const proj = pointToSegment2D(px, pz, p0.x, p0.z, p1.x, p1.z);
          if (proj.dist > halfW) continue;
          if (py != null) {
            const ry = p0.y + (p1.y - p0.y) * proj.t;
            if (Math.abs(py - ry) > 1.5) continue;
          }
          const align = Math.abs(ux * proj.ux + uz * proj.uz);
          if (align >= minCos) {
            onLongitudinalCw = true;
            if (proj.dist <= axisThreshold) nearAxis = true;
          }
        }
      }

      if (onLongitudinalCw) longitudinalCarriagewayLength += subLen;
      if (nearAxis) nearAxisLength += subLen;
    }
  }

  return {
    totalLength,
    longitudinalCarriagewayLength,
    longitudinalCarriagewayRatio: totalLength > 0 ? longitudinalCarriagewayLength / totalLength : 0,
    nearAxisLength,
    nearAxisRatio: totalLength > 0 ? nearAxisLength / totalLength : 0,
  };
}

export { distance3D };
