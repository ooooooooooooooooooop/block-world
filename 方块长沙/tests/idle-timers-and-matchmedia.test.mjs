import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { createNoodleReceiptOutbox, startRoomServer } from '../server/room-server.mjs';
import { PARTY_CAPABILITY } from '../server/room-protocol.mjs';
import { runActorFrame } from '../src/actor-motion.mjs';
import { quoteSharedRideFee } from '../src/economy-catalog.mjs';
import * as mobilitySheetUi from '../src/mobility-sheet-ui.mjs';
import { NOODLE_STATIONS } from '../src/noodle-shop.mjs';

const appSource = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');

function sliceApp(start, end) {
  const a = appSource.indexOf(start);
  const b = appSource.indexOf(end, a);
  assert.ok(a >= 0 && b > a, `missing slice ${start} .. ${end}`);
  return appSource.slice(a, b);
}

async function connectPeer(server, { roomCode = 'IDLE01', name = 'Player', extra = {} } = {}) {
  const socket = new WebSocket(server.url);
  const closed = once(socket, 'close').then(([ev]) => ev.code);
  const messages = [];
  socket.addEventListener('message', ev => messages.push(JSON.parse(ev.data)));
  await once(socket, 'open');
  const next = async (predicate = () => true) => {
    for (let i = 0; i < 300; i++) {
      const idx = messages.findIndex(predicate);
      if (idx >= 0) return messages.splice(idx, 1)[0];
      await delay(5);
    }
    assert.fail('timed out waiting for room server message');
  };
  socket.send(JSON.stringify({ v: 1, type: 'join', roomCode, name, avatar: 'rider', ...extra }));
  const welcome = await next(m => m.type === 'welcome');
  return {
    socket,
    closed,
    welcome,
    send: msg => socket.send(JSON.stringify(msg)),
    next,
  };
}

