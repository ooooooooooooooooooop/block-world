import {
  advanceDelivery, beginDelivery, beginFishingCast, beginVehicleRide, cancelDelivery, completeDelivery,
  createEconomyState, creditNoodleShift, creditWholeYuanBonus, debitCityLife, debitFoodOrder, ECONOMY_CODES,
  economyResult, endVehicleRide, equip, equipVehiclePart, keepCatch,
  purchase, readEconomyState, releaseCatch, rentVehicle, selectFishingGear, sellCatch, settle, settleSharedRide,
  startSharedRide, startTestDrive, tradeInVehicle, updateNightMarketPickup, use,
  endHomeLease, refreshHousingLeases, setHomeSpawn, settleDriverOrder, signHousingContract, updatePrivateGarage,
} from './economy-core.mjs';
import { settleNightMarketRushReward as settleNightMarketRushRewardCore } from './night-market.mjs';
import {
  buyFurniture as buyFurnitureCore,
  furnitureSpec,
  interactWithFurniture as interactWithFurnitureCore,
  moveFurniture as moveFurnitureCore,
  placeFurniture as placeFurnitureCore,
} from './home-furniture.mjs';
import { evaluateLeaseStatus, housingSpec } from './housing-catalog.mjs';
// Keep the established storage address so existing profiles open in place.
const DB_NAME = 'block-changsha-economy-offline';
const DB_VERSION = 1;
const STORE_NAME = 'ledger';
const LEDGER_KEY = 'offline';
const C = ECONOMY_CODES;
const cityLifeTransactions = new WeakMap();
const FURNITURE_ACTIONS = new Set(['buy', 'place', 'move', 'remove', 'interact']);
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isFurnitureId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);

function clonePlain(value) {
  if (Array.isArray(value)) {
    const out = new Array(value.length);
    for (let i = 0; i < value.length; i++) out[i] = clonePlain(value[i]);
    return out;
  }
  if (!isPlainObject(value)) return value;
  const out = {};
  for (const key in value) {
    if (Object.hasOwn(value, key)) out[key] = clonePlain(value[key]);
  }
  return out;
}

function hasHomeAccess(ledger, homeId) {
  if (isPlainObject(ledger.housingOwnership) && Object.hasOwn(ledger.housingOwnership, homeId) &&
      ledger.housingOwnership[homeId] === true) return true;
  const lease = isPlainObject(ledger.housingLeases) && Object.hasOwn(ledger.housingLeases, homeId)
    ? ledger.housingLeases[homeId] : null;
  const observed = evaluateLeaseStatus(lease?.homeId === homeId ? lease : null, ledger.nowMs, ledger.lastSeenMs);
  return observed.canOccupy;
}

function toFurnitureLedger(state, nowMs) {
  const homes = isPlainObject(state.homes) ? state.homes : {};
  const housingOwnership = {};
  const housingLeases = {};
  const furniturePlacements = {};
  for (const homeId in homes) {
    if (!Object.hasOwn(homes, homeId)) continue;
    const home = homes[homeId];
    if (!isPlainObject(home)) continue;
    if (home.owned === true) housingOwnership[homeId] = true;
    if (isPlainObject(home.lease)) housingLeases[homeId] = home.lease;
    if (isPlainObject(home.furniturePlacements)) {
      for (const key in home.furniturePlacements) {
        if (Object.hasOwn(home.furniturePlacements, key)) {
          furniturePlacements[homeId] = home.furniturePlacements;
          break;
        }
      }
    }
  }
  const furnitureOwned = {};
  if (isPlainObject(state.inventory)) {
    for (const id in state.inventory) {
      if (!Object.hasOwn(state.inventory, id)) continue;
      const count = state.inventory[id];
      if (furnitureSpec(id) && Number.isSafeInteger(count) && count > 0) {
        furnitureOwned[id] = count;
      }
    }
  }
  // Duplicate operationId is already checked against normalized.operations and
  // normalized.receipts.operations in runFurnitureUpdate before building this view.
  const ledger = {
    balance: state.balance,
    housingOwnership,
    housingLeases,
    nowMs: Number.isSafeInteger(nowMs) ? nowMs : (state.lastSeenMs ?? Date.now()),
    furnitureOwned,
    furniturePlacements,
    furnitureOperations: {},
  };
  if (state.lastSeenMs !== undefined) ledger.lastSeenMs = state.lastSeenMs;
  return ledger;
}

