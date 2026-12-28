import * as THREE from 'three';
import {computePercentile} from './frame-metrics.mjs';
import {SCENIC_QUERY_LAYER} from './scenic-static-batches.mjs';
import {createShadowPass, withProtectedRendererClear} from './shadow-pass.mjs';

const MIB = 1024 ** 2;

export function detectMobileRenderProfile({isMobileUA, isAppleMobile, coarsePointer, maxTouchPoints, shortSidePx, deviceMemoryGb, hardwareConcurrency} = {}) {
  const hasTouch = maxTouchPoints > 0;
  const compact = shortSidePx > 0 && shortSidePx <= 1024;
  const mobile = Boolean(isMobileUA ||
    (coarsePointer && maxTouchPoints !== 0 && (compact || !shortSidePx)) ||
    (coarsePointer == null && hasTouch && shortSidePx > 0 && shortSidePx <= 600));
  if (!mobile) return {mobile, quality: 'high'};

  // Privacy-restricted Android browsers omit deviceMemory. Non-Apple phones with
  // <=4 logical cores stay on the weak safety tier (Apple mobile omits hardwareConcurrency
  // or reports 4 on capable iPhones). Modern Android phones (>4 cores) with a
  // mobile UA start sharp (antialias on, DPR capped at 1.5) instead of being
  // misclassified as 4 GB weak devices; explicit RAM and Safari keep legacy caps.
  const lowCoreCount = !isAppleMobile && Number.isFinite(hardwareConcurrency) && hardwareConcurrency > 0 && hardwareConcurrency <= 4;
  const modernUnknownMemoryAndroid = !isAppleMobile && isMobileUA === true &&
    Number.isFinite(hardwareConcurrency) && hardwareConcurrency > 4;
  const weak = Number.isFinite(deviceMemoryGb)
    ? deviceMemoryGb <= 4
    : (lowCoreCount || (!isAppleMobile && !modernUnknownMemoryAndroid));
  const maxDpr = weak ? 1 : (modernUnknownMemoryAndroid ? 1.5 : 2.0);
  return {
    mobile, weak, quality: 'low', antialias: !weak,
    maxDpr, maxPixels: weak ? 900_000 : 1_850_000, maxChunks: weak ? 9 : 12,
    geometryHighBytes: (weak ? 64 : 80) * MIB,
    geometryLowBytes: (weak ? 48 : 64) * MIB,
    textureHighBytes: 48 * MIB,
    textureLowBytes: 36 * MIB,
  };
}

/** Lower DPR floor for dynamic resolution: 0.9 on weak phones, 0.95 on normal phones. */
export function resolveMobileMinDpr(profile) {
  return profile?.weak ? 0.9 : 0.95;
}

