import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {RIVER_BOAT_ROUTE_PLAN,riverBoatPose} from '../src/river-boat-routes.mjs';
import {createRiverBoatSystem} from '../src/river-boats.mjs';
import {auditRiverBoatRoutes} from '../scripts/lib/river-boat-route-audit.mjs';
import {waterHeightAt} from '../src/water-bodies.mjs';
import {isDecorativeVisual} from '../src/scene-subjects.mjs';

const read=path=>JSON.parse(readFileSync(path,'utf8'));
const manifest=read('data/world-manifest.json');
const plan=RIVER_BOAT_ROUTE_PLAN;
const source=plan.waterSource;
const replacements=(modify)=>(path,key)=>modify(read(path),key);
const audit=(options={})=>auditRiverBoatRoutes({manifest,routePlan:plan,readChunk:read,...options});
const auditFails=(result,code,route)=>assert.ok(!result.ok&&result.failures.some(f=>
  f.code===code&&(!route||f.route===route)),JSON.stringify(result.failures));

test('shipped Xiangjiang polygons and bridge triangles certify the complete loops',async()=>{
  const result=await audit();
  assert.equal(result.ok,true,JSON.stringify(result.failures));
  assert.deepEqual(result.inputDigests,plan.inputDigests);
  for(const route of result.routes){
    assert.equal(route.crossings.length,2);
    assert.ok(route.minBank>=12&&route.minPier>=5&&route.minClearance>=2&&route.minPassing>=2);
  }
});

test('continuous water check catches a land hole strictly between two wet samples',async()=>{
  const [a,b]=plan.routes[0].arc.filter(([,z])=>z>44&&z<60);
  const x=(a[0]+b[0])/2,z=(a[1]+b[1])/2,d=.02;
  const result=await audit({readChunk:replacements((chunk,key)=>{
    if(key==='-4_0'){
      const water=chunk.water.find(w=>w.sourceKey===source);
      (water.holes??=[]).push([[x-d,z-d],[x+d,z-d],[x+d,z+d],[x-d,z+d]]);
    }
    return chunk;
  })});
  auditFails(result,'bank','east');
  assert.ok(!result.failures.some(f=>f.code==='water'&&f.route==='east'));
});

test('missing bridge tile and missing pier source both invalidate reconstruction',async()=>{
  const missing=structuredClone(manifest);
  delete missing.chunks['-5_0'];
  auditFails(await audit({manifest:missing}),'chunk');
  auditFails(await audit({readChunk:replacements((chunk,key)=>{
    if(key==='-5_0')chunk.roads=chunk.roads.filter(r=>r.id!=='52072501');
    return chunk;
  })}),'pier-inventory');
});

function deformEast(transform){
  const custom=structuredClone(plan);
  const east=custom.routes.find(r=>r.id==='east');
  let length=0,last;
  east.arc=east.arc.map(p=>{
    const [x,z]=transform(p);
    if(last)length+=Math.hypot(x-last[0],z-last[1]);
    last=[x,z];
    return [x,z,length];
  });
  east.length=length;
  return custom;
}

test('wrong reconstructed span and low bridge underside fail geometric checks',async()=>{
  const wrong=deformEast(([x,z])=>[x+52.55*Math.max(0,1-Math.abs(z-97)/220),z]);
  auditFails(await audit({routePlan:wrong}),'span','east');
  auditFails(await audit({readChunk:replacements((chunk,key)=>{
    if(key==='-4_0')for(const road of chunk.roads.filter(r=>r.id==='52072501')){
      road.points=road.points.map(([x,y,z])=>[x,y-20,z]);
    }
    return chunk;
  })}),'clearance','east');
});

test('rain posture and a turn displaced onto the island exceed certification',async()=>{
  const rain=structuredClone(plan);
  rain.limits.roll*=2;
  auditFails(await audit({routePlan:rain}),'envelope');
  const displaced=deformEast(([x,z])=>[x-300*Math.max(0,(z-2200)/1100),z]);
  auditFails(await audit({routePlan:displaced}),'bank','east');
});

