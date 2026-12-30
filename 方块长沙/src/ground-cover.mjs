import * as THREE from 'three';
import {createCityMaterial,srgbTintLUT} from './city-materials.mjs';

// Shared ground cover: ESA WorldCover 2021 at 10 m, resampled to 8 m cells.
// One texture array holds a pixel look per cover layer; each fragment picks
// its layer from the chunk's cell index, so built-up blocks, trees, cropland
// and bare ground read differently without new geometry. Explicit OSM
// surface/cover overlays still draw above this layer.
export const COVER_LAYERS=['grass','tree','shrub','crop','built','bare','wet','wetland'];
// Pixel surface + tint for each cover layer (tint multiplies the texture).
export const COVER_LOOKS={
 grass:{texture:'grass',tint:0xe2d6ff},
 tree:{texture:'grass',tint:0xb5aed4},
 shrub:{texture:'grass',tint:0xcbbde5},
 // A 10m class supplies no row direction/spacing or bare-soil furrows.
 // Keep the source crop index and a quiet herbaceous default; observed field
 // layouts can still explicitly use the authored `crop` surface texture.
 crop:{texture:'grass',tint:0xead7ff},
 built:{texture:'yard',tint:0xf3dec0}, // warm neutral mineral estimate, no inferred vegetation or slab layout
 bare:{texture:'earth',tint:0xffffff},
 wet:{texture:'earth',tint:0x969594},
 wetland:{texture:'grass',tint:0x9cb0d8},
};
export const TREE_SHADES=[0xffffff,0xd9e6c9,0xc2d6b6];

// The two channels describe distance to mapped green edges and real shore
// lines. Work in short spans so diagonal edges never scan their entire AABB.
export function naturalGroundMargins(entry, greens, waters) {
 const greenRings=greens.flatMap(a=>[a.polygon,...a.holes??[]]);
 const shores=waters.flatMap(w=>w.shoreLines??[]);
 if(!greenRings.length&&!shores.length)return null;
 const size=entry.terrain.size,n=Math.ceil(size/2),step=size/n;
 const pixels=new Uint8Array(n*n*2);
 const raster=(a,b,channel,radius)=>{
  const ax=a[0]-entry.originX,az=a[1]-entry.originZ,dx=b[0]-a[0],dz=b[1]-a[1];
  const length=Math.hypot(dx,dz);
  if(!length)return;
  const spans=Math.ceil(length/8);
  for(let i=0;i<spans;i++){
   const x0=ax+dx*i/spans,x1=ax+dx*(i+1)/spans,z0=az+dz*i/spans,z1=az+dz*(i+1)/spans;
   const lo=v=>Math.max(0,Math.floor((v-radius)/step));
   const hi=v=>Math.min(n-1,Math.floor((v+radius)/step));
   for(let z=lo(Math.min(z0,z1));z<=hi(Math.max(z0,z1));z++)for(let x=lo(Math.min(x0,x1));x<=hi(Math.max(x0,x1));x++){
    const px=(x+.5)*step-ax,pz=(z+.5)*step-az;
    const t=THREE.MathUtils.clamp((px*dx+pz*dz)/(length*length),0,1);
    const strength=1-Math.hypot(px-t*dx,pz-t*dz)/radius;
    const index=(z*n+x)*2+channel;
    pixels[index]=Math.max(pixels[index],Math.round(255*strength));
   }
  }
 };
 for(const ring of greenRings)for(let i=0;i<ring.length;i++){
  const a=ring[i],b=ring[(i+1)%ring.length];
  // A polygon clipped to its owner has no visible boundary at the tile cut.
  if([entry.originX,entry.originX+size].some(x=>a[0]===x&&b[0]===x)||
     [entry.originZ,entry.originZ+size].some(z=>a[1]===z&&b[1]===z))continue;
  raster(a,b,0,4.5);
 }
 for(const line of shores)for(let i=1;i<line.length;i++)raster(line[i-1],line[i],1,6);
 const texture=new THREE.DataTexture(pixels,n,n,THREE.RGFormat);
 texture.magFilter=texture.minFilter=THREE.LinearFilter;
 texture.needsUpdate=true;
 return texture;
}

