import * as THREE from 'three';

const FAR_LAYER = 28;
const REFLECTION_LAYER = 29;
export const reflectionTier = quality => quality === 'high' || quality === 'ultra';

const _mirrorPos = new THREE.Vector3();
const _mirrorDir = new THREE.Vector3();
const _mirrorUp = new THREE.Vector3();
const _mirrorPlaneNormal = new THREE.Vector3();
const _mirrorPlane = new THREE.Plane();
const _mirrorClip = new THREE.Vector4();
const _mirrorCorner = new THREE.Vector4();
const _boundsPoint = new THREE.Vector3();

const _polyBufA = [];
const _polyBufB = [];
function ensurePolySlot(buf, index) {
  let v = buf[index];
  if (!v) {
    v = new THREE.Vector4();
    buf[index] = v;
  }
  return v;
}

const RE_BRIDGE = /bridge/i;
const RE_REFLECT_NAME = /^(landmark-|tianxin-|museum-|source-model|heritage-|wuyi-building-|wuyi-facade-|distant-|yuelu-|xiangjiang-bridge|bridge-voxel-detail|intercity-rail-bridge|far-building-skyline|far-skyline|skyline|hlod-super-|hlod-proxy-|building-crown-podium)/i;

export function configureMirrorCamera(camera, mirror, waterY) {
  const position = camera.getWorldPosition(_mirrorPos);
  if (position.y <= waterY + 0.03) return false;
  const direction = camera.getWorldDirection(_mirrorDir);
  const up = _mirrorUp.set(0, 1, 0).transformDirection(camera.matrixWorld);
  position.y = 2 * waterY - position.y;
  direction.y *= -1;
  up.y *= -1;
  mirror.position.copy(position);
  mirror.up.copy(up);
  mirror.lookAt(direction.add(position));
  mirror.near = camera.near;
  mirror.far = camera.far;
  mirror.updateMatrixWorld(true);
  mirror.projectionMatrix.copy(camera.projectionMatrix);

  // Replace the near plane using the opposite clip-space corner. This leaves
  // projected XY untouched, so the clipped render still maps onto the river.
  _mirrorPlane.set(_mirrorPlaneNormal.set(0, 1, 0), -waterY - 0.025)
    .applyMatrix4(mirror.matrixWorldInverse);
  _mirrorClip.set(
    _mirrorPlane.normal.x,
    _mirrorPlane.normal.y,
    _mirrorPlane.normal.z,
    _mirrorPlane.constant,
  );
  const inverse = mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert();
  _mirrorCorner.set(Math.sign(_mirrorClip.x) || 1, Math.sign(_mirrorClip.y) || 1, 1, 1)
    .applyMatrix4(inverse);
  const divisor = _mirrorClip.dot(_mirrorCorner);
  if (divisor <= 1e-6) return false;
  _mirrorClip.multiplyScalar(2 / divisor);
  const p = mirror.projectionMatrix.elements;
  p[2] = _mirrorClip.x - p[3];
  p[6] = _mirrorClip.y - p[7];
  p[10] = _mirrorClip.z - p[11];
  p[14] = _mirrorClip.w - p[15];
  inverse.copy(mirror.projectionMatrix).invert();
  return true;
}

// Clip the sourced shoreline polygon in homogeneous coordinates. The
// estimate includes holes and remains bounded when the camera crosses a bank.
const clipPlanes = [
  v => v.w - 0.001, v => v.w + v.x, v => v.w - v.x,
  v => v.w + v.y, v => v.w - v.y, v => v.w + v.z, v => v.w - v.z,
];
function projectedArea(ring, y, xOrigin, zOrigin, matrix) {
  let src = _polyBufA;
  let dst = _polyBufB;
  let srcLen = ring.length;
  for (let i = 0; i < srcLen; i++) {
    const pt = ring[i];
    ensurePolySlot(src, i).set(pt[0] - xOrigin, y, pt[1] - zOrigin, 1).applyMatrix4(matrix);
  }
  for (let p = 0; p < clipPlanes.length; p++) {
    if (srcLen === 0) return 0;
    const distance = clipPlanes[p];
    let dstLen = 0;
    let a = src[srcLen - 1], da = distance(a);
    for (let i = 0; i < srcLen; i++) {
      const b = src[i];
      const db = distance(b);
      if ((da >= 0) !== (db >= 0)) {
        ensurePolySlot(dst, dstLen++).copy(a).lerp(b, da / (da - db));
      }
      if (db >= 0) {
        ensurePolySlot(dst, dstLen++).copy(b);
      }
      a = b;
      da = db;
    }
    const tmp = src;
    src = dst;
    dst = tmp;
    srcLen = dstLen;
  }
  let twiceArea = 0;
  for (let i = 0, j = srcLen - 1; i < srcLen; j = i++) {
    const a = src[j], b = src[i];
    twiceArea += (a.x * b.y - b.x * a.y) / (a.w * b.w);
  }
  return Math.abs(twiceArea) / 8;
}

