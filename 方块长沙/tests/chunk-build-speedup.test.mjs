import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {fileURLToPath} from 'node:url';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createModelLibrary} from '../src/model-assets.mjs';

const file=path=>new URL('../'+path.replace(/^\//,''),import.meta.url);
const read=path=>JSON.parse(readFileSync(file(path)));
const bytes=attribute=>Buffer.from(attribute.array.buffer,attribute.array.byteOffset,attribute.array.byteLength);

test('render partition preserves median ties, short-copy bytes and leaf order',async()=>{
  const {partitionRenderGeometry}=await import('../src/render-batches.mjs');
  const geometry=new THREE.BufferGeometry();
  const centres=[200,0,100,0,200,100,300,0,300,100,0,200];
  const position=centres.flatMap(x=>[x,0,0,x,1,0,x,0,1]);
  const raw=Uint32Array.from(position,(_,i)=>i%2?0x80000000:0x7f800001+i);
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(position,3));
  geometry.setAttribute('payload',new THREE.BufferAttribute(new Float32Array(raw.buffer),3));
  const slow=partitionRenderGeometry(geometry.clone(),{maxTriangles:2});
  const fast=partitionRenderGeometry(geometry,{maxTriangles:2,fastCopy:true});
  assert.ok(slow.length>1);
  assert.equal(fast.length,slow.length);
  for(const [i,part] of fast.entries()){
    assert.deepEqual(part.userData,slow[i].userData);
    for(const [name,attr] of Object.entries(part.attributes))
      assert.deepEqual(bytes(attr),bytes(slow[i].attributes[name]));
    part.dispose();slow[i].dispose();
  }
});

test('scenic batching preserves indexed channels, exact mounts and query layers',async()=>{
  const {batchScenicStaticMeshes,SCENIC_QUERY_LAYER}=await import('../src/scenic-static-batches.mjs');
  for(const floorSection of [false,true]){
    const root=new THREE.Group(),material=new THREE.MeshBasicMaterial();
    const fixture=(i)=>{
      const g=new THREE.BufferGeometry();
      g.setAttribute('position',new THREE.Float32BufferAttribute([1,2,3,4,5,6,7,8,9],3));
      g.setAttribute('normal',new THREE.Float32BufferAttribute([0,0,1,0,1,0,1,0,0],3));
      g.setAttribute('heritageLightWeight',new THREE.Float32BufferAttribute([.125,.625,1],1));
      g.setAttribute('color',new THREE.BufferAttribute(new Uint8Array([1,2,3,4,5,6,7,8,9]),3,true));
      if(i===0)g.setIndex([0,1,2,2,0,1]);
      g.setDrawRange(i===0?3:0,3);
      const mesh=new THREE.Mesh(g,material);
      mesh.position.x=floorSection?1234.56789012345:i*12;
      mesh.scale.set(2,3,.5);
      mesh.userData.floorSection=floorSection;
      mesh.updateMatrix();
      root.add(mesh);
      return mesh;
    };
    const sources=[fixture(0),fixture(1)];
    batchScenicStaticMeshes(root);
    const batch=root.children[2];
    assert.ok(batch.userData.scenicStaticBatch);
    assert.equal(batch.layers.mask,1);
    assert.ok(sources.every(mesh=>mesh.layers.isEnabled(SCENIC_QUERY_LAYER)&&!mesh.layers.isEnabled(0)));
    assert.deepEqual(batch.matrix.elements,floorSection?sources[0].matrix.elements:new THREE.Matrix4().elements);
    for(const [name,output] of Object.entries(batch.geometry.attributes)){
      const expected=[];
      for(const [i,source] of sources.entries()){
        const a=source.geometry.attributes[name];
        for(const vertex of i===0?[2,0,1]:[0,1,2]){
          const v=new THREE.Vector3();
          if(!floorSection&&name==='position')expected.push(...v.fromBufferAttribute(a,vertex).applyMatrix4(source.matrix));
          else if(!floorSection&&name==='normal')expected.push(...v.fromBufferAttribute(a,vertex).applyMatrix3(new THREE.Matrix3().getNormalMatrix(source.matrix)));
          else expected.push(...a.array.subarray(vertex*a.itemSize,(vertex+1)*a.itemSize));
        }
      }
      assert.deepEqual(bytes(output),bytes({array:new output.array.constructor(expected)}),name);
    }
    root.traverse(mesh=>mesh.geometry?.dispose());material.dispose();
  }
});

test('exterior wall subtraction preserves boundary vertices and interpolated bytes',async()=>{
  const {clipBuildingExterior}=await import('../src/building-exteriors.mjs');
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute([0,0,0,4,0,0,0,4,0],3));
  geometry.setAttribute('normal',new THREE.Float32BufferAttribute([0,0,1,0,0,1,0,0,1],3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute([0,0,1,0,0,1],2));
  const plan={own:{index:0},peers:[{top:2,grounded:true,caps:[],walls:[{a:[0,0],b:[4,0],from:0,to:4,kind:'buried'}]}],
    precision:{version:3,coordinateStepMeters:.01,localFloat32ToleranceMeters:.0001,wallMatchMeters:.02}};
  const evidence=clipBuildingExterior(geometry,{plan,entry:{originX:0,originZ:0},baseElevation:0});
  assert.deepEqual(bytes(geometry.attributes.position),bytes({array:new Float32Array([2,2,0,0,4,0,0,2,0])}));
  assert.deepEqual(bytes(geometry.attributes.uv),bytes({array:new Float32Array([.5,.5,0,1,0,.5])}));
  assert.equal(evidence.areaBefore,8);
  assert.equal(evidence.areaAfter,2);
  geometry.dispose();
});

test('opening grid preserves order, boundary epsilon, packed channels and explicit selections',async()=>{
  const {createSurfaceOpenings}=await import('../src/surface-openings.mjs');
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

function renderDigest(group,staticMeshes){
  const hash=createHash('sha256');
  const add=value=>hash.update(JSON.stringify(value,(_,v)=>typeof v==='number'&&(!Number.isFinite(v)||Object.is(v,-0))
    ?{$number:Object.is(v,-0)?'-0':String(v)}:v));
  const materials=new Map();
  const binding=m=>{
    if(!m)return null;
    if(!materials.has(m))materials.set(m,materials.size);
    return [materials.get(m),m.type,m.name,m.color?.toArray(),m.side,m.vertexColors,m.transparent,m.opacity];
  };
  group.traverse(mesh=>{
    if(staticMeshes&&!staticMeshes.has(mesh))return;
    add([mesh.type,mesh.name,mesh.children.length,mesh.visible,mesh.matrix.elements,
      mesh.isLight?[mesh.color.getHex(),mesh.intensity,mesh.distance,mesh.decay,mesh.castShadow]:null]);
    if(!mesh.geometry)return;
    const g=mesh.geometry;
    if(staticMeshes){
      add([mesh.userData,g.userData,binding(mesh.material),binding(mesh.customDepthMaterial),binding(mesh.customDistanceMaterial)]);
    }else g.computeBoundingBox();
    add([Array.isArray(mesh.material)?mesh.material.map(m=>m.name):mesh.material.name,
      mesh.castShadow,mesh.receiveShadow,mesh.layers.mask,mesh.renderOrder,mesh.frustumCulled,
      g.boundingBox?.min.toArray(),g.boundingBox?.max.toArray(),g.boundingSphere?[g.boundingSphere.center.toArray(),g.boundingSphere.radius]:null,
      mesh.count,g.groups,g.drawRange,g.userData.renderCell]);
    for(const [name,attr]of Object.entries({...g.attributes,...(g.index?{index:g.index}:{}),...(mesh.instanceMatrix?{instanceMatrix:mesh.instanceMatrix}:{})})){
      const {array,offset,stride}=attr.isInterleavedBufferAttribute?{array:attr.data.array,offset:attr.offset,stride:attr.data.stride}:attr;
      add([name,attr.itemSize,attr.count,attr.normalized,array.constructor.name,offset,stride]);
      hash.update(bytes({array}));
    }
  });
  return hash.digest('hex');
}

const batchCompare=process.env.BLOCK_WORLD_BATCH_COMPARE==='1';

function instrumentWorld(t,profile=false,captureStatic=profile){
  const world=file('src/world.mjs').href,surfaces=file('src/city-surfaces.mjs').href;
  const baseline=process.env.BLOCK_WORLD_CPU_BASELINE==='1'
    ?new Map(Object.entries(read(batchCompare?'tests/fixtures/chunk.ebbd1706.json':'tests/fixtures/chunk.98c42a8f.json').modules)
      .map(([path,source])=>[file(path).href,source])):null;
  const replace=(source,needle,replacement)=>{
    assert.ok(source.includes(needle),needle);
    return source.replace(needle,replacement);
  };
  const probe={build:new Map(),cut:0,batch:0,cutGeometry:null};
  if(captureStatic)probe.staticMeshes=new WeakSet();
  const loadedBaseline=new Set();
  if(profile){
    probe.rows=[];
    probe.time=(name,fn)=>{
      const start=performance.now();
      const cpu=(name==='queueCommit'||name==='staticMerge')&&process.threadCpuUsage();
      try{return fn();}finally{
        const row=probe.rows.at(-1);
        row[name]=(row[name]??0)+performance.now()-start;
        if(cpu){
          const {user,system}=process.threadCpuUsage(cpu);
          const key=name==='queueCommit'?'cpuMs':'staticMergeCpuMs';
          row[key]=(row[key]??0)+(user+system)/1000;
        }
      }
    };
  }
  globalThis.__chunkBuildSpeedupProbe=probe;
  const hooks=registerHooks({load(url,context,next){
    if(baseline?.has(url))loadedBaseline.add(url);
    if(url!==world&&url!==surfaces){
      if(baseline?.has(url))return{format:'module',source:baseline.get(url),shortCircuit:true};
      return next(url,context);
    }
    let source=(baseline?.get(url)??readFileSync(new URL(url),'utf8')).replaceAll('\r\n','\n');
    const p='globalThis.__chunkBuildSpeedupProbe';
    if(url===world){
      source=replace(source,'function commitChunk(key,data){','function commitChunk(key,data){const buildStart=performance.now();');
      source=replace(source,'evictChunks(key);\n    return entry;',`evictChunks(key);\n    ${p}?.build.set(key,performance.now()-buildStart);return entry;`);
      const apiNeedle=source.includes('const api={ update, render, resize, pumpStreaming:')
        ?'const api={ update, render, resize, pumpStreaming:'
        :'return { update, render, resize, pumpStreaming:';
      source=replace(source,apiNeedle,`${apiNeedle.replace('update, render, resize, pumpStreaming:','')}loadChunkKey,
        streamingPending:()=>inflight.size,
        photoSubjectIdsForChunk:key=>placeBindings.subjects()
          .filter(subject=>[...subject.roots.values()].some(root=>root.owner===key)).map(subject=>subject.objectId),
        update, render, resize, pumpStreaming:`);
      source=replace(source,'export function mergeStaticMeshes(', 'function mergeStaticMeshesImpl(');
      source+=`\nexport function mergeStaticMeshes(...args){const start=performance.now();try{return mergeStaticMeshesImpl(...args);}finally{if(${p})${p}.batch+=performance.now()-start;}}`;
      if(source.includes('group.add(merged);'))source=replace(source,'group.add(merged);',`group.add(merged);${p}?.staticMeshes?.add(merged);`);
      if(profile){
        const staticMerge=source.split('\n').find(line=>line.includes('for(const material of materials)mergeStaticMeshes(')||
          line.includes('mergeChunkStaticMeshes(entry.group,'));
        assert.ok(staticMerge);
        source=replace(source,staticMerge,`${p}.time('staticMerge',()=>{${staticMerge}});`);
        source=replace(source,"task.state='building';",`task.state='building';${p}.rows.push({key:task.key});`);
        source=replace(source,'finish(task,build(task.key,task.data));',
          `${p}.time('queueCommit',()=>finish(task,${p}.time('commitChunk',()=>build(task.key,task.data))));`);
        const stages={
          makeEntry:'makeEntry(data,ix,iz,key)',
          makeTerrain:'makeTerrain(entry,data);',
          scenicBatch:'batchScenicStaticMeshes(entry.group)',
          spawnNpcs:'spawnNpcs(entry);',
          heritagePrepare:'heritageKit.prepare(entry,data,pois,sampleBaseTerrain)',
          heritageDecorate:'heritageKit.decorate(entry,data,pois,sampleTerrain)',
          wuyiBuilding:'wuyiKit.detailBuilding(building,geometry,y,entry,{sampleGround:(x,z)=>sampleTerrain(entry,x,z)})',
          wuyiDecorate:'wuyiKit.decorate(entry,data,sampleTerrain)',
          environment:'environmentKit.build(entry,[...proxies,...landscape.objects,...mapped,...furnitureSite.objects,...compoundObjects],{heightAt:(x,z)=>sampleTerrain(entry,x,z),woodPassBatching})',
          cityBuilding:'cityBuildingKit.create(building,geometry,y,entry,dimensions,{sampleGround:(x,z)=>sampleTerrain(entry,x,z),exteriorPlan:exteriorResolver.forBuilding(building)})',
          walkIndex:'createWalkSurfaceIndex(entry.group,{fastWalkExtraction:visualDetails.fastWalkExtraction,compactWalkContacts:visualDetails.compactWalkContacts})',
          resolveSurfaces:'resolveVisibleSurfaces(entry.group)',
          registerSources:'registerSceneSources(entry);',
        };
        for(const [name,call] of Object.entries(stages)){
          source=replace(source,call,`${p}.time('${name}',()=>${call.replace(/;$/,'')})${call.endsWith(';')?';':''}`);
        }
      }
    }else{
      source=replace(source,'export function cutGroundGeometry(', 'function cutGroundGeometryImpl(');
      source+=`\nexport function cutGroundGeometry(...args){
        const start=performance.now(),geometry=cutGroundGeometryImpl(...args);
        if(${p}){${p}.cut+=performance.now()-start;${p}.cutGeometry?.(geometry);}return geometry;
      }`;
      if(profile){
        source=replace(source,'export function conformGroundGeometry(', 'function conformGroundGeometryImpl(');
        source+=`\nexport function conformGroundGeometry(...args){
          return ${p}.time('conformGround',()=>conformGroundGeometryImpl(...args));
        }`;
      }
    }
    return{format:'module',source,shortCircuit:true};
  }});
  t.after(()=>{if(baseline)assert.equal(loadedBaseline.size,baseline.size,'all changed modules must load from the baseline');});
  t.after(()=>{hooks.deregister();delete globalThis.__chunkBuildSpeedupProbe;});
  return probe;
}

if(process.env.BLOCK_WORLD_CPU_COMPARE==='1'||batchCompare&&process.env.BLOCK_WORLD_CPU_PROFILE!=='1'){
  test('Wuyi cold-start A/B preserves outputs and reduces neighborhood CPU time',t=>{
    const pairs=[];
    const env={...process.env};
    delete env.NODE_TEST_CONTEXT;
    for(let i=0;i<3;i++){
      const pair=[];
      for(const baseline of i%2?[false,true]:[true,false]){
        const output=execFileSync(process.execPath,['--test','--test-reporter=tap','--test-name-pattern=Wuyi cold-start CPU profile',
          fileURLToPath(import.meta.url)],{
          cwd:file(''),encoding:'utf8',env:{...env,BLOCK_WORLD_CPU_COMPARE:'0',BLOCK_WORLD_CPU_PROFILE:'1',
            BLOCK_WORLD_CPU_BASELINE:baseline?'1':'0',BLOCK_WORLD_CPU_FIDELITY:'1'},
        });
        const [timings,fidelity]=[...output.matchAll(/^# (\{"(?:baseline|digests)".*\})$/gm)].map(match=>JSON.parse(match[1]));
        assert.ok(timings&&fidelity,output);
        const neighborhoodCpuMs=timings.neighborhood.reduce((sum,row)=>sum+row.cpuMs,0);
        const batchCpuMs=timings.neighborhood.reduce((sum,row)=>sum+(row.staticMergeCpuMs??0),0);
        pair[baseline?0:1]={timings,fidelity,neighborhoodCpuMs,batchCpuMs};
      }
      assert.deepEqual(pair[1].fidelity,pair[0].fidelity);
      pairs.push(pair);
      t.diagnostic(JSON.stringify(pair.map(({timings,neighborhoodCpuMs,batchCpuMs})=>({
        batchCpuMs,firstCpuMs:timings.neighborhood[0].cpuMs,neighborhoodCpuMs,firstReadyMs:timings.firstReadyMs,wallMs:timings.wallMs,
      }))));
    }
    const median=values=>values.sort((a,b)=>a-b)[1];
    const saved=median(pairs.map(([before,after])=>before.neighborhoodCpuMs-after.neighborhoodCpuMs));
    const firstReadySaved=median(pairs.map(([before,after])=>before.timings.firstReadyMs-after.timings.firstReadyMs));
    t.diagnostic(JSON.stringify({medianSavedCpuMs:saved,medianFirstReadySavedMs:firstReadySaved}));
    if(batchCompare){
      const batchSaved=median(pairs.map(([before,after])=>before.batchCpuMs-after.batchCpuMs));
      t.diagnostic(JSON.stringify({batchSaved,digests:pairs[0][0].fidelity.digests,batchDigests:pairs[0][0].fidelity.batchDigests}));
      assert.ok(saved>=300,`nine-chunk paired CPU saving ${saved.toFixed(0)} ms fell below 300 ms`);
    }else{
      assert.ok(saved>=1200,`nine-chunk paired CPU saving ${saved.toFixed(0)} ms fell below 1200 ms`);
      assert.ok(firstReadySaved>=0,'first-screen readiness should stay within baseline');
    }
  });
}

if(process.env.BLOCK_WORLD_CPU_PROFILE==='1'){
  test('Wuyi cold-start CPU profile',async t=>{
    const probe=instrumentWorld(t,true),config=fixture(t);
    const {createWorld}=await import('../src/world.mjs');
    const start=performance.now(),cpu=process.cpuUsage();
    const world=await createWorld(config);
    try{
      const firstReadyMs=performance.now()-start;
      for(let i=0;i<100&&world.streamingPending();i++){
        await new Promise(resolve=>setImmediate(resolve));
        world.pumpStreaming();
      }
      const wallMs=performance.now()-start,{user,system}=process.cpuUsage(cpu);
      assert.equal(world.streamingPending(),0);
      const {x,z}=world.getMapPose(),size=config.manifest.chunkSize;
      const cx=Math.floor(x/size),cz=Math.floor(z/size);
      const neighborhood=probe.rows.filter(({key})=>{
        const [ix,iz]=key.split('_').map(Number);
        return Math.abs(ix-cx)<=1&&Math.abs(iz-cz)<=1;
      });
      assert.equal(neighborhood.length,9);
      assert.equal(neighborhood[0],probe.rows[0]);
      t.diagnostic(JSON.stringify({baseline:process.env.BLOCK_WORLD_CPU_BASELINE==='1',firstReadyMs,wallMs,cpuMs:(user+system)/1000,neighborhood,
        dependencies:probe.rows.filter(row=>!neighborhood.includes(row))}));
      if(process.env.BLOCK_WORLD_CPU_FIDELITY==='1'){
        const digests={},batchDigests={};
        for(const {key} of neighborhood){
          const entry=await world.loadChunkKey(key,true);
          if(batchCompare)batchDigests[key]=renderDigest(entry.group,probe.staticMeshes);
          digests[key]=snapshotDigest(chunkSnapshot(world,entry));
        }
        t.diagnostic(JSON.stringify({digests,batchDigests,npcs:world.getNpcStates()}));
      }
    }finally{world.dispose();}
  });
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
  const sourceModelFactory=async options=>{
    const {createSourceModelKit}=await import('../src/source-model-sites.mjs');
    return createSourceModelKit({...options,loadModels:({catalogUrl,anisotropy})=>
      createModelLibrary(read(catalogUrl),{anisotropy,load:url=>{
        const data=readFileSync(file(url));
        return new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'');
      }})});
  };
  return {canvas,rendererFactory,sourceModelFactory,manifest:read('data/world-manifest.json'),
    pois:read('data/pois.json').records,publicAreas:read('data/public-areas.json'),
    environmentObjects:read('data/environment-objects.json'),buildingHeightEvidence:read('data/building-height-evidence.json'),
    buildingSourceSha256:read('data/building-assets.json').sourceSha256,buildingExteriorCatalog:read('data/building-exteriors.json')};
}

const beforeSecondWave={linearBatchRemoval:false,fastWalkExtraction:false,terrainCellBounds:false,fastBuildingWallSpan:false,
  compactWalkContacts:false,terrainSubcellWindow:false};

function chunkSnapshot(world,entry){
  const {elapsedMs,timings,...ownership}=entry.visibleSurfaceOwnership;
  const index=entry.walkSurfaceIndex,support=index.evidence(),bounds=entry.walkBounds;
  const patches=bounds.isEmpty()?[]:index.footprintPatches(
    (bounds.min.x+bounds.max.x)/2,(bounds.min.z+bounds.max.z)/2,
    Math.max(bounds.max.x-bounds.min.x,bounds.max.z-bounds.min.z)/2+1,0,Infinity);
  assert.equal(patches.length,support.triangles+support.groundTriangles,entry.key);
  return{render:renderDigest(entry.group),ownership,colliders:[...entry.furniture],
    bounds:[bounds.min.toArray(),bounds.max.toArray(),entry.worldBounds.min.toArray(),entry.worldBounds.max.toArray()],
    support:{...support,patchDigest:createHash('sha256').update(JSON.stringify(patches)).digest('hex')},
    buildings:entry.buildings,photoSubjectIds:world.photoSubjectIdsForChunk(entry.key)};
}

function snapshotDigest(snapshot){
  // A shared slope-contact list can belong to thousands of colliders.
  const seen=new WeakMap(),hash=createHash('sha256');
  let next=0;
  const reference=(_,value)=>{
    if(value===null||typeof value!=='object')return value;
    if(seen.has(value))return {$ref:seen.get(value)};
    seen.set(value,next++);
    return value;
  };
  for(const [key,value] of Object.entries(snapshot)){
    hash.update(JSON.stringify(key));
    if(Array.isArray(value)){
      hash.update('[');
      for(const row of value)hash.update(JSON.stringify(row,reference)??'null').update(',');
      hash.update(']');
    }else hash.update(JSON.stringify(value,reference));
  }
  return hash.digest('hex');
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
  const mixedBatch=linearBatchRemoval=>{
    const root=new THREE.Group(),material=new THREE.MeshBasicMaterial(),sources=[];
    for(let i=0;i<6;i++){
      const child=i===1||i===4?new THREE.Group():new THREE.Mesh(new THREE.BoxGeometry(),material);
      child.name=String(i);child.castShadow=i>=3;root.add(child);
      if(child.isMesh)sources.push(child);
    }
    mergeStaticMeshes(root,material,{linearBatchRemoval});
    assert.deepEqual(root.children.map(c=>c.name),['1','4','','']);
    assert.ok(sources.every(mesh=>mesh.parent===null));
    assert.ok(root.children.every(child=>child.parent===root));
    const digest=renderDigest(root);
    disposeTree(root);
    return digest;
  };
  assert.equal(mixedBatch(true),mixedBatch(false));
  const measure=async (visualDetails={})=>{
    probe.build.clear();probe.cut=probe.batch=0;
    const cutHash=createHash('sha256');
    let cutVertices=0,cutFaces=0;
    probe.cutGeometry=g=>{
      const position=g.attributes.position;
      cutVertices+=position.count;cutFaces+=g.index.count/3;
      cutHash.update(bytes(position)).update(bytes(g.index));
    };
    const start=performance.now();
    const world=await createWorld({...config,visualDetails});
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
        chunks[key]=chunkSnapshot(world,entry);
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
  const slow=await measure({...beforeSecondWave,useOpeningGrid:false,fastStaticBatching:false});
  const before=await measure(beforeSecondWave),fast=await measure();
  t.diagnostic(JSON.stringify({unit:'ms',chunks:10,legacy:slow.timings,before:before.timings,accelerated:fast.timings}));
  assert.deepEqual(fast.chunks,slow.chunks);
  assert.deepEqual(fast.supports,slow.supports);
  assert.deepEqual(fast.subjects,slow.subjects);
  assert.deepEqual(fast.cut,slow.cut);
  assert.deepEqual({...fast,timings:null},{...before,timings:null});
  if(process.env.BLOCK_WORLD_COLD_P95==='1'){
    const samples=[fast.timings.neighborhoodMs];
    for(let i=1;i<5;i++)samples.push((await measure()).timings.neighborhoodMs);
    const p95=[...samples].sort((a,b)=>a-b)[Math.ceil(samples.length*.95)-1];
    t.diagnostic(JSON.stringify({neighborhoodSamplesMs:samples,p95Ms:p95}));
    assert.ok(p95<15000,`cold neighborhood P95 ${p95.toFixed(1)} ms`);
  }
});

if(process.env.BLOCK_WORLD_ALL_CHUNKS==='1'){
  test('city assembly matches every chunk before and after the second wave',async t=>{
    instrumentWorld(t);
    const config=fixture(t),{createWorld}=await import('../src/world.mjs');
    config.manifest={...config.manifest,cacheLimit:9};
    const keys=Object.keys(config.manifest.chunks),baseline=new Map();
    for(const visualDetails of [beforeSecondWave,{}]){
      const world=await createWorld({...config,visualDetails});
      try{
        for(const [i,key] of keys.entries()){
          const entry=await world.loadChunkKey(key,true);
          assert.ok(entry,key);
          const snapshot=chunkSnapshot(world,entry);
          const digest=snapshotDigest(snapshot);
          if(visualDetails===beforeSecondWave)baseline.set(key,digest);
          else assert.equal(digest,baseline.get(key),key);
          if((i+1)%100===0)console.info(`city ${visualDetails===beforeSecondWave?'before':'after'} ${i+1}/${keys.length}`);
        }
      }finally{world.dispose();}
    }
    assert.equal(keys.length,515);
    t.diagnostic('city assembly and chunk digests 515/515, 0 failures');
  });
}

test('linear batch removal preserves event order, callback tree state and single disposal',async()=>{
  const {mergeStaticMeshes,disposeTree}=await import('../src/world.mjs');
  const run=(linearBatchRemoval,observedTypes)=>{
    const group=new THREE.Group(),material=new THREE.MeshBasicMaterial();
    const events=[],orphanCounts=[],disposals=[0,0];
    const observe=(target,type,childName)=>{
      if(!observedTypes.includes(type))return;
      target.addEventListener(type,event=>{
        events.push([event.type,childName??event.child.name]);
        if(type==='dispose'||type==='childadded'){
          orphanCounts.push(group.children.filter(child=>child.parent===null).length);
        }
      });
    };
    for(let i=0;i<2;i++){
      const geometry=new THREE.BoxGeometry();
      const dispose=geometry.dispose.bind(geometry);
      // Count calls without registering a listener in the listener-free case.
      geometry.dispose=()=>{disposals[i]++;dispose();};
      const mesh=new THREE.Mesh(geometry,material);
      mesh.name=`source-${i}`;
      mesh.position.x=2*i;
      group.add(mesh);
      observe(mesh,'removed',mesh.name);
      observe(geometry,'dispose',mesh.name);
    }
    observe(group,'childremoved');
    observe(group,'childadded');

    mergeStaticMeshes(group,material,{linearBatchRemoval});
    const digest=renderDigest(group);
    disposeTree(group);
    return{events,orphanCounts,disposals,digest};
  };

  const expectedEvents=[
    ['removed','source-0'],['childremoved','source-0'],['dispose','source-0'],
    ['removed','source-1'],['childremoved','source-1'],['dispose','source-1'],
    ['childadded',''],
  ];
  const types=['childremoved','childadded','removed','dispose'];
  for(const observedTypes of [types,...types.map(type=>[type]),[]]){
    const label=observedTypes.join(', ')||'no listeners';
    const expected=expectedEvents.filter(([type])=>observedTypes.includes(type));
    const callbackCount=expected.filter(([type])=>type==='dispose'||type==='childadded').length;
    const standard=run(false,observedTypes),linear=run(true,observedTypes);
    assert.deepEqual(standard.events,expected,label);
    assert.deepEqual(standard.orphanCounts,Array(callbackCount).fill(0),label);
    assert.deepEqual(standard.disposals,[1,1],label);
    assert.deepEqual(linear,standard,label);
  }
});

test('partitioned static batches preserve mixed channels, index widths and guarded attributes',async t=>{
  const {mergeStaticMeshes,disposeTree}=await import('../src/world.mjs');
  const errors=t.mock.method(console,'error',()=>{});
  const run=(fastStaticBatching,variant)=>{
    const root=new THREE.Group(),material=new THREE.MeshBasicMaterial(),sources=[];
    const shared=new THREE.Mesh(new THREE.BoxGeometry(),material);
    shared.userData.sharedGeometry=true;
    root.add(shared);
    const releases=[0,0,0];
    shared.geometry.addEventListener('dispose',()=>releases[2]++);
    for(let i=0;i<2;i++){
      const box=new THREE.BoxGeometry();
      const geometry=variant==='mixed'&&i===0?box.toNonIndexed():box;
      if(geometry!==box)box.dispose();
      if(geometry.index&&i)geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(geometry.index.array),1));
      const positions=geometry.attributes.position;
      positions.setX(0,variant==='non-finite'?Infinity:-0);
      if(variant==='normalized')geometry.setAttribute('normal',new THREE.Int16BufferAttribute(
        Array.from(geometry.attributes.normal.array,v=>v*32767),3,true));
      if(variant==='interleaved')geometry.setAttribute('position',new THREE.InterleavedBufferAttribute(
        new THREE.InterleavedBuffer(positions.array,3),3,0));
      if(variant==='float16'){
        const uv=new THREE.Float16BufferAttribute(new Uint16Array(positions.count*2),2);
        for(let j=0;j<uv.count;j++)uv.setXY(j,0.5,0.25);
        geometry.setAttribute('uv',uv);
      }
      if(variant==='mixed'&&i===0)geometry.deleteAttribute('uv');
      if(i)geometry.setAttribute('color',new THREE.Uint8BufferAttribute(new Uint8Array(positions.count*4).fill(128),4,true));
      geometry.addEventListener('dispose',()=>releases[i]++);
      const mesh=new THREE.Mesh(geometry,material);
      mesh.position.x=i?200:0;
      if(i)mesh.scale.x=-1;
      mesh.castShadow=mesh.receiveShadow=true;
      mesh.userData.buildingVolume=true;
      root.add(mesh);sources.push(mesh);
    }
    mergeStaticMeshes(root,material,{volumeTriangles:1,fastStaticBatching});
    assert.equal(root.children[0],shared);
    if(variant!=='non-finite')assert.equal(root.children.length,3);
    assert.ok(sources.every(mesh=>mesh.parent===null));
    assert.deepEqual(releases,[1,1,0]);
    for(const mesh of root.children.slice(1)){
      assert.equal(mesh.material,material);
      if(fastStaticBatching&&variant!=='interleaved'&&variant!=='non-finite'){
        assert.ok(mesh.geometry.index,'batched geometry should be losslessly indexed');
        assert.equal(mesh.geometry.userData.__exactIndexed,true);
      }
      assert.equal(mesh.geometry.attributes.color.itemSize,4);
      assert.ok(mesh.geometry.userData.renderCell);
    }
    const digest=renderDigest(root,new Set(root.children.slice(1)));
    disposeTree(root);
    assert.deepEqual(releases,[1,1,0]);
    shared.geometry.dispose();
    return digest;
  };
  for(const variant of ['mixed','uint16-and-uint32','normalized','interleaved','float16','non-finite']){
    assert.equal(run(true,variant),run(false,variant),variant);
  }
  assert.ok(errors.mock.callCount()>0,'the non-finite fixture must exercise Three.js bounds warnings');
});

test('10-round chunk reload releases owned resources and keeps shared resources live',async t=>{
  const probe=instrumentWorld(t,false,true);
  const config=fixture(t);
  const {createWorld}=await import('../src/world.mjs');
  const world=await createWorld({
    ...config,
    manifest:{...config.manifest,cacheLimit:9},
  });
  const settle=async()=>{
    for(let i=0;i<100&&world.streamingPending();i++){
      await new Promise(resolve=>setImmediate(resolve));
      world.pumpStreaming();
    }
    assert.equal(world.streamingPending(),0);
  };
  const collectChunks=async()=>{
    const owned=new Set(),shared=new Set();
    const keys=['-3_0','-4_0','-4_1'],entries=[],digests=[];
    for(const key of keys){
      const entry=await world.loadChunkKey(key,true);
      assert.ok(entry,`missing chunk ${key}`);
      entries.push(entry);
      digests.push([renderDigest(entry.group,probe.staticMeshes),renderDigest(entry.group)]);
      entry.group.traverse(o=>{
      if(o.geometry)(o.userData.sharedGeometry?shared:owned).add(o.geometry);
      for(const material of [o.material].flat()){
        if(!material)continue;
        const worldShared=material.userData.worldShared||material.userData.immutablePooled;
        (worldShared?shared:owned).add(material);
        for(const texture of [material.map,material.emissiveMap]){
          if(texture)(worldShared||texture.userData.sharedSurface||texture.userData.worldShared?shared:owned).add(texture);
        }
      }
      });
    }
    assert.ok([...owned].some(resource=>resource.isBufferGeometry),'reload fixture must exercise owned geometries');
    assert.ok([...owned].some(resource=>resource.isMaterial),'reload fixture must exercise owned materials');
    assert.ok([...owned].some(resource=>resource.isTexture),'reload fixture must exercise owned textures');
    for(const resource of owned)assert.ok(!shared.has(resource),'chunk resource has one owner');
    return{digests,owned,shared,entries};
  };
  const watch=resources=>[...resources].map(resource=>{
    let count=0;
    const listener=()=>{count++;};
    const listeners=()=>Object.entries(resource._listeners??{})
      .filter(([,callbacks])=>callbacks.length).map(([type,callbacks])=>[type,[...callbacks]]);
    const before=listeners();
    resource.addEventListener('dispose',listener);
    return {count:()=>count,remove({checkShared=false}={}){
      resource.removeEventListener('dispose',listener);
      assert.equal(resource.hasEventListener('dispose',listener),false);
      if(checkShared)assert.deepEqual(listeners(),before,'shared listeners must survive eviction without accumulating');
    }};
  });
  try{
    await settle();
    const start=world.getState();
    let current=await collectChunks();
    const baselineDigests=current.digests;
    for(let round=0;round<10;round++){
      const owned=watch(current.owned),shared=watch(current.shared);
      try{
        assert.equal(await world.restore({x:-3910,z:3547}),true);
        await settle();
        assert.ok(owned.every(record=>record.count()===1),`round ${round+1}: owned resource disposal`);
        assert.ok(shared.every(record=>record.count()===0),`round ${round+1}: shared resource disposal`);
        for(const entry of current.entries){
          assert.equal(entry.walkSurfaceIndex.evidence().disposed,true,entry.key);
          assert.equal(entry.group.parent,null,entry.key);
          assert.equal(entry.furnitureIndex,null,entry.key);
        }
      }finally{
        for(const record of owned)record.remove();
        for(const record of shared)record.remove({checkShared:true});
      }
      assert.equal(await world.restore(start),true);
      await settle();
      current=await collectChunks();
      assert.deepEqual(current.digests,baselineDigests,`round ${round+1}: reloaded chunk digest drifted`);
    }
    const finalCounts=watch(current.owned);
    try{
      world.dispose();
      assert.ok(finalCounts.every(record=>record.count()===1),'world.dispose must release final chunk resources once');
    }finally{
      for(const record of finalCounts)record.remove();
    }
  }catch(error){
    world.dispose();
    throw error;
  }
});
