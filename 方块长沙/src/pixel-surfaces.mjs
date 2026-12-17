import * as THREE from 'three';
import {facadeAtlasPixels} from './building-assets.mjs';

// Original pixel art. World patterns describe metres, not stretched object UVs.
// Signs retain their separate readable typography; photographed geometry is unchanged.
const SPECS = {
  paving: [128, 8], grass: [128, 8], crop: [128, 8], yard: [128, 8], leaf: [64, 4], bark: [32, 2], iron: [32, 0.5],
  asphalt: [64, 4], earth: [64, 4], gravel: [64, 4], sand:[64,2], kerb: [64, 2], stone:[64,2], revetment: [64, 2], facade: [64,4], glass: [128, 16], 'stone-facade': [128, 16],
  cloth: [32, 1], wood: [64, 2], hair: [32, 1], leather: [16, .5], skin: [32, 1], 'roof-tile':[128,4], 'roof-rod':[128,4], soffit:[64,2], brick:[128,4],
};
const hash = (x,y) => { let n = Math.imul(x+19,374761393)^Math.imul(y+43,668265263); n=Math.imul(n^(n>>>13),1274126177); return ((n^(n>>>16))>>>0)/4294967296; };
const rgb = hex => [(hex>>16)&255,(hex>>8)&255,hex&255];
const GROUND_COLOURS = {sand:0xf2efe7, earth:0x977f59, asphalt:0x5c696f, paving:0xc4b79b, grass:0x79aa4f};
const isCleanGround = kind=>Object.hasOwn(GROUND_COLOURS,kind);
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
  for(let y=0;y<size;y++)for(let x=0;x<size;x++) {
    const u=(x+.5)*step,v=(y+.5)*step;
    const a=u*2*Math.PI/WORLD_GROUND_REPEAT,b=v*2*Math.PI/WORLD_GROUND_REPEAT;
    const light=worldVariation ? 1+.024*Math.sin(a+b)+.016*Math.cos(b+.7) : 1;
    // Only laid paving asserts a slab pattern. Soil, sand, grass and asphalt stay continuous.
    const seam=kind==='paving'?Math.max(joint(v,.5),joint(u+(Math.floor(v*2)%2)*.5,1)):0;
    const i=(y*size+x)*4;
    if (seam>0) {
      sample.copy(linear);
      sample.r*=light*(1-.13*seam);
      sample.g*=light*(1-.11*seam);
      sample.b*=light*(1-.16*seam);
      sample.getRGB(encoded,THREE.SRGBColorSpace);
    } else {
      sample.copy(linear).multiplyScalar(light).getRGB(encoded,THREE.SRGBColorSpace);
    }
    data[i]=Math.round(255*encoded.r);data[i+1]=Math.round(255*encoded.g);data[i+2]=Math.round(255*encoded.b);
    data[i+3]=255;
  }
  return {data,size,repeatMetres};
}
export function surfacePixels(kind) {
  if(kind==='buildingAtlas')return facadeAtlasPixels();
  if(kind==='buildingRoles'){const pixels=facadeAtlasPixels({separateRoles:true});return {...pixels,data:pixels.roleData};}
  if (typeof kind!=='string'||!Object.hasOwn(SPECS,kind)) throw new RangeError(`Unknown pixel surface: ${kind}`);
  const [size, repeatMetres] = SPECS[kind];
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
      c=[166+v,158+v,141+v];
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
      c=joint?[112,114,108]:[150+v,148+v,138+v];
    } else if(kind==='gravel') {
      const ax=x*2*Math.PI/size, ay=y*2*Math.PI/size;
      const v=Math.round(3.0*Math.sin(ax*2+ay)+2.0*Math.cos(ay*2-ax));
      c=[159+v,157+v,149+v];
    } else if(kind==='facade') {
      const window=x>=14&&x<50&&y>=18&&y<49;
      const frame=x>=12&&x<52&&y>=16&&y<51;
      const joint=y<2;
      c=window?(x===31||x===32?[176,190,184]:y<25?[106,151,158]:[79,121,132]):frame?[167,178,171]:joint?[186,189,177]:[213,214,200];
      if(window&&x>43)c=[119,162,166];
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

export function createPixelPalette({anisotropy=1,pixelArt=false}={}) {
  const textures=new Map(),overrides=new Map();
  let externalTexturesLoaded=0,facadeAtlasRows=3,facadeMeta=null,facadeEmissiveAtlas=null;
  const getPixels=kind=>overrides.get(kind)??surfacePixels(kind);
  const getFacadeMeta=()=>{
    if(!facadeMeta)facadeMeta={rows:3,references:facadeAtlasPixels({separateRoles:true}).references,variants:null,variantProfiles:null,emissiveAtlas:null};
    return facadeMeta;
  };
  const texture=kind=>{
    if(!textures.has(kind)) {
      const clean=isCleanGround(kind), broad=clean&&!overrides.has(kind);
      const pixels=broad?groundPixels(kind,kind==='paving'?512:64,WORLD_GROUND_REPEAT,true):getPixels(kind);
      const {data,size,width=size,height=size,depth,repeatMetres}=pixels;
      const t=depth?new THREE.DataArrayTexture(data,width,height,depth):new THREE.DataTexture(data,width,height,THREE.RGBAFormat);
      t.colorSpace=THREE.SRGBColorSpace;t.magFilter=clean&&!pixelArt?THREE.LinearFilter:THREE.NearestFilter;
      t.minFilter=clean?THREE.LinearMipmapLinearFilter:THREE.NearestMipmapLinearFilter;t.generateMipmaps=true;t.flipY=false;
      // WebGLTextures clamps this request to the device's supported maximum.
      t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=clean?16:anisotropy;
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
    const request=fetcher??(typeof fetch==='function'?fetch.bind(globalThis):null);
    if(!request)return {loaded:0,fallback:true};
    const decode=decodeImage??(async blob=>{
      const bitmap=await createImageBitmap(blob,{premultiplyAlpha:'none',colorSpaceConversion:'none'});
      const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;
      const context=canvas.getContext('2d',{willReadFrequently:true});
      if(!context)throw new Error('Canvas 2D unavailable');
      context.drawImage(bitmap,0,0);
      const image=context.getImageData(0,0,bitmap.width,bitmap.height);bitmap.close?.();
      return {data:new Uint8Array(image.data),width:image.width,height:image.height};
    });
    const normalisePath=path=>path.startsWith('/')?path:`/${path.replace(/^\.\//,'')}`;
    const loadImage=async path=>{
      if(typeof path!=='string'||!path)throw new Error('Missing texture path');
      const response=await request(normalisePath(path));
      if(!response?.ok)throw new Error(`${path}: HTTP ${response?.status??'error'}`);
      const image=await decode(await response.blob(),normalisePath(path));
      if(!image?.data||!Number.isInteger(image.width)||!Number.isInteger(image.height))throw new Error(`${path}: invalid decoded image`);
      return {...image,data:image.data instanceof Uint8Array?image.data:new Uint8Array(image.data)};
    };
    let manifest;
    try {
      const response=await request(manifestUrl);
      if(!response?.ok)throw new Error(`HTTP ${response?.status??'error'}`);
      manifest=await response.json();
      if(manifest?.schemaVersion!==1||!manifest.atlas||!Array.isArray(manifest.facades)||!Array.isArray(manifest.surfaces))throw new Error('Unsupported texture manifest');
    } catch(error) {
      console.warn('外部材质清单未加载：',error.message);
      return {loaded:0,fallback:true};
    }
    let loaded=0,facadeAtlasLoaded=false;
    const {atlas}=manifest;
    const emissivePath=typeof atlas.emissiveAtlas==='string'&&atlas.emissiveAtlas?atlas.emissiveAtlas
      :typeof manifest.emissiveAtlas==='string'&&manifest.emissiveAtlas?manifest.emissiveAtlas:null;
    // Start independent image reads together. Apply surface overrides in
    // manifest order so a repeated slot keeps its existing precedence.
    const captureImage=path=>loadImage(path).then(image=>({image}),error=>({error}));
    const atlasImages=Promise.all([captureImage(atlas.path),captureImage(atlas.rolesMaskPath)]);
    const emissiveImage=emissivePath ? captureImage(emissivePath) : null;
    const surfaceImages=manifest.surfaces.flatMap(surface=>{
      const kind=typeof surface?.slotKey==='string'?surface.slotKey.replace(/^surfaces\//,''):'';
      if(kind==='leaf'||surface?.usage==='disabled'||surface?.usage==='opt-in'&&!externalGround)return [];
      const spec=Object.hasOwn(SPECS,kind)?SPECS[kind]:null;
      return [{surface,kind,spec,result:spec && captureImage(surface.path)}];
    });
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
  const uv=`facePosition*faceSize/${Number(repeatMetres).toFixed(6)}`;
  material.onBeforeCompile=shader=>{
    shader.vertexShader='attribute vec3 instancePartSize;\n'+shader.vertexShader;
    shader.vertexShader=shader.vertexShader.replace('#include <uv_vertex>',`#include <uv_vertex>
      #ifdef USE_MAP
        vec2 faceSize=abs(normal.x)>.5?instancePartSize.zy:(abs(normal.y)>.5?instancePartSize.xz:instancePartSize.xy);
        vec2 facePosition=abs(normal.x)>.5?position.zy:(abs(normal.y)>.5?position.xz:position.xy);
        vMapUv=${clean?`(mapTransform*vec3(${uv},1.0)).xy`:uv};
      #endif`);
  };
  material.customProgramCacheKey=()=>`city-part-uv-${repeatMetres}${clean?'-ground':''}`;
  return material;
}
