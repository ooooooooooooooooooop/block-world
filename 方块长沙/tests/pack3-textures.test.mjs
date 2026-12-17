import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import * as THREE from 'three';
import {surfacePixels,createPixelPalette,flipSurfacePixels,unpackAtlasPixels} from '../src/pixel-surfaces.mjs';
import {facadeAtlasPixels} from '../src/building-assets.mjs';
import {createBuildingMaterialPalette,resolveBuildingMaterials} from '../src/building-materials.mjs';
import {coverArrayTexture,refreshCoverArrayTexture} from '../src/ground-cover.mjs';

const sha=data=>createHash('sha256').update(data).digest('hex');

test('wood is an independent bright neutral 32 px/m surface; cloth bytes stay stable',()=>{
 const wood=surfacePixels('wood'),cloth=surfacePixels('cloth');
 assert.equal(wood.size,64);assert.equal(wood.repeatMetres,2);assert.equal(wood.data.length,64*64*4);
 let sum=0;
 for(let i=0;i<wood.data.length;i+=4){assert.equal(wood.data[i],wood.data[i+1]);assert.equal(wood.data[i],wood.data[i+2]);assert.equal(wood.data[i+3],255);sum+=wood.data[i];}
 const mean=sum/(wood.data.length/4);assert.ok(mean>225&&mean<236,`wood mean ${mean}`);
 assert.equal(sha(cloth.data),'0cce7176182e33fda24f3dc0f51d1b18aafb4690aacef7b8971b4861c79e96f2');
 assert.notEqual(sha(wood.data),sha(cloth.data));
});

test('unpackAtlasPixels flips each 68px row band and writes exactly one role layer',()=>{
 for(const rows of [3,6]){
  const width=544,height=rows*68,albedo=new Uint8Array(width*height*4),mask=new Uint8Array(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
   const i=(y*width+x)*4,role=(x+y)%4;
   albedo[i]=x%251;albedo[i+1]=y%241;albedo[i+2]=(x+y)%233;albedo[i+3]=77;
   mask[i]=role;mask[i+3]=255;
  }
  const out=unpackAtlasPixels({albedoRgba:albedo,rolesMaskRgba:mask,width,height,rows});
  assert.equal(out.width,width);assert.equal(out.height,height);assert.equal(out.rows,rows);
  for(const row of [0,rows-1]){
   const source=(row*68)*width,target=(row*68+67)*width;
   assert.deepEqual([...out.data.subarray(target*4,target*4+4)],[...albedo.subarray(source*4,source*4+3),255]);
  }
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
   const pixel=y*width+x,sourceY=Math.floor(y/68)*68+67-y%68,active=(x+sourceY)%4;
   let valid=true;
   for(let role=0;role<4;role++){
    const o=role*width*height*4+pixel*4,d=pixel*4;
    if(role===active)valid&&=out.roleData[o]===out.data[d]&&out.roleData[o+1]===out.data[d+1]&&out.roleData[o+2]===out.data[d+2]&&out.roleData[o+3]===255;
    else valid&&=out.roleData[o]===0&&out.roleData[o+1]===0&&out.roleData[o+2]===0&&out.roleData[o+3]===0;
   }
   if(!valid)assert.fail(`role split mismatch at ${x},${y}`);
  }
 }
});

test('recomputeReferences updates registered rows with exact linear pigment/reference factors',()=>{
 const blank=()=>Array.from({length:24},()=>Array.from({length:4},()=>[255,255,255]));
 const palette=createBuildingMaterialPalette({pixels:{references:blank()}});
 const input=resolveBuildingMaterials({tags:{'building:colour':'#808080'}}),index=palette.register(input,'unknown');
 assert.equal(index,1);const version=palette.uniform.value.version;
 const next=blank();for(const tile of next)for(let role=0;role<4;role++)tile[role]=[64,128,192];
 palette.recomputeReferences(next);
 const target=new THREE.Color('#808080'),base=new THREE.Color().setRGB(64/255,128/255,192/255,THREE.SRGBColorSpace),data=palette.uniform.value.image.data,offset=index*64;
 assert.equal(data[offset],Math.fround(target.r/base.r));assert.equal(data[offset+1],Math.fround(target.g/base.g));assert.equal(data[offset+2],Math.fround(target.b/base.b));assert.equal(data[offset+3],1);
 assert.ok(palette.uniform.value.version>version);palette.dispose();
});

test('refreshCoverArrayTexture repaints cover bytes exactly like coverArrayTexture',()=>{
 const getPixels=kind=>{
  const pixels=surfacePixels(kind);
  if(kind==='grass')for(let i=0;i<pixels.data.length;i+=4){pixels.data[i]=10;pixels.data[i+1]=20;pixels.data[i+2]=30;}
  return pixels;
 };
 const expected=coverArrayTexture(getPixels),actual=coverArrayTexture(surfacePixels),version=actual.version;
 refreshCoverArrayTexture(actual,getPixels);
 assert.deepEqual(actual.image.data,expected.image.data);assert.equal(actual.userData.repeatMetres,expected.userData.repeatMetres);assert.ok(actual.version>version);
 expected.dispose();actual.dispose();
});

