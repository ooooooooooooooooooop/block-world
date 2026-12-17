import test from 'node:test';
import assert from 'node:assert/strict';
import {createCitizenState,citizenActivity,holdCitizenActivity,releaseCitizenActivity,advanceCitizenActivity} from '../src/citizen-state.mjs';

test('citizen identity and variation do not depend on rendering/spawn order',()=>{
 const first=createCitizenState('tile:path:2');createCitizenState('other:path:0');const again=createCitizenState('tile:path:2');
 assert.deepEqual(again,first);assert.notEqual(first.profile.seed,createCitizenState('tile:path:1').profile.seed);
});
test('a long conversation pauses the actual activity instead of replacing or expiring it',()=>{
 const c=createCitizenState('person');advanceCitizenActivity(c,.7);const before=structuredClone(c.activity);
 holdCitizenActivity(c,'conversation',{kind:'talk',heading:1},.3);advanceCitizenActivity(c,20);
 assert.equal(citizenActivity(c).kind,'talk');assert.equal(c.activity.remaining,before.remaining);assert.equal(c.activity.cycle,before.cycle);
 releaseCitizenActivity(c,'conversation');assert.equal(citizenActivity(c).kind,before.kind);assert.equal(citizenActivity(c).heading,.3);
});
test('photo and conversation handoff releases only the relevant context',()=>{
 const c=createCitizenState('person');c.activity.kind='photo';c.activity.remaining=4;
 holdCitizenActivity(c,'conversation',{kind:'talk',heading:2},.4);
 holdCitizenActivity(c,'photo',{kind:'selfie'},2);releaseCitizenActivity(c,'conversation');advanceCitizenActivity(c,6);
 assert.equal(citizenActivity(c).kind,'selfie');assert.equal(c.activity.heading,.4);assert.equal(c.activity.remaining,4);
 releaseCitizenActivity(c,'photo');assert.equal(citizenActivity(c).kind,'photo');assert.equal(citizenActivity(c).heading,.4);
});
test('repeated photo controls and repeated release do not reset the underlying activity',()=>{
 const c=createCitizenState('person');holdCitizenActivity(c,'photo',{kind:'selfie'},.8);const before=structuredClone(c.activity);
 holdCitizenActivity(c,'photo',{kind:'selfie'},1.9);assert.deepEqual(c.activity,before);
 releaseCitizenActivity(c,'photo');releaseCitizenActivity(c,'photo');assert.deepEqual(c.activity,before);
});
test('ambient activity is reproducible and cannot create a conversation without a partner',()=>{
 const a=createCitizenState('a'),b=createCitizenState('a'),seen=new Set();
 for(let i=0;i<1000;i++){advanceCitizenActivity(a,.1);advanceCitizenActivity(b,.1);seen.add(citizenActivity(a).kind);}
 assert.deepEqual(a,b);assert.deepEqual([...seen].sort(),['look','photo','walk']);
});
test('a plain citizen record preserves activity and route progress without a render object',()=>{
 const c=createCitizenState('tile:path:0');advanceCitizenActivity(c,1.7);
 c.travel={routeSignature:'original-route',distance:44.2,direction:-1,lane:.3,heading:.4,position:{x:3,y:6.6,z:2}};
 const reloaded=JSON.parse(JSON.stringify(c));assert.deepEqual(reloaded,c);
 holdCitizenActivity(reloaded,'conversation',{kind:'talk'},.4);releaseCitizenActivity(reloaded,'conversation');
 assert.deepEqual(reloaded.travel,c.travel);assert.equal(reloaded.activity.remaining,c.activity.remaining);
});
test('one citizen interaction does not freeze another citizen activity',()=>{
 const a=createCitizenState('a'),b=createCitizenState('b'),before=b.activity.remaining;
 holdCitizenActivity(a,'conversation',{kind:'talk'},0);advanceCitizenActivity(a,1);advanceCitizenActivity(b,1);
 assert.equal(b.activity.remaining,before-1);assert.equal(citizenActivity(a).kind,'talk');
});

import {citizenBehavior,citizenSpeed} from '../src/citizen-state.mjs';
import {citizenScenery,createAmbienceRegions} from '../src/regional-ambience.mjs';

test('salted profiles cover each palette and preserve the identity hash and base speed',()=>{
 const records=Array.from({length:512},(_,i)=>createCitizenState(`0_0:road:${i}`));
 for(const c of records){
  const seed=[...c.id].reduce((h,v)=>(Math.imul(h,31)+v.charCodeAt(0))>>>0,7);
  assert.equal(c.profile.seed,seed);
  assert.equal(c.profile.speed,.8+(seed%3)*.2);
 }
 for(const [key,size] of Object.entries({skin:6,hair:6,trousers:8,style:6,outerwear:3,bag:4,umbrellaColor:8})){
  assert.equal(new Set(records.map(c=>c.profile.appearance[key])).size,size);
 }
 assert.equal(new Set(records.map(c=>c.profile.shirt)).size,12);
 assert.equal(new Set(records.map(c=>c.profile.name)).size,6);
 const lit=records.filter(c=>c.profile.appearance.nightGlow).length;
 assert.ok(lit>90&&lit<166);
});

test('weather and scenery adjust ambient stops without changing stored rainy photography',()=>{
 const citizen=createCitizenState('0_0:road:0'),night={time:'night',region:'waterfront'},rain={...night,weather:'rain',shelter:'outdoor'};
 citizen.profile.role=1;
 assert.equal(citizenSpeed(citizen,night),citizen.profile.speed*.92);
 assert.equal(citizenSpeed(citizen,rain),citizen.profile.speed*1.12);
 citizen.activity.kind='photo';
 assert.equal(citizenBehavior(citizenActivity(citizen),rain),'walk');
 assert.equal(citizen.activity.kind,'photo');
 citizen.activity.remaining=0;
 assert.equal(advanceCitizenActivity(citizen,.1,night),undefined);
 const base=2.4+(citizen.profile.seed>>>5)%30/10;
 assert.equal(citizen.activity.remaining,base*.85);
 citizen.activity.remaining=0;
 advanceCitizenActivity(citizen,.1,rain);
 assert.equal(citizen.activity.kind,'look');
 assert.equal(citizen.activity.remaining,(2.4+((citizen.profile.seed>>>5)+1)%30/10)*1.35*1.2*.5);
 let photos=0;
 for(let cycle=0;cycle<512;cycle++){
  citizen.activity={kind:'walk',remaining:0,cycle,heading:null};
  advanceCitizenActivity(citizen,.1,{...rain,shelter:'bridge'});
  if(citizen.activity.kind==='photo')photos++;
 }
 assert.ok(photos>90&&photos<166);
});

test('scenic gaze uses the closest mapped edge, rejects near targets and respects water height',()=>{
 const polygon=[[0,0],[10,0],[10,10],[0,10]],entry={key:'0_0',water:[{polygon,surface:{mode:'level',level:0}}]};
 entry.ambienceRegions=createAmbienceRegions(entry,{landuse:[{kind:'park',polygon}]});
 assert.deepEqual(citizenScenery({x:-1,y:12,z:5},[entry]),{region:'park',target:{x:0,z:5}});
 assert.deepEqual(citizenScenery({x:-.1,y:0,z:5},[entry]),{region:'waterfront',target:null});
 assert.equal(citizenScenery({x:-500,y:0,z:5},[entry]).region,'street');
});
