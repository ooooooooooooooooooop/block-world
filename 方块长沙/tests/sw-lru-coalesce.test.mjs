import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {runInNewContext} from 'node:vm';

const root = new URL('../', import.meta.url);
const origin = 'https://city.test/';
const source = await readFile(new URL('sw.js', root), 'utf8');
const version = 'development-14';
const SHELL = 'bw-shell-' + version;
const DATA = 'bw-data-' + version;
const MEDIA = 'bw-media-' + version;

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return {promise, resolve, reject};
}

function createSwHarness(script = source, {
  scope = origin,
  estimate = async () => ({quota: 1024 * 1024 * 1024, usage: 0}),
  withStorage = true,
} = {}) {
  const handlers = new Map();
  const stores = new Map();
  let network = () => new Response('online');
  let estimateImpl = estimate;
  let openHook = null;
  let handleHook = null;
  let openCounter = 0;
  const calls = {
    cachesOpen: [],
    estimate: 0,
    lruPuts: [],
    cachePuts: [],
    cacheDeletes: [],
  };

  const caches = {
    async open(name) {
      calls.cachesOpen.push(name);
      if (openHook) {
        const override = await openHook(name);
        if (override !== undefined) return override;
      }
      if (!stores.has(name)) stores.set(name, new Map());
      const items = stores.get(name);
      const handleId = ++openCounter;
      const baseHandle = {
        handleId,
        async put(key, value) {
          if (name === SHELL && typeof key === 'string' && key.includes('/__lru/')) {
            const text = await value.clone().text();
            calls.lruPuts.push({key, text, bytes: Buffer.byteLength(text)});
          } else {
            calls.cachePuts.push({name, key});
          }
          items.delete(key);
          items.set(key, value);
        },
        async match(key) {
          return items.get(key)?.clone();
        },
        async keys() {
          return [...items.keys()];
        },
        async delete(key) {
          calls.cacheDeletes.push({name, key});
          return items.delete(key);
        },
      };
      return handleHook ? handleHook(name, baseHandle) : baseHandle;
    },
    async keys() { return [...stores.keys()]; },
    async delete(name) { return stores.delete(name); },
  };

  const selfObj = {
    registration: {scope},
    skipWaiting: async () => {},
    clients: {claim: async () => {}},
    addEventListener: (type, handler) => handlers.set(type, handler),
  };
  if (withStorage) {
    selfObj.navigator = {
      storage: {
        async estimate() {
          calls.estimate++;
          return await estimateImpl();
        },
      },
    };
  }

  runInNewContext(script, {
    URL,
    Response,
    caches,
    fetch: (request, options) => network(request, options),
    self: selfObj,
  });

  return {
    stores,
    caches,
    calls,
    resetCalls() {
      calls.cachesOpen.length = 0;
      calls.estimate = 0;
      calls.lruPuts.length = 0;
      calls.cachePuts.length = 0;
      calls.cacheDeletes.length = 0;
    },
    setNetwork(fn) { network = fn; },
    setEstimate(fn) { estimateImpl = fn; },
    setOpenHook(fn) { openHook = fn; },
    setHandleHook(fn) { handleHook = fn; },
    dispatch(type, props = {}) {
      const pending = [];
      let response;
      handlers.get(type)({
        ...props,
        waitUntil: p => pending.push(p),
        respondWith: p => { response = p; },
      });
      return {
        response,
        waitUntil: Promise.all(pending),
      };
    },
    async event(type, props = {}) {
      const {response, waitUntil} = this.dispatch(type, props);
      await waitUntil;
      return response;
    },
    fetch(path, init) {
      return this.event('fetch', {request: new Request(new URL(path, scope), init)});
    },
    fetchDetached(path, init) {
      return this.dispatch('fetch', {request: new Request(new URL(path, scope), init)});
    },
    async readLru(cacheName) {
      const id = new URL('__lru/' + cacheName, scope).href;
      const entry = stores.get(SHELL)?.get(id);
      return entry ? await entry.clone().json() : null;
    },
  };
}

