import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createOverlayManager} from '../src/overlay-manager.mjs';
import {createPlaySession} from '../src/play-session.mjs';
import {bindGameInput,focusModal,restoreModalFocus} from '../src/game-input.mjs';
import {isWeatherMode} from '../src/city-weather.mjs';
import {PROGRESS_KEY} from '../src/i18n.mjs';
import {createCityAudio} from '../src/city-audio.mjs';
import {bindAudioControls,readSavedAudioPreferences,syncAudioControlElements} from '../src/game-hud.mjs';

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8').replaceAll('\r','');
const app=read('../src/app.mjs');
function part(start,end,source=app){
  const a=source.indexOf(start),b=source.indexOf(end,a);
  assert.ok(a>=0&&b>a,start);
  return source.slice(a,b);
}
const noop=()=>{};
function storage(){
  const data=new Map();
  return {getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,String(value)),
    removeItem:key=>data.delete(key),entries:()=>[...data]};
}

// Reuse the panel suite's DOM and real input/overlay wiring without registering its tests twice.
function panel(){
  const source=read('./basic-panel-focus-escape.test.mjs');
  return runInNewContext(part('function fixture()', 'test(',source)+'\nfixture()',{
    Event,EventTarget,createPlaySession,createOverlayManager,focusModal,restoreModalFocus,
    runInNewContext,part,app,assert,bindGameInput,
  });
}

function game(localStorage,started=true){
  const elements=new Map(),session={started,photography:false};
  function $(id){
    if(!elements.has(id))elements.set(id,{click(){this.onclick();}});
    return elements.get(id);
  }
  let weather='clear',preview=null,camera='third';
  const world={
    restoreClock(clock){assert.equal(clock.kind,'realtime');weather=clock.weather;},
    setCameraMode(mode){camera=mode;},
    setWeather(value){if(session.photography)preview=value;else weather=value;},
    getClockState:({roaming}={})=>({kind:'realtime',weather:roaming?weather:preview??weather}),
    getPhotoResumeFov:()=>65,getState:()=>({weather:preview??weather,distanceWalked:17}),
  };
  const ctx={$,session,localStorage,world,PROGRESS_KEY,isWeatherMode,performance,
    journey:{observeDistance:noop,snapshot:()=>({})},visited:[],manifest:{version:1},
    viewMode:'third',currentWeather:'clear',manualTimeOrWeatherSwitch:false,
    syncClockControls:noop,normalizePhotoFilter:v=>v,getLocale:()=> 'zh-CN',
    toast:assert.fail,t:v=>v,markManualSwitch:noop};
  for(const key of ['friendsPanel','onlinePanels','bootOrchestrator','playerAppearance','audio',
    'profileMetadata','planningPoi','route','pendingRoute','selectedPhoneCameraFilter'])ctx[key]=null;
  const api=runInNewContext([
    part('function bindTimeEasterEgg()', 'let welcomeBootStallTimer'),
    part("for(const id of ['weather-setting','photo-weather']){","  bindTimeEasterEgg();"),
    part("$('view-button').onclick=", '  const qualitySetting='),
    "function handle(action){"+part("if(action==='view'){","if(action==='shutter'")+"}",
    "function restore(){const state=readProgress();if(state){"+
      part('    await restoreAlbumProgress(true);','    const pref=state.photoPreferences;').split(';').slice(1).join(';')+
      "}else{"+part('    pendingEnterRetry=start;', '    if(!await enterWorld())return;').split(';').slice(1).join(';')+"}}",
    '({restore,handle,saveProgress,readProgress})',
  ].join('\n'),ctx);
  api.restore();
  return {...api,$,session,values:()=>[weather,camera],
    change:(id,value)=>$(id).onchange({target:{value}})};
}

for(const entry of ['下拉框','按钮','V'])test(entry+' 切换后立即重读角色存档并重载',()=>{
  const store=storage();
  store.setItem(PROGRESS_KEY,JSON.stringify({weather:'clear',viewMode:'third'}));
  const g=game(store);
  g.change('weather-setting','mist');
  const savedWeather=g.readProgress().weather;
  if(entry==='下拉框')g.change('view-setting','first');
  else if(entry==='按钮')g.$('view-button').click();
  else{
    const h=panel(),canvas=h.$('world');
    h.input.dispose();
    const input=bindGameInput({canvas,getContext:h.session.snapshot,onAction:g.handle});
    h.key('KeyV');
    input.dispose();
  }
  assert.equal(g.readProgress().viewMode,'first');
  assert.equal(savedWeather,'mist');
  assert.deepEqual(game(store).values(),['mist','first']);
});

test('首次入城前保存偏好，导入档优先，非法值回退且恢复不写盘',()=>{
  const store=storage(),g=game(store,false);
  g.change('weather-setting','mist');g.change('view-setting','first');
  assert.equal(g.readProgress(),null);
  assert.deepEqual(game(store).values(),['mist','first']);
  for(const [weather,viewMode,expected] of [['rain','third',['rain','third']],['bad','constructor',['clear','third']]]){
    store.setItem(PROGRESS_KEY,JSON.stringify({weather,viewMode}));
    const before=store.entries(),reloaded=game(store);
    assert.deepEqual(reloaded.values(),expected);
    reloaded.change('view-setting','bad');reloaded.change('weather-setting','bad');
    assert.deepEqual(store.entries(),before);
  }
});

