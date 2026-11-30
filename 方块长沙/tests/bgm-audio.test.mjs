import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {audioPreferences} from '../src/city-audio.mjs';
import {createCityMusic,MUSIC_TRACKS,musicTrack} from '../src/city-music.mjs';
import {LOCAL_PLACES} from '../src/place-soundscapes.mjs';

test('BGM follows the existing enclosure, shoreline, park and time signals',()=>{
 assert.equal(musicTrack({enclosure:'interior',weights:{water:1,green:1},time:'night'}),'interior');
 assert.equal(musicTrack({weights:{water:.46,green:1}}),'waterfront');
 assert.equal(musicTrack({weights:{water:.4,green:.8}}),'park-green');
 assert.equal(musicTrack({time:'day'}),'street-day');
 for(const time of ['sunset','night'])assert.equal(musicTrack({time}),'street-night');
 for(const [placeId,track] of [
  ['xiangjiang-waterfront','waterfront'],['isle-entry','waterfront'],['houhu-art-park','waterfront'],
  ['meixi-city-island','waterfront'],['yanghu-east-bridge','waterfront'],['yanghu-wetland','park-green'],
  ['botanical-west','park-green'],['lushan-temple','park-green'],['taohualing','park-green'],
 ]){
  const beds=LOCAL_PLACES.get(placeId).beds;
  assert.equal(musicTrack({place:{placeId,weight:.8}},beds),track);
  assert.equal(musicTrack({place:{placeId,weight:.2}},beds),'street-day');
 }
});

test('music preference defaults and clamps independently in legacy and corrupt saves',()=>{
 for(const musicVolume of [undefined,null,NaN,Infinity,'0.8'])assert.equal(audioPreferences({musicVolume}).musicVolume,.4);
 assert.deepEqual(audioPreferences({enabled:true,volume:0,musicVolume:5}),{enabled:true,volume:0,musicVolume:1});
 assert.deepEqual(audioPreferences({enabled:true,volume:.6,musicVolume:-1}),{enabled:true,volume:.6,musicVolume:0});
});

test('all five tracks contain Ogg Vorbis data',async()=>{
 assert.equal(MUSIC_TRACKS.length,5);
 for(const track of MUSIC_TRACKS){
  const bytes=await readFile(new URL(`../assets/audio/bgm/${track}.ogg`,import.meta.url));
  assert.equal(bytes.subarray(0,4).toString(),'OggS',track);
  assert.equal(bytes.subarray(29,35).toString(),'vorbis',track);
  assert.ok(bytes.length>4096,track);
 }
});

test('BGM debounce, gain ramps, stale loads and cleanup use the audio clock',async()=>{
 const requests=[],nodes=[];
 function node(props){
  const result={...props,connected:false,connect(target){this.connected=true;return target;},disconnect(){this.connected=false;}};
  nodes.push(result);return result;
 }
 const context={currentTime:0,destination:{},
  createGain(){const events=[];return node({events,gain:{
   setValueAtTime:(...args)=>events.push(['set',...args]),
   linearRampToValueAtTime:(...args)=>events.push(['ramp',...args]),
   cancelScheduledValues:(...args)=>events.push(['cancel',...args]),
   setTargetAtTime:(...args)=>events.push(['target',...args]),
  }});},
  createBufferSource(){return node({start(){this.started=true;},stop(at){this.stopped=at??0;}});},
 };
 const music=createCityMusic(context,{load:(_context,track,signal)=>new Promise((resolve,reject)=>requests.push({track,signal,resolve,reject}))});
 const update=(track,time,ducked=false)=>{context.currentTime=time;music.update(track,.5,ducked);};
 update('street-day',0);
 update('street-night',.1);
 assert.equal(requests[0].signal.aborted,true);
 requests[0].resolve({});await Promise.resolve();
 assert.equal(music.evidence().track,null);
 requests[1].resolve({});await Promise.resolve();
 assert.equal(music.evidence().track,'street-night');
 assert.deepEqual(nodes[2].events.at(-1),['ramp',1,.1+1.6]);
 update('park-green',1);update('street-night',1.4);
 update('park-green',2);update('park-green',2.6);
 assert.equal(requests.length,2);
 update('park-green',2.7,true);
 assert.equal(music.evidence().target,.5*.28);
 requests[2].resolve({});await Promise.resolve();
 assert.equal(music.evidence().voices,2);
 assert.deepEqual(nodes[2].events.at(-1),['ramp',0,2.7+1.6]);
 assert.equal(nodes[1].stopped,2.7+1.6);
 nodes[1].onended();
 assert.equal(nodes[1].connected,false);
 update('park-green',4.4);
 assert.deepEqual(nodes[0].events.at(-1),['target',.5,4.4,.12]);
 update('interior',5);update('interior',5.7);
 music.stop();
 assert.equal(requests[3].signal.aborted,true);
 requests[3].reject(new Error('aborted'));await Promise.resolve();
 assert.equal(music.evidence().voices,0);
 assert.ok(nodes.every(n=>!n.connected));

 update('interior',6);
 requests[4].reject(new TypeError('Failed to fetch'));await Promise.resolve();
 assert.equal(music.evidence().failed,'interior');
 update('interior',7.9);
 assert.equal(requests.length,5);
 update('interior',8);
 requests[5].reject(new Error('HTTP 503'));await Promise.resolve();
 assert.equal(music.evidence().loading,null);
 music.retry();
 update('interior',8.1);
 assert.equal(requests.length,7);
 requests[6].resolve({});await Promise.resolve();
 assert.equal(music.evidence().failed,null);
 assert.equal(music.evidence().track,'interior');
 music.stop();
});
