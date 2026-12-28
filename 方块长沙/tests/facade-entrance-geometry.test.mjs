import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {createPixelPalette} from '../src/pixel-surfaces.mjs';
import {getFacadeSwatchLut} from '../src/building-facade.mjs';
import {commercialDoorPlan,createCommercialEntrances} from '../src/world/commercial-entrance-geometry.mjs';
import {computeBuildingEntrance} from '../src/world/retail-frontage.mjs';

const chunk=JSON.parse(readFileSync(new URL('../data/chunks/-3_0.json',import.meta.url)));
const shop=chunk.buildings.find(b=>String(b.id)==='645931098');
const record={id:shop.id,polygon:shop.polygon,sourceKey:shop.assetSource.key};
const entry=()=>({group:new THREE.Group(),originX:-3072,originZ:0,roads:chunk.roads,
  buildings:chunk.buildings.map(b=>b===shop?record:b)});

test('smooth stone keeps four courses and eight bays per 16 m, LUT remains exact',()=>{
  const palette=createPixelPalette({pixelArt:false}),map=palette.texture('stone-facade');
  const {width,height,data}=map.image;
  assert.deepEqual([width,height,map.userData.repeatMetres],[256,256,16]);
  assert.equal(map.magFilter,THREE.LinearFilter);
  assert.equal(map.minFilter,THREE.LinearMipmapLinearFilter);
  assert.equal(map.generateMipmaps,true);
  const bands=(dx,dy)=>Array.from({length:width},(_,i)=>data[4*((dy?i:28)*width+(dx?i:12))]<150)
    .filter((_,i,a)=>a[i]&&!a[i-1]).length;
  assert.deepEqual([bands(true,false),bands(false,true)],[8,4]);
  const lut=getFacadeSwatchLut();
  assert.deepEqual([lut.type,lut.magFilter,lut.minFilter,lut.generateMipmaps],
    [THREE.FloatType,THREE.NearestFilter,THREE.NearestFilter,false]);
  palette.dispose();
});

test('actual mall uses owning roads and complete neighbours, not the outside interaction point',()=>{
  const e=entry(),plan=commercialDoorPlan(record,e);
  assert.deepEqual(plan.anchor,computeBuildingEntrance(record,{roads:e.roads,buildings:e.buildings}));
  assert.deepEqual([plan.anchor.doorCenter.x,plan.anchor.doorCenter.z],[-2887.0763,328.8614]);
  assert.equal(plan.anchor.measuredGps,false);
  assert.ok(plan.half<2&&plan.half>1.9);
  assert.equal(plan.yaw,Math.atan2(.9843,.1766));
});

test('missing, malformed, zero area, short and unconnected facades do not acquire doors',()=>{
  for(const polygon of [null,[],[[1,2],null,[2,2]],[[0,0],[1,1],[2,2]],[[0,0],[1,0],[1,1],[0,1]]]){
    assert.equal(commercialDoorPlan({polygon},entry()),null);
  }
  assert.equal(commercialDoorPlan(record,{roads:[],buildings:[record]}),null);
});

test('publication uses completed records, batches and releases instances and shared resources once',()=>{
  const kit=createCommercialEntrances(),scene=new THREE.Group(),a=entry(),b=entry();
  const buildings=a.buildings;
  a.buildings=[];
  for(const e of [a,b])kit.register(e,shop,60,()=>61);
  a.buildings=buildings;
  scene.add(a.group,b.group);
  assert.equal(a.group.children.length,2);
  assert.equal(b.group.children.length,0);
  let lights=0,releases=0;
  scene.traverse(o=>{if(o.isPointLight)lights++;});
  assert.equal(lights,0);
  const [solid,glass]=a.group.children;
  assert.ok(solid.isInstancedMesh&&glass.isInstancedMesh&&glass.material.transparent&&!glass.material.depthWrite);
  assert.equal(glass.count,2);
  const m=new THREE.Matrix4();
  solid.getMatrixAt(0,m);
  const c=commercialDoorPlan(record,a).anchor.doorCenter;
  assert.ok(Math.abs(Math.hypot(m.elements[12]+a.originX-c.x,m.elements[14]-c.z)-.035)<.001);
  for(const obj of [solid,glass,solid.geometry,solid.material,glass.material]){
    obj.addEventListener('dispose',()=>releases++);
  }
  scene.remove(a.group);
  assert.equal(releases,2);
  assert.equal(b.group.children.length,2);
  kit.dispose();kit.dispose();
  assert.equal(releases,5);
  assert.equal(b.group.children.length,0);
});
