import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  WELCOME_ENTRY_PHASE,
  WELCOME_QUEUED_MESSAGE,
  createWelcomeEntry,
  createWelcomeRevealGate,
} from '../src/app/welcome-entry.mjs';
import { createBootOrchestrator } from '../src/app/boot-orchestrator.mjs';
import { computeCascadeShadowBias } from '../src/cascaded-shadows.mjs';
import { makeBlockPerson } from '../src/character.mjs';

function collectMeshesByName(root) {
  const map = new Map();
  root.traverse((obj) => {
    if (obj.isMesh && obj.name) {
      if (!map.has(obj.name)) map.set(obj.name, []);
      map.get(obj.name).push(obj);
    }
  });
  return map;
}

describe('R15 WP-C: welcome-entry queue & reveal gate', () => {
  it('queues first click during preload with visible feedback and coalesces duplicates', () => {
    const states = [];
    const starts = [];
    const entry = createWelcomeEntry({
      start: (payload) => starts.push(payload),
      onState: (s) => states.push(s),
    });

    assert.equal(entry.request('wuyi'), true);
    assert.equal(entry.getState().phase, WELCOME_ENTRY_PHASE.QUEUED);
    assert.equal(entry.getState().queued, true);
    assert.equal(entry.getState().message, WELCOME_QUEUED_MESSAGE);
    assert.equal(starts.length, 0);

    // Second click while queued must coalesce without extra start or duplicate queued state
    assert.equal(entry.request('wuyi'), true);
    assert.equal(entry.getState().requestCount, 2);
    assert.equal(starts.length, 0);

    // When preload completes, queued click starts automatically exactly once
    assert.equal(entry.ready(), true);
    assert.equal(starts.length, 1);
    assert.equal(starts[0], 'wuyi');
    assert.equal(entry.getState().phase, WELCOME_ENTRY_PHASE.STARTING);
    assert.equal(entry.getState().queued, false);
    assert.equal(states.some((s) => s.message === WELCOME_QUEUED_MESSAGE), true);
  });

  it('starts immediately when already ready and coalesces clicks while starting', () => {
    const starts = [];
    const entry = createWelcomeEntry({
      start: (payload) => {
        starts.push(payload);
        return new Promise(() => {});
      },
    });

    assert.equal(entry.ready(), true);
    assert.equal(entry.getState().phase, WELCOME_ENTRY_PHASE.READY);
    assert.equal(starts.length, 0);

    assert.equal(entry.request('dufu'), true);
    assert.equal(entry.request('dufu-2'), true);
    assert.equal(starts.length, 1);
    assert.equal(starts[0], 'dufu');
  });

  it('supports retry after fail() and after rejected async start()', async () => {
    let attempts = 0;
    const entry = createWelcomeEntry({
      start: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('network boom');
      },
    });

    entry.fail(new Error('preload boom'));
    assert.equal(entry.getState().phase, WELCOME_ENTRY_PHASE.FAILED);
    assert.equal(entry.getState().ready, false);

    // Retry queues click, then ready launches attempt #1 (which rejects)
    entry.request('retry-1');
    assert.equal(entry.getState().phase, WELCOME_ENTRY_PHASE.QUEUED);
    entry.ready();
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(entry.getState().phase, WELCOME_ENTRY_PHASE.FAILED);
    assert.equal(attempts, 1);

    // Retry again -> attempt #2 succeeds
    entry.request('retry-2');
    entry.ready();
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(attempts, 2);
    assert.equal(entry.getState().starting, false);
    assert.equal(entry.getState().error, null);
  });

  it('coalesces synchronous starts until the next microtask', async () => {
    const entry = createWelcomeEntry({ start: () => undefined });
    entry.ready();
    entry.request();
    entry.request();
    assert.equal(entry.getState().startCount, 1);
    assert.equal(entry.getState().phase, WELCOME_ENTRY_PHASE.STARTING);
    await Promise.resolve();
    assert.equal(entry.getState().phase, WELCOME_ENTRY_PHASE.READY);
    assert.equal(entry.getState().starting, false);
    entry.request();
    assert.equal(entry.getState().startCount, 2);
  });

  it('waits for an asynchronous start before allowing reentry', async () => {
    const run = Promise.withResolvers();
    const entry = createWelcomeEntry({ start: () => run.promise });
    entry.ready();
    entry.request();
    await Promise.resolve();
    entry.request();
    assert.equal(entry.getState().startCount, 1);
    run.resolve();
    await run.promise;
    assert.equal(entry.getState().phase, WELCOME_ENTRY_PHASE.READY);
    entry.request();
    assert.equal(entry.getState().startCount, 2);
  });

  for (const sync of [true, false]) {
    it(`retains preload readiness after a start ${sync ? 'throw' : 'rejection'}`, async () => {
      const error = new Error('creator failed');
      let attempts = 0;
      const entry = createWelcomeEntry({ start() {
        if (++attempts > 1) return;
        if (sync) throw error;
        return Promise.reject(error);
      } });
      entry.ready();
      assert.equal(entry.request(), !sync);
      await Promise.resolve();
      assert.equal(entry.getState().phase, WELCOME_ENTRY_PHASE.FAILED);
      assert.equal(entry.getState().error, error);
      assert.equal(entry.getState().message, error.message);
      assert.equal(entry.getState().starting, false);
      assert.equal(entry.getState().ready, true);
      entry.request();
      assert.equal(attempts, 2);
      await Promise.resolve();
      assert.equal(entry.getState().phase, WELCOME_ENTRY_PHASE.READY);
      assert.equal(entry.getState().error, null);
    });
  }

  it('requires fresh readiness after fail and ignores stale completion and disposed rejection', async () => {
    const old = Promise.withResolvers(), current = Promise.withResolvers();
    const states = [];
    const entry = createWelcomeEntry({ start: run => run.promise, onState: s => states.push(s) });
    entry.ready();
    entry.request(old);
    entry.fail(new Error('reload'));
    entry.request(current);
    assert.equal(entry.getState().phase, WELCOME_ENTRY_PHASE.QUEUED);
    assert.equal(entry.getState().startCount, 1);
    entry.ready();
    const count = states.length;
    old.resolve();
    await Promise.resolve();
    assert.equal(states.length, count);
    assert.equal(entry.getState().starting, true);
    entry.dispose();
    current.reject(new Error('late'));
    await Promise.resolve();
    assert.equal(states.length, count + 1);
    assert.equal(entry.getState().phase, WELCOME_ENTRY_PHASE.DISPOSED);
  });

  it('ignores late ready/fail/request after dispose()', () => {
    let started = false;
    const entry = createWelcomeEntry({
      start: () => {
        started = true;
      },
    });

    entry.request('first');
    assert.equal(entry.dispose(), true);
    assert.equal(entry.dispose(), false);
    assert.equal(entry.getState().phase, WELCOME_ENTRY_PHASE.DISPOSED);
    assert.equal(entry.ready(), false);
    assert.equal(entry.fail(new Error('late')), false);
    assert.equal(entry.request('late'), false);
    assert.equal(started, false);
  });

  it('gates cover reveal on prerequisites, valid canvas size, and presented frames', () => {
    const gate = createWelcomeRevealGate({ requiredPresentedFrames: 2 });

    gate.update({ spawnChunksReady: true, landmarkReady: true, shadersReady: true, width: 1280, height: 720 });
    assert.equal(gate.getState().canReveal, false);

    gate.recordPresentedFrame();
    assert.equal(gate.getState().presentedFrames, 1);
    assert.equal(gate.getState().canReveal, false);

    gate.recordPresentedFrame();
    assert.equal(gate.getState().presentedFrames, 2);
    assert.equal(gate.getState().canReveal, true);

    // Invalid size resets presented frames
    gate.update({ width: 0 });
    assert.equal(gate.getState().canReveal, false);
    assert.equal(gate.getState().presentedFrames, 0);

    // Restoring size + context loss still blocks reveal
    gate.update({ width: 1280, contextLost: true });
    gate.recordPresentedFrame();
    gate.recordPresentedFrame();
    assert.equal(gate.getState().canReveal, false);
  });
});

