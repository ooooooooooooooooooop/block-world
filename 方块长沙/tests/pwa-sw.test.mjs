import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {registerOffline} from '../src/pwa.mjs';

const root = new URL('../', import.meta.url);
const origin = 'https://city.test/';
const source = await readFile(new URL('sw.js', root), 'utf8');
const version = 'development-14';
const shell = 'bw-shell-' + version;
const data = 'bw-data-' + version, media = 'bw-media-' + version;
const offlineEconomyModules = [
'/src/chunk-worker.mjs',
'/src/chunk-pipeline.mjs',
'/src/frame-budget.mjs',
'/src/frame-metrics.mjs',
'/src/spatial-grid.mjs',
'/src/frame-context.mjs',
'/src/economy-core.mjs',
  '/src/economy-store.mjs',
  '/src/economy-catalog.mjs',
  '/src/economy-ui.mjs',
  '/src/changsha-milktea.mjs',
  '/src/noodle-shop.mjs',
  '/src/activity-coordinator.mjs',
  '/src/overlay-manager.mjs',
  '/src/driver-session.mjs',
  '/src/housing-catalog.mjs',
  '/src/garage-runtime.mjs',
  '/src/beta-diagnostics.mjs',
  '/src/venue-registry.mjs',
  '/src/venue-runtime.mjs',
  '/src/night-market.mjs',
  '/src/phone-app-features.mjs',
  '/src/street-orders.mjs',
  '/src/street-tricks.mjs',
  '/src/expansion-panels-ui.mjs',
  '/src/solo-ride-challenge.mjs',
  '/src/street-toys.mjs',
  '/src/street-toy-visuals.mjs',
  '/src/fishing-catalog.mjs',
  '/src/fish-market.mjs',
  '/src/fishing-visuals.mjs',
  '/src/scooter-contract.mjs',
  '/src/scooter-model.mjs',
  '/src/scooter-session.mjs',
  '/src/vehicle-contract.mjs',
  '/src/vehicle-motion.mjs',
  '/src/vehicle-models.mjs',
  '/src/rental-shop.mjs',
  '/src/taxi-service.mjs',
  '/src/dealership-world.mjs',
  '/src/taxi-ride-session.mjs',
  '/src/fashion-barber.mjs',
  '/src/delivery-contract.mjs',
  '/src/delivery-routes.mjs',
  '/src/delivery.mjs',
  '/src/city-context.mjs',
  '/src/profile-portable.mjs',
  '/src/online-client.mjs',
];
const lazyRoomModules = [
  '/src/room-protocol.mjs',
  '/src/multiplayer-client.mjs',
  '/src/multiplayer-peers.mjs',
  '/src/ride-challenge.mjs',
];

async function collectStaticImportClosure(entries) {
  const visited = new Set();
  const queue = [...entries];
  while (queue.length) {
    const pathname = queue.shift();
    if (visited.has(pathname)) continue;
    visited.add(pathname);
    const fileUrl = new URL(pathname.slice(1), root);
    const code = await readFile(fileUrl, 'utf8');
    for (const match of code.matchAll(/(?:^|\n)\s*import\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g)) {
      const specifier = match[1];
      if (specifier === 'three') {
        visited.add('/vendor/three/three.module.js');
        continue;
      }
      if (!specifier.startsWith('.')) continue;
      const resolved = new URL(specifier, fileUrl);
      const rel = '/' + resolved.href.slice(root.href.length);
      if (!visited.has(rel)) queue.push(rel);
    }
  }
  return [...visited].sort();
}

