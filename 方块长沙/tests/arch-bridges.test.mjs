import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import * as THREE from 'three';
import {ARCH_BRIDGES} from '../src/arch-bridge-data.mjs';
import {archBridgeLayout,catenaryOrdinate,sourceBridgeStation,createArchBridgeParts,assembleArchBridges} from '../src/arch-bridges.mjs';
import {prepareRoadSection,roadBridgeSection,roadBandGeometry,closeRoadDeckGeometry,ROAD_SECTION_DEFAULTS} from '../src/road-sections.mjs';
import {createArchBridgeLighting,disposeTree,sampleTerrain,hitsFurniture,segmentHitsFurniture} from '../src/world.mjs';
import {createCityMaterialLibrary} from '../src/city-materials.mjs';
import {createWalkSurfaceIndex,walkSolid} from '../src/walk-spaces.mjs';
import {ACTOR_BODY} from '../src/actor-motion.mjs';
import {createPlanarIndex,furnitureBounds} from '../src/planar-index.mjs';
import {inPolygon} from '../src/wuyi-site.mjs';

const [c,east]=ARCH_BRIDGES,read=p=>JSON.parse(fs.readFileSync(p)),keys=['-5_0','-4_0'];
function entry(key){const raw=read('data/chunks/'+key+'.json'),e={...raw,originX:raw.ix*1024,originZ:raw.iz*1024,group:new THREE.Group()};e.group.position.set(e.originX,0,e.originZ);e.roads=raw.roads.map(r=>prepareRoadSection({...r,points:r.points.map(([x,y,z])=>({x,y:r.elevationMode==='ground'?sampleTerrain(e,x,z):y,z})),groundConforming:r.elevationMode==='ground'},e));return e;}
function dispose(e){e.walkSurfaceIndex?.dispose();e.group.traverse(o=>o.geometry?.dispose());}
function physical(e,configurations=ARCH_BRIDGES){const material=new THREE.MeshBasicMaterial();assembleArchBridges(e,configurations,{groundAt:(x,z)=>sampleTerrain(e,x,z),material});material.dispose();e.walkSurfaceIndex=createWalkSurfaceIndex(e.group);e.furniture=e.walkSurfaceIndex.obstacles;e.furnitureIndex=createPlanarIndex(e.furniture,furnitureBounds);return e;}

test('published main and eastern inventories are distinct from the estimated setting-out and clearance envelope',()=>{
 const layout=archBridgeLayout(1302.928,c);
 assert.equal(layout.spans.length,17);assert.equal(layout.supports.length,18);
 assert.equal(c.spans.filter(n=>n===76).length,8);assert.equal(c.spans.filter(n=>n===50).length,9);assert.equal(c.coefficient,2.24);
 assert.equal(east.source,c.source);assert.equal(east.hostRoad,c.hostRoad);
 assert.deepEqual(east.spans,[18,20,23,27]);assert.equal(east.coefficient,3.5);
 for(const config of ARCH_BRIDGES){assert.equal(config.estimated,true);assert.equal(config.independentMeasurement,false);}
 assert.match(east.clearanceBasis,/Labelled model envelope/);
 assert.throws(()=>archBridgeLayout(1302.928,{...east,sharedStartEndInset:9999}),/Invalid/);
 assert.equal(catenaryOrdinate(0,2.24),0);assert.equal(catenaryOrdinate(1,2.24),0);assert.equal(catenaryOrdinate(.5,2.24),1);
 for(let i=0;i<=100;i++){const t=i/100;assert.ok(Math.abs(catenaryOrdinate(t,2.24)-catenaryOrdinate(1-t,2.24))<1e-12);}
 for(const bad of [NaN,0,1,Infinity])assert.throws(()=>catenaryOrdinate(.5,bad),/Invalid/);
 for(const change of [{ribWidth:NaN},{coefficient:1},{startInset:2000},{spans:[0]},{supportRiseLimits:{2:-1}},{stationAdjustments:{1:1000}}])assert.throws(()=>archBridgeLayout(1302.928,{...c,...change}),/Invalid/);
 for(let i=1;i<layout.spans.length;i++)assert.equal(layout.spans[i-1].end,layout.spans[i].start);
});

