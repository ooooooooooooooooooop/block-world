import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import * as THREE from 'three';
import {createCityContext,loadCityPack} from '../src/city-context.mjs';
import {createCityClouds,MIN_CLOUD_BOTTOM_ALTITUDE} from '../src/city-clouds.mjs';
import {createEnvironmentKit} from '../src/environment-objects.mjs';
import {createRiverBoatSystem} from '../src/river-boats.mjs';
import {createTrafficSystem} from '../src/traffic-system.mjs';
import {prepareRoadSection} from '../src/road-sections.mjs';
import {streetLifePlacement} from '../src/street-life.mjs';
import {createSourceModelKit} from '../src/source-model-sites.mjs';
import {createWorld,disposeTree,sampleBaseTerrain} from '../src/world.mjs';
import {
 createStreetCornerBatches,demoStreetCorners,fittedStreetCorners,STREET_CORNER_ASSETS,
} from '../src/street-furniture.mjs';

const read=path=>JSON.parse(readFileSync(new URL('../'+path,import.meta.url),'utf8'));
const sharedCatalog=read('shared-assets/catalog.json');
const packs=await Promise.all(['changsha','_template'].map(city=>
 loadCityPack(fileURLToPath(new URL('../cities/'+city,import.meta.url)))));
const [changsha,demo]=packs.map(pack=>createCityContext({...pack,sharedCatalog}));

test('all five procedural models inherit one checked content hash and support local livery',()=>{
 assert.equal(STREET_CORNER_ASSETS.length,5);
 for(const id of STREET_CORNER_ASSETS){
  const shared=sharedCatalog.assets.find(asset=>asset.id===id);
  assert.match(shared.sha256,/^[0-9a-f]{64}$/);
  for(const context of [changsha,demo]){
   const actual=context.resolveAsset(id);
   assert.equal(actual.sha256,shared.sha256);
   assert.deepEqual(actual.content,shared.content);
   assert.deepEqual(actual.palette??actual.content.defaultPalette,
    packs.find(pack=>pack.cityManifest.id===context.id).cityOverrides.assets[id]?.palette??shared.content.defaultPalette);
  }
 }
 for(const shape of ['striped-awning','parked-scooter-display']){
  const id='street/'+shape;
  assert.notDeepEqual(changsha.resolveAsset(id).palette,demo.resolveAsset(id).palette);
 }
 const placements=demoStreetCorners(demo);
 assert.deepEqual(placements.map(({shape})=>'street/'+shape),STREET_CORNER_ASSETS);
 const store=demo.world.shops[0].position;
 assert.ok(placements.every(({x,z})=>Math.hypot(x-store[0],z-store[2])<3));
});

test('Changsha uses fitted public pavement and keeps each assembly inside its original scenery footprint',()=>{
 const manifest=read('data/world-manifest.json');
 const areas=read('data/public-areas.json').chunks;
 const kinds=new Set(),matrix=new THREE.Matrix4(),point=new THREE.Vector3();
 const anchorIds=['wuyi-tea','wuyi-dock','taiping-noodles','dufu-bench'];
 for(const spot of read('data/street-life.json').spots.filter(spot=>anchorIds.includes(spot.id))){
  const {chunkSize}=manifest,key=Math.floor(spot.x/chunkSize)+'_'+Math.floor(spot.z/chunkSize);
  const data=read(manifest.chunks[key]),publicAreas=areas[key]??[];
  const entry={originX:data.ix*chunkSize,originZ:data.iz*chunkSize,terrain:data.terrain};
  const roads=data.roads.filter(road=>!publicAreas.some(area=>area.id===road.id)).map(road=>prepareRoadSection({
   ...road,points:road.points.map(([x,y,z])=>({x,y,z})),groundConforming:road.elevationMode==='ground',
  },entry));
  const site={roads,areas:publicAreas,water:data.water,heightAt:(x,z)=>sampleBaseTerrain(entry,x,z)};
  const fit=footprint=>streetLifePlacement(footprint,site);
  const y=fit(spot);
  assert.ok(Number.isFinite(y),spot.id);
  const props=fittedStreetCorners(changsha,[{spot,y}],fit);
  assert.ok(props.length,spot.id);
  const root=new THREE.Group(),batch=createStreetCornerBatches(root,changsha);
  batch.mount(entry,props);
  batch.sync({cameraWorld:{x:spot.x,y,z:spot.z},quality:'high'});
  const c=Math.cos(spot.yaw),s=Math.sin(spot.yaw);
  for(const mesh of root.children)for(let i=0;i<mesh.count;i++){
   mesh.getMatrixAt(i,matrix);
   for(const dx of [-.5,.5])for(const dz of [-.5,.5]){
    point.set(dx,0,dz).applyMatrix4(matrix);
    const x=point.x-spot.x,z=point.z-spot.z;
    assert.ok(Math.abs(c*x-s*z)<=spot.width/2+.001,spot.id+' width');
    assert.ok(Math.abs(s*x+c*z)<=spot.depth/2+.001,spot.id+' depth');
   }
  }
  for(const prop of props){
   assert.equal(prop.estimated,true);
   assert.equal(prop.surface,spot.surface);
   assert.equal(prop.anchorId,spot.id);
   kinds.add('street/'+prop.shape);
  }
  batch.dispose();
 }
 assert.deepEqual([...kinds].sort(),[...STREET_CORNER_ASSETS].sort());
});

