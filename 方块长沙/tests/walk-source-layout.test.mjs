import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import {fitSourceConnections} from '../src/walk-source-layout.mjs';
import {buildWalkNetwork} from '../src/walk-connections.mjs';
import {buildGraph,findRoute} from '../src/routes.mjs';
import {walkSurface,createWalkSurfaceIndex,walkFootprintFits} from '../src/walk-spaces.mjs';
import {createCirculation,renderCirculation} from '../src/circulation.mjs';
import {IFS_CIRCULATION} from '../src/wuyi-circulation-plan.mjs';
import {IFS_LEVELS} from '../src/wuyi-levels.mjs';

const p=(x,z,id,y=4)=>({x,y,z,sourcePointId:id,level:'L2'});
const edge=(id,a,b,extra={})=>({id,owner:'tile',spaceId:'public',layoutPolicy:'source-corridor',kind:'public-floor-source-edge',source:'survey',width:2.2,points:[a,b],...extra});
const physical=(safe)=>(a,b)=>{const n=Math.max(1,Math.ceil(Math.hypot(b.x-a.x,b.z-a.z)/.03));for(let i=0;i<=n;i++)if(!safe({x:a.x+(b.x-a.x)*i/n,y:a.y+(b.y-a.y)*i/n,z:a.z+(b.z-a.z)*i/n}))return{allowed:false,reason:'fixture-boundary'};return{allowed:true};};
const fit=(records,safe,extra={})=>fitSourceConnections(records,{supportAt:(c,p)=>safe(p)?{y:p.y}:null,trace:physical(safe),...extra});

test('registered curved source intent keeps two source identities and its complete physical bend',async()=>{
 const a=p(0,0,'a'),b=p(10,0,'b'),layout=[a,p(5,3,'sample'),b],safe=q=>{
  return layout.slice(1).some((end,i)=>{const start=layout[i],dx=end.x-start.x,dz=end.z-start.z,t=Math.max(0,Math.min(1,((q.x-start.x)*dx+(q.z-start.z)*dz)/(dx*dx+dz*dz)));return Math.hypot(q.x-start.x-dx*t,q.z-start.z-dz*t)<.45;});
 };
 const straight=await fit([edge('straight',a,b)],safe);assert.equal(straight.connections[0].layoutStatus,'blocked');
 const curved=edge('curve',a,b,{layoutPoints:layout}),r=await fit([curved],safe),out=r.connections[0];
 assert.equal(out.layoutStatus,'fitted');assert.deepEqual(out.sourcePoints,[a,b]);assert.ok(out.points.some(p=>p.z>2));
 for(let i=1;i<out.points.length;i++)assert.ok(physical(safe)(out.points[i-1],out.points[i]).allowed);
 await assert.rejects(fit([{...curved,layoutPoints:[p(1,0,'wrong'),b]}],safe),/registered source endpoints/);
});

test('a mid-edge obstacle produces a supported bend without changing source coordinates',async()=>{
 const c=edge('a',p(0,0,'a'),p(8,0,'b')),before=structuredClone(c),safe=q=>Math.abs(q.z)<=1.4&&!(q.x>3&&q.x<5&&Math.abs(q.z)<.6),r=await fit([c],safe),out=r.connections[0];
 assert.equal(out.layoutStatus,'fitted');assert.ok(out.points.length>2);assert.ok(out.points.some(q=>Math.abs(q.z)>.6));assert.deepEqual(out.sourcePoints,c.points);assert.deepEqual(c,before);
 for(let i=1;i<out.points.length;i++)assert.equal(physical(safe)(out.points[i-1],out.points[i]).allowed,true);
});

