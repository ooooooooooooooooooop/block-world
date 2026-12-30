import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {runInNewContext} from 'node:vm';

const root = new URL('../', import.meta.url);
const origin = 'https://city.test/';
const source = await readFile(new URL('sw.js', root), 'utf8');

function createHarness(script = source, {
  scope = origin,
  quota = 1024 * 1024 * 1024,
  nowStart = 1_000_000,
  deleteDelayMs = 0,
  matchDelayMs = 0,
} = {}) {
  const handlers = new Map();
  const stores = new Map();
  let nowMs = nowStart;
  let nextTimerId = 1;
  const timers = new Map();
  let network = () => makeTrackedResponse('online');
  let activeDeletes = 0;
  let activeMatches = 0;
  const stats = {
    estimateCalls: 0,
    lruPuts: 0,
    lruPutBytes: 0,
    arrayBufferCalls: 0,
    networkCalls: 0,
    networkRequests: [],
    maxConcurrentDeletes: 0,
    maxConcurrentMatches: 0,
    deleteOrder: [],
  };

  function makeTrackedResponse(body, {status = 200, headers = {}, includeContentLength = true} = {}) {
    const raw = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
    const hdrs = new Headers(headers);
    if (includeContentLength && !hdrs.has('Content-Length')) {
      hdrs.set('Content-Length', String(raw.length));
    }
    const wrap = () => ({
      status,
      ok: status >= 200 && status < 300,
      redirected: false,
      headers: hdrs,
      clone() { return wrap(); },
      async arrayBuffer() {
        stats.arrayBufferCalls++;
        const copy = new Uint8Array(raw.length);
        copy.set(raw);
        return copy.buffer;
      },
      async json() { return JSON.parse(raw.toString('utf8')); },
      async text() { return raw.toString('utf8'); },
    });
    return wrap();
  }

  class MockResponse {
    constructor(body = '', init = {}) {
      return makeTrackedResponse(body, {status: init.status ?? 200, headers: init.headers ?? {}, includeContentLength: true});
    }
    static error() {
      return {status: 0, type: 'error', redirected: false, headers: new Headers()};
    }
  }

  const caches = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const items = stores.get(name);
      return {
        async put(key, value) {
          const k = typeof key === 'string' ? key : key.url;
          if (k.includes('/__lru/')) {
            stats.lruPuts++;
            const txt = await value.clone().text();
            stats.lruPutBytes += Buffer.byteLength(txt);
            items.set(k, makeTrackedResponse(txt));
            return;
          }
          items.set(k, value);
        },
        async match(key) {
          activeMatches++;
          stats.maxConcurrentMatches = Math.max(stats.maxConcurrentMatches, activeMatches);
          try {
            if (matchDelayMs > 0) await new Promise(r => setTimeout(r, matchDelayMs));
            const k = typeof key === 'string' ? key : key.url;
            return items.get(k)?.clone();
          } finally {
            activeMatches--;
          }
        },
        async keys() { return [...items.keys()]; },
        async delete(key) {
          activeDeletes++;
          stats.maxConcurrentDeletes = Math.max(stats.maxConcurrentDeletes, activeDeletes);
          const k = typeof key === 'string' ? key : key.url;
          stats.deleteOrder.push(k);
          try {
            if (deleteDelayMs > 0) await new Promise(r => setTimeout(r, deleteDelayMs));
            return items.delete(k);
          } finally {
            activeDeletes--;
          }
        },
      };
    },
    async keys() { return [...stores.keys()]; },
    async delete(name) { return stores.delete(name); },
  };

  function fakeSetTimeout(fn, delay) {
    const id = nextTimerId++;
    timers.set(id, {fn, runAt: nowMs + delay});
    return id;
  }
  function fakeClearTimeout(id) {
    timers.delete(id);
  }

  const FakeDate = class extends Date {
    static now() { return nowMs; }
  };

  const selfObj = {
    registration: {scope},
    navigator: {
      storage: {
        async estimate() {
          stats.estimateCalls++;
          return {quota, usage: 0};
        },
      },
    },
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    skipWaiting: async () => {},
    clients: {claim: async () => {}},
    addEventListener: (type, handler) => handlers.set(type, handler),
  };

  runInNewContext(script, {
    URL,
    Headers,
    Date: FakeDate,
    Response: MockResponse,
    caches,
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    fetch: async (request, options) => {
      stats.networkCalls++;
      stats.networkRequests.push({
        url: typeof request === 'string' ? request : request.url,
        options,
      });
      return network(request, options);
    },
    self: selfObj,
  });

  return {
    stores,
    caches,
    stats,
    timers,
    makeTrackedResponse,
    setNetwork(fn) { network = fn; },
    setQuota(v) { quota = v; },
    advanceTime(ms) { nowMs += ms; },
    async flushTimers() {
      const due = [...timers.entries()].filter(([, t]) => t.runAt <= nowMs);
      for (const [id, t] of due) {
        timers.delete(id);
        t.fn();
      }
      await new Promise(r => setTimeout(r, 10));
    },
    resetStats() {
      stats.estimateCalls = 0;
      stats.lruPuts = 0;
      stats.lruPutBytes = 0;
      stats.arrayBufferCalls = 0;
      stats.networkCalls = 0;
      stats.networkRequests.length = 0;
      stats.maxConcurrentDeletes = 0;
      stats.maxConcurrentMatches = 0;
      stats.deleteOrder.length = 0;
    },
    async event(type, props = {}) {
      const pending = [];
      let response;
      handlers.get(type)({
        ...props,
        waitUntil: p => pending.push(p),
        respondWith: p => { response = p; },
      });
      await Promise.all(pending);
      return response;
    },
    fetch(path, init) {
      return this.event('fetch', {request: new Request(new URL(path, scope), init)});
    },
    async readLru(cacheName, shellName = 'bw-shell-development-14') {
      const id = new URL('__lru/' + cacheName, scope).href;
      const entry = stores.get(shellName)?.get(id);
      return entry ? await entry.clone().json() : null;
    },
  };
}

