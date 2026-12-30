import * as THREE from 'three';
import {SCENIC_QUERY_LAYER} from './scenic-static-batches.mjs';
import {CHARACTER_BODY} from './character.mjs';
import {findFirstOpaqueHit, clearCameraRayIndexCache, isPointNearMeshAabb} from './camera-ray-index.mjs';
const cameraSnapshots=new WeakMap();
const occluderGrids=new WeakMap();
const OCCLUDER_GRID_MIN_RECORDS=128;
const OCCLUDER_GRID_CELL_SIZE=16;
const OCCLUDER_GRID_MAX_CELLS=16384;
const opaqueQueryData=Object.freeze({});
const decorativeQueryData=Object.freeze({decorativeVisual:true});
const DEFAULT_NEAR=.10, PASSAGE_NEAR=.06, MIN_NEAR=.015;
export const STREET_ORBIT_METRES=2.8;
export const PHOTO_ORBIT_METRES=9;

export function resolvePortraitFramingAdjust(aspect) {
  if (!Number.isFinite(aspect) || aspect <= 0 || aspect >= 0.75) {
    return { orbitScale: 1, eyeHeightOffset: 0, targetHeightOffset: 0 };
  }
  const t = THREE.MathUtils.clamp((0.75 - aspect) / (0.75 - 0.42), 0, 1);
  const smooth = t * t * (3 - 2 * t);
  return {
    orbitScale: 1 + 0.52 * smooth,
    eyeHeightOffset: 0.26 * smooth,
    targetHeightOffset: 0.14 * smooth,
  };
}

export function resolvePortraitInitialPitch(camera, {
  basePitch = -0.10,
  orbitMeters = STREET_ORBIT_METRES,
  eyeHeight = CHARACTER_BODY.eyeY,
  targetHeight = CHARACTER_BODY.shoulderY,
  lookAhead = 2,
  roadAheadMeters = 2.0,
} = {}) {
  const aspect = camera?.aspect;
  if (!Number.isFinite(aspect) || aspect <= 0 || aspect >= 0.75) {
    return { pitch: basePitch, adjusted: false, roadAheadNdcY: null, inFrame: true };
  }
  const fov = Number.isFinite(camera?.fov) && camera.fov > 0 ? camera.fov : 65;
  const near = Number.isFinite(camera?.near) && camera.near > 0 ? camera.near : DEFAULT_NEAR;
  const far = Number.isFinite(camera?.far) && camera.far > near ? camera.far : 500;
  const adjust = resolvePortraitFramingAdjust(aspect);
  const orbit = orbitMeters * adjust.orbitScale;
  const effectiveEyeHeight = eyeHeight + adjust.eyeHeightOffset;
  const effectiveTargetHeight = targetHeight + adjust.targetHeightOffset;
  const probeCam = new THREE.PerspectiveCamera(fov, aspect, near, far);
  const roadPoint = new THREE.Vector3(0, 0, -roadAheadMeters);
  const projected = new THREE.Vector3();

  const evalPitch = candidatePitch => {
    const horizontalOrbit = orbit * Math.cos(candidatePitch);
    const camY = effectiveEyeHeight - Math.sin(candidatePitch) * orbit;
    probeCam.position.set(0, camY, horizontalOrbit);
    probeCam.lookAt(0, effectiveTargetHeight, -lookAhead);
    probeCam.updateMatrixWorld(true);
    probeCam.updateProjectionMatrix();
    projected.copy(roadPoint).project(probeCam);
    return projected.y;
  };

  let pitch = -0.10;
  let roadAheadNdcY = evalPitch(pitch);
  for (let i = 0; i < 8 && roadAheadNdcY < -0.78; i++) {
    pitch = Math.max(-0.26, pitch - 0.02);
    roadAheadNdcY = evalPitch(pitch);
  }
  return {
    pitch: clampCameraPitch(pitch, false),
    adjusted: true,
    roadAheadNdcY,
    inFrame: roadAheadNdcY > -0.95 && roadAheadNdcY < 0.95,
  };
}

function firstOpaqueHit(ray, meshes, options) {
  return findFirstOpaqueHit(ray, meshes, options);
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

  function setNear(dt,{yaw,pitch,occluders,thirdPerson=false,reset=false}={}) {
    let limit=occluders?(thirdPerson?PASSAGE_NEAR:DEFAULT_NEAR):DEFAULT_NEAR;
    if(occluders&&(!thirdPerson||(Number.isFinite(yaw)&&Number.isFinite(pitch)))){
      forward.set(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),-Math.cos(yaw)*Math.cos(pitch));
      right.set(Math.cos(yaw),0,Math.sin(yaw));
      up.crossVectors(right,forward);
      const h=Math.tan(THREE.MathUtils.degToRad(camera.fov/2)),w=h*camera.aspect;
      const probeBase=thirdPerson?PASSAGE_NEAR:DEFAULT_NEAR;
      for(const [horizontal,vertical] of [[0,0],[-w,-h],[w,-h],[-w,h],[w,h],[0,h],[0,-h]]){
        direction.copy(forward).addScaledVector(right,horizontal).addScaledVector(up,vertical);
        const length=direction.length();
        ray.set(camera.position,direction.divideScalar(length));ray.near=0;ray.far=probeBase*length+.01;
        const hit=firstOpaqueHit(ray,occluders,{doubleSided:thirdPerson});
        if(hit)limit=Math.min(limit,Math.max(MIN_NEAR,hit.distance/length-.01));
      }
    }
    let near=limit;
    if(!reset&&dt>0&&limit>camera.near){
      near=limit+(camera.near-limit)*Math.exp(-14*dt);
      if(limit-near<.0001)near=limit;
    }
    if(camera.near!==near){camera.near=near;camera.updateProjectionMatrix();}
  }
  return {eyeY,setNear};
}

const MAX_FOV_DELTA_DEG = 7.5;
const REDUCED_MOTION_MAX_FOV_DELTA_DEG = 1.8;
const MAX_BOB_OFFSET_Y = 0.035;
const MAX_SWAY_OFFSET_X = 0.018;
const MAX_HORIZON_LIFT_DEG = 2.6;

