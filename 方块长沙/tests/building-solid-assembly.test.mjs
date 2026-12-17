import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {createBuildingGeometry,addBuildingFoundation,buildingSolidFootprint,partitionFacadeBands,createBuildingKit} from '../src/building-facade.mjs';
import {createBuildingVolumeSet} from '../src/building-volumes.mjs';
import {BUILDING_SURFACE as S,roofHeightAt} from '../src/building-roofs.mjs';
import {resolveBuildingDimensions} from '../src/building-dimensions.mjs';
import {sampleTerrain,hitsBuilding} from '../src/world.mjs';
import {createPixelPalette} from '../src/pixel-surfaces.mjs';

const near=(a,b,e=1e-4)=>assert.ok(Math.abs(a-b)<e,`${a} != ${b}`),ring=(x,z,w,d)=>[[x,z],[x+w,z],[x+w,z+d],[x,z+d]],entry={originX:0,originZ:0};
const materials={wall:new THREE.MeshBasicMaterial({side:THREE.DoubleSide}),pavement:new THREE.MeshBasicMaterial({side:THREE.DoubleSide})};
const bands=[{id:'wall',minHeight:0,maxHeight:60,material:'wall',repeatWidth:4,repeatHeight:3}];
const dispose=set=>set.traverse(o=>o.geometry?.dispose());
function combination(b,{origin=entry,top=b.height,base=0,ground=null,roofSource=b}={}){
 return createBuildingVolumeSet({building:b,entry:origin,heightMeters:top,levels:3,baseElevation:base,
  volumes:[{id:'source-solid',polygon:b.polygon,holes:b.holes??[],minHeight:0,maxHeight:top,roofSource}],bands:[{...bands[0],maxHeight:top}],materials,sampleGround:ground});
}

test('all seven actual source roofs share geometry heights and occupancy in ordinary and combination consumers',()=>{
 const cases=['-5_0','-5_2','2_4'].flatMap(key=>JSON.parse(readFileSync(`data/chunks/${key}.json`)).buildings.filter(b=>b.assetSource?.tags['roof:shape']).map(b=>({key,b})));assert.equal(cases.length,7);
 for(const{key,b}of cases){const before=JSON.stringify(b),d=resolveBuildingDimensions(b),[x,z]=key.split('_').map(Number),origin={originX:x*1024,originZ:z*1024},ordinary=createBuildingGeometry(b,origin,d).geometry,set=combination(b,{origin,top:d.heightMeters});
  try{set.updateMatrixWorld(true);const r=set.userData.volumes[0].roof;assert.equal(r.status,'pitched');assert.equal(r.sourceKey,b.assetSource.key);assert.deepEqual(r,ordinary.userData.roofProfile);
   const p=r.frame.centre,v=r.frame.v,check=(x,z)=>{const hit=new THREE.Raycaster(new THREE.Vector3(x-origin.originX,1000,z-origin.originZ),new THREE.Vector3(0,-1,0)).intersectObject(set,true)[0];assert.ok(hit);near(hit.point.y,roofHeightAt(r,x,z));return{x,z,y:hit.point.y};};
   const ridge=check(...p),eave=check(p[0]+v[0]*r.frame.halfV*.98,p[1]+v[1]*r.frame.halfV*.98),c=set.userData.collisionFootprints[0];assert.ok(ridge.y>eave.y);assert.equal(hitsBuilding(c,eave.x,eave.z,eave.y+.01),false);assert.equal(hitsBuilding(c,ridge.x,ridge.z,ridge.y-.1),true);
   assert.equal(JSON.stringify(b),before);
  }finally{ordinary.dispose();dispose(set);}
 }
});

test('steep roofs and gable ends retain cap material while the collision clears air above low eaves',()=>{
 const b={id:'steep',height:30,polygon:ring(0,0,20,10),assetSource:{key:'way/steep',tags:{building:'yes','roof:shape':'gabled','roof:height':'20'}}},set=combination(b);
 try{let roof=0,gable=0;set.traverse(o=>{if(!o.isMesh)return;const role=o.geometry.attributes.surfaceRole;for(let i=0;i<role.count;i+=3)if([S.ROOF,S.GABLE].includes(role.getX(i))){assert.equal(o.material,materials.pavement);if(role.getX(i)===S.ROOF)roof++;else gable++;}});assert.ok(roof&&gable);
  const c=set.userData.collisionFootprints[0];assert.equal(hitsBuilding(c,10,.1,15),false);assert.equal(hitsBuilding(c,10,5,15),true);
 }finally{dispose(set);}
});