function allocation(root){
 const arrays=new Set();
 let drawCalls=0;
 root.traverse(mesh=>{
  if(!mesh.isMesh)return;
  drawCalls+=Array.isArray(mesh.material)?mesh.geometry.groups.length:1;
  for(const attribute of [...Object.values(mesh.geometry.attributes),mesh.geometry.index,mesh.instanceMatrix,mesh.instanceColor]){
   if(attribute)arrays.add(attribute.array??attribute.data.array);
  }
 });
 return {drawCalls,bytes:[...arrays].reduce((sum,array)=>sum+array.byteLength,0)};
}

test('both platforms and all qualities stay inside the additional draw-call and resident-buffer budgets',t=>{
 // Pre-wave allocation with the same systems initialized and all passes counted.
 const baseline={drawCalls:10,bytes:412808};
 const root=new THREE.Group();
 const clouds=createCityClouds(root);
 const traffic=createTrafficSystem({worldRoot:root});
 const boats=createRiverBoatSystem({worldRoot:root,routePlan:{routes:[]}});
 const corner=createStreetCornerBatches(root,demo);
 try{
  corner.mount(demo,demoStreetCorners(demo));
  corner.setGlow(1);
  for(const [index,quality] of ['low','medium','high'].entries()){
   traffic.setQuality(quality);
   boats.setQuality(quality);
   const [x,y,z]=demo.world.shops[0].position;
   corner.sync({cameraWorld:{x,y,z},quality});
   const actual=allocation(root);
   const draws=actual.drawCalls-baseline.drawCalls,bytes=actual.bytes-baseline.bytes;
   assert.equal(root.children.filter(mesh=>mesh.name.startsWith('shared-corner')&&mesh.visible).length,2);
   assert.ok(draws<=Math.min([2,4,6][index],[2,3,4][index]));
   assert.ok(bytes<=(index+1)*2**20);
   t.diagnostic(quality+': +'+draws+' primary draws, +'+bytes+' resident geometry and instance-buffer bytes');
  }
 }finally{
  corner.dispose();clouds.dispose();traffic.dispose();boats.dispose();
 }
 assert.equal(root.children.length,0);
});

test('street batches keep LOD hysteresis and recycle geometry, material and instance buffers on chunk turnover',()=>{
 const root=new THREE.Group(),kit=createStreetCornerBatches(root,demo);
 const placements=demoStreetCorners(demo);
 const window=placements.find(({shape})=>shape==='warm-storefront-window');
 const shade=root.getObjectByName('shared-corner-windows');
 const resources=new Set(root.children.flatMap(mesh=>[mesh,mesh.geometry,mesh.material]));
 const released=new Map([...resources].map(item=>[item,0]));
 for(const item of resources)item.addEventListener('dispose',()=>released.set(item,released.get(item)+1));
 const sync=distance=>kit.sync({cameraWorld:{...window,y:window.y+distance}});
 for(let i=0;i<12;i++){
  const owner={};
  kit.mount(owner,placements);
  sync(34);
  assert.equal(shade.count,6);
  sync(37);
  assert.equal(shade.count,6);
  sync(41);
  assert.equal(shade.count,3);
  sync(103);
  assert.equal(shade.count,3);
  sync(109);
  assert.equal(shade.count,0);
  sync(103);
  assert.equal(shade.count,0);
  sync(99);
  assert.equal(shade.count,3);
  kit.release(owner);
  assert.equal(shade.count,0);
  assert.ok(root.children.every(mesh=>mesh.count===0&&!mesh.visible));
  assert.ok([...released.values()].every(count=>count===0));
 }
 kit.setGlow(1);
 assert.ok(shade.material.emissiveIntensity>.8);
 kit.dispose();
 kit.dispose();
 assert.equal(root.children.length,0);
 assert.ok([...released.values()].every(count=>count===1));
});

