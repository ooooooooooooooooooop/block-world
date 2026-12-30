export {stableWalkPolicy} from './routes.mjs';
import {stableWalkPolicy,admissibleWalkCost,buildGraph,createOverlayGraph,routeProjectionsLite,findRouteAsync} from './routes.mjs';
import {ACTOR_BODY} from './actor-motion.mjs';
import {regionClearance} from './space-boundaries.mjs';
import {collectRoadBandsAsync,pairKey,segmentOverlapsCarriagewayLongitudinally,ROADSIDE_MAX_SLOPE,ROADSIDE_MAX_STEP} from './walk-road-bands.mjs';

const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const horizontal=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);

// A public approach may follow actual exterior ground, but a body touching the
// building must be supported by that space's own named public floor. A ground
// triangle underneath a private room or an unrelated level cannot satisfy it.
export function publicApproachSupport(record,p,{standingAt,floorFits}){
 const domain=record?.supportDomain;if(!domain)return standingAt(p);
 if(domain.kind!=='indoor-outdoor'||typeof domain.level!=='string'||!domain.level||domain.host?.polygon?.length<3)throw new TypeError('Invalid public approach support domain');
 const hit=standingAt({...p,bind:'outdoor-ground'});if(!hit)return null;
 const radius=ACTOR_BODY.radius+ACTOR_BODY.gap/2;
 if(floorFits({...p,y:hit.y},radius,domain.level))return hit;
 if(p.supportRole==='indoor')return null;
 return regionClearance(domain.host,p.x,p.z)>=radius?hit:null;
}

// Ground-path plans use explicit X/Z objects. Clip each source segment before
// resolving its real elevation; filtering vertices could join separate visits
// to a tile with a new chord outside the source path.
export function clipGroundWalkPath(points,bounds,heightAt){
 if(points?.length<2||typeof heightAt!=='function'||!['minX','maxX','minZ','maxZ'].every(k=>Number.isFinite(bounds?.[k]))||bounds.minX>=bounds.maxX||bounds.minZ>=bounds.maxZ||points.some(p=>![p.x,p.z].every(Number.isFinite)))throw new TypeError('Invalid ground walking path');
 const parts=[];let part=null;
 for(let i=1;i<points.length;i++){
  const a=points[i-1],b=points[i];let low=0,high=1;
  for(const [axis,min,max]of[['x',bounds.minX,bounds.maxX],['z',bounds.minZ,bounds.maxZ]]){
   const delta=b[axis]-a[axis];if(Math.abs(delta)<1e-12){if(a[axis]<min||a[axis]>max){low=1;high=0;}continue;}
   const t=[(min-a[axis])/delta,(max-a[axis])/delta].sort((a,b)=>a-b);low=Math.max(low,t[0]);high=Math.min(high,t[1]);
  }
  if(high-low<1e-9){part=null;continue;}
  const at=t=>{const x=a.x+(b.x-a.x)*t,z=a.z+(b.z-a.z)*t,y=heightAt(x,z,a.y+(b.y-a.y)*t);if(!Number.isFinite(y))throw new RangeError('Ground path requires loaded finite support height');return{x,y,z,sourceSegment:i-1,sourceT:t};},from=at(low),to=at(high);
  if(!part||horizontal(part.at(-1),from)>1e-7){part=[from];parts.push(part);}part.push(to);if(high<1-1e-9)part=null;
 }
 return parts;
}

/** Validate every loaded interval, including loaded islands beyond a missing
 * chunk. Adjacent loaded chunks share one trace so seams retain step checks.
 * Clipped road endpoints bind to the same actual finished road as the overlay.
 */
export function traceLoadedWalk(from,to,{trace,isLoaded,heightAt,chunkSize,supportRadius=0}={}){
 if(!(chunkSize>0)||!Number.isFinite(chunkSize))throw new RangeError('Invalid route chunk size');
 const cuts=new Set([0,1]),at=t=>({x:from.x+(to.x-from.x)*t,y:from.y+(to.y-from.y)*t,z:from.z+(to.z-from.z)*t});
 const offsets=supportRadius?[-supportRadius,0,supportRadius]:[0];
 const supported=p=>offsets.every(dx=>offsets.every(dz=>isLoaded({...p,x:p.x+dx,z:p.z+dz})));
 for(const axis of ['x','z']){
  const a=from[axis],b=to[axis];if(a===b)continue;
  for(const offset of offsets)for(let cell=Math.floor((Math.min(a,b)+offset)/chunkSize)+1;cell<=Math.floor((Math.max(a,b)+offset)/chunkSize);cell++){
   const t=(cell*chunkSize-offset-a)/(b-a);if(t>0&&t<1)cuts.add(t);
  }
 }
 const sorted=[...cuts].sort((a,b)=>a-b),ranges=[];
 for(let i=1;i<sorted.length;i++){
  const fromT=sorted[i-1],toT=sorted[i],loaded=supported(at((fromT+toT)/2)),last=ranges.at(-1);
  if(last?.loaded===loaded)last.toT=toT;else ranges.push({fromT,toT,loaded});
 }
 const deferred=ranges.filter(r=>!r.loaded).map(({fromT,toT})=>({fromT,toT})),checked=[];
 for(const range of ranges.filter(r=>r.loaded)){
  const bind=(t,inside)=>{
   const endpoint=at(t),loaded=supported(endpoint),p=loaded?endpoint:at(inside);
   // Chunk ownership is half-open. Its exact boundary may belong to the
   // absent neighbour; that point is pending, not a physical obstruction.
   if(!loaded&&!deferred.some(r=>t>=r.fromT&&t<=r.toT))deferred.push({fromT:t,toT:t});
   if(t!==0&&t!==1||!loaded)p.y=heightAt(p)??heightAt(at(inside))??p.y;return p;
  };
  const epsilon=Math.min(1e-7,(range.toT-range.fromT)/4),a=bind(range.fromT,range.fromT+epsilon),b=bind(range.toT,range.toT-epsilon),result=trace(a,b);
  checked.push({fromT:range.fromT,toT:range.toT,from:a,to:b,allowed:result.allowed,reason:result.reason});
  if(!result.allowed)return{...result,at:range.fromT+(range.toT-range.fromT)*(result.at??1),checked,deferred};
 }
 return{allowed:true,reason:null,checked,deferred};
}

const walkTraceCacheGraph=new WeakMap();
const alwaysCurrent=()=>true;
/** Lazy physical validation on the explicit graph, never new shortcut edges.
 * Rejected directed intervals are excluded from this query. Partial start and
 * target intervals retain their own validity and source fractional costs.
 * A cache belongs to exactly one graph/environment snapshot.
 */
