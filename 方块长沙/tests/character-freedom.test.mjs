import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {normalizeCharacterExtensions, resolveBodyMetrics, encodeDecalPixels, decodeDecalPixels,
  CHARACTER_COLOR_SLOTS, CHARACTER_EXTENSION_BUDGET} from '../src/character-freedom.mjs';
import {createCharacterDecal} from '../src/character-decal.mjs';
import {normalizeCharacterIdentityV2, sameCharacterVisual} from '../src/character-creator-v2.mjs';

test('canonical extension axes, nine colors and binary alpha have stable identity semantics',()=>{
  const rgba='fe120000'+'aa2211ff'+'00000000'.repeat(254);
  const input={
    bodyMorph:{height:174,build:0,head:-40},
    customColors:Object.fromEntries(CHARACTER_COLOR_SLOTS.map((key,index)=>[key,index?'#ff0000':'#000000'])),
    pixelDecal:{v:1,slot:'chest',rgba},
  };
  const canonical=normalizeCharacterExtensions(input);
  assert.deepEqual(canonical.bodyMorph,{head:-40});
  assert.equal(canonical.customColors.skin,'#000000');
  assert.equal(canonical.customColors.iris,'#FF0000');
  assert.equal(canonical.pixelDecal.rgba.slice(0,16),'00000000AA2211FF');
  assert.deepEqual(encodeDecalPixels(decodeDecalPixels(canonical.pixelDecal.rgba)),canonical.pixelDecal);
  const max=normalizeCharacterExtensions({...input,
    bodyMorph:{height:205,build:-100,shoulders:-100,head:-100,legs:-100},
    pixelDecal:{v:1,slot:'chest',rgba:'FFFFFFFF'.repeat(256)},
  });
  assert.ok(Buffer.byteLength(JSON.stringify(max))<=CHARACTER_EXTENSION_BUDGET);
  assert.deepEqual(normalizeCharacterExtensions({pixelDecal:{v:1,slot:'chest',rgba:'FFFFFF00'.repeat(256)}}),{});
  const a=normalizeCharacterIdentityV2(input), b=normalizeCharacterIdentityV2({...input,nickname:'Ada'});
  assert.ok(sameCharacterVisual(a,b));
  for(const field of ['bodyMorph','customColors','pixelDecal']){
    const altered={...a};
    delete altered[field];
    assert.equal(sameCharacterVisual(a,altered),false);
  }
  assert.equal(normalizeCharacterIdentityV2({eyeStyle:3}).eyeShape,3);
  assert.equal(normalizeCharacterIdentityV2({eyeStyle:3,eyeShape:2}).eyeShape,2);
  assert.equal(normalizeCharacterIdentityV2({eyeStyle:3,eyeShape:2}).eyeStyle,3);
});

test('extension preflight rejects unknown keys, inherited values, accessors, oversized and unsafe pixels',()=>{
  let called=0;
  const accessor={get bodyMorph(){called++;return {height:174};}};
  const rejected=[
    accessor, Object.create({bodyMorph:{height:174}}), {bodyMorph:[]},
    {bodyMorph:Object.create({height:174})}, {bodyMorph:{height:'174'}}, {bodyMorph:{height:144}},
    {bodyMorph:{build:-101}}, {bodyMorph:{leg:1}}, {bodyMorph:JSON.parse('{"__proto__":1}')},
    {customColors:{skin:'#abc'}}, {customColors:{iris:'#00ff00\n'}}, {customColors:{shirt:'url(x)'}},
    {pixelDecal:{v:1,slot:'chest',rgba:'F'.repeat(2049)}},
    {pixelDecal:{v:1,slot:'chest',rgba:'00000080'.repeat(256)}},
    {pixelDecal:{v:1,slot:'face',rgba:'00000000'.repeat(256)}},
    {pixelDecal:{v:1,slot:'chest',rgba:'<img src=x>'}},
  ];
  for(const input of rejected)assert.throws(()=>normalizeCharacterExtensions(input),TypeError);
  assert.equal(called,0);
  const errors=[];
  const local=normalizeCharacterIdentityV2({nickname:'Ada',bodyMorph:{height:999},customColors:{shirt:'#00AA00'}},
    {onInvalidExtension:error=>errors.push(error.message)});
  assert.equal(local.nickname,'Ada');
  assert.deepEqual(local.customColors,{shirt:'#00AA00'});
  assert.equal(Object.hasOwn(local,'bodyMorph'),false);
  assert.equal(errors.length,1);
});

test('a chest decal reuses one nearest sRGB map across 1000 strokes and releases it once',()=>{
  const torso=new THREE.Group(), bytes=new Uint8ClampedArray(1024);
  let canvases=0, updates=0;
  const factory=()=>{
    canvases++;
    return {getContext:()=>({
      createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),
      putImageData:({data})=>{assert.equal(data[0],255);updates++;},
    })};
  };
  const decal=createCharacterDecal(torso,factory);
  decal.position(resolveBodyMetrics());
  decal.update(bytes);
  assert.equal(canvases,0);
  bytes.set([255,0,0,255]);
  decal.update(bytes);
  const [mesh]=torso.children, {geometry,material}=mesh, {map}=material;
  assert.equal(mesh.rotation.y,Math.PI);
  assert.equal(map.magFilter,THREE.NearestFilter);
  assert.equal(map.minFilter,THREE.NearestFilter);
  assert.equal(map.colorSpace,THREE.SRGBColorSpace);
  assert.equal(map.generateMipmaps,false);
  assert.equal(material.alphaTest,.5);
  assert.equal(material.side,THREE.FrontSide);
  for(let i=0;i<999;i++){
    bytes[1]=i%256;
    decal.update(bytes);
  }
  assert.equal(updates,1000);
  assert.equal(canvases,1);
  assert.equal(torso.children[0],mesh);
  decal.position(resolveBodyMetrics({height:145,head:100,legs:100}));
  assert.ok(mesh.scale.x>0);
  let disposed=0;
  for(const resource of [geometry,material,map])resource.addEventListener('dispose',()=>disposed++);
  decal.update(null);
  decal.dispose();
  assert.equal(torso.children.length,0);
  assert.equal(disposed,3);
});
