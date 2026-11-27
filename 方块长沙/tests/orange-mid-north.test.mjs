import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {createHeritageKit} from '../src/heritage-kit.mjs';
import {heritageGradingFields} from '../src/site-grading.mjs';
import {ORANGE_STELE_KEY,isOrangeMidNorth} from '../src/orange-mid-north.mjs';
import {createSurfaceOpenings,regionContains} from '../src/surface-openings.mjs';
import {precinctGroundOpenings} from '../src/heritage-precinct.mjs';
import {createPublicAreaMesh} from '../src/public-areas.mjs';
import {createWalkSurfaceIndex,walkFootprintFits,walkSurfaceAt} from '../src/walk-spaces.mjs';
import {scenicFootprintTouchesRegion} from '../src/scenic-furniture.mjs';
import {ACTOR_BODY} from '../src/actor-motion.mjs';
import {ROAD_SECTION_DEFAULTS} from '../src/road-sections.mjs';
import {traceWalk,sweptFootHeight} from '../src/walk-trace.mjs';
import {carveSurfaceOpenings,disposeTree,hitsFurniture,sampleBaseTerrain,segmentHitsFurniture} from '../src/world.mjs';

const json=path=>JSON.parse(readFileSync('data/'+path+'.json'));
const pois=json('pois').records;
function makeEntry(key){
 const data=json('chunks/'+key),entry={...data,originX:data.ix*1024,originZ:data.iz*1024,group:new THREE.Group()};
 entry.group.position.set(entry.originX,0,entry.originZ);
 return entry;
}

test('source takeover requires the unique original roof in its owner and an assemblable terrain datum',()=>{
 const kit=createHeritageKit({signs:false}),entry=makeEntry('-5_1');
 const source=entry.buildings.find(b=>b.assetSource?.key===ORANGE_STELE_KEY),before=structuredClone(source);
 const prepare=(buildings,heightAt=sampleBaseTerrain)=>kit.prepare(entry,{...entry,buildings},pois,heightAt).flatMap(p=>p.gradeOpenings);
 assert.equal(kit.ownsBuilding(source,entry),false);
 for(const buildings of [[],[source,structuredClone(source)],[{...source,polygon:source.polygon.slice(1)}]]){
  assert.deepEqual(prepare(buildings),[]);
  assert.equal(kit.ownsBuilding(source,entry),false);
 }
 assert.deepEqual(prepare([source],()=>35),[]);
 assert.deepEqual(prepare([source],()=>30),[]);
 const openings=prepare(entry.buildings);
 assert.equal(kit.ownsBuilding(source,entry),true);
 assert.equal(kit.ownsBuilding(structuredClone(source),entry),false);
 assert.equal(kit.ownsBuilding(source,makeEntry('-5_2')),false);
 assert.equal(entry.buildings.filter(b=>kit.ownsBuilding(b,entry)).length,1);
 assert.deepEqual(source,before);
 const site=entry.heritageSites.find(isOrangeMidNorth);
 assert.deepEqual(site.claims.footprint,source.polygon);
 assert.deepEqual(site.claims.legacyHeight,{meters:6,status:'default-estimate'});
 assert.deepEqual(openings[0].polygon,source.polygon.slice(0,-1));
 assert.deepEqual(openings[0].layers,['ground']);
 assert.deepEqual(heritageGradingFields([site],entry),[]);
 const tip=makeEntry('-5_3'),deferred=pois.find(p=>p.id==='osm-node-3741318540');
 kit.prepare(tip,tip,pois,sampleBaseTerrain);
 assert.ok(kit.ownsPoi(deferred));
 assert.ok(!tip.heritageSites.some(s=>s.objectId==='osm:node/3741318540'));
 kit.dispose();
});

