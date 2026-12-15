import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  PRODUCTS, VEHICLE_PRODUCTS, SCOOTER_RENTAL_SKU, SHARED_MOBILITY_RATES, quoteProduct, quoteVehicleRental,
} from '../src/economy-catalog.mjs';
import { DEFAULT_VEHICLE_LOADOUT, resolveVehicleEntitlement, vehicleProfile } from '../src/scooter-contract.mjs';
import {
  CHASSIS_CLASSES, VEHICLE_CATEGORIES, VEHICLE_ACQUISITION_MODES, VEHICLE_CATALOG, vehicleSpec,
  resolveUniversalVehicleEntitlement, quoteVehicleTradeIn, normalizeLedgerEntry,
} from '../src/vehicle-contract.mjs';

const catalog = {
  bike: ['bicycle', 'human-light', 'alley', 'lean', 0, 0, 0, '慢安特·平把车'],
  'road-bike': ['bicycle', 'human-light', 'alley', 'lean', 3880, 12, 45, '苦行·破风手公路车'],
  skateboard: ['bicycle', 'human-light', 'alley', 'lean', 299, 3, 15, '垫底·街头滑板'],
  'folding-bike': ['bicycle', 'human-light', 'alley', 'lean', 1680, 6, 25, '大布·对半折'],
  scooter: ['ebike', 'powered-two-wheel', 'street', 'lean', 2499, 12, 35, '野路·打工电驴'],
  'smart-ebike': ['ebike', 'powered-two-wheel', 'street', 'lean', 5699, 16, 45, '零号·机械师电自'],
  'retro-moped': ['moped', 'powered-two-wheel', 'avenue', 'lean', 9880, 18, 60, '铁林·买菜踏板'],
  'sport-moto': ['motorcycle', 'powered-two-wheel', 'avenue', 'lean', 15980, 30, 110, '秋风·人生第一跑'],
  'cargo-trike': ['trike-van', 'cargo-trike', 'street', 'trike', 8499, 24, 70, '铜雀·倒车请注意'],
  'canopy-trike': ['trike-van', 'cargo-trike', 'street', 'trike', 9800, 30, 90, '铜雀·移动客厅'],
  'micro-ev': ['car', 'urban-four-wheel', 'avenue', 'ackermann', 44800, 38, 98, '六菱·小方糖'],
  'changsha-taxi': ['car', 'urban-four-wheel', 'avenue', 'ackermann', 88000, 45, 180, '蓝师傅·纯电的士'],
  'food-van': ['trike-van', 'urban-four-wheel', 'avenue', 'ackermann', 68000, 60, 220, '六菱·出摊之翼餐车'],
  'hybrid-sedan': ['car', 'urban-four-wheel', 'avenue', 'ackermann', 79800, 45, 150, '筑梦·公路闪电'],
  'city-hatchback': ['car', 'urban-four-wheel', 'avenue', 'ackermann', 69800, 48, 160, '筑梦·剁椒鱼头'],
  'star-hatch': ['car', 'urban-four-wheel', 'avenue', 'ackermann', 68800, 46, 155, '好运·冰淇淋两厢'],
  'urban-suv': ['car', 'urban-four-wheel', 'avenue', 'ackermann', 135800, 65, 240, '筑梦·水桶车 SUV'],
  'sport-coupe': ['car', 'urban-four-wheel', 'avenue', 'ackermann', 219900, 95, 380, '大米·纽北战神'],
  'cargo-van': ['trike-van', 'urban-four-wheel', 'avenue', 'ackermann', 47800, 38, 120, '六菱·秋名山面包'],
  'luxury-suv': ['car', 'urban-four-wheel', 'avenue', 'ackermann', 429800, 180, 680, '现实·彩电大沙发'],
  'luxury-sedan': ['car', 'urban-four-wheel', 'avenue', 'ackermann', 962600, 320, 1280, '慢驰·老板座驾'],
  'hardcore-g': ['car', 'urban-four-wheel', 'avenue', 'ackermann', 1098000, 420, 1580, '方盒子·镇街大G'],
  supercar: ['car', 'urban-four-wheel', 'avenue', 'ackermann', 2980000, 860, 3200, '跃牛·剪刀门超跑'],
  'heavy-adv': ['motorcycle', 'powered-two-wheel', 'avenue', 'lean', 239900, 130, 480, '铁马·公升级水鸟'],
};

