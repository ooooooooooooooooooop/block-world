import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const audit = fileURLToPath(new URL('../scripts/audit-static.mjs', import.meta.url));
const digest = text => createHash('sha256').update(text).digest('hex');
const css = 'body { color: white; }';
const cssHash = digest(css).slice(0, 8);
const cssUrl = './styles.css?v=' + cssHash;
const page = 'assets/bundles/app-AAAAAAAA.js';
const worker = 'assets/bundles/chunk-worker-BBBBBBBB.js';
const moduleText = 'export {};';
const files = Object.fromEntries([page, worker].map(path => [path, {
  bytes: Buffer.byteLength(moduleText), sha256: digest(moduleText), imports: [],
}]));
const version = 'a'.repeat(20);
const shellLine = `  './', '${cssUrl}',`;
const sw = `const VERSION = '${version}';
const SMALL_SHELL = true;
const shellPaths = [
${shellLine}
  ...["./${page}"],
];
const installUrls = SMALL_SHELL ? [
${shellLine}
  ...["./${page}"],
].map(path => new URL(path, scope).href) : shellUrls;
`;
const stylesheet = `<link rel="stylesheet" href="${cssUrl}">`;

test('public audit rejects stylesheet drift in either SW list, HTML, manifest, or CSS bytes', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'block-world-public-audit-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  async function write(path, contents) {
    const file = join(dir, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, typeof contents === 'string' ? contents : JSON.stringify(contents));
  }
  await Promise.all(Object.entries({
    'vendor/three/LICENSE': 'license',
    'manifest.webmanifest': { start_url: './', scope: './', icons: [] },
    'cities/changsha/manifest.json': { packVersion: 'test' },
    'data/world-manifest.json': { chunks: { '0_0': 'data/chunks/0_0.json' } },
    'data/chunks/0_0.json': '{}',
    [page]: moduleText,
    [worker]: moduleText,
  }).map(([path, contents]) => write(path, contents)));

  async function run({ link = stylesheet, script = sw, hash = cssHash, contents = css } = {}) {
    const manifest = JSON.stringify({
      schemaVersion: 1, cssHash: hash, files, pageEntries: [page], preloads: [page],
      worker, entries: { 'src/chunk-worker.mjs': worker },
    });
    const info = {
      version: '0.1.0', builtAt: '2026-12-16T00:00:00Z', dirty: false, rawSourceVerified: false,
      commit: 'a'.repeat(40), target: 'public', onlineEnabled: true, lanControlEnabled: false,
      enabledCities: ['changsha'], cityDescriptors: [{ id: 'changsha', networkHash: 'a'.repeat(64), packVersion: 'test' }],
      apiBaseUrl: null, officialCityWss: null, bundled: true, cacheVersion: version,
      bundleFingerprint: digest(manifest), chunks: 1,
    };
    await Promise.all([
      write('bundle-manifest.json', manifest), write('build-info.json', info), write('styles.css', contents),
      write('sw.js', script),
      write('index.html', `${link}
<link rel="modulepreload" href="./${page}">
<script type="module" src="./${page}"></script>
<script>window.__BLOCK_CHANGSHA_BUILD__ = ${JSON.stringify(info)};</script>`),
    ]);
    return spawnSync(process.execPath, [audit, dir, 'public'], { encoding: 'utf8' });
  }

  await t.test('coherent relative URLs work at the deployment root and below a subpath', async () => {
    const result = await run({ link: `<link href='${cssUrl}' rel='stylesheet'>` });
    assert.equal(result.status, 0, result.stderr);
    for (const base of ['https://site.invalid/', 'https://site.invalid/beta/']) {
      assert.equal(new URL(cssUrl, base).href, base + 'styles.css?v=' + cssHash);
    }
  });

  const stale = '00000000';
  for (const [name, mutation, error] of [
    ['HTML hash', { link: stylesheet.replace(cssHash, stale) }, /index\.html main stylesheet URL/],
    ['HTML missing version', { link: stylesheet.replace('?v=' + cssHash, '') }, /index\.html main stylesheet URL/],
    ['HTML duplicate version', { link: stylesheet.replace(cssUrl, cssUrl + '&v=' + cssHash) }, /index\.html main stylesheet URL/],
    ['HTML duplicate stylesheet', { link: stylesheet + stylesheet }, /index\.html main stylesheet URL/],
    ['SW shellPaths hash', { script: sw.replace(cssHash, stale) }, /sw\.js shellPaths stylesheet URL/],
    ['SW SMALL_SHELL hash', { script: sw.replace(`? [\n${shellLine}`, `? [\n${shellLine.replace(cssHash, stale)}`) },
      /sw\.js SMALL_SHELL installUrls stylesheet URL/],
    ['SW bare URL alongside a valid URL', { script: sw.replace(shellLine, shellLine + " './styles.css',") },
      /sw\.js shellPaths stylesheet URL/],
    ['manifest hash with a matching manifest fingerprint', { hash: stale }, /bundle-manifest\.json styles\.css content hash/],
    ['CSS byte mutation', { contents: css.replace('white', 'whitE') }, /bundle-manifest\.json styles\.css content hash/],
  ]) {
    await t.test(name, async () => {
      const result = await run(mutation);
      assert.equal(result.status, 1, result.stderr || result.error?.message);
      assert.match(result.stderr, error);
    });
  }
});