test('room-server sweep timer is 0 Hz when idle, arms on room open, sweeps active rooms, and disarms back to 0 Hz', async t => {
  const origSetInterval = globalThis.setInterval;
  const origClearInterval = globalThis.clearInterval;
  let sweepCreated = 0;
  let sweepCleared = 0;
  let sweepUnrefCalls = 0;
  let sweepWakeups = 0;
  const activeSweepHandles = new Set();

  globalThis.setInterval = (fn, ms, ...args) => {
    if (ms === 250) {
      sweepCreated++;
      const handle = origSetInterval(() => {
        sweepWakeups++;
        return fn();
      }, ms, ...args);
      activeSweepHandles.add(handle);
      const origUnref = handle.unref.bind(handle);
      handle.unref = () => {
        sweepUnrefCalls++;
        return origUnref();
      };
      return handle;
    }
    return origSetInterval(fn, ms, ...args);
  };
  globalThis.clearInterval = handle => {
    if (activeSweepHandles.delete(handle)) sweepCleared++;
    return origClearInterval(handle);
  };
  t.after(() => {
    globalThis.setInterval = origSetInterval;
    globalThis.clearInterval = origClearInterval;
  });

  let fakeNow = 10_000;
  const server = await startRoomServer({ now: () => fakeNow });
  t.after(server.close);

  // 1) Boot idle with 0 rooms: 0 timers created, 0 wakeups over 1 second
  assert.equal(server.getRoomCount(), 0);
  await delay(1050);
  assert.equal(sweepCreated, 0, 'idle server must not arm 250ms sweep timer on boot');
  assert.equal(sweepWakeups, 0, 'idle server must fire 0 sweep wakeups with 0 rooms');

  // 2) Open first room: timer arms once with unref() and sweeps active party timeout
  const a = await connectPeer(server, { roomCode: 'IDLE01', extra: { party: PARTY_CAPABILITY } });
  assert.equal(server.getRoomCount(), 1);
  assert.equal(sweepCreated, 1, 'opening first room must arm exactly one sweep timer');
  assert.equal(sweepUnrefCalls, 1, 'armed sweep timer must call unref()');
  assert.equal(activeSweepHandles.size, 1);

  // Create an autoStart party contest and verify the armed 250ms sweep settles it on timeout
  a.send({
    v: 1,
    type: 'party_create',
    kind: 'fishing_contest',
    ante: 0,
    durationMs: 60_000,
    autoStart: true,
  });
  const created = await a.next(m => m.type === 'party_state');
  assert.equal(created.status, 'active');

  fakeNow += 60_001;
  const settled = await a.next(m => m.type === 'party_state' && m.status === 'settled');
  assert.equal(settled.reason, 'timeout');
  assert.ok(sweepWakeups >= 1, 'armed sweep timer must fire while a room is active');

  // 3) Open second room: timer is NOT duplicated
  const b = await connectPeer(server, { roomCode: 'IDLE02' });
  assert.equal(server.getRoomCount(), 2);
  assert.equal(sweepCreated, 1, 'opening a second room must reuse the single armed sweep timer');

  // 4) Close first room: second room keeps timer armed
  a.socket.close(1000);
  await a.closed;
  for (let i = 0; i < 100 && server.getRoomCount() > 1; i++) await delay(5);
  assert.equal(server.getRoomCount(), 1);
  assert.equal(activeSweepHandles.size, 1, 'sweep timer must remain armed while another room is active');

  // 5) Close last room: timer disarms immediately back to 0 Hz
  b.socket.close(1000);
  await b.closed;
  for (let i = 0; i < 100 && server.getRoomCount() > 0; i++) await delay(5);
  assert.equal(server.getRoomCount(), 0);
  assert.equal(sweepCleared, 1, 'closing last room must clearInterval on the sweep timer');
  assert.equal(activeSweepHandles.size, 0);

  const wakeupsAfterIdle = sweepWakeups;
  await delay(650);
  assert.equal(sweepWakeups, wakeupsAfterIdle, 'disarmed server must fire 0 wakeups after last room closes');

  // 6) Re-open a room after idle: timer re-arms cleanly and server.close() disarms it
  const c = await connectPeer(server, { roomCode: 'IDLE03' });
  assert.equal(server.getRoomCount(), 1);
  assert.equal(sweepCreated, 2, 're-opening a room after idle must re-arm the sweep timer');
  assert.equal(activeSweepHandles.size, 1);

  await server.close();
  await c.closed;
  assert.equal(activeSweepHandles.size, 0, 'server.close() must leave 0 active sweep timers');
});

test('createNoodleReceiptOutbox.hasCapacity() sweeps expired 24h receipts even while sweep timer is disarmed', () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  let now = 1_000_000;
  const outbox = createNoodleReceiptOutbox(() => now);
  const threshold = 4096 - NOODLE_STATIONS.length; // 4092

  // Fill up to and past the capacity guard (4093 pending receipts at t = now)
  for (let i = 0; i < threshold; i++) {
    outbox.enqueue({ id: `old:${i}`, actorId: `actor-${i}` }, null);
  }
  assert.equal(outbox.hasCapacity(), true, 'at exact threshold, one more shift still fits');

  outbox.enqueue({ id: 'old:overflow', actorId: 'actor-overflow' }, null);
  assert.equal(outbox.size(), threshold + 1);
  assert.equal(outbox.hasCapacity(), false, 'must report full before 24h TTL expires');

  // 1 ms before 24h expiry: still full
  now += DAY_MS - 1;
  assert.equal(outbox.hasCapacity(), false, 'receipts 1ms before expiry must remain counted');
  assert.equal(outbox.size(), threshold + 1);

  // Advance past 24h WITHOUT ever invoking outbox.sweep() externally (0 Hz idle server):
  now += 1;
  assert.equal(outbox.hasCapacity(), true, 'hasCapacity() must sweep expired 24h receipts synchronously');
  assert.equal(outbox.size(), 0, 'all expired receipts must be purged by hasCapacity()');

  // Partial expiry: old receipts expire while a newer receipt added mid-window is preserved
  const start = now;
  for (let i = 0; i < threshold; i++) {
    outbox.enqueue({ id: `batch1:${i}`, actorId: 'a' }, null);
  }
  now = start + DAY_MS / 2;
  outbox.enqueue({ id: 'batch2:fresh', actorId: 'b' }, null);
  assert.equal(outbox.hasCapacity(), false);

  now = start + DAY_MS;
  assert.equal(outbox.hasCapacity(), true);
  assert.equal(outbox.size(), 1, 'fresh unexpired receipt must survive partial sweep');
});