/** One governor per world. Byte estimates must count uniquely owned allocations once. */
export function createMobileMemoryGovernor(profile) {
  if (!profile?.mobile) throw new TypeError('A mobile render profile is required');

  const dprTiers = profile.weak ? [1, 1, .9] : [2.0, 1.5, 1.25];
  let tier = 0;
  let frameSamples = [];
  let sampleMs = 0;
  let stableMs = 0;
  let stableWindowMs = 0;
  let geometryPressure = false;
  let texturePressure = false;
  let stopPrefetch = false;
  let criticalMemory = false;

  const getSnapshot = () => ({
    tier, maxDpr: Math.min(profile.maxDpr, dprTiers[profile.weak && !criticalMemory ? 0 : tier]), stopPrefetch,
  });

  /**
   * Chunks have key, visible, distance, lastUsed and byte estimates.
   * Reclaimable entries are far displays and cold pools ordered by the caller.
   * Fixed bytes cover remaining allocations, including pending decode/upload estimates.
   * Apply releaseKeys before evictKeys, then resample actual ownership.
   */
  function planEviction({chunks = [], reclaimable = [], fixedBytes = {}, pinnedKeys = new Set()} = {}) {
    const remaining = {chunks: chunks.length, geometryBytes: 0, textureBytes: 0};
    const countBytes = ({geometryBytes = 0, textureBytes = 0}, sign) => {
      remaining.geometryBytes += sign * geometryBytes;
      remaining.textureBytes += sign * textureBytes;
    };
    countBytes(fixedBytes, 1);
    for (const resource of reclaimable) countBytes(resource, 1);
    for (const chunk of chunks) countBytes(chunk, 1);

    geometryPressure = remaining.geometryBytes > (geometryPressure ? profile.geometryLowBytes : profile.geometryHighBytes);
    texturePressure = remaining.textureBytes > (texturePressure ? profile.textureLowBytes : profile.textureHighBytes);
    const geometryTarget = geometryPressure ? profile.geometryLowBytes : profile.geometryHighBytes;
    const textureTarget = texturePressure ? profile.textureLowBytes : profile.textureHighBytes;
    const overTarget = () => remaining.chunks > profile.maxChunks ||
      remaining.geometryBytes > geometryTarget || remaining.textureBytes > textureTarget;
    const helps = resource => (remaining.geometryBytes > geometryTarget && resource.geometryBytes > 0) ||
      (remaining.textureBytes > textureTarget && resource.textureBytes > 0);

    stopPrefetch = overTarget();
    const releaseKeys = [], evictKeys = [];
    if (stopPrefetch) {
      stableWindowMs = stableMs = 0;
      for (const resource of reclaimable) {
        if (!pinnedKeys.has(resource.key) && helps(resource)) {
          releaseKeys.push(resource.key);
          countBytes(resource, -1);
        }
      }
      const candidates = overTarget() ? chunks.filter(chunk => !pinnedKeys.has(chunk.key)).sort((a, b) =>
        Number(Boolean(a.visible)) - Number(Boolean(b.visible)) ||
        (b.distance ?? 0) - (a.distance ?? 0) || (a.lastUsed ?? 0) - (b.lastUsed ?? 0)) : [];
      for (const chunk of candidates) {
        if (!overTarget()) break;
        if (remaining.chunks <= profile.maxChunks && !helps(chunk)) continue;
        evictKeys.push(chunk.key);
        remaining.chunks--;
        countBytes(chunk, -1);
      }
    }
    criticalMemory = remaining.geometryBytes > profile.geometryHighBytes || remaining.textureBytes > profile.textureHighBytes;
    return {stopPrefetch, releaseKeys, evictKeys, remaining, blocked: overTarget()};
  }

  // Feed active frame intervals only. A paused/hidden frame clears the timing window.
  function sampleFrame(intervalMs, {active = true} = {}) {
    if (!active || !Number.isFinite(intervalMs) || intervalMs <= 0) {
      frameSamples = [];
      sampleMs = stableWindowMs = stableMs = 0;
      return getSnapshot();
    }

    frameSamples.push(intervalMs);
    sampleMs += intervalMs;
    if (!stopPrefetch) stableWindowMs += intervalMs;
    if (sampleMs < 3_000) return getSnapshot();

    const p95 = computePercentile(frameSamples, 95);
    if (p95 > 50) {
      tier = Math.min(tier + 1, dprTiers.length - 1);
      stableMs = 0;
    } else {
      stableMs += stableWindowMs;
      if (stableMs >= 30_000) {
        tier = Math.max(tier - 1, 0);
        stableMs = 0;
      }
    }
    frameSamples = [];
    sampleMs = stableWindowMs = 0;
    return getSnapshot();
  }

  return {planEviction, sampleFrame, getSnapshot};
}

export function chunkCacheLimit(explicit, mobile) {
  return THREE.MathUtils.clamp(Number(explicit) || (mobile ? 12 : 16), 9, 64);
}

export function chunkGeometryBytes(root,occluders) {
  const buffers=new Set(),geometries=new Set();
  const add=attribute=>{
    const buffer=(attribute?.data?.array??attribute?.array)?.buffer;
    if(buffer)buffers.add(buffer);
  };
  const visit=mesh=>{
    add(mesh.instanceMatrix);add(mesh.instanceColor);
    const {geometry}=mesh;
    if(!geometry||geometries.has(geometry))return;
    geometries.add(geometry);
    add(geometry.index);
    for(const attribute of Object.values(geometry.attributes))add(attribute);
  };
  root.traverse(visit);
  for(const {mesh} of occluders)visit(mesh);
  let bytes=0;
  for(const buffer of buffers)bytes+=buffer.byteLength;
  return bytes;
}

