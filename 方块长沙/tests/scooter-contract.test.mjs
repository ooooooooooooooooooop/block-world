import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  VEHICLE_KINDS, MOBILITY_MODES, STUNT_KINDS, FIXED_PHYSICS_STEP, MAX_FRAME_DT,
  VEHICLE_PART_SLOTS, SCOOTER_DOM_IDS, DEFAULT_VEHICLE_LOADOUT, vehicleProfile,
  normalizeVehicleLoadout, resolveVehicleEntitlement, sanitizeRideDisplay, createDefaultVehicleMotion,
} from '../src/scooter-contract.mjs';
import {
  DELIVERY_STATUSES, DELIVERY_ACTIVITY_ID, DELIVERY_CONTRACT_VERSION, normalizeDeliveryRun,
  deriveDeliverySettlementId, validateBeginDeliveryInput, validateAdvanceDeliveryInput,
  validateCompleteDeliveryInput, validateCancelDeliveryInput, validateEquipVehiclePartInput,
} from '../src/delivery-contract.mjs';

test('shared enums and IDs are immutable and the two time limits are independent', () => {
  const enums = [
    [VEHICLE_KINDS, ['bike', 'scooter']],
    [MOBILITY_MODES, ['walk', 'ride', 'stopping']],
    [STUNT_KINDS, ['none', 'wheelie', 'skid']],
    [VEHICLE_PART_SLOTS, ['paint', 'horn', 'rear', 'front', 'wind']],
    [SCOOTER_DOM_IDS, [
      'vehicle-picker', 'vehicle-loadout', 'vehicle-preview', 'touch-wheelie', 'touch-brake',
      'delivery-board', 'delivery-status', 'delivery-action', 'ride-challenge', 'ride-challenge-status',
    ]],
    [DELIVERY_STATUSES, ['idle', 'active', 'completed', 'cancelled', 'expired']],
  ];
  for (const [actual, expected] of enums) {
    assert.deepEqual(actual, expected);
    assert.ok(Object.isFrozen(actual));
  }
  assert.equal(FIXED_PHYSICS_STEP, 1 / 120);
  assert.equal(MAX_FRAME_DT, 0.05);
  assert.equal(DELIVERY_ACTIVITY_ID, 'street-delivery');
  assert.equal(DELIVERY_CONTRACT_VERSION, 1);
});

test('vehicle profiles keep wheel geometry and dry/wet braking consistent', () => {
  const bike = vehicleProfile('bike');
  const scooter = vehicleProfile('scooter');
  assert.equal(vehicleProfile('truck'), bike);
  assert.equal(bike.acceleration, 5);
  assert.equal(bike.wheelRadius, 0.32);
  assert.equal(bike.collision.radius, 0.36);
  assert.ok(scooter.acceleration > bike.acceleration);
  assert.ok(scooter.collision.rearOverhang > 0);
  for (const { contacts, collision, wheelbase, braking } of [bike, scooter]) {
    assert.equal(contacts.rearWheel[2] - contacts.frontWheel[2], wheelbase);
    assert.equal(collision.halfWheelbase, wheelbase / 2);
    assert.equal(braking.rainFactor, braking.rain / braking.dry);
    assert.ok(braking.rainFactor > 0 && braking.rainFactor < 1);
    assert.ok(Object.isFrozen(contacts.saddle));
  }
  assert.ok(Object.isFrozen(scooter));
  assert.ok(Object.isFrozen(scooter.pose));
});

test('old saves and invalid vehicle selections fall back to a free bike', () => {
  assert.ok(Object.isFrozen(DEFAULT_VEHICLE_LOADOUT));
  for (const raw of [undefined, null, [], {}, { modelId: 'truck', paint: '<script>' }]) {
    assert.deepEqual(normalizeVehicleLoadout(raw), DEFAULT_VEHICLE_LOADOUT);
  }
  const free = { kind: 'bike', source: 'free', loadout: DEFAULT_VEHICLE_LOADOUT };
  assert.deepEqual(resolveVehicleEntitlement({ inventory: {}, balance: 999 }, 'scooter'), free);
  assert.deepEqual(resolveVehicleEntitlement(undefined, 'scooter'), free);
  assert.deepEqual(resolveVehicleEntitlement({ inventory: { scooter: 1 } }, 'truck'), free);
  assert.deepEqual(resolveVehicleEntitlement({ inventory: { scooter: 1 } }, 'bike'), free);
  assert.deepEqual(resolveVehicleEntitlement({ inventory: { scooter: '1' } }, 'scooter'), free);
});

