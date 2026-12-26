import test from 'node:test';
import assert from 'node:assert/strict';
import {bindGameInput} from '../src/game-input.mjs';
import {createPlaySession} from '../src/play-session.mjs';
import {joystickVector} from '../src/touch-controls.mjs';
import {clampCameraPitch} from '../src/camera-rig.mjs';

function fixture({padSize=100}={}) {
  const win = new EventTarget(), doc = new EventTarget(), coarse = new EventTarget();
  let clock = 0, stops = 0;
  const attributes = new Set(), listeners = new Set();
  win.performance = { now: () => clock };
  win.navigator = { maxTouchPoints: 0 };
  win.matchMedia = () => coarse;
  doc.defaultView = win;
  doc.body = {
    toggleAttribute(name, on) { if (on) attributes.add(name); else attributes.delete(name); },
    removeAttribute(name) { attributes.delete(name); },
  };
  function target() {
    const target = new EventTarget(), capture = new Set();
    return Object.assign(target, {
      style: {}, ownerDocument: doc, clientWidth: 100, querySelector: () => ({ style: {} }), capture,
      setPointerCapture: id => capture.add(id), hasPointerCapture: id => capture.has(id),
      releasePointerCapture: id => capture.delete(id),
    });
  }
  const canvas = target(), pad = target();
  pad.clientWidth = padSize;
  for (const target of [win, doc, coarse, canvas, pad]) {
    const add = target.addEventListener.bind(target), remove = target.removeEventListener.bind(target);
    target.addEventListener = (type, fn, options) => { listeners.add(fn); add(type, fn, options); };
    target.removeEventListener = (type, fn, options) => { listeners.delete(fn); remove(type, fn, options); };
  }
  const session = createPlaySession();
  session.start();
  const input = bindGameInput({canvas, movePad: pad, getContext: session.snapshot, onAction() {},
    onTouchStop() { stops++; }});
  session.subscribe(input.clear);
  function pointer(target, type, pointerId, clientX = 50, clientY = 50) {
    target.dispatchEvent(Object.assign(new Event(type,{cancelable:true}), {pointerId,clientX,clientY,pointerType:'touch'}));
  }
  return {win,doc,canvas,pad,session,input,attributes,listeners,pointer,get stops(){return stops;},
    move() { pointer(pad,'pointerdown',1); pointer(pad,'pointermove',1,50,15); },
    frame() { return input.consumeFrame(clock, clock+=16); }};
}

test('joystick has a radial deadzone and smooth clamped diagonal strength', () => {
  assert.deepEqual(joystickVector(3,4,40), {forward:0,right:0});
  const partial = joystickVector(0,-23,40);
  assert.ok(Math.abs(partial.forward-.5)<1e-10);
  const diagonal = joystickVector(90,-90,40);
  assert.ok(Math.abs(Math.hypot(diagonal.forward,diagonal.right)-1)<1e-10);
});

test('independent captured fingers move and look simultaneously with one-shot deltas', () => {
  const f = fixture();
  f.move();
  f.pointer(f.canvas,'pointerdown',2);
  f.pointer(f.canvas,'pointermove',1,999,999);
  f.pointer(f.pad,'pointermove',2,999,999);
  f.pointer(f.canvas,'pointermove',2,75,30);
  const [{input}] = f.frame();
  assert.equal(input.forward,1);
  assert.equal(input.yawDelta,.1);
  assert.equal(input.pitchDelta,.06);
  f.pointer(f.canvas,'pointerup',2);
  assert.equal(f.input.sample().forward,1);
  assert.equal(f.input.sample().yawDelta,0);
  f.input.dispose();
});

test('large touch drags clamp pitch in roaming and selfie framing', () => {
  const f = fixture();
  f.pointer(f.canvas,'pointerdown',2);
  f.pointer(f.canvas,'pointermove',2,50,-500);
  const up = f.input.sample().pitchDelta;
  f.pointer(f.canvas,'pointermove',2,50,500);
  const down = f.input.sample().pitchDelta;
  assert.deepEqual([clampCameraPitch(up),clampCameraPitch(down)],[1.35,-1.3]);
  assert.deepEqual([clampCameraPitch(up,true),clampCameraPitch(down,true)],[.75,-.6]);
  f.input.dispose();
});

