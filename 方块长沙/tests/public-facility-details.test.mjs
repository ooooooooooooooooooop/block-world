import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
 PUBLIC_FACILITY_TYPES,
 PUBLIC_FACILITY_SPECS,
 assemblePublicFacilityParts,
 facilityFootprintBounds,
 groundFacilityParts,
 buildPublicFacilityDescriptor,
 generatePublicPocketNodes,
} from '../src/public-facility-details.mjs';
import {
 FURNITURE_PROFILES,
 FURNITURE_VARIANTS,
 resolveFurnitureVariant,
 validateFurnitureDimensions,
 furnitureParts,
 groundFurniture,
} from '../src/street-furniture.mjs';
import {resolveEnvironmentObject,environmentParts} from '../src/environment-objects.mjs';
import {generatePublicFurniture,generateExtendedPublicFacilities} from '../src/procedural-public-furniture.mjs';
import {ACTOR_BODY} from '../src/actor-motion.mjs';
import {createWalkSurfaceIndex,walkSurface} from '../src/walk-spaces.mjs';
import {createPlanarIndex,furnitureBounds} from '../src/planar-index.mjs';
import {createSurfaceOpenings} from '../src/surface-openings.mjs';
import {disposeTree} from '../src/world.mjs';

const ring=(x,z,a,b)=>[[x,z],[a,z],[a,b],[x,b]];
const near=(a,b,t=1e-5)=>assert.ok(Math.abs(a-b)<t,`${a} vs ${b}`);

function makeRoad(extra={}){
 return {
  id:'210',
  kind:'footway',
  width:2.4,
  stations:[0,260],
  sourceLength:260,
  points:[{x:25,z:120},{x:285,z:120}],
  ...extra,
 };
}

function makeFullEntry({roads=[makeRoad()],landuse=[{kind:'park',sourceKey:'way/77',polygon:ring(0,0,400,400)}],water=[],buildings=[],heightAt=()=>0,openings=[]}={}){
 const entry={
  key:'0_0',
  originX:0,
  originZ:0,
  terrain:{size:400},
  roads,
  water,
  buildings,
  landuse,
  group:new THREE.Group(),
  furniture:[],
  groundOpenings:createSurfaceOpenings(openings),
  furnitureIndex:createPlanarIndex([],furnitureBounds),
 };
 const surface=new THREE.Mesh(new THREE.PlaneGeometry(400,400),new THREE.MeshBasicMaterial());
 surface.geometry.rotateX(-Math.PI/2);
 const positions=surface.geometry.attributes.position;
 for(let i=0;i<positions.count;i++){
  positions.setY(i,heightAt(200+positions.getX(i),200+positions.getZ(i)));
 }
 surface.position.set(200,0,200);
 entry.group.add(walkSurface(surface,{id:'0_0-terrain',footprintOnly:true}));
 entry.walkSurfaceIndex=createWalkSurfaceIndex(entry.group);
 return entry;
}

