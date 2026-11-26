import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import {ARCH_BRIDGES} from '../src/arch-bridge-data.mjs';
import {archBridgeLayout,catenaryOrdinate,sourceBridgeStation,createArchBridgeParts,assembleArchBridges} from '../src/arch-bridges.mjs';
import {prepareRoadSection,roadBridgeSection,roadBandGeometry,closeRoadDeckGeometry} from '../src/road-sections.mjs';
import {sampleTerrain,hitsFurniture,segmentHitsFurniture} from '../src/world.mjs';
import {createWalkSurfaceIndex,walkSolid} from '../src/walk-spaces.mjs';
import {ACTOR_BODY} from '../src/actor-motion.mjs';
import {createPlanarIndex,furnitureBounds} from '../src/planar-index.mjs';

const c=ARCH_BRIDGES[0],read=p=>JSON.parse(fs.readFileSync(p)),keys=['-5_0','-4_0'];
function entry(key){const raw=read('data/chunks/'+key+'.json'),e={...raw,originX:raw.ix*1024,originZ:raw.iz*1024,group:new THREE.Group()};e.group.position.set(e.originX,0,e.originZ);e.roads=raw.roads.map(r=>prepareRoadSection({...r,points:r.points.map(([x,y,z])=>({x,y:r.elevationMode==='ground'?sampleTerrain(e,x,z):y,z})),groundConforming:r.elevationMode==='ground'},e));return e;}
function structure(e){return createArchBridgeParts(e.roads.find(r=>r.id===c.hostRoad),e,c,{groundAt:(x,z)=>sampleTerrain(e,x,z)});}
function dispose(e){e.walkSurfaceIndex?.dispose();e.group.traverse(o=>o.geometry?.dispose());}
function physical(e){assembleArchBridges(e,[c],{groundAt:(x,z)=>sampleTerrain(e,x,z),material:new THREE.MeshBasicMaterial()});e.walkSurfaceIndex=createWalkSurfaceIndex(e.group);e.furniture=e.walkSurfaceIndex.obstacles;e.furnitureIndex=createPlanarIndex(e.furniture,furnitureBounds);return e;}

test('source-backed arch inventory distinguishes documented facts from estimated setting-out and defers eastern four arches',()=>{
 const layout=archBridgeLayout(1302.928,c);
 assert.equal(layout.spans.length,17);assert.equal(layout.supports.length,18);
 assert.equal(c.spans.filter(n=>n===76).length,8);assert.equal(c.spans.filter(n=>n===50).length,9);assert.equal(c.coefficient,2.24);
 assert.equal(c.estimated,true);assert.equal(c.independentMeasurement,false);assert.match(c.scope,/Four eastern.*deferred/);
 assert.equal(catenaryOrdinate(0,2.24),0);assert.equal(catenaryOrdinate(1,2.24),0);assert.equal(catenaryOrdinate(.5,2.24),1);
 for(let i=0;i<=100;i++){const t=i/100;assert.ok(Math.abs(catenaryOrdinate(t,2.24)-catenaryOrdinate(1-t,2.24))<1e-12);}
 for(const bad of [NaN,0,1,Infinity])assert.throws(()=>catenaryOrdinate(.5,bad),/Invalid/);
 for(const change of [{ribWidth:NaN},{coefficient:1},{startInset:2000},{spans:[0]},{supportRiseLimits:{2:-1}},{stationAdjustments:{1:1000}}])assert.throws(()=>archBridgeLayout(1302.928,{...c,...change}),/Invalid/);
 for(let i=1;i<layout.spans.length;i++)assert.equal(layout.spans[i-1].end,layout.spans[i].start);
});

