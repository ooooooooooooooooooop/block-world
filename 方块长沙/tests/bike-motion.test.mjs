import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import * as THREE from 'three';
import {stepBike,classifyRideBand,bikeBodyPoints,bikePrefetchKeys,BIKE_MAX_STEER} from '../src/bike-motion.mjs';
import {vehicleProfile} from '../src/scooter-contract.mjs';
import {roadCrossSection} from '../src/road-sections.mjs';
import {createWorldBike} from '../src/world-bike.mjs';
import {createWorldNpc} from '../src/world-npc.mjs';
import {createBikeModel} from '../src/bike-model.mjs';
import {makeBlockPerson} from '../src/character.mjs';

test('the shared rider meets the actual saddle, handlebar and fixed pedal geometry',()=>{
  const bike=createBikeModel(), person=makeBlockPerson();
  bike.root.position.set(15,4,-9);
  bike.root.rotation.y=.73;
  person.root.position.copy(bike.root.position);
  person.root.rotation.y=bike.root.rotation.y;
  const surface=(index)=>{
    const mesh=bike.root.children[0], matrix=new THREE.Matrix4();
    mesh.getMatrixAt(index,matrix);
    return matrix.premultiply(mesh.matrixWorld);
  };
  for(const steer of [-BIKE_MAX_STEER,0,BIKE_MAX_STEER]){
    for(let step=0;step<16;step++){
      const phase=step*Math.PI/8,bikePitch=.069,bikeLean=steer*.44;
      bike.update({steer,pitch:bikePitch,lean:bikeLean});
      bike.root.updateMatrixWorld(true);
      person.pose({mode:'bike',steer,phase,bikePitch,bikeLean,dt:.016});
      const {hands,seat,feet}=person.getContactPoints(), seatMatrix=surface(4), pedalMatrix=surface(5), barMatrix=surface(8);
      assert.ok(seat.distanceTo(new THREE.Vector3(0,.5,0).applyMatrix4(seatMatrix))<1e-6);
      for(let i=0;i<2;i++){
        const hand=hands[i].clone().applyMatrix4(barMatrix.clone().invert());
        assert.ok(Math.abs(hand.y)<1e-5&&Math.abs(hand.z)<1e-5&&Math.abs(hand.x)<.5,`hand ${i}: ${hand.toArray()} steer ${steer}`);
        const foot=feet[i].clone().applyMatrix4(pedalMatrix.clone().invert());
        assert.ok(Math.abs(foot.y-.5)<1e-5&&Math.abs(foot.x)<.5&&Math.abs(foot.z)<.5,`foot ${i}: ${foot.toArray()}`);
      }
    }
  }
  person.pose();
  assert.ok(person.getContactPoints().feet.every(point=>Math.abs(point.y-4)<1e-6));
  bike.dispose();
});

function simulate(hertz,seconds,input,options={},start={speed:0,heading:0}){
  let state=start,distance=0;
  for(let i=0;i<hertz*seconds;i++){
    state=stepBike(state,input,1/hertz,options);distance+=state.distance;
  }
  return {...state,distance};
}
test('bike uses trapezoidal acceleration at 30, 60 and 120Hz',()=>{
  for(const hz of [30,60,120]){
    const state=simulate(hz,3,{forward:1,run:true});
    assert.ok(Math.abs(state.speed-15)<1e-10);
    assert.ok(Math.abs(state.distance-22.5)<1e-10);
    assert.equal(simulate(hz,7,{forward:1,run:true}).speed,18);
    assert.equal(simulate(hz,7,{forward:1,run:true},{wet:true}).speed,12);
    assert.ok(Math.abs(simulate(hz,1,{}, {},{speed:12}).speed-12*Math.exp(-.8))<1e-10);
  }
});
test('slow frames cap at 50ms, Space and S brake, rain weakens braking',()=>{
  const state={speed:10,heading:0};
  assert.deepEqual(stepBike(state,{jump:true},.25),stepBike(state,{forward:-1},.05));
  assert.equal(stepBike(state,{jump:true},.05).speed,9.55);
  assert.equal(stepBike(state,{jump:true},.05,{wet:true}).speed,9.65);
  assert.equal(stepBike(state,{forward:1},.05,{stopDistance:0}).speed,9.7);
  assert.equal(stepBike(state,{forward:1},.05,{speedLimit:7}).speed,9.85);
});