test('src/app.mjs tick() calls window.matchMedia 0 times during gameplay and uses hoisted MediaQueryList on welcome', () => {
  const simStage = sliceApp('function tick(rafTimestamp){', "  frameScheduler.runStage('present',");
  const runnable = `${simStage}\n  } finally {}\n}\ntick;`;

  function runTickScenario({ started, hudMotionMediaQuery, matchMediaMatches = false, frames = 600 }) {
    let matchMediaCalls = 0;
    let worldUpdates = 0;
    let now = 1000;
    const noop = () => {};
    const ctx = {
      tickFrame: 0,
      appSuspended: false,
      graphicsPaused: false,
      notifyFirstWorldFrame: noop,
      frameScheduler: { beginFrame: noop, runStage: (_name, fn) => fn() },
      performance: { now: () => now, mark: noop },
      last: now,
      window: {
        matchMedia(query) {
          matchMediaCalls++;
          assert.equal(query, '(prefers-reduced-motion: reduce)');
          return { matches: matchMediaMatches };
        },
      },
      session: { started },
      welcomeStreaming: false,
      manualSimulation: false,
      explorationVisible: () => true,
      $: () => ({ open: false }),
      friendsPanel: null,
      audioInForeground: () => false,
      stepTaxi: noop,
      activities: null,
      preparedFood: null,
      world: {
        getTravelState: () => ({ mobility: { mode: 'walk' }, blocked: null }),
        update() { worldUpdates++; },
        getDeliveryEvidence: () => null,
      },
      taxiPassenger: false,
      startup: { has: () => true, mark: noop },
      stepDriverJob: noop,
      scooterSession: null,
      runActorFrame,
      input: { consumeFrame: (s, e) => [{ dt: (e - s) / 1000, input: {} }] },
      syncMotionActivity: noop,
      deliveryNavGen: 0,
      economyCodes: { INVALID_RIDE_EVIDENCE: 'INV' },
      deliveryFeedback: undefined,
      phoneEconomy: null,
      sharedTransition: undefined,
      sharedEndAt: undefined,
      reportScooterResult: p => p,
      settleSharedScooter: () => Promise.resolve({ ok: true }),
      Date,
    };
    if (hudMotionMediaQuery !== undefined) ctx.hudMotionMediaQuery = hudMotionMediaQuery;
    const tickFn = runInNewContext(runnable, ctx);
    for (let f = 0; f < frames; f++) {
      now += 1000 / 60;
      tickFn(now);
    }
    return { matchMediaCalls, worldUpdates };
  }

  // 1) Active gameplay (600 frames = 10s @ 60 FPS): 0 window.matchMedia() calls even without hudMotionMediaQuery
  const gameplay = runTickScenario({ started: true, frames: 600 });
  assert.equal(gameplay.matchMediaCalls, 0);
  assert.equal(gameplay.worldUpdates, 600);

  // 2) Welcome screen with hoisted MediaQueryList (matches: false): 0 per-frame matchMedia() calls, sim runs
  const welcomeNormal = runTickScenario({ started: false, hudMotionMediaQuery: { matches: false }, frames: 120 });
  assert.equal(welcomeNormal.matchMediaCalls, 0);
  assert.equal(welcomeNormal.worldUpdates, 120);

  // 3) Welcome screen with hoisted MediaQueryList (matches: true): 0 per-frame matchMedia() calls, static cover pauses sim
  const welcomeReduced = runTickScenario({ started: false, hudMotionMediaQuery: { matches: true }, frames: 120 });
  assert.equal(welcomeReduced.matchMediaCalls, 0);
  assert.equal(welcomeReduced.worldUpdates, 0);

  // 4) Welcome screen fallback without hoisted MediaQueryList: respects window.matchMedia
  const welcomeFallback = runTickScenario({ started: false, matchMediaMatches: true, frames: 3 });
  assert.equal(welcomeFallback.matchMediaCalls, 3);
  assert.equal(welcomeFallback.worldUpdates, 0);
});

