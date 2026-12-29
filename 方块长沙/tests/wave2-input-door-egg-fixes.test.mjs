import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { buildEmoteWheel } from '../src/emote-wheel-ui.mjs';
import { EMOTES } from '../src/social-emotes.mjs';
import { createEasterEggFeed } from '../src/changsha-easter-eggs.mjs';
import { resolveUnifiedInteractionFrame } from '../src/actor-interaction.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const APP_PATH = resolve(__dirname, '../src/app.mjs');
const APP_SRC = readFileSync(APP_PATH, 'utf8');

function createMockElement(tagName = 'div') {
  const listeners = new Map();
  const children = [];
  const attrs = new Map();
  const styleProps = new Map();
  const el = {
    tagName: String(tagName).toUpperCase(),
    className: '',
    hidden: false,
    tabIndex: 0,
    textContent: '',
    dataset: {},
    isContentEditable: false,
    parentNode: null,
    children,
    style: {
      setProperty(k, v) { styleProps.set(k, v); },
      getPropertyValue(k) { return styleProps.get(k) ?? ''; },
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.get(k) ?? null; },
    appendChild(child) {
      child.parentNode = el;
      children.push(child);
      return child;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      const set = listeners.get(event.type);
      if (!set) return;
      for (const fn of [...set]) fn(event);
    },
    closest(selector) {
      const tags = selector.split(',').map(s => s.trim().toLowerCase());
      const tag = el.tagName.toLowerCase();
      if (tags.includes(tag)) return el;
      if (tags.includes('[contenteditable]') && (el.isContentEditable || attrs.has('contenteditable'))) return el;
      return el.parentNode?.closest?.(selector) ?? null;
    },
    click() {
      el.dispatchEvent({ type: 'click', target: el, preventDefault() {}, stopImmediatePropagation() {} });
    },
  };
  return el;
}

function createMockDocument() {
  return {
    hidden: false,
    createElement(tag) { return createMockElement(tag); },
  };
}

/**
 * Extracts and binds the exact KeyT / keyup / pointermove handler block from src/app.mjs
 * so tests execute the real production state machine rather than a re-implemented copy.
 */
function createAppKeyTHarness({
  nowRef = { value: 1000 },
  explorationVisible = () => true,
  phoneOpen = () => false,
  panelOpen = () => null,
  worldInputBlocked = () => false,
} = {}) {
  const startMarker = 'const EMOTE_TAP_MAX_MS=220;';
  const endMarker = 'bindSmartphone(listen);';
  const startIdx = APP_SRC.indexOf(startMarker);
  const endIdx = APP_SRC.indexOf(endMarker, startIdx);
  assert.ok(startIdx > 0 && endIdx > startIdx, 'KeyT emote wheel block must exist in src/app.mjs');
  const snippet = APP_SRC.slice(startIdx, endIdx);

  const doc = createMockDocument();
  const picked = [];
  let cancelCount = 0;
  const emoteWheel = buildEmoteWheel(doc, {
    emotes: EMOTES,
    onPick: (p) => picked.push(p),
    onCancel: () => { cancelCount += 1; },
  });

  const windowListeners = new Map();
  const win = {
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
    },
  };
  const listen = (target, type, fn) => target.addEventListener(type, fn);
  const $ = (id) => (id === 'smartphone-shell' ? { open: phoneOpen() } : null);
  const session = { get panel() { return panelOpen(); } };
  const overlays = { isWorldInputBlocked: () => worldInputBlocked() };
  const perf = { now: () => nowRef.value };

  const runner = new Function(
    'window', 'document', 'performance', 'listen', '$', 'session', 'overlays',
    'explorationVisible', 'emoteWheel', 'mountV7Overlays', 'audioEventBridge',
    'let appSuspended=false; let emotePointer=null;\n' + snippet,
  );
  runner(
    win, doc, perf, listen, $, session, overlays,
    explorationVisible, emoteWheel, () => {}, null,
  );

  function dispatch(type, props = {}) {
    let defaultPrevented = false;
    let immediateStopped = false;
    const event = {
      type,
      code: '',
      key: '',
      repeat: false,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      clientX: 640,
      clientY: 400,
      target: createMockElement('canvas'),
      preventDefault() { defaultPrevented = true; },
      stopImmediatePropagation() { immediateStopped = true; },
      ...props,
    };
    for (const fn of windowListeners.get(type) ?? []) {
      fn(event);
      if (immediateStopped) break;
    }
    return { defaultPrevented, immediateStopped };
  }

  return { emoteWheel, picked, getCancelCount: () => cancelCount, dispatch, windowListeners, doc };
}

