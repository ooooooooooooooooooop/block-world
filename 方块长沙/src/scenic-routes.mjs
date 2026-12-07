import {SCENIC_DATA} from './scenic-data.mjs';
import {CITY_ITINERARIES,sculptureView} from './itineraries.mjs';
import {registerWalkConnection,clipGroundWalkPath} from './walk-connections.mjs';

export {SCENIC_DATA};
export const scenicAreaFor=poi=>SCENIC_DATA.areas.find(a=>a.poiId===poi?.id||a.objectId===poi?.objectId||a.id===poi?.scenicAreaId)??null;
export const scenicOwnsPoi=poi=>SCENIC_DATA.areas.some(a=>a.poiId===poi.id);
export function scenicForestAppearance(x,z,y){
 const area=SCENIC_DATA.areas.find(a=>x>a.bounds[0]&&x<a.bounds[1]&&z>a.bounds[2]&&z<a.bounds[3]);
 if(!area||area.id==='yuelu-mountain'&&y<90)return null;
 return {kind:'tree',profile:'woodland-tree',variant:'mature-broadleaf',dimensions:{height:area.id==='yuelu-mountain'?16:11,crownDiameter:area.id==='yuelu-mountain'?12:8,trunkDiameter:.55}};
}
const anchorId=(area,stop)=>area.id+':'+stop.id+':arrival';
const cityStops=CITY_ITINERARIES.flatMap(theme=>theme.stops);
const cityStopByKey=new Map(cityStops.map(stop=>[stop.key,stop]));
export const scenicSourceFootways=SCENIC_DATA.areas.flatMap(area=>area.sourceEdges??[]);
const sourceFootwayKeys=new Set(scenicSourceFootways.map(edge=>edge.sourceKey));

export function scenicFootwayElevations(entries){
 const elevations=new Map();
 for(const entry of entries)for(const road of entry.roads){
  if(!sourceFootwayKeys.has(road.sourceKey??'way/'+road.id))continue;
  const band=road.crossSection.bands.find(b=>b.role==='walkway');
  if(!band)continue;
  for(const [i,id] of (road.nativeNodeIds??[]).entries()){
   if(id==null)continue;
   elevations.set(id,road.points[i].y+band.y);
  }
 }
 return elevations;
}

// Navigation may use a retained source walking node before the tile is loaded.
// Arrival always requires its loaded, physically qualified counterpart below.
function registeredDestinations(poi,bindings){
 const requested=poi.itineraryStopKey??poi.destinationAnchorId;
 const cityStop=cityStopByKey.get(requested);
 if(cityStop&&cityStop.poiId===poi.id){
  const current=bindings.get(cityStop.poiId)?.anchors.get(cityStop.key);
  return [current?structuredClone(current):{
   id:cityStop.key,role:cityStop.role,world:{...cityStop.destination.world},public:null,
   sourceVersion:cityStop.sourceVersion,
  }];
 }
 const area=scenicAreaFor(poi);if(!area)return [];
 return area.stops.filter(stop=>!requested||anchorId(area,stop)===requested).map(stop=>{
  const id=anchorId(area,stop),current=bindings.get(area.poiId)?.anchors.get(id);
  if(current)return {...current,objectId:area.objectId};
  return {id,role:stop.role,objectId:area.objectId,world:{...stop.world},connectionId:null,public:null,source:{url:area.source,graphNode:stop.nodeId},sourceVersion:SCENIC_DATA.version,qualification:'source-walking-node-awaiting-loaded-support'};
 });
}

export function scenicCandidates(poi,bindings){
 return registeredDestinations(poi,bindings).filter(anchor=>anchor.public===true);
}

// With a planner, evaluate the complete walk to each supported arrival.
// Without one the synchronous legacy lookup supplies an anchor for streaming.
export function scenicDestination(poi,from,bindings,plan){
 const registered=registeredDestinations(poi,bindings),publicAnchors=registered.filter(a=>a.public===true);
 if(!plan)return publicAnchors[0]??registered[0]??null;
 return (async()=>{
  let best=null;
  for(const anchor of publicAnchors){
   const route=await plan(anchor,from);
   if(route?.reachable&&Number.isFinite(route.distance)&&(!best||route.distance<best.route.distance))best={...anchor,route};
  }
  return best;
 })();
}

