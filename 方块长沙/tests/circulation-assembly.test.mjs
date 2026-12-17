import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import {IFS_CIRCULATION as plan} from '../src/wuyi-circulation-plan.mjs';
import {createWuyiLevelSchedules} from '../src/wuyi-levels.mjs';
import {createCirculation,renderCirculation,circulationVolumes,stairElevation} from '../src/circulation.mjs';
import {createWalkSurfaceIndex,walkSurfaceAt,walkFootprintFits} from '../src/walk-spaces.mjs';
import {hitsFurniture,hitsBuilding,segmentHitsFurniture} from '../src/world.mjs';
import {traceWalk} from '../src/walk-trace.mjs';
import {createPlanarIndex,furnitureBounds} from '../src/planar-index.mjs';
import {volumeSpansAt} from '../src/building-volumes.mjs';
const chunk=JSON.parse(readFileSync(new URL('../data/chunks/-3_0.json',import.meta.url),'utf8'));
const registered=JSON.parse(readFileSync(new URL('./fixtures/ifs-source-registration-checkpoints.json',import.meta.url),'utf8'));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} != ${b}`);
const bounds=v=>({minX:Math.min(...v.polygon.map(p=>p[0])),maxX:Math.max(...v.polygon.map(p=>p[0])),minZ:Math.min(...v.polygon.map(p=>p[1])),maxZ:Math.max(...v.polygon.map(p=>p[1]))});
function fixture(pitch=6.6,base=63.94034){
 const levels=createWuyiLevelSchedules({ifsRetailPitch:pitch})['527545435'],c=createCirculation(plan,{levels,baseElevation:base}),e={originX:-3072,originZ:0,key:'-3_0',furniture:[]},g=new T.Group(),m=new T.MeshBasicMaterial();g.position.set(e.originX,0,0);g.add(renderCirculation(c,e,{floor:m,metal:m,glass:m,light:m}));e.walkSurfaceIndex=createWalkSurfaceIndex(g);e.furniture.push(...e.walkSurfaceIndex.obstacles);e.furnitureIndex=createPlanarIndex(e.furniture,furnitureBounds);
 return{levels,c,e,g,dispose(){e.walkSurfaceIndex.dispose();g.traverse(o=>o.geometry?.dispose());m.dispose();}};
}
test('actual tread solids and support agree at every shared riser, including the two formerly blocked midpoints',()=>{
 for(const[pitch,base]of[[6.6,63.94034],[7.2,71.3]]){const f=fixture(pitch,base);try{
  assert.ok(f.e.walkSurfaceIndex.evidence().solids>1000);
  for(const s of f.c.stairs)for(let k=0;k<=s.steps;k++)for(const delta of[-.00001,0,.00001]){
   const at=s.landingLength+k*s.tread+delta,x=s.from.x+s.tx*at,z=s.from.z+s.tz*at,support=walkSurfaceAt([f.e],x,z,stairElevation(s,at)-s.riser/2);
   assert.ok(support,s.id);assert.equal(hitsFurniture(f.e,x,z,support.y),false,`${s.id} own tread ${k} delta ${delta}`);
  }
 }finally{f.dispose();}}
});
test('source assembly clearance reaches all hosts at independent datums and preserves their upper and lower solid intervals',()=>{
 for(const[pitch,base]of[[6.6,63.94034],[7.2,71.3]]){const f=fixture(pitch,base);try{
  const solids=[];
  for(const host of plan.assemblyHosts.filter(h=>h.role!=='space-owner')){
   const b=chunk.buildings.find(b=>String(b.id)===host.hostId),hostBase=base+(host.hostId==='527545453'?-.42053034503:1.2),height=452;
   const volumes=circulationVolumes([{id:'tower',polygon:b.polygon,holes:b.holes??[],minHeight:0,maxHeight:height}],plan,f.levels,{spaceBaseElevation:base,hostBaseElevation:hostBase,hostId:host.hostId});
   const top=base-hostBase+pitch*4;assert.ok(volumes.some(v=>v.minHeight===top&&v.maxHeight===height));
   if(base>hostBase)assert.ok(volumes.some(v=>v.minHeight===0&&v.maxHeight===base-hostBase));
   assert.ok(volumes.every(v=>v.minHeight>=0&&v.maxHeight<=height));
   solids.push(...volumes.map(v=>({...v,minY:hostBase+v.minHeight,maxY:hostBase+v.maxHeight})));
  }
  const index=createPlanarIndex(solids,bounds),step=(from,to)=>{const s=walkSurfaceAt([f.e],to.x,to.z,from.y);if(!s)return{blocked:true,reason:'no-support'};const y=s.y;if(hitsFurniture(f.e,to.x,to.z,y)||segmentHitsFurniture(f.e,from,{...to,y},(x,z)=>walkSurfaceAt([f.e],x,z,from.y)?.y))return{y,blocked:true,reason:'solid'};if(index.query(to.x,to.z).some(v=>hitsBuilding(v,to.x,to.z,y)))return{y,blocked:true,reason:'host'};return{y};};
  for(const s of f.c.stairs)for(const lane of[-.65,0,.65]){
   const p=at=>({x:s.from.x+s.tx*at+s.nx*lane,z:s.from.z+s.tz*at+s.nz*lane,y:stairElevation(s,at)}),a=p(.05),b=p(s.length-.05);
   for(const[from,to]of[[a,b],[b,a]]){const result=traceWalk(from,to,{probeStep:step});assert.equal(result.allowed,true,JSON.stringify({pitch,id:s.id,lane,result}));near(result.last.y,to.y);}
  }
 }finally{f.dispose();}}
});
test('an assembly host cannot consume a different source outline, hole set or host binding',()=>{
 const host=plan.variants.find(v=>v.hostId),levels=createWuyiLevelSchedules()['527545435'],v={id:'host',polygon:host.sourcePolygon,minHeight:0,maxHeight:452};
 assert.throws(()=>circulationVolumes([v],plan,levels,{hostId:'unrelated'}),/stale/);
 assert.throws(()=>circulationVolumes([{...v,holes:[[[0,0],[1,0],[0,1]]]}],plan,levels,{hostId:host.hostId}),/stale/);
 assert.throws(()=>circulationVolumes([v],plan,levels,{hostId:host.hostId,hostBaseElevation:NaN}),/datum/);
});
test('source lease interiors remain absent from rendered public floors after height and datum edits',()=>{
 const points=registered.privatePoints.map(p=>[p.level,...p.world]);
 for(const[pitch,base]of[[6.6,63.94034],[7.2,71.3]]){const f=fixture(pitch,base);try{
  for(const[level,x,z]of points){const y=f.c.floors.find(s=>s.level===level).y,publicFloors=f.e.walkSurfaceIndex.candidates(x,z).filter(c=>c.kind==='floor'&&c.spaceId===f.c.id&&c.level===level&&Math.abs(c.y-y)<.2);assert.equal(publicFloors.length,0,`${level}/${x}/${z}`);}
 }finally{f.dispose();}}
});

test('child trim spans follow final solids, retain holes and merge touching floor intervals',()=>{
 const polygon=[[0,0],[10,0],[10,10],[0,10]],hole=[[4,4],[6,4],[6,6],[4,6]];
 const v=[{polygon,minHeight:0,maxHeight:3},{polygon,holes:[hole],minHeight:3,maxHeight:6},{polygon,minHeight:6,maxHeight:9}];
 assert.deepEqual(volumeSpansAt(v,2,2),[[0,9]]);assert.deepEqual(volumeSpansAt(v,5,5),[[0,3],[6,9]]);assert.deepEqual(volumeSpansAt(v,11,5),[]);
});

test('every public stair endpoint has complete support after public contacts and floor height updates',()=>{
 for(const[pitch,base]of[[6.6,63.94034],[7.2,71.3]]){const f=fixture(pitch,base);try{
  let samples=0;
  for(const s of f.c.stairs.filter(s=>s.sourceAccess.publicNavigation))for(const[along,y]of[[0,s.fromY],[s.length,s.toY]])for(const lane of[-.65,0,.65]){
   const x=s.from.x+s.tx*along+s.nx*lane,z=s.from.z+s.tz*along+s.nz*lane;
   assert.equal(walkFootprintFits([f.e],x,z,y,.525),true,`${s.id}/${along}/${lane}`);samples++;
  }
  assert.equal(samples,138);
 }finally{f.dispose();}}
});

test('authorized contact restores the actual slab interval without filling the adjacent stairwell',()=>{
 for(const[pitch,base,hostBase]of[[6.6,63.94034,63.52],[7.2,71.3,72.1]]){
  const levels=createWuyiLevelSchedules({ifsRetailPitch:pitch})['527545435'],variant=plan.variants[0],volumes=circulationVolumes([{id:'shell',polygon:variant.sourcePolygon,minHeight:0,maxHeight:100}],plan,levels,{spaceBaseElevation:base,hostBaseElevation:hostBase,hostId:plan.buildingId}),offset=base-hostBase,lo=offset+pitch*2-.22,hi=offset+pitch*2+.1;
  const spans=volumeSpansAt(volumes,...registered.slabContact);assert.ok(spans.some(([a,b])=>Math.abs(a-lo)<1e-6&&Math.abs(b-hi)<1e-6),JSON.stringify(spans));
  assert.equal(volumeSpansAt(volumes,...registered.adjacentShaft).some(([a,b])=>a<hi&&b>lo),false,'adjacent shaft retains its opening');
 }
});

test('the L4 public source link remains fully supported across recovered oblique shaft edges',()=>{
 const f=fixture();try{
  const a={x:-2785.5650996465192,z:501.80679801536434},b={x:-2779.807578451654,z:503.9186620340152},y=f.c.floors.find(s=>s.level==='L4').y;
  for(let i=0;i<=44;i++)assert.equal(walkFootprintFits([f.e],a.x+(b.x-a.x)*i/44,a.z+(b.z-a.z)*i/44,y,.525),true,`L4 sample ${i}`);
 }finally{f.dispose();}
});
