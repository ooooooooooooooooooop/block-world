import assert from 'node:assert/strict';
import test from 'node:test';
import {
  advanceRoadWetness, bikePrefetchKeys, clampRoadWetness, createRoadWetnessState,
  lerpWetness, resolveRoadWetness, rideSafetyBrake, ROAD_DRYING_SECONDS, ROAD_WETTING_SECONDS,
  stepBike, stepScooter, WET_STEERING_GRIP, BIKE_BRAKING, BIKE_SPEED,
} from '../src/bike-motion.mjs';
import { ACTOR_BODY, sweepActors } from '../src/actor-motion.mjs';
import { createDefaultVehicleMotion, vehicleProfile } from '../src/scooter-contract.mjs';
import { createWorldBike } from '../src/world-bike.mjs';
import { ROAD_DRYING_SECONDS as CITY_ROAD_DRYING_SECONDS } from '../src/city-weather.mjs';
import { classifyRideBand } from '../src/bike-motion.mjs';
import {
  advanceNightMarketPickup, getNightMarketRushWave, isNightMarketRushHour,
  NIGHT_MARKET_MENU, NIGHT_MARKET_RUSH, NIGHT_MARKET_STALL,
  nightMarketRushReward, quoteNightMarketCombo, quoteNightMarketOrder,
  recordNightMarketPickup, settleNightMarketRushReward,
} from '../src/night-market.mjs';

const bikeProfile = vehicleProfile('bike');
const scooterProfile = vehicleProfile('scooter');
const near = { x: NIGHT_MARKET_STALL.x, z: NIGHT_MARKET_STALL.z };
const far = { x: NIGHT_MARKET_STALL.x + 100, z: NIGHT_MARKET_STALL.z };
const reload = state => JSON.parse(JSON.stringify(state));

// ---------------------------------------------------------------------------
// Continuous road wetness physics
// ---------------------------------------------------------------------------

test('road wetness normalizes legacy booleans and continuous [0, 1] values', () => {
  assert.equal(ROAD_DRYING_SECONDS, CITY_ROAD_DRYING_SECONDS);
  assert.ok(ROAD_WETTING_SECONDS > 0 && ROAD_WETTING_SECONDS < ROAD_DRYING_SECONDS);
  assert.equal(resolveRoadWetness(undefined), 0);
  assert.equal(resolveRoadWetness(false), 0);
  assert.equal(resolveRoadWetness(true), 1);
  assert.equal(resolveRoadWetness(0), 0);
  assert.equal(resolveRoadWetness(0.5), 0.5);
  assert.equal(resolveRoadWetness(1), 1);
  assert.equal(resolveRoadWetness({ wet: true }), 1);
  assert.equal(resolveRoadWetness({ wet: 0.25 }), 0.25);
  assert.equal(resolveRoadWetness({ wet: true, roadWetness: 0.25 }), 0.25);
  assert.equal(resolveRoadWetness({ roadWetness: 2 }), 1);
  assert.equal(resolveRoadWetness({ roadWetness: -3 }), 0);
  assert.equal(resolveRoadWetness({ roadWetness: NaN, wet: true }), 1);
  assert.equal(clampRoadWetness(Infinity), 0);
  assert.equal(lerpWetness(9, 7, 0.5), 8);
});

test('continuous roadWetness curves braking and safety braking at 0 / 0.5 / 1.0', () => {
  const drySafety = rideSafetyBrake(bikeProfile, 0);
  const halfSafety = rideSafetyBrake(bikeProfile, 0.5);
  const wetSafety = rideSafetyBrake(bikeProfile, 1);
  assert.equal(drySafety, bikeProfile.braking.safety);
  assert.equal(wetSafety, bikeProfile.braking.safety * bikeProfile.braking.rainFactor);
  assert.ok(drySafety > halfSafety && halfSafety > wetSafety);
  // Legacy booleans stay bit-for-bit compatible with the new numeric path.
  assert.equal(rideSafetyBrake(bikeProfile, true), wetSafety);
  assert.equal(rideSafetyBrake(bikeProfile, false), drySafety);
  assert.equal(rideSafetyBrake(scooterProfile, { wet: true }), rideSafetyBrake(scooterProfile, 1));

  const state = { speed: 10, heading: 0 };
  const brakeAt = wetness => stepBike(state, { brake: true }, 0.05, { roadWetness: wetness }).speed;
  const dry = brakeAt(0), half = brakeAt(0.5), wet = brakeAt(1);
  assert.ok(Math.abs(dry - (10 - BIKE_BRAKING.dry * 0.05)) < 1e-12);
  assert.ok(Math.abs(half - (10 - lerpWetness(BIKE_BRAKING.dry, BIKE_BRAKING.rain, 0.5) * 0.05)) < 1e-12);
  assert.ok(Math.abs(wet - (10 - BIKE_BRAKING.rain * 0.05)) < 1e-12);
  assert.ok(dry < half && half < wet);
  // Legacy wet booleans still produce the previous exact result.
  assert.deepEqual(stepBike(state, { brake: true }, 0.05), stepBike(state, { brake: true }, 0.05, { wet: false }));
  assert.equal(stepBike(state, { brake: true }, 0.05, { wet: true }).speed, wet);

  const safetyStopAt = wetness => stepBike(state, {}, 0.05, { stopping: true, roadWetness: wetness }).speed;
  const stopDry = safetyStopAt(0), stopHalf = safetyStopAt(0.5), stopWet = safetyStopAt(1);
  assert.ok(Math.abs(stopDry - (10 - drySafety * 0.05)) < 1e-12);
  assert.ok(Math.abs(stopHalf - (10 - halfSafety * 0.05)) < 1e-12);
  assert.ok(Math.abs(stopWet - (10 - wetSafety * 0.05)) < 1e-12);
  assert.ok(stopDry < stopHalf && stopHalf < stopWet);

  const scooterState = { ...createDefaultVehicleMotion('scooter'), speed: 10 };
  const scooterBrake = wetness => stepScooter(scooterState, { brake: true }, 0.05, { roadWetness: wetness }).speed;
  const scooterDry = scooterBrake(0), scooterHalf = scooterBrake(0.5), scooterWet = scooterBrake(1);
  assert.ok(Math.abs(scooterDry - 9.5) < 1e-12);
  assert.ok(Math.abs(scooterHalf - (10 - lerpWetness(10, 6.5, 0.5) * 0.05)) < 1e-12);
  assert.ok(Math.abs(scooterWet - 9.675) < 1e-12);
  assert.ok(scooterDry < scooterHalf && scooterHalf < scooterWet);
});

