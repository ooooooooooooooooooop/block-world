import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import streetLife from '../data/street-life.json' with { type: 'json' };
import {
  HOUSING_CATALOG, computeLeaseExpiry, endHousingLease, evaluateLeaseStatus, quoteHousingContract,
} from '../src/housing-catalog.mjs';
import {
  commitVehiclePickup, createGarageShowcase, evictExpiredLeaseVehicles, parkVehicleInGarage,
  reclaimCustodyVehicle, reserveVehiclePickup, rollbackVehiclePickup,
} from '../src/garage-runtime.mjs';

const homeId = 'wuyi-studio';
const startsAt = Date.parse('2024-01-31T18:25:41.123+08:00');
const monthly = quoteHousingContract({ homeId, mode: 'monthly', startsAt });

test('housing lists authored interiors anchored to street-life and quotes all six contracts at 1:1', () => {
  const expected = [
    ['taiping-loft', 'nightly', 188, 200, 1],
    ['taiping-loft', 'monthly', 1850, 1850, 1],
    ['wuyi-studio', 'monthly', 2800, 2800, 2],
    ['wuyi-studio', 'purchase', 680000, 0, 2],
    ['xiangjiang-flat', 'monthly', 6500, 6500, 3],
    ['xiangjiang-flat', 'purchase', 2680000, 0, 3],
  ];
  for (const [id, mode, rate, deposit, slots] of expected) {
    const home = HOUSING_CATALOG[id];
    const { x, z, yaw } = streetLife.spots.find(spot => spot.id === home.anchorId);
    assert.deepEqual(home.anchor, { x, z, yaw });
    assert.equal(home.estimated, true);
    assert.equal(home.interiorSource, 'authored-local');
    assert.equal(home.priceBasis, 'listing-reference');
    assert.equal(Object.hasOwn(home, 'gps'), false);
    const quote = quoteHousingContract({ homeId: id, mode, startsAt });
    assert.equal(quote.unitPrice, rate);
    assert.equal(quote.deposit, deposit);
    assert.equal(quote.total, rate + deposit);
    assert.equal(quote.slotIds.length, slots);
    assert.equal(quote.expiresAt === null, mode === 'purchase');
  }
  const twoNights = quoteHousingContract({ homeId: 'taiping-loft', mode: 'nightly', periods: 2, startsAt });
  assert.equal(twoNights.total, 576);
  assert.equal(quoteHousingContract({ homeId: 'taiping-loft', mode: 'purchase' }), null);
  assert.equal(quoteHousingContract({ homeId, mode: 'purchase', periods: 2 }), null);
  assert.equal(quoteHousingContract({ homeId, mode: 'monthly', startsAt, periods: -1 }), null);
  assert.equal(quoteHousingContract({ homeId, mode: 'monthly', startsAt, periods: Number.MAX_SAFE_INTEGER }), null);
});

test('Shanghai calendar uses local midnight and clamps monthly ends from the original day', () => {
  assert.equal(computeLeaseExpiry(startsAt, 'nightly'), Date.parse('2024-02-01T00:00:00+08:00'));
  assert.equal(computeLeaseExpiry(startsAt, 'nightly', 2), Date.parse('2024-02-02T00:00:00+08:00'));
  assert.equal(monthly.expiresAt, Date.parse('2024-02-29T18:25:41.123+08:00'));
  assert.equal(computeLeaseExpiry(startsAt, 'monthly', 2), Date.parse('2024-03-31T18:25:41.123+08:00'));
  assert.equal(computeLeaseExpiry(Date.parse('2023-01-31T23:00:00+08:00'), 'monthly'),
    Date.parse('2023-02-28T23:00:00+08:00'));
  assert.equal(computeLeaseExpiry(Date.parse('2024-12-31T23:59:58+08:00'), 'monthly'),
    Date.parse('2025-01-31T23:59:58+08:00'));
});