test('src/app.mjs sharedRideMeterTimer skips hidden-tab DOM/vehicle work with zero billing drift and immediate visibilitychange refresh', () => {
  function createHarness({ mode }) {
    const timers = new Map();
    const nodes = [];
    const noop = () => {};
    let now = 10_000;
    let seq = 0;
    let closePhoneCb = null;
    let visibilityCb = null;
    let meterUpdateCalls = 0;
    let nearestVehicleCalls = 0;
    let dirWriteCalls = 0;
    let nearestDistance = 42;

    const dirEl = {
      _text: '',
      get textContent() { return this._text; },
      set textContent(v) { dirWriteCalls++; this._text = v; },
    };
    const doc = {
      hidden: false,
      createElement() {
        const el = { dataset: {}, append: noop, setAttribute: noop, isConnected: true };
        nodes.push(el);
        return el;
      },
    };
    const shell = { open: true, removeAttribute: noop };
    const phoneEconomy = mode === 'ride'
      ? { sharedRide: { kind: 'shared-bike', rideId: 'bike-1', startedAt: now } }
      : { sharedRide: null };

    const wrappedUi = {
      ...mobilitySheetUi,
      updateSharedRideMeter(...args) {
        meterUpdateCalls++;
        return mobilitySheetUi.updateSharedRideMeter(...args);
      },
      formatNearestDockText(nearest, t) {
        return mobilitySheetUi.formatNearestDockText(nearest, t);
      },
    };

    const visMatch = appSource.match(/  listen\(document,'visibilitychange',\(\)=>\{\r?\n    if\(document\.hidden\)\{invalidateEntryModuleWarmup\('hidden'\);[\s\S]*?(?=\r?\n  listen\(window,'beforeunload')/);
    assert.ok(visMatch, 'missing visibilitychange listener in src/app.mjs');
    const visBlock = visMatch[0];
    const open = runInNewContext([
      sliceApp('let sharedTransition,sharedEndAt,sharedRideMeterTimer', 'let fishingLoadout'),
      sliceApp("listen(shell,'close',()=>{", "listen(window,'resize'"),
      visBlock,
      "()=>{const appId='shared-ride';",
      sliceApp("if(appId==='shared-ride'){", "if(appId==='taxi'){"),
      '}',
    ].join('\n'), {
      shell,
      phoneEconomy,
      mobilitySheetUi: wrappedUi,
      buildSharedRideSheet(d, opts) {
        const sheet = mobilitySheetUi.buildSharedRideSheet(d, opts);
        sheet.querySelector = sel => (sel === '[data-shared-ride-direction]' ? dirEl : null);
        return sheet;
      },
      document: doc,
      content: { replaceChildren: noop },
      t: x => x,
      Date: { now: () => now },
      scooterSession: null,
      route: null,
      nearVehicleShop: () => false,
      world: {
        getSharedRideCandidate: noop,
        getNearestVehicle() {
          nearestVehicleCalls++;
          return { distance: nearestDistance, direction: '北' };
        },
        getState: () => ({ mobility: { mode: mode === 'ride' ? 'bike' : 'walk' } }),
        getTravelState: () => ({ mobility: { mode: mode === 'ride' ? 'bike' : 'walk' } }),
      },
      setInterval(fn, ms) { timers.set(++seq, { fn, ms }); return seq; },
      clearInterval: id => timers.delete(id),
      listen(el, type, fn) {
        if (el === shell && type === 'close') closePhoneCb = fn;
        if (el === doc && type === 'visibilitychange') visibilityCb = fn;
      },
      dismissDeliveryCompletedBanner: noop,
      overlays: null,
      syncModalOverlay: noop,
      phoneOS: { collapse: noop, setUnfolded: noop, goHome: noop },
      explorationVisible: () => false,
      invalidateEntryModuleWarmup: noop,
      breakWalk: noop,
      stopMapDrawing: noop,
      release: noop,
      saveProgress: noop,
      drawMap: noop,
      graphicsPaused: false,
      appSuspended: false,
      syncAudioActivity: noop,
      syncStreetPlay: noop,
      performance: { now: () => now },
      lastStreetHud: 0,
    });

    return {
      doc,
      timers,
      phoneEconomy,
      open() { shell.open = true; open(); },
      close() { shell.open = false; closePhoneCb(); },
      setDistance(d) { nearestDistance = d; },
      advanceAndTick(count) {
        const [{ fn, ms }] = [...timers.values()];
        for (let i = 0; i < count; i++) {
          now += ms;
          fn();
        }
      },
      setHidden(hidden) {
        doc.hidden = hidden;
        visibilityCb();
      },
      resetCounts() {
        meterUpdateCalls = 0;
        nearestVehicleCalls = 0;
        dirWriteCalls = 0;
      },
      counts: () => ({ meterUpdateCalls, nearestVehicleCalls, dirWriteCalls }),
      elapsedText: () => nodes.find(el => el.dataset.rideDuration)?.textContent ?? '',
      feeText: () => nodes.find(el => el.dataset.rideFee)?.textContent ?? '',
      dirText: () => dirEl.textContent,
    };
  }

  // Case 1: Active shared ride (1000ms interval)
  const ride = createHarness({ mode: 'ride' });
  ride.open();
  assert.match(ride.elapsedText(), /00:00/);
  ride.resetCounts();

  // Hide tab for 10 seconds -> 0 DOM updates while hidden
  ride.setHidden(true);
  ride.advanceAndTick(10);
  assert.equal(ride.counts().meterUpdateCalls, 0, 'hidden tab must skip updateSharedRideMeter DOM updates');
  assert.match(ride.elapsedText(), /00:00/, 'DOM text stays untouched while hidden');

  // Return to tab -> immediate visibilitychange refresh snaps to exact elapsed time (zero drift!)
  ride.setHidden(false);
  assert.equal(ride.counts().meterUpdateCalls, 1, 'visibilitychange must refresh active meter immediately');
  assert.match(ride.elapsedText(), /00:10/, 'elapsed meter must snap to exact Date.now() - startedAt with zero drift');
  const expectedFee = quoteSharedRideFee('shared-bike', 10_000);
  assert.ok(ride.feeText().includes(String(expectedFee)), `fee text "${ride.feeText()}" should reflect ${expectedFee}`);

  // Close phone -> timer and visibility refresh callback cleared cleanly
  ride.close();
  assert.equal(ride.timers.size, 0);
  ride.resetCounts();
  ride.setHidden(false);
  assert.equal(ride.counts().meterUpdateCalls, 0, 'closed sheet must not refresh on subsequent visibilitychange');

  // Case 2: Nearest dock polling (500ms interval)
  const dock = createHarness({ mode: 'dock' });
  dock.open();
  dock.resetCounts();

  // Hide tab for 10 seconds (20 x 500ms ticks) -> 0 getNearestVehicle() scans & 0 DOM writes
  dock.setHidden(true);
  dock.setDistance(18);
  dock.advanceAndTick(20);
  assert.equal(dock.counts().nearestVehicleCalls, 0, 'hidden tab must skip world.getNearestVehicle() scans');
  assert.equal(dock.counts().dirWriteCalls, 0, 'hidden tab must skip direction DOM updates');

  // Return to tab -> immediate visibilitychange refresh scans once and updates dock distance
  dock.setHidden(false);
  assert.equal(dock.counts().nearestVehicleCalls, 1, 'visibilitychange must immediately refresh nearest dock');
  assert.equal(dock.counts().dirWriteCalls, 1);
  assert.match(dock.dirText(), /18/);
});