test('4A: caches.open() is cached across requests and invalidated on rejection, activate, and runtime errors', async () => {
  const sw = createSwHarness();
  sw.setNetwork(() => new Response('chunk-data'));

  // Multiple fetches to DATA reuse the cached DATA and SHELL handles.
  await sw.fetch('/data/chunks/0_0.json');
  await sw.fetch('/data/chunks/0_1.json');
  await sw.fetch('/data/chunks/0_2.json');
  assert.deepEqual(sw.calls.cachesOpen, [DATA, SHELL]);

  // activate clears openCaches so the next request re-opens fresh handles.
  sw.resetCalls();
  await sw.event('activate');
  await sw.fetch('/data/chunks/0_3.json');
  assert.deepEqual(sw.calls.cachesOpen, [DATA, SHELL]);

  // Rejection in caches.open() must evict the rejected promise so the next request retries.
  sw.resetCalls();
  let failOpenOnce = true;
  sw.setOpenHook(async name => {
    if (name === MEDIA && failOpenOnce) {
      failOpenOnce = false;
      throw new Error('transient open failure');
    }
  });
  await sw.fetch('/assets/retry-open.webp');
  assert.deepEqual(sw.calls.cachesOpen, [MEDIA]);
  assert.equal(sw.stores.get(MEDIA), undefined);
  await sw.fetch('/assets/retry-open.webp');
  assert.deepEqual(sw.calls.cachesOpen, [MEDIA, MEDIA]);
  assert.ok(sw.stores.get(MEDIA).has(origin + 'assets/retry-open.webp'));
  sw.setOpenHook(null);

  // Runtime cache.match error invalidates openCaches so subsequent offline fallback re-opens cleanly.
  sw.resetCalls();
  let failDataMatchOnce = true;
  sw.setHandleHook((name, handle) => {
    if (name !== DATA) return handle;
    return {
      ...handle,
      async match(key) {
        if (failDataMatchOnce) {
          failDataMatchOnce = false;
          throw new Error('stale cache handle on match');
        }
        return handle.match(key);
      },
    };
  });
  await sw.event('activate'); // force handleHook to wrap next DATA open
  sw.setNetwork(() => { throw new Error('offline'); });
  const failedRes = await sw.fetch('/data/chunks/0_0.json');
  assert.equal(failedRes.type, 'error');
  assert.deepEqual(sw.calls.cachesOpen, [DATA]);
  // Next offline fetch re-opens DATA fresh and succeeds.
  const recoveredRes = await sw.fetch('/data/chunks/0_0.json');
  assert.equal(recoveredRes.status, 200);
  assert.equal(await recoveredRes.text(), 'chunk-data');
  assert.deepEqual(sw.calls.cachesOpen, [DATA, DATA, SHELL]);

  // Runtime error inside record() (cache.put failure) also invalidates openCaches.
  sw.resetCalls();
  let failDataPutOnce = true;
  sw.setHandleHook((name, handle) => {
    if (name !== DATA) return handle;
    return {
      ...handle,
      async put(key, value) {
        if (failDataPutOnce) {
          failDataPutOnce = false;
          throw new Error('stale cache handle on put');
        }
        return handle.put(key, value);
      },
    };
  });
  await sw.event('activate');
  sw.setNetwork(() => new Response('fresh-chunk'));
  await sw.fetch('/data/chunks/0_4.json');
  // Error deleted DATA and SHELL from openCaches; next write re-opens fresh handles and succeeds.
  sw.resetCalls();
  await sw.fetch('/data/chunks/0_5.json');
  assert.deepEqual(sw.calls.cachesOpen, [DATA, SHELL]);
  assert.ok(sw.stores.get(DATA).has(origin + 'data/chunks/0_5.json'));
});

