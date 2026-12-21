import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {surfacePixels,createPixelPalette,boxSurfaceUV} from '../src/pixel-surfaces.mjs';
import {makeBlockPerson,CHARACTER_SURFACE_PART_LIMITS} from '../src/character.mjs';
import {createPeopleBatch} from '../src/people-batch.mjs';

function parts(root){const a=[];root.traverse(o=>{if(o.isMesh)a.push(o);});return a;}
function span(g,axis,normalAxis){const p=g.attributes.position,n=g.attributes.normal,u=g.attributes.uv,a=[];for(let i=0;i<p.count;i++)if(n.getComponent(i,normalAxis)>.9)a.push(u.getComponent(i,axis));return Math.max(...a)-Math.min(...a);}
function shirtBodyWorldWidth(torso){return torso.geometry.parameters.width*torso.getWorldScale(new THREE.Vector3()).x;}

test('surface palette shares correctly annotated textures without stretching pixels to object bounds',()=>{
 const palette=createPixelPalette();const a=palette.texture('grass');assert.equal(a,palette.texture('grass'));
 assert.equal(a.colorSpace,THREE.SRGBColorSpace);assert.equal(a.magFilter,THREE.LinearFilter);assert.equal(a.wrapS,THREE.RepeatWrapping);
 assert.equal(a.userData.repeatMetres/a.repeat.x,32);assert.equal(a.anisotropy,16);
 const cloth=palette.texture('cloth');assert.equal(cloth.image.width/cloth.userData.repeatMetres,32);
 assert.equal(cloth.magFilter,THREE.NearestFilter);assert.deepEqual(surfacePixels('cloth').data,cloth.image.data);
 assert.throws(()=>surfacePixels('missing'),RangeError);palette.dispose();
});

test('solid stone is a neutral metre surface and window-bearing stone facades have an explicit separate role',()=>{
 const stone=surfacePixels('stone'),wall=surfacePixels('stone-facade');assert.equal(stone.size/stone.repeatMetres,32);assert.equal(wall.size/wall.repeatMetres,8);
 for(let i=0;i<stone.data.length;i+=4){const c=stone.data.subarray(i,i+3);assert.ok(Math.max(...c)-Math.min(...c)<=10,'stone furniture must not contain blue window bands');}
 assert.ok(wall.data.some((v,i)=>i%4===2&&v-wall.data[i-2]>20),'the explicit facade still includes glazing');assert.notDeepEqual(stone.data,wall.data);
});

test('one and four metre surfaces retain the same pixel density on every box axis',()=>{
 const smallGeom=new THREE.BoxGeometry(1,2,3),beforeUv=smallGeom.getAttribute('uv');
 const small=boxSurfaceUV(smallGeom,4),large=boxSurfaceUV(new THREE.BoxGeometry(4,8,12),4);
 assert.strictEqual(small.getAttribute('uv'),beforeUv,'boxSurfaceUV reuses existing matching uv BufferAttribute in place');
 for(const axis of [0,1,2])for(const uv of [0,1])assert.ok(Math.abs(span(large,uv,axis)-4*span(small,uv,axis))<1e-6);
 const scaled=boxSurfaceUV(small,4,{x:2,y:2,z:2});
 assert.strictEqual(scaled.getAttribute('uv'),beforeUv,'repeated boxSurfaceUV updates existing uv attribute in place');
 for(const axis of [0,1,2])for(const uv of [0,1])assert.ok(Math.abs(span(large,uv,axis)-2*span(scaled,uv,axis))<1e-6);
 small.dispose();large.dispose();
});

test('all original character variants and photo props fit the textured crowd capacity',()=>{
 const palette=createPixelPalette();
 for(const v of [0,1,2])for(const npc of [true,false]) {
  const person=makeBlockPerson(npc,0x578298,v,{surfaces:palette});person.pose({mode:'selfie'});person.root.updateMatrixWorld(true);
  const grouped={};for(const part of parts(person.root)){const kind=part.material.userData.pixelSurface;grouped[kind]=(grouped[kind]||0)+1;}
  for(const[k,count]of Object.entries(grouped))assert.ok(count<=CHARACTER_SURFACE_PART_LIMITS[k],`${v}/${npc}: ${k} ${count}`);
  const torso=person.root.getObjectByName('shirt-body');
  const texels=span(torso.geometry,0,2)*torso.material.map.image.width;
  assert.ok(Math.abs(texels/shirtBodyWorldWidth(torso)-32)<1e-5);
 }palette.dispose();
});

