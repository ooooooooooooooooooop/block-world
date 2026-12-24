import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createThirdPersonRig} from '../src/camera-rig.mjs';
import {computeCascadeShadowBias, createCascadedShadows} from '../src/cascaded-shadows.mjs';
import {createG4ContactShadows} from '../src/g4-contact-shadows.mjs';
import {createShadowBasis, setCelestialDirection} from '../src/city-lighting.mjs';

const pose = {x:0, y:0, z:0, yaw:0, pitch:0, orbitMeters:4, dt:0};
function fixture(aspect, near=.1) {
  const camera = new THREE.PerspectiveCamera(65, aspect, near, 6000);
  return {camera, rig:createThirdPersonRig(camera)};
}
function corner(camera) {
  camera.updateMatrixWorld();
  return new THREE.Vector3(1, 1, -1).unproject(camera);
}
function sliver(point) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(.012,.012,.003), new THREE.MeshBasicMaterial());
  mesh.position.copy(point);
  mesh.name = 'thin-eave';
  mesh.updateMatrixWorld();
  return mesh;
}

for (const aspect of [16/9, 9/16]) {
  test('0/16/49 ms corner-only crossing and recovery, aspect ' + aspect, () => {
    const {camera,rig} = fixture(aspect);
    rig.update(pose);
    const a = corner(camera);
    const turn = {...pose,yaw:Math.PI/2,dt:.016};
    rig.update(turn);
    const mesh = sliver(a.lerp(corner(camera),.5));
    const occluders = [mesh];
    rig.reset();
    assert.equal(rig.update({...pose,occluders}).blocked,false);
    const hit = rig.update({...turn,occluders});
    assert.equal(hit.frameSweepHits,1);
    assert.equal(hit.obstruction,mesh.name);
    assert.ok(hit.solvedDistance < hit.idealDistance);
    mesh.position.y += 5;
    mesh.updateMatrixWorld();
    const clear = rig.update({...turn,dt:.033,occluders});
    assert.equal(clear.blocked,false);
    assert.ok(clear.solvedDistance > hit.solvedDistance && clear.solvedDistance < clear.idealDistance);
    const late = rig.update({...turn,dt:60,occluders});
    assert.equal(late.solvedDistance,late.idealDistance);
    assert.ok([...camera.position,...camera.quaternion].every(Number.isFinite));
    mesh.position.y -= 5;
    mesh.updateMatrixWorld();
    for (const mode of ['transparent','portal','reset']) {
      mesh.material.transparent = mode === 'transparent';
      rig.reset();
      rig.update({...pose,occluders});
      if (mode === 'reset') rig.reset();
      const result = rig.update({...turn,occluders,portalTransition:mode === 'portal'});
      assert.equal(result.solvedDistance,result.idealDistance,mode);
    }
  });
}

test('final projected corner outside old 22 cm danger margin catches a thin lip', () => {
  const {camera,rig} = fixture(2,.4);
  rig.update(pose);
  const mesh = sliver(corner(camera).lerp(camera.position,.12));
  rig.reset();
  const result = rig.update({...pose,occluders:[mesh]});
  assert.equal(result.finalCornerHits,1);
  assert.ok(result.nearClipProtected && result.blocked);
});

test('fixed sun: independently disable cascade and contact layers and bound all bias levels', t => {
  const {camera} = fixture(16/9);
  const scene = new THREE.Scene(), sun = new THREE.DirectionalLight();
  scene.add(sun,sun.target);
  const csm = createCascadedShadows(scene,sun);
  const contact = createG4ContactShadows({addPass:()=>()=>{}},{quality:'high',enabled:true,sunElevationDeg:32});
  t.after(()=>{contact.dispose(); csm.release();});
  csm.setQuality('high');
  const direction = setCelestialDirection(113,32);
  for (const [cascadeOn,contactOn] of [[true,true],[false,true],[true,false]]) {
    csm.setMode(cascadeOn?'full':'off');
    csm.stageNear(camera,createShadowBasis(direction),0,0);
    contact.setConfig({enabled:contactOn});
    assert.equal(contact.evidence().active,contactOn);
    assert.ok([sun,...csm.farLights].every(light=>light.castShadow===cascadeOn));
  }
  for (const [i,lo,hi,min,max] of [[0,.14,.44,.00048,.002],[1,.24,.84,.00072,.0029],[2,.36,1.42,.00094,.0039]]) {
    for (const [extent,size] of [[16,16384],[80,2048],[900,256]]) {
      const {normalBias,bias} = computeCascadeShadowBias(extent,size,direction.y,i===0,i);
      assert.ok(normalBias>=lo && normalBias<=hi && -bias>=min && -bias<=max);
    }
  }
});
