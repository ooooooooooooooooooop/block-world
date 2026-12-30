import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createOverlayManager} from '../src/overlay-manager.mjs';
import {createPlaySession} from '../src/play-session.mjs';
import {bindGameInput,focusModal,restoreModalFocus} from '../src/game-input.mjs';

const read=name=>readFileSync(new URL('../src/'+name+'.mjs',import.meta.url),'utf8');
const app=read('app');
function part(start,end,source=app){
  const a=source.indexOf(start),b=source.indexOf(end,a);
  assert.ok(a>=0&&b>a,start);
  return source.slice(a,b);
}

function fixture(){
  const win=new EventTarget(),document=new EventTarget(),session=createPlaySession();
  const elements=new Map(),noop=()=>{},$=id=>elements.get(id);
  Object.assign(document,{defaultView:win,getElementById:$,hasFocus:()=>true});
  win.getComputedStyle=()=>({visibility:'visible'});
  function add(id,tagName='DIV',parent=null){
    const el=Object.assign(new EventTarget(),{id,tagName,ownerDocument:document,isConnected:true,
      hidden:false,inert:false,style:{},parent,contains(node){return node===this||node?.parent===this;},
      matches(selector){return selector.split(', ').includes(tagName.toLowerCase());},
      closest(){return this.hidden||this.inert?this:parent?.closest();},
      getClientRects:()=>[{}],querySelector:()=>$(id+'-close'),querySelectorAll:()=>[],
      focus(options){if(!this.closest()){document.activeElement=this;this.options=options;}},
      blur(){if(document.activeElement===this)document.activeElement=null;}});
    elements.set(id,el);
    return el;
  }
  const canvas=add('world','CANVAS'),toggle=add('phone-toggle','BUTTON'),shell=add('smartphone-shell');
  const panelIds=['map-panel','settings-panel','account-panel','album-panel'];
  for(const id of [...panelIds,'confirm-dialog','postcard-lightbox']){
    const panel=add(id);panel.hidden=true;add(id+'-close','BUTTON',panel);
  }
  add('minimap-button','BUTTON');add('start-button','BUTTON');add('poi-search','INPUT');
  add('settings-account','BUTTON',$('settings-panel'));
  shell.close=()=>{if(shell.open){shell.open=false;toggle.focus();}};
  shell.removeAttribute=noop;
  const overlays=createOverlayManager({window:win,document,worldEl:canvas});
  const ctx={document,session,$,shell,toggle,overlays,panelIds,focusModal,restoreModalFocus,
    visible:id=>Boolean($(id)&&!$(id).hidden),listen:(el,type,fn)=>el.addEventListener(type,fn),
    phoneOS:{expand:noop,collapse:noop,setUnfolded:noop,goHome:noop},closePhone:()=>shell.close(),
    modalBackgroundIds:['world','minimap-button','phone-toggle'],economyPanels:{},panelRevision:0,
    toastEpoch:0,clearToast:noop,drawMap:noop,clearAlbum:noop,stopMapDrawing:noop,release:noop,
    cancelStreetTouch:noop,syncPhotoFilter:noop,syncPhoneStatus:noop,syncPhoneApps:noop,
    dismissDeliveryCompletedBanner:noop,streetAction:()=>false,audioInForeground:()=>session.started,
    isCharacterCreatorOpen:()=>false,graphicsPaused:false,appSuspended:false};
  for(const key of ['world','welcomePanel','managedPanel','panelReturnFocus','toastText','_gameHudMod',
    'planningPoi','quickTravelRequest','audioEventBridge','parentModal','economyUi','startup','activities',
    'scooterSession','emoteWheel','currentCompletion','confirmDialogPending','expansionPanels'])ctx[key]=null;
  const api=runInNewContext([
    part('let wasModalOrShopOpen','const panelOpen='),
    part('function explorationVisible()', 'function release('),
    part('function closeToolsMenu(', 'function syncClockControls('),
    part('function settleConfirmDialog(', 'function requestConfirm('),
    part('function handleAction(action,value){','if(!session.started)return;')+'}',
    part("listen(toggle,'click',()=>{\n    if(!shell.open)return;", "listen(window,'resize'",app.replaceAll('\r','')),
    '({showPanel,dismissPanel,syncModalOverlay,handleAction})',
  ].join('\n'),ctx);
  session.subscribe(api.syncModalOverlay);
  const input=ctx.input=bindGameInput({canvas,getContext:session.snapshot,onAction:api.handleAction});
  overlays.registerInputReset(input.clear);
  session.start();canvas.focus();
  function key(code,type='keydown',repeat=false){
    const e=Object.assign(new Event(type,{cancelable:true}),{code,key:code,repeat});
    win.dispatchEvent(e);
    return e.defaultPrevented;
  }
  return {...api,session,document,$,key,input,ctx,overlays,
    phone(){toggle.focus();shell.open=true;toggle.dispatchEvent(new Event('click'));},
    flush(){shell.dispatchEvent(new Event('close'));},
    checkWorld(){assert.equal(document.activeElement?.id,'world');assert.equal(canvas.options?.preventScroll,true);}};
}