export async function findWalkRoute(graph,start,target,{trace,isCurrent=alwaysCurrent,cache=new Map(),budgetMs=24,anchorId=null,...options}={}){
 if(typeof trace!=='function')throw new TypeError('A walking route requires a physical trace');
 if(!(budgetMs>0)||!Number.isFinite(budgetMs))throw new RangeError('Invalid route work budget');
 if(cache&&typeof cache.clear==='function'){
  const owner=walkTraceCacheGraph.get(cache);
  if(owner&&owner!==graph)cache.clear();
  walkTraceCacheGraph.set(cache,graph);
 }
 const excluded=new Set(),excludedEdgeIds=new Set(),evidence={attempts:0,computed:0,reused:0,rejected:[],deferred:[],yieldCount:0},now=()=>performance.now();let slice=now();
 const check=()=>{if(!isCurrent())throw new Error('navigation-environment-changed');};
 const checkpoint=async()=>{check();if(now()-slice<budgetMs)return;await new Promise(resolve=>setTimeout(resolve,0));evidence.yieldCount++;slice=now();check();};
 const key=(edgeId,fromT,toT)=>JSON.stringify([edgeId,fromT,toT]);
 const preferBands=Boolean(graph?.hasWalkingBands);
 // Generic band edges (test graphs or non-carriageway road bands lacking explicit
 // carriageway identity) retain their historical road-penalty retry. Restricted
 // motorized carriageways never flip globally: they only open per affected
 // sourceEdge mapped from a physically rejected parallel band segment.
 const isCarriagewayEdge=edge=>Boolean((edge.onCarriageway===true||edge.role==='carriageway')&&!edge.crossing);
 const hasParallelBand=edge=>Boolean(edge.hasSidewalk||edge.hasDerivedRoadside);
 const isRestrictedCarriageway=edge=>hasParallelBand(edge)&&!edge.crossing&&(edge.onCarriageway===true||edge.role==='carriageway'||edge.carriageway===true||edge.network==='road');
 // Only parallel band chains tied to a single native sourceEdge can relax onto
 // that sourceEdge's carriageway. Corner 'sidewalk-continuation' links join two
 // different bands at a junction and carry no sourceEdge, so they never qualify.
 const isRelaxableBandEdge=edge=>Boolean(edge&&edge.network==='local'&&edge.crossing!==true&&edge.sourceEdge!=null&&(edge.kind==='sidewalk'||edge.kind==='walkway'||edge.kind==='derived-roadside'));
 let hasGenericBandEdges=false;
 if(graph?._isCsr){
  const checkMeta=m=>Boolean(m&&hasParallelBand(m)&&!isRestrictedCarriageway(m));
  if(graph._isOverlay){
   if(graph.baseEdgeMetaOverrides)for(const m of graph.baseEdgeMetaOverrides.values())if(checkMeta(m)){hasGenericBandEdges=true;break;}
   if(!hasGenericBandEdges&&graph.localEdgeMeta)for(let i=0;i<graph.localEdgeMeta.length;i++)if(checkMeta(graph.localEdgeMeta[i])){hasGenericBandEdges=true;break;}
   if(!hasGenericBandEdges&&graph.base?.edgeMeta)for(const m of graph.base.edgeMeta.values())if(checkMeta(m)){hasGenericBandEdges=true;break;}
  }else if(graph.edgeMeta){
   for(const m of graph.edgeMeta.values())if(checkMeta(m)){hasGenericBandEdges=true;break;}
  }
  if(!hasGenericBandEdges&&graph._hasExternalEdgeViews?.()){
   const cached=graph._getCachedEdgeEntries?.();
   if(cached)for(const e of cached)if(e&&checkMeta(e)){hasGenericBandEdges=true;break;}
  }
 }else{
  for(const e of graph?.edges??[])if(hasParallelBand(e)&&!isRestrictedCarriageway(e)){hasGenericBandEdges=true;break;}
 }
 // Precise edge-level carriageway relaxation: only the native sourceEdge whose
 // band segment actually failed physical trace is released (all native graph
 // pieces sharing that sourceEdge). Neighbouring sourceEdges stay closed.
 const relaxedSourceEdges=new Set();
 let allowGenericBands=false;
 let bestVerifiedPoint=null,bestVerifiedDist=Infinity;
 const considerVerified=(pt,fallbackY=0)=>{
  if(!pt||!Number.isFinite(Number(pt.x))||!Number.isFinite(Number(pt.z)))return;
  const point={x:Number(pt.x),y:Number.isFinite(Number(pt.y))?Number(pt.y):fallbackY,z:Number(pt.z)};
  const d=horizontal(point,target);
  if(d<bestVerifiedDist){bestVerifiedDist=d;bestVerifiedPoint=point;}
 };
 while(true){
  await checkpoint();evidence.attempts++;
  // Snapshot relaxations so segmentAccept/edgeCost closures remain constant
  // throughout this single findRouteAsync search (stableWalkPolicy contract).
  const relaxedSourceSnapshot=new Set(relaxedSourceEdges);
  const isRelaxedCarriageway=edge=>isRestrictedCarriageway(edge)&&relaxedSourceSnapshot.has(edge.sourceEdge);
  const excludedSnapshot=new Set(excluded);
  const excludedEdgeIdsSnapshot=new Set(excludedEdgeIds);
  const allowGenericSnapshot=allowGenericBands;
  const userEdgeCost=typeof options.edgeCost==='function'?options.edgeCost:null;
  const edgeCost=(edge,dist)=>{
   let base;
   if(allowGenericSnapshot&&hasParallelBand(edge)&&!isRestrictedCarriageway(edge)){
    const genericBase=dist*6.0;
    base=userEdgeCost?userEdgeCost(edge,genericBase):genericBase;
   }else if(userEdgeCost){
    base=userEdgeCost(edge,dist);
   }else{
    base=isCarriagewayEdge(edge)?dist*2.15:dist;
   }
   // Relaxed carriageways carry an extra fixed lane deterrent so remaining open
   // sidewalks/crossings are always preferred when physically passable.
   if(preferBands&&isRelaxedCarriageway(edge))base=Math.max(base,dist*2.15)*4.0;
   return base;
  };
  const segmentAccept=(edge,fromT,toT)=>{
   if(excludedEdgeIdsSnapshot.size>0&&excludedEdgeIdsSnapshot.has(edge.id)&&excludedSnapshot.has(key(edge.id,fromT,toT)))return false;
   if(preferBands&&fromT!==toT&&hasParallelBand(edge)){
    if(isRestrictedCarriageway(edge)){if(!relaxedSourceSnapshot.has(edge.sourceEdge))return false;}
    else if(!allowGenericSnapshot)return false;
   }
   return !options.segmentAccept||options.segmentAccept(edge,fromT,toT);
  };
  const route=await findRouteAsync(graph,start,target,{
   allStarts:true,
   compareByTotalDistance:true,
   ...options,
   // Exclusions and local relaxations change only between attempts. Every
   // relaxed carriageway segment still uses positive, fixed non-negative cost.
   [stableWalkPolicy]:options[stableWalkPolicy]===true||(isCurrent===alwaysCurrent&&!userEdgeCost&&!options.segmentAccept&&!options.startAccept&&!options.targetAccept&&!options.targetEndTrace),
   [admissibleWalkCost]:!userEdgeCost,
   checkpoint,
   edgeCost,
   segmentAccept,
  });
  check();
  if(!route.reachable&&!allowGenericBands&&hasGenericBandEdges){allowGenericBands=true;continue;}
  route.anchorId=anchorId;
  route.rejectReason=route.reachable?null:evidence.rejected.at(-1)?.rejectReason??route.reason;
  if(!route.reachable){
   if(evidence.rejected.length&&route.reason==='disconnected-road-network')route.reason='physical-validation-failed';
   if(bestVerifiedPoint&&(!route.lastReachablePoint||bestVerifiedDist<(route.lastReachableDistance??Infinity))){
    route.lastReachablePoint=bestVerifiedPoint;
    route.lastReachableDistance=bestVerifiedDist;
   }
   const startToTarget=horizontal(start,target);
   const lastPt=route.lastReachablePoint;
   const remDist=Number.isFinite(route.lastReachableDistance)?route.lastReachableDistance:startToTarget;
   const movedFromStart=lastPt?horizontal(start,lastPt):0;
   const zeroProgress=!lastPt||movedFromStart<0.5||remDist>=startToTarget-0.5;
   route.remainingDistance=remDist;
   route.zeroProgress=zeroProgress;
   route.nearestPointDisabled=zeroProgress;
   return{...route,physicalValidation:evidence};
  }
  let invalid=false,prefixValid=true;const deferred=[];
  for(const segment of route.segments){
   await checkpoint();
   const edge=graph.edges[segment.edgeId];
   const onCarriageway=Boolean(edge.onCarriageway===true||edge.role==='carriageway'||(edge.network==='road'&&hasParallelBand(edge)));
   Object.assign(segment,{kind:edge.kind,role:edge.role,source:edge.source,sourceSegment:edge.sourceSegment,side:edge.side,derived:edge.derived===true,crossing:edge.crossing===true,onCarriageway});
   const k=key(segment.edgeId,segment.fromT,segment.toT);let result;
   if(cache.has(k)){result=cache.get(k);evidence.reused++;}else{
    result=await trace(segment.from,segment.to,segment);check();
    if(typeof result?.allowed!=='boolean')throw new TypeError('Invalid route physical result');
    if(!result.deferred?.length){
     cache.set(k,result);
     if(result.reverseProof&&!result.reverseProof.deferred?.length)cache.set(key(segment.edgeId,segment.toT,segment.fromT),result.reverseProof);
    }
    evidence.computed++;
   }
   if(prefixValid){
    if(result.allowed){considerVerified(segment.to,segment.from?.y??0);}
    else{considerVerified(result.last,segment.from?.y??0);considerVerified(segment.from,segment.from?.y??0);prefixValid=false;}
   }
   if(!result.allowed){
    excluded.add(k);excludedEdgeIds.add(segment.edgeId);invalid=true;
    evidence.rejected.push({...segment,anchorId,rejectReason:result.reason,reason:result.reason,at:result.last});
    // Release only the affected band's own sourceEdge native carriageway when a
    // real physical obstacle blocks the band. Never relax on a lane-shortcut
    // rejection, whose very reason is that the segment occupied a carriageway.
    if(isRelaxableBandEdge(edge)&&result.reason!=='carriageway-longitudinal-shortcut'&&edge.sourceEdge!=null){
     relaxedSourceEdges.add(edge.sourceEdge);
    }
   }
   if(result.deferred?.length)deferred.push({edgeId:segment.edgeId,sourceEdge:segment.sourceEdge,fromT:segment.fromT,toT:segment.toT,from:segment.from,to:segment.to,ranges:result.deferred});
  }
  check();if(!invalid){evidence.deferred=deferred;return{...route,physicalValidation:evidence};}
 }
}

