import * as THREE from 'three';
import {createBuildingLevels} from './building-levels.mjs';
import {createCirculation,renderCirculation} from './circulation.mjs';
import {ROAD_SECTION_DEFAULTS,roadSectionSurfaceAt,roadPedestrianLayout,roadStation} from './road-sections.mjs';
import {ACTOR_BODY} from './actor-motion.mjs';
import {walkwayGeometry} from './elevated-walkways.mjs';
import {walkSolid} from './walk-spaces.mjs';
import {registerWalkConnection} from './walk-connections.mjs';

// Source graph edges can span a complete bridge while retaining only the two
// bank elevations. Publish the already rendered sidewalk's intermediate 3D
// stations as navigation-only geometry, preserving source identity and the
// actual walking surface. This does not spawn a second set of pedestrians.
export function registerProfiledBridgeSidewalk(entry,host,layout,{contacts=[],localRadius=null,sourceVersion='public-bridge-access-r162',contactPolicy=null}={}){
 const id='source-bridge-sidewalk:'+host.id;
 if(entry.walkConnections?.some(p=>p.id===id))return entry.walkConnections.find(p=>p.id===id);
 if(!host.bridge||!layout.usable||layout.bandRole!=='sidewalk'||host.points.length<2)return null;
 const distances=[0];for(let i=1;i<host.points.length;i++)distances.push(distances.at(-1)+Math.hypot(host.points[i].x-host.points[i-1].x,host.points[i].z-host.points[i-1].z));
 const length=distances.at(-1);if(length<1)return null;
 const contactStations=contacts.map(p=>p.station);
 if(localRadius!=null&&(!(localRadius>0)||!contacts.length)||contactStations.some(d=>!Number.isFinite(d)||d<=.06||d>=length-.06))return null;
 const low=localRadius==null?.06:Math.max(.06,Math.min(...contactStations)-localRadius),high=localRadius==null?length-.06:Math.min(length-.06,Math.max(...contactStations)+localRadius);
 const stations=[low,...distances.filter(d=>d>low&&d<high),...contactStations,high].sort((a,b)=>a-b).filter((d,i,a)=>!i||d-a[i-1]>1e-4);
 const points=[];
 for(let i=0;i<stations.length;i++){
  const frame=roadStation(host.points,host.frames,stations[i]),x=frame.x+frame.nx*layout.laneOffset,z=frame.z+frame.nz*layout.laneOffset,
   surface=roadSectionSurfaceAt(host,x,z,frame.y);
  if(!surface||surface.role!=='sidewalk')return null;
  const contact=contacts.find(p=>Math.abs(p.station-stations[i])<=1e-4);
  points.push({x:contact?.point.x??x,y:contact?.point.y??surface.y-ROAD_SECTION_DEFAULTS.feetClearance,z:contact?.point.z??z,level:'bridge-sidewalk',roadAccess:Boolean(contact)||localRadius==null&&(i===0||i===stations.length-1)});
 }
 const source='https://www.openstreetmap.org/way/'+host.id,
  path={id,kind:'bridge-sidewalk',name:host.name??'桥面人行道',authored:true,width:layout.pathWidth,source,points};
 entry.navigationPaths??=[];entry.navigationPaths.push(path);
 return registerWalkConnection(entry,{...path,spaceId:id,objectId:'osm:way/'+host.id,sourceVersion,physicalValidation:'body',...(contactPolicy?{contactPolicy}:{})});
}