test('stele skirt meets the real plaza within 1mm and admits a body in both directions under the canopy',()=>{
 const kit=createHeritageKit({signs:false}),entry=makeEntry('-5_1');
 const cuts=kit.prepare(entry,entry,pois,sampleBaseTerrain);
 const site=entry.heritageSites.find(isOrangeMidNorth);
 const sample=(x,z)=>sampleBaseTerrain(entry,x,z);
 const openings=precinctGroundOpenings(cuts,createSurfaceOpenings([]));
 assert.ok(openings.at(site.x,site.z));
 assert.ok(!openings.at(site.x,site.z+4));
 const area=json('public-areas').chunks[entry.key].find(a=>a.sourceKey==='way/1380355953');
 entry.group.add(createPublicAreaMesh(area,entry,new THREE.MeshBasicMaterial(),sampleBaseTerrain,
  (g,e)=>carveSurfaceOpenings(g,e,openings)));
 kit.decorate(entry,entry,pois,sampleBaseTerrain);
 const index=entry.walkSurfaceIndex=createWalkSurfaceIndex(entry.group);
 entry.furniture=index.obstacles;
 const deck=index.obstacles.filter(o=>o.spaceId.endsWith(':deck'));
 const canopy=index.obstacles.filter(o=>o.spaceId.endsWith(':canopy'));
 assert.equal(deck.length,16);
 assert.equal(canopy.length,2);
 assert.equal(index.obstacles.length,23);
 assert.ok(deck.every(o=>o.walkableCap&&o.footContactSkin===.025&&Math.abs(o.minY-30.10)<1e-5));
 assert.ok(canopy.every(o=>Math.abs(o.minY-35.45)<1e-5&&Math.abs(o.maxY-35.75)<1e-5));
 assert.ok(Math.abs(35.45-Math.max(...deck.flatMap(o=>o.heightTriangle.top))-2.346)<.001);
 const mesh=entry.group.getObjectByName(site.id+':deck'),ray=new THREE.Raycaster();
 const scan=(x,z)=>{ray.set(new THREE.Vector3(x,34,z),new THREE.Vector3(0,-1,0));return ray.intersectObject(mesh)[0]?.point.y;};
 const ring=site.platform.region.polygon;
 for(const [i,a] of ring.entries()) {
  const b=ring[(i+1)%ring.length];
  for(let j=0;j<=24;j++){
   const t=j/24,x=a[0]+(b[0]-a[0])*t,z=a[1]+(b[1]-a[1])*t;
   assert.ok(regionContains(area,x,z));
   const ix=x+(site.x-x)*.00006,iz=z+(site.z-z)*.00006;
   const ox=x-(site.x-x)*.00006,oz=z-(site.z-z)*.00006;
   const outside=walkSurfaceAt([entry],ox,oz,sample(ox,oz));
   assert.equal(outside?.sourceKey,area.sourceKey);
   assert.ok(Math.abs(scan(ix,iz)-outside.y)<.001,JSON.stringify({x,z}));
  }
 }
 const floor=(x,z,y)=>walkSurfaceAt([entry],x,z,y)?.y??sample(x,z);
 const z=1604.8;
 const points=[-4329.6,-4316.1].map(x=>({x,z,y:floor(x,z)}));
 assert.ok(hitsFurniture(entry,site.x,site.z,floor(site.x,site.z),ACTOR_BODY));
 for(const [from,to] of [points,[...points].reverse()]){
  const result=traceWalk(from,to,{spacing:.075,probeStep(previous,next){
   const {x,z}=next,y=floor(x,z,previous.y);
   assert.ok(Math.abs(y-previous.y)<.72);
   assert.ok(walkFootprintFits([entry],x,z,y,.525),JSON.stringify({x,y,z}));
   assert.ok(!hitsFurniture(entry,x,z,y,ACTOR_BODY),JSON.stringify({x,y,z}));
   const landing={x,y,z};
   assert.ok(!segmentHitsFurniture(entry,previous,landing,(a,b)=>sweptFootHeight(previous,landing,a,b,floor(a,b,y)),ACTOR_BODY));
   return {y};
  }});
  assert.ok(result.allowed,JSON.stringify(result));
 }
 assert.ok(Math.abs(floor(site.x,z)-sample(site.x,z)-ROAD_SECTION_DEFAULTS.surfaceY)<.001);
 index.dispose();disposeTree(entry.group);kit.dispose();
});

test('ten unloads dispose every mesh geometry and retain just the shared materials and two inscriptions',t=>{
 const previous=globalThis.document;
 t.after(()=>{globalThis.document=previous;});
 globalThis.document={createElement(){
  const canvas={};
  canvas.getContext=()=>({canvas,fillText(){},measureText:text=>({width:text.length*20})});
  return canvas;
 }};
 const kit=createHeritageKit(),shared=new Map(),inscriptions=new Set();
 for(let cycle=0;cycle<10;cycle++)for(const key of ['-5_1','-5_2']){
  const entry=makeEntry(key),geometries=new Map();
  kit.prepare(entry,entry,pois,sampleBaseTerrain);
  for(const site of entry.heritageSites.filter(isOrangeMidNorth)){
   const {group}=kit.assemble(site,entry,(x,z)=>sampleBaseTerrain(entry,x,z));
   entry.group.add(group);
   const poi=pois.find(p=>p.id===site.poiId);
   assert.deepEqual([site.name,site.x,site.z],[poi.name,poi.world.x,poi.world.z]);
   assert.equal(site.dimensionsEstimated.estimated,true);
   if(key==='-5_2'){
    assert.deepEqual(Object.keys(site.claims).sort(),['key','name','source','tags']);
    assert.deepEqual(site.claims.tags,poi.position.osmTags);
   }
   if(site.tablet){
    const pond=entry.water.find(w=>w.sourceKey==='way/1380355958');
    const box={x:site.x,z:site.z,alongX:1,alongZ:0,halfAlong:site.width/2,halfAcross:site.depth/2};
    assert.ok(!scenicFootprintTouchesRegion(box,pond,.525+1.47));
   }
   for(const mesh of group.children){
    assert.ok(mesh.isMesh&&!mesh.castShadow);
    const {geometry,material}=mesh,map=material.map;
    geometries.set(geometry,0);
    geometry.addEventListener('dispose',()=>geometries.set(geometry,geometries.get(geometry)+1));
    if(map)inscriptions.add(map.userData.sign.text);
    for(const resource of [material,map].filter(Boolean))if(!shared.has(resource)){
     shared.set(resource,0);resource.addEventListener('dispose',()=>shared.set(resource,shared.get(resource)+1));
    }
   }
  }
  const index=createWalkSurfaceIndex(entry.group);
  assert.equal(index.obstacles.length,key==='-5_2'?6:23);
  index.dispose();disposeTree(entry.group);
  assert.ok([...geometries.values()].every(n=>n===1));
  assert.ok([...shared.values()].every(n=>n===0));
 }
 assert.deepEqual([...inscriptions].sort(),['《沁园春·长沙》新诗词碑','竹园'].sort());
 kit.dispose();
 assert.ok([...shared.values()].every(n=>n===1));
});
