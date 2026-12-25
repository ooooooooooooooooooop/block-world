import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {CHARACTER_BODY,makeBlockPerson} from '../src/character.mjs';
import {createPassageCameraClearance,createThirdPersonRig,snapshotCameraOccluders,snapshotCameraOccludersSteps,nearCameraOccluders} from '../src/camera-rig.mjs';
import {decorateWuyiEntrances} from '../src/wuyi-entrances.mjs';
import {GROUND_FLIGHTS,flightOffset} from '../src/wuyi-underground.mjs';

function setup() {
  const camera=new THREE.PerspectiveCamera(65,1.6,.1,6000);
  return {camera,rig:createThirdPersonRig(camera)};
}
function wall(x=0,width=8,transparent=false) {
  const mesh=new THREE.Mesh(new THREE.BoxGeometry(width,8,.2),
    new THREE.MeshBasicMaterial({transparent,opacity:transparent?.4:1}));
  mesh.position.set(x,2,3);mesh.updateWorldMatrix(true,true);return mesh;
}
const pose={x:0,y:0,z:0,yaw:0,pitch:0,dt:1/60};

test('the assembled 6C, station and 6D roofs stop a rising boom in the correct storey',()=>{
  const {camera,rig}=setup(),clearance=createPassageCameraClearance(camera);
  const root=new THREE.Group(),entry={originX:-3072,originZ:0,furniture:[],pedestrianPaths:[]};
  const material=new THREE.MeshLambertMaterial();
  const materials=Object.fromEntries(['cream','trim','clearGlass','pavement','hedge','leaf','dark','orange','glow','aqua','white','wood'].map(name=>[name,material]));
  decorateWuyiEntrances(root,entry,()=>62.5,materials,()=>{});
  const snapshots=snapshotCameraOccluders(root);
  const cases=[
    ['wuyi-portal-6C',-2835.404,94.407,Math.PI/2,3.05],
    ['wuyi-station-ne',-2828,113.701,Math.PI/2,3.05],
    ['wuyi-portal-6D',-2819.202,106,0,2.85],
  ];
  for(const [id,worldX,z,yaw,clearHeight] of cases){
    const room=entry.undergroundEvidence.passages.find(room=>room.id===id);
    const supportY=room.floorY,x=worldX-entry.originX;
    const occluders=nearCameraOccluders(snapshots,root.matrixWorld,{x,y:supportY+1.72,z},10);
    const eye=clearance.eyeY({x,z,supportY,feetY:supportY+.8,occluders});
    assert.ok(eye>=supportY+CHARACTER_BODY.eyeY&&eye<room.ceilingY,id);
    assert.ok(Math.abs(room.ceilingY-supportY-clearHeight)<1e-8,id);
    clearance.setNear(0,{thirdPerson:true,occluders});
    const result=rig.update({x,y:supportY,z,yaw,pitch:-1.25,passageEyeY:eye,occluders});
    assert.equal(result.rayCount,5);
    assert.ok(result.blocked&&camera.position.y+camera.near<room.ceilingY,id);
  }
});

test('a low lintel caps the eye and pulls the boom in before a nearby wall',()=>{
  const {camera,rig}=setup(),clearance=createPassageCameraClearance(camera);
  const lintel=new THREE.Mesh(new THREE.BoxGeometry(4,.35,.44),new THREE.MeshBasicMaterial());
  lintel.position.set(0,2.035,0);lintel.updateMatrixWorld();
  const close=wall();close.position.z=.135;close.updateMatrixWorld();
  const eye=clearance.eyeY({x:0,z:0,supportY:0,feetY:.23,occluders:[lintel]});
  assert.ok(eye+.15<1.86);
  const result=rig.update({...pose,passageEyeY:eye,occluders:[lintel,close]});
  assert.ok(result.blocked&&camera.position.z<.035);
  camera.position.set(0,eye,.06);
  clearance.setNear(0,{yaw:0,pitch:0,occluders:[close]});
  assert.equal(camera.near,.1);
  camera.position.set(0,eye,-.01);
  clearance.setNear(1/60,{yaw:Math.PI,pitch:0,occluders:[close]});
  assert.ok(camera.near<.045);
  const compressed=camera.near;
  clearance.setNear(1/60);
  assert.ok(camera.near>compressed&&camera.near<.1);
  clearance.setNear(0);
  assert.equal(camera.near,.1);
});

