import * as THREE from 'three';

// Render cells are independent of source chunks and physical ownership. Each
// fragment retains its real bounds; long triangles are never clipped or moved.
export const RENDER_CELL_METRES=64;
export const RENDER_BATCH_TRIANGLES=16384;
export const renderCellKey=(x,y,z)=>`${Math.floor(x/RENDER_CELL_METRES)}:${Math.floor(y/RENDER_CELL_METRES)}:${Math.floor(z/RENDER_CELL_METRES)}`;

// Splitting every occupied grid cell can cost more submissions than it saves.
// Split only large, dispersed batches; a leaf's actual bounds remain authoritative.
export function partitionRenderItems(items,pointOf,{trianglesPerItem=1,maxTriangles=RENDER_BATCH_TRIANGLES}={}){
 const result=[],pending=[items.map((item,index)=>({item,index,point:pointOf(item)}))];
 while(pending.length){
  const rows=pending.pop(),low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity];
  for(const row of rows)for(let k=0;k<3;k++){low[k]=Math.min(low[k],row.point[k]);high[k]=Math.max(high[k],row.point[k]);}
  const extents=high.map((v,k)=>v-low[k]),axis=extents.indexOf(Math.max(...extents));
  if(rows.length*trianglesPerItem<=maxTriangles||extents[axis]<=RENDER_CELL_METRES){result.push(rows.sort((a,b)=>a.index-b.index).map(r=>r.item));continue;}
  rows.sort((a,b)=>a.point[axis]-b.point[axis]||a.index-b.index);const middle=Math.floor(rows.length/2);pending.push(rows.slice(middle),rows.slice(0,middle));
 }
 return result;
}

// Select in scratch space. Partitioning the original rows below keeps source
// order in both children, including coincident centres at the split.
function middleTriangle(rows,centres,axis,scratch,middle){
 scratch.set(rows);
 let low=0,high=rows.length-1,budget=2*Math.ceil(Math.log2(rows.length));
 while(low<high){
  if(budget--===0)return scratch.subarray(low,high+1).sort((a,b)=>centres[a+axis]-centres[b+axis]||a-b)[middle-low];
  const pivot=scratch[(low+high)>>>1],value=centres[pivot+axis];
  let left=low,right=high;
  while(left<=right){
   while((centres[scratch[left]+axis]-value||scratch[left]-pivot)<0)left++;
   while((centres[scratch[right]+axis]-value||scratch[right]-pivot)>0)right--;
   if(left<=right){
    const value=scratch[left];scratch[left++]=scratch[right];scratch[right--]=value;
   }
  }
  if(middle<=right)high=right;
  else if(middle>=left)low=left;
  else break;
 }
 return scratch[middle];
}

export function partitionTriangleCentres(position,maxTriangles,packed=false,baseRows=null){
 const vertices=packed?position.length/3:position.count;
 const count=vertices/3,centres=new Float64Array(vertices);
 const rows=new Uint32Array(count);
 for(let i=0;i<vertices;i+=3){
  const j=i*3;
  const x=(packed?position[j]+position[j+3]+position[j+6]:position.getX(i)+position.getX(i+1)+position.getX(i+2))/3;
  const y=(packed?position[j+1]+position[j+4]+position[j+7]:position.getY(i)+position.getY(i+1)+position.getY(i+2))/3;
  const z=(packed?position[j+2]+position[j+5]+position[j+8]:position.getZ(i)+position.getZ(i+1)+position.getZ(i+2))/3;
  if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z))return null;
  centres[i]=x;centres[i+1]=y;centres[i+2]=z;rows[i/3]=i;
 }
 const pending=[baseRows??rows],result=[],scratch=new Uint32Array(count);
 while(pending.length){
  const rows=pending.pop();
  if(rows.length<=maxTriangles){result.push(rows);continue;}
  let minX=Infinity,minY=Infinity,minZ=Infinity,maxX=-Infinity,maxY=-Infinity,maxZ=-Infinity;
  for(let j=0;j<rows.length;j++){
   const i=rows[j];
   const x=centres[i],y=centres[i+1],z=centres[i+2];
   if(x<minX)minX=x;if(y<minY)minY=y;if(z<minZ)minZ=z;
   if(x>maxX)maxX=x;if(y>maxY)maxY=y;if(z>maxZ)maxZ=z;
  }
  const extents=[maxX-minX,maxY-minY,maxZ-minZ],longest=Math.max(...extents);
  if(longest<=RENDER_CELL_METRES){result.push(rows);continue;}
  const axis=extents.indexOf(longest),middle=Math.floor(rows.length/2);
  const pivot=middleTriangle(rows,centres,axis,scratch,middle),value=centres[pivot+axis];
  let lower=0,upper=middle;
  for(let i=0;i<rows.length;i++){
   const row=rows[i],centre=centres[row+axis];
   scratch[centre<value||centre===value&&row<pivot?lower++:upper++]=row;
  }
  rows.set(scratch.subarray(0,rows.length));
  pending.push(rows.subarray(middle),rows.subarray(0,middle));
 }
 return result;
}

