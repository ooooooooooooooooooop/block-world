import test from 'node:test';
import assert from 'node:assert/strict';

import {
  G4_ART_PROFILES,
  G4_QUALITY_TIERS,
  G4_TILT_SHIFT_BOUNDS,
  G4_TILT_SHIFT_MODES,
  G4_TILT_SHIFT_MODE_LABELS,
  G4_TOGGLE_SPECS,
  clampTiltShift,
  clampTiltShiftMode,
  clampTiltShiftParam,
  createG4CinemaHud,
  formatBytesAsMiB,
} from '../src/g4-cinema-hud.mjs';

function createMockDom() {
  class MockElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.style = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
      this.textContent = '';
      this.hidden = false;
      this.type = '';
      this.value = '';
      this.checked = false;
      this.min = '';
      this.max = '';
      this.step = '';
    }

    setAttribute(name, value) {
      this.attributes.set(name, String(value));
    }

    getAttribute(name) {
      return this.attributes.get(name) ?? null;
    }

    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    }

    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx === -1) {
        throw new Error('Node not found');
      }
      this.children.splice(idx, 1);
      child.parentNode = null;
      return child;
    }

    addEventListener(type, handler) {
      if (!this.listeners.has(type)) {
        this.listeners.set(type, new Set());
      }
      this.listeners.get(type).add(handler);
    }

    removeEventListener(type, handler) {
      this.listeners.get(type)?.delete(handler);
    }

    dispatchEvent(event) {
      const handlers = this.listeners.get(event.type);
      if (!handlers) return;
      for (const handler of [...handlers]) {
        handler(event);
      }
    }
  }

  const keyListeners = new Map();
  const keyTarget = {
    addEventListener(type, handler) {
      if (!keyListeners.has(type)) {
        keyListeners.set(type, new Set());
      }
      keyListeners.get(type).add(handler);
    },
    removeEventListener(type, handler) {
      keyListeners.get(type)?.delete(handler);
    },
    dispatchEvent(event) {
      const handlers = keyListeners.get(event.type);
      if (!handlers) return;
      for (const handler of [...handlers]) {
        handler(event);
      }
    },
    listenerCount(type) {
      return keyListeners.get(type)?.size ?? 0;
    },
  };

  const body = new MockElement('body');
  const document = {
    body,
    createElement(tag) {
      return new MockElement(tag);
    },
  };

  function findAll(root, predicate, out = []) {
    if (predicate(root)) out.push(root);
    for (const child of root.children) {
      findAll(child, predicate, out);
    }
    return out;
  }

  return { document, body, keyTarget, findAll };
}

test('G4 Cinema HUD defaults to hidden and degrades safely without DOM', () => {
  const visibilityEvents = [];
  const hud = createG4CinemaHud({
    onVisibilityChange: (visible) => visibilityEvents.push(visible),
  });

  assert.equal(hud.isVisible(), false);
  assert.equal(hud.getState().visible, false);

  // No-DOM mount/sync/toggle/dispose must not throw
  assert.equal(hud.mount(), null);
  const telemetry = hud.syncTelemetry({
    gpuFrameMs: 8.42,
    drawCalls: 512,
    allocatedBytes: { geometry: 64 * 1024 * 1024, texture: 128 * 1024 * 1024 },
    pointLightCount: 0,
  });
  assert.equal(telemetry.gpuFrameMs, 8.42);
  assert.equal(telemetry.drawCalls, 512);
  assert.equal(telemetry.allocatedBytes, 192 * 1024 * 1024);
  assert.equal(telemetry.pointLightCount, 0);

  assert.equal(hud.toggle(), true);
  assert.equal(hud.isVisible(), true);
  assert.equal(hud.hide(), false);
  assert.equal(hud.isVisible(), false);
  assert.equal(hud.show(), true);
  assert.equal(hud.isVisible(), true);
  assert.deepEqual(visibilityEvents, [true, false, true]);

  hud.dispose();
  hud.dispose();
  assert.equal(hud.isVisible(), false);
});

