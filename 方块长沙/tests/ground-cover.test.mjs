import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {COVER_LAYERS,COVER_LOOKS,decodeCoverRuns,readGroundCover,coverTrees,coverArrayTexture,coverIndexTexture,coverMaterial,featherGreenSurface} from '../src/ground-cover.mjs';
import {createPixelPalette,surfacePixels} from '../src/pixel-surfaces.mjs';

const runs=pairs=>Buffer.from(pairs.flat()).toString('base64');
const payload=(cells,extra={})=>({schemaVersion:1,cell:8,size:2,layers:COVER_LAYERS,runs:runs(cells),...extra});

test('run-length cover fills the chunk grid exactly and rejects malformed payloads',()=>{
 assert.deepEqual([...decodeCoverRuns(runs([[4,3],[1,1]]),4)],[4,4,4,1]);
 assert.throws(()=>decodeCoverRuns(runs([[4,3]]),4),/do not fill/);
 assert.throws(()=>decodeCoverRuns(runs([[4,5]]),4),/exceed/);
 assert.throws(()=>decodeCoverRuns(runs([[9,4]]),4),/exceed/);
 assert.throws(()=>readGroundCover(payload([[4,4]]),1024),/Unsupported/,'cell grid must span the chunk');
 assert.throws(()=>readGroundCover(payload([[4,4]],{layers:['grass']}),16),/Unsupported/);
 assert.equal(readGroundCover(undefined,1024),null);
});

test('cell lookup uses rows along +Z in chunk-local metres; trees decode from decimetres',()=>{
 const cover=readGroundCover(payload([[4,1],[1,1],[3,2]],{trees:[105,20,90,1, 120,95,125,2]}),16);
 assert.equal(cover.layerAt(2,2),'built');assert.equal(cover.layerAt(12,2),'tree');assert.equal(cover.layerAt(2,12),'crop');assert.equal(cover.layerAt(99,99),'crop');
 assert.deepEqual(coverTrees(cover),[{x:10.5,z:2,scale:.9,shade:1},{x:12,z:9.5,scale:1.25,shade:2}]);
 assert.throws(()=>readGroundCover(payload([[4,4]],{trees:[1,2,3]}),16),/quadruples/);
 const index=coverIndexTexture(cover);assert.equal(index.image.width,2);assert.equal(index.magFilter,THREE.NearestFilter);assert.deepEqual([...index.image.data],[4,1,3,3]);index.dispose();
});

test('every cover layer shares one texel density so pixels stay the same size across cover changes',()=>{
 const array=coverArrayTexture(surfacePixels);
 assert.equal(array.image.depth,COVER_LAYERS.length);assert.equal(array.image.width/array.userData.repeatMetres,16);
 assert.equal(array.colorSpace,THREE.SRGBColorSpace);assert.equal(array.magFilter,THREE.LinearFilter);
 assert.equal(array.minFilter,THREE.LinearMipmapLinearFilter);assert.equal(array.anisotropy,16);
 const layer=i=>array.image.data.subarray(i*array.image.width**2*4,(i+1)*array.image.width**2*4);
 const mean=i=>{const d=layer(i);let r=0,g=0,b=0;for(let k=0;k<d.length;k+=4){r+=d[k];g+=d[k+1];b+=d[k+2];}const n=d.length/4;return[r/n,g/n,b/n];};
 const built=mean(COVER_LAYERS.indexOf('built')),grass=mean(COVER_LAYERS.indexOf('grass')),bare=mean(COVER_LAYERS.indexOf('bare'));
 assert.ok(built[1]-built[0]<25,'built-up ground is not green lawn');assert.ok(grass[1]>grass[0]+25,'grass stays green');assert.ok(bare[0]>bare[2]+30,'bare ground reads as earth');
 array.dispose();
});

