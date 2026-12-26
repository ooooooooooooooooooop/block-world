import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {hitsFurniture} from '../src/world.mjs';
import {createWuyiKit} from '../src/wuyi.mjs';
import {createBuildingGeometry} from '../src/building-facade.mjs';

test('five hydrated L1 doorways admit the actor, block both wings and counter, and defer eviction until exit',async()=>{
 const prevDocument=globalThis.document;
 globalThis.document={
  createElement:()=>{
   const canvas={width:0,height:0,ownerDocument:null,getContext:()=>ctx};
   const ctx={
    canvas,save(){},restore(){},scale(){},translate(){},rotate(){},
    beginPath(){},closePath(){},moveTo(){},lineTo(){},arc(){},ellipse(){},
    fill(){},stroke(){},fillRect(){},strokeRect(){},clearRect(){},
    fillText(){},strokeText(){},measureText:t=>({width:String(t).length*10}),
    createLinearGradient:()=>({addColorStop(){}}),createRadialGradient:()=>({addColorStop(){}}),
   };
   return canvas;
  },
 };
 const kit=createWuyiKit();
 const entry={
  key:'-3_0',originX:-3072,originZ:0,group:new THREE.Group(),
  buildingBases:new Map(),furniture:[],pedestrianPaths:[],roads:[],
 };
 try{
  const podiumId='527545435';
  const feature=kit.WUYI.features[podiumId];
  const building={id:podiumId,name:feature.name,polygon:feature.polygon,holes:feature.holes??[],tags:feature.tags??{}};
  const {geometry}=createBuildingGeometry(building,entry,{heightMeters:42,bodyHeightMeters:42,minHeightMeters:0});
  const group=kit.detailBuilding(building,geometry,0,entry,{sampleGround:()=>0});
  await kit.requestInteriorHydrate('test-open-doorway');
  assert.equal(group.userData.interiorLoaded,true);

  const ids=[145552,145593,145595,145599,145600].map(area=>'ifs-indoor-l1-'+area+'-0');
  const opened=entry.indoorRetail.filter(f=>f.openEntry);
  assert.deepEqual(opened.map(f=>f.id).sort(),ids);
  const body={radius:.35,height:1.7};
  for(const [index,id] of ids.entries()){
   const f=entry.indoorRetail.find(front=>front.id===id);
   assert.equal(f.level,'L1');
   assert.equal(f.doorWidth,2.4);
   assert.equal(f.showcaseOnly,false);
   const furniture=entry.furniture.filter(item=>item.storefrontId===id);
   assert.equal(furniture.filter(item=>item.kind==='open-entry-counter').length,1,id);
   const position=(along,dot)=>({
    x:f.x+f.nz*along+f.nx*dot,y:f.floorY,z:f.z-f.nx*along+f.nz*dot,
   });
   const blocked=(along,dot,height=0)=>{
    const {x,y,z}=position(along,dot);
    return hitsFurniture(entry,x,z,y+height,body);
   };
   for(const dot of [.4,.045,0,-.2,-.4,-.47])assert.equal(blocked(0,dot),false,id+' center '+dot);
   for(const side of [-1,1]){
    assert.equal(blocked(side*.84,.045),false,id+' inner edge');
    assert.equal(blocked(side*.86,.045),true,id+' glass edge');
    assert.equal(blocked(side*(f.width+f.doorWidth)/4,.045),true,id+' wing');
   }
   for(const dot of [-.49,-.7,-1])assert.equal(blocked(0,dot),true,id+' counter '+dot);
   assert.equal(blocked(0,-1,.93),false,id+' above counter');

   kit.updateIndoorResidency(position(0,-.4),1000+index*100);
   group.userData.indoorResidency.requestEvict('cooldown');
   assert.equal(group.userData.interiorLoaded,true,id+' must stay mounted');
   assert.ok(entry.indoorRetail.includes(f),id);
   await kit.requestInteriorHydrate('re-arm');
  }
  const sample=opened[0];
  const portal=group.userData.indoorResidency.portals[0];
  kit.updateIndoorResidency({x:portal.x+250,y:sample.floorY,z:portal.z+250},2000);
  kit.updateIndoorResidency({x:portal.x+250,y:sample.floorY,z:portal.z+250},11000);
  assert.equal(group.userData.interiorLoaded,false,'evict must proceed once player leaves openEntry envelope');

  assert.equal(entry.furniture.some(item=>item.kind==='open-entry-counter'),false);
  kit.releaseEntry(entry);
 }finally{
  kit.dispose();
  if(prevDocument===undefined)delete globalThis.document;
  else globalThis.document=prevDocument;
 }
});
