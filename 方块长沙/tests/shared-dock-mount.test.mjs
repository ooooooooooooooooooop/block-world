import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { createWorldBike } from '../src/world-bike.mjs';
import { createWorld } from '../src/world.mjs';
import { createSourceModelKit } from '../src/source-model-sites.mjs';
import { createEconomyState, startSharedRide, settleSharedRide } from '../src/economy-core.mjs';
import worldManifest from '../data/world-manifest.json' with { type: 'json' };
import streetLife from '../data/street-life.json' with { type: 'json' };

function createBikeHarness({
  stepY = 10.0,
  stepBlocked = false,
  finalY = stepY,
  supportVerticalDelta = 0,
  actors = [],
  hitFurniture = false,
  hitBuilding = false,
  withinWorldBounds = true,
  hasChunkEntry = true,
  chunkCode = 'chunk-unavailable',
} = {}) {
  const player = {
    x: 0, y: 10, groundY: 10, z: 0, yaw: 0,
    jumpOffset: 0, jumpVelocity: 0, jumpWasDown: false,
    safe: { x: 0, y: 10, z: 0 },
  };
  const mobility = {
    mode: 'walk', vehicleKind: 'bike', heading: 0, speed: 0,
    stopReason: null, parked: null, lean: 0, steer: 0, phase: 0,
    pitch: 0, motionPitch: 0, pitchRate: 0, groundPitch: 0,
    stunt: 'none', stuntPhase: 0, slip: 0, recovery: 0,
    wheelieHold: 0, wheelieSpent: false, distanceRidden: 0,
  };
  const bikeState = {
    photoMode: false, activeConversation: false, weather: 'clear',
    roadWetness: 0, moveVelocity: { x: 0, z: 0 },
    afterDismount: null, rideLookahead: null, blocked: null,
    facadeGlowCurrent: 0, suppressJump: false,
  };
  const flatPatch = {
    a: [-50, 10, -50], b: [50, 10, -50], c: [0, 10, 50],
    metadata: {
      rideBands: [{ allowed: true, speedLimit: 6, sprintLimit: 8 }],
      roadSurface: 'asphalt',
    },
  };
  const entry = {
    key: '0_0',
    walkSurfaceIndex: { footprintPatches: () => [flatPatch] },
    water: [],
    dryGroundRegions: [],
  };
  const notices = [];
  const wb = createWorldBike({
    supportOwners: () => (hasChunkEntry ? [entry] : []),
    inWuyiApron: () => false,
    isGroundPatch: () => true,
    wuyiApronRide: { allowed: true, speedLimit: 6, sprintLimit: 8 },
    pointInPolygon: () => false,
    waterHeightAt: () => -10,
    clamp: (v, lo, hi) => Math.max(lo, Math.min(hi, v)),
    findEntry: () => (hasChunkEntry ? entry : null),
    withinBounds: () => withinWorldBounds,
    bounds: { minX: -100, maxX: 100, minZ: -100, maxZ: 100 },
    chunkBoundary: () => ({ code: chunkCode }),
    keyAt: () => '0_0',
    bodyFootprintFits: () => true,
    sweepActors: (a, b, list) => list.some(act => act.id !== 'player' && act.sweepHit),
    entries: new Map(hasChunkEntry ? [['0_0', entry]] : []),
    segmentHitsFurniture: () => hitFurniture,
    buildingAt: () => hitBuilding,
    mobility,
    emitNotice: (msg, meta) => notices.push({ msg, meta }),
    player,
    refreshActorBodies: () => actors,
    traceWalk: (from, target, { probeStep }) => {
      const mid = { x: (from.x + target.x) / 2, y: from.y, z: (from.z + target.z) / 2 };
      const s1 = probeStep(from, mid);
      if (s1.blocked) return { allowed: false, last: { ...mid, y: s1.y } };
      const s2 = probeStep({ ...mid, y: s1.y }, { ...target, y: s1.y });
      if (s2.blocked) return { allowed: false, last: { ...target, y: s2.y } };
      return { allowed: true, last: { x: target.x, y: finalY, z: target.z } };
    },
    walkStep: () => ({ y: stepY, blocked: stepBlocked }),
    standingSupport: (p, { maxVertical = 0.72, resolvedY } = {}) => {
      if (resolvedY !== undefined) return { y: resolvedY };
      if (supportVerticalDelta > maxVertical) return null;
      return { y: p.y };
    },
    ACTOR_HEIGHT: 1.72,
    ACTOR_BODY: { radius: 0.34, gap: 0.08, height: 1.72 },
    bike: {
      root: { visible: false, position: { x: 0, y: 0, z: 0 }, rotation: { y: 0 } },
      unpark() {}, park() {}, update() {},
    },
    bikeAhead: new Map(),
    inflight: { cancelStale() {} },
    stride: { reset() {} },
    footsteps: [],
    setAutoWalk() {},
    playerMade: {
      root: { position: { copy() {}, set() {} }, rotation: { y: 0 } },
      pose() {},
    },
    onPositionReset() {},
    notifyState() {},
    riding: () => mobility.mode === 'ride',
    size: 1024,
    chunkSources: new Map(),
    loadChunkKey() {},
    bodyHeading: () => 0,
    bikeState,
  });
  return { wb, player, mobility, notices };
}

