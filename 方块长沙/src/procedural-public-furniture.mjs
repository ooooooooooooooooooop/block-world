import {ACTOR_BODY} from './actor-motion.mjs';
import {resolveEnvironmentObject,environmentParts} from './environment-objects.mjs';
import {createPlanarIndex,furnitureBounds} from './planar-index.mjs';
import {boundarySweepInterval,footprintClearance} from './space-boundaries.mjs';
import {FURNITURE_EXCLUSIONS} from './street-furniture-sites.mjs';
import {regionContains} from './surface-openings.mjs';
import {traceWalk} from './walk-trace.mjs';
import {createWalkFootprintQuery} from './walk-spaces.mjs';
import {ROAD_SECTION_DEFAULTS} from './road-sections.mjs';
import {generatePublicPocketNodes} from './public-facility-details.mjs';

const RULE='public-furniture-v1';
const SPACING=44, SETBACK=18;
const CLEARANCE=ACTOR_BODY.radius+ACTOR_BODY.gap/2;
const CAPS={bench:8,railing:2,lamp:2};
const KINDS=Object.keys(CAPS);
const OFFSETS={bench:[1.14,2.15],railing:[1.05],lamp:[1.23]};
const PLAYER={...ACTOR_BODY,radius:CLEARANCE};
const exclusions=FURNITURE_EXCLUSIONS.filter(p=>(p.layer??'ground')==='ground').map(p=>({...p,...ringBounds(p)}));
const pedestrianKinds=new Set(['pedestrian','footway','path']);
const greenKinds=new Set(['park','grass','grassland','recreation_ground','village_green','garden','wood','forest','meadow']);
const sourceKey=road=>road.sourceKey??`way/${road.id}`;
const regionSource=value=>/^(way|relation)\/\d+$/.test(value??'');
const restricted=new Set(['no','private','customers','delivery','permit','restricted','construction']);
const tagged=value=>value!=null&&value!=='no'&&value!==false;
const lerp=(a,b,t)=>a+(b-a)*t;
const roadPart=s=>s.id.includes('-road-');

import {furnitureHash as hash} from './util/geom.mjs';

export function eligibleFurnitureRoad(road){
 const tags=road.sourceTags??{},stations=road.stations;
 return pedestrianKinds.has(road.kind)&&/^way\/\d+$/.test(sourceKey(road))&&
  !road.authored&&!road.areaSpine&&!road.bridge&&!road.tunnel&&road.walkable!==false&&
  (road.elevationMode==null||road.elevationMode==='ground')&&Number(road.layer??tags.layer??0)===0&&
  ![tags.access,tags.foot].some(v=>restricted.has(v))&&
  ![tags.construction,tags.bridge,tags.tunnel,tags.crossing].some(tagged)&&
  tags.footway!=='crossing'&&tags.path!=='crossing'&&tags.highway!=='construction'&&
  road.points?.length>=2&&stations?.length===road.points.length&&
  Number.isFinite(road.sourceLength)&&stations.every((s,i)=>Number.isFinite(s)&&
    s>=0&&s<=road.sourceLength+.01&&(!i||s>stations[i-1]));
}

export function* furnitureStations(road){
 if(!eligibleFurnitureRoad(road))return;
 const key=sourceKey(road),phase=hash(key)/2**32*SPACING;
 const {points,stations,frames,sourceLength}=road;
 let i=1;
 for(let index=Math.max(0,Math.ceil((Math.max(4,stations[0])-phase)/SPACING));;index++){
  const distance=phase+index*SPACING;
  if(distance>Math.min(sourceLength-4,stations.at(-1)))break;
  while(stations[i]<distance)i++;
  const a=points[i-1],b=points[i],dx=b.x-a.x,dz=b.z-a.z,length=Math.hypot(dx,dz);
  if(length<.01)continue;
  const t=(distance-stations[i-1])/(stations[i]-stations[i-1]);
  const fa=frames?.[i-1],fb=frames?.[i];
  if(fa&&fb&&fa[0]*fb[0]+fa[1]*fb[1]<.72)continue;
  // A nearby source corner can put the ends of furniture across a bend.
  const sharp=(p,q,r)=>{
   if(!p||!r)return false;
   const ax=q.x-p.x,az=q.z-p.z,bx=r.x-q.x,bz=r.z-q.z;
   return ax*bx+az*bz<.82*Math.hypot(ax,az)*Math.hypot(bx,bz);
  };
  if(t*length<3&&sharp(points[i-2],a,b)||(1-t)*length<3&&sharp(a,b,points[i+1]))continue;
  const nx=fa&&fb?lerp(fa[0],fb[0],t):-dz/length,nz=fa&&fb?lerp(fa[1],fb[1],t):dx/length;
  const norm=Math.hypot(nx,nz);
  if(norm>0)yield {key,index,distance,x:lerp(a.x,b.x,t),z:lerp(a.z,b.z,t),nx:nx/norm,nz:nz/norm};
 }
}

