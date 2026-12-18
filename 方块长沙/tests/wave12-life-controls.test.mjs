import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_SFX_VOLUME,
  audioPreferences,
  createCityAudio,
  resolveSfxVolume,
} from '../src/city-audio.mjs';
import {
  ACTION_KEYS,
  LIFE_ACTION_KEYS,
  bindGameInput,
  focusModal,
  restoreModalFocus,
  trapModalTab,
} from '../src/game-input.mjs';
import {
  AUDIO_STORAGE_KEY,
  LIFE_PRIMARY_ENTRIES,
  OPTIONAL_VISITOR_TOOLS,
  bindAudioControls,
  organizeLifeControls,
  persistAudioPreferences,
  readSavedAudioPreferences,
  resolveHudViewportLayout,
  syncAudioControlElements,
  syncLifeToolbar,
} from '../src/game-hud.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function createMockAudioContext({ initialState = 'running', resumeError = null } = {}) {
  const context = new EventTarget();
  Object.assign(context, {
    sampleRate: 8000,
    currentTime: 1,
    state: initialState,
    destination: {},
    nodes: [],
  });
  function param() {
    return {
      value: 0,
      events: [],
      setTargetAtTime(value, time, fade) {
        this.value = value;
        this.events.push(['target', value, time, fade]);
      },
      setValueAtTime(value, time) {
        this.value = value;
        this.events.push(['set', value, time]);
      },
      linearRampToValueAtTime(value, time) {
        this.value = value;
        this.events.push(['ramp', value, time]);
      },
      exponentialRampToValueAtTime(value, time) {
        this.value = value;
        this.events.push(['exp', value, time]);
      },
      cancelScheduledValues() {
        this.events = [];
      },
    };
  }
  function node(kind, extra = {}) {
    const item = {
      kind,
      connections: [],
      connected: false,
      ...extra,
      connect(target) {
        this.connected = true;
        this.connections.push(target);
        return target;
      },
      disconnect(target) {
        this.connections = target ? this.connections.filter(t => t !== target) : [];
        this.connected = this.connections.length > 0;
      },
    };
    context.nodes.push(item);
    return item;
  }
  function source(kind, extra = {}) {
    return node(kind, {
      start(time = 0) {
        this.started = time;
      },
      stop(time = 0) {
        this.stopped = time;
      },
      finish() {
        this.onended?.();
      },
      ...extra,
    });
  }
  context.createGain = () => node('gain', { gain: param() });
  context.createBiquadFilter = () => node('filter', { frequency: param(), Q: param() });
  context.createBufferSource = () => source('buffer');
  context.createOscillator = () => source('oscillator', { frequency: param() });
  context.createStereoPanner = () => node('panner', { pan: param() });
  context.createBuffer = (channels, length) => {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { numberOfChannels: channels, length, getChannelData: i => data[i] };
  };
  context.setState = next => {
    context.state = next;
    context.dispatchEvent(new Event('statechange'));
  };
  context.resume = async () => {
    if (context._resumeError) throw context._resumeError;
    context.setState('running');
  };
  context._resumeError = resumeError;
  context.suspend = async () => context.setState('suspended');
  context.close = async () => context.setState('closed');
  return context;
}

