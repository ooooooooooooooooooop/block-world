import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildGraph,findRoute} from '../src/routes.mjs';
import {registerWalkConnection,buildWalkNetwork,fitWalkConnection,executionWalkPath,clipGroundWalkPath,publicApproachSupport} from '../src/walk-connections.mjs';
import {regionClearance} from '../src/space-boundaries.mjs';
import {createWalkCorridor} from '../src/walk-corridors.mjs';
import {traceWalk} from '../src/walk-trace.mjs';
import {segmentHitsFurniture,routeTargetVerticalLimit} from '../src/world.mjs';
import * as T from 'three';
import {createCirculation,renderCirculation,stairElevation} from '../src/circulation.mjs';
import {IFS_CIRCULATION} from '../src/wuyi-circulation-plan.mjs';
import {IFS_LEVELS} from '../src/wuyi-levels.mjs';
import {createWalkSurfaceIndex,walkSurfaceAt} from '../src/walk-spaces.mjs';
import {ACTOR_BODY} from '../src/actor-motion.mjs';

const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);

test('unsupported terminal intent binds into its own supported corridor without changing source knots',()=>{
 for(const angle of[0,.71,Math.PI/2]){
  const centre={x:-6650,z:1778},point=(x,z=0)=>({x:centre.x+x*Math.cos(angle)-z*Math.sin(angle),z:centre.z+x*Math.sin(angle)+z*Math.cos(angle),y:96,level:'public-floor'}),along=q=>(q.x-centre.x)*Math.cos(angle)+(q.z-centre.z)*Math.sin(angle),across=q=>-(q.x-centre.x)*Math.sin(angle)+(q.z-centre.z)*Math.cos(angle),
   raw={id:'platform',spaceId:'open-pavilion',kind:'public-floor-path',width:2.4,source:'platform fixture',points:[{...point(-2),sourcePointId:'west'},{...point(3.4),sourcePointId:'east'}]},before=structuredClone(raw),fits=q=>along(q)<=3.65-ACTOR_BODY.radius-ACTOR_BODY.gap/2&&Math.abs(across(q))<.7,
   corridor=createWalkCorridor({id:raw.id,width:raw.width,points:raw.points},{fits}),bound=fitWalkConnection(raw,{corridor,standingAt:q=>fits(q)?{y:96}:null});
  assert.equal(bound.layoutStatus,'fitted');assert.ok(fits(bound.points.at(-1)));assert.ok(Math.hypot(bound.points.at(-1).x-raw.points.at(-1).x,bound.points.at(-1).z-raw.points.at(-1).z)<=ACTOR_BODY.radius+ACTOR_BODY.gap+.001);assert.equal(bound.points.at(-1).sourcePointId,'east');assert.deepEqual(bound.sourcePoints,before.points);assert.deepEqual(raw,before);assert.ok(bound.pointBindings.some(p=>p.longitudinalOffset<0));
 }
});

test('terminal binding cannot skip an unsupported internal knot or borrow a different standing level',()=>{
 const raw={id:'interrupted',spaceId:'public',kind:'public-floor-path',width:2,source:'fixture',points:[{x:0,y:4,z:0,level:'L2'},{x:5,y:4,z:0,level:'L2'},{x:10,y:4,z:0,level:'L2'}]},fits=q=>q.x<4||q.x>6,corridor=createWalkCorridor({id:raw.id,width:raw.width,points:raw.points},{fits});
 assert.equal(fitWalkConnection(raw,{corridor,standingAt:q=>fits(q)?{y:4}:null}).layoutStatus,'blocked');
 const wrong=createWalkCorridor({id:'wrong',width:2,points:[raw.points[0],raw.points[2]]},{fits:()=>true});assert.equal(fitWalkConnection({...raw,points:[raw.points[0],raw.points[2]]},{corridor:wrong,standingAt:()=>({y:0})}).layoutStatus,'blocked');
});

