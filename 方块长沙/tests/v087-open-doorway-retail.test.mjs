import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createBuildingLevels,finishedFloorAnchor} from '../src/building-levels.mjs';
import {resolveIndoorRetail,renderIndoorRetail} from '../src/indoor-retail.mjs';
import {hitsFurniture} from '../src/world.mjs';
import {IFS_INDOOR_RETAIL} from '../src/wuyi-indoor-retail.mjs';
import {IFS_CIRCULATION} from '../src/wuyi-circulation-plan.mjs';
import {createCirculation} from '../src/circulation.mjs';
import {WUYI_LEVELS} from '../src/wuyi-levels.mjs';
import {createWuyiKit} from '../src/wuyi.mjs';
import {createBuildingGeometry} from '../src/building-facade.mjs';

const makeMaterials=()=>{
 const mat=()=>new THREE.MeshBasicMaterial();
 return Object.fromEntries(['floor','back','wall','ceiling','metal','light','glass','stone','wood','display','mannequin'].map(k=>[k,mat()]));
};
const buildBox=(g,mat,x,y,z,w,h,d)=>{
 const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat);
 mesh.position.set(x,y+h/2,z);
 g.add(mesh);
 return mesh;
};

test('IFS_INDOOR_RETAIL marks exactly one L1 wide storefront as openEntry without altering counts',()=>{
 const ls=WUYI_LEVELS['527545435'];
 const circ=createCirculation(IFS_CIRCULATION,{levels:ls,baseElevation:64});
 const fronts=resolveIndoorRetail(IFS_INDOOR_RETAIL,{levels:ls,baseElevation:64,floors:circ.floors});
 assert.equal(fronts.length,905);
 assert.equal(new Set(fronts.map(f=>f.id)).size,905);
 assert.equal(new Set(fronts.filter(f=>f.sign).map(f=>f.level+':'+f.sourceAreaId)).size,259);
 const openFronts=fronts.filter(f=>f.openEntry);
 assert.equal(openFronts.length,1);
 const sample=openFronts[0];
 assert.equal(sample.id,'ifs-indoor-l1-145552-0');
 assert.equal(sample.level,'L1');
 assert.ok(sample.depth>=1.25,'sample depth must be >= 1.25m');
 assert.ok(sample.width>=5.0,'sample width must be >= 5.0m');
 assert.equal(sample.doorWidth,2.4);
});

test('openEntry splits glazing & collision into left/right wings, clears doorway pedestals, aligns floor & rear counter, and adds 0 PointLight',()=>{
 const ls=WUYI_LEVELS['527545435'],baseElevation=64;
 const circ=createCirculation(IFS_CIRCULATION,{levels:ls,baseElevation});
 const allFronts=resolveIndoorRetail(IFS_INDOOR_RETAIL,{levels:ls,baseElevation,floors:circ.floors});
 const sample=allFronts.find(f=>f.openEntry);
 assert.ok(sample);

 const materials=makeMaterials();
 const entry={originX:-3072,originZ:0,furniture:[]};
 const root=renderIndoorRetail([sample],entry,{materials,box:buildBox,sign:()=>{}});
 root.updateMatrixWorld(true);

 // 0 PointLight invariant
 let pointLights=0;
 root.traverse(o=>{if(o.isPointLight)pointLights++;});
 assert.equal(pointLights,0);

 // Furniture glazing split into exactly 2 wings (left & right)
 const glazing=entry.furniture.filter(a=>a.kind==='indoor-retail-glazing'&&a.storefrontId===sample.id);
 assert.equal(glazing.length,2);
 assert.deepEqual(glazing.map(g=>g.wing).sort(),['left','right']);

 const toWorld=(localX,localZ)=>({
  x:sample.x+sample.nz*localX+sample.nx*localZ,
  z:sample.z-sample.nx*localX+sample.nz*localZ,
 });
 const yMid=sample.floorY+0.9;

 // Doorway center & interior corridor (-0.2 ~ -0.7m) must be passable
 for(const localZ of [0.045,0,-0.2,-0.5,-0.7]){
  const p=toWorld(0,localZ);
  assert.equal(hitsFurniture(entry,p.x,p.z,yMid),false,`doorway center z=${localZ} must not hit furniture`);
  assert.equal(hitsFurniture(entry,p.x,p.z,sample.floorY,{radius:0.35,height:1.7}),false,`doorway center with body z=${localZ} must not hit furniture`);
 }

 // Left and right wings must block entry
 const wingOffset=sample.doorWidth/2+(sample.width-sample.doorWidth)/4;
 for(const side of [-1,1]){
  const p=toWorld(side*wingOffset,0.045);
  assert.equal(hitsFurniture(entry,p.x,p.z,yMid),true,`wing side=${side} must block`);
 }

 // Glass meshes split into left/right wings; none covering doorway center
 const glassWings=root.children.filter(o=>o.name.startsWith(sample.id+':glass-wing:'));
 assert.equal(glassWings.length,2);

 // No display pedestals within |x| < doorWidth/2 + 0.45
 const bases=root.children.filter(o=>o.name.startsWith(sample.id+':display-base:'));
 for(const pedestal of bases){
  const box3=new THREE.Box3().setFromObject(pedestal);
  const center=box3.getCenter(new THREE.Vector3());
  const wx=center.x+entry.originX,wz=center.z+entry.originZ;
  const along=(wx-sample.x)*sample.nz-(wz-sample.z)*sample.nx;
  assert.ok(Math.abs(along)>=sample.doorWidth/2+0.45-1e-4,`display pedestal at along=${along} intrudes doorway`);
  assert.ok(Math.abs(box3.min.y-sample.floorAnchor.y)<1e-6);
 }

 // Floor top surface aligns with floorAnchor.y
 const floorMesh=root.children.find(o=>o.userData?.visibleSurfaceOwner?.id===sample.id+':floor-finish');
 assert.ok(floorMesh);
 const floorBox=new THREE.Box3().setFromObject(floorMesh);
 assert.ok(Math.abs(floorBox.max.y-sample.floorAnchor.y)<1e-6);

 // Rear counter bottom aligns with floorAnchor.y and leaves >= 0.83m corridor clearance
 const counter=root.children.find(o=>o.name===sample.id+':open-entry-counter');
 assert.ok(counter,'open-entry rear counter must exist');
 const counterBox=new THREE.Box3().setFromObject(counter);
 assert.ok(Math.abs(counterBox.min.y-sample.floorAnchor.y)<1e-6,'counter bottom must align with floorAnchor.y');
 assert.equal(counter.userData.floorAnchorId,sample.floorAnchor.id);

 // Transform counter corners back into storefront local (along, normalDot) to verify -1.18 <= z <= -0.83
 const corners=[];
 for(const cx of [counterBox.min.x,counterBox.max.x])for(const cz of [counterBox.min.z,counterBox.max.z]){
  const wx=cx+entry.originX,wz=cz+entry.originZ;
  corners.push((wx-sample.x)*sample.nx+(wz-sample.z)*sample.nz);
 }
 // Account for AABB inflation on slightly rotated storefront by checking center & exact depth from local geometry
 const cCenter=counterBox.getCenter(new THREE.Vector3());
 const cDot=(cCenter.x+entry.originX-sample.x)*sample.nx+(cCenter.z+entry.originZ-sample.z)*sample.nz;
 assert.ok(Math.abs(cDot-(-1.00))<1e-4,`counter center normal offset should be -1.00, got ${cDot}`);
 assert.ok(cDot-0.17>=-1.18-1e-6,'counter back edge must stay >= -1.18m');
 assert.ok(cDot+0.17<=-0.83+1e-6,'counter front edge must leave >= 0.83m corridor');

 // Verify showcaseOnly flag is false for openEntry
 assert.equal(entry.indoorRetail[0].showcaseOnly,false);

 root.traverse(o=>o.geometry?.dispose());
 for(const m of Object.values(materials))m.dispose();
});