test('lease expiry survives clock rollback, never renews automatically, and refunds a deposit once', () => {
  assert.equal(evaluateLeaseStatus(monthly, startsAt - 1).status, 'pending');
  assert.equal(evaluateLeaseStatus(monthly, monthly.expiresAt - 1).canOccupy, true);
  const expired = evaluateLeaseStatus(monthly, monthly.expiresAt);
  assert.equal(expired.status, 'expired');
  assert.equal(expired.charge, 0);
  const rolled = evaluateLeaseStatus(monthly, startsAt, expired.lastSeenMs);
  assert.deepEqual(rolled, { ...expired, clockRollback: true });
  assert.equal(rolled.canUseGarage, false);

  const refunded = endHousingLease(monthly, startsAt, rolled.lastSeenMs);
  assert.equal(refunded.status, 'ended');
  assert.equal(refunded.refund, 2800);
  assert.equal(refunded.lease.endedAt, expired.lastSeenMs);
  assert.equal(refunded.canOccupy, false);
  assert.equal(endHousingLease(JSON.parse(JSON.stringify(refunded.lease)), startsAt).refund, 0);
  const early = endHousingLease(monthly, startsAt);
  assert.equal(early.refund, 2800);
  assert.equal(early.canUseGarage, false);
});

const hatch = { purchaseId: 'receipt-hatch', vehicleId: 'star-hatch' };
const sedan = { purchaseId: 'receipt-sedan', vehicleId: 'hybrid-sedan' };
const van = { purchaseId: 'receipt-van', vehicleId: 'food-van' };
const fixture = () => ({
  balance: 900, nowMs: startsAt, lastSeenMs: startsAt, housingOwnership: {},
  housingLeases: { [homeId]: monthly }, garageSlots: {}, vehicleLocations: {},
  inventory: Object.fromEntries([hatch, sedan, van].map(({ vehicleId }) => [vehicleId, 1])),
  vehiclePurchaseIds: Object.fromEntries([hatch, sedan, van].map(({ vehicleId, purchaseId }) => [vehicleId, purchaseId])),
});
const park = (state, vehicle, slotId, extra = {}) =>
  parkVehicleInGarage(state, { ...vehicle, homeId, slotId, ...extra });
function accepted(result) {
  assert.equal(result.ok, true, result.code);
  const { garageSlots, vehicleLocations } = result.snapshot;
  assert.equal(new Set(Object.values(garageSlots)).size, Object.keys(garageSlots).length);
  for (const [id, location] of Object.entries(vehicleLocations)) {
    if (location.state === 'stored' || location.state === 'reserved') {
      assert.equal(garageSlots[`${location.homeId}:${location.slotId}`], id);
    } else {
      assert.equal(location.slotId, null);
      assert.equal(Object.values(garageSlots).includes(id), false);
    }
  }
  return result.snapshot;
}

test('parking enforces access, dimensions, purchase receipt, order and global slot uniqueness', () => {
  const initial = fixture();
  assert.equal(park({ ...initial, housingLeases: {} }, hatch, '1').code, 'home-access-required');
  assert.equal(park(initial, hatch, '1', { hasActiveOrder: true }).code, 'active-order');
  assert.equal(park(initial, { ...hatch, purchaseId: 'fake' }, '1').code, 'vehicle-ownership-required');
  assert.equal(park(initial, van, '1').code, 'vehicle-does-not-fit');
  assert.deepEqual(initial.garageSlots, {});
  const secondHome = { housingOwnership: { 'xiangjiang-flat': true } };
  const first = accepted(park({ ...initial, ...secondHome }, hatch, '1'));
  assert.equal(park(first, hatch, '2').code, 'vehicle-unavailable');
  assert.equal(park(first, hatch, '3', { homeId: 'xiangjiang-flat' }).code, 'vehicle-unavailable');
  assert.equal(park(first, sedan, '1').code, 'slot-occupied');
  const corrupted = { ...first, garageSlots: { ...first.garageSlots, 'wuyi-studio:2': hatch.purchaseId } };
  assert.equal(reserveVehiclePickup(corrupted, hatch).code, 'invalid-ledger');
  const second = accepted(park(first, sedan, '2'));
  assert.deepEqual(second.garageSlots, { 'wuyi-studio:1': hatch.purchaseId, 'wuyi-studio:2': sedan.purchaseId });
});

