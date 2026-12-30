import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {mkdir, mkdtemp, rm, stat, writeFile} from 'node:fs/promises';
import http from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Writable} from 'node:stream';
import {setTimeout as delay} from 'node:timers/promises';
import {brotliDecompressSync, gunzipSync} from 'node:zlib';
import test from 'node:test';
import {createCompressionCache} from '../scripts/static-compression.mjs';

function httpRequest(url, headers = {}, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.get(url, {headers, method, agent: false, timeout: 15000}, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks),
      }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(Error('HTTP timeout')));
  });
}

async function streamGraph(cache, file, st, encoding = 'gzip') {
  const chunks = [];
  const sink = new Writable({
    write(chunk, _, done) { chunks.push(chunk); done(); },
  });
  sink.setHeader = () => {};
  await cache.serveGraph(file, st, encoding, sink);
  return Buffer.concat(chunks);
}

test('compression cache defaults to 64 MiB, supports Brotli, and protects graph.json from transient chunk bursts', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'changsha-comp-perf-'));
  t.after(() => rm(dir, {recursive: true, force: true, maxRetries: 3}));

  // 1) Default maxBytes is 64 MiB.
  const defaultCache = createCompressionCache();
  assert.equal(defaultCache.info().maxBytes, 64 * 1024 * 1024);

  // 2) Brotli support in get() and serveGraph().
  const sampleFile = join(dir, 'chunk.json');
  const sampleRaw = Buffer.from(JSON.stringify({buildings: Array.from({length: 500}, (_, i) => ({id: i, h: 12 + (i % 7)}))}));
  await writeFile(sampleFile, sampleRaw);
  const sampleStat = await stat(sampleFile);
  const brBuf = await defaultCache.get(sampleFile, sampleStat, 'br');
  assert.ok(brBuf && brBuf.length < sampleRaw.length);
  assert.deepEqual(brotliDecompressSync(brBuf), sampleRaw);

  // 3) Two-tier protection: graph.json survives transient chunk bursts that exceed maxBytes.
  const cache = createCompressionCache({maxBytes: 120_000});
  const graphFile = join(dir, 'graph.json');
  const graphRaw = randomBytes(40_000);
  await writeFile(graphFile, graphRaw);
  const graphStat = await stat(graphFile);
  const graphGz = await streamGraph(cache, graphFile, graphStat, 'gzip');
  assert.deepEqual(gunzipSync(graphGz), graphRaw);
  assert.equal(cache.info().compressionJobs, 1);

  // Flood cache with 8 x 25KB incompressible chunks (200KB > 120KB maxBytes).
  for (let i = 0; i < 8; i++) {
    const f = join(dir, `c_${i}.json`);
    const raw = randomBytes(25_000);
    await writeFile(f, raw);
    const out = await cache.get(f, await stat(f), 'gzip');
    assert.deepEqual(gunzipSync(out), raw);
    assert.ok(cache.info().bytes <= 120_000);
  }

  // graph.json MUST still be a warm cache hit (protected from transient chunk eviction!).
  const jobsBefore = cache.info().compressionJobs;
  const hitsBefore = cache.info().hits;
  const graphAgain = await streamGraph(cache, graphFile, graphStat, 'gzip');
  assert.deepEqual(graphAgain, graphGz);
  assert.equal(cache.info().compressionJobs, jobsBefore, 'graph.json must not be evicted by chunk bursts');
  assert.equal(cache.info().hits, hitsBefore + 1);
});

test('serveGraph single-flight deduplicates 6 concurrent cold requests into 1 compression job', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'changsha-graph-sf-'));
  t.after(() => rm(dir, {recursive: true, force: true, maxRetries: 3}));
  const graphFile = join(dir, 'graph.json');
  const raw = Buffer.from(JSON.stringify({nodes: Array.from({length: 12000}, (_, i) => [i, i * 1.5, i % 9])}));
  await writeFile(graphFile, raw);
  const st = await stat(graphFile);

  const cache = createCompressionCache();
  const results = await Promise.all(
    Array.from({length: 6}, () => streamGraph(cache, graphFile, st, 'br')),
  );
  assert.equal(cache.info().compressionJobs, 1, '6 concurrent cold graph requests must share 1 compression job');
  assert.equal(cache.info().entries, 1);
  assert.equal(cache.info().pending, 0);
  for (const buf of results) {
    assert.deepEqual(brotliDecompressSync(buf), raw);
  }
});

