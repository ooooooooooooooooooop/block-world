import * as THREE from 'three';
import {terrainEdgeCuts} from './city-surfaces.mjs';

// Source-wide model, never a per-chunk terrain offset. OSM defines the extent;
// the producer records the estimate and vertical datum alongside every model.
export function waterHeightAt(water,x,z){
 const surface=water.surface;
 if(surface?.mode==='level'&&Number.isFinite(surface.level))return surface.level;
 if(surface?.mode!=='flow-profile'||!Array.isArray(surface.points)||surface.points.length<2)throw new TypeError('Water body has no valid source-wide surface: '+water.sourceKey);
 let distance=Infinity,height;
 for(let i=1;i<surface.points.length;i++){
  const a=surface.points[i-1],b=surface.points[i],dx=b[0]-a[0],dz=b[2]-a[2];
  const t=Math.max(0,Math.min(1,((x-a[0])*dx+(z-a[2])*dz)/(dx*dx+dz*dz||1))),d=(x-a[0]-dx*t)**2+(z-a[2]-dz*t)**2;
  if(d<distance){distance=d;height=a[1]+(b[1]-a[1])*t;}
 }
 if(!Number.isFinite(height))throw new TypeError('Water profile contains invalid heights: '+water.sourceKey);
 return height;
}

export function* applyWaterSurfaceSteps(geometry,water,entry,{sliced=true,verticesPerYield=128}={}){
 const p=geometry.attributes.position;
 for(let i=0;i<p.count;i++){
  p.setY(i,waterHeightAt(water,p.getX(i)+entry.originX,p.getZ(i)+entry.originZ));
  if(sliced&&(i+1)%verticesPerYield===0)yield;
 }
 p.needsUpdate=true;geometry.computeVertexNormals();return geometry;
}

export function applyWaterSurface(geometry,water,entry){
 return applyWaterSurfaceSteps(geometry,water,entry,{sliced:false}).next().value;
}

// Only the original outer/inner bank lines are exported. Tile cuts and river
// junctions never become invented embankments. Match the ground triangles.
// The producer shapes the shared terrain to the bank model, so this face only
// spans the remaining revetment (about 1 m for standing water, a few metres for
// rivers) between the terrain edge and the water surface.
export function* waterShoreGeometrySteps(water,entry,sampleGround,{sliced=true,segmentsPerYield=48}={}){
 const positions=[];
 let segs=0;
 for(const line of water.shoreLines??[])for(let i=1;i<line.length;i++){
  const a=line[i-1],b=line[i],dx=b[0]-a[0],dz=b[1]-a[1],cuts=terrainEdgeCuts(a,b,entry);
  const at=t=>{const x=a[0]+dx*t,z=a[1]+dz*t,bottom=waterHeightAt(water,x,z),top=Math.max(sampleGround(entry,x,z),bottom);return{x:x-entry.originX,z:z-entry.originZ,top,bottom};};
  for(let n=1;n<cuts.length;n++){
   if(cuts[n]-cuts[n-1]<1e-9)continue;
   const p=at(cuts[n-1]),q=at(cuts[n]);
   if(p.top<=p.bottom+1e-4&&q.top<=q.bottom+1e-4)continue;
   positions.push(p.x,p.top,p.z,p.x,p.bottom,p.z,q.x,q.top,q.z,q.x,q.top,q.z,p.x,p.bottom,p.z,q.x,q.bottom,q.z);
  }
  if(sliced&&++segs>=segmentsPerYield){segs=0;yield;}
 }
 const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.computeVertexNormals();return geometry;
}

export function waterShoreGeometry(water,entry,sampleGround){
 return waterShoreGeometrySteps(water,entry,sampleGround,{sliced:false}).next().value;
}
