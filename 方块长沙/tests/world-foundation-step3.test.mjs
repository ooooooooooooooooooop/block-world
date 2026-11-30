import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {createWorld} from '../src/world.mjs';
import {intersectionSignalAxis,intersectionSignalPhase} from '../src/eye-level-streetscape.mjs';
import {ITINERARIES} from '../src/itineraries.mjs';
import {file,fixture,rendererFactory} from './helpers/city-route-world.mjs';

const read = path => JSON.parse(readFileSync(file(path)));
const wuyi={x:-2795,z:94,yaw:.12,pitch:.02};
const taiping={x:-3304.71853,z:313.25317,yaw:3.09954,pitch:0};
const views=[
  ['wuyi-day','day',wuyi],['wuyi-night','night',wuyi],['taiping','day',taiping],
  ['dufu','sunset',{x:-3632.4,z:1310.66195,yaw:-1.76648,pitch:-.0501}],
  ['yuelu','day',{x:-6266.54766,y:64.48765310,z:1799.76047,yaw:-Math.PI/2,pitch:0}],
];

function renderBudget(scene,camera) {
  scene.updateMatrixWorld();
  camera.updateMatrixWorld();
  const frustum=new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
  let batches=0, pointLights=0;
  scene.traverse(o=>{if(o.isPointLight)pointLights++;});
  scene.traverseVisible(o=>{
    if(o.name==='streetscape-accent' && o.isInstancedMesh && camera.layers.test(o.layers) &&
      (!o.frustumCulled||o.intersectsFrustum(frustum))) batches++;
  });
  return {batches,pointLights};
}

function outsideFootprint(prop,x,z,gap) {
  const dx=x-prop.x,dz=z-prop.z;
  return Math.abs(dx*prop.tx+dz*prop.tz)>prop.width/2+gap ||
    Math.abs(-dx*prop.tz+dz*prop.tx)>prop.depth/2+gap;
}

function centrelineDistance(points,x,z) {
  return Math.min(...points.slice(1).map(([bx,,bz],i)=>{
    const [ax,,az]=points[i],dx=bx-ax,dz=bz-az;
    const t=Math.max(0,Math.min(1,((x-ax)*dx+(z-az)*dz)/(dx*dx+dz*dz||1)));
    return Math.hypot(x-ax-dx*t,z-az-dz*t);
  }));
}

async function settleNeighborhood(world) {
  for(let i=0;i<600&&world.getTravelState().loading;i++){
    await new Promise(setImmediate);
    world.pumpStreaming();
  }
  assert.equal(world.getTravelState().loading,false);
}

test('opposing movements alternate through amber and all-red, including cycle wrap',()=>{
  assert.equal(intersectionSignalAxis(-4,1),'x');
  assert.equal(intersectionSignalAxis(.2,-3),'z');
  for(const [second,x,z] of [[0,'green','red'],[16,'amber','red'],[19,'red','red'],
    [20,'red','green'],[36,'red','amber'],[39,'red','red'],[40,'green','red']]){
    assert.equal(intersectionSignalPhase(second,'x'),x);
    assert.equal(intersectionSignalPhase(second,'z'),z);
    assert.equal(intersectionSignalPhase(second-120,'x'),x);
  }
  assert.throws(()=>intersectionSignalPhase(Infinity,'z'),RangeError);
});

