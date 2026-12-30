// Build injects a content fingerprint for the offline shell.
const VERSION = 'development';
const SMALL_SHELL = false;
const cacheVersion = VERSION === 'development' ? 'development-14' : VERSION;
const scope = new URL(self.registration.scope);
const prefix = scope.pathname === '/' ? 'bw-' : `bw-scope:${encodeURIComponent(scope.pathname)}:`;
const SHELL = prefix + 'shell-' + cacheVersion;
const DATA = prefix + 'data-' + cacheVersion;
const MEDIA = prefix + 'media-' + cacheVersion;
const DATA_BYTES = 300 * 1024 * 1024;
const MEDIA_BYTES = 150 * 1024 * 1024;
const stampVisualIds = [
  'cs-a-2025-0014', 'cs-a-2025-0017', 'cs-a-2025-0022', 'cs-a-2025-0023', 'cs-a-2025-0051',
  'cs-a-2025-0052', 'cs-a-2025-0068', 'cs-a-2025-0120', 'cs-a-2025-0219', 'cs-a-2025-0231',
  'cs-a-2025-0232', 'cs-a-2025-0233', 'cs-a-2025-0251', 'cs-prd-04272c9c79', 'cs-prd-2771a121b4',
  'cs-prd-3377ea4fb8', 'cs-prd-4612f9c845', 'cs-prd-4bedd46839', 'cs-prd-5e5f29b166', 'cs-prd-65a73941e5',
  'cs-prd-70eee17876', 'cs-prd-70f6972909', 'cs-prd-713a4d0628', 'cs-prd-738ac9ea06', 'cs-prd-7b295601e3',
  'cs-prd-7e7dbeef49', 'cs-prd-884c9c0cc8', 'cs-prd-8fd28c3acb', 'cs-prd-94383b3f5e', 'cs-prd-bfcf83fa87',
  'cs-prd-c0042e3c70', 'cs-prd-c348ba0aff', 'cs-prd-d54d76d804', 'cs-prd-e4f8ac08be', 'cs-prd-ea5ea0dc05',
  'cs-prd-fccc3ef517', 'cs-prd-fdf01f852b', 'photo-heiwado', 'photo-ifs-pair',
];
const shellPaths = [
  './', './styles.css', './manifest.webmanifest',
  // Unbuilt development server fallback; build replaces the entire array.
  .../* buildModules */ ['./src/app.mjs','./src/pwa.mjs','./src/city-context.mjs','./src/spawn-presets.mjs','./src/entry-intent.mjs','./src/room-invitation.mjs','./src/profile-portable.mjs','./src/core/character-profile-contract.mjs','./src/online-client.mjs',
  './src/chunk-streaming.mjs',
  './src/chunk-worker.mjs', './src/chunk-pipeline.mjs', './src/chunk-geometry-kernel.mjs',
  './src/indoor-residency.mjs', './src/district-registry.mjs',
  './src/frame-budget.mjs', './src/frame-metrics.mjs',
  './src/spatial-grid.mjs', './src/frame-context.mjs',
  './src/render-pages.mjs', './src/render-batches.mjs', './src/resource-pool.mjs', './src/shadow-pass.mjs',
  './src/motion.mjs', './src/scenic-static-batches.mjs', './src/shared-people-visuals.mjs',
  './src/startup-scheduler.mjs',
  './src/world-render-policy.mjs',
  './src/i18n.mjs', './src/i18n-en.mjs',
  './src/player-appearance.mjs', './src/player-preview.mjs', './src/app-character-creator.mjs',
  './src/character-creator-v2.mjs', './src/character-freedom.mjs', './src/character-decal.mjs',
  './src/character-pixel-editor.mjs', './src/phone-catalog.mjs', './src/smartphone-os.mjs',
  './src/phone-app-features.mjs',
  './src/story-quests.mjs', './src/photo-scoring.mjs',
  './src/photo-filters.mjs', './src/custom-postcard.mjs', './src/game-hud.mjs',
  './src/postcard-zip.mjs', './src/contact-shadows.mjs', './src/height-river-fog.mjs',
  './src/canopy-foliage.mjs', './src/ambient-life.mjs', './src/eye-level-streetscape.mjs',
  './src/voxel-vehicles.mjs', './src/voxel-wedge.mjs',
  './src/streetscape-clearance.mjs', './src/streetscape-materials.mjs', './src/rain-impact-fx.mjs',
  './src/street-life.mjs', './src/food-play.mjs', './src/food-purchase-handoff.mjs', './src/river-play.mjs',
  './src/building-assets.mjs', './src/character.mjs', './src/character-food-props.mjs', './src/pixel-surfaces.mjs',
  './src/fishing-catalog.mjs', './src/fish-market.mjs', './src/fishing-visuals.mjs',
  './src/economy-core.mjs', './src/economy-store.mjs', './src/economy-catalog.mjs', './src/economy-ui.mjs', './src/order-sheet-ui.mjs',
  './src/changsha-building-interiors.mjs', './src/changsha-milktea.mjs', './src/noodle-shop.mjs',
  './src/activity-coordinator.mjs', './src/overlay-manager.mjs',
  './src/driver-session.mjs', './src/housing-catalog.mjs', './src/home-furniture.mjs', './src/garage-runtime.mjs', './src/beta-diagnostics.mjs',
  './src/venue-registry.mjs', './src/venue-runtime.mjs', './src/venue-interior-polish.mjs', './src/npc-venue-activities.mjs', './src/night-market.mjs',
  './src/street-orders.mjs', './src/street-tricks.mjs', './src/street-toys.mjs', './src/street-toy-visuals.mjs',
  './src/scooter-contract.mjs', './src/scooter-model.mjs', './src/scooter-session.mjs',
  './src/bike-model.mjs', './src/bike-motion.mjs',
  './src/vehicle-contract.mjs', './src/vehicle-motion.mjs', './src/vehicle-models.mjs', './src/vehicle-feedback-fx.mjs',
  './src/rental-shop.mjs', './src/taxi-service.mjs', './src/browser-crypto.mjs',
  './src/dealership-world.mjs', './src/taxi-ride-session.mjs', './src/fashion-barber.mjs',
  './src/delivery-contract.mjs', './src/delivery-routes.mjs', './src/delivery.mjs',
  './src/world-emote-pis-bridge.mjs', './src/world-ambient-transit-bridge.mjs',
  './src/world/retail-classifier.mjs', './src/r17-hospital-layout.mjs',
  './src/r17-offers.mjs', './src/walk-safety.mjs',
  './vendor/three/three.module.js', './vendor/three/three.core.js',
  './vendor/three/addons/utils/BufferGeometryUtils.js',
  ],
  './data/street-life.json',
  './data/road-dimensions.json', './data/road-profiles.json',
  './assets/ui/icon-192.png', './assets/ui/icon-512.png',
  './assets/ui/home/landscape.webp', './assets/ui/home/portrait.webp',
  './assets/ui/welcome-cover.webp',
  // The app mounts these images during boot. Lazy image requests may start
  // after the first visit's neighborhood has already finished loading.
  './assets/ui/banners/houhu-art-park.webp', './assets/ui/banners/hunan-botanical.webp',
  './assets/ui/banners/meixi-lake.webp', './assets/ui/banners/orange-isle.webp',
  './assets/ui/banners/yanghu-wetland.webp', './assets/ui/banners/yuelu-mountain.webp',
  ...stampVisualIds.flatMap(id => [`./assets/ui/silhouettes/${id}.webp`, `./assets/ui/stamps/${id}.webp`]),
];
// Room modules are requested on explicit join and cached through the src route.
const lazyRoomModules = new Set([
  './src/room-protocol.mjs', './src/multiplayer-client.mjs', './src/multiplayer-peers.mjs', './src/ride-challenge.mjs',
]);
const shellUrls = new Set(shellPaths.filter(path => !lazyRoomModules.has(path)).map(path => new URL(path, scope).href));
// Static visitors cache the rest of the app as it loads. No world data or
// optional media should be downloaded just to install the worker.
const installUrls = SMALL_SHELL ? ['./','./styles.css','./manifest.webmanifest',
  .../* publicEntries */ [],
  './assets/ui/icon-192.png','./assets/ui/icon-512.png',
  './assets/ui/home/landscape.webp','./assets/ui/home/portrait.webp',
].map(path => new URL(path,scope).href) : shellUrls;
const entry = scope.href;

