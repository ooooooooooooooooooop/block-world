import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {createCityWater} from '../src/city-water.mjs';
import {shoreSurfaceUV,useShoreWaterline,verticalSurfaceUV} from '../src/city-surfaces.mjs';
import {waterShoreGeometry} from '../src/water-bodies.mjs';
import {createMuseumExterior} from '../src/landmarks.mjs';
import {createStreetscapeKit} from '../src/streetscape-details.mjs';
import {roadCrossSection} from '../src/road-sections.mjs';
import {compoundSitesForEntry} from '../src/scenic-compounds.mjs';
import {fitTaipingNorthGate} from '../src/heritage-sites.mjs';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createWorld,disposeTree,mergeStaticMeshes} from '../src/world.mjs';
import {createSourceModelKit} from '../src/source-model-sites.mjs';
import {createModelLibrary} from '../src/model-assets.mjs';

const read = path => JSON.parse(readFileSync(new URL('../'+path,import.meta.url)));
function shaderFor(material) {
  const {vertexShader,fragmentShader}=THREE.ShaderLib.lambert;
  const shader={vertexShader,fragmentShader,uniforms:{}};
  material.onBeforeCompile(shader);
  return shader.fragmentShader;
}

test('shore water blends by local anchor weight and leaves low on one wave',()=>{
  const water=createCityWater({material:new THREE.MeshLambertMaterial()});
  water.setTime('night');
  assert.equal(water.uniforms.uBankStrength.value,.18);
  for(const tier of ['medium','high']){
    water.setQuality(tier);
    const shader=shaderFor(water.material);
    assert.match(shader,/wViewFade \* \(1\.0 - smoothstep\(20\.0 \* 20\.0, 95\.0 \* 95\.0, wAnchorDistSq\)\)/);
    assert.match(shader,/float wDepthBlend = 1\.0 - exp\(-mix\(0\.25,3\.7,1\.0-wShoreBlend\)\);/);
    assert.match(shader,/wRipple = 0\.62 \+ 0\.38 \* cos/);
  }
  water.setQuality('low');
  const shader=shaderFor(water.material);
  assert.match(shader,/wDir1/);
  assert.doesNotMatch(shader,/wDir[23]|wRipple/);
  water.dispose();
});

test('historic lantern shade affects only the two source gate shades',t=>{
  const kit=createStreetscapeKit({surfaces:{texture:()=>null},createMaterial:color=>new THREE.MeshLambertMaterial({color})});
  t.after(kit.dispose);
  for(const [key,roadId,count] of [['-4_0','184960645',20],['-4_-1','1523744469',10],['-3_1','185008691',0]]){
    const data=read('data/chunks/'+key+'.json'), source=data.roads.find(road=>road.id===roadId);
    const entry={key,originX:data.ix*1024,originZ:data.iz*1024,terrain:{size:1024},group:new THREE.Group(),
      roads:[{...source,kind:'footway',crossSection:roadCrossSection(source),points:source.points.map(([x,y,z])=>({x,y,z}))}]};
    const heightAt=()=>53.5;
    entry.heritageSites=compoundSitesForEntry(entry);
    const {historic}=kit.buildChunkDetails(entry,{heightAt,taipingGate:fitTaipingNorthGate(entry,heightAt)});
    assert.equal(historic.drawCalls,2);
    const {geometry,material}=historic.mesh;
    const glow=geometry.attributes.lanternGlow, shade=geometry.attributes.lanternShade;
    assert.equal(shade.array.filter(Boolean).length,count);
    shade.array.forEach((value,i)=>assert.ok(value===0||value===1&&glow.getX(i)===1));
    kit.setTime('night');
    assert.equal(material.emissiveIntensity,.78);
    assert.equal(material.emissive.getHex(),0xe94c27);
    assert.match(shaderFor(material),/mix\(0\.85, 1\.0, 1\.0 - abs\(2\.0 \* vMemorialLabel.y - 1\.0\)\)/);
    disposeTree(historic.mesh.parent);
  }
});

