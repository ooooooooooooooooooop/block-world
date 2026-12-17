import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import {resolveEnvironmentObject,environmentParts,environmentColliders,createEnvironmentKit,ENVIRONMENT_PROFILES,FURNITURE_VARIANTS,furnitureEmitters} from '../src/environment-objects.mjs';
import {groundFurniture} from '../src/street-furniture.mjs';
import {furnitureAtStation,furniturePlacementAllowed,streetFurnitureSite} from '../src/street-furniture-sites.mjs';
import {createEnvironmentLighting} from '../src/environment-lighting.mjs';
import {sampleTerrain} from '../src/world.mjs';
const near=(a,b,t=1e-6)=>assert.ok(Math.abs(a-b)<t,`${a} vs ${b}`),record=(kind,extra={})=>({id:'fixture',kind,x:-10,z:15,y:30,...extra}),chunk=JSON.parse(readFileSync('data/chunks/-7_-5.json','utf8')),entry=()=>({key:'-7_-5',originX:-7168,originZ:-5120,terrain:{...chunk.terrain,heights:chunk.terrain.heights.flat()},group:new T.Group(),furniture:[]}),site=()=>{const e=entry();return streetFurnitureSite(e,chunk,(x,z)=>sampleTerrain(e,x,z));};
test('finished seat top, back and armrest are explicit dimensions rather than added board thickness',()=>{
 for(const variant of['slatted-bench','park-armrest-bench','stone-seat-wall'])for(const scale of[.7,1,1.4]){const o=resolveEnvironmentObject(record('bench',{variant,scale,dimensions:{seatHeight:.45,seatThickness:.05}})),p=environmentParts(o),seat=p.filter(p=>!p.from&&((p.role==='wood'&&p.position[1]<.45*scale)||variant==='stone-seat-wall'));
  near(Math.max(...seat.map(p=>p.position[1]+p.size[1]/2)),.45*scale);if(variant==='park-armrest-bench')assert.ok(p.some(p=>p.role==='metal'&&!p.from&&Math.abs(p.position[1]+p.size[1]/2-(.45+.22)*scale)<1e-6));assert.ok(p.filter(p=>p.solid).length>0);
 }
 for(const dimensions of[{seatHeight:.04,seatThickness:.06},{slatCount:2.3},{legInset:1}])assert.throws(()=>resolveEnvironmentObject(record('bench',{dimensions})),RangeError);
});
test('level seat and actual support legs share slope contacts and collider heights at arbitrary rotation and scale',()=>{
 const h=(x,z)=>30+.06*x-.03*z;for(const yaw of[0,.8,2.2])for(const scale of[.8,1.4]){const o=groundFurniture(resolveEnvironmentObject(record('bench',{yaw,scale,variant:'park-armrest-bench'})),h),p=environmentParts(o),solids=environmentColliders(o,{baseElevation:o.y});assert.ok(o.support.range>0);assert.equal(Object.keys(o.support.bottomOffsets).length,4);
  for(const q of p.filter(p=>p.grounded)){const c=Math.cos(yaw),s=Math.sin(yaw),heights=[];for(const dx of[-q.size[0]/2,q.size[0]/2])for(const dz of[-q.size[2]/2,q.size[2]/2])heights.push(h(o.x+c*(q.position[0]+dx)+s*(q.position[2]+dz),o.z-s*(q.position[0]+dx)+c*(q.position[2]+dz)));near(o.y+q.position[1]-q.size[1]/2,Math.max(...heights));}
  const seat=solids.filter(c=>Math.abs(c.maxY-(o.y+o.dimensions.seatHeight*scale))<1e-6);assert.ok(seat.length>=5);assert.ok(solids.every(c=>c.minY<c.maxY&&c.physicalSize.every(v=>v>0)));
 }assert.throws(()=>groundFurniture(resolveEnvironmentObject(record('bench')),()=>null),RangeError);
});
test('every light source derives from the rotated scaled underside of its visible head',()=>{
 for(const variant of['double-head','flat-cap','park-straight-arm','park-curved-arm'])for(const yaw of[0,.7,Math.PI])for(const scale of[.8,1.4]){const o=resolveEnvironmentObject(record('lamp',{variant,yaw,scale})),heads=environmentParts(o).filter(p=>p.role==='light'),emitters=furnitureEmitters(o);assert.equal(heads.length,emitters.length);
  heads.forEach((p,i)=>{const e=emitters[i],c=Math.cos(yaw),s=Math.sin(yaw);near(e.x,o.x+c*p.position[0]+s*p.position[2]);near(e.z,o.z-s*p.position[0]+c*p.position[2]);near(e.y,o.y+p.position[1]-p.size[1]/2-.015);near(Math.max(...heads.map(p=>p.position[1]+p.size[1]/2)),variant==='double-head'?(o.dimensions.height-o.dimensions.headThickness*.5)*scale:o.dimensions.height*scale);});
 }
});
test('path station layout survives tessellation and keeps fronts towards the aisle with geometric clearance',()=>{
 const h=()=>12,path={id:'curve',width:3,points:[{x:0,z:0,y:0},{x:10,z:0,y:0},{x:15,z:5,y:0}]},resampled={...path,points:[path.points[0],{x:5,y:0,z:0},...path.points.slice(1)]};for(const side of[-1,1]){const spec={id:'b',kind:'bench',variant:'park-armrest-bench',station:6,side,clearance:.6},a=furnitureAtStation(path,spec,h),b=furnitureAtStation(resampled,spec,h);near(a.x,b.x);near(a.z,b.z);near(a.yaw,b.yaw);near(Math.abs(a.z),3/2+.6+.52/2);const front=new T.Vector3(0,0,-1).applyAxisAngle(new T.Vector3(0,1,0),a.yaw);assert.ok(front.z*(-side)>0);}
 assert.throws(()=>furnitureAtStation(path,{id:'x',kind:'bench',station:100},h),RangeError);
});
test('actual source park uses two seats and two lamp forms with explicit source/estimate separation',()=>{
 const s=site();assert.equal(s.roads.length,1);assert.equal(s.objects.length,8);assert.equal(new Set(s.objects.map(o=>o.variant)).size,4);assert.ok(s.objects.every(o=>o.source.state==='photo-informed-estimate'&&o.formSource.state==='photo-observed-form'));assert.ok(s.objects.every(o=>o.x>=-7168&&o.x<-6144&&o.z>=-5120&&o.z<-4096));assert.ok(s.roads[0].authored);assert.ok(s.suppressesProxy(s.objects[0].x,s.objects[0].z,1));const e=entry();assert.equal(streetFurnitureSite(e,{landuse:[]},()=>0).objects.length,0);
});
test('one common bench and lamp revision reaches real instances, physical solids, layout and emitted light positions',()=>{
 const e=entry(),h=(x,z)=>sampleTerrain(e,x,z),original=streetFurnitureSite(e,chunk,h),furnitureVariants={...FURNITURE_VARIANTS,'park-curved-arm':{...FURNITURE_VARIANTS['park-curved-arm'],dimensions:{...FURNITURE_VARIANTS['park-curved-arm'].dimensions,height:5.5,poleWidth:.18}}},profiles={...ENVIRONMENT_PROFILES,bench:{...ENVIRONMENT_PROFILES.bench,seatThickness:.03,backRake:.2}},definitions={profiles,furnitureVariants},revised=streetFurnitureSite(e,chunk,h,definitions),make=opts=>createEnvironmentKit({...opts,materialFor:()=>new T.MeshLambertMaterial()}),a=make(),b=make(definitions),ae=entry(),be=entry(),aa=a.build(ae,original.objects,{heightAt:h}),bb=b.build(be,revised.objects,{heightAt:h});
 for(const o of bb.objects){const old=aa.objects.find(p=>p.id===o.id);if(o.kind==='bench'){near(o.dimensions.seatThickness,.03);near(o.dimensions.seatHeight,old.dimensions.seatHeight);}if(o.variant==='park-curved-arm'){near(o.dimensions.height,5.5);assert.ok(Math.hypot(o.x-old.x,o.z-old.z)>.02);near(furnitureEmitters(o)[0].y-furnitureEmitters(old)[0].y,1+o.y-old.y);assert.ok(environmentColliders(o,{baseElevation:o.y})[0].maxY>environmentColliders(old,{baseElevation:old.y})[0].maxY);}}
 assert.equal(bb.objects.filter(o=>o.variant==='park-curved-arm').length,2);assert.ok(bb.batches.every(b=>b.dimensionEntries===b.instances));assert.equal(a.evidence().materials,b.evidence().materials);for(const made of[aa,bb])made.root.traverse(o=>o.geometry?.dispose());a.dispose();b.dispose();assert.equal(b.evidence().materials,0);
});
test('source-aware no-pole rule removes seven known IFS estimates and respects furniture kind and layer',()=>{
 const before=JSON.parse(readFileSync('data/authoring/environment-variants-r68/before-and-after.json','utf8')).afterWuyiPlacements,excluded=before.filter(o=>!furniturePlacementAllowed(o));assert.equal(excluded.length,7);assert.ok(excluded.every(o=>o.kind==='lamp'));assert.ok(furniturePlacementAllowed({kind:'bench',x:-2840,z:400}));assert.ok(furniturePlacementAllowed({kind:'lamp',layer:'underground',x:-2840,z:400}));assert.ok(furniturePlacementAllowed({kind:'lamp',x:-2800,z:400}));
});
test('shared light pool selects nearby live emitters independent of load order, rebases once and releases',()=>{
 const parent=new T.Group(),pool=createEnvironmentLighting(parent);
 const emitters=Array.from({length:10},(_,i)=>({id:'lamp:'+i,x:i*10,y:4,z:0,color:0xffdfb0,intensity:13,range:100}));
 const [mesh]=pool.root.children;
 assert.equal(pool.root.children.length,1);
 pool.root.traverse(object=>assert.ok(!object.isPointLight));
 assert.ok(mesh.isInstancedMesh);
 assert.equal(mesh.instanceMatrix.count,256);

 pool.setTime('night');
 pool.update({x:72,z:0},emitters);
 const selected=pool.evidence().selected.map(e=>e.id);
 pool.update({x:72,z:0},[...emitters].reverse());
 assert.deepEqual(pool.evidence().selected.map(e=>e.id),selected);
 assert.equal(selected[0],'lamp:7');
 assert.equal(pool.evidence().visible,emitters.length);

 parent.position.x=-70;
 parent.updateMatrixWorld(true);
 const instance=new T.Matrix4();
 mesh.getMatrixAt(0,instance);
 near(new T.Vector3().setFromMatrixPosition(instance).applyMatrix4(mesh.matrixWorld).x,0);

 pool.update({x:72,z:0},[]);
 assert.equal(pool.evidence().visible,0);
 pool.update({x:72,z:0},emitters);
 pool.setTime('day');
 assert.equal(pool.evidence().visible,0);
 pool.dispose();
 assert.equal(parent.children.length,0);
 assert.ok(pool.evidence().disposed);
});
test('photometry uses candela independently of metric dimensions and can be explicitly replaced',()=>{
 const a=resolveEnvironmentObject(record('lamp',{variant:'park-curved-arm'})),b=resolveEnvironmentObject(record('lamp',{variant:'park-curved-arm',photometry:{candela:80,basis:'estimated replacement fixture'}}));assert.equal(furnitureEmitters(a)[0].intensity,130);assert.equal(furnitureEmitters(a)[0].units,'candela');assert.equal(furnitureEmitters(b)[0].intensity,80);assert.deepEqual(environmentParts(a),environmentParts(b));assert.throws(()=>furnitureEmitters(resolveEnvironmentObject(record('lamp',{photometry:{candela:-1}}))),RangeError);
});
test('continuous seat walls fill the slope under every panel and keep each finished cap at seat height',()=>{
 const h=(x,z)=>20+.14*x-.03*z;for(const yaw of[0,.8]){const o=groundFurniture(resolveEnvironmentObject(record('bench',{variant:'stone-seat-wall',yaw,dimensions:{length:4.2}})),h),parts=environmentParts(o);assert.ok(parts.filter(p=>p.grounded).length>=8);for(const p of parts.filter(p=>p.grounded)){const c=Math.cos(yaw),s=Math.sin(yaw),heights=[];for(const dx of[-p.size[0]/2,p.size[0]/2])for(const dz of[-p.size[2]/2,p.size[2]/2])heights.push(h(o.x+c*(p.position[0]+dx)+s*(p.position[2]+dz),o.z-s*(p.position[0]+dx)+c*(p.position[2]+dz)));near(o.y+p.position[1]-p.size[1]/2,Math.min(...heights));const cap=parts.find(q=>!q.grounded&&q.supportPanel===p.supportPanel);near(o.y+cap.position[1]+cap.size[1]/2,Math.max(...heights)+o.dimensions.seatHeight);}assert.deepEqual(groundFurniture(o,h),o);}
});
