import {
  ACTIVITIES, CURRENCY, DEFAULT_FISHING_LOADOUT, FISHING_BAITS, FISHING_RODS, FISHING_ROD_RENTAL_SKU, PRODUCTS,
  quoteProduct, quoteSharedRideFee, quoteVehicleRental, SCOOTER_RENTAL_SKU, SCOOTER_SKU, SHARED_MOBILITY_RATES,
} from './economy-catalog.mjs';
import {
  DELIVERY_ACTIVITY_ID, deriveDeliverySettlementId, normalizeDeliveryRun,
  validateAdvanceDeliveryInput, validateCancelDeliveryInput,
  validateCompleteDeliveryInput, validateEquipVehiclePartInput,
} from './delivery-contract.mjs';
import { canCarryDelivery, quoteDeliveryRoute, resolveDeliverySettlementReward } from './delivery-routes.mjs';
import { normalizeDeliveryOrder, validateDeliveryOrderInput } from './delivery.mjs';
import { STARTER_PHONE_ID } from './phone-catalog.mjs';
import { FISH_SALE_ACTIVITY_ID, FISH_SALE_PREFIX, quoteCatch, quoteFishMarketV2, quoteFishSale } from './fish-market.mjs';
import { FISHING_CATCH_POOL_V2 } from './fishing-catalog.mjs';
import { advanceNightMarketPickup, quoteNightMarketOrder, recordNightMarketPickup } from './night-market.mjs';
import { quoteMilkTeaOrder } from './changsha-milktea.mjs';
import { quoteNoodleBowl, readNoodleReceipt } from './noodle-shop.mjs';
import { t } from './i18n.mjs';
import { evaluateLeaseStatus, endHousingLease, housingSpec, quoteHousingContract } from './housing-catalog.mjs';
import { commitVehiclePickup, evictExpiredLeaseVehicles, parkVehicleInGarage, reclaimCustodyVehicle,
  reserveVehiclePickup, rollbackVehiclePickup } from './garage-runtime.mjs';
import { TAXI_TIERS } from './taxi-service.mjs';
import {
  DEFAULT_VEHICLE_LOADOUT, normalizeVehicleLoadout, resolveVehicleEntitlement, SCOOTER_PERFORMANCE_PARTS,
  VEHICLE_PART_SLOTS,
} from './scooter-contract.mjs';
import {
  normalizeLedgerEntry, quoteVehicleTradeIn, resolveUniversalVehicleEntitlement, vehicleSpec,
} from './vehicle-contract.mjs';

export const ECONOMY_CODES = Object.freeze({
  OK: 'ok',
  INVALID_STATE: 'invalid_state',
  INVALID_ID: 'invalid_id',
  UNKNOWN_ACTIVITY: 'unknown_activity',
  INVALID_OUTCOME: 'invalid_outcome',
  DUPLICATE_SETTLEMENT: 'duplicate_settlement',
  DUPLICATE_OPERATION: 'duplicate_operation',
  UNKNOWN_SKU: 'unknown_sku',
  INVALID_QUANTITY: 'invalid_quantity',
  AMOUNT_OVERFLOW: 'amount_overflow',
  INSUFFICIENT_FUNDS: 'insufficient_funds',
  INSUFFICIENT_STOCK: 'insufficient_stock',
  ALREADY_OWNED: 'already_owned',
  QUOTE_CHANGED: 'quote_changed',
  VEHICLE_REQUIRED: 'vehicle_required',
  INVALID_VEHICLE_INPUT: 'invalid_vehicle_input',
  VEHICLE_RENTAL_ACTIVE: 'vehicle_rental_active',
  VEHICLE_PAYMENT_UNVERIFIED: 'vehicle_payment_unverified',
  MOUNT_FAILED: 'mount_failed',
  RIDE_ACTIVE: 'ride_active',
  NO_ACTIVE_RIDE: 'no_active_ride',
  INVALID_DELIVERY_INPUT: 'invalid_delivery_input',
  DELIVERY_ACTIVE: 'delivery_active',
  DELIVERY_VEHICLE_CAPACITY: 'delivery_vehicle_capacity',
  UNKNOWN_DELIVERY_ROUTE: 'unknown_delivery_route',
  NO_ACTIVE_DELIVERY: 'no_active_delivery',
  DELIVERY_VERSION_CHANGED: 'delivery_version_changed',
  INVALID_CHECKPOINT: 'invalid_checkpoint',
  INVALID_RIDE_EVIDENCE: 'invalid_ride_evidence',
  DELIVERY_INCOMPLETE: 'delivery_incomplete',
  INVALID_DELIVERY_ENDPOINT: 'invalid_delivery_endpoint',
  NOT_USABLE: 'not_usable',
  NOT_EQUIPPABLE: 'not_equippable',
  ALREADY_EQUIPPED: 'already_equipped',
  INVALID_TARGET: 'invalid_target',
  NOT_GIFTABLE: 'not_giftable',
  DUPLICATE_CAST: 'duplicate_cast',
  UNKNOWN_CAST: 'unknown_cast',
  INVALID_CATCH: 'invalid_catch',
  CATCH_NOT_IN_BASKET: 'catch_not_in_basket',
  CATCH_ALREADY_RESOLVED: 'catch_already_resolved',
  DB_UNAVAILABLE: 'db_unavailable',
  TRANSACTION_ABORTED: 'transaction_aborted',
  STORE_CLOSED: 'store_closed',
});

const C = ECONOMY_CODES;
const SCHEMA_VERSION = 2;
const LEDGER_LIMIT = 200;
const SINGLE_RENT_MS = 60 * 60 * 1000;
const DAY_RENT_MS = 24 * SINGLE_RENT_MS;
const EQUIPPABLE_VEHICLE_SLOTS = [...VEHICLE_PART_SLOTS, ...Object.keys(SCOOTER_PERFORMANCE_PARTS)];

function vehicleDefaults() {
  return {
    vehicleLoadout: { ...DEFAULT_VEHICLE_LOADOUT }, vehicleRental: null,
    vehicleRide: null, delivery: normalizeDeliveryRun(null),
  };
}

function assetDefaults() {
  return {
    schemaVersion: SCHEMA_VERSION,
    driver: { activeOrder: null, reputation: 0, historyReceiptIds: [] },
    homes: {},
    garageSlots: {},
    vehicleLocations: {},
    receipts: { operations: {}, business: {} },
  };
}

export function createEconomyState() {
  return {
    namespace: 'personal',
    currency: CURRENCY.id,
    balance: 0,
    inventory: {},
    equipment: {},
    orders: {},
    settlements: {},
    operations: {},
    ledger: [],
    fishBasket: {},
    fishReceipts: {},
    fishingLoadout: { ...DEFAULT_FISHING_LOADOUT },
    ...vehicleDefaults(),
    ...assetDefaults(),
  };
}

export function economyResult(code, snapshot = null, effects = []) {
  return { ok: code === C.OK, code, snapshot, effects };
}

