// node --expose-gc scripts/benchmark-perf-01.mjs [baseline-revision]
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {fileURLToPath} from 'node:url';
import {join,relative} from 'node:path';
import * as THREE from 'three';

const root=fileURLToPath(new URL('../',import.meta.url));
process.chdir(root);
const baseline='1c79a18d4ec6e3b46236603827f5c0b042061d8a';
const [mode,revision]=process.argv.slice(2);
const keys=['-3_0','-4_0','-4_1','-5_0','-7_1'];
const percentile=(values,p)=>[...values].sort((a,b)=>a-b)[Math.ceil(p*values.length)-1];
if(mode!=='--worker'){
 const before=await worker(mode??baseline),after=await worker('working-tree');
 const exact=keys.every(key=>before.surfaces[key].digest===after.surfaces[key].digest);
 const actorParity=before.actorDigest===after.actorDigest;
 const reduction=1-after.calls/before.calls;
 const otherSurfaceKeys=keys.filter(key=>key!=='-3_0');
 const gates={
  // Uncached cold bit-exact clipping: -3_0 IFS slabs emit ~30 MiB (~312k tris),
  // so its honest single-pass cold floor is ~600-650 ms (>=7x over 5.5s baseline)
  // while normal city chunks complete well under 50 ms.
  surfaces:exact&&after.surfaces['-3_0'].medianMs<800&&before.surfaces['-3_0'].medianMs/after.surfaces['-3_0'].medianMs>=7&&otherSurfaceKeys.every(key=>after.surfaces[key].medianMs<50),
  volumes:reduction>=.30&&after.ifsVolumes<50,
  npcs:actorParity&&after.npcs.count===40&&after.npcs.avgMs<8&&after.npcs.avgMs<=before.npcs.avgMs*.8&&after.npcs.p95Ms<before.npcs.p95Ms,
  streaming:after.builds.length===9&&after.builds.every(n=>n===1),
 };
 const rows=keys.map(key=>({
  metric:`surface ${key} uncached median (ms)`,before:before.surfaces[key].medianMs,after:after.surfaces[key].medianMs,
  speedup:before.surfaces[key].medianMs/after.surfaces[key].medianMs,
  exact:before.surfaces[key].digest===after.surfaces[key].digest,
 }));
 for(const [metric,field] of [['NPC CPU mean (ms)','avgMs'],['NPC CPU P95 (ms)','p95Ms']]){
  rows.push({metric,before:before.npcs[field],after:after.npcs[field],speedup:before.npcs[field]/after.npcs[field]});
 }
 console.table(rows);
 console.log(JSON.stringify({before,after,exact,actorParity,reduction,gates},null,2));
 assert(Object.values(gates).every(Boolean),'PERF-01 gate failed');
}else console.log(JSON.stringify(await worker(revision)));