const LIVING_FEEL_MODES = Object.freeze({
  walk: { fovStart: 1.4, fovFull: 5.0, maxFov: 2.4, onFoot: true, roadBob: 0, roadSway: 0 },
  run: { fovStart: 1.8, fovFull: 6.5, maxFov: 4.2, onFoot: true, roadBob: 0, roadSway: 0 },
  sprint: { fovStart: 1.8, fovFull: 6.5, maxFov: 4.2, onFoot: true, roadBob: 0, roadSway: 0 },
  jog: { fovStart: 1.6, fovFull: 5.8, maxFov: 3.4, onFoot: true, roadBob: 0, roadSway: 0 },
  bike: { fovStart: 2.0, fovFull: 8.5, maxFov: 5.5, onFoot: false, roadBob: 0.0055, roadSway: 0.004 },
  bicycle: { fovStart: 2.0, fovFull: 8.5, maxFov: 5.5, onFoot: false, roadBob: 0.0055, roadSway: 0.004 },
  cycle: { fovStart: 2.0, fovFull: 8.5, maxFov: 5.5, onFoot: false, roadBob: 0.0055, roadSway: 0.004 },
  ebike: { fovStart: 2.2, fovFull: 11.0, maxFov: 6.6, onFoot: false, roadBob: 0.005, roadSway: 0.0035 },
  'e-bike': { fovStart: 2.2, fovFull: 11.0, maxFov: 6.6, onFoot: false, roadBob: 0.005, roadSway: 0.0035 },
  scooter: { fovStart: 2.2, fovFull: 11.0, maxFov: 6.6, onFoot: false, roadBob: 0.005, roadSway: 0.0035 },
  moped: { fovStart: 2.2, fovFull: 11.0, maxFov: 6.6, onFoot: false, roadBob: 0.005, roadSway: 0.0035 },
  car: { fovStart: 3.0, fovFull: 18.0, maxFov: 7.5, onFoot: false, roadBob: 0.003, roadSway: 0.002 },
  drive: { fovStart: 3.0, fovFull: 18.0, maxFov: 7.5, onFoot: false, roadBob: 0.003, roadSway: 0.002 },
  vehicle: { fovStart: 3.0, fovFull: 18.0, maxFov: 7.5, onFoot: false, roadBob: 0.003, roadSway: 0.002 },
  auto: { fovStart: 3.0, fovFull: 18.0, maxFov: 7.5, onFoot: false, roadBob: 0.003, roadSway: 0.002 },
});