test('all 24 vehicle specs identify their powertrain', () => {
  const powertrains = {
    pedal: ['bike', 'road-bike', 'skateboard', 'folding-bike'],
    electric: ['scooter', 'smart-ebike', 'canopy-trike', 'micro-ev', 'changsha-taxi', 'city-hatchback',
      'star-hatch', 'sport-coupe', 'supercar'],
    hybrid: ['hybrid-sedan', 'urban-suv', 'luxury-suv', 'luxury-sedan'],
    'gas-cvt': ['retro-moped', 'cargo-trike', 'food-van', 'cargo-van', 'hardcore-g'],
    'sport-high-rev': ['sport-moto', 'heavy-adv'],
  };
  const expected = Object.fromEntries(Object.entries(powertrains)
    .flatMap(([powertrain, ids]) => ids.map(id => [id, powertrain])));
  assert.deepEqual(Object.fromEntries(Object.entries(VEHICLE_CATALOG)
    .map(([id, model]) => [id, model.powertrain])), expected);
});

test('six model categories and four chassis expose immutable specs and the agreed names and prices', () => {
  assert.deepEqual(CHASSIS_CLASSES, ['human-light', 'powered-two-wheel', 'cargo-trike', 'urban-four-wheel']);
  assert.deepEqual(VEHICLE_CATEGORIES, ['bicycle', 'ebike', 'moped', 'motorcycle', 'trike-van', 'car']);
  assert.deepEqual(VEHICLE_ACQUISITION_MODES, ['free', 'test-drive', 'single-rent', 'day-rent', 'owned']);
  for (const value of [CHASSIS_CLASSES, VEHICLE_CATEGORIES, VEHICLE_ACQUISITION_MODES, VEHICLE_CATALOG]) {
    assert.ok(Object.isFrozen(value));
  }
  assert.deepEqual(Object.keys(VEHICLE_CATALOG).sort(), Object.keys(catalog).sort());
  assert.equal(Object.keys(VEHICLE_CATALOG).length, 24);
  const names = new Set();
  for (const [id, expected] of Object.entries(catalog)) {
    const model = vehicleSpec(id);
    const { name, category, chassis, roadClass, price, singleRentalPrice, dayRentalPrice, tradeInRate, dimensions, dynamics } = model;
    assert.equal(model, VEHICLE_CATALOG[id]);
    assert.equal(model.id, id);
    assert.ok(typeof name === 'string' && name.trim() && !names.has(name));
    names.add(name);
    assert.deepEqual([category, chassis, roadClass, dynamics.steeringModel, price, singleRentalPrice, dayRentalPrice, name], expected);
    assert.equal(tradeInRate, id === 'bike' ? 0 : 0.525);
    for (const value of [model, dimensions, dynamics]) assert.ok(Object.isFrozen(value));
  }
  for (const id of ['unset', '__proto__', 'constructor', null, ['bike']]) assert.equal(vehicleSpec(id), null);
});