function worker(script = source, scope = origin) {
  const handlers = new Map(), stores = new Map();
  let network = () => new Response('online');
  let claimed = false, skipped = false;
  const caches = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const items = stores.get(name);
      return {
        put: async (key, value) => { items.delete(key); items.set(key, value); },
        match: async key => items.get(key)?.clone(),
        keys: async () => [...items.keys()],
        delete: async key => items.delete(key),
      };
    },
    keys: async () => [...stores.keys()],
    delete: async name => stores.delete(name),
  };
  runInNewContext(script, {
    URL, Response, caches, fetch: (request, options) => network(request, options),
    self: {
      registration: {scope},
      skipWaiting: async () => { skipped = true; },
      clients: {claim: async () => { claimed = true; }},
      addEventListener: (type, handler) => handlers.set(type, handler),
    },
    get localStorage() { assert.fail('Accessed localStorage'); },
    get indexedDB() { assert.fail('Accessed IndexedDB'); },
  });
  return {
    stores, caches, setNetwork(fn) { network = fn; }, get claimed() { return claimed; }, get skipped() { return skipped; },
    async event(type, props = {}) {
      const pending = [];
      let response;
      handlers.get(type)({...props, waitUntil: p => pending.push(p), respondWith: p => { response = p; }});
      await Promise.all(pending);
      return response;
    },
    fetch(path, init) { return this.event('fetch', {request: new Request(new URL(path, scope), init)}); },
  };
}

test('static beta installs only core files and upgrades caches within its scope', async () => {
  const scope = new URL('beta/', origin).href;
  const prefix = 'bw-scope:%2Fbeta%2F:';
  const entry = './assets/bundles/app-ABCDE234.js';
  const sw = worker(source.replace('const SMALL_SHELL = false', 'const SMALL_SHELL = true')
    .replace('/* publicEntries */ []', JSON.stringify([entry]))
    .replace(/\/\* buildModules \*\/ \[[^\]]*\]/, JSON.stringify([entry])), scope);
  const requested = [];
  sw.setNetwork(url => { requested.push(url); return new Response('online'); });
  await sw.caches.open(shell);
  await sw.caches.open(prefix + 'shell-previous');
  await sw.event('install');
  assert.deepEqual(requested.sort(), ['', 'styles.css', 'manifest.webmanifest', entry,
    'assets/ui/home/landscape.webp', 'assets/ui/home/portrait.webp',
    'assets/ui/icon-192.png', 'assets/ui/icon-512.png'].map(path => new URL(path, scope).href).sort());
  assert.equal(sw.claimed, false);
  assert.equal(sw.skipped, true);
  await sw.event('activate');
  assert.ok(sw.claimed);
  assert.ok(sw.stores.has(shell));
  assert.ok(sw.stores.has(prefix + 'shell-' + version));
  assert.ok(!sw.stores.has(prefix + 'shell-previous'));
  assert.equal(await sw.fetch('/data/chunks/0_0.json'), undefined);
  assert.equal((await sw.fetch('data/chunks/0_0.json')).status, 200);
  for (const path of ['v1/session', 'city', 'health', 'assets/bundles/app-PREVIOUS.js']) {
    assert.equal(await sw.fetch(path), undefined);
  }
  sw.setNetwork(() => assert.fail('Installed shell should stay on its own generation'));
  assert.equal(await (await sw.fetch(entry)).text(), 'online');
  sw.setNetwork((request, options) => {
    assert.equal(request.url, scope + 'index.html');
    assert.equal(options.cache, 'no-cache');
    return new Response('new home');
  });
  assert.equal(await (await sw.fetch('index.html')).text(), 'new home');
  sw.setNetwork(() => { throw new TypeError('offline'); });
  assert.equal(await (await sw.fetch('./')).text(), 'new home');
});

