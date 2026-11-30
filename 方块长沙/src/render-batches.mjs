import * as THREE from 'three';

// Render cells are independent of source chunks and physical ownership. Each
// fragment retains its real bounds; long triangles are never clipped or moved.
export const RENDER_CELL_METRES=64;
export const RENDER_BATCH_TRIANGLES=2048;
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
function middleTriangle(rows,compare,scratch,middle){
 scratch.set(rows);
 let low=0,high=rows.length-1,budget=2*Math.ceil(Math.log2(rows.length));
 while(low<high){
  if(budget--===0)return scratch.subarray(low,high+1).sort(compare)[middle-low];
  const pivot=scratch[(low+high)>>>1];
  let left=low,right=high;
  while(left<=right){
   while(compare(scratch[left],pivot)<0)left++;
   while(compare(scratch[right],pivot)>0)right--;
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

function partitionTriangleCentres(position,maxTriangles){
 const count=position.count/3,centres=new Float64Array(position.count);
 const rows=new Uint32Array(count);
 for(let i=0;i<position.count;i+=3){
  const x=(position.getX(i)+position.getX(i+1)+position.getX(i+2))/3;
  const y=(position.getY(i)+position.getY(i+1)+position.getY(i+2))/3;
  const z=(position.getZ(i)+position.getZ(i+1)+position.getZ(i+2))/3;
  if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z))return null;
  centres[i]=x;centres[i+1]=y;centres[i+2]=z;rows[i/3]=i;
 }
 const pending=[rows],result=[],scratch=new Uint32Array(count);
 while(pending.length){
  const rows=pending.pop();
  if(rows.length<=maxTriangles){result.push(rows);continue;}
  let minX=Infinity,minY=Infinity,minZ=Infinity,maxX=-Infinity,maxY=-Infinity,maxZ=-Infinity;
  for(const i of rows){
   const x=centres[i],y=centres[i+1],z=centres[i+2];
   minX=Math.min(minX,x);minY=Math.min(minY,y);minZ=Math.min(minZ,z);
   maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);maxZ=Math.max(maxZ,z);
  }
  const extents=[maxX-minX,maxY-minY,maxZ-minZ],longest=Math.max(...extents);
  if(longest<=RENDER_CELL_METRES){result.push(rows);continue;}
  const axis=extents.indexOf(longest),middle=Math.floor(rows.length/2);
  const compare=(a,b)=>centres[a+axis]-centres[b+axis]||a-b;
  const pivot=middleTriangle(rows,compare,scratch,middle);
  let lower=0,upper=middle;
  for(const row of rows)scratch[compare(row,pivot)<0?lower++:upper++]=row;
  rows.set(scratch.subarray(0,rows.length));
  pending.push(rows.subarray(middle),rows.subarray(0,middle));
 }
 return result;
}

export function partitionRenderGeometry(geometry,options){
 const position=geometry.attributes.position;
 if(geometry.index||!position||position.count%3||geometry.groups.length)throw new TypeError('Render partition needs complete non-indexed triangles');
 const fast=options?.fastCopy,limit=options?.maxTriangles??RENDER_BATCH_TRIANGLES;
 if(fast&&position.count/3<=limit)return[geometry];
 const cells=(fast?partitionTriangleCentres(position,limit):null)??partitionRenderItems(Array.from({length:position.count/3},(_,i)=>i*3),i=>[(position.getX(i)+position.getX(i+1)+position.getX(i+2))/3,(position.getY(i)+position.getY(i+1)+position.getY(i+2))/3,(position.getZ(i)+position.getZ(i+1)+position.getZ(i+2))/3],options);
 if(cells.length<2)return[geometry];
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
  part.computeBoundingBox();part.computeBoundingSphere();const centre=part.boundingBox.getCenter(new THREE.Vector3());part.userData={...geometry.userData,renderCell:renderCellKey(centre.x,centre.y,centre.z)};parts.push(part);
 }
 geometry.dispose();return parts;
}
