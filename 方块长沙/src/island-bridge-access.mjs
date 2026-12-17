import * as THREE from 'three';
import {createBuildingLevels} from './building-levels.mjs';
import {createCirculation,renderCirculation,renderCirculationSlab,renderOpenGuard,stairElevation,stairStation} from './circulation.mjs';
import {ROAD_SECTION_DEFAULTS,roadPedestrianLayout,roadSectionSurfaceAt,roadSidewalkEdge,roadStation} from './road-sections.mjs';
import {registerProfiledBridgeSidewalk} from './public-bridge-access.mjs';
import {walkSolid} from './walk-spaces.mjs';
import {registerWalkConnection} from './walk-connections.mjs';

const VERSION='orange-island-access-r169';
const BASIS='2025 aerial/press reconstruction fitted to R164 sidewalk and existing island terrain/road support; flight dimensions, turn elevations and mouth/foot positions are estimates, not surveyed.';
const mix=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:a.z+(b.z-a.z)*t});
const length=(a,b)=>Math.hypot(b.x-a.x,b.z-a.z);

export function registerOrangeBridgeEastWalk(entry){
 if(entry.key!=='-4_0')return;
 const road=entry.roads.find(r=>String(r.id)==='1112911794'&&r.bridge);
 if(!road)return;
 const east=road.nativeNodeIds?.indexOf(1364193447),west=road.nativeNodeIds?.indexOf(13892391561);
 if(!(east>=0&&west>east))return;
 // The original centreline chord hits a conflicting ramp layer. These model
 // coordinates follow the existing standing surface around that crossing.
 // They are navigation samples only, with no surveyed position or new floor.
 const bypass=[
  [-3398.98,49.20335,112.56],[-3399.98,49.17581,113.56],
  [-3403.98,48.98956,115.56],[-3413.98,48.08643,115.56],
 ].map(([x,y,z])=>({x,y,z}));
 const onDeck=({x,y,z})=>({x,y:y+ROAD_SECTION_DEFAULTS.surfaceY,z});
 const points=[onDeck(road.points[east]),...bypass,
  ...road.points.slice(west).filter((p,i)=>!i||length(p,road.points[west+i-1])>0).map(onDeck)];
 points[0].roadAccess=true;
 points.at(-1).roadAccess=true;
 const id='orange-east-walk';
 return registerWalkConnection(entry,{id,spaceId:id,kind:'bridge-sidewalk',width:1,points,
  source:'https://www.openstreetmap.org/way/'+road.id,
  physicalValidation:'body',estimated:true,basis:'Body-checked navigation profile of the existing eastern bridge approach'});
}

function chain(points){const distances=[0];for(let i=1;i<points.length;i++)distances.push(distances.at(-1)+length(points[i-1],points[i]));return distances;}
function nearest(points,[x,z]){
 let result=null;
 for(let i=1;i<points.length;i++){
  const a=points[i-1],b=points[i],dx=b.x-a.x,dz=b.z-a.z,sq=dx*dx+dz*dz;
  if(!sq)continue;
  const t=Math.max(0,Math.min(1,((x-a.x)*dx+(z-a.z)*dz)/sq)),point=mix(a,b,t),d=Math.hypot(x-point.x,z-point.z);
  if(!result||d<result.d)result={point,d,i,t};
 }
 return result;
}

// Opening and link share the actual exterior ribbon edge, including its slope.
function sidewalkMouth(host,spec){
 const layout=roadPedestrianLayout(host),band=host.crossSection.bands.find(b=>b.role==='sidewalk'&&b.side===layout.side);
 if(!layout.usable||!band)return null;
 const edge=roadSidewalkEdge(host,band),ss=chain(edge),hostSs=chain(host.points);
 const i=edge.findIndex((b,i)=>i&&Math.min(b.x,edge[i-1].x)<=spec.mouthX&&Math.max(b.x,edge[i-1].x)>spec.mouthX);
 if(i<1)return null;
 const t=(spec.mouthX-edge[i-1].x)/(edge[i].x-edge[i-1].x),along=ss[i-1]+(ss[i]-ss[i-1])*t,station=hostSs[i-1]+(hostSs[i]-hostSs[i-1])*t;
 const mouth=mix(edge[i-1],edge[i],t),frame=roadStation(host.points,host.frames,station),x=frame.x+frame.nx*layout.laneOffset,z=frame.z+frame.nz*layout.laneOffset;
 const surface=roadSectionSurfaceAt(host,x,z,mouth.y);
 if(surface?.role!=='sidewalk'||surface.side!==band.side)return null;
 const deck={x,z,y:surface.y-ROAD_SECTION_DEFAULTS.feetClearance},r=length(mouth,deck),out={x:(mouth.x-x)/r,z:(mouth.z-z)/r};
 const at=d=>{const j=ss.findIndex((v,j)=>j&&v>=d);return mix(edge[j-1],edge[j],(d-ss[j-1])/(ss[j]-ss[j-1]));};
 const run=(a,b)=>[at(a),...edge.filter((_,j)=>ss[j]>a&&ss[j]<b),at(b)];
 const lo=along-spec.width/2,hi=along+spec.width/2,extent=10;
 if(lo-extent<0||hi+extent>ss.at(-1))return null;
 return{layout,deck,station,mouth,out,edgeEnds:[at(lo),at(hi)],guardRuns:[run(lo-extent,lo),run(hi,hi+extent)]};
}