test('摄影天气预览期间保存仍使用漫游天气',()=>{
  const store=storage(),g=game(store);
  g.change('weather-setting','mist');
  const before=store.entries();
  g.session.photography=true;
  g.change('photo-weather','rain');
  assert.equal(g.$('photo-weather').value,'rain');
  assert.deepEqual(store.entries(),before);
  g.saveProgress();
  assert.equal(g.readProgress().weather,'mist');
  store.removeItem(PROGRESS_KEY);
  assert.equal(game(store).values()[0],'mist');
});

test('手机开启声音时 resume 未完成已保存，拒绝后可重试，静音后重载保持关闭',async()=>{
  const source=read('./city-soundscape.test.mjs');
  const context=runInNewContext(part('function richContext()', 'const scene=',source)+'richContext()',{EventTarget,Event});
  context.setState('suspended');
  const resume=context.resume,gate=Promise.withResolvers();
  context.resume=()=>gate.promise;
  const audio=createCityAudio({contextFactory:()=>context,preferences:{enabled:false,musicVolume:0}});
  await audio.setActive(true);
  const store=storage(),nodes=new Map();
  function button(){
    return Object.assign(new EventTarget(),{dataset:{},setAttribute(k,v){this[k]=v;},
      click(){this.onclick?.();this.dispatchEvent(new Event('click'));}});
  }
  for(const id of ['hud-sound-button','sound-button','sound-status'])nodes.set(id,button());
  const $=id=>nodes.get(id),document={getElementById:$,createElement:button};
  const controls=bindAudioControls({doc:document,audio,storage:store});
  const phone=runInNewContext(part('    const soundBtn=document.createElement','    const settings=document.createElement')+'soundBtn',
    {document,$,t:v=>v});
  nodes.set(phone.id,phone);
  syncAudioControlElements(document,audio);
  const check=(state,enabled)=>{
    assert.equal(readSavedAudioPreferences(store)?.enabled,enabled);
    assert.equal(phone.dataset.soundState,state);
    assert.equal(phone['aria-pressed'],String(enabled));
    assert.equal($('hud-sound-button').dataset.soundState,state);
    assert.equal($('sound-button')['aria-checked'],String(enabled));
    assert.equal(phone.textContent,$('hud-sound-button')['aria-label']);
  };
  phone.click();
  check('blocked',true);
  gate.reject(new Error('autoplay blocked'));
  await new Promise(setImmediate);
  assert.equal(audio.evidence().ambienceIssue,'blocked');
  check('blocked',true);
  context.resume=resume;
  await controls.toggle();
  check('on',true);
  $('sound-button').click();
  check('off',false);
  const refreshed=createCityAudio({preferences:readSavedAudioPreferences(store)});
  assert.equal(refreshed.preferences().enabled,false);
  controls.dispose();await audio.dispose();await refreshed.dispose();
});

test('手机完整设置同步移交遮罩，延迟 close 和一次 Escape 后焦点回到世界',()=>{
  for(const flushFirst of [true,false]){
    const h=panel();
    const {shell,toggle,overlays,document}=h.ctx;
    const win=document.defaultView,extras=new Map();
    const $=id=>h.$(id)??extras.get(id);
    for(const id of ['phone-home','phone-app-view','phone-app-content','delivery-board','phone-home-button']){
      extras.set(id,Object.assign(new EventTarget(),{replaceChildren:noop}));
    }
    let pops=0;
    win.history={pushState(state){this.state=state;},back(){pops++;this.state=null;}};
    shell.showModal=()=>{shell.open=true;};
    toggle.setAttribute=(key,value)=>{toggle[key]=value;};
    document.querySelector=()=>h.$('world');
    const hud=read('../src/game-hud.mjs');
    const phone=runInNewContext(part('function bindPhone(', 'export function paintPhoneMap',hud)+
      'bindPhone(null,()=>{})',{$,window:win,document,AbortController,ACTIVE_PHONE_BINDINGS:new WeakMap()});
    toggle.dispatchEvent(new Event('click'));
    assert.equal(win.history.state.__blockworldPhone,true);
    h.ctx.closePhone=runInNewContext(part('  const closePhone=()=>','  const addButton=')+'closePhone',
      {shell,hud:phone});
    h.phone();
    const settings=runInNewContext(part('    const settings=document.createElement','    const recoverBtn=')+'settings',{
      shell,toggle,overlays,closePhone:phone.closePhone,t:v=>v,document:{createElement:()=>({dataset:{}})},
      showPanel(...args){
        assert.equal(pops,1);
        assert.equal(toggle['aria-expanded'],'false');
        assert.equal(overlays.isWorldInputBlocked(),false,'先退出手机遮罩再打开设置');
        h.showPanel(...args);
      },
    });
    assert.equal(settings.dataset.phoneAction,'game-settings');
    settings.onclick();
    win.dispatchEvent(new Event('popstate'));
    assert.equal(pops,1);
    assert.equal(win.__blockworldPhoneHistoryPopping,false);
    assert.equal(shell.open,false);
    assert.equal(h.session.panel,'settings-panel');
    assert.equal(overlays.close(shell.id),false,'手机遮罩应已退出');
    if(flushFirst)h.flush();
    assert.equal(h.document.activeElement.id,'settings-panel-close');
    h.key('Escape');
    if(!flushFirst)h.flush();
    assert.equal(h.session.panel,null);
    assert.equal(overlays.isWorldInputBlocked(),false);
    h.checkWorld();
  }
});
