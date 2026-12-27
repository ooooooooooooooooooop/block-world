import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createPixelPalette} from '../src/pixel-surfaces.mjs';
import {createPeopleBatch} from '../src/people-batch.mjs';
import { makeBlockPerson, CHARACTER_BODY, CHARACTER_PART_BUDGET, CHARACTER_SURFACE_PART_LIMITS, CHARACTER_SCOOTER_CONTACTS } from '../src/character.mjs';
import {resolveBodyMetrics} from '../src/character-freedom.mjs';
import {MOVE_SPEED,JOG_SPEED,RUN_SPEED} from '../src/motion.mjs';
import {createBikeModel} from '../src/bike-model.mjs';
import {createScooterModel} from '../src/scooter-model.mjs';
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

test('legacy reference proportions and shoe contact match the same mesh on the player and NPC', () => {
  for (const variant of [0,1,2,4]) for (const isNpc of [false,true]) {
    const {root,legs,getBodyAnchors,getContactPoints}=makeBlockPerson({isNpc,shirt:0x4d88b2,variant,legacyBody:true});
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
  assert.deepEqual(arms.map((arm) => arm.position.y), Array(2).fill(resolveBodyMetrics().shoulderY));
  assert.deepEqual(legs.map((leg) => leg.position.y), Array(2).fill(resolveBodyMetrics().hipY));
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
      assert.ok(box.max.y>=1.74&&box.max.y<=1.84);
      assert.ok(width>=.628-1e-7&&width<=.67);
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
  player.pose({mode:'walk',phase:0,run:true,speed:RUN_SPEED,polish:true});
  assert.ok(player.arms[0].rotation.x<-.35);
  assert.ok(player.legs[0].rotation.x>.35);
  assert.ok(player.arms[0].children.find(n=>n.isGroup).rotation.x>=.55);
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
  assert.deepEqual(counts,[[4,36],[7,39],[7,39],[3,35],[4,36],[6,38]]);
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

test('middle body is a 5.4-head adult with level soles and a .628 m shoulder silhouette',()=>{
  for(const isNpc of [false,true]){
    const {root,getBodyAnchors}=makeBlockPerson({isNpc,appearance:{bag:0}});
    const bounds=new THREE.Box3().setFromObject(root),head=new THREE.Box3().setFromObject(root.getObjectByName('head'));
    assert.ok(Math.abs(head.max.y-1.74)<1e-7);
    assert.ok(Math.abs(head.max.y-head.min.y-.322)<1e-7);
    assert.ok(Math.abs(bounds.min.y)<1e-7);
    assert.ok(Math.abs(bounds.max.x-bounds.min.x-.628)<1e-7);
    assert.ok(Math.abs(getBodyAnchors().topY-bounds.max.y)<1e-7);
  }
});

const corners = Array.from({length:32},(_,bits)=>({
  height:bits&1?145:205,build:bits&2?-100:100,shoulders:bits&4?-100:100,
  head:bits&8?-100:100,legs:bits&16?-100:100,
}));
const samples=[
  [170,65,20,-5,-35],[158,35,-20,10,-20],[188,55,95,-20,5],
  [148,-35,-45,40,-15],[202,-80,-25,-55,90],[155,85,75,100,-95],
].map(([height,build,shoulders,head,legs])=>({height,build,shoulders,head,legs}));

test('extreme bodies and six samples retain symmetric FK hips and planted support at all three speeds',()=>{
  const surfaces=createPixelPalette();
  for(const morph of [...corners,{},...samples]){
    const person=makeBlockPerson({surfaces,playerAppearance:{bodyMorph:morph},appearance:{bag:0}});
    const {root,legs,arms}=person;
    const stand=()=>assert.ok(person.getContactPoints().feet.every(foot=>Math.abs(foot.y)<1e-7));
    stand();
    assert.ok(Math.abs(person.getBodyAnchors().crownY-(morph.height??174)/100)<1e-7);
    for(const speed of [MOVE_SPEED,JOG_SPEED,RUN_SPEED]){
      const run=speed===RUN_SPEED, gaitRate=person.advanceGait(1,speed,run);
      for(let i=0;i<8;i++){
        const phase=i*Math.PI/4;
        root.position.z=-phase/gaitRate;
        person.pose({mode:'walk',speed,run,phase});
        const feet=person.getContactPoints().feet;
        const support=feet[i>=4?1:0], swing=feet[i>=4?0:1];
        const plantedKnee=legs[i>=4?1:0].children.find(node=>node.isGroup);
        assert.ok(plantedKnee.rotation.x<-.1,'support knee must stay soft');
        assert.ok(Math.abs(support.y)<1e-7);
        assert.ok(Math.abs(support.z+(i>=4?3:1)*Math.PI/(2*gaitRate)+.058)<1e-7);
        assert.ok(swing.y>=-1e-7&&swing.y<.23);
        assert.equal(legs[0].position.y,legs[1].position.y);
        for(const leg of legs){
          const knee=leg.children.find(node=>node.isGroup);
          assert.ok(knee.rotation.x<=0&&knee.rotation.x>=-1.25);
        }
        for(const arm of arms){
          const bend=arm.children.find(node=>node.isGroup).rotation.x;
          assert.ok(speed===MOVE_SPEED?bend>=.26-1e-7&&bend<=.44+1e-7:bend>=.55-1e-7&&bend<=.92+1e-7);
        }
      }
    }
    root.position.z=0;
    person.pose();
    stand();
    person.presentWeather({open:true,quality:'high'});
    const canopy=root.getObjectByName('player-umbrella');
    const rim=canopy.localToWorld(new THREE.Vector3(0,.959,0));
    assert.ok(rim.y>=person.getBodyAnchors().topY+.035-1e-7);
    person.presentWeather({open:false});
    const parts=collect(root);
    for(const part of parts)part.geometry.dispose();
    for(const mat of new Set(parts.map(part=>part.material)))mat.dispose();
  }
  surfaces.dispose();
});

test('extreme bodies preserve vehicle contact points and restore unscaled legs on dismount',t=>{
  const surfaces=createPixelPalette(), bike=createBikeModel(), scooter=createScooterModel();
  t.after(()=>{surfaces.dispose();bike.dispose();scooter.dispose();});
  const observed=[];
  for(const bodyMorph of [...corners,{},...samples]){
    const rider=makeBlockPerson({surfaces,playerAppearance:{bodyMorph}});
    const shirt=rider.root.getObjectByName('shirt-body');
    const shin=rider.root.getObjectByName('trouser-cuff');
    const restScale=shin.scale.y;
    for(const [mode,model] of [['bike',bike],['scooter',scooter]])for(const steer of [-.45,.45]){
      const pitch=.069,lean=steer*.28,phase=0;
      model.update({steer,pitch,lean});
      model.root.updateMatrixWorld(true);
      rider.pose({mode,steer,phase,pitch,lean,bikePitch:pitch,bikeLean:lean});
      const {hands,feet,seat}=rider.getContactPoints();
      const {grip,footboard,saddle}=CHARACTER_SCOOTER_CONTACTS;
      const position=(node,index,x=0,y=0,z=0)=>{
        const matrix=new THREE.Matrix4();
        node.getMatrixAt(index,matrix);
        return node.localToWorld(new THREE.Vector3(x,y,z).applyMatrix4(matrix));
      };
      if(mode==='scooter'){
        const body=model.root.getObjectByName('scooter-body'), front=model.root.getObjectByName('scooter-front');
        assert.ok(seat.distanceTo(position(body,3,0,.5,(saddle[2]-.136)/.194))<.001);
        for(const i of [0,1]){
          assert.ok(hands[i].distanceTo(position(front,10+4*i))<.001,grip.join(','));
          assert.ok(feet[i].distanceTo(position(body,0,(i?1:-1)*footboard[0]/.406,.5,(footboard[2]+.135)/.50))<.001);
        }
      }else{
        const parts=model.root.children[0];
        assert.ok(seat.distanceTo(position(parts,4,0,.5,0))<.001);
        for(const i of [0,1]){
          const bar=new THREE.Matrix4();
          parts.getMatrixAt(8,bar);
          const point=parts.worldToLocal(hands[i].clone()).applyMatrix4(bar.invert());
          assert.ok(Math.abs(point.y)<1e-5&&Math.abs(point.z)<1e-5&&Math.abs(point.x)<.5);
          const pedal=new THREE.Matrix4();
          parts.getMatrixAt(5,pedal);
          const foot=parts.worldToLocal(feet[i].clone()).applyMatrix4(pedal.invert());
          assert.ok(Math.abs(foot.y-.5)<1e-5&&Math.abs(foot.x)<.5&&Math.abs(foot.z)<.5);
        }
      }
      for(const limb of [...rider.arms,...rider.legs]){
        const joint=limb.children.find(child=>child.isGroup);
        observed.push(joint.userData.rideCompensation);
      }
    }
    rider.pose();
    assert.equal(shin.scale.y,restScale);
    assert.ok(rider.getContactPoints().feet.every(foot=>Math.abs(foot.y)<1e-7));
    assert.equal(rider.root.getObjectByName('shirt-body'),shirt);
    const parts=collect(rider.root);
    for(const part of parts)part.geometry.dispose();
    for(const mat of new Set(parts.map(part=>part.material)))mat.dispose();
  }
  assert.ok(observed.every(value=>Number.isFinite(value)&&value>=.85&&value<=1.15));
  t.diagnostic('ride segment scale '+Math.min(...observed).toFixed(3)+' to '+Math.max(...observed).toFixed(3));
});

test('player food-play integration exposes handheld food API without affecting NPC rig budgets',()=>{
  const npc=makeBlockPerson({isNpc:true});
  assert.equal(npc.syncFoodPlay,undefined);
  assert.equal(npc.root.getObjectByName('food-off-hand'),undefined);

  const player=makeBlockPerson();
  assert.equal(typeof player.syncFoodPlay,'function');
  assert.equal(typeof player.disposeFoodProps,'function');
  player.syncFoodPlay({
    held:{id:'milk-tea',heldVisual:'tea-cup',biteCount:4,steam:0,selections:['brown-pearl'],milkTea:{cupSize:'large',isHot:false,ice:'less',sweetness:'half',toppings:['brown-pearl'],sipCount:4}},
    heldState:'held',
  });
  player.pose({mode:'idle',dt:.016});
  assert.equal(player.getFoodActionState().cupSize,'large');
  assert.equal(player.root.getObjectsByProperty('isPointLight',true).length,0);
  player.syncFoodPlay(
    {held:null,heldState:'delivered'},
    {type:'deliver',deliveredItem:{id:'milk-tea',heldVisual:'tea-cup',biteCount:4,milkTea:{cupSize:'large',isHot:false,sipCount:4}}},
  );
  player.pose({mode:'idle',dt:.15});
  assert.equal(player.getFoodActionState().phase,'deliver');
  player.pose({mode:'idle',dt:.80});
  assert.equal(player.getFoodActionState().acting,false);
  assert.equal(player.root.getObjectByName('street-life-hand').children.length,0);
  player.disposeFoodProps();
});