export function featherGreenSurface(material, entry, margins) {
 const repeat=material.map.userData.repeatMetres/material.map.repeat.x;
 const chunkSize=entry.terrain.size, originX=entry.originX, originZ=entry.originZ;
 let liveMargins=margins;
 material.addEventListener('dispose',()=>{
  liveMargins=null;
  material.onBeforeCompile=THREE.Material.prototype.onBeforeCompile;
 });
 material.onBeforeCompile=shader=>{
  Object.assign(shader.uniforms,{greenMargins:{value:liveMargins},greenRepeat:{value:repeat},
   greenChunk:{value:chunkSize},greenOrigin:{value:new THREE.Vector2(originX,originZ)}});
  shader.fragmentShader=`uniform sampler2D greenMargins;
   uniform float greenRepeat, greenChunk;
   uniform vec2 greenOrigin;
   `+shader.fragmentShader.replace('#include <map_fragment>',`
    #include <map_fragment>
    vec2 greenWorld=vMapUv*greenRepeat;
    vec2 greenFw=fwidth(greenWorld);
    float greenDetailFade=1.0-smoothstep(.06,.36,max(greenFw.x,greenFw.y));
    float edge=texture2D(greenMargins,(greenWorld-greenOrigin)/greenChunk).r;
    float scallop=sin(dot(greenWorld,vec2(.64,.85)))*cos(dot(greenWorld,vec2(.39,-.52)))*greenDetailFade;
    if (edge>.78+.12*scallop) discard;
    diffuseColor.rgb*=mix(vec3(1.0),vec3(.91,.93,.88),smoothstep(.18,.83,edge));
   `);
 };
 material.customProgramCacheKey=()=>'green-edge-dither-v1';
 return material;
}

function base64Bytes(text){
 if(typeof atob==='function')return Uint8Array.from(atob(text),c=>c.charCodeAt(0));
 return new Uint8Array(Buffer.from(text,'base64'));
}

export function decodeCoverRuns(text,count){
 const raw=base64Bytes(text),out=new Uint8Array(count);let at=0;
 for(let i=0;i+1<raw.length;i+=2){const layer=raw[i],length=raw[i+1];if(layer>=COVER_LAYERS.length||at+length>count)throw new RangeError('Ground cover runs exceed the chunk grid');out.fill(layer,at,at+length);at+=length;}
 if(at!==count)throw new RangeError('Ground cover runs do not fill the chunk grid');
 return out;
}

// Validated per-chunk cover; cells are rows along +Z of `size` cells of `cell` metres.
export function readGroundCover(payload,chunkSize){
 if(!payload)return null;
 if(payload.schemaVersion!==1||!Number.isInteger(payload.size)||payload.size*payload.cell!==chunkSize||JSON.stringify(payload.layers)!==JSON.stringify(COVER_LAYERS))throw new TypeError('Unsupported ground cover payload');
 const trees=payload.trees??[];if(trees.length%4)throw new TypeError('Ground cover trees are not [x dm, z dm, scale %, shade] quadruples');
 const cover={cell:payload.cell,size:payload.size,cells:decodeCoverRuns(payload.runs,payload.size*payload.size),trees,shares:payload.shares??{}};
 cover.layerAt=(localX,localZ)=>{const n=cover.size,gx=Math.min(n-1,Math.max(0,Math.floor(localX/cover.cell))),gz=Math.min(n-1,Math.max(0,Math.floor(localZ/cover.cell)));return COVER_LAYERS[cover.cells[gz*n+gx]];};
 return cover;
}

// [{x,z,scale,shade}] in chunk-local metres.
export function coverTrees(cover){
 const out=[];
 for(let i=0;i<cover.trees.length;i+=4)out.push({x:cover.trees[i]/10,z:cover.trees[i+1]/10,scale:cover.trees[i+2]/100,shade:cover.trees[i+3]%TREE_SHADES.length});
 return out;
}

// One texel per cell, nearest-filtered: the layer index (value/255 in the shader).
export function coverIndexTexture(cover){
 const t=new THREE.DataTexture(cover.cells,cover.size,cover.size,THREE.RedFormat,THREE.UnsignedByteType);
 t.magFilter=t.minFilter=THREE.NearestFilter;t.generateMipmaps=false;t.wrapS=t.wrapT=THREE.ClampToEdgeWrapping;t.needsUpdate=true;
 return t;
}

// Smooth out excessive pixel-to-pixel photo grain in cover tiles while leaving
// clean procedural or solid-tone inputs untouched.
function denoiseCoverPixels(rgba,size){
 let lapSum=0;
 const isPow2=(size&(size-1))===0;
 const idx=(x,y)=>((isPow2?(y&size-1):(y+size)%size)*size+(isPow2?(x&size-1):(x+size)%size))*4;
 const luma=(x,y)=>{const i=idx(x,y);return .2126*rgba[i]+.7152*rgba[i+1]+.0722*rgba[i+2];};
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  const c=luma(x,y);
  const l=luma(x-1,y)+luma(x+1,y)+luma(x,y-1)+luma(x,y+1)-4*c;
  lapSum+=l*l;
 }
 if(lapSum/(size*size)<18)return rgba;
 let cur=new Uint8Array(rgba), tmp=new Uint8Array(rgba.length);
 for(let pass=0;pass<3;pass++){
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
   const o=idx(x,y), a=idx(x-1,y), b=idx(x+1,y);
   for(let c=0;c<3;c++)tmp[o+c]=(cur[a+c]+2*cur[o+c]+cur[b+c]+2)>>2;
   tmp[o+3]=255;
  }
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
   const o=idx(x,y), a=idx(x,y-1), b=idx(x,y+1);
   for(let c=0;c<3;c++)cur[o+c]=(tmp[a+c]+2*tmp[o+c]+tmp[b+c]+2)>>2;
   cur[o+3]=255;
  }
 }
 return cur;
}

