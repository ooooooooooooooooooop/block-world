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
export function coverMaterial(arrayTexture,cover,entry,{createMaterial=createCityMaterial}={}){
 const index=coverIndexTexture(cover),material=createMaterial(0xffffff);
 material.userData.groundCover=true;
 material.userData.groundCoverAppearance={version:3,state:'coarse-class-default-estimate',observedYear:2021,sourceResolutionMetres:10,runtimeCellMetres:cover.cell,documentation:'https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/docs/WorldCover_PUM_V2.0.pdf',built:{class:'buildings-roads-and-other-artificial-cover',surfaceMaterial:null,detailedLayoutObserved:false,inferredVegetation:false,appearance:'authored-neutral-mineral-base'},crop:{class:'cropland',sourceClassRetained:true,fieldRowsInferred:false,rowSpacingMetres:null,rowDirection:null,appearance:'authored-neutral-herbaceous-base'},override:'explicit mapped surface or source-bound assembled finish'};
 material.addEventListener('dispose',()=>index.dispose());
 material.onBeforeCompile=shader=>{
  Object.assign(shader.uniforms,{coverArray:{value:arrayTexture},coverIndex:{value:index},coverRepeat:{value:arrayTexture.userData.repeatMetres},
   coverChunk:{value:cover.size*cover.cell},coverOrigin:{value:new THREE.Vector2(entry.originX,entry.originZ)}});
  shader.vertexShader='varying vec2 vCoverXZ;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvCoverXZ=position.xz;');
  shader.fragmentShader='uniform sampler2DArray coverArray;\nuniform sampler2D coverIndex;\nuniform float coverRepeat;\nuniform float coverChunk;\nuniform vec2 coverOrigin;\nvarying vec2 vCoverXZ;\n'+
   shader.fragmentShader.replace('#include <map_fragment>',`
    float coverLayer=floor(texture2D(coverIndex,clamp(vCoverXZ/coverChunk,0.0,0.99999)).r*255.0+.5);
    diffuseColor*=texture(coverArray,vec3((vCoverXZ+coverOrigin)/coverRepeat,coverLayer));`);
 };
 material.customProgramCacheKey=()=>'ground-cover-v1';
 return material;
}