function createFakeElement(tagName, { id = '', type = '', tabIndex = 0, hidden = false, disabled = false } = {}) {
  const attrs = new Map();
  if (id) attrs.set('id', id);
  const listeners = new Map();
  const children = [];
  const el = {
    tagName: tagName.toUpperCase(),
    id,
    type,
    tabIndex,
    hidden,
    disabled,
    value: '',
    textContent: '',
    dataset: {},
    style: {},
    isConnected: true,
    isContentEditable: false,
    parentNode: null,
    ownerDocument: null,
    children,
    setAttribute(k, v) {
      attrs.set(String(k), String(v));
    },
    getAttribute(k) {
      return attrs.has(String(k)) ? attrs.get(String(k)) : null;
    },
    addEventListener(eventName, fn, options) {
      const list = listeners.get(eventName) ?? [];
      list.push(fn);
      listeners.set(eventName, list);
      if (options?.signal) {
        options.signal.addEventListener('abort', () => {
          this.removeEventListener(eventName, fn);
        }, { once: true });
      }
    },
    removeEventListener(eventName, fn) {
      const list = listeners.get(eventName);
      if (!list) return;
      listeners.set(eventName, list.filter(item => item !== fn));
    },
    dispatchEvent(event) {
      if (!event.target) event.target = el;
      for (const fn of [...(listeners.get(event.type) ?? [])]) fn(event);
      return !event.defaultPrevented;
    },
    click() {
      this.dispatchEvent({ type: 'click', target: el, preventDefault() {} });
    },
    focus() {
      if (this.ownerDocument) this.ownerDocument.activeElement = el;
    },
    closest(selector) {
      if (selector.includes('[hidden]') && this.hidden) return this;
      return null;
    },
    matches(selector) {
      if (selector === ':disabled') return Boolean(this.disabled);
      if (selector.includes('button') && this.tagName === 'BUTTON') return true;
      if (selector.includes('input') && this.tagName === 'INPUT') return true;
      if (selector.includes('summary') && this.tagName === 'SUMMARY') return true;
      return false;
    },
    getClientRects() {
      return this.hidden ? [] : [{ width: 44, height: 44 }];
    },
    contains(target) {
      if (target === el) return true;
      return children.some(child => child.contains(target));
    },
    appendChild(child) {
      child.parentNode = el;
      child.ownerDocument = el.ownerDocument;
      children.push(child);
      return child;
    },
    querySelector(selector) {
      if (selector.includes('[data-close]')) {
        return children.find(child => child.getAttribute('data-close') !== null) ?? null;
      }
      return null;
    },
    querySelectorAll() {
      return [...children];
    },
    setPointerCapture() {},
    releasePointerCapture() {},
    hasPointerCapture() {
      return false;
    },
  };
  return el;
}

function createFakeDom(ids = []) {
  const byId = new Map();
  const winListeners = new Map();
  const docListeners = new Map();
  let clock = 100;

  const win = {
    performance: { now: () => clock },
    getComputedStyle: () => ({ visibility: 'visible' }),
    addEventListener(type, fn) {
      const list = winListeners.get(type) ?? [];
      list.push(fn);
      winListeners.set(type, list);
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type);
      if (list) winListeners.set(type, list.filter(item => item !== fn));
    },
    dispatchEvent(event) {
      for (const fn of [...(winListeners.get(event.type) ?? [])]) fn(event);
    },
  };

  const doc = {
    defaultView: win,
    hidden: false,
    body: null,
    documentElement: null,
    activeElement: null,
    pointerLockElement: null,
    exitPointerLock() {
      this.pointerLockElement = null;
    },
    getElementById(id) {
      return byId.get(id) ?? null;
    },
    addEventListener(type, fn) {
      const list = docListeners.get(type) ?? [];
      list.push(fn);
      docListeners.set(type, list);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type);
      if (list) docListeners.set(type, list.filter(item => item !== fn));
    },
    dispatchEvent(event) {
      for (const fn of [...(docListeners.get(event.type) ?? [])]) fn(event);
    },
    register(tagName, opts) {
      const el = createFakeElement(tagName, opts);
      el.ownerDocument = doc;
      if (opts?.id) byId.set(opts.id, el);
      return el;
    },
  };

  doc.body = doc.register('body');
  doc.documentElement = doc.register('html');
  doc.activeElement = doc.body;
  for (const id of ids) doc.register('button', { id });

  return {
    win,
    doc,
    advance(ms) {
      clock += ms;
    },
  };
}

function keyEvent(code, overrides = {}) {
  const event = {
    type: 'keydown',
    code,
    repeat: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    defaultPrevented: false,
    timeStamp: 120,
    target: null,
    preventDefault() {
      this.defaultPrevented = true;
    },
    ...overrides,
  };
  return event;
}