test('crowd batching preserves identity, tint, world texel scale and ray visibility across rebasing and poses',()=>{
 const palette=createPixelPalette(),world=new THREE.Group();world.position.x=-2048;
 const person=makeBlockPerson(true,0x985e75,1,{surfaces:palette});person.root.position.set(2048,0,-5);person.pose({mode:'selfie'});world.add(person.root);
 const actor={...person,parts:parts(person.root),id:'travel-7'};actor.parts.forEach(p=>p.visible=false);
 const batch=createPeopleBatch({surfaces:palette,maxPeople:1,idOf:a=>a.id});world.add(batch.root);world.updateMatrixWorld(true);assert.equal(batch.update([actor]),true);
 assert.equal(batch.update([actor]),false);
 person.root.position.x+=.1;world.updateMatrixWorld(true);assert.equal(batch.update([actor]),true);
 assert.equal(batch.evidence().count,actor.parts.filter(p=>p.userData.renderEnabled!==false).length);assert.equal(batch.evidence().batches.filter(b=>b.textured).length,4);
 const cloth=batch.root.children.find(o=>o.name==='people-cloth'),color=new THREE.Color();cloth.getColorAt(0,color);assert.equal(color.getHex(),0x985e75);
 const torso=person.root.getObjectByName('shirt-body');
 const size=cloth.geometry.attributes.instancePartSize;assert.ok(Math.abs(size.getX(0)-shirtBodyWorldWidth(torso))<1e-6);
 const ray=new THREE.Raycaster(new THREE.Vector3(0,1,0),new THREE.Vector3(0,0,-1),.1,10);batch.root.updateMatrixWorld(true);
 assert.ok(batch.rayHits(ray).length>0);assert.ok(batch.rayHits(ray).every(h=>h.ownerId==='travel-7'));
 actor.parts[0].rotation.x+=.15;world.updateMatrixWorld(true);assert.equal(batch.update([actor]),true);
 person.root.visible=false;assert.equal(batch.update([actor]),true);assert.equal(batch.evidence().count,0);assert.equal(batch.rayHits(ray).length,0);
 person.root.visible=true;assert.equal(batch.update([actor]),true);
 const meshes=[...batch.root.children];let events=0;for(const mesh of meshes)mesh.addEventListener("dispose",()=>events++);
 batch.dispose();assert.equal(events,meshes.length);palette.dispose();
});

test('an incompatible added surface fails loudly before corrupting instance ownership',()=>{
 const palette=createPixelPalette(),person=makeBlockPerson(true,0x578298,1,{surfaces:palette}),actor={...person,parts:parts(person.root),id:'a'};
 actor.parts.push(actor.parts.find(p=>p.material.userData.pixelSurface==='skin'));person.root.updateMatrixWorld(true);
 const batch=createPeopleBatch({surfaces:palette,maxPeople:1,idOf:a=>a.id});assert.throws(()=>batch.update([actor]),/skin surface budget exceeded/);
 batch.dispose();palette.dispose();
});

import {snapShadowTarget} from '../src/city-lighting.mjs';
test('directional shadow projection stays on the same absolute texel grid through walking and rebasing',()=>{
 const light=new THREE.DirectionalLight();light.shadow.camera.left=light.shadow.camera.bottom=-75;light.shadow.camera.right=light.shadow.camera.top=75;light.shadow.mapSize.set(2048,2048);
 const direction=new THREE.Vector3(-100,180,70),right=new THREE.Vector3().crossVectors(new THREE.Vector3(0,1,0),direction).normalize(),up=new THREE.Vector3().crossVectors(direction,right).normalize(),step=150/2048;
 for(const x of [-4096,-2795,0,2048,90000])for(let i=0;i<20;i++) {
  const p=new THREE.Vector3(x+i*.005,62.5,94+i*.002),snapped=snapShadowTarget(p,light.shadow);
  for(const axis of [right,up]) {const cell=snapped.dot(axis)/step;assert.ok(Math.abs(cell-Math.round(cell))<1e-7);assert.ok(Math.abs(snapped.dot(axis)-p.dot(axis))<=step/2+1e-8);}
  // The render origin may move by a chunk; it must not change the world alignment.
  const local=snapped.clone().sub(new THREE.Vector3(2048,0,0));assert.ok(local.clone().add(new THREE.Vector3(2048,0,0)).distanceTo(snapped)<1e-8);
 }
});


