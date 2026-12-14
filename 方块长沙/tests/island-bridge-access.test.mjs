import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {ORANGE_BRIDGE_ACCESSES} from '../src/public-bridge-access-data.mjs';
import {assembleIslandBridgeAccesses} from '../src/island-bridge-access.mjs';
import {ARCH_BRIDGES} from '../src/arch-bridge-data.mjs';
import {assembleArchBridges} from '../src/arch-bridges.mjs';
import {prepareRoadSection,roadBandGeometry,roadBridgeSection,closeRoadDeckGeometry,roadSectionSurfaceAt,ROAD_SECTION_DEFAULTS} from '../src/road-sections.mjs';
import {conformGroundGeometry} from '../src/city-surfaces.mjs';
import {clearStepDescent,clearStepSweep,hitsBuilding,hitsFurniture,roadOrTerrainHeight,sampleTerrain,segmentHitsFurniture} from '../src/world.mjs';
import {createPlanarIndex,furnitureBounds} from '../src/planar-index.mjs';
import {createWalkSurfaceIndex,walkFootprintFits,walkStepContact,walkSurface,walkSolid,walkSurfaceAt} from '../src/walk-spaces.mjs';
import {ACTOR_BODY} from '../src/actor-motion.mjs';
import {acceptedActorSupport} from '../src/actor-support.mjs';
import {traceWalk,sweptFootHeight} from '../src/walk-trace.mjs';
import {buildGraph} from '../src/routes.mjs';
import {buildWalkNetwork,findWalkRoute,fitWalkConnection} from '../src/walk-connections.mjs';
import {createWalkCorridor} from '../src/walk-corridors.mjs';

const read=path=>JSON.parse(readFileSync(new URL('../data/'+path,import.meta.url),'utf8'));
const raw=read('chunks/-5_0.json'),bodyRadius=ACTOR_BODY.radius+ACTOR_BODY.gap/2;
function fixture(t){
 const e={...raw,originX:raw.ix*1024,originZ:raw.iz*1024,group:new THREE.Group(),furniture:[]};
 e.group.position.set(e.originX,0,e.originZ);
 const ground=(x,z)=>sampleTerrain(e,x,z),material=new THREE.MeshBasicMaterial();
 e.roads=raw.roads.map(r=>prepareRoadSection({...r,points:r.points.map(([x,y,z])=>({x,y:r.elevationMode==='ground'?ground(x,z):y,z})),groundConforming:r.elevationMode==='ground'},e));
 e.buildings=raw.buildings.filter(b=>b.polygon.some(([x,z])=>x>-4310&&x<-4240&&z>50&&z<113)).map(b=>({...b,minY:ground(...b.polygon[0]),maxY:ground(...b.polygon[0])+b.height}));
 const groundGeometry=new THREE.PlaneGeometry(1024,1024,16,16).rotateX(-Math.PI/2).translate(512,0,512);
 const terrain=new THREE.Mesh(conformGroundGeometry(groundGeometry,e,sampleTerrain,0),material);
 walkSurface(terrain,{id:'terrain',footprintOnly:true});e.group.add(terrain);
 for(const road of e.roads)for(const band of road.crossSection.bands){
  const section=roadBridgeSection(road,band);
  if(!section&&!ORANGE_BRIDGE_ACCESSES.some(spec=>spec.groundRoad===road.id))continue;
  let geometry=roadBandGeometry(road,band,e);
  if(road.groundConforming)geometry=conformGroundGeometry(geometry,e,sampleTerrain,band.y);
  if(section)geometry=closeRoadDeckGeometry(geometry,e,section.depth);
  const mesh=new THREE.Mesh(geometry,material),id=road.id+':'+band.role;
  walkSurface(mesh,{id,...(section?{kind:'native-bridge',priority:0,defaultPriority:2,maxLeadingRise:.2}:{footprintOnly:true})});
  if(section)walkSolid(mesh,{id,mode:'profiled-solid',kind:'native-bridge-deck',walkableCap:true,footContactSkin:.025,contactGroup:'native-caps'});
  e.group.add(mesh);
 }
 assembleArchBridges(e,ARCH_BRIDGES,{groundAt:ground,material});
 const facts=assembleIslandBridgeAccesses(e,ORANGE_BRIDGE_ACCESSES,{groundAt:ground,materials:{floor:material,glass:material}});
 e.walkSurfaceIndex=createWalkSurfaceIndex(e.group);
 e.furniture.push(...e.walkSurfaceIndex.obstacles);
 e.furnitureIndex=createPlanarIndex(e.furniture,furnitureBounds);
 t.after(()=>{e.walkSurfaceIndex.dispose();e.group.traverse(o=>o.geometry?.dispose());material.dispose();});
 assert.deepEqual(facts.map(f=>f.status),['assembled','assembled'],JSON.stringify(facts.map(({id,status})=>({id,status}))));
 return{e,facts,ground};
}