test('incident edges share one source-node binding independently of record order',async()=>{
 const hub=p(4,0,'hub'),a=edge('a',p(0,0,'a'),hub),b=edge('b',p(4,4,'b'),hub),safe=q=>q.z>.4||q.x<3;
 const first=await fit([a,b],safe),second=await fit([b,a],safe),get=(r,id)=>r.connections.find(c=>c.id===id);
 assert.equal(get(first,'a').layoutStatus,'fitted');assert.equal(get(first,'b').layoutStatus,'fitted');assert.deepEqual(get(first,'a').points.at(-1),get(first,'b').points.at(-1));assert.deepEqual(get(first,'a').points,get(second,'a').points);assert.deepEqual(get(first,'b').points,get(second,'b').points);
 assert.equal(first.evidence.bindings.filter(b=>b.sourcePoint.sourcePointId==='hub').length,1);assert.equal(get(first,'a').points.at(-1).sourcePointId,'hub');
});

test('an exterior interface and its indoor incident edge share the same supported source node',async()=>{
 const hub={...p(0,0,'door'),level:'L1'},inner=edge('inside',hub,{...p(0,4,'hall'),level:'L1'}),outer=edge('outside',{...p(0,-4,'street'),level:'ground',bind:'outdoor-ground',supportRole:'exterior'}, {...hub,supportRole:'indoor'}, {layoutPolicy:'source-interface',supportDomain:{kind:'indoor-outdoor',level:'L1',host:{polygon:[[-10,0],[10,0],[10,10],[-10,10]]}}});
 const supportAt=(c,q)=>{if(c.layoutPolicy==='source-corridor'||q.sourcePointId==='door')return q.z>.4?{y:4}:null;return{y:q.z<0?3.5:4};},trace=()=>({allowed:true});
 for(const records of[[inner,outer],[outer,inner]]){const r=await fitSourceConnections(records,{supportAt,trace}),a=r.connections.find(c=>c.id==='inside'),b=r.connections.find(c=>c.id==='outside');assert.equal(a.layoutStatus,'fitted');assert.equal(b.layoutStatus,'fitted');assert.ok(a.points[0].z>.4);assert.equal(a.points[0].x,b.points.at(-1).x);assert.equal(a.points[0].y,b.points.at(-1).y);assert.equal(a.points[0].z,b.points.at(-1).z);assert.equal(b.sourcePoints[0].level,'ground');assert.equal(b.points[0].y,3.5);assert.deepEqual(b.sourcePoints,outer.points);}
});

test('a corrected shared doorway endpoint rebuilds its execution corridor around a narrow retained corner',async()=>{
 const hub={...p(0,0,'door'),level:'L1'},inner=edge('inside',hub,{...p(0,4,'hall'),level:'L1'}),outer=edge('outside',{...p(-.75,-4,'street'),level:'ground',bind:'outdoor-ground',supportRole:'exterior'},{...hub,supportRole:'indoor'},{layoutPolicy:'source-interface',supportDomain:{kind:'indoor-outdoor',level:'L1',host:{polygon:[[-10,0],[10,0],[10,10],[-10,10]]}}}),safe=q=>q.z>.6||q.x>-.9&&q.x<-.6;
 const r=await fitSourceConnections([inner,outer],{supportAt:(c,q)=>safe(q)&&(c.layoutPolicy==='source-interface'&&q.sourcePointId!=='door'||q.z>.6)?{y:4}:null,trace:physical(safe)}),out=r.connections.find(c=>c.id==='outside');assert.equal(out.layoutStatus,'fitted');assert.ok(out.points.length>2);assert.ok(out.points.at(-1).z>.6);assert.equal(out.points.at(-1).sourcePointId,'door');assert.deepEqual(out.sourcePoints,outer.points);for(let i=1;i<out.points.length;i++)assert.ok(physical(safe)(out.points[i-1],out.points[i]).allowed);
});