describe('R15 WP-C: boot-orchestrator enter-phase telemetry', () => {
  it('computes enter-settle, enter-assets, enter-restore, and firstInteractiveFrame spans', () => {
    let clock = 1000;
    const boot = createBootOrchestrator({ now: () => clock });
    boot.markMilestone('confirm', { timestamp: 1000 });
    boot.markMilestone('enter-settle:start', { timestamp: 1000 });
    boot.markMilestone('enter-settle:end', { timestamp: 1120 });
    boot.markMilestone('enter-assets:start', { timestamp: 1120 });
    boot.markMilestone('enter-assets:end', { timestamp: 1380 });
    boot.markMilestone('enter-restore:start', { timestamp: 1380 });
    boot.markMilestone('enter-restore:end', { timestamp: 1450 });
    boot.markMilestone('firstInteractiveFrame', { timestamp: 1500 });

    const snap = boot.getTelemetrySnapshot();
    assert.equal(snap.spans.enterSettleMs, 120);
    assert.equal(snap.spans.enterAssetsMs, 260);
    assert.equal(snap.spans.enterRestoreMs, 70);
    assert.equal(snap.spans.confirmToFirstInteractiveFrameMs, 500);
    boot.dispose();
  });
});

describe('R15 WP-C: morning shadow stripe governance', () => {
  it('disables receiveShadow on thin bag and strap parts while preserving body castShadow', () => {
    const player = makeBlockPerson(false, 0x4d88b2, 0);
    const pMeshes = collectMeshesByName(player.root ?? player);
    assert.equal(pMeshes.get('shirt-body')[0].castShadow, true);
    assert.equal(pMeshes.get('travel-bag')[0].receiveShadow, false);
    assert.equal(pMeshes.get('bag-pocket')[0].receiveShadow, false);

    const npc = makeBlockPerson(true, 0x4d88b2, 1, { appearance: { bag: 1 } });
    const nMeshes = collectMeshesByName(npc.root ?? npc);
    assert.equal(nMeshes.get('shirt-body')[0].castShadow, true);
    assert.equal(nMeshes.get('travel-bag')[0].receiveShadow, false);
    assert.equal(nMeshes.get('bag-pocket')[0].receiveShadow, false);
    for (const strap of nMeshes.get('backpack-strap') ?? []) {
      assert.equal(strap.receiveShadow, false);
    }
  });

  it('increases cascade bias magnitude safely at low morning sun angles', () => {
    const morning = computeCascadeShadowBias(80, 2048, 0.2, true, 0);
    const noon = computeCascadeShadowBias(80, 2048, 0.9, true, 0);
    assert.ok(morning.normalBias > noon.normalBias);
    assert.ok(morning.normalBias <= 0.44);
    assert.ok(Math.abs(morning.bias) > Math.abs(noon.bias));
    assert.ok(Math.abs(morning.bias) <= 0.0020);
  });
});
