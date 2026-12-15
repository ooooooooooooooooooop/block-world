import assert from 'node:assert/strict';
import { createReadStream, existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, resolve, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { auditStatic } from '../scripts/audit-static.mjs';
import { resolveChromiumPath, resolvePlaywrightPath } from '../scripts/run-browser-tests.mjs';

const dist = fileURLToPath(new URL('../dist', import.meta.url));
const buildInfo = await readFile(resolve(dist, 'build-info.json'), 'utf8')
  .then(JSON.parse, error => { if (error.code !== 'ENOENT') throw error; });
const candidate = buildInfo?.roomsEnabled === false;
const types = {
  '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript', '.js': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.geojson': 'application/geo+json',
  '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.ogg': 'audio/ogg',
  '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.glb': 'model/gltf-binary',
};

async function serveStatic(t) {
  const upgrades = [];
  const requests = [];
  const server = createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    requests.push(pathname);
    const path = decodeURIComponent(pathname.replace(/^\/beta(?=\/)/, ''));
    const file = resolve(dist, '.' + (path === '/' ? '/index.html' : path));
    if (!file.startsWith(dist + sep) || !['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(404).end();
      return;
    }
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream',
      'Content-Length': info.size });
    if (req.method === 'HEAD') res.end();
    else {
      const stream = createReadStream(file);
      res.on('close', () => stream.destroy());
      stream.on('error', error => res.destroy(error));
      stream.pipe(res);
    }
  });
  server.on('upgrade', (req, socket) => { upgrades.push(req.url); socket.destroy(); });
  await new Promise((ready, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', ready);
  });
  t.after(() => new Promise(done => { server.close(done); server.closeAllConnections(); }));
  return { url: `http://127.0.0.1:${server.address().port}`, upgrades, requests };
}