export function shadowRefreshDue(force,dirty,interval,elapsed,target,lastTarget,castersChanged) {
  return force || dirty || interval === 0 || (elapsed >= interval && (castersChanged || !target.equals(lastTarget)));
}

export function createShadowRefreshPolicy(movementMetres = 1, {throttleDirty = false} = {}) {
  const movementSquared = movementMetres ** 2;
  const target = new THREE.Vector3(Infinity,0,0);
  const camera = new THREE.Vector3(Infinity,0,0);
  const direction = new THREE.Vector3();
  const nextDirection = new THREE.Vector3();
  let width;
  let last = -Infinity;
  return ({force,dirty,interval,now,sun,eye,castersChanged=false}) => {
    nextDirection.subVectors(sun.position,sun.target.position).normalize();
    const projectionWidth = sun.shadow?.camera?.right;
    const changed = target.distanceToSquared(sun.target.position) >= movementSquared ||
      camera.distanceToSquared(eye) >= movementSquared || nextDirection.distanceToSquared(direction) >= .002 ** 2 ||
      projectionWidth !== width;
    const elapsed=now-last;
    if (throttleDirty && !force && elapsed < interval) return false;
    if (!shadowRefreshDue(force,dirty,interval,elapsed,target,target,changed||castersChanged)) return false;
    target.copy(sun.target.position);
    camera.copy(eye);
    direction.copy(nextDirection);
    width = projectionWidth;
    last = now;
    return true;
  };
}

export function indoorRetailVisible({volume,minY,maxY,portals},player,eye,contains,canSeePortal) {
  const inside = point => point.y >= minY && point.y < maxY &&
    contains(point.x,point.z,volume.polygon) && !volume.holes?.some(hole=>contains(point.x,point.z,hole));
  return inside(player) || inside(eye) || portals.some(portal=>canSeePortal(eye,portal));
}

export function createRetailPortalSight() {
  const origin = new THREE.Vector3(), endpoint = new THREE.Vector3(), direction = new THREE.Vector3();
  const ray = new THREE.Raycaster();
  ray.layers.enable(SCENIC_QUERY_LAYER);
  return (eye,portal,offsetX,offsetZ,occluders) => {
    origin.set(eye.x-offsetX,eye.y,eye.z-offsetZ);
    endpoint.set(portal.x-offsetX,portal.y,portal.z-offsetZ);
    direction.subVectors(endpoint,origin);
    const distance = direction.length();
    if (distance > 32) return false;
    if (distance <= .1) return true;
    ray.set(origin,direction.divideScalar(distance));
    ray.near = .05;
    ray.far = distance - .05;
    return ray.intersectObjects(occluders(),false).length === 0;
  };
}

