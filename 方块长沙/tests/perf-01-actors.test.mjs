import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {pedestrianLane,runActorFrame,shouldDeferNpcStep,sweepActors} from '../src/actor-motion.mjs';
import {createPeopleBatch} from '../src/people-batch.mjs';
import {rebaseCameraPosition,shadowRefreshDue} from '../src/world.mjs';

test('shared actor occupancy agrees with filtered occupancy and observes commits in order',()=>{
 const from={x:0,y:0,z:0},to={x:4,y:0,z:0};
 const shared=[{id:'self',...from},{id:'first',x:2,y:0,z:0},{id:'second',x:2,y:0,z:0}];
 const lane={position:from,velocity:{x:1,z:0},normal:{x:0,z:1},lane:0,preferredLane:0,limit:2};
 const assertEquivalent=()=>{
  assert.deepEqual(sweepActors(from,to,shared,'self'),sweepActors(from,to,shared.slice(1)));
  assert.equal(pedestrianLane({...lane,neighbors:shared,excludeId:'self'}),pedestrianLane({...lane,neighbors:shared.slice(1)}));
 };
 assertEquivalent();
 assert.equal(sweepActors(from,to,shared,'self').id,'first');
 shared[1].z=5;
 assertEquivalent();
 assert.equal(sweepActors(from,to,shared,'self').id,'second');
});

test('slow frame reserves a substep for a short tap and preserves look once',()=>{
 const calls=[],step=(dt,input)=>calls.push({dt,...input});
 runActorFrame([{dt:.118,input:{yawDelta:2,pitchDelta:3}},{dt:.014,input:{jump:true}},{dt:.118,input:{jump:false}}],step);
 assert.equal(calls.length,5);
 assert(calls.every(c=>c.dt<=.05));
 assert(calls.some(c=>c.jump));
 assert.equal(calls.at(-1).jump,false);
 assert.equal(calls.reduce((n,c)=>n+(c.yawDelta||0),0),2);
 assert.equal(calls.reduce((n,c)=>n+(c.pitchDelta||0),0),3);
 const overflow=[];
 runActorFrame(Array.from({length:8},(_,i)=>({dt:.01,input:{jump:i===5}})),(dt,input)=>overflow.push(input));
 assert.equal(overflow.length,5);
 assert.deepEqual(overflow.at(-1).jumpEdges,[false,true,false,false]);
});

test('distant cadence alternates stable IDs and protects nearby actors',()=>{
 const position={x:55.01,y:0,z:0},player={x:0,y:0,z:0},id='walker';
 const input={frameParity:0,idParity:1,position,player,id,neighbors:[{id,...position}]};
 assert.equal(shouldDeferNpcStep(input),true);
 assert.equal(shouldDeferNpcStep({...input,frameParity:1}),false);
 assert.equal(shouldDeferNpcStep({...input,deferred:.016}),false);
 assert.equal(shouldDeferNpcStep({...input,position:{x:55,y:0,z:0}}),false);
 assert.equal(shouldDeferNpcStep({...input,neighbors:[{id:'nearby',x:58,y:0,z:0}]}),false);
 assert.equal(shouldDeferNpcStep({...input,neighbors:[{id:'other floor',x:58,y:3,z:0}]}),true);
});

test('shadow dirtiness uses old and new caster bounds in the directional light frustum',()=>{
 const light=new THREE.DirectionalLight();
 light.position.set(0,300,0);
 Object.assign(light.shadow.camera,{left:-50,right:50,top:50,bottom:-50,near:.1,far:600});
 light.updateMatrixWorld();light.target.updateMatrixWorld();light.shadow.updateMatrices(light);
 const frustum=light.shadow.getFrustum();
 const texture=new THREE.Texture();texture.userData.repeatMetres=1;
 const batch=createPeopleBatch({surfaces:{texture:()=>texture},idOf:a=>a.id});
 const root=new THREE.Group(),material=new THREE.MeshLambertMaterial();
 material.userData.pixelSurface='flat';
 const part=new THREE.Mesh(new THREE.BoxGeometry(1,2,1),material);
 root.add(part);
 const actor={id:'person',root,parts:[part]};
 const update=(x,y=0,actors=[actor])=>{root.position.set(x,y,0);root.updateMatrixWorld(true);return batch.update(actors,frustum);};
 assert.equal(update(250),false);
 assert.equal(update(251),false);
 assert.equal(update(0,250),true);
 assert.equal(update(0,250),false);
 part.rotation.y=.2;
 assert.equal(update(0,250),true);
 assert.equal(update(250),true);
 assert.equal(update(250,0,[]),false);
 assert.equal(update(0),true);
 root.visible=false;
 assert.equal(update(0),true);
 const target=new THREE.Vector3();
 assert.equal(shadowRefreshDue(false,false,80,79,target,target,true),false);
 assert.equal(shadowRefreshDue(false,false,80,80,target,target,true),true);
 batch.dispose();part.geometry.dispose();material.dispose();texture.dispose();
});

test('NPC view preserves visibility on the 2048 m floating-origin frame',()=>{
 const camera=new THREE.PerspectiveCamera(65,16/9,.1,400);
 const frustum=new THREE.Frustum(),matrix=new THREE.Matrix4();
 const testView=(x,z)=>{
  camera.updateMatrixWorld();
  frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
  return frustum.intersectsSphere(new THREE.Sphere(new THREE.Vector3(x,1,z),2));
 };
 camera.position.set(2030,1,1020);
 camera.lookAt(2080,1,1020);
 assert.equal(testView(2100,1020),true);
 assert.equal(testView(2100-2048,1020-1024),false);
 rebaseCameraPosition(camera,0,0,2048,1024);
 assert.equal(testView(2100-2048,1020-1024),true);
 assert.equal(testView(1980-2048,1020-1024),false);
});
