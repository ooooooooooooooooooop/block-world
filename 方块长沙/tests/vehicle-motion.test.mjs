import assert from 'node:assert/strict';
import test from 'node:test';
import { stepBike, stepScooter } from '../src/bike-motion.mjs';
import { FIXED_PHYSICS_STEP } from '../src/scooter-contract.mjs';
import { VEHICLE_CATALOG } from '../src/vehicle-contract.mjs';
import {
  canEnterRoadClass, createVehicleMotionState, stepUniversalVehicle, vehicleFootprintPoints,
} from '../src/vehicle-motion.mjs';

const vehicleIds = Object.keys(VEHICLE_CATALOG);
const drive = { forward: 1 };
const near = (actual, expected, tolerance = 1e-9) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected} by more than ${tolerance}`);
};

function advance(state, seconds, input, env = {}, fps = 120) {
  let x = 0;
  let z = 0;
  let distance = 0;
  for (let frame = 0; frame < seconds * fps; frame++) {
    state = stepUniversalVehicle(state, input, 1 / fps, env);
    x += state.dx;
    z += state.dz;
    distance += state.distance;
  }
  return { state, x, z, distance };
}

function replay(id, fps) {
  const phases = [
    [2, drive, { cargoWeightKg: VEHICLE_CATALOG[id].cargoWeightKg, slope: 0.08 }],
    [2, { ...drive, run: true, right: 0.65, wheelie: true }, {}],
    [1, { ...drive, right: -0.45 }, { wet: true }],
    [1, { brake: true, right: 0.65 }, { wet: true }],
    [1, drive, {}],
  ];
  let state = createVehicleMotionState(id);
  let x = 0;
  let z = 0;
  let distance = 0;
  const checkpoints = [];
  for (const [duration, input, env] of phases) {
    const result = advance(state, duration, input, env, fps);
    state = result.state;
    x += result.x;
    z += result.z;
    distance += result.distance;
    checkpoints.push({ x, z, distance, speed: state.speed, heading: state.heading, roll: state.roll, slip: state.slip });
  }
  return checkpoints;
}

for (const id of vehicleIds) {
  test(`${id} replays consistently at 30, 60 and 120 FPS`, () => {
    const reference = replay(id, 120);
    assert.ok(reference.at(-1).distance > 10);
    for (const fps of [30, 60]) {
      replay(id, fps).forEach((checkpoint, phase) => {
        for (const [key, expected] of Object.entries(reference[phase])) {
          near(checkpoint[key], expected, Math.abs(expected) * 0.02 + 1e-9);
        }
      });
    }
  });
}

test('fractional fixed steps carry across calls without reporting stale displacement', () => {
  const initial = { ...createVehicleMotionState('micro-ev'), speed: 3 };
  const half = FIXED_PHYSICS_STEP / 2;
  const first = stepUniversalVehicle(initial, drive, half);
  assert.equal(first.speed, initial.speed);
  assert.equal(first.distance, 0);
  assert.deepEqual(stepUniversalVehicle(first, drive, half), stepUniversalVehicle(initial, drive, FIXED_PHYSICS_STEP));
  const reference = advance(initial, 2, { ...drive, right: 0.5 });
  const replay75 = advance(initial, 2, { ...drive, right: 0.5 }, {}, 75);
  near(replay75.state.heading, reference.state.heading);
  near(replay75.distance, reference.distance);
});

test('bike and scooter preserve the legacy tick, including handbrake, safety and scooter stunts', () => {
  for (const [id, step] of [['bike', stepBike], ['scooter', stepScooter]]) {
    let state = { ...createVehicleMotionState(id), speed: 6 };
    let expected = { ...state };
    for (const [input, env, ticks] of [
      [{ ...drive, analog: true, right: 0.65, wheelie: true }, {}, 45],
      [{ brake: true, right: 0.75 }, { wet: true }, 20],
      [drive, { stopping: true, stopDistance: 0.8 }, 20],
    ]) {
      for (let i = 0; i < ticks; i++) {
        const tick = step(expected, input, FIXED_PHYSICS_STEP, env);
        state = stepUniversalVehicle(state, input, FIXED_PHYSICS_STEP, env);
        for (const [key, value] of Object.entries(tick)) assert.equal(state[key], value, `${id} ${key}`);
        expected = { ...expected, ...tick };
      }
    }
  }
});

test('cargo and uphill grade independently reduce launch and climbing speed', () => {
  for (const id of vehicleIds) {
    const initial = createVehicleMotionState(id);
    const cargoWeightKg = VEHICLE_CATALOG[id].cargoWeightKg;
    const ramp = { slope: 0.12 };
    for (const duration of [0.5, 1]) {
      const speed = env => advance(initial, duration, drive, env).state.speed;
      assert.ok(speed(ramp) < speed({}) * 0.95, id);
      assert.ok(speed({ slope: -0.12 }) > speed({}), id);
      if (cargoWeightKg > 0) {
        assert.ok(speed({ cargoWeightKg }) < speed({}), id);
        assert.ok(speed({ cargoWeightKg, ...ramp }) < speed(ramp), id);
      }
    }
  }
  const trike = createVehicleMotionState('cargo-trike');
  const ramp = { slope: 0.35 };
  assert.ok(advance(trike, 1, drive, ramp).state.speed > 0);
  assert.equal(advance(trike, 1, drive, { ...ramp, cargoWeightKg: 180 }).state.speed, 0);
  for (const id of ['bike', 'scooter']) {
    const speed = VEHICLE_CATALOG[id].dynamics.cruiseSpeed;
    const initial = { ...createVehicleMotionState(id), speed };
    assert.ok(advance(initial, 1, drive, { slope: 0.7 }).state.speed < speed, id);
  }
});

test('wet braking increases stopping distance on all 10 models', () => {
  for (const id of vehicleIds) {
    const initial = { ...createVehicleMotionState(id), speed: 8 };
    const dry = advance(initial, 3, { brake: true });
    const wet = advance(initial, 3, { brake: true }, { wet: true });
    assert.equal(dry.state.speed, 0, id);
    assert.equal(wet.state.speed, 0, id);
    assert.ok(wet.distance / dry.distance > 1.2, id);
  }
});

test('wet cornering increases slip and wide chassis roll outward', () => {
  const turn = { ...drive, right: 1 };
  for (const id of ['folding-bike', 'retro-moped', 'cargo-trike', 'micro-ev']) {
    const initial = { ...createVehicleMotionState(id), speed: 5 };
    const dry = advance(initial, 0.5, turn, { speedLimit: 5 }).state;
    const wet = advance(initial, 0.5, turn, { wet: true, speedLimit: 5 }).state;
    assert.ok(Math.abs(wet.slip) > Math.abs(dry.slip), id);
    assert.ok(Math.abs(wet.heading) < Math.abs(dry.heading), id);
    const inwardLean = VEHICLE_CATALOG[id].dynamics.steeringModel === 'lean';
    assert.ok(inwardLean ? dry.roll < 0 : dry.roll > 0, id);
  }
  const roll = id => advance({ ...createVehicleMotionState(id), speed: 5 }, 1, turn, { speedLimit: 5 }).state.roll;
  assert.ok(roll('cargo-trike') < roll('micro-ev') / 2);
});

test('four-wheel steering shares an instantaneous centre and respects the minimum rear-axle radius', () => {
  for (const id of ['micro-ev', 'changsha-taxi', 'food-van']) {
    const { wheelbase, trackWidth, turningRadius } = VEHICLE_CATALOG[id].dimensions;
    const initial = { ...createVehicleMotionState(id), speed: 2 };
    for (const right of [-1, 1]) {
      const result = advance(initial, 2, { ...drive, right }, { speedLimit: 2 });
      const { heading, steerLeft, steerRight } = result.state;
      const inner = right > 0 ? steerRight : steerLeft;
      const outer = right > 0 ? steerLeft : steerRight;
      near(wheelbase / Math.tan(Math.abs(inner)) + trackWidth / 2, turningRadius);
      near(wheelbase / Math.tan(Math.abs(outer)) - trackWidth / 2, turningRadius);
      near(4 / Math.abs(heading), turningRadius);
      near(Math.hypot(result.x, result.z) / (2 * Math.sin(Math.abs(heading) / 2)),
        Math.hypot(turningRadius, wheelbase / 2));
    }
    const fast = stepUniversalVehicle({ ...initial, speed: 12 }, { ...drive, right: 1 }, FIXED_PHYSICS_STEP);
    assert.ok(12 * FIXED_PHYSICS_STEP / Math.abs(fast.heading) >= turningRadius);
    const parked = stepUniversalVehicle(createVehicleMotionState(id), { right: 1 }, FIXED_PHYSICS_STEP);
    assert.equal(parked.heading, 0);
    assert.equal(parked.distance, 0);
  }
});

test('narrow old-town alleys admit bikes and reject four-wheel bodies by physical width', () => {
  const alleyWidth = 1.2;
  for (const id of ['bike', 'folding-bike']) {
    assert.deepEqual(canEnterRoadClass(id, 'alley', alleyWidth), { allowed: true, reason: null });
  }
  for (const id of ['micro-ev', 'changsha-taxi', 'food-van']) {
    assert.deepEqual(canEnterRoadClass(id, 'alley', alleyWidth), { allowed: false, reason: 'corridor-too-narrow' });
    assert.deepEqual(canEnterRoadClass(id, 'avenue', alleyWidth), { allowed: false, reason: 'corridor-too-narrow' });
    assert.deepEqual(canEnterRoadClass(id, 'alley', 4), { allowed: false, reason: 'road-class' });
    assert.deepEqual(canEnterRoadClass(id, 'avenue', 4), { allowed: true, reason: null });
  }
  const minimum = VEHICLE_CATALOG.bike.dimensions.width + 0.30;
  assert.equal(canEnterRoadClass('bike', 'alley', minimum).allowed, true);
  assert.equal(canEnterRoadClass('bike', 'alley', minimum - 0.001).allowed, false);
  assert.equal(canEnterRoadClass('bike', 'alley', NaN).reason, 'unknown-corridor-width');
  assert.equal(canEnterRoadClass('bike', 'unknown', 4).reason, 'unknown-road-class');
  assert.equal(canEnterRoadClass('unknown', 'avenue', 4).reason, 'unknown-vehicle');
});

test('footprint corners rotate with heading and retain the catalog width and length', () => {
  for (const id of vehicleIds) {
    const { width, length } = VEHICLE_CATALOG[id].dimensions;
    const corners = vehicleFootprintPoints(id, 10, 20, Math.PI / 2);
    assert.equal(corners.length, 4);
    near(Math.hypot(corners[1].x - corners[0].x, corners[1].z - corners[0].z), width);
    near(Math.hypot(corners[2].x - corners[1].x, corners[2].z - corners[1].z), length);
    near(corners[0].x, 10 + length / 2);
    near(corners[0].z, 20 - width / 2);
  }
});