test('a parent roof is not inherited by arbitrary setbacks; bound part roofs retain their own top inside the envelope',()=>{
 const b={id:'parent',height:30,polygon:ring(0,0,20,10),assetSource:{key:'way/parent',tags:{building:'yes','roof:shape':'hipped','roof:height':'8'}}},args={building:b,entry,heightMeters:30,levels:3,baseElevation:0,bands,materials};
 const flat=createBuildingVolumeSet({...args,volumes:[{id:'setback',polygon:ring(2,2,8,4),minHeight:10,maxHeight:30}]}),part={id:'part',polygon:ring(2,2,8,4),assetSource:{key:'way/part',tags:{'building:part':'yes','roof:shape':'gabled','roof:height':'2'}}},pitched=createBuildingVolumeSet({...args,volumes:[{id:'part',polygon:part.polygon,minHeight:3,maxHeight:12,roofSource:part}]});
 try{assert.equal(flat.userData.volumes[0].roof.status,'flat');assert.equal(flat.userData.volumes[0].roof.sourceKey,null);assert.equal(pitched.userData.volumes[0].roof.sourceKey,'way/part');assert.equal(pitched.userData.volumes[0].roof.topMeters,12);assert.equal(pitched.userData.collisionFootprints[0].maxY,12);assert.equal(pitched.userData.collisionFootprints[0].minY,3);}finally{dispose(flat);dispose(pitched);}
});

test('combination foundations follow actual terrain triangles, preserve courtyard and raised clearance, and use independent material and metre UVs',()=>{
 const origin={...entry,terrain:{resolution:5,size:64,heights:Array.from({length:25},(_,i)=>i===2?48:60)}},b={id:'terrain-court',height:10,polygon:ring(2,0,60,32),holes:[ring(20,8,8,12)]},set=combination(b,{top:10,base:60,ground:(x,z)=>sampleTerrain(origin,x,z),origin,roofSource:null});
 try{set.updateMatrixWorld(true);const floor=set.userData.volumes[0].foundation;near(floor.dropMeters,12);assert.ok(floor.triangles>0);near(set.userData.collisionFootprints[0].minY,48);
  for(const x of[18,25,32,39,45]){const ground=sampleTerrain(origin,x,0),ray=new THREE.Raycaster(new THREE.Vector3(x,(ground+60)/2,-2),new THREE.Vector3(0,0,1),0,3),hit=ray.intersectObject(set,true)[0];if(ground<59.99){assert.ok(hit,`foundation gap at ${x}`);assert.equal(hit.object.material,materials.pavement);assert.equal(hit.object.userData.buildingSurfaceRole,'foundation');}}
  assert.equal(hitsBuilding(set.userData.collisionFootprints[0],24,16,50),false);assert.equal(new THREE.Raycaster(new THREE.Vector3(24,100,16),new THREE.Vector3(0,-1,0)).intersectObject(set,true).length,0);
  const foundationMeshes=set.children.filter(m=>m.userData.buildingSurfaceRole==='foundation');for(const m of foundationMeshes){const{position:p,uv}=m.geometry.attributes;for(let i=0;i<p.count;i++)near(uv.getY(i),p.getY(i)/2);}
  const upper=createBuildingVolumeSet({building:b,entry:origin,heightMeters:10,baseElevation:60,levels:3,volumes:[{id:'raised',polygon:b.polygon,minHeight:4,maxHeight:10}],bands,materials,sampleGround:()=>30});assert.equal(upper.userData.volumes[0].foundation.triangles,0);near(upper.userData.collisionFootprints[0].minY,64);dispose(upper);
 }finally{dispose(set);}
});

