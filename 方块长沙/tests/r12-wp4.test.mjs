import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { bindGameInput, isDirectionTakeoverCode, isSprintKeyCode } from '../src/game-input.mjs';
import { createPlaySession } from '../src/play-session.mjs';
import { fixture as creatorFixture } from './app-character-creator.test.mjs';

function inputFixture({ mode = 'walk', vehicleKind = null } = {}) {
  let clock = 0;
  let manualMoves = 0;
  const takeovers = [];
  let touchStops = 0;
  const win = new EventTarget();
  const doc = new EventTarget();
  const coarse = new EventTarget();
  const bodyAttrs = new Set(['data-touch']);
  win.performance = { now: () => clock };
  win.matchMedia = () => coarse;
  doc.defaultView = win;
  doc.body = {
    toggleAttribute(name, on) { if (on) bodyAttrs.add(name); else bodyAttrs.delete(name); },
    removeAttribute(name) { bodyAttrs.delete(name); },
    hasAttribute(name) { return bodyAttrs.has(name); },
  };
  function makeControl(id) {
    const capture = new Set();
    const attrs = new Map();
    return Object.assign(new EventTarget(), {
      id,
      ownerDocument: doc,
      style: {},
      clientWidth: 100,
      capture,
      attrs,
      querySelector: () => ({ style: {} }),
      setPointerCapture: pid => capture.add(pid),
      hasPointerCapture: pid => capture.has(pid),
      releasePointerCapture: pid => capture.delete(pid),
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: k => attrs.get(k) ?? null,
    });
  }
  const canvas = makeControl('world');
  const pad = makeControl('touch-move');
  const sprint = makeControl('touch-sprint');
  const jump = makeControl('touch-jump');
  const brake = makeControl('touch-brake');
  const wheelie = makeControl('touch-wheelie');
  doc.activeElement = canvas;
  doc.getElementById = id => ({
    'touch-sprint': sprint,
    'touch-jump': jump,
    'touch-brake': brake,
    'touch-wheelie': wheelie,
  })[id] ?? null;

  const session = createPlaySession();
  session.start();
  const mobility = { mode, vehicleKind };
  let activeModal = null;
  const input = bindGameInput({
    canvas,
    movePad: pad,
    getContext: () => ({ ...session.snapshot(), mobility }),
    getModal: () => activeModal,
    onAction() {},
    onManualMove() { manualMoves += 1; },
    onDirectionTakeover(detail) { takeovers.push(detail); },
    onTouchStop() { touchStops += 1; },
  });
  session.subscribe(input.clear);

  function key(type, code, at, extra = {}) {
    clock = at;
    const ev = Object.assign(new Event(type, { cancelable: true }), { code, ...extra });
    Object.defineProperty(ev, 'timeStamp', { value: at });
    win.dispatchEvent(ev);
  }
  function pointer(target, type, pointerId, at, clientX = 50, clientY = 50, extra = {}) {
    clock = at;
    const ev = Object.assign(new Event(type, { cancelable: true }), {
      pointerType: 'touch',
      pointerId,
      clientX,
      clientY,
      ...extra,
    });
    Object.defineProperty(ev, 'timeStamp', { value: at });
    target.dispatchEvent(ev);
  }
  return {
    win, doc, canvas, pad, sprint, jump, brake, wheelie, session, mobility, input,
    setModal(m) { activeModal = m; },
    get manualMoves() { return manualMoves; },
    get touchStops() { return touchStops; },
    takeovers,
    key,
    pointer,
    frame(start, end) { clock = end; return input.consumeFrame(start, end); },
  };
}

test('R12 WP4: Shift hold accelerates without triggering direction takeover; WASD/Arrow triggers takeover', t => {
  const f = inputFixture();
  t.after(() => f.input.dispose());

  assert.equal(isDirectionTakeoverCode('KeyW'), true);
  assert.equal(isDirectionTakeoverCode('ArrowLeft'), true);
  assert.equal(isDirectionTakeoverCode('ShiftLeft'), false);
  assert.equal(isSprintKeyCode('ShiftLeft'), true);
  assert.equal(isSprintKeyCode('touch-sprint'), true);

  // Holding Shift during auto-walk keeps auto-walk alive (no direction takeover)
  f.key('keydown', 'ShiftLeft', 10);
  assert.equal(f.manualMoves, 0);
  assert.equal(f.takeovers.length, 0);
  assert.equal(f.input.sample().run, true);
  assert.equal(f.input.sample().forward, 0);

  // Space jump while walking also does not trigger direction takeover
  f.key('keydown', 'Space', 15);
  assert.equal(f.manualMoves, 0);
  assert.equal(f.input.sample().jump, true);
  f.key('keyup', 'Space', 20);
  assert.equal(f.input.sample().jump, false);

  // Pressing W triggers direction takeover once
  f.key('keydown', 'KeyW', 25);
  assert.equal(f.manualMoves, 1);
  assert.equal(f.takeovers.length, 1);
  assert.equal(f.takeovers[0].code, 'KeyW');
  assert.equal(f.input.sample().forward, 1);
  assert.equal(f.input.sample().run, true);

  // Releasing Shift clears run while forward stays held
  f.key('keyup', 'ShiftLeft', 35);
  assert.equal(f.input.sample().run, false);
  assert.equal(f.input.sample().forward, 1);
});

