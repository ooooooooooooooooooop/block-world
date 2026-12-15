import { DEFAULT_VEHICLE_LOADOUT, resolveVehicleEntitlement, vehicleProfile } from './scooter-contract.mjs';

export const CHASSIS_CLASSES = Object.freeze([
  'human-light', 'powered-two-wheel', 'cargo-trike', 'urban-four-wheel',
]);

export const VEHICLE_ACQUISITION_MODES = Object.freeze([
  'free', 'test-drive', 'single-rent', 'day-rent', 'owned',
]);

const STEERING_MODELS = Object.freeze({
  'human-light': 'lean',
  'powered-two-wheel': 'lean',
  'cargo-trike': 'trike',
  'urban-four-wheel': 'ackermann',
});

// Used stock is listed at 75% of the new price and reclaimed at 70% of that value.
const USED_PRICE_PERCENT = 75;
const RECLAIM_PERCENT = 70;
const TRADE_IN_RATE = USED_PRICE_PERCENT * RECLAIM_PERCENT / 10_000;

function spec({ id, chassis, name, price, singleRentalPrice, dayRentalPrice, roadClass,
  cargoSlots, cargoWeightKg, dimensions, dynamics }) {
  return Object.freeze({
    id, chassis, name, price, singleRentalPrice, dayRentalPrice,
    tradeInRate: price === 0 ? 0 : TRADE_IN_RATE,
    roadClass, cargoSlots, cargoWeightKg,
    dimensions: Object.freeze(dimensions),
    dynamics: Object.freeze({ ...dynamics, steeringModel: STEERING_MODELS[chassis] }),
  });
}

function legacyDynamics({ speed, acceleration, braking, coastDamping }) {
  return {
    cruiseSpeed: speed.cruise, boostSpeed: speed.sprint, accel: acceleration,
    brake: braking.dry, rainBrakeScale: braking.rainFactor, coastDrag: coastDamping,
  };
}

const bike = vehicleProfile('bike');
const scooter = vehicleProfile('scooter');

