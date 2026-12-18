import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { FIXED_PHYSICS_STEP } from '../src/scooter-contract.mjs';
import {
  createVehicleMotionState,
  evaluateVehicleTactileFeel,
  stepUniversalVehicle,
} from '../src/vehicle-motion.mjs';

const FEEL_KEYS = [
  'leanAngleRad',
  'windRushIntensity',
  'gripFactor',
  'brakeDistanceScale',
  'uphillEffort',
  'handleVibration',
];

function assertFiniteFeel(feel, label = 'tactileFeel') {
  assert.ok(feel && typeof feel === 'object', `${label} should be an object`);
  for (const key of FEEL_KEYS) {
    assert.equal(typeof feel[key], 'number', `${label}.${key} should be a number`);
    assert.ok(Number.isFinite(feel[key]), `${label}.${key} should be finite (got ${feel[key]})`);
  }
  assert.ok(feel.windRushIntensity >= 0 && feel.windRushIntensity <= 1, `${label}.windRushIntensity in [0,1]`);
  assert.ok(feel.gripFactor >= 0.5 && feel.gripFactor <= 1, `${label}.gripFactor in [0.5,1]`);
  assert.ok(feel.brakeDistanceScale >= 1 && feel.brakeDistanceScale <= 1.6, `${label}.brakeDistanceScale in [1,1.6]`);
  assert.ok(feel.uphillEffort >= -0.5 && feel.uphillEffort <= 1, `${label}.uphillEffort in [-0.5,1]`);
  assert.ok(feel.handleVibration >= 0 && feel.handleVibration <= 1, `${label}.handleVibration in [0,1]`);
}

test('two-wheelers lean progressively into corners while four-wheel cars only exhibit subtle body roll', () => {
  const stationary = evaluateVehicleTactileFeel({ vehicleKind: 'bicycle', speedMps: 0, steerInput: 1 });
  assert.equal(stationary.leanAngleRad, 0);

  const slowBike = evaluateVehicleTactileFeel({ vehicleKind: 'bicycle', speedMps: 2.5, steerInput: 0.7 });
  const fastBike = evaluateVehicleTactileFeel({ vehicleKind: 'bicycle', speedMps: 7, steerInput: 0.7 });
  const leftBike = evaluateVehicleTactileFeel({ vehicleKind: 'bicycle', speedMps: 7, steerInput: -0.7 });
  assertFiniteFeel(slowBike, 'slowBike');
  assertFiniteFeel(fastBike, 'fastBike');
  assert.ok(fastBike.leanAngleRad > slowBike.leanAngleRad && slowBike.leanAngleRad > 0);
  assert.equal(leftBike.leanAngleRad, -fastBike.leanAngleRad);

  const ebike = evaluateVehicleTactileFeel({ vehicleKind: 'ebike', speedMps: 10, steerInput: 0.85 });
  const moto = evaluateVehicleTactileFeel({ vehicleKind: 'motorcycle', speedMps: 16, steerInput: 0.85 });
  const car = evaluateVehicleTactileFeel({ vehicleKind: 'car', speedMps: 16, steerInput: 0.85 });
  assert.ok(moto.leanAngleRad > ebike.leanAngleRad && ebike.leanAngleRad > 0.2);
  assert.ok(Math.abs(car.leanAngleRad) > 0 && Math.abs(car.leanAngleRad) <= 0.06);
  assert.ok(Math.abs(car.leanAngleRad) < Math.abs(fastBike.leanAngleRad) * 0.35);

  const reduced = evaluateVehicleTactileFeel({
    vehicleKind: 'motorcycle',
    speedMps: 16,
    steerInput: 0.85,
    reducedMotion: true,
  });
  assert.ok(Math.abs(reduced.leanAngleRad) > 0 && Math.abs(reduced.leanAngleRad) < Math.abs(moto.leanAngleRad) * 0.5);
  assert.ok(reduced.handleVibration < moto.handleVibration * 0.5);
});

test('Xiangjiang riverside wind rush scales smoothly with speed and cabin openness', () => {
  const speeds = [0, 3, 6, 10, 15, 22];
  const bikeWinds = speeds.map(speedMps =>
    evaluateVehicleTactileFeel({ vehicleKind: 'bicycle', speedMps }).windRushIntensity
  );
  assert.equal(bikeWinds[0], 0);
  for (let i = 1; i < bikeWinds.length; i++) {
    assert.ok(bikeWinds[i] > bikeWinds[i - 1], `wind should rise monotonically at ${speeds[i]} m/s`);
  }

  const openScooter = evaluateVehicleTactileFeel({ vehicleKind: 'scooter', speedMps: 12 });
  const luxurySedan = evaluateVehicleTactileFeel({ vehicleKind: 'luxury-sedan', speedMps: 12 });
  assert.ok(openScooter.windRushIntensity > luxurySedan.windRushIntensity * 2);
});

