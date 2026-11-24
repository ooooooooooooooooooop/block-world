import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {prepareRoadSection,roadSectionSurfaceAt,ROAD_SECTION_DEFAULTS} from '../src/road-sections.mjs';
import {assemblePublicBridgeAccesses} from '../src/public-bridge-access.mjs';
import {PUBLIC_BRIDGE_ACCESSES} from '../src/public-bridge-access-data.mjs';
import {createBuildingLevels} from '../src/building-levels.mjs';
import {createCirculation,renderCirculation} from '../src/circulation.mjs';

const chunk=JSON.parse(readFileSync(new URL('../data/chunks/-2_-1.json',import.meta.url),'utf8'));
const record=PUBLIC_BRIDGE_ACCESSES.find(r=>r.id==='bayi-furong-north');
function fixture(delta=0,hostId=record.hostRoad){
 const entry={key:'-2_-1',originX:-2048,originZ:-1024,terrain:{size:1024},group:new THREE.Group(),furniture:[],roads:[]};
 const raw=chunk.roads.find(r=>r.id===record.hostRoad);
 const road=prepareRoadSection({...raw,id:hostId,points:raw.points.map(([x,y,z])=>({x,y:y+delta,z})),groundConforming:false},entry);
 entry.roads.push(road);const m=new THREE.MeshBasicMaterial(),materials={floor:m,metal:m,glass:m,light:m,hedge:m};
 return {entry,road,materials,dispose(){entry.group.traverse(o=>o.geometry?.dispose());m.dispose();}};
}
test('source-bound outdoor bridge stairs propagate host elevation to all flights and retain two road contacts',()=>{
 for(const delta of [0,1]){
  const f=fixture(delta);try{
   const [e]=assemblePublicBridgeAccesses(f.entry,[record],{groundAt:()=>50,materials:f.materials});
   assert.equal(e.status,'assembled');assert.equal(e.hostRoad,record.hostRoad);assert.ok(e.upperLanding>e.capReach);
   const hostTop=roadSectionSurfaceAt(f.road,e.deckPoint.x,e.deckPoint.z,50).y-ROAD_SECTION_DEFAULTS.feetClearance;
   assert.ok(Math.abs(e.top-hostTop)<1e-8);assert.equal(e.points[0].y,50);assert.ok(Math.abs(e.points.at(-1).y-hostTop)<1e-8);
   assert.ok(e.flights.every(s=>s.riser<=.16&&s.tread>=.25));
   const path=f.entry.walkConnections.find(p=>p.id===record.id+':path');
   assert.equal(path.points[0].roadAccess,true);assert.equal(path.points.at(-1).roadAccess,true);
   assert.ok(path.points.slice(1,-1).every(p=>p.roadAccess===false));
   const sidewalk=f.entry.walkConnections.find(p=>p.id==='source-bridge-sidewalk:'+record.hostRoad);
   assert.ok(sidewalk);assert.equal(sidewalk.kind,'bridge-sidewalk');assert.equal(sidewalk.physicalValidation,'body');
   assert.ok(Math.max(...sidewalk.points.map(p=>p.y))-Math.min(...sidewalk.points.map(p=>p.y))>5,'intermediate bridge elevations survive between lower bank endpoints');
   assert.equal(sidewalk.points[0].roadAccess,true);assert.equal(sidewalk.points.at(-1).roadAccess,true);
   assert.ok(!f.entry.pedestrianPaths.some(p=>p.id===sidewalk.id),'source sidewalk is navigation only; no duplicate crowd');
  }finally{f.dispose();}
 }
});
test('a nearby but different bridge cannot supply the stair top',()=>{
 const f=fixture(0,'unrelated');try{
  const [e]=assemblePublicBridgeAccesses(f.entry,[record],{groundAt:()=>50,materials:f.materials});
  assert.equal(e.status,'missing-source-bridge');assert.equal(f.entry.walkConnections,undefined);
 }finally{f.dispose();}
});
test('outdoor ground without an internal level has no undefined space binding and explicit road contact survives',()=>{
 const levels=createBuildingLevels({id:'bridge',datum:'inside',points:[{id:'inside',kind:'floor',elevationMeters:0},{id:'deck',kind:'terrace',elevationMeters:4}]});
 const from={x:0,z:0,level:'external',bind:'outdoor-ground',roadAccess:true},to={x:0,z:20,level:'deck',roadAccess:true};
 const plan={id:'outside-access',objectId:'osm:way/1',name:'outdoor',source:'photo',finishOffset:0,floors:[],guards:[],
  stairs:[{id:'stairs',kind:'steps',from,to,width:2,landingLength:.45,maxRiser:.16}],route:{id:'route',width:2,points:[from,to]}};
 const c=createCirculation(plan,{levels,baseElevation:10,heightAt:()=>9}),entry={key:'test',originX:0,originZ:0,furniture:[]},m=new THREE.MeshBasicMaterial();
 const g=renderCirculation(c,entry,{floor:m,metal:m,glass:m,light:m});try{
  const surfaces=[];g.traverse(o=>{if(o.userData.walkSurface)surfaces.push(o.userData.walkSurface);});
  assert.ok(surfaces.length);assert.ok(surfaces.every(s=>s.levelRefs.every(Boolean)));
  assert.equal(entry.walkConnections.find(p=>p.id==='route').points[0].roadAccess,true);
  assert.equal(entry.walkConnections.find(p=>p.id==='route').points[1].roadAccess,true);
 }finally{g.traverse(o=>o.geometry?.dispose());m.dispose();}
});
