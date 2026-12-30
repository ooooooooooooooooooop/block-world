import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { advanceHour, formatClockHour, presetClock, readClock, realtimeHourFromDate, REALTIME_TIME_SCALE, DAY_LENGTH_SECONDS, sampleTimeOfDay } from '../src/time-of-day.mjs';
import { resolveCityLighting, setCelestialDirection } from '../src/city-lighting.mjs';
import { makeBlockPerson } from '../src/character.mjs';
import { createCityMaterialLibrary } from '../src/city-materials.mjs';
import { createPeopleBatch } from '../src/people-batch.mjs';
import { createPixelPalette } from '../src/pixel-surfaces.mjs';
import { createRiverBoatSystem } from '../src/river-boats.mjs';
import { Color, CubeUVReflectionMapping, Group, Texture } from 'three';

const sample = (hour, weather = 'clear') => sampleTimeOfDay(hour, weather, resolveCityLighting);
const close = (a,b,epsilon=1e-9) => assert.ok(Math.abs(a-b)<epsilon, `${a} vs ${b}`);

test('One real hour completes a city day; hours and save values normalize', () => {
  assert.equal(DAY_LENGTH_SECONDS,3600);
  assert.equal(REALTIME_TIME_SCALE,24);
  close(advanceHour(0,150),1);
  close(advanceHour(13,3600),13);
  close(advanceHour(23+59/60,5),1/60);
  assert.equal(formatClockHour(23+59/60),'23:59');
  assert.equal(formatClockHour(1/60),'00:01');
  for (const [time,hour] of [['day',12],['sunset',17.5],['night',21]]) {
    assert.deepEqual(readClock({time}),{kind:'preset',hour,playing:false});
    assert.deepEqual(readClock({time,clockV1:{kind:'clock',hour:NaN,playing:true}}),presetClock(time));
  }
  assert.deepEqual(readClock({time:'night',clockV1:{kind:'clock',hour:-.25,playing:true}}),{kind:'clock',hour:23.75,playing:true});
  assert.deepEqual(readClock({time:'constructor'}),presetClock('day'));
});

test('the realtime clock samples the local wall clock directly at 1:24', t => {
  const date = (hour,minute,second=0,ms=0) => new Date(2026,11,7,hour,minute,second,ms);
  for (const hour of [0,8,23]) {
    for (const [minute,second,expected] of [[0,0,0],[15,0,6],[30,0,12],[45,0,18],[52,30,21]]) {
      const now = date(hour,minute,second);
      close(realtimeHourFromDate(now),expected);
      close(realtimeHourFromDate(now.getTime()),expected);
    }
  }
  close(realtimeHourFromDate(date(23,59,59,500)),24-1/300);
  t.mock.timers.enable({apis:['Date'],now:date(12,15)});
  assert.deepEqual(readClock(),{kind:'realtime',hour:6,playing:true});
  t.mock.timers.setTime(date(12,52,30).getTime());
  assert.deepEqual(readClock({clockV1:{kind:'realtime',hour:2,playing:false}}),
    {kind:'realtime',hour:21,playing:true});
});

test('control points blend in linear-sRGB and hand over the directional key at zero energy', () => {
  const halfway = sample(7);
  const expected = new Color(resolveCityLighting('sunset').top).lerp(new Color(resolveCityLighting('morning').top),.5);
  assert.ok(halfway.palette.top.equals(expected));
  for (const h of [5,5.25,5.5,18.5,18.75,19]) {
    assert.equal(sample(h).palette.key,0);
    assert.equal(sample(h).palette.haloStrength,0);
    assert.equal(sample(h).palette.sunsetBand,0);
  }
  assert.ok(sample(5.51).palette.sunsetBand>0);
  assert.ok(sample(18.49).palette.sunsetBand>0);
  assert.ok(sample(18.49).palette.key>0);
  assert.ok(sample(19.01).palette.key>0);
  assert.ok(sample(21).palette.key<sample(12).palette.key);
  assert.equal(sample(5.5).phase,'黎明');
  assert.equal(sample(12).phase,'正午');
  assert.equal(sample(19).phase,'蓝调时分');
});

