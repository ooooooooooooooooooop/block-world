import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { driveStartupFrames } from '../src/startup-scheduler.mjs';

const appSource = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
const creatorSource = readFileSync(new URL('../src/app-character-creator.mjs', import.meta.url), 'utf8');
const indexHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const stylesCss = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const i18nEn = readFileSync(new URL('../src/i18n-en.mjs', import.meta.url), 'utf8');

test('WP1 #1: hydrateSpawnChunkCoalesced takes over pending tickFrame, drives 28ms fallback when rAF stalls, and restores scheduleTick', async () => {
  const stopStart = appSource.indexOf('let spawnHydrationAbort=null;');
  const stopEnd = appSource.indexOf('function bindWelcomeStarts', stopStart);
  assert.ok(stopStart >= 0 && stopEnd > stopStart, 'spawn hydration helpers must exist');
  const helperCode = appSource.slice(stopStart, stopEnd);

  const schedStart = appSource.indexOf('function scheduleTick()');
  const schedEnd = appSource.indexOf('function tick(', schedStart);
  assert.ok(schedStart >= 0 && schedEnd > schedStart, 'scheduleTick must exist');
  const schedCode = appSource.slice(schedStart, schedEnd);

  let tickFrame = 42;
  let nextRafId = 100;
  let beginFrameCalls = 0;
  let resolveHydrate;
  const cancelledIds = [];
  const scheduledTickCalls = [];
  const session = { started: false };
  const appSuspended = false;
  const graphicsPaused = false;

  const ready = new Promise((resolve) => { resolveHydrate = resolve; });
  const frameScheduler = {
    beginFrame() {
      beginFrameCalls += 1;
      if (beginFrameCalls === 1) {
        queueMicrotask(() => resolveHydrate({ hydrated: true }));
      }
    },
    drainTarget() { return 0; },
    drainBudget() { return 0; },
    hasPendingTarget() { return false; },
    hasWork() { return false; },
  };
  const spawnHydrationCoordinator = {
    hydrateCoalesced() { return ready; },
  };
  const requestAnimationFrame = (cb) => {
    const id = nextRafId++;
    scheduledTickCalls.push({ id, name: cb?.name || 'anonymous' });
    return id;
  };
  const cancelAnimationFrame = (id) => {
    cancelledIds.push(id);
  };
  function tick() {}

  const runHarness = new Function(
    'frameScheduler',
    'session',
    'spawnHydrationCoordinator',
    'driveStartupFrames',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'tick',
    'appSuspended',
    'graphicsPaused',
    'getTickFrame',
    'setTickFrame',
    `
      let tickFrame = getTickFrame();
      ${helperCode.replace(/\blet spawnHydrationAbort=null;/, 'let spawnHydrationAbort=null;')}
      ${schedCode}
      return {
        hydrateSpawnChunkCoalesced,
        scheduleTick,
        getTickFrame: () => tickFrame,
        getAbort: () => spawnHydrationAbort,
      };
    `,
  );

  const harness = runHarness(
    frameScheduler,
    session,
    spawnHydrationCoordinator,
    driveStartupFrames,
    requestAnimationFrame,
    cancelAnimationFrame,
    tick,
    appSuspended,
    graphicsPaused,
    () => tickFrame,
    (v) => { tickFrame = v; },
  );

  const result = await harness.hydrateSpawnChunkCoalesced();
  assert.deepEqual(result, { hydrated: true });
  assert.ok(cancelledIds.includes(42), 'pending tickFrame must be cancelled before fallback driver takes over');
  assert.equal(beginFrameCalls, 1, 'fallback 28ms driver must advance beginFrame once without double scheduling');
  assert.equal(harness.getAbort(), null, 'spawnHydrationAbort must be cleared in finally');
  assert.ok(harness.getTickFrame() >= 100, 'scheduleTick must be restored in finally after driver completes');
  assert.equal(scheduledTickCalls.at(-1)?.name, 'tick', 'restored frame must schedule tick()');

  // Mutual exclusion: calling scheduleTick() while hydration driver is active aborts it first.
  const pendingReady = new Promise(() => {});
  const slowCoordinator = { hydrateCoalesced: () => pendingReady };
  let slowTickFrame = 0;
  const slowHarness = runHarness(
    { beginFrame() {}, drainTarget() { return 0; }, drainBudget() { return 0; }, hasPendingTarget() { return false; }, hasWork() { return false; } },
    session,
    slowCoordinator,
    driveStartupFrames,
    requestAnimationFrame,
    cancelAnimationFrame,
    tick,
    false,
    false,
    () => slowTickFrame,
    (v) => { slowTickFrame = v; },
  );
  void slowHarness.hydrateSpawnChunkCoalesced();
  const activeAbort = slowHarness.getAbort();
  assert.ok(activeAbort && !activeAbort.signal.aborted, 'driver abort signal must be active');
  slowHarness.scheduleTick();
  assert.equal(activeAbort.signal.aborted, true, 'scheduleTick must abort active spawnHydrationAbort');
  assert.equal(slowHarness.getAbort(), null, 'scheduleTick must clear spawnHydrationAbort');
});

