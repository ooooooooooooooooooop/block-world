import assert from 'node:assert/strict';
import test from 'node:test';
import { stepBike, stepScooter } from '../src/bike-motion.mjs';
import { FIXED_PHYSICS_STEP, vehicleProfile } from '../src/scooter-contract.mjs';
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
    [2, { boost: true, right: 0.65, wheelie: true }, {}],
    [1, { throttle: 0.35, right: -0.45 }, { wet: true }],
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
    assert.ok(reference[1].speed > 0 && reference.at(-1).distance > 0);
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

test('bike and scooter preserve legacy handbrake and safety ticks with the new throttle', () => {
  for (const [id, step] of [['bike', stepBike], ['scooter', stepScooter]]) {
    let state = { ...createVehicleMotionState(id), speed: 6 };
    let expected = { ...state };
    for (const [input, env, ticks] of [
      [{ throttle: 1, brake: true, right: 0.75 }, { wet: true }, 20],
      [{ throttle: 1 }, { stopping: true, stopDistance: 0.8 }, 20],
    ]) {
      for (let i = 0; i < ticks; i++) {
        const tick = step(expected, input, FIXED_PHYSICS_STEP, env);
        state = stepUniversalVehicle(state, input, FIXED_PHYSICS_STEP, env);
        for (const [key, value] of Object.entries(tick)) assert.equal(state[key], value, `${id} ${key}`);
        expected = { ...expected, ...tick };
      }
    }
  }
  const scooter = { ...createVehicleMotionState('scooter'), speed: 6 };
  const lifted = advance(scooter, 0.5, { throttle: 0.65, wheelie: true }).state;
  assert.equal(lifted.stunt, 'wheelie');
  assert.ok(lifted.motionPitch > 0);
});

test('digital forward settles at city cruise and boost approaches the catalog limit', () => {
  for (const id of vehicleIds.filter(id => id !== 'bike' && id !== 'scooter')) {
    const initial = createVehicleMotionState(id);
    const { cruiseSpeed, boostSpeed } = VEHICLE_CATALOG[id].dynamics;
    const cruised = advance(initial, 45, { forward: true }, {}, 30).state;
    near(cruised.speed, cruiseSpeed, cruiseSpeed * 0.01);
    const boosted = advance(cruised, 135, { ...drive, run: true }, {}, 30).state;
    near(boosted.speed, boostSpeed, boostSpeed * 0.01);
    assert.ok(boosted.speed <= boostSpeed, id);
  }
});

test('light and intermediate throttle settle at distinct speeds, and releasing the pedal coasts', () => {
  for (const id of ['bike', 'scooter', 'micro-ev', 'supercar']) {
    const initial = createVehicleMotionState(id);
    const light = advance(initial, 15, { throttle: 0.35 }, {}, 60).state;
    const intermediate = advance(initial, 15, { throttle: 0.5 }, {}, 60).state;
    const full = advance(initial, 15, { throttle: 1 }, {}, 60).state;
    const cruise = ['bike', 'scooter'].includes(id)
      ? vehicleProfile(id).speed.cruise : VEHICLE_CATALOG[id].dynamics.cruiseSpeed;
    assert.ok(light.speed > 0 && light.speed < cruise * 0.6, id);
    assert.ok(intermediate.speed > light.speed && full.speed > intermediate.speed, id);
    near(advance(light, 5, { throttle: 0.35 }, {}, 60).state.speed, light.speed, 0.05);
    assert.ok(advance(full, 5, { throttle: 0.35 }, {}, 60).state.speed < full.speed, id);
    const coast = advance(light, 1, { forward: true, throttle: 0 }).state;
    const braked = advance(light, 1, { throttle: 1, brake: true }).state;
    assert.ok(coast.speed > braked.speed && coast.speed < light.speed, id);
  }
  const initial = createVehicleMotionState('micro-ev');
  const tick = input => stepUniversalVehicle(initial, input, FIXED_PHYSICS_STEP);
  assert.deepEqual(tick({ boost: true }), tick({ throttle: 1 }));
  assert.deepEqual(tick({ forward: true, run: true }), tick({ throttle: 1 }));
  assert.deepEqual(tick({ forward: 0.5, analog: true }), tick({ throttle: 0.325 }));
  assert.deepEqual(tick({ throttle: 3 }), tick({ throttle: 1 }));
  assert.deepEqual(tick({ throttle: -1 }), tick({ throttle: 0 }));
  assert.equal(tick({ forward: -1, throttle: 1 }).speed, 0);
});

