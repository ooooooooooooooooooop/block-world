import * as THREE from 'three';
import {createPlanarIndex} from './planar-index.mjs';
import {createSurfaceOpenings,compileConvexCoverageClip,uncoveredConvexFootprint} from './surface-openings.mjs';
import {footprintClearance} from './space-boundaries.mjs';
const CONTACT_EPSILON=1e-6;
const groundStride=14;

// Keep the exact transformed coordinates in blocks and materialize only the
// faces selected by the spatial query.
function supportStore(identity,offsetBit){
 const rows=[],metadata=[],recent=new Map(),blockSize=1024;
 const bounds={};
 function add(meta,p,tolerance){
  const id=metadata.length,offset=(id%blockSize)*groundStride;
  if(offset===0)rows.push(new Float64Array(blockSize*groundStride));
  const row=rows.at(-1);
  row.set(p,offset);
  row[offset+9]=tolerance;
  row[offset+10]=Math.min(p[0],p[3],p[6]);row[offset+11]=Math.max(p[0],p[3],p[6]);
  row[offset+12]=Math.min(p[2],p[5],p[8]);row[offset+13]=Math.max(p[2],p[5],p[8]);
  metadata.push(meta);
 }
 function readBounds(id,pad=false){
  const offset=(id%blockSize)*groundStride,row=rows[Math.floor(id/blockSize)],epsilon=pad?row[offset+9]:0;
  bounds.minX=row[offset+10]-epsilon;bounds.maxX=row[offset+11]+epsilon;
  bounds.minZ=row[offset+12]-epsilon;bounds.maxZ=row[offset+13]+epsilon;
  return bounds;
 }
 function read(id){
  const cached=recent.get(id);
  if(cached)return cached;
  const offset=(id%blockSize)*groundStride,row=rows[Math.floor(id/blockSize)];
  const record={metadata:metadata[id],contactTolerance:row[offset+9],
   minX:row[offset+10],maxX:row[offset+11],minZ:row[offset+12],maxZ:row[offset+13],
   a:[row[offset],row[offset+1],row[offset+2]],b:[row[offset+3],row[offset+4],row[offset+5]],
   c:[row[offset+6],row[offset+7],row[offset+8]]};
  Object.defineProperty(record,identity,{value:id*2+offsetBit});
  recent.set(id,record);
  if(recent.size>512)recent.delete(recent.keys().next().value);
  return record;
 }
 return {add,read,readBounds,metadata,clear(){rows.length=0;metadata.length=0;recent.clear();}};
}

// Mark the real tread/deck, not a second approximation of its height. A factory
// keeps its own source geometry and style; this common consumer extracts only
// upward-facing support. Build before static merging or floating-origin rebasing.
export function walkSurface(mesh,metadata){
 if(!mesh?.isMesh||typeof metadata?.id!=='string'||!metadata.id)throw new TypeError('Invalid walking surface');
 const material=mesh.material?.userData?.pixelSurface??mesh.material?.map?.userData?.pixelSurface;
 mesh.userData.walkSurface={priority:1,...(typeof material==='string'?{material}:{}),...metadata};return mesh;
}
// A structural solid may supply occupancy without becoming a standing surface.
// Use the same finished-mesh extraction as a tread; never retype its height.
export function walkSolid(mesh,metadata){
 if(!mesh?.isMesh||typeof metadata?.id!=='string'||!metadata.id)throw new TypeError('Invalid walking solid');
 mesh.userData.walkSolid={...metadata};return mesh;
}

