import { bikeStoppingSpeed, rideSafetyBrake, stepBike, stepScooter } from './bike-motion.mjs';
import {
  createDefaultVehicleMotion, FIXED_PHYSICS_STEP, MAX_FRAME_DT, SCOOTER_PERFORMANCE_PARTS, vehicleProfile,
} from './scooter-contract.mjs';
import { vehicleSpec } from './vehicle-contract.mjs';

const GRAVITY = 9.81;
const TICK_EPSILON = 1e-10;
// Total lateral clearance in metres, split equally between the two sides.
const CORRIDOR_CLEARANCE_M = 0.30;
const ROAD_CLASSES = ['alley', 'street', 'avenue'];
const LEGACY_MOTION = { bike: stepBike, scooter: stepScooter };
const CRUISE_THROTTLE = 0.65;
const RAIN_TIRE_BRAKE_GAIN = 0.22;
const RAIN_TIRE_SLIP_SCALE = 0.65;
const HEAVY_SUSPENSION_EXTRA_DAMPING = 6; // Additional pitch velocity decay per second.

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

function smoothRamp(value, start, end) {
  const t = clamp((value - start) / (end - start), 0, 1);
  return t * t * (3 - 2 * t);
}

// Wheel torque multipliers use the fraction of full speed as a proxy for the power band.
const TORQUE_CURVES = {
  pedal: speed => 1.1 - 0.82 * speed ** 2,
  electric: speed => 1.02 - 0.05 * smoothRamp(speed, 0, 0.60) - 0.74 * smoothRamp(speed, 0.60, 1),
  hybrid: speed => 0.98 + 0.08 * smoothRamp(speed, 0, 0.25) - 0.72 * smoothRamp(speed, 0.72, 1),
  'gas-cvt': speed => 0.85 + 0.50 * Math.min(speed, 0.72) - 0.80 * smoothRamp(speed, 0.72, 1),
  'sport-high-rev': speed => 0.68 + 0.12 * speed + 0.84 * smoothRamp(speed, 0.45, 0.76)
    - 1.22 * smoothRamp(speed, 0.82, 1),
};

function throttleOpening(input) {
  const forward = Number(input.forward) || 0;
  if (forward < 0 || input.brake || input.jump) return 0;
  if (Number.isFinite(input.throttle)) return clamp(input.throttle, 0, 1);
  if (input.boost || (input.run && forward > 0)) return 1;
  return CRUISE_THROTTLE * clamp(forward, 0, 1);
}

function throttleTarget(throttle, cruiseSpeed, topSpeed) {
  if (throttle <= CRUISE_THROTTLE) return cruiseSpeed * throttle / CRUISE_THROTTLE;
  return cruiseSpeed + (topSpeed - cruiseSpeed) * (throttle - CRUISE_THROTTLE) / (1 - CRUISE_THROTTLE);
}

function driveOpening(throttle, speed, target) {
  // Ease off near the requested speed. Road and safety limits are applied separately.
  return throttle * clamp((target - speed) / Math.max(0.5, target * 0.15), 0, 1);
}

function requireVehicle(vehicleId) {
  const model = vehicleSpec(vehicleId);
  if (!model) throw new RangeError(`Unknown vehicle: ${vehicleId}`);
  return model;
}

// Tactile ride-feel profiles keyed by vehicle category/chassis family.
const TACTILE_PROFILES = {
  bicycle: {
    isTwoWheeler: true, maxLeanRad: 0.32, leanSpeedRef: 6.5,
    windExposure: 1.0, windSpeedRef: 11, uphillSensitivity: 1.0,
    vibrationBase: 0.55, rainGrip: 0.87, stormGrip: 0.84, rainBrakeScale: 1.16, stormBrakeScale: 1.21,
  },
  ebike: {
    isTwoWheeler: true, maxLeanRad: 0.38, leanSpeedRef: 9.0,
    windExposure: 0.95, windSpeedRef: 15, uphillSensitivity: 0.62,
    vibrationBase: 0.42, rainGrip: 0.88, stormGrip: 0.85, rainBrakeScale: 1.15, stormBrakeScale: 1.20,
  },
  motorcycle: {
    isTwoWheeler: true, maxLeanRad: 0.48, leanSpeedRef: 14.0,
    windExposure: 0.92, windSpeedRef: 24, uphillSensitivity: 0.42,
    vibrationBase: 0.48, rainGrip: 0.87, stormGrip: 0.84, rainBrakeScale: 1.16, stormBrakeScale: 1.21,
  },
  trike: {
    isTwoWheeler: false, maxLeanRad: 0.045, leanSpeedRef: 8.0,
    windExposure: 0.78, windSpeedRef: 14, uphillSensitivity: 0.72,
    vibrationBase: 0.58, rainGrip: 0.88, stormGrip: 0.85, rainBrakeScale: 1.15, stormBrakeScale: 1.20,
  },
  car: {
    isTwoWheeler: false, maxLeanRad: 0.055, leanSpeedRef: 16.0,
    windExposure: 0.44, windSpeedRef: 28, uphillSensitivity: 0.36,
    vibrationBase: 0.26, rainGrip: 0.89, stormGrip: 0.86, rainBrakeScale: 1.13, stormBrakeScale: 1.18,
  },
};

