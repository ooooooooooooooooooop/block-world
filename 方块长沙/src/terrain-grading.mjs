// A ground estimate is applied to terrain vertices only. Elevated surfaces
// already solved against that ground retain their own absolute height.
export function gradeTerrainHeight(fields,x,z,sourceY){
 let y=sourceY;
 for(const f of fields){
  if(f.type!=='rectangular-plane'||!(f.blend>0))throw new RangeError('Unsupported terrain grading field');
  const b=f.bounds,edge=Math.min(x-b.minX,b.maxX-x,z-b.minZ,b.maxZ-z),t=Math.max(0,Math.min(1,edge/f.blend)),w=t*t*(3-2*t);
  const target=f.targetY+(x-f.origin[0])*f.gradient[0]+(z-f.origin[1])*f.gradient[1];
  y+=(target-y)*w;
 }
 return y;
}

export function roadHeightForDatum({mode,groundY,profileY,legacyProfileY,compiled}){
 return mode==='ground'?(groundY??profileY):(compiled?profileY:legacyProfileY);
}

export function gradedSourceDatum(datum,grading,fallback){
 const correction=datum.terrainGrading;
 if(!correction)return fallback(datum.x,datum.z,datum.elevation);
 if(!grading||correction.datum!==grading.datum||!Number.isFinite(correction.correction))throw new RangeError('Building and terrain height datums differ');
 return datum.elevation+correction.correction;
}

// Interpolate the same source-grid correction into refined shore grids. This
// keeps a fine tile's entire edge on its coarse neighbour's edge, rather than
// evaluating a nonlinear blend independently at the extra vertices.
export function gradeTerrainGrid(terrain,ix,iz,size,grade,sourceResolution=17){
 const r=terrain.resolution,base=sourceResolution,ratio=(r-1)/(base-1),raw=terrain.heights;
 if(!Number.isInteger(ratio)||ratio<1)throw new RangeError('Terrain refinement must subdivide the source grid');
 const deltas=[];let changed=false;
 for(let z=0;z<base;z++)for(let x=0;x<base;x++){
  const value=raw[(z*ratio)*r+x*ratio],worldX=(ix+x/(base-1))*size,worldZ=(iz+z/(base-1))*size;
  const delta=grade(worldX,worldZ,value)-value;deltas.push(delta);changed ||= Math.abs(delta)>1e-12;
 }
 if(!changed)return raw;
 return raw.map((value,index)=>{
  const gx=(index%r)/ratio,gz=Math.floor(index/r)/ratio,x=Math.min(base-2,Math.floor(gx)),z=Math.min(base-2,Math.floor(gz)),u=gx-x,v=gz-z;
  const a=deltas[z*base+x],b=deltas[z*base+x+1],c=deltas[(z+1)*base+x],d=deltas[(z+1)*base+x+1];
  return value+(u+v<=1?a+(b-a)*u+(c-a)*v:d+(c-d)*(1-u)+(b-d)*(1-v));
 });
}
