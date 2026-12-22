import {BufferAttribute,BufferGeometry,Vector3} from 'three';
import {createPlanarIndex} from './planar-index.mjs';
import {surfaceRing} from './surface-openings.mjs';

// A visible finish may be private (a glazed display pocket). Its visual claim
// is independent of walking permission and never creates physical support.
export function ownVisibleSurface(mesh,{id,priority=1,...metadata}){
 if(!mesh?.isMesh||typeof id!=='string'||!id||!Number.isFinite(priority))throw new TypeError('Invalid visible surface owner');
 mesh.userData.visibleSurfaceOwner={...metadata,id,priority};return mesh;
}
const area=poly=>{let sum=0;for(let i=1;i+1<poly.length;i++)sum+=Math.abs((poly[i][0]-poly[0][0])*(poly[i+1][2]-poly[0][2])-(poly[i][2]-poly[0][2])*(poly[i+1][0]-poly[0][0]))/2;return sum;};
// Three's component getters decode normalized and float16 values.
const rawArray=a=>a.isBufferAttribute&&!a.normalized&&!a.isFloat16BufferAttribute?a.array:null;
function transform(v,x,y,z,m){
 const w=1/(m[3]*x+m[7]*y+m[11]*z+m[15]);
 return v.set((m[0]*x+m[4]*y+m[8]*z+m[12])*w,
  (m[1]*x+m[5]*y+m[9]*z+m[13])*w,(m[2]*x+m[6]*y+m[10]*z+m[14])*w);
}
const components=['getX','getY','getZ','getW'];
const higher=(c,r)=>c.priority<r.priority||c.priority===r.priority&&(c.key<r.key||c.key===r.key&&c.order<r.order);
const cutterOrder=(a,b)=>a.order-b.order;
const EPS=1e-8;
const removedTriangle={count:0};
function edgePlane(a,b){
 const x=a[0],z=a[2],dx=b[0]-x,dz=b[2]-z;
 return [x,z,dx,dz,1/Math.hypot(dx,dz)];
}
function compileTriangle(t){
 const [a,b,c]=t.points;
 return t.clockwise?[edgePlane(c,b),edgePlane(b,a),edgePlane(a,c)]:
  [edgePlane(a,b),edgePlane(b,c),edgePlane(c,a)];
}
const overlaps=(a,b)=>a.maxX>=b.minX-EPS&&a.minX<=b.maxX+EPS&&a.maxZ>=b.minZ-EPS&&a.minZ<=b.maxZ+EPS;
function polygonArea(poly,vertices){
 let sum=0;
 const x=vertices[poly[0]],z=vertices[poly[0]+2];
 for(let i=1;i+1<poly.length;i++){
  const b=poly[i],c=poly[i+1];
  sum+=Math.abs((vertices[b]-x)*(vertices[c+2]-z)-(vertices[b+2]-z)*(vertices[c]-x))/2;
 }
 return sum;
}

function vertexDistance(a,b,vertices,stride){
 const dx=vertices[a]-vertices[b],dy=vertices[a+1]-vertices[b+1],dz=vertices[a+2]-vertices[b+2];
 let squared=dx*dx+dy*dy+dz*dz;
 if(squared>EPS*EPS*(1+1e-12))return Infinity;
 for(let i=3;i<stride;i++){const d=vertices[a+i]-vertices[b+i];squared+=d*d;}
 if(squared<EPS*EPS*(1-1e-12))return 0;
 if(squared>EPS*EPS*(1+1e-12))return Infinity;
 const differences=[];
 for(let i=0;i<stride;i++)differences.push(vertices[a+i]-vertices[b+i]);
 return Math.hypot(...differences);
}

function collinear(a,b,c,vertices){
 return Math.abs((vertices[b]-vertices[a])*(vertices[c+2]-vertices[b+2])-
  (vertices[b+2]-vertices[a+2])*(vertices[c]-vertices[b]))<=EPS;
}