test('every vehicle exposes immutable and bounded driver and passenger settings', () => {
  for (const { id, driveFeel, rideFeel } of Object.values(VEHICLE_CATALOG)) {
    const { suspensionComfort, cabinIsolation, cameraHeightOffset, boostCameraPull, exhaustTone } = driveFeel;
    const { passengerCapacity, passengerComfort, seatView, meterSupported } = rideFeel;
    assert.ok(Object.isFrozen(driveFeel) && Object.isFrozen(rideFeel), id);
    for (const value of [suspensionComfort, cabinIsolation, passengerComfort]) {
      assert.ok(Number.isFinite(value) && value >= 0 && value <= 1, id);
    }
    assert.ok(Number.isFinite(cameraHeightOffset) && Number.isFinite(boostCameraPull) && boostCameraPull >= 0, id);
    assert.match(exhaustTone, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.ok(Number.isSafeInteger(passengerCapacity) && passengerCapacity >= 0, id);
    assert.ok(['open', 'rear-bench', 'executive-lounge', 'low-cockpit'].includes(seatView), id);
    assert.equal(typeof meterSupported, 'boolean', id);
    if (passengerCapacity === 0) assert.equal(passengerComfort, 0, id);
  }
});

test('flagship models stand apart in ride comfort, driving position and acceleration', () => {
  const taxi = vehicleSpec('changsha-taxi');
  const suv = vehicleSpec('luxury-suv');
  const sedan = vehicleSpec('luxury-sedan');
  const offroader = vehicleSpec('hardcore-g');
  const supercar = vehicleSpec('supercar');
  const adv = vehicleSpec('heavy-adv');
  for (const metric of ['suspensionComfort', 'cabinIsolation']) {
    assert.ok(sedan.driveFeel[metric] > suv.driveFeel[metric]);
    assert.ok(suv.driveFeel[metric] > taxi.driveFeel[metric]);
    assert.ok(taxi.driveFeel[metric] > supercar.driveFeel[metric]);
  }
  assert.ok(sedan.rideFeel.passengerComfort > suv.rideFeel.passengerComfort);
  assert.ok(suv.rideFeel.passengerComfort > taxi.rideFeel.passengerComfort);
  assert.ok(taxi.rideFeel.passengerComfort > supercar.rideFeel.passengerComfort);
  assert.deepEqual([taxi, suv, sedan, supercar, adv].map(({ rideFeel }) => rideFeel.seatView),
    ['rear-bench', 'executive-lounge', 'executive-lounge', 'low-cockpit', 'open']);
  assert.deepEqual([taxi, suv, sedan, supercar].map(({ rideFeel }) => rideFeel.meterSupported),
    [true, false, false, false]);
  assert.ok(suv.rideFeel.passengerCapacity > taxi.rideFeel.passengerCapacity);
  assert.ok(taxi.rideFeel.passengerCapacity > supercar.rideFeel.passengerCapacity);
  for (const model of Object.values(VEHICLE_CATALOG)) {
    if (model !== offroader) assert.ok(offroader.driveFeel.cameraHeightOffset > model.driveFeel.cameraHeightOffset);
    if (model === supercar) continue;
    assert.ok(supercar.driveFeel.cameraHeightOffset < model.driveFeel.cameraHeightOffset);
    assert.ok(supercar.driveFeel.boostCameraPull > model.driveFeel.boostCameraPull);
  }
  assert.ok(supercar.dynamics.accel > offroader.dynamics.accel);
  assert.ok(vehicleSpec('sport-coupe').dynamics.accel > supercar.dynamics.accel);
  assert.ok(adv.driveFeel.suspensionComfort > vehicleSpec('sport-moto').driveFeel.suspensionComfort);
  assert.notEqual(adv.driveFeel.exhaustTone, vehicleSpec('sport-moto').driveFeel.exhaustTone);
});

test('premium purchases and both rental modes preserve the catalog price through shop and time adjustments', () => {
  for (const id of ['luxury-suv', 'luxury-sedan', 'hardcore-g', 'supercar', 'heavy-adv']) {
    const [, , , , price, singleRental, dayRental, name] = catalog[id];
    const context = { shopId: 'vehicle-dealer', timeBand: 'late-night', weather: 'clear' };
    assert.equal(VEHICLE_PRODUCTS[id], PRODUCTS[id]);
    assert.equal(PRODUCTS[id].name, name);
    assert.deepEqual(PRODUCTS[id].effect, { type: 'own-vehicle', modelId: id });
    assert.equal(quoteProduct(id, context), price);
    assert.equal(quoteVehicleRental(id, 'single-rent', context), singleRental);
    assert.equal(quoteVehicleRental(id, 'day-rent', context), dayRental);
  }
});

test('shared mobility exposes its own category and distinct operator names', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(SHARED_MOBILITY_RATES)
    .map(([id, { category, name }]) => [id, [category, name]])), {
    'shared-bike': ['shared', '丑团单车'],
    'shared-ebike': ['shared', '拜拜电单车'],
    'shared-car': ['shared', '来活分时汽车'],
  });
});

