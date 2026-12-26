import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../src/world.mjs',import.meta.url),'utf8');
function section(start,end){
  const i=source.indexOf(start),j=source.indexOf(end,i+1);
  assert.ok(i>=0&&j>i,start);
  return source.slice(i,j);
}

// Run the production steering loop, both detour planners and the actual async
// route swap. Only the scene, collision probes and route service are scripted.
function scenario({obstacle='vehicle-collision',surface=null,high=false,planner='success',side=false,offRoad=false}={}){
  const noop=()=>{},player={x:0,z:0,groundY:0},goal={x:50,y:0,z:0};
  const calls=[],probes=[],scene={obstacle,remaining:50,actor:false};
  const vehicles=[{x:1,z:0,minY:high?6:0,maxY:high?8:2,speed:0}];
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
    traffic:{queryVehicleObstacles:()=>vehicles},ACTOR_BODY:{radius:.3,height:1.8},MOVE_SPEED:2,
    AUTO_WALK_SPEED:2,RUN_SPEED:4,resolveAutoSprintSpeed:v=>v,
    bodyWalk:(a,b,opts)=>{
      probes.push({a,b,opts});
      if(!opts.checkVehicles&&scene.obstacle==='vehicle-collision')return {allowed:!scene.wall,last:a};
      const clear=!scene.obstacle||high||b.x<player.x||(side&&Math.abs(b.z)>.01);
      return clear?{allowed:true,last:{...b,y:0}}:{allowed:false,last:a,reason:scene.obstacle};
    },
    actorPathBlocked:()=>scene.actor,nearestRoadSurface:(_,x)=>x<player.x?surface:null,
    planActorDetour:noop,sampleActorVelocity:noop,planActorRetreat:noop,
    planLocalRouteRecovery:noop,stoppedVehicleDetour:noop,pruneExpiredBlockedSegments:noop,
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
    section('function planStallSideDetour(', 'function planLocalRouteRecovery(')+
    section('function planVehicleRetreat(', 'const bodySlots=')+
    'return {autoDirection,triggerAsyncRouteReplan,state:()=>({autoWalk,blocked,autoBypass,autoReplanCount,autoReplanAttempts,replanZone,vehicleQueue})}'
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
  await s.advance(15);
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
  await s.advance(3);
  assert.equal(s.state().autoReplanCount,4);
  assert.equal(s.state().replanZone.attempts,1);
  assert.deepEqual(s.calls,[0,0,0,3]);
});

test('replacing the route in place cannot renew the three-search budget or the 18s deadline',async()=>{
  const s=scenario();
  await s.advance(3);
  assert.equal(s.calls.length,1);
  await s.advance(8.75);
  assert.equal(s.state().autoWalk,true);
  assert.equal(s.calls.length,1);
  await s.advance(.25);
  assert.equal(s.calls.length,2);
  await s.advance(5.75);
  assert.equal(s.state().autoWalk,true);
  assert.equal(s.triggerAsyncRouteReplan(),false);
  await s.advance(.25);
  assert.equal(s.calls.length,3);
  assert.equal(s.state().autoWalk,false);
  assert.equal(s.state().blocked.stalledSeconds,18);
  assert.equal(s.state().blocked.code,'vehicle-collision');
});

test('failed searches consume two local attempts, a pending search cannot prevent timeout',async()=>{
  for(const planner of ['failed','pending']){
    const s=scenario({planner});
    await s.advance(11);
    assert.equal(s.state().autoWalk,true);
    await s.advance(7);
    assert.equal(s.calls.length,planner==='failed'?2:1);
    assert.equal(s.state().blocked.stalledSeconds,18);
  }
});

test('1.5s selects a swept two-leg detour, 3s falls back to one verified pavement step',async()=>{
  const a=scenario({side:true});
  await a.advance(1.25);
  assert.equal(a.state().autoBypass,null);
  await a.advance(.25);
  assert.equal(a.state().autoBypass.points.length,2);
  for(const role of ['walkway','sidewalk']){
    const s=scenario({surface:{role,y:0}});
    await s.advance(2.75);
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
    await s.advance(3);
    assert.equal(s.state().autoBypass,null);
    assert.equal(s.calls.length,1);
  }
});

test('a cleared queue resumes immediately even after the ordinary watchdog limit',async()=>{
  const s=scenario();
  await s.advance(11.5);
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
