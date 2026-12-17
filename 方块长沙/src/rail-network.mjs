/**
 * Changsha rail network loader, route/fare query, and deterministic ambient HSR/intercity scheduler.
 * Schema: changsha-transit/v1.
 * Zero PointLight, 0 rAF, strict defensive input handling.
 */

const VALID_SERVICES = new Set(['intercity', 'high-speed', 'conventional']);
const DEFAULT_SEED = 20261217;

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNum(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function cleanString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function buildArcLengths(polyline) {
  const cumulative = [0];
  let total = 0;
  for (let i = 1; i < polyline.length; i++) {
    const dx = polyline[i][0] - polyline[i - 1][0];
    const dz = polyline[i][1] - polyline[i - 1][1];
    total += Math.hypot(dx, dz);
    cumulative.push(total);
  }
  return { cumulative, total };
}

function samplePolyline(polyline, cumulative, totalLength, distanceMeters, direction = 1, baseY = 0) {
  if (!Array.isArray(polyline) || polyline.length < 2 || !isFiniteNum(distanceMeters)) return null;
  const dir = direction < 0 ? -1 : 1;
  const clamped = Math.max(0, Math.min(totalLength, distanceMeters));
  const target = dir === 1 ? clamped : Math.max(0, totalLength - clamped);

  let lo = 0;
  let hi = cumulative.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (cumulative[mid] <= target) lo = mid;
    else hi = mid;
  }

  const segStart = cumulative[lo];
  const segEnd = cumulative[lo + 1];
  const segLen = Math.max(1e-6, segEnd - segStart);
  const t = Math.max(0, Math.min(1, (target - segStart) / segLen));

  const ax = polyline[lo][0];
  const az = polyline[lo][1];
  const bx = polyline[lo + 1][0];
  const bz = polyline[lo + 1][1];
  const x = ax + (bx - ax) * t;
  const z = az + (bz - az) * t;

  let dx = (bx - ax) * dir;
  let dz = (bz - az) * dir;
  const dLen = Math.hypot(dx, dz);
  if (dLen > 1e-6) {
    dx /= dLen;
    dz /= dLen;
  } else {
    dx = 0;
    dz = 1;
  }
  const yaw = Math.atan2(dx, dz);
  const y = isFiniteNum(baseY) ? baseY : 0;

  return {
    x,
    y,
    z,
    yaw,
    pitch: 0,
    tangentX: dx,
    tangentZ: dz,
    distanceMeters: clamped,
    progress: totalLength > 0 ? clamped / totalLength : 0,
    segmentIndex: lo,
  };
}

function extractSubPolyline(polyline, cumulative, startDist, endDist) {
  if (!Array.isArray(polyline) || polyline.length < 2) return [];
  const total = cumulative[cumulative.length - 1] || 0;
  const forward = endDist >= startDist;
  const d0 = Math.max(0, Math.min(total, Math.min(startDist, endDist)));
  const d1 = Math.max(0, Math.min(total, Math.max(startDist, endDist)));

  const startPose = samplePolyline(polyline, cumulative, total, d0, 1, 0);
  const endPose = samplePolyline(polyline, cumulative, total, d1, 1, 0);
  if (!startPose || !endPose) return [];

  const pts = [[startPose.x, startPose.z]];
  for (let i = 1; i < polyline.length - 1; i++) {
    if (cumulative[i] > d0 + 1e-3 && cumulative[i] < d1 - 1e-3) {
      pts.push([polyline[i][0], polyline[i][1]]);
    }
  }
  pts.push([endPose.x, endPose.z]);
  return forward ? pts : pts.reverse();
}

function createEmptyInvalidNetwork(code) {
  const empty = Object.freeze([]);
  return Object.freeze({
    ok: false,
    valid: false,
    code,
    schema: null,
    origin: null,
    bounds: null,
    source: null,
    farePolicy: null,
    stations: empty,
    lines: empty,
    viaductSegments: empty,
    outOfBoundsExits: empty,
    getStation: () => null,
    getLine: () => null,
    getLinesByService: () => [],
    isOutOfBoundsDestination: () => false,
    sampleLinePose: () => null,
    findIntercityRoute: () => ({ ok: false, code: 'invalid-rail-network' }),
    quoteFare: () => ({ ok: false, code: 'invalid-rail-network', verified: false, sellable: false }),
  });
}

