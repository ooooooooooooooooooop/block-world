import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../src/world.mjs',import.meta.url),'utf8');
function section(start,end){
  const i=source.indexOf(start),j=source.indexOf(end,i+1);
  assert.ok(i>=0&&j>i,start);
  return source.slice(i,j);
}

// Run the production steering loop, detour planners and the actual async
// route swap. Only the scene, collision probes and route service are scripted.
function scenario({obstacle='vehicle-collision',surface=null,high=false,planner='success',side=false,speed=0,offRoad=false}={}){
  const noop=()=>{},player={x:0,z:0,groundY:0},goal={x:50,y:0,z:0};
  const calls=[],probes=[],scene={obstacle,remaining:50,actor:false,side};
  const vehicles=[{x:1,z:0,minY:high?6:0,maxY:high?8:2,speed,yaw:0,halfLength:1.8,halfWidth:.8}];
  class Geometry {setFromPoints(){return this;}}
  const env={
    player,clamp:(v,min,max)=>Math.max(min,Math.min(max,v)),photoMode:false,autoWalk:true,disposed:false,routeGoalGeneration:1,routeVersion:1,
    activeRouteMeta:{roads:{},target:goal},routePoints:[{x:offRoad?8:0,y:0,z:0},goal],routeIndex:offRoad?0:1,routeSuffix:[50,0],
    autoWalkClockSec:0,autoRetry:0,autoYieldWait:0,autoBypass:null,autoSide:1,spatialRevision:1,
    autoSteering:{plans:0,waits:0},autoWalkTrace:[],moveVelocity:{x:0,z:0},blocked:null,
    replanZone:null,vehicleQueue:null,replanInFlight:false,autoReplanCount:0,autoReplanAttempts:0,
    autoProgressResetMeters:Infinity,autoBestRemainingMeters:Infinity,autoVehicleYieldSec:0,autoNoProgressSec:0,
    trackedKnot:-1,bestKnotDistance:Infinity,stallTime:0,autoStallStage:0,autoRecoveryAttempts:0,
    autoDetourSideLockUntil:-Infinity,autoDetourSide:1,blockedSegments:new Map(),manualProgress:null,manualRequest:null,
    getJourney:()=>({remainingMeters:scene.remaining}),refreshActorBodies:()=>[player],keyAt:noop,findEntry:noop,
    isMandatoryRouteWaypoint:()=>true,interactionEndpoint:p=>p,canPassOccupiedKnot:()=>false,
    traffic:{queryVehicleObstacles:()=>vehicles},ACTOR_BODY:{radius:.3,gap:.05,height:1.8},MOVE_SPEED:2,
    AUTO_WALK_SPEED:2,RUN_SPEED:4,resolveAutoSprintSpeed:v=>v,
    bodyWalk:(a,b,opts)=>{
      probes.push({a,b,opts});
      if(!opts.checkVehicles&&scene.obstacle==='vehicle-collision')return {allowed:!scene.wall,last:a};
      // A shallow pocket fits the .8 m pavement retreat but no longer reverse route.
      const shortRetreat=b.x<player.x&&Math.hypot(b.x-player.x,b.z-player.z)<=.81;
      const clear=!scene.obstacle||high||(scene.side==='step'
        ? b.x===player.x&&b.z>0&&b.z<=.9
        : shortRetreat||(scene.side&&Math.abs(b.z)>.01));
      return clear?{allowed:true,last:{...b,y:0}}:{allowed:false,last:a,reason:scene.obstacle};
    },
    actorPathBlocked:()=>scene.actor,nearestRoadSurface:(_,x)=>x<player.x?surface:null,
    planActorDetour:noop,sampleActorVelocity:noop,planActorRetreat:noop,
    planLocalRouteRecovery:noop,pruneExpiredBlockedSegments:noop,
    recordBlockedSegment:noop,classifyAutoWalkStall:noop,notifyState:noop,isReplanWithinLimit:()=>true,
    planWalkingRoute:async()=>{
      calls.push(player.x);
      if(planner==='pending')return new Promise(()=>{});
      return {reachable:planner==='success',points:[{x:player.x,y:0,z:player.z},goal]};
    },
    point3:p=>p,routeLine:null,worldRoot:{add:noop,remove:noop},disposeTree:noop,heightRiverFog:{attach:noop},
    THREE:{BufferGeometry:Geometry,Line:Geometry,LineBasicMaterial:Geometry,Vector3:Geometry},
  };
  const run=Function(...Object.keys(env),
    section('function stoppedVehicleDetour(', 'function planLocalRouteRecovery(')+
    section('function planVehicleRetreat(', 'const bodySlots=')+
    'return {autoDirection,collide:()=>{blocked={code:"vehicle-collision"}},triggerAsyncRouteReplan,state:()=>({autoWalk,blocked,autoBypass,autoReplanCount,autoReplanAttempts,replanZone,vehicleQueue,replanInFlight})}'
  )(...Object.values(env));
  async function advance(seconds){
    let command;
    for(let n=0;n<seconds*4&&run.state().autoWalk;n++){
      command=run.autoDirection(.25);
      await Promise.resolve();
    }
    return command;
  }
  return {...run,advance,scene,player,calls,probes};
}

