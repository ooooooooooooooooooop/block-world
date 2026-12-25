import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {cityFogComponents,cityFogDensity,createHeightRiverFog,gen5FogDensity,originalFogCompileHook,resolveSceneFogRange,RIVER_MIST_HEIGHT_METERS} from '../src/height-river-fog.mjs';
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
    const fog = shader.fragmentShader.indexOf('gl_FragColor.rgb = mix(cityFogColour');
    assert.ok(fog > shader.fragmentShader.indexOf('#include <opaque_fragment>'));
    assert.ok(fog < shader.fragmentShader.indexOf('#include <tonemapping_fragment>'));
    assert.ok(fog < shader.fragmentShader.indexOf('#include <colorspace_fragment>'));
    assert.match(shader.fragmentShader,/sampleCitySky\(cityFogDirection/);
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
  const {uCityFogLevel:level,uCityFogStrength:density}=compile(material).uniforms;
  const values=[];
  for(const time of ['day','sunset','night']){
    const series=[];
    for(const weather of ['clear','mist','rain']){
      fog.sync({...pose,time,weather});
      assert.ok(Number.isFinite(density.value)&&density.value>0);
      series.push(density.value);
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
  assert.equal(density.value,0);
  fog.sync({...pose,blend:{a:'night',b:'day',weight:.5}});
  assert.ok(Math.abs(density.value-(values[2][0]+values[0][0])/2)<1e-12);
  fog.dispose();material.dispose();
});

test('morning extinction is calibrated at 1.5 km with a 180 m scale height',()=>{
  const density=cityFogDensity({hour:8.5,time:'day',weather:'clear',blend:{a:'day',b:'day',weight:.5}});
  assert.equal(1-Math.exp(-density*1500),.35);
  assert.equal(cityFogDensity({time:'morning',weather:'clear'}),density);
  assert.ok(1-Math.exp(-density*1500*Math.exp(-1))<.15);
  const fog=createHeightRiverFog(catalog);
  const material=new THREE.MeshLambertMaterial();
  fog.attach(new THREE.Mesh(undefined,material));
  const shader=compile(material);
  assert.match(shader.fragmentShader,/vCityFogAltitude - uCityFogLevel\) \/ 180\.0/);
  assert.match(shader.fragmentShader,/float cityFogT = exp\(-uCityFogStrength \* cityFogDistance \* cityFogHeight\s*\n\s*- uCityFogMorning \* cityFogDistance \* cityFogLowHeight\)/);
  assert.match(shader.fragmentShader,/vCityFogAltitude - uCityFogLevel\) \/ uCityFogMistHeight/);
  assert.match(shader.fragmentShader,/pow\(cityFogForward, 12\.0\) \* uCityFogSolar/);
  assert.equal(shader.uniforms.uCityFogMorning.value,0);
  assert.equal(shader.uniforms.uCityFogMistHeight.value,RIVER_MIST_HEIGHT_METERS);
  assert.equal(RIVER_MIST_HEIGHT_METERS,28);
  fog.dispose();material.dispose();
});

