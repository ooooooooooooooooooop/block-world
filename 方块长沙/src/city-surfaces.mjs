import * as THREE from 'three';
import {cityMicroReliefGLSL} from './city-materials.mjs';
import {regionContains} from './surface-openings.mjs';

// Land use describes function, not pavement. Physical cover claims take priority.
// Class-based road defaults remain labelled approximations in scene evidence.
const physical={asphalt:'asphalt',concrete:'paving','concrete:plates':'paving',paved:'paving',paving_stones:'paving',sett:'paving',cobblestone:'paving',gravel:'gravel',fine_gravel:'gravel',compacted:'gravel',dirt:'earth',earth:'earth',ground:'earth',unpaved:'earth',sand:'earth',grass:'grass'};
export function roadSurfaceProfile(road){
  const explicit=physical[road.surface];
  return {texture:explicit??(/^(footway|pedestrian|steps|cycleway)$/.test(road.kind)?'paving':/^(path|track|bridleway)$/.test(road.kind)?'earth':'asphalt'),
    basis:road.surfaceProvenance?.method??(explicit?'osm-surface-tag':'labelled-highway-class-default'),sourceValue:road.surface??road.kind,...(road.surfaceColor==null?{}:{color:road.surfaceColor}),...(road.surfaceProvenance?{source:road.surfaceProvenance.source,rawSourceValue:road.surfaceProvenance.rawSurface}: {})};
}
export function landSurfaceProfile(area){
  const tags=area.tags??{},explicit=physical[tags.surface],cover=tags.landcover??tags.natural??area.kind;
  if(explicit)return{texture:explicit,basis:'osm-surface-tag',color:0xffffff};
  if(['wood','forest','trees'].includes(cover))return{texture:'grass',basis:'osm-tree-cover',color:0x9bac8c};
  if(['grass','meadow','grassland','greenfield','recreation_ground'].includes(cover))return{texture:'grass',basis:'osm-vegetated-cover',color:0xffffff};
  return null;
}

