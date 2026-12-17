import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {AMBIENCE_LAYERS,createAmbienceGraph,createCityAudio} from '../src/city-audio.mjs';
import {LOCAL_PLACES,wuyiUndergroundSoundscape} from '../src/place-soundscapes.mjs';
import {compileTrafficRoad,createTrafficSystem} from '../src/traffic-system.mjs';
import {prepareRoadSection,roadBandGeometry} from '../src/road-sections.mjs';

function richContext(){
 const context=new EventTarget();
 Object.assign(context,{sampleRate:8000,currentTime:0,state:'running',destination:{},nodes:[],buffers:0,peak:0});
 function param(){
  return {value:0,events:[],
   setTargetAtTime(value,time,fade){this.value=value;this.events.push(['target',value,time,fade]);},
   setValueAtTime(value,time){this.events.push(['set',value,time]);},
   linearRampToValueAtTime(value,time){this.events.push(['ramp',value,time]);},
   cancelScheduledValues(){this.events=[];},
  };
 }
 function node(kind,properties){
  const value={kind,connections:[],connected:false,...properties,
   connect(target){this.connected=true;this.connections.push(target);context.peak=Math.max(context.peak,context.nodes.filter(n=>n.connected).length);return target;},
   disconnect(target){
    this.connections=target?this.connections.filter(n=>n!==target):[];
    this.connected=this.connections.length>0;
   },
  };
  context.nodes.push(value);return value;
 }
 function source(kind,properties){
  return node(kind,{start(time){this.started=time??0;},stop(time){this.stopped=time??0;},...properties});
 }
 context.createGain=()=>node('gain',{gain:param()});
 context.createBiquadFilter=()=>node('filter',{frequency:param(),Q:param()});
 context.createBufferSource=()=>source('buffer');
 context.createOscillator=()=>source('oscillator',{frequency:param()});
 context.createBuffer=(numberOfChannels,length)=>{
  context.buffers++;const channels=Array.from({length:numberOfChannels},()=>new Float32Array(length));
  return {numberOfChannels,length,getChannelData:index=>channels[index]};
 };
 context.setState=state=>{context.state=state;context.dispatchEvent(new Event('statechange'));};
 for(const [method,state] of [['resume','running'],['suspend','suspended'],['close','closed']])context[method]=async()=>context.setState(state);
 return context;
}
const scene=(time='day',green=.8,enclosure='outdoor')=>({time,enclosure,weights:{green},mix:{road:.4,water:.4,foliage:.3,crowd:.5},legacyRoad:.6});
function update(graph,value=scene()){graph.update(value.mix,value);}
const ecology=graph=>graph.evidence().soundscape.ecology;

test('five-one underground passage beds activate only on enclosed, height-matched support',()=>{
 const graph=createAmbienceGraph(richContext());
 graph.setRunning(true);
 for(const spaceId of ['wuyi-portal-6C','wuyi-station-ne','wuyi-portal-6D']){
  const support={spaceId,y:56,acoustics:{enclosure:'interior'}};
  const underground=wuyiUndergroundSoundscape({y:56},support);
  assert.equal(underground.weight,1);
  update(graph,{...scene('day',0,'interior'),legacyRoad:0,...underground});
  assert.deepEqual(graph.evidence().targets,{air:.22*AMBIENCE_LAYERS.air.gain,
   room:.86*AMBIENCE_LAYERS.room.gain,road:0,foliage:0,water:0});
  assert.equal(graph.evidence().soundscape.crowdTarget,0);
  for(const y of [54,58,62.4])assert.equal(wuyiUndergroundSoundscape({y},support),null);
  assert.equal(wuyiUndergroundSoundscape({y:56},{...support,acoustics:{enclosure:'outdoor'}}),null);
  update(graph,{...scene(),place:{placeId:'wuyi-square',weight:1},mix:{...scene().mix,room:0}});
  assert.equal(graph.evidence().targets.room,0);
  assert.ok(graph.evidence().soundscape.crowdTarget>0);
 }
 graph.dispose();
});

