import { evaluateLeaseStatus, housingSpec } from './housing-catalog.mjs';
import { resolveUniversalVehicleEntitlement, vehicleSpec } from './vehicle-contract.mjs';
import { createVehicleModel as buildVehicleModel } from './vehicle-models.mjs';

const own = (record, key) => record && Object.hasOwn(record, key) ? record[key] : undefined;
const slotKey = (homeId, slotId) => `${homeId}:${slotId}`;
const findSlot = (homeId, slotId) => housingSpec(homeId)?.slots.find(slot => slot.id === slotId);
const isId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
const holdsSlot = location => location?.state === 'stored' || location?.state === 'reserved';

function fits(vehicleId, slot) {
  const size = vehicleSpec(vehicleId)?.dimensions;
  return size && size.width <= slot.width && size.length <= slot.length && size.height <= slot.height;
}

// Economy adapter fields: housingOwnership[homeId] === true or housingLeases[homeId]
// from a rental quote, plus nowMs and persisted lastSeenMs. Publish one returned
// snapshot in the store transaction, using its normal revision check.
function leaseStatus(state, homeId) {
  const lease = own(state.housingLeases, homeId);
  return evaluateLeaseStatus(lease?.homeId === homeId ? lease : null, state.nowMs, state.lastSeenMs);
}

function hasHomeAccess(state, homeId) {
  return own(state.housingOwnership, homeId) === true || leaseStatus(state, homeId).canUseGarage;
}

function ownsVehicle(state, purchaseId, vehicleId) {
  const receipt = own(state.vehiclePurchaseIds, vehicleId);
  const count = own(state.inventory, vehicleId);
  const matches = Array.isArray(receipt)
    ? receipt.length <= count && receipt.includes(purchaseId)
    : receipt === purchaseId;
  return isId(purchaseId) && matches &&
    resolveUniversalVehicleEntitlement(state, vehicleId).mode === 'owned';
}

function validateLedger(state) {
  if (!state || typeof state !== 'object') return false;
  const { garageSlots = {}, vehicleLocations = {} } = state;
  if (!garageSlots || !vehicleLocations || typeof garageSlots !== 'object' ||
      typeof vehicleLocations !== 'object' || Array.isArray(garageSlots) || Array.isArray(vehicleLocations)) return false;
  const seen = new Set();
  for (const [key, id] of Object.entries(garageSlots)) {
    const location = own(vehicleLocations, id);
    if (seen.has(id) || !holdsSlot(location) || !findSlot(location.homeId, location.slotId) ||
        key !== slotKey(location.homeId, location.slotId)) return false;
    seen.add(id);
  }
  let driving = false;
  for (const [id, location] of Object.entries(vehicleLocations)) {
    if (!isId(id) || !vehicleSpec(location?.vehicleId)) return false;
    if (holdsSlot(location)) {
      if (!seen.has(id)) return false;
      if (location.state === 'stored') continue;
    } else {
      if (location.slotId !== null) return false;
      if (location.state === 'custody' && housingSpec(location.homeId)) continue;
      if (location.state !== 'active' || location.homeId !== null) return false;
    }
    if (driving) return false;
    driving = true;
  }
  return true;
}

const fail = (snapshot, code) => ({ ok: false, code, snapshot });
const succeed = (snapshot, details = {}) => ({ ok: true, code: 'ok', snapshot, ...details });
const isDriving = state => Object.values(state.vehicleLocations ?? {})
  .some(location => location.state === 'active' || location.state === 'reserved');

function locate(state, purchaseId, location, garageSlots = state.garageSlots ?? {}) {
  return {
    ...state, garageSlots,
    vehicleLocations: { ...state.vehicleLocations, [purchaseId]: location },
  };
}