test('rain and storm produce realistic non-punishing grip reduction and braking distance increase', () => {
  for (const vehicleKind of ['bicycle', 'ebike', 'motorcycle', 'car', 'changsha-taxi']) {
    const clear = evaluateVehicleTactileFeel({ vehicleKind, speedMps: 10, weather: 'clear' });
    const rain = evaluateVehicleTactileFeel({ vehicleKind, speedMps: 10, weather: 'rain' });
    const storm = evaluateVehicleTactileFeel({ vehicleKind, speedMps: 10, weather: 'storm' });

    assert.equal(clear.gripFactor, 1);
    assert.equal(clear.brakeDistanceScale, 1);

    assert.ok(rain.gripFactor >= 0.84 && rain.gripFactor <= 0.90, `${vehicleKind} rain grip: ${rain.gripFactor}`);
    assert.ok(
      rain.brakeDistanceScale >= 1.12 && rain.brakeDistanceScale <= 1.22,
      `${vehicleKind} rain brake: ${rain.brakeDistanceScale}`,
    );

    assert.ok(storm.gripFactor >= 0.84 && storm.gripFactor <= 0.90, `${vehicleKind} storm grip: ${storm.gripFactor}`);
    assert.ok(
      storm.brakeDistanceScale >= 1.12 && storm.brakeDistanceScale <= 1.22,
      `${vehicleKind} storm brake: ${storm.brakeDistanceScale}`,
    );

    assert.ok(storm.gripFactor < rain.gripFactor && rain.gripFactor < clear.gripFactor, vehicleKind);
    assert.ok(storm.brakeDistanceScale > rain.brakeDistanceScale && rain.brakeDistanceScale > clear.brakeDistanceScale, vehicleKind);
  }
});

test('Yuelu Mountain and bridge slopes convey uphill climbing effort and smooth downhill glide', () => {
  const flat = evaluateVehicleTactileFeel({ vehicleKind: 'bicycle', speedMps: 5, slopeGrade: 0 });
  const gentleUp = evaluateVehicleTactileFeel({ vehicleKind: 'bicycle', speedMps: 5, slopeGrade: 0.05 });
  const steepUp = evaluateVehicleTactileFeel({ vehicleKind: 'bicycle', speedMps: 5, slopeGrade: 0.12 });
  const downhill = evaluateVehicleTactileFeel({ vehicleKind: 'bicycle', speedMps: 8, slopeGrade: -0.08 });

  assert.equal(flat.uphillEffort, 0);
  assert.ok(steepUp.uphillEffort > gentleUp.uphillEffort && gentleUp.uphillEffort > 0);
  assert.ok(downhill.uphillEffort < 0);

  const ebikeUp = evaluateVehicleTactileFeel({ vehicleKind: 'ebike', speedMps: 5, slopeGrade: 0.10 });
  const carUp = evaluateVehicleTactileFeel({ vehicleKind: 'car', speedMps: 5, slopeGrade: 0.10 });
  assert.ok(steepUp.uphillEffort > ebikeUp.uphillEffort && ebikeUp.uphillEffort > carUp.uphillEffort);
});

test('invalid and non-finite inputs fall back safely without NaN or divergence', () => {
  const cases = [
    undefined,
    null,
    {},
    {
      vehicleKind: null,
      speedMps: Number.NaN,
      steerInput: Number.POSITIVE_INFINITY,
      slopeGrade: Number.NEGATIVE_INFINITY,
      weather: null,
      reducedMotion: 'yes',
    },
    {
      vehicleKind: 'nonexistent-hovercraft',
      speedMps: -999,
      steerInput: 99,
      slopeGrade: 42,
      weather: 12345,
    },
    {
      vehicleKind: 'supercar',
      speedMps: 1e9,
      steerInput: -1e9,
      slopeGrade: -1e9,
      weather: 'storm',
    },
  ];
  for (const input of cases) {
    assertFiniteFeel(evaluateVehicleTactileFeel(input), JSON.stringify(input));
  }
});

test('stepUniversalVehicle attaches live tactileFeel without breaking existing motion fields', () => {
  let state = createVehicleMotionState('scooter');
  assertFiniteFeel(state.tactileFeel, 'initial scooter tactileFeel');
  assert.equal(state.tactileFeel.windRushIntensity, 0);

  for (let i = 0; i < 60; i++) {
    state = stepUniversalVehicle(
      state,
      { forward: 1, right: 0.6 },
      FIXED_PHYSICS_STEP,
      { wet: true, slope: 0.08 },
    );
  }
  assert.ok(state.speed > 0);
  assertFiniteFeel(state.tactileFeel, 'stepped scooter tactileFeel');
  assert.ok(state.tactileFeel.leanAngleRad > 0);
  assert.ok(state.tactileFeel.windRushIntensity > 0);
  assert.ok(state.tactileFeel.gripFactor >= 0.84 && state.tactileFeel.gripFactor <= 0.90);
  assert.ok(state.tactileFeel.brakeDistanceScale >= 1.12 && state.tactileFeel.brakeDistanceScale <= 1.22);
  assert.ok(state.tactileFeel.uphillEffort > 0);
  assert.ok(state.tactileFeel.handleVibration > 0);

  const carState = stepUniversalVehicle(
    { ...createVehicleMotionState('changsha-taxi'), speed: 12 },
    { forward: 1, right: 0.8 },
    FIXED_PHYSICS_STEP,
    { weather: 'storm', reducedMotion: true },
  );
  assertFiniteFeel(carState.tactileFeel, 'stepped taxi tactileFeel');
  assert.ok(Math.abs(carState.tactileFeel.leanAngleRad) < 0.03);
  assert.ok(carState.tactileFeel.gripFactor >= 0.84 && carState.tactileFeel.gripFactor <= 0.90);
});

test('vehicle-motion.mjs obeys product constitution red lines (no PointLight, no requestAnimationFrame)', () => {
  const source = fs.readFileSync(path.resolve('src/vehicle-motion.mjs'), 'utf8');
  assert.equal(/\bPointLight\b/.test(source), false, 'must not add PointLight');
  assert.equal(/\brequestAnimationFrame\b/.test(source), false, 'must not use requestAnimationFrame');
});