test('offline reload fix: cities/ and shared-assets/ are classified, cached, and served offline', async () => {
  const sw = createHarness();
  sw.setNetwork(req => {
    const url = typeof req === 'string' ? req : req.url;
    return sw.makeTrackedResponse(JSON.stringify({url}));
  });

  for (const path of [
    '/cities/changsha/manifest.json',
    '/cities/changsha/overrides.json',
    '/shared-assets/catalog.json',
  ]) {
    const res = await sw.fetch(path);
    assert.equal(res.status, 200, path);
    assert.deepEqual(await res.json(), {url: origin + path.slice(1)});
  }

  // Excluded endpoints stay uncached.
  for (const excluded of ['/city', '/city/ws', '/health', '/v1/me/profile', '/cities/raw/secret.json']) {
    assert.equal(await sw.fetch(excluded), undefined, excluded);
  }

  // Go completely offline: all city pack & shared-assets JSONs must still serve cleanly.
  sw.setNetwork(() => { throw new TypeError('Failed to fetch'); });
  for (const path of [
    '/cities/changsha/manifest.json',
    '/cities/changsha/overrides.json',
    '/shared-assets/catalog.json',
  ]) {
    const offline = await sw.fetch(path);
    assert.equal(offline.status, 200, 'offline ' + path);
    assert.deepEqual(await offline.json(), {url: origin + path.slice(1)});
  }

  // Also verify seed-offline captures cities/ and shared-assets/.
  const seedSw = createHarness();
  seedSw.setNetwork(url => seedSw.makeTrackedResponse(JSON.stringify({seeded: url})));
  await seedSw.event('message', {
    data: {
      type: 'seed-offline',
      urls: [origin + 'cities/changsha/manifest.json', origin + 'shared-assets/catalog.json'],
    },
  });
  seedSw.setNetwork(() => { throw new TypeError('offline'); });
  const seededManifest = await seedSw.fetch('/cities/changsha/manifest.json');
  assert.equal(seededManifest.status, 200);
  assert.deepEqual(await seededManifest.json(), {seeded: origin + 'cities/changsha/manifest.json'});
});

test('Content-Length fast-path avoids arrayBuffer() copies while falling back cleanly on missing/invalid headers', async () => {
  const sw = createHarness();
  sw.setNetwork(() => sw.makeTrackedResponse('0123456789', {includeContentLength: true}));
  await sw.fetch('/data/chunks/fast_0.json');
  assert.equal(sw.stats.arrayBufferCalls, 0, 'valid Content-Length should avoid arrayBuffer() clone');

  // Missing Content-Length falls back to arrayBuffer().
  sw.setNetwork(() => sw.makeTrackedResponse('abcdef', {includeContentLength: false}));
  await sw.fetch('/data/chunks/no_cl.json');
  assert.equal(sw.stats.arrayBufferCalls, 1);

  // Malformed Content-Length falls back safely to arrayBuffer().
  sw.setNetwork(() => sw.makeTrackedResponse('xyz', {headers: {'Content-Length': 'not-a-number'}, includeContentLength: false}));
  await sw.fetch('/data/chunks/bad_cl.json');
  assert.equal(sw.stats.arrayBufferCalls, 2);

  await sw.event('message', {data: {type: 'flush-lru'}});
  assert.deepEqual(await sw.readLru('bw-data-development-14'), [
    [origin + 'data/chunks/fast_0.json', 10],
    [origin + 'data/chunks/no_cl.json', 6],
    [origin + 'data/chunks/bad_cl.json', 3],
  ]);
});

