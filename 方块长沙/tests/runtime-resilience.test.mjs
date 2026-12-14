import test from 'node:test';
import assert from 'node:assert/strict';
import {createChunkBuildQueue,createChunkFailures} from '../src/world.mjs';
import {bindGameInput} from '../src/game-input.mjs';

test('dialog-handled Escape does not also back out of the street interaction',()=>{
  const win=new EventTarget(),doc=new EventTarget(),canvas=new EventTarget();
  doc.defaultView=win;canvas.ownerDocument=doc;canvas.style={};
  const actions=[];
  const input=bindGameInput({canvas,getContext:()=>({started:true,movement:true}),onAction:action=>actions.push(action)});
  try{
    const escape=()=>Object.assign(new Event('keydown',{cancelable:true}),{code:'Escape'});
    const handled=escape();
    handled.preventDefault();
    win.dispatchEvent(handled);
    assert.deepEqual(actions,[]);
    win.dispatchEvent(escape());
    assert.deepEqual(actions,['back']);
  }finally{input.dispose();}
});

test('broken chunk is reported once and stays blocked across reconnects',async t=>{
  const errors=t.mock.method(console,'error',()=>{});
  const notices=[];
  const failures=createChunkFailures(message=>notices.push(message));
  let builds=0;
  const queue=createChunkBuildQueue({sources:{bad:{}},build(){
    builds++;
    throw new TypeError('bad geometry');
  },onError:failures.record});
  for(let i=0;i<4;i++){
    failures.reconnect();
    if(!failures.blocked('bad',true))await queue.request('bad',true);
  }
  assert.equal(builds,1);
  assert.equal(errors.mock.callCount(),1);
  assert.match(errors.mock.calls[0].arguments.join(' '),/bad.*TypeError: bad geometry/);
  assert.equal(notices.length,1);
  queue.dispose();
});

test('network retry waits 2 to 60 seconds and resets after a successful load',async()=>{
  let now=0;
  const failures=createChunkFailures(assert.fail,()=>now);
  const queue=createChunkBuildQueue({sources:{a:'a.json'},fetchChunk:async()=>{throw new TypeError('fetch failed');},onError:failures.record});
  for(const seconds of [2,4,8,16,32,60,60]){
    await queue.request('a',true);
    now+=seconds*1000-1;
    assert.ok(failures.blocked('a'));
    now++;
    assert.ok(!failures.blocked('a'));
  }
  failures.delete('a');
  await queue.request('a',true);
  now+=2000;
  assert.ok(!failures.blocked('a'));
  queue.dispose();
});