export function registerCityScenicPlaces(entry,bindings,standingAt,bodyWalk){
 for(const stop of cityStops){
  const node=stop.destination.world;
  if(node.x<entry.originX||node.x>=entry.originX+entry.terrain.size||
     node.z<entry.originZ||node.z>=entry.originZ+entry.terrain.size)continue;
  const place=bindings.get(stop.poiId);
  if(!place)continue;
  const observation=stop.observationId?place.anchors.get(stop.observationId):null;
  if(stop.observationId&&(!observation?.public||observation.owner!==entry.key))continue;
  const support=standingAt(stop.nodeId===4431625168?{...node,bind:'outdoor-ground'}:node);
  if(!support)continue;
  const approach={...node,y:support.y};
  const world=observation?.world??approach;
  if(!standingAt(world)||!bodyWalk(approach,world).allowed)continue;
  const source={graphNode:stop.nodeId,graph:'data/graph.json',
    ...(observation?{observationId:observation.id,observationSource:observation.source}:{})};
  bindings.addAnchor(place.objectId,{id:stop.key,role:stop.role,world,owner:entry.key,
    public:true,connectionId:null,approach,source,sourceVersion:stop.sourceVersion,
    ...(stop.destination.viewTarget?{viewTarget:stop.destination.viewTarget}:{}),
    ...(Number.isFinite(stop.destination.pitch)?{pitch:stop.destination.pitch}:{})});
 }
}

export function cityScenicDeparture(from,bindings,canReach){
 for(const stop of cityStops){
  if(!stop.observationId)continue;
  const anchor=bindings.get(stop.poiId)?.anchors.get(stop.key);
  if(!isScenicArrival(from,anchor,canReach)||!canReach(anchor.world,anchor.approach))continue;
  return anchor;
 }
 return null;
}

export function isScenicArrival(from,anchor,canReach){
 return anchor?.public===true&&Math.hypot(from.x-anchor.world.x,from.z-anchor.world.z)<=4&&
  Math.abs(from.y-anchor.world.y)<=.35&&canReach(from,anchor.world);
}

export function prepareScenicRoutes(entry,heightAt){
 entry.scenicStops=[];
 for(const area of SCENIC_DATA.areas)for(const stop of area.stops){
  const {x,z}=stop.world,size=entry.terrain.size;
  if(x<entry.originX||x>=entry.originX+size||z<entry.originZ||z>=entry.originZ+size)continue;
  const leg=area.legs.find(l=>l.to===stop.id)??area.legs.find(l=>l.from===stop.id);
  const original=leg.to===stop.id?leg.points.slice(-2):leg.points.slice(0,2).reverse();
  const clipped=clipGroundWalkPath(original.map(([x,y,z])=>({x,y,z})),{minX:entry.originX+.01,maxX:entry.originX+size-.01,minZ:entry.originZ+.01,maxZ:entry.originZ+size-.01},heightAt);
  if(clipped.length!==1||clipped[0].length<2)throw new RangeError('Scenic observation has no single source owner approach');
  const id=anchorId(area,stop),points=clipped[0].map(p=>({...p,bind:'outdoor-ground',level:'ground',roadAccess:true}));
  const source={url:area.source,graphSha256:SCENIC_DATA.graphSha256,graphNode:stop.nodeId,basis:stop.basis,dimensionsEstimated:true};
  const route={id,kind:'footway',width:2.4,points,authored:true,source};entry.navigationPaths??=[];entry.navigationPaths.push(route);
  registerWalkConnection(entry,{...route,objectId:area.objectId,spaceId:area.id+':public-ground',kind:'public-approach',sourceVersion:SCENIC_DATA.version});
  entry.scenicStops.push({area,stop,id,source});
 }
}

export function registerScenicPlaces(entry,bindings,standingAt){
 entry.scenicArrivalEvidence=[];
 for(const {area,stop,id,source} of entry.scenicStops??[]){
  const support=standingAt({...stop.world,bind:'outdoor-ground'}),world={...stop.world,...(support?{y:support.y}:{})};
  const parent=bindings.ensure({objectId:area.objectId,name:area.name,poiIds:[area.poiId],source});
  const record={id,role:stop.role,world,owner:entry.key,public:Boolean(support),connectionId:id,source,sourceVersion:SCENIC_DATA.version,positionContext:'outdoor-ground'};
  if(id==='orange-isle:sculpture:arrival')Object.assign(record,sculptureView);
  bindings.addAnchor(parent.objectId,record);
  const child=stop.poiId&&bindings.get(stop.poiId);
  if(child&&child.objectId!==parent.objectId)bindings.addAnchor(child.objectId,{...record,id:id+':child',role:'observation'});
  entry.scenicArrivalEvidence.push({areaId:area.id,stopId:stop.id,objectId:area.objectId,world,public:record.public,source});
 }
}
