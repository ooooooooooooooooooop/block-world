import test from 'node:test';
import assert from 'node:assert/strict';
import {createDestinationReadiness} from '../src/destination-readiness.mjs';

test('destination owners and their real approach dependencies remain pinned through planning',async()=>{
 const order=[];let gate;
 gate=createDestinationReadiness({limit:4,initialKeys:()=>['player','model','model'],dependentKeys:()=>['model','street'],load:async k=>{assert.ok(gate.isPinned(k));order.push(k);return {};},evict:()=>order.push('released')});
 const result=await gate.run({},async()=>{assert.ok(['player','model','street'].every(gate.isPinned));order.push('physical-fit');return {role:'entrance'};});
 assert.deepEqual(result,{role:'entrance'});assert.deepEqual(order,['player','model','street','physical-fit','released']);assert.equal(gate.isPinned('model'),false);
});
test('failed loading never proceeds to representative-based planning and releases pins',async()=>{
 let called=false,evicted=0;const gate=createDestinationReadiness({limit:2,initialKeys:()=>['target'],dependentKeys:()=>[],load:async()=>null,evict:()=>evicted++});
 await assert.rejects(gate.run({},()=>{called=true;}),/destination-unavailable/);assert.equal(called,false);assert.equal(evicted,1);assert.equal(gate.isPinned('target'),false);
});
test('cancelled requests release only their own reference to a shared target',async()=>{
 let current=true,release;const waiting=new Promise(r=>release=r);let loads=0;
 const gate=createDestinationReadiness({limit:2,initialKeys:()=>['target'],dependentKeys:()=>[],load:async()=>{if(++loads===1)await waiting;return{};},evict:()=>{}});
 const first=gate.run({},()=>assert.fail('cancelled'),{isCurrent:()=>current});
 const second=gate.run({},async()=>{current=false;release();await assert.rejects(first,/navigation-cancelled/);assert.ok(gate.isPinned('target'));return true;});
 assert.equal(await second,true);assert.equal(gate.isPinned('target'),false);
});
test('destination dependencies respect the cache budget and release on planner errors',async()=>{
 let fits=0;const gate=createDestinationReadiness({limit:2,initialKeys:()=>['player','target'],dependentKeys:()=>['street'],load:async()=>({}),evict:()=>{}});
 await assert.rejects(gate.run({},()=>fits++),/navigation-chunk-budget/);assert.equal(fits,0);assert.equal(gate.isPinned('player'),false);
 const second=createDestinationReadiness({limit:2,initialKeys:()=>['target'],dependentKeys:()=>[],load:async()=>({}),evict:()=>{}});
 await assert.rejects(second.run({},()=>{throw Error('physical-fit-failed');}),/physical-fit-failed/);assert.equal(second.isPinned('target'),false);
});
test('best-effort route retention caps at remaining cache budget instead of failing',async()=>{
 const loaded=[];const gate=createDestinationReadiness({limit:3,initialKeys:()=>['player'],dependentKeys:()=>['target'],load:async k=>{loaded.push(k);return{};},evict:()=>{}});
 const counts=await gate.run({},async retain=>[await retain(['mid-1','mid-2','mid-3'],{fitBudget:true}),await retain(['mid-2','mid-3'],{fitBudget:true})]);
 assert.deepEqual(counts,[1,0]);assert.deepEqual(loaded,['player','target','mid-1']);assert.equal(gate.isPinned('mid-1'),false);
});
