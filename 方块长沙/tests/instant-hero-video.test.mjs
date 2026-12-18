import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {dirname, resolve} from 'node:path';
import {initHomeBackdropVideo} from '../src/home-shell.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function createMockDom({
  reducedMotion = false,
  portrait = false,
  sceneReady = '',
  hidden = false,
} = {}) {
  const listeners = new Map();
  let playCalls = 0;
  let pauseCalls = 0;
  let loadCalls = 0;
  let removeAttributeCalls = 0;
  let errorEvents = 0;
  let srcValue = '';
  const video = {
    id: 'home-backdrop-video',
    className: 'home-backdrop-video',
    muted: false,
    playsInline: false,
    paused: true,
    hidden: false,
    get src() {
      return srcValue;
    },
    set src(value) {
      srcValue = String(value);
      if (srcValue === '') this.dispatch('error');
    },
    style: {},
    dataset: {
      srcLandscape: './assets/ui/home/hero-landscape.mp4',
      srcPortrait: './assets/ui/home/hero-portrait.mp4',
    },
    getAttribute(name) {
      if (name === 'data-src-landscape') return this.dataset.srcLandscape;
      if (name === 'data-src-portrait') return this.dataset.srcPortrait;
      if (name === 'src') return srcValue || null;
      return null;
    },
    removeAttribute(name) {
      if (name === 'src') {
        removeAttributeCalls++;
        srcValue = '';
      }
    },
    load() {
      loadCalls++;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type) {
      if (type === 'error') errorEvents++;
      for (const fn of listeners.get(type) ?? []) fn({type, target: video});
    },
    play() {
      playCalls++;
      this.paused = false;
      return Promise.resolve();
    },
    pause() {
      pauseCalls++;
      this.paused = true;
    },
  };

  const welcome = {
    id: 'welcome',
    hidden,
    dataset: sceneReady ? {sceneReady} : {},
  };

  const observers = [];
  class FakeMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.disconnected = false;
      observers.push(this);
    }
    observe(target, options) {
      this.target = target;
      this.options = options;
    }
    disconnect() {
      this.disconnected = true;
    }
    trigger() {
      if (!this.disconnected) this.cb([]);
    }
  }

  const timers = new Map();
  let nextTimerId = 1;
  const setTimeoutFn = (fn, delay) => {
    const id = nextTimerId++;
    timers.set(id, {fn, delay});
    return id;
  };
  const clearTimeoutFn = id => {
    timers.delete(id);
  };
  const flushTimers = () => {
    for (const [id, entry] of [...timers.entries()]) {
      timers.delete(id);
      entry.fn();
    }
  };

  const doc = {
    getElementById(id) {
      if (id === 'welcome') return welcome;
      if (id === 'home-backdrop-video') return video;
      return null;
    },
  };

  const reducedMotionListeners = new Set();
  const reducedMotionQuery = {
    matches: reducedMotion,
    addEventListener(type, fn) {
      if (type === 'change') reducedMotionListeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === 'change') reducedMotionListeners.delete(fn);
    },
    setMatches(next) {
      this.matches = Boolean(next);
      for (const fn of [...reducedMotionListeners]) fn({matches: this.matches});
    },
  };

  const win = {
    matchMedia(query) {
      if (query.includes('prefers-reduced-motion')) return reducedMotionQuery;
      if (query.includes('orientation: portrait')) return {matches: portrait};
      return {matches: false};
    },
  };

  return {
    doc,
    win,
    welcome,
    video,
    observers,
    timers,
    reducedMotionQuery,
    setTimeoutFn,
    clearTimeoutFn,
    flushTimers,
    FakeMutationObserver,
    counts: () => ({playCalls, pauseCalls, loadCalls, removeAttributeCalls, errorEvents}),
  };
}

