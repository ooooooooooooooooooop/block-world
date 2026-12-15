import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { VEHICLE_PRODUCTS, SCOOTER_RENTAL_SKU } from '../src/economy-catalog.mjs';
import { DEFAULT_VEHICLE_LOADOUT, resolveVehicleEntitlement, vehicleProfile } from '../src/scooter-contract.mjs';
import {
  CHASSIS_CLASSES, VEHICLE_ACQUISITION_MODES, VEHICLE_CATALOG, vehicleSpec,
  resolveUniversalVehicleEntitlement, quoteVehicleTradeIn, normalizeLedgerEntry,
} from '../src/vehicle-contract.mjs';

const catalog = {
  bike: ['human-light', 'alley', 'lean', 0, 0, 0],
  skateboard: ['human-light', 'alley', 'lean', 120, 3, 9],
  'folding-bike': ['human-light', 'alley', 'lean', 260, 6, 18],
  scooter: ['powered-two-wheel', 'street', 'lean', 600, 12, 36],
  'retro-moped': ['powered-two-wheel', 'avenue', 'lean', 960, 18, 54],
  'cargo-trike': ['cargo-trike', 'street', 'trike', 1400, 24, 72],
  'canopy-trike': ['cargo-trike', 'street', 'trike', 1900, 30, 90],
  'micro-ev': ['urban-four-wheel', 'avenue', 'ackermann', 8000, 38, 114],
  'changsha-taxi': ['urban-four-wheel', 'avenue', 'ackermann', 9800, 45, 135],
  'food-van': ['urban-four-wheel', 'avenue', 'ackermann', 15800, 60, 180],
};

test('four chassis and all ten vehicles expose immutable specs and the agreed road classes and prices', () => {
  assert.deepEqual(CHASSIS_CLASSES, ['human-light', 'powered-two-wheel', 'cargo-trike', 'urban-four-wheel']);
  assert.deepEqual(VEHICLE_ACQUISITION_MODES, ['free', 'test-drive', 'single-rent', 'day-rent', 'owned']);
  for (const value of [CHASSIS_CLASSES, VEHICLE_ACQUISITION_MODES, VEHICLE_CATALOG]) {
    assert.ok(Object.isFrozen(value));
  }
  assert.deepEqual(Object.keys(VEHICLE_CATALOG).sort(), Object.keys(catalog).sort());
  const names = new Set();
  for (const [id, expected] of Object.entries(catalog)) {
    const model = vehicleSpec(id);
    const { name, chassis, roadClass, price, singleRentalPrice, dayRentalPrice, tradeInRate, dimensions, dynamics } = model;
    assert.equal(model, VEHICLE_CATALOG[id]);
    assert.equal(model.id, id);
    assert.ok(typeof name === 'string' && name.trim() && !names.has(name));
    names.add(name);
    assert.deepEqual([chassis, roadClass, dynamics.steeringModel, price, singleRentalPrice, dayRentalPrice], expected);
    assert.equal(tradeInRate, id === 'bike' ? 0 : 0.525);
    for (const value of [model, dimensions, dynamics]) assert.ok(Object.isFrozen(value));
  }
  for (const id of ['unset', '__proto__', 'constructor', null, ['bike']]) assert.equal(vehicleSpec(id), null);
});

test('all ten geometry, cargo and dynamics records are physically coherent', () => {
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
});

test('bike and scooter inherit legacy motion parameters and scooter base prices', () => {
  for (const kind of ['bike', 'scooter']) {
    const { dynamics, dimensions } = vehicleSpec(kind);
    const legacy = vehicleProfile(kind);
    assert.equal(dimensions.wheelbase, legacy.wheelbase);
    assert.deepEqual(dynamics, {
      cruiseSpeed: legacy.speed.cruise, boostSpeed: legacy.speed.sprint, accel: legacy.acceleration,
      brake: legacy.braking.dry, rainBrakeScale: legacy.braking.rainFactor, coastDrag: legacy.coastDamping,
      steeringModel: 'lean',
    });
  }
  assert.equal(vehicleSpec('scooter').price, VEHICLE_PRODUCTS.scooter.price);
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
  assert.equal(quoteVehicleTradeIn('scooter'), 315);
  assert.equal(quoteVehicleTradeIn('scooter', 399), 279);
  assert.equal(quoteVehicleTradeIn('scooter', 1000), 315);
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
