import test from 'node:test';
import assert from 'node:assert/strict';
import {buildGraph,findRoute,findRouteAsync,stableWalkPolicy} from '../src/routes.mjs';
import {findWalkRoute} from '../src/walk-connections.mjs';

const p=(x,z=0)=>({x,y:0,z});
const clear=()=>({allowed:true});
const line=(n=400)=>buildGraph({
  nodes:Array.from({length:n+1},(_,i)=>[i,i*10,0,0]),
  edges:Array.from({length:n},(_,i)=>[i,i+1,10]),
});
const narrow={targetRadius:0.1,maxStartDistance:0.1};
function compare(graph,start,target,options){
  const full=findRoute(graph,start,target,{edgeCost:(_,d)=>d,...options});
  const fast=findRoute(graph,start,target,{...options,[stableWalkPolicy]:true});
  assert.deepEqual(fast,full);
  return fast;
}

test('settlement skips the tail and checks cancellation before candidate evaluation',async()=>{
  const g=line(),seen=[],get=g.adjacency.get.bind(g.adjacency);
  g.adjacency.get=id=>{seen.push(id);return get(id);};
  assert.equal(findRoute(g,p(1),p(15),narrow).distance,14);
  assert.deepEqual(seen,[0,1]);
  let checks=0;
  await assert.rejects(findRouteAsync(g,p(1),p(15),{...narrow,[stableWalkPolicy]:true,checkpoint(){
    if(++checks===2)throw Error('stale');
  }}),/stale/);
  assert.deepEqual(seen,[0,1,0,1]);
});

test('one-way, zero costs, ties, same edge and blocked final legs retain complete results',()=>{
  const g=buildGraph({nodes:[[0,0,0,0],[1,10,0,0],[2,20,0,1],[3,20,0,-1],[4,30,0,0],[5,40,0,0]],
    edges:[[0,1,10,true],[1,2,0],[1,3,0],[2,4,10],[3,4,10],[4,5,10,true]]});
  assert.ok(Math.abs(compare(g,p(1),p(8),narrow).distance-7)<1e-12);
  assert.equal(compare(g,p(8),p(1),narrow).reachable,false);
  assert.equal(compare(g,p(1),p(35),narrow).reachable,true);
  const blocked=compare(g,p(1),p(35),{...narrow,requireClearEnd:true,targetEndTrace:()=>({allowed:false,reason:'wall'})});
  assert.equal(blocked.reachable,false);
});

test('excluded target intervals resume from the paused vertex to find a closer remote point',()=>{
  const g=buildGraph({nodes:[[0,0,0,0],[1,10,0,0],[2,20,0,0],[3,30,0,10],[4,15,0,0]],
    edges:[[0,1,10],[1,2,10],[2,3,20],[3,4,20]]});
  const r=compare(g,p(1),p(15),{...narrow,targetAccept:c=>c.edge.id===1,
    segmentAccept:(edge,from,to)=>edge.id!==1||to!==.5});
  assert.equal(r.reachable,false);
  assert.deepEqual(r.lastReachablePoint,p(15));
});

test('secondary departure succeeds or both fail with merged nearest point and unreachable endpoint',()=>{
  const g=buildGraph({nodes:[[0,0,0,0],[1,10,0,0],[2,0,0,2],[3,30,0,2],[4,40,0,2],[5,31,0,1],[6,50,0,1]],
    edges:[[0,1,10],[2,3,30],[3,4,10],[5,6,19]]});
  const options={targetRadius:2,maxStartDistance:3,allStarts:false};
  assert.equal(compare(g,p(1,.1),p(35,2),options).reachable,true);
  const r=compare(g,p(1,.1),p(35,2),{...options,targetAccept:c=>c.edge.id===3});
  assert.equal(r.reachable,false);
  assert.equal(r.lastReachableDistance,0);
});

test('external mutable filters and costs retain full order, late throws and checkpoints',async()=>{
  const g=line(),history=[];
  const opts={...narrow,segmentAccept:(e,a,b)=>{history.push([e.id,a,b]);return true;},
    edgeCost:(e,d)=>{if(e.id===350)throw Error('late cost');return d;}};
  assert.throws(()=>findRoute(g,p(1),p(15),opts),/late cost/);
  const expected=history.splice(0);
  await assert.rejects(findWalkRoute(g,p(1),p(15),{...opts,trace:clear}),/late cost/);
  assert.deepEqual(history,expected);
  let checks=0;
  await assert.rejects(findRouteAsync(g,p(1),p(15),{...narrow,
    checkpoint:()=>{if(++checks===5)throw Error('late checkpoint');}}),/late checkpoint/);
  let calls=0;
  await assert.rejects(findRouteAsync(g,p(1),p(15),{...narrow,segmentAccept:()=>++calls!==700,
    checkpoint:()=>{if(calls>500)throw Error('cancel expansion');}}),/cancel expansion/);
});

test('walking bands retry with road penalty and physical rejection replans or fails',async()=>{
  const g=line(6);
  g.hasWalkingBands=true;
  g.edges[1].hasSidewalk=true;
  const r=await findWalkRoute(g,p(1),p(25),{...narrow,trace:clear});
  assert.equal(r.physicalValidation.attempts,2);
  assert.equal(r.distance,24); // Reported distance is physical, independent of selection cost.
  const failed=await findWalkRoute(g,p(1),p(25),{...narrow,trace:(a,b,e)=>e.edgeId===1?{allowed:false,last:a,reason:'wall'}:clear()});
  assert.equal(failed.reason,'physical-validation-failed');
  assert.equal(failed.physicalValidation.rejected.length,1);
});

test('cancellation at entry, during verification and during fallback never returns a stale route',async()=>{
  const g=line();
  let active=false;
  const options={...narrow,isCurrent:()=>active,trace:()=>{active=false;return clear();}};
  await assert.rejects(findWalkRoute(g,p(1),p(15),options),/environment-changed/);
  active=true;
  await assert.rejects(findWalkRoute(g,p(1),p(15),options),/environment-changed/);
  let scanning=false;
  const get=g.nodes.get.bind(g.nodes);
  g.nodes.get=id=>{scanning=true;return get(id);};
  await assert.rejects(findRouteAsync(g,p(1),p(15),{...narrow,[stableWalkPolicy]:true,
    segmentAccept:(edge,from,to)=>edge.id!==1||to!==.5,
    checkpoint:()=>{if(scanning)throw Error('cancel fallback');}}),/cancel fallback/);
});

test('rejected middle interval reroutes through an alternate branch without re-tracing the shared prefix',async()=>{
  const graph=buildGraph({nodes:[[0,0,0,0],[1,10,0,0],[2,20,0,0],[3,30,0,0],[4,15,0,10]],
    edges:[[0,1,10],[1,2,10],[2,3,10],[1,4,12],[4,2,12]]});
  const run=async full=>{
    const seen=[];
    const result=await findWalkRoute(graph,p(1),p(25),{...narrow,budgetMs:1e6,
      ...(full?{edgeCost:(_,d)=>d}:{}),
      trace:(a,b,e)=>{
        seen.push([e.edgeId,e.fromT,e.toT]);
        return e.edgeId===1?{allowed:false,reason:'wall',last:a}:clear();
      }});
    return {result,seen};
  };
  const fast=await run(false);
  assert.deepEqual(fast,await run(true));
  assert.equal(fast.result.physicalValidation.attempts,2);
  assert.deepEqual(fast.result.segments.map(s=>s.edgeId),[0,3,4,2]);
  assert.equal(fast.seen.filter(([id])=>id===0).length,1);
});
