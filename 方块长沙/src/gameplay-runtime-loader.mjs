/**
 * Centralized, coalesced dynamic import() loader for non-welcome gameplay runtime modules.
 * Keeps src/app.mjs static import closure lean while ensuring concurrent callers share a
 * single in-flight import promise and failed imports can be retried cleanly.
 */

const cache = new Map();
const inFlight = new Map();

function loadOnce(key, importer) {
  if (cache.has(key)) return Promise.resolve(cache.get(key));
  if (inFlight.has(key)) return inFlight.get(key);
  const promise = importer()
    .then((mod) => {
      cache.set(key, mod);
      inFlight.delete(key);
      return mod;
    })
    .catch((err) => {
      inFlight.delete(key);
      throw err;
    });
  inFlight.set(key, promise);
  return promise;
}

export function createCoalescedLoader() {
  const localCache = new Map();
  const localInFlight = new Map();
  return function load(key, importer) {
    if (localCache.has(key)) return Promise.resolve(localCache.get(key));
    if (localInFlight.has(key)) return localInFlight.get(key);
    const promise = importer()
      .then((mod) => {
        localCache.set(key, mod);
        localInFlight.delete(key);
        return mod;
      })
      .catch((err) => {
        localInFlight.delete(key);
        throw err;
      });
    localInFlight.set(key, promise);
    return promise;
  };
}

export function getLoadedModule(key) {
  return cache.get(key) ?? null;
}

export function loadMobilitySheetUi() {
  return loadOnce('mobility-sheet-ui', () => import('./mobility-sheet-ui.mjs'));
}

export function loadFashionBarber() {
  return loadOnce('fashion-barber', () => import('./fashion-barber.mjs'));
}

export function loadNightMarket() {
  return loadOnce('night-market', () => import('./night-market.mjs'));
}

export function loadNoodleShop() {
  return loadOnce('noodle-shop', () => import('./noodle-shop.mjs'));
}

export function loadChangshaMilkTea() {
  return loadOnce('changsha-milktea', () => import('./changsha-milktea.mjs'));
}

export function loadFoodPurchaseHandoff() {
  return loadOnce('food-purchase-handoff', () => import('./food-purchase-handoff.mjs'));
}

export function loadPhoneAppFeatures() {
  return loadOnce('phone-app-features', () => import('./phone-app-features.mjs'));
}

export function loadNpcDialogue() {
  return loadOnce('npc-dialogue', () => import('./npc-dialogue.mjs'));
}

export function loadEconomyStore() {
  return loadOnce('economy-store', () => import('./economy-store.mjs'));
}

export function loadGameplayRuntime() {
  return Promise.all([
    loadMobilitySheetUi(),
    loadFashionBarber(),
    loadNightMarket(),
    loadNoodleShop(),
    loadChangshaMilkTea(),
    loadFoodPurchaseHandoff(),
    loadPhoneAppFeatures(),
    loadNpcDialogue(),
    loadEconomyStore(),
  ]).then(([
    mobilitySheetUi,
    fashionBarber,
    nightMarket,
    noodleShop,
    changshaMilkTea,
    foodPurchaseHandoff,
    phoneAppFeatures,
    npcDialogue,
    economyStore,
  ]) => ({
    mobilitySheetUi,
    fashionBarber,
    nightMarket,
    noodleShop,
    changshaMilkTea,
    foodPurchaseHandoff,
    phoneAppFeatures,
    npcDialogue,
    economyStore,
  }));
}
