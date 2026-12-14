import {surfaceRing} from './surface-openings.mjs';
import {createPlanarIndex} from './planar-index.mjs';
export const BOUNDARY_JOIN_EPSILON=1e-5;

// Signed clearance from a filled plan region, including its holes. This is an
// ownership constraint, not a second physical floor or a building collider.
export function regionClearance(region,x,z){
 let distance=Infinity;
 const contains=ring=>{let inside=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){
  const a=ring[j],b=ring[i],dx=b[0]-a[0],dz=b[1]-a[1],t=Math.max(0,Math.min(1,((x-a[0])*dx+(z-a[1])*dz)/(dx*dx+dz*dz||1)));
  const rx=x-a[0]-t*dx,rz=z-a[1]-t*dz;
  if(!(Math.max(Math.abs(rx),Math.abs(rz))>distance))distance=Math.min(distance,Math.hypot(rx,rz));
  if((a[1]>z)!==(b[1]>z)&&x<(b[0]-a[0])*(z-a[1])/(b[1]-a[1])+a[0])inside=!inside;
 }return inside;};
 const filled=contains(region.polygon);let hole=false;for(const ring of region.holes??[])hole=contains(ring)||hole;
 return filled&&!hole?-distance:distance;
}

// World metres, one oriented footprint, with bottom/top at both endpoints.
// minY/maxY remain conservative broad-phase bounds for older furniture tools.
export function boundarySegment(a,b,thickness,metadata={}){
 const dx=b.x-a.x,dz=b.z-a.z,length=Math.hypot(dx,dz),endPadding=metadata.endPadding??BOUNDARY_JOIN_EPSILON;
 if(![a.x,a.z,b.x,b.z,a.minY,a.maxY,b.minY,b.maxY,thickness,endPadding].every(Number.isFinite)||endPadding<0||length<1e-8||thickness<=0||a.maxY<=a.minY||b.maxY<=b.minY)throw new RangeError('Invalid space boundary');
 // Touching closed segments must overlap numerically: strict slab tests would
 // otherwise leave a passable line at every shared endpoint. The actual height
 // interpolation frame stays unpadded, so a cap never stretches the slope.
 // A supported solid (e.g. a tread underside) must instead end exactly with
 // its support mesh: extending it ahead of that mesh creates a phantom riser.
 return{...metadata,x:(a.x+b.x)/2,z:(a.z+b.z)/2,alongX:dx/length,alongZ:dz/length,halfAlong:length/2+endPadding,halfAcross:thickness/2,minY:Math.min(a.minY,b.minY),maxY:Math.max(a.maxY,b.maxY),heightBand:{halfAlong:length/2,start:{minY:a.minY,maxY:a.maxY},end:{minY:b.minY,maxY:b.maxY}}};
}
export function boundarySpanAt(boundary,x,z){
 if(!boundary.heightBand)return{minY:boundary.minY,maxY:boundary.maxY};
 const {start,end,halfAlong}=boundary.heightBand,t=Math.max(0,Math.min(1,((x-boundary.x)*boundary.alongX+(z-boundary.z)*boundary.alongZ+halfAlong)/(2*halfAlong)));
 return{minY:start.minY+(end.minY-start.minY)*t,maxY:start.maxY+(end.maxY-start.maxY)*t};
}
// Signed clearance from the same circle/AABB/oriented footprint used by the
// physical boundary. Negative is inside. This is independent of floor height.
export function footprintClearance(boundary,x,z){
 if(boundary.triangle){
  let distance=Infinity,positive=false,negative=false;
  boundary.triangle.forEach((a,i)=>{const b=boundary.triangle[(i+1)%3],dx=b[0]-a[0],dz=b[1]-a[1],t=Math.max(0,Math.min(1,((x-a[0])*dx+(z-a[1])*dz)/(dx*dx+dz*dz))),side=dx*(z-a[1])-dz*(x-a[0]);positive ||= side>1e-9;negative ||= side<-1e-9;distance=Math.min(distance,Math.hypot(x-a[0]-t*dx,z-a[1]-t*dz));});
  return positive&&negative?distance:-distance;
 }
 const dx=x-boundary.x,dz=z-boundary.z;
 if(boundary.halfAlong!=null||boundary.halfX!=null){
  const a=boundary.halfAlong!=null?Math.abs(dx*boundary.alongX+dz*boundary.alongZ)-boundary.halfAlong:Math.abs(dx)-boundary.halfX;
  const b=boundary.halfAlong!=null?Math.abs(-dx*boundary.alongZ+dz*boundary.alongX)-boundary.halfAcross:Math.abs(dz)-boundary.halfZ;
  return Math.hypot(Math.max(0,a),Math.max(0,b))+Math.min(0,Math.max(a,b));
 }
 return boundary.radius!=null?Math.hypot(dx,dz)-boundary.radius:Infinity;
}
// A circular body around an oriented box has rounded corners. Splitting its
// footprint into two triangles reuses the exact existing Minkowski sweep;
// expanding both box axes alone would create square phantom corners.
function boundaryQuad(b){
 const oriented=b.halfAlong!=null,u=oriented?{x:b.alongX,z:b.alongZ}:{x:1,z:0},along=oriented?b.halfAlong:b.halfX,across=oriented?b.halfAcross:b.halfZ;
 if(![b.x,b.z,u.x,u.z,along,across].every(Number.isFinite)||along<0||across<0)throw new RangeError('Invalid rectangular body boundary');
 return[[-along,-across],[-along,across],[along,across],[along,-across]].map(([a,c])=>[b.x+u.x*a-u.z*c,b.z+u.z*a+u.x*c]);
}
export function boundarySweepInterval(boundary,from,to,radius){
 if(!(Number.isFinite(radius)&&radius>=0))throw new RangeError('Invalid body sweep radius');
 if(boundary.triangle)return triangleSweepInterval(boundary.triangle,from,to,radius);
 if(boundary.radius!=null){
  const dx=to.x-from.x,dz=to.z-from.z,x=from.x-boundary.x,z=from.z-boundary.z,r=boundary.radius+radius,a=dx*dx+dz*dz,b=2*(x*dx+z*dz),c=x*x+z*z-r*r;
  if(a<1e-12)return c<0?[0,1]:null;const discriminant=b*b-4*a*c;if(discriminant<=0)return null;
  const root=Math.sqrt(discriminant),lo=Math.max(0,(-b-root)/(2*a)),hi=Math.min(1,(-b+root)/(2*a));return hi>lo+1e-10?[lo,hi]:null;
 }
 const q=boundaryQuad(boundary),intervals=[[q[0],q[1],q[2]],[q[0],q[2],q[3]]].map(t=>triangleSweepInterval(t,from,to,radius)).filter(Boolean);
 return intervals.length?[Math.min(...intervals.map(i=>i[0])),Math.max(...intervals.map(i=>i[1]))]:null;
}
// A sloping wall/rail is a finite prism, like the existing profiled roof.
// Reuse that body's clipped vertical cross-section for both stand and sweep.
export function profiledBoundaryTriangles(boundary){
 const band=boundary.heightBand;if(!band||band.start.minY===band.end.minY&&band.start.maxY===band.end.maxY)return null;
 const q=boundaryQuad(boundary),heights=q.map(p=>boundarySpanAt(boundary,...p));
 return[[0,1,2],[0,2,3]].map(ids=>({triangle:ids.map(i=>q[i]),minY:boundary.minY,maxY:boundary.maxY,heightTriangle:{bottom:ids.map(i=>heights[i].minY),top:ids.map(i=>heights[i].maxY)}}));
}

