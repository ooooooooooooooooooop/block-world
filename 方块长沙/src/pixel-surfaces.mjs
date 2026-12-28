import * as THREE from 'three';
import {facadeAtlasPixels} from './building-assets.mjs';

// Original pixel art. World patterns describe metres, not stretched object UVs.
// Signs retain their separate readable typography; photographed geometry is unchanged.
const SPECS = {
  paving: [128, 8], grass: [128, 8], crop: [128, 8], yard: [128, 8], leaf: [64, 4], bark: [32, 2], iron: [32, 0.5],
  asphalt: [64, 4], earth: [64, 4], gravel: [64, 4], sand:[64,2], kerb: [64, 2], stone:[64,2], revetment: [64, 2], facade: [128, 4], glass: [128, 16], 'stone-facade': [256, 16],
  cloth: [32, 1], wood: [64, 2], hair: [32, 1], leather: [16, .5], skin: [32, 1], 'roof-tile':[128,4], 'roof-rod':[128,4], soffit:[64,2], brick:[128,4],
};
const hash = (x,y) => { let n = Math.imul(x+19,374761393)^Math.imul(y+43,668265263); n=Math.imul(n^(n>>>13),1274126177); return ((n^(n>>>16))>>>0)/4294967296; };
const rgb = hex => [(hex>>16)&255,(hex>>8)&255,hex&255];
const GROUND_COLOURS = {sand:0xf2efe7, earth:0x977f59, asphalt:0x3a464e, paving:0xc2b28f, grass:0x5c8444};
const isCleanGround = kind=>Object.hasOwn(GROUND_COLOURS,kind);
const GROUND_SURFACES = new Set(['paving','grass','asphalt','sand','earth','yard','gravel','crop','kerb','stone','revetment']);
const isGroundSurface = kind=>GROUND_SURFACES.has(kind);
const WORLD_GROUND_REPEAT = 32;

