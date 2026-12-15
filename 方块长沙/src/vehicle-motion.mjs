import { stepBike, stepScooter } from './bike-motion.mjs';
import { createDefaultVehicleMotion, FIXED_PHYSICS_STEP, MAX_FRAME_DT, vehicleProfile } from './scooter-contract.mjs';
import { vehicleSpec } from './vehicle-contract.mjs';

const GRAVITY = 9.81;
const TICK_EPSILON = 1e-10;
// Total lateral clearance in metres, split equally between the two sides.
const CORRIDOR_CLEARANCE_M = 0.30;
const ROAD_CLASSES = ['alley', 'street', 'avenue'];
const LEGACY_MOTION = { bike: stepBike, scooter: stepScooter };

// Gameplay values. Mass includes the rider/driver and excludes the adjustable cargo.
const CHASSIS = {
  'human-light': { massKg: 85, lateralLimit: 3.5, rollGain: -1, maxRoll: 0.30, rollTime: 0.10 },
  'powered-two-wheel': { massKg: 170, lateralLimit: 4.5, rollGain: -1, maxRoll: 0.45, rollTime: 0.13 },
  'cargo-trike': { massKg: 240, lateralLimit: 3.1, rollGain: 0.14, maxRoll: 0.055, rollTime: 0.17 },
  'urban-four-wheel': { massKg: 950, lateralLimit: 5.8, rollGain: 0.38, maxRoll: 0.14, rollTime: 0.22 },
};

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const finiteOrZero = value => Number.isFinite(value) ? value : 0;
const relax = (value, target, time, dt) => target + (value - target) * Math.exp(-dt / time);

function requireVehicle(vehicleId) {
  const model = vehicleSpec(vehicleId);
  if (!model) throw new RangeError(`Unknown vehicle: ${vehicleId}`);
  return model;
}

export function createVehicleMotionState(vehicleId) {
  requireVehicle(vehicleId);
  return {
    ...createDefaultVehicleMotion(vehicleId), vehicleId,
    pitch: 0, roll: 0, steerLeft: 0, steerRight: 0, wheelieHold: 0, wheelieSpent: false,
    remainder: 0, distance: 0, dx: 0, dz: 0, pedaling: false,
  };
}

// A vehicle's roadClass is its narrowest compatible class. Width is tested on every class.
export function canEnterRoadClass(vehicleId, roadClass, corridorWidthM) {
  const model = vehicleSpec(vehicleId);
  if (!model) return { allowed: false, reason: 'unknown-vehicle' };
  const roadRank = ROAD_CLASSES.indexOf(roadClass);
  if (roadRank < 0) return { allowed: false, reason: 'unknown-road-class' };
  if (!Number.isFinite(corridorWidthM) || corridorWidthM <= 0) {
    return { allowed: false, reason: 'unknown-corridor-width' };
  }
  if (corridorWidthM < model.dimensions.width + CORRIDOR_CLEARANCE_M) {
    return { allowed: false, reason: 'corridor-too-narrow' };
  }
  if (roadRank < ROAD_CLASSES.indexOf(model.roadClass)) {
    return { allowed: false, reason: 'road-class' };
  }
  return { allowed: true, reason: null };
}

// Four perimeter corners around the body centre. At heading 0 the front points to -Z.
export function vehicleFootprintPoints(vehicleId, x, z, heading) {
  const { length, width } = requireVehicle(vehicleId).dimensions;
  const sin = Math.sin(heading);
  const cos = Math.cos(heading);
  return [[-width / 2, length / 2], [width / 2, length / 2],
    [width / 2, -length / 2], [-width / 2, -length / 2]].map(([right, forward]) => ({
    x: x + right * cos + forward * sin,
    z: z + right * sin - forward * cos,
  }));
}

function legacyTick(state, input, dt, env, model, massScale, gradeAccel) {
  const motion = LEGACY_MOTION[model.id](state, input, dt, env);
  const next = { ...motion, roll: motion.lean, steerLeft: motion.steer, steerRight: motion.steer };
  if ((massScale === 1 && gradeAccel === 0) || env.stopping || input.brake || input.jump || !(input.forward > 0)) {
    return next;
  }
  // Keep the old safety/speed caps and scooter stunt state. Adjust its positive drive impulse.
  const profile = vehicleProfile(model.id);
  const limit = Math.min(env.speedLimit ?? (input.run ? profile.speed.sprint : profile.speed.cruise),
    env.wet ? profile.speed.rain : Infinity);
  let drive = next.speed - state.speed;
  if (drive === 0 && state.speed > 0 && state.speed === limit && gradeAccel > 0) {
    // The legacy cap hides available propulsion while cruising exactly at the limit.
    const throttle = model.id === 'bike' && !input.analog ? 1 : clamp(input.forward, 0, 1);
    const torque = model.id === 'scooter'
      ? (1 - 0.45 * clamp(state.speed / profile.speed.cruise, 0, 1)) * (next.recovery > 0 ? 0.36 : 1)
      : 1;
    drive = profile.acceleration * throttle * torque * dt;
  }
  if (drive <= 0) return next;
  const speed = clamp(state.speed + drive * massScale - gradeAccel * dt, 0,
    Math.min(limit, env.stopDistance != null || env.approachDistance != null ? next.speed : Infinity));
  const distance = next.distance + (speed - next.speed) * dt / 2;
  const scale = distance / next.distance;
  return { ...next, speed, distance, dx: next.dx * scale, dz: next.dz * scale };
}

