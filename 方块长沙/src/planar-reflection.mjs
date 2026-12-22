import * as THREE from 'three';

const REFLECTION_LAYER = 29;
export const reflectionTier = quality => quality === 'high' || quality === 'ultra';
export const resolvePlanarReflectionActive = (quality, { mobileWelcome = false } = {}) => reflectionTier(quality) || Boolean(mobileWelcome);

export function configureMirrorCamera(camera, mirror, waterY) {
  const position = camera.getWorldPosition(new THREE.Vector3());
  if (position.y <= waterY + 0.03) return false;
  const direction = camera.getWorldDirection(new THREE.Vector3());
  const up = new THREE.Vector3(0, 1, 0).transformDirection(camera.matrixWorld);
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
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -waterY - 0.025)
    .applyMatrix4(mirror.matrixWorldInverse);
  const clip = new THREE.Vector4(...plane.normal, plane.constant);
  const inverse = mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert();
  const corner = new THREE.Vector4(Math.sign(clip.x) || 1, Math.sign(clip.y) || 1, 1, 1)
    .applyMatrix4(inverse);
  const divisor = clip.dot(corner);
  if (divisor <= 1e-6) return false;
  clip.multiplyScalar(2 / divisor);
  const p = mirror.projectionMatrix.elements;
  p[2] = clip.x - p[3];
  p[6] = clip.y - p[7];
  p[10] = clip.z - p[11];
  p[14] = clip.w - p[15];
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
  let polygon = ring.map(([x,z]) => new THREE.Vector4(x-xOrigin,y,z-zOrigin,1).applyMatrix4(matrix));
  for (const distance of clipPlanes) {
    if (!polygon.length) return 0;
    const clipped = [];
    let a = polygon.at(-1), da = distance(a);
    for (const b of polygon) {
      const db = distance(b);
      if ((da >= 0) !== (db >= 0)) clipped.push(a.clone().lerp(b, da/(da-db)));
      if (db >= 0) clipped.push(b);
      a = b;
      da = db;
    }
    polygon = clipped;
  }
  let twiceArea = 0;
  for (let i=0, j=polygon.length-1; i<polygon.length; j=i++) {
    const a=polygon[j], b=polygon[i];
    twiceArea += (a.x*b.y-b.x*a.y)/(a.w*b.w);
  }
  return Math.abs(twiceArea)/8;
}

const MAX_RIVER_VISIBILITY_DISTANCE = 750;
const SKIP_REFLECTION_SUBTREE_NAMES = new Set([
  'voxel-embankment-skin',
  'people-batch',
  'street-corners',
  'block-person-player',
  'block-person-npc',
]);

