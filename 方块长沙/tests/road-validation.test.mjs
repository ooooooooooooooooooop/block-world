import test from 'node:test';
import assert from 'node:assert/strict';
import {buildGraph,findRoute,findRouteAsync} from '../src/routes.mjs';
import {findWalkRoute,traceLoadedWalk} from '../src/walk-connections.mjs';
import {environmentColliders,resolveEnvironmentObject} from '../src/environment-objects.mjs';
import {segmentHitsFurniture,hitsFurniture} from '../src/world.mjs';
import {ACTOR_BODY} from '../src/actor-motion.mjs';
const p=(x,z=0,y=0)=>({x,y,z}),roadGraph=(nodes,edges)=>buildGraph({nodes:nodes.map(([id,x,z,y=0])=>[id,x,y,z]),edges:edges.map(e=>[...e.slice(0,4),{network:'road'}]),snapRadius:.01});
const barrierTrace=(a,b)=>({allowed:!segmentHitsFurniture({furniture:[{x:5,z:0,halfX:.05,halfZ:1,minY:0,maxY:2}]},a,b,null,ACTOR_BODY),reason:'street-furniture'});

test('finished environment solids match component metres across types, scales and bearings',()=>{
 for(const kind of ['lamp','tree','bench','guidepost'])for(const scale of [.8,1.3])for(const yaw of [0,.7,2.1]){
  const object=resolveEnvironmentObject({id:'test:'+kind,kind,x:-3,z:2,y:20,scale,yaw}),solids=environmentColliders(object,{baseElevation:20});
  assert.ok(solids.length);for(const solid of solids){assert.equal(solid.halfAlong,solid.physicalSize[0]/2);assert.equal(solid.halfAcross,solid.physicalSize[2]/2);assert.ok(Math.abs(solid.maxY-solid.minY-solid.physicalSize[1])<1e-12);assert.equal(solid.bodyRadius,undefined);}
 }
});
test('actual Cai E source edge passes the 16cm lamp while walking through its pole remains blocked',()=>{
 const object=resolveEnvironmentObject({id:'wuyi-lamp:-2429.178262628612:553.7244792709288',kind:'lamp',x:-2429.178262628612,z:553.7244792709288,y:63.537856328158256}),furniture=environmentColliders(object,{baseElevation:object.y}),a=p(-2426.9643959529153,549.0590671771872,63.7881332058185),b=p(-2431.658433478953,555.1191990496261,63.653170099425985);
 assert.equal(segmentHitsFurniture({furniture},a,b,null,ACTOR_BODY),false);
 const previous=furniture.map(f=>({...f,halfAlong:f.halfAlong+.5,halfAcross:f.halfAcross+.5}));assert.equal(segmentHitsFurniture({furniture:previous},a,b,null,ACTOR_BODY),true);
 assert.equal(segmentHitsFurniture({furniture},p(object.x-1,object.z,object.y),p(object.x+1,object.z,object.y),null,ACTOR_BODY),true);
 assert.equal(hitsFurniture({furniture},object.x,object.z,object.y,ACTOR_BODY),true);
});
test('source traversal identity retains parallel edge direction and fractional cost',async()=>{
 const g=roadGraph([[1,0,0],[2,10,0]],[[1,2,8,true],[1,2,12,false]]),r=findRoute(g,p(2),p(8),{segmentAccept:(edge)=>edge.id!==0});
 assert.equal(r.reachable,true);assert.equal(r.segments.length,1);assert.equal(r.segments[0].edgeId,1);assert.ok(Math.abs(r.distance-7.2)<1e-8);assert.equal(r.segments[0].fromT,.2);assert.equal(r.segments[0].toT,.8);
 assert.deepEqual(await findRouteAsync(g,p(2),p(8)),findRoute(g,p(2),p(8)));
 const reverse=findRoute(g,p(8),p(2),{segmentAccept:e=>e.id!==1});assert.equal(reverse.reachable,false);
});
test('a real swept obstacle removes its candidate and replans over source edges',async()=>{
 const g=roadGraph([[1,0,0],[2,3,0],[3,7,0],[4,10,0],[5,3,3],[6,7,3]],[[1,2,3],[2,3,4],[3,4,3],[2,5,3],[5,6,4],[6,3,3]]),before=JSON.stringify(g.edges),cache=new Map();
 const r=await findWalkRoute(g,p(0),p(10),{trace:barrierTrace,cache,maxStartDistance:.01});assert.equal(r.reachable,true);assert.equal(r.physicalValidation.attempts,2);assert.ok(r.physicalValidation.rejected.length);assert.ok(r.points.some(p=>p.z===3));assert.ok(r.segments.every(s=>barrierTrace(s.from,s.to).allowed));assert.equal(r.distance,16);assert.equal(JSON.stringify(g.edges),before);
 const second=await findWalkRoute(g,p(0),p(10),{trace:()=>{throw new Error('same immutable query should use cached checks');},cache,maxStartDistance:.01});assert.equal(second.reachable,true);assert.equal(second.physicalValidation.computed,0);assert.ok(second.physicalValidation.reused>0);
});
test('blocked partial projections can use a source detour without discarding the valid end of that edge',async()=>{
 const g=roadGraph([[1,0,0],[2,10,0],[3,0,3],[4,10,3]],[[1,2,8],[1,3,3],[3,4,10],[4,2,3]]),r=await findWalkRoute(g,p(1),p(9),{trace:barrierTrace,maxStartDistance:.01});
 assert.equal(r.reachable,true);assert.ok(r.points.some(p=>p.z===3));assert.ok(r.segments.some(s=>s.edgeId===0&&s.fromT===1&&s.toT===.9));assert.ok(r.segments.every(s=>barrierTrace(s.from,s.to).allowed));assert.ok(Math.abs(r.distance-17.6)<1e-8);
});
test('physical blockage without a source alternative is explicitly unreachable',async()=>{
 const g=roadGraph([[1,0,0],[2,10,0]],[[1,2,10]]),r=await findWalkRoute(g,p(1),p(9),{trace:barrierTrace});assert.equal(r.reachable,false);assert.equal(r.points.length,0);assert.ok(r.physicalValidation.rejected.length);assert.ok(r.physicalValidation.attempts<6);
});
test('all loaded islands are checked and only absent chunks are deferred',()=>{
 const calls=[],trace=(a,b)=>{calls.push([a,b]);return{allowed:a.x<20,reason:'street-furniture'};},result=traceLoadedWalk(p(-5),p(35),{chunkSize:10,isLoaded:p=>p.x<10||p.x>=20,heightAt:()=>0,trace});
 assert.equal(result.allowed,false);assert.equal(calls.length,2);assert.equal(calls[0][0].x,-5);assert.ok(calls[0][1].x<10&&Math.abs(calls[0][1].x-10)<1e-5);assert.equal(calls[1][0].x,20);assert.equal(calls[1][1].x,35);assert.deepEqual(result.deferred,[{fromT:.375,toT:.625}]);
});
test('a loaded seam stays one physical trace and clipped road levels bind to actual support',()=>{
 const calls=[],trace=(a,b)=>{calls.push([a,b]);return{allowed:true};};traceLoadedWalk(p(-5),p(25),{chunkSize:10,isLoaded:()=>true,heightAt:()=>99,trace});assert.equal(calls.length,1);assert.deepEqual(calls[0],[p(-5),p(25)]);
 const second=[];traceLoadedWalk(p(-5,0,5),p(25,0,5),{chunkSize:10,isLoaded:p=>p.x>=0&&p.x<20,heightAt:()=>8,trace:(a,b)=>{second.push([a,b]);return{allowed:true};}});assert.deepEqual(second[0][0],p(0,0,8));assert.ok(second[0][1].x<20&&Math.abs(second[0][1].x-20)<1e-5);assert.equal(second[0][1].y,8);
});
test('half-open chunk ownership defers absent boundary points rather than rejecting a loaded road',()=>{
 const isLoaded=p=>p.x>=0&&p.x<10,trace=(a,b)=>({allowed:isLoaded(a)&&isLoaded(b),reason:'chunk-loading'}),options={chunkSize:10,isLoaded,heightAt:()=>0,trace};
 for(const [a,b]of [[p(2),p(18)],[p(18),p(2)],[p(2),p(10)]]){const result=traceLoadedWalk(a,b,options);assert.equal(result.allowed,true);assert.ok(result.deferred.length);assert.ok(result.checked.every(r=>isLoaded(r.from)&&isLoaded(r.to)));}
});
test('environment change cancels cooperative search and a new cache recomputes validity',async()=>{
 const g=roadGraph([[1,0,0],[2,10,0]],[[1,2,10]]);let current=true;
 await assert.rejects(findWalkRoute(g,p(1),p(9),{isCurrent:()=>current,trace:()=>{current=false;return{allowed:true};}}),/navigation-environment-changed/);
 const first=await findWalkRoute(g,p(1),p(9),{trace:()=>({allowed:true})}),next=await findWalkRoute(g,p(1),p(9),{trace:barrierTrace});assert.equal(first.reachable,true);assert.equal(next.reachable,false);assert.ok(next.physicalValidation.computed>0);
});
test('deferred validation preserves segment coordinates and fractional bounds',async()=>{
 const g=roadGraph([[1,0,0],[2,20,0]],[[1,2,20]]);
 const r=await findWalkRoute(g,p(2),p(18),{trace:(a,b)=>traceLoadedWalk(a,b,{chunkSize:10,isLoaded:pt=>pt.x<10,heightAt:()=>0,trace:()=>({allowed:true})})});
 assert.equal(r.reachable,true);assert.equal(r.physicalValidation.deferred.length,1);
 const [entry]=r.physicalValidation.deferred;
 assert.deepEqual(entry.from,p(2));assert.deepEqual(entry.to,p(18));
 assert.equal(entry.fromT,.1);assert.equal(entry.toT,.9);assert.ok(entry.ranges.length>0);
});