test('ground path clipping preserves exact owner seams and samples the clipped source positions',()=>{
 const points=[{x:-2,z:1},{x:2,z:3}],height=(x,z)=>10+x*.5+z*.25,a=clipGroundWalkPath(points,{minX:-2,maxX:0,minZ:0,maxZ:4},height),b=clipGroundWalkPath(points,{minX:0,maxX:2,minZ:0,maxZ:4},height);
 assert.equal(a.length,1);assert.equal(b.length,1);assert.deepEqual(a[0].at(-1),b[0][0]);near(a[0].at(-1).x,0);near(a[0].at(-1).z,2);near(a[0].at(-1).y,10.5);assert.deepEqual(points,[{x:-2,z:1},{x:2,z:3}]);
 assert.throws(()=>clipGroundWalkPath(points,{minX:-2,maxX:2,minZ:0,maxZ:4},()=>null),/finite support/);
});

test('a ground path that leaves and re-enters an owner keeps two runs instead of a synthetic chord',()=>{
 const points=[{x:-1,z:.25},{x:.5,z:.25},{x:2,z:.25},{x:2,z:.75},{x:.5,z:.75},{x:-1,z:.75}],parts=clipGroundWalkPath(points,{minX:0,maxX:1,minZ:0,maxZ:1},()=>3);
 assert.equal(parts.length,2);assert.ok(parts[0].every(p=>p.z===.25));assert.ok(parts[1].every(p=>p.z===.75));near(parts[0].at(-1).x,1);near(parts[1][0].x,1);
});
const record=(id,points)=>({id,spaceId:'fixture:'+id,kind:'public-path',width:2,source:'fixture source plan',points:points.map(p=>({...p,roadAccess:true}))});

test('plan clearance respects holes, concave edges and rotated world metres',()=>{
 const host={polygon:[[0,0],[10,0],[10,10],[0,10]],holes:[[[3,3],[7,3],[7,7],[3,7]]]};
 near(regionClearance(host,-1,5),1);near(regionClearance(host,1,5),-1);near(regionClearance(host,5,5),2);
 for(const angle of[0,.71,Math.PI/2]){const at=([x,z])=>[-2800+x*Math.cos(angle)-z*Math.sin(angle),400+x*Math.sin(angle)+z*Math.cos(angle)],r={polygon:host.polygon.map(at),holes:host.holes.map(h=>h.map(at))};for(const p of[[-1,5],[1,5],[5,5]])near(regionClearance(r,...at(p)),regionClearance(host,...p));}
});

test('a public approach uses actual exterior ground but cannot borrow private or foreign-level support inside its host',()=>{
 const c={supportDomain:{kind:'indoor-outdoor',level:'L1',host:{polygon:[[0,0],[10,0],[10,10],[0,10]]}}},query=(p,owned=false)=>publicApproachSupport(c,p,{standingAt:q=>({y:q.x<0?3.5:4}),floorFits:(q,radius,level)=>owned&&q.y===4&&level==='L1'&&radius===ACTOR_BODY.radius+ACTOR_BODY.gap/2});
 near(query({x:-1,y:4,z:5}).y,3.5);assert.equal(query({x:-1,y:4,z:5,supportRole:'indoor'}),null,'an indoor source contact cannot migrate onto exterior ground');assert.equal(query({x:-.2,y:4,z:5}),null,'a half-body may not hang over private host space');assert.equal(query({x:1,y:4,z:5}),null);assert.equal(query({x:1,y:12,z:5}),null,'unrelated support never satisfies the requested source floor');near(query({x:1,y:4,z:5},true).y,4);assert.equal(publicApproachSupport(c,{x:-1,y:4,z:5},{standingAt:()=>null,floorFits:()=>true}),null);assert.throws(()=>publicApproachSupport({supportDomain:{kind:'unknown'}},{x:0,y:0,z:0},{standingAt:()=>({y:0}),floorFits:()=>true}),/domain/);
});

test('navigation standing caches retain each source support domain at coincident XYZ',async()=>{
 const points=[{x:-4,y:0,z:0},{x:-2,y:0,z:0}],a=record('ordinary',points),b={...record('constrained',points),supportDomain:{kind:'indoor-outdoor',level:'L1',host:{polygon:[[-5,-5],[5,-5],[5,5],[-5,5]]}}},seen=[];
 const n=await buildWalkNetwork(buildGraph({nodes:[],edges:[]}),[a,b],{standingAt:(p,c)=>{seen.push(c.id);return c.id==='ordinary'?{y:0}:null;},trace:(a,b)=>({allowed:true,last:b}),roadHeight:()=>null,joinRadius:0});assert.ok(seen.includes('ordinary')&&seen.includes('constrained'));assert.ok(n.evidence.rejected.some(r=>r.record==='constrained'&&r.reason==='endpoint-missing-or-wrong-level'));assert.equal(n.evidence.accepted.filter(r=>r.record==='constrained').length,0);
});