function groundPixels(kind,size,repeatMetres,worldVariation=false) {
  const data=new Uint8Array(size*size*4), colour=rgb(GROUND_COLOURS[kind]);
  const linear=new THREE.Color().setRGB(...colour.map(v=>v/255),THREE.SRGBColorSpace);
  const sample=new THREE.Color(),encoded={};
  const step=repeatMetres/size;
  // Integrate each half-metre course / one-metre slab joint over the texel footprint.
  const joint=(p,spacing)=>{
    const distance=Math.abs(p-Math.round(p/spacing)*spacing), halfWidth=.028;
    return THREE.MathUtils.clamp((halfWidth+step/2-distance)/step,0,Math.min(1,2*halfWidth/step));
  };
  const rows=Math.max(1,Math.round(repeatMetres*2)), cols=Math.max(1,Math.round(repeatMetres));
  const smoothNoise=(gx,gy,period)=>{
    const x0=Math.floor(gx), y0=Math.floor(gy);
    const fx=gx-x0, fy=gy-y0;
    const sx=fx*fx*(3-2*fx), sy=fy*fy*(3-2*fy);
    const ix0=((x0%period)+period)%period, ix1=(ix0+1)%period;
    const iy0=((y0%period)+period)%period, iy1=(iy0+1)%period;
    const n00=hash(ix0+period*3,iy0+period*7), n10=hash(ix1+period*3,iy0+period*7);
    const n01=hash(ix0+period*3,iy1+period*7), n11=hash(ix1+period*3,iy1+period*7);
    return (n00+(n10-n00)*sx)+((n01+(n11-n01)*sx)-(n00+(n10-n00)*sx))*sy;
  };
  for(let y=0;y<size;y++)for(let x=0;x<size;x++) {
    const u=(x+.5)*step,v=(y+.5)*step;
    const a=u*2*Math.PI/WORLD_GROUND_REPEAT,b=v*2*Math.PI/WORLD_GROUND_REPEAT;
    const i=(y*size+x)*4;
    if(kind==='paving') {
      const row=((Math.floor(v*2)%rows)+rows)%rows;
      const uShifted=u+(row%2)*.5;
      const col=((Math.floor(uShifted)%cols)+cols)%cols;
      const lu=uShifted-Math.floor(uShifted), lv=v*2-Math.floor(v*2);
      const seam=Math.max(joint(v,.5),joint(uShifted,1));
      const light=worldVariation ? 1+.028*Math.sin(a+b)+.018*Math.cos(b+.7)+.012*Math.sin(2*a-b) : 1;
      // Granite slab tone & warm-grey / cool-blue-grey mineral shift (subtle on base tile, crisp on 512px world map).
      const tileTone=(hash(col*3+7,row*5+11)-.5)*(worldVariation?.11:.032);
      const tileTint=(hash(col*11+3,row*7+19)-.5)*(worldVariation?.075:.022);
      // Chamfered bevel highlight along top/left slab edge and soft shadow along bottom/right edge.
      const hiEdge=(lu>.045&&lu<.135?1:0)+(lv>.08&&lv<.22?1:0);
      const loEdge=(lu>.865&&lu<.955?1:0)+(lv>.78&&lv<.92?1:0);
      const bevel=(hiEdge-loEdge)*(worldVariation?.038:.010);
      // Fine natural granite mica / quartz mineral speckles (periodic per tile).
      const fineSpeck=hash(x%size,y%size);
      const coarseSpeck=hash(Math.floor(x/2)%size,Math.floor(y/2)%size)-.5;
      const mineral=worldVariation
        ? (fineSpeck<.075?-.055:fineSpeck>.935?.048:coarseSpeck*.048)
        : coarseSpeck*.018;
      // Subtle gloss sheen undulating diagonally across slabs.
      const sheen=worldVariation?.016*Math.sin(4*a+3*b+.4):0;
      const faceGain=light*(1+tileTone+bevel+mineral+sheen);
      const seamDepth=worldVariation?.48:.14;
      const seamR=1-seamDepth*seam, seamG=1-(seamDepth*.94)*seam, seamB=1-(seamDepth*.88)*seam;
      sample.copy(linear);
      sample.r=THREE.MathUtils.clamp(sample.r*faceGain*(1+tileTint*.55)*seamR,0,1);
      sample.g=THREE.MathUtils.clamp(sample.g*faceGain*(1+tileTint*.12)*seamG,0,1);
      sample.b=THREE.MathUtils.clamp(sample.b*faceGain*(1-tileTint*.68)*seamB,0,1);
      sample.getRGB(encoded,THREE.SRGBColorSpace);
    } else if(kind==='grass'&&worldVariation) {
      // Subtropical Changsha lawn (512px / 32m): soft mow bands, clover/moss patches,
      // and fine grass-tuft micro-texture while keeping texel-to-texel mip continuity.
      const nx=x/size, ny=y/size;
      const macro=.052*Math.sin(a+b)+.034*Math.cos(b+.7)+.024*Math.sin(2*a-b+.5);
      const mow=.028*Math.sin(6*a+2*b+.35);
      const patch=(smoothNoise(nx*12,ny*12,12)-.5)*.095+(smoothNoise(nx*24,ny*24,24)-.5)*.058;
      const tuft=(smoothNoise(nx*48,ny*48,48)-.5)*.032;
      const blades=.008*Math.sin(16*a+12*b)+.007*Math.cos(14*a-18*b+.9);
      const light=1+macro+mow+patch+tuft+blades;
      const warmTip=THREE.MathUtils.clamp(macro+patch*.85+tuft*.65,-.12,.12);
      const mossCool=THREE.MathUtils.clamp(-patch*.6+mow*.4,-.07,.07);
      sample.copy(linear);
      sample.r=THREE.MathUtils.clamp(sample.r*(light+warmTip*.78-mossCool*.25),0,1);
      sample.g=THREE.MathUtils.clamp(sample.g*light,0,1);
      sample.b=THREE.MathUtils.clamp(sample.b*(light-warmTip*.52+mossCool*.32),0,1);
      sample.getRGB(encoded,THREE.SRGBColorSpace);
    } else if(kind==='asphalt'&&worldVariation) {
      // Fine deep charcoal asphalt with aggregate micro-texture and subtle wheel-track sheen.
      const macro=.036*Math.sin(a+b)+.024*Math.cos(b+.7)+.018*Math.sin(3*a+.4);
      const agg=.020*Math.sin(11*a-9*b+.2)+.016*Math.cos(13*a+15*b-.5)+.012*Math.sin(21*a+17*b);
      const light=1+macro+agg;
      const gritTint=.015*Math.sin(17*a-13*b);
      sample.copy(linear);
      sample.r=THREE.MathUtils.clamp(sample.r*(light+gritTint),0,1);
      sample.g=THREE.MathUtils.clamp(sample.g*light,0,1);
      sample.b=THREE.MathUtils.clamp(sample.b*(light-gritTint*.6),0,1);
      sample.getRGB(encoded,THREE.SRGBColorSpace);
    } else {
      const light=worldVariation ? 1+.024*Math.sin(a+b)+.016*Math.cos(b+.7) : 1;
      sample.copy(linear).multiplyScalar(light).getRGB(encoded,THREE.SRGBColorSpace);
    }
    data[i]=Math.round(255*THREE.MathUtils.clamp(encoded.r,0,1));
    data[i+1]=Math.round(255*THREE.MathUtils.clamp(encoded.g,0,1));
    data[i+2]=Math.round(255*THREE.MathUtils.clamp(encoded.b,0,1));
    data[i+3]=255;
  }
  return {data,size,repeatMetres};
}
export function surfacePixels(kind,{pixelArt=true}={}) {
  if(kind==='buildingAtlas')return facadeAtlasPixels();
  if(kind==='buildingRoles'){const pixels=facadeAtlasPixels({separateRoles:true});return {...pixels,data:pixels.roleData};}
  if (typeof kind!=='string'||!Object.hasOwn(SPECS,kind)) throw new RangeError(`Unknown pixel surface: ${kind}`);
  const [resolution, repeatMetres] = SPECS[kind];
  // Keep the original texel grid for callers requesting the pixel-art palette.
  const size=kind==='stone-facade'&&pixelArt?128:resolution;
  if(isCleanGround(kind))return groundPixels(kind,size,repeatMetres);
  const data = new Uint8Array(size*size*4);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++) {
    let c;
    if(kind==='leaf') {
      c=[126,174,84];
    } else if(kind==='crop') {
      // Planted rows: 1 m green ridges over earth furrows, field bands every 4 m.
      const row=x%16, band=Math.floor(y/64), v=Math.floor(hash(Math.floor(x/4),Math.floor(y/4))*10);
      c=row<10?[104+v,142+v,72+v]:[132+v,112+v,80+v];
      if(band%2)c=c.map(n=>n-8);
    } else if(kind==='yard') {
      // Coarse built cover supplies no lawn layout or paving-joint evidence.
      // Smooth low-frequency warm mineral stone tone avoids stretched hash noise.
      const ax=x*2*Math.PI/size, ay=y*2*Math.PI/size;
      const v=Math.round(2.5*Math.sin(ax+ay)+1.5*Math.cos(ay-ax));
      c=[171+v,158+v,132+v];
    } else if(kind==='soffit') {
      // Original painted-coffer family, in half-metre bays. This is a
      // reference estimate, not a reproduction of a historic ceiling image.
      const xx=x%16,yy=y%16,edge=Math.min(xx,yy,15-xx,15-yy),v=Math.floor(hash(Math.floor(x/16),Math.floor(y/16))*7);
      c=edge<1?[72,89,84]:edge<3?[169,178,163]:Math.abs(xx-7.5)+Math.abs(yy-7.5)<3?[174,157,111]:[118+v,133+v,123+v];
    } else if(kind==='roof-tile') {
      const channel=x%8,course=y%12,tone=Math.floor(hash(Math.floor(x/8),Math.floor(y/12))*6);
      const value=channel===0?143:channel===1?224:course===0?175:201+tone;c=[value,value,value];
    } else if(kind==='roof-rod') {
      const channel=x%3,tone=Math.floor(hash(Math.floor(x/3),0)*7),v=y%64===0?166:channel===0?143:channel===1?239:209;c=[v+tone,v+tone,v+tone];
    } else if(kind==='brick') {
      // Tintable brickwork: 25 cm stretchers in 9.375 cm staggered courses.
      const course=Math.floor(y/3),offset=(course%2)*4,stretcher=(x+offset)%8;
      const v=Math.floor(hash(Math.floor((x+offset)/8),course)*14);
      const tone=y%3===0||stretcher===0?172:y%3===1?232+v:216+v;c=[tone,tone,tone];
    } else if(kind==='wood') {
      // Heritage timber stays neutral and bright so dark lacquer tints do not crush to black.
      const groove=x%13===0,highlight=x%7===0;
      const v=235-(groove?18:highlight?8:0)-Math.floor(hash(Math.floor(x/4),0)*4);c=[v,v,v];
    } else if(kind==='bark') {
      const groove=(x+Math.floor(y/9))%9===0, highlight=(x+2)%9===0;
      c=groove?[96,76,56]:highlight?[139,113,78]:[124,99,69];
    } else if(kind==='iron') {
      const pit = hash(x, y) < .13;
      const tone = pit ? 145 : 199 + Math.floor(hash(Math.floor(x / 2), Math.floor(y / 3)) * 43);
      c = [tone, tone, tone];
    } else if(kind==='kerb'||kind==='stone') {
      const v=Math.floor(hash(Math.floor(x/2),Math.floor(y/2))*7);c=[183+v,180+v,173+v];
    } else if(kind==='revetment') {
      // Laid stone bank: 0.5 m courses with staggered 1 m blocks (wall-plane UVs).
      const course=Math.floor(y/16),joint=y%16===0||(x+(course%2)*16)%32===0;
      const v=Math.floor(hash(Math.floor((x+(course%2)*16)/32),course)*14);
      c=joint?[108,106,97]:[156+v,149+v,131+v];
    } else if(kind==='gravel') {
      const ax=x*2*Math.PI/size, ay=y*2*Math.PI/size;
      const v=Math.round(3.0*Math.sin(ax*2+ay)+2.0*Math.cos(ay*2-ax));
      c=[163+v,156+v,141+v];
    } else if(kind==='facade') {
      // 128 px over 4 m (32 px/m). Coordinates stay in the original 64-unit grid
      // with linear box-filter edge coverage (bounded [0,1], no cubic overshoot).
      const u=(x+.5)*64/size, v=(y+.5)*64/size, aa=.9;
      const clamp01=value=>Math.max(0,Math.min(1,value));
      const cover=(value,lo,hi)=>clamp01(Math.min((value-lo)/aa+.5,(hi-value)/aa+.5));
      const box=(u0,v0,u1,v1)=>cover(u,u0,u1)*cover(v,v0,v1);
      const over=(base,top,alpha)=>base.map((b,i)=>Math.round(b+(top[i]-b)*alpha));
      const pane=box(14,18,50,49);
      c=[213,214,200];
      c=over(c,[186,189,177],clamp01((2.2-v)/aa));
      c=over(c,[167,178,171],box(12,16,52,51));
      c=over(c,[79,121,132],pane);
      c=over(c,[106,151,158],pane*clamp01((25.5-v)/aa));
      c=over(c,[176,190,184],pane*clamp01(1-Math.abs(u-32)/aa));
      c=over(c,[119,162,166],pane*clamp01((u-43)/aa));
    } else if(kind==='stone-facade'&&!pixelArt) {
      const u=((x+.5)/size*8)%1,v=((y+.5)/size*4)%1;
      const edge=Math.min((u-1/16)*32,(v-1/8)*64,(1-u)*32,(1-v)*64);
      const grain=(hash(x,y)-.5)*5+Math.sin(2*Math.PI*(3*u+v))*1.5;
      const joint=u<1/32||v<1/64;
      const tone=grain+(joint?-16:edge> -1?8:0);
      const stone=v<1/8?[222,222,211]:[213,217,208];
      const reflection=3*Math.cos(Math.PI*v)+(u>.94?-4:0);
      c=edge<0?stone.map(k=>k+tone):[104,141,148].map(k=>k+reflection-(edge<1?10:0));
    } else if(kind==='glass'||kind==='stone-facade') {
      const row=y%32, column=x%16, band=row<4, mullion=column===0;
      if(kind==='glass') {
        const reflection=row<17?7:0;
        c=band?[169,198,201]:mullion?[154,188,194]:[73+reflection,127+reflection,149+reflection];
        if(!band&&!mullion&&column>11)c=[89,147,164];
      } else c=band?[222,222,211]:mullion?[213,217,208]:[104,141,148];
    } else {
      // Tintable cloth/hair/skin: quiet painted clusters instead of white noise.
      let v=kind==='cloth'?246:kind==='hair'?235:kind==='leather'?239:253;
      if(kind==='cloth')v-=Math.floor(hash(Math.floor(x/4),Math.floor(y/8))*6);
      if(kind==='hair')v-=x%7===0?18:Math.floor(hash(Math.floor(x/3),Math.floor(y/12))*8);
      if(kind==='leather')v-=(x%8===0||y%8===0)?14:0;
      if(kind==='skin')v-=y>size*.72?4:0;
      c=[v,v,v];
    }
    const i=(y*size+x)*4;data[i]=c[0];data[i+1]=c[1];data[i+2]=c[2];data[i+3]=255;
  }
  return {data,size,repeatMetres};
}

