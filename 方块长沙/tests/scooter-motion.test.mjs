import assert from 'node:assert/strict';
import test from 'node:test';
import {ACTOR_BODY,sweepActors} from '../src/actor-motion.mjs';
import {bikeBodyPoints,classifyRideBand,rideSafetyBrake,stepBike,stepScooter,traceBike} from '../src/bike-motion.mjs';
import {createDefaultVehicleMotion,vehicleProfile} from '../src/scooter-contract.mjs';
import {createWorldBike} from '../src/world-bike.mjs';

const profile=vehicleProfile('scooter');
const throttle=Object.freeze({forward:1});
const clamp=(value,min,max)=>Math.min(max,Math.max(min,value));

function replay(hz,segments,start={},options={}){
  let motion={...createDefaultVehicleMotion('scooter'),...start};
  let distance=0,x=0,z=0,time=0,peakPitch=0,dropTime=null,recoveryTime=null;
  for(const [duration,input] of segments){
    for(let frame=0;frame<Math.round(duration*hz);frame++){
      const next=stepScooter(motion,input,1/hz,options);
      time+=1/hz;
      if(motion.stunt==='wheelie'&&next.recovery>0)dropTime=time;
      if(motion.recovery>0&&next.recovery===0)recoveryTime=time-1/hz+motion.recovery;
      peakPitch=Math.max(peakPitch,next.motionPitch);
      motion=next;distance+=next.distance;x+=next.dx;z+=next.dz;
    }
  }
  return {motion,distance,x,z,peakPitch,dropTime,recoveryTime};
}

test('30/60/120 Hz scooter replays match distance, speed, stops, turns and stunt recovery',t=>{
  const wheelie={...throttle,wheelie:true};
  const afterDrop=replay(120,[[.85,wheelie]],{speed:4.2}).motion;
  assert.ok(afterDrop.recovery>.5);
  function metrics(hz){
    const launch=replay(hz,[[2,throttle]]);
    const brake=replay(hz,[[3,{brake:true}]],{speed:11});
    const turn=replay(hz,[[1,throttle],[2,{...throttle,right:.7}],[1,{}]]);
    const stunt=replay(hz,[[1.5,wheelie],[1,{}]],{speed:4.2});
    const recovery=replay(hz,[[1,{}]],afterDrop);
    assert.ok(stunt.dropTime&&stunt.recoveryTime&&stunt.peakPitch>.4);
    assert.equal(stunt.motion.stunt,'none');
    return {launchDistance:launch.distance,timedSpeed:launch.motion.speed,brakeDistance:brake.distance,
      stopSpeed:brake.motion.speed,turnX:turn.x,turnZ:turn.z,recoveryTime:stunt.recoveryTime,
      recoveryDuration:recovery.recoveryTime};
  }
  const reference=metrics(120),maxErrors={};
  for(const hz of [30,60]){
    const run=metrics(hz);
    for(const [key,referenceValue] of Object.entries(reference)){
      const error=Math.abs(run[key]-referenceValue);
      // A stopped vehicle has zero reference speed. Use a 1 mm/s absolute tolerance there.
      assert.ok(error<=Math.max(.001,.02*Math.abs(referenceValue)),`${hz} Hz ${key}: ${error}`);
      maxErrors[key]=Math.max(maxErrors[key]??0,referenceValue===0?error:error/Math.abs(referenceValue));
    }
  }
  t.diagnostic(JSON.stringify({reference,maxErrors}));
});

test('scooter launches harder, coasts longer and brakes with a bounded fork rebound',()=>{
  const start=Object.freeze({...createDefaultVehicleMotion('scooter'),groundPitch:.07});
  const launch=stepScooter(start,throttle,1/30);
  assert.deepEqual(stepScooter(start,throttle,1/30),launch);
  assert.ok(launch.speed>stepBike(start,throttle,1/30).speed&&launch.motionPitch>0);
  assert.equal(launch.groundPitch,.07);
  const mid={...start,speed:9};
  assert.ok(stepScooter(mid,throttle,1/30).speed-mid.speed<launch.speed);
  assert.ok(stepScooter(mid,{},1/30).speed>stepBike(mid,{},1/30).speed);
  const slow=stepScooter({...start,speed:.4},{right:1},1/30);
  const fast=stepScooter(mid,{right:1},1/30);
  assert.ok(Math.abs(fast.lean)>Math.abs(slow.lean));

  let motion={...start,speed:10},dipped=false,rebounded=false;
  for(let i=0;i<240;i++){
    motion=stepScooter(motion,{brake:true},1/120);
    dipped||=motion.motionPitch<-.08;
    rebounded||=motion.speed===0&&motion.motionPitch>.001;
    assert.ok(Math.abs(motion.motionPitch)<.17);
  }
  assert.ok(dipped&&rebounded&&Math.abs(motion.motionPitch)<.001);
});

