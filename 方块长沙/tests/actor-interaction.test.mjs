import test from 'node:test';
import assert from 'node:assert/strict';
import {actorReachability,formatInteractionPrompt,resolveInteractionTarget} from '../src/actor-interaction.mjs';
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
test('formatInteractionPrompt switches keyboard E wording to touch semantics',()=>{
  assert.equal(formatInteractionPrompt('走近一位路人，再按 E 打个招呼。',{touch:false}),'走近一位路人，再按 E 打个招呼。');
  assert.equal(formatInteractionPrompt('走近一位路人，再按 E 打个招呼。',{touch:true}),'走近一位路人，点击互动打个招呼。');
  assert.equal(formatInteractionPrompt('Approach a local, then press E to say hello.',{touch:true}),'Approach a local, then tap Interact to say hello.');
});
test('resolveInteractionTarget prefers in-front place over random NPC while keeping named NPC priority',()=>{
  const origin={x:0,y:62.5,z:0};
  const place={distance:2,anchor:{x:0,y:62.5,z:-2},place:{id:'pozi-stall',name:'坡子街小摊'}};
  const randomNpc={root:{position:{x:0,y:62.5,z:2}}};
  assert.equal(resolveInteractionTarget({from:origin,yaw:0,npc:randomNpc,placeCandidate:place}).kind,'place');
  const namedNpc={namedNpc:{id:'chen'},root:{position:{x:0,y:62.5,z:2}}};
  assert.equal(resolveInteractionTarget({from:origin,yaw:0,npc:namedNpc,placeCandidate:place}).kind,'npc');
  const priorityPlace={distance:4,anchor:{x:0,y:62.5,z:-4},place:{id:'guide',priorityOverNpc:true}};
  assert.equal(resolveInteractionTarget({from:origin,yaw:0,npc:randomNpc,placeCandidate:priorityPlace}).kind,'place');
});

test('resolveInteractionTarget matches world.mjs forward vector in all four cardinal directions',()=>{
  const origin={x:0,y:0,z:0};
  const directions=[
    {name:'north (yaw=0)',yaw:0,front:{x:0,y:0,z:-1},back:{x:0,y:0,z:1}},
    {name:'east (yaw=PI/2)',yaw:Math.PI/2,front:{x:1,y:0,z:0},back:{x:-1,y:0,z:0}},
    {name:'south (yaw=PI)',yaw:Math.PI,front:{x:0,y:0,z:1},back:{x:0,y:0,z:-1}},
    {name:'west (yaw=-PI/2)',yaw:-Math.PI/2,front:{x:-1,y:0,z:0},back:{x:1,y:0,z:0}},
  ];
  for(const dir of directions){
    const stall={distance:1,anchor:dir.front,place:{id:`stall-${dir.name}`,name:'摊位'}};
    const npc={root:{position:dir.back}};
    assert.equal(
      resolveInteractionTarget({from:origin,yaw:dir.yaw,npc,placeCandidate:stall}).kind,
      'place',
      `${dir.name}: in-front stall must beat random NPC behind player`,
    );
  }
});
