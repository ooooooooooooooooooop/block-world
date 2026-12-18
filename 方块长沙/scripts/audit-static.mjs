import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { parseEnabledCities } from '../src/city-context.mjs';
import { accountApiUrl, cityServerUrl } from '../src/online-client.mjs';

const MiB = 1024 ** 2;
const rootPath = /(?:\b(?:src|href)\s*=\s*(?:["']\/(?!\/)|\/(?!\/))|["'`]\/(?:vendor|src|data|assets)\/)/i;
const coreFiles = [
  'styles.css', 'manifest.webmanifest', 'sw.js', 'vendor/three/three.module.js',
  'src/app.mjs', 'src/chunk-worker.mjs', 'src/chunk-pipeline.mjs', 'src/frame-budget.mjs',
  'src/render-pages.mjs', 'src/resource-pool.mjs', 'src/activity-coordinator.mjs',
  'src/venue-runtime.mjs', 'src/driver-session.mjs', 'src/garage-runtime.mjs',
  'src/beta-diagnostics.mjs', 'src/city-context.mjs', 'src/profile-portable.mjs', 'src/online-client.mjs',
];

function checkPublicStylesheet(html, sw, hash) {
  const expected = ['./styles.css?v=' + hash];
  const deployment = new URL('https://audit.invalid/release/');
  function mainStyleReferences(refs) {
    return refs.filter(ref => new URL(ref, deployment).pathname.endsWith('/styles.css'));
  }

  const markup = html.replace(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '');
  const links = [...markup.matchAll(/<link\b[^>]*>/gi)];
  const stylesheets = links.flatMap(([tag]) => {
    const attributes = new Map();
    for (const [, name, double, single, bare] of tag.slice(5, -1).matchAll(
      /([^\s=/"'<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>\x60]+)))?/g,
    )) {
      const key = name.toLowerCase();
      if (!attributes.has(key)) attributes.set(key, double ?? single ?? bare ?? '');
    }
    if (!attributes.get('rel')?.toLowerCase().split(/\s+/).includes('stylesheet')) return [];
    return [attributes.get('href') ?? ''];
  });
  assert.deepEqual(mainStyleReferences(stylesheets), expected, 'index.html main stylesheet URL');

  const lists = [
    ['shellPaths', /^const shellPaths\s*=\s*\[([\s\S]*?)^\];/m],
    ['SMALL_SHELL installUrls', /^const installUrls\s*=\s*SMALL_SHELL\s*\?\s*\[([\s\S]*?)^\]\.map\(/m],
  ];
  for (const [name, pattern] of lists) {
    const body = sw.match(pattern)?.[1];
    assert.ok(body, `Missing sw.js ${name} list`);
    const refs = [...body.matchAll(/\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|(['"`])([^\r\n]*?)\1/g)]
      .filter(match => match[1])
      .map(match => match[2]);
    assert.deepEqual(mainStyleReferences(refs), expected, `sw.js ${name} stylesheet URL`);
  }
}

export async function auditStatic(directory = 'dist', expectedTarget) {
  const files = new Map();
  let pendingDirs = [''];
  const filePaths = [];
  while (pendingDirs.length > 0) {
    const batch = pendingDirs;
    pendingDirs = [];
    const results = await Promise.all(batch.map(async folder => ({
      folder,
      entries: await readdir(join(directory, folder), { withFileTypes: true }),
    })));
    for (const { folder, entries } of results) {
      for (const entry of entries) {
        const path = folder ? `${folder}/${entry.name}` : entry.name;
        if (entry.isDirectory()) pendingDirs.push(path);
        else {
          assert.ok(entry.isFile(), `Non-regular deployable file: ${path}`);
          filePaths.push(path);
        }
      }
    }
  }
  filePaths.sort();
  const sizes = new Array(filePaths.length);
  let next = 0;
  const statWorkers = Math.min(32, filePaths.length);
  await Promise.all(Array.from({ length: statWorkers }, async () => {
    while (next < filePaths.length) {
      const index = next++;
      sizes[index] = (await stat(join(directory, filePaths[index]))).size;
    }
  }));
  for (let i = 0; i < filePaths.length; i++) {
    files.set(filePaths[i], sizes[i]);
  }
  const read = path => readFile(join(directory, path), 'utf8');
  const readJson = async path => JSON.parse(await read(path));
  function requireFile(path) {
    assert.ok(files.get(path) > 0, `Missing or empty deployable file: ${path}`);
  }
  function checkPaths(source, path) {
    assert.equal(source.match(rootPath)?.[0], undefined, `Root-relative resource in ${path}`);
  }
  const html = await read('index.html');
  checkPaths(html, 'index.html');
  const info = await readJson('build-info.json');
  assert.match(info.version, /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/);
  assert.match(info.commit, /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i);
  assert.ok(Number.isFinite(Date.parse(info.builtAt)), 'Invalid build time');
  assert.equal(typeof info.dirty, 'boolean');
  assert.equal(typeof info.rawSourceVerified, 'boolean');
  assert.ok(['public', 'offline'].includes(info.target), 'Expected a public or offline build');
  if (expectedTarget) assert.equal(info.target, expectedTarget);
  assert.equal(info.onlineEnabled, info.target === 'public');
  assert.equal(info.lanControlEnabled, false);
  assert.deepEqual(parseEnabledCities(info.enabledCities.join(','), ['changsha', 'demo']), info.enabledCities);
  assert.deepEqual(info.cityDescriptors.map(city => city.id), info.enabledCities);
  for (const city of info.cityDescriptors) {
    assert.match(city.networkHash, /^[a-f0-9]{64}$/);
    assert.equal((await readJson('cities/' + city.id + '/manifest.json')).packVersion, city.packVersion);
  }
  for (const path of files.keys()) {
    assert.ok(!/^(?:server\/|__game_)/.test(path), 'Server file in static package: ' + path);
    if (path.startsWith('cities/')) assert.ok(info.enabledCities.includes(path.split('/')[1]), path);
  }
  if (info.apiBaseUrl !== null) {
    assert.ok(info.onlineEnabled);
    assert.match(info.apiBaseUrl, /^https:\/\//);
    assert.equal(accountApiUrl(info.apiBaseUrl), info.apiBaseUrl);
  }
  if (info.officialCityWss !== null) {
    assert.ok(info.onlineEnabled);
    assert.match(info.officialCityWss, /^wss:\/\//);
    assert.equal(cityServerUrl(info.officialCityWss), info.officialCityWss);
  }
  const inline = html.match(/window\.__BLOCK_CHANGSHA_BUILD__ = (\{[^<]+\});<\/script>/);
  assert.ok(inline, 'Missing inline build info');
  assert.deepEqual(JSON.parse(inline[1]), info);

  if (info.target === 'public') {
    for (const path of ['styles.css', 'manifest.webmanifest', 'sw.js', 'vendor/three/LICENSE']) requireFile(path);
    assert.equal(info.bundled, true);
    const manifestText = await read('bundle-manifest.json');
    const digest = bytes => createHash('sha256').update(bytes).digest('hex');
    assert.equal(digest(manifestText), info.bundleFingerprint, 'bundle-manifest.json fingerprint');
    const bundles = JSON.parse(manifestText);
    assert.equal(bundles.schemaVersion, 1);
    const cssHash = digest(await readFile(join(directory, 'styles.css'))).slice(0, 8);
    assert.equal(bundles.cssHash, cssHash, 'bundle-manifest.json styles.css content hash');
    const paths = Object.keys(bundles.files);
    assert.deepEqual(paths.sort(), [...files.keys()].filter(path => path.startsWith('assets/bundles/')).sort());
    assert.ok(![...files.keys()].some(path => /^src\/.*\.mjs$/.test(path)), 'Obsolete public source modules');
    for (const [path, file] of Object.entries(bundles.files)) {
      assert.match(path, /^assets\/bundles\/[\w-]+-[A-Z0-9]{8}\.js$/);
      requireFile(path);
      assert.equal(files.get(path), file.bytes, path);
      const bytes = await readFile(join(directory, path));
      assert.equal(digest(bytes), file.sha256, path);
      checkPaths(bytes.toString('utf8'), path);
      for (const edge of file.imports) assert.ok(paths.includes(edge.path), edge.path);
    }
    assert.ok(paths.includes(bundles.worker));
    assert.equal(bundles.worker, bundles.entries['src/chunk-worker.mjs']);
    const pageRefs = [...html.matchAll(/<script\b(?=[^>]*\btype=["']module["'])[^>]*\bsrc=["']([^"']+)["']/g)].map(m => m[1]);
    const preloadRefs = [...html.matchAll(/<link\b(?=[^>]*\brel=["']modulepreload["'])[^>]*\bhref=["']([^"']+)["']/g)].map(m => m[1]);
    for (const [refs, declared] of [[pageRefs, bundles.pageEntries], [preloadRefs, bundles.preloads]]) {
      assert.ok(refs.length > 0);
      assert.deepEqual(refs, declared.map(path => './' + path));
      for (const path of declared) assert.ok(paths.includes(path), path);
    }
    const sw = await read('sw.js');
    checkPublicStylesheet(html, sw, cssHash);
    assert.match(info.cacheVersion, /^[a-f0-9]{20}$/);
    assert.ok(sw.includes(`const VERSION = '${info.cacheVersion}'`));
    assert.ok(sw.includes('const SMALL_SHELL = true') && sw.includes(JSON.stringify(pageRefs)));
  } else {
    for (const path of coreFiles) requireFile(path);
  }
  const manifest = await readJson('manifest.webmanifest');
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  for (const icon of manifest.icons) {
    assert.match(icon.src, /^\.\/assets\//);
    requireFile(icon.src.slice(2));
  }
  const { chunks } = await readJson('data/world-manifest.json');
  const entries = Object.entries(chunks);
  assert.ok(entries.length > 0);
  assert.equal(entries.length, info.chunks);
  for (const [key, path] of entries) {
    assert.match(key, /^-?\d+_-?\d+$/);
    assert.equal(path, `data/chunks/${key}.json`);
    requireFile(path);
  }
  for (const path of files.keys()) {
    if (/^(?:src\/.*\.mjs|assets\/models\/[^/]+\/catalog\.json)$/.test(path)) {
      checkPaths(await read(path), path);
    }
  }

  let bytes = 0;
  let largest = { path: '', bytes: 0 };
  for (const [path, size] of files) {
    bytes += size;
    if (size > largest.bytes) largest = { path, bytes: size };
  }
  if (info.target === 'public') assert.ok(largest.bytes <= 25 * MiB, 'Public static file exceeds upload limit: ' + largest.path);
  return { count: files.size, bytes, largest, chunks: entries.length, info };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { count, bytes, largest, chunks, info } = await auditStatic(process.argv[2], process.argv[3]);
  const size = value => `${(value / MiB).toFixed(2)} MiB (${value} bytes)`;
  console.log(`[audit:static] PASS · ${count} files · ${size(bytes)} · ${chunks} geographical chunks`);
  console.log(`[audit:static] Largest: ${largest.path} · ${size(largest.bytes)} · Cloudflare Pages limit: 25 MiB per file`);
  console.log(`[audit:static] ${info.version} ${info.commit} · dirty=${info.dirty} · rawSourceVerified=${info.rawSourceVerified}`);
}
