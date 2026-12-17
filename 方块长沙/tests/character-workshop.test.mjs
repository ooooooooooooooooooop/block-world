
import assert from 'node:assert/strict';
import test from 'node:test';
import {fixture} from './app-character-creator.test.mjs';

test('slider drag commits once and preserves typed nickname during live changes', () => {
  const ui = fixture(), {$} = ui;
  ui.controller.open();
  const input = $('character-height'), nickname = $('character-nickname');
  const undo = $('character-undo');
  input.value = '190'; input.oninput();
  input.value = '198'; input.oninput(); input.onchange();
  $('character-next').onclick();
  nickname.value = '湘江行人';
  assert.equal($('character-drawer').inert, true);
  assert.deepEqual(ui.calls.slice(-3), [['view', 'full'], ['angle', 0], ['action', 'wave']]);
  $('character-adjust').onclick();
  assert.equal($('character-drawer').inert, false);
  undo.onclick();
  assert.equal(input.value, '174');
  assert.equal(undo.disabled, true);
  $('character-editor').events.get('keydown')({
    key: 'y', ctrlKey: true, stopPropagation() {}, preventDefault() {},
  });
  assert.equal(input.value, '198');
  $('character-next').onclick();
  assert.equal(nickname.value, '湘江行人');
  $('character-resident').onsubmit({preventDefault() {}});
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
  $('character-action').onclick();
  $('character-tab-features').onclick();
  assert.deepEqual(calls.slice(-3), [['action', 'idle'], ['view', 'face'], ['angle', 0]]);
  $('character-tab-decal').onclick();
  assert.deepEqual(calls.slice(-3), [['action', 'idle'], ['view', 'chest'], ['angle', 0]]);
  $('character-tab-wardrobe').onclick();
  assert.deepEqual(calls.slice(-3), [['view', 'full'], ['angle', 87], ['action', 'walk']]);
  assert.equal($('character-undo').disabled, true);
});

test('pixel preview updates before pointerup, undo restores transparency without a full appearance update', () => {
  const ui = fixture(), {$, calls} = ui;
  ui.controller.open();
  $('character-tab-decal').onclick();
  const canvas = $('character-pixel-canvas');
  const fire = (type, props) => canvas.events.get(type)({pointerId: 1, button: 0, preventDefault() {}, ...props});
  fire('pointerdown', {clientX: 5, clientY: 5});
  fire('pointermove', {clientX: 55, clientY: 5});
  const undo = $('character-undo');
  assert.equal(calls.at(-1)[0], 'decal');
  assert.equal(undo.disabled, true);
  fire('pointerup', {clientX: 55, clientY: 5});
  assert.equal(undo.disabled, false);
  undo.onclick();
  assert.deepEqual(calls.at(-1), ['decal', undefined]);
  assert.equal(undo.disabled, true);
  $('character-next').onclick();
  $('character-name-random').onclick();
  $('character-resident').onsubmit({preventDefault() {}});
  assert.equal(ui.confirmed.pixelDecal, undefined);
  assert.equal(calls.some(call => call[0] === 'appearance'), false);
});

test('original color transactional reset clears custom RGB and undo restores it', () => {
  const ui = fixture({initial: {customColors: {shirt: '#00AAFF'}}}), {$, calls} = ui;
  ui.controller.open();
  $('character-tab-wardrobe').onclick();
  const panel = $('character-panel-wardrobe');
  const colors = panel.children.find(child => child.className === 'workshop-colors');
  const original = colors.children.find(child => child.className === 'workshop-swatches').children;
  original[1].onclick();
  assert.equal(calls.at(-1)[1].customColors, undefined);
  assert.equal(calls.at(-1)[1].shirtColor, 1);
  $('character-undo').onclick();
  assert.deepEqual(calls.at(-1)[1].customColors, {shirt: '#00AAFF'});
});

test('new characters can switch from iris controls to hair and outfit swatches and RGB', () => {
  const ui = fixture({initial: {customColors: {skin: '#CC9988', iris: '#776655'}}});
  const {$} = ui;
  ui.controller.open();
  $('character-tab-features').onclick();
  assert.equal($('character-custom-color').disabled, false);
  for (const [tab, value] of [['hair', 125], ['wardrobe', 235]]) {
    $('character-tab-' + tab).onclick();
    const colors = $('character-panel-' + tab).children.find(child => child.className === 'workshop-colors');
    const swatch = colors.children.find(child => child.className === 'workshop-swatches').children[1];
    assert.equal(swatch.disabled, false);
    swatch.onclick();
    const rainbow = $('character-custom-color');
    assert.equal(rainbow.disabled, false);
    rainbow.onclick();
    const rgb = $('character-custom-colors').children.slice(-3).map(label => label.children[1]);
    for (const channel of rgb) {
      assert.equal(channel.disabled, false);
      channel.valueAsNumber = value;
    }
    rgb[0].onchange();
  }
  $('character-next').onclick();
  $('character-name-random').onclick();
  $('character-resident').onsubmit({preventDefault() {}});
  assert.equal(ui.confirmed.hairColor, 1);
  assert.equal(ui.confirmed.shirtColor, 1);
  assert.deepEqual(ui.confirmed.customColors, {skin: '#CC9988', iris: '#776655', hair: '#7D7D7D', shirt: '#EBEBEB'});
});