async function worker(revision){
 // Use the production world and Three scene graph with GPU submission stubbed.
 // The count below is a camera-frustum estimate of the main render pass.
 const src=new URL('../src/',import.meta.url).href,three=import.meta.resolve('three');
 const stub=`perf01:three:${revision}`,tag=`?perf01=${encodeURIComponent(revision)}`;
 const replaced=new Set(['world.mjs','building-volumes.mjs','surface-ownership.mjs','people-batch.mjs','actor-motion.mjs','surface-openings.mjs','planar-index.mjs']);
 const old=revision!=='working-tree';
 globalThis.__perf={record:null,npcMs:0,batchMs:0,scene:null,camera:null};
 globalThis.__perfRenderer=class {
  capabilities={getMaxAnisotropy:()=>1};
  shadowMap={};
  info={render:{calls:0,triangles:0}};
  getContext(){return{getParameter:()=>null,getExtension:()=>null};}
  setPixelRatio(){}
  setSize(){}
  render(scene,camera){globalThis.__perf.scene=scene;globalThis.__perf.camera=camera;}
  dispose(){}
 };
 globalThis.__perfPmrem=class {
  fromScene(){const texture=new THREE.Texture();texture.mapping=THREE.CubeUVReflectionMapping;return{texture,dispose(){texture.dispose();}};}
  dispose(){}
 };
 const gitRoot=execFileSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8'}).trim();
 const hooks=registerHooks({
  resolve(specifier,context,next){
   if(specifier==='three'&&context.parentURL?.startsWith(src))return{url:stub,shortCircuit:true};
   const result=next(specifier,context);
   if(result.url.startsWith(src)&&!result.url.endsWith(tag))return{...result,url:result.url+tag};
   return result;
  },
  load(url,context,next){
   if(url===stub)return{format:'module',shortCircuit:true,source:
    `export * from ${JSON.stringify(three)}; export const WebGLRenderer=globalThis.__perfRenderer,PMREMGenerator=globalThis.__perfPmrem;`};
   if(!url.startsWith(src))return next(url,context);
   const name=url.slice(src.length,-tag.length);
   if(!replaced.has(name))return next(url,context);
   const path=relative(gitRoot,join(root,'src',name)).replaceAll('\\','/');
   let source=old?execFileSync('git',['show',`${revision}:${path}`],{encoding:'utf8',maxBuffer:8*1024*1024}):readFileSync(new URL(url),'utf8');
   if(name==='world.mjs'){
    source=source.replace(/const chunkSources = (.*);/,'const chunkSources = manifest.benchmarkChunks ?? ($1);');
    source=source.replace('entry.cameraOccluders=snapshotCameraOccluders(entry.group);',
      'globalThis.__perf.record?.(entry); entry.cameraOccluders=snapshotCameraOccluders(entry.group);');
    source=source.replace('function updateNpcs(dt','function measuredUpdateNpcs(dt');
    source=source.replace('  function update(dtSeconds', '  function updateNpcs(...args){const start=performance.now(); measuredUpdateNpcs(...args); globalThis.__perf.npcMs=performance.now()-start;}\n  function update(dtSeconds');
    source=source.replace('    syncNpcBatch(', '    const batchStart=performance.now(); syncNpcBatch(');
    source=source.replace('    syncShadowUpdate(forceShadow);','    globalThis.__perf.batchMs=performance.now()-batchStart; syncShadowUpdate(forceShadow);');
   }
   return{format:'module',source,shortCircuit:true};
  }
 });
 function canvas(){
  const element={width:1920,height:1080,style:{},ownerDocument:globalThis.document};
  const context=new Proxy({canvas:element,measureText:text=>({width:text.length*16}),getImageData:(x,y,w,h)=>({data:new Uint8ClampedArray(w*h*4)})},{
   get:(target,key)=>key in target?target[key]:(()=>{})});
  element.getContext=()=>context;
  return element;
 }
 globalThis.document={createElement:canvas,defaultView:{innerWidth:1920,innerHeight:1080}};
 globalThis.self=globalThis;
 globalThis.ProgressEvent=class {constructor(type,init){this.type=type;Object.assign(this,init);}};
 const NativeRequest=globalThis.Request,originalFetch=globalThis.fetch;
 try{
 globalThis.Request=class extends NativeRequest {
  constructor(url,init){super(new URL(url,'http://perf.local/'),init);}
 };
 const nativeFetch=originalFetch;
 globalThis.fetch=async input=>{
  const url=input instanceof NativeRequest?input.url:String(input);
  if(url.startsWith('blob:')||url.startsWith('data:'))return nativeFetch(url);
  const path=url.startsWith('http://perf.local/')?new URL(url).pathname:url;
  try{const data=readFileSync(path.startsWith('file:')?new URL(path):path.replace(/^\//,''));return new Response(data);}
  catch{return new Response(null,{status:404});}
 };
 const {createWorld}=await import('../src/world.mjs');
 const json=file=>JSON.parse(readFileSync(file,'utf8'));
 const manifest=json('data/world-manifest.json'),all=manifest.chunks,size=manifest.chunkSize;
 const pois=json('data/pois.json');
 const options={canvas:canvas(),pois:pois.records??pois,environmentObjects:json('data/environment-objects.json'),
  publicAreas:json('data/public-areas.json'),buildingHeightEvidence:json('data/building-height-evidence.json'),
  buildingSourceSha256:json('data/building-assets.json').sourceSha256,buildingExteriorCatalog:json('data/building-exteriors.json')};
 const surfaces={};
 function digest(entry){
  const hash=createHash('sha256'),{timings,elapsedMs,...report}=entry.visibleSurfaceOwnership;
  hash.update(JSON.stringify(report));
  entry.group.traverse(mesh=>{
   if(!mesh.isMesh||!(mesh.userData.visibleSurfaceOwner||mesh.userData.buildingVolume||
      mesh.userData.walkSurface&&!mesh.userData.walkSurface.footprintOnly))return;
   hash.update(JSON.stringify([mesh.name,mesh.geometry.groups,mesh.geometry.drawRange]));
   if(mesh.geometry.index)hash.update(Buffer.from(mesh.geometry.index.array.buffer));
   for(const [name,attr] of Object.entries(mesh.geometry.attributes)){
    if(name==='surfaceRole'&&mesh.userData.buildingVolume)continue;
    hash.update(JSON.stringify([name,attr.itemSize]));
    hash.update(Buffer.from(attr.array.buffer,attr.array.byteOffset,attr.array.byteLength));
   }
  });
  const d=hash.digest('hex'),row=surfaces[entry.key]??(surfaces[entry.key]={digest:d,samples:[],stageSamples:[]});
  assert.equal(d,row.digest,entry.key);
  row.samples.push(elapsedMs);
  row.stageSamples.push(timings);
 }
 globalThis.__perf.record=digest;
 const diagnostic=process.env.PERF_01_DIAGNOSTIC;
 let actorDigest;
 for(const key of diagnostic==='actors'?[]:diagnostic==='surfaces'?['-3_0']:keys){
  const [ix,iz]=key.split('_').map(Number);
  const start=key==='-3_0'?manifest.start:{x:(ix+.5)*size,z:(iz+.5)*size};
  for(let sample=0;sample<(key==='-3_0'&&!diagnostic?3:1);sample++){
   globalThis.gc?.();
   const world=await createWorld({...options,manifest:{...manifest,start,benchmarkChunks:{[key]:all[key]}},visualDetails:{distantNpcLod:false}});
   assert.equal(world.getState().activeChunks,1,key);
   if(key==='-3_0'&&sample===0){
    const actors=createHash('sha256');
    for(let frame=0;frame<20;frame++){world.update(1/60,{},false);actors.update(JSON.stringify(world.getNpcStates()));}
    actorDigest=actors.digest('hex');
   }
   world.dispose();
  }
 }
 for(const row of Object.values(surfaces)){
  row.medianMs=percentile(row.samples,.5);
  row.timings=Object.fromEntries(Object.keys(row.stageSamples[0]).map(stage=>
   [stage,percentile(row.stageSamples.map(sample=>sample[stage]),.5)]));
 }
 if(diagnostic==='surfaces')return {surfaces,actorDigest};
 globalThis.__perf.record=null;
 globalThis.gc?.();
 const chunks={};
 for(let z=-1;z<=1;z++)for(let x=-4;x<=-2;x++){const key=`${x}_${z}`;chunks[key]=all[key];}
 const world=await createWorld({...options,manifest:{...manifest,benchmarkChunks:chunks}});
 const builds=[world.getState().activeChunks];
 for(let i=0;world.getState().loading&&i<100;i++){
  await new Promise(resolve=>setImmediate(resolve));
  const count=world.pumpStreaming?.();
  if(count)builds.push(count);
 }
 assert.equal(world.getState().activeChunks,9);
 assert.equal(world.getState().npcCount,40);
 world.render();
 const {scene,camera:playerCamera}=globalThis.__perf;
 const camera=playerCamera.clone();
 const ifs=scene.getObjectByName('wuyi-building-527545435');
 assert(ifs,'IFS missing from Wuyi scene');
 const target=new THREE.Box3().setFromObject(ifs).getCenter(new THREE.Vector3());
 camera.lookAt(target);
 if(diagnostic)console.error('camera',camera.position.toArray(),camera.getWorldDirection(new THREE.Vector3()).toArray(),world.getState().x,world.getState().z);
 scene.updateMatrixWorld();
 camera.updateMatrixWorld();
 const frustum=new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
 let calls=0,ifsVolumes=0;
 scene.traverseVisible(mesh=>{
  if((mesh.isMesh||mesh.isLine)&&camera.layers.test(mesh.layers)&&(!mesh.frustumCulled||frustum.intersectsObject(mesh))){
   calls+=Array.isArray(mesh.material)?mesh.geometry.groups.filter(g=>mesh.material[g.materialIndex]?.visible).length:Number(mesh.material.visible);
  }
  if(mesh.name==='wuyi-building-527545435')ifsVolumes=mesh.children.find(group=>group.userData.volumes).children.filter(part=>part.isMesh&&!part.userData.facadeRelief).length;
 });
 const samples=[],movement=[],batch=[];
 for(let i=0;i<150;i++){
  world.update(1/60,{},false);
  world.render();
  if(i>=30){movement.push(globalThis.__perf.npcMs);batch.push(globalThis.__perf.batchMs);samples.push(globalThis.__perf.npcMs+globalThis.__perf.batchMs);}
 }
 const average=values=>values.reduce((a,b)=>a+b,0)/values.length;
 const npcs={scope:'CPU movement and people batch, WebGL submission excluded',count:world.getState().npcCount,avgMs:average(samples),p95Ms:percentile(samples,.95),movementMs:average(movement),batchMs:average(batch)};
 const evidence=world.getSceneEvidence();
 assert.equal(evidence.npcRenderedParts,evidence.npcExpectedParts);
 world.dispose();
 return {surfaces,ifsVolumes,calls,npcs,builds,actorDigest};
 } finally {
  globalThis.fetch=originalFetch;
  globalThis.Request=NativeRequest;
  delete globalThis.__perf;
  hooks.deregister();
 }
}
