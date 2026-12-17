import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Frustum,Matrix4,Raycaster,Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createWorld} from '../src/world.mjs';
import {createSourceModelKit} from '../src/source-model-sites.mjs';
import {createModelLibrary} from '../src/model-assets.mjs';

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
 const result={calls:0,triangles:0,woodCalls:0,woodTriangles:0};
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
  const triangles=mesh.isMesh?draws.reduce((n,vertices)=>n+Math.floor(vertices/3)*count,0):0;
  result.calls+=draws.length;
  result.triangles+=triangles;
  if(/^environment-(leaf|bark)$/.test(mesh.name)){
   result.woodCalls+=draws.length;
   result.woodTriangles+=triangles;
  }
 });
 return result;
}

test('Yuelu Academy keeps original wood queries and reduces main and shadow submissions',async t=>{
 const {options,manifest,records}=fixture(t);
 let scene,camera,activeWorld;
 t.after(()=>activeWorld?.dispose());
 const config={...options,pois:records,manifest:{...manifest,cacheLimit:30},
  rendererFactory:()=>({...rendererFactory(),render(s,c){scene=s;camera=c;},
   info:{render:{}},getContext:()=>({getParameter:()=>null,getExtension:()=>null})})};
 function measure(world){
  world.render();
  scene.updateMatrixWorld();
  camera.updateMatrixWorld();
  assert.equal(world.getState().activeChunks,30);
  const main=new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
  const sun=scene.children.find(object=>object.isDirectionalLight&&object.castShadow);
  return {main:countPass(scene,camera,main),shadow:countPass(scene,camera,sun.shadow.getFrustum(),true),frustum:main};
 }
 async function prepare(world){
  world.setCameraMode('first');
  await settle(world);
  for(const [pose,centre] of [[river],[island,{x:-4608,z:3584}],[academy,{x:-6656,z:1536}]]){
   if(centre)await world.restore(centre);
   assert.ok(await world.restore(pose));
   await settle(world);
  }
 }
 async function behavior(world){
  const probes=[academy,{...academy,x:academy.x-1},{...academy,z:academy.z+2}];
  const woodRay=new Raycaster(camera.position,camera.getWorldDirection(new Vector3()),0,120);
  const woodHits=()=>woodRay.intersectObject(scene,true).filter(hit=>/^environment-(leaf|bark)$/.test(hit.object.name))
   .map(hit=>[hit.distance,hit.object.userData.instanceOwners[hit.instanceId]]);
  const framingHits=woodHits();
  const trunk=scene.getObjectsByProperty('name','environment-bark').find(mesh=>
   mesh.userData.instanceOwners?.[0]?.startsWith('cover:-7_1:'));
  assert.ok(trunk);
  const matrix=new Matrix4();
  trunk.getMatrixAt(0,matrix);
  const centre=new Vector3().setFromMatrixPosition(matrix).applyMatrix4(trunk.matrixWorld);
  woodRay.set(centre.add(new Vector3(2,0,0)),new Vector3(-1,0,0));
  woodRay.far=4;
  const trunkHits=woodHits();
  assert.ok(trunkHits.some(([,owner])=>owner===trunk.userData.instanceOwners[0]));
  const first=world.getPhotoSubjects();
  world.setCameraMode('third');
  const third=world.getPhotoSubjects();
  const {cameraPose,furniture}=world.getSceneEvidence();
  world.setCameraMode('first');
  const interactions=[];
  for(const id of ['academy-axis:axis-tour','aiwan-pavilion:entry-route']){
   const route=world.getWalkConnectionEvidence().records.find(r=>r.id===id);
   assert.ok(route,id);
   const point=route.points[0];
   assert.ok(await world.restore(point),id);
   const result=world.interact();
   assert.ok(result.placeCandidate,id);
   interactions.push([route.id,result.placeCandidate]);
  }
  return {framingHits,trunkHits,first,third,cameraPose,furniture,interactions,probes:probes.map(p=>[
   world.traceWalk(academy,p,{body:true}),world.getWalkingSurfaceAt(p),world.getStandingSupport(p)])};
 }
 const legacy=activeWorld=await createWorld({...config,woodPassBatching:false});
 await prepare(legacy);
 const before=measure(legacy);
 const oldBehavior=await behavior(legacy);
 legacy.dispose();
 scene=null;
 camera=null;
 const world=activeWorld=await createWorld(config);
 await prepare(world);
 const after=measure(world);
 t.diagnostic(JSON.stringify({before:{main:before.main,shadow:before.shadow},after:{main:after.main,shadow:after.shadow}}));
 assert.ok(after.main.calls<=513&&after.main.calls<=before.main.calls*.8);
 assert.ok(after.main.triangles<before.main.triangles*.92);
 assert.ok(after.main.woodCalls<before.main.woodCalls&&after.shadow.woodCalls<before.shadow.woodCalls);
 const versions=[];
 scene.traverseVisible(mesh=>{if(mesh.userData.woodPass==='main')versions.push([mesh,mesh.instanceMatrix.version]);});
 assert.ok(versions.some(([,version])=>version>0));
 assert.deepEqual(countPass(scene,camera,after.frustum),after.main);
 for(const [mesh,version] of versions)assert.equal(mesh.instanceMatrix.version,version);
 assert.deepEqual(await behavior(world),oldBehavior);
 world.dispose();
 activeWorld=scene=camera=null;
});

test('ten academy chunk reloads release each pass once and keep the depth box shared',async t=>{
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
 let scene,camera;
 const world=await createWorld({...options,environmentObjects,publicAreas,pois:records,manifest:{...manifest,chunks,start:academy,cacheLimit:9},
  rendererFactory:()=>({...rendererFactory(),render(s,c){scene=s;camera=c;}})});
 t.after(world.dispose);
 world.setTimeMode('day');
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
  camera.updateMatrixWorld();
  const passes=[];
  scene.traverse(mesh=>{
   if(mesh.userData.woodPass&&mesh.parent.children.some(source=>
    source.userData.instanceOwners?.some(id=>id.startsWith('cover:-7_1:'))))passes.push(mesh);
  });
  assert.ok(passes.some(mesh=>mesh.userData.woodPass==='main')&&passes.some(mesh=>mesh.userData.woodPass==='shadow'));
  const main=new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
  const sun=scene.children.find(object=>object.isDirectionalLight&&object.castShadow);
  const counts=[countPass(scene,camera,main),countPass(scene,camera,sun.shadow.getFrustum(),true)]
   .map(({woodCalls,woodTriangles})=>[woodCalls,woodTriangles]);
  stable??=counts;
  assert.deepEqual(counts,stable);
  const owned=new Map();
  for(const mesh of passes){
   watch(mesh,owned);
   watch(mesh.geometry,mesh.userData.sharedGeometry?shared:owned);
   watch(mesh.material,shared);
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
 assert.ok([...shared.values()].every(n=>n===1));
});