/** Flip a complete image for DataTexture's flipY=false. */
export function flipSurfacePixels(rgba,width,height) {
  const data=new Uint8Array(width*height*4);
  for(let y=0;y<height;y++) {
    const source=y*width*4,target=(height-1-y)*width*4;
    data.set(rgba.subarray(source,source+width*4),target);
  }
  return data;
}

/** Flip each tile independently for DataTexture's flipY=false. */
export function unpackEmissiveAtlasPixels({emissiveRgba,width,height,rows,tileSize=68}) {
  if(!Number.isInteger(rows)||rows<1||width%tileSize!==0||height!==rows*tileSize)throw new RangeError('Invalid facade emissive atlas dimensions');
  const data=new Uint8Array(width*height*4);
  for(let row=0;row<rows;row++)for(let py=0;py<tileSize;py++)for(let x=0;x<width;x++) {
    const sourcePixel=(row*tileSize+py)*width+x,targetPixel=(row*tileSize+tileSize-1-py)*width+x;
    const source=sourcePixel*4,target=targetPixel*4;
    data[target]=emissiveRgba[source];data[target+1]=emissiveRgba[source+1];data[target+2]=emissiveRgba[source+2];data[target+3]=255;
  }
  return {data,width,height,rows};
}

/** Flip each tile independently and split albedo into four mutually exclusive role layers. */
export function unpackAtlasPixels({albedoRgba,rolesMaskRgba,width,height,rows,tileSize=68}) {
  if(!Number.isInteger(rows)||rows<1||width%tileSize!==0||height!==rows*tileSize)throw new RangeError('Invalid facade atlas dimensions');
  const data=new Uint8Array(width*height*4),roleData=new Uint8Array(width*height*16);
  for(let row=0;row<rows;row++)for(let py=0;py<tileSize;py++)for(let x=0;x<width;x++) {
    const sourcePixel=(row*tileSize+py)*width+x,targetPixel=(row*tileSize+tileSize-1-py)*width+x;
    const source=sourcePixel*4,target=targetPixel*4,role=rolesMaskRgba[source];
    data[target]=albedoRgba[source];data[target+1]=albedoRgba[source+1];data[target+2]=albedoRgba[source+2];data[target+3]=255;
    if(!Number.isInteger(role)||role<0||role>3)throw new RangeError(`Invalid facade role: ${role}`);
    const roleTarget=role*data.length+target;
    roleData[roleTarget]=albedoRgba[source];roleData[roleTarget+1]=albedoRgba[source+1];roleData[roleTarget+2]=albedoRgba[source+2];roleData[roleTarget+3]=255;
  }
  return {data,roleData,width,height,rows};
}