test('bikeLanding keeps default 0.12 tolerance unchanged and accepts explicit shared-dock step tolerance up to 0.35', () => {
  // 0.22m step delta: rejected by default (0.12), accepted with shared-dock 0.35
  const h = createBikeHarness({ stepY: 10.22, finalY: 10.22, supportVerticalDelta: 0.22 });
  assert.equal(h.wb.bikeLanding({ x: 0, y: 10, z: 0 }, 0, 'bike'), null);
  const relaxed = h.wb.bikeLanding({ x: 0, y: 10, z: 0 }, 0, 'bike', { maxVertical: 0.35, maxStepDelta: 0.35 });
  assert.ok(relaxed, 'shared-dock 0.35 tolerance should accept 0.22m curb delta');
  assert.equal(relaxed.y, 10.22);

  // trace.last.y > maxStepDelta must also be rejected even if probeStep passed
  const drift = createBikeHarness({ stepY: 10.10, finalY: 10.38, supportVerticalDelta: 0.05 });
  assert.equal(drift.wb.bikeLanding({ x: 0, y: 10, z: 0 }, 0, 'bike', { maxVertical: 0.35, maxStepDelta: 0.35 }), null);

  // 0.36m exceeds 0.35 tolerance and must still be rejected
  const tooHigh = createBikeHarness({ stepY: 10.36, finalY: 10.36, supportVerticalDelta: 0.36 });
  assert.equal(tooHigh.wb.bikeLanding({ x: 0, y: 10, z: 0 }, 0, 'bike', { maxVertical: 0.35, maxStepDelta: 0.35 }), null);
});

test('regular mountBike and finishBikeDismount never relax default tolerances (zero regression)', () => {
  const h = createBikeHarness({ stepY: 10.22, finalY: 10.22, supportVerticalDelta: 0.22 });
  assert.equal(h.wb.mountBike(0), false, 'regular mountBike must reject 0.22m vertical delta');
  assert.equal(h.mobility.mode, 'walk');

  // Even when already riding, regular dismount uses default 0.12 tolerance and rejects 0.22m drop
  h.mobility.mode = 'ride';
  h.mobility.speed = 0;
  assert.equal(h.wb.requestBikeDismount(), false, 'regular dismount must keep strict 0.12 tolerance');
  assert.equal(h.mobility.mode, 'ride');
  assert.equal(h.mobility.stopReason, 'no-dismount');
});

