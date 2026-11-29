import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Frustum,Matrix4,Group} from 'three';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createWorld,disposeTree,mergeStaticMeshes,sampleBaseTerrain,sampleTerrain} from '../src/world.mjs';
import {createSourceModelKit} from '../src/source-model-sites.mjs';
import {createModelLibrary} from '../src/model-assets.mjs';
import {PHOTO_LOOKOUTS} from '../src/city-experience.mjs';
import {batchScenicStaticMeshes} from '../src/scenic-static-batches.mjs';
import {createHeritageKit} from '../src/heritage-kit.mjs';
import {createSiteGrading,heritageGradingFields} from '../src/site-grading.mjs';

const file = path => new URL('../'+path.replace(/^\//,''),import.meta.url);
const read = path => JSON.parse(readFileSync(file(path)));
const rendererFactory = () => ({
  shadowMap:{},xr:{enabled:false},capabilities:{getMaxAnisotropy:()=>1},
  state:{buffers:{depth:{getReversed:()=>false}}},getRenderTarget:()=>null,
  getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,getClearColor:color=>color.setHex(0),
  render(){},setRenderTarget(){},clearDepth(){},setPixelRatio(){},setSize(){},dispose(){},
});

function fixture(t){
  const gradient={addColorStop(){}};
  const drawing=new Proxy({measureText:text=>({width:text.length*10})},{get:(object,key)=>object[key]??(()=>gradient)});
  const {fetch,document}=globalThis;
  globalThis.fetch=async path=>new Response(readFileSync(file(String(path))));
  globalThis.document={createElement:()=>({getContext:()=>drawing})};
  t.after(()=>{
    globalThis.fetch=fetch;
    if(document)globalThis.document=document;else delete globalThis.document;
  });
  const canvas={style:{},ownerDocument:{defaultView:{innerWidth:1280,innerHeight:800}},width:1280,height:800};
  const sourceModelFactory=options=>createSourceModelKit({...options,loadModels:({catalogUrl,anisotropy})=>
    createModelLibrary(read(catalogUrl),{anisotropy,load:url=>{
      const data=readFileSync(file(url));
      return new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'');
    }})});
  const manifest=read('data/world-manifest.json');
  const records=read('data/pois.json').records;
  const options={canvas,sourceModelFactory,
    buildingHeightEvidence:read('data/building-height-evidence.json'),
    buildingSourceSha256:read('data/building-assets.json').sourceSha256,
    buildingExteriorCatalog:read('data/building-exteriors.json'),
    publicAreas:read('data/public-areas.json'),environmentObjects:read('data/environment-objects.json')};
  return {options,manifest,records};
}

const academy={x:-6274.48557673422,y:64.81880789518728,z:1797.5799156788391,yaw:-1.4701272626871487,pitch:-.02};
const river={x:-3578.444140009243,y:35.30777519356171,z:1283.013313766504,yaw:-1.5631514403903015,pitch:.12};
const island={x:-4389.072081900995,y:36.28107361777328,z:3278.1199213485365,yaw:-.5584693497122569,pitch:-.02};

async function settle(world){
 for(let i=0;i<200&&world.getState().loading;i++){
  await new Promise(resolve=>setImmediate(resolve));
  world.pumpStreaming();
 }
 assert.equal(world.getState().loading,false);
}

function countPass(scene,view,frustum,shadow=false){
 let calls=0;
 scene.traverseVisible(mesh=>{
  if(!(mesh.isMesh||mesh.isLine||mesh.isSprite||mesh.isPoints)||!view.layers.test(mesh.layers)||
   (shadow&&!mesh.castShadow)||mesh.frustumCulled&&!mesh.intersectsFrustum(frustum))return;
  const count=mesh.isInstancedMesh?mesh.count:1;
  if(!count)return;
  const geometry=mesh.geometry;
  const length=geometry.index?.count??geometry.attributes.position.count;
  const groups=Array.isArray(mesh.material)?geometry.groups.filter(group=>mesh.material[group.materialIndex]?.visible):
   mesh.material.visible?[{start:0,count:length}]:[];
  const {start,count:rangeCount}=geometry.drawRange;
  const draws=groups.map(group=>Math.min(group.start+group.count,start+rangeCount,length)-Math.max(group.start,start)).filter(n=>n>0);
  calls+=draws.length;
 });
 return calls;
}

const sites=[
 ['academy',academy,{x:-6656,z:1536}],
 ['wuyi',{x:-2868,z:120,yaw:2.5788552532,pitch:.1231323392}],
 ['dufu',river],
 ['orange',island,{x:-4608,z:3584}],
 ['yanghu',{x:-7278.21,z:8075,yaw:0,pitch:.35}],
];

function withinAcademy(mesh){
 for(let group=mesh.parent;group;group=group.parent)if(group.position.x===-7168&&group.position.z===1024)return true;
 return false;
}

function lightSignature(scene){
 const weights=new Map();
 let lights=0;
 scene.traverse(object=>{
  if(object.isPointLight)lights++;
  if(!object.isMesh||object.userData.scenicStaticSource)return;
  const {geometry,material}=object,channel=geometry.attributes.heritageLightWeight;
  if(!channel)return;
  const groups=Array.isArray(material)?geometry.groups:[{start:0,count:geometry.index?.count??channel.count}];
  for(const {start,count,materialIndex} of groups){
   const m=Array.isArray(material)?material[materialIndex]:material;
   if(!m.visible)continue;
   const role=m.userData.heritageLighting?.role??'unlit';
   for(let i=start;i<start+count;i++){
    const weight=channel.getX(geometry.index?geometry.index.getX(i):i);
    if(role==='unlit')assert.equal(weight,0);
    const key=JSON.stringify([m.name,role,m.emissive?.getHex(),m.emissiveIntensity,weight]);
    weights.set(key,(weights.get(key)??0)+1);
   }
  }
 });
 return {lights,weights:[...weights].sort()};
}

async function sampleViewpoints(scenicStaticBatching){
 const cleanup=[];
 const {options,manifest,records}=fixture({after:fn=>cleanup.push(fn)});
 let scene,camera,world;
 const config={...options,pois:records,manifest:{...manifest,cacheLimit:30},
  rendererFactory:()=>({...rendererFactory(),render(s,c){scene=s;camera=c;},
   info:{render:{}},getContext:()=>({getParameter:()=>null,getExtension:()=>null})})};
 function measure(){
  world.render();
  scene.updateMatrixWorld();
  camera.updateMatrixWorld();
  const main=new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
  const sun=scene.children.find(object=>object.isDirectionalLight&&object.castShadow);
  return [countPass(scene,camera,main),countPass(scene,camera,sun.shadow.getFrustum(),true)];
 }
 try{
  world=await createWorld({...config,scenicStaticBatching});
  world.setCameraMode('first');
  await settle(world);
  const passes={},behavior={};
  const ordered=[sites[2],sites[3],sites[0],sites[1],sites[4]];
  for(const [id,pose,centre] of ordered){
   if(centre)await world.restore(centre);
   assert.ok(await world.restore(pose),id);
   await settle(world);
   world.setTime('day');
   passes[id]=measure();
   const day=lightSignature(scene);
   world.setTime('night');
   measure();
   const night=lightSignature(scene);
   assert.equal(night.lights,day.lights,id);
   world.setTime('day');
   const first=world.getPhotoSubjects();
   if(id==='yanghu')assert.ok(first.some(subject=>subject.objectId==='osm:way/1014491356'),id);
   world.setCameraMode('third');
   const third=world.getPhotoSubjects();
   const cameraPose=camera.position.toArray();
   world.setCameraMode('first');
   const {x,y,z,activeChunks}=world.getState();
   const player={x,y,z};
   const nearby={x:player.x-1,y:player.y,z:player.z+2};
   if(id==='academy')assert.equal(activeChunks,30);
   behavior[id]={day,night,cameraPose,first,third,
    movement:[world.traceWalk(player,nearby,{body:true}),world.getStandingSupport(player),world.getWalkingSurfaceAt(nearby)]};
  }
  behavior.lookouts=[];
  const poses=[sites[1][1],{x:-2537.33625,z:254.67625,yaw:Math.PI,pitch:.55},
   {x:-3302.765689355654,z:136.8773735260055,yaw:Math.PI,pitch:.1651486774},
   {x:-5724.337,z:8693.462,yaw:Math.PI,pitch:.1086612158},
   {x:-5457.12412703474,z:8577.11512703474,yaw:-Math.PI*3/4,pitch:.1265921273}];
  for(const [i,goal] of PHOTO_LOOKOUTS.entries()){
   assert.ok(await world.restore(poses[i]),goal.id);
   await settle(world);
   const subjects=world.getPhotoSubjects();
   assert.ok(goal.objectIds.every(id=>subjects.some(subject=>subject.objectId===id)),goal.id);
   behavior.lookouts.push([goal.id,subjects]);
  }
  behavior.guides=[];
  assert.ok(await world.restore(academy));
  await settle(world);
  for(const id of ['academy-axis:axis-tour','aiwan-pavilion:entry-route']){
   const route=world.getWalkConnectionEvidence().records.find(r=>r.id===id);
   assert.ok(route,id);
   assert.ok(await world.restore(route.points[0]),id);
   const candidate=world.interact().placeCandidate;
   assert.ok(candidate,id);
   behavior.guides.push([id,candidate]);
  }
  return {passes,behavior};
 }finally{
  world?.dispose();
  for(const fn of cleanup)fn();
 }
}

const sample=process.argv[2];
if(sample==='scenic-off'||sample==='scenic-on'){
 process.stdout.write(JSON.stringify(await sampleViewpoints(sample==='scenic-on')));
}else{
test('five city viewpoints preserve queries and lighting with fewer academy submissions',async t=>{
 // Each 30-chunk world gets its own heap so A/B cannot retain the previous city.
 const run=async mode=>JSON.parse((await promisify(execFile)(process.execPath,
  [fileURLToPath(import.meta.url),mode],{maxBuffer:2*1024*1024})).stdout);
 const before=await run('scenic-off'),after=await run('scenic-on');
 t.diagnostic(JSON.stringify({before:before.passes,after:after.passes}));
 assert.ok(after.passes.academy[0]<before.passes.academy[0]&&after.passes.academy[1]<before.passes.academy[1]);
 for(const [id] of sites)assert.ok(after.passes[id].every((count,i)=>count<=before.passes[id][i]),id);
 assert.deepEqual(after.behavior,before.behavior);
 for(const id of ['wuyi','yanghu'])assert.ok(after.passes[id][0]<before.passes[id][0],id);
 await t.test('academy reaches 429 DC and a 15% reduction',()=>{
  assert.ok(after.passes.academy[0]<=429&&after.passes.academy[0]<=before.passes.academy[0]*.85);
 });
});

test('source compound batch slots preserve night weights, emissions and draw counts',t=>{
 const kit=createHeritageKit({signs:false});
 t.after(kit.dispose);
 const records=read('data/pois.json').records;
 const cases=[
  ['-3_-4','kaifu-temple'],['-5_-1','isle-gongji'],['-4_-1','isle-jiangshen'],
  ['-8_7','yanghu-egret-tower'],['-6_3','houhu-t-art'],['-11_2','taohualing-north-precinct'],
  ['-4_3','qiatongxue-square'],['-3_0','huangxing-central-square'],['-14_-1','meixi-ocean-park'],
  ['2_9','botanical-tianjiyuan'],['-3_9','hunan-geological-museum'],
 ];
 const draws=root=>{
  let count=0;
  root.traverseVisible(mesh=>{
   if(!mesh.isMesh||mesh.userData.scenicStaticSource)return;
   count+=Array.isArray(mesh.material)
    ?mesh.geometry.groups.filter(group=>mesh.material[group.materialIndex].visible).length:Number(mesh.material.visible);
  });
  return count;
 };
 for(const [key,id] of cases){
  const data=read('data/chunks/'+key+'.json');
  const entry={...data,key,originX:data.ix*1024,originZ:data.iz*1024,group:new Group()};
  kit.prepare(entry,data,records,sampleBaseTerrain);
  entry.siteGrading=createSiteGrading(heritageGradingFields(entry.heritageSites,data),entry,(x,z)=>sampleBaseTerrain(entry,x,z));
  const site=entry.heritageSites.find(s=>s.id===id);
  const {group,gateRoot}=kit.assemble(site,entry,(x,z)=>sampleTerrain(entry,x,z));
  entry.group.add(group);
  if(gateRoot)entry.group.add(gateRoot);
  entry.group.traverse(parent=>{
   if(parent.isGroup)for(const material of new Set(parent.children.filter(mesh=>mesh.isMesh).map(mesh=>mesh.material))){
    mergeStaticMeshes(parent,material,{volumeTriangles:8192});
   }
  });
  try{
   kit.setTime('day');
   const baseDay=lightSignature(entry.group),baseDraws=draws(entry.group);
   kit.setTime('night');
   const baseNight=lightSignature(entry.group);
   batchScenicStaticMeshes(entry.group);
   assert.deepEqual(lightSignature(entry.group),baseNight,id);
   const nightDraws=draws(entry.group);
   kit.setTime('day');
   assert.deepEqual(lightSignature(entry.group),baseDay,id);
   assert.equal(draws(entry.group),nightDraws,id);
   assert.equal(baseNight.lights,0,id);
   assert.ok(nightDraws<=baseDraws,id);
   if(id==='yanghu-egret-tower'){
    assert.ok(baseNight.weights.some(([key])=>JSON.parse(key)[4]>0),id);
    assert.ok(baseNight.weights.some(([key])=>JSON.parse(key)[4]===0),id);
   }
  }finally{disposeTree(entry.group);}
 }
});

test('ten academy chunk reloads release source and batch geometry once',async t=>{
 const {options,manifest,records}=fixture(t);
 // Alternate disjoint neighborhoods to make every reload a real LRU eviction.
 const destinations=[[-2,20],[-19,-5]];
 const keys=['-7_1',...destinations.flatMap(([cx,cz])=>
  [cx-1,cx,cx+1].flatMap(x=>[cz-1,cz,cz+1].map(z=>`${x}_${z}`)))].sort();
 const chunks=Object.fromEntries(keys.map(key=>[key,manifest.chunks[key]]));
 const catalog=options.environmentObjects;
 const objects=catalog.objects.filter(object=>keys.includes(object.chunkKey));
 const byChunk=Object.fromEntries(keys.filter(key=>catalog.byChunk[key]?.length).map(key=>[key,catalog.byChunk[key]]));
 const counts=Object.fromEntries(['tree','bench','lamp','guidepost'].map(kind=>[kind,objects.filter(o=>o.kind===kind).length]));
 const environmentObjects={...catalog,activeChunkKeys:keys,objects,byChunk,counts};
 const areas=options.publicAreas;
 const areaChunks=Object.fromEntries(keys.filter(key=>areas.chunks[key]).map(key=>[key,areas.chunks[key]]));
 const areaIds=[...new Set(Object.values(areaChunks).flatMap(rows=>rows.map(row=>row.id)))];
 const publicAreas={...areas,chunks:areaChunks,areaIds};
 const evictionPoints=destinations.map(([cx,cz])=>read(chunks[`${cx}_${cz}`]).roads.flatMap(road=>road.points)
  .map(([x,,z])=>({x,z})).filter(({x,z})=>Math.floor(x/manifest.chunkSize)===cx&&Math.floor(z/manifest.chunkSize)===cz));
 let scene;
 const world=await createWorld({...options,environmentObjects,publicAreas,pois:records,manifest:{...manifest,chunks,start:academy,cacheLimit:9},
  rendererFactory:()=>({...rendererFactory(),render(s){scene=s;}})});
 t.after(world.dispose);
 world.setCameraMode('first');
 const shared=new Map();
 const watch=(target,tracked)=>{
  if(tracked.has(target))return;
  tracked.set(target,0);
  target.addEventListener('dispose',()=>tracked.set(target,tracked.get(target)+1));
 };
 let stable;
 const evictionPoses=[];
 for(let cycle=0;cycle<10;cycle++){
  assert.ok(await world.restore(academy));
  await settle(world);
  world.render();
  scene.updateMatrixWorld();
  const passes=[];
  scene.traverse(mesh=>{
   if((mesh.userData.scenicStaticBatch||mesh.userData.scenicStaticSource)&&withinAcademy(mesh))passes.push(mesh);
  });
  assert.ok(passes.some(mesh=>mesh.userData.scenicStaticBatch)&&passes.some(mesh=>mesh.userData.scenicStaticSource));
  const counts=[passes.length,passes.filter(mesh=>mesh.userData.scenicStaticBatch).length];
  stable??=counts;
  assert.deepEqual(counts,stable);
  const owned=new Map();
  for(const mesh of passes){
   watch(mesh.geometry,owned);
   for(const m of [mesh.material].flat()){
    if(m.userData.worldShared)watch(m,shared);else watch(m,owned);
    for(const texture of [m.map,m.emissiveMap,m.roughnessMap,m.bumpMap])if(texture?.userData.worldShared||texture?.userData.sharedSurface)watch(texture,shared);
   }
  }
  const destination=cycle%destinations.length;
  if(!evictionPoses[destination]){
   for(const point of evictionPoints[destination]){
    if(await world.restore(point)){evictionPoses[destination]=point;break;}
   }
   assert.ok(evictionPoses[destination]);
  }else assert.ok(await world.restore(evictionPoses[destination]));
  await settle(world);
  assert.ok(!world.getVisibleSurfaceEvidence().some(entry=>entry.owner==='-7_1'),`cycle ${cycle+1}`);
  assert.ok([...owned.values()].every(n=>n===1));
  assert.ok([...shared.values()].every(n=>n===0));
 }
 world.dispose();
 assert.ok(shared.size>0);
 assert.ok([...shared.values()].every(n=>n===1));
 t.diagnostic(JSON.stringify({cycles:10,sources:stable[0]-stable[1],batches:stable[1],shared:shared.size}));
});
}
