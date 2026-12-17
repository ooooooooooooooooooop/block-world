import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createBuildingVolumeSet} from '../src/building-volumes.mjs';
import {hitsBuilding} from '../src/world.mjs';
import {IFS_MASSING} from '../src/wuyi-massing.mjs';
import {IFS_LEVELS} from '../src/wuyi-levels.mjs';
import {levelElevation} from '../src/building-levels.mjs';

const materials={stone:new THREE.MeshBasicMaterial({side:THREE.DoubleSide}),pavement:new THREE.MeshBasicMaterial({side:THREE.DoubleSide})};
const bands=[{id:'stone',minHeight:0,maxHeight:10,material:'stone',repeatWidth:4,repeatHeight:3}];
const ring=(x,z,w,d)=>[[x,z],[x+w,z],[x+w,z+d],[x,z+d]];
const dispose=set=>set.traverse(o=>o.geometry?.dispose());

test('rotated layered solids keep a courtyard open and agree with visible roof heights and head clearance',()=>{
 const rotate=r=>r.map(([x,z])=>[200+x*.8-z*.6,100+x*.6+z*.8]);
 const outer=rotate(ring(0,0,12,12)),hole=rotate(ring(4,4,4,4)),upper=rotate(ring(0,0,4,4));
 const building={id:'rotated-court',polygon:outer,holes:[hole],height:10},original=JSON.stringify(building),entry={originX:192,originZ:96};
 const set=createBuildingVolumeSet({building,entry,heightMeters:10,levels:3,baseElevation:123,volumes:[{id:'podium',polygon:outer,holes:[hole],minHeight:0,maxHeight:4},{id:'setback-room',polygon:upper,minHeight:4,maxHeight:10}],bands,materials});
 try{
  set.updateMatrixWorld(true);
  const p=([x,z])=>({x:200+x*.8-z*.6,z:100+x*.6+z*.8}),occupied=(where,y)=>set.userData.collisionFootprints.some(v=>hitsBuilding(v,where.x,where.z,y));
  const roof=where=>new THREE.Raycaster(new THREE.Vector3(where.x-entry.originX,150,where.z-entry.originZ),new THREE.Vector3(0,-1,0)).intersectObject(set,true)[0]?.point.y??null;
  const courtyard=p([6,6]),terrace=p([10,10]),room=p([2,2]);
  assert.equal(occupied(courtyard,123),false);assert.equal(roof(courtyard),null);
  assert.equal(occupied(terrace,126.9),true);assert.equal(occupied(terrace,127),false);assert.equal(roof(terrace),127);
  assert.equal(occupied(room,128),true);assert.equal(roof(room),133);
  assert.equal(occupied(room,120),false);assert.equal(occupied(room,121.2),true);
  assert.equal(JSON.stringify(building),original);
 }finally{dispose(set);}
});

test('an authored inset wall survives an old source chunk-cut mask',()=>{
 const building={id:'inset',polygon:ring(0,0,12,12),sourceFootprint:{polygon:ring(0,0,12,12)}};
 const set=createBuildingVolumeSet({building,entry:{originX:0,originZ:0},heightMeters:10,levels:3,baseElevation:0,volumes:[{id:'room',polygon:ring(4,4,4,4),minHeight:4,maxHeight:10,material:'stone'}],materials});
 try{
  set.updateMatrixWorld(true);const ray=new THREE.Raycaster(new THREE.Vector3(1,7,6),new THREE.Vector3(1,0,0));
  assert.ok(ray.intersectObject(set,true).some(h=>Math.abs(h.point.x-4)<1e-6));
  assert.equal(hitsBuilding(set.userData.collisionFootprints[0],5,6,7),true);
 }finally{dispose(set);}
});

test('invalid frame, missing material and duplicate/out-of-envelope solids fail before a partial assembly is returned',()=>{
 const building={id:'invalid',polygon:ring(0,0,4,4)},v={id:'one',polygon:building.polygon,minHeight:0,maxHeight:10};
 const args={building,entry:{originX:0,originZ:0},heightMeters:10,levels:3,baseElevation:0,volumes:[v],bands,materials};
 for(const changes of [{baseElevation:NaN},{volumes:[v,{...v}]},{volumes:[{...v,maxHeight:11}]},{volumes:[{...v,minHeight:-1}]},{materials:{pavement:materials.pavement}},{volumes:[{...v,holes:[[[0,0],[1,1],[2,2]]]}]}])assert.throws(()=>createBuildingVolumeSet({...args,...changes}),/Invalid|Missing/);
});