function resolveTactileProfile(vehicleKind) {
  const raw = typeof vehicleKind === 'string' ? vehicleKind.trim().toLowerCase() : '';
  const model = raw ? vehicleSpec(raw) : null;
  let base;
  if (model) {
    if (model.chassis === 'human-light') base = TACTILE_PROFILES.bicycle;
    else if (model.category === 'motorcycle') base = TACTILE_PROFILES.motorcycle;
    else if (model.chassis === 'powered-two-wheel') base = TACTILE_PROFILES.ebike;
    else if (model.chassis === 'cargo-trike') base = TACTILE_PROFILES.trike;
    else base = TACTILE_PROFILES.car;
    const comfort = clamp(finiteOrZero(model.driveFeel?.suspensionComfort), 0, 1);
    const isolation = clamp(finiteOrZero(model.driveFeel?.cabinIsolation), 0, 1);
    return {
      ...base,
      windExposure: clamp(base.windExposure * (1 - isolation * 0.35), 0.18, 1),
      vibrationBase: clamp(base.vibrationBase * (1.15 - comfort * 0.55), 0.08, 0.85),
    };
  }
  if (!raw || raw === 'bicycle' || raw === 'bike' || raw === 'shared-bike' || raw === 'shared_bike') {
    return TACTILE_PROFILES.bicycle;
  }
  if (raw === 'ebike' || raw === 'e-bike' || raw === 'scooter' || raw === 'moped'
    || raw === 'shared-ebike' || raw === 'shared-scooter' || raw === 'shared_scooter') {
    return TACTILE_PROFILES.ebike;
  }
  if (raw === 'motorcycle' || raw === 'moto' || raw === 'motorbike') {
    return TACTILE_PROFILES.motorcycle;
  }
  if (raw === 'trike' || raw === 'trike-van' || raw === 'tricycle') {
    return TACTILE_PROFILES.trike;
  }
  if (raw === 'car' || raw === 'sedan' || raw === 'suv' || raw === 'taxi' || raw === 'van'
    || raw === 'shared-car' || raw === 'shared_car' || raw === 'private-car') {
    return TACTILE_PROFILES.car;
  }
  return TACTILE_PROFILES.bicycle;
}

function resolveWeatherGrip(weather, profile) {
  const key = typeof weather === 'string' ? weather.trim().toLowerCase() : 'clear';
  if (key === 'storm' || key === 'thunderstorm' || key === 'rainstorm') {
    return { gripFactor: profile.stormGrip, brakeDistanceScale: profile.stormBrakeScale, windBoost: 1.12 };
  }
  if (key === 'rain' || key === 'moderate_rain' || key === 'heavy_rain' || key === 'rainy') {
    return { gripFactor: profile.rainGrip, brakeDistanceScale: profile.rainBrakeScale, windBoost: 1.05 };
  }
  if (key === 'drizzle' || key === 'light_rain' || key === 'wet' || key === 'fog' || key === 'mist') {
    return { gripFactor: 0.93, brakeDistanceScale: 1.08, windBoost: 1.02 };
  }
  if (key === 'snow' || key === 'sleet') {
    return { gripFactor: 0.82, brakeDistanceScale: 1.24, windBoost: 1.08 };
  }
  return { gripFactor: 1, brakeDistanceScale: 1, windBoost: 1 };
}