// The rounded footprint of an upright body swept against a real cap triangle.
// Triangle + three edge strips + vertex circles is its exact Minkowski sum;
// offsetting only edge planes would incorrectly seal acute corners and holes.
export function triangleSweepInterval(triangle,from,to,radius){
 const dx=to.x-from.x,dz=to.z-from.z,intervals=[];
 const add=(lo,hi)=>{lo=Math.max(0,lo);hi=Math.min(1,hi);if(hi>lo+1e-10)intervals.push([lo,hi]);};
 const rectangle=(px,pz,ux,uz,halfAlong,halfAcross)=>{let lo=0,hi=1;for(const[p,d,h]of[[px*ux+pz*uz,dx*ux+dz*uz,halfAlong],[-px*uz+pz*ux,-dx*uz+dz*ux,halfAcross]]){if(Math.abs(d)<1e-12){if(Math.abs(p)>=h)return;}else{let a=(-h-p)/d,b=(h-p)/d;if(a>b)[a,b]=[b,a];lo=Math.max(lo,a);hi=Math.min(hi,b);}}add(lo,hi);};
 const [a,b,c]=triangle,sign=Math.sign((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]));let lo=0,hi=1,inside=true;
 triangle.forEach((a,i)=>{const b=triangle[(i+1)%3],ex=b[0]-a[0],ez=b[1]-a[1],p=sign*(ex*(from.z-a[1])-ez*(from.x-a[0])),d=sign*(ex*dz-ez*dx);if(Math.abs(d)<1e-12){if(p<0)inside=false;}else if(d>0)lo=Math.max(lo,-p/d);else hi=Math.min(hi,-p/d);});if(inside)add(lo,hi);
 if(radius>0)triangle.forEach((a,i)=>{
  const b=triangle[(i+1)%3],ex=b[0]-a[0],ez=b[1]-a[1],length=Math.hypot(ex,ez);rectangle(from.x-(a[0]+b[0])/2,from.z-(a[1]+b[1])/2,ex/length,ez/length,length/2,radius);
  const px=from.x-a[0],pz=from.z-a[1],aa=dx*dx+dz*dz,bb=2*(px*dx+pz*dz),cc=px*px+pz*pz-radius*radius;
  if(aa<1e-12){if(cc<0)add(0,1);}else{const disc=bb*bb-4*aa*cc;if(disc>0){const root=Math.sqrt(disc);add((-bb-root)/(2*aa),(-bb+root)/(2*aa));}}
 });
 return intervals.length?[Math.min(...intervals.map(v=>v[0])),Math.max(...intervals.map(v=>v[1]))]:null;
}
// Clip the real cap triangle to the actor's vertical interval first. The
// remaining footprint, not a tall triangle/AABB, determines roof clearance.
function heightFootprint(boundary,y,height,footRise=0){
 let poly=boundary.triangle.map((p,i)=>[...p,boundary.heightTriangle.bottom[i],boundary.heightTriangle.top[i]]);
 for(const side of[p=>p[3]-y-footRise-1e-6,p=>y+height-p[2]-1e-6]){
  const out=[];for(let i=0;i<poly.length;i++){const a=poly[i],b=poly[(i+1)%poly.length],da=side(a),db=side(b),ai=da>0,bi=db>0;if(ai)out.push(a);if(ai!==bi){const t=da/(da-db);out.push(a.map((v,k)=>v+(b[k]-v)*t));}}poly=out;if(poly.length<3)return[];
 }
 const area=poly.reduce((s,a,i)=>{const b=poly[(i+1)%poly.length];return s+a[0]*b[1]-b[0]*a[1];},0);return Math.abs(area)>1e-10?poly:[];
}
function distanceToConvex(poly,x,z){
 if(!poly.length)return Infinity;let distance=Infinity,positive=false,negative=false;
 poly.forEach((a,i)=>{const b=poly[(i+1)%poly.length],dx=b[0]-a[0],dz=b[1]-a[1],length=dx*dx+dz*dz;if(length<1e-16)return;const t=Math.max(0,Math.min(1,((x-a[0])*dx+(z-a[1])*dz)/length)),side=dx*(z-a[1])-dz*(x-a[0]);positive ||= side>1e-9;negative ||= side<-1e-9;distance=Math.min(distance,Math.hypot(x-a[0]-dx*t,z-a[1]-dz*t));});return positive&&negative?distance:0;
}
// A supported upright body needs the same slope allowance around its feet as
// the cap under its centre. Apply it only to genuine standing caps, keeping
// walls, guards and the actor's head clearance fully solid.
const slopeContactIndexes=new WeakMap();
function slopeContactsNear(contacts,x,z,reach){
 let index=slopeContactIndexes.get(contacts);
 if(!index){
  index=createPlanarIndex(contacts,({a,b})=>({
   minX:Math.min(a[0],b[0]),maxX:Math.max(a[0],b[0]),
   minZ:Math.min(a[1],b[1]),maxZ:Math.max(a[1],b[1]),
  }),{cellSize:4});
  slopeContactIndexes.set(contacts,index);
 }
 return index.query(x-reach,z-reach,x+reach,z+reach);
}