test('real clipped source stations generate all 17 continuous ribs, double-curvature vaults, open spandrels and 18 physical bents without NaN/degenerate faces',()=>{
 const byRib=new Map(),supports=new Set(),kinds=new Set();let triangles=0;
 for(const key of keys){const e=entry(key),road=e.roads.find(r=>r.id===c.hostRoad),{parts,layout}=structure(e);
  assert.equal(sourceBridgeStation(road,-10),null);
  try{for(const part of parts){
   kinds.add(part.kind);if(part.kind==='pier-cap')supports.add(part.support);
   const p=part.geometry.attributes.position;assert.ok(Array.from(p.array).every(Number.isFinite),part.id);
   const edges=new Map(),v=i=>[p.getX(i),p.getY(i),p.getZ(i)],edge=(a,b)=>[a.join(','),b.join(',')].sort().join('/');let volume=0;
   for(let i=0;i<p.count;i+=3){const a=new THREE.Vector3(...v(i)),b=new THREE.Vector3(...v(i+1)),d=new THREE.Vector3(...v(i+2));assert.ok(new THREE.Vector3().subVectors(b,a).cross(new THREE.Vector3().subVectors(d,a)).length()>1e-8,part.id+' degenerate triangle');volume+=a.dot(new THREE.Vector3().crossVectors(b,d))/6;for(let j=0;j<3;j++){const k=edge(v(i+j),v(i+(j+1)%3));edges.set(k,(edges.get(k)??0)+1);}triangles++;}
   assert.ok([...edges.values()].every(n=>n===2),part.id+' closed mesh');assert.ok(volume>0,part.id+' outward winding');
   if(part.kind==='arch-rib'){
    const id=part.span+':'+part.rib,old=byRib.get(id)??[];old.push(part.stations);byRib.set(id,old);
    for(const [s,support]of [[layout.spans[part.span].start,part.span],[layout.spans[part.span].end,part.span+1]]){
     if(!part.stations.includes(s))continue;
     const f=sourceBridgeStation(road,s),expected=f.y+.12-.36-c.crownDrop-layout.springDrops[support],offset=c.centreOffset+c.ribOffsets[part.rib]-c.ribWidth/2,x=f.x+f.nx*offset-e.originX,z=f.z+f.nz*offset-e.originZ;
     assert.ok(Array.from({length:p.count},(_,i)=>i).some(i=>Math.hypot(p.getX(i)-x,p.getZ(i)-z)<.0002&&Math.abs(p.getY(i)-expected)<.00001),'Shared spring endpoint '+part.id);
    }
   }
  }}finally{for(const part of parts)part.geometry.dispose();}
 }
 assert.equal(byRib.size,17*5);assert.equal(supports.size,18);assert.ok(triangles>10000);
 for(const kind of ['arch-rib','arch-vault','spandrel-arch','spandrel-column','arch-transverse','bridge-pier','pier-cap'])assert.ok(kinds.has(kind));
 const layout=archBridgeLayout(1302.928,c);
 for(const[id,runs]of byRib){runs.sort((a,b)=>a[0]-b[0]);const span=layout.spans[Number(id.split(':')[0])];assert.equal(runs[0][0],span.start);assert.equal(runs.at(-1).at(-1),span.end);for(let i=1;i<runs.length;i++)assert.equal(runs[i-1].at(-1),runs[i][0],'No gap/overlap at loaded tile boundary '+id);}
});

test('R167 west 58 directions and island plaza standing/walking space remain outside the new exact-mesh solids',()=>{
 const e=physical(entry('-5_0'));let directions=0,plaza=0;
 try{
  for(const id of ['1030960408','1030960409','1198442727','553071073']){const road=e.roads.find(r=>r.id===id),ps=road.points.filter(p=>p.z>15&&p.z<110);for(let i=1;i<ps.length;i++){const a={...ps[i-1],y:ps[i-1].y+.15},b={...ps[i],y:ps[i].y+.15};for(const[from,to]of [[a,b],[b,a]]){assert.equal(segmentHitsFurniture(e,from,to,()=>Math.min(a.y,b.y),ACTOR_BODY),false,id);directions++;}}}
  assert.equal(directions,58);
  // Existing R164 island camera/approach plaza and south circulation band;
  // these are game-space samples, not an invented surveyed plaza perimeter.
  for(let x=-4290;x<=-4140;x+=2)for(let z=103;z<=129;z+=2){const y=sampleTerrain(e,x,z)+.15;assert.equal(hitsFurniture(e,x,z,y,ACTOR_BODY),false,`Island plaza ${x},${z}`);plaza++;}
  assert.ok(plaza>1000);
 }finally{dispose(e);}
});