// Stack the cover looks into one array texture at one texel density. A
// smaller source tile is repeated to the common size when its metre repeat
// scales by the same factor, so every layer keeps the same pixels per metre.
export function coverArrayTexture(surfacePixels){
 const looks=COVER_LAYERS.map(name=>COVER_LOOKS[name]),sources=looks.map(l=>surfacePixels(l.texture));
 const size=Math.max(...sources.map(s=>s.size)),repeat=sources.find(s=>s.size===size).repeatMetres;
 const data=new Uint8Array(size*size*4*looks.length);
 sources.forEach((p,i)=>{
  const k=size/p.size;if(!Number.isInteger(k)||Math.abs(p.repeatMetres*k-repeat)>1e-9)throw new RangeError('Cover textures must share texel density: '+looks[i].texture);
  const src=denoiseCoverPixels(p.data,p.size);
  const table=srgbTintLUT(looks[i].tint);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){const o=((y%p.size)*p.size+(x%p.size))*4,d=((i*size+y)*size+x)*4;for(let c=0;c<3;c++)data[d+c]=table[c][src[o+c]];data[d+3]=255;}
 });
 const t=new THREE.DataArrayTexture(data,size,size,looks.length);
 t.colorSpace=THREE.SRGBColorSpace;t.magFilter=THREE.LinearFilter;t.minFilter=THREE.LinearMipmapLinearFilter;t.generateMipmaps=true;
 t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=16;t.userData={repeatMetres:repeat,sharedSurface:true,colourComposition:'linear-sRGB multiply, single sRGB encode',colourVersion:1};t.needsUpdate=true;
 return t;
}

/** Repaint an existing cover array after external surfaces have loaded. */
export function refreshCoverArrayTexture(arrayTexture,getPixels){
 const looks=COVER_LAYERS.map(name=>COVER_LOOKS[name]),sources=looks.map(l=>getPixels(l.texture));
 const size=Math.max(...sources.map(s=>s.size)),repeat=sources.find(s=>s.size===size).repeatMetres;
 if(arrayTexture.image.width!==size||arrayTexture.image.height!==size||arrayTexture.image.depth!==looks.length)throw new RangeError('Cover array dimensions do not match cover looks');
 const data=arrayTexture.image.data;
 sources.forEach((p,i)=>{
  const k=size/p.size;if(!Number.isInteger(k)||Math.abs(p.repeatMetres*k-repeat)>1e-9)throw new RangeError('Cover textures must share texel density: '+looks[i].texture);
  const src=denoiseCoverPixels(p.data,p.size);
  const table=srgbTintLUT(looks[i].tint);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){const o=((y%p.size)*p.size+(x%p.size))*4,d=((i*size+y)*size+x)*4;for(let c=0;c<3;c++)data[d+c]=table[c][src[o+c]];data[d+3]=255;}
 });
 arrayTexture.userData.repeatMetres=repeat;arrayTexture.needsUpdate=true;
 return arrayTexture;
}

