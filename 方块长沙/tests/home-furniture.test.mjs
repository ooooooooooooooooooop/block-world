import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import * as THREE from 'three';
import { HOUSING_CATALOG, quoteHousingContract } from '../src/housing-catalog.mjs';
import {
  FURNITURE_CATALOG, FURNITURE_CATALOG_META, FURNITURE_INTERACTION_TYPES, FURNITURE_PLACEMENT_MARGIN,
  buyFurniture, createFurnitureLedger, defaultFurnitureInteractions, furnitureSpec, getFurnitureInteraction,
  interactWithFurniture, moveFurniture, placeFurniture, validateFurnitureLedger, validateFurniturePlacement,
} from '../src/home-furniture.mjs';
import { createHomeFurnitureRuntime } from '../src/home-furniture-runtime.mjs';

const HOME_IDS = ['taiping-loft', 'wuyi-studio', 'xiangjiang-flat'];
let operationCounter = 0;
const nextOp = prefix => `${prefix}-${++operationCounter}`;

const fixture = (overrides = {}) => ({
  ...createFurnitureLedger({
    balance: 30000,
    housingOwnership: { 'taiping-loft': true, 'wuyi-studio': true, 'xiangjiang-flat': true },
  }),
  ...overrides,
});

function buyOk(state, furnitureId) {
  const result = buyFurniture(state, { furnitureId, operationId: nextOp('buy') });
  assert.equal(result.ok, true, result.code);
  return result.snapshot;
}

function placeOk(state, furnitureId, instanceId, extra = {}) {
  const result = placeFurniture(state, {
    homeId: 'taiping-loft', slotId: '1', furnitureId, instanceId, x: 0, z: 0, yaw: 0,
    operationId: nextOp('place'), ...extra,
  });
  assert.equal(result.ok, true, result.code);
  return result.snapshot;
}

function interactOk(state, input) {
  const result = interactWithFurniture(state, { operationId: nextOp('interact'), ...input });
  assert.equal(result.ok, true, result.code);
  assert.equal(validateFurnitureLedger(result.snapshot), true);
  return result;
}

const round = value => Math.round(value * 1e4) / 1e4;

function visualSignature(root) {
  const rows = [];
  root.traverse(node => {
    rows.push({
      name: node.name,
      visible: node.visible,
      material: node.material?.uuid ?? null,
      position: [round(node.position.x), round(node.position.y), round(node.position.z)],
      rotation: [round(node.rotation.x), round(node.rotation.y), round(node.rotation.z)],
      scale: [round(node.scale.x), round(node.scale.y), round(node.scale.z)],
    });
  });
  return JSON.stringify(rows);
}

function createInstrumented() {
  const live = new Set();
  const calls = { geometries: 0, materials: 0 };
  const track = resource => {
    live.add(resource);
    resource.addEventListener('dispose', () => assert.equal(live.delete(resource), true));
  };
  const trackedGeometry = Base => class extends Base {
    constructor(...args) {
      super(...args);
      calls.geometries++;
      track(this);
    }
  };
  class MeshStandardMaterial extends THREE.MeshStandardMaterial {
    constructor(...args) {
      super(...args);
      calls.materials++;
      track(this);
    }
  }
  class ForbiddenPointLight extends THREE.PointLight {
    constructor(...args) {
      super(...args);
      assert.fail('furniture runtime allocated a PointLight');
    }
  }
  const api = {
    ...THREE,
    BoxGeometry: trackedGeometry(THREE.BoxGeometry),
    CylinderGeometry: trackedGeometry(THREE.CylinderGeometry),
    ConeGeometry: trackedGeometry(THREE.ConeGeometry),
    SphereGeometry: trackedGeometry(THREE.SphereGeometry),
    MeshStandardMaterial,
    PointLight: ForbiddenPointLight,
  };
  return { api, live, calls };
}

test('catalog holds at least 20 real Changsha furniture and appliance pieces at 1:1 prices', () => {
  const entries = Object.entries(FURNITURE_CATALOG);
  assert.ok(entries.length >= 20, `expected >=20 furniture pieces, got ${entries.length}`);
  assert.deepEqual(FURNITURE_INTERACTION_TYPES, ['sit', 'toggle', 'play', 'store']);
  assert.equal(FURNITURE_CATALOG_META.interiorSource, 'authored-local');
  assert.equal(FURNITURE_CATALOG_META.cnyPerCoin, 1);
  assert.equal(FURNITURE_PLACEMENT_MARGIN, 0.05);
  const counts = Object.fromEntries(FURNITURE_INTERACTION_TYPES.map(type => [type, 0]));
  for (const [key, spec] of entries) {
    assert.equal(spec.id, key);
    assert.equal(typeof spec.name, 'string');
    assert.ok(spec.name.length > 0);
    assert.equal(typeof spec.category, 'string');
    assert.ok(Number.isSafeInteger(spec.price) && spec.price >= 50 && spec.price <= 20000, `${key} price`);
    assert.equal(spec.currency, 'changsha-coin');
    assert.equal(spec.priceBasis, 'changsha-retail-1:1');
    assert.equal(spec.interiorSource, 'authored-local');
    assert.equal(Object.hasOwn(spec, 'gps'), false);
    assert.equal(Object.hasOwn(spec, 'latitude'), false);
    assert.equal(Object.hasOwn(spec, 'longitude'), false);
    for (const axis of ['width', 'depth', 'height']) {
      assert.ok(Number.isFinite(spec.dimensions[axis]) && spec.dimensions[axis] > 0, `${key} ${axis}`);
    }
    assert.ok(Number.isFinite(spec.mountElevation) && spec.mountElevation >= 0);
    assert.ok(Object.isFrozen(spec) && Object.isFrozen(spec.dimensions) && Object.isFrozen(spec.palette));
    assert.ok(Array.isArray(spec.interactions) && spec.interactions.length > 0);
    for (const definition of spec.interactions) {
      assert.ok(FURNITURE_INTERACTION_TYPES.includes(definition.type), `${key} interaction type`);
      assert.equal(typeof definition.label, 'string');
      assert.ok(definition.states.length >= 2);
      assert.equal(new Set(definition.states).size, definition.states.length);
      assert.ok(definition.states.includes(definition.defaultValue));
      assert.ok(Object.isFrozen(definition) && Object.isFrozen(definition.states));
      counts[definition.type]++;
    }
    assert.deepEqual(defaultFurnitureInteractions(spec),
      Object.fromEntries(spec.interactions.map(entry => [entry.type, entry.defaultValue])));
  }
  assert.deepEqual(counts, { sit: 3, toggle: 8, play: 4, store: 11 });
  assert.equal(furnitureSpec('fabric-sofa').price, 2699);
  assert.equal(furnitureSpec('double-door-fridge').price, 3299);
  assert.equal(furnitureSpec('unknown-piece'), null);
  assert.equal(getFurnitureInteraction('floor-lamp', 'toggle').defaultValue, 'off');
  assert.equal(getFurnitureInteraction('floor-lamp', 'play'), null);
  for (const expected of [
    'fabric-sofa', 'solid-wood-coffee-table', 'floor-lamp', 'oscillating-fan', 'double-door-fridge',
    'microwave', 'television', 'projector', 'desk', 'ergonomic-chair', 'dining-table', 'wardrobe',
    'nightstand', 'drying-rack', 'potted-plant', 'bluetooth-speaker', 'wall-painting', 'carpet',
    'tea-set', 'beanbag',
  ]) {
    assert.ok(Object.hasOwn(FURNITURE_CATALOG, expected), `missing ${expected}`);
  }
});