test('forty citizens fit each batch and raycasts track moved and folded props',()=>{
 const surfaces=createPixelPalette(),world=new THREE.Group();
 const batch=createPeopleBatch({surfaces,idOf:actor=>actor.id});world.add(batch.root);
 const actors=Array.from({length:40},(_,id)=>{
  const person=makeBlockPerson({isNpc:true,surfaces,variant:1,appearance:{style:1,outerwear:1,bag:1,nightGlow:true}});
  person.root.position.x=id*4;
  person.pose({umbrellaOpen:true,handGlow:true});
  world.add(person.root);return {...person,id,parts:parts(person.root)};
 });
 world.updateMatrixWorld(true);batch.update(actors);batch.setGlowIntensity(.35);
 const glow=batch.root.getObjectByName('people-glow');
 assert.equal(glow.count,40);
 assert.equal(glow.material.color.r,.35);
 assert.ok(glow.material.isMeshBasicMaterial&&glow.material.fog&&glow.material.toneMapped);
 assert.ok(!glow.castShadow&&!glow.receiveShadow&&!glow.material.transparent);
 assert.equal(glow.geometry.attributes.instancePartSize,undefined);
 assert.equal(glow.instanceColor.count,40);
 for(const surface of batch.evidence().batches)assert.ok(surface.count<=surface.capacity);
 const ray=new THREE.Raycaster(new THREE.Vector3(.4,3,1),new THREE.Vector3(0,0,-1),.01,3);
 ray.ray.origin.y=actors[0].root.getObjectByName('umbrella-canopy').getWorldPosition(new THREE.Vector3()).y;
 assert.ok(batch.rayHits(ray).some(h=>h.ownerId===0));
 actors[0].root.position.set(-8,0,0);
 world.updateMatrixWorld(true);batch.update(actors);ray.ray.origin.x-=8;
 assert.ok(batch.rayHits(ray).some(h=>h.ownerId===0));
 actors[0].pose({mode:'camera'});
 world.updateMatrixWorld(true);batch.update(actors);
 assert.equal(batch.rayHits(ray).length,0);
 batch.update([]);
 assert.equal(batch.rayHits(ray).length,0);
 assert.equal(glow.visible,false);
 actors[0].pose({umbrellaOpen:true,handGlow:true});
 world.updateMatrixWorld(true);batch.update(actors.slice(0,1));
 assert.ok(batch.rayHits(ray).every(h=>h.ownerId===0));
 assert.ok(batch.rayHits(ray).length>0);
 batch.dispose();surfaces.dispose();
});

test('paving retains metre-scale joints with bounded contrast and linear minification', t=>{
 const palette=createPixelPalette();
 t.after(()=>palette.dispose());
 const paving=palette.texture('paving');
 assert.equal(paving.userData.repeatMetres,8);
 assert.equal(paving.minFilter,THREE.LinearMipmapLinearFilter);
 assert.equal(paving.magFilter,THREE.LinearFilter);
 const {size,data}=surfacePixels('paving');
 const red=(x,y)=>data[(y*size+x)*4];
 assert.ok(red(0,4)<red(8,4));
 assert.ok(red(8,0)<red(8,4));
 assert.ok(red(10,8)<red(10,12));
 assert.ok(red(8,12)<red(0,12));
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  assert.ok(Math.abs(red(x,y)-red((x+1)%size,y))<=12);
  assert.ok(Math.abs(red(x,y)-red(x,(y+1)%size))<=12);
 }
});

test('natural ground has clean base colour and only broad world variation', t=>{
 const palette=createPixelPalette({pixelArt:true});t.after(()=>palette.dispose());
 for(const kind of ['sand','earth','asphalt','grass']){
  const base=surfacePixels(kind).data,map=palette.texture(kind);
  assert.ok(base.every((v,i)=>v===base[i%4]));
  assert.equal(map.magFilter,THREE.NearestFilter);
  assert.equal(map.minFilter,THREE.LinearMipmapLinearFilter);
  const {data,width,height}=map.image,green=(x,y)=>data[(y*width+x)*4+1];
  let minGreen=255,maxGreen=0;
  for(let i=1;i<data.length;i+=4){if(data[i]<minGreen)minGreen=data[i];if(data[i]>maxGreen)maxGreen=data[i];}
  assert.ok(maxGreen-minGreen>=3);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
   assert.ok(Math.abs(green(x,y)-green((x+1)%width,y))<=1);
   assert.ok(Math.abs(green(x,y)-green(x,(y+1)%height))<=1);
  }
 }
});

