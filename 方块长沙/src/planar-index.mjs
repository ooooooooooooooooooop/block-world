// Immutable-chunk broad phase. Exact collision predicates remain the authority.
export function createPlanarIndex(items,boundsOf,{cellSize=16}={}){
 if(!(Number.isFinite(cellSize)&&cellSize>0))throw new RangeError('Invalid index cell size');
 const rows=new Map(),length=items.length,bounds=[];
 let cellCount=0;
 for(let i=0;i<length;i++){
  const b=boundsOf(items[i]);
  if(!b||!Number.isFinite(b.minX)||!Number.isFinite(b.maxX)||!Number.isFinite(b.minZ)||
     !Number.isFinite(b.maxZ)||b.maxX<b.minX||b.maxZ<b.minZ)throw new RangeError('Invalid planar object bounds');
  bounds.push({minX:b.minX,minZ:b.minZ,maxX:b.maxX,maxZ:b.maxZ});
  const left=Math.floor(b.minX/cellSize),right=Math.floor(b.maxX/cellSize);
  const top=Math.floor(b.minZ/cellSize),bottom=Math.floor(b.maxZ/cellSize);
  for(let z=top;z<=bottom;z++){
   let row=rows.get(z);
   if(!row){row=new Map();rows.set(z,row);}
   for(let x=left;x<=right;x++){
    let cell=row.get(x);
    if(!cell){cell=[];row.set(x,cell);cellCount++;}
    cell.push(i);
   }
  }
 }
 const query=(minX,minZ,maxX=minX,maxZ=minZ)=>{
  const found=[];
  if(!length)return found;
  const left=Math.floor(minX/cellSize),right=Math.floor(maxX/cellSize);
  const top=Math.floor(minZ/cellSize),bottom=Math.floor(maxZ/cellSize);
  const e=1e-7,loX=minX-e,loZ=minZ-e,hiX=maxX+e,hiZ=maxZ+e;
  const append=indices=>{
   for(const i of indices){
    const b=bounds[i];
    if(b.maxX>=loX&&b.minX<=hiX&&b.maxZ>=loZ&&b.minZ<=hiZ)found.push(items[i]);
   }
  };
  if(top===bottom&&left===right){
   const cell=rows.get(top)?.get(left);
   if(cell)append(cell);
   return found;
  }
  const indices=new Set();
  for(let z=top;z<=bottom;z++){
   const row=rows.get(z);
   if(!row)continue;
   for(let x=left;x<=right;x++){
    const cell=row.get(x);
    if(cell)for(const i of cell)indices.add(i);
   }
  }
  append(indices);
  return found;
 };
 return {query,isCurrent:value=>value===items&&value.length===length,evidence:()=>({items:length,cells:cellCount,cellSize})};
}
export function furnitureBounds(a){
 if(a.triangle){const x=a.triangle.map(p=>p[0]),z=a.triangle.map(p=>p[1]);return{minX:Math.min(...x),maxX:Math.max(...x),minZ:Math.min(...z),maxZ:Math.max(...z)};}
 const hx=a.halfAlong!=null?Math.abs(a.alongX)*a.halfAlong+Math.abs(a.alongZ)*a.halfAcross:a.halfX??a.radius;
 const hz=a.halfAlong!=null?Math.abs(a.alongZ)*a.halfAlong+Math.abs(a.alongX)*a.halfAcross:a.halfZ??a.radius;
 return {minX:a.x-hx,maxX:a.x+hx,minZ:a.z-hz,maxZ:a.z+hz};
}