test('pickup holds the bay during preparation, rolls back and replaces the car only after commit', () => {
  const initial = { ...fixture(), housingOwnership: { 'xiangjiang-flat': true } };
  const both = accepted(park(accepted(park(initial, hatch, '1')), sedan, '2'));
  const pending = reserveVehiclePickup(both, hatch);
  const reserved = accepted(pending);
  assert.deepEqual(reserved.garageSlots, both.garageSlots);
  assert.equal(reserved.vehicleLocations[hatch.purchaseId].state, 'reserved');
  assert.equal(reserveVehiclePickup(reserved, sedan).code, 'vehicle-in-use');
  assert.equal(park(reserved, van, '1').ok, false);
  const rollback = accepted(rollbackVehiclePickup(reserved, { ...hatch, reservationId: pending.reservationId }));
  assert.deepEqual(rollback.vehicleLocations, both.vehicleLocations);
  const retry = reserveVehiclePickup(rollback, hatch);
  assert.equal(commitVehiclePickup(retry.snapshot, { ...hatch, reservationId: pending.reservationId }).code,
    'stale-reservation');
  const active = accepted(commitVehiclePickup(retry.snapshot, { ...hatch, reservationId: retry.reservationId }));
  assert.equal(reserveVehiclePickup(active, sedan).code, 'vehicle-in-use');
  const moved = accepted(park(active, hatch, '1', { homeId: 'xiangjiang-flat' }));
  const sedanActive = accepted(commitVehiclePickup(accepted(reserveVehiclePickup(moved, sedan)), sedan));
  const replaced = accepted(park(sedanActive, sedan, '1'));
  assert.deepEqual(replaced.garageSlots, { 'xiangjiang-flat:1': hatch.purchaseId, 'wuyi-studio:1': sedan.purchaseId });
});

test('expiry moves parked and reserved cars into custody and reclaim leaves balance and property intact', () => {
  const both = accepted(park(accepted(park(fixture(), hatch, '1')), sedan, '2'));
  const pending = accepted(reserveVehiclePickup(both, hatch));
  const expired = { ...pending, nowMs: monthly.expiresAt };
  assert.equal(commitVehiclePickup(expired, hatch).code, 'home-access-required');
  const eviction = evictExpiredLeaseVehicles(expired, homeId);
  const custody = accepted(eviction);
  assert.deepEqual(eviction.evicted, [hatch.purchaseId, sedan.purchaseId]);
  assert.deepEqual(custody.garageSlots, {});
  assert.equal(custody.vehicleLocations[sedan.purchaseId].state, 'custody');
  assert.equal(rollbackVehiclePickup(custody, hatch).code, 'pickup-not-reserved');
  assert.deepEqual(evictExpiredLeaseVehicles(custody, homeId).evicted, []);
  const recovered = reclaimCustodyVehicle({ ...custody, nowMs: startsAt }, hatch);
  const active = accepted(recovered);
  assert.equal(recovered.fee, 0);
  assert.equal(active.balance, expired.balance);
  assert.deepEqual(active.housingOwnership, {});
  assert.equal(park(active, hatch, '1').code, 'home-access-required');
  assert.equal(reclaimCustodyVehicle(active, hatch).ok, false);
  assert.equal(reclaimCustodyVehicle(active, sedan).code, 'vehicle-in-use');
});

test('distinct receipts for the same model occupy separate slots under valid ownership', () => {
  const secondHatch = { ...hatch, purchaseId: 'second-hatch' };
  const initial = fixture();
  const valid = {
    ...initial, inventory: { ...initial.inventory, [hatch.vehicleId]: 2 },
    vehiclePurchaseIds: { ...initial.vehiclePurchaseIds, [hatch.vehicleId]: [hatch.purchaseId, secondHatch.purchaseId] },
    housingOwnership: { [homeId]: true }, nowMs: monthly.expiresAt,
  };
  const both = accepted(park(accepted(park(valid, hatch, '1')), secondHatch, '2'));
  assert.deepEqual(both.garageSlots, { 'wuyi-studio:1': hatch.purchaseId, 'wuyi-studio:2': secondHatch.purchaseId });
  assert.equal(evictExpiredLeaseVehicles(both, homeId).code, 'lease-not-expired');
});