test('legacy bicycle callers keep the original footprint and stepping leaves inputs intact',()=>{
  const point=Object.freeze({x:0,y:2,z:0}),state=Object.freeze({speed:8,heading:.2});
  const input=Object.freeze({forward:1,right:.5,jump:true});
  const profile=vehicleProfile('bike');
  const footprint=bikeBodyPoints(point,0);
  assert.deepEqual(footprint.map(p=>p.z),[profile.collision.halfWheelbase,0,-profile.collision.halfWheelbase]);
  assert.ok(footprint.every(p=>p.radius===profile.collision.radius&&p.height===profile.collision.height));
  assert.deepEqual(stepBike(state,input,1/60),stepBike(state,input,1/60));
});

test('a short sprint lifts the bars, braking dips them and the stopped bike settles',()=>{
  for(const hz of [30,60,120]){
    const launch=simulate(hz,1,{forward:1,run:true,right:1});
    assert.ok(launch.pitch>0&&launch.pitch<.09&&launch.lean<0);
    let state=launch,rebound=false,dipped=false;
    for(let i=0;i<2*hz;i++){
      state=stepBike(state,{brake:true},1/hz);
      assert.ok(Math.abs(state.pitch)<.11);
      dipped||=state.pitch<-.05;
      rebound||=state.speed===0&&state.pitch>0;
    }
    assert.ok(dipped&&rebound&&Math.abs(state.pitch)<.0001);
  }
});

test('parking leaves the bike at the curb only after a supported walk to a clear landing',()=>{
  const player={x:4,y:2,groundY:2,z:5},mobility={mode:'ride',heading:0,speed:0};
  let supported=false,parked=false;
  const world=createWorldBike({player,mobility,riding:()=>mobility.mode!=='walk',bikeState:{},
    bike:{root:{},unpark(){parked=false;},park(){parked=true;},update(){}},
    refreshActorBodies:()=>[],ACTOR_BODY:{radius:.5,gap:.05},BIKE_BODY:{radius:.36},
    traceWalk:(from,to)=>({allowed:true,last:{...to,y:from.y}}),standingSupport:()=>supported,
    sweepActors:()=>false,bikeAhead:new Map(),inflight:{cancelStale(){}},emitNotice(){},
    playerMade:{pose(){},root:{position:{set(){}}}},notifyState(){}});
  assert.equal(world.requestBikeDismount(),false);
  assert.equal(parked,false);
  assert.equal(mobility.mode,'ride');
  supported=true;
  assert.equal(world.requestBikeDismount(),true);
  assert.deepEqual(mobility.parked,{x:4,y:2,z:5,heading:0});
  assert.equal(parked,true);
  assert.equal(player.x,5);
});

