import test from 'node:test';
import assert from 'node:assert/strict';
import {bindGameInput} from '../src/game-input.mjs';

function fixture(t, vehicleKind = 'scooter', mode = 'ride') {
  let clock = 0, blocked = 0;
  const win = new EventTarget(), doc = new EventTarget();
  win.performance = {now: () => clock};
  win.matchMedia = () => new EventTarget();
  doc.defaultView = win;
  doc.body = {toggleAttribute() {}, removeAttribute() {}};
  function control() {
    const capture = new Set();
    return Object.assign(new EventTarget(), {
      ownerDocument:doc, style:{}, clientWidth:100, capture,
      querySelector: () => ({style:{}}),
      setPointerCapture: id => capture.add(id),
      hasPointerCapture: id => capture.has(id),
      releasePointerCapture: id => capture.delete(id),
    });
  }
  const canvas = control(), pad = control(), brake = control(), wheelie = control();
  doc.activeElement = canvas;
  doc.getElementById = id => ({'touch-brake':brake, 'touch-wheelie':wheelie})[id];
  const context = {started:true, movement:true, look:true, mobility:{vehicleKind, mode}};
  const actions = [];
  const input = bindGameInput({canvas, movePad:pad, getContext:() => context,
    onAction(action) {
      actions.push(action);
      if (action === 'bike') context.mobility.mode = context.mobility.mode === 'walk' ? 'ride' : 'walk';
    }, onInputBlocked() { blocked++; }});
  t.after(() => input.dispose());

  function send(target, type, at, properties = {}) {
    clock = at;
    const event = Object.assign(new Event(type, {cancelable:true}), properties);
    Object.defineProperty(event, 'timeStamp', {value:at});
    target.dispatchEvent(event);
    return event;
  }
  return {win, doc, canvas, pad, brake, wheelie, context, actions, input, send,
    get blocked() { return blocked; },
    key(type, code, at, repeat = false) { return send(win, type, at, {code, repeat}); },
    pointer(target, type, pointerId, at, clientX = 50, clientY = 50) {
      return send(target, type, at, {pointerType:'touch', pointerId, clientX, clientY});
    },
    frame(start, end) { clock = end; return input.consumeFrame(start, end); },
  };
}

function heldFor(frames, action, duration) {
  const seconds = frames.reduce((sum, frame) => sum + (frame.input[action] ? frame.dt : 0), 0);
  assert.ok(Math.abs(seconds - duration) < 1e-9, `${action}: ${seconds} vs ${duration}`);
}

test('Q holds a wheelie, Space and S share one brake edge, and Shift still accelerates', t => {
  const f = fixture(t);
  f.key('keydown', 'KeyW', 0);
  f.key('keydown', 'ShiftLeft', 0);
  f.key('keydown', 'KeyQ', 10);
  f.key('keydown', 'KeyQ', 20, true);
  f.key('keydown', 'KeyS', 30);
  f.key('keydown', 'Space', 40);
  f.key('keyup', 'KeyS', 50);
  const frame = f.frame(0, 60);
  heldFor(frame, 'wheelie', .05);
  heldFor(frame, 'brake', .03);
  heldFor(frame, 'run', .06);
  assert.equal(frame.filter(({input}) => input.wheeliePressed).length, 1);
  assert.equal(frame.filter(({input}) => input.brakePressed).length, 1);
  assert.ok(frame.every(({input}) => !input.jump));
  assert.equal(f.input.sample().wheelie, true);
  const next = f.frame(60, 80);
  assert.ok(next.every(({input}) => input.wheelie && input.brake && !input.wheeliePressed && !input.brakePressed));
  f.key('keyup', 'KeyQ', 85);
  f.key('keyup', 'Space', 90);
  heldFor(f.frame(80, 100), 'wheelie', .005);
  assert.equal(f.input.sample().brake, false);
});

test('a frame-end press and a completed tap each produce a single chronological edge', t => {
  const f = fixture(t);
  f.key('keydown', 'KeyQ', 20);
  assert.ok(f.frame(0, 20).every(({input}) => !input.wheeliePressed));
  f.key('keyup', 'KeyQ', 22);
  f.key('keydown', 'KeyQ', 24);
  f.key('keyup', 'KeyQ', 27);
  const frame = f.frame(20, 40);
  heldFor(frame, 'wheelie', .005);
  assert.equal(frame.filter(({input}) => input.wheeliePressed).length, 2);
  assert.ok(f.frame(40, 60).every(({input}) => !input.wheeliePressed && !input.wheelie));
});

test('one touch finger steers while a second brakes or holds a wheelie', t => {
  const f = fixture(t);
  f.pointer(f.pad, 'pointerdown', 1, 0);
  f.pointer(f.pad, 'pointermove', 1, 5, 85);
  f.pointer(f.brake, 'pointerdown', 2, 10);
  f.pointer(f.brake, 'pointerup', 2, 16);
  f.pointer(f.wheelie, 'pointerdown', 3, 18);
  const frame = f.frame(0, 30);
  heldFor(frame, 'brake', .006);
  heldFor(frame, 'wheelie', .012);
  assert.ok(frame.every(({input}) => input.analog && input.right === 1));
  assert.equal(frame.filter(({input}) => input.brakePressed).length, 1);
  assert.equal(frame.filter(({input}) => input.wheeliePressed).length, 1);
  assert.deepEqual([...f.wheelie.capture], [3]);
  assert.equal(f.brake.capture.size, 0);
  f.pointer(f.wheelie, 'pointerup', 3, 35);
  assert.equal(f.input.sample().wheelie, false);
  assert.equal(f.input.sample().right, 1);
});

