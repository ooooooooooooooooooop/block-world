import * as THREE from 'three';
import {SCENIC_QUERY_LAYER} from './scenic-static-batches.mjs';
import {CHARACTER_BODY} from './character.mjs';
const cameraSnapshots=new WeakMap();
const opaqueQueryData=Object.freeze({});
const decorativeQueryData=Object.freeze({decorativeVisual:true});
const DEFAULT_NEAR=.10, PASSAGE_NEAR=.06, MIN_NEAR=.015;
export const STREET_ORBIT_METRES=2.8;
export const PHOTO_ORBIT_METRES=9;

function firstOpaqueHit(ray, meshes) {
  return ray.intersectObjects(meshes, false).find(({object,face})=>{
    const material=Array.isArray(object.material)?object.material[face?.materialIndex??0]:object.material;
    return material && !material.transparent && material.opacity > 0;
  });
}

export function createPassageCameraClearance(camera) {
  const ray=new THREE.Raycaster();
  ray.layers.enable(SCENIC_QUERY_LAYER);
  const origin=new THREE.Vector3(), upward=new THREE.Vector3(0,1,0);
  const forward=new THREE.Vector3(), right=new THREE.Vector3(), up=new THREE.Vector3(), direction=new THREE.Vector3();

  function eyeY({x,z,supportY,feetY,eyeOffset=0,occluders}) {
    // Start above stair rails and below the lowest lintel, independent of smoothed feet.
    origin.set(x,supportY+1.35,z);
    ray.set(origin,upward);ray.near=0;ray.far=3;
    const roof=firstOpaqueHit(ray,occluders)?.point.y??Infinity;
    const feet=Math.max(supportY-.24,Math.min(supportY+.24,feetY));
    return Math.min(feet+CHARACTER_BODY.eyeY+eyeOffset,roof-.16);
  }

  function setNear(dt,{yaw,pitch,occluders,thirdPerson=false}={}) {
    let limit=occluders?(thirdPerson?PASSAGE_NEAR:DEFAULT_NEAR):DEFAULT_NEAR;
    if(occluders&&!thirdPerson){
      forward.set(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),-Math.cos(yaw)*Math.cos(pitch));
      right.set(Math.cos(yaw),0,Math.sin(yaw));
      up.crossVectors(right,forward);
      const h=Math.tan(THREE.MathUtils.degToRad(camera.fov/2)),w=h*camera.aspect;
      for(const [horizontal,vertical] of [[0,0],[-w,-h],[w,-h],[-w,h],[w,h]]){
        direction.copy(forward).addScaledVector(right,horizontal).addScaledVector(up,vertical);
        const length=direction.length();
        ray.set(camera.position,direction.divideScalar(length));ray.near=0;ray.far=DEFAULT_NEAR*length+.01;
        const hit=firstOpaqueHit(ray,occluders);
        if(hit)limit=Math.min(limit,Math.max(MIN_NEAR,hit.distance/length-.01));
      }
    }
    let near=limit;
    if(dt>0&&limit>camera.near){
      near=limit+(camera.near-limit)*Math.exp(-14*dt);
      if(limit-near<.0001)near=limit;
    }
    if(camera.near!==near){camera.near=near;camera.updateProjectionMatrix();}
  }
  return {eyeY,setNear};
}

export const STEP_METRES = .78;

export function createWalkingStride() {
  let distance = STEP_METRES / 2, foot = 'right', strength = 0;
  return {
    advance(metres, dt, contact) {
      if (metres <= 0) {
        strength *= Math.exp(-24 * dt);
        if (strength < .005) strength = 0;
        return;
      }
      distance += metres;
      strength += (Math.min(1, metres / Math.max(dt * 1.1, .001)) - strength) * (1 - Math.exp(-16 * dt));
      while (distance >= STEP_METRES) {
        distance -= STEP_METRES;
        foot = foot === 'left' ? 'right' : 'left';
        contact(foot, 1 - distance / metres);
      }
    },
    offset(enabled) {
      if (!enabled || !strength) return { vertical:0, lateral:0 };
      const phase = distance / STEP_METRES * Math.PI;
      return { vertical:-.028 * Math.cos(phase * 2) * strength,
        lateral:(foot === 'left' ? -1 : 1) * .012 * Math.cos(phase) * strength };
    },
    reset() { distance = STEP_METRES / 2; foot = 'right'; strength = 0; },
  };
}

export function clampCameraPitch(pitch, selfie = false) {
  return THREE.MathUtils.clamp(pitch, selfie ? -.6 : -1.3, selfie ? .75 : 1.35);
}

export function portraitFraming({width,height,depth=0,fov,aspect,targetHeight=1.15}){
  if(![width,height,fov,aspect].every(v=>Number.isFinite(v)&&v>0)||fov>=179)throw new RangeError('Portrait framing needs positive subject bounds and a valid frustum');
  const tangent=Math.tan(THREE.MathUtils.degToRad(fov/2)),margin=1.18;
  const orbitMeters=Math.max(2.4,Math.max(height*margin/(2*tangent),width*margin/(2*tangent*aspect))+depth/2+.25);
  return {orbitMeters,lookAhead:0,targetHeight,eyeHeight:targetHeight+.9+Math.sin(.12)*orbitMeters};
}

