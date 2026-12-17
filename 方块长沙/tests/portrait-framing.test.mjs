import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {portraitFraming,createThirdPersonRig} from '../src/camera-rig.mjs';
test('a two-person square portrait fits actual subject bounds at a useful distance',()=>{
  const frame=portraitFraming({width:3.9,height:2.5,depth:.7,fov:68,aspect:1});
  assert.ok(frame.orbitMeters>3&&frame.orbitMeters<5);assert.equal(frame.lookAhead,0);
  const tangent=Math.tan(68*Math.PI/360);assert.ok(3.9/(2*(frame.orbitMeters-.35)*tangent)<.85);
});
test('narrow portrait and larger groups require more distance while solo portraits avoid the 9m landscape orbit',()=>{
  const args={width:3.9,height:2.5,depth:.7,fov:68};
  assert.ok(portraitFraming({...args,aspect:9/16}).orbitMeters>portraitFraming({...args,aspect:16/9}).orbitMeters);
  assert.ok(portraitFraming({width:1.4,height:2.5,depth:.5,fov:68,aspect:1}).orbitMeters<3);
});
test('portrait composition targets the group rather than looking two metres past it',()=>{
  const camera=new THREE.PerspectiveCamera(68,1,.1,100),rig=createThirdPersonRig(camera),frame=portraitFraming({width:3.9,height:2.5,depth:.7,fov:68,aspect:1,targetHeight:1.15});
  const result=rig.update({x:0,y:0,z:0,yaw:0,pitch:.12,photo:true,...frame});camera.updateMatrixWorld(true);
  const target=new THREE.Vector3(0,1.15,0).project(camera);assert.ok(Math.abs(target.x)<1e-6&&Math.abs(target.y)<1e-6);assert.equal(result.orbitMeters,frame.orbitMeters);
});