function applyFurnitureLedger(state, ledger, initialLedger) {
  const baseHomes = isPlainObject(state.homes) ? state.homes : {};
  const prevPlacements = initialLedger.furniturePlacements;
  const nextPlacementsMap = ledger.furniturePlacements ?? {};
  let nextHomes = baseHomes;
  for (const homeId in baseHomes) {
    if (!Object.hasOwn(baseHomes, homeId)) continue;
    const currentHome = baseHomes[homeId];
    if (!isPlainObject(currentHome)) continue;
    const nextPlacements = nextPlacementsMap[homeId];
    if (nextPlacements === prevPlacements[homeId]) continue;
    if (nextHomes === baseHomes) nextHomes = { ...baseHomes };
    let hasEntries = false;
    if (isPlainObject(nextPlacements)) {
      for (const key in nextPlacements) {
        if (Object.hasOwn(nextPlacements, key)) { hasEntries = true; break; }
      }
    }
    if (hasEntries) {
      nextHomes[homeId] = { ...currentHome, furniturePlacements: nextPlacements };
    } else if (Object.hasOwn(currentHome, 'furniturePlacements')) {
      const { furniturePlacements: _removed, ...restHome } = currentHome;
      nextHomes[homeId] = restHome;
    }
  }

  let nextInventory = isPlainObject(state.inventory) ? state.inventory : {};
  const prevOwned = initialLedger.furnitureOwned;
  const nextOwned = ledger.furnitureOwned ?? {};
  for (const id in nextOwned) {
    if (!Object.hasOwn(nextOwned, id)) continue;
    const count = nextOwned[id];
    if (count !== prevOwned[id] && furnitureSpec(id) && Number.isSafeInteger(count) && count > 0) {
      if (nextInventory === state.inventory) nextInventory = { ...state.inventory };
      nextInventory[id] = count;
    }
  }

  const nextReceiptOps = { ...(isPlainObject(state.receipts?.operations) ? state.receipts.operations : {}) };
  const nextOperations = { ...(isPlainObject(state.operations) ? state.operations : {}) };
  const newOps = ledger.furnitureOperations ?? {};
  for (const opId in newOps) {
    if (!Object.hasOwn(newOps, opId)) continue;
    const record = newOps[opId];
    if (isFurnitureId(opId) && isPlainObject(record) && FURNITURE_ACTIONS.has(record.action)) {
      nextReceiptOps[opId] = record;
      if (!Object.hasOwn(nextOperations, opId)) nextOperations[opId] = 'furniture';
    }
  }

  return {
    ...state,
    balance: ledger.balance,
    inventory: nextInventory,
    homes: nextHomes,
    operations: nextOperations,
    receipts: {
      ...(isPlainObject(state.receipts) ? state.receipts : { operations: {}, business: {} }),
      operations: nextReceiptOps,
    },
  };
}

