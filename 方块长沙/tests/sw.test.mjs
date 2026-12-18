import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import test from 'node:test';
import {runInNewContext} from 'node:vm';

const root = new URL('../', import.meta.url);
const scope = new URL('https://city.test/changsha/');
const source = await readFile(new URL('sw.js', root), 'utf8');
const offlineEntries = [
  'src/scooter-contract.mjs', 'src/scooter-model.mjs', 'src/scooter-session.mjs',
  'src/vehicle-contract.mjs', 'src/vehicle-motion.mjs', 'src/vehicle-models.mjs',
  'src/rental-shop.mjs', 'src/taxi-service.mjs',
  'src/dealership-world.mjs', 'src/taxi-ride-session.mjs', 'src/fashion-barber.mjs',
  'src/delivery-contract.mjs', 'src/delivery-routes.mjs', 'src/delivery.mjs',
  'src/render-pages.mjs', 'src/resource-pool.mjs', 'src/shadow-pass.mjs',
  'src/contact-shadows.mjs', 'src/spatial-grid.mjs',
  'src/phone-app-features.mjs',
  'src/changsha-milktea.mjs', 'src/noodle-shop.mjs',
  'src/activity-coordinator.mjs', 'src/overlay-manager.mjs',
  'src/driver-session.mjs', 'src/housing-catalog.mjs', 'src/garage-runtime.mjs', 'src/beta-diagnostics.mjs',
  'src/city-context.mjs', 'src/profile-portable.mjs', 'src/online-client.mjs',
  'src/venue-registry.mjs', 'src/venue-runtime.mjs', 'src/night-market.mjs',
];
const roomModules = [
  'src/room-protocol.mjs', 'src/multiplayer-client.mjs', 'src/multiplayer-peers.mjs',
  'src/ride-challenge.mjs', 'server/room-server.mjs', 'server/room-protocol.mjs',
];

async function offlineModuleClosure() {
  const pending = new Set(offlineEntries);
  for (const path of pending) {
    const file = new URL(path, root);
    const localPath = path.startsWith('vendor/three/addons/')
      ? path.replace('vendor/three/addons/', 'node_modules/three/examples/jsm/')
      : path.replace(/^vendor\/three\//, 'node_modules/three/build/');
    const code = await readFile(new URL(localPath, root), 'utf8');
    const imports = /(?:^|\n)\s*(?:import\s+(?:[^'";]*?\s+from\s+)?|export\s+(?:\*(?:\s+as\s+\w+)?|\{[^}]*\})\s+from\s+)['"]([^'"]+)['"]/g;
    for (const [, specifier] of code.matchAll(imports)) {
      if (specifier === 'three') pending.add('vendor/three/three.module.js');
      else if (specifier.startsWith('three/addons/')) pending.add('vendor/' + specifier);
      else if (specifier.startsWith('.')) pending.add(new URL(specifier, file).href.slice(root.href.length));
      else assert.fail(`Unmapped import in ${path}: ${specifier}`);
    }
  }
  return pending;
}

function worker(script) {
  const handlers = new Map();
  const stores = new Map();
  const cacheRequests = [];
  let online = true;
  let claimed = false;
  const caches = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const entries = stores.get(name);
      return {
        async put(url, response) { entries.set(url, response); },
        async match(url) { return entries.get(url)?.clone(); },
      };
    },
    async keys() { return [...stores.keys()]; },
    async delete(name) { return stores.delete(name); },
  };
  runInNewContext(script, {
    URL, Response, caches,
    async fetch(url) {
      if (!online) throw new Error('offline');
      cacheRequests.push(url);
      return new Response(url);
    },
    self: {
      registration: {scope: scope.href},
      async skipWaiting() {},
      clients: {async claim() { claimed = true; }},
      addEventListener(type, handler) { handlers.set(type, handler); },
    },
  });
  return {
    caches, cacheRequests, get claimed() { return claimed; },
    goOffline() { online = false; },
    async dispatch(type, request) {
      const pending = [];
      let response;
      handlers.get(type)({request, waitUntil: p => pending.push(p), respondWith: p => { response = p; }});
      await Promise.all(pending);
      return response;
    },
    fetch(path) { return this.dispatch('fetch', new Request(new URL(path, scope))); },
  };
}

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

test('development and built shells can load vehicle and rendering modules on first offline use', async () => {
  const closure = await offlineModuleClosure();
  assert.ok(closure.has('vendor/three/three.core.js'), 'Three.js core import was not traversed');
  assert.ok(closure.has('data/street-life.json'), 'Rental shop anchor data import was not traversed');
  assert.ok(closure.has('src/browser-crypto.mjs'), 'Taxi settlement ID import was not traversed');
  const modules = await collectBuildModules();
  const injected = source.replace("const VERSION = 'development'", "const VERSION = 'wp31-built'")
    .replace(/\/\* buildModules \*\/ \[[^\]]*\]/, () => JSON.stringify(modules));
  assert.ok(source.includes('/* buildModules */'));
  assert.ok(!injected.includes('/* buildModules */'));

  for (const [variant, script] of [['development', source], ['built', injected]]) {
    const sw = worker(script);
    await sw.dispatch('install');
    assert.ok(!sw.claimed, `${variant}: install claimed active clients`);
    sw.goOffline();
    for (const path of closure) {
      const url = new URL(path, scope).href;
      assert.ok(sw.cacheRequests.includes(url), `${variant}: missing offline module ${path}`);
      assert.equal(await (await sw.fetch(path)).text(), url, `${variant}: ${path}`);
    }
    for (const path of roomModules) {
      assert.ok(!sw.cacheRequests.includes(new URL(path, scope).href), `${variant}: precached ${path}`);
    }
    assert.equal(await sw.fetch('server/room-server.mjs'), undefined);
    for (const path of ['__game_lan', 'v1/me/profile', 'v1/city-ticket', 'account/session',
      'data/city-ticket.json', 'index.html?ticket=private', 'assets/accounts/avatar.png']) {
      assert.equal(await sw.fetch(path), undefined, path);
    }
  }
});

test('activation removes the previous development caches and preserves the installed shell', async () => {
  const sw = worker(source);
  const prefix = `bw-scope:${encodeURIComponent(new URL(scope).pathname)}:`;
  const old = ['shell-development-6', 'data-development-6', 'media-development-6', 'runtime-legacy'].map(name => prefix + name);
  const current = ['shell-development-14', 'data-development-14', 'media-development-14'].map(name => prefix + name);
  for (const name of [...old, 'other-app']) await sw.caches.open(name);
  await sw.dispatch('install');
  assert.deepEqual(await sw.caches.keys(), [...old, 'other-app', current[0]]);
  for (const name of current.slice(1)) await sw.caches.open(name);
  await sw.dispatch('activate');
  assert.deepEqual(await sw.caches.keys(), ['other-app', ...current]);
  assert.ok(sw.claimed);
  sw.goOffline();
  const path = 'src/vehicle-models.mjs';
  assert.equal(await (await sw.fetch(path)).text(), new URL(path, scope).href);
});