test('manifest fields, PNG dimensions and HTML wiring', async () => {
  const manifest = JSON.parse(await readFile(new URL('manifest.webmanifest', root), 'utf8'));
  assert.equal(manifest.name, '方块世界');
  assert.equal(manifest.short_name, manifest.name);
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.display, 'standalone');
  assert.match(manifest.background_color, /^#[\da-f]{6}$/i);
  assert.deepEqual(manifest.icons.map(icon => icon.sizes), ['192x192', '512x512']);
  for (const icon of manifest.icons) {
    assert.match(icon.src, /^\.\/assets\/ui\//);
    assert.equal(icon.type, 'image/png');
    const png = await readFile(new URL(icon.src, root));
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(png.readUInt32BE(16) + 'x' + png.readUInt32BE(20), icon.sizes);
  }
  const html = await readFile(new URL('index.html', root), 'utf8');
  assert.ok(html.includes('rel="manifest" href="./manifest.webmanifest"'));
  assert.ok(html.includes('name="theme-color" content="' + manifest.theme_color + '"'));
});

test('install precaches the shell and fails on an incomplete response', async () => {
  const sw = worker();
  await sw.event('install');
  const paths = [...sw.stores.get(shell).keys()].map(url => new URL(url).pathname);
  for (const path of ['/', '/styles.css', '/manifest.webmanifest', '/src/app.mjs',
    '/src/player-appearance.mjs', '/src/player-preview.mjs', '/src/app-character-creator.mjs',
    '/src/street-life.mjs', ...offlineEconomyModules, '/vendor/three/three.module.js']) {
    assert.ok(paths.includes(path), path);
  }
  const closure = await collectStaticImportClosure(offlineEconomyModules);
  for (const path of closure) {
    assert.ok(paths.includes(path), `missing closure module in shell: ${path}`);
    assert.ok(!lazyRoomModules.includes(path), `offline economy closure must stay separate from lazyRoomModules: ${path}`);
  }
  for (const roomPath of lazyRoomModules) {
    assert.ok(!paths.includes(roomPath), `lazyRoomModule must not be precached in shell: ${roomPath}`);
  }
  assert.deepEqual(paths.filter(path => path.startsWith('/data/')).sort(), [
    '/data/road-dimensions.json',
    '/data/road-profiles.json',
    '/data/street-life.json',
  ]);
  const failed = worker();
  failed.setNetwork(() => new Response('', {status: 201}));
  await assert.rejects(failed.event('install'), /Incomplete offline shell/);
  assert.equal(failed.stores.size, 0);
});

test('shell and runtime refresh online and fall back to visited resources offline', async () => {
  const sw = worker();
  await sw.event('install');
  sw.setNetwork(() => new Response('updated'));
  assert.equal(await (await sw.fetch('/index.html?inspect')).text(), 'updated');
  assert.equal(await (await sw.fetch('/data/street-life.json')).text(), 'updated');
  assert.equal(await (await sw.fetch('/data/chunks/0_0.json')).text(), 'updated');
  sw.setNetwork(() => new Response('new chunk'));
  assert.equal(await (await sw.fetch('/data/chunks/0_0.json')).text(), 'new chunk');
  sw.setNetwork(() => { throw new Error('offline'); });
  assert.equal(await (await sw.fetch('/')).text(), 'updated');
  assert.equal(await (await sw.fetch('/data/street-life.json')).text(), 'updated');
  assert.equal(await (await sw.fetch('/data/chunks/0_0.json')).text(), 'new chunk');
  assert.equal((await sw.fetch('/data/chunks/0_1.json')).type, 'error');
});

test('ignores cross-origin, non-GET, range, benchmark and live API requests', async () => {
  const sw = worker();
  sw.setNetwork(() => assert.fail('Unexpected network handler'));
  assert.equal(await sw.fetch('/assets/a.png', {method: 'POST'}), undefined);
  assert.equal(await sw.fetch('/assets/a.mp3', {headers: {Range: 'bytes=0-'}}), undefined);
  for (const path of ['https://other.test/assets/a.png', '/__stage7_renderer.mjs', '/__game_lan']) {
    assert.equal(await sw.fetch(path), undefined);
  }
  assert.equal(sw.stores.size, 0);
});

test('does not write errors, partials or non-200 success responses', async () => {
  const sw = worker();
  for (const status of [404, 503, 206, 201, 200]) {
    sw.setNetwork(() => new Response('', {status, headers: status === 200 ? {'Content-Range': 'bytes 0-0/10'} : {}}));
    assert.equal((await sw.fetch('/assets/a.png')).status, status);
  }
  assert.equal(sw.stores.get(media).size, 0);
});

test('first-visit seed separates data and media and evicts by last use and bytes', async () => {
  const sw=worker(source.replace('150 * 1024 * 1024','12').replace('300 * 1024 * 1024','12'));
  const urls=['data/chunks/0_0.json','assets/sky.png'].map(path=>origin+path);
  await sw.event('message',{data:{type:'seed-offline',urls}});
  assert.deepEqual([...sw.stores.get(data).keys()],[urls[0]]);
  assert.deepEqual([...sw.stores.get(media).keys()],[urls[1]]);
  await sw.fetch('/assets/next.png');
  sw.setNetwork(()=>{throw Error('offline');});
  assert.equal(await (await sw.fetch('/assets/sky.png')).text(),'online');
  sw.setNetwork(()=>new Response('online'));
  await sw.fetch('/assets/last.png');
  assert.deepEqual([...sw.stores.get(media).keys()],[urls[1],origin+'assets/last.png']);
  await sw.event('install');
  for(let n=0;n<2000;n++)await sw.fetch('/data/chunks/'+n+'_0.json');
  assert.deepEqual([...sw.stores.get(data).keys()],[origin+'data/chunks/1998_0.json',origin+'data/chunks/1999_0.json']);
  for(const path of ['src/app.mjs','src/pwa.mjs','vendor/three/three.module.js'])assert.ok(sw.stores.get(shell).has(origin+path));
  assert.equal(sw.stores.get(media).size,2);
});

test('activation prunes obsolete game caches only and claims the client', async () => {
  const sw = worker();
  for (const name of ['bw-shell-old', 'bw-runtime-old', 'bw-data-old','bw-media-old', shell, data, media, 'other-app']) await sw.caches.open(name);
  await sw.event('activate');
  assert.deepEqual(await sw.caches.keys(), [shell, data, media, 'other-app']);
  assert.equal(sw.claimed, true);
});

test('registration silently handles blocked, missing and insecure environments', async () => {
  const calls = [];
  const register = async (url, options) => {
    calls.push({url, options});
    throw new Error('blocked');
  };
  await registerOffline({isSecureContext: true, navigator: {serviceWorker: {register}}});
  await registerOffline({isSecureContext: true, navigator: {}});
  await registerOffline({isSecureContext: false, navigator: {serviceWorker: {register}}});
  assert.deepEqual(calls, [{url: './sw.js', options: {updateViaCache: 'none'}}]);
});

test('worker version is deterministic and tracks source bytes',async t=>{
  const {mkdtemp,writeFile,mkdir,readdir,rm}=await import('node:fs/promises');
  const {resolve}=await import('node:path');
  const {tmpdir}=await import('node:os');
  const {createHash}=await import('node:crypto');
  const base=await mkdtemp(resolve(tmpdir(),'cs-worker-'));
  t.after(()=>rm(base,{recursive:true,force:true}));
  await mkdir(resolve(base,'src'));
  const build=await readFile(new URL('scripts/build.mjs',root),'utf8');
  const fingerprint=runInNewContext('('+build.slice(build.indexOf('async function workerFingerprint'),build.indexOf('const template=await readFile'))+')',{createHash,resolve,readdir,readFile});
  const path=resolve(base,'src/feature.mjs');
  await writeFile(path,'one');
  const identity={target:'local',onlineEnabled:true,lanControlEnabled:true};
  const original=await fingerprint(base,source,identity);
  assert.deepEqual([...original.modules],['./src/feature.mjs']);
  assert.equal((await fingerprint(base,source,identity)).version,original.version);
  assert.notEqual((await fingerprint(base,source,{target:'public',onlineEnabled:true,lanControlEnabled:false})).version,original.version);
  await writeFile(path,'two');
  assert.notEqual((await fingerprint(base,source,identity)).version,original.version);
});

async function collectBuildModules() {
  const modules = [];
  async function scan(folder) {
    let entries;
    try {
      entries = await readdir(new URL(`${folder}/`, root), {withFileTypes: true});
    } catch (error) {
      if (error.code === 'ENOENT' && folder === 'vendor') return;
      throw error;
    }
    for (const item of entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      const path = `${folder}/${item.name}`;
      if (item.isDirectory()) { await scan(path); continue; }
      if (item.isFile() && /^(src|vendor)\/.*\.m?js$/.test(path)) modules.push('./' + path);
    }
  }
  await scan('src');
  await scan('vendor');
  for (const vendorModule of [
    './vendor/three/addons/loaders/GLTFLoader.js',
    './vendor/three/addons/utils/BufferGeometryUtils.js',
    './vendor/three/addons/utils/SkeletonUtils.js',
    './vendor/three/three.core.js',
    './vendor/three/three.module.js',
  ]) {
    if (!modules.includes(vendorModule)) modules.push(vendorModule);
  }
  return modules;
}

test('built sw.js precaches the offline economy closure and excludes lazy room modules', async () => {
  const closure = await collectStaticImportClosure(offlineEconomyModules);
  assert.ok(source.includes('/* buildModules */'));
  for (const roomPath of lazyRoomModules) {
    assert.ok(!closure.includes(roomPath), `offline economy closure depends on lazy room module ${roomPath}`);
  }
  // verify runs the unit tests before the build. tests/build.mjs checks
  // the deployed worker independently of this simulated install.
  const modules = await collectBuildModules();
  const version = '12345678901234567890';
  const generated = source.replace("'development'", "'" + version + "'")
    .replace(/\/\* buildModules \*\/ \[[^\]]*\]/, () => JSON.stringify(modules));
  assert.ok(!generated.includes('/* buildModules */'));
  const builtSw = worker(generated);
  await builtSw.event('install');
  const builtPaths = [...builtSw.stores.get('bw-shell-' + version).keys()].map(url => new URL(url).pathname);
  for (const path of closure) assert.ok(builtPaths.includes(path), 'missing offline economy closure module: ' + path);
  for (const path of lazyRoomModules) assert.ok(!builtPaths.includes(path), 'precached lazy room module: ' + path);
  await builtSw.caches.open('bw-shell-development-2');
  await builtSw.event('activate');
  assert.ok(!(await builtSw.caches.keys()).includes('bw-shell-development-2'));
});