test('five powertrains deliver different acceleration across their speed bands', () => {
  const sample = (id, fraction) => {
    const { accel, boostSpeed } = VEHICLE_CATALOG[id].dynamics;
    const initial = { ...createVehicleMotionState(id), speed: boostSpeed * fraction };
    const next = stepUniversalVehicle(initial, { throttle: 1 }, FIXED_PHYSICS_STEP);
    return (next.speed - initial.speed) / (FIXED_PHYSICS_STEP * accel);
  };
  const [pedalLow, pedalMid, pedalHigh] = [0.1, 0.5, 0.75].map(fraction => sample('road-bike', fraction));
  assert.ok(pedalLow - pedalMid < pedalMid - pedalHigh);
  assert.ok(pedalHigh < pedalLow * 0.65);
  const [evLow, evMid, evHigh] = [0.1, 0.5, 0.8].map(fraction => sample('sport-coupe', fraction));
  assert.ok(evLow > evMid && evMid > evHigh && evMid > evLow * 0.9);
  const [hybridLow, hybridMid, hybridHigh] = [0.1, 0.5, 0.75].map(fraction => sample('hybrid-sedan', fraction));
  assert.ok(Math.max(hybridLow, hybridMid, hybridHigh) - Math.min(hybridLow, hybridMid, hybridHigh) < 0.1);
  const [gasLow, gasMid, gasHigh] = [0.1, 0.35, 0.6].map(fraction => sample('retro-moped', fraction));
  assert.ok(evLow > gasLow && gasMid > gasLow && gasHigh > gasMid);
  near(gasMid - gasLow, gasHigh - gasMid);
  const [sportLow, sportMid, sportHigh, sportEnd] = [0.1, 0.45, 0.78, 0.95]
    .map(fraction => sample('sport-moto', fraction));
  assert.ok(sportMid < gasMid && sportHigh > sportLow * 2 && sportEnd < sportHigh);
});

test('supercar reaches 100 km/h in 2.7–3.1 seconds at full throttle', () => {
  const target = 100 / 3.6;
  const times = [30, 60, 120].map(fps => {
    let state = createVehicleMotionState('supercar');
    for (let frame = 0; frame < fps * 4; frame++) {
      const previousSpeed = state.speed;
      state = stepUniversalVehicle(state, { throttle: 1 }, 1 / fps);
      if (state.speed >= target) return (frame + (target - previousSpeed) / (state.speed - previousSpeed)) / fps;
    }
    assert.fail('The supercar did not reach 100 km/h');
  });
  for (const time of times) {
    assert.ok(time >= 2.7 && time <= 3.1, `0–100 km/h: ${time.toFixed(3)} s`);
    near(time, times[2], times[2] * 0.02);
  }
});

test('cargo and uphill grade independently reduce launch and climbing speed', () => {
  for (const id of vehicleIds) {
    const initial = createVehicleMotionState(id);
    const cargoWeightKg = VEHICLE_CATALOG[id].cargoWeightKg;
    const ramp = { slope: 0.04 };
    for (const duration of [0.5, 1]) {
      const speed = env => advance(initial, duration, drive, env).state.speed;
      assert.ok(speed(ramp) < speed({}) * 0.95, id);
      assert.ok(speed({ slope: -0.04 }) > speed({}), id);
      if (cargoWeightKg > 0) {
        assert.ok(speed({ cargoWeightKg }) < speed({}), id);
        assert.ok(speed({ cargoWeightKg, ...ramp }) < speed(ramp), id);
      }
    }
  }
  const trike = createVehicleMotionState('cargo-trike');
  const ramp = { slope: 0.15 };
  assert.ok(advance(trike, 1, { boost: true }, ramp).state.speed > 0);
  assert.equal(advance(trike, 1, { boost: true }, { ...ramp, cargoWeightKg: 180 }).state.speed, 0);
  for (const id of ['bike', 'scooter']) {
    const speed = vehicleProfile(id).speed.cruise;
    const initial = { ...createVehicleMotionState(id), speed };
    assert.ok(advance(initial, 1, drive, { slope: 0.7 }).state.speed < speed, id);
  }
});

