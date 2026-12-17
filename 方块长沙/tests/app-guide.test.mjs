import test from 'node:test';
import assert from 'node:assert/strict';
import {createGuideController} from '../src/app-guide.mjs';

test('guide toggle starts the selected recording and cancels it while loading',async()=>{
  const events=[];
  let state={};
  const controller=createGuideController({audio:{
    guideState:()=>state,
    playGuide:entry=>{events.push(entry);state={id:entry.id,status:'loading'};return Promise.resolve(true);},
    stopGuide:()=>events.push('stop'),
  }});
  const entry={id:'guide',audioPath:'audio/example.mp3',title:'Walk',transcript:'hello'};
  assert.equal(await controller.toggleAudioGuide(null),false);
  assert.equal(await controller.toggleAudioGuide(entry),true);
  assert.equal(await controller.toggleAudioGuide(entry),true);
  assert.deepEqual(events,[{id:'guide',url:'/audio/example.mp3',title:'Walk',transcript:'hello'},'stop']);
});
