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

export function partitionRenderGeometry(geometry,options){
 const position=geometry.attributes.position;
 if(geometry.index||!position||position.count%3||geometry.groups.length)throw new TypeError('Render partition needs complete non-indexed triangles');
 const cells=partitionRenderItems(Array.from({length:position.count/3},(_,i)=>i*3),i=>[(position.getX(i)+position.getX(i+1)+position.getX(i+2))/3,(position.getY(i)+position.getY(i+1)+position.getY(i+2))/3,(position.getZ(i)+position.getZ(i+1)+position.getZ(i+2))/3],options);
 if(cells.length<2)return[geometry];
 const parts=[];
 for(const triangles of cells){
  const part=new THREE.BufferGeometry();
  for(const[name,source]of Object.entries(geometry.attributes)){
   const values=new source.array.constructor(triangles.length*3*source.itemSize);
   for(let i=0;i<triangles.length;i++)values.set(source.array.subarray(triangles[i]*source.itemSize,(triangles[i]+3)*source.itemSize),i*3*source.itemSize);
   const attribute=new THREE.BufferAttribute(values,source.itemSize,source.normalized);attribute.gpuType=source.gpuType;part.setAttribute(name,attribute);
  }
  part.computeBoundingBox();part.computeBoundingSphere();const centre=part.boundingBox.getCenter(new THREE.Vector3());part.userData={...geometry.userData,renderCell:renderCellKey(centre.x,centre.y,centre.z)};parts.push(part);
 }
 geometry.dispose();return parts;
}
