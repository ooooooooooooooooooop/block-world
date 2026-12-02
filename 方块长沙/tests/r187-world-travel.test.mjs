import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorld,roadOrTerrainHeight} from '../src/world.mjs';
import {MOVE_SPEED,RUN_SPEED} from '../src/motion.mjs';
import {CITY_ITINERARIES} from '../src/itineraries.mjs';
import {fixture} from './helpers/city-route-world.mjs';

test('startup paints the core before one background build per idle callback',async t=>{
  const {options}=fixture(t);
  const terrain={size:128,resolution:17,heights:Array(289).fill(10)};
  const chunks={};
  for(const [ix,iz] of [[0,0],[-1,0],[1,0],[0,1]]){
    const key=ix+'_'+iz;
    chunks[key]={key,ix,iz,terrain,roads:[],buildings:[],water:[]};
  }
  const scheduled=new Map();
  let callbackId=0;
  Object.assign(options.canvas.ownerDocument.defaultView,{
    requestIdleCallback(callback){scheduled.set(++callbackId,callback);return callbackId;},
    cancelIdleCallback(id){scheduled.delete(id);}
  });
  const world=await createWorld({canvas:options.canvas,rendererFactory:options.rendererFactory,
    sourceModelFactory:options.sourceModelFactory,manifest:{schemaVersion:1,chunkSize:128,start:{x:64,z:64},chunks}});
  t.after(world.dispose);
  assert.equal(world.getState().activeChunks,1);
  assert.ok(world.getStandingSupport(world.getState()));
  world.pumpStreaming();
  assert.equal(scheduled.size,0);
  world.render();
  world.pumpStreaming();
  world.pumpStreaming();
  assert.equal(scheduled.size,1);
  const runIdle=budget=>{
    const [id,callback]=scheduled.entries().next().value;
    scheduled.delete(id);
    callback({timeRemaining:()=>budget,didTimeout:false});
  };
  runIdle(2);
  assert.equal(world.getState().activeChunks,1);
  world.pumpStreaming();
  runIdle(10);
  assert.equal(world.getState().activeChunks,2);
  assert.ok(await world.restore({x:192,y:10,z:64}));
  assert.equal(world.getState().x,192);
});

test('live walking projection and cancellation preserve the active journey',async t=>{
  const {options}=fixture(t);
  const world=await createWorld(options);
  t.after(()=>world.dispose());
  for(let i=0;i<160&&world.getState().loading;i++){
    await new Promise(resolve=>setImmediate(resolve));
    world.pumpStreaming();
  }
  const start=world.getTravelState();
  world.setRoute({reachable:true,points:[start,{...start,x:start.x+2340}]});
  const before=world.getTravelState();
  assert.equal(before.remainingMeters,2340);
  assert.equal(before.estimatedSeconds,2340/MOVE_SPEED);
  assert.ok(before.estimatedSeconds>1400&&RUN_SPEED>MOVE_SPEED);
  const count=world.getState().distanceWalked;
  assert.equal((await world.quickTravelTo('unknown')).ok,false);
  assert.deepEqual(world.getTravelState(),before);
  assert.equal(world.getState().distanceWalked,count);
  const stop=CITY_ITINERARIES.flatMap(i=>i.stops).find(s=>s.observationId==='dufu-pavilion:observation');
  const controller=new AbortController();
  const pending=world.quickTravelTo(stop.destination,{signal:controller.signal});
  controller.abort();
  assert.equal((await pending).reason,'navigation-cancelled');
  assert.deepEqual(world.getTravelState(),before);
  world.setAutoWalk(true);
  for(let frame=0;frame<20;frame++)world.update(.05,{},false,frame);
  assert.ok(world.getTravelState().remainingMeters<2340);
  const walked=world.getState().distanceWalked,ridden=world.getTravelState().mobility.distanceRidden;
  const arrived=await world.quickTravelTo(stop.destination);
  assert.ok(arrived.ok,JSON.stringify(arrived));
  assert.equal(world.getState().distanceWalked,walked);
  assert.equal(world.getTravelState().mobility.distanceRidden,ridden);
  assert.equal(world.getTravelState().phase,'idle');
});