test('versioned stylesheet and home cover URLs precache and serve offline without 404', async () => {
  const scope = new URL('beta/', origin).href;
  const entry = './assets/bundles/app-ABCDE234.js';
  const versionedScript = source
    .replace('const SMALL_SHELL = false', 'const SMALL_SHELL = true')
    .replace('/* publicEntries */ []', JSON.stringify([entry]))
    .replace(/\/\* buildModules \*\/ \[[^\]]*\]/, JSON.stringify([entry]))
    .replaceAll("'./styles.css'", "'./styles.css?v=12345678'")
    .replaceAll("'./assets/ui/home/landscape.webp'", "'./assets/ui/home/landscape.webp?v=abcdef0123'")
    .replaceAll("'./assets/ui/home/portrait.webp'", "'./assets/ui/home/portrait.webp?v=9876543210'");
  const sw = worker(versionedScript, scope);
  const requested = [];
  sw.setNetwork(url => { requested.push(url); return new Response('cached:' + url); });
  await sw.event('install');
  for (const rel of [
    'styles.css?v=12345678',
    'assets/ui/home/landscape.webp?v=abcdef0123',
    'assets/ui/home/portrait.webp?v=9876543210',
  ]) {
    const full = new URL(rel, scope).href;
    assert.ok(requested.includes(full), 'install missed ' + rel);
  }
  sw.setNetwork(() => { throw new TypeError('offline'); });
  for (const rel of [
    'styles.css?v=12345678',
    'assets/ui/home/landscape.webp?v=abcdef0123',
    'assets/ui/home/portrait.webp?v=9876543210',
  ]) {
    const res = await sw.fetch(rel);
    assert.equal(res.status, 200, rel);
    assert.equal(await res.text(), 'cached:' + new URL(rel, scope).href);
  }
});