test('index.html exposes life shortcuts, HUD sound toggle, split sfx slider, and retains optional visitor tools', () => {
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');

  assert.match(html, /id="hud-sound-button"[^>]*role="switch"[^>]*aria-keyshortcuts="O"/);
  assert.match(html, /id="inventory-button"[^>]*aria-keyshortcuts="I"/);
  assert.match(html, /id="phone-toggle"[^>]*aria-keyshortcuts="U Tab"/);
  assert.match(html, /id="sfx-volume"[^>]*type="range"/);
  assert.match(html, /id="sfx-volume-value"/);
  assert.match(html, /U \/ I \/ O/);

  // Optional visitor tools remain intact inside secondary #tools-menu without deletion.
  const toolsMatch = html.match(/<details id="tools-menu"[\s\S]*?<\/details>/);
  assert.ok(toolsMatch, '#tools-menu must exist');
  for (const toolId of OPTIONAL_VISITOR_TOOLS) {
    assert.ok(toolsMatch[0].includes(`id="${toolId}"`), `secondary menu must retain #${toolId}`);
  }
  for (const legacyId of ['wallet-button', 'map-button', 'npc-photo', 'save-route-postcard', 'export-preview-postcard', 'export-album-postcard', 'album-export-batch']) {
    assert.ok(html.includes(`id="${legacyId}"`), `must retain legacy DOM id #${legacyId}`);
  }
  assert.match(html, /#toolbar\[data-hud-layout="narrow"\]/);
  assert.match(html, /#toolbar\[data-hud-layout="landscape"\]/);
  assert.match(html, /min-height:\s*44px/);
});

test('life shortcuts do not conflict with movement/existing keys, respect browser modifiers and typing inputs, and preserve modal focus', () => {
  assert.deepEqual(LIFE_ACTION_KEYS, { KeyU: 'phone', KeyI: 'inventory', KeyO: 'sound' });
  const reservedMovement = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'ShiftLeft', 'ShiftRight', 'KeyQ'];
  for (const code of reservedMovement) {
    assert.equal(Object.hasOwn(ACTION_KEYS, code), false, `${code} must remain movement-only`);
  }
  const existingActions = { Escape: 'back', KeyM: 'map', KeyV: 'view', KeyE: 'interact', KeyR: 'bike', KeyG: 'bell' };
  for (const [code, action] of Object.entries(existingActions)) {
    assert.equal(ACTION_KEYS[code], action);
  }

  const { win, doc } = createFakeDom();
  const canvas = doc.register('canvas', { id: 'world', tabIndex: 0 });
  const textInput = doc.register('input', { id: 'poi-search', type: 'text' });
  const rangeInput = doc.register('input', { id: 'sfx-volume', type: 'range' });
  const modal = doc.register('section', { id: 'inventory-panel', tabIndex: -1 });
  const closeBtn = doc.register('button', { id: 'close-inv' });
  closeBtn.setAttribute('data-close', 'inventory-panel');
  const itemBtn = doc.register('button', { id: 'inv-item' });
  modal.appendChild(closeBtn);
  modal.appendChild(itemBtn);

  const actions = [];
  let context = { started: true, mode: 'walk', panel: null, movement: true, look: true };
  let activeModal = null;

  const input = bindGameInput({
    canvas,
    getContext: () => context,
    getModal: () => activeModal,
    onAction: action => actions.push(action),
  });

  // 1. Desktop life shortcuts work during free play.
  for (const code of ['KeyU', 'KeyI', 'KeyO']) {
    const ev = keyEvent(code);
    win.dispatchEvent(ev);
    assert.equal(ev.defaultPrevented, true);
  }
  assert.deepEqual(actions, ['phone', 'inventory', 'sound']);
  actions.length = 0;

  // 2. Browser shortcuts with Ctrl/Meta/Alt are never intercepted.
  for (const mods of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
    for (const code of ['KeyR', 'KeyO', 'KeyI', 'KeyU', 'KeyF', 'KeyC', 'ArrowLeft']) {
      const ev = keyEvent(code, mods);
      win.dispatchEvent(ev);
      assert.equal(ev.defaultPrevented, false, `modifier shortcut ${code} must pass through`);
    }
  }
  assert.deepEqual(actions, []);

  // 3. Text input blocks all game shortcuts and movement, while range input still allows sound toggle.
  doc.activeElement = textInput;
  for (const code of ['KeyU', 'KeyI', 'KeyO', 'KeyW', 'KeyM']) {
    const ev = keyEvent(code, { target: textInput });
    win.dispatchEvent(ev);
    assert.equal(ev.defaultPrevented, false);
  }
  assert.deepEqual(actions, []);
  doc.activeElement = rangeInput;
  win.dispatchEvent(keyEvent('KeyO', { target: rangeInput }));
  assert.deepEqual(actions, ['sound']);
  actions.length = 0;

  // 4. Modal focus management, Tab trap, and panel toggle / sound toggle while modal is open.
  const triggerBtn = doc.register('button', { id: 'inventory-button' });
  doc.activeElement = triggerBtn;
  context = { started: true, mode: 'walk', panel: 'inventory-panel', movement: false, look: false };
  activeModal = modal;
  focusModal(modal, triggerBtn);
  assert.equal(doc.activeElement, closeBtn);

  // Shift+Tab wraps from first stop to last stop.
  const shiftTab = keyEvent('Tab', { shiftKey: true });
  trapModalTab(shiftTab, modal);
  assert.equal(shiftTab.defaultPrevented, true);
  assert.equal(doc.activeElement, itemBtn);

  // While inventory-panel is open, KeyI toggles it and KeyO toggles sound, but KeyC is blocked.
  win.dispatchEvent(keyEvent('KeyC'));
  win.dispatchEvent(keyEvent('KeyO'));
  win.dispatchEvent(keyEvent('KeyI'));
  assert.deepEqual(actions, ['sound', 'inventory']);
  actions.length = 0;

  // Smartphone modal allows KeyU toggle and KeyO sound toggle.
  const phoneModal = doc.register('dialog', { id: 'smartphone-shell' });
  context = { started: true, mode: 'walk', panel: null, movement: false, look: false };
  activeModal = phoneModal;
  win.dispatchEvent(keyEvent('KeyU'));
  win.dispatchEvent(keyEvent('KeyO'));
  win.dispatchEvent(keyEvent('KeyI'));
  assert.deepEqual(actions, ['phone', 'sound']);
  actions.length = 0;

  // Postcard lightbox blocks non-Escape shortcuts.
  const lightbox = doc.register('section', { id: 'postcard-lightbox' });
  activeModal = lightbox;
  win.dispatchEvent(keyEvent('KeyO'));
  win.dispatchEvent(keyEvent('KeyU'));
  assert.deepEqual(actions, []);
  win.dispatchEvent(keyEvent('Escape'));
  assert.deepEqual(actions, ['back']);

  // Closing modal restores focus back to trigger.
  activeModal = null;
  restoreModalFocus(triggerBtn, canvas);
  assert.equal(doc.activeElement, triggerBtn);

  input.dispose();
});

test('city-audio splits ambience and gameplay/UI sfx gain tracks cleanly without idle node leaks', async () => {
  // Backward compatibility: legacy prefs without sfxVolume keep exact 3-key shape.
  assert.deepEqual(audioPreferences({ enabled: true, volume: 0.4, musicVolume: 0 }), {
    enabled: true,
    volume: 0.4,
    musicVolume: 0,
  });
  assert.equal(resolveSfxVolume({ volume: 0.4 }), 0.4);
  assert.equal(resolveSfxVolume(null), DEFAULT_SFX_VOLUME);
  assert.deepEqual(audioPreferences({ enabled: true, volume: 0.2, sfxVolume: 1.5, musicVolume: 0.3 }), {
    enabled: true,
    volume: 0.2,
    musicVolume: 0.3,
    sfxVolume: 1,
  });

  const ctx = createMockAudioContext({ initialState: 'running' });
  const audio = createCityAudio({
    preferences: { enabled: true, volume: 0, sfxVolume: 0.8, musicVolume: 0 },
    contextFactory: () => ctx,
  });
  await audio.setActive(true);

  const baselineNodes = audio.evidence().graph.soundscape.nodes;
  assert.equal(audio.evidence().graph.master, 0, 'ambience bus stays silent when volume is 0');
  assert.equal(audio.evidence().sfxVolume, 0.8);

  // Gameplay & UI cues still play on independent sfx track when ambience is 0.
  assert.equal(audio.playFishingCue('cast', { eventId: 'w12-cast' }), true);
  assert.equal(audio.playStallCue('tofu-sizzle', { eventId: 'w12-sizzle' }), true);
  assert.equal(audio.ringBikeBell(), true);
  assert.equal(audio.playEventCue('ui-coin-in'), true);
  assert.equal(audio.evidence().graph.sfx, 0.8);

  // Live sfx slider change updates sfx bus gain while keeping ambience at 0.
  await audio.setSfxVolume(0.45);
  assert.equal(audio.evidence().graph.sfx, 0.45);
  assert.equal(audio.evidence().graph.master, 0);

  // Ending active sfx voices releases the lazy sfx bus back to baseline node count.
  for (const node of ctx.nodes) {
    if ((node.kind === 'buffer' || node.kind === 'oscillator') && typeof node.onended === 'function') {
      node.finish();
    }
  }
  assert.equal(audio.evidence().graph.soundscape.nodes, baselineNodes);

  // Conversely: ambience on (0.5), sfx muted (0) -> gameplay/UI cues stay silent while ambience event cues still work.
  await audio.setVolume(0.5);
  await audio.setSfxVolume(0);
  assert.equal(audio.evidence().graph.master, 0.5);
  assert.equal(audio.playFishingCue('bite', { eventId: 'w12-bite' }), false);
  assert.equal(audio.playStallCue('ladle-clink', { eventId: 'w12-clink' }), false);
  assert.equal(audio.ringBikeBell(), false);
  assert.equal(audio.playEventCue('ui-chip'), false);
  assert.equal(audio.playEventCue('vignette-teahouse-zipai'), true);

  await audio.dispose();
  assert.ok(ctx.nodes.every(n => !n.connected), 'dispose must disconnect every audio node');
});

test('HUD sound toggle syncs state, respects user gesture unlock, persists preferences, and degrades safely on audio errors', async () => {
  const { doc } = createFakeDom([
    'hud-sound-button',
    'sound-button',
    'sound-volume',
    'sound-volume-value',
    'sfx-volume',
    'sfx-volume-value',
    'music-volume',
    'music-volume-value',
    'sound-status',
  ]);
  const store = new Map();
  const storage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };

  // 1. Autoplay blocked -> user gesture click retries & unlocks cleanly.
  const ctx = createMockAudioContext({
    initialState: 'suspended',
    resumeError: new DOMException('User gesture required', 'NotAllowedError'),
  });
  const audio = createCityAudio({
    preferences: { enabled: false, volume: 0.35, sfxVolume: 0.65, musicVolume: 0.4 },
    contextFactory: () => ctx,
  });
  await audio.setActive(true);

  const controls = bindAudioControls({ doc, audio, storage });
  assert.equal(doc.getElementById('hud-sound-button').dataset.soundState, 'off');
  assert.equal(doc.getElementById('hud-sound-button').getAttribute('aria-checked'), 'false');

  // First click tries to enable, hits browser autoplay block -> degrades to 'blocked' without throwing.
  await controls.toggle({ gesture: true });
  assert.equal(audio.preferences().enabled, true);
  assert.equal(doc.getElementById('hud-sound-button').dataset.soundState, 'blocked');
  assert.equal(doc.getElementById('hud-sound-button').getAttribute('aria-checked'), 'true');

  // Second gesture click after browser allows playback unlocks and transitions to 'on'.
  ctx._resumeError = null;
  await controls.toggle({ gesture: true });
  assert.equal(doc.getElementById('hud-sound-button').dataset.soundState, 'on');
  assert.equal(audio.evidence().ambienceIssue, null);

  // Split volume sliders update audio and persist to storage (both programmatic and DOM input events).
  await controls.setVolume(0.25);
  doc.getElementById('sfx-volume').value = '90';
  doc.getElementById('sfx-volume').dispatchEvent({ type: 'input', target: doc.getElementById('sfx-volume') });
  await Promise.resolve();
  await controls.setMusicVolume(0.15);
  assert.equal(doc.getElementById('sound-volume').value, '25');
  assert.equal(doc.getElementById('sound-volume-value').textContent, '25%');
  assert.equal(doc.getElementById('sfx-volume').value, '90');
  assert.equal(doc.getElementById('sfx-volume-value').textContent, '90%');
  assert.equal(doc.getElementById('music-volume').value, '15');
  assert.equal(doc.getElementById('music-volume-value').textContent, '15%');

  const restoredPrefs = readSavedAudioPreferences(storage, AUDIO_STORAGE_KEY);
  assert.deepEqual(restoredPrefs, {
    enabled: true,
    volume: 0.25,
    sfxVolume: 0.9,
    musicVolume: 0.15,
  });

  // One-click / touch tap on #hud-sound-button mutes & restores cleanly.
  doc.getElementById('hud-sound-button').click();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(audio.preferences().enabled, false);
  assert.equal(doc.getElementById('hud-sound-button').dataset.soundState, 'off');
  doc.getElementById('hud-sound-button').click();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(audio.preferences().enabled, true);
  assert.equal(doc.getElementById('hud-sound-button').dataset.soundState, 'on');
  controls.dispose();
  await audio.dispose();

  // 2. Broken AudioContext & failing storage never throw uncaught errors.
  const brokenAudio = createCityAudio({
    preferences: { enabled: false, volume: 0.4, sfxVolume: 0.6, musicVolume: 0.2 },
    contextFactory: () => {
      throw new Error('WebAudio unavailable');
    },
  });
  await brokenAudio.setActive(true);
  let persistErrors = 0;
  const brokenStorage = {
    getItem() { throw new Error('Storage denied'); },
    setItem() { throw new Error('QuotaExceededError'); },
  };
  const brokenControls = bindAudioControls({
    doc,
    audio: brokenAudio,
    storage: brokenStorage,
    onPersistError: () => { persistErrors++; },
  });
  assert.equal(readSavedAudioPreferences(brokenStorage), null);
  await assert.doesNotReject(() => brokenControls.toggle({ gesture: true }));
  assert.equal(doc.getElementById('hud-sound-button').dataset.soundState, 'unavailable');
  assert.ok(persistErrors >= 1);
  assert.equal(persistAudioPreferences(brokenAudio, brokenStorage).ok, false);
  assert.equal(syncAudioControlElements(doc, null).state, 'off');
  brokenControls.dispose();
  await brokenAudio.dispose();
});

