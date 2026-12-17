import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {compileBuildingAppearance,FACADE_PATTERNS} from '../src/building-appearance.mjs';
import {createBuildingLevels} from '../src/building-levels.mjs';
import {applyFacadeUV,createBuildingGeometry,createBuildingKit} from '../src/building-facade.mjs';
import {createBuildingVolumeSet} from '../src/building-volumes.mjs';
import {sourceFacadeWalls} from '../src/facade-wall-plan.mjs';
import {createPixelPalette} from '../src/pixel-surfaces.mjs';
import {WUYI} from '../src/wuyi-data.mjs';
import {heiwadoCurvedFootprint} from '../src/wuyi-site.mjs';
import {WUYI_LEVELS,createWuyiLevelSchedules} from '../src/wuyi-levels.mjs';
import {WUYI_CLADDING,wuyiFacadeBands} from '../src/wuyi-place.mjs';
import {wuyiFacadeRegions} from '../src/wuyi-facades.mjs';
const near=(a,b,e=1e-5)=>assert.ok(Math.abs(a-b)<e,`${a} != ${b}`);
const levels=createBuildingLevels({id:'test',datum:'G',points:[{id:'G',kind:'floor',elevationMeters:0},{id:'F',kind:'floor',elevationMeters:4},{id:'R',kind:'cap',elevationMeters:10}]});
const definition=()=>({id:'library',source:'explicit test fixture; not a real facade',bands:[{id:'base',from:'G',to:'R',material:'stone'}],
 profiles:{street:[{from:'G',to:'R',material:'glass',module:{pattern:'glazing',floorHeight:{from:'G',to:'F'}}}]},
 faces:[{id:'front',profile:'street',a:[0,0],b:[12,0],normal:[0,-1],minAlong:2,maxAlong:10}]});
const dispose=root=>{const seen=new Set();root.traverse(o=>{if(o.geometry&&!seen.has(o.geometry)){seen.add(o.geometry);o.geometry.dispose();}});};

