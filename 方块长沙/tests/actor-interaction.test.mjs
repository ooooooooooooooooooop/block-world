import test from 'node:test';
import assert from 'node:assert/strict';
import {actorReachability} from '../src/actor-interaction.mjs';
const from={x:0,y:62.5,z:0},flat=()=>({y:62.5});
test('vertically close actors on opposite floors cannot interact or join a photograph',()=>{
  const result=actorReachability(from,{x:1,y:58.2,z:0},{probeStep:flat});
  assert.equal(result.allowed,false);assert.equal(result.reason,'different-standing-level');
});
test('a thin wall or railing between nearby actors blocks the shared reachability query',()=>{
  const result=actorReachability(from,{x:2,y:62.5,z:0},{probeStep:({x})=>({y:62.5,blocked:x>.9&&x<1.1,reason:'street-furniture'})});
  assert.equal(result.allowed,false);assert.equal(result.reason,'street-furniture');
});
test('reachable actors on a gentle continuous incline can interact',()=>{
  const result=actorReachability(from,{x:2,y:63.1,z:0},{probeStep:({x})=>({y:62.5+x*.3})});
  assert.equal(result.allowed,true);
});
test('a path ending on another overlapping surface does not select the actor',()=>{
  assert.equal(actorReachability(from,{x:2,y:63.3,z:0},{probeStep:flat}).reason,'different-walk-surface');
  assert.equal(actorReachability(from,{x:2,y:62.5,z:0},{probeStep:()=>null}).allowed,false);
});