test('relaxed shared-dock tolerance never bypasses obstacle, actor-collision, missing-chunk, or chunk-unavailable', () => {
  const opts = { maxVertical: 0.35, maxStepDelta: 0.35, standingMaxVertical: 0.35 };

  // walkStep blocked (e.g. wall/furniture along landing path)
  const stepWall = createBikeHarness({ stepY: 10.05, stepBlocked: true });
  assert.equal(stepWall.wb.bikeLanding({ x: 0, y: 10, z: 0 }, 0, 'bike', opts), null);

  // bike-obstacle via furniture
  const furn = createBikeHarness({ hitFurniture: true });
  assert.equal(furn.wb.mountBike(0, opts), false);
  assert.equal(furn.wb.bikeProbe({ x: 0, y: 10, z: 0 }, { x: 0, y: 10, z: 0 }, 0, 0, [], { kind: 'bike', collision: { radius: 0.35, height: 1.5 } }).reason, 'bike-obstacle');

  // bike-obstacle via building
  const bldg = createBikeHarness({ hitBuilding: true });
  assert.equal(bldg.wb.mountBike(0, opts), false);

  // actor-collision
  const actorHit = createBikeHarness({
    actors: [{ id: 'npc-1', x: 0, y: 10, z: 0, radius: 0.35, height: 1.72, sweepHit: true }],
  });
  assert.equal(actorHit.wb.mountBike(0, opts), false);

  // chunk-unavailable
  const unavail = createBikeHarness({ hasChunkEntry: false, chunkCode: 'chunk-unavailable' });
  assert.equal(unavail.wb.bikeSite({ x: 0, y: 10, z: 0 }, 0).reason, 'chunk-unavailable');
  assert.equal(unavail.wb.mountBike(0, opts), false);

  // missing-chunk
  const missing = createBikeHarness({ withinWorldBounds: false });
  assert.equal(missing.wb.bikeSite({ x: 0, y: 10, z: 0 }, 0).reason, 'missing-chunk');
  assert.equal(missing.wb.mountBike(0, opts), false);
});

test('zero-balance shared ride is rejected with 0->0 balance and funded ride charges starter fare on settle', () => {
  const zeroState = { ...createEconomyState(), balance: 0 };
  const deniedBike = startSharedRide(zeroState, { operationId: 'op-zero-bike', kind: 'shared-bike', nowMs: 1_700_000_000_000 });
  assert.equal(deniedBike.ok, false);
  assert.equal(deniedBike.code, 'insufficient_funds');
  assert.equal(deniedBike.snapshot.balance, 0);
  assert.equal(deniedBike.snapshot.sharedRide ?? null, null);

  const deniedEbike = startSharedRide(zeroState, { operationId: 'op-zero-ebike', kind: 'shared-ebike', nowMs: 1_700_000_000_000 });
  assert.equal(deniedEbike.ok, false);
  assert.equal(deniedEbike.code, 'insufficient_funds');
  assert.equal(deniedEbike.snapshot.balance, 0);

  const funded = { ...createEconomyState(), balance: 50 };
  const started = startSharedRide(funded, { operationId: 'op-ok-bike', kind: 'shared-bike', nowMs: 1_700_000_000_000 });
  assert.equal(started.ok, true);
  assert.equal(started.snapshot.sharedRide?.kind, 'shared-bike');

  const settled = settleSharedRide(started.snapshot, {
    operationId: 'op-settle-bike',
    rideId: 'op-ok-bike',
    nowMs: 1_700_000_060_000,
    distanceKm: 0.2,
  });
  assert.equal(settled.ok, true);
  assert.ok(settled.snapshot.balance < 50 && settled.snapshot.balance >= 48, 'starter fare should be deducted');
});

async function createRealChunkWorld(t, chunkKey, start) {
  const oldDocument = globalThis.document;
  const drawing = new Proxy({}, { get: (_, key) => key === 'measureText' ? () => ({ width: 20 }) : () => ({ addColorStop() {} }) });
  globalThis.document = { createElement: () => ({ getContext: () => drawing }) };
  t.after(() => { globalThis.document = oldDocument; });

  const chunkData = JSON.parse(fs.readFileSync(new URL(`../data/chunks/${chunkKey}.json`, import.meta.url), 'utf8'));
  const manifest = {
    schemaVersion: 1,
    terrain: worldManifest.terrain,
    chunkSize: worldManifest.chunkSize || 1024,
    start,
    chunks: { [chunkKey]: chunkData },
  };
  const canvas = { style: {}, width: 800, height: 600, ownerDocument: { defaultView: { innerWidth: 800, innerHeight: 600 } } };
  const rendererFactory = () => ({
    shadowMap: {}, xr: { enabled: false }, capabilities: { getMaxAnisotropy: () => 1 },
    state: { buffers: { depth: { getReversed: () => false } } },
    getRenderTarget: () => null, getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0,
    getClearColor: color => color.setHex(0), render() {},
    setRenderTarget() {}, clearDepth() {}, setPixelRatio() {}, setSize() {}, dispose() {},
  });
  const sourceModelFactory = options => createSourceModelKit({ ...options, loadModels: async () => ({ catalog: { models: [], sites: [] }, dispose() {} }) });
  const world = await createWorld({
    canvas, manifest, streetLifeCatalog: streetLife,
    rendererFactory, sourceModelFactory, visualDetails: { renderPages: true },
  });
  t.after(world.dispose);
  return world;
}

