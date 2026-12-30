// Immutable-chunk broad phase. Exact collision predicates remain the authority.
export function createPlanarIndex(items,boundsOf,{cellSize=16,packed=items.length>=4096}={}){
 if(!(Number.isFinite(cellSize)&&cellSize>0))throw new RangeError('Invalid index cell size');
 const rows=new Map(),length=items.length;
 const bounds=packed?new Float64Array(length*8):null;
 const cellCounts=packed?[]:null;
 let cellCount=0,minItemX=Infinity,minItemZ=Infinity,maxItemX=-Infinity,maxItemZ=-Infinity;
 for(let i=0;i<length;i++){
  const b=boundsOf(items[i]);
  if(!b||!Number.isFinite(b.minX)||!Number.isFinite(b.maxX)||!Number.isFinite(b.minZ)||
     !Number.isFinite(b.maxZ)||b.maxX<b.minX||b.maxZ<b.minZ)throw new RangeError('Invalid planar object bounds');
  minItemX=Math.min(minItemX,b.minX);minItemZ=Math.min(minItemZ,b.minZ);
  maxItemX=Math.max(maxItemX,b.maxX);maxItemZ=Math.max(maxItemZ,b.maxZ);
  const left=Math.floor(b.minX/cellSize),right=Math.floor(b.maxX/cellSize);
  const top=Math.floor(b.minZ/cellSize),bottom=Math.floor(b.maxZ/cellSize);
  const record=packed?i:{minX:b.minX,minZ:b.minZ,maxX:b.maxX,maxZ:b.maxZ,index:i,left,right,top,bottom};
  if(packed){
   const offset=i*8;
   bounds[offset]=b.minX;bounds[offset+1]=b.minZ;bounds[offset+2]=b.maxX;bounds[offset+3]=b.maxZ;
   bounds[offset+4]=left;bounds[offset+5]=right;bounds[offset+6]=top;bounds[offset+7]=bottom;
  }
  for(let z=top;z<=bottom;z++){
   let row=rows.get(z);
   if(!row){row=new Map();rows.set(z,row);}
   for(let x=left;x<=right;x++){
    let cell=row.get(x);
    if(cell===undefined){
     cell=packed?cellCount:[];
     row.set(x,cell);cellCount++;
    }
    if(packed)cellCounts[cell]=(cellCounts[cell]??0)+1;
    else cell.push(record);
   }
  }
 }
 let cellItems,cellOffsets;
 if(packed){
  cellOffsets=new Uint32Array(cellCount+1);
  for(let i=0;i<cellCount;i++)cellOffsets[i+1]=cellOffsets[i]+cellCounts[i];
  cellItems=new Uint32Array(cellOffsets[cellCount]);
  const next=cellOffsets.slice(0,cellCount);
  for(let i=0;i<length;i++){
   const offset=i*8;
   for(let z=bounds[offset+6];z<=bounds[offset+7];z++){
    const row=rows.get(z);
    for(let x=bounds[offset+4];x<=bounds[offset+5];x++)cellItems[next[row.get(x)]++]=i;
   }
  }
  cellCounts.length=0;
 }
 const cellAt=(row,x)=>{
  const cell=row?.get(x);
  return packed&&cell!==undefined?cellItems.subarray(cellOffsets[cell],cellOffsets[cell+1]):cell;
 };
 const recordIndex=b=>packed?b:b.index;
 const intersects=(b,x0,z0,x1,z1)=>{
  if(!packed)return b.maxX>=x0&&b.minX<=x1&&b.maxZ>=z0&&b.minZ<=z1;
  const i=b*8;
  return bounds[i+2]>=x0&&bounds[i]<=x1&&bounds[i+3]>=z0&&bounds[i+1]<=z1;
 };
 const firstX=b=>packed?bounds[b*8+4]:b.left,firstZ=b=>packed?bounds[b*8+6]:b.top;
 const overlaps=(minX,minZ,maxX=minX,maxZ=minZ)=>
  length>0&&minX-1e-7<=maxItemX&&maxX+1e-7>=minItemX&&minZ-1e-7<=maxItemZ&&maxZ+1e-7>=minItemZ;
 const query=(minX,minZ,maxX=minX,maxZ=minZ)=>{
  const found=[];
  if(!length)return found;
  const e=1e-7,loX=minX-e,loZ=minZ-e,hiX=maxX+e,hiZ=maxZ+e;
  if(loX>maxItemX||hiX<minItemX||loZ>maxItemZ||hiZ<minItemZ)return found;
  const left=Math.floor(minX/cellSize),right=Math.floor(maxX/cellSize);
  const top=Math.floor(minZ/cellSize),bottom=Math.floor(maxZ/cellSize);
  if(top===bottom&&left===right){
   const row=rows.get(top);
   if(!row)return found;
   const cell=row.get(left);
   if(cell===undefined)return found;
   if(packed){
    const start=cellOffsets[cell],end=cellOffsets[cell+1];
    for(let p=start;p<end;p++){
     const b=cellItems[p],i=b<<3;
     if(bounds[i+2]>=loX&&bounds[i]<=hiX&&bounds[i+3]>=loZ&&bounds[i+1]<=hiZ)found.push(items[b]);
    }
   }else{
    for(let p=0;p<cell.length;p++){
     const b=cell[p];
     if(b.maxX>=loX&&b.minX<=hiX&&b.maxZ>=loZ&&b.minZ<=hiZ)found.push(items[b.index]);
    }
   }
   return found;
  }
  const seen=new Set();
  for(let z=top;z<=bottom;z++){
   const row=rows.get(z);
   if(!row)continue;
   for(let x=left;x<=right;x++){
    const cell=row.get(x);
    if(cell===undefined)continue;
    if(packed){
     const start=cellOffsets[cell],end=cellOffsets[cell+1];
     for(let p=start;p<end;p++){
      const b=cellItems[p],i=b<<3;
      if(bounds[i+2]>=loX&&bounds[i]<=hiX&&bounds[i+3]>=loZ&&bounds[i+1]<=hiZ&&!seen.has(b)){
       seen.add(b);found.push(items[b]);
      }
     }
    }else{
     for(let p=0;p<cell.length;p++){
      const b=cell[p];
      if(b.maxX>=loX&&b.minX<=hiX&&b.maxZ>=loZ&&b.minZ<=hiZ&&!seen.has(b)){
       seen.add(b);found.push(items[b.index]);
      }
     }
    }
   }
  }
  return found;
 };
 const isCurrent=value=>value===items&&value.length===length;
 function within(minX,minZ,maxX,maxZ){
  const e=1e-7;
  if(minX-e>maxItemX||minZ-e>maxItemZ||maxX+e<minItemX||maxZ+e<minItemZ)return null;
  const records=new Set();
  const left=Math.floor(minX/cellSize),right=Math.floor(maxX/cellSize);
  const top=Math.floor(minZ/cellSize),bottom=Math.floor(maxZ/cellSize);
  for(let z=top;z<=bottom;z++){
   const row=rows.get(z);if(!row)continue;
   for(let x=left;x<=right;x++){
    for(const b of cellAt(row,x)??[])if(intersects(b,minX-e,minZ-e,maxX+e,maxZ+e))records.add(b);
   }
  }
  if(!records.size)return null;
  const candidates=[...records].sort((a,b)=>recordIndex(a)-recordIndex(b));
  return {isCurrent,query(x0,z0,x1=x0,z1=z0){
   if(x0<minX||z0<minZ||x1>maxX||z1>maxZ)return query(x0,z0,x1,z1);
   const left=Math.floor(x0/cellSize),right=Math.floor(x1/cellSize);
   const top=Math.floor(z0/cellSize),bottom=Math.floor(z1/cellSize),found=[],single=left===right&&top===bottom;
   for(const b of candidates){
    if((packed?bounds[b*8+5]:b.right)<left||firstX(b)>right||
      (packed?bounds[b*8+7]:b.bottom)<top||firstZ(b)>bottom)continue;
    if(intersects(b,x0-e,z0-e,x1+e,z1+e))found.push(single?items[recordIndex(b)]:b);
   }
   if(single||!found.length)return found;
   // Retain the first-cell order of query(), including ties in surface picks.
   found.sort((a,b)=>Math.max(top,firstZ(a))-Math.max(top,firstZ(b))||Math.max(left,firstX(a))-Math.max(left,firstX(b))||recordIndex(a)-recordIndex(b));
   for(let i=0;i<found.length;i++)found[i]=items[recordIndex(found[i])];
   return found;
  }};
 }
 return {query,overlaps,within,isCurrent,evidence:()=>({items:length,cells:cellCount,cellSize})};
}
export function furnitureBounds(a){
 if(a.triangle){const x=a.triangle.map(p=>p[0]),z=a.triangle.map(p=>p[1]);return{minX:Math.min(...x),maxX:Math.max(...x),minZ:Math.min(...z),maxZ:Math.max(...z)};}
 const hx=a.halfAlong!=null?Math.abs(a.alongX)*a.halfAlong+Math.abs(a.alongZ)*a.halfAcross:a.halfX??a.radius;
 const hz=a.halfAlong!=null?Math.abs(a.alongZ)*a.halfAlong+Math.abs(a.alongX)*a.halfAcross:a.halfZ??a.radius;
 return {minX:a.x-hx,maxX:a.x+hx,minZ:a.z-hz,maxZ:a.z+hz};
}