test('every catalog piece fits every authored housing bay at its centre', () => {
  for (const homeId of HOME_IDS) {
    const home = HOUSING_CATALOG[homeId];
    assert.equal(home.interiorSource, 'authored-local');
    for (const slot of home.slots) {
      for (const spec of Object.values(FURNITURE_CATALOG)) {
        const result = validateFurniturePlacement({ homeId, slotId: slot.id, furnitureId: spec.id, x: 0, z: 0, yaw: 0 });
        assert.equal(result.ok, true, `${spec.id} in ${homeId}:${slot.id} -> ${result.code}`);
        assert.equal(result.corners.length, 4);
      }
    }
  }
});

test('buying furniture deducts 1:1 coins, validates ownership, and rejects duplicate operations', () => {
  const initial = fixture();
  const frozen = JSON.stringify(initial);
  const first = buyFurniture(initial, { furnitureId: 'fabric-sofa', operationId: 'buy-sofa-1' });
  assert.equal(first.ok, true);
  assert.equal(first.price, 2699);
  assert.equal(first.snapshot.balance, 30000 - 2699);
  assert.equal(first.snapshot.furnitureOwned['fabric-sofa'], 1);
  assert.equal(JSON.stringify(initial), frozen, 'buyFurniture must not mutate input');

  const duplicate = buyFurniture(first.snapshot, { furnitureId: 'fabric-sofa', operationId: 'buy-sofa-1' });
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.code, 'duplicate-operation');
  assert.equal(duplicate.snapshot.balance, first.snapshot.balance);

  const second = buyFurniture(first.snapshot, { furnitureId: 'fabric-sofa', operationId: 'buy-sofa-2' });
  assert.equal(second.ok, true);
  assert.equal(second.snapshot.balance, 30000 - 2 * 2699);
  assert.equal(second.snapshot.furnitureOwned['fabric-sofa'], 2);

  assert.equal(buyFurniture(initial, { furnitureId: 'unknown-piece', operationId: 'buy-x' }).code, 'unknown-furniture');
  assert.equal(buyFurniture(initial, { furnitureId: 'fabric-sofa', operationId: 'bad op' }).code, 'invalid-operation');
  const broke = fixture({ balance: 100 });
  const short = buyFurniture(broke, { furnitureId: 'fabric-sofa', operationId: 'buy-short' });
  assert.equal(short.code, 'insufficient-balance');
  assert.equal(short.snapshot.balance, 100);
  assert.equal(buyFurniture({ ...initial, balance: -1 }, { furnitureId: 'fabric-sofa', operationId: 'buy-bad' }).code,
    'invalid-ledger');
  for (const spec of Object.values(FURNITURE_CATALOG)) {
    const ledger = createFurnitureLedger({ balance: spec.price });
    const result = buyFurniture(ledger, { furnitureId: spec.id, operationId: `buy-${spec.id}` });
    assert.equal(result.ok, true, `${spec.id}: ${result.code}`);
    assert.equal(result.snapshot.balance, 0);
  }
});

