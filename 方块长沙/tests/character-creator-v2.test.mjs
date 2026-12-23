import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CHARACTER_STYLE_PRESETS, CHARACTER_V2_OPTIONS, createCharacterCreationSession,
  createCharacterIdentityPreview, normalizeCharacterIdentityV2, validateCharacterNickname,
} from '../src/character-creator-v2.mjs';
import {bindCharacterCreator} from '../src/app-character-creator.mjs';
import {encodePlayerAppearance} from '../src/player-appearance.mjs';

test('four local styles have distinct silhouettes and contain only appearance choices', () => {
  assert.deepEqual(CHARACTER_STYLE_PRESETS.map(({id, name}) => [id, name]), [
    ['changsha-trendy', '长沙潮人'], ['river-angler', '江边钓客'],
    ['city-cyclist', '骑行青年'], ['street-foodie', '街头食客'],
  ]);
  for (const field of ['hairStyle', 'top', 'bottoms', 'shoes']) {
    assert.equal(new Set(CHARACTER_STYLE_PRESETS.map(({appearance}) => appearance[field])).size, 4, field);
  }
  for (const {appearance} of CHARACTER_STYLE_PRESETS) {
    for (const [field, choice] of Object.entries(appearance)) {
      assert.ok(CHARACTER_V2_OPTIONS[field]?.[choice], field);
    }
  }
  assert.deepEqual(Object.fromEntries(Object.entries(CHARACTER_V2_OPTIONS).map(([field, values]) => [field, values.length])), {
    faceShape: 5, skinTone: 8, eyeShape: 6, eyeSpacing: 5, irisColor: 6, browShape: 6, mouthShape: 6,
    blush: 3, freckles: 3, mustache: 3, hairStyle: 16, hairColor: 12, top: 10, shirtColor: 6,
    bottoms: 8, shoes: 8, glasses: 4, hat: 5, backpack: 4, earrings: 3,
  });
});

test('v1 codes and records retain all original indices through normalization and migration', () => {
  const legacy = {eyeShape: 2, eyeSpacing: 1, mouthShape: 2, skinTone: 4, hairStyle: 5,
    hairColor: 4, shirtColor: 3};
  const code = encodePlayerAppearance(legacy);
  for (const raw of [code, legacy, {...legacy, version: 1}, {...legacy, schemaVersion: 1}]) {
    const identity = normalizeCharacterIdentityV2(raw);
    assert.equal(identity.schemaVersion, 2);
    assert.equal(encodePlayerAppearance(identity), code);
    assert.equal(identity.top, 0);
    assert.equal(identity.backpack, 1);
    assert.deepEqual(normalizeCharacterIdentityV2(identity), identity);
  }
  const identity = normalizeCharacterIdentityV2({schemaVersion: 2, nickname: '长沙阿湘', hairStyle: 15});
  assert.equal(identity.hairStyle, 15);
  assert.equal(identity.nickname, '长沙阿湘');
  assert.equal(normalizeCharacterIdentityV2({schemaVersion: 3, hairStyle: 5}).hairStyle, 0);
});

test('presets undo as one edit, redo preserves snapshots, and resetting one field preserves other edits', () => {
  const session = createCharacterCreationSession({initial: {hairStyle: 1, shirtColor: 5}});
  const initial = session.identity;
  assert.equal(session.applyPreset('river-angler').ok, true);
  const styled = session.identity;
  assert.equal(session.resetOption('shirtColor').ok, true);
  assert.deepEqual(session.identity, {...styled, shirtColor: initial.shirtColor});
  assert.equal(session.undo(), true);
  assert.deepEqual(session.identity, styled);
  assert.equal(session.undo(), true);
  assert.deepEqual(session.identity, initial);
  assert.equal(session.undo(), false);
  assert.equal(session.redo(), true);
  assert.deepEqual(session.identity, styled);
  assert.equal(session.canRedo, true);
  assert.equal(session.setOption('top', -1).ok, false);
  assert.equal(session.canRedo, true);
  assert.equal(session.setNickname('星城小满').ok, true);
  assert.equal(session.canRedo, false);
  const copy = session.identity;
  copy.top = -1;
  assert.equal(session.identity.top, styled.top);
});

