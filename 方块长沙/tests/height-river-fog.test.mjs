import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {createHeightRiverFog,originalFogCompileHook} from '../src/height-river-fog.mjs';
import {createCityMaterialLibrary} from '../src/city-materials.mjs';
import {createCityWater} from '../src/city-water.mjs';
import {createRoadWetness} from '../src/city-surfaces.mjs';
import {waterHeightAt} from '../src/water-bodies.mjs';
import {createWorld} from '../src/world.mjs';
import {rendererFactory} from './helpers/city-route-world.mjs';

const catalog=JSON.parse(readFileSync(new URL('../data/water-bodies.json',import.meta.url)));
const river=catalog.bodies.find(body=>body.sourceKey==='relation/8727387');
const pose={x:-3578.444140009243,z:1283.013313766504,time:'day',weather:'clear'};
const compile=(material,kind='lambert')=>{
  const shader={...THREE.ShaderLib[kind],uniforms:{}};
  material.onBeforeCompile(shader);
  return shader;
};

test('river fog composes with wet roads, reflection ribbons, facade hooks and PMREM caching',()=>{
  const fog=createHeightRiverFog(catalog);
  const road=createRoadWetness().apply(new THREE.MeshLambertMaterial());
  const water=createCityWater({material:new THREE.MeshLambertMaterial(),quality:'medium'});
  const library=createCityMaterialLibrary();
  const facade=library.create(0xffffff,{roughness:.8});
  const pmrem=new THREE.Texture();
  pmrem.mapping=THREE.CubeUVReflectionMapping;
  library.setEnvironmentBlend(pmrem,pmrem,.27);
  for(const material of [road,water.material,facade])fog.attach(new THREE.Mesh(undefined,material));
  facade.onBeforeCompile=shader=>{shader.uniforms.facadeAo={value:.91};};
  facade.customProgramCacheKey=()=> 'test-facade';
  assert.equal(facade.customProgramCacheKey(),'test-facade-city-dual-pmrem-v1');
  const shaders=[compile(road),compile(water.material),compile(facade,'standard')];
  assert.match(shaders[0].fragmentShader,/uRainWetness/);
  assert.ok(Object.keys(shaders[1].uniforms).some(name=>/arch.*(count|span)/i.test(name)));
  assert.equal(shaders[2].uniforms.facadeAo.value,.91);
  assert.equal(shaders[2].uniforms.cityEnvironmentBlend.value,.27);
  for(const shader of shaders){
    assert.equal(shader.uniforms.uCityFogStrength,shaders[0].uniforms.uCityFogStrength);
    assert.match(shader.vertexShader,/cameraPosition.y \+ dot\(viewMatrix\[1\]/);
    assert.match(shader.fragmentShader,/smoothstep\(0.82 \* cityFogFar, cityFogFar, length\(vCityFogEye\)\)/);
  }
  assert.equal(road.customProgramCacheKey(),'road-wetness-lambert-v1');
  assert.match(water.material.customProgramCacheKey(),/^city-water-/);
  fog.dispose();
  assert.equal(facade.customProgramCacheKey(),'test-facade-city-dual-pmrem-v1');
  assert.equal(compile(road).uniforms.uCityFogStrength,undefined);
  library.dispose();water.dispose();road.dispose();pmrem.dispose();
});

test('water-model height, weather, clock, rebasing and interior drive shared bounded uniforms',()=>{
  const fog=createHeightRiverFog(catalog);
  const material=new THREE.MeshLambertMaterial();
  fog.attach(new THREE.Mesh(undefined,material));
  const {uCityFogLevel:level,uCityFogStrength:strength,uCityFogTint:tint}=compile(material).uniforms;
  const values=[];
  for(const time of ['day','sunset','night']){
    const series=[];
    for(const weather of ['clear','mist','rain']){
      fog.sync({...pose,time,weather});
      assert.ok([strength.value,...tint.value].every(value=>Number.isFinite(value)&&value>=0&&value<=1.06));
      assert.ok(strength.value<=1);
      series.push(strength.value);
    }
    assert.ok(series[0]<series[1]&&series[1]<series[2]);
    values.push(series);
  }
  assert.ok(values[2].every((value,index)=>value<values[0][index]));
  for(const [originX,originZ] of [[0,0],[-4096,1024],[-3072,2048]]){
    const renderX=pose.x-originX,renderZ=pose.z-originZ;
    fog.sync({...pose,x:renderX+originX,z:renderZ+originZ});
    assert.equal(level.value,waterHeightAt(river,pose.x,pose.z));
  }
  fog.sync({...pose,interior:true});
  assert.equal(strength.value,0);
  fog.sync({...pose,blend:{a:'night',b:'day',weight:.5}});
  assert.ok(Math.abs(strength.value-(values[2][0]+values[0][0])/2)<1e-12);
  fog.dispose();material.dispose();
});

test('height adjustment is stronger near water and tapers to full fog at the radial cull bound',()=>{
  const {smoothstep,lerp}=THREE.MathUtils;
  for(const [near,far] of [[450,1600],[600,2100],[700,2600]]){
    const fog=(depth,horizontal,altitude)=>{
      const base=smoothstep(depth,near,far);
      const layer=1-smoothstep(altitude,8,88);
      return lerp(base+.79*base*(1-base)*(2*layer-1),1,smoothstep(horizontal,.82*far,far));
    };
    const depth=(near+far)/2;
    assert.ok(fog(depth,depth,0)>fog(depth,depth,120));
    assert.equal(fog(depth,far,120),1);
    assert.equal(fog(depth,far+32,0),1);
    assert.ok(fog(depth,far-.5,120)>.99999);
  }
});

test('ten world creation/disposal rounds release fog hook bindings and renderer ownership',async t=>{
  const previousDocument=globalThis.document, previousFetch=globalThis.fetch;
  const gradient={addColorStop(){}};
  const drawing=new Proxy({measureText:text=>({width:text.length*10})},{get:(obj,key)=>obj[key]??(()=>gradient)});
  globalThis.document={createElement:()=>({getContext:()=>drawing})};
  globalThis.fetch=async path=>new Response(readFileSync(new URL('../'+String(path).replace(/^\//,''),import.meta.url)));
  t.after(()=>{globalThis.fetch=previousFetch;if(previousDocument)globalThis.document=previousDocument;else delete globalThis.document;});
  const canvas={style:{},ownerDocument:{defaultView:{innerWidth:320,innerHeight:240}},width:320,height:240};
  const terrain={size:128,resolution:17,heights:Array(289).fill(32)};
  const manifest={schemaVersion:1,chunkSize:128,start:{x:64,z:64},chunks:{'0_0':{key:'0_0',ix:0,iz:0,terrain}}};
  const sourceModelFactory=async()=>({definitions:()=>[],evidence:()=>[],mapBuildings:()=>[],dispose(){}});
  for(let i=0;i<10;i++){
    let scene,disposals=0;
    const world=await createWorld({canvas,manifest,sourceModelFactory,waterBodies:catalog,rendererFactory:()=>({
      ...rendererFactory(),render(value){scene=value;},dispose(){disposals++;},
    })});
    try{
      world.render();
      const hooked=new Set();
      scene.traverse(({material})=>{
        for(const item of [material].flat()){
          if(item?.defines?.CITY_HEIGHT_RIVER_FOG_V1)hooked.add(item);
        }
      });
      assert.ok(hooked.size>0);
      world.dispose();
      assert.equal(disposals,1);
      for(const material of hooked){
        assert.equal(material.defines?.CITY_HEIGHT_RIVER_FOG_V1,undefined);
        assert.equal(material.onBeforeCompile,originalFogCompileHook(material));
      }
    }finally{world.dispose();}
  }
});