test('4B: storage.estimate() is burst-scoped only, clears between sequential events, and refreshes on error and before eviction/rejection', async () => {
  // 1) Reused within seed-offline batch, cleared when batch ends, and shrinking quota between sequential fetches evicts immediately.
  let quota = 100; // DATA budget = floor(100 * 0.5) = 50 bytes
  const sw = createSwHarness(source, {estimate: async () => ({quota, usage: 0})});
  sw.setNetwork(() => new Response('0123456789')); // 10 bytes each

  const seedUrls = Array.from({length: 5}, (_, i) => `${origin}data/chunks/s_${i}.json`);
  await sw.event('message', {data: {type: 'seed-offline', urls: seedUrls}});
  assert.equal(sw.calls.estimate, 1, 'seed-offline batch should reuse one estimate()');
  assert.equal(sw.stores.get(DATA).size, 5);

  // Sequential event after batch ends: shrink quota to 40 (DATA budget = 20 bytes).
  // Must NOT reuse stale quota from the finished batch — must evict immediately!
  quota = 40;
  sw.resetCalls();
  await sw.fetch('/data/chunks/seq_1.json');
  assert.equal(sw.calls.estimate, 1, 'sequential fetch after batch must call estimate() fresh');
  assert.deepEqual(
    [...sw.stores.get(DATA).keys()],
    [`${origin}data/chunks/s_4.json`, `${origin}data/chunks/seq_1.json`],
  );

  // 2) Concurrent burst reuses estimate() when well under budget, and refreshes fresh BEFORE bytes > budget eviction.
  quota = 40; // budget = 20 bytes
  const burstEstimateDone = deferred();
  const releaseB0Put = deferred();
  const burstSw = createSwHarness(source, {
    estimate: async () => {
      const value = {quota, usage: 0};
      burstEstimateDone.resolve();
      return value;
    },
  });
  burstSw.setHandleHook((name, handle) => {
    if (name !== DATA) return handle;
    return {
      ...handle,
      async put(key, value) {
        if (key === origin + 'data/chunks/b_0.json') {
          await releaseB0Put.promise;
        }
        return handle.put(key, value);
      },
    };
  });
  burstSw.setNetwork(() => new Response('0123456789')); // 10 bytes
  const f1 = burstSw.fetchDetached('/data/chunks/b_0.json');
  await burstEstimateDone.promise; // b_0 has already read and cached quota = 40 (budget = 20)
  // Queue b_1 and b_2 in the SAME burst while b_0 is still paused in cache.put!
  const f2 = burstSw.fetchDetached('/data/chunks/b_1.json');
  const f3 = burstSw.fetchDetached('/data/chunks/b_2.json');
  await Promise.all([f2.response, f3.response]);
  // Grow quota mid-burst to 100 (budget = 50 bytes) BEFORE releasing b_0!
  quota = 100;
  releaseB0Put.resolve();
  await Promise.all([f1.waitUntil, f2.waitUntil, f3.waitUntil]);
  // b_0 called estimate (#1, got 40), b_1 reused cached 40 (bytes=20<=20 -> 0 calls),
  // b_2 saw bytes=30>20 and refreshed fresh (#2, got 100 -> budget=50) -> 0 evictions!
  assert.equal(burstSw.stores.get(DATA).size, 3, 'bytes > budget must refresh estimate() fresh and avoid false eviction');
  assert.equal(burstSw.calls.cacheDeletes.length, 0);
  assert.equal(burstSw.calls.estimate, 2, 'burst should reuse estimate for b_1 and refresh fresh on b_2 eviction check');

  // 3) Burst refreshes estimate() fresh BEFORE size > budget rejection branch!
  let rejectQuota = 20; // DATA budget = 10 bytes
  const rejectEstimateDone = deferred();
  const releaseR0Put = deferred();
  const rejectSw = createSwHarness(source, {
    estimate: async () => {
      const value = {quota: rejectQuota, usage: 0};
      rejectEstimateDone.resolve();
      return value;
    },
  });
  rejectSw.setHandleHook((name, handle) => {
    if (name !== DATA) return handle;
    return {
      ...handle,
      async put(key, value) {
        if (key === origin + 'data/chunks/r_0.json') {
          await releaseR0Put.promise;
        }
        return handle.put(key, value);
      },
    };
  });
  rejectSw.setNetwork(req => new Response(req.url.endsWith('r_0.json') ? '12345' : '012345678901234'));
  const r1 = rejectSw.fetchDetached('/data/chunks/r_0.json');
  await rejectEstimateDone.promise; // r_0 has already cached rejectQuota = 20 (budget = 10)
  const r2 = rejectSw.fetchDetached('/data/chunks/r_1.json');
  await r2.response; // r_1 (15 bytes > 10-byte cached budget) is queued in the SAME burst!
  // Grow quota mid-burst so 15-byte item actually fits (budget = 50 bytes).
  rejectQuota = 100;
  releaseR0Put.resolve();
  await Promise.all([r1.waitUntil, r2.waitUntil]);
  assert.ok(rejectSw.stores.get(DATA).has(origin + 'data/chunks/r_1.json'),
    'size > budget must refresh estimate() fresh before rejecting');
  assert.equal(rejectSw.calls.cacheDeletes.length, 0);
  assert.equal(rejectSw.calls.estimate, 2, 'size > budget must trigger exactly one fresh estimate() refresh');

  // 4) estimate() throwing clears any cached quota rather than caching undefined/error across a burst.
  let throwOnce = true;
  const errSw = createSwHarness(source, {
    estimate: async () => {
      if (throwOnce) {
        throwOnce = false;
        throw new Error('estimate unavailable');
      }
      return {quota: 20, usage: 0}; // DATA budget = 10 bytes
    },
  });
  errSw.setNetwork(() => new Response('0123456789')); // 10 bytes
  await errSw.event('message', {
    data: {type: 'seed-offline', urls: [`${origin}data/chunks/e_0.json`, `${origin}data/chunks/e_1.json`]},
  });
  // First estimate threw -> not cached -> second item called estimate fresh (budget=10) -> evicted e_0!
  assert.equal(errSw.calls.estimate, 2);
  assert.deepEqual([...errSw.stores.get(DATA).keys()], [`${origin}data/chunks/e_1.json`]);
});

