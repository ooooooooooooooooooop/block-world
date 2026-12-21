import test from 'node:test';import assert from 'node:assert/strict';import{readFileSync}from'node:fs';import{heiwadoFascias}from'../src/wuyi-site.mjs';
const chunk=JSON.parse(readFileSync(new URL('../data/chunks/-3_0.json',import.meta.url),'utf8')),ps=chunk.buildings.find(b=>String(b.id)==='52072595').polygon;
test('Heiwado screen attaches to actual north facade rather than a raw-way vertex index',()=>{const e=heiwadoFascias(ps).north;assert.ok(e.mz<180);assert.ok(e.mx> -2780);assert.ok(e.nz< -.9);assert.ok(e.length>29);});
test('Reversing an OSM ring does not send facade signs inside the building',()=>{for(const key of['north','corner']){const a=heiwadoFascias(ps)[key],b=heiwadoFascias([...ps].reverse())[key];assert.ok(Math.abs(a.mx-b.mx)<1e-8);assert.ok(Math.abs(a.mz-b.mz)<1e-8);assert.ok(Math.abs(a.nx-b.nx)<1e-8);assert.ok(Math.abs(a.nz-b.nz)<1e-8);}});

import * as THREE from 'three';
import {smoothHeiwadoArcNormals,batchWuyiStaticSubtree,createWuyiKit}from'../src/wuyi.mjs';
import {SCENIC_QUERY_LAYER}from'../src/scenic-static-batches.mjs';
import {createBuildingGeometry}from'../src/building-facade.mjs';
import {resolveWuyiHeight}from'../src/wuyi-heights.mjs';
test('rounded podium normals follow the ellipse while roof normals remain vertical',()=>{const ps=[],ns=[];for(const t of[Math.PI,Math.PI*1.25,Math.PI*1.5]){ps.push(-2785.41+46.26*Math.cos(t),20,214.67+38.78*Math.sin(t));ns.push(0,0,1);}ps.push(-2818.12,40,187.25);ns.push(0,1,0);const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(ps,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(ns,3));smoothHeiwadoArcNormals(g);const n=g.attributes.normal;assert.ok(n.getX(0)<-.999);assert.ok(n.getZ(2)<-.999);assert.ok(n.getX(1)<-.5&&n.getZ(1)<-.5);assert.equal(n.getY(3),1);g.dispose();});

test('batchWuyiStaticSubtree preserves default layer-0 Raycaster hits while keeping source meshes on SCENIC_QUERY_LAYER',()=>{
 const root=new THREE.Group();
 const mat=new THREE.MeshStandardMaterial({color:0x8899aa});
 const a=new THREE.Mesh(new THREE.BoxGeometry(2,2,1),mat);a.name='box-a';a.position.set(0,1,0);
 const b=new THREE.Mesh(new THREE.BoxGeometry(2,2,1),mat);b.name='box-b';b.position.set(0,1,-5);
 root.add(a,b);
 root.updateMatrixWorld(true);

 const raycaster=new THREE.Raycaster(new THREE.Vector3(.3,1.1,5),new THREE.Vector3(0,0,-1));
 const beforeHits=raycaster.intersectObject(root,true);
 assert.equal(beforeHits.length,2,'expected 2 ray hits before batching');

 batchWuyiStaticSubtree(root);
 root.updateMatrixWorld(true);

 const batches=root.children.filter(c=>c.name==='wuyi-static-batch');
 assert.equal(batches.length,1,'expected 1 merged static batch mesh');
 assert.equal(batches[0].raycast,THREE.Mesh.prototype.raycast,'merged batch must keep default Mesh.prototype.raycast');
 assert.equal(a.layers.mask,(1<<SCENIC_QUERY_LAYER)>>>0,'source mesh a stays on SCENIC_QUERY_LAYER');
 assert.equal(b.layers.mask,(1<<SCENIC_QUERY_LAYER)>>>0,'source mesh b stays on SCENIC_QUERY_LAYER');

 const afterHits=raycaster.intersectObject(root,true);
 assert.equal(afterHits.length,2,'default layer-0 Raycaster must still hit both batched boxes');
 assert.ok(afterHits.every(h=>h.object===batches[0]),'layer-0 hits should resolve on the merged batch');

 const queryRaycaster=new THREE.Raycaster(new THREE.Vector3(.3,1.1,5),new THREE.Vector3(0,0,-1));
 queryRaycaster.layers.set(SCENIC_QUERY_LAYER);
 const queryHits=queryRaycaster.intersectObject(root,true);
 assert.equal(queryHits.length,2,'SCENIC_QUERY_LAYER query should still hit original named meshes');

 root.traverse(o=>{if(o.geometry)o.geometry.dispose();});
 mat.dispose();
});