test('assembled Wuyi south stair treads and rails leave standing eye height clear',()=>{
  const {camera}=setup(),clearance=createPassageCameraClearance(camera);
  const root=new THREE.Group(),entry={originX:-3072,originZ:0,furniture:[],pedestrianPaths:[]};
  const material=new THREE.MeshLambertMaterial();
  const materials=Object.fromEntries(['cream','trim','clearGlass','pavement','hedge','leaf','dark','orange','glow','aqua','white','wood'].map(name=>[name,material]));
  decorateWuyiEntrances(root,entry,()=>62.5,materials,()=>{});
  const snapshots=snapshotCameraOccluders(root);
  for(const [worldX,supportY,z] of [[-2833,62.12,109.8],[-2830.4,61.8,109]]){
    const x=worldX-entry.originX;
    const occluders=nearCameraOccluders(snapshots,root.matrixWorld,{x,y:supportY,z},4);
    const eye=clearance.eyeY({x,z,supportY,feetY:supportY,occluders});
    assert.ok(Math.abs(eye-supportY-CHARACTER_BODY.eyeY)<1e-8,`${worldX},${z}: ${eye-supportY} m`);
  }
});

test('both stair treads bound eye lag on descent and ascent while retaining the smoothed pose',()=>{
  const {camera}=setup(),clearance=createPassageCameraClearance(camera);
  for(const flight of GROUND_FLIGHTS)for(const sign of [-1,1]){
    let feetY=62.5+flightOffset(flight,sign===1?0:flight.length);
    let previousEye=feetY+CHARACTER_BODY.eyeY;
    for(let i=0;i<=90;i++){
      const along=flight.length*(sign===1?i:90-i)/90;
      const supportY=62.5+flightOffset(flight,along);
      feetY+=(supportY-feetY)*(1-Math.exp(-18/60));
      const eye=clearance.eyeY({x:0,z:0,supportY,feetY,occluders:[]});
      assert.ok(Math.abs(eye-supportY-CHARACTER_BODY.eyeY)<=.241);
      assert.ok(Math.abs(eye-previousEye)<.20);
      previousEye=eye;
    }
  }
});

test('street composition frames feet and hair at 2.8 metres in landscape and portrait',()=>{
  const {camera,rig}=setup(),person=makeBlockPerson(),{eyeY,topY}=person.getBodyAnchors();
  for(const aspect of [16/9,9/16]){
    camera.aspect=aspect;camera.updateProjectionMatrix();
    const e=rig.update(pose);
    camera.updateMatrixWorld();
    assert.equal(e.solvedDistance,2.8);
    assert.equal(e.hideAvatar,false);
    assert.equal(e.blocked,false);
    assert.equal(camera.position.y,eyeY);
    for(const point of [new THREE.Vector3(.45,0,0),new THREE.Vector3(-.45,topY,0)]){
      point.project(camera);
      assert.ok(Math.abs(point.x)<1&&Math.abs(point.y)<1&&Math.abs(point.z)<1);
    }
    assert.ok(Math.abs(camera.getWorldDirection(new THREE.Vector3()).y)<.05);
  }
});
test('third-person photography retains its independent nine metre orbit',()=>{
  const {camera,rig}=setup();
  const e=rig.update({...pose,photo:true,dt:0});
  assert.equal(e.orbitMeters,9);assert.ok(Math.abs(camera.position.z-9)<1e-10);
});
test('upward views keep their horizontal orbit above opaque ground and still respect walls',()=>{
  const ground=new THREE.Mesh(new THREE.BoxGeometry(30,.2,30),new THREE.MeshBasicMaterial());
  ground.position.y=.2;
  ground.updateWorldMatrix(true,false);
  const {camera,rig}=setup();
  for(const pitch of [.29,.55,1.35]){
    const state=rig.update({...pose,pitch,dt:0,occluders:[ground],groundAt:()=>.3});
    assert.equal(state.blocked,false);
    assert.equal(state.hideAvatar,false);
    assert.ok(camera.position.y>=1.1-1e-8);
    assert.ok(camera.position.z>=2.24-1e-8);
  }
  const close=wall();
  close.position.z=2.4;
  close.updateWorldMatrix(true,false);
  const state=rig.update({...pose,pitch:.55,occluders:[close,ground],groundAt:()=>.3});
  assert.equal(state.blocked,true);
  assert.ok(state.solvedDistance>1.6 && state.solvedDistance<2.2);
  assert.equal(state.hideAvatar,false);
});
test('a ground-level opaque wall immediately pulls the camera in front of its face',()=>{
  const {camera,rig}=setup();rig.update(pose);const e=rig.update({...pose,occluders:[wall()]});
  assert.equal(e.blocked,true);assert.ok(e.hitRays>=1);assert.ok(camera.position.z<2.9-.2);
});
test('near-plane corner rays catch an obstruction missed by the centre line',()=>{
  const {rig}=setup();const e=rig.update({...pose,occluders:[wall(.20,.08)]});
  assert.equal(e.blocked,true);assert.ok(e.hitRays>0&&e.hitRays<5);
});
test('transparent facade decoration does not push the camera in',()=>{
  const {rig}=setup();const e=rig.update({...pose,occluders:[wall(0,8,true)]});
  assert.equal(e.blocked,false);assert.equal(e.candidateMeshes,0);
});
test('restoring camera distance is frame-rate independent and never overshoots',()=>{
  const a=setup(),b=setup();a.rig.update({...pose,occluders:[wall()]});b.rig.update({...pose,occluders:[wall()]});
  let ea,eb;for(let i=0;i<60;i++)ea=a.rig.update({...pose,dt:1/60});for(let i=0;i<20;i++)eb=b.rig.update({...pose,dt:1/20});
  assert.ok(Math.abs(ea.solvedDistance-eb.solvedDistance)<1e-10);assert.ok(ea.solvedDistance<=ea.idealDistance);
});
test('changing yaw has no additional smoothing delay',()=>{
  const {camera,rig}=setup();rig.update(pose);rig.update({...pose,yaw:Math.PI/2});
  assert.ok(camera.position.x<-2.79);assert.ok(Math.abs(camera.position.z)<1e-10);
});