test('placement enforces housing access, slot bounds, wall margin, rotation, ownership and overlap', () => {
  const noAccess = buyOk(createFurnitureLedger({ balance: 5000 }), 'floor-lamp');
  const denied = placeFurniture(noAccess, {
    homeId: 'taiping-loft', slotId: '1', furnitureId: 'floor-lamp', instanceId: 'lamp-0',
    x: 0, z: 0, yaw: 0, operationId: 'place-denied',
  });
  assert.equal(denied.code, 'home-access-required');

  let state = fixture();
  state = buyOk(state, 'fabric-sofa');
  const notOwned = placeFurniture(state, {
    homeId: 'taiping-loft', slotId: '1', furnitureId: 'floor-lamp', instanceId: 'lamp-0',
    x: 0, z: 0, yaw: 0, operationId: 'place-not-owned',
  });
  assert.equal(notOwned.code, 'furniture-not-owned');

  const before = JSON.stringify(state);
  const placed = placeFurniture(state, {
    homeId: 'taiping-loft', slotId: '1', furnitureId: 'fabric-sofa', instanceId: 'sofa-1',
    x: 0, z: 0, yaw: 0, operationId: 'place-sofa-1',
  });
  assert.equal(placed.ok, true);
  assert.equal(JSON.stringify(state), before);
  state = placed.snapshot;
  assert.deepEqual(state.furniturePlacements['taiping-loft']['sofa-1'].interactions, { sit: 'vacant' });

  const duplicateInstance = placeFurniture(state, {
    homeId: 'wuyi-studio', slotId: '1', furnitureId: 'fabric-sofa', instanceId: 'sofa-1',
    x: 0, z: 0, yaw: 0, operationId: 'place-dup-instance',
  });
  assert.equal(duplicateInstance.code, 'instance-exists');
  const reused = placeFurniture({ ...state, furnitureOwned: { 'fabric-sofa': 2 } }, {
    homeId: 'wuyi-studio', slotId: '1', furnitureId: 'fabric-sofa', instanceId: 'sofa-1',
    x: 0, z: 0, yaw: 0, operationId: 'place-reused',
  });
  assert.equal(reused.code, 'instance-exists');
  const overOwned = placeFurniture(state, {
    homeId: 'wuyi-studio', slotId: '1', furnitureId: 'fabric-sofa', instanceId: 'sofa-2',
    x: 0, z: 0, yaw: 0, operationId: 'place-over-owned',
  });
  assert.equal(overOwned.code, 'furniture-not-owned');
  assert.equal(placeFurniture(state, {
    homeId: 'taiping-loft', slotId: '9', furnitureId: 'fabric-sofa', instanceId: 'sofa-x',
    x: 0, z: 0, operationId: 'place-slot',
  }).code, 'unknown-slot');
  assert.equal(placeFurniture(state, {
    homeId: 'unknown-home', slotId: '1', furnitureId: 'fabric-sofa', instanceId: 'sofa-x',
    x: 0, z: 0, operationId: 'place-home',
  }).code, 'unknown-home');
  assert.equal(placeFurniture(state, {
    homeId: 'taiping-loft', slotId: '1', furnitureId: 'fabric-sofa', instanceId: 'bad id',
    x: 0, z: 0, operationId: 'place-id',
  }).code, 'invalid-instance');
  assert.equal(placeFurniture(state, {
    homeId: 'taiping-loft', slotId: '1', furnitureId: 'fabric-sofa', instanceId: 'sofa-2',
    x: 0, z: 0, yaw: 0, operationId: 'place-sofa-1',
  }).code, 'duplicate-operation');
  const extraSofa = buyOk(state, 'fabric-sofa');
  assert.equal(placeFurniture(extraSofa, {
    homeId: 'taiping-loft', slotId: '1', furnitureId: 'fabric-sofa', instanceId: 'sofa-2',
    x: Number.NaN, z: 0, operationId: 'place-pose',
  }).code, 'invalid-pose');

  const halfW = 2.55 / 2 - FURNITURE_PLACEMENT_MARGIN;
  const halfL = 5 / 2 - FURNITURE_PLACEMENT_MARGIN;
  const sofa = furnitureSpec('fabric-sofa').dimensions;
  const maxX = halfW - sofa.width / 2;
  const maxZ = halfL - sofa.depth / 2;
  assert.equal(validateFurniturePlacement({
    homeId: 'taiping-loft', slotId: '1', furnitureId: 'fabric-sofa', x: maxX, z: maxZ, yaw: 0,
  }).ok, true);
  assert.equal(validateFurniturePlacement({
    homeId: 'taiping-loft', slotId: '1', furnitureId: 'fabric-sofa', x: maxX + 0.01, z: 0, yaw: 0,
  }).code, 'out-of-bounds');
  assert.equal(validateFurniturePlacement({
    homeId: 'taiping-loft', slotId: '1', furnitureId: 'fabric-sofa', x: 0, z: maxZ + 0.01, yaw: 0,
  }).code, 'out-of-bounds');
  assert.equal(validateFurniturePlacement({
    homeId: 'taiping-loft', slotId: '1', furnitureId: 'fabric-sofa', x: NaN, z: 0, yaw: 0,
  }).code, 'invalid-pose');
  assert.equal(validateFurniturePlacement({
    homeId: 'taiping-loft', slotId: '1', furnitureId: 'fabric-sofa', x: 0, z: 0, yaw: Infinity,
  }).code, 'invalid-pose');
  // Rotating the sofa 90 degrees swaps its footprint axes.
  const rotatedMaxX = halfW - sofa.depth / 2;
  const rotatedMaxZ = halfL - sofa.width / 2;
  assert.equal(validateFurniturePlacement({
    homeId: 'taiping-loft', slotId: '1', furnitureId: 'fabric-sofa', x: rotatedMaxX, z: rotatedMaxZ, yaw: Math.PI / 2,
  }).ok, true);
  assert.equal(validateFurniturePlacement({
    homeId: 'taiping-loft', slotId: '1', furnitureId: 'fabric-sofa', x: rotatedMaxX + 0.02, z: 0, yaw: Math.PI / 2,
  }).code, 'out-of-bounds');
  assert.equal(validateFurniturePlacement({
    homeId: 'missing-home', slotId: '1', furnitureId: 'fabric-sofa', x: 0, z: 0, yaw: 0,
  }).code, 'unknown-home');
  assert.equal(validateFurniturePlacement({
    homeId: 'taiping-loft', slotId: 'missing-slot', furnitureId: 'fabric-sofa', x: 0, z: 0, yaw: 0,
  }).code, 'unknown-slot');
  assert.equal(validateFurniturePlacement({
    homeId: 'taiping-loft', slotId: '1', furnitureId: 'missing-piece', x: 0, z: 0, yaw: 0,
  }).code, 'unknown-furniture');

  const outOfBounds = placeFurniture(extraSofa, {
    homeId: 'taiping-loft', slotId: '1', furnitureId: 'fabric-sofa', instanceId: 'sofa-2',
    x: 0.5, z: 0, yaw: 0, operationId: 'place-oob',
  });
  assert.equal(outOfBounds.code, 'out-of-bounds');
  assert.equal(outOfBounds.snapshot, extraSofa);
  assert.equal(validateFurnitureLedger(state), true);

  let tables = fixture();
  tables = buyOk(buyOk(tables, 'solid-wood-coffee-table'), 'solid-wood-coffee-table');
  tables = placeOk(tables, 'solid-wood-coffee-table', 'table-1', { homeId: 'wuyi-studio', slotId: '1', x: 0, z: 0 });
  const overlap = placeFurniture(tables, {
    homeId: 'wuyi-studio', slotId: '1', furnitureId: 'solid-wood-coffee-table', instanceId: 'table-2',
    x: 0.5, z: 0.2, yaw: 0, operationId: nextOp('place'),
  });
  assert.equal(overlap.code, 'overlap');
  assert.equal(overlap.conflictId, 'table-1');
  tables = placeOk(tables, 'solid-wood-coffee-table', 'table-2', { homeId: 'wuyi-studio', slotId: '1', x: 0, z: -1.4 });
  assert.equal(validateFurnitureLedger(tables), true);

  // A second bay in the same home accepts furniture independently.
  let wuyi = fixture();
  wuyi = buyOk(buyOk(wuyi, 'fabric-sofa'), 'fabric-sofa');
  wuyi = placeOk(wuyi, 'fabric-sofa', 'sofa-a', { homeId: 'wuyi-studio', slotId: '1' });
  wuyi = placeOk(wuyi, 'fabric-sofa', 'sofa-b', { homeId: 'wuyi-studio', slotId: '2' });
  assert.equal(validateFurnitureLedger(wuyi), true);
});