test('a physical module determines texture period, frame spacing and partial-face phase without mutating records',()=>{
 const d=definition(),before=JSON.stringify(d),plan=compileBuildingAppearance(d,{levels}),r=plan.regions[0];
 near(r.repeatWidth,9.6);near(r.repeatHeight,4);near(r.relief.vertical.spacing,2.4);near(r.uOriginMeters,3.2);
 assert.equal(r.uvFrame,'region');assert.equal(r.source,d.source);assert.equal(r.dimensionsEstimated,true);
 assert.equal(JSON.stringify(d),before);
 const patterns=structuredClone(FACADE_PATTERNS);patterns.glazing.bayWidth=3.1;patterns.glazing.columns=5;
 const updated=compileBuildingAppearance(d,{levels,patterns}).regions[0];near(updated.repeatWidth,15.5);near(updated.relief.vertical.spacing,3.1);near(updated.uOriginMeters,3.55);
});
test('named levels and explicit context resolve bands, light rows and labels in the same frame',()=>{
 const d=definition();d.profiles.street=[{from:{parameter:'entryTop'},to:'R',material:'stone',relief:{slots:{rows:[{id:'R',offset:-1}]}},labels:[{atHeight:{id:'F',offset:1}}]}];
 const r=compileBuildingAppearance(d,{levels,parameters:{entryTop:2}}).regions[0];near(r.minHeight,2);assert.deepEqual(r.relief.slots.rows,[9]);near(r.labels[0].atHeight,5);
});
test('bad levels, context, source, coverage, duplicate identities and conflicting module metrics fail',()=>{
 for(const edit of[d=>delete d.source,d=>d.bands[0].to='missing',d=>d.bands[0].from=1,d=>d.bands[0].to=9,d=>d.faces.push({...d.faces[0]}),d=>d.faces[0].profile='missing',d=>d.profiles.street[0].to={parameter:'unknown'},d=>d.profiles.street[0].module.pattern='unknown',d=>d.profiles.street[0].repeatWidth=6,d=>d.profiles.street[0].module.floorHeight=-1]){
  const d=definition();edit(d);assert.throws(()=>compileBuildingAppearance(d,{levels}),RangeError);
 }
 assert.throws(()=>compileBuildingAppearance(definition(),{levels,topMeters:11}),RangeError);
});
test('a raised body uses an explicit appearance base and never invents a ground floor',()=>{
 const p=compileBuildingAppearance({id:'raised',source:'fixture',bands:[{id:'upper',from:7,to:19,material:'atlas',repeatWidth:3,repeatHeight:4}]},{baseMeters:7,topMeters:19});
 assert.equal(p.bands.length,1);near(p.bands[0].minHeight,7);near(p.bands[0].maxHeight,19);
});
test('actual mall consumers share the compiler and retain independent material and level facts after a pitch edit',()=>{
 const changed=createWuyiLevelSchedules({ifsRetailPitch:7.1,heiwadoRetailPitch:5.1});
 for(const id of ['527545435','52072595']){
  const original=JSON.stringify(WUYI_CLADDING[id]),s=changed[id],bands=wuyiFacadeBands(id,s.topMeters,s),polygon=id==='52072595'?heiwadoCurvedFootprint(WUYI.features[id].polygon):WUYI.features[id].polygon;
  const regions=wuyiFacadeRegions({id,polygon,entry:{originX:-3072,originZ:0},heightMeters:s.topMeters,levels:s});
  assert.ok(bands.length&&regions.length);assert.ok([...bands,...regions].every(r=>r.appearanceVersion===1&&r.source&&r.levelScheduleId===s.id));
  near(bands.at(-1).maxHeight,s.topMeters);near(Math.max(...regions.map(r=>r.maxHeight)),s.topMeters);assert.equal(JSON.stringify(WUYI_CLADDING[id]),original);
  if(id==='527545435'){near(bands.find(b=>b.module).repeatHeight,7.1);assert.ok(regions.filter(r=>r.module).every(r=>Math.abs(r.repeatWidth/r.module.columns-r.relief.vertical.spacing)<1e-8));}
 }
});
test('the volume renderer puts texture grid lines at the actual interior frame centres',()=>{
 const p=compileBuildingAppearance(definition(),{levels}),material=new THREE.MeshBasicMaterial({side:THREE.DoubleSide}),materials={stone:material,glass:material,pavement:material,facadeMetal:material};
 const set=createBuildingVolumeSet({building:{id:'test'},entry:{originX:0,originZ:0},heightMeters:10,baseElevation:0,volumes:[{id:'body',polygon:[[0,0],[12,0],[12,8],[0,8]],minHeight:0,maxHeight:10}],bands:p.bands,facadeRegions:p.regions,materials});set.updateMatrixWorld(true);
 const region=set.children.find(o=>o.userData.appearance?.band==='front-0'),bars=set.children.filter(o=>o.userData.facadeRelief?.kind==='vertical'&&o.userData.facadeRelief.minAlong>2.2&&o.userData.facadeRelief.maxAlong<9.8);assert.ok(bars.length>=2);
 for(const bar of bars){const d=bar.userData.facadeRelief,x=(d.minAlong+d.maxAlong)/2,hit=new THREE.Raycaster(new THREE.Vector3(x,5,-1),new THREE.Vector3(0,0,1),0,2).intersectObject(region)[0];assert.ok(hit);near(hit.uv.x*FACADE_PATTERNS.glazing.columns,Math.round(hit.uv.x*FACADE_PATTERNS.glazing.columns));}
 assert.equal(set.userData.collisionFootprints.length,1);near(set.userData.collisionFootprints[0].maxY,10);dispose(set);material.dispose();
});
test('real curved podium motifs stay continuous across smooth facets under source reversal and chunk translation',()=>{
 const polygon=heiwadoCurvedFootprint(WUYI.features['52072595'].polygon);let inspected=0;
 for(const reverse of [false,true])for(const origin of [{originX:0,originZ:0},{originX:-3072,originZ:0}]){
  const ring=(reverse?[...polygon].reverse():polygon).map(([x,z])=>[x-origin.originX,z-origin.originZ]),walls=sourceFacadeWalls([ring]);
  const g=createBuildingGeometry({polygon:reverse?[...polygon].reverse():polygon},origin,{heightMeters:40}).geometry;applyFacadeUV(g,{rings:[ring],dimensions:{heightMeters:40},rules:{bayWidth:1.2,floorHeight:4,roofShade:.79},repeatHeightMeters:1.2});
  const p=g.attributes.position,n=g.attributes.normal,u=g.attributes.uv;
  for(const wall of walls)for(const point of [wall.a,wall.b]){
   const neighbours=walls.filter(w=>[w.a,w.b].some(q=>Math.hypot(q[0]-point[0],q[1]-point[1])<1e-5));
   if(neighbours.length!==2||neighbours[0].runId!==neighbours[1].runId)continue;
   const values=[];for(let i=0;i<p.count;i++)if(Math.abs(n.getY(i))<.5&&Math.abs(p.getY(i))<1e-5&&Math.hypot(p.getX(i)-point[0],p.getZ(i)-point[1])<.0003)values.push(u.getX(i));
   if(values.length>1){near(Math.max(...values),Math.min(...values),.001);inspected++;}
  }g.dispose();
 }
 assert.ok(inspected>50);
});
test('ordinary different building families consume compiled ground and upper bands without adding geometry or changing factual inputs',()=>{
 const surfaces=createPixelPalette(),kit=createBuildingKit({surfaces});
 for(const [family,height,count]of [['apartments',18,6],['school',15,5],['warehouse',12,2]]){
  const b={id:family,height,polygon:[[0,0],[13.8,0],[13.8,9],[0,9]],assetSource:{key:`way/${family}`,tags:{building:family,'building:levels':String(count)}}},before=JSON.stringify(b),g=createBuildingGeometry(b,{originX:0,originZ:0}).geometry,m=kit.create(b,g,0,{originX:0,originZ:0});
  assert.equal(m.userData.building.appearanceVersion,1);assert.deepEqual(m.userData.building.appearanceBands.map(b=>b.id),['ground','upper']);near(m.userData.building.appearanceBands.at(-1).maxHeight,height);assert.equal(JSON.stringify(b),before);m.geometry.dispose();
 }kit.dispose();surfaces.dispose();
});
