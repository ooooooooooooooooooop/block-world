import * as THREE from 'three';
import {SCENIC_QUERY_LAYER} from './scenic-static-batches.mjs';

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
export function cacheSceneryShadow(renderer,sun,entries) {
  const shadowMap=renderer.shadowMap, draw=shadowMap.render;
  const scenery=new THREE.Scene(), transform=new THREE.Matrix4();
  let depth=null,dirty=true,layerMask;
  function release(){
    depth?.dispose();
    depth=null;
    dirty=true;
  }
  if(typeof draw==='function')shadowMap.render=function(lights,scene,camera){
    if(!this.enabled||(!this.autoUpdate&&!this.needsUpdate)||lights.length!==1||lights[0]!==sun||
       this.type!==THREE.PCFShadowMap)return draw.call(this,lights,scene,camera);
    const shadow=sun.shadow;
    shadow.updateMatrices(sun);
    const groups=Array.from(entries.values(),e=>e.group).filter(g=>g.visible);
    if(dirty||!depth||!transform.equals(shadow.matrix)||layerMask!==camera.layers.mask){
      const combined=shadow.map;
      scenery.children=groups;
      shadow.map=depth;
      try{
        draw.call(this,lights,scenery,camera);
        depth=shadow.map;
        transform.copy(shadow.matrix);
        layerMask=camera.layers.mask;
        dirty=false;
      }finally{
        scenery.children=[];
        shadow.map=combined;
      }
    }
    // Three clears immediately before drawing casters. Seed that same depth
    // attachment with the static pass, then let Three draw every moving caster.
    const clear=renderer.clear;
    renderer.clear=function(...args){
      clear.apply(this,args);
      const target=this.getRenderTarget();
      if(target===shadow.map){
        this.copyTextureToTexture(depth.depthTexture,target.depthTexture);
        this.setRenderTarget(null);
        this.setRenderTarget(target);
      }
    };
    try{
      for(const group of groups)group.visible=false;
      this.needsUpdate=true;
      draw.call(this,lights,scene,camera);
    }finally{
      for(const group of groups)group.visible=true;
      renderer.clear=clear;
    }
  };
  return {invalidate(){dirty=true;},release};
}