test('wetness continuously tightens steering grip tolerance and top speed', () => {
  const turnBike = wetness => {
    const next = stepBike({ speed: 8, heading: 0 }, { forward: 1, right: 1 }, 1 / 60,
      { roadWetness: wetness, speedLimit: 8 });
    assert.equal(next.speed, 8);
    return next;
  };
  const bikeDry = turnBike(0), bikeHalf = turnBike(0.5), bikeWet = turnBike(1);
  assert.ok(bikeDry.heading > bikeHalf.heading && bikeHalf.heading > bikeWet.heading && bikeWet.heading > 0);
  assert.ok(Math.abs(bikeHalf.heading / bikeDry.heading - lerpWetness(1, WET_STEERING_GRIP, 0.5)) < 1e-9);
  assert.ok(Math.abs(bikeWet.heading / bikeDry.heading - WET_STEERING_GRIP) < 1e-9);

  const turnScooter = wetness => stepScooter({ ...createDefaultVehicleMotion('scooter'), speed: 8 },
    { forward: 1, right: 1 }, 1 / 60, { roadWetness: wetness, speedLimit: 8 });
  const scooterDry = turnScooter(0), scooterHalf = turnScooter(0.5), scooterWet = turnScooter(1);
  assert.ok(scooterDry.heading > scooterHalf.heading && scooterHalf.heading > scooterWet.heading &&
    scooterWet.heading > 0);
  assert.ok(Math.abs(scooterHalf.heading / scooterDry.heading - lerpWetness(1, WET_STEERING_GRIP, 0.5)) < 1e-9);

  const sprint = wetness => {
    let state = { speed: 0, heading: 0 };
    for (let i = 0; i < 7 * 60; i++) state = stepBike(state, { forward: 1, run: true }, 1 / 60, { roadWetness: wetness });
    return state.speed;
  };
  assert.ok(Math.abs(sprint(0) - BIKE_SPEED.sprint) < 1e-9);
  assert.ok(Math.abs(sprint(0.5) - lerpWetness(BIKE_SPEED.sprint, BIKE_SPEED.rain, 0.5)) < 1e-9);
  assert.ok(Math.abs(sprint(1) - BIKE_SPEED.rain) < 1e-9);
});

function simulateBike(hz, seconds, input, options = {}, start = { speed: 0, heading: 0 }) {
  let state = start, distance = 0, x = 0, z = 0;
  for (let i = 0; i < Math.round(hz * seconds); i++) {
    state = stepBike(state, input, 1 / hz, options);
    distance += state.distance; x += state.dx; z += state.dz;
  }
  return { ...state, distance, x, z };
}

function replayScooter(hz, segments, start = {}, options = {}) {
  let motion = { ...createDefaultVehicleMotion('scooter'), ...start };
  let distance = 0, x = 0, z = 0;
  for (const [duration, input] of segments) {
    for (let frame = 0; frame < Math.round(duration * hz); frame++) {
      const next = stepScooter(motion, input, 1 / hz, options);
      motion = next; distance += next.distance; x += next.dx; z += next.dz;
    }
  }
  return { motion, distance, x, z };
}

test('continuous wetness physics agrees across 30 / 60 / 120 FPS within 2%', t => {
  const metricsBike = hz => {
    const launch = simulateBike(hz, 1, { forward: 1 }, { roadWetness: 0.5 });
    const stop = simulateBike(hz, 1, { brake: true }, { roadWetness: 0.5 }, { speed: 10, heading: 0 });
    const turn = simulateBike(hz, 1, { forward: 1, right: 1 }, { roadWetness: 0.5, speedLimit: 8 },
      { speed: 8, heading: 0 });
    return { launchDistance: launch.distance, launchSpeed: launch.speed, stopDistance: stop.distance,
      stopSpeed: stop.speed, turnHeading: turn.heading, turnX: turn.x };
  };
  const metricsScooter = hz => {
    const stop = replayScooter(hz, [[0.8, { brake: true }]], { speed: 10 }, { roadWetness: 0.5 });
    const turn = replayScooter(hz, [[0.6, { forward: 1, right: 1 }]], { speed: 8 }, { roadWetness: 0.5, speedLimit: 8 });
    return { stopDistance: stop.distance, stopSpeed: stop.motion.speed, turnHeading: turn.motion.heading };
  };
  const report = {};
  for (const [name, measure] of [['bike', metricsBike], ['scooter', metricsScooter]]) {
    const reference = measure(120), worst = {};
    for (const hz of [30, 60]) {
      const run = measure(hz);
      for (const [key, referenceValue] of Object.entries(reference)) {
        const error = Math.abs(run[key] - referenceValue);
        const tolerance = Math.max(0.001, 0.02 * Math.abs(referenceValue));
        assert.ok(error <= tolerance, `${name} ${hz} Hz ${key}: ${error} > ${tolerance}`);
        worst[key] = Math.max(worst[key] ?? 0, referenceValue === 0 ? error : error / Math.abs(referenceValue));
      }
    }
    report[name] = { reference, worstRelativeError: worst };
  }
  t.diagnostic(JSON.stringify(report));
});

