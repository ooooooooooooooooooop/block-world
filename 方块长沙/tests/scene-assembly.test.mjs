import {createSiteGrading,heritageGradingFields} from '../src/site-grading.mjs';
import {sampleBaseTerrain} from '../src/world.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {compileLandscapeAssembly} from '../src/landscape-assembly.mjs';
import {landscapeSitesForEntry} from '../src/landscape-sites.mjs';
import {readGroundCover} from '../src/ground-cover.mjs';
import {resolveEnvironmentObject,environmentParts,environmentColliders,createEnvironmentKit} from '../src/environment-objects.mjs';
import {frontageFramePlan} from '../src/retail-frontage.mjs';
import {heritageSitesForEntry} from '../src/heritage-sites.mjs';
import {createHeritageKit,HERITAGE_ASSEMBLY_VERSION} from '../src/heritage-kit.mjs';
import {sampleTerrain,hitsFurniture} from '../src/world.mjs';
import {curvedRoofGeometry} from '../src/heritage-roofs.mjs';
const read=p=>JSON.parse(readFileSync(p,'utf8')),pois=read('data/pois.json').records;
const input=()=>({entry:{originX:0,originZ:0,terrain:{size:100}},data:{roads:[],buildings:[],water:[]},cover:{layerAt:()=> 'tree'},sites:[{id:'test',objectId:'site:test',centre:{x:50,z:50},source:'https://example.org/source',epoch:'photo',basis:'test reconstruction',fields:[{id:'grove',radius:[45,40],spacing:9,kind:'tree',profile:'woodland-tree',variant:'mature-broadleaf',height:[14,19],crown:[10,13],clearRadius:8,cover:['tree']}],rocks:[]}],heightAt:(x,z)=>x*.03-z*.01});
test('roof top/underside material allocation retains every original triangle and silhouette without an added eave band',()=>{
 const profile=[{halfU:5,halfV:5,y:4.65,cornerLift:.85},{halfU:4.3,halfV:4.3,y:4.8,cornerLift:.21},{halfU:1.85,halfV:1.85,y:6.5}],a=curvedRoofGeometry(profile),b=curvedRoofGeometry(profile,{materialFaces:true});
 const triangles=g=>{const p=g.attributes.position;return Array.from({length:p.count/3},(_,j)=>[0,1,2].map(k=>[p.getX(j*3+k),p.getY(j*3+k),p.getZ(j*3+k)].join(',')).join('|')).sort();};assert.deepEqual(triangles(a),triangles(b));a.computeBoundingBox();b.computeBoundingBox();assert.ok(a.boundingBox.equals(b.boundingBox));assert.equal(b.groups.length,2);assert.equal(b.groups.reduce((n,g)=>n+g.count,0),b.attributes.position.count);a.dispose();b.dispose();
});
test('landscape allocation preserves water/building regions and full public corridor width, not just path vertices',()=>{
 const a=input();a.data.roads=[{width:4,points:[[0,0,50],[100,0,50]]}];a.data.water=[{polygon:[[20,15],[40,15],[40,40],[20,40]]}];a.data.buildings=[{polygon:[[60,60],[80,60],[80,85],[60,85]]}];
 const made=compileLandscapeAssembly(a);assert.ok(made.objects.length>15);for(const o of made.objects){assert.ok(Math.abs(o.z-50)>3.05);assert.ok(!(o.x>=20&&o.x<=40&&o.z>=15&&o.z<=40));assert.ok(!(o.x>=60&&o.x<=80&&o.z>=60&&o.z<=85));assert.equal(o.y,a.heightAt(o.x,o.z));assert.equal(o.source.state,'photo-informed-estimate');}assert.ok(made.evidence.rejected.publicOrBuilt>0);
});
test('deterministic source fields keep one identity across chunk partition and do not edit terrain or input records',()=>{
 const a=input(),before=JSON.stringify(a.data),full=compileLandscapeAssembly(a).objects;
 const left=compileLandscapeAssembly({...a,entry:{...a.entry,terrain:{size:50}}}).objects,right=compileLandscapeAssembly({...a,entry:{...a.entry,originX:50,terrain:{size:50}}}).objects;
 const bottomFull=full.filter(o=>o.z<50),ids=[...left,...right].map(o=>o.id).sort();assert.deepEqual(ids,bottomFull.map(o=>o.id).sort());assert.equal(new Set(ids).size,ids.length);assert.equal(JSON.stringify(a.data),before);assert.deepEqual(compileLandscapeAssembly(a).objects,full);
});
test('tree-cover masks and observed view reservations reject estimation without moving mapped source positions',()=>{
 const a=input();a.cover={layerAt:(x,z)=>x<50?'tree':'built'};a.sites[0].viewReservations=[{a:{x:50,z:50},b:{x:20,z:50},width:7}];const p=compileLandscapeAssembly(a);assert.ok(p.objects.length);assert.ok(p.objects.every(o=>o.x<50));assert.ok(p.evidence.rejected.outsideCover>0);assert.equal(p.evidence.sourceTreeIdentitiesPreserved,true);assert.equal(p.evidence.terrainEdited,false);
});
test('mapped source crowns have priority over estimated field stems without moving or relabelling the source',()=>{
 const a=input(),first=compileLandscapeAssembly(a).objects[0],source=Object.freeze({id:'node/42',x:first.x,z:first.z,crownRadius:3}),snapshot=JSON.stringify(source),r=compileLandscapeAssembly({...a,sourceCrownOverlap:(p,r)=>Math.hypot(p.x-source.x,p.z-source.z)<r+source.crownRadius});assert.ok(r.evidence.rejected.mappedSource>0);assert.ok(r.objects.every(o=>Math.hypot(o.x-source.x,o.z-source.z)>=o.dimensions.crownDiameter/2+3));assert.equal(JSON.stringify(source),snapshot);
});
test('rock components embed in the same terrain and their exact rendered boxes supply occupancy',()=>{
 const a=input();a.sites[0].fields=[];a.sites[0].rocks=[{offset:[20,20],width:4,height:2,depth:3}];const r=compileLandscapeAssembly(a).objects[0],o=resolveEnvironmentObject(r),parts=environmentParts(o),colliders=environmentColliders(o,{baseElevation:o.y});assert.equal(parts.length,3);assert.equal(colliders.length,3);assert.ok(o.y<a.heightAt(o.x,o.z));const e={furniture:colliders};assert.equal(hitsFurniture(e,o.x,o.z,o.y+.1),true);assert.equal(hitsFurniture(e,o.x+10,o.z,o.y+.1),false);
});
test('real mountain and river recipes use the same compiler with different source masks and estimated dimensions',()=>{
 const counts=[];for(const key of ['-7_1','-4_1','-5_3']){const d=read('data/chunks/'+key+'.json'),[ix,iz]=key.split('_').map(Number),entry={key,ix,iz,originX:ix*1024,originZ:iz*1024,terrain:d.terrain};const sites=landscapeSitesForEntry(pois,entry),made=compileLandscapeAssembly({entry,data:d,cover:readGroundCover(d.groundCover,1024),sites,heightAt:(x,z)=>sampleTerrain(entry,x,z)});counts.push(made.objects.length);assert.ok(made.evidence.fields.length);assert.ok(made.objects.every(o=>o.x>=entry.originX&&o.x<entry.originX+1024));}assert.ok(counts[0]>50);assert.ok(counts.slice(1).some(n=>n>0));
});
test('mature canopy, understorey and rock share instancing/metre UV ownership while solid parts retain their own dimensions',()=>{
 const rows=[{id:'a',x:0,z:0,y:0,kind:'tree',profile:'woodland-tree',variant:'mature-broadleaf'},{id:'b',x:12,z:0,y:1,kind:'shrub',profile:'understorey'},{id:'c',x:20,z:0,y:2,kind:'rock',profile:'rock-outcrop'}],entry={originX:0,originZ:0,group:new THREE.Group()},kit=createEnvironmentKit({materialFor:()=>new THREE.MeshBasicMaterial()});
 const made=kit.build(entry,rows);assert.equal(made.objects.length,3);assert.ok(made.batches.every(b=>b.instances>0));assert.equal(entry.furniture.filter(f=>f.environmentId==='a').length,1);assert.equal(entry.furniture.filter(f=>f.environmentId==='c').length,3);assert.ok(environmentParts(made.objects[0]).length>15);entry.group.traverse(o=>o.geometry?.dispose());kit.dispose();
});
test('shared storefront divisions preserve door headroom and maximum pane span for both wide stores and narrow court bays',()=>{
 for(const width of[4.3,62]){const p=frontageFramePlan({width,bottom:.1,top:4.1,spacing:2.65,transoms:[.35,.7],door:{x:0,width:2.8,height:3.2}});assert.ok(p.maximumSpacing<=2.65);assert.ok(p.vertical.filter(b=>Math.abs(b.x)<1.4).every(b=>b.bottom>=3.2));assert.ok(p.horizontal.filter(b=>b.bottom<3.2).every(b=>Math.abs(b.x)-b.width/2>=1.4-1e-8));}assert.throws(()=>frontageFramePlan({width:4,bottom:0,top:3,door:{x:2,width:3,height:2}}),/dimensions/);
});
test('two actual heritage instances carry distinct front axes and palettes through the same unchanged metre schedules',()=>{
 for(const key of ['-7_1','-4_1']){const d=read('data/chunks/'+key+'.json'),[ix,iz]=key.split('_').map(Number),e={key,ix,iz,originX:ix*1024,originZ:iz*1024,terrain:d.terrain,group:new THREE.Group()};const sites=heritageSitesForEntry(e,d,pois,(x,z)=>sampleTerrain(e,x,z)),kit=createHeritageKit({signs:false});e.siteGrading=createSiteGrading(heritageGradingFields(sites,d),e,(x,z)=>sampleBaseTerrain(e,x,z));const {group,evidence}=kit.assemble(sites[0],e,(x,z)=>sampleTerrain(e,x,z));assert.equal(evidence.assemblyVersion,HERITAGE_ASSEMBLY_VERSION);assert.equal(evidence.claims.selected.heightMeters,key==='-7_1'?12:32);assert.equal(evidence.appearance.frontAxis,key==='-7_1'?'u':'v');const sign=group.getObjectByName(evidence.id+':sign-1');sign.geometry.computeBoundingBox();const centre=sign.geometry.boundingBox.getCenter(new THREE.Vector3()).add(sign.position);assert.ok(Math.abs(key==='-7_1'?centre.x:centre.z)>1);assert.ok(Math.abs(key==='-7_1'?centre.z:centre.x)<1e-6);assert.ok(group.children.filter(o=>o.name.endsWith('-roof')).every(o=>Array.isArray(o.material)&&o.geometry.groups.length===2));assert.ok(!group.children.some(o=>o.name.endsWith('painted-eave')));if(key==='-4_1')assert.ok(group.children.some(o=>o.name.includes('panel-top')));group.traverse(o=>o.geometry?.dispose());kit.dispose();}
});
