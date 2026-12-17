import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {makeBlockPerson} from '../src/character.mjs';
import {createPixelPalette} from '../src/pixel-surfaces.mjs';
import {createPlayerPreview} from '../src/player-preview.mjs';

function harness(width=300,height=240) {
  const canvas={clientWidth:width,clientHeight:height,ownerDocument:{defaultView:{devicePixelRatio:3}}};
  const frames=[], sizes=[], ratios=[];
  let disposals=0;
  const renderer={
    setPixelRatio(value){ratios.push(value);},
    setSize(...args){sizes.push(args);},
    render(scene,camera){frames.push({scene,camera:camera.clone()});},
    dispose(){disposals++;},
  };
  const rendererFactory=options=>{
    assert.equal(options.canvas,canvas);
    return renderer;
  };
  return {canvas,renderer,rendererFactory,frames,sizes,ratios,get disposals(){return disposals;}};
}

function meshSignatures(root) {
  const parts=[];
  root.updateWorldMatrix(true,true);
  root.traverse(part=>{
    if (part.isMesh) parts.push(JSON.stringify([part.name,part.matrixWorld.toArray(),part.geometry.parameters,part.material.color.getHex()]));
  });
  return parts.sort();
}

function assertInFrame(root,camera,include=()=>true) {
  camera.updateMatrixWorld(true);
  root.updateMatrixWorld(true);
  root.traverseVisible(mesh=>{
    if(!mesh.isMesh||!include(mesh))return;
    const {position}=mesh.geometry.attributes;
    for(let i=0;i<position.count;i++){
      const p=new THREE.Vector3().fromBufferAttribute(position,i).applyMatrix4(mesh.matrixWorld).project(camera);
      assert.ok(Math.abs(p.x)<1&&Math.abs(p.y)<1,mesh.name);
    }
  });
}

test('preview only draws when visible and appearance, size or framing has changed', () => {
  const {canvas,rendererFactory,frames,sizes,ratios}=harness(0,0);
  const preview=createPlayerPreview({canvas,rendererFactory});
  assert.equal(frames.length,0);
  const appearance={eyeShape:1,eyeSpacing:2,mouthShape:2,hairStyle:5};
  assert.equal(preview.setAppearance(appearance),false);
  canvas.clientWidth=160;
  canvas.clientHeight=310;
  assert.equal(preview.resize(),true);
  assert.equal(frames.length,1);
  const {scene,camera}=frames[0];
  const root=scene.getObjectByName('block-person-player');
  assert.deepEqual(meshSignatures(root),meshSignatures(makeBlockPerson({playerAppearance:appearance}).root));
  assert.equal(scene.getObjectsByProperty('isPointLight',true).length,0);
  assert.equal(camera.position.x,0);
  assert.ok(camera.getWorldDirection(new THREE.Vector3()).z>.99);
  assert.ok(camera.top-camera.bottom<.75);
  assertInFrame(root,camera,mesh=>/^(head|eye-|nose|mouth|hair-)/.test(mesh.name));
  assert.equal(preview.resize(),false);
  assert.equal(preview.setAppearance(appearance),false);
  assert.equal(preview.setView('bad'),false);
  assert.equal(preview.setView('full'),true);
  const full=frames[1].camera;
  assert.ok(full.top-full.bottom<2);
  assertInFrame(root,full);
  assert.equal(preview.setView('full'),false);
  canvas.clientWidth=420;
  assert.equal(preview.resize(),true);
  assert.equal(preview.setAppearance({...appearance,mouthShape:1}),true);
  assert.equal(frames.length,4);
  assert.deepEqual(sizes,[[160,310,false],[420,310,false]]);
  assert.deepEqual(ratios,[2,2]);
  preview.dispose();
});

test('preview disposes its own resources exactly once and can be reopened on the same canvas', () => {
  const state=harness();
  const preview=createPlayerPreview(state);
  const {scene}=state.frames[0];
  const owned=new Set(), counts=new Map();
  scene.traverse(part=>{
    if (!part.isMesh) return;
    owned.add(part.geometry).add(part.material);
    if (part.material.map) owned.add(part.material.map);
  });
  for (const resource of owned) resource.addEventListener('dispose',()=>counts.set(resource,(counts.get(resource)??0)+1));
  const worldPalette=createPixelPalette();
  let worldReleases=0;
  worldPalette.texture('hair').addEventListener('dispose',()=>worldReleases++);
  preview.dispose();
  preview.dispose();
  assert.equal(state.disposals,1);
  assert.equal(counts.size,owned.size);
  assert.ok([...counts.values()].every(count=>count===1));
  assert.equal(worldReleases,0);
  assert.equal(scene.children.length,0);
  assert.equal(preview.setAppearance({eyeShape:1}),false);
  assert.equal(preview.setView('full'),false);
  assert.equal(preview.resize(),false);
  createPlayerPreview(state).dispose();
  assert.equal(state.disposals,2);
  worldPalette.dispose();
});

test('preview releases acquired resources when the first draw fails', () => {
  const state=harness();
  state.renderer.render=()=>{throw new Error('Preview render unavailable');};
  assert.throws(()=>createPlayerPreview(state),/Preview render unavailable/);
  assert.equal(state.disposals,1);
});
