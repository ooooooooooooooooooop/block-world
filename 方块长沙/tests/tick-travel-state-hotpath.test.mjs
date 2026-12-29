import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { runActorFrame } from '../src/actor-motion.mjs';
import { createSourceModelKit } from '../src/source-model-sites.mjs';
import { createWorld } from '../src/world.mjs';

const appSource = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');

function testRenderer() {
  return {
    shadowMap: {},
    xr: { enabled: false },
    capabilities: { getMaxAnisotropy: () => 1 },
    state: { buffers: { depth: { getReversed: () => false } } },
    getRenderTarget: () => null,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    getClearColor: color => color.setHex(0),
    render() {},
    setRenderTarget() {},
    clearDepth() {},
    setPixelRatio() {},
    setSize() {},
    dispose() {},
  };
}

function extractTickSimStage() {
  const start = appSource.indexOf('function tick(rafTimestamp){');
  const end = appSource.indexOf("  frameScheduler.runStage('present',", start);
  assert.ok(start >= 0 && end > start, 'Expected tick() sim stage in src/app.mjs');
  return appSource.slice(start, end);
}

test('world.getTravelState().mobility matches world.getState().mobility across walking updates', async t => {
  const gradient = { addColorStop() {} };
  const drawing = new Proxy({}, { get: (obj, key) => obj[key] ?? (() => gradient) });
  const prevDoc = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => drawing }) };
  t.after(() => {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  });

  const terrain = { size: 128, resolution: 17, heights: Array(289).fill(10) };
  const manifest = {
    schemaVersion: 1,
    chunkSize: 128,
    start: { x: 44, z: 64 },
    chunks: {
      '0_0': {
        key: '0_0',
        ix: 0,
        iz: 0,
        terrain,
        roads: [{ id: 1, kind: 'residential', width: 12, walkable: true, points: [[44, 10, 12], [44, 10, 120]] }],
      },
    },
  };
  const sourceModelFactory = options =>
    createSourceModelKit({ ...options, loadModels: async () => ({ catalog: { models: [], sites: [] }, dispose() {} }) });

  const world = await createWorld({
    canvas: { style: {}, ownerDocument: { defaultView: { innerWidth: 800, innerHeight: 600 } }, width: 800, height: 600 },
    manifest,
    rendererFactory: testRenderer,
    sourceModelFactory,
  });
  t.after(world.dispose);

  assert.deepEqual(world.getTravelState().mobility, world.getState().mobility);
  assert.equal(world.getTravelState().mobility.mode, 'walk');

  for (let i = 0; i < 30; i++) {
    world.update(1 / 60, { forward: 1, right: 0 }, true, (i + 1) * 16.67, true);
  }
  assert.deepEqual(world.getTravelState().mobility, world.getState().mobility);
  assert.equal(world.getTravelState().mobility.mode, 'walk');
});