test('road wetness wets smoothly in rain and dries over ROAD_DRYING_SECONDS', () => {
  let state = createRoadWetnessState();
  assert.equal(state.wetness, 0);
  let rain = advanceRoadWetness(state, { rain: true, dt: 1.5 });
  assert.ok(rain.wetness > 0 && rain.wetness < 1);
  assert.ok(Math.abs(rain.wetness - 0.15625) < 1e-9);
  let wet = advanceRoadWetness(rain, { rain: true, dt: ROAD_WETTING_SECONDS });
  assert.equal(wet.wetness, 1);
  // Frame-rate independence: splitting elapsed time into frames yields the same wetness.
  for (const hz of [30, 60, 120]) {
    let s = createRoadWetnessState();
    for (let i = 0; i < hz * 2; i++) s = advanceRoadWetness(s, { rain: true, dt: 1 / hz });
    assert.ok(Math.abs(s.wetness - advanceRoadWetness(state, { rain: true, dt: 2 }).wetness) < 1e-9);
  }
  const halfDry = advanceRoadWetness(wet, { rain: false, dt: ROAD_DRYING_SECONDS / 2 });
  assert.ok(Math.abs(halfDry.wetness - 0.5) < 1e-9);
  for (const hz of [30, 60, 120]) {
    let s = wet;
    for (let i = 0; i < hz * (ROAD_DRYING_SECONDS / 2); i++) s = advanceRoadWetness(s, { rain: false, dt: 1 / hz });
    assert.ok(Math.abs(s.wetness - 0.5) < 1e-9, `${hz} Hz drying`);
  }
  const dry = advanceRoadWetness(halfDry, { rain: false, dt: ROAD_DRYING_SECONDS });
  assert.equal(dry.wetness, 0);
  // A road caught mid-soak starts drying from its current wetness without a jump.
  const partialDry = advanceRoadWetness(rain, { rain: false, dt: 1 / 120 });
  assert.ok(partialDry.wetness < rain.wetness && partialDry.wetness > rain.wetness - 1e-3);
  // Prefetch horizon grows continuously with wetness.
  const keysAt = roadWetness => bikePrefetchKeys({ x: 0, z: 0 }, { x: 8, z: 0 },
    { size: 64, roadWetness, hasChunk: () => true });
  assert.ok(keysAt(1).length >= keysAt(0).length);
});

function street({ speed = 0, weather = 'clear', roadWetness, vehicleKind = 'scooter' } = {}) {
  const player = { x: 0, y: 0, groundY: 0, z: 0 };
  const mobility = { ...createDefaultVehicleMotion(vehicleKind), speed, vehicleKind, mode: 'ride', phase: 0,
    distanceRidden: 0 };
  const bikeState = { weather, spatialRevision: 0, moveVelocity: { x: 0, z: 0 } };
  if (roadWetness !== undefined) bikeState.roadWetness = roadWetness;
  const allowed = { a: [-100, 0, -100], b: [100, 0, -100], c: [0, 0, 150],
    metadata: { rideBand: classifyRideBand({ kind: 'residential' }) } };
  const entry = { walkSurfaceIndex: { footprintPatches: () => [allowed] } };
  const world = createWorldBike({ player, mobility, bikeState, clamp: (v, a, b) => Math.min(b, Math.max(a, v)),
    supportOwners: () => [entry], findEntry: () => entry, withinBounds: () => true,
    entries: new Map([['street', entry]]), keyAt: () => 0, chunkBoundary: () => ({ code: 'chunk-loading' }),
    pointInPolygon: () => false, inWuyiApron: () => false, bodyFootprintFits: () => true,
    segmentHitsFurniture: () => false, buildingAt: () => false,
    sweepActors, refreshActorBodies: () => [], ACTOR_BODY, ACTOR_HEIGHT: ACTOR_BODY.height,
    riding: () => true, bodyHeading: Math.atan2, emitNotice() {}, bikeAhead: new Map(), chunkSources: {}, size: 128,
    bike: { root: { position: { set() {} }, rotation: {} }, update() {} } });
  return { world, player, mobility, bikeState };
}

test('world-bike wets gradually in rain, dries over ROAD_DRYING_SECONDS and feeds continuous wetness to physics', () => {
  const dryWorld = street();
  assert.equal(dryWorld.world.roadWetness(), 0);

  // Weather-driven wetting / drying through the real update loop.
  const rainWorld = street({ weather: 'rain' });
  for (let i = 0; i < 30; i++) rainWorld.world.updateBike(1 / 30, {});
  assert.ok(rainWorld.world.roadWetness() > 0 && rainWorld.world.roadWetness() < 0.25);
  for (let i = 0; i < 150; i++) rainWorld.world.updateBike(1 / 30, {});
  assert.ok(Math.abs(rainWorld.world.roadWetness() - 1) < 1e-6);
  rainWorld.bikeState.weather = 'clear';
  for (let i = 0; i < 360; i++) rainWorld.world.updateBike(1 / 30, {});
  assert.ok(Math.abs(rainWorld.world.roadWetness() - 0.5) < 0.01, `half dry ${rainWorld.world.roadWetness()}`);
  for (let i = 0; i < 360; i++) rainWorld.world.updateBike(1 / 30, {});
  assert.ok(rainWorld.world.roadWetness() < 0.001);

  // Frame-rate independence of wetness accumulated during the ride loop.
  const wetAt = (hz, seconds) => {
    const world = street({ weather: 'rain' });
    for (let i = 0; i < hz * seconds; i++) world.world.updateBike(1 / hz, {});
    return world.world.roadWetness();
  };
  const w30 = wetAt(30, 3), w60 = wetAt(60, 3), w120 = wetAt(120, 3);
  assert.ok(Math.abs(w30 - w120) < 1e-9 && Math.abs(w60 - w120) < 1e-9);

  // Braking distance grows smoothly with continuous wetness.
  const stopDistance = wetness => {
    const s = street({ speed: 10, roadWetness: wetness });
    for (let i = 0; i < 240 && s.mobility.speed > 0; i++) s.world.updateBike(1 / 120, { brake: true });
    assert.equal(s.mobility.speed, 0);
    return s.mobility.distanceRidden;
  };
  const stopDry = stopDistance(0), stopHalf = stopDistance(0.5), stopWet = stopDistance(1);
  assert.ok(stopDry < stopHalf && stopHalf < stopWet);
  assert.ok(stopWet > stopDry * 1.45);

  // A single rainy frame is only slightly wetter than dry, while full wetness
  // lengthens the brake preview horizon noticeably more.
  const horizon = options => {
    const s = street({ speed: 6, vehicleKind: 'bike', ...options });
    s.world.updateBike(1 / 30, { forward: 1 });
    return s.bikeState.rideLookahead.horizon;
  };
  const clearHorizon = horizon({ weather: 'clear' });
  const firstRainHorizon = horizon({ weather: 'rain' });
  const soakedHorizon = horizon({ roadWetness: 1 });
  assert.ok(firstRainHorizon > clearHorizon && firstRainHorizon < soakedHorizon);
  assert.ok(firstRainHorizon - clearHorizon < 0.05 * (soakedHorizon - clearHorizon));
});

// ---------------------------------------------------------------------------
// Night market rush waves
// ---------------------------------------------------------------------------

