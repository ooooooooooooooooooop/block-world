import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createPixelPalette} from '../src/pixel-surfaces.mjs';
import {createPeopleBatch} from '../src/people-batch.mjs';
import { makeBlockPerson, CHARACTER_BODY, CHARACTER_PART_BUDGET, CHARACTER_SURFACE_PART_LIMITS } from '../src/character.mjs';
import { DEFAULT_PLAYER_APPEARANCE, PLAYER_APPEARANCE_OPTIONS } from '../src/player-appearance.mjs';

function collect(root) {
  const meshes = [];
  root.traverse((node) => { if (node.isMesh) meshes.push(node); });
  return meshes;
}

test('street toy mounts follow joints and preserve the standing body and face through appearance changes',()=>{
  const person=makeBlockPerson();
  const {root}=person;
  const headMount=root.getObjectByName('street-toy-head');
  const wristMount=root.getObjectByName('street-toy-wrist');
  const handMount=root.getObjectByName('street-toy-hand');
  const before=person.getBodyAnchors();
  assert.equal(headMount.position.y,CHARACTER_BODY.crownY);
  assert.equal(headMount.parent,root.getObjectByName('head').parent);
  assert.equal(wristMount.parent,handMount.parent);
  assert.equal(collect(root).some(mesh=>mesh.name.startsWith('street-toy-')),false);
  const duck=new THREE.Group();
  duck.name='street-toy-bouncing-duck-hat';
  headMount.add(duck);
  root.userData.streetToyPose={kind:'nod',progress:.5};
  person.pose({mode:'walk',phase:Math.PI/2});
  assert.ok(headMount.parent.rotation.x>.4);
  assert.ok(duck.position.y>.1);
  person.setPlayerAppearance({eyeShape:2,eyeSpacing:1,mouthShape:2,hairStyle:4});
  person.setStreetProp('tea-cup');
  assert.equal(root.getObjectByName(duck.name),duck);
  assert.equal(root.getObjectByName('street-toy-hand'),handMount);
  assert.equal(person.getBodyAnchors().crownY,before.crownY);
  assert.equal(person.getBodyAnchors().eyeY,before.eyeY);
  assert.equal(root.getObjectByName('eye-white').scale.y,1.32);
  assert.equal(root.getObjectByName('mouth').scale.y,2.3);
  person.pose({mode:'bike'});
  assert.equal(duck.position.y,0);
  assert.equal(root.getObjectByName('street-life-hand').visible,false);
});

test('player and NPC retain the required root and paired limb groups', () => {
  for (const isNpc of [false, true]) {
    const person = makeBlockPerson(isNpc, 0x4d88b2, 1);
    assert.ok(person.root instanceof THREE.Group);
    assert.equal(person.arms.length, 2);
    assert.equal(person.legs.length, 2);
    for (const limb of [...person.arms, ...person.legs]) assert.ok(limb instanceof THREE.Group);
  }
});

