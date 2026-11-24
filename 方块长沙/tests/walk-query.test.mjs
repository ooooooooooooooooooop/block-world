import test from 'node:test';
import assert from 'node:assert/strict';
import {createWalkQuery,traceWalk} from '../src/walk-trace.mjs';
import {hitsBuilding,hitsFurniture,segmentHitsFurniture} from '../src/world.mjs';
import {ACTOR_BODY} from '../src/actor-motion.mjs';

test('standing reference heights and resolved occupancy heights remain separate exact inputs, including missing floors',()=>{
 let surfaces=0,occupancies=0;
 const q=createWalkQuery({surfaceAt:(x,z,y)=>{surfaces++;return x<0?null:(y??0)<2?0:4;},occupancyAt:(x,z,y)=>{occupancies++;return y===0?{code:'low-wall'}:null;}});
 assert.equal(q.surfaceAt(1,0,0),0);assert.equal(q.surfaceAt(1,0,4),4);assert.equal(q.surfaceAt(1,0,null),0);
 assert.equal(q.surfaceAt(1,0,0),0);assert.equal(q.surfaceAt(1+1e-10,0,0),0);assert.equal(surfaces,4,'nearly coincident coordinates are not rounded');
 assert.equal(q.surfaceAt(-1,0,0),null);assert.equal(q.surfaceAt(-1,0,0),null);assert.equal(surfaces,5,'missing support is an explicitly cached value');
 assert.equal(q.occupancyAt(1,0,0).code,'low-wall');assert.equal(q.occupancyAt(1,0,4),null);assert.equal(q.occupancyAt(1,0,4),null);assert.equal(occupancies,2);
 assert.equal(q.evidence().surface.reused,2);assert.equal(q.evidence().occupancy.reused,1);q.dispose();assert.deepEqual(q.evidence().retained,{surface:0,occupancy:0});
});

test('bounded caches evict their own oldest entries without changing query results',()=>{
 const calls=[];const q=createWalkQuery({surfaceAt:(x,z,y)=>(calls.push(x),y+x),occupancyAt:()=>null,maxEntries:2});
 for(const x of[1,2,1,3,1])assert.equal(q.surfaceAt(x,0,5),5+x);
 assert.deepEqual(calls,[1,2,3,1]);assert.equal(q.evidence().surface.evicted,2);assert.equal(q.evidence().surface.reused,1);
 for(let x=0;x<9;x++)q.occupancyAt(x,0,0);assert.deepEqual(q.evidence().retained,{surface:2,occupancy:2});q.dispose();
});

test('changed environments and disposal reject cached hits; resolver failures do not populate a cache',()=>{
 let current=true,attempts=0;const q=createWalkQuery({surfaceAt:()=>{if(++attempts===1)throw Error('source unavailable');return 2;},occupancyAt:()=>null,isCurrent:()=>current});
 assert.throws(()=>q.surfaceAt(0,0,2),/source unavailable/);assert.equal(q.evidence().retained.surface,0);assert.equal(q.surfaceAt(0,0,2),2);q.occupancyAt(0,0,2);
 current=false;assert.throws(()=>q.surfaceAt(0,0,2),/navigation-environment-changed/);assert.throws(()=>q.occupancyAt(0,0,2),/navigation-environment-changed/);
 q.dispose();current=true;assert.throws(()=>q.surfaceAt(0,0,2),/walking-query-disposed/);assert.throws(()=>q.occupancyAt(0,0,2),/walking-query-disposed/);
 const changed=createWalkQuery({surfaceAt:()=>{current=false;return 8;},occupancyAt:()=>null,isCurrent:()=>current});assert.throws(()=>changed.surfaceAt(0,0,2),/navigation-environment-changed/);assert.equal(changed.evidence().retained.surface,0);changed.dispose();
 const fresh=createWalkQuery({surfaceAt:()=>8,occupancyAt:()=>({code:'new-wall'})});assert.equal(fresh.surfaceAt(0,0,2),8);assert.equal(fresh.occupancyAt(0,0,8).code,'new-wall');fresh.dispose();
});

test('query sharing retains actual directional steps, thin swept barriers and stacked building occupancy',()=>{
 const entry={furniture:[{x:2.071,z:0,halfX:.005,halfZ:1,minY:0,maxY:1,kind:'guard'}]},building={polygon:[[4,-2],[7,-2],[7,2],[4,2]],minY:4,maxY:8};
 const floor=(x,z,reference)=>x>8?null:reference>3?4:x>0? .6:0;
 const occupancy=(x,z,y)=>hitsFurniture(entry,x,z,y,ACTOR_BODY)?{code:'furniture'}:hitsBuilding(building,x,z,y,ACTOR_BODY)?{code:'building'}:null;
 const q=createWalkQuery({surfaceAt:floor,occupancyAt:occupancy}),run=(a,b,cached)=>traceWalk(a,b,{probeStep:(from,to)=>{
  const y=cached?q.surfaceAt(to.x,to.z,from.y):floor(to.x,to.z,from.y);
  if(y==null)return {blocked:true,reason:'missing-support'};
  if(y-from.y>.5)return{y,blocked:true,reason:'steep-step'};
  const issue=cached?q.occupancyAt(to.x,to.z,y):occupancy(to.x,to.z,y);
  return {y,blocked:!!issue||segmentHitsFurniture(entry,from,{...to,y},(x,z)=>cached?q.surfaceAt(x,z,from.y):floor(x,z,from.y),ACTOR_BODY),reason:issue?.code??'swept-barrier'};
 }});
 const pairs=[[{x:-1,z:0,y:0},{x:1,z:0,y:.6}],[{x:1,z:0,y:.6},{x:-1,z:0,y:0}],[{x:1,z:0,y:.6},{x:3,z:0,y:.6}],[{x:3,z:0,y:4},{x:1,z:0,y:4}],[{x:3,z:0,y:4},{x:6,z:0,y:4}],[{x:3,z:0,y:.6},{x:6,z:0,y:.6}],[{x:7,z:0,y:.6},{x:9,z:0,y:.6}]];
 for(let repeat=0;repeat<2;repeat++)for(const[a,b]of pairs)assert.deepEqual(run(a,b,true),run(a,b,false));
 assert.equal(run(...pairs[0],true).reason,'steep-step');assert.equal(run(...pairs[1],true).allowed,true);
 assert.equal(run(...pairs[2],true).allowed,false);assert.equal(run(...pairs[3],true).allowed,true);assert.equal(run(...pairs[4],true).allowed,false);assert.equal(run(...pairs[5],true).allowed,true);
 assert.ok(q.evidence().surface.reused>0);assert.ok(q.evidence().occupancy.reused>0);q.dispose();
});

test('query capacity and finite coordinates fail explicitly before entering caches',()=>{
 const callbacks={surfaceAt:()=>0,occupancyAt:()=>null};for(const maxEntries of[0,-1,1.1,Infinity])assert.throws(()=>createWalkQuery({...callbacks,maxEntries}),/capacity/);
 assert.throws(()=>createWalkQuery({surfaceAt:()=>0}),/resolvers/);const q=createWalkQuery(callbacks);
 for(const args of[[NaN,0,0],[0,Infinity,0],[0,0,NaN],[0,0,Infinity]])assert.throws(()=>q.surfaceAt(...args),/position/);
 assert.deepEqual(q.evidence().retained,{surface:0,occupancy:0});q.dispose();
});