test('loadExternalTextures safely falls back on 404 or malformed manifests without changing baseline atlas bytes',async t=>{
 t.mock.method(console,'warn',()=>{});
 const baseline=facadeAtlasPixels({separateRoles:true});
 assert.equal(sha(baseline.data),'58ebbae0bdbe469ca264f7d69793cb6684bfaaca1d307631dfa127dfa76bbd9c');
 assert.equal(sha(baseline.roleData),'90df4eba68cf7df094bc54ce7962584edb3a6949be7623f9a28c337805c5a436');
 for(const response of [{ok:false,status:404},{ok:true,json:async()=>({schemaVersion:0})}]){
  const palette=createPixelPalette(),atlas=palette.texture('buildingAtlas'),before=new Uint8Array(atlas.image.data);
  const result=await palette.loadExternalTextures({fetcher:async()=>response,decodeImage:async()=>{throw Error('must not decode');}});
  assert.deepEqual(result,{loaded:0,fallback:true});assert.deepEqual(atlas.image.data,before);
  assert.equal(palette.getFacadeMeta().rows,3);assert.equal(palette.evidence().externalTexturesLoaded,0);palette.dispose();
 }
 const untouched=createPixelPalette();assert.deepEqual(await untouched.loadExternalTextures(),{loaded:0,fallback:true});untouched.dispose();
});

function facadeFixture(){
 const families=['unknown','residential','house','commercial','office','civic','industrial','shelter','unknown','unknown','unknown','residential','residential','commercial','commercial','civic'];
 const facades=[];
 for(let profileIndex=0;profileIndex<16;profileIndex++)for(let zone=0;zone<3;zone++)facades.push({
  slotKey:`facade/${profileIndex}-${zone}`,family:families[profileIndex],baseFamily:families[profileIndex],zone,profileIndex,tileIndex:profileIndex*3+zone,
  path:`assets/textures/packed/facade-${profileIndex}-${zone}.png`,
  references:Array.from({length:4},(_,role)=>({mode:[profileIndex,zone,role],median:[255,255,255],count:10})),
 });
 const width=544,height=408,albedo=new Uint8Array(width*height*4),mask=new Uint8Array(width*height*4);
 for(let i=0;i<width*height;i++){albedo[i*4]=i%251;albedo[i*4+1]=(i*3)%241;albedo[i*4+2]=(i*7)%233;albedo[i*4+3]=255;mask[i*4]=i%4;mask[i*4+3]=255;}
 return {manifest:{schemaVersion:1,atlas:{columns:8,rows:6,tileSize:68,padding:2,innerSize:64,width,height,path:'assets/textures/packed/facade-atlas.png',rolesMaskPath:'assets/textures/packed/facade-roles-mask.png'},facades,surfaces:[
  {slotKey:'surfaces/grass',path:'assets/textures/surfaces/grass.png',repeatMetres:8},
  {slotKey:'surfaces/wood',path:'assets/textures/surfaces/wood.png',repeatMetres:2},
  {slotKey:'surfaces/yard',path:'assets/textures/surfaces/yard.png',repeatMetres:8},
  {slotKey:'surfaces/asphalt',path:'assets/textures/surfaces/asphalt.png',repeatMetres:4},
 ]},width,height,albedo,mask};
}

test('mock external pack replaces 48-slot atlas, metadata, references and flipped surface textures',async t=>{
 t.mock.method(console,'warn',()=>{});
 const {manifest,width,height,albedo,mask}=facadeFixture(),images=new Map([
  ['/assets/textures/packed/facade-atlas.png',{data:albedo,width,height}],
  ['/assets/textures/packed/facade-roles-mask.png',{data:mask,width,height}],
 ]);
 for(const [kind,size] of [['grass',128],['wood',64],['yard',128],['asphalt',32]]){
  const data=new Uint8Array(size*size*4);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){const i=(y*size+x)*4;data[i]=y;data[i+1]=x;data[i+2]=size;data[i+3]=255;}
  images.set(`/assets/textures/surfaces/${kind}.png`,{data,width:size,height:size});
 }
 const requested=[],fetcher=async path=>{
  requested.push(path);
  if(path==='/data/texture-manifest.json')return {ok:true,json:async()=>manifest};
  return images.has(path)?{ok:true,blob:async()=>({path})}:{ok:false,status:404};
 };
 const palette=createPixelPalette(),atlas=palette.texture('buildingAtlas'),roles=palette.texture('buildingRoles'),grass=palette.texture('grass');
 const atlasVersion=atlas.version,grassVersion=grass.version;
 const result=await palette.loadExternalTextures({fetcher,decodeImage:async blob=>images.get(blob.path)});
 assert.equal(result.loaded,4);assert.equal(result.fallback,false);assert.equal(result.facadeAtlasLoaded,true);assert.equal(result.facadeAtlasRows,6);
 const unpacked=unpackAtlasPixels({albedoRgba:albedo,rolesMaskRgba:mask,width,height,rows:6});
 assert.equal(atlas.image.width,width);assert.equal(atlas.image.height,height);assert.deepEqual(atlas.image.data,unpacked.data);assert.ok(atlas.version>atlasVersion);
 assert.equal(roles.image.depth,4);assert.deepEqual(roles.image.data,unpacked.roleData);
 const meta=palette.getFacadeMeta();assert.equal(meta.rows,6);assert.deepEqual(meta.variants.unknown,[0,8,9,10]);assert.deepEqual(meta.variants.civic,[5,15]);
 assert.deepEqual(meta.references[24],[[8,0,0],[8,0,1],[8,0,2],[8,0,3]]);
 assert.ok(requested.every(path=>path.startsWith('/')));
 const grassSource=images.get('/assets/textures/surfaces/grass.png');
 assert.deepEqual(grass.image.data,flipSurfacePixels(grassSource.data,128,128));assert.ok(grass.version>grassVersion);
 assert.deepEqual(palette.getPixels('wood').data,flipSurfacePixels(images.get('/assets/textures/surfaces/wood.png').data,64,64));
 assert.deepEqual(palette.getPixels('asphalt').data,surfacePixels('asphalt').data);
 assert.equal(palette.evidence().externalTexturesLoaded,4);assert.equal(palette.evidence().facadeAtlasRows,6);palette.dispose();
});