function isId(value) {
  return typeof value === 'string' && value.length > 0 && value.trim() === value;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isEpochMs(value) {
  return Number.isSafeInteger(value) && value >= 0 && value <= 8_640_000_000_000_000;
}

function normalizeRental(rental) {
  const model = vehicleSpec(rental?.kind);
  if (!model?.price) return null;
  const { mode, expiresAt, remainingUses } = rental;
  if (model.id === SCOOTER_SKU && mode === undefined && remainingUses === 1 &&
      (expiresAt === undefined || isEpochMs(expiresAt))) return rental;
  if (!isEpochMs(expiresAt)) return null;
  return mode === 'test-drive' || mode === 'day-rent' ||
    (mode === 'single-rent' && remainingUses === 1) ? rental : null;
}

function activeRental(state, nowMs) {
  const rental = state.vehicleRental;
  return rental && (rental.expiresAt === undefined || nowMs < rental.expiresAt) ? rental : null;
}

function isState(state) {
  return state?.currency === CURRENCY.id &&
    Number.isSafeInteger(state.balance) && state.balance >= 0 &&
    [state.inventory, state.equipment, state.orders, state.settlements, state.operations].every(isRecord);
}

function normalizeState(state) {
  if (!isState(state)) return null;
  if (state.schemaVersion !== undefined && state.schemaVersion !== 1 &&
      state.schemaVersion !== SCHEMA_VERSION) return null;
  const { driver, homes, garageSlots, vehicleLocations, receipts } = state;
  if ([driver, homes, garageSlots, vehicleLocations, receipts, receipts?.operations, receipts?.business]
    .some(value => value !== undefined && !isRecord(value))) return null;
  const assets = assetDefaults();
  const { fishBasket, fishReceipts, fishingLoadout } = state;
  if ([fishBasket, fishReceipts, fishingLoadout].some(value => value !== undefined && !isRecord(value))) {
    return null;
  }
  if (fishingLoadout && (!Object.hasOwn(FISHING_RODS, fishingLoadout.rodSku)
    || !Object.hasOwn(FISHING_BAITS, fishingLoadout.baitSku))) return null;
  const { sharedRide, nightMarketRushCents } = state;
  if (nightMarketRushCents !== undefined &&
      (!Number.isSafeInteger(nightMarketRushCents) || nightMarketRushCents < 0)) return null;
  if (sharedRide != null && (!isRecord(sharedRide) || !isId(sharedRide.rideId) ||
      quoteSharedRideFee(sharedRide.kind, 0) === null || !isEpochMs(sharedRide.startedAt) ||
      !Object.hasOwn(state.operations, sharedRide.rideId) ||
      state.operations[sharedRide.rideId] !== 'start-shared-ride')) return null;
  const { vehicleLoadout, vehicleRental, vehicleRide, delivery } = state;
  return {
    ...assets,
    ...state,
    schemaVersion: SCHEMA_VERSION,
    driver: { ...assets.driver, ...driver },
    receipts: { ...assets.receipts, ...receipts },
    fishBasket: fishBasket ?? {},
    fishReceipts: fishReceipts ?? {},
    fishingLoadout: fishingLoadout ?? { ...DEFAULT_FISHING_LOADOUT },
    vehicleLoadout: normalizeVehicleLoadout(vehicleLoadout),
    vehicleRental: normalizeRental(vehicleRental),
    vehicleRide: vehicleSpec(vehicleRide?.kind)?.price > 0 && vehicleRide.source === 'rental' &&
      isId(vehicleRide.operationId) && Object.hasOwn(state.operations, vehicleRide.operationId) &&
      state.operations[vehicleRide.operationId] === 'begin-vehicle-ride' ? vehicleRide : null,
    delivery: normalizeDeliveryOrder(delivery),
    ledger: Array.isArray(state.ledger)
      ? state.ledger.slice(-LEDGER_LIMIT).map(normalizeLedgerEntry).filter(Boolean) : [],
  };
}

function countOwnKeys(record) {
  let count = 0;
  for (const key in record) {
    if (Object.hasOwn(record, key)) count++;
  }
  return count;
}

function recordMovement(state, kind, amount, label, meta, at = Date.now()) {
  // Operation and settlement receipts are append-only, even after the ledger rolls over.
  const sequence = countOwnKeys(state.operations) + countOwnKeys(state.settlements);
  const entry = normalizeLedgerEntry({
    id: `ledger:${sequence}`, at, kind, amount, balanceAfter: state.balance, label, meta,
  });
  if (!entry) throw new Error('Invalid economy ledger movement');
  return { ...state, ledger: [...state.ledger.slice(1 - LEDGER_LIMIT), entry] };
}

function canonicalIntent(value) {
  return JSON.stringify(value, (_key, item) =>
    isRecord(item) ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
}

function cityLifeMovement(state, { operationId, kind, quote, intent, direction, businessId }) {
  state = normalizeState(state);
  if (!state) return economyResult(C.INVALID_STATE);
  if (!isId(operationId) || !isId(kind) || typeof quote !== 'function') return economyResult(C.INVALID_ID);
  const { operations, business } = state.receipts;
  const recorded = Object.hasOwn(state.operations, operationId);
  const previous = Object.hasOwn(operations, operationId) ? operations[operationId] : null;
  if ((recorded && state.operations[operationId] !== kind) ||
      (previous && (previous.kind !== kind || Math.sign(previous.entry?.amount) !== direction))) {
    return economyResult(C.DUPLICATE_OPERATION);
  }

  let fingerprint = intent === undefined ? undefined : canonicalIntent(intent);
  let order;
  if (fingerprint === undefined) {
    order = quote(state);
    if (!order.ok) {
      // Older callers can only supply a quote. Balance and location failures
      // prevent comparison with the original quote, but can replay its receipt.
      const stateChanged = order.code === C.INSUFFICIENT_FUNDS ||
        order.code === 'INSUFFICIENT_FUNDS' || order.code === 'OUT_OF_SHOP_RANGE';
      if (previous && stateChanged) {
        return { ...economyResult(C.OK, state), receipt: previous.entry, replayed: true };
      }
      return economyResult(recorded ? C.DUPLICATE_OPERATION : order.code);
    }
    const { amount, meta, appearance, effects } = order;
    fingerprint = canonicalIntent({ amount, meta, appearance, effects });
  }
  if (previous) {
    return previous.fingerprint === fingerprint
      ? { ...economyResult(C.OK, state), receipt: previous.entry, replayed: true }
      : economyResult(C.DUPLICATE_OPERATION);
  }
  if (recorded) {
    // Legacy taxi bills may still be pending in localStorage after a successful
    // debit. Only replay a legacy bill whose surviving row proves the same fare.
    const entry = kind === 'taxi-fare' && state.ledger.find(row =>
      row.kind === kind && row.meta.operationId === operationId);
    return entry && entry.amount === -order?.amount &&
      canonicalIntent(entry.meta) === canonicalIntent({ ...order.meta, operationId })
      ? { ...economyResult(C.OK, state), receipt: entry, replayed: true }
      : economyResult(C.DUPLICATE_OPERATION);
  }

  order ??= quote(state);
  if (!order.ok) return economyResult(order.code);
  if (!Number.isSafeInteger(order.amount) || order.amount <= 0) return economyResult(C.INVALID_ID);
  const businessKey = isId(businessId ?? order.meta?.settlementId)
    ? JSON.stringify([kind, businessId ?? order.meta.settlementId]) : null;
  if (businessKey && (Object.hasOwn(business, businessKey) ||
      state.operations[businessId ?? order.meta.settlementId] === kind ||
      state.ledger.some(entry => entry.kind === kind && entry.meta.settlementId === order.meta?.settlementId &&
        isId(order.meta?.settlementId)))) return economyResult(C.DUPLICATE_OPERATION);

  const movement = direction * order.amount;
  const balance = state.balance + movement;
  if (balance < 0) return economyResult(C.INSUFFICIENT_FUNDS);
  if (!Number.isSafeInteger(balance)) return economyResult(C.AMOUNT_OVERFLOW);
  const snapshot = recordMovement({
    ...state, balance, operations: { ...state.operations, [operationId]: kind },
  }, kind, movement, order.label, { ...order.meta, operationId });
  const entry = snapshot.ledger.at(-1);
  snapshot.receipts = {
    ...state.receipts,
    operations: { ...operations, [operationId]: { kind, fingerprint, entry } },
    business: businessKey ? { ...business, [businessKey]: operationId } : business,
  };
  const effects = order.appearance ? [{ type: 'appearance-purchased', appearance: order.appearance }] : order.effects;
  return { ...economyResult(C.OK, snapshot, effects), receipt: entry };
}

export function debitCityLife(state, input) {
  if (!input || ['milk-tea', 'noodles', 'night-market', 'noodle-shift'].includes(input.kind)) return economyResult(C.INVALID_ID);
  return cityLifeMovement(state, { ...input, direction: -1, businessId: undefined });
}

export function debitFoodOrder(state, { operationId, order, playerPosition, kind }) {
  if (!['milk-tea', 'noodles', 'night-market'].includes(kind)) return economyResult(C.INVALID_ID);
  if (kind === 'night-market') {
    const { itemId, portionId, spiceId, flavorId, extras, hour, stallId, spotId, anchorId } = order ?? {};
    const resolvedStallId = stallId !== undefined ? stallId : anchorId;
    const intent = {
      itemId: itemId ?? null, portionId: portionId ?? null,
      spiceId: spiceId ?? null, flavorId: flavorId ?? null, extras: extras === undefined ? [] : extras,
      ...(resolvedStallId !== undefined ? { stallId: resolvedStallId } : {}),
      ...(spotId !== undefined ? { spotId } : {}),
    };
    let pickup;
    const result = cityLifeMovement(state, { operationId, kind, intent, direction: -1, quote: current => {
      const quote = quoteNightMarketOrder({ ...intent, hour, playerPos: playerPosition?.() });
      if (!quote.ok) return quote;
      pickup = recordNightMarketPickup(current, quote, operationId);
      if (!pickup.ok) return pickup;
      return { ok: true, amount: quote.amount, label: quote.mealLabel,
        meta: { shopId: quote.stallId, ticketId: pickup.ticket.id } };
    } });
    if (!result.ok) return result;
    const snapshot = result.replayed ? result.snapshot
      : { ...result.snapshot, nightMarketTickets: pickup.snapshot.nightMarketTickets };
    return { ...result, snapshot, ticket: snapshot.nightMarketTickets?.[`night-market:${operationId}`] };
  }
  const { pricingContext, ...intent } = order ?? {};
  const quoteOrder = kind === 'milk-tea' ? quoteMilkTeaOrder : quoteNoodleBowl;
  return cityLifeMovement(state, { operationId, kind, intent, direction: -1, quote: () => {
    const quote = quoteOrder({ ...intent, pricingContext: { playerPos: playerPosition() } });
    return quote.ok ? { ...quote, label: quote.label(t), meta: { shopId: quote.shopId },
      effects: [{ type: 'prepared-food', kind, ...quote.effect }] } : quote;
  } });
}

export function updateNightMarketPickup(state, { operationId, action, playerPosition, handsFull, stallId, spotId, anchorId }) {
  state = normalizeState(state);
  if (!state) return economyResult(C.INVALID_STATE);
  const resolvedStallId = stallId !== undefined ? stallId : anchorId;
  const next = advanceNightMarketPickup(state, {
    operationId,
    action,
    playerPos: playerPosition?.(),
    ...(resolvedStallId !== undefined ? { stallId: resolvedStallId } : {}),
    ...(spotId !== undefined ? { spotId } : {}),
  });
  if (!next.ok) return economyResult(next.code);
  if (!next.replayed && action === 'pickup' && handsFull?.()) return economyResult('HANDS_FULL');
  return { ...economyResult(C.OK, next.snapshot, next.effect ? [{ type: 'night-market-food', ...next.effect }] : []),
    ticket: next.ticket, replayed: next.replayed };
}

export function creditWholeYuanBonus(state, input) {
  state = normalizeState(state);
  if (!state) return economyResult(C.INVALID_STATE);
  if (!isRecord(input)) return economyResult(C.INVALID_ID, state);
  const { operationId, amountYuan, reason, meta, now } = input;
  if (!isId(operationId)) return economyResult(C.INVALID_ID, state);
  if (!Number.isSafeInteger(amountYuan) || amountYuan <= 0) return economyResult(C.INVALID_OUTCOME, state);
  const at = now === undefined ? Date.now() : now;
  if (!isEpochMs(at)) return economyResult(C.INVALID_OUTCOME, state);
  if (meta !== undefined && !isRecord(meta)) return economyResult(C.INVALID_OUTCOME, state);

  const opKey = `night-market-bonus:${operationId}`;
  if (Object.hasOwn(state.operations, opKey)) {
    if (state.operations[opKey] !== 'night-market-bonus') {
      return economyResult(C.DUPLICATE_OPERATION, state);
    }
    const previousReceipt = Object.hasOwn(state.receipts.operations, opKey)
      ? state.receipts.operations[opKey]?.entry ?? null
      : null;
    return {
      ...economyResult(C.OK, state, []),
      replayed: true,
      creditedYuan: 0,
      ...(previousReceipt ? { receipt: previousReceipt } : {}),
    };
  }

  const balance = state.balance + amountYuan;
  if (!Number.isSafeInteger(balance)) return economyResult(C.AMOUNT_OVERFLOW, state);

  const label = typeof reason === 'string' && reason.trim().length > 0 ? reason.trim() : '夜市爆单加奖';
  const movementMeta = { ...(meta ?? {}), operationId, bonusOperationKey: opKey };
  let snapshot;
  try {
    snapshot = recordMovement({
      ...state,
      balance,
      operations: { ...state.operations, [opKey]: 'night-market-bonus' },
    }, 'night-market-bonus', amountYuan, label, movementMeta, at);
  } catch {
    return economyResult(C.INVALID_OUTCOME, state);
  }
  const entry = snapshot.ledger.at(-1);
  snapshot.receipts = {
    ...state.receipts,
    operations: {
      ...state.receipts.operations,
      [opKey]: { kind: 'night-market-bonus', entry },
    },
  };
  return {
    ...economyResult(C.OK, snapshot, []),
    replayed: false,
    creditedYuan: amountYuan,
    receipt: entry,
  };
}

export function creditNoodleShift(state, input, actorId) {
  const receipt = readNoodleReceipt(input);
  if (!receipt || receipt.actorId !== actorId) return economyResult(C.INVALID_OUTCOME);
  return cityLifeMovement(state, {
    operationId: receipt.eventId, kind: receipt.kind, intent: receipt, direction: 1,
    quote: () => ({ ok: true, amount: receipt.amount, label: t('米粉铺工钱'), meta: {
      eventId: receipt.eventId, receiptId: receipt.id, cityId: receipt.cityId, shopId: receipt.shopId,
      actorId: receipt.actorId, provenance: receipt.provenance,
    } }),
  });
}

export function readEconomyState(state, { includeLedger = false } = {}) {
  const snapshot = normalizeState(state);
  // Reading a pre-ledger core snapshot keeps its legacy enumerable shape.
  if (snapshot && !includeLedger && !Object.hasOwn(state, 'ledger')) {
    Object.defineProperty(snapshot, 'ledger', { enumerable: false });
    if (state.schemaVersion === undefined) {
      for (const field of Object.keys(assetDefaults())) {
        if (!Object.hasOwn(state, field)) Object.defineProperty(snapshot, field, { enumerable: false });
      }
    }
  }
  return snapshot ? economyResult(C.OK, snapshot) : economyResult(C.INVALID_STATE);
}

export function settleDriverOrder(state, input, expectedActorId) {
  state = normalizeState(state);
  if (!state) return economyResult(C.INVALID_STATE);
  const { actorId, provenance, ledgerScope, settlementKey, orderId, fareYuan, rating, ratingReasons, tier,
    rawDistanceM, billableDistanceM } = input ?? {};
  if ((actorId !== undefined || expectedActorId !== undefined) &&
      (!isId(actorId) || actorId !== expectedActorId)) return economyResult(C.INVALID_OUTCOME);
  if (typeof orderId !== 'string' ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,119}$/.test(orderId) || settlementKey !== `driver:${orderId}` ||
      !Number.isSafeInteger(fareYuan) || fareYuan <= 0 || !Object.hasOwn(TAXI_TIERS, tier) ||
      !Number.isInteger(rating) || rating < 1 || rating > 5 ||
      !Array.isArray(ratingReasons) || ratingReasons.length > 3 ||
      !ratingReasons.every(reason => typeof reason === 'string' && reason.length <= 80) ||
      !Number.isFinite(rawDistanceM) || !Number.isFinite(billableDistanceM) ||
      billableDistanceM <= 0 || rawDistanceM < billableDistanceM) return economyResult(C.INVALID_OUTCOME);
  const business = state.receipts.business;
  const previous = Object.hasOwn(business, settlementKey) && business[settlementKey];
  if (previous) return previous.actorId === undefined || previous.actorId === actorId
    ? { ...economyResult(C.OK, state), receipt: previous, replayed: true }
    : economyResult(C.INVALID_OUTCOME);
  if (Object.hasOwn(state.operations, settlementKey)) return economyResult(C.DUPLICATE_OPERATION);
  const balance = state.balance + fareYuan;
  if (!Number.isSafeInteger(balance)) return economyResult(C.AMOUNT_OVERFLOW);
  const source = typeof provenance === 'string' ? provenance : typeof ledgerScope === 'string' ? ledgerScope : undefined;
  const receipt = { settlementKey, orderId, fareYuan, rating, ratingReasons: [...ratingReasons],
    tier, rawDistanceM, billableDistanceM,
    ...(actorId !== undefined && { actorId }),
    ...(typeof ledgerScope === 'string' && { ledgerScope }),
    ...(typeof provenance === 'string' && { provenance }) };
  const history = state.driver.historyReceiptIds;
  const snapshot = recordMovement({
    ...state, balance,
    operations: { ...state.operations, [settlementKey]: 'driver-order' },
    receipts: { ...state.receipts, business: { ...business, [settlementKey]: receipt } },
    driver: { ...state.driver, activeOrder: null, historyReceiptIds: [...history, settlementKey],
      reputation: (state.driver.reputation * history.length + rating) / (history.length + 1) },
  }, 'driver-order', fareYuan, '车费毛收入', {
    settlementId: settlementKey, ...(source !== undefined && { provenance: source }),
  });
  return { ...economyResult(C.OK, snapshot), receipt };
}

function garageState(state, nowMs) {
  return {
    ...state, nowMs,
    housingOwnership: Object.fromEntries(Object.entries(state.homes).map(([id, home]) => [id, home.owned === true])),
    housingLeases: Object.fromEntries(Object.entries(state.homes).map(([id, home]) => [id, home.lease])),
  };
}

function garageFields(state, snapshot) {
  return { ...state, garageSlots: snapshot.garageSlots, vehicleLocations: snapshot.vehicleLocations,
    garageReservationSequence: snapshot.garageReservationSequence ?? 0, lastSeenMs: snapshot.lastSeenMs };
}

export function refreshHousingLeases(state, nowMs = Date.now()) {
  state = normalizeState(state);
  if (!state || !isEpochMs(nowMs)) return economyResult(C.INVALID_STATE);
  const lastSeenMs = Math.max(nowMs, state.lastSeenMs ?? 0);
  let next = state;
  for (const [id, home] of Object.entries(state.homes)) {
    const { status } = evaluateLeaseStatus(home.lease, nowMs, lastSeenMs);
    if (home.owned || !['ended', 'expired'].includes(status)) continue;
    if (Object.values(next.vehicleLocations).some(location => location.homeId === id &&
      ['stored', 'reserved'].includes(location.state))) {
      const eviction = evictExpiredLeaseVehicles(garageState(next, nowMs), id);
      if (!eviction.ok) return economyResult(eviction.code);
      next = garageFields(next, eviction.snapshot);
    }
    if (next.homeSpawnId === id) next = { ...next, homeSpawnId: null };
  }
  return { ...economyResult(C.OK, { ...next, lastSeenMs }),
    replayed: next === state && (lastSeenMs === state.lastSeenMs || !Object.keys(state.homes).length) };
}

export function signHousingContract(state, { homeId, mode, periods = 1, operationId, nowMs = Date.now() } = {}) {
  const refreshed = refreshHousingLeases(state, nowMs);
  if (!refreshed.ok) return refreshed;
  state = refreshed.snapshot;
  if (!isId(operationId)) return economyResult(C.INVALID_ID);
  const home = housingSpec(homeId);
  const quote = quoteHousingContract({ homeId, mode, periods, startsAt: state.lastSeenMs });
  if (!quote) return economyResult(C.INVALID_ID);
  const current = state.homes[homeId];
  const result = cityLifeMovement(state, {
    operationId, kind: mode === 'purchase' ? 'home-purchase' : 'home-lease',
    intent: { homeId, mode, periods }, direction: -1,
    quote: () => {
      if (current?.owned || evaluateLeaseStatus(current?.lease, nowMs, state.lastSeenMs).canOccupy) {
        return economyResult(C.ALREADY_OWNED);
      }
      if (current?.lease && !current.lease.depositRefunded) return economyResult('housing-deposit-pending');
      return { ok: true, amount: quote.total, label: home.name, meta: { homeId } };
    },
  });
  if (!result.ok || result.replayed) return result;
  return { ...result, snapshot: { ...result.snapshot, homes: {
    ...state.homes, [homeId]: mode === 'purchase' ? { owned: true } : { lease: { ...quote, operationId } },
  } } };
}

export function endHomeLease(state, { homeId, nowMs = Date.now() } = {}) {
  const refreshed = refreshHousingLeases(state, nowMs);
  if (!refreshed.ok) return refreshed;
  state = refreshed.snapshot;
  const home = housingSpec(homeId);
  const lease = home && state.homes[homeId]?.lease;
  if (!lease) return economyResult('home-access-required');
  if (lease.depositRefunded) return { ...economyResult(C.OK, state), replayed: refreshed.replayed, refund: 0 };
  const ended = endHousingLease(lease, nowMs, state.lastSeenMs);
  if (ended.status !== 'ended') return economyResult('home-access-required');
  const refundKey = `home-refund:${homeId}:${lease.operationId ?? lease.startsAt}`;
  const credit = cityLifeMovement(state, {
    operationId: refundKey, kind: 'home-refund', direction: 1,
    intent: { homeId, leaseId: lease.operationId ?? lease.startsAt },
    quote: () => ({ ok: true, amount: ended.refund, label: home.name, meta: { homeId } }),
  });
  if (!credit.ok) return credit;
  const snapshot = { ...credit.snapshot, homes: { ...state.homes, [homeId]: { lease: ended.lease } } };
  const released = refreshHousingLeases(snapshot, nowMs);
  return released.ok ? { ...economyResult(C.OK, released.snapshot), refund: credit.replayed ? 0 : ended.refund } : released;
}

export function setHomeSpawn(state, { homeId = null, nowMs = Date.now() } = {}) {
  const refreshed = refreshHousingLeases(state, nowMs);
  if (!refreshed.ok) return refreshed;
  state = refreshed.snapshot;
  const home = housingSpec(homeId) && state.homes[homeId];
  if (homeId !== null && !home?.owned && !evaluateLeaseStatus(home?.lease, nowMs, state.lastSeenMs).canOccupy) {
    return economyResult('home-access-required');
  }
  return economyResult(C.OK, { ...state, homeSpawnId: homeId });
}

export function updatePrivateGarage(state, action, input = {}) {
  const refreshed = refreshHousingLeases(state, input.nowMs);
  if (!refreshed.ok) return refreshed;
  state = refreshed.snapshot;
  const operations = { park: parkVehicleInGarage, reserve: reserveVehiclePickup, commit: commitVehiclePickup,
    rollback: rollbackVehiclePickup, reclaim: reclaimCustodyVehicle };
  if (action === 'release') {
    const current = Object.hasOwn(state.vehicleLocations, input.purchaseId) && state.vehicleLocations[input.purchaseId];
    if (current?.state !== 'active') return economyResult('vehicle-unavailable');
    const vehicleLocations = { ...state.vehicleLocations };
    delete vehicleLocations[input.purchaseId];
    return economyResult(C.OK, { ...state, vehicleLocations });
  }
  if (!Object.hasOwn(operations, action)) return economyResult(C.INVALID_ID);
  if (['commit', 'rollback'].includes(action) &&
      (!Number.isSafeInteger(input.reservationId) || input.reservationId < 1)) return economyResult('stale-reservation');
  const result = operations[action](garageState(state, state.lastSeenMs), input);
  if (!result.ok) return economyResult(result.code);
  return { ...result, ...economyResult(C.OK, garageFields(state, result.snapshot)) };
}

export function settle(state, input) {
  const { activityId, settlementId, outcome } = input ?? {};
  state = normalizeState(state);
  if (!state) return economyResult(C.INVALID_STATE);
  if (!isId(activityId) || !isId(settlementId)) return economyResult(C.INVALID_ID, state);
  if (activityId === DELIVERY_ACTIVITY_ID || settlementId.startsWith(FISH_SALE_PREFIX) ||
    !Object.hasOwn(ACTIVITIES, activityId)) {
    return economyResult(C.UNKNOWN_ACTIVITY, state);
  }
  const key = JSON.stringify([activityId, settlementId]);
  if (Object.hasOwn(state.settlements, key)) return economyResult(C.DUPLICATE_SETTLEMENT, state);
  const { rewards } = ACTIVITIES[activityId];
  if (typeof outcome !== 'string' || !Object.hasOwn(rewards, outcome)) {
    return economyResult(C.INVALID_OUTCOME, state);
  }
  const amount = rewards[outcome];
  const balance = state.balance + amount;
  if (!Number.isSafeInteger(balance)) return economyResult(C.AMOUNT_OVERFLOW, state);
  const receipt = { activityId, settlementId, outcome, amount };
  const next = {
    ...state,
    balance,
    settlements: { ...state.settlements, [key]: receipt },
  };
  return economyResult(C.OK, recordMovement(next, 'activity', amount, ACTIVITIES[activityId].name, receipt),
    [{ type: 'reward-settled', ...receipt }]);
}

function checkOperation(state, operationId, sku) {
  if (!state) return economyResult(C.INVALID_STATE);
  if (!isId(operationId)) return economyResult(C.INVALID_ID, state);
  if (Object.hasOwn(state.operations, operationId)) return economyResult(C.DUPLICATE_OPERATION, state);
  if (typeof sku !== 'string' || !Object.hasOwn(PRODUCTS, sku)) return economyResult(C.UNKNOWN_SKU, state);
  const stock = state.inventory[sku] ?? 0;
  if (!Number.isSafeInteger(stock) || stock < 0) return economyResult(C.INVALID_STATE);
  return null;
}

// The store or host supplies pricing context separately from the order intent.
export function purchase(state, input, pricingContext) {
  const { operationId, sku, quantity = 1, expectedUnitPrice } = input ?? {};
  state = normalizeState(state);
  const rejection = checkOperation(state, operationId, sku);
  if (rejection) return rejection;
  if (!Number.isSafeInteger(quantity) || quantity <= 0) return economyResult(C.INVALID_QUANTITY, state);

  const product = PRODUCTS[sku];
  const stock = state.inventory[sku] ?? 0;
  const ownsScooter = resolveVehicleEntitlement(state, SCOOTER_SKU).source === 'owned';
  if (product.kind === 'vehicle-part' && !ownsScooter) return economyResult(C.VEHICLE_REQUIRED, state);
  if (product.kind === 'vehicle-rental') {
    if (ownsScooter || activeRental(state, Date.now()) || state.vehicleRide) return economyResult(C.ALREADY_OWNED, state);
  }
  if (sku === DEFAULT_FISHING_LOADOUT.rodSku || sku === DEFAULT_FISHING_LOADOUT.baitSku || sku === STARTER_PHONE_ID) {
    return economyResult(C.ALREADY_OWNED, state);
  }
  const isRentalRod = sku === FISHING_ROD_RENTAL_SKU || product.isRental === true;
  if (product.kind !== 'consumable' && product.kind !== 'fishing-bait' && !isRentalRod) {
    if (stock > 0) return economyResult(C.ALREADY_OWNED, state);
    if (quantity !== 1) return economyResult(C.INVALID_QUANTITY, state);
  }
  const unitPrice = quoteProduct(sku, pricingContext);
  if (expectedUnitPrice !== undefined && expectedUnitPrice !== unitPrice) {
    return economyResult(C.QUOTE_CHANGED, state);
  }
  const amount = unitPrice * quantity;
  const remainingStock = stock + quantity * (product.unitsPerPurchase ?? 1);
  if (!Number.isSafeInteger(amount) || !Number.isSafeInteger(remainingStock)) {
    return economyResult(C.AMOUNT_OVERFLOW, state);
  }
  if (state.balance < amount) return economyResult(C.INSUFFICIENT_FUNDS, state);
  const order = { operationId, sku, quantity, amount };
  const next = {
    ...state,
    balance: state.balance - amount,
    inventory: product.kind === 'vehicle-rental' ? state.inventory : { ...state.inventory, [sku]: remainingStock },
    vehicleRental: product.kind === 'vehicle-rental' ? { kind: SCOOTER_SKU, remainingUses: 1 } : state.vehicleRental,
    orders: { ...state.orders, [operationId]: order },
    operations: { ...state.operations, [operationId]: 'purchase' },
  };
  if (product.kind === 'vehicle') {
    next.vehiclePurchaseIds = { ...state.vehiclePurchaseIds, [sku]: operationId };
    if (state.vehicleRental?.kind === sku && state.vehicleRental.mode !== undefined) next.vehicleRental = null;
  }
  return economyResult(C.OK, recordMovement(next, 'purchase', -amount, product.name, order),
    [{ type: 'purchase-completed', ...order }]);
}

function checkVehicleOperation(state, operationId, vehicleId, nowMs) {
  if (!state) return economyResult(C.INVALID_STATE);
  if (!isId(operationId)) return economyResult(C.INVALID_ID, state);
  if (Object.hasOwn(state.operations, operationId)) return economyResult(C.DUPLICATE_OPERATION, state);
  if (!isEpochMs(nowMs)) return economyResult(C.INVALID_VEHICLE_INPUT, state);
  if (!vehicleSpec(vehicleId)?.price) return economyResult(C.VEHICLE_REQUIRED, state);
  return null;
}

function checkSharedRideOperation(state, operationId, nowMs) {
  if (!state) return economyResult(C.INVALID_STATE);
  if (!isId(operationId)) return economyResult(C.INVALID_ID, state);
  if (Object.hasOwn(state.operations, operationId)) return economyResult(C.DUPLICATE_OPERATION, state);
  if (!isEpochMs(nowMs)) return economyResult(C.INVALID_VEHICLE_INPUT, state);
  return null;
}

export function startSharedRide(state, input) {
  const { operationId, kind, nowMs = Date.now() } = input ?? {};
  state = normalizeState(state);
  const rejection = checkSharedRideOperation(state, operationId, nowMs);
  if (rejection) return rejection;
  const requiredBalance = quoteSharedRideFee(kind, 1);
  if (requiredBalance === null) return economyResult(C.INVALID_VEHICLE_INPUT, state);
  if (state.sharedRide) return economyResult(C.RIDE_ACTIVE, state);
  if (state.balance < requiredBalance) return economyResult(C.INSUFFICIENT_FUNDS, state);
  const sharedRide = { rideId: operationId, kind, startedAt: nowMs };
  return economyResult(C.OK, {
    ...state,
    sharedRide,
    operations: { ...state.operations, [operationId]: 'start-shared-ride' },
  }, [{ type: 'shared-ride-started', ...sharedRide }]);
}

export function settleSharedRide(state, input) {
  const { operationId, rideId, nowMs = Date.now(), distanceKm = 0 } = input ?? {};
  state = normalizeState(state);
  const rejection = checkSharedRideOperation(state, operationId, nowMs);
  if (rejection) return rejection;
  if (!isId(rideId)) return economyResult(C.INVALID_ID, state);
  const ride = state.sharedRide;
  if (ride?.rideId !== rideId) return economyResult(C.NO_ACTIVE_RIDE, state);
  const durationMs = nowMs - ride.startedAt;
  const amount = quoteSharedRideFee(ride.kind, durationMs, distanceKm);
  if (amount === null) return economyResult(C.INVALID_VEHICLE_INPUT, state);
  if (state.balance < amount) return economyResult(C.INSUFFICIENT_FUNDS, state);
  const receipt = { ...ride, operationId, endedAt: nowMs, durationMs, distanceKm };
  const next = {
    ...state,
    balance: state.balance - amount,
    sharedRide: null,
    operations: { ...state.operations, [operationId]: 'settle-shared-ride' },
  };
  const snapshot = recordMovement(next, 'shared-ride', -amount, SHARED_MOBILITY_RATES[ride.kind].name, receipt, nowMs);
  return economyResult(C.OK, snapshot, [{ type: 'shared-ride-settled', ...receipt, amount }]);
}

function grantTemporaryVehicle(state, input, mode, durationMs, amount) {
  const { operationId, vehicleId, nowMs } = input;
  if (!Number.isSafeInteger(durationMs) || durationMs <= 0 || !isEpochMs(nowMs + durationMs)) {
    return economyResult(C.INVALID_VEHICLE_INPUT, state);
  }
  const expiresAt = nowMs + durationMs;
  if (resolveUniversalVehicleEntitlement(state, vehicleId, nowMs).mode === 'owned') {
    return economyResult(C.ALREADY_OWNED, state);
  }
  if (state.vehicleRide) return economyResult(C.RIDE_ACTIVE, state);
  const current = activeRental(state, nowMs);
  if (current && (current.mode !== 'test-drive' || mode === 'test-drive')) {
    return economyResult(C.VEHICLE_RENTAL_ACTIVE, state);
  }
  if (state.balance < amount) return economyResult(C.INSUFFICIENT_FUNDS, state);
  const vehicleRental = { kind: vehicleId, mode, expiresAt };
  if (mode === 'single-rent') vehicleRental.remainingUses = 1;
  const type = mode === 'test-drive' ? 'test-drive-started' : 'vehicle-rented';
  const next = {
    ...state,
    balance: state.balance - amount,
    vehicleRental,
    operations: { ...state.operations, [operationId]: mode === 'test-drive' ? 'start-test-drive' : 'rent-vehicle' },
  };
  const meta = { operationId, vehicleId, mode, expiresAt };
  const snapshot = amount === 0 ? next
    : recordMovement(next, 'rent-vehicle', -amount, vehicleSpec(vehicleId).name, meta, nowMs);
  return economyResult(C.OK, snapshot, [{ type, ...meta, amount }]);
}

export function startTestDrive(state, input) {
  const { operationId, vehicleId, nowMs = Date.now(), durationMs = 5 * 60 * 1000 } = input ?? {};
  state = normalizeState(state);
  const rejection = checkVehicleOperation(state, operationId, vehicleId, nowMs);
  return rejection ?? grantTemporaryVehicle(state, { operationId, vehicleId, nowMs }, 'test-drive', durationMs, 0);
}

export function rentVehicle(state, input, pricingContext = input?.pricingContext) {
  const { operationId, vehicleId, mode, nowMs = Date.now() } = input ?? {};
  state = normalizeState(state);
  const rejection = checkVehicleOperation(state, operationId, vehicleId, nowMs);
  if (rejection) return rejection;
  const amount = quoteVehicleRental(vehicleId, mode, pricingContext);
  if (amount === null) return economyResult(C.INVALID_VEHICLE_INPUT, state);
  const durationMs = mode === 'single-rent' ? SINGLE_RENT_MS : DAY_RENT_MS;
  return grantTemporaryVehicle(state, { operationId, vehicleId, nowMs }, mode, durationMs, amount);
}

function vehiclePaidPrice(state, vehicleId) {
  const purchaseId = state.vehiclePurchaseIds?.[vehicleId];
  const matches = order => order?.sku === vehicleId && order.quantity === 1 &&
    Number.isSafeInteger(order.amount) && order.amount >= 0 && isId(order.operationId) &&
    Object.hasOwn(state.operations, order.operationId) && state.operations[order.operationId] === 'purchase';
  if (purchaseId !== undefined) {
    const order = Object.hasOwn(state.orders, purchaseId) ? state.orders[purchaseId] : null;
    return matches(order) ? order.amount : null;
  }
  // Before this version only the scooter could be bought and it could never be sold.
  if (vehicleId !== SCOOTER_SKU) return null;
  const orders = Object.values(state.orders).filter(matches);
  return orders.length === 1 ? orders[0].amount : null;
}

export function tradeInVehicle(state, input) {
  const { operationId, vehicleId, nowMs = Date.now() } = input ?? {};
  state = normalizeState(state);
  const rejection = checkVehicleOperation(state, operationId, vehicleId, nowMs);
  if (rejection) return rejection;
  if (resolveUniversalVehicleEntitlement(state, vehicleId, nowMs).mode !== 'owned') {
    return economyResult(C.VEHICLE_REQUIRED, state);
  }
  if (state.vehicleRide?.kind === vehicleId) return economyResult(C.RIDE_ACTIVE, state);
  if (Object.values(state.vehicleLocations).some(location => location.vehicleId === vehicleId)) {
    return economyResult('vehicle-unavailable');
  }
  const paidPrice = vehiclePaidPrice(state, vehicleId);
  if (paidPrice === null) return economyResult(C.VEHICLE_PAYMENT_UNVERIFIED, state);
  const amount = quoteVehicleTradeIn(vehicleId, paidPrice);
  const balance = state.balance + amount;
  if (!Number.isSafeInteger(balance)) return economyResult(C.AMOUNT_OVERFLOW, state);
  const inventory = { ...state.inventory };
  delete inventory[vehicleId];
  const vehiclePurchaseIds = { ...state.vehiclePurchaseIds };
  delete vehiclePurchaseIds[vehicleId];
  const next = {
    ...state, balance, inventory, vehiclePurchaseIds,
    vehicleLoadout: vehicleId === SCOOTER_SKU ? { ...DEFAULT_VEHICLE_LOADOUT } : state.vehicleLoadout,
    vehicleRental: state.vehicleRental?.kind === vehicleId ? null : state.vehicleRental,
    operations: { ...state.operations, [operationId]: 'trade-in-vehicle' },
  };
  const meta = { operationId, vehicleId, paidPrice };
  return economyResult(C.OK, recordMovement(next, 'trade-in-vehicle', amount, vehicleSpec(vehicleId).name, meta, nowMs),
    [{ type: 'vehicle-traded-in', ...meta, amount }]);
}

function useItem(state, input, gifting) {
  const { operationId, sku, target = 'self' } = input ?? {};
  state = normalizeState(state);
  const rejection = checkOperation(state, operationId, sku);
  if (rejection) return rejection;
  if (!isId(target) || (gifting && target === 'self')) return economyResult(C.INVALID_TARGET, state);
  const product = PRODUCTS[sku];
  if (target !== 'self' && !product.giftable) return economyResult(C.NOT_GIFTABLE, state);
  if (product.kind !== 'consumable' && product.kind !== 'reusable') {
    return economyResult(C.NOT_USABLE, state);
  }
  const stock = state.inventory[sku] ?? 0;
  if (stock === 0) return economyResult(C.INSUFFICIENT_STOCK, state);
  const inventory = { ...state.inventory };
  if (product.kind === 'consumable') {
    if (stock === 1) delete inventory[sku];
    else inventory[sku] = stock - 1;
  }
  return economyResult(C.OK, {
    ...state,
    inventory,
    operations: { ...state.operations, [operationId]: target === 'self' ? 'use' : 'gift' },
  }, [{ ...product.effect, sku, target }]);
}

export function use(state, input) {
  return useItem(state, input, false);
}

export function gift(state, input) {
  return useItem(state, input, true);
}

export function equip(state, input) {
  const { operationId, sku } = input ?? {};
  state = normalizeState(state);
  const rejection = checkOperation(state, operationId, sku);
  if (rejection) return rejection;
  const product = PRODUCTS[sku];
  if (product.kind !== 'wearable' && product.kind !== 'phone') return economyResult(C.NOT_EQUIPPABLE, state);
  if (sku !== STARTER_PHONE_ID && !(state.inventory[sku] > 0)) return economyResult(C.INSUFFICIENT_STOCK, state);
  const equipped = state.equipment[product.slot] ?? (product.kind === 'phone' ? STARTER_PHONE_ID : null);
  if (equipped === sku) return economyResult(C.ALREADY_EQUIPPED, state);
  return economyResult(C.OK, {
    ...state,
    equipment: { ...state.equipment, [product.slot]: sku },
    operations: { ...state.operations, [operationId]: 'equip' },
  }, [{ ...product.effect, sku, slot: product.slot, target: 'self' }]);
}

export function equipVehiclePart(state, input) {
  state = normalizeState(state);
  if (!state) return economyResult(C.INVALID_STATE);
  const action = validateEquipVehiclePartInput(input);
  if (!action) return economyResult(C.INVALID_ID, state);
  const { operationId, sku } = action;
  if (Object.hasOwn(state.operations, operationId)) return economyResult(C.DUPLICATE_OPERATION, state);
  const entitlement = resolveVehicleEntitlement(state, SCOOTER_SKU);
  if (entitlement.source !== 'owned') return economyResult(C.VEHICLE_REQUIRED, state);

  // Factory reset uses the same WP00 {operationId, sku} shape as an installation.
  const factorySlot = EQUIPPABLE_VEHICLE_SLOTS.find(slot => sku === `scooter-stock-${slot}`);
  const part = Object.hasOwn(PRODUCTS, sku) ? PRODUCTS[sku] : null;
  if (!factorySlot && part?.kind !== 'vehicle-part') return economyResult(C.NOT_EQUIPPABLE, state);
  const slot = factorySlot ?? part.slot;
  const equippedSku = factorySlot ? null : sku;
  if (!factorySlot && !(Number.isSafeInteger(state.inventory[sku]) && state.inventory[sku] > 0)) {
    return economyResult(C.INSUFFICIENT_STOCK, state);
  }
  if ((entitlement.loadout[slot] ?? null) === equippedSku) return economyResult(C.ALREADY_EQUIPPED, state);
  const vehicleLoadout = { ...entitlement.loadout, [slot]: equippedSku };
  return economyResult(C.OK, {
    ...state, vehicleLoadout,
    operations: { ...state.operations, [operationId]: 'equip-vehicle-part' },
  }, [{ type: 'equip-vehicle-part', slot, sku: equippedSku, loadout: vehicleLoadout }]);
}

export function beginVehicleRide(state, input, canMountVehicle) {
  if (input?.kind === 'bike') {
    return economyResult(C.OK, null, [{ type: 'vehicle-ride-started', ...resolveVehicleEntitlement(null, 'bike') }]);
  }
  state = normalizeState(state);
  if (!state) return economyResult(C.INVALID_STATE);
  const { kind, operationId } = input ?? {};
  if (!vehicleSpec(kind) || !isId(operationId)) return economyResult(C.INVALID_ID, state);
  if (Object.hasOwn(state.operations, operationId)) return economyResult(C.DUPLICATE_OPERATION, state);
  if (state.vehicleRide) return economyResult(C.RIDE_ACTIVE, state);
  if (Object.values(state.vehicleLocations).some(location =>
    location.vehicleId === kind && ['stored', 'reserved', 'custody'].includes(location.state))) {
    return economyResult('vehicle-unavailable', state);
  }
  const nowMs = Date.now();
  const universal = resolveUniversalVehicleEntitlement(state, kind, nowMs);
  const legacyScooter = kind === SCOOTER_SKU && (universal.mode === 'owned' || state.vehicleRental?.mode === undefined);
  const entitlement = legacyScooter ? resolveVehicleEntitlement({ ...state, nowMs }, kind) : universal;
  if (entitlement.kind !== kind) return economyResult(C.VEHICLE_REQUIRED, state);
  if (canMountVehicle?.(entitlement) !== true) return economyResult(C.MOUNT_FAILED, state);
  const { source } = entitlement;
  const singleRent = universal.mode === 'single-rent';
  return economyResult(C.OK, {
    ...state,
    vehicleRental: singleRent ? null : state.vehicleRental,
    vehicleRide: singleRent ? { kind, source, operationId } : null,
    operations: { ...state.operations, [operationId]: 'begin-vehicle-ride' },
  }, [{ type: 'vehicle-ride-started', ...entitlement, operationId }]);
}

export function endVehicleRide(state, input) {
  state = normalizeState(state);
  if (!state) return economyResult(C.INVALID_STATE);
  if (!state.vehicleRide || state.vehicleRide.operationId !== input?.operationId) {
    return economyResult(C.NO_ACTIVE_RIDE, state);
  }
  return economyResult(C.OK, { ...state, vehicleRide: null });
}

// The world provides verified routes and synchronous, read-only simulation checks.
// Routes carry ordered checkpoints, minimum active ms/metres, and a base reward.
function deliveryRoute(world, routeId) {
  const route = world?.getRoute?.(routeId);
  if (route?.routeId !== routeId || !Number.isSafeInteger(route.version) || route.version < 1 ||
    !Array.isArray(route.checkpoints) || !route.checkpoints.length ||
    !Number.isSafeInteger(route.minRideMs) || route.minRideMs <= 0 ||
    !Number.isFinite(route.minRideDistance) || route.minRideDistance <= 0 ||
    !Number.isSafeInteger(route.reward) || route.reward <= 0) return null;
  const checkpointIds = Array.from(route.checkpoints, checkpoint => checkpoint?.id);
  return checkpointIds.every(id => deriveDeliverySettlementId(id) !== null) &&
    new Set(checkpointIds).size === checkpointIds.length ? route : null;
}

export function beginDelivery(state, input, world) {
  state = normalizeState(state);
  if (!state) return economyResult(C.INVALID_STATE);
  const action = validateDeliveryOrderInput(input);
  if (!action) return economyResult(C.INVALID_DELIVERY_INPUT, state);
  const { operationId, routeId, cargoTier = 'single' } = action;
  if (Object.hasOwn(state.operations, operationId)) return economyResult(C.DUPLICATE_OPERATION, state);
  if (state.delivery.status === 'active') return economyResult(C.DELIVERY_ACTIVE, state);
  const route = deliveryRoute(world, routeId);
  if (!route) return economyResult(C.UNKNOWN_DELIVERY_ROUTE, state);
  const acceptedAt = Date.now();
  if (cargoTier !== 'single') {
    // Only the world identifies the current vehicle. The ledger verifies access
    // to it, including a single-use rental already consumed on mount.
    const kind = world.getVehicleKind?.();
    if (!canCarryDelivery(kind, cargoTier) || (state.vehicleRide?.kind !== kind &&
      resolveUniversalVehicleEntitlement(state, kind, acceptedAt).kind !== kind)) {
      return economyResult(C.DELIVERY_VEHICLE_CAPACITY, state);
    }
  }
  const pricingContext = cargoTier === 'single' ? undefined : world.getPricingContext?.();
  const offer = quoteDeliveryRoute(route, { cargoTier, pricingContext });
  if (!offer) return economyResult(C.AMOUNT_OVERFLOW, state);
  const delivery = normalizeDeliveryOrder({
    runId: operationId, routeId, routeVersion: route.version, status: 'active', acceptedAt,
    cargoTier, cargoWeightKg: offer.cargoWeightKg, lockedReward: offer.reward,
  });
  return economyResult(C.OK, {
    ...state, delivery,
    operations: { ...state.operations, [operationId]: 'begin-delivery' },
  }, [{ type: 'delivery-started', ...delivery }]);
}

function checkActiveDelivery(state, runId) {
  const { delivery, operations } = state;
  return delivery.status === 'active' && delivery.runId === runId &&
    Object.hasOwn(operations, runId) && operations[runId] === 'begin-delivery';
}

export function advanceDelivery(state, input, world) {
  state = normalizeState(state);
  if (!state) return economyResult(C.INVALID_STATE);
  const action = validateAdvanceDeliveryInput(input);
  if (!action) return economyResult(C.INVALID_DELIVERY_INPUT, state);
  const { runId, checkpointId, evidence } = action;
  if (!checkActiveDelivery(state, runId)) return economyResult(C.NO_ACTIVE_DELIVERY, state);
  const run = state.delivery;
  const route = deliveryRoute(world, run.routeId);
  if (route?.version !== run.routeVersion) return economyResult(C.DELIVERY_VERSION_CHANGED, state);
  if (route.checkpoints[run.nextCheckpoint]?.id !== checkpointId) return economyResult(C.INVALID_CHECKPOINT, state);
  const nextCheckpoint = run.nextCheckpoint + 1;
  const activeRideMs = run.activeRideMs + evidence.activeRideMs;
  const riddenDistance = run.riddenDistance + evidence.riddenDistance;
  if (evidence.activeRideMs <= 0 || evidence.riddenDistance <= 0 || !Number.isSafeInteger(activeRideMs) ||
    riddenDistance > Number.MAX_SAFE_INTEGER || world.verifyCheckpoint?.({ ...run }, action) !== true) {
    return economyResult(C.INVALID_RIDE_EVIDENCE, state);
  }
  if (nextCheckpoint === route.checkpoints.length &&
    (activeRideMs < route.minRideMs || riddenDistance < route.minRideDistance)) {
    return economyResult(C.DELIVERY_INCOMPLETE, state);
  }
  const delivery = { ...run, activeRideMs, riddenDistance, nextCheckpoint };
  return economyResult(C.OK, { ...state, delivery }, [{ type: 'delivery-advanced', ...delivery }]);
}

export function completeDelivery(state, input, world) {
  state = normalizeState(state);
  if (!state) return economyResult(C.INVALID_STATE);
  const action = validateCompleteDeliveryInput(input);
  if (!action) return economyResult(C.INVALID_DELIVERY_INPUT, state);
  const { runId, settlementId } = action;
  const key = JSON.stringify([DELIVERY_ACTIVITY_ID, settlementId]);
  if (Object.hasOwn(state.settlements, key) ||
      Object.values(state.settlements).some(item => item?.activityId === DELIVERY_ACTIVITY_ID && item?.runId === runId)) {
    return economyResult(C.DUPLICATE_SETTLEMENT, state);
  }
  if (!checkActiveDelivery(state, runId)) return economyResult(C.NO_ACTIVE_DELIVERY, state);
  const run = state.delivery;
  const route = deliveryRoute(world, run.routeId);
  if (route?.version !== run.routeVersion) return economyResult(C.DELIVERY_VERSION_CHANGED, state);
  if (run.nextCheckpoint !== route.checkpoints.length || run.activeRideMs < route.minRideMs ||
    run.riddenDistance < route.minRideDistance) return economyResult(C.DELIVERY_INCOMPLETE, state);
  if (world.canComplete?.({ ...run }) !== true) return economyResult(C.INVALID_DELIVERY_ENDPOINT, state);
  const resolved = resolveDeliverySettlementReward(route, run);
  const amount = resolved?.reward ?? run.lockedReward ?? route.reward;
  const balance = state.balance + amount;
  if (!Number.isSafeInteger(balance)) return economyResult(C.AMOUNT_OVERFLOW, state);
  const receipt = { activityId: DELIVERY_ACTIVITY_ID, settlementId, runId, routeId: run.routeId,
    routeVersion: run.routeVersion, amount,
    ...(run.cargoTier !== undefined && { cargoTier: run.cargoTier, cargoWeightKg: run.cargoWeightKg }) };
  const next = {
    ...state, balance,
    delivery: { ...run, status: 'completed', settlementId },
    settlements: { ...state.settlements, [key]: receipt },
  };
  return economyResult(C.OK, recordMovement(next, 'delivery', amount, '配送结算', receipt),
    [{ type: 'reward-settled', ...receipt }]);
}

export function cancelDelivery(state, input) {
  state = normalizeState(state);
  if (!state) return economyResult(C.INVALID_STATE);
  const action = validateCancelDeliveryInput(input);
  if (!action) return economyResult(C.INVALID_DELIVERY_INPUT, state);
  if (!checkActiveDelivery(state, action.runId)) return economyResult(C.NO_ACTIVE_DELIVERY, state);
  const delivery = { ...state.delivery, status: 'cancelled' };
  return economyResult(C.OK, { ...state, delivery }, [{ type: 'delivery-cancelled', ...delivery }]);
}

function checkFishingGear(state, rodSku, baitSku, requirePaidGear = false) {
  if (!isId(rodSku) || !isId(baitSku) || !Object.hasOwn(FISHING_RODS, rodSku)
    || !Object.hasOwn(FISHING_BAITS, baitSku)) return C.UNKNOWN_SKU;
  for (const sku of [rodSku, baitSku]) {
    if (PRODUCTS[sku].price === 0) {
      if (requirePaidGear) return C.INSUFFICIENT_STOCK;
      continue;
    }
    const stock = state.inventory[sku] ?? 0;
    if (!Number.isSafeInteger(stock) || stock < 0) return C.INVALID_STATE;
    if (stock === 0) return C.INSUFFICIENT_STOCK;
  }
  return C.OK;
}

export function selectFishingGear(state, input) {
  const { rodSku, baitSku, operationId } = input ?? {};
  state = normalizeState(state);
  if (!state) return economyResult(C.INVALID_STATE);
  if (!isId(operationId)) return economyResult(C.INVALID_ID, state);
  if (Object.hasOwn(state.operations, operationId)) return economyResult(C.DUPLICATE_OPERATION, state);
  const code = checkFishingGear(state, rodSku, baitSku, input.requirePaidGear === true);
  if (code !== C.OK) return economyResult(code, state);
  const fishingLoadout = { rodSku, baitSku };
  return economyResult(C.OK, {
    ...state,
    fishingLoadout,
    operations: { ...state.operations, [operationId]: 'select-fishing-gear' },
  }, [{ type: 'fishing-gear-selected', ...fishingLoadout }]);
}

export function beginFishingCast(state, input) {
  state = normalizeState(state);
  if (!state) return economyResult(C.INVALID_STATE);
  const { castId, rodSku = state.fishingLoadout.rodSku, baitSku = state.fishingLoadout.baitSku,
    requirePaidGear = false, ruleVersion = 1 } = input ?? {};
  if (!isId(castId)) return economyResult(C.INVALID_ID, state);
  if (Object.hasOwn(state.fishReceipts, castId)) return economyResult(C.DUPLICATE_CAST, state);
  const code = checkFishingGear(state, rodSku, baitSku, requirePaidGear === true);
  if (code !== C.OK) return economyResult(code, state);
  const inventory = { ...state.inventory };
  const baitConsumed = FISHING_BAITS[baitSku].price !== 0;
  const rodRentalConsumed = rodSku === FISHING_ROD_RENTAL_SKU;
  const consumed = [...(baitConsumed ? [baitSku] : []), ...(rodRentalConsumed ? [rodSku] : [])];
  for (const sku of consumed) {
    if (inventory[sku] === 1) delete inventory[sku];
    else inventory[sku] -= 1;
  }
  const receipt = { castId, catchId: castId, rodSku, baitSku, status: 'cast', ...(ruleVersion === 2 && { ruleVersion }) };
  return economyResult(C.OK, {
    ...state,
    inventory,
    fishReceipts: { ...state.fishReceipts, [castId]: receipt },
  }, [{ type: 'fishing-cast-started', ...receipt, baitConsumed, rodRentalConsumed,
    baitRemaining: inventory[baitSku] ?? 0 }]);
}

export function keepCatch(state, input) {
  const { catchId, speciesId, weightG, lengthCm } = input ?? {};
  state = normalizeState(state);
  if (!state) return economyResult(C.INVALID_STATE);
  if (!isId(catchId)) return economyResult(C.INVALID_ID, state);
  if (!Object.hasOwn(state.fishReceipts, catchId)) return economyResult(C.UNKNOWN_CAST, state);
  const receipt = state.fishReceipts[catchId];
  if (receipt.status !== 'cast' || Object.hasOwn(state.fishBasket, catchId)) {
    return economyResult(C.CATCH_ALREADY_RESOLVED, state);
  }
  const fish = { catchId, speciesId, weightG, lengthCm };
  if (receipt.ruleVersion === 2) {
    const species = FISHING_CATCH_POOL_V2.find(item => item.id === speciesId && item.kind === 'fish');
    if (!species || !Number.isFinite(weightG) || !Number.isFinite(lengthCm) ||
        weightG < species.weightG[0] || weightG > species.weightG[1] ||
        lengthCm < species.lengthCm[0] || lengthCm > species.lengthCm[1] ||
        quoteFishMarketV2(fish) === null) return economyResult(C.INVALID_CATCH, state);
    fish.ruleVersion = 2;
  } else if (quoteCatch(fish) === null) return economyResult(C.INVALID_CATCH, state);
  return economyResult(C.OK, {
    ...state,
    fishBasket: { ...state.fishBasket, [catchId]: fish },
    fishReceipts: { ...state.fishReceipts, [catchId]: { ...receipt, status: 'kept' } },
  }, [{ type: 'catch-kept', ...fish }]);
}

export function releaseCatch(state, input) {
  const { catchId } = input ?? {};
  state = normalizeState(state);
  if (!state) return economyResult(C.INVALID_STATE);
  if (!isId(catchId)) return economyResult(C.INVALID_ID, state);
  if (!Object.hasOwn(state.fishReceipts, catchId)) return economyResult(C.UNKNOWN_CAST, state);
  const receipt = state.fishReceipts[catchId];
  if (receipt.status !== 'cast' && receipt.status !== 'kept') {
    return economyResult(C.CATCH_ALREADY_RESOLVED, state);
  }
  const fishBasket = { ...state.fishBasket };
  delete fishBasket[catchId];
  return economyResult(C.OK, {
    ...state,
    fishBasket,
    fishReceipts: { ...state.fishReceipts, [catchId]: { ...receipt, status: 'released' } },
  }, [{ type: 'catch-released', catchId }]);
}

export function sellCatch(state, input, pricingContext) {
  const { catchId, expectedUnitPrice } = input ?? {};
  state = normalizeState(state);
  if (!state) return economyResult(C.INVALID_STATE);
  if (!isId(catchId)) return economyResult(C.INVALID_ID, state);
  const activityId = FISH_SALE_ACTIVITY_ID;
  const settlementId = FISH_SALE_PREFIX + catchId;
  const key = JSON.stringify([activityId, settlementId]);
  const receipt = Object.hasOwn(state.fishReceipts, catchId) ? state.fishReceipts[catchId] : null;
  if (receipt?.status === 'sold' || Object.hasOwn(state.settlements, key)) {
    return economyResult(C.DUPLICATE_SETTLEMENT, state);
  }
  if (receipt?.status !== 'kept' || !Object.hasOwn(state.fishBasket, catchId)) {
    return economyResult(C.CATCH_NOT_IN_BASKET, state);
  }
  const fish = state.fishBasket[catchId];
  if (fish?.catchId !== catchId || receipt.catchId !== catchId) return economyResult(C.INVALID_CATCH, state);
  const amount = quoteFishSale(fish, pricingContext, { ruleVersion: receipt.ruleVersion });
  if (amount === null) return economyResult(C.INVALID_CATCH, state);
  if (expectedUnitPrice !== undefined && expectedUnitPrice !== amount) {
    return economyResult(C.QUOTE_CHANGED, state);
  }
  const balance = state.balance + amount;
  if (!Number.isSafeInteger(balance)) return economyResult(C.AMOUNT_OVERFLOW, state);
  const fishBasket = { ...state.fishBasket };
  delete fishBasket[catchId];
  const settlement = { activityId, settlementId, catchId, amount };
  const next = {
    ...state,
    balance,
    fishBasket,
    fishReceipts: { ...state.fishReceipts, [catchId]: { ...receipt, status: 'sold', settlementId, amount } },
    settlements: { ...state.settlements, [key]: settlement },
  };
  return economyResult(C.OK, recordMovement(next, 'fish-sale', amount, '卖鱼', settlement),
    [{ type: 'catch-sold', ...settlement }]);
}