test('defensive null / non-object / NaN inputs never throw uncaught TypeError',()=>{
 for(const bad of [null,undefined,42,'',NaN,{},[]]){
  assert.deepEqual(assemblePublicFacilityParts(bad),[]);
  assert.equal(facilityFootprintBounds(bad),null);
  assert.equal(buildPublicFacilityDescriptor(bad,bad),null);
  assert.equal(groundFacilityParts(bad,bad,bad),null);
 }

 // Valid type with malformed options & NaN overrides
 const parts=assemblePublicFacilityParts('bus-shelter',null);
 assert.ok(parts.length>10);
 const sanitized=assemblePublicFacilityParts('waste-sorting-bin',{scale:NaN,dimensions:{height:-3,length:NaN,binCount:NaN},support:null,tintOverrides:null});
 assert.ok(sanitized.length>10);
 assert.ok(sanitized.every(p=>p.position.every(Number.isFinite)&&p.size.every(v=>Number.isFinite(v)&&v>0)));

 assert.equal(buildPublicFacilityDescriptor('bus-shelter',{x:NaN,z:10}),null);
 assert.equal(groundFacilityParts(parts,{x:NaN,z:0},()=>0),null);
 assert.equal(groundFacilityParts(parts,{x:0,z:0},()=>NaN),null);
 assert.ok(groundFacilityParts(parts,{x:0,z:0},()=>0,null)!==null,'groundFacilityParts must handle null options');
 assert.ok(groundFacilityParts(parts,{x:0,z:0},()=>0,'bad')!==null,'groundFacilityParts must handle non-object options');

 const nanFootParts=parts.map((p,idx)=>idx===0?{...p,grounded:true,position:[NaN,p.position[1],p.position[2]]}:p);
 assert.equal(groundFacilityParts(nanFootParts,{x:0,z:0},()=>0),null,'NaN foot x must be rejected even on flat terrain');
 const infFootParts=parts.map((p,idx)=>idx===0?{...p,grounded:true,position:[p.position[0],p.position[1],Infinity]}:p);
 assert.equal(groundFacilityParts(infFootParts,{x:0,z:0},()=>0),null,'Infinity foot z must be rejected even on flat terrain');
 const nanSizeParts=parts.map((p,idx)=>idx===0?{...p,size:[NaN,p.size[1],p.size[2]]}:p);
 assert.equal(groundFacilityParts(nanSizeParts,{x:0,z:0},()=>0),null,'NaN part size must be rejected');

 // Pocket generator & extended generator defensive handling
 const p1=generatePublicPocketNodes(null,null);
 assert.deepEqual(p1.nodes,[]);
 assert.deepEqual(p1.facilities,[]);
 assert.equal(p1.diagnostics.pointLightCount,0);

 const p2=generatePublicPocketNodes({roads:'bad',terrain:null},{occupied:null,water:123,buildings:'x',heightAt:null,reserved:'nope'});
 assert.deepEqual(p2.nodes,[]);
 assert.equal(p2.diagnostics.pointLightCount,0);

 const ext1=generateExtendedPublicFacilities(null,null);
 assert.deepEqual(ext1.objects,[]);
 assert.deepEqual(ext1.pocketNodes,[]);
 assert.deepEqual(ext1.facilities,[]);
 assert.equal(ext1.diagnostics.pointLightCount,0);

 const ext2=generateExtendedPublicFacilities({roads:null},{heightAt:NaN});
 assert.deepEqual(ext2.objects,[]);
 assert.deepEqual(ext2.pocketNodes,[]);

 // street-furniture.mjs defensive guards
 assert.equal(resolveFurnitureVariant(null),null);
 assert.equal(resolveFurnitureVariant('bench'),null);
 assert.doesNotThrow(()=>validateFurnitureDimensions(null));
 assert.equal(furnitureParts(null),null);
 assert.equal(groundFurniture(null,()=>0),null);
});