const tiles=new Map(Object.entries(manifest.chunks)
  .filter(([key])=>/^-[45]_(-[1-3]|[0-3])$/.test(key))
  .map(([key,path])=>[key,read(path)]));

test('real water drives four boat batches and one wake batch through time, rain and rebasing',()=>{
  const root=new THREE.Group();
  const system=createRiverBoatSystem({worldRoot:root,routePlan:plan,quality:'high'});
  const meshes=root.children[0].children;
  const cameraWorld={x:-4100,z:-2450};
  const frame={cameraWorld,loadedEntries:tiles,renderOriginX:0,renderOriginZ:0};
  system.sync(frame);
  assert.equal(system.evidence().drawCalls,3);
  assert.equal(meshes.length,5);
  assert.ok(system.evidence().visible>0);
  const snapshot=()=>meshes[0].instanceMatrix.array.slice(0,meshes[0].count*16);
  const before=snapshot();
  const pose=riverBoatPose(plan.routes[0],0);
  const water=tiles.get('-4_-3').water.find(w=>w.sourceKey===source);
  assert.ok(Math.abs(before[13]-(waterHeightAt(water,pose.x,pose.z)+.16))<.2);
  for(const mode of ['sunset','night']){
    system.setTime(mode);
    system.sync(frame);
    assert.equal(system.evidence().drawCalls,5);
  }
  system.setTime('day');
  assert.equal(system.evidence().drawCalls,3);
  assert.ok(meshes.slice(2,4).every(m=>!m.visible&&m.count===0));
  for(const m of meshes){
    assert.ok(m.isInstancedMesh&&isDecorativeVisual(m));
    assert.equal(m.userData.estimated,true);
    assert.ok(!m.castShadow&&!m.receiveShadow&&!m.frustumCulled);
  }
  assert.deepEqual(new THREE.Raycaster(new THREE.Vector3(pose.x,80,pose.z),
    new THREE.Vector3(0,-1,0)).intersectObject(root,true),[]);
  system.sync({...frame,renderOriginX:-4096,renderOriginZ:-2048});
  const rebased=snapshot();
  for(let i=0;i<before.length;i++){
    const origin=i%16===12?-4096:i%16===14?-2048:0;
    assert.ok(Math.abs(rebased[i]+origin-before[i])<.001);
  }
  assert.deepEqual(root.children[0].position.toArray(),[-4096,0,-2048]);
  for(const [quality,capacity,range] of [['low',4,650],['medium',8,1050],['high',12,1500]]){
    system.setQuality(quality);
    system.sync(frame);
    assert.equal(system.evidence().capacity,capacity);
    assert.equal(system.evidence().range,range);
    assert.ok(system.evidence().visible<=capacity);
  }
  system.setWeather('rain');
  system.update(.35);
  system.sync({...frame,loadedEntries:new Map()});
  assert.equal(system.evidence().drawCalls,0);
  assert.equal(system.evidence().seconds,.35);
  system.sync(frame);
  assert.notDeepEqual(snapshot(),before);
  const releases=new Map([...meshes,...meshes.map(m=>m.material),meshes[0].geometry,meshes[4].geometry].map(resource=>[resource,0]));
  for(const resource of releases.keys())resource.addEventListener('dispose',()=>releases.set(resource,releases.get(resource)+1));
  system.dispose();
  system.dispose();
  assert.ok([...releases.values()].every(count=>count===1));
  assert.equal(root.children.length,0);
  const off=createRiverBoatSystem({worldRoot:root,routePlan:plan,enabled:false});
  off.sync(frame);
  assert.deepEqual(off.evidence().batches,[]);
  assert.equal(root.children.length,0);
  off.dispose();
  off.dispose();
});