function removeFurnitureCore(state, input = {}) {
  if (!isPlainObject(state) || !Number.isSafeInteger(state.balance) || state.balance < 0 ||
      (state.housingOwnership !== undefined && !isPlainObject(state.housingOwnership)) ||
      (state.housingLeases !== undefined && !isPlainObject(state.housingLeases)) ||
      (state.furnitureOwned !== undefined && !isPlainObject(state.furnitureOwned)) ||
      (state.furniturePlacements !== undefined && !isPlainObject(state.furniturePlacements)) ||
      (state.furnitureOperations !== undefined && !isPlainObject(state.furnitureOperations))) {
    return { ok: false, code: 'invalid-ledger', error: 'invalid-ledger', snapshot: state };
  }
  if (!isPlainObject(input)) {
    return { ok: false, code: 'invalid-input', error: 'invalid-input', snapshot: state };
  }
  const { homeId, instanceId, operationId } = input;
  if (!isFurnitureId(operationId)) {
    return { ok: false, code: 'invalid-operation', error: 'invalid-operation', snapshot: state };
  }
  const operations = state.furnitureOperations ?? {};
  if (Object.hasOwn(operations, operationId)) {
    return { ok: false, code: 'duplicate-operation', error: 'duplicate-operation', snapshot: state };
  }
  const home = housingSpec(homeId);
  if (!home) {
    return { ok: false, code: 'unknown-home', error: 'unknown-home', snapshot: state };
  }
  if (!hasHomeAccess(state, homeId)) {
    return { ok: false, code: 'home-access-required', error: 'home-access-required', snapshot: state };
  }
  const placements = state.furniturePlacements ?? {};
  const rawHomePlacements = Object.hasOwn(placements, homeId) ? placements[homeId] : undefined;
  if (rawHomePlacements !== undefined && !isPlainObject(rawHomePlacements)) {
    return { ok: false, code: 'invalid-ledger', error: 'invalid-ledger', snapshot: state };
  }
  const homePlacements = rawHomePlacements ?? {};
  if (!isFurnitureId(instanceId) || !Object.hasOwn(homePlacements, instanceId)) {
    return { ok: false, code: 'unknown-instance', error: 'unknown-instance', snapshot: state };
  }
  const target = homePlacements[instanceId];
  if (!isPlainObject(target) || !furnitureSpec(target.furnitureId)) {
    return { ok: false, code: 'invalid-ledger', error: 'invalid-ledger', snapshot: state };
  }
  const removed = clonePlain(target);
  const nextHomePlacements = { ...homePlacements };
  delete nextHomePlacements[instanceId];
  const nextPlacements = { ...placements };
  let remaining = false;
  for (const key in nextHomePlacements) {
    if (Object.hasOwn(nextHomePlacements, key)) { remaining = true; break; }
  }
  if (remaining) nextPlacements[homeId] = nextHomePlacements;
  else delete nextPlacements[homeId];
  const next = {
    ...state,
    furnitureOwned: { ...(state.furnitureOwned ?? {}) },
    furniturePlacements: nextPlacements,
    furnitureOperations: {
      ...operations,
      [operationId]: { action: 'remove', homeId, instanceId, furnitureId: removed.furnitureId },
    },
  };
  return { ok: true, code: 'ok', snapshot: next, instanceId, removed };
}

function runFurnitureUpdate(state, effectType, coreFn, input) {
  const read = readEconomyState(state, { includeLedger: true });
  if (!read.ok) return read;
  const normalized = read.snapshot;
  const opId = input?.operationId;
  if (
    isFurnitureId(opId) && (
      (isPlainObject(normalized.operations) && Object.hasOwn(normalized.operations, opId)) ||
      (isPlainObject(normalized.receipts?.operations) && Object.hasOwn(normalized.receipts.operations, opId))
    )
  ) {
    return {
      ok: false,
      code: 'duplicate-operation',
      error: 'duplicate-operation',
      snapshot: normalized,
      effects: [],
    };
  }
  const ledger = toFurnitureLedger(normalized, input?.nowMs);
  const res = coreFn(ledger, input);
  if (!res.ok) {
    return {
      ok: false,
      code: res.code,
      error: res.error ?? res.code,
      snapshot: normalized,
      effects: [],
      ...(res.conflictId !== undefined ? { conflictId: res.conflictId } : {}),
    };
  }
  const nextState = applyFurnitureLedger(normalized, res.snapshot, ledger);
  const { ok: _ok, code: _code, snapshot: _snap, ...details } = res;
  const effect = { type: effectType, ...(input?.homeId ? { homeId: input.homeId } : {}), ...details };
  return {
    ...economyResult(C.OK, nextState, [effect]),
    ...details,
  };
}