function ringBounds({polygon}){
 let minX=Infinity,minZ=Infinity,maxX=-Infinity,maxZ=-Infinity;
 for(const [x,z] of polygon){minX=Math.min(minX,x);minZ=Math.min(minZ,z);maxX=Math.max(maxX,x);maxZ=Math.max(maxZ,z);}
 return {minX,minZ,maxX,maxZ};
}

function edgeBounds(a,b){
 return {minX:Math.min(a[0],b[0]),minZ:Math.min(a[1],b[1]),maxX:Math.max(a[0],b[0]),maxZ:Math.max(a[1],b[1])};
}

function shoreEdges(water,tile){
 const edges=[];
 const lines=water.shoreLines??[water.polygon,...(water.holes??[])].map(r=>[...r,r[0]]);
 for(const line of lines)for(let i=1;i<line.length;i++){
  const a=line[i-1],b=line[i];
  // A synthetic edge at the source tile boundary is not a bank.
  if(tile.vertical.some(edge=>Math.abs(a[0]-edge)<.011&&Math.abs(b[0]-edge)<.011)||
     tile.horizontal.some(edge=>Math.abs(a[1]-edge)<.011&&Math.abs(b[1]-edge)<.011))continue;
  edges.push({a,b,order:edges.length,...edgeBounds(a,b)});
 }
 return createPlanarIndex(edges,e=>e,{cellSize:32});
}

function nearestShore(waters,tile,cache,x,z,limit){
 let best=null,squared=limit**2;
 for(const water of waters){
  if(!regionSource(water.sourceKey))continue;
  let index=cache.get(water);
  if(!index){index=shoreEdges(water,tile);cache.set(water,index);}
  const edges=index.query(x-limit,z-limit,x+limit,z+limit);
  let order=Infinity;
  for(const {a:[ax,az],b:[bx,bz],order:edgeOrder} of edges){
   const dx=bx-ax,dz=bz-az,length=dx*dx+dz*dz;
   if(!length)continue;
   const t=Math.max(0,Math.min(1,((x-ax)*dx+(z-az)*dz)/length));
   const sx=ax+t*dx,sz=az+t*dz,d=(x-sx)**2+(z-sz)**2;
   if(d<squared||d===squared&&order!==Infinity&&edgeOrder<order){
    squared=d;order=edgeOrder;
    best={key:water.sourceKey,x:sx,z:sz,tx:dx/Math.sqrt(length),tz:dz/Math.sqrt(length),distanceSquared:d};
   }
  }
 }
 return best;
}

// The signed distance is only used in strict threshold comparisons. Distant
// edges still participate in ring parity, but cannot supply contact distance.
function ringRelation(ring,x,z,r){
 let inside=false;
 for(let i=0,j=ring.length-1;i<ring.length;j=i++){
  const a=ring[j],b=ring[i],ax=a[0],az=a[1],bx=b[0],bz=b[1];
  if((az>z)!==(bz>z)&&x<(bx-ax)*(z-az)/(bz-az)+ax)inside=!inside;
  if(x+r<Math.min(ax,bx)||x-r>Math.max(ax,bx)||z+r<Math.min(az,bz)||z-r>Math.max(az,bz))continue;
  const dx=bx-ax,dz=bz-az,t=Math.max(0,Math.min(1,((x-ax)*dx+(z-az)*dz)/(dx*dx+dz*dz||1)));
  if(Math.hypot(x-ax-t*dx,z-az-t*dz)<r)return 2;
 }
 return Number(inside);
}

function regionCloserThan(region,x,z,r){
 const outside=ringRelation(region.polygon,x,z,r);
 if(outside===2)return true;
 let hole=false;
 for(const ring of region.holes??[]){
  const relation=ringRelation(ring,x,z,r);
  if(relation===2)return true;
  hole||=relation===1;
 }
 return outside===1&&!hole;
}

function footprintTouchesRegion(box,region){
 if(corners(box).some(p=>regionCloserThan(region,p.x,p.z,CLEARANCE)))return true;
 const {minX,minZ,maxX,maxZ}=furnitureBounds({...box,
  halfAlong:box.halfAlong+CLEARANCE,halfAcross:box.halfAcross+CLEARANCE});
 for(const ring of [region.polygon,...(region.holes??[])])for(let i=0,j=ring.length-1;i<ring.length;j=i++){
  const a=ring[j],b=ring[i];
  if(Math.min(a[0],b[0])>maxX||Math.max(a[0],b[0])<minX||Math.min(a[1],b[1])>maxZ||Math.max(a[1],b[1])<minZ)continue;
  if(boundarySweepInterval(box,{x:a[0],z:a[1]},{x:b[0],z:b[1]},CLEARANCE))return true;
 }
 return false;
}

