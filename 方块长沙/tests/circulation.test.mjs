import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {circulationVolumes,createCirculation,circulationSurfaceAt,stairElevation,renderCirculation} from '../src/circulation.mjs';
import {IFS_CIRCULATION as plan} from '../src/wuyi-circulation-plan.mjs';
import {IFS_LEVELS,createWuyiLevelSchedules} from '../src/wuyi-levels.mjs';
import {createBuildingLevels} from '../src/building-levels.mjs';
import {hitsBuilding,hitsFurniture} from '../src/world.mjs';
const root=new URL('../',import.meta.url),input=JSON.parse(readFileSync(new URL('data/authoring/indoor-network-r36/retail-shell-input.json',root),'utf8'));
const checkpoints=JSON.parse(readFileSync(new URL('tests/fixtures/ifs-source-registration-checkpoints.json',root),'utf8'));
const near=(a,b,eps=1e-6)=>assert.ok(Math.abs(a-b)<eps,`${a} != ${b}`);
const point=(s,t,lateral=0)=>({x:s.from.x+s.tx*t+s.nx*lateral,z:s.from.z+s.tz*t+s.nz*lateral});

test('four named floors and all compatible connectors retain their actual source identities and endpoints',()=>{
 const source=JSON.parse(readFileSync(new URL('data/authoring/indoor-network-r36/official-graph.json',root),'utf8'));
 const floors=Object.fromEntries(source.v.flatMap(v=>v.Floor).map(f=>[f.Name,f]));
 assert.deepEqual(plan.sourceFloors.map(f=>[f.name,f.floorId]),[['L1','873'],['L2','869'],['L3','877'],['L4','876']]);
 assert.deepEqual(plan.stairs.map(s=>s.sourceName),['SF11','SF12','SF13','SF14','SF15','SF16','SF17','SF20','SF21','SF22','SF23','SF24','SF25','SF26','SF27','SF28','SF29','SF30','SF31','SF32','SF33','SF34','SF35','SF36']);
 for(const s of plan.stairs)for(const end of[s.from,s.to]){
  const node=floors[end.level].Point.find(p=>p.PointID===end.sourcePointId);assert.equal(node.Name,s.sourceName);assert.equal(node.Code,'Escalator');
  const expected=checkpoints.stairs.find(p=>p.level===end.level&&p.sourcePointId===end.sourcePointId);
  assert.deepEqual(expected.sourceMap,[Number(node.X),Number(node.Y)]);near(end.x,expected.world[0]);near(end.z,expected.world[1]);
 }
 assert.equal(plan.sourceRegistration.sha256,checkpoints.registrationSha256);assert.equal(plan.metricElevationsVerified,false);assert.equal(plan.dimensionsEstimated,true);
});
test('a pitch/datum change reaches every tread and landing without changing plan coordinates or source identity',()=>{
 const before=JSON.stringify(plan),base=createCirculation(plan,{levels:IFS_LEVELS,baseElevation:62.5});
 const levels=createWuyiLevelSchedules({ifsRetailPitch:7.2})['527545435'],changed=createCirculation(plan,{levels,baseElevation:63.4});
 for(let i=0;i<base.stairs.length;i++){
  const a=base.stairs[i],b=changed.stairs[i],index=id=>IFS_LEVELS.points.findIndex(p=>p.id===id);
  near(b.fromY-a.fromY,.9+.6*index(a.from.level));near(b.toY-a.toY,.9+.6*index(a.to.level));assert.deepEqual(a.from,b.from);assert.deepEqual(a.to,b.to);assert.ok(b.riser<=.18);
  near(stairElevation(b,0),b.fromY);near(stairElevation(b,b.length),b.toY);
 }
 assert.equal(JSON.stringify(plan),before);
 for(const patch of[{width:0},{landingLength:100},{maxRiser:0}])assert.throws(()=>createCirculation({...plan,stairs:[{...plan.stairs[0],...patch}]},{levels:IFS_LEVELS,baseElevation:0}),/connector/);
});

