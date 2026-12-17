import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {AMBIENCE_RULES,createAmbienceRegions,nearbyNpcDensity,regionalAmbience} from '../src/regional-ambience.mjs';
import {audioPreferences,createCityAudio} from '../src/city-audio.mjs';
const ring=(a,b,c,d)=>[[a,b],[c,b],[c,d],[a,d]],player={x:0,y:20,z:0};
function owner(key,landuse=[],roads=[],water=[],rules){const e={key,roads,water};e.ambienceRegions=createAmbienceRegions(e,{landuse},rules);return e;}
const green=(polygon,holes=[])=>({kind:'park',sourceKey:'way/park',polygon,holes});
test('source areas, holes and clipped owner seams blend without doubling',()=>{
 const a=owner('a',[green(ring(-20,-20,0,20))]),b=owner('b',[green(ring(0,-20,20,20))]);
 const m=regionalAmbience(player,[a,b]);assert.equal(m.weights.green,1);assert.equal(m.mix.foliage,.65);
 const hole=owner('h',[green(ring(-100,-100,100,100),[ring(-30,-30,30,30)])]);assert.equal(regionalAmbience(player,[hole]).weights.green,0);
 const edge=regionalAmbience({...player,x:25},[a,b]);assert.ok(edge.weights.green>0&&edge.weights.green<1);
 assert.ok(Math.abs(regionalAmbience({...player,x:-.001},[a,b]).mix.foliage-regionalAmbience({...player,x:.001},[a,b]).mix.foliage)<1e-5);
});
test('real Wuyi and Bafang park sources consume the same reach edit',async()=>{
 const results=[];
 for(const [key,source]of[['-3_0','way/268748336'],['-7_-5','way/756634143']]){
  const d=JSON.parse(await readFile(`data/chunks/${key}.json`,'utf8')),a=d.landuse.find(a=>a.sourceKey===source);assert.ok(a);
  const base=owner(key,[a]),wide=owner(key,[a],[],[],{...AMBIENCE_RULES,greenReach:48});
  // Scan actual source bounds for an exterior sample affected by both definitions.
  const xs=a.polygon.map(p=>p[0]),zs=a.polygon.map(p=>p[1]);let found;
  for(let z=Math.min(...zs)-16;z<Math.max(...zs)+16&&!found;z+=8)for(let x=Math.min(...xs)-16;x<Math.max(...xs)+16;x+=8){const p={x,z,y:20},a=regionalAmbience(p,[base]),b=regionalAmbience(p,[wide]);if(a.weights.green>.05&&a.weights.green<.8&&b.weights.green>a.weights.green){found={a:a.weights.green,b:b.weights.green};break;}}
  assert.ok(found,key);results.push(found);
 }assert.equal(results.length,2);
});
test('traffic uses road geometry and vertical range; pedestrian ways and tunnels do not emit traffic',()=>{
 const road={id:'r',kind:'secondary',width:6,points:[{x:-30,y:20,z:0},{x:30,y:20,z:0}]},e=owner('r',[],[road]);
 assert.equal(regionalAmbience(player,[e]).weights.road,1);
 assert.equal(regionalAmbience({...player,y:30},[e]).weights.road,0);
 assert.equal(regionalAmbience(player,[owner('p',[],[{...road,kind:'footway'},{...road,tunnel:true}])]).weights.road,0);
 assert.ok(regionalAmbience(player,[e],{time:'night'}).mix.road<regionalAmbience(player,[e]).mix.road);
});
test('activity couples existing road weight and adds time and enclosure weighted crowd',()=>{
 const e=owner('r',[],[{id:'r',kind:'secondary',width:6,points:[{x:-30,y:20,z:0},{x:30,y:20,z:0}]}]);
 for(const [time,road,crowd] of [['day',.875,1],['sunset',.875*.9,.8],['night',.58*.875,.35]]){
  const baseline=regionalAmbience(player,[e],{time});
  const scene=regionalAmbience(player,[e],{time,trafficActivity:.5,npcDensity:1});
  assert.equal(scene.mix.road,road);assert.equal(scene.legacyRoad,baseline.mix.road);
  assert.equal(scene.mix.crowd,crowd);assert.deepEqual(scene.weights,baseline.weights);
  assert.deepEqual(scene.contributors,baseline.contributors);
 }
 const support={id:'room',acoustics:{enclosure:'interior'}};
 assert.equal(regionalAmbience(player,[],{support,npcDensity:1}).mix.crowd,.08);
 assert.equal(regionalAmbience(player,[],{trafficActivity:1}).mix.road,0);
 for(const invalid of [-1,2,NaN,Infinity,null,'0']){
  assert.deepEqual(regionalAmbience(player,[e],{trafficActivity:invalid,npcDensity:invalid}),regionalAmbience(player,[e]));
 }
});
test('NPC density uses world positions, caps the scan and fades at spatial boundaries',()=>{
 const npc=(x,y,z)=>({root:{position:{x,y,z},visible:false}});
 assert.equal(nearbyNpcDensity(player,[npc(26,20,0),npc(0,24,0)]),0);
 const half=npc(13,22,0);
 assert.equal(nearbyNpcDensity(player,[half]),.25/6);
 assert.equal(nearbyNpcDensity({...player,yaw:Math.PI},[half]),.25/6);
 assert.equal(nearbyNpcDensity(player,Array(7).fill(npc(0,20,0))),1);
 assert.equal(nearbyNpcDensity(player,[...Array(40).fill(npc(26,20,0)),npc(0,20,0)]),0);
});
test('water extent, dry holes and source-wide height bound the water bed',()=>{
 const water={sourceKey:'way/water',polygon:ring(-50,-50,50,50),holes:[ring(-36,-36,36,36)],surface:{mode:'level',level:20}},e=owner('w',[],[],[water]);
 assert.equal(regionalAmbience(player,[e]).weights.water,0);assert.equal(regionalAmbience({...player,x:40},[e]).weights.water,1);
 assert.equal(regionalAmbience({...player,x:40,y:30},[e]).weights.water,0);
});
test('enclosure is explicit support metadata; an open sunken courtyard stays outdoors',()=>{
 const e=owner('p',[green(ring(-20,-20,20,20))]),out=regionalAmbience(player,[e],{support:{id:'open-court',level:'B1',y:-10}}),inside=regionalAmbience(player,[e],{support:{id:'covered',acoustics:{enclosure:'interior'}}});
 assert.equal(out.enclosure,'outdoor');assert.equal(out.mix.room,0);assert.equal(inside.spaceId,'covered');assert.ok(inside.mix.air<out.mix.air/10);assert.ok(inside.mix.room>0);
});
test('owner disposal removes candidates, reload is deterministic and global coordinates are unchanged',()=>{
 const g=green(ring(-20,-20,20,20)),a=owner('a',[g]),expected=regionalAmbience(player,[a]);a.ambienceRegions.dispose();assert.equal(a.ambienceRegions.evidence().records,0);assert.equal(regionalAmbience(player,[a]).weights.green,0);assert.deepEqual(regionalAmbience(player,[owner('a',[g])]),expected);
 const shifted=owner('a',[green(g.polygon.map(([x,z])=>[x+8192,z-4096]))]);assert.deepEqual(regionalAmbience({x:8192,z:-4096,y:20},[shifted]).mix,expected.mix);
});
function fakeContext(){
 const ctx={sampleRate:100,currentTime:0,state:'suspended',destination:{},started:0,stopped:0,disconnected:0};
 const param=()=>({value:0,setTargetAtTime(v){this.value=v;},setValueAtTime(v){this.value=v;},cancelScheduledValues(){}}),node=()=>({connect(){return this;},disconnect(){ctx.disconnected++;}});
 ctx.createGain=()=>({...node(),gain:param()});ctx.createBiquadFilter=()=>({...node(),frequency:param(),Q:param()});ctx.createBufferSource=()=>({...node(),start(){ctx.started++;},stop(){ctx.stopped++;}});
 ctx.createBuffer=(n,l)=>{const c=Array.from({length:n},()=>new Float32Array(l));return{length:l,numberOfChannels:n,getChannelData:i=>c[i]};};
 ctx.resume=async()=>{ctx.state='running';};ctx.suspend=async()=>{ctx.state='suspended';};ctx.close=async()=>{ctx.state='closed';};return ctx;
}
test('preferences default quiet and clamp malformed persisted values',()=>{assert.deepEqual(audioPreferences(null),{enabled:false,volume:.35,musicVolume:.4});assert.deepEqual(audioPreferences({enabled:'true',volume:5}),{enabled:false,volume:1,musicVolume:.4});assert.equal(audioPreferences({volume:NaN}).volume,.35);});
test('one lazily enabled audio device survives toggles/visibility and fully releases',async()=>{
 let made=0;const c=fakeContext(),a=createCityAudio({contextFactory:()=>{made++;return c;}});a.update({mix:{air:1},label:'公园绿地'});await a.setActive(true);assert.equal(made,0);
 await a.setEnabled(true);assert.equal(made,1);assert.equal(c.started,5);assert.equal(c.state,'running');
 a.setVolume(.6);await a.setActive(false);assert.equal(c.state,'suspended');assert.equal(a.evidence().graph.master,0);
 await a.setActive(true);assert.equal(a.evidence().graph.master,.6);await a.setEnabled(false);await a.setActive(false);await a.setActive(true);assert.equal(c.state,'suspended');
 await a.setEnabled(true);assert.equal(made,1);await a.dispose();await a.dispose();await a.setEnabled(true);assert.equal(c.state,'closed');assert.equal(c.stopped,5);assert.equal(a.evidence().graph.bufferBytes,0);assert.equal(a.evidence().graph.voices,0);assert.equal(a.evidence().active,false);
});

test('rain mix uses explicit interior first, then overhead bridge coverage',()=>{
 const point={x:0,y:0,z:0},support={id:'room',acoustics:{enclosure:'interior'}};
 assert.deepEqual(regionalAmbience(point,[],{weather:'clear',underBridge:true}),regionalAmbience(point,[]));
 assert.equal(regionalAmbience(point,[],{weather:'mist'}).mix.rain,0);
 assert.equal(regionalAmbience(point,[],{weather:'rain'}).mix.rain,1);
 assert.equal(regionalAmbience(point,[],{weather:'rain',underBridge:true}).mix.rain,.35);
 assert.equal(regionalAmbience(point,[],{weather:'rain',underBridge:true,support}).mix.rain,.08);
});