test('active leases grant furniture access, expired leases block it, and corrupted ledgers are rejected', () => {
  const startsAt = Date.parse('2024-01-31T18:25:41.123+08:00');
  const lease = quoteHousingContract({ homeId: 'wuyi-studio', mode: 'monthly', startsAt });
  let state = createFurnitureLedger({
    balance: 5000, housingLeases: { 'wuyi-studio': lease }, nowMs: startsAt, lastSeenMs: startsAt,
  });
  state = buyOk(state, 'fabric-sofa');
  state = placeOk(state, 'fabric-sofa', 'sofa-lease', { homeId: 'wuyi-studio', slotId: '1' });
  const active = interactOk(state, { homeId: 'wuyi-studio', instanceId: 'sofa-lease', type: 'sit' });
  assert.equal(active.interaction.value, 'seated');

  const expired = { ...active.snapshot, nowMs: lease.expiresAt, lastSeenMs: lease.expiresAt };
  assert.equal(validateFurnitureLedger(expired), true);
  assert.equal(interactWithFurniture(expired, {
    homeId: 'wuyi-studio', instanceId: 'sofa-lease', type: 'sit', operationId: 'expired-interact',
  }).code, 'home-access-required');
  assert.equal(moveFurniture(expired, {
    homeId: 'wuyi-studio', instanceId: 'sofa-lease', x: 0.2, z: 0.2, yaw: 0, operationId: 'expired-move',
  }).code, 'home-access-required');

  assert.equal(validateFurnitureLedger({ ...state, balance: 1.5 }), false);
  assert.equal(validateFurnitureLedger({ ...state, furnitureOwned: {} }), false);
  assert.equal(validateFurnitureLedger({ ...state, furnitureOwned: { 'fabric-sofa': 0 } }), false);
  const record = state.furniturePlacements['wuyi-studio']['sofa-lease'];
  const corruptedInteractions = {
    ...state,
    furniturePlacements: {
      'wuyi-studio': { 'sofa-lease': { ...record, interactions: { sit: 'floating' } } },
    },
  };
  assert.equal(validateFurnitureLedger(corruptedInteractions), false);
  const corruptedBounds = {
    ...state,
    furniturePlacements: {
      'wuyi-studio': { 'sofa-lease': { ...record, x: 5 } },
    },
  };
  assert.equal(validateFurnitureLedger(corruptedBounds), false);
  const duplicateAcrossHomes = {
    ...state,
    furnitureOwned: { 'fabric-sofa': 2 },
    furniturePlacements: {
      ...state.furniturePlacements,
      'taiping-loft': { 'sofa-lease': { ...record, slotId: '1' } },
    },
  };
  assert.equal(validateFurnitureLedger(duplicateAcrossHomes), false);
  assert.equal(buyFurniture({ ...state, furnitureOperations: [] }, {
    furnitureId: 'floor-lamp', operationId: 'bad-ledger',
  }).code, 'invalid-ledger');
});

