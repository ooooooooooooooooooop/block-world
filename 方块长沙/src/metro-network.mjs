export const TRANSFER_MERGE_THRESHOLD_M = 500;
export const TRANSFER_MERGE_BASIS =
  'Merge stops with identical normalized Chinese station name within 500m horizontal world distance.';

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeStationName(name) {
  if (typeof name !== 'string') return '';
  return name
    .trim()
    .replace(/\uFF08/g, '(')
    .replace(/\uFF09/g, ')')
    .replace(/\s+/g, '');
}

function deepFreeze(obj) {
  if (obj === null || typeof obj !== 'object') return obj;
  Object.freeze(obj);
  for (const key of Object.keys(obj)) {
    const val = obj[key];
    if (val !== null && typeof val === 'object' && !Object.isFrozen(val)) {
      deepFreeze(val);
    }
  }
  return obj;
}

/**
 * Changsha Metro 1:1 integer-yuan tiered fare:
 * - <= 6 km: 2 yuan
 * - 6..16 km: +1 yuan per 5 km
 * - 16..30 km: +1 yuan per 7 km
 * - > 30 km: +1 yuan per 9 km
 * Returns null for invalid/non-finite/negative inputs.
 */
export function quoteMetroFare(meters) {
  if (typeof meters !== 'number' || !Number.isFinite(meters) || meters < 0) {
    return null;
  }
  const km = meters / 1000;
  if (km <= 6) return 2;
  if (km <= 16) return 2 + Math.ceil((km - 6) / 5);
  if (km <= 30) return 4 + Math.ceil((km - 16) / 7);
  return 6 + Math.ceil((km - 30) / 9);
}

function buildStationClusters(stops) {
  const byName = new Map();
  for (const stop of stops) {
    const key = normalizeStationName(stop.name);
    if (!key) {
      throw new TypeError(`Stop ${stop.id} has empty station name`);
    }
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(stop);
  }

  const clusters = [];
  for (const [normName, group] of byName.entries()) {
    const subgroups = [];
    for (const stop of group) {
      let placed = false;
      for (const sg of subgroups) {
        const rep = sg[0];
        const dist = Math.hypot(stop.x - rep.x, stop.z - rep.z);
        if (dist <= TRANSFER_MERGE_THRESHOLD_M) {
          sg.push(stop);
          placed = true;
          break;
        }
      }
      if (!placed) subgroups.push([stop]);
    }
    subgroups.forEach((sg, idx) => {
      const id = subgroups.length === 1
        ? `station:${normName}`
        : `station:${normName}#${idx + 1}`;
      clusters.push({ id, normName, stops: sg });
    });
  }
  return clusters;
}

