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
const QUOTA_TTL_MS = 30 * 1000;
const LRU_FLUSH_DIRTY_LIMIT = 64;
const LRU_FLUSH_DELAY_MS = 2000;
const PARALLEL_BATCH = 16;
const INSTALL_CONCURRENCY = 6;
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
  // The street activity drawer and its initial panel must open on offline reload.
  './src/expansion-panels-ui.mjs', './src/home-toys.mjs', './src/home-furniture-runtime.mjs',
  './src/transit-ride-bridge.mjs', './src/home-living-bridge.mjs', './src/precinct-life-bridge.mjs',
  './src/intercity-rail-bridge.mjs', './src/airport-edge-portal.mjs', './src/campus-hospital-play.mjs',
  './src/campus-facilities.mjs', './src/campus-precincts.mjs', './src/hospital-precincts.mjs',
  './src/hospital-facilities.mjs', './src/bus-network.mjs', './src/bus-ride-session.mjs',
  './src/bus-livery.mjs', './src/metro-network.mjs', './src/metro-train-voxel.mjs',
  './src/metro-ride-session.mjs', './src/rail-network.mjs', './src/rail-ride-session.mjs',
  './src/maglev-ride-session.mjs', './src/maglev-voxel.mjs',
  './src/scooter-contract.mjs', './src/scooter-model.mjs', './src/scooter-session.mjs',
  './src/bike-model.mjs', './src/bike-motion.mjs',
  './src/vehicle-contract.mjs', './src/vehicle-motion.mjs', './src/vehicle-models.mjs', './src/vehicle-feedback-fx.mjs',
  './src/rental-shop.mjs', './src/taxi-service.mjs', './src/browser-crypto.mjs',
  './src/dealership-world.mjs', './src/taxi-ride-session.mjs', './src/fashion-barber.mjs',
  './src/delivery-contract.mjs', './src/delivery-routes.mjs', './src/delivery.mjs',
  './src/world-emote-pis-bridge.mjs', './src/world-ambient-transit-bridge.mjs',
  './src/world/retail-classifier.mjs', './src/r17-hospital-layout.mjs',
  './src/ride-loop.mjs', './src/solo-ride-challenge.mjs',
  './src/r17-offers.mjs', './src/walk-safety.mjs',
  './vendor/three/three.module.js', './vendor/three/three.core.js',
  './vendor/three/addons/utils/BufferGeometryUtils.js',
  ],
  './assets/fonts/city-sans.css',
  ...[4,7,9,10,15,16,18,19,23,26,29,32,35,38,42,43,44,51,53,54,55,56,59,61,62,63,64,
    69,70,72,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,99,100]
    .map(id => `./assets/fonts/city-sans-${id}.woff2`),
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

function isVersionedImmutableUrl(url, path) {
  return path.startsWith('assets/bundles/') || url.searchParams.has('v');
}