test('manifest ground photos are optional and switching an existing texture keeps its UV scale', async t=>{
 const palette=createPixelPalette(), grass=palette.texture('grass'), requests=[];
 t.after(()=>palette.dispose());
 const manifest={schemaVersion:1,atlas:{path:'/atlas',rolesMaskPath:'/roles',columns:1,rows:1,tileSize:1},facades:[],surfaces:[
  {slotKey:'surfaces/grass',path:'/grass',repeatMetres:8,usage:'opt-in'},
  {slotKey:'surfaces/leaf',path:'/leaf',repeatMetres:4,usage:'disabled'},
 ]};
 const options={fetcher:async path=>{requests.push(path);return {ok:true,json:async()=>manifest,blob:async()=>path};},
  decodeImage:async path=>{const size=path==='/grass'?128:1;return {data:new Uint8Array(size*size*4),width:size,height:size};}};
 assert.equal((await palette.loadExternalTextures(options)).loaded,1);
 assert.deepEqual(requests,['/data/texture-manifest.json','/atlas','/roles']);
 assert.equal((await palette.loadExternalTextures({...options,externalGround:true})).loaded,2);
 assert.ok(requests.includes('/grass'));assert.ok(!requests.includes('/leaf'));
 assert.equal(palette.texture('grass'),grass);
 assert.equal(grass.image.width,128);assert.equal(grass.userData.repeatMetres,8);assert.equal(grass.repeat.x,1);
});

test('R3 yard 与 gravel 去除高频哈希颗粒并在默认模式拦截外部噪点覆盖', async t=>{
 const palette=createPixelPalette();
 t.after(()=>palette.dispose());
 for(const kind of ['yard','gravel']){
  const {size,data}=surfacePixels(kind),red=(x,y)=>data[(y*size+x)*4];
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
   assert.ok(Math.abs(red(x,y)-red((x+1)%size,y))<=2,`${kind} horizontal jump at ${x},${y}`);
   assert.ok(Math.abs(red(x,y)-red(x,(y+1)%size))<=2,`${kind} vertical jump at ${x},${y}`);
  }
 }
 const manifest={schemaVersion:1,atlas:{path:'/atlas',rolesMaskPath:'/roles',columns:1,rows:1,tileSize:1},facades:[],surfaces:[
  {slotKey:'surfaces/yard',path:'/yard',repeatMetres:8},
  {slotKey:'surfaces/gravel',path:'/gravel',repeatMetres:4},
 ]};
 const noisy=size=>{const data=new Uint8Array(size*size*4);for(let i=0;i<size*size;i++){const v=(i%2)?220:60;data[i*4]=v;data[i*4+1]=v;data[i*4+2]=v;data[i*4+3]=255;}return {data,width:size,height:size};};
 const options={fetcher:async()=>({ok:true,json:async()=>manifest,blob:async()=>'ok'}),decodeImage:async(_,path)=>path==='/roles'?{data:new Uint8Array([0,0,0,255]),width:1,height:1}:noisy(path==='/yard'?128:path==='/gravel'?64:1)};
 await palette.loadExternalTextures(options);
 assert.deepEqual(palette.getPixels('yard').data,surfacePixels('yard').data);
 assert.deepEqual(palette.getPixels('gravel').data,surfacePixels('gravel').data);
 await palette.loadExternalTextures({...options,externalGround:true});
 assert.notDeepEqual(palette.getPixels('yard').data,surfacePixels('yard').data);
});

test('WP-G4-P2 R3 街区主导地表饱和度温和抬升且零毒绿溢出',()=>{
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
 const paving=stats(surfacePixels('paving').data),yard=stats(surfacePixels('yard').data),asphalt=stats(surfacePixels('asphalt').data);
 assert.ok(paving.meanSat>=.26&&paving.meanSat<=.30,`paving meanSat ${paving.meanSat}`);
 assert.ok(yard.meanSat>=.20&&yard.meanSat<=.32,`yard meanSat ${yard.meanSat}`);
 assert.ok(asphalt.meanSat>=.22&&asphalt.meanSat<=.32,`asphalt meanSat ${asphalt.meanSat}`);
 for(const s of [paving,yard,asphalt])assert.equal(s.overGreenRatio,0);
});