test('all vehicle geometry, cargo and dynamics records are physically coherent', () => {
  for (const model of Object.values(VEHICLE_CATALOG)) {
    const { id, dimensions, dynamics, cargoSlots, cargoWeightKg } = model;
    const { length, width, height, wheelbase, trackWidth, turningRadius } = dimensions;
    const { cruiseSpeed, boostSpeed, accel, brake, rainBrakeScale, coastDrag, steeringModel } = dynamics;
    for (const value of [length, width, height, wheelbase, turningRadius, cruiseSpeed, boostSpeed, accel, brake, coastDrag]) {
      assert.ok(Number.isFinite(value) && value > 0, id);
    }
    assert.ok(wheelbase < length && turningRadius > wheelbase, id);
    assert.ok(trackWidth >= 0 && trackWidth < width, id);
    if (steeringModel !== 'lean' || id === 'skateboard') assert.ok(trackWidth > 0, id);
    assert.ok(boostSpeed >= cruiseSpeed && rainBrakeScale > 0 && rainBrakeScale < 1, id);
    assert.ok(Number.isSafeInteger(cargoSlots) && cargoSlots >= 0, id);
    assert.ok(Number.isFinite(cargoWeightKg) && cargoWeightKg >= 0, id);
    assert.equal(cargoSlots === 0, cargoWeightKg === 0, id);
  }
  assert.ok(vehicleSpec('canopy-trike').dimensions.height > vehicleSpec('cargo-trike').dimensions.height);
  assert.equal(vehicleSpec('skateboard').cargoSlots, 0);
  assert.equal(vehicleSpec('food-van').cargoSlots, 8);
  assert.equal(vehicleSpec('hybrid-sedan').cargoSlots, 4);
  assert.deepEqual([vehicleSpec('urban-suv').cargoSlots, vehicleSpec('urban-suv').cargoWeightKg], [5, 180]);
  assert.deepEqual([vehicleSpec('cargo-van').cargoSlots, vehicleSpec('cargo-van').cargoWeightKg], [6, 260]);
});

test('all 24 models expose nominal speeds and convert them to SI units without rounding', () => {
  const speedsKmh = {
    bike: [15, 20], 'road-bike': [28, 42], skateboard: [12, 18], 'folding-bike': [16, 22],
    scooter: [25, 25], 'smart-ebike': [30, 52], 'retro-moped': [40, 90], 'sport-moto': [45, 135],
    'cargo-trike': [24, 35], 'canopy-trike': [25, 40], 'micro-ev': [40, 100], 'changsha-taxi': [45, 150],
    'food-van': [35, 80], 'hybrid-sedan': [50, 185], 'city-hatchback': [45, 130], 'star-hatch': [45, 135],
    'urban-suv': [50, 180], 'sport-coupe': [50, 265], 'cargo-van': [40, 100], 'luxury-suv': [50, 180],
    'luxury-sedan': [50, 250], 'hardcore-g': [45, 210], supercar: [50, 325], 'heavy-adv': [50, 200],
  };
  assert.deepEqual(Object.keys(VEHICLE_CATALOG).sort(), Object.keys(speedsKmh).sort());
  for (const [id, [cruiseKmh, topKmh]] of Object.entries(speedsKmh)) {
    const { topSpeedKmh, dynamics } = vehicleSpec(id);
    assert.equal(topSpeedKmh, topKmh, id);
    assert.equal(dynamics.cruiseSpeed, cruiseKmh / 3.6, id);
    assert.equal(dynamics.boostSpeed, topKmh / 3.6, id);
  }
  assert.equal(Object.getOwnPropertyDescriptor(vehicleSpec('supercar'), 'topSpeedKmh').writable, false);
  assert.equal(vehicleSpec('supercar').dynamics.accel, 100 / 3.6 / 2.9);
  assert.equal(vehicleSpec('sport-coupe').dynamics.accel, 100 / 3.6 / 2.78);
});

test('bike and scooter inherit legacy braking, wheelbase and scooter base prices', () => {
  for (const kind of ['bike', 'scooter']) {
    const { dynamics, dimensions } = vehicleSpec(kind);
    const legacy = vehicleProfile(kind);
    assert.equal(dimensions.wheelbase, legacy.wheelbase);
    assert.equal(dynamics.brake, legacy.braking.dry);
    assert.equal(dynamics.rainBrakeScale, legacy.braking.rainFactor);
    assert.equal(dynamics.coastDrag, legacy.coastDamping);
    assert.equal(dynamics.steeringModel, 'lean');
  }
  assert.equal(vehicleSpec('scooter').price, VEHICLE_PRODUCTS.scooter.price);
  assert.equal(vehicleSpec('scooter').name, VEHICLE_PRODUCTS.scooter.name);
  assert.equal(vehicleSpec('scooter').singleRentalPrice, VEHICLE_PRODUCTS[SCOOTER_RENTAL_SKU].price);
});

