import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {scenicFurnitureRows,scenicFootprintTouchesRegion,scenicRoadConflict,validateScenicFurniture} from '../src/scenic-furniture.mjs';
import {ORANGE_SOUTH_TIP_SITES} from '../src/orange-south-tip.mjs';
import {createEnvironmentKit} from '../src/environment-objects.mjs';
import {createHeritageKit} from '../src/heritage-kit.mjs';
import {findPlaceInteraction,loadedInteractionPlaces} from '../src/place-interactions.mjs';
import {createSiteGrading,heritageGradingFields} from '../src/site-grading.mjs';
import {prepareRoadSection,roadBandGeometry,roadJointPatches} from '../src/road-sections.mjs';
import {walkSurface,createWalkSurfaceIndex} from '../src/walk-spaces.mjs';
import {ACTOR_BODY} from '../src/actor-motion.mjs';
import {disposeTree,hitsFurniture,sampleBaseTerrain,sampleTerrain} from '../src/world.mjs';

const chunk=key=>JSON.parse(readFileSync('data/chunks/'+key+'.json'));

test('curated placements clear the runtime road envelopes and existing source solids',()=>{
 const kit=createHeritageKit({signs:false}),material=new THREE.MeshBasicMaterial();
 material.userData.worldShared=true;
 for(const key of ['-5_3','-4_1']){
  const data=chunk(key),entry={...data,originX:data.ix*1024,originZ:data.iz*1024,group:new THREE.Group()};
  entry.group.position.set(entry.originX,0,entry.originZ);
  const heightAt=(x,z)=>sampleTerrain(entry,x,z);
  kit.prepare(entry,data,[],sampleBaseTerrain);
  entry.siteGrading=createSiteGrading(heritageGradingFields(entry.heritageSites,data),entry,(x,z)=>sampleBaseTerrain(entry,x,z));
  entry.roads=data.roads.map(road=>prepareRoadSection({...road,groundConforming:road.elevationMode==='ground',
   points:road.points.map(([x,y,z])=>({x,y:road.elevationMode==='ground'?heightAt(x,z)??y:y,z}))},entry));
  for(const road of entry.roads)for(const band of road.crossSection.bands){
   entry.group.add(walkSurface(new THREE.Mesh(roadBandGeometry(road,band,entry),material),{id:key+'-road-'+road.id,footprintOnly:true}));
  }
  for(const [i,joint] of roadJointPatches(entry.roads,entry,sampleTerrain).entries()){
   entry.group.add(walkSurface(new THREE.Mesh(joint.geometry,material),{id:key+'-road-joint-'+i,footprintOnly:true}));
  }
  kit.decorate(entry,data,[],sampleTerrain);
  const index=createWalkSurfaceIndex(entry.group);
  entry.furniture??=[];entry.furniture.push(...index.obstacles);
  if(key==='-5_3'){
   const ramp=entry.heritage.find(h=>h.id==='wentian-platform').precinct.regions.find(r=>r.id==='ramp');
   const footprints=[...ORANGE_SOUTH_TIP_SITES.map(s=>({x:s.x,z:s.z,halfAlong:s.width/2,halfAcross:s.depth/2,alongX:1,alongZ:0})),
    {x:(ramp.polygon[0][0]+ramp.polygon[2][0])/2,z:(ramp.polygon[0][1]+ramp.polygon[2][1])/2,halfAlong:1.4,halfAcross:6.305,alongX:1,alongZ:0}];
   for(const box of footprints){
    assert.equal(scenicRoadConflict(entry.group,box),null);
    assert.ok(![...entry.water,...entry.buildings].some(r=>scenicFootprintTouchesRegion(box,r)));
   }
  }
  const result=validateScenicFurniture(entry,heightAt);
  assert.deepEqual(result.rejected,[]);
  assert.equal(result.objects.length,scenicFurnitureRows(key).length);
  const blocker=result.objects[0];
  entry.furniture.push({x:blocker.x,z:blocker.z,radius:.1,minY:blocker.y,maxY:blocker.y+2});
  assert.equal(validateScenicFurniture(entry,heightAt).objects.some(o=>o.id===blocker.id),false);
  index.dispose();disposeTree(entry.group);
 }
 material.dispose();kit.dispose();
});