test('a bell reaches only nearby people ahead on this floor and a blocked sidestep stays put',()=>{
  const mobility={mode:'ride',heading:0},player={x:0,y:0,groundY:0,z:0,yaw:0};
  const person=(x,y,z)=>({root:{position:{x,y,z,set(x,y,z){Object.assign(this,{x,y,z});}},rotation:{y:0}},
    path:[{x,z},{x,z:z+5}],pathDistance:2,direction:1,minLane:-1,maxLane:1,currentLane:0,
    citizen:{activity:{kind:'walk'},interruptions:{},profile:{seed:1},phase:0},pose(){}});
  const npcs=[person(.2,0,-3),person(0,0,1),person(0,3,-3),person(0,0,-8)];
  let blocked=true;
  const npc=createWorldNpc({mobility,player,npcs,bodySlots:[],bodies:[],npcId:n=>String(npcs.indexOf(n)),
    riding:()=>false,ACTOR_BODY:{radius:.5,height:2},npcState:{spatialRevision:1,moveVelocity:{}},
    citizenActivity:c=>c.activity,citizenBehavior:a=>a.kind,citizenScenery:()=>({region:'street'}),
    keyAt:()=>0,findEntry:()=>({}),entries:new Map(),advanceCitizenActivity(){},corridorFor:()=>null,
    companionPace:()=>1,citizenSpeed:()=>1,visualDetails:{distantNpcLod:false},clamp:(v,a,b)=>Math.min(b,Math.max(a,v)),
    roadStation:(_path,_frames,d)=>({x:.2,z:d-5,nx:1,nz:0,tx:0,tz:1}),pedestrianLane:()=>0,
    walkStep:()=>({blocked,y:0}),nearViewCone:()=>false,sweepActors:()=>false,acceptedActorSupport:()=>true,
    bodyHeading:Math.atan2,dampAngle:(_from,to)=>to,npcWidthTasks:new Set()});
  const bike=createWorldBike({mobility,player,bikeState:{bellAt:-Infinity}});
  assert.equal(bike.ringBikeBell(),true);
  assert.equal(bike.ringBikeBell(),false);
  assert.deepEqual(npcs.map(n=>Boolean(n.bellReaction)),[true,false,false,false]);
  npcs.length=1;
  npc.updateNpcs(.05);
  assert.equal(npcs[0].root.position.x,.2);
  assert.equal(npcs[0].root.rotation.y,Math.atan2(-.2,3));
  blocked=false;
  npc.updateNpcs(.05);
  assert.ok(npcs[0].root.position.x>.2&&npcs[0].root.position.x<.3);
});
test('bike permissions keep game rules and source tags distinct',()=>{
  assert.equal(classifyRideBand({kind:'cycleway'}).basis,'explicit-cycleway');
  assert.equal(classifyRideBand({kind:'residential'}).basis,'urban-road-rule');
  assert.equal(classifyRideBand({kind:'footway'}).sprintLimit,9);
  assert.equal(classifyRideBand({outdoorPublicArea:true}).speedLimit,7);
  const road={kind:'primary',sourceTags:{oneway:'-1','sidewalk:right:bicycle':'designated'}};
  assert.equal(classifyRideBand(road).direction,-1);
  assert.equal(classifyRideBand(road,{side:'right'}).basis,'explicit-bicycle-tag');
  assert.equal(classifyRideBand(road,{side:'left'}).allowed,false);
  for(const forbidden of [{kind:'steps'},{kind:'primary_link'},{kind:'trunk'},{tunnel:true},
    {indoor:true},{steppedTread:true},{sourceTags:{bicycle:'dismount'}},{sourceTags:{access:'private'}}]){
    assert.equal(classifyRideBand({kind:'cycleway',...forbidden}).allowed,false);
  }
});
test('forward prefetch includes both sides of a crossed corner and drops stale headings',()=>{
  const options={size:1024},position={x:1010,z:1010};
  assert.deepEqual(new Set(bikePrefetchKeys(position,{x:12,z:12},options)),new Set(['1_0','0_1','1_1']));
  assert.deepEqual(bikePrefetchKeys(position,{x:-12,z:-12},options),[]);
  assert.deepEqual(bikePrefetchKeys(position,{x:12,z:12},{...options,hasChunk:key=>key==='1_1'}),['1_1']);
});
test('a designated public plaza shares walking space at a capped speed',()=>{
  const plaza={outdoorPublicArea:true,sharedPlaza:true};
  assert.deepEqual(classifyRideBand(plaza),{allowed:true,basis:'shared-plaza-rule',direction:0,speedLimit:4,sprintLimit:4});
  for(const restricted of [{indoor:true},{steppedTread:true},{sourceTags:{bicycle:'no'}},{sourceTags:{access:'private'}}]){
    assert.equal(classifyRideBand({...plaza,...restricted}).allowed,false);
  }
  assert.equal(classifyRideBand({sharedPlaza:true}).allowed,false);
});
test('scan the 515 frozen manifest chunks using the runtime road band classifier',async t=>{
  const read=async path=>JSON.parse(await readFile(new URL('../'+path,import.meta.url),'utf8'));
  const manifest=await read('data/world-manifest.json');
  const sources=Object.values(manifest.chunks), stats={explicit:0,default:0,denied:0};
  assert.equal(sources.length,515);
  for(const source of sources){
    const chunk=await read(source);
    for(const road of chunk.roads){
      const bands=roadCrossSection(road).bands.map(b=>b.rideBand);
      if(bands.some(b=>b.basis?.startsWith('explicit-')))stats.explicit++;
      else if(bands.some(b=>b.allowed))stats.default++;
      else stats.denied++;
    }
  }
  t.diagnostic(JSON.stringify(stats));
  // R181 splits each of two ride-denied primary_link ramps into ground and elevated windows.
  // R184 splits one default-allowed approach window.
  assert.equal(Object.values(stats).reduce((sum,n)=>sum+n),22591);
  assert.deepEqual(stats,{explicit:378,default:20012,denied:2201});
});
