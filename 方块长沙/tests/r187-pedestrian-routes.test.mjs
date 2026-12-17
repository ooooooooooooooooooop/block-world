import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildGraph} from '../src/routes.mjs';
import {buildWalkNetwork,findWalkRoute} from '../src/walk-connections.mjs';
import {SCENIC_DATA,scenicCandidates,scenicDestination} from '../src/scenic-routes.mjs';
import {CITY_ITINERARIES} from '../src/itineraries.mjs';

const point=(x,z,y=0)=>({x,y,z});
const clear=()=>({allowed:true});
const strict={maxStartDistance:.001,targetRadius:.001};

test('qualified arrivals use routed distance and an explicit stop cannot migrate',async()=>{
 const area=SCENIC_DATA.areas[0],poi={id:area.poiId};
 const locations=[point(1,0),point(2,0),point(3,0),point(4,0)];
 const anchors=new Map(area.stops.slice(0,4).map((stop,i)=>{
  const id=area.id+':'+stop.id+':arrival';
  return [id,{id,world:locations[i],public:i!==3}];
 }));
 const bindings=new Map([[poi.id,{anchors}]]),start=point(0,0);
 const graph=buildGraph({nodes:[[0,0,0,0],[1,1,0,0],[2,2,0,0],[3,3,0,0],[4,1,0,20],[5,1,0,2]],
  edges:[[0,4],[4,1],[0,5],[5,3]]});
 const plan=a=>findWalkRoute(graph,start,a.world,{...strict,trace:clear});
 assert.equal(scenicCandidates(poi,bindings).length,3);
 const selected=await scenicDestination(poi,start,bindings,plan);
 assert.equal(selected.world.x,3);
 const locked={...poi,itineraryStopKey:[...anchors.keys()][1]};
 assert.equal(await scenicDestination(locked,start,bindings,plan),null);
});

test('native sidewalk permits verified crossings, preserves one-way and separate elevated decks',async()=>{
 const points=[point(0,0),point(20,0)];
 const roads=buildGraph({nodes:[[1,0,0,0],[2,20,0,0],[3,0,8,0],[4,20,8,0]],edges:[[1,2,20,true],[3,4]]});
 const road={id:'main',nativeNodeIds:[1,2],points,frames:[[0,1],[0,1]],crossSection:{bands:[{role:'sidewalk',side:'right',min:2,max:4,y:0}]}};
 const {graph}=await buildWalkNetwork(roads,[],{trace:clear,roadHeight:p=>p.y,loadedRoads:[road]});
 const plan=(a,b,trace=clear)=>findWalkRoute(graph,a,b,{...strict,anchorId:'arrival',trace});
 const route=await plan(...points);
 assert.deepEqual(route.segments.map(s=>s.kind),['band-crossing','sidewalk','band-crossing']);
 assert.equal(route.distance,26);
 assert.equal((await plan(points[1],points[0])).reachable,false);
 assert.equal((await plan(points[0],point(20,0,8))).reachable,false);
 const failed=await plan(...points,()=>({allowed:false,reason:'no-body-support'}));
 assert.equal(failed.anchorId,'arrival');
 assert.equal(failed.rejectReason,'no-body-support');
 assert.equal(failed.physicalValidation.rejected[0].sourceEdge,0);
});

test('frozen native walking graph connects the registered cross-district stops both ways',async()=>{
 const read=name=>JSON.parse(readFileSync(new URL('../data/'+name,import.meta.url)));
 const graph=buildGraph(read('graph.json')),stops=CITY_ITINERARIES.flatMap(r=>r.stops);
 const dufu=stops.find(s=>s.observationId==='dufu-pavilion:observation').nodeId;
 const ids=[read('world-manifest.json').start.source.roadNodeId,13889328422,4431625168,13915051285,12779252842];
 for(const id of ids)for(const [a,b] of [[id,dufu],[dufu,id]]){
  const route=await findWalkRoute(graph,graph.nodes.get(a),graph.nodes.get(b),{...strict,trace:clear});
  assert.ok(route.reachable,a+' -> '+b);
  assert.ok(route.segments.length);
 }
});