test('owned scooters keep only owned parts that match their slot', () => {
  const vehicleLoadout = Object.freeze({
    modelId: 'scooter', paint: 'scooter-paint-blue', horn: 'novelty-horn',
    rear: 'scooter-rear-box', front: 'scooter-rear-box',
  });
  const inventory = Object.freeze({ scooter: 1, 'scooter-paint-blue': 1, 'novelty-horn': 1 });
  assert.deepEqual(resolveVehicleEntitlement({ inventory, vehicleLoadout }, 'scooter'), {
    kind: 'scooter', source: 'owned',
    loadout: { ...DEFAULT_VEHICLE_LOADOUT, modelId: 'scooter', paint: 'scooter-paint-blue' },
  });
});

test('single-use rentals are stock and expiry checked and use factory equipment', () => {
  const snapshot = Object.freeze({
    inventory: { 'scooter-paint-blue': 1 },
    vehicleLoadout: { modelId: 'scooter', paint: 'scooter-paint-blue' },
    vehicleRental: { kind: 'scooter', remainingUses: 1, expiresAt: 100 },
    nowMs: 99,
  });
  assert.deepEqual(resolveVehicleEntitlement(snapshot, 'scooter'), {
    kind: 'scooter', source: 'rental', loadout: { ...DEFAULT_VEHICLE_LOADOUT, modelId: 'scooter' },
  });
  assert.equal(resolveVehicleEntitlement({ ...snapshot, nowMs: 100 }, 'scooter').kind, 'bike');
  assert.equal(resolveVehicleEntitlement({ ...snapshot, nowMs: undefined }, 'scooter').kind, 'bike');
  assert.equal(resolveVehicleEntitlement({
    ...snapshot, vehicleRental: { kind: 'scooter', remainingUses: 0 },
  }, 'scooter').kind, 'bike');
  assert.equal(resolveVehicleEntitlement({
    vehicleRental: { kind: 'scooter', remainingUses: 1 },
  }, 'scooter').source, 'rental');
  assert.equal(resolveVehicleEntitlement({
    ...snapshot, inventory: { scooter: 1 },
  }, 'scooter').source, 'owned');
});

test('ride display whitelist strips ledger data and clamps finite angles and phase', () => {
  const display = sanitizeRideDisplay({
    kind: 'scooter', modelId: 'bike', paint: 'scooter-paint-red', front: { inventory: { scooter: 1 } },
    balance: 1600, inventory: { scooter: 1 }, order: { id: 'o' }, earnings: 45, settlementId: 'private',
    stunt: 'skid', phase: 9, lean: -999, pitch: 999,
  });
  const { pose } = vehicleProfile('scooter');
  assert.deepEqual(display, {
    kind: 'scooter', modelId: 'scooter', paint: 'scooter-paint-red',
    rear: null, front: null, wind: null, horn: null, stunt: 'skid', phase: 1,
    lean: -pose.maxLean, pitch: pose.maxPitchUp,
  });
  assert.deepEqual(sanitizeRideDisplay({
    kind: 'truck', stunt: 'jump', phase: 0.8, lean: Infinity, pitch: '0.4',
  }), { kind: 'bike', ...DEFAULT_VEHICLE_LOADOUT, stunt: 'none', phase: 0, lean: 0, pitch: 0 });
  assert.equal(sanitizeRideDisplay(undefined), null);
  assert.equal(sanitizeRideDisplay([]), null);
});

test('default motion starts neutral and gives each caller fresh state', () => {
  const expected = {
    speed: 0, heading: 0, steer: 0, lean: 0, motionPitch: 0, groundPitch: 0,
    pitchRate: 0, stunt: 'none', stuntPhase: 0, recovery: 0, slip: 0,
  };
  const scooter = createDefaultVehicleMotion('scooter');
  assert.deepEqual(scooter, expected);
  scooter.speed = 1;
  assert.deepEqual(createDefaultVehicleMotion('scooter'), expected);
  assert.deepEqual(createDefaultVehicleMotion('bike'), expected);
});

