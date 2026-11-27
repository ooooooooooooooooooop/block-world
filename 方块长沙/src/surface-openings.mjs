import {Shape,Path,ShapeUtils,Vector2} from 'three';

const EPS=1e-8;
const area=ring=>ring.reduce((sum,p,i)=>{const q=ring[(i+1)%ring.length];return sum+p[0]*q[1]-q[0]*p[1];},0);
export function surfaceRing(points){
 const ring=points?.map(p=>[p[0],p[1]]);
 if(!ring||ring.some(p=>!p.every(Number.isFinite)))throw new RangeError('Invalid surface ring');
 if(ring.length>1&&Math.hypot(ring[0][0]-ring.at(-1)[0],ring[0][1]-ring.at(-1)[1])<EPS)ring.pop();
 if(ring.length<3||Math.abs(area(ring))<EPS)throw new RangeError('Surface ring has no area');
 return ring;
}
function onRing(x,z,ring){
 for(let i=0;i<ring.length;i++){
  const a=ring[i],b=ring[(i+1)%ring.length],dx=b[0]-a[0],dz=b[1]-a[1];
  const longest=Math.max(Math.abs(dx),Math.abs(dz));
  if(!longest)continue;
  const pad=EPS+EPS/longest;
  if(x<Math.min(a[0],b[0])-pad||x>Math.max(a[0],b[0])+pad||
     z<Math.min(a[1],b[1])-pad||z>Math.max(a[1],b[1])+pad)continue;
  const len=Math.hypot(dx,dz);
  if(len>EPS&&Math.abs(dx*(z-a[1])-dz*(x-a[0]))<=EPS*len&&
     (x-a[0])*dx+(z-a[1])*dz>=-EPS&&(x-b[0])*dx+(z-b[1])*dz<=EPS)return true;
 }
 return false;
}
function contains(x,z,ring){
 if(onRing(x,z,ring))return true;
 let inside=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){const a=ring[j],b=ring[i];if((a[1]>z)!==(b[1]>z)&&x<(b[0]-a[0])*(z-a[1])/(b[1]-a[1])+a[0])inside=!inside;}return inside;
}
export function regionContains(region,x,z){return contains(x,z,region.polygon)&&!(region.holes??[]).some(h=>contains(x,z,h));}
// A world X/Z region has one frame conversion for every horizontal mesh.
export function regionShape(region,{originX=0,originZ=0}={}){
 const shape=new Shape();
 const draw=(path,points)=>{surfaceRing(points).forEach(([x,z],i)=>i?path.lineTo(x-originX,-z+originZ):path.moveTo(x-originX,-z+originZ));path.closePath();};
 draw(shape,region.polygon);for(const ring of region.holes??[]){const hole=new Path();draw(hole,ring);shape.holes.push(hole);}return shape;
}
function ccw(ring){return area(ring)<0?[...ring].reverse():ring;}
function convex(ring){return ring.every((b,i)=>{const a=ring[(i+ring.length-1)%ring.length],c=ring[(i+1)%ring.length];return(b[0]-a[0])*(c[1]-b[1])-(b[1]-a[1])*(c[0]-b[0])>=-EPS;});}
function cleanPolygon(poly){
 const out=[];for(const p of poly){const prev=out.at(-1);if(!prev||Math.hypot(...p.map((v,i)=>v-prev[i]))>EPS)out.push(p);}
 if(out.length>1&&Math.hypot(...out[0].map((v,i)=>v-out.at(-1)[i]))<=EPS)out.pop();
 let changed=true;while(changed&&out.length>=3){changed=false;for(let i=0;i<out.length;i++){const a=out[(i+out.length-1)%out.length],b=out[i],c=out[(i+1)%out.length];if(Math.abs((b[0]-a[0])*(c[2]-b[2])-(b[2]-a[2])*(c[0]-b[0]))<=EPS){out.splice(i,1);changed=true;break;}}}return out;
}
function clipPlane(poly,side,inside=true){
 const out=[];
 for(let i=0;i<poly.length;i++){const p=poly[i],q=poly[(i+1)%poly.length],dp=side(p),dq=side(q),pi=inside?dp>=-EPS:dp<=EPS,qi=inside?dq>=-EPS:dq<=EPS;
  if(pi)out.push(p);if(pi!==qi){const t=dp/(dp-dq);out.push(p.map((v,k)=>v+(q[k]-v)*t));}
 }return cleanPolygon(out);
}
function prismPlanes(clip,normalize=false){
 const planes=clip.polygon.map((a,i)=>{const b=clip.polygon[(i+1)%clip.polygon.length],scale=normalize?1/Math.hypot(b[0]-a[0],b[1]-a[1]):1;return p=>((b[0]-a[0])*(p[2]-a[1])-(b[1]-a[1])*(p[0]-a[0]))*scale;});
 if(Number.isFinite(clip.minY))planes.push(p=>p[1]-clip.minY);
 if(Number.isFinite(clip.maxY))planes.push(p=>clip.maxY-p[1]);return planes;
}
function subtractConvex(poly,clip,coverage=false,useBounds=false){
 if(useBounds){let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;for(const p of poly){minX=Math.min(minX,p[0]);maxX=Math.max(maxX,p[0]);minZ=Math.min(minZ,p[2]);maxZ=Math.max(maxZ,p[2]);}if(maxX<clip.minX-EPS||minX>clip.maxX+EPS||maxZ<clip.minZ-EPS||minZ>clip.maxZ+EPS)return[poly];}
 const xs=poly.map(p=>p[0]),ys=poly.map(p=>p[1]),zs=poly.map(p=>p[2]);
 // Keep the established triangulation exact for unbounded surface openings.
 // New height-bounded clearances can reject distant triangles without slicing.
 if((Number.isFinite(clip.minY)||Number.isFinite(clip.maxY))&&(Math.max(...xs)<clip.minX-EPS||Math.min(...xs)>clip.maxX+EPS||Math.max(...zs)<clip.minZ-EPS||Math.min(...zs)>clip.maxZ+EPS||Math.max(...ys)<clip.minY-EPS||Math.min(...ys)>clip.maxY+EPS))return[poly];
 let rest=poly;const kept=[];for(const side of clip.planes){
  if(coverage){
   // Coverage pieces are already clean convex polygons. An entirely interior
   // half-plane cannot change them; an exterior one cannot remove their area.
   let low=Infinity,high=-Infinity;for(const p of rest){const d=side(p);low=Math.min(low,d);high=Math.max(high,d);}
   if(low>EPS)continue;if(high<-EPS)return kept.length?[...kept,rest]:[poly];
  }
  const outside=clipPlane(rest,side,false);if(outside.length>=3)kept.push(outside);rest=clipPlane(rest,side,true);if(rest.length<3)return kept.length?kept:[poly];
 }return kept;
}
function coverageArea(positions,clips,originX,originZ){
 if(positions.length<9||positions.length%3||![...positions,originX,originZ].every(Number.isFinite))throw new RangeError('Invalid convex footprint');
 const subject=Array.from({length:positions.length/3},(_,i)=>positions.slice(i*3,i*3+3));
 if(area(subject.map(p=>[p[0],p[2]]))<0)subject.reverse();
 if(!convex(subject.map(p=>[p[0],p[2]])))throw new RangeError('Coverage subject must be convex');
 let pieces=[subject];for(const clip of clips){pieces=pieces.flatMap(poly=>subtractConvex(poly,clip,true));if(!pieces.length)return 0;}
 let remaining=0;for(const p of pieces){const poly=cleanPolygon(p);for(let i=1;i+1<poly.length;i++){const a=poly[0],b=poly[i],c=poly[i+1],twice=Math.abs((b[0]-a[0])*(c[2]-a[2])-(b[2]-a[2])*(c[0]-a[0]));if(twice>EPS)remaining+=twice/2;}}
 return remaining;
}
const overlaps=(a,b)=>a.maxX>=b.minX&&a.minX<=b.maxX&&a.maxZ>=b.minZ&&a.minZ<=b.maxZ;
// Used by repeated queries against the same convex contact hulls. Both
// queries and clips are expressed in the caller's local metre frame.
export function compileConvexCoverageClip(points){
 const polygon=ccw(surfaceRing(points));
 if(!convex(polygon))return null;
 return {planes:prismPlanes({polygon},true)};
}