function localPoint(box,u,v){
 return {x:box.x+u*box.alongX-v*box.alongZ,z:box.z+u*box.alongZ+v*box.alongX};
}
function corners(box){
 const {halfAlong:a,halfAcross:b}=box;
 return [localPoint(box,-a,-b),localPoint(box,a,-b),localPoint(box,a,b),localPoint(box,-a,b)];
}
function touchesConnection(box,connection){
 const margin=CLEARANCE+Math.max(.5,(connection.width??0)/2);
 const {minX,minZ,maxX,maxZ}=furnitureBounds({...box,
  halfAlong:box.halfAlong+margin,halfAcross:box.halfAcross+margin});
 return connection.points.some((b,i)=>{
  if(!i)return false;
  const a=connection.points[i-1];
  return Math.min(a.x,b.x)<=maxX&&Math.max(a.x,b.x)>=minX&&
   Math.min(a.z,b.z)<=maxZ&&Math.max(a.z,b.z)>=minZ&&boundarySweepInterval(box,a,b,margin);
 });
}
function touches(box,obstacle,margin=CLEARANCE){
 if(obstacle.radius!=null)return footprintClearance(box,obstacle.x,obstacle.z)<obstacle.radius+margin;
 if(obstacle.halfAlong!=null||obstacle.halfX!=null){
  const u=obstacle.alongX??1,v=obstacle.alongZ??0,a=obstacle.halfAlong??obstacle.halfX,b=obstacle.halfAcross??obstacle.halfZ;
  const dx=obstacle.x-box.x,dz=obstacle.z-box.z;
  const c=Math.abs(u*box.alongX+v*box.alongZ),s=Math.abs(v*box.alongX-u*box.alongZ);
  return Math.abs(dx*box.alongX+dz*box.alongZ)<box.halfAlong+a*c+b*s+margin&&
   Math.abs(dz*box.alongX-dx*box.alongZ)<box.halfAcross+a*s+b*c+margin&&
   Math.abs(dx*u+dz*v)<a+box.halfAlong*c+box.halfAcross*s+margin&&
   Math.abs(dz*u-dx*v)<b+box.halfAlong*s+box.halfAcross*c+margin;
 }
 const ring=corners(box);
 return footprintClearance(box,obstacle.x,obstacle.z)<margin||
  ring.some((a,i)=>boundarySweepInterval(obstacle,a,ring[(i+1)%4],margin));
}

function triangleHeight({a,b,c},x,z){
 const dx=x-a[0],dz=z-a[2],bx=b[0]-a[0],bz=b[2]-a[2],cx=c[0]-a[0],cz=c[2]-a[2],den=bx*cz-bz*cx;
 const u=(dx*cz-dz*cx)/den,v=(bx*dz-bz*dx)/den;
 return u>=-1e-7&&v>=-1e-7&&u+v<=1+1e-7?a[1]+u*(b[1]-a[1])+v*(c[1]-a[1]):null;
}
function patchContains(t,x,z){
 return x>=t.minX&&x<=t.maxX&&z>=t.minZ&&z<=t.maxZ;
}
function groundHeight(patches,x,z){
 for(const t of patches){
  if(!patchContains(t,x,z))continue;
  const height=triangleHeight(t,x,z);
  if(height!==null)return height;
 }
 return null;
}

function approachHeight(patches,x,z,reference){
 let ground=null,road=null;
 for(const t of patches){
  if(!patchContains(t,x,z)||t.metadata.public===false)continue;
  const height=triangleHeight(t,x,z);
  if(height===null||Math.abs(height-reference)>.22)continue;
  if(roadPart(t.metadata))road=Math.max(road??-Infinity,height+ROAD_SECTION_DEFAULTS.feetClearance);
  else if(ground===null||Math.abs(height-reference)<Math.abs(ground-reference))ground=height;
 }
 return road??ground;
}

function fitSupports(box,parts,groundAt){
 const bottoms={};
 let y=-Infinity,lowest=Infinity;
 for(let index=0;index<parts.length;index++){
  const part=parts[index];
  if(!part.grounded)continue;
  const [u,,v]=part.position,centre=localPoint(box,u,v);
  const a=part.size[0]/2,b=part.size[2]/2;
  let low=groundAt(centre.x,centre.z),high=low;
  if(!Number.isFinite(low))return null;
  for(let i=0;i<4;i++){
   const du=i===0||i===3?-a:a,dv=i<2?-b:b;
   const h=groundAt(centre.x+du*box.alongX-dv*box.alongZ,centre.z+du*box.alongZ+dv*box.alongX);
   if(!Number.isFinite(h))return null;
   low=Math.min(low,h);high=Math.max(high,h);
  }
  if(high-low>.02)return null;
  bottoms[index]=high;
  y=Math.max(y,high);lowest=Math.min(lowest,low);
 }
 const range=y-lowest;
 if(range>.08)return null;
 for(const index in bottoms)bottoms[index]-=y;
 return {y,support:{bottomOffsets:bottoms,range,basis:'Finished ground mesh contact at the feet and posts'}};
}