test('debounced __lru flush coalesces 100 sequential fetches and caches storage.estimate() across 30s TTL', async () => {
  const sw = createHarness();
  sw.setNetwork(() => sw.makeTrackedResponse('chunk-body-16byt')); // 16 bytes

  for (let i = 0; i < 100; i++) {
    await sw.fetch(`/data/chunks/seq_${i}.json`);
  }
  // 100 sequential fetches should trigger 1 threshold flush (at 64) + 1 pending idle timer, NOT 100 flushes!
  assert.equal(sw.stats.lruPuts, 1, '100 sequential writes should coalesce to 1 threshold flush before idle timer');
  assert.equal(sw.stats.estimateCalls, 1, 'storage.estimate() should be cached within 30s TTL');
  assert.equal(sw.stats.arrayBufferCalls, 0, 'Content-Length fast-path should do 0 arrayBuffer copies');
  assert.equal(sw.timers.size, 1, 'remaining 36 dirty updates should schedule 1 idle timer');

  // Advancing 2,000ms fires the idle timer and flushes all 100 entries.
  sw.advanceTime(2000);
  await sw.flushTimers();
  assert.equal(sw.stats.lruPuts, 2);
  const persisted = await sw.readLru('bw-data-development-14');
  assert.equal(persisted.length, 100);
  assert.equal(persisted[0][0], origin + 'data/chunks/seq_0.json');
  assert.equal(persisted[99][0], origin + 'data/chunks/seq_99.json');

  // Advancing beyond 30s TTL triggers a fresh storage.estimate() on the next fetch.
  sw.advanceTime(31_000);
  await sw.fetch('/data/chunks/after_ttl.json');
  assert.equal(sw.stats.estimateCalls, 2);
});

test('O(1) running totalBytes and bounded parallel eviction preserve exact LRU order', async () => {
  // 50 entries x 10 bytes = 500 bytes; then shrink quota so DATA budget = 100 bytes (evicts 41 entries!).
  const sw = createHarness(source, {quota: 2000, deleteDelayMs: 5});
  sw.setNetwork(() => sw.makeTrackedResponse('0123456789')); // 10 bytes
  for (let i = 0; i < 50; i++) {
    await sw.fetch(`/data/chunks/ev_${i}.json`);
  }
  assert.equal(sw.stores.get('bw-data-development-14').size, 50);

  // Shrink quota to 200 (DATA budget = 100 bytes) and advance TTL so fresh budget triggers eviction.
  sw.setQuota(200);
  sw.advanceTime(35_000);
  sw.resetStats();
  await sw.fetch('/data/chunks/ev_trigger.json');

  assert.equal(sw.stores.get('bw-data-development-14').size, 10, '100-byte budget keeps exactly 10 x 10B chunks');
  assert.ok(sw.stats.maxConcurrentDeletes > 1 && sw.stats.maxConcurrentDeletes <= 16,
    `eviction should run in bounded parallel batches (<=16), saw maxConcurrentDeletes=${sw.stats.maxConcurrentDeletes}`);
  // Eviction flushes __lru immediately without waiting for idle timer.
  assert.equal(sw.stats.lruPuts, 1);
  const kept = await sw.readLru('bw-data-development-14');
  assert.deepEqual(
    kept.map(([u]) => u),
    [...Array.from({length: 9}, (_, i) => `${origin}data/chunks/ev_${41 + i}.json`), `${origin}data/chunks/ev_trigger.json`],
  );
});