function walking(e){
 const surface=(x,z,ref)=>walkSurfaceAt([e],x,z,ref)?.y??roadOrTerrainHeight(e,x,z,ref);
 const blocked=(x,z,y)=>hitsFurniture(e,x,z,y,ACTOR_BODY)||e.buildings.some(b=>hitsBuilding(b,x,z,y,ACTOR_BODY));
 const standingFurniture=e.furniture.filter(b=>b.kind!=='walking-solid');
 const standingEntry={furniture:standingFurniture,furnitureIndex:createPlanarIndex(standingFurniture,furnitureBounds)};
 const fits=(x,z,y)=>walkFootprintFits([e],x,z,y,bodyRadius);
 const contact=(a,b,y,checks,accept=()=>true)=>walkStepContact([e],a,b,{radius:bodyRadius,baseY:y,onCandidate:c=>checks?.push(c),
  clearSweep:(p,caps)=>accept(p)&&clearStepSweep([e],a,p,caps,ACTOR_BODY,y),clearDescent:p=>accept(p)&&clearStepDescent([e],a,p)});
 const stand=(p,{resolvedY,supportReferenceY}={})=>{
  let y=resolvedY??surface(p.x,p.z,p.y);
  if(resolvedY==null&&p.y>y+.05&&p.y-y<=.72){const step=contact({...p,y},p,y);if(step&&Math.abs(step.y-p.y)<.05){y=step.y;supportReferenceY=step.supportReferenceY;}}
  return Math.abs(p.y-y)<=.2&&fits(p.x,p.z,supportReferenceY??y)&&
   !e.buildings.some(b=>hitsBuilding(b,p.x,p.z,y,ACTOR_BODY))&&
   !hitsFurniture(standingEntry,p.x,p.z,y,{...ACTOR_BODY,radius:bodyRadius})?{y}:null;
 };
 const trace=(a,b,{spacing}={})=>traceWalk(a,b,{spacing,probeStep:(from,to)=>{
  const y=surface(to.x,to.z,from.y),target={...to,y};
  if(Math.abs(y-from.y)>.72)return{blocked:true,reason:'step-height'};
  const at=(x,z)=>sweptFootHeight(from,target,x,z,surface(x,z,from.y));
  const occupied=blocked(to.x,to.z,y)||segmentHitsFurniture(e,from,target,at,ACTOR_BODY);
  const checks=[],step=occupied?contact(from,to,y,checks):null,result=step?{y:step.y,supportReferenceY:step.supportReferenceY}:{y,blocked:occupied};
  if(acceptedActorSupport(from,to,result,stand))return result;
  if(!result.blocked){
   const baseY=result.supportReferenceY??result.y;
   const landing=contact(from,to,baseY,checks,p=>acceptedActorSupport(from,to,{y:p.y,supportReferenceY:baseY},stand));
   if(landing)return {y:landing.y,supportReferenceY:landing.supportReferenceY};
  }
  return {y:result.y,blocked:true,reason:occupied?JSON.stringify({y,to,checks,hits:e.furnitureIndex.query(to.x-.7,to.z-.7,to.x+.7,to.z+.7).filter(o=>segmentHitsFurniture({furniture:[o]},from,target,at,ACTOR_BODY)).map(o=>o.spaceId??o.id)}):'incomplete-body-support'};
 }});
 return{stand,surface,trace};
}