test('compiled source floor sections follow compatible named levels and reject unsafe stale cuts',()=>{
 assert.ok(plan.levelSections.bindings.length>0);assert.equal(plan.levelSections.clearanceMetres,2.4);
 const shifted=createCirculation(plan,{levels:IFS_LEVELS,baseElevation:125}),higher=createCirculation(plan,{levels:createWuyiLevelSchedules({ifsRetailPitch:7.2})['527545435'],baseElevation:125});
 assert.deepEqual(shifted.floors.map(f=>f.regions),higher.floors.map(f=>f.regions));
 const unsafe=createWuyiLevelSchedules({ifsRetailPitch:4.5})['527545435'];
 assert.throws(()=>createCirculation(plan,{levels:unsafe,baseElevation:0}),/section is stale/);
 assert.throws(()=>circulationVolumes(input.volumes,plan,unsafe),/section is stale/);
 const broken={...plan,levelSections:{...plan.levelSections,bindings:[{...plan.levelSections.bindings[0],connectorId:'missing-source'}]}};
 assert.throws(()=>createCirculation(broken,{levels:IFS_LEVELS,baseElevation:0}),/section binding/);
});
test('source plans subtract the same public air and stair shafts from collision across the full walking route',()=>{
 const c=createCirculation(plan,{levels:IFS_LEVELS,baseElevation:0});
 const volumes=circulationVolumes(input.volumes,plan,IFS_LEVELS).map(v=>({...v,minY:v.minHeight,maxY:v.maxHeight}));
 const reversed=circulationVolumes(input.volumes.map(v=>({...v,polygon:[...v.polygon].reverse()})),plan,IFS_LEVELS);
 assert.equal(reversed.length,volumes.length);
 assert.ok(reversed.some(v=>Math.abs(v.minHeight-19.58)<1e-6&&v.ceilingMaterial==='interiorCeiling'));
 const probe=(p,y)=>assert.equal(volumes.some(v=>hitsBuilding(v,p.x,p.z,y)),false,JSON.stringify({p,y}));
 for(const s of c.stairs.filter(s=>s.sourceAccess.publicNavigation))for(let t=0;t<=s.length;t+=.12){const p=point(s,t),y=stairElevation(s,t);probe(p,y);const support=circulationSurfaceAt([c],p.x,p.z,y-.08);assert.equal(support.id,s.id);near(support.y,y);}
 for(let i=1;i<c.path.points.length;i++){
  const a=c.path.points[i-1],b=c.path.points[i],len=Math.hypot(b.x-a.x,b.z-a.z);
  for(let t=0;t<=1;t+=.15/len){const p={x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t},ref=a.y+(b.y-a.y)*t,surface=circulationSurfaceAt([c],p.x,p.z,ref);assert.ok(surface,JSON.stringify(p));probe(p,surface.y);}
 }
 assert.throws(()=>circulationVolumes([{...input.volumes[0],polygon:[[0,0],[1,0],[0,1]]}],plan,IFS_LEVELS),/stale/);
});
test('actual tread meshes support feet; handrails stop a side exit while the centre aisle remains open',()=>{
 const c=createCirculation(plan,{levels:IFS_LEVELS,baseElevation:62.5}),entry={originX:-3072,originZ:0,furniture:[]};
 const m=new THREE.MeshLambertMaterial(),glass=new THREE.MeshLambertMaterial({transparent:true,opacity:.3});
 const group=renderCirculation(c,entry,{floor:m,metal:m,glass,light:m});group.updateMatrixWorld(true);const ray=new THREE.Raycaster();
 for(const s of c.stairs)for(let t=.09;t<s.length;t+=.19){const p=point(s,t),y=stairElevation(s,t);assert.equal(hitsFurniture(entry,p.x,p.z,y),false,`${s.id} centre blocked at ${t}`);
  ray.set(new THREE.Vector3(p.x-entry.originX,y+.05,p.z),new THREE.Vector3(0,-1,0));ray.far=.15;const hit=ray.intersectObject(group,true).find(h=>h.face.normal.y>.5);assert.ok(hit,`${s.id} missing visible tread`);near(hit.point.y,y,.025);
  const side=point(s,t,s.width/2);assert.equal(hitsFurniture(entry,side.x,side.z,y),true,`${s.id} open side`);
 }
 assert.equal(entry.circulations[0],c);assert.equal(entry.pedestrianPaths[0],c.path);
 assert.deepEqual(c.paths.slice(1).map(p=>p.points[0].level),['L1','L2','L3','L4']);
 for(const path of c.paths.slice(1))for(const p of path.points){near(p.y,c.floors.find(f=>f.level===p.level).y);assert.ok(circulationSurfaceAt([c],p.x,p.z,p.y));}
 group.traverse(o=>o.geometry?.dispose());m.dispose();glass.dispose();
});

test('shared volume partitioning accepts other floor names and nonuniform levels without IFS assumptions',()=>{
 const polygon=[[0,0],[10,0],[10,10],[0,10]],levels=createBuildingLevels({id:'different-place',datum:'street',points:[{id:'street',kind:'floor',elevationMeters:0},{id:'mezzanine',kind:'floor',elevationMeters:3.8},{id:'roof',kind:'cap',elevationMeters:9.1}]});
 const model={volumeStages:[{id:'arcade',from:'street',to:{id:'mezzanine',offset:-.25}},{id:'slab',from:{id:'mezzanine',offset:-.25},to:'mezzanine'},{id:'upper',from:'mezzanine',to:'roof'}],variants:[{sourcePolygon:polygon,cuts:Object.fromEntries(['arcade','slab','upper'].map(id=>[id,[{polygon,holes:[]}]]))}]};
 const result=circulationVolumes([{id:'shell',polygon,minHeight:0,maxHeight:12}],model,levels);
 assert.deepEqual(result.map(v=>[v.minHeight,v.maxHeight]),[[0,3.55],[3.55,3.8],[3.8,9.1],[9.1,12]]);
});


