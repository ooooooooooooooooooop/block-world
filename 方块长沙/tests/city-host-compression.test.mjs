import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {mkdir, mkdtemp, rm, utimes, writeFile} from 'node:fs/promises';
import {get} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {gunzipSync, inflateSync} from 'node:zlib';
import {runCityHost} from '../scripts/lib/city-host-runtime.mjs';
import {hostFiles} from '../scripts/package-city-host.mjs';
import {readCityDirectory} from '../server/city/start-city.mjs';

function httpRequest(url, headers = {}, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = get(url, {headers, method, agent: false, timeout: 15000}, res => {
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

async function createBuildFixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'changsha-lan-compress-'));
  t.after(() => rm(dir, {recursive: true, force: true, maxRetries: 3}));
  const directory = await readCityDirectory('changsha');
  const city = directory.changsha;
  await Promise.all([
    mkdir(join(dir, 'data'), {recursive: true}),
    mkdir(join(dir, 'src'), {recursive: true}),
    mkdir(join(dir, 'assets'), {recursive: true}),
  ]);
  const files = {
    indexHtml: Buffer.from('<!doctype html><html><body>' + 'changsha '.repeat(80) + '</body></html>'),
    stylesCss: Buffer.from('body { color: #222; }\n'.repeat(80)),
    appMjs: Buffer.from('export const city = "changsha";\n'.repeat(80)),
    mapJson: Buffer.from(JSON.stringify({city: 'changsha', roads: Array.from({length: 200}, (_, i) => ({id: i, name: '五一大道'}))})),
    graphJson: Buffer.from(JSON.stringify({nodes: Array.from({length: 600}, (_, i) => [i, i * 2, i * 3])})),
    tinyJson: Buffer.from('{"ok":true}'),
    samplePng: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(2048)]),
    sampleOgg: Buffer.concat([Buffer.from('OggS'), randomBytes(2048)]),
    sampleWasm: Buffer.concat([Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]), randomBytes(2048)]),
  };
  await Promise.all([
    writeFile(join(dir, 'build-info.json'), JSON.stringify({
      cityDescriptors: [{id: city.cityId, networkHash: city.networkHash, packVersion: city.packVersion}],
    })),
    writeFile(join(dir, 'index.html'), files.indexHtml),
    writeFile(join(dir, 'styles.css'), files.stylesCss),
    writeFile(join(dir, 'src', 'app.mjs'), files.appMjs),
    writeFile(join(dir, 'data', 'map.json'), files.mapJson),
    writeFile(join(dir, 'data', 'graph.json'), files.graphJson),
    writeFile(join(dir, 'data', 'tiny.json'), files.tinyJson),
    writeFile(join(dir, 'assets', 'sample.png'), files.samplePng),
    writeFile(join(dir, 'assets', 'sample.ogg'), files.sampleOgg),
    writeFile(join(dir, 'assets', 'sample.wasm'), files.sampleWasm),
  ]);
  return {dir, files};
}