test('rush hour predicate and deterministic time windows have exact boundaries', () => {
  for (const [hour, expected] of [[17.999, false], [18, true], [20, true], [23.999, true],
    [0, true], [1.999, true], [2, false], [12, false], [NaN, false], [-1, false], [24, false]]) {
    assert.equal(isNightMarketRushHour(hour), expected, `hour ${hour}`);
  }
  const at = (hour, extra = {}) => getNightMarketRushWave({ hour, ...extra });
  assert.equal(at(12).eligible, false);
  assert.equal(at(12).active, false);
  assert.equal(at(12).source, 'daytime');
  assert.equal(at(12).waveId, null);

  const start = at(18);
  assert.equal(start.ok, true);
  assert.equal(start.eligible, true);
  assert.equal(start.active, true);
  assert.equal(start.source, 'peak-night');
  assert.equal(start.slot, 108);
  assert.equal(start.durationSec, NIGHT_MARKET_RUSH.durationSec);
  assert.equal(start.waveId, 'pozi-rush-n-108');
  assert.equal(start.elapsedSec, 0);
  assert.equal(start.remainingSec, NIGHT_MARKET_RUSH.durationSec);

  const lastMoment = at(18 + (NIGHT_MARKET_RUSH.durationSec - 0.01) / 3600);
  assert.equal(lastMoment.active, true);
  const closed = at(18 + NIGHT_MARKET_RUSH.durationSec / 3600);
  assert.equal(closed.active, false);
  assert.equal(closed.waveId, null);
  const nextSlot = at(18 + NIGHT_MARKET_RUSH.periodSec / 3600);
  assert.equal(nextSlot.active, true);
  assert.notEqual(nextSlot.waveId, start.waveId);
  assert.deepEqual(at(18), at(18));
  assert.equal(at(20).active, true);

  // Rainy nights keep the window open longer and use a distinct deterministic wave id.
  const lateWindow = 18 + 180 / 3600;
  assert.equal(at(lateWindow).active, false);
  const rainy = at(lateWindow, { weather: 'rain' });
  assert.equal(rainy.active, true);
  assert.equal(rainy.source, 'rainy-night');
  assert.equal(rainy.durationSec, NIGHT_MARKET_RUSH.rainyDurationSec);
  assert.equal(rainy.waveId, 'pozi-rush-r-108');
  assert.deepEqual(at(lateWindow, { rain: true }), rainy);
  const rainClosed = at(18 + NIGHT_MARKET_RUSH.rainyDurationSec / 3600, { weather: 'rain' });
  assert.equal(rainClosed.active, false);
  assert.equal(at(12, { weather: 'rain' }).active, false);

  for (const hour of [-1, 24, NaN, Infinity]) {
    const invalid = at(hour);
    assert.equal(invalid.ok, false);
    assert.equal(invalid.code, 'INVALID_FOOD_ORDER');
    assert.equal(invalid.active, false);
  }
});

test('rush rewards are deterministic, small, 1:1 yuan and capped within 1.5x spread', () => {
  const first = nightMarketRushReward(16, 'pozi-rush-n-108', 'stinky-tofu:small,mild');
  const again = nightMarketRushReward(16, 'pozi-rush-n-108', 'stinky-tofu:small,mild');
  assert.deepEqual(first, again);
  assert.ok(first.rewardYuan >= 0.32 - 1e-9 && first.rewardYuan <= 0.48 + 1e-9);
  assert.ok(first.rate >= NIGHT_MARKET_RUSH.rateMin - 1e-9 && first.rate <= NIGHT_MARKET_RUSH.rateMax + 1e-9);
  assert.equal(Math.round(first.rewardYuan * 100), first.rewardYuan * 100);

  let min = Infinity, max = 0, distinct = new Set();
  for (let slot = 100; slot < 400; slot++) {
    for (const key of ['stinky-tofu:small,mild', 'sugar-oil-baba:three,brown-sugar',
      'combo:stinky-tofu,sugar-oil-baba', 'combo:spicy-crayfish,stinky-tofu']) {
      const reward = nightMarketRushReward(16, `pozi-rush-n-${slot}`, key);
      assert.ok(reward.rewardYuan >= 0.32 - 1e-9 && reward.rewardYuan <= 0.48 + 1e-9);
      min = Math.min(min, reward.rewardYuan);
      max = Math.max(max, reward.rewardYuan);
      distinct.add(reward.rewardYuan);
    }
  }
  assert.ok(distinct.size > 4, 'rewards should actually float deterministically');
  assert.ok(max / min <= 1.5 + 1e-9, `spread ${max / min}`);

  // Same-price orders across different items and waves stay within 1.5x.
  const samples = [];
  for (let slot = 100; slot < 130; slot++) {
    for (const key of ['stinky-tofu:small,mild', 'sugar-oil-baba:three,brown-sugar',
      'combo:stinky-tofu,sugar-oil-baba']) {
      samples.push(nightMarketRushReward(10, `pozi-rush-n-${slot}`, key));
    }
  }
  const sampleMin = Math.min(...samples.map(s => s.rewardYuan));
  const sampleMax = Math.max(...samples.map(s => s.rewardYuan));
  assert.ok(sampleMax / sampleMin <= 1.5 + 1e-9);
  assert.equal(nightMarketRushReward(0, 'pozi-rush-n-1', 'x').rewardYuan, 0);
  assert.equal(nightMarketRushReward(10, '', 'x').rewardYuan, 0);
});

