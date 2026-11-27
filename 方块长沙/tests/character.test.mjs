import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createPixelPalette} from '../src/pixel-surfaces.mjs';
import { makeBlockPerson, CHARACTER_PART_BUDGET, CHARACTER_SURFACE_PART_LIMITS } from '../src/character.mjs';

function collect(root) {
  const meshes = [];
  root.traverse((node) => { if (node.isMesh) meshes.push(node); });
  return meshes;
}

test('player and NPC retain the required root and paired limb groups', () => {
  for (const isNpc of [false, true]) {
    const person = makeBlockPerson(isNpc, 0x4d88b2, 1);
    assert.ok(person.root instanceof THREE.Group);
    assert.equal(person.arms.length, 2);
    assert.equal(person.legs.length, 2);
    for (const limb of [...person.arms, ...person.legs]) assert.ok(limb instanceof THREE.Group);
  }
});

test('all visible parts stay BoxGeometry and the model has broad, grounded bounds', () => {
  for (const variant of [0, 1, 2, 4]) {
    const { root } = makeBlockPerson(false, 0x4d88b2, variant);
    const meshes = collect(root);
    // The crowd renderer enforces both this total limit and per-surface capacities.
    assert.ok(meshes.length <= CHARACTER_PART_BUDGET, `NPC batch budget (${CHARACTER_PART_BUDGET}): ${meshes.length}`);
    for (const mesh of meshes) assert.ok(mesh.geometry instanceof THREE.BoxGeometry, mesh.name);
    root.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(root);
    assert.ok(bounds.min.y >= -0.011 && bounds.min.y <= 0.011, `feet at ground: ${bounds.min.y}`);
    assert.ok(bounds.max.y >= 1.87 && bounds.max.y <= 1.98, `head height: ${bounds.max.y}`);
    assert.ok(bounds.getSize(new THREE.Vector3()).x >= .90, 'shoulder / hand silhouette stays broad');
    assert.ok(bounds.getSize(new THREE.Vector3()).x <= 1.05, 'silhouette does not spread into a T pose');
  }
});

test('face details and fore-aft footwear preserve the local -Z forward convention', () => {
  const { root } = makeBlockPerson();
  const meshes = collect(root);
  const named = (name) => meshes.filter((mesh) => mesh.name === name);
  const eye = named('eye-white')[0];
  const head = named('head')[0];
  const shoe = named('shoe')[0];
  assert.equal(named('eye-white').length, 2);
  assert.equal(named('eye-pupil').length, 2);
  assert.ok(eye.position.z < head.position.z);
  assert.ok(shoe.position.z < 0);
  assert.ok(root.rotation.y === 0, 'neutral pose faces local -Z before world heading is applied');
});

test('arm and leg pivots remain at joints and respond to the existing swing API', () => {
  const { root, arms, legs } = makeBlockPerson(true, 0x8b5c9e, 2);
  assert.deepEqual(arms.map((arm) => arm.position.y), [1.4, 1.4]);
  assert.deepEqual(legs.map((leg) => leg.position.y), [0.7, 0.7]);
  arms[0].rotation.x = 0.28;
  legs[1].rotation.x = -0.32;
  assert.equal(arms[0].rotation.x, 0.28);
  assert.equal(legs[1].rotation.x, -0.32);
  root.updateMatrixWorld(true);
  assert.ok(Number.isFinite(arms[0].matrixWorld.elements[13]));
});

 test('original hair variants have distinct tagged silhouettes and NPC palette input is respected', () => {
  const variants = [0, 1, 2].map((variant) => collect(makeBlockPerson(true, 0x577e89, variant).root));
  const styles = variants.map((meshes) => meshes.filter((mesh) => mesh.name.startsWith('hair-')).map((mesh) => mesh.name).join('|'));
  assert.equal(new Set(styles).size, 3);
  const npc = collect(makeBlockPerson(true, 0xb47759, 1).root).find((mesh) => mesh.name === 'shirt-body');
  assert.equal(npc.material.color.getHex(), 0xb47759);
});