// Pure tactile feel evaluator for camera tilt, river-wind audio/FX, wet braking and slope effort.
export function evaluateVehicleTactileFeel(params = {}) {
  const opts = params && typeof params === 'object' ? params : {};
  const profile = resolveTactileProfile(opts.vehicleKind);
  const speed = clamp(finiteOrZero(opts.speedMps), 0, 120);
  const steer = clamp(finiteOrZero(opts.steerInput), -1, 1);
  const slope = clamp(finiteOrZero(opts.slopeGrade), -0.5, 0.5);
  const reducedMotion = Boolean(opts.reducedMotion);

  const { gripFactor, brakeDistanceScale, windBoost } = resolveWeatherGrip(opts.weather, profile);

  const speedFactor = smoothRamp(speed, 0.4, profile.leanSpeedRef);
  const steerCurve = Math.sign(steer) * Math.abs(steer) ** 1.15;
  const wetConfidence = 0.55 + 0.45 * gripFactor;
  const motionScale = reducedMotion ? 0.35 : 1;
  const rawLean = (profile.isTwoWheeler ? 1 : -1)
    * steerCurve * speedFactor * profile.maxLeanRad * wetConfidence * motionScale;
  const leanLimit = profile.isTwoWheeler ? 0.52 : 0.08;
  const leanAngleRad = clamp(rawLean, -leanLimit, leanLimit) || 0;

  const rawWind = speed > 0
    ? (1 - Math.exp(-((speed / profile.windSpeedRef) ** 1.35))) * profile.windExposure * windBoost
    : 0;
  const windRushIntensity = clamp(rawWind, 0, 1);

  const rawUphill = slope > 0
    ? Math.tanh(slope * 7.5 * profile.uphillSensitivity)
    : slope < 0
      ? Math.tanh(slope * 4.2 * profile.uphillSensitivity)
      : 0;
  const uphillEffort = clamp(rawUphill, -0.5, 1) || 0;

  const speedBuzz = smoothRamp(speed, 0.3, profile.windSpeedRef * 1.1) * profile.vibrationBase;
  const cornerBuzz = Math.abs(steer) * speedFactor * 0.18;
  const wetBuzz = (1 - gripFactor) * speedFactor * 0.45;
  const climbBuzz = Math.max(0, uphillEffort) * speedFactor * 0.14;
  const handleVibration = speed > 0
    ? clamp((speedBuzz + cornerBuzz + wetBuzz + climbBuzz) * motionScale, 0, 1)
    : 0;

  return {
    leanAngleRad,
    windRushIntensity,
    gripFactor: clamp(gripFactor, 0.5, 1),
    brakeDistanceScale: clamp(brakeDistanceScale, 1, 1.6),
    uphillEffort,
    handleVibration,
  };
}