test('release and every interruption immediately discard captured movement', () => {
  for (const cause of ['pointerup','pointercancel','lostpointercapture','blur','pagehide','hidden','map','passport','album','photo','dispose']) {
    const f = fixture();
    f.move();
    assert.equal(f.input.sample().forward,1);
    if (cause.startsWith('pointer') || cause === 'lostpointercapture') f.pointer(f.pad,cause,1);
    if (cause === 'blur') f.win.dispatchEvent(new Event('blur'));
    if (cause === 'pagehide') f.win.dispatchEvent(new Event('pagehide'));
    if (cause === 'hidden') { f.doc.hidden = true; f.doc.dispatchEvent(new Event('visibilitychange')); }
    if (['map','passport','album'].includes(cause)) { f.session.open(cause); f.session.close(); }
    if (cause === 'photo') { f.session.enterPhoto(); f.session.exitPhoto(); }
    if (cause === 'dispose') f.input.dispose();
    assert.equal(f.stops,1,cause);
    assert.equal(f.pad.capture.size,0,cause);
    assert.equal(f.frame()[0].input.forward,0,cause);
    f.input.dispose();
  }
});

test('first touch activates mobile controls and disposal removes every listener and capture', () => {
  const f = fixture();
  assert.equal(f.attributes.size,0);
  f.win.navigator.maxTouchPoints = 10;
  f.win.matchMedia().dispatchEvent(new Event('change'));
  assert.equal(f.attributes.size,0);
  f.pointer(f.win,'pointerdown',1);
  assert.ok(f.attributes.has('data-touch'));
  f.move();
  f.pointer(f.canvas,'pointerdown',2);
  f.input.dispose();
  assert.equal(f.listeners.size,0);
  assert.equal(f.attributes.size+f.canvas.capture.size+f.pad.capture.size,0);
  f.move();
  assert.equal(f.input.sample().forward,0);
});

test('390x640 touch coordinates activate the 108px pad and a separate look finger', () => {
  const f = fixture({padSize:108});
  f.pointer(f.win,'pointerdown',1,62,524);
  assert.ok(f.attributes.has('data-touch'));
  f.pointer(f.pad,'pointerdown',1,62,524);
  f.pointer(f.pad,'pointermove',1,62,466);
  f.pointer(f.canvas,'pointerdown',2,300,270);
  f.pointer(f.canvas,'pointermove',2,330,298);
  const [{input}] = f.frame();
  assert.equal(input.forward,1);
  assert.ok(Math.abs(input.yawDelta-.12)<1e-10);
  assert.ok(Math.abs(input.pitchDelta+.084)<1e-10);
  f.pointer(f.canvas,'pointerup',2,330,298);
  f.pointer(f.pad,'pointerup',1,62,466);
  assert.equal(f.input.sample().forward,0);
  assert.equal(f.input.sample().yawDelta,0);
  assert.equal(f.stops,1);
  assert.equal(f.pad.capture.size+f.canvas.capture.size,0);
  f.input.dispose();
});

test('WP-U2: outer joystick ring triggers auto-sprint without polluting joystickVector and clears on release/cancel', () => {
  assert.deepEqual(Object.keys(joystickVector(0, -80, 32)).sort(), ['forward', 'right']);
  const f = fixture({ padSize: 100 });
  // Normal ring: dy = -42 <= max(32 * 1.38, 44) = 44.16 -> walk only
  f.pointer(f.pad, 'pointerdown', 1, 50, 50);
  f.pointer(f.pad, 'pointermove', 1, 50, 8);
  assert.equal(f.input.sample().forward, 1);
  assert.equal(f.input.sample().run, false);

  // Outer ring: dy = -50 > 44.16 -> auto-sprint
  f.pointer(f.pad, 'pointermove', 1, 50, 0);
  assert.equal(f.input.sample().forward, 1);
  assert.equal(f.input.sample().run, true);

  // Pull back inside threshold -> sprint clears while walking continues
  f.pointer(f.pad, 'pointermove', 1, 50, 12);
  assert.equal(f.input.sample().forward, 1);
  assert.equal(f.input.sample().run, false);

  // Outer ring again then pointercancel -> both move and sprint clear cleanly
  f.pointer(f.pad, 'pointermove', 1, 50, -5);
  assert.equal(f.input.sample().run, true);
  f.pointer(f.pad, 'pointercancel', 1, 50, -5);
  assert.equal(f.input.sample().forward, 0);
  assert.equal(f.input.sample().run, false);
  f.input.dispose();
});
