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
  items = [];
  push(item) {
    const a = this.items; a.push(item);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p].cost <= item.cost) break;
      a[i] = a[p]; i = p;
    }
    a[i] = item;
  }
  pop() {
    const a = this.items;
    if (!a.length) return null;
    const root = a[0], tail = a.pop();
    if (a.length) {
      let i = 0;
      while (true) {
        const left = i * 2 + 1, right = left + 1;
        if (left >= a.length) break;
        const child = right < a.length && a[right].cost < a[left].cost ? right : left;
        if (a[child].cost >= tail.cost) break;
        a[i] = a[child]; i = child;
      }
      a[i] = tail;
    }
    return root;
  }
  get size() { return this.items.length; }
}

/** Build a graph using only explicitly supplied road nodes and edges. */
function* graphConstruction(graphData) {
  const nodes = new Map();
  const adjacency = new Map();
  let processed=0;
  for (const row of graphData?.nodes ?? []) {
    if(++processed%128===0)yield;
    if (!Array.isArray(row) || row.length < 4) continue;
    const [id, x, y, z, meta={}] = row;
    if (id == null || ![x, y, z].every((v) => Number.isFinite(Number(v))) || nodes.has(id)) continue;
    const node = { ...meta, id, x: Number(x), y: Number(y), z: Number(z) };
    nodes.set(id, node); adjacency.set(id, []);
  }
  const edges = [];
  const grid = new Map();
  for (const row of graphData?.edges ?? []) {
    if(++processed%128===0)yield;
    if (!Array.isArray(row) || row.length < 2) continue;
    const [fromId, toId, rawDistance, direction, meta={}] = row;
    const from = nodes.get(fromId), to = nodes.get(toId);
    if (!from || !to || fromId === toId) continue;
    const weight = rawDistance == null ? horizontalDistance(from, to) : Number(rawDistance);
    if (!Number.isFinite(weight) || weight < 0) continue;
    const edge = { ...meta, id: edges.length, from, to, fromId, toId, distance: weight, forward: true, reverse: direction !== true && direction !== 'forward' };
    edges.push(edge);
    addEdgeToGrid(grid, edge);
    adjacency.get(fromId).push({ id: toId, distance: weight, edgeId:edge.id, forward:true });
    if (edge.reverse) adjacency.get(toId).push({ id: fromId, distance: weight, edgeId:edge.id, forward:false });
  }
  return {
    nodes, adjacency, edges, edgeGrid: grid,
    snapRadius: Number.isFinite(graphData?.snapRadius) ? Math.max(0, graphData.snapRadius) : 150,
  };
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

/** Dijkstra between projections that lie on explicit graph edges. */
function* routeSearch(graph, startPosition, targetPosition,{maxStartVertical=.9,maxTargetVertical=.9,maxStartDistance=4,startAccept=()=>true,targetAccept=()=>true,targetRadius=graph?.snapRadius??150,segmentAccept=()=>true,allStarts=false,maxTargetSnapDistance=Infinity,targetEndTrace=null}={}) {
  const empty = (reason, extra = {}) => ({ points: [], distance: 0, reachable: false, reason, lastReachablePoint: null, ...extra });
  if (!graph?.nodes?.size || !graph.edgeGrid?.size) return empty('no-road-graph');
  const valid = (p) => p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.z));
  if (!valid(startPosition) || !valid(targetPosition)) return empty('invalid-position');

  const maxSnap = graph.snapRadius ?? 150;
  const searchRadius = Math.max(maxStartDistance, maxSnap);
  const nearbyStart=routeProjections(graph,startPosition,searchRadius);
  const nearest=nearestEdge(graph.edgeGrid,startPosition,searchRadius);
  const targets = routeProjections(graph,targetPosition,targetRadius).filter(c=>c.verticalDistance<=maxTargetVertical&&targetAccept(c));
  const canDepart=c=>c.edge.forward&&segmentAccept(c.edge,c.t,1)||c.edge.reverse&&segmentAccept(c.edge,c.t,0)||targets.some(t=>t.edge.id===c.edge.id&&(t.t>=c.t&&c.edge.forward||t.t<=c.t&&c.edge.reverse)&&segmentAccept(c.edge,c.t,t.t));
  const qualifiedStarts=nearbyStart.filter(c=>c.horizontalDistance<=maxStartDistance&&c.verticalDistance<=maxStartVertical&&canDepart(c)&&startAccept(c)).sort((a,b)=>a.distance-b.distance||a.edge.id-b.edge.id);
  const start = qualifiedStarts[0]??nearest;
  if (!start) return empty('no-nearby-road-node');
  const endpointMeta = (target,departure=start) => ({
    startSnapDistance: departure.horizontalDistance,
    startVerticalOffset:departure.verticalDistance,
    targetSnapDistance: target?.horizontalDistance ?? null,
    startPosition: publicPosition(startPosition),
    targetPosition: publicPosition(targetPosition),
    startRoadPosition: pointOf(departure.point),
    targetRoadPosition: target ? pointOf(target.point) : null,
    targetVerticalOffset: target?.verticalDistance ?? null,
    targetSnapNote: target && target.horizontalDistance > 0.25 ? '路线终点落在附近道路投影点，目标位置仍为路外原始位置。' : null,
  });
  if (start.horizontalDistance > maxStartDistance) return empty('off-road-start', endpointMeta(targets[0]));
  if(start.verticalDistance>maxStartVertical||!startAccept(start))return empty('unreachable-start-layer',endpointMeta(targets[0]));
  if (!targets.length) return empty('no-nearby-road-node', { ...endpointMeta(null), lastReachablePoint: pointOf(start.point), lastReachableDistance: horizontalDistance(start.point, targetPosition) });

  // Seed every endpoint reachable from the start projection, respecting one-way edges.
  const distances = new Map();
  const previous = new Map();
  const seeds = new Map();
  const heap = new MinHeap();
  const starts=allStarts&&qualifiedStarts.length?qualifiedStarts:[start];
  const approachCost=c=>allStarts?c.distance:0;
  const seed = (id, cost,segment,departure) => {
    if (cost >= (distances.get(id) ?? Infinity)) return;
    distances.set(id, cost); seeds.set(id,{segment,departure}); previous.delete(id); heap.push({ id, cost });
  };
  for(const departure of starts){
    const {edge,t}=departure,cost=approachCost(departure);
    if(edge.forward&&segmentAccept(edge,t,1))seed(edge.toId,cost+(1-t)*edge.distance,routeSegment(edge,t,1),departure);
    if(edge.reverse&&segmentAccept(edge,t,0))seed(edge.fromId,cost+t*edge.distance,routeSegment(edge,t,0),departure);
  }
  let processed=0;
  while (heap.size) {
    const current = heap.pop();
    if (current.cost !== distances.get(current.id)) continue;
    for (const edge of graph.adjacency.get(current.id) ?? []) {
      if(++processed%128===0)yield;
      if(!segmentAccept(graph.edges[edge.edgeId],edge.forward?0:1,edge.forward?1:0))continue;
      const nextCost = current.cost + edge.distance;
      if (nextCost >= (distances.get(edge.id) ?? Infinity)) continue;
      distances.set(edge.id, nextCost); previous.set(edge.id, {id:current.id,edgeId:edge.edgeId,forward:edge.forward}); seeds.delete(edge.id);
      heap.push({ id: edge.id, cost: nextCost });
    }
  }

  let bestRoute = null;
  let bestTarget = null;
  const consider = (target, route) => {
    if (!bestRoute) { bestRoute = route; bestTarget = target; return; }
    const snapDelta = target.horizontalDistance - bestTarget.horizontalDistance;
    if (snapDelta < -1e-7 || (Math.abs(snapDelta) <= 1e-7 && (
      route.distance < bestRoute.distance - 1e-7 ||
      (Math.abs(route.distance - bestRoute.distance) <= 1e-7 && (
        target.verticalDistance < bestTarget.verticalDistance ||
        (target.verticalDistance === bestTarget.verticalDistance && target.edge.id < bestTarget.edge.id)
      ))
    ))) { bestRoute = route; bestTarget = target; }
  };

  for (const target of targets) {
    if(++processed%128===0)yield;
    // A direct segment on the same real edge is valid only in its travel direction.
    for(const departure of starts)if(departure.edge.id===target.edge.id){
      const {edge,t}=departure,forward=target.t>=t;
      if((forward&&edge.forward||target.t<=t&&edge.reverse)&&segmentAccept(edge,t,target.t)){
        consider(target,{departure,distance:approachCost(departure)+Math.abs(target.t-t)*edge.distance,
          points:dedupePoints([departure.point,target.point]),segments:[routeSegment(edge,t,target.t)],
          startNodeId:forward?edge.fromId:edge.toId,targetNodeId:forward?edge.toId:edge.fromId});
      }
    }

    const targetOptions = [];
    if (target.edge.forward&&segmentAccept(target.edge,0,target.t)) targetOptions.push({ id: target.edge.fromId, cost: target.t * target.edge.distance,fromT:0 });
    if (target.edge.reverse&&segmentAccept(target.edge,1,target.t)) targetOptions.push({ id: target.edge.toId, cost: (1 - target.t) * target.edge.distance,fromT:1 });
    for (const option of targetOptions) {
      const routeCost = distances.get(option.id);
      if (!Number.isFinite(routeCost)) continue;
      const total = routeCost + option.cost;
      if (bestTarget && target.horizontalDistance > bestTarget.horizontalDistance + 1e-7) continue;
      if (bestTarget && Math.abs(target.horizontalDistance - bestTarget.horizontalDistance) <= 1e-7 && total >= bestRoute.distance - 1e-7) continue;
      const ids = [option.id];
      while (!seeds.has(ids[ids.length - 1])) {
        const parent = previous.get(ids[ids.length - 1]);
        if (parent == null) { ids.length = 0; break; }
        ids.push(parent.id);
      }
      if (!ids.length) continue;
      ids.reverse();
      const rootId = ids[0];
      const {segment,departure}=seeds.get(rootId);
      const points = dedupePoints([departure.point, ...ids.map((id) => pointOf(graph.nodes.get(id))), target.point]);
      const segments=[segment,...ids.slice(1).map(id=>{const p=previous.get(id);return routeSegment(graph.edges[p.edgeId],p.forward?0:1,p.forward?1:0);}),routeSegment(target.edge,option.fromT,target.t)];
      consider(target, { departure,distance:total,points,segments,startNodeId:rootId,targetNodeId:option.id });
    }
  }
  if (!bestRoute) {
    let closestPoint = pointOf(start.point);
    let closestDist = horizontalDistance(closestPoint, targetPosition);
    const useTargetY = finiteY(targetPosition);
    const targetY = useTargetY ? Number(targetPosition.y) : 0;
    for (const nodeId of distances.keys()) {
      const node = graph.nodes.get(nodeId);
      if (!node) continue;
      if (useTargetY && Math.abs(node.y - targetY) > maxTargetVertical) continue;
      const d = horizontalDistance(node, targetPosition);
      if (d < closestDist) {
        closestDist = d;
        closestPoint = pointOf(node);
      }
    }
    return empty('disconnected-road-network', {
      ...endpointMeta(targets[0]),
      lastReachablePoint: closestPoint,
      lastReachableDistance: closestDist,
    });
  }
  const endPoint = pointOf(bestTarget.point);
  const endGap = bestTarget.horizontalDistance;
  const routeDist = bestRoute.distance - approachCost(bestRoute.departure);
  if (Number.isFinite(maxTargetSnapDistance) && endGap > maxTargetSnapDistance) {
    return empty('target-off-road-unreachable', {
      ...endpointMeta(bestTarget, bestRoute.departure),
      lastReachablePoint: endPoint,
      lastReachableDistance: endGap,
      partialPoints: bestRoute.points,
      partialDistance: routeDist,
      exactTargetReached: false,
    });
  }
  if (typeof targetEndTrace === 'function' && endGap > 0.25) {
    const finalLeg = targetEndTrace(endPoint, targetPosition);
    if (!finalLeg?.allowed) {
      const lastPt = finalLeg?.last && Number.isFinite(finalLeg.last.x) && Number.isFinite(finalLeg.last.z)
        ? pointOf({ x: finalLeg.last.x, y: Number.isFinite(finalLeg.last.y) ? finalLeg.last.y : endPoint.y, z: finalLeg.last.z })
        : endPoint;
      return empty(finalLeg?.reason ?? 'target-final-leg-blocked', {
        ...endpointMeta(bestTarget, bestRoute.departure),
        lastReachablePoint: lastPt,
        lastReachableDistance: horizontalDistance(lastPt, targetPosition),
        partialPoints: bestRoute.points,
        partialDistance: routeDist,
        exactTargetReached: false,
      });
    }
  }
  return {
    points: bestRoute.points, segments:bestRoute.segments.filter(s=>Math.hypot(s.from.x-s.to.x,s.from.y-s.to.y,s.from.z-s.to.z)>1e-7), distance: routeDist, reachable: true, reason: null,
    lastReachablePoint: endPoint, exactTargetReached: endGap <= 0.25,
    startNodeId: bestRoute.startNodeId, targetNodeId: bestRoute.targetNodeId, ...endpointMeta(bestTarget,bestRoute.departure),
  };
}

export function findRoute(graph,start,target,options){
  const work=routeSearch(graph,start,target,options);let step;
  do{step=work.next();}while(!step.done);return step.value;
}
export async function findRouteAsync(graph,start,target,{checkpoint,...options}={}){
  const work=routeSearch(graph,start,target,options);let step;
  do{if(checkpoint)await checkpoint();step=work.next();}while(!step.done);return step.value;
}
