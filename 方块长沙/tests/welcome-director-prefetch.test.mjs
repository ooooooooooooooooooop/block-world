import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BOOT_PHASES,
  WELCOME_DIRECTOR_DEFAULTS,
  createBootPrefetchStateMachine,
} from '../src/world/welcome-director.mjs';
import { createAdaptiveStartupBudget } from '../src/startup-scheduler.mjs';
import { createFrameBudgetScheduler } from '../src/frame-budget.mjs';

test('BOOT_PHASES and full 5-state transition with negative-feedback welcome budget', () => {
  assert.deepEqual(BOOT_PHASES, {
    BOOTING: 'BOOTING',
    WELCOME_REVEALING: 'WELCOME_REVEALING',
    WELCOME_IDLE_PREFETCH: 'WELCOME_IDLE_PREFETCH',
    ENTERING: 'ENTERING',
    PLAYING: 'PLAYING',
  });
  assert.equal(WELCOME_DIRECTOR_DEFAULTS.requiredChunk, '-4_1');

  const sm = createBootPrefetchStateMachine({
    spawnChunkKey: '-3_0',
    desktopBurstMs: 10,
    mobileBurstMs: 7,
    isMobile: false,
  });

  assert.equal(sm.phase, BOOT_PHASES.BOOTING);

  const reveal = sm.startWelcomeReveal({ recentFrameMs: 16 });
  assert.equal(reveal.phase, BOOT_PHASES.WELCOME_REVEALING);
  assert.ok(reveal.burstBudgetMs > 3.5 && reveal.burstBudgetMs <= 10);

  const revealSlow = sm.getSnapshot({ recentFrameMs: 22 });
  assert.ok(revealSlow.burstBudgetMs < reveal.burstBudgetMs);
  assert.ok(revealSlow.burstBudgetMs >= 2);

  const mobileReveal = sm.getSnapshot({ isMobile: true, recentFrameMs: 16 });
  assert.ok(mobileReveal.burstBudgetMs <= 7);

  const prefetch = sm.update({ welcomeChunkReady: true, spawnChunkInflight: true });
  assert.equal(prefetch.phase, BOOT_PHASES.WELCOME_IDLE_PREFETCH);
  assert.deepEqual(prefetch.prefetchTargets, ['-3_0']);
  assert.equal(prefetch.priority, 'prefetch');
  assert.ok(prefetch.burstBudgetMs > 0 && prefetch.burstBudgetMs <= 3);

  const entering = sm.enterWorld({ spawnChunkReady: false, spawnChunkInflight: true });
  assert.equal(entering.phase, BOOT_PHASES.ENTERING);
  assert.equal(entering.instantReady, false);
  assert.equal(entering.promoteChunkKey, '-3_0');
  assert.equal(entering.priority, 'underfoot');
  assert.equal(entering.discardProgress, false);

  const playing = sm.completeEnter();
  assert.equal(playing.phase, BOOT_PHASES.PLAYING);
  assert.equal(playing.burstBudgetMs, null);
  assert.equal(playing.promoteChunkKey, null);
});

test('memoryPressure and documentHidden immediately pause idle prefetch and resume when cleared', () => {
  const sm = createBootPrefetchStateMachine({ spawnChunkKey: '-3_0' });
  sm.startWelcomeReveal();
  const active = sm.update({ welcomeChunkReady: true });
  assert.equal(active.phase, BOOT_PHASES.WELCOME_IDLE_PREFETCH);
  assert.deepEqual(active.prefetchTargets, ['-3_0']);
  assert.equal(active.paused, false);

  const memPaused = sm.update({ memoryPressure: true });
  assert.equal(memPaused.paused, true);
  assert.equal(memPaused.pauseReason, 'memoryPressure');
  assert.deepEqual(memPaused.prefetchTargets, []);
  assert.equal(memPaused.burstBudgetMs, null);

  const hiddenPaused = sm.update({ memoryPressure: false, documentHidden: true });
  assert.equal(hiddenPaused.paused, true);
  assert.equal(hiddenPaused.pauseReason, 'documentHidden');
  assert.deepEqual(hiddenPaused.prefetchTargets, []);
  assert.equal(hiddenPaused.burstBudgetMs, null);

  const resumed = sm.update({ memoryPressure: false, documentHidden: false });
  assert.equal(resumed.paused, false);
  assert.equal(resumed.pauseReason, null);
  assert.deepEqual(resumed.prefetchTargets, ['-3_0']);
  assert.ok(resumed.burstBudgetMs > 0);
});

test('enterWorld jumps straight to PLAYING when spawn chunk is already prefetched', () => {
  const sm = createBootPrefetchStateMachine({ spawnChunkKey: '-3_0' });
  sm.startWelcomeReveal();
  sm.update({ welcomeChunkReady: true });
  sm.update({ spawnChunkReady: true });

  const entered = sm.enterWorld();
  assert.equal(entered.phase, BOOT_PHASES.PLAYING);
  assert.equal(entered.instantReady, true);
  assert.equal(entered.burstBudgetMs, null);
  assert.equal(entered.promoteChunkKey, null);
});

test('createAdaptiveStartupBudget enforces phase caps, idle prefetch quota, and PLAYING null', () => {
  const controller = createAdaptiveStartupBudget({ minBudgetMs: 2, maxBudgetMs: 12 });
  const scheduler = createFrameBudgetScheduler({ now: () => 0 });

  const t1 = controller.authorize('-4_1', { phase: 'WELCOME_REVEALING', isMobile: false });
  const desktopReveal = controller.computeBudgetMs(scheduler, { recentFrameMs: 16 });
  assert.ok(desktopReveal > 2 && desktopReveal <= 10);
  controller.release(t1);

  const t2 = controller.authorize('-4_1', { phase: 'WELCOME_REVEALING', isMobile: true });
  const mobileReveal = controller.computeBudgetMs(scheduler, { recentFrameMs: 16 });
  assert.ok(mobileReveal > 2 && mobileReveal <= 7);
  controller.release(t2);

  const t3 = controller.authorize('-3_0', { phase: 'WELCOME_IDLE_PREFETCH', isMobile: false });
  assert.equal(controller.computeBudgetMs(scheduler, { recentFrameMs: 16 }), 2.5);
  assert.equal(controller.computeBudgetMs(scheduler, { memoryPressure: true }), 0);
  assert.equal(controller.computeBudgetMs(scheduler, { documentHidden: true }), 0);
  controller.release(t3);

  const t4 = controller.authorize('-3_0', { phase: 'PLAYING' });
  assert.equal(controller.computeBudgetMs(scheduler), null);
  controller.release(t4);
  assert.equal(controller.active, false);
});