// Architectural trim follows the culling and partition of the host shells.
// In particular, a coping just outside the camera may not introduce a draw.
export function partitionFacadeTrim(position,bays,limit){
 const base=[],trim=[];
 for(let i=0;i<bays.length;i+=3)(bays[i]<-2.5?trim:base).push(i);
 if(!trim.length||!base.length)return null;
 const cells=partitionTriangleCentres(position,limit,true,Uint32Array.from(base));
 if(!cells)return null;
 const bounds=cells.map(cell=>{
  const box=new THREE.Box3(),point=new THREE.Vector3();
  for(const i of cell)for(let j=i*3;j<i*3+9;j+=3)box.expandByPoint(point.fromArray(position,j));
  return box;
 });
 const rows=cells.map(cell=>Array.from(cell)),point=new THREE.Vector3();
 for(let k=0;k<trim.length;k+=12){
  const i=trim[k]*3,j=trim[Math.min(k+11,trim.length-1)]*3+6;
  point.fromArray(position,i);
  point.add(new THREE.Vector3().fromArray(position,j)).multiplyScalar(.5);
  let nearest=0,best=Infinity;
  for(let c=0;c<bounds.length;c++){
   const distance=bounds[c].distanceToPoint(point);
   if(distance<best){nearest=c;best=distance;}
  }
  rows[nearest].push(...trim.slice(k,k+12));
 }
 return {rows,baseSizes:cells.map(cell=>cell.length*3)};
}

export function partitionRenderGeometry(geometry,options){
 const position=geometry.attributes.position;
 if(geometry.index||!position||position.count%3||geometry.groups.length)throw new TypeError('Render partition needs complete non-indexed triangles');
 const fast=options?.fastCopy,limit=options?.maxTriangles??RENDER_BATCH_TRIANGLES;
 const bays=geometry.attributes.facadeBays?.array;
 const trim=bays&&partitionFacadeTrim(position.array,bays,limit);
 if(!trim&&fast&&position.count/3<=limit)return[geometry];
 const cells=trim?.rows??(fast?partitionTriangleCentres(position,limit):null)??partitionRenderItems(Array.from({length:position.count/3},(_,i)=>i*3),i=>[(position.getX(i)+position.getX(i+1)+position.getX(i+2))/3,(position.getY(i)+position.getY(i+1)+position.getY(i+2))/3,(position.getZ(i)+position.getZ(i+1)+position.getZ(i+2))/3],options);
 if(!trim&&cells.length<2)return[geometry];
 const parts=[];
 for(const triangles of cells){
  const part=new THREE.BufferGeometry();
  const runs=[];
  if(fast)for(let i=0;i<triangles.length;){
   const first=i++;
   while(i<triangles.length&&triangles[i]===triangles[i-1]+3)i++;
   runs.push({source:triangles[first],dest:first*3,count:(i-first)*3});
  }
  for(const[name,source]of Object.entries(geometry.attributes)){
   const values=new source.array.constructor(triangles.length*3*source.itemSize);
   const size=source.itemSize;
   if(fast){
    // Integer views preserve Float32 NaN payloads during short copies.
    const raw=source.array instanceof Float32Array;
    const input=raw?new Uint32Array(source.array.buffer,source.array.byteOffset,source.array.length):source.array;
    const output=raw?new Uint32Array(values.buffer):values;
    for(const run of runs){
     const first=run.source*size,length=run.count*size,dest=run.dest*size;
     if(length<=24&&!(input instanceof Float64Array)){
      for(let i=0;i<length;i++)output[dest+i]=input[first+i];
     }else output.set(input.subarray(first,first+length),dest);
    }
   }else for(let i=0;i<triangles.length;i++)values.set(source.array.subarray(triangles[i]*size,(triangles[i]+3)*size),i*3*size);
   const attribute=new THREE.BufferAttribute(values,source.itemSize,source.normalized);attribute.gpuType=source.gpuType;part.setAttribute(name,attribute);
  }
  if(trim){
   const p=part.attributes.position;
   const host=new THREE.BufferGeometry();
   host.setAttribute('position',new THREE.BufferAttribute(p.array.subarray(0,trim.baseSizes[parts.length]*3),3));
   host.computeBoundingBox();host.computeBoundingSphere();
   part.boundingSphere=host.boundingSphere;
   if(cells.length>1)part.boundingBox=host.boundingBox;
   host.dispose();
  }else{part.computeBoundingBox();part.computeBoundingSphere();}
  if(part.boundingBox){
   const centre=part.boundingBox.getCenter(new THREE.Vector3());
   part.userData={...geometry.userData,renderCell:renderCellKey(centre.x,centre.y,centre.z)};
  }
  parts.push(part);
 }
 geometry.dispose();return parts;
}