test('representative beds blend into and out of the same gain nodes',()=>{
 const context=richContext(),graph=createAmbienceGraph(context);
 graph.setRunning(true);
 const targets=()=>({...graph.evidence().targets,crowd:graph.evidence().soundscape.crowdTarget});
 const mix={air:.2,water:.2,foliage:.2,crowd:.2};
 const baseline=targets();
 for(const [placeId,bed,gain] of [
  ['wuyi-square','crowd',.9*.045],['dufu-pavilion','water',.92*.13],
  ['orange-isle','water',.85*.13],['yuelu-academy','foliage',.88*.09],
 ]){
  graph.update(mix,{place:{placeId,weight:1}});
  assert.ok(Math.abs(targets()[bed]-gain)<1e-9);
  graph.update(mix,{place:{placeId,weight:0}});
  const base=targets()[bed];
  graph.update(mix,{place:{placeId,weight:.5}});
  assert.ok(Math.abs(targets()[bed]-(gain+base)/2)<1e-9);
 }
 graph.update(baseline,{place:{placeId:null,weight:0}});
 assert.deepEqual(targets(),baseline);
 assert.ok(context.nodes.flatMap(n=>n.gain?.events??[]).some(e=>e[0]==='target'&&e[3]===.55));
 graph.dispose();
});

test('autoplay denial, unavailable Web Audio and partial graph failure degrade cleanly',async()=>{
 const preferences={enabled:true,volume:.4,musicVolume:0};
 const absent=createCityAudio({preferences,contextFactory:()=>null});
 await absent.setActive(true);
 assert.equal(absent.evidence().ambienceIssue,'unavailable');
 await absent.dispose();

 const broken=richContext();
 broken.createBiquadFilter=()=>{throw Error('initialization failed');};
 const failed=createCityAudio({preferences,contextFactory:()=>broken});
 await failed.setActive(true);
 assert.equal(failed.evidence().graph,null);
 assert.equal(broken.state,'closed');
 assert.ok(broken.nodes.every(n=>!n.connected));
 await failed.dispose();

 const context=richContext();context.setState('suspended');
 const resume=context.resume;
 context.resume=async()=>{throw new DOMException('Requires user activation','NotAllowedError');};
 const audio=createCityAudio({preferences,contextFactory:()=>context});
 await audio.setActive(true);
 assert.equal(audio.evidence().ambienceIssue,'blocked');
 assert.deepEqual(audio.preferences(),preferences);
 assert.equal(audio.needsUnlock(),true);
 context.resume=resume;await audio.unlock();
 assert.equal(audio.evidence().ambienceIssue,null);
 assert.equal(audio.evidence().graph.master,.4);
 await audio.setVolume(0);
 const saved=JSON.parse(JSON.stringify(audio.preferences()));
 const restored=createCityAudio({preferences:saved,contextFactory:()=>assert.fail('Muted refresh created a context')});
 await restored.setActive(true);
 assert.deepEqual(restored.preferences(),{enabled:true,volume:0,musicVolume:0});
 assert.equal(restored.evidence().contextsCreated,0);
 await restored.dispose();await audio.dispose();
 assert.ok(context.nodes.every(n=>!n.connected));
});