test('WP1 #2: start() reveals #loading before first await and renders indeterminate progress bar', () => {
  const startIdx = appSource.indexOf('async function start(){');
  assert.ok(startIdx >= 0, 'start() must exist');
  const startBody = appSource.slice(startIdx, appSource.indexOf('async function continueJourney()', startIdx));
  const revealIdx = startBody.indexOf("setEnterLoadingStage(t('正在准备系统…'))");
  const firstAwaitIdx = startBody.indexOf('await ');
  assert.ok(revealIdx >= 0, 'start() must call setEnterLoadingStage before first await');
  assert.ok(firstAwaitIdx > revealIdx, 'setEnterLoadingStage must execute before first await in start()');
  assert.match(startBody, /setEnterLoadingStage\(t\('正在加载出生区块…'\)\)/);
  assert.match(startBody, /setEnterLoadingStage\(t\('正在准备街景…'\)\)/);

  assert.match(indexHtml, /id="loading"[^>]*>.*class="loading-progress"/);
  assert.match(stylesCss, /\.loading-progress>span\{[^}]*animation:loading-slide/);
  assert.match(stylesCss, /@media\(prefers-reduced-motion:reduce\)\{[^}]*\.loading-progress>span\{animation:none\}/);
});

test('WP1 #3: pending resident draft persists outside PROGRESS_KEY, restores on boot, and clears on saveProgress', () => {
  assert.match(appSource, /const PENDING_RESIDENT_KEY='changsha\.pendingResident\.v1'/);
  const saveFnStart = appSource.indexOf('function savePendingResidentDraft(');
  const saveFnBody = appSource.slice(saveFnStart, appSource.indexOf('function readPendingResidentDraft(', saveFnStart));
  assert.doesNotMatch(saveFnBody, /PROGRESS_KEY/, 'pending draft must never write PROGRESS_KEY');
  assert.match(saveFnBody, /version:\s*1/);
  assert.match(saveFnBody, /spawnPresetId:/);

  const saveProgIdx = appSource.indexOf('function saveProgress(');
  const saveProgBody = appSource.slice(saveProgIdx, appSource.indexOf('function readProgress(', saveProgIdx));
  assert.match(saveProgBody, /clearPendingResidentDraft\(\)/);

  const pendingRestoreIdx = appSource.indexOf('const pendingResident=!saved?readPendingResidentDraft():null;');
  assert.ok(pendingRestoreIdx >= 0, 'boot must restore pendingResident only when !saved');
  const confirmIdx = appSource.indexOf('savePendingResidentDraft({appearance:value,name:value?.nickname??\'\',spawnPresetId:spawnId});');
  assert.ok(confirmIdx >= 0, 'onConfirm must synchronously persist pendingResident draft before start()');
});

test('WP1 #4: character creator next button clearly indicates step 2/2 and showName keeps focus on nickname', () => {
  assert.match(creatorSource, /\[next,\s*'去办市民名片 · 2\/2'\]/);
  assert.match(indexHtml, /id="character-next"[^>]*>去办市民名片 · 2\/2<\/button>/);
  assert.match(i18nEn, /"去办市民名片 · 2\/2":\s*"Create resident card · 2\/2"/);

  const showNameStart = creatorSource.indexOf('function showName()');
  const showNameEnd = creatorSource.indexOf('function backToShape()', showNameStart);
  assert.ok(showNameStart >= 0 && showNameEnd > showNameStart, 'showName must exist');
  const showNameSrc = creatorSource.slice(showNameStart, showNameEnd);

  const runShowName = new Function(
    'session',
    'pixel',
    'finishEdit',
    'stopRotation',
    'drawer',
    'resident',
    'editor',
    'setView',
    'setAction',
    '$',
    'nickname',
    `
      let nameView = undefined;
      ${showNameSrc}
      showName();
      return nameView;
    `,
  );

  const focusLog = [];
  const title = { tabIndex: 0, scrollIntoView() {}, focus() { focusLog.push('title'); } };
  const nickname = { focus() { focusLog.push('nickname'); } };
  runShowName(
    { preview: { view: 'full', angle: 0, action: 'idle' } },
    { cancel() {} },
    () => {},
    () => {},
    { inert: false },
    { inert: true },
    { setAttribute() {} },
    () => {},
    () => {},
    () => title,
    nickname,
  );
  assert.deepEqual(focusLog, ['nickname'], 'showName must keep final focus on nickname and not steal it to title');

  const fallbackLog = [];
  runShowName(
    { preview: { view: 'full', angle: 0, action: 'idle' } },
    { cancel() {} },
    () => {},
    () => {},
    { inert: false },
    { inert: true },
    { setAttribute() {} },
    () => {},
    () => {},
    () => ({ tabIndex: 0, scrollIntoView() {}, focus() { fallbackLog.push('title'); } }),
    {},
  );
  assert.deepEqual(fallbackLog, ['title'], 'showName must fall back to title when nickname.focus is unavailable');
});
