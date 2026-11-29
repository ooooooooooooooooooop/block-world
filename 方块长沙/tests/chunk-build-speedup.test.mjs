import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createSurfaceOpenings} from '../src/surface-openings.mjs';
import {createSourceModelKit} from '../src/source-model-sites.mjs';
import {createModelLibrary} from '../src/model-assets.mjs';

const file=path=>new URL('../'+path.replace(/^\//,''),import.meta.url);
const read=path=>JSON.parse(readFileSync(file(path)));
const bytes=attribute=>Buffer.from(attribute.array.buffer,attribute.array.byteOffset,attribute.array.byteLength);

test('opening grid preserves order, boundary epsilon, packed channels and explicit selections',()=>{
  const openings=createSurfaceOpenings([
    {id:'east',polygon:[[12,0],[38,0],[38,24],[12,24]],layers:['ground']},
    {id:'west',polygon:[[-20,-20],[24,-20],[24,3],[5,3],[5,10],[-20,10]],layers:['ground']},
    {id:'island',polygon:[[25,-20],[55,-20],[55,20],[25,20]],holes:[[[35,-6],[45,-6],[45,6],[35,6]]],layers:['ground'],minY:1,maxY:5},
  ]);
  const fast=openings.compileCut(),slow=openings.compileCut({useOpeningGrid:false});
  for(let x=-60;x<=60;x+=3)for(let z=-40;z<=40;z+=5){
    const triangle=[[x,0,z,0],[x+16,2,z+9,1],[x-8,6,z+20,.5]];
    assert.deepEqual(fast.cutPolygon(triangle),slow.cutPolygon(triangle));
  }
  const edge=[[12-1e-10,0,0,0],[12+1e-10,2,28,1],[50,0,0,.5]];
  assert.deepEqual(fast.cutPolygon(edge),slow.cutPolygon(edge));
  const ids=['island','west','east','west'];
  assert.deepEqual(fast.cutPolygon(edge,{ids}),slow.cutPolygon(edge,{ids}));
  assert.throws(()=>fast.cutPolygon(edge,{ids:['absent']}),/Unknown compiled clipping region/);
});

function renderDigest(group){
  const hash=createHash('sha256');
  const add=value=>hash.update(JSON.stringify(value));
  group.traverse(mesh=>{
    add([mesh.type,mesh.name,mesh.children.length,mesh.visible,mesh.matrix.elements]);
    if(!mesh.geometry)return;
    const g=mesh.geometry;
    g.computeBoundingBox();
    add([Array.isArray(mesh.material)?mesh.material.map(m=>m.name):mesh.material.name,
      mesh.castShadow,mesh.receiveShadow,mesh.layers.mask,mesh.renderOrder,mesh.frustumCulled,
      g.boundingBox.min.toArray(),g.boundingBox.max.toArray(),mesh.count,g.groups,g.drawRange,g.userData.renderCell]);
    for(const [name,attr]of Object.entries({...g.attributes,...(g.index?{index:g.index}:{}),...(mesh.instanceMatrix?{instanceMatrix:mesh.instanceMatrix}:{})})){
      const {array,offset,stride}=attr.isInterleavedBufferAttribute?{array:attr.data.array,offset:attr.offset,stride:attr.data.stride}:attr;
      add([name,attr.itemSize,attr.count,attr.normalized,array.constructor.name,offset,stride]);
      hash.update(bytes({array}));
    }
  });
  return hash.digest('hex');
}

function instrumentWorld(t){
  const world=file('src/world.mjs').href,surfaces=file('src/city-surfaces.mjs').href;
  const replace=(source,needle,replacement)=>{
    assert.ok(source.includes(needle),needle);
    return source.replace(needle,replacement);
  };
  const probe={build:new Map(),cut:0,batch:0,cutGeometry:null};
  globalThis.__chunkBuildSpeedupProbe=probe;
  const hooks=registerHooks({load(url,context,next){
    if(url!==world&&url!==surfaces)return next(url,context);
    let source=readFileSync(new URL(url),'utf8').replaceAll('\r\n','\n');
    const p='globalThis.__chunkBuildSpeedupProbe';
    if(url===world){
      source=replace(source,'function commitChunk(key,data){','function commitChunk(key,data){const buildStart=performance.now();');
      source=replace(source,'evictChunks(key);\n    return entry;',`evictChunks(key);\n    ${p}?.build.set(key,performance.now()-buildStart);return entry;`);
      source=replace(source,'return { update, render, resize, pumpStreaming:', 'return { loadChunkKey, update, render, resize, pumpStreaming:');
      source=replace(source,'export function mergeStaticMeshes(', 'function mergeStaticMeshesImpl(');
      source+=`\nexport function mergeStaticMeshes(...args){const start=performance.now();try{return mergeStaticMeshesImpl(...args);}finally{if(${p})${p}.batch+=performance.now()-start;}}`;
    }else{
      source=replace(source,'export function cutGroundGeometry(', 'function cutGroundGeometryImpl(');
      source+=`\nexport function cutGroundGeometry(...args){
        const start=performance.now(),geometry=cutGroundGeometryImpl(...args);
        if(${p}){${p}.cut+=performance.now()-start;${p}.cutGeometry?.(geometry);}return geometry;
      }`;
    }
    return{format:'module',source,shortCircuit:true};
  }});
  t.after(()=>{hooks.deregister();delete globalThis.__chunkBuildSpeedupProbe;});
  return probe;
}

function fixture(t){
  const gradient={addColorStop(){}};
  const drawing=new Proxy({measureText:text=>({width:text.length*10})},{get:(o,key)=>o[key]??(()=>gradient)});
  const {fetch,document}=globalThis;
  globalThis.fetch=async path=>new Response(readFileSync(file(String(path))));
  globalThis.document={createElement:()=>({getContext:()=>drawing})};
  t.after(()=>{
    globalThis.fetch=fetch;
    if(document)globalThis.document=document;else delete globalThis.document;
  });
  const canvas={style:{},ownerDocument:{defaultView:{innerWidth:1920,innerHeight:1080}},width:1920,height:1080};
  const rendererFactory=()=>({
    shadowMap:{},xr:{enabled:false},capabilities:{getMaxAnisotropy:()=>1},
    state:{buffers:{depth:{getReversed:()=>false}}},getRenderTarget:()=>null,
    getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,getClearColor:color=>color.setHex(0),
    render(){},setRenderTarget(){},clearDepth(){},setPixelRatio(){},setSize(){},dispose(){},
  });
  const sourceModelFactory=options=>createSourceModelKit({...options,loadModels:({catalogUrl,anisotropy})=>
    createModelLibrary(read(catalogUrl),{anisotropy,load:url=>{
      const data=readFileSync(file(url));
      return new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'');
    }})});
  return {canvas,rendererFactory,sourceModelFactory,manifest:read('data/world-manifest.json'),
    pois:read('data/pois.json').records,publicAreas:read('data/public-areas.json'),
    environmentObjects:read('data/environment-objects.json'),buildingHeightEvidence:read('data/building-height-evidence.json'),
    buildingSourceSha256:read('data/building-assets.json').sourceSha256,buildingExteriorCatalog:read('data/building-exteriors.json')};
}

test('cold chunks preserve exact geometry, ownership, collision, support and photo subjects',async t=>{
  const probe=instrumentWorld(t),config=fixture(t);
  const {createWorld,mergeStaticMeshes,disposeTree}=await import('../src/world.mjs');
  const batchFixture=fastStaticBatching=>{
    const root=new THREE.Group(),material=new THREE.MeshBasicMaterial(),disposals=[0,0];
    for(let i=0;i<2;i++){
      const box=new THREE.BoxGeometry();
      const geometry=i?box:box.toNonIndexed();
      if(!i)box.dispose();
      geometry.setDrawRange(3,31);
      geometry.addEventListener('dispose',()=>disposals[i]++);
      const mesh=new THREE.Mesh(geometry,material);
      mesh.castShadow=mesh.receiveShadow=true;
      mesh.scale.set(i?-2:2,3,.4);mesh.rotation.set(.3,.6,-.4);
      mesh.position.set(i*200,2,3);root.add(mesh);
    }
    mergeStaticMeshes(root,material,{fastStaticBatching});
    assert.deepEqual(disposals,[1,1]);
    assert.equal(root.children.length,1);
    const digest=renderDigest(root);
    disposeTree(root);
    return digest;
  };
  assert.equal(batchFixture(true),batchFixture(false));
  const measure=async fast=>{
    probe.build.clear();probe.cut=probe.batch=0;
    const cutHash=createHash('sha256');
    let cutVertices=0,cutFaces=0;
    probe.cutGeometry=g=>{
      const position=g.attributes.position;
      cutVertices+=position.count;cutFaces+=g.index.count/3;
      cutHash.update(bytes(position)).update(bytes(g.index));
    };
    const start=performance.now();
    const world=await createWorld({...config,visualDetails:fast?{}:{useOpeningGrid:false,fastStaticBatching:false}});
    try{
      for(let i=0;i<100&&world.getState().loading;i++){
        await new Promise(resolve=>setImmediate(resolve));
        world.pumpStreaming();
      }
      assert.equal(world.getState().loading,false);
      const neighborhoodMs=performance.now()-start;
      const keys=[...probe.build.keys()];
      assert.equal(keys.length,10);
      assert.ok(keys.includes('-3_0'));
      const timings={build:[...probe.build.values()].reduce((a,b)=>a+b,0),cut:probe.cut,batch:probe.batch,neighborhoodMs};
      if(!keys.includes('-4_3'))keys.push('-4_3');
      const chunks={};
      for(const key of keys){
        const entry=await world.loadChunkKey(key,true);
        assert.ok(entry,key);
        const {elapsedMs,timings,...ownership}=entry.visibleSurfaceOwnership;
        chunks[key]={render:renderDigest(entry.group),ownership,colliders:[...entry.furniture],
          support:entry.walkSurfaceIndex.evidence(),buildings:entry.buildings};
      }
      assert.ok(Object.values(chunks).some(chunk=>chunk.colliders.length>0));
      const {x,y,z}=world.getState();
      const supports=[-1,0,1].map(dx=>world.getStandingSupport({x:x+dx,y,z}));
      assert.ok(supports.some(Boolean));
      const subjects=world.getPhotoSubjects().map(subject=>subject.objectId??subject.id);
      assert.ok(subjects.some(Boolean),'photo fixture must see an authored subject');
      return{timings,chunks,supports,subjects,cut:{cutVertices,cutFaces,digest:cutHash.digest('hex')}};
    }finally{probe.cutGeometry=null;world.dispose();}
  };
  const slow=await measure(false),fast=await measure(true);
  t.diagnostic(JSON.stringify({unit:'ms',chunks:10,legacy:slow.timings,accelerated:fast.timings}));
  assert.deepEqual(fast.chunks,slow.chunks);
  assert.deepEqual(fast.supports,slow.supports);
  assert.deepEqual(fast.subjects,slow.subjects);
  assert.deepEqual(fast.cut,slow.cut);
  if(process.env.BLOCK_WORLD_COLD_P95==='1'){
    const samples=[fast.timings.neighborhoodMs];
    for(let i=1;i<5;i++)samples.push((await measure(true)).timings.neighborhoodMs);
    const p95=[...samples].sort((a,b)=>a-b)[Math.ceil(samples.length*.95)-1];
    t.diagnostic(JSON.stringify({neighborhoodSamplesMs:samples,p95Ms:p95}));
    assert.ok(p95<15000,`cold neighborhood P95 ${p95.toFixed(1)} ms`);
  }
  if(process.env.BLOCK_WORLD_ALL_CHUNKS==='1'){
    const world=await createWorld(config);
    try{
      const failures=[],keys=Object.keys(config.manifest.chunks);
      for(const key of keys){
        if(!await world.loadChunkKey(key,true))failures.push(key);
      }
      assert.deepEqual(failures,[]);
      assert.equal(keys.length,515);
      t.diagnostic('city assembly 515/515, 0 failures');
    }finally{world.dispose();}
  }
});

test('10-round chunk reload disposes batched geometries cleanly without cross-round drift',async t=>{
  const config=fixture(t);
  const {createWorld}=await import('../src/world.mjs');
  const world=await createWorld({
    ...config,
    manifest:{...config.manifest,cacheLimit:9},
  });
  const settle=async()=>{
    for(let i=0;i<100&&world.getState().loading;i++){
      await new Promise(resolve=>setImmediate(resolve));
      world.pumpStreaming();
    }
    assert.equal(world.getState().loading,false);
  };
  const collectChunk=async key=>{
    const entry=await world.loadChunkKey(key,true);
    assert.ok(entry,`missing chunk ${key}`);
    const owned=new Set();
    entry.group.traverse(o=>{
      if(!o.geometry||o.userData?.sharedGeometry)return;
      owned.add(o.geometry);
    });
    assert.ok(owned.size>0,`chunk ${key} should own batched geometries`);
    return{digest:renderDigest(entry.group),owned:[...owned]};
  };
  try{
    await settle();
    const start=world.getState();
    let current=await collectChunk('-3_0');
    const baselineDigest=current.digest;
    for(let round=0;round<10;round++){
      const counts=current.owned.map(geometry=>{
        const entry={value:0};
        geometry.addEventListener('dispose',()=>{entry.value++;});
        return entry;
      });
      assert.equal(await world.restore({x:-3910,z:3547}),true);
      await settle();
      assert.ok(counts.every(entry=>entry.value===1),`round ${round+1}: expected every owned geometry disposed once`);
      assert.equal(await world.restore(start),true);
      await settle();
      current=await collectChunk('-3_0');
      assert.equal(current.digest,baselineDigest,`round ${round+1}: reloaded chunk digest drifted`);
    }
    const finalCounts=current.owned.map(geometry=>{
      const entry={value:0};
      geometry.addEventListener('dispose',()=>{entry.value++;});
      return entry;
    });
    world.dispose();
    assert.ok(finalCounts.every(entry=>entry.value===1),'world.dispose must release final chunk geometries once');
  }catch(error){
    world.dispose();
    throw error;
  }
});