function roadConflict(patches,box,y,height){
 const r=Math.hypot(box.halfAlong,box.halfAcross)+CLEARANCE;
 return patches.some(t=>{
  if(!roadPart(t.metadata)||t.minX>box.x+r||t.maxX<box.x-r||t.minZ>box.z+r||t.maxZ<box.z-r)return false;
  const {a,b,c}=t;
  if(Math.min(a[1],b[1],c[1])>=y+height||Math.max(a[1],b[1],c[1])<=y-1)return false;
  const points=[a,b,c].map(p=>{
   const x=p[0]-box.x,z=p[2]-box.z;
   return [x*box.alongX+z*box.alongZ,z*box.alongX-x*box.alongZ];
  });
  const width=box.halfAlong+CLEARANCE,depth=box.halfAcross+CLEARANCE;
  if(points.every(p=>p[0]>width)||points.every(p=>p[0]<-width)||
     points.every(p=>p[1]>depth)||points.every(p=>p[1]<-depth))return false;
  // Project the expanded rectangle onto each actual road-triangle edge normal.
  return !points.some(([ax,az],i)=>{
   const [bx,bz]=points[(i+1)%3],nx=az-bz,nz=bx-ax;
   const projections=points.map(([x,z])=>x*nx+z*nz);
   const radius=Math.abs(nx)*width+Math.abs(nz)*depth;
   return Math.min(...projections)>radius||Math.max(...projections)<-radius;
  });
 });
}

const SUPPORT_RADIUS=CLEARANCE/Math.cos(Math.PI/12);

function planeHeight(t,x,z){
 const {a,b,c}=t,bx=b[0]-a[0],bz=b[2]-a[2],cx=c[0]-a[0],cz=c[2]-a[2],den=bx*cz-bz*cx;
 const u=((x-a[0])*cz-(z-a[2])*cx)/den,v=(bx*(z-a[2])-bz*(x-a[0]))/den;
 return a[1]+u*(b[1]-a[1])+v*(c[1]-a[1]);
}

function rectangleTriangle(t){
 const {a,b,c,minX,minZ,maxX,maxZ}=t;
 let mask=0;
 for(const v of [a,b,c]){
  if((v[0]!==minX&&v[0]!==maxX)||(v[2]!==minZ&&v[2]!==maxZ))return 0;
  mask|=1<<((v[0]===maxX?1:0)+(v[2]===maxZ?2:0));
 }
 return mask;
}

function hasBodySupport(exactFits,p,patches,terrainPatches){
 const radius=SUPPORT_RADIUS;
 if(patches.some(t=>{
  if(!patchContains(t,p.x,p.z))return false;
  const {a,b,c}=t;
  const side=(u,v)=>((v[0]-u[0])*(p.z-u[2])-(v[2]-u[2])*(p.x-u[0]))/
   Math.hypot(v[0]-u[0],v[2]-u[2]);
  const ab=side(a,b),bc=side(b,c),ca=side(c,a);
  return (ab>=radius&&bc>=radius&&ca>=radius||ab<=-radius&&bc<=-radius&&ca<=-radius)&&
   Math.abs(triangleHeight(t,p.x,p.z)-p.y)<=.2;
 }))return true;
 // Two intact DEM faces sharing a diagonal cover the circumscribed footprint
 // when it stays inside their common cell. Cut/partial cells use exact coverage.
 let first=null,mask=0;
 for(const t of terrainPatches){
  if(p.x-radius<t.minX||p.x+radius>t.maxX||p.z-radius<t.minZ||p.z+radius>t.maxZ||
     Math.abs(planeHeight(t,p.x,p.z)-p.y)>.2)continue;
  const next=rectangleTriangle(t);
  if(!next)continue;
  const shared=mask&next;
  if(first&&t!==first&&t.metadata===first.metadata&&t.minX===first.minX&&t.maxX===first.maxX&&
     t.minZ===first.minZ&&t.maxZ===first.maxZ&&(shared===6||shared===9))return true;
  first=t;mask=next;
 }
 return patches.length>0&&exactFits(p.x,p.z,p.y,CLEARANCE,.2);
}

function prototype(kind,variant){
 const profile=kind==='railing'?'stone-post-timber-railing':kind==='lamp'?'path-light':kind;
 const object=resolveEnvironmentObject({kind,variant,profile,x:0,z:0});
 const parts=environmentParts(object),counts=new Map();
 for(const {role} of parts)counts.set(role,(counts.get(role)??0)+1);
 return {variant,profile,parts,counts,dimensions:object.dimensions};
}
const models={
 bench:[prototype('bench','slatted-bench'),prototype('bench','park-armrest-bench')],
 railing:[prototype('railing')],
 lamp:[prototype('lamp')]
};