// Clip each polygon triangle to the same source terrain triangles as collision
// sampling. Merely moving polygon corners to the DEM leaves hills protruding
// through large triangles and makes actors appear to float above visible land.
function clip(subject,triangle,scratch){
  let result=subject;
  for(let i=0;i<3&&result.length;i++){
    const a=triangle[i],b=triangle[(i+1)%3],dx=b[0]-a[0],dz=b[1]-a[1];
    const input=result,{polygon,crossings,distances}=scratch[i];
    let insideCount=0;
    for(let j=0;j<input.length;j++){
      const p=input[j],distance=dx*(p[1]-a[1])-dz*(p[0]-a[0]);
      distances[j]=distance;
      if(distance>=-1e-7)insideCount++;
    }
    if(insideCount===input.length)continue;
    result=polygon;result.length=0;
    if(!insideCount)break;
    let used=0;
    for(let j=0;j<input.length;j++){
      const k=j+1===input.length?0:j+1,p=input[j],q=input[k];
      const sp=distances[j],sq=distances[k],pin=sp>=-1e-7,qin=sq>=-1e-7;
      if(pin)result.push(p);
      if(pin!==qin){
        const t=sp/(sp-sq),v=crossings[used]??(crossings[used]=[0,0]);
        used++;
        v[0]=p[0]+(q[0]-p[0])*t;v[1]=p[1]+(q[1]-p[1])*t;
        result.push(v);
      }
    }
  }
  return result;
}
export function* computeSmoothGroundNormalsSteps(geometry,{sliced=true,chunkSize=4096}={}){
  const pos=geometry.attributes.position;
  if(!pos||!pos.count){geometry.computeVertexNormals();return geometry;}
  const vCount=pos.count;
  const index=geometry.index,triCount=index?index.count:vCount;
  const posArr=(!pos.isInterleavedBufferAttribute&&pos.itemSize===3&&pos.array)?pos.array:null;
  const idxArr=(index&&!index.isInterleavedBufferAttribute&&index.array)?index.array:null;
  let tableSize=16;
  while(tableSize<vCount*2)tableSize<<=1;
  const mask=tableSize-1;
  const head=new Int32Array(tableSize);
  head.fill(-1);
  const next=new Int32Array(vCount);
  const qxArr=new Int32Array(vCount);
  const qyArr=new Int32Array(vCount);
  const qzArr=new Int32Array(vCount);
  const sumX=new Float64Array(vCount);
  const sumY=new Float64Array(vCount);
  const sumZ=new Float64Array(vCount);
  const vertSlot=new Int32Array(vCount);
  let uniqueCount=0;
  for(let i=0;i<vCount;i++){
    const px=posArr?posArr[i*3]:pos.getX(i);
    const py=posArr?posArr[i*3+1]:pos.getY(i);
    const pz=posArr?posArr[i*3+2]:pos.getZ(i);
    const qx=Math.round(px*1000)|0;
    const qy=Math.round(py*1000)|0;
    const qz=Math.round(pz*1000)|0;
    const bucket=(Math.imul(qx,73856093)^Math.imul(qy,19349663)^Math.imul(qz,83492791))&mask;
    let slot=head[bucket];
    while(slot!==-1){
      if(qxArr[slot]===qx&&qyArr[slot]===qy&&qzArr[slot]===qz)break;
      slot=next[slot];
    }
    if(slot===-1){
      slot=uniqueCount++;
      qxArr[slot]=qx;qyArr[slot]=qy;qzArr[slot]=qz;
      next[slot]=head[bucket];
      head[bucket]=slot;
    }
    vertSlot[i]=slot;
    if(sliced&&i>0&&(i&(chunkSize-1))===0)yield;
  }
  if(sliced&&vCount>chunkSize)yield;
  for(let i=0;i+2<triCount;i+=3){
    const ia=idxArr?idxArr[i]:(index?index.getX(i):i);
    const ib=idxArr?idxArr[i+1]:(index?index.getX(i+1):i+1);
    const ic=idxArr?idxArr[i+2]:(index?index.getX(i+2):i+2);
    let ax,ay,az,abx,aby,abz,acx,acy,acz;
    if(posArr){
      const pa=ia*3,pb=ib*3,pc=ic*3;
      ax=posArr[pa];ay=posArr[pa+1];az=posArr[pa+2];
      abx=posArr[pb]-ax;aby=posArr[pb+1]-ay;abz=posArr[pb+2]-az;
      acx=posArr[pc]-ax;acy=posArr[pc+1]-ay;acz=posArr[pc+2]-az;
    }else{
      ax=pos.getX(ia);ay=pos.getY(ia);az=pos.getZ(ia);
      abx=pos.getX(ib)-ax;aby=pos.getY(ib)-ay;abz=pos.getZ(ib)-az;
      acx=pos.getX(ic)-ax;acy=pos.getY(ic)-ay;acz=pos.getZ(ic)-az;
    }
    const nx=aby*acz-abz*acy,ny=abz*acx-abx*acz,nz=abx*acy-aby*acx;
    const sa=vertSlot[ia],sb=vertSlot[ib],sc=vertSlot[ic];
    sumX[sa]+=nx;sumY[sa]+=ny;sumZ[sa]+=nz;
    sumX[sb]+=nx;sumY[sb]+=ny;sumZ[sb]+=nz;
    sumX[sc]+=nx;sumY[sc]+=ny;sumZ[sc]+=nz;
    if(sliced&&i>0&&((i/3)&(chunkSize-1))===0)yield;
  }
  if(sliced&&triCount>chunkSize*3)yield;
  const normals=new Float32Array(vCount*3);
  for(let i=0;i<vCount;i++){
    const slot=vertSlot[i];
    const sx=sumX[slot],sy=sumY[slot],sz=sumZ[slot];
    const len=Math.hypot(sx,sy,sz);
    const base=i*3;
    if(len>1e-12){
      normals[base]=sx/len;normals[base+1]=sy/len;normals[base+2]=sz/len;
    }else{
      normals[base]=0;normals[base+1]=1;normals[base+2]=0;
    }
    if(sliced&&i>0&&(i&(chunkSize-1))===0)yield;
  }
  geometry.setAttribute('normal',new THREE.BufferAttribute(normals,3));
  return geometry;
}
export function computeSmoothGroundNormals(geometry){
  return computeSmoothGroundNormalsSteps(geometry,{sliced:false}).next().value;
}
export function* conformGroundGeometrySteps(geometry,entry,sampleGround,offset=.055,{sliced=true,workPerYield=12}={}){
  const p=geometry.attributes.position,index=geometry.index,step=entry.terrain.size/(entry.terrain.resolution-1),last=entry.terrain.resolution-2;
  const count=index?.count??p.count,clamp=i=>Math.max(0,Math.min(last,Math.floor(i/step)));
  const capacity=Math.max(256,Math.min(16384,count*3));
  let positions=new Float32Array(capacity),indices=new Uint32Array(capacity),vertexCount=0,indexCount=0;
  const screenCells=entry.terrainCellBounds!==false;
  const scratch=Array.from({length:3},()=>({polygon:[],crossings:[],distances:[]}));
  const a=[0,0],b=[0,0],c=[0,0],d=[0,0],cells=[[a,b,c],[b,d,c]];
  const triangle=[[0,0],[0,0],[0,0]];
  let work=0;
  for(let i=0;i<count;i+=3){
    const aIndex=index?index.getX(i):i,bIndex=index?index.getX(i+1):i+1,cIndex=index?index.getX(i+2):i+2;
    const ax=p.getX(aIndex),az=p.getZ(aIndex),bx=p.getX(bIndex),bz=p.getZ(bIndex),cx=p.getX(cIndex),cz=p.getZ(cIndex);
    triangle[0][0]=ax;triangle[0][1]=az;triangle[1][0]=bx;triangle[1][1]=bz;triangle[2][0]=cx;triangle[2][1]=cz;
    const minX=Math.min(ax,bx,cx),maxX=Math.max(ax,bx,cx),minZ=Math.min(az,bz,cz),maxZ=Math.max(az,bz,cz);
    const endX=clamp(maxX),endZ=clamp(maxZ);
    for(let z=clamp(minZ);z<=endZ;z++)for(let x=clamp(minX);x<=endX;x++){
      const grading=entry.siteGrading,refine=grading?.touches(x*step+entry.originX,z*step+entry.originZ,(x+1)*step+entry.originX,(z+1)*step+entry.originZ),fine=refine?grading.step:step,n=Math.round(step/fine);
      // Axis-aligned clip edges use a cross-product epsilon. Convert it
      // to a distance and leave room for roundoff in the cell coordinates.
      const pad=screenCells?1e-7/fine+Number.EPSILON*32*Math.max(1,step,Math.abs(minX),Math.abs(maxX),Math.abs(minZ),Math.abs(maxZ),Math.abs(x*step),Math.abs(z*step)):0;
      if(screenCells&&(x*step>maxX+pad||x*step+n*fine<minX-pad||z*step>maxZ+pad||z*step+n*fine<minZ-pad))continue;
      // Widen the integer window by one cell for inclusive boundaries and
      // roundoff. The original floating-point test still decides every cell.
      const window=screenCells&&entry.terrainSubcellWindow!==false&&fine>0;
      const firstX=window?Math.max(0,Math.floor((minX-pad-x*step)/fine)-1):0;
      const firstZ=window?Math.max(0,Math.floor((minZ-pad-z*step)/fine)-1):0;
      const lastX=window?Math.min(n-1,Math.floor((maxX+pad-x*step)/fine)+1):n-1;
      const lastZ=window?Math.min(n-1,Math.floor((maxZ+pad-z*step)/fine)+1):n-1;
      for(let j=firstZ;j<=lastZ;j++)for(let k=firstX;k<=lastX;k++){
      const sx=x*step+k*fine,sz=z*step+j*fine;
      if(screenCells&&(sx>maxX+pad||sx+fine<minX-pad||sz>maxZ+pad||sz+fine<minZ-pad))continue;
      a[0]=c[0]=sx;b[0]=d[0]=sx+fine;a[1]=b[1]=sz;c[1]=d[1]=sz+fine;
      for(const cell of cells){
        const cut=clip(triangle,cell,scratch);if(cut.length<3)continue;
        // Normalize X/Z winding; a positive X/Z triangle points down in 3D.
        let area=0;
        for(let n=0;n<cut.length;n++){
          const v=cut[n],q=cut[n+1===cut.length?0:n+1];
          area=area+v[0]*q[1]-q[0]*v[1];
        }
        if(Math.abs(area)<1e-7)continue;
        const start=vertexCount,vertexEnd=start+cut.length,indexEnd=indexCount+(cut.length-2)*3;
        // Convert on write: the packed coordinates are read only by the
        // completed Float32 mesh. Keep growth local to this conformance call.
        if(vertexEnd*3>positions.length){
          const grown=new Float32Array(Math.max(vertexEnd*3,positions.length*2));grown.set(positions);positions=grown;
        }
        if(indexEnd>indices.length){
          const grown=new Uint32Array(Math.max(indexEnd,indices.length*2));grown.set(indices);indices=grown;
        }
        for(let n=0;n<cut.length;n++){
          const point=cut[area<0?cut.length-1-n:n];
          const px=point[0],pz=point[1];
          const dest=vertexCount++*3;
          positions[dest]=px;positions[dest+1]=sampleGround(entry,px+entry.originX,pz+entry.originZ)+offset;positions[dest+2]=pz;
        }
        for(let n=1;n<cut.length-1;n++){
          indices[indexCount++]=start;indices[indexCount++]=start+n+1;indices[indexCount++]=start+n;
        }
      }
      if(sliced&&++work>=workPerYield){work=0;yield;}
      }}
    if(sliced&&++work>=workPerYield){work=0;yield;}
  }
  if(sliced&&vertexCount>2048)yield;
  const result=new THREE.BufferGeometry();
  result.setAttribute('position',new THREE.BufferAttribute(positions.slice(0,vertexCount*3),3));
  // 65535 is reserved for primitive restart in Three's index selection.
  const usedIndices=indices.subarray(0,indexCount);
  result.setIndex(new THREE.BufferAttribute(vertexCount>65535?usedIndices.slice():new Uint16Array(usedIndices),1));
  yield* computeSmoothGroundNormalsSteps(result,{sliced});geometry.dispose();return result;
}
export function conformGroundGeometry(geometry,entry,sampleGround,offset=.055){
  return conformGroundGeometrySteps(geometry,entry,sampleGround,offset,{sliced:false}).next().value;
}
// Resolve height on the shared fine terrain triangles before clipping. Cuts
// then interpolate within those actual 3D faces, preserving the finished edge
// height rather than subdividing newly cut coarse-overlay triangles.
export function* finishedGroundGeometrySteps(positions,indices,entry,sampleGround,openings,offset,{sliced=true}={}){
 let g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));g.setIndex(indices);if(entry.siteGrading?.fields.length)g=yield* conformGroundGeometrySteps(g,entry,sampleGround,offset,{sliced});
 return yield* cutGroundGeometrySteps(g,entry,openings,{sliced});
}
export function finishedGroundGeometry(positions,indices,entry,sampleGround,openings,offset){
 return finishedGroundGeometrySteps(positions,indices,entry,sampleGround,openings,offset,{sliced:false}).next().value;
}
// Already conformed public-ground skins use the same bounded 3D cutter.
export function* cutGroundGeometrySteps(g,entry,openings,{rejectFlatFloat32Slivers=false,useOpeningGrid=entry.useOpeningGrid,sliced=true,workPerYield=16}={}){
 // Fast-path: if no ground opening overlaps this mesh's XZ bounds and sliver
 // rejection is not requested, avoid rebuilding the geometry and recomputing normals.
 if(!rejectFlatFloat32Slivers&&typeof openings?.overlaps==='function'){
  if(!g.boundingBox)g.computeBoundingBox();
  const bb=g.boundingBox;
  if(bb&&!bb.isEmpty()&&!openings.overlaps({
   minX:bb.min.x+entry.originX,maxX:bb.max.x+entry.originX,
   minZ:bb.min.z+entry.originZ,maxZ:bb.max.z+entry.originZ,
  },'ground')){
   if(!g.attributes.normal)computeSmoothGroundNormals(g);
   return g;
  }
 }
 // Reuse the bounded compiled cutter. The legacy unbounded cutter splits
 // distant triangles on every opening's infinite planes and fragments a fine
 // ground mesh even where no opening can overlap it.
 const cutter=openings.compileCut({originX:entry.originX,originZ:entry.originZ,layer:'ground',useOpeningGrid}),p=g.attributes.position,index=g.index,out=[],outIndex=[];
 const triVertCount=index?.count??p.count;
 let work=0;
 for(let i=0;i<triVertCount;i+=3){
  const tri=[0,1,2].map(k=>{const j=index?index.getX(i+k):i+k;return[p.getX(j),p.getY(j),p.getZ(j)];});
  const polys=cutter.cutPolygon(tri);
  for(const poly of polys)for(let j=1;j+1<poly.length;j++){
   const a=poly[0],b=poly[j],c=poly[j+1];
   if(Math.abs((b[0]-a[0])*(c[2]-a[2])-(b[2]-a[2])*(c[0]-a[0]))<=1e-8)continue;
   if(rejectFlatFloat32Slivers&&isFlatFloat32Sliver(a,b,c))continue;
   const n=out.length/3;out.push(...a,...b,...c);outIndex.push(n,n+1,n+2);
  }
  if(sliced){
   work+=polys.length>1?polys.length*2:1;
   if(work>=workPerYield){work=0;yield;}
  }
 }
 if(sliced&&out.length>6144)yield;
 g.dispose();g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(out,3));g.setIndex(outIndex);computeSmoothGroundNormals(g);return g;
}
export function cutGroundGeometry(g,entry,openings,options={}){
 return cutGroundGeometrySteps(g,entry,openings,{...options,sliced:false}).next().value;
}