test('declared contacts resolve a source identity after an executable path gains bend knots',async()=>{
 const target={...record('bent',[{x:0,y:0,z:0},{x:0,y:0,z:2},{x:1,y:0,z:3},{x:0,y:0,z:5}]),spaceId:'room'};target.points[0].sourcePointId='source-a';target.points.at(-1).sourcePointId='source-b';
 const approach={...record('arrival',[{x:-2,y:0,z:3},{x:-2,y:0,z:4},{x:-1,y:0,z:5}]),spaceId:'room',joins:[{id:'door',sourcePointId:'arrival-b',targetRecord:'bent',targetSourcePointId:'source-b',maxDistance:1.1}]};approach.points.at(-1).sourcePointId='arrival-b';
 const options={standingAt:p=>({y:0}),roadHeight:()=>null,trace:(a,b)=>({allowed:true,last:b}),joinRadius:0},empty=buildGraph({nodes:[],edges:[]}),unnamed=record('unnamed',[{x:0,y:0,z:5},{x:3,y:0,z:5}]),n=await buildWalkNetwork(empty,[unnamed,approach,target],options),joint=n.evidence.joints[0];assert.equal(joint.status,'accepted');near(joint.targetPoint.z,5);near(joint.targetPoint.x,0);
 const missing=await buildWalkNetwork(empty,[{...approach,joins:[{...approach.joins[0],targetSourcePointId:'missing'}]},target],options);assert.equal(missing.evidence.joints[0].reason,'missing-joint-source-point');const ambiguous=structuredClone(target);ambiguous.points[1].sourcePointId='source-b';const rejected=await buildWalkNetwork(empty,[approach,ambiguous],options);assert.equal(rejected.evidence.joints[0].reason,'ambiguous-joint-source-point');
});
function physics(height,{barrier=null}={}){
 return (from,to)=>traceWalk(from,to,{probeStep:(a,b)=>{
  const y=height(b.x,b.z,a.y);if(y==null)return {blocked:true,reason:'missing-surface'};
  if(Math.abs(y-a.y)>.72)return {blocked:true,reason:'step-or-ledge'};
  if(barrier&&segmentHitsFurniture({furniture:[barrier]},a,{...b,y}))return {blocked:true,reason:'street-furniture'};
  return {y};
 }});
}
const road=(y=0,oneWay=false)=>buildGraph({nodes:[[1,0,y,0],[2,100,y,0]],edges:[[1,2,80,oneWay]]});
function network(roads,records,height,options={}){
 return buildWalkNetwork(roads,records,{standingAt:p=>({y:height(p.x,p.z,p.y)}),roadHeight:()=>0,trace:physics(height,options)});
}