test('existing saves lock facial features and skin through edits, presets, reset and history', () => {
  const original = {skinTone: 5, eyeShape: 2, eyeSpacing: 1, mouthShape: 2};
  const fresh = createCharacterCreationSession({initial: original, isNewSave: true});
  const saved = createCharacterCreationSession({initial: original, isNewSave: false});
  const fields = ['faceShape','skinTone','eyeShape','eyeSpacing','irisColor','browShape',
    'mouthShape','blush','freckles','mustache'];
  for (const field of fields) {
    const value = (saved.identity[field]+1) % CHARACTER_V2_OPTIONS[field].length;
    assert.equal(fresh.setOption(field, value).ok, true);
    assert.deepEqual(saved.setOption(field, value), {ok: false, code: 'FACE_LOCKED_AFTER_CREATION'}, field);
  }
  assert.equal(saved.canUndo, false);
  const locked = saved.identity;
  assert.equal(saved.applyPreset('city-cyclist').ok, true);
  assert.equal(saved.resetOption('eyeShape').changed, false);
  assert.equal(saved.setOption('hairStyle', 15).ok, true);
  assert.equal(saved.undo(), true);
  assert.equal(saved.redo(), true);
  for (const field of fields) assert.equal(saved.identity[field], locked[field], field);
});

test('nicknames validate and participate in history, while preview controls remain independent', () => {
  const session = createCharacterCreationSession();
  assert.deepEqual(validateCharacterNickname('  星城·阿湘  '), {ok: true, value: '星城·阿湘'});
  assert.deepEqual(validateCharacterNickname('Tom_7'), {ok: true, value: 'Tom_7'});
  for (const [nickname, code] of [[' ', 'NICKNAME_REQUIRED'], ['湘'.repeat(13), 'NICKNAME_TOO_LONG'],
    ['长\n沙', 'NICKNAME_CHARACTERS'], ['<湘>', 'NICKNAME_CHARACTERS'], ['湘\u202e7', 'NICKNAME_CHARACTERS']]) {
    assert.deepEqual(session.setNickname(nickname), {ok: false, code});
  }
  assert.equal(session.canUndo, false);
  session.setNickname('星城');
  session.clearNickname();
  session.undo();
  assert.equal(session.identity.nickname, '星城');
  session.setAngle(-30);
  assert.equal(session.setAngle(Infinity), false);
  assert.equal(session.setView('full'), true);
  for (const action of ['idle','walk','run','ride','wave']) assert.equal(session.setAction(action), true);
  assert.equal(session.setAction('unknown'), false);
  assert.deepEqual(session.preview, {angle: 330, view: 'full', action: 'wave'});
  assert.equal(session.redo(), true);
  assert.equal(session.identity.nickname, '');
});

test('full v2 range constructs a preview and trial actions reuse the character rig', () => {
  let next, root, rendered = 0;
  const canvas = {clientWidth: 400, clientHeight: 300, ownerDocument: {defaultView: {
    requestAnimationFrame: callback => { next = callback; return 1; },
    cancelAnimationFrame: () => { next = undefined; },
  }}};
  const preview = createCharacterIdentityPreview({canvas, rendererFactory: () => ({
    setPixelRatio() {}, setSize() {}, dispose() {},
    render(scene) { root = scene.getObjectByName('block-person-player'); rendered++; },
  })});
  const tallest = Object.fromEntries(Object.entries(CHARACTER_V2_OPTIONS).map(([field, values]) => [field, values.length-1]));
  preview.setAppearance(tallest);
  preview.setView('full');
  preview.setAngle(180);
  assert.equal(root.rotation.y, Math.PI);
  assert.notEqual(root.getObjectByName('head').scale.x, 1);
  for (const [action, mode] of [['walk','walk'], ['run','walk'], ['ride','bike'], ['wave','wave']]) {
    preview.setAction(action);
    next(100);
    assert.equal(root.userData.pose, mode);
  }
  assert.ok(rendered >= 8);
  preview.dispose();
  assert.equal(next, undefined);
});

