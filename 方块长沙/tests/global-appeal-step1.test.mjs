import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import * as THREE from 'three';
import {createWorld, disposeTree, sampleTerrain} from '../src/world.mjs';
import {prepareRoadSection} from '../src/road-sections.mjs';
import {createPlanarIndex} from '../src/planar-index.mjs';
import {createStreetscapeKit} from '../src/streetscape-details.mjs';
import {file, fixture, rendererFactory} from './helpers/city-route-world.mjs';

const read=path=>JSON.parse(readFileSync(file(path)));
const blindSpots=[
  {x:195.429387,y:31.821717,z:-4399.917370,yaw:-Math.PI/2,kinds:['planter','bench']},
  {x:-4494.745,y:48.418748,z:-5204.82,yaw:0,kinds:['signal','bins']},
  {x:-6768.69,y:30.498053,z:7940.82,yaw:Math.PI/2,kinds:['planter','bollard-light']},
  {x:-3929.215,y:27.849240,z:-1179.65,yaw:-Math.PI/4,kinds:['railing','riprap']},
];

const createKit=()=>createStreetscapeKit({
  surfaces:{texture:()=>null},
  createMaterial:color=>new THREE.MeshLambertMaterial({color}),
});

function roadProjection(points,x,z){
  let best;
  for(let i=1;i<points.length;i++){
    const [ax,,az]=points[i-1],[bx,,bz]=points[i];
    const dx=bx-ax,dz=bz-az,length=dx*dx+dz*dz;
    if(!length)continue;
    const t=Math.max(0,Math.min(1,((x-ax)*dx+(z-az)*dz)/length));
    const px=ax+dx*t,pz=az+dz*t,d=Math.hypot(x-px,z-pz);
    if(!best||d<best.d)best={x:px,z:pz,d};
  }
  return best;
}

function assertClear(prop,x,z,gap){
  const dx=x-prop.x,dz=z-prop.z;
  assert.ok(Math.abs(dx*prop.tx+dz*prop.tz)>prop.width/2+gap ||
    Math.abs(-dx*prop.tz+dz*prop.tx)>prop.depth/2+gap,JSON.stringify(prop));
}

test('all 515 source chunks run the same street and shoreline placement rules',t=>{
  execFileSync(process.execPath,[fileURLToPath(file('scripts/compile-streetscape-clearance.mjs')),'--check']);
  const manifest=read('data/world-manifest.json'),kit=createKit();
  t.after(kit.dispose);
  const counts={streetscape:0,signals:0,waterfront:0,shelter:0};
  assert.equal(Object.keys(manifest.chunks).length,515);
  for(const path of Object.values(manifest.chunks)){
    const data=read(path);
    const entry={...data,originX:data.ix*manifest.chunkSize,originZ:data.iz*manifest.chunkSize,
      group:new THREE.Group(),furniture:[]};
    entry.roads=data.roads.map(road=>prepareRoadSection({...road,points:road.points.map(([x,y,z])=>({x,y,z}))},entry));
    entry.roadIndex=createPlanarIndex(entry.roads,r=>r.sectionBounds,{cellSize:32});
    entry.buildingIndex=createPlanarIndex(entry.buildings,({polygon})=>({
      minX:Math.min(...polygon.map(p=>p[0])),maxX:Math.max(...polygon.map(p=>p[0])),
      minZ:Math.min(...polygon.map(p=>p[1])),maxZ:Math.max(...polygon.map(p=>p[1])),
    }));
    try{
      // Source-only census. The integration test below also runs the actual
      // site reservations, graded ground, explicit public areas and collisions.
      const details=kit.buildChunkDetails(entry,{heightAt:(x,z)=>sampleTerrain(entry,x,z),ecologyEnabled:false});
      const {props,signals}=details.eyeLevel;
      counts.streetscape+=Number(props.some(p=>p.ground&&!p.water&&p.kind!=='signal'));
      counts.signals+=Number(signals.length>0);
      counts.waterfront+=Number(props.some(p=>p.water));
      counts.shelter+=Number(props.some(p=>p.kind==='shelter'));
      assert.ok(signals.length<=24);
      assert.ok(details.group.children.filter(o=>o.name==='streetscape-accent').length<=1);
    }finally{disposeTree(entry.group);}
  }
  t.diagnostic(JSON.stringify(counts));
  assert.ok(counts.streetscape>100 && counts.signals>20 && counts.waterfront>20 && counts.shelter>0);
});

