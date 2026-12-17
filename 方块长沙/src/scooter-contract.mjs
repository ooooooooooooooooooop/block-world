export const VEHICLE_KINDS = Object.freeze(['bike', 'scooter']);
export const MOBILITY_MODES = Object.freeze(['walk', 'ride', 'stopping']);
export const STUNT_KINDS = Object.freeze(['none', 'wheelie', 'skid']);
export const FIXED_PHYSICS_STEP = 1 / 120;
export const MAX_FRAME_DT = 0.05;
export const RIDE_INVITE_MS = 15_000;
export const VEHICLE_PART_SLOTS = Object.freeze(['paint', 'horn', 'rear', 'front', 'wind']);
export const SCOOTER_PERFORMANCE_PARTS = Object.freeze({
  tire: 'scooter-tire-rain',
  suspension: 'scooter-suspension-heavy',
});
export const SCOOTER_DOM_IDS = Object.freeze([
  'vehicle-picker', 'vehicle-loadout', 'vehicle-preview', 'touch-wheelie', 'touch-brake',
  'delivery-board', 'delivery-status', 'delivery-action', 'ride-challenge', 'ride-challenge-status',
]);

const radians = degrees => degrees * Math.PI / 180;

// Lengths are in metres, speeds in m/s, and angles in radians. The local forward axis is -Z.
function profile({ kind, speed, acceleration, braking, coastDamping, collision, wheelRadius, contacts, pose, turn }) {
  const { halfWheelbase } = collision;
  return Object.freeze({
    kind, modelId: kind,
    speed: Object.freeze(speed),
    acceleration,
    braking: Object.freeze({ ...braking, rainFactor: braking.rain / braking.dry }),
    coastDamping,
    collision: Object.freeze(collision),
    wheelbase: 2 * halfWheelbase,
    wheelRadius,
    contacts: Object.freeze({
      saddle: Object.freeze(contacts.saddle),
      grip: Object.freeze(contacts.grip),
      foot: Object.freeze(contacts.foot),
      frontWheel: Object.freeze([0, 0, -halfWheelbase]),
      rearWheel: Object.freeze([0, 0, halfWheelbase]),
    }),
    pose: Object.freeze(pose),
    turn: Object.freeze(turn),
  });
}

const BIKE_PROFILE = profile({
  kind: 'bike',
  speed: { cruise: 12, sprint: 18, shared: 7, sharedSprint: 9, rain: 12 },
  acceleration: 5,
  braking: { dry: 9, rain: 7, cruise: 3, safety: 6 },
  coastDamping: 0.8,
  collision: { radius: 0.36, height: 2.05, gap: 0, halfWheelbase: 0.5, rearOverhang: 0 },
  wheelRadius: 0.32,
  contacts: { saddle: [0, 0.9025, 0.18], grip: [0.275, 1.03, -0.57], foot: [0.126, 0.4475, 0.028] },
  pose: { maxSteer: radians(25), maxLean: radians(15), maxPitchUp: radians(25), maxPitchDown: radians(25) },
  turn: { maxRate: radians(100), lateralLimit: 3.5, leanTime: 0.10 },
});

// Initial game-model dimensions and tuning for the scooter.
const SCOOTER_PROFILE = profile({
  kind: 'scooter',
  speed: { cruise: 14, sprint: 19, shared: 7, sharedSprint: 9, rain: 12 },
  acceleration: 7,
  braking: { dry: 10, rain: 6.5, cruise: 3.5, safety: 6 },
  coastDamping: 0.55,
  collision: { radius: 0.4, height: 2.05, gap: 0, halfWheelbase: 0.62, rearOverhang: 0.34 },
  wheelRadius: 0.24,
  contacts: { saddle: [0, 0.79, 0.15], grip: [0.29, 1.04, -0.5], foot: [0.14, 0.29, -0.17] },
  pose: { maxSteer: radians(28), maxLean: radians(25), maxPitchUp: radians(48), maxPitchDown: radians(26) },
  turn: { maxRate: radians(95), lateralLimit: 4.5, leanTime: 0.13 },
});

export function vehicleProfile(kind) {
  return kind === 'scooter' ? SCOOTER_PROFILE : BIKE_PROFILE;
}