test('only the source revetments gain a bottom band and still batch together',()=>{
  const keys=['relation/8727387','relation/14890481','relation/17880216','relation/9600800'];
  const bodies=read('data/water-bodies.json').bodies;
  const entry={originX:0,originZ:0,terrain:{size:16,resolution:2}};
  const material=useShoreWaterline(new THREE.MeshLambertMaterial({side:THREE.DoubleSide}));
  const group=new THREE.Group();
  for(const sourceKey of [...keys,'way/647199669']){
    assert.ok(bodies.some(water=>water.sourceKey===sourceKey));
    const shore=waterShoreGeometry({sourceKey,shoreLines:[[[2,0],[4,0]]],surface:{mode:'level',level:20}},entry,()=>21);
    const old=verticalSurfaceUV(shore.clone(),entry,2);
    shoreSurfaceUV(shore,entry,2,sourceKey);
    for(const attribute of ['position','normal','uv'])assert.deepEqual(shore.attributes[attribute].array,old.attributes[attribute].array);
    const heights=Array.from({length:6},(_,i)=>shore.attributes.color.getX(i));
    assert.deepEqual(heights,keys.includes(sourceKey)?[1,0,1,1,0,0]:[1,1,1,1,1,1]);
    group.add(new THREE.Mesh(shore,material));
    old.dispose();
  }
  const baseline=group.clone();
  const baselineMaterial=new THREE.MeshLambertMaterial({side:THREE.DoubleSide});
  baseline.children.forEach(mesh=>{
    mesh.material=baselineMaterial;
    mesh.geometry=mesh.geometry.clone();
    mesh.geometry.deleteAttribute('color');
  });
  mergeStaticMeshes(group,material);
  mergeStaticMeshes(baseline,baselineMaterial);
  assert.equal(group.children.length,1);
  assert.equal(group.children.length,baseline.children.length);
  assert.equal(group.children[0].geometry.attributes.position.count,baseline.children[0].geometry.attributes.position.count);
  const batchedColor=group.children[0].geometry.attributes.color;
  assert.ok(batchedColor,'batched revetment must retain color attribute');
  assert.equal(batchedColor.count,30);
  const batchedHeights=Array.from({length:batchedColor.count},(_,i)=>batchedColor.getX(i));
  assert.deepEqual(batchedHeights,[
    1,0,1,1,0,0, 1,0,1,1,0,0, 1,0,1,1,0,0, 1,0,1,1,0,0,
    1,1,1,1,1,1,
  ]);
  assert.match(shaderFor(material),/1\.0 - 0\.08 \* \(1\.0 - smoothstep\(0\.0, 0\.20, vColor\.r\)\)/);
  disposeTree(group);
  disposeTree(baseline);

  const sharedMaterial=useShoreWaterline(new THREE.MeshLambertMaterial({side:THREE.DoubleSide}));
  sharedMaterial.userData.worldShared=true;
  let sharedDisposals=0;
  sharedMaterial.addEventListener('dispose',()=>{sharedDisposals++;});
  for(let round=0;round<10;round++){
    const roundGroup=new THREE.Group();
    const sourceDisposals=[];
    for(const sourceKey of [...keys,'way/647199669']){
      const shore=waterShoreGeometry({sourceKey,shoreLines:[[[2,0],[4,0]]],surface:{mode:'level',level:20}},entry,()=>21);
      shoreSurfaceUV(shore,entry,2,sourceKey);
      const count={value:0};
      shore.addEventListener('dispose',()=>{count.value++;});
      sourceDisposals.push(count);
      roundGroup.add(new THREE.Mesh(shore,sharedMaterial));
    }
    mergeStaticMeshes(roundGroup,sharedMaterial);
    assert.ok(sourceDisposals.every(c=>c.value===1),`round ${round+1}: source revetment geometries disposed once`);
    assert.equal(roundGroup.children.length,1);
    let mergedDisposals=0;
    roundGroup.children[0].geometry.addEventListener('dispose',()=>{mergedDisposals++;});
    disposeTree(roundGroup);
    assert.equal(mergedDisposals,1,`round ${round+1}: merged revetment geometry disposed once`);
    assert.equal(sharedDisposals,0,`round ${round+1}: worldShared material retained across chunk unloads`);
  }
  sharedMaterial.dispose();
  assert.equal(sharedDisposals,1);
});

