import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import {createCirculation,renderCirculation,bindPublicApproaches} from '../src/circulation.mjs';
import {createBuildingLevels} from '../src/building-levels.mjs';
import {buildWalkNetwork} from '../src/walk-connections.mjs';
import {buildGraph,findRoute} from '../src/routes.mjs';
import {IFS_CIRCULATION} from '../src/wuyi-circulation-plan.mjs';
import {createWorld} from '../src/world.mjs';
import {CITY_ITINERARIES} from '../src/itineraries.mjs';
import {fixture} from './helpers/city-route-world.mjs';
import {sweepActors} from '../src/actor-motion.mjs';

test('Dufu east, north and south entrances support the full walking body in both directions',async t=>{
 const {options,manifest}=fixture(t);
 const {destination}=CITY_ITINERARIES.flatMap(route=>route.stops).find(stop=>stop.observationId==='dufu-pavilion:observation');
 const world=await createWorld({...options,manifest:{...manifest,start:destination.world},budgetNpcCorridorWidths:false});
 try{
  for(let i=0;i<160&&world.getState().loading;i++){
   await new Promise(resolve=>setImmediate(resolve));
   world.pumpStreaming();
  }
  assert.equal(world.getState().loading,false);
  const records=world.getWalkConnectionEvidence().records;
  const east=records.find(r=>r.id==='dufu-pavilion:entrance-steps');
  assert.ok(east);
  const [foot,head]=east.points;
  const length=Math.hypot(head.x-foot.x,head.z-foot.z);
  const dx=(head.x-foot.x)/length,dz=(head.z-foot.z)/length;
  for(const lateral of [0,-.5,.5]){
   const points=[-.45,length+.45].map((distance,i)=>{
    const pose={x:foot.x+distance*dx-lateral*dz,z:foot.z+distance*dz+lateral*dx,y:east.points[i].y};
    const support=world.getStandingSupport(pose);
    assert.ok(support,JSON.stringify({pose,lateral}));
    return {...pose,y:support.y};
   });
   for(const [from,to] of [points,[...points].reverse()]){
    const trace=world.traceWalk(from,to,{body:true});
    if(!trace.allowed){
     const at={x:from.x+(to.x-from.x)*trace.at,z:from.z+(to.z-from.z)*trace.at};
     assert.fail(JSON.stringify({east,from,to,lateral,trace,contact:world.inspectStepContact(trace.last,at)}));
    }
   }
  }
  const crossings=new Map();
  for(const entrance of ['north-gallery-entry','south-pavilion-entry']){
   const id='dufu-pavilion:'+entrance;
   const path=records.find(r=>r.id===id);
   assert.ok(path,id);
   const stairs=records.find(r=>r.id===id+':steps').points;
   const [a,b]=stairs, len=Math.hypot(b.x-a.x,b.z-a.z);
   const tx=(b.x-a.x)/len,tz=(b.z-a.z)/len;
   const points=path.points.slice(-3);
   for(const lateral of [-.7,0,.7]){
    const [low,high]=[-.45,len+.45].map((s,i)=>{
     const pose={x:a.x+s*tx-lateral*tz,z:a.z+s*tz+lateral*tx,y:stairs[i].y};
     const support=world.getStandingSupport(pose);
     assert.ok(support,JSON.stringify({id,pose}));
     return {...pose,y:support.y};
    });
    for(const [from,to] of [[low,high],[high,low]]){
     const result=world.traceWalk(from,to,{body:true});
     assert.ok(result.allowed,JSON.stringify({id,lateral,from,to,result}));
     if(lateral===0&&from===low){
      assert.equal(sweepActors(from,result.last,[],'player'),null);
      crossings.set(id,[from,result.last]);
     }
    }
   }
   for(const direction of [points,[...points].reverse()]){
    let from={...direction[0],y:world.getWalkingSurfaceAt(direction[0])};
    for(const to of direction.slice(1)){
     const result=world.traceWalk(from,to,{body:true});
     const blockedAt={x:from.x+(to.x-from.x)*result.at,z:from.z+(to.z-from.z)*result.at};
     if(!result.allowed)assert.fail(JSON.stringify({id,from,to,result,contact:world.inspectStepContact(result.last,blockedAt)}));
     from=result.last;
    }
   }
  }
  // A real citizen can occupy the same walkable corridor. The player step
  // still passes its static probe, and the separate actor sweep stops it.
  const occupied=new Set();
  for(let frame=0;frame<240&&occupied.size<crossings.size;frame++){
   world.update(1/60,{},false,frame);
   for(const npc of world.getNpcStates()){
    const crossing=crossings.get(npc.pathId);
    if(!npc.initialized||!crossing||occupied.has(npc.pathId))continue;
    const [from,to]=crossing;
    if(!sweepActors(from,to,[npc],'player'))continue;
    assert.ok(world.traceWalk(from,to,{body:true}).allowed,npc.pathId);
    occupied.add(npc.pathId);
   }
  }
  assert.deepEqual([...occupied].sort(),[...crossings.keys()].sort());
 }finally{world.dispose();}
});