test('aborted compressionCache.get() requests do not run wasted jobs or evict warm cache entries', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'changsha-abort-'));
  t.after(() => rm(dir, {recursive: true, force: true, maxRetries: 3}));
  const cache = createCompressionCache({maxBytes: 60_000});

  // Warm cache with a 40KB entry.
  const warmFile = join(dir, 'warm.json');
  const warmRaw = randomBytes(40_000);
  await writeFile(warmFile, warmRaw);
  const warmStat = await stat(warmFile);
  await cache.get(warmFile, warmStat, 'gzip');
  assert.equal(cache.info().entries, 1);
  const jobsAfterWarm = cache.info().compressionJobs;

  // Pre-aborted request for a 30KB file must do 0 work and must NOT evict warmFile.
  const bigFile = join(dir, 'aborted.json');
  await writeFile(bigFile, randomBytes(30_000));
  const bigStat = await stat(bigFile);
  const ac = new AbortController();
  ac.abort();
  const abortedResult = await cache.get(bigFile, bigStat, 'gzip', {signal: ac.signal});
  assert.equal(abortedResult, null);
  assert.equal(cache.info().compressionJobs, jobsAfterWarm);
  assert.equal(cache.info().entries, 1);

  // Immediately-aborted in-flight request also leaves warmFile intact.
  const ac2 = new AbortController();
  const p = cache.get(bigFile, bigStat, 'gzip', {signal: ac2.signal});
  ac2.abort();
  assert.equal(await p, null);
  await delay(30);
  const hitsBefore = cache.info().hits;
  const stillWarm = await cache.get(warmFile, warmStat, 'gzip');
  assert.deepEqual(gunzipSync(stillWarm), warmRaw);
  assert.equal(cache.info().hits, hitsBefore + 1, 'warm entry must survive aborted request');
  assert.equal(cache.info().pending, 0);
});