// Bind an estimated public stair to its explicit source bridge, not to the
// nearest elevated road. One resolved profile feeds treads, guard, walking
// surfaces, navigation and crowd paths through the existing circulation kit.
export function assemblePublicBridgeAccesses(entry,records,{groundAt,materials}){
 const size=entry.terrain.size,within=p=>p.x>=entry.originX&&p.x<entry.originX+size&&p.z>=entry.originZ&&p.z<entry.originZ+size;
 entry.publicBridgeAccessEvidence??=[];
 for(const record of records){
  if(!within(record.ground))continue;
  if(!within(record.deck)||!record.id||!record.objectId||!record.source||record.estimated!==true||!(record.width>1)||!Number.isInteger(record.flights)||record.flights<1)
   throw new RangeError('Invalid public bridge stair source: '+record.id);
  const host=entry.roads.find(r=>String(r.id)===record.hostRoad&&r.bridge);
  if(!host){entry.publicBridgeAccessEvidence.push({id:record.id,status:'missing-source-bridge'});continue;}
  // Project the photo-estimated end to the centre of this exact host's public
  // sidewalk. An outer-edge point may support a centre ray while leaving half
  // a person's body without a floor after they turn onto the bridge.
  const layout=roadPedestrianLayout(host);let cursor=0,best=null;
  for(let i=1;i<host.points.length;i++){
   const a=host.points[i-1],b=host.points[i],dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz);if(!len)continue;
   const t=Math.max(0,Math.min(1,((record.deck.x-a.x)*dx+(record.deck.z-a.z)*dz)/(len*len)));
   const distance=Math.hypot(record.deck.x-a.x-dx*t,record.deck.z-a.z-dz*t);
   if(!best||distance<best.distance)best={station:cursor+len*t,distance};cursor+=len;
  }
  if(!best||!layout.usable||layout.bandRole!=='sidewalk'){
   entry.publicBridgeAccessEvidence.push({id:record.id,status:'missing-public-sidewalk'});continue;
  }
  const frame=roadStation(host.points,host.frames,best.station),deckPoint={x:frame.x+frame.nx*layout.laneOffset,z:frame.z+frame.nz*layout.laneOffset};
  if(!within(deckPoint)||Math.hypot(deckPoint.x-record.deck.x,deckPoint.z-record.deck.z)>2){
   entry.publicBridgeAccessEvidence.push({id:record.id,status:'unresolved-photo-to-sidewalk-binding'});continue;
  }
  const ground=groundAt(record.ground.x,record.ground.z),deck=roadSectionSurfaceAt(host,deckPoint.x,deckPoint.z,ground);
  if(!Number.isFinite(ground)||!deck||deck.role!=='sidewalk'){
   entry.publicBridgeAccessEvidence.push({id:record.id,status:'missing-ground-or-sidewalk'});continue;
  }
  const top=deck.y-ROAD_SECTION_DEFAULTS.feetClearance,rise=top-ground,length=Math.hypot(deckPoint.x-record.ground.x,deckPoint.z-record.ground.z);
  if(!(rise>.2&&length>2&&rise/length<.7)){
   entry.publicBridgeAccessEvidence.push({id:record.id,status:'invalid-section',rise,length});continue;
  }
  // The full body reaches the bridge slab before its centre does. Find that
  // actual cap edge and begin the upper landing before it, so the final steps
  // cannot run into the underside of an otherwise correct sidewalk.
  const ux=(deckPoint.x-record.ground.x)/length,uz=(deckPoint.z-record.ground.z)/length,
   radius=ACTOR_BODY.radius+ACTOR_BODY.gap/2,search=Math.min(length/2,8);let capReach=0;
  for(let d=0;d<=search;d+=.1){
   const x=deckPoint.x-ux*d,z=deckPoint.z-uz*d;
   if(Array.from({length:12},(_,i)=>i*Math.PI/6).some(a=>roadSectionSurfaceAt(host,x+radius*Math.cos(a),z+radius*Math.sin(a),ground)))capReach=d;
  }
  const upperLanding=Math.max(.45,capReach+.2),stepCount=Math.ceil(rise/record.flights/.16),
   finalLength=Math.max(length/record.flights,2*upperLanding+stepCount*.28+.1);
  if(capReach>=search-.11||(record.flights>1&&finalLength>=length-1)||(record.flights===1&&length+1e-6<2*upperLanding+stepCount*.28+.1)){
   entry.publicBridgeAccessEvidence.push({id:record.id,status:'unresolved-bridge-mouth',capReach,upperLanding});continue;
  }
  const distances=record.flights===1?[0,length]:Array.from({length:record.flights+1},(_,i)=>i===record.flights?length:(length-finalLength)*i/(record.flights-1));
  const points=distances.map((distance,i)=>{const t=distance/length;return{
   x:record.ground.x+(deckPoint.x-record.ground.x)*t,z:record.ground.z+(deckPoint.z-record.ground.z)*t,
   level:i===0?'ground':i===record.flights?'deck':'landing-'+i,
   ...(i===0?{bind:'outdoor-ground',ownsLevel:true,roadAccess:true}:i===record.flights?{roadAccess:true}:{})
  };});
  const levels=createBuildingLevels({id:record.id+':levels',ownerId:record.objectId,datum:'ground',dimensionsEstimated:true,
   points:points.map((p,i)=>({id:p.level,displayName:i===0?'地面':i===record.flights?'桥面':'休息平台 '+i,kind:i===record.flights?'terrace':'floor',elevationMeters:rise*i/record.flights}))});
  const stairs=points.slice(1).map((p,i)=>({id:record.id+':flight-'+(i+1),kind:'steps',from:points[i],to:p,
   width:record.width,landingLength:i===record.flights-1?upperLanding:.45,landingOverlapMetres:.04,maxRiser:.16,treadThicknessRatio:.7,
   ...(i===0?{guardStartMetres:1.2}:{}),...(i===record.flights-1?{guardEndMetres:upperLanding+radius+.15}:{})}));
  const plan={id:record.id,objectId:record.objectId,name:record.name,source:record.source,
   mapVersion:'public-bridge-access-r162',dimensionsEstimated:true,finishOffset:0,floors:[],guards:[],stairs,
   route:{id:record.id+':path',width:record.width-.2,points}};
  const circulation=createCirculation(plan,{levels,baseElevation:ground,heightAt:()=>ground});
  if(circulation.stairs.some(s=>s.tread<.25||s.riser>.16+1e-6)){
   entry.publicBridgeAccessEvidence.push({id:record.id,status:'unusable-step-dimensions'});continue;
  }
  const sidewalk=registerProfiledBridgeSidewalk(entry,host,layout);
  if(!sidewalk){entry.publicBridgeAccessEvidence.push({id:record.id,status:'missing-profiled-sidewalk'});continue;}
  const root=renderCirculation(circulation,entry,materials);
  // A pair of continuous profiled stringers support the real treads. Their
  // underside and occupancy come from the same vertical section, rather than
  // adding a full wall across an unrelated lower road.
  for(const s of circulation.stairs)for(const side of [-1,1]){
   const stations=[0,s.landingLength,s.length-s.landingLength,s.length],ys=[s.fromY,s.fromY,s.toY,s.toY];
   const points=stations.map((t,i)=>[s.from.x+s.tx*t+s.nx*side*(s.width/2-.06),ys[i]-.06,s.from.z+s.tz*t+s.nz*side*(s.width/2-.06)]);
   const beam=new THREE.Mesh(walkwayGeometry(points,{width:.16,depth:.24,centreDepth:.24,originX:entry.originX,originZ:entry.originZ,baseY:0}),materials.metal);
   beam.name=record.id+':stringer:'+s.id+':'+side;beam.castShadow=beam.receiveShadow=true;
   walkSolid(beam,{id:beam.name,kind:'public-stair-stringer',mode:'profiled-solid'});root.add(beam);
  }
  // Photo-informed green side bands follow the same resolved stair section;
  // the shared guard remains the physical boundary. Keep both mouths clear.
  if(record.hedge&&materials.hedge)for(const s of circulation.stairs)for(const side of [-1,1]){
   const begin=0,end=s.length-(s.guardEndMetres??0);if(end<=begin)continue;
   const heightAt=t=>s.fromY+(s.toY-s.fromY)*Math.max(0,Math.min(1,(t-s.landingLength)/(s.length-2*s.landingLength))),
    stations=[begin,...[s.landingLength,s.length-s.landingLength].filter(t=>t>begin&&t<end),end],
    points=stations.map(t=>[s.from.x+s.tx*t+s.nx*side*(s.width/2+.18),heightAt(t)+.9,s.from.z+s.tz*t+s.nz*side*(s.width/2+.18)]),
    mesh=new THREE.Mesh(walkwayGeometry(points,{width:.48,depth:.9,centreDepth:.9,originX:entry.originX,originZ:entry.originZ,baseY:0}),materials.hedge);
   mesh.castShadow=mesh.receiveShadow=true;root.add(mesh);
  }
  entry.group.add(root);
  entry.publicBridgeAccessEvidence.push({id:record.id,status:'assembled',hostRoad:record.hostRoad,ground,top,rise,length,
   source:record.source,estimated:true,capReach,upperLanding,photoDeckPoint:record.deck,deckPoint,layoutBasis:'Photo-informed approximation, explicit host sidewalk centre, ground and body-width cap edge',
   points:circulation.path.points,flights:circulation.stairs.map(s=>({steps:s.steps,riser:s.riser,tread:s.tread}))});
 }
 return entry.publicBridgeAccessEvidence;
}
