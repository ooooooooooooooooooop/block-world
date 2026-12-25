import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createCityWeather,ROAD_DRYING_SECONDS} from '../src/city-weather.mjs';
import {createCityLighting} from '../src/city-lighting.mjs';
import {coverMaterial} from '../src/ground-cover.mjs';
import {disposeTree,mergeStaticMeshes} from '../src/world.mjs';
import {rendererFactory} from './helpers/city-route-world.mjs';

function compile(material) {
  const {vertexShader,fragmentShader}=THREE.ShaderLib.lambert;
  const shader={vertexShader,fragmentShader,uniforms:{}};
  material.onBeforeCompile(shader);
  return shader;
}

test('shared asphalt and paving shaders use the same weather and origin uniforms',t=>{
  const weather=createCityWeather(new THREE.Scene());
  const asphalt=weather.roadWetness.apply(new THREE.MeshLambertMaterial());
  const skyTop={value:new THREE.Color(0x5d9ecc)},skyHorizon={value:new THREE.Color(0xd0e6ed)};
  const paving=weather.roadWetness.apply(new THREE.MeshLambertMaterial(),{
    texture:'paving',uCitySunDirection:{value:new THREE.Vector3(0,1,0)},uCityNight:{value:0},
    uFacadeSkyTop:skyTop,uFacadeSkyHorizon:skyHorizon,
  });
  t.after(()=>{weather.dispose();asphalt.dispose();paving.dispose();});
  const {vertexShader,fragmentShader,uniforms}=compile(asphalt);
  assert.equal(asphalt.customProgramCacheKey(),'road-wetness-lambert-v1');
  assert.equal(paving.customProgramCacheKey(),asphalt.customProgramCacheKey());
  const pavingShader=compile(paving);
  assert.equal(pavingShader.uniforms.uRainWetness,uniforms.uRainWetness);
  assert.equal(pavingShader.uniforms.uRenderOrigin,uniforms.uRenderOrigin);
  assert.equal(pavingShader.uniforms.uFacadeSkyTop,skyTop);
  assert.equal(pavingShader.uniforms.uFacadeSkyHorizon,skyHorizon);
  assert.match(pavingShader.fragmentShader,/reflect\(-geometryViewDir, normal\)/);
  assert.match(pavingShader.fragmentShader,/reflectedSky = mix\(uFacadeSkyHorizon, uFacadeSkyTop,/);
  for (const [mode,wetness] of [['clear',0],['mist',0],['rain',1],['mist',0],['rain',1],['clear',0]]) {
    weather.setWeather(mode);
    if(mode!=='rain')weather.advance(ROAD_DRYING_SECONDS);
    else weather.advance(0.45);
    assert.strictEqual(uniforms.uRainWetness.value,wetness);
  }
  assert.match(vertexShader,/vWetRoadXZ = \(modelMatrix \* wetRoadPosition\)\.xz \+ uRenderOrigin;/);
  assert.match(fragmentShader,/float roughnessFactor = 1\.0;\s+if \(uRainWetness > 0\.0\) \{[^}]+diffuseColor\.rgb \*= 1\.0 - uRainWetness \* mix\(0\.28, 0\.36, wetFilm\);[^}]+roughnessFactor = mix/);
  assert.match(fragmentShader,/if \(uRainWetness > 0\.0\) \{[^}]+skyPuddle = smoothstep[^;]+levelness\);/);
  assert.match(fragmentShader,/if \(uRainWetness > 0\.0\) \{[^}]+sheen \+= puddleSky \* skyPuddle \* wetDistFade/);
  const stoneShader=pavingShader.fragmentShader;
  assert.match(stoneShader,/float roughnessFactor = 1\.0;\s+if \(uRainWetness > 0\.0\) \{[^}]+wetFilm = smoothstep\(0\.54, 0\.68, puddleNoise\)[^}]+diffuseColor\.rgb \*= 1\.0 - uRainWetness \* \(mix\(0\.33, 0\.44, wetFilm\)\s+\+ stoneJoint \* mix\(0\.13, 0\.07, wetFilm\)\)/);
  assert.match(stoneShader,/#include <envmap_fragment>\s+if \(uRainWetness > 0\.0\) \{[^}]+puddleSky = reflectedSky \* vec3\(0\.62, 0\.82, 1\.04\)[^}]+outgoingLight \+= uRainWetness \* wetFilm \* wetDistFade \* min\(sheen, vec3\(0\.34\)\)/);
  assert.equal([...stoneShader.matchAll(/outgoingLight \+=/g)].length,1);
  assert.match(fragmentShader,/if \(uRainWetness > 0\.0 && dotNL > 0\.0\) \{[^}]+directSpecular \+=/);
  assert.match(fragmentShader,/if \(uRainWetness > 0\.0\) \{[^}]+outgoingLight \+= uRainWetness \* min\(sheen, vec3\(0\.38\) \+ 0\.24 \* skyPuddle\);/);
  assert.match(fragmentShader,/wetFresnel = 0\.04 \+ 0\.96 \* pow\(1\.0 - saturate\(dot\(normal, geometryViewDir\)\), 2\.5\)/);
  assert.match(fragmentShader,/puddleGloss = \(1\.0 - roughnessFactor\) \* mix\(0\.20, 1\.0, wetFilm\)/);
  assert.match(fragmentShader,/sheen \+= reflectedSky \* \(0\.06 \+ 1\.55 \* wetFresnel\) \* puddleGloss/);
  const point=new THREE.Vector2(3601.5,-692.25);
  for (const [x,z] of [[0,0],[3072,-1024],[4096,0]]) {
    const rebased=point.clone().sub(new THREE.Vector2(x,z));
    weather.roadWetness.setOrigin(x,z);
    assert.deepEqual(rebased.add(uniforms.uRenderOrigin.value),point);
  }
});