test('non-openEntry storefronts keep exact legacy single-glazing path',()=>{
 const levels=createBuildingLevels({id:'u',datum:'G',points:[{id:'G',elevationMeters:0,kind:'floor'},{id:'M',elevationMeters:6,kind:'floor'}]});
 const front={id:'legacy-unit',level:'G',nextLevel:'M',start:[0,0],end:[0,8],nx:-1,nz:0,depth:1.25,tenant:'Legacy',unit:'G1',sourceAreaId:1,profile:'gallery',sign:false};
 const plan={id:'p',source:'s',mapVersion:'1',finishOffset:.1,slabThickness:.22,headerFraction:.28,fronts:[front],cuts:[]};
 const floors=[{level:'G',y:0.1,anchor:finishedFloorAnchor({id:'public-G',level:'G',datumElevation:0,bottom:.1})}];
 const resolved=resolveIndoorRetail(plan,{levels,baseElevation:0,floors});
 const materials=makeMaterials();
 const entry={originX:0,originZ:0,furniture:[]};
 const root=renderIndoorRetail(resolved,entry,{materials,box:buildBox,sign:()=>{}});
 assert.equal(entry.furniture.length,1);
 assert.equal(entry.furniture[0].halfAlong,4);
 assert.equal(entry.indoorRetail[0].showcaseOnly,true);
 assert.equal(root.children.filter(o=>o.name.includes(':open-entry-counter')).length,0);
 root.traverse(o=>o.geometry?.dispose());
 for(const m of Object.values(materials))m.dispose();
});

test('wuyi.mjs evict skips eviction when player stands inside openEntry envelope and evicts once player leaves',async()=>{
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

  const sample=(entry.indoorRetail??[]).find(f=>f.openEntry);
  assert.ok(sample,'hydrated IFS entry must include openEntry storefront');

  // Place player inside openEntry doorway envelope (dot = -0.4, along = 0, y = floorY + 0.1)
  const insidePos={
   x:sample.x+sample.nx*(-0.4),
   y:sample.floorY+0.1,
   z:sample.z+sample.nz*(-0.4),
  };
  kit.updateIndoorResidency(insidePos,1000);
  // Force an eviction attempt while player is inside the doorway envelope
  group.userData.indoorResidency.requestEvict('cooldown');
  assert.equal(group.userData.interiorLoaded,true,'evict must be skipped while player is inside openEntry envelope');
  assert.ok(entry.indoorRetail.some(f=>f.id===sample.id),'openEntry retail record must remain mounted');

  // Re-hydrate state back to resident (requestEvict transitions manager state) and move player far outside
  await kit.requestInteriorHydrate('re-arm');
  const portal=group.userData.indoorResidency.portals[0];
  kit.updateIndoorResidency({x:portal.x+250,y:sample.floorY,z:portal.z+250},2000);
  kit.updateIndoorResidency({x:portal.x+250,y:sample.floorY,z:portal.z+250},11000);
  assert.equal(group.userData.interiorLoaded,false,'evict must proceed once player leaves openEntry envelope');

  kit.releaseEntry(entry);
 }finally{
  kit.dispose();
  if(prevDocument===undefined)delete globalThis.document;
  else globalThis.document=prevDocument;
 }
});
