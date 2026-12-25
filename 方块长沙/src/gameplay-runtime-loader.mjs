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

export function loadGameHud() {
  return loadOnce('game-hud', () => import('./game-hud.mjs'));
}

// Only the HUD is approved for entry warming. One shared key keeps even
// overlapping warm-ups below the two-import limit and lets entry join it.
export async function warmEntryModules({
  connection = globalThis.navigator?.connection,
  saveData = connection?.saveData,
  effectiveType = connection?.effectiveType,
  hidden = globalThis.document?.hidden,
} = {}) {
  if (saveData) return {status: 'skipped', reason: 'saveData'};
  if (hidden) return {status: 'skipped', reason: 'hidden'};
  if (['slow-2g', '2g', '3g'].includes(effectiveType)) {
    return {status: 'skipped', reason: 'weak-network'};
  }

  try {
    await loadGameHud();
    return {status: 'ready', key: 'game-hud'};
  } catch (error) {
    // loadOnce has evicted the rejection. Foreground callers still see it.
    return {status: 'failed', key: 'game-hud', retryable: true, error};
  }
}

export function loadEconomyUi() {
  return loadOnce('economy-ui', () => import('./economy-ui.mjs'));
}

export function loadEconomyCore() {
  return loadOnce('economy-core', () => import('./economy-core.mjs'));
}

export function loadScooterSession() {
  return loadOnce('scooter-session', () => import('./scooter-session.mjs'));
}

export function loadHudMotionA11y() {
  return loadOnce('hud-motion-a11y', () => import('./hud-motion-a11y.mjs'));
}

export function loadHousingCatalog() {
  return loadOnce('housing-catalog', () => import('./housing-catalog.mjs'));
}

export function loadDeliveryRoutes() {
  return loadOnce('delivery-routes', () => import('./delivery-routes.mjs'));
}

export function loadStoryQuests() {
  return loadOnce('story-quests', () => import('./story-quests.mjs'));
}

export function loadPhotoScoring() {
  return loadOnce('photo-scoring', () => import('./photo-scoring.mjs'));
}

export function loadPoiVisualsMod() {
  return loadOnce('poi-visuals', () => import('./poi-visuals.mjs'));
}

export function loadAudioGuideV2() {
  return loadOnce('audio-guide-v2', () => import('./audio-guide-v2.mjs'));
}

export function loadCityStories() {
  return loadOnce('city-stories', () => import('./city-stories.mjs'));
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
    loadGameHud(),
    loadEconomyUi(),
    loadEconomyCore(),
    loadScooterSession(),
    loadHudMotionA11y(),
    loadHousingCatalog(),
    loadDeliveryRoutes(),
    loadStoryQuests(),
    loadPhotoScoring(),
    loadPoiVisualsMod(),
    loadAudioGuideV2(),
    loadCityStories(),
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
    gameHud,
    economyUi,
    economyCore,
    scooterSession,
    hudMotionA11y,
    housingCatalog,
    deliveryRoutes,
    storyQuests,
    photoScoring,
    poiVisualsMod,
    audioGuideV2,
    cityStories,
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
    gameHud,
    economyUi,
    economyCore,
    scooterSession,
    hudMotionA11y,
    housingCatalog,
    deliveryRoutes,
    storyQuests,
    photoScoring,
    poiVisualsMod,
    audioGuideV2,
    cityStories,
  }));
}