test('ordinary and combination consumers derive identical foundation/roof occupancy from one solid',()=>{
 const b={id:'both',height:12,polygon:ring(0,0,20,10),assetSource:{key:'way/both',tags:{building:'yes','roof:shape':'gabled','roof:height':'3'}}},d=resolveBuildingDimensions(b),g=createBuildingGeometry(b,entry,d).geometry,ground=x=>60-x*.1;
 try{addBuildingFoundation(g,{building:b,entry,dimensions:d,baseElevation:60,sampleGround:ground});const a=buildingSolidFootprint(g,{building:b,dimensions:d,baseElevation:60}),set=combination(b,{base:60,ground});assert.deepEqual(set.userData.collisionFootprints[0],a);dispose(set);
  const parts=partitionFacadeBands(g,[{...bands[0],maxHeight:12}]);assert.ok(parts.some(p=>p.band.id==='foundation'));for(const p of parts)p.geometry.dispose();
 }finally{g.dispose();}
});

test('ordinary foundations retain their existing plinth UV and shade while gaining an explicit role',()=>{
 const surfaces=createPixelPalette(),kit=createBuildingKit({surfaces}),b={id:'plinth',height:12,polygon:ring(0,0,20,10),assetSource:{key:'way/plinth',tags:{building:'apartments',height:'12'}}},d=resolveBuildingDimensions(b),g=createBuildingGeometry(b,entry,d).geometry;
 try{kit.create(b,g,60,entry,d,{sampleGround:x=>60-x*.1});const{surfaceRole:r,position:p,color,uv,facadeBays}=g.attributes;let count=0,uvRange=new Set();for(let i=0;i<r.count;i++)if(r.getX(i)===S.FOUNDATION){count++;near(color.getX(i),.7);assert.equal(facadeBays.getX(i),-1);near(uv.getY(i),p.getY(i)/2);uvRange.add(uv.getX(i));}assert.ok(count>0&&uvRange.size>2);}finally{g.dispose();kit.dispose();surfaces.dispose();}
});

test('explicitly source-clipped combination solids keep one ridge and no invented chunk-edge wall or foundation',()=>{
 const full={id:'crossing',height:12,polygon:[[1000,100],[1040,120],[1030,140],[990,120]],assetSource:{key:'way/crossing',tags:{building:'yes','roof:shape':'gabled','roof:height':'3'}}},clip=(polygon,less)=>{const result=[];for(let i=0;i<polygon.length;i++){const a=polygon[i],b=polygon[(i+1)%polygon.length],da=less?1024-a[0]:a[0]-1024,db=less?1024-b[0]:b[0]-1024;if(da>=0)result.push(a);if((da>=0)!==(db>=0)){const t=da/(da-db);result.push([1024,a[1]+(b[1]-a[1])*t]);}}return result;},sets=[];
 try{for(const [i,less]of [true,false].entries()){
  const origin={originX:i*1024,originZ:0},set=createBuildingVolumeSet({building:full,entry:origin,heightMeters:12,baseElevation:60,levels:3,bands:[{...bands[0],maxHeight:12}],materials,sampleGround:()=>59,
   volumes:[{id:'cut',polygon:clip(full.polygon,less),sourceFootprint:{polygon:full.polygon},roofSource:full,minHeight:0,maxHeight:12}]});
  set.position.x=origin.originX;set.updateMatrixWorld(true);sets.push(set);
  set.traverse(o=>{if(!o.isMesh)return;const p=o.geometry.attributes.position,r=o.geometry.attributes.surfaceRole;for(let j=0;j<p.count;j+=3)if([S.WALL,S.GABLE,S.FOUNDATION].includes(r.getX(j)))assert.ok(![0,1,2].every(k=>Math.abs(p.getX(j+k)+origin.originX-1024)<1e-5));});
 }const ys=sets.map((s,i)=>new THREE.Raycaster(new THREE.Vector3(1024+(i?.001:-.001),100,126),new THREE.Vector3(0,-1,0)).intersectObject(s,true)[0]?.point.y);assert.ok(ys.every(Number.isFinite));near(ys[0],ys[1],.001);
 }finally{sets.forEach(dispose);}
});
