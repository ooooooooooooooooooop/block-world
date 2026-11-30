export const MUSIC_TRACKS=Object.freeze(['interior','waterfront','park-green','street-night','street-day']);
const CROSSFADE=1.6;
const STABLE_FOR=.65;
const RETRY_AFTER=2;

export function musicTrack(scene,beds){
 if(scene.enclosure==='interior')return 'interior';
 const local=scene.place?.weight>.5;
 if(scene.weights?.water>.45||(local&&beds?.water>=.75))return 'waterfront';
 if(scene.weights?.green>.55||(local&&beds?.foliage>=.75))return 'park-green';
 return scene.time==='sunset'||scene.time==='night'?'street-night':'street-day';
}

async function loadTrack(context,track,signal){
 const url=new URL(`../assets/audio/bgm/${track}.ogg`,import.meta.url);
 const response=await fetch(url,{signal:AbortSignal.any([signal,AbortSignal.timeout(10000)])});
 if(!response.ok)throw new Error(`BGM request failed: ${response.status}`);
 const bytes=await response.arrayBuffer();
 if(!signal.aborted)return context.decodeAudioData(bytes);
}

export function createCityMusic(context,{load=loadTrack}={}){
 let output=null,current=null,pending=null,candidate=null,since=0,failed=null;
 let retryAt=0;
 let target=0,ducked=false;
 const voices=new Set();

 function release(voice,stop=false){
  voice.source.onended=null;
  if(stop){try{voice.source.stop();}catch{/* Source may not have started. */}}
  voice.source.disconnect();voice.gain.disconnect();
  voices.delete(voice);
 }
 function abort(){
  pending?.controller.abort();
  pending=null;
 }
 async function play(track){
  const request={track,controller:new AbortController()};
  pending=request;
  let next;
  try{
   const buffer=await load(context,track,request.controller.signal);
   if(pending!==request)return;
   const now=context.currentTime;
   const source=context.createBufferSource(),gain=context.createGain();
   next={track,source,gain,started:now};
   source.buffer=buffer;source.loop=true;
   gain.gain.setValueAtTime(0,now);
   gain.gain.linearRampToValueAtTime(1,now+CROSSFADE);
   source.connect(gain).connect(output);
   source.start();
   voices.add(next);
   if(current){
    const outgoing=current;
    outgoing.gain.gain.cancelScheduledValues(now);
    outgoing.gain.gain.setValueAtTime(Math.min(1,(now-outgoing.started)/CROSSFADE),now);
    outgoing.gain.gain.linearRampToValueAtTime(0,now+CROSSFADE);
    outgoing.source.onended=()=>release(outgoing);
    outgoing.source.stop(now+CROSSFADE);
   }
   current=next;
   failed=null;
  }catch{
   if(next)release(next,true);
   if(pending===request){failed=track;retryAt=context.currentTime+RETRY_AFTER;}
  }finally{
   if(pending===request)pending=null;
  }
 }
 return {
  update(track,volume,narrating){
   if(!output){
    output=context.createGain();
    output.gain.value=0;
    output.connect(context.destination);
   }
   const now=context.currentTime;
   ducked=narrating;
   const level=volume*(ducked?.28:1);
   if(level!==target){
    const gain=output.gain;
    gain.setTargetAtTime(level,now,level<target?.06:.12);
    target=level;
   }
   if(track!==candidate){
    candidate=track;since=now;failed=null;
    abort();
   }
   if(track===current?.track||pending||voices.size>1||globalThis.navigator?.onLine===false)return;
   if(track===failed&&now<retryAt)return;
   if(current&&now-since<STABLE_FOR)return;
   void play(track);
  },
  retry(){retryAt=0;},
  stop(){
   abort();
   for(const voice of voices)release(voice,true);
   output?.disconnect();
   output=current=candidate=failed=null;
   target=0;ducked=false;
  },
  evidence:()=>({track:current?.track??null,loading:pending?.track??null,failed,ducked,target,voices:voices.size}),
 };
}