test('static beta release', { skip: !candidate && 'Generate the candidate with npm run build:beta', timeout: 360_000 }, async t => {
  const { url, upgrades, requests } = await serveStatic(t);
  await t.test('audited package serves root and /beta/, including every bound chunk', async () => {
    const { info, chunks } = await auditStatic(dist);
    assert.deepEqual(info, buildInfo);
    for (const base of [url, `${url}/beta`]) {
      const index = await fetch(`${base}/`);
      assert.equal(index.status, 200);
      assert.match(await index.text(), /__BLOCK_CHANGSHA_BUILD__/);
      const worker = await fetch(`${base}/src/chunk-worker.mjs`, { method: 'HEAD' });
      assert.equal(worker.status, 200);
      assert.match(worker.headers.get('content-type'), /javascript/);
    }
    const guides = await fetch(`${url}/beta/data/audio-guides-v2.json`).then(response => response.json());
    const audioPath = Object.values(guides.byId)[0].chapters.primary.audioPath;
    const audio = await fetch(`${url}/beta/${audioPath}`, { method: 'HEAD' });
    assert.equal(audio.status, 200);
    assert.equal(audio.headers.get('content-type'), 'audio/ogg');
    const manifest = await fetch(`${url}/beta/data/world-manifest.json`).then(response => response.json());
    const chunkPaths = Object.values(manifest.chunks);
    assert.equal(chunkPaths.length, chunks);
    for (let i = 0; i < chunks; i += 16) {
      await Promise.all(chunkPaths.slice(i, i + 16).map(async path => {
        const response = await fetch(`${url}/beta/${path}`, { method: 'HEAD' });
        assert.equal(response.status, 200, path);
        assert.ok(Number(response.headers.get('content-length')) > 0, path);
      }));
    }
    assert.equal((await fetch(`${url}/beta/data/chunks/absent.json`)).status, 404);
  });

  const playwright = resolvePlaywrightPath();
  if (!playwright) {
    await t.test('Chromium desktop and mobile', { skip: 'Playwright unavailable; HTTP and package audit ran' }, () => {});
    return;
  }
  const { chromium } = createRequire(import.meta.url)(playwright);
  const executablePath = resolveChromiumPath() || chromium.executablePath();
  if (!existsSync(executablePath)) {
    await t.test('Chromium desktop and mobile', { skip: 'Chromium unavailable; HTTP and package audit ran' }, () => {});
    return;
  }
  const browser = await chromium.launch({ executablePath, args: ['--enable-unsafe-swiftshader'] });
  try {
    for (const [label, options] of [
      ['desktop 1280×800', { viewport: { width: 1280, height: 800 } }],
      ['touch 390×844', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }],
    ]) {
      await t.test(`${label} enters the city and copies diagnostics under /beta/`, { timeout: 160_000 }, async t => {
        const startRequest = requests.length;
        const context = await browser.newContext({ ...options, permissions: ['clipboard-read', 'clipboard-write'] });
        const page = await context.newPage();
        page.setDefaultTimeout(30_000);
        const errors = [], pageErrors = [], failures = [], sockets = [], workers = [];
        let reportBytes;
        page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
        page.on('pageerror', error => pageErrors.push(error.message));
        page.on('response', response => { if (response.status() >= 400) failures.push(`${response.status()} ${response.url()}`); });
        page.on('websocket', socket => sockets.push(socket.url()));
        page.on('worker', worker => workers.push(new URL(worker.url()).pathname));
        const click = selector => options.hasTouch ? page.locator(selector).tap() : page.locator(selector).click();
        const noOverflow = async () => {
          if (options.hasTouch) assert.equal(await page.evaluate(() =>
            Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth), 0);
        };
        try {
          await page.goto(`${url}/beta/?room=BETA2026&roomServer=ws%3A%2F%2F127.0.0.1%3A1`);
          await page.locator('#welcome[data-boot-state="ready"]').waitFor({ timeout: 120_000 });
          await page.waitForFunction(async () => (await navigator.serviceWorker.getRegistration())?.active);
          await noOverflow();
          assert.ok(workers.includes('/beta/src/chunk-worker.mjs'), JSON.stringify(workers));
          await click('#welcome-lan');
          assert.match(await page.locator('#lan-state').textContent(), /公网单机内测版/);
          await click('[data-close="lan-panel"]');
          await click('#character-edit');
          await click('#character-confirm');
          await click('#start-button');
          await page.locator('#topbar').waitFor();
          await noOverflow();
          await click('#phone-toggle');
          await click('[data-phone-app="friends"]');
          assert.match(await page.locator('#friends-status').textContent(), /公网单机内测版/);
          assert.equal(await page.locator('#friends-form').isVisible(), false);
          await click('[data-close="friends-panel"]');
          await click('#phone-toggle');
          await click('[data-phone-app="settings"]');
          await click('#phone-app-content >> text=游戏设置');
          await click('#copy-beta-diagnostics');
          await page.waitForFunction(() => document.getElementById('beta-diagnostics-status').textContent);
          const report = await page.evaluate(async () => {
            const fallback = document.getElementById('beta-diagnostics-fallback');
            return fallback.hidden ? navigator.clipboard.readText() : fallback.value;
          });
          reportBytes = Buffer.byteLength(report, 'utf8');
          assert.ok(reportBytes <= 4096);
          assert.equal(JSON.parse(report).build.commit, buildInfo.commit);
          assert.equal(JSON.parse(report).build.version, buildInfo.version);
          await noOverflow();
        } finally {
          t.diagnostic(JSON.stringify({ errors, pageErrors, failures, sockets, upgrades, workers, reportBytes }));
          await context.close();
        }
        assert.deepEqual(errors, []);
        assert.deepEqual(pageErrors, []);
        assert.deepEqual(failures, []);
        assert.deepEqual(sockets, []);
        assert.deepEqual(upgrades, []);
        assert.deepEqual(requests.slice(startRequest).filter(path => !path.startsWith('/beta/') || path.includes('/__game_')), []);
      });
    }
  } finally {
    await browser.close();
  }
});