test('continuous ground patches preserve both shore and mapped green transitions in world metres',()=>{
 const palette=createPixelPalette(),array=coverArrayTexture(surfacePixels);
 const cover=readGroundCover(payload([[0,4]]),16),entry={originX:-1024,originZ:2048,terrain:{size:16}};
 const green=new THREE.MeshLambertMaterial({map:palette.texture('grass')}),margins=new THREE.DataTexture();
 const material=coverMaterial(array,cover,entry,{margins});
 const compile=m=>{const shader={uniforms:{},vertexShader:'#include <begin_vertex>',fragmentShader:'#include <map_fragment>'};m.onBeforeCompile(shader);return shader;};
 const ground=compile(material),edge=compile(featherGreenSurface(green,entry,margins));
 assert.match(ground.fragmentShader,/texture2D\(coverMargins,.*\.g/);
 assert.match(edge.fragmentShader,/texture2D\(greenMargins,.*\.r/);
 assert.equal(edge.uniforms.greenRepeat.value,32);
 assert.match(ground.fragmentShader,/1\.0\+\.024\*coverPatch\+\.016\*crossPatch/);
 assert.doesNotMatch(ground.fragmentShader+edge.fragmentShader,/groundHash|speckle|grit/);
 material.dispose();green.dispose();array.dispose();palette.dispose();
});

test('cover material binds the chunk index and frees it with the material',()=>{
 const array=coverArrayTexture(surfacePixels),cover=readGroundCover(payload([[4,4]]),16),material=coverMaterial(array,cover,{originX:1024,originZ:-2048});
 const shader={uniforms:{},vertexShader:'#include <begin_vertex>',fragmentShader:'#include <map_fragment>'};material.onBeforeCompile(shader);
 assert.ok(shader.vertexShader.includes('vCoverXZ=position.xz'));assert.ok(shader.fragmentShader.includes('texture(coverArray'));
 assert.deepEqual(shader.uniforms.coverOrigin.value.toArray(),[1024,-2048]);assert.equal(material.userData.groundCoverAppearance.sourceResolutionMetres,10);assert.equal(material.userData.groundCoverAppearance.runtimeCellMetres,8);assert.equal(material.userData.groundCoverAppearance.built.surfaceMaterial,null);assert.equal(material.userData.groundCoverAppearance.built.detailedLayoutObserved,false);assert.equal(shader.uniforms.coverChunk.value,16);
 let freed=false;shader.uniforms.coverIndex.value.addEventListener('dispose',()=>{freed=true;});material.dispose();assert.ok(freed);array.dispose();
});

test('coarse built cover never invents sub-metre lawns or slab joints while true vegetation keeps its own layer',()=>{
 const built=surfacePixels('yard'),grass=surfacePixels('grass'),green=p=>{let n=0;for(let i=0;i<p.data.length;i+=4)if(p.data[i+1]>p.data[i]+18&&p.data[i+1]>p.data[i+2]+18)n++;return n/(p.data.length/4);};
 assert.equal(green(built),0);assert.ok(green(grass)>.95);for(let c=0;c<3;c++){const values=Array.from({length:built.data.length/4},(_,i)=>built.data[i*4+c]);assert.ok(Math.max(...values)-Math.min(...values)<12,'Fallback grain must not draw a fictitious site plan');}assert.equal(built.size/built.repeatMetres,grass.size/grass.repeatMetres);
});

test('coarse crop cover preserves classification without inventing metre furrows, while authored field rows remain available',()=>{
 const a=coverArrayTexture(surfacePixels),n=a.image.width,start=COVER_LAYERS.indexOf('crop')*n*n*4,means=[];let brown=0;
 for(let x=0;x<n;x++){let sum=0;for(let y=0;y<n;y++){const i=start+(y*n+x)*4,r=a.image.data[i],g=a.image.data[i+1];sum+=g;if(r>g)brown++;}means.push(sum/n);}
 assert.equal(brown,0);assert.ok(Math.max(...means)-Math.min(...means)<5,'Coarse class must not invent alternating cultivated ridges and soil');
 const cover=readGroundCover(payload([[3,4]]),16),m=coverMaterial(a,cover,{originX:0,originZ:0});assert.equal(cover.layerAt(1,1),'crop');assert.equal(m.userData.groundCoverAppearance.crop.sourceClassRetained,true);assert.equal(m.userData.groundCoverAppearance.crop.fieldRowsInferred,false);
 const explicit=surfacePixels('crop');assert.ok(Array.from({length:explicit.data.length/4},(_,i)=>explicit.data[i*4]>explicit.data[i*4+1]).some(Boolean),'Explicit observed crop surface remains available');m.dispose();a.dispose();
});

test('R3 地表降噪过滤高频杂点并在建成/裸土层生成抗锯齿石板接缝与低频微起伏',()=>{
 const lapEnergy=(rgba,size)=>{
  let sum=0;
  const lum=(x,y)=>{const i=(((y+size)%size)*size+((x+size)%size))*4;return .2126*rgba[i]+.7152*rgba[i+1]+.0722*rgba[i+2];};
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
   const l=lum(x-1,y)+lum(x+1,y)+lum(x,y-1)+lum(x,y+1)-4*lum(x,y);
   sum+=l*l;
  }
  return sum/(size*size);
 };
 const noisyYard=()=>{
  const base=surfacePixels('yard'),data=new Uint8Array(base.data.length);
  for(let y=0;y<base.size;y++)for(let x=0;x<base.size;x++){
   const i=(y*base.size+x)*4,v=((x+y)%2)?195:115;
   data[i]=v;data[i+1]=v-6;data[i+2]=v-14;data[i+3]=255;
  }
  return {...base,data};
 };
 const noisy=noisyYard(),beforeEnergy=lapEnergy(noisy.data,noisy.size);
 const array=coverArrayTexture(kind=>kind==='yard'?noisy:surfacePixels(kind));
 const builtStart=COVER_LAYERS.indexOf('built')*array.image.width*array.image.height*4;
 const builtLayer=array.image.data.subarray(builtStart,builtStart+array.image.width*array.image.height*4);
 const afterEnergy=lapEnergy(builtLayer,array.image.width);
 assert.ok(afterEnergy<beforeEnergy*0.15,`expected denoised cover energy ${afterEnergy} << ${beforeEnergy}`);
 const cover=readGroundCover(payload([[4,4]]),16),material=coverMaterial(array,cover,{originX:0,originZ:0});
 const shader={uniforms:{},vertexShader:'#include <begin_vertex>',fragmentShader:'#include <map_fragment>'};
 material.onBeforeCompile(shader);
 assert.match(shader.fragmentShader,/slabSeam/);
 assert.match(shader.fragmentShader,/fwidth\(groundWorld\)/);
 assert.match(shader.fragmentShader,/earthUndulate/);
 assert.doesNotMatch(shader.fragmentShader,/groundHash|speckle|grit/);
 material.dispose();array.dispose();
});

test('R3 饱和度微调保持暖灰石板与植被温和饱和度且零毒绿溢出',()=>{
 const array=coverArrayTexture(surfacePixels),n=array.image.width;
 const stats=rgba=>{
  let satSum=0,overGreen=0;const count=rgba.length/4;
  for(let i=0;i<rgba.length;i+=4){
   const r=rgba[i],g=rgba[i+1],b=rgba[i+2],mx=Math.max(r,g,b),mn=Math.min(r,g,b);
   const s=mx?(mx-mn)/mx:0;
   satSum+=s;
   if(g>=166&&g-Math.max(r,b)>=51&&s>=.75)overGreen++;
  }
  return {meanSat:satSum/count,overGreenRatio:overGreen/count};
 };
 const layerRgba=name=>{const i=COVER_LAYERS.indexOf(name);return array.image.data.subarray(i*n*n*4,(i+1)*n*n*4);};
 const built=stats(layerRgba('built')),grass=stats(layerRgba('grass')),shrub=stats(layerRgba('shrub')),paving=stats(surfacePixels('paving').data);
 assert.ok(built.meanSat>=.25&&built.meanSat<=.44,`built meanSat ${built.meanSat}`);
 assert.ok(paving.meanSat>=.18&&paving.meanSat<=.30,`paving meanSat ${paving.meanSat}`);
 assert.ok(grass.meanSat>=.35&&grass.meanSat<=.46,`grass meanSat ${grass.meanSat}`);
 assert.ok(shrub.meanSat>=.35&&shrub.meanSat<=.46,`shrub meanSat ${shrub.meanSat}`);
 for(const name of Object.keys(COVER_LOOKS)){
  const s=stats(layerRgba(name));
  assert.ok(s.meanSat<=.48,`${name} meanSat ${s.meanSat} exceeds 0.48`);
  assert.ok(s.overGreenRatio<=.005,`${name} overGreenRatio ${s.overGreenRatio}`);
 }
 assert.ok(paving.meanSat<=.48,`paving meanSat ${paving.meanSat} exceeds 0.48`);
 assert.ok(paving.overGreenRatio<=.005,`paving overGreenRatio ${paving.overGreenRatio}`);
 array.dispose();
});