function pmremWeights({a,b,weight}) {
  const result={day:0,sunset:0,night:0};
  result[a]+=1-weight;
  result[b]+=weight;
  return result;
}

test('sky, glow, direction and effective PMREM weights are continuous at every knot', () => {
  for (const hour of [0,4.5,5,5.5,8.5,12,12.5,17.5,18.5,19,21,22.5,24]) {
    const a=sample(hour-1e-5),b=sample(hour+1e-5);
    const dir=p=>setCelestialDirection(p.palette.azimuthDeg,p.palette.elevationDeg);
    assert.ok(dir(a).distanceTo(dir(b))<1e-7);
    close(a.palette.key,b.palette.key,1e-7);
    close(a.palette.sunsetBand,b.palette.sunsetBand,1e-7);
    for (const channel of ['r','g','b']) close(a.palette.top[channel],b.palette.top[channel],1e-7);
    for (const name of Object.keys(a.glow)) close(a.glow[name],b.glow[name],1e-7);
    const x=pmremWeights(a.pmrem),y=pmremWeights(b.pmrem);
    for (const mode of Object.keys(x)) close(x[mode],y[mode],1e-7);
  }
});

test('continuous daytime frees the NPC hand and hides both boat light batches until dusk', t => {
  const surfaces=createPixelPalette(), worldRoot=new Group();
  const person=makeBlockPerson({isNpc:true,surfaces,appearance:{nightGlow:true}});
  const npc={...person,citizen:{interruptions:{}},gaitPhase:Math.PI/2,locomotion:'walk',parts:[]};
  npc.root.traverse(part=>{if(part.isMesh)npc.parts.push(part);});
  worldRoot.add(npc.root);
  const npcs=[npc],peopleBatch=createPeopleBatch({surfaces,idOf:()=>1});
  worldRoot.add(peopleBatch.root);
  const source=readFileSync(new URL('../src/world.mjs',import.meta.url),'utf8');
  const npcSource=readFileSync(new URL('../src/world-npc.mjs',import.meta.url),'utf8');
 const section=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
  const syncPeople=new Function('worldRoot','npcs','peopleBatch',`
    const npcGlowThreshold=.02,photoMode=false,photoOptions={},streetPresence=true;
    const citizenActivity=()=>({}),citizenBehavior=()=>'walk',resolveNpcVenuePose=()=>null,applyNpcVenueToyPose=()=>{};
    const createWorldEmotePisBridge=()=>({sync(){},setMood(){},dispose(){}});
    let clockSample=null,facadeGlowCurrent=0,timeMode='day',casterChanged=false;
    ${section('  let peopleDirty','  const playerMade')}
    const npcState={
    get moveVelocity(){return moveVelocity;},get spatialRevision(){return spatialRevision;},get weather(){return weather;},
    get timeMode(){return timeMode;},get photoOptions(){return photoOptions;},get clockSample(){return clockSample;},
    get facadeGlowCurrent(){return facadeGlowCurrent;},get peopleDirty(){return peopleDirty;},set peopleDirty(value){peopleDirty=value;},get photoMode(){return photoMode;},
    get activeConversation(){return activeConversation;},get renderOriginX(){return renderOriginX;},get renderOriginZ(){return renderOriginZ;},
    get captureHidesNpcs(){return captureHidesNpcs;},get lastNpcFrame(){return lastNpcFrame;},set lastNpcFrame(value){lastNpcFrame=value;},get npcUpdateParity(){return npcUpdateParity;},set npcUpdateParity(value){npcUpdateParity=value;},
    get corridorRevision(){return corridorRevision;}
  };
  ${npcSource.slice(npcSource.indexOf('  function syncNpcPose('),npcSource.indexOf('  function updateNpcs'))}
    return sample=>{
      clockSample=sample;
      timeMode=sample.time;
      syncNpcPose(npcs[0],0,{weather:sample.weather,region:'street'});
      peopleDirty=true;
      syncNpcBatch();
    };
  `)(worldRoot,npcs,peopleBatch);

  const routePlan={chunkSize:32,waterSource:'test-water',routes:[
    {boats:1,length:12,speed:1,arc:[[4,4,0],[7,4,3],[7,7,6],[4,7,9],[4,4,12]]},
  ]};
  const riverBoats=createRiverBoatSystem({worldRoot,routePlan});
  t.after(()=>{
    riverBoats.dispose();
    peopleBatch.dispose();
    npc.root.traverse(part=>{if(part.isMesh)part.geometry.dispose();});
    surfaces.dispose();
  });
  const water={sourceKey:routePlan.waterSource,polygon:[[0,0],[12,0],[12,12],[0,12]],surface:{mode:'level',level:0}};
  const frame={cameraWorld:{x:4,z:4},renderOriginX:0,renderOriginZ:0,loadedEntries:new Map([['0_0',{water:[water]}]])};
  const glowPart=npc.root.getObjectByName('warm-light');
  const peopleGlow=peopleBatch.root.getObjectByName('people-glow');
  const lights=[peopleGlow,...['deck lights','navigation lights'].map(name=>worldRoot.getObjectByName(name))];
  const setHour=hour=>{
    const lighting=sample(hour);
    syncPeople(lighting);
    riverBoats.setLightingSample(lighting);
    riverBoats.sync(frame);
    assert.equal(riverBoats.evidence().visible,1);
  };
  // Both visibility states must use the program variant warmed at clock activation.
  const programInputs=()=>lights.map(mesh=>[
    mesh.material.version,mesh.material.customProgramCacheKey(),mesh.instanceColor,
  ]);
  setHour(12);
  assert.equal(npc.poseState.handGlow,false);
  assert.equal(glowPart.userData.renderEnabled,false);
  close(npc.arms[0].rotation.x,0);
  assert.ok(lights.every(mesh=>!mesh.visible&&mesh.count===0));
  assert.ok(lights.every(mesh=>mesh.instanceColor?.isInstancedBufferAttribute));
  const initialPrograms=programInputs();
  setHour(22);
  assert.equal(npc.poseState.handGlow,true);
  assert.equal(glowPart.userData.renderEnabled,true);
  for(const mesh of lights){
    assert.ok(mesh.visible&&mesh.count>0);
    const color=new Color();
    mesh.getColorAt(0,color);
    assert.ok(color.multiply(mesh.material.color).toArray().some(channel=>channel>0));
  }
  for(let hour=0;hour<=24;hour+=.25){
    setHour(hour);
    programInputs().forEach(([version,key,instanceColor],index)=>{
      assert.equal(version,initialPrograms[index][0]);
      assert.equal(key,initialPrograms[index][1]);
      assert.equal(instanceColor,initialPrograms[index][2]);
    });
  }
});