test('Aiwan forest beds and Kaifu courtyard attenuation fade on the shared graph',()=>{
 const mix={air:.2,foliage:.3,road:.5,crowd:.6};
 for(const soundscape of [true,false]){
  const context=richContext(),graph=createAmbienceGraph(context,{soundscape});
  graph.setRunning(true);
  const originalNodes=context.nodes.length;
  const targets=()=>({...graph.evidence().targets,crowd:graph.evidence().soundscape.crowdTarget});
  const set=(placeId,weight)=>graph.update(mix,{legacyRoad:.7,place:{placeId,weight}});
  set(null,0);
  const baseline=targets();
  for(const weight of [1,.5,0]){
   set('aiwan-pavilion',weight);
   assert.ok(Math.abs(targets().air-(.2+.54*weight)*.13)<1e-9);
   assert.ok(Math.abs(targets().foliage-(.3+.66*weight)*.09)<1e-9);
   assert.equal(targets().road,baseline.road);
   set('kaifu-temple',weight);
   assert.ok(Math.abs(targets().road-baseline.road*(1-.8*weight))<1e-9);
   assert.ok(Math.abs(targets().crowd-baseline.crowd*(1-.82*weight))<1e-9);
   assert.ok(Math.abs(targets().air-(.2+.14*weight)*.13)<1e-9);
   assert.equal(targets().foliage,baseline.foliage);
  }
  assert.deepEqual(targets(),baseline);
  assert.equal(context.nodes.length,originalNodes);
  graph.dispose();
  assert.ok(context.nodes.every(node=>!node.connected));
 }
});

for(const placeId of ['aiwan-pavilion','kaifu-temple','egret-tower','hunan-museum']){
 test(`${placeId} ambience survives blocked playback, saved mute and disposal`,async()=>{
  const local={...scene(),place:{placeId,weight:1}};
  const preferences={enabled:true,volume:.4,musicVolume:0};
  const absent=createCityAudio({preferences,contextFactory:()=>null});
  absent.update(local);
  await absent.setActive(true);
  assert.equal(absent.evidence().ambienceIssue,'unavailable');
  await absent.dispose();

  const context=richContext();
  context.setState('suspended');
  const resume=context.resume;
  context.resume=async()=>{throw new DOMException('Requires user activation','NotAllowedError');};
  const audio=createCityAudio({preferences,contextFactory:()=>context});
  audio.update(local);
  await audio.setActive(true);
  assert.equal(audio.evidence().ambienceIssue,'blocked');
  context.resume=resume;
  await audio.unlock();
  assert.equal(audio.evidence().ambienceIssue,null);
  const targets=audio.evidence().graph.targets;
  if(placeId==='egret-tower')assert.ok(targets.water>.09);
  else if(placeId==='hunan-museum')assert.ok(targets.road<.05);
  else assert.ok(placeId==='aiwan-pavilion'?targets.foliage>.08:targets.road<.02);
  await audio.setVolume(0);
  const saved=JSON.parse(JSON.stringify(audio.preferences()));
  const restoredContext=richContext();
  const restored=createCityAudio({preferences:saved,contextFactory:()=>restoredContext});
  restored.update(local);
  await restored.setActive(true);
  assert.equal(restored.evidence().contextsCreated,0);
  await restored.setVolume(.4);
  assert.deepEqual(restored.evidence().graph.targets,targets);
  await restored.dispose();
  await audio.dispose();
  for(const current of [context,restoredContext]){
   assert.equal(current.state,'closed');
   assert.ok(current.nodes.every(node=>!node.connected));
  }
 });
}

test('every expanded local soundscape fades through the existing procedural beds',()=>{
 const context=richContext(),graph=createAmbienceGraph(context);
 graph.setRunning(true);
 const initialNodes=context.nodes.length;
 const mix={air:.17,water:.06,foliage:.11,road:.63,crowd:.42,room:.03};
 const maximums={...Object.fromEntries(Object.entries(AMBIENCE_LAYERS).map(([kind,layer])=>[kind,layer.gain])),crowd:.045};
 for(const [placeId,{beds}] of LOCAL_PLACES){
  for(const weight of [1,.5,0]){
   graph.update(mix,{place:{placeId,weight}});
   const {targets,soundscape}=graph.evidence();
   const levels={...targets,crowd:soundscape.crowdTarget};
   for(const [kind,base] of Object.entries(mix)){
    const local=Math.max(base,beds[kind]??0)*(beds.attenuation?.[kind]??1);
    assert.ok(Math.abs(levels[kind]-(base+weight*(local-base))*maximums[kind])<.00005,placeId+' '+kind);
   }
   assert.equal(context.nodes.length,initialNodes,placeId);
  }
 }
 graph.dispose();
 assert.ok(context.nodes.every(node=>!node.connected));
});

