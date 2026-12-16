
import assert from 'node:assert/strict';
import test from 'node:test';
import {fixture} from './app-character-creator.test.mjs';

test('slider drag commits once and preserves typed nickname during live changes', () => {
  const ui = fixture(), {$} = ui;
  ui.controller.open();
  const input = $('character-height'), nickname = $('character-nickname');
  const [undo, redo] = $('character-toolbar').children[1].children;
  nickname.value = '湘江行人';
  input.value = '190'; input.oninput();
  input.value = '198'; input.oninput(); input.onchange();
  assert.equal(nickname.value, '湘江行人');
  undo.onclick();
  assert.equal(input.value, '174');
  assert.equal(undo.disabled, true);
  redo.onclick();
  assert.equal(input.value, '198');
  $('character-confirm').onclick();
  assert.equal(ui.confirmed.nickname, '湘江行人');
  assert.equal(ui.confirmed.bodyMorph.height, 198);
});

test('view switches keep the user angle and action when leaving close-ups', () => {
  const ui = fixture(), {$, calls} = ui;
  ui.controller.open();
  const canvas = $('character-canvas');
  canvas.events.get('pointerdown')({pointerId: 1, button: 0, clientX: 10});
  canvas.events.get('pointermove')({pointerId: 1, clientX: 110});
  canvas.events.get('pointerup')({pointerId: 1});
  $('character-actions-preview').children[1].onclick();
  $('character-tab-features').onclick();
  assert.deepEqual(calls.slice(-3), [['action', 'idle'], ['view', 'face'], ['angle', 0]]);
  $('character-tab-decal').onclick();
  assert.deepEqual(calls.slice(-3), [['action', 'idle'], ['view', 'chest'], ['angle', 0]]);
  $('character-tab-wardrobe').onclick();
  assert.deepEqual(calls.slice(-3), [['view', 'full'], ['angle', 87], ['action', 'walk']]);
  assert.equal($('character-toolbar').children[1].children[0].disabled, true);
});

test('pixel preview updates before pointerup, undo restores transparency without a full appearance update', () => {
  const ui = fixture(), {$, calls} = ui;
  ui.controller.open();
  $('character-tab-decal').onclick();
  const canvas = $('character-pixel-canvas');
  const fire = (type, props) => canvas.events.get(type)({pointerId: 1, button: 0, preventDefault() {}, ...props});
  fire('pointerdown', {clientX: 5, clientY: 5});
  fire('pointermove', {clientX: 55, clientY: 5});
  const undo = $('character-toolbar').children[1].children[0];
  assert.equal(calls.at(-1)[0], 'decal');
  assert.equal(undo.disabled, true);
  fire('pointerup', {clientX: 55, clientY: 5});
  assert.equal(undo.disabled, false);
  undo.onclick();
  assert.deepEqual(calls.at(-1), ['decal', undefined]);
  assert.equal(undo.disabled, true);
  $('character-confirm').onclick();
  assert.equal(ui.confirmed.pixelDecal, undefined);
  assert.equal(calls.some(call => call[0] === 'appearance'), false);
});

test('original color transactional reset clears custom RGB and undo restores it', () => {
  const ui = fixture({initial: {customColors: {shirt: '#00AAFF'}}}), {$, calls} = ui;
  ui.controller.open();
  $('character-tab-colors').onclick();
  const panel = $('character-panel-colors');
  const original = panel.children.find(child => child.className === 'workshop-swatches').children;
  original[1].onclick();
  assert.equal(calls.at(-1)[1].customColors, undefined);
  assert.equal(calls.at(-1)[1].shirtColor, 1);
  $('character-toolbar').children[1].children[0].onclick();
  assert.deepEqual(calls.at(-1)[1].customColors, {shirt: '#00AAFF'});
});