test('W2-5 #1: app.mjs sets easterEggFeed cooldownSeconds to 30 and feed enforces 30s without spam', () => {
  assert.match(APP_SRC, /createEasterEggFeed\(\{cooldownSeconds:30\}\)/);
  assert.doesNotMatch(APP_SRC, /createEasterEggFeed\(\{cooldownSeconds:90\}\)/);

  const feed = createEasterEggFeed({ cooldownSeconds: 30, seed: 7 });
  const r0 = feed.evaluateTrigger({ nowSeconds: 100, district: '五一广场', hour: 14, weather: 'clear', activity: 'walking' });
  assert.equal(r0.triggered, true);
  assert.ok(r0.egg?.line);

  const r15 = feed.evaluateTrigger({ nowSeconds: 115, district: '五一广场', hour: 14, weather: 'clear', activity: 'walking' });
  assert.equal(r15.triggered, false);
  assert.equal(r15.reason, 'cooldown');

  const r29 = feed.evaluateTrigger({ nowSeconds: 129.9, district: '五一广场', hour: 14, weather: 'clear', activity: 'walking' });
  assert.equal(r29.triggered, false);
  assert.equal(r29.reason, 'cooldown');

  const r30 = feed.evaluateTrigger({ nowSeconds: 130, district: '五一广场', hour: 14, weather: 'clear', activity: 'walking' });
  assert.equal(r30.triggered, true);
  assert.notEqual(r30.egg.id, r0.egg.id);

  // Simulate 10-minute roam sampled every 5 seconds -> expect <= 20 triggers (no spam) and >= 15 triggers
  const seenIds = [r0.egg.id, r30.egg.id];
  for (let t = 135; t <= 700; t += 5) {
    const res = feed.evaluateTrigger({ nowSeconds: t, district: '五一广场', hour: 14, weather: 'clear', activity: 'walking' });
    if (res.triggered) {
      assert.notEqual(res.egg.id, seenIds[seenIds.length - 1], 'must not repeat consecutively');
      seenIds.push(res.egg.id);
    }
  }
  assert.ok(seenIds.length >= 15 && seenIds.length <= 21, `expected 15..21 triggers in 10 min, got ${seenIds.length}`);
});

test('W2-5 #2: KeyT short tap (<220ms) keeps wheel open; second KeyT, Esc, Digit1, and click work properly', () => {
  const nowRef = { value: 1000 };
  const h = createAppKeyTHarness({ nowRef });

  // Short tap (50ms) -> stays open
  h.dispatch('keydown', { code: 'KeyT', key: 't' });
  assert.equal(h.emoteWheel.isOpen(), true);
  nowRef.value += 50;
  h.dispatch('keyup', { code: 'KeyT', key: 't' });
  assert.equal(h.emoteWheel.isOpen(), true, 'short tap KeyT must keep wheel open');
  assert.equal(h.picked.length, 0);

  // Second KeyT -> closes wheel cleanly
  nowRef.value += 100;
  h.dispatch('keydown', { code: 'KeyT', key: 't' });
  assert.equal(h.emoteWheel.isOpen(), false, 'second KeyT must close latched wheel');
  nowRef.value += 40;
  h.dispatch('keyup', { code: 'KeyT', key: 't' });
  assert.equal(h.emoteWheel.isOpen(), false);

  // Short tap -> Esc closes
  nowRef.value += 100;
  h.dispatch('keydown', { code: 'KeyT', key: 't' });
  nowRef.value += 60;
  h.dispatch('keyup', { code: 'KeyT', key: 't' });
  assert.equal(h.emoteWheel.isOpen(), true);
  h.dispatch('keydown', { code: 'Escape', key: 'Escape' });
  assert.equal(h.emoteWheel.isOpen(), false, 'Esc must close latched wheel');

  // Short tap -> Digit1 immediately triggers emote 0
  nowRef.value += 100;
  h.dispatch('keydown', { code: 'KeyT', key: 't' });
  nowRef.value += 50;
  h.dispatch('keyup', { code: 'KeyT', key: 't' });
  assert.equal(h.emoteWheel.isOpen(), true);
  h.dispatch('keydown', { code: 'Digit1', key: '1' });
  assert.equal(h.emoteWheel.isOpen(), false);
  assert.equal(h.picked.length, 1);
  assert.equal(h.picked[0].index, 0);

  // Short tap -> clicking sector 2 immediately triggers emote 2
  nowRef.value += 100;
  h.dispatch('keydown', { code: 'KeyT', key: 't' });
  nowRef.value += 50;
  h.dispatch('keyup', { code: 'KeyT', key: 't' });
  assert.equal(h.emoteWheel.isOpen(), true);
  const sectorButtons = h.emoteWheel.el.children[0].children.filter(c => c.className === 'v7-emote-sector');
  sectorButtons[2].click();
  assert.equal(h.emoteWheel.isOpen(), false);
  assert.equal(h.picked.length, 2);
  assert.equal(h.picked[1].index, 2);
});

