import {surfaceRing,regionContains} from './surface-openings.mjs';
import {regionClearance} from './space-boundaries.mjs';
import {isOrangeSouthTip} from './orange-south-tip.mjs';
import {isOrangeMidNorth} from './orange-mid-north.mjs';
import {isOrangeTipLocality} from './orange-tip-locality.mjs';

// Grading is a derived surface, separate from the immutable DEM and from a
// source feature's road/area classification. Heights remain world metres.
export function gradingTargetHeight(field,x,z){const p=field.targetPlane;return field.targetY+(p?(x-p.origin[0])*p.gradient[0]+(z-p.origin[1])*p.gradient[1]:0);}
export function createSiteGrading(fields,entry,rawHeightAt){
 const originX=entry.originX,originZ=entry.originZ;
 const normalized=fields.map(f=>{
  if(!f.id||!Number.isFinite(f.targetY)||!(f.blend>0)||!f.regions?.length)throw new RangeError('Invalid site grading field');
  if(f.targetPlane&&(![f.targetPlane.origin,f.targetPlane.gradient].every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite))))throw new RangeError('Invalid site grading plane');
  const regions=f.regions.map(r=>({polygon:surfaceRing(r.polygon),holes:(r.holes??[]).map(surfaceRing)})),points=regions.flatMap(r=>r.polygon),bounds={minX:Math.min(...points.map(p=>p[0]))-f.blend,maxX:Math.max(...points.map(p=>p[0]))+f.blend,minZ:Math.min(...points.map(p=>p[1]))-f.blend,maxZ:Math.max(...points.map(p=>p[1]))+f.blend};
  if(bounds.minX<entry.originX||bounds.maxX>entry.originX+entry.terrain.size||bounds.minZ<entry.originZ||bounds.maxZ>entry.originZ+entry.terrain.size){
   if(f.tileScope?.mode!=='shared-source'||!f.tileScope.owner||!f.tileScope.version)throw new RangeError('Grading field crosses its declared source owner');
   bounds.minX=Math.max(bounds.minX,entry.originX);bounds.maxX=Math.min(bounds.maxX,entry.originX+entry.terrain.size);bounds.minZ=Math.max(bounds.minZ,entry.originZ);bounds.maxZ=Math.min(bounds.maxZ,entry.originZ+entry.terrain.size);
  }
  return{...f,regions,bounds};
 });
 const coarse=entry.terrain.size/(entry.terrain.resolution-1),step=coarse/Math.ceil(coarse),cache=new Map(),inside=(b,x,z)=>x>=b.minX&&x<=b.maxX&&z>=b.minZ&&z<=b.maxZ;
 const clearance=(f,x,z)=>{
  let distance=Infinity;
  for(const region of f.regions)distance=Math.min(distance,regionClearance(region,x,z));
  return distance;
 };
 const weight=(f,d)=>{if(d>=f.blend)return 0;if(d<=0)return 1;const t=1-d/f.blend;return t*t*(3-2*t);};
 let sampledVertices=0;
 const vertex=(x,z)=>{
  let row=cache.get(z);
  if(!row)cache.set(z,row=new Map());
  if(row.has(x))return row.get(x);
  let y=rawHeightAt(x,z);
  let chosen;
  for(const f of normalized)if(f.partitionGroup&&inside(f.bounds,x,z)){
   chosen??=new Map();
   const d=clearance(f,x,z),old=chosen.get(f.partitionGroup);
   if(!old||d<old.d)chosen.set(f.partitionGroup,{f,d});
  }
  for(const f of normalized){
   const owner=f.partitionGroup&&chosen?.get(f.partitionGroup);
   if(!inside(f.bounds,x,z)||f.partitionGroup&&owner?.f!==f||f.exclusions?.some(r=>regionContains(r,x,z)))continue;
   const inHole=f.regions.some(r=>r.holes.some(polygon=>regionContains({polygon},x,z)));
   if(inHole&&!f.regions.some(r=>regionContains(r,x,z)))continue;
   const w=weight(f,owner?owner.d:clearance(f,x,z)),target=gradingTargetHeight(f,x,z);
   y+=(target-y)*w;
  }
  if(!row.has(x))sampledVertices++;
  row.set(x,y);
  return y;
 };
 const active=(x,z)=>normalized.some(f=>inside(f.bounds,x,z));
 let cellX,cellZ,a,b,c,d;
 const sample=(x,z)=>{
  if(!active(x,z))return rawHeightAt(x,z);
  const gx=(x-originX)/step,gz=(z-originZ)/step,ix=Math.floor(gx),iz=Math.floor(gz),tx=gx-ix,tz=gz-iz;
  if(ix!==cellX||iz!==cellZ){
   const x0=originX+ix*step,z0=originZ+iz*step;
   const nextA=vertex(x0,z0),nextB=vertex(x0+step,z0),nextC=vertex(x0,z0+step),nextD=vertex(x0+step,z0+step);
   cellX=ix;cellZ=iz;a=nextA;b=nextB;c=nextC;d=nextD;
  }
  return tx+tz<=1?a+(b-a)*tx+(c-a)*tz:d+(c-d)*(1-tx)+(b-d)*(1-tz);
 };
 return{fields:normalized,step,sample,active,clearSamples:()=>cache.clear(),
  datum(x,z,y){return active(x,z)?y+sample(x,z)-rawHeightAt(x,z):y;},
  touches(minX,minZ,maxX,maxZ){return normalized.some(f=>f.bounds.minX<=maxX&&f.bounds.maxX>=minX&&f.bounds.minZ<=maxZ&&f.bounds.maxZ>=minZ);},
  evidence(){return{step,rawDEMEdited:false,fields:normalized.map(f=>({...f,estimated:true})),sampledVertices};}
 };
}