test('a gesture can unlock ambience while the first autoplay resume is pending',async()=>{
 const context=richContext();context.setState('suspended');
 const resume=context.resume;
 let resolveFirst;
 context.resume=()=>new Promise(resolve=>{resolveFirst=resolve;});
 const audio=createCityAudio({preferences:{enabled:true},contextFactory:()=>context});
 const first=audio.setActive(true);
 assert.ok(audio.needsUnlock());
 context.resume=resume;await audio.unlock();
 resolveFirst();await first;
 assert.equal(audio.evidence().graph.master,.35);
 await audio.dispose();
});

test('minimal context retains the five legacy sources and one buffer',()=>{
 const context=richContext();delete context.createOscillator;
 const graph=createAmbienceGraph(context);graph.setRunning(true);update(graph);
 const wet=scene();wet.weather='rain';wet.mix.rain=1;update(graph,wet);
 assert.equal(graph.evidence().soundscape.peakNodes,22);
 assert.equal(graph.evidence().voices,5);
 assert.equal(graph.evidence().targets.road,.6*.22);
 assert.equal(context.buffers,1);assert.equal(context.nodes.filter(n=>n.kind==='buffer').length,5);
 graph.dispose();graph.dispose();
 assert.ok(context.nodes.filter(n=>n.kind==='buffer').every(n=>n.stopped===0));
 assert.equal(graph.evidence().bufferBytes,0);
});

test('modulation sits after region gains and stays within the shared 33-node graph',()=>{
 const context=richContext(),graph=createAmbienceGraph(context);graph.setRunning(true);
 const lfo=context.nodes.find(n=>n.kind==='oscillator');
 const waterFilter=context.nodes.find(n=>n.frequency?.value===760);
 assert.equal(lfo.frequency.value,.18);
 const depthRoutes=lfo.connections.map(n=>[n.gain.value,n.connections[0].value]);
 assert.deepEqual(depthRoutes,[[.14,.86],[110,760],[.08,.92]]);
 const regionalWater=waterFilter.connections[0].connections[0];
 const multiplier=regionalWater.connections[0];
 assert.equal(multiplier.gain,lfo.connections[0].connections[0]);
 assert.equal(regionalWater.gain.value,0);
 update(graph);assert.equal(regionalWater.gain.value,.4*.13);
 graph.update({});assert.deepEqual(regionalWater.gain.events.at(-1),['target',0,0,.55]);
 assert.equal(graph.evidence().soundscape.crowdTarget,0);
 update(graph);assert.equal(graph.evidence().soundscape.crowdTarget,.5*.045);
 context.currentTime=ecology(graph).deadline;update(graph);
 assert.equal(graph.evidence().soundscape.peakNodes,33);assert.equal(context.peak,33);
 assert.equal(context.buffers,1);
 graph.dispose();assert.ok(context.nodes.every(n=>!n.connected));
});

test('soundscape switches and partial modulation failure leave other layers usable',()=>{
 const context=richContext(),createGain=context.createGain;
 context.createGain=()=>{
  const gain=createGain(),connect=gain.connect;
  gain.connect=function(target){if(this.gain.value===110)throw new Error('frequency route');return connect.call(this,target);};
  return gain;
 };
 const graph=createAmbienceGraph(context,{soundscape:{activity:false}});graph.setRunning(true);update(graph);
 const {enabled,lfo,crowdTarget}=graph.evidence().soundscape;
 assert.deepEqual(enabled,{water:false,wind:true,ecology:true,activity:false});
 assert.equal(graph.evidence().targets.road,.6*.22);
 assert.equal(lfo,true);assert.equal(crowdTarget,0);
 assert.ok(context.nodes.filter(n=>[.86,.14,110].includes(n.gain?.value)).every(n=>!n.connected));
 graph.dispose();
 const legacy=createAmbienceGraph(richContext(),{soundscape:false});legacy.setRunning(true);update(legacy);
 assert.equal(legacy.evidence().soundscape.nodes,22);legacy.dispose();
});