test('query shapes retain exact transforms after batching and floating-origin rebasing',()=>{
  const root=new THREE.Group();root.position.set(1000,0,2000);
  const group=new THREE.Group();group.position.set(2,0,0);group.rotation.y=Math.PI/4;root.add(group);
  const mesh=wall(0,1);group.add(mesh);
  const records=snapshotCameraOccluders(root);const original=mesh.matrixWorld.clone();
  group.remove(mesh);mesh.geometry.dispose(); // GPU release, same CPU positions used by the material batch
  let found=nearCameraOccluders(records,root.matrixWorld,{x:4,y:2,z:2},6);
  assert.equal(found.length,1);assert.ok(mesh.matrixWorld.elements.every((v,i)=>Math.abs(v-original.elements[i])<1e-10));
  root.position.set(0,0,0);root.updateWorldMatrix(true,true);
  found=nearCameraOccluders(records,root.matrixWorld,{x:4,y:2,z:2},6);
  assert.equal(found.length,1);assert.ok(Math.abs(mesh.matrixWorld.elements[12]-(original.elements[12]-1000))<1e-10);
  const {rig}=setup();const hit=rig.update({...pose,x:4,occluders:found});assert.ok(Number.isFinite(hit.solvedDistance));
});
test('nearby query rejects distant shapes and transparent decorations before raycasting',()=>{
  const root=new THREE.Group(),near=wall(),far=wall();far.position.x=1000;root.add(near,far,wall(0,8,true));
  const records=snapshotCameraOccluders(root);assert.equal(records.length,2);
  const found=nearCameraOccluders(records,root.matrixWorld,{x:0,y:1.72,z:0},10);assert.deepEqual(found,[near]);
  const {rig}=setup();assert.equal(rig.update({...pose,occluders:found}).blocked,true);
});

test('a close obstruction hides the avatar until the camera has room to show it',()=>{
  const {rig}=setup(),close=wall();close.position.z=1.1;close.updateWorldMatrix(true,true);
  let e=rig.update({...pose,occluders:[close]});assert.equal(e.hideAvatar,true);
  for(let i=0;i<60;i++)e=rig.update(pose);assert.equal(e.hideAvatar,false);
});

test('a shortened street boom keeps the feet inside the frustum when there is room',()=>{
  const {camera,rig}=setup(),close=wall();
  close.position.z=2.28;close.updateMatrixWorld(true);
  const e=rig.update({...pose,occluders:[close]});
  camera.updateMatrixWorld();
  assert.ok(e.blocked&&!e.hideAvatar&&e.solvedDistance<2);
  assert.ok(new THREE.Vector3(0,0,.15).project(camera).y>-1);
  assert.ok(new THREE.Vector3(0,CHARACTER_BODY.crownY,.15).project(camera).y<1);
});

