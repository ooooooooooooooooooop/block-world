import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Box3,Frustum,Matrix4,Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createWorld} from '../src/world.mjs';
import {isWuyiInteriorLoaded,loadWuyiInteriorData} from '../src/wuyi.mjs';
import {createSourceModelKit} from '../src/source-model-sites.mjs';
import {createModelLibrary} from '../src/model-assets.mjs';

const file = path => new URL('../'+path.replace(/^\//,''),import.meta.url);
const read = path => JSON.parse(readFileSync(file(path)));

function isWuyiFacadeReliefMesh(mesh){
  if(!mesh?.isMesh)return false;
  if(mesh.name==='facade-relief-instances')return true;
  return Boolean(mesh.userData?.facadeRelief)&&!mesh.isInstancedMesh;
}

function createFixture(t){
  const gradient={addColorStop(){}};
  const drawing=new Proxy({
    measureText:text=>({width:text.length*10}),
    getImageData:(x,y,w,h)=>({data:new Uint8ClampedArray(Math.max(1,w|0)*Math.max(1,h|0)*4)}),
  },{get:(object,key)=>object[key]??(()=>gradient)});
  const {fetch,document}=globalThis;
  globalThis.fetch=async path=>new Response(readFileSync(file(String(path))));
  globalThis.document={createElement:()=>({width:64,height:64,getContext:()=>drawing})};
  t.after(()=>{
    globalThis.fetch=fetch;
    if(document)globalThis.document=document;else delete globalThis.document;
  });
  const canvas={style:{},ownerDocument:{defaultView:{innerWidth:1920,innerHeight:1080}},width:1920,height:1080};
  const sourceModelFactory=options=>createSourceModelKit({...options,loadModels:({catalogUrl,anisotropy})=>
    createModelLibrary(read(catalogUrl),{anisotropy,load:url=>{
      const data=readFileSync(file(url));
      return new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'');
    }})});
  const manifest=read('data/world-manifest.json');
  const records=read('data/pois.json').records;
  let scene, camera;
  const config={
    canvas,sourceModelFactory,pois:records,manifest:{...manifest,cacheLimit:9},
    buildingHeightEvidence:read('data/building-height-evidence.json'),
    buildingSourceSha256:read('data/building-assets.json').sourceSha256,
    buildingExteriorCatalog:read('data/building-exteriors.json'),
    publicAreas:read('data/public-areas.json'),
    environmentObjects:read('data/environment-objects.json'),
    rendererFactory:()=>({
      shadowMap:{},xr:{enabled:false},capabilities:{getMaxAnisotropy:()=>1},
      state:{buffers:{depth:{getReversed:()=>false}}},getRenderTarget:()=>null,
      getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,getClearColor:color=>color.setHex(0),
      render(s,c){scene=s;camera=c;},setRenderTarget(){},clearDepth(){},setPixelRatio(){},setSize(){},dispose(){},
      info:{render:{}},getContext:()=>({getParameter:()=>null,getExtension:()=>null}),
    }),
  };
  async function settle(world){
    for(let i=0;i<100&&world.getState().loading;i++){
      await new Promise(resolve=>setImmediate(resolve));
      world.pumpStreaming();
    }
    assert.equal(world.getState().loading,false);
    assert.equal(world.getState().activeChunks,9);
    await loadWuyiInteriorData();
    // Flush microtasks/callbacks from loadWuyiInteriorData().then(...)
    for(let i=0;i<10;i++)await new Promise(resolve=>setImmediate(resolve));
  }
  function measure(world){
    world.render();
    const ifs=scene.getObjectByName('wuyi-building-527545435');
    assert.ok(ifs,'IFS podium building must be mounted');
    const tower1=scene.getObjectByName('wuyi-building-527545453');
    const tower2=scene.getObjectByName('wuyi-building-527545451');
    const view=camera.clone();
    view.lookAt(new Box3().setFromObject(ifs).getCenter(new Vector3()));
    view.updateMatrixWorld();
    scene.updateMatrixWorld();
    const frustum=new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(view.projectionMatrix,view.matrixWorldInverse));
    let calls=0, capCalls=0, pointLights=0, ifsMeshes=0;
    const reliefGroups=[], reliefBars=[], reliefGeometries=new Set();
    scene.traverseVisible(mesh=>{
      if(mesh.isPointLight)pointLights++;
      if((mesh.isMesh||mesh.isLine)&&view.layers.test(mesh.layers)&&(!mesh.frustumCulled||frustum.intersectsObject(mesh))){
        const count=Array.isArray(mesh.material)?mesh.geometry.groups.filter(g=>mesh.material[g.materialIndex]?.visible).length:Number(mesh.material.visible);
        calls+=count;
        if(mesh.name==='cap-crown'||mesh.name==='cap-brim')capCalls+=count;
      }
      if(isWuyiFacadeReliefMesh(mesh)){
        reliefGeometries.add(mesh.geometry);
        (mesh.isInstancedMesh?reliefGroups:reliefBars).push(mesh);
      }
    });
    ifs.traverse(o=>{if(o.isMesh)ifsMeshes++;});
    return {
      calls,capCalls,pointLights,ifsMeshes,
      reliefBars:reliefBars.length,
      reliefGroups:reliefGroups.length,
      reliefGeometries:reliefGeometries.size,
      interiorLoaded:ifs.userData.interiorLoaded,
      tower1Loaded:tower1?.userData.interiorLoaded??null,
      tower2Loaded:tower2?.userData.interiorLoaded??null,
    };
  }
  return {config,settle,measure};
}