const free = { kind: 'bike', source: 'free', mode: 'free', loadout: DEFAULT_VEHICLE_LOADOUT };

test('free bike cannot be overridden and unknown selections and absent stock fall back safely', () => {
  const snapshot = Object.freeze({
    balance: 100_000, inventory: { bike: 1, scooter: '1' },
    vehicleRental: { kind: 'bike', mode: 'single-rent', remainingUses: 1, expiresAt: 100 },
    vehicleLoadout: { modelId: 'scooter', paint: 'scooter-paint-blue' },
  });
  for (const id of ['bike', 'scooter', 'food-van', 'constructor', undefined]) {
    assert.deepEqual(resolveUniversalVehicleEntitlement(snapshot, id, 99), free);
  }
  assert.deepEqual(resolveUniversalVehicleEntitlement(undefined, 'scooter'), free);
  assert.deepEqual(resolveUniversalVehicleEntitlement({ inventory: Object.create({ 'food-van': 1 }) }, 'food-van'), free);
});

test('existing scooter ownership, equipped parts and old single-use vouchers retain their behavior', () => {
  const owned = {
    inventory: { scooter: 1, 'scooter-paint-blue': 1 },
    vehicleLoadout: { modelId: 'scooter', paint: 'scooter-paint-blue', rear: 'scooter-rear-box' },
  };
  const coupon = { kind: 'scooter', remainingUses: 1 };
  for (const [snapshot, mode] of [
    [owned, 'owned'],
    [{ vehicleRental: coupon }, 'single-rent'],
    [{ vehicleRental: { ...coupon, expiresAt: 100 }, nowMs: 99 }, 'single-rent'],
    [{ vehicleRental: { ...coupon, expiresAt: 100 }, nowMs: 100 }, 'free'],
    [{ vehicleRental: { ...coupon, expiresAt: 100 } }, 'free'],
    [{ vehicleRental: { ...coupon, remainingUses: 0 } }, 'free'],
    [{ ...owned, vehicleRental: coupon }, 'owned'],
  ]) {
    assert.deepEqual(resolveUniversalVehicleEntitlement(snapshot, 'scooter'), {
      ...resolveVehicleEntitlement(snapshot, 'scooter'), mode,
    });
  }
  const datedCoupon = { vehicleRental: { ...coupon, expiresAt: 100 }, nowMs: 99 };
  assert.deepEqual(resolveUniversalVehicleEntitlement(datedCoupon, 'scooter', 100), free);
});

test('all three temporary acquisition modes validate target, time and uses without debiting', () => {
  for (const mode of ['test-drive', 'single-rent', 'day-rent']) {
    const vehicleRental = Object.freeze({
      kind: 'cargo-trike', mode, expiresAt: 100,
      ...(mode === 'single-rent' && { remainingUses: 1 }),
    });
    const snapshot = Object.freeze({ balance: 0, vehicleRental });
    const expected = {
      kind: 'cargo-trike', mode, source: mode === 'test-drive' ? mode : 'rental',
      loadout: { ...DEFAULT_VEHICLE_LOADOUT, modelId: 'cargo-trike' },
    };
    assert.deepEqual(resolveUniversalVehicleEntitlement(snapshot, 'cargo-trike', 99), expected);
    assert.equal(snapshot.balance, 0);
    assert.deepEqual(resolveUniversalVehicleEntitlement(snapshot, 'micro-ev', 99), free);
    for (const now of [undefined, -1, 1.5, NaN, '99', 100, 101]) {
      assert.deepEqual(resolveUniversalVehicleEntitlement(snapshot, 'cargo-trike', now), free);
    }
    for (const expiresAt of [undefined, null, Infinity, '100']) {
      assert.deepEqual(resolveUniversalVehicleEntitlement({ vehicleRental: { ...vehicleRental, expiresAt } }, 'cargo-trike', 99), free);
    }
  }
  for (const remainingUses of [undefined, 0, 2, '1']) {
    const vehicleRental = { kind: 'cargo-trike', mode: 'single-rent', expiresAt: 100, remainingUses };
    assert.deepEqual(resolveUniversalVehicleEntitlement({ vehicleRental }, 'cargo-trike', 99), free);
  }
  const invalidMode = { kind: 'scooter', mode: 'owned', remainingUses: 1, expiresAt: 100 };
  assert.deepEqual(resolveUniversalVehicleEntitlement({ vehicleRental: invalidMode }, 'scooter', 99), free);
});

