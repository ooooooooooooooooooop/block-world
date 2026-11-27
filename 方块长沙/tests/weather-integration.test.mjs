import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {CITY_LIGHTING,createCityLighting,resolveCityLighting} from '../src/city-lighting.mjs';
import {createCityClouds} from '../src/city-clouds.mjs';
import {createCityWater} from '../src/city-water.mjs';
import {rainShelter} from '../src/city-weather.mjs';
import {createWalkSurfaceIndex,walkSurface,walkSurfaceAt} from '../src/walk-spaces.mjs';
import {applyPhotoFilter,normalizePhotoFilter} from '../src/photo-filters.mjs';

test('all nine combinations restore identical values in either change order',t=>{
 t.mock.method(THREE.PMREMGenerator.prototype,'fromScene',()=>({texture:new THREE.Texture(),dispose(){}}));
 t.mock.method(THREE.PMREMGenerator.prototype,'dispose',()=>{});
 const scene=new THREE.Scene(),sun=new THREE.DirectionalLight();
 scene.background=new THREE.Color();scene.fog=new THREE.Fog(0,600,2100);
 const lighting=createCityLighting(scene,sun,{renderer:{},materials:{setEnvironment(){}}});
 const clouds=createCityClouds(scene,{cloudCount:2});
 const water=createCityWater({material:new THREE.MeshLambertMaterial()});
 function read(time,weather){
  lighting.setTime(time,weather);clouds.setTime(time,weather);water.setTime(time,weather);
  return [sun.intensity,clouds.mesh.material.opacity,water.uniforms.uSkyTop.value.getHex(),water.material.customProgramCacheKey()];
 }
 const combinations=new Set();
 for(const [time,base] of Object.entries(CITY_LIGHTING)){
  assert.equal(resolveCityLighting(time),base);
  for(const weather of ['clear','mist','rain']){
   read('day',weather);const weatherFirst=read(time,weather);
   read(time,'clear');const timeFirst=read(time,weather);
   const palette=resolveCityLighting(time,weather);
   assert.deepEqual(timeFirst,weatherFirst);
   assert.deepEqual(timeFirst.slice(0,3),[palette.key,palette.cloud.opacity,palette.top]);
   combinations.add(JSON.stringify(timeFirst));
  }
 }
 assert.equal(combinations.size,9);
 assert.equal(lighting.evidence().environment.cachedModes.length,3);
 clouds.dispose();water.dispose();lighting.dispose();
});

test('coverage reads the existing indexed surfaces without changing support or obstacles',()=>{
 const deck=new THREE.PlaneGeometry(12,12);deck.rotateX(-Math.PI/2);
 const group=new THREE.Group(),bridge=new THREE.Mesh(deck);bridge.position.y=8;
 walkSurface(bridge,{id:'deck',kind:'native-bridge',priority:0});group.add(bridge);
 const entry={walkSurfaceIndex:createWalkSurfaceIndex(group)};
 const support=walkSurfaceAt([entry],0,0,8);
 const baseline=entry.walkSurfaceIndex.evidence();
 const eye=y=>({x:0,y,z:0});
 assert.equal(rainShelter(eye(2),null,[entry]),'bridge');
 assert.equal(rainShelter(eye(9.72),support,[entry]),'outdoor');
 assert.equal(rainShelter(eye(7.9),null,[entry]),'outdoor');
 assert.equal(rainShelter(eye(-5),null,[entry]),'outdoor');
 assert.equal(rainShelter(eye(2),{acoustics:{enclosure:'interior'}},[entry]),'interior');
 assert.equal(rainShelter({x:7,y:2,z:0},null,[entry]),'outdoor');
 assert.deepEqual(walkSurfaceAt([entry],0,0,8),support);
 assert.deepEqual(entry.walkSurfaceIndex.evidence(),baseline);
 entry.walkSurfaceIndex.dispose();deck.dispose();bridge.material.dispose();
});

test('actual capture routine freezes weather and restores the live canvas before encoding',async()=>{
 const source=readFileSync(new URL('../src/world.mjs',import.meta.url),'utf8');
 const captureSource=source.slice(source.indexOf('  function getLastCapture('),source.indexOf('  async function restore('));
 const factory=new Function('st',`
  let {renderer,canvas,camera}=st;
  const photoOptions={},player={x:1,z:1},npcs=[],routeLine=null,scene={},photoAim=null,cameraMode='first',timeMode='day',disposed=false;
  const findEntry=()=>true,updateCamera=()=>{},prepareFrame=()=>{},cityColourEvidence=()=>null,photoSubjects=()=>[],photoPeople=()=>[],currentPlace=()=>null;
  const placeBindings={observationAt:()=>null},resize=()=>renderer.setSize(200,100),render=()=>{};
  let weather='rain',photoMode=true,shadowDirty=false,lastCaptureEvidence=null,captureSequence=0,lastEncodedCapture=0;
  const captureEvidenceByBlob=new WeakMap(),{applyPhotoFilter,normalizePhotoFilter}=st;
  ${captureSource}
  return {capture,last:getLastCapture,clear:()=>{weather='clear';photoMode=false;}};
 `);
 const encoders=[];
 const sizes=[];
 const state={
  applyPhotoFilter,normalizePhotoFilter,
  renderer:{setSize:(...size)=>sizes.push(size),render(){}},
  camera:{updateProjectionMatrix(){}},
  canvas:{ownerDocument:{createElement:()=>({
   getContext:()=>({drawImage(){}}),
   toBlob(callback){encoders.push(callback);},
  })}},
 };
 const instance=factory(state),pending=instance.capture({width:500,height:400});
 assert.deepEqual(sizes,[[500,400,false],[200,100]]);
 instance.clear();
 encoders[0](new Blob(['png'],{type:'image/png'}));await pending;
 assert.equal(instance.last().weather,'rain');
 assert.equal(instance.last().time,'day');
 assert.equal(instance.last().filter,'none');
 assert.equal(sizes.length,2);

 const racing=factory({...state,applyPhotoFilter:(canvas,filter)=>{
  assert.deepEqual(sizes.at(-1),[200,100]);
  return filter==='none'?canvas:{toBlob:canvas.toBlob};
 }}),older=racing.capture({filter:'night-neon'});
 racing.clear();const newer=racing.capture();
 const png=new Blob(['png'],{type:'image/png'});
 const oldPng=new Blob(['older png'],{type:'image/png'});
 encoders[2](png);await newer;
 encoders[1](oldPng);await older;
 assert.equal(racing.last().weather,'clear');
 assert.equal(racing.last(png).filter,'none');
 assert.equal(racing.last(oldPng).weather,'rain');
 assert.equal(racing.last(oldPng).filter,'night-neon');
 racing.last(oldPng).filter='none';
 assert.equal(racing.last(oldPng).filter,'night-neon');
 assert.equal(racing.last(new Blob()),null);
});
