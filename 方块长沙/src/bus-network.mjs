const EXCLUDE_KEYWORDS = Object.freeze(['橘子洲', '观光', '旅游服务', '景区', '机场大巴', '城际']);
const INCLUDE_KEYWORDS = Object.freeze(['长沙公交', '大科城']);

export const BUS_TRANSIT_SCHEMA = 'changsha-transit/v1';
export const BUS_FLAT_FARE_YUAN = 2;
export const MIN_PLAYABLE_NODE_RATIO = 0.5;
const MAX_MONOTONIC_PROJECTION_ERROR_METERS = 500;

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);

function yawBetween(x0, z0, x1, z1) {
  const dx = x1 - x0;
  const dz = z1 - z0;
  if (Math.hypot(dx, dz) < 1e-9) return 0;
  return Math.atan2(dx, dz);
}

/**
 * Validate whether an OSM route metadata record belongs to Changsha urban bus service
 * (Changsha Bus or Dakecheng lines, with >=50% nodes inside playable chunks).
 */
export function isChangshaUrbanBusRoute(candidate) {
  if (!isPlainObject(candidate)) return false;
  if (candidate.route !== undefined && candidate.route !== 'bus') return false;
  if (candidate.type !== undefined && candidate.type !== 'route') return false;

  if (candidate.playableNodeRatio !== undefined) {
    if (!isFiniteNumber(candidate.playableNodeRatio)) return false;
    if (candidate.playableNodeRatio < MIN_PLAYABLE_NODE_RATIO || candidate.playableNodeRatio > 1.0001) {
      return false;
    }
  } else if (candidate.playableNodes !== undefined || candidate.totalNodes !== undefined) {
    if (!isFiniteNumber(candidate.playableNodes) || !isFiniteNumber(candidate.totalNodes) || candidate.totalNodes <= 0) {
      return false;
    }
    if (candidate.playableNodes / candidate.totalNodes < MIN_PLAYABLE_NODE_RATIO) return false;
  }

  const fields = [
    candidate.name,
    candidate.network,
    candidate.operator,
    candidate.ref,
    candidate.lineRef,
  ];
  const combined = fields
    .filter((v) => typeof v === 'string' && v.trim().length > 0)
    .join(' ');
  if (!combined) return false;

  for (const kw of EXCLUDE_KEYWORDS) {
    if (combined.includes(kw)) return false;
  }
  for (const kw of INCLUDE_KEYWORDS) {
    if (combined.includes(kw)) return true;
  }
  return false;
}

function buildPolylineIndex(segments) {
  const cleanSegments = [];
  const segmentStarts = [];
  let cursor = 0;

  if (Array.isArray(segments)) {
    for (const seg of segments) {
      if (!Array.isArray(seg) || seg.length < 2) continue;
      const pts = [];
      for (const pt of seg) {
        if (!Array.isArray(pt) || pt.length < 2) continue;
        const x = Number(pt[0]);
        const z = Number(pt[1]);
        if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
        if (!pts.length || Math.hypot(x - pts[pts.length - 1][0], z - pts[pts.length - 1][1]) > 1e-6) {
          pts.push([x, z]);
        }
      }
      if (pts.length < 2) continue;

      const cum = [0];
      for (let i = 1; i < pts.length; i++) {
        cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      }
      const segLen = cum[cum.length - 1];
      if (segLen <= 0) continue;

      segmentStarts.push(cursor);
      cleanSegments.push({ points: pts, cumulative: cum, length: segLen, startDistance: cursor, endDistance: cursor + segLen });
      cursor += segLen;
    }
  }

  return { segments: cleanSegments, segmentStarts, totalLength: cursor };
}

function reversePolylineSegments(segments) {
  if (!Array.isArray(segments)) return [];
  const reversed = [];
  for (let i = segments.length - 1; i >= 0; i--) {
    const seg = segments[i];
    if (!Array.isArray(seg)) continue;
    reversed.push([...seg].reverse());
  }
  return reversed;
}

