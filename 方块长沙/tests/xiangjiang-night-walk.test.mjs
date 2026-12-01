import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorld} from '../src/world.mjs';
import {CITY_ITINERARIES} from '../src/itineraries.mjs';
import {MOVE_SPEED} from '../src/motion.mjs';
import {fixture} from './helpers/city-route-world.mjs';

test('Xiangjiang Night walks from the waterfront to the Orange Isle check-in with full body support',async t=>{
  const {options,manifest,graph}=fixture(t);
  const [waterfront,island]=CITY_ITINERARIES.find(route=>route.id==='xiangjiang-night').stops.slice(2);
  const world=await createWorld({...options,manifest:{...manifest,start:waterfront.destination.world}});
  t.after(world.dispose);
  for(let i=0;i<200&&world.getState().loading;i++){
    await new Promise(setImmediate);
    world.pumpStreaming();
  }
  assert.equal(world.getState().loading,false);
  assert.equal(world.getScenicArrival(waterfront.destination)?.anchorId,waterfront.key);
  const [laneStart,laneEnd]=[13772616711,13924026396].map(id=>{
    const point=graph.nodes.get(id);
    return {...point,y:world.getWalkingSurfaceAt(point)};
  });
  assert.equal(world.traceWalk(laneStart,laneEnd).allowed,true);
  assert.equal(world.traceWalk(laneStart,laneEnd,{body:true}).reason,'incomplete-body-support');
  const route=await world.planPlaceRoute(graph,{...island.destination,itineraryStopKey:island.key});
  assert.ok(route.reachable,route.reason);
  assert.ok(route.segments.some(segment=>segment.record==='orange-east-walk'));
  assert.ok(route.segments.some(segment=>/^orange-island-(north|south):path$/.test(segment.record??'')));
  assert.ok(!route.segments.some(segment=>segment.sourceEdge===19639));
  world.setRoute(route);
  world.setAutoWalk(true);
  const stepSeconds=.1;
  // Allow for steering at knots and short waits for streamed chunks and actors.
  const maxFrames=Math.ceil((route.distance/MOVE_SPEED*1.2+60)/stepSeconds);
  const started=performance.now();
  let frame=0;
  let state=world.getState();
  const progress=()=>JSON.stringify({frame,elapsedMs:Math.round(performance.now()-started),
    x:state.x,y:state.y,z:state.z,routeIndex:state.routeIndex,routePoints:route.points.length,
    walked:state.distanceWalked,remaining:state.remainingMeters,stopReason:state.stopReason});
  for(;state.autoWalk&&frame<maxFrames;frame++){
    world.update(stepSeconds,{},false);
    state=world.getState();
    const {routeIndex,blocked}=state;
    if(blocked&&!['chunk-loading','actor-collision'].includes(blocked.code))
      assert.fail(`${progress()} ${JSON.stringify({from:route.points[routeIndex-1],to:route.points[routeIndex]})}`);
    if(frame%20===0){
      await new Promise(setImmediate);
      world.pumpStreaming();
    }
  }
  t.diagnostic(progress());
  assert.equal(state.autoWalk,false,progress());
  assert.equal(state.blocked,null,progress());
  assert.ok(state.distanceWalked>route.distance*.95,progress());
  assert.equal(world.getScenicArrival(island.destination)?.anchorId,island.key);
  // A short movement frame exposes the kerb contact that a longer trace can
  // miss when its regular sample positions fall on either side of the lip.
  const kerb=world.traceWalk(
    {x:-4274.162305028345,y:51.01526949261301,z:75.79896085876405},
    {x:-4274.156583686675,z:75.66684637827113},{body:true});
  assert.equal(kerb.allowed,true,JSON.stringify(kerb));
  assert.ok(kerb.last.y>51.14);
});