test('4C Fix 1: read-only tail-HIT skips metadata.put(), non-tail HIT persists, and Write #1 + Tail-HIT #2 still flushes dirty state', async () => {
  const sw = createSwHarness();
  sw.setNetwork(() => new Response('payload-10'));
  await sw.fetch('/data/chunks/c_0.json');
  await sw.fetch('/data/chunks/c_1.json');
  assert.deepEqual(await sw.readLru(DATA), [
    [origin + 'data/chunks/c_0.json', 10],
    [origin + 'data/chunks/c_1.json', 10],
  ]);

  // Go offline: read-only tail HIT on c_1 should skip metadata.put() completely.
  sw.setNetwork(() => { throw new Error('offline'); });
  sw.resetCalls();
  const tailHit = await sw.fetch('/data/chunks/c_1.json');
  assert.equal(tailHit.status, 200);
  assert.equal(sw.calls.lruPuts.length, 0, 'tail-only read HIT must skip metadata.put()');

  // Read-only non-tail HIT on c_0 promotes c_0 to tail and persists __lru/DATA.
  sw.resetCalls();
  const nonTailHit = await sw.fetch('/data/chunks/c_0.json');
  assert.equal(nonTailHit.status, 200);
  assert.equal(sw.calls.lruPuts.length, 1);
  assert.deepEqual(await sw.readLru(DATA), [
    [origin + 'data/chunks/c_1.json', 10],
    [origin + 'data/chunks/c_0.json', 10],
  ]);

  // Write Job #1 (c_2) + queued Read-only Tail-HIT Job #2 (c_2) MUST still flush Job #1's dirty state!
  const putStarted = deferred();
  const releasePut = deferred();
  let interceptNextPut = true;
  sw.setHandleHook((name, handle) => {
    if (name !== DATA) return handle;
    return {
      ...handle,
      async put(key, value) {
        if (interceptNextPut && key === origin + 'data/chunks/c_2.json') {
          interceptNextPut = false;
          await handle.put(key, value); // visible to subsequent cache.match
          putStarted.resolve();
          await releasePut.promise;
          return;
        }
        return handle.put(key, value);
      },
    };
  });
  await sw.event('activate'); // bind hooked DATA handle
  sw.resetCalls();

  // Start online write for c_2 (will pause inside record() right after cache.put).
  sw.setNetwork(() => new Response('payload-22'));
  const writeJob = sw.fetchDetached('/data/chunks/c_2.json');
  await putStarted.promise;

  // While writeJob is still running inside pending, issue an offline read-only HIT on c_2 (which will be the tail!).
  sw.setNetwork(() => { throw new Error('offline'); });
  const hitJob = sw.fetchDetached('/data/chunks/c_2.json');
  const hitRes = await hitJob.response;
  assert.equal(hitRes.status, 200);
  assert.equal(await hitRes.text(), 'payload-22');

  // Release writeJob: Job #1 defers because Job #2 is queued, then Job #2 sees tailKey===c_2 AND dirty.has(DATA)===true -> flushes!
  releasePut.resolve();
  await Promise.all([writeJob.waitUntil, hitJob.waitUntil]);
  assert.equal(sw.calls.lruPuts.length, 1, 'Write #1 + Tail-HIT #2 must coalesce to exactly 1 metadata.put()');
  assert.deepEqual(await sw.readLru(DATA), [
    [origin + 'data/chunks/c_1.json', 10],
    [origin + 'data/chunks/c_0.json', 10],
    [origin + 'data/chunks/c_2.json', 10],
  ]);

  // Cold-start repair marks dirty and persists even on a read-only tail HIT.
  const coldSw = createSwHarness();
  const dataCache = await coldSw.caches.open(DATA);
  await dataCache.put(origin + 'data/chunks/repaired_0.json', new Response('abcd'));
  // Note: __lru/DATA does NOT exist in SHELL yet!
  coldSw.setNetwork(() => { throw new Error('offline'); });
  coldSw.resetCalls();
  const repairedHit = await coldSw.fetch('/data/chunks/repaired_0.json');
  assert.equal(repairedHit.status, 200);
  assert.equal(coldSw.calls.lruPuts.length, 1, 'cold-start rebuild must persist even on tail HIT');
  assert.deepEqual(await coldSw.readLru(DATA), [[origin + 'data/chunks/repaired_0.json', 4]]);
});

