import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createBuildingGeometry,createBuildingKit} from '../src/building-facade.mjs';
import {resolveBuildingDimensions} from '../src/building-dimensions.mjs';
import {FACADE_CONTACT_AO,FACADE_CONTACT_BIAS,facadeContactDarkening} from '../src/building-facade-look.mjs';
import {BUILDING_SURFACE} from '../src/building-roofs.mjs';
import {resolveCityLighting} from '../src/city-lighting.mjs';
import {createCityWater,WATER_PALETTE} from '../src/city-water.mjs';
import {createCityWeather,ROAD_DRYING_SECONDS} from '../src/city-weather.mjs';
import {createPixelPalette} from '../src/pixel-surfaces.mjs';
import {sampleTimeOfDay} from '../src/time-of-day.mjs';
import {mergeStaticMeshes} from '../src/world.mjs';
import {createWuyiKit} from '../src/wuyi.mjs';

function compile(material) {
  const {vertexShader,fragmentShader}=THREE.ShaderLib.lambert;
  const shader={vertexShader,fragmentShader,uniforms:{}};
  material.onBeforeCompile(shader);
  return shader;
}

const camera={x:1024,y:13,z:-2048};
function wuyiWithCanvas(options) {
  const previous=globalThis.document;
  globalThis.document={createElement(){
    const canvas={};
    const context=new Proxy({canvas},{get:(target,key)=>target[key]??(()=>{})});
    canvas.getContext=()=>context;
    return canvas;
  }};
  try{return createWuyiKit(options);}
  finally{
    if(previous===undefined)delete globalThis.document;
    else globalThis.document=previous;
  }
}

function emitter(distance,{surfaceY=11,moving=false,color=0xff4dcf}={}) {
  return {x:camera.x+distance,y:surfaceY+3,z:camera.z,surfaceY,moving,color};
}

for(const mobile of [false,true]){
  test(`wet light slots and live quality changes on ${mobile?'mobile':'desktop'}`,t=>{
    const scene=new THREE.Scene(),weather=createCityWeather(scene,{quality:'low',mobile});
    const road=weather.roadWetness;
    const sun={uCitySunDirection:{value:new THREE.Vector3(0,1,0)},uCityNight:{value:1}};
    const prepareOutdoorRoad=(material,texture)=>road.apply(material,{texture,reflections:true,...sun});
    const material=prepareOutdoorRoad(new THREE.MeshLambertMaterial(),'asphalt');
    const wuyi=wuyiWithCanvas({prepareOutdoorRoad});
    t.after(()=>{weather.dispose();material.dispose();wuyi.dispose();});
    const dry=compile(material);
    assert.doesNotMatch(dry.fragmentShader,/uRoadEmitterCount/);
    assert.match(dry.fragmentShader,/wetFresnel/);
    assert.equal(road.emitterLimit,0);
    weather.setWeather('rain');
    const rainDraws=scene.children.length;
    for(const [quality,limit,range] of [['medium',mobile?2:4,48],['high',mobile?4:8,72]]){
      weather.setQuality(quality);
      const {uniforms,fragmentShader,vertexShader}=compile(material);
      assert.equal(material.defines.CITY_ROAD_EMITTER_LIMIT,limit);
      assert.equal(wuyi.asphalt.defines.CITY_ROAD_EMITTER_LIMIT,limit);
      assert.equal(compile(wuyi.asphalt).uniforms.uRoadEmitters,uniforms.uRoadEmitters);
      const sources=Array.from({length:10},(_,i)=>emitter(9+i));
      const car=emitter(4,{moving:true,color:0xff3030}),bridge=emitter(2,{surfaceY:16});
      road.syncEmitters(camera,11,1,[bridge,car,emitter(1),...sources],source=>source.x!==camera.x+1);
      assert.equal(uniforms.uRoadEmitterCount.value,limit);
      assert.equal(uniforms.uRoadEmitters.value[0].x,quality==='high'?car.x:sources[0].x);
      assert.equal(uniforms.uRoadEmitters.value[0].w,11);
      road.syncEmitters(camera,11,1,[emitter(range-1),emitter(range),bridge]);
      assert.equal(uniforms.uRoadEmitterCount.value,1);
      const edgeGain=uniforms.uRoadEmitterColors.value[0].x;
      road.syncEmitters(camera,11,1,[emitter(8)]);
      assert.ok(uniforms.uRoadEmitterColors.value[0].x>edgeGain);
      const signRange=mobile?range:quality==='high'?138:90;
      const sign={...emitter(signRange-1,{color:0x875cff}),facingX:-1};
      road.syncEmitters(camera,11,1,[sign,{...sign,x:sign.x+1},{...sign,x:sign.x-1,surfaceY:15}]);
      assert.equal(road.reflectionRange,signRange);
      assert.equal(uniforms.uRoadEmitterCount.value,1);
      assert.equal(uniforms.uRoadEmitters.value[0].x,sign.x);
      assert.ok(uniforms.uRoadEmitterColors.value[0].z>uniforms.uRoadEmitterColors.value[0].x);
      road.syncEmitters(camera,11,1,[...sources,sign,car]);
      assert.equal(uniforms.uRoadEmitterCount.value,limit);
      assert.equal(uniforms.uRoadEmitters.value[0].x,sign.x);
      if(!mobile&&quality==='high'){
        const cyan={...sign,x:sign.x-6,color:0x3ee4ff};
        road.syncEmitters(camera,11,1,[...sources,sign,cyan,{...cyan,y:cyan.y+2}]);
        assert.equal(uniforms.uRoadEmitters.value[0].x,cyan.x);
        assert.equal(uniforms.uRoadEmitters.value[1].x,sign.x);
      }
      road.syncEmitters(camera,11,0,sources);
      assert.equal(uniforms.uRoadEmitterCount.value,0);
      road.setOrigin(1024,-2048);
      assert.deepEqual(uniforms.uRenderOrigin.value.toArray(),[1024,-2048]);
      assert.match(vertexShader,/vWetRoadY = \(modelMatrix \* wetRoadPosition\)\.y/);
      assert.match(fragmentShader,/smoothstep\(0\.55, 1\.35, abs\(vWetRoadY - light\.w\)\)/);
      assert.match(fragmentShader,/uRainWetness \* reflectionFilm[^\n]+\s+\* wetRoadReflectedLights/);
      assert.equal(scene.children.length,rainDraws);
      assert.equal(scene.getObjectsByProperty('isPointLight',true).length,0);
    }
    weather.setQuality('low');
    assert.equal(material.defines.CITY_ROAD_EMITTER_LIMIT,undefined);
    assert.doesNotMatch(compile(material).fragmentShader,/wetRoadReflectedLights/);
  });
}

