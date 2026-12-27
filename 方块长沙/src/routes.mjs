const pointOf = (node) => ({ x: node.x, y: node.y, z: node.z, ...(node.spaceId?{spaceId:node.spaceId,level:node.level}:{}), ...(node.network?{network:node.network}:{}) });
const horizontalDistance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const finiteY = (p) => p && p.y != null && Number.isFinite(Number(p.y));
const CELL_SIZE = 128;
const EDGE_SAMPLE_STEP = CELL_SIZE / 2;

function cellKey(ix, iz) { return `${ix}_${iz}`; }

function addEdgeToGrid(grid, edge) {
  const dx = edge.to.x - edge.from.x, dz = edge.to.z - edge.from.z;
  const length = Math.hypot(dx, dz);
  const steps = Math.max(1, Math.ceil(length / EDGE_SAMPLE_STEP));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const ix = Math.floor((edge.from.x + dx * t) / CELL_SIZE);
    const iz = Math.floor((edge.from.z + dz * t) / CELL_SIZE);
    const key = cellKey(ix, iz);
    let bucket = grid.get(key);
    if (!bucket) grid.set(key, bucket = new Set());
    bucket.add(edge);
  }
}

function nearbyEdges(grid, position, radius) {
  const ix = Math.floor(position.x / CELL_SIZE), iz = Math.floor(position.z / CELL_SIZE);
  // Edge sampling is at most 64m apart. The extra cell covers that gap.
  const range = Math.ceil((radius + EDGE_SAMPLE_STEP) / CELL_SIZE);
  const found = new Set();
  for (let x = ix - range; x <= ix + range; x++) {
    for (let z = iz - range; z <= iz + range; z++) {
      for (const edge of grid.get(cellKey(x, z)) ?? []) found.add(edge);
    }
  }
  return found;
}

function projectToEdge(position, edge) {
  const useY = finiteY(position);
  const px = Number(position.x), pz = Number(position.z);
  const py = useY ? Number(position.y) : 0;
  const ax = edge.from.x, az = edge.from.z;
  const ay = useY ? edge.from.y : 0;
  const dx = edge.to.x - ax, dz = edge.to.z - az;
  const dy = useY ? edge.to.y - ay : 0;
  const denominator = dx * dx + dy * dy + dz * dz;
  const t = denominator > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy + (pz - az) * dz) / denominator)) : 0;
  const point = {
    x: ax + dx * t,
    y: edge.from.y + (edge.to.y - edge.from.y) * t,
    z: az + dz * t,
    ...(edge.network?{network:edge.network}:{}),
    ...(edge.network==='local'?{spaceId:edge.from.spaceId,level:edge.from.level===edge.to.level?edge.from.level:undefined}:{}),
  };
  const horizontal = horizontalDistance(position, point);
  const vertical = useY ? Math.abs(py - point.y) : 0;
  return { edge, t, point, horizontalDistance: horizontal, verticalDistance: vertical, distance: Math.hypot(horizontal, vertical) };
}

function nearestEdge(grid, position, radius) {
  let best = null;
  for (const edge of nearbyEdges(grid, position, radius)) {
    const candidate = projectToEdge(position, edge);
    if (!best || candidate.distance < best.distance || (candidate.distance === best.distance && edge.id < best.edge.id)) best = candidate;
  }
  return best;
}

export function routeProjections(graph, position, radius=graph.snapRadius??150,{horizontal=false}={}) {
  const grid=graph.edgeGrid;
  return [...nearbyEdges(grid, position, radius)]
    .map((edge) => projectToEdge(horizontal?{x:position.x,z:position.z}:position, edge))
    .filter((candidate) => candidate.horizontalDistance <= radius)
    .sort((a, b) => a.horizontalDistance - b.horizontalDistance || a.verticalDistance - b.verticalDistance || a.edge.id - b.edge.id);
}

class MinHeap {
  ids = [];
  costs = [];
  push(id, cost) {
    const { ids, costs } = this;
    let i = ids.length;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (costs[p] <= cost) break;
      ids[i] = ids[p]; costs[i] = costs[p]; i = p;
    }
    ids[i] = id; costs[i] = cost;
  }
  removeRoot() {
    const { ids, costs } = this;
    const tailId = ids.pop(), tailCost = costs.pop();
    if (ids.length) {
      let i = 0;
      while (true) {
        const left = i * 2 + 1, right = left + 1;
        if (left >= ids.length) break;
        const child = right < ids.length && costs[right] < costs[left] ? right : left;
        if (costs[child] >= tailCost) break;
        ids[i] = ids[child]; costs[i] = costs[child]; i = child;
      }
      ids[i] = tailId; costs[i] = tailCost;
    }
  }
  get size() { return this.ids.length; }
}

// Only ID-to-slot mappings are stable. Read the public topology at each
// expansion, including after callbacks and cooperative pauses.
const graphIndexes = new WeakMap();