export function* generatePublicFurnitureSteps(entry,{landuse=[],decorations=[],curated=[],heightAt,roadHeightAt,
 reserved=()=>false,buildingBlocked=()=>false,sweepBlocked=()=>false},{sliced=true}={}){
 const began=performance.now(),objects=[],rejected={},counts={bench:0,railing:0,lamp:0};
 const diagnostics={rule:RULE,roads:0,stations:0,qualified:0,counts,rejected};
 const reject=reason=>{rejected[reason]=(rejected[reason]??0)+1;};
 const finish=()=>({objects,diagnostics:{...diagnostics,elapsedMs:performance.now()-began}});
 const water=entry.water??[];
 const roads=entry.roads.filter(r=>(landuse.length||water.length||r.name)&&eligibleFurnitureRoad(r));
 if(!roads.length)return finish();
 const green=landuse.filter(p=>greenKinds.has(p.kind)&&regionSource(p.sourceKey));
 const contextualRoads=(green.length||water.length?roads:roads.filter(r=>r.name))
  .sort((a,b)=>sourceKey(a).localeCompare(sourceKey(b))||a.stations[0]-b.stations[0]);
 diagnostics.roads=contextualRoads.length;
 if(!contextualRoads.length)return finish();
 const {originX,originZ}=entry,size=entry.terrain.size;
 const tile={vertical:[originX,originX+size],horizontal:[originZ,originZ+size]};
 const interior=(x,z,margin)=>x>=originX+margin&&x<=originX+size-margin&&z>=originZ+margin&&z<=originZ+size-margin;
 const partsByRole=new Map(),occupied=[],pockets=[],seen=new Set();
 let waterIndex,greenIndex,buildingIndex,protectedIndex,decorationIndex;
 const shoreCache=new Map(),waterOrder=new Map();
 const exactFits=createWalkFootprintQuery(entry,originX,originZ);
 const indexed=(rows,cellSize=128)=>createPlanarIndex(rows,ringBounds,{cellSize});
 const nearby=(index,x,z,r)=>index.query(x-r,z-r,x+r,z+r);
 const overlapsHeight=(row,y,h)=>(row.minY??-Infinity)<y+h&&(row.maxY??Infinity)>y+.001;
 const boxOf=(object,kind)=>({...object,alongX:Math.cos(object.yaw),alongZ:-Math.sin(object.yaw),
  halfAlong:kind==='lamp'?.275:object.dimensions.length/2,
  halfAcross:kind==='lamp'?.275:kind==='bench'?.36:object.dimensions.depth/2});
 const regionConflict=(index,box,r)=>nearby(index,box.x,box.z,r).some(region=>{
  return regionCloserThan(region,box.x,box.z,CLEARANCE)||
   box.halfAlong>0&&regionCloserThan(region,box.x,box.z,r)&&footprintTouchesRegion(box,region);
 });
 const waterConflict=(box,r)=>regionConflict(waterIndex,box,r);
 const decorConflict=(box,r,y,h)=>nearby(decorationIndex??=createPlanarIndex(decorations,furnitureBounds,{cellSize:32}),box.x,box.z,r).some(d=>overlapsHeight(d,y,h)&&touches(box,d));
 const protectedConflict=(box,r)=>regionConflict(buildingIndex,box,r)||regionConflict(protectedIndex,box,r);
 const withinOpenings=(box,r,y)=>protectedConflict(box,r)||
  entry.groundOpenings?.at(box.x,box.z,'ground',y);
 const approach=(from,to,box,patches,terrainPatches)=>{
  if(![from.y,to.y].every(Number.isFinite)||Math.abs(from.y-to.y)>.2)return false;
  const length=Math.hypot(to.x-from.x,to.z-from.z);
  const corridor={x:(from.x+to.x)/2,z:(from.z+to.z)/2,alongX:(to.x-from.x)/length,alongZ:(to.z-from.z)/length,
   halfAlong:length/2,halfAcross:1e-5};
  if(!(length>0))return false;
  const r=length/2+CLEARANCE+.001,y=Math.min(from.y,to.y)-.2,height=ACTOR_BODY.height+.6;
  if(waterConflict(corridor,r)||withinOpenings(corridor,r,y)||decorConflict(corridor,r,y,height)||
   buildingBlocked(from,PLAYER)||buildingBlocked(to,PLAYER)||sweepBlocked(from,to,PLAYER)||
   entry.furnitureIndex.query(Math.min(from.x,to.x)-CLEARANCE,Math.min(from.z,to.z)-CLEARANCE,
    Math.max(from.x,to.x)+CLEARANCE,Math.max(from.z,to.z)+CLEARANCE)
    .some(o=>overlapsHeight(o,y,height)&&boundarySweepInterval(o,from,to,CLEARANCE))||
   occupied.some(o=>overlapsHeight(o,y,height)&&Math.abs(o.x-corridor.x)<o.reach+r&&
    Math.abs(o.z-corridor.z)<o.reach+r&&boundarySweepInterval(o,from,to,CLEARANCE))||
   overlapsHeight(box,y,height)&&boundarySweepInterval(box,from,to,CLEARANCE)||
   !hasBodySupport(exactFits,from,patches,terrainPatches))return false;
  return traceWalk(from,to,{probeStep:(a,b)=>{
   const y=approachHeight(patches,b.x,b.z,from.y);
   const blocked=!Number.isFinite(y)||Math.abs(y-from.y)>.2||Math.abs(y-a.y)>.2||!hasBodySupport(exactFits,{...b,y},patches,terrainPatches);
   return {y,blocked};
  }}).allowed;
 };
 for(const object of curated){
  for(const part of environmentParts(resolveEnvironmentObject(object))){
   partsByRole.set(part.role,(partsByRole.get(part.role)??0)+1);
  }
  if(object.kind==='bench'||object.kind==='guidepost'){
   const box=boxOf(resolveEnvironmentObject(object),object.kind==='bench'?'bench':'lamp');
   const point=localPoint(box,0,-(object.dimensions?.depth??.52)/2-CLEARANCE-.18);
   pockets.push({from:point,to:point,y:object.y});
  }
 }
 for(const road of contextualRoads){
  if(sliced)yield;
  let stationWork=0;
  for(const station of furnitureStations(road)){
   if(sliced&&++stationWork>=4){stationWork=0;yield;}
   diagnostics.stations++;
   if(!interior(station.x,station.z,SETBACK-4))continue;
   if(KINDS.every(k=>counts[k]===CAPS[k]))return finish();
   const {x,z,nx,nz,key,index}=station;
   if(!waterIndex){
    water.forEach((region,order)=>waterOrder.set(region,{...ringBounds(region),order}));
    waterIndex=createPlanarIndex(water,region=>waterOrder.get(region),{cellSize:128});
   }
   const waterNear=nearby(waterIndex,x,z,24);
   if(!waterNear.length&&counts.bench===CAPS.bench&&counts.lamp===CAPS.lamp)continue;
   if(waterNear.some(p=>regionContains(p,x,z)))continue;
   greenIndex??=indexed(green);
   const park=nearby(greenIndex,x,z,0).filter(p=>regionContains(p,x,z)).sort((a,b)=>a.sourceKey.localeCompare(b.sourceKey))[0];
   let shore=null;
   if(waterNear.length&&(counts.railing<CAPS.railing||!park)){
    // Retain the original 32 m query traversal as the exact-distance tie order.
    const left=Math.floor((x-24)/32),top=Math.floor((z-24)/32);
    waterNear.sort((a,b)=>{
     const u=waterOrder.get(a),v=waterOrder.get(b);
     return Math.max(top,Math.floor(u.minZ/32))-Math.max(top,Math.floor(v.minZ/32))||
      Math.max(left,Math.floor(u.minX/32))-Math.max(left,Math.floor(v.minX/32))||u.order-v.order;
    });
    shore=nearestShore(waterNear,tile,shoreCache,x,z,24);
   }
   const named=road.kind==='pedestrian'&&road.name?.trim()&&road.sourceLength>=100;
   if(!park&&!shore&&!named)continue;
   diagnostics.qualified++;
   const context=park?'park':shore?'shoreline':'pedestrian-street',contextKey=park?.sourceKey??shore?.key??key;
   const [min,max]=road.crossSection?.bands.reduce(([a,b],band)=>[Math.min(a,band.min),Math.max(b,band.max)],[0,0])??[-road.width/2,road.width/2];
   let patches,terrainPatches,from;
   const first=hash(key+':'+index)%2?1:-1,sides=[first,-first];
   buildingIndex??=entry.buildingIndex??indexed((entry.buildings??[]).filter(p=>p.polygon?.length),32);
   protectedIndex??=indexed([...(entry.heritageFootprints??[]),
    ...(entry.sourceModelFootprints??[]),...(entry.groundOpenings?.evidence()??[]).filter(o=>o.layers?.includes('ground'))].filter(p=>p.polygon?.length));
   for(const kind of KINDS){
    if(counts[kind]>=CAPS[kind]||kind==='railing'&&!shore)continue;
    placement: for(const setback of OFFSETS[kind])for(const side of sides){
     const id=`${RULE}:${key}:${index}:${side}:${kind}`;
     const trial=`${id}:${setback}`;
     if(seen.has(trial)||objects.some(o=>o.id===id))continue;
     seen.add(trial);
     const edge=side>0?max:-min,offset=edge+setback;
     const px=x+nx*side*offset,pz=z+nz*side*offset;
     if(!interior(px,pz,SETBACK)||kind==='bench'&&objects.some(o=>o.kind==='bench'&&Math.hypot(px-o.x,pz-o.z)<36)){reject('spacing');continue;}
     const yaw=Math.atan2(nx*side,nz*side);
     const model=models[kind][kind==='bench'&&first===1?1:0];
     const box=boxOf({x:px,z:pz,yaw,dimensions:model.dimensions},kind);
     const r=Math.hypot(box.halfAlong,box.halfAcross)+CLEARANCE;
     if(kind==='railing'){
      const bank=shore.distanceSquared<=(Math.abs(offset)+2.6+1e-7)**2&&nearestShore(waterNear,tile,shoreCache,px,pz,2.6);
      const follows=bank&&Math.abs(bank.tx*box.alongX+bank.tz*box.alongZ)>.93;
      const shoreSide=bank&&((bank.x-px)*nx+(bank.z-pz)*nz)*side>0;
      if(!follows||!shoreSide||[-2,2].map(u=>localPoint(box,u,0)).some(p=>nearestShore(waterNear,tile,shoreCache,p.x,p.z,2.8)?.key!==bank.key)){reject('shore-alignment');continue;}
     }
     if(curated.some(o=>o.interactiveAuthored&&Math.hypot(o.x-px,o.z-pz)<5+r)||
       waterConflict(box,r)||protectedConflict(box,r)||
       exclusions.some(p=>p.kind===kind&&px+r>=p.minX&&px-r<=p.maxX&&
        pz+r>=p.minZ&&pz-r<=p.maxZ&&footprintTouchesRegion(box,p))||
       (entry.walkConnections??[]).some(c=>touchesConnection(box,c))){
      reject('reserved-footprint');continue;
     }
     const reference=heightAt(px,pz);
     if(!Number.isFinite(reference)){reject('support');continue;}
     if(!patches){
      const reach=Math.max(-min,max)+3.8;
      patches=entry.walkSurfaceIndex.footprintPatches(x,z,reach,reference,Infinity);
      terrainPatches=patches.filter(t=>t.metadata.footprintOnly&&!roadPart(t.metadata));
     }
     const fit=fitSupports(box,model.parts,(x,z)=>groundHeight(terrainPatches,x,z));
     if(!fit){reject('support');continue;}
     const {y}=fit,height=Math.max(ACTOR_BODY.height,model.dimensions.height??0);
     if(Math.abs(y-reference)>.3){reject('ground-layer');continue;}
     if(entry.groundOpenings?.at(px,pz,'ground',y)||reserved(px,pz,y,r,height)){reject('reserved-site');continue;}
     if(roadConflict(patches,box,y,height)){reject('finished-road');continue;}
     if(decorConflict(box,r,y,height)){reject('streetscape');continue;}
     if(nearby(entry.furnitureIndex,px,pz,r).some(o=>overlapsHeight(o,y,height)&&touches(box,o))||
      occupied.some(o=>overlapsHeight(o,y,height)&&touches(box,o))||
      pockets.some(p=>overlapsHeight({minY:p.y,maxY:p.y+ACTOR_BODY.height},y,height)&&boundarySweepInterval(box,p.from,p.to,CLEARANCE))){
      reject('occupancy');continue;
     }
     Object.assign(box,{minY:y,maxY:y+height,reach:r-CLEARANCE});
     const added=model.counts;
     if([...added].some(([role,n])=>n+(partsByRole.get(role)??0)>170)){reject('batch-budget');continue;}
     const row={id,x:px,z:pz,yaw,kind,profile:model.profile,
      estimated:true,proceduralPublicFurniture:true,sourceRoadId:key,stationIndex:index,side,rule:RULE,context,contextKey,
      basis:`依据 OSM 步道 ${key} 与 ${context==='park'?'公园':context==='shoreline'?'岸线':'步行街'} ${contextKey} 边缘推算，设施为场景估算`,
      source:{state:'procedural-estimate',observedAt:null}};
     if(kind==='lamp')row.emitLight=false;
     if(kind==='bench'){
      row.variant=model.variant;
      row.formSource={state:'model-estimate',source:null,explanation:'Generic estimated bench model'};
     }
     let interaction;
     if(kind==='bench'){
      from??={x,z,y:roadHeightAt(x,z,heightAt(x,z))};
      const front=localPoint(box,0,-(.36+CLEARANCE+.075));
      front.y=roadHeightAt(front.x,front.z,heightAt(front.x,front.z));
      if(!approach(from,front,box,patches,terrainPatches)){reject('approach');continue;}
      interaction={interactiveAuthored:true,standingSpot:front,approachFrom:from};
      pockets.push({from,to:front,y:front.y});
     }
     for(const [role,n] of added)partsByRole.set(role,(partsByRole.get(role)??0)+n);
     const object=resolveEnvironmentObject(row);
     Object.assign(object,fit,interaction);
     occupied.push(box);objects.push(object);counts[kind]++;
     break placement;
    }
   }
  }
 }
 return finish();
}

