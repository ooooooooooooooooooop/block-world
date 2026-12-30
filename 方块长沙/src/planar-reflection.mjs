import * as THREE from 'three';

const REFLECTION_LAYER = 29;
const REFLECTION_LAYER_BIT = 1 << REFLECTION_LAYER;
const MAX_REFLECTION_FAR = 700;
const DEFAULT_ON_BEFORE_RENDER = THREE.Object3D.prototype.onBeforeRender;
const DEFAULT_ON_AFTER_RENDER = THREE.Object3D.prototype.onAfterRender;
const BRIDGE_RE = /bridge/i;
const REFLECTIVE_NAME_RE = /^(landmark-|tianxin-|museum-|source-model|heritage-|wuyi-building-|distant-|yuelu-|xiangjiang-bridge)/i;
export const reflectionTier = quality => quality === 'high' || quality === 'ultra';
export const resolvePlanarReflectionActive = (quality, { mobileWelcome = false } = {}) => reflectionTier(quality) || Boolean(mobileWelcome);

const _mirrorPos = new THREE.Vector3();
const _mirrorDir = new THREE.Vector3();
const _mirrorUp = new THREE.Vector3();
const _mirrorPlaneNormal = new THREE.Vector3();
const _mirrorPlane = new THREE.Plane();
const _mirrorClip = new THREE.Vector4();
const _mirrorCorner = new THREE.Vector4();