test('a second queue gets fresh attempts only after displacement AND net route progress',async()=>{
  const s=scenario();
  await s.advance(4);
  assert.equal(s.state().autoReplanCount,3);
  assert.equal(s.state().autoReplanAttempts,0);
  s.player.x=3;
  s.scene.remaining=49;
  await s.advance(.25);
  assert.equal(s.state().replanZone.attempts,3);
  s.player.x=2.9;
  s.scene.remaining=48.5;
  await s.advance(.25);
  assert.equal(s.state().replanZone.attempts,3);
  s.player.x=3;
  await s.advance(1.5);
  assert.equal(s.state().autoReplanCount,4);
  assert.equal(s.state().replanZone.attempts,1);
  assert.deepEqual(s.calls,[0,0,0,3]);
});

test('route swaps preserve the 1.5 / 2.75 / 4s search schedule and 5s deadline',async()=>{
  const s=scenario();
  for(let tick=1;tick<20;tick++){
    await s.advance(.25);
    assert.equal(s.state().autoWalk,true);
    assert.equal(s.calls.length,[6,11,16].filter(t=>tick>=t).length,`tick ${tick}`);
  }
  assert.equal(s.triggerAsyncRouteReplan(),false);
  await s.advance(.25);
  assert.equal(s.calls.length,3);
  assert.equal(s.state().autoWalk,false);
  assert.equal(s.state().blocked.stalledSeconds,5);
  assert.equal(s.state().blocked.code,'vehicle-collision');
});

test('failed searches consume two local attempts, a pending search cannot prevent timeout',async()=>{
  for(const planner of ['failed','pending']){
    const s=scenario({planner});
    await s.advance(4.75);
    assert.equal(s.state().autoWalk,true);
    await s.advance(.25);
    assert.equal(s.calls.length,planner==='failed'?2:1);
    assert.equal(s.state().blocked.stalledSeconds,5);
  }
});

test('a parked car gets a production detour on the first blocked frame and moves next frame',async()=>{
  const s=scenario({side:true});
  assert.equal(s.autoDirection(0).forward,0);
  assert.equal(s.state().autoBypass.type,'vehicle-detour');
  assert.equal((await s.advance(.25)).forward,1);
  assert.equal(s.calls.length,0);
});

test('a 1.5 m/s car qualifies for the slow vehicle detour at 0.5s',async()=>{
  const s=scenario({side:true,speed:1.5});
  await s.advance(.25);
  assert.equal(s.state().autoBypass,null);
  await s.advance(.25);
  assert.equal(s.state().autoBypass.type,'vehicle-detour');
  assert.equal(s.state().vehicleQueue.elapsed,.5);
  assert.equal(s.calls.length,0);
});

test('a pending search leaves local escape available and keeps the same search budget',async()=>{
  const s=scenario({side:true,planner:'pending'});
  assert.equal(s.triggerAsyncRouteReplan(),true);
  const zone=s.state().replanZone;
  assert.equal(zone.attempts,1);
  await s.advance(.25);
  assert.equal(s.state().replanInFlight,true);
  assert.equal(s.state().autoBypass.type,'vehicle-detour');
  assert.equal(s.state().replanZone,zone);
  assert.equal(s.state().vehicleQueue.elapsed,.25);
});

