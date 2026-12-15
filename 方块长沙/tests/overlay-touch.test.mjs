import test from 'node:test';
import assert from 'node:assert/strict';
import { createOverlayManager, LAYER_PRIORITIES, resolvePhoneLayoutMode } from '../src/overlay-manager.mjs';
import { bindTouchControls, computeSafeTouchLayout } from '../src/touch-controls.mjs';

function overlayFixture() {
  const win = new EventTarget();
  const doc = new EventTarget();
  const focused = [];
  function element(id, parent) {
    return {
      inert: false,
      isConnected: true,
      parent,
      contains(node) {
        for (; node; node = node.parent) if (node === this) return true;
        return false;
      },
      focus() { focused.push(id); },
    };
  }
  const world = element('world');
  const activity = element('activity');
  const phone = element('phone');
  const confirm = element('confirm');
  const elements = { world, activity, phone, confirm };
  doc.getElementById = id => elements[id];
  const manager = createOverlayManager({ window: win, document: doc, worldEl: world });
  function key(key, repeat = false) {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key, repeat });
    win.dispatchEvent(event);
    return event.defaultPrevented;
  }
  return { win, doc, manager, key, element, elements, focused };
}

test('Escape closes confirm, modal, activity and world in priority order', () => {
  const { manager, key, elements, element, focused } = overlayFixture();
  assert.deepEqual(LAYER_PRIORITIES, { world: 0, activity: 10, modal: 20, confirm: 30 });
  const closed = [];
  const phoneTrigger = element('phone-trigger', elements.world);
  const confirmTrigger = element('confirm-trigger', elements.phone);
  for (const [id, layer, restoreFocusEl] of [
    ['phone', 'modal', phoneTrigger], ['confirm', 'confirm', confirmTrigger],
    ['world', 'world'], ['activity', 'activity'],
  ]) {
    assert.equal(manager.open(id, { layer, restoreFocusEl, onClose: () => closed.push(id) }), true);
  }
  assert.equal(manager.open('phone', { layer: 'modal' }), false);
  assert.equal(manager.isWorldInputBlocked(), true);
  assert.equal(elements.world.inert, true);
  assert.equal(elements.activity.inert, true);
  assert.equal(elements.phone.inert, true);
  assert.equal(elements.confirm.inert, false);
  assert.equal(key('Escape', true), true);
  assert.deepEqual(closed, []);

  assert.equal(key('Escape'), true);
  assert.deepEqual(focused, ['confirm-trigger']);
  assert.equal(elements.phone.inert, false);
  assert.equal(elements.world.inert, true);
  assert.equal(manager.isWorldInputBlocked(), true);
  assert.equal(key('Escape'), true);
  assert.deepEqual(focused, ['confirm-trigger', 'phone-trigger']);
  assert.equal(elements.world.inert, false);
  assert.equal(elements.activity.inert, false);
  assert.equal(manager.isWorldInputBlocked(), false);
  assert.equal(key('Escape'), true);
  assert.equal(key('Escape'), true);
  assert.equal(key('Escape'), false);
  assert.deepEqual(closed, ['confirm', 'phone', 'activity', 'world']);
});

test('system Back closes the latest equal-priority panel and direct close preserves the active blocker', () => {
  const { win, manager, elements, element, key, focused } = overlayFixture();
  const closed = [];
  const phoneTrigger = element('phone-trigger', elements.world);
  const confirmTrigger = element('confirm-trigger', elements.phone);
  manager.open('phone', { layer: 'modal', restoreFocusEl: phoneTrigger, onClose: () => closed.push('phone') });
  manager.open('counter', { layer: 'modal', onClose: () => closed.push('counter') });
  win.dispatchEvent(new Event('popstate'));
  assert.deepEqual(closed, ['counter']);
  manager.open('confirm', { layer: 'confirm', restoreFocusEl: confirmTrigger, onClose: () => closed.push('confirm') });
  assert.equal(manager.close('phone'), true);
  assert.equal(manager.close('phone'), false);
  assert.deepEqual(focused, []);
  assert.equal(elements.world.inert, true);
  assert.equal(key('BrowserBack'), true);
  assert.deepEqual(closed, ['counter', 'phone', 'confirm']);
  assert.deepEqual(focused, ['phone-trigger']);
  assert.equal(elements.world.inert, false);
});