function classify(url, navigation = false) {
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  const path = url.pathname.slice(scope.pathname.length);
  let decodedPath;
  try { decodedPath = decodeURIComponent(path); } catch { return; }
  if (/^(?:city|health)(?:\/|$)/i.test(decodedPath)) return;
  if (/(?:^|\/)(?:v1|accounts?|[^/]*ticket[^/]*|__game_[^/]*|__stage7_[^/]*)(?:\/|$)/i.test(decodedPath)) return;
  if ([...url.searchParams.keys()].some(key => /ticket|token|session|account/i.test(key))) return;
  if (path === '' || path === 'index.html') return {name: SHELL, key: entry, navigation: true};
  if (navigation) return {name: SHELL, key: url.href, navigation: true};
  const key = url.href;
  if (shellUrls.has(key)) return {name: SHELL, key};
  if (SMALL_SHELL && path.startsWith('assets/bundles/')) return;
  if (/^(?:src\/.*\.mjs|data\/(?!raw\/).*\.(?:json|geojson)|(?:assets|vendor)\/.+)$/.test(path)) {
    if(path.startsWith('src/') || path.startsWith('vendor/'))return {name:SHELL,key};
    return {name:path.startsWith('data/') ? DATA : MEDIA, key};
  }
}

const cacheable = response => response.status === 200 && !response.redirected &&
  !response.headers.has('Content-Range');