test('all 6 public facility types assemble valid detailed geometry with estimated:true, basis, and 0 PointLight',()=>{
 assert.deepEqual([...PUBLIC_FACILITY_TYPES],[
  'bus-shelter',
  'waste-sorting-bin',
  'drinking-fountain',
  'umbrella-rack',
  'park-pergola-bench',
  'tactile-curb-ramp',
 ]);

 for(const type of PUBLIC_FACILITY_TYPES){
  const spec=PUBLIC_FACILITY_SPECS[type];
  assert.ok(spec,'missing spec for '+type);
  assert.equal(spec.estimated,true);
  assert.equal(spec.lightCount,0);
  assert.equal(typeof spec.basis,'string');
  assert.ok(spec.basis.length>10);

  const parts=assemblePublicFacilityParts(type);
  assert.ok(parts.length>=6,`${type} should have rich multi-component geometry`);
  assert.ok(parts.some(p=>p.grounded),`${type} must have at least one grounded part`);

  for(const part of parts){
   assert.equal(typeof part.role,'string');
   assert.notEqual(part.role,'pointLight');
   assert.equal(part.isPointLight,undefined);
   assert.equal(part.position.length,3);
   assert.equal(part.size.length,3);
   assert.ok(part.position.every(Number.isFinite));
   assert.ok(part.size.every(v=>Number.isFinite(v)&&v>0));
   assert.equal(typeof part.solid,'boolean');
   assert.equal(typeof part.grounded,'boolean');
   assert.ok(Number.isInteger(part.tint)&&part.tint>=0&&part.tint<=0xffffff);
   assert.equal(part.estimated,true);
  }
 }

 // Component-level detail checks
 const shelter=assemblePublicFacilityParts('bus-shelter');
 assert.ok(shelter.some(p=>p.partLabel==='canopy-roof'));
 assert.ok(shelter.some(p=>p.partLabel==='lightbox-frame'));
 assert.ok(shelter.filter(p=>p.partLabel==='route-slot-card').length>=3);
 assert.ok(shelter.filter(p=>p.partLabel==='bench-slat').length>=4);
 assert.ok(shelter.filter(p=>p.partLabel==='safety-bollard').length>=2);

 const bins=assemblePublicFacilityParts('waste-sorting-bin');
 assert.ok(bins.some(p=>p.partLabel==='bin-body-recyclable'));
 assert.ok(bins.some(p=>p.partLabel==='bin-body-kitchen'));
 assert.ok(bins.some(p=>p.partLabel==='bin-body-other'));
 assert.ok(bins.some(p=>p.partLabel==='bin-body-hazardous'));
 assert.ok(bins.some(p=>p.partLabel==='ashtray-body'));
 assert.ok(bins.filter(p=>p.partLabel?.startsWith('bin-chute-')).length>=8);

 const fountain=assemblePublicFacilityParts('drinking-fountain');
 const adultBasin=fountain.find(p=>p.partLabel==='adult-basin');
 const childBasin=fountain.find(p=>p.partLabel==='child-basin');
 assert.ok(adultBasin&&childBasin);
 assert.ok(adultBasin.position[1]>childBasin.position[1],'adult basin must be higher than child basin');
 assert.ok(fountain.some(p=>p.partLabel==='drain-base'&&p.grounded));

 const umbrella=assemblePublicFacilityParts('umbrella-rack');
 assert.ok(umbrella.some(p=>p.partLabel==='drip-tray-base'&&p.grounded));
 assert.ok(umbrella.filter(p=>p.partLabel==='slot-divider').length>=4);

 const pergola=assemblePublicFacilityParts('park-pergola-bench');
 assert.equal(pergola.filter(p=>p.partLabel==='pergola-plinth'&&p.grounded).length,4);
 assert.ok(pergola.filter(p=>p.partLabel==='pergola-rafter').length>=6);
 assert.ok(pergola.filter(p=>p.partLabel==='bench-seat-slat').length>=5);

 const ramp=assemblePublicFacilityParts('tactile-curb-ramp');
 assert.ok(ramp.filter(p=>p.partLabel==='ramp-segment').length>=4);
 assert.ok(ramp.filter(p=>p.partLabel==='ramp-flare').length>=8);
 assert.ok(ramp.filter(p=>p.partLabel==='tactile-warning-tile').length>=4);
});