/** Build a graph using only explicitly supplied road nodes and edges. */
function* graphConstruction(graphData) {
  const nodes = new Map();
  const adjacency = new Map();
  const slots = new Map(), ids = [];
  let processed=0;
  for (const row of graphData?.nodes ?? []) {
    if(++processed%128===0)yield;
    if (!Array.isArray(row) || row.length < 4) continue;
    const id = row[0], nx = Number(row[1]), ny = Number(row[2]), nz = Number(row[3]);
    if (id == null || !Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz) || nodes.has(id)) continue;
    const meta = row[4];
    const node = meta ? { ...meta, id, x: nx, y: ny, z: nz } : { id, x: nx, y: ny, z: nz };
    slots.set(id, ids.length);
    ids.push(id);
    nodes.set(id, node); adjacency.set(id, []);
  }
  const edges = [];
  const grid = new Map();
  for (const row of graphData?.edges ?? []) {
    if(++processed%128===0)yield;
    if (!Array.isArray(row) || row.length < 2) continue;
    const fromId = row[0], toId = row[1], rawDistance = row[2], direction = row[3], meta = row[4];
    const from = nodes.get(fromId), to = nodes.get(toId);
    if (!from || !to || fromId === toId) continue;
    const weight = rawDistance == null ? horizontalDistance(from, to) : Number(rawDistance);
    if (!Number.isFinite(weight) || weight < 0) continue;
    const edgeId = edges.length;
    const reverse = direction !== true && direction !== 'forward';
    const edge = meta
      ? { ...meta, id: edgeId, from, to, fromId, toId, distance: weight, forward: true, reverse }
      : { id: edgeId, from, to, fromId, toId, distance: weight, forward: true, reverse };
    edges.push(edge);
    addEdgeToGrid(grid, edge);
    adjacency.get(fromId).push({ id: toId, distance: weight, edgeId, forward:true });
    if (reverse) adjacency.get(toId).push({ id: fromId, distance: weight, edgeId, forward:false });
  }
  const graph = {
    nodes, adjacency, edges, edgeGrid: grid,
    snapRadius: Number.isFinite(graphData?.snapRadius) ? Math.max(0, graphData.snapRadius) : 150,
  };
  graphIndexes.set(graph, { ids, slots, scratch: null });
  return graph;
}

// Synchronous data loading and cooperative overlays share identical graph rules.
export function buildGraph(graphData) {
  const work=graphConstruction(graphData);let step;
  do{step=work.next();}while(!step.done);return step.value;
}
export async function buildGraphAsync(graphData,{checkpoint}={}) {
  const work=graphConstruction(graphData);let step;
  do{if(checkpoint)await checkpoint();step=work.next();}while(!step.done);return step.value;
}

const publicPosition = (position) => {
  const result = { x: Number(position.x), z: Number(position.z) };
  if (finiteY(position)) result.y = Number(position.y);
  return result;
};

function dedupePoints(points) {
  const result = [];
  for (const point of points) {
    const last = result[result.length - 1];
    if (!last || Math.hypot(point.x - last.x, point.y - last.y, point.z - last.z) > 1e-7) result.push(point);
  }
  return result;
}

const edgePoint=(edge,t)=>t===0?pointOf(edge.from):t===1?pointOf(edge.to):{
  x:edge.from.x+(edge.to.x-edge.from.x)*t,y:edge.from.y+(edge.to.y-edge.from.y)*t,z:edge.from.z+(edge.to.z-edge.from.z)*t,
  ...(edge.network?{network:edge.network}:{}),...(edge.network==='local'?{spaceId:edge.from.spaceId,level:edge.from.level===edge.to.level?edge.from.level:undefined}:{}),
};
const routeSegment=(edge,fromT,toT)=>({edgeId:edge.id,sourceEdge:edge.sourceEdge,network:edge.network,record:edge.record,...(edge.sourceBinding?{sourceBinding:edge.sourceBinding,physicalValidation:edge.physicalValidation}:{}),fromT,toT,from:edgePoint(edge,fromT),to:edgePoint(edge,toT),distance:Math.abs(toT-fromT)*edge.distance});

// Search-local state: concurrent routes and the secondary departure pass may
// share topology, but never costs or parents. A signed 1-based edge encodes
// direction, with zero reserved for a seed.
class IndexedSearch {
  constructor(index, customCost) {
    const n = index.ids.length;
    this.index = index;
    this.n = n;
    this.pooled = !customCost;
    // Preserve JS addition/comparison semantics even for non-numeric callback results.
    const buf = this.pooled ? index.scratch : null;
    if (buf) index.scratch = null;
    this.costs = buf?.costs ?? (customCost ? new Array(n) : new Float64Array(n)).fill(Infinity);
    this.parents = buf?.parents ?? new Uint32Array(n);
    this.via = buf?.via ?? new Int32Array(n);
    // Diagnostics must visit newly introduced IDs in the same order as Map.keys().
    this.order = buf?.order ?? [];
    this.extraCosts = null;
    this.extraParents = null;
  }
  get size() { return this.order.length; }
  get(slot) {
    if (slot < this.n) return this.costs[slot];
    return this.extraCosts?.get(slot);
  }
  has(slot) {
    if (slot < this.n) return this.costs[slot] !== Infinity;
    return Boolean(this.extraCosts?.has(slot));
  }
  set(slot, cost, parent, edge) {
    if (slot < this.n) {
      if (this.costs[slot] === Infinity) this.order.push(slot);
      this.costs[slot] = cost;
      if (edge) {
        this.parents[slot] = parent;
        this.via[slot] = edge.forward ? edge.edgeId + 1 : -edge.edgeId - 1;
      }
      return;
    }
    if (!this.extraCosts) {
      this.extraCosts = new Map();
      this.extraParents = new Map();
    }
    if (!this.extraCosts.has(slot)) this.order.push(slot);
    this.extraCosts.set(slot, cost);
    if (edge) this.extraParents.set(slot, { id: parent, edgeId: edge.edgeId, forward: edge.forward });
  }
  previous(slot) {
    if (slot < this.n) {
      const via = this.via[slot];
      return via ? { id: this.parents[slot], edgeId: Math.abs(via) - 1, forward: via > 0 } : null;
    }
    return this.extraParents?.get(slot) ?? null;
  }
  keys() { return this.order.values(); }
  release() {
    if (!this.pooled) return;
    const { costs, via, order } = this;
    for (const slot of order) {
      if (slot >= this.n) continue;
      costs[slot] = Infinity;
      via[slot] = 0;
    }
    order.length = 0;
    if (!this.index.scratch) {
      this.index.scratch = { costs, parents: this.parents, via, order };
    }
    this.pooled = false;
  }
}

