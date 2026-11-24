import * as THREE from 'three';
import {createSurfaceOpenings} from './surface-openings.mjs';
import {BOUNDARY_JOIN_EPSILON} from './space-boundaries.mjs';

// A declared lower room removes only its prism from a receiver. Exact top
// treads survive; a source room that reaches the required slab is rejected.
export function createSolidClearance(clearances,{minimumCap=.16}={}){
 if(!Number.isFinite(minimumCap)||minimumCap<=0)throw new RangeError('Invalid receiver slab thickness');
 const openings=createSurfaceOpenings(clearances.map(c=>({...c,layers:['receiver']}))),records=openings.evidence(),clip=openings.compileCut({layer:'receiver'});
 const area=p=>Math.abs(p.reduce((a,v,i)=>{const q=p[(i+1)%p.length];return a+v[0]*q[2]-q[0]*v[2];},0))/2;
 return{evidence:()=>openings.evidence(),slices({polygon,minY,maxY}){
  if(!Array.isArray(polygon)||polygon.length<3||!polygon.flat().every(Number.isFinite)||![minY,maxY].every(Number.isFinite)||maxY<=minY)throw new RangeError('Invalid clearance receiver');
  const xs=polygon.map(p=>p[0]),zs=polygon.map(p=>p[1]),bounds={minX:Math.min(...xs),maxX:Math.max(...xs),minZ:Math.min(...zs),maxZ:Math.max(...zs)},vertices=y=>polygon.map(([x,z])=>[x,y,z]),total=area(vertices(0));
  const active=records.filter(r=>r.maxX>bounds.minX&&r.minX<bounds.maxX&&r.maxZ>bounds.minZ&&r.minZ<bounds.maxZ&&r.maxY>minY&&r.minY<maxY);
  if(!active.length)return{changed:false,parts:[{polygon,minY,maxY}]};
  const cap=Math.max(minY,maxY-minimumCap);
  for(const r of active){const lo=Math.max(cap,r.minY),hi=Math.min(maxY,r.maxY);if(hi-lo<=1e-7)continue;const kept=clip.cutPolygon(vertices((lo+hi)/2),{ids:[r.id]}).reduce((s,p)=>s+area(p),0);if(total-kept>1e-6)throw new RangeError('Declared room clearance intersects the receiver structural slab');}
  const cuts=[...new Set([minY,cap,maxY,...active.flatMap(r=>[Math.max(minY,Math.min(maxY,r.minY)),Math.max(minY,Math.min(maxY,r.maxY))])])].sort((a,b)=>a-b),parts=[];let removed=0;
  for(let i=0;i<cuts.length-1;i++){const lo=cuts[i],hi=cuts[i+1];if(hi-lo<1e-7)continue;const kept=clip.cutPolygon(vertices((lo+hi)/2),{ids:active.map(r=>r.id)});removed+=(total-kept.reduce((s,p)=>s+area(p),0))*(hi-lo);for(const p of kept)parts.push({polygon:p.map(v=>[v[0],v[2]]),minY:lo,maxY:hi,cap:lo>=cap-1e-7});}
  return removed>1e-7?{changed:true,parts}:{changed:false,parts:[{polygon,minY,maxY}]};
 }};
}

// Authoring frames remain independent of tile rendering/rebasing. Actual tread
// box geometry supplies the footprint/top; no second stair-height formula.
export function createWalkClearances(meshes,{root,originX=0,originZ=0,spaceId,clearHeight,contact=.03}={}){
 if(!spaceId||!root||![originX,originZ,clearHeight,contact].every(Number.isFinite)||clearHeight<=0||contact<0||contact>=clearHeight)throw new RangeError('Invalid walking clearance frame');
 root.updateWorldMatrix(true,true);const inverse=root.matrixWorld.clone().invert(),records=[],p=new THREE.Vector3();
 for(const [index,mesh]of meshes.entries()){
  if(mesh.geometry?.type!=='BoxGeometry'||!mesh.userData.walkSurface)throw new TypeError('Walking clearance needs an actual tread box');
  const matrix=new THREE.Matrix4().multiplyMatrices(inverse,mesh.matrixWorld),g=mesh.geometry;g.computeBoundingBox();const b=g.boundingBox,top=[],ys=[];
  for(const[x,z]of[[b.min.x,b.min.z],[b.max.x,b.min.z],[b.max.x,b.max.z],[b.min.x,b.max.z]]){p.set(x,b.max.y,z).applyMatrix4(matrix);top.push([p.x+originX,p.z+originZ]);ys.push(p.y);}
  if(Math.max(...ys)-Math.min(...ys)>1e-6)throw new RangeError('Walking clearance tread must be horizontal');
  records.push({id:`${spaceId}:${index}`,layers:[spaceId],polygon:top,minY:ys[0]+contact,maxY:ys[0]+clearHeight,source:mesh.userData.walkSurface.source,surfaceId:mesh.userData.walkSurface.id});
 }
 return createSurfaceOpenings(records);
}

// Reserve the actual padded cap as well as the wall, body and gap. The final
// numerical margin prevents a rotated world-space contact rounding inside it.
export function bodyBoundaryClearance({body,boundaryThickness,boundaryEndPadding=BOUNDARY_JOIN_EPSILON}){
 if(![body?.radius,body?.gap,boundaryThickness,boundaryEndPadding].every(Number.isFinite)||body.radius<=0||body.gap<0||boundaryThickness<=0||boundaryEndPadding<0)throw new RangeError('Invalid landing body clearance');
 return boundaryThickness/2+body.radius+body.gap/2+boundaryEndPadding+1e-7;
}

// The target chooses the side in the stair's own frame, so reversed and
// rotated flights open toward the real landing rather than a fixed side.
export function createLandingJoint(flight,target){
 const {x,z,dx,dz,width,length,landingLength,landingAt}=flight;
 if(![x,z,dx,dz,width,length,landingLength,landingAt,target.x,target.z].every(Number.isFinite)||Math.abs(Math.hypot(dx,dz)-1)>1e-6||width<=0||landingLength<=0||landingLength>=length)throw new RangeError('Invalid landing joint');
 const start=length*landingAt-landingLength/2,end=start+landingLength;if(start<0||end>length)throw new RangeError('Landing outside stair');
 const along=(start+end)/2,nx=-dz,nz=dx,centre={x:x+dx*along,z:z+dz*along},side=Math.sign((target.x-centre.x)*nx+(target.z-centre.z)*nz)||1;
 const point=(lateral=0,at=along)=>({x:x+dx*at+nx*lateral,z:z+dz*at+nz*lateral}),port=(inset,at=along)=>point(side*(width/2+inset),at);
 return{start,end,along,side,point,port,
  bodyPorts({body,boundaryThickness}){
   const clearance=bodyBoundaryClearance({body,boundaryThickness});
   return{inner:port(-clearance),outer:port(clearance),approach:port(clearance,length+clearance),clearance,boundaryThickness,bodyRadius:body.radius};
  }
 };

}