test('Xie Zilong glazing changes roughness while its stone and Li Zijian keep their finish',()=>{
  const data=read('data/chunks/-6_8.json');
  for(const [id,roughness] of [['1272447370',.36],['1272447369',.39]]){
    const entry={key:data.key,originX:data.ix*1024,originZ:data.iz*1024,buildings:[],surfaceEvidence:[]};
    const {root}=createMuseumExterior(data.buildings.find(building=>building.id===id),entry,()=>36);
    const glazing=root.userData.museumFinish;
    assert.equal(glazing.roughness,roughness);
    assert.ok(root.children.every(mesh=>mesh.isMesh&&!mesh.isPointLight));
    const stone=root.children.filter(mesh=>mesh.material!==glazing);
    assert.ok(stone.length>0);
    assert.ok(stone.every(mesh=>mesh.material.roughness===.91&&mesh.material.emissive.getHex()===0));
    disposeTree(root);
  }
});

test('five benchmark hotspots preserve DrawCalls and PointLights',async t=>{
  const file=path=>new URL('../'+path.replace(/^\//,''),import.meta.url);
  const gradient={addColorStop(){}};
  const drawing=new Proxy({measureText:text=>({width:text.length*10})},{get:(object,key)=>object[key]??(()=>gradient)});
  const {fetch,document}=globalThis;
  globalThis.fetch=async path=>new Response(readFileSync(file(String(path))));
  globalThis.document={createElement:()=>({getContext:()=>drawing})};
  t.after(()=>{
    globalThis.fetch=fetch;
    if(document)globalThis.document=document;else delete globalThis.document;
  });
  let scene,camera;
  const canvas={style:{},ownerDocument:{defaultView:{innerWidth:1280,innerHeight:800}},width:1280,height:800};
  const sourceModelFactory=options=>createSourceModelKit({...options,loadModels:({catalogUrl,anisotropy})=>
    createModelLibrary(read(catalogUrl),{anisotropy,load:url=>{
      const data=readFileSync(file(url));
      return new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'');
    }})});
  const world=await createWorld({
    canvas,
    visualDetails:{artProfile:'legacy-gen1'},
    sourceModelFactory,
    manifest:read('data/world-manifest.json'),
    waterBodies:read('data/water-bodies.json'),
    pois:read('data/pois.json').records,
    publicAreas:read('data/public-areas.json'),
    environmentObjects:read('data/environment-objects.json'),
    buildingHeightEvidence:read('data/building-height-evidence.json'),
    buildingSourceSha256:read('data/building-assets.json').sourceSha256,
    buildingExteriorCatalog:read('data/building-exteriors.json'),
    rendererFactory:()=>({
      shadowMap:{},xr:{enabled:false},capabilities:{getMaxAnisotropy:()=>1},
      state:{buffers:{depth:{getReversed:()=>false}}},getRenderTarget:()=>null,
      getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,getClearColor:color=>color.setHex(0),
      render(s,c){scene=s;camera=c;},setRenderTarget(){},clearDepth(){},setPixelRatio(){},setSize(){},dispose(){},
    }),
  });
  t.after(world.dispose);
  const settle=async()=>{
    for(let i=0;i<200&&world.getState().loading;i++){
      await new Promise(resolve=>setImmediate(resolve));
      world.pumpStreaming();
    }
    assert.equal(world.getState().loading,false);
  };
  const countMain=(includeContactShadows=true)=>{
    world.render();
    scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    const frustum=new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
    );
    let calls=0,pointLights=0,visiblePointLights=0;
    scene.traverse(object=>{if(object.isPointLight)pointLights++;});
    scene.traverseVisible(object=>{
      if(object.isPointLight)visiblePointLights++;
      if(!(object.isMesh||object.isLine||object.isSprite||object.isPoints)||!camera.layers.test(object.layers))return;
      if(object.frustumCulled&&!object.intersectsFrustum(frustum))return;
      if(object.isInstancedMesh&&object.count===0)return;
      if(!includeContactShadows&&object.name==='ambient-life-particles')return;
      if(!includeContactShadows&&(object.name==='contact-shadow-movers'||object.name==='contact-shadow-trees'))return;
      const geometry=object.geometry;
      const length=geometry.index?.count??geometry.attributes.position.count;
      const groups=Array.isArray(object.material)
        ?geometry.groups.filter(g=>object.material[g.materialIndex]?.visible)
        :object.material.visible?[{start:0,count:length}]:[];
      const {start,count:rangeCount}=geometry.drawRange;
      calls+=groups.map(g=>Math.min(g.start+g.count,start+rangeCount,length)-Math.max(g.start,start)).filter(n=>n>0).length;
    });
    return{calls,pointLights,visiblePointLights};
  };
  world.setCameraMode('first');
  await settle();
  const roadUniform=()=>{
    let material;
    scene.traverse(object=>{
      if (object.material?.customProgramCacheKey?.()==='road-wetness-lambert-v1') material=object.material;
    });
    assert.ok(material);
    const shader={...THREE.ShaderLib.lambert,uniforms:{}};
    material.onBeforeCompile(shader);
    return shader.uniforms;
  };
  const hotspots=[
    ['wuyi',{x:-2795,z:94,yaw:.12,pitch:.02},326,[320,324,3]],
    ['dufu',{x:-3578.444140009243,y:35.30777519356171,z:1283.013313766504,yaw:-1.5631514403903015,pitch:.12},160,[152,158,0],1],
    ['orange-isle',{x:-4389.072081900995,y:36.28107361777328,z:3278.1199213485365,yaw:-.5584693497122569,pitch:-.02},271,[265,269,0],1],
    ['yuelu',{x:-6274.48557673422,y:64.81880789518728,z:1797.5799156788391,yaw:-1.4701272626871487,pitch:-.02},362,[357,359,0]],
    ['yanghu',{x:-7279.208928234258,y:33.068101999999946,z:8045.232472125672,yaw:0,pitch:.22},129,[126,127,0]],
  ];
  const measured=[],expected=[];
  for(const [name,pose,ceiling,[dayCalls,nightCalls,nightLights],wakeCalls=0] of hotspots){
    assert.ok(await world.restore(pose),name);
    await settle();
    world.setTime('day');
    const day=countMain(false);
    const ambient=scene.getObjectByName('ambient-life-particles');
    const ambientCalls=Number(Boolean(ambient?.visible&&ambient.count));
    assert.ok(ambient?.isInstancedMesh && !Array.isArray(ambient.material));
    const dayDelta=countMain().calls-day.calls-ambientCalls;
    world.setTime('night');
    const night=countMain(false);
    assert.equal(ambient.visible,false);
    const nightDelta=countMain().calls-night.calls;
    assert.ok(dayDelta>=1&&dayDelta<=2,name+' day contact-shadow DrawCalls');
    assert.ok(nightDelta>=1&&nightDelta<=2,name+' night contact-shadow DrawCalls');
    t.diagnostic(JSON.stringify({hotspot:name,day,night,dayDelta,nightDelta}));
    assert.ok(day.calls<=ceiling+wakeCalls,`${name} day calls ${day.calls} > ${ceiling+wakeCalls}`);
    assert.ok(night.calls<=ceiling, `${name} night calls ${night.calls} > ${ceiling}`);
    measured.push([name,day,night]);
    expected.push([name,{calls:dayCalls+wakeCalls,pointLights:4,visiblePointLights:0},
      {calls:nightCalls,pointLights:4,visiblePointLights:nightLights}]);
    const {uRainWetness:wetness,uCityFogLevel:riverLevel,uCityFogStrength:fogStrength}=roadUniform();
    assert.ok(Number.isFinite(riverLevel.value));
    assert.ok(fogStrength.value>0,name+' night river fog enabled');
    assert.ok(wetness.value>=0&&wetness.value<=1);
    world.setPhotoMode(true);
    world.setWeather('rain');
    assert.equal(wetness.value,0.25);
    for (let i=0;i<5;i++) world.update(0.1);
    assert.equal(wetness.value,1);
    for (const time of ['day','night']) {
      world.setTime(time);
      const wet=countMain();
      wetness.value=0;
      assert.deepEqual(countMain(),wet,name+' '+time+' wetness budget');
      wetness.value=1;
    }
    world.setWeather('mist');
    assert.ok(wetness.value>=0&&wetness.value<=1);
    world.setWeather('rain');
    world.setPhotoMode(false);
    assert.equal(world.getState().weather,'clear');
    assert.ok(wetness.value>=0&&wetness.value<=1);
  }
  assert.equal(measured.length,expected.length);
  for(let i=0;i<expected.length;i++){
    assert.equal(measured[i][0],expected[i][0]);
    for(const tIdx of [1,2]){
      assert.ok(measured[i][tIdx].calls<=expected[i][tIdx].calls+2,`${expected[i][0]} calls ${measured[i][tIdx].calls} > ${expected[i][tIdx].calls+2}`);
      assert.ok(measured[i][tIdx].pointLights<=expected[i][tIdx].pointLights);
      assert.equal(measured[i][tIdx].visiblePointLights,0);
    }
  }
});