const openCaches = new Map();
function openCache(name) {
  let promise = openCaches.get(name);
  if (!promise) {
    promise = caches.open(name).catch(error => {
      if (openCaches.get(name) === promise) openCaches.delete(name);
      throw error;
    });
    openCaches.set(name, promise);
  }
  return promise;
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const responses = await Promise.all([...installUrls].map(async url => {
      const response = await fetch(url, {cache: 'reload'});
      if (!cacheable(response)) throw new Error('Incomplete offline shell');
      return [url, response];
    }));
    const cache = await openCache(SHELL);
    try {
      await Promise.all(responses.map(([url, response]) => cache.put(url, response)));
    } catch (error) {
      openCaches.delete(SHELL);
      throw error;
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const obsolete = (await caches.keys()).filter(name =>
      name.startsWith(prefix) && /^(shell|runtime|media|data)-/.test(name.slice(prefix.length)) &&
      ![SHELL,DATA,MEDIA].includes(name));
    await Promise.all(obsolete.map(name => caches.delete(name)));
    openCaches.clear();
    if (batchDepth === 0 && queuedTotal === 0) clearCachedQuota();
    await self.clients.claim();
  })());
});

// Map insertion order records access order. Persist it across worker restarts
// separately from response bodies, preserving response URLs and headers.
const indexes = new Map();
const dirty = new Set();
const queued = new Map();
let queuedTotal = 0;
let batchDepth = 0;
let cachedQuota;
let hasCachedQuota = false;
let pending = Promise.resolve();

function clearCachedQuota() {
  cachedQuota = undefined;
  hasCachedQuota = false;
}

