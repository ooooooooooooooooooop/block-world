import { DEFAULT_VEHICLE_LOADOUT, resolveVehicleEntitlement, vehicleProfile } from './scooter-contract.mjs';

export const CHASSIS_CLASSES = Object.freeze([
  'human-light', 'powered-two-wheel', 'cargo-trike', 'urban-four-wheel',
]);

export const VEHICLE_CATEGORIES = Object.freeze([
  'bicycle', 'ebike', 'moped', 'motorcycle', 'trike-van', 'car',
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
const kmhToMps = kmh => kmh / 3.6;

function spec({ id, category, chassis, powertrain, name, price, singleRentalPrice, dayRentalPrice, roadClass, fixedPrice,
  cargoSlots, cargoWeightKg, dimensions, topSpeedKmh, cruiseKmh, dynamics, driveFeel, rideFeel }) {
  return Object.freeze({
    id, category, chassis, powertrain, name, price, singleRentalPrice, dayRentalPrice,
    tradeInRate: price === 0 ? 0 : TRADE_IN_RATE,
    roadClass, cargoSlots, cargoWeightKg,
    ...(fixedPrice && { fixedPrice }),
    dimensions: Object.freeze(dimensions),
    topSpeedKmh,
    dynamics: Object.freeze({
      ...dynamics,
      cruiseSpeed: kmhToMps(cruiseKmh), boostSpeed: kmhToMps(topSpeedKmh),
      steeringModel: STEERING_MODELS[chassis],
    }),
    driveFeel: Object.freeze(driveFeel),
    rideFeel: Object.freeze(rideFeel),
  });
}

// Camera height is a signed offset in metres. Camera pull is a nonnegative distance in metres.
function drive(suspensionComfort, cabinIsolation, cameraHeightOffset, boostCameraPull, exhaustTone) {
  return { suspensionComfort, cabinIsolation, cameraHeightOffset, boostCameraPull, exhaustTone };
}

// Capacity counts passengers in addition to the driver.
function ride(passengerCapacity, passengerComfort, seatView, meterSupported = false) {
  return { passengerCapacity, passengerComfort, seatView, meterSupported };
}

function legacyBraking({ braking, coastDamping }) {
  return {
    brake: braking.dry, rainBrakeScale: braking.rainFactor, coastDrag: coastDamping,
  };
}

const bike = vehicleProfile('bike');
const scooter = vehicleProfile('scooter');

// Dimensions are nominal gameplay metres. The legacy motion profiles retain their rider collision envelope.
// A centreline wheel pair has zero track width. Catalog speeds are entered in km/h.
// City cruise speeds are design targets. Acceleration is a benchmark average where a timed run
// is available, or a class-based estimate for the other models. Acceleration and braking are in m/s².
// Bike and scooter use their legacy runtime profiles separately from these catalog targets.
export const VEHICLE_CATALOG = Object.freeze({
  bike: spec({
    id: 'bike', category: 'bicycle', chassis: 'human-light', powertrain: 'pedal', name: '慢安特·平把车',
    price: 0, singleRentalPrice: 0, dayRentalPrice: 0, roadClass: 'alley',
    cargoSlots: 1, cargoWeightKg: 12,
    dimensions: { length: 1.64, width: 0.65, height: 1.10, wheelbase: bike.wheelbase, trackWidth: 0, turningRadius: 1.4 },
    cruiseKmh: 15, topSpeedKmh: 20,
    dynamics: { ...legacyBraking(bike), accel: 1.1 },
    driveFeel: drive(.28, 0, .03, .04, 'pedal'),
    rideFeel: ride(0, 0, 'open'),
  }),
  'road-bike': spec({
    id: 'road-bike', category: 'bicycle', chassis: 'human-light', powertrain: 'pedal', name: '苦行·破风手公路车',
    price: 3880, singleRentalPrice: 12, dayRentalPrice: 45, roadClass: 'alley',
    cargoSlots: 0, cargoWeightKg: 0,
    dimensions: { length: 1.72, width: 0.44, height: 1.03, wheelbase: 1.02, trackWidth: 0, turningRadius: 1.65 },
    cruiseKmh: 28, topSpeedKmh: 42,
    dynamics: { accel: 1.6, brake: 8.4, rainBrakeScale: 0.67, coastDrag: 0.62 },
    driveFeel: drive(.16, 0, -.12, .10, 'freewheel'),
    rideFeel: ride(0, 0, 'open'),
  }),
  skateboard: spec({
    id: 'skateboard', category: 'bicycle', chassis: 'human-light', powertrain: 'pedal', name: '垫底·街头滑板',
    price: 299, singleRentalPrice: 3, dayRentalPrice: 15, roadClass: 'alley',
    cargoSlots: 0, cargoWeightKg: 0,
    dimensions: { length: 0.80, width: 0.21, height: 0.12, wheelbase: 0.36, trackWidth: 0.18, turningRadius: 0.9 },
    cruiseKmh: 12, topSpeedKmh: 18,
    dynamics: { accel: 0.9, brake: 6, rainBrakeScale: 0.58, coastDrag: 0.95 },
    driveFeel: drive(.04, 0, -.24, .08, 'urethane-roll'),
    rideFeel: ride(0, 0, 'open'),
  }),
  'folding-bike': spec({
    id: 'folding-bike', category: 'bicycle', chassis: 'human-light', powertrain: 'pedal', name: '大布·对半折',
    price: 1680, singleRentalPrice: 6, dayRentalPrice: 25, roadClass: 'alley',
    cargoSlots: 1, cargoWeightKg: 8,
    dimensions: { length: 1.48, width: 0.58, height: 1.05, wheelbase: 0.93, trackWidth: 0, turningRadius: 1.15 },
    cruiseKmh: 16, topSpeedKmh: 22,
    dynamics: { accel: 1.2, brake: 8.5, rainBrakeScale: 0.74, coastDrag: 0.87 },
    driveFeel: drive(.22, 0, .07, .06, 'pedal'),
    rideFeel: ride(0, 0, 'open'),
  }),
  scooter: spec({
    id: 'scooter', category: 'ebike', chassis: 'powered-two-wheel', powertrain: 'electric', name: '野路·打工电驴',
    price: 2499, singleRentalPrice: 12, dayRentalPrice: 35, roadClass: 'street',
    cargoSlots: 2, cargoWeightKg: 25,
    dimensions: { length: 1.82, width: 0.75, height: 1.10, wheelbase: scooter.wheelbase, trackWidth: 0, turningRadius: 2 },
    // GB 17761-2024: electric bicycle design speed is capped at 25 km/h.
    cruiseKmh: 25, topSpeedKmh: 25,
    dynamics: { ...legacyBraking(scooter), accel: 1.8 },
    driveFeel: drive(.36, 0, .01, .12, 'electric-whine'),
    rideFeel: ride(1, .31, 'open'),
  }),
  'smart-ebike': spec({
    id: 'smart-ebike', category: 'ebike', chassis: 'powered-two-wheel', powertrain: 'electric', name: '零号·机械师电自',
    price: 5699, singleRentalPrice: 16, dayRentalPrice: 45, roadClass: 'street',
    cargoSlots: 1, cargoWeightKg: 15,
    dimensions: { length: 1.76, width: 0.66, height: 1.10, wheelbase: 1.20, trackWidth: 0, turningRadius: 1.85 },
    // The 52 km/h reference is an electric motorcycle, above the electric bicycle design limit.
    cruiseKmh: 30, topSpeedKmh: 52,
    dynamics: { accel: 2.6, brake: 9.2, rainBrakeScale: 0.76, coastDrag: 0.47 },
    driveFeel: drive(.43, 0, .05, .11, 'quiet-electric'),
    rideFeel: ride(1, .39, 'open'),
  }),
  'retro-moped': spec({
    id: 'retro-moped', category: 'moped', chassis: 'powered-two-wheel', powertrain: 'gas-cvt', name: '铁林·买菜踏板',
    price: 9880, singleRentalPrice: 18, dayRentalPrice: 60, roadClass: 'avenue',
    cargoSlots: 1, cargoWeightKg: 18,
    dimensions: { length: 1.94, width: 0.78, height: 1.15, wheelbase: 1.32, trackWidth: 0, turningRadius: 2.4 },
    cruiseKmh: 40, topSpeedKmh: 90,
    dynamics: { accel: kmhToMps(60) / 6.9, brake: 10.5, rainBrakeScale: 0.62, coastDrag: 0.4 },
    driveFeel: drive(.46, 0, -.07, .22, 'single-cylinder'),
    rideFeel: ride(1, .44, 'open'),
  }),
  'sport-moto': spec({
    id: 'sport-moto', category: 'motorcycle', chassis: 'powered-two-wheel', powertrain: 'sport-high-rev', name: '秋风·人生第一跑',
    price: 15980, singleRentalPrice: 30, dayRentalPrice: 110, roadClass: 'avenue',
    cargoSlots: 0, cargoWeightKg: 0,
    dimensions: { length: 2.01, width: 0.75, height: 1.08, wheelbase: 1.36, trackWidth: 0, turningRadius: 3.1 },
    cruiseKmh: 45, topSpeedKmh: 135,
    dynamics: { accel: kmhToMps(100) / 7.5, brake: 11.8, rainBrakeScale: 0.70, coastDrag: 0.34 },
    driveFeel: drive(.32, 0, -.16, .41, 'sport-twin'),
    rideFeel: ride(1, .24, 'open'),
  }),
  'cargo-trike': spec({
    id: 'cargo-trike', category: 'trike-van', chassis: 'cargo-trike', powertrain: 'gas-cvt', name: '铜雀·倒车请注意',
    price: 8499, singleRentalPrice: 24, dayRentalPrice: 70, roadClass: 'street',
    cargoSlots: 4, cargoWeightKg: 180,
    dimensions: { length: 2.65, width: 1.25, height: 1.36, wheelbase: 1.65, trackWidth: 1.05, turningRadius: 3 },
    cruiseKmh: 24, topSpeedKmh: 35,
    dynamics: { accel: 1.8, brake: 8, rainBrakeScale: 0.68, coastDrag: 0.65 },
    driveFeel: drive(.21, 0, .14, .09, 'electric-whine'),
    rideFeel: ride(0, 0, 'open'),
  }),
  'canopy-trike': spec({
    id: 'canopy-trike', category: 'trike-van', chassis: 'cargo-trike', powertrain: 'electric', name: '铜雀·移动客厅',
    price: 9800, singleRentalPrice: 30, dayRentalPrice: 90, roadClass: 'street',
    cargoSlots: 4, cargoWeightKg: 160,
    dimensions: { length: 2.74, width: 1.30, height: 1.92, wheelbase: 1.71, trackWidth: 1.08, turningRadius: 3.2 },
    cruiseKmh: 25, topSpeedKmh: 40,
    dynamics: { accel: 1.6, brake: 7.8, rainBrakeScale: 0.7, coastDrag: 0.72 },
    driveFeel: drive(.26, .14, .17, .07, 'electric-whine'),
    rideFeel: ride(0, 0, 'open'),
  }),
  'micro-ev': spec({
    id: 'micro-ev', category: 'car', chassis: 'urban-four-wheel', powertrain: 'electric', name: '六菱·小方糖',
    price: 44800, singleRentalPrice: 38, dayRentalPrice: 98, roadClass: 'avenue',
    cargoSlots: 2, cargoWeightKg: 55,
    dimensions: { length: 2.95, width: 1.55, height: 1.61, wheelbase: 1.96, trackWidth: 1.32, turningRadius: 3.8 },
    cruiseKmh: 40, topSpeedKmh: 100,
    dynamics: { accel: 2.2, brake: 9.5, rainBrakeScale: 0.76, coastDrag: 0.58 },
    driveFeel: drive(.42, .34, .04, .15, 'electric-whine'),
    rideFeel: ride(3, .38, 'rear-bench'),
  }),
  'changsha-taxi': spec({
    id: 'changsha-taxi', category: 'car', chassis: 'urban-four-wheel', powertrain: 'electric', name: '蓝师傅·纯电的士',
    price: 88000, singleRentalPrice: 45, dayRentalPrice: 180, roadClass: 'avenue',
    cargoSlots: 3, cargoWeightKg: 90,
    dimensions: { length: 4.45, width: 1.78, height: 1.51, wheelbase: 2.62, trackWidth: 1.53, turningRadius: 5 },
    cruiseKmh: 45, topSpeedKmh: 150,
    dynamics: { accel: 3.7, brake: 10, rainBrakeScale: 0.78, coastDrag: 0.47 },
    driveFeel: drive(.55, .60, -.04, .16, 'quiet-electric'),
    rideFeel: ride(4, .59, 'rear-bench', true),
  }),
  'food-van': spec({
    id: 'food-van', category: 'trike-van', chassis: 'urban-four-wheel', powertrain: 'gas-cvt', name: '六菱·出摊之翼餐车',
    price: 68000, singleRentalPrice: 60, dayRentalPrice: 220, roadClass: 'avenue',
    cargoSlots: 8, cargoWeightKg: 420,
    dimensions: { length: 4.50, width: 1.85, height: 2.18, wheelbase: 2.80, trackWidth: 1.57, turningRadius: 5.2 },
    cruiseKmh: 35, topSpeedKmh: 80,
    dynamics: { accel: 1.4, brake: 8.4, rainBrakeScale: 0.73, coastDrag: 0.63 },
    driveFeel: drive(.31, .28, .26, .10, 'utility-four'),
    rideFeel: ride(1, .30, 'rear-bench'),
  }),
  'hybrid-sedan': spec({
    id: 'hybrid-sedan', category: 'car', chassis: 'urban-four-wheel', powertrain: 'hybrid', name: '筑梦·公路闪电',
    price: 79800, singleRentalPrice: 45, dayRentalPrice: 150, roadClass: 'avenue', fixedPrice: true,
    cargoSlots: 4, cargoWeightKg: 120,
    dimensions: { length: 4.77, width: 1.83, height: 1.50, wheelbase: 2.72, trackWidth: 1.58, turningRadius: 5.4 },
    cruiseKmh: 50, topSpeedKmh: 185,
    dynamics: { accel: kmhToMps(100) / 7.9, brake: 10.1, rainBrakeScale: 0.82, coastDrag: 0.32 },
    driveFeel: drive(.61, .64, -.08, .18, 'hybrid-four'),
    rideFeel: ride(4, .63, 'rear-bench'),
  }),
  'city-hatchback': spec({
    id: 'city-hatchback', category: 'car', chassis: 'urban-four-wheel', powertrain: 'electric', name: '筑梦·剁椒鱼头',
    price: 69800, singleRentalPrice: 48, dayRentalPrice: 160, roadClass: 'avenue', fixedPrice: true,
    cargoSlots: 3, cargoWeightKg: 95,
    dimensions: { length: 4.10, width: 1.69, height: 1.53, wheelbase: 2.53, trackWidth: 1.47, turningRadius: 4.7 },
    cruiseKmh: 45, topSpeedKmh: 130,
    dynamics: { accel: kmhToMps(50) / 4.9, brake: 10.4, rainBrakeScale: 0.79, coastDrag: 0.52 },
    driveFeel: drive(.46, .43, .02, .20, 'electric-whine'),
    rideFeel: ride(4, .49, 'rear-bench'),
  }),
  'star-hatch': spec({
    id: 'star-hatch', category: 'car', chassis: 'urban-four-wheel', powertrain: 'electric', name: '好运·冰淇淋两厢',
    price: 68800, singleRentalPrice: 46, dayRentalPrice: 155, roadClass: 'avenue', fixedPrice: true,
    cargoSlots: 3, cargoWeightKg: 95,
    dimensions: { length: 4.135, width: 1.805, height: 1.57, wheelbase: 2.65, trackWidth: 1.58, turningRadius: 4.95 },
    cruiseKmh: 45, topSpeedKmh: 135,
    dynamics: { accel: kmhToMps(50) / 3.9, brake: 10.2, rainBrakeScale: 0.80, coastDrag: 0.46 },
    driveFeel: drive(.51, .48, .09, .19, 'quiet-electric'),
    rideFeel: ride(4, .52, 'rear-bench'),
  }),
  'urban-suv': spec({
    id: 'urban-suv', category: 'car', chassis: 'urban-four-wheel', powertrain: 'hybrid', name: '筑梦·水桶车 SUV',
    price: 135800, singleRentalPrice: 65, dayRentalPrice: 240, roadClass: 'avenue', fixedPrice: true,
    cargoSlots: 5, cargoWeightKg: 180,
    dimensions: { length: 4.77, width: 1.90, height: 1.73, wheelbase: 2.85, trackWidth: 1.65, turningRadius: 5.6 },
    cruiseKmh: 50, topSpeedKmh: 180,
    dynamics: { accel: kmhToMps(100) / 8.2, brake: 10.6, rainBrakeScale: 0.91, coastDrag: 0.49 },
    driveFeel: drive(.67, .65, .24, .23, 'hybrid-four'),
    rideFeel: ride(4, .69, 'rear-bench'),
  }),
  'sport-coupe': spec({
    id: 'sport-coupe', category: 'car', chassis: 'urban-four-wheel', powertrain: 'electric', name: '大米·纽北战神',
    price: 219900, singleRentalPrice: 95, dayRentalPrice: 380, roadClass: 'avenue', fixedPrice: true,
    cargoSlots: 2, cargoWeightKg: 45,
    dimensions: { length: 4.43, width: 1.86, height: 1.29, wheelbase: 2.60, trackWidth: 1.58, turningRadius: 5.2 },
    cruiseKmh: 50, topSpeedKmh: 265,
    dynamics: { accel: kmhToMps(100) / 2.78, brake: 12.5, rainBrakeScale: 0.96, coastDrag: 0.38 },
    driveFeel: drive(.36, .58, -.27, .48, 'electric-sport'),
    rideFeel: ride(1, .46, 'low-cockpit'),
  }),
  'cargo-van': spec({
    id: 'cargo-van', category: 'trike-van', chassis: 'urban-four-wheel', powertrain: 'gas-cvt', name: '六菱·秋名山面包',
    price: 47800, singleRentalPrice: 38, dayRentalPrice: 120, roadClass: 'avenue', fixedPrice: true,
    cargoSlots: 6, cargoWeightKg: 260,
    dimensions: { length: 4.42, width: 1.67, height: 1.88, wheelbase: 2.72, trackWidth: 1.48, turningRadius: 5.4 },
    cruiseKmh: 40, topSpeedKmh: 100,
    dynamics: { accel: 1.7, brake: 8.8, rainBrakeScale: 0.73, coastDrag: 0.66 },
    driveFeel: drive(.38, .32, .20, .11, 'utility-four'),
    rideFeel: ride(1, .35, 'rear-bench'),
  }),
  'luxury-suv': spec({
    id: 'luxury-suv', category: 'car', chassis: 'urban-four-wheel', powertrain: 'hybrid', name: '现实·彩电大沙发',
    price: 429800, singleRentalPrice: 180, dayRentalPrice: 680, roadClass: 'avenue', fixedPrice: true,
    cargoSlots: 6, cargoWeightKg: 220,
    dimensions: { length: 5.218, width: 1.998, height: 1.800, wheelbase: 3.105, trackWidth: 1.725, turningRadius: 6.1 },
    cruiseKmh: 50, topSpeedKmh: 180,
    dynamics: { accel: kmhToMps(100) / 5.3, brake: 10.9, rainBrakeScale: .9, coastDrag: .38 },
    driveFeel: drive(.93, .88, .32, .25, 'quiet-electric'),
    rideFeel: ride(5, .94, 'executive-lounge'),
  }),
  'luxury-sedan': spec({
    id: 'luxury-sedan', category: 'car', chassis: 'urban-four-wheel', powertrain: 'hybrid', name: '慢驰·老板座驾',
    price: 962600, singleRentalPrice: 320, dayRentalPrice: 1280, roadClass: 'avenue', fixedPrice: true,
    cargoSlots: 4, cargoWeightKg: 140,
    dimensions: { length: 5.290, width: 1.921, height: 1.503, wheelbase: 3.216, trackWidth: 1.650, turningRadius: 6.2 },
    cruiseKmh: 50, topSpeedKmh: 250,
    dynamics: { accel: 4.5, brake: 11.2, rainBrakeScale: .87, coastDrag: .36 },
    driveFeel: drive(.98, .98, -.13, .21, 'muted-inline-six'),
    rideFeel: ride(4, .99, 'executive-lounge'),
  }),
  'hardcore-g': spec({
    id: 'hardcore-g', category: 'car', chassis: 'urban-four-wheel', powertrain: 'gas-cvt', name: '方盒子·镇街大G',
    price: 1098000, singleRentalPrice: 420, dayRentalPrice: 1580, roadClass: 'avenue', fixedPrice: true,
    cargoSlots: 5, cargoWeightKg: 210,
    dimensions: { length: 4.825, width: 1.931, height: 1.978, wheelbase: 2.890, trackWidth: 1.638, turningRadius: 6.8 },
    cruiseKmh: 45, topSpeedKmh: 210,
    dynamics: { accel: kmhToMps(100) / 5.4, brake: 10.2, rainBrakeScale: .92, coastDrag: .57 },
    driveFeel: drive(.62, .72, .49, .29, 'low-turbo-rumble'),
    rideFeel: ride(4, .72, 'rear-bench'),
  }),
  supercar: spec({
    id: 'supercar', category: 'car', chassis: 'urban-four-wheel', powertrain: 'electric', name: '跃牛·剪刀门超跑',
    price: 2980000, singleRentalPrice: 860, dayRentalPrice: 3200, roadClass: 'avenue', fixedPrice: true,
    cargoSlots: 1, cargoWeightKg: 25,
    dimensions: { length: 4.780, width: 2.030, height: 1.136, wheelbase: 2.700, trackWidth: 1.740, turningRadius: 6.25 },
    cruiseKmh: 50, topSpeedKmh: 325,
    dynamics: { accel: kmhToMps(100) / 2.9, brake: 13.6, rainBrakeScale: .84, coastDrag: .35 },
    driveFeel: drive(.23, .41, -.41, .72, 'high-rev-v12'),
    rideFeel: ride(1, .34, 'low-cockpit'),
  }),
  'heavy-adv': spec({
    id: 'heavy-adv', category: 'motorcycle', chassis: 'powered-two-wheel', powertrain: 'sport-high-rev', name: '铁马·公升级水鸟',
    price: 239900, singleRentalPrice: 130, dayRentalPrice: 480, roadClass: 'avenue', fixedPrice: true,
    cargoSlots: 3, cargoWeightKg: 55,
    dimensions: { length: 2.280, width: .980, height: 1.540, wheelbase: 1.518, trackWidth: 0, turningRadius: 3.4 },
    cruiseKmh: 50, topSpeedKmh: 200,
    dynamics: { accel: kmhToMps(100) / 3.8, brake: 11.9, rainBrakeScale: .85, coastDrag: .43 },
    driveFeel: drive(.78, 0, .31, .45, 'boxer-twin'),
    rideFeel: ride(1, .63, 'open'),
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
