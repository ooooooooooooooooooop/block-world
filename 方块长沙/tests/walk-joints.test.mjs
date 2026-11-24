import test from 'node:test';import assert from 'node:assert/strict';
import {buildGraph,findRoute} from '../src/routes.mjs';import {registerWalkConnection,buildWalkNetwork} from '../src/walk-connections.mjs';import {traceWalk} from '../src/walk-trace.mjs';import {segmentHitsFurniture} from '../src/world.mjs';import {ACTOR_BODY} from '../src/actor-motion.mjs';
const p=(x,z,y=0)=>({x,y,z}),record=(id,points,extra={})=>({id,spaceId:'public',kind:'public-path',width:2,source:'fixture surveyed assembly',points,...extra}),join=(id,targetRecord,pointIndex=0,extra={})=>({id,targetRecord,pointIndex,maxDistance:20,...extra});
const physics=({floor=(_,__,ref)=>ref,barrier=null}={})=>(a,b)=>traceWalk(a,b,{probeStep:(from,to)=>{const y=floor(to.x,to.z,from.y);return{y,blocked:barrier&&segmentHitsFurniture({furniture:[barrier]},from,{...to,y},null,ACTOR_BODY),reason:'street-furniture'};}});
const network=(records,options={})=>buildWalkNetwork(buildGraph({nodes:[],edges:[]}),records,{standingAt:p=>({y:p.y}),roadHeight:()=>null,trace:physics(),joinRadius:0,...options}),route=(graph,a,b)=>findRoute(graph,a,b,{maxStartDistance:.05,maxStartVertical:.2,maxTargetVertical:.2,targetRadius:.05});
test('a declared doorway survives an existing long route through other floors or spaces',async()=>{
 const a=record('foyer',[p(0,0),p(-10,0),p(-10,10),p(10,10),p(10,0)]),b=record('court',[p(1,0),p(10,0)]),before=await network([a,b]),after=await network([{...a,joins:[join('door','court')]},b]);
 assert.equal(route(before.graph,p(0,0),p(1,0)).distance,59);const r=route(after.graph,p(0,0),p(1,0));assert.equal(r.distance,1);assert.equal(after.evidence.joints[0].status,'accepted');assert.ok(r.segments.some(s=>after.graph.edges[s.edgeId].joint==='door'));
});
test('a T joint creates a shared target-segment node with actual distances and source identity',async()=>{
 const a=record('entrance',[p(5,-3),p(5,-1)],{joins:[join('T','corridor',1)]}),b=record('corridor',[p(0,0),p(10,0)]),original=structuredClone([a,b]),n=await network([a,b]),r=route(n.graph,p(5,-2),p(9,0));
 assert.equal(r.reachable,true);assert.equal(r.distance,6);assert.ok(r.points.some(q=>q.x===5&&q.z===0));const target=n.graph.edges.filter(e=>e.record==='corridor'&&e.kind==='public-path');assert.equal(target.length,2);assert.equal(target.reduce((s,e)=>s+e.distance,0),10);assert.deepEqual([a,b],original);assert.equal(n.evidence.joints[0].targetT,.5);
});
test('two declared ports at the same target station share one stable split',async()=>{
 const a=record('south',[p(5,-2),p(5,-1)],{joins:[join('south-door','corridor',1)]}),b=record('north',[p(5,2),p(5,1)],{joins:[join('north-door','corridor',1)]}),target=record('corridor',[p(0,0),p(10,0)]),n=await network([a,b,target]);
 assert.ok(n.evidence.joints.every(j=>j.status==='accepted'));assert.equal([...n.graph.nodes.values()].filter(p=>p.x===5&&p.z===0).length,1);assert.equal(n.graph.edges.filter(e=>e.record==='corridor').length,2);assert.equal(route(n.graph,p(5,-1),p(5,1)).distance,2);
});
test('a real closed wall rejects the declaration instead of inferring another crossing',async()=>{
 const a=record('entrance',[p(0,-3),p(0,-2)],{joins:[join('closed-door','corridor',1)]}),b=record('corridor',[p(-5,0),p(5,0)]),n=await network([a,b],{joinRadius:24,trace:physics({barrier:{x:0,z:-1,halfX:20,halfZ:.05,minY:0,maxY:3}})});
 assert.equal(n.evidence.joints[0].status,'rejected');assert.equal(n.evidence.joints[0].reason,'street-furniture');assert.equal(route(n.graph,p(0,-2),p(0,0)).reachable,false);assert.ok(!n.graph.edges.some(e=>e.joint==='closed-door'));
});
test('split target direction and one-way doorway direction survive automatic contact inference',async()=>{
 const a=record('entrance',[p(5,-3),p(5,-1)],{joins:[join('entry-only','corridor',1,{oneWay:true})]}),b=record('corridor',[p(0,0),p(10,0)],{oneWay:true}),n=await network([a,b],{joinRadius:24});
 assert.equal(route(n.graph,p(5,-2),p(9,0)).reachable,true);assert.equal(route(n.graph,p(5,-2),p(1,0)).reachable,false);assert.equal(route(n.graph,p(9,0),p(5,-2)).reachable,false);assert.ok(n.graph.edges.filter(e=>e.record==='corridor').every(e=>!e.reverse));
});
test('matching XZ and a declared relation still require the real standing floor',async()=>{
 const a=record('lower',[p(0,-3),p(0,-2)],{joins:[join('false-lift','upper',1)]}),b=record('upper',[p(-5,0,6),p(5,0,6)]),n=await network([a,b]);assert.equal(n.evidence.joints[0].status,'rejected');assert.equal(n.evidence.joints[0].reason,'different-standing-level');assert.equal(route(n.graph,p(0,-2),p(0,0,6)).reachable,false);
});
test('orientation, level updates and actual target owner lifetime rebuild the same declaration',async()=>{
 for(const angle of [0,.7,Math.PI/2])for(const y of [0,3.2]){
  const transform=q=>p(-1024+q.x*Math.cos(angle)-q.z*Math.sin(angle),17+q.x*Math.sin(angle)+q.z*Math.cos(angle),y),a=record('foyer',[p(5,-3),p(5,-1)].map(transform),{owner:'A',joins:[join('door','corridor',1,{targetOwner:'B'})]}),b=record('corridor',[p(0,0),p(10,0)].map(transform),{owner:'B'}),first=await network([a,b]),missing=await network([a]),rebuilt=await network([a,b]),expected=transform(p(5,0));
  assert.equal(first.evidence.joints[0].status,'accepted');assert.equal(missing.evidence.joints[0].reason,'missing-joint-target');assert.deepEqual(rebuilt.evidence.joints,first.evidence.joints);assert.ok(Math.hypot(first.evidence.joints[0].targetPoint.x-expected.x,first.evidence.joints[0].targetPoint.z-expected.z)<1e-7);assert.equal(first.evidence.joints[0].targetPoint.y,y);
 }
});
test('joint definitions are owned copies and missing or ambiguous target identities are explicit',async()=>{
 const a=record('foyer',[p(0,-3),p(0,-2)],{joins:[join('door','corridor',1)]}),entry={key:'A'},saved=registerWalkConnection(entry,a);a.joins[0].maxDistance=2;assert.equal(saved.joins[0].maxDistance,20);
 for(const change of [j=>j.pointIndex=5,j=>j.maxDistance=-1,j=>j.targetRecord='',j=>j.oneWay='yes']){const r=structuredClone(a);change(r.joins[0]);assert.throws(()=>registerWalkConnection({key:'A'},r),TypeError);}
 const b=record('corridor',[p(-5,0),p(5,0)],{owner:'B'}),c={...b,owner:'C'},ambiguous=await network([saved,b,c]);assert.equal(ambiguous.evidence.joints[0].reason,'ambiguous-joint-target');const explicit=await network([{...saved,joins:[{...saved.joins[0],targetOwner:'B'}]},b,c]);assert.equal(explicit.evidence.joints[0].status,'accepted');const privateTarget=await network([saved,{...b,spaceId:'private'}]);assert.equal(privateTarget.evidence.joints[0].reason,'missing-joint-target');
});
