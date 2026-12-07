// Bump on releases that change offline resources. Waiting workers let open
// pages finish with their current cache before activating the new version.
const VERSION = '17';
const SHELL = 'bw-shell-' + VERSION;
const RUNTIME = 'bw-runtime-' + VERSION;
const RUNTIME_LIMIT = 1024;
const scope = new URL(self.registration.scope);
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
  './', './styles.css', './manifest.webmanifest', './src/app.mjs', './src/pwa.mjs',
  './src/chunk-streaming.mjs',
  './src/startup-scheduler.mjs',
  './src/world-render-policy.mjs',
  './src/i18n.mjs', './src/i18n-en.mjs',
  './src/story-quests.mjs', './src/photo-scoring.mjs',
  './src/photo-filters.mjs', './src/custom-postcard.mjs', './src/game-hud.mjs',
  './src/postcard-zip.mjs', './src/contact-shadows.mjs', './src/height-river-fog.mjs',
  './src/canopy-foliage.mjs', './src/ambient-life.mjs', './src/eye-level-streetscape.mjs',
  './src/voxel-vehicles.mjs',
  './src/streetscape-clearance.mjs',
  './vendor/three/three.module.js', './vendor/three/three.core.js',
  './assets/ui/icon-192.png', './assets/ui/icon-512.png',
  './assets/ui/welcome-cover.webp',
  // The app mounts these images during boot. Lazy image requests may start
  // after the first visit's neighborhood has already finished loading.
  './assets/ui/banners/houhu-art-park.webp', './assets/ui/banners/hunan-botanical.webp',
  './assets/ui/banners/meixi-lake.webp', './assets/ui/banners/orange-isle.webp',
  './assets/ui/banners/yanghu-wetland.webp', './assets/ui/banners/yuelu-mountain.webp',
  ...stampVisualIds.flatMap(id => [`./assets/ui/silhouettes/${id}.webp`, `./assets/ui/stamps/${id}.webp`]),
];
const shellUrls = new Set(shellPaths.map(path => new URL(path, scope).href));
const entry = scope.href;

function classify(url, navigation = false) {
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  const path = url.pathname.slice(scope.pathname.length);
  if (path.startsWith('__stage7_')) return;
  if (path === '' || path === 'index.html') return {name: SHELL, key: entry};
  if (navigation) return;
  const key = url.href;
  if (shellUrls.has(key)) return {name: SHELL, key};
  if (/^(?:src\/.*\.mjs|data\/(?!raw\/).*\.(?:json|geojson)|(?:assets|vendor)\/.+)$/.test(path)) {
    return {name: RUNTIME, key};
  }
}

const cacheable = response => response.status === 200 && !response.redirected &&
  !response.headers.has('Content-Range');

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const responses = await Promise.all([...shellUrls].map(async url => {
      const response = await fetch(url, {cache: 'reload'});
      if (!cacheable(response)) throw new Error('Incomplete offline shell');
      return [url, response];
    }));
    const cache = await caches.open(SHELL);
    await Promise.all(responses.map(([url, response]) => cache.put(url, response)));
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const obsolete = (await caches.keys()).filter(name =>
      /^(bw-shell-|bw-runtime-)/.test(name) && name !== SHELL && name !== RUNTIME);
    await Promise.all(obsolete.map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

let trimQueue = Promise.resolve();
async function store(cache, target, response) {
  await cache.put(target.key, response);
  if (target.name !== RUNTIME) return;
  // Serializing eviction prevents concurrent writes from evicting extra entries.
  trimQueue = trimQueue.catch(() => {}).then(async () => {
    const keys = await cache.keys();
    const excess = keys.length - RUNTIME_LIMIT;
    if (excess > 0) await Promise.all(keys.slice(0, excess).map(key => cache.delete(key)));
  });
  await trimQueue;
}

self.addEventListener('fetch', event => {
  const {request} = event;
  if (request.method !== 'GET' || request.headers.has('Range')) return;
  const target = classify(new URL(request.url), request.mode === 'navigate');
  if (!target) return;
  let writing;
  const response = (async () => {
    const openCache = caches.open(target.name).catch(() => null);
    const cached = async () => (await openCache)?.match(target.key).catch(() => undefined);
    try {
      // Read deployed modules and their bound catalogs together, even while
      // a newly installed worker is waiting for another tab to close.
      const fresh = await fetch(request);
      if (cacheable(fresh)) {
        const copy = fresh.clone();
        writing = openCache.then(cache => cache && store(cache, target, copy)).catch(() => {});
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
    const cache = await caches.open(RUNTIME);
    const urls = [...new Set(event.data.urls)].slice(0, RUNTIME_LIMIT).values();
    // The first page loaded before control. Recover its completed requests
    // through the browser's HTTP cache, with limited network concurrency.
    await Promise.all(Array.from({length: 4}, async () => {
      for (const value of urls) {
        try {
          const target = classify(new URL(value));
          if (target?.name !== RUNTIME || await cache.match(target.key)) continue;
          const response = await fetch(target.key);
          if (cacheable(response)) await store(cache, target, response);
        } catch {
          // A disappearing optional resource must not prevent the other writes.
        }
      }
    }));
  })().catch(() => {}));
});