export function generatePublicFurniture(entry,options){
 return generatePublicFurnitureSteps(entry,options,{sliced:false}).next().value;
}

export function* buildPublicFurnitureSteps(entry,kit,curated,options,{sliced=true}={}){
 const {objects,diagnostics}=yield* generatePublicFurnitureSteps(entry,{...options,curated},{sliced});
 if(!curated.length&&!objects.length)return {objects:[],batches:[],interactiveAuthored:[],diagnostics};
 if(sliced)yield;
 const built=kit.build(entry,[...curated,...objects],{castShadow:false});
 const rendered=new Set(built.root.children.flatMap(m=>m.userData.instanceOwners??[]));
 const colliders=new Set(entry.furniture.map(c=>c.environmentId));
 const interactiveAuthored=built.objects.filter(o=>o.interactiveAuthored===true&&rendered.has(o.id)&&colliders.has(o.id));
 return {...built,interactiveAuthored,diagnostics};
}

export function buildPublicFurniture(entry,kit,curated,options){
 return buildPublicFurnitureSteps(entry,kit,curated,options,{sliced:false}).next().value;
}

function objectFootprintBox(object){
 if(!object||typeof object!=='object'||!Number.isFinite(object.x)||!Number.isFinite(object.z))return null;
 const yaw=Number.isFinite(object.yaw)?object.yaw:0;
 const dims=object.dimensions&&typeof object.dimensions==='object'?object.dimensions:{};
 const kind=object.kind;
 const halfAlong=kind==='lamp'?.275:Number.isFinite(dims.length)?dims.length/2:.9;
 const halfAcross=kind==='lamp'?.275:kind==='bench'?.36:Number.isFinite(dims.depth)?dims.depth/2:.36;
 return {x:object.x,z:object.z,alongX:Math.cos(yaw),alongZ:-Math.sin(yaw),halfAlong,halfAcross};
}