test('rain stops immediately and both wet road layers fade to dry',t=>{
  const scene=new THREE.Scene(),weather=createCityWeather(scene);
  const road=weather.roadWetness;
  const material=road.apply(new THREE.MeshLambertMaterial(),{texture:'test',reflections:true,
    uCitySunDirection:{value:new THREE.Vector3(0,1,0)},uCityNight:{value:1}});
  t.after(()=>{weather.dispose();material.dispose();});
  const {uRainWetness,uRoadEmitterCount}=compile(material).uniforms;
  road.syncEmitters(camera,11,1,[emitter(8)]);
  assert.equal(uRoadEmitterCount.value,0);
  assert.equal(uRainWetness.value,0);
  weather.setWeather('rain');
  assert.equal(uRainWetness.value,0.25);
  weather.advance(0.45);
  assert.equal(uRainWetness.value,1);
  weather.setWeather('mist');
  assert.equal(weather.evidence().drawCalls,0);
  assert.equal(uRainWetness.value,1);
  weather.advance(ROAD_DRYING_SECONDS/2);
  assert.equal(uRainWetness.value,.5);
  road.syncEmitters(camera,11,1,[emitter(8)]);
  assert.equal(uRoadEmitterCount.value,1);
  weather.setWeather('clear');
  assert.equal(uRainWetness.value,.5);
  weather.advance(ROAD_DRYING_SECONDS/2);
  road.syncEmitters(camera,11,1,[emitter(8)]);
  assert.equal(uRainWetness.value,0);
  assert.equal(uRoadEmitterCount.value,0);
  weather.setWeather('rain');
  assert.equal(uRainWetness.value,0.25);
  weather.advance(0.45);
  assert.equal(uRainWetness.value,1);
});