test('input resets on modal transitions and all interruptions, with removal and disposal', () => {
  const { win, doc, manager, elements } = overlayFixture();
  const reasons = [];
  const held = { joystick: true, throttle: true, brake: true, fishingPull: true };
  const unbind = manager.registerInputReset(reason => {
    reasons.push(reason);
    for (const input of Object.keys(held)) held[input] = false;
  });
  elements.world.inert = true;
  manager.open('world', { layer: 'world' });
  manager.open('activity', { layer: 'activity' });
  manager.open('phone', { layer: 'modal' });
  manager.open('confirm', { layer: 'confirm' });
  manager.closeTop();
  manager.closeTop();
  manager.close('activity');
  manager.resetAllInputs('external-scene-switch');
  win.dispatchEvent(new Event('blur'));
  doc.hidden = false;
  doc.dispatchEvent(new Event('visibilitychange'));
  doc.hidden = true;
  doc.dispatchEvent(new Event('visibilitychange'));
  win.dispatchEvent(new Event('orientationchange'));
  assert.deepEqual(reasons, [
    'activity-change', 'overlay-open', 'overlay-open', 'overlay-close', 'overlay-close',
    'activity-change', 'external-scene-switch', 'blur', 'hidden', 'orientationchange',
  ]);
  assert.deepEqual(Object.values(held), [false, false, false, false]);
  assert.equal(elements.world.inert, true);
  unbind();
  win.dispatchEvent(new Event('blur'));
  assert.equal(reasons.length, 10);
  elements.world.inert = false;
  manager.open('phone', { layer: 'modal' });
  manager.dispose();
  assert.equal(elements.world.inert, false);
  assert.equal(manager.isWorldInputBlocked(), false);
  assert.equal(manager.closeTop(), false);
});

test('a failing reset callback still allows the other input owners to clear', () => {
  const manager = createOverlayManager();
  let reset = false;
  manager.registerInputReset(() => { throw new Error('broken callback'); });
  manager.registerInputReset(() => { reset = true; });
  assert.throws(() => manager.resetAllInputs('blur'), AggregateError);
  assert.equal(reset, true);
});

test('Fold Pro requires both dimensions at the split threshold', () => {
  for (const [width, height, expected] of [
    [720, 480, 'split'], [719, 480, 'tabs'], [720, 479, 'tabs'], [844, 390, 'tabs'],
    [390, 844, 'tabs'], [1366, 768, 'split'],
  ]) assert.equal(resolvePhoneLayoutMode({ width, height }), expected, `${width}×${height}`);
});

function touchFixture() {
  const win = new EventTarget();
  win.matchMedia = () => new EventTarget();
  const doc = { defaultView: win, body: { toggleAttribute() {}, removeAttribute() {} } };
  const knob = { style: {} };
  function zone() {
    const captures = new Set();
    return Object.assign(new EventTarget(), {
      ownerDocument: doc, clientWidth: 112, captures,
      setPointerCapture: id => captures.add(id),
      hasPointerCapture: id => captures.has(id),
      releasePointerCapture: id => captures.delete(id),
    });
  }
  const pad = zone();
  const canvas = zone();
  pad.querySelector = () => knob;
  const look = [];
  let context = () => ({ movement: true, look: true });
  const controls = bindTouchControls({
    canvas, pad, listen: (target, ...args) => target.addEventListener(...args),
    getContext: () => context(), onLook: (...delta) => look.push(delta),
  });
  function pointer(target, type, pointerId, clientX = 60, clientY = 60) {
    target.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), {
      pointerType: 'touch', pointerId, clientX, clientY,
    }));
  }
  return { controls, pad, canvas, knob, look, pointer, setContext: fn => { context = fn; } };
}

for (const interruption of ['pointercancel', 'lostpointercapture', 'reset']) {
  test(`${interruption} drops both captures and requires fresh presses`, () => {
    const { controls, pad, canvas, knob, look, pointer } = touchFixture();
    pointer(pad, 'pointerdown', 1);
    pointer(canvas, 'pointerdown', 1);
    assert.equal(canvas.captures.size, 0);
    pointer(canvas, 'pointerdown', 2);
    pointer(pad, 'pointermove', 1, 60, 15);
    pointer(canvas, 'pointermove', 2, 90);
    assert.equal(controls.vector.forward, 1);
    assert.equal(look.length, 1);

    if (interruption === 'reset') controls.reset();
    else {
      const [target, id] = interruption === 'lostpointercapture' ? [canvas, 2] : [pad, 1];
      if (interruption === 'lostpointercapture') target.captures.delete(id);
      pointer(target, interruption, id);
    }
    assert.deepEqual(controls.vector, { forward: 0, right: 0 });
    assert.equal(knob.style.transform, '');
    assert.equal(pad.captures.size + canvas.captures.size, 0);
    pointer(pad, 'pointermove', 1, 60, 10);
    pointer(canvas, 'pointermove', 2, 100);
    assert.equal(controls.vector.forward, 0);
    assert.equal(look.length, 1);
    pointer(canvas, 'pointerdown', 1);
    pointer(pad, 'pointerdown', 1);
    assert.deepEqual([...canvas.captures], [1]);
    assert.equal(pad.captures.size, 0);
    controls.dispose();
  });
}

