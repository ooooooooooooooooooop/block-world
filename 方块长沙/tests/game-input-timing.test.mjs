import test from 'node:test';
import assert from 'node:assert/strict';
import {bindGameInput} from '../src/game-input.mjs';

function fixture(){
 let clock=0;const win=new EventTarget(),doc=new EventTarget(),canvas=new EventTarget();
 win.performance={now:()=>clock};doc.defaultView=win;doc.activeElement=canvas;canvas.ownerDocument=doc;canvas.style={};canvas.focus=()=>{};
 const context={started:true,movement:true,look:true},input=bindGameInput({canvas,getContext:()=>context,onAction:()=>{}});
 return{input,win,doc,canvas,context,
  key(type,code,at,handledAt=at){clock=handledAt;const e=new Event(type,{cancelable:true});Object.defineProperties(e,{code:{value:code},timeStamp:{value:at}});win.dispatchEvent(e);},
  frame(start,end){clock=end;return input.consumeFrame(start,end);},
  setClock(at){clock=at;},
 };
}
const seconds=(frames,predicate)=>frames.filter(f=>predicate(f.input)).reduce((s,f)=>s+f.dt,0);
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,`${a} != ${b}`);

test('late press affects only time after the event, then continues while held',()=>{
 const f=fixture();f.key('keydown','KeyD',190);const a=f.frame(0,200);
 close(seconds(a,i=>i.right===1),.01);close(seconds(a,i=>i.right===0),.19);
 close(seconds(f.frame(200,250),i=>i.right===1),.05);
 f.key('keyup','KeyD',260);close(seconds(f.frame(250,300),i=>i.right===1),.01);f.input.dispose();
});
test('a complete press between frames survives current released key state and is consumed once',()=>{
 const f=fixture();f.frame(0,100);f.key('keydown','KeyW',120);f.key('keyup','KeyW',160);
 assert.equal(f.input.sample().forward,0);close(seconds(f.frame(100,200),i=>i.forward===1),.04);
 close(seconds(f.frame(200,300),i=>i.forward===1),0);f.input.dispose();
});
test('chronological simultaneous keys, repeated keydown, run and jump retain their actual intervals',()=>{
 const f=fixture();f.key('keydown','KeyW',10);f.key('keydown','KeyD',20);f.key('keydown','KeyD',25);
 f.key('keydown','ShiftLeft',30);f.key('keydown','Space',35);f.key('keyup','KeyD',40);f.key('keyup','Space',45);
 const a=f.frame(0,60);close(seconds(a,i=>i.forward===1),.05);close(seconds(a,i=>i.right===1),.02);
 close(seconds(a,i=>i.run),.03);close(seconds(a,i=>i.jump),.01);close(a.reduce((n,a)=>n+a.dt,0),.06);f.input.dispose();
});
test('long frame cap preserves chronological pulses and carries final held state',()=>{
 const f=fixture();f.key('keydown','KeyA',20);f.key('keyup','KeyA',50);f.key('keydown','KeyW',100);
 const a=f.frame(750,1000);close(seconds(a,i=>i.right!==0),.0075);close(seconds(a,i=>i.forward===1),.225);close(a.reduce((sum,f)=>sum+f.dt,0),.25);
 f.key('keyup','KeyW',1005);close(seconds(f.frame(1000,1016),i=>i.forward===1),.005);f.input.dispose();
});
test('late event handling uses monotonic event time and cannot rewrite a consumed interval',()=>{
 const f=fixture();f.key('keydown','KeyD',10,70);f.key('keyup','KeyD',40,80);
 close(seconds(f.frame(0,100),i=>i.right===1),.03);
 f.key('keydown','KeyA',90,110);close(seconds(f.frame(100,120),i=>i.right===-1),.02);f.input.dispose();
});
test('menu clearing, blur, hidden document and pointer unlock discard pending and held walking',()=>{
 for(const cause of ['menu','blur','hidden','unlock']){
  const f=fixture();f.key('keydown','KeyW',10);f.setClock(30);
  if(cause==='menu'){f.context.movement=false;f.input.clear();}
  if(cause==='blur')f.win.dispatchEvent(new Event('blur'));
  if(cause==='hidden'){f.doc.hidden=true;f.doc.dispatchEvent(new Event('visibilitychange'));}
  if(cause==='unlock')f.doc.dispatchEvent(new Event('pointerlockchange'));
  f.context.movement=true;close(seconds(f.frame(0,100),i=>i.forward!==0),0);assert.equal(f.input.sample().forward,0);f.input.dispose();
 }
});
test('mouse drag is consumed once while chronological walking and arrow-key aliases still work',()=>{
 const f=fixture();const send=(type,x,y,target=f.win)=>{const e=new Event(type);Object.assign(e,{button:0,clientX:x,clientY:y});target.dispatchEvent(e);};
 send('mousedown',100,100,f.canvas);send('mousemove',125,90);f.key('keydown','ArrowRight',10);
 const a=f.frame(0,20);close(a.reduce((n,f)=>n+f.input.yawDelta,0),.065);close(a.reduce((n,f)=>n+f.input.pitchDelta,0),.02);
 close(seconds(a,i=>i.right===1),.01);assert.ok(f.frame(20,40).every(f=>f.input.yawDelta===0&&f.input.pitchDelta===0));f.input.dispose();
});
test('incompatible timestamp origin falls back to the page clock and reversed frames fail',()=>{
 const f=fixture();f.key('keydown','KeyD',Date.now(),90);close(seconds(f.frame(0,100),i=>i.right===1),.01);
 assert.throws(()=>f.input.consumeFrame(100,99),RangeError);assert.throws(()=>f.input.consumeFrame(NaN,200),RangeError);f.input.dispose();
});

