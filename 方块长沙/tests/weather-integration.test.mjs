import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {CITY_LIGHTING,createCityLighting,resolveCityLighting} from '../src/city-lighting.mjs';
import {createCityClouds} from '../src/city-clouds.mjs';
import {createCityWater} from '../src/city-water.mjs';
import {makeBlockPerson} from '../src/character.mjs';
import {createPeopleBatch} from '../src/people-batch.mjs';
import {createPixelPalette} from '../src/pixel-surfaces.mjs';
import {createCitizenState,citizenActivity,citizenBehavior,holdCitizenActivity,releaseCitizenActivity} from '../src/citizen-state.mjs';
import {presetClock,readClock,PRESET_HOURS,wrapHour,advanceHour} from '../src/time-of-day.mjs';
import {rainShelter} from '../src/city-weather.mjs';
import {createWalkingStride} from '../src/camera-rig.mjs';
import {isHistoricAlley} from '../src/eye-level-streetscape.mjs';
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
  const fitPortrait=()=>{},syncNpcPoses=()=>{},findEntry=()=>true,updateCamera=()=>{},prepareFrame=()=>{},cityColourEvidence=()=>null,photoSubjects=()=>[],photoPeople=()=>[],currentPlace=()=>null;
  const placeBindings={observationAt:()=>null},resize=()=>renderer.setSize(200,100),render=()=>{};
  let weather='rain',photoMode=true,shadowDirty=false,lastCaptureEvidence=null,captureSequence=0,lastEncodedCapture=0;
  const captureEvidenceByBlob=new WeakMap(),{applyPhotoFilter,normalizePhotoFilter}=st;
  let hour=23.99;
  const getClockState=()=>({kind:'clock',hour,phase:'夜晚'});
  ${captureSource}
  return {capture,last:getLastCapture,clear:()=>{weather='clear';photoMode=false;hour=.01;}};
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
 assert.deepEqual(instance.last().timeOfDay,{hour:23.99,phase:'夜晚'});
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
 assert.equal(racing.last(png).timeOfDay.hour,.01);
 assert.equal(racing.last(oldPng).timeOfDay.hour,23.99);
 assert.equal(racing.last(oldPng).weather,'rain');
 assert.equal(racing.last(oldPng).filter,'night-neon');
 racing.last(oldPng).filter='none';
 assert.equal(racing.last(oldPng).filter,'night-neon');
 assert.equal(racing.last(new Blob()),null);
});


