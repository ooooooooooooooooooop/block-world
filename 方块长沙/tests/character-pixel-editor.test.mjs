
import assert from 'node:assert/strict';
import test from 'node:test';
import {bindPixelEditor, PIXEL_STICKERS} from '../src/character-pixel-editor.mjs';
import {decodeDecalPixels, encodeDecalPixels} from '../src/character-freedom.mjs';

function fixture() {
  const events = new Map(), commits = [], live = [], picks = [];
  let captured;
  const canvas = {
    getContext: () => null, addEventListener: (name, action) => events.set(name, action),
    getBoundingClientRect: () => ({left: 20, top: 40, width: 160, height: 160}),
    focus() {},
    setPointerCapture(id) { captured = id; },
    hasPointerCapture: id => captured === id,
    releasePointerCapture() { captured = undefined; },
  };
  const editor = bindPixelEditor({canvas, onLive: bytes => live.push(bytes.slice()),
    onCommit: bytes => commits.push(bytes.slice()), onPick: color => picks.push(color)});
  function pointer(name, x, y, options) {
    events.get('pointer' + name)({
      button: 0, pointerId: 1, isPrimary: true, preventDefault() {},
      clientX: 25 + x * 10, clientY: 45 + y * 10, ...options,
    });
  }
  const key = key => events.get('keydown')({key, preventDefault() {}});
  return {editor, pointer, key, commits, live, picks, events, get captured() { return captured; }};
}
const color = (pixels, x, y) => Array.from(pixels.slice(4 * (16 * y + x), 4 * (16 * y + x) + 4));

test('drag interpolates the fast path and commits once, with secondary pointers ignored', () => {
  const f = fixture();
  f.pointer('down', 0, 0);
  f.pointer('move', 15, 15, {pointerId: 2});
  assert.equal(f.live.length, 1);
  f.pointer('move', 15, 15);
  assert.equal(f.commits.length, 0);
  f.pointer('up', 15, 15);
  assert.equal(f.commits.length, 1);
  assert.equal(f.captured, undefined);
  for (let i = 0; i < 16; i++) assert.equal(color(f.commits[0], i, i)[3], 255);
  assert.equal(color(f.commits[0], 0, 15)[3], 0);
});

test('cancel, lost capture and blur restore the live image and do not create history', () => {
  const f = fixture();
  for (const cancel of ['pointercancel', 'lostpointercapture', 'blur']) {
    f.pointer('down', 3, 4);
    assert.equal(color(f.live.at(-1), 3, 4)[3], 255);
    f.events.get(cancel)({pointerId: 1});
    assert.equal(color(f.live.at(-1), 3, 4)[3], 0);
    assert.equal(f.commits.length, 0);
    assert.equal(f.captured, undefined);
  }
});

test('four-neighbor fill respects diagonal walls, keyboard erases and picker samples without committing', () => {
  const f = fixture();
  const pixels = new Uint8ClampedArray(1024);
  for (let i = 0; i < 16; i++) pixels.set([0, 0, 0, 255], 4 * (16 * i + i));
  f.editor.setPixels(pixels);
  f.editor.setTool('fill');
  f.editor.setColor('#00FF00');
  f.pointer('down', 1, 0);
  f.pointer('up', 1, 0);
  assert.deepEqual(color(f.commits[0], 15, 0), [0, 255, 0, 255]);
  assert.deepEqual(color(f.commits[0], 0, 15), [0, 0, 0, 0]);
  f.editor.setTool('picker');
  f.key(' ');
  assert.deepEqual(f.picks, ['#00FF00']);
  assert.equal(f.commits.length, 1);
  f.editor.setTool('eraser');
  f.key('ArrowRight');
  f.key(' ');
  assert.deepEqual(color(f.commits[1], 2, 0), [0, 0, 0, 0]);
});

test('each sticker roundtrips byte-for-byte and duplicate replacement or clear does not commit', () => {
  const f = fixture();
  const encodings = new Set();
  for (const sticker of PIXEL_STICKERS) {
    const bytes = sticker.pixels();
    const {rgba} = encodeDecalPixels(bytes);
    encodings.add(rgba);
    assert.deepEqual(decodeDecalPixels(rgba), bytes);
    f.editor.replace(bytes);
    f.editor.replace(bytes);
  }
  assert.equal(encodings.size, 4);
  f.editor.replace();
  f.editor.replace();
  assert.equal(f.commits.length, 5);
  assert.equal(encodeDecalPixels(f.commits.at(-1)), null);
});
