import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createCityWeather} from '../src/city-weather.mjs';
import {disposeTree,mergeStaticMeshes} from '../src/world.mjs';

function compile(material) {
  const {vertexShader,fragmentShader}=THREE.ShaderLib.lambert;
  const shader={vertexShader,fragmentShader,uniforms:{}};
  material.onBeforeCompile(shader);
  return shader;
}

test('shared asphalt and paving shaders use the same weather and origin uniforms',t=>{
  const weather=createCityWeather(new THREE.Scene());
  const asphalt=weather.roadWetness.apply(new THREE.MeshLambertMaterial());
  const paving=weather.roadWetness.apply(new THREE.MeshLambertMaterial());
  t.after(()=>{weather.dispose();asphalt.dispose();paving.dispose();});
  const {vertexShader,fragmentShader,uniforms}=compile(asphalt);
  assert.equal(asphalt.customProgramCacheKey(),'road-wetness-lambert-v1');
  assert.equal(paving.customProgramCacheKey(),asphalt.customProgramCacheKey());
  assert.equal(compile(paving).uniforms.uRainWetness,uniforms.uRainWetness);
  assert.equal(compile(paving).uniforms.uRenderOrigin,uniforms.uRenderOrigin);
  for (const [mode,wetness] of [['clear',0],['mist',0],['rain',1],['mist',0],['rain',1],['clear',0]]) {
    weather.setWeather(mode);
    assert.strictEqual(uniforms.uRainWetness.value,wetness);
  }
  assert.match(vertexShader,/vWetRoadXZ = \(modelMatrix \* wetRoadPosition\)\.xz \+ uRenderOrigin;/);
  assert.match(fragmentShader,/float roughnessFactor = 1\.0;\s+if \(uRainWetness > 0\.0\) \{[^}]+diffuseColor\.rgb \*=[^}]+roughnessFactor = mix/);
  assert.match(fragmentShader,/if \(uRainWetness > 0\.0 && dotNL > 0\.0\) \{[^}]+directSpecular \+=/);
  assert.match(fragmentShader,/if \(uRainWetness > 0\.0\) \{[\s\S]*?outgoingLight \+= uRainWetness \* min\(sheen, vec3\(0\.12\)\);/);
  const point=new THREE.Vector2(3601.5,-692.25);
  for (const [x,z] of [[0,0],[3072,-1024],[4096,0]]) {
    const rebased=point.clone().sub(new THREE.Vector2(x,z));
    weather.roadWetness.setOrigin(x,z);
    assert.deepEqual(rebased.add(uniforms.uRenderOrigin.value),point);
  }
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
