import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {useFacadeAtlas} from '../src/building-facade.mjs';
import {windowHash} from '../src/building-facade-look.mjs';
import {CITY_LIGHTING,createCityLighting} from '../src/city-lighting.mjs';
import {createCityMaterialLibrary} from '../src/city-materials.mjs';
import {createRoadWetness} from '../src/city-surfaces.mjs';
import {createHeightRiverFog} from '../src/height-river-fog.mjs';
import {createWorld} from '../src/world.mjs';
import {file,fixture,rendererFactory} from './helpers/city-route-world.mjs';

const read=path=>JSON.parse(readFileSync(file(path)));
function compile(material){
  const {vertexShader,fragmentShader}=THREE.ShaderLib.lambert;
  const shader={uniforms:{},vertexShader,fragmentShader};
  material.onBeforeCompile(shader);
  return shader;
}

function assertTopLevelDerivatives(source){
  for(const name of ['dFdx','dFdy']){
    const calls=[...source.matchAll(new RegExp(`\\b${name}\\(`,'g'))];
    assert.ok(calls.length>=1);
    for(const call of calls){
      const prefix=source.slice(source.indexOf('void main'),call.index);
      assert.ok([...prefix].reduce((depth,c)=>depth+(c==='{'?1:c==='}'?-1:0),0)>=1);
    }
  }
}