// Preserve CPU query shapes before render batching removes their tight bounds.
// The geometry is the same source used by batching; these meshes are not drawn.
export function snapshotCameraOccluders(root) {
  root.updateWorldMatrix(true,true);
  const inverse = root.matrixWorld.clone().invert(), records = [];
  const matrix = new THREE.Matrix4(), bounds = new THREE.Box3();
  const blockSize = 256, stride = 22;
  let block;
  root.traverse(mesh => {
    if (!mesh.isMesh || !mesh.visible) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    if (!materials.some(m => m && !m.transparent && m.opacity > 0)) return;
    if (mesh.isInstancedMesh) mesh.computeBoundingBox();
    else if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    matrix.multiplyMatrices(inverse,mesh.matrixWorld);
    bounds.copy(mesh.isInstancedMesh ? mesh.boundingBox : mesh.geometry.boundingBox).applyMatrix4(matrix);
    const offset = (records.length % blockSize) * stride;
    if (!offset) block = new Float64Array(stride * blockSize);
    bounds.min.toArray(block,offset);
    bounds.max.toArray(block,offset+3);
    matrix.toArray(block,offset+6);
    const record={mesh,block,offset};records.push(record);cameraSnapshots.set(mesh,record);
  });
  return records;
}

export function compactDetachedCameraOccluders(records) {
  for(const record of records){
    const source=record.mesh;
    if(source.parent||source.isInstancedMesh||source.isSkinnedMesh||
      source.raycast!==THREE.Mesh.prototype.raycast||source.getVertexPosition!==THREE.Mesh.prototype.getVertexPosition||
      Object.keys(source.geometry.morphAttributes).length)continue;
    // Batching already disposed this mesh's GPU resources. Its ray query only
    // needs the original shape and state, without a second scene node.
    const {index,groups,drawRange,boundingBox,boundingSphere,attributes:{position,normal,uv,uv1}}=source.geometry;
    const geometry=Object.assign(Object.create(THREE.BufferGeometry.prototype),{
      index,groups,drawRange,boundingBox,boundingSphere,attributes:{position,normal,uv,uv1},morphAttributes:{},
    });
    const mesh=Object.assign(Object.create(THREE.Mesh.prototype),{
      isMesh:true,id:source.id,name:source.name,geometry,material:source.material,
      visible:source.visible,userData:source.userData.decorativeVisual?decorativeQueryData:opaqueQueryData,
      layers:source.layers,matrixWorld:source.matrixWorld,
      morphTargetInfluences:source.morphTargetInfluences,children:[],parent:null,
    });
    record.mesh=mesh;
    cameraSnapshots.set(mesh,record);
  }
}

export function nearCameraOccluders(records, rootMatrix, point, radius) {
  const found = [], radiusSquared = radius * radius;
  const matrix = new THREE.Matrix4();
  for (const {mesh,block,offset} of records) {
    const dx = Math.max(block[offset]-point.x,0,point.x-block[offset+3]);
    const dy = Math.max(block[offset+1]-point.y,0,point.y-block[offset+4]);
    const dz = Math.max(block[offset+2]-point.z,0,point.z-block[offset+5]);
    if (dx*dx+dy*dy+dz*dz > radiusSquared) continue;
    mesh.matrixWorld.multiplyMatrices(rootMatrix,matrix.fromArray(block,offset+6));
    found.push(mesh);
  }
  return found;
}