export function generateExtendedPublicFacilities(entry,options={}){
 const opts=options&&typeof options==='object'?options:{};
 if(!entry||typeof entry!=='object'){
  const pockets=generatePublicPocketNodes(null,opts);
  return {
   objects:[],
   pocketNodes:pockets.nodes,
   facilities:pockets.facilities,
   diagnostics:{rule:RULE,base:null,pockets:pockets.diagnostics,pointLightCount:0},
  };
 }
 const heightAt=typeof opts.heightAt==='function'?opts.heightAt:null;
 const roadHeightAt=typeof opts.roadHeightAt==='function'?opts.roadHeightAt:heightAt;
 const canRunBase=Boolean(
  Array.isArray(entry.roads)&&entry.terrain&&heightAt&&roadHeightAt&&
  entry.walkSurfaceIndex&&entry.furnitureIndex
 );
 const base=canRunBase
  ?generatePublicFurniture(entry,{
   landuse:Array.isArray(opts.landuse)?opts.landuse:(Array.isArray(entry.landuse)?entry.landuse:[]),
   decorations:Array.isArray(opts.decorations)?opts.decorations:[],
   curated:Array.isArray(opts.curated)?opts.curated:[],
   heightAt,
   roadHeightAt,
   reserved:typeof opts.reserved==='function'?opts.reserved:()=>false,
   buildingBlocked:typeof opts.buildingBlocked==='function'?opts.buildingBlocked:()=>false,
   sweepBlocked:typeof opts.sweepBlocked==='function'?opts.sweepBlocked:()=>false,
  })
  :{objects:[],diagnostics:{rule:RULE,roads:0,stations:0,qualified:0,counts:{bench:0,railing:0,lamp:0},rejected:{},elapsedMs:0}};

 const occupied=[
  ...(Array.isArray(opts.occupied)?opts.occupied:[]),
  ...(Array.isArray(opts.decorations)?opts.decorations:[]),
  ...(Array.isArray(entry.furniture)?entry.furniture:[]),
  ...base.objects.map(objectFootprintBox).filter(Boolean),
  ...(Array.isArray(opts.curated)?opts.curated.map(objectFootprintBox).filter(Boolean):[]),
 ];

 const userReserved=typeof opts.reserved==='function'?opts.reserved:null;
 const buildingBlocked=typeof opts.buildingBlocked==='function'?opts.buildingBlocked:null;
 const combinedReserved=(x,z,y,r,h)=>{
  if(userReserved&&userReserved(x,z,y,r,h))return true;
  if(buildingBlocked&&buildingBlocked({x,z,y},{...PLAYER,radius:Math.max(CLEARANCE,r)}))return true;
  return false;
 };

 const pocketEntry=Array.isArray(opts.landuse)&&!Array.isArray(entry.landuse)
  ?{...entry,landuse:opts.landuse}
  :entry;

 const pockets=generatePublicPocketNodes(pocketEntry,{
  occupied,
  water:Array.isArray(opts.water)?opts.water:[],
  buildings:Array.isArray(opts.buildings)?opts.buildings:[],
  heightAt,
  reserved:combinedReserved,
  groundOpenings:opts.groundOpenings??entry.groundOpenings??null,
  maxNodes:opts.maxNodes,
  minNodeSpacing:opts.minNodeSpacing,
 });

 return {
  objects:base.objects,
  pocketNodes:pockets.nodes,
  facilities:pockets.facilities,
  diagnostics:{
   rule:RULE,
   base:base.diagnostics,
   pockets:pockets.diagnostics,
   pointLightCount:0,
  },
 };
}