// Keep the ground approach on the mapped road's actual DEM profile: a long
// native graph edge may otherwise interpolate bank-node heights across it.
function groundRoadProfile(road,foot,start,footY,groundAt){
 const ss=chain(road.points),station=ss[foot.i-1]+(ss[foot.i]-ss[foot.i-1])*foot.t,lo=Math.max(.06,station-16),hi=Math.min(ss.at(-1)-.06,station+16);
 const count=Math.ceil((hi-lo)/2),samples=[...Array.from({length:count+1},(_,i)=>lo+(hi-lo)*i/count).filter(d=>Math.abs(d-station)>.06),station].sort((a,b)=>a-b);
 const points=samples.map(d=>{
  if(d===station)return{...start,y:footY,roadAccess:true};
  const {x,z}=roadStation(road.points,road.frames,d),y=roadSectionSurfaceAt(road,x,z,groundAt(x,z))?.y;
  return{x,y,z,level:'ground',bind:'outdoor-ground',roadAccess:false};
 });
 if(!points.every(p=>Number.isFinite(p.y)))return null;
 const id='source-ground-road:'+road.id,source='https://www.openstreetmap.org/way/'+road.id;
 return{id,name:road.name??'洲上公共道路',source,kind:'source-ground-road',authored:true,width:road.crossSection.width,points};
}

