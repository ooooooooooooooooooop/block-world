// A few continuous, non-positional background beds. Region owners hold geometry,
// not audio devices. These restrained synthetic beds are replaceable at S7.
export const AMBIENCE_LAYERS=Object.freeze({air:{type:'lowpass',frequency:1150,Q:.4,gain:.13},foliage:{type:'bandpass',frequency:2100,Q:.55,gain:.09},road:{type:'lowpass',frequency:340,Q:.4,gain:.22},water:{type:'bandpass',frequency:760,Q:.45,gain:.13},room:{type:'lowpass',frequency:180,Q:.4,gain:.18}});
export function audioPreferences(value){return{enabled:value?.enabled===true,volume:Number.isFinite(value?.volume)?Math.max(0,Math.min(1,value.volume)):.35};}
function noiseBuffer(context){
 const buffer=context.createBuffer(2,Math.round(context.sampleRate*16),context.sampleRate);
 for(let channel=0;channel<2;channel++){const out=buffer.getChannelData(channel);let seed=314159+channel*951,b0=0,b1=0,b2=0;
  for(let i=0;i<out.length;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;const w=seed/2147483648-1;b0=.99765*b0+w*.099046;b1=.963*b1+w*.2965164;b2=.57*b2+w*1.0526913;out[i]=(b0+b1+b2+w*.1848)*.12*(.85+.15*Math.sin(i/out.length*Math.PI*8+channel));}
  // Remove the seam without fading the entire scene to silence at each loop.
  const seam=Math.round(context.sampleRate*.08);for(let i=0;i<seam;i++){const t=i/(seam-1);out[out.length-seam+i]=out[out.length-seam+i]*(1-t)+out[0]*t;}
 }return buffer;
}
export function createAmbienceGraph(context,{layers=AMBIENCE_LAYERS,fade=.55}={}){
 const output=context.createGain();output.gain.value=0;output.connect(context.destination);let buffer=noiseBuffer(context);const voices=[];let disposed=false;
 for(const [kind,p]of Object.entries(layers)){const source=context.createBufferSource(),filter=context.createBiquadFilter(),highpass=context.createBiquadFilter(),gain=context.createGain();source.buffer=buffer;source.loop=true;filter.type=p.type;filter.frequency.value=p.frequency;filter.Q.value=p.Q;highpass.type='highpass';highpass.frequency.value=35;gain.gain.value=0;source.connect(filter).connect(highpass).connect(gain).connect(output);source.start(0,voices.length*2.71);voices.push({kind,source,filter,highpass,gain,maximum:p.gain,target:0});}
 return{
  update(mix){if(disposed)return;for(const v of voices){const target=Math.max(0,Math.min(1,mix?.[v.kind]??0))*v.maximum;if(Math.abs(target-v.target)<.00005)continue;v.target=target;v.gain.gain.setTargetAtTime(target,context.currentTime,fade);}},
  volume(value){if(!disposed)output.gain.setTargetAtTime(Math.max(0,Math.min(1,value)),context.currentTime,.04);},
  silence(){if(!disposed){output.gain.cancelScheduledValues(0);output.gain.value=0;}},
  evidence:()=>({voices:disposed?0:voices.length,bufferBytes:disposed?0:buffer.length*buffer.numberOfChannels*4,fadeTimeConstant:fade,targets:Object.fromEntries(voices.map(v=>[v.kind,v.target])),gains:Object.fromEntries(voices.map(v=>[v.kind,v.gain.gain.value])),master:output.gain.value,disposed}),
  dispose(){if(disposed)return;disposed=true;for(const v of voices){v.source.stop();v.source.disconnect();v.source.buffer=null;v.filter.disconnect();v.highpass.disconnect();v.gain.disconnect();}output.disconnect();buffer=null;}
 };
}
export function createCityAudio({preferences,contextFactory=()=>new AudioContext()}={}){
 let pref=audioPreferences(preferences),context=null,graph=null,active=false,disposed=false,generation=0,scene=null,contextsCreated=0;
 async function reconcile(){
  const revision=++generation;
  if(disposed)return;
  if(!pref.enabled||!active){graph?.silence();if(context&&context.state!=='closed')await context.suspend();return;}
  if(!context){context=contextFactory();contextsCreated++;graph=createAmbienceGraph(context);graph.update(scene?.mix);}
  if(context.state!=='running')await context.resume();
  if(revision===generation&&!disposed&&pref.enabled&&active)graph.volume(pref.volume);
 }
 return{
  async setEnabled(enabled){if(disposed)return;pref={...pref,enabled:Boolean(enabled)};await reconcile();},
  async setActive(value){if(disposed)return;active=Boolean(value);await reconcile();},
  setVolume(volume){if(disposed)return;pref=audioPreferences({...pref,volume});if(pref.enabled&&active)graph?.volume(pref.volume);},
  update(value){if(disposed)return;scene=value;graph?.update(value?.mix);},
  preferences:()=>({...pref}),
  evidence:()=>({preferences:{...pref},active,disposed,contextsCreated,contextState:context?.state??'not-created',scene,graph:graph?.evidence()??null}),
  async dispose(){if(disposed)return;disposed=true;active=false;generation++;graph?.silence();graph?.dispose();if(context&&context.state!=='closed')await context.close();scene=null;}
 };
}