test('delivery migration restores only run fields and preserves a persisted route version', () => {
  const idle = {
    runId: null, routeId: null, routeVersion: 1, status: 'idle',
    nextCheckpoint: 0, acceptedAt: 0, activeRideMs: 0, riddenDistance: 0, settlementId: null,
  };
  assert.deepEqual(normalizeDeliveryRun(undefined), idle);
  assert.deepEqual(normalizeDeliveryRun({ status: 'paid', runId: 'x', routeId: 'y' }), idle);
  const active = { runId: 'run:1', routeId: 'river-lane', status: 'active' };
  assert.deepEqual(normalizeDeliveryRun(active), { ...idle, ...active });
  assert.deepEqual(normalizeDeliveryRun({
    ...active, routeVersion: 3, nextCheckpoint: 2, acceptedAt: -1, activeRideMs: Infinity,
    riddenDistance: 1e30, settlementId: 'street-delivery:run:1', amount: 55,
  }), { ...idle, ...active, routeVersion: 3, nextCheckpoint: 2 });
  assert.deepEqual(normalizeDeliveryRun({ ...active, routeVersion: 0 }), idle);
  const completed = { ...active, status: 'completed' };
  const settlementId = deriveDeliverySettlementId(active.runId);
  assert.deepEqual(normalizeDeliveryRun({ ...completed, settlementId }), { ...idle, ...completed, settlementId });
  assert.deepEqual(normalizeDeliveryRun({ ...completed, settlementId: 'other' }), { ...idle, ...completed });
});

test('settlement keys are stable, scoped to each persisted run, and reject invalid IDs', () => {
  assert.equal(deriveDeliverySettlementId('run:1'), 'street-delivery:run:1');
  assert.notEqual(deriveDeliverySettlementId('run:2'), deriveDeliverySettlementId('run:1'));
  for (const runId of ['', ' ', 'run\n', '../run', 'x'.repeat(129), null, 12]) {
    assert.equal(deriveDeliverySettlementId(runId), null);
  }
});

test('all five input validators accept their own fields and reject injected payouts', () => {
  const runId = 'run:1';
  const cases = [
    [validateBeginDeliveryInput, { operationId: 'op-1', routeId: 'river-lane' }],
    [validateAdvanceDeliveryInput, { runId, checkpointId: 'c1', evidence: { activeRideMs: 500, riddenDistance: 2.5 } }],
    [validateCompleteDeliveryInput, { runId, settlementId: deriveDeliverySettlementId(runId) }],
    [validateCancelDeliveryInput, { runId }],
    [validateEquipVehiclePartInput, { operationId: 'op-2', sku: 'scooter-paint-red' }],
  ];
  for (const [validate, input] of cases) {
    assert.deepEqual(validate(input), input);
    assert.notEqual(validate(input), input);
    assert.equal(validate({ ...input, amount: 50 }), null);
    assert.equal(validate({ ...input, reward: 50 }), null);
    assert.equal(validate(Object.create(input)), null);
    assert.equal(validate(null), null);
  }
  assert.equal(validateBeginDeliveryInput({ operationId: 'op-1', routeId: '' }), null);
  assert.equal(validateCompleteDeliveryInput({ runId, settlementId: 'street-delivery:run:2' }), null);
  assert.equal(validateCompleteDeliveryInput({ runId: ' ', settlementId: null }), null);
  assert.equal(validateCancelDeliveryInput({ runId: 1 }), null);
  assert.equal(validateEquipVehiclePartInput({ operationId: 'op-3', sku: {} }), null);

  const evidence = { activeRideMs: 500, riddenDistance: 2.5 };
  const advance = { runId, checkpointId: 'c1', evidence };
  assert.notEqual(validateAdvanceDeliveryInput(advance).evidence, evidence);
  for (const invalid of [
    null, { ...evidence, amount: 40 }, { ...evidence, activeRideMs: -1 },
    { ...evidence, activeRideMs: 0.5 }, { ...evidence, riddenDistance: Infinity },
    { ...evidence, riddenDistance: '2.5' },
  ]) assert.equal(validateAdvanceDeliveryInput({ ...advance, evidence: invalid }), null);
});

test('both contract modules have zero imports and no browser, storage or network entry points', async () => {
  for (const name of ['scooter-contract', 'delivery-contract']) {
    const code = await readFile(new URL(`../src/${name}.mjs`, import.meta.url), 'utf8');
    assert.doesNotMatch(code, /\b(?:import|require)\b|^\s*export[^\n]*\bfrom\s*['"]/m);
    assert.doesNotMatch(code, /\b(?:document|window|indexedDB|fetch|WebSocket|XMLHttpRequest|THREE)\b/);
  }
});