export function createRiverVisibility(sourceKey) {
  const matrix = new THREE.Matrix4(), frustum = new THREE.Frustum();
  const bounds = new THREE.Box3(), cache = new WeakMap(), areas = new Map();
  return (camera, entries, originX, originZ) => {
    camera.updateWorldMatrix(true, false);
    matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(matrix);
    areas.clear();
    for (const entry of entries) {
      if (!entry.group?.visible) continue;
      for (const water of entry.water ?? []) {
        const range = water.renderedSurfaceYRange;
        if (water.sourceKey !== sourceKey || !water.renderedVertices || !range ||
            range[1]-range[0] > 0.12 || water.polygon.length < 3) continue;
        const y = (range[0]+range[1])/2;
        if (!cache.has(water)) {
          const box = new THREE.Box3();
          for (const [x,z] of water.polygon) box.expandByPoint(_boundsPoint.set(x,y,z));
          cache.set(water,box);
        }
        bounds.copy(cache.get(water));
        bounds.min.x -= originX; bounds.max.x -= originX;
        bounds.min.z -= originZ; bounds.max.z -= originZ;
        if (!frustum.intersectsBox(bounds)) continue;
        let area = projectedArea(water.polygon,y,originX,originZ,matrix);
        for (const hole of water.holes ?? []) area -= projectedArea(hole,y,originX,originZ,matrix);
        if (area > 0) areas.set(y, (areas.get(y) ?? 0) + area);
      }
    }
    let coverage = 0, waterY = 0;
    for (const [y, area] of areas) if (area > coverage) { coverage=area; waterY=y; }
    return { coverage:Math.min(1,coverage), waterY };
  };
}

function hasStaticReflectMaterial(material, staticMaterials) {
  if (!material) return false;
  if (Array.isArray(material)) {
    for (let i = 0; i < material.length; i++) {
      const m = material[i];
      if (m && (m.userData?.cityFacadeAtlas || staticMaterials.has(m))) return true;
    }
    return false;
  }
  return Boolean(material.userData?.cityFacadeAtlas || staticMaterials.has(material));
}

export function reflectsObject(object, staticMaterials = new Set()) {
  if (object.isLight) return !object.isPointLight;
  if (!object.isMesh || object.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender ||
      object.onAfterRender !== THREE.Object3D.prototype.onAfterRender) return false;
  if (object.name === 'city-sky' || object.name === 'city-voxel-clouds' ||
      hasStaticReflectMaterial(object.material, staticMaterials)) {
    return true;
  }
  for (let node = object; node; node = node.parent) {
    const data = node.userData;
    if (data.building || data.buildingVolume || data.sourceComponent?.source?.component === 'building' ||
        RE_BRIDGE.test(data.walkSurface?.kind ?? '') ||
        RE_REFLECT_NAME.test(node.name)) {
      return true;
    }
  }
  return false;
}

export function createPlanarReflection({uniforms, staticMaterials = new Set()}) {
  const mirror = new THREE.PerspectiveCamera();
  mirror.layers.set(REFLECTION_LAYER);
  const reflectionVisibleLayers = new THREE.Layers();
  let target, previousCoverage=0, skipNext=false, lastY, frame, valid=false;
  const changedObjects = [];
  const changedMasks = [];
  const enabled = uniforms.uPlanarEnabled;
  const texture = uniforms.uPlanarTexture;
  const matrix = uniforms.uPlanarMatrix.value;
  function release() {
    target?.dispose();
    target=undefined;
    texture.value=null;
    enabled.value=0;
    previousCoverage=0;
    skipNext=false;
    valid=false;
  }
  function prepare(next) {
    if (frame && (frame.originX!==next.originX || frame.originZ!==next.originZ || frame.quality!==next.quality)) release();
    frame=next;
    enabled.value=Number(valid && frame.coverage > 0 && previousCoverage > 0.03 && lastY===frame.waterY);
    if (!reflectionTier(frame.quality)) release();
  }
  function pass({renderer,scene,camera,resolution}) {
    if (!frame || !reflectionTier(frame.quality)) return;
    const {quality,coverage,waterY}=frame;
    const shouldRender=coverage>0 && previousCoverage>0.03;
    previousCoverage=coverage;
    if (!shouldRender) {
      enabled.value=0;
      skipNext=false;
      return;
    }
    const scale=quality==='ultra' ? 0.75 : 0.5;
    const width=Math.max(1,Math.round(resolution.x*scale)), height=Math.max(1,Math.round(resolution.y*scale));
    if (quality==='high' && skipNext && lastY===waterY && target?.width===width && target.height===height) {
      skipNext=false;
      return;
    }
    if (!configureMirrorCamera(camera,mirror,waterY)) { enabled.value=0; valid=false; return; }
    target ??= new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: false,
    });
    target.setSize(width,height);
    const priorTarget=renderer.getRenderTarget(), priorClear=renderer.autoClear;
    const shadow=renderer.shadowMap, autoShadow=shadow.autoUpdate, needsShadow=shadow.needsUpdate;
    changedObjects.length = 0;
    changedMasks.length = 0;
    valid=false;
    try {
      reflectionVisibleLayers.mask = camera.layers.mask;
      reflectionVisibleLayers.enable(FAR_LAYER);
      scene.traverseVisible(object=>{
        if (!reflectsObject(object,staticMaterials) || !object.layers.test(reflectionVisibleLayers)) return;
        changedObjects.push(object);
        changedMasks.push(object.layers.mask);
        object.layers.enable(REFLECTION_LAYER);
      });
      shadow.autoUpdate=shadow.needsUpdate=false;
      renderer.autoClear=true;
      renderer.setRenderTarget(target);
      renderer.render(scene,mirror);
      matrix.multiplyMatrices(mirror.projectionMatrix,mirror.matrixWorldInverse);
      texture.value=target.texture;
      uniforms.uPlanarHeight.value=waterY;
      lastY=waterY;
      valid=true;
      skipNext=quality==='high';
    } finally {
      for (let i = 0; i < changedObjects.length; i++) changedObjects[i].layers.mask = changedMasks[i];
      changedObjects.length = 0;
      changedMasks.length = 0;
      shadow.autoUpdate=autoShadow;
      shadow.needsUpdate=needsShadow;
      renderer.autoClear=priorClear;
      renderer.setRenderTarget(priorTarget);
    }
  }
  return {prepare,pass,release};
}