test('street-furniture extensions support park-pergola-bench, sorting-bin-quad, bus-shelter-standard and retro-cast-lamp with slope grounding',()=>{
 for(const key of ['park-pergola-bench','sorting-bin-quad','bus-shelter-standard','retro-cast-lamp']){
  assert.ok(FURNITURE_PROFILES[key],`missing profile ${key}`);
  assert.ok(FURNITURE_VARIANTS[key],`missing variant ${key}`);
  assert.equal(FURNITURE_VARIANTS[key].estimated,true);
 }

 // resolveEnvironmentObject compatibility for bench & lamp variants
 const pergolaObj=resolveEnvironmentObject({id:'p1',kind:'bench',variant:'park-pergola-bench',x:10,z:20,yaw:0.4});
 const pergolaParts=environmentParts(pergolaObj);
 assert.ok(pergolaParts.filter(p=>p.grounded).length===8,'4 pergola plinths + 4 bench legs');
 const pergolaTop=Math.max(...pergolaParts.map(p=>p.from?Math.max(p.from[1],p.to[1]):p.position[1]+p.size[1]/2));
 near(pergolaTop,pergolaObj.dimensions.pergolaHeight);

 const retroLamp=resolveEnvironmentObject({id:'l1',kind:'lamp',variant:'retro-cast-lamp',x:15,z:25,yaw:1.1});
 const lampParts=environmentParts(retroLamp);
 assert.ok(lampParts.some(p=>p.role==='light'));
 assert.ok(lampParts.every(p=>!p.isPointLight));
 // Double-tier cap sits above lantern glass
 const lanternGlass=lampParts.find(p=>p.role==='light');
 const capParts=lampParts.filter(p=>p.role==='metal'&&p.position[1]>lanternGlass.position[1]+lanternGlass.size[1]/2);
 assert.ok(capParts.length>=3,'retro-cast-lamp should have double-tier cap + finial');

 // waste-bin & bus-shelter direct variant resolution, validation, parts, and slope grounding
 const binVar=resolveFurnitureVariant({kind:'waste-bin'});
 assert.equal(binVar.id,'sorting-bin-quad');
 const shelterVar=resolveFurnitureVariant({kind:'bus-shelter'});
 assert.equal(shelterVar.id,'bus-shelter-standard');

 assert.throws(()=>validateFurnitureDimensions({kind:'waste-bin',dimensions:{length:0,depth:0.4,height:1,binCount:4}}),RangeError);
 assert.throws(()=>validateFurnitureDimensions({kind:'bus-shelter',dimensions:{length:3,depth:1.5,height:0.1,canopyThickness:0.2}}),RangeError);
 assert.throws(()=>validateFurnitureDimensions({kind:'bench',dimensions:{...FURNITURE_PROFILES['park-pergola-bench'],pergolaHeight:0.5}}),RangeError);

 const slope=(x,z)=>12+0.03*x-0.02*z;
 for(const item of [
  pergolaObj,
  retroLamp,
  {id:'wb1',kind:'waste-bin',x:5,z:8,yaw:0.6,dimensions:FURNITURE_PROFILES['sorting-bin-quad'],form:binVar},
  {id:'bs1',kind:'bus-shelter',x:12,z:14,yaw:0.3,dimensions:FURNITURE_PROFILES['bus-shelter-standard'],form:shelterVar},
 ]){
  const grounded=groundFurniture(item,slope);
  assert.ok(Number.isFinite(grounded.y));
  assert.ok(grounded.support&&grounded.support.range>0);
  const gParts=furnitureParts(grounded);
  assert.ok(gParts.some(p=>p.grounded));
  assert.ok(gParts.every(p=>p.from||p.size.every(v=>Number.isFinite(v)&&v>0)));
 }
});

test('groundFacilityParts conforms grounded parts on gentle slopes and rejects steep or invalid terrain',()=>{
 const gentle=(x,z)=>5+0.025*x-0.015*z;
 for(const type of PUBLIC_FACILITY_TYPES){
  const raw=assemblePublicFacilityParts(type);
  const fit=groundFacilityParts(raw,{x:30,z:40,yaw:0.5},gentle);
  assert.ok(fit,`expected gentle slope grounding to succeed for ${type}`);
  assert.ok(fit.support.range>0);
  const fitted=assemblePublicFacilityParts(type,{support:fit.support});
  for(const p of fitted.filter(part=>part.grounded)){
   assert.ok(p.size[1]>0);
   assert.ok(Number.isFinite(p.position[1]));
  }
 }

 const steep=x=>x*0.6;
 assert.equal(groundFacilityParts(assemblePublicFacilityParts('bus-shelter'),{x:10,z:10,yaw:0},steep),null);
 assert.equal(groundFacilityParts(assemblePublicFacilityParts('drinking-fountain'),{x:10,z:10,yaw:0},()=>NaN),null);
});