export function parkVehicleInGarage(state, { purchaseId, vehicleId, homeId, slotId, hasActiveOrder } = {}) {
  if (!validateLedger(state)) return fail(state, 'invalid-ledger');
  const slot = findSlot(homeId, slotId);
  if (!slot) return fail(state, 'unknown-slot');
  if (!hasHomeAccess(state, homeId)) return fail(state, 'home-access-required');
  if (hasActiveOrder) return fail(state, 'active-order');
  if (!ownsVehicle(state, purchaseId, vehicleId)) return fail(state, 'vehicle-ownership-required');
  if (!fits(vehicleId, slot)) return fail(state, 'vehicle-does-not-fit');
  const key = slotKey(homeId, slotId);
  if (own(state.garageSlots, key) !== undefined) return fail(state, 'slot-occupied');
  const current = own(state.vehicleLocations, purchaseId);
  if (current && (current.state !== 'active' || current.vehicleId !== vehicleId)) {
    return fail(state, 'vehicle-unavailable');
  }
  if (!current && isDriving(state)) return fail(state, 'vehicle-in-use');
  const observed = leaseStatus(state, homeId);
  const next = locate(state, purchaseId, { state: 'stored', homeId, slotId, vehicleId },
    { ...state.garageSlots, [key]: purchaseId });
  if (observed.lastSeenMs !== null) next.lastSeenMs = observed.lastSeenMs;
  return succeed(next);
}

// A reservation holds its original slot. Pass the returned reservationId back
// from asynchronous preparation so delayed responses cannot finish a newer pickup.
export function reserveVehiclePickup(state, { purchaseId } = {}) {
  if (!validateLedger(state)) return fail(state, 'invalid-ledger');
  const current = own(state.vehicleLocations, purchaseId);
  if (current?.state !== 'stored') return fail(state, 'vehicle-unavailable');
  if (!hasHomeAccess(state, current.homeId)) return fail(state, 'home-access-required');
  if (!ownsVehicle(state, purchaseId, current.vehicleId)) return fail(state, 'vehicle-ownership-required');
  if (isDriving(state)) return fail(state, 'vehicle-in-use');
  const reservationId = (state.garageReservationSequence ?? 0) + 1;
  if (!Number.isSafeInteger(reservationId) || reservationId <= 0) return fail(state, 'invalid-reservation-sequence');
  const next = locate(state, purchaseId, { ...current, state: 'reserved', reservationId });
  next.garageReservationSequence = reservationId;
  const observed = leaseStatus(state, current.homeId);
  if (observed.lastSeenMs !== null) next.lastSeenMs = observed.lastSeenMs;
  return succeed(next, { reservationId });
}

function finishPickup(state, { purchaseId, reservationId } = {}, commit) {
  if (!validateLedger(state)) return fail(state, 'invalid-ledger');
  const current = own(state.vehicleLocations, purchaseId);
  if (current?.state !== 'reserved') return fail(state, 'pickup-not-reserved');
  if (reservationId !== undefined && reservationId !== current.reservationId) return fail(state, 'stale-reservation');
  const { homeId, slotId, vehicleId } = current;
  if (!commit) return succeed(locate(state, purchaseId, { state: 'stored', homeId, slotId, vehicleId }));
  if (!hasHomeAccess(state, homeId)) return fail(state, 'home-access-required');
  if (!ownsVehicle(state, purchaseId, vehicleId)) return fail(state, 'vehicle-ownership-required');
  const garageSlots = { ...state.garageSlots };
  delete garageSlots[slotKey(homeId, slotId)];
  const next = locate(state, purchaseId, { state: 'active', homeId: null, slotId: null, vehicleId }, garageSlots);
  const observed = leaseStatus(state, homeId);
  if (observed.lastSeenMs !== null) next.lastSeenMs = observed.lastSeenMs;
  return succeed(next);
}

export function commitVehiclePickup(state, input) {
  return finishPickup(state, input, true);
}

export function rollbackVehiclePickup(state, input) {
  return finishPickup(state, input, false);
}

export function evictExpiredLeaseVehicles(state, homeId) {
  if (!validateLedger(state)) return fail(state, 'invalid-ledger');
  if (!housingSpec(homeId)) return fail(state, 'unknown-home');
  const status = leaseStatus(state, homeId);
  if (own(state.housingOwnership, homeId) === true || !['ended', 'expired'].includes(status.status)) {
    return fail(state, 'lease-not-expired');
  }
  const garageSlots = { ...state.garageSlots };
  const vehicleLocations = { ...state.vehicleLocations };
  const evicted = [];
  for (const [id, { state: location, homeId: parkedHome, slotId, vehicleId }] of Object.entries(vehicleLocations)) {
    if (parkedHome !== homeId || (location !== 'stored' && location !== 'reserved')) continue;
    delete garageSlots[slotKey(homeId, slotId)];
    vehicleLocations[id] = { state: 'custody', homeId, slotId: null, vehicleId };
    evicted.push(id);
  }
  return succeed({ ...state, garageSlots, vehicleLocations, lastSeenMs: status.lastSeenMs }, { evicted });
}