test('index.html mounts single fullscreen #home-backdrop-video without gallery cards', async () => {
  const html = await readFile(resolve(ROOT, 'index.html'), 'utf8');
  const videoTagMatch = html.match(/<video\b[^>]*id="home-backdrop-video"[^>]*><\/video>/);
  assert.ok(videoTagMatch, 'index.html must contain #home-backdrop-video');
  const tag = videoTagMatch[0];
  for (const attr of [
    'class="home-backdrop-video"',
    'autoplay',
    'muted',
    'loop',
    'playsinline',
    'preload="auto"',
    'poster="./assets/ui/home/landscape.webp"',
    'data-src-landscape="./assets/ui/home/hero-landscape.mp4"',
    'data-src-portrait="./assets/ui/home/hero-portrait.mp4"',
    'aria-hidden="true"',
    'tabindex="-1"',
  ]) {
    assert.ok(tag.includes(attr), `#home-backdrop-video missing ${attr}`);
  }
  const welcomeSection = html.match(/<section id="welcome"[\s\S]*?<\/section>/)?.[0] ?? '';
  assert.equal((welcomeSection.match(/<video\b/g) ?? []).length, 1, 'only one video element allowed in #welcome');
  assert.ok(!welcomeSection.includes('home-gallery'), '#welcome must not reintroduce .home-gallery');
  assert.ok(!welcomeSection.includes('gallery-card'), '#welcome must not reintroduce .gallery-card');
  const buttonIds = [...welcomeSection.matchAll(/<button\b[^>]*id="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(buttonIds, ['welcome-language-toggle', 'welcome-account', 'start-button']);
});

test('styles.css defines fullscreen backdrop video, 0.6s fade-out, and reduced-motion hide', async () => {
  const css = await readFile(resolve(ROOT, 'styles.css'), 'utf8');
  assert.match(css, /\.home-backdrop-video\s*\{[\s\S]*?position:\s*fixed;[\s\S]*?inset:\s*0;[\s\S]*?object-fit:\s*cover;[\s\S]*?pointer-events:\s*none;[\s\S]*?transition:\s*opacity\s+0\.6s\s+ease/);
  assert.match(css, /#welcome\[data-scene-ready="true"\]\s+\.home-backdrop-video\s*\{[\s\S]*?opacity:\s*0;[\s\S]*?visibility:\s*hidden;[\s\S]*?pointer-events:\s*none;/);
  assert.doesNotMatch(css, /#welcome\[hidden\]\s+\.home-backdrop-video/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\.home-backdrop-video\s*\{\s*display:\s*none;\s*\}/);
});

test('home-shell.mjs starts landscape/portrait video and pauses 650ms after sceneReady or hidden', () => {
  const desktop = createMockDom({portrait: false});
  const handle = initHomeBackdropVideo({
    doc: desktop.doc,
    win: desktop.win,
    setTimeoutFn: desktop.setTimeoutFn,
    clearTimeoutFn: desktop.clearTimeoutFn,
    MutationObserverCtor: desktop.FakeMutationObserver,
  });
  assert.equal(handle.active, true);
  assert.equal(desktop.video.muted, true);
  assert.equal(desktop.video.playsInline, true);
  assert.equal(desktop.video.src, './assets/ui/home/hero-landscape.mp4');
  assert.equal(desktop.counts().playCalls, 1);
  assert.equal(desktop.counts().pauseCalls, 0);

  // Trigger sceneReady -> schedules 650ms pause timer.
  desktop.welcome.dataset.sceneReady = 'true';
  desktop.observers[0].trigger();
  assert.equal(desktop.counts().pauseCalls, 0, 'video should finish fade-out before pausing');
  assert.equal(desktop.timers.size, 1);
  assert.equal([...desktop.timers.values()][0].delay, 650);

  desktop.flushTimers();
  assert.equal(desktop.counts().pauseCalls, 1, 'video must pause after 650ms fade-out');

  // Return to welcome before sceneReady -> resumes playback safely.
  desktop.welcome.dataset.sceneReady = '';
  desktop.welcome.hidden = false;
  desktop.observers[0].trigger();
  assert.equal(desktop.counts().playCalls, 2);
  handle.disconnect();

  // Portrait viewport picks portrait video.
  const mobile = createMockDom({portrait: true});
  const mobileHandle = initHomeBackdropVideo({
    doc: mobile.doc,
    win: mobile.win,
    setTimeoutFn: mobile.setTimeoutFn,
    clearTimeoutFn: mobile.clearTimeoutFn,
    MutationObserverCtor: mobile.FakeMutationObserver,
  });
  assert.equal(mobile.video.src, './assets/ui/home/hero-portrait.mp4');
  mobileHandle.disconnect();
});

test('home-shell.mjs respects prefers-reduced-motion and gracefully falls back on error', () => {
  const reduced = createMockDom({reducedMotion: true});
  const reducedHandle = initHomeBackdropVideo({
    doc: reduced.doc,
    win: reduced.win,
    setTimeoutFn: reduced.setTimeoutFn,
    clearTimeoutFn: reduced.clearTimeoutFn,
    MutationObserverCtor: reduced.FakeMutationObserver,
  });
  assert.equal(reducedHandle.active, false);
  assert.equal(reduced.video.src, '');
  assert.equal(reduced.counts().playCalls, 0);

  const failing = createMockDom();
  const failingHandle = initHomeBackdropVideo({
    doc: failing.doc,
    win: failing.win,
    setTimeoutFn: failing.setTimeoutFn,
    clearTimeoutFn: failing.clearTimeoutFn,
    MutationObserverCtor: failing.FakeMutationObserver,
  });
  assert.doesNotThrow(() => failing.video.dispatch('error'));
  assert.equal(failing.video.hidden, true);
  assert.equal(failing.video.style.display, 'none');
  assert.equal(failing.counts().pauseCalls, 1);
  failingHandle.disconnect();
});

test('home-shell.mjs reacts to dynamic prefers-reduced-motion changes during playback', () => {
  const dom = createMockDom({reducedMotion: false});
  const handle = initHomeBackdropVideo({
    doc: dom.doc,
    win: dom.win,
    setTimeoutFn: dom.setTimeoutFn,
    clearTimeoutFn: dom.clearTimeoutFn,
    MutationObserverCtor: dom.FakeMutationObserver,
  });
  assert.equal(dom.counts().playCalls, 1);
  assert.equal(dom.counts().pauseCalls, 0);
  assert.equal(dom.video.src, './assets/ui/home/hero-landscape.mp4');

  // Switch to reduced motion while playing -> immediately pause & clear src without triggering error.
  dom.reducedMotionQuery.setMatches(true);
  assert.equal(dom.counts().pauseCalls, 1);
  assert.equal(dom.counts().removeAttributeCalls, 1);
  assert.equal(dom.counts().loadCalls, 1);
  assert.equal(dom.counts().errorEvents, 0, 'clearing src for reduced motion must not trigger error');
  assert.equal(dom.video.src, '');
  assert.equal(dom.video.hidden, true);
  assert.equal(dom.video.style.display, undefined, 'reduced motion must not enter error fallback state');
  assert.equal(dom.timers.size, 0);

  // Switch back to normal motion while #welcome is still visible -> safely re-assign src and resume playback.
  dom.reducedMotionQuery.setMatches(false);
  assert.equal(dom.counts().errorEvents, 0);
  assert.equal(dom.video.hidden, false);
  assert.equal(dom.video.style.display, undefined);
  assert.equal(dom.video.src, './assets/ui/home/hero-landscape.mp4');
  assert.equal(dom.counts().playCalls, 2);

  handle.disconnect();
});

test('home-shell.mjs pauses immediately without 650ms delay when #welcome.hidden becomes true', () => {
  const dom = createMockDom({portrait: false});
  const handle = initHomeBackdropVideo({
    doc: dom.doc,
    win: dom.win,
    setTimeoutFn: dom.setTimeoutFn,
    clearTimeoutFn: dom.clearTimeoutFn,
    MutationObserverCtor: dom.FakeMutationObserver,
  });
  assert.equal(dom.counts().playCalls, 1);
  assert.equal(dom.counts().pauseCalls, 0);

  // Player clicks enter city before 3D sceneReady -> #welcome.hidden = true pauses synchronously.
  dom.welcome.hidden = true;
  dom.observers[0].trigger();
  assert.equal(dom.counts().pauseCalls, 1, 'must pause synchronously when #welcome is hidden');
  assert.equal(dom.timers.size, 0, 'must not schedule 650ms fade-out timer when #welcome is hidden');

  handle.disconnect();
});

test('build.mjs versions both hero mp4 assets and sw.js does not precache any .mp4', async () => {
  const buildSource = await readFile(resolve(ROOT, 'scripts/build.mjs'), 'utf8');
  assert.ok(buildSource.includes("'./assets/ui/home/hero-landscape.mp4':await shortAssetHash('assets/ui/home/hero-landscape.mp4')"));
  assert.ok(buildSource.includes("'./assets/ui/home/hero-portrait.mp4':await shortAssetHash('assets/ui/home/hero-portrait.mp4')"));

  // Verify real asset hashing and index.html replacement produces ?v=<10-hex> on poster & data-src-*.
  let html = await readFile(resolve(ROOT, 'index.html'), 'utf8');
  const assets = [
    './assets/ui/home/landscape.webp',
    './assets/ui/home/hero-landscape.mp4',
    './assets/ui/home/hero-portrait.mp4',
  ];
  for (const rel of assets) {
    const hash = createHash('sha256').update(await readFile(resolve(ROOT, rel.slice(2)))).digest('hex').slice(0, 10);
    const escaped = rel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    html = html.replace(new RegExp(`(['"])${escaped}(?!\\?v=)\\1`, 'g'), `$1${rel}?v=${hash}$1`);
    assert.ok(html.includes(`${rel}?v=${hash}`), `expected ${rel}?v=${hash} in built index.html`);
  }

  const swSource = await readFile(resolve(ROOT, 'sw.js'), 'utf8');
  assert.ok(!/\.mp4\b/i.test(swSource), 'sw.js must not precache or hardcode .mp4 files');
  assert.ok(swSource.includes("request.headers.has('Range')"), 'sw.js must bypass Range requests for streaming video');
});
