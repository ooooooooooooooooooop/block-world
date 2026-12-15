import {
  beginFishingCast, createEconomyState, ECONOMY_CODES, economyResult, equip, keepCatch,
  purchase, readEconomyState, releaseCatch, selectFishingGear, sellCatch, settle, use,
} from './economy-core.mjs';

const DB_NAME = 'block-changsha-economy-offline';
const DB_VERSION = 1;
const STORE_NAME = 'ledger';
const LEDGER_KEY = 'offline';
const C = ECONOMY_CODES;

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
          if (mode === 'readwrite' && result.ok) ledger.put(result.snapshot, LEDGER_KEY);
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

  return Object.freeze({
    snapshot: () => run('readonly', readEconomyState),
    settle: completedActivity => run('readwrite', state => settle(state, completedActivity)),
    purchase: input => run('readwrite', state => purchase(state, input)),
    use: input => run('readwrite', state => use(state, input)),
    equip: input => run('readwrite', state => equip(state, input)),
    beginFishingCast: input => run('readwrite', state => beginFishingCast(state, input)),
    keepCatch: input => run('readwrite', state => keepCatch(state, input)),
    releaseCatch: input => run('readwrite', state => releaseCatch(state, input)),
    sellCatch: input => run('readwrite', state => sellCatch(state, input)),
    selectFishingGear: input => run('readwrite', state => selectFishingGear(state, input)),
    close() {
      closed = true;
      connection?.close();
      connection = undefined;
      return economyResult(C.OK);
    },
  });
}
