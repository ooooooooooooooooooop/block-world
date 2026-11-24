import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import {createWalkSurfaceIndex,walkSurfaceAt,walkFootprintFits} from '../src/walk-spaces.mjs';
import {prepareRoadSection,ROAD_SECTION_DEFAULTS} from '../src/road-sections.mjs';
import {spanningPublicDecks,assembleSpanningPublicDeck,sourceAreaBindings} from '../src/spanning-decks.mjs';
const root=new URL('../',import.meta.url),input=JSON.parse(fs.readFileSync(new URL('data/chunks/3_-1.json',root),'utf8'));
const config={sourceId:'708297569',shoreRoads:['389257508','638722035'],shoreNodes:[[6655624706,6655624707],[6655624714,6655624713]],minimumSpan:180,maximumSpan:350,baySpacing:5,pierFractions:[49.54/224,(49.54+120)/224],levelProfile:{lowerDepth:1.5,rise:[[0,0],[49.54/224,6],[(49.54+120)/224,6],[1,0]],plantingBands:[{left:.17,right:.28,start:.03,spacing:.105,length:.09,count:9},{left:.59,right:.7,start:.03,spacing:.105,length:.09,count:9}],approaches:[{road:'389257508',hint:[3560.4,-691.68],via:[[3562.5,-699],[3569,-706],[3574,-711]],t:.1},{road:'638722035',hint:[3781.59,-748.06],via:[[3774,-746],[3768,-748],[3763,-753]],t:.9}]}};
function entry(){const e={key:input.key,originX:3*1024,originZ:-1024,terrain:{size:1024},group:new THREE.Group()};e.group.position.set(e.originX,0,e.originZ);e.roads=input.roads.filter(r=>config.shoreRoads.includes(r.id)).map(r=>prepareRoadSection({...r,points:r.points.map(p=>({x:p[0],y:p[1],z:p[2]}))},e));return e;}
function build(){const e=entry(),area=spanningPublicDecks(input,e,[config])[0],mat=new THREE.MeshBasicMaterial(),made=assembleSpanningPublicDeck(area,e,{lower:mat,upper:mat,planting:mat,frame:mat,brace:mat,pier:mat,rail:mat,underside:mat,marking:mat},input.water[0]);e.walkSurfaceIndex=createWalkSurfaceIndex(e.group);return{e,area,made,dispose(){e.walkSurfaceIndex.dispose();e.group.traverse(o=>o.geometry?.dispose());mat.dispose();}};}
test('source footprint binds four distinct bank nodes and variable profiles remain labelled estimates',()=>{
 const areas=spanningPublicDecks(input,entry(),[config]);assert.equal(areas.length,1);const a=areas[0];assert.deepEqual(a.anchors.map(x=>x.id),[6655624706,6655624707,6655624714,6655624713]);
 for(const anchor of a.anchors)assert.ok(Math.abs(a.height(anchor.point.x,anchor.point.z)-anchor.point.y)<.005);
 assert.equal(a.interior.length,21);assert.equal(a.spanKind,'two-level-truss');assert.match(a.heightBasis,/not surveyed/);assert.equal(a.rise(0),0);assert.equal(a.rise(.5),6);assert.equal(a.rise(1),0);
});
test('missing source identity, bank mismatch, missing water and invalid profile are rejected',()=>{
 const clone=()=>structuredClone(input),badIdentity=clone();badIdentity.roads.find(r=>r.id==='389257508').nativeNodeIds=badIdentity.roads.find(r=>r.id==='389257508').nativeNodeIds.map(id=>id===6655624706?null:id);assert.equal(spanningPublicDecks(badIdentity,entry(),[config]).length,0);
 const badPosition=clone(),bank=badPosition.roads.find(r=>r.id==='389257508'),i=bank.nativeNodeIds.indexOf(6655624706);bank.points[i][0]+=.2;assert.equal(spanningPublicDecks(badPosition,entry(),[config]).length,0);
 const dry=clone();dry.water=[];assert.equal(spanningPublicDecks(dry,entry(),[config]).length,0);assert.equal(spanningPublicDecks(input,entry(),[{...config,sourceId:'not-the-source'}]).length,0);assert.equal(spanningPublicDecks(input,entry(),[{...config,baySpacing:0}]).length,0);
 const badProfile=structuredClone(config);badProfile.levelProfile.rise=[[0,0],[.5,6],[.5,5],[1,0]];assert.equal(spanningPublicDecks(input,entry(),[badProfile]).length,0);const badEnd=structuredClone(config);badEnd.levelProfile.rise[0][1]=1;assert.equal(spanningPublicDecks(input,entry(),[badEnd]).length,0);const badApproach=structuredClone(config);badApproach.levelProfile.approaches[0].side=2;assert.equal(spanningPublicDecks(input,entry(),[badApproach]).length,0);
});
test('two variable finished decks and two photo-informed approaches share body support',()=>{
 const {e,area,made,dispose}=build();try{
  for(let i=3;i<18;i++){const p=area.interior[i],expected=area.height(p.x,p.z)+ROAD_SECTION_DEFAULTS.surfaceY-config.levelProfile.lowerDepth,lower=walkSurfaceAt([e],p.x,p.z,expected),upper=walkSurfaceAt([e],p.x,p.z,p.y);assert.ok(lower&&upper);assert.ok(Math.abs((upper.y-lower.y)-(config.levelProfile.lowerDepth+area.rise(i/20)))<.1);assert.ok(walkFootprintFits([e],p.x,p.z,lower.y,.525,{maxStep:.2}));}
  assert.equal(e.walkConnections.length,3);const lower=e.walkConnections.find(c=>c.id==='spanning-lower:708297569');assert.ok(lower&&lower.points.length<60&&lower.points[0].roadAccess&&lower.points.at(-1).roadAccess);assert.ok(!lower.points.some(p=>p.nativeNodeId));assert.equal(e.walkConnections.filter(c=>c.id.startsWith('spanning-upper:')).length,2);assert.equal(made.piers.length,4);assert.ok(made.posts>40&&made.rails>40);
  for(const p of lower.points.slice(1,-1))assert.ok(walkFootprintFits([e],p.x,p.z,p.y,.525,{maxStep:.2}),'full footprint on '+p.x+','+p.z);
 }finally{dispose();}
});
test('overlapping approach and host surfaces are aligned to the rendered host cap',()=>{
 const {e,dispose}=build();try{let overlap=0;for(let x=3578.8;x<=3580.4;x+=.4){const candidates=e.walkSurfaceIndex.candidates(x,-726.02),host=candidates.find(c=>c.id.endsWith('708297569-lower')),spur=candidates.find(c=>c.id.includes('photo-spur:708297569:0'));if(!host||!spur)continue;overlap++;assert.ok(Math.abs(host.y-spur.y)<.005,`misaligned surfaces ${host.y} and ${spur.y}`);}assert.ok(overlap>=4);}finally{dispose();}
});
test('source area edges survive resampling between original identities',()=>{
 const area={sourceKey:'way/example',anchors:[{id:1,point:{x:0,z:0}}],boundaryNodeIds:[1,null,2,null,null,3,1]},r=sourceAreaBindings([area]);assert.deepEqual([...r.nativeAreaEdges.keys()].sort(),['1/2','1/3','2/3']);assert.deepEqual(r.nativeAreaNodes.get('way/example#1'),{id:1,x:0,z:0});
});