test('source segment caches keep exterior permission separate from indoor floor ownership',async()=>{
 const a=p(0,0,'a'),b=p(4,0,'b'),inside=edge('inside',a,b),outside=edge('outside',a,b,{layoutPolicy:'source-interface',supportDomain:{kind:'indoor-outdoor',level:'L2',host:{polygon:[[100,100],[110,100],[110,110],[100,110]]}}});
 const r=await fitSourceConnections([inside,outside],{supportAt:(c,q)=>c.layoutPolicy==='source-interface'||q.x<1||q.x>3?{y:4}:null,trace:()=>({allowed:true})});assert.equal(r.connections[0].layoutStatus,'blocked');assert.equal(r.connections[1].layoutStatus,'fitted');assert.equal(r.connections[1].points.length,2);
});

test('a disconnected support gap stays blocked and publishes no partial source route',async()=>{
 const c=edge('gap',p(0,0,'a'),p(8,0,'b')),r=await fit([c],q=>Math.abs(q.z)<1.4&&(q.x<3||q.x>5));assert.equal(r.connections[0].layoutStatus,'blocked');assert.equal(r.connections[0].layoutReason,'no-continuous-body-corridor');
 const n=await buildWalkNetwork(buildGraph({nodes:[],edges:[]}),r.connections,{roadHeight:()=>null,standingAt:p=>({y:p.y}),trace:()=>({allowed:true})});assert.equal(n.graph.edges.length,0);
});

test('physical swept barriers remain closed even with continuous support on both sides',async()=>{
 const c=edge('thin-wall',p(0,0,'a'),p(4,0,'b')),r=await fit([c],()=>true,{trace:(a,b)=>({allowed:!(Math.min(a.x,b.x)<2.071&&Math.max(a.x,b.x)>2.071)})});assert.equal(r.connections[0].layoutStatus,'blocked');
});

test('named supports exclude adjacent private and stacked floors when a body straddles the public boundary',()=>{
 const group=new T.Group(),material=new T.MeshBasicMaterial();
 for(const[x,y,width,spaceId,level]of[[0,4,1,'public','L2'],[1,4,1,'private','L2'],[0,4.1,5,'public','L3']]){
  const mesh=new T.Mesh(new T.PlaneGeometry(width,8),material);mesh.rotation.x=-Math.PI/2;mesh.position.set(x,y,0);walkSurface(mesh,{id:spaceId+level,spaceId,level});group.add(mesh);
 }
 const index=createWalkSurfaceIndex(group),entries=[{walkSurfaceIndex:index}];assert.equal(walkFootprintFits(entries,.4,0,4,.3,{maxStep:.2}),true);
 assert.equal(walkFootprintFits(entries,.4,0,4,.3,{maxStep:.2,acceptSurface:m=>m.spaceId==='public'&&m.level==='L2'}),false);
 index.dispose();group.traverse(o=>o.geometry?.dispose());material.dispose();
});

test('one-way source execution keeps direction and does not require a forbidden reverse walk',async()=>{
 const c=edge('oneway',p(0,0,'a'),p(4,0,'b'),{oneWay:true}),trace=(a,b)=>({allowed:b.x>=a.x}),r=await fit([c],()=>true,{trace}),n=await buildWalkNetwork(buildGraph({nodes:[],edges:[]}),r.connections,{standingAt:p=>({y:p.y}),roadHeight:()=>null,trace});
 assert.equal(r.connections[0].layoutStatus,'fitted');assert.ok(n.graph.edges.every(e=>!e.reverse));assert.equal(findRoute(n.graph,p(3,0,'x'),p(1,0,'y'),{snapRadius:.1}).reachable,false);
 const two=await fit([{...c,oneWay:false}],()=>true,{trace});assert.equal(two.connections[0].layoutStatus,'blocked');
});

test('coincident named source endpoints are a valid contact without constructing a zero-length corridor',async()=>{
 const c=edge('contact',p(0,0,'a'),p(0,0,'b')),r=await fit([c],()=>true);assert.equal(r.connections[0].layoutStatus,'fitted');assert.equal(r.evidence.records[0].executionKnots,2);
});