function cleanPolygon(poly,vertices,stride){
 poly.stable=true;
 if(poly.length===3){
  const a=poly[0],b=poly[1],c=poly[2];
  if(collinear(c,a,b,vertices)||collinear(a,b,c,vertices)||collinear(b,c,a,vertices)||
     !(vertexDistance(b,a,vertices,stride)>EPS)||
     !(vertexDistance(c,b,vertices,stride)>EPS)||
     vertexDistance(a,c,vertices,stride)<=EPS)poly.length=2;
  return poly;
 }
 let size=0;
 for(let i=0;i<poly.length;i++){
  const id=poly[i];
  if(!size||vertexDistance(id,poly[size-1],vertices,stride)>EPS)poly[size++]=id;
 }
 poly.length=size;
 if(size>1&&vertexDistance(poly[0],poly[size-1],vertices,stride)<=EPS){
  poly.pop();poly.stable=false;
 }
 for(let i=0;poly.length>=3&&i<poly.length;){
  const a=poly[i===0?poly.length-1:i-1],b=poly[i],c=poly[i+1===poly.length?0:i+1];
  if(collinear(a,b,c,vertices)){
   for(let j=i+1;j<poly.length;j++)poly[j-1]=poly[j];
   poly.pop();poly.stable=false;i=i===poly.length?0:Math.max(0,i-1);
  }else i++;
 }
 return poly;
}

function savePolygon(poly,vertices){
 const copy=poly.slice();
 copy.stable=poly.stable;
 return measureIndexed(copy,vertices);
}

function measureIndexed(poly,vertices){
 let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
 for(let i=0;i<poly.length;i++){
  const x=vertices[poly[i]],z=vertices[poly[i]+2];
  minX=Math.min(minX,x);maxX=Math.max(maxX,x);
  minZ=Math.min(minZ,z);maxZ=Math.max(maxZ,z);
 }
 poly.minX=minX;poly.maxX=maxX;poly.minZ=minZ;poly.maxZ=maxZ;
 return poly;
}

// Each polygon stores offsets into a receiver-local arena. Clip in the
// established plane order and keep the original interpolation expressions.
function subtractTriangle(poly,cutter,out,arena){
 const distances=arena.distances,outside=arena.outside,insideA=arena.insideA,insideB=arena.insideB,stride=arena.stride;
 let rest=poly,vertices=arena.vertices,used=arena.used;
 const first=out.length,planes=cutter.planes??=compileTriangle(cutter);
 for(let plane=0;plane<3;plane++){
  const edge=planes[plane],x=edge[0],z=edge[1],dx=edge[2],dz=edge[3],scale=edge[4];
  let low=Infinity,high=-Infinity;
  for(let i=0;i<rest.length;i++){
   const p=rest[i],d=distances[i]=(dx*(vertices[p+2]-z)-dz*(vertices[p]-x))*scale;
   if(d<low)low=d;
   if(d>high)high=d;
  }
  if(low>EPS)continue;
  if(high<-EPS){
   out.push(out.length===first?poly:savePolygon(rest,vertices));
   break;
  }
  // A previously cleaned sequence can be reused if all its vertices
  // remain on that side and the cleanup did not create new neighbors.
  const keepInside=rest.stable&&low>=-EPS,keepOutside=rest.stable&&high<=EPS;
  const inside=rest===insideA?insideB:insideA;
  outside.length=0;inside.length=0;
  for(let i=0;i<rest.length;i++){
   const j=i+1===rest.length?0:i+1,p=rest[i],q=rest[j],dp=distances[i],dq=distances[j];
   const outer=dp<=EPS,inner=dp>=-EPS,crossOuter=outer!==(dq<=EPS),crossInner=inner!==(dq>=-EPS);
   if(outer&&!keepOutside)outside.push(p);
   if(inner&&!keepInside)inside.push(p);
   if(crossOuter||crossInner){
    const t=dp/(dp-dq);
    if(used+stride>vertices.length){
     const grown=new Float64Array(vertices.length*2);grown.set(vertices);arena.vertices=vertices=grown;
    }
    const x=vertices[p],y=vertices[p+1],z=vertices[p+2];
    vertices[used]=x+(vertices[q]-x)*t;
    vertices[used+1]=y+(vertices[q+1]-y)*t;
    vertices[used+2]=z+(vertices[q+2]-z)*t;
    if(stride===8){
     const a=vertices[p+3],b=vertices[p+4],c=vertices[p+5],d=vertices[p+6],e=vertices[p+7];
     vertices[used+3]=a+(vertices[q+3]-a)*t;
     vertices[used+4]=b+(vertices[q+4]-b)*t;
     vertices[used+5]=c+(vertices[q+5]-c)*t;
     vertices[used+6]=d+(vertices[q+6]-d)*t;
     vertices[used+7]=e+(vertices[q+7]-e)*t;
    }else for(let k=3;k<stride;k++){
     const a=vertices[p+k];vertices[used+k]=a+(vertices[q+k]-a)*t;
    }
    if(crossOuter)outside.push(used);
    if(crossInner)inside.push(used);
    used+=stride;
   }
  }
  if(keepOutside)out.push(rest===poly?poly:savePolygon(rest,vertices));
  else if(outside.length>=3&&cleanPolygon(outside,vertices,stride).length>=3)out.push(savePolygon(outside,vertices));
  if(keepInside)continue;
  rest=inside.length>=3?cleanPolygon(inside,vertices,stride):inside;
  if(rest.length<3){if(out.length===first)out.push(poly);break;}
 }
 arena.used=out.length===first||out.length===first+1&&out[first]===poly?arena.used:used;
}
// Spatial bounds keep both broad phases proportional to the number of triangles,
// including long, thin triangles whose boxes span much of the chunk.
function buildBoundsTree(items){
 const count=items.length, first=items[0];
 let {minX,maxX,minZ,maxZ}=first,minRank=first.row.rank;
 for(let i=1;i<count;i++){
  const t=items[i];
  minX=Math.min(minX,t.minX);maxX=Math.max(maxX,t.maxX);
  minZ=Math.min(minZ,t.minZ);maxZ=Math.max(maxZ,t.maxZ);
  minRank=Math.min(minRank,t.row.rank);
 }
 if(count<=12)return {minX,maxX,minZ,maxZ,minRank,items,left:null,right:null};
 if(maxX-minX>=maxZ-minZ)items.sort((a,b)=>(a.minX+a.maxX)-(b.minX+b.maxX));
 else items.sort((a,b)=>(a.minZ+a.maxZ)-(b.minZ+b.maxZ));
 const middle=count>>1;
 return {minX,maxX,minZ,maxZ,minRank,items:null,
  left:buildBoundsTree(items.slice(0,middle)),right:buildBoundsTree(items.slice(middle))};
}