export const DEFAULT_VEHICLE_LOADOUT = Object.freeze({
  modelId: BIKE_PROFILE.modelId, paint: null, horn: null, rear: null, front: null, wind: null,
});

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
// The visual ID is the ledger SKU, in the scooter-<slot>-<name> namespace.
const partId = (slot, value) => {
  const prefix = `scooter-${slot}-`;
  return typeof value === 'string' && value.startsWith(prefix) && value.length <= 32 &&
    /^[a-z0-9][a-z0-9-]*$/.test(value.slice(prefix.length)) ? value : null;
};
const modelIds = Object.freeze([BIKE_PROFILE.modelId, SCOOTER_PROFILE.modelId]);

export function normalizeVehicleLoadout(raw) {
  const input = isRecord(raw) ? raw : {};
  const loadout = {
    modelId: modelIds.includes(input.modelId) ? input.modelId : DEFAULT_VEHICLE_LOADOUT.modelId,
  };
  for (const slot of VEHICLE_PART_SLOTS) {
    loadout[slot] = loadout.modelId === SCOOTER_PROFILE.modelId ? partId(slot, input[slot]) : null;
  }
  if (loadout.modelId === SCOOTER_PROFILE.modelId) {
    for (const [slot, sku] of Object.entries(SCOOTER_PERFORMANCE_PARTS)) {
      if (input[slot] === sku) loadout[slot] = sku;
    }
  }
  return loadout;
}

function hasStock(inventory, sku) {
  return sku !== null && isRecord(inventory) && Object.hasOwn(inventory, sku) &&
    Number.isSafeInteger(inventory[sku]) && inventory[sku] > 0;
}

// The ledger supplies inventory, vehicleLoadout, and a single-use vehicleRental.
// If the rental has expiresAt (epoch ms), the caller also supplies nowMs.
export function resolveVehicleEntitlement(snapshot, desiredKind) {
  const inventory = snapshot?.inventory;
  const rental = snapshot?.vehicleRental;
  const nowMs = snapshot?.nowMs;
  const owned = desiredKind === 'scooter' && hasStock(inventory, SCOOTER_PROFILE.modelId);
  const rented = desiredKind === 'scooter' && rental?.kind === 'scooter' &&
    rental.remainingUses === 1 &&
    (rental.expiresAt === undefined || (
      Number.isSafeInteger(rental.expiresAt) && Number.isSafeInteger(nowMs) &&
      nowMs >= 0 && nowMs < rental.expiresAt
    ));

  if (!owned && !rented) return { kind: 'bike', source: 'free', loadout: { ...DEFAULT_VEHICLE_LOADOUT } };
  const loadout = { ...DEFAULT_VEHICLE_LOADOUT, modelId: SCOOTER_PROFILE.modelId };
  if (owned) {
    const equipped = normalizeVehicleLoadout(snapshot.vehicleLoadout);
    if (equipped.modelId === loadout.modelId) {
      for (const slot of VEHICLE_PART_SLOTS) {
        if (hasStock(inventory, equipped[slot])) loadout[slot] = equipped[slot];
      }
      for (const [slot, sku] of Object.entries(SCOOTER_PERFORMANCE_PARTS)) {
        if (equipped[slot] === sku && hasStock(inventory, sku)) loadout[slot] = sku;
      }
    }
  }
  return { kind: 'scooter', source: owned ? 'owned' : 'rental', loadout };
}

const clamp = (value, min, max) => Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : 0;

export function sanitizeRideDisplay(raw) {
  if (!isRecord(raw)) return null;
  const { kind, modelId, pose } = vehicleProfile(raw.kind);
  const loadout = { ...DEFAULT_VEHICLE_LOADOUT, modelId };
  if (kind === 'scooter') {
    for (const slot of VEHICLE_PART_SLOTS) loadout[slot] = partId(slot, raw[slot]);
  }
  const stunt = kind === 'scooter' && STUNT_KINDS.includes(raw.stunt) ? raw.stunt : 'none';
  return {
    kind, ...loadout, stunt,
    phase: stunt === 'none' ? 0 : clamp(raw.phase, 0, 1),
    lean: clamp(raw.lean, -pose.maxLean, pose.maxLean),
    pitch: clamp(raw.pitch, -pose.maxPitchDown, pose.maxPitchUp),
  };
}

// Both vehicles start at rest; the profile controls how their state evolves.
export function createDefaultVehicleMotion(kind) {
  return {
    speed: 0, heading: 0, steer: 0, lean: 0, motionPitch: 0, groundPitch: 0,
    pitchRate: 0, stunt: 'none', stuntPhase: 0, recovery: 0, slip: 0,
  };
}