export function configureMirrorCamera(camera, mirror, waterY, maxFar = Infinity) {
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
  mirror.far = Number.isFinite(maxFar) ? Math.min(camera.far, maxFar) : camera.far;
  mirror.updateMatrixWorld(true);
  mirror.projectionMatrix.copy(camera.projectionMatrix);
  // Clamp far plane BEFORE applying the oblique near-plane clip so ultra
  // camera.far (2200m) never overwrites the oblique clip matrix afterwards.
  if (mirror.far !== camera.far && mirror.far > mirror.near) {
    const p = mirror.projectionMatrix.elements;
    const invRange = 1 / (mirror.near - mirror.far);
    p[10] = (mirror.far + mirror.near) * invRange;
    p[14] = 2 * mirror.far * mirror.near * invRange;
  }

  // Replace the near plane using the opposite clip-space corner. This leaves
  // projected XY untouched, so the clipped render still maps onto the river.
  const plane = _mirrorPlane.set(_mirrorPlaneNormal.set(0, 1, 0), -waterY - 0.025)
    .applyMatrix4(mirror.matrixWorldInverse);
  const clip = _mirrorClip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
  const inverse = mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert();
  const corner = _mirrorCorner.set(Math.sign(clip.x) || 1, Math.sign(clip.y) || 1, 1, 1)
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

function nodeMarksReflectiveSubtree(node) {
  const data = node.userData;
  if (data && (
    data.building ||
    data.buildingVolume ||
    data.sourceComponent?.source?.component === 'building' ||
    (data.walkSurface?.kind && BRIDGE_RE.test(data.walkSurface.kind))
  )) {
    return true;
  }
  return Boolean(node.name && REFLECTIVE_NAME_RE.test(node.name));
}

function meshReflectsSelf(object, staticMaterials) {
  if (object.name === 'city-sky' || object.name === 'city-voxel-clouds') return true;
  const mat = object.material;
  if (Array.isArray(mat)) {
    for (let i = 0; i < mat.length; i++) {
      const m = mat[i];
      if (m && (m.userData?.cityFacadeAtlas || staticMaterials.has(m))) return true;
    }
    return false;
  }
  return Boolean(mat && (mat.userData?.cityFacadeAtlas || staticMaterials.has(mat)));
}

export function createPlanarReflection({uniforms, staticMaterials = new Set()}) {
  const mirror = new THREE.PerspectiveCamera();
  mirror.layers.set(REFLECTION_LAYER);
  let target, previousCoverage=0, skipNext=false, lastY, frame, valid=false;
  const enabled = uniforms.uPlanarEnabled;
  const texture = uniforms.uPlanarTexture;
  const matrix = uniforms.uPlanarMatrix.value;

  // Cached reflective-mesh classification grouped by parent container so per-frame
  // passes avoid full-scene graph walks and ancestor RegExp scans. Invalidated on
  // sceneRevision changes or Three.js childadded/childremoved mutations that can
  // affect reflective objects or lights.
  let cachedScene = null;
  let cachedRevision = undefined;
  let cacheDirty = true;
  let cachedGroups = [];
  const watchedNodes = [];
  const watchedSet = new Set();
  const reflectiveContainerSet = new Set();
  const changedLayers = [];
  let changedMasks = new Int32Array(256);

  function subtreeContainsReflective(root, parentReflects) {
    const stack = [root];
    const reflStack = [parentReflects];
    while (stack.length) {
      const node = stack.pop();
      const pRefl = reflStack.pop();
      if (node.userData?.decorativeVisual || SKIP_REFLECTION_SUBTREE_NAMES.has(node.name)) continue;
      const subRefl = pRefl || nodeMarksReflectiveSubtree(node);
      if (node.isLight ? !node.isPointLight : (node.isMesh && (subRefl || meshReflectsSelf(node, staticMaterials)))) {
        return true;
      }
      const children = node.children;
      for (let i = children.length - 1; i >= 0; i--) {
        stack.push(children[i]);
        reflStack.push(subRefl);
      }
    }
    return false;
  }

  function watchNode(node, parentReflects) {
    if (watchedSet.has(node) || typeof node.addEventListener !== 'function') return;
    if (!node.isMesh || node.children.length > 0) {
      node.addEventListener('childadded', onSceneGraphMutated);
      node.addEventListener('childremoved', onSceneGraphMutated);
      watchedNodes.push(node);
      watchedSet.add(node);
      if (parentReflects) reflectiveContainerSet.add(node);
    }
  }

  function onSceneGraphMutated(event) {
    if (cacheDirty) return;
    const child = event?.child;
    if (!child) {
      cacheDirty = true;
      return;
    }
    if (child.userData?.decorativeVisual || SKIP_REFLECTION_SUBTREE_NAMES.has(child.name)) return;
    const parentReflects = reflectiveContainerSet.has(event.target);
    if (subtreeContainsReflective(child, parentReflects)) {
      cacheDirty = true;
      return;
    }
    if (event.type === 'childadded') {
      // Watch newly added non-reflective containers in case reflective meshes
      // are mounted under them later, without triggering a full-scene rebuild now.
      const stack = [child];
      const reflStack = [parentReflects];
      while (stack.length) {
        const node = stack.pop();
        const pRefl = reflStack.pop();
        if (node.userData?.decorativeVisual || SKIP_REFLECTION_SUBTREE_NAMES.has(node.name)) continue;
        const subRefl = pRefl || nodeMarksReflectiveSubtree(node);
        watchNode(node, subRefl);
        const children = node.children;
        for (let i = children.length - 1; i >= 0; i--) {
          stack.push(children[i]);
          reflStack.push(subRefl);
        }
      }
    }
  }

  function detachWatchers() {
    for (let i = 0; i < watchedNodes.length; i++) {
      const node = watchedNodes[i];
      node.removeEventListener('childadded', onSceneGraphMutated);
      node.removeEventListener('childremoved', onSceneGraphMutated);
    }
    watchedNodes.length = 0;
    watchedSet.clear();
    reflectiveContainerSet.clear();
  }

  function invalidate() {
    detachWatchers();
    cachedGroups = [];
    cachedScene = null;
    cachedRevision = undefined;
    cacheDirty = true;
  }

  function rebuildCache(scene, sceneRevision) {
    detachWatchers();
    const groupMap = new Map();
    const nodeStack = [scene];
    const reflectStack = [false];
    while (nodeStack.length) {
      const object = nodeStack.pop();
      const parentReflects = reflectStack.pop();
      if (object !== scene && (object.userData?.decorativeVisual || SKIP_REFLECTION_SUBTREE_NAMES.has(object.name))) {
        continue;
      }
      const subtreeReflects = parentReflects || nodeMarksReflectiveSubtree(object);
      watchNode(object, subtreeReflects);
      const isCandidate = object.isLight
        ? !object.isPointLight
        : (object.isMesh && (subtreeReflects || meshReflectsSelf(object, staticMaterials)));
      if (isCandidate) {
        const parent = object.parent;
        let bucket = groupMap.get(parent);
        if (!bucket) {
          const ancestors = [];
          for (let p = parent; p && p !== scene; p = p.parent) ancestors.push(p);
          bucket = { ancestors, items: [], layers: [] };
          groupMap.set(parent, bucket);
        }
        bucket.items.push(object);
        bucket.layers.push(object.layers);
      }
      const children = object.children;
      for (let i = children.length - 1; i >= 0; i--) {
        nodeStack.push(children[i]);
        reflectStack.push(subtreeReflects);
      }
    }
    cachedGroups = [...groupMap.values()];
    cachedScene = scene;
    cachedRevision = sceneRevision;
    cacheDirty = false;
  }

  function release() {
    invalidate();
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
    const {quality,coverage,waterY,mobileWelcome,sceneRevision}=frame;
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
    if (!configureMirrorCamera(camera,mirror,waterY,MAX_REFLECTION_FAR)) { enabled.value=0; valid=false; return; }
    target ??= new THREE.WebGLRenderTarget(width,height,{type:THREE.HalfFloatType});
    target.setSize(width,height);
    const priorTarget=renderer.getRenderTarget(), priorClear=renderer.autoClear;
    const shadow=renderer.shadowMap, autoShadow=shadow.autoUpdate, needsShadow=shadow.needsUpdate;
    let changedCount = 0;
    valid=false;
    try {
      if (cacheDirty || cachedScene !== scene || (sceneRevision !== undefined && sceneRevision !== cachedRevision)) {
        rebuildCache(scene, sceneRevision);
      }
      if (scene.visible) {
        const cameraMask = camera.layers.mask;
        for (let g = 0, gLen = cachedGroups.length; g < gLen; g++) {
          const group = cachedGroups[g];
          const ancestors = group.ancestors;
          let ancestorsVisible = true;
          for (let a = 0, aLen = ancestors.length; a < aLen; a++) {
            if (!ancestors[a].visible) { ancestorsVisible = false; break; }
          }
          if (!ancestorsVisible) continue;
          const items = group.items;
          const layersList = group.layers;
          for (let i = 0, iLen = items.length; i < iLen; i++) {
            const object = items[i];
            if (!object.visible) continue;
            if (object.isMesh && (object.onBeforeRender !== DEFAULT_ON_BEFORE_RENDER || object.onAfterRender !== DEFAULT_ON_AFTER_RENDER)) {
              continue;
            }
            const layers = layersList[i];
            const mask = layers.mask;
            if ((mask & cameraMask) !== 0) {
              if (changedCount >= changedMasks.length) {
                const nextMasks = new Int32Array(changedMasks.length * 2);
                nextMasks.set(changedMasks);
                changedMasks = nextMasks;
              }
              changedLayers[changedCount] = layers;
              changedMasks[changedCount] = mask;
              changedCount++;
              layers.mask = mask | REFLECTION_LAYER_BIT;
            }
          }
        }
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
      for (let i = 0; i < changedCount; i++) {
        changedLayers[i].mask = changedMasks[i];
        changedLayers[i] = null;
      }
      shadow.autoUpdate=autoShadow;
      shadow.needsUpdate=needsShadow;
      renderer.autoClear=priorClear;
      renderer.setRenderTarget(priorTarget);
    }
  }
  return {prepare,pass,release,invalidate};
}