export function loadMetroNetwork(json) {
  if (!isPlainObject(json)) {
    throw new TypeError('loadMetroNetwork requires a plain JSON object');
  }
  if (!Array.isArray(json.lines) || !Array.isArray(json.stops)) {
    throw new TypeError('loadMetroNetwork requires lines and stops arrays');
  }

  const stopMap = new Map();
  const stops = json.stops.map((s) => {
    if (!isPlainObject(s) || typeof s.id !== 'string' || !s.id ||
        typeof s.lineId !== 'string' || typeof s.name !== 'string' ||
        !Number.isFinite(s.x) || !Number.isFinite(s.z)) {
      throw new TypeError('Invalid stop record in metro network JSON');
    }
    const copy = {
      ...s,
      osmNodeIds: Array.isArray(s.osmNodeIds) ? [...s.osmNodeIds] : [],
    };
    stopMap.set(copy.id, copy);
    return copy;
  });

  const clusters = buildStationClusters(stops);
  const stopToStation = Object.create(null);
  const stationNodes = Object.create(null);
  const adjacency = Object.create(null);

  for (const cluster of clusters) {
    const cx = cluster.stops.reduce((acc, s) => acc + s.x, 0) / cluster.stops.length;
    const cz = cluster.stops.reduce((acc, s) => acc + s.z, 0) / cluster.stops.length;
    const lineIds = [...new Set(cluster.stops.map((s) => s.lineId))];
    const stopIds = cluster.stops.map((s) => s.id);
    const first = cluster.stops[0];
    const inPlayableChunk = cluster.stops.some((s) => Boolean(s.inPlayableChunk));

    stationNodes[cluster.id] = {
      id: cluster.id,
      name: first.name,
      nameEn: first.nameEn || first.name,
      x: Math.round(cx * 1000) / 1000,
      z: Math.round(cz * 1000) / 1000,
      chunkKey: first.chunkKey,
      inPlayableChunk,
      outOfBounds: !inPlayableChunk,
      stopIds,
      lineIds,
      isTransfer: lineIds.length > 1,
      mergeThresholdMeters: TRANSFER_MERGE_THRESHOLD_M,
      mergeBasis: TRANSFER_MERGE_BASIS,
    };
    adjacency[cluster.id] = [];
    for (const sid of stopIds) {
      stopToStation[sid] = cluster.id;
    }
  }

  const lines = json.lines.map((line) => {
    if (!isPlainObject(line) || typeof line.id !== 'string' || !Array.isArray(line.directions)) {
      throw new TypeError('Invalid line record in metro network JSON');
    }
    const directions = line.directions.map((dir) => {
      if (!isPlainObject(dir) || !Array.isArray(dir.stopIds) || !Array.isArray(dir.segmentMeters)) {
        throw new TypeError(`Invalid direction in line ${line.id}`);
      }
      if (dir.stopIds.length > 0 && dir.segmentMeters.length !== dir.stopIds.length - 1) {
        throw new RangeError(`Direction ${dir.id} segmentMeters length mismatch`);
      }
      const segMethods = Array.isArray(dir.segmentDistanceMethods)
        ? [...dir.segmentDistanceMethods]
        : null;
      const fallbackDirMethod = typeof dir.distanceMethod === 'string'
        ? dir.distanceMethod
        : 'track-polyline';
      for (let i = 0; i < dir.stopIds.length - 1; i++) {
        const fromStopId = dir.stopIds[i];
        const toStopId = dir.stopIds[i + 1];
        const fromStation = stopToStation[fromStopId];
        const toStation = stopToStation[toStopId];
        const meters = dir.segmentMeters[i];
        if (!fromStation || !toStation || !Number.isFinite(meters) || meters < 0) {
          throw new RangeError(`Invalid segment in direction ${dir.id} at index ${i}`);
        }
        const distanceMethod = segMethods?.[i] ?? fallbackDirMethod;
        adjacency[fromStation].push({
          to: toStation,
          meters,
          distanceMethod,
          lineId: line.id,
          directionId: dir.id,
          fromStopId,
          toStopId,
        });
      }
      return {
        ...dir,
        stopIds: [...dir.stopIds],
        segmentMeters: [...dir.segmentMeters],
        ...(segMethods ? { segmentDistanceMethods: segMethods } : {}),
        distanceMethod: fallbackDirMethod,
      };
    });

    return {
      ...line,
      stopIds: Array.isArray(line.stopIds) ? [...line.stopIds] : [],
      directions,
    };
  });

  const stationGraph = {
    mergeThresholdMeters: TRANSFER_MERGE_THRESHOLD_M,
    mergeBasis: TRANSFER_MERGE_BASIS,
    nodes: stationNodes,
    edges: adjacency,
    stopToStation,
  };

  function resolveStationId(id) {
    if (typeof id !== 'string' || !id) return null;
    if (Object.hasOwn(stationNodes, id)) return id;
    if (Object.hasOwn(stopToStation, id)) return stopToStation[id];
    return null;
  }

  function shortestPath(fromId, toId) {
    const start = resolveStationId(fromId);
    const goal = resolveStationId(toId);
    if (!start || !goal) return null;
    if (start === goal) {
      return {
        fromStationId: start,
        toStationId: goal,
        meters: 0,
        stationIds: [start],
        edges: [],
      };
    }

    const dist = new Map([[start, 0]]);
    const prev = new Map();
    const visited = new Set();
    const queue = [{ id: start, d: 0 }];

    while (queue.length > 0) {
      let bestIdx = 0;
      for (let i = 1; i < queue.length; i++) {
        if (queue[i].d < queue[bestIdx].d) bestIdx = i;
      }
      const current = queue.splice(bestIdx, 1)[0];
      if (visited.has(current.id)) continue;
      visited.add(current.id);
      if (current.id === goal) break;

      for (const edge of adjacency[current.id]) {
        if (visited.has(edge.to)) continue;
        const alt = current.d + edge.meters;
        const prevBest = dist.get(edge.to);
        if (prevBest === undefined || alt < prevBest) {
          dist.set(edge.to, alt);
          prev.set(edge.to, { from: current.id, edge });
          queue.push({ id: edge.to, d: alt });
        }
      }
    }

    const total = dist.get(goal);
    if (total === undefined) return null;

    const stationIds = [];
    const edges = [];
    let cursor = goal;
    while (cursor !== start) {
      stationIds.push(cursor);
      const step = prev.get(cursor);
      edges.push(step.edge);
      cursor = step.from;
    }
    stationIds.push(start);
    stationIds.reverse();
    edges.reverse();

    return {
      fromStationId: start,
      toStationId: goal,
      meters: Math.round(total * 100) / 100,
      stationIds,
      edges,
    };
  }

  function shortestPathMeters(fromId, toId) {
    const res = shortestPath(fromId, toId);
    return res ? res.meters : null;
  }

  const network = {
    schemaVersion: json.schemaVersion ?? 'changsha-transit/v1',
    fares: json.fares ? { ...json.fares } : undefined,
    stops,
    lines,
    stationGraph,
    shortestPath,
    shortestPathMeters,
    quoteMetroFare,
  };

  return deepFreeze(network);
}