test('world pose sync caches queries and captures rain, handheld glow and group poses without a frame',async()=>{
 const source=readFileSync(new URL('../src/world.mjs',import.meta.url),'utf8');
 const section=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
 const factory=new Function('st',`
  const {THREE,makeBlockPerson,createPeopleBatch,createPixelPalette,createCitizenState,citizenActivity,citizenBehavior,
   holdCitizenActivity,releaseCitizenActivity,rainShelter,createWalkingStride,isHistoricAlley,
   applyPhotoFilter,normalizePhotoFilter,presetClock,readClock,PRESET_HOURS,wrapHour,advanceHour}=st;
  const worldRoot=new THREE.Group(),surfaces=createPixelPalette(),entries=new Map(),renders=[];
  const playerMade=makeBlockPerson(false,undefined,0,{surfaces}),player={x:1,y:0,z:1,groundY:0,yaw:0,pitch:0};
  worldRoot.add(playerMade.root);
  const person=makeBlockPerson({isNpc:true,surfaces,appearance:{nightGlow:true}}),citizen=createCitizenState('companion');
  const npc={...person,citizen,parts:[],gaitPhase:2,locomotion:'walk',road:{width:5,name:'test path'}};
  person.root.traverse(obj=>{if(obj.isMesh)npc.parts.push(obj);});
  worldRoot.add(npc.root);
  const npcs=[npc],npcId=n=>n.citizen.id,peopleBatch=createPeopleBatch({surfaces,idOf:npcId});
  const streetPresence=true,stride=createWalkingStride(),footsteps=[];
  worldRoot.add(peopleBatch.root);
  let disposed=false,spatialRevision=0,photoMode=false,photoOptions={},photoAim=null,photoAspect=1,cameraMode='third';
  let weather='clear',timeMode='day',cameraShelter='outdoor',playerUnderBridge=false,renderOriginX=0,renderOriginZ=0;
  let shadowDirty=false,casterChanged=false,moveVelocity={},framing=null,support=null,shelterReads=0,sceneryReads=0;
  let facadeGlowCurrent=0,facadeGlowFrom=0,facadeGlowTarget=0,facadeGlowElapsed=0,facadeGlowDuration=0;
  const npcGlowThreshold=.02,keyAt=(x,z)=>Math.floor(x/10),findEntry=()=>true;
  const authoredSurface=()=>{shelterReads++;return support;};
  const citizenScenery=()=>{sceneryReads++;return {region:'park',target:null};};
  let clock=presetClock('day'),clockSample=null,photoClock=null;
  const service={setTime(){},setWeather(){},syncFrame(){},setLightingSample(){},
   setTimeOfDay(hour,weather){return {hour,weather,time:'night',phase:'夜晚',glow:{facade:1,npc:1}};}};
  const observations=[];
  const traffic=service,archLighting=null,riverBoats=service,heritageKit=service,sourceModelKit=service,
   lighting=service,cityWater=service,cityClouds=service,streetscapeKit=service,wuyiKit=service,environmentKit=service,
   streetLighting=service,cityBuildingKit=null,cityWeather=service;
  const isWeatherMode=mode=>['rain','clear','mist'].includes(mode);
  const syncWeatherFog=()=>{},syncWeatherShelter=()=>{},notifyState=()=>observations.push(getClockState()),resize=()=>{},updateCamera=()=>{};
  const portraitFraming=value=>(framing=value),interactionReachability=()=>({allowed:true});
  const scene={},routeLine=null,camera={fov:65,updateProjectionMatrix(){}};
  const riding=()=>false,baseFov=65;
  let bikeFov=0,bikeView=0;
  const inspect=()=>({
   umbrella:person.root.getObjectByName('umbrella').visible,glow:person.root.getObjectByName('hand-glow').visible,
   parts:peopleBatch.evidence().count,expected:npc.root.visible?npc.parts.filter(p=>p.userData.renderEnabled!==false).length:0,
  });
  const renderer={compile(){},setSize(){},render(){renders.push(inspect());}};
  const canvas={ownerDocument:{createElement:()=>({
   getContext:()=>({drawImage(){}}),toBlob:cb=>cb(new Blob(['png'],{type:'image/png'})),
  })}};
  const prepareFrame=()=>syncNpcBatch(),render=()=>{prepareFrame();renderer.render();};
  const cityColourEvidence=()=>null,photoSubjects=()=>[],photoPeople=()=>[],currentPlace=()=>null;
  const placeBindings={observationAt:()=>null},captureEvidenceByBlob=new WeakMap();
  let captureSequence=0,lastEncodedCapture=0,lastCaptureEvidence=null;
  ${section('  let peopleDirty','  const playerMade')}
  ${section('  function npcEnvironment','  function updateNpcs')}
  ${section('  function setWeather','  function setQuality')}
  ${section('  function getClockState','  function setPhotoView')}
  ${section('  function getLastCapture','  async function restore')}
  return {npc,setWeather,setTime,setTimeFlow,setTimeOfDay,setPhotoMode,getClockState,capture,renders,observations,inspect,framing:()=>framing,
   refresh:(floor)=>npcEnvironment(npc,floor),reads:()=>[shelterReads,sceneryReads],revise:()=>spatialRevision++,
   support:floor=>{support=floor;}};
 `);
 const world=factory({THREE,makeBlockPerson,createPeopleBatch,createPixelPalette,createCitizenState,citizenActivity,citizenBehavior,
  holdCitizenActivity,releaseCitizenActivity,rainShelter,createWalkingStride,isHistoricAlley,
  applyPhotoFilter,normalizePhotoFilter,presetClock,readClock,PRESET_HOURS,wrapHour,advanceHour});
 const {npc}=world,activity=structuredClone(npc.citizen.activity),phase=npc.citizen.phase;
 world.setWeather('rain');world.setTime('night');
 await world.capture();
 assert.deepEqual(world.renders[0],{umbrella:true,glow:true,parts:world.renders[0].expected,expected:world.renders[0].expected});
 assert.ok(world.renders[0].parts>0);
 assert.deepEqual(world.reads(),[1,1]);
 world.setPhotoMode(true,{view:'selfie',pose:'stand',companionId:npc.citizen.id});
 assert.equal(world.inspect().umbrella,false);
 assert.equal(world.inspect().glow,false);
 assert.ok(world.framing().height<2.5);
 await world.capture({hideNpcs:true});
 assert.equal(world.renders.at(-2).parts,0);
 assert.equal(world.renders.at(-2).expected,0);
 assert.ok(world.renders.at(-1).parts>0);
 world.setPhotoMode(true,{hideNpcs:true});
 await world.capture();
 assert.equal(world.renders.at(-1).parts,0);
 world.setPhotoMode(false);
 world.setTime('day');
 await world.capture();
 assert.equal(world.renders.at(-2).glow,false);
 assert.equal(world.renders.at(-2).umbrella,true);
 assert.equal(world.renders.at(-2).parts,world.renders.at(-2).expected);
 assert.equal(npc.citizen.phase,phase);
 assert.deepEqual({...npc.citizen.activity,heading:null},activity);
 assert.equal(npc.gaitPhase,2);
 assert.deepEqual(world.reads(),[1,1]);
 npc.root.position.x=.25;world.refresh();
 assert.deepEqual(world.reads(),[2,1]);
 npc.citizen.phase+=.26;world.refresh();
 assert.deepEqual(world.reads(),[3,1]);
 npc.citizen.phase+=1;world.refresh();
 assert.deepEqual(world.reads(),[4,2]);
 const interior={id:'interior',acoustics:{enclosure:'interior'}};
 world.support(interior);assert.equal(world.refresh(interior).shelter,'interior');
 world.revise();world.refresh();assert.deepEqual(world.reads(),[5,3]);
 npc.root.position.x=10;world.refresh();assert.deepEqual(world.reads(),[6,4]);
 world.setWeather('clear');world.setWeather('rain');assert.deepEqual(world.reads(),[7,4]);
 await world.capture();assert.equal(world.renders.at(-2).umbrella,false);

 world.setTimeOfDay(23.99);world.setTimeFlow(true);
 const roaming=world.getClockState();
 world.setPhotoMode(true);
 assert.deepEqual(world.getClockState(),roaming);
 world.setTime('sunset');world.setWeather('mist');
 world.setPhotoMode(true,{hideNpcs:true});
 assert.deepEqual(world.getClockState({roaming:true}),roaming);
 const observations=world.observations.length;
 world.setPhotoMode(false);
 assert.deepEqual(world.observations.slice(observations),[roaming]);
 assert.deepEqual(world.getClockState(),roaming);
});