function finiteOrZero(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function cleanZero(value) {
  return !Number.isFinite(value) || value === 0 ? 0 : value;
}

function smoothUnit(t) {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

export function evaluateCameraLivingFeel(options = {}) {
  const input = options && typeof options === 'object' ? options : {};
  const speedMps = Math.max(0, finiteOrZero(input.speedMps));
  const idleSec = Math.max(0, finiteOrZero(input.idleSec));
  const timeSec = finiteOrZero(input.timeSec);
  const nearWaterfront = Boolean(input.nearWaterfront);
  const reducedMotion = Boolean(input.reducedMotion);
  const modeKey = typeof input.mode === 'string' ? input.mode.trim().toLowerCase() : 'walk';
  const profile = LIVING_FEEL_MODES[modeKey] ?? LIVING_FEEL_MODES.walk;

  const speedProgress = smoothUnit((speedMps - profile.fovStart) / Math.max(0.001, profile.fovFull - profile.fovStart));
  const rawSpeedFov = speedProgress * profile.maxFov;
  const waterfrontFov = nearWaterfront ? (reducedMotion ? 0.35 : 0.8) : 0;
  const fovCap = reducedMotion ? REDUCED_MOTION_MAX_FOV_DELTA_DEG : MAX_FOV_DELTA_DEG;
  const fovDeltaDeg = cleanZero(THREE.MathUtils.clamp(
    (reducedMotion ? rawSpeedFov * 0.24 : rawSpeedFov) + waterfrontFov,
    0,
    fovCap,
  ));

  let bobOffsetY = 0;
  let swayOffsetX = 0;
  if (!reducedMotion) {
    if (profile.onFoot && speedMps > 0.08) {
      const moveIntensity = smoothUnit((speedMps - 0.08) / 1.35);
      const runFactor = smoothUnit((speedMps - 2.0) / 3.0);
      const cadenceHz = THREE.MathUtils.clamp(1.45 + speedMps * 0.28, 1.5, 2.8);
      const bobAmp = THREE.MathUtils.lerp(0.018, 0.032, runFactor) * moveIntensity;
      const swayAmp = THREE.MathUtils.lerp(0.008, 0.014, runFactor) * moveIntensity;
      bobOffsetY = Math.sin(timeSec * cadenceHz * Math.PI * 2) * bobAmp;
      swayOffsetX = Math.sin(timeSec * cadenceHz * Math.PI) * swayAmp;
    } else if (!profile.onFoot && speedMps > 0.35) {
      const rideIntensity = smoothUnit((speedMps - 0.35) / 4.5);
      const roadHz = THREE.MathUtils.clamp(2.2 + speedMps * 0.35, 2.2, 6.5);
      bobOffsetY = Math.sin(timeSec * roadHz * Math.PI * 2) * profile.roadBob * rideIntensity;
      swayOffsetX = Math.sin(timeSec * roadHz * Math.PI * 0.5) * profile.roadSway * rideIntensity;
    } else if (idleSec >= 1.5 && speedMps < 0.15) {
      const breathBlend = 0.35 + 0.65 * smoothUnit((idleSec - 1.5) / 1.5);
      bobOffsetY = Math.sin(timeSec * 0.22 * Math.PI * 2) * 0.0075 * breathBlend;
      swayOffsetX = Math.cos(timeSec * 0.11 * Math.PI * 2) * 0.0025 * breathBlend;
    }
    bobOffsetY = cleanZero(THREE.MathUtils.clamp(bobOffsetY, -MAX_BOB_OFFSET_Y, MAX_BOB_OFFSET_Y));
    swayOffsetX = cleanZero(THREE.MathUtils.clamp(swayOffsetX, -MAX_SWAY_OFFSET_X, MAX_SWAY_OFFSET_X));
  }

  let horizonLiftDeg = 0;
  if (nearWaterfront) {
    if (reducedMotion) {
      horizonLiftDeg = 1.1;
    } else {
      horizonLiftDeg = 1.65 + smoothUnit(speedMps / 12) * 0.75;
    }
    horizonLiftDeg = cleanZero(THREE.MathUtils.clamp(horizonLiftDeg, 0, MAX_HORIZON_LIFT_DEG));
  }

  return { fovDeltaDeg, bobOffsetY, swayOffsetX, horizonLiftDeg };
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
    offset(enabled, { reducedMotion = false } = {}) {
      if (!enabled || reducedMotion || !strength) return { vertical:0, lateral:0 };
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

function buildOccluderGrid(records, cellSize = OCCLUDER_GRID_CELL_SIZE) {
  const len = records.length;
  if (len < OCCLUDER_GRID_MIN_RECORDS) return null;
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < len; i++) {
    const rec = records[i], b = rec.block, o = rec.offset;
    const x0 = b[o], z0 = b[o + 2], x1 = b[o + 3], z1 = b[o + 5];
    if (!Number.isFinite(x0) || !Number.isFinite(z0) || !Number.isFinite(x1) || !Number.isFinite(z1) || x0 > x1 || z0 > z1) {
      return null;
    }
    if (x0 < minX) minX = x0;
    if (z0 < minZ) minZ = z0;
    if (x1 > maxX) maxX = x1;
    if (z1 > maxZ) maxZ = z1;
  }
  const spanX = Math.max(0, maxX - minX);
  const spanZ = Math.max(0, maxZ - minZ);
  let effectiveCell = cellSize;
  let cols = Math.max(1, Math.floor(spanX / effectiveCell) + 1);
  let rows = Math.max(1, Math.floor(spanZ / effectiveCell) + 1);
  if (cols * rows > OCCLUDER_GRID_MAX_CELLS) {
    effectiveCell = Math.max(cellSize, Math.ceil(Math.sqrt((Math.max(1, spanX) * Math.max(1, spanZ)) / 4096)));
    cols = Math.max(1, Math.floor(spanX / effectiveCell) + 1);
    rows = Math.max(1, Math.floor(spanZ / effectiveCell) + 1);
    if (cols * rows > OCCLUDER_GRID_MAX_CELLS) return null;
  }
  const inv = 1 / effectiveCell;
  const numCells = cols * rows;
  const counts = new Int32Array(numCells);
  const maxEntries = Math.max(65536, len * 32);
  let totalEntries = 0;
  for (let i = 0; i < len; i++) {
    const rec = records[i], b = rec.block, o = rec.offset;
    const cx0 = Math.max(0, Math.min(cols - 1, Math.floor((b[o] - minX) * inv)));
    const cx1 = Math.max(0, Math.min(cols - 1, Math.floor((b[o + 3] - minX) * inv)));
    const cz0 = Math.max(0, Math.min(rows - 1, Math.floor((b[o + 2] - minZ) * inv)));
    const cz1 = Math.max(0, Math.min(rows - 1, Math.floor((b[o + 5] - minZ) * inv)));
    totalEntries += (cx1 - cx0 + 1) * (cz1 - cz0 + 1);
    if (totalEntries > maxEntries) return null;
    for (let cz = cz0; cz <= cz1; cz++) {
      const rowOff = cz * cols;
      for (let cx = cx0; cx <= cx1; cx++) counts[rowOff + cx]++;
    }
  }
  const offsets = new Int32Array(numCells + 1);
  for (let c = 0; c < numCells; c++) offsets[c + 1] = offsets[c] + counts[c];
  const indices = new Int32Array(totalEntries);
  const cursor = new Int32Array(offsets.subarray(0, numCells));
  for (let i = 0; i < len; i++) {
    const rec = records[i], b = rec.block, o = rec.offset;
    const cx0 = Math.max(0, Math.min(cols - 1, Math.floor((b[o] - minX) * inv)));
    const cx1 = Math.max(0, Math.min(cols - 1, Math.floor((b[o + 3] - minX) * inv)));
    const cz0 = Math.max(0, Math.min(rows - 1, Math.floor((b[o + 2] - minZ) * inv)));
    const cz1 = Math.max(0, Math.min(rows - 1, Math.floor((b[o + 5] - minZ) * inv)));
    for (let cz = cz0; cz <= cz1; cz++) {
      const rowOff = cz * cols;
      for (let cx = cx0; cx <= cx1; cx++) {
        indices[cursor[rowOff + cx]++] = i;
      }
    }
  }
  return { length: len, minX, minZ, inv, cols, rows, offsets, indices, seen: new Uint32Array(len), stamp: 0 };
}

// Preserve CPU query shapes before render batching removes their tight bounds.
// The geometry is the same source used by batching; these meshes are not drawn.
export function* snapshotCameraOccludersSteps(root, batchSize = 64) {
  root.updateWorldMatrix(true,true);
  const inverse = root.matrixWorld.clone().invert(), records = [];
  const matrix = new THREE.Matrix4(), bounds = new THREE.Box3();
  const blockSize = 256, stride = 22;
  const stepBatch = Math.max(1, batchSize | 0);
  let block, visited = 0;
  const stack = [root];
  while (stack.length > 0) {
    const mesh = stack.pop();
    const children = mesh.children;
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
    if (mesh.isMesh && mesh.visible) {
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      if (materials.some(m => m && !m.transparent && m.opacity > 0)) {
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
      }
    }
    visited++;
    if (visited % stepBatch === 0 && stack.length > 0) yield records.length;
  }
  if (records.length >= OCCLUDER_GRID_MIN_RECORDS) {
    occluderGrids.set(records, buildOccluderGrid(records));
  }
  return records;
}

export function snapshotCameraOccluders(root) {
  const iter = snapshotCameraOccludersSteps(root, Infinity);
  while (true) {
    const step = iter.next();
    if (step.done) return step.value;
  }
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

const _nearOccluderMatrix = new THREE.Matrix4();
export function nearCameraOccluders(records, rootMatrix, point, radius) {
  const found = [], len = records.length;
  if (!len) return found;
  const radiusSquared = radius * radius;
  const px = point.x, py = point.y, pz = point.z;
  if (len >= OCCLUDER_GRID_MIN_RECORDS && Number.isFinite(radius) && radius >= 0 && Number.isFinite(px) && Number.isFinite(pz)) {
    let grid = occluderGrids.get(records);
    if (grid === undefined) {
      grid = buildOccluderGrid(records);
      occluderGrids.set(records, grid);
    }
    if (grid !== null && grid.length === len) {
      const { minX, minZ, inv, cols, rows, offsets, indices, seen } = grid;
      const pad = radius + 1e-6;
      const cx0 = Math.max(0, Math.floor((px - pad - minX) * inv));
      const cx1 = Math.min(cols - 1, Math.floor((px + pad - minX) * inv));
      const cz0 = Math.max(0, Math.floor((pz - pad - minZ) * inv));
      const cz1 = Math.min(rows - 1, Math.floor((pz + pad - minZ) * inv));
      if (cx0 > cx1 || cz0 > cz1) return found;
      if ((cx1 - cx0 + 1) * (cz1 - cz0 + 1) * 4 < cols * rows * 3) {
        let stamp = (grid.stamp + 1) >>> 0;
        if (stamp === 0) {
          seen.fill(0);
          stamp = 1;
        }
        grid.stamp = stamp;
        for (let cz = cz0; cz <= cz1; cz++) {
          const rowOff = cz * cols;
          for (let cx = cx0; cx <= cx1; cx++) {
            const cell = rowOff + cx;
            const start = offsets[cell], end = offsets[cell + 1];
            for (let k = start; k < end; k++) {
              const idx = indices[k];
              if (seen[idx] === stamp) continue;
              seen[idx] = stamp;
              const rec = records[idx], block = rec.block, o = rec.offset;
              const dx = px < block[o] ? block[o] - px : (px > block[o + 3] ? px - block[o + 3] : 0);
              if (dx * dx > radiusSquared) continue;
              const dz = pz < block[o + 2] ? block[o + 2] - pz : (pz > block[o + 5] ? pz - block[o + 5] : 0);
              const d2 = dx * dx + dz * dz;
              if (d2 > radiusSquared) continue;
              const dy = py < block[o + 1] ? block[o + 1] - py : (py > block[o + 4] ? py - block[o + 4] : 0);
              if (d2 + dy * dy > radiusSquared) continue;
              rec.mesh.matrixWorld.multiplyMatrices(rootMatrix, _nearOccluderMatrix.fromArray(block, o + 6));
              found.push(rec.mesh);
            }
          }
        }
        return found;
      }
    }
  }
  for (let i = 0; i < len; i++) {
    const rec = records[i], block = rec.block, o = rec.offset;
    const dx = px < block[o] ? block[o] - px : (px > block[o + 3] ? px - block[o + 3] : 0);
    if (dx * dx > radiusSquared) continue;
    const dz = pz < block[o + 2] ? block[o + 2] - pz : (pz > block[o + 5] ? pz - block[o + 5] : 0);
    const d2 = dx * dx + dz * dz;
    if (d2 > radiusSquared) continue;
    const dy = py < block[o + 1] ? block[o + 1] - py : (py > block[o + 4] ? py - block[o + 4] : 0);
    if (d2 + dy * dy > radiusSquared) continue;
    rec.mesh.matrixWorld.multiplyMatrices(rootMatrix, _nearOccluderMatrix.fromArray(block, o + 6));
    found.push(rec.mesh);
  }
  return found;
}

// Composition and obstruction are independent of input/movement. Mouse look is
// applied directly; only the return from an obstructed camera distance is eased.
export function createThirdPersonRig(camera) {
  const anchor = new THREE.Vector3(), desired = new THREE.Vector3();
  const direction = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3();
  const origin = new THREE.Vector3(), target = new THREE.Vector3();
  const probePos = new THREE.Vector3(), probeDir = new THREE.Vector3();
  const candAnchor = new THREE.Vector3(), candDesired = new THREE.Vector3(), candDir = new THREE.Vector3();
  const candOrigin = new THREE.Vector3(), candCamPos = new THREE.Vector3();
  const lastAnchor = new THREE.Vector3();
  const corners = Array.from({length: 5}, () => new THREE.Vector3());
  const previous = corners.map(p => p.clone());
  const bounds = new THREE.Box3(), meshBounds = new THREE.Box3();
  const local = [];
  let hasPrevious = false;

  function placeCorners() {
    corners[0].copy(camera.position);
    for (let i = 0; i < 4; i++) {
      corners[i + 1].set(i & 1 ? 1 : -1, i & 2 ? 1 : -1, -1)
        .applyMatrix4(camera.projectionMatrixInverse).applyQuaternion(camera.quaternion).add(camera.position);
    }
  }

  function segmentHit(from, to) {
    probeDir.subVectors(to, from);
    const length = probeDir.length();
    if (length < 1e-6) return null;
    ray.set(from, probeDir.divideScalar(length));
    ray.near = 0;
    ray.far = length;
    return firstOpaqueHit(ray, local, {doubleSided: true});
  }
  const ray = new THREE.Raycaster();
  ray.layers.enable(SCENIC_QUERY_LAYER);
  let distance = null, evidence = null, lastQuery = null, smoothedFovDelta = 0;
  let smoothedShoulder = 0, smoothedLift = 0, overheadCapY = null;
  let lastPassage = null, lastZoneKey = null, hasLastAnchor = false;

  function update({ x, y, z, yaw, pitch, photo = false, dt = 0, occluders = [],
    orbitMeters=photo?PHOTO_ORBIT_METRES:STREET_ORBIT_METRES,lookAhead=2,
    targetHeight=photo?1.55:CHARACTER_BODY.shoulderY,eyeHeight=photo?3.35:CHARACTER_BODY.eyeY,
    anchorHeight=CHARACTER_BODY.eyeY,passageEyeY=null,groundAt=()=>y,
    livingFeel=null,baseFov=null,portraitAdaptive=false,zoneKey=null,portalTransition=false,
    cinematicShoulder=0 }) {
    const baseShoulder = !photo && passageEyeY === null && Number.isFinite(cinematicShoulder) ? cinematicShoulder : 0;
    const portraitAdjust = portraitAdaptive && !photo && passageEyeY === null
      ? resolvePortraitFramingAdjust(camera.aspect)
      : null;
    const orbit = orbitMeters * (portraitAdjust?.orbitScale ?? 1);
    const effectiveEyeHeight = eyeHeight + (portraitAdjust?.eyeHeightOffset ?? 0);
    const effectiveTargetHeight = targetHeight + (portraitAdjust?.targetHeightOffset ?? 0);
    const fx = Math.sin(yaw), fz = -Math.cos(yaw);
    const passage=passageEyeY!==null;
    anchor.set(x, passageEyeY??y+anchorHeight, z);
    // Clear obstruction cache on door/zone transitions or large anchor teleports.
    const passageChanged = lastPassage !== null && lastPassage !== passage;
    const zoneChanged = zoneKey !== lastZoneKey;
    const anchorTeleported = hasLastAnchor && lastAnchor.distanceToSquared(anchor) > 9;
    const cacheCleared = Boolean(portalTransition || passageChanged || zoneChanged || anchorTeleported);
    if (cacheCleared) {
      lastQuery = null;
      if (portalTransition || zoneChanged) {
        distance = null;
        smoothedShoulder = 0;
        smoothedLift = 0;
        overheadCapY = null;
        clearCameraRayIndexCache();
      } else if (passageChanged) {
        smoothedShoulder = 0;
        smoothedLift = 0;
        overheadCapY = null;
        clearCameraRayIndexCache();
      } else if (anchorTeleported) {
        overheadCapY = null;
      }
    }
    lastPassage = passage;
    lastZoneKey = zoneKey;
    lastAnchor.copy(anchor);
    hasLastAnchor = true;

    let horizontalOrbit = orbit * Math.cos(pitch);
    const baseEyeY = passage ? Math.min(y + effectiveEyeHeight, passageEyeY) : y + effectiveEyeHeight;
    let desiredY = baseEyeY - Math.sin(pitch) * orbit;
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
    const meshes = occluders.filter(o => o.visible &&
      (Array.isArray(o.material) ? o.material : [o.material]).some(m => m && !m.transparent && m.opacity > 0));
    let underOverhead = false;
    let overheadCeilingY = null;
    let maxCamY = Infinity;
    if (!photo && !passage && meshes.length > 0) {
      const overheadProbe = probePos.set(x, y + anchorHeight + 1.1, z);
      let overheadCandidates = null;
      for (let i = 0; i < meshes.length; i++) {
        if (isPointNearMeshAabb(meshes[i], overheadProbe, 1.35)) {
          (overheadCandidates ??= []).push(meshes[i]);
        }
      }
      if (overheadCandidates) {
        ray.set(anchor, probeDir.set(0, 1, 0));
        ray.near = 0.05;
        ray.far = 3.2;
        const ceilHit = firstOpaqueHit(ray, overheadCandidates, { doubleSided: true });
        if (ceilHit && ceilHit.point.y > y + 1.55) {
          underOverhead = true;
          overheadCeilingY = ceilHit.point.y;
          maxCamY = overheadCeilingY - 0.18;
        }
      }
    }
    if (photo || passage) {
      overheadCapY = null;
    } else if (underOverhead && maxCamY < (overheadCapY ?? Infinity)) {
      // Instant clamp down when entering a low ceiling to prevent any penetration.
      overheadCapY = maxCamY;
    } else if (overheadCapY !== null && (!underOverhead || maxCamY > overheadCapY)) {
      const targetCapY = underOverhead ? maxCamY : desiredY + groundLift;
      if (dt <= 0 || targetCapY <= overheadCapY) {
        overheadCapY = underOverhead ? maxCamY : null;
      } else {
        overheadCapY += (targetCapY - overheadCapY) * (1 - Math.exp(-8 * dt));
        if (Math.abs(targetCapY - overheadCapY) < 0.005) {
          overheadCapY = underOverhead ? maxCamY : null;
        }
      }
    }
    if (overheadCapY !== null && desiredY + groundLift > overheadCapY) {
      desiredY = Math.max(y + 0.85, overheadCapY - groundLift);
    }
    desired.set(x - fx * horizontalOrbit, desiredY + groundLift, z - fz * horizontalOrbit);
    direction.copy(desired).sub(anchor);
    const idealDistance = direction.length();
    direction.normalize();
    right.set(Math.cos(yaw), 0, Math.sin(yaw));
    up.crossVectors(direction, right);
    if (up.lengthSq() > 1e-6) up.normalize();
    else up.set(0, 1, 0);
    const padding=passage ? .06 : .10;
    const halfHeight = camera.near * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) + padding;
    const halfWidth = (halfHeight - padding) * camera.aspect + padding;
    const offsets = [[0, 0], [-halfWidth, -halfHeight], [halfWidth, -halfHeight],
      [-halfWidth, halfHeight], [halfWidth, halfHeight]];
    // Only immutable source snapshots participate. Transform, shape-buffer,
    // material, range and instance revisions remain exact inputs, not a timer
    // or rounded-position cache. Distance recovery is still integrated below.
    const key=[anchor.x,anchor.y,anchor.z,direction.x,direction.y,direction.z,idealDistance,halfWidth,halfHeight,passage,baseShoulder,meshes.length];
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
    let nearClipProtected=queryReused?Boolean(lastQuery.nearClipProtected):false;
    let nearPlaneSweepHits=queryReused?(lastQuery.nearPlaneSweepHits??0):0;
    let targetShoulder=queryReused?(lastQuery.targetShoulder??0):baseShoulder;
    let targetLift=queryReused?(lastQuery.targetLift??0):0;
    if(!queryReused){
      for (const [rx, vertical] of offsets) {
        origin.copy(anchor).addScaledVector(right,rx).addScaledVector(up,vertical);
        ray.set(origin, direction); ray.near = passage?0:.05; ray.far = idealDistance + .25;
        const hit=firstOpaqueHit(ray,meshes);
        if (hit) { limit = Math.min(limit, Math.max(passage?0:.05, hit.distance - .25)); hitCount++; }
      }
      // Zero-raycast AABB danger-zone prefilter: only run double-sided, near-plane 4-corner sweep
      // & radial probes when the candidate camera position or anchor intrudes into a nearby occluder AABB.
      if (meshes.length > 0) {
        probePos.copy(anchor).addScaledVector(direction, limit);
        const dangerMargin = 0.22;
        const dangerMeshes = [];
        for (let i = 0; i < meshes.length; i++) {
          const m = meshes[i];
          if (isPointNearMeshAabb(m, probePos, dangerMargin) || isPointNearMeshAabb(m, anchor, 0.08)) {
            dangerMeshes.push(m);
          }
        }
        if (dangerMeshes.length > 0) {
          // 1) Double-sided check along boom to catch backface-culled interiors (e.g. sculpture/car/canopy undersides).
          ray.set(anchor, direction);
          ray.near = 0;
          ray.far = limit + 0.22;
          const backHit = firstOpaqueHit(ray, dangerMeshes, { doubleSided: true });
          if (backHit && backHit.distance - 0.25 < limit) {
            limit = Math.max(passage ? 0 : 0.05, backHit.distance - 0.25);
            nearClipProtected = true;
            hitCount++;
          }
          // 2) Near-plane 4-corner sweep around the candidate camera position to catch railings/corners/bumpers.
          const nearHalfH = Math.max(0.06, camera.near * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) + 0.05);
          const nearHalfW = Math.max(0.06, nearHalfH * camera.aspect);
          const nearCorners = [
            [-nearHalfW, -nearHalfH],
            [nearHalfW, -nearHalfH],
            [-nearHalfW, nearHalfH],
            [nearHalfW, nearHalfH],
          ];
          const sweepForward = Math.max(camera.near + 0.06, 0.14);
          for (let step = 0; step < 3; step++) {
            probePos.copy(anchor).addScaledVector(direction, limit);
            let cornerIntrusion = false;
            for (let c = 0; c < nearCorners.length; c++) {
              const [cx, cy] = nearCorners[c];
              probeDir.copy(direction).multiplyScalar(-sweepForward).addScaledVector(right, cx).addScaledVector(up, cy);
              const sweepDist = probeDir.length();
              if (sweepDist <= 1e-5) continue;
              ray.set(probePos, probeDir.divideScalar(sweepDist));
              ray.near = 0;
              ray.far = sweepDist;
              const cHit = firstOpaqueHit(ray, dangerMeshes, { doubleSided: true });
              if (cHit && cHit.distance < sweepDist) {
                cornerIntrusion = true;
                nearPlaneSweepHits++;
                break;
              }
            }
            if (!cornerIntrusion) break;
            const tightened = Math.max(passage ? 0 : 0.05, limit - 0.22);
            if (tightened >= limit) break;
            limit = tightened;
            nearClipProtected = true;
            hitCount++;
          }
          // 3) Short radial near-plane clearance probes around the camera position (up/down/left/right/back).
          const radialFar = 0.22;
          const radialDirs = [
            probeDir.copy(up).clone(),
            probeDir.copy(up).negate().clone(),
            probeDir.copy(right).clone(),
            probeDir.copy(right).negate().clone(),
            probeDir.copy(direction).clone(),
          ];
          for (let step = 0; step < 3; step++) {
            probePos.copy(anchor).addScaledVector(direction, limit);
            let radialIntrusion = false;
            for (let d = 0; d < radialDirs.length; d++) {
              ray.set(probePos, radialDirs[d]);
              ray.near = 0;
              ray.far = radialFar;
              const rHit = firstOpaqueHit(ray, dangerMeshes, { doubleSided: true });
              if (rHit && rHit.distance < radialFar) {
                radialIntrusion = true;
                break;
              }
            }
            if (!radialIntrusion) break;
            // Pull back toward anchor until clear or reaching tight safe-close threshold.
            const tightened = Math.max(passage ? 0 : 0.05, limit - 0.28);
            if (tightened >= limit) break;
            limit = tightened;
            nearClipProtected = true;
            hitCount++;
          }
        }
      }
      // 3.5) Attenuate or zero cinematic shoulder offset when obstructed by nearby walls/alleys.
      if (targetShoulder !== 0 && meshes.length > 0) {
        if (limit < 0.85) {
          targetShoulder = 0;
        } else {
          const shoulderDirSign = Math.sign(targetShoulder);
          const shoulderAbs = Math.abs(targetShoulder);
          probeDir.copy(right).multiplyScalar(shoulderDirSign);
          ray.set(anchor, probeDir);
          ray.near = 0.02;
          ray.far = shoulderAbs + 0.20;
          const latHit = firstOpaqueHit(ray, meshes, { doubleSided: true });
          if (latHit) {
            targetShoulder = shoulderDirSign * Math.min(shoulderAbs, Math.max(0, latHit.distance - 0.20));
          }
          if (Math.abs(targetShoulder) > 1e-3) {
            probePos.copy(anchor).addScaledVector(direction, limit);
            ray.set(probePos, probeDir);
            ray.near = 0.02;
            ray.far = Math.abs(targetShoulder) + 0.20;
            const camLatHit = firstOpaqueHit(ray, meshes, { doubleSided: true });
            if (camLatHit) {
              targetShoulder = shoulderDirSign * Math.min(Math.abs(targetShoulder), Math.max(0, camLatHit.distance - 0.20));
            }
          }
          if (Math.abs(targetShoulder) > 1e-3) {
            candAnchor.copy(anchor).addScaledVector(right, targetShoulder);
            ray.set(candAnchor, direction);
            ray.near = 0.05;
            ray.far = limit + 0.25;
            const boomHit = firstOpaqueHit(ray, meshes, { doubleSided: true });
            if (boomHit && boomHit.distance - 0.25 < limit - 0.05) {
              targetShoulder = 0;
            } else {
              candCamPos.copy(candAnchor).addScaledVector(direction, limit);
              probeDir.copy(anchor).sub(candCamPos);
              const sightDist = probeDir.length();
              if (sightDist > 0.1) {
                ray.set(candCamPos, probeDir.divideScalar(sightDist));
                ray.near = 0.05;
                ray.far = Math.max(0.05, sightDist - 0.12);
                if (firstOpaqueHit(ray, meshes, { doubleSided: true })) targetShoulder = 0;
              }
            }
          }
        }
      }
      // 4) Short-distance shoulder swap & lift: before collapsing into close-up behind a railing,
      // corner, or vehicle, try shifting shoulder laterally or lifting slightly to preserve visibility.
      if (!photo && !passage && limit < 1.35 && meshes.length > 0) {
        let bestLimit = limit;
        let bestShoulder = 0;
        let bestLift = 0;
        const maxLift = underOverhead && Number.isFinite(overheadCeilingY)
          ? Math.max(0, overheadCeilingY - 0.22 - (desiredY + groundLift))
          : 0.36;
        const candidates = [
          [0.44, 0],
          [-0.44, 0],
          [0.64, 0],
          [-0.64, 0],
          ...(maxLift >= 0.14 ? [[0, Math.min(0.34, maxLift)], [0.44, Math.min(0.28, maxLift)], [-0.44, Math.min(0.28, maxLift)]] : []),
        ];
        for (const [lat, lift] of candidates) {
          candAnchor.copy(anchor).addScaledVector(right, lat);
          candAnchor.y += lift;
          // Ensure the shift from anchor to shifted anchor is unobstructed.
          candDir.copy(candAnchor).sub(anchor);
          const shiftDist = candDir.length();
          if (shiftDist > 1e-4) {
            ray.set(anchor, candDir.divideScalar(shiftDist));
            ray.near = 0.02;
            ray.far = shiftDist + 0.12;
            if (firstOpaqueHit(ray, meshes, { doubleSided: true })) continue;
          }
          candDesired.copy(desired).addScaledVector(right, lat);
          candDesired.y += lift;
          candDir.copy(candDesired).sub(candAnchor);
          const candIdeal = candDir.length();
          if (candIdeal <= 1e-4) continue;
          candDir.divideScalar(candIdeal);
          let candLimit = candIdeal;
          for (const [rx, vertical] of offsets) {
            candOrigin.copy(candAnchor).addScaledVector(right, rx).addScaledVector(up, vertical);
            ray.set(candOrigin, candDir);
            ray.near = 0.05;
            ray.far = candIdeal + 0.25;
            const cHit = firstOpaqueHit(ray, meshes);
            if (cHit) candLimit = Math.min(candLimit, Math.max(0.05, cHit.distance - 0.25));
          }
          if (candLimit > bestLimit + 0.25) {
            // Confirm sightline from candidate camera back to original player anchor is clear.
            candCamPos.copy(candAnchor).addScaledVector(candDir, candLimit);
            probeDir.copy(anchor).sub(candCamPos);
            const sightDist = probeDir.length();
            if (sightDist > 0.1) {
              ray.set(candCamPos, probeDir.divideScalar(sightDist));
              ray.near = 0.05;
              ray.far = Math.max(0.05, sightDist - 0.12);
              if (firstOpaqueHit(ray, meshes, { doubleSided: true })) continue;
            }
            bestLimit = candLimit;
            bestShoulder = lat;
            bestLift = lift;
          }
        }
        if (bestLimit > limit + 0.25) {
          limit = Math.min(bestLimit, idealDistance);
          targetShoulder = bestShoulder;
          targetLift = bestLift;
        }
      }
    }
    if(!queryReused)lastQuery=reusable?{key,limit,hitCount,nearClipProtected,nearPlaneSweepHits,targetShoulder,targetLift}:null;
    // Fast pull-in, gradual ease-out (进快退缓).
    if (distance == null || dt <= 0 || limit < distance) distance = limit;
    else distance += (limit - distance) * (1 - Math.exp(-8 * dt));
    if (dt <= 0) {
      smoothedShoulder = targetShoulder;
      smoothedLift = targetLift;
    } else {
      const shoulderRate = Math.abs(targetShoulder) > Math.abs(smoothedShoulder) ? 18 : 6;
      const liftRate = targetLift > smoothedLift ? 18 : 6;
      smoothedShoulder += (targetShoulder - smoothedShoulder) * (1 - Math.exp(-shoulderRate * dt));
      smoothedLift += (targetLift - smoothedLift) * (1 - Math.exp(-liftRate * dt));
      if (Math.abs(targetShoulder - smoothedShoulder) < 1e-4) smoothedShoulder = targetShoulder;
      if (Math.abs(targetLift - smoothedLift) < 1e-4) smoothedLift = targetLift;
    }
    let solvedDistance=Math.min(distance,limit);
    let blocked = limit < idealDistance - 1e-5;
    const feel = livingFeel ? evaluateCameraLivingFeel(livingFeel) : null;
    camera.position.copy(anchor).addScaledVector(direction,solvedDistance).addScaledVector(right,smoothedShoulder);
    camera.position.y += smoothedLift;
    // When the boom gets close, follow the torso to keep the feet in the frustum.
    const closeFraming=photo?0:1-THREE.MathUtils.smoothstep(solvedDistance,1.4,2.7);
    const aimAhead=lookAhead*(1-.7*closeFraming);
    const aimHeight=THREE.MathUtils.lerp(effectiveTargetHeight,CHARACTER_BODY.hipY,closeFraming);
    let horizonLiftY = 0;
    if (feel && !photo) {
      const clearanceScale = idealDistance > 1e-4 ? Math.min(1, solvedDistance / idealDistance) : 0;
      const passageScale = passage ? 0.35 : 1;
      const blockedScale = blocked ? THREE.MathUtils.smoothstep(solvedDistance, 0.4, 1.5) : 1;
      const motionScale = clearanceScale * passageScale * blockedScale;
      if (motionScale > 0) {
        camera.position.addScaledVector(right, feel.swayOffsetX * motionScale);
        camera.position.y += feel.bobOffsetY * motionScale;
      }
      if (feel.horizonLiftDeg > 0) {
        horizonLiftY = Math.tan(THREE.MathUtils.degToRad(feel.horizonLiftDeg)) * Math.max(aimAhead, 1);
      }
      if (typeof baseFov === 'number' && Number.isFinite(baseFov) && baseFov > 0 && baseFov < 170) {
        const targetFovDelta = feel.fovDeltaDeg;
        if (dt > 0) {
          smoothedFovDelta += (targetFovDelta - smoothedFovDelta) * (1 - Math.exp(-8 * dt));
          if (Math.abs(targetFovDelta - smoothedFovDelta) < 1e-4) smoothedFovDelta = targetFovDelta;
        } else {
          smoothedFovDelta = targetFovDelta;
        }
        const nextFov = THREE.MathUtils.clamp(baseFov + smoothedFovDelta, 20, 120);
        if (Math.abs(camera.fov - nextFov) > 1e-6) {
          camera.fov = nextFov;
          camera.updateProjectionMatrix();
        }
      }
    }
    target.set(x + fx * aimAhead, y + aimHeight + groundLift + horizonLiftY, z + fz * aimAhead);
    // When squeezed closer than the avatar-hide threshold (e.g. narrow passages or stairs),
    // smoothly steer gaze forward along player yaw/pitch instead of staring down at the steps.
    const tightForwardBlend = photo ? 0 : 1 - THREE.MathUtils.smoothstep(solvedDistance, 0.35, 1.05);
    if (tightForwardBlend > 0) {
      const forwardLookDist = Math.max(lookAhead, 4);
      const cosPitch = Math.cos(pitch);
      const forwardX = x + fx * cosPitch * forwardLookDist;
      const forwardY = anchor.y + Math.sin(pitch) * forwardLookDist + horizonLiftY;
      const forwardZ = z + fz * cosPitch * forwardLookDist;
      target.set(
        THREE.MathUtils.lerp(target.x, forwardX, tightForwardBlend),
        THREE.MathUtils.lerp(target.y, forwardY, tightForwardBlend),
        THREE.MathUtils.lerp(target.z, forwardZ, tightForwardBlend),
      );
    }
    camera.lookAt(target);
    // Use the actual projection after sway, shoulder smoothing and FOV changes.
    // Never connect two unrelated coordinate frames across a portal or teleport.
    const sweep = hasPrevious && !cacheCleared && dt > 0;
    let frameSweepHits = 0, finalCornerHits = 0, obstruction = null;
    for (let attempt = 0; ; attempt++) {
      placeCorners();
      if (!meshes.length) break;
      bounds.setFromPoints(corners);
      if (sweep && !attempt) for (const p of previous) bounds.expandByPoint(p);
      local.length = 0;
      for (const mesh of meshes) {
        const shape = mesh.isInstancedMesh ? mesh : mesh.geometry;
        if (!shape.boundingBox) shape.computeBoundingBox();
        if (meshBounds.copy(shape.boundingBox).applyMatrix4(mesh.matrixWorld).intersectsBox(bounds)) local.push(mesh);
      }
      if (!local.length) break;
      let hit = null;
      for (let i = 1; i < corners.length && !hit; i++) hit = segmentHit(camera.position, corners[i]);
      if (hit) finalCornerHits++;
      else if (sweep && !attempt) {
        for (let i = 0; i < corners.length && !hit; i++) hit = segmentHit(previous[i], corners[i]);
        if (hit) frameSweepHits++;
      }
      if (!hit) break;
      obstruction = hit.object?.name || hit.object?.uuid;
      nearPlaneSweepHits++;
      hitCount++;
      nearClipProtected = blocked = true;
      const minDistance = passage ? 0 : .05;
      if (solvedDistance <= minDistance) break;
      // Retreat inside the hit radius. Recheck the new plane, without replaying
      // the same historical crossing on every retry.
      distance = solvedDistance = attempt >= 2 ? minDistance :
        Math.max(minDistance, Math.min(solvedDistance, anchor.distanceTo(hit.point)) - .25);
      smoothedShoulder = smoothedLift = 0;
      camera.position.copy(anchor).addScaledVector(direction, solvedDistance);
      camera.lookAt(target);
    }
    for (let i = 0; i < corners.length; i++) previous[i].copy(corners[i]);
    hasPrevious = true;
    const safeCloseView = !photo && solvedDistance < .45 && (blocked || nearClipProtected);
    const planarDistance = Math.hypot(camera.position.x - x, camera.position.z - z);
    const crowded = !photo && planarDistance < .85;
    const passageTight = !photo && passage && solvedDistance < 1.05;
    const hideAvatar = !photo && (solvedDistance < .85 || crowded || passageTight || safeCloseView);
    evidence = { orbitMeters: orbit, idealDistance, solvedDistance,
      frameSweepHits, finalCornerHits, obstruction,
      blocked, hideAvatar, crowded, planarDistance, shoulderOffset: smoothedShoulder, liftOffset: smoothedLift,
      nearPlaneSweepHits, hitRays: hitCount, candidateMeshes: meshes.length, rayCount: 5, performedRayCount:queryReused?0:5,queryReused:Boolean(queryReused),
      nearClipProtected, safeCloseView, cacheCleared, underOverhead, overheadCeilingY,
      ...(feel ? { livingFeel: feel } : {}) };
    return evidence;
  }

  return { update, reset() { distance = null; evidence = null; lastQuery = null; smoothedFovDelta = 0; smoothedShoulder = 0; smoothedLift = 0; overheadCapY = null; lastPassage = null; lastZoneKey = null; hasLastAnchor = hasPrevious = false; },
    getEvidence: () => evidence ? { ...evidence } : null };
}
