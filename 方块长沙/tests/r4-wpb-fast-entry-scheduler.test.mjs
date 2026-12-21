import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { driveStartupFrames } from '../src/startup-scheduler.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appSrc = readFileSync(path.join(ROOT, 'src', 'app.mjs'), 'utf8');
const cssSrc = readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
const htmlSrc = readFileSync(path.join(ROOT, 'index.html'), 'utf8');

test('WP-B #1: driveStartupFrames progresses via setTimeout fallback when rAF never fires', async () => {
  let chunksRemaining = 3;
  let cancelledFrames = 0;
  let cancelledTimers = 0;
  let resolveReady;
  const ready = new Promise(resolve => { resolveReady = resolve; });

  const scheduler = {
    frameBudgetMs: 16.6,
    beginFrame() {},
    reserveRenderMs: () => 0,
    drainBudget(stage) {
      assert.equal(stage, 'chunks');
      chunksRemaining -= 1;
      if (chunksRemaining <= 0) resolveReady('world-ready');
      return 1;
    },
  };

  const result = await driveStartupFrames(ready, {
    scheduler,
    fallbackDelayMs: 5,
    requestFrame() {
      // Simulate throttled / suspended rAF that never invokes its callback.
      return 101;
    },
    cancelFrame(id) {
      assert.equal(id, 101);
      cancelledFrames += 1;
    },
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer(id) {
      clearTimeout(id);
      cancelledTimers += 1;
    },
  });

  assert.equal(result, 'world-ready');
  assert.equal(chunksRemaining, 0);
  assert.ok(cancelledFrames >= 1, 'Expected pending rAF handle to be cancelled');
  assert.ok(cancelledTimers >= 1, 'Expected pending fallback timer to be cleaned up');
});

test('WP-B #2: driveStartupFrames cancels fallback timer when rAF fires first', async () => {
  let drained = 0;
  let clearedTimers = 0;
  let rafCallback = null;
  let resolveReady;
  const ready = new Promise(resolve => { resolveReady = resolve; });

  const scheduler = {
    frameBudgetMs: 16.6,
    beginFrame() {},
    reserveRenderMs: () => 0,
    drainBudget() {
      drained += 1;
      resolveReady('raf-won');
      return 1;
    },
  };

  const promise = driveStartupFrames(ready, {
    scheduler,
    fallbackDelayMs: 500,
    requestFrame(cb) {
      rafCallback = cb;
      return 7;
    },
    cancelFrame() {},
    setTimer() {
      return 42;
    },
    clearTimer(id) {
      if (id === 42) clearedTimers += 1;
    },
  });

  assert.equal(typeof rafCallback, 'function');
  rafCallback(16.6);
  const result = await promise;
  assert.equal(result, 'raf-won');
  assert.equal(drained, 1);
  assert.ok(clearedTimers >= 1, 'Expected fallback timer to be cancelled when rAF wins');
});

test('WP-B #3: setWelcomeBootStatus clears textContent on empty string and toggles progress/retry', () => {
  const fnMatch = appSrc.match(/function setWelcomeBootStatus\(messageText\)\{[\s\S]*?\n\}/);
  assert.ok(fnMatch, 'Expected setWelcomeBootStatus in src/app.mjs');
  assert.match(fnMatch[0], /status\.textContent=messageText\|\|'';/, 'Must clear textContent when messageText is empty');
  assert.match(fnMatch[0], /if\(progressBar\)progressBar\.hidden=!messageText;/, 'Must hide progress bar when ready');
  assert.match(fnMatch[0], /10000/, 'Must arm 10s stall timer for retry button');
  assert.match(htmlSrc, /id="welcome-boot-progress"/, 'index.html must include #welcome-boot-progress');
  assert.match(htmlSrc, /id="welcome-boot-retry"/, 'index.html must include #welcome-boot-retry');
});

test('WP-B #4: new players unlock #start-button early and worldReady never clobbers open #character-editor', () => {
  assert.match(appSrc, /function isCharacterCreatorOpen\(\)/, 'Expected isCharacterCreatorOpen helper');
  assert.match(appSrc, /const hasLocalSave=Boolean\(readProgress\(\)\);/, 'Expected early local save check');
  assert.match(
    appSrc,
    /if\(!isCharacterCreatorOpen\(\)\)\{\$\('welcome'\)\.hidden=false;world\.setWelcomePreview\?\.\(true\);\}/,
    'worldReady must not bring #welcome back over an open #character-editor',
  );
  assert.match(cssSrc, /#welcome #start-button:disabled,\s*\n#welcome #start-button\[aria-busy="true"\]\s*\{[\s\S]*?color:#f7efe6;/, 'Disabled start button must use high-contrast text color');
  assert.match(cssSrc, /\.welcome-boot-progress\s*\{/, 'styles.css must style .welcome-boot-progress');
});

test('WP-B #5: driveStartupFrames rejects immediately when beginFrame throws in rAF callback', async () => {
  const activeFrames = new Set();
  const activeTimers = new Set();
  let rafCallback = null;
  let nextId = 1;
  const ready = new Promise(() => {});
  const boom = new Error('raf beginFrame boom');

  const scheduler = {
    frameBudgetMs: 16.6,
    beginFrame() {
      throw boom;
    },
    reserveRenderMs: () => 0,
    drainBudget: () => 0,
  };

  const promise = driveStartupFrames(ready, {
    scheduler,
    fallbackDelayMs: 500,
    requestFrame(cb) {
      const id = nextId++;
      activeFrames.add(id);
      rafCallback = cb;
      return id;
    },
    cancelFrame(id) {
      activeFrames.delete(id);
    },
    setTimer() {
      const id = nextId++;
      activeTimers.add(id);
      return id;
    },
    clearTimer(id) {
      activeTimers.delete(id);
    },
  });

  assert.equal(typeof rafCallback, 'function');
  rafCallback(16.6);
  await assert.rejects(promise, error => error === boom);
  assert.equal(activeFrames.size, 0, 'Expected no leaked rAF handles');
  assert.equal(activeTimers.size, 0, 'Expected no leaked timer handles');
});

test('WP-B #6: driveStartupFrames rejects immediately when beginFrame throws in setTimeout fallback', async () => {
  const activeFrames = new Set();
  const activeTimers = new Set();
  let timerCallback = null;
  let nextId = 10;
  const ready = new Promise(() => {});
  const boom = new Error('timer beginFrame boom');

  const scheduler = {
    frameBudgetMs: 16.6,
    beginFrame() {
      throw boom;
    },
    reserveRenderMs: () => 0,
    drainBudget: () => 0,
  };

  const promise = driveStartupFrames(ready, {
    scheduler,
    fallbackDelayMs: 10,
    requestFrame() {
      const id = nextId++;
      activeFrames.add(id);
      return id;
    },
    cancelFrame(id) {
      activeFrames.delete(id);
    },
    setTimer(cb) {
      const id = nextId++;
      activeTimers.add(id);
      timerCallback = cb;
      return id;
    },
    clearTimer(id) {
      activeTimers.delete(id);
    },
  });

  assert.equal(typeof timerCallback, 'function');
  timerCallback();
  await assert.rejects(promise, error => error === boom);
  assert.equal(activeFrames.size, 0, 'Expected no leaked rAF handles');
  assert.equal(activeTimers.size, 0, 'Expected no leaked timer handles');
});
