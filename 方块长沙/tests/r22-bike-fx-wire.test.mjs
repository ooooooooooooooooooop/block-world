import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { classifyRideBand } from '../src/bike-motion.mjs';
import { createDefaultVehicleMotion } from '../src/scooter-contract.mjs';
import { createVehicleModel } from '../src/vehicle-models.mjs';
import { createWorldBike } from '../src/world-bike.mjs';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function createWorldHarness({
  vehicleKind = 'scooter',
  speed = 6,
  weather = 'clear',
  roadWetness = undefined,
  patchMetadata = null,
  restricted = false,
  bike = null,
  onBikeBell = null,
  mode = 'ride',
} = {}) {
  const player = { x: 0, y: 0, groundY: 0, z: 0, yaw: 0, safe: { x: 0, y: 0, z: 0 } };
  const mobility = {
    ...createDefaultVehicleMotion(vehicleKind),
    vehicleKind,
    mode,
    speed,
    phase: 0,
    distanceRidden: 0,
  };
  const bikeState = {
    weather,
    roadWetness,
    spatialRevision: 0,
    moveVelocity: { x: 0, z: 0 },
    facadeGlowCurrent: 0.4,
    bellAt: -Infinity,
    photoMode: false,
    activeConversation: false,
  };
  const notices = [];
  const poses = [];
  const fallbackBike = {
    root: { visible: false, position: { x: 0, y: 0, z: 0, set(x, y, z) { Object.assign(this, { x, y, z }); } }, rotation: { y: 0 } },
    unpark() {},
    park() {},
    update(pose) { poses.push(pose); },
  };
  const activeBike = bike ?? fallbackBike;
  const wrappedBike = bike
    ? {
        root: bike.root,
        unpark: () => bike.unpark(),
        park: () => bike.park(),
        update: pose => {
          poses.push(pose);
          return bike.update(pose);
        },
      }
    : activeBike;

  const allowedPatch = {
    a: [-100, 0, -100],
    b: [100, 0, -100],
    c: [0, 0, 150],
    metadata: patchMetadata ?? { rideBand: classifyRideBand({ kind: 'residential' }) },
  };
  const deniedPatch = {
    ...allowedPatch,
    metadata: { rideBand: classifyRideBand({ kind: 'steps' }) },
  };
  const entry = {
    walkSurfaceIndex: { footprintPatches: () => [restricted ? deniedPatch : allowedPatch] },
    water: [],
  };

  const world = createWorldBike({
    supportOwners: () => [entry],
    inWuyiApron: () => false,
    isGroundPatch: () => false,
    wuyiApronRide: null,
    pointInPolygon: () => false,
    waterHeightAt: () => -10,
    clamp,
    findEntry: () => entry,
    withinBounds: () => true,
    bounds: { minX: -100, maxX: 100, minZ: -100, maxZ: 100 },
    chunkBoundary: () => ({ code: 'chunk-loading' }),
    keyAt: () => '0_0',
    bodyFootprintFits: () => true,
    sweepActors: () => false,
    entries: new Map([['0_0', entry]]),
    segmentHitsFurniture: () => false,
    buildingAt: () => false,
    mobility,
    emitNotice: (message, details) => notices.push({ message, details }),
    player,
    refreshActorBodies: () => [],
    traceWalk: (from, to) => ({ allowed: true, last: { ...to, y: from.y } }),
    walkStep: (_a, b) => ({ blocked: false, y: 0, ...b }),
    standingSupport: () => true,
    ACTOR_HEIGHT: 1.75,
    ACTOR_BODY: { radius: 0.35, gap: 0.05, height: 1.75 },
    bike: wrappedBike,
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
    riding: () => mobility.mode !== 'walk',
    size: 128,
    chunkSources: {},
    loadChunkKey() {},
    bodyHeading: Math.atan2,
    bikeState,
    onBikeBell,
  });

  return { world, player, mobility, bikeState, notices, poses };
}

