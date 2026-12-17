import test from 'node:test';
import assert from 'node:assert/strict';
import {buildGraph,buildGraphAsync,findRoute,routeProjections} from '../src/routes.mjs';
import {buildWalkNetwork} from '../src/walk-connections.mjs';
const data=()=>({nodes:Array.from({length:1200},(_,i)=>[i,i*.8,i%7,Math.floor(i/40)*3,{network:i%2?'local':'road',spaceId:'floor/'+i%7}]).concat([[1,99,99,99],[null,1,1,1]]),edges:Array.from({length:1199},(_,i)=>[i,i+1,i*.01+1,i%3===0,{record:'source/'+i,network:'road'}]).concat([[0,1199,8,'forward'],[1,1,5],[0,9000,2],[1,2,-1]]),snapRadius:75});
const serial=g=>({nodes:[...g.nodes],adjacency:[...g.adjacency],edges:g.edges,grid:[...g.edgeGrid].map(([key,set])=>[key,[...set].map(e=>e.id)]),snapRadius:g.snapRadius});

test('cooperative graph assembly preserves all graph, spatial-query and route semantics',async()=>{
 const source=data(),before=structuredClone(source),sync=buildGraph(source);let checkpoints=0,interleaved=0;
 const async=await buildGraphAsync(source,{checkpoint:async()=>{checkpoints++;if(checkpoints%4===0){await new Promise(resolve=>setImmediate(resolve));interleaved++;}}});
 assert.deepEqual(serial(async),serial(sync));assert.deepEqual(source,before);assert.ok(interleaved>=4);
 const a={x:10,y:4,z:1},b={x:900,y:3,z:80};assert.deepEqual(routeProjections(async,a),routeProjections(sync,a));assert.deepEqual(findRoute(async,a,b),findRoute(sync,a,b));
});

test('cooperative graph assembly stops at a cancellation checkpoint without changing input',async()=>{
 const source=data(),before=structuredClone(source);let checkpoints=0;
 await assert.rejects(buildGraphAsync(source,{checkpoint:()=>{if(++checkpoints===3)throw Error('replacement request');}}),/replacement request/);
 assert.equal(checkpoints,3);assert.deepEqual(source,before);
});
const connection={id:'door',spaceId:'public',kind:'public-path',owner:'tile',width:2,source:'fixture',points:[{x:1,y:0,z:0},{x:2,y:0,z:0},{x:3,y:0,z:0}]};

test('an obsolete environment stops after the first physical trace even before the work budget expires',async()=>{
 let current=true,calls=0;const roads=buildGraph({nodes:[],edges:[]});
 await assert.rejects(buildWalkNetwork(roads,[connection],{roadHeight:()=>0,standingAt:p=>({y:p.y}),budgetMs:60000,isCurrent:()=>current,trace:()=>{calls++;current=false;return{allowed:true};}}),/navigation-environment-changed/);
 assert.equal(calls,1);
});

test('an already obsolete build performs no surface or segment query',async()=>{
 let queries=0;await assert.rejects(buildWalkNetwork(buildGraph(data()),[connection],{isCurrent:()=>false,roadHeight:()=>{queries++;return 0;},standingAt:()=>{queries++;return{y:0};},trace:()=>{queries++;return{allowed:true};}}),/navigation-environment-changed/);assert.equal(queries,0);
});

test('both prioritized yield and timer compatibility recheck the environment before resuming',async()=>{
 const original=Object.getOwnPropertyDescriptor(globalThis,'scheduler');try{
  for(const native of[true,false]){
   let current=true,yields=0,calls=0;
   if(native)Object.defineProperty(globalThis,'scheduler',{configurable:true,value:{yield:async()=>{yields++;current=false;}}});else{delete globalThis.scheduler;setTimeout(()=>{current=false;},0);}
   await assert.rejects(buildWalkNetwork(buildGraph(data()),[connection],{budgetMs:1e-6,isCurrent:()=>current,roadHeight:()=>0,standingAt:p=>({y:p.y}),trace:()=>{calls++;return{allowed:true};}}),/navigation-environment-changed/);
   assert.equal(calls,0);if(native)assert.equal(yields,1);
  }
 }finally{delete globalThis.scheduler;if(original)Object.defineProperty(globalThis,'scheduler',original);}
});

test('a completed scheduled network retains direction, evidence, and finite compute/wait accounting',async()=>{
 const source={...connection,oneWay:true},result=await buildWalkNetwork(buildGraph({nodes:[],edges:[]}),[source],{roadHeight:()=>0,standingAt:p=>({y:p.y}),trace:(a,b)=>({allowed:true,last:{...b}}),budgetMs:.001});
 assert.ok(result.evidence.scheduling.computeMs>=0&&result.evidence.scheduling.yieldWaitMs>=0&&result.evidence.scheduling.maxSliceMs>=0);assert.ok(result.graph.edges.every(e=>!e.reverse));assert.equal(result.evidence.accepted.length,2);assert.equal(result.evidence.rejected.length,0);assert.equal(result.evidence.traceChecks.computed,2);
});


test('bounded boosted continuations allow an ordinary queued environment update to invalidate the build',async()=>{
 const descriptor=Object.getOwnPropertyDescriptor(globalThis,'scheduler');let current=true,yields=0,queries=0;
 try{Object.defineProperty(globalThis,'scheduler',{configurable:true,value:{yield:async()=>{yields++;}}});setTimeout(()=>{current=false;},0);
  await assert.rejects(buildWalkNetwork(buildGraph({nodes:Array.from({length:5000},(_,i)=>[i,i,0,0]),edges:[]}),[connection],{budgetMs:1e-6,isCurrent:()=>current,roadHeight:()=>0,standingAt:p=>({y:p.y}),trace:()=>{queries++;return{allowed:true};}}),/navigation-environment-changed/);
  assert.equal(yields,7);assert.equal(queries,0);
 }finally{delete globalThis.scheduler;if(descriptor)Object.defineProperty(globalThis,'scheduler',descriptor);}
});
