import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import fs from 'node:fs';
import {validatePublicAreas,createPublicAreaMesh,publicAreaContains,publicAreaStandingHeight} from '../src/public-areas.mjs';
import {createWalkSurfaceIndex,walkSurfaceAt,walkFootprintFits} from '../src/walk-spaces.mjs';
import {createSurfaceOpenings} from '../src/surface-openings.mjs';
import {carveSurfaceOpenings,nearestRoadSurface,sampleTerrain} from '../src/world.mjs';
import {gradeTerrainGrid,gradeTerrainHeight} from '../src/terrain-grading.mjs';
import {compoundRoadProfile} from '../src/scenic-compounds.mjs';

const ring=[[0,0],[20,0],[20,20],[0,20],[0,0]],hole=[[8,8],[12,8],[12,12],[8,12],[8,8]];
const area={id:'7',sourceKey:'way/7',kind:'pedestrian',polygon:ring,holes:[hole]};
const manifest={productionScope:{boundarySha256:'boundary'},chunks:{'0_0':'data/chunks/0_0.json'}};
const catalog={schemaVersion:1,sourceSha256:'source',boundarySha256:'boundary',waterCatalogSha256:null,areaIds:['7'],chunks:{'0_0':[area]}};

test('source and boundary identity gate replacement of mapped perimeter roads',()=>{
 const kit=validatePublicAreas(catalog,manifest,'source');assert.equal(kit.forChunk('0_0')[0],area);
 assert.equal(kit.ownsRoad({id:'7'}),true);assert.equal(kit.ownsRoad({id:'7',authored:true}),false);assert.equal(kit.ownsRoad({id:'8'}),false);
 assert.equal(publicAreaContains([area],3,4),true);assert.equal(publicAreaContains([area],10,10),false,'Mapped holes do not suppress separate objects');
 assert.throws(()=>validatePublicAreas(catalog,manifest,'other'),/来源不一致/);
 assert.throws(()=>validatePublicAreas({...catalog,boundarySha256:'other'},manifest,'source'),/来源不一致/);
 assert.throws(()=>validatePublicAreas({...catalog,waterCatalogSha256:'other'},manifest,'source'),/来源不一致/);
 assert.throws(()=>validatePublicAreas({...catalog,areaIds:['7','8']},manifest,'source'),/缺少实际分块/);
 assert.throws(()=>validatePublicAreas({...catalog,chunks:{'0_0':[{...area,polygon:ring.slice(0,-1)}]}},manifest,'source'),/轮廓或身份无效/);
});

test('an overlapping elevated road retains its actual level instead of snapping to the plaza below',()=>{
 const ground={kind:'native-public-area',y:10.12},above={elevationMode:'elevated',y:10.9},sameLevel={elevationMode:'ground',y:10.4};
 assert.equal(publicAreaStandingHeight(ground,above,10.9),10.9);
 assert.equal(publicAreaStandingHeight(ground,above,10.12),10.12);
 assert.equal(publicAreaStandingHeight(ground,sameLevel,10.4),10.12);
 assert.equal(publicAreaStandingHeight({kind:'other',y:10.12},above,10.9),10.12);
 const entry={originX:0,originZ:0,terrain:{size:20,resolution:2,heights:[10,10,10,10]},roads:[{id:'stairs',kind:'steps',width:2,elevationMode:'elevated',points:[{x:0,y:10.75,z:10},{x:20,y:10.75,z:10}]}]};
 const actual=nearestRoadSurface(entry,10,10,10.9);assert.equal(actual.elevationMode,'elevated');
 assert.ok(Math.abs(publicAreaStandingHeight(ground,actual,10.9)-10.9)<1e-6,'The real road query propagates its separate layer');
});

test('the actual filled public polygon follows terrain and retains mapped holes and openings',()=>{
 const entry={key:'0_0',originX:0,originZ:0,terrain:{size:20,resolution:3},group:new THREE.Group()},ground=(_,x,z)=>10+.1*x+.05*z;
 const openings=createSurfaceOpenings([{id:'stairs',layers:['ground'],polygon:[[2,13],[5,13],[5,17],[2,17]]}]);
 const mat=new THREE.MeshBasicMaterial(),mesh=createPublicAreaMesh(area,entry,mat,ground,(g,e)=>carveSurfaceOpenings(g,e,openings));entry.group.add(mesh);entry.walkSurfaceIndex=createWalkSurfaceIndex(entry.group);
 try{
  const p=walkSurfaceAt([entry],3,4,10.62);assert.ok(p);assert.ok(Math.abs(p.y-(ground(entry,3,4)+.12))<1e-5);
  assert.ok(walkFootprintFits([entry],3,4,p.y,.5));
  assert.equal(walkSurfaceAt([entry],10,10,11.62),null,'The source hole is not a public surface');
  assert.equal(walkSurfaceAt([entry],3,15,11.17),null,'A separate opening remains open');
  assert.equal(mesh.userData.walkSurface.sourceKey,'way/7');
 }finally{entry.walkSurfaceIndex.dispose();mesh.geometry.dispose();mat.dispose();}
});

test('the production catalog matches the active city and does not silently replace authored road profiles',()=>{
 const read=path=>JSON.parse(fs.readFileSync(new URL(path,import.meta.url),'utf8'));
 const catalog=read('../data/public-areas.json'),manifest=read('../data/world-manifest.json'),assets=read('../data/building-assets.json');
 const kit=validatePublicAreas(catalog,manifest,assets.sourceSha256);assert.ok(kit.ids.size>0);
 for(const id of kit.ids){const input={id};assert.equal(compoundRoadProfile(input),input,'An authored road profile needs explicit area ownership: '+id);}
});

test('a real source area retains one finished body-supporting surface across a chunk boundary',()=>{
 const read=path=>JSON.parse(fs.readFileSync(new URL(path,import.meta.url),'utf8'));
 const catalog=read('../data/public-areas.json'),manifest=read('../data/world-manifest.json'),material=new THREE.MeshBasicMaterial(),owners=[];
 try{
  for(const key of ['7_1','8_1']){
   const d=read('../data/chunks/'+key+'.json'),[ix,iz]=key.split('_').map(Number),entry={key,originX:ix*1024,originZ:iz*1024,terrain:{...d.terrain},group:new THREE.Group()};
   entry.terrain.heights=gradeTerrainGrid(entry.terrain,ix,iz,1024,(x,z,y)=>gradeTerrainHeight(manifest.terrain.grading.fields,x,z,y),17);entry.group.position.set(entry.originX,0,entry.originZ);
   const area=catalog.chunks[key].find(a=>a.id==='1385786711');assert.ok(area);
   entry.group.add(createPublicAreaMesh(area,entry,material,sampleTerrain,g=>g));entry.walkSurfaceIndex=createWalkSurfaceIndex(entry.group);owners.push(entry);
  }
  const west=walkSurfaceAt([owners[0]],8192,1178),east=walkSurfaceAt([owners[1]],8192,1178);assert.ok(west&&east);
  assert.ok(Math.abs(west.y-east.y)<1e-4);assert.ok(walkFootprintFits(owners,8192,1178,west.y,.525));
 }finally{for(const e of owners){e.walkSurfaceIndex.dispose();e.group.traverse(o=>o.geometry?.dispose());}material.dispose();}
});
