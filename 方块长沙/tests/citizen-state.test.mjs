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