test('environment blend validates both PMREM inputs and releases the uniforms on disposal',()=>{
  const materials=createCityMaterialLibrary();
  const managed=materials.create(0xffffff,{roughness:.5});
  const a=new Texture(),b=new Texture(),invalid=new Texture();
  a.mapping=b.mapping=CubeUVReflectionMapping;
  const presetKey=managed.customProgramCacheKey();
  const shader={uniforms:{},fragmentShader:'#include <envmap_physical_pars_fragment>'};
  materials.setEnvironmentBlend(a,b,.25);
  managed.onBeforeCompile(shader);
  const {cityEnvironmentA,cityEnvironmentB,cityEnvironmentBlend}=shader.uniforms;
  assert.notEqual(managed.customProgramCacheKey(),presetKey);
  assert.throws(()=>materials.setEnvironmentBlend(invalid,b,0),/PMREM/);
  assert.throws(()=>materials.setEnvironmentBlend(a,invalid,0),/PMREM/);
  assert.deepEqual([cityEnvironmentA.value,cityEnvironmentB.value,cityEnvironmentBlend.value],[a,b,.25]);
  materials.dispose();
  assert.deepEqual([cityEnvironmentA.value,cityEnvironmentB.value,cityEnvironmentBlend.value],[null,null,0]);
  assert.equal(managed.customProgramCacheKey(),presetKey);
});