// Rounding can leave an upward finish between the ownership collector's
// normal cutoff and the ring's double-area threshold.
function isFlatFloat32Sliver(a,b,c){
 const round=Math.fround,y=round(a[1]);
 if(y!==round(b[1])||y!==round(c[1]))return false;
 const ax=round(a[0]),az=round(a[2]);
 const bx=round(b[0])-ax,bz=round(b[2])-az;
 const cx=round(c[0])-ax,cz=round(c[2])-az;
 const upwardDoubleArea=bz*cx-bx*cz;
 return upwardDoubleArea>1e-12&&upwardDoubleArea<1e-8;
}
export function horizontalSurfaceUV(geometry,entry,repeatMetres){
  const p=geometry.attributes.position,uv=new Float32Array(p.count*2);
  for(let i=0;i<p.count;i++){uv[i*2]=(p.getX(i)+entry.originX)/repeatMetres;uv[i*2+1]=(p.getZ(i)+entry.originZ)/repeatMetres;}
  geometry.setAttribute('uv',new THREE.BufferAttribute(uv,2));return geometry;
}
// Actual edges of the common (a,c,b)/(b,c,d) terrain triangles. Reused by
// foundations, revetments and kerbs so each side follows the visible surface.
export function terrainEdgeCuts(a,b,entry,{lo=0,hi=1}={}){
  const coarse=entry.terrain.size/(entry.terrain.resolution-1),grading=entry.siteGrading,refined=grading?.touches(Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[0],b[0]),Math.max(a[1],b[1])),step=refined?grading.step:coarse,dx=b[0]-a[0],dz=b[1]-a[1],cuts=[lo,hi];
  for(const[v,d]of [[a[0]-entry.originX,dx],[a[1]-entry.originZ,dz],[a[0]+a[1]-entry.originX-entry.originZ,dx+dz]]){
    if(Math.abs(d)<1e-12)continue;
    const start=v+d*lo,end=v+d*hi;
    for(let k=Math.floor(Math.min(start,end)/step)+1;k*step<Math.max(start,end)-1e-8;k++){
      const t=(k*step-v)/d;if(t>lo+1e-9&&t<hi-1e-9)cuts.push(t);
    }
  }
  return cuts.sort((x,y)=>x-y).filter((t,i,list)=>i===0||t-list[i-1]>1e-9);
}
// Wall-plane metres for non-indexed vertical faces: U runs along each face's
// own world-space edge direction, V is world height. Courses stay level and
// continue across chunks; a top-down projection would smear them into streaks.
export function verticalSurfaceUV(geometry,entry,repeatMetres){
  const p=geometry.attributes.position,uv=new Float32Array(p.count*2);
  for(let t=0;t<p.count;t+=3){
    let dx=0,dz=0;
    for(const [a,b]of [[0,1],[1,2],[0,2]]){const ex=p.getX(t+b)-p.getX(t+a),ez=p.getZ(t+b)-p.getZ(t+a);if(ex*ex+ez*ez>dx*dx+dz*dz){dx=ex;dz=ez;}}
    const length=Math.hypot(dx,dz)||1;dx/=length;dz/=length;
    if(dx<0||(dx===0&&dz<0)){dx=-dx;dz=-dz;}
    for(let k=t;k<t+3;k++){uv[k*2]=((p.getX(k)+entry.originX)*dx+(p.getZ(k)+entry.originZ)*dz)/repeatMetres;uv[k*2+1]=p.getY(k)/repeatMetres;}
  }
  geometry.setAttribute('uv',new THREE.BufferAttribute(uv,2));return geometry;
}