test('garage showcase swaps real slot occupants, labels every node and disposes resources exactly once', () => {
  const live = new Set();
  const track = resource => {
    live.add(resource);
    resource.addEventListener('dispose', () => assert.equal(live.delete(resource), true));
    return resource;
  };
  class BoxGeometry extends THREE.BoxGeometry {
    constructor(...args) { super(...args); track(this); }
  }
  class MeshStandardMaterial extends THREE.MeshStandardMaterial {
    constructor(...args) { super(...args); track(this); }
  }
  class PointLight extends THREE.PointLight {
    constructor(...args) { super(...args); assert.fail('showcase allocated a PointLight'); }
  }
  const api = { ...THREE, BoxGeometry, MeshStandardMaterial, PointLight };
  const loadout = { paint: 'blue' };
  const factory = (vehicleId, options) => {
    if (vehicleId === sedan.vehicleId) assert.equal(options.loadout, loadout);
    const root = new THREE.Group();
    const mesh = new THREE.Mesh(track(new THREE.BoxGeometry()), track(new THREE.MeshStandardMaterial()));
    root.add(mesh);
    if (vehicleId === 'urban-suv') {
      const forbiddenLight = new THREE.Group();
      forbiddenLight.isPointLight = true;
      root.add(forbiddenLight);
    }
    return {
      root,
      dispose() { mesh.geometry.dispose(); mesh.material.dispose(); },
    };
  };
  const showcase = createGarageShowcase(api, { homeId, parkedVehicles: [{ slotId: '1', ...hatch }], createVehicleModel: factory });
  const scene = new THREE.Scene();
  scene.add(showcase.root);
  function assertDomains() {
    showcase.root.traverse(node => {
      assert.equal(node.userData.renderDomain, 'mutable-slot');
      assert.ok(!node.isPointLight);
    });
  }
  assertDomains();
  const original = showcase.root.children.at(-1);
  assert.throws(() => showcase.swapDisplayVehicle('2', hatch), /Duplicate garage vehicle/);
  assert.throws(() => showcase.swapDisplayVehicle('1', { purchaseId: 'suv', vehicleId: 'urban-suv' }), /PointLight/);
  assert.equal(original.parent, showcase.root);
  assert.equal(live.size, 5);
  const replacement = showcase.swapDisplayVehicle('1', { ...sedan, loadout });
  assert.equal(original.parent, null);
  assert.equal(replacement.parent, showcase.root);
  assert.equal(live.size, 5);
  assertDomains();
  showcase.swapDisplayVehicle('1', null);
  assert.equal(live.size, 3);
  showcase.dispose();
  showcase.dispose();
  assert.equal(live.size, 0);
  assert.deepEqual(scene.children, []);
  assert.throws(() => createGarageShowcase(api, {
    homeId, parkedVehicles: [{ slotId: '1', ...hatch }, { slotId: '1', ...hatch }], createVehicleModel: factory,
  }), /Duplicate garage slot/);
  assert.equal(live.size, 0);
});

test('the default vehicle factory disposes the actual showcased model geometry and materials', () => {
  const showcase = createGarageShowcase(THREE, { homeId, parkedVehicles: [{ slotId: '1', ...hatch }] });
  const live = new Set();
  showcase.root.traverse(node => {
    assert.equal(node.userData.renderDomain, 'mutable-slot');
    assert.ok(!node.isPointLight);
    if (node.geometry) live.add(node.geometry);
    if (node.material) for (const material of [node.material].flat()) live.add(material);
  });
  assert.ok(live.size > 3);
  for (const resource of live) {
    resource.addEventListener('dispose', () => assert.equal(live.delete(resource), true));
  }
  showcase.dispose();
  showcase.dispose();
  assert.equal(live.size, 0);
});
