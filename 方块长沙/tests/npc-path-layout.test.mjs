import test from 'node:test';
import assert from 'node:assert/strict';
import {npcPathLayout} from '../src/world.mjs';
test('narrow pedestrian channels constrain their lanes inside the actual walking width',()=>{
 for(const kind of['footway','path','pedestrian','steps'])for(const copy of[0,1,2]){
  const result=npcPathLayout({kind,width:2.2},copy);assert.equal(result.pathWidth,2.2);assert.ok(Math.abs(result.laneOffset-(copy-1)*.63)<1e-9);
 }
});
test('ordinary roads never invent a walking strip outside their rendered section',()=>{
 for(const kind of['primary','secondary','tertiary','residential','service']){
  const result=npcPathLayout({kind,width:12},0);assert.equal(result.pathWidth,12);assert.equal(result.laneOffset,0);assert.equal(result.minLane,-5.53);assert.equal(result.maxLane,5.53);
 }
});
test('explicit left or right sidewalk constrains a whole body to its own visible band',()=>{
 for(const side of ['left','right']){
  const result=npcPathLayout({kind:'primary',width:12,sourceTags:{sidewalk:side}},0);
  assert.equal(result.side,side);assert.equal(result.bandRole,'sidewalk');
  if(side==='left'){assert.ok(result.maxLane< -6);assert.ok(result.laneOffset< -6);}else{assert.ok(result.minLane>6);assert.ok(result.laneOffset>6);}
  assert.ok(result.laneOffset>=result.minLane&&result.laneOffset<=result.maxLane);
 }
});