test('ecology is deterministic across periods and uses bounded, tapered events',()=>{
 for(const [time,kind,interval,duration,pulses,peak,minPitch,maxPitch] of [
  ['day','bird',[8,18],[.25,.45],[2,3],.018,1500,2500],
  ['sunset','bird',[12,24],[.2,.35],[1,2],.014,1500,2500],
  ['night','insect',[10,22],[.4,.7],[3,5],.010,2000,2800],
 ]){
  function eventReceipt(){
   const context=richContext(),graph=createAmbienceGraph(context);graph.setRunning(true);update(graph,scene(time));
   const due=ecology(graph).deadline;
   assert.ok(due>=interval[0]&&due<=interval[1]);
   context.currentTime=due;update(graph,scene(time));
   const state=ecology(graph),event=context.nodes.findLast(n=>n.kind==='oscillator');
   assert.equal(state.event,kind);assert.ok(state.end-due>=duration[0]&&state.end-due<=duration[1]);
   const gain=event.connections[0].gain.events,pitch=event.frequency.events;
   assert.ok(gain.length/4>=pulses[0]&&gain.length/4<=pulses[1]);
   for(let i=0;i<gain.length;i+=4){
    assert.ok(gain[i+1][2]-gain[i][2]>=.015);
    assert.ok(gain[i+3][2]-gain[i+2][2]>=.015);
    assert.equal(gain[i+1][1],peak*.8);assert.equal(gain[i+3][1],0);
   }
   assert.ok(pitch.every(([,v])=>v>=minPitch&&v<=maxPitch));
   update(graph,scene(time));assert.equal(ecology(graph).played,1);
   event.onended();assert.equal(ecology(graph).event,null);
   graph.dispose();return {state,gain,pitch};
  }
  assert.deepEqual(eventReceipt(),eventReceipt());
 }
});

test('ecology resets stale deadlines and cuts events on enclosure, period change and exit',()=>{
 const context=richContext(),graph=createAmbienceGraph(context);graph.setRunning(true);
 update(graph,scene('day',.34));assert.equal(ecology(graph).deadline,null);
 update(graph,scene('day',.35));const old=ecology(graph).deadline;
 update(graph,scene('day',.25));assert.equal(ecology(graph).deadline,old);
 context.currentTime=old+.51;update(graph);
 assert.equal(ecology(graph).played,0);assert.ok(ecology(graph).deadline>=context.currentTime+8);
 context.currentTime=ecology(graph).deadline;update(graph);
 const first=context.nodes.findLast(n=>n.kind==='oscillator'),late=first.onended;
 update(graph,scene('night'));assert.equal(ecology(graph).event,null);assert.equal(first.connected,false);
 context.currentTime=ecology(graph).deadline;update(graph,scene('night'));
 late();assert.equal(ecology(graph).event,'insect');
 update(graph,scene('night',1,'interior'));assert.equal(ecology(graph).deadline,null);assert.equal(ecology(graph).event,null);
 update(graph);update(graph,scene('day',.249));assert.equal(ecology(graph).deadline,null);
 graph.dispose();
});

