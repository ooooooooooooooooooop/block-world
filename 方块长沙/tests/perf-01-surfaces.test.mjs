import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import * as THREE from 'three';
import {ownVisibleSurface,resolveVisibleSurfaces} from '../src/surface-ownership.mjs';

const revision='1c79a18d4ec6e3b46236603827f5c0b042061d8a';
const root=new URL('..',import.meta.url);
const source=execFileSync('git',['show',`${revision}:方块长沙/src/surface-ownership.mjs`],{cwd:root,encoding:'utf8'})
 .replace(/from '([^']+)'/g,(_,id)=>`from '${id==='three'?import.meta.resolve(id):new URL('../src/'+id,import.meta.url).href}'`);
const {resolveVisibleSurfaces:baseline}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));

function fixture(){
 const root=new THREE.Group(),material=new THREE.MeshBasicMaterial();
 root.position.set(-3072,33,1024);
 const receiver=ownVisibleSurface(new THREE.Mesh(new THREE.BoxGeometry(6,1,6),material),{id:'finish',priority:10});
 receiver.name='indexed receiver';receiver.scale.x=-1;
 receiver.geometry.setDrawRange(6,24);
 root.add(receiver);
 const side=new THREE.Mesh(receiver.geometry,material);
 side.rotation.x=Math.PI/3;
 side.userData.buildingVolume='side';side.name='unchanged shared receiver';root.add(side);
 const cutter=ownVisibleSurface(new THREE.Mesh(new THREE.PlaneGeometry(2,4).rotateX(-Math.PI/2),material),{id:'cutter',priority:1});
 cutter.name='cutter';cutter.position.set(1,.5,0);root.add(cutter);
 const upper=ownVisibleSurface(new THREE.Mesh(cutter.geometry,material),{id:'upper',priority:0});
 upper.name='different height';upper.position.y=12;root.add(upper);
 return root;
}
function snapshot(root){
 return root.children.map(({name,geometry,userData})=>({
  name,groups:geometry.groups,drawRange:geometry.drawRange,index:geometry.index?.array,
  attrs:Object.entries(geometry.attributes).map(([n,a])=>[n,a.itemSize,a.normalized,a.array]),
  resolution:userData.visibleSurfaceResolution,
 }));
}
function semanticReport({timings,elapsedMs,...rest}){return rest;}

test('surface pruning preserves indexed reflected grouped meshes and shared geometry',()=>{
 const reference=fixture(),optimized=fixture(),shared=optimized.children[1].geometry;
 let disposed=false;shared.addEventListener('dispose',()=>{disposed=true;});
 const before=baseline(reference),after=resolveVisibleSurfaces(optimized);
 assert(before.changedMeshes>0);
 assert.deepEqual(semanticReport(after),semanticReport(before));
 assert.deepEqual(snapshot(optimized),snapshot(reference));
 assert.equal(optimized.children[1].geometry,shared);
 assert.equal(disposed,false);
 assert(after.elapsedMs>=0);
});

test('flat needle claims are validated even without a receiver',()=>{
 const assembly=()=>{
  const root=new THREE.Group(),geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute([0,0,0,0,0,1,2e-9,0,0],3));
  root.add(ownVisibleSurface(new THREE.Mesh(geometry),{id:'needle'}));
  return root;
 };
 assert.throws(()=>baseline(assembly()),/Surface ring has no area/);
 assert.throws(()=>resolveVisibleSurfaces(assembly()),/Surface ring has no area/);
});

test('near-zero elevation broad phase matches baseline across half-ULP boundary',()=>{
 const quad=y=>{
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(new Float64Array([0,y,0,0,y,2,2,y,0,2,y,0,0,y,2,2,y,2]),3));
  return geometry;
 };
 const assembly=()=>{
  const root=new THREE.Group(),material=new THREE.MeshBasicMaterial();
  const receiver=ownVisibleSurface(new THREE.Mesh(quad(1e-7),material),{id:'receiver',priority:10});
  const cutter=ownVisibleSurface(new THREE.Mesh(quad(-1e-24),material),{id:'cutter',priority:1});
  root.add(receiver,cutter);
  return root;
 };
 const reference=assembly(),optimized=assembly();
 const before=baseline(reference),after=resolveVisibleSurfaces(optimized);
 assert(before.removedSquareMetres>0);
 assert.deepEqual(semanticReport(after),semanticReport(before));
 assert.deepEqual(snapshot(optimized),snapshot(reference));
});
