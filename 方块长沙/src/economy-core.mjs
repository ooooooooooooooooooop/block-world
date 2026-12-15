import {
  ACTIVITIES, CURRENCY, DEFAULT_FISHING_LOADOUT, FISHING_BAITS, FISHING_RODS, PRODUCTS,
} from './economy-catalog.mjs';
import { FISH_SALE_ACTIVITY_ID, FISH_SALE_PREFIX, quoteCatch } from './fish-market.mjs';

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

export function createEconomyState() {
  return {
    namespace: 'offline',
    currency: CURRENCY.id,
    balance: 0,
    inventory: {},
    equipment: {},
    orders: {},
    settlements: {},
    operations: {},
    fishBasket: {},
    fishReceipts: {},
    fishingLoadout: { ...DEFAULT_FISHING_LOADOUT },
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

function isState(state) {
  return state?.namespace === 'offline' && state.currency === CURRENCY.id &&
    Number.isSafeInteger(state.balance) && state.balance >= 0 &&
    [state.inventory, state.equipment, state.orders, state.settlements, state.operations].every(isRecord);
}

function normalizeState(state) {
  if (!isState(state)) return null;
  const { fishBasket, fishReceipts, fishingLoadout } = state;
  if ([fishBasket, fishReceipts, fishingLoadout].some(value => value !== undefined && !isRecord(value))) {
    return null;
  }
  if (fishingLoadout && (!Object.hasOwn(FISHING_RODS, fishingLoadout.rodSku)
    || !Object.hasOwn(FISHING_BAITS, fishingLoadout.baitSku))) return null;
  if (fishBasket && fishReceipts && fishingLoadout) return state;
  return {
    ...state,
    fishBasket: fishBasket ?? {},
    fishReceipts: fishReceipts ?? {},
    fishingLoadout: fishingLoadout ?? { ...DEFAULT_FISHING_LOADOUT },
  };
}

export function readEconomyState(state) {
  const snapshot = normalizeState(state);
  return snapshot ? economyResult(C.OK, snapshot) : economyResult(C.INVALID_STATE);
}

export function settle(state, input) {
  const { activityId, settlementId, outcome } = input ?? {};
  state = normalizeState(state);
  if (!state) return economyResult(C.INVALID_STATE);
  if (!isId(activityId) || !isId(settlementId)) return economyResult(C.INVALID_ID, state);
  if (settlementId.startsWith(FISH_SALE_PREFIX) || !Object.hasOwn(ACTIVITIES, activityId)) {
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
  return economyResult(C.OK, {
    ...state,
    balance,
    settlements: { ...state.settlements, [key]: receipt },
  }, [{ type: 'reward-settled', ...receipt }]);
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

export function purchase(state, input) {
  const { operationId, sku, quantity = 1 } = input ?? {};
  state = normalizeState(state);
  const rejection = checkOperation(state, operationId, sku);
  if (rejection) return rejection;
  if (!Number.isSafeInteger(quantity) || quantity <= 0) return economyResult(C.INVALID_QUANTITY, state);

  const product = PRODUCTS[sku];
  const stock = state.inventory[sku] ?? 0;
  if (sku === DEFAULT_FISHING_LOADOUT.rodSku || sku === DEFAULT_FISHING_LOADOUT.baitSku) {
    return economyResult(C.ALREADY_OWNED, state);
  }
  if (product.kind !== 'consumable' && product.kind !== 'fishing-bait') {
    if (stock > 0) return economyResult(C.ALREADY_OWNED, state);
    if (quantity !== 1) return economyResult(C.INVALID_QUANTITY, state);
  }
  const amount = product.price * quantity;
  const remainingStock = stock + quantity;
  if (!Number.isSafeInteger(amount) || !Number.isSafeInteger(remainingStock)) {
    return economyResult(C.AMOUNT_OVERFLOW, state);
  }
  if (state.balance < amount) return economyResult(C.INSUFFICIENT_FUNDS, state);
  const order = { operationId, sku, quantity, amount };
  return economyResult(C.OK, {
    ...state,
    balance: state.balance - amount,
    inventory: { ...state.inventory, [sku]: remainingStock },
    orders: { ...state.orders, [operationId]: order },
    operations: { ...state.operations, [operationId]: 'purchase' },
  }, [{ type: 'purchase-completed', ...order }]);
}

function useItem(state, input, gifting) {
  const { operationId, sku, target = 'self' } = input ?? {};
  state = normalizeState(state);
  const rejection = checkOperation(state, operationId, sku);
  if (rejection) return rejection;
  if (!isId(target) || (gifting && target === 'self')) return economyResult(C.INVALID_TARGET, state);
  const product = PRODUCTS[sku];
  if (target !== 'self' && !product.giftable) return economyResult(C.NOT_GIFTABLE, state);
  if (product.kind === 'wearable' || product.kind === 'fishing-rod' || product.kind === 'fishing-bait') {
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
  if (product.kind !== 'wearable') return economyResult(C.NOT_EQUIPPABLE, state);
  if (!(state.inventory[sku] > 0)) return economyResult(C.INSUFFICIENT_STOCK, state);
  if (state.equipment[product.slot] === sku) return economyResult(C.ALREADY_EQUIPPED, state);
  return economyResult(C.OK, {
    ...state,
    equipment: { ...state.equipment, [product.slot]: sku },
    operations: { ...state.operations, [operationId]: 'equip' },
  }, [{ ...product.effect, sku, slot: product.slot, target: 'self' }]);
}

function checkFishingGear(state, rodSku, baitSku) {
  if (!isId(rodSku) || !isId(baitSku) || !Object.hasOwn(FISHING_RODS, rodSku)
    || !Object.hasOwn(FISHING_BAITS, baitSku)) return C.UNKNOWN_SKU;
  for (const sku of [rodSku, baitSku]) {
    if (PRODUCTS[sku].price === 0) continue;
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
  const code = checkFishingGear(state, rodSku, baitSku);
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
  const { castId, rodSku = state.fishingLoadout.rodSku, baitSku = state.fishingLoadout.baitSku } = input ?? {};
  if (!isId(castId)) return economyResult(C.INVALID_ID, state);
  if (Object.hasOwn(state.fishReceipts, castId)) return economyResult(C.DUPLICATE_CAST, state);
  const code = checkFishingGear(state, rodSku, baitSku);
  if (code !== C.OK) return economyResult(code, state);
  const inventory = { ...state.inventory };
  const baitConsumed = FISHING_BAITS[baitSku].price !== 0;
  if (baitConsumed) {
    if (inventory[baitSku] === 1) delete inventory[baitSku];
    else inventory[baitSku] -= 1;
  }
  const receipt = { castId, catchId: castId, rodSku, baitSku, status: 'cast' };
  return economyResult(C.OK, {
    ...state,
    inventory,
    fishReceipts: { ...state.fishReceipts, [castId]: receipt },
  }, [{ type: 'fishing-cast-started', ...receipt, baitConsumed }]);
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
  if (quoteCatch(fish) === null) return economyResult(C.INVALID_CATCH, state);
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

export function sellCatch(state, input) {
  const { catchId } = input ?? {};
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
  const amount = quoteCatch(state.fishBasket[catchId]);
  if (amount === null) return economyResult(C.INVALID_CATCH, state);
  const balance = state.balance + amount;
  if (!Number.isSafeInteger(balance)) return economyResult(C.AMOUNT_OVERFLOW, state);
  const fishBasket = { ...state.fishBasket };
  delete fishBasket[catchId];
  const settlement = { activityId, settlementId, catchId, amount };
  return economyResult(C.OK, {
    ...state,
    balance,
    fishBasket,
    fishReceipts: { ...state.fishReceipts, [catchId]: { ...receipt, status: 'sold', settlementId, amount } },
    settlements: { ...state.settlements, [key]: settlement },
  }, [{ type: 'catch-sold', ...settlement }]);
}