class IdSearch extends Map {
  parents = new Map();
  set(id, cost, parent, edge) {
    if (edge) this.parents.set(id, { id: parent, edgeId: edge.edgeId, forward: edge.forward });
    return super.set(id, cost);
  }
  previous(id) { return this.parents.get(id); }
}

/** Dijkstra between projections that lie on explicit graph edges. */
function* routeSearch(graph, startPosition, targetPosition,{maxStartVertical=.9,maxTargetVertical=.9,maxStartDistance=4,startAccept,targetAccept=()=>true,targetRadius=graph?.snapRadius??150,segmentAccept=()=>true,edgeCost=null,allStarts=false,compareByTotalDistance=false,maxTargetSnapDistance=Infinity,interactionRadius=Infinity,targetEndTrace=null,requireClearEnd=false}={}) {
  const weightOf = typeof edgeCost === 'function' ? edgeCost : (_edge, dist) => dist;
  const hasCustomStartAccept = typeof startAccept === 'function';
  const acceptStart = hasCustomStartAccept ? startAccept : () => true;
  const empty = (reason, extra = {}) => ({ points: [], distance: 0, reachable: false, reason, lastReachablePoint: null, ...extra });
  if (!graph?.nodes?.size || !graph.edgeGrid?.size) return empty('no-road-graph');
  const valid = (p) => p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.z));
  if (!valid(startPosition) || !valid(targetPosition)) return empty('invalid-position');

  const maxSnap = graph.snapRadius ?? 150;
  const searchRadius = Math.max(maxStartDistance, maxSnap);
  const nearbyStart = routeProjections(graph, startPosition, searchRadius);
  const nearest = nearestEdge(graph.edgeGrid, startPosition, searchRadius);
  const withinStartDistance = nearbyStart.filter((c) => c.horizontalDistance <= maxStartDistance);
  const withinStartLayer = withinStartDistance.filter((c) => c.verticalDistance <= maxStartVertical);
  const acceptedStarts = withinStartLayer.filter((c) => acceptStart(c));
  const nearbyTarget = routeProjections(graph, targetPosition, targetRadius);
  const withinTargetLayer = nearbyTarget.filter((c) => c.verticalDistance <= maxTargetVertical);
  const targets = withinTargetLayer.filter((c) => targetAccept(c));
  const canDepart = (c) => (c.edge.forward && segmentAccept(c.edge, c.t, 1))
    || (c.edge.reverse && segmentAccept(c.edge, c.t, 0))
    || targets.some((t) => t.edge.id === c.edge.id && ((t.t >= c.t && c.edge.forward) || (t.t <= c.t && c.edge.reverse)) && segmentAccept(c.edge, c.t, t.t));
  const qualifiedStarts = acceptedStarts.filter((c) => canDepart(c)).sort((a, b) => a.distance - b.distance || a.edge.id - b.edge.id);
  const start = qualifiedStarts[0] ?? acceptedStarts[0] ?? withinStartLayer[0] ?? withinStartDistance[0] ?? nearest;
  if (!start) return empty('no-nearby-road-node');
  const endpointMeta = (target, departure = start) => ({
    startSnapDistance: departure.horizontalDistance,
    startVerticalOffset: departure.verticalDistance,
    targetSnapDistance: target?.horizontalDistance ?? null,
    startPosition: publicPosition(startPosition),
    targetPosition: publicPosition(targetPosition),
    startRoadPosition: pointOf(departure.point),
    targetRoadPosition: target ? pointOf(target.point) : null,
    targetVerticalOffset: target?.verticalDistance ?? null,
    targetSnapNote: target && target.horizontalDistance > 0.25 ? '路线终点落在附近道路投影点，目标位置仍为路外原始位置。' : null,
  });
  if (!withinStartDistance.length) return empty('off-road-start', endpointMeta(targets[0] ?? nearbyTarget[0]));
  if (!withinStartLayer.length || !acceptedStarts.length) return empty('unreachable-start-layer', endpointMeta(targets[0] ?? nearbyTarget[0]));
  if (!nearbyTarget.length) return empty('no-nearby-road-node', { ...endpointMeta(null), lastReachablePoint: pointOf(start.point), lastReachableDistance: horizontalDistance(start.point, targetPosition) });
  if (!withinTargetLayer.length) return empty('unreachable-target-layer', { ...endpointMeta(nearbyTarget[0]), lastReachablePoint: pointOf(start.point), lastReachableDistance: horizontalDistance(start.point, targetPosition) });
  if (!targets.length) return empty('target-access-rejected', { ...endpointMeta(withinTargetLayer[0]), lastReachablePoint: pointOf(start.point), lastReachableDistance: horizontalDistance(start.point, targetPosition) });
  if (!qualifiedStarts.length) return empty('disconnected-road-network', { ...endpointMeta(targets[0]), lastReachablePoint: pointOf(start.point), lastReachableDistance: horizontalDistance(start.point, targetPosition) });

  const endTraceCache = typeof targetEndTrace === 'function' ? new Map() : null;
  const checkEndTrace = (endPoint) => {
    const k = JSON.stringify([endPoint.x, endPoint.y, endPoint.z]);
    if (!endTraceCache.has(k)) endTraceCache.set(k, targetEndTrace(endPoint, targetPosition));
    return endTraceCache.get(k);
  };
  // Weight remaining target snap distance above 1x so standing still (0m route + 60m gap)
  // can never beat walking to the destination, while a small 1-3m snap difference still
  // beats a massive 300m+ detour when comparing total path + approach cost.
  const TARGET_SNAP_WEIGHT = 3.0;
  const effectiveTargetGap = (t) => (Number.isFinite(t?.reachedGap) ? t.reachedGap : t.horizontalDistance);
  const effectiveFinalLeg = (t) => (Number.isFinite(t?.finalLegLength) ? t.finalLegLength : 0);
  const isBetterCandidate = (target, route, curTarget, curRoute) => {
    if (!curRoute) return true;
    const candGap = effectiveTargetGap(target);
    const curGap = effectiveTargetGap(curTarget);
    if (compareByTotalDistance) {
      const candTotal = route.distance + effectiveFinalLeg(target) + TARGET_SNAP_WEIGHT * candGap;
      const curTotal = curRoute.distance + effectiveFinalLeg(curTarget) + TARGET_SNAP_WEIGHT * curGap;
      if (candTotal < curTotal - 1e-7) return true;
      if (candTotal > curTotal + 1e-7) return false;
    }
    const snapDelta = candGap - curGap;
    return snapDelta < -1e-7 || (Math.abs(snapDelta) <= 1e-7 && (
      (route.distance + effectiveFinalLeg(target)) < (curRoute.distance + effectiveFinalLeg(curTarget)) - 1e-7 ||
      (Math.abs((route.distance + effectiveFinalLeg(target)) - (curRoute.distance + effectiveFinalLeg(curTarget))) <= 1e-7 && (
        target.verticalDistance < curTarget.verticalDistance ||
        (target.verticalDistance === curTarget.verticalDistance && target.edge.id < curTarget.edge.id)
      ))
    ));
  };

  let processed = 0;
  const index = graphIndexes.get(graph);
  let extraSlots = null;
  let extraIds = null;
  const keyOf = (id) => {
    if (!index) return id;
    const existing = index.slots.get(id);
    if (existing !== undefined) return existing;
    if (!extraSlots) { extraSlots = new Map(); extraIds = []; }
    let extra = extraSlots.get(id);
    if (extra === undefined) {
      extra = index.ids.length + extraIds.length;
      extraSlots.set(id, extra);
      extraIds.push(id);
    }
    return extra;
  };
  const idOf = (key) => {
    if (!index) return key;
    return key < index.ids.length ? index.ids[key] : extraIds[key - index.ids.length];
  };
  function* searchFromStarts(starts, useApproachCost) {
    const distances = index ? new IndexedSearch(index, typeof edgeCost === 'function') : new IdSearch();
    const seeds = new Map();
    const heap = new MinHeap();
    const startsByEdge = new Map();
    for (const departure of starts) {
      let bucket = startsByEdge.get(departure.edge.id);
      if (!bucket) startsByEdge.set(departure.edge.id, bucket = []);
      bucket.push(departure);
    }
    const approachCost = (c) => (useApproachCost ? c.distance : 0);
    const seed = (key, cost, segment, departure) => {
      if (cost >= (distances.get(key) ?? Infinity)) return;
      distances.set(key, cost); seeds.set(key, { segment, departure }); heap.push(key, cost);
    };
    for (const departure of starts) {
      const { edge, t } = departure, cost = approachCost(departure);
      if (edge.forward && segmentAccept(edge, t, 1)) seed(keyOf(edge.toId), cost + weightOf(edge, (1 - t) * edge.distance), routeSegment(edge, t, 1), departure);
      if (edge.reverse && segmentAccept(edge, t, 0)) seed(keyOf(edge.fromId), cost + weightOf(edge, t * edge.distance), routeSegment(edge, t, 0), departure);
    }
    while (heap.size) {
      const current = heap.ids[0], cost = heap.costs[0];
      heap.removeRoot();
      if (cost !== distances.get(current)) continue;
      const links = graph.adjacency.get(idOf(current));
      for (const edge of links ?? []) {
        if (++processed % 128 === 0) yield;
        const graphEdge = graph.edges[edge.edgeId];
        if (!segmentAccept(graphEdge, edge.forward ? 0 : 1, edge.forward ? 1 : 0)) continue;
        const nextCost = cost + weightOf(graphEdge, edge.distance);
        const next = keyOf(edge.id);
        if (nextCost >= (distances.get(next) ?? Infinity)) continue;
        distances.set(next, nextCost, current, edge);
        seeds.delete(next);
        heap.push(next, nextCost);
      }
    }

    let bestRoute = null;
    let bestTarget = null;
    let bestFallbackRoute = null;
    let bestFallbackTarget = null;
    let bestBlockedLeg = null;
    let rejectedEndGapCount = 0;
    let rejectedEndTraceCount = 0;
    const effectiveInteractionLimit = Number.isFinite(interactionRadius) ? Math.max(interactionRadius, 0.25) : Infinity;
    const consider = (target, route) => {
      const endGap = target.horizontalDistance;
      if (Number.isFinite(maxTargetSnapDistance) && endGap > maxTargetSnapDistance) {
        rejectedEndGapCount++;
        if (isBetterCandidate(target, route, bestFallbackTarget, bestFallbackRoute)) {
          bestFallbackRoute = route; bestFallbackTarget = target; bestBlockedLeg = null;
        }
        return;
      }
      if (endTraceCache && (requireClearEnd || endGap > 0.25)) {
        const endPoint = pointOf(target.point);
        const finalLeg = checkEndTrace(endPoint);
        const reachedPoint = finalLeg?.last && Number.isFinite(finalLeg.last.x) && Number.isFinite(finalLeg.last.z)
          ? finalLeg.last
          : endPoint;
        const reachedGap = horizontalDistance(reachedPoint, targetPosition);
        const withinInteraction = Number.isFinite(effectiveInteractionLimit) && reachedGap <= effectiveInteractionLimit;
        const acceptedFinalLeg = Boolean(finalLeg?.allowed && (!Number.isFinite(effectiveInteractionLimit) || withinInteraction))
          || (!requireClearEnd && withinInteraction && Boolean(finalLeg?.last) && Number.isFinite(finalLeg.last.x) && Number.isFinite(finalLeg.last.z));
        if (!acceptedFinalLeg) {
          rejectedEndTraceCount++;
          if (isBetterCandidate(target, route, bestFallbackTarget, bestFallbackRoute)) {
            bestFallbackRoute = route;
            bestFallbackTarget = target;
            bestBlockedLeg = finalLeg?.allowed
              ? { allowed: false, reason: 'target-outside-interaction-range', last: reachedPoint }
              : (finalLeg ?? { allowed: false, reason: 'target-final-leg-blocked' });
          }
          return;
        }
        const evaluatedTarget = {
          ...target,
          reachedPoint: pointOf(reachedPoint),
          reachedGap,
          finalLegLength: horizontalDistance(endPoint, reachedPoint),
        };
        if (isBetterCandidate(evaluatedTarget, route, bestTarget, bestRoute)) {
          bestRoute = route; bestTarget = evaluatedTarget;
        }
        return;
      } else if (!endTraceCache && Number.isFinite(effectiveInteractionLimit) && endGap > effectiveInteractionLimit) {
        rejectedEndGapCount++;
        if (isBetterCandidate(target, route, bestFallbackTarget, bestFallbackRoute)) {
          bestFallbackRoute = route; bestFallbackTarget = target; bestBlockedLeg = null;
        }
        return;
      }
      if (isBetterCandidate(target, route, bestTarget, bestRoute)) {
        bestRoute = route; bestTarget = target;
      }
    };

    for (const target of targets) {
      if (++processed % 128 === 0) yield;
      if (bestTarget && !endTraceCache) {
        if (compareByTotalDistance) {
          if (TARGET_SNAP_WEIGHT * target.horizontalDistance > bestRoute.distance + TARGET_SNAP_WEIGHT * bestTarget.horizontalDistance + 1e-7) break;
        } else if (target.horizontalDistance > bestTarget.horizontalDistance + 1e-7) {
          break;
        }
      }
      // A direct segment on the same real edge is valid only in its travel direction.
      for (const departure of startsByEdge.get(target.edge.id) ?? []) {
        const { edge, t } = departure, forward = target.t >= t;
        if ((forward && edge.forward || target.t <= t && edge.reverse) && segmentAccept(edge, t, target.t)) {
          consider(target, {
            departure, distance: approachCost(departure) + weightOf(edge, Math.abs(target.t - t) * edge.distance),
            points: dedupePoints([departure.point, target.point]), segments: [routeSegment(edge, t, target.t)],
            startNodeId: forward ? edge.fromId : edge.toId, targetNodeId: forward ? edge.toId : edge.fromId,
          });
        }
      }

      const targetOptions = [];
      if (target.edge.forward && segmentAccept(target.edge, 0, target.t)) targetOptions.push({ id: target.edge.fromId, cost: weightOf(target.edge, target.t * target.edge.distance), fromT: 0 });
      if (target.edge.reverse && segmentAccept(target.edge, 1, target.t)) targetOptions.push({ id: target.edge.toId, cost: weightOf(target.edge, (1 - target.t) * target.edge.distance), fromT: 1 });
      for (const option of targetOptions) {
        const key = keyOf(option.id);
        const routeCost = distances.get(key);
        if (!Number.isFinite(routeCost)) continue;
        const total = routeCost + option.cost;
        if (bestTarget && !endTraceCache) {
          if (compareByTotalDistance) {
            if (total + TARGET_SNAP_WEIGHT * target.horizontalDistance >= bestRoute.distance + TARGET_SNAP_WEIGHT * bestTarget.horizontalDistance - 1e-7) continue;
          } else {
            if (target.horizontalDistance > bestTarget.horizontalDistance + 1e-7) continue;
            if (Math.abs(target.horizontalDistance - bestTarget.horizontalDistance) <= 1e-7 && total >= bestRoute.distance - 1e-7) continue;
          }
        }
        const ids = [key];
        while (!seeds.has(ids[ids.length - 1])) {
          const parent = distances.previous(ids[ids.length - 1]);
          if (parent == null) { ids.length = 0; break; }
          ids.push(parent.id);
        }
        if (!ids.length) continue;
        ids.reverse();
        const rootId = ids[0];
        const { segment, departure } = seeds.get(rootId);
        const points = dedupePoints([departure.point, ...ids.map((id) => pointOf(graph.nodes.get(idOf(id)))), target.point]);
        const segments = [segment, ...ids.slice(1).map((id) => { const p = distances.previous(id); return routeSegment(graph.edges[p.edgeId], p.forward ? 0 : 1, p.forward ? 1 : 0); }), routeSegment(target.edge, option.fromT, target.t)];
        consider(target, { departure, distance: total, points, segments, startNodeId: idOf(rootId), targetNodeId: option.id });
      }
    }
    return { bestRoute, bestTarget, bestFallbackRoute, bestFallbackTarget, bestBlockedLeg, rejectedEndGapCount, rejectedEndTraceCount, distances, starts, approachCost };
  }

  let outcome = null;
  try {
    outcome = yield* searchFromStarts(allStarts ? qualifiedStarts : [qualifiedStarts[0]], allStarts);
    // Allow secondary qualified start projections on real connected components when the nearest edge is isolated
    // or blocked, provided either startAccept physically validated the approach or the actor is not already on an edge.
    if (!outcome.bestRoute && !allStarts && qualifiedStarts.length > 1 && (hasCustomStartAccept || qualifiedStarts[0].horizontalDistance > 1e-6)) {
      const secondary = yield* searchFromStarts(qualifiedStarts.slice(1), true);
      if (secondary.bestRoute) {
        outcome.distances.release?.();
        outcome = secondary;
      } else if (!outcome.bestFallbackRoute && secondary.bestFallbackRoute) {
        outcome.distances.release?.();
        outcome = secondary;
      } else {
        if (secondary.distances.size) {
          for (const id of secondary.distances.keys()) {
            if (!outcome.distances.has(id)) outcome.distances.set(id, secondary.distances.get(id));
          }
          outcome.starts = qualifiedStarts;
        }
        secondary.distances.release?.();
      }
    }

    const startToTargetDirect = horizontalDistance(startPosition, targetPosition);
    const progressMeta = (pt, remDist) => {
      const moved = pt ? horizontalDistance(startPosition, pt) : 0;
      const zeroProgress = !pt || moved < 0.5 || (Number.isFinite(remDist) && remDist >= startToTargetDirect - 0.5);
      return {
        remainingDistance: Number.isFinite(remDist) ? remDist : startToTargetDirect,
        zeroProgress,
        nearestPointDisabled: zeroProgress,
      };
    };
    const { bestRoute, bestTarget, bestFallbackRoute, bestFallbackTarget, bestBlockedLeg, rejectedEndGapCount, rejectedEndTraceCount, distances, starts, approachCost } = outcome;
    if (!bestRoute) {
      if (bestFallbackRoute) {
        const endPoint = pointOf(bestFallbackTarget.point);
        const endGap = bestFallbackTarget.horizontalDistance;
        const routeDist = bestFallbackRoute.distance - approachCost(bestFallbackRoute.departure);
        if (bestBlockedLeg) {
          const lastPt = bestBlockedLeg.last && Number.isFinite(bestBlockedLeg.last.x) && Number.isFinite(bestBlockedLeg.last.z)
            ? pointOf({ x: bestBlockedLeg.last.x, y: Number.isFinite(bestBlockedLeg.last.y) ? bestBlockedLeg.last.y : endPoint.y, z: bestBlockedLeg.last.z })
            : endPoint;
          const rem = horizontalDistance(lastPt, targetPosition);
          return empty(bestBlockedLeg.reason ?? 'target-final-leg-blocked', {
            ...endpointMeta(bestFallbackTarget, bestFallbackRoute.departure),
            lastReachablePoint: lastPt,
            alternativePoint: lastPt,
            lastReachableDistance: rem,
            ...progressMeta(lastPt, rem),
            partialPoints: bestFallbackRoute.points,
            partialDistance: routeDist,
            exactTargetReached: false,
            routeDiagnostics: {
              startCandidates: withinStartDistance.length,
              qualifiedStarts: qualifiedStarts.length,
              targetCandidates: nearbyTarget.length,
              qualifiedTargets: targets.length,
              rejectedEndGapCount,
              rejectedEndTraceCount,
            },
          });
        }
        return empty('target-off-road-unreachable', {
          ...endpointMeta(bestFallbackTarget, bestFallbackRoute.departure),
          lastReachablePoint: endPoint,
          alternativePoint: endPoint,
          lastReachableDistance: endGap,
          ...progressMeta(endPoint, endGap),
          partialPoints: bestFallbackRoute.points,
          partialDistance: routeDist,
          exactTargetReached: false,
          routeDiagnostics: {
            startCandidates: withinStartDistance.length,
            qualifiedStarts: qualifiedStarts.length,
            targetCandidates: nearbyTarget.length,
            qualifiedTargets: targets.length,
            rejectedEndGapCount,
            rejectedEndTraceCount,
          },
        });
      }
      let closestPoint = pointOf(start.point);
      let closestDist = horizontalDistance(closestPoint, targetPosition);
      const useTargetY = finiteY(targetPosition);
      const targetY = useTargetY ? Number(targetPosition.y) : 0;
      const considerReachablePoint = (pt) => {
        if (useTargetY && Math.abs(pt.y - targetY) > maxTargetVertical) return;
        const d = horizontalDistance(pt, targetPosition);
        if (d < closestDist) { closestDist = d; closestPoint = pointOf(pt); }
      };
      const considerReachableSpan = (edge, tMin, tMax) => {
        const dx = edge.to.x - edge.from.x, dz = edge.to.z - edge.from.z;
        const lenSq = dx * dx + dz * dz;
        const rawT = lenSq > 0 ? ((Number(targetPosition.x) - edge.from.x) * dx + (Number(targetPosition.z) - edge.from.z) * dz) / lenSq : tMin;
        const clampedT = Math.max(tMin, Math.min(tMax, rawT));
        considerReachablePoint(edgePoint(edge, clampedT));
      };
      for (const departure of starts) {
        considerReachablePoint(departure.point);
        if (departure.edge.forward && segmentAccept(departure.edge, departure.t, 1)) considerReachableSpan(departure.edge, departure.t, 1);
        if (departure.edge.reverse && segmentAccept(departure.edge, departure.t, 0)) considerReachableSpan(departure.edge, 0, departure.t);
      }
      for (const key of distances.keys()) {
        if (++processed % 256 === 0) yield;
        const nodeId = idOf(key);
        const node = graph.nodes.get(nodeId);
        if (!node) continue;
        considerReachablePoint(node);
        const adjList = graph.adjacency.get(nodeId);
        for (const adj of adjList ?? []) {
          if (!distances.has(keyOf(adj.id))) continue;
          const edge = graph.edges[adj.edgeId];
          if (!edge || horizontalDistance(node, targetPosition) - edge.distance >= closestDist) continue;
          if (!segmentAccept(edge, adj.forward ? 0 : 1, adj.forward ? 1 : 0)) continue;
          considerReachableSpan(edge, 0, 1);
        }
      }
      return empty('disconnected-road-network', {
        ...endpointMeta(targets[0]),
        lastReachablePoint: closestPoint,
        alternativePoint: closestPoint,
        lastReachableDistance: closestDist,
        ...progressMeta(closestPoint, closestDist),
      });
    }
    const endPoint = pointOf(bestTarget.point);
    const endGap = bestTarget.horizontalDistance;
    const segments = bestRoute.segments.filter((s) => Math.hypot(s.from.x - s.to.x, s.from.y - s.to.y, s.from.z - s.to.z) > 1e-7);
    const routeDist = typeof edgeCost === 'function'
      ? segments.reduce((sum, s) => sum + s.distance, 0)
      : bestRoute.distance - approachCost(bestRoute.departure);
    return {
      points: bestRoute.points, segments, distance: routeDist, reachable: true, reason: null,
      lastReachablePoint: endPoint, exactTargetReached: endGap <= 0.25,
      startNodeId: bestRoute.startNodeId, targetNodeId: bestRoute.targetNodeId, ...endpointMeta(bestTarget, bestRoute.departure),
      routeDiagnostics: {
        startCandidates: withinStartDistance.length,
        qualifiedStarts: qualifiedStarts.length,
        targetCandidates: nearbyTarget.length,
        qualifiedTargets: targets.length,
        rejectedEndGapCount,
        rejectedEndTraceCount,
        compareByTotalDistance: Boolean(compareByTotalDistance),
        startEdgeNetwork: bestRoute.departure.edge.network ?? null,
        targetEdgeNetwork: bestTarget.edge.network ?? null,
        totalWithApproachDistance: bestRoute.departure.horizontalDistance + routeDist + endGap,
      },
    };
  } finally {
    outcome?.distances?.release?.();
  }
}