test('generatePublicPocketNodes enforces ACTOR_BODY clearance, non-intrusion, and determinism with 0 PointLight',()=>{
 const roadA=makeRoad({id:'301',points:[{x:25,z:120},{x:285,z:120}]});
 const roadB=makeRoad({id:'302',points:[{x:25,z:240},{x:285,z:240}]});
 const baseEntry={
  originX:0,
  originZ:0,
  terrain:{size:400},
  roads:[roadA,roadB],
  landuse:[{kind:'park',sourceKey:'way/90',polygon:ring(0,180,400,320)}],
 };

 const res1=generatePublicPocketNodes(baseEntry,{heightAt:()=>0});
 const res2=generatePublicPocketNodes({...baseEntry,roads:[roadB,roadA]},{heightAt:()=>0});

 assert.ok(res1.nodes.length>=2,'should generate grouped pocket nodes on flat eligible roads');
 assert.ok(res1.facilities.length>=res1.nodes.length*3,'each pocket node should contain a group of facilities');
 assert.deepEqual(res1.nodes,res2.nodes,'pocket generation must be deterministic regardless of road order');
 assert.equal(res1.diagnostics.pointLightCount,0);

 // Verify ACTOR_BODY clearance from road centerline & metadata on every facility
 const clearance=ACTOR_BODY.radius+ACTOR_BODY.gap/2;
 for(const node of res1.nodes){
  assert.equal(node.estimated,true);
  assert.equal(node.pointLightCount,0);
  assert.ok(node.basis.length>10);
  const roadZ=node.sourceRoadId==='way/301'?120:240;
  for(const f of node.facilities){
   assert.equal(f.estimated,true);
   assert.equal(f.pointLightCount,0);
   assert.ok(Math.abs(f.z-roadZ)-f.bounds.halfAcross>=2.4/2+clearance-0.02,'must maintain ACTOR_BODY aisle clearance');
  }
 }

 // Water intrusion blocks placement
 const flooded=generatePublicPocketNodes(baseEntry,{
  heightAt:()=>0,
  water:[{sourceKey:'way/water',polygon:ring(0,0,400,400)}],
 });
 assert.equal(flooded.nodes.length,0);
 assert.ok((flooded.diagnostics.rejectedCounts.water??0)>0);

 // Building intrusion blocks placement
 const builtOver=generatePublicPocketNodes(baseEntry,{
  heightAt:()=>0,
  buildings:[{polygon:ring(0,0,400,400)}],
 });
 assert.equal(builtOver.nodes.length,0);
 assert.ok((builtOver.diagnostics.rejectedCounts.building??0)>0);

 // Ground opening intrusion blocks placement
 const openings=createSurfaceOpenings([{id:'subway-cut',layers:['ground'],polygon:ring(0,100,400,260)}]);
 const cut=generatePublicPocketNodes({...baseEntry,groundOpenings:openings},{heightAt:()=>0});
 assert.equal(cut.nodes.length,0);
 assert.ok((cut.diagnostics.rejectedCounts['ground-opening']??0)>0);

 // Reserved callback blocks placement
 const reservedRes=generatePublicPocketNodes(baseEntry,{heightAt:()=>0,reserved:()=>true});
 assert.equal(reservedRes.nodes.length,0);
 assert.ok((reservedRes.diagnostics.rejectedCounts.reserved??0)>0);

 // Occupied obstacle blocks overlapping placement
 const blocked=generatePublicPocketNodes(baseEntry,{
  heightAt:()=>0,
  occupied:[{x:200,z:180,halfX:200,halfZ:180}],
 });
 assert.equal(blocked.nodes.length,0);
 assert.ok((blocked.diagnostics.rejectedCounts.occupied??0)>0);

 // 0.1m x 0.1m tiny obstacle at 0.55m offset from park-pergola-bench center must be intercepted (water / building / ground-opening)
 const parkEntry={
  originX:0,
  originZ:0,
  terrain:{size:400},
  roads:[roadB],
  landuse:[{kind:'park',sourceKey:'way/90',polygon:ring(0,180,400,320)}],
 };
 const parkBaseline=generatePublicPocketNodes(parkEntry,{heightAt:()=>0,maxNodes:1});
 const pergolaBench=parkBaseline.facilities.find(f=>f.type==='park-pergola-bench');
 assert.ok(pergolaBench,'expected park-pergola-bench in park-rest-pocket');
 const bAlongX=Math.cos(pergolaBench.yaw),bAlongZ=-Math.sin(pergolaBench.yaw);
 const ox=pergolaBench.x+0.55*bAlongX;
 const oz=pergolaBench.z+0.55*bAlongZ;
 const tinySquare=ring(ox-0.05,oz-0.05,ox+0.05,oz+0.05);

 const tinyWater=generatePublicPocketNodes(parkEntry,{
  heightAt:()=>0,
  maxNodes:1,
  water:[{sourceKey:'way/tiny-water',polygon:tinySquare}],
 });
 assert.ok((tinyWater.diagnostics.rejectedCounts.water??0)>0,'0.1m water at 0.55m offset must trigger water rejection');
 assert.ok(tinyWater.facilities.every(f=>Math.hypot(f.x-pergolaBench.x,f.z-pergolaBench.z)>0.5),'blocked bench site must not be placed');

 const tinyBuilding=generatePublicPocketNodes(parkEntry,{
  heightAt:()=>0,
  maxNodes:1,
  buildings:[{polygon:tinySquare}],
 });
 assert.ok((tinyBuilding.diagnostics.rejectedCounts.building??0)>0,'0.1m building at 0.55m offset must trigger building rejection');
 assert.ok(tinyBuilding.facilities.every(f=>Math.hypot(f.x-pergolaBench.x,f.z-pergolaBench.z)>0.5),'blocked bench site must not be placed');

 const tinyOpenings=createSurfaceOpenings([{id:'tiny-open',layers:['ground'],polygon:tinySquare}]);
 const tinyOpenRes=generatePublicPocketNodes({...parkEntry,groundOpenings:tinyOpenings},{heightAt:()=>0,maxNodes:1});
 assert.ok((tinyOpenRes.diagnostics.rejectedCounts['ground-opening']??0)>0,'0.1m ground opening at 0.55m offset must trigger ground-opening rejection');
 assert.ok(tinyOpenRes.facilities.every(f=>Math.hypot(f.x-pergolaBench.x,f.z-pergolaBench.z)>0.5),'blocked bench site must not be placed');
});