test('a two-way road does not attach actors on an unrelated upper floor',()=>{
 const r=findRoute(road(),{x:20,y:6.6,z:0},{x:80,y:0,z:0});assert.equal(r.reachable,false);assert.equal(r.reason,'unreachable-start-layer');near(r.startVerticalOffset,6.6);
});
test('an explicit target level does not collapse onto a nearby ground road',()=>{
 const r=findRoute(road(),{x:20,y:0,z:0},{x:80,y:6.6,z:0});assert.equal(r.reachable,false);
});
test('a physical trace preserves the standing level when XZ endpoints overlap',()=>{
 const trace=physics((x,z,reference)=>reference>3?6:0);assert.equal(trace({x:0,y:6,z:0},{x:0,y:0,z:0}).reason,'different-standing-level');
});
test('the shared trace sweeps a thin barrier between two unobstructed samples',()=>{
 const trace=physics(()=>0,{barrier:{x:.07,z:0,halfX:.005,halfZ:1,minY:0,maxY:1}});
 const r=trace({x:0,y:0,z:0},{x:.14,y:0,z:0});assert.equal(r.allowed,false);assert.equal(r.reason,'street-furniture');
});
test('a continuous stair connection joins a below-grade public floor to source roads',async()=>{
 const height=x=>x<-10?-4:x<0?x*.4:0;
 const n=await network(road(42),[record('basement',[{x:-20,y:-4,z:0,level:'B1'},{x:-10,y:-4,z:0,level:'B1'}]),record('stairs',[{x:-10,y:-4,z:0,level:'B1'},{x:0,y:0,z:0,level:'G'}])],height);
 const r=findRoute(n.graph,{x:-18,y:-4,z:0},{x:80,y:0,z:0});assert.equal(r.reachable,true);assert.ok(r.points.some(p=>p.y< -3));assert.ok(r.points.some(p=>p.y===0));assert.ok(n.evidence.roadContacts>0);assert.equal(n.evidence.roadHeightBindings,2);
});
test('finished road binding never lifts a ground road onto an upper public floor',async()=>{
 const n=await network(road(42),[record('upper',[{x:10,y:6,z:0,level:'L2'},{x:20,y:6,z:0,level:'L2'}])],(x,z,reference)=>reference>3?6:0);
 assert.equal(n.graph.nodes.get(1).y,0);assert.equal(n.evidence.roadContacts,0);assert.equal(findRoute(n.graph,{x:15,y:6,z:0},{x:80,y:0,z:0}).reachable,false);
});
test('a closed wall prevents proximity from connecting independent public paths',async()=>{
 const n=await network(road(),[record('left',[{x:-5,y:0,z:0},{x:-1,y:0,z:0}]),record('right',[{x:1,y:0,z:0},{x:5,y:0,z:0}])],()=>0,{barrier:{x:0,z:0,halfX:.01,halfZ:200,minY:0,maxY:4}});
 const r=findRoute(n.graph,{x:-3,y:0,z:0},{x:4,y:0,z:0},{targetRadius:.1});assert.equal(r.reachable,false);assert.ok(n.evidence.rejected.some(r=>r.reason==='street-furniture'));
});
test('road contacts retain source fractional weights and one-way orientation without mutating source',async()=>{
 const base=road(42,true),before=JSON.stringify({nodes:[...base.nodes.values()],edges:base.edges});
 const n=await network(base,[record('access',[{x:20,y:0,z:0},{x:80,y:0,z:0}])],()=>0);
 const split=n.graph.edges.filter(e=>e.network==='road');near(split.reduce((s,e)=>s+e.distance,0),80);assert.ok(split.every(e=>!e.reverse&&e.from.x<=e.to.x));
 assert.equal(JSON.stringify({nodes:[...base.nodes.values()],edges:base.edges}),before);
});
test('a public stair gets a road contact at both levels before duplicating one terminal',async()=>{
 const roads=buildGraph({nodes:[[1,-10,0,0],[2,10,0,0],[3,-10,0,2],[4,10,0,2],[5,0,8,0],[6,20,8,0]],edges:[[1,2,20,false],[3,4,20,false],[5,6,20,false]]});
 const stairs=record('two-level-stair',[{x:0,y:0,z:1,level:'ground'},{x:10,y:8,z:1,level:'bridge'}]),options={standingAt:p=>({y:p.y}),roadHeight:p=>p.y,trace:(a,b)=>({allowed:true,last:b}),joinRadius:0};
 const n=await buildWalkNetwork(roads,[stairs],options),contacts=n.evidence.accepted.filter(e=>e.kind==='road-contact');
 assert.equal(contacts.length,2);assert.equal(new Set(contacts.map(e=>e.from)).size,2);
 const route=findRoute(n.graph,{x:-5,y:0,z:0},{x:15,y:8,z:0},{maxStartDistance:2,targetRadius:2,maxTargetVertical:1.25});
 assert.equal(route.reachable,true);assert.ok(route.segments.some(s=>s.record==='two-level-stair'));
 const oneTerminal={...stairs,points:stairs.points.map((p,i)=>({...p,roadAccess:i===0}))};
 const single=await buildWalkNetwork(roads,[oneTerminal],options),singleContacts=single.evidence.accepted.filter(e=>e.kind==='road-contact');
 assert.equal(singleContacts.length,2);assert.equal(new Set(singleContacts.map(e=>e.from)).size,1);
});
test('a three-dimensional destination never silently chooses a road on a different floor',()=>{
 const roads=buildGraph({nodes:[[1,0,0,0],[2,40,0,0],[3,0,8,0],[4,40,8,0]],edges:[[1,2,40,false],[3,4,40,false]]}),start={x:5,y:0,z:0},target={x:35,y:8,z:0};
 const exact=findRoute(roads,start,target,{maxTargetVertical:routeTargetVerticalLimit(target)});
 assert.equal(exact.reachable,false);
 const mapClick={x:35,z:0},twoDimensional=findRoute(roads,start,mapClick,{maxTargetVertical:routeTargetVerticalLimit(mapClick)});
 assert.equal(twoDimensional.reachable,true);assert.equal(routeTargetVerticalLimit(target,'specific-entry'),.35);
});
test('entry records retain identity, level, source and independent point ownership',()=>{
 const e={key:'owner'},r=record('door',[{x:0,y:2,z:0,level:'L1',sourcePointId:'a'},{x:2,y:2,z:0,level:'L1',sourcePointId:'b'}]);registerWalkConnection(e,r);r.points[0].y=99;
 assert.equal(e.walkConnections[0].owner,'owner');assert.equal(e.walkConnections[0].points[0].y,2);assert.equal(e.walkConnections[0].points[0].sourcePointId,'a');assert.throws(()=>registerWalkConnection(e,r),/Duplicate/);
});
test('a fresh owner set removes departed connections instead of retaining phantom links',async()=>{
 const r=road(),p=record('door',[{x:-10,y:0,z:0},{x:-5,y:0,z:0}]);const first=await network(r,[p],()=>0),next=await network(r,[],()=>0);
 assert.ok(first.evidence.localNodes>0);assert.equal(next.evidence.localNodes,0);assert.ok([...next.graph.nodes.keys()].every(id=>typeof id==='number'));
});