test('single-item quotes keep real prices and attach deterministic rush rewards only in active waves', () => {
  const day = quoteNightMarketOrder({ itemId: 'stinky-tofu', portionId: 'small', playerPos: near, hour: 12 });
  assert.equal(day.ok, true);
  assert.equal(day.amount, 10);
  assert.equal(day.priceYuan, 10);
  assert.equal(day.rush, null);
  assert.equal(day.rushRewardYuan, 0);

  const rush = quoteNightMarketOrder({ itemId: 'stinky-tofu', portionId: 'small', playerPos: near, hour: 20 });
  assert.equal(rush.ok, true);
  assert.equal(rush.amount, day.amount);
  assert.equal(rush.unitPrice, day.unitPrice);
  assert.equal(rush.priceYuan, day.priceYuan);
  assert.equal(rush.ambiance, 'peak-night');
  assert.equal(rush.rush.waveId, 'pozi-rush-n-120');
  assert.equal(rush.rush.source, 'peak-night');
  assert.equal(rush.rush.rewardYuan, rush.rushRewardYuan);
  assert.ok(rush.rushRewardYuan >= 0.2 - 1e-9 && rush.rushRewardYuan <= 0.3 + 1e-9);
  assert.deepEqual(quoteNightMarketOrder({ itemId: 'stinky-tofu', portionId: 'small', playerPos: near, hour: 20 }), rush);

  const rainy = quoteNightMarketOrder({ itemId: 'stinky-tofu', portionId: 'small', playerPos: near, hour: 20,
    weather: 'rain' });
  assert.equal(rainy.rush.source, 'rainy-night');
  assert.equal(rainy.rush.waveId, 'pozi-rush-r-120');
  assert.equal(rainy.amount, day.amount);

  // Outside the limited window the same hour is back to day pricing with no rush.
  const outside = quoteNightMarketOrder({ itemId: 'stinky-tofu', portionId: 'small', playerPos: near,
    hour: 20 + 300 / 3600 });
  assert.equal(outside.amount, 10);
  assert.equal(outside.rush, null);
  assert.equal(outside.rushRewardYuan, 0);
  // Every menu item is still priced exactly as listed at rush hour.
  for (const [itemId, portionId, amount] of [['stinky-tofu', 'large', 15], ['sugar-oil-baba', 'six', 10],
    ['spicy-crayfish', 'one-jin', 88]]) {
    const q = quoteNightMarketOrder({ itemId, portionId, playerPos: near, hour: 20 });
    assert.equal(q.amount, amount);
    assert.equal(q.unitPrice, amount);
    assert.ok(q.rushRewardYuan >= amount * 0.02 - 1e-9 && q.rushRewardYuan <= amount * 0.03 + 1e-9);
  }
});

test('multi-item rush combos serve 2-3 distinct items at real menu prices with bounded rewards', () => {
  const twoItems = quoteNightMarketCombo({
    items: [{ itemId: 'stinky-tofu', portionId: 'small', spiceId: 'mild' },
      { itemId: 'sugar-oil-baba', portionId: 'three', flavorId: 'brown-sugar' }],
    playerPos: near, hour: 12,
  });
  assert.equal(twoItems.ok, true);
  assert.equal(twoItems.kind, 'night-market-combo');
  assert.equal(twoItems.quantity, 2);
  assert.equal(twoItems.baseAmount, 16);
  assert.equal(twoItems.amount, 16);
  assert.equal(twoItems.priceYuan, 16);
  assert.equal(twoItems.shellCount, 0);
  assert.equal(twoItems.rush, null);
  assert.equal(twoItems.rushRewardYuan, 0);
  assert.deepEqual(twoItems.itemIds, ['stinky-tofu', 'sugar-oil-baba']);
  assert.equal(twoItems.items.length, 2);
  assert.equal(twoItems.items[0].unitPrice, 10);
  assert.equal(twoItems.items[1].unitPrice, 6);
  assert.match(twoItems.mealLabel, /坡子街夜市·爆单组合/);
  assert.match(twoItems.mealLabel, /老长沙臭豆腐/);
  assert.match(twoItems.mealLabel, /手工现炸糖油粑粑/);
  assert.throws(() => { twoItems.amount = 99; }, TypeError);
  assert.throws(() => twoItems.items.push({}), TypeError);

  const threeItems = quoteNightMarketCombo({
    items: [
      { itemId: 'stinky-tofu', portionId: 'large', spiceId: 'changsha-hot', extras: ['garlic-broth'] },
      { itemId: 'sugar-oil-baba', portionId: 'six', flavorId: 'osmanthus' },
      { itemId: 'spicy-crayfish', portionId: 'half-jin', flavorId: 'shiso-spicy' },
    ],
    playerPos: near, hour: 20,
  });
  assert.equal(threeItems.ok, true);
  assert.equal(threeItems.quantity, 3);
  assert.equal(threeItems.baseAmount, 15 + 12 + 48);
  assert.equal(threeItems.amount, 75);
  assert.equal(threeItems.shellCount, 8);
  assert.equal(threeItems.durationSec, 40);
  assert.equal(threeItems.rush.waveId, 'pozi-rush-n-120');
  assert.ok(threeItems.rushRewardYuan >= 75 * 0.02 - 1e-9 && threeItems.rushRewardYuan <= 75 * 0.03 + 1e-9);
  assert.equal(threeItems.rush.rewardYuan, threeItems.rushRewardYuan);
  const repeated = quoteNightMarketCombo({
    items: [
      { itemId: 'stinky-tofu', portionId: 'large', spiceId: 'changsha-hot', extras: ['garlic-broth'] },
      { itemId: 'sugar-oil-baba', portionId: 'six', flavorId: 'osmanthus' },
      { itemId: 'spicy-crayfish', portionId: 'half-jin', flavorId: 'shiso-spicy' },
    ],
    playerPos: near, hour: 20,
  });
  assert.deepEqual(repeated, threeItems);

  // Same combo across many wave slots stays within a 1.5x reward spread.
  const rewards = [];
  for (let slot = 0; slot < 12; slot++) {
    const order = quoteNightMarketCombo({
      items: [{ itemId: 'stinky-tofu', portionId: 'small', spiceId: 'mild' },
        { itemId: 'sugar-oil-baba', portionId: 'three', flavorId: 'brown-sugar' }],
      playerPos: near, hour: 18 + (slot * NIGHT_MARKET_RUSH.periodSec) / 3600,
    });
    assert.equal(order.ok, true);
    assert.equal(order.amount, 16);
    assert.equal(order.rush.source, 'peak-night');
    assert.ok(order.rushRewardYuan >= 0.32 - 1e-9 && order.rushRewardYuan <= 0.48 + 1e-9);
    rewards.push(order.rushRewardYuan);
  }
  assert.ok(Math.max(...rewards) / Math.min(...rewards) <= 1.5 + 1e-9);
  assert.ok(new Set(rewards).size > 1);

  const rainyCombo = quoteNightMarketCombo({
    items: [{ itemId: 'stinky-tofu', portionId: 'small' }, { itemId: 'sugar-oil-baba', portionId: 'three' }],
    playerPos: near, hour: 18 + 180 / 3600, weather: 'rain',
  });
  assert.equal(rainyCombo.ok, true);
  assert.equal(rainyCombo.rush.source, 'rainy-night');
  assert.equal(rainyCombo.rush.waveId, 'pozi-rush-r-108');
  assert.equal(rainyCombo.amount, 16);
});