test('R12 WP4: Multi-finger joystick + touch-sprint + touch-jump work simultaneously and cancel independently', t => {
  const f = inputFixture();
  t.after(() => f.input.dispose());

  // Finger 1: move joystick forward
  f.pointer(f.pad, 'pointerdown', 1, 0, 50, 50);
  f.pointer(f.pad, 'pointermove', 1, 5, 50, 10);
  assert.equal(f.manualMoves, 1);

  // Finger 2: hold sprint button (no extra direction takeover)
  f.pointer(f.sprint, 'pointerdown', 2, 10);
  assert.equal(f.manualMoves, 1);
  assert.equal(f.sprint.getAttribute('aria-pressed'), 'true');

  // Finger 3: tap jump button
  f.pointer(f.jump, 'pointerdown', 3, 15);
  assert.equal(f.jump.getAttribute('aria-pressed'), 'true');
  const mid = f.input.sample();
  assert.equal(mid.analog, true);
  assert.equal(mid.forward, 1);
  assert.equal(mid.run, true);
  assert.equal(mid.jump, true);

  // Release jump finger 3 -> jump clears, joystick + sprint stay active
  f.pointer(f.jump, 'pointerup', 3, 25);
  const frame = f.frame(0, 30);
  assert.ok(frame.some(({ input }) => input.jump && input.run && input.forward === 1));
  assert.equal(f.jump.getAttribute('aria-pressed'), 'false');
  assert.equal(f.input.sample().jump, false);
  assert.equal(f.input.sample().run, true);
  assert.equal(f.input.sample().forward, 1);

  // Cancel sprint finger 2 -> only sprint clears; joystick keeps moving
  f.pointer(f.sprint, 'pointercancel', 2, 35);
  assert.equal(f.sprint.getAttribute('aria-pressed'), 'false');
  assert.equal(f.sprint.capture.size, 0);
  assert.equal(f.input.sample().run, false);
  assert.equal(f.input.sample().forward, 1);

  // Blur clears all held fingers and captures with zero sticky keys
  f.pointer(f.sprint, 'pointerdown', 5, 55);
  f.win.dispatchEvent(new Event('blur'));
  const cleared = f.input.sample();
  assert.equal(cleared.forward, 0);
  assert.equal(cleared.run, false);
  assert.equal(cleared.jump, false);
  assert.equal(f.pad.capture.size, 0);
  assert.equal(f.sprint.capture.size, 0);
  assert.equal(f.sprint.getAttribute('aria-pressed'), 'false');
});

test('R12 WP4: Modal open and scooter mode respect touch-sprint and touch-jump guards', t => {
  const f = inputFixture({ mode: 'ride', vehicleKind: 'scooter' });
  t.after(() => f.input.dispose());

  // On scooter: touch-jump is suppressed, touch-sprint still runs
  f.pointer(f.jump, 'pointerdown', 1, 5);
  f.pointer(f.sprint, 'pointerdown', 2, 10);
  assert.equal(f.input.sample().jump, false);
  assert.equal(f.input.sample().run, true);

  // Opening a modal clears held touch-sprint cleanly
  f.setModal({ id: 'smartphone-shell', contains: () => false });
  assert.equal(f.input.sample().run, false);
  assert.equal(f.sprint.capture.size, 0);
  assert.equal(f.sprint.getAttribute('aria-pressed'), 'false');
});