function readHomePlacements(state, homeId) {
  const read = readEconomyState(state, { includeLedger: true });
  if (!read.ok) return read;
  const normalized = read.snapshot;
  if (!housingSpec(homeId)) {
    return {
      ok: false,
      code: 'unknown-home',
      error: 'unknown-home',
      homeId: homeId ?? null,
      placements: {},
      list: [],
      snapshot: normalized,
      effects: [],
    };
  }
  const rawPlacements = normalized.homes?.[homeId]?.furniturePlacements;
  const placements = isPlainObject(rawPlacements) ? clonePlain(rawPlacements) : {};
  const list = Object.entries(placements).map(([instanceId, record]) => ({ instanceId, ...record }));
  return {
    ...economyResult(C.OK, normalized),
    homeId,
    placements,
    list,
  };
}

export function commitCityLifeDebit(store, input, indexedDB) {
  return commitCityLife(store, state => debitCityLife(state, input));
}

export function commitFoodOrder(store, { operationId, order, playerPosition, kind }, indexedDB) {
  if (!['milk-tea', 'noodles', 'night-market'].includes(kind)) return Promise.resolve(economyResult(C.INVALID_ID));
  return commitCityLife(store, state => debitFoodOrder(state, { operationId, order, playerPosition, kind }));
}

export function commitNightMarketPickup(store, input) {
  const { operationId, action, playerPosition, handsFull, stallId, spotId, anchorId } = input ?? {};
  return commitCityLife(store, state => updateNightMarketPickup(state, {
    operationId,
    action,
    playerPosition,
    handsFull,
    ...(stallId !== undefined ? { stallId } : {}),
    ...(spotId !== undefined ? { spotId } : {}),
    ...(anchorId !== undefined ? { anchorId } : {}),
  }));
}

export function commitDriverOrderSettlement(store, receipt, actorId) {
  return commitCityLife(store, state => settleDriverOrder(state, receipt, actorId));
}

export function commitNoodleShiftPay(store, receipt, actorId) {
  return commitCityLife(store, state => creditNoodleShift(state, receipt, actorId));
}

function runNightMarketRushSettlement(state, input) {
  const read = readEconomyState(state, { includeLedger: true });
  if (!read.ok) return read;
  const normalized = read.snapshot;
  const currentCents = Number.isSafeInteger(normalized.nightMarketRushCents) ? normalized.nightMarketRushCents : 0;
  const opts = typeof input === 'string'
    ? { operationId: input }
    : (isPlainObject(input) ? input : null);
  if (!opts) {
    return {
      ...economyResult(C.INVALID_ID, normalized, []),
      creditedYuan: 0,
      wholeYuan: 0,
      creditedCents: 0,
      pendingCents: currentCents,
    };
  }

  const { operationId, now, reason, meta } = opts;
  const settled = settleNightMarketRushRewardCore(normalized, operationId);
  if (!settled.ok) {
    return {
      ...economyResult(settled.code, normalized, []),
      error: settled.error ?? settled.code,
      creditedYuan: 0,
      wholeYuan: 0,
      creditedCents: 0,
      pendingCents: currentCents,
    };
  }

  if (settled.replayed) {
    return {
      ...economyResult(C.OK, normalized, []),
      replayed: true,
      creditedYuan: 0,
      wholeYuan: 0,
      creditedCents: 0,
      pendingCents: settled.pendingCents,
      rewardYuan: 0,
      reward: settled.reward,
    };
  }

  let finalSnapshot = settled.snapshot;
  let creditedYuan = 0;
  let receipt = null;
  if (settled.wholeYuan > 0) {
    const bonusMeta = {
      ...(isPlainObject(meta) ? meta : {}),
      ticketId: settled.reward.ticketId,
      waveId: settled.reward.waveId,
      creditedCents: settled.creditedCents,
      pendingCents: settled.pendingCents,
    };
    const bonus = creditWholeYuanBonus(settled.snapshot, {
      operationId,
      amountYuan: settled.wholeYuan,
      reason: typeof reason === 'string' && reason.trim() ? reason : '夜市爆单加奖',
      meta: bonusMeta,
      ...(now !== undefined ? { now } : {}),
    });
    if (!bonus.ok) {
      return {
        ...economyResult(bonus.code, normalized, []),
        creditedYuan: 0,
        wholeYuan: 0,
        creditedCents: 0,
        pendingCents: currentCents,
      };
    }
    finalSnapshot = bonus.snapshot;
    creditedYuan = bonus.creditedYuan;
    receipt = bonus.receipt ?? null;
  }

  return {
    ...economyResult(C.OK, finalSnapshot, []),
    replayed: false,
    creditedYuan,
    wholeYuan: settled.wholeYuan,
    creditedCents: settled.creditedCents,
    pendingCents: settled.pendingCents,
    rewardYuan: settled.creditedYuan,
    reward: settled.reward,
    ...(receipt ? { receipt } : {}),
  };
}

