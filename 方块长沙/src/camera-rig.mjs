import * as THREE from 'three';
import {SCENIC_QUERY_LAYER} from './scenic-static-batches.mjs';
const cameraSnapshots=new WeakMap();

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
  root.traverse(mesh => {
    if (!mesh.isMesh || !mesh.visible) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    if (!materials.some(m => m && !m.transparent && m.opacity > 0)) return;
    if (mesh.isInstancedMesh) mesh.computeBoundingBox();
    else if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    const matrix = new THREE.Matrix4().multiplyMatrices(inverse,mesh.matrixWorld);
    const bounds = (mesh.isInstancedMesh ? mesh.boundingBox : mesh.geometry.boundingBox).clone().applyMatrix4(matrix);
    const record={mesh,matrix,bounds};records.push(record);cameraSnapshots.set(mesh,record);
  });
  return records;
}

export function nearCameraOccluders(records, rootMatrix, point, radius) {
  const found = [], radiusSquared = radius * radius;
  for (const {mesh,matrix,bounds} of records) {
    const dx = Math.max(bounds.min.x-point.x,0,point.x-bounds.max.x);
    const dy = Math.max(bounds.min.y-point.y,0,point.y-bounds.max.y);
    const dz = Math.max(bounds.min.z-point.z,0,point.z-bounds.max.z);
    if (dx*dx+dy*dy+dz*dz > radiusSquared) continue;
    mesh.matrixWorld.multiplyMatrices(rootMatrix,matrix);
    found.push(mesh);
  }
  return found;
}

// Composition and obstruction are independent of input/movement. Mouse look is
// applied directly; only the return from an obstructed camera distance is eased.
export function createThirdPersonRig(camera) {
  const anchor = new THREE.Vector3(), desired = new THREE.Vector3();
  const direction = new THREE.Vector3(), right = new THREE.Vector3();
  const origin = new THREE.Vector3(), target = new THREE.Vector3();
  const ray = new THREE.Raycaster();
  ray.layers.enable(SCENIC_QUERY_LAYER);
  let distance = null, evidence = null, lastQuery = null;

  function update({ x, y, z, yaw, pitch, photo = false, dt = 0, occluders = [],orbitMeters=null,lookAhead=2,targetHeight=1.55,eyeHeight=null }) {
    const orbit = orbitMeters??(photo ? 9 : 7);
    const fx = Math.sin(yaw), fz = -Math.cos(yaw);
    anchor.set(x, y + 1.72, z);
    desired.set(x - fx * orbit * Math.cos(pitch),
      y + (eyeHeight??(1.55 + (photo ? 1.8 : 1.1))) - Math.sin(pitch) * orbit,
      z - fz * orbit * Math.cos(pitch));
    direction.copy(desired).sub(anchor);
    const idealDistance = direction.length();
    direction.normalize();
    right.set(Math.cos(yaw), 0, Math.sin(yaw));
    const halfHeight = camera.near * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) + .10;
    const halfWidth = (halfHeight - .10) * camera.aspect + .10;
    const offsets = [[0, 0], [-halfWidth, -halfHeight], [halfWidth, -halfHeight],
      [-halfWidth, halfHeight], [halfWidth, halfHeight]];
    const meshes = occluders.filter(o => o.visible &&
      (Array.isArray(o.material) ? o.material : [o.material]).some(m => m && !m.transparent && m.opacity > 0));
    // Only immutable source snapshots participate. Transform, shape-buffer,
    // material, range and instance revisions remain exact inputs, not a timer
    // or rounded-position cache. Distance recovery is still integrated below.
    const key=[anchor.x,anchor.y,anchor.z,direction.x,direction.y,direction.z,idealDistance,halfWidth,halfHeight,meshes.length];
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
    if(!queryReused)for (const [rx, up] of offsets) {
      origin.copy(anchor).addScaledVector(right, rx); origin.y += up;
      ray.set(origin, direction); ray.near = .05; ray.far = idealDistance + .25;
      const hit = ray.intersectObjects(meshes, false).find(h => {
        const material = Array.isArray(h.object.material)
          ? h.object.material[h.face?.materialIndex ?? 0] : h.object.material;
        return material && !material.transparent && material.opacity > 0;
      });
      if (hit) { limit = Math.min(limit, Math.max(.05, hit.distance - .25)); hitCount++; }
    }
    if(!queryReused)lastQuery=reusable?{key,limit,hitCount}:null;
    if (distance == null || dt <= 0 || limit < distance) distance = limit;
    else distance += (limit - distance) * (1 - Math.exp(-10 * dt));
    camera.position.copy(anchor).addScaledVector(direction, Math.min(distance, limit));
    target.set(x + fx * lookAhead, y + targetHeight, z + fz * lookAhead);
    camera.lookAt(target);
    evidence = { orbitMeters: orbit, idealDistance, solvedDistance: Math.min(distance, limit),
      blocked: limit < idealDistance - 1e-5, hideAvatar: distance < 1.6, hitRays: hitCount, candidateMeshes: meshes.length, rayCount: 5, performedRayCount:queryReused?0:5,queryReused:Boolean(queryReused) };
    return evidence;
  }

  return { update, reset() { distance = null; evidence = null; lastQuery = null; },
    getEvidence: () => evidence ? { ...evidence } : null };
}