test('cold missing-__lru repair runs in bounded parallel batches and uses Content-Length fast-path', async () => {
  const sw = createHarness(source, {matchDelayMs: 5});
  const dataCache = await sw.caches.open('bw-data-development-14');
  for (let i = 0; i < 40; i++) {
    await dataCache.put(`${origin}data/chunks/cold_${i}.json`, sw.makeTrackedResponse('12345678'));
  }
  sw.resetStats();
  sw.setNetwork(() => sw.makeTrackedResponse('12345678'));
  await sw.fetch('/data/chunks/cold_new.json');

  assert.ok(sw.stats.maxConcurrentMatches > 1 && sw.stats.maxConcurrentMatches <= 16,
    `cold repair should run in bounded parallel batches (<=16), saw ${sw.stats.maxConcurrentMatches}`);
  assert.equal(sw.stats.arrayBufferCalls, 0, 'cold repair should read Content-Length without arrayBuffer copies');
  assert.equal(sw.stats.lruPuts, 1, 'cold repair should flush repaired index immediately');
  assert.equal((await sw.readLru('bw-data-development-14')).length, 41);
});

test('built sw.js serves versioned chunks, bundles, and city packs cache-first while keeping navigation network-first', async () => {
  const builtScript = source
    .replace("const VERSION = 'development'", "const VERSION = 'abcdef1234567890abcd'")
    .replace('const SMALL_SHELL = false', 'const SMALL_SHELL = true')
    .replace('/* publicEntries */ []', JSON.stringify(['./assets/bundles/app-1234ABCD.js']))
    .replace(/\/\* buildModules \*\/ \[[^\]]*\]/, JSON.stringify([
      './assets/bundles/app-1234ABCD.js',
      './assets/bundles/chunk-wuyi-5678EFGH.js',
    ]));
  const sw = createHarness(builtScript);
  let seq = 0;
  sw.setNetwork(req => {
    const url = typeof req === 'string' ? req : req.url;
    return sw.makeTrackedResponse(`v${++seq}:${url}`);
  });

  // First fetch populates cache (cache miss -> network).
  const firstChunk = await (await sw.fetch('/data/chunks/-3_0.json')).text();
  const firstCity = await (await sw.fetch('/cities/changsha/manifest.json')).text();
  const firstBundle = await (await sw.fetch('/assets/bundles/chunk-wuyi-5678EFGH.js')).text();
  assert.equal(sw.stats.networkCalls, 3);

  // Revisit in built mode must hit cache-first with ZERO network requests!
  sw.resetStats();
  assert.equal(await (await sw.fetch('/data/chunks/-3_0.json')).text(), firstChunk);
  assert.equal(await (await sw.fetch('/cities/changsha/manifest.json')).text(), firstCity);
  assert.equal(await (await sw.fetch('/assets/bundles/chunk-wuyi-5678EFGH.js')).text(), firstBundle);
  assert.equal(sw.stats.networkCalls, 0, 'versioned immutable assets must serve cache-first with 0 network calls');

  // Navigation HTML must ALWAYS revalidate against network with cache: no-cache.
  const nav1 = await (await sw.fetch('/index.html')).text();
  const nav2 = await (await sw.fetch('/index.html')).text();
  assert.notEqual(nav1, nav2);
  assert.equal(sw.stats.networkCalls, 2);
  assert.equal(sw.stats.networkRequests[0].options?.cache, 'no-cache');
});

test('install precache bounds concurrency to <=6 and avoids cache:reload for versioned/hashed URLs', async () => {
  const bundles = Array.from({length: 18}, (_, i) => `./assets/bundles/chunk-m${i}-ABCD1234.js`);
  const script = source
    .replace("const VERSION = 'development'", "const VERSION = 'fedcba9876543210fedc'")
    .replace(/\/\* buildModules \*\/ \[[^\]]*\]/, JSON.stringify(bundles))
    .replaceAll("'./styles.css'", "'./styles.css?v=12345678'");
  const sw = createHarness(script);
  let activeFetches = 0;
  let maxConcurrentFetches = 0;
  const seenOptions = new Map();
  sw.setNetwork(async (url, opts) => {
    activeFetches++;
    maxConcurrentFetches = Math.max(maxConcurrentFetches, activeFetches);
    seenOptions.set(url, opts);
    await new Promise(r => setTimeout(r, 5));
    activeFetches--;
    return sw.makeTrackedResponse('ok:' + url);
  });

  await sw.event('install');
  assert.ok(maxConcurrentFetches > 1 && maxConcurrentFetches <= 6,
    `install precache concurrency should be bounded to <=6, saw ${maxConcurrentFetches}`);
  assert.equal(seenOptions.get(origin + 'assets/bundles/chunk-m0-ABCD1234.js'), undefined,
    'content-hashed bundles should not force cache:reload');
  assert.equal(seenOptions.get(origin + 'styles.css?v=12345678'), undefined,
    'query-versioned stylesheet should not force cache:reload');
  assert.equal(seenOptions.get(origin)?.cache, 'reload',
    'unversioned root entry should keep cache:reload');
});