test('W2-5 #2b: KeyT hold (>=220ms) + pointer drag confirms on keyup; hold without sector cancels', () => {
  const nowRef = { value: 2000 };
  const h = createAppKeyTHarness({ nowRef });

  // Hold >= 220ms + drag north (sector 0) -> confirms on keyup
  h.dispatch('pointermove', { clientX: 640, clientY: 400 });
  h.dispatch('keydown', { code: 'KeyT', key: 't' });
  assert.equal(h.emoteWheel.isOpen(), true);
  nowRef.value += 150;
  h.dispatch('pointermove', { clientX: 640, clientY: 320 }); // 80px north -> sector 0
  nowRef.value += 150; // total 300ms
  h.dispatch('keyup', { code: 'KeyT', key: 't' });
  assert.equal(h.emoteWheel.isOpen(), false);
  assert.equal(h.picked.length, 1);
  assert.equal(h.picked[0].index, 0);

  // Hold >= 220ms without moving out of deadzone -> cancels on keyup
  nowRef.value += 100;
  h.dispatch('pointermove', { clientX: 640, clientY: 400 });
  h.dispatch('keydown', { code: 'KeyT', key: 't' });
  nowRef.value += 300;
  h.dispatch('keyup', { code: 'KeyT', key: 't' });
  assert.equal(h.emoteWheel.isOpen(), false);
  assert.equal(h.picked.length, 1);
});

test('W2-5 #2c: KeyT never intercepts editable fields, smartphone, or panels; 10 rapid taps have zero leaks', () => {
  const nowRef = { value: 3000 };
  let isPhoneOpen = false;
  let activePanel = null;
  let blocked = false;
  const h = createAppKeyTHarness({
    nowRef,
    phoneOpen: () => isPhoneOpen,
    panelOpen: () => activePanel,
    worldInputBlocked: () => blocked,
  });

  // Editable targets: input, textarea, select, contenteditable
  for (const tag of ['input', 'textarea', 'select']) {
    const res = h.dispatch('keydown', { code: 'KeyT', key: 't', target: createMockElement(tag) });
    assert.equal(res.defaultPrevented, false, `${tag} must not be intercepted`);
    assert.equal(h.emoteWheel.isOpen(), false);
  }
  const ce = createMockElement('div');
  ce.isContentEditable = true;
  const ceRes = h.dispatch('keydown', { code: 'KeyT', key: 't', target: ce });
  assert.equal(ceRes.defaultPrevented, false, 'contenteditable must not be intercepted');
  assert.equal(h.emoteWheel.isOpen(), false);

  // Smartphone open
  isPhoneOpen = true;
  assert.equal(h.dispatch('keydown', { code: 'KeyT', key: 't' }).defaultPrevented, false);
  assert.equal(h.emoteWheel.isOpen(), false);
  isPhoneOpen = false;

  // Panel open
  activePanel = 'settings-panel';
  assert.equal(h.dispatch('keydown', { code: 'KeyT', key: 't' }).defaultPrevented, false);
  assert.equal(h.emoteWheel.isOpen(), false);
  activePanel = null;

  // Overlay blocking world input
  blocked = true;
  assert.equal(h.dispatch('keydown', { code: 'KeyT', key: 't' }).defaultPrevented, false);
  assert.equal(h.emoteWheel.isOpen(), false);
  blocked = false;

  // 10 consecutive short taps: alternates open/close cleanly with no listener leak
  const initialListenerCount = h.windowListeners.get('keydown').length;
  for (let i = 0; i < 10; i++) {
    nowRef.value += 100;
    h.dispatch('keydown', { code: 'KeyT', key: 't' });
    nowRef.value += 45;
    h.dispatch('keyup', { code: 'KeyT', key: 't' });
    const expectedOpen = i % 2 === 0;
    assert.equal(h.emoteWheel.isOpen(), expectedOpen, `tap #${i + 1} expected open=${expectedOpen}`);
  }
  assert.equal(h.windowListeners.get('keydown').length, initialListenerCount);
});