test('automatic walking detours around a stopped yielding vehicle and completes the crossing',async t=>{
  const {options}=fixture(t);
  const terrain={size:256,resolution:17,heights:Array(289).fill(10)};
  const road={id:'yielding-crossing',kind:'primary',width:5,elevationMode:'ground',
    sourceTags:{oneway:'yes',lanes:'1'},points:[[64,10,0],[64,10,256]],
    stations:[0,256],sourceLength:256};
  const chunk={key:'0_0',ix:0,iz:0,terrain,roads:[road],water:[],buildings:[]};
  const world=await createWorld({canvas:options.canvas,rendererFactory:options.rendererFactory,
    sourceModelFactory:options.sourceModelFactory,
    manifest:{schemaVersion:1,chunkSize:256,start:{x:64,z:80},chunks:{'0_0':chunk}}});
  t.after(world.dispose);
  let frame=0;
  const simulate=()=>{
    world.update(.05,{},false,++frame);
    world.render();
  };
  for(let i=0;i<120;i++)simulate();
  const start=world.getState(),target={x:67,y:start.y,z:68};
  world.setRoute({reachable:true,points:[start,target]});
  world.setAutoWalk(true);
  let detoured=false;
  for(let i=0;i<400&&world.getState().autoWalk;i++){
    simulate();
    detoured||=world.getTravelState().autoSteering.mode==='vehicle-detour';
  }
  const end=world.getTravelState();
  assert.ok(detoured,JSON.stringify(end));
  assert.ok(Math.hypot(end.x-target.x,end.z-target.z)<.03,JSON.stringify(end));
});

test('intersecting ramps on one bridge layer preserve adjacent feet heights in both directions',()=>{
  const ramp=(id,y0,y1)=>({id,bridge:true,layer:1,width:4,
    points:[{x:0,y:y0,z:32},{x:64,y:y1,z:32}]});
  const entry={originX:0,originZ:0,terrain:{size:64,resolution:2,heights:[0,0,0,0]},
    roads:[ramp('approach',3,11),ramp('overpass',16,16)]};
  for(const direction of [-1,1]){
    let y=direction>0?3.15:11.15;
    for(let i=0;i<=64;i++){
      const x=direction>0?i:64-i;
      y=roadOrTerrainHeight(entry,x,32,y);
      assert.ok(Math.abs(y-(3.15+x/8))<.001);
      assert.equal(roadOrTerrainHeight(entry,x,32,0),0);
    }
  }
});

test('Daximen bridge ramp and the street beneath it retain their own walking heights',async t=>{
  const {options}=fixture(t);
  const world=await createWorld(options);
  t.after(world.dispose);
  // Frozen -4_0 road points from bridge ramp 1112911795 and Daximen Shanghe Street 660904974.
  const ramp=[{x:-3453.1,y:48.3,z:123.06},{x:-3439.24,y:49.01,z:123.42}];
  const street=[{x:-3525.23,y:42.75,z:132.06},{x:-3525.27,y:42.71,z:129.18},
    {x:-3525.31,y:42.61,z:126.22},{x:-3525.05,y:42.1,z:114.89}];
  for(const points of [ramp,street]){
    assert.ok(await world.restore(points[0]),JSON.stringify(world.getState().blocked));
    for(const direction of [points,[...points].reverse()]){
      let previous={...direction[0],y:world.getWalkingSurfaceAt(direction[0])};
      for(let segment=1;segment<direction.length;segment++){
        const from=direction[segment-1],to=direction[segment];
        const steps=Math.ceil(Math.hypot(to.x-from.x,to.z-from.z)/.14);
        for(let i=1;i<=steps;i++){
          const fraction=i/steps;
          const next={x:from.x+(to.x-from.x)*fraction,y:from.y+(to.y-from.y)*fraction+.15,
            z:from.z+(to.z-from.z)*fraction};
          const trace=world.traceWalk(previous,next,{body:true});
          assert.ok(trace.allowed,JSON.stringify({trace,next}));
          previous=trace.last;
        }
      }
    }
  }
});

test('manual contact follows a diagonal building face on supported ground',async t=>{
  const {options}=fixture(t);
  const terrain={size:128,resolution:17,heights:Array(289).fill(10)};
  const wall={id:'diagonal-test-wall',height:5,polygon:[[20,20],[104,104],[104,108],[20,24]]};
  const chunk={key:'0_0',ix:0,iz:0,terrain,roads:[],water:[],buildings:[wall]};
  const manifest={schemaVersion:1,chunkSize:128,start:{x:52,z:47},chunks:{'0_0':chunk}};
  const world=await createWorld({canvas:options.canvas,rendererFactory:options.rendererFactory,
    sourceModelFactory:options.sourceModelFactory,manifest});
  t.after(()=>world.dispose());
  assert.ok(await world.restore({x:52,z:47,yaw:Math.PI}),JSON.stringify(world.getState().blocked));
  for(let frame=0;frame<180;frame++)world.update(.05,{forward:1},false,frame);
  const end=world.getTravelState();
  assert.ok(end.x>54&&end.z>52,JSON.stringify(end));
  assert.ok(end.x-end.z>.5&&end.x-end.z<1.5);
});