const levels=createBuildingLevels({id:'test-place',datum:'street',points:[{id:'street',kind:'floor',elevationMeters:0},{id:'gallery',kind:'floor',elevationMeters:4},{id:'cap',kind:'cap',elevationMeters:8}]});
const point=(x,z,level='street')=>({x,z,level,sourcePointId:`${level}:${x}:${z}`});
const plan={id:'test-place',name:'test',source:'fixture',finishOffset:.1,floors:[],stairs:[],route:{id:'patrol',width:2.2,points:[point(0,0),point(4,0)]},navigation:[{id:'public-branch',width:2.2,oneWay:true,sourcePointIds:['a','b','c'],points:[point(4,0),point(4,6),point(4,12)]}]};
const mount=p=>{const c=createCirculation(p,{levels,baseElevation:10}),entry={key:'owner',originX:0,originZ:0,furniture:[]},m=new T.MeshBasicMaterial(),g=renderCirculation(c,entry,{floor:m,metal:m,glass:m,light:m});return{c,entry,dispose(){g.traverse(o=>o.geometry?.dispose());m.dispose();}};};

test('exterior approaches bind only when real ground is supplied and propagate without adding a slab or a patrol',()=>{
 const curve=[{...point(-3,0),supportRole:'exterior'},{...point(-1,0),supportRole:'exterior'},{...point(1,0),supportRole:'indoor'}],approach={id:'approach',width:2.2,sourcePointIds:['outside','inside'],sourceEndpoints:[point(-3,0),point(1,0)],points:[curve[0],curve.at(-1)],layoutPoints:curve,supportDomain:{kind:'indoor-outdoor',level:'street',host:{polygon:[[0,-2],[4,-2],[4,2],[0,2]]}},joins:[{id:'door',pointIndex:1,targetRecord:'public-branch',targetPointIndex:0,maxDistance:2}]},p={...plan,floors:[{id:'floor',level:'street',regions:[{polygon:[[0,-2],[4,-2],[4,2],[0,2]]}]}],approaches:[approach]},snapshot=structuredClone(p),c=createCirculation(p,{levels,baseElevation:10});
 assert.equal(c.approaches[0].points[0].y,undefined);for(const slope of[.03,-.12]){const entry={key:'world:'+slope},paths=bindPublicApproaches(c,entry,{heightAt:(x,z)=>8+x*slope});assert.equal(paths.length,1);assert.equal(entry.pedestrianPaths,undefined);assert.equal(c.floors.length,1);for(const v of paths[0].points)assert.equal(v.y,v.supportRole==='indoor'?10.1:8+v.x*slope);assert.equal(paths[0].spaceId,c.id);assert.equal(paths[0].owner,entry.key);assert.equal(entry.walkConnections[0].kind,'public-approach');assert.equal(entry.walkConnections[0].layoutPolicy,'source-interface');assert.equal(entry.walkConnections[0].points.length,2);assert.equal(entry.walkConnections[0].sourceEndpoints[0].y,10.1);assert.deepEqual(entry.walkConnections[0].joins,approach.joins);}
 assert.deepEqual(p,snapshot);assert.throws(()=>bindPublicApproaches(c,{},{}),/actual loaded ground/);assert.throws(()=>bindPublicApproaches(c,{},{heightAt:()=>null}),/missing ground/);
});

