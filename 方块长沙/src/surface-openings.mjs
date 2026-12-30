import {Shape,Path,ShapeUtils,Vector2} from 'three';

const EPS=1e-8;
const ringBoundsCache=new WeakMap();
function getRingBounds(ring){
 const n=ring.length;
 if(n<6)return null;
 const first=ring[0],mid=ring[n>>1],last=ring[n-1];
 const cached=ringBoundsCache.get(ring);
 if(cached&&cached.n===n&&cached.x0===first[0]&&cached.z0===first[1]&&
    cached.xm===mid[0]&&cached.zm===mid[1]&&cached.xl===last[0]&&cached.zl===last[1]){
  return cached;
 }
 let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity,maxPad=EPS;
 for(let i=0;i<n;i++){
  const a=ring[i],b=i+1===n?ring[0]:ring[i+1];
  const ax=a[0],az=a[1],bx=b[0],bz=b[1];
  if(!Number.isFinite(ax)||!Number.isFinite(az))return null;
  if(ax<minX)minX=ax;if(ax>maxX)maxX=ax;
  if(az<minZ)minZ=az;if(az>maxZ)maxZ=az;
  const dx=bx-ax,dz=bz-az;
  const adx=dx<0?-dx:dx,adz=dz<0?-dz:dz;
  const longest=adx>adz?adx:adz;
  if(longest&&Math.hypot(dx,dz)>EPS){
   const pad=EPS+EPS/longest;
   if(pad>maxPad)maxPad=pad;
  }
 }
 const bounds={n,x0:first[0],z0:first[1],xm:mid[0],zm:mid[1],xl:last[0],zl:last[1],
  minX:minX-maxPad,maxX:maxX+maxPad,minZ:minZ-maxPad,maxZ:maxZ+maxPad};
 ringBoundsCache.set(ring,bounds);
 return bounds;
}
const area=ring=>ring.reduce((sum,p,i)=>{const q=ring[(i+1)%ring.length];return sum+p[0]*q[1]-q[0]*p[1];},0);
export function surfaceRing(points){
 const ring=points?.map(p=>[p[0],p[1]]);
 if(!ring||ring.some(p=>!p.every(Number.isFinite)))throw new RangeError('Invalid surface ring');
 if(ring.length>1&&Math.hypot(ring[0][0]-ring.at(-1)[0],ring[0][1]-ring.at(-1)[1])<EPS)ring.pop();
 if(ring.length<3||Math.abs(area(ring))<EPS)throw new RangeError('Surface ring has no area');
 return ring;
}
function onRing(x,z,ring){
 const n=ring.length;
 if(n>=6){
  const b=getRingBounds(ring);
  if(b&&(x<b.minX||x>b.maxX||z<b.minZ||z>b.maxZ))return false;
 }
 for(let i=0;i<n;i++){
  const a=ring[i],b=i+1===n?ring[0]:ring[i+1];
  const ax=a[0],az=a[1],bx=b[0],bz=b[1],dx=bx-ax,dz=bz-az;
  const adx=dx<0?-dx:dx,adz=dz<0?-dz:dz;
  const longest=adx>adz?adx:adz;
  if(!longest)continue;
  const pad=EPS+EPS/longest;
  if(x<(ax<bx?ax:bx)-pad||x>(ax>bx?ax:bx)+pad||
     z<(az<bz?az:bz)-pad||z>(az>bz?az:bz)+pad)continue;
  const len=Math.hypot(dx,dz);
  if(len>EPS&&Math.abs(dx*(z-az)-dz*(x-ax))<=EPS*len&&
     (x-ax)*dx+(z-az)*dz>=-EPS&&(x-bx)*dx+(z-bz)*dz<=EPS)return true;
 }
 return false;
}
function contains(x,z,ring){
 const n=ring.length;
 if(n>=6){
  const b=getRingBounds(ring);
  if(b&&(x<b.minX||x>b.maxX||z<b.minZ||z>b.maxZ))return false;
 }
 let inside=false;
 for(let i=0;i<n;i++){
  const a=ring[i],b=i+1===n?ring[0]:ring[i+1];
  const ax=a[0],az=a[1],bx=b[0],bz=b[1],dx=bx-ax,dz=bz-az;
  const adx=dx<0?-dx:dx,adz=dz<0?-dz:dz;
  const longest=adx>adz?adx:adz;
  if(longest){
   const pad=EPS+EPS/longest;
   if(x>=(ax<bx?ax:bx)-pad&&x<=(ax>bx?ax:bx)+pad&&
      z>=(az<bz?az:bz)-pad&&z<=(az>bz?az:bz)+pad){
    const len=Math.hypot(dx,dz);
    if(len>EPS&&Math.abs(dx*(z-az)-dz*(x-ax))<=EPS*len&&
       (x-ax)*dx+(z-az)*dz>=-EPS&&(x-bx)*dx+(z-bz)*dz<=EPS)return true;
   }
  }
  if((az>z)!==(bz>z)&&x<dx*(z-az)/dz+ax)inside=!inside;
 }
 return inside;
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
function clipDistance(a,b){
 const dx=a[0]-b[0],dy=a[1]-b[1],dz=a[2]-b[2];
 let squared=dx*dx+dy*dy+dz*dz;
 if(squared>EPS*EPS*(1+1e-12))return Infinity;
 for(let i=3;i<a.length;i++){const d=a[i]-b[i];squared+=d*d;}
 if(squared<EPS*EPS*(1-1e-12))return 0;
 if(squared>EPS*EPS*(1+1e-12))return Infinity;
 return Math.hypot(...a.map((v,i)=>v-b[i]));
}
export function cleanClippedPolygon(piece){
 let size=0;
 for(let i=0;i<piece.length;i++){
  const p=piece[i];
  if(!size||clipDistance(p,piece[size-1])>EPS)piece[size++]=p;
 }
 piece.length=size;
 if(size>1&&clipDistance(piece[0],piece[size-1])<=EPS)piece.pop();
 for(let i=0;piece.length>=3&&i<piece.length;){
  const a=piece[i===0?piece.length-1:i-1],b=piece[i],c=piece[i+1===piece.length?0:i+1];
  if(Math.abs((b[0]-a[0])*(c[2]-b[2])-(b[2]-a[2])*(c[0]-b[0]))<=EPS){
   for(let j=i+1;j<piece.length;j++)piece[j-1]=piece[j];
   piece.pop();
   // Only the neighbors changed. Removing the final point also changes
   // vertex zero, which takes precedence in the original scan order.
   i=i===piece.length?0:Math.max(0,i-1);
  }else i++;
 }
 return piece;
}
function clipPlane(poly,side,inside=true,distances=null){
 const out=[];
 for(let i=0;i<poly.length;i++){
  const j=i+1===poly.length?0:i+1,p=poly[i],q=poly[j];
  const dp=distances?distances[i]:side(p),dq=distances?distances[j]:side(q);
  const pi=inside?dp>=-EPS:dp<=EPS,qi=inside?dq>=-EPS:dq<=EPS;
  if(pi)out.push(p);
  if(pi!==qi){const t=dp/(dp-dq);out.push(p.map((v,k)=>v+(q[k]-v)*t));}
 }
 return cleanClippedPolygon(out);
}
function prismPlanes(clip,normalize=false){
 const planes=clip.polygon.map((a,i)=>{const b=clip.polygon[(i+1)%clip.polygon.length],scale=normalize?1/Math.hypot(b[0]-a[0],b[1]-a[1]):1;return p=>((b[0]-a[0])*(p[2]-a[1])-(b[1]-a[1])*(p[0]-a[0]))*scale;});
 if(Number.isFinite(clip.minY))planes.push(p=>p[1]-clip.minY);
 if(Number.isFinite(clip.maxY))planes.push(p=>clip.maxY-p[1]);return planes;
}
function subtractConvex(poly,clip,coverage=false,useBounds=false,distances=null){
 if(useBounds){let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;for(const p of poly){minX=Math.min(minX,p[0]);maxX=Math.max(maxX,p[0]);minZ=Math.min(minZ,p[2]);maxZ=Math.max(maxZ,p[2]);}if(maxX<clip.minX-EPS||minX>clip.maxX+EPS||maxZ<clip.minZ-EPS||minZ>clip.maxZ+EPS)return[poly];}
 // Keep the established triangulation exact for unbounded surface openings.
 // New height-bounded clearances can reject distant triangles without slicing.
 if(Number.isFinite(clip.minY)||Number.isFinite(clip.maxY)){
  let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity,minZ=Infinity,maxZ=-Infinity;
  for(const p of poly){
   minX=Math.min(minX,p[0]);maxX=Math.max(maxX,p[0]);
   minY=Math.min(minY,p[1]);maxY=Math.max(maxY,p[1]);
   minZ=Math.min(minZ,p[2]);maxZ=Math.max(maxZ,p[2]);
  }
  if(maxX<clip.minX-EPS||minX>clip.maxX+EPS||maxZ<clip.minZ-EPS||minZ>clip.maxZ+EPS||maxY<clip.minY-EPS||minY>clip.maxY+EPS)return[poly];
 }
 let rest=poly;const kept=[];for(const side of clip.planes){
  if(coverage){
   // Coverage pieces are already clean convex polygons. An entirely interior
   // half-plane cannot change them; an exterior one cannot remove their area.
   let low=Infinity,high=-Infinity;for(let i=0;i<rest.length;i++){const d=side(rest[i]);if(distances)distances[i]=d;low=Math.min(low,d);high=Math.max(high,d);}
   if(low>EPS)continue;if(high<-EPS)return kept.length?[...kept,rest]:[poly];
  }
  const outside=clipPlane(rest,side,false,distances);if(outside.length>=3)kept.push(outside);rest=clipPlane(rest,side,true,distances);if(rest.length<3)return kept.length?kept:[poly];
 }return kept;
}
function coverageArea(positions,clips,originX,originZ){
 if(positions.length<9||positions.length%3||![...positions,originX,originZ].every(Number.isFinite))throw new RangeError('Invalid convex footprint');
 const subject=Array.from({length:positions.length/3},(_,i)=>positions.slice(i*3,i*3+3));
 if(area(subject.map(p=>[p[0],p[2]]))<0)subject.reverse();
 if(!convex(subject.map(p=>[p[0],p[2]])))throw new RangeError('Coverage subject must be convex');
 let pieces=[subject],next=[];
 const distances=[];
 for(const clip of clips){
  for(const poly of pieces)for(const piece of subtractConvex(poly,clip,true,false,distances))next.push(piece);
  if(!next.length)return 0;
  const previous=pieces;pieces=next;next=previous;next.length=0;
 }
 let remaining=0;for(const p of pieces){const poly=cleanClippedPolygon([...p]);for(let i=1;i+1<poly.length;i++){const a=poly[0],b=poly[i],c=poly[i+1],twice=Math.abs((b[0]-a[0])*(c[2]-a[2])-(b[2]-a[2])*(c[0]-a[0]));if(twice>EPS)remaining+=twice/2;}}
 return remaining;
}
const overlaps=(a,b)=>a.maxX>=b.minX&&a.minX<=b.maxX&&a.maxZ>=b.minZ&&a.minZ<=b.maxZ;

function openingGrid(groups){
 const rows=[...groups.values()];
 if(rows.length<2)return null;
 const minX=Math.min(...rows.map(([c])=>c.minX-EPS)),maxX=Math.max(...rows.map(([c])=>c.maxX+EPS));
 const minZ=Math.min(...rows.map(([c])=>c.minZ-EPS)),maxZ=Math.max(...rows.map(([c])=>c.maxZ+EPS));
 if(![maxX-minX,maxZ-minZ].every(Number.isFinite))return null;
 const stepX=Math.max(16,(maxX-minX)/63),stepZ=Math.max(16,(maxZ-minZ)/63);
 const cellX=x=>Math.min(63,Math.max(0,Math.floor((x-minX)/stepX)));
 const cellZ=z=>Math.min(63,Math.max(0,Math.floor((z-minZ)/stepZ)));
 const cells=new Array(64*64);
 for(let i=0;i<rows.length;i++){
  const [c]=rows[i];
  for(let z=cellZ(c.minZ-EPS),endZ=cellZ(c.maxZ+EPS);z<=endZ;z++){
   for(let x=cellX(c.minX-EPS),endX=cellX(c.maxX+EPS);x<=endX;x++){
    (cells[z*64+x]??=[]).push(i);
   }
  }
 }
 const seen=new Uint32Array(rows.length),candidates=[];
 const distances=[];
 let stamp=0;
 return function openingGridSearch(pieces,after=-1){
  let left=Infinity,right=-Infinity,near=Infinity,far=-Infinity;
  for(const piece of pieces)for(const p of piece){
   left=Math.min(left,p[0]);right=Math.max(right,p[0]);
   near=Math.min(near,p[2]);far=Math.max(far,p[2]);
  }
  if(!Number.isFinite(left)||!Number.isFinite(right)||!Number.isFinite(near)||!Number.isFinite(far)){
   for(let i=after+1;i<rows.length;i++)for(const c of rows[i])pieces=subtractPieces(pieces,c,distances);
   return pieces;
  }
  if(right<minX||left>maxX||far<minZ||near>maxZ)return pieces;
  candidates.length=0;
  if(stamp===0xffffffff){seen.fill(0);stamp=0;}
  stamp++;
  for(let z=cellZ(near),endZ=cellZ(far);z<=endZ;z++)for(let x=cellX(left),endX=cellX(right);x<=endX;x++){
   const cell=cells[z*64+x];
   if(!cell)continue;
   for(const i of cell)if(i>after&&seen[i]!==stamp){seen[i]=stamp;candidates.push(i);}
  }
  candidates.sort((a,b)=>a-b);
  for(const i of candidates){
   const [c]=rows[i];
   if(right<c.minX-EPS||left>c.maxX+EPS||far<c.minZ-EPS||near>c.maxZ+EPS)continue;
   for(const clip of rows[i]){
    pieces=subtractPieces(pieces,clip,distances);
    if(!pieces.length)return pieces;
   }
   // EPS comparisons can extrapolate a near-edge intersection. Requery only
   // when a result leaves the queried bounds, continuing in source order.
   if(pieces.some(piece=>piece.some(p=>!(p[0]>=left&&p[0]<=right&&p[2]>=near&&p[2]<=far)))){
    return openingGridSearch(pieces,i);
   }
  }
  return pieces;
 };
}

function subtractPieces(pieces,clip,distances){
 if(pieces.length===1)return subtractConvex(pieces[0],clip,true,true,distances);
 const next=[];
 for(const piece of pieces)for(const kept of subtractConvex(piece,clip,true,true,distances))next.push(kept);
 return next;
}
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
    for(const p of pieces){const poly=cleanClippedPolygon([...p]);for(let i=1;i+1<poly.length;i++){const a=poly[0],b=poly[i],c=poly[i+1];if(Math.abs((b[0]-a[0])*(c[2]-a[2])-(b[2]-a[2])*(c[0]-a[0]))<=EPS)continue;const base=outPositions.length/3;for(const v of[a,b,c])outPositions.push(...v);outIndices.push(base,base+1,base+2);}}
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
  compileCut({originX=0,originZ=0,layer='ground',useOpeningGrid=true}={}){
   if(![originX,originZ].every(Number.isFinite))throw new RangeError('Invalid clipping frame');
   const groups=new Map(forLayer(layer).map(o=>[o.id,[]]));
   for(const o of forLayer(layer))for(const poly of o.pieces){
    const polygon=poly.map(([x,z])=>[x-originX,z-originZ]),clip={polygon,minY:o.minY??-Infinity,maxY:o.maxY??Infinity,minX:o.minX-originX,maxX:o.maxX-originX,minZ:o.minZ-originZ,maxZ:o.maxZ-originZ};
    groups.get(o.id).push({...clip,planes:prismPlanes(clip,true)});
   }
   const query=useOpeningGrid?openingGrid(groups):null;
   const distances=[];
   return{cutPolygon(vertices,{ids}={}){
    if(vertices.length<3||vertices.some(p=>p.length!==vertices[0].length||p.length<3||!p.every(Number.isFinite)))throw new RangeError('Invalid packed clipping polygon');
    let pieces=[vertices];if(query&&ids===undefined)return query(pieces);
    for(const id of ids===undefined?groups.keys():ids){if(!groups.has(id))throw new RangeError('Unknown compiled clipping region: '+id);for(const clip of groups.get(id)){pieces=subtractPieces(pieces,clip,distances);if(!pieces.length)return[];}}return pieces;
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