// Most ground triangles use plain Float32 positions. Transform into scratch
// space and allocate only the accepted support records. Keep Three's matrix
// expression and the original winding and contact-quantum arithmetic.
function extractFloatSupports(p,indices,start,end,metadata,m,orientation,horizontalGain,out,points){
 const array=p.array,order=indices?.array;
 for(let i=start;i<end;i+=3){
  let magnitude=1;
  for(let k=0;k<3;k++){
   const j=(order?order[i+k]:i+k)*3,x=array[j],y=array[j+1],z=array[j+2];
   magnitude=Math.max(magnitude,Math.abs(x),Math.abs(y),Math.abs(z));
   const w=1/(m[3]*x+m[7]*y+m[11]*z+m[15]),offset=k*3;
   points[offset]=(m[0]*x+m[4]*y+m[8]*z+m[12])*w;
   points[offset+1]=(m[1]*x+m[5]*y+m[9]*z+m[13])*w;
   points[offset+2]=(m[2]*x+m[6]*y+m[10]*z+m[14])*w;
  }
  const ax=points[0],ay=points[1],az=points[2],bx=points[3],by=points[4],bz=points[5],cx=points[6],cy=points[7],cz=points[8];
  const ux=bx-ax,uy=by-ay,uz=bz-az,vx=cx-ax,vy=cy-ay,vz=cz-az;
  const nx=(uy*vz-uz*vy)*orientation,ny=(uz*vx-ux*vz)*orientation,nz=(ux*vy-uy*vx)*orientation;
  const length=Math.sqrt(nx*nx+ny*ny+nz*nz);
  if(length<1e-10||ny/length<.5)continue;
  for(let j=0;j<9;j++)if(!Number.isFinite(points[j]))throw new RangeError('Non-finite walking surface');
  const contactTolerance=Math.max(CONTACT_EPSILON,2**(Math.floor(Math.log2(magnitude))-23)*horizontalGain);
  out.add(metadata,points,contactTolerance);
 }
}