test('wet braking increases stopping distance on every model according to its tire grip', () => {
  for (const id of vehicleIds) {
    const initial = { ...createVehicleMotionState(id), speed: 8 };
    const dry = advance(initial, 3, { brake: true });
    const wet = advance(initial, 3, { brake: true }, { wet: true });
    assert.equal(dry.state.speed, 0, id);
    assert.equal(wet.state.speed, 0, id);
    assert.ok(wet.distance > dry.distance, id);
    near(wet.distance / dry.distance, 1 / VEHICLE_CATALOG[id].dynamics.rainBrakeScale, 0.001);
  }
});

test('four-wheel models have distinct launch, low-speed turning and wet cornering', () => {
  const launch = id => advance(createVehicleMotionState(id), 1, drive).state.speed;
  assert.ok(launch('hybrid-sedan') < launch('changsha-taxi'));
  const corner = (id, speed, wet = false) => advance(
    { ...createVehicleMotionState(id), speed }, 1, { ...drive, right: 1 }, { speedLimit: speed, wet },
  ).state;
  assert.ok(corner('city-hatchback', 2).heading > corner('hybrid-sedan', 2).heading);
  assert.ok(corner('urban-suv', 12, true).heading > corner('changsha-taxi', 12, true).heading);
  const coupe = corner('sport-coupe', 12, true);
  for (const id of vehicleIds.filter(id => VEHICLE_CATALOG[id].chassis === 'urban-four-wheel' && id !== 'sport-coupe')) {
    assert.ok(launch('sport-coupe') > launch(id), id);
    assert.ok(coupe.heading > corner(id, 12, true).heading, id);
  }
});

test('scooter rain tires shorten wet braking by 15–20% and reduce wet corner slip', () => {
  const loadout = { tire: 'scooter-tire-rain' };
  const wet = { wet: true };
  const initial = { ...createVehicleMotionState('scooter'), speed: 8 };
  const brake = { brake: true };
  const stock = advance(initial, 3, brake, wet);
  const upgraded = advance(initial, 3, brake, { ...wet, loadout });
  assert.equal(stock.state.speed, 0);
  assert.equal(upgraded.state.speed, 0);
  const reduction = 1 - upgraded.distance / stock.distance;
  assert.ok(reduction >= 0.15 && reduction <= 0.20, `wet stopping distance reduction: ${reduction}`);

  const turn = { ...brake, right: 1 };
  const stockSlip = Math.abs(advance(initial, 0.25, turn, wet).state.slip);
  const upgradedSlip = Math.abs(advance(initial, 0.25, turn, { ...wet, loadout }).state.slip);
  assert.ok(stockSlip > 0.2 && upgradedSlip < stockSlip * 0.7);
  assert.deepEqual(advance(initial, 0.25, turn, { loadout }), advance(initial, 0.25, turn));

  const bike = { ...createVehicleMotionState('bike'), speed: 8 };
  assert.deepEqual(advance(bike, 3, brake, { ...wet, loadout }), advance(bike, 3, brake, wet));
});

test('reinforced scooter suspension halves loaded launch loss, sustains climbs and damps pitch rebound', () => {
  const loadout = { suspension: 'scooter-suspension-heavy' };
  const initial = createVehicleMotionState('scooter');
  const cargoWeightKg = VEHICLE_CATALOG.scooter.cargoWeightKg;
  const launch = env => advance(initial, FIXED_PHYSICS_STEP, drive, env).state.speed / FIXED_PHYSICS_STEP;
  const unloaded = launch({});
  const loaded = launch({ cargoWeightKg });
  near(launch({ loadout }), unloaded);
  near(unloaded - launch({ cargoWeightKg, loadout }), (unloaded - loaded) / 2);

  const hill = { slope: 0.30, cargoWeightKg };
  const stock = advance(initial, 6, drive, hill);
  const upgraded = advance(initial, 6, drive, { ...hill, loadout });
  assert.ok(upgraded.state.speed > stock.state.speed + 1, `${upgraded.state.speed} vs ${stock.state.speed} m/s`);
  assert.ok(upgraded.distance > stock.distance + 4, `${upgraded.distance} vs ${stock.distance} m`);

  const compressed = { ...initial, pitch: -0.10, motionPitch: -0.10 };
  const stockRebound = advance(compressed, 0.25, {}).state.motionPitch;
  const upgradedRebound = advance(compressed, 0.25, {}, { loadout }).state.motionPitch;
  assert.ok(stockRebound > 0.01 && Math.abs(upgradedRebound) < stockRebound / 2);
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
  for (const id of vehicleIds.filter(id => VEHICLE_CATALOG[id].chassis === 'urban-four-wheel')) {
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