test('touch cancellation and lost capture drop that action without releasing another finger', t => {
  const f = fixture(t);
  f.pointer(f.brake, 'pointerdown', 1, 5);
  f.pointer(f.wheelie, 'pointerdown', 2, 10);
  f.pointer(f.wheelie, 'pointercancel', 2, 15);
  const frame = f.frame(0, 20);
  assert.ok(frame.every(({input}) => !input.wheelie && !input.wheeliePressed));
  assert.equal(f.wheelie.capture.size, 0);
  assert.equal(f.input.sample().brake, true);
  f.pointer(f.brake, 'lostpointercapture', 1, 25);
  assert.ok(f.frame(20, 30).every(({input}) => !input.brake && !input.brakePressed));
});

test('touch and keyboard share a brake edge and independently release their holds', t => {
  const f = fixture(t);
  f.key('keydown', 'Space', 5);
  f.pointer(f.brake, 'pointerdown', 1, 10);
  f.pointer(f.brake, 'pointercancel', 1, 15);
  let frame = f.frame(0, 20);
  heldFor(frame, 'brake', .015);
  assert.equal(frame.filter(({input}) => input.brakePressed).length, 1);
  f.pointer(f.brake, 'pointerdown', 2, 25);
  f.key('keyup', 'Space', 30);
  f.pointer(f.brake, 'pointerup', 2, 35);
  frame = f.frame(20, 40);
  heldFor(frame, 'brake', .015);
  assert.ok(frame.every(({input}) => !input.brakePressed));
});

for (const cause of ['blur', 'visibilitychange', 'panel', 'pageshow', 'chat', 'dismount']) {
  test(`${cause} clears held and pending vehicle inputs before recovery`, t => {
    const f = fixture(t);
    f.key('keydown', 'KeyQ', 5);
    f.pointer(f.brake, 'pointerdown', 2, 10);
    if (cause === 'visibilitychange') {
      f.doc.hidden = true;
      f.send(f.doc, cause, 12);
      assert.equal(f.pointer(f.wheelie, 'pointerdown', 3, 13).defaultPrevented, false);
      f.doc.hidden = false;
      f.send(f.doc, cause, 14);
    } else if (cause === 'chat') {
      const chat = new EventTarget();
      chat.tagName = 'TEXTAREA';
      f.doc.activeElement = chat;
      const event = new Event('focusin');
      Object.defineProperty(event, 'target', {value:chat});
      f.doc.dispatchEvent(event);
      assert.equal(f.blocked, 1);
      assert.equal(f.key('keydown', 'KeyS', 13).defaultPrevented, false);
      assert.equal(f.pointer(f.wheelie, 'pointerdown', 3, 14).defaultPrevented, false);
      f.doc.activeElement = f.canvas;
    } else if (cause === 'panel') {
      f.context.panel = 'inventory-panel';
      assert.equal(f.input.sample().wheelie, false);
      f.context.panel = null;
    } else if (cause === 'dismount') {
      f.key('keydown', 'KeyR', 12);
      f.key('keyup', 'KeyR', 13);
      f.key('keydown', 'KeyR', 14);
      assert.deepEqual(f.actions, ['bike', 'bike']);
    } else f.send(f.win, cause, 12);
    f.key('keydown', 'KeyQ', 15, true);
    assert.equal(f.brake.capture.size, 0);
    assert.ok(f.frame(0, 20).every(({input}) => !input.wheelie && !input.wheeliePressed && !input.brake && !input.brakePressed));
    f.key('keyup', 'KeyQ', 22);
    f.key('keydown', 'KeyQ', 24);
    assert.equal(f.frame(20, 30).filter(({input}) => input.wheeliePressed).length, 1);
  });
}

test('walking still jumps and reverses, and the free bike retains its movement and bell', t => {
  const f = fixture(t, 'bike', 'walk');
  assert.equal(f.key('keydown', 'KeyQ', 0).defaultPrevented, false);
  f.key('keydown', 'Space', 2);
  f.key('keydown', 'KeyS', 4);
  assert.equal(f.input.sample().forward, -1);
  assert.equal(f.input.sample().jump, true);
  assert.equal(f.input.sample().brake, false);
  f.key('keydown', 'KeyR', 6);
  assert.equal(f.input.sample().jump, false);
  f.key('keydown', 'KeyG', 8);
  f.key('keydown', 'KeyG', 9, true);
  f.key('keydown', 'Space', 10, true);
  assert.equal(f.input.sample().brake, false);
  f.key('keyup', 'Space', 11);
  f.key('keydown', 'Space', 12);
  f.key('keydown', 'KeyS', 14);
  f.key('keydown', 'ShiftRight', 16);
  assert.equal(f.key('keydown', 'KeyQ', 17).defaultPrevented, false);
  assert.equal(f.pointer(f.wheelie, 'pointerdown', 1, 18).defaultPrevented, false);
  assert.deepEqual(f.actions, ['bike', 'bell']);
  const bike = f.input.sample();
  assert.deepEqual([bike.forward, bike.jump, bike.brake, bike.run, bike.wheelie], [-1, true, true, true, false]);
});