test('rain extends both rider braking and safety braking at the same initial speed',t=>{
  const stop=(wet,safety)=>replay(120,[[4,safety?throttle:{brake:true}]],{speed:10},
    {wet,stopDistance:safety?0:Infinity});
  const dry=stop(false),rain=stop(true);
  assert.equal(dry.motion.speed,0);
  assert.equal(rain.motion.speed,0);
  assert.ok(rain.distance>dry.distance*1.45);
  assert.ok(rideSafetyBrake(profile,true)<rideSafetyBrake(profile,false));
  const drySafety=stop(false,true),rainSafety=stop(true,true);
  assert.ok(rainSafety.distance>drySafety.distance*1.45);
  t.diagnostic(`10 m/s stop: rider ${dry.distance.toFixed(2)} m dry, ${rain.distance.toFixed(2)} m rain; safety ${drySafety.distance.toFixed(2)} m dry, ${rainSafety.distance.toFixed(2)} m rain`);
});

test('stunts require speed and sustained intent, wheelies reduce steering and overbalance drops speed',()=>{
  const parked=replay(120,[[2,{wheelie:true,right:1,brake:true}]]);
  assert.equal(parked.motion.stunt,'none');
  assert.equal(parked.motion.heading,0);
  assert.equal(parked.distance,0);
  assert.equal(replay(120,[[.12,{...throttle,wheelie:true}]],{speed:4.2}).motion.stunt,'none');
  assert.equal(replay(120,[[.4,{...throttle,wheelie:true}]],{speed:13}).motion.stunt,'none');
  const held=Object.freeze({...throttle,wheelie:true,right:.8});
  const balance=replay(120,[[.65,held]],{speed:4.2}).motion;
  assert.equal(balance.stunt,'wheelie');
  const ordinary=stepScooter({...balance,wheelieHold:0},{...throttle,right:.8},1/120);
  const lifted=stepScooter(balance,held,1/120);
  assert.ok(lifted.heading-balance.heading<(ordinary.heading-balance.heading)*.6);
  let state=lifted;
  for(let i=0;i<60&&state.recovery===0;i++){
    const next=stepScooter(state,held,1/120);
    if(next.recovery>0)assert.ok(next.speed<state.speed*.7);
    state=next;
  }
  assert.equal(state.stunt,'none');
  assert.ok(state.recovery>0&&state.wheelieSpent);
  assert.equal(replay(120,[[2,held]],state).motion.stunt,'none');
});

test('brake steer shifts the actual trajectory, loses speed and settles into a standstill',()=>{
  const straight=replay(120,[[.28,{brake:true}]],{speed:10});
  const skid=replay(120,[[.28,{brake:true,right:1}]],{speed:10});
  assert.equal(skid.motion.stunt,'skid');
  assert.ok(skid.x<-.15&&skid.motion.heading>0&&skid.motion.slip<0);
  assert.ok(skid.motion.speed<straight.motion.speed);
  const parked=replay(120,[[2,{brake:true,right:1}]],skid.motion);
  assert.equal(parked.motion.speed,0);
  assert.equal(parked.motion.slip,0);
  assert.equal(parked.motion.stunt,'none');
});

function street({speed=0,restricted=()=>false,missing=()=>false,wall=-Infinity,water=-Infinity,actors=[]}={}){
  const player={x:0,y:0,groundY:0,z:0};
  const mobility={...createDefaultVehicleMotion('scooter'),speed,vehicleKind:'scooter',mode:'ride',phase:0,distanceRidden:0};
  const bikeState={weather:'clear',spatialRevision:0,moveVelocity:{x:0,z:0}};
  const allowed={a:[-100,0,-100],b:[100,0,-100],c:[0,0,150],
    metadata:{rideBand:classifyRideBand({kind:'residential'})}};
  const denied={...allowed,metadata:{rideBand:classifyRideBand({kind:'steps'})}};
  const entry={walkSurfaceIndex:{footprintPatches:(x,z)=>[restricted(x,z)?denied:allowed]},
    water:[{polygon:water}]};
  const world=createWorldBike({player,mobility,bikeState,clamp,
    supportOwners:()=>[entry],findEntry:(x,z)=>missing(x,z)?null:entry,withinBounds:()=>true,
    entries:new Map([['street',entry]]),keyAt:()=>0,chunkBoundary:()=>({code:'chunk-loading'}),
    pointInPolygon:(x,_z,boundary)=>x<boundary,inWuyiApron:()=>false,bodyFootprintFits:()=>true,
    segmentHitsFurniture:()=>false,buildingAt:(_entry,x,_z,_y,body)=>x-body.radius<wall,
    sweepActors,refreshActorBodies:()=>actors,ACTOR_BODY,ACTOR_HEIGHT:ACTOR_BODY.height,
    riding:()=>true,bodyHeading:Math.atan2,emitNotice(){},bikeAhead:new Map(),chunkSources:{},size:128,
    bike:{root:{position:{set(){}},rotation:{}},update(){}}});
  return {world,player,mobility,bikeState};
}