export function uncoveredConvexFootprint(positions,clips){
 return coverageArea(positions,clips,0,0);
}

export function createSurfaceOpenings(records){
 const ids=new Set(),openings=records.map(record=>{
  if(!record.id||ids.has(record.id)||!record.layers?.length||record.layers.some(l=>typeof l!=='string'||!l))throw new RangeError('Opening requires unique id and explicit layers');ids.add(record.id);
  if(record.minY!=null&&!Number.isFinite(record.minY)||record.maxY!=null&&!Number.isFinite(record.maxY)||(record.minY??-Infinity)>=(record.maxY??Infinity))throw new RangeError('Invalid opening height interval');
  const polygon=ccw(surfaceRing(record.polygon)),holes=(record.holes??[]).map(surfaceRing),flat=[...polygon,...holes.flat()];
  const pieces=!holes.length&&convex(polygon)?[polygon]:ShapeUtils.triangulateShape(polygon.map(p=>new Vector2(...p)),holes.map(r=>r.map(p=>new Vector2(...p)))).map(t=>ccw(t.map(i=>flat[i])));
  if(!pieces.length)throw new RangeError('Opening could not be triangulated');
  return{...record,polygon,holes,pieces,layers:[...record.layers],minX:Math.min(...polygon.map(p=>p[0])),maxX:Math.max(...polygon.map(p=>p[0])),minZ:Math.min(...polygon.map(p=>p[1])),maxZ:Math.max(...polygon.map(p=>p[1]))};
 });
 const forLayer=layer=>openings.filter(o=>o.layers.includes(layer));
 const clipsFor=(layer,originX,originZ,normalize=false)=>forLayer(layer).flatMap(o=>o.pieces.map(poly=>{const polygon=poly.map(([x,z])=>[x-originX,z-originZ]),clip={polygon,minY:o.minY??-Infinity,maxY:o.maxY??Infinity,minX:o.minX-originX,maxX:o.maxX-originX,minZ:o.minZ-originZ,maxZ:o.maxZ-originZ};return{...clip,planes:prismPlanes(clip,normalize)};}));
 return{
  at(x,z,layer='ground',y=null){return forLayer(layer).find(o=>(y==null||y>=(o.minY??-Infinity)-EPS&&y<=(o.maxY??Infinity)+EPS)&&x>=o.minX-EPS&&x<=o.maxX+EPS&&z>=o.minZ-EPS&&z<=o.maxZ+EPS&&contains(x,z,o.polygon)&&!o.holes.some(h=>contains(x,z,h)&&!onRing(x,z,h)))??null;},
  overlaps(bounds,layer='ground'){return forLayer(layer).some(o=>overlaps(o,bounds));},
  evidence(){return openings.map(({pieces,...o})=>({...o,convexPieces:pieces.length}));},
  // Preserve triangle Y by interpolation. Only the explicitly targeted surface
  // layer is cut; a ground entrance cannot punch through an upper floor.
  cut(positions,indices,{originX=0,originZ=0,layer='ground'}={}){
   if(positions.length%3||indices.length%3||![originX,originZ].every(Number.isFinite))throw new RangeError('Invalid opening mesh/frame');
   const clips=clipsFor(layer,originX,originZ),outPositions=[],outIndices=[];
   for(let t=0;t<indices.length;t+=3){let pieces=[[0,1,2].map(k=>{const index=indices[t+k],i=index*3;if(!Number.isInteger(index)||i<0||i+2>=positions.length)throw new RangeError('triangle index outside positions');return[positions[i],positions[i+1],positions[i+2]];})];
    for(const opening of clips)pieces=pieces.flatMap(poly=>subtractConvex(poly,opening));
    for(const p of pieces){const poly=cleanPolygon(p);for(let i=1;i+1<poly.length;i++){const a=poly[0],b=poly[i],c=poly[i+1];if(Math.abs((b[0]-a[0])*(c[2]-a[2])-(b[2]-a[2])*(c[0]-a[0]))<=EPS)continue;const base=outPositions.length/3;for(const v of[a,b,c])outPositions.push(...v);outIndices.push(base,base+1,base+2);}}
   }return{positions:outPositions,indices:outIndices};
  },
  // Coverage needs the remaining area, not ten separate triangle meshes of
  // the same convex footprint. Keep the established clip planes and epsilon.
  uncoveredArea(positions,{originX=0,originZ=0,layer='ground'}={}){
   // Coverage uses metre distances, including tiny Float32 contact bevels.
   // Unnormalised short edges enlarge EPS into false unsupported slivers.
   return coverageArea(positions,clipsFor(layer,originX,originZ,true),originX,originZ);
  },
  // Compile a fixed geometry/frame once. A query selects region IDs in the
  // original broad-phase order, retaining the same union and height clipping.
  compileCoverage({originX=0,originZ=0,layer='ground'}={}){
   if(![originX,originZ].every(Number.isFinite))throw new RangeError('Invalid coverage frame');
   const groups=new Map(forLayer(layer).map(o=>[o.id,[]]));let clipCount=0;
   for(const o of forLayer(layer))for(const poly of o.pieces){
    const polygon=poly.map(([x,z])=>[x-originX,z-originZ]),clip={polygon,minY:o.minY??-Infinity,maxY:o.maxY??Infinity,minX:o.minX-originX,maxX:o.maxX-originX,minZ:o.minZ-originZ,maxZ:o.maxZ-originZ};
    groups.get(o.id).push({...clip,planes:prismPlanes(clip,true)});clipCount++;
   }
   return{uncoveredArea(positions,{ids=groups.keys()}={}){
    const clips=[];for(const id of ids){if(!groups.has(id))throw new RangeError('Unknown compiled coverage region: '+id);clips.push(...groups.get(id));}
    return coverageArea(positions,clips,originX,originZ);
   },evidence:()=>({regions:groups.size,clips:clipCount,originX,originZ,layer})};
  },
  // Packed vertices begin with XYZ; the same edge interpolation carries every
  // additional vertex channel. Selection is supplied by the caller's broad phase.
  compileCut({originX=0,originZ=0,layer='ground'}={}){
   if(![originX,originZ].every(Number.isFinite))throw new RangeError('Invalid clipping frame');
   const groups=new Map(forLayer(layer).map(o=>[o.id,[]]));
   for(const o of forLayer(layer))for(const poly of o.pieces){
    const polygon=poly.map(([x,z])=>[x-originX,z-originZ]),clip={polygon,minY:o.minY??-Infinity,maxY:o.maxY??Infinity,minX:o.minX-originX,maxX:o.maxX-originX,minZ:o.minZ-originZ,maxZ:o.maxZ-originZ};
    groups.get(o.id).push({...clip,planes:prismPlanes(clip,true)});
   }
   return{cutPolygon(vertices,{ids=groups.keys()}={}){
    if(vertices.length<3||vertices.some(p=>p.length!==vertices[0].length||p.length<3||!p.every(Number.isFinite)))throw new RangeError('Invalid packed clipping polygon');
    let pieces=[vertices];for(const id of ids){if(!groups.has(id))throw new RangeError('Unknown compiled clipping region: '+id);for(const clip of groups.get(id)){pieces=pieces.flatMap(p=>subtractConvex(p,clip,true,true));if(!pieces.length)return[];}}return pieces;
   }};
  },
  // A rail based on a clipped floor must end with that floor. Subtract the
  // same bounded prisms from its base line, retaining interpolated endpoints.
  cutLine(a,b,layer='ground'){
   if(a.length!==3||b.length!==3||![...a,...b].every(Number.isFinite))throw new RangeError('Invalid opening line');
   const intervals=[];for(const o of forLayer(layer))for(const polygon of o.pieces){let lo=0,hi=1;const clip={polygon,minY:o.minY??-Infinity,maxY:o.maxY??Infinity};
    for(const side of prismPlanes(clip)){const p=side(a),q=side(b),d=q-p;if(Math.abs(d)<EPS){if(p<-EPS){hi=-1;break;}}else{const t=-p/d;if(d>0)lo=Math.max(lo,t);else hi=Math.min(hi,t);}}
    if(hi>lo+EPS)intervals.push([Math.max(0,lo),Math.min(1,hi)]);
   }
   intervals.sort((a,b)=>a[0]-b[0]);const merged=[];for(const s of intervals){const last=merged.at(-1);if(last&&s[0]<=last[1]+EPS)last[1]=Math.max(last[1],s[1]);else merged.push([...s]);}
   const ranges=[];let at=0;for(const[lo,hi]of merged){if(lo>at+EPS)ranges.push([at,lo]);at=Math.max(at,hi);}if(at<1-EPS)ranges.push([at,1]);
   const point=t=>a.map((v,i)=>v+(b[i]-v)*t);return ranges.map(([lo,hi])=>[point(lo),point(hi)]);
  }
 };
}
