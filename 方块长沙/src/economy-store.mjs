import {
  advanceDelivery, beginDelivery, beginFishingCast, beginVehicleRide, cancelDelivery, completeDelivery,
  createEconomyState, creditNoodleShift, debitCityLife, debitFoodOrder, ECONOMY_CODES, economyResult,
  endVehicleRide, equip, equipVehiclePart, keepCatch,
  purchase, readEconomyState, releaseCatch, rentVehicle, selectFishingGear, sellCatch, settle, settleSharedRide,
  startSharedRide, startTestDrive, tradeInVehicle, updateNightMarketPickup, use,
  endHomeLease, refreshHousingLeases, setHomeSpawn, settleDriverOrder, signHousingContract, updatePrivateGarage,
} from './economy-core.mjs';
import { isOfflineNoodleSettlement } from './noodle-shop.mjs';

const DB_NAME = 'block-changsha-economy-offline';
const DB_VERSION = 1;
const STORE_NAME = 'ledger';
const LEDGER_KEY = 'offline';
const C = ECONOMY_CODES;
const cityLifeTransactions = new WeakMap();

export function commitCityLifeDebit(store, input, indexedDB) {
  return commitCityLife(store, state => debitCityLife(state, input));
}

export function commitFoodOrder(store, { operationId, order, playerPosition, kind }, indexedDB) {
  if (!['milk-tea', 'noodles', 'night-market'].includes(kind)) return Promise.resolve(economyResult(C.INVALID_ID));
  return commitCityLife(store, state => debitFoodOrder(state, { operationId, order, playerPosition, kind }));
}

export function commitNightMarketPickup(store, input) {
  return commitCityLife(store, state => updateNightMarketPickup(state, input));
}

export function commitDriverOrderSettlement(store, receipt) {
  if (receipt?.ledgerScope !== 'offline') return Promise.resolve(economyResult(C.INVALID_OUTCOME));
  return commitCityLife(store, state => settleDriverOrder(state, receipt));
}

export function commitNoodleShiftPay(store, receipt, indexedDB) {
  if (!isOfflineNoodleSettlement(receipt)) return Promise.resolve(economyResult(C.INVALID_OUTCOME));
  return commitCityLife(store, state => creditNoodleShift(state, receipt));
}

function commitCityLife(store, update) {
  // Legacy callers can keep passing their adapter as argument three. The
  // supplied store owns the connection, including its adapter and lifetime.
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

// options.indexedDB can supply a native-compatible adapter. The namespace is fixed.
// All methods except close return a promise. A drink use with another target is a gift.
export function openEconomyStore(options = {}) {
  const { deliveryWorld, canMountScooter, canMountVehicle, pricingContext } = options;
  let closed = false;
  let connection;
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

  async function run(mode, update) {
    await ready;
    if (closed) return economyResult(C.STORE_CLOSED);
    if (!connection) return economyResult(C.DB_UNAVAILABLE);
    return transact(connection, mode, update);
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
  }));
}