test('world uses one committed scooter step per tick and respects rain in its brake preview',()=>{
  const clear=street({speed:6}),rain=street({speed:6});
  rain.bikeState.weather='rain';
  const input=Object.freeze({...throttle,wheelie:true});
  clear.world.updateBike(1/30,input);
  rain.world.updateBike(1/30,input);
  const expected=stepScooter({speed:6},input,1/30);
  assert.ok(Math.abs(clear.mobility.speed-expected.speed)<1e-10);
  assert.ok(Math.abs(clear.mobility.wheelieHold-1/30)<1e-10);
  assert.ok(rain.bikeState.rideLookahead.horizon>clear.bikeState.rideLookahead.horizon);
});

test('world commits the same swept route at 30, 60 and 120 Hz',()=>{
  const run=hz=>{
    const {world,player,mobility}=street();
    for(const [seconds,input] of [[1,throttle],[.5,{...throttle,right:.6}],[1,{brake:true,right:.8}]]){
      for(let frame=0;frame<hz*seconds;frame++)world.updateBike(1/hz,input);
    }
    assert.equal(mobility.speed,0);
    assert.equal(mobility.stunt,'none');
    assert.equal(mobility.stopReason,null);
    return [player.x,player.z,mobility.distanceRidden,mobility.heading];
  };
  const reference=run(120);
  for(const hz of [30,60])run(hz).forEach((value,i)=>{
    assert.ok(Math.abs(value-reference[i])<=Math.max(.001,.02*Math.abs(reference[i])));
  });
});

test('scooter tail covers restricted, missing and wet surfaces even with the wheels clear',()=>{
  const point={x:0,y:0,z:0};
  const fixtures=[
    [street({restricted:(_x,z)=>z>1.15}),'ride-restricted',0],
    [street({missing:(_x,z)=>z>1.15}),'chunk-loading',0],
    [street({water:-1.25}),'ride-water',Math.PI/2],
  ];
  for(const [{world},reason,heading] of fixtures){
    assert.equal(world.bikeSite(point,heading,{full:false}).reason,reason);
    assert.equal(world.bikeSite(point,heading,{full:false,kind:'bike'}).reason,undefined);
  }
});

test('tail rotation extends collision sampling and skid cannot enter a wall',()=>{
  const point={x:0,y:0,z:0},yaw=Math.PI/2;
  const result=traceBike(point,point,{kind:'scooter',fromHeading:0,heading:yaw,probe:(_a,b,heading)=>{
    const touching=bikeBodyPoints(b,heading,'scooter').some(p=>p.x-p.radius< -1.1);
    return touching?{reason:'bike-obstacle'}:{y:0};
  }});
  assert.equal(result.reason,'bike-obstacle');
  assert.ok(result.heading>0&&result.heading<yaw);
  const open=street({speed:10}),narrow=street({speed:10,wall:-.48});
  // Both riders arrive at this segment with the same established lateral slide.
  open.mobility.slip=narrow.mobility.slip=-.25;
  let stopped=false;
  for(let i=0;i<30;i++){
    for(const {world} of [open,narrow])world.updateBike(1/120,{brake:true,right:1});
    assert.ok(bikeBodyPoints(narrow.player,narrow.mobility.heading,'scooter').every(p=>p.x-p.radius>=-.48-1e-9));
    stopped||=narrow.mobility.speed===0&&narrow.mobility.stopReason==='bike-obstacle';
  }
  assert.ok(stopped&&open.player.x<narrow.player.x,JSON.stringify({
    stopped,open:open.player,narrow:narrow.player,narrowMotion:narrow.mobility
  }));
});

test('riding stops before a forbidden band and a crossing actor triggers fresh brake prediction',()=>{
  const restricted=street({speed:5,restricted:(_x,z)=>z< -4});
  for(let i=0;i<120;i++)restricted.world.updateBike(1/120,throttle);
  assert.equal(restricted.mobility.stopReason,'ride-restricted');
  assert.ok(restricted.player.z-profile.collision.halfWheelbase-profile.collision.radius>=-4);
  const actors=[];
  const crossing=street({speed:5,actors});
  crossing.world.updateBike(1/120,throttle);
  const before=crossing.mobility.speed;
  actors.push({id:'crossing',x:1.8,y:0,z:-2.2,vx:-5,vz:0});
  crossing.world.updateBike(1/120,throttle);
  assert.equal(crossing.mobility.stopReason,'actor-collision');
  assert.ok(crossing.mobility.speed<before);
});