test('production blind spots gain nearby dressing and preserve walking contacts',async t=>{
  const {options,manifest}=fixture(t);
  const protectedSamples=read('data/bridge-elevations.json').constraints.filter(p=>p.passed);
  const anchors=read('tests/fixtures/r182-frozen-anchors.json').nodes;
  assert.equal(protectedSamples.length,16289);
  assert.equal(anchors.length,108);
  const results=[];
  for(const enabled of [false,true]){
    const world=await createWorld({...options,waterBodies:read('data/water-bodies.json'),
      visualDetails:{eyeLevelStreetscape:enabled}});
    const contacts=[];
    results.push(contacts);
    try{
      for(const pose of blindSpots){
        assert.ok(await world.restore(pose));
        for(let i=0;i<600&&world.getTravelState().loading;i++){
          await new Promise(setImmediate);
          world.pumpStreaming();
        }
        assert.equal(world.getTravelState().loading,false);
        const {x,y,z}=world.getState();
        const to={x:x+Math.sin(pose.yaw)*2,y,z:z-Math.cos(pose.yaw)*2};
        contacts.push({y,forward:world.traceWalk({x,y,z},to,{body:true}),
          backward:world.traceWalk(to,{x,y,z},{body:true})});
        if(!enabled)continue;
        const key=[x,z].map(n=>Math.floor(n/manifest.chunkSize)).join('_');
        const {props}=world.getEyeLevelStreetscape().find(c=>c.chunkKey===key);
        const roads=read(manifest.chunks[key]).roads;
        // 2dc0b0b8 isBuriedBySlopeOrRoad rejects sloped benches near 0_-5; nearest unburied bench is 125.7m.
        for(const kind of pose.kinds)assert.ok(props.some(p=>p.kind===kind &&
          Math.hypot(p.x-x,p.z-z)<130),key+' '+kind);
        for(const p of props.filter(p=>p.ground)){
          for(const q of protectedSamples)assertClear(p,q.x,q.z,.45);
          for(const [,ax,,az] of anchors)assertClear(p,ax,az,.45);
          if(!p.facing || p.water || !p.margin)continue;
          const q=roads.filter(r=>(r.sourceKey??'way/'+r.id)===p.road)
            .map(r=>roadProjection(r.points,p.x,p.z)).filter(Boolean).sort((a,b)=>a.d-b.d)[0];
          if(!q)continue;
          assert.ok((q.x-p.x)*p.facing[0]+(q.z-p.z)*p.facing[1]>0,JSON.stringify({prop:p,projection:q}));
        }
      }
    }finally{world.dispose();}
  }
  assert.deepEqual(results[1],results[0]);
});

test('a footway-only chunk creates one shared accent batch and disposes it across ten worlds',async t=>{
  const {options}=fixture(t);
  const terrain={size:128,resolution:17,heights:Array(289).fill(10)};
  const start={x:20,z:50},key='0_0',chunks={};
  for(let i=0;i<10;i++){
    const ix=i*3,ox=ix*terrain.size,owner=ix+'_0';
    chunks[owner]={key:owner,ix,iz:0,terrain,roads:[
      {id:owner,kind:'footway',width:2,walkable:true,points:[[ox+8,10,50],[ox+120,10,50]]},
    ]};
  }
  for(let round=0;round<10;round++){
    const manifest={schemaVersion:1,chunkSize:128,cacheLimit:9,start,
      chunks:round===0?chunks:{[key]:chunks[key]}};
    let scene, rendererDisposals=0;
    const world=await createWorld({...options,manifest,publicAreas:null,environmentObjects:null,
      rendererFactory:()=>({...rendererFactory(),render(s){scene=s;},dispose(){++rendererDisposals;}})});
    try{
      world.render();
      const batches=[];
      scene.traverse(o=>{if(o.name==='streetscape-accent')batches.push(o);});
      assert.equal(batches.length,1);
      const [batch]=batches;
      assert.ok(batch.isInstancedMesh && batch.count>0);
      assert.equal(batch.geometry.getAttribute('streetLight').count,batch.count);
      const resources=[batch,batch.geometry,batch.material],releases=[0,0,0];
      resources.forEach((r,i)=>r.addEventListener('dispose',()=>++releases[i]));
      if(round===0){
        const buffer=batch.instanceMatrix;
        assert.ok(await world.restore({x:start.x+384,z:start.z}));
        world.render();
        assert.equal(batch.count,0);
        assert.equal(batch.visible,false);
        assert.equal(batch.instanceMatrix,buffer);
        assert.deepEqual(releases,[0,0,0]);
        for(let i=2;i<10;i++)assert.ok(await world.restore({x:start.x+i*384,z:start.z}));
        assert.ok(!world.getEyeLevelStreetscape().some(c=>c.chunkKey===key));
        assert.deepEqual(releases,[1,1,0]);
      }
      world.dispose();
      world.dispose();
      assert.deepEqual(releases,[1,1,1]);
      assert.equal(rendererDisposals,1);
    }finally{world.dispose();}
  }
});