test('verified inventory establishes ownership for each paid model even with a temporary grant', () => {
  for (const id of Object.keys(catalog).filter(id => id !== 'bike')) {
    const vehicleRental = { kind: id, mode: 'test-drive', expiresAt: 100 };
    const snapshot = { inventory: { [id]: 1 }, vehicleRental };
    assert.equal(resolveUniversalVehicleEntitlement(snapshot, id, 99).mode, 'owned');
    for (const stock of [0, -1, 0.5, '1', Infinity]) {
      assert.deepEqual(resolveUniversalVehicleEntitlement({ inventory: { [id]: stock } }, id), free);
    }
  }
});

test('trade-in quotes cap the estimate by used value and verified paid price and exclude the free bike', () => {
  for (const model of Object.values(VEHICLE_CATALOG)) {
    assert.equal(quoteVehicleTradeIn(model.id), Math.floor(model.price * 525 / 1000));
  }
  assert.equal(quoteVehicleTradeIn('scooter'), 1311);
  assert.equal(quoteVehicleTradeIn('scooter', 399), 279);
  assert.equal(quoteVehicleTradeIn('scooter', 3000), 1311);
  assert.equal(quoteVehicleTradeIn('bike', 900), 0);
  assert.equal(quoteVehicleTradeIn('missing'), 0);
  for (const price of [null, NaN, Infinity, -1, '600', 450.1, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(quoteVehicleTradeIn('scooter', price), 0);
  }
});

test('ledger rows normalize signed integer amounts and detach structured metadata', () => {
  const meta = Object.freeze({ vehicleId: 'micro-ev', quote: Object.freeze(['day-rent', 114, 0.75]) });
  const row = { id: 'op:1', at: 123, kind: 'vehicle-rent', amount: -114, balanceAfter: 86, label: ' 日租 ', meta };
  const normalized = normalizeLedgerEntry(Object.freeze({ ...row, ignored: 1 }));
  assert.deepEqual(normalized, { ...row, label: '日租' });
  assert.notEqual(normalized.meta, meta);
  assert.notEqual(normalized.meta.quote, meta.quote);
  assert.deepEqual(normalizeLedgerEntry({ ...row, amount: 61, meta: undefined }), {
    ...normalized, amount: 61, meta: {},
  });
  assert.equal(normalizeLedgerEntry({ ...row, amount: -0 }).amount, 0);
});

test('ledger rows reject invalid money, time, metadata and implied prior balances', () => {
  const row = { id: 'op:1', at: 123, kind: 'vehicle-buy', amount: -600, balanceAfter: 10, label: '买车' };
  const circular = {};
  circular.self = circular;
  for (const fields of [
    { id: '' }, { id: ' x ' }, { kind: 'vehicle-buy\n' }, { label: ' ' },
    { at: -1 }, { at: Infinity }, { at: 8_640_000_000_000_001 },
    { amount: NaN }, { amount: 0.5 }, { amount: '-600' }, { amount: 11 },
    { balanceAfter: -1 }, { balanceAfter: Number.MAX_SAFE_INTEGER + 1 },
    { balanceAfter: Number.MAX_SAFE_INTEGER },
    { meta: [] }, { meta: { value: NaN } }, { meta: { value: Number.MAX_VALUE } },
    { meta: { value: Array(2) } }, { meta: circular },
  ]) assert.equal(normalizeLedgerEntry({ ...row, ...fields }), null);
  assert.equal(normalizeLedgerEntry(null), null);
});

test('vehicle contract depends only on the pure legacy contract and uses no ambient platform APIs', async () => {
  const code = await readFile(new URL('../src/vehicle-contract.mjs', import.meta.url), 'utf8');
  const imports = [...code.matchAll(/^import .* from '([^']+)';$/gm)].map(match => match[1]);
  assert.deepEqual(imports, ['./scooter-contract.mjs']);
  assert.doesNotMatch(code, /\b(?:import\s*\(|require|document|window|indexedDB|localStorage|fetch|WebSocket|XMLHttpRequest|THREE|globalThis)\b/);
  assert.doesNotMatch(code, /\b(?:Date|performance)\s*\.\s*now\b/);
});