test('Wuyi cold-start and warm-start both instance relief bars and stay within <= 1174 main-pass calls',async t=>{
  assert.equal(isWuyiInteriorLoaded(),false,'cold-start test must begin with unloaded interior cache');
  const {config,settle,measure}=createFixture(t);

  // 1. Cold start: first createWorld triggers async loadWuyiInteriorData().then(...)
  const coldWorld=await createWorld(config);
  t.after(coldWorld.dispose);
  coldWorld.setTimeMode('day');
  await settle(coldWorld);
  const cold=measure(coldWorld);
  assert.equal(cold.interiorLoaded,true,'cold-start IFS podium interior should finish loading');
  assert.equal(cold.tower1Loaded,true,'cold-start IFS T1 interior should finish loading');
  assert.equal(cold.tower2Loaded,true,'cold-start IFS T2 interior should finish loading');
  assert.equal(cold.reliefBars,0,`cold-start uninstanced reliefBars=${cold.reliefBars} expected 0`);
  assert.equal(cold.reliefGroups,3,`cold-start reliefGroups=${cold.reliefGroups} expected 3`);
  assert.equal(cold.reliefGeometries,1,`cold-start reliefGeometries=${cold.reliefGeometries} expected 1`);
  assert.ok(cold.calls<=1174,`cold-start Wuyi main-pass calls ${cold.calls} exceed 1174`);
  assert.ok(cold.ifsMeshes<=1200,`cold-start ifsMeshes ${cold.ifsMeshes} exceed 1200`);
  assert.equal(cold.pointLights,0,'no PointLights allowed');
  coldWorld.dispose();

  // 2. Warm start: second createWorld mounts interior synchronously from cache
  assert.equal(isWuyiInteriorLoaded(),true,'warm-start must use cached interior data');
  const warmWorld=await createWorld(config);
  t.after(warmWorld.dispose);
  warmWorld.setTimeMode('day');
  await settle(warmWorld);
  const warm=measure(warmWorld);
  assert.equal(warm.interiorLoaded,true);
  assert.equal(warm.reliefBars,0,`warm-start uninstanced reliefBars=${warm.reliefBars} expected 0`);
  assert.equal(warm.reliefGroups,3,`warm-start reliefGroups=${warm.reliefGroups} expected 3`);
  assert.equal(warm.reliefGeometries,1,`warm-start reliefGeometries=${warm.reliefGeometries} expected 1`);
  assert.ok(warm.calls<=1174,`warm-start Wuyi main-pass calls ${warm.calls} exceed 1174`);
  assert.equal(warm.pointLights,0,'no PointLights allowed');
  warmWorld.dispose();

  t.diagnostic(`cold calls=${cold.calls} (ifsMeshes=${cold.ifsMeshes}, reliefBars=${cold.reliefBars}, reliefGroups=${cold.reliefGroups}) | warm calls=${warm.calls} (ifsMeshes=${warm.ifsMeshes}, reliefBars=${warm.reliefBars}, reliefGroups=${warm.reliefGroups})`);
});
