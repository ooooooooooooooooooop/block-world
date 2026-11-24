// Immutable-chunk broad phase. Exact collision predicates remain the authority.
export function createPlanarIndex(items,boundsOf,{cellSize=16}={}){
 if(!(Number.isFinite(cellSize)&&cellSize>0))throw new RangeError('Invalid index cell size');
 const cells=new Map(),length=items.length,bounds=[];
 items.forEach((item,index)=>{
  const b=boundsOf(item);if(!b||![b.minX,b.maxX,b.minZ,b.maxZ].every(Number.isFinite)||b.maxX<b.minX||b.maxZ<b.minZ)throw new RangeError('Invalid planar object bounds');
  bounds.push({...b});
  for(let z=Math.floor(b.minZ/cellSize);z<=Math.floor(b.maxZ/cellSize);z++)for(let x=Math.floor(b.minX/cellSize);x<=Math.floor(b.maxX/cellSize);x++){const key=`${x}_${z}`;if(!cells.has(key))cells.set(key,[]);cells.get(key).push(index);}
 });
 const query=(minX,minZ,maxX=minX,maxZ=minZ)=>{
  const indices=new Set();for(let z=Math.floor(minZ/cellSize);z<=Math.floor(maxZ/cellSize);z++)for(let x=Math.floor(minX/cellSize);x<=Math.floor(maxX/cellSize);x++)for(const i of cells.get(`${x}_${z}`)??[])indices.add(i);
  // Cells are a first pass. Keep only actual overlapping object bounds,
  // including the surface resolver's established Float32 contact tolerance.
  const e=1e-7;return [...indices].filter(i=>{const b=bounds[i];return b.maxX>=minX-e&&b.minX<=maxX+e&&b.maxZ>=minZ-e&&b.minZ<=maxZ+e;}).map(i=>items[i]);
 };
 return {query,isCurrent:value=>value===items&&value.length===length,evidence:()=>({items:length,cells:cells.size,cellSize})};
}
export function furnitureBounds(a){
 if(a.triangle){const x=a.triangle.map(p=>p[0]),z=a.triangle.map(p=>p[1]);return{minX:Math.min(...x),maxX:Math.max(...x),minZ:Math.min(...z),maxZ:Math.max(...z)};}
 const hx=a.halfAlong!=null?Math.abs(a.alongX)*a.halfAlong+Math.abs(a.alongZ)*a.halfAcross:a.halfX??a.radius;
 const hz=a.halfAlong!=null?Math.abs(a.alongZ)*a.halfAlong+Math.abs(a.alongX)*a.halfAcross:a.halfZ??a.radius;
 return {minX:a.x-hx,maxX:a.x+hx,minZ:a.z-hz,maxZ:a.z+hz};
}