test('W2-5 #3: venue primary portalId passthrough and safe fallback on stale/null primary', () => {
  // Verify app.mjs passes primary.value ?? primary.portalId ?? null to streetAction('interact', portalId)
  assert.match(
    APP_SRC,
    /if\(primary\.action\.startsWith\('venue-'\)\)\{\s*const portalId=typeof primary\.value==='string'&&primary\.value\?primary\.value:\(typeof primary\.portalId==='string'&&primary\.portalId\?primary\.portalId:null\);\s*return streetAction\('interact',portalId\);\s*\}/,
  );
  // Verify streetAction resolves explicit targetPortalId before falling back to portal.venue?.portalId
  assert.match(
    APP_SRC,
    /const targetPortalId=typeof value==='string'&&value\?value:portal\.venue\?\.portalId;\s*if\(targetPortalId&&world\.enterVenue\(targetPortalId\)\)/,
  );

  // Verify resolveUnifiedInteractionFrame produces primary.value === portalId for venue-enter
  const frameYoulan = resolveUnifiedInteractionFrame({
    from: { x: -2777, y: 0, z: -33.25 },
    venue: {
      inside: false,
      visible: true,
      available: true,
      venue: { id: 'youlan-tea', portalId: 'venue:youlan-tea', name: '幽兰茶局', door: { x: -2777.95, y: 0, z: -33.25 } },
    },
    nowSec: 10,
  });
  assert.equal(frameYoulan.primary?.action, 'venue-enter');
  assert.equal(frameYoulan.primary?.value, 'venue:youlan-tea');

  // Simulate adjacent door race: HUD primary is youlan-tea, but getVenueInteraction() drifts to wuyi-fashion
  const entered = [];
  const validPortals = new Set(['venue:youlan-tea', 'venue:wuyi-fashion']);
  const mockStreetAction = (action, value, currentPortal) => {
    if (currentPortal && currentPortal.visible !== false) {
      const targetPortalId = typeof value === 'string' && value ? value : currentPortal.venue?.portalId;
      if (targetPortalId && validPortals.has(targetPortalId)) {
        entered.push(targetPortalId);
        return true;
      }
    }
    return false;
  };

  // Case A: primary is youlan-tea, drifted portal is wuyi-fashion -> must enter youlan-tea, NEVER wuyi-fashion
  const okA = mockStreetAction('interact', frameYoulan.primary.value, {
    visible: true,
    venue: { portalId: 'venue:wuyi-fashion', name: '五一潮服馆' },
  });
  assert.equal(okA, true);
  assert.deepEqual(entered, ['venue:youlan-tea']);

  // Case B: stale/invalid portalId -> must return false and NEVER enter wrong door
  const okStale = mockStreetAction('interact', 'venue:stale-door', {
    visible: true,
    venue: { portalId: 'venue:wuyi-fashion', name: '五一潮服馆' },
  });
  assert.equal(okStale, false);
  assert.deepEqual(entered, ['venue:youlan-tea']);

  // Case C: null/invisible portal -> must return false
  const okNull = mockStreetAction('interact', frameYoulan.primary.value, null);
  assert.equal(okNull, false);
  assert.deepEqual(entered, ['venue:youlan-tea']);
});