export function loadRailNetwork(json) {
  if (!isRecord(json)) return createEmptyInvalidNetwork('invalid-rail-network');
  if (json.schema !== 'changsha-transit/v1' || json.kind !== 'rail') {
    return createEmptyInvalidNetwork('unsupported-schema');
  }
  if (!Array.isArray(json.stations) || !Array.isArray(json.lines)) {
    return createEmptyInvalidNetwork('missing-collections');
  }

  const stations = [];
  const stationById = new Map();
  const stationByName = new Map();

  for (const raw of json.stations) {
    if (!isRecord(raw)) continue;
    const id = cleanString(raw.id);
    const name = cleanString(raw.name);
    const pos = raw.position;
    if (!id || !name || !isRecord(pos) || !isFiniteNum(pos.x) || !isFiniteNum(pos.z)) continue;
    const services = Array.isArray(raw.services)
      ? raw.services.filter(s => VALID_SERVICES.has(s))
      : [];
    const station = Object.freeze({
      id,
      osmId: Number.isSafeInteger(raw.osmId) ? raw.osmId : null,
      name,
      nameEn: cleanString(raw.nameEn),
      railway: cleanString(raw.railway) || 'station',
      services: Object.freeze(services),
      lineIds: Object.freeze(Array.isArray(raw.lineIds) ? raw.lineIds.filter(x => typeof x === 'string') : []),
      inBounds: raw.inBounds !== false,
      position: Object.freeze({ x: pos.x, z: pos.z }),
      geo: isRecord(raw.geo) && isFiniteNum(raw.geo.lon) && isFiniteNum(raw.geo.lat)
        ? Object.freeze({ lon: raw.geo.lon, lat: raw.geo.lat })
        : null,
      operator: cleanString(raw.operator),
      network: cleanString(raw.network),
    });
    stations.push(station);
    stationById.set(id, station);
    if (!stationByName.has(name)) stationByName.set(name, station);
  }

  const lines = [];
  const lineById = new Map();
  const lineByName = new Map();
  const lineGeom = new Map();
  const outOfBoundsExits = [];
  const remoteTerminals = new Set();

  for (const raw of json.lines) {
    if (!isRecord(raw)) continue;
    const id = cleanString(raw.id);
    const name = cleanString(raw.name);
    const service = VALID_SERVICES.has(raw.service) ? raw.service : null;
    if (!id || !name || !service || !Array.isArray(raw.polyline) || raw.polyline.length < 2) continue;

    const poly = [];
    for (const pt of raw.polyline) {
      if (Array.isArray(pt) && pt.length >= 2 && isFiniteNum(pt[0]) && isFiniteNum(pt[1])) {
        poly.push(Object.freeze([pt[0], pt[1]]));
      }
    }
    if (poly.length < 2) continue;
    const { cumulative, total } = buildArcLengths(poly);

    const stops = [];
    if (Array.isArray(raw.stops)) {
      for (const st of raw.stops) {
        if (!isRecord(st)) continue;
        const stationId = cleanString(st.stationId);
        const sname = cleanString(st.name);
        if (!stationId || !sname || !isFiniteNum(st.distanceMeters)) continue;
        stops.push(Object.freeze({
          stationId,
          osmId: Number.isSafeInteger(st.osmId) ? st.osmId : null,
          name: sname,
          distanceMeters: Math.max(0, Math.min(total, st.distanceMeters)),
          snapDistanceMeters: isFiniteNum(st.snapDistanceMeters) ? st.snapDistanceMeters : 0,
          inBounds: st.inBounds !== false,
        }));
      }
      stops.sort((a, b) => a.distanceMeters - b.distanceMeters);
    }

    const exits = [];
    if (Array.isArray(raw.outOfBounds)) {
      for (const ex of raw.outOfBounds) {
        if (!isRecord(ex) || !isRecord(ex.exitPoint)) continue;
        if (!isFiniteNum(ex.exitPoint.x) || !isFiniteNum(ex.exitPoint.z)) continue;
        const remoteTerminal = cleanString(ex.remoteTerminal);
        const entry = Object.freeze({
          lineId: id,
          lineName: name,
          service,
          edge: cleanString(ex.edge) || 'unknown',
          exitPoint: Object.freeze({
            x: ex.exitPoint.x,
            z: ex.exitPoint.z,
            lon: isFiniteNum(ex.exitPoint.lon) ? ex.exitPoint.lon : null,
            lat: isFiniteNum(ex.exitPoint.lat) ? ex.exitPoint.lat : null,
          }),
          remoteTerminal,
          direction: ex.direction === 'inbound' ? 'inbound' : 'outbound',
          sellable: false,
          ambientOnly: true,
        });
        exits.push(entry);
        outOfBoundsExits.push(entry);
        if (remoteTerminal) remoteTerminals.add(remoteTerminal);
      }
    }

    const line = Object.freeze({
      id,
      osmRelationId: Number.isSafeInteger(raw.osmRelationId) ? raw.osmRelationId : null,
      name,
      nameEn: cleanString(raw.nameEn),
      service,
      from: cleanString(raw.from),
      to: cleanString(raw.to),
      operator: cleanString(raw.operator),
      maxSpeedKmh: isFiniteNum(raw.maxSpeedKmh) && raw.maxSpeedKmh > 0 ? raw.maxSpeedKmh : (service === 'high-speed' ? 300 : service === 'intercity' ? 160 : 120),
      lengthMeters: total,
      sellable: service === 'intercity' && raw.sellable !== false,
      stops: Object.freeze(stops),
      outOfBounds: Object.freeze(exits),
      polyline: Object.freeze(poly),
    });

    lines.push(line);
    lineById.set(id, line);
    if (!lineByName.has(name)) lineByName.set(name, line);
    lineGeom.set(id, { polyline: poly, cumulative, total });
  }

  const viaductSegments = [];
  if (Array.isArray(json.viaductSegments)) {
    for (const seg of json.viaductSegments) {
      if (!isRecord(seg) || !Array.isArray(seg.points) || seg.points.length < 2) continue;
      const pts = [];
      for (const p of seg.points) {
        if (Array.isArray(p) && p.length >= 2 && isFiniteNum(p[0]) && isFiniteNum(p[1])) {
          pts.push(Object.freeze([p[0], p[1]]));
        }
      }
      if (pts.length < 2) continue;
      viaductSegments.push(Object.freeze({
        id: cleanString(seg.id),
        lineId: cleanString(seg.lineId),
        lineName: cleanString(seg.lineName),
        service: VALID_SERVICES.has(seg.service) ? seg.service : 'conventional',
        osmWayId: Number.isSafeInteger(seg.osmWayId) ? seg.osmWayId : null,
        lengthMeters: isFiniteNum(seg.lengthMeters) ? seg.lengthMeters : buildArcLengths(pts).total,
        points: Object.freeze(pts),
      }));
    }
  }

  const farePolicy = isRecord(json.farePolicy) ? json.farePolicy : {
    currency: 'CNY',
    intercity: { verified: false, reason: 'fare-unverified' },
    highSpeed: { sellable: false, ambientOnly: true, reason: 'out-of-bounds-ambient-only' },
  };

  function getStation(idOrName) {
    const key = cleanString(idOrName);
    if (!key) return null;
    return stationById.get(key) || stationByName.get(key) || null;
  }

  function getLine(idOrName) {
    const key = cleanString(idOrName);
    if (!key) return null;
    return lineById.get(key) || lineByName.get(key) || null;
  }

  function getLinesByService(service) {
    if (!VALID_SERVICES.has(service)) return [];
    return lines.filter(ln => ln.service === service);
  }

  function isOutOfBoundsDestination(target) {
    const key = cleanString(target);
    if (!key) return false;
    return remoteTerminals.has(key);
  }

  function sampleLinePose(lineId, distanceMeters, direction = 1, baseElevationY = 0) {
    const line = getLine(lineId);
    if (!line || !isFiniteNum(distanceMeters)) return null;
    const geom = lineGeom.get(line.id);
    if (!geom) return null;
    return samplePolyline(geom.polyline, geom.cumulative, geom.total, distanceMeters, direction, baseElevationY);
  }

  function buildSingleLineSlice(line, fromStop, toStop) {
    const geom = lineGeom.get(line.id);
    const forward = toStop.distanceMeters >= fromStop.distanceMeters;
    const minD = Math.min(fromStop.distanceMeters, toStop.distanceMeters);
    const maxD = Math.max(fromStop.distanceMeters, toStop.distanceMeters);
    const rawStops = line.stops.filter(s => s.distanceMeters >= minD - 1e-3 && s.distanceMeters <= maxD + 1e-3);
    const orderedStops = forward ? rawStops : [...rawStops].reverse();
    const poly = extractSubPolyline(geom.polyline, geom.cumulative, fromStop.distanceMeters, toStop.distanceMeters);
    const { cumulative, total } = buildArcLengths(poly);

    const routeStops = orderedStops.map((s, idx) => {
      const distAlong = idx === 0
        ? 0
        : idx === orderedStops.length - 1
          ? total
          : Math.min(total, Math.abs(s.distanceMeters - fromStop.distanceMeters));
      const stationObj = getStation(s.stationId);
      return Object.freeze({
        stationId: s.stationId,
        name: s.name,
        lineId: line.id,
        distanceMeters: distAlong,
        position: stationObj ? stationObj.position : null,
      });
    });

    return {
      ok: true,
      code: 'ok',
      service: 'intercity',
      lineId: line.id,
      lineIds: Object.freeze([line.id]),
      lineName: line.name,
      direction: forward ? 1 : -1,
      fromStation: getStation(fromStop.stationId),
      toStation: getStation(toStop.stationId),
      transferStation: null,
      stops: Object.freeze(routeStops),
      distanceMeters: total,
      polyline: Object.freeze(poly.map(p => Object.freeze(p))),
      cumulative: Object.freeze(cumulative),
      maxSpeedKmh: line.maxSpeedKmh,
    };
  }

  function findIntercityRoute(fromIdOrName, toIdOrName, options = {}) {
    const fromKey = cleanString(fromIdOrName);
    const toKey = cleanString(toIdOrName);
    if (!fromKey || !toKey) return { ok: false, code: 'invalid-station' };
    if (isOutOfBoundsDestination(fromKey) || isOutOfBoundsDestination(toKey)) {
      return { ok: false, code: 'out-of-bounds-not-sellable', sellable: false, ambientOnly: true };
    }
    const fromStation = getStation(fromKey);
    const toStation = getStation(toKey);
    if (!fromStation || !toStation) return { ok: false, code: 'unknown-station' };
    if (fromStation.id === toStation.id) return { ok: false, code: 'same-station' };
    if (!fromStation.services.includes('intercity') || !toStation.services.includes('intercity')) {
      return { ok: false, code: 'service-not-sellable', sellable: false };
    }

    const preferredLineId = isRecord(options) ? cleanString(options.lineId) : '';
    const intercityLines = getLinesByService('intercity');
    const orderedLines = preferredLineId
      ? [...intercityLines].sort((a, b) => (a.id === preferredLineId ? -1 : b.id === preferredLineId ? 1 : 0))
      : intercityLines;

    // 1. Direct single-line intercity route
    for (const line of orderedLines) {
      const sFrom = line.stops.find(s => s.stationId === fromStation.id);
      const sTo = line.stops.find(s => s.stationId === toStation.id);
      if (sFrom && sTo) {
        return Object.freeze(buildSingleLineSlice(line, sFrom, sTo));
      }
    }

    // 2. Single-transfer intercity route via shared hub (e.g. 长沙站)
    for (const lineA of orderedLines) {
      const sFrom = lineA.stops.find(s => s.stationId === fromStation.id);
      if (!sFrom) continue;
      for (const lineB of orderedLines) {
        if (lineB.id === lineA.id) continue;
        const sTo = lineB.stops.find(s => s.stationId === toStation.id);
        if (!sTo) continue;
        for (const hubA of lineA.stops) {
          const hubB = lineB.stops.find(s => s.stationId === hubA.stationId);
          if (!hubB) continue;
          const legA = buildSingleLineSlice(lineA, sFrom, hubA);
          const legB = buildSingleLineSlice(lineB, hubB, sTo);
          const mergedPoly = [...legA.polyline, ...legB.polyline.slice(1)];
          const { cumulative, total } = buildArcLengths(mergedPoly);
          const mergedStops = [
            ...legA.stops,
            ...legB.stops.slice(1).map(st => Object.freeze({
              ...st,
              distanceMeters: legA.distanceMeters + st.distanceMeters,
            })),
          ];
          return Object.freeze({
            ok: true,
            code: 'ok',
            service: 'intercity',
            lineId: lineA.id,
            lineIds: Object.freeze([lineA.id, lineB.id]),
            lineName: `${lineA.name} → ${lineB.name}`,
            direction: legA.direction,
            fromStation,
            toStation,
            transferStation: getStation(hubA.stationId),
            stops: Object.freeze(mergedStops),
            distanceMeters: total,
            polyline: Object.freeze(mergedPoly),
            cumulative: Object.freeze(cumulative),
            maxSpeedKmh: Math.min(lineA.maxSpeedKmh, lineB.maxSpeedKmh),
          });
        }
      }
    }

    return { ok: false, code: 'route-not-found' };
  }

  function quoteFare(fromIdOrName, toIdOrName, options = {}) {
    const opts = isRecord(options) ? options : {};
    const route = findIntercityRoute(fromIdOrName, toIdOrName, opts);
    if (!route.ok) {
      return Object.freeze({
        ok: false,
        code: route.code,
        verified: false,
        sellable: false,
        currency: 'CNY',
        amount: null,
        distanceKm: null,
      });
    }

    const distanceKm = Math.round((route.distanceMeters / 1000) * 100) / 100;
    const fareTable = isRecord(opts.fareTable) ? opts.fareTable : null;
    const policyVerified = Boolean(farePolicy?.intercity?.verified === true);

    if (fareTable && fareTable.verified === true) {
      let amount = null;
      const pairKey1 = `${route.fromStation.name}->${route.toStation.name}`;
      const pairKey2 = `${route.toStation.name}->${route.fromStation.name}`;
      const idKey1 = `${route.fromStation.id}->${route.toStation.id}`;
      const idKey2 = `${route.toStation.id}->${route.fromStation.id}`;
      if (isRecord(fareTable.pairs)) {
        const direct = fareTable.pairs[pairKey1] ?? fareTable.pairs[pairKey2] ?? fareTable.pairs[idKey1] ?? fareTable.pairs[idKey2];
        if (isFiniteNum(direct) && direct >= 0) amount = Math.round(direct);
      }
      if (amount === null && typeof fareTable.quote === 'function') {
        const computed = fareTable.quote({ fromStation: route.fromStation, toStation: route.toStation, distanceKm, route });
        if (isFiniteNum(computed) && computed >= 0) amount = Math.round(computed);
      }
      if (amount !== null) {
        return Object.freeze({
          ok: true,
          code: 'ok',
          verified: true,
          sellable: true,
          currency: 'CNY',
          amount,
          distanceKm,
          route,
        });
      }
    }

    if (!policyVerified) {
      return Object.freeze({
        ok: false,
        code: 'fare-unverified',
        verified: false,
        sellable: false,
        currency: 'CNY',
        amount: null,
        distanceKm,
        route,
      });
    }

    return Object.freeze({
      ok: false,
      code: 'fare-unverified',
      verified: false,
      sellable: false,
      currency: 'CNY',
      amount: null,
      distanceKm,
      route,
    });
  }

  return Object.freeze({
    ok: true,
    valid: true,
    code: 'ok',
    schema: json.schema,
    origin: isRecord(json.origin) ? Object.freeze({ ...json.origin }) : null,
    bounds: isRecord(json.bounds) ? Object.freeze({ ...json.bounds }) : null,
    source: isRecord(json.source) ? Object.freeze({ ...json.source }) : null,
    farePolicy: Object.freeze({ ...farePolicy }),
    stations: Object.freeze(stations),
    lines: Object.freeze(lines),
    viaductSegments: Object.freeze(viaductSegments),
    outOfBoundsExits: Object.freeze(outOfBoundsExits),
    getStation,
    getLine,
    getLinesByService,
    isOutOfBoundsDestination,
    sampleLinePose,
    findIntercityRoute,
    quoteFare,
  });
}