// Composition and obstruction are independent of input/movement. Mouse look is
// applied directly; only the return from an obstructed camera distance is eased.
export function createThirdPersonRig(camera) {
  const anchor = new THREE.Vector3(), desired = new THREE.Vector3();
  const direction = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3();
  const origin = new THREE.Vector3(), target = new THREE.Vector3();
  const ray = new THREE.Raycaster();
  ray.layers.enable(SCENIC_QUERY_LAYER);
  let distance = null, evidence = null, lastQuery = null;

  function update({ x, y, z, yaw, pitch, photo = false, dt = 0, occluders = [],
    orbitMeters=photo?PHOTO_ORBIT_METRES:STREET_ORBIT_METRES,lookAhead=2,
    targetHeight=photo?1.55:CHARACTER_BODY.shoulderY,eyeHeight=photo?3.35:CHARACTER_BODY.eyeY,
    anchorHeight=CHARACTER_BODY.eyeY,passageEyeY=null,groundAt=()=>y }) {
    const orbit = orbitMeters;
    const fx = Math.sin(yaw), fz = -Math.cos(yaw);
    const passage=passageEyeY!==null;
    anchor.set(x, passageEyeY??y+anchorHeight, z);
    let horizontalOrbit = orbit * Math.cos(pitch);
    const desiredY = y + eyeHeight - Math.sin(pitch) * orbit;
    let groundLift = 0;
    if (!passage && pitch > .12) {
      let ground = groundAt(x - fx * horizontalOrbit, z - fz * horizontalOrbit);
      if (Number.isFinite(ground) && desiredY < ground + .8) {
        if (horizontalOrbit < orbit * .8) {
          horizontalOrbit = orbit * .8;
          ground = groundAt(x - fx * horizontalOrbit, z - fz * horizontalOrbit);
        }
        if (Number.isFinite(ground)) groundLift = Math.max(0, ground + .8 - desiredY);
      }
    }
    desired.set(x - fx * horizontalOrbit, desiredY + groundLift, z - fz * horizontalOrbit);
    direction.copy(desired).sub(anchor);
    const idealDistance = direction.length();
    direction.normalize();
    right.set(Math.cos(yaw), 0, Math.sin(yaw));
    if(passage)up.crossVectors(direction,right).normalize();
    else up.set(0,1,0);
    const padding=passage ? .06 : .10;
    const halfHeight = camera.near * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) + padding;
    const halfWidth = (halfHeight - padding) * camera.aspect + padding;
    const offsets = [[0, 0], [-halfWidth, -halfHeight], [halfWidth, -halfHeight],
      [-halfWidth, halfHeight], [halfWidth, halfHeight]];
    const meshes = occluders.filter(o => o.visible &&
      (Array.isArray(o.material) ? o.material : [o.material]).some(m => m && !m.transparent && m.opacity > 0));
    // Only immutable source snapshots participate. Transform, shape-buffer,
    // material, range and instance revisions remain exact inputs, not a timer
    // or rounded-position cache. Distance recovery is still integrated below.
    const key=[anchor.x,anchor.y,anchor.z,direction.x,direction.y,direction.z,idealDistance,halfWidth,halfHeight,passage,meshes.length];
    let reusable=true;
    for(const mesh of meshes){
      const snapshot=cameraSnapshots.get(mesh),g=mesh.geometry;
      if(!snapshot||mesh.isSkinnedMesh||g.morphAttributes.position){reusable=false;break;}
      key.push(snapshot,mesh,mesh.raycast,mesh.layers.mask,g,g.attributes.position,g.attributes.position.version,g.attributes.position.data?.version,g.index,g.index?.version,g.drawRange.start,g.drawRange.count,mesh.count,mesh.instanceMatrix,mesh.instanceMatrix?.version,...mesh.matrixWorld.elements,g.groups.length);
      for(const group of g.groups)key.push(group.start,group.count,group.materialIndex);
      const materials=Array.isArray(mesh.material)?mesh.material:[mesh.material];key.push(materials.length);
      for(const material of materials)key.push(material,material?.side,material?.transparent,material?.opacity);
    }
    const queryReused=reusable&&lastQuery?.key.length===key.length&&key.every((v,i)=>v===lastQuery.key[i]);
    let limit=queryReused?lastQuery.limit:idealDistance,hitCount=queryReused?lastQuery.hitCount:0;
    if(!queryReused)for (const [rx, vertical] of offsets) {
      origin.copy(anchor).addScaledVector(right,rx).addScaledVector(up,vertical);
      ray.set(origin, direction); ray.near = passage?0:.05; ray.far = idealDistance + .25;
      const hit=firstOpaqueHit(ray,meshes);
      if (hit) { limit = Math.min(limit, Math.max(passage?0:.05, hit.distance - .25)); hitCount++; }
    }
    if(!queryReused)lastQuery=reusable?{key,limit,hitCount}:null;
    if (distance == null || dt <= 0 || limit < distance) distance = limit;
    else distance += (limit - distance) * (1 - Math.exp(-10 * dt));
    const solvedDistance=Math.min(distance,limit);
    camera.position.copy(anchor).addScaledVector(direction,solvedDistance);
    // When the boom gets close, follow the torso to keep the feet in the frustum.
    const closeFraming=photo?0:1-THREE.MathUtils.smoothstep(solvedDistance,1.4,2.7);
    const aimAhead=lookAhead*(1-.7*closeFraming);
    const aimHeight=THREE.MathUtils.lerp(targetHeight,CHARACTER_BODY.hipY,closeFraming);
    target.set(x + fx * aimAhead, y + aimHeight + groundLift, z + fz * aimAhead);
    camera.lookAt(target);
    evidence = { orbitMeters: orbit, idealDistance, solvedDistance,
      blocked: limit < idealDistance - 1e-5, hideAvatar: distance < 1.05, hitRays: hitCount, candidateMeshes: meshes.length, rayCount: 5, performedRayCount:queryReused?0:5,queryReused:Boolean(queryReused) };
    return evidence;
  }

  return { update, reset() { distance = null; evidence = null; lastQuery = null; },
    getEvidence: () => evidence ? { ...evidence } : null };
}