/** Convert manifest mode/median colours to the legacy four-role reference format. */
export function extractFacadeReferences(manifestFacades,totalTiles) {
  const safeTotal=Number.isInteger(totalTiles)&&totalTiles>0?totalTiles:0;
  const references=Array.from({length:safeTotal},()=>[null,null,null,null]);
  if(!Array.isArray(manifestFacades))return references;
  for(const facade of manifestFacades) {
    if(!Number.isInteger(facade?.tileIndex)||facade.tileIndex<0||facade.tileIndex>=safeTotal)continue;
    const refs=Array.isArray(facade.references)?facade.references:null;
    references[facade.tileIndex]=Array.from({length:4},(_,role)=>{
      const reference=refs&&role>=0&&role<refs.length?refs[role]:null,colour=reference?.mode??reference?.median;
      return Array.isArray(colour)&&colour.length>=3?colour.slice(0,3):null;
    });
  }
  return references;
}

const normaliseExternalPath=path=>/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(path)||path.startsWith('/')?path:`/${path.replace(/^\.\//,'')}`;
const EXTERNAL_FETCH_CACHES=new WeakMap();
function getExternalFetchCache(request) {
  let cache=EXTERNAL_FETCH_CACHES.get(request);
  if(!cache) {
    cache={manifests:new Map(),blobs:new Map(),prefetchPromises:new Map()};
    EXTERNAL_FETCH_CACHES.set(request,cache);
  }
  return cache;
}
function manifestEmissivePath(manifest) {
  const {atlas}=manifest;
  return typeof atlas.emissiveAtlas==='string'&&atlas.emissiveAtlas?atlas.emissiveAtlas
    :typeof manifest.emissiveAtlas==='string'&&manifest.emissiveAtlas?manifest.emissiveAtlas:null;
}
function collectSurfaceEntries(manifest,externalGround) {
  return manifest.surfaces.flatMap(surface=>{
    const kind=typeof surface?.slotKey==='string'?surface.slotKey.replace(/^surfaces\//,''):'';
    if(kind==='leaf'||surface?.usage==='disabled'||surface?.usage==='opt-in'&&!externalGround)return [];
    const spec=Object.hasOwn(SPECS,kind)?SPECS[kind]:null;
    return [{surface,kind,spec}];
  });
}
function fetchExternalBlobOutcome(path,request,cache) {
  if(typeof path!=='string'||!path)return Promise.resolve({ok:false,error:new Error('Missing texture path')});
  const normalised=normaliseExternalPath(path);
  const cached=cache.blobs.get(normalised);
  if(cached)return cached;
  const promise=(async()=>{
    try {
      const response=await request.call(globalThis,normalised);
      if(!response?.ok)throw new Error(`${path}: HTTP ${response?.status??'error'}`);
      const blob=await response.blob();
      return {ok:true,blob,path:normalised};
    } catch(error) {
      return {ok:false,error};
    }
  })();
  cache.blobs.set(normalised,promise);
  return promise;
}
function prefetchManifestAssets(manifest,request,cache,{externalGround=false}={}) {
  const {atlas}=manifest;
  if(typeof atlas.path==='string'&&atlas.path)void fetchExternalBlobOutcome(atlas.path,request,cache);
  if(typeof atlas.rolesMaskPath==='string'&&atlas.rolesMaskPath)void fetchExternalBlobOutcome(atlas.rolesMaskPath,request,cache);
  const emissivePath=manifestEmissivePath(manifest);
  if(emissivePath)void fetchExternalBlobOutcome(emissivePath,request,cache);
  for(const {surface,spec} of collectSurfaceEntries(manifest,externalGround)) {
    if(spec&&typeof surface?.path==='string'&&surface.path)void fetchExternalBlobOutcome(surface.path,request,cache);
  }
}
function fetchExternalManifestOutcome(manifestUrl,request,cache,{externalGround=false}={}) {
  const key=normaliseExternalPath(manifestUrl);
  const cached=cache.manifests.get(key);
  if(cached) {
    if(externalGround)void cached.then(outcome=>{if(outcome.ok)prefetchManifestAssets(outcome.manifest,request,cache,{externalGround:true});});
    return cached;
  }
  const promise=(async()=>{
    try {
      const response=await request.call(globalThis,manifestUrl);
      if(!response?.ok)throw new Error(`HTTP ${response?.status??'error'}`);
      const manifest=await response.json();
      if(manifest?.schemaVersion!==1||!manifest.atlas||!Array.isArray(manifest.facades)||!Array.isArray(manifest.surfaces))throw new Error('Unsupported texture manifest');
      prefetchManifestAssets(manifest,request,cache,{externalGround});
      return {ok:true,manifest};
    } catch(error) {
      return {ok:false,error};
    }
  })();
  cache.manifests.set(key,promise);
  return promise;
}

/** Prefetch texture manifest and its referenced atlas/mask/emissive/surface blobs without duplicate fetches. */
export function prefetchExternalTextureManifest(baseUrl='./data/texture-manifest.json',{fetcher,externalGround=false}={}) {
  const request=fetcher??(typeof fetch==='function'?fetch:null);
  if(!request)return Promise.resolve(null);
  const cache=getExternalFetchCache(request);
  const key=normaliseExternalPath(baseUrl);
  const cachedPromise=cache.prefetchPromises.get(key);
  if(cachedPromise) {
    if(externalGround)void fetchExternalManifestOutcome(baseUrl,request,cache,{externalGround:true});
    return cachedPromise;
  }
  const promise=fetchExternalManifestOutcome(baseUrl,request,cache,{externalGround}).then(outcome=>outcome.ok?outcome.manifest:null);
  cache.prefetchPromises.set(key,promise);
  return promise;
}

export function createPixelPalette({anisotropy=4,pixelArt}={}) {
  const textures=new Map(),overrides=new Map();
  let externalTexturesLoaded=0,facadeAtlasRows=3,facadeMeta=null,facadeEmissiveAtlas=null;
  const getPixels=kind=>overrides.get(kind)??surfacePixels(kind,{pixelArt});
  const getFacadeMeta=()=>{
    if(!facadeMeta)facadeMeta={rows:3,references:facadeAtlasPixels({separateRoles:true}).references,variants:null,variantProfiles:null,emissiveAtlas:null};
    return facadeMeta;
  };
  const texture=kind=>{
    if(!textures.has(kind)) {
      const clean=isCleanGround(kind), groundSurface=isGroundSurface(kind), broad=clean&&!overrides.has(kind);
      const broadSize=(kind==='paving'||kind==='grass')?512:kind==='asphalt'?256:64;
      const pixels=broad?groundPixels(kind,broadSize,WORLD_GROUND_REPEAT,true):getPixels(kind);
      const {data,size,width=size,height=size,depth,repeatMetres}=pixels;
      const t=depth?new THREE.DataArrayTexture(data,width,height,depth):new THREE.DataTexture(data,width,height,THREE.RGBAFormat);
      // Explicit pixelArt:false (world.mjs) filters non-ground surfaces smoothly
      // with >=8x anisotropy. Omitted pixelArt and buildingRoles masks keep legacy
      // NearestFilter defaults so role-mask thresholds and old tests stay intact.
      const smoothNonGround=pixelArt===false&&!groundSurface&&kind!=='buildingRoles';
      t.colorSpace=THREE.SRGBColorSpace;
      t.magFilter=(clean&&!pixelArt)||smoothNonGround?THREE.LinearFilter:THREE.NearestFilter;
      t.minFilter=groundSurface||smoothNonGround?THREE.LinearMipmapLinearFilter:THREE.NearestMipmapLinearFilter;t.generateMipmaps=true;t.flipY=false;
      // WebGLTextures clamps this request to the device's supported maximum.
      t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=clean?16:(groundSurface||smoothNonGround)?Math.max(8,anisotropy):anisotropy;
      const uvRepeat=broad?SPECS[kind][1]:repeatMetres;
      if(broad)t.repeat.setScalar(uvRepeat/repeatMetres);
      t.userData={pixelSurface:kind,repeatMetres:uvRepeat,sharedSurface:true};t.needsUpdate=true;
      textures.set(kind,t);
    }
    return textures.get(kind);
  };
  const loadExternalTextures=async({manifestUrl='/data/texture-manifest.json',fetcher,decodeImage,externalGround=false}={})=>{
    const hasBrowserDecoder=typeof document!=='undefined'&&typeof document.createElement==='function'&&typeof createImageBitmap==='function';
    if(!decodeImage&&!hasBrowserDecoder)return {loaded:0,fallback:true};
    const request=fetcher??(typeof fetch==='function'?fetch:null);
    if(!request)return {loaded:0,fallback:true};
    const cache=getExternalFetchCache(request);
    const decode=decodeImage??(async blob=>{
      const bitmap=await createImageBitmap(blob,{premultiplyAlpha:'none',colorSpaceConversion:'none'});
      const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;
      const context=canvas.getContext('2d',{willReadFrequently:true});
      if(!context)throw new Error('Canvas 2D unavailable');
      context.drawImage(bitmap,0,0);
      const image=context.getImageData(0,0,bitmap.width,bitmap.height);bitmap.close?.();
      return {data:new Uint8Array(image.data),width:image.width,height:image.height};
    });
    const loadImage=async path=>{
      const outcome=await fetchExternalBlobOutcome(path,request,cache);
      if(!outcome.ok)throw outcome.error;
      const image=await decode(outcome.blob,outcome.path);
      if(!image?.data||!Number.isInteger(image.width)||!Number.isInteger(image.height))throw new Error(`${path}: invalid decoded image`);
      return {...image,data:image.data instanceof Uint8Array?image.data:new Uint8Array(image.data)};
    };
    const manifestOutcome=await fetchExternalManifestOutcome(manifestUrl,request,cache,{externalGround});
    if(!manifestOutcome.ok) {
      console.warn('外部材质清单未加载：',manifestOutcome.error.message);
      return {loaded:0,fallback:true};
    }
    const {manifest}=manifestOutcome;
    let loaded=0,facadeAtlasLoaded=false;
    const {atlas}=manifest;
    const emissivePath=manifestEmissivePath(manifest);
    // Reuse prefetched blob promises and decode concurrently. Apply atlas, emissive,
    // and surface overrides in deterministic manifest order so pixels match 100%.
    const captureImage=path=>loadImage(path).then(image=>({image}),error=>({error}));
    const atlasImages=Promise.all([captureImage(atlas.path),captureImage(atlas.rolesMaskPath)]);
    const emissiveImage=emissivePath ? captureImage(emissivePath) : null;
    const surfaceImages=collectSurfaceEntries(manifest,externalGround).map(({surface,kind,spec})=>({
      surface,kind,spec,result:spec && captureImage(surface.path),
    }));
    try {
      const tileSize=atlas.tileSize??68;
      const [albedo,roles]=(await atlasImages).map(({image,error})=>{
        if(error)throw error;
        return image;
      });
      if(albedo.width!==roles.width||albedo.height!==roles.height||albedo.width!==atlas.columns*tileSize||albedo.height!==atlas.rows*tileSize)throw new Error('Facade atlas dimensions do not match manifest');
      const unpacked=unpackAtlasPixels({albedoRgba:albedo.data,rolesMaskRgba:roles.data,width:albedo.width,height:albedo.height,rows:atlas.rows,tileSize});
      overrides.set('buildingAtlas',{...unpacked,size:albedo.width,repeatMetres:null});
      overrides.set('buildingRoles',{data:unpacked.roleData,width:albedo.width,height:albedo.height,depth:4,size:albedo.width,repeatMetres:null});
      for(const [kind,data] of [['buildingAtlas',unpacked.data],['buildingRoles',unpacked.roleData]]) {
        const existing=textures.get(kind);if(!existing)continue;
        if(existing.image.width===albedo.width&&existing.image.height===albedo.height)existing.image.data.set(data);
        else {existing.dispose();existing.image=kind==='buildingRoles'?{data,width:albedo.width,height:albedo.height,depth:4}:{data,width:albedo.width,height:albedo.height};}
        existing.needsUpdate=true;
      }
      const variants=Object.create(null),variantBandMaps=Object.create(null);
      for(const facade of manifest.facades) {
        if(typeof facade.baseFamily!=='string'||!Number.isInteger(facade.profileIndex)||facade.profileIndex<0)continue;
        (variants[facade.baseFamily]??=[]).push(facade.profileIndex);
        const bands=variantBandMaps[facade.baseFamily]??=new Map();
        const band=typeof facade.heightBand==='string'?facade.heightBand:null;
        if(!bands.has(facade.profileIndex)||(bands.get(facade.profileIndex)==null&&band!=null))bands.set(facade.profileIndex,band);
      }
      const variantProfiles=Object.create(null);
      for(const family of Object.keys(variants)) {
        variants[family]=[...new Set(variants[family])].sort((a,b)=>a-b);
        const bands=variantBandMaps[family];
        variantProfiles[family]=variants[family].map(profileIndex=>({profileIndex,heightBand:bands.get(profileIndex)??null}));
      }
      let emissiveTexture=null;
      if(emissiveImage) {
        try {
          const {image:emissive,error}=await emissiveImage;
          if(error)throw error;
          if(emissive.width!==albedo.width||emissive.height!==albedo.height)throw new Error('Facade emissive atlas dimensions do not match facade atlas');
          const unpackedEmissive=unpackEmissiveAtlasPixels({emissiveRgba:emissive.data,width:emissive.width,height:emissive.height,rows:atlas.rows,tileSize});
          overrides.set('buildingEmissive',{...unpackedEmissive,size:emissive.width,repeatMetres:null});
          const existing=textures.get('buildingEmissive');
          if(existing) {
            if(existing.image.width===emissive.width&&existing.image.height===emissive.height)existing.image.data.set(unpackedEmissive.data);
            else {existing.dispose();existing.image={data:unpackedEmissive.data,width:emissive.width,height:emissive.height};}
            existing.needsUpdate=true;
            emissiveTexture=existing;
          } else {
            emissiveTexture=texture('buildingEmissive');
          }
        } catch(error) {
          console.warn('外部夜景自发光图集未加载：',error.message);
          overrides.delete('buildingEmissive');
          emissiveTexture=null;
        }
      } else {
        overrides.delete('buildingEmissive');
      }
      facadeEmissiveAtlas=emissiveTexture;
      facadeAtlasRows=atlas.rows;
      facadeMeta={rows:atlas.rows,references:extractFacadeReferences(manifest.facades,atlas.columns*atlas.rows),variants,variantProfiles,emissiveAtlas:emissiveTexture};
      facadeAtlasLoaded=true;loaded++;
    } catch(error) {console.warn('外部立面图集未加载：',error.message);}
    for(const {surface,kind,spec,result} of surfaceImages) {
      try {
        if(!spec)throw new Error(`Unknown surface: ${kind}`);
        const {image,error}=await result;
        if(error)throw error;
        if(image.width!==spec[0]||image.height!==spec[0])throw new Error(`${kind}: expected ${spec[0]}×${spec[0]}`);
        const repeatMetres=Number.isFinite(surface.repeatMetres)&&surface.repeatMetres>0?surface.repeatMetres:spec[1];
        const cleanProceduralGround=!externalGround&&(kind==='yard'||kind==='gravel');
        if(!cleanProceduralGround) {
          const pixels={data:flipSurfacePixels(image.data,image.width,image.height),width:image.width,height:image.height,size:image.width,repeatMetres};
          overrides.set(kind,pixels);
          const existing=textures.get(kind);
          if(existing) {
            if(existing.image.width===image.width&&existing.image.height===image.height)existing.image.data.set(pixels.data);
            else {existing.dispose();existing.image={data:pixels.data,width:image.width,height:image.height};}
            if(isCleanGround(kind))existing.repeat.setScalar(existing.userData.repeatMetres/repeatMetres);
            else existing.userData.repeatMetres=repeatMetres;
            existing.needsUpdate=true;
          }
        }
        loaded++;
      } catch(error) {console.warn('外部表面材质已跳过：',error.message);}
    }
    externalTexturesLoaded=loaded;
    return {loaded,fallback:loaded===0,facadeAtlasLoaded,facadeAtlasRows,emissiveAtlas:facadeEmissiveAtlas};
  };
  return {
    texture,getPixels,getFacadeMeta,getFacadeEmissive:()=>facadeEmissiveAtlas,loadExternalTextures,
    dispose(){for(const t of textures.values())t.dispose();textures.clear();facadeEmissiveAtlas=null;if(facadeMeta)facadeMeta={...facadeMeta,emissiveAtlas:null};},
    evidence(){
      const rows=[...textures].map(([kind,t])=>({kind,size:t.image.width,height:t.image.height,repeatMetres:t.userData.repeatMetres,texelsPerMetre:t.userData.repeatMetres?t.image.width*t.repeat.x/t.userData.repeatMetres:null}));
      Object.defineProperties(rows,{externalTexturesLoaded:{value:externalTexturesLoaded},facadeAtlasRows:{value:facadeAtlasRows}});
      return rows;
    },
  };
}

export function boxSurfaceUV(geometry,repeatMetres,scale) {
  const sx=scale?.x??1,sy=scale?.y??1,sz=scale?.z??1;
  const p=geometry.attributes.position,n=geometry.attributes.normal;
  const existing=geometry.getAttribute('uv');
  const reuse=existing?.isBufferAttribute&&!existing.isInterleavedBufferAttribute&&existing.itemSize===2&&existing.array?.length===p.count*2;
  const uv=reuse?existing.array:new Float32Array(p.count*2);
  for(let i=0;i<p.count;i++) {
    uv[i*2]=(Math.abs(n.getX(i))>.5?p.getZ(i)*sz:p.getX(i)*sx)/repeatMetres;
    uv[i*2+1]=(Math.abs(n.getY(i))>.5?p.getZ(i)*sz:p.getY(i)*sy)/repeatMetres;
  }
  if(reuse)existing.needsUpdate=true;
  else geometry.setAttribute('uv',new THREE.BufferAttribute(uv,2));
  return geometry;
}

// BoxGeometry's unit face UVs, scaled with the actual dimensions of each instance.
// This is the only shader adaptation: standard Lambert lighting/map/color output remain.
export function useInstancedSurfaceUV(material,repeatMetres) {
  const clean=isCleanGround(material.map?.userData.pixelSurface);
  const repeatUniform={value:Number(repeatMetres)};
  material.userData={...material.userData,uCityPartRepeat:repeatUniform};
  const uv='facePosition*faceSize/uCityPartRepeat';
  material.onBeforeCompile=shader=>{
    (shader.uniforms??={}).uCityPartRepeat=repeatUniform;
    shader.vertexShader='uniform float uCityPartRepeat;\nattribute vec3 instancePartSize;\n'+shader.vertexShader;
    shader.vertexShader=shader.vertexShader.replace('#include <uv_vertex>',`#include <uv_vertex>
      #ifdef USE_MAP
        vec2 faceSize=abs(normal.x)>.5?instancePartSize.zy:(abs(normal.y)>.5?instancePartSize.xz:instancePartSize.xy);
        vec2 facePosition=abs(normal.x)>.5?position.zy:(abs(normal.y)>.5?position.xz:position.xy);
        vMapUv=${clean?`(mapTransform*vec3(${uv},1.0)).xy`:uv};
      #endif`);
  };
  material.customProgramCacheKey=()=>`city-part-uv${clean?'-ground':''}`;
  return material;
}
