// From the game directory: node --expose-gc --max-semi-space-size=128 scripts/benchmark-public-furniture.mjs
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import * as THREE from 'three';
import {buildPublicFurniture,generatePublicFurniture} from '../src/procedural-public-furniture.mjs';
import {createEnvironmentKit,environmentColliders,environmentParts} from '../src/environment-objects.mjs';
import {createStreetscapeKit} from '../src/streetscape-details.mjs';
import {createPlanarIndex,furnitureBounds} from '../src/planar-index.mjs';
import {prepareRoadSection,roadBandGeometry,roadJointPatches} from '../src/road-sections.mjs';
import {conformGroundGeometry} from '../src/city-surfaces.mjs';
import {createWalkSurfaceIndex,walkSurface,walkFootprintFits} from '../src/walk-spaces.mjs';
import {disposeTree,hitsFurniture,hitsBuilding,roadOrTerrainHeight,sampleTerrain,segmentHitsFurniture} from '../src/world.mjs';
import {loadedInteractionPlaces} from '../src/place-interactions.mjs';
import {createSiteGrading,heritageGradingFields} from '../src/site-grading.mjs';
import {createHeritageKit} from '../src/heritage-kit.mjs';
import {validateScenicFurniture} from '../src/scenic-furniture.mjs';
import {streetFurnitureSite} from '../src/street-furniture-sites.mjs';

const json=path=>JSON.parse(readFileSync(path,'utf8'));
const manifest=json('data/world-manifest.json'),catalog=json('data/environment-objects.json');
const publicAreas=json('data/public-areas.json').chunks;
const curatedKeys=['-5_0','-5_1','-5_2','-5_3','-4_1'];
const sourceRows=new Map();
for(const o of catalog.objects){
 if(!sourceRows.has(o.chunkKey))sourceRows.set(o.chunkKey,[]);
 sourceRows.get(o.chunkKey).push(o);
}
const documentStub={createElement(){
 const canvas={};canvas.getContext=()=>({canvas,fillRect(){},fillText(){},measureText:()=>({width:60})});return canvas;
}};
const geometryMaterial=new THREE.MeshBasicMaterial();
geometryMaterial.userData.worldShared=true;
const materialFor=()=>new THREE.MeshLambertMaterial();

// Assemble source tiles with the production geometric compilers and furniture
// batch path. Keep the sweep independent of WebGL and frame scheduling.
function load(data,key,environment,streetscape,heritage){
 const {chunkSize:size}=manifest;
 const entry={...data,originX:data.ix*size,originZ:data.iz*size,group:new THREE.Group(),furniture:[]};
 entry.group.position.set(entry.originX,0,entry.originZ);
 const heightAt=(x,z)=>sampleTerrain(entry,x,z);
 const curated=curatedKeys.includes(key);
 if(curated){
  heritage.prepare(entry,data,[],sampleTerrain);
  const base={...entry};
  entry.siteGrading=createSiteGrading(heritageGradingFields(entry.heritageSites,data),entry,(x,z)=>sampleTerrain(base,x,z));
 }
 const bafang=streetFurnitureSite(entry,data,heightAt);
 entry.publicAreas=publicAreas[key]??[];
 entry.roads=[...data.roads.filter(r=>!r.replacementId&&!entry.publicAreas.some(p=>p.id===r.id)),...bafang.roads]
  .map(row=>prepareRoadSection({...row,groundConforming:row.elevationMode==='ground',
   points:row.points.map(([x,y,z])=>({x,y:row.elevationMode==='ground'?heightAt(x,z)??y:y,z}))},entry));
 entry.roadIndex=createPlanarIndex(entry.roads,r=>r.sectionBounds,{cellSize:32});
 const buildingIndex=entry.buildingIndex=createPlanarIndex(entry.buildings,b=>{
  const x=b.polygon.map(p=>p[0]),z=b.polygon.map(p=>p[1]);
  return {minX:Math.min(...x),maxX:Math.max(...x),minZ:Math.min(...z),maxZ:Math.max(...z)};
 });
 const add=(geometry,id)=>entry.group.add(walkSurface(new THREE.Mesh(geometry,geometryMaterial),{id,footprintOnly:true}));
 const ground=new THREE.PlaneGeometry(size,size,entry.terrain.resolution-1,entry.terrain.resolution-1);
 ground.rotateX(-Math.PI/2);ground.translate(size/2,0,size/2);
 const vertices=ground.attributes.position;
 for(let i=0;i<vertices.count;i++)vertices.setY(i,heightAt(entry.originX+vertices.getX(i),entry.originZ+vertices.getZ(i)));
 add(ground,key+'-terrain');
 for(const road of entry.roads)for(const band of road.crossSection.bands){
  let geometry=roadBandGeometry(road,band,entry);
  if(road.groundConforming)geometry=conformGroundGeometry(geometry,entry,sampleTerrain,band.y);
  add(geometry,key+'-road-'+road.id);
 }
 for(const [i,joint] of roadJointPatches(entry.roads,entry,sampleTerrain).entries())add(joint.geometry,key+'-road-joint-'+i);
 if(curated)heritage.decorate(entry,data,[],sampleTerrain);
 entry.walkSurfaceIndex=createWalkSurfaceIndex(entry.group);
 entry.furniture.push(...entry.walkSurfaceIndex.obstacles);
 const mapped=(sourceRows.get(key)??[]).map(o=>({...o,y:heightAt(o.x,o.z)})).filter(o=>Number.isFinite(o.y));
 const existing=environment.build(entry,[...mapped,...bafang.objects],{heightAt});
 const scenic=validateScenicFurniture(entry,heightAt,[...entry.publicAreas,...(entry.heritageFootprints??[])]);
 const priorFurniture=[...entry.furniture,...scenic.objects.flatMap(o=>environmentColliders(o,{baseElevation:o.y}))];
 entry.furnitureIndex=createPlanarIndex(priorFurniture,furnitureBounds);
 const roadHeightAt=(x,z,y)=>roadOrTerrainHeight(entry,x,z,y);
 const details=streetscape.buildChunkDetails(entry,{heightAt,greenAreas:data.landuse,buildingsAt:()=>false,waterAt:()=>false});
 const before=(entry.environmentLightEmitters??[]).slice();
 const options={landuse:data.landuse,decorations:details.occupancy,heightAt,roadHeightAt,
  reserved:(x,z,y,r)=>bafang.suppressesProxy(x,z,r),
  buildingBlocked:({x,z,y},body)=>buildingIndex.query(x-body.radius,z-body.radius,x+body.radius,z+body.radius)
   .some(b=>hitsBuilding(b,x,z,y,body)),
  sweepBlocked:(a,b,body)=>segmentHitsFurniture({furniture:priorFurniture,furnitureIndex:entry.furnitureIndex},a,b,null,body)};
 return {entry,existing,scenic,options,before};
}