function classify(url, navigation = false) {
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  const path = url.pathname.slice(scope.pathname.length);
  let decodedPath;
  try { decodedPath = decodeURIComponent(path); } catch { return; }
  if (/^(?:city|health)(?:\/|$)/i.test(decodedPath)) return;
  if (/(?:^|\/)(?:v1|accounts?|[^/]*ticket[^/]*|__game_[^/]*|__stage7_[^/]*)(?:\/|$)/i.test(decodedPath)) return;
  if ([...url.searchParams.keys()].some(key => /ticket|token|session|account/i.test(key))) return;
  if (path === '' || path === 'index.html') return {name: SHELL, key: entry, navigation: true, cacheFirst: false};
  if (navigation) return {name: SHELL, key: url.href, navigation: true, cacheFirst: false};
  const key = url.href;
  const built = VERSION !== 'development';
  if (shellUrls.has(key)) return {name: SHELL, key, cacheFirst: SMALL_SHELL || built};
  if (SMALL_SHELL && path.startsWith('assets/bundles/')) return;
  if (/^(?:src\/.*\.mjs|(?:data|cities)\/(?!raw\/).*\.(?:json|geojson)|(?:assets|vendor|shared-assets)\/.+)$/.test(path)) {
    if (path.startsWith('src/') || path.startsWith('vendor/')) return {name: SHELL, key, cacheFirst: built};
    const isData = path.startsWith('data/') || path.startsWith('cities/') ||
      (path.startsWith('shared-assets/') && /\.(?:json|geojson)$/.test(path));
    const cacheFirst = built && (
      /^data\/chunks\/[^/]+\.json$/.test(path) ||
      path.startsWith('cities/') ||
      path.startsWith('shared-assets/') ||
      isVersionedImmutableUrl(url, path)
    );
    return {name: isData ? DATA : MEDIA, key, cacheFirst};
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
    const urls = [...installUrls];
    const responses = new Array(urls.length);
    let next = 0;
    let aborted = false;
    const workers = Math.min(INSTALL_CONCURRENCY, urls.length);
    await Promise.all(Array.from({length: workers}, async () => {
      while (!aborted && next < urls.length) {
        const index = next++;
        const url = urls[index];
        const parsed = new URL(url);
        const relPath = parsed.pathname.startsWith(scope.pathname)
          ? parsed.pathname.slice(scope.pathname.length)
          : '';
        const immutable = isVersionedImmutableUrl(parsed, relPath);
        const response = immutable ? await fetch(url) : await fetch(url, {cache: 'reload'});
        if (!cacheable(response)) {
          aborted = true;
          throw new Error('Incomplete offline shell');
        }
        responses[index] = [url, response];
      }
    }));
    const cache = await openCache(SHELL);
    try {
      for (let i = 0; i < responses.length; i += PARALLEL_BATCH) {
        await Promise.all(responses.slice(i, i + PARALLEL_BATCH).map(([url, response]) => cache.put(url, response)));
      }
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
const indexBytes = new Map();
const indexTail = new Map();
const dirty = new Set();
const dirtyCounts = new Map();
const flushTimers = new Map();
const queued = new Map();
let queuedTotal = 0;
let batchDepth = 0;
let cachedQuota;
let hasCachedQuota = false;
let cachedQuotaAt = 0;
let pending = Promise.resolve();

const scheduleTimer = typeof self.setTimeout === 'function' ? self.setTimeout.bind(self)
  : typeof setTimeout === 'function' ? setTimeout : null;
const cancelTimer = typeof self.clearTimeout === 'function' ? self.clearTimeout.bind(self)
  : typeof clearTimeout === 'function' ? clearTimeout : null;

function clearCachedQuota() {
  cachedQuota = undefined;
  hasCachedQuota = false;
  cachedQuotaAt = 0;
}

function cancelFlushTimer(name) {
  const timerId = flushTimers.get(name);
  if (timerId !== undefined) {
    flushTimers.delete(name);
    if (cancelTimer) cancelTimer(timerId);
  }
}

function scheduleFlushTimer(name) {
  if (!scheduleTimer || flushTimers.has(name)) return;
  const timerId = scheduleTimer(() => {
    flushTimers.delete(name);
    if (dirty.has(name) && batchDepth === 0 && (queued.get(name) || 0) === 0) {
      const job = pending.then(() => {
        if (batchDepth === 0 && dirty.has(name)) return flushIndex(name);
      });
      pending = job.catch(() => {});
    }
  }, LRU_FLUSH_DELAY_MS);
  flushTimers.set(name, timerId);
}

async function readResponseSize(response, shouldClone = false) {
  const header = response.headers?.get?.('Content-Length');
  if (header !== null && header !== undefined) {
    const trimmed = header.trim();
    if (/^\d+$/.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isSafeInteger(parsed) && parsed >= 0) return parsed;
    }
  }
  const source = shouldClone ? response.clone() : response;
  return (await source.arrayBuffer()).byteLength;
}

async function readBudget(name, forceFresh = false) {
  const cap = name === DATA ? DATA_BYTES : MEDIA_BYTES;
  const scale = name === DATA ? .5 : .25;
  const storage = self.navigator?.storage;
  if (typeof storage?.estimate !== 'function') {
    clearCachedQuota();
    return {budget: cap, fromCache: false};
  }
  const now = Date.now();
  let quota;
  let fromCache = false;
  if (!forceFresh && hasCachedQuota && (now - cachedQuotaAt) < QUOTA_TTL_MS) {
    quota = cachedQuota;
    fromCache = true;
  } else {
    try {
      quota = (await storage.estimate())?.quota;
      cachedQuota = quota;
      hasCachedQuota = true;
      cachedQuotaAt = Date.now();
    } catch {
      clearCachedQuota();
      return {budget: cap, fromCache: false};
    }
  }
  const budget = Number.isFinite(quota) ? Math.min(cap, Math.floor(quota * scale)) : cap;
  return {budget, fromCache};
}

async function flushIndex(name) {
  cancelFlushTimer(name);
  if (!dirty.has(name)) {
    dirtyCounts.delete(name);
    return;
  }
  const index = indexes.get(name);
  if (!index) {
    dirty.delete(name);
    dirtyCounts.delete(name);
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
  dirtyCounts.delete(name);
}

function flushDirtyQueued() {
  const job = pending.then(async () => {
    if (batchDepth > 0) return;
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
    let evicted = false;
    let repaired = false;
    let jobError;
    try {
      const activeCache = await openCache(name);
      let index = indexes.get(name);
      if (!index) {
        const metadata = await openCache(SHELL);
        const id = new URL('__lru/' + name, scope).href;
        const saved = await metadata.match(id);
        index = new Map(saved ? await saved.json() : []);
        const keys = new Set((await activeCache.keys()).map(request => request.url ?? request));
        for (const url of index.keys()) {
          if (!keys.has(url)) {
            index.delete(url);
            repaired = true;
          }
        }
        const missing = [];
        for (const url of keys) {
          if (!index.has(url)) missing.push(url);
        }
        for (let i = 0; i < missing.length; i += PARALLEL_BATCH) {
          const batch = missing.slice(i, i + PARALLEL_BATCH);
          const measured = await Promise.all(batch.map(async url => {
            const item = await activeCache.match(url);
            if (!item) return null;
            return [url, await readResponseSize(item, false)];
          }));
          for (const entryItem of measured) {
            if (entryItem) {
              index.set(entryItem[0], entryItem[1]);
              repaired = true;
            }
          }
        }
        let initialSum = 0;
        let initialTail;
        for (const [url, n] of index) {
          initialSum += n;
          initialTail = url;
        }
        indexes.set(name, index);
        indexBytes.set(name, initialSum);
        indexTail.set(name, initialTail);
        if (repaired) dirty.add(name);
      }
      let {budget, fromCache} = await readBudget(name, false);
      const size = response ? await readResponseSize(response, true) : index.get(key);
      if (size === undefined) return;
      const sum = indexBytes.get(name) || 0;
      const tailKey = indexTail.get(name);
      const existingSize = index.get(key);
      let bytes = sum - (existingSize ?? 0) + size;
      if (fromCache && (size > budget || bytes > budget)) {
        ({budget} = await readBudget(name, true));
      }
      if (size > budget) {
        await activeCache.delete(key);
        if (existingSize !== undefined) {
          index.delete(key);
          indexBytes.set(name, sum - existingSize);
          if (tailKey === key) {
            let last;
            for (const url of index.keys()) last = url;
            indexTail.set(name, last);
          }
        }
        dirty.add(name);
        evicted = true;
      } else if (bytes > budget) {
        const victims = [];
        for (const [url, n] of index) {
          if (bytes <= budget) break;
          if (url === key) continue;
          victims.push([url, n]);
          bytes -= n;
        }
        for (let i = 0; i < victims.length; i += PARALLEL_BATCH) {
          const batch = victims.slice(i, i + PARALLEL_BATCH);
          await Promise.all(batch.map(([url]) => activeCache.delete(url)));
          for (const [url] of batch) index.delete(url);
        }
        if (response) await activeCache.put(key, response);
        index.delete(key);
        index.set(key, size);
        indexBytes.set(name, bytes);
        indexTail.set(name, key);
        dirty.add(name);
        evicted = true;
      } else if (response) {
        await activeCache.put(key, response);
        indexBytes.set(name, bytes);
        if (tailKey !== key || existingSize !== size) {
          index.delete(key);
          index.set(key, size);
          indexTail.set(name, key);
          dirty.add(name);
          dirtyCounts.set(name, (dirtyCounts.get(name) || 0) + 1);
        }
      } else if (tailKey !== key) {
        index.delete(key);
        index.set(key, size);
        indexTail.set(name, key);
        dirty.add(name);
        dirtyCounts.set(name, (dirtyCounts.get(name) || 0) + 1);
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
      let flushError;
      if (dirty.has(name)) {
        const shouldFlushNow = failed || evicted || repaired ||
          (remaining <= 0 && batchDepth === 0 && (
            !scheduleTimer || (dirtyCounts.get(name) || 0) >= LRU_FLUSH_DIRTY_LIMIT
          ));
        if (shouldFlushNow) {
          try {
            await flushIndex(name);
          } catch (error) {
            flushError = error;
          }
        } else if (remaining <= 0 && batchDepth === 0) {
          scheduleFlushTimer(name);
        }
      }
      if (failed) {
        cancelFlushTimer(name);
        indexes.delete(name);
        indexBytes.delete(name);
        indexTail.delete(name);
        dirtyCounts.delete(name);
      }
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
      if (target.cacheFirst && !target.navigation) {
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
  if (event.data?.type === 'flush-lru') {
    event.waitUntil(flushDirtyQueued().catch(() => {}));
    return;
  }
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
      if (batchDepth === 0 && dirty.size > 0) flush = flushDirtyQueued();
    }
    if (flush) await flush;
  })().catch(() => {}));
});