test('morning inversion mist is confined to the lowest 28 m above the river in clear weather; mist/rain and next-gen5 stay untouched',()=>{
  const fog=createHeightRiverFog(catalog);
  const material=new THREE.MeshLambertMaterial();
  fog.attach(new THREE.Mesh(undefined,material));
  const shader=compile(material);
  const {uCityFogStrength:strength,uCityFogMorning:morning}=shader.uniforms;
  // Next-gen4 clears: 8.5h splits into 180 m base + 28 m morning excess summing to the original density
  fog.sync({...pose,hour:8.5,profileId:'next-gen4-preview'});
  const total=cityFogDensity({time:'day',weather:'clear',hour:8.5});
  const parts=cityFogComponents({time:'day',weather:'clear',hour:8.5});
  assert.ok(parts.morningExcessDensity>0);
  assert.equal(strength.value,parts.baseDensity);
  assert.equal(morning.value,parts.morningExcessDensity);
  assert.ok(Math.abs(strength.value+morning.value-total)<1e-12);
  assert.ok(Math.abs(strength.value-0.72*total)<1e-12);
  // 13h clear: no morning excess
  fog.sync({...pose,hour:13,profileId:'next-gen4-preview'});
  assert.equal(morning.value,0);
  assert.ok(Math.abs(strength.value-cityFogDensity({time:'day',weather:'clear',hour:13}))<1e-12);
  // Mist/rain keep the previous full-height morning boost (regression lock)
  for(const weather of ['mist','rain']){
    fog.sync({...pose,hour:8.5,weather,profileId:'next-gen4-preview'});
    assert.equal(morning.value,0);
    assert.ok(Math.abs(strength.value-cityFogDensity({time:'day',weather,hour:8.5}))<1e-12);
  }
  // next-gen5-dusk-preview keeps its full-height morning mist and extra river-mist factor
  fog.sync({...pose,hour:8.5,profileId:'next-gen5-dusk-preview'});
  assert.equal(morning.value,0);
  const gen5=gen5FogDensity({time:'day',weather:'clear',hour:8.5,profileId:'next-gen5-dusk-preview'});
  assert.equal(strength.value,gen5);
  assert.ok(gen5>total);
  // Low-layer average factor: aerial H1 (261 m) sees almost none of the morning excess, riverside R1 (43.6 m) keeps it
  const avg=(scale,cam,tgt,level=24)=>{const s=Math.max(0,cam-level)/scale,e=Math.max(0,tgt-level)/scale,d=Math.abs(e-s);return Math.exp(-Math.min(s,e))*(d<.001?1-.5*d:(1-Math.exp(-d))/d);};
  const h1=avg(28,261,40), r1=avg(28,43.6,40.6);
  assert.ok(h1*800*parts.morningExcessDensity<.01,'H1 morning excess veil at 800 m must stay under 1%');
  assert.ok(r1>3*h1);
  fog.dispose();material.dispose();
});

test('resolveSceneFogRange matches previous weather fog formulas and pushes clear-day near/far outward',()=>{
  const presets={low:{fogNear:450,fogFar:1600},medium:{fogNear:600,fogFar:2100},high:{fogNear:700,fogFar:2600},ultra:{fogNear:820,fogFar:3200}};
  for(const [tier,{fogNear,fogFar}] of Object.entries(presets)){
    // Regression lock: mist and rain equal the previous world.mjs syncWeatherFog formulas
    assert.deepEqual(resolveSceneFogRange({tier,weather:'rain',hour:13}),{near:Math.max(205,fogNear*.38),far:fogFar*.40});
    assert.deepEqual(resolveSceneFogRange({tier,weather:'mist',hour:13}),{near:fogNear*.48,far:fogFar*.72});
    // Clear outside daytime, or unknown hour, stays at the preset values
    assert.deepEqual(resolveSceneFogRange({tier,weather:'clear',hour:22}),{near:fogNear,far:fogFar});
    assert.deepEqual(resolveSceneFogRange({tier,weather:'clear'}),{near:fogNear,far:fogFar});
    // Clear daytime only moves the fog start/end outward (>= previous, i.e. more transparent)
    for(const hour of [8.5,13]){
      const range=resolveSceneFogRange({tier,weather:'clear',hour});
      assert.ok(range.near>=fogNear,`${tier} clear day near ${range.near} < ${fogNear}`);
      assert.ok(range.far>=fogFar,`${tier} clear day far ${range.far} < ${fogFar}`);
    }
    assert.deepEqual(resolveSceneFogRange({tier,weather:'clear',hour:13}),{near:Math.round(fogNear*1.15),far:Math.round(fogFar*1.15)});
  }
  // Unknown tier falls back to high; unknown weather behaves like clear
  assert.deepEqual(resolveSceneFogRange({tier:'potato',weather:'clear',hour:22}),{near:700,far:2600});
  assert.deepEqual(resolveSceneFogRange({tier:'high',weather:'storm',hour:22}),{near:700,far:2600});
});