export function reclaimCustodyVehicle(state, { purchaseId } = {}) {
  if (!validateLedger(state)) return fail(state, 'invalid-ledger');
  const current = own(state.vehicleLocations, purchaseId);
  if (current?.state !== 'custody') return fail(state, 'vehicle-unavailable');
  if (!ownsVehicle(state, purchaseId, current.vehicleId)) return fail(state, 'vehicle-ownership-required');
  if (isDriving(state)) return fail(state, 'vehicle-in-use');
  return succeed(locate(state, purchaseId, {
    state: 'active', homeId: null, slotId: null, vehicleId: current.vehicleId,
  }), { fee: 0 });
}

// The model factory transfers ownership of one fresh, detached handle per call.
// The room owns the returned group. Vehicle roots and all bay markings are local.
export function createGarageShowcase(THREE, { homeId, parkedVehicles = [], createVehicleModel = buildVehicleModel } = {}) {
  const home = housingSpec(homeId);
  if (!home) throw new RangeError('Unknown garage');
  const root = new THREE.Group();
  root.name = `garage-${homeId}`;
  root.userData.renderDomain = 'mutable-slot';
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const baySurface = new THREE.MeshStandardMaterial({ color: 0x303840, roughness: 0.92 });
  const paint = new THREE.MeshStandardMaterial({ color: 0xe8c575, roughness: 0.76 });
  const models = new Map();
  let disposed = false;

  function addBayMesh(slot, material, x, y, z, width, thickness, length) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `bay-${slot.id}`;
    mesh.userData.renderDomain = 'mutable-slot';
    mesh.scale.set(width, thickness, length);
    mesh.position.set(slot.x + x, y, slot.z + z);
    root.add(mesh);
  }

  function swapDisplayVehicle(slotId, vehicle) {
    if (disposed) throw new Error('Garage showcase is disposed');
    const slot = findSlot(homeId, slotId);
    if (!slot) throw new RangeError('Unknown garage slot');
    const previous = models.get(slotId);
    if (vehicle == null) {
      models.delete(slotId);
      previous?.model.root.removeFromParent();
      previous?.model.dispose();
      return null;
    }
    const { purchaseId, vehicleId, loadout } = vehicle;
    if (!isId(purchaseId) || !fits(vehicleId, slot)) throw new RangeError('Invalid garage display vehicle');
    for (const [otherSlot, entry] of models) {
      if (otherSlot !== slotId && entry.purchaseId === purchaseId) throw new RangeError('Duplicate garage vehicle');
    }
    const model = createVehicleModel(vehicleId, { loadout });
    if (model?.root?.parent) throw new Error('Garage model must be detached');
    try {
      model.root.traverse(node => {
        if (node.isPointLight) throw new Error('Garage model allocates a PointLight');
        node.userData.renderDomain = 'mutable-slot';
      });
      model.root.position.set(slot.x, 0.04, slot.z);
      model.root.rotation.y = 0;
      root.add(model.root);
    } catch (error) {
      model?.dispose?.();
      throw error;
    }
    models.set(slotId, { purchaseId, model });
    previous?.model.root.removeFromParent();
    previous?.model.dispose();
    return model.root;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    root.removeFromParent();
    root.clear();
    for (const { model } of models.values()) model.dispose();
    models.clear();
    geometry.dispose();
    baySurface.dispose();
    paint.dispose();
  }

  try {
    for (const slot of home.slots) {
      addBayMesh(slot, baySurface, 0, 0.02, 0, slot.width, 0.04, slot.length);
      for (const side of [-1, 1]) {
        addBayMesh(slot, paint, side * (slot.width / 2 - 0.05), 0.041, 0, 0.08, 0.002, slot.length);
      }
      addBayMesh(slot, paint, 0, 0.041, slot.length / 2 - 0.1, slot.width, 0.002, 0.08);
    }
    for (const vehicle of parkedVehicles) {
      if (models.has(vehicle.slotId)) throw new RangeError('Duplicate garage slot');
      swapDisplayVehicle(vehicle.slotId, vehicle);
    }
  } catch (error) {
    dispose();
    throw error;
  }
  return Object.freeze({ root, swapDisplayVehicle, dispose });
}