export function createRiverVisibility(sourceKey) {
  const matrix = new THREE.Matrix4(), frustum = new THREE.Frustum();
  const bounds = new THREE.Box3(), cache = new WeakMap();
  const cameraPos = new THREE.Vector3();
  return (camera, entries, originX, originZ) => {
    camera.updateWorldMatrix(true, false);
    cameraPos.setFromMatrixPosition(camera.matrixWorld);
    matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(matrix);
    const areas = new Map();
    for (const entry of entries) {
      if (!entry.group?.visible) continue;
      for (const water of entry.water ?? []) {
        const range = water.renderedSurfaceYRange;
        if (water.sourceKey !== sourceKey || !water.renderedVertices || !range ||
            range[1]-range[0] > 0.12 || water.polygon.length < 3) continue;
        const y = (range[0]+range[1])/2;
        if (!cache.has(water)) {
          const box = new THREE.Box3();
          for (const [x,z] of water.polygon) box.expandByPoint(new THREE.Vector3(x,y,z));
          cache.set(water,box);
        }
        bounds.copy(cache.get(water));
        bounds.min.x -= originX; bounds.max.x -= originX;
        bounds.min.z -= originZ; bounds.max.z -= originZ;
        if (bounds.distanceToPoint(cameraPos) > MAX_RIVER_VISIBILITY_DISTANCE) continue;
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

function reflectsObject(object, staticMaterials) {
  if (object.isLight) return !object.isPointLight;
  if (!object.isMesh || object.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender ||
      object.onAfterRender !== THREE.Object3D.prototype.onAfterRender) return false;
  if (object.name === 'city-sky' || object.name === 'city-voxel-clouds') return true;
  const materials = Array.isArray(object.material) ? object.material : [object.material];
  if (materials.some(material => material?.userData.cityFacadeAtlas || staticMaterials.has(material))) return true;
  for (let node=object; node; node=node.parent) {
    const data=node.userData;
    if (data.building || data.buildingVolume || data.sourceComponent?.source?.component === 'building' ||
        /bridge/i.test(data.walkSurface?.kind ?? '') ||
        /^(landmark-|tianxin-|museum-|source-model|heritage-|wuyi-building-|distant-|yuelu-|xiangjiang-bridge)/i.test(node.name)) return true;
  }
  return false;
}

export function createPlanarReflection({uniforms, staticMaterials = new Set()}) {
  const mirror = new THREE.PerspectiveCamera();
  mirror.layers.set(REFLECTION_LAYER);
  let target, previousCoverage=0, skipNext=false, lastY, frame, valid=false;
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
    const mobileWelcome = Boolean(next.mobileWelcome);
    if (frame && (frame.originX!==next.originX || frame.originZ!==next.originZ || frame.quality!==next.quality || Boolean(frame.mobileWelcome)!==mobileWelcome)) release();
    frame={...next,mobileWelcome};
    enabled.value=Number(valid && frame.coverage > 0 && previousCoverage > 0.03 && lastY===frame.waterY);
    if (!resolvePlanarReflectionActive(frame.quality,{mobileWelcome:frame.mobileWelcome})) release();
  }
  function pass({renderer,scene,camera,resolution,force=false}) {
    if (!frame || !resolvePlanarReflectionActive(frame.quality,{mobileWelcome:frame.mobileWelcome})) return;
    const {quality,coverage,waterY,mobileWelcome}=frame;
    const shouldRender=force ? coverage>0 : (coverage>0 && previousCoverage>0.03);
    previousCoverage=coverage;
    if (!shouldRender) {
      enabled.value=0;
      skipNext=false;
      return;
    }
    const isMobileWelcomeScale=Boolean(mobileWelcome && !reflectionTier(quality));
    const scale=isMobileWelcomeScale ? 0.35 : (quality==='ultra' ? 0.75 : 0.5);
    const width=Math.max(1,Math.round(resolution.x*scale)), height=Math.max(1,Math.round(resolution.y*scale));
    const shouldSkipHalfRate=quality==='high' || isMobileWelcomeScale;
    if (!force && valid && lastY===waterY && target?.width===width && target.height===height) {
      if (renderer.shadowMap?.needsUpdate) {
        return;
      }
      if (shouldSkipHalfRate && skipNext) {
        skipNext=false;
        return;
      }
    }
    if (!configureMirrorCamera(camera,mirror,waterY)) { enabled.value=0; valid=false; return; }
    if (mirror.far > 700) {
      mirror.far = 700;
      mirror.updateProjectionMatrix();
    }
    target ??= new THREE.WebGLRenderTarget(width,height,{type:THREE.HalfFloatType});
    target.setSize(width,height);
    const priorTarget=renderer.getRenderTarget(), priorClear=renderer.autoClear;
    const shadow=renderer.shadowMap, autoShadow=shadow.autoUpdate, needsShadow=shadow.needsUpdate;
    const changed=[];
    valid=false;
    try {
      const stack = [scene];
      while (stack.length) {
        const object = stack.pop();
        if (!object.visible) continue;
        if (object !== scene && (object.userData?.decorativeVisual || SKIP_REFLECTION_SUBTREE_NAMES.has(object.name))) continue;
        if (reflectsObject(object, staticMaterials) && object.layers.test(camera.layers)) {
          changed.push([object, object.layers.mask]);
          object.layers.enable(REFLECTION_LAYER);
        }
        const children = object.children;
        for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
      }
      shadow.autoUpdate=shadow.needsUpdate=false;
      renderer.autoClear=true;
      renderer.setRenderTarget(target);
      renderer.render(scene,mirror);
      matrix.multiplyMatrices(mirror.projectionMatrix,mirror.matrixWorldInverse);
      texture.value=target.texture;
      uniforms.uPlanarHeight.value=waterY;
      lastY=waterY;
      valid=true;
      enabled.value=1;
      skipNext=shouldSkipHalfRate;
    } finally {
      for (const [object,mask] of changed) object.layers.mask=mask;
      shadow.autoUpdate=autoShadow;
      shadow.needsUpdate=needsShadow;
      renderer.autoClear=priorClear;
      renderer.setRenderTarget(priorTarget);
    }
  }
  return {prepare,pass,release};
}