async function readBudget(name, forceFresh = false) {
  const cap = name === DATA ? DATA_BYTES : MEDIA_BYTES;
  const scale = name === DATA ? .5 : .25;
  const storage = self.navigator?.storage;
  if (typeof storage?.estimate !== 'function') {
    clearCachedQuota();
    return {budget: cap, fromCache: false};
  }
  let quota;
  let fromCache = false;
  if (!forceFresh && hasCachedQuota && (batchDepth > 0 || queuedTotal > 0)) {
    quota = cachedQuota;
    fromCache = true;
  } else {
    try {
      quota = (await storage.estimate())?.quota;
      if (batchDepth > 0 || queuedTotal > 0) {
        cachedQuota = quota;
        hasCachedQuota = true;
      } else {
        clearCachedQuota();
      }
    } catch {
      clearCachedQuota();
      return {budget: cap, fromCache: false};
    }
  }
  const budget = Number.isFinite(quota) ? Math.min(cap, Math.floor(quota * scale)) : cap;
  return {budget, fromCache};
}

async function flushIndex(name) {
  if (!dirty.has(name)) return;
  const index = indexes.get(name);
  if (!index) {
    dirty.delete(name);
    return;
  }
  const metadata = await openCache(SHELL);
  const id = new URL('__lru/' + name, scope).href;
  try {
    await metadata.put(id, new Response(JSON.stringify([...index])));
  } catch (error) {
    openCaches.delete(SHELL);
    throw error;
  }
  dirty.delete(name);
}

function flushDirtyQueued() {
  const job = pending.then(async () => {
    if (batchDepth > 0) return;
    if (queuedTotal === 0) clearCachedQuota();
    for (const name of [...dirty]) {
      if (batchDepth > 0) break;
      await flushIndex(name);
    }
  });
  pending = job.catch(() => {});
  return job;
}

function record(cache, target, response) {
  if (target.name === SHELL) {
    if (!response) return Promise.resolve();
    return openCache(SHELL).then(activeCache => activeCache.put(target.key, response)).catch(error => {
      openCaches.delete(SHELL);
      throw error;
    });
  }
  const {name, key} = target;
  queued.set(name, (queued.get(name) || 0) + 1);
  queuedTotal++;
  const job = pending.then(async () => {
    let failed = false;
    let jobError;
    try {
      const activeCache = await openCache(name);
      const metadata = await openCache(SHELL);
      const id = new URL('__lru/' + name, scope).href;
      let index = indexes.get(name);
      if (!index) {
        const saved = await metadata.match(id);
        index = new Map(saved ? await saved.json() : []);
        const keys = new Set((await activeCache.keys()).map(request => request.url ?? request));
        let repaired = false;
        for (const url of index.keys()) {
          if (!keys.has(url)) {
            index.delete(url);
            repaired = true;
          }
        }
        for (const url of keys) {
          if (!index.has(url)) {
            const item = await activeCache.match(url);
            if (item) {
              index.set(url, (await item.arrayBuffer()).byteLength);
              repaired = true;
            }
          }
        }
        indexes.set(name, index);
        if (repaired) dirty.add(name);
      }
      let {budget, fromCache} = await readBudget(name, false);
      const size = response ? (await response.clone().arrayBuffer()).byteLength : index.get(key);
      if (size === undefined) return;
      let sum = 0;
      let tailKey;
      for (const [url, n] of index) {
        sum += n;
        tailKey = url;
      }
      const existingSize = index.get(key);
      let bytes = sum - (existingSize ?? 0) + size;
      if (fromCache && (size > budget || bytes > budget)) {
        ({budget} = await readBudget(name, true));
      }
      if (size > budget) {
        await activeCache.delete(key);
        index.delete(key);
        dirty.add(name);
      } else if (bytes > budget) {
        for (const [url, n] of index) {
          if (bytes <= budget) break;
          if (url === key) continue;
          await activeCache.delete(url);
          index.delete(url);
          dirty.add(name);
          bytes -= n;
        }
        if (response) await activeCache.put(key, response);
        index.delete(key);
        index.set(key, size);
        dirty.add(name);
      } else if (response) {
        await activeCache.put(key, response);
        if (tailKey !== key || existingSize !== size) {
          index.delete(key);
          index.set(key, size);
          dirty.add(name);
        }
      } else if (tailKey !== key) {
        index.delete(key);
        index.set(key, size);
        dirty.add(name);
      }
    } catch (error) {
      failed = true;
      jobError = error;
      clearCachedQuota();
      openCaches.delete(name);
      openCaches.delete(SHELL);
    } finally {
      const remaining = (queued.get(name) || 1) - 1;
      if (remaining <= 0) queued.delete(name);
      else queued.set(name, remaining);
      queuedTotal = Math.max(0, queuedTotal - 1);
      if (batchDepth === 0 && queuedTotal === 0) clearCachedQuota();
      let flushError;
      if (((remaining <= 0 && batchDepth === 0) || failed) && dirty.has(name)) {
        try {
          await flushIndex(name);
        } catch (error) {
          flushError = error;
        }
      }
      if (failed) indexes.delete(name);
      if (failed) throw jobError;
      if (flushError) throw flushError;
    }
  });
  pending = job.catch(() => {});
  return job;
}