test('21 spans have continuous ribs and vaults, 22 distinct bents and finite closed nondegenerate meshes',t=>{
 const byRib=new Map(),supports=new Set(),legs=new Map(),kinds=new Set(),jointVertices=[new Set(),new Set()];let triangles=0;
 const mainLayout=archBridgeLayout(1302.928,c),eastLayout=archBridgeLayout(1302.928,east),joint=mainLayout.supports.at(-1);
 assert.equal(eastLayout.supports[0],joint);assert.equal(eastLayout.springDrops[0],mainLayout.springDrops.at(-1));
 for(const key of keys)for(const [section,spec] of ARCH_BRIDGES.entries()){
  const e=entry(key),road=e.roads.find(r=>r.id===spec.hostRoad),{parts,layout}=createArchBridgeParts(road,e,spec,{groundAt:(x,z)=>sampleTerrain(e,x,z)});
  assert.equal(sourceBridgeStation(road,-10),null);
  try{for(const part of parts){
   kinds.add(part.kind);if(part.kind==='pier-cap'){assert.ok(!supports.has(part.station),'duplicate bent at '+part.station);supports.add(part.station);}
   if(part.kind==='bridge-pier')legs.set(part.station,(legs.get(part.station)??0)+1);
   const p=part.geometry.attributes.position;assert.ok(Array.from(p.array).every(Number.isFinite),part.id);
   const edges=new Map(),v=i=>[p.getX(i),p.getY(i),p.getZ(i)],edge=(a,b)=>[a.join(','),b.join(',')].sort().join('/');let volume=0;
   for(let i=0;i<p.count;i+=3){const a=new THREE.Vector3(...v(i)),b=new THREE.Vector3(...v(i+1)),d=new THREE.Vector3(...v(i+2));assert.ok(new THREE.Vector3().subVectors(b,a).cross(new THREE.Vector3().subVectors(d,a)).length()>1e-8,part.id+' degenerate triangle');volume+=a.dot(new THREE.Vector3().crossVectors(b,d))/6;for(let j=0;j<3;j++){const k=edge(v(i+j),v(i+(j+1)%3));edges.set(k,(edges.get(k)??0)+1);}triangles++;}
   assert.ok([...edges.values()].every(n=>n===2),part.id+' closed mesh');assert.ok(volume>0,part.id+' outward winding');
   if(part.kind==='arch-rib'){
    const id=(part.span+(section?17:0))+':'+part.rib,old=byRib.get(id)??[];old.push(part.stations);byRib.set(id,old);
    for(const support of [part.span,part.span+1]){
     const s=layout.supports[support];if(!part.stations.includes(s))continue;
     const f=sourceBridgeStation(road,s),deckDepth=roadBridgeSection(road,{role:'carriageway'}).depth,taper=spec.sectionTaper;
     const t=taper?Math.max(0,Math.min(1,(s-road.sourceLength+taper.startFromEnd)/taper.length)):0;
     const y=f.y+ROAD_SECTION_DEFAULTS.surfaceY-deckDepth-spec.crownDrop-layout.springDrops[support];
     for(const side of [-1,1]){
      const offset=spec.ribOffsets[part.rib]+side*spec.ribWidth/2;
      const lateral=spec.centreOffset+offset+(taper?t*(taper.shift+offset*(taper.scale-1)):0),x=f.x+f.nx*lateral-e.originX,z=f.z+f.nz*lateral-e.originZ;
      assert.ok(Array.from({length:p.count},(_,i)=>i).some(i=>Math.hypot(p.getX(i)-x,p.getZ(i)-z)<.0002&&Math.abs(p.getY(i)-y)<.00001),'Shared spring endpoint '+part.id);
     }
    }
   }
   if(['arch-rib','arch-vault'].includes(part.kind)&&part.span===(section?0:16)&&key==='-4_0'){
    const f=sourceBridgeStation(road,joint),nx=f.nx,nz=f.nz;
    for(let i=0;i<p.count;i++)if(Math.abs((p.getX(i)+e.originX-f.x)*nz-(p.getZ(i)+e.originZ-f.z)*nx)<.0001)jointVertices[section].add(v(i).join(','));
   }
  }}finally{for(const part of parts)part.geometry.dispose();}
 }
 assert.equal(byRib.size,21*5);assert.equal(supports.size,22);assert.equal(triangles,172100);
 assert.equal(legs.size,22);assert.ok([...supports].every(s=>legs.get(s)===2));
 assert.ok(jointVertices[0].size>40,'both ribs and vaults meet at the shared bent');assert.deepEqual(jointVertices[0],jointVertices[1]);
 for(const kind of ['arch-rib','arch-vault','spandrel-arch','spandrel-column','arch-transverse','bridge-pier','pier-cap'])assert.ok(kinds.has(kind));
 const spans=[...mainLayout.spans,...eastLayout.spans];
 for(const[id,runs]of byRib){runs.sort((a,b)=>a[0]-b[0]);const span=spans[Number(id.split(':')[0])];assert.equal(runs[0][0],span.start);assert.equal(runs.at(-1).at(-1),span.end);for(let i=1;i<runs.length;i++)assert.equal(runs[i-1].at(-1),runs[i][0],'No gap/overlap at loaded tile boundary '+id);}
 t.diagnostic(`${triangles} triangles, eastern model spans ${eastLayout.spans.map(s=>(s.end-s.start).toFixed(2)).join(' / ')} m`);
});

