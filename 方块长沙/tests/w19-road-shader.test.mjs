import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createRoadWetness} from '../src/city-surfaces.mjs';

function compile(material){
  const {vertexShader,fragmentShader}=THREE.ShaderLib.lambert;
  const shader={vertexShader,fragmentShader,uniforms:{}};
  material.onBeforeCompile(shader);
  return shader;
}

function makeSurface(){
  return {
    texture:'asphalt',
    reflections:true,
    uCitySunDirection:{value:new THREE.Vector3(0,1,0)},
    uCityNight:{value:1},
    uFacadeSkyTop:{value:new THREE.Color(0x101828)},
    uFacadeSkyHorizon:{value:new THREE.Color(0x203040)},
  };
}

test('w19: clear road skips wetRoadReflectedLights and restores it on rain',()=>{
  const road=createRoadWetness({quality:'high',mobile:false});
  const material=road.apply(new THREE.MeshLambertMaterial(),makeSurface());
  let updates=0;
  Object.defineProperty(material,'needsUpdate',{
    configurable:true,
    set(value){if(value)updates++;},
    get(){return updates>0;},
  });

  assert.equal(road.wetness,0);
  assert.equal(material.defines.CITY_ROAD_EMITTER_LIMIT,undefined);
  const dry=compile(material);
  assert.doesNotMatch(dry.fragmentShader,/wetRoadReflectedLights/);
  assert.doesNotMatch(dry.vertexShader,/vWetRoadY/);

  updates=0;
  road.setWeather('clear');
  assert.equal(updates,0);
  road.setWetness(0);
  assert.equal(updates,0);

  road.setWeather('rain');
  assert.equal(material.defines.CITY_ROAD_EMITTER_LIMIT,8);
  assert.equal(updates,1);
  const wet=compile(material);
  assert.match(wet.fragmentShader,/wetRoadReflectedLights/);
  assert.match(wet.vertexShader,/vWetRoadY/);
  assert.ok(dry.fragmentShader.length<wet.fragmentShader.length,
    `dry shader (${dry.fragmentShader.length}) should be shorter than wet shader (${wet.fragmentShader.length})`);

  updates=0;
  road.setWeather('rain');
  assert.equal(updates,0);
  road.setWetness(0.5);
  assert.equal(updates,0);

  road.setWeather('clear');
  assert.equal(material.defines.CITY_ROAD_EMITTER_LIMIT,undefined);
  assert.equal(updates,1);
  const dryAgain=compile(material);
  assert.doesNotMatch(dryAgain.fragmentShader,/wetRoadReflectedLights/);

  updates=0;
  road.setWetness(0.25);
  assert.equal(material.defines.CITY_ROAD_EMITTER_LIMIT,8);
  assert.equal(updates,1);

  material.dispose();
});
