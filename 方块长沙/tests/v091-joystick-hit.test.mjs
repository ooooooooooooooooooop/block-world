import assert from 'node:assert/strict';
import test from 'node:test';
import { bindTouchControls, joystickVector } from '../src/touch-controls.mjs';

function fixture(size = 112) {
  const win = new EventTarget();
  win.matchMedia = () => Object.assign(new EventTarget(), { matches: true });
  const doc = { defaultView: win, body: { toggleAttribute() {} } };
  const knob = { style: {} };
  const context = { movement: true, look: true };
  const turns = [];
  function zone() {
    const ids = new Set();
    return Object.assign(new EventTarget(), {
      ownerDocument: doc,
      setPointerCapture: id => ids.add(id),
      hasPointerCapture: id => ids.has(id),
      releasePointerCapture: id => ids.delete(id),
    });
  }
  const canvas = zone();
  const rect = { left: 24, top: 512, width: size, height: size };
  const pad = Object.assign(zone(), {
    clientWidth: size - 4, querySelector: () => knob, getBoundingClientRect: () => rect,
  });
  const controls = bindTouchControls({
    canvas, pad, listen: (target, ...args) => target.addEventListener(...args),
    getContext: () => context, onLook: (...delta) => turns.push(delta),
  });
  function point(extra, angle = 0) {
    const radius = size / 2;
    return [24 + radius + (radius + extra) * Math.cos(angle),
      512 + radius + (radius + extra) * Math.sin(angle)];
  }
  function send(target, type, pointerId = 1, [clientX, clientY] = point(12), options = {}) {
    const event = Object.assign(new Event(type, { cancelable: true }), {
      pointerId, clientX, clientY, pointerType: 'touch',
    });
    if (options.cancelled) event.preventDefault();
    if (options.pointerType) event.pointerType = options.pointerType;
    if (options.target) Object.defineProperty(event, 'target', { value: options.target });
    target.dispatchEvent(event);
    return event;
  }
  return { canvas, pad, doc, win, knob, rect, context, turns, controls, point, send };
}

const idle = { forward: 0, right: 0 };
for (const size of [112, 96]) {
  for (const extra of [1, 12, 22, 23, 0, -1]) {
    test(`${size}px pad, edge offset ${extra}px in eight directions`, () => {
      for (let i = 0; i < 8; i++) {
        const { canvas, pad, controls, point, send, turns } = fixture(size);
        const [x, y] = point(extra, i * Math.PI / 4);
        const hit = extra > 0 && extra <= 22;
        send(canvas, 'pointerdown', 1, [x, y]);
        assert.equal(pad.hasPointerCapture(1), hit, 'direction ' + i);
        assert.equal(canvas.hasPointerCapture(1), !hit);
        assert.deepEqual(controls.vector, idle);
        assert.equal(controls.isSprinting, false);
        send(canvas, 'pointermove', 1, [x + 10, y]);
        assert.equal(turns.length, hit ? 0 : 1);
        send(pad, 'pointermove', 1, [x, y - 16]);
        assert.deepEqual(controls.vector, hit ? joystickVector(0, -16, pad.clientWidth * .32) : idle);
        assert.equal(controls.isSprinting, false);
        send(pad, 'pointermove', 1, [x, y - 60]);
        assert.equal(controls.isSprinting, hit);
      }
    });
  }
}

for (const lookFirst of [true, false]) {
  test('independent move and look, look first = ' + lookFirst, () => {
    const { canvas, pad, controls, point, send, turns } = fixture();
    for (const id of lookFirst ? [2, 1] : [1, 2]) {
      send(canvas, 'pointerdown', id, point(id === 2 ? 80 : 12));
    }
    assert.ok(pad.hasPointerCapture(1) && canvas.hasPointerCapture(2));
    send(pad, 'pointermove', 1, point(72));
    send(canvas, 'pointermove', 2, point(90));
    assert.equal(controls.vector.right, 1);
    assert.deepEqual(turns, [[.04, 0]]);
    send(pad, 'pointerup');
    assert.ok(canvas.hasPointerCapture(2));
  });
}

test('a second edge press cannot replace the moving finger', () => {
  const { canvas, pad, send, controls, point } = fixture();
  send(canvas, 'pointerdown');
  send(canvas, 'pointerdown', 2);
  assert.ok(pad.hasPointerCapture(1) && !pad.hasPointerCapture(2) && canvas.hasPointerCapture(2));
  send(pad, 'pointermove', 1, point(72));
  assert.equal(controls.vector.right, 1);
});

for (const [name, setup] of [
  ['hidden', f => { f.pad.hidden = true; }],
  ['CSS hidden', f => { f.pad.checkVisibility = () => false; }],
  ['legacy visibility', f => { f.win.getComputedStyle = () => ({ visibility: 'hidden' }); }],
  ['missing rect API', f => { delete f.pad.getBoundingClientRect; }],
  ['null rect', f => { f.pad.getBoundingClientRect = () => null; }],
  ['zero width', f => { f.rect.width = 0; }],
  ['zero height', f => { f.rect.height = 0; }],
  ['invalid origin', f => { f.rect.top = NaN; }],
  ['movement disabled', f => { f.context.movement = false; }],
]) {
  test(name + ' preserves canvas look', () => {
    const f = fixture();
    setup(f);
    f.send(f.canvas, 'pointerdown');
    assert.ok(!f.pad.hasPointerCapture(1) && f.canvas.hasPointerCapture(1));
  });
}

for (const [name, options] of [
  ['mouse', { pointerType: 'mouse' }], ['pen', { pointerType: 'pen' }],
  ['prevented event', { cancelled: true }],
  ['touch action', { target: { closest: selector => selector === '#touch-actions' } }],
  ['other button', { target: {} }],
]) {
  test('no edge move for ' + name, () => {
    const { canvas, pad, send } = fixture();
    send(canvas, 'pointerdown', 1, undefined, options);
    assert.equal(pad.hasPointerCapture(1), false);
  });
}

test('modal and hidden document block edge presses', () => {
  const { context, doc, canvas, pad, send } = fixture();
  for (const hidden of [false, true]) {
    doc.hidden = hidden;
    context.look = context.movement = hidden;
    send(canvas, 'pointerdown');
    assert.ok(!canvas.hasPointerCapture(1) && !pad.hasPointerCapture(1));
  }
});

test('capture failure leaves no move and allows a fresh press', () => {
  const { canvas, pad, controls, send, point } = fixture();
  const capture = pad.setPointerCapture;
  pad.setPointerCapture = () => { throw new Error('inactive pointer'); };
  send(canvas, 'pointerdown');
  send(pad, 'pointermove', 1, point(72));
  assert.deepEqual(controls.vector, idle);
  pad.setPointerCapture = capture;
  send(canvas, 'pointerdown', 2);
  assert.ok(pad.hasPointerCapture(2));
});

for (const type of ['pointerup', 'pointercancel', 'lostpointercapture', 'pagehide']) {
  test(type + ' clears edge movement and sprint', () => {
    const { canvas, pad, win, knob, controls, send, point } = fixture();
    send(canvas, 'pointerdown');
    send(pad, 'pointermove', 1, point(72));
    assert.ok(controls.isSprinting);
    if (type === 'lostpointercapture') pad.releasePointerCapture(1);
    send(type === 'pagehide' ? win : pad, type);
    send(pad, 'pointermove', 1, point(80));
    assert.deepEqual(controls.vector, idle);
    assert.equal(controls.isSprinting, false);
    assert.equal(knob.style.transform, '');
    assert.equal(pad.hasPointerCapture(1), false);
  });
}