// Per-chunk Lambert ground: object-space XZ is chunk-local metres (ground
// meshes sit at the chunk origin), so merged or clipped geometry needs no
// extra attributes. World metres keep texture continuity across chunks.
export function coverMaterial(arrayTexture,cover,entry,{createMaterial=createCityMaterial,margins=null}={}){
 const index=coverIndexTexture(cover),material=createMaterial(0xffffff);
 const originX=entry.originX,originZ=entry.originZ,chunkSize=cover.size*cover.cell,cellSize=cover.cell,hasMargins=Boolean(margins);
 let liveArray=arrayTexture,liveIndex=index,liveMargins=margins;
 material.userData.groundCover=true;
 material.userData.groundCoverAppearance={version:3,state:'coarse-class-default-estimate',observedYear:2021,sourceResolutionMetres:10,runtimeCellMetres:cellSize,documentation:'https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/docs/WorldCover_PUM_V2.0.pdf',built:{class:'buildings-roads-and-other-artificial-cover',surfaceMaterial:null,detailedLayoutObserved:false,inferredVegetation:false,appearance:'authored-neutral-mineral-base'},crop:{class:'cropland',sourceClassRetained:true,fieldRowsInferred:false,rowSpacingMetres:null,rowDirection:null,appearance:'authored-neutral-herbaceous-base'},override:'explicit mapped surface or source-bound assembled finish'};
 material.addEventListener('dispose',()=>{
  liveIndex?.dispose();liveMargins?.dispose();
  liveIndex=null;liveMargins=null;liveArray=null;
  material.onBeforeCompile=THREE.Material.prototype.onBeforeCompile;
 });
 material.onBeforeCompile=shader=>{
  Object.assign(shader.uniforms,{coverArray:{value:liveArray},coverIndex:{value:liveIndex},coverRepeat:{value:liveArray?.userData.repeatMetres},
   coverChunk:{value:chunkSize},coverCell:{value:cellSize},coverOrigin:{value:new THREE.Vector2(originX,originZ)},coverMargins:{value:liveMargins}});
  shader.vertexShader='varying vec2 vCoverXZ;\nvarying float vCoverNormalY;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvCoverXZ=position.xz;\nvCoverNormalY=normal.y;');
  shader.fragmentShader=`uniform sampler2DArray coverArray;
   uniform sampler2D coverIndex, coverMargins;
   uniform float coverRepeat, coverChunk, coverCell;
   uniform vec2 coverOrigin;
   varying vec2 vCoverXZ;
   varying float vCoverNormalY;
   `+
   shader.fragmentShader.replace('#include <map_fragment>',`
    vec2 groundWorld=vCoverXZ+coverOrigin;
    float coverPatch=sin(dot(groundWorld,vec2(.113,.086)));
    float crossPatch=cos(dot(groundWorld,vec2(-.079,.211))+.7);
    vec2 lookup=vCoverXZ+vec2(coverPatch,crossPatch)*coverCell*.24;
    float coverLayer=floor(texture2D(coverIndex,clamp(lookup/coverChunk,0.0,0.99999)).r*255.0+.5);
    vec3 ground=texture(coverArray,vec3(groundWorld/coverRepeat,coverLayer)).rgb;
    vec2 coverFw=fwidth(groundWorld);
    float coverDetailFade=1.0-smoothstep(.05,.34,max(coverFw.x,coverFw.y));
    float builtMask=smoothstep(3.5,3.7,coverLayer)*(1.0-smoothstep(4.3,4.5,coverLayer));
    if(builtMask>.001 && coverDetailFade>.001){
      vec2 slabGrid=vec2(groundWorld.x+.5*mod(floor(groundWorld.y*2.0),2.0),groundWorld.y*2.0);
      vec2 slabDist=abs(fract(slabGrid+.5)-.5);
      vec2 slabFw=max(vec2(coverFw.x,coverFw.y*2.0),vec2(.002));
      float slabSeam=max(1.0-smoothstep(.018,.018+slabFw.x*1.4,slabDist.x),1.0-smoothstep(.036,.036+slabFw.y*1.4,slabDist.y))*coverDetailFade;
      vec2 slabId=floor(slabGrid);
      float slabTone=sin(dot(slabId,vec2(1.73,2.41)))*cos(dot(slabId,vec2(.89,-1.37)));
      vec3 seamTint=vec3(1.0-.095*slabSeam,1.0-.08*slabSeam,1.0-.135*slabSeam)+vec3(.026,.020,.010)*slabTone*coverDetailFade;
      ground*=mix(vec3(1.0),seamTint,builtMask);
    }
    float earthMask=smoothstep(4.5,4.7,coverLayer)*(1.0-smoothstep(6.3,6.5,coverLayer));
    if(earthMask>.001 && coverDetailFade>.001){
      float earthUndulate=sin(dot(groundWorld,vec2(.42,-.31))+.8*coverPatch)*coverDetailFade;
      float bareSlope=smoothstep(.96,.72,vCoverNormalY)*coverDetailFade;
      vec3 slopeTint=mix(vec3(1.0),vec3(.88,.85,.81),bareSlope*.45);
      ground*=mix(vec3(1.0),slopeTint*(1.0+.024*earthUndulate),earthMask);
    }
    ${hasMargins?'float shore=texture2D(coverMargins,vCoverXZ/coverChunk).g; ground=mix(ground,vec3(.235,.206,.146),smoothstep(.06,.72,shore*(.96+.12*coverPatch))*.65);':''}
    diffuseColor.rgb*=ground*(1.0+.024*coverPatch+.016*crossPatch);`);
 };
 material.customProgramCacheKey=()=>hasMargins?'ground-cover-margins-v2':'ground-cover-v2';
 return material;
}