function projectPointGlobal(index, x, z) {
  if (!index.segments.length || !Number.isFinite(x) || !Number.isFinite(z)) {
    return { distance: 0, error: Infinity };
  }
  let fallbackDist = 0;
  let fallbackErrSq = Infinity;

  for (let segIdx = 0; segIdx < index.segments.length; segIdx++) {
    const seg = index.segments[segIdx];
    const pts = seg.points;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i];
      const [bx, bz] = pts[i + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const lenSq = dx * dx + dz * dz;
      const t = lenSq > 1e-9 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / lenSq)) : 0;
      const px = ax + dx * t;
      const pz = az + dz * t;
      const errSq = (x - px) * (x - px) + (z - pz) * (z - pz);
      const rawAlong = seg.startDistance + seg.cumulative[i] + Math.sqrt(lenSq) * t;
      const along = segIdx > 0 && rawAlong <= seg.startDistance + 1e-6
        ? Math.min(seg.endDistance, seg.startDistance + 1e-4)
        : rawAlong;

      if (errSq < fallbackErrSq) {
        fallbackErrSq = errSq;
        fallbackDist = along;
      }
    }
  }

  return { distance: fallbackDist, error: Math.sqrt(fallbackErrSq) };
}

function projectPointOntoPolyline(index, x, z, minDistance = 0) {
  if (!index.segments.length || !Number.isFinite(x) || !Number.isFinite(z)) {
    return { distance: Math.max(0, minDistance), error: Infinity };
  }
  let bestDist = Math.max(0, minDistance);
  let bestErrSq = Infinity;
  let fallbackDist = 0;
  let fallbackErrSq = Infinity;

  for (let segIdx = 0; segIdx < index.segments.length; segIdx++) {
    const seg = index.segments[segIdx];
    const pts = seg.points;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i];
      const [bx, bz] = pts[i + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const lenSq = dx * dx + dz * dz;
      const t = lenSq > 1e-9 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / lenSq)) : 0;
      const px = ax + dx * t;
      const pz = az + dz * t;
      const errSq = (x - px) * (x - px) + (z - pz) * (z - pz);
      const rawAlong = seg.startDistance + seg.cumulative[i] + Math.sqrt(lenSq) * t;
      const along = segIdx > 0 && rawAlong <= seg.startDistance + 1e-6
        ? Math.min(seg.endDistance, seg.startDistance + 1e-4)
        : rawAlong;

      if (errSq < fallbackErrSq) {
        fallbackErrSq = errSq;
        fallbackDist = along;
      }
      if (along >= minDistance - 1 && errSq < bestErrSq) {
        bestErrSq = errSq;
        bestDist = Math.max(minDistance, along);
        if (segIdx > 0 && bestDist <= seg.startDistance + 1e-6) {
          bestDist = Math.min(seg.endDistance, seg.startDistance + 1e-4);
        }
      }
    }
  }

  const maxMonoErrSq = MAX_MONOTONIC_PROJECTION_ERROR_METERS * MAX_MONOTONIC_PROJECTION_ERROR_METERS;
  if (Number.isFinite(bestErrSq) && bestErrSq <= maxMonoErrSq && bestErrSq <= fallbackErrSq * 4 + 2500) {
    return { distance: bestDist, error: Math.sqrt(bestErrSq) };
  }
  return { distance: fallbackDist, error: Math.sqrt(fallbackErrSq) };
}