/** An entry owns these records, just as it owns the surfaces they refer to. */
function connectionJoins(record){
 const joins=record.joins??[],ids=new Set();if(!Array.isArray(joins))throw new TypeError('Invalid walk connection joints');
 for(const j of joins){
  const validSource=j.sourcePointId!=null?typeof j.sourcePointId==='string'&&j.sourcePointId.length>0&&j.pointIndex==null:Number.isInteger(j.pointIndex)&&j.pointIndex>=0&&j.pointIndex<record.points.length;
  if(typeof j.id!=='string'||!j.id||ids.has(j.id)||typeof j.targetRecord!=='string'||!j.targetRecord||!validSource||j.targetPointIndex!=null&&(!Number.isInteger(j.targetPointIndex)||j.targetPointIndex<0)||j.targetSourcePointId!=null&&(typeof j.targetSourcePointId!=='string'||!j.targetSourcePointId||j.targetPointIndex!=null)||j.maxDistance!=null&&(!(j.maxDistance>0)||!Number.isFinite(j.maxDistance))||j.oneWay!=null&&typeof j.oneWay!=='boolean')throw new TypeError('Invalid walk connection joint');
  ids.add(j.id);
 }return joins;
}
export function registerWalkConnection(entry,record){
 if(!record.id||!record.spaceId||!record.source||!(record.width>0)||record.points?.length<2)throw new TypeError('A walk connection needs identity, source, clear width and endpoints');
 if(!record.points.every(p=>[p.x,p.y,p.z].every(Number.isFinite)))throw new TypeError('Invalid three-dimensional walk connection');
 entry.walkConnections??=[];
 if(entry.walkConnections.some(c=>c.id===record.id))throw new RangeError('Duplicate walk connection: '+record.id);
 const joins=connectionJoins(record),value={...record,owner:entry.key,points:record.points.map(p=>({...p})),...(record.joins?{joins:joins.map(j=>({...j}))}:{})};entry.walkConnections.push(value);return value;
}

/** Source coordinates are route intent. Reuse the finished-model corridor to
 * bind executable knots without rewriting the evidence-bearing source record.
 * A later whole-segment trace still decides whether knots actually connect.
 */
export function fitWalkConnection(record,{corridor,standingAt}){
 if(!corridor)return record;
 let distance=0;const bindings=[],points=[];
 for(let index=0;index<record.points.length;index++){
  const raw=record.points[index];if(index)distance+=horizontal(raw,record.points[index-1]);
  const original=standingAt(raw);if(original&&Number.isFinite(original.y)&&(raw.bind==='outdoor-ground'||Math.abs(original.y-raw.y)<=.2)){points.push({...raw,y:original.y});continue;}
  const terminal=index===0||index===record.points.length-1,inward=index===0?1:-1,adjacent=terminal?horizontal(raw,record.points[index===0?1:index-1]):0,maxInset=terminal?Math.min(ACTOR_BODY.radius+ACTOR_BODY.gap,adjacent/2):0,stations=[distance];
  for(let inset=.1;inset<maxInset;inset+=.1)stations.push(distance+inward*inset);if(maxInset>0)stations.push(distance+inward*maxInset);
  let bound=null,hadCorridor=false;
  for(const station of stations){
   const at=corridor.at(station,0),lane=at.usable?Math.max(at.minLane,Math.min(at.maxLane,0)):null;
   if(lane==null||!corridor.allows(station,lane))continue;hadCorridor=true;
   const point={...raw,x:at.x+at.nx*lane,z:at.z+at.nz*lane},support=standingAt(point);
   if(!support||!Number.isFinite(support.y)||raw.bind!=='outdoor-ground'&&Math.abs(support.y-raw.y)>.2)continue;
   point.y=support.y;bound={index,distance:station,longitudinalOffset:station-distance,lane,sourcePoint:{...raw},point};break;
  }
  if(!bound)return{...record,layoutStatus:'blocked',layoutReason:hadCorridor?'missing-fitted-support':'no-body-safe-corridor',layoutPoint:index};
  points.push(bound.point);bindings.push(bound);
 }
 return{...record,points,sourcePoints:record.points.map(p=>({...p})),layoutStatus:'fitted',layoutBasis:'same finished-model body corridor used by pedestrian lanes',pointBindings:bindings};
}

// Navigation and natural pedestrians consume the same execution knots. Source
// frames belong to the original curve and must not survive a corrected turn.
export function executionWalkPath(path,connection){
 if(connection.layoutStatus!=='fitted')return null;
 const source=connection.sourcePoints??connection.points;
 if(path.id!==connection.id||path.points.length!==source.length||path.points.some((p,i)=>distance(p,source[i])>1e-6||p.level!==source[i].level||p.sourcePointId!==source[i].sourcePointId))throw new RangeError('Walking execution/source mismatch: '+path.id);
 return{...path,points:connection.points.map(p=>({...p})),frames:null,sourcePoints:path.points.map(p=>({...p})),executionBasis:connection.layoutBasis};
}

/** Runtime overlay: source roads keep their identity, direction and costs.
 * Local contact edges exist only after a complete physical walk succeeds.
 * It does not invent a station beyond an exit's closed modeled end.
 */