export function createVehicleMotionState(vehicleId) {
  requireVehicle(vehicleId);
  return {
    ...createDefaultVehicleMotion(vehicleId), vehicleId,
    pitch: 0, roll: 0, steerLeft: 0, steerRight: 0, wheelieHold: 0, wheelieSpent: false,
    remainder: 0, distance: 0, dx: 0, dz: 0, pedaling: false,
    tactileFeel: evaluateVehicleTactileFeel({ vehicleKind: vehicleId }),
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

function rainTireTick(state, input, dt, env, motion) {
  const profile = vehicleProfile('scooter');
  const safetyBrake = rideSafetyBrake(profile, true);
  const safeCap = Math.min(bikeStoppingSpeed(env.stopDistance ?? Infinity, state.speed, safetyBrake),
    Math.hypot(env.approachSpeed ?? 0, bikeStoppingSpeed(env.approachDistance ?? Infinity, state.speed, safetyBrake)));
  const brake = input.brake || input.jump || input.forward < 0;
  const brakeForce = brake ? profile.braking.rain : env.stopping || state.speed > safeCap ? safetyBrake : 0;
  const speed = Math.max(0, motion.speed - brakeForce * RAIN_TIRE_BRAKE_GAIN * dt);
  const slip = speed === 0 ? 0 : motion.slip * RAIN_TIRE_SLIP_SCALE;
  const distance = (state.speed + speed) * dt / 2;
  const travel = (state.heading + motion.heading) / 2 + (speed === 0 ? 0 : (state.slip + slip) / 2);
  return {
    ...motion, speed, slip, distance, dx: Math.sin(travel) * distance, dz: -Math.cos(travel) * distance,
    stuntPhase: motion.stunt === 'skid' ? motion.stuntPhase * RAIN_TIRE_SLIP_SCALE : motion.stuntPhase,
  };
}

function legacyTick(state, input, throttle, dt, env, model, massScale, gradeAccel, rainTire, heavySuspension) {
  // The legacy slip filter is linear. Scale its incoming history and output to keep the
  // existing slip angle continuous while reducing newly generated wet slip.
  let tunedState = rainTire ? { ...state, slip: state.slip / RAIN_TIRE_SLIP_SCALE } : state;
  const pitchDecay = heavySuspension ? Math.exp(-HEAVY_SUSPENSION_EXTRA_DAMPING * dt / 2) : 1;
  if (heavySuspension) tunedState = { ...tunedState, pitchRate: state.pitchRate * pitchDecay };
  const profile = vehicleProfile(model.id);
  const sprint = throttle > CRUISE_THROTTLE;
  const target = throttleTarget(throttle, profile.speed.cruise, profile.speed.sprint);
  const rideEnv = { ...env, speedLimit: env.speedLimit ?? profile.speed.sprint };
  const opening = driveOpening(throttle, state.speed, target);
  const torque = TORQUE_CURVES[model.powertrain](clamp(state.speed / profile.speed.sprint, 0, 1));
  const legacyTorque = model.id === 'scooter' ? 1 - 0.45 * clamp(state.speed / profile.speed.cruise, 0, 1) : 1;
  const riderInput = {
    ...input, analog: true, run: sprint,
    forward: input.forward < 0 ? input.forward : clamp(opening * torque / legacyTorque, 0, 1),
  };
  let motion = LEGACY_MOTION[model.id](tunedState, riderInput, dt, rideEnv);
  if (rainTire) motion = rainTireTick(state, riderInput, dt, rideEnv, motion);
  if (heavySuspension) motion.pitchRate *= pitchDecay;
  const next = { ...motion, roll: motion.lean, steerLeft: motion.steer, steerRight: motion.steer };
  if ((massScale === 1 && gradeAccel === 0) || env.stopping || !(riderInput.forward > 0)) {
    return next;
  }
  // Keep the old safety/speed caps and scooter stunt state. Adjust its positive drive impulse.
  const limit = Math.min(rideEnv.speedLimit, env.wet ? profile.speed.rain : Infinity);
  let drive = next.speed - state.speed;
  if (drive === 0 && state.speed > 0 && state.speed === limit && gradeAccel > 0) {
    // The legacy cap hides available propulsion while cruising exactly at the limit.
    const recoveryScale = model.id === 'scooter' && next.recovery > 0 ? 0.36 : 1;
    drive = profile.acceleration * throttle * torque * recoveryScale * dt;
  }
  if (drive <= 0) return next;
  const speed = clamp(state.speed + drive * massScale - gradeAccel * dt, 0,
    Math.min(limit, env.stopDistance != null || env.approachDistance != null ? next.speed : Infinity));
  const distance = next.distance + (speed - next.speed) * dt / 2;
  const scale = distance / next.distance;
  return { ...next, speed, distance, dx: next.dx * scale, dz: next.dz * scale };
}

function chassisTick(state, input, throttle, dt, env, model, tuning, massScale, gradeAccel) {
  const { dynamics, dimensions } = model;
  const { speed, heading } = state;
  const wetGrip = env.wet ? dynamics.rainBrakeScale : 1;
  const brakeCapacity = dynamics.brake * wetGrip;
  const cap = Math.max(0, Math.min(env.speedLimit ?? Infinity, dynamics.boostSpeed));
  const braking = Boolean(env.stopping || input.brake || input.jump || input.forward < 0);
  const target = throttleTarget(throttle, dynamics.cruiseSpeed, dynamics.boostSpeed);
  const speedRatio = clamp(speed / dynamics.boostSpeed, 0, 1);
  const slowingForCap = speed > cap;
  const brakeForce = braking ? brakeCapacity : slowingForCap ? brakeCapacity * 0.4 : 0;
  const drive = brakeForce ? 0 : driveOpening(throttle, speed, target) * dynamics.accel
    * TORQUE_CURVES[model.powertrain](speedRatio) * massScale;
  const coast = brakeForce ? 0 : Math.min(dynamics.coastDrag * speed, Math.max(0, speed - target) / 0.35);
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
  const throttle = env.stopping ? 0 : throttleOpening(input);
  const tuning = CHASSIS[model.chassis];
  const cargo = clamp(finiteOrZero(env.cargoWeightKg), 0, model.cargoWeightKg);
  const scooter = model.id === 'scooter';
  const rainTire = scooter && env.wet && env.loadout?.tire === SCOOTER_PERFORMANCE_PARTS.tire;
  const heavySuspension = scooter && env.loadout?.suspension === SCOOTER_PERFORMANCE_PARTS.suspension;
  const stockMassScale = tuning.massKg / (tuning.massKg + cargo);
  // Recover half the cargo-induced drive loss, with no propulsion bonus when unloaded.
  const massScale = heavySuspension ? (1 + stockMassScale) / 2 : stockMassScale;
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
      ? legacyTick(motion, input, throttle, FIXED_PHYSICS_STEP, env, model, massScale, gradeAccel, rainTire, heavySuspension)
      : chassisTick(motion, input, throttle, FIXED_PHYSICS_STEP, env, model, tuning, massScale, gradeAccel);
    motion = { ...motion, ...next };
    distance += next.distance;
    dx += next.dx;
    dz += next.dz;
  }
  const steerInput = env.stopping ? 0 : clamp(finiteOrZero(input.right), -1, 1);
  const weather = typeof env.weather === 'string' && env.weather.trim()
    ? env.weather
    : (env.wet ? 'rain' : 'clear');
  const tactileFeel = evaluateVehicleTactileFeel({
    vehicleKind: model.id,
    speedMps: motion.speed,
    steerInput,
    slopeGrade: env.slope,
    weather,
    reducedMotion: Boolean(env.reducedMotion),
  });
  return {
    ...motion,
    remainder: Math.max(0, elapsed - ticks * FIXED_PHYSICS_STEP),
    distance,
    dx,
    dz,
    tactileFeel,
  };
}