export function* createWalkSurfaceIndexSteps(root,{fastWalkExtraction=true,compactWalkContacts=true,sliced=true}={}){
 root.updateWorldMatrix(true,true);
 const identity=Symbol('walking support'),surface=supportStore(identity,0),ground=supportStore(identity,1);
 const obstacles=[],contactGroups=new Map(),v=[new THREE.Vector3(),new THREE.Vector3(),new THREE.Vector3()],ab=new THREE.Vector3(),ac=new THREE.Vector3();
 const scratchNormal=new THREE.Vector3();
 const scratchPoints=new Float64Array(9);
 const vertexIds=[0,0,0];
 const walkMeshes=[];
 root.traverse(mesh=>{if(mesh.userData.walkSurface||mesh.userData.walkSolid)walkMeshes.push(mesh);});
 for(let mi=0;mi<walkMeshes.length;mi++){
  const mesh=walkMeshes[mi];
  const metadata=mesh.userData.walkSurface,solid=mesh.userData.walkSolid??(metadata?.solid?metadata:null);if(!metadata&&!solid)continue;
  const p=mesh.geometry?.attributes.position,indices=mesh.geometry?.index;
  if(!p||mesh.isInstancedMesh)throw new TypeError('Unsupported walking geometry: '+(metadata??solid).id);
  let extrusion=null,bottom=null,bottomIds=null,columnPoints=null,profiled=false;
  if(solid){
   profiled=solid.mode==='profiled-solid';
   if(!profiled&&(!['BoxGeometry','ExtrudeGeometry'].includes(mesh.geometry.type)||mesh.geometry.type==='ExtrudeGeometry'&&mesh.geometry.parameters.options.bevelEnabled!==false))throw new TypeError('Walking solid must be a box or unbevelled vertical extrusion');
   mesh.geometry.computeBoundingBox();const box=mesh.geometry.boundingBox,centre=box.getCenter(new THREE.Vector3()).applyMatrix4(mesh.matrixWorld),size=box.getSize(new THREE.Vector3()),a=new THREE.Vector3(),b=new THREE.Vector3(),c=new THREE.Vector3();
   mesh.matrixWorld.extractBasis(a,b,c);
   if(Math.abs(a.y)+Math.abs(c.y)+Math.abs(b.x)+Math.abs(b.z)>1e-7||Math.abs(a.dot(c))>1e-7)throw new RangeError('Walking solid is not a vertical extrusion');
   const width=a.length()*size.x,depth=c.length()*size.z,height=b.length()*size.y;a.normalize();
   // Float32 box vertices can overlap an adjacent riser by a few nanometres.
   // Treat exact contact consistently on every axis, keeping interiors solid.
   const bounds={minY:centre.y-height/2,maxY:centre.y+height/2-CONTACT_EPSILON,kind:mesh.userData.walkSolid?.kind??'walking-solid',spaceId:solid.id};
   if(mesh.geometry.type==='BoxGeometry')obstacles.push({x:centre.x,z:centre.z,alongX:a.x,alongZ:a.z,halfAlong:Math.max(0,width/2-CONTACT_EPSILON),halfAcross:Math.max(0,depth/2-CONTACT_EPSILON),...bounds});
   else{
    extrusion={...bounds,bedId:solid.bedId,component:solid.component,source:solid.source,walkableCap:Boolean(solid.walkableCap??(metadata&&!metadata.footprintOnly)),footContactSkin:solid.footContactSkin??0};
    if(profiled){
     columnPoints=[];
     bottomIds=new Uint32Array(p.count);bottom=new Float64Array(p.count);
     const columns=new Map();
     const point=new THREE.Vector3();
     for(let i=0;i<p.count;i++){
      point.fromBufferAttribute(p,i).applyMatrix4(mesh.matrixWorld);
      const key=`${point.x.toFixed(7)},${point.z.toFixed(7)}`;
      let column=columns.get(key);
      if(column===undefined){column=columns.size;columns.set(key,column);bottom[column]=point.y;}
      else bottom[column]=Math.min(bottom[column],point.y);
      bottomIds[i]=column;
     }
    }
   }
  }
  if(!metadata&&!extrusion)continue;
  const count=indices?.count??p.count,start=mesh.geometry.drawRange.start,end=Math.min(count,start+mesh.geometry.drawRange.count),orientation=Math.sign(mesh.matrixWorld.determinant());
  const matrix=mesh.matrixWorld.elements,horizontalGain=Math.max(Math.abs(matrix[0])+Math.abs(matrix[4])+Math.abs(matrix[8]),Math.abs(matrix[2])+Math.abs(matrix[6])+Math.abs(matrix[10])),quantized=(p.array??p.data?.array) instanceof Float32Array;
  if(fastWalkExtraction&&!extrusion&&metadata&&p.isBufferAttribute&&p.array instanceof Float32Array&&!p.normalized&&p.itemSize===3&&
   (!indices||indices.isBufferAttribute&&!indices.normalized&&!indices.isFloat16BufferAttribute&&indices.itemSize===1)){
   extractFloatSupports(p,indices,start,end,metadata,matrix,orientation,horizontalGain,metadata.footprintOnly?ground:surface,scratchPoints);
   if(sliced&&((mi&3)===3||(end-start)>768))yield;
   continue;
  }
  const capRecords=[];
  const contactMetadata=metadata&&extrusion?.walkableCap?{...metadata,stepCap:metadata.public!==false,solidId:solid.id}:metadata;
  for(let i=start;i<end;i+=3){
   let contactTolerance=CONTACT_EPSILON,maxMagnitude=1;
   for(let k=0;k<3;k++){
    const id=vertexIds[k]=indices?indices.getX(i+k):i+k;
    const point=v[k].fromBufferAttribute(p,id);
    if(quantized){
     const magnitude=Math.max(1,Math.abs(point.x),Math.abs(point.y),Math.abs(point.z));
     if(fastWalkExtraction)maxMagnitude=Math.max(maxMagnitude,magnitude);
     else contactTolerance=Math.max(contactTolerance,2**(Math.floor(Math.log2(magnitude))-23)*horizontalGain);
    }
    point.applyMatrix4(mesh.matrixWorld);
   }
   ab.subVectors(v[1],v[0]);ac.subVectors(v[2],v[0]);
   const normal=(fastWalkExtraction?scratchNormal:new THREE.Vector3()).crossVectors(ab,ac).multiplyScalar(orientation);
   const length=normal.length(),up=normal.y/length;
   if(length<1e-10||up<(extrusion&&profiled?1e-7:.5))continue;
   if(fastWalkExtraction&&quantized)contactTolerance=Math.max(contactTolerance,2**(Math.floor(Math.log2(maxMagnitude))-23)*horizontalGain);
   for(const {x,y,z} of v)if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z))throw new RangeError('Non-finite walking surface');
   const [a,b,c]=v;
   if(extrusion){
    if(!profiled&&Math.max(a.y,b.y,c.y)-Math.min(a.y,b.y,c.y)>1e-5)throw new RangeError('Walking extrusion must have horizontal caps');
    const triangle=v.map(({x,z},i)=>{
     if(!columnPoints)return [x,z];
     const column=bottomIds[vertexIds[i]],old=columnPoints[column];
     if(old && Object.is(old[0],x) && Object.is(old[1],z))return old;
     return columnPoints[column]=[x,z];
    });
    const record={minY:extrusion.minY,maxY:extrusion.maxY,kind:extrusion.kind,spaceId:extrusion.spaceId,
     bedId:extrusion.bedId,component:extrusion.component,source:extrusion.source,walkableCap:extrusion.walkableCap,
     footContactSkin:extrusion.footContactSkin,contactTolerance,x:(a.x+b.x+c.x)/3,z:(a.z+b.z+c.z)/3,triangle};
    if(profiled){
     const loA=bottom[bottomIds[vertexIds[0]]],loB=bottom[bottomIds[vertexIds[1]]],loC=bottom[bottomIds[vertexIds[2]]];
     if(!Number.isFinite(loA)||!Number.isFinite(loB)||!Number.isFinite(loC)||
        loA>a.y+1e-7||loB>b.y+1e-7||loC>c.y+1e-7||
        loA>=a.y-1e-7&&loB>=b.y-1e-7&&loC>=c.y-1e-7)throw new RangeError('Profiled solid needs a finite vertical thickness: '+solid.id);
     record.heightTriangle={bottom:[loA,loB,loC],top:[a.y,b.y,c.y]};
     record.minY=Math.min(loA,loB,loC);record.maxY=Math.max(a.y,b.y,c.y)-CONTACT_EPSILON;
    }
    obstacles.push(record);
    if(profiled&&record.walkableCap)capRecords.push({obstacle:record,points:compactWalkContacts?null:[a.toArray(),b.toArray(),c.toArray()],
     slope:Math.hypot(normal.x,normal.z)/normal.y});
   }
   if(!metadata||up<.5)continue;
   a.toArray(scratchPoints,0);b.toArray(scratchPoints,3);c.toArray(scratchPoints,6);
   (metadata.footprintOnly?ground:surface).add(contactMetadata,scratchPoints,contactTolerance);
  }
  // A foot spanning a crease also touches the adjoining cap's slope. Keep
  // contacts local to the actual shared edge/vertex of this same solid;
  // an unrelated storey, rail or distant steep segment supplies no allowance.
  if(capRecords.length){
   const key=solid?.contactGroup??mesh,group=contactGroups.get(key)??{records:[],shared:Boolean(solid?.contactGroup)};
   for(const record of capRecords)group.records.push(record);
   contactGroups.set(key,group);
  }
  if(sliced&&((mi&3)===3||(end-start)>768))yield;
 }
 // One finished ground section may be authored as several affine meshes.
 // Share contact slopes only at their identical world-space edges/vertices
 // within an explicitly declared group, preserving unrelated floors and rails.
 for(const {records,shared} of contactGroups.values()){
  if(sliced)yield;
  const contacts=new Map(),keys=points=>points.map(p=>p.map(n=>n.toFixed(7)).join(',')).sort().join('/');
  const vertexIds=new Map();
  const parent=records.map((_,i)=>i),find=i=>parent[i]===i?i:(parent[i]=find(parent[i]));
  for(const [i,row] of records.entries()){
   if(!shared)row.contacts=[];
   const {triangle,heightTriangle}=row.obstacle;
   const vertexKeys=compactWalkContacts?triangle.map(([x,z],i)=>{
    const key=`${x.toFixed(7)},${heightTriangle.top[i].toFixed(7)},${z.toFixed(7)}`;
    let id=vertexIds.get(key);
    if(id===undefined){id=vertexIds.size;vertexIds.set(key,id);}
    return id;
   }):null;
   for(let j=0;j<3;j++){
    const next=(j+1)%3;
    for(let k=0;k<2;k++){
     let key;
     if(!vertexKeys)key=keys(k?[row.points[j],row.points[next]]:[row.points[j]]);
     else if(!k)key=-1-vertexKeys[j];
     else{
      const a=vertexKeys[j],b=vertexKeys[next];
      const lo=Math.min(a,b),hi=Math.max(a,b);
      // Distinguish undirected edges from negative vertex keys.
      key=hi*(hi+1)/2+lo;
      if(!Number.isSafeInteger(key))key=lo+'/'+hi;
     }
     const old=contacts.get(key);
     if(!old)contacts.set(key,{a:triangle[j],b:triangle[k?next:j],slope:row.slope,owner:i});
     else{old.slope=Math.max(old.slope,row.slope);if(shared)parent[find(i)]=find(old.owner);}
     if(!shared)row.contacts.push(key);
    }
   }
  }
  const components=new Map();
  if(shared)for(const contact of contacts.values()){
   const id=find(contact.owner);
   let component=components.get(id);
   if(!component)components.set(id,component={contacts:[],maxSlope:0});
   component.contacts.push(contact);
   component.maxSlope=Math.max(component.maxSlope,contact.slope);
  }
  // A body can span several thin flat fan triangles before touching a slope.
  // The contact query still limits allowance to an edge within that body's
  // radius; disconnected islands and other levels are separate components.
  for(const [i,row]of records.entries()){
   const minSlope=row.slope+1e-5;
   if(shared){
    const component=components.get(find(i));
    if(component.maxSlope>minSlope){
     row.obstacle.footSlopeContacts=component.contacts;
     row.obstacle.footSlopeMin=minSlope;
    }
   }else{
    const nearby=row.contacts.map(key=>contacts.get(key)).filter(contact=>contact.slope>minSlope);
    if(nearby.length)row.obstacle.footSlopeContacts=nearby;
   }
  }
 }
 contactGroups.clear();
 // Large DEM/road triangles complete a threshold's body support. They do not
 // override the existing road/terrain height resolver or create place labels.
 // A separate coarse index avoids replicating each DEM triangle in 8m cells.
 const fineGround=[],coarseGround=[];
 for(let id=0;id<ground.metadata.length;id++){
  const t=ground.readBounds(id);
  (Math.max(t.maxX-t.minX,t.maxZ-t.minZ)<=8?fineGround:coarseGround).push(id);
 }
 const groundBounds=id=>ground.readBounds(id,true);
 const surfaceIds=new Uint32Array(surface.metadata.length);
 for(let id=0;id<surfaceIds.length;id++)surfaceIds[id]=id;
 if(sliced)yield;
 let index=createPlanarIndex(surfaceIds,id=>surface.readBounds(id,true),{cellSize:8,packed:true});
 if(sliced)yield;
 let groundIndex=createPlanarIndex(coarseGround,groundBounds,{cellSize:64,packed:true}),
  fineGroundIndex=createPlanarIndex(fineGround,groundBounds,{cellSize:4,packed:true}),disposed=false;
 const queries=indices=>{
 const footprintPatches=(x,z,radius,referenceHeight,maxStep=.72,acceptSurface=()=>true)=>{
  if(disposed)return[];
  const minX=x-radius,minZ=z-radius,maxX=x+radius,maxZ=z+radius;
  const groundIds=[...(indices.ground?.query(minX,minZ,maxX,maxZ)??[]),...(indices.fine?.query(minX,minZ,maxX,maxZ)??[])];
  const surfaceIds=indices.surface?.query(minX,minZ,maxX,maxZ)??[];
  return [...surfaceIds.map(surface.read),...groundIds.map(ground.read)].filter(t=>{
   if(!acceptSurface(t.metadata))return false;
   if(maxStep===Infinity&&Number.isFinite(referenceHeight))return true;
   const {a,b,c}=t,bx=b[0]-a[0],bz=b[2]-a[2],cx=c[0]-a[0],cz=c[2]-a[2],den=bx*cz-bz*cx;
   const u=((x-a[0])*cz-(z-a[2])*cx)/den,w=(bx*(z-a[2])-bz*(x-a[0]))/den;
   return Math.abs(a[1]+u*(b[1]-a[1])+w*(c[1]-a[1])-referenceHeight)<=maxStep;
  });
 };
 return {
  candidates(x,z){
   if(disposed||!surface.metadata.length||![x,z].every(Number.isFinite))return[];
   const found=[];
   for(const id of indices.surface?.query(x,z)??[]){
    const t=surface.read(id);
    const tolerance=t.contactTolerance??CONTACT_EPSILON;
    if(x<t.minX-tolerance||x>t.maxX+tolerance||z<t.minZ-tolerance||z>t.maxZ+tolerance)continue;
    const {a,b,c}=t,dx=x-a[0],dz=z-a[2],bx=b[0]-a[0],bz=b[2]-a[2],cx=c[0]-a[0],cz=c[2]-a[2],den=bx*cz-bz*cx;
    const u=(dx*cz-dz*cx)/den,w=(bx*dz-bz*dx)/den;
    // Centre support uses the same stored mesh quantum as the body footprint.
    // Barycentric tolerances must be distances, not a fixed fraction of an
    // arbitrarily long or narrow triangle.
    const area=Math.abs(den);
    if(u*area>=-tolerance*Math.hypot(cx,cz)&&w*area>=-tolerance*Math.hypot(bx,bz)&&(1-u-w)*area>=-tolerance*Math.hypot(cx-bx,cz-bz))found.push({...t.metadata,y:a[1]+u*(b[1]-a[1])+w*(c[1]-a[1])});
   }
   return found;
  },
  stepCaps(x,z,radius){return disposed?[]:
   indices.surface?.query(x-radius,z-radius,x+radius,z+radius).filter(id=>surface.metadata[id].stepCap).map(surface.read)??[];},
  footprintPatches,
 };
 };
 const indices={surface:index,ground:groundIndex,fine:fineGroundIndex},allQueries=queries(indices);
 return {
  ...allQueries,obstacles,
  within(...bounds){
   if(disposed)return null;
   const surface=index.within(...bounds),ground=groundIndex.within(...bounds),fine=fineGroundIndex.within(...bounds);
   return surface||ground||fine?queries({surface,ground,fine}):null;
  },
  // This compiler owns only immutable support triangles. Environment collision
  // and standing selection remain fresh callers; disposal invalidates queries.
  compileFootprint({originX=0,originZ=0,acceptSurface=()=>true}={}){
   if(disposed)throw new Error('Walking surface index is disposed');
   const began=performance.now(),selected=[];
   for(const store of [surface,ground]){
    for(const [id,metadata] of store.metadata.entries())if(acceptSurface(metadata))selected.push(store.read(id));
   }
   const key=t=>t[identity]??t,ids=new Map(selected.map((t,i)=>[key(t),String(i)]));
   const coverage=createSurfaceOpenings(selected.map((t,i)=>({id:String(i),layers:['support'],polygon:supportContactRing(t,originX,originZ)}))).compileCoverage({layer:'support'});
   const triangleCount=selected.length,compileMs=performance.now()-began;let queries=0;
   return{fits(x,z,referenceHeight,radius,{maxStep=.72,patchSource=allQueries}={}){
    validateFootprint(x,z,referenceHeight,radius,maxStep);queries++;if(disposed)return false;
    const r=radius/Math.cos(Math.PI/12),patches=patchSource?.footprintPatches(x,z,r,referenceHeight,maxStep,acceptSurface).filter(t=>ids.has(key(t)))??[];
    if(!patches.length)return false;
    return coverage.uncoveredArea(footprintPositions(x-originX,z-originZ,r),{ids:patches.map(t=>ids.get(key(t)))})<1e-7;
   },evidence:()=>({...coverage.evidence(),triangles:triangleCount,compileMs,queries,disposed,originX,originZ})};
  },
  evidence:()=>({triangles:surface.metadata.length,surfaces:new Set(surface.metadata.map(m=>m.id)).size,groundTriangles:ground.metadata.length,fineGroundTriangles:fineGround.length,solids:obstacles.length,cells:index?.evidence().cells??0,groundCells:groundIndex?.evidence().cells??0,fineGroundCells:fineGroundIndex?.evidence().cells??0,disposed}),
  dispose(){surface.clear();ground.clear();fineGround.length=0;coarseGround.length=0;obstacles.length=0;index=indices.surface=null;groundIndex=indices.ground=null;fineGroundIndex=indices.fine=null;disposed=true;}
 };
}