// Keep a conservative envelope for the filtered suffix. Epsilon crossings
// may extend a piece outside its parent; only leaving the envelope requires
// revisiting candidates from the complete suffix.
function clipIndexed(poly,cutters,arena){
 const pieces=[],children=[];
 const indices=cutters.map((_,i)=>i),bounds=new Float64Array(cutters.length*4);
 for(let i=0;i<cutters.length;i++){
  const c=cutters[i],k=i*4;
  bounds[k]=c.minX-EPS;bounds[k+1]=c.maxX+EPS;
  bounds[k+2]=c.minZ-EPS;bounds[k+3]=c.maxZ+EPS;
 }
 const unlimited={minX:-Infinity,maxX:Infinity,minZ:-Infinity,maxZ:Infinity};
 const within=(p,b)=>p.minX>=b.minX&&p.maxX<=b.maxX&&p.minZ>=b.minZ&&p.maxZ<=b.maxZ;
 function filter(poly,active,first,envelope,index){
  if(!within(poly,envelope)){active=indices;first=index+1;envelope=unlimited;}
  if(active.length-first<=24)return{poly,active,first,envelope};
  const pad=1e-6,minX=Math.max(poly.minX-pad,envelope.minX),maxX=Math.min(poly.maxX+pad,envelope.maxX);
  const minZ=Math.max(poly.minZ-pad,envelope.minZ),maxZ=Math.min(poly.maxZ+pad,envelope.maxZ);
  const near=[];
  for(let i=first;i<active.length;i++){
   const index=active[i],k=index*4;
   if(maxX>=bounds[k]&&minX<=bounds[k+1]&&maxZ>=bounds[k+2]&&minZ<=bounds[k+3])near.push(index);
  }
  return{poly,active:near,first:0,envelope:{minX,maxX,minZ,maxZ}};
 }
 const pending=[{poly,active:indices,first:0,envelope:unlimited}];
 while(pending.length){
  let {poly,active,first,envelope}=pending.pop();
  while(first<active.length){
   const index=active[first++],k=index*4;
   if(poly.maxX<bounds[k]||poly.minX>bounds[k+1]||poly.maxZ<bounds[k+2]||poly.minZ>bounds[k+3])continue;
   children.length=0;
   subtractTriangle(poly,cutters[index],children,arena);
   if(!children.length){poly=null;break;}
   if(children.length===1&&children[0]===poly)continue;
   for(let j=children.length-1;j>0;j--)pending.push(filter(children[j],active,first,envelope,index));
   const child=children[0];
   if(children.length>1||!within(child,envelope))({poly,active,first,envelope}=filter(child,active,first,envelope,index));
   else poly=child;
  }
  if(poly)pieces.push(poly);
 }
 return pieces;
}
function clipTriangle(poly,cutters,arena){
 if(cutters.length>=64)return clipIndexed(poly,cutters,arena);
 let pieces=[poly],next=[];
 for(const cutter of cutters){
  for(const poly of pieces){if(overlaps(poly,cutter))subtractTriangle(poly,cutter,next,arena);else next.push(poly);}
  if(!next.length)return next;
  const old=pieces;pieces=next;next=old;next.length=0;
 }
 return pieces;
}

