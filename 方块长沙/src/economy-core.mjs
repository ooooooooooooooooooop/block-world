import { ACTIVITIES, CURRENCY, PRODUCTS } from './economy-catalog.mjs';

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

export function readEconomyState(state) {
  return isState(state) ? economyResult(C.OK, state) : economyResult(C.INVALID_STATE);
}

export function settle(state, input) {
  const { activityId, settlementId, outcome } = input ?? {};
  if (!isState(state)) return economyResult(C.INVALID_STATE);
  if (!isId(activityId) || !isId(settlementId)) return economyResult(C.INVALID_ID, state);
  if (!Object.hasOwn(ACTIVITIES, activityId)) return economyResult(C.UNKNOWN_ACTIVITY, state);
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
  if (!isState(state)) return economyResult(C.INVALID_STATE);
  if (!isId(operationId)) return economyResult(C.INVALID_ID, state);
  if (Object.hasOwn(state.operations, operationId)) return economyResult(C.DUPLICATE_OPERATION, state);
  if (typeof sku !== 'string' || !Object.hasOwn(PRODUCTS, sku)) return economyResult(C.UNKNOWN_SKU, state);
  const stock = state.inventory[sku] ?? 0;
  if (!Number.isSafeInteger(stock) || stock < 0) return economyResult(C.INVALID_STATE);
  return null;
}

export function purchase(state, input) {
  const { operationId, sku, quantity = 1 } = input ?? {};
  const rejection = checkOperation(state, operationId, sku);
  if (rejection) return rejection;
  if (!Number.isSafeInteger(quantity) || quantity <= 0) return economyResult(C.INVALID_QUANTITY, state);

  const product = PRODUCTS[sku];
  const stock = state.inventory[sku] ?? 0;
  if (product.kind !== 'consumable') {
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
  const rejection = checkOperation(state, operationId, sku);
  if (rejection) return rejection;
  if (!isId(target) || (gifting && target === 'self')) return economyResult(C.INVALID_TARGET, state);
  const product = PRODUCTS[sku];
  if (target !== 'self' && !product.giftable) return economyResult(C.NOT_GIFTABLE, state);
  if (product.kind === 'wearable') return economyResult(C.NOT_USABLE, state);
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