test('R12 WP4: Character creator rejects empty & whitespace-only nicknames with inline a11y error and wraps all 16 hairstyles', () => {
  const ui = creatorFixture();
  const { $, calls } = ui;
  ui.controller.open({ enter: true });

  // Verify 16 hairstyles (0..15) exist inside a wrapping grid group and the 16th is selectable
  $('character-tab-hair').onclick();
  const lastHair = $('character-hairStyle-15');
  assert.ok(lastHair, '16th hairstyle button must exist');
  assert.equal(lastHair.parentElement.attrs.get('data-card-field'), 'hairStyle');
  assert.match(lastHair.parentElement.className, /workshop-cards-grid/);
  lastHair.onclick();
  assert.equal(lastHair.attrs.get('aria-pressed'), 'true');

  // Advance to resident card and test empty + whitespace-only nickname submission
  $('character-next').onclick();
  const nickname = $('character-nickname');
  const status = $('character-nickname-status');
  const submit = () => $('character-resident').onsubmit({ preventDefault() {} });

  // Empty nickname
  nickname.value = '';
  submit();
  assert.equal(status.textContent, '请先给自己起个名字');
  assert.equal(status.attrs.get('role'), 'alert');
  assert.equal(status.attrs.get('data-visible'), 'true');
  assert.equal(nickname.attrs.get('aria-invalid'), 'true');
  assert.equal(nickname.attrs.get('aria-errormessage'), 'character-nickname-status');
  assert.equal(ui.focus, nickname);
  assert.equal(calls.filter(c => c[0] === 'confirm').length, 0);

  // Whitespace-only nickname
  nickname.value = '   \t  ';
  nickname.events.get('input')?.();
  submit();
  assert.equal(status.textContent, '请先给自己起个名字');
  assert.equal(nickname.attrs.get('aria-invalid'), 'true');
  assert.equal(calls.filter(c => c[0] === 'confirm').length, 0);

  // Re-running locale keeps inline error visible after touch
  ui.controller.locale();
  assert.equal(status.textContent, '请先给自己起个名字');

  // Valid nickname clears error and confirms with 16th hairstyle preserved
  nickname.value = '橘洲漫步';
  nickname.events.get('input')?.();
  assert.equal(status.textContent, '');
  assert.equal(nickname.attrs.get('aria-invalid'), 'false');
  submit();
  assert.equal(calls.filter(c => c[0] === 'confirm').length, 1);
  assert.equal(ui.confirmed.hairStyle, 15);
  assert.equal(ui.confirmed.nickname, '橘洲漫步');
});

test('R12 WP4: index.html and styles.css satisfy dual-viewport, anti-clip, sticky header, and focus-visible contracts', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');

  // HTML structure contracts
  assert.match(html, /id="touch-sprint"[^>]*aria-pressed="false"/);
  assert.match(html, /id="touch-jump"[^>]*aria-pressed="false"/);
  assert.match(html, /id="route-card"[\s\S]*class="route-card-header"[\s\S]*id="route-distance"[^>]*tabindex="0"[\s\S]*class="route-card-actions"/);
  assert.match(html, /id="settings-panel"[^>]*><header class="settings-panel-header">[\s\S]*id="settings-title"[\s\S]*data-close="settings-panel"/);

  // CSS layout & visual contracts
  assert.match(css, /#welcome\[data-scene-ready="true"\]\s+\.home-backdrop-still\s*\{\s*opacity:0;/);
  assert.match(css, /\[data-touch\]\s+#route-card\s*\{[^}]*var\(--safe-joystick-size/);
  assert.match(css, /\[data-touch\]:has\(#street-life-bar:not\(\[hidden\]\)\)\s+#route-card/);
  assert.match(css, /#map-panel:not\(\[hidden\]\)\s*\{[^}]*display:\s*grid;[^}]*grid-template-rows:\s*auto\s+minmax\(0,\s*1fr\)\s+auto/);
  assert.match(css, /#poi-detail\s+\.quick-travel-status\s*\{[^}]*position:\s*sticky/);
  assert.match(css, /#smartphone-shell\s+\.phone-screen\s*\{[^}]*grid-template-rows:\s*auto\s+minmax\(0,\s*1fr\)\s+auto/);
  assert.match(css, /#settings-panel\s+\.settings-panel-header\s*\{[^}]*position:\s*sticky;[^}]*top:\s*0/);
  assert.match(css, /#character-editor\s+#character-panel-hair\s+\.workshop-cards[\s\S]*?display:\s*grid;[\s\S]*?mask-image:\s*none/);
  assert.match(css, /#character-editor\s+#character-confirm\s*\{[^}]*color:\s*#fffaf2/);
  assert.match(css, /#phone-app-title:focus[\s\S]*?outline:\s*none/);
  assert.match(css, /#phone-app-content\s+#delivery-offers\s+button\.delivery-offer-card:focus-visible\s*\{[^}]*outline:\s*2px\s+solid/);
});

test('WP-U2: joystick outer-ring auto-sprint coexists with touch-jump and hides #touch-sprint on touch devices', async t => {
  const f = inputFixture();
  t.after(() => f.input.dispose());

  // Outer-ring joystick push (dy = -50 > 44.16) triggers run without touching #touch-sprint
  f.pointer(f.pad, 'pointerdown', 1, 0, 50, 50);
  f.pointer(f.pad, 'pointermove', 1, 5, 50, 0);
  f.pointer(f.jump, 'pointerdown', 2, 10);
  const mid = f.input.sample();
  assert.equal(mid.analog, true);
  assert.equal(mid.forward, 1);
  assert.equal(mid.run, true);
  assert.equal(mid.jump, true);

  f.pointer(f.jump, 'pointerup', 2, 20);
  f.pointer(f.pad, 'pointerup', 1, 25, 50, 0);
  const end = f.input.sample();
  assert.equal(end.forward, 0);
  assert.equal(end.run, false);
  assert.equal(end.jump, false);

  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(css, /\[data-touch\]\s+#touch-sprint\s*\{\s*display:\s*none\s*!important;\s*\}/);
});