test('Art profile, quality tier, and G4 toggle callbacks fire accurately', () => {
  const profileChanges = [];
  const tierChanges = [];
  const toggleChanges = [];
  const allChanges = [];

  const hud = createG4CinemaHud({
    onArtProfileChange: (profile, state) => profileChanges.push([profile, state.artProfile]),
    onQualityTierChange: (tier, state) => tierChanges.push([tier, state.qualityTier]),
    onToggleChange: (key, enabled, state) => toggleChanges.push([key, enabled, state.toggles[key]]),
    onChange: (_state, change) => allChanges.push(change),
  });

  assert.deepEqual(G4_ART_PROFILES, ['route-b-2024', 'next-gen4-preview', 'legacy-gen1']);
  assert.deepEqual(G4_QUALITY_TIERS, ['ultra', 'high', 'medium', 'low']);
  assert.equal(G4_TOGGLE_SPECS.length, 6);

  hud.setArtProfile('route-b-2024');
  hud.setArtProfile('legacy-gen1');
  hud.setArtProfile('legacy-gen1'); // duplicate should not re-fire
  assert.deepEqual(profileChanges, [
    ['route-b-2024', 'route-b-2024'],
    ['legacy-gen1', 'legacy-gen1'],
  ]);
  assert.throws(() => hud.setArtProfile('unknown-profile'), RangeError);

  hud.setQualityTier('ultra');
  hud.setQualityTier('low');
  assert.deepEqual(tierChanges, [
    ['ultra', 'ultra'],
    ['low', 'low'],
  ]);
  assert.throws(() => hud.setQualityTier('extreme'), RangeError);

  for (const spec of G4_TOGGLE_SPECS) {
    hud.setToggle(spec.key, false);
  }
  assert.equal(toggleChanges.length, 6);
  assert.deepEqual(
    toggleChanges.map(([key, enabled]) => [key, enabled]),
    G4_TOGGLE_SPECS.map((spec) => [spec.key, false]),
  );
  assert.throws(() => hud.setToggle('nonExistentToggle', true), RangeError);
  assert.equal(allChanges.length, 10);

  hud.dispose();
});

test('Tilt-shift slider values are clamped to bounds and emit callbacks', () => {
  const tiltChanges = [];
  const hud = createG4CinemaHud({
    onTiltShiftChange: (tiltShift) => tiltChanges.push(tiltShift),
  });

  assert.equal(clampTiltShiftParam('focusDistanceMeters', -100), G4_TILT_SHIFT_BOUNDS.focusDistanceMeters.min);
  assert.equal(clampTiltShiftParam('focusDistanceMeters', 9999), G4_TILT_SHIFT_BOUNDS.focusDistanceMeters.max);
  assert.equal(clampTiltShiftParam('apertureFStop', 0.1), G4_TILT_SHIFT_BOUNDS.apertureFStop.min);
  assert.equal(clampTiltShiftParam('apertureFStop', 64), G4_TILT_SHIFT_BOUNDS.apertureFStop.max);
  assert.equal(clampTiltShiftParam('tiltShiftBlurPx', -5), G4_TILT_SHIFT_BOUNDS.tiltShiftBlurPx.min);
  assert.equal(clampTiltShiftParam('tiltShiftBlurPx', 99), G4_TILT_SHIFT_BOUNDS.tiltShiftBlurPx.max);
  assert.equal(clampTiltShiftParam('apertureFStop', Number.NaN), G4_TILT_SHIFT_BOUNDS.apertureFStop.defaultValue);

  const clamped = clampTiltShift({
    focusDistanceMeters: 1,
    apertureFStop: 22,
    tiltShiftBlurPx: -3,
  });
  assert.deepEqual(clamped, {
    focusDistanceMeters: 5,
    apertureFStop: 16,
    tiltShiftBlurPx: 0,
    sharpenStrength: 0,
    tiltShiftMode: 'photo-only',
  });

  const updated = hud.setTiltShift({
    focusDistanceMeters: 1200,
    apertureFStop: 0.5,
    tiltShiftBlurPx: 15,
  });
  assert.deepEqual(updated, {
    focusDistanceMeters: 500,
    apertureFStop: 1.2,
    tiltShiftBlurPx: 12,
    sharpenStrength: 0,
    tiltShiftMode: 'photo-only',
  });
  assert.equal(tiltChanges.length, 1);
  assert.deepEqual(hud.getState().tiltShift, updated);

  hud.dispose();
});