test('updateBike wires speed, braking, wetness, roadSurface, and turnSignal into real vehicle feedback fx with 0 PointLights', t => {
  const model = createVehicleModel('scooter');
  t.after(model.dispose);
  const { world, mobility, bikeState, poses } = createWorldHarness({
    vehicleKind: 'scooter',
    speed: 6,
    weather: 'rain',
    roadWetness: 0.85,
    patchMetadata: {
      roadSurface: 'avenue',
      rideBand: classifyRideBand({ kind: 'primary' }),
    },
    bike: model,
  });

  // 1. Cruising in rain on valid paved road -> brake lamp off, wet spray active, steer-fallback ready.
  world.updateBike(1 / 30, { forward: 1, right: 0 });
  const cruisePose = poses.at(-1);
  assert.equal(cruisePose.braking, false);
  assert.equal(cruisePose.roadSurface, 'avenue');
  assert.equal(cruisePose.turnSignal, null);
  assert.ok(cruisePose.wetness >= 0.84 && cruisePose.wetness <= 0.86);
  assert.ok(cruisePose.speed > 2);

  const cruiseFx = model.getFeedbackState();
  assert.equal(cruiseFx.wiring.braking, 'explicit');
  assert.equal(cruiseFx.wiring.wetness, 'explicit');
  assert.equal(cruiseFx.wiring.roadSurface, 'explicit');
  assert.equal(cruiseFx.braking, false);
  assert.equal(cruiseFx.sprayActive, true);
  assert.equal(cruiseFx.counts.pointLights, 0);
  assert.equal(model.root.getObjectByName('fx-brake-lamps').visible, false);
  assert.equal(model.root.getObjectByName('fx-wet-spray').visible, true);

  // 2. Explicit brake input -> brake lamp illuminates via emissive (0 PointLights).
  world.updateBike(1 / 30, { forward: 0, brake: true });
  assert.equal(poses.at(-1).braking, true);
  assert.equal(model.getFeedbackState().braking, true);
  assert.equal(model.root.getObjectByName('fx-brake-lamps').visible, true);
  assert.ok(model.root.getObjectByName('fx-brake-lamps').material.emissiveIntensity > 1);

  // 3. Reverse/backpedal (forward < 0) also activates braking.
  world.updateBike(1 / 30, { forward: -1 });
  assert.equal(poses.at(-1).braking, true);
  assert.equal(model.getFeedbackState().braking, true);

  // 4. Stopping mode (dismount deceleration) also activates braking.
  mobility.mode = 'stopping';
  mobility.speed = 4;
  world.updateBike(1 / 30, { forward: 0 });
  assert.equal(poses.at(-1).braking, true);
  assert.equal(model.getFeedbackState().braking, true);

  // 5. Explicit turnSignal passes through as explicit; omitted turnSignal falls back to steer.
  mobility.mode = 'ride';
  world.updateBike(1 / 30, { forward: 1, right: 0, turnSignal: 'right' });
  assert.equal(poses.at(-1).turnSignal, 'right');
  assert.equal(model.getFeedbackState().turnSignal, 'right');
  assert.equal(model.getFeedbackState().wiring.turnSignal, 'explicit');

  for (let i = 0; i < 6; i++) {
    world.updateBike(1 / 30, { forward: 1, right: -1 });
  }
  assert.equal(poses.at(-1).turnSignal, null);
  assert.equal(model.getFeedbackState().wiring.turnSignal, 'steer-fallback');
  assert.equal(model.getFeedbackState().turnSignal, 'left');

  // 6. Drying road stops spray immediately.
  bikeState.weather = 'clear';
  bikeState.roadWetness = 0;
  world.updateBike(1 / 30, { forward: 1, right: 0 });
  assert.equal(model.getFeedbackState().sprayActive, false);
  assert.equal(model.root.getObjectByName('fx-wet-spray').visible, false);
});

