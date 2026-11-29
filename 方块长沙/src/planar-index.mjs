// Immutable-chunk broad phase. Exact collision predicates remain the authority.
export function createPlanarIndex(items,boundsOf,{cellSize=16}={}){
 if(!(Number.isFinite(cellSize)&&cellSize>0))throw new RangeError('Invalid index cell size');
 const rows=new Map(),length=items.length;
 let cellCount=0,minItemX=Infinity,minItemZ=Infinity,maxItemX=-Infinity,maxItemZ=-Infinity;
 for(let i=0;i<length;i++){
  const b=boundsOf(items[i]);
  if(!b||!Number.isFinite(b.minX)||!Number.isFinite(b.maxX)||!Number.isFinite(b.minZ)||
     !Number.isFinite(b.maxZ)||b.maxX<b.minX||b.maxZ<b.minZ)throw new RangeError('Invalid planar object bounds');
  minItemX=Math.min(minItemX,b.minX);minItemZ=Math.min(minItemZ,b.minZ);
  maxItemX=Math.max(maxItemX,b.maxX);maxItemZ=Math.max(maxItemZ,b.maxZ);
  const left=Math.floor(b.minX/cellSize),right=Math.floor(b.maxX/cellSize);
  const top=Math.floor(b.minZ/cellSize),bottom=Math.floor(b.maxZ/cellSize);
  const record={minX:b.minX,minZ:b.minZ,maxX:b.maxX,maxZ:b.maxZ,index:i,left,right,top,bottom};
  for(let z=top;z<=bottom;z++){
   let row=rows.get(z);
   if(!row){row=new Map();rows.set(z,row);}
   for(let x=left;x<=right;x++){
    let cell=row.get(x);
    if(!cell){cell=[];row.set(x,cell);cellCount++;}
    cell.push(record);
   }
  }
 }
 const query=(minX,minZ,maxX=minX,maxZ=minZ)=>{
  const found=[];
  if(!length)return found;
  const left=Math.floor(minX/cellSize),right=Math.floor(maxX/cellSize);
  const top=Math.floor(minZ/cellSize),bottom=Math.floor(maxZ/cellSize);
  const e=1e-7,loX=minX-e,loZ=minZ-e,hiX=maxX+e,hiZ=maxZ+e;
  if(top===bottom&&left===right){
   const cell=rows.get(top)?.get(left);
   if(cell)for(const b of cell){
    if(b.maxX>=loX&&b.minX<=hiX&&b.maxZ>=loZ&&b.minZ<=hiZ)found.push(items[b.index]);
   }
   return found;
  }
  const seen=new Set();
  for(let z=top;z<=bottom;z++){
   const row=rows.get(z);
   if(!row)continue;
   for(let x=left;x<=right;x++){
    const cell=row.get(x);
    if(!cell)continue;
    for(const b of cell)if(b.maxX>=loX&&b.minX<=hiX&&b.maxZ>=loZ&&b.minZ<=hiZ&&!seen.has(b)){
     seen.add(b);found.push(items[b.index]);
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
    for(const b of row.get(x)??[])if(b.maxX>=minX-e&&b.minX<=maxX+e&&b.maxZ>=minZ-e&&b.minZ<=maxZ+e)records.add(b);
   }
  }
  if(!records.size)return null;
  const candidates=[...records].sort((a,b)=>a.index-b.index);
  return {isCurrent,query(x0,z0,x1=x0,z1=z0){
   if(x0<minX||z0<minZ||x1>maxX||z1>maxZ)return query(x0,z0,x1,z1);
   const left=Math.floor(x0/cellSize),right=Math.floor(x1/cellSize);
   const top=Math.floor(z0/cellSize),bottom=Math.floor(z1/cellSize),found=[],single=left===right&&top===bottom;
   for(const b of candidates){
    if(b.right<left||b.left>right||b.bottom<top||b.top>bottom)continue;
    if(b.maxX>=x0-e&&b.minX<=x1+e&&b.maxZ>=z0-e&&b.minZ<=z1+e)found.push(single?items[b.index]:b);
   }
   if(single||!found.length)return found;
   // Retain the first-cell order of query(), including ties in surface picks.
   found.sort((a,b)=>Math.max(top,a.top)-Math.max(top,b.top)||Math.max(left,a.left)-Math.max(left,b.left)||a.index-b.index);
   for(let i=0;i<found.length;i++)found[i]=items[found[i].index];
   return found;
  }};
 }
 return {query,within,isCurrent,evidence:()=>({items:length,cells:cellCount,cellSize})};
}
export function furnitureBounds(a){
 if(a.triangle){const x=a.triangle.map(p=>p[0]),z=a.triangle.map(p=>p[1]);return{minX:Math.min(...x),maxX:Math.max(...x),minZ:Math.min(...z),maxZ:Math.max(...z)};}
 const hx=a.halfAlong!=null?Math.abs(a.alongX)*a.halfAlong+Math.abs(a.alongZ)*a.halfAcross:a.halfX??a.radius;
 const hz=a.halfAlong!=null?Math.abs(a.alongZ)*a.halfAlong+Math.abs(a.alongX)*a.halfAcross:a.halfZ??a.radius;
 return {minX:a.x-hx,maxX:a.x+hx,minZ:a.z-hz,maxZ:a.z+hz};
}
