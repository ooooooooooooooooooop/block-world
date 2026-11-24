import test from 'node:test';
import assert from 'node:assert/strict';
import {buildGraph} from '../src/routes.mjs';
import {buildWalkNetwork,findWalkRoute} from '../src/walk-connections.mjs';
const raw={nodes:[[4,-4,0,0],[1,0,0,0],[2,4,0,0],[5,8,0,0]],edges:[[4,1,4],[2,5,4]],snapRadius:1};
const record={id:'area:test',spaceId:'test',kind:'public-floor-path',width:1.2,owner:'0_0',source:'source area',physicalValidation:'body',points:[{x:0,y:0,z:0,nativeNodeId:1,nativeSource:'way/test'},{x:4,y:0,z:0,nativeNodeId:2,nativeSource:'way/test'}]},nativeAreaNodes=new Map([['way/test#1',{id:1,x:0,z:0}],['way/test#2',{id:2,x:4,z:0}]]);
const clear=(a,b)=>({allowed:true,last:{...b,y:b.y??a.y}}),standingAt=p=>({y:p.y}),roadHeight=p=>p.y;
test('native area nodes connect only after the full actor traverses the finished floor',async()=>{
 const roads=buildGraph(raw),network=await buildWalkNetwork(roads,[record],{trace:clear,bodyTrace:clear,standingAt,roadHeight,nativeAreaNodes,nativeAreaEdges:new Map([['1/4','way/test']])});
 assert.deepEqual(network.evidence.accepted.filter(x=>x.kind==='native-area-contact').map(x=>x.sourceNodeId).sort(),[1,2]);
 assert.ok(network.graph.edges.some(e=>e.network==='road'&&e.physicalValidation==='required-at-runtime'&&e.sourceBinding==='way/test'));
 const route=await findWalkRoute(network.graph,{x:-4,y:0,z:0},{x:8,y:0,z:0},{trace:clear,maxStartDistance:1,targetRadius:1});assert.equal(route.reachable,true);assert.ok(route.segments.some(x=>x.record==='area:test'));
});
test('a nearby wrong source node and a body-blocked platform do not create a connection',async()=>{
 const roads=buildGraph(raw),wrong={...record,points:[{...record.points[0],nativeNodeId:5},record.points[1]]},network=await buildWalkNetwork(roads,[wrong],{trace:clear,bodyTrace:clear,standingAt,roadHeight,nativeAreaNodes});
 assert.ok(network.evidence.rejected.some(x=>x.reason==='unverified-native-anchor'));const route=await findWalkRoute(network.graph,{x:-4,y:0,z:0},{x:8,y:0,z:0},{trace:clear,maxStartDistance:1,targetRadius:1});assert.equal(route.reachable,false);
 const body=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z)>2?{allowed:false,reason:'incomplete-body-support',last:a}:clear(a,b),blocked=await buildWalkNetwork(roads,[record],{trace:clear,bodyTrace:body,standingAt,roadHeight,nativeAreaNodes});
 assert.ok(blocked.evidence.rejected.some(x=>x.reason==='incomplete-body-support'));const noRoute=await findWalkRoute(blocked.graph,{x:-4,y:0,z:0},{x:8,y:0,z:0},{trace:clear,maxStartDistance:1,targetRadius:1});assert.equal(noRoute.reachable,false);
});
test('different native identities at exactly the same position do not create a source connection',async()=>{
 const separate=buildGraph({nodes:[...raw.nodes,[6,0,0,0]],edges:[[4,6,4],[2,5,4]],snapRadius:1}),forged={...record,points:[{...record.points[0],nativeNodeId:6},{...record.points[1]}]};
 const network=await buildWalkNetwork(separate,[forged],{trace:clear,bodyTrace:clear,standingAt,roadHeight,nativeAreaNodes});assert.ok(network.evidence.rejected.some(x=>x.reason==='unverified-native-anchor'));
 const route=await findWalkRoute(network.graph,{x:-4,y:0,z:0},{x:8,y:0,z:0},{trace:clear,maxStartDistance:1,targetRadius:1});assert.equal(route.reachable,false);
});
