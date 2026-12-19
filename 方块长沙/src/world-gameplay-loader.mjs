// Concurrent-deduplicated lazy loader for post-welcome pure gameplay subsystems.
// These modules are not needed during welcomePreview / welcomeLite rendering and are
// hydrated on leaving the welcome screen (setWelcomePreview(false)) or on first spawn hydrate.

export const FISHING_ACTIVE_PHASES = Object.freeze([
  'charging',
  'casting',
  'waiting',
  'biting',
  'fighting',
  'caught',
]);

let cachedModules = null;
let loadPromise = null;
const listeners = new Set();

export function isWorldGameplayModulesLoaded() {
  return cachedModules !== null;
}

export function getWorldGameplayModules() {
  return cachedModules;
}

export function onWorldGameplayModulesLoaded(callback) {
  if (typeof callback !== 'function') return () => {};
  if (cachedModules) {
    callback(cachedModules);
    return () => {};
  }
  listeners.add(callback);
  return () => {
    listeners.delete(callback);
  };
}

export function ensureWorldGameplayModules() {
  if (cachedModules) return Promise.resolve(cachedModules);
  if (!loadPromise) {
    loadPromise = Promise.all([
      import('./npc-dialogue.mjs'),
      import('./old-street-stalls.mjs'),
      import('./fishing-visuals.mjs'),
      import('./street-orders.mjs'),
      import('./street-tricks.mjs'),
      import('./street-toys.mjs'),
    ])
      .then(([npcDialogue, oldStreetStalls, fishingVisuals, streetOrders, streetTricks, streetToys]) => {
        cachedModules = Object.freeze({
          representativePlaceAt: npcDialogue.representativePlaceAt,
          createOldStreetStalls: oldStreetStalls.createOldStreetStalls,
          createFishingVisuals: fishingVisuals.createFishingVisuals,
          createStreetOrders: streetOrders.createStreetOrders,
          createStreetTricks: streetTricks.createStreetTricks,
          createStreetHorn: streetToys.createStreetHorn,
          createStreetToys: streetToys.createStreetToys,
        });
        for (const cb of [...listeners]) {
          listeners.delete(cb);
          try {
            cb(cachedModules);
          } catch {
            // Isolate listener errors so other subscribers still hydrate.
          }
        }
        return cachedModules;
      })
      .catch(err => {
        loadPromise = null;
        throw err;
      });
  }
  return loadPromise;
}

// Test helper: reset loader cache between isolated unit tests.
export function __resetWorldGameplayLoaderForTests() {
  cachedModules = null;
  loadPromise = null;
  listeners.clear();
}
