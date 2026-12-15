import * as THREE from 'three';
import {SCENIC_QUERY_LAYER} from './scenic-static-batches.mjs';
import {createShadowPass, withProtectedRendererClear} from './shadow-pass.mjs';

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

export function createShadowRefreshPolicy(movementMetres = 1) {
  const movementSquared = movementMetres ** 2;
  const target = new THREE.Vector3(Infinity,0,0);
  const camera = new THREE.Vector3(Infinity,0,0);
  const direction = new THREE.Vector3();
  const nextDirection = new THREE.Vector3();
  let last = -Infinity;
  return ({force,dirty,interval,now,sun,eye,castersChanged=false}) => {
    nextDirection.subVectors(sun.position,sun.target.position).normalize();
    const changed = target.distanceToSquared(sun.target.position) >= movementSquared ||
      camera.distanceToSquared(eye) >= movementSquared || nextDirection.distanceToSquared(direction) >= .002 ** 2;
    const elapsed=now-last;
    if (!shadowRefreshDue(force,dirty,interval,elapsed,target,target,changed||castersChanged)) return false;
    target.copy(sun.target.position);
    camera.copy(eye);
    direction.copy(nextDirection);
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
export function cacheSceneryShadow(renderer,sun,staticCasters,{fallbackNativePCF=false}={}) {
  const shadowMap=renderer.shadowMap, draw=shadowMap.render;
  const scenery=new THREE.Scene(), bounds=new THREE.Box3(), localBounds=new WeakMap();
  const pass=createShadowPass({fallbackNativePCF});
  let depth=null, contextVersion=0;
  function release(){
    depth?.dispose();
    depth=null;
    pass.invalidateStaticShadowCache();
  }
  function render(lights,scene,camera){
    if(!this.enabled||(!this.autoUpdate&&!this.needsUpdate)||lights.length!==1||lights[0]!==sun||
       this.type!==THREE.PCFShadowMap||typeof renderer.copyTextureToTexture!=='function'){
      return draw.call(this,lights,scene,camera);
    }
    const shadow=sun.shadow;
    if(fallbackNativePCF)return pass.render(renderer,{},{
      drawNativePCF:()=>draw.call(this,lights,scene,camera),
    });
    shadow.updateMatrices(sun);
    const frustum=shadow.getFrustum(), groups=[], versions=[];
    for(const {root,version,castShadow} of staticCasters()){
      if(!castShadow||(root.isMesh&&!root.layers.test(camera.layers)))continue;
      let visible=true;
      for(let node=root;node;node=node.parent)if(!node.visible){visible=false;break;}
      if(!visible)continue;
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
          return draw.call(this,lights,scene,camera);
        }finally{
          for(const group of groups)group.visible=true;
          renderer.setRenderTarget(target,face,mip);
        }
      }),
    });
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