// Match the shipped Xiangjiang, Yanghu Egret Tower lake, Houhu and Meixi Lake
// records. The waterline is a procedural finish on the existing bank face.
const waterlineSources=new Set(['relation/8727387','relation/14890481','relation/17880216','relation/9600800']);
export function shoreSurfaceUV(geometry,entry,repeatMetres,sourceKey){
  verticalSurfaceUV(geometry,entry,repeatMetres);
  // Preserve the metre-based brick UV. The R channel carries height within
  // each revetment quad and survives the existing static mesh batching.
  const heights=new Float32Array(geometry.attributes.position.count*3).fill(1);
  if(waterlineSources.has(sourceKey)){
    // waterShoreGeometry emits top, bottom, top / top, bottom, bottom.
    for(let i=0;i<heights.length;i+=18)heights[i+3]=heights[i+12]=heights[i+15]=0;
  }
  geometry.setAttribute('color',new THREE.BufferAttribute(heights,3));
  return geometry;
}
export function useShoreWaterline(material){
  material.vertexColors=true;
  material.customProgramCacheKey=()=> 'shore-waterline';
  material.onBeforeCompile=shader=>{
    shader.vertexShader=shader.vertexShader
      .replace('#include <common>','#include <common>\nvarying vec2 vShoreWorldXZ;')
      .replace('#include <project_vertex>','#include <project_vertex>\nvShoreWorldXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <common>','#include <common>\nvarying vec2 vShoreWorldXZ;')
      .replace('#include <color_fragment>',
        `diffuseColor.rgb *= 1.0 - 0.08 * (1.0 - smoothstep(0.0, 0.20, vColor.r));
        float shoreDamp = 1.0 - smoothstep(0.0, 0.36, vColor.r);
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.86, 0.89, 0.91), shoreDamp * 0.45);
        float shoreWave = 0.5 + 0.5 * sin(vShoreWorldXZ.x * 0.17 + cos(vShoreWorldXZ.y * 0.19) * 1.4);
        float shoreCrest = smoothstep(0.70, 0.98, vColor.r) * (1.0 - smoothstep(0.995, 1.0, vColor.r));
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.90, 0.95, 0.84), shoreCrest * (0.35 + 0.25 * shoreWave));`);
  };
  return material;
}

const ROAD_REFLECTION_TIERS = {
  low: {desktop:0,mobile:0,range:0,signRange:0},
  medium: {desktop:4,mobile:2,range:48,signRange:90},
  high: {desktop:8,mobile:4,range:72,signRange:138},
};
const REFLECTION_LAYER_FADE = [.55, 1.35];

const roadReflectionGLSL = `
  varying float vWetRoadY;
  uniform int uRoadEmitterCount;
  uniform vec4 uRoadEmitters[CITY_ROAD_EMITTER_LIMIT]; // xyz = light, w = support elevation
  uniform vec4 uRoadEmitterColors[CITY_ROAD_EMITTER_LIMIT]; // rgb = radiance, w = half width
  uniform vec2 uRoadEmitterFacing[CITY_ROAD_EMITTER_LIMIT];

  vec3 wetRoadReflectedLights(vec3 viewNormal, float fresnel, float roughness, float ripple) {
    vec3 result = vec3(0.0);
    vec2 eye = cameraPosition.xz + uRenderOrigin;
    float eyeHeight = max(cameraPosition.y - vWetRoadY, 0.15);
    vec3 roadNormal = viewNormal * mat3(viewMatrix);
    float level = smoothstep(0.78, 0.98, roadNormal.y);
    for (int i = 0; i < CITY_ROAD_EMITTER_LIMIT; i++) {
      if (i >= uRoadEmitterCount) break;
      vec4 light = uRoadEmitters[i];
      float layer = 1.0 - smoothstep(${REFLECTION_LAYER_FADE.join(', ')}, abs(vWetRoadY - light.w));
      if (layer <= 0.0) continue;
      vec2 ray = light.xz - eye;
      float span = max(length(ray), 0.05);
      vec2 forward = ray / span;
      vec2 side = vec2(-forward.y, forward.x);
      vec2 facing = uRoadEmitterFacing[i];
      vec2 toRoad = vWetRoadXZ - light.xz;
      float facingWeight = 1.0 - dot(facing, facing)
        + dot(facing, facing) * smoothstep(0.0, 0.65, dot(facing, toRoad) / max(length(toRoad), 0.05));
      float lightHeight = max(light.y - vWetRoadY, 0.15);
      float along = span * eyeHeight / (eyeHeight + lightHeight);
      vec2 offset = vWetRoadXZ - eye - forward * along;
      offset += roadNormal.xz * min(along, 12.0) * 0.5;
      float gloss = 1.0 - roughness;
      float width = 1.40 * uRoadEmitterColors[i].w + 0.025 * along + 0.55 * roughness;
      float extent = clamp(0.24 * span + 4.0 * roughness, 2.3, 15.0);
      vec2 band = vec2(dot(offset, side) / width, dot(offset, forward) / extent);
      float stripe = 1.0 - smoothstep(0.10, 1.0, dot(band, band));
      float incidence = lightHeight / length(vec3(toRoad, lightHeight));
      result += uRoadEmitterColors[i].rgb * stripe * layer * facingWeight
        * level * mix(0.32, 1.0, gloss) * (0.76 + 0.54 * fresnel)
        * (0.55 + 0.45 * incidence) * ripple;
    }
    return min(result, vec3(0.90));
  }`;