test('batchWuyiStaticSubtree respects independent visibility boundaries and hides geometry with its controlling parent group',()=>{
 const root=new THREE.Group();
 const mat=new THREE.MeshStandardMaterial({color:0xaabbcc});

 const outer1=new THREE.Mesh(new THREE.BoxGeometry(2,2,1),mat);outer1.position.set(-10,1,0);
 const outer2=new THREE.Mesh(new THREE.BoxGeometry(2,2,1),mat);outer2.position.set(-10,1,-4);
 root.add(outer1,outer2);

 const dynamicGroup=new THREE.Group();
 dynamicGroup.name='indoor-retail-L1';
 dynamicGroup.userData.dynamicVisibility=true;
 const dyn1=new THREE.Mesh(new THREE.BoxGeometry(2,2,1),mat);dyn1.position.set(0,1,0);
 const dyn2=new THREE.Mesh(new THREE.BoxGeometry(2,2,1),mat);dyn2.position.set(0,1,-4);
 dynamicGroup.add(dyn1,dyn2);
 root.add(dynamicGroup);

 const labelGroup=new THREE.Group();
 labelGroup.name='ref-label-cluster';
 labelGroup.userData.referenceLabel=true;
 const lbl1=new THREE.Mesh(new THREE.BoxGeometry(2,2,1),mat);lbl1.position.set(10,1,0);
 const lbl2=new THREE.Mesh(new THREE.BoxGeometry(2,2,1),mat);lbl2.position.set(10,1,-4);
 labelGroup.add(lbl1,lbl2);
 root.add(labelGroup);

 batchWuyiStaticSubtree(root);
 root.updateMatrixWorld(true);

 assert.equal(root.children.filter(c=>c.name==='wuyi-static-batch').length,1,'outer container owns only its own batch');
 assert.equal(dynamicGroup.children.filter(c=>c.name==='wuyi-static-batch').length,1,'dynamic visibility group owns its own batch');
 assert.equal(labelGroup.children.filter(c=>c.name==='wuyi-static-batch').length,1,'referenceLabel group owns its own batch');

 const isEffectivelyVisible=obj=>{for(let p=obj;p;p=p.parent)if(!p.visible)return false;return true;};
 const visibleRayHitsAtX=x=>new THREE.Raycaster(new THREE.Vector3(x+.3,1.1,5),new THREE.Vector3(0,0,-1))
  .intersectObject(root,true).filter(h=>isEffectivelyVisible(h.object));
 assert.equal(visibleRayHitsAtX(-10).length,2);
 assert.equal(visibleRayHitsAtX(0).length,2);
 assert.equal(visibleRayHitsAtX(10).length,2);

 dynamicGroup.visible=false;
 labelGroup.visible=false;
 assert.equal(isEffectivelyVisible(dynamicGroup.children.find(c=>c.name==='wuyi-static-batch')),false,'dynamicGroup batch becomes invisible with parent');
 assert.equal(isEffectivelyVisible(labelGroup.children.find(c=>c.name==='wuyi-static-batch')),false,'labelGroup batch becomes invisible with parent');
 assert.equal(visibleRayHitsAtX(-10).length,2,'outer geometry remains visible and hittable');
 assert.equal(visibleRayHitsAtX(0).length,0,'hiding dynamicGroup must hide its batched geometry');
 assert.equal(visibleRayHitsAtX(10).length,0,'hiding labelGroup must hide its batched geometry');

 dynamicGroup.visible=true;
 labelGroup.visible=true;
 assert.equal(visibleRayHitsAtX(0).length,2,'showing dynamicGroup restores visibility');
 assert.equal(visibleRayHitsAtX(10).length,2,'showing labelGroup restores visibility');

 root.traverse(o=>{if(o.geometry)o.geometry.dispose();});
 mat.dispose();
});

async function withMockDocument(run){
 const previous=globalThis.document;
 const noop=()=>{};
 const ctx=new Proxy({
  fillStyle:'#000',strokeStyle:'#000',lineWidth:1,font:'',textAlign:'left',textBaseline:'alphabetic',
  measureText:text=>({width:String(text).length*16}),
  createLinearGradient:()=>({addColorStop:noop}),
 },{get:(o,k)=>k in o?o[k]:noop,set:(o,k,v)=>{o[k]=v;return true;}});
 globalThis.document={
  documentElement:{},
  defaultView:{getComputedStyle:()=>({getPropertyValue:()=>'"City Sans", sans-serif'})},
  createElement:()=>({width:0,height:0,getContext:()=>ctx}),
 };
 try{return await run();}
 finally{if(previous===undefined)delete globalThis.document;else globalThis.document=previous;}
}