test('facade reflects the live sky before height fog and preserves the protected wall path',t=>{
  const scene=new THREE.Scene(),sun=new THREE.DirectionalLight(),materials=createCityMaterialLibrary();
  scene.background=new THREE.Color();
  const lighting=createCityLighting(scene,sun,{renderer:rendererFactory(),materials});
  const fog=createHeightRiverFog();
  const material=useFacadeAtlas(materials.create(0xffffff),{
    palette:{uniform:{value:null}},enhancedFacades:true,skyUniforms:lighting.facadeSkyUniforms,
  });
  t.after(()=>{fog.dispose();materials.dispose();lighting.dispose();});
  const mesh=new THREE.Mesh(undefined,material);
  t.after(()=>mesh.geometry.dispose());
  fog.attach(mesh);
  const {uniforms,fragmentShader:fs,vertexShader:vs}=compile(material);
  assert.match(vs,/mvPosition.xyz \* mat3\(viewMatrix\) \+ cameraPosition;\s*vFacadeWorld.xz \+= uFacadeOrigin/);
  for(const mode of ['day','sunset','night']){
    lighting.setTime(mode);
    const p=CITY_LIGHTING[mode];
    assert.equal(uniforms.uFacadeSkyTop.value.getHex(),p.top);
    assert.equal(uniforms.uFacadeSkyHorizon.value.getHex(),p.horizon);
    assert.equal(uniforms.uFacadeSunColor.value.getHex(),p.haloColor);
    assert.equal(uniforms.uFacadeSunset.value,p.sunsetBand);
    assert.equal(uniforms.uCityNight.value,p.nightWeight);
    assert.ok(Math.abs(uniforms.uCitySunDirection.value.length()-1)<1e-12);
  }
  lighting.setTimeOfDay(18.25);
  assert.ok(uniforms.uFacadeSunset.value>0);
  assertTopLevelDerivatives(fs);
  for(const [,a,b] of fs.matchAll(/smoothstep\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,/g))assert.ok(+a<+b);
  assert.match(fs,/float aa = clamp\(footprint, 0\.015, 0\.12\);\s*float joint = 1\.0 - smoothstep\(0\.025, 0\.025 \+ aa/);
  assert.match(fs,/inversesqrt\(max\(dot\(v, v\), 1e-8\)\)/);
  assert.match(fs,/reflect\(-cityView, cityNormal\)/);
  assert.match(fs,/pow\(1\.0 - clamp\(dot\(cityNormal, cityView\), 0\.0, 1\.0\), 5\.0\)/);
  assert.match(fs,/pow\(max\(citySkyHeight, 0\.0\), 0\.45\)/);
  assert.match(fs,/vCityFacadeWall > 0\.5 && \(citySwatch > 0u \|\| cityProcedural\) && vFacadeBays >= -1\.5/);
  assert.match(fs,/if \(cityWindowAllowed && cityGlassCoverage > 0\.01\)/);
  assert.ok(fs.indexOf('min(mix(cityDayGlass, cityNightGlass')<fs.indexOf('float cityFogDistance'));
  assert.match(fs,/cityWallRelief \* clamp\(cityWallSample\.a, 0\.0, 1\.0\)/);
  assert.doesNotMatch(fs,/uRainWetness/);

  const salt=name=>Number(fs.match(new RegExp(`${name} = cityWindowHash\\(citySeed, cityBay, cityFloor, (\\d+)u\\)`))[1]);
  const salts=['cityBlindHeight','cityRoomDepth','cityPaneTint'].map(salt);
  assert.equal(new Set(salts).size,3);
  for(const windowSalt of salts){
    const vary=coords=>new Set(coords.map(([bay,floor])=>windowHash(8941,bay,floor,windowSalt).toFixed(2))).size;
    assert.ok(vary(Array.from({length:20},(_,bay)=>[bay,3]))>=14);
    assert.ok(vary(Array.from({length:20},(_,floor)=>[3,floor]))>=14);
  }
  assert.match(fs,/cityRoom = mix\(cityRoom, vec3\(1\.22, 1\.12, 0\.99\), 0\.72 \* cityBlind\)/);
});

test('paving and asphalt relief precede wetness and share the rebased world anchor',t=>{
  const weather=createRoadWetness();
  const sun={uCitySunDirection:{value:new THREE.Vector3(0.8,0.6,0)},uCityNight:{value:0}};
  for(const [texture,pattern] of [['paving',/roadCrossJoint/],['asphalt',/roadAggregateSlope/]]){
    const material=weather.apply(new THREE.MeshLambertMaterial(),{texture,...sun});
    t.after(()=>material.dispose());
    const {fragmentShader:fs,vertexShader:vs,uniforms}=compile(material);
    assertTopLevelDerivatives(fs);
    const dry=fs.slice(fs.indexOf('vec2 roadCell'),fs.indexOf('float roughnessFactor = 1.0'));
    assert.match(dry,pattern);
    assert.match(dry,/diffuseColor\.rgb \*= 1\.0 \+ roadBaseRelief/);
    assert.doesNotMatch(dry,/uRainWetness|puddle|roughnessFactor/);
    assert.match(fs,/float roughnessFactor = 1\.0;\s+if \(uRainWetness > 0\.0\)/);
    assert.match(vs,/vWetRoadXZ = \(modelMatrix \* wetRoadPosition\)\.xz \+ uRenderOrigin/);
    assert.equal(uniforms.uCitySunDirection,sun.uCitySunDirection);
    const world=new THREE.Vector2(4098.25,-6219.5);
    for(const [x,z] of [[0,0],[4096,-7168],[3072,-6144]]){
      weather.setOrigin(x,z);
      assert.deepEqual(world.clone().sub(new THREE.Vector2(x,z)).add(uniforms.uRenderOrigin.value),world);
    }
    for(const [mode,wetness] of [['mist',0],['rain',1],['clear',0]]){
      weather.setWeather(mode);
      assert.equal(uniforms.uRainWetness.value,wetness);
      assert.equal(compile(material).fragmentShader,fs);
    }
  }
});

const hotspots=[
  {x:-2795,z:94,yaw:.12,pitch:.02},
  {x:-3578.444140009243,y:35.30777519356171,z:1283.013313766504,yaw:-1.5631514403903015,pitch:.12},
  {x:-4389.072081900995,y:36.28107361777328,z:3278.1199213485365,yaw:-.5584693497122569,pitch:-.02},
  {x:-6274.48557673422,y:64.81880789518728,z:1797.5799156788391,yaw:-1.4701272626871487,pitch:-.02},
  {x:-7279.208928234258,y:33.068101999999946,z:8045.232472125672,yaw:0,pitch:.22},
];

function renderBudget(scene,camera){
  scene.updateMatrixWorld();camera.updateMatrixWorld();
  const frustum=new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
  let draws=0,lights=0;
  scene.traverse(o=>{if(o.isPointLight)lights++;});
  scene.traverseVisible(o=>{
    if(!(o.isMesh||o.isLine||o.isPoints||o.isSprite)||!camera.layers.test(o.layers)||
      o.frustumCulled&&!o.intersectsFrustum(frustum)||o.isInstancedMesh&&!o.count)return;
    // Step 5 owns this single batch. Keep the Step 3 baseline for all other objects.
    if(o.name==='ambient-life-particles'){
      assert.ok(o.isInstancedMesh && !Array.isArray(o.material));
      return;
    }
    const {drawRange,index,attributes}=o.geometry,length=index?.count??attributes.position.count;
    const groups=Array.isArray(o.material)?o.geometry.groups.filter(g=>o.material[g.materialIndex]?.visible):
      o.material.visible?[{start:0,count:length}]:[];
    draws+=groups.filter(g=>Math.min(g.start+g.count,drawRange.start+drawRange.count,length)>Math.max(g.start,drawRange.start)).length;
  });
  return [draws,lights];
}

test('five hotspot day and night draw and point-light budgets match the v0.2 baseline',async t=>{
  const {options}=fixture(t);
  let scene,camera;
  const world=await createWorld({...options,waterBodies:read('data/water-bodies.json'),
    visualDetails:{...(options.visualDetails??{}),artProfile:'legacy-gen1'},
    rendererFactory:()=>({...rendererFactory(),render(s,c){scene=s;camera=c;}})});
  t.after(world.dispose);
  world.setCameraMode('first');world.setQuality('medium');
  const results=[];
  for(const pose of hotspots){
    assert.ok(await world.restore(pose));
    for(let i=0;i<600&&world.getTravelState().loading;i++){
      await new Promise(setImmediate);world.pumpStreaming();
    }
    assert.equal(world.getTravelState().loading,false);
    const frames=[];
    for(const time of ['day','night']){
      // Sample the settled preset rather than the transition from the previous frame.
      world.restoreClock({kind:'preset',time});
      world.render();frames.push(renderBudget(scene,camera));
    }
    results.push(frames);
  }
  const budget=[
    [[324,0],[328,0]],[[135,0],[141,0]],[[238,0],[241,0]],
    [[347,0],[349,0]],[[124,0],[125,0]],
  ];
  assert.equal(results.length,budget.length);
  for(let i=0;i<budget.length;i++){
    for(let tIdx=0;tIdx<2;tIdx++){
      assert.ok(results[i][tIdx][0]<=budget[i][tIdx][0],`hotspot ${i} time ${tIdx} draws ${results[i][tIdx][0]} > ${budget[i][tIdx][0]}`);
      assert.equal(results[i][tIdx][1],budget[i][tIdx][1]);
    }
  }
  let facade,road;
  scene.traverse(o=>{
    if(o.material?.userData?.cityFacadeAtlas)facade=o.material;
    if(o.material?.defines?.CITY_ROAD_RELIEF)road=o.material;
  });
  const facadeUniforms=compile(facade).uniforms,roadUniforms=compile(road).uniforms;
  assert.deepEqual(facadeUniforms.uFacadeOrigin.value,roadUniforms.uRenderOrigin.value);
  assert.ok(facadeUniforms.uFacadeOrigin.value.length()>2048);
  assert.equal(facadeUniforms.uCitySunDirection,roadUniforms.uCitySunDirection);
  const point=new THREE.Vector3(-7273,42,8044);
  const {x,z}=point;
  for(const origin of [new THREE.Vector2(),facadeUniforms.uFacadeOrigin.value]){
    const eye=new THREE.Vector3(x+12-origin.x,45,z-18-origin.y);
    const local=point.clone().sub(new THREE.Vector3(origin.x,0,origin.y));
    const view=new THREE.Matrix4().lookAt(eye,local,new THREE.Vector3(0,1,0)).setPosition(eye).invert();
    const toWorld=new THREE.Matrix3().setFromMatrix4(view).transpose();
    const restored=local.applyMatrix4(view).applyMatrix3(toWorld).add(eye).add(new THREE.Vector3(origin.x,0,origin.y));
    assert.ok(restored.distanceTo(point)<1e-9);
  }
});

test('ten world lifetimes dispose the enhanced facade and paved batches once',async t=>{
  const {options}=fixture(t);
  const size=128,key='0_0',terrain={size,resolution:17,heights:Array(289).fill(10)};
  const manifest={schemaVersion:1,origin:options.manifest.origin,chunkSize:size,start:{x:28,z:60},
    chunks:{[key]:{key,ix:0,iz:0,terrain,roads:[
      {id:'1',kind:'primary',width:10,walkable:true,points:[[4,10,54],[124,10,54]]},
      {id:'2',kind:'footway',width:2,walkable:true,points:[[4,10,65],[124,10,65]]},
    ],buildings:[{id:'way/1',height:12,polygon:[[40,70],[55,70],[55,82],[40,82]]}]}}};
  for(let round=0;round<10;round++){
    let scene,rendererReleases=0;
    const world=await createWorld({...options,manifest,environmentObjects:null,publicAreas:null,
      rendererFactory:()=>({...rendererFactory(),render(s){scene=s;},dispose(){rendererReleases++;}})});
    try{
      world.render();
      const resources=new Set(),kinds=new Set();
      scene.traverse(o=>{
        const roadKind=o.material?.defines?.CITY_ROAD_RELIEF;
        const facade=o.material?.customProgramCacheKey?.().includes('-sky-relief-');
        if(!roadKind&&!facade)return;
        kinds.add(facade?'facade':roadKind===2?'paving':'asphalt');
        resources.add(o.material);resources.add(o.geometry);
        if(o.material.map)resources.add(o.material.map);
      });
      assert.deepEqual([...kinds].sort(),['asphalt','facade','paving']);
      const disposals=new Map([...resources].map(resource=>[resource,0]));
      for(const resource of resources)resource.addEventListener('dispose',()=>disposals.set(resource,disposals.get(resource)+1));
      world.dispose();world.dispose();
      assert.equal(rendererReleases,1);
      assert.ok([...disposals.values()].every(count=>count===1),JSON.stringify([...disposals.values()]));
    }finally{world.dispose();}
  }
});