test('interactions cycle and set states purely for sit, toggle, play and store pieces', () => {
  let state = fixture();
  for (const furnitureId of [
    'fabric-sofa', 'floor-lamp', 'television', 'wardrobe', 'bookshelf',
  ]) state = buyOk(state, furnitureId);
  state = placeOk(state, 'fabric-sofa', 'sofa-1', { homeId: 'taiping-loft', slotId: '1', x: 0, z: -1.4 });
  state = placeOk(state, 'floor-lamp', 'lamp-1', { homeId: 'taiping-loft', slotId: '1', x: 0.9, z: 0.5 });
  state = placeOk(state, 'television', 'tv-1', { homeId: 'taiping-loft', slotId: '1', x: 0, z: 1.8 });
  state = placeOk(state, 'wardrobe', 'wardrobe-1', { homeId: 'wuyi-studio', slotId: '1', x: 0, z: 0 });
  state = placeOk(state, 'bookshelf', 'shelf-1', { homeId: 'wuyi-studio', slotId: '2', x: 0, z: 0 });
  assert.equal(validateFurnitureLedger(state), true);

  const before = JSON.stringify(state);
  const sofaSeated = interactOk(state, { homeId: 'taiping-loft', instanceId: 'sofa-1', type: 'sit' });
  assert.equal(sofaSeated.interaction.value, 'seated');
  assert.equal(JSON.stringify(state), before, 'interaction must not mutate input');
  const sofaVacant = interactOk(sofaSeated.snapshot, { homeId: 'taiping-loft', instanceId: 'sofa-1', type: 'sit' });
  assert.equal(sofaVacant.interaction.value, 'vacant');

  const lampOn = interactOk(state, { homeId: 'taiping-loft', instanceId: 'lamp-1', type: 'toggle' });
  assert.equal(lampOn.interaction.value, 'on');
  assert.equal(interactOk(lampOn.snapshot, { homeId: 'taiping-loft', instanceId: 'lamp-1', type: 'toggle' })
    .interaction.value, 'off');

  let tv = state;
  const channels = [];
  for (let i = 0; i < 5; i++) {
    const step = interactOk(tv, { homeId: 'taiping-loft', instanceId: 'tv-1', type: 'play' });
    channels.push(step.interaction.value);
    tv = step.snapshot;
  }
  assert.deepEqual(channels, ['news', 'variety', 'football', 'off', 'news']);
  const explicit = interactOk(tv, { homeId: 'taiping-loft', instanceId: 'tv-1', type: 'play', value: 'football' });
  assert.equal(explicit.interaction.value, 'football');
  assert.equal(interactOk(explicit.snapshot, { homeId: 'taiping-loft', instanceId: 'tv-1', type: 'play', value: 'off' })
    .interaction.value, 'off');

  const wardrobeOpen = interactOk(state, { homeId: 'wuyi-studio', instanceId: 'wardrobe-1', type: 'store' });
  assert.equal(wardrobeOpen.interaction.value, 'open');
  const shelfFilled = interactOk(state, { homeId: 'wuyi-studio', instanceId: 'shelf-1', type: 'store' });
  assert.equal(shelfFilled.interaction.value, 'filled');
  assert.equal(interactOk(shelfFilled.snapshot, { homeId: 'wuyi-studio', instanceId: 'shelf-1', type: 'store' })
    .interaction.value, 'sparse');

  assert.equal(interactWithFurniture(state, {
    homeId: 'taiping-loft', instanceId: 'sofa-1', type: 'sit', value: 'floating', operationId: nextOp('bad'),
  }).code, 'invalid-state');
  assert.equal(interactWithFurniture(state, {
    homeId: 'taiping-loft', instanceId: 'sofa-1', type: 'toggle', operationId: nextOp('bad'),
  }).code, 'unknown-interaction');
  assert.equal(interactWithFurniture(state, {
    homeId: 'taiping-loft', instanceId: 'missing', type: 'sit', operationId: nextOp('bad'),
  }).code, 'unknown-instance');
  assert.equal(interactWithFurniture(state, {
    homeId: 'unknown-home', instanceId: 'sofa-1', type: 'sit', operationId: nextOp('bad'),
  }).code, 'unknown-home');
  const usedOperation = Object.keys(state.furnitureOperations)[0];
  assert.equal(interactWithFurniture(state, {
    homeId: 'taiping-loft', instanceId: 'sofa-1', type: 'sit', operationId: usedOperation,
  }).code, 'duplicate-operation');
  assert.equal(interactWithFurniture(state, {
    homeId: 'taiping-loft', instanceId: 'sofa-1', type: 'sit', operationId: 'bad op',
  }).code, 'invalid-operation');
});

test('moving furniture validates the destination, ignores itself, and keeps interaction state', () => {
  let state = fixture();
  state = buyOk(state, 'floor-lamp');
  state = placeOk(state, 'floor-lamp', 'lamp-1', { homeId: 'wuyi-studio', slotId: '1', x: 0, z: 0 });
  const turnedOn = interactOk(state, { homeId: 'wuyi-studio', instanceId: 'lamp-1', type: 'toggle' });
  state = turnedOn.snapshot;
  const moved = moveFurniture(state, {
    homeId: 'wuyi-studio', instanceId: 'lamp-1', slotId: '1', x: 1.0, z: 1.2, yaw: Math.PI / 2,
    operationId: nextOp('move'),
  });
  assert.equal(moved.ok, true);
  assert.equal(moved.placement.x, 1.0);
  assert.equal(moved.placement.yaw, Math.PI / 2);
  assert.equal(moved.snapshot.furniturePlacements['wuyi-studio']['lamp-1'].interactions.toggle, 'on');
  assert.equal(validateFurnitureLedger(moved.snapshot), true);
  const selfMove = moveFurniture(moved.snapshot, {
    homeId: 'wuyi-studio', instanceId: 'lamp-1', x: 0, z: 0, yaw: 0, operationId: nextOp('move'),
  });
  assert.equal(selfMove.ok, true);
  assert.equal(selfMove.placement.slotId, '1');
  const crossSlot = moveFurniture(selfMove.snapshot, {
    homeId: 'wuyi-studio', instanceId: 'lamp-1', slotId: '2', x: 0.5, z: -0.5, yaw: 0,
    operationId: nextOp('move'),
  });
  assert.equal(crossSlot.ok, true);
  assert.equal(crossSlot.placement.slotId, '2');
  assert.equal(moveFurniture(crossSlot.snapshot, {
    homeId: 'wuyi-studio', instanceId: 'lamp-1', x: 1.3, z: 0, operationId: nextOp('move'),
  }).code, 'out-of-bounds');
  assert.equal(moveFurniture(crossSlot.snapshot, {
    homeId: 'wuyi-studio', instanceId: 'missing', x: 0, z: 0, operationId: nextOp('move'),
  }).code, 'unknown-instance');
  assert.equal(moveFurniture(crossSlot.snapshot, {
    homeId: 'wuyi-studio', instanceId: 'lamp-1', slotId: '9', x: 0, z: 0, operationId: nextOp('move'),
  }).code, 'unknown-slot');
  assert.equal(moveFurniture(crossSlot.snapshot, {
    homeId: 'wuyi-studio', instanceId: 'lamp-1', x: 0, z: 0, operationId: nextOp('move'),
  }).ok, true);
});