test('all real IFS approaches retain official endpoints, source curve and explicit indoor contacts',()=>{
 const c=IFS_CIRCULATION,graph=JSON.parse(readFileSync(new URL('../data/authoring/indoor-network-r36/official-graph.json',import.meta.url),'utf8')),floor=graph.v.flatMap(b=>b.Floor).find(f=>f.Name==='L1'),nodes=new Map(floor.Point.map(p=>[p.PointID,p]));assert.ok(c.approaches.length>=5);
 for(const portal of c.exteriorShell.portals){const p=c.approaches.find(v=>JSON.stringify(v.sourcePointIds)===JSON.stringify(portal.sourcePointIds));assert.ok(p);assert.deepEqual(p.sourceEndpoints.map(v=>[v.x,v.z]),portal.points);assert.deepEqual([p.points[0],p.points.at(-1)].map(v=>[v.x,v.z]),portal.points);}
 for(const p of c.approaches){const[a,b]=p.sourcePointIds.map(id=>nodes.get(id));assert.ok(!a.Code&&!b.Code&&a.Path.some(e=>e.ID===b.PointID));assert.equal(p.oneWay,!b.Path.some(e=>e.ID===a.PointID));for(const j of p.joins){const target=[...c.navigation,...c.approaches].find(v=>v.id===j.targetRecord);assert.ok(target);assert.ok(target.sourcePointIds.includes(j.targetSourcePointId));assert.ok(p.sourcePointIds.includes(j.sourcePointId));assert.equal(j.targetSourcePointId,j.sourcePointId);}assert.equal(p.supportDomain.level,'L1');}
 assert.ok(c.approaches.some(p=>p.sourcePointIds.includes('202320')&&p.sourcePointIds.includes('228310')),'the exterior continuation is retained');assert.ok(!c.approaches.some(p=>p.sourcePointIds.includes('197444')),'lift SJ01 is not inferred as a public connector');
});
test('navigation-only source branches reach beyond the patrol and retain directed travel',async()=>{
 const f=mount(plan),old=mount({...plan,navigation:[]});try{
  const options={joinRadius:0,standingAt:p=>({y:p.y}),roadHeight:()=>null,trace:(a,b)=>({allowed:true,last:{...b}})},empty=buildGraph({nodes:[],edges:[]}),a={x:1,y:10.1,z:0},b={x:4,y:10.1,z:11};
  const network=await buildWalkNetwork(empty,f.entry.walkConnections,options),before=await buildWalkNetwork(empty,old.entry.walkConnections,options),query=(graph,start,target)=>findRoute(graph,start,target,{targetRadius:.2,maxStartDistance:.2});
  assert.equal(query(before.graph,a,b).reachable,false);assert.equal(query(network.graph,a,b).reachable,true);assert.equal(query(network.graph,b,a).reachable,false);
  assert.equal(f.entry.pedestrianPaths.length,1);assert.equal(f.entry.pedestrianPaths[0].id,'patrol');assert.equal(f.entry.navigationPaths.length,1);assert.deepEqual(f.entry.walkConnections.find(r=>r.id==='public-branch').sourcePointIds,['a','b','c']);
 }finally{f.dispose();old.dispose();}
});
test('named finished-floor changes propagate to every navigation point and entry record without changing source or patrol ownership',()=>{
 const source={...plan,navigation:[...plan.navigation,{id:'upper-branch',width:2.4,points:[point(4,0,'gallery'),point(8,0,'gallery')]}]},snapshot=structuredClone(source),a=mount(source),b=mount({...source,finishOffset:.22});try{
  for(let i=0;i<a.c.navigation.length;i++)for(let j=0;j<a.c.navigation[i].points.length;j++){
   const from=a.c.navigation[i].points[j],to=b.c.navigation[i].points[j];assert.ok(Math.abs(to.y-from.y-.12)<1e-10);assert.equal(to.x,from.x);assert.equal(to.z,from.z);assert.equal(to.sourcePointId,from.sourcePointId);
   const registered=b.entry.walkConnections.find(r=>r.id===b.c.navigation[i].id);assert.equal(registered.points[j].y,to.y);assert.equal(registered.owner,'owner');
  }
  assert.deepEqual(source,snapshot);assert.equal(a.entry.pedestrianPaths.length,b.entry.pedestrianPaths.length);assert.throws(()=>createCirculation({...source,navigation:[{id:'missing',points:[point(0,0,'absent'),point(1,1,'absent')]}]},{levels,baseElevation:0}),/Unknown|Missing|level/i);
 }finally{a.dispose();b.dispose();}
});
test('all compiled public connections retain actual same-floor source edges and exclude private coded destinations',()=>{
 const graph=JSON.parse(readFileSync(new URL('../data/authoring/indoor-network-r36/official-graph.json',import.meta.url),'utf8')),floors=new Map(graph.v.flatMap(b=>b.Floor).map(f=>[f.Name,new Map(f.Point.map(p=>[p.PointID,p]))])),stairs=new Set(IFS_CIRCULATION.stairs.flatMap(s=>[s.from.sourcePointId,s.to.sourcePointId]));
 assert.ok(IFS_CIRCULATION.navigation.length>900);assert.equal(new Set(IFS_CIRCULATION.navigation.map(n=>n.id)).size,IFS_CIRCULATION.navigation.length);
 for(const edge of IFS_CIRCULATION.navigation){const[a,b]=edge.points;assert.equal(a.level,b.level);assert.deepEqual(edge.sourcePointIds,[a.sourcePointId,b.sourcePointId]);const source=floors.get(a.level),from=source.get(a.sourcePointId),to=source.get(b.sourcePointId);assert.ok(from.Path.some(p=>p.ID===to.PointID));assert.ok(!from.Code||stairs.has(from.PointID));assert.ok(!to.Code||stairs.has(to.PointID));assert.equal(edge.oneWay,!to.Path.some(p=>p.ID===from.PointID));}
});