test('clouds keep a single shadow-free draw and the upgrades introduce no local lights or external frame loop',()=>{
 const root=new THREE.Group(),clouds=createCityClouds(root);
 try{
  const mesh=clouds.mesh,matrix=new THREE.Matrix4(),tint=new THREE.Color();
  const tones=new Set();
  for(let i=0;i<mesh.count;i++){
   mesh.getColorAt(i,tint);tones.add(tint.getHex());
   mesh.getMatrixAt(i,matrix);
   assert.ok(matrix.elements[13]-matrix.elements[5]/2>=MIN_CLOUD_BOTTOM_ALTITUDE-.001);
  }
  assert.ok(tones.size>=3);
  assert.equal(mesh.castShadow,false);
  assert.equal(mesh.receiveShadow,false);
  const hues=['day','sunset','night'].map(mode=>{clouds.setTime(mode);return mesh.material.color.getHex();});
  assert.equal(new Set(hues).size,3);
 }finally{clouds.dispose();}
 for(const module of ['city-clouds','environment-objects','street-furniture','traffic-system','river-boats','world']){
  const source=readFileSync(new URL('../src/'+module+'.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(source,/new\s+(?:THREE\.)?PointLight\b|\brequestAnimationFrame\s*\(/,module);
 }
});

test('the existing tree batches render brighter canopy tops without another material',()=>{
 const kit=createEnvironmentKit({materialFor:()=>new THREE.MeshLambertMaterial()});
 const entry={originX:0,originZ:0,group:new THREE.Group()};
 try{
  kit.build(entry,[{kind:'tree',id:'test-tree',x:4,y:0,z:8}]);
  const parts=entry.group.children[0].children;
  assert.deepEqual(parts.map(mesh=>mesh.name).sort(),['environment-bark','environment-leaf']);
  const leaf=parts.find(mesh=>mesh.name==='environment-leaf');
  const matrix=new THREE.Matrix4(),color=new THREE.Color(),samples=[];
  for(let i=0;i<leaf.count;i++){
   leaf.getMatrixAt(i,matrix);leaf.getColorAt(i,color);
   samples.push({height:matrix.elements[13],brightness:color.g});
  }
  samples.sort((a,b)=>a.height-b.height);
  assert.ok(samples.at(-1).brightness>samples[0].brightness);
 }finally{disposeTree(entry.group);kit.dispose();}
});

test('the production world loads the catalog at startup and removes both street batches at disposal',async t=>{
 const {buildingExteriors,...map}=read('data/world-manifest.json');
 const keys=['-3_-1','-3_0'],publicAreas=read('data/public-areas.json');
 const areaChunks=Object.fromEntries(keys.filter(key=>publicAreas.chunks[key]).map(key=>[key,publicAreas.chunks[key]]));
 const environmentObjects=read('data/environment-objects.json');
 environmentObjects.activeChunkKeys=keys;
 environmentObjects.objects=environmentObjects.objects.filter(row=>keys.includes(row.chunkKey));
 environmentObjects.byChunk=Object.fromEntries(Object.entries(environmentObjects.byChunk).filter(([owner])=>keys.includes(owner)));
 for(const kind of ['tree','bench','lamp','guidepost'])
  environmentObjects.counts[kind]=environmentObjects.objects.filter(row=>row.kind===kind).length;
 const drawing=new Proxy({}, {get:()=>()=>({addColorStop(){}})});
 const previousDocument=globalThis.document;
 globalThis.document={createElement:()=>({getContext:()=>drawing})};
 t.after(()=>{globalThis.document=previousDocument;});
 let scene;
 const notices=[];
 const world=await createWorld({
  manifest:{...map,chunks:Object.fromEntries(keys.map(key=>[key,read(map.chunks[key])]))},
  buildingSourceSha256:publicAreas.sourceSha256,
  environmentObjects,
  publicAreas:{...publicAreas,chunks:areaChunks,areaIds:[...new Set(Object.values(areaChunks).flat().map(area=>area.id))]},
  streetLifeCatalog:read('data/street-life.json'),
  onNotice:(message,details)=>notices.push({message,details}),
  canvas:{style:{},ownerDocument:{defaultView:{innerWidth:800,innerHeight:600}},width:800,height:600},
  sourceModelFactory:options=>createSourceModelKit({...options,
   loadModels:async()=>({catalog:{models:[],sites:[]},dispose(){}})}),
  rendererFactory:()=>({
   shadowMap:{},xr:{enabled:false},capabilities:{getMaxAnisotropy:()=>1},
   state:{buffers:{depth:{getReversed:()=>false}}},getRenderTarget:()=>null,
   getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,getClearColor:color=>color.setHex(0),
   info:{render:{calls:0,triangles:0}},getContext:()=>({getParameter:()=>null,getExtension:()=>null}),
   render(root){scene=root;},setRenderTarget(){},clearDepth(){},setPixelRatio(){},setSize(){},dispose(){},
  }),
 });
 t.after(world.dispose);
 assert.equal(await world.restore({x:-2776,z:-30}),true,JSON.stringify(notices));
 world.setTimeOfDay(22);
 world.render();
 assert.ok(world.getStreetLifeSpots().some(spot=>spot.id==='wuyi-tea'),JSON.stringify(notices));
 const window=scene.getObjectByName('shared-corner-windows');
 assert.ok(window.isInstancedMesh&&window.visible&&window.count>0);
 assert.ok(window.material.emissiveIntensity>.8);
 const structure=scene.getObjectByName('shared-corner-structure');
 assert.ok(structure.isInstancedMesh&&structure.count>window.count);
 world.dispose();
 assert.equal(window.parent,null);
 assert.equal(structure.parent,null);
});