self.addEventListener('fetch', event => {
  const {request} = event;
  if (request.method !== 'GET' || request.headers.has('Range')) return;
  const target = classify(new URL(request.url), request.mode === 'navigate');
  if (!target) return;
  let writing;
  const response = (async () => {
    let cachePromise = openCache(target.name).catch(() => null);
    const cached = async () => {
      const cache = await cachePromise;
      const hit = await cache?.match(target.key).catch(() => {
        openCaches.delete(target.name);
        cachePromise = null;
        return undefined;
      });
      if (hit) writing = record(cache, target).catch(() => {});
      return hit;
    };
    try {
      if (SMALL_SHELL && target.name === SHELL && !target.navigation) {
        const hit = await cached();
        if (hit) return hit;
      }
      // Revalidate HTML against the network even when the HTTP cache has a copy.
      const fresh = target.navigation ? await fetch(request, {cache: 'no-cache'}) : await fetch(request);
      if (cacheable(fresh)) {
        const copy = fresh.clone();
        writing = (cachePromise ??= openCache(target.name).catch(() => null))
          .then(cache => cache && record(cache, target, copy)).catch(() => {});
      }
      if (fresh.status >= 500) return await cached() ?? fresh;
      return fresh;
    } catch {
      return await cached() ?? Response.error();
    }
  })();
  event.respondWith(response);
  event.waitUntil(response.then(() => writing));
});

self.addEventListener('message', event => {
  if (event.data?.type !== 'seed-offline' || !Array.isArray(event.data.urls)) return;
  event.waitUntil((async () => {
    batchDepth++;
    let flush;
    try {
      const urls = [...new Set(event.data.urls)].slice(0, 4096).values();
      // The first page loaded before control. Recover its completed requests
      // through the browser's HTTP cache, with limited network concurrency.
      await Promise.all(Array.from({length: 4}, async () => {
        for (const value of urls) {
          try {
            const target = classify(new URL(value));
            if (!target) continue;
            const cache = await openCache(target.name);
            let hit;
            try {
              hit = await cache.match(target.key);
            } catch (error) {
              openCaches.delete(target.name);
              throw error;
            }
            if (hit) continue;
            const response = await fetch(target.key);
            if (cacheable(response)) await record(cache, target, response);
          } catch {
            // A disappearing optional resource must not prevent the other writes.
          }
        }
      }));
    } finally {
      batchDepth--;
      if (batchDepth === 0) {
        if (queuedTotal === 0) clearCachedQuota();
        if (dirty.size > 0) flush = flushDirtyQueued();
      }
    }
    if (flush) await flush;
  })().catch(() => {}));
});