export function createWalkSurfaceIndex(root,options={}){
 return createWalkSurfaceIndexSteps(root,{...options,sliced:false}).next().value;
}

// A clipped Float32 mesh may leave sub-millimetre seams between adjacent
// triangles. Expand support by its stored coordinate quantum in the world
// frame; bevelled corners bound the contact region even for thin triangles.
function supportContactRing(t,x,z){
 const points=[t.a,t.b,t.c].map(p=>[p[0]-x,p[2]-z]),cross=(points[1][0]-points[0][0])*(points[2][1]-points[0][1])-(points[1][1]-points[0][1])*(points[2][0]-points[0][0]);if(cross<0)points.reverse();
 const normals=points.map((p,i)=>{const q=points[(i+1)%3],dx=q[0]-p[0],dz=q[1]-p[1],length=Math.hypot(dx,dz);return[dz/length,-dx/length];}),tolerance=t.contactTolerance??CONTACT_EPSILON;
 return points.flatMap((p,i)=>[normals[(i+2)%3],normals[i]].map(n=>[p[0]+n[0]*tolerance,p[1]+n[1]*tolerance]));
}

// Each coverage query still selects its own height-compatible finished faces.
// Only the convex contact hulls and their normalized clip planes are reused.
export function createWalkFootprintQuery(entry,originX,originZ){
 const clips=new WeakMap();
 return (x,z,referenceHeight,radius,maxStep)=>{
  validateFootprint(x,z,referenceHeight,radius,maxStep);
  const r=radius/Math.cos(Math.PI/12);
  const patches=entry.walkSurfaceIndex.footprintPatches(x,z,r,referenceHeight,maxStep);
  if(!patches.length)return false;
  const selected=patches.map(t=>{
   let clip=clips.get(t);
   if(clip===undefined){
    clip=compileConvexCoverageClip(supportContactRing(t,originX,originZ));
    clips.set(t,clip);
   }
   return clip;
  });
  if(selected.includes(null))return walkFootprintFits([entry],x,z,referenceHeight,radius,{maxStep});
  const area=uncoveredConvexFootprint(footprintPositions(x-originX,z-originZ,r),selected);
  // At the area threshold, keep the original query-relative frame.
  if(area>=1e-8&&area<=1e-6)return walkFootprintFits([entry],x,z,referenceHeight,radius,{maxStep});
  return area<1e-7;
 };
}

