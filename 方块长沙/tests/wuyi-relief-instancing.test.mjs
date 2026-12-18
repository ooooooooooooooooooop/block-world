import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Box3,Frustum,Group,Matrix4,Vector3} from 'three';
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
  const drawing=new Proxy({measureText:text=>({width:text.length*10})},{get:(object,key)=>key==='getImageData'?undefined:object[key]??(()=>gradient)});
  const {fetch,document}=globalThis;
  globalThis.fetch=async path=>new Response(readFileSync(file(String(path))));
  globalThis.document={createElement:()=>({getContext:()=>drawing})};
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
  const options={canvas,sourceModelFactory,
    buildingHeightEvidence:read('data/building-height-evidence.json'),
    buildingSourceSha256:read('data/building-assets.json').sourceSha256,
    buildingExteriorCatalog:read('data/building-exteriors.json'),
    publicAreas:read('data/public-areas.json'),environmentObjects:read('data/environment-objects.json')};
  return {options,manifest,records};
}

// Distinguish Wuyi building facade-relief bars / instanced groups from city-wide
// WP-GEN-4 facade-relief chunks (`city-facade-relief-*` in src/facade-relief.mjs),
// which also tag `userData.facadeRelief = true` on their own InstancedMeshes.
function isWuyiFacadeReliefMesh(mesh){
  if(!mesh?.isMesh)return false;
  if(mesh.name==='facade-relief-instances')return true;
  if(typeof mesh.name==='string'&&mesh.name.startsWith('city-facade-relief-'))return false;
  return Boolean(mesh.userData?.facadeRelief);
}

test('Wuyi facade-relief classifier includes Wuyi relief meshes and excludes city-wide GEN-4 relief batches',()=>{
  assert.equal(isWuyiFacadeReliefMesh({isMesh:true,isInstancedMesh:true,name:'facade-relief-instances',userData:{sharedGeometry:true}}),true);
  assert.equal(isWuyiFacadeReliefMesh({isMesh:true,isInstancedMesh:false,name:'facade-relief-ifs-west-0-vertical',userData:{facadeRelief:{region:'ifs-west-0',kind:'vertical'}}}),true);
  assert.equal(isWuyiFacadeReliefMesh({isMesh:true,isInstancedMesh:true,name:'unexpected-facade-relief-instanced',userData:{facadeRelief:true}}),true);
  assert.equal(isWuyiFacadeReliefMesh({isMesh:true,isInstancedMesh:true,name:'city-facade-relief-bands',userData:{decorative:true,estimated:true,facadeRelief:true}}),false);
  assert.equal(isWuyiFacadeReliefMesh({isMesh:true,isInstancedMesh:true,name:'city-facade-relief-details',userData:{decorative:true,estimated:true,facadeRelief:true}}),false);
  assert.equal(isWuyiFacadeReliefMesh({isMesh:true,isInstancedMesh:true,name:'city-facade-relief-glow',userData:{decorative:true,estimated:true,facadeRelief:true}}),false);
});

