import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {prepareStaticModel,createModelLibrary,createModelBatch} from '../src/model-assets.mjs';

const makeScene=()=>{const root=new THREE.Group(),child=new THREE.Group();root.add(child);child.position.set(11,7,-3);child.scale.set(2,3,4);child.rotation.y=Math.PI/2;child.add(new THREE.Mesh(new THREE.BoxGeometry(2,4,6),new THREE.MeshLambertMaterial({color:0xcad9df})));return root;};
const definition={id:'window',url:'fixture.glb',license:'CC0',unitsPerMetre:2};

test('source hierarchy and unit conversion produce a bottom-centred model without moving the source scene',()=>{
  const scene=makeScene(),before=scene.children[0].position.toArray();
  const model=prepareStaticModel(scene,definition),bounds=new THREE.Box3();
  for(const part of model.parts){part.geometry.computeBoundingBox();bounds.union(part.geometry.boundingBox);}
  assert.deepEqual(model.size.map(n=>Math.round(n)),[12,6,2]);
  assert.ok(Math.abs(bounds.min.y)<1e-6);assert.ok(Math.abs(bounds.min.x+bounds.max.x)<1e-6);assert.ok(Math.abs(bounds.min.z+bounds.max.z)<1e-6);
  assert.deepEqual(scene.children[0].position.toArray(),before);for(const p of model.parts)p.geometry.dispose();
});

test('instances share one source load and calibrated physical geometry; batch release leaves library resources alive',async()=>{
  let loads=0;const library=await createModelLibrary({schemaVersion:1,version:'test',models:[definition]}, {load:async()=>{loads++;return{scene:makeScene(),animations:[]};}});
  const batch=createModelBatch(library,{capacity:4}),model=library.get('window');let releases=0;model.parts[0].geometry.addEventListener('dispose',()=>releases++);
  batch.update([{modelId:'window',buildingId:'a',position:[100,20,300],dimensions:[2,3,.12],yaw:Math.PI/2},
    {modelId:'window',buildingId:'b',position:[120,40,320],dimensions:[4,6,.24],yaw:0}]);
  assert.equal(loads,1);assert.equal(batch.root.children.length,1);assert.equal(batch.root.children[0].geometry,model.parts[0].geometry);
  assert.equal(batch.evidence().count,2);assert.equal(batch.evidence().buildings,2);
  const matrix=new THREE.Matrix4(),position=new THREE.Vector3(),scale=new THREE.Vector3(),quaternion=new THREE.Quaternion();
  batch.root.children[0].getMatrixAt(0,matrix);matrix.decompose(position,quaternion,scale);
  assert.deepEqual(position.toArray(),[100,20,300]);assert.ok(Math.abs(scale.x*model.size[0]-2)<1e-6);assert.ok(Math.abs(scale.z*model.size[2]-.12)<1e-6);
  batch.update([]);assert.equal(batch.root.children[0].visible,false);batch.dispose();assert.equal(releases,0);
  library.dispose();library.dispose();assert.equal(releases,1);
});

test('invalid transforms and capacity cannot silently truncate or corrupt an existing instance batch',async()=>{
  const library=await createModelLibrary({schemaVersion:1,models:[definition]},{load:async()=>({scene:makeScene()})}),batch=createModelBatch(library,{capacity:1});
  const instance={modelId:'window',position:[0,0,0],dimensions:[1,2,.1]};batch.update([instance]);
  assert.throws(()=>batch.update([instance,instance]),/capacity/);assert.throws(()=>batch.update([{...instance,dimensions:[1,-2,.1]}]),/transform/);
  assert.equal(batch.evidence().count,1);batch.dispose();library.dispose();
});

test('source identity and static-model constraints reject duplicate definitions, rigs and invalid units',async()=>{
  await assert.rejects(createModelLibrary({schemaVersion:1,models:[definition,definition]},{load:async()=>({scene:makeScene()})}),/Duplicate/);
  assert.throws(()=>prepareStaticModel(makeScene(),{...definition,unitsPerMetre:0}),/units/);
  const scene=new THREE.Group();scene.add(new THREE.SkinnedMesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshBasicMaterial()));
  assert.throws(()=>prepareStaticModel(scene,definition),/rig/);
});

test('a missing required texture rejects white-model fallback and releases the rejected source resources',async()=>{
  const scene=makeScene();let releases=0;scene.children[0].children[0].geometry.addEventListener('dispose',()=>releases++);
  await assert.rejects(createModelLibrary({schemaVersion:1,models:[{...definition,requiredTextures:1}]},{load:async()=>({scene})}),error=>{
    assert.match(error.message,/window.*Required palette\/texture missing/);return true;
  });
  assert.equal(releases,1);
});

test('failure of one asset waits for and releases successful peers instead of leaving an incomplete library',async()=>{
  const scene=makeScene();let releases=0;scene.children[0].children[0].geometry.addEventListener('dispose',()=>releases++);
  await assert.rejects(createModelLibrary({schemaVersion:1,models:[definition,{...definition,id:'missing',url:'missing.glb'}]},
    {load:async url=>{if(url==='missing.glb')throw new Error('HTTP 404');return{scene};}}),/missing.*HTTP 404/);
  assert.equal(releases,1);
});