test('combo quotes reject invalid compositions, bad hours and out-of-range players', () => {
  const valid = [{ itemId: 'stinky-tofu' }, { itemId: 'sugar-oil-baba' }];
  for (const options of [
    undefined, {}, { items: null, playerPos: near }, { items: [], playerPos: near },
    { items: [valid[0]], playerPos: near },
    { items: [...valid, { itemId: 'spicy-crayfish' }, { itemId: 'spicy-crayfish' }], playerPos: near },
    { items: [valid[0], valid[0]], playerPos: near },
    { items: [valid[0], { itemId: '__proto__' }], playerPos: near },
    { items: [valid[0], { itemId: 'stinky-tofu' }], playerPos: near },
    { items: [valid[0], { itemId: 'sugar-oil-baba', portionId: 'one-jin' }], playerPos: near },
    { items: [valid[0], { itemId: 'sugar-oil-baba', spiceId: 'mild' }], playerPos: near },
    { items: [valid[0], null], playerPos: near },
    { items: [valid[0], 'sugar-oil-baba'], playerPos: near },
    { items: [{ itemId: 'stinky-tofu', extras: 'cilantro' }, valid[1]], playerPos: near },
    { items: valid, playerPos: near, hour: 24 },
    { items: valid, playerPos: near, hour: NaN },
  ]) assert.equal(quoteNightMarketCombo(options).code, 'INVALID_FOOD_ORDER', JSON.stringify(options));
  assert.equal(quoteNightMarketCombo({ items: valid, playerPos: far }).code, 'OUT_OF_SHOP_RANGE');
  assert.equal(quoteNightMarketCombo({ items: valid, playerPos: undefined }).code, 'OUT_OF_SHOP_RANGE');
  // Real menu stays 1:1 yuan; no hidden scaling or unlock requirement.
  for (const [itemId, menu] of Object.entries(NIGHT_MARKET_MENU)) {
    for (const portion of Object.values(menu.portions)) {
      assert.ok(Number.isInteger(portion.price) && portion.price > 0, `${itemId} ${portion.id}`);
    }
  }
});

test('rush rewards are credited at most once per ticket across replays and reloads', () => {
  const combo = quoteNightMarketCombo({
    items: [{ itemId: 'stinky-tofu', portionId: 'small', spiceId: 'mild' },
      { itemId: 'sugar-oil-baba', portionId: 'three', flavorId: 'brown-sugar' }],
    playerPos: near, hour: 20, weather: 'rain',
  });
  assert.equal(combo.rush.source, 'rainy-night');
  assert.ok(combo.rushRewardYuan > 0);
  const operationId = 'rush-combo-1';
  const booked = recordNightMarketPickup({}, combo, operationId);
  assert.equal(booked.ok, true);
  assert.equal(booked.replayed, false);
  assert.equal(booked.ticket.status, 'pending');

  const pending = reload(booked.snapshot);
  const picked = advanceNightMarketPickup(pending, { operationId, action: 'pickup', playerPos: near });
  assert.equal(picked.ok, true);
  assert.equal(picked.ticket.status, 'picked_up');
  assert.equal(picked.snapshot.nightMarketRushRewards, undefined);

  const eaten = advanceNightMarketPickup(picked.snapshot, { operationId, action: 'eat' });
  assert.equal(eaten.ok, true);
  assert.equal(eaten.replayed, false);
  assert.equal(eaten.ticket.status, 'eaten');
  assert.equal(eaten.effect.moodNote, combo.moodNote);
  assert.equal(eaten.effect.warmthBoost, combo.warmthBoost);
  assert.equal(eaten.effect.durationSec, combo.durationSec);
  assert.equal(eaten.effect.rushReward.waveId, combo.rush.waveId);
  assert.equal(eaten.effect.rushReward.amountYuan, combo.rushRewardYuan);
  assert.equal(eaten.effect.rushReward.claimed, false);
  assert.equal(eaten.snapshot.nightMarketRushRewards['night-market:rush-combo-1'].amountYuan, combo.rushRewardYuan);

  // Replaying eat after a reload grants no second effect and no second ledger row.
  const saved = reload(eaten.snapshot);
  const replayEat = advanceNightMarketPickup(saved, { operationId, action: 'eat' });
  assert.equal(replayEat.replayed, true);
  assert.equal(replayEat.effect, undefined);
  assert.equal(replayEat.snapshot, saved);
  assert.equal(Object.keys(replayEat.snapshot.nightMarketRushRewards).length, 1);

  // Replaying the debit by operation id also returns the original ticket unchanged.
  const replayRecord = recordNightMarketPickup(saved, combo, operationId);
  assert.equal(replayRecord.replayed, true);
  assert.equal(replayRecord.snapshot, saved);

  // Settling the reward is idempotent: the second call credits zero.
  const settled = settleNightMarketRushReward(saved, operationId);
  assert.equal(settled.ok, true);
  assert.equal(settled.replayed, false);
  assert.equal(settled.creditedYuan, combo.rushRewardYuan);
  assert.equal(settled.reward.claimed, true);
  assert.equal(settled.snapshot.nightMarketRushRewards['night-market:rush-combo-1'].claimed, true);
  const settleAgain = settleNightMarketRushReward(settled.snapshot, operationId);
  assert.equal(settleAgain.replayed, true);
  assert.equal(settleAgain.creditedYuan, 0);
  assert.equal(settleAgain.snapshot, settled.snapshot);
  const afterReload = settleNightMarketRushReward(reload(settled.snapshot), operationId);
  assert.equal(afterReload.replayed, true);
  assert.equal(afterReload.creditedYuan, 0);

  assert.equal(settleNightMarketRushReward(saved, 'unknown').code, 'NIGHT_MARKET_RUSH_NOT_FOUND');
  assert.equal(settleNightMarketRushReward(saved, ' ').code, 'INVALID_FOOD_ORDER');
  assert.equal(settleNightMarketRushReward(undefined, operationId).code, 'NIGHT_MARKET_RUSH_NOT_FOUND');

  // Non-rush orders keep the legacy effect shape and never create a reward ledger.
  const dayOrder = quoteNightMarketCombo({
    items: [{ itemId: 'stinky-tofu', portionId: 'small' }, { itemId: 'sugar-oil-baba', portionId: 'three' }],
    playerPos: near, hour: 12,
  });
  const dayBooked = recordNightMarketPickup({}, dayOrder, 'day-combo');
  const dayPicked = advanceNightMarketPickup(dayBooked.snapshot, { operationId: 'day-combo', action: 'pickup', playerPos: near });
  const dayEaten = advanceNightMarketPickup(dayPicked.snapshot, { operationId: 'day-combo', action: 'eat' });
  assert.deepEqual(dayEaten.effect, { moodNote: dayOrder.moodNote, warmthBoost: 1, durationSec: 30 });
  assert.equal(Object.hasOwn(dayEaten.effect, 'rushReward'), false);
  assert.equal(dayEaten.snapshot.nightMarketRushRewards, undefined);
  assert.equal(settleNightMarketRushReward(dayEaten.snapshot, 'day-combo').code, 'NIGHT_MARKET_RUSH_NOT_FOUND');

  // Single rush orders also grant exactly one bounded reward.
  const single = quoteNightMarketOrder({ itemId: 'sugar-oil-baba', portionId: 'three', playerPos: near, hour: 20 });
  const singleBooked = recordNightMarketPickup({}, single, 'single-rush');
  const singlePicked = advanceNightMarketPickup(singleBooked.snapshot, { operationId: 'single-rush', action: 'pickup', playerPos: near });
  const singleEaten = advanceNightMarketPickup(singlePicked.snapshot, { operationId: 'single-rush', action: 'eat' });
  assert.ok(singleEaten.effect.rushReward.amountYuan >= 0.12 - 1e-9 && singleEaten.effect.rushReward.amountYuan <= 0.18 + 1e-9);
  const singleSettled = settleNightMarketRushReward(singleEaten.snapshot, 'single-rush');
  assert.equal(singleSettled.creditedYuan, single.rushRewardYuan);
  assert.equal(settleNightMarketRushReward(singleSettled.snapshot, 'single-rush').creditedYuan, 0);
});