test('Wuyi relief instancing preserves scene queries and survives ten chunk evictions',async t=>{
  const {options,manifest,records}=fixture(t);
  let scene, camera, framing, framingOrigin;
  const config={...options,pois:records,manifest:{...manifest,cacheLimit:9},
    rendererFactory:()=>({...rendererFactory(),render(s,c){scene=s;camera=c;},
      info:{render:{}},getContext:()=>({getParameter:()=>null,getExtension:()=>null})})};
  const settle=async world=>{
    for(let i=0;i<100&&world.getState().loading;i++){
      await new Promise(resolve=>setImmediate(resolve));
      world.pumpStreaming();
    }
    assert.equal(world.getState().loading,false);
    assert.equal(world.getState().activeChunks,9);
  };
  function measure(world){
    world.render();
    const ifs=scene.getObjectByName('wuyi-building-527545435');
    assert.ok(ifs);
    const origin=ifs.getWorldPosition(new Vector3());
    if(!framing){
      framingOrigin=origin.clone();
      framing=camera.clone();
      framing.lookAt(new Box3().setFromObject(ifs).getCenter(new Vector3()));
    }
    const view=framing.clone();
    view.position.add(origin.sub(framingOrigin));
    view.updateMatrixWorld();
    scene.updateMatrixWorld();
    const frustum=new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(view.projectionMatrix,view.matrixWorldInverse));
    const geometries=new Set(), groups=[], bars=[];
    let calls=0,capCalls=0,triangles=0,pointLights=0;
    scene.traverseVisible(mesh=>{
      if(mesh.isPointLight)pointLights++;
      if((mesh.isMesh||mesh.isLine)&&view.layers.test(mesh.layers)&&(!mesh.frustumCulled||frustum.intersectsObject(mesh))){
        const count=Array.isArray(mesh.material)?mesh.geometry.groups.filter(g=>mesh.material[g.materialIndex]?.visible).length:Number(mesh.material.visible);
        calls+=count;
        if(mesh.name==='cap-crown'||mesh.name==='cap-brim')capCalls+=count;
      }
      if(isWuyiFacadeReliefMesh(mesh)){
        geometries.add(mesh.geometry);
        triangles+=mesh.geometry.index.count/3*(mesh.isInstancedMesh?mesh.count:1);
        (mesh.isInstancedMesh?groups:bars).push(mesh);
      }
    });
    return {calls,capCalls,triangles,pointLights,geometries,groups,bars,ifs};
  }
  const behavior=(world,result)=>{
    const {x,y,z}=world.getState(),start={x,y,z};
    const centre=new Box3().setFromObject(result.ifs).getCenter(new Vector3());
    const end={x:centre.x+(x-camera.position.x),y,z:centre.z+(z-camera.position.z)};
    const probes=[start,{x:x+1,y,z},end];
    world.setCameraMode('third');
    const subjects=world.getPhotoSubjects().map(s=>s.objectId).sort();
    const evidence=world.getSceneEvidence();
    world.setCameraMode('first');
    const materials=()=>[...new Set([...result.groups,...result.bars].map(mesh=>{
      const m=mesh.material;
      return JSON.stringify([m.color.getHex(),m.emissive.getHex(),m.emissiveIntensity,mesh.castShadow,mesh.receiveShadow]);
    }))].sort();
    world.setTime('day');const day=materials();
    world.setTime('night');const night=materials();
    world.setTime('day');
    const observed={subjects,bindings:world.getPlaceBindings(),walkSpaces:evidence.walkSpaces,
      camera:evidence.cameraPose,day,night,
      probes:probes.map(p=>[world.getWalkingSurfaceAt(p),world.getStandingSupport(p),world.traceWalk(start,p,{body:true})])};
    world.setCameraMode('third');
    return observed;
  };
  const legacy=await createWorld({...config,visualDetails:{wuyiReliefInstancing:false}});
  t.after(legacy.dispose);
  legacy.setTimeMode('day');
  await settle(legacy);
  const before=measure(legacy),beforeBehavior=behavior(legacy,before);
  assert.equal(before.bars.length,474);
  assert.ok(before.bars.every(mesh=>mesh.castShadow&&mesh.receiveShadow));
  const baselineGeometries=[...before.geometries];
  const baselineDisposals=new Map(baselineGeometries.map(geometry=>[geometry,0]));
  for(const geometry of baselineGeometries)geometry.addEventListener('dispose',()=>baselineDisposals.set(geometry,baselineDisposals.get(geometry)+1));
  legacy.dispose();
  assert.ok([...baselineDisposals.values()].every(count=>count===1));

  const replaced=new WeakSet(), remove=Group.prototype.remove;
  let oldGeometries=0, oldDisposals=0;
  // A Node mock would retain every removed scene node in its call history.
  Group.prototype.remove=function(...children){
    for(const mesh of children)if(mesh.isMesh&&mesh.userData.facadeRelief){
      const geometry=mesh.geometry;
      assert.ok(!replaced.has(geometry));
      replaced.add(geometry);
      oldGeometries++;
      let disposed=false;
      geometry.addEventListener('dispose',()=>{
        assert.equal(disposed,false);
        disposed=true;
        oldDisposals++;
      });
    }
    return remove.apply(this,children);
  };
  t.after(()=>{Group.prototype.remove=remove;});
  const world=await createWorld(config);
  t.after(world.dispose);
  world.setTimeMode('day');
  await settle(world);
  const after=measure(world);
  assert.deepEqual(after.groups.map(mesh=>mesh.count).sort((a,b)=>a-b),[31,84,359]);
  assert.ok(after.groups.every(mesh=>mesh.castShadow&&mesh.receiveShadow&&mesh.boundingBox&&mesh.boundingSphere));
  assert.equal(after.bars.length,0);
  assert.equal(after.geometries.size,1);
  assert.equal(after.triangles,before.triangles);
  assert.equal(after.triangles,5688);
  assert.ok(after.calls<=1332&&after.calls<=before.calls*.8,`${before.calls} -> ${after.calls}`);
  assert.ok(after.calls<=1174,`Wuyi main-pass calls ${after.calls} exceed 1174`);
  assert.equal(after.pointLights,before.pointLights);
  const showcase=new Set();
  scene.traverse(o=>{if(o.material?.name==='heiwado-l1-showcase')showcase.add(o.material);});
  assert.equal(showcase.size,1);
  const [showcaseMaterial]=showcase;
  const showcaseDisposals=[0,0];
  showcaseMaterial.addEventListener('dispose',()=>showcaseDisposals[0]++);
  showcaseMaterial.map.addEventListener('dispose',()=>showcaseDisposals[1]++);
  const afterBehavior=behavior(world,after);
  assert.ok(beforeBehavior.subjects.length>0);
  assert.deepEqual(afterBehavior,beforeBehavior);
  const unit=[...after.geometries][0];
  let unitDisposals=0, ownerDisposals=0;
  unit.addEventListener('dispose',()=>unitDisposals++);
  for(const material of new Set(after.groups.map(mesh=>mesh.material)))material.addEventListener('dispose',()=>ownerDisposals++);
  let current=after;
  const start=world.getState();
  for(let round=0;round<10;round++){
    const releases=current.groups.map(mesh=>{
      const count={value:0};
      mesh.addEventListener('dispose',()=>count.value++);
      return count;
    });
    assert.equal(await world.restore({x:-3910,z:3547}),true);
    await settle(world);
    assert.ok(releases.every(count=>count.value===1),`round ${round+1}`);
    assert.equal(unitDisposals,0);
    assert.equal(ownerDisposals,0);
    assert.deepEqual(showcaseDisposals,[0,0]);
    assert.equal(await world.restore(start),true);
    await settle(world);
    current=measure(world);
    assert.ok(current.calls<=1174,`round ${round+1}: Wuyi main-pass calls ${current.calls} exceed 1174`);
    // Caps are animated separately and depend on which pedestrians streamed in.
    assert.deepEqual([current.calls-current.capCalls,current.groups.length,current.bars.length,current.triangles],
      [after.calls-after.capCalls,3,0,5688],`round ${round+1}`);
    assert.deepEqual([...current.geometries],[unit]);
  }
  let finalReleases=0;
  for(const mesh of current.groups)mesh.addEventListener('dispose',()=>finalReleases++);
  world.dispose();
  assert.equal(finalReleases,3);
  assert.equal(unitDisposals,1);
  assert.deepEqual(showcaseDisposals,[1,1]);
  assert.equal(ownerDisposals,new Set(after.groups.map(mesh=>mesh.material)).size);
  assert.equal(oldGeometries,474*11);
  assert.equal(oldDisposals,oldGeometries);
  t.diagnostic(`Wuyi main-pass calls ${before.calls} -> ${after.calls}, triangles ${after.triangles}, relief groups 3, geometry 1, replaced geometries ${oldDisposals}`);
});