test('public installUrls exclude lazy data and panel chunks while runtime fetch still caches them', async () => {
  const buildSource = await readFile(new URL('scripts/build.mjs', root), 'utf8');
  assert.match(buildSource, /lazyBundleChunkPattern\s*=\s*\/\\\/chunk-\(scenic-compounds-data\|wuyi-circulation-plan\|wuyi-indoor-retail\|app-album\|app-character-creator\|app-guide\|app-map\|custom-postcard\|postcard-zip\)-\[\^\/\]\+\\\.js\$\//);
  const lazyPattern = /\/chunk-(scenic-compounds-data|wuyi-circulation-plan|wuyi-indoor-retail|app-album|app-character-creator|app-guide|app-map|custom-postcard|postcard-zip)-[^/]+\.js$/;
  const scope = new URL('beta/', origin).href;
  const allBundles = [
    './assets/bundles/home-shell-AAAA1111.js',
    './assets/bundles/app-BBBB2222.js',
    './assets/bundles/chunk-worker-CCCC3333.js',
    './assets/bundles/chunk-scenic-compounds-data-DDDD4444.js',
    './assets/bundles/chunk-wuyi-circulation-plan-EEEE5555.js',
    './assets/bundles/chunk-wuyi-indoor-retail-FFFF6666.js',
    './assets/bundles/chunk-app-album-GGGG7777.js',
  ];
  const publicEntries = [
    './assets/bundles/home-shell-AAAA1111.js',
    './assets/bundles/app-BBBB2222.js',
    './assets/bundles/chunk-scenic-compounds-data-DDDD4444.js',
  ].filter(path => !lazyPattern.test(path));
  const script = source
    .replace("const VERSION = 'development'", "const VERSION = '12345678901234567890'")
    .replace('const SMALL_SHELL = false', 'const SMALL_SHELL = true')
    .replace('/* publicEntries */ []', JSON.stringify(publicEntries))
    .replace(/\/\* buildModules \*\/ \[[^\]]*\]/, JSON.stringify(allBundles));
  const sw = worker(script, scope);
  const requested = [];
  sw.setNetwork(input => {
    const href = typeof input === 'string' ? input : input.url;
    requested.push(href);
    return new Response('bundle:' + href);
  });
  await sw.event('install');
  assert.ok(requested.includes(new URL('assets/bundles/home-shell-AAAA1111.js', scope).href));
  assert.ok(requested.includes(new URL('assets/bundles/app-BBBB2222.js', scope).href));
  for (const lazyRel of [
    'assets/bundles/chunk-scenic-compounds-data-DDDD4444.js',
    'assets/bundles/chunk-wuyi-circulation-plan-EEEE5555.js',
    'assets/bundles/chunk-wuyi-indoor-retail-FFFF6666.js',
    'assets/bundles/chunk-app-album-GGGG7777.js',
  ]) {
    assert.ok(!requested.includes(new URL(lazyRel, scope).href), 'installUrls must not precache ' + lazyRel);
  }
  const lazyUrl = 'assets/bundles/chunk-scenic-compounds-data-DDDD4444.js';
  const onlineRes = await sw.fetch(lazyUrl);
  assert.equal(onlineRes.status, 200);
  sw.setNetwork(() => { throw new TypeError('offline'); });
  const offlineRes = await sw.fetch(lazyUrl);
  assert.equal(offlineRes.status, 200);
  assert.equal(await offlineRes.text(), 'bundle:' + new URL(lazyUrl, scope).href);
});
