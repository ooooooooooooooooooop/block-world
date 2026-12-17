import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import {circulationVolumes} from '../src/circulation.mjs';
import {createBuildingLevels} from '../src/building-levels.mjs';
import {createBuildingVolumeSet,volumeSpansAt} from '../src/building-volumes.mjs';
import {createWuyiLevelSchedules} from '../src/wuyi-levels.mjs';
import {IFS_CIRCULATION as plan} from '../src/wuyi-circulation-plan.mjs';

test('IFS retains a terminal slab above both photographed northern public points',()=>{
 const input=JSON.parse(readFileSync(new URL('../data/authoring/source-space-ownership-r90/retail-shell-input.json',import.meta.url),'utf8'));
 const points=[[-2562.638294732084,384.1583584608913],[-2508.8039023412216,389.79710646156246]];
 for(const pitch of [6.6,7.2]){
  const levels=createWuyiLevelSchedules({ifsRetailPitch:pitch})['527545435'];
  // The export has frozen metric heights. Runtime recreates the lower-wing
  // shell at the current named termination before applying circulation cuts.
  const originalTop=input.levelSchedule.find(p=>p.id==='L5').elevationMeters;
  const hosts=input.volumes.map(v=>Math.abs(v.maxHeight-originalTop)<1e-6?{...v,maxHeight:pitch*4}:v);
  const volumes=circulationVolumes(hosts,plan,levels,{hostId:plan.buildingId});
  for(const point of points){const spans=volumeSpansAt(volumes,...point);assert.ok(spans.some(([a,b])=>a<=pitch*4-.22+1e-6&&b>=pitch*4-1e-6),`terminal slab absent at ${point}: ${JSON.stringify(spans)}`);}
 }
 assert.equal(plan.terminalBoundary.kind,'closed');assert.equal(plan.terminalBoundary.level,'L5');
});

function fixture(kind,base=18,pitch=4){
 const polygon=[[0,0],[10,2],[8,12],[-2,10]],hole=[[3,4],[5,4.4],[4.6,6.4],[2.6,6]];
 const levels=createBuildingLevels({id:'independent-room',datum:'ROOM',points:[{id:'ROOM',kind:'floor',elevationMeters:0},{id:'TOP',kind:kind==='closed'?'cap':'terrace',elevationMeters:pitch}]});
 const plan={slabThickness:.22,terminalBoundary:{level:'TOP',kind},volumeStages:[{id:'room',from:{id:'ROOM'},to:{id:'TOP',offset:kind==='closed'?-.22:0}},...(kind==='closed'?[{id:'TOPSlab',from:{id:'TOP',offset:-.22},to:{id:'TOP'}}]:[])],variants:[{sourcePolygon:polygon,sourceHoles:[hole],cuts:{room:[],TOPSlab:[{polygon,holes:[hole]}]}}]};
 const hostBase=base-1.25,volumes=circulationVolumes([{id:'host',polygon,holes:[hole],minHeight:1.25,maxHeight:pitch+1.25}],plan,levels,{spaceBaseElevation:base,hostBaseElevation:hostBase});
 return {polygon,hole,levels,plan,base,hostBase,volumes,pitch};
}

test('explicit termination changes the visible underside and solid, retaining a rotated hole and independent datum',()=>{
 for(const[base,pitch]of[[18,4],[73,7.2]])for(const kind of ['closed','open']){
  const f=fixture(kind,base,pitch);if(kind==='open'){assert.equal(f.volumes.length,0);continue;}
  const m=new T.MeshBasicMaterial({side:T.DoubleSide}),materials={pavement:m,stone:m,interiorCeiling:m,interiorWall:m};
  const group=createBuildingVolumeSet({building:{id:'terminal',polygon:f.polygon},entry:{originX:0,originZ:0},heightMeters:pitch+1.25,levels:1,baseElevation:f.hostBase,volumes:f.volumes,materials,bands:[{id:'stone',minHeight:0,maxHeight:pitch+1.25,material:'stone'}]});
  try{group.updateMatrixWorld(true);const ray=new T.Raycaster(new T.Vector3(1,base+1,3),new T.Vector3(0,1,0)),hits=ray.intersectObject(group,true);assert.ok(hits.length);assert.ok(Math.abs(hits[0].point.y-(base+pitch-.22))<1e-5);assert.equal(hits[0].object.userData.buildingSurfaceRole,'ceiling');
   const solid=group.userData.collisionFootprints;assert.ok(solid.some(v=>v.minY<=base+pitch-.22+1e-6&&v.maxY>=base+pitch-1e-6));
   const holeRay=new T.Raycaster(new T.Vector3(3.8,base+1,5.2),new T.Vector3(0,1,0));assert.equal(holeRay.intersectObject(group,true).length,0);assert.equal(volumeSpansAt(f.volumes,3.8,5.2).length,0);
  }finally{group.traverse(o=>o.geometry?.dispose());m.dispose();}
 }
});

test('stale termination kind, reference or thickness is rejected',()=>{
 const f=fixture('closed');
 for(const edit of [p=>{p.volumeStages.at(-1).from.offset=-.1;},p=>{p.terminalBoundary.kind='open';},p=>{p.terminalBoundary.level='ROOM';}]){
  const changed=structuredClone(f.plan);edit(changed);assert.throws(()=>circulationVolumes([{id:'host',polygon:f.polygon,holes:[f.hole],minHeight:1.25,maxHeight:f.pitch+1.25}],changed,f.levels,{spaceBaseElevation:f.base,hostBaseElevation:f.hostBase}),/terminal|interval/i);
 }
});