const GRID_CELL_SIZE=8,GRID_THRESHOLD=64,GRID_MAX_CELLS=16;
let queryStamp=0;
function buildLevelGrid(triangles){
 const cells=new Map(),large=[];
 for(let i=0;i<triangles.length;i++){
  const t=triangles[i];
  const x0=Math.floor(t.minX/GRID_CELL_SIZE),x1=Math.floor(t.maxX/GRID_CELL_SIZE);
  const z0=Math.floor(t.minZ/GRID_CELL_SIZE),z1=Math.floor(t.maxZ/GRID_CELL_SIZE);
  const span=(x1-x0+1)*(z1-z0+1);
  if(!Number.isFinite(span)||span<=0||span>GRID_MAX_CELLS){large.push(t);continue;}
  for(let cx=x0;cx<=x1;cx++){
   for(let cz=z0;cz<=z1;cz++){
    const key=cx+','+cz;
    let list=cells.get(key);
    if(!list){list=[];cells.set(key,list);}
    list.push(t);
   }
  }
 }
 return {kind:'grid',cells,large:large.length?buildBoundsTree(large):null};
}
function testCutter(c,t,out){
 const epsilon=1e-7,legacyCell=8;
 if(c.row.rank>=t.row.rank||c.maxX<t.minX-epsilon||c.minX>t.maxX+epsilon||
    c.maxZ<t.minZ-epsilon||c.minZ>t.maxZ+epsilon||
    Math.abs(c.y-t.y)>Math.max(c.tolerance,t.tolerance))return;
 if(c.maxX<t.minX&&Math.floor(c.maxX/legacyCell)!==Math.floor(t.minX/legacyCell)||
    c.minX>t.maxX&&Math.floor(c.minX/legacyCell)!==Math.floor(t.maxX/legacyCell)||
    c.maxZ<t.minZ&&Math.floor(c.maxZ/legacyCell)!==Math.floor(t.minZ/legacyCell)||
    c.minZ>t.maxZ&&Math.floor(c.minZ/legacyCell)!==Math.floor(t.maxZ/legacyCell))return;
 out.push(c);
}
function queryLevelGrid(grid,t,out){
 const epsilon=1e-7;
 if(grid.large)queryCutters(grid.large,t,out);
 const x0=Math.floor((t.minX-epsilon)/GRID_CELL_SIZE),x1=Math.floor((t.maxX+epsilon)/GRID_CELL_SIZE);
 const z0=Math.floor((t.minZ-epsilon)/GRID_CELL_SIZE),z1=Math.floor((t.maxZ+epsilon)/GRID_CELL_SIZE);
 if(x0===x1&&z0===z1){
  const list=grid.cells.get(x0+','+z0);
  if(list)for(let i=0;i<list.length;i++)testCutter(list[i],t,out);
  return;
 }
 const stamp=++queryStamp;
 for(let cx=x0;cx<=x1;cx++){
  for(let cz=z0;cz<=z1;cz++){
   const list=grid.cells.get(cx+','+cz);
   if(!list)continue;
   for(let i=0;i<list.length;i++){
    const c=list[i];
    if(c._qStamp===stamp)continue;
    c._qStamp=stamp;
    testCutter(c,t,out);
   }
  }
 }
}
// Match the original candidate bounds and cell-seam behavior. Keep candidates
// for the receiver-level morph check even if the tighter clip bound rejects them.
function queryCutters(node,t,out){
 if(node.kind==='grid'){queryLevelGrid(node,t,out);return;}
 const epsilon=1e-7,legacyCell=8;
 if(node.minRank>=t.row.rank||node.maxX<t.minX-epsilon||node.minX>t.maxX+epsilon||
    node.maxZ<t.minZ-epsilon||node.minZ>t.maxZ+epsilon)return;
 if(!node.items){queryCutters(node.left,t,out);queryCutters(node.right,t,out);return;}
 for(const c of node.items){
  if(c.row.rank>=t.row.rank||c.maxX<t.minX-epsilon||c.minX>t.maxX+epsilon||
     c.maxZ<t.minZ-epsilon||c.minZ>t.maxZ+epsilon||
     Math.abs(c.y-t.y)>Math.max(c.tolerance,t.tolerance))continue;
  if(c.maxX<t.minX&&Math.floor(c.maxX/legacyCell)!==Math.floor(t.minX/legacyCell)||
     c.minX>t.maxX&&Math.floor(c.minX/legacyCell)!==Math.floor(t.maxX/legacyCell)||
     c.maxZ<t.minZ&&Math.floor(c.maxZ/legacyCell)!==Math.floor(t.minZ/legacyCell)||
     c.minZ>t.maxZ&&Math.floor(c.minZ/legacyCell)!==Math.floor(t.maxZ/legacyCell))continue;
  out.push(c);
 }
}

