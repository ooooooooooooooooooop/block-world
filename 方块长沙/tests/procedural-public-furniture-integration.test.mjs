import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {buildPublicFurniture} from '../src/procedural-public-furniture.mjs';
import {createEnvironmentKit,environmentColliders} from '../src/environment-objects.mjs';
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
function load(data,key,environment,streetscape,heritage,{offset=0}={}){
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
 const buildingIndex=createPlanarIndex(entry.buildings,b=>{
  const x=b.polygon.map(p=>p[0]),z=b.polygon.map(p=>p[1]);
  return {minX:Math.min(...x),maxX:Math.max(...x),minZ:Math.min(...z),maxZ:Math.max(...z)};
 });
 entry.buildingIndex=buildingIndex;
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
 const result=buildPublicFurniture(entry,environment,scenic.objects,{landuse:data.landuse,decorations:details.occupancy,heightAt,roadHeightAt,
  reserved:(x,z,y,r)=>bafang.suppressesProxy(x,z,r),
  buildingBlocked:({x,z,y},body)=>buildingIndex.query(x-body.radius,z-body.radius,x+body.radius,z+body.radius)
   .some(b=>hitsBuilding(b,x,z,y,body)),
  sweepBlocked:(a,b,body)=>segmentHitsFurniture({furniture:priorFurniture,furnitureIndex:entry.furnitureIndex},a,b,null,body)});
 entry.furnitureIndex=createPlanarIndex(entry.furniture,furnitureBounds);
 entry.environmentEvidence={interactiveAuthored:result.interactiveAuthored,mapped:existing.objects.filter(o=>o.source.state!=='photo-informed-estimate')};
 entry.group.position.x-=offset;
 assert.deepEqual(entry.environmentLightEmitters??[],before);
 assert.equal(entry.furnitureIndex.evidence().items,entry.furniture.length);
 assert.ok(result.batches.length<=(scenic.objects.length?5:4));
 assert.ok(result.batches.every(b=>!b.castShadow&&b.instances<=170));
 assert.equal(result.root?.getObjectsByProperty('isPointLight',true).length??0,0);
 return {entry,result,existing,scenic,roadHeightAt};
}

function release({entry}){
 entry.walkSurfaceIndex.dispose();entry.group.removeFromParent();disposeTree(entry.group);
 assert.equal(entry.walkSurfaceIndex.evidence().disposed,true);
}