test('adult proportions and shoe contact match the same mesh on the player and NPC', () => {
  for (const variant of [0,1,2,4]) for (const isNpc of [false,true]) {
    const {root,legs,getBodyAnchors,getContactPoints}=makeBlockPerson(isNpc,0x4d88b2,variant);
    const meshes = collect(root);
    // The crowd renderer enforces both this total limit and per-surface capacities.
    assert.ok(meshes.length <= CHARACTER_PART_BUDGET, `NPC batch budget (${CHARACTER_PART_BUDGET}): ${meshes.length}`);
    for (const mesh of meshes) assert.ok(mesh.geometry instanceof THREE.BoxGeometry, mesh.name);
    root.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(root);
    const head=new THREE.Box3().setFromObject(root.getObjectByName('head'));
    const {eyeY,crownY,topY}=getBodyAnchors();
    const height=head.max.y-bounds.min.y, ratio=height/(head.max.y-head.min.y);
    const legRatio=(legs[0].getWorldPosition(new THREE.Vector3()).y-bounds.min.y)/height;
    assert.ok(Math.abs(bounds.min.y)<1e-7);
    assert.ok(getContactPoints().feet.every(foot=>Math.abs(foot.y)<1e-7));
    assert.ok(height>=1.70&&height<=1.78);
    assert.ok(ratio>=6.5&&ratio<=7);
    assert.ok(legRatio>=.47&&legRatio<=.50);
    assert.ok(Math.abs(crownY-head.max.y)<1e-7);
    assert.ok(Math.abs(topY-bounds.max.y)<1e-7);
    assert.ok(Math.abs(eyeY-root.getObjectByName('eye-white').getWorldPosition(new THREE.Vector3()).y)<1e-7);
    assert.ok(bounds.max.x-bounds.min.x>=.44&&bounds.max.x-bounds.min.x<=.50);
    assert.ok(Math.abs(new THREE.Box3().setFromObject(root.getObjectByName('shoe')).getSize(new THREE.Vector3()).z-.255)<1e-7);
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
  assert.deepEqual(arms.map((arm) => arm.position.y), [CHARACTER_BODY.shoulderY,CHARACTER_BODY.shoulderY]);
  assert.deepEqual(legs.map((leg) => leg.position.y), [CHARACTER_BODY.hipY,CHARACTER_BODY.hipY]);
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
    const {root,pose,arms,getContactPoints}=makeBlockPerson({isNpc:true,shirt:0xb47759,surfaces,appearance:{style,bag,outerwear,nightGlow:true}});
    const meshes=collect(root),counts={};
    for(const mesh of meshes){
      assert.ok(mesh.geometry instanceof THREE.BoxGeometry);
      const kind=mesh.material.userData.pixelSurface;
      counts[kind]=(counts[kind]??0)+1;
    }
    assert.ok(meshes.length<=CHARACTER_PART_BUDGET);
    for(const [kind,count] of Object.entries(counts))assert.ok(count<=CHARACTER_SURFACE_PART_LIMITS[kind]);
    assert.equal(root.getObjectByName('shirt-body').material.color.getHex(),0xb47759);
    const umbrella=root.getObjectByName('umbrella'),glow=root.getObjectByName('hand-glow');
    const resting=()=>{
      const box=new THREE.Box3().setFromObject(root),width=box.getSize(new THREE.Vector3()).x;
      assert.ok(box.min.y>=-.011&&box.min.y<=.011);
      assert.ok(box.max.y>=1.74&&box.max.y<=1.80);
      assert.ok(width>=.44&&width<=.53);
      assert.equal(umbrella.visible,false);
      assert.ok([...collect(umbrella),...collect(glow)].every(m=>m.userData.renderEnabled===false));
    };
    resting();
    pose({mode:'walk',phase:1,umbrellaOpen:true,handGlow:true});
    assert.equal(arms[1].rotation.x,.48);
    assert.ok(umbrella.getWorldPosition(new THREE.Vector3()).distanceTo(getContactPoints().hands[1])<1e-8);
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
  assert.ok(Math.abs(player.legs[0].rotation.x+.3025)<1e-9);
  player.pose({mode:'stand',phase:Math.PI/2,polish:true});
  assert.ok(player.arms.every(arm=>arm.rotation.x===0));
});

test('NPC instancing follows the shared rig through a posed walk and a closed umbrella',()=>{
  const surfaces=createPixelPalette();
  const person=makeBlockPerson({isNpc:true,surfaces,appearance:{style:2,bag:1,outerwear:1,nightGlow:true}});
  const actor={root:person.root,parts:collect(person.root)};
  const batch=createPeopleBatch({surfaces,maxPeople:1,idOf:()=>1});
  actor.root.position.set(12,3,-5);
  actor.root.rotation.y=.68;
  for (const open of [true,false]) {
    person.pose({mode:'walk',phase:.9,umbrellaOpen:open,handGlow:open});
    actor.root.updateMatrixWorld(true);
    batch.update([actor]);
    const visible=actor.parts.filter(p=>p.userData.renderEnabled!==false);
    assert.equal(batch.evidence().count,visible.length);
    for (const kind of ['skin','hair','cloth','leather','glow']) {
      const mesh=batch.root.getObjectByName('people-'+kind);
      const parts=visible.filter(p=>p.material.userData.pixelSurface===kind);
      assert.equal(mesh.count,parts.length);
      for (const [index,part] of parts.entries()) {
        const {width,height,depth}=part.geometry.parameters;
        const expected=part.matrixWorld.clone().scale(new THREE.Vector3(width,height,depth));
        const actual=new THREE.Matrix4();
        mesh.getMatrixAt(index,actual);
        assert.ok(actual.elements.every((v,i)=>Math.abs(v-expected.elements[i])<1e-6),part.name);
      }
    }
  }
  batch.dispose();
  for(const mesh of actor.parts)mesh.geometry.dispose();
  for(const material of new Set(actor.parts.map(mesh=>mesh.material)))material.dispose();
  surfaces.dispose();
});

function modelParts(root) {
  return collect(root).map(mesh => ({
    name:mesh.name, parent:mesh.parent.name, position:mesh.position.toArray(), scale:mesh.scale.toArray(),
    geometry:mesh.geometry.parameters, color:mesh.material.color.getHex(), surface:mesh.material.userData.pixelSurface,
    visible:mesh.visible, renderEnabled:mesh.userData.renderEnabled,
  }));
}

test('explicit default appearances and old saves use the same player model', () => {
  const surfaces=createPixelPalette();
  const legacy=makeBlockPerson({surfaces});
  const configured=makeBlockPerson({surfaces,playerAppearance:DEFAULT_PLAYER_APPEARANCE});
  assert.deepEqual(modelParts(configured.root),modelParts(legacy.root));
  assert.equal(configured.setPlayerAppearance(undefined),false);
});

test('changing only facial fields changes face meshes in place and matches fresh construction', () => {
  const player=makeBlockPerson();
  const before=modelParts(player.root);
  const face={eyeShape:1,eyeSpacing:2,mouthShape:2};
  assert.equal(player.setPlayerAppearance(face),true);
  assert.equal(player.setPlayerAppearance(face),false);
  const after=modelParts(player.root);
  const changed=after.filter((part,index)=>JSON.stringify(part)!==JSON.stringify(before[index]));
  assert.deepEqual(changed.map(part=>part.name),['eye-white','eye-pupil','eye-white','eye-pupil','mouth']);
  assert.deepEqual(after,modelParts(makeBlockPerson({playerAppearance:face}).root));
  assert.equal(player.setPlayerAppearance(null),true);
  assert.deepEqual(modelParts(player.root),before);
});

test('all offered hair styles fit the existing part budgets', () => {
  const counts=PLAYER_APPEARANCE_OPTIONS.hairStyle.map((style,hairStyle)=>{
    const {root}=makeBlockPerson({playerAppearance:{hairStyle}});
    const meshes=collect(root), surfaces={};
    for (const {material} of meshes) {
      const kind=material.userData.pixelSurface;
      surfaces[kind]=(surfaces[kind]??0)+1;
    }
    assert.ok(meshes.length<=CHARACTER_PART_BUDGET,style);
    for (const [kind,count] of Object.entries(surfaces)) assert.ok(count<=CHARACTER_SURFACE_PART_LIMITS[kind],style);
    assert.equal(root.getObjectsByProperty('isPointLight',true).length,0);
    return [surfaces.hair,meshes.length];
  });
  assert.deepEqual(counts,[[4,34],[7,37],[7,37],[3,33],[4,34],[6,36]]);
});

test('appearance changes preserve the active rig, camera and held item without disposing shared textures', () => {
  const surfaces=createPixelPalette();
  const player=makeBlockPerson({surfaces}), peer=makeBlockPerson({surfaces,playerAppearance:{hairStyle:4}});
  const {root,arms,legs,pose}=player;
  const hand=root.getObjectByName('street-life-hand'), camera=root.getObjectByName('travel-camera');
  const hairParts=collect(root).filter(mesh=>mesh.name.startsWith('hair-'));
  let disposedGeometries=0, disposedTextures=0;
  for (const mesh of hairParts) mesh.geometry.addEventListener('dispose',()=>disposedGeometries++);
  const sharedHair=surfaces.texture('hair');
  sharedHair.addEventListener('dispose',()=>disposedTextures++);
  player.setStreetProp('noodle-bowl');
  const held=hand.children[0];
  root.position.set(4,5,6);
  root.rotation.y=.7;
  for (const [mode,hairStyle,mouthShape,changed] of [
    ['bike',4,1,true], ['selfie',1,1,true], ['group-photo',1,1,false], ['wave',1,2,true], ['seated',1,1,true],
  ]) {
    pose({mode,phase:.7,steer:.2});
    const transforms=[...arms,...legs,hand,camera].map(part=>[part.position.toArray(),part.rotation.toArray(),part.visible]);
    assert.equal(player.setPlayerAppearance({hairStyle,skinTone:4,shirtColor:3,hairColor:5,mouthShape}),changed);
    assert.deepEqual([...arms,...legs,hand,camera].map(part=>[part.position.toArray(),part.rotation.toArray(),part.visible]),transforms);
    assert.equal(arms[0].getObjectByName('travel-camera'),camera);
    assert.equal(arms[1].getObjectByName('street-life-hand'),hand);
    assert.equal(hand.children[0],held);
  }
  assert.equal(disposedGeometries,4);
  assert.equal(disposedTextures,0);
  assert.equal(peer.root.getObjectByName('hair-cap').material.map,sharedHair);
  assert.deepEqual(player.root.position.toArray(),[4,5,6]);
  assert.equal(player.root.rotation.y,.7);
  assert.equal(player.root.getObjectByName('shirt-body').material.color.getHex(),PLAYER_APPEARANCE_OPTIONS.shirtColor[3]);
  assert.equal(player.root.getObjectByName('head').material.color.getHex(),PLAYER_APPEARANCE_OPTIONS.skinTone[4]);
  assert.equal(player.root.getObjectByName('hair-cap').material.color.getHex(),PLAYER_APPEARANCE_OPTIONS.hairColor[5]);
});
