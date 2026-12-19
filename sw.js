// Build injects a content fingerprint for the offline shell.
const VERSION = '543aa02ee836da53d62c';
const SMALL_SHELL = true;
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
  './', './styles.css?v=f50d4f3e', './manifest.webmanifest',
  // Unbuilt development server fallback; build replaces the entire array.
  ...["./assets/bundles/chunk-app-album-EWCQCNLG.js","./assets/bundles/chunk-app-character-creator-KPFJGAB2.js","./assets/bundles/chunk-app-guide-IDE3OWJ6.js","./assets/bundles/chunk-app-map-JY3ISJBJ.js","./assets/bundles/chunk-app-UHRRFVOW.js","./assets/bundles/chunk-audio-event-bridge-KQF6AFSX.js","./assets/bundles/chunk-catalog-7HEATL5V.js","./assets/bundles/chunk-chunk-2XTTUUYC.js","./assets/bundles/chunk-chunk-3C2JR27X.js","./assets/bundles/chunk-chunk-3UDR3ZKV.js","./assets/bundles/chunk-chunk-474CWZZC.js","./assets/bundles/chunk-chunk-5AROYR5V.js","./assets/bundles/chunk-chunk-7VVOSJ5P.js","./assets/bundles/chunk-chunk-A7PWDNXG.js","./assets/bundles/chunk-chunk-AJ7LPL72.js","./assets/bundles/chunk-chunk-C3IBORXY.js","./assets/bundles/chunk-chunk-D4J7H7JN.js","./assets/bundles/chunk-chunk-FKNN6B4T.js","./assets/bundles/chunk-chunk-GOL67HMX.js","./assets/bundles/chunk-chunk-J6PZLVG4.js","./assets/bundles/chunk-chunk-JQ7XMCVE.js","./assets/bundles/chunk-chunk-JV42B3XI.js","./assets/bundles/chunk-chunk-KMWHZ6AX.js","./assets/bundles/chunk-chunk-L2Q5OHB5.js","./assets/bundles/chunk-chunk-LL3KWOTI.js","./assets/bundles/chunk-chunk-OCJ3WNMI.js","./assets/bundles/chunk-chunk-ON474B7D.js","./assets/bundles/chunk-chunk-PKMICFTS.js","./assets/bundles/chunk-chunk-TPUDECDE.js","./assets/bundles/chunk-chunk-UPQTDTZK.js","./assets/bundles/chunk-chunk-UXUOLVYZ.js","./assets/bundles/chunk-chunk-VO4JFXBF.js","./assets/bundles/chunk-chunk-W3GH47PE.js","./assets/bundles/chunk-chunk-WBZ4DQ7K.js","./assets/bundles/chunk-chunk-WLKB4SQL.js","./assets/bundles/chunk-chunk-XD6GVLDH.js","./assets/bundles/chunk-chunk-YOHEAZ5V.js","./assets/bundles/chunk-chunk-Z6HUPORG.js","./assets/bundles/chunk-chunk-ZG4WDW4M.js","./assets/bundles/chunk-chunk-ZLFNW3TF.js","./assets/bundles/chunk-city-audio-QQDS7LKE.js","./assets/bundles/chunk-custom-postcard-JAREIKCL.js","./assets/bundles/chunk-expansion-panels-ui-4E2LPEH3.js","./assets/bundles/chunk-GLTFLoader-CNHBNFZQ.js","./assets/bundles/chunk-home-living-bridge-P2OFX3UA.js","./assets/bundles/chunk-i18n-en-L6NJABRT.js","./assets/bundles/chunk-intercity-rail-bridge-S6WNHVHK.js","./assets/bundles/chunk-manifest-VAA4PJCO.js","./assets/bundles/chunk-multiplayer-client-S7FSVNNR.js","./assets/bundles/chunk-multiplayer-peers-I34JVR4Y.js","./assets/bundles/chunk-overrides-UEHZ6AE4.js","./assets/bundles/chunk-postcard-zip-N764TKNA.js","./assets/bundles/chunk-precinct-life-bridge-BEMPDWMP.js","./assets/bundles/chunk-pwa-PPY45VWE.js","./assets/bundles/chunk-room-protocol-2JKHDP6P.js","./assets/bundles/chunk-scenic-compounds-data-A5UAA4HF.js","./assets/bundles/chunk-transit-ride-bridge-W7DTTVOI.js","./assets/bundles/chunk-worker-34ZFF2TH.js","./assets/bundles/chunk-wuyi-circulation-plan-M3ZINVBM.js","./assets/bundles/chunk-wuyi-indoor-retail-DO26OZ4U.js","./assets/bundles/home-menu-OKZ5XBS7.js","./assets/bundles/home-shell-GSL7MZQS.js"],
  './data/street-life.json',
  './data/road-dimensions.json', './data/road-profiles.json',
  './assets/ui/icon-192.png', './assets/ui/icon-512.png',
  './assets/ui/home/landscape.webp?v=f6b2c97c06', './assets/ui/home/portrait.webp?v=40119c40d1',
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
const installUrls = SMALL_SHELL ? ['./','./styles.css?v=f50d4f3e','./manifest.webmanifest',
  ...["./assets/bundles/home-shell-GSL7MZQS.js"],
  './assets/ui/icon-192.png','./assets/ui/icon-512.png',
  './assets/ui/home/landscape.webp?v=f6b2c97c06','./assets/ui/home/portrait.webp?v=40119c40d1',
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

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const responses = await Promise.all([...installUrls].map(async url => {
      const response = await fetch(url, {cache: 'reload'});
      if (!cacheable(response)) throw new Error('Incomplete offline shell');
      return [url, response];
    }));
    const cache = await caches.open(SHELL);
    await Promise.all(responses.map(([url, response]) => cache.put(url, response)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const obsolete = (await caches.keys()).filter(name =>
      name.startsWith(prefix) && /^(shell|runtime|media|data)-/.test(name.slice(prefix.length)) &&
      ![SHELL,DATA,MEDIA].includes(name));
    await Promise.all(obsolete.map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

// Map insertion order records access order. Persist it across worker restarts
// separately from response bodies, preserving response URLs and headers.
const indexes = new Map();
let pending = Promise.resolve();
function record(cache,target,response){
  if(target.name===SHELL)return response ? cache.put(target.key,response) : Promise.resolve();
  const {name,key}=target;
  const job=pending.then(async()=>{
    const metadata=await caches.open(SHELL);
    const id=new URL('__lru/'+name,scope).href;
    let index=indexes.get(name);
    if(!index){
      const saved=await metadata.match(id);
      index=new Map(saved ? await saved.json() : []);
      const keys=new Set((await cache.keys()).map(request=>request.url??request));
      for(const url of index.keys())if(!keys.has(url))index.delete(url);
      for(const url of keys)if(!index.has(url)){
        const item=await cache.match(url);
        if(item)index.set(url,(await item.arrayBuffer()).byteLength);
      }
      indexes.set(name,index);
    }
    let budget=name===DATA ? DATA_BYTES : MEDIA_BYTES;
    try{
      const quota=(await self.navigator?.storage?.estimate())?.quota;
      if(Number.isFinite(quota))budget=Math.min(budget,Math.floor(quota*(name===DATA ? .5 : .25)));
    }catch{ /* Storage estimates are optional. */ }
    const size=response ? (await response.clone().arrayBuffer()).byteLength : index.get(key);
    if(size===undefined)return;
    index.delete(key);
    if(size>budget){
      await cache.delete(key);
    }else{
      let bytes=size;
      for(const n of index.values())bytes+=n;
      for(const [url,n] of index){
        if(bytes<=budget)break;
        await cache.delete(url);
        index.delete(url);
        bytes-=n;
      }
      if(response)await cache.put(key,response);
      index.set(key,size);
    }
    await metadata.put(id,new Response(JSON.stringify([...index])));
  });
  pending=job.catch(()=>indexes.delete(name));
  return job;
}

self.addEventListener('fetch', event => {
  const {request} = event;
  if (request.method !== 'GET' || request.headers.has('Range')) return;
  const target = classify(new URL(request.url), request.mode === 'navigate');
  if (!target) return;
  let writing;
  const response = (async () => {
    const openCache = caches.open(target.name).catch(() => null);
    const cached = async () => {
      const cache=await openCache;
      const hit=await cache?.match(target.key).catch(()=>undefined);
      if(hit)writing=record(cache,target).catch(()=>{});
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
        writing = openCache.then(cache => cache && record(cache, target, copy)).catch(() => {});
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
    const urls = [...new Set(event.data.urls)].slice(0, 4096).values();
    // The first page loaded before control. Recover its completed requests
    // through the browser's HTTP cache, with limited network concurrency.
    await Promise.all(Array.from({length: 4}, async () => {
      for (const value of urls) {
        try {
          const target = classify(new URL(value));
          if(!target)continue;
          const cache=await caches.open(target.name);
          if(await cache.match(target.key))continue;
          const response = await fetch(target.key);
          if (cacheable(response)) await record(cache, target, response);
        } catch {
          // A disappearing optional resource must not prevent the other writes.
        }
      }
    }));
  })().catch(() => {}));
});