test('life toolbar organizes controls by usage frequency, held item, riding state, and narrow/landscape viewports', () => {
  const { doc } = createFakeDom(['toolbar', ...LIFE_PRIMARY_ENTRIES]);

  // Desktop walking with held drink: inventory & sound are primary, inventory shows held cue.
  const heldPlan = syncLifeToolbar(doc, {
    held: { kind: 'drink' },
    mobility: { mode: 'walk' },
    viewport: { width: 1280, height: 720, coarsePointer: false },
  });
  assert.equal(heldPlan.layout.mode, 'desktop');
  assert.equal(heldPlan.primaryOrder[0], 'inventory-button');
  assert.equal(heldPlan.primaryOrder[1], 'hud-sound-button');
  assert.equal(doc.getElementById('toolbar').dataset.hudLayout, 'desktop');
  assert.equal(doc.getElementById('toolbar').dataset.heldKind, 'drink');
  assert.equal(doc.getElementById('inventory-button').dataset.heldKind, 'drink');
  assert.match(doc.getElementById('inventory-button').getAttribute('aria-label'), /手持饮品/);
  assert.equal(doc.getElementById('hud-sound-button').dataset.lifePriority, 'primary');

  // Narrow portrait phone (390x844) while riding: bike, bell, sound, inventory stay primary & keep labels.
  const narrowRidePlan = syncLifeToolbar(doc, {
    held: null,
    mobility: { mode: 'ride', vehicleKind: 'scooter' },
    viewport: { width: 390, height: 844, coarsePointer: true },
  });
  assert.equal(narrowRidePlan.layout.mode, 'narrow');
  assert.equal(narrowRidePlan.layout.touchFriendly, true);
  assert.equal(narrowRidePlan.primaryOrder[0], 'bike-button');
  assert.equal(narrowRidePlan.primaryOrder[1], 'bell-button');
  assert.equal(narrowRidePlan.primaryOrder[2], 'hud-sound-button');
  assert.equal(doc.getElementById('toolbar').dataset.hudLayout, 'narrow');
  assert.equal(Object.hasOwn(doc.getElementById('toolbar').dataset, 'heldKind'), false);
  assert.equal(doc.getElementById('bike-button').dataset.lifeCompact, 'keep');
  assert.equal(doc.getElementById('hud-sound-button').dataset.lifeCompact, 'keep');
  assert.equal(doc.getElementById('help-button').dataset.lifeCompact, 'hide-label');

  // Short landscape phone (844x390): resolves 'landscape' compact mode while preserving sound reachability.
  const landscapeLayout = resolveHudViewportLayout({ width: 844, height: 390, coarsePointer: true });
  assert.equal(landscapeLayout.mode, 'landscape');
  assert.equal(landscapeLayout.compact, true);
  const landscapePlan = organizeLifeControls({ viewport: { width: 844, height: 390, coarsePointer: true } });
  assert.ok(landscapePlan.keepVisibleIds.includes('hud-sound-button'));
  assert.ok(landscapePlan.keepVisibleIds.includes('inventory-button'));
  assert.deepEqual(landscapePlan.secondaryTools, OPTIONAL_VISITOR_TOOLS);
});