function chassisTick(state, input, dt, env, model, tuning, massScale, gradeAccel) {
  const { dynamics, dimensions } = model;
  const { speed, heading } = state;
  const wetGrip = env.wet ? dynamics.rainBrakeScale : 1;
  const brakeCapacity = dynamics.brake * wetGrip;
  const cap = Math.max(0, Math.min(env.speedLimit ?? Infinity, input.run ? dynamics.boostSpeed : dynamics.cruiseSpeed));
  const braking = Boolean(env.stopping || input.brake || input.jump || input.forward < 0);
  const throttle = braking ? 0 : clamp(finiteOrZero(input.forward), 0, 1);
  const torque = dynamics.accel * (1 - 0.42 * clamp(speed / dynamics.cruiseSpeed, 0, 1));
  const drive = throttle * torque * massScale;
  const slowingForCap = speed > cap;
  const brakeForce = braking ? brakeCapacity : slowingForCap ? brakeCapacity * 0.4 : 0;
  const coast = throttle || brakeForce ? 0 : dynamics.coastDrag * speed;
  const predictedSpeed = speed + (drive - coast - brakeForce - gradeAccel) * dt;
  const nextSpeed = braking || slowingForCap
    ? clamp(predictedSpeed, 0, speed)
    : clamp(predictedSpeed, 0, cap);
  const averageSpeed = (speed + nextSpeed) / 2;

  const steerInput = env.stopping ? 0 : clamp(finiteOrZero(input.right), -1, 1);
  const steer = -steerInput * Math.atan(dimensions.wheelbase / dimensions.turningRadius);
  const desiredCurvature = -Math.tan(steer) / dimensions.wheelbase;
  const lateralDemand = averageSpeed ** 2 * desiredCurvature;
  // Longitudinal braking and cornering share the available tire grip.
  const brakeShare = brakeForce / dynamics.brake;
  const lateralGrip = tuning.lateralLimit * wetGrip * Math.sqrt(1 - brakeShare ** 2);
  const lateralAccel = clamp(lateralDemand, -lateralGrip, lateralGrip);
  const yaw = averageSpeed > 0 ? lateralAccel * dt / averageSpeed : 0;
  const slipTarget = 0.45 * Math.atan2(lateralAccel - lateralDemand, GRAVITY * wetGrip) / (Math.PI / 2);
  const slip = nextSpeed === 0 ? 0 : relax(state.slip, slipTarget, env.wet ? 0.22 : 0.11, dt);
  const rollTarget = clamp(tuning.rollGain * Math.atan2(lateralAccel, GRAVITY), -tuning.maxRoll, tuning.maxRoll);
  const roll = relax(state.roll, rollTarget, tuning.rollTime / Math.sqrt(massScale), dt);
  const pitchTarget = clamp((nextSpeed - speed) / dt * 0.007, -0.09, 0.06);
  const pitch = relax(state.pitch, pitchTarget, 0.14, dt);

  // Curvature is defined at the rear axle. Translate its arc to the body centre.
  const halfYaw = yaw / 2;
  const travel = heading + halfYaw + (state.slip + slip) / 2;
  const arcChord = averageSpeed * dt * (halfYaw === 0 ? 1 : Math.sin(halfYaw) / halfYaw);
  const centreOffset = dimensions.wheelbase / 2;
  const centreChord = 2 * centreOffset * Math.sin(halfYaw);
  const dx = Math.sin(travel) * arcChord + Math.cos(heading + halfYaw) * centreChord;
  const dz = -Math.cos(travel) * arcChord + Math.sin(heading + halfYaw) * centreChord;

  // Each steerable wheel points toward the same instantaneous centre of rotation.
  const halfTrack = dynamics.steeringModel === 'ackermann' ? dimensions.trackWidth / 2 : 0;
  const steerLeft = Math.atan2(-desiredCurvature * dimensions.wheelbase, 1 + desiredCurvature * halfTrack);
  const steerRight = Math.atan2(-desiredCurvature * dimensions.wheelbase, 1 - desiredCurvature * halfTrack);
  return {
    speed: nextSpeed, heading: heading + yaw, steer, steerLeft, steerRight,
    roll, lean: roll, pitch, motionPitch: pitch, pitchRate: (pitch - state.pitch) / dt, slip,
    distance: Math.hypot(dx, dz), dx, dz, pedaling: model.chassis === 'human-light' && throttle > 0,
  };
}

// dt is in seconds. slope is signed rise/run along the vehicle's travel, positive uphill.
// Each call returns frame-local displacement and carries the fractional tick into the next call.
export function stepUniversalVehicle(state, input = {}, dt = 0, env = {}) {
  const model = requireVehicle(state.vehicleId);
  const tuning = CHASSIS[model.chassis];
  const cargo = clamp(finiteOrZero(env.cargoWeightKg), 0, model.cargoWeightKg);
  const massScale = tuning.massKg / (tuning.massKg + cargo);
  const gradeAccel = GRAVITY * Math.sin(Math.atan(finiteOrZero(env.slope)));
  const elapsed = state.remainder + clamp(finiteOrZero(dt), 0, MAX_FRAME_DT);
  const ticks = Math.floor((elapsed + TICK_EPSILON) / FIXED_PHYSICS_STEP);
  const legacy = Object.hasOwn(LEGACY_MOTION, model.id);
  let motion = state;
  let distance = 0;
  let dx = 0;
  let dz = 0;
  for (let tick = 0; tick < ticks; tick++) {
    const next = legacy
      ? legacyTick(motion, input, FIXED_PHYSICS_STEP, env, model, massScale, gradeAccel)
      : chassisTick(motion, input, FIXED_PHYSICS_STEP, env, model, tuning, massScale, gradeAccel);
    motion = { ...motion, ...next };
    distance += next.distance;
    dx += next.dx;
    dz += next.dz;
  }
  return { ...motion, remainder: Math.max(0, elapsed - ticks * FIXED_PHYSICS_STEP), distance, dx, dz };
}