export function findRoute(graph,start,target,options){
  const work=routeSearch(graph,start,target,options);let step;
  do{step=work.next();}while(!step.done);return step.value;
}
export async function findRouteAsync(graph,start,target,{checkpoint,...options}={}){
  const work=routeSearch(graph,start,target,options);let step;
  do{if(checkpoint)await checkpoint();step=work.next();}while(!step.done);return step.value;
}

/**
 * Evaluate multiple real entrance candidates for a destination and return the
 * shortest physically reachable route whose endpoint actually enters the
 * interaction range. Never disguises a distant nearest point as direct arrival.
 */
export function findMultiCandidateRoute(graph, start, candidates, options = {}) {
  const list = Array.isArray(candidates) ? candidates.filter((c) => c && Number.isFinite(Number(c.x)) && Number.isFinite(Number(c.z))) : [];
  if (!list.length) {
    return { points: [], distance: 0, reachable: false, reason: 'no-target-candidates', lastReachablePoint: null, alternativePoint: null, candidateAttempts: [] };
  }
  let bestReachable = null;
  let bestFallback = null;
  const attempts = [];
  for (let i = 0; i < list.length; i++) {
    const cand = list[i];
    const perOptions = typeof options === 'function' ? options(cand, i) : options;
    const res = findRoute(graph, start, cand, perOptions);
    attempts.push({
      index: i,
      candidateId: cand.id ?? cand.kind ?? `candidate-${i}`,
      reachable: Boolean(res.reachable),
      reason: res.reason ?? null,
      distance: Number.isFinite(res.distance) ? res.distance : null,
      targetSnapDistance: res.targetSnapDistance ?? null,
      lastReachableDistance: res.lastReachableDistance ?? null,
    });
    if (res.reachable) {
      const score = (res.distance ?? Infinity) + (res.targetSnapDistance ?? 0);
      if (!bestReachable || score < bestReachable.score) {
        bestReachable = { score, candidate: cand, route: res };
      }
    } else if (res.lastReachablePoint) {
      const rem = Number.isFinite(res.lastReachableDistance) ? res.lastReachableDistance : Infinity;
      if (!bestFallback || rem < bestFallback.rem) {
        bestFallback = { rem, candidate: cand, route: res };
      }
    }
  }
  if (bestReachable) {
    return {
      ...bestReachable.route,
      selectedCandidate: bestReachable.candidate,
      candidateAttempts: attempts,
    };
  }
  const fallback = bestFallback?.route ?? {
    points: [], distance: 0, reachable: false, reason: attempts[0]?.reason ?? 'disconnected-road-network',
    lastReachablePoint: null, lastReachableDistance: null,
  };
  return {
    ...fallback,
    reachable: false,
    alternativePoint: fallback.alternativePoint ?? fallback.lastReachablePoint ?? null,
    candidateAttempts: attempts,
  };
}

