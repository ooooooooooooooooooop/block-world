import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createPhotoRayQuery,visibleObjectSubjects} from '../src/scene-subjects.mjs';
import {createWorldPhoto} from '../src/world-photo.mjs';
import {SCENIC_QUERY_LAYER} from '../src/scenic-static-batches.mjs';

test('photo subjects keep source layers, material visibility, decoration and strict fog boundaries',()=>{
 const camera=new THREE.PerspectiveCamera(60,1,.1,100),root=new THREE.Group();
 const make=(z,options)=>{
  const mesh=new THREE.Mesh(new THREE.BoxGeometry(2,2,1),new THREE.MeshBasicMaterial(options));
  mesh.position.z=z;root.add(mesh);return mesh;
 };
 const subject=make(-6,{}),wall=make(-3,{transparent:true});
 subject.layers.set(SCENIC_QUERY_LAYER);
 subject.userData.scenicStaticSource=true;
 const query=options=>visibleObjectSubjects([{objectId:'test',roots:[subject]}],camera,root,options);
 assert.equal(query().length,1);
 assert.equal(query({maxDistance:5.5}).length,0);
 wall.material.transparent=false;
 wall.material.opacity=0;
 assert.equal(query().length,0);
 wall.material.visible=false;
 assert.equal(query().length,1);
 wall.material.visible=true;
 wall.userData.decorativeVisual=true;
 assert.equal(query().length,1);
 assert.equal(query({includeDecorativeOccluders:true}).length,0);
 wall.visible=false;
 assert.equal(query({includeDecorativeOccluders:true}).length,1);
});

test('photo obstacle query preserves glass, exclusions and nearest order across BVH and fallback',()=>{
 const ray=new THREE.Raycaster(new THREE.Vector3(),new THREE.Vector3(0,0,-1),0,20);
 const box=(z,transparent)=>{
  const m=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial({transparent}));
  m.position.z=z;m.updateMatrixWorld();return m;
 };
 const a=box(-3,true),b=box(-3,false),c=box(-5,false);
 for(const meshes of [[a,b,c],[b,a,c],[c,a],[c,b]]){
  const actual=createPhotoRayQuery(meshes)(ray);
  const [expected]=ray.intersectObjects(meshes,false);
  assert.equal(actual.object,expected.object);
  assert.equal(actual.distance,expected.distance);
 }
 a.userData.decorativeVisual=true;
 assert.equal(createPhotoRayQuery([a,c])(ray).object,c);
});

test('DPR 2 capture never sizes a 4K buffer and restores the viewport on success and render error',async()=>{
 const camera=new THREE.PerspectiveCamera(),noop=()=>{},photoState={photoOptions:{},captureSequence:0,lastEncodedCapture:0};
 let ratio=2,w=390,h=844,fail=false;
 const sizes=[];
 const renderer={
  getPixelRatio:()=>ratio,getSize:v=>v.set(w,h),
  setPixelRatio(value){ratio=value;this.setSize(w,h);},
  setSize(width,height){w=width;h=height;sizes.push([w*ratio,h*ratio]);},
  render(){assert.deepEqual([w,h,ratio],[1920,1080,1]);if(fail)throw new Error('render failed');},
 };
 const canvas={ownerDocument:{createElement:()=>({
  getContext:()=>({drawImage:noop}),toBlob:cb=>cb(new Blob(['png'],{type:'image/png'})),
 })}};
 const {capture}=createWorldPhoto({
  camera,THREE,photoState,player:{x:0},findEntry:()=>true,renderer,canvas,
  playerMade:{root:{visible:false}},worldRoot:new THREE.Group(),entries:new Map(),npcs:[],
  syncNpcPoses:noop,updateCamera:noop,prepareFrame:noop,getClockState:()=>({kind:'preset'}),
  cityColourEvidence:noop,photoSubjects:()=>[],currentPlace:()=>({}),scene:{},resize:noop,
  render:noop,applyPhotoFilter:c=>c,captureEvidenceByBlob:new WeakMap(),
 });
 await capture();
 assert.deepEqual([w,h,ratio],[390,844,2]);
 fail=true;
 await assert.rejects(capture(),/render failed/);
 assert.deepEqual([w,h,ratio],[390,844,2]);
 assert.equal(photoState.capturingActors,false);
 assert.ok(sizes.every(([width,height])=>width<=1920&&height<=1688));
});


test('successive shutters use the current instance transforms even if a prior box is cached',()=>{
 const mesh=new THREE.InstancedMesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial(),1);
 const ray=new THREE.Raycaster(new THREE.Vector3(),new THREE.Vector3(0,0,-1),0,10);
 mesh.setMatrixAt(0,new THREE.Matrix4().makeTranslation(20,0,-3));
 mesh.instanceMatrix.needsUpdate=true;
 assert.equal(createPhotoRayQuery([mesh])(ray),null);
 mesh.setMatrixAt(0,new THREE.Matrix4().makeTranslation(0,0,-3));
 mesh.instanceMatrix.needsUpdate=true;
 assert.equal(createPhotoRayQuery([mesh])(ray)?.instanceId,0);
});