test('R167 west 58 directions and island plaza standing/walking space remain outside the new exact-mesh solids',()=>{
 const e=physical(entry('-5_0'));let directions=0,plaza=0;
 try{
  for(const id of ['1030960408','1030960409','1198442727','553071073']){const road=e.roads.find(r=>r.id===id),ps=road.points.filter(p=>p.z>15&&p.z<110);for(let i=1;i<ps.length;i++){const a={...ps[i-1],y:ps[i-1].y+.15},b={...ps[i],y:ps[i].y+.15};for(const[from,to]of [[a,b],[b,a]]){assert.equal(segmentHitsFurniture(e,from,to,()=>Math.min(a.y,b.y),ACTOR_BODY),false,id);directions++;}}}
  assert.equal(directions,58);
  // Existing R164 island camera/approach plaza and south circulation band;
  // these are game-space samples, not an invented surveyed plaza perimeter.
  for(let x=-4290;x<=-4140;x+=2)for(let z=103;z<=129;z+=2){const y=sampleTerrain(e,x,z)+.15;assert.equal(hitsFurniture(e,x,z,y,ACTOR_BODY),false,`Island plaza ${x},${z}`);plaza++;}
  assert.equal(plaza,1064);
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

test('all currently passing city topology-clearance samples remain free of newly added bridge structure',t=>{
 const entries=keys.map(k=>physical(entry(k))),data=read('data/bridge-elevations.json'),conflicts=[];let checked=0,local=0;
 try{for(const row of data.constraints){if(!row.passed)continue;checked++;const e=entries.find(e=>row.x>=e.originX&&row.x<e.originX+1024&&row.z>=e.originZ&&row.z<e.originZ+1024);if(!e)continue;local++;
  const ground=row.requiredDeckY-data.parameters.deckDepth-row.clearance-data.parameters.numericMargin;
   const body={...ACTOR_BODY,height:row.clearance};
   if(hitsFurniture(e,row.x,row.z,ground,body))conflicts.push([row.upper,row.lower,row.x,row.z,...new Set(e.furniture.filter(o=>hitsFurniture({furniture:[o]},row.x,row.z,ground,body)).map(o=>o.spaceId))]);
 }}finally{for(const e of entries)dispose(e);}
 assert.ok(checked>=16020);assert.ok(local>0);assert.deepEqual(conflicts,[]);
 t.diagnostic(`${checked} catalogue passes, ${local} samples in the two affected chunks`);
});

test('R170 solids leave east-bank carriageways, sidewalks, cycleways, stairs and public park standing space clear',t=>{
 const e=physical(entry('-4_0'),[east]),{parameters:p}=read('data/bridge-elevations.json');
 const roadIds=new Set(),conflicts=new Map();let directions=0,standing=0;
 try{
  for(const road of e.roads)for(const band of road.crossSection.bands){
   // Same reconstruction clearance/margin as the topology catalogue. The
   // unchanged deck bands are swept as upper walking surfaces, not lower roads.
   const deck=c.deckRoads.includes(road.id);
   const body=deck?ACTOR_BODY:{...ACTOR_BODY,radius:p.bodyMargin,height:(band.role==='carriageway'?p.roadClearance:p.pedestrianClearance)+p.numericMargin};
   const count=Math.ceil((band.max-band.min)/.25);
   for(let j=0;j<=count;j++){
    const offset=band.min+(band.max-band.min)*j/count;
    const point=k=>{const f=road.frames[k],q=road.points[k],x=q.x+f[0]*offset,z=q.z+f[1]*offset;return{x,z,y:(road.groundConforming?sampleTerrain(e,x,z):q.y)+band.y};};
    const points=road.points.map((_,i)=>point(i));
    for(let i=1;i<points.length;i++){
     const a=points[i-1],b=points[i];
     if(Math.max(a.x,b.x)<-3627||Math.min(a.x,b.x)>-3534||Math.max(a.z,b.z)<98||Math.min(a.z,b.z)>128)continue;
     const floor=road.groundConforming?(x,z)=>sampleTerrain(e,x,z)+band.y:null;
     for(const [from,to] of [[a,b],[b,a]]){
      if(segmentHitsFurniture(e,from,to,floor,body)){
       const ids=e.furniture.filter(o=>segmentHitsFurniture({furniture:[o]},from,to,floor,body)).map(o=>o.spaceId);
       const key=`${road.id} ${band.role} leg ${i}`;if(!conflicts.has(key))conflicts.set(key,{offset,from,to,ids:[...new Set(ids)],bodyHit:segmentHitsFurniture(e,from,to,floor,ACTOR_BODY)});
      }
      directions++;
     }
     roadIds.add(road.id);
    }
   }
  }
  for(const {kind,polygon} of e.landuse){if(kind!=='park')continue;
   for(let x=-3627;x<=-3534;x+=.5)for(let z=98;z<=128;z+=.5)if(inPolygon(x,z,polygon)){
    const y=sampleTerrain(e,x,z)+ROAD_SECTION_DEFAULTS.feetClearance;
    assert.equal(hitsFurniture(e,x,z,y,{...ACTOR_BODY,radius:p.bodyMargin}),false,`East park ${x},${z}`);standing++;
   }
  }
 }finally{dispose(e);}
 for(const id of ['52072501','52072535','389383151','1530649748','1519654503','1524178555','1524178560','1524178559','1554827513'])assert.ok(roadIds.has(id),id);
 assert.ok(directions>1000&&standing>100);
 assert.deepEqual([...conflicts],[]);
 t.diagnostic(`${roadIds.size} source ways, ${directions} swept directions, ${standing} park standing points`);
});

test('arch assembly does not mutate road geometry, sidewalks, blind strips or source topology',()=>{
 const e=entry('-4_0'),before=JSON.stringify(e.roads),materials=new THREE.MeshBasicMaterial();try{const evidence=assembleArchBridges(e,ARCH_BRIDGES,{groundAt:(x,z)=>sampleTerrain(e,x,z),material:materials});assert.equal(JSON.stringify(e.roads),before);assert.deepEqual(evidence.map(x=>x.spanCount),[17,4]);assert.equal(evidence[1].clearanceAdaptation.basis,east.clearanceBasis);assert.ok(evidence.every(x=>x.estimated&&!x.independentMeasurement));assert.ok(e.group.children.every(o=>o.userData.walkSolid&&!o.userData.walkSurface));}finally{dispose(e);materials.dispose();}
});

test('world-owned rib lighting preserves ordered collision vertices and releases both materials once',()=>{
 const library=createCityMaterialLibrary(),structure=library.create(0xa2a398);
 const lighting=createArchBridgeLighting(structure),ribs=lighting.archRibMaterial;
 const releases=[0,0],spans=ARCH_BRIDGES.map(()=>new Set()),litRibs=ARCH_BRIDGES.map(()=>new Set());
 const hash=createHash('sha256');
 [structure,ribs].forEach((material,i)=>material.addEventListener('dispose',()=>releases[i]++));
 assert.equal(ribs.userData.worldShared,true);
 assert.equal(ribs.userData.estimated,true);
 assert.equal(ribs.emissive.getHex(),0xffbf75);
 for(const [mode,intensity] of [['day',0],['sunset',.18],['night',.55],['day',0]]){
  lighting.setTime(mode);
  assert.equal(ribs.emissiveIntensity,intensity);
  assert.equal(structure.emissive.getHex(),0);
 }
 for(const key of keys){
  const e=entry(key);
  const groundAt=(x,z)=>sampleTerrain(e,x,z);
  const evidence=assembleArchBridges(e,ARCH_BRIDGES,{groundAt,material:structure,archRibMaterial:ribs});
  const baseline=entry(key);
  assembleArchBridges(baseline,ARCH_BRIDGES,{groundAt,material:structure});
  assert.equal(e.group.children.length,baseline.group.children.length);
  assert.deepEqual(e.group.children.map(m=>m.userData),baseline.group.children.map(m=>m.userData));
  disposeTree(baseline.group);
  evidence.forEach((item,i)=>{
   assert.equal(item.id,ARCH_BRIDGES[i].id);
   for(const span of item.loadedSpans)spans[i].add(span);
   for(const rib of item.litRibs)litRibs[i].add(rib);
  });
  for(const mesh of e.group.children){
   const isRib=mesh.userData.walkSolid.kind==='arch-rib';
   assert.equal(mesh.material,isRib?ribs:structure);
   assert.equal(mesh.castShadow,true);
   assert.equal(mesh.receiveShadow,true);
   assert.equal(mesh.geometry.index,null);
   const a=mesh.geometry.attributes.position.array;
   hash.update(Buffer.from(a.buffer,a.byteOffset,a.byteLength));
  }
  disposeTree(e.group);
  assert.deepEqual(releases,[0,0]);
 }
 assert.equal(hash.digest('hex'),'925681b8588af697149397bd8366e57871b25dcb008e1a6810091ce531138eaa');
 assert.deepEqual(spans.map(s=>s.size),[17,4]);
 assert.deepEqual(litRibs.map(s=>s.size),[85,20]);
 lighting.dispose();
 lighting.dispose();
 library.dispose();
 assert.deepEqual(releases,[1,1]);
});

test('one common factory accepts a second span inventory, coefficient, section size and source orientation, with physical solid occupancy',()=>{
 const spec={...c,id:'synthetic-parameter-contract',hostRoad:'test-host',spans:[30,40,30],coefficient:3.5,startInset:10,endInset:10,ribOffsets:[-3,3],ribWidth:.8,centreOffset:0,pierWidth:9,pierLegOffset:2,stationAdjustments:{},supportRiseLimits:{},pierLegOffsets:{},sectionTaper:undefined};
 const e={originX:0,originZ:0,terrain:{size:1024},group:new THREE.Group(),roads:[]},road=prepareRoadSection({id:spec.hostRoad,kind:'primary',width:8,bridge:true,sourceLength:120,stations:[0,60,120],points:[{x:100,y:20,z:100},{x:136,y:21,z:148},{x:172,y:22,z:196}]},e);e.roads=[road];
 const material=new THREE.MeshBasicMaterial();try{
  const facts=assembleArchBridges(e,[spec],{groundAt:()=>2,material});assert.equal(facts[0].spanCount,3);assert.equal(facts[0].piers.length,8);
  e.walkSurfaceIndex=createWalkSurfaceIndex(e.group);e.furniture=e.walkSurfaceIndex.obstacles;assert.ok(e.furniture.length>0);
  const pier=e.group.children.find(o=>o.userData.walkSolid.kind==='bridge-pier');pier.geometry.computeBoundingBox();const p=pier.geometry.boundingBox.getCenter(new THREE.Vector3());assert.equal(hitsFurniture(e,p.x,p.z,p.y,ACTOR_BODY),true,'The visible pier really blocks a body');
  assert.throws(()=>sourceBridgeStation(road,NaN),/Invalid/);assert.throws(()=>createArchBridgeParts({...road,stations:undefined},e,spec,{groundAt:()=>0}),/Invalid/);
 }finally{dispose(e);material.dispose();}
});