test('the observed 385ms event delay keeps a completed short walk inside one capped frame and consumes it once',()=>{
 const f=fixture();f.frame(0,100);f.key('keydown','KeyW',120,505);f.key('keyup','KeyW',252,512);
 const a=f.frame(290,540),held=seconds(a,i=>i.forward===1);assert.ok(held>.05&&held<.1);close(a.reduce((sum,f)=>sum+f.dt,0),.25);close(seconds(f.frame(540,600),i=>i.forward===1),0);f.input.dispose();
});
test('a slow frame preserves the order of multiple completed movement and jump intentions while bounding total simulation',()=>{
 const f=fixture();f.key('keydown','KeyW',200,550);f.key('keyup','KeyW',240,550);f.key('keydown','KeyA',260,550);f.key('keyup','KeyA',290,550);f.key('keydown','Space',320,550);f.key('keyup','Space',330,550);
 const a=f.frame(350,600),active=a.map(x=>x.input.forward?'W':x.input.right?'A':x.input.jump?'jump':null).filter(Boolean);assert.deepEqual(active,['W','A','jump']);close(a.reduce((sum,f)=>sum+f.dt,0),.25);assert.ok(f.frame(600,650).every(x=>!x.input.forward&&!x.input.right&&!x.input.jump));f.input.dispose();
});
test('full-frame held movement keeps the original cap and explicit pause clearing drops older short intent',()=>{
 const held=fixture();held.key('keydown','KeyW',0);close(seconds(held.frame(750,1000),i=>i.forward===1),.25);held.input.dispose();
 const paused=fixture();paused.key('keydown','KeyW',100);paused.key('keyup','KeyW',140);paused.setClock(500);paused.context.movement=false;paused.input.clear();paused.context.movement=true;close(seconds(paused.frame(350,600),i=>i.forward!==0),0);paused.input.dispose();
});

test('clearing after the frame timestamp drops stale input without invalidating the frame',()=>{
 const f=fixture();f.key('keydown','KeyW',10);f.setClock(25);f.input.clear();
 close(seconds(f.input.consumeFrame(0,20),i=>i.forward!==0),0);
 f.key('keydown','KeyD',22,30);close(seconds(f.frame(20,40),i=>i.right===1),.015);f.input.dispose();
});