test('小地图 × 后 Space 只产生一次跳跃输入，不激活地图按钮',()=>{
  const h=fixture(),button=h.$('minimap-button');
  button.focus();h.showPanel('map-panel',button);h.dismissPanel();
  if(!h.key('Space')&&h.document.activeElement===button)h.showPanel('map-panel',button);
  assert.equal(h.session.panel,null);
  const states=[h.input.sample().jump];
  h.key('Space','keydown',true);states.push(h.input.sample().jump);
  h.key('Space','keyup');states.push(h.input.sample().jump);
  assert.deepEqual(states,[true,true,false]);h.checkWorld();
});

for(const source of ['手机','设置'])for(const close of ['×','Esc']){
  test(source+'通过'+close+'关闭后返回世界',()=>{
    const h=fixture();
    if(source==='手机')h.phone();
    else h.showPanel('settings-panel',h.$('minimap-button'));
    if(close==='Esc')h.key('Escape');
    else if(source==='手机')h.$('smartphone-shell').close();
    else h.dismissPanel();
    if(source==='手机')h.flush();
    h.checkWorld();
  });
}

test('手机转面板，延迟 close 不夺焦',()=>{
  for(const id of ['settings-panel','map-panel','album-panel']){
    const h=fixture();h.phone();h.showPanel(id);h.flush();
    assert.equal(h.document.activeElement?.id,id+'-close');
    assert.equal(h.overlays.isWorldInputBlocked(),true);
  }
});

test('空闲 Esc 打开设置，长按不切换，第二次关闭',()=>{
  const h=fixture();
  h.ctx.appSuspended=true;h.key('Escape');assert.equal(h.session.panel,null);
  h.ctx.appSuspended=false;h.key('Escape');h.key('Escape','keydown',true);
  assert.equal(h.session.panel,'settings-panel');
  h.key('Escape');h.checkWorld();assert.equal(h.session.panel,null);
});

test('关闭回调打开新层时不执行旧层的焦点解析',()=>{
  const h=fixture();
  h.overlays.open('map-panel',{layer:'modal',onClose:()=>h.showPanel('settings-panel'),
    resolveFinalFocus:()=>assert.fail('旧层不得干预新面板')});
  h.overlays.closeTop();
  assert.equal(h.document.activeElement?.id,'settings-panel-close');
});

test('确认框和子面板逐层退回各自触发器',()=>{
  const h=fixture();h.showPanel('settings-panel');
  const trigger=h.$('settings-account');trigger.focus();
  h.$('confirm-dialog').hidden=false;h.ctx.confirmDialogPending={returnFocus:trigger,resolve(){}};
  h.syncModalOverlay();h.$('confirm-dialog-close').focus();h.key('Escape');
  assert.equal(h.document.activeElement?.id,trigger.id);
  assert.equal(h.session.panel,'settings-panel');
  h.showPanel('account-panel',trigger);h.key('Escape');
  assert.equal(h.document.activeElement?.id,trigger.id);
  h.key('Escape');h.checkWorld();
});

test('输入框与主动聚焦按钮保留 Space，欢迎页工坊关闭回开始按钮',()=>{
  const h=fixture();
  for(const id of ['poi-search','minimap-button']){
    h.$(id).focus();assert.equal(h.key('Space'),false);assert.equal(h.input.sample().jump,false);
    h.key('Space','keyup');
  }
  const creator=read('app-character-creator');
  const ctx={session:{},pixel:{cancel(){}},stopRotation(){},releasePreview(){},editor:{},resident:{},
    drawer:{},actions:{},world:{},settings:{},welcome:{},worldWasInert:false,settingsWasInert:false,$:h.$};
  runInNewContext(part('function close({restoreFocus','function showName()',creator)+';close()',ctx);
  assert.equal(h.document.activeElement?.id,'start-button');
});