test('saved looks preserve locked facial features, skin, and nickname', () => {
  const initial = {...normalizeCharacterIdentityV2('p1-2124543'), nickname: '湘江小满'};
  const session = createCharacterCreationSession({initial, isNewSave: false});
  for (const field of ['eyeShape', 'mouthShape', 'skinTone']) {
    assert.equal(session.isLocked(field), true);
    assert.deepEqual(session.setOption(field, (initial[field] + 1) % CHARACTER_V2_OPTIONS[field].length),
      {ok: false, code: 'FACE_LOCKED_AFTER_CREATION'});
  }
  assert.equal(session.isLocked('nickname'), true);
  assert.deepEqual(session.setNickname('橘洲行人'), {ok: false, code: 'NICKNAME_LOCKED_AFTER_CREATION'});
  assert.deepEqual(session.identity, initial);
});

test('resident nickname validates live and on submit, with local suggestions', async () => {
  const {fixture} = await import('./app-character-creator.test.mjs');
  const ui = fixture(), {$} = ui;
  ui.controller.open({enter: true});
  $('character-next').onclick();
  const nickname = $('character-nickname');
  for (const value of ['', '　 ']) {
    nickname.value = value;
    $('character-resident').onsubmit({preventDefault() {}});
    assert.equal(ui.focus, nickname);
    assert.equal($('character-nickname-status').textContent, '请先给自己起个名字');
    assert.equal(ui.calls.some(call => call[0] === 'confirm'), false);
  }
  nickname.value = '<湘>';
  nickname.events.get('input')();
  assert.equal(nickname.attrs.get('aria-invalid'), 'true');
  $('character-resident').onsubmit({preventDefault() {}});
  assert.equal(ui.focus, nickname);
  assert.equal(ui.calls.some(call => call[0] === 'confirm'), false);
  $('character-name-random').onclick();
  assert.equal(nickname.attrs.get('aria-invalid'), 'false');
  $('character-resident').onsubmit({preventDefault() {}});
  assert.equal(ui.confirmed.nickname, nickname.value);
});

test('workshop transactions coalesce changes, preserve a locked custom face and reset individual axes',()=>{
  const original={skinTone:1,customColors:{skin:'#FFAABB',iris:'#000000',shirt:'#FF8800'},bodyMorph:{height:181}};
  const session=createCharacterCreationSession({initial:original,isNewSave:false,view:'full',angle:32});
  assert.deepEqual(session.preview,{view:'full',angle:32,action:'idle'});
  assert.ok(session.setView('chest'));
  assert.equal(session.isLocked('customColors.iris'),true);
  assert.equal(session.isLocked('nickname'),true);
  assert.equal(session.setNickname('新名字').ok,false);
  assert.equal(session.updateEdit({nickname:null}).ok,false);
  assert.ok(session.beginEdit());
  for(let i=0;i<45;i++)assert.equal(session.updateEdit({bodyMorph:{height:150+i}}).ok,true);
  assert.equal(session.canUndo,false);
  assert.equal(session.endEdit().changed,true);
  assert.equal(session.identity.bodyMorph.height,194);
  const copy=session.identity;
  copy.bodyMorph.height=146;
  assert.equal(session.identity.bodyMorph.height,194);
  assert.equal(session.updateEdit({customColors:{...original.customColors,skin:'#00BBAA'}}).code,'FACE_LOCKED_AFTER_CREATION');
  assert.ok(session.undo());
  assert.equal(session.identity.bodyMorph.height,181);
  assert.ok(session.redo());
  assert.ok(session.beginEdit());
  session.updateEdit({bodyMorph:{height:150,head:44}});
  session.endEdit({cancel:true});
  assert.deepEqual(session.identity.bodyMorph,{height:194});
  assert.ok(session.updateEdit({bodyMorph:{head:44}}).ok);
  assert.deepEqual(session.identity.bodyMorph,{height:194,head:44});
  assert.ok(session.resetOption('bodyMorph.height').ok);
  assert.deepEqual(session.identity.bodyMorph,{height:181,head:44});
  assert.ok(session.setOption('shirtColor',0).ok);
  assert.deepEqual(session.identity.customColors,{skin:'#FFAABB',iris:'#000000'});
  assert.ok(session.resetOption('shirtColor').ok);
  assert.deepEqual(session.identity.customColors,original.customColors);
});