test('traffic activity tracks visible vehicle slots in world space across rebasing and quality changes',()=>{
 const owner={originX:0,originZ:0};
 const road=prepareRoadSection({id:'echo',kind:'primary',width:10,stations:[0,160],sourceLength:160,
  points:[{x:0,y:5,z:0},{x:0,y:5,z:160}]},owner);
 const geometry=roadBandGeometry(road,road.crossSection.bands[0],owner);
 const root=new THREE.Group(),traffic=createTrafficSystem({worldRoot:root});
 traffic.register('chunk',[compileTrafficRoad(owner,road,geometry)]);
 const position={x:0,z:80,yaw:0};
 traffic.sync({cameraWorld:position});
 const body=root.getObjectByName('traffic-body'),matrix=new THREE.Matrix4(),center=new THREE.Vector3();
 assert.equal(traffic.evidence().vehicles,body.count);assert.ok(body.count>0);
 body.getMatrixAt(0,matrix);center.setFromMatrixPosition(matrix);
 const near=traffic.activityAt(center.x,5,center.z);
 assert.ok(near>0);assert.equal(traffic.activityAt(center.x,15,center.z),0);
 assert.equal(traffic.activityAt(70,5,center.z),0);
 traffic.sync({cameraWorld:{...position,yaw:Math.PI},renderOriginX:2048,renderOriginZ:-1024});
 assert.equal(traffic.activityAt(center.x,5,center.z),near);
 traffic.setQuality('high');assert.equal(traffic.activityAt(center.x,5,center.z),0);
 traffic.sync({cameraWorld:position});traffic.unregister('chunk');
 assert.equal(traffic.activityAt(center.x,5,center.z),0);
 traffic.dispose();geometry.dispose();assert.equal(traffic.evidence().vehicles,0);
});

test('music runs independently and ducks for guide, NPC and radio playback',async()=>{
 const context=richContext(),media=[];
 context.decodeAudioData=async()=>({});
 const audio=createCityAudio({preferences:{enabled:true,volume:0},contextFactory:()=>context,
  musicOptions:{load:async()=>({})},
  audioFactory:()=>{
   const element=Object.assign(new EventTarget(),{play:async()=>{},pause(){}});
   media.push(element);return element;
  },
 });
 audio.update(scene());
 assert.equal(audio.evidence().contextsCreated,0);
 await audio.setActive(true);
 const music=()=>audio.evidence().music;
 assert.equal(music().track,'park-green');
 assert.equal(audio.evidence().graph.master,0);
 await audio.setMusicVolume(.6);
 assert.equal(music().target,.6);
 const clips=[{audioPath:'guide.ogg'}];
 for(const play of [
  ()=>audio.playGuide(clips[0]),()=>audio.playVoiceClip(clips[0]),()=>audio.playRadioEpisode({clips}),
 ]){
  assert.equal(await play(),true);
  assert.equal(music().target,.6*.28);
  audio.setGuidePreferences({volume:0});
  assert.equal(music().target,.6);
  audio.setGuidePreferences({volume:.85});
  assert.equal(music().target,.6*.28);
  media.at(-1).dispatchEvent(new Event('ended'));
  assert.equal(music().target,.6);
 }
 await audio.setVolume(.5);
 await audio.setMusicVolume(0);
 assert.equal(music().voices,0);
 assert.equal(audio.evidence().graph.master,.5);
 await audio.setMusicVolume(.6);
 assert.equal(music().voices,1);
 await audio.setEnabled(false);
 assert.equal(music().voices,0);
 await audio.setEnabled(true);
 await audio.dispose();
 assert.equal(music().voices,0);
 assert.equal(context.state,'closed');
 assert.ok(context.nodes.every(n=>!n.connected));
});