test('real five-view street batches, frontage clearances and protected city samples',async t=>{
  const {options}=fixture(t);
  const audits=[];
  for(const enabled of [false,true]){
    let scene,camera;
    const world=await createWorld({...options,visualDetails:{eyeLevelStreetscape:enabled},
      waterBodies:read('data/water-bodies.json'),
      rendererFactory:()=>({...rendererFactory(),render(s,c){scene=s;camera=c;}})});
    const budget=[];
    const chunks=new Map();
    try{
      for(const [name,time,pose] of views){
        assert.ok(await world.restore(pose),name);
        await settleNeighborhood(world);
        world.setTime(time);
        world.render();
        budget.push(renderBudget(scene,camera));
        for(const chunk of world.getEyeLevelStreetscape())chunks.set(chunk.chunkKey,chunk);
      }
      audits.push(budget);
      if(!enabled)continue;
      const evidence=[...chunks.values()];
      const props=evidence.flatMap(c=>c.props??[]);
      const signals=evidence.flatMap(c=>c.signals??[]);
      for(const kind of ['lantern-string','bracket-sign','ceramic-planter','stone-drum','stoop','signal',
        'shelter','planter','bins','bike-rack','bollard','railing','bollard-light','bench','shrub-edge'])
        assert.ok(props.some(p=>p.kind===kind),kind);
      assert.ok(props.filter(p=>p.road==='way/445814171' && p.kind==='lantern-string').length>=4);
      for(const p of props){
        assert.equal(p.estimated,true);
        if(p.kind==='lantern-string')assert.ok(p.clearance>=3.10);
        if(p.kind==='bracket-sign')assert.ok(p.clearance>=2.85);
      }
      const grounds=props.filter(p=>p.ground);
      for(const {chunkKey,props} of evidence){
        const margins=(props??[]).filter(p=>p.ground && p.margin>0);
        if(!margins.length)continue;
        const {roads}=read(`data/chunks/${chunkKey}.json`);
        for(const p of margins){
          const road=roads.find(r=>(r.sourceKey??'way/'+r.id)===p.road);
          assert.ok(road,p.road);
          for(const u of [-p.width/2,0,p.width/2])for(const v of [-p.depth/2,0,p.depth/2]){
            const x=p.x+u*p.tx-v*p.tz,z=p.z+u*p.tz+v*p.tx;
            assert.ok(centrelineDistance(road.points,x,z)>=p.margin,JSON.stringify(p));
          }
        }
      }
      const protectedSamples=read('data/bridge-elevations.json').constraints.filter(p=>p.passed);
      assert.equal(protectedSamples.length,16289);
      const frozen=read('tests/fixtures/r182-frozen-anchors.json').nodes;
      assert.equal(frozen.length,108);
      const stops=ITINERARIES.flatMap(i=>i.stops.map(s=>s.destination.world)).filter(Boolean);
      for(const p of grounds){
        assert.ok(protectedSamples.every(({x,z})=>outsideFootprint(p,x,z,.45)),JSON.stringify(p));
        assert.ok(frozen.every(([,x,,z])=>outsideFootprint(p,x,z,.45)),JSON.stringify(p));
        assert.ok(stops.every(({x,z})=>outsideFootprint(p,x,z,.75)),JSON.stringify(p));
      }
      assert.ok(signals.length>=2);
      assert.ok(signals.every(s=>s.junctionId && ['x','z'].includes(s.axis)));
      assert.equal(world.getIntersectionSignalTime(),0);
      world.update(.05,{},false);
      assert.equal(world.getIntersectionSignalTime(),.05);
      scene.traverse(o=>{
        if(o.name==='streetscape-accent')assert.equal(o.geometry.getAttribute('streetLight').count,o.count);
      });
    }finally{world.dispose();}
  }
  assert.deepEqual(audits[1],audits[0]);
});

test('ten world lifecycles dispose the eye-level mesh, buffers and shared material once',async t=>{
  const {options}=fixture(t);
  const owner='-4_0';
  const manifest={...options.manifest,start:taiping,environmentObjects:null,
    chunks:{[owner]:options.manifest.chunks[owner]}};
  for(let round=0;round<10;round++){
    let scene, rendererDisposals=0;
    const world=await createWorld({...options,manifest,publicAreas:null,environmentObjects:null,
      rendererFactory:()=>({...rendererFactory(),render(s){scene=s;},dispose(){rendererDisposals++;}})});
    try{
      assert.ok(await world.restore(taiping));
      world.render();
      const mesh=scene.getObjectByName('streetscape-accent');
      assert.ok(mesh?.isInstancedMesh);
      const {array}=mesh.geometry.getAttribute('streetLight');
      assert.ok(array.some((value,i)=>i%2===0 && value>0));
      const disposed=new Map([mesh,mesh.geometry,mesh.material].map(resource=>[resource,0]));
      for(const resource of disposed.keys())
        resource.addEventListener('dispose',()=>disposed.set(resource,disposed.get(resource)+1));
      world.dispose();
      world.dispose();
      assert.equal(rendererDisposals,1);
      assert.deepEqual([...disposed.values()],[1,1,1],`round ${round+1}`);
    }finally{world.dispose();}
  }
});
