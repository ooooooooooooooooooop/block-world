import test from 'node:test';
import assert from 'node:assert/strict';
import {createPlanarIndex,furnitureBounds} from '../src/planar-index.mjs';
import {hitsBuilding,hitsFurniture,segmentHitsFurniture} from '../src/world.mjs';
import {ACTOR_BODY} from '../src/actor-motion.mjs';
import {buildGraph} from '../src/routes.mjs';
import {buildWalkNetwork,findWalkRoute} from '../src/walk-connections.mjs';

test('shared index excludes same-cell non-overlaps while retaining edge contacts and tolerance',()=>{
 const items=[{minX:0,maxX:1,minZ:0,maxZ:1},{minX:7,maxX:8,minZ:7,maxZ:8},{minX:-17,maxX:-16,minZ:0,maxZ:1}];const index=createPlanarIndex(items,x=>x);
 assert.deepEqual(index.query(.5,.5),[items[0]]);assert.deepEqual(index.query(1,1,7,7),items.slice(0,2));assert.deepEqual(index.query(1+5e-8,0),[items[0]]);assert.deepEqual(index.query(-16,0),[items[2]]);
 items.push({minX:2,maxX:3,minZ:0,maxZ:1});assert.equal(index.isCurrent(items),false);
});
test('indexed full-body stand and sweep match the unfiltered authority on dense mixed boundaries',()=>{
 const furniture=Array.from({length:81},(_,i)=>{const x=(i%9)*1.7,z=Math.floor(i/9)*1.9;return i%3===0?{x,z,radius:.23,minY:i%4,maxY:i%4+1.3}:i%3===1?{x,z,halfX:.3,halfZ:.5,minY:0,maxY:3}:{x,z,halfAlong:.7,halfAcross:.08,alongX:Math.cos(.7),alongZ:Math.sin(.7),minY:0,maxY:2.8};}),plain={furniture},indexed={furniture,furnitureIndex:createPlanarIndex(furniture,furnitureBounds)};
 for(let iz=-2;iz<26;iz++)for(let ix=-2;ix<25;ix++){const x=ix*.6,z=iz*.7,y=(ix+iz+8)%4;assert.equal(hitsFurniture(indexed,x,z,y,ACTOR_BODY),hitsFurniture(plain,x,z,y,ACTOR_BODY),`stand ${x}/${y}/${z}`);const a={x,y,z},b={x:x+.83,y:y+.11,z:z+.22};assert.equal(segmentHitsFurniture(indexed,a,b,null,ACTOR_BODY),segmentHitsFurniture(plain,a,b,null,ACTOR_BODY),`sweep ${x}/${y}/${z}`);}
});
test('irrelevant vertical storeys do not inspect outlines; real head clearance remains authoritative',()=>{
 const high={minY:10,maxY:20,get polygon(){throw Error('unrelated storey outline read');}};assert.equal(hitsBuilding(high,0,0,0,ACTOR_BODY),false);
 const lower={minY:0,maxY:2,get polygon(){throw Error('departed lower storey outline read');}};assert.equal(hitsBuilding(lower,0,0,2,ACTOR_BODY),false);
 const ceiling={minY:1.95,maxY:2.2,polygon:[[-1,-1],[1,-1],[1,1],[-1,1]]};assert.equal(hitsBuilding(ceiling,0,0,0,ACTOR_BODY),true);assert.equal(hitsBuilding({...ceiling,minY:1.96},0,0,0,ACTOR_BODY),false);
});
const record=(id,points,extra={})=>({id,spaceId:'space',kind:'public-path',width:2,source:'fixture',points,...extra});
test('per-build physical cache reuses duplicate segments and road prechecks without conflating direction or height',async()=>{
 const roads=buildGraph({nodes:[[1,0,0,0],[2,100,0,0]],edges:[[1,2,100,false]]}),a={x:10,y:0,z:1,roadAccess:true},b={x:20,y:0,z:1,roadAccess:true},seen=new Map();
 const trace=(a,b)=>{const key=JSON.stringify([a.x,a.y,a.z,b.x,b.y,b.z]);seen.set(key,(seen.get(key)??0)+1);return{allowed:true,last:{...b},steps:1};};
 const first=await buildWalkNetwork(roads,[record('a',[a,b]),record('b',[a,b]),record('upper',[{x:10,y:4,z:1},{x:20,y:4,z:1}])],{trace,standingAt:p=>({y:p.y}),roadHeight:()=>0});
 assert.ok(first.evidence.traceChecks.reused>=4);assert.ok(first.evidence.standingChecks.reused>=2);assert.ok([...seen.values()].every(n=>n===1));assert.ok(seen.has(JSON.stringify([10,0,1,20,0,1]))&&seen.has(JSON.stringify([20,0,1,10,0,1]))&&seen.has(JSON.stringify([10,4,1,20,4,1])));
 const second=await buildWalkNetwork(roads,[record('a',[a,b])],{trace:()=>({allowed:false,reason:'new-wall'}),standingAt:p=>({y:p.y}),roadHeight:()=>0});assert.equal(second.evidence.accepted.length,0);assert.ok(second.evidence.rejected.some(r=>r.reason==='new-wall'));
});
test('a changed loaded environment still invalidates an in-progress build',async()=>{
 const roads=buildGraph({nodes:[],edges:[]});let current=true;const records=[record('a',[{x:0,y:0,z:0},{x:1,y:0,z:0}])];await assert.rejects(buildWalkNetwork(roads,records,{standingAt:p=>({y:p.y}),roadHeight:()=>0,isCurrent:()=>current,trace:(a,b)=>{current=false;const until=performance.now()+35;while(performance.now()<until){}return{allowed:true};}}),/navigation-environment-changed/);
});
test('source-backed deck contact retains provenance and cannot bypass physical route validation',async()=>{
 const roads=buildGraph({nodes:[[1,0,10,0],[2,2.5,10,0]],edges:[[1,2,2.5,false,{network:'road',sourceBinding:'documented-deck',physicalValidation:'required-at-runtime'}]]});
 const result=await buildWalkNetwork(roads,[],{trace:()=>({allowed:true}),standingAt:p=>({y:p.y}),roadHeight:n=>n.y});
 assert.equal(result.graph.edges[0].sourceBinding,'documented-deck');assert.equal(result.graph.edges[0].physicalValidation,'required-at-runtime');
 let checkedBinding=null;const blocked=await findWalkRoute(result.graph,{x:0,y:10,z:0},{x:2.5,y:10,z:0},{trace:(a,b,segment)=>{checkedBinding=segment;return{allowed:false,reason:'missing-support'};}});
 assert.equal(checkedBinding.sourceBinding,'documented-deck');assert.equal(checkedBinding.physicalValidation,'required-at-runtime');assert.equal(blocked.reachable,false);assert.ok(blocked.physicalValidation.rejected.some(r=>r.reason==='missing-support'));
});
