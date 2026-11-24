import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createCityMaterial,createCityMaterialLibrary,srgbTintLUT,configureCityColourOutput,cityColourEvidence} from '../src/city-materials.mjs';
import {surfacePixels} from '../src/pixel-surfaces.mjs';
import {COVER_LAYERS,COVER_LOOKS,coverArrayTexture,coverIndexTexture} from '../src/ground-cover.mjs';

test('physical requests retain zero and nonzero optical inputs; plain diffuse inputs retain their model',()=>{
 const physical=createCityMaterial(0x718c9c,{roughness:.28,metalness:0,transparent:true,opacity:.28}),diffuse=createCityMaterial(0xd7d6d0);
 assert.ok(physical.isMeshStandardMaterial);assert.equal(physical.roughness,.28);assert.equal(physical.metalness,0);assert.equal(physical.opacity,.28);assert.equal(physical.color.getHexString(),'718c9c');assert.ok(diffuse.isMeshLambertMaterial);
 assert.throws(()=>createCityMaterial(0xffffff,{model:'diffuse',roughness:.5}),/Optical/);for(const roughness of [-1,NaN,2,undefined])assert.throws(()=>createCityMaterial(0xffffff,{roughness}),/roughness/);physical.dispose();diffuse.dispose();
});
test('source status is copied separately from the rendered colour; unannotated colour maps fail',()=>{
 const source={state:'reference-estimate',source:'architect photograph',observedAt:null,basis:'colour and optics are estimates'},m=createCityMaterial(0xe9ece8,{colourSource:source});source.state='source-claim';assert.equal(m.userData.cityMaterial.colourSource.state,'reference-estimate');assert.equal(m.userData.cityMaterial.baseColour,'#e9ece8');
 assert.throws(()=>createCityMaterial(0xffffff,{colourSource:{state:'source-claim'}}),/source/);const map=new THREE.DataTexture();assert.throws(()=>createCityMaterial(0xffffff,{map}),/colour space/);map.colorSpace=THREE.SRGBColorSpace;const textured=createCityMaterial(0xffffff,{map});textured.dispose();map.dispose();m.dispose();
});
test('one environment update reaches existing and subsequently created physical materials, leaves diffuse lighting independent and releases registrations',()=>{
 const lib=createCityMaterialLibrary(),d=lib.create(0xffffff),a=lib.create(0x718c9c,{roughness:.28}),env=new THREE.Texture(),next=new THREE.Texture();env.mapping=next.mapping=THREE.CubeUVReflectionMapping;
 lib.setEnvironment(env);assert.equal(a.envMap,env);assert.equal(d.envMap,null);const b=lib.create(0xc0e5de,{roughness:.24,metalness:.18});assert.equal(b.envMap,env);lib.setEnvironment(next);assert.equal(a.envMap,next);assert.equal(b.envMap,next);
 assert.deepEqual(lib.evidence().counts,{diffuse:1,standard:2});a.dispose();assert.equal(lib.evidence().counts.standard,1);assert.throws(()=>lib.setEnvironment(new THREE.Texture()),/PMREM/);lib.dispose();assert.deepEqual(lib.evidence().counts,{diffuse:0,standard:0});env.dispose();next.dispose();
});
test('an explicitly owned environment is preserved during shared sky updates',()=>{
 const lib=createCityMaterialLibrary(),own=new THREE.Texture(),shared=new THREE.Texture();shared.mapping=THREE.CubeUVReflectionMapping;const m=lib.create(0xffffff,{roughness:.3,envMap:own});lib.setEnvironment(shared);assert.equal(m.envMap,own);assert.equal(m.userData.cityMaterial.environmentManaged,false);lib.dispose();own.dispose();shared.dispose();
});
test('CPU tint lookup matches independent IEC sRGB decode multiply encode, including dark colours',()=>{
 const decode=v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4,encode=v=>v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055;
 for(const tint of [0xffffff,0x8fa77e,0xb4b98f,0x9b9a86,0x8fa69a,0x040810]){
  const tables=srgbTintLUT(tint),channels=[tint>>16&255,tint>>8&255,tint&255];for(let k=0;k<3;k++)for(let value=0;value<256;value++){
   const exact=255*encode(decode(value/255)*decode(channels[k]/255));
   // Three's transfer-function constants are finite precision. Values on an
   // 8-bit rounding tie may choose the adjacent byte; the unrounded bound is
   // still half a quantisation step, plus the constant approximation error.
   const a=.41666,b=1/2.4,transferBound=255*1.055*Math.abs(a-b)/(Math.min(a,b)*Math.E)+1e-6;
   assert.ok(Math.abs(tables[k][value]-exact)<=.5+transferBound);assert.ok(Math.abs(tables[k][value]-Math.round(exact))<=1);
  }
 }
 assert.throws(()=>srgbTintLUT(-1),/Tint/);
});
test('all actual cover layers retain spatial density and source alpha while using the same linear colour rule',()=>{
 const array=coverArrayTexture(surfacePixels),n=array.image.width;
 for(const [layer,name]of COVER_LAYERS.entries()){
  const spec=COVER_LOOKS[name],source=surfacePixels(spec.texture),t=srgbTintLUT(spec.tint);
  for(const [x,y]of [[0,0],[17,29],[63,63],[127,127]]){const at=((layer*n+y)*n+x)*4,from=((y%source.size)*source.size+x%source.size)*4;assert.deepEqual([...array.image.data.slice(at,at+3)],t.map((c,k)=>c[source.data[from+k]]));assert.equal(array.image.data[at+3],255);}
 }
 assert.equal(array.colorSpace,THREE.SRGBColorSpace);const index=coverIndexTexture({cells:new Uint8Array([0]),size:1});assert.equal(index.colorSpace,THREE.NoColorSpace);index.dispose();array.dispose();
});
test('output contract keeps the current tone curve and exposure and explicitly uses sRGB; disabled management is rejected',()=>{
 const renderer={};configureCityColourOutput(renderer);assert.equal(renderer.outputColorSpace,THREE.SRGBColorSpace);assert.equal(renderer.toneMapping,THREE.NeutralToneMapping);assert.equal(renderer.toneMappingExposure,1.02);assert.equal(cityColourEvidence(renderer).working,'Linear-sRGB');
 THREE.ColorManagement.enabled=false;try{assert.throws(()=>configureCityColourOutput({}),/management/);assert.throws(()=>createCityMaterial(0xffffff),/management/);assert.throws(()=>srgbTintLUT(0xffffff),/management/);}finally{THREE.ColorManagement.enabled=true;}
});