// Subtract the union of the actual finished support triangles from a
// circumscribed footprint. Holes and other levels remain unsupported; checking
// only a centre or a few perimeter points could bridge a missing floor.
export function walkFootprintFits(entries,x,z,referenceHeight,radius,{maxStep=.72,acceptSurface=()=>true}={}){
 validateFootprint(x,z,referenceHeight,radius,maxStep);
 const sides=12,r=radius/Math.cos(Math.PI/sides),patches=[];
 for(const e of entries)patches.push(...(e.walkSurfaceIndex?.footprintPatches(x,z,r,referenceHeight,maxStep,acceptSurface)??[]).filter(t=>acceptSurface(t.metadata)));
 if(!patches.length)return false;
 const floors=createSurfaceOpenings(patches.map((t,i)=>({id:String(i),layers:['support'],polygon:supportContactRing(t,x,z)})));
 const positions=footprintPositions(0,0,r);
 return floors.uncoveredArea(positions,{layer:'support'})<1e-7;
}

// A body's leading foot can meet a tread before its centre enters that face.
// Use only finished, public, solid caps that actually intersect the footprint;
// a nearby roof, wall or the far side of a floor opening is not a step.
function contactCapHeight(t,{x,z}){
  const {a,b,c}=t,ux=b[0]-a[0],uz=b[2]-a[2],vx=c[0]-a[0],vz=c[2]-a[2],det=ux*vz-uz*vx;
  const u=((x-a[0])*vz-(z-a[2])*vx)/det,v=(ux*(z-a[2])-uz*(x-a[0]))/det;
  let y=a[1]+u*(b[1]-a[1])+v*(c[1]-a[1]);
  if(u<0||v<0||u+v>1){let distance=Infinity;for(const[p,q]of[[a,b],[b,c],[c,a]]){const dx=q[0]-p[0],dz=q[2]-p[2],s=Math.max(0,Math.min(1,((x-p[0])*dx+(z-p[2])*dz)/(dx*dx+dz*dz))),d=Math.hypot(x-p[0]-dx*s,z-p[2]-dz*s);if(d<distance){distance=d;y=p[1]+(q[1]-p[1])*s;}}}
  return y;
}