test('unchanged source-snapshot obstruction is reused while recovery still integrates every step',()=>{
 const root=new THREE.Group(),mesh=wall();root.add(mesh);const records=snapshotCameraOccluders(root),occluders=nearCameraOccluders(records,root.matrixWorld,{x:0,y:1.72,z:0},10),{rig}=setup();let casts=0;const original=mesh.raycast;mesh.raycast=function(...args){casts++;return original.apply(this,args);};
 const first=rig.update({...pose,occluders}),second=rig.update({...pose,occluders});assert.equal(first.performedRayCount,5);assert.equal(second.queryReused,true);assert.equal(second.performedRayCount,0);assert.equal(casts,5);assert.equal(second.solvedDistance,first.solvedDistance);
 const a=rig.update(pose);assert.equal(a.blocked,false);const b=rig.update(pose);assert.equal(b.queryReused,true);assert.ok(b.solvedDistance>a.solvedDistance);assert.ok(b.solvedDistance<=b.idealDistance);
 rig.reset();assert.equal(rig.update({...pose,occluders}).performedRayCount,5);
});

test('source replacement, unload, rebase and tiny pose/projection changes invalidate camera reuse',()=>{
 const root=new THREE.Group(),mesh=wall();root.add(mesh);let records=snapshotCameraOccluders(root);const {camera,rig}=setup(),query=()=>nearCameraOccluders(records,root.matrixWorld,{x:0,y:1.72,z:0},10),args=()=>({...pose,occluders:query()});
 rig.update(args());assert.equal(rig.update(args()).queryReused,true);assert.equal(rig.update({...args(),yaw:1e-10}).performedRayCount,5);assert.equal(rig.update({...args(),x:1e-10}).performedRayCount,5);
 rig.update(args());camera.fov+=.01;assert.equal(rig.update(args()).performedRayCount,5);camera.aspect+=.01;assert.equal(rig.update(args()).performedRayCount,5);camera.near+=.001;assert.equal(rig.update(args()).performedRayCount,5);
 root.position.x=1024;root.updateWorldMatrix(true,true);assert.equal(rig.update({...args(),x:1024}).performedRayCount,5);records=snapshotCameraOccluders(root);assert.equal(rig.update({...args(),x:1024}).performedRayCount,5);
 assert.equal(rig.update({...pose,occluders:[]}).blocked,false);const replacement=wall();snapshotCameraOccluders(replacement);assert.equal(rig.update({...pose,occluders:[replacement]}).performedRayCount,5);
});

test('material, draw-range, geometry-buffer and layer changes cannot reuse an old obstruction',()=>{
 const root=new THREE.Group(),mesh=wall();root.add(mesh);snapshotCameraOccluders(root);const {rig}=setup(),args={...pose,occluders:[mesh]};
 const warm=()=>{rig.update(args);assert.equal(rig.update(args).queryReused,true);};warm();
 mesh.material.side=THREE.DoubleSide;assert.equal(rig.update(args).performedRayCount,5);warm();mesh.geometry.setDrawRange(0,0);assert.equal(rig.update(args).blocked,false);mesh.geometry.setDrawRange(0,Infinity);warm();
 const p=mesh.geometry.attributes.position;for(let i=0;i<p.count;i++)p.setZ(i,p.getZ(i)+1);p.needsUpdate=true;mesh.geometry.computeBoundingBox();mesh.geometry.computeBoundingSphere();assert.equal(rig.update(args).performedRayCount,5);warm();
 mesh.layers.set(1);assert.equal(rig.update(args).blocked,false);mesh.layers.set(0);warm();mesh.material.transparent=true;mesh.material.opacity=.3;assert.equal(rig.update(args).blocked,false);
});

test('instanced source matrices and count invalidate obstruction while leaving the source data unchanged',()=>{
 const mesh=new THREE.InstancedMesh(new THREE.BoxGeometry(8,8,.2),new THREE.MeshBasicMaterial(),2),matrix=new THREE.Matrix4().makeTranslation(0,2,3);mesh.setMatrixAt(0,matrix);mesh.setMatrixAt(1,new THREE.Matrix4().makeTranslation(100,2,3));mesh.instanceMatrix.needsUpdate=true;
 const root=new THREE.Group();root.add(mesh);snapshotCameraOccluders(root);const {rig}=setup(),args={...pose,occluders:[mesh]},first=rig.update(args);assert.equal(rig.update(args).queryReused,true);
 mesh.setMatrixAt(0,new THREE.Matrix4().makeTranslation(0,2,5));mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();mesh.computeBoundingBox();const moved=rig.update({...args,dt:0});assert.equal(moved.performedRayCount,5);assert.ok(moved.solvedDistance>first.solvedDistance);const saved=[...mesh.instanceMatrix.array];mesh.count=0;assert.equal(rig.update(args).blocked,false);assert.deepEqual([...mesh.instanceMatrix.array],saved);
});