test('4C Fix 2: per-cache queued isolation ensures a queued MEDIA job never suppresses flushing __lru/DATA', async () => {
  const sw = createSwHarness();
  const dataPutEntered = deferred();
  const releaseDataPut = deferred();
  const mediaPutEntered = deferred();
  const releaseMediaPut = deferred();

  sw.setHandleHook((name, handle) => ({
    ...handle,
    async put(key, value) {
      if (name === DATA && key === origin + 'data/chunks/iso_0.json') {
        dataPutEntered.resolve();
        await releaseDataPut.promise;
      }
      if (name === MEDIA && key === origin + 'assets/iso_0.webp') {
        mediaPutEntered.resolve();
        await releaseMediaPut.promise;
      }
      return handle.put(key, value);
    },
  }));

  sw.setNetwork(() => new Response('abcdef'));
  const dataReq = sw.fetchDetached('/data/chunks/iso_0.json');
  await dataPutEntered.promise;

  // Queue MEDIA job while DATA job is still executing on pending!
  const mediaReq = sw.fetchDetached('/assets/iso_0.webp');
  await mediaReq.response; // MEDIA job is now queued on pending behind DATA!

  // Release DATA job while MEDIA job remains blocked!
  releaseDataPut.resolve();
  await mediaPutEntered.promise;

  // Even though MEDIA is still running/unfinished, __lru/DATA MUST ALREADY BE FLUSHED!
  assert.deepEqual(await sw.readLru(DATA), [[origin + 'data/chunks/iso_0.json', 6]],
    'queued MEDIA job must not suppress flushing __lru/DATA');
  assert.equal(await sw.readLru(MEDIA), null, 'MEDIA has not finished yet');

  // Now release MEDIA job and confirm __lru/MEDIA flushes too.
  releaseMediaPut.resolve();
  await Promise.all([dataReq.waitUntil, mediaReq.waitUntil]);
  assert.deepEqual(await sw.readLru(MEDIA), [[origin + 'assets/iso_0.webp', 6]]);
});

