import assert from 'node:assert/strict';
import test from 'node:test';
import {bindCharacterCreator,readPlayerAppearance} from '../src/app-character-creator.mjs';
import {DEFAULT_PLAYER_APPEARANCE,encodePlayerAppearance,PLAYER_APPEARANCE_OPTIONS} from '../src/player-appearance.mjs';
import {setLocale} from '../src/i18n.mjs';

function fixture({failPreview=false,isNewSave=true}={}) {
  const elements=new Map(), calls=[], documentEvents=new Map();
  let focus, confirmed={...DEFAULT_PLAYER_APPEARANCE}, observerCallback;
  const makeElement=()=>({hidden:false,inert:false,children:[],attrs:new Map(),events:new Map(),
    append(...children){this.children.push(...children);},
    setAttribute(key,value){this.attrs.set(key,value);},
    addEventListener(type,fn){this.events.set(type,fn);},
    focus(){focus=this;},
  });
  const $=id=>{
    const control=elements.get('character-options')?.children.map(label=>label.children[1]).find(select=>select.id===id);
    if(control)return control;
    if(!elements.has(id))elements.set(id,makeElement());
    return elements.get(id);
  };
  const controller=bindCharacterCreator({document:{getElementById:$,createElement:makeElement,
    addEventListener:(type,fn)=>documentEvents.set(type,fn)},
    isNewSave:()=>isNewSave,
    getAppearance:()=>confirmed,onConfirm:value=>{confirmed=value;calls.push('confirm');},
    previewFactory:({appearance,view})=>{
      calls.push(['open',encodePlayerAppearance(appearance),view]);
      if(failPreview)throw Error('WebGL unavailable');
      return {setAppearance:value=>calls.push(encodePlayerAppearance(value)),setView:value=>calls.push(value),
        resize:()=>calls.push('resize'),dispose:()=>calls.push('dispose')};
    },observeSize:callback=>{
      observerCallback=callback;
      return {observe:()=>calls.push('observe'),disconnect:()=>calls.push('disconnect')};
    },
  });
  return {$,controller,calls,documentEvents,resize:()=>observerCallback(),get confirmed(){return confirmed;},get focus(){return focus;}};
}

test('all seven choices edit a draft, survive translation and cancel back to the confirmed appearance', t=>{
  t.after(()=>setLocale());
  const {$,controller,calls,documentEvents,resize}=fixture();
  $('character-edit').onclick();
  assert.equal($('world').inert,true);
  assert.equal($('welcome-actions').hidden,true);
  for(const [field,options] of Object.entries(PLAYER_APPEARANCE_OPTIONS)){
    const control=$(`character-${field}`);
    assert.equal(control.children.length,options.length);
    control.value=String(options.length-1);
    control.onchange();
  }
  $('character-full').onclick();
  resize();
  setLocale('en');controller.locale();
  assert.equal($('character-hairStyle').children.at(-1).textContent,'Ear-length bob');
  assert.equal($('character-hairStyle').value,'5');
  assert.ok(calls.includes('p1-2225555'));
  const press=documentEvents.get('keydown');
  press({key:'Escape',stopPropagation(){calls.push('stopped');},preventDefault(){calls.push('prevented');}});
  assert.deepEqual(calls.slice(-6),['full','resize','stopped','prevented','disconnect','dispose']);
  assert.equal($('world').inert,false);
  assert.equal($('welcome-actions').hidden,false);
  $('character-edit').onclick();
  assert.equal($('character-hairStyle').value,'0');
  assert.equal($('character-full').attrs.get('aria-pressed'),'false');
  controller.close({restoreFocus:false});
});

test('preview failure still allows confirmation and rapid repeated confirmation only commits once',()=>{
  const ui=fixture({failPreview:true}), {$,calls}=ui;
  $('character-edit').onclick();
  assert.equal($('character-canvas').hidden,true);
  assert.equal($('character-preview-status').hidden,false);
  const hair=$('character-hairStyle');hair.value='1';hair.onchange();
  $('character-confirm').onclick();$('character-confirm').onclick();
  assert.equal(ui.confirmed.hairStyle,1);
  assert.equal(ui.focus,$('character-edit'));
  assert.deepEqual(calls,[['open','p1-0000000','face'],'confirm']);
  $('character-edit').onclick();
  assert.equal(hair.value,'1');
  ui.controller.close();
});

test('appearance decoding leaves old or unsupported save data safe',()=>{
  const appearance={...DEFAULT_PLAYER_APPEARANCE,hairStyle:4,shirtColor:5};
  assert.deepEqual(readPlayerAppearance(encodePlayerAppearance(appearance)),appearance);
  assert.deepEqual(readPlayerAppearance({...appearance,unrecognized:42}),appearance);
  for(const bad of [undefined,null,42,'unrecognized','p1-0000990','p2-0000405',{...appearance,version:2},{...appearance,schemaVersion:3}]){
    assert.deepEqual(readPlayerAppearance(bad),DEFAULT_PLAYER_APPEARANCE);
  }
});

test('single-player confirmation enters once and saved facial features stay locked',()=>{
  const ui=fixture({isNewSave:false});
  ui.controller.open({enter:true});
  assert.equal(ui.$('character-eyeShape').disabled,true);
  assert.equal(ui.$('character-hairStyle').disabled,false);
  assert.equal(ui.$('character-confirm').textContent,'以此造型进城');
  ui.$('character-confirm').onclick();
  ui.$('character-confirm').onclick();
  assert.equal(ui.calls.filter(item=>item==='confirm').length,1);
});