test('preview updates chest artwork in its current rig and handles context loss once',()=>{
  let rendered, frame=0, renders=0, cleanups=0, canvasCount=0;
  const listeners=new Map();
  const canvas={clientWidth:300,clientHeight:420,ownerDocument:{defaultView:{
    devicePixelRatio:3,requestAnimationFrame:()=>++frame,cancelAnimationFrame:()=>{},
  }},addEventListener:(key,listener)=>listeners.set(key,listener),
    removeEventListener:key=>listeners.delete(key)};
  const preview=createCharacterIdentityPreview({canvas,view:'full',angle:32,appearance:{backpack:0},
    rendererFactory:()=>({setPixelRatio:ratio=>assert.equal(ratio,2),setSize(){},
      render:scene=>{rendered=scene;renders++;},dispose:()=>cleanups++}),
    canvasFactory:()=>{canvasCount++;return {getContext:()=>({
      createImageData:()=>({data:new Uint8ClampedArray(1024)}),putImageData(){},
    })};},
  });
  const root=rendered.getObjectByName('block-person-player');
  assert.equal(rendered.children.filter(o=>o.isDirectionalLight).length,3);
  const bytes=new Uint8ClampedArray(1024);
  bytes.set([255,0,0,255]);
  preview.updateDecal(bytes);
  const decal=root.getObjectByName('character-chest-decal');
  assert.ok(decal);
  for(let i=0;i<100;i++){
    bytes[1]=i;
    preview.updateDecal(bytes);
  }
  assert.equal(root.getObjectByName('character-chest-decal'),decal);
  assert.equal(canvasCount,1);
  preview.setView('chest');
  preview.setAngle(0);
  preview.updateDecal(null);
  assert.equal(root.getObjectByName('character-chest-decal'),undefined);
  assert.ok(renders>=100);
  listeners.get('webglcontextlost')();
  preview.dispose();
  assert.equal(cleanups,1);
  assert.equal(listeners.size,0);
});