test('4C Fix 3: throwing Job #2 still flushes Job #1 deferred dirty metadata in finally', async () => {
  const sw = createSwHarness();
  const job1Entered = deferred();
  const releaseJob1 = deferred();
  let failKey = origin + 'data/chunks/err_2.json';

  sw.setHandleHook((name, handle) => {
    if (name !== DATA) return handle;
    return {
      ...handle,
      async put(key, value) {
        if (key === origin + 'data/chunks/err_1.json') {
          job1Entered.resolve();
          await releaseJob1.promise;
        }
        if (key === failKey) {
          throw new Error('simulated Job #2 cache.put failure');
        }
        return handle.put(key, value);
      },
    };
  });

  sw.setNetwork(() => new Response('123456'));
  const job1 = sw.fetchDetached('/data/chunks/err_1.json');
  await job1Entered.promise;

  // Queue throwing Job #2 behind Job #1 while Job #1 is still in flight so Job #1 defers its metadata flush.
  const job2 = sw.fetchDetached('/data/chunks/err_2.json');
  await job2.response;

  releaseJob1.resolve();
  await Promise.all([job1.waitUntil, job2.waitUntil]);

  // Job #2 threw, yet Job #1's deferred update MUST be flushed to __lru/DATA!
  assert.deepEqual(await sw.readLru(DATA), [[origin + 'data/chunks/err_1.json', 6]],
    'throwing Job #2 must still flush Job #1 deferred metadata');
  assert.ok(sw.stores.get(DATA).has(origin + 'data/chunks/err_1.json'));
  assert.ok(!sw.stores.get(DATA).has(origin + 'data/chunks/err_2.json'));

  // Also verify 3-job sequence: Job #1 (reorder) -> Job #2 (throws) -> Job #3 (write) preserves Job #1's reorder!
  failKey = null;
  sw.setHandleHook(null);
  await sw.event('activate');
  await sw.fetch('/data/chunks/ord_a.json');
  await sw.fetch('/data/chunks/ord_b.json');
  // Order is now [err_1, ord_a, ord_b].
  const j1Pause = deferred();
  const j1Resume = deferred();
  let pausedOnce = false;
  sw.setHandleHook((name, handle) => {
    if (name !== DATA) return handle;
    return {
      ...handle,
      async put(key, value) {
        if (!pausedOnce && key === origin + 'data/chunks/ord_a.json') {
          pausedOnce = true;
          j1Pause.resolve();
          await j1Resume.promise;
        }
        if (key === origin + 'data/chunks/ord_throw.json') {
          throw new Error('job 2 boom');
        }
        return handle.put(key, value);
      },
    };
  });
  await sw.event('activate');

  // Job #1 promotes ord_a to tail (size changed to 7), Job #2 throws, Job #3 writes ord_c.
  sw.setNetwork(req => new Response(req.url.endsWith('ord_a.json') ? '1234567' : '123456'));
  const r1 = sw.fetchDetached('/data/chunks/ord_a.json');
  await j1Pause.promise;
  const r2 = sw.fetchDetached('/data/chunks/ord_throw.json');
  const r3 = sw.fetchDetached('/data/chunks/ord_c.json');
  await Promise.all([r2.response, r3.response]);
  j1Resume.resolve();
  await Promise.all([r1.waitUntil, r2.waitUntil, r3.waitUntil]);

  assert.deepEqual(await sw.readLru(DATA), [
    [origin + 'data/chunks/err_1.json', 6],
    [origin + 'data/chunks/ord_b.json', 6],
    [origin + 'data/chunks/ord_a.json', 7],
    [origin + 'data/chunks/ord_c.json', 6],
  ], 'Job #1 reorder must survive throwing Job #2 even when Job #3 is queued behind it');
});

test('4C Fix 4: concurrent seed-offline messages refcount batchDepth and flush cleanly inside pending with 0 lost entries', async () => {
  const sw = createSwHarness();
  const batchBStarted = deferred();
  const releaseBatchB = deferred();
  let activeMetadataPuts = 0;
  let maxConcurrentMetadataPuts = 0;

  sw.setHandleHook((name, handle) => {
    if (name !== SHELL) return handle;
    return {
      ...handle,
      async put(key, value) {
        if (typeof key === 'string' && key.includes('/__lru/')) {
          activeMetadataPuts++;
          maxConcurrentMetadataPuts = Math.max(maxConcurrentMetadataPuts, activeMetadataPuts);
          await Promise.resolve();
          try {
            return await handle.put(key, value);
          } finally {
            activeMetadataPuts--;
          }
        }
        return handle.put(key, value);
      },
    };
  });

  sw.setNetwork(async url => {
    const href = typeof url === 'string' ? url : url.url;
    if (href.includes('batchB_0')) {
      batchBStarted.resolve();
      await releaseBatchB.promise;
    }
    return new Response('seed-body');
  });

  const urlsA = [
    ...Array.from({length: 10}, (_, i) => `${origin}data/chunks/batchA_${i}.json`),
    ...Array.from({length: 5}, (_, i) => `${origin}assets/batchA_${i}.webp`),
  ];
  const urlsB = [
    ...Array.from({length: 10}, (_, i) => `${origin}data/chunks/batchB_${i}.json`),
    ...Array.from({length: 5}, (_, i) => `${origin}assets/batchB_${i}.webp`),
  ];

  // Dispatch Batch B (holds on batchB_0) and Batch A (completes quickly while B is still active!).
  const msgB = sw.dispatch('message', {data: {type: 'seed-offline', urls: urlsB}});
  await batchBStarted.promise;
  const msgA = sw.dispatch('message', {data: {type: 'seed-offline', urls: urlsA}});

  // Wait for Batch A to finish while Batch B is still active (batchDepth stays 1!).
  await msgA.waitUntil;
  assert.equal(sw.calls.lruPuts.length, 0,
    'finishing Batch A while Batch B is active must keep batchDepth > 0 and not flush prematurely');

  // Also interleave a live fetch right as Batch B finishes to verify serialization inside pending.
  const liveFetch = sw.fetchDetached('/data/chunks/live_during_batch.json');
  releaseBatchB.resolve();
  await Promise.all([msgB.waitUntil, liveFetch.waitUntil]);

  assert.equal(maxConcurrentMetadataPuts, 1, 'all metadata.put() flushes must stay strictly serialized inside pending');
  assert.equal(sw.calls.estimate, 1, 'overlapping seed-offline batches + fetch should reuse 1 burst estimate()');
  // Exactly 1 flush for DATA and 1 flush for MEDIA once batchDepth drops to 0.
  assert.equal(sw.calls.lruPuts.length, 2, 'concurrent batches should coalesce to 1 __lru write per cache');

  const dataLru = await sw.readLru(DATA);
  const mediaLru = await sw.readLru(MEDIA);
  assert.equal(dataLru.length, 21, 'all 20 seeded DATA chunks + 1 live fetch must be persisted');
  assert.equal(mediaLru.length, 10, 'all 10 seeded MEDIA assets must be persisted');
  assert.deepEqual(
    dataLru.map(([u]) => u).sort(),
    [...urlsA.slice(0, 10), ...urlsB.slice(0, 10), `${origin}data/chunks/live_during_batch.json`].sort(),
  );
  assert.deepEqual(
    mediaLru.map(([u]) => u).sort(),
    [...urlsA.slice(10), ...urlsB.slice(10)].sort(),
  );
});