// Dimensions are nominal gameplay metres. The legacy motion profiles retain their rider collision envelope.
// A centreline wheel pair has zero track width. Speeds are m/s, acceleration and braking are m/s².
export const VEHICLE_CATALOG = Object.freeze({
  bike: spec({
    id: 'bike', chassis: 'human-light', name: '免费单车',
    price: 0, singleRentalPrice: 0, dayRentalPrice: 0, roadClass: 'alley',
    cargoSlots: 1, cargoWeightKg: 12,
    dimensions: { length: 1.64, width: 0.65, height: 1.10, wheelbase: bike.wheelbase, trackWidth: 0, turningRadius: 1.4 },
    dynamics: legacyDynamics(bike),
  }),
  skateboard: spec({
    id: 'skateboard', chassis: 'human-light', name: '街头滑板',
    price: 120, singleRentalPrice: 3, dayRentalPrice: 9, roadClass: 'alley',
    cargoSlots: 0, cargoWeightKg: 0,
    dimensions: { length: 0.80, width: 0.21, height: 0.12, wheelbase: 0.36, trackWidth: 0.18, turningRadius: 0.9 },
    dynamics: { cruiseSpeed: 8, boostSpeed: 12, accel: 3.5, brake: 6, rainBrakeScale: 0.58, coastDrag: 0.95 },
  }),
  'folding-bike': spec({
    id: 'folding-bike', chassis: 'human-light', name: '折叠单车',
    price: 260, singleRentalPrice: 6, dayRentalPrice: 18, roadClass: 'alley',
    cargoSlots: 1, cargoWeightKg: 8,
    dimensions: { length: 1.48, width: 0.58, height: 1.05, wheelbase: 0.93, trackWidth: 0, turningRadius: 1.15 },
    dynamics: { cruiseSpeed: 10.5, boostSpeed: 15, accel: 5.6, brake: 8.5, rainBrakeScale: 0.74, coastDrag: 0.87 },
  }),
  scooter: spec({
    id: 'scooter', chassis: 'powered-two-wheel', name: '家用电驴',
    price: 600, singleRentalPrice: 12, dayRentalPrice: 36, roadClass: 'street',
    cargoSlots: 2, cargoWeightKg: 25,
    dimensions: { length: 1.82, width: 0.75, height: 1.10, wheelbase: scooter.wheelbase, trackWidth: 0, turningRadius: 2 },
    dynamics: legacyDynamics(scooter),
  }),
  'retro-moped': spec({
    id: 'retro-moped', chassis: 'powered-two-wheel', name: '复古踏板摩托',
    price: 960, singleRentalPrice: 18, dayRentalPrice: 54, roadClass: 'avenue',
    cargoSlots: 1, cargoWeightKg: 18,
    dimensions: { length: 1.94, width: 0.78, height: 1.15, wheelbase: 1.32, trackWidth: 0, turningRadius: 2.4 },
    dynamics: { cruiseSpeed: 16, boostSpeed: 22, accel: 7.6, brake: 10.5, rainBrakeScale: 0.62, coastDrag: 0.4 },
  }),
  'cargo-trike': spec({
    id: 'cargo-trike', chassis: 'cargo-trike', name: '电动货斗三轮',
    price: 1400, singleRentalPrice: 24, dayRentalPrice: 72, roadClass: 'street',
    cargoSlots: 4, cargoWeightKg: 180,
    dimensions: { length: 2.65, width: 1.25, height: 1.36, wheelbase: 1.65, trackWidth: 1.05, turningRadius: 3 },
    dynamics: { cruiseSpeed: 10, boostSpeed: 14, accel: 4.2, brake: 8, rainBrakeScale: 0.68, coastDrag: 0.65 },
  }),
  'canopy-trike': spec({
    id: 'canopy-trike', chassis: 'cargo-trike', name: '带棚三轮',
    price: 1900, singleRentalPrice: 30, dayRentalPrice: 90, roadClass: 'street',
    cargoSlots: 4, cargoWeightKg: 160,
    dimensions: { length: 2.74, width: 1.30, height: 1.92, wheelbase: 1.71, trackWidth: 1.08, turningRadius: 3.2 },
    dynamics: { cruiseSpeed: 9.5, boostSpeed: 13, accel: 3.8, brake: 7.8, rainBrakeScale: 0.7, coastDrag: 0.72 },
  }),
  'micro-ev': spec({
    id: 'micro-ev', chassis: 'urban-four-wheel', name: '微型代步电车',
    price: 8000, singleRentalPrice: 38, dayRentalPrice: 114, roadClass: 'avenue',
    cargoSlots: 2, cargoWeightKg: 55,
    dimensions: { length: 2.95, width: 1.55, height: 1.61, wheelbase: 1.96, trackWidth: 1.32, turningRadius: 3.8 },
    dynamics: { cruiseSpeed: 15, boostSpeed: 20, accel: 5.4, brake: 9.5, rainBrakeScale: 0.76, coastDrag: 0.58 },
  }),
  'changsha-taxi': spec({
    id: 'changsha-taxi', chassis: 'urban-four-wheel', name: '长沙出租车',
    price: 9800, singleRentalPrice: 45, dayRentalPrice: 135, roadClass: 'avenue',
    cargoSlots: 3, cargoWeightKg: 90,
    dimensions: { length: 4.45, width: 1.78, height: 1.51, wheelbase: 2.62, trackWidth: 1.53, turningRadius: 5 },
    dynamics: { cruiseSpeed: 17, boostSpeed: 24, accel: 5.8, brake: 10, rainBrakeScale: 0.78, coastDrag: 0.47 },
  }),
  'food-van': spec({
    id: 'food-van', chassis: 'urban-four-wheel', name: '流动餐车',
    price: 15800, singleRentalPrice: 60, dayRentalPrice: 180, roadClass: 'avenue',
    cargoSlots: 8, cargoWeightKg: 420,
    dimensions: { length: 4.50, width: 1.85, height: 2.18, wheelbase: 2.80, trackWidth: 1.57, turningRadius: 5.2 },
    dynamics: { cruiseSpeed: 13.5, boostSpeed: 18, accel: 3.6, brake: 8.4, rainBrakeScale: 0.73, coastDrag: 0.63 },
  }),
});

export function vehicleSpec(id) {
  return typeof id === 'string' && Object.hasOwn(VEHICLE_CATALOG, id) ? VEHICLE_CATALOG[id] : null;
}

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonNegativeInteger = value => Number.isSafeInteger(value) && value >= 0;
const epochMs = value => nonNegativeInteger(value) && value <= 8_640_000_000_000_000;