test('inflated footprint detects crossings and corners while respecting water holes',()=>{
 const box={x:0,z:0,alongX:1,alongZ:0,halfAlong:2,halfAcross:.12};
 const polygon=(a,b,c,d)=>[[a,b],[c,b],[c,d],[a,d]];
 assert.equal(scenicFootprintTouchesRegion(box,{polygon:polygon(-5,.64,5,.7)}),true);
 assert.equal(scenicFootprintTouchesRegion(box,{polygon:polygon(2.37,.49,4,4)}),true);
 assert.equal(scenicFootprintTouchesRegion(box,{polygon:polygon(2.38,.50,4,4)}),false);
 assert.equal(scenicFootprintTouchesRegion(box,{polygon:polygon(-9,-9,9,9),holes:[polygon(-3,-2,3,2)]}),false);
 const catalog=JSON.parse(readFileSync('data/environment-objects.json'));
 assert.deepEqual(catalog.counts,{tree:193,bench:1,lamp:0,guidepost:8});
 assert.equal(catalog.objects.length,202);
});

test('ten load cycles keep six usable spots, shadow-free instances and single-disposal shared labels',()=>{
 const previous=globalThis.document;
 globalThis.document={createElement(){const canvas={};canvas.getContext=()=>({canvas,fillRect(){},fillText(){},measureText:()=>({width:60})});return canvas;}};
 const kit=createEnvironmentKit({materialFor:()=>new THREE.MeshBasicMaterial()});
 const shared=new Map();
 try{
  for(let i=0;i<10;i++){
   let spots=0;
   for(const key of ['-5_3','-4_1']){
    const entry={key,originX:0,originZ:0,group:new THREE.Group()};
    const {root,objects,batches}=kit.build(entry,scenicFurnitureRows(key).map(r=>({...r,y:30})),{heightAt:()=>30,castShadow:false});
    entry.environmentEvidence={interactiveAuthored:objects.filter(o=>o.interactiveAuthored)};
    assert.ok(batches.every(b=>b.castShadow===false));
    const railing=entry.furniture.filter(c=>c.environmentId==='dufu-south-railing');
    if(key==='-4_1'){
     assert.equal(railing.length,5);
     assert.equal(Math.max(...railing.map(c=>c.maxY)),31.08);
    }
    for(const object of entry.environmentEvidence.interactiveAuthored){
     const opts={bodyRadius:.5,standingAt:p=>hitsFurniture(entry,p.x,p.z,p.y,ACTOR_BODY)?null:{y:p.y}};
     const place=[...loadedInteractionPlaces([entry],object,opts)].find(p=>p.id===object.id);
     assert.equal(place.anchors.length,1);
     assert.ok(findPlaceInteraction(place.anchors[0],[place]));
     assert.deepEqual([...loadedInteractionPlaces([],object,opts)],[]);
     spots++;
    }
    const geometries=new Map();
    root.traverse(o=>{
     if(!o.isMesh)return;
     assert.equal(o.castShadow,false);
     geometries.set(o.geometry,0);
     o.geometry.addEventListener('dispose',()=>geometries.set(o.geometry,geometries.get(o.geometry)+1));
     for(const resource of [o.material,o.material.map].filter(Boolean))if(!shared.has(resource)){
      shared.set(resource,0);resource.addEventListener('dispose',()=>shared.set(resource,shared.get(resource)+1));
     }
     if(o.material.map)assert.equal(o.material.map.userData.sign.text,'景点导览');
    });
    disposeTree(entry.group);
    assert.ok([...geometries.values()].every(n=>n===1));
    assert.ok([...shared.values()].every(n=>n===0));
   }
   assert.equal(spots,6);
  }
 }finally{kit.dispose();globalThis.document=previous;}
 assert.ok([...shared.values()].every(n=>n===1));
});