// ---------------------------------------------------------------------------
// Regression guards for WP-1 review findings
// ---------------------------------------------------------------------------

test('night-market exports defend against null and non-object inputs without throwing TypeError', () => {
  for (const bad of [null, 0, 123, 'rain', true, []]) {
    const wave = getNightMarketRushWave(bad);
    assert.equal(wave.ok, false);
    assert.equal(wave.code, 'INVALID_FOOD_ORDER');
    assert.equal(wave.active, false);
    assert.equal(wave.waveId, null);

    const order = quoteNightMarketOrder(bad);
    assert.equal(order.ok, false);
    assert.equal(order.code, 'INVALID_FOOD_ORDER');

    const combo = quoteNightMarketCombo(bad);
    assert.equal(combo.ok, false);
    assert.equal(combo.code, 'INVALID_FOOD_ORDER');

    const recorded = recordNightMarketPickup(bad, null, 'op-null');
    assert.equal(recorded.ok, false);
    assert.equal(recorded.code, 'INVALID_FOOD_ORDER');

    const advanced = advanceNightMarketPickup(bad, bad);
    assert.equal(advanced.ok, false);
    assert.equal(advanced.code, 'INVALID_FOOD_ORDER');

    const settled = settleNightMarketRushReward(bad, 'op-null');
    assert.equal(settled.ok, false);
    assert.equal(settled.creditedYuan, 0);
    assert.equal(typeof settled.error, 'string');
  }
  // Undefined default call on getNightMarketRushWave still yields daytime.
  assert.equal(getNightMarketRushWave().ok, true);
  assert.equal(getNightMarketRushWave().source, 'daytime');
  // nightMarketRushReward handles null/non-number/symbol inputs safely.
  for (const badAmount of [null, undefined, NaN, Infinity, -5, '16', {}, Symbol('x')]) {
    assert.deepEqual(nightMarketRushReward(badAmount, 'pozi-rush-n-108', 'k'), { rewardYuan: 0, rate: 0 });
  }
  assert.deepEqual(nightMarketRushReward(16, null, 'k'), { rewardYuan: 0, rate: 0 });
  assert.ok(nightMarketRushReward(16, 'pozi-rush-n-108', Symbol('k')).rewardYuan > 0);
  assert.ok(nightMarketRushReward(16, 'pozi-rush-n-108', Object.create(null)).rewardYuan > 0);
});

test('settleNightMarketRushReward rejects missing/uneaten tickets and invalid or out-of-range amounts', () => {
  const combo = quoteNightMarketCombo({
    items: [{ itemId: 'stinky-tofu', portionId: 'small', spiceId: 'mild' },
      { itemId: 'sugar-oil-baba', portionId: 'three', flavorId: 'brown-sugar' }],
    playerPos: near, hour: 20,
  });
  const opId = 'tamper-1';
  const ticketId = `night-market:${opId}`;
  const booked = recordNightMarketPickup({}, combo, opId);
  const picked = advanceNightMarketPickup(booked.snapshot, { operationId: opId, action: 'pickup', playerPos: near });
  const eaten = advanceNightMarketPickup(picked.snapshot, { operationId: opId, action: 'eat' });
  const validReward = eaten.snapshot.nightMarketRushRewards[ticketId];

  // 1. Missing ticket altogether (even with negative or positive amount)
  const orphanNegative = settleNightMarketRushReward({
    nightMarketRushRewards: {
      [ticketId]: { operationId: opId, ticketId, waveId: combo.rush.waveId, amountYuan: -1, claimed: false },
    },
  }, opId);
  assert.equal(orphanNegative.ok, false);
  assert.equal(orphanNegative.creditedYuan, 0);
  assert.ok(orphanNegative.error);

  const orphanPositive = settleNightMarketRushReward({
    nightMarketRushRewards: { [ticketId]: validReward },
  }, opId);
  assert.equal(orphanPositive.ok, false);
  assert.equal(orphanPositive.creditedYuan, 0);
  assert.ok(orphanPositive.error);

  // 2. Ticket exists but is still pending or picked_up (not eaten)
  for (const snapshot of [booked.snapshot, picked.snapshot]) {
    const uneaten = settleNightMarketRushReward({
      ...snapshot,
      nightMarketRushRewards: { [ticketId]: validReward },
    }, opId);
    assert.equal(uneaten.ok, false);
    assert.equal(uneaten.creditedYuan, 0);
    assert.ok(uneaten.error);
  }

  // 3. Invalid amounts: negative, zero, NaN, Infinity, above 1:1 rush cap, or mismatched with ticket
  for (const badAmount of [-1, 0, NaN, Infinity, -Infinity, 999, combo.amount * 0.05, combo.rushRewardYuan + 0.01]) {
    const bad = settleNightMarketRushReward({
      ...eaten.snapshot,
      nightMarketRushRewards: {
        [ticketId]: { ...validReward, amountYuan: badAmount },
      },
    }, opId);
    assert.equal(bad.ok, false, `amount ${badAmount} must be rejected`);
    assert.equal(bad.creditedYuan, 0);
    assert.ok(bad.error);
  }

  // 4. Mismatched waveId or ticketId
  const badWave = settleNightMarketRushReward({
    ...eaten.snapshot,
    nightMarketRushRewards: {
      [ticketId]: { ...validReward, waveId: 'pozi-rush-n-999' },
    },
  }, opId);
  assert.equal(badWave.ok, false);
  assert.equal(badWave.creditedYuan, 0);
  assert.ok(badWave.error);
});

