import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {bindGameInput} from '../src/game-input.mjs';
import {storyArchiveMarkup,syncPassportEggHeat} from '../src/game-hud.mjs';
import {createJourney} from '../src/journey.mjs';
import {NAMED_NPCS,applyNamedNpcChoice,getNamedNpcDialog} from '../src/story-quests.mjs';
import {localizedText,setLocaleAsync,t} from '../src/i18n.mjs';

const source=readFileSync(new URL('../src/app.mjs',import.meta.url),'utf8');
function part(start,end){
  const a=source.indexOf(start),b=source.indexOf(end,a);
  assert.ok(a>=0&&b>a,start);
  return source.slice(a,b);
}
function dialog(npcConversation){
  const document=new EventTarget(),session={started:true},nodes={};
  const $=id=>nodes[id]??={hidden:false,focus(){document.activeElement=this;}};
  const context={document,session,$,npcConversation,localizedText,t,audio:null,syncNpcVoiceButton(){},
    showPanel(id){session.panel=id;document.activeElement={tagName:'BUTTON'};},
    emoteWheel:null,visible:()=>false,dismissPanel(){session.panel=null;}};
  const back=runInNewContext([
    part('function showNpcDialog()', 'function askNpc()'),
    part("$('npc-dialog').onkeydown=", ';')+';',
    part('function handleAction(action,value){','if(!session.started)return;')+'}',
    'showNpcDialog();handleAction',
  ].join('\n'),context);
  const key=(code,extra={})=>{
    const event=Object.assign(new Event('keydown',{cancelable:true}),{code,...extra});
    $('npc-dialog').onkeydown(event);
    return event;
  };
  return {key,$,document,session,back};
}

test('opening focuses the text and each ordinary or named turn advances exactly once',()=>{
  const {key,$,document}=dialog({turn:0,dialogue:{followUp:'第二句',storyTurn:'第三句'}});
  assert.equal(document.activeElement,$('npc-message'));
  assert.equal($('npc-message').tabIndex,-1);
  assert.ok(key('Enter').defaultPrevented);
  assert.equal($('npc-message').textContent,'第二句');
  assert.ok(key('Space').defaultPrevented);
  assert.equal($('npc-message').textContent,'第三句');
  const {deepTalkLines}=getNamedNpcDialog('zhou',createJourney(),{});
  const h=dialog({namedNpcId:'zhou',turn:0,deepTalkLines});
  for(const [i,code] of ['KeyE','Enter','Space'].entries()){
    assert.ok(h.key(code).defaultPrevented);
    assert.equal(h.$('npc-message').textContent,deepTalkLines[i%deepTalkLines.length]);
  }
});

test('controls, modified keys, missing turns and hidden or inactive dialogs keep their defaults',()=>{
  const npc={turn:0,dialogue:{followUp:'下一句'}};
  const {document,key,$,session}=dialog(npc);
  for(const tagName of ['BUTTON','A','INPUT','TEXTAREA','SELECT','SUMMARY','DIV']){
    document.activeElement={tagName,isContentEditable:tagName==='DIV'};
    for(const code of ['Enter','Space','KeyE'])assert.equal(key(code).defaultPrevented,false);
  }
  document.activeElement=$('npc-message');
  for(const flag of ['repeat','ctrlKey','metaKey','altKey','isComposing'])assert.equal(key('KeyE',{[flag]:true}).defaultPrevented,false);
  for(const id of ['npc-more','npc-dialog']){
    $(id).hidden=true;
    assert.equal(key('Space').defaultPrevented,false);
    $(id).hidden=false;
  }
  session.panel='map-panel';
  assert.equal(key('Enter').defaultPrevented,false);
  assert.equal(npc.turn,0);
  for(const empty of [null,{}, {namedNpcId:'chen',deepTalkLines:[],dialogue:npc.dialogue}]){
    assert.equal(dialog(empty).key('Space').defaultPrevented,false);
  }
});