test('Mock DOM mount, F8 hotkey toggle, telemetry display, and dispose listener cleanup', () => {
  const { document, body, keyTarget, findAll } = createMockDom();
  const profileChanges = [];
  const tiltChanges = [];

  const hud = createG4CinemaHud({
    document,
    keyTarget,
    onArtProfileChange: (p) => profileChanges.push(p),
    onTiltShiftChange: (t) => tiltChanges.push(t),
  });

  const root = hud.mount(body);
  assert.ok(root);
  assert.equal(body.children.length, 1);
  assert.equal(hud.isVisible(), false);
  assert.equal(root.hidden, true);
  assert.equal(root.style.display, 'none');
  assert.equal(keyTarget.listenerCount('keydown'), 1);

  // Non-F8 or modified keydown should not toggle
  keyTarget.dispatchEvent({ type: 'keydown', key: 'F7' });
  keyTarget.dispatchEvent({ type: 'keydown', key: 'F8', ctrlKey: true });
  assert.equal(hud.isVisible(), false);

  // F8 toggles visibility on and off
  let prevented = false;
  keyTarget.dispatchEvent({
    type: 'keydown',
    key: 'F8',
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
  assert.equal(hud.isVisible(), true);
  assert.equal(root.hidden, false);
  assert.equal(root.style.display, 'block');

  // Telemetry formatting in DOM
  hud.syncTelemetry({
    gpuFrameMs: 6.75,
    drawCalls: 420,
    allocatedBytes: {
      geometry: 50 * 1024 * 1024,
      texture: 150 * 1024 * 1024,
    },
    pointLightCount: 0,
  });
  assert.equal(formatBytesAsMiB(200 * 1024 * 1024), '200.0 MiB');
  const texts = findAll(root, () => true).map((n) => n.textContent);
  assert.ok(texts.includes('6.75 ms'));
  assert.ok(texts.includes('420'));
  assert.ok(texts.includes('PointLight: 0'));
  assert.ok(texts.some((t) => t.includes('200.0 MiB') && t.includes('geometry:50.0 MiB') && t.includes('texture:150.0 MiB')));

  // Simulate clicking an art profile button in DOM
  const routeBBtn = findAll(root, (n) => n.getAttribute('data-art-profile') === 'route-b-2024')[0];
  assert.ok(routeBBtn);
  routeBBtn.dispatchEvent({ type: 'click' });
  assert.deepEqual(profileChanges, ['route-b-2024']);

  // Simulate slider input exceeding max in DOM -> clamped
  const focusSlider = findAll(root, (n) => n.getAttribute('data-tilt-shift') === 'focusDistanceMeters')[0];
  assert.ok(focusSlider);
  focusSlider.value = '999';
  focusSlider.dispatchEvent({ type: 'input' });
  assert.equal(tiltChanges.at(-1).focusDistanceMeters, 500);

  // Dispose removes key listener, DOM listeners, and detaches root
  hud.dispose();
  assert.equal(keyTarget.listenerCount('keydown'), 0);
  assert.equal(body.children.length, 0);
  assert.equal(routeBBtn.listeners.get('click')?.size ?? 0, 0);
  assert.equal(focusSlider.listeners.get('input')?.size ?? 0, 0);

  // Post-dispose F8 does nothing
  keyTarget.dispatchEvent({ type: 'keydown', key: 'F8' });
  assert.equal(hud.isVisible(), false);
});

test('F8 panel exposes sharpen slider and three-way tilt-shift mode without changing hidden default', () => {
  const { document, body, keyTarget, findAll } = createMockDom();
  const tiltChanges = [];
  const changeTypes = [];

  const hud = createG4CinemaHud({
    document,
    keyTarget,
    initialTiltShift: { focusDistanceMeters: 90, sharpenStrength: 0.25, tiltShiftMode: 'always' },
    onTiltShiftChange: (t) => tiltChanges.push(t),
    onChange: (_state, change) => changeTypes.push(change.type),
  });

  assert.deepEqual(G4_TILT_SHIFT_MODES, ['photo-only', 'always', 'off']);
  assert.ok(G4_TILT_SHIFT_MODE_LABELS['photo-only']);
  assert.ok(G4_TILT_SHIFT_MODE_LABELS.always);
  assert.ok(G4_TILT_SHIFT_MODE_LABELS.off);
  assert.equal(G4_TILT_SHIFT_BOUNDS.sharpenStrength.defaultValue, 0);
  assert.equal(clampTiltShiftParam('sharpenStrength', -1), 0);
  assert.equal(clampTiltShiftParam('sharpenStrength', 9), 1);
  assert.equal(clampTiltShiftParam('sharpenStrength', Number.NaN), 0);
  assert.equal(clampTiltShift({ sharpenStrength: 0.426 }).sharpenStrength, 0.43);
  assert.equal(clampTiltShiftMode('always'), 'always');
  assert.equal(clampTiltShiftMode('bogus'), 'photo-only');

  const root = hud.mount(body);
  assert.ok(root);
  // Panel remains hidden by default
  assert.equal(hud.isVisible(), false);
  assert.equal(root.hidden, true);
  assert.equal(hud.getState().tiltShift.sharpenStrength, 0.25);
  assert.equal(hud.getState().tiltShift.tiltShiftMode, 'always');

  // Sharpen slider exists, is clamped, and fires callbacks
  const sharpenSlider = findAll(root, (n) => n.getAttribute('data-tilt-shift') === 'sharpenStrength')[0];
  assert.ok(sharpenSlider);
  assert.equal(sharpenSlider.type, 'range');
  sharpenSlider.value = '5';
  sharpenSlider.dispatchEvent({ type: 'input' });
  assert.equal(tiltChanges.at(-1).sharpenStrength, 1);
  assert.equal(hud.getState().tiltShift.sharpenStrength, 1);
  assert.deepEqual(hud.setTiltShift({ sharpenStrength: -0.5 }), {
    focusDistanceMeters: 90,
    apertureFStop: 4,
    tiltShiftBlurPx: 2.2,
    sharpenStrength: 0,
    tiltShiftMode: 'always',
  });

  // Three mode buttons exist with localized labels and switch mode
  const modeButtons = findAll(root, (n) => n.getAttribute('data-tilt-shift-mode'));
  assert.equal(modeButtons.length, 3);
  assert.deepEqual(modeButtons.map((b) => b.getAttribute('data-tilt-shift-mode')), G4_TILT_SHIFT_MODES);
  const offBtn = modeButtons.find((b) => b.getAttribute('data-tilt-shift-mode') === 'off');
  offBtn.dispatchEvent({ type: 'click' });
  assert.equal(tiltChanges.at(-1).tiltShiftMode, 'off');
  assert.equal(hud.getState().tiltShift.tiltShiftMode, 'off');
  assert.equal(offBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(hud.setTiltShift({ tiltShiftMode: 'never' }).tiltShiftMode, 'photo-only');
  assert.ok(changeTypes.includes('tiltShift'));

  // F8 still toggles the panel on (tilt-shift controls remain usable in the F8 panel)
  keyTarget.dispatchEvent({ type: 'keydown', key: 'F8', preventDefault() {} });
  assert.equal(hud.isVisible(), true);
  assert.equal(root.hidden, false);

  hud.dispose();
  assert.equal(body.children.length, 0);
});