test('the only open step is a single lateral vehicle detour',async()=>{
  const s=scenario({side:'step'});
  await s.advance(.25);
  const plan=s.state().autoBypass;
  assert.equal(plan.type,'vehicle-detour');
  assert.deepEqual(plan.points,[{x:0,z:.9,y:0}]);
  assert.equal((await s.advance(.25)).forward,1);
});

test('a stale collision on the original road cannot replace a clear escape leg',async()=>{
  const s=scenario({side:'step'});
  await s.advance(.25);
  const escape=s.state().autoBypass;
  assert.ok(escape);
  s.scene.side=true;
  s.collide();
  assert.equal((await s.advance(.25)).forward,1);
  assert.equal(s.state().autoBypass,escape);
  assert.equal(s.state().vehicleQueue.elapsed,.25);
});

test('0.5s selects a swept two-leg detour, 1s falls back to one verified pavement step',async()=>{
  const a=scenario({side:true,speed:3});
  await a.advance(.25);
  assert.equal(a.state().autoBypass,null);
  await a.advance(.25);
  assert.equal(a.state().autoBypass.points.length,2);
  for(const role of ['walkway','sidewalk']){
    const s=scenario({surface:{role,y:0}});
    await s.advance(.75);
    assert.equal(s.state().autoBypass,null);
    await s.advance(.25);
    const plan=s.state().autoBypass;
    assert.equal(plan.type,'vehicle-retreat');
    assert.equal(plan.points.length,1);
    const [p]=plan.points;
    assert.ok(p.x<0&&Math.abs(Math.hypot(p.x,p.z)-.8)<1e-6);
    assert.ok(s.probes.filter(probe=>probe.b.x<0).every(p=>p.opts.checkVehicles));
    assert.equal((await s.advance(.25)).forward,1);
    assert.equal(s.calls.length,0);
  }
  for(const surface of [null,{role:'carriageway',y:0},{role:'sidewalk',y:6}]){
    const s=scenario({surface});
    await s.advance(1.5);
    assert.equal(s.state().autoBypass,null);
    assert.equal(s.calls.length,1);
  }
});

test('a cleared queue resumes immediately just before the deadline',async()=>{
  const s=scenario();
  await s.advance(4.75);
  s.scene.obstacle=null;
  assert.equal((await s.advance(.25)).forward,1);
  assert.equal(s.state().autoWalk,true);
});

test('wall, rail, furniture, actor and elevated traffic never confer a queue wait',async()=>{
  for(const obstacle of ['wall-collision','rail','furniture','actor-collision','dead-end']){
    const s=scenario({obstacle,planner:'failed'});
    await s.advance(5);
    assert.equal(s.state().vehicleQueue,null);
    assert.equal(s.state().autoWalk,false);
    assert.ok(s.state().blocked.stalledSeconds<=5);
  }
  const s=scenario({high:true});
  assert.equal((await s.advance(.25)).forward,1);
  assert.equal(s.state().vehicleQueue,null);
  const a=scenario();
  a.scene.actor=true;
  await a.advance(.25);
  assert.equal(a.state().vehicleQueue,null);
  const mixed=scenario({planner:'failed'});
  mixed.scene.wall=true;
  await mixed.advance(5);
  assert.equal(mixed.state().vehicleQueue,null);
  assert.equal(mixed.state().autoWalk,false);
});

test('off-road start shares the budget and bounds a hung request',async()=>{
  for(const planner of ['pending','success']){
    const s=scenario({offRoad:true,obstacle:'wall-collision',planner});
    await s.advance(5);
    assert.equal(s.state().replanZone.attempts,s.calls.length);
    if(planner==='pending'){
      assert.equal(s.calls.length,1);
      assert.equal(s.state().autoWalk,false);
      assert.equal(s.state().blocked.stalledSeconds,5);
    }else{
      assert.equal(s.state().autoReplanAttempts,0);
      assert.ok(s.state().autoReplanCount>0);
    }
  }
});

test('r17 source slices stay intact without additional lights or frame callbacks',()=>{
  assert.match(section('if(autoNoProgressSec>=1.5','if(autoNoProgressSec>=3.0'),/planLocalRouteRecovery/);
  assert.match(section('const steeringTarget=autoBypass','if(oncomingInBrakingCorridor){'),/const movingVehicleAhead/);
  assert.doesNotMatch(source,/new\s+(?:THREE\.)?PointLight\s*\(/);
  assert.equal(source.match(/requestAnimationFrame/g)?.length,2);
});