function entitlement(kind, mode, loadout = { ...DEFAULT_VEHICLE_LOADOUT, modelId: kind }) {
  const source = mode === 'single-rent' || mode === 'day-rent' ? 'rental' : mode;
  return { kind, source, mode, loadout };
}

// Ownership uses inventory counts. Temporary access uses vehicleRental { kind, mode, expiresAt }.
// A single-rent also requires remainingUses: 1. Legacy scooter vouchers may omit mode and expiry.
// Callers own charging, successful mount/consumption and the active ride lifecycle.
export function resolveUniversalVehicleEntitlement(snapshot, vehicleId, nowMs = snapshot?.nowMs) {
  if (vehicleId === 'bike' || !vehicleSpec(vehicleId)) return entitlement('bike', 'free');

  const { inventory, vehicleLoadout, vehicleRental } = snapshot ?? {};
  const owned = isRecord(inventory) && Object.hasOwn(inventory, vehicleId) &&
    Number.isSafeInteger(inventory[vehicleId]) && inventory[vehicleId] > 0;

  if (owned) {
    const loadout = vehicleId === 'scooter'
      ? resolveVehicleEntitlement({ inventory, vehicleLoadout }, vehicleId).loadout
      : undefined;
    return entitlement(vehicleId, 'owned', loadout);
  }
  if (!isRecord(vehicleRental) || vehicleRental.kind !== vehicleId) return entitlement('bike', 'free');

  const { mode, remainingUses, expiresAt } = vehicleRental;
  if (vehicleId === 'scooter' && mode === undefined) {
    const legacy = resolveVehicleEntitlement({ vehicleRental, nowMs }, vehicleId);
    return legacy.source === 'rental'
      ? entitlement(vehicleId, 'single-rent', legacy.loadout)
      : entitlement('bike', 'free');
  }

  const unexpired = epochMs(nowMs) && epochMs(expiresAt) && nowMs < expiresAt;
  if (unexpired && (mode === 'test-drive' || mode === 'day-rent' || (mode === 'single-rent' && remainingUses === 1))) {
    return entitlement(vehicleId, mode);
  }
  return entitlement('bike', 'free');
}

// A model-only quote assumes the new list price was paid. Pass the verified paid price when known.
export function quoteVehicleTradeIn(vehicleId, paidPrice) {
  const model = vehicleSpec(vehicleId);
  if (!model?.tradeInRate) return 0;
  const paid = paidPrice === undefined ? model.price : paidPrice;
  if (!nonNegativeInteger(paid)) return 0;
  const usedPrice = model.price * USED_PRICE_PERCENT / 100;
  return Math.floor(Math.min(paid, usedPrice) * RECLAIM_PERCENT / 100);
}

function recordToken(value) {
  return typeof value === 'string' && value.length <= 128 && /^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/.test(value);
}

// Detach JSON metadata and reject unsupported values, cycles and unbounded nesting.
function copyMeta(value, depth = 0) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER) return value;
  if (depth >= 8 || typeof value !== 'object') return undefined;
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype &&
      Object.getPrototypeOf(value) !== null) return undefined;

  const entries = [];
  for (const [key, item] of Object.entries(value)) {
    const copy = copyMeta(item, depth + 1);
    if (copy === undefined) return undefined;
    entries.push([key, copy]);
  }
  if (!Array.isArray(value)) return Object.fromEntries(entries);
  if (entries.length !== value.length || entries.some(([key], index) => key !== String(index))) return undefined;
  return entries.map(([, item]) => item);
}

// Amount is a signed integer coin delta. Invalid rows are discarded, never clamped into a different transaction.
export function normalizeLedgerEntry(raw) {
  if (!isRecord(raw)) return null;
  const { id, at, kind, amount, balanceAfter, label, meta } = raw;
  if (!recordToken(id) || !recordToken(kind) || !epochMs(at) || !Number.isSafeInteger(amount) ||
      !nonNegativeInteger(balanceAfter) || !nonNegativeInteger(balanceAfter - amount) ||
      typeof label !== 'string' || label.trim() === '') return null;

  if (meta != null && !isRecord(meta)) return null;
  const normalizedMeta = copyMeta(meta ?? {});
  if (normalizedMeta === undefined) return null;
  return {
    id, at: at || 0, kind, amount: amount || 0, balanceAfter: balanceAfter || 0,
    label: label.trim(), meta: normalizedMeta,
  };
}