test('real SF24 short diagonal input crosses the tread edge while the underside remains solid below',()=>{
 const material=new T.MeshBasicMaterial(),group=new T.Group(),entry={key:'-3_0',originX:-3072,originZ:0,furniture:[],pedestrianPaths:[]};group.position.set(entry.originX,0,entry.originZ);
 const c=createCirculation(IFS_CIRCULATION,{levels:IFS_LEVELS,baseElevation:63.94034});group.add(renderCirculation(c,entry,{floor:material,metal:material,glass:material,light:material}));entry.walkSurfaceIndex=createWalkSurfaceIndex(group);entry.furniture.push(...entry.walkSurfaceIndex.obstacles);
 const sample=JSON.parse(readFileSync(new URL('./fixtures/ifs-source-registration-checkpoints.json',import.meta.url),'utf8')).sf24Step,s=c.stairs.find(s=>s.id==='ifs-sf24'),along=s.landingLength+sample.treadPhase*s.tread;
 const from={x:s.from.x+s.tx*along+s.nx*sample.lateral,y:stairElevation(s,along),z:s.from.z+s.tz*along+s.nz*sample.lateral},to={x:from.x+s.tx*sample.deltaAlong+s.nx*sample.deltaLateral,z:from.z+s.tz*sample.deltaAlong+s.nz*sample.deltaLateral},floor=(x,z,ref)=>walkSurfaceAt([entry],x,z,ref)?.y;
 const run=furniture=>traceWalk(from,to,{probeStep:(a,b)=>{const y=floor(b.x,b.z,a.y);return{y,blocked:segmentHitsFurniture({furniture},a,{...b,y},(x,z)=>floor(x,z,a.y))};}});
 assert.equal(run(entry.furniture).allowed,true);
 // Check the current rendered-solid consumer. The removed analytic underside
 // records no longer provide a meaningful counterfactual for its box axes.
 const underside=entry.furniture.find(f=>f.kind==='walking-solid'&&Math.hypot(f.x-from.x,f.z-from.z)<1);assert.ok(underside);assert.equal(segmentHitsFurniture({furniture:[underside]},{x:underside.x,y:underside.minY-.1,z:underside.z},{x:underside.x+.01,y:underside.minY-.1,z:underside.z}),true);
 entry.walkSurfaceIndex.dispose();group.traverse(o=>o.geometry?.dispose());material.dispose();
});