test('background, mute, volume zero and context interruption cancel events and automation',async()=>{
 const context=richContext(),audio=createCityAudio({preferences:{enabled:true,musicVolume:0},contextFactory:()=>context});
 audio.update(scene());await audio.setActive(true);
 const state=()=>audio.evidence().graph.soundscape;
 const trigger=()=>{
  context.currentTime=state().ecology.deadline;
  audio.update(scene());assert.equal(state().ecology.event,'bird');
 };
 const stopped=()=>{
  const diagnostics=state();
  assert.equal(diagnostics.running,false);assert.equal(diagnostics.lfo,false);
  assert.equal(diagnostics.ecology.deadline,null);assert.equal(diagnostics.ecology.event,null);
  assert.equal(audio.evidence().graph.master,0);
  assert.ok(context.nodes.filter(n=>n.gain).every(n=>n.gain.events.length===0));
 };
 trigger();await audio.setActive(false);stopped();
 await audio.setActive(true);trigger();await audio.setEnabled(false);stopped();
 await audio.setEnabled(true);trigger();await audio.setVolume(0);stopped();
 await audio.setVolume(.5);trigger();context.setState('interrupted');stopped();
 context.setState('running');assert.ok(state().ecology.deadline>=context.currentTime+8);
 for(let i=0;i<100;i++){
  await audio.setActive(false);stopped();
  await audio.setActive(true);assert.equal(state().nodes,31);
 }
 await audio.dispose();await audio.dispose();
 assert.equal(context.buffers,1);assert.equal(audio.evidence().contextsCreated,1);
 assert.equal(state().nodes,0);assert.equal(context.state,'closed');
 assert.ok(context.nodes.every(n=>!n.connected));
});

test('opposite async operations completing backwards converge to the newest preference',async()=>{
 const context=richContext();context.setState('suspended');
 const operations=[];
 for(const [method,state] of [['resume','running'],['suspend','suspended']]){
  context[method]=()=>new Promise(resolve=>operations.push({method,complete(){context.setState(state);resolve();}}));
 }
 const audio=createCityAudio({preferences:{enabled:true,musicVolume:0},contextFactory:()=>context});
 audio.update(scene());
 const resume=audio.setActive(true),suspend=audio.setActive(false);
 assert.deepEqual(operations.map(op=>op.method),['resume','suspend']);
 operations[1].complete();await suspend;
 operations[0].complete();await Promise.resolve();
 assert.equal(operations[2].method,'suspend');assert.equal(audio.evidence().graph.master,0);
 operations[2].complete();await resume;
 const again=audio.setActive(true);operations[3].complete();await again;
 const pause=audio.setActive(false),latest=audio.setActive(true);
 operations[5].complete();await latest;
 operations[4].complete();await Promise.resolve();
 assert.equal(operations[6].method,'resume');assert.equal(audio.evidence().graph.master,0);
 operations[6].complete();await pause;assert.equal(audio.evidence().graph.master,.35);
 const late=audio.setVolume(0);await audio.dispose();operations[7].complete();await late;
 assert.equal(context.state,'closed');assert.equal(audio.evidence().graph.soundscape.nodes,0);
});

test('foreground closure rejects new media and blocks late play and radio ended continuation',async()=>{
 const elements=[];
 const audio=createCityAudio({foreground:false,audioFactory:()=>{
  const media=new EventTarget();
  media.paused=true;
  media.pause=()=>{media.paused=true;media.dispatchEvent(new Event('pause'));};
  media.play=()=>new Promise(resolve=>{media.complete=()=>{media.paused=false;media.dispatchEvent(new Event('playing'));resolve();};});
  elements.push(media);return media;
 }});
 const episode={clips:[{audioPath:'assets/audio/first.mp3'},{audioPath:'assets/audio/second.mp3'}]};
 assert.equal(await audio.playGuide({url:'/guide.mp3'}),false);
 await audio.setActive(true);
 const first=audio.playRadioEpisode(episode);assert.equal(elements.length,1);
 await audio.setActive(false);
 elements[0].dispatchEvent(new Event('ended'));elements[0].complete();
 assert.equal(await first,false);assert.equal(elements[0].paused,true);
 assert.equal(audio.radioState().status,'paused');
 assert.equal(await audio.playRadioEpisode(episode),false);
 assert.equal(await audio.playVoiceClip('/voice.mp3'),false);
 await audio.setActive(true);elements[0].dispatchEvent(new Event('ended'));
 assert.equal(elements.length,1);
 const guide=audio.playGuide({url:'/guide.mp3'});
 await audio.dispose();elements[1].complete();
 assert.equal(await guide,false);assert.equal(elements[1].paused,true);
});

