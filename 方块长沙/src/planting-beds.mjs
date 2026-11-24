import {Group,Mesh,ExtrudeGeometry} from 'three';
import {regionShape,surfaceRing} from './surface-openings.mjs';
import {terrainFootprintRange} from './city-surfaces.mjs';
import {boxSurfaceUV} from './pixel-surfaces.mjs';
import {walkSolid} from './walk-spaces.mjs';

// Metres. Site records supply outlines and evidence; profiles describe the
// reusable components, independent of the owning building and its elevation.
export const PLANTING_PROFILES=Object.freeze({
 raisedLinear:Object.freeze({id:'raised-linear',baseHeight:.34,coverHeight:.42}),
 contour:Object.freeze({id:'contour-cover',baseHeight:0,coverHeight:.2}),
 ground:Object.freeze({id:'low-planted-bed',baseHeight:0,coverHeight:.55,embed:.025})
});
export function rectangularPlantingRegion({x,z,width,depth,yaw=0}){
 if(![x,z,width,depth,yaw].every(Number.isFinite)||width<=0||depth<=0)throw new RangeError('Invalid planting rectangle');
 const c=Math.cos(yaw),s=Math.sin(yaw);
 return{polygon:[[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,b])=>[x+c*a*width/2+s*b*depth/2,z-s*a*width/2+c*b*depth/2]),holes:[]};
}
export function createPlantingBed({id,region,coverRegion=region,entry,support,profile,materials,source}){
 if(!id||!source||!profile?.id||![profile.baseHeight,profile.coverHeight,profile.embed??0].every(Number.isFinite)||profile.baseHeight<0||profile.coverHeight<=0||(profile.embed??0)<0)throw new RangeError('Invalid planting bed definition');
 const clean=r=>({polygon:surfaceRing(r.polygon),holes:(r.holes??[]).map(surfaceRing)}),footprint=clean(region),cover=clean(coverRegion);
 if(![entry?.originX,entry?.originZ].every(Number.isFinite))throw new RangeError('Invalid planting owner');
 let datum;
 if(support?.kind==='level'&&Number.isFinite(support.y)&&support.id)datum={minY:support.y,maxY:support.y,samples:0};
 else if(support?.kind==='terrain')datum=terrainFootprintRange(footprint,entry,support.heightAt);
 else throw new RangeError('Invalid planting support');
 const bottomY=datum.minY-(support.kind==='terrain'?(profile.embed??0):0),mountY=datum.maxY,baseTopY=mountY+profile.baseHeight,topY=baseTopY+profile.coverHeight;
 const group=new Group();group.name=id;
 const component=(role,shape,lo,hi)=>{
  if(hi<=lo)return;
  const material=materials[role];if(!material)throw new TypeError('Missing planting material: '+role);
  const geometry=new ExtrudeGeometry(regionShape(shape,entry),{depth:hi-lo,bevelEnabled:false,steps:1,curveSegments:1}).rotateX(-Math.PI/2);boxSurfaceUV(geometry,material.map?.userData.repeatMetres??8);
  const mesh=walkSolid(new Mesh(geometry,material),{id:id+':'+role,kind:'planting-bed',bedId:id,component:role,source});mesh.name=id+':'+role;mesh.position.y=lo;mesh.castShadow=mesh.receiveShadow=true;group.add(mesh);
 };
 if(profile.baseHeight>0)component('base',footprint,bottomY,baseTopY);
 component('cover',cover,profile.baseHeight>0?baseTopY:bottomY,topY);
 const frame={id,profile:profile.id,polygon:footprint.polygon,holes:footprint.holes,cover,source,support:{kind:support.kind,id:support.id??null,...datum},bottomY,mountY,baseTopY,topY};
 group.userData.plantingBed=frame;(entry.plantingBeds??=[]).push(frame);
 return{group,frame};
}