test('a terminal portal binds inward on its public corridor and keeps the original doorway source identity',async()=>{
 const c=edge('portal',p(0,0,'door'),p(6,0,'hall')),r=await fit([c],q=>q.x>=.6&&q.x<7&&Math.abs(q.z)<1.5),out=r.connections[0];assert.equal(out.layoutStatus,'fitted');assert.ok(out.points[0].x>=.6&&out.points[0].x<=2);assert.equal(out.points[0].sourcePointId,'door');assert.equal(out.sourcePoints[0].x,0);
 const absent=await fit([c],q=>q.x>2.1&&q.x<7);assert.equal(absent.connections[0].layoutStatus,'blocked');
});

test('conflicting coordinates for one source identity fail explicitly while different owners and levels stay independent',async()=>{
 const a=edge('a',p(0,0,'hub'),p(4,0,'a')),b=edge('b',p(1,0,'hub'),p(4,1,'b')),other=edge('other',p(20,0,'hub'),p(24,0,'end'),{owner:'other'}),r=await fit([a,b,other],()=>true);
 assert.equal(r.connections[0].layoutStatus,'blocked');assert.equal(r.connections[1].layoutStatus,'blocked');assert.equal(r.connections[2].layoutStatus,'fitted');assert.equal(r.evidence.bindings[0].reason,'conflicting-source-node');
});

test('preparation participates in graph cancellation and a fresh build rebinds changed support',async()=>{
 const c=edge('a',p(0,0,'a'),p(8,0,'b'));let current=true,queries=0;
 await assert.rejects(buildWalkNetwork(buildGraph({nodes:[],edges:[]}),[c],{isCurrent:()=>current,standingAt:p=>({y:p.y}),roadHeight:()=>null,trace:()=>({allowed:true}),prepareConnections:(records,{checkpoint,trace})=>fitSourceConnections(records,{checkpoint,trace,supportAt:(c,p)=>{queries++;current=false;return{y:p.y};}})}),/navigation-environment-changed/);assert.equal(queries,1);
 const first=await fit([c],()=>true),second=await fit([c],q=>q.x<3||q.x>5);assert.equal(first.connections[0].layoutStatus,'fitted');assert.equal(second.connections[0].layoutStatus,'blocked');
});

test('a zero-lane proposal without actual support cannot publish an unbound knot',async()=>{
 const c=edge('missing',p(0,0,'a'),p(8,0,'b')),r=await fit([c],q=>q.y===10);assert.equal(r.connections[0].layoutStatus,'blocked');assert.equal(r.connections[0].layoutReason,'no-shared-supported-endpoint');
});

test('frozen R91 complex contact bevels remain body-supported in translated and rotated frames',()=>{
 const frozen=JSON.parse(readFileSync(new URL('./fixtures/ifs-r91-contact-bevel-floor.json',import.meta.url),'utf8'));
 const material=new T.MeshBasicMaterial(),c=createCirculation({...IFS_CIRCULATION,floors:[frozen.floor],stairs:[],guards:[],paths:[],navigation:[],levelSections:undefined},{levels:IFS_LEVELS,baseElevation:63.94034}),samples=[[-2619.7848011218084,527.7105908116765],[-2595.0528558906353,443.1348947747269],[-2577.8726392670965,441.56418492173367]];
 for(const angle of[0,.37,-1.1]){
  const entry={key:'fixture',originX:-3072,originZ:0,furniture:[]},group=renderCirculation(c,entry,{floor:material,metal:material,glass:material,light:material});group.position.set(-3072,0,0);group.rotation.y=angle;entry.walkSurfaceIndex=createWalkSurfaceIndex(group);
  for(const[x,z]of samples){const point=new T.Vector3(x+3072,c.floors.find(f=>f.level==='L1').y,z).applyMatrix4(group.matrixWorld);assert.equal(walkFootprintFits([entry],point.x,point.z,point.y,.525,{maxStep:.2,acceptSurface:m=>m.spaceId===c.id&&m.level==='L1'}),true,`${angle}/${x}/${z}`);}
  entry.walkSurfaceIndex.dispose();group.traverse(o=>o.geometry?.dispose());
 }
 material.dispose();
});