test('src/app.mjs static contract: 60 FPS tick sim stage never calls world.getState() and mobility lookups prefer getTravelState()', () => {
  const simStage = extractTickSimStage();
  assert.doesNotMatch(
    simStage,
    /world\.getState\s*(?:\?\.)?\(/,
    '60 FPS tick() sim stage must not invoke full world.getState()',
  );
  assert.match(
    simStage,
    /preparedFood\?\.until>now[\s\S]*?world\.getTravelState\(\)\.mobility\.mode==='walk'/,
    'Food-boost hot path in tick() must check world.getTravelState().mobility.mode',
  );
  assert.match(
    simStage,
    /sharedEndAt===undefined&&world\.getTravelState\(\)\.mobility\.mode==='walk'/,
    'Shared-ride settlement check in tick() must check world.getTravelState().mobility.mode',
  );
  // Ensure no standalone direct world.getState().mobility.mode remains outside fallback expressions
  const bareMobilityLookups = appSource.match(/(?<!\?\?\s*)world\.getState\(\)\.mobility\b/g) ?? [];
  assert.deepEqual(
    bareMobilityLookups,
    [],
    `Unexpected direct world.getState().mobility lookup(s): ${bareMobilityLookups.join(', ')}`,
  );
  // Ensure renderSharedRide prefers getTravelState before getState
  assert.doesNotMatch(
    appSource,
    /world\.getState\?\.\(\)\.mobility\?\?world\.getTravelState/,
    'Shared-ride sheet must check getTravelState() before falling back to getState()',
  );
});

test('60 FPS tick() sim stage makes 0 world.getState() calls across 600 frames during active food boost and shared ride', () => {
  const simStage = extractTickSimStage();
  const runnable = `${simStage}\n  } finally {}\n}\ntick;`;

  function runScenario({ mode, preparedFood = null, sharedRide = null, controls = {}, frames = 600, switchToWalkAt = -1 }) {
    let currentMode = mode;
    let getStateCalls = 0;
    let getTravelStateCalls = 0;
    let updateCalls = 0;
    let boostedSteps = 0;
    let settledRides = 0;
    let now = 1000;
    const noop = () => {};

    const world = {
      getState() {
        getStateCalls++;
        return { mobility: { mode: currentMode }, blocked: null };
      },
      getTravelState() {
        getTravelStateCalls++;
        return { mobility: { mode: currentMode }, blocked: null };
      },
      update(_step, movement) {
        updateCalls++;
        if (movement?.walkSpeedBoost) boostedSteps++;
      },
      getDeliveryEvidence: () => null,
    };

    const ctx = {
      tickFrame: 0,
      appSuspended: false,
      graphicsPaused: false,
      notifyFirstWorldFrame: noop,
      frameScheduler: { beginFrame: noop, runStage: (_name, fn) => fn() },
      performance: { now: () => now, mark: noop },
      last: now,
      window: { matchMedia: () => ({ matches: false }) },
      session: { started: true },
      welcomeStreaming: false,
      manualSimulation: false,
      explorationVisible: () => true,
      $: () => ({ open: false }),
      friendsPanel: null,
      audioInForeground: () => false,
      stepTaxi: noop,
      activities: null,
      preparedFood,
      world,
      taxiPassenger: false,
      startup: { has: () => true, mark: noop },
      stepDriverJob: noop,
      scooterSession: null,
      runActorFrame,
      input: {
        consumeFrame: (start, end) => [{ dt: (end - start) / 1000, input: controls }],
      },
      syncMotionActivity: noop,
      deliveryNavGen: 0,
      economyCodes: { INVALID_RIDE_EVIDENCE: 'INVALID' },
      deliveryFeedback: undefined,
      phoneEconomy: sharedRide ? { sharedRide } : null,
      sharedTransition: undefined,
      sharedEndAt: undefined,
      reportScooterResult: p => p,
      settleSharedScooter: () => {
        settledRides++;
        return Promise.resolve({ ok: true });
      },
      Date,
    };

    const tickFn = runInNewContext(runnable, ctx);
    for (let frame = 0; frame < frames; frame++) {
      if (frame === switchToWalkAt) currentMode = 'walk';
      now += 1000 / 60;
      tickFn(now);
    }
    return { getStateCalls, getTravelStateCalls, updateCalls, boostedSteps, settledRides };
  }

  // 1) Active food boost while walking forward (600 frames = 10s @ 60 FPS)
  const foodWalk = runScenario({
    mode: 'walk',
    preparedFood: { until: 1e9, walkSpeedBoost: 1.25 },
    controls: { forward: 1, right: 0, run: false },
  });
  assert.equal(foodWalk.getStateCalls, 0);
  assert.equal(foodWalk.getTravelStateCalls, 600);
  assert.equal(foodWalk.boostedSteps, 600);

  // 2) Active food boost while riding: boost must NOT apply, still 0 getState() calls
  const foodRide = runScenario({
    mode: 'ride',
    preparedFood: { until: 1e9, walkSpeedBoost: 1.25 },
    controls: { forward: 1, right: 0, run: false },
  });
  assert.equal(foodRide.getStateCalls, 0);
  assert.equal(foodRide.getTravelStateCalls, 600);
  assert.equal(foodRide.boostedSteps, 0);

  // 3) Active shared ride: 600 frames riding -> 0 getState(), 0 settlements; then dismount settles once
  const shared = runScenario({
    mode: 'ride',
    sharedRide: { rideId: 'shared-1', kind: 'shared-ebike', startedAt: 0 },
    frames: 601,
    switchToWalkAt: 600,
  });
  assert.equal(shared.getStateCalls, 0);
  assert.equal(shared.getTravelStateCalls, 601);
  assert.equal(shared.settledRides, 1);
});

test('non-tick pure mobility checks (taxiAction board & afterRideToggle) use getTravelState() with 0 getState() calls', () => {
  const taxiStart = appSource.indexOf('function taxiAction(action){');
  const taxiEnd = appSource.indexOf('function stepTaxi(dt){', taxiStart);
  assert.ok(taxiStart >= 0 && taxiEnd > taxiStart);

  let getStateCalls = 0;
  let getTravelStateCalls = 0;
  let boarded = false;
  const world = {
    getState() {
      getStateCalls++;
      return { mobility: { mode: 'walk' } };
    },
    getTravelState() {
      getTravelStateCalls++;
      return { x: 10, y: 1, z: 10, mobility: { mode: 'walk', speed: 0, stopReason: null } };
    },
    stopMovement() {},
  };

  const taxiAction = runInNewContext(`${appSource.slice(taxiStart, taxiEnd)}\ntaxiAction;`, {
    taxiReceipt: null,
    taxiSession: {
      snapshot: () => ({ status: boarded ? 'riding' : 'boarding', position: { x: 10, y: 1, z: 10 } }),
      board() { boarded = true; },
    },
    taxiError: null,
    activityAllowed: () => true,
    world,
    toast() {},
    t: s => s,
    input: { clear() {} },
    cancelRoute() {},
    activities: { enter() {} },
    taxiPassenger: false,
  });
  assert.equal(taxiAction('taxi-board'), true);
  assert.equal(boarded, true);
  assert.equal(getStateCalls, 0);
  assert.equal(getTravelStateCalls, 1);

  const afterStart = appSource.indexOf('function afterRideToggle(result){');
  const afterEnd = appSource.indexOf('function settleSharedScooter(', afterStart);
  assert.ok(afterStart >= 0 && afterEnd > afterStart);
  let syncedMobility = null;
  const afterRideToggle = runInNewContext(`${appSource.slice(afterStart, afterEnd)}\nafterRideToggle;`, {
    cancelRoute() {},
    dismissDeliveryCompletedBanner() {},
    input: { clear() {} },
    trail: { breakSegment() {} },
    lastWalkPosition: null,
    world,
    syncBikeControls(m) { syncedMobility = m; },
    syncMotionActivity() {},
    toast() {},
    t: s => s,
  });
  afterRideToggle({ accepted: true });
  assert.deepEqual(syncedMobility, { mode: 'walk', speed: 0, stopReason: null });
  assert.equal(getStateCalls, 0);
  assert.equal(getTravelStateCalls, 2);
});
