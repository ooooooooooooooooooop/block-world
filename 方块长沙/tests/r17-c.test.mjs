import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {nearestRoadSurface,resolveWalkEndpoint} from '../src/world.mjs';
import {pointInPolygon} from '../src/util/geom.mjs';
import {roadCrossSection} from '../src/road-sections.mjs';
import {resolveTrafficLanes,inspectBridgeLaneClearance} from '../src/traffic-system.mjs';
import {VEHICLE_MODELS} from '../src/voxel-vehicles.mjs';
import {ACTOR_BODY} from '../src/actor-motion.mjs';
import {wuyiStart} from '../src/wuyi-bounds.mjs';
import {getDeliveryRoute,resolveDeliveryRouteForRun,DELIVERY_INTERACTION_ROUTES} from '../src/delivery-routes.mjs';
import {normalizeDeliveryRun} from '../src/delivery-contract.mjs';
import {qualifyDeliveryPickup} from '../src/delivery.mjs';
import {matchProgress} from '../src/r17-route-progress.mjs';

const id='wuyi-walk-starter', route=resolveDeliveryRouteForRun(id), p=route.pickup;
const pt=(x,z=0,y=0)=>({x,y,z});
test('五一大道真实路段的取货点有步行面支撑，避开车道及建筑',()=>{
  const c=JSON.parse(readFileSync(new URL('../data/chunks/-3_0.json',import.meta.url)));
  const entry={...c,originX:c.ix*c.terrain.size,originZ:c.iz*c.terrain.size,
    roads:c.roads.map(r=>({...r,points:r.points.map(([x,y,z])=>({x,y,z}))}))};
  const road=entry.roads.find(r=>String(r.id)==='308723459');
  const {lanes}=resolveTrafficLanes({...road,crossSection:roadCrossSection(road)});
  assert.equal(lanes.length,4);
  const support=nearestRoadSurface(entry,p.x,p.z);
  for(const lane of lanes) for(const type of Object.keys(VEHICLE_MODELS)){
    const {vehicleHalfWidth}=inspectBridgeLaneClearance(lane,type);
    assert.ok(support.distance-Math.abs(lane.offset)-vehicleHalfWidth>ACTOR_BODY.radius,type);
  }
  assert.equal(String(road.nativeNodeIds[10]),String(p.sourceNodeId));
  assert.ok(Math.hypot(road.points[10].x-p.sourceAnchor.x,road.points[10].z-p.sourceAnchor.z)<.01);
  for(const dx of [-.35,0,.35]) for(const dz of [-.35,0,.35]){
    const surface=nearestRoadSurface(entry,p.x+dx,p.z+dz);
    assert.equal(surface?.role,'sidewalk');
    assert.equal(surface.id,road.id);
    assert.ok(surface.distance>road.width/2);
    assert.ok(Math.abs(surface.y-p.y)<.01);
    assert.ok(![...c.buildings,...c.water].some(b=>pointInPolygon(p.x+dx,p.z+dz,b.polygon)));
  }
  const [m,e]=route.checkpoints;
  const leg=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
  assert.ok(Math.abs(route.length-leg(p,m)-leg(m,e))<.05);
  assert.ok(Math.abs(Math.hypot(p.x-wuyiStart.x,p.z-wuyiStart.z)-route.pickupDistanceFromSpawnMeters)<.05);
});
test('旧单重载保留源点，新单使用同一交互对象',()=>{
  assert.equal(DELIVERY_INTERACTION_ROUTES.find(r=>r.routeId===id),route);
  for(const routeVersion of [1,2]){
    const run=normalizeDeliveryRun(JSON.parse(JSON.stringify({runId:'old',status:'active',routeId:id,routeVersion})));
    assert.equal(resolveDeliveryRouteForRun(id,run),routeVersion===1?getDeliveryRoute(id):route);
  }
  assert.equal(resolveDeliveryRouteForRun(id,{anchorRevision:'r12'}).pickup.sourceNodeId,3945060379);
  assert.equal(resolveDeliveryRouteForRun(id,{routeVersion:99}),null);
});
test('终点同时核验墙、楼层、业务与未取整半径',()=>{
  for(const [dx,dy,pathAllowed,reason] of [[3.99,0,false,'path-blocked'],[4.01,0,true,'out-of-range'],
    [0,3,true,'level-mismatch'],[-3.99,0,true,null],[3.99,0,true,null]]){
    const from=pt(p.x+dx,p.z,p.y+dy);
    const eligible=!!qualifyDeliveryPickup(route,from,'test',{vehicleKind:'foot'});
    const verdict=resolveWalkEndpoint({from,target:p,interactionRadius:p.radius,verticalLimit:p.verticalTolerance,
      pathAllowed,businessEligible:eligible});
    assert.equal(verdict.reason,reason);
    assert.equal(verdict.arrived,reason===null);
    if(dx===4.01) assert.equal(eligible,false);
  }
});
test('首点滞留时 0/16/32 ms 手走推进，回头增长，偏航重算',()=>{
  const r={points:[pt(0),pt(10),pt(20)],index:0};
  let state;
  for(const t of [0,16,32]){
    state=matchProgress(r,pt(t/160),state,t);
    assert.equal(state.remainingMeters,20-t/160);
  }
  state=matchProgress(r,pt(11),state,48);
  assert.equal(state.remainingMeters,9);
  state=matchProgress(r,pt(9),state,64);
  assert.equal(state.remainingMeters,11);
  const away=matchProgress(r,pt(9,12),state,80);
  assert.equal(away.replan,true);
  assert.equal(matchProgress(r,pt(9),away,96).replan,false);
});
test('同层交叉不跳后段，平行桥面与不可达段不匹配',()=>{
  const r={points:[pt(0),pt(10),pt(10,5),pt(5,5),pt(5,-5)]};
  const state=matchProgress(r,pt(5),null,0);
  assert.equal(state.index,1);
  assert.equal(matchProgress(r,pt(5,0,4),state,16).replan,true);
  assert.equal(matchProgress({...r,pathAllowed:()=>false},pt(5),state,32).replan,true);
});
test('必经点须确认才能前进，换线不继承旧状态',()=>{
  const r={points:[pt(0),{...pt(5),required:true},pt(10)]};
  const s=matchProgress(r,pt(6),null,0);
  assert.equal(s.index,1);
  assert.equal(s.remainingMeters,6);
  assert.equal(matchProgress({...r,confirmedIndices:[1]},pt(6),s,16).index,2);
  assert.equal(matchProgress({points:[pt(100),pt(110)]},pt(100),s,32).remainingMeters,10);
});
