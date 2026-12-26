import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {resolvePrimary} from '../src/r17-primary-action.mjs';

const src=readFileSync(new URL('../src/app.mjs',import.meta.url),'utf8');
const slice=(a,b)=>src.slice(src.indexOf('function '+a+'('),src.indexOf('function '+b+'('));
const tea=id=>({action:'tea-menu',value:id,spotId:id,label:'点单'});
const candidate=id=>({action:'street-interact',targetId:'street:'+id,spotId:id,expiresAtSec:.6});
class Node {
  children=[];dataset={};attrs=new Map();events={};
  contains(node){return this.children.includes(node);}
  closest(selector){return selector.startsWith('button')?this:null;}
  getBoundingClientRect(){return {left:0,top:0,right:60,bottom:40,width:60,height:40};}
  setAttribute(k,v){this.attrs.set(k,v);}
  getAttribute(k){return this.attrs.get(k);}
  removeAttribute(k){this.attrs.delete(k);}
  prepend(n){this.children.unshift(n);}
  remove(){if(this.parent)this.parent.children.splice(this.parent.children.indexOf(this),1);}
  insertBefore(node,before){node.remove();node.parent=this;this.children.splice(before?this.children.indexOf(before):this.children.length,0,node);}
  append(node){this.insertBefore(node,null);}
}
function fixture(){
  const actions=new Node(),bar=new Node(),line=new Node(),window=new Node(),document=new Node();
  document.createElement=()=>new Node();
  const calls=[],notices=[],noop=()=>{};
  const state={buttons:[tea('a')],candidates:[candidate('a')],now:0};
  const ctx={window,document,performance,resolvePrimary,world:{getStreetPlayState:()=>state},
    $:id=>id==='street-life-actions'?actions:id==='street-life-bar'?bar:line,
    explorationVisible:()=>true,appSuspended:false,graphicsPaused:false,preparedFood:null,
    streetButtonsKey:'',fishingPress:null,venueEntryGuard:{markInputReleased:noop},
    updateFishingMeter:noop,updateInteractionHint:noop,syncDesktopKeyHintLayout:noop,syncTouchInteractButton:noop,
    localizedText:o=>o.zh,toast:t=>notices.push(t),streetAction:(...args)=>{calls.push(args);return true;},
    interactionFrame:()=>({candidates:state.candidates,primary:state.candidates[0],nowSec:state.now}),
    streetControls:()=>({buttons:state.buttons.map(b=>({...b}))})};
  runInNewContext(slice('fishingInput','interactionFrame')+slice('verifyInteraction','hasStandaloneTouchInteractTarget')+
    slice('syncStreetPlay','exitCurrentVenue')+'bindStreetActionInput((node,type,fn)=>node.events[type]=fn);',ctx);
  const sync=ctx.syncStreetPlay;
  sync();
  const fire=(type,target=actions.children[0],props={})=>{
    const e={target,pointerType:'touch',pointerId:3,button:0,clientX:10,clientY:10,preventDefault(){this.prevented=true;},...props};
    (actions.events[type]??window.events[type]??document.events[type])(e);
    return e;
  };
  return {actions,ctx,document,state,calls,notices,sync,fire,first:actions.children[0]};
}

test('secondary tea survives priority, label, shortcut and sibling changes, dispatches latest binding once',()=>{
  const {state,sync,fire,actions,first,calls}=fixture();
  state.buttons=[tea('b'),tea('a')];state.candidates.unshift(candidate('b'));sync();
  fire('pointerdown',first);
  assert.equal(calls.length,0);
  state.buttons=[{...tea('a'),key:true,label:'茶铺'},tea('c')];
  state.now=.8;state.candidates=[{...candidate('a'),expiresAtSec:1.4},candidate('c')];sync();
  assert.ok(actions.contains(first));assert.equal(first.textContent,'茶铺');assert.equal(first.getAttribute('aria-keyshortcuts'),'E');
  fire('pointerup',first);fire('click',first,{detail:1});
  assert.deepEqual(calls,[['tea-menu','a',true,'a']]);
  fire('click',first,{pointerType:'mouse',detail:1});
  for(const code of ['Enter','Space']){
    assert.ok(!fire('keydown',first,{code}).prevented);
    fire('click',first,{pointerType:'',detail:0});
  }
  assert.equal(calls.length,4);
});