test('4C Fix 1 + 4A: failed metadata.put() preserves dirty and invalidates SHELL so next tail-HIT persists', async () => {
  const sw = createSwHarness();
  let failMetadataOnce = true;
  sw.setHandleHook((name, handle) => {
    if (name !== SHELL) return handle;
    return {
      ...handle,
      async put(key, value) {
        if (failMetadataOnce && typeof key === 'string' && key.includes('/__lru/')) {
          failMetadataOnce = false;
          throw new Error('transient metadata.put failure');
        }
        return handle.put(key, value);
      },
    };
  });

  sw.setNetwork(() => new Response('retry-me'));
  await sw.fetch('/data/chunks/m_0.json');
  assert.equal(await sw.readLru(DATA), null, 'first metadata.put failed');

  // Now go offline and issue a read-only tail HIT on m_0.
  // Because dirty was NOT cleared when metadata.put failed (and SHELL was invalidated),
  // this tail HIT must re-open SHELL and persist __lru/DATA!
  sw.setNetwork(() => { throw new Error('offline'); });
  sw.resetCalls();
  const res = await sw.fetch('/data/chunks/m_0.json');
  assert.equal(res.status, 200);
  assert.deepEqual(sw.calls.cachesOpen, [SHELL], 'SHELL handle must have been invalidated on metadata.put error');
  assert.equal(sw.calls.lruPuts.length, 1);
  assert.deepEqual(await sw.readLru(DATA), [[origin + 'data/chunks/m_0.json', 8]]);
});

test('4A: seed-offline cache.match() error invalidates openCaches and recovers for remaining URLs', async () => {
  const sw = createSwHarness();
  let failOnce = true;
  sw.setHandleHook((name, handle) => {
    if (name !== DATA) return handle;
    return {
      ...handle,
      async match(key) {
        if (failOnce) {
          failOnce = false;
          throw new Error('stale DATA cache handle in seed-offline');
        }
        return handle.match(key);
      },
    };
  });
  sw.setNetwork(() => new Response('seeded'));
  const urls = Array.from({length: 6}, (_, i) => `${origin}data/chunks/rec_${i}.json`);
  await sw.event('message', {data: {type: 'seed-offline', urls}});
  // DATA was opened initially, failed on first match -> deleted from openCaches -> re-opened cleanly!
  assert.ok(sw.calls.cachesOpen.filter(n => n === DATA).length >= 2);
  assert.equal(sw.stores.get(DATA).size, 5, 'remaining 5 URLs must succeed after stale handle recovery');
  assert.equal((await sw.readLru(DATA)).length, 5);
});