test('R169 binds both open-well stairs to the existing road and sidewalk, with four continuous south flights and guarded mouths',t=>{
 const {e,facts,ground}=fixture(t);
 for(const [i,fact] of facts.entries()){
  const {id,hostRoad,groundRoad,flights,points,mouth}=fact,entry=points[0],deck=points.at(-1);
  assert.equal(fact.estimated,true);assert.equal(fact.independentMeasurement,false);assert.match(fact.basis,/2025.*estimates/);
  assert.ok(e.navigationPaths.some(p=>p.id===id+':path'));
  assert.ok(!e.pedestrianPaths.some(p=>p.id===id+':path'),'narrow through routes are not reversing ambient patrols');
  assert.equal(flights.length,ORANGE_BRIDGE_ACCESSES[i].turns);
  assert.ok(flights.every(f=>f.riser<=.16&&f.tread>=.28&&f.toY-f.fromY>2.35));
  for(let j=1;j<flights.length;j++)assert.equal(flights[j].fromY,flights[j-1].toY);
  for(const [roadId,p]of [[groundRoad,entry],[hostRoad,deck]]){
   const cap=roadSectionSurfaceAt(e.roads.find(r=>r.id===roadId),p.x,p.z,ground(p.x,p.z));
   assert.ok(cap&&Math.abs(p.y+ROAD_SECTION_DEFAULTS.feetClearance-cap.y)<.001);
  }
  assert.ok(Math.abs(Math.hypot(fact.edgeEnds[0].x-fact.edgeEnds[1].x,fact.edgeEnds[0].z-fact.edgeEnds[1].z)-ORANGE_BRIDGE_ACCESSES[i].width)<.01);
  assert.equal(hitsFurniture(e,mouth.x,mouth.z,mouth.y,ACTOR_BODY),false);
  const guards=e.furniture.filter(o=>o.id?.startsWith(id+':bridge-guard'));
  assert.ok(guards.length>2&&guards.every(o=>hitsFurniture(e,o.x,o.z,o.minY+.05,ACTOR_BODY)));
  const {arc}=e.circulations.find(c=>c.id===id).stairs[0];
  assert.equal(walkSurfaceAt([e],arc.x,arc.z,flights[1].toY),null,'open well has no false floor');
  assert.equal(walkSurfaceAt([e],mouth.x,mouth.z,ground(mouth.x,mouth.z)),null,'bridge-under reference cannot snap to the landing');
 }
 assert.equal(facts[0].flights.length,4);
});

test('each island stair passes the shared full-body step and footprint checks in both directions',t=>{
 const {e,facts}=fixture(t),{trace,stand}=walking(e);
 for(const {id,points,mouth}of facts){
  for(const p of points)assert.ok(stand(p),`${id} unsupported knot ${JSON.stringify(p)}`);
  const below={...mouth,y:sampleTerrain(e,mouth.x,mouth.z)};
  assert.equal(trace(below,mouth).allowed,false,'a point underneath cannot walk straight to the upper mouth');
  for(const direction of [points,[...points].reverse()]){
   let from=direction[0];
   for(const [i,to]of direction.slice(1).entries()){
    const result=trace(from,to);
    assert.ok(result.allowed,`${id} ${direction===points?'up':'down'} leg ${i}: ${JSON.stringify({from,to,result})}`);
    from=result.last;
   }
  }
 }
});

