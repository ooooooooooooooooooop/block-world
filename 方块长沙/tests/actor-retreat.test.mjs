import test from 'node:test';
import assert from 'node:assert/strict';
import {planActorRetreat,sweepActors,ACTOR_BODY} from '../src/actor-motion.mjs';
const start={x:0,y:0,z:0},target={x:6,y:0,z:0},npc={id:'incoming',x:ACTOR_BODY.radius*2+ACTOR_BODY.gap+.002,y:0,z:0,vx:0,vz:0};
const narrow=(a,b)=>({allowed:Math.abs(b.z)<.3,last:{...b,y:a.y}});
test('an automatic walker yields by retreating on real support without moving an oncoming person',()=>{
 const snapshot=structuredClone(npc),plan=planActorRetreat(start,target,[npc],{speed:8,trace:narrow});
 assert.ok(plan);assert.equal(plan.type,'yield');assert.equal(plan.actorId,'incoming');assert.ok(plan.points[0].x<0);assert.equal(sweepActors(start,plan.points[0],[npc]),null);assert.deepEqual(npc,snapshot);
});
test('no retreat is invented through a wall, hole, other floor or without a person',()=>{
 assert.equal(planActorRetreat(start,target,[npc],{speed:8,trace:()=>({allowed:false})}),null);
 assert.equal(planActorRetreat(start,target,[{...npc,y:5}],{speed:8,trace:narrow}),null);
 assert.equal(planActorRetreat(start,target,[],{speed:8,trace:narrow}),null);
});