test('touch with another finger on the joystick opens the actual tea menu once for the original anchor',()=>{
  const {ctx,fire}=fixture(),opened=[];
  Object.assign(ctx,{panelReturnFocus:null,showPanel:id=>assert.equal(id,'shop-panel'),
    economyUi:{openTeaMenu:id=>opened.push(id)}});
  runInNewContext(slice('streetAction','updateInteractionHint'),ctx);
  fire('pointerdown',undefined,{isPrimary:false});fire('pointerup');fire('click',undefined,{detail:1});
  assert.deepEqual(opened,['a']);
});

test('replacement, disappearance, absent binding, changed live candidate, unavailability and TTL all reject with feedback',()=>{
  for(const mode of ['replace','gone','missing','changed','service','unavailable','expired']){
    const {state,sync,fire,first,calls,notices}=fixture();
    if(mode==='missing'){state.candidates=[];sync();}
    fire('pointerdown');
    if(mode==='replace'){state.buttons=[tea('b')];state.candidates=[candidate('b')];sync();}
    if(mode==='gone'){state.buttons=[];sync();state.buttons=[tea('a')];sync();}
    if(mode==='changed')state.candidates=[candidate('b')];
    if(mode==='service')state.candidates=[{...candidate('a'),serviceId:'different'}];
    if(mode==='unavailable')state.candidates=[{...candidate('a'),available:false}];
    if(mode==='expired')state.now=.7;
    fire('pointerup',first);fire('click',undefined,{detail:1});
    assert.equal(calls.length,0,mode);assert.equal(notices.length,1,mode);
  }
});

test('drag back, outside release, cancel, capture loss, blur, panel and hidden page cancel silently',()=>{
  for(const type of ['pointermove','outside','pointercancel','lostpointercapture','blur','panel','visibilitychange']){
    const {ctx,fire,document,calls,notices}=fixture();
    fire('pointerdown');
    if(type==='panel')ctx.cancelStreetTouch();
    else if(type==='outside')fire('pointerup',undefined,{clientX:-1});
    else {document.hidden=type==='visibilitychange';fire(type,undefined,{clientX:40});document.hidden=false;}
    fire('pointerup');fire('click',undefined,{detail:1});
    assert.deepEqual(calls,[],type);assert.deepEqual(notices,[],type);
  }
});

test('non-tea candidate and local actions use the same touch completion and legacy click suppression',()=>{
  for(const action of ['order-start','venue-enter','venue-service','service-shop','sit','stow']){
    const {state,sync,fire,calls}=fixture();
    state.buttons=[{action,label:action,...(action==='order-start'?{spotId:'a'}:{})}];
    state.candidates=action.startsWith('venue-')?[{action,targetId:'door'}]:action==='order-start'?[candidate('a')]:[];
    sync();fire('pointerdown');fire('pointerup');fire('click',undefined,{pointerType:'',detail:1});
    assert.deepEqual(calls.map(c=>c[0]),[action]);
  }
});

test('fishing charge survives HUD changes and releases once alongside ordinary controls',()=>{
  const {state,sync,fire,calls,actions}=fixture();
  state.spot={id:'river',interactionKind:'river-fishing'};state.river={phase:'idle'};
  state.buttons=[{action:'interact',key:true,label:'钓鱼'},tea('a')];
  state.candidates.unshift({action:'fishing-cast',targetId:'river'});sync();
  const rod=actions.children[0];
  fire('pointerdown',rod);state.river.phase='charging';state.buttons[0].label='抛竿';sync();
  assert.equal(actions.children[0],rod);fire('pointerup',rod);fire('click',rod,{detail:1});
  assert.deepEqual(calls.map(c=>c[0]),['charge-start','cast']);
});