test('generateExtendedPublicFacilities preserves generatePublicFurniture output while adding non-overlapping pocket nodes',()=>{
 const entry=makeFullEntry({
  roads:[makeRoad({id:'401',points:[{x:25,z:120},{x:355,z:120}]}),makeRoad({id:'402',points:[{x:25,z:250},{x:355,z:250}]})],
 });
 try{
  const opts={landuse:entry.landuse,heightAt:()=>0,roadHeightAt:()=>0};
  const baseOnly=generatePublicFurniture(entry,opts);
  const extended=generateExtendedPublicFacilities(entry,opts);

  assert.deepEqual(extended.objects,baseOnly.objects,'generateExtendedPublicFacilities must preserve base generatePublicFurniture objects 100%');
  assert.deepEqual(extended.diagnostics.base.counts,baseOnly.diagnostics.counts);
  assert.equal(extended.diagnostics.pointLightCount,0);
  assert.ok(extended.pocketNodes.length>0,'should also generate pocket nodes');
  assert.ok(extended.facilities.length>=extended.pocketNodes.length*3);

  // Ensure pocket facilities do not collide with base furniture objects
  for(const f of extended.facilities){
   for(const b of extended.objects){
    const dist=Math.hypot(f.x-b.x,f.z-b.z);
    assert.ok(dist>0.5,`pocket facility ${f.id} too close to base furniture ${b.id}`);
   }
  }
 }finally{
  entry.walkSurfaceIndex.dispose();
  disposeTree(entry.group);
 }
});