function measure({entry,existing,scenic,options,before},environment){
 const start=performance.now();
 const generated=generatePublicFurniture(entry,{...options,curated:scenic.objects});
 const generatedMs=performance.now()-start;
 const buildStart=performance.now();
 const result=buildPublicFurniture(entry,environment,scenic.objects,options);
 const buildMs=performance.now()-buildStart;
 entry.furnitureIndex=createPlanarIndex(entry.furniture,furnitureBounds);
 entry.environmentEvidence={interactiveAuthored:result.interactiveAuthored,mapped:existing.objects.filter(o=>o.source.state!=='photo-informed-estimate')};
 assert.deepEqual(entry.environmentLightEmitters??[],before);
 assert.equal(entry.furnitureIndex.evidence().items,entry.furniture.length);
 assert.ok(result.batches.length<=(scenic.objects.length?5:4));
 assert.ok(result.batches.every(b=>!b.castShadow&&b.instances<=170));
 assert.equal(result.root?.getObjectsByProperty('isPointLight',true).length??0,0);
 return {entry,result,existing,scenic,generated,generatedMs,buildMs};
}

function checkGroundContact(entry,object){
 const cos=Math.cos(object.yaw),sin=-Math.sin(object.yaw);
 const patches=entry.walkSurfaceIndex.footprintPatches(object.x,object.z,3,object.y,Infinity)
  .filter(t=>t.metadata.footprintOnly&&!t.metadata.id.includes('-road-'));
 for(const part of environmentParts(object)){
  if(!part.grounded)continue;
  const [u,y,v]=part.position;
  const bottom=object.y+y-part.size[1]/2;
  const contacts=[[0,0],[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,b])=>{
   const along=u+a*part.size[0]/2,across=v+b*part.size[2]/2;
   const x=object.x+along*cos-across*sin,z=object.z+along*sin+across*cos;
   for(const {a,b,c} of patches){
    const dx=x-a[0],dz=z-a[2],bx=b[0]-a[0],bz=b[2]-a[2],cx=c[0]-a[0],cz=c[2]-a[2],den=bx*cz-bz*cx;
    const u=(dx*cz-dz*cx)/den,v=(bx*dz-bz*dx)/den;
    if(u>=-1e-7&&v>=-1e-7&&u+v<=1+1e-7){
     const height=a[1]+u*(b[1]-a[1])+v*(c[1]-a[1]);
     if(height<=bottom+1e-6&&bottom-height<=.020001)return height;
    }
   }
   assert.fail('Missing supporting mesh contact: '+object.id);
  });
  assert.ok(Math.abs(bottom-Math.max(...contacts))<1e-6);
 }
}

function release({entry}){
 entry.walkSurfaceIndex.dispose();entry.group.removeFromParent();disposeTree(entry.group);
 assert.equal(entry.walkSurfaceIndex.evidence().disposed,true);
}