test('WP-V0814-02: clear fog range transitions smoothly at 06:00/18:00, uses sky-halo forward scatter and converges rain/mist solar weight',()=>{
  // Smooth transition across 06:00 and 18:00 (no hard 15% step jump)
  for (const [hA, hB] of [[5 + 59 / 60, 6.0], [17 + 59 / 60, 18.0]]) {
    const a = resolveSceneFogRange({ tier: 'high', weather: 'clear', hour: hA });
    const b = resolveSceneFogRange({ tier: 'high', weather: 'clear', hour: hB });
    assert.ok(Math.abs(b.near - a.near) < 8, `near jump at ${hA}->${hB}: ${Math.abs(b.near - a.near)}`);
    assert.ok(Math.abs(b.far - a.far) < 16, `far jump at ${hA}->${hB}: ${Math.abs(b.far - a.far)}`);
  }
  // Exact endpoints outside smoothstep windows
  assert.deepEqual(resolveSceneFogRange({ tier: 'high', weather: 'clear', hour: 5.5 }), { near: 700, far: 2600 });
  assert.deepEqual(resolveSceneFogRange({ tier: 'high', weather: 'clear', hour: 6.5 }), { near: Math.round(700 * 1.15), far: Math.round(2600 * 1.15) });
  assert.deepEqual(resolveSceneFogRange({ tier: 'high', weather: 'clear', hour: 17.5 }), { near: Math.round(700 * 1.15), far: Math.round(2600 * 1.15) });
  assert.deepEqual(resolveSceneFogRange({ tier: 'high', weather: 'clear', hour: 18.5 }), { near: 700, far: 2600 });

  // Fragment shader removes hardcoded orange scatter and reuses bound uCityFogHaloColor + uCityFogSkyHorizon
  const fog = createHeightRiverFog(catalog);
  const material = new THREE.MeshLambertMaterial();
  fog.attach(new THREE.Mesh(undefined, material));
  const shader = compile(material);
  assert.doesNotMatch(shader.fragmentShader, /vec3\(1\.0,\s*0\.57,\s*0\.29\)/);
  assert.match(shader.fragmentShader, /mix\(uCityFogSkyHorizon,\s*uCityFogHaloColor,\s*0\.72\)/);

  // Solar forward scatter converges in mist (0.45x) and rain (0.14x) relative to clear
  const lowSun = new THREE.Vector3(0.95, 0.12, 0.28).normalize();
  fog.sync({ ...pose, weather: 'clear', sunDirection: lowSun, night: 0 });
  const clearSolar = shader.uniforms.uCityFogSolar.value;
  fog.sync({ ...pose, weather: 'mist', sunDirection: lowSun, night: 0 });
  const mistSolar = shader.uniforms.uCityFogSolar.value;
  fog.sync({ ...pose, weather: 'rain', sunDirection: lowSun, night: 0 });
  const rainSolar = shader.uniforms.uCityFogSolar.value;
  assert.ok(clearSolar > 0);
  assert.ok(Math.abs(mistSolar / clearSolar - 0.45) < 1e-6);
  assert.ok(Math.abs(rainSolar / clearSolar - 0.14) < 1e-6);

  fog.dispose();
  material.dispose();
});

test('linear custom materials can apply city fog at their own fog include',()=>{
  const fog=createHeightRiverFog();
  const material=new THREE.ShaderMaterial({fog:true,fragmentShader:'#include <fog_fragment>'});
  fog.attach(new THREE.Mesh(undefined,material));
  const shader={
    uniforms:{},
    vertexShader:'#include <fog_pars_vertex>\n#include <fog_vertex>',
    fragmentShader:'#include <fog_pars_fragment>\n#include <fog_fragment>',
  };
  material.onBeforeCompile(shader);
  assert.match(shader.fragmentShader,/mix\(cityFogColour, gl_FragColor.rgb, cityFogT\);\s*#endif\s*#if defined\(FOG_EXP2\)/);
  fog.dispose();material.dispose();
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
  const sourceModelFactory=async()=>({
    definitions:()=>[],destinationPoints:()=>[],ownsBuilding:()=>false,ownsPoi:()=>false,
    decorate(){},prepare:()=>[],releaseEntry(){},dispose(){},
  });
  for(let i=0;i<10;i++){
    let scene,disposals=0;
    const world=await createWorld({canvas,manifest,sourceModelFactory,waterBodies:catalog,rendererFactory:()=>({
      ...rendererFactory(),render(value){scene=value;},dispose(){disposals++;},
    })});
    try{
      assert.equal(world.getState().loading,false);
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