test('runtime builds every catalog piece, reflects each interaction state, and disposes to zero residue', () => {
  for (const spec of Object.values(FURNITURE_CATALOG)) {
    const { api, live, calls } = createInstrumented();
    const runtime = createHomeFurnitureRuntime(api, { homeId: 'taiping-loft' });
    const scene = new THREE.Scene();
    scene.add(runtime.root);
    assert.equal(calls.geometries, 4, 'shared unit geometries are created once');
    assert.equal(calls.materials, 0);
    const instanceId = `${spec.id}-1`;
    const group = runtime.addFurniture({
      instanceId, furnitureId: spec.id, slotId: '1', x: 0, z: 0, yaw: 0,
    });
    assert.equal(group.name, `furniture-${instanceId}`);
    assert.equal(group.parent, runtime.root);
    const built = runtime.getStats();
    assert.equal(built.disposed, false);
    assert.equal(built.instances, 1);
    assert.ok(built.meshes > 0, `${spec.id} built no meshes`);
    assert.ok(built.drawCalls > 0, `${spec.id} has no visible draw calls`);
    assert.equal(built.geometries, 4, `${spec.id} allocated fresh geometry`);
    assert.equal(calls.geometries, 4, `${spec.id} geometry constructor count`);
    group.traverse(node => {
      assert.equal(node.userData.renderDomain, 'mutable-slot');
      assert.ok(!node.isPointLight);
    });

    const definition = spec.interactions[0];
    const initial = runtime.getInteraction(instanceId, definition.type);
    assert.equal(initial, definition.defaultValue);
    const signatures = [visualSignature(group)];
    for (const [index, state] of definition.states.entries()) {
      if (index === 0) continue;
      assert.equal(runtime.setInteraction(instanceId, definition.type, state), state);
      assert.equal(runtime.getInteraction(instanceId, definition.type), state);
      signatures.push(visualSignature(group));
    }
    assert.equal(new Set(signatures).size, definition.states.length,
      `${spec.id} states share identical visuals`);
    assert.equal(runtime.setInteraction(instanceId, definition.type, definition.defaultValue), definition.defaultValue);
    assert.equal(visualSignature(group), signatures[0], `${spec.id} did not restore default visuals`);
    assert.throws(() => runtime.setInteraction(instanceId, definition.type, 'bogus'), /Invalid furniture interaction/);
    assert.throws(() => runtime.setInteraction('missing', definition.type, definition.defaultValue),
      /Unknown furniture instance/);

    runtime.dispose();
    assert.deepEqual(scene.children, []);
    assert.equal(runtime.root.children.length, 0);
    const after = runtime.getStats();
    assert.equal(after.disposed, true);
    assert.equal(after.instances, 0);
    assert.equal(after.meshes, 0);
    assert.equal(after.drawCalls, 0);
    assert.equal(after.geometries, 0);
    assert.equal(after.materials, 0);
    assert.equal(live.size, 0, `${spec.id} leaked GPU resources`);
    runtime.dispose();
    assert.equal(live.size, 0);
    assert.throws(() => runtime.addFurniture({
      instanceId: 'after', furnitureId: spec.id, slotId: '1', x: 0, z: 0, yaw: 0,
    }), /disposed/);
    assert.throws(() => runtime.update(0.016), /disposed/);
  }
});

test('runtime shares geometries and cached materials across instances and isolates state changes', () => {
  const { api, live, calls } = createInstrumented();
  const runtime = createHomeFurnitureRuntime(api, { homeId: 'wuyi-studio' });
  const scene = new THREE.Scene();
  scene.add(runtime.root);
  const sofaA = runtime.addFurniture({
    instanceId: 'sofa-a', furnitureId: 'fabric-sofa', slotId: '1', x: 0, z: -1.4, yaw: 0,
  });
  const materialsAfterSofa = calls.materials;
  assert.ok(materialsAfterSofa > 0);
  const sofaB = runtime.addFurniture({
    instanceId: 'sofa-b', furnitureId: 'fabric-sofa', slotId: '2', x: 0, z: 0, yaw: 0,
  });
  assert.equal(calls.materials, materialsAfterSofa, 'second sofa reused cached materials');
  const lampA = runtime.addFurniture({
    instanceId: 'lamp-a', furnitureId: 'floor-lamp', slotId: '1', x: 0.9, z: 0.8, yaw: 0,
  });
  const materialsAfterLamp = calls.materials;
  const lampB = runtime.addFurniture({
    instanceId: 'lamp-b', furnitureId: 'floor-lamp', slotId: '2', x: 0.6, z: -1.4, yaw: 0,
  });
  assert.equal(calls.materials, materialsAfterLamp, 'second lamp reused cached materials');
  assert.equal(calls.geometries, 4);

  const cushionA = sofaA.getObjectByName('sofa-cushion-0');
  const cushionB = sofaB.getObjectByName('sofa-cushion-0');
  assert.equal(cushionA.geometry, cushionB.geometry);
  assert.equal(cushionA.material, cushionB.material);
  const shadeA = lampA.getObjectByName('lamp-shade');
  const shadeB = lampB.getObjectByName('lamp-shade');
  assert.equal(shadeA.geometry, shadeB.geometry);
  assert.equal(shadeA.material, shadeB.material);
  assert.equal(sofaA.position.x, -1.625);
  assert.equal(sofaB.position.x, 1.625);
  assert.equal(lampA.position.x, -1.625 + 0.9);
  assert.equal(lampB.position.x, 1.625 + 0.6);
  assert.equal(lampB.position.z, -1.4);

  const shadeOffMaterial = shadeA.material;
  runtime.setInteraction('lamp-a', 'toggle', 'on');
  assert.notEqual(shadeA.material, shadeOffMaterial);
  assert.ok(shadeA.material.emissiveIntensity > 0);
  assert.equal(shadeB.material, shadeOffMaterial, 'state change must not alter the other lamp');
  assert.equal(runtime.getStats().geometries, 4);
  assert.throws(() => runtime.addFurniture({
    instanceId: 'lamp-c', furnitureId: 'floor-lamp', slotId: '1', x: 0.9, z: 0.8, yaw: 0,
  }), /overlap/);
  assert.equal(runtime.getStats().instances, 4);
  assert.equal(runtime.removeFurniture('lamp-b'), true);
  assert.equal(runtime.removeFurniture('lamp-b'), false);
  assert.equal(lampB.parent, null);
  assert.equal(runtime.getStats().instances, 3);
  runtime.dispose();
  assert.deepEqual(scene.children, []);
  assert.equal(live.size, 0);
  assert.equal(runtime.getStats().drawCalls, 0);
});

