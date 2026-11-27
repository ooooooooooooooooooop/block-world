import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createCityWeather,isWeatherMode} from '../src/city-weather.mjs';

test('rain uses one lazy, fixed instanced batch across quality and shelter changes',()=>{
 const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(),weather=createCityWeather(scene);
 for(const mode of ['clear','mist','rain'])assert.equal(isWeatherMode(mode),true);
 for(const mode of [null,undefined,{},'Rain','constructor','__proto__'])assert.equal(isWeatherMode(mode),false);
 weather.setWeather('mist');weather.setWeather('constructor');assert.equal(scene.children.length,0);
 weather.setWeather('rain');
 const [mesh]=scene.children,seed=mesh.geometry.getAttribute('aRainSeed');
 assert.equal(seed.count,768);
 assert.equal(mesh.geometry.index.count,6);
 assert.equal(mesh.castShadow,false);
 assert.equal(mesh.material.side,THREE.FrontSide);
 assert.equal(mesh.material.transparent,true);
 assert.equal(mesh.material.depthTest,true);
 assert.equal(mesh.material.depthWrite,false);
 assert.deepEqual(mesh.userData,{decorativeVisual:true,estimated:true});
 for(const [quality,count] of [['low',192],['medium',384],['high',768]]){
  weather.setQuality(quality);assert.equal(mesh.geometry.instanceCount,count);
  assert.equal(weather.evidence().drawCalls,1);
 }
 weather.syncFrame(camera,0,0,'interior');assert.equal(weather.evidence().drawCalls,0);
 weather.syncFrame(camera,0,0,'bridge');weather.advance(.075);weather.syncFrame(camera,0,0,'bridge');
 assert.ok(Math.abs(mesh.material.uniforms.uNearRain.value-.575)<1e-12);
 weather.advance(.075);weather.syncFrame(camera,0,0,'bridge');
 assert.ok(Math.abs(mesh.material.uniforms.uNearRain.value-.15)<1e-12);
 weather.syncFrame(camera);weather.advance(.15);weather.syncFrame(camera);
 assert.equal(mesh.material.uniforms.uNearRain.value,1);
 weather.setWeather('clear');assert.equal(weather.evidence().drawCalls,0);
 weather.setWeather('rain');assert.equal(scene.children.length,1);
 assert.equal(mesh.geometry.getAttribute('aRainSeed'),seed);
 let releases=0;
 mesh.geometry.addEventListener('dispose',()=>releases++);
 mesh.material.addEventListener('dispose',()=>releases++);
 weather.dispose();weather.dispose();weather.setWeather('rain');
 assert.equal(releases,2);assert.equal(scene.children.length,0);
});

test('rain phase survives a 2048 metre rebase and a full animation cycle',()=>{
 const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(),weather=createCityWeather(scene);
 weather.setWeather('rain');
 camera.position.set(2050.125,28.25,-2049.5);
 weather.syncFrame(camera);
 const uniforms=scene.children[0].material.uniforms,phase=uniforms.uPhase.value.toArray();
 camera.position.x-=2048;camera.position.z+=2048;
 weather.advance(56);weather.syncFrame(camera,2048,-2048);
 assert.deepEqual(uniforms.uPhase.value.toArray(),phase);
 assert.equal(uniforms.uTime.value,0);
 weather.dispose();
});
