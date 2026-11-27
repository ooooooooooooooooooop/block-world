import * as THREE from 'three';
import {prepareRoadSection,roadBandGeometry,roadBridgeSection,closeRoadDeckGeometry} from '../../src/road-sections.mjs';
import {createPlanarIndex,furnitureBounds} from '../../src/planar-index.mjs';
import {createWalkSurfaceIndex,walkSolid,walkSurface} from '../../src/walk-spaces.mjs';

export const yanghuRecovered=new Set([18542,18543,18544,18545,18546,18547]);
export const xiangjiangParkRecovered=new Set([7847,7848,7849]);
export const malanshanParkRecovered=new Set(Array.from({length:22},(_,i)=>15264+i));

export function greenwayUnderpassFixture(t,raw,ids){
  const e={...raw,originX:raw.ix*1024,originZ:raw.iz*1024,group:new THREE.Group()};
  e.group.position.set(e.originX,0,e.originZ);
  e.roads=raw.roads.filter(r=>ids.has(r.id)).map(r=>prepareRoadSection({...r,
    groundConforming:r.elevationMode==='ground',points:r.points.map(([x,y,z])=>({x,y,z}))},e));
  const material=new THREE.MeshBasicMaterial();
  for(const road of e.roads)for(const band of road.crossSection.bands){
    const section=roadBridgeSection(road,band);
    if(!section)continue;
    const mesh=new THREE.Mesh(closeRoadDeckGeometry(roadBandGeometry(road,band,e),e,section.depth),material);
    walkSurface(mesh,{id:road.id});
    walkSolid(mesh,{id:road.id,mode:'profiled-solid',walkableCap:true,footContactSkin:.025});
    e.group.add(mesh);
  }
  e.walkSurfaceIndex=createWalkSurfaceIndex(e.group);
  e.furniture=e.walkSurfaceIndex.obstacles;
  e.furnitureIndex=createPlanarIndex(e.furniture,furnitureBounds);
  t.after(()=>{e.walkSurfaceIndex.dispose();e.group.traverse(o=>o.geometry?.dispose());material.dispose();});
  return e;
}
