import { t } from './i18n.mjs';
import {LOCAL_PLACES,rainSurfaceProfile,waterfrontWaveProfile} from './place-soundscapes.mjs';
import {createCityMusic,musicTrack} from './city-music.mjs';
import {SCOOTER_PART_IDS} from './scooter-model.mjs';
import {vehicleSpec} from './vehicle-contract.mjs';
import {EVENT_CUES,renderEventCue} from './city-audio-event-cues.mjs';

// A few continuous, non-positional background beds. Region owners hold geometry,
// not audio devices. These restrained synthetic beds are replaceable at S7.
export const AMBIENCE_LAYERS=Object.freeze({air:{type:'lowpass',frequency:1150,Q:.4,gain:.13},foliage:{type:'bandpass',frequency:2100,Q:.55,gain:.09},road:{type:'lowpass',frequency:340,Q:.4,gain:.22},water:{type:'bandpass',frequency:760,Q:.45,gain:.13},room:{type:'lowpass',frequency:180,Q:.4,gain:.18}});
export const DEFAULT_SFX_VOLUME=.65;
export function resolveSfxVolume(value){
 if(value&&Object.hasOwn(value,'sfxVolume'))return Number.isFinite(value.sfxVolume)?unit(value.sfxVolume):DEFAULT_SFX_VOLUME;
 return Number.isFinite(value?.volume)?unit(value.volume):DEFAULT_SFX_VOLUME;
}
export function audioPreferences(value){
 const base={enabled:value?.enabled===true,volume:Number.isFinite(value?.volume)?unit(value.volume):.35,musicVolume:Number.isFinite(value?.musicVolume)?unit(value.musicVolume):.4};
 if(value&&Object.hasOwn(value,'sfxVolume'))base.sfxVolume=Number.isFinite(value.sfxVolume)?unit(value.sfxVolume):DEFAULT_SFX_VOLUME;
 return base;
}
export function guideAudioPreferences(value){return{enabled:value?.enabled===undefined?true:value.enabled===true,autoPlay:value?.autoPlay===true,volume:Number.isFinite(value?.volume)?Math.max(0,Math.min(1,value.volume)):.85};}
function noiseBuffer(context){
 const buffer=context.createBuffer(2,Math.round(context.sampleRate*16),context.sampleRate);
 for(let channel=0;channel<2;channel++){const out=buffer.getChannelData(channel);let seed=314159+channel*951,b0=0,b1=0,b2=0;
  for(let i=0;i<out.length;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;const w=seed/2147483648-1;b0=.99765*b0+w*.099046;b1=.963*b1+w*.2965164;b2=.57*b2+w*1.0526913;out[i]=(b0+b1+b2+w*.1848)*.12*(.85+.15*Math.sin(i/out.length*Math.PI*8+channel));}
  // Remove the seam without fading the entire scene to silence at each loop.
  const seam=Math.round(context.sampleRate*.08);for(let i=0;i<seam;i++){const t=i/(seam-1);out[out.length-seam+i]=out[out.length-seam+i]*(1-t)+out[0]*t;}
 }return buffer;
}
const unit=value=>Number.isFinite(value)?Math.max(0,Math.min(1,value)):0;
const scooterCruise=vehicleSpec('scooter').dynamics.cruiseSpeed;
const RIDE_SOUND={
 'human-light':{tireHz:420,tireSweep:900,tireGain:.026},
 'powered-two-wheel':{tireHz:350,tireSweep:850,tireGain:.04,
  motor:{type:'triangle',baseHz:77,sweepHz:214,driveHz:29,rollGain:.012,driveGain:.041}},
 'cargo-trike':{tireHz:230,tireSweep:480,tireGain:.044,
  motor:{type:'triangle',baseHz:54,sweepHz:61,driveHz:11,rollGain:.029,driveGain:.052}},
 'urban-four-wheel':{tireHz:165,tireSweep:565,tireGain:.067,
  motor:{type:'sine',baseHz:63,sweepHz:102,driveHz:18,rollGain:.025,driveGain:.033}},
};
const PLACE_BEDS=new Map([
 ['wuyi-square',{crowd:.9}],
 ['dufu-pavilion',{water:.92,air:.45}],
 ['orange-isle',{water:.85,air:.55}],
 ['yuelu-academy',{foliage:.88}],
 ['aiwan-pavilion',{air:.74,foliage:.96}],
 ['kaifu-temple',{air:.34,attenuation:{road:.2,crowd:.18}}],
]);
const placeBeds=id=>PLACE_BEDS.get(id)??LOCAL_PLACES.get(id)?.beds;
const ECOLOGY={
 day:{kind:'bird',interval:[8,18],duration:[.25,.45],pulses:[2,3],pitch:[1500,2500],peak:.018},
 sunset:{kind:'bird',interval:[12,24],duration:[.20,.35],pulses:[1,2],pitch:[1500,2500],peak:.014},
 night:{kind:'insect',interval:[10,22],duration:[.4,.7],pulses:[3,5],pitch:[2000,2800],peak:.010},
};
const FOOTSTEP_VOICES={
 stone:[2350,1.1,.082,.17],asphalt:[620,.65,.12,.22],
 wood:[400,2.3,.15,.24],grass:[1350,.5,.16,.15],splash:[3100,.75,.18,.13],
};
export const FISHING_CUES=Object.freeze({
 cast:Object.freeze({duration:.16,cooldown:.16}),
 splash:Object.freeze({duration:.19,cooldown:.14}),
 bite:Object.freeze({duration:.22,cooldown:.18}),
 reel:Object.freeze({duration:.075,cooldown:.07}),
 snap:Object.freeze({duration:.22,cooldown:.22}),
 catch:Object.freeze({duration:.34,cooldown:.24}),
});
const FISHING_CUE_ALIASES=Object.freeze({
 plop:'splash',escaped:'snap',break:'snap',caught:'catch',land:'catch',
});
function normalizeFishingCue(cue){
 if(typeof cue!=='string')return null;
 if(Object.hasOwn(FISHING_CUES,cue))return cue;
 if(Object.hasOwn(FISHING_CUE_ALIASES,cue))return FISHING_CUE_ALIASES[cue];
 return null;
}
export const STALL_CUES=Object.freeze({
 'tofu-sizzle':Object.freeze({duration:.36,cooldown:.28}),
 'noodles-simmer':Object.freeze({duration:.42,cooldown:.32}),
 'ladle-clink':Object.freeze({duration:.20,cooldown:.18}),
 'plate-serve':Object.freeze({duration:.28,cooldown:.24}),
});
const STALL_CUE_ALIASES=Object.freeze({
 sizzle:'tofu-sizzle',fry:'tofu-sizzle',
 simmer:'noodles-simmer',boil:'noodles-simmer',broth:'noodles-simmer',
 clink:'ladle-clink',bowl:'ladle-clink',
 serve:'plate-serve',plate:'plate-serve',
});
function normalizeStallCue(cue){
 if(typeof cue!=='string')return null;
 if(Object.hasOwn(STALL_CUES,cue))return cue;
 if(Object.hasOwn(STALL_CUE_ALIASES,cue))return STALL_CUE_ALIASES[cue];
 return null;
}
function disconnect(node){try{node?.disconnect();}catch{/* A partially connected node may already be detached. */}}
function stop(node){try{node?.stop();}catch{/* Creation can fail before start. */}disconnect(node);}
function resetParam(param,value){param.cancelScheduledValues(0);param.value=value;}