test('IFS podium interior hydrate -> evict -> hydrate is idempotent with no leaked batches or stale retail levels',async()=>{
 await withMockDocument(async()=>{
 const podiumBuilding=chunk.buildings.find(b=>String(b.id)==='527545435');
 assert.ok(podiumBuilding,'expected IFS podium 527545435 in chunk -3_0.json');
 const kit=createWuyiKit({streamingRenderDetails:true,eagerInterior:false});
 const entry={
  key:'-3_0',
  originX:-3072,
  originZ:0,
  group:new THREE.Group(),
  buildings:[],
  furniture:[],
  cameraOccluders:[],
  buildingBases:new Map([['527545435',62.5]]),
 };
 const adopted=resolveWuyiHeight(podiumBuilding);
 const built=createBuildingGeometry(podiumBuilding,entry,adopted);
 assert.ok(built.geometry);
 const group=kit.detailBuilding(podiumBuilding,built.geometry,62.5,entry,{sampleGround:()=>62.5});
 entry.group.add(group);
 const manager=group.userData.indoorResidency;
 assert.ok(manager,'expected indoorResidency manager on IFS podium');

 const countStats=()=>{
  let totalMeshes=0,batchMeshes=0,layer0VisibleMeshes=0;
  group.traverse(o=>{
   if(!o.isMesh)return;
   totalMeshes++;
   if(o.name==='wuyi-static-batch')batchMeshes++;
   let vis=true;
   for(let p=o;p;p=p.parent)if(!p.visible){vis=false;break;}
   if(vis&&o.layers.mask===1)layer0VisibleMeshes++;
  });
  return {
   children:group.children.length,
   totalMeshes,
   batchMeshes,
   layer0VisibleMeshes,
   retailLevels:entry.retailRenderLevels?.length??0,
   hasCirc:Boolean(group.userData.publicCirculation?.id&&group.children.some(c=>c.name===group.userData.publicCirculation.id)),
   hasRetail:group.children.some(c=>c.name==='source-indoor-retail'),
  };
 };

 const beforeStats=countStats();
 assert.equal(group.userData.interiorLoaded,false);
 assert.equal(beforeStats.hasCirc,false);
 assert.equal(beforeStats.hasRetail,false);

 await manager.requestHydrate('test-hydrate-1');
 assert.equal(group.userData.interiorLoaded,true);
 const firstStats=countStats();
 assert.equal(firstStats.hasCirc,true);
 assert.equal(firstStats.hasRetail,true);
 assert.ok(firstStats.retailLevels>0,'expected streaming retail render levels');

 const retailRoot=group.children.find(c=>c.name==='source-indoor-retail');
 assert.equal(retailRoot.children.filter(c=>c.name==='wuyi-static-batch').length,0,'level-controlled indoor retail meshes must not batch onto outer retailRoot');
 const firstLevel=entry.retailRenderLevels[0].group;
 firstLevel.visible=false;
 let visibleInsideHiddenLevel=0;
 firstLevel.traverse(o=>{
  if(!o.isMesh||o.layers.mask!==1)return;
  let vis=true;
  for(let p=o;p;p=p.parent)if(!p.visible){vis=false;break;}
  if(vis)visibleInsideHiddenLevel++;
 });
 assert.equal(visibleInsideHiddenLevel,0,'hiding an indoor-retail level group must hide all its layer-0 meshes including batches');
 firstLevel.visible=true;

 assert.equal(manager.requestEvict('test-evict'),true);
 assert.equal(group.userData.interiorLoaded,false);
 const evictedStats=countStats();
 assert.equal(evictedStats.hasCirc,false,'circulation group must be removed on evict');
 assert.equal(evictedStats.hasRetail,false,'retail group must be removed on evict');
 assert.equal(evictedStats.retailLevels,0,'retailRenderLevels must be cleaned up on evict');
 assert.equal(evictedStats.children,beforeStats.children,'podium child count returns to baseline after evict');
 assert.equal(evictedStats.batchMeshes,beforeStats.batchMeshes,'no interior static batches leak after evict');

 await manager.requestHydrate('test-hydrate-2');
 assert.equal(group.userData.interiorLoaded,true);
 const secondStats=countStats();
 assert.deepEqual(secondStats,firstStats,'second hydrate must match first hydrate exactly with zero mesh accumulation');

 kit.dispose();
 });
});