test('R14 WP-D: hair-8 twin braids extend bilaterally to shoulders, revert cleanly to short hair, and persist across reopen', () => {
  let root;
  const makeCanvas = () => ({
    clientWidth: 320,
    clientHeight: 420,
    ownerDocument: {
      defaultView: {
        devicePixelRatio: 1,
        requestAnimationFrame: () => 1,
        cancelAnimationFrame: () => {},
      },
    },
  });
  const measureHairCap = personRoot => {
    personRoot.updateMatrixWorld(true);
    const cap = personRoot.getObjectByName('hair-cap');
    assert.ok(cap, 'hair-cap mesh must exist');
    cap.geometry.computeBoundingBox();
    const box = cap.geometry.boundingBox.clone().applyMatrix4(cap.matrixWorld);
    return box;
  };
  const preview = createCharacterIdentityPreview({
    canvas: makeCanvas(),
    appearance: {hairStyle: 8},
    view: 'full',
    angle: 0,
    rendererFactory: () => ({
      setPixelRatio() {},
      setSize() {},
      dispose() {},
      render(scene) { root = scene.getObjectByName('block-person-player'); },
    }),
  });
  const twinBox = measureHairCap(root);
  assert.ok(twinBox.min.x <= -0.24, `left braid should extend clearly past head (-X), got ${twinBox.min.x}`);
  assert.ok(twinBox.max.x >= 0.24, `right braid should extend clearly past head (+X), got ${twinBox.max.x}`);
  assert.ok(Math.abs(twinBox.min.x + twinBox.max.x) < 0.015, 'twin braids should be symmetric');
  assert.ok(twinBox.min.y <= 1.42, `twin braids should extend down to shoulder level (<=1.42m), got ${twinBox.min.y}`);

  // Switch back to short hair (hairStyle: 0)
  preview.setAppearance({hairStyle: 0});
  const shortBox = measureHairCap(root);
  assert.ok(shortBox.min.x > twinBox.min.x + 0.08 && shortBox.max.x < twinBox.max.x - 0.08,
    `short hair cap should revert width, got [${shortBox.min.x}, ${shortBox.max.x}] vs twin [${twinBox.min.x}, ${twinBox.max.x}]`);
  assert.ok(shortBox.min.y > 1.48, `short hair cap should not keep shoulder-length braids, got min.y=${shortBox.min.y}`);
  preview.dispose();

  // Reopen with hairStyle: 8 and verify identical bilateral silhouette
  const reopened = createCharacterIdentityPreview({
    canvas: makeCanvas(),
    appearance: {hairStyle: 8},
    view: 'full',
    angle: 0,
    rendererFactory: () => ({
      setPixelRatio() {},
      setSize() {},
      dispose() {},
      render(scene) { root = scene.getObjectByName('block-person-player'); },
    }),
  });
  const reopenedBox = measureHairCap(root);
  assert.ok(reopenedBox.min.x <= -0.24 && reopenedBox.max.x >= 0.24);
  assert.ok(reopenedBox.min.y <= 1.42);
  reopened.dispose();
});

test('R14 WP-D: preview stop halts render loop immediately and deferred dispose releases exclusive resources across frames without disposing shared materials', () => {
  const rafQueue = [];
  let nextId = 1, renders = 0, rendererDisposes = 0, renderedScene = null;
  const canvas = {
    clientWidth: 320,
    clientHeight: 420,
    ownerDocument: {
      defaultView: {
        devicePixelRatio: 1,
        requestAnimationFrame: cb => {
          const id = nextId++;
          rafQueue.push({id, cb});
          return id;
        },
        cancelAnimationFrame: id => {
          const idx = rafQueue.findIndex(item => item.id === id);
          if (idx >= 0) rafQueue.splice(idx, 1);
        },
      },
    },
  };
  const preview = createCharacterIdentityPreview({
    canvas,
    appearance: {hairStyle: 8},
    view: 'full',
    angle: 0,
    rendererFactory: () => ({
      setPixelRatio() {},
      setSize() {},
      render(scene) { renderedScene = scene; renders++; },
      dispose() { rendererDisposes++; },
    }),
  });
  preview.setAction('wave');
  assert.ok(rafQueue.length >= 1, 'wave action should schedule RAF');
  const root = renderedScene.getObjectByName('block-person-player');
  const headMesh = root.getObjectByName('head');
  let sharedDisposed = 0;
  headMesh.material.userData.shared = true;
  const origDispose = headMesh.material.dispose.bind(headMesh.material);
  headMesh.material.dispose = () => { sharedDisposed++; origDispose(); };

  const rendersBeforeStop = renders;
  preview.stop();
  preview.setAngle(90);
  preview.resize();
  assert.equal(renders, rendersBeforeStop, 'no renders should occur after stop()');

  preview.dispose({deferred: true});
  assert.equal(rendererDisposes, 0, 'deferred dispose must not synchronously dispose renderer on click frame');
  assert.equal(renderedScene.getObjectByName('block-person-player'), undefined, 'person root detaches immediately');

  let framesRun = 0;
  while (rafQueue.length > 0 && framesRun < 10) {
    const task = rafQueue.shift();
    task.cb(performance.now());
    framesRun++;
  }
  assert.ok(framesRun >= 3, `expected staged disposal across multiple frames, ran ${framesRun}`);
  assert.equal(rendererDisposes, 1, 'renderer should be disposed once after staged frames');
  assert.equal(sharedDisposed, 0, 'shared materials must never be disposed by preview teardown');
});