function standingCapRise(boundary,radius,point){
 if(!boundary.walkableCap)return 0;
 const [a,b,c]=boundary.triangle,[ay,by,cy]=boundary.heightTriangle.top,ux=b[0]-a[0],uz=b[1]-a[1],vx=c[0]-a[0],vz=c[1]-a[1],det=ux*vz-uz*vx;
 let slope=Math.hypot(((by-ay)*vz-(cy-ay)*uz)/det,(ux*(cy-ay)-vx*(by-ay))/det);
 const contacts=boundary.footSlopeContacts,minSlope=boundary.footSlopeMin??-Infinity;
 if(point&&contacts){
  const reach=radius+(boundary.contactTolerance??1e-6);
  const nearby=boundary.footSlopeMin==null?contacts:slopeContactsNear(contacts,point.x,point.z,reach);
  for(const c of nearby){
   if(c.slope<=minSlope)continue;
   const dx=c.b[0]-c.a[0],dz=c.b[1]-c.a[1],t=Math.max(0,Math.min(1,((point.x-c.a[0])*dx+(point.z-c.a[1])*dz)/(dx*dx+dz*dz||1)));
   if(Math.hypot(point.x-c.a[0]-dx*t,point.z-c.a[1]-dz*t)<=reach)slope=Math.max(slope,c.slope);
  }
 }
 // Bridge cap facets need a half-metre interpolation span at their seams.
 // The collision footprint still uses the actor's actual radius.
 return Math.max(radius,.5)*slope+(boundary.contactTolerance??1e-6)*2+(boundary.footContactSkin??0);
}
export function triangleSolidHit(boundary,point,radius,height){
 if(point.y>=boundary.maxY-1e-6||point.y+height<=boundary.minY+1e-6)return false;
 return distanceToConvex(heightFootprint(boundary,point.y,height,standingCapRise(boundary,radius,point)),point.x,point.z)<radius-1e-6;
}
export function triangleSolidSweep(boundary,from,to,radius,height,floorAt=null){
 const interval=triangleSweepInterval(boundary.triangle,from,to,radius);if(!interval)return false;
 const dx=to.x-from.x,dz=to.z-from.z,pieces=floorAt?Math.max(1,Math.ceil(Math.hypot(dx,dz)*(interval[1]-interval[0])/.14)):1;
 for(let piece=0;piece<pieces;piece++){
  let lo=interval[0]+(interval[1]-interval[0])*piece/pieces,hi=interval[0]+(interval[1]-interval[0])*(piece+1)/pieces;
  const yAt=t=>floorAt?floorAt(from.x+dx*t,from.z+dz*t):from.y+((to.y??from.y)-from.y)*t,ya=yAt(lo),yb=yAt(hi);if(![ya,yb].every(Number.isFinite))continue;
  // The feasible feet-height interval is a linear projection of the convex
  // prism. Restrict it before minimising the horizontal body distance.
  let start=0,end=1;const positive=(a,b)=>{if(Math.abs(b-a)<1e-12)return a>0;const t=-a/(b-a);if(b>a)start=Math.max(start,t);else end=Math.min(end,t);return end>start+1e-10;};
  if(!positive(boundary.maxY-ya-1e-6,boundary.maxY-yb-1e-6)||!positive(ya+height-boundary.minY-1e-6,yb+height-boundary.minY-1e-6))continue;
  const a=lo+(hi-lo)*Math.max(0,start),b=lo+(hi-lo)*Math.min(1,end),baseLo=lo,baseHi=hi;lo=a;hi=b;
  const distance=t=>{const y=ya+(yb-ya)*(t-baseLo)/(baseHi-baseLo),x=from.x+dx*t,z=from.z+dz*t;return distanceToConvex(heightFootprint(boundary,y,height,standingCapRise(boundary,radius,{x,z})),x,z);};
  if(Math.min(distance(lo),distance(hi))<radius-1e-6)return true;
  // Distance to a linearly sliced convex prism is convex along a straight
  // sweep. Bounded minimisation catches a thin sloping shell between endpoints.
  const ratio=(Math.sqrt(5)-1)/2;let u=hi-(hi-lo)*ratio,v=lo+(hi-lo)*ratio,du=distance(u),dv=distance(v);
  for(let i=0;i<36;i++){if(Math.min(du,dv)<radius-1e-6)return true;if(du<dv){hi=v;v=u;dv=du;u=hi-(hi-lo)*ratio;du=distance(u);}else{lo=u;u=v;du=dv;v=lo+(hi-lo)*ratio;dv=distance(v);}}
 }
 return false;
}
// One finished floor and clear height drive ceiling, enclosing walls and open
// edges. Callers supply observed/estimated outlines and identify real openings.
export const PASSAGE_WALL_THICKNESS=.26;
export function createPassageLayout({id,polygon,floorY,clearHeight,openEdges=[],openings=[],thickness=PASSAGE_WALL_THICKNESS,source}){
 const ring=surfaceRing(polygon);
 if(!id||!Number.isFinite(floorY)||!Number.isFinite(clearHeight)||clearHeight<=0||openEdges.some(i=>!Number.isInteger(i)||i<0||i>=ring.length))throw new RangeError('Invalid passage layout');
 const ceilingY=floorY+clearHeight,walls=[],assigned=new Set();
 if(new Set(openings.map(o=>o.id)).size!==openings.length)throw new RangeError('Passage opening ids must be unique');
 for(const o of openings)if(!o.id||!Array.isArray(o.a)||!Array.isArray(o.b)||o.a.length!==2||o.b.length!==2||![...o.a,...o.b,o.height??clearHeight].every(Number.isFinite)||(o.height??clearHeight)<=0||(o.height??clearHeight)>clearHeight+1e-6)throw new RangeError('Invalid passage opening');
 ring.forEach((a,i)=>{if(openEdges.includes(i))return;const b=ring[(i+1)%ring.length],dx=b[0]-a[0],dz=b[1]-a[1],length=Math.hypot(dx,dz),ranges=[];
  for(const o of openings){const local=p=>({t:((p[0]-a[0])*dx+(p[1]-a[1])*dz)/(length*length),off:Math.abs((p[0]-a[0])*dz-(p[1]-a[1])*dx)/length}),u=local(o.a),v=local(o.b);if(u.off>1e-5||v.off>1e-5||Math.min(u.t,v.t)<-1e-6||Math.max(u.t,v.t)>1+1e-6)continue;if(Math.abs(u.t-v.t)*length<1e-5)throw new RangeError('Passage opening has no width');assigned.add(o.id);ranges.push({lo:Math.max(0,Math.min(u.t,v.t)),hi:Math.min(1,Math.max(u.t,v.t)),height:o.height??clearHeight});}
  const cuts=[...new Set([0,1,...ranges.flatMap(r=>[r.lo,r.hi])])].sort((a,b)=>a-b);
  for(let k=0;k<cuts.length-1;k++){const lo=cuts[k],hi=cuts[k+1],mid=(lo+hi)/2,head=Math.max(0,...ranges.filter(r=>mid>=r.lo&&mid<=r.hi).map(r=>r.height));if(head>=clearHeight-1e-6)continue;
   const point=t=>({x:a[0]+dx*t,z:a[1]+dz*t,minY:floorY+head,maxY:ceilingY}),from=point(lo),to=point(hi);walls.push({a:from,b:to,collision:boundarySegment(from,to,thickness,{id:`${id}:wall:${i}${ranges.length?':'+k:''}`,kind:'portal-corridor-wall',source,passageId:id})});
  }
 });
 if(openings.some(o=>!assigned.has(o.id)))throw new RangeError('Passage opening is not on its room boundary');
 return{id,polygon:ring,floorY,ceilingY,clearHeight,openEdges:[...openEdges],openings:openings.map(o=>({...o})),walls,source};
}