export function createRoadWetness({quality='low', mobile=false}={}){
  const uniforms={
    uRainWetness:{value:0},
    uRainRippleTime:{value:0},
    uRenderOrigin:{value:new THREE.Vector2()},
    uRoadSSR:{value:0},
  };
  const reflectionUniforms={
    uRoadEmitterCount:{value:0},
    uRoadEmitters:{value:Array.from({length:8},()=>new THREE.Vector4())},
    uRoadEmitterColors:{value:Array.from({length:8},()=>new THREE.Vector4())},
    uRoadEmitterFacing:{value:Array.from({length:8},()=>new THREE.Vector2())},
  };
  const reflectionMaterials=new Set();
  const prewarmedVariants=new Map();
  let prewarmGeometry=null;
  let prewarmOffscreenTarget=null;
  const color=new THREE.Color();
  const nearest=[];
  const nearestSigns=[];
  let tier=ROAD_REFLECTION_TIERS[quality]??ROAD_REFLECTION_TIERS.low;
  const emitterLimit=()=>tier[mobile?'mobile':'desktop'];
  const signRange=()=>mobile?tier.range:tier.signRange;
  function clearPrewarmProbes(){
    for(const probe of prewarmedVariants.values()){
      probe.material?.dispose?.();
    }
    prewarmedVariants.clear();
  }
  function configureReflection(material){
    const limit=emitterLimit();
    const previous=material.defines.CITY_ROAD_EMITTER_LIMIT;
    if(limit)material.defines.CITY_ROAD_EMITTER_LIMIT=limit;
    else delete material.defines.CITY_ROAD_EMITTER_LIMIT;
    return previous!==material.defines.CITY_ROAD_EMITTER_LIMIT;
  }
  function syncReflectionMaterials(previousWet){
    const wet=uniforms.uRainWetness.value>0;
    if(wet===previousWet)return;
    if(!wet)reflectionUniforms.uRoadEmitterCount.value=0;
    for(const material of reflectionMaterials){
      if(configureReflection(material))material.needsUpdate=true;
    }
  }
  return {
    prewarmStep({renderer=null,camera=null,scene=null}={}){
      const limit=emitterLimit();
      if(!limit||!renderer||!camera||typeof renderer.compile!=='function'||reflectionMaterials.size===0)return true;
      for(const material of reflectionMaterials){
        const baseKey=typeof material.customProgramCacheKey==='function'?material.customProgramCacheKey():'';
        const defs=material.defines?Object.entries(material.defines).filter(([k])=>k!=='CITY_ROAD_EMITTER_LIMIT').sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${k}=${v}`).join(','):'';
        const variantKey=`${material.type}|${baseKey}|${defs}|map=${Boolean(material.map)}|vc=${Boolean(material.vertexColors)}|t=${Boolean(material.transparent)}|s=${material.side}|L=${limit}`;
        if(prewarmedVariants.has(variantKey))continue;
        if(!prewarmGeometry){
          prewarmGeometry=new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(0,0,0),new THREE.Vector3(1,0,0),new THREE.Vector3(0,0,1),
          ]);
          prewarmGeometry.setAttribute('normal',new THREE.Float32BufferAttribute([0,1,0,0,1,0,0,1,0],3));
          prewarmGeometry.setAttribute('uv',new THREE.Float32BufferAttribute([0,0,1,0,0,1],2));
          prewarmGeometry.setAttribute('color',new THREE.Float32BufferAttribute([1,1,1,1,1,1,1,1,1],3));
        }
        const cloned=material.clone();
        cloned.defines={...(material.defines??{}),CITY_ROAD_EMITTER_LIMIT:limit};
        cloned.onBeforeCompile=material.onBeforeCompile;
        cloned.customProgramCacheKey=material.customProgramCacheKey;
        const probe=new THREE.Mesh(prewarmGeometry,cloned);
        probe.frustumCulled=false;
        probe.receiveShadow=true;
        const prevTarget=renderer.getRenderTarget?.()??null;
        try{
          renderer.compile(probe,camera,scene??undefined);
          if(typeof renderer.setRenderTarget==='function'){
            prewarmOffscreenTarget??=new THREE.WebGLRenderTarget(1,1,{type:THREE.HalfFloatType,depthBuffer:false});
            renderer.setRenderTarget(prewarmOffscreenTarget);
            renderer.compile(probe,camera,scene??undefined);
          }
        }catch{
          // ignore headless/mock renderer compile errors
        }finally{
          if(prewarmOffscreenTarget){
            try{renderer.setRenderTarget?.(prevTarget);}catch{}
          }
        }
        prewarmedVariants.set(variantKey,probe);
        return false;
      }
      return true;
    },
    disposePrewarm(){
      clearPrewarmProbes();
      prewarmGeometry?.dispose?.();
      prewarmGeometry=null;
      prewarmOffscreenTarget?.dispose?.();
      prewarmOffscreenTarget=null;
    },
    setWeather(mode){
      const previousWet=uniforms.uRainWetness.value>0;
      uniforms.uRainWetness.value=Number(mode==='rain');
      syncReflectionMaterials(previousWet);
    },
    setWetness(value){
      const previousWet=uniforms.uRainWetness.value>0;
      uniforms.uRainWetness.value=value;
      syncReflectionMaterials(previousWet);
    },
    setScreenReflections(enabled){uniforms.uRoadSSR.value=Number(enabled);},
    get wetness(){return uniforms.uRainWetness.value;},
    get emitterLimit(){return emitterLimit();},
    get reflectionRange(){return signRange();},
    get reflectsVehicles(){return tier===ROAD_REFLECTION_TIERS.high;},
    setQuality(value){
      if(!Object.hasOwn(ROAD_REFLECTION_TIERS,value)||tier===ROAD_REFLECTION_TIERS[value])return;
      tier=ROAD_REFLECTION_TIERS[value];
      reflectionUniforms.uRoadEmitterCount.value=0;
      for(const material of reflectionMaterials){
        configureReflection(material);
        material.needsUpdate=true;
      }
    },
    syncEmitters(camera,supportY,night,emitters,visible=()=>true){
      reflectionUniforms.uRoadEmitterCount.value=0;
      const limit=emitterLimit();
      if(!limit||!uniforms.uRainWetness.value||night<=.01)return;
      nearest.length=0;
      nearestSigns.length=0;
      const signSlots=Math.max(1,Math.floor(limit/3));
      for(const emitter of emitters){
        if(emitter.moving&&tier!==ROAD_REFLECTION_TIERS.high)continue;
        const {x,y,z,surfaceY}=emitter;
        if(![x,y,z,surfaceY,supportY].every(Number.isFinite)||y<=surfaceY||Math.abs(surfaceY-supportY)>2.5)continue;
        const distance=(x-camera.x)**2+(z-camera.z)**2;
        // Reserve a small share of the existing slots for visible signs so
        // nearby traffic cannot fill the entire list before sight checks.
        const sign=!emitter.moving&&Boolean(emitter.facingX||emitter.facingZ);
        const range=sign?signRange():tier.range;
        if(distance>=range**2)continue;
        const priority=distance*(emitter.moving?1.25:1);
        const candidates=sign?nearestSigns:nearest;
        const capacity=sign?3*signSlots:2*limit;
        let slot=candidates.length;
        while(slot>0&&priority<candidates[slot-1].priority)slot--;
        if(slot>=capacity)continue;
        candidates.splice(slot,0,{emitter,distance,priority,sign,range});
        if(candidates.length>capacity)candidates.pop();
      }
      let count=0;
      for(const candidates of [nearestSigns,nearest]){
        const cap=candidates===nearestSigns?signSlots:limit;
        for(const {emitter,distance,sign,range} of candidates){
          const {x,y,z,surfaceY,facingX=0,facingZ=0,width=.33,gain=.7}=emitter;
          // Stacked tubes over the same pavement use one slot. Keep the
          // remaining sign slots available for a different reflection.
          if(sign&&reflectionUniforms.uRoadEmitters.value.some((other,i)=>
            i<count&&(other.x-x)**2+(other.z-z)**2<2.5**2))continue;
          if(!visible(emitter))continue;
          const fade=1-THREE.MathUtils.smoothstep(Math.sqrt(distance),range*.7,range);
          color.setHex(emitter.color).multiplyScalar(fade*night*gain*(sign?2.45:1.18));
          reflectionUniforms.uRoadEmitters.value[count].set(x,y,z,surfaceY);
          reflectionUniforms.uRoadEmitterColors.value[count].set(color.r,color.g,color.b,width);
          reflectionUniforms.uRoadEmitterFacing.value[count].set(facingX,facingZ);
          if(++count===cap)break;
        }
      }
      reflectionUniforms.uRoadEmitterCount.value=count;
    },
    setTime(seconds){if(Number.isFinite(seconds))uniforms.uRainRippleTime.value=seconds%256;},
    setOrigin(x,z){uniforms.uRenderOrigin.value.set(x,z);},
    apply(material,surface=null){
      const ground=surface?.texture==='ground';
      const relief=surface&&!ground;
      const paving=surface?.texture==='paving';
      const finish=material.map?.userData.pixelSurface;
      const terrainCover=Boolean(material.userData.groundCover);
      const grass=ground&&(finish==='grass'||terrainCover);
      const earth=ground&&(finish==='earth'||finish==='gravel');
      const skyReflection=Boolean(surface?.uFacadeSkyTop && surface?.uFacadeSkyHorizon);
      const screenReflection=Boolean(surface?.reflections && !ground && !material.transparent && material.depthWrite);
      const compileBase=material.onBeforeCompile;
      const baseBatchable=compileBase===THREE.Material.prototype.onBeforeCompile||material.userData?.renderPageBatchable===true;
      const baseKey=material.customProgramCacheKey();
      // Three includes defines in its program key. Keep the wet-road hook's
      // public key stable for callers that use it to find weather uniforms.
      if(relief)material.defines={...material.defines,CITY_ROAD_RELIEF:paving?2:1};
      if(skyReflection)material.defines={...material.defines,CITY_ROAD_SKY_REFLECTION:1};
      if(screenReflection)material.defines={...material.defines,CITY_ROAD_SSR:1};
      if(surface?.reflections&&!ground){
        material.defines={...material.defines};
        reflectionMaterials.add(material);
        configureReflection(material);
      }
      const groundUniforms=ground?{uGroundGrass:{value:grass?1:0},uGroundEarth:{value:earth?1:0}}:null;
      if(groundUniforms)material.userData={...material.userData,groundWetnessUniforms:groundUniforms};
      material.userData.renderPageBatchable=baseBatchable&&!terrainCover;
      material.customProgramCacheKey=()=> ground?`ground-wetness-lambert:${baseKey}${terrainCover?':cover':''}`:'road-wetness-lambert-v1';
      material.onBeforeCompile=(shader,renderer)=>{
        compileBase.call(material,shader,renderer);
        Object.assign(shader.uniforms,uniforms);
        if(groundUniforms)Object.assign(shader.uniforms,groundUniforms);
        if(relief){
          const {uCitySunDirection,uCityNight}=surface;
          Object.assign(shader.uniforms,{uCitySunDirection,uCityNight});
        }
        if(skyReflection){
          const {uFacadeSkyTop,uFacadeSkyHorizon}=surface;
          Object.assign(shader.uniforms,{uFacadeSkyTop,uFacadeSkyHorizon});
        }
        const coloredReflection=Boolean(material.defines?.CITY_ROAD_EMITTER_LIMIT);
        if(surface?.reflections&&!ground)Object.assign(shader.uniforms,reflectionUniforms);
        shader.vertexShader=shader.vertexShader
          .replace('#include <common>',`#include <common>
            uniform vec2 uRenderOrigin;
            varying vec2 vWetRoadXZ;
            ${coloredReflection?'varying float vWetRoadY;':''}`)
          .replace('#include <project_vertex>',`#include <project_vertex>
            vec4 wetRoadPosition = vec4(transformed, 1.0);
            #ifdef USE_BATCHING
              wetRoadPosition = batchingMatrix * wetRoadPosition;
            #endif
            #ifdef USE_INSTANCING
              wetRoadPosition = instanceMatrix * wetRoadPosition;
            #endif
            vWetRoadXZ = (modelMatrix * wetRoadPosition).xz + uRenderOrigin;
            ${coloredReflection?'vWetRoadY = (modelMatrix * wetRoadPosition).y;':''}`);
        shader.fragmentShader=shader.fragmentShader
          .replace('#include <common>',`#include <common>
            uniform float uRainWetness, uRainRippleTime, uRoadSSR;
            varying vec2 vWetRoadXZ;
            ${coloredReflection?`uniform vec2 uRenderOrigin; ${roadReflectionGLSL}`:''}
            ${skyReflection?'uniform vec3 uFacadeSkyTop, uFacadeSkyHorizon;':''}
            ${ground?'uniform float uGroundGrass, uGroundEarth;':''}
            ${relief?`uniform vec3 uCitySunDirection;
            uniform float uCityNight;
            ${cityMicroReliefGLSL}`:''}

            float wetRoadHash(vec2 p) {
              vec3 q = fract(vec3(p.xyx) * 0.1031);
              q += dot(q, q.yzx + 33.33);
              return fract((q.x + q.y) * q.z);
            }
            float wetRoadNoise(vec2 p) {
              vec2 cell = floor(p);
              vec2 f = fract(p);
              f = f * f * (3.0 - 2.0 * f);
              return mix(mix(wetRoadHash(cell), wetRoadHash(cell + vec2(1, 0)), f.x),
                         mix(wetRoadHash(cell + vec2(0, 1)), wetRoadHash(cell + vec2(1, 1)), f.x), f.y);
            }`)
          // Keep Lambert's baseline diffuse lighting and add a dielectric lobe
          // to its existing shadowed light loop only when the road is wet.
          .replace('#include <lights_lambert_pars_fragment>',THREE.ShaderChunk.lights_lambert_pars_fragment
            .replace('float specularStrength;','float specularStrength;\nfloat wetRoughness;')
            .replace('reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );',`
              reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
              if (uRainWetness > 0.0 && dotNL > 0.0) {
                vec3 halfDir = normalize(directLight.direction + geometryViewDir);
                float nh = saturate(dot(geometryNormal, halfDir));
                float nv = saturate(dot(geometryNormal, geometryViewDir));
                float a2 = pow4(material.wetRoughness);
                float d = (nh * a2 - nh) * nh + 1.0;
                float distribution = a2 / (PI * d * d);
                float visibility = 0.5 / max(
                  dotNL * sqrt(nv * nv * (1.0 - a2) + a2) +
                  nv * sqrt(dotNL * dotNL * (1.0 - a2) + a2), 0.001);
                float fresnel = 0.02 + 0.98 * pow(1.0 - saturate(dot(geometryViewDir, halfDir)), 5.0);
                reflectedLight.directSpecular += irradiance * min(1.7 * distribution * visibility * fresnel, 0.55);
              }`))
          .replace('#include <lights_lambert_fragment>',`
            // Evaluate screen-space derivatives before the weather branch.
            vec2 wetFootprint = fwidth(vWetRoadXZ);
            float wetPixel = max(wetFootprint.x, wetFootprint.y);
            float wetFilm = 0.0;
            float skyPuddle = 0.0;
            float wetMicroSheen = 0.0;
            ${ground?`float vegetation = 0.0;
            if (uGroundGrass > 0.5) {
              vegetation = smoothstep(-0.025, 0.10, diffuseColor.g - diffuseColor.r);
              ${terrainCover?'vegetation *= 1.0 - smoothstep(3.5, 4.0, coverLayer);':''}
              diffuseColor.rgb *= mix(vec3(1.0), vec3(0.79, 1.27, 1.10), vegetation);
              diffuseColor.rgb += vegetation * vec3(0.005, 0.022, 0.009);
              // World-space low-frequency tonal variation + distance-faded near grass blades, continuous across chunks.
              float grassBroad = wetRoadNoise(vWetRoadXZ * vec2(0.085, 0.072)) * 0.65
                               + wetRoadNoise(vWetRoadXZ * vec2(0.19, 0.23) + vec2(11.3, 4.7)) * 0.35;
              float grassDetailFade = (1.0 - smoothstep(0.035, 0.22, wetPixel))
                                    * (1.0 - smoothstep(14.0, 42.0, length(vViewPosition)));
              float grassMicro = 0.0;
              if (grassDetailFade > 0.001) {
                float grassTuft = wetRoadNoise(vWetRoadXZ * 1.65 + vec2(3.1, 7.4));
                float grassBlade = wetRoadNoise(vWetRoadXZ * vec2(5.8, 4.3) + vec2(grassTuft * 1.2, -grassTuft * 0.9));
                grassMicro = ((grassTuft - 0.5) * 0.14 + (grassBlade - 0.5) * 0.16) * grassDetailFade;
              }
              vec3 grassPatchTint = mix(vec3(0.93, 0.96, 0.90), vec3(1.07, 1.04, 0.95), grassBroad);
              diffuseColor.rgb *= mix(vec3(1.0), grassPatchTint * (1.0 + grassMicro), vegetation);
            }
            if (uGroundEarth > 0.5) {
              diffuseColor.rgb *= vec3(1.00, 1.07, 1.16);
            }`:''}
            ${relief?`// Shade the mineral surface before applying the weather layer.
            vec2 roadCell = vWetRoadXZ * ${paving?'vec2(2.0, 2.6)':'vec2(15.0, 17.0)'};
            vec2 roadFootprint = abs(dFdx(roadCell)) + abs(dFdy(roadCell));
            vec3 roadNormal = citySafeDirection(normal * mat3(viewMatrix));
            float roadGrazing = cityGrazingLight(roadNormal, uCitySunDirection) * (1.0 - uCityNight);
            ${paving?`vec2 roadCrossJoint = cityJointRelief(roadCell.y, roadFootprint.y);
            vec2 roadLongJoint = cityJointRelief(roadCell.x + 0.5 * mod(floor(roadCell.y), 2.0), roadFootprint.x);
            float stoneJoint = max(roadCrossJoint.x, roadLongJoint.x);
            diffuseColor.rgb *= mix(vec3(1.09, 1.13, 1.19), vec3(0.75), uCityNight);
            float roadBaseRelief = -0.065 * stoneJoint
              + 0.13 * roadGrazing * dot(vec2(roadLongJoint.y, roadCrossJoint.y), uCitySunDirection.xz);`
            :`float roadGrainFade = 1.0 - smoothstep(0.12, 0.50, max(roadFootprint.x, roadFootprint.y));
            float roadGrain = wetRoadHash(floor(roadCell)) - 0.5;
            vec2 roadAggregateSlope = sin(roadCell * 6.2831853);
            float roadBaseRelief = roadGrainFade * (0.10 * roadGrain
              + 0.035 * roadGrazing * dot(roadAggregateSlope, uCitySunDirection.xz));`}
            diffuseColor.rgb *= 1.0 + roadBaseRelief;`:''}
            float roughnessFactor = 1.0;
            if (uRainWetness > 0.0) {
              float levelness = saturate(dot(normal, viewMatrix[1].xyz));
              ${paving?`float puddleNoise = 0.055 + 0.84 * wetRoadNoise(vWetRoadXZ * vec2(0.24, 0.21))
                                           + 0.16 * wetRoadNoise(vWetRoadXZ * vec2(0.38, 0.34));
              wetFilm = smoothstep(0.54, 0.68, puddleNoise) * smoothstep(0.87, 0.995, levelness);
              wetFilm = smoothstep(0.06, 0.94, wetFilm);
              diffuseColor.rgb *= 1.0 - uRainWetness * (mix(0.33, 0.44, wetFilm)
                                                      + stoneJoint * mix(0.13, 0.07, wetFilm));
              roughnessFactor = mix(1.0, 0.16, uRainWetness * wetFilm);`:
              `float broadFilm = 0.82 * wetRoadNoise(vWetRoadXZ * vec2(0.14, 0.11))
                              + 0.18 * wetRoadNoise(vWetRoadXZ * vec2(0.28, 0.25));
              wetFilm = smoothstep(0.38, 0.63, broadFilm) * smoothstep(0.55, 0.92, levelness);
              float puddleEdge = clamp(wetPixel * 0.07, 0.012, 0.09);
              skyPuddle = smoothstep(0.56 - puddleEdge, 0.56 + puddleEdge, broadFilm)
                        * smoothstep(0.87, 0.995, levelness);
              diffuseColor.rgb *= 1.0 - uRainWetness * ${ground?'mix(0.23, 0.38, broadFilm)':'mix(0.28, 0.36, wetFilm)'};
              roughnessFactor = mix(1.0, ${ground?'mix(0.78, 0.55, wetFilm)':'mix(0.34, 0.10, wetFilm)'}, uRainWetness);`}
              float shimmerFade = (1.0 - smoothstep(0.06, 0.32, wetPixel)) * wetFilm;
              float microA = wetRoadNoise(vWetRoadXZ * 1.45 + vec2(uRainRippleTime * 0.42, -uRainRippleTime * 0.31));
              float microB = wetRoadNoise(vWetRoadXZ * 2.35 - vec2(uRainRippleTime * 0.29, uRainRippleTime * 0.37));
              wetMicroSheen = shimmerFade * (0.5 + 0.5 * (microA * 0.65 + microB * 0.35));
            }
            #include <lights_lambert_fragment>
            material.wetRoughness = roughnessFactor;`)
          .replace('#include <envmap_fragment>',`#include <envmap_fragment>
            if (uRainWetness > 0.0) {
              float wetViewDist = length(vViewPosition);
              float wetDistFade = 1.0 - smoothstep(45.0, 185.0, wetViewDist);
              float wetFresnel = 0.04 + 0.96 * pow(1.0 - saturate(dot(normal, geometryViewDir)), 2.5);
              vec3 reflectedSky = vec3(0.0);
              ${skyReflection?`vec3 reflectionDir = reflect(-geometryViewDir, normal);
              float reflectedElevation = saturate(dot(reflectionDir, viewMatrix[1].xyz));
              reflectedSky = mix(uFacadeSkyHorizon, uFacadeSkyTop, pow(reflectedElevation, 0.55));`: `
              #if NUM_HEMI_LIGHTS > 0
                reflectedSky = hemisphereLights[0].skyColor;
              #endif`}
              float microGlint = 0.96 + 0.22 * wetMicroSheen;
              ${paving?`// Keep the reflected sky inside the puddle mask, including the direct glint.
              vec3 puddleSky = reflectedSky * vec3(0.62, 0.82, 1.04);
              vec3 sheen = puddleSky * (0.14 + 0.28 * wetFresnel) * microGlint
                         + 0.45 * reflectedLight.directSpecular;
              outgoingLight += uRainWetness * wetFilm * wetDistFade * min(sheen, vec3(0.34));`:
              `vec3 sheen = reflectedLight.directSpecular * mix(0.65, 1.55, wetFilm);
              float puddleGloss = (1.0 - roughnessFactor) * ${ground?'mix(0.16, 0.38, wetFilm)':'mix(0.20, 1.0, wetFilm)'};
              sheen += reflectedSky * (${ground?'0.08 + 0.85':'0.06 + 1.55'} * wetFresnel) * puddleGloss * microGlint * (0.18 + 0.82 * wetDistFade);
              // Broad sky highlights remain visible under overcast lighting without a direct sun glint.
              vec3 puddleSky = reflectedSky * vec3(0.85, 0.95, 1.06);
              sheen += puddleSky * skyPuddle * wetDistFade * (0.27 + 0.48 * wetFresnel)
                ${ground?'* mix(1.0, 0.12, vegetation)':''};
              outgoingLight += uRainWetness * min(sheen, vec3(${ground?'0.09':'0.38'}) + 0.24 * skyPuddle);`}
              ${coloredReflection?`
              float reflectionFilm = smoothstep(0.06, 0.62, wetFilm);
              float brokenReflection = mix(0.80, 1.10, wetRoadNoise(vWetRoadXZ * vec2(0.75, 0.85)) * 0.75 + 0.25);
              float nearAnalyticWeight = 1.0 - smoothstep(24.0, 48.0, wetViewDist);
              if (uRoadSSR < 0.5) outgoingLight += uRainWetness * reflectionFilm * (0.44 + 0.56 * wetDistFade)
                * wetRoadReflectedLights(normal, wetFresnel, roughnessFactor, microGlint * brokenReflection);
              else if (nearAnalyticWeight > 0.001) outgoingLight += uRainWetness * reflectionFilm * nearAnalyticWeight * (0.44 + 0.56 * wetDistFade)
                * wetRoadReflectedLights(normal, wetFresnel, roughnessFactor, microGlint * brokenReflection);
              outgoingLight += uRainWetness * reflectionFilm * wetDistFade * reflectedSky * 0.21;`:''}
            }`);
        if(screenReflection)shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`
            #include <opaque_fragment>
            float puddleDist = length(vViewPosition);
            float puddleMask = ${paving?'wetFilm':'max(skyPuddle,0.22*wetFilm)'}*smoothstep(24.0,48.0,puddleDist);
            float puddleView = 0.12+0.62*pow(1.0-saturate(dot(normal,geometryViewDir)),2.5);
            gl_FragColor.a = 1.0-uRoadSSR*uRainWetness*puddleMask*puddleView
              *(1.0-smoothstep(70.0,185.0,puddleDist));`);
      };
      return material;
    },
  };
}

export function terrainFootprintRange(region,entry,heightAt){
 const terrain=entry.terrain;
 if(!terrain||!Number.isFinite(terrain.size)||!Number.isInteger(terrain.resolution)||terrain.resolution<2||typeof heightAt!=='function')throw new TypeError('Planting terrain requires the actual support grid');
 const points=[];
 // The rendered DEM is piecewise triangular. Its extrema on this footprint
 // occur at clipped boundary intersections or at grid vertices inside it.
 for(const ring of[region.polygon,...region.holes])ring.forEach((a,i)=>{const b=ring[(i+1)%ring.length];for(const t of terrainEdgeCuts(a,b,entry))points.push([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]);});
 const step=terrain.size/(terrain.resolution-1),xs=region.polygon.map(p=>p[0]),zs=region.polygon.map(p=>p[1]);
 for(let iz=Math.ceil((Math.min(...zs)-entry.originZ)/step);iz<=Math.floor((Math.max(...zs)-entry.originZ)/step);iz++)for(let ix=Math.ceil((Math.min(...xs)-entry.originX)/step);ix<=Math.floor((Math.max(...xs)-entry.originX)/step);ix++){
  const p=[entry.originX+ix*step,entry.originZ+iz*step];if(regionContains(region,...p))points.push(p);
 }
 const heights=points.map(p=>heightAt(...p));if(!heights.length||!heights.every(Number.isFinite))throw new RangeError('Planting bed has no finite terrain support');
 return{minY:Math.min(...heights),maxY:Math.max(...heights),samples:points.length};
}