test('the photo prop and shared pose return to neutral after photography', () => {
  const person=makeBlockPerson();const parts=collect(person.root).filter(p=>p.name.startsWith('camera-'));
  assert.equal(parts.length,3);assert.ok(parts.every(p=>p.userData.renderEnabled===false));
  person.pose({mode:'selfie'});
  assert.ok(parts.every(p=>p.userData.renderEnabled===true));assert.ok(person.arms[1].rotation.z>2);
  person.pose({mode:'idle'});
  assert.ok(parts.every(p=>p.userData.renderEnabled===false));assert.equal(person.arms[1].rotation.z,0);
  assert.ok(person.legs.every(p=>p.rotation.x===0));
});


test('every legal citizen silhouette preserves folded bounds and surface capacity',()=>{
  const surfaces=createPixelPalette();
  for(const style of [0,1,2,3,4,5])for(const bag of [0,1,2,3])for(const outerwear of [0,1,2]){
    const {root,pose,arms}=makeBlockPerson({isNpc:true,shirt:0xb47759,surfaces,appearance:{style,bag,outerwear,nightGlow:true}});
    const meshes=collect(root),counts={};
    for(const mesh of meshes){
      assert.ok(mesh.geometry instanceof THREE.BoxGeometry);
      const kind=mesh.material.userData.pixelSurface;
      counts[kind]=(counts[kind]??0)+1;
    }
    assert.ok(meshes.length<=44);
    for(const [kind,count] of Object.entries(counts))assert.ok(count<=CHARACTER_SURFACE_PART_LIMITS[kind]);
    assert.equal(meshes[0].material.color.getHex(),0xb47759);
    const umbrella=root.getObjectByName('umbrella'),glow=root.getObjectByName('hand-glow');
    const resting=()=>{
      const box=new THREE.Box3().setFromObject(root),width=box.getSize(new THREE.Vector3()).x;
      assert.ok(box.min.y>=-.011&&box.min.y<=.011);
      assert.ok(box.max.y>=1.87&&box.max.y<=1.98);
      assert.ok(width>=.9&&width<=1.05);
      assert.deepEqual(umbrella.position.toArray(),[.38,.82,0]);
      assert.ok([...collect(umbrella),...collect(glow)].every(m=>m.userData.renderEnabled===false));
    };
    resting();
    pose({mode:'walk',phase:1,umbrellaOpen:true,handGlow:true});
    assert.equal(arms[1].rotation.x,.48);
    const grip=new THREE.Vector3(0,-.72,-.012).applyEuler(arms[1].rotation).add(arms[1].position);
    assert.ok(umbrella.position.distanceTo(grip)<1e-8);
    assert.deepEqual(umbrella.rotation.toArray().slice(0,3),[0,0,0]);
    assert.deepEqual(glow.children[0].scale.toArray(),[.12,.17,.02]);
    assert.ok(umbrella.visible&&glow.visible);
    pose({handGlow:true,umbrellaOpen:true,lantern:true});
    assert.deepEqual(glow.children[0].scale.toArray(),[.13,.15,.13]);
    for(const mode of ['camera','photo','selfie','group-photo','stand','wave']){
      pose({mode,umbrellaOpen:true,handGlow:true});
      assert.ok(!umbrella.visible&&!glow.visible);
    }
    pose();resting();
    meshes.forEach(mesh=>mesh.geometry.dispose());
    for(const mat of new Set(meshes.map(mesh=>mesh.material)))mat.dispose();
  }
  surfaces.dispose();
});

test('player polish follows idle and running gait with photo pose priority',()=>{
  const player=makeBlockPerson();
  assert.equal(player.root.getObjectByName('umbrella'),undefined);
  player.pose({polish:true,idlePhase:Math.PI/2});
  assert.deepEqual(player.arms.map(arm=>arm.rotation.x),[.025,-.025]);
  player.pose({mode:'walk',phase:Math.PI/2,run:true,polish:true});
  assert.ok(Math.abs(player.arms[0].rotation.x-.59)<1e-9);
  assert.equal(player.legs[0].rotation.x,-.55);
  player.pose({mode:'stand',phase:Math.PI/2,polish:true});
  assert.ok(player.arms.every(arm=>arm.rotation.x===0));
});
