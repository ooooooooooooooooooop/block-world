import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createNeonTrim} from '../src/neon-trim.mjs';
import {disposeTree} from '../src/world.mjs';
import {createPixelPalette} from '../src/pixel-surfaces.mjs';
import {createWuyiKit} from '../src/wuyi.mjs';
import {fixture} from './helpers/city-route-world.mjs';

const span = (x,y) => ({start:[x,y,200],end:[x+20,y,200]});
const building = (buildingId,family,x) => ({
  buildingId,family,
  edges:{crown:[span(x,34)],bands:[span(x,9),span(x,24)],corners:[[x,34,200]]},
});

test('neon uses commerce and office edge records, retains HDR, and is chunk-owned', () => {
  const root = new THREE.Group();
  root.userData.facadeReliefEdges = [
    building('mall','commercial',100),building('office','office',114),
    building('home','residential',111),building('warehouse','industrial',112),
  ];
  const {mesh,sync} = createNeonTrim(root,{originX:100,originZ:200});
  assert.equal(mesh.parent,root);
  assert.ok(mesh.isInstancedMesh && mesh.userData.decorative);
  assert.equal(mesh.visible,false);
  sync(100,200,'high',1);
  assert.equal(mesh.count,8);
  assert.ok(mesh.visible);
  const matrix = new THREE.Matrix4();
  mesh.getMatrixAt(0,matrix);
  const scale = new THREE.Vector3().setFromMatrixScale(matrix);
  assert.ok(scale.distanceTo(new THREE.Vector3(20,.12,.12)) < 1e-5);
  const position = new THREE.Vector3().setFromMatrixPosition(matrix);
  assert.ok(position.distanceTo(new THREE.Vector3(10,34.08,0)) < 1e-5);
  for (let i=0;i<mesh.count;i++) {
    const color = new THREE.Color();
    mesh.getColorAt(i,color);
    const peak = Math.max(color.r,color.g,color.b);
    assert.ok(peak >= 3.5 && peak <= 7.5);
  }
  const ray = new THREE.Raycaster(new THREE.Vector3(10,34.08,2),new THREE.Vector3(0,0,-1));
  assert.deepEqual(ray.intersectObject(root,true),[]);
  sync(100,200,'high',.1);
  assert.equal(mesh.material.color.r,.1);
  assert.ok(mesh.material.opacity > 0 && mesh.material.opacity < 1);
  sync(100,200,'high',0);
  assert.equal(mesh.visible,false);
  sync(1000,1000,'high',1);
  assert.equal(mesh.visible,false);
  sync(100,200,'high',1);
  assert.equal(mesh.count,8);
  const disposed = [];
  for (const resource of [mesh,mesh.geometry,mesh.material]) resource.addEventListener('dispose',() => disposed.push(resource));
  disposeTree(root);
  assert.equal(disposed.length,3);
});

test('Wuyi keeps shared paving and asphalt at or above the requested anisotropy',t => {
  fixture(t);
  for (const [existing,requested,expected] of [[16,4,16],[1,1,1],[1,4,4]]) {
    const surfaces=createPixelPalette();
    for (const kind of ['paving','asphalt']) surfaces.texture(kind).anisotropy=existing;
    t.after(() => surfaces.dispose());
    const kit=createWuyiKit({surfaces,anisotropy:requested});
    t.after(() => kit.dispose());
    for(const material of [kit.pavement,kit.asphalt]) assert.equal(material.map.anisotropy,expected);
  }
});