test('runtime animates the fan only while on and rejects invalid deltas', () => {
  const { api, live } = createInstrumented();
  const runtime = createHomeFurnitureRuntime(api, { homeId: 'taiping-loft' });
  const group = runtime.addFurniture({
    instanceId: 'fan-1', furnitureId: 'oscillating-fan', slotId: '1', x: 0, z: 0, yaw: 0,
  });
  const rotor = group.getObjectByName('fan-rotor');
  const head = group.getObjectByName('fan-head');
  assert.ok(rotor && head);
  const start = rotor.rotation.z;
  runtime.update(0.25);
  assert.equal(rotor.rotation.z, start, 'fan must stay still while off');
  runtime.setInteraction('fan-1', 'toggle', 'on');
  runtime.update(0.25);
  assert.ok(rotor.rotation.z > start);
  assert.notEqual(head.rotation.y, 0);
  const rotating = rotor.rotation.z;
  runtime.setInteraction('fan-1', 'toggle', 'off');
  runtime.update(0.25);
  assert.equal(rotor.rotation.z, rotating, 'fan must stop when switched off');
  assert.throws(() => runtime.update(-1), /Invalid delta/);
  assert.throws(() => runtime.update(Number.NaN), /Invalid delta/);
  runtime.dispose();
  assert.equal(live.size, 0);
});

test('runtime syncs with pure ledger state, preserves visuals, and cleans up invalid syncs without residue', () => {
  let state = fixture();
  state = buyOk(state, 'fabric-sofa');
  state = buyOk(state, 'floor-lamp');
  state = placeOk(state, 'fabric-sofa', 'sofa-1', { homeId: 'taiping-loft', slotId: '1', x: 0, z: -1.4 });
  state = placeOk(state, 'floor-lamp', 'lamp-1', { homeId: 'taiping-loft', slotId: '1', x: 0.9, z: 0.5 });
  const { api, live } = createInstrumented();
  const scene = new THREE.Scene();
  const runtime = createHomeFurnitureRuntime(api, {
    homeId: 'taiping-loft', placements: state.furniturePlacements['taiping-loft'],
  });
  scene.add(runtime.root);
  assert.equal(runtime.getStats().instances, 2);
  assert.equal(runtime.getStats().geometries, 4);

  const toggled = interactOk(state, { homeId: 'taiping-loft', instanceId: 'lamp-1', type: 'toggle' });
  state = toggled.snapshot;
  runtime.setInteraction('lamp-1', toggled.interaction.type, toggled.interaction.value);
  const lampGroup = runtime.root.getObjectByName('furniture-lamp-1');
  const shade = lampGroup.getObjectByName('lamp-shade');
  assert.ok(shade.material.emissiveIntensity > 0);
  assert.equal(shade.material.emissive.getHex(), 0xffb45e);

  const moved = moveFurniture(state, {
    homeId: 'taiping-loft', instanceId: 'sofa-1', x: 0, z: 1.2, yaw: Math.PI / 2,
    operationId: nextOp('move'),
  });
  assert.equal(moved.ok, true);
  state = moved.snapshot;
  runtime.syncPlacements(state.furniturePlacements['taiping-loft']);
  const sofaGroup = runtime.root.getObjectByName('furniture-sofa-1');
  assert.equal(sofaGroup.position.z, 1.2);
  assert.equal(sofaGroup.rotation.y, Math.PI / 2);
  assert.equal(runtime.getStats().instances, 2);

  const beforeInvalid = visualSignature(runtime.root);
  assert.throws(() => runtime.syncPlacements([
    { ...state.furniturePlacements['taiping-loft']['sofa-1'], instanceId: 'sofa-1' },
    { ...state.furniturePlacements['taiping-loft']['lamp-1'], instanceId: 'lamp-bad', x: 9 },
  ]), /Invalid furniture placement: out-of-bounds/);
  assert.equal(visualSignature(runtime.root), beforeInvalid);
  assert.equal(runtime.getStats().instances, 2);

  const sofaOnly = { 'sofa-1': state.furniturePlacements['taiping-loft']['sofa-1'] };
  runtime.syncPlacements(sofaOnly);
  assert.equal(runtime.getStats().instances, 1);
  assert.equal(runtime.root.getObjectByName('furniture-lamp-1'), undefined);
  assert.equal(runtime.root.getObjectByName('furniture-sofa-1'), sofaGroup);

  runtime.dispose();
  assert.deepEqual(scene.children, []);
  assert.equal(live.size, 0);
  assert.equal(runtime.getStats().drawCalls, 0);

  // Constructor failure must roll back eager shared resources as well.
  const failed = createInstrumented();
  assert.throws(() => createHomeFurnitureRuntime(failed.api, {
    homeId: 'taiping-loft',
    placements: [{ instanceId: 'bad', furnitureId: 'fabric-sofa', slotId: '1', x: 5, z: 0, yaw: 0 }],
  }), /Invalid furniture placement: out-of-bounds/);
  assert.equal(failed.live.size, 0);
});

test('furniture modules keep art redlines and cover every catalog id with a model builder', async () => {
  const furnitureSource = await readFile(new URL('../src/home-furniture.mjs', import.meta.url), 'utf8');
  const runtimeSource = await readFile(new URL('../src/home-furniture-runtime.mjs', import.meta.url), 'utf8');
  for (const source of [furnitureSource, runtimeSource]) {
    assert.equal(/\bPointLight\b/.test(source), false);
    assert.equal(/\brequestAnimationFrame\b/.test(source), false);
  }
  for (const spec of Object.values(FURNITURE_CATALOG)) {
    assert.ok(runtimeSource.includes(`'${spec.id}': build`), `runtime missing builder for ${spec.id}`);
  }
});

