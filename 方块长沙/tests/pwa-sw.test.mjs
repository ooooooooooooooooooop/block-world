import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {registerOffline} from '../src/pwa.mjs';

const root = new URL('../', import.meta.url);
const origin = 'https://city.test/';
const source = await readFile(new URL('sw.js', root), 'utf8');
const version = /const VERSION = '([^']+)'/.exec(source)[1];
const shell = 'bw-shell-' + version;
const runtime = 'bw-runtime-' + version;

function worker(script = source) {
  const handlers = new Map(), stores = new Map();
  let network = () => new Response('online');
  let claimed = false;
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
    URL, Response, caches, fetch: request => network(request),
    self: {
      registration: {scope: origin},
      clients: {claim: async () => { claimed = true; }},
      addEventListener: (type, handler) => handlers.set(type, handler),
    },
    get localStorage() { assert.fail('Accessed localStorage'); },
    get indexedDB() { assert.fail('Accessed IndexedDB'); },
  });
  return {
    stores, caches, setNetwork(fn) { network = fn; }, get claimed() { return claimed; },
    async event(type, props = {}) {
      const pending = [];
      let response;
      handlers.get(type)({...props, waitUntil: p => pending.push(p), respondWith: p => { response = p; }});
      await Promise.all(pending);
      return response;
    },
    fetch(path, init) { return this.event('fetch', {request: new Request(new URL(path, origin), init)}); },
  };
}

test('manifest fields, PNG dimensions and HTML wiring', async () => {
  const manifest = JSON.parse(await readFile(new URL('manifest.webmanifest', root), 'utf8'));
  assert.equal(manifest.name, '方块长沙');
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
  for (const path of ['/', '/styles.css', '/manifest.webmanifest', '/src/app.mjs', '/vendor/three/three.module.js']) {
    assert.ok(paths.includes(path), path);
  }
  assert.ok(paths.every(path => !path.startsWith('/data/')));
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
  assert.equal(await (await sw.fetch('/data/chunks/0_0.json')).text(), 'updated');
  sw.setNetwork(() => new Response('new chunk'));
  assert.equal(await (await sw.fetch('/data/chunks/0_0.json')).text(), 'new chunk');
  sw.setNetwork(() => { throw new Error('offline'); });
  assert.equal(await (await sw.fetch('/')).text(), 'updated');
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
  assert.equal(sw.stores.get(runtime).size, 0);
});

test('first-visit seed reuses resource URLs and bounds the runtime cache', async () => {
  const sw = worker(source.replace('RUNTIME_LIMIT = 1024', 'RUNTIME_LIMIT = 2'));
  const urls = ['/data/chunks/0_0.json', '/assets/sky.png'].map(path => new URL(path, origin).href);
  await sw.event('message', {data: {type: 'seed-offline', urls}});
  assert.deepEqual([...sw.stores.get(runtime).keys()], urls);
  await Promise.all([sw.fetch('/assets/next.png'), sw.fetch('/assets/last.png')]);
  assert.deepEqual([...sw.stores.get(runtime).keys()], ['/assets/next.png', '/assets/last.png'].map(path => origin.slice(0, -1) + path));
});

test('activation prunes obsolete game caches only and claims the client', async () => {
  const sw = worker();
  for (const name of ['bw-shell-old', 'bw-runtime-old', shell, runtime, 'other-app']) await sw.caches.open(name);
  await sw.event('activate');
  assert.deepEqual(await sw.caches.keys(), [shell, runtime, 'other-app']);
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