test('context changes during a move can reset the pointer without replaying that move', () => {
  const { controls, pad, canvas, look, pointer, setContext } = touchFixture();
  pointer(pad, 'pointerdown', 1);
  pointer(canvas, 'pointerdown', 2);
  setContext(() => {
    controls.reset();
    return { movement: true, look: true };
  });
  pointer(pad, 'pointermove', 1, 60, 10);
  pointer(canvas, 'pointermove', 2, 100);
  assert.equal(controls.vector.forward, 0);
  assert.equal(look.length, 0);
  assert.equal(pad.captures.size + canvas.captures.size, 0);
});

test('opening a modal resets held touch inputs and closing it requires a new press', () => {
  const { manager } = overlayFixture();
  const { controls, pad, canvas, look, pointer, setContext } = touchFixture();
  manager.registerInputReset(controls.reset);
  setContext(() => {
    const enabled = !manager.isWorldInputBlocked();
    return { movement: enabled, look: enabled };
  });
  pointer(pad, 'pointerdown', 1);
  pointer(pad, 'pointermove', 1, 60, 10);
  pointer(canvas, 'pointerdown', 2);
  assert.equal(controls.vector.forward, 1);
  manager.open('phone', { layer: 'modal' });
  pointer(pad, 'pointerdown', 3);
  pointer(canvas, 'pointerdown', 4);
  assert.equal(pad.captures.size + canvas.captures.size, 0);
  manager.closeTop();
  pointer(pad, 'pointermove', 1, 60, 10);
  pointer(canvas, 'pointermove', 2, 80);
  assert.equal(controls.vector.forward, 0);
  assert.equal(look.length, 0);
  pointer(pad, 'pointerdown', 1);
  pointer(pad, 'pointermove', 1, 60, 10);
  assert.equal(controls.vector.forward, 1);
  controls.dispose();
  manager.dispose();
});

function overlapArea(a, b) {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return Math.max(0, width) * Math.max(0, height);
}

for (const [width, height] of [[390, 844], [844, 390], [320, 568], [1366, 768]]) {
  for (const mode of ['walk', 'driving', 'passenger', 'fishing']) {
    test(`${width}×${height} ${mode} controls fit without overlap or undersized buttons`, () => {
      for (const safeInsets of [{}, { top: 22, right: 32, bottom: 25, left: 26 }]) {
        const layout = computeSafeTouchLayout({ width, height, mode, safeInsets });
        const { topBar, joystick, primary, secondary, fishingMeter, fishingPull } = layout;
        const visible = Object.entries(layout).filter(([, rect]) => rect);
        const landscape = width > height;
        assert.equal(topBar.height, landscape ? 40 : 48);

        for (const [index, [name, rect]] of visible.entries()) {
          assert.ok(rect.width > 0 && rect.height > 0, name);
          assert.ok(rect.x >= (safeInsets.left ?? 0) + 8, name);
          assert.ok(rect.y >= (safeInsets.top ?? 0) + 8, name);
          assert.ok(rect.x + rect.width <= width - (safeInsets.right ?? 0) - 8, name);
          assert.ok(rect.y + rect.height <= height - (safeInsets.bottom ?? 0) - 8, name);
          if (name !== 'topBar') assert.ok(rect.y >= height - (safeInsets.bottom ?? 0) - 8 - 152, name);
          for (const [other, otherRect] of visible.slice(index + 1)) {
            assert.equal(overlapArea(rect, otherRect), 0, `${name} overlaps ${other}`);
          }
        }

        if (mode === 'fishing') {
          assert.equal(joystick, null);
          assert.equal(primary, null);
          assert.equal(secondary, null);
          assert.ok(fishingPull.height >= 80);
          assert.ok(fishingMeter.y + fishingMeter.height + 8 <= fishingPull.y);
          assert.equal(fishingPull.x + fishingPull.width / 2,
            (width + (safeInsets.left ?? 0) - (safeInsets.right ?? 0)) / 2);
        } else {
          assert.equal(fishingPull, null);
          assert.equal(fishingMeter, null);
          assert.equal(primary.width, landscape ? 48 : 64);
          assert.equal(primary.height, primary.width);
          if (mode === 'passenger') {
            assert.equal(joystick, null);
            assert.equal(secondary, null);
          } else {
            assert.equal(joystick.width, landscape ? 96 : 112);
            assert.equal(joystick.height, joystick.width);
            assert.ok(secondary.width >= 48 && secondary.height >= 48);
            assert.ok(primary.x + primary.width + 8 <= secondary.x);
            if (!landscape) {
              const safeWidth = width - (safeInsets.left ?? 0) - (safeInsets.right ?? 0) - 16;
              assert.equal(secondary.x + secondary.width - primary.x, Math.min(136, safeWidth - 112 - 8));
            }
          }
        }
      }
    });
  }
}