test('all exported furniture APIs reject null and non-object inputs without throwing TypeError', () => {
  const validState = fixture();
  const invalidInputs = [null, 42, 'bad', [], true];

  assert.equal(furnitureSpec(null), null);
  assert.equal(getFurnitureInteraction(null, 'toggle'), null);
  assert.equal(getFurnitureInteraction({}, 'toggle'), null);
  assert.equal(defaultFurnitureInteractions(null), null);
  assert.equal(defaultFurnitureInteractions({}), null);
  assert.equal(validateFurnitureLedger(null), false);

  const defaultLedger = createFurnitureLedger(null);
  assert.equal(validateFurnitureLedger(defaultLedger), true);
  assert.equal(defaultLedger.balance, 0);

  for (const bad of invalidInputs) {
    const placementRes = validateFurniturePlacement(bad);
    assert.equal(placementRes.ok, false);
    assert.equal(placementRes.code, 'invalid-input');
    assert.equal(placementRes.error, 'invalid-input');

    const buyRes = buyFurniture(validState, bad);
    assert.equal(buyRes.ok, false);
    assert.equal(buyRes.code, 'invalid-input');
    assert.equal(buyRes.error, 'invalid-input');
    assert.equal(buyRes.snapshot, validState);

    const placeRes = placeFurniture(validState, bad);
    assert.equal(placeRes.ok, false);
    assert.equal(placeRes.code, 'invalid-input');
    assert.equal(placeRes.error, 'invalid-input');
    assert.equal(placeRes.snapshot, validState);

    const moveRes = moveFurniture(validState, bad);
    assert.equal(moveRes.ok, false);
    assert.equal(moveRes.code, 'invalid-input');
    assert.equal(moveRes.error, 'invalid-input');
    assert.equal(moveRes.snapshot, validState);

    const interactRes = interactWithFurniture(validState, bad);
    assert.equal(interactRes.ok, false);
    assert.equal(interactRes.code, 'invalid-input');
    assert.equal(interactRes.error, 'invalid-input');
    assert.equal(interactRes.snapshot, validState);
  }

  for (const fn of [buyFurniture, placeFurniture, moveFurniture, interactWithFurniture]) {
    const res = fn(null, null);
    assert.equal(res.ok, false);
    assert.equal(res.code, 'invalid-ledger');
    assert.equal(res.error, 'invalid-ledger');
  }
});

test('washing machine builds real porthole, translucent glass, stainless drum with 3 ribs and laundry, and spins smoothly', () => {
  const { api, live, calls } = createInstrumented();
  const runtime = createHomeFurnitureRuntime(api, { homeId: 'taiping-loft' });
  const scene = new THREE.Scene();
  scene.add(runtime.root);
  const group = runtime.addFurniture({
    instanceId: 'washer-1', furnitureId: 'washing-machine', slotId: '1', x: 0, z: 0, yaw: 0,
  });

  // Verify real multi-part drum washer structure (no placeholder cross bars).
  assert.equal(group.getObjectByName('washer-spin'), undefined);
  const doorFrame = group.getObjectByName('washer-door-frame');
  const glass = group.getObjectByName('washer-door-glass');
  const drum = group.getObjectByName('washer-drum');
  const drumCylinder = group.getObjectByName('washer-drum-cylinder');
  assert.ok(doorFrame && doorFrame.children.length >= 12, 'circular door frame segments missing');
  assert.ok(glass && glass.isMesh, 'porthole glass missing');
  assert.equal(glass.material.transparent, true, 'porthole glass must be translucent');
  assert.ok(glass.material.opacity > 0 && glass.material.opacity < 0.8);
  assert.ok(drum && drumCylinder && drumCylinder.parent === drum, 'rotatable stainless drum missing');
  assert.equal(drumCylinder.geometry, glass.geometry, 'drum must reuse shared cylinder geometry');
  assert.ok(drumCylinder.material.metalness >= 0.7, 'drum must use stainless-steel metallic material');

  const ribs = [0, 1, 2].map(i => group.getObjectByName(`washer-drum-rib-${i}`));
  for (const rib of ribs) {
    assert.ok(rib && rib.isMesh && rib.parent === drum, 'lifter rib must rotate with drum');
  }
  const laundry = [0, 1, 2, 3].map(i => group.getObjectByName(`washer-laundry-${i}`));
  const laundryColors = new Set();
  for (const piece of laundry) {
    assert.ok(piece && piece.isMesh && piece.parent === drum, 'laundry piece must tumble inside drum');
    laundryColors.add(piece.material.color.getHex());
  }
  assert.ok(laundryColors.size >= 3, 'laundry pieces must have distinct colors');
  assert.equal(calls.geometries, 4, 'washer must stay within the 4 shared unit geometries');

  // Verify idle standstill, smooth spin while washing, and smooth coast-down to standstill.
  const idleAngle = drum.rotation.z;
  runtime.update(0.25);
  assert.equal(drum.rotation.z, idleAngle, 'drum must remain still while idle');

  runtime.setInteraction('washer-1', 'toggle', 'washing');
  assert.equal(glass.material.transparent, true);
  assert.ok(glass.material.emissiveIntensity > 0);
  runtime.update(0.2);
  const spinningAngle1 = drum.rotation.z;
  assert.ok(spinningAngle1 > idleAngle, 'drum must rotate when washing');
  runtime.update(0.2);
  const spinningAngle2 = drum.rotation.z;
  assert.ok(spinningAngle2 > spinningAngle1, 'drum must continue rotating smoothly');

  runtime.setInteraction('washer-1', 'toggle', 'idle');
  runtime.update(0.05);
  const coastingAngle = drum.rotation.z;
  assert.ok(coastingAngle > spinningAngle2, 'drum should decelerate smoothly rather than snap-stop');
  for (let i = 0; i < 40; i++) runtime.update(0.05);
  const settledAngle = drum.rotation.z;
  runtime.update(0.25);
  assert.equal(drum.rotation.z, settledAngle, 'drum must settle to complete standstill after coast-down');

  runtime.dispose();
  assert.deepEqual(scene.children, []);
  assert.equal(live.size, 0);
  assert.equal(runtime.getStats().drawCalls, 0);
});