export function heritageGradingFields(sites,data){return sites.flatMap(site=>{
 if(isOrangeSouthTip(site)||isOrangeMidNorth(site)||isOrangeTipLocality(site))return [];
 if(site.shape==='source-compound'){const records=[...site.floors.filter(f=>f.groundConnection!=='elevated').map(f=>({id:f.id,targetY:f.y-(f.groundConnection==='flush'?0:.18),blend:f.groundBlendMetres??4,regions:f.regions})),...(site.groundApproaches??[]).filter(a=>a.grading).map(a=>({id:a.id,regions:a.regions,...a.grading}))];return records.map(f=>({id:site.id+':'+f.id+':ground',objectId:site.objectId,targetY:f.targetY,blend:f.blend,regions:f.regions,...(f.targetPlane?{targetPlane:f.targetPlane}:{}),partitionGroup:site.id,tileScope:{mode:'shared-source',owner:site.owner,version:'source-compounds-r117'},exclusions:(data.water??[]).map(w=>({polygon:w.polygon,holes:[...(w.holes??[]),...(site.dryGroundRegions??[]).map(r=>r.polygon)]})),sourceKeys:site.sourceKeys,source:site.source,classification:'source-compound-grading',estimated:true,basis:'Shared canonical region and fixed source DEM floor datum; clipped tile consumer, not independent half-building datum'}));}
 const regions=[site.platform.region,...(site.annexes??[]).map(a=>({polygon:a.polygon,holes:[]}))],boundary=site.publicRealmSourceKey?data.roads.find(r=>'way/'+r.id===site.publicRealmSourceKey):null;
 if(site.publicRealmSourceKey&&!boundary)throw new RangeError('Missing declared public realm boundary');
 if(boundary){const p=boundary.points.map(p=>[p[0],p[2]]);if(Math.hypot(p[0][0]-p.at(-1)[0],p[0][1]-p.at(-1)[1])>.02)throw new RangeError('Declared public realm boundary is not closed');regions.push({polygon:p,holes:[]});}
 return{id:site.id+':public-ground',objectId:site.objectId,targetY:site.platform.mountY,blend:boundary?12:4,regions,exclusions:(data.water??[]).map(w=>({polygon:w.polygon,holes:w.holes??[]})),sourceKeys:[...site.sourceKeys,...(boundary?[site.publicRealmSourceKey]:[])],source:site.publicSource??site.source,classification:'authored-grading-scope',basis:boundary?'Operator forecourt/entry photographs and an explicitly bound source perimeter; not an automatic OSM area interpretation':'Existing plinth mounting datum with local terrain blend',estimated:true};
});}