export async function findMultiCandidateRouteAsync(graph, start, candidates, options = {}) {
  const list = Array.isArray(candidates) ? candidates.filter((c) => c && Number.isFinite(Number(c.x)) && Number.isFinite(Number(c.z))) : [];
  if (!list.length) {
    return { points: [], distance: 0, reachable: false, reason: 'no-target-candidates', lastReachablePoint: null, alternativePoint: null, candidateAttempts: [] };
  }
  let bestReachable = null;
  let bestFallback = null;
  const attempts = [];
  for (let i = 0; i < list.length; i++) {
    const cand = list[i];
    const perOptions = typeof options === 'function' ? options(cand, i) : options;
    const res = await findRouteAsync(graph, start, cand, perOptions);
    attempts.push({
      index: i,
      candidateId: cand.id ?? cand.kind ?? `candidate-${i}`,
      reachable: Boolean(res.reachable),
      reason: res.reason ?? null,
      distance: Number.isFinite(res.distance) ? res.distance : null,
      targetSnapDistance: res.targetSnapDistance ?? null,
      lastReachableDistance: res.lastReachableDistance ?? null,
    });
    if (res.reachable) {
      const score = (res.distance ?? Infinity) + (res.targetSnapDistance ?? 0);
      if (!bestReachable || score < bestReachable.score) {
        bestReachable = { score, candidate: cand, route: res };
      }
    } else if (res.lastReachablePoint) {
      const rem = Number.isFinite(res.lastReachableDistance) ? res.lastReachableDistance : Infinity;
      if (!bestFallback || rem < bestFallback.rem) {
        bestFallback = { rem, candidate: cand, route: res };
      }
    }
  }
  if (bestReachable) {
    return {
      ...bestReachable.route,
      selectedCandidate: bestReachable.candidate,
      candidateAttempts: attempts,
    };
  }
  const fallback = bestFallback?.route ?? {
    points: [], distance: 0, reachable: false, reason: attempts[0]?.reason ?? 'disconnected-road-network',
    lastReachablePoint: null, lastReachableDistance: null,
  };
  return {
    ...fallback,
    reachable: false,
    alternativePoint: fallback.alternativePoint ?? fallback.lastReachablePoint ?? null,
    candidateAttempts: attempts,
  };
}