test('rain updates the actual visible sky disc and star uniform and wet roads encode the puddle mask',t=>{
  const scene=new THREE.Scene();
  scene.background=new THREE.Color();
  const light=createCityLighting(scene,new THREE.DirectionalLight(),{
    renderer:rendererFactory(),materials:{setEnvironment(){}},
  });
  const weather=createCityWeather(scene,{quality:'high'});
  const road=weather.roadWetness.apply(new THREE.MeshLambertMaterial(),{reflections:true,texture:'asphalt'});
  t.after(()=>{weather.dispose();light.dispose();road.dispose();});
  const camera=new THREE.PerspectiveCamera();
  weather.setWeather('rain');
  weather.syncFrame(camera);
  const sky=scene.getObjectByName('city-sky').material;
  const celestial=sky.uniforms.uWeatherCelestialVisibility;
  assert.equal(celestial.value,0);
  assert.match(sky.fragmentShader,/disc \* mix\(2\.2, 1\.1, uNight\) \* uWeatherCelestialVisibility/);
  assert.match(sky.fragmentShader,/if \(uWeatherCelestialVisibility > 0\.5 && uNight/);
  weather.setWeather('clear');
  assert.equal(celestial.value,1);
  const {fragmentShader,uniforms}=compile(road);
  assert.match(fragmentShader,/gl_FragColor\.a = 1\.0-uRoadSSR\*uRainWetness\*puddleMask/);
  assert.match(fragmentShader,/if \(uRoadSSR < 0\.5\) outgoingLight/);
  weather.roadWetness.setScreenReflections(true);
  assert.equal(uniforms.uRoadSSR.value,1);
  weather.roadWetness.setScreenReflections(false);
  assert.equal(uniforms.uRoadSSR.value,0);
});

test('wet ground preserves ground-cover sampling and shares the rain switch',t=>{
  const weather=createCityWeather(new THREE.Scene());
  const array=new THREE.DataArrayTexture(new Uint8Array(4),1,1,1);
  array.userData.repeatMetres=8;
  const cover={size:1,cell:10,cells:new Uint8Array([2])};
  const ground=weather.roadWetness.apply(coverMaterial(array,cover,{originX:0,originZ:0}),{texture:'ground'});
  const road=weather.roadWetness.apply(new THREE.MeshLambertMaterial());
  t.after(()=>{ground.dispose();array.dispose();road.dispose();weather.dispose();});
  const {uniforms,fragmentShader}=compile(ground);
  assert.equal(uniforms.uRainWetness,compile(road).uniforms.uRainWetness);
  assert.match(ground.customProgramCacheKey(),/ground-cover-v2/);
  assert.match(fragmentShader,/texture\(coverArray,vec3\(/);
  assert.match(fragmentShader,/if \(uRainWetness > 0\.0\) \{[^}]+diffuseColor\.rgb \*= 1\.0 - uRainWetness \* mix\(0\.23, 0\.38, broadFilm\);/);
  assert.match(fragmentShader,/sheen \+= puddleSky \* skyPuddle \* wetDistFade/);
  assert.match(fragmentShader,/outgoingLight \+= uRainWetness \* min\(sheen, vec3\(0\.09\) \+ 0\.24 \* skyPuddle\)/);
  weather.setWeather('rain');
  assert.equal(uniforms.uRainWetness.value,0.25);
  weather.advance(0.45);
  assert.equal(uniforms.uRainWetness.value,1);
  weather.setWeather('clear');
  weather.advance(ROAD_DRYING_SECONDS);
  assert.equal(uniforms.uRainWetness.value,0);
});

test('ten road batch unloads release geometry and retain shared material until shutdown',()=>{
  const weather=createCityWeather(new THREE.Scene());
  const material=weather.roadWetness.apply(new THREE.MeshLambertMaterial());
  material.userData.worldShared=true;
  let materialDisposals=0;
  material.addEventListener('dispose',()=>materialDisposals++);
  for (let round=0;round<10;round++) {
    const group=new THREE.Group();
    let sourceDisposals=0, batchDisposals=0;
    for (let i=0;i<2;i++) {
      const geometry=new THREE.PlaneGeometry();
      geometry.addEventListener('dispose',()=>sourceDisposals++);
      group.add(new THREE.Mesh(geometry,material));
    }
    mergeStaticMeshes(group,material);
    assert.equal(sourceDisposals,2);
    assert.equal(group.children.length,1);
    group.children[0].geometry.addEventListener('dispose',()=>batchDisposals++);
    disposeTree(group);
    assert.equal(batchDisposals,1);
    assert.equal(materialDisposals,0);
  }
  material.dispose();
  weather.dispose();
  assert.equal(materialDisposals,1);
});

test('R4 雨夜湿路水洼抑制近场 SSR 锯齿棋盘格并平滑低频扰动核', t => {
  const weather = createCityWeather(new THREE.Scene(), { quality: 'high' });
  const paving = weather.roadWetness.apply(new THREE.MeshLambertMaterial(), {
    texture: 'paving',
    reflections: true,
    uCitySunDirection: { value: new THREE.Vector3(0, 1, 0) },
    uCityNight: { value: 1 },
    uFacadeSkyTop: { value: new THREE.Color(0x0c142b) },
    uFacadeSkyHorizon: { value: new THREE.Color(0x304266) },
  });
  t.after(() => { paving.dispose(); weather.dispose(); });
  const { fragmentShader } = compile(paving);
  assert.match(fragmentShader, /wetRoadNoise\(vWetRoadXZ \* vec2\(0\.38, 0\.34\)\)/);
  assert.match(fragmentShader, /wetRoadNoise\(vWetRoadXZ \* 1\.45/);
  assert.match(fragmentShader, /wetRoadNoise\(vWetRoadXZ \* 2\.35/);
  assert.match(fragmentShader, /float nearAnalyticWeight = 1\.0 - smoothstep\(24\.0, 48\.0, wetViewDist\)/);
  assert.match(fragmentShader, /puddleMask = wetFilm\*smoothstep\(24\.0,48\.0,puddleDist\)/);
  assert.doesNotMatch(fragmentShader, /vWetRoadXZ \* 5\.7/);
});