test('snapshotCameraOccludersSteps yields incrementally and matches sync snapshotCameraOccluders',()=>{
 const root=new THREE.Group();
 for(let i=0;i<10;i++){const m=wall(i*2,1);root.add(m);}
 const sync=snapshotCameraOccluders(root);
 const iter=snapshotCameraOccludersSteps(root,3);
 let yields=0,step;
 while(!(step=iter.next()).done){yields++;}
 const stepped=step.value;
 assert.ok(yields>=1,'expected at least one incremental yield');
 assert.equal(stepped.length,sync.length);
 for(let i=0;i<sync.length;i++){
  assert.equal(stepped[i].mesh,sync[i].mesh);
  assert.equal(stepped[i].offset,sync[i].offset);
  for(let k=0;k<22;k++)assert.equal(stepped[i].block[stepped[i].offset+k],sync[i].block[sync[i].offset+k]);
 }
});

test('R10-B: bridge underside and Jiangge corridor overhead cap keeps camera below ceiling and avatar visible',()=>{
 const {camera,rig}=setup();
 // Simulate a 2.75m-high bridge underside / corridor roof spanning directly over the player.
 const roof=new THREE.Mesh(new THREE.BoxGeometry(12,0.3,12),new THREE.MeshBasicMaterial());
 roof.position.set(0,2.9,0); // bottom face at y = 2.75
 roof.updateWorldMatrix(true,true);
 const e=rig.update({...pose,pitch:-0.45,dt:0,occluders:[roof]});
 assert.equal(e.underOverhead,true);
 assert.ok(e.overheadCeilingY!=null && e.overheadCeilingY<2.8);
 assert.ok(camera.position.y<2.75,'camera must stay below bridge/corridor underside');
 assert.equal(e.hideAvatar,false,'character should remain visible under a 2.75m corridor/bridge');
});

test('R10-B: iterative radial near-plane clearance pulls camera clear of thick bus hull without clipping',()=>{
 const {camera,rig}=setup();
 // Thick bus body positioned just behind the player along +Z.
 const bus=new THREE.Mesh(new THREE.BoxGeometry(2.6,3.2,8.0),new THREE.MeshBasicMaterial());
 bus.position.set(0,1.6,5.8); // front face at z = 1.8
 bus.updateWorldMatrix(true,true);
 const e=rig.update({...pose,dt:0,occluders:[bus]});
 assert.equal(e.blocked,true);
 assert.ok(camera.position.z<1.7,'camera must stay strictly in front of the bus hull');
 assert.ok(e.solvedDistance>=0.05);
});

test('WP-A3: cinematicShoulder applies lateral over-shoulder framing when clear and zeroes on wall/alley obstruction',()=>{
 const {camera,rig}=setup();
 const centered=rig.update(pose);
 assert.equal(centered.shoulderOffset,0);
 assert.equal(centered.solvedDistance,2.8);

 const openShoulder=rig.update({...pose,dt:0,cinematicShoulder:0.26});
 assert.ok(Math.abs(openShoulder.shoulderOffset-0.26)<1e-6);
 assert.equal(openShoulder.solvedDistance,2.8);
 assert.equal(openShoulder.hideAvatar,false);
 assert.ok(Math.abs(camera.position.x-0.26)<1e-6);

 // Right-side wall at x = 0.16 obstructs +0.26m shoulder offset; rig must not clip into it.
 const rightWall=new THREE.Mesh(new THREE.BoxGeometry(0.1,4,8),new THREE.MeshBasicMaterial());
 rightWall.position.set(0.21,1.6,1.4); // left face at x = 0.16
 rightWall.updateWorldMatrix(true,true);

 const decaying=rig.update({...pose,dt:1/60,cinematicShoulder:0.26,occluders:[rightWall]});
 assert.ok(decaying.shoulderOffset<0.26,'shoulder must move away from right wall');

 // Narrow alley with walls on both sides (x = +/-0.16): shoulder must zero out completely.
 const leftWall=new THREE.Mesh(new THREE.BoxGeometry(0.1,4,8),new THREE.MeshBasicMaterial());
 leftWall.position.set(-0.21,1.6,1.4); // right face at x = -0.16
 leftWall.updateWorldMatrix(true,true);
 const immediate=rig.update({...pose,dt:0,cinematicShoulder:0.26,occluders:[rightWall,leftWall]});
 assert.equal(immediate.shoulderOffset,0);
 assert.equal(camera.position.x,0);
});