test('non-road surfaces classify as offroad and suppress wet-road spray', t => {
  const model = createVehicleModel('bike');
  t.after(model.dispose);
  const { world, poses } = createWorldHarness({
    vehicleKind: 'bike',
    speed: 5,
    weather: 'rain',
    roadWetness: 1,
    patchMetadata: {
      surface: 'grass',
      rideBand: classifyRideBand({ kind: 'footway' }),
    },
    bike: model,
  });

  world.updateBike(1 / 30, { forward: 1, right: 0 });
  assert.equal(poses.at(-1).roadSurface, 'offroad');
  const fx = model.getFeedbackState();
  assert.equal(fx.validRoadSurface, false);
  assert.equal(fx.sprayActive, false);
  assert.equal(model.root.getObjectByName('fx-wet-spray').visible, false);
});

test('mountBike emits vehicle-specific notice while preserving bike-mount code', () => {
  const scooterHarness = createWorldHarness({ vehicleKind: 'scooter', mode: 'walk', speed: 0 });
  assert.equal(scooterHarness.world.mountBike(0), true);
  assert.deepEqual(scooterHarness.notices.at(-1), {
    message: '滴，电驴已启动',
    details: { code: 'bike-mount' },
  });
  assert.equal(scooterHarness.poses.at(-1).braking, false);
  assert.equal(scooterHarness.poses.at(-1).roadSurface, 'street');

  const bikeHarness = createWorldHarness({ vehicleKind: 'bike', mode: 'walk', speed: 0 });
  assert.equal(bikeHarness.world.mountBike(0), true);
  assert.deepEqual(bikeHarness.notices.at(-1), {
    message: '滴，共享单车已解锁',
    details: { code: 'bike-mount' },
  });
});

test('ringBikeBell supports optional onBikeBell callback without affecting default callers', () => {
  // Default caller (like world.mjs / app.mjs): no onBikeBell injected.
  const defaultHarness = createWorldHarness({ vehicleKind: 'bike', mode: 'ride' });
  assert.equal(defaultHarness.world.ringBikeBell(), true);
  assert.equal(defaultHarness.world.ringBikeBell(), false);

  // Standalone caller with factory-level onBikeBell.
  const bellEvents = [];
  const standalone = createWorldHarness({
    vehicleKind: 'scooter',
    mode: 'ride',
    onBikeBell: event => bellEvents.push(event),
  });
  assert.equal(standalone.world.ringBikeBell(), true);
  assert.equal(bellEvents.length, 1);
  assert.equal(bellEvents[0].vehicleKind, 'scooter');

  // Cooldown suppresses duplicate callback.
  assert.equal(standalone.world.ringBikeBell(), false);
  assert.equal(bellEvents.length, 1);

  // Photo mode and non-ride mode suppress callback.
  standalone.bikeState.bellAt = -Infinity;
  standalone.bikeState.photoMode = true;
  assert.equal(standalone.world.ringBikeBell(), false);
  assert.equal(bellEvents.length, 1);

  standalone.bikeState.photoMode = false;
  standalone.mobility.mode = 'walk';
  assert.equal(standalone.world.ringBikeBell(), false);
  assert.equal(bellEvents.length, 1);

  // Per-call override callback works independently.
  standalone.mobility.mode = 'ride';
  const overrideEvents = [];
  assert.equal(standalone.world.ringBikeBell({ onBikeBell: event => overrideEvents.push(event) }), true);
  assert.equal(overrideEvents.length, 1);
  assert.equal(bellEvents.length, 1);
});

test('world-bike.mjs keeps 0 PointLights and UTF-8 without BOM', () => {
  const filePath = path.resolve('src/world-bike.mjs');
  const raw = fs.readFileSync(filePath);
  assert.equal(raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf, false, 'must be UTF-8 without BOM');
  const source = raw.toString('utf8');
  assert.equal(/\bPointLight\b/.test(source), false, 'must not add PointLight');
});