async function startLanHost(t, gameDir) {
  const stop = new AbortController();
  const ready = Promise.withResolvers();
  const task = runCityHost({mode: 'lan', port: 0, gameDir, signal: stop.signal}, {
    addresses: port => [{url: `http://127.0.0.1:${port}/`}],
    spawn() { throw Error('unexpected tunnel'); },
    log(line) {
      const match = line.match(/http:\/\/127\.0\.0\.1:\d+\//);
      if (match) ready.resolve(match[0].replace(/\/$/, ''));
    },
  });
  t.after(async () => {
    stop.abort();
    await task;
  });
  const origin = await Promise.race([ready.promise, task]);
  return {origin, stop, task};
}

test('hostFiles packaging allowlist permits scripts/static-compression.mjs', async () => {
  const files = await hostFiles();
  assert.ok(files.includes('scripts/static-compression.mjs'));
  assert.ok(files.includes('scripts/lib/city-host-runtime.mjs'));
});

test('LAN host compresses text assets > 256 B, emits weak ETag + Cache-Control + Vary, and returns 304 on If-None-Match', async t => {
  const {dir, files} = await createBuildFixture(t);
  const {origin} = await startLanHost(t, dir);

  for (const [route, expected] of [
    ['/data/map.json', files.mapJson],
    ['/src/app.mjs', files.appMjs],
    ['/styles.css', files.stylesCss],
    ['/', files.indexHtml],
  ]) {
    const res = await httpRequest(origin + route, {'accept-encoding': 'gzip, deflate'});
    assert.equal(res.status, 200, route);
    assert.equal(res.headers['content-encoding'], 'gzip', route);
    assert.equal(res.headers['cache-control'], 'no-cache', route);
    assert.equal(res.headers.vary, 'Accept-Encoding', route);
    assert.match(res.headers.etag ?? '', /^W\/"[0-9a-f]+-[0-9a-f]+"$/, route);
    assert.equal(Number(res.headers['content-length']), res.body.length, route);
    assert.ok(res.body.length < expected.length, `${route} should shrink under gzip`);
    assert.deepEqual(gunzipSync(res.body), expected, route);

    const conditional = await httpRequest(origin + route, {
      'accept-encoding': 'gzip, deflate',
      'if-none-match': res.headers.etag,
    });
    assert.equal(conditional.status, 304, route);
    assert.equal(conditional.headers.etag, res.headers.etag, route);
    assert.equal(conditional.headers['cache-control'], 'no-cache', route);
    assert.equal(conditional.headers.vary, 'Accept-Encoding', route);
    assert.equal(conditional.body.length, 0, route);

    const stale = await httpRequest(origin + route, {
      'accept-encoding': 'gzip',
      'if-none-match': 'W/"0-0"',
    });
    assert.equal(stale.status, 200, route);
    assert.deepEqual(gunzipSync(stale.body), expected, route);
  }

  const deflated = await httpRequest(origin + '/data/map.json', {'accept-encoding': 'deflate'});
  assert.equal(deflated.status, 200);
  assert.equal(deflated.headers['content-encoding'], 'deflate');
  assert.deepEqual(inflateSync(deflated.body), files.mapJson);
});

test('LAN host streams and caches data/graph.json via serveGraph and handles 304 + file updates', async t => {
  const {dir, files} = await createBuildFixture(t);
  const {origin} = await startLanHost(t, dir);

  const cold = await httpRequest(origin + '/data/graph.json', {'accept-encoding': 'gzip'});
  assert.equal(cold.status, 200);
  assert.equal(cold.headers['content-encoding'], 'gzip');
  assert.equal(cold.headers['cache-control'], 'no-cache');
  assert.equal(cold.headers.vary, 'Accept-Encoding');
  assert.match(cold.headers.etag ?? '', /^W\/"[0-9a-f]+-[0-9a-f]+"$/);
  assert.deepEqual(gunzipSync(cold.body), files.graphJson);

  const hot = await httpRequest(origin + '/data/graph.json', {'accept-encoding': 'gzip'});
  assert.equal(hot.status, 200);
  assert.equal(hot.headers['content-encoding'], 'gzip');
  assert.equal(Number(hot.headers['content-length']), cold.body.length);
  assert.deepEqual(hot.body, cold.body);

  const notModified = await httpRequest(origin + '/data/graph.json', {
    'accept-encoding': 'gzip',
    'if-none-match': cold.headers.etag,
  });
  assert.equal(notModified.status, 304);
  assert.equal(notModified.body.length, 0);

  const updated = Buffer.from(JSON.stringify({nodes: Array.from({length: 620}, (_, i) => [i, i + 1])}));
  const graphFile = join(dir, 'data', 'graph.json');
  await writeFile(graphFile, updated);
  const future = new Date(Date.now() + 5000);
  await utimes(graphFile, future, future);

  const refreshed = await httpRequest(origin + '/data/graph.json', {
    'accept-encoding': 'gzip',
    'if-none-match': cold.headers.etag,
  });
  assert.equal(refreshed.status, 200);
  assert.notEqual(refreshed.headers.etag, cold.headers.etag);
  assert.deepEqual(gunzipSync(refreshed.body), updated);
});

test('LAN host supports HEAD without body and never compresses binary, tiny, identity, or Range requests', async t => {
  const {dir, files} = await createBuildFixture(t);
  const {origin} = await startLanHost(t, dir);

  const headIdentity = await httpRequest(origin + '/data/map.json', {}, 'HEAD');
  assert.equal(headIdentity.status, 200);
  assert.equal(headIdentity.headers['content-encoding'], undefined);
  assert.equal(Number(headIdentity.headers['content-length']), files.mapJson.length);
  assert.equal(headIdentity.headers['cache-control'], 'no-cache');
  assert.equal(headIdentity.headers.vary, 'Accept-Encoding');
  assert.match(headIdentity.headers.etag ?? '', /^W\/"[0-9a-f]+-[0-9a-f]+"$/);
  assert.equal(headIdentity.body.length, 0);

  const headGzip = await httpRequest(origin + '/data/map.json', {'accept-encoding': 'gzip'}, 'HEAD');
  assert.equal(headGzip.status, 200);
  assert.equal(headGzip.headers['content-encoding'], 'gzip');
  assert.equal(headGzip.headers.etag, headIdentity.headers.etag);
  assert.equal(headGzip.body.length, 0);

  for (const [route, expected] of [
    ['/assets/sample.png', files.samplePng],
    ['/assets/sample.ogg', files.sampleOgg],
    ['/assets/sample.wasm', files.sampleWasm],
  ]) {
    const res = await httpRequest(origin + route, {'accept-encoding': 'gzip, deflate'});
    assert.equal(res.status, 200, route);
    assert.equal(res.headers['content-encoding'], undefined, route);
    assert.equal(res.headers.vary, undefined, route);
    assert.equal(res.headers['cache-control'], 'no-cache', route);
    assert.match(res.headers.etag ?? '', /^W\/"[0-9a-f]+-[0-9a-f]+"$/, route);
    assert.equal(Number(res.headers['content-length']), expected.length, route);
    assert.deepEqual(res.body, expected, route);

    const headBin = await httpRequest(origin + route, {'accept-encoding': 'gzip'}, 'HEAD');
    assert.equal(headBin.status, 200, route);
    assert.equal(headBin.headers['content-encoding'], undefined, route);
    assert.equal(Number(headBin.headers['content-length']), expected.length, route);
    assert.equal(headBin.body.length, 0, route);

    const bin304 = await httpRequest(origin + route, {'if-none-match': res.headers.etag});
    assert.equal(bin304.status, 304, route);
    assert.equal(bin304.body.length, 0, route);
  }

  const tiny = await httpRequest(origin + '/data/tiny.json', {'accept-encoding': 'gzip, deflate'});
  assert.equal(tiny.status, 200);
  assert.equal(tiny.headers['content-encoding'], undefined);
  assert.equal(tiny.headers.vary, undefined);
  assert.equal(Number(tiny.headers['content-length']), files.tinyJson.length);
  assert.deepEqual(tiny.body, files.tinyJson);

  const ranged = await httpRequest(origin + '/data/map.json', {
    'accept-encoding': 'gzip, deflate',
    range: 'bytes=0-127',
  });
  assert.equal(ranged.status, 200);
  assert.equal(ranged.headers['content-encoding'], undefined);
  assert.equal(Number(ranged.headers['content-length']), files.mapJson.length);
  assert.deepEqual(ranged.body, files.mapJson);

  const identity = await httpRequest(origin + '/data/map.json');
  assert.equal(identity.status, 200);
  assert.equal(identity.headers['content-encoding'], undefined);
  assert.equal(identity.headers.vary, 'Accept-Encoding');
  assert.equal(Number(identity.headers['content-length']), files.mapJson.length);
  assert.deepEqual(identity.body, files.mapJson);

  const missing = await httpRequest(origin + '/data/does-not-exist.json', {'accept-encoding': 'gzip'});
  assert.equal(missing.status, 404);
});