// Resolve an immutable assembly before render batching, after physical indices
// have copied their source triangles. Neither anchors nor solids are displaced.
export function* resolveVisibleSurfacesSteps(root,{sliced=true}={}){
 const began=performance.now(),report={version:1,frame:'actual assembly world frame',claims:0,finishedOwners:0,structuralOwners:0,claimTriangles:0,changedMeshes:0,removedSquareMetres:0,receivers:[]};
 root.updateWorldMatrix(true,true);const ox=root.matrixWorld.elements[12],oz=root.matrixWorld.elements[14],meshes=[],references=new Map(),claims=[];
 root.traverse(mesh=>{if(!mesh.isMesh||mesh.isInstancedMesh)return;references.set(mesh.geometry,(references.get(mesh.geometry)??0)+1);const walk=mesh.userData.walkSurface,owner=mesh.userData.visibleSurfaceOwner??(walk&&!walk.footprintOnly?walk:null);if(owner||mesh.userData.buildingVolume)meshes.push({mesh,owner,priority:owner?.priority??100,key:owner?owner.id+':'+mesh.name:'structure:'+mesh.userData.buildingVolume+':'+mesh.name,order:meshes.length});});
 const points=[new Vector3(),new Vector3(),new Vector3()],ids=[0,0,0],normal=new Vector3(),edge=new Vector3();
 let collectWork=0;
 for(const row of meshes){
  if(sliced&&++collectWork>=8){collectWork=0;yield;}
  const {mesh}=row,g=mesh.geometry,p=g.attributes.position,ix=g.index,m=mesh.matrixWorld.elements;
  const start=g.drawRange.start,end=Math.min(ix?.count??p.count,start+g.drawRange.count);
  const input=rawArray(p),indices=ix&&rawArray(ix);
  const sign=Math.sign(mesh.matrixWorld.determinant()),float32=(p.array??p.data?.array) instanceof Float32Array;
  const mx=Math.abs(m[1]),my=Math.abs(m[5]),mz=Math.abs(m[9]);
  const verticalOnly=float32&&!mx&&!mz&&my;
  row.triangles=[];
  row.minX=row.minZ=row.minY=Infinity;
  row.maxX=row.maxZ=row.maxY=-Infinity;
  row.tolerance=0;
  report.claims++;
  if(row.owner)report.finishedOwners++;else report.structuralOwners++;
  for(let at=start;at+2<end;at+=3){
   for(let k=0;k<3;k++){
    const id=ids[k]=indices?indices[at+k]:ix?ix.getX(at+k):at+k;
    const v=points[k],base=id*p.itemSize;
    if(input)transform(v,input[base],input[base+1],input[base+2],m);
    else v.fromBufferAttribute(p,id).applyMatrix4(mesh.matrixWorld);
    v.x-=ox;v.z-=oz;
   }
   const a=points[0],b=points[1],c=points[2];
   normal.subVectors(b,a).cross(edge.subVectors(c,a)).multiplyScalar(sign);
   if(normal.y<=0)continue;
   if(normal.x===0&&normal.z===0){
    if(!(normal.y>1e-12&&normal.y<Infinity))continue;
   }else{
    const length=normal.length();
    if(!(length>1e-12&&normal.y/length>.999999))continue;
   }
   let tolerance=1e-7;
   if(verticalOnly){
    const largest=Math.max(1,Math.abs(p.getY(ids[0])),Math.abs(p.getY(ids[1])),Math.abs(p.getY(ids[2])));
    const error=2**(Math.floor(Math.log2(largest))-23)*my;
    tolerance=Math.max(tolerance,error*2);
   }else if(float32&&(mx||my||mz))for(const id of ids){
    let error=0;
    if(mx)error+=2**(Math.floor(Math.log2(Math.max(1,Math.abs(p.getX(id)))))-23)*mx;
    if(my)error+=2**(Math.floor(Math.log2(Math.max(1,Math.abs(p.getY(id)))))-23)*my;
    if(mz)error+=2**(Math.floor(Math.log2(Math.max(1,Math.abs(p.getZ(id)))))-23)*mz;
    tolerance=Math.max(tolerance,error*2);
   }
   if(!(Math.max(a.y,b.y,c.y)-Math.min(a.y,b.y,c.y)<=tolerance))continue;
   const signed=(((0+a.x*b.z-a.z*b.x)+b.x*c.z-b.z*c.x)+c.x*a.z-c.z*a.x);
   const endX=a.x-c.x,endZ=a.z-c.z;
   if(!Number.isFinite(signed)||Math.abs(signed)<EPS||
      Math.abs(endX)<EPS&&Math.abs(endZ)<EPS){
    surfaceRing([[a.x,a.z],[b.x,b.z],[c.x,c.z]]);
   }
   const t={at,ids:[ids[0],ids[1],ids[2]],points:[[a.x,a.y,a.z],[b.x,b.y,b.z],[c.x,c.y,c.z]],y:a.y/3+b.y/3+c.y/3,tolerance,
    minX:Math.min(a.x,b.x,c.x),maxX:Math.max(a.x,b.x,c.x),minZ:Math.min(a.z,b.z,c.z),maxZ:Math.max(a.z,b.z,c.z),order:0,row,clockwise:signed<0,planes:null};
   row.triangles.push(t);claims.push(t);
   row.minX=Math.min(row.minX,t.minX);row.maxX=Math.max(row.maxX,t.maxX);
   row.minZ=Math.min(row.minZ,t.minZ);row.maxZ=Math.max(row.maxZ,t.maxZ);
   row.minY=Math.min(row.minY,t.y);row.maxY=Math.max(row.maxY,t.y);
   row.tolerance=Math.max(row.tolerance,tolerance);
  }
 }
 report.claimTriangles=claims.length;report.timings={collect:performance.now()-began};if(!claims.length)return{...report,elapsedMs:performance.now()-began};
 const ranked=[...meshes].sort((a,b)=>a.priority-b.priority||(a.key<b.key?-1:a.key>b.key?1:0)||a.order-b.order);
 let order=0;
 for(let i=0;i<ranked.length;i++){
  const row=ranked[i];row.rank=i;
  for(const t of row.triangles)t.order=order++;
 }
 const levels=new Map(),heightCell=.001;
 let maxTolerance=0;
 for(const t of claims){
  const level=Math.floor(t.y/heightCell);
  if(!levels.has(level))levels.set(level,[]);
  levels.get(level).push(t);
  maxTolerance=Math.max(maxTolerance,t.tolerance);
 }
 const heightIndexes=new Map();
 const fallback=maxTolerance/heightCell>10?buildBoundsTree(claims):null;
 if(!fallback)for(const [level,triangles] of levels)heightIndexes.set(level,triangles.length>GRID_THRESHOLD?buildLevelGrid(triangles):buildBoundsTree(triangles));
 const tops=createPlanarIndex(meshes.filter(r=>r.triangles.length),r=>r,{cellSize:32});
 if(sliced)yield;
 const receivers=[];
 let queryWork=0;
 for(const row of meshes){
  if(sliced&&++queryWork>=8){queryWork=0;yield;}
  if(Object.keys(row.mesh.geometry.morphAttributes).length)throw new TypeError('Visible surface receiver cannot have morph targets');
  if(!row.triangles.length||!tops.query(row.minX,row.minZ,row.maxX,row.maxZ).some(c=>{
   const pad=Math.max(c.tolerance,row.tolerance)*(1+1e-12);
   return higher(c,row)&&c.maxY>=row.minY-pad&&c.minY<=row.maxY+pad;
  }))continue;
  const pairs=[],bucketPad=maxTolerance*(1+1e-12);
  for(let ti=0;ti<row.triangles.length;ti++){
   const t=row.triangles[ti];
   if(sliced&&(ti&63)===63)yield;
   const near=[];
   const first=Math.floor((t.y-bucketPad)/heightCell),last=Math.floor((t.y+bucketPad)/heightCell);
   if(fallback)queryCutters(fallback,t,near);
   else for(let level=first;level<=last;level++){
    const index=heightIndexes.get(level);
    if(index)queryCutters(index,t,near);
   }
   if(!near.length)continue;
   near.sort(cutterOrder);
   pairs.push([t,near]);
  }
  if(pairs.length)receivers.push({row,pairs});
 }
 report.timings.compile=performance.now()-began-report.timings.collect;
 for(const {row,pairs} of receivers){
  const {mesh}=row,g=mesh.geometry,attrs=Object.entries(g.attributes),channels=attrs.filter(([name])=>name!=='position');
  const inputs=attrs.map(([,a])=>rawArray(a)),sizes=attrs.map(([,a])=>a.itemSize);
  const channelInputs=channels.map(([,a])=>rawArray(a));
  const inverse=mesh.matrixWorld.clone().invert().elements,point=new Vector3();
  const position=attrs.findIndex(([name])=>name==='position');
  const stride=3+channels.reduce((size,[,a])=>size+a.itemSize,0);
  const arena={stride,vertices:new Float64Array(Math.max(4096,stride*6)),used:0,distances:[],outside:[],insideA:[],insideB:[]};
  const transformed=[];
  const offsets=[];
  for(let j=0,offset=3;j<attrs.length;j++){offsets.push(j===position?0:offset);if(j!==position)offset+=sizes[j];}
  const clipped=new Map();let vertexDelta=0;
  let removed=0;
  let clipWork=0;
  for(const [t,near] of pairs){
   if(sliced&&++clipWork>=16){clipWork=0;yield;}
   arena.used=0;
   for(let k=0;k<3;k++){
    const p=t.points[k];
    arena.vertices[arena.used++]=p[0];arena.vertices[arena.used++]=p[1];arena.vertices[arena.used++]=p[2];
    for(let j=0;j<channels.length;j++){
     const a=channels[j][1],input=channelInputs[j],id=t.ids[k],base=id*a.itemSize;
     for(let c=0;c<a.itemSize;c++)arena.vertices[arena.used++]=input?input[base+c]:a[components[c]](id);
    }
   }
   const packed=[0,stride,2*stride];packed.stable=false;
   packed.minX=t.minX;packed.maxX=t.maxX;packed.minZ=t.minZ;packed.maxZ=t.maxZ;
   const pieces=clipTriangle(packed,near,arena);
   if(pieces.length===1&&pieces[0]===packed)continue;
   const vertices=arena.vertices;
   let remaining=0,count=0;
   for(const poly of pieces){remaining+=polygonArea(poly,vertices);count+=3*(poly.length-2);}
   const delta=area(t.points)-remaining;
   if(delta<=1e-8)continue;
   removed+=delta;
   if(!count){
    clipped.set(t.at,removedTriangle);
    vertexDelta-=3;
    continue;
   }
   const output=sizes.map(size=>new Float32Array(count*size));
   let dest=0;
   for(const poly of pieces){
    for(let i=0;i<poly.length;i++){
     const v=poly[i],at=3*i;
     transform(point,vertices[v]+ox,vertices[v+1],vertices[v+2]+oz,inverse);
     transformed[at]=point.x;transformed[at+1]=point.y;transformed[at+2]=point.z;
    }
    for(let i=1;i+1<poly.length;i++)for(let corner=0;corner<3;corner++){
     const k=corner===0?0:i+corner-1,v=poly[k],at=3*k;
     const target=output[position],base=dest*sizes[position];
     target[base]=transformed[at];target[base+1]=transformed[at+1];target[base+2]=transformed[at+2];
     for(let j=0;j<attrs.length;j++){
      if(j===position)continue;
      const size=sizes[j],target=output[j],base=dest*size,from=v+offsets[j];
      for(let c=0;c<size;c++)target[base+c]=vertices[from+c];
     }
     dest++;
    }
   }
   clipped.set(t.at,{output,count});
   vertexDelta+=count-3;
  }
  if(!clipped.size)continue;
  const start=g.drawRange.start,end=Math.min(g.index?.count??g.attributes.position.count,start+g.drawRange.count);
  const vertexCount=Math.floor((end-start)/3)*3+vertexDelta;
  const values=attrs.map(([,a])=>new Float32Array(vertexCount*a.itemSize)),groups=[];
  const sourceIndex=g.index,indexArray=sourceIndex&&rawArray(sourceIndex);
  const orderedGroups=g.groups.every((group,i)=>i===0||group.start>=g.groups[i-1].start+g.groups[i-1].count);
  let groupIndex=0;
  let vertex=0;
  for(let at=start;at+2<end;at+=3){
   const first=vertex,clip=clipped.get(at);
   if(clip){
    if(clip.count)for(let j=0;j<attrs.length;j++)values[j].set(clip.output[j],vertex*sizes[j]);
    vertex+=clip.count;
   }else for(let k=0;k<3;k++){
    const id=indexArray?indexArray[at+k]:sourceIndex?sourceIndex.getX(at+k):at+k;
    for(let j=0;j<attrs.length;j++){
     const size=sizes[j],dest=vertex*size,value=values[j],input=inputs[j];
     if(input){
      const from=id*size;
      for(let c=0;c<size;c++)value[dest+c]=input[from+c];
     }else{
      const a=attrs[j][1];
      for(let c=0;c<size;c++)value[dest+c]=a[components[c]](id);
     }
    }
    vertex++;
   }
   if(g.groups.length&&vertex>first){
    let group;
    if(orderedGroups){
     while(groupIndex<g.groups.length&&at>=g.groups[groupIndex].start+g.groups[groupIndex].count)groupIndex++;
     const candidate=g.groups[groupIndex];
     if(candidate&&at>=candidate.start)group=candidate;
    }else group=g.groups.find(s=>at>=s.start&&at<s.start+s.count);
    const materialIndex=group?.materialIndex??0,last=groups.at(-1);
    if(last?.materialIndex===materialIndex)last.count+=vertex-first;
    else groups.push({start:first,count:vertex-first,materialIndex});
   }
  }
  const next=new BufferGeometry();attrs.forEach(([name,a],i)=>next.setAttribute(name,new BufferAttribute(values[i],a.itemSize)));for(const group of groups)next.addGroup(group.start,group.count,group.materialIndex);next.computeBoundingBox();next.computeBoundingSphere();
  const changedTriangles=clipped.size;
  next.userData={...g.userData};next.name=g.name;mesh.geometry=next;
  references.set(g,references.get(g)-1);if(references.get(g)===0)g.dispose();
  const evidence={name:mesh.name,id:row.owner?.id??mesh.userData.buildingVolume,kind:row.owner?'finish':'structure',changedTriangles,removedSquareMetres:removed};mesh.userData.visibleSurfaceResolution=evidence;report.receivers.push(evidence);report.changedMeshes++;report.removedSquareMetres+=removed;
 }
 report.timings.resolve=performance.now()-began-report.timings.collect-report.timings.compile;return{...report,elapsedMs:performance.now()-began};
}

export function resolveVisibleSurfaces(root){
 return resolveVisibleSurfacesSteps(root,{sliced:false}).next().value;
}