test('executable path knots consume the existing body corridor while preserving evidence coordinates and unknown support',()=>{
 const raw=record('path',[{x:0,y:4,z:0,level:'L2',sourcePointId:'a'},{x:5,y:4,z:0,level:'L2',sourcePointId:'b'},{x:10,y:4,z:0,level:'L2',sourcePointId:'c'}]),snapshot=structuredClone(raw),p={id:raw.id,width:4,authored:true,points:raw.points},corridor=createWalkCorridor(p,{fits:q=>Math.abs(q.x-5)>.3||q.z>.3&&q.z<1.5}),bound=fitWalkConnection(raw,{corridor,standingAt:q=>Math.abs(q.x-5)>.3||q.z>.3&&q.z<1.5?{y:4}:null});
 assert.equal(bound.layoutStatus,'fitted');assert.ok(bound.points[1].z>.3);assert.equal(bound.points[1].sourcePointId,'b');assert.deepEqual(bound.sourcePoints,raw.points);assert.deepEqual(raw,snapshot);assert.equal(bound.pointBindings.length,1);assert.equal(bound.points[0].y,4);
 const missing=fitWalkConnection(raw,{corridor,standingAt:()=>null});assert.equal(missing.layoutStatus,'blocked');assert.equal(missing.layoutReason,'missing-fitted-support');
});

test('a physically unfit source path is explicitly rejected rather than publishing its nominal nodes',async()=>{
 const raw=record('narrow',[{x:-10,y:0,z:0},{x:-5,y:0,z:0}]),corridor=createWalkCorridor({id:raw.id,width:1,points:raw.points},{fits:()=>false}),bound=fitWalkConnection(raw,{corridor,standingAt:()=>null});assert.equal(bound.layoutStatus,'blocked');
 const result=await network(road(),[bound],()=>0);assert.equal(result.evidence.localNodes,0);assert.ok(result.evidence.rejected.some(r=>r.record==='narrow'&&r.reason==='no-body-safe-corridor'));
});

test('physically valid stair contacts are retained even when the conservative pedestrian footprint profile has no lane',()=>{
 const raw=record('landing',[{x:0,y:4,z:0,level:'L2'},{x:2,y:4,z:0,level:'L2'}]),corridor=createWalkCorridor({id:raw.id,width:2,points:raw.points},{fits:()=>false}),bound=fitWalkConnection(raw,{corridor,standingAt:()=>({y:4})});assert.equal(bound.layoutStatus,'fitted');assert.deepEqual(bound.points,raw.points);assert.deepEqual(bound.pointBindings,[]);
});

test('pedestrian execution uses corrected turn geometry and rebuilds its frames while preserving the source',()=>{
 const points=[{x:0,y:4,z:0,level:'L1',sourcePointId:'a'},{x:5,y:4,z:0,level:'L1',sourcePointId:'b'},{x:5,y:4,z:8,level:'L1',sourcePointId:'c'}],path={id:'public',kind:'footway',authored:true,width:2.2,points,frames:[[0,1],[-1,1],[-1,0]]},before=structuredClone(path),connection={id:path.id,sourcePoints:points,points:[points[0],{...points[1],x:4.5,z:.5},points[2]],layoutStatus:'fitted',layoutBasis:'actual body corridor'},execution=executionWalkPath(path,connection);
 assert.deepEqual(execution.points,connection.points);assert.equal(execution.frames,null);assert.deepEqual(execution.sourcePoints,before.points);assert.equal(execution.executionBasis,connection.layoutBasis);assert.deepEqual(path,before);assert.notEqual(execution.points,connection.points);assert.notEqual(execution.points[1],connection.points[1]);
 const corridor=createWalkCorridor(execution,{fits:()=>true});assert.notDeepEqual(corridor.frames,before.frames);assert.ok(Math.abs(corridor.total-(Math.hypot(4.5,.5)+Math.hypot(.5,7.5)))<1e-7);
});

test('blocked, mismatched and stale source routes cannot publish natural pedestrian execution',()=>{
 const points=[{x:0,y:4,z:0,level:'L1',sourcePointId:'a'},{x:4,y:4,z:0,level:'L1',sourcePointId:'b'}],path={id:'route',points},connection={id:path.id,sourcePoints:points,points,layoutStatus:'fitted'};
 assert.equal(executionWalkPath(path,{...connection,layoutStatus:'blocked'}),null);
 assert.throws(()=>executionWalkPath(path,{...connection,id:'other'}),/execution\/source mismatch/);
 assert.throws(()=>executionWalkPath(path,{...connection,sourcePoints:[points[0],{...points[1],sourcePointId:'other'}]}),/execution\/source mismatch/);
 assert.throws(()=>executionWalkPath(path,{...connection,sourcePoints:[points[0],{...points[1],x:4.1}]}),/execution\/source mismatch/);
});