test('Escape reaches the existing game input and panel dismissal path',()=>{
  const {document,key,session,back}=dialog({turn:0,dialogue:{followUp:'下一句'}});
  const win=document.defaultView=new EventTarget();
  const canvas=Object.assign(new EventTarget(),{ownerDocument:document,style:{}});
  const input=bindGameInput({canvas,getContext:()=>session,onAction:back});
  const event=key('Escape');
  assert.equal(event.defaultPrevented,false);
  win.dispatchEvent(event);
  assert.equal(session.panel,null);
  input.dispose();
});

test('all neighbours use their game anchors, including zero distance and invalid position fallback',()=>{
  const legacy=storyArchiveMarkup({});
  assert.equal(storyArchiveMarkup({},{playerPos:{x:NaN,z:0}}),legacy);
  for(const {anchor:{x,z},name} of Object.values(NAMED_NPCS)){
    const row=pos=>storyArchiveMarkup({},{playerPos:pos}).split(`<strong>${name.zh}</strong>`)[1].split('</li>')[0];
    assert.match(row({x:x-3,z:z+4}),/东北 直线约 5 米/);
    assert.match(row({x:x+3,z:z-4}),/西南 直线约 5 米/);
    assert.match(row({x,z}),/^ · 直线约 0 米/);
  }
});

test('a real pickup cools without expiring, localizes and disappears after handoff',async()=>{
  const journey=createJourney(),{x,z}=NAMED_NPCS.chen.anchor;
  const playerPos={x:x-30,z:z+40};
  const page=nowMs=>storyArchiveMarkup(journey.snapshot(),{playerPos,nowMs}).replace('</span>','');
  assert.doesNotMatch(page(0),/6D/);
  applyNamedNpcChoice(journey,'zhou','egg-first',{nowMs:1000});
  const saved=journey.snapshot();
  assert.match(page(1000),/滚烫 · 约 180 秒后放凉 → 陈爹（6D 门厅） · 东北 直线约 50 米<\/p><ul>/);
  assert.match(page(121000),/微温 · 约 60 秒/);
  assert.match(page(181000),/微凉 → 陈爹/);
  assert.equal(storyArchiveMarkup(saved),storyArchiveMarkup(saved,{playerPos:{x:Infinity,z}}));
  try{
    await setLocaleAsync('en');
    assert.match(page(1000),/Piping hot · cools in ~180s → Uncle Chen \(6D foyer\) · NE ~50 m/);
  }finally{await setLocaleAsync('zh-CN');}
  assert.deepEqual(journey.snapshot(),saved);
  applyNamedNpcChoice(journey,'chen','deliver-egg',{nowMs:200000});
  assert.doesNotMatch(page(200000),/6D/);
});

test('passport cache refreshes on movement, cooling only writes the temperature text',()=>{
  const journey=createJourney(),world={player:{x:1,z:2}},renders=[],heat={};
  applyNamedNpcChoice(journey,'zhou','egg-first',{nowMs:1000});
  const update=runInNewContext(part('function updatePassport()', 'function passportAction(')+'updatePassport',{
    journey,world,passportLedger:()=>({rows:[]}),visible:()=>true,passportSignature:'',
    document:{},renderPassport:({playerPos})=>renders.push(playerPos.x),
    _gameHudMod:{syncPassportEggHeat:j=>syncPassportEggHeat(j,121000)},
  });
  const previous=globalThis.document;
  try{
    globalThis.document={getElementById:id=>id==='passport-egg-heat'?heat:null};
    update();update();
    assert.deepEqual(renders,[1]);
    assert.equal(heat.textContent,'微温 · 约 60 秒后放凉');
    world.player.x=3;
    update();
    assert.deepEqual(renders,[1,3]);
  }finally{
    if(previous===undefined)delete globalThis.document;
    else globalThis.document=previous;
  }
});