test('serve.mjs supports Brotli negotiation (with q=0), RFC 9110 comma If-None-Match 304, immutable Cache-Control, and single-flight graph.json', async t => {
  const root = await mkdtemp(join(tmpdir(), 'changsha-serve-perf-'));
  t.after(() => rm(root, {recursive: true, force: true, maxRetries: 3}));
  await Promise.all([
    mkdir(join(root, 'data', 'chunks'), {recursive: true}),
    mkdir(join(root, 'assets', 'bundles'), {recursive: true}),
    mkdir(join(root, 'cities', 'changsha'), {recursive: true}),
    mkdir(join(root, 'shared-assets'), {recursive: true}),
  ]);
  const chunkRaw = Buffer.from(JSON.stringify({key: '0_0', buildings: Array.from({length: 300}, (_, i) => ({id: i, name: '五一广场'}))}));
  const bundleRaw = Buffer.from('export const boot = () => ' + '"changsha"'.repeat(100) + ';\n');
  const graphRaw = Buffer.from(JSON.stringify({nodes: Array.from({length: 8000}, (_, i) => [i, i + 1, i + 2])}));
  const cssRaw = Buffer.from('body { margin: 0; }\n'.repeat(60));
  const swRaw = Buffer.from('// sw\n'.repeat(60));
  await Promise.all([
    writeFile(join(root, 'build-info.json'), '{"target":"local"}\n'),
    writeFile(join(root, 'index.html'), '<!doctype html><title>test</title>\n'),
    writeFile(join(root, 'styles.css'), cssRaw),
    writeFile(join(root, 'sw.js'), swRaw),
    writeFile(join(root, 'data', 'chunks', '0_0.json'), chunkRaw),
    writeFile(join(root, 'data', 'graph.json'), graphRaw),
    writeFile(join(root, 'assets', 'bundles', 'chunk-app-ABCD1234.js'), bundleRaw),
    writeFile(join(root, 'cities', 'changsha', 'manifest.json'), '{"id":"changsha"}\n'),
    writeFile(join(root, 'shared-assets', 'catalog.json'), '{"assets":[]}\n'),
  ]);

  const server = spawn(process.execPath, ['scripts/serve.mjs', root], {
    env: {...process.env, PORT: '0'},
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) {
      const exit = once(server, 'exit');
      server.kill();
      await exit;
    }
  });
  const base = JSON.parse((await once(server.stdout, 'data'))[0]).local;

  // 1) Accept-Encoding: br returns Brotli.
  const brRes = await httpRequest(base + '/data/chunks/0_0.json', {'accept-encoding': 'br'});
  assert.equal(brRes.status, 200);
  assert.equal(brRes.headers['content-encoding'], 'br');
  assert.equal(brRes.headers['cache-control'], 'public, max-age=3600');
  assert.deepEqual(brotliDecompressSync(brRes.body), chunkRaw);

  // 2) Accept-Encoding with q=0 excludes br and falls back to gzip.
  const q0Res = await httpRequest(base + '/data/chunks/0_0.json', {'accept-encoding': 'br;q=0, gzip;q=0.8'});
  assert.equal(q0Res.status, 200);
  assert.equal(q0Res.headers['content-encoding'], 'gzip');
  assert.deepEqual(gunzipSync(q0Res.body), chunkRaw);

  // 3) Comma-separated If-None-Match and strong/weak comparison return 304.
  const etag = brRes.headers.etag;
  const strongEtag = etag.replace(/^W\//, '');
  for (const header of [
    `"stale", ${etag}`,
    `${etag}, "other"`,
    strongEtag,
    '*',
  ]) {
    const cond = await httpRequest(base + '/data/chunks/0_0.json', {
      'accept-encoding': 'br',
      'if-none-match': header,
    });
    assert.equal(cond.status, 304, `expected 304 for If-None-Match: ${header}`);
    assert.equal(cond.body.length, 0);
  }

  // 4) Cache-Control headers for hashed bundles, ?v= assets, sw.js, and index.html.
  const bundleRes = await httpRequest(base + '/assets/bundles/chunk-app-ABCD1234.js', {'accept-encoding': 'br, gzip'});
  assert.equal(bundleRes.status, 200);
  assert.equal(bundleRes.headers['content-encoding'], 'br');
  assert.equal(bundleRes.headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.deepEqual(brotliDecompressSync(bundleRes.body), bundleRaw);

  const versionedCss = await httpRequest(base + '/styles.css?v=12345678', {'accept-encoding': 'gzip'});
  assert.equal(versionedCss.headers['cache-control'], 'public, max-age=31536000, immutable');

  const swRes = await httpRequest(base + '/sw.js', {'accept-encoding': 'gzip'});
  assert.equal(swRes.headers['cache-control'], 'no-cache');

  const htmlRes = await httpRequest(base + '/index.html', {'accept-encoding': 'gzip'});
  assert.equal(htmlRes.headers['cache-control'], 'no-cache');

  // 5) 6 concurrent cold graph.json requests over HTTP share 1 Brotli compression job.
  const healthBefore = JSON.parse((await httpRequest(base + '/__game_health')).body);
  const graphResults = await Promise.all(
    Array.from({length: 6}, () => httpRequest(base + '/data/graph.json', {'accept-encoding': 'br, gzip'})),
  );
  const healthAfter = JSON.parse((await httpRequest(base + '/__game_health')).body);
  for (const r of graphResults) {
    assert.equal(r.status, 200);
    assert.equal(r.headers['content-encoding'], 'br');
    assert.deepEqual(brotliDecompressSync(r.body), graphRaw);
  }
  assert.equal(
    healthAfter.compressionCache.compressionJobs - healthBefore.compressionCache.compressionJobs,
    1,
    '6 concurrent cold graph.json HTTP requests must run 1 compression job',
  );
  assert.equal(healthAfter.compressionCache.maxBytes, 64 * 1024 * 1024);
});