test('Xiangjiang keeps separate morning and midday colors and moving solar glint',t=>{
  const scene=new THREE.Scene();
  const water=createCityWater({material:new THREE.MeshLambertMaterial(),rippleParent:scene});
  t.after(()=>water.dispose());
  const {uniforms}=water;
  const samples=[8.5,12.5,13.5].map(hour=>{
    water.setLightingSample(sampleTimeOfDay(hour,'clear',resolveCityLighting));
    return {shallow:uniforms.uWaterShallow.value.clone(),deep:uniforms.uWaterDeep.value.clone(),
      power:uniforms.uGlintPower.value,strength:uniforms.uGlintStrength.value,sun:uniforms.uSunDir.value.clone()};
  });
  assert.equal(samples[0].shallow.getHex(),WATER_PALETTE.morning.shallow);
  assert.equal(samples[0].deep.getHex(),WATER_PALETTE.morning.deep);
  assert.equal(samples[1].shallow.getHex(),WATER_PALETTE.day.shallow);
  assert.equal(samples[1].deep.getHex(),WATER_PALETTE.day.deep);
  assert.ok(samples[0].strength>samples[1].strength&&samples[1].strength>.3);
  assert.ok(samples[0].power>samples[1].power&&samples[2].strength>.3);
  assert.ok(samples[0].shallow.g>samples[0].deep.g);
  assert.ok(samples[1].deep.g>samples[1].deep.r);
  assert.ok(samples[1].sun.y>samples[0].sun.y);
  assert.ok(samples[2].sun.distanceTo(samples[1].sun)>.01);
  for(const [quality,layers] of [['low',1],['medium',2],['high',3]]){
    water.setQuality(quality);
    const {fragmentShader}=compile(water.material);
    assert.equal(water.evidence().waveLayers,layers);
    assert.equal(water.evidence().bankLights,layers>1);
    assert.match(fragmentShader,/cameraPosition - vWaterPosition/);
    assert.match(fragmentShader,/wHalfVec = wV \+ uSunDir/);
    assert.match(fragmentShader,/wStreak \* pow\(wAlignment/);
    assert.match(fragmentShader,/wDepthBlend = 1\.0 - exp\(.*wShoreBlend/);
    assert.match(fragmentShader,/wDepthBlend,1\.0-exp\(-shore\*0\.12\)/);
  }
  assert.deepEqual(scene.children,[water.rippleMesh]);
  assert.equal(water.rippleMesh.visible,false);
});

test('wall contact follows supported wall and foundation heights without changing RGB or batch count',t=>{
  const surfaces=createPixelPalette();
  const baseline=createBuildingKit({surfaces,enhancedFacades:true});
  const kit=createBuildingKit({surfaces,enhancedFacades:true,contactQuality:'medium'});
  const scene=new THREE.Scene(),entry={originX:1024,originZ:0};
  const building={id:'wall',height:12,polygon:[[1026,2],[1036,2],[1036,8],[1026,8]],
    assetSource:{key:'way/wall',tags:{building:'apartments','building:levels':'3'}}};
  const ground=(x)=>10-(x-1026)*.1;
  function make(factory,record=building){
    const dimensions=resolveBuildingDimensions(record);
    return factory.create(record,createBuildingGeometry(record,entry,dimensions).geometry,10,entry,dimensions,{sampleGround:ground});
  }
  const original=make(baseline),wall=make(kit),raised=make(kit,{...building,
    assetSource:{...building.assetSource,tags:{...building.assetSource.tags,min_height:'3'}}});
  t.after(()=>{original.geometry.dispose();scene.traverse(node=>node.geometry?.dispose());kit.dispose();baseline.dispose();surfaces.dispose();});
  const {position,color,surfaceRole,facadeContactHeight}=wall.geometry.attributes;
  assert.deepEqual(color.array,original.geometry.attributes.color.array);
  assert.deepEqual(position.array,original.geometry.attributes.position.array);
  assert.ok(raised.geometry.attributes.facadeContactHeight.array.every(value=>value===0));
  let foundation=0;
  for(let i=0;i<position.count;i++){
    const role=surfaceRole.getX(i),height=facadeContactHeight.getX(i);
    if(role===BUILDING_SURFACE.WALL||role===BUILDING_SURFACE.FOUNDATION){
      const groundY=ground(entry.originX+position.getX(i));
      assert.ok(Math.abs(height-(FACADE_CONTACT_BIAS+10+position.getY(i)-groundY))<1e-5);
      if(role===BUILDING_SURFACE.FOUNDATION)foundation++;
    }else assert.equal(height,0);
  }
  assert.ok(foundation>0);
  const shader=compile(wall.material);
  assert.match(shader.fragmentShader,/indirectDiffuse \*= 1\.0 - contactAO/);
  assert.match(shader.fragmentShader,/cityFrameRelief = cityDetailFade/);
  for(const quality of ['low','medium','high']){
    kit.setQuality(quality);
    const {depth,strength,trim}=FACADE_CONTACT_AO[quality];
    assert.deepEqual(shader.uniforms.uFacadeContact.value.toArray(),[depth,strength,trim]);
    assert.ok(depth>=.35&&depth<=.70);
    const min=quality==='low'?.06:.08,max=quality==='low'?.12:.18;
    const root=facadeContactDarkening(FACADE_CONTACT_BIAS,quality);
    assert.ok(root>=min&&root<=max);
    const middle=facadeContactDarkening(FACADE_CONTACT_BIAS+depth/2,quality);
    assert.ok(middle>0&&middle<root);
    assert.equal(facadeContactDarkening(FACADE_CONTACT_BIAS+depth+.001,quality),0);
    assert.equal(facadeContactDarkening(0,quality),0);
  }
  const expectedContact=[...facadeContactHeight.array,...raised.geometry.attributes.facadeContactHeight.array];
  const expectedColors=[...color.array,...raised.geometry.attributes.color.array];
  scene.add(wall,raised);
  mergeStaticMeshes(scene,wall.material);
  assert.equal(scene.children.length,1);
  assert.deepEqual([...scene.children[0].geometry.attributes.facadeContactHeight.array],expectedContact);
  assert.deepEqual([...scene.children[0].geometry.attributes.color.array],expectedColors);
  assert.equal(scene.getObjectsByProperty('isPointLight',true).length,0);
});