test('rain shares the noise buffer, resets ecology, and peaks at 37 nodes',()=>{
 const context=richContext(),graph=createAmbienceGraph(context);
 graph.setRunning(true);update(graph);
 context.currentTime=ecology(graph).deadline;update(graph);
 assert.equal(ecology(graph).event,'bird');
 const prior=context.nodes.findLast(node=>node.kind==='oscillator');
 const wet=scene();wet.weather='rain';wet.mix.rain=1;
 update(graph,wet);
 assert.deepEqual(prior.frequency.events,[]);
 assert.notEqual(prior.stopped,undefined);
 assert.deepEqual(graph.evidence().soundscape.rain,{active:true,target:.08,cutoff:2200,failures:0});
 assert.equal(context.buffers,1);
 context.currentTime=ecology(graph).deadline;update(graph,wet);
 const eventGain=context.nodes.at(-1).gain;
 assert.equal(Math.max(...eventGain.events.filter(e=>e[0]==='ramp').map(e=>e[1])),.018*.8*.30);
 assert.equal(graph.evidence().soundscape.peakNodes,37);
 assert.equal(context.peak,37);
 const rainGain=context.nodes.find(n=>n.type==='lowpass'&&n.frequency?.value===2200).connections[0].gain;
 update(graph,{...wet,enclosure:'interior',mix:{rain:.08}});
 assert.equal(graph.evidence().soundscape.rain.cutoff,650);
 update(graph,{...scene(),weather:'mist'});
 assert.equal(graph.evidence().soundscape.rain.active,false);
 assert.equal(rainGain.value,0);assert.deepEqual(rainGain.events,[]);
 graph.dispose();
});

test('rain creation failure disconnects all four partial nodes and can retry',()=>{
 const context=richContext(),graph=createAmbienceGraph(context);
 graph.setRunning(true);
 const factory=context.createBufferSource;
 context.createBufferSource=()=>Object.assign(factory(),{start(){throw new Error('start failed');}});
 const wet=scene();wet.weather='rain';wet.mix.rain=1;
 update(graph,wet);
 assert.equal(graph.evidence().soundscape.rain.failures,1);
 assert.equal(graph.evidence().soundscape.nodes,31);
 assert.ok(context.nodes.slice(-4).every(node=>!node.connected));
 context.createBufferSource=factory;
 update(graph,wet);
 assert.equal(graph.evidence().soundscape.rain.active,true);
 assert.equal(context.buffers,1);
 graph.dispose();assert.ok(context.nodes.every(node=>!node.connected));
});

test('music-only unlock clears autoplay-blocked issue and dispose stops music directly',async()=>{
 const context=richContext();
 context.decodeAudioData=async()=>({duration:60});
 let blocked=true;
 context.state='suspended';
 context.resume=async()=>{if(!blocked)context.setState('running');};
 const audio=createCityAudio({
  preferences:{enabled:true,volume:0,musicVolume:.45},
  contextFactory:()=>context,
  musicOptions:{load:async()=>({duration:60})},
 });
 audio.update(scene('day',.1));
 await audio.setActive(true);
 assert.equal(audio.evidence().ambienceIssue,'blocked');
 blocked=false;
 await audio.unlock();
 await Promise.resolve();
 assert.equal(audio.evidence().ambienceIssue,null);
 assert.equal(audio.evidence().music.track,'street-day');
 assert.equal(audio.evidence().music.voices,1);
 await audio.dispose();
 assert.equal(audio.evidence().music.voices,0);
 assert.ok(context.nodes.every(node=>!node.connected));
});
