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
 grass:{texture:'grass',tint:0xffffff},
 tree:{texture:'grass',tint:0x8fa77e},
 shrub:{texture:'grass',tint:0xb4b98f},
 // A 10m class supplies no row direction/spacing or bare-soil furrows.
 // Keep the source crop index and a quiet herbaceous default; observed field
 // layouts can still explicitly use the authored `crop` surface texture.
 crop:{texture:'grass',tint:0xf2efd9},
 built:{texture:'yard',tint:0xffffff}, // neutral estimate, no inferred vegetation or slab layout
 bare:{texture:'earth',tint:0xffffff},
 wet:{texture:'earth',tint:0x9b9a86},
 wetland:{texture:'grass',tint:0x8fa69a},
};
export const TREE_SHADES=[0xffffff,0xd9e6c9,0xc2d6b6];

const groundNoise=`
 float groundHash(vec2 p) {
  vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
 }
 float groundPatch(vec2 p) {
  vec2 i=floor(p), f=fract(p);
  f=f*f*(3.0-2.0*f);
  return mix(mix(groundHash(i),groundHash(i+vec2(1,0)),f.x),
   mix(groundHash(i+vec2(0,1)),groundHash(i+1.0),f.x),f.y);
 }
`;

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
 const repeat=material.map.userData.repeatMetres;
 material.onBeforeCompile=shader=>{
  Object.assign(shader.uniforms,{greenMargins:{value:margins},greenRepeat:{value:repeat},
   greenChunk:{value:entry.terrain.size},greenOrigin:{value:new THREE.Vector2(entry.originX,entry.originZ)}});
  shader.fragmentShader=`uniform sampler2D greenMargins;
   uniform float greenRepeat, greenChunk;
   uniform vec2 greenOrigin;
   ${groundNoise}`+shader.fragmentShader.replace('#include <map_fragment>',`
    #include <map_fragment>
    vec2 greenWorld=vMapUv*greenRepeat;
    float edge=texture2D(greenMargins,(greenWorld-greenOrigin)/greenChunk).r;
    float patches=groundPatch(greenWorld*.65);
    float speckle=groundHash(floor(greenWorld*12.0));
    if (edge>0.0 && speckle<clamp((edge-.12)*1.7 + (patches-.5)*edge,0.0,1.0)) discard;
    diffuseColor.rgb*=.86+.24*groundPatch(greenWorld*.24);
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

// Stack the cover looks into one array texture at one texel density. A
// smaller source tile is repeated to the common size when its metre repeat
// scales by the same factor, so every layer keeps the same pixels per metre.
export function coverArrayTexture(surfacePixels,anisotropy=1){
 const looks=COVER_LAYERS.map(name=>COVER_LOOKS[name]),sources=looks.map(l=>surfacePixels(l.texture));
 const size=Math.max(...sources.map(s=>s.size)),repeat=sources.find(s=>s.size===size).repeatMetres;
 const data=new Uint8Array(size*size*4*looks.length);
 sources.forEach((p,i)=>{
  const k=size/p.size;if(!Number.isInteger(k)||Math.abs(p.repeatMetres*k-repeat)>1e-9)throw new RangeError('Cover textures must share texel density: '+looks[i].texture);
  const table=srgbTintLUT(looks[i].tint);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){const o=((y%p.size)*p.size+(x%p.size))*4,d=((i*size+y)*size+x)*4;for(let c=0;c<3;c++)data[d+c]=table[c][p.data[o+c]];data[d+3]=255;}
 });
 const t=new THREE.DataArrayTexture(data,size,size,looks.length);
 t.colorSpace=THREE.SRGBColorSpace;t.magFilter=THREE.NearestFilter;t.minFilter=THREE.NearestMipmapLinearFilter;t.generateMipmaps=true;
 t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=anisotropy;t.userData={repeatMetres:repeat,sharedSurface:true,colourComposition:'linear-sRGB multiply, single sRGB encode',colourVersion:1};t.needsUpdate=true;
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
  const table=srgbTintLUT(looks[i].tint);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){const o=((y%p.size)*p.size+(x%p.size))*4,d=((i*size+y)*size+x)*4;for(let c=0;c<3;c++)data[d+c]=table[c][p.data[o+c]];data[d+3]=255;}
 });
 arrayTexture.userData.repeatMetres=repeat;arrayTexture.needsUpdate=true;
 return arrayTexture;
}

// Per-chunk Lambert ground: object-space XZ is chunk-local metres (ground
// meshes sit at the chunk origin), so merged or clipped geometry needs no
// extra attributes. World metres keep texture continuity across chunks.
export function coverMaterial(arrayTexture,cover,entry,{createMaterial=createCityMaterial,margins=null}={}){
 const index=coverIndexTexture(cover),material=createMaterial(0xffffff);
 material.userData.groundCover=true;
 material.userData.groundCoverAppearance={version:3,state:'coarse-class-default-estimate',observedYear:2021,sourceResolutionMetres:10,runtimeCellMetres:cover.cell,documentation:'https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/docs/WorldCover_PUM_V2.0.pdf',built:{class:'buildings-roads-and-other-artificial-cover',surfaceMaterial:null,detailedLayoutObserved:false,inferredVegetation:false,appearance:'authored-neutral-mineral-base'},crop:{class:'cropland',sourceClassRetained:true,fieldRowsInferred:false,rowSpacingMetres:null,rowDirection:null,appearance:'authored-neutral-herbaceous-base'},override:'explicit mapped surface or source-bound assembled finish'};
 material.addEventListener('dispose',()=>{index.dispose();margins?.dispose();});
 material.onBeforeCompile=shader=>{
  Object.assign(shader.uniforms,{coverArray:{value:arrayTexture},coverIndex:{value:index},coverRepeat:{value:arrayTexture.userData.repeatMetres},
   coverChunk:{value:cover.size*cover.cell},coverCell:{value:cover.cell},coverOrigin:{value:new THREE.Vector2(entry.originX,entry.originZ)},coverMargins:{value:margins}});
  shader.vertexShader='varying vec2 vCoverXZ;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvCoverXZ=position.xz;');
  shader.fragmentShader=`uniform sampler2DArray coverArray;
   uniform sampler2D coverIndex, coverMargins;
   uniform float coverRepeat, coverChunk, coverCell;
   uniform vec2 coverOrigin;
   varying vec2 vCoverXZ;
   ${groundNoise}`+
   shader.fragmentShader.replace('#include <map_fragment>',`
    vec2 groundWorld=vCoverXZ+coverOrigin;
    float mottling=groundPatch(groundWorld*.27);
    vec2 wobble=vec2(mottling,groundPatch(groundWorld*.33+17.0))-.5;
    vec2 dither=vec2(groundHash(floor(groundWorld*10.0)),groundHash(floor(groundWorld*10.0)+58.0))-.5;
    vec2 lookup=vCoverXZ+wobble*coverCell*.48+dither*coverCell*.38;
    float coverLayer=floor(texture2D(coverIndex,clamp(lookup/coverChunk,0.0,0.99999)).r*255.0+.5);
    vec3 ground=texture(coverArray,vec3(groundWorld/coverRepeat,coverLayer)).rgb;
    float grain=groundHash(floor(groundWorld*16.0));
    float grit=smoothstep(.90,.995,grain);
    vec3 stoneEarth=mix(vec3(.234,.218,.174),vec3(.301,.287,.218),mottling);
    vec3 loam=mix(stoneEarth,vec3(.162,.198,.101),smoothstep(.38,.75,mottling)*.65);
    if(coverLayer>4.5 && coverLayer<6.5){
     ground=mix(ground,loam,.88)+grit*.036;
    }else if(coverLayer>3.5 && coverLayer<4.5){
     ground=mix(ground,stoneEarth,.47)+grit*.023;
    }else{
     ground=mix(ground,loam,.25+.17*mottling);
    }
    ${margins?'float shore=texture2D(coverMargins,vCoverXZ/coverChunk).g; ground=mix(ground,stoneEarth*.88+grit*.05,smoothstep(.06,.72,shore*(.76+mottling*.45))*.65);':''}
    diffuseColor.rgb*=ground*(.89+.22*mottling);`);
 };
 material.customProgramCacheKey=()=>margins?'ground-cover-margins-v2':'ground-cover-v2';
 return material;
}