test('settleNightMarketRushReward rejects forged eaten ticket without order.rush', () => {
  const opId = 'forged-no-rush-1';
  const ticketId = `night-market:${opId}`;
  const forged = settleNightMarketRushReward({
    nightMarketTickets: {
      [ticketId]: {
        id: ticketId,
        operationId: opId,
        status: 'eaten',
        order: { amount: 20, rush: null },
      },
    },
    nightMarketRushRewards: {
      [ticketId]: {
        operationId: opId,
        ticketId,
        waveId: 'fake',
        amountYuan: 0.01,
        claimed: false,
      },
    },
  }, opId);
  assert.equal(forged.ok, false);
  assert.equal(forged.creditedYuan, 0);
  assert.ok(forged.error);
});

test('world-bike continues smoothly without jumping when explicit roadWetness override is cleared', () => {
  // Dry weather -> force wet 0.8 -> clear override -> must dry smoothly from 0.8, never jump to 0.
  const clearWorld = street({ weather: 'clear' });
  for (let i = 0; i < 10; i++) clearWorld.world.updateBike(1 / 30, {});
  assert.equal(clearWorld.world.roadWetness(), 0);
  clearWorld.bikeState.roadWetness = 0.8;
  clearWorld.world.updateBike(1 / 30, {});
  assert.equal(clearWorld.world.roadWetness(), 0.8);
  clearWorld.bikeState.roadWetness = undefined;
  clearWorld.world.updateBike(1 / 30, {});
  const afterClear = clearWorld.world.roadWetness();
  assert.ok(afterClear < 0.8 && afterClear > 0.78, `expected smooth drying from 0.8, got ${afterClear}`);

  // Soaked rain -> force low 0.2 -> clear override -> must wet smoothly from 0.2, never jump to 1.
  const rainWorld = street({ weather: 'rain' });
  for (let i = 0; i < 200; i++) rainWorld.world.updateBike(1 / 30, {});
  assert.equal(rainWorld.world.roadWetness(), 1);
  rainWorld.bikeState.roadWetness = 0.2;
  rainWorld.world.updateBike(1 / 30, {});
  assert.equal(rainWorld.world.roadWetness(), 0.2);
  rainWorld.bikeState.roadWetness = undefined;
  rainWorld.world.updateBike(1 / 30, {});
  const afterRain = rainWorld.world.roadWetness();
  assert.ok(afterRain > 0.2 && afterRain < 0.22, `expected smooth wetting from 0.2, got ${afterRain}`);

  // Initial explicit roadWetness cleared before any rain/dry progress also stays continuous.
  const seeded = street({ weather: 'clear', roadWetness: 0.6 });
  assert.equal(seeded.world.roadWetness(), 0.6);
  seeded.bikeState.roadWetness = undefined;
  seeded.world.updateBike(1 / 30, {});
  const afterSeeded = seeded.world.roadWetness();
  assert.ok(afterSeeded < 0.6 && afterSeeded > 0.58, `expected smooth drying from 0.6, got ${afterSeeded}`);
});

test('legacy boolean wet: true preserves historical steering while keeping wet braking and speed cap', () => {
  const bikeDry = stepBike({ speed: 8, heading: 0 }, { forward: 1, right: 1 }, 1 / 60,
    { wet: false, speedLimit: 8 });
  const bikeLegacyWet = stepBike({ speed: 8, heading: 0 }, { forward: 1, right: 1 }, 1 / 60,
    { wet: true, speedLimit: 8 });
  const bikeContinuousWet = stepBike({ speed: 8, heading: 0 }, { forward: 1, right: 1 }, 1 / 60,
    { roadWetness: 1, speedLimit: 8 });
  // Legacy boolean wet: true keeps the original dry steering heading/lean.
  assert.equal(bikeLegacyWet.heading, bikeDry.heading);
  assert.equal(bikeLegacyWet.lean, bikeDry.lean);
  // Continuous roadWetness: 1 tightens steering grip smoothly.
  assert.ok(bikeContinuousWet.heading < bikeLegacyWet.heading);
  // Legacy boolean wet: true still applies wet braking and rain speed cap.
  assert.equal(
    stepBike({ speed: 10, heading: 0 }, { brake: true }, 0.05, { wet: true }).speed,
    stepBike({ speed: 10, heading: 0 }, { brake: true }, 0.05, { roadWetness: 1 }).speed,
  );

  const scooterStart = { ...createDefaultVehicleMotion('scooter'), speed: 8 };
  const scooterDry = stepScooter(scooterStart, { forward: 1, right: 1 }, 1 / 60,
    { wet: false, speedLimit: 8 });
  const scooterLegacyWet = stepScooter(scooterStart, { forward: 1, right: 1 }, 1 / 60,
    { wet: true, speedLimit: 8 });
  const scooterContinuousWet = stepScooter(scooterStart, { forward: 1, right: 1 }, 1 / 60,
    { roadWetness: 1, speedLimit: 8 });
  assert.equal(scooterLegacyWet.heading, scooterDry.heading);
  assert.ok(scooterContinuousWet.heading < scooterLegacyWet.heading);
  assert.equal(
    stepScooter({ ...createDefaultVehicleMotion('scooter'), speed: 10 }, { brake: true }, 0.05, { wet: true }).speed,
    stepScooter({ ...createDefaultVehicleMotion('scooter'), speed: 10 }, { brake: true }, 0.05, { roadWetness: 1 }).speed,
  );
});
