import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingLevels,levelElevation,bindRetailLevels,finishedFloorAnchor} from '../src/building-levels.mjs';
import {createWuyiLevelSchedules,IFS_LEVELS,HEIWADO_LEVELS} from '../src/wuyi-levels.mjs';
import {APPLE_RETAIL,HEIWADO_RETAIL,wuyiFacadeBands} from '../src/wuyi-place.mjs';
import {IFS_STREET_RETAIL} from '../src/wuyi-retail.mjs';
import {WUYI} from '../src/wuyi-data.mjs';
import {wuyiFacadeRegions} from '../src/wuyi-facades.mjs';
import {retailEdgeForSpan,recessRetailFrontage,composeRetailShell,alignRetailToLevels} from '../src/retail-frontage.mjs';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
const definition=()=>({id:'nonuniform',datum:'G',points:[{id:'B2',kind:'floor',elevationMeters:-4},
 {id:'G',kind:'floor',elevationMeters:0},{id:'M',kind:'floor',elevationMeters:4.5},
 {id:'F3',kind:'floor',elevationMeters:7.25},{id:'R',kind:'cap',elevationMeters:10.5}]});

test('named levels preserve nonuniform metre spans and skipped labels without inferring floor numbers',()=>{
 const input=definition(),snapshot=JSON.stringify(input),s=createBuildingLevels(input);
 assert.equal(levelElevation(s,'M'),4.5);assert.equal(levelElevation(s,'F3'),7.25);assert.equal(s.topMeters,10.5);
 assert.equal(levelElevation(s,'B2'),-4);assert.equal(JSON.stringify(input),snapshot);
 assert.ok(Object.isFrozen(s.points[0]));input.points[1].elevationMeters=2;assert.equal(levelElevation(s,'G'),0);
});
test('invalid schedules, duplicate identities, reversed elevations and a shifted datum fail explicitly',()=>{
 const variants=[null,{...definition(),points:[]}, {...definition(),datum:'missing'},
  {...definition(),points:definition().points.map(p=>({...p,elevationMeters:p.elevationMeters+1}))}];
 for(const change of[{id:'G'},{elevationMeters:Infinity},{elevationMeters:-5},{kind:'unknown'}]){
  const d=definition();Object.assign(d.points[2],change);variants.push(d);
 }
 for(const input of variants)assert.throws(()=>createBuildingLevels(input),/level/);
});
test('finish offsets reference an existing level and never parse a signposted label into metres',()=>{
 const s=createBuildingLevels(definition());assert.equal(levelElevation(s,{id:'M',offset:.25}),4.75);
 for(const ref of['3','F2',null,{id:'M',offset:NaN}])assert.throws(()=>levelElevation(s,ref),/level/);
});
test('retail spans derive distinct floor heights, double-height rooms and inset facade tops from one schedule',()=>{
 const s=createBuildingLevels(definition()),record={levelSpan:{from:'G',to:'F3',floorRefs:['G','M']}},original=JSON.stringify(record),bound=bindRetailLevels(record,s);
 assert.deepEqual(bound.verticalSpan.floors,[{id:'G',bottom:0,top:4.5},{id:'M',bottom:4.5,top:7.25}]);
 assert.equal(bound.storeyHeight,4.5);assert.equal(bound.verticalSpan.heightMeters,7.25);assert.equal(JSON.stringify(record),original);
 const hall=bindRetailLevels({levelSpan:{from:'G',to:'F3',floorRefs:['G'],topInset:.5}},s);
 assert.deepEqual(hall.verticalSpan.floors,[{id:'G',bottom:0,top:6.75}]);
});
test('invalid level spans and floor boundaries fail before producing a storefront',()=>{
 const s=createBuildingLevels(definition());
 for(const span of[{from:'G',to:'missing'},{from:'M',to:'G'}, {from:'G',to:'R',floorRefs:['M']},
  {from:'G',to:'R',floorRefs:'G'}, {from:'G',to:'R',floorRefs:['G','G']},
  {from:'G',to:'M',floorRefs:['G','F3']},{from:'G',to:'R',topInset:-1},{from:'G',to:'R',topInset:11}])
  assert.throws(()=>bindRetailLevels({levelSpan:span},s),/level|floor/);
});
test('IFS retains conflicting source claims and terrace identity separately from its estimated model top',()=>{
 assert.equal(IFS_LEVELS.points.filter(p=>p.kind==='floor').length,6);assert.equal(IFS_LEVELS.points.find(p=>p.id==='L7').kind,'terrace');
 assert.deepEqual(IFS_LEVELS.sourceClaims.slice(0,3).map(c=>c.levels),[10,6,7]);
 assert.equal(IFS_LEVELS.sourceClaims[0].heightMeters,60);assert.equal(IFS_LEVELS.dimensionsEstimated,true);
 near(IFS_LEVELS.topMeters,46.2);assert.equal(HEIWADO_LEVELS.topMeters,40);
});
test('one pitch change reaches both malls, all five IFS shop spans and facade boundaries while preserving plan records',()=>{
 const changed=createWuyiLevelSchedules({ifsRetailPitch:7.1,heiwadoRetailPitch:5.1}),ifs=changed['527545435'],hei=changed['52072595'];
 for(const record of[APPLE_RETAIL,...IFS_STREET_RETAIL]){
  const bound=bindRetailLevels(record,ifs);near(bound.verticalSpan.maxHeightMeters-record.verticalSpan.maxHeightMeters,1);
  assert.equal(bound.source,record.source);assert.equal(bound.doorWidth,record.doorWidth);assert.deepEqual(bound.sourceSpan,record.sourceSpan);
 }
 const uniqlo=bindRetailLevels(HEIWADO_RETAIL,hei);near(uniqlo.verticalSpan.maxHeightMeters,15.3);near(uniqlo.verticalSpan.floors[1].bottom,5.1);
 const bands=wuyiFacadeBands('527545435',ifs.topMeters,ifs);near(bands.find(b=>b.id==='middle-panels').maxHeight,28.4);
 const regions=wuyiFacadeRegions({id:'527545435',polygon:WUYI.features['527545435'].polygon,entry:{originX:-3072,originZ:0},heightMeters:ifs.topMeters,levels:ifs});
 near(regions.find(r=>r.id==='ifs-west-3').minHeight,28.4);near(Math.max(...regions.map(r=>r.maxHeight)),49.7);
});
test('uneven terrain changes entry clear height while adjacent storefront caps share the same absolute level',()=>{
 const polygon=WUYI.features['527545435'].polygon,records=IFS_STREET_RETAIL.slice(0,2),requests=records.map(record=>{const edge=retailEdgeForSpan(polygon,record.sourceSpan);return{edge,record:{...record,from:edge.from,to:edge.to}};});
 let index=0;const shell=composeRetailShell(polygon,requests,{baseElevation:62.5,ceilingHeight:26.4,floorAt:()=>62.5+(index++?1.1:0)});
 for(const f of shell.frontages){near(f.floorElevation+f.height,75.7);near(f.floorElevation+f.verticalFloors[1].offset,69.1);}
 near(shell.frontages[0].height-shell.frontages[1].height,1.1);
 assert.equal(shell.volumes.filter(v=>v.minHeight>0).length,1);
});
test('nonuniform upper slabs stay at their building datum after an entry elevation change',()=>{
 const polygon=WUYI.features['527545435'].polygon,original=IFS_STREET_RETAIL[0],s=createBuildingLevels(definition());
 const record=bindRetailLevels({...original,levelSpan:{from:'G',to:'F3',floorRefs:['G','M']}},s),edge=retailEdgeForSpan(polygon,record.sourceSpan);
 const retail=recessRetailFrontage(polygon,edge,{...record,from:edge.from,to:edge.to});
 alignRetailToLevels(retail,{baseElevation:100,floorElevation:101});
 assert.deepEqual(retail.verticalFloors,[{id:'G',offset:0,height:3.5},{id:'M',offset:3.5,height:2.75}]);near(retail.height,6.25);
 assert.throws(()=>alignRetailToLevels(retail,{baseElevation:100,floorElevation:108}),/level span/);
 assert.throws(()=>alignRetailToLevels(retail,{baseElevation:NaN,floorElevation:100}),/datum/);
});


test('finished floor anchors preserve the cross section and support underground datums or a thin visible surface',()=>{
 const a=finishedFloorAnchor({id:'B2:finish',level:'B2',datumElevation:-4,bottom:.015,thickness:.065});assert.equal(a.y,-3.92);assert.equal(a.bottomY,-3.985);assert.equal(a.offset,.08);assert.equal(a.level,'B2');assert.ok(Object.isFrozen(a));
 const deck=finishedFloorAnchor({id:'deck',datumElevation:12,bottom:-.18,thickness:.22});assert.equal(deck.y,12.04);
 for(const patch of[{id:''},{datumElevation:Infinity},{bottom:NaN},{thickness:-1},{thickness:NaN}])assert.throws(()=>finishedFloorAnchor({id:'bad',datumElevation:1,...patch}),/finished floor/);
});