test('previously blocked pozi-dock south and juzizhou-dock mount cleanly and ride >=10m; pedestrian-only taiping-dock stays rejected', async t => {
  const worldPozi = await createRealChunkWorld(t, '-4_0', { x: -3120.596, z: 723.924 });
  assert.ok(await worldPozi.restore({ x: -3120.596, z: 723.924, yaw: -1.571 }));
  worldPozi.update(0.1, {});
  const poziCand = worldPozi.getSharedRideCandidate('shared-ebike', 'pozi-dock');
  assert.equal(poziCand?.dockId, 'pozi-dock');
  const poziPrep = worldPozi.prepareRide(poziCand, { mode: 'shared-ebike' });
  assert.equal(poziPrep.ok, true, `pozi-dock south should prepare cleanly: ${poziPrep.reason}`);
  const poziCommit = worldPozi.commitRide(poziPrep.token);
  assert.equal(poziCommit.accepted, true, `pozi-dock south should commit cleanly: ${poziCommit.reason}`);
  const poziStart = worldPozi.getTravelState();
  for (let i = 0; i < 80; i++) worldPozi.update(0.05, { forward: 1 });
  const poziEnd = worldPozi.getTravelState();
  assert.ok(Math.hypot(poziEnd.x - poziStart.x, poziEnd.z - poziStart.z) >= 10, 'pozi-dock south should ride >= 10m');

  // Pedestrian-only taiping-dock must remain rejected (never bypass ride-restricted)
  worldPozi.requestBikeToggle();
  for (let i = 0; i < 40 && worldPozi.getState()?.mobility?.mode !== 'walk'; i++) worldPozi.update(0.05, {});
  assert.ok(await worldPozi.restore({ x: -3303.85, z: 232.0, yaw: 1.57 }));
  worldPozi.update(0.1, {});
  const taipingCand = worldPozi.getSharedRideCandidate('shared-ebike', 'taiping-dock');
  assert.equal(taipingCand?.dockId, 'taiping-dock');
  assert.equal(worldPozi.prepareRide(taipingCand, { mode: 'shared-ebike' }).ok, false, 'pedestrian-only taiping-dock must remain rejected');

  const worldJzz = await createRealChunkWorld(t, '-5_1', { x: -4259.931, z: 1184.294 });
  assert.ok(await worldJzz.restore({ x: -4259.931, z: 1184.294, yaw: 1.57 }));
  worldJzz.update(0.1, {});
  const jzzCand = worldJzz.getSharedRideCandidate('shared-ebike', 'juzizhou-dock');
  assert.equal(jzzCand?.dockId, 'juzizhou-dock');
  const jzzPrep = worldJzz.prepareRide(jzzCand, { mode: 'shared-ebike' });
  assert.equal(jzzPrep.ok, true, `juzizhou-dock should prepare cleanly: ${jzzPrep.reason}`);
  const jzzCommit = worldJzz.commitRide(jzzPrep.token);
  assert.equal(jzzCommit.accepted, true, `juzizhou-dock should commit cleanly: ${jzzCommit.reason}`);
  const jzzStart = worldJzz.getTravelState();
  for (let i = 0; i < 80; i++) worldJzz.update(0.05, { forward: 1 });
  const jzzEnd = worldJzz.getTravelState();
  assert.ok(Math.hypot(jzzEnd.x - jzzStart.x, jzzEnd.z - jzzStart.z) >= 10, 'juzizhou-dock should ride >= 10m');
});