function hashString(text) {
  let h = 2166136261;
  const s = String(text ?? '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Load and index a changsha-transit/v1 bus network document.
 */
export function loadBusNetwork(json) {
  if (!isPlainObject(json)) {
    throw new TypeError('loadBusNetwork requires a transit JSON object');
  }
  if (json.schema !== BUS_TRANSIT_SCHEMA) {
    throw new RangeError(`Unsupported bus transit schema: ${String(json.schema)}`);
  }
  if (!Array.isArray(json.stops) || !Array.isArray(json.routes)) {
    throw new TypeError('Bus transit document must contain stops and routes arrays');
  }

  const rawFare = json.fares?.fareYuan ?? BUS_FLAT_FARE_YUAN;
  if (!Number.isSafeInteger(rawFare) || rawFare <= 0) {
    throw new RangeError('Bus fareYuan must be a positive safe integer');
  }
  const fares = Object.freeze({
    model: String(json.fares?.model ?? 'flat'),
    fareYuan: rawFare,
    currency: String(json.fares?.currency ?? 'CNY'),
    cardDiscountRate: isFiniteNumber(json.fares?.cardDiscountRate) ? json.fares.cardDiscountRate : 0.7,
    note: String(json.fares?.note ?? ''),
  });

  const stopsById = new Map();
  const stops = [];
  for (const rawStop of json.stops) {
    if (!isPlainObject(rawStop) || typeof rawStop.id !== 'string' || !rawStop.id) continue;
    const x = Number(rawStop.x);
    const z = Number(rawStop.z);
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    const stop = Object.freeze({
      id: rawStop.id,
      osmType: String(rawStop.osmType ?? 'node'),
      osmId: Number.isSafeInteger(rawStop.osmId) ? rawStop.osmId : null,
      name: String(rawStop.name ?? rawStop.id),
      lon: isFiniteNumber(rawStop.lon) ? rawStop.lon : null,
      lat: isFiniteNumber(rawStop.lat) ? rawStop.lat : null,
      x,
      z,
      chunkKey: typeof rawStop.chunkKey === 'string' ? rawStop.chunkKey : null,
      inPlayableChunk: Boolean(rawStop.inPlayableChunk),
      routeIds: Object.freeze(Array.isArray(rawStop.routeIds) ? [...rawStop.routeIds] : []),
      lineRefs: Object.freeze(Array.isArray(rawStop.lineRefs) ? [...rawStop.lineRefs] : []),
    });
    stopsById.set(stop.id, stop);
    stops.push(stop);
  }

  const routesById = new Map();
  const routesByStopId = new Map();
  const routesByRef = new Map();
  const polylineByRouteId = new Map();
  const stopSequenceByRouteId = new Map();
  const routes = [];

  for (const rawRoute of json.routes) {
    if (!isPlainObject(rawRoute) || typeof rawRoute.id !== 'string' || !rawRoute.id) continue;
    let routeSegments = rawRoute.segments;
    let polyIndex = buildPolylineIndex(routeSegments);
    if (!polyIndex.segments.length) continue;

    const stopIds = Array.isArray(rawRoute.stopIds)
      ? rawRoute.stopIds.filter((sid) => typeof sid === 'string' && stopsById.has(sid))
      : [];

    let reversedDirection = false;
    if (stopIds.length >= 2) {
      let inc = 0;
      let dec = 0;
      let prevDist = null;
      for (let i = 0; i < stopIds.length; i++) {
        const stop = stopsById.get(stopIds[i]);
        const d = projectPointGlobal(polyIndex, stop.x, stop.z).distance;
        if (prevDist !== null) {
          if (d > prevDist + 1) inc += 1;
          else if (d < prevDist - 1) dec += 1;
        }
        prevDist = d;
      }
      if (dec > inc) {
        reversedDirection = true;
        routeSegments = reversePolylineSegments(rawRoute.segments);
        polyIndex = buildPolylineIndex(routeSegments);
      }
    }

    const segCount = polyIndex.segments.length;
    const gaps = Array.isArray(rawRoute.gaps)
      ? Object.freeze(
        rawRoute.gaps
          .filter(isPlainObject)
          .map((g) => {
            if (!reversedDirection || !Number.isInteger(g.afterSegmentIndex)) {
              return Object.freeze({ ...g });
            }
            const flippedIdx = Math.max(0, Math.min(segCount - 1, segCount - 2 - g.afterSegmentIndex));
            return Object.freeze({
              ...g,
              afterSegmentIndex: flippedIdx,
              from: g.to ?? g.from,
              to: g.from ?? g.to,
            });
          })
          .sort((a, b) => (a.afterSegmentIndex ?? 0) - (b.afterSegmentIndex ?? 0)),
      )
      : Object.freeze([]);

    const headway = Object.freeze({
      peakMinutes: isFiniteNumber(rawRoute.headway?.peakMinutes) && rawRoute.headway.peakMinutes > 0
        ? rawRoute.headway.peakMinutes : 8,
      offPeakMinutes: isFiniteNumber(rawRoute.headway?.offPeakMinutes) && rawRoute.headway.offPeakMinutes > 0
        ? rawRoute.headway.offPeakMinutes : 12,
      firstBus: String(rawRoute.headway?.firstBus ?? '06:00'),
      lastBus: String(rawRoute.headway?.lastBus ?? '22:00'),
      source: String(rawRoute.headway?.source ?? 'authored-local'),
    });

    const route = Object.freeze({
      id: rawRoute.id,
      osmRelationId: Number.isSafeInteger(rawRoute.osmRelationId) ? rawRoute.osmRelationId : null,
      routeMasterId: Number.isSafeInteger(rawRoute.routeMasterId) ? rawRoute.routeMasterId : null,
      lineRef: String(rawRoute.lineRef ?? rawRoute.ref ?? rawRoute.id),
      name: String(rawRoute.name ?? rawRoute.id),
      from: String(rawRoute.from ?? ''),
      to: String(rawRoute.to ?? ''),
      operator: String(rawRoute.operator ?? ''),
      network: String(rawRoute.network ?? ''),
      colour: typeof rawRoute.colour === 'string' ? rawRoute.colour : '#18866b',
      colourSource: String(rawRoute.colourSource ?? 'authored-changsha-fleet'),
      playableNodeRatio: isFiniteNumber(rawRoute.playableNodeRatio) ? rawRoute.playableNodeRatio : 1,
      playableNodes: Number.isSafeInteger(rawRoute.playableNodes) ? rawRoute.playableNodes : 0,
      totalNodes: Number.isSafeInteger(rawRoute.totalNodes) ? rawRoute.totalNodes : 0,
      lengthMeters: isFiniteNumber(rawRoute.lengthMeters) ? rawRoute.lengthMeters : polyIndex.totalLength,
      segments: routeSegments,
      gaps,
      stopIds: Object.freeze(stopIds),
      headway,
    });

    routesById.set(route.id, route);
    polylineByRouteId.set(route.id, polyIndex);
    routes.push(route);

    const refKey = route.lineRef;
    if (!routesByRef.has(refKey)) routesByRef.set(refKey, []);
    routesByRef.get(refKey).push(route);

    const seq = [];
    let cursorDist = 0;
    const seenStopsOnRoute = new Set();
    for (let i = 0; i < stopIds.length; i++) {
      const sid = stopIds[i];
      const stop = stopsById.get(sid);
      const proj = projectPointOntoPolyline(polyIndex, stop.x, stop.z, cursorDist);
      cursorDist = Math.min(polyIndex.totalLength, proj.distance);
      seq.push(Object.freeze({ stop, stopId: sid, stopIndex: i, distanceMeters: cursorDist }));

      if (!seenStopsOnRoute.has(sid)) {
        seenStopsOnRoute.add(sid);
        if (!routesByStopId.has(sid)) routesByStopId.set(sid, []);
        routesByStopId.get(sid).push(route);
      }
    }
    stopSequenceByRouteId.set(route.id, Object.freeze(seq));
  }

  for (const list of routesByStopId.values()) {
    list.sort((a, b) => a.lineRef.localeCompare(b.lineRef, 'zh-CN', { numeric: true }) || a.id.localeCompare(b.id));
  }

  function getStop(stopId) {
    if (typeof stopId !== 'string' || !stopId) return null;
    return stopsById.get(stopId) ?? null;
  }

  function getRoute(routeId) {
    if (typeof routeId !== 'string' || !routeId) return null;
    return routesById.get(routeId) ?? null;
  }

  function getRoutesAtStop(stopId) {
    if (typeof stopId !== 'string' || !stopId) return [];
    const list = routesByStopId.get(stopId);
    return list ? [...list] : [];
  }

  function getLinesAtStop(stopId) {
    const atStop = getRoutesAtStop(stopId);
    const byRef = new Map();
    for (const route of atStop) {
      if (!byRef.has(route.lineRef)) {
        byRef.set(route.lineRef, {
          lineRef: route.lineRef,
          colour: route.colour,
          routeIds: [],
          directions: [],
        });
      }
      const entry = byRef.get(route.lineRef);
      entry.routeIds.push(route.id);
      if (route.to && !entry.directions.includes(route.to)) {
        entry.directions.push(route.to);
      }
    }
    return [...byRef.values()];
  }

  function getRoutesByRef(lineRef) {
    if (typeof lineRef !== 'string' && typeof lineRef !== 'number') return [];
    const list = routesByRef.get(String(lineRef).trim());
    return list ? [...list] : [];
  }

  function findStopsByName(keyword, options = {}) {
    if (typeof keyword !== 'string') return [];
    const q = keyword.trim();
    if (!q) return [];
    const rawLimit = isPlainObject(options) ? options.limit : 20;
    const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? rawLimit : 20;
    const matches = [];
    for (const stop of stops) {
      if (stop.name.includes(q)) {
        matches.push(stop);
        if (matches.length >= limit) break;
      }
    }
    return matches;
  }

  function findNearestStops(point, options = {}) {
    if (!isPlainObject(point) || !isFiniteNumber(point.x) || !isFiniteNumber(point.z)) return [];
    const opts = isPlainObject(options) ? options : {};
    const limit = Number.isInteger(opts.limit) && opts.limit > 0 ? opts.limit : 5;
    const maxDist = isFiniteNumber(opts.maxDistanceMeters) && opts.maxDistanceMeters >= 0
      ? opts.maxDistanceMeters : Infinity;

    const scored = [];
    for (const stop of stops) {
      const dist = Math.hypot(stop.x - point.x, stop.z - point.z);
      if (dist <= maxDist) scored.push({ stop, distanceMeters: dist });
    }
    scored.sort((a, b) => a.distanceMeters - b.distanceMeters || a.stop.id.localeCompare(b.stop.id));
    return scored.slice(0, limit);
  }

  function getRouteStops(routeId) {
    if (typeof routeId !== 'string' || !routeId) return [];
    const seq = stopSequenceByRouteId.get(routeId);
    return seq ? [...seq] : [];
  }

  function sampleRoutePosition(routeId, distanceMeters) {
    if (typeof routeId !== 'string' || !isFiniteNumber(distanceMeters)) return null;
    const index = polylineByRouteId.get(routeId);
    const route = routesById.get(routeId);
    if (!index || !route || !index.segments.length) return null;

    const total = index.totalLength;
    const clamped = Math.max(0, Math.min(total, distanceMeters));

    let segIdx = index.segments.length - 1;
    for (let i = 0; i < index.segments.length; i++) {
      if (clamped <= index.segments[i].endDistance + 1e-9) {
        segIdx = i;
        break;
      }
    }

    const seg = index.segments[segIdx];
    const localDist = Math.max(0, Math.min(seg.length, clamped - seg.startDistance));
    const pts = seg.points;
    const cum = seg.cumulative;

    let ptIdx = pts.length - 2;
    for (let i = 0; i < cum.length - 1; i++) {
      if (localDist <= cum[i + 1] + 1e-9) {
        ptIdx = i;
        break;
      }
    }

    const segSpan = cum[ptIdx + 1] - cum[ptIdx];
    const frac = segSpan > 1e-9 ? Math.max(0, Math.min(1, (localDist - cum[ptIdx]) / segSpan)) : 0;
    const [ax, az] = pts[ptIdx];
    const [bx, bz] = pts[ptIdx + 1];
    const x = ax + (bx - ax) * frac;
    const z = az + (bz - az) * frac;
    const yaw = yawBetween(ax, az, bx, bz);

    const gapAhead = route.gaps.find((g) => g.afterSegmentIndex === segIdx) ?? null;

    return {
      x,
      z,
      yaw,
      segmentIndex: segIdx,
      distanceMeters: clamped,
      totalLengthMeters: total,
      progress: total > 0 ? clamped / total : 1,
      atEnd: clamped >= total - 1e-6,
      gapAhead,
    };
  }

  function estimateNextBusMinutes(routeId, options = {}) {
    const route = getRoute(routeId);
    if (!route) return null;
    const opts = isPlainObject(options) ? options : {};
    const nowMs = isFiniteNumber(opts.nowMs) && opts.nowMs >= 0 ? opts.nowMs : 0;
    const stopIndex = Number.isInteger(opts.stopIndex) && opts.stopIndex >= 0 ? opts.stopIndex : 0;

    // Deterministic authored-local headway cycle (uses offPeakMinutes / peakMinutes).
    const hour = Math.floor((nowMs / 3_600_000) % 24);
    const isPeak = (hour >= 7 && hour < 10) || (hour >= 17 && hour < 20);
    const headwayMinutes = isPeak ? route.headway.peakMinutes : route.headway.offPeakMinutes;
    const phaseMinutes = ((hashString(route.id) % 97) / 97) * headwayMinutes + stopIndex * 1.4;
    const elapsedMinutes = nowMs / 60_000;
    const mod = ((elapsedMinutes + phaseMinutes) % headwayMinutes + headwayMinutes) % headwayMinutes;
    const remaining = headwayMinutes - mod;
    const minutes = Math.max(1, Math.ceil(remaining));

    return {
      routeId: route.id,
      lineRef: route.lineRef,
      minutes,
      remainingSeconds: Math.max(1, Math.round(remaining * 60)),
      imminent: remaining <= 1.2,
      headwayMinutes,
      text: `下一班约 ${minutes} 分钟`,
      source: route.headway.source || 'authored-local',
    };
  }

  return Object.freeze({
    schema: BUS_TRANSIT_SCHEMA,
    fares,
    meta: isPlainObject(json.meta) ? Object.freeze({ ...json.meta }) : Object.freeze({}),
    stops: Object.freeze(stops),
    routes: Object.freeze(routes),
    getStop,
    getRoute,
    getRoutesAtStop,
    getLinesAtStop,
    getRoutesByRef,
    findStopsByName,
    findNearestStops,
    getRouteStops,
    sampleRoutePosition,
    estimateNextBusMinutes,
  });
}