test('the actual island road graph and the two sidewalk profiles route up and down the corresponding stair',async t=>{
 const {e,facts}=fixture(t),{trace,stand,surface}=walking(e),rawGraph=read('graph.json');
 const nodes=rawGraph.nodes.filter(([,x,,z])=>x>=-4410&&x<=-4110&&z>35&&z<156),ids=new Set(nodes.map(n=>n[0]));
 const roads=buildGraph({nodes,edges:rawGraph.edges.filter(([a,b])=>ids.has(a)&&ids.has(b)),snapRadius:rawGraph.snapRadius});
 const pathFor=r=>[...e.pedestrianPaths,...e.navigationPaths].find(p=>p.id===r.id);
 const connections=e.walkConnections.map(r=>fitWalkConnection(r,{corridor:createWalkCorridor(pathFor(r),{fits:p=>Boolean(stand(p)),hasModel:()=>true}),standingAt:stand}));
 const network=await buildWalkNetwork(roads,connections,{trace,bodyTrace:trace,
  bridgeContactTrace:(a,b)=>trace(a,b,{spacing:.07}),standingAt:stand,roadHeight:p=>surface(p.x,p.z,p.y)});
 for(const fact of facts){
  const id=fact.id+':path',sidewalk=connections.find(r=>r.id==='source-bridge-sidewalk:'+fact.hostRoad),deck=fact.points.at(-1);
  const upper=sidewalk.points.find(p=>Math.abs(p.x-deck.x)>8&&Math.abs(p.x-deck.x)<11);
  assert.ok(upper,'tested upper destination is beyond the stair mouth');
  const foot=fact.points[0],lower=connections.find(r=>r.id==='source-ground-road:'+fact.groundRoad),ground=lower.points.find(p=>Math.hypot(p.x-foot.x,p.z-foot.z)>7);
  assert.ok(ground,'tested lower destination lies on the existing road beyond the stair foot');
  for(const p of [foot,deck])assert.ok(network.evidence.accepted.some(r=>r.kind==='road-contact'&&Math.hypot(network.graph.nodes.get(r.from).x-p.x,network.graph.nodes.get(r.from).z-p.z)<.01),
   `both levels join the original road graph: ${id} ${JSON.stringify(p)}`);
  for(const [from,to]of [[ground,upper],[upper,ground]]){
   const route=await findWalkRoute(network.graph,from,to,{trace,maxStartDistance:5,targetRadius:5});
   assert.ok(route.reachable,`${id} ${route.reason}; ${JSON.stringify({from,to,contacts:network.evidence.accepted.filter(r=>r.kind==='road-contact').map(r=>[network.graph.nodes.get(r.from),network.graph.nodes.get(r.to)]),rejected:route.physicalValidation.rejected.slice(0,4),network:network.evidence.rejected.slice(0,4)})}`);
   assert.ok(route.segments.filter(s=>s.record===id).length>50,'uses the entire vertical spiral');
   assert.ok(route.segments.some(s=>s.record===sidewalk.id),'uses the matching upper sidewalk');
   assert.ok(route.segments.some(s=>s.record===lower.id),'uses the finished profile of the existing public road');
  }
 }
});

test('R169 does not invade R168 piers, 1,064 standing samples, 16,020 city clearances or R167 west directions',t=>{
 const {e,ground}=fixture(t),stairBounds=ORANGE_BRIDGE_ACCESSES.map(s=>new THREE.Box3().setFromObject(e.group.getObjectByName(s.id)));
 e.group.traverse(o=>{
  if(['bridge-pier','pier-cap'].includes(o.userData.walkSolid?.kind))for(const box of stairBounds)assert.equal(box.intersectsBox(new THREE.Box3().setFromObject(o)),false,o.name);
 });
 const added=e.furniture.filter(o=>(o.spaceId??o.id??'').startsWith('orange-island-'));
 const entry={furniture:added,furnitureIndex:createPlanarIndex(added,furnitureBounds)};
 let positions=0,directions=0,clearances=0;
 for(let x=-4290;x<=-4140;x+=2)for(let z=103;z<=129;z+=2){assert.equal(hitsFurniture(entry,x,z,ground(x,z)+.15,ACTOR_BODY),false,`plaza ${x},${z}`);positions++;}
 for(const id of ['1030960408','1030960409','1198442727','553071073']){
  const ps=e.roads.find(r=>r.id===id).points.filter(p=>p.z>15&&p.z<110).map(p=>({...p,y:p.y+.15}));
  for(let i=1;i<ps.length;i++)for(const [a,b]of [[ps[i-1],ps[i]],[ps[i],ps[i-1]]]){assert.equal(segmentHitsFurniture(e,a,b,null,ACTOR_BODY),false,id);directions++;}
 }
 const data=read('bridge-elevations.json');
 for(const row of data.constraints)if(row.passed){
  const y=row.requiredDeckY-data.parameters.deckDepth-row.clearance-data.parameters.numericMargin;
  assert.equal(hitsFurniture(entry,row.x,row.z,y,{...ACTOR_BODY,height:row.clearance}),false,`${row.upper}/${row.lower}`);clearances++;
 }
 assert.deepEqual([positions,directions],[1064,58]);assert.ok(clearances>=16020);
});