globalThis.document=documentStub;
const environment=createEnvironmentKit({materialFor});
const streetscape=createStreetscapeKit({surfaces:{texture:()=>null},createMaterial:materialFor});
const heritage=createHeritageKit({signs:false});
const chunks=Object.entries(manifest.chunks);
assert.equal(chunks.length,515);
const digest=createHash('sha256');
function stats(rows){
 const sorted=rows.toSorted((a,b)=>a.ms-b.ms);
 const percentile=p=>sorted[Math.ceil(p*sorted.length)-1].ms;
 return {p50:percentile(.5),p95:percentile(.95),p99:percentile(.99),max:sorted.at(-1).ms,slowest:sorted.slice(-5).reverse()};
}
const hasGc=typeof globalThis.gc==='function';
if(!hasGc)console.error('[benchmark] Tip: run with `node --expose-gc --max-semi-space-size=128 scripts/benchmark-public-furniture.mjs` for single-pass isolated GC; falling back to 3-sample median per chunk.');
const median3=values=>values.toSorted((a,b)=>a-b)[Math.floor(values.length/2)];
for(const phase of ['cold','warm']){
 const generation=[],build=[],counts={bench:0,railing:0,lamp:0},ids=new Set(),benches=[];
 const batchSize=hasGc?16:4;
 for(let start=0;start<chunks.length;start+=batchSize){
  const fixtures=chunks.slice(start,start+batchSize).map(([key,path])=>[key,load(json(path),key,environment,streetscape,heritage)]);
  // Keep fixture compilation's garbage out of the measured calls. GC in the
  // measured interval still counts, and every chunk contributes one sample.
  globalThis.gc?.({type:'minor'});
  const measured=fixtures.map(([key,fixture])=>{
   if(phase==='warm'&&!hasGc){
    const genSamples=[],buildSamples=[];
    let tile;
    for(let sample=0;sample<3;sample++){
     const f=sample===0?fixture:load(json(chunks.find(([k])=>k===key)[1]),key,environment,streetscape,heritage);
     const cur=measure(f,environment);
     genSamples.push(cur.generatedMs);buildSamples.push(cur.buildMs);
     if(sample<2)release(cur);else tile=cur;
    }
    return [key,{...tile,generatedMs:median3(genSamples),buildMs:median3(buildSamples)}];
   }
   return [key,measure(fixture,environment)];
  });
  for(const [key,tile] of measured){
   const {entry,result,generated,generatedMs,buildMs}=tile;
   generation.push({key,ms:generatedMs});
   build.push({key,ms:buildMs});
   const procedural=result.objects.filter(o=>o.proceduralPublicFurniture);
   assert.deepEqual(procedural.map(o=>o.id),generated.objects.map(o=>o.id));
   if(phase==='warm'){
    for(const o of procedural){
     assert.ok(!ids.has(o.id));ids.add(o.id);counts[o.kind]++;
     assert.ok(o.support.range<=.08);
     checkGroundContact(entry,o);
     assert.ok(o.x-entry.originX>=18&&entry.originX+manifest.chunkSize-o.x>=18);
     assert.ok(o.z-entry.originZ>=18&&entry.originZ+manifest.chunkSize-o.z>=18);
     if(o.kind!=='bench')continue;
     const spot=o.standingSpot;
     assert.ok(walkFootprintFits([entry],spot.x,spot.z,spot.y,.525,{maxStep:.2}));
     assert.ok(!hitsFurniture(entry,spot.x,spot.z,spot.y,{radius:.525,height:1.96}));
     assert.ok(!segmentHitsFurniture(entry,o.approachFrom,spot,null,{radius:.525,height:1.96}));
     const places=[...loadedInteractionPlaces([entry],spot,{bodyRadius:.5,standingAt:p=>({y:p.y})})];
     assert.deepEqual(places.find(p=>p.id===o.id)?.anchors,[spot]);
     assert.ok(benches.every(p=>Math.hypot(o.x-p.x,o.z-p.z)>=36-1e-8));
     benches.push(o);
    }
    digest.update(JSON.stringify([key,generated.objects]));
   }else for(const o of procedural)counts[o.kind]++;
   release(tile);
  }
 }
 const generate=stats(generation),built=stats(build);
 assert.deepEqual(counts,{bench:585,railing:28,lamp:214});
 console.log(JSON.stringify({phase,chunks:chunks.length,generate,build:built,counts}));
 if(phase==='warm'&&!process.argv.includes('--report-only')){
  for(const timing of [generate,built])assert.ok(timing.p95<2&&timing.max<5,JSON.stringify(timing));
 }
}
const placementSha256=digest.digest('hex');
assert.equal(placementSha256,'73e51f7754f2f02a249f037b62bba45cdbd156ba1c08b9717b104658f2aa282e');
console.log(JSON.stringify({placementSha256,groundingViolations:0,clearanceViolations:0,reachabilityViolations:0}));
environment.dispose();streetscape.dispose();heritage.dispose();