export function walkStepContact(entries,from,to,{radius,maxStep=.72,baseY=from.y,clearSweep,clearDescent=null,onCandidate=null}={}){
 if(!(radius>0&&maxStep>0)||typeof clearSweep!=='function')throw new TypeError('Step contact needs a body and swept clearance');
 const owners=Array.from(entries),contacts=[];
 for(const entry of owners)for(const t of entry.walkSurfaceIndex?.stepCaps?.(to.x,to.z,radius)??[]){
  if(!t.metadata.stepCap||!t.metadata.solidId||footprintClearance({triangle:[t.a,t.b,t.c].map(p=>[p[0],p[2]])},to.x,to.z)>=radius)continue;
  const y=contactCapHeight(t,to);
  // Continuous bridge caps are not arbitrary stair risers. Their declared lip
  // bounds leading-foot contact; real authored treads retain their own policy.
  const riseLimit=Math.min(maxStep,t.metadata.maxLeadingRise??maxStep);
  if(y>baseY+1e-5&&y-baseY<=riseLimit&&Math.abs(y-from.y)<=maxStep)contacts.push({y,solidId:t.metadata.solidId});
 }
  for(const contact of contacts.sort((a,b)=>a.y-b.y)){
  if(!walkFootprintFits(owners,from.x,from.z,baseY,radius,{maxStep})){onCandidate?.({...contact,reason:'unsupported-start-footprint'});continue;}
  if(!walkFootprintFits(owners,to.x,to.z,baseY,radius,{maxStep})){onCandidate?.({...contact,reason:'unsupported-target-footprint'});continue;}
  const allowedCaps=new Set(contacts.filter(c=>c.y<=contact.y+1e-5).map(c=>c.solidId));
  if(clearSweep({...to,y:contact.y},allowedCaps))return{...contact,kind:'leading-foot-step',supportReferenceY:baseY};
  onCandidate?.({...contact,reason:'swept-body-blocked'});
  }
  // A trailing foot on a closed tread must clear the nosing before descending.
  // A diagonal feet sweep would enter that nosing midway through the probe,
  // even when both poses are clear. Hold the upper height, then lower at the
  // destination, checking both complete body envelopes against existing solids.
  if(clearDescent&&from.y>baseY+1e-5&&from.y-baseY<=maxStep){
   for(const entry of owners)for(const t of entry.walkSurfaceIndex?.stepCaps?.(from.x,from.z,radius)??[]){
    const triangle=[t.a,t.b,t.c].map(p=>[p[0],p[2]]);
    if(footprintClearance({triangle},from.x,from.z)>=radius)continue;
    const {steppedTread,maxLeadingRise}=t.metadata;
    // A sloped bridge kerb can obstruct a diagonal descent even when
    // both standing poses fit. Check the finished cap at the starting feet.
    const capY=steppedTread?t.a[1]:contactCapHeight(t,from);
    const onTread=steppedTread&&Math.abs(capY-from.y)<=1e-5;
    const onLowCap=Number.isFinite(maxLeadingRise)&&from.y-baseY<=maxLeadingRise&&
      Number.isFinite(capY)&&Math.abs(capY-from.y)<=1e-5;
    if(!onTread&&!onLowCap)continue;
    if(walkFootprintFits(owners,to.x,to.z,baseY,radius,{maxStep})&&clearDescent({...to,y:baseY}))return{y:baseY,solidId:t.metadata.solidId,kind:'trailing-foot-release',supportReferenceY:baseY};
    break;
   }
  }
  return null;
}
function validateFootprint(x,z,y,radius,maxStep){if(![x,z,y,radius,maxStep].every(Number.isFinite)||radius<=0||maxStep<0)throw new RangeError('Invalid walking footprint');}
function footprintPositions(x,z,r){return Array.from({length:12},(_,i)=>{const a=(i+.5)*Math.PI*2/12;return[x+Math.cos(a)*r,0,z+Math.sin(a)*r];}).flat();}

// A model belongs to its owning chunk, but may extend into an adjacent chunk.
// Resolve all loaded owners rather than sampling an anchor in the actor's tile.
export function walkSurfaceAt(entries,x,z,referenceHeight=null){
 const candidates=[];
 for(const entry of entries)for(const c of entry.walkSurfaceIndex?.candidates(x,z)??[]){
  if(referenceHeight==null||Math.abs(c.y-referenceHeight)<=1.25)candidates.push(c);
 }
 candidates.sort((a,b)=>referenceHeight==null?
  (a.defaultPriority??1)-(b.defaultPriority??1)||a.y-b.y||a.id.localeCompare(b.id):
  a.priority-b.priority||Math.abs(a.y-referenceHeight)-Math.abs(b.y-referenceHeight)||a.id.localeCompare(b.id));
 return candidates[0]??null;
}