function commitCityLife(store, update) {
  const run = cityLifeTransactions.get(store);
  return run ? run('readwrite', update) : Promise.resolve(economyResult(C.DB_UNAVAILABLE));
}

function connect(options) {
  return new Promise(resolve => {
    try {
      const indexedDB = Object.hasOwn(options, 'indexedDB') ? options.indexedDB : globalThis.indexedDB;
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      let blocked = false;
      request.onblocked = () => {
        blocked = true;
        resolve(null);
      };
      request.onupgradeneeded = () => {
        try {
          if (blocked) request.transaction.abort();
          else request.result.createObjectStore(STORE_NAME);
        } catch {
          request.transaction.abort();
        }
      };
      request.onerror = () => resolve(null);
      request.onsuccess = () => {
        const db = request.result;
        if (blocked) db.close();
        else resolve(db);
      };
    } catch {
      resolve(null);
    }
  });
}

function transact(db, mode, update) {
  return new Promise(resolve => {
    let transaction;
    try {
      transaction = db.transaction(STORE_NAME, mode);
    } catch {
      resolve(economyResult(C.DB_UNAVAILABLE));
      return;
    }

    let result;
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => resolve(economyResult(C.TRANSACTION_ABORTED));
    try {
      const ledger = transaction.objectStore(STORE_NAME);
      const request = ledger.get(LEDGER_KEY);
      request.onsuccess = () => {
        try {
          const state = request.result === undefined ? createEconomyState() : request.result;
          result = update(state);
          // The ledger includes the wallet, assets, orders and dedupe receipts.
          // Enqueue its replacement while the readwrite transaction is active.
          if (mode === 'readwrite' && result.ok && !result.replayed) {
            if (request.result !== undefined && state.schemaVersion !== result.snapshot.schemaVersion) {
              result.snapshot.legacySnapshot = state;
            }
            ledger.put(result.snapshot, LEDGER_KEY);
          }
        } catch {
          transaction.abort();
        }
      };
    } catch {
      transaction.abort();
    }
  });
}