test('new arch solids preserve previously clear source road cross-section sweeps on island and east bank',()=>{
 let checked=0,baselineClear=0;
 for(const key of keys){const e=physical(entry(key)),baselineGroup=new THREE.Group();baselineGroup.position.copy(e.group.position);
  for(const road of e.roads)for(const band of road.crossSection.bands){const sec=roadBridgeSection(road,band);if(!sec)continue;const mesh=new THREE.Mesh(closeRoadDeckGeometry(roadBandGeometry(road,band,e),e,sec.depth));walkSolid(mesh,{id:'existing:'+road.id,mode:'profiled-solid',walkableCap:true,footContactSkin:.025});baselineGroup.add(mesh);}
  const oldIndex=createWalkSurfaceIndex(baselineGroup),old={furniture:oldIndex.obstacles,furnitureIndex:createPlanarIndex(oldIndex.obstacles,furnitureBounds)};
  try{for(const r of e.roads){
   if(c.deckRoads.includes(r.id)||!r.points.some(p=>p.x>-4770&&p.x<-3600&&p.z>35&&p.z<135))continue;
   const low=Math.min(...r.crossSection.bands.map(b=>b.min)),high=Math.max(...r.crossSection.bands.map(b=>b.max));
   for(const offset of [low,low/2,0,high/2,high])for(let i=1;i<r.points.length;i++){
    const point=k=>{const p=r.points[k],f=r.frames[k];return{x:p.x+f[0]*offset,z:p.z+f[1]*offset,y:p.y+.15};},a=point(i-1),b=point(i),height=(x,z)=>{const dx=b.x-a.x,dz=b.z-a.z,t=Math.max(0,Math.min(1,((x-a.x)*dx+(z-a.z)*dz)/(dx*dx+dz*dz||1)));return a.y+(b.y-a.y)*t;};
    for(const[from,to]of [[a,b],[b,a]]){checked++;if(segmentHitsFurniture(old,from,to,height,ACTOR_BODY))continue;baselineClear++;assert.equal(segmentHitsFurniture(e,from,to,height,ACTOR_BODY),false,`${key} ${r.id} offset ${offset} leg ${i}`);}
   }
  }}finally{dispose(e);oldIndex.dispose();baselineGroup.traverse(o=>o.geometry?.dispose());}
 }
 assert.ok(checked>7000);assert.ok(baselineClear>6500);
});

test('all currently passing city topology-clearance samples remain free of newly added bridge structure',()=>{
 const entries=keys.map(k=>physical(entry(k))),data=read('data/bridge-elevations.json');let checked=0,local=0;
 try{for(const row of data.constraints){if(!row.passed)continue;checked++;const e=entries.find(e=>row.x>=e.originX&&row.x<e.originX+1024&&row.z>=e.originZ&&row.z<e.originZ+1024);if(!e)continue;local++;
  const ground=row.requiredDeckY-data.parameters.deckDepth-row.clearance-data.parameters.numericMargin;
  assert.equal(hitsFurniture(e,row.x,row.z,ground,{...ACTOR_BODY,height:row.clearance}),false,`${row.upper}/${row.lower} ${row.x},${row.z}`);
 }}finally{for(const e of entries)dispose(e);}
 assert.ok(checked>=15174);assert.ok(local>0);
});

test('arch assembly does not mutate road geometry, sidewalks, blind strips or source topology',()=>{
 const e=entry('-5_0'),before=JSON.stringify(e.roads),materials=new THREE.MeshBasicMaterial();try{const evidence=assembleArchBridges(e,[c],{groundAt:(x,z)=>sampleTerrain(e,x,z),material:materials});assert.equal(JSON.stringify(e.roads),before);assert.equal(evidence[0].spanCount,17);assert.equal(evidence[0].estimated,true);assert.ok(e.group.children.every(o=>o.userData.walkSolid&&!o.userData.walkSurface));}finally{dispose(e);materials.dispose();}
});

test('one common factory accepts a second span inventory, coefficient, section size and source orientation, with physical solid occupancy',()=>{
 const spec={...c,id:'synthetic-parameter-contract',hostRoad:'test-host',spans:[30,40,30],coefficient:3.5,startInset:10,endInset:10,ribOffsets:[-3,3],ribWidth:.8,centreOffset:0,pierWidth:9,pierLegOffset:2,stationAdjustments:{},supportRiseLimits:{},pierLegOffsets:{}};
 const e={originX:0,originZ:0,terrain:{size:1024},group:new THREE.Group(),roads:[]},road=prepareRoadSection({id:spec.hostRoad,kind:'primary',width:8,bridge:true,sourceLength:120,stations:[0,60,120],points:[{x:100,y:20,z:100},{x:136,y:21,z:148},{x:172,y:22,z:196}]},e);e.roads=[road];
 const material=new THREE.MeshBasicMaterial();try{
  const facts=assembleArchBridges(e,[spec],{groundAt:()=>2,material});assert.equal(facts[0].spanCount,3);assert.equal(facts[0].piers.length,8);
  e.walkSurfaceIndex=createWalkSurfaceIndex(e.group);e.furniture=e.walkSurfaceIndex.obstacles;assert.ok(e.furniture.length>0);
  const pier=e.group.children.find(o=>o.userData.walkSolid.kind==='bridge-pier');pier.geometry.computeBoundingBox();const p=pier.geometry.boundingBox.getCenter(new THREE.Vector3());assert.equal(hitsFurniture(e,p.x,p.z,p.y,ACTOR_BODY),true,'The visible pier really blocks a body');
  assert.throws(()=>sourceBridgeStation(road,NaN),/Invalid/);assert.throws(()=>createArchBridgeParts({...road,stations:undefined},e,spec,{groundAt:()=>0}),/Invalid/);
 }finally{dispose(e);material.dispose();}
});