test('515 production tiles sweep with source IDs, verified anchors, bounded batches and intact curated / mapped sources',t=>{
 const previous=globalThis.document;globalThis.document=documentStub;
 const environment=createEnvironmentKit({materialFor});
 const streetscape=createStreetscapeKit({surfaces:{texture:()=>null},createMaterial:materialFor});
 const heritage=createHeritageKit({signs:false});
 const counts={bench:0,railing:0,lamp:0},ids=new Set(),times=[],benches=[],selected=new Map();
 let populated=0,curated=0,interactions=0,bafang=0;
 try{
  assert.equal(Object.keys(manifest.chunks).length,515);
  assert.deepEqual(catalog.counts,{tree:193,bench:1,lamp:0,guidepost:8});
  assert.equal(catalog.objects.length,202);
  for(const [key,path] of Object.entries(manifest.chunks)){
   const data=json(path),tile=load(data,key,environment,streetscape,heritage);
   const {entry,result,existing,scenic}=tile;
   const procedural=result.objects.filter(o=>o.proceduralPublicFurniture);
   if(procedural.length)populated++;
   times.push(result.diagnostics.elapsedMs);
   curated+=scenic.objects.length;
   interactions+=result.interactiveAuthored.filter(o=>!o.proceduralPublicFurniture).length;
   bafang+=existing.objects.filter(o=>o.id.startsWith('bafang:')).length;
   for(const o of procedural){
    assert.ok(!ids.has(o.id));ids.add(o.id);counts[o.kind]++;
    assert.ok(o.support.range<=.08);
    assert.ok(o.x-entry.originX>=18&&entry.originX+manifest.chunkSize-o.x>=18);
    assert.ok(o.z-entry.originZ>=18&&entry.originZ+manifest.chunkSize-o.z>=18);
    if(o.kind==='bench'){
     const spot=o.standingSpot;
     assert.ok(walkFootprintFits([entry],spot.x,spot.z,spot.y,.525,{maxStep:.2}));
     assert.ok(!hitsFurniture(entry,spot.x,spot.z,spot.y,{radius:.525,height:1.96}));
     assert.ok(!segmentHitsFurniture(entry,o.approachFrom,spot,null,{radius:.525,height:1.96}));
     const places=[...loadedInteractionPlaces([entry],spot,{bodyRadius:.5,standingAt:p=>({y:p.y})})];
     assert.deepEqual(places.find(p=>p.id===o.id)?.anchors,[spot]);
     assert.ok(benches.every(p=>Math.hypot(o.x-p.x,o.z-p.z)>=36-1e-8));
     benches.push(o);
    }
   }
   if(curatedKeys.includes(key)||result.diagnostics.counts.bench===8&&![...selected.values()].some(ids=>ids.filter(id=>id.endsWith(':bench')).length===8)){
    selected.set(key,procedural.map(o=>o.id));
   }
   assert.ok(result.diagnostics.counts.bench<=8&&result.diagnostics.counts.railing<=2&&result.diagnostics.counts.lamp<=2);
   release(tile);
  }
  assert.equal(curated,16);assert.equal(interactions,12);assert.equal(bafang,8);
  assert.ok(Object.values(counts).every(n=>n>0));
  const sorted=times.toSorted((a,b)=>a-b);
  t.diagnostic(JSON.stringify({tiles:515,populated,counts,p95Ms:sorted[Math.ceil(times.length*.95)-1],maxMs:sorted.at(-1)}));
  const fullCap=[...selected].find(([,ids])=>ids.filter(id=>id.endsWith(':bench')).length===8);
  assert.ok(fullCap);
  const [ix,iz]=fullCap[0].split('_').map(Number);
  const adjacent=[[ix+1,iz],[ix-1,iz],[ix,iz+1],[ix,iz-1]].map(p=>p.join('_')).find(k=>manifest.chunks[k]&&!selected.has(k));
  assert.ok(adjacent);selected.set(adjacent,null);
  const resources=new Map(),root=new THREE.Group(),active=new Map();
  for(let cycle=0;cycle<10;cycle++){
   const transient=new Map();
   for(const [key,expected] of [...selected].reverse()){
    const tile=load(json(manifest.chunks[key]),key,environment,streetscape,heritage,{offset:cycle*1024});
    const {entry,result}=tile;
    root.add(entry.group);
    active.set(key,tile);
    const actual=result.objects.filter(o=>o.proceduralPublicFurniture).map(o=>o.id);
    if(expected)assert.deepEqual(actual,expected);else selected.set(key,actual);
    result.root?.traverse(o=>{
     for(const resource of [o.isInstancedMesh?o:null,o.geometry].filter(Boolean)){
      transient.set(resource,0);resource.addEventListener('dispose',()=>transient.set(resource,transient.get(resource)+1));
     }
     for(const resource of [o.material,o.material?.map].filter(Boolean))if(!resources.has(resource)){
      resources.set(resource,0);resource.addEventListener('dispose',()=>resources.set(resource,resources.get(resource)+1));
     }
    });
   }
   assert.equal(root.children.length,selected.size);
   for(const [key,tile] of active){release(tile);active.delete(key);}
   assert.equal(root.children.length,0);
   assert.equal(active.size,0);
   assert.ok([...transient.values()].every(n=>n===1));
   assert.ok([...resources.values()].every(n=>n===0));
  }
  environment.dispose();
  assert.ok([...resources.values()].every(n=>n===1));
 }finally{
  if(!environment.evidence().disposed)environment.dispose();
  streetscape.dispose();heritage.dispose();globalThis.document=previous;
 }
});

test('E keeps NPC priority and movement clears procedural rest',()=>{
 const source=readFileSync('src/app.mjs','utf8');
 const press=source.slice(source.indexOf("if(action==='interact'"),source.indexOf("if(action==='interact'")+650);
 assert.ok(press.indexOf('world.interact()')<press.indexOf('world.getPlaceInteractionCandidate()'));
 assert.match(source,/const npc=world\.getInteractionCandidate\(\),candidate=npc\?null:/);
 assert.match(source,/if\(restingBenchId&&candidate\?\.place\.id!==restingBenchId\)clearRest\(\)/);
 assert.match(source,/bench\?\.proceduralPublicFurniture\?/);
 assert.ok(source.split('clearRest()').length>=4);
});