test('IFS reconstruction distinguishes source height, authored elevations and conflicting floor-map alignment',()=>{
 const m=IFS_MASSING,r=m.reference;
 assert.equal(r.sourceHeightMeters,60);assert.equal(r.metricElevationsVerified,false);assert.equal(r.positionAccuracyProven,false);
 const coarseRms=Math.sqrt(r.calibration.anchors.slice(0,4).reduce((n,a)=>n+a.residualMetres**2,0)/4);
 assert.ok(Math.abs(coarseRms-4.4420155497)<1e-8);assert.ok(r.calibration.anchors.slice(4).every(a=>a.residualMetres<1e-8));
 assert.equal(r.calibration.holdouts.length,2);assert.ok(r.calibration.holdouts.every(a=>a.residualMetres<1.2));assert.equal(r.calibration.ratioUnitsDeclared,false);
 assert.equal(m.fractions,undefined);const e=name=>levelElevation(IFS_LEVELS,m.verticalAnchors[name]);
 assert.ok(e('lowerWingTop')<e('roofDeck')&&e('roofDeck')<e('roofRoomsTop'));
 assert.equal(r.referencePlantedAreaIds.length,14);assert.ok(m.plantings.length>=5&&m.upperSolids.length>=2&&m.roofSolids.length>3);
 assert.match(r.roofAccess,/no public roof route/);
});

test('public-space cuts keep exterior cladding, while actual inner walls and slab undersides use their own surface roles',()=>{
 const outer=ring(0,0,12,12),hole=ring(4,4,4,4),inside=new THREE.MeshBasicMaterial({side:THREE.DoubleSide}),ceiling=inside.clone();
 const set=createBuildingVolumeSet({building:{id:'roles',polygon:outer},entry:{originX:0,originZ:0},heightMeters:10,levels:3,baseElevation:0,
  volumes:[{id:'room',polygon:outer,holes:[hole],canonical:outer,minHeight:2,maxHeight:6,interiorMaterial:'interiorWall',ceilingMaterial:'interiorCeiling'}],bands,materials:{...materials,interiorWall:inside,interiorCeiling:ceiling}});
 try{
  set.updateMatrixWorld(true);const hit=(a,b)=>new THREE.Raycaster(new THREE.Vector3(...a),new THREE.Vector3(...b)).intersectObject(set,true)[0];
  assert.equal(hit([-2,4,2],[1,0,0]).object.material,materials.stone);
  assert.equal(hit([6,4,6],[-1,0,0]).object.material,inside);
  assert.equal(hit([2,1,2],[0,1,0]).object.material,ceiling);
  assert.equal(hit([2,9,2],[0,-1,0]).object.material,materials.pavement);
  assert.equal(hitsBuilding(set.userData.collisionFootprints[0],6,6,3),false);
  assert.equal(hitsBuilding(set.userData.collisionFootprints[0],2,2,3),true);
 }finally{dispose(set);inside.dispose();ceiling.dispose();}
});

test('merged nearly-collinear exterior edges keep cladding but a new corner chord remains an interior wall',()=>{
 const outer=ring(0,0,200,15),canonical=[[0,0],[70,.003],[200,0],[200,15],[0,15]],inside=new THREE.MeshBasicMaterial({side:THREE.DoubleSide});
 const make=polygon=>createBuildingVolumeSet({building:{id:'merged-edges',polygon:canonical},entry:{originX:0,originZ:0},heightMeters:10,levels:3,baseElevation:0,
  volumes:[{id:'public-cut',polygon,canonical,minHeight:0,maxHeight:6,interiorMaterial:'interiorWall'}],bands,materials:{...materials,interiorWall:inside}});
 const straight=make(outer),corner=make([[0,0],[200,0],[200,5],[0,15]]);
 try{
  straight.updateMatrixWorld(true);corner.updateMatrixWorld(true);
  for(const x of[30,100,170]){
   const hit=new THREE.Raycaster(new THREE.Vector3(x,3,-2),new THREE.Vector3(0,0,1)).intersectObject(straight,true)[0];
   assert.equal(hit.object.material,materials.stone);assert.equal(hit.object.userData.buildingSurfaceRole,'exterior');
  }
  const cut=new THREE.Raycaster(new THREE.Vector3(100,3,20),new THREE.Vector3(0,0,-1)).intersectObject(corner,true)[0];
  assert.equal(cut.object.material,inside);assert.equal(cut.object.userData.buildingSurfaceRole,'interior');
 }finally{dispose(straight);dispose(corner);inside.dispose();}
});