function createMulberry32(seed) {
  let state = (seed >>> 0) || DEFAULT_SEED;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalizeClockHour(clockHour) {
  if (!isFiniteNum(clockHour)) return 12;
  const mod = clockHour % 24;
  return mod < 0 ? mod + 24 : mod;
}

function serviceTemplate(service) {
  if (service === 'high-speed') {
    return {
      prefix: 'G',
      cruiseKmh: 260,
      headwaySec: 360,
      dwellSec: 45,
      carCount: 8,
      liveryVariant: 'fuxing-silver-red',
      minSlots: 2,
      maxSlots: 4,
      elevationOffset: 10.5,
    };
  }
  if (service === 'intercity') {
    return {
      prefix: 'C',
      cruiseKmh: 140,
      headwaySec: 600,
      dwellSec: 25,
      carCount: 8,
      liveryVariant: 'intercity-white-blue',
      minSlots: 2,
      maxSlots: 3,
      elevationOffset: 9.0,
    };
  }
  return {
    prefix: 'K',
    cruiseKmh: 95,
    headwaySec: 900,
    dwellSec: 50,
    carCount: 10,
    liveryVariant: 'conventional-green',
    minSlots: 1,
    maxSlots: 2,
    elevationOffset: 0.5,
  };
}

export function createRailAmbientScheduler(options = {}) {
  const opts = isRecord(options) ? options : {};
  const network = isRecord(opts.network) && opts.network.valid === true ? opts.network : null;
  const seed = isFiniteNum(opts.seed) ? Math.floor(opts.seed) : DEFAULT_SEED;
  const baseElevationY = isFiniteNum(opts.baseElevationY) ? opts.baseElevationY : 0;

  const rng = createMulberry32(seed);
  const slots = [];

  if (network) {
    // Select substantive corridors (>= 5 km) for ambient train circulation
    const eligibleLines = network.lines.filter(ln => ln.lengthMeters >= 5000);
    let seq = 1;
    for (const line of eligibleLines) {
      const tpl = serviceTemplate(line.service);
      const spanRatio = Math.min(1, line.lengthMeters / 30000);
      const count = Math.max(tpl.minSlots, Math.min(tpl.maxSlots, Math.round(tpl.minSlots + spanRatio * (tpl.maxSlots - tpl.minSlots))));
      const speedMps = (tpl.cruiseKmh * 1000) / 3600;
      const runSec = Math.max(60, line.lengthMeters / speedMps);
      const stopDwellTotal = line.stops.length > 0 ? tpl.dwellSec : 0;
      const cycleSec = runSec + stopDwellTotal + 60;

      for (let i = 0; i < count; i++) {
        const direction = i % 2 === 0 ? 1 : -1;
        const phaseOffset = ((i / count) + rng() * 0.12) * cycleSec;
        const trainNumber = `${tpl.prefix}${String(100 + seq * 7).padStart(3, '0')}`;
        seq += 1;

        const fromTerminal = direction === 1
          ? (line.from || (line.stops[0]?.name ?? line.name))
          : (line.to || (line.stops[line.stops.length - 1]?.name ?? line.name));
        const toTerminal = direction === 1
          ? (line.to || (line.stops[line.stops.length - 1]?.name ?? line.name))
          : (line.from || (line.stops[0]?.name ?? line.name));

        const hubStop = line.stops.length > 0 ? line.stops[Math.floor(line.stops.length / 2)] : null;
        const hubDist = hubStop
          ? (direction === 1 ? hubStop.distanceMeters : Math.max(0, line.lengthMeters - hubStop.distanceMeters))
          : null;

        slots.push(Object.freeze({
          trainId: `${trainNumber}-${line.service}`,
          trainNumber,
          lineId: line.id,
          lineName: line.name,
          service: line.service,
          scheduleSource: 'authored-local',
          direction,
          fromTerminal,
          toTerminal,
          carCount: tpl.carCount,
          liveryVariant: tpl.liveryVariant,
          cruiseKmh: tpl.cruiseKmh,
          speedMps,
          runSec,
          dwellSec: stopDwellTotal,
          cycleSec,
          phaseOffset,
          hubDist,
          hubName: hubStop ? hubStop.name : null,
          elevationY: baseElevationY + tpl.elevationOffset,
          nightActive: line.service === 'conventional' && i === 0,
        }));
      }
    }
  }

  let elapsedSec = 0;

  function update(dt, clockHour = 12) {
    if (!network || slots.length === 0) return [];
    const safeDt = isFiniteNum(dt) && dt >= 0 ? Math.min(dt, 3600) : 0;
    const hour = normalizeClockHour(clockHour);
    elapsedSec += safeDt;

    const isNightWindow = hour < 5.5 || hour >= 23.5;
    const isDuskOrNight = hour < 6.5 || hour >= 18.5;
    const simTime = hour * 3600 + elapsedSec;
    const poses = [];

    for (const slot of slots) {
      if (isNightWindow && !slot.nightActive) continue;

      const tInCycle = ((simTime + slot.phaseOffset) % slot.cycleSec + slot.cycleSec) % slot.cycleSec;
      if (tInCycle > slot.runSec + slot.dwellSec) continue;

      let distanceMeters = 0;
      let state = 'running';
      let speedKmh = slot.cruiseKmh;

      if (slot.hubDist !== null && slot.dwellSec > 0) {
        const tToHub = slot.hubDist / slot.speedMps;
        if (tInCycle < tToHub) {
          distanceMeters = tInCycle * slot.speedMps;
        } else if (tInCycle <= tToHub + slot.dwellSec) {
          distanceMeters = slot.hubDist;
          state = 'dwelling';
          speedKmh = 0;
        } else {
          distanceMeters = (tInCycle - slot.dwellSec) * slot.speedMps;
        }
      } else {
        distanceMeters = tInCycle * slot.speedMps;
      }

      const pose = network.sampleLinePose(slot.lineId, distanceMeters, slot.direction, slot.elevationY);
      if (!pose) continue;

      poses.push(Object.freeze({
        trainId: slot.trainId,
        trainNumber: slot.trainNumber,
        lineId: slot.lineId,
        lineName: slot.lineName,
        service: slot.service,
        scheduleSource: 'authored-local',
        direction: slot.direction,
        fromTerminal: slot.fromTerminal,
        toTerminal: slot.toTerminal,
        x: pose.x,
        y: pose.y,
        z: pose.z,
        yaw: pose.yaw,
        pitch: pose.pitch,
        progress: pose.progress,
        distanceMeters: pose.distanceMeters,
        speedKmh,
        carCount: slot.carCount,
        liveryVariant: slot.liveryVariant,
        state,
        headlightsOn: true,
        cabinLightsOn: isDuskOrNight,
      }));
    }

    return poses;
  }

  function reset() {
    elapsedSec = 0;
  }

  function getScheduleSummary() {
    return Object.freeze({
      seed,
      scheduleSource: 'authored-local',
      totalSlots: slots.length,
      byService: Object.freeze({
        'high-speed': slots.filter(s => s.service === 'high-speed').length,
        intercity: slots.filter(s => s.service === 'intercity').length,
        conventional: slots.filter(s => s.service === 'conventional').length,
      }),
    });
  }

  return Object.freeze({
    seed,
    scheduleSource: 'authored-local',
    update,
    reset,
    getScheduleSummary,
  });
}
