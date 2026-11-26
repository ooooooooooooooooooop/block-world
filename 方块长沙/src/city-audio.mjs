// A few continuous, non-positional background beds. Region owners hold geometry,
// not audio devices. These restrained synthetic beds are replaceable at S7.
export const AMBIENCE_LAYERS=Object.freeze({air:{type:'lowpass',frequency:1150,Q:.4,gain:.13},foliage:{type:'bandpass',frequency:2100,Q:.55,gain:.09},road:{type:'lowpass',frequency:340,Q:.4,gain:.22},water:{type:'bandpass',frequency:760,Q:.45,gain:.13},room:{type:'lowpass',frequency:180,Q:.4,gain:.18}});
export function audioPreferences(value){return{enabled:value?.enabled===true,volume:Number.isFinite(value?.volume)?Math.max(0,Math.min(1,value.volume)):.35};}
export function guideAudioPreferences(value){return{enabled:value?.enabled===undefined?true:value.enabled===true,autoPlay:value?.autoPlay===undefined?true:value.autoPlay===true,volume:Number.isFinite(value?.volume)?Math.max(0,Math.min(1,value.volume)):.85};}
function noiseBuffer(context){
 const buffer=context.createBuffer(2,Math.round(context.sampleRate*16),context.sampleRate);
 for(let channel=0;channel<2;channel++){const out=buffer.getChannelData(channel);let seed=314159+channel*951,b0=0,b1=0,b2=0;
  for(let i=0;i<out.length;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;const w=seed/2147483648-1;b0=.99765*b0+w*.099046;b1=.963*b1+w*.2965164;b2=.57*b2+w*1.0526913;out[i]=(b0+b1+b2+w*.1848)*.12*(.85+.15*Math.sin(i/out.length*Math.PI*8+channel));}
  // Remove the seam without fading the entire scene to silence at each loop.
  const seam=Math.round(context.sampleRate*.08);for(let i=0;i<seam;i++){const t=i/(seam-1);out[out.length-seam+i]=out[out.length-seam+i]*(1-t)+out[0]*t;}
 }return buffer;
}
export function createAmbienceGraph(context,{layers=AMBIENCE_LAYERS,fade=.55}={}){
 const output=context.createGain(),duckGain=context.createGain();output.gain.value=0;duckGain.gain.value=1;output.connect(duckGain).connect(context.destination);let buffer=noiseBuffer(context);const voices=[];let disposed=false;
 for(const [kind,p]of Object.entries(layers)){const source=context.createBufferSource(),filter=context.createBiquadFilter(),highpass=context.createBiquadFilter(),gain=context.createGain();source.buffer=buffer;source.loop=true;filter.type=p.type;filter.frequency.value=p.frequency;filter.Q.value=p.Q;highpass.type='highpass';highpass.frequency.value=35;gain.gain.value=0;source.connect(filter).connect(highpass).connect(gain).connect(output);source.start(0,voices.length*2.71);voices.push({kind,source,filter,highpass,gain,maximum:p.gain,target:0});}
 return{
  update(mix){if(disposed)return;for(const v of voices){const target=Math.max(0,Math.min(1,mix?.[v.kind]??0))*v.maximum;if(Math.abs(target-v.target)<.00005)continue;v.target=target;v.gain.gain.setTargetAtTime(target,context.currentTime,fade);}},
  volume(value){if(!disposed)output.gain.setTargetAtTime(Math.max(0,Math.min(1,value)),context.currentTime,.04);},
  duck(value,fadeTime=.18){if(!disposed)duckGain.gain.setTargetAtTime(Math.max(0,Math.min(1,value)),context.currentTime,fadeTime);},
  silence(){if(!disposed){output.gain.cancelScheduledValues(0);output.gain.value=0;}},
  evidence:()=>({voices:disposed?0:voices.length,bufferBytes:disposed?0:buffer.length*buffer.numberOfChannels*4,fadeTimeConstant:fade,targets:Object.fromEntries(voices.map(v=>[v.kind,v.target])),gains:Object.fromEntries(voices.map(v=>[v.kind,v.gain.gain.value])),master:output.gain.value,duck:duckGain.gain.value,disposed}),
  dispose(){if(disposed)return;disposed=true;for(const v of voices){v.source.stop();v.source.disconnect();v.source.buffer=null;v.filter.disconnect();v.highpass.disconnect();v.gain.disconnect();}output.disconnect();duckGain.disconnect();buffer=null;}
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
export function createCityAudio({preferences,guidePreferences:initialGuidePreferences,contextFactory=()=>new AudioContext(),audioFactory=()=> (typeof Audio!=='undefined'?new Audio():null),onGuideUnsupported=null}={}){
 let pref=audioPreferences(preferences),guidePref=guideAudioPreferences(initialGuidePreferences),context=null,graph=null,active=false,disposed=false,generation=0,scene=null,contextsCreated=0;
 let guideElement=null,guideToken=0,guide={status:'idle',id:null,url:null,title:'',transcript:'',notice:''};
 let voiceElement=null,voiceToken=0,voice={status:'idle',url:null,notice:''};
 let radioElement=null,radioToken=0,radio={status:'idle',key:null,routeId:null,title:'',summary:'',clipIndex:-1,clipCount:0,speaker:'',text:'',transcript:'',audioPath:null,notice:''},radioCallback=null;
 const listeners=new Set();
 const radioListeners=new Set();
 const guideSnapshot=()=>({...guide});
 const voiceSnapshot=()=>({...voice});
 const radioSnapshot=()=>({...radio});
 const isForegroundAudioPlaying=()=>['loading','playing'].includes(guide.status)||['loading','playing'].includes(radio.status);
 function notify(){const snapshot=guideSnapshot();for(const listener of listeners){try{listener(snapshot);}catch{/* A UI listener cannot break audio cleanup. */}}}
 function notifyRadio(){
  const snapshot=radioSnapshot();
  if(typeof radioCallback==='function'){try{radioCallback(snapshot);}catch{/* Per-call radio listener cannot break playback. */}}
  for(const listener of radioListeners){try{listener(snapshot);}catch{/* A UI listener cannot break audio cleanup. */}}
 }
 function restoreAmbience(){if(!isForegroundAudioPlaying())graph?.duck(1,.35);}
 function idleGuide(){guide={status:'idle',id:null,url:null,title:'',transcript:'',notice:''};}
 function idleVoice(){voice={status:'idle',url:null,notice:''};}
 function idleRadio(){radio={status:'idle',key:null,routeId:null,title:'',summary:'',clipIndex:-1,clipCount:0,speaker:'',text:'',transcript:'',audioPath:null,notice:''};}
 function stopVoiceClip(){
  if(voiceElement){try{voiceElement.pause();}catch{/* Already detached or unsupported. */}}
  voiceToken++;voiceElement=null;idleVoice();
 }
 function stopRadio({notifyListeners=true}={}){
  if(radioElement){try{radioElement.pause();}catch{/* Already detached or unsupported. */}}
  radioToken++;radioElement=null;idleRadio();restoreAmbience();
  if(notifyListeners)notifyRadio();
  radioCallback=null;
 }
 function pauseRadio(){
  if(!radioElement||radio.status==='idle')return;
  radioToken++;try{radioElement.pause();}catch{/* Keep the logical paused state. */}
  radio={...radio,status:'paused'};restoreAmbience();notifyRadio();
 }
 function stopGuide(){
  if(guideElement){try{guideElement.pause();}catch{/* Already detached or unsupported. */}}
  guideToken++;guideElement=null;idleGuide();restoreAmbience();notify();
 }
 function pauseGuide(){
  if(!guideElement||guide.status==='idle')return;
  guideToken++;try{guideElement.pause();}catch{/* Keep the logical paused state. */}
  guide={...guide,status:'paused'};restoreAmbience();notify();
 }
 async function reconcile(){
  const revision=++generation;
  if(disposed)return;
  if(!pref.enabled||!active){graph?.silence();if(context&&context.state!=='closed')await context.suspend();return;}
  if(!context){context=contextFactory();contextsCreated++;graph=createAmbienceGraph(context);graph.update(scene?.mix);}
  if(context.state!=='running')await context.resume();
  if(revision===generation&&!disposed&&pref.enabled&&active){graph.volume(pref.volume);if(isForegroundAudioPlaying())graph.duck(.28,.18);}
 }
 async function playVoiceClip(input,{onUnsupported=null}={}){
  const targetUrl=typeof input==='string'?normalizeAudioUrl(input):normalizeAudioUrl(input?.url||input?.audioPath||'');
  const perCallUnsupported=typeof onUnsupported==='function'?onUnsupported:typeof input?.onUnsupported==='function'?input.onUnsupported:null;
  if(disposed||!guidePref.enabled||!targetUrl)return false;
  if(guide.status!=='idle')stopGuide();
  if(radio.status!=='idle')stopRadio();
  stopVoiceClip();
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
  const listen=(name,handler)=>element.addEventListener?.(name,handler);
  listen('playing',()=>{if(token!==voiceToken)return;voice={...voice,status:'playing'};});
  listen('ended',()=>{if(token!==voiceToken)return;voiceToken++;voiceElement=null;idleVoice();});
  listen('pause',()=>{if(token!==voiceToken||voice.status==='idle')return;voiceToken++;voiceElement=null;idleVoice();});
  listen('error',()=>{if(token!==voiceToken)return;voiceToken++;voiceElement=null;idleVoice();});
  try{
   element.preload='auto';element.volume=guidePref.volume;element.src=targetUrl;
   await element.play();
   if(token!==voiceToken||disposed){try{element.pause();}catch{/* Ignore late pause failure. */}return false;}
   voice={...voice,status:'playing'};
   return true;
  }catch{
   if(token===voiceToken){voiceToken++;voiceElement=null;idleVoice();}
   return false;
  }
 }
 async function playRadioEpisode(episode,{onStateChange=null,onUnsupported=null}={}){
  const clips=Array.isArray(episode?.clips)?episode.clips.filter(c=>c&&typeof c.audioPath==='string'&&c.audioPath):[];
  if(disposed||!guidePref.enabled||!clips.length)return false;
  if(voice.status!=='idle')stopVoiceClip();
  if(guide.status!=='idle')stopGuide();
  stopRadio({notifyListeners:false});
  radioCallback=typeof onStateChange==='function'?onStateChange:null;
  const episodeKey=String(episode.key||episode.id||episode.title||'radio-episode');
  const episodeTitle=String(episode.title||'星城漫步电台');
  const routeId=episode.routeId??null;
  const summary=String(episode.summary||'');
  const fullTranscript=clips.map(c=>`${c.speaker?c.speaker+'：':''}${c.text||''}`).join('\n');
  const token=++radioToken;

  async function startClip(index){
   if(token!==radioToken||disposed||!guidePref.enabled)return false;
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
   const listen=(name,handler)=>element.addEventListener?.(name,handler);
   listen('playing',()=>{if(token!==radioToken)return;radio={...radio,status:'playing'};graph?.duck(.28,.18);notifyRadio();});
   listen('ended',()=>{
    if(token!==radioToken)return;
    if(index+1<clips.length){void startClip(index+1);return;}
    radioToken++;radioElement=null;idleRadio();restoreAmbience();notifyRadio();radioCallback=null;
   });
   listen('pause',()=>{if(token!==radioToken||radio.status==='idle')return;radioToken++;radio={...radio,status:'paused'};restoreAmbience();notifyRadio();});
   listen('error',()=>{if(token!==radioToken)return;radioToken++;radioElement=null;idleRadio();restoreAmbience();notifyRadio();radioCallback=null;});
   try{
    element.preload='auto';element.volume=guidePref.volume;element.src=targetUrl;
    graph?.duck(.28,.18);notifyRadio();
    await element.play();
    if(token!==radioToken||disposed){try{element.pause();}catch{/* Ignore late pause failure. */}return false;}
    radio={...radio,status:'playing'};graph?.duck(.28,.18);notifyRadio();
    return true;
   }catch{
    if(token===radioToken){radioToken++;radioElement=null;idleRadio();restoreAmbience();notifyRadio();radioCallback=null;}
    return false;
   }
  }
  return startClip(0);
 }
 return{
  async setEnabled(enabled){if(disposed)return;pref={...pref,enabled:Boolean(enabled)};await reconcile();},
  async setActive(value){if(disposed)return;active=Boolean(value);if(!active){pauseGuide();pauseRadio();stopVoiceClip();}await reconcile();},
  setVolume(volume){if(disposed)return;pref=audioPreferences({...pref,volume});if(pref.enabled&&active)graph?.volume(pref.volume);},
  update(value){if(disposed)return;scene=value;graph?.update(value?.mix);},
  preferences:()=>({...pref}),
  async playGuide({id,url,audioPath,title='',name='',transcript='',onUnsupported=null}={}){
   const targetUrl=typeof url==='string'&&url?url:typeof audioPath==='string'&&audioPath?normalizeAudioUrl(audioPath):'';
   if(disposed||!guidePref.enabled||!targetUrl)return false;
   if(voice.status!=='idle')stopVoiceClip();
   if(radio.status!=='idle')stopRadio();
   stopGuide();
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
   const listen=(name,handler)=>element.addEventListener?.(name,handler);
   listen('playing',()=>{if(token!==guideToken)return;guide={...guide,status:'playing'};graph?.duck(.28,.18);notify();});
   listen('ended',()=>{if(token!==guideToken)return;guideToken++;guideElement=null;idleGuide();restoreAmbience();notify();});
   listen('pause',()=>{if(token!==guideToken||guide.status==='idle')return;guideToken++;guide={...guide,status:'paused'};restoreAmbience();notify();});
   listen('error',()=>{if(token!==guideToken)return;guideToken++;guideElement=null;idleGuide();restoreAmbience();notify();});
   try{
    element.preload='auto';element.volume=guidePref.volume;element.src=targetUrl;
    graph?.duck(.28,.18);notify();
    await element.play();
    if(token!==guideToken||disposed){try{element.pause();}catch{/* Ignore late pause failure. */}return false;}
    guide={...guide,status:'playing'};graph?.duck(.28,.18);notify();return true;
   }catch{
    if(token===guideToken){guideToken++;guideElement=null;idleGuide();restoreAmbience();notify();}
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
  evidence:()=>({preferences:{...pref},guidePreferences:{...guidePref},guide:guideSnapshot(),voice:voiceSnapshot(),radio:radioSnapshot(),active,disposed,contextsCreated,contextState:context?.state??'not-created',scene,graph:graph?.evidence()??null}),
  async dispose(){if(disposed)return;stopGuide();stopRadio();stopVoiceClip();disposed=true;active=false;generation++;listeners.clear();radioListeners.clear();graph?.silence();graph?.dispose();if(context&&context.state!=='closed')await context.close();scene=null;}
 };
}
