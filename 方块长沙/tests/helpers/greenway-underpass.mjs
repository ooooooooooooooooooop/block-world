import * as THREE from 'three';
import {prepareRoadSection,roadBandGeometry,roadBridgeSection,closeRoadDeckGeometry} from '../../src/road-sections.mjs';
import {createPlanarIndex,furnitureBounds} from '../../src/planar-index.mjs';
import {createWalkSurfaceIndex,walkSolid,walkSurface} from '../../src/walk-spaces.mjs';
import {ACTOR_BODY} from '../../src/actor-motion.mjs';
import {sampleTerrain,segmentHitsFurniture} from '../../src/world.mjs';

export const yanghuRecovered=new Set([18542,18543,18544,18545,18546,18547]);
export const xiangjiangParkRecovered=new Set([7847,7848,7849]);
export const malanshanParkRecovered=new Set(Array.from({length:22},(_,i)=>15264+i));
export const urbanR177Recovered=new Set([[1753,1776],[1817,1840],[4238,4247],[7856,7867],[9279,9288],[12288,12294],[12299,12303],[17906,17923],[17950,17967],[18400,18416]]
  .flatMap(([first,last])=>Array.from({length:last-first+1},(_,i)=>first+i)));

export const urbanR179Recovered=new Set([
  9307,9308,9309,9310,9311,9312,
  15353,15354,15355,15356,
  17996,17997,17998,17999,18000
]);

export const urbanR180Recovered=new Set([16034,16035,16036]);
export const urbanR181Recovered=new Set(Array.from({length:18},(_,i)=>17978+i));
export const urbanR182Recovered=new Set(Array.from({length:16},(_,i)=>3238+i));
export const urbanR184Recovered=new Set([15568,15581,15582,15583]);
export const recoveredAfterR178=i=>urbanR179Recovered.has(i)||urbanR180Recovered.has(i)||urbanR181Recovered.has(i)||urbanR182Recovered.has(i)||urbanR184Recovered.has(i);

export function sweepUrbanUnderpasses(t,raw,uppers,lowers,constraints){
  const upperIds=new Set(uppers.map(String));
  const entry=greenwayUnderpassFixture(t,raw,new Set([...upperIds,...lowers.map(String)]));
  // The lower ribbon supports the actor. Only upper deck solids obstruct it.
  entry.furniture=entry.furniture.filter(o=>upperIds.has(o.spaceId));
  for(const id of upperIds){
    if(!entry.furniture.some(solid=>solid.spaceId===id))throw new Error('Missing upper deck solid: '+id);
  }
  entry.furnitureIndex=createPlanarIndex(entry.furniture,furnitureBounds);
  return lowers.map(lower=>{
    const road=entry.roads.find(r=>r.id===String(lower));
    const stations=constraints.filter(r=>r.lower===lower).map(r=>r.lowerStation);
    let total=0,blocked=0;
    const lo=Math.min(...stations)-8,hi=Math.max(...stations)+8;
    for(let i=1;i<road.points.length;i++){
      if(road.stations[i]<lo||road.stations[i-1]>hi)continue;
      for(const band of road.crossSection.bands.filter(b=>['walkway','carriageway'].includes(b.role))){
        for(let j=0;j<=10;j++){
          const offset=band.min+(band.max-band.min)*j/10;
          const point=index=>{
            const p=road.points[index],f=road.frames[index];
            const x=p.x+f[0]*offset,z=p.z+f[1]*offset;
            return {x,y:(road.groundConforming?sampleTerrain(entry,x,z):p.y)+band.y,z};
          };
          const a=point(i-1),b=point(i),dx=b.x-a.x,dz=b.z-a.z;
          const lengthSquared=dx*dx+dz*dz;
          if(lengthSquared<1e-12)continue;
          const floor=(x,z)=>{
            if(road.groundConforming)return sampleTerrain(entry,x,z)+band.y;
            const fraction=Math.max(0,Math.min(1,((x-a.x)*dx+(z-a.z)*dz)/lengthSquared));
            return a.y+(b.y-a.y)*fraction;
          };
          for(const [from,to] of [[a,b],[b,a]]){
            blocked+=Number(segmentHitsFurniture(entry,from,to,floor,ACTOR_BODY));
            total++;
          }
        }
      }
    }
    return {lower,total,blocked};
  });
}

export function groundRampConformance(raw, spansByWay, terrainChunk){
  const entry = {...raw,originX:raw.ix*1024,originZ:raw.iz*1024};
  const result = {vertices:0,maxDeviation:0,floating:0,buried:0,segmentModes:0};
  for (const road of raw.roads) {
    const spans = spansByWay[road.id];
    if (!spans) continue;
    for (const [i,[x,y,z]] of road.points.entries()) {
      const station = road.stations[i];
      // Stations are rounded to millimetres in the exported ribbon.
      if (road.elevationMode === 'ground') {
        const ix = Math.floor(x/1024), iz = Math.floor(z/1024);
        const owner = ix === raw.ix && iz === raw.iz ? entry :
          {...terrainChunk(`${ix}_${iz}`),originX:ix*1024,originZ:iz*1024};
        const terrain = sampleTerrain(owner,x,z);
        if (!Number.isFinite(terrain)) throw new Error(`Missing terrain at ${x}, ${z}`);
        const deviation = y-terrain;
        result.vertices++;
        result.maxDeviation = Math.max(result.maxDeviation,Math.abs(deviation));
        result.floating += Number(deviation>.015);
        result.buried += Number(deviation<-.015);
      }
      if (i === 0) continue;
      const start = road.stations[i-1];
      if (station-start <= .001) continue;
      const raised = spans.some(([a,b])=>start>=a-.001 && station<=b+.001);
      const overlaps = spans.some(([a,b])=>Math.min(b,station)-Math.max(a,start)>.001);
      if ((raised ? 'elevated' : 'ground') !== road.elevationMode || overlaps !== raised) {
        result.segmentModes++;
      }
    }
  }
  return result;
}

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