export function assembleIslandBridgeAccesses(entry,records,{groundAt,materials}){
 const evidence=[];
 for(const spec of records){
  if(entry.key!==spec.owner)continue;
  if(spec.estimated!==true||spec.independentMeasurement!==false||!spec.source)throw new RangeError('Unlabelled island stair reconstruction');
  const host=entry.roads.find(r=>String(r.id)===spec.hostRoad&&r.bridge&&r.walkable!==false),road=entry.roads.find(r=>String(r.id)===spec.groundRoad&&r.groundConforming&&r.walkable!==false);
  const binding=host&&sidewalkMouth(host,spec),foot=road&&nearest(road.points,spec.groundHint);
  if(!binding||!foot||foot.d>3){evidence.push({id:spec.id,status:'unresolved-source-contact'});continue;}
  const {deck,station,mouth,out,edgeEnds,guardRuns,layout}=binding,{id,name,source,radius,width,turns,landingLength}=spec,objectId='reconstruction:'+id;
  const tangent={x:mouth.x+out.x*spec.linkLength,z:mouth.z+out.z*spec.linkLength},angle=Math.atan2(out.x,-out.z),arc={x:tangent.x-radius*Math.cos(angle),z:tangent.z-radius*Math.sin(angle),radius,start:angle,sweep:2*Math.PI};
  const ground=groundAt(tangent.x,tangent.z),footSurface=roadSectionSurfaceAt(road,foot.point.x,foot.point.z,groundAt(foot.point.x,foot.point.z));
  if(!Number.isFinite(ground)||!footSurface||deck.y-ground<turns*2.35){evidence.push({id,status:'unresolved-vertical-section'});continue;}
  const levelIds=Array.from({length:turns+1},(_,i)=>i===0?'ground':i===turns?'deck':'turn-'+i),rise=deck.y-ground;
  const levels=createBuildingLevels({id:id+':levels',ownerId:objectId,datum:'ground',dimensionsEstimated:true,points:levelIds.map((level,i)=>({id:level,displayName:level,kind:i===turns?'terrace':'floor',elevationMeters:rise*i/turns}))});
  const stairs=levelIds.slice(1).map((level,i)=>({id:id+':flight-'+(i+1),kind:'steps',from:{...tangent,level:levelIds[i]},to:{...tangent,level},arc,width,landingLength,maxRiser:.16}));
  const start={...foot.point,level:'ground',bind:'outdoor-ground',roadAccess:true},approach={x:tangent.x+out.x*1.6,z:tangent.z+out.z*1.6,level:'ground',bind:'outdoor-ground',roadAccess:false};
  const via=(spec.groundVia??[]).map(([x,z])=>({...approach,x,z}));
  const lower=groundRoadProfile(road,foot,start,footSurface.y,groundAt);
  if(!lower){evidence.push({id,status:'missing-profiled-ground-road'});continue;}
  const plan={id,name,objectId,source,mapVersion:VERSION,basis:BASIS,dimensionsEstimated:true,finishOffset:0,floors:[],stairs,
   // Narrow stacked turns are public through routes, not reversing crowd patrols.
   route:{id:id+':path',width:width-.2,ambientPatrol:false,physicalValidation:'body',contactPolicy:'coincident-only',points:[start,...via,approach,{...tangent,level:'ground'},{...deck,level:'deck',roadAccess:false}]}};
  const c=createCirculation(plan,{levels,baseElevation:ground,heightAt:(x,z)=>x===start.x&&z===start.z?footSurface.y-ROAD_SECTION_DEFAULTS.feetClearance:groundAt(x,z)});
  if(c.stairs.some(s=>s.tread<.28)){evidence.push({id,status:'unusable-step-dimensions'});continue;}
  // Carry the turn, not a chord across the central void, into the common
  // navigation graph. Use physical tread heights for the intermediate knots.
  c.path.points.splice(-1,0,...c.stairs.flatMap(s=>{
   const stations=[...Array.from({length:s.steps},(_,i)=>s.landingLength+s.tread*i+.035),s.length-s.landingLength/2,s.length];
   return stations.map(d=>({...stairStation(s,d),y:stairElevation(s,d),level:s.to.level,roadAccess:false}));
  }));
  // Only the local raised junction needs overlay geometry; the original main
  // bridge graph still owns long-range through routing and source identity.
  if(!registerProfiledBridgeSidewalk(entry,host,layout,{contacts:[{station,point:deck}],localRadius:18,sourceVersion:VERSION,contactPolicy:'coincident-only'})){evidence.push({id,status:'missing-profiled-sidewalk'});continue;}
  entry.navigationPaths.push(lower);
  registerWalkConnection(entry,{...lower,spaceId:lower.id,objectId:'osm:way/'+road.id,sourceVersion:VERSION,physicalValidation:'body',contactPolicy:'coincident-only'});
  const root=renderCirculation(c,entry,materials),atTop=c.stairs.at(-1),tangentEnds=[-width/2,width/2].map(w=>({...stairStation(atTop,atTop.length,w),y:deck.y}));
  if(length(tangentEnds[0],edgeEnds[0])>length(tangentEnds[0],edgeEnds[1]))edgeEnds.reverse();
  renderCirculationSlab(root,entry,[tangentEnds,edgeEnds],materials.floor,{depth:.22,metadata:{id:id+':deck-link',spaceId:id,kind:'floor',level:'deck',priority:0,source,public:true},footContactSkin:.025});
  for(let side=0;side<2;side++)renderOpenGuard(root,entry,[tangentEnds[side],edgeEnds[side]],materials.glass,{id:id+':link-guard:'+side,kind:'circulation-guard',source});
  for(const [i,run] of guardRuns.entries())renderOpenGuard(root,entry,run,materials.glass,{id:id+':bridge-guard:'+i,kind:'bridge-railing',source});
  for(const [i,fraction] of [.16,.47,.78].entries()){
   const d=atTop.length*fraction,{x,z}=stairStation(atTop,d,-width/2),bottom=groundAt(x,z)-.35,top=stairElevation(atTop,d)-.10;
   const column=new THREE.Mesh(new THREE.BoxGeometry(.4,top-bottom,.4),materials.structure??materials.floor);
   column.position.set(x-entry.originX,(bottom+top)/2,z-entry.originZ);column.castShadow=column.receiveShadow=true;
   walkSolid(column,{id:id+':post-'+i,kind:'public-stair-support'});root.add(column);
  }
  entry.group.add(root);
  evidence.push({id,status:'assembled',hostRoad:spec.hostRoad,groundRoad:spec.groundRoad,estimated:true,independentMeasurement:false,source,constructionSource:spec.constructionSource,basis:BASIS,ground,top:deck.y,mouth,edgeEnds,points:c.path.points,flights:c.stairs.map(s=>({steps:s.steps,riser:s.riser,tread:s.tread,fromY:s.fromY,toY:s.toY}))});
 }
 entry.publicBridgeAccessEvidence??=[];entry.publicBridgeAccessEvidence.push(...evidence);
 return evidence;
}