/** Retain the depth of streamed scenery between actor-only PCF updates. */
export function cacheSceneryShadow(renderer,sun,staticCasters,{
  fallbackNativePCF=false, farLights=[], staticPages=staticCasters,
}={}) {
  const shadowMap=renderer.shadowMap, draw=shadowMap.render;
  const scenery=new THREE.Scene(), bounds=new THREE.Box3(), localBounds=new WeakMap();
  const pass=createShadowPass({fallbackNativePCF});
  let depth=null, contextVersion=0;
  function release(){
    depth?.dispose();
    depth=null;
    pass.invalidateStaticShadowCache();
  }
  const visibleRoot = root => {
    for(let node=root;node;node=node.parent)if(!node.visible)return false;
    return true;
  };
  function renderNear(lights,scene,camera){
    const shadow=sun.shadow;
    if(fallbackNativePCF||this.type!==THREE.PCFShadowMap||typeof renderer.copyTextureToTexture!=='function'){
      return draw.call(this,lights,scene,camera);
    }
    shadow.updateMatrices(sun);
    const frustum=shadow.getFrustum(), groups=[], versions=[];
    for(const {root,version,castShadow} of staticCasters()){
      if(!castShadow||(root.isMesh&&!root.layers.test(camera.layers)))continue;
      if(!visibleRoot(root))continue;
      let local=localBounds.get(root);
      if(!local){
        // Page meshes are direct children and immutable relative to the page.
        local=new THREE.Box3();
        for(const mesh of root.isMesh?[root]:root.children){
          if(!mesh.castShadow)continue;
          const source=mesh.isInstancedMesh?mesh:mesh.geometry;
          if(!source.boundingBox)source.computeBoundingBox();
          bounds.copy(source.boundingBox);
          if(mesh!==root)bounds.applyMatrix4(mesh.matrix);
          local.union(bounds);
        }
        localBounds.set(root,local);
      }
      if(local.isEmpty()||!frustum.intersectsBox(bounds.copy(local).applyMatrix4(root.matrixWorld)))continue;
      groups.push(root);
      versions.push(version);
    }
    const state={
      sunMatrixKey:shadow.matrix.elements.join(','),
      viewportKey:`${shadow.mapSize.x}x${shadow.mapSize.y}`,
      staticPageVersion:versions.join(','),
      layerMask:`${camera.layers.mask}:${shadow.camera.layers.mask}`,
      contextVersion,
    };
    return pass.render(renderer,state,{
      drawStaticDepth:()=>{
        const combined=shadow.map;
        const target=renderer.getRenderTarget();
        const face=renderer.getActiveCubeFace();
        const mip=renderer.getActiveMipmapLevel();
        scenery.children=groups;
        shadow.map=depth;
        try{
          draw.call(this,lights,scenery,camera);
        }finally{
          depth=shadow.map;
          shadow.map=combined;
          scenery.children=[];
          renderer.setRenderTarget(target,face,mip);
        }
      },
      drawDynamicNear:()=>withProtectedRendererClear(renderer,()=>{
        // Seed the attachment after Three's clear, before drawing live casters.
        const clear=renderer.clear;
        const target=renderer.getRenderTarget();
        const face=renderer.getActiveCubeFace();
        const mip=renderer.getActiveMipmapLevel();
        renderer.clear=function(...args){
          clear.apply(this,args);
          const attachment=this.getRenderTarget();
          if(attachment===shadow.map){
            this.copyTextureToTexture(depth.depthTexture,attachment.depthTexture);
            this.setRenderTarget(null);
            this.setRenderTarget(attachment);
          }
        };
        try{
          for(const group of groups)group.visible=false;
          this.needsUpdate=true;
          shadow.needsUpdate=true;
          return draw.call(this,lights,scene,camera);
        }finally{
          for(const group of groups)group.visible=true;
          renderer.setRenderTarget(target,face,mip);
        }
      }),
    });
  }
  function render(lights,scene,camera){
    if(!this.enabled||(!this.autoUpdate&&!this.needsUpdate)||!lights.length){
      return draw.call(this,lights,scene,camera);
    }
    const far=lights.filter(light=>farLights.includes(light));
    const other=far.length ? lights.filter(light=>!farLights.includes(light)) : lights;
    const due=light=>light.shadow?.autoUpdate||light.shadow?.needsUpdate;
    const pendingFar=far.filter(due);
    if(other.length===1&&other[0]===sun&&due(sun))renderNear.call(this,other,scene,camera);
    else if(other.some(due))draw.call(this,other,scene,camera);
    if(pendingFar.length){
      const target=renderer.getRenderTarget(),face=renderer.getActiveCubeFace(),mip=renderer.getActiveMipmapLevel();
      scenery.children=Array.from(staticPages()).filter(({root,castShadow})=>castShadow&&visibleRoot(root)).map(({root})=>root);
      try{
        this.needsUpdate=true;
        draw.call(this,pendingFar,scenery,camera);
      }finally{
        scenery.children=[];
        renderer.setRenderTarget(target,face,mip);
      }
    }
    this.needsUpdate=false;
  }
  if(typeof draw==='function')shadowMap.render=render;
  return {
    release,
    contextRestored(){contextVersion++;release();},
    dispose(){
      if(shadowMap.render===render)shadowMap.render=draw;
      release();
    },
  };
}