export function createAmbienceGraph(context,{layers=AMBIENCE_LAYERS,fade=.55,soundscape=true}={}){
 let output,duckGain,sfxOutput=null,sfxLevel=DEFAULT_SFX_VOLUME,sfxEventVoices=0,buffer,disposed=false;
 const voices=[],initialNodes=[],initialSources=[];
 const track=node=>{initialNodes.push(node);return node;};
 try{
  output=track(context.createGain());duckGain=track(context.createGain());
  output.gain.value=0;duckGain.gain.value=1;output.connect(duckGain).connect(context.destination);
  buffer=noiseBuffer(context);
  for(const [kind,p]of Object.entries(layers)){
   const source=context.createBufferSource();initialSources.push(source);
   const filter=track(context.createBiquadFilter()),highpass=track(context.createBiquadFilter()),gain=track(context.createGain());
   source.buffer=buffer;source.loop=true;filter.type=p.type;filter.frequency.value=p.frequency;filter.Q.value=p.Q;
   highpass.type='highpass';highpass.frequency.value=35;gain.gain.value=0;
   source.connect(filter).connect(highpass).connect(gain).connect(output);
   source.start(0,voices.length*2.71);voices.push({kind,source,filter,highpass,gain,maximum:p.gain,target:0,appliedGain:0});
  }
 }catch(error){
  initialSources.forEach(stop);initialNodes.forEach(disconnect);throw error;
 }
 initialSources.length=initialNodes.length=0;
 const supported=soundscape!==false&&soundscape?.enabled!==false&&typeof context.createOscillator==='function';
 const enabled={
  water:supported&&soundscape?.water!==false,
  wind:supported&&soundscape?.wind!==false,
  ecology:supported&&soundscape?.ecology!==false,
  activity:supported&&soundscape?.activity!==false,
 };
 let water=voices.find(v=>v.kind==='water'),foliage=voices.find(v=>v.kind==='foliage'),room=voices.find(v=>v.kind==='room');
 const baseNodes=2+voices.length*4;
 let crowd=null,lfo=null,modulations=[],running=null,greenEntered=false,period=null,deadline=null,event=null;
 let seed=314159,peakNodes=baseNodes,played=0;
 let rain=null,raining=false,rainFailures=0;
 let rainSurfaceState=null,foliageRainAdjusted=false;
 let waterfrontState=null,waterfrontAdjusted=false;
 let undergroundState={active:false,decaySeconds:0,dampingHz:AMBIENCE_LAYERS.room.frequency,filterQ:AMBIENCE_LAYERS.room.Q,wetness:0,fadeSeconds:fade,exitFadeSeconds:.85};
 let bikeNoise=null,bell=null,bellAt=-Infinity,motor=null,reverseCue=null,nextReverseCue=0;
 let horn=null,previousRideSpeed=0,previousChassis=null;
 const stepVoices=new Set();
 const fishingVoices=new Set();
 const fishingLastAt=new Map();
 const fishingEventIds=new Set();
 const fishingEventOrder=[];
 let fishingPlayed=0,lastFishingCue=null;
 const stallVoices=new Set();
 const stallLastAt=new Map();
 const stallEventIds=new Set();
 const stallEventOrder=[];
 let stallPlayed=0,lastStallCue=null;
 const eventVoices=new Set();
 const eventLastAt=new Map();
 const eventCueCounts=new Map();
 let eventPlayed=0,lastEventCue=null;
 let passing=null,lastStep=0,enclosure=-1;
 function streetVoice(frequency,q,pan,loop=false){
  const nodes=[];
  const add=node=>{nodes.push(node);return node;};
  try{
   const source=add(context.createBufferSource()),filter=add(context.createBiquadFilter()),gain=add(context.createGain());
   const stereo=typeof context.createStereoPanner==='function'?add(context.createStereoPanner()):null;
   source.buffer=buffer;source.loop=loop;
   filter.type='bandpass';filter.frequency.value=frequency;filter.Q.value=q;gain.gain.value=0;
   source.connect(filter).connect(gain);
   if(stereo){stereo.pan.value=pan;gain.connect(stereo).connect(output);}
   else gain.connect(output);
   return {nodes,source,filter,gain,stereo};
  }catch{stop(nodes[0]);nodes.slice(1).forEach(disconnect);return null;}
 }
 function releaseStreetVoice(voice){
  voice.source.onended=null;
  stop(voice.source);voice.nodes.slice(1).forEach(disconnect);
  stepVoices.delete(voice);
 }
 function tapStep(material,pan,amount,delay,space){
  if(stepVoices.size>=12)return;
  const [frequency,q,duration,peak]=FOOTSTEP_VOICES[material];
  const voice=streetVoice(frequency*(1-.30*space)*(.94+.12*random()),q,pan);
  if(!voice)return;
  const now=context.currentTime+delay,end=now+duration;
  stepVoices.add(voice);
  try{
   voice.gain.gain.setValueAtTime(0,now);
   voice.gain.gain.linearRampToValueAtTime(peak*amount,now+.007);
   voice.gain.gain.setTargetAtTime(0,now+.012,duration*.21);
   voice.source.onended=()=>releaseStreetVoice(voice);
   voice.source.start(now,random()*12);voice.source.stop(end);
   recordPeak();
  }catch{releaseStreetVoice(voice);}
 }
 const streetEnabled=soundscape!==false&&soundscape?.enabled!==false;
 function footstep(step){
  if(!running||disposed||!streetEnabled||step.sequence<=lastStep||!Object.hasOwn(FOOTSTEP_VOICES,step.material))return;
  lastStep=step.sequence;
  const pan=step.foot==='left'?-.15:.15,local=unit(step.enclosure);
  tapStep(step.material,pan,1,0,local);
  if(step.wet)tapStep('splash',pan,.65,.018,local);
  if(local>.1)tapStep(step.material,-pan,.24*local,.044,local);
 }
 function updateStreet(scene){
  if(!streetEnabled)return;
  const space=unit(scene?.acousticEnclosure),now=context.currentTime;
  if(Number.isFinite(scene?.acousticEnclosure)&&space!==enclosure){
   enclosure=space;
   for(const voice of voices){
    if(voice.kind==='room'||voice.kind==='water')continue;
    voice.filter.frequency.setTargetAtTime(layers[voice.kind].frequency*(1-.30*space),now,.18);
   }
  }
  for(const step of scene?.footsteps??[])footstep(step);
  const car=scene?.passingTraffic;
  if(car?.gain>0&&!passing){
   passing=streetVoice(car.frequency,.65,car.pan,true);
   if(passing)try{passing.source.start(now,8);recordPeak();}
   catch{releaseStreetVoice(passing);passing=null;}
  }
  if(!passing)return;
  if(car?.gain>0){
   passing.releaseAt=null;
   passing.filter.frequency.setTargetAtTime(car.frequency*(1-.35*space),now,.12);
   passing.stereo?.pan.setTargetAtTime(car.pan,now,.10);
   passing.gain.gain.setTargetAtTime(car.gain*(1-.75*space),now,.12);
  }else if(passing.releaseAt==null){
   passing.gain.gain.setTargetAtTime(0,now,.10);passing.releaseAt=now+.48;
  }else if(now>=passing.releaseAt){releaseStreetVoice(passing);passing=null;}
 }
 function random(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;}
 function between([a,b]){return a+(b-a)*random();}
 function countNodes(){
  return disposed?0:baseNodes+(sfxOutput?1:0)+(crowd?3:0)+(lfo?1:0)+modulations.reduce((n,m)=>n+m.depths.length+1,0)+(event?2:0)+(rain?4:0)+(bikeNoise?3:0)+(bell?3:0)+(motor?2:0)+(reverseCue?2:0)+
   (passing?.nodes.length??0)+[...stepVoices].reduce((sum,voice)=>sum+voice.nodes.length,0)+[...fishingVoices].reduce((sum,voice)=>sum+voice.nodes.length,0)+[...stallVoices].reduce((sum,voice)=>sum+voice.nodes.length,0)+[...eventVoices].reduce((sum,voice)=>sum+voice.nodes.length,0);
 }
 function ensureSfxOutput(){
  if(disposed)return null;
  if(sfxOutput)return sfxOutput;
  let node=null;
  try{
   node=context.createGain();
   node.gain.value=sfxLevel;
   node.connect(context.destination);
   sfxOutput=node;
   return sfxOutput;
  }catch{
   disconnect(node);
   return null;
  }
 }
 function releaseSfxOutput(){
  if(!sfxOutput)return;
  try{resetParam(sfxOutput.gain,0);}catch{/* Context may already be closed. */}
  disconnect(sfxOutput);
  sfxOutput=null;
 }
 function maybeReleaseSfxOutput(){
  if(sfxOutput&&fishingVoices.size===0&&stallVoices.size===0&&!bell&&sfxEventVoices===0)releaseSfxOutput();
 }
 function recordPeak(){peakNodes=Math.max(peakNodes,countNodes());}
 if(enabled.activity){
  let source,filter,gain;
  try{
   source=context.createBufferSource();filter=context.createBiquadFilter();gain=context.createGain();
   source.buffer=buffer;source.loop=true;
   filter.type='bandpass';filter.frequency.value=550;filter.Q.value=.45;gain.gain.value=0;
   source.connect(filter).connect(gain).connect(output);
   source.start(0,13.55);
   crowd={source,filter,gain,kind:'crowd',maximum:.045,target:0};
   recordPeak();
  }catch{stop(source);disconnect(filter);disconnect(gain);enabled.activity=false;}
 }
 function releaseRain(branch=rain){
  if(!branch)return;
  if(branch.gain)resetParam(branch.gain.gain,0);
  stop(branch.source);disconnect(branch.bandpass);disconnect(branch.lowpass);disconnect(branch.gain);
  if(branch===rain){
   rain=null;rainSurfaceState=null;
   if(foliageRainAdjusted&&foliage&&!disposed){
    foliage.filter.frequency.setTargetAtTime(AMBIENCE_LAYERS.foliage.frequency,context.currentTime,.25);
    foliageRainAdjusted=false;
   }
  }
 }
 function updateRain(mix,scene){
  const next=scene?.weather===undefined?unit(mix?.rain)>0:scene.weather==='rain';
  if(next!==raining){raining=next;resetEcology();}
  const weight=next?unit(mix?.rain):0;
  if(!supported||!weight){releaseRain();return;}
  const explicitSurface=scene?.rainSurface??scene?.surface;
  const surfaceProfile=explicitSurface!==undefined
   ?rainSurfaceProfile({surface:explicitSurface,foliageWeight:unit(scene?.foliageRain??mix?.foliage??scene?.weights?.green),enclosure:scene?.enclosure})
   :null;
  const desiredBandpass=surfaceProfile?surfaceProfile.bandpassHz:1100;
  const desiredQ=surfaceProfile?surfaceProfile.bandpassQ:.55;
  const desiredCutoff=surfaceProfile?surfaceProfile.lowpassHz:(scene?.enclosure==='interior'?650:2200);
  if(!rain){
   const branch={target:0,cutoff:0,bandpassHz:desiredBandpass,bandpassQ:desiredQ};
   try{
    branch.source=context.createBufferSource();
    branch.bandpass=context.createBiquadFilter();
    branch.lowpass=context.createBiquadFilter();
    branch.gain=context.createGain();
    branch.source.buffer=buffer;branch.source.loop=true;
    branch.bandpass.type='bandpass';branch.bandpass.frequency.value=desiredBandpass;branch.bandpass.Q.value=desiredQ;
    branch.lowpass.type='lowpass';branch.lowpass.Q.value=.4;
    branch.lowpass.frequency.value=branch.cutoff=desiredCutoff;
    branch.gain.gain.value=0;
    branch.gain.gain.setTargetAtTime(weight*.08,context.currentTime,.15);
    branch.target=weight*.08;
    branch.source.connect(branch.bandpass).connect(branch.lowpass).connect(branch.gain).connect(output);
    branch.source.start();
   }catch{releaseRain(branch);rainFailures++;return;}
   rain=branch;recordPeak();
  }
  if(rain.bandpassHz!==desiredBandpass){
   rain.bandpass.frequency.setTargetAtTime(desiredBandpass,context.currentTime,.18);
   rain.bandpassHz=desiredBandpass;
  }
  if(rain.bandpassQ!==desiredQ){
   rain.bandpass.Q.setTargetAtTime(desiredQ,context.currentTime,.18);
   rain.bandpassQ=desiredQ;
  }
  if(rain.cutoff!==desiredCutoff){
   rain.lowpass.frequency.setTargetAtTime(desiredCutoff,context.currentTime,.15);
   rain.cutoff=desiredCutoff;
  }
  if(surfaceProfile){
   rainSurfaceState=surfaceProfile;
   if(foliage&&surfaceProfile.foliageRustleHz!==AMBIENCE_LAYERS.foliage.frequency){
    foliage.filter.frequency.setTargetAtTime(surfaceProfile.foliageRustleHz,context.currentTime,.22);
    foliageRainAdjusted=true;
   }
  }else if(foliageRainAdjusted&&foliage){
   foliage.filter.frequency.setTargetAtTime(AMBIENCE_LAYERS.foliage.frequency,context.currentTime,.22);
   foliageRainAdjusted=false;rainSurfaceState=null;
  }
  const target=weight*.08;
  if(target!==rain.target){
   rain.gain.gain.setTargetAtTime(target,context.currentTime,.15);
   rain.target=target;
  }
 }
 function updateWaterfront(scene,placeId){
  const hasWaterfront=Boolean(scene?.waterfront)||Number.isFinite(scene?.windSpeed);
  const now=context.currentTime;
  if(!hasWaterfront){
   if(waterfrontAdjusted){
    if(water){
     water.filter.frequency.setTargetAtTime(AMBIENCE_LAYERS.water.frequency,now,.35);
     water.filter.Q.setTargetAtTime(AMBIENCE_LAYERS.water.Q,now,.35);
    }
    if(lfo)lfo.frequency.setTargetAtTime(.18,now,.45);
    waterfrontAdjusted=false;waterfrontState=null;
   }
   return;
  }
  const wave=waterfrontWaveProfile({
   windSpeed:scene?.waterfront?.windSpeed??scene?.windSpeed??0,
   distance:scene?.waterfront?.distance??scene?.waterDistance??0,
   maxDistance:scene?.waterfront?.maxDistance,
   placeId,
  });
  waterfrontState=wave;waterfrontAdjusted=true;
  if(water){
   water.filter.frequency.setTargetAtTime(wave.centerHz,now,.35);
   water.filter.Q.setTargetAtTime(wave.filterQ,now,.35);
  }
  if(lfo)lfo.frequency.setTargetAtTime(wave.lfoHz,now,.45);
 }
 function updateUndergroundReverb(scene){
  const now=context.currentTime;
  if(scene?.profile==='wuyi-underground'){
   const reverb=scene?.reverb;
   const enterFade=Number.isFinite(reverb?.enterFadeSeconds)&&reverb.enterFadeSeconds>0?reverb.enterFadeSeconds:.42;
   const exitFade=Number.isFinite(reverb?.exitFadeSeconds)&&reverb.exitFadeSeconds>0?reverb.exitFadeSeconds:.85;
   const dampingHz=Number.isFinite(reverb?.dampingHz)&&reverb.dampingHz>0?Math.max(40,Math.min(2000,reverb.dampingHz)):165;
   const decaySeconds=Number.isFinite(reverb?.decaySeconds)&&reverb.decaySeconds>=0?Math.min(4,reverb.decaySeconds):1.25;
   const wetness=Number.isFinite(reverb?.wetness)?unit(reverb.wetness):.82;
   const filterQ=Number((AMBIENCE_LAYERS.room.Q+unit(decaySeconds/2)*.6).toFixed(3));
   if(room){
    if(undergroundState.dampingHz!==dampingHz){
     room.filter.frequency.setTargetAtTime(dampingHz,now,enterFade);
    }
    if(undergroundState.filterQ!==filterQ){
     room.filter.Q.setTargetAtTime(filterQ,now,enterFade);
    }
   }
   undergroundState={active:true,decaySeconds,dampingHz,filterQ,wetness,fadeSeconds:enterFade,exitFadeSeconds:exitFade};
   return {fade:enterFade,gainScale:wetness};
  }
  if(undergroundState.active){
   const exitFade=undergroundState.exitFadeSeconds??.85;
   if(room){
    room.filter.frequency.setTargetAtTime(AMBIENCE_LAYERS.room.frequency,now,exitFade);
    room.filter.Q.setTargetAtTime(AMBIENCE_LAYERS.room.Q,now,exitFade);
   }
   undergroundState={active:false,decaySeconds:0,dampingHz:AMBIENCE_LAYERS.room.frequency,filterQ:AMBIENCE_LAYERS.room.Q,wetness:0,fadeSeconds:exitFade,exitFadeSeconds:exitFade};
   return {fade:exitFade,gainScale:1};
  }
  return {fade,gainScale:1};
 }
 function detachModulation({voice,multiplier,depths,rewired},oscillator){
  for(const depth of depths){
   try{oscillator.disconnect(depth);}catch{/* Connection may have failed during setup. */}
   disconnect(depth);
  }
  disconnect(multiplier);
  if(rewired){disconnect(voice.gain);voice.gain.connect(output);}
 }
 function attachModulation(oscillator,kind,voice,base,depth,frequencyDepth=0){
  if(!enabled[kind]||!voice)return;
  const modulation={voice,multiplier:null,depths:[],rewired:false};
  function route(param,amount){
   const gain=context.createGain();modulation.depths.push(gain);
   gain.gain.value=amount;oscillator.connect(gain).connect(param);
  }
  try{
   const multiplier=modulation.multiplier=context.createGain();
   multiplier.gain.value=base;
   route(multiplier.gain,depth);
   if(frequencyDepth)route(voice.filter.frequency,frequencyDepth);
   multiplier.connect(output);
   voice.gain.disconnect();modulation.rewired=true;voice.gain.connect(multiplier);
   modulations.push(modulation);
  }catch{detachModulation(modulation,oscillator);enabled[kind]=false;}
 }
 function stopModulation(){
  if(!lfo)return;
  for(const modulation of modulations)detachModulation(modulation,lfo);
  modulations=[];stop(lfo);lfo=null;
 }
 function startModulation(){
  if(!(enabled.water&&water)&&!(enabled.wind&&foliage))return;
  try{
   lfo=context.createOscillator();lfo.type='sine';lfo.frequency.value=.18;lfo.start();
  }catch{stop(lfo);lfo=null;enabled.water=false;enabled.wind=false;return;}
  attachModulation(lfo,'water',water,.86,.14,110);
  attachModulation(lfo,'wind',foliage,.92,.08);
  if(!modulations.length)stopModulation();
  recordPeak();
 }
 function finishEvent(expected,interrupt=false){
  if(!expected||event!==expected)return;
  event=null;
  const {oscillator,envelope}=expected;
  oscillator.onended=null;
  resetParam(oscillator.frequency,0);resetParam(envelope.gain,0);
  if(interrupt)stop(oscillator);else disconnect(oscillator);
  disconnect(envelope);
 }
 function resetEcology(){
  greenEntered=false;period=null;deadline=null;finishEvent(event,true);
 }
 function playEvent(now,green,profile){
  let oscillator,envelope;
  try{
   oscillator=context.createOscillator();envelope=context.createGain();
   oscillator.type='sine';oscillator.connect(envelope).connect(output);
   const duration=between(profile.duration),[minPulses,maxPulses]=profile.pulses;
   const pulses=minPulses+Math.floor(random()*(maxPulses-minPulses+1)),step=duration/pulses;
   const peak=profile.peak*green*(raining?.30:1),nyquist=context.sampleRate*.49;
   const pitch=()=>Math.min(nyquist,between(profile.pitch));
   envelope.gain.value=0;
   for(let i=0;i<pulses;i++){
    const start=now+i*step,end=start+step*.85,edge=Math.min(.035,(end-start)/2);
    oscillator.frequency.setValueAtTime(pitch(),start);
    if(profile.kind==='bird')oscillator.frequency.linearRampToValueAtTime(pitch(),end);
    envelope.gain.setValueAtTime(0,start);
    envelope.gain.linearRampToValueAtTime(peak,start+edge);
    envelope.gain.setValueAtTime(peak,end-edge);
    envelope.gain.linearRampToValueAtTime(0,end);
   }
   const current={oscillator,envelope,kind:profile.kind,end:now+duration};
   event=current;oscillator.onended=()=>finishEvent(current);
   oscillator.start(now);oscillator.stop(current.end);played++;
   recordPeak();
  }catch{
   if(oscillator)oscillator.onended=null;
   stop(oscillator);disconnect(envelope);event=null;deadline=null;enabled.ecology=false;
  }
 }
 function updateEcology(scene){
  if(!enabled.ecology)return;
  const green=unit(scene?.weights?.green);
  if(scene?.enclosure==='interior'||green<(greenEntered?.25:.35)){resetEcology();return;}
  greenEntered=true;
  const time=Object.hasOwn(ECOLOGY,scene?.time)?scene.time:'day',profile=ECOLOGY[time],now=context.currentTime;
  if(period!==time){period=time;deadline=null;finishEvent(event,true);}
  if(deadline===null||now-deadline>.5){deadline=now+between(profile.interval);return;}
  if(now<deadline||event)return;
  playEvent(now,green,profile);
  if(enabled.ecology)deadline=now+between(profile.interval);
 }
 function releaseBikeNoise(branch=bikeNoise){
  if(!branch)return;
  if(branch===bikeNoise)bikeNoise=null;
  branch.source.onended=null;
  stop(branch.source);disconnect(branch.filter);disconnect(branch.gain);
 }
 function releaseBell(branch=bell){
  if(!branch)return;
  if(branch===bell)bell=null;
  for(const oscillator of branch.oscillators){
   oscillator.onended=null;stop(oscillator);
  }
  disconnect(branch.gain);
  maybeReleaseSfxOutput();
 }
 function releaseMotor(branch=motor){
  if(!branch)return;
  if(branch===motor)motor=null;
  if(branch.source)branch.source.onended=null;
  stop(branch.source);disconnect(branch.gain);
 }
 function releaseReverseCue(branch=reverseCue){
  if(!branch)return;
  if(branch===reverseCue)reverseCue=null;
  if(branch.source)branch.source.onended=null;
  stop(branch.source);disconnect(branch.gain);
 }
 function releaseVehicleAudio(){
  releaseBikeNoise();releaseBell();releaseMotor();releaseReverseCue();
  nextReverseCue=0;previousRideSpeed=0;previousChassis=null;horn=null;
 }
 function releaseFishingVoice(voice){
  if(!voice)return;
  for(const src of voice.sources){src.onended=null;stop(src);}
  for(const node of voice.others)disconnect(node);
  fishingVoices.delete(voice);
  maybeReleaseSfxOutput();
 }
 function releaseAllFishingVoices(){
  for(const voice of [...fishingVoices])releaseFishingVoice(voice);
 }
 function recordFishingEvent(eventKey){
  if(!eventKey)return;
  fishingEventIds.add(eventKey);
  fishingEventOrder.push(eventKey);
  while(fishingEventOrder.length>32)fishingEventIds.delete(fishingEventOrder.shift());
 }
 function playFishingCue(rawCue,options={}){
  const cue=normalizeFishingCue(rawCue);
  if(!cue||disposed||!running||sfxLevel<=0||fishingVoices.size>=6)return false;
  const now=context.currentTime,spec=FISHING_CUES[cue];
  const rawKey=options?.eventId??options?.dedupeKey??options?.key??null;
  const eventKey=rawKey!=null&&rawKey!==''?String(rawKey):null;
  if(eventKey&&fishingEventIds.has(eventKey))return false;
  const previousAt=fishingLastAt.get(cue);
  if(previousAt!==undefined&&now-previousAt<spec.cooldown)return false;
  const hasOsc=typeof context.createOscillator==='function';
  if(cue!=='cast'&&!hasOsc)return false;
  const sfxBus=ensureSfxOutput();
  if(!sfxBus)return false;
  const voice={sources:[],others:[],nodes:[]};
  const trackSource=node=>{voice.sources.push(node);voice.nodes.push(node);return node;};
  const trackNode=node=>{voice.others.push(node);voice.nodes.push(node);return node;};
  const intensity=options?.intensity===undefined?1:Math.max(.2,Math.min(1,Number(options.intensity)||1));
  const tension=unit(options?.tension??0);
  try{
   const env=trackNode(context.createGain());
   env.gain.value=0;
   env.connect(sfxBus);
   const end=now+spec.duration;
   let primary=null;
   if(cue==='cast'){
    const src=trackSource(context.createBufferSource()),filter=trackNode(context.createBiquadFilter());
    src.buffer=buffer;src.loop=false;
    filter.type='bandpass';filter.Q.value=1.2;
    filter.frequency.setValueAtTime(520,now);
    filter.frequency.linearRampToValueAtTime(1480,end);
    env.gain.setValueAtTime(0,now);
    env.gain.linearRampToValueAtTime(.085*intensity,now+.03);
    env.gain.linearRampToValueAtTime(0,end);
    src.connect(filter).connect(env);
    primary=src;
    src.start(now,random()*10);src.stop(end);
   }else if(cue==='splash'){
    const osc=trackSource(context.createOscillator());
    osc.type='sine';
    osc.frequency.setValueAtTime(540,now);
    osc.frequency.linearRampToValueAtTime(190,now+.13);
    osc.connect(env);
    const noise=trackSource(context.createBufferSource()),filter=trackNode(context.createBiquadFilter());
    noise.buffer=buffer;noise.loop=false;
    filter.type='bandpass';filter.frequency.value=1450;filter.Q.value=.7;
    noise.connect(filter).connect(env);
    env.gain.setValueAtTime(0,now);
    env.gain.linearRampToValueAtTime(.09*intensity,now+.012);
    env.gain.setTargetAtTime(0,now+.02,.045);
    primary=noise;
    osc.start(now);osc.stop(now+.14);
    noise.start(now,random()*10);noise.stop(end);
   }else if(cue==='bite'){
    const osc=trackSource(context.createOscillator());
    osc.type='sine';
    osc.frequency.setValueAtTime(880,now);
    osc.frequency.setValueAtTime(1180,now+.10);
    osc.connect(env);
    env.gain.setValueAtTime(0,now);
    env.gain.linearRampToValueAtTime(.095*intensity,now+.01);
    env.gain.linearRampToValueAtTime(0,now+.085);
    env.gain.setValueAtTime(0,now+.10);
    env.gain.linearRampToValueAtTime(.095*intensity,now+.11);
    env.gain.linearRampToValueAtTime(0,end);
    primary=osc;
    osc.start(now);osc.stop(end);
   }else if(cue==='reel'){
    const osc=trackSource(context.createOscillator());
    osc.type='triangle';
    const baseHz=680+420*tension;
    osc.frequency.setValueAtTime(baseHz,now);
    osc.frequency.linearRampToValueAtTime(baseHz*1.12,end);
    osc.connect(env);
    env.gain.setValueAtTime(0,now);
    env.gain.linearRampToValueAtTime(.055*intensity,now+.008);
    env.gain.linearRampToValueAtTime(0,end);
    primary=osc;
    osc.start(now);osc.stop(end);
   }else if(cue==='snap'){
    const osc=trackSource(context.createOscillator());
    osc.type='sawtooth';
    osc.frequency.setValueAtTime(920,now);
    osc.frequency.linearRampToValueAtTime(160,end);
    osc.connect(env);
    env.gain.setValueAtTime(0,now);
    env.gain.linearRampToValueAtTime(.10*intensity,now+.006);
    env.gain.linearRampToValueAtTime(0,end);
    primary=osc;
    osc.start(now);osc.stop(end);
   }else if(cue==='catch'){
    const osc=trackSource(context.createOscillator());
    osc.type='sine';
    osc.frequency.setValueAtTime(660,now);
    osc.frequency.setValueAtTime(990,now+.13);
    osc.connect(env);
    env.gain.setValueAtTime(0,now);
    env.gain.linearRampToValueAtTime(.095*intensity,now+.015);
    env.gain.linearRampToValueAtTime(.035*intensity,now+.12);
    env.gain.linearRampToValueAtTime(.10*intensity,now+.145);
    env.gain.linearRampToValueAtTime(0,end);
    primary=osc;
    osc.start(now);osc.stop(end);
   }
   fishingVoices.add(voice);
   fishingLastAt.set(cue,now);
   recordFishingEvent(eventKey);
   fishingPlayed++;lastFishingCue=cue;
   primary.onended=()=>releaseFishingVoice(voice);
   recordPeak();
   return true;
  }catch{
   releaseFishingVoice(voice);
   return false;
  }
 }
 function releaseStallVoice(voice){
  if(!voice)return;
  for(const src of voice.sources){src.onended=null;stop(src);}
  for(const node of voice.others)disconnect(node);
  stallVoices.delete(voice);
  maybeReleaseSfxOutput();
 }
 function releaseAllStallVoices(){
  for(const voice of [...stallVoices])releaseStallVoice(voice);
 }
 function recordStallEvent(eventKey){
  if(!eventKey)return;
  stallEventIds.add(eventKey);
  stallEventOrder.push(eventKey);
  while(stallEventOrder.length>32)stallEventIds.delete(stallEventOrder.shift());
 }
 function playStallCue(rawCue,options={}){
  const cue=normalizeStallCue(rawCue);
  if(!cue||disposed||!running||sfxLevel<=0||stallVoices.size>=6)return false;
  const now=context.currentTime,spec=STALL_CUES[cue];
  const rawKey=options?.eventId??options?.dedupeKey??options?.key??null;
  const eventKey=rawKey!=null&&rawKey!==''?String(rawKey):null;
  if(eventKey&&stallEventIds.has(eventKey))return false;
  const previousAt=stallLastAt.get(cue);
  if(previousAt!==undefined&&now-previousAt<spec.cooldown)return false;
  const hasOsc=typeof context.createOscillator==='function';
  if((cue==='ladle-clink'||cue==='plate-serve')&&!hasOsc)return false;
  const sfxBus=ensureSfxOutput();
  if(!sfxBus)return false;
  const voice={sources:[],others:[],nodes:[]};
  const trackSource=node=>{voice.sources.push(node);voice.nodes.push(node);return node;};
  const trackNode=node=>{voice.others.push(node);voice.nodes.push(node);return node;};
  const intensity=options?.intensity===undefined?1:Math.max(.2,Math.min(1,Number(options.intensity)||1));
  const heat=unit(options?.heat??.85);
  try{
   const env=trackNode(context.createGain());
   env.gain.value=0;
   env.connect(sfxBus);
   const end=now+spec.duration;
   let primary=null;
   if(cue==='tofu-sizzle'){
    const src=trackSource(context.createBufferSource()),band=trackNode(context.createBiquadFilter()),high=trackNode(context.createBiquadFilter());
    src.buffer=buffer;src.loop=false;
    band.type='bandpass';band.Q.value=.95;
    band.frequency.setValueAtTime(2200+650*heat,now);
    band.frequency.linearRampToValueAtTime(3600+400*heat,end);
    high.type='highpass';high.frequency.value=1250;
    src.connect(band).connect(high).connect(env);
    env.gain.setValueAtTime(0,now);
    env.gain.linearRampToValueAtTime(.085*intensity,now+.018);
    env.gain.linearRampToValueAtTime(.048*intensity,now+.13);
    env.gain.linearRampToValueAtTime(.072*intensity,now+.19);
    env.gain.linearRampToValueAtTime(0,end);
    primary=src;
    src.start(now,random()*10);src.stop(end);
   }else if(cue==='noodles-simmer'){
    const steam=trackSource(context.createBufferSource()),filter=trackNode(context.createBiquadFilter());
    steam.buffer=buffer;steam.loop=false;
    filter.type='bandpass';filter.frequency.value=920+260*heat;filter.Q.value=.65;
    steam.connect(filter).connect(env);
    if(hasOsc){
     const bubble=trackSource(context.createOscillator());
     bubble.type='sine';
     bubble.frequency.setValueAtTime(175+45*heat,now);
     bubble.frequency.linearRampToValueAtTime(255+50*heat,now+.18);
     bubble.frequency.linearRampToValueAtTime(190,end);
     bubble.connect(env);
     bubble.start(now);bubble.stop(end);
    }
    env.gain.setValueAtTime(0,now);
    env.gain.linearRampToValueAtTime(.068*intensity,now+.04);
    env.gain.linearRampToValueAtTime(.052*intensity,now+.26);
    env.gain.linearRampToValueAtTime(0,end);
    primary=steam;
    steam.start(now,random()*10);steam.stop(end);
   }else if(cue==='ladle-clink'){
    const osc=trackSource(context.createOscillator());
    osc.type='triangle';
    osc.frequency.setValueAtTime(1480,now);
    osc.frequency.setValueAtTime(2220,now+.055);
    osc.connect(env);
    env.gain.setValueAtTime(0,now);
    env.gain.linearRampToValueAtTime(.075*intensity,now+.008);
    env.gain.linearRampToValueAtTime(0,end);
    primary=osc;
    osc.start(now);osc.stop(end);
   }else if(cue==='plate-serve'){
    const osc=trackSource(context.createOscillator());
    osc.type='sine';
    osc.frequency.setValueAtTime(523,now);
    osc.frequency.setValueAtTime(784,now+.11);
    osc.connect(env);
    env.gain.setValueAtTime(0,now);
    env.gain.linearRampToValueAtTime(.082*intensity,now+.012);
    env.gain.linearRampToValueAtTime(.028*intensity,now+.10);
    env.gain.linearRampToValueAtTime(.088*intensity,now+.125);
    env.gain.linearRampToValueAtTime(0,end);
    primary=osc;
    osc.start(now);osc.stop(end);
   }
   stallVoices.add(voice);
   stallLastAt.set(cue,now);
   recordStallEvent(eventKey);
   stallPlayed++;lastStallCue=cue;
   primary.onended=()=>releaseStallVoice(voice);
   recordPeak();
   return true;
  }catch{
   releaseStallVoice(voice);
   return false;
  }
 }
 function releaseEventVoice(voice){
  if(!voice)return;
  for(const src of voice.sources){src.onended=null;stop(src);}
  for(const node of voice.nodes)disconnect(node);
  const remaining=Math.max(0,(eventCueCounts.get(voice.cue)??1)-1);
  if(remaining>0)eventCueCounts.set(voice.cue,remaining);else eventCueCounts.delete(voice.cue);
  if(voice.isSfx&&eventVoices.has(voice))sfxEventVoices=Math.max(0,sfxEventVoices-1);
  eventVoices.delete(voice);
  maybeReleaseSfxOutput();
 }
 function releaseAllEventVoices(){
  for(const voice of [...eventVoices])releaseEventVoice(voice);
  eventCueCounts.clear();
  sfxEventVoices=0;
  maybeReleaseSfxOutput();
 }
 function pruneEventVoices(now=Number.isFinite(context.currentTime)?context.currentTime:0){
  for(const voice of [...eventVoices])if(voice.end<=now)releaseEventVoice(voice);
 }
 function playEventCue(id,options={},whenSec){
  if(typeof id!=='string'||!Object.hasOwn(EVENT_CUES,id))return false;
  if(disposed||!running)return false;
  const spec=EVENT_CUES[id];
  const isSfx=spec.category!=='ambience';
  if(isSfx&&sfxLevel<=0)return false;
  const now=Number.isFinite(context.currentTime)?context.currentTime:0;
  pruneEventVoices(now);
  if(eventVoices.size>=12)return false;
  if((eventCueCounts.get(id)??0)>=spec.maxVoices)return false;
  const previousAt=eventLastAt.get(id);
  if(previousAt!==undefined&&now-previousAt<spec.cooldown)return false;
  const delaySec=Number.isFinite(options?.delaySec)?Math.max(0,options.delaySec):0;
  let startAt=now+delaySec;
  if(Number.isFinite(options?.when))startAt=Math.max(now,options.when);
  if(Number.isFinite(whenSec))startAt=Math.max(now,whenSec);
  const bus=isSfx?ensureSfxOutput():output;
  if(!bus)return false;
  let rendered=null;
  try{rendered=renderEventCue(context,bus,buffer,id,{...options,when:startAt});}catch{rendered=null;}
  if(!rendered){maybeReleaseSfxOutput();return false;}
  const sources=Array.isArray(rendered.sources)?rendered.sources:[];
  const nodes=Array.isArray(rendered.nodes)?rendered.nodes:[];
  const end=Number.isFinite(rendered.end)?rendered.end:startAt+spec.duration;
  const voice={cue:id,sources,nodes,end,isSfx};
  eventVoices.add(voice);
  if(isSfx)sfxEventVoices++;
  eventLastAt.set(id,now);
  eventCueCounts.set(id,(eventCueCounts.get(id)??0)+1);
  eventPlayed++;lastEventCue=id;
  const lastSource=sources.at(-1);
  if(lastSource)lastSource.onended=()=>releaseEventVoice(voice);
  recordPeak();
  return true;
 }
 function ringBikeBell(loadout){
  const now=context.currentTime;
  if(disposed||!running||sfxLevel<=0||bell||now-bellAt<.45||typeof context.createOscillator!=='function')return false;
  const sfxBus=ensureSfxOutput();
  if(!sfxBus)return false;
  const electronic=(loadout===undefined?horn:typeof loadout==='string'?loadout:loadout?.horn)===SCOOTER_PART_IDS.horn;
  const duration=electronic?.23:.185;
  const branch={gain:null,oscillators:[]};
  try{
   branch.gain=context.createGain();
   const envelope=branch.gain.gain;
   envelope.setValueAtTime(0,now);
   envelope.linearRampToValueAtTime(electronic?.078:.10,now+.005);
   if(electronic)envelope.setValueAtTime(.078,now+.14);
   envelope.exponentialRampToValueAtTime(.0001,now+duration);
   branch.gain.connect(sfxBus);
   for(const frequency of electronic?[410,525]:[1250,1900]){
    const oscillator=context.createOscillator();branch.oscillators.push(oscillator);
    if(electronic)oscillator.type='triangle';
    oscillator.frequency.value=frequency;oscillator.connect(branch.gain);
   }
   bell=branch;bellAt=now;
   branch.oscillators.at(-1).onended=()=>releaseBell(branch);
   for(const oscillator of branch.oscillators){oscillator.start(now);oscillator.stop(now+duration);}
   recordPeak();return true;
  }catch{releaseBell(branch);return false;}
 }
 function updateMotor(profile,speed,cruise,drive,load){
  const now=context.currentTime;
  if(!profile||(speed<.35&&drive===0)){
   if(motor&&!motor.ending){
    const branch=motor;
    branch.ending=true;
    branch.gain.gain.setTargetAtTime(0,now,.03);
    branch.source.onended=()=>releaseMotor(branch);
    branch.source.stop(now+.18);
   }
   return;
  }
  if(motor?.ending)releaseMotor();
  if(!motor){
   const branch={};
   try{
    branch.source=context.createOscillator();branch.gain=context.createGain();
    branch.source.type=profile.type;branch.source.frequency.value=profile.baseHz;
    branch.gain.gain.value=0;
    branch.source.connect(branch.gain).connect(output);
    branch.source.start(now);motor=branch;recordPeak();
   }catch{releaseMotor(branch);return;}
  }
  const rolling=unit(speed/cruise);
  const frequency=(profile.baseHz+profile.sweepHz*rolling+profile.driveHz*drive)*(1-.16*load);
  const gain=profile.rollGain*rolling+profile.driveGain*drive*(1+.40*load);
  motor.source.frequency.setTargetAtTime(frequency,now,drive?.055:.14);
  motor.gain.gain.setTargetAtTime(gain,now,drive?.036:.12);
 }
 function updateReverseCue(reversing){
  if(!reversing){releaseReverseCue();return;}
  const now=context.currentTime;
  if(reverseCue||now<nextReverseCue||typeof context.createOscillator!=='function')return;
  nextReverseCue=now+.9;
  const branch={};
  try{
   branch.source=context.createOscillator();branch.gain=context.createGain();
   branch.source.type='sine';branch.source.frequency.value=720;
   const envelope=branch.gain.gain;
   envelope.setValueAtTime(0,now);
   envelope.linearRampToValueAtTime(.026,now+.015);
   envelope.linearRampToValueAtTime(0,now+.135);
   branch.source.connect(branch.gain).connect(output);
   reverseCue=branch;branch.source.onended=()=>releaseReverseCue(branch);
   branch.source.start(now);branch.source.stop(now+.145);recordPeak();
  }catch{releaseReverseCue(branch);}
 }
 function updateBikeNoise(speed,profile,{wetBrake=0,skid=0,skateboard=false}={}){
  const now=context.currentTime;
  if(speed<.5&&!wetBrake&&!skid){
   const branch=bikeNoise;
   if(branch&&!branch.ending){
    branch.ending=true;branch.gain.gain.setTargetAtTime(0,now,.025);
    branch.source.onended=()=>releaseBikeNoise(branch);branch.source.stop(now+.15);
   }
   return;
  }
  if(bikeNoise?.ending)releaseBikeNoise();
  if(!bikeNoise){
   const branch={};
   try{
    branch.source=context.createBufferSource();branch.filter=context.createBiquadFilter();branch.gain=context.createGain();
    branch.source.buffer=buffer;branch.source.loop=true;branch.filter.type='bandpass';branch.filter.Q.value=.65;
    branch.gain.gain.value=0;branch.source.connect(branch.filter).connect(branch.gain).connect(output);
    branch.source.start(now);bikeNoise=branch;recordPeak();
   }catch{if(branch.source)releaseBikeNoise(branch);return;}
  }
  const rolling=unit(speed/18);
  bikeNoise.filter.frequency.value=profile.tireHz+profile.tireSweep*rolling+(skateboard?480:0)+1550*wetBrake+480*skid;
  bikeNoise.filter.Q.value=.65+2.15*skid;
  bikeNoise.gain.gain.setTargetAtTime(profile.tireGain*rolling+.072*wetBrake+.095*skid,now,.07);
 }
 function setRunning(value){
  const next=Boolean(value)&&!disposed;
  if(next===running)return;
  running=next;
  if(running){startModulation();return;}
  resetEcology();stopModulation();releaseRain();releaseVehicleAudio();releaseAllFishingVoices();releaseAllStallVoices();releaseAllEventVoices();raining=false;
  for(const voice of stepVoices)releaseStreetVoice(voice);
  if(passing){releaseStreetVoice(passing);passing=null;}
  for(const voice of voices){resetParam(voice.gain.gain,0);voice.target=0;voice.appliedGain=0;}
  if(room&&undergroundState.active){
   resetParam(room.filter.frequency,AMBIENCE_LAYERS.room.frequency);
   resetParam(room.filter.Q,AMBIENCE_LAYERS.room.Q);
  }
  undergroundState={active:false,decaySeconds:0,dampingHz:AMBIENCE_LAYERS.room.frequency,filterQ:AMBIENCE_LAYERS.room.Q,wetness:0,fadeSeconds:fade,exitFadeSeconds:.85};
  if(crowd){resetParam(crowd.gain.gain,0);crowd.target=0;crowd.appliedGain=0;}
  resetParam(output.gain,0);resetParam(duckGain.gain,duckGain.gain.value);releaseSfxOutput();
 }
 function setTarget(voice,weight,customFade=fade,gainScale=1){
  const target=unit(weight)*voice.maximum;
  const effective=target*unit(gainScale);
  const previousApplied=voice.appliedGain??voice.target;
  voice.target=target;
  if(Math.abs(effective-previousApplied)<.00005)return;
  voice.appliedGain=effective;voice.gain.gain.setTargetAtTime(effective,context.currentTime,customFade);
 }
 return{
  setRunning,ringBikeBell,playFishingCue,playStallCue,playEventCue,footstep,
  update(mix,scene){
   if(disposed||running===false)return;
   if(eventVoices.size)pruneEventVoices(Number.isFinite(context.currentTime)?context.currentTime:0);
   const placeId=scene?.place?.placeId;
   const beds=placeBeds(placeId),weight=unit(scene?.place?.weight);
   const placeMix=(kind,base)=>{
    const ambient=unit(base);
    const local=Math.max(ambient,beds?.[kind]??0)*(beds?.attenuation?.[kind]??1);
    return ambient+weight*(local-ambient);
   };
   const roomReverb=updateUndergroundReverb(scene);
   for(const v of voices)setTarget(v,placeMix(v.kind,v.kind==='road'&&!enabled.activity?(scene?.legacyRoad??mix?.road):mix?.[v.kind]),v.kind==='room'?roomReverb.fade:fade,v.kind==='room'?roomReverb.gainScale:1);
   if(crowd)setTarget(crowd,placeMix('crowd',mix?.crowd));
   updateRain(mix,scene);
   updateWaterfront(scene,placeId);
   // Older callers may provide only bikeSpeed or a scooter ride without chassis.
   const ride=scene?.ride;
   const vehicle=vehicleSpec(ride?.kind);
   const rideChassis=ride?.chassis??vehicle?.chassis;
   const chassis=Object.hasOwn(RIDE_SOUND,rideChassis)?rideChassis:null;
   const profile=RIDE_SOUND[chassis??'human-light'];
   if(chassis&&previousChassis&&chassis!==previousChassis){releaseMotor();previousRideSpeed=0;}
   previousChassis=chassis;
   horn=ride?.kind==='scooter'?(ride.horn??ride.loadout?.horn):null;
   const speedValue=Number(ride?.speed??scene?.bikeSpeed);
   const speed=Number.isFinite(speedValue)?Math.abs(speedValue):0;
   const brake=unit(Number(ride?.brake));
   const drive=brake?0:unit(Number(ride?.throttle??(speed>previousRideSpeed)));
   previousRideSpeed=ride?speed:0;
   const cruise=vehicle?.dynamics.cruiseSpeed??scooterCruise;
   const load=unit(Number(ride?.cargoWeightKg)/Math.max(1,vehicle?.cargoWeightKg??180));
   const movement=unit(speed/3);
   updateMotor(profile.motor,speed,cruise,drive,load);
   updateBikeNoise(speed,profile,{
    wetBrake:unit(ride?.wetness??scene?.wetness)*brake*movement,
    skid:(ride?.stunt==='skid'?Math.max(.55,unit(ride.slip)):unit(ride?.slip))*movement,
    skateboard:ride?.kind==='skateboard',
   });
   updateReverseCue(chassis==='urban-four-wheel'&&ride?.reversing===true);
   if(running){updateEcology(scene);updateStreet(scene);}
  },
  volume(value){if(!disposed)output.gain.setTargetAtTime(Math.max(0,Math.min(1,value)),context.currentTime,.04);},
  sfxVolume(value){sfxLevel=unit(value);if(!disposed&&sfxOutput)sfxOutput.gain.setTargetAtTime(sfxLevel,context.currentTime,.04);},
  duck(value,fadeTime=.18){
   if(disposed)return;
   if(running===false)resetParam(duckGain.gain,unit(value));
   else duckGain.gain.setTargetAtTime(unit(value),context.currentTime,fadeTime);
  },
  silence(){if(!disposed){releaseVehicleAudio();releaseAllFishingVoices();releaseAllStallVoices();releaseAllEventVoices();releaseSfxOutput();output.gain.cancelScheduledValues(0);output.gain.value=0;}},
  evidence:()=>({voices:disposed?0:voices.length,bufferBytes:disposed?0:buffer.length*buffer.numberOfChannels*4,fadeTimeConstant:fade,targets:Object.fromEntries(voices.map(v=>[v.kind,v.target])),gains:Object.fromEntries(voices.map(v=>[v.kind,v.gain.gain.value])),master:output.gain.value,sfx:sfxOutput?sfxOutput.gain.value:sfxLevel,duck:duckGain.gain.value,disposed,
   soundscape:{supported,enabled:{...enabled},running:Boolean(running),nodes:countNodes(),peakNodes,lfo:Boolean(lfo),crowdTarget:crowd?.target??0,
    rain:{active:Boolean(rain),target:rain?.target??0,cutoff:rain?.cutoff??0,failures:rainFailures},
   ecology:{period,greenEntered,deadline,event:event?.kind??null,end:event?.end??null,played},
   street:{lastStep,activeSteps:stepVoices.size,passing:Boolean(passing),enclosure},
   fishing:{active:fishingVoices.size,played:fishingPlayed,lastCue:lastFishingCue},
   stall:{active:stallVoices.size,played:stallPlayed,lastCue:lastStallCue},
   events:{active:eventVoices.size,played:eventPlayed,lastCue:lastEventCue},
   acoustics:{rainSurface:rainSurfaceState,waterfront:waterfrontState,underground:{...undergroundState}}}}),
  dispose(){
   if(disposed)return;
   setRunning(false);disposed=true;
   fishingLastAt.clear();fishingEventIds.clear();fishingEventOrder.length=0;
   stallLastAt.clear();stallEventIds.clear();stallEventOrder.length=0;
   eventLastAt.clear();eventCueCounts.clear();
   for(const v of voices){stop(v.source);disconnect(v.filter);disconnect(v.highpass);disconnect(v.gain);}
   if(crowd){stop(crowd.source);disconnect(crowd.filter);disconnect(crowd.gain);crowd=null;}
   voices.length=0;water=foliage=room=null;releaseSfxOutput();disconnect(output);disconnect(duckGain);buffer=null;
  }
 };
}
export const OPUS_UNSUPPORTED_MESSAGE='当前浏览器不支持 Opus 音频，已展开导览词';
export function isOggAudioUrl(url){return typeof url==='string'&&/\.ogg(?:[?#]|$)/i.test(url);}
export function canPlayOggOpus(element=null){
 try{
  if(typeof element?.canPlayType==='function')return Boolean(element.canPlayType('audio/ogg; codecs=opus'));
  if(typeof Audio!=='undefined'&&typeof Audio.prototype?.canPlayType==='function')return Boolean(Audio.prototype.canPlayType('audio/ogg; codecs=opus'));
  return true;
 }catch{return false;}
}
function normalizeAudioUrl(urlOrPath){
 if(typeof urlOrPath!=='string'||!urlOrPath)return '';
 if(/^(?:https?:|blob:|data:|\/)/i.test(urlOrPath))return urlOrPath;
 return '/'+urlOrPath;
}
export function createCityAudio({preferences,guidePreferences:initialGuidePreferences,contextFactory=()=>{
 const Context=globalThis.AudioContext??globalThis.webkitAudioContext;
 return Context?new Context():null;
},audioFactory=()=> (typeof Audio!=='undefined'?new Audio():null),onGuideUnsupported=null,soundscape,foreground=true,musicOptions}={}){
 let pref=audioPreferences(preferences),guidePref=guideAudioPreferences(initialGuidePreferences),context=null,graph=null,active=false,disposed=false,generation=0,scene=null,contextsCreated=0;
 let pending=null,closing=null,ambienceIssue=null,music=null;
 let guideElement=null,guideToken=0,guide={status:'idle',id:null,url:null,title:'',transcript:'',notice:''};
 let voiceElement=null,voiceToken=0,voice={status:'idle',url:null,notice:''};
 let radioElement=null,radioToken=0,radio={status:'idle',key:null,routeId:null,title:'',summary:'',clipIndex:-1,clipCount:0,speaker:'',text:'',transcript:'',audioPath:null,notice:''},radioCallback=null;
 let observedStep=0;
 const listeners=new Set();
 const radioListeners=new Set();
 const stateListeners=new Set();
 const mediaListeners=new WeakMap();
 const canPlayMedia=()=>foreground&&!disposed&&guidePref.enabled;
 function watchMedia(element,name,handler){
  element.addEventListener?.(name,handler);
  if(!mediaListeners.has(element))mediaListeners.set(element,[]);
  mediaListeners.get(element).push([name,handler]);
 }
 function unwatchMedia(element){
  if(!element)return;
  for(const [name,handler] of mediaListeners.get(element)??[])element.removeEventListener?.(name,handler);
  mediaListeners.delete(element);
 }
 function pauseMedia(element){try{element?.pause();}catch{/* Media may be detached. */}}
 function pauseStaleMedia(element){
  if(!mediaListeners.has(element))pauseMedia(element);
 }
 const guideSnapshot=()=>({...guide});
 const voiceSnapshot=()=>({...voice});
 const radioSnapshot=()=>({...radio});
 const isForegroundAudioPlaying=()=>['loading','playing'].includes(guide.status)||['loading','playing'].includes(radio.status);
 function notify(){syncMusic();const snapshot=guideSnapshot();for(const listener of listeners){try{listener(snapshot);}catch{/* A UI listener cannot break audio cleanup. */}}}
 function notifyRadio(){
  syncMusic();
  const snapshot=radioSnapshot();
  if(typeof radioCallback==='function'){try{radioCallback(snapshot);}catch{/* Per-call radio listener cannot break playback. */}}
  for(const listener of radioListeners){try{listener(snapshot);}catch{/* A UI listener cannot break audio cleanup. */}}
 }
 function restoreAmbience(){if(!isForegroundAudioPlaying())graph?.duck(1,.35);}
 function idleGuide(){guide={status:'idle',id:null,url:null,title:'',transcript:'',notice:''};}
 function idleVoice(){voice={status:'idle',url:null,notice:''};}
 function idleRadio(){radio={status:'idle',key:null,routeId:null,title:'',summary:'',clipIndex:-1,clipCount:0,speaker:'',text:'',transcript:'',audioPath:null,notice:''};}
 function stopVoiceClip(){
  voiceToken++;unwatchMedia(voiceElement);pauseMedia(voiceElement);voiceElement=null;idleVoice();syncMusic();
 }
 function stopRadio({notifyListeners=true}={}){
  radioToken++;unwatchMedia(radioElement);pauseMedia(radioElement);radioElement=null;idleRadio();restoreAmbience();
  if(notifyListeners)notifyRadio();else syncMusic();
  radioCallback=null;
 }
 function pauseRadio(){
  if(!radioElement||radio.status==='idle')return;
  radioToken++;unwatchMedia(radioElement);pauseMedia(radioElement);
  radio={...radio,status:'paused'};restoreAmbience();notifyRadio();
 }
 function stopGuide(){
  guideToken++;unwatchMedia(guideElement);pauseMedia(guideElement);guideElement=null;idleGuide();restoreAmbience();notify();
 }
 function pauseGuide(){
  if(!guideElement||guide.status==='idle')return;
  guideToken++;unwatchMedia(guideElement);pauseMedia(guideElement);
  guide={...guide,status:'paused'};restoreAmbience();notify();
 }
 const effectiveSfxVolume=()=>Object.hasOwn(pref,'sfxVolume')?pref.sfxVolume:pref.volume;
 const wantsSound=()=>!disposed&&pref.enabled&&active;
 const wantsAmbience=()=>wantsSound()&&pref.volume>0;
 const wantsSfx=()=>wantsSound()&&effectiveSfxVolume()>0;
 const wantsMusic=()=>wantsSound()&&pref.musicVolume>0;
 const wantsContext=()=>wantsAmbience()||wantsSfx()||wantsMusic();
 function notifyState(){
  if(!stateListeners.size)return;
  const snapshot={
   enabled:pref.enabled,
   volume:pref.volume,
   sfxVolume:effectiveSfxVolume(),
   musicVolume:pref.musicVolume,
   active,
   ambienceIssue,
   contextState:context?.state??'not-created',
   needsUnlock:Boolean(wantsContext()&&context&&['suspended','interrupted'].includes(context.state)),
  };
  for(const listener of stateListeners){try{listener(snapshot);}catch{/* A UI listener cannot break audio state sync. */}}
 }
 function syncMusic(){
  if(!wantsMusic()||context?.state!=='running'){music?.stop();return;}
  if(pending||!scene||typeof context.decodeAudioData!=='function')return;
  music??=createCityMusic(context,musicOptions);
  const narrating=guidePref.enabled&&guidePref.volume>0&&(isForegroundAudioPlaying()||['loading','playing'].includes(voice.status));
  music.update(musicTrack(scene,placeBeds(scene.place?.placeId)),pref.musicVolume,narrating);
 }
 function stopAmbience(){graph?.setRunning(false);graph?.silence();}
 function syncGraph(){
  if(!pending&&wantsContext()&&context?.state==='running')ambienceIssue=null;
  syncMusic();
  if((!wantsAmbience()&&!wantsSfx())||context?.state!=='running'){stopAmbience();notifyState();return;}
  if(pending||!graph){notifyState();return;}
  try{
   graph.setRunning(true);
   if(wantsAmbience()){
    graph.update(scene?.mix,{...scene,footsteps:[]});
    graph.volume(pref.volume);
   }else{
    graph.volume(0);
   }
   graph.sfxVolume(wantsSfx()?effectiveSfxVolume():0);
   graph.duck(isForegroundAudioPlaying()?.28:1);
  }catch{
   ambienceIssue='unavailable';
   stopAmbience();
  }
  notifyState();
 }
 function closeContext(){
  if(!context||context.state==='closed')return;
  const target=context;
  closing??=Promise.resolve().then(()=>target.close()).catch(()=>{}).finally(()=>{closing=null;});
  return closing;
 }
 function reconcile({gesture=false}={}){
  if(disposed)return;
  const wanted=wantsContext();
  if(!wantsAmbience()&&!wantsSfx())stopAmbience();
  if(!wantsMusic())music?.stop();
  if(!context&&wanted){
   try{
    context=contextFactory();
    if(!context){ambienceIssue='unavailable';notifyState();return;}
    contextsCreated++;
    graph=createAmbienceGraph(context,{soundscape});
    context.addEventListener?.('statechange',syncGraph);
   }catch{
    ambienceIssue='unavailable';
    graph?.dispose();graph=null;
    const cleanup=closeContext();context=null;
    notifyState();
    return cleanup;
   }
  }
  if(!context||context.state==='closed'){notifyState();return;}
  if(pending?.wanted===wanted&&(!gesture||pending.gesture))return pending.promise;
  if(!pending&&(wanted?context.state==='running':context.state==='suspended')){syncGraph();return;}
  const revision=++generation;
  const operation={wanted,gesture,promise:null};
  pending=operation;
  operation.promise=(async()=>{
   let failure;
   try{await (wanted?context.resume():context.suspend());}catch(error){failure=error;}
   if(disposed){await closeContext();return;}
   if(revision!==generation){
    if(!pending&&((context.state==='running')!==wantsContext()))await reconcile();
    return;
   }
   pending=null;
   if(wanted&&(failure||context.state!=='running'))ambienceIssue='blocked';
   syncGraph();
  })();
  return operation.promise;
 }
 async function playVoiceClip(input,{onUnsupported=null}={}){
  const targetUrl=typeof input==='string'?normalizeAudioUrl(input):normalizeAudioUrl(input?.url||input?.audioPath||'');
  const perCallUnsupported=typeof onUnsupported==='function'?onUnsupported:typeof input?.onUnsupported==='function'?input.onUnsupported:null;
  if(!canPlayMedia()||!targetUrl)return false;
  if(guide.status!=='idle')stopGuide();
  if(radio.status!=='idle')stopRadio();
  stopVoiceClip();
  if(!canPlayMedia())return false;
  let element;try{element=audioFactory();}catch{return false;}
  if(!element)return false;
  if(isOggAudioUrl(targetUrl)&&!canPlayOggOpus(element)){
   voiceToken++;voiceElement=null;
   voice={status:'unsupported',url:targetUrl,notice:OPUS_UNSUPPORTED_MESSAGE};
   const snapshot=voiceSnapshot();
   try{perCallUnsupported?.(OPUS_UNSUPPORTED_MESSAGE,snapshot);}catch{/* Ignore callback error. */}
   return false;
  }
  const token=++voiceToken;voiceElement=element;voice={status:'loading',url:targetUrl,notice:''};
  const valid=()=>canPlayMedia()&&token===voiceToken;
  function finish(){if(valid())stopVoiceClip();}
  watchMedia(element,'playing',()=>{if(valid())voice={...voice,status:'playing'};});
  for(const name of ['ended','pause','error'])watchMedia(element,name,finish);
  try{
   element.preload='auto';element.volume=guidePref.volume;element.src=targetUrl;
   syncMusic();
   if(!valid()){unwatchMedia(element);return false;}
   await element.play();
   if(!valid()){pauseStaleMedia(element);return false;}
   voice={...voice,status:'playing'};
   return true;
  }catch{
   finish();
   return false;
  }
 }
 async function playRadioEpisode(episode,{onStateChange=null,onUnsupported=null}={}){
  const clips=Array.isArray(episode?.clips)?episode.clips.filter(c=>c&&typeof c.audioPath==='string'&&c.audioPath):[];
  if(!canPlayMedia()||!clips.length)return false;
  if(voice.status!=='idle')stopVoiceClip();
  if(guide.status!=='idle')stopGuide();
  stopRadio({notifyListeners:false});
  if(!canPlayMedia())return false;
  radioCallback=typeof onStateChange==='function'?onStateChange:null;
  const episodeKey=String(episode.key||episode.id||episode.title||'radio-episode');
  const episodeTitle=String(episode.title||t('星城电台'));
  const routeId=episode.routeId??null;
  const summary=String(episode.summary||'');
  const fullTranscript=clips.map(c=>`${c.speaker?c.speaker+'：':''}${c.text||''}`).join('\n');
  const token=++radioToken;

  async function startClip(index){
   if(token!==radioToken||!canPlayMedia())return false;
   const clip=clips[index];
   const targetUrl=normalizeAudioUrl(clip.audioPath);
   if(!targetUrl){
    if(index+1<clips.length)return startClip(index+1);
    radioToken++;radioElement=null;idleRadio();restoreAmbience();notifyRadio();radioCallback=null;
    return false;
   }
   let element;try{element=audioFactory();}catch{
    if(token===radioToken){radioToken++;radioElement=null;idleRadio();restoreAmbience();notifyRadio();radioCallback=null;}
    return false;
   }
   if(!element){
    if(token===radioToken){radioToken++;radioElement=null;idleRadio();restoreAmbience();notifyRadio();radioCallback=null;}
    return false;
   }
   if(isOggAudioUrl(targetUrl)&&!canPlayOggOpus(element)){
    radioToken++;radioElement=null;
    radio={status:'unsupported',key:episodeKey,routeId,title:episodeTitle,summary,clipIndex:index,clipCount:clips.length,speaker:String(clip.speaker||''),text:String(clip.text||''),transcript:fullTranscript,audioPath:clip.audioPath,notice:OPUS_UNSUPPORTED_MESSAGE};
    restoreAmbience();notifyRadio();
    const snapshot=radioSnapshot();
    try{onUnsupported?.(OPUS_UNSUPPORTED_MESSAGE,snapshot);}catch{/* Ignore callback error. */}
    try{onGuideUnsupported?.(OPUS_UNSUPPORTED_MESSAGE,snapshot);}catch{/* Ignore callback error. */}
    radioCallback=null;
    return false;
   }
   radioElement=element;
   radio={status:'loading',key:episodeKey,routeId,title:episodeTitle,summary,clipIndex:index,clipCount:clips.length,speaker:String(clip.speaker||''),text:String(clip.text||''),transcript:fullTranscript,audioPath:clip.audioPath,notice:''};
   const valid=()=>canPlayMedia()&&token===radioToken&&radioElement===element;
   const listen=(name,handler)=>watchMedia(element,name,()=>{if(valid())handler();});
   listen('playing',()=>{radio={...radio,status:'playing'};graph?.duck(.28,.18);notifyRadio();});
   listen('ended',()=>{
    unwatchMedia(element);radioElement=null;
    if(index+1<clips.length){void startClip(index+1);return;}
    radioToken++;radioElement=null;idleRadio();restoreAmbience();notifyRadio();radioCallback=null;
   });
   listen('pause',()=>pauseRadio());
   listen('error',()=>stopRadio());
   try{
    element.preload='auto';element.volume=guidePref.volume;element.src=targetUrl;
    graph?.duck(.28,.18);notifyRadio();
    if(!valid())return false;
    await element.play();
    if(!valid()){pauseStaleMedia(element);return false;}
    radio={...radio,status:'playing'};graph?.duck(.28,.18);notifyRadio();
    return true;
   }catch{
    if(valid())stopRadio();
    return false;
   }
  }
  return startClip(0);
 }
 return{
  async setEnabled(enabled,{gesture=false}={}){if(disposed)return;pref={...pref,enabled:Boolean(enabled)};try{await reconcile({gesture});}catch{ambienceIssue='unavailable';}notifyState();},
  async toggleSound({gesture=true}={}){
   if(disposed)return false;
   if(pref.enabled&&ambienceIssue==='blocked'){
    try{await reconcile({gesture});}catch{ambienceIssue='unavailable';}
    notifyState();
    return pref.enabled;
   }
   pref={...pref,enabled:!pref.enabled};
   try{await reconcile({gesture});}catch{ambienceIssue='unavailable';}
   notifyState();
   return pref.enabled;
  },
  async setActive(value){if(disposed)return;foreground=active=Boolean(value);if(!active){stopAmbience();pauseGuide();pauseRadio();stopVoiceClip();}try{await reconcile();}catch{ambienceIssue='unavailable';}notifyState();},
  async setVolume(volume){if(disposed)return;pref=audioPreferences({...pref,volume});try{await reconcile();}catch{ambienceIssue='unavailable';}notifyState();},
  async setSfxVolume(sfxVolume){if(disposed)return;pref=audioPreferences({...pref,sfxVolume});try{await reconcile();}catch{ambienceIssue='unavailable';}notifyState();},
  async setMusicVolume(musicVolume){if(disposed)return;pref=audioPreferences({...pref,musicVolume});try{await reconcile();}catch{ambienceIssue='unavailable';}notifyState();},
  sfxVolume:()=>effectiveSfxVolume(),
  onStateChange(listener){if(typeof listener!=='function')return()=>{};stateListeners.add(listener);return()=>stateListeners.delete(listener);},
  footstep(step){
   if(disposed||step.sequence<=observedStep)return;
   observedStep=step.sequence;
   if(!pending&&wantsAmbience()&&context?.state==='running')graph?.footstep(step);
  },
  update(value){
   if(disposed)return;
   scene=value;syncMusic();
   const fresh=value?.footsteps?.filter(step=>step.sequence>observedStep)??[];
   if(fresh.length)observedStep=fresh.at(-1).sequence;
   if(!pending&&wantsAmbience()&&context?.state==='running'){
    graph?.update(value?.mix,fresh.length?{...value,footsteps:fresh}:{...value,footsteps:[]});
   }
  },
  retryMusic(){if(disposed)return;music?.retry();syncMusic();},
  ringBikeBell:loadout=>Boolean(!pending&&wantsSfx()&&context?.state==='running'&&graph?.ringBikeBell(loadout)),
  playFishingCue:(cue,options)=>Boolean(!pending&&wantsSfx()&&context?.state==='running'&&graph?.playFishingCue(cue,options)),
  playStallCue:(cue,options)=>Boolean(!pending&&wantsSfx()&&context?.state==='running'&&graph?.playStallCue(cue,options)),
  playEventCue:(id,options,whenSec)=>Boolean(!pending&&(EVENT_CUES[id]?.category==='ambience'?wantsAmbience():wantsSfx())&&context?.state==='running'&&graph?.playEventCue(id,options,whenSec)),
  preferences:()=>({...pref}),
  needsUnlock:()=>Boolean(wantsContext()&&context&&['suspended','interrupted'].includes(context.state)),
  async unlock(){try{await reconcile({gesture:true});}catch{ambienceIssue='unavailable';}notifyState();},
  async playGuide({id,url,audioPath,title='',name='',transcript='',onUnsupported=null}={}){
   const targetUrl=typeof url==='string'&&url?url:typeof audioPath==='string'&&audioPath?normalizeAudioUrl(audioPath):'';
   if(!canPlayMedia()||!targetUrl)return false;
   if(voice.status!=='idle')stopVoiceClip();
   if(radio.status!=='idle')stopRadio();
   stopGuide();
   if(!canPlayMedia())return false;
   let element;try{element=audioFactory();}catch{return false;}
   if(!element){restoreAmbience();return false;}
   const guideTitle=String(title||name||''),guideTranscript=String(transcript??'');
   if(isOggAudioUrl(targetUrl)&&!canPlayOggOpus(element)){
    guideToken++;guideElement=null;
    guide={status:'unsupported',id:id??null,url:targetUrl,title:guideTitle,transcript:guideTranscript,notice:OPUS_UNSUPPORTED_MESSAGE};
    restoreAmbience();notify();
    const snapshot=guideSnapshot();
    try{onUnsupported?.(OPUS_UNSUPPORTED_MESSAGE,snapshot);}catch{/* Unsupported callback cannot throw out of playback. */}
    try{onGuideUnsupported?.(OPUS_UNSUPPORTED_MESSAGE,snapshot);}catch{/* Unsupported callback cannot throw out of playback. */}
    return false;
   }
   const token=++guideToken;guideElement=element;guide={status:'loading',id:id??null,url:targetUrl,title:guideTitle,transcript:guideTranscript,notice:''};
   const valid=()=>canPlayMedia()&&token===guideToken;
   const listen=(name,handler)=>watchMedia(element,name,()=>{if(valid())handler();});
   function finish(){guideToken++;unwatchMedia(element);guideElement=null;idleGuide();restoreAmbience();notify();}
   listen('playing',()=>{guide={...guide,status:'playing'};graph?.duck(.28,.18);notify();});
   listen('ended',finish);
   listen('pause',pauseGuide);
   listen('error',finish);
   try{
    element.preload='auto';element.volume=guidePref.volume;element.src=targetUrl;
    graph?.duck(.28,.18);notify();
    if(!valid())return false;
    await element.play();
    if(!valid()){pauseStaleMedia(element);return false;}
    guide={...guide,status:'playing'};graph?.duck(.28,.18);notify();return true;
   }catch{
    if(valid())finish();
    return false;
   }
  },
  stopGuide,
  playVoiceClip,
  stopVoiceClip,
  voiceState:voiceSnapshot,
  playRadioEpisode,
  stopRadio:()=>stopRadio(),
  radioState:radioSnapshot,
  onRadioChange(listener){if(typeof listener!=='function')return()=>{};radioListeners.add(listener);return()=>radioListeners.delete(listener);},
  setGuidePreferences(patch){
   if(disposed)return;
   guidePref=guideAudioPreferences({...guidePref,...(patch??{})});
   if(guideElement)guideElement.volume=guidePref.volume;
   if(voiceElement)voiceElement.volume=guidePref.volume;
   if(radioElement)radioElement.volume=guidePref.volume;
   if(!guidePref.enabled){stopGuide();stopRadio();stopVoiceClip();}else{notify();notifyRadio();}
  },
  guidePreferences:()=>({...guidePref}),
  guideState:guideSnapshot,
  onGuideChange(listener){if(typeof listener!=='function')return()=>{};listeners.add(listener);return()=>listeners.delete(listener);},
  evidence:()=>({preferences:{...pref},sfxVolume:effectiveSfxVolume(),guidePreferences:{...guidePref},guide:guideSnapshot(),voice:voiceSnapshot(),radio:radioSnapshot(),active,disposed,contextsCreated,contextState:context?.state??'not-created',ambienceIssue,scene,graph:graph?.evidence()??null,music:music?.evidence()??null}),
  async dispose(){
   if(disposed)return closing;
   disposed=true;foreground=active=false;generation++;pending=null;
   stopGuide();stopRadio();stopVoiceClip();listeners.clear();radioListeners.clear();stateListeners.clear();
   context?.removeEventListener?.('statechange',syncGraph);
   music?.stop();stopAmbience();graph?.dispose();scene=null;
   await closeContext();
  }
 };
}