export async function buildWalkNetwork(roads,connections,{trace,bodyTrace=trace,bridgeContactTrace=bodyTrace,standingAt,roadHeight,roadsideQuery=null,prepareConnections,nativeAreaEdges=new Map(),nativeAreaNodes=new Map(),sourceFootways=[],loadedRoads=[],joinRadius=24,roadRadius=150,isCurrent=()=>true,budgetMs=24}={}){
 const now=()=>performance.now(),began=now(),timings={},localNodes=[],localEdges=[],local=[],ports=new Map(),byContact=new Map(),accepted=[],rejected=[],parents=new Map();
 // Results belong to this immutable construction only. Direction and exact
 // XYZ stay in the key: stairs and stacked floors are not interchangeable.
 const traceCache=new Map(),bodyTraceCache=new Map(),standingCache=new Map(),traceChecks={requests:0,computed:0,reused:0},standingChecks={requests:0,computed:0,reused:0};
 const key=p=>JSON.stringify([p.x,p.y??null,p.z]);
 const checkedTrace=async(a,b)=>{await yieldFrame();traceChecks.requests++;const k=key(a)+'>'+key(b);if(traceCache.has(k)){traceChecks.reused++;return traceCache.get(k);}traceChecks.computed++;const value=await trace(a,b);checkCurrent();traceCache.set(k,value);return value;};
 const checkedBodyTrace=async(a,b)=>{await yieldFrame();const k=key(a)+'>'+key(b);if(bodyTraceCache.has(k))return bodyTraceCache.get(k);const value=await bodyTrace(a,b);checkCurrent();bodyTraceCache.set(k,value);return value;};
 const checkedStanding=(p,c)=>{standingChecks.requests++;const k=key(p)+'/'+(p.bind??'')+'/'+(c.supportDomain?JSON.stringify([c.owner,c.spaceId,c.supportDomain]):'');if(standingCache.has(k)){standingChecks.reused++;return standingCache.get(k);}standingChecks.computed++;const value=standingAt(p,c);standingCache.set(k,value);return value;};
 if(!(budgetMs>0)||!Number.isFinite(budgetMs))throw new RangeError('Invalid navigation work budget');
 let yieldedAt=now(),yieldCount=0,fairYieldCount=0,computeMs=0,yieldWaitMs=0,maxSliceMs=0;
 const checkCurrent=()=>{if(!isCurrent())throw new Error('navigation-environment-changed');};
 const nativeYield=typeof globalThis.scheduler?.yield==='function';
 const recordSlice=()=>{const elapsed=now()-yieldedAt;computeMs+=elapsed;maxSliceMs=Math.max(maxSliceMs,elapsed);};
 const yieldFrame=async()=>{
  checkCurrent();if(now()-yieldedAt<budgetMs)return;
  recordSlice();const waiting=now();
  // Bound the boosted continuation burst so ordinary chunk I/O and other
  // tasks can commit a new environment and invalidate this work promptly.
  if(nativeYield&&(yieldCount+1)%8!==0)await globalThis.scheduler.yield();
  else{fairYieldCount++;await new Promise(resolve=>setTimeout(resolve,0));}
  yieldWaitMs+=now()-waiting;yieldedAt=now();yieldCount++;checkCurrent();
 };
 checkCurrent();
 const preparation=prepareConnections?await prepareConnections(connections,{checkpoint:yieldFrame,trace:checkedTrace}):{connections};checkCurrent();connections=preparation.connections;timings.connectionLayout=now()-began;
 const root=id=>{let p=parents.get(id)??id;while((parents.get(p)??p)!==p)p=parents.get(p);return p;};
 const merge=(a,b)=>parents.set(root(a),root(b));
 const evidence={records:connections.map(c=>({id:c.id,spaceId:c.spaceId,kind:c.kind,owner:c.owner,source:c.source,terminal:c.terminal,levels:[...new Set(c.points.map(p=>p.level).filter(Boolean))]})),layout:preparation.evidence,accepted,rejected,traceChecks,standingChecks,roadHeightBindings:0};

 // Reuse the immutable base CSR city graph directly without cloning 114k nodes / 126k edges.
 let baseRoads=roads;
 if(!baseRoads?._isCsr){
  const rawNodes=[];
  for(const n of roads?.nodes?.values?.()??[])rawNodes.push([n.id,n.x,n.y,n.z,n]);
  const rawEdges=[];
  for(const e of roads?.edges??[])rawEdges.push([e.fromId,e.toId,e.distance,!e.reverse,e]);
  baseRoads=buildGraph({nodes:rawNodes,edges:rawEdges,snapRadius:roads?.snapRadius});
 }
 const baseN=baseRoads.nodeCount;
 let heightOverrides=null;
 if(typeof roadHeight==='function'&&baseN>0){
  const isBaseOverlay=baseRoads._isOverlay===true;
  const bx=isBaseOverlay?null:baseRoads.nodeX;
  const by=isBaseOverlay?null:baseRoads.nodeY;
  const bz=isBaseOverlay?null:baseRoads.nodeZ;
  const bNumIds=isBaseOverlay||baseRoads.nodeStrIds?null:baseRoads.nodeNumIds;
  const probe={id:0,x:0,y:0,z:0};
  for(let i=0;i<baseN;i++){
   probe.id=bNumIds?bNumIds[i]:baseRoads._getNodeId(i);
   probe.x=bx?bx[i]:baseRoads._getNodeX(i);
   probe.y=by?by[i]:baseRoads._getNodeY(i);
   probe.z=bz?bz[i]:baseRoads._getNodeZ(i);
   const y=roadHeight(probe);
   if(y!=null&&Number.isFinite(y)&&Math.abs(y-probe.y)>1e-6){
    evidence.roadHeightBindings++;
    if(!heightOverrides)heightOverrides=new Map();
    heightOverrides.set(i,y);
   }
   if((i&511)===511){
    checkCurrent();
    if(now()-yieldedAt>=budgetMs)await yieldFrame();
   }
  }
 }
 const getLiveRoadNode=id=>{
  const idx=baseRoads._lookupNodeIdx(id);
  if(idx<0)return undefined;
  const y=heightOverrides?.get(idx)??baseRoads._getNodeY(idx);
  return {id,x:baseRoads._getNodeX(idx),y,z:baseRoads._getNodeZ(idx),network:'road'};
 };
 const liveRoadNodes={
  has:id=>baseRoads._lookupNodeIdx(id)>=0,
  get:getLiveRoadNode,
 };
 timings.roadHeights=now()-began-timings.connectionLayout;
 const vertex=(raw,c)=>{
  const resolved=checkedStanding(raw,c);if(!resolved||raw.bind!=='outdoor-ground'&&Math.abs(resolved.y-raw.y)>.2){rejected.push({record:c.id,reason:'endpoint-missing-or-wrong-level',point:raw,actualY:resolved?.y});return null;}
  const p={...raw,y:resolved.y},key=[p.x,p.y,p.z].map(v=>v.toFixed(4)).join('/')+(p.nativeNodeId==null?'':'/native:'+String(p.nativeSource)+'#'+String(p.nativeNodeId));
  if(byContact.has(key)){const n=byContact.get(key);if(!n.recordIds.includes(c.id))n.recordIds.push(c.id);n.roadAccess||=raw.roadAccess;return n;}
  const n={...p,id:`walk:${local.length}`,spaceId:c.spaceId,network:'local',recordIds:[c.id]};localNodes.push([n.id,n.x,n.y,n.z,{spaceId:n.spaceId,level:n.level,network:n.network}]);local.push(n);byContact.set(key,n);return n;
 };
 const link=async(a,b,meta,check=meta.physicalValidation==='body'?checkedBodyTrace:checkedTrace)=>{
  if(!a||!b||a.id===b.id)return false;
  const forward=await check(a,b),back=meta.oneWay?null:forward.allowed?await check(b,a):null;
  checkCurrent();
  if(!forward.allowed||back&&!back.allowed){rejected.push({...meta,reason:!forward.allowed?forward.reason:back.reason,at:!forward.allowed?forward.last:back.last});return false;}
  const row={fromId:a.id,toId:b.id,distance:distance(a,b),direction:meta.oneWay===true,meta:{network:'local',...meta}},acceptance={from:a.id,to:b.id,...meta};localEdges.push(row);accepted.push(acceptance);if(!meta.oneWay)merge(a.id,b.id);return{row,acceptance};
 };
 const states=[],declaredPairs=[],joints=[];evidence.joints=joints;
 for(const c of connections){
  const state={c,joins:connectionJoins(c),points:[],parts:[]};states.push(state);
  if(c.layoutStatus==='blocked'){rejected.push({record:c.id,reason:c.layoutReason,pointIndex:c.layoutPoint});continue;}
  state.points=c.points.map(p=>vertex(p,c));
  for(let i=1;i<state.points.length;i++){const a=state.points[i-1],b=state.points[i],linked=await link(a,b,{record:c.id,kind:c.kind,source:c.source,oneWay:c.oneWay,...(c.physicalValidation?{physicalValidation:c.physicalValidation}:{})});state.parts[i-1]=linked?[{a,b,fromT:0,toT:1,linked}]:[];await yieldFrame();}
 }
 // Assembly declarations are independent of component connectivity: an existing
 // route via other floors must not erase a real doorway or landing connection.
 for(const state of states)for(const joint of state.joins){
  await yieldFrame();const c=state.c,sourceIndices=joint.sourcePointId!=null?c.points.flatMap((p,index)=>p.sourcePointId===joint.sourcePointId?[index]:[]):[joint.pointIndex],a=sourceIndices.length===1?state.points[sourceIndices[0]]:null,meta={kind:'authored-joint',joint:joint.id,record:c.id,targetRecord:joint.targetRecord,source:joint.source??c.source,oneWay:joint.oneWay};
  const reject=(reason,extra={})=>{const item={...meta,reason,...extra};rejected.push(item);joints.push({...item,status:'rejected'});};
  if(sourceIndices.length!==1){reject(sourceIndices.length?'ambiguous-joint-source-point':'missing-joint-source-point');continue;}
  const targets=states.filter(s=>s.c.id===joint.targetRecord&&s.c.spaceId===(joint.targetSpaceId??c.spaceId)&&(joint.targetOwner==null||s.c.owner===joint.targetOwner));
  if(targets.length!==1){reject(targets.length?'ambiguous-joint-target':'missing-joint-target');continue;}
  const target=targets[0];Object.assign(meta,{owner:c.owner,targetOwner:target.c.owner,spaceId:c.spaceId,targetSpaceId:target.c.spaceId});declaredPairs.push([c.id,target.c.id]);if(!a){reject('joint-source-unavailable');continue;}
  let candidate;
  if(joint.targetSourcePointId!=null){const matches=target.c.points.flatMap((p,index)=>p.sourcePointId===joint.targetSourcePointId?[index]:[]);if(matches.length!==1){reject(matches.length?'ambiguous-joint-source-point':'missing-joint-source-point');continue;}const index=matches[0],p=target.points[index];if(p)candidate={p,index:Math.max(0,index-1),t:index?1:0};}
  else if(joint.targetPointIndex!=null){const p=target.points[joint.targetPointIndex];if(p)candidate={p,index:Math.max(0,joint.targetPointIndex-1),t:joint.targetPointIndex?1:0};}
  else for(let i=1;i<target.points.length;i++){
   const p=target.points[i-1],q=target.points[i];if(!p||!q)continue;
   const dx=q.x-p.x,dy=q.y-p.y,dz=q.z-p.z,t=Math.max(0,Math.min(1,((a.x-p.x)*dx+(a.y-p.y)*dy+(a.z-p.z)*dz)/(dx*dx+dy*dy+dz*dz||1))),point={x:p.x+dx*t,y:p.y+dy*t,z:p.z+dz*t,level:p.level===q.level?p.level:undefined,roadAccess:false};
   if(!candidate||distance(a,point)<distance(a,candidate.p))candidate={p:point,index:i-1,t};
  }
  if(!candidate){reject('joint-target-unavailable');continue;}
  if(distance(a,candidate.p)>(joint.maxDistance??joinRadius)){reject('joint-target-too-far',{distance:distance(a,candidate.p)});continue;}
  const support=checkedStanding(candidate.p,target.c);if(!support||Math.abs(support.y-candidate.p.y)>.2){reject('joint-target-missing-or-wrong-level');continue;}const resolved={...candidate.p,y:support.y},existing=byContact.get([resolved.x,resolved.y,resolved.z].map(v=>v.toFixed(4)).join('/')),p=existing??resolved,forward=await checkedTrace(a,p),back=joint.oneWay?null:forward.allowed?await checkedTrace(p,a):null;
  if(!forward.allowed||back&&!back.allowed){reject(!forward.allowed?forward.reason:back.reason,{at:!forward.allowed?forward.last:back.last});continue;}
  const pieces=target.parts[candidate.index]??[],piece=pieces.find(s=>candidate.t>s.fromT+1e-7&&candidate.t<s.toT-1e-7),atSplit=pieces.some(s=>Math.abs(candidate.t-s.fromT)<=1e-7||Math.abs(candidate.t-s.toT)<=1e-7);let splitAllowed=true;
  if(candidate.t>1e-7&&candidate.t<1-1e-7&&!piece&&!atSplit){reject('joint-target-segment-unavailable');continue;}
  if(piece){for(const [u,v]of [[piece.a,p],[p,piece.b],...(!target.c.oneWay?[[p,piece.a],[piece.b,p]]:[])]){const result=await checkedTrace(u,v);if(!result.allowed){reject(result.reason,{at:result.last,targetSegment:candidate.index});splitAllowed=false;break;}}if(!splitAllowed)continue;}
  const b=vertex(p,target.c);if(!b){reject('joint-target-unavailable');continue;}
  if(piece&&b.id!==piece.a.id&&b.id!==piece.b.id){
   localEdges.splice(localEdges.indexOf(piece.linked.row),1);accepted.splice(accepted.indexOf(piece.linked.acceptance),1);
   const left=await link(piece.a,b,{record:target.c.id,kind:target.c.kind,source:target.c.source,oneWay:target.c.oneWay}),right=await link(b,piece.b,{record:target.c.id,kind:target.c.kind,source:target.c.source,oneWay:target.c.oneWay});
   pieces.splice(pieces.indexOf(piece),1,{a:piece.a,b,fromT:piece.fromT,toT:candidate.t,linked:left},{a:b,b:piece.b,fromT:candidate.t,toT:piece.toT,linked:right});
  }
  const linked=a.id===b.id?true:await link(a,b,meta);if(!linked){reject('joint-physical-link-rejected');continue;}
  joints.push({...meta,status:'accepted',from:a.id,to:b.id,fromPoint:{x:a.x,y:a.y,z:a.z},targetPoint:{x:b.x,y:b.y,z:b.z},targetSegment:candidate.index,targetT:candidate.t,coincident:a.id===b.id});
 }
 timings.authoredPaths=now()-began-timings.connectionLayout-timings.roadHeights;
 // Join short visible contacts, never all nodes sharing a textual floor name.
 // Crossing stairs/floors at the same XZ still need a complete standing walk.
 // A closed, stacked route may opt out of proximity contacts: its identical
 // XYZ mouths are already shared vertices, as are any authored joints.
 const contacts=[],bodyRecords=new Set(connections.filter(c=>c.physicalValidation==='body').map(c=>c.id)),coincidentOnly=new Set(connections.filter(c=>c.contactPolicy==='coincident-only').map(c=>c.id));
 for(let i=0;i<local.length;i++)for(let j=i+1;j<local.length;j++){
  const a=local[i],b=local[j];if(horizontal(a,b)>joinRadius||distance(a,b)<.01)continue;
  if(a.recordIds.some(id=>coincidentOnly.has(id))||b.recordIds.some(id=>coincidentOnly.has(id)))continue;
  if(declaredPairs.some(([from,to])=>a.recordIds.includes(from)&&b.recordIds.includes(to)||a.recordIds.includes(to)&&b.recordIds.includes(from)))continue;
  if(a.recordIds.some(id=>bodyRecords.has(id)&&b.recordIds.includes(id)))continue;
  if(a.recordIds.some(id=>b.recordIds.includes(id)&&connections.find(c=>c.id===id)?.oneWay))continue;
  contacts.push({a,b,distance:distance(a,b)});
 }
 contacts.sort((a,b)=>a.distance-b.distance);
 for(const {a,b}of contacts)if(root(a.id)!==root(b.id)){await link(a,b,{kind:'verified-contact',basis:'necessary contact between authored path components; loaded-model physical walk, not a surveyed footway',...([...a.recordIds,...b.recordIds].some(id=>bodyRecords.has(id))?{physicalValidation:'body'}:{})});await yieldFrame();}
 timings.localContacts=now()-began-timings.connectionLayout-timings.roadHeights-timings.authoredPaths;
 // Explicit area anchors attach only to the identical original source node.
 // The full actor is checked in both directions before adding this contact.
 for(const n of local){
  if(n.nativeNodeId==null)continue;
  const target=getLiveRoadNode(n.nativeNodeId),meta={kind:'native-area-contact',sourceNodeId:n.nativeNodeId,record:n.recordIds[0]},proof=nativeAreaNodes.get(String(n.nativeSource)+'#'+String(n.nativeNodeId));
  if(!proof||proof.id!==n.nativeNodeId||horizontal(n,proof)>.02){rejected.push({...meta,reason:'unverified-native-anchor'});continue;}
  if(!target||horizontal(n,target)>.02||Math.abs(n.y-target.y)>.2){rejected.push({...meta,reason:'native-anchor-mismatch'});continue;}
  const forward=await checkedBodyTrace(n,target),back=forward.allowed?await checkedBodyTrace(target,n):null;
  if(!forward.allowed||!back?.allowed){rejected.push({...meta,reason:!forward.allowed?forward.reason:back.reason});continue;}
  localEdges.push({fromId:n.id,toId:target.id,distance:distance(n,target),direction:false,meta:{network:'local',...meta}});accepted.push({from:n.id,to:target.id,...meta});
 }
 // Roads use their own finished surfaces, never an overlapping mall floor.
 // Test each proposed attachment all the way to the physical road surface.
 const roadCandidates=[];
 for(const n of local){
  if(!n.roadAccess)continue;
  const candidates=routeProjectionsLite(baseRoads,n,roadRadius);
  const comp=root(n.id);
  for(let ci=0;ci<candidates.length;ci++){
   const p=candidates[ci];
   const y=roadHeight(p.point);if(!Number.isFinite(y)||Math.abs(y-n.y)>1.25)continue;
   p.point.y=y;
   roadCandidates.push({n,p,point:p.point,dist:distance(n,p.point),component:comp});
  }
  await yieldFrame();
 }
 // Reuse precomputed base CSR connected component IDs & sizes in O(roadCandidates) (vs 126k Union-Find!).
 if(roadCandidates.length){
  for(const c of roadCandidates){
   const uIdx=c.p.uIdx!=null?c.p.uIdx:baseRoads._lookupNodeIdx(c.p.edge.fromId);
   const comp=uIdx>=0?baseRoads._getCompId(uIdx):c.p.edge.fromId;
   c.roadComp=comp;
   c.roadCompSize=uIdx>=0?baseRoads._getCompSize(comp):1;
  }
 }
 roadCandidates.sort((a,b)=>a.dist-b.dist);
 const attached=new Map(),attachedEndpoints=new Map(),attachedEndpointCoords=new Map(),attachedRoadComps=new Map(),maxRoadCompSize=new Map(),usedContacts=new Set();
 const maxCandidateCompSize=new Map();
 for(const c of roadCandidates){
  const prev=maxCandidateCompSize.get(c.component)??0;
  if((c.roadCompSize??1)>prev)maxCandidateCompSize.set(c.component,c.roadCompSize??1);
 }
 // Give distinct public endpoints their first physical road contact before
 // using the second slot on another road at an already connected endpoint.
 // Prefer connecting to a distinct/larger road component so isolated stubs
 // cannot starve a local component of its real city road connection.
 const tryAttach=async({n,p,point,component,roadComp,roadCompSize:compSize})=>{
  const contactKey=n.id+':'+p.edge.id+':'+p.t.toFixed(8);
  if(usedContacts.has(contactKey))return false;
  const needsBody=n.recordIds.some(id=>bodyRecords.has(id));
  const bridgeSidewalk=n.level==='bridge-sidewalk';
  const traceContact=bridgeSidewalk?bridgeContactTrace:needsBody?checkedBodyTrace:checkedTrace;
  const key=p.edge.id+':'+p.t.toFixed(8),existing=ports.get(key);
  const port=existing??{...point,id:`road-contact:${key}`,edge:p.edge,t:p.t};
  const forward=await traceContact(n,port),back=forward.allowed?await traceContact(port,n):null;
  await yieldFrame();
  if(!forward.allowed||!back?.allowed)return false;
  // Bridge contacts have a finer sweep spacing than the general trace cache.
  const check=bridgeSidewalk?(a=>a===n?forward:back):traceContact;
  if(!await link(n,port,{kind:'road-contact',roadEdge:p.edge.id,basis:'source road projection on finished road; loaded-model physical walk',...(needsBody?{physicalValidation:'body'}:{})},check))return false;
  if(!existing){ports.set(key,port);localNodes.push([port.id,port.x,port.y,port.z,{network:'road'}]);}
  attached.set(component,(attached.get(component)??0)+1);
  const endpoints=attachedEndpoints.get(component)??new Set();endpoints.add(n.id);attachedEndpoints.set(component,endpoints);
  const coords=attachedEndpointCoords.get(component)??[];coords.push(n);attachedEndpointCoords.set(component,coords);
  const comps=attachedRoadComps.get(component)??new Set();if(roadComp!=null)comps.add(roadComp);attachedRoadComps.set(component,comps);
  maxRoadCompSize.set(component,Math.max(maxRoadCompSize.get(component)??0,compSize??1));
  usedContacts.add(contactKey);
  return true;
 };
 for(const pass of [0,1,2,3,4])for(const item of roadCandidates){
  const {n,point,component,roadComp,roadCompSize:compSize}=item;
  const count=attached.get(component)??0;
  const endpoints=attachedEndpoints.get(component)??new Set();
  const comps=attachedRoadComps.get(component)??new Set();
  if(pass===0){if(count>=2||endpoints.has(n.id))continue;}
  else if(pass===1){if(count>=2||comps.has(roadComp))continue;}
  else if(pass===2){if(count>=2)continue;}
  else if(pass===3){
   const bestAttached=maxRoadCompSize.get(component)??0;
   const targetMax=maxCandidateCompSize.get(component)??0;
   if(bestAttached>=targetMax||(compSize??1)<=bestAttached||comps.has(roadComp))continue;
  }
  else{
   // Long multi-entrance street precincts (e.g. historic pedestrian streets merged
   // with landmark thresholds) need physically verified street contacts at distant
   // roadAccess entrances so pedestrians are not forced to overshoot and backtrack.
   if(endpoints.has(n.id)||item.dist>25)continue;
   const coords=attachedEndpointCoords.get(component)??[];
   if(coords.some(p=>horizontal(p,n)<40))continue;
  }
  await tryAttach(item);
 }
 timings.roadContacts=now()-began-timings.connectionLayout-timings.roadHeights-timings.authoredPaths-timings.localContacts;
 const assemblyBegan=now();
 const portGroups=new Map();for(const p of ports.values()){if(!portGroups.has(p.edge.id))portGroups.set(p.edge.id,[]);portGroups.get(p.edge.id).push(p);}
 // Bind loaded ribbon geometry across consecutive non-null native graph node
 // spans (retaining all intermediate interpolated points and frames), mark
 // motorized carriageways independently of sidewalk presence, and generate
 // verified scene-derived roadside safety bands for unknown-sidewalk roads.
 const {bandsByPair,carriagewayPairs,stats:roadBandStats}=await collectRoadBandsAsync(loadedRoads,{liveRoadNodes,roadHeight,roadsideQuery,checkpoint:yieldFrame});
 evidence.roadBands=roadBandStats;
 timings.roadBands=now()-assemblyBegan;
 const bandNodes=new Map(),bandEdges=new Map(),bandEndpointsByNode=new Map();
 let bandMidCounter=0,bandPortNodeCounter=0;
 const continuationEdges=new Set();
 // Transverse curb/sidewalk connector validation: never creates a longitudinal
 // carriageway link, and requires physical clearance on the finished scene.
 const checkCurbLinkSeg=(a,b)=>{
  const hDist=horizontal(a,b),dy=Math.abs(a.y-b.y);
  if(dy>ROADSIDE_MAX_STEP||(hDist>0.05&&dy/hDist>ROADSIDE_MAX_SLOPE))return false;
  if(Array.isArray(loadedRoads)&&loadedRoads.length&&segmentOverlapsCarriagewayLongitudinally(a,b,loadedRoads))return false;
  if(roadsideQuery){
   const mid={x:(a.x+b.x)/2,y:(a.y+b.y)/2,z:(a.z+b.z)/2};
   if(typeof roadsideQuery.isWater==='function'&&roadsideQuery.isWater(mid))return false;
   if(typeof roadsideQuery.isBlocked==='function'&&roadsideQuery.isBlocked(mid))return false;
   if(typeof roadsideQuery.occupancyAt==='function'&&roadsideQuery.occupancyAt(mid))return false;
   if(typeof roadsideQuery.segmentClear==='function'&&!roadsideQuery.segmentClear(a,b))return false;
  }
  return true;
 };
 const checkCornerSeg=checkCurbLinkSeg;
 let bandCornerCounter=0;

 // Identify ONLY the base road edges actually affected by ports, nativeAreaEdges,
 // carriagewayPairs, or bandsByPair — avoiding iterating all 126k city edges!
 const affectedBaseEdgeSet=new Set();
 for(const edgeId of portGroups.keys())affectedBaseEdgeSet.add(edgeId);
 const resolveKeyNodeIdx=part=>{
  const asNum=Number(part);
  if(Number.isFinite(asNum)&&String(asNum)===part){
   const idx=baseRoads._lookupNodeIdx(asNum);
   if(idx>=0)return idx;
  }
  return baseRoads._lookupNodeIdx(part);
 };
 const addBaseEdgesForPairKey=pk=>{
  const slash=pk.indexOf('/');
  if(slash>0&&pk.indexOf('/',slash+1)===-1){
   const uIdx=resolveKeyNodeIdx(pk.slice(0,slash));
   const vIdx=resolveKeyNodeIdx(pk.slice(slash+1));
   if(uIdx>=0&&vIdx>=0){
    const adjHead=baseRoads.adjHead,adjTo=baseRoads.adjTo,adjEdge=baseRoads.adjEdge;
    if(adjHead){
     for(let k=adjHead[uIdx],end=adjHead[uIdx+1];k<end;k++){
      if(adjTo[k]===vIdx)affectedBaseEdgeSet.add(adjEdge[k]>>>1);
     }
     for(let k=adjHead[vIdx],end=adjHead[vIdx+1];k<end;k++){
      if(adjTo[k]===uIdx)affectedBaseEdgeSet.add(adjEdge[k]>>>1);
     }
    }
    return;
   }
  }
  // Fallback for composite node IDs containing '/'
  for(let e=0;e<baseRoads.edgeCount;e++){
   const fId=baseRoads._getNodeId(baseRoads.edgeFrom[e]),tId=baseRoads._getNodeId(baseRoads.edgeTo[e]);
   if(pairKey(fId,tId)===pk)affectedBaseEdgeSet.add(e);
  }
 };
 for(const pk of nativeAreaEdges.keys())addBaseEdgesForPairKey(pk);
 for(const pk of carriagewayPairs.keys())addBaseEdgesForPairKey(pk);
 for(const pk of bandsByPair.keys())addBaseEdgesForPairKey(pk);
 const affectedBaseEdges=[...affectedBaseEdgeSet].sort((a,b)=>a-b);

 const replacedBaseEdges=new Set();
 const baseEdgeMetaOverrides=new Map();
 let sourceEdges=0;
 for(const eId of affectedBaseEdges){
  if(++sourceEdges%512===0)await yieldFrame();
  const uIdx=baseRoads.edgeFrom[eId],vIdx=baseRoads.edgeTo[eId];
  const eFromId=baseRoads._getNodeId(uIdx),eToId=baseRoads._getNodeId(vIdx);
  const eDist=baseRoads.edgeDist[eId];
  const eReverse=(baseRoads.edgeFlags[eId]&2)!==0;
  const baseMeta=baseRoads.edgeMeta?.get(eId);
  const pk=pairKey(eFromId,eToId);
  const area=nativeAreaEdges.get(pk);
  const cw=carriagewayPairs.get(pk);
  const source={
   network:'road',
   sourceEdge:eId,
   ...(cw?{role:'carriageway',carriageway:true,onCarriageway:true,carriagewayLength:eDist,...(cw.width!=null?{carriagewayWidth:cw.width}:{}),...(cw.lanes!=null?{lanes:cw.lanes}:{})}:{}),
   ...(baseMeta?.sourceBinding?{sourceBinding:baseMeta.sourceBinding,physicalValidation:baseMeta.physicalValidation}:{}),
   ...(area?{sourceBinding:area,physicalValidation:'required-at-runtime'}:{}),
  };
  const chainsForEdge=[];
  for(const span of bandsByPair.get(pk)??[]){
   const chainRows=[];
   const {ids,points,road,band,startIdx}=span;
   const forwardOrder=ids[0]===eFromId;
   const orderedPoints=forwardOrder?points:[...points].reverse();
   const orderedIds=forwardOrder?ids:[ids[1],ids[0]];
   const baseBandMeta={
    network:'local',
    kind:band.role,
    role:band.role,
    side:band.side,
    derived:band.derived===true,
    ...(band.basis?{basis:band.basis}:{}),
    onCarriageway:false,
    sourceEdge:eId,
    source:road.sourceKey??road.id,
   };
   const ensureEndpoint=(nativeId,p)=>{
    const nodeKey=JSON.stringify([road.id,band.side,band.role,nativeId,p.x.toFixed(4),p.y.toFixed(4),p.z.toFixed(4)]);
    if(!bandNodes.has(nodeKey)){
     const id='walk-band:'+bandNodes.size;
     bandNodes.set(nodeKey,id);
     localNodes.push([id,p.x,p.y,p.z,{network:'local',kind:band.role,side:band.side}]);
     localEdges.push({fromId:nativeId,toId:id,distance:distance(getLiveRoadNode(nativeId),p),direction:false,meta:{...baseBandMeta,kind:'band-crossing',crossing:true}});
     if(!bandEndpointsByNode.has(nativeId))bandEndpointsByNode.set(nativeId,[]);
     bandEndpointsByNode.get(nativeId).push({id,point:p,roadId:road.id,side:band.side,role:band.role,derived:band.derived===true});
    }
    return bandNodes.get(nodeKey);
   };
   const chainIds=[ensureEndpoint(orderedIds[0],orderedPoints[0])];
   for(let m=1;m<orderedPoints.length-1;m++){
    const p=orderedPoints[m];
    const midId='walk-band-mid:'+(bandMidCounter++);
    localNodes.push([midId,p.x,p.y,p.z,{network:'local',kind:band.role,side:band.side}]);
    chainIds.push(midId);
   }
   chainIds.push(ensureEndpoint(orderedIds[1],orderedPoints[orderedPoints.length-1]));
   for(let m=1;m<chainIds.length;m++){
    const aId=chainIds[m-1],bId=chainIds[m];
    const pA=orderedPoints[m-1],pB=orderedPoints[m];
    const ek=JSON.stringify([aId,bId,eId,m]);
    if(!bandEdges.has(ek)){
     const sourceSegment=forwardOrder?startIdx+m-1:span.endIdx-m;
     const rowIdx=localEdges.length;
     chainRows.push(rowIdx);
     localEdges.push({fromId:aId,toId:bId,distance:distance(pA,pB),direction:!eReverse,meta:{...baseBandMeta,sourceSegment}});
     bandEdges.set(ek,rowIdx);
    }else{
     chainRows.push(bandEdges.get(ek));
    }
   }
   chainsForEdge.push({ids:chainIds,points:orderedPoints,side:band.side,role:band.role,rowIndices:chainRows});
   if(band.derived===true)source.hasDerivedRoadside=true;
   else source.hasSidewalk=true;
  }
  const group=portGroups.get(eId);
  // Road-contact ports sit on the native centreline; attach each port laterally
  // to its parallel band chain by perpendicular polyline projection (splitting
  // the band segment when interior) so curb access never requires riding native
  // carriageway edges or taking long diagonal links to distant band vertices.
  if(group&&chainsForEdge.length){
   for(const p of group){
    const portNode={x:p.x,y:p.y,z:p.z};
    for(const ch of chainsForEdge){
     let best=null;
     for(let m=0;m<ch.points.length-1;m++){
      const a=ch.points[m],b=ch.points[m+1],dx=b.x-a.x,dz=b.z-a.z,len2=dx*dx+dz*dz;
      const t=len2>1e-8?Math.max(0,Math.min(1,((portNode.x-a.x)*dx+(portNode.z-a.z)*dz)/len2)):0;
      const q={x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:a.z+(b.z-a.z)*t};
      const d=horizontal(portNode,q);
      if(!best||d<best.d-1e-6)best={m,t,q,d};
     }
     if(!best||best.d>26||Math.abs(best.q.y-portNode.y)>1.25)continue;
     let qId,qPoint;
     if(best.t<=1e-5){qId=ch.ids[best.m];qPoint=ch.points[best.m];}
     else if(best.t>=1-1e-5){qId=ch.ids[best.m+1];qPoint=ch.points[best.m+1];}
     else{
      qId='walk-band-port:'+(bandPortNodeCounter++);qPoint=best.q;
      const m=best.m,rowIdx=ch.rowIndices[m],oldRow=localEdges[rowIdx];
      if(rowIdx==null||!oldRow)continue;
      localNodes.push([qId,qPoint.x,qPoint.y,qPoint.z,{network:'local',kind:ch.role,side:ch.side}]);
      const leftId=ch.ids[m],rightId=ch.ids[m+1],leftPt=ch.points[m],rightPt=ch.points[m+1];
      ch.ids.splice(m+1,0,qId);ch.points.splice(m+1,0,qPoint);
      localEdges[rowIdx]={fromId:leftId,toId:qId,distance:distance(leftPt,qPoint),direction:oldRow.direction,meta:{...oldRow.meta}};
      const rightIndex=localEdges.length;
      localEdges.push({fromId:qId,toId:rightId,distance:distance(qPoint,rightPt),direction:oldRow.direction,meta:{...oldRow.meta}});
      ch.rowIndices.splice(m+1,0,rightIndex);
     }
     const ck='port-link:'+p.id+'|'+qId;
     if(continuationEdges.has(ck))continue;
     continuationEdges.add(ck);bandEdges.set(ck,-1);
     localEdges.push({fromId:p.id,toId:qId,distance:distance(portNode,qPoint),direction:false,meta:{network:'local',kind:'band-crossing',role:'band-crossing',crossing:true,onCarriageway:false,sourceEdge:eId,side:ch.side,curbAccess:true}});
    }
   }
  }
  if(!group){
   baseEdgeMetaOverrides.set(eId,source);
   continue;
  }
  replacedBaseEdges.add(eId);
  const chain=[{id:eFromId,t:0},...group.sort((a,b)=>a.t-b.t),{id:eToId,t:1}];
  for(let i=1;i<chain.length;i++){
   const segDist=eDist*(chain[i].t-chain[i-1].t);
   localEdges.push({
    fromId:chain[i-1].id,toId:chain[i].id,distance:segDist,direction:!eReverse,
    meta:{...source,...(source.carriageway?{carriagewayLength:segDist}:{})},
    reuseBaseSlot:i===1?eId:null,
   });
  }
 }
 for(const [nativeId,endpoints] of bandEndpointsByNode){
  if(endpoints.length<2)continue;
  const center=getLiveRoadNode(nativeId);
  if(!center)continue;
  for(let i=0;i<endpoints.length;i++){
   for(let j=i+1;j<endpoints.length;j++){
    const u=endpoints[i],v=endpoints[j];
    if(u.id===v.id||(u.roadId===v.roadId&&u.side===v.side&&u.role===v.role))continue;
    const d=distance(u.point,v.point);
    if(d>16)continue;
    const ux=u.point.x-center.x,uz=u.point.z-center.z;
    const vx=v.point.x-center.x,vz=v.point.z-center.z;
    const uLen=Math.hypot(ux,uz),vLen=Math.hypot(vx,vz);
    const cos=(uLen>1e-6&&vLen>1e-6)?(ux*vx+uz*vz)/(uLen*vLen):1;
    const sameCorner=d<=0.05||cos>=-0.15;
    if(!sameCorner)continue;
    const ck=[u.id,v.id].sort().join('|');
    if(continuationEdges.has(ck))continue;
    const contMeta={network:'local',kind:'sidewalk-continuation',role:'sidewalk',onCarriageway:false,crossing:false,sourceNodeId:nativeId};
    if(d>0.5&&Math.abs(cos)<=0.7&&uLen>1&&vLen>1){
     const rawCorner={x:center.x+ux+vx,y:(u.point.y+v.point.y)/2,z:center.z+uz+vz};
     const cy=typeof (roadsideQuery?.surfaceAt??roadHeight)==='function'?(roadsideQuery?.surfaceAt??roadHeight)(rawCorner):rawCorner.y;
     const corner=Number.isFinite(cy)&&Math.abs(cy-rawCorner.y)<=1.25?{...rawCorner,y:cy}:null;
     const cornerClear=corner&&(!roadsideQuery||(
      !(typeof roadsideQuery.isWater==='function'&&roadsideQuery.isWater(corner))&&
      !(typeof roadsideQuery.isBlocked==='function'&&roadsideQuery.isBlocked(corner))&&
      !(typeof roadsideQuery.occupancyAt==='function'&&roadsideQuery.occupancyAt(corner))
     ))&&checkCornerSeg(u.point,corner)&&checkCornerSeg(corner,v.point);
     if(cornerClear){
      const cid='walk-band-corner:'+(bandCornerCounter++);
      localNodes.push([cid,corner.x,corner.y,corner.z,{network:'local',kind:'sidewalk-continuation'}]);
      localEdges.push({fromId:u.id,toId:cid,distance:distance(u.point,corner),direction:false,meta:contMeta});
      localEdges.push({fromId:cid,toId:v.id,distance:distance(corner,v.point),direction:false,meta:contMeta});
      continuationEdges.add(ck);
      bandEdges.set('cont:'+ck,-1);
      continue;
     }
    }
    if(!checkCornerSeg(u.point,v.point))continue;
    continuationEdges.add(ck);
    localEdges.push({fromId:u.id,toId:v.id,distance:d,direction:false,meta:contMeta});
    bandEdges.set('cont:'+ck,-1);
   }
  }
 }
 for(const source of sourceFootways){
  const a=getLiveRoadNode(source.from),b=getLiveRoadNode(source.to);
  if(a&&b)localEdges.push({fromId:a.id,toId:b.id,distance:distance(a,b),direction:false,meta:{network:'road',sourceBinding:source,physicalValidation:'required-at-runtime'}});
 }
 const graph=createOverlayGraph(baseRoads,{
  heightOverrides,
  baseEdgeMetaOverrides,
  replacedBaseEdges,
  localNodes,
  localEdges,
  baseDefaultNodeNetwork:'road',
  hasWalkingBands:bandEdges.size>0,
  snapRadius:baseRoads.snapRadius,
 });
 checkCurrent();recordSlice();timings.graphAssembly=now()-assemblyBegan;
 timings.total=now()-began;evidence.timings=timings;evidence.yieldCount=yieldCount;evidence.scheduling={budgetMs,method:nativeYield?'scheduler.yield+timer-fairness':'setTimeout',fairYieldEvery:8,fairYieldCount,computeMs,yieldWaitMs,maxSliceMs};
 evidence.localNodes=local.length;evidence.roadContacts=ports.size;evidence.localEdges=localEdges.filter(e=>e.meta?.network==='local').length;
 return {graph,evidence,connections};
}