// options.indexedDB can supply a native-compatible adapter.
// All methods except close return a promise. A drink use with another target is a gift.
export function openEconomyStore(options = {}) {
  const { deliveryWorld, canMountScooter, canMountVehicle, pricingContext } = options;
  let closed = false;
  let connection;
  const listeners = new Set();
  const ready = connect(options).then(db => {
    if (!db) return;
    if (closed) {
      db.close();
      return;
    }
    connection = db;
    db.onversionchange = db.onclose = () => {
      connection = undefined;
      db.close();
    };
  });

  function notify(result) {
    for (const listener of [...listeners]) {
      try {
        listener(result);
      } catch {
        // Isolate subscriber errors so persisted commits stay reliable.
      }
    }
  }

  async function run(mode, update) {
    await ready;
    if (closed) return economyResult(C.STORE_CLOSED);
    if (!connection) return economyResult(C.DB_UNAVAILABLE);
    const result = await transact(connection, mode, update);
    if (mode === 'readwrite' && result?.ok && !result.replayed && listeners.size > 0) {
      notify(result);
    }
    return result;
  }

  const store = {
    snapshot: () => run('readonly', state => readEconomyState(state, { includeLedger: true })),
    settle: completedActivity => run('readwrite', state => settle(state, completedActivity)),
    purchase: input => run('readwrite', state => purchase(state, input,
      input?.pricingContext ?? pricingContext)),
    use: input => run('readwrite', state => use(state, input)),
    equip: input => run('readwrite', state => equip(state, input)),
    beginFishingCast: input => run('readwrite', state => beginFishingCast(state, input)),
    keepCatch: input => run('readwrite', state => keepCatch(state, input)),
    releaseCatch: input => run('readwrite', state => releaseCatch(state, input)),
    sellCatch: input => run('readwrite', state => sellCatch(state, input,
      input?.pricingContext ?? pricingContext)),
    selectFishingGear: input => run('readwrite', state => selectFishingGear(state, input)),
    equipVehiclePart: input => run('readwrite', state => equipVehiclePart(state, input)),
    // The mount callback checks world feasibility synchronously. Publish the mount after commit.
    beginVehicleRide: input => input?.kind === 'bike'
      ? Promise.resolve(beginVehicleRide(null, input))
      : run('readwrite', state => beginVehicleRide(state, input,
        canMountVehicle ?? (input?.kind === 'scooter' ? canMountScooter : undefined))),
    endVehicleRide: input => run('readwrite', state => endVehicleRide(state, input)),
    beginDelivery: input => run('readwrite', state => beginDelivery(state, input, deliveryWorld)),
    advanceDelivery: input => run('readwrite', state => advanceDelivery(state, input, deliveryWorld)),
    completeDelivery: input => run('readwrite', state => completeDelivery(state, input, deliveryWorld)),
    cancelDelivery: input => run('readwrite', state => cancelDelivery(state, input)),
    close() {
      closed = true;
      listeners.clear();
      connection?.close();
      connection = undefined;
      return economyResult(C.OK);
    },
  };
  // Preserve enumeration of the original store API for existing callers.
  cityLifeTransactions.set(store, run);
  return Object.freeze(Object.defineProperties(store, {
    signHousingContract: { value: input => run('readwrite', state => signHousingContract(state, input)) },
    endHomeLease: { value: input => run('readwrite', state => endHomeLease(state, input)) },
    setHomeSpawn: { value: input => run('readwrite', state => setHomeSpawn(state, input)) },
    refreshHousingLeases: { value: nowMs => run('readwrite', state => refreshHousingLeases(state, nowMs)) },
    updatePrivateGarage: { value: (action, input) => run('readwrite', state => updatePrivateGarage(state, action, input)) },
    startSharedRide: { value: input => run('readwrite', state => startSharedRide(state, input)) },
    settleSharedRide: { value: input => run('readwrite', state => settleSharedRide(state, input)) },
    startTestDrive: { value: input => run('readwrite', state => startTestDrive(state, input)) },
    rentVehicle: { value: input => run('readwrite', state => rentVehicle(state, input,
      input?.pricingContext ?? pricingContext)) },
    tradeInVehicle: { value: input => run('readwrite', state => tradeInVehicle(state, input)) },
    buyFurniture: {
      value: input => run('readwrite', state => runFurnitureUpdate(state, 'furniture-bought', buyFurnitureCore, input)),
    },
    placeFurniture: {
      value: input => run('readwrite', state => runFurnitureUpdate(state, 'furniture-placed', placeFurnitureCore, input)),
    },
    moveFurniture: {
      value: input => run('readwrite', state => runFurnitureUpdate(state, 'furniture-moved', moveFurnitureCore, input)),
    },
    removeFurniture: {
      value: input => run('readwrite', state => runFurnitureUpdate(state, 'furniture-removed', removeFurnitureCore, input)),
    },
    interactWithFurniture: {
      value: input => run('readwrite', state => runFurnitureUpdate(state, 'furniture-interacted', interactWithFurnitureCore, input)),
    },
    getHomePlacements: {
      value: homeId => run('readonly', state => readHomePlacements(state, homeId)),
    },
    settleNightMarketRushReward: {
      value: input => run('readwrite', state => runNightMarketRushSettlement(state, input)),
    },
    subscribe: {
      value: listener => {
        if (typeof listener !== 'function') throw new TypeError('listener must be a function');
        if (!closed) listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    },
  }));
}

export const createEconomyStore = openEconomyStore;