test('audio preference helpers and controls degrade gracefully when globalThis.localStorage getter throws SecurityError', async () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    get() {
      throw new DOMException('blocked', 'SecurityError');
    },
    configurable: true,
  });

  try {
    const { doc } = createFakeDom([
      'hud-sound-button',
      'sound-button',
      'sound-volume',
      'sound-volume-value',
      'sfx-volume',
      'sfx-volume-value',
      'music-volume',
      'music-volume-value',
      'sound-status',
    ]);
    const ctx = createMockAudioContext({ initialState: 'running' });
    const audio = createCityAudio({
      preferences: { enabled: false, volume: 0.35, sfxVolume: 0.65, musicVolume: 0.4 },
      contextFactory: () => ctx,
    });
    await audio.setActive(true);

    assert.doesNotThrow(() => {
      assert.equal(readSavedAudioPreferences(), null);
    });

    let persistResult;
    assert.doesNotThrow(() => {
      persistResult = persistAudioPreferences(audio);
    });
    assert.deepEqual(persistResult, { ok: false, error: null });

    let controls;
    assert.doesNotThrow(() => {
      controls = bindAudioControls({ doc, audio });
    });
    await assert.doesNotReject(() => controls.toggle({ gesture: true }));
    assert.equal(audio.preferences().enabled, true);
    assert.equal(doc.getElementById('hud-sound-button').dataset.soundState, 'on');
    await assert.doesNotReject(() => controls.setSfxVolume(0.5));
    assert.equal(doc.getElementById('sfx-volume-value').textContent, '50%');

    controls.dispose();
    await audio.dispose();
  } finally {
    if (originalDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', originalDescriptor);
    } else {
      delete globalThis.localStorage;
    }
  }
});