test('a staircase-only adapter binds named platform anchors without creating duplicate support owned by another factory',()=>{
 const ls=createBuildingLevels({id:'external-deck',datum:'public',points:[{id:'street',kind:'floor',elevationMeters:-1},{id:'public',kind:'floor',elevationMeters:0},{id:'cap',kind:'cap',elevationMeters:4}]}),from={x:0,z:0,level:'street',bind:'outdoor-ground'},to={x:8,z:0,level:'public'},p={id:'external-platform-access',finishOffset:0,floors:[],stairs:[{id:'steps',kind:'steps',from,to,width:2,landingLength:.5,maxRiser:.18}],route:{id:'route',width:2,points:[to,{x:10,z:0,level:'public'}]}};
 const c=createCirculation(p,{levels:ls,baseElevation:55,heightAt:()=>54});assert.equal(c.floors.length,0);assert.equal(c.stairs[0].fromY,54);assert.equal(c.stairs[0].toY,55);assert.equal(c.path.points[0].y,55);
 assert.throws(()=>createCirculation({...p,finishOffset:undefined},{levels:ls,baseElevation:55}),/datum/);
});

test('source tenant ownership controls public navigation while retaining all physical connector models',()=>{
 const material=new THREE.MeshBasicMaterial(),c=createCirculation(plan,{levels:IFS_LEVELS,baseElevation:62.5}),entry={originX:-3072,originZ:0,furniture:[]},group=renderCirculation(c,entry,{floor:material,metal:material,glass:material,light:material});
 const tenant=c.stairs.find(s=>s.sourceName==='SF32');assert.equal(tenant.sourceAccess.kind,'tenant');assert.equal(tenant.sourceAccess.endpoints[1].adjacent[0].unit,'L258');
 assert.equal(c.stairs.length,24);assert.equal(entry.walkConnections.filter(r=>r.kind==='level-connector').length,23);assert.equal(entry.walkConnections.some(r=>r.id===tenant.id),false);
 for(const stair of c.stairs.filter(s=>s.sourceAccess.kind==='public')){const record=entry.walkConnections.find(r=>r.id===stair.id);assert.deepEqual(record.sourceAccess,stair.sourceAccess);}
 const pointOnStair=point(tenant,tenant.length/2),y=stairElevation(tenant,tenant.length/2);assert.equal(circulationSurfaceAt([c],pointOnStair.x,pointOnStair.z,y).id,tenant.id);
 for(const patch of [{kind:'unresolved',publicNavigation:true},{endpoints:[]},{kind:'other',publicNavigation:false}]){
  const stair={...tenant,sourceAccess:{...tenant.sourceAccess,...patch}};assert.throws(()=>createCirculation({...plan,stairs:[stair]},{levels:IFS_LEVELS,baseElevation:62.5}),/source access/);
 }
 group.traverse(o=>o.geometry?.dispose());material.dispose();
});

test('IFS trim instances preserve each box transform, support mesh and furniture boundary',()=>{
 const c=createCirculation(plan,{levels:IFS_LEVELS,baseElevation:62.5});
 const materials=Object.fromEntries(['floor','metal','glass','light'].map(k=>[k,new THREE.MeshBasicMaterial()]));
 const build=instanceTrim=>{
  const entry={originX:-3072,originZ:0,furniture:[]};
  const group=renderCirculation(c,entry,{...materials,instanceTrim});
  group.updateMatrixWorld(true);
  return {entry,group};
 };
 const raw=build(false),batched=build(true);
 assert.deepEqual(batched.entry.furniture,raw.entry.furniture);
 const supports=group=>group.children.filter(m=>m.userData.walkSurface||m.userData.walkSolid)
  .map(m=>[m.name,m.matrixWorld.elements,m.userData]);
 assert.deepEqual(supports(batched.group),supports(raw.group));
 const instances=batched.group.children.filter(m=>m.isInstancedMesh);
 assert.ok(instances.length>0&&instances.length<=6);
 const boxes=raw.group.children.filter(m=>!m.userData.walkSurface&&m.geometry.type==='BoxGeometry');
 assert.equal(instances.reduce((n,m)=>n+m.count,0),boxes.length);
 for(const batch of instances){
  const source=boxes.filter(m=>m.material===batch.material&&m.castShadow===batch.castShadow&&m.receiveShadow===batch.receiveShadow);
  assert.equal(batch.count,source.length);
  const matrix=new THREE.Matrix4();
  source.forEach((mesh,i)=>{
   const {width,height,depth}=mesh.geometry.parameters;
   const expected=mesh.matrix.clone().scale(new THREE.Vector3(width,height,depth));
   batch.getMatrixAt(i,matrix);
   expected.elements.forEach((value,j)=>near(matrix.elements[j],value,1e-4));
  });
 }
 for(const {group} of [raw,batched])group.traverse(o=>{if(o.isInstancedMesh)o.dispose();o.geometry?.dispose();});
 for(const mat of Object.values(materials))mat.dispose();
});
