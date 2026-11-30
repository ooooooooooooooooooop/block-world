import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {createServer, request} from 'node:http';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';

const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const worker = await readFile('dist/sw.js', 'utf8');
const versionPattern = /const VERSION = '([^']+)'/;
const version = versionPattern.exec(worker)[1];
const upgrade = version + '-qa';
const progressKey = 'block-changsha-progress-v1';
const qualityKey = 'block-changsha-quality';
const host = '127.0.0.1';

async function waitUntil(check, description) {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await delay(150);
  }
  throw new Error('Timed out waiting for ' + description);
}

const preview = spawn(process.execPath, ['scripts/serve.mjs', 'dist'], {
  env: {...process.env, PORT: '0'}, stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true,
});
const previewExit = once(preview, 'exit');
let proxy, browser;
try {
  // Reserve the actual preview port via the server's listening socket.
  const [line] = await Promise.race([
    once(preview.stdout, 'data'),
    previewExit.then(() => { throw Error('dist preview exited'); }),
  ]);
  const upstream = JSON.parse(line.toString()).local;
  assert.notEqual(new URL(upstream).port, '0');
  let revision = version, outage = false, rejectedRequests = 0;
  proxy = createServer((req, res) => {
    if (outage) {
      rejectedRequests++;
      res.destroy();
      return;
    }
    if (req.url === '/sw.js' && revision === upgrade) {
      res.writeHead(200, {'Content-Type': 'text/javascript', 'Cache-Control': 'no-cache'});
      res.end(worker.replace(versionPattern, `const VERSION = '${upgrade}'`));
      return;
    }
    const upstreamRequest = request(new URL(req.url, upstream), {method: req.method, headers: req.headers}, reply => {
      res.writeHead(reply.statusCode, reply.headers);
      reply.pipe(res);
    });
    upstreamRequest.on('error', () => res.destroy());
    req.pipe(upstreamRequest);
  });
  await new Promise(resolve => proxy.listen(0, host, resolve));
  const baseUrl = `http://${host}:${proxy.address().port}/`;
  assert.equal((await fetch(baseUrl + 'manifest.webmanifest')).headers.get('content-type'), 'application/manifest+json');
  assert.equal((await fetch(baseUrl + 'sw.js')).headers.get('cache-control'), 'no-cache');
  browser = await chromium.launch({headless: true, executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-webgl', '--ignore-gpu-blocklist']});
  const context = await browser.newContext({serviceWorkers: 'allow', viewport: {width: 640, height: 480}});
  const errors = [];
  const failedRequests = [];
  const observe = page => {
    const resources = new Set();
    page.setDefaultTimeout(90_000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('requestfailed', request => failedRequests.push([request.url(), request.failure()?.errorText]));
    page.on('response', response => {
      const url = new URL(response.url());
      if (response.status() === 200 && url.origin === new URL(baseUrl).origin &&
        /^\/(src|assets|vendor|data)\//.test(url.pathname)) resources.add(url.href);
    });
    page.on('console', message => {
      if (message.type() === 'error') errors.push([message.text(), message.location().url]);
    });
    return resources;
  };
  let page = await context.newPage();
  let resources = observe(page);
  const world = async () => {
    await page.waitForFunction(() => {
      if (document.querySelector('#loading > strong')?.textContent === '城市暂未准备好') return true;
      const world = window.__game?.world;
      const state = world?.getState();
      return state && !state.loading && !state.blocked && state.activeChunks > 1 && world.getStandingSupport(state);
    });
    assert.ok(await page.evaluate(() => window.__game !== undefined));
    await page.locator('#welcome').waitFor();
  };
  const close = id => page.locator(`[data-close="${id}"]`).click();
  const capture = async () => {
    await page.keyboard.press('c');
    await page.locator('#shutter').click();
    await page.waitForFunction(() => document.querySelector('#preview-image').naturalWidth > 0);
    await page.locator('#save-photo').click();
    await page.waitForFunction(() => document.querySelector('#save-photo').textContent === '已存入相册');
    await close('photo-preview');
    await page.locator('#exit-photo').click();
    assert.equal(await page.locator('canvas#world').evaluate(canvas => canvas.getContext('webgl2').getError()), 0);
  };
  const saved = () => page.evaluate(async ({progressKey, qualityKey}) => {
    const {openPhotoAlbum} = await import('/src/photo-album.mjs');
    const db = await openPhotoAlbum();
    try {
      const tx = db.transaction(['photos', 'photoStamps'], 'readonly');
      const photos = tx.objectStore('photos').getAll(), stamps = tx.objectStore('photoStamps').getAll();
      await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
      const fingerprints = await Promise.all(photos.result.map(async photo => {
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await photo.blob.arrayBuffer()));
        return {id: photo.id, size: photo.blob.size, hash: Array.from(digest)};
      }));
      const {journey, x, y, z} = JSON.parse(localStorage.getItem(progressKey));
      return {passport: journey.explorationV1, position: {x, y, z}, quality: localStorage.getItem(qualityKey),
        photos: fingerprints, stamps: stamps.result};
    } finally { db.close(); }
  }, {progressKey, qualityKey});
  const offlineReady = activeVersion => waitUntil(() => page.evaluate(async ({version, urls}) => {
    if (!navigator.serviceWorker.controller) return false;
    const names = await caches.keys();
    const cacheNames = names.filter(name => /^bw-(shell|runtime)-/.test(name));
    if (cacheNames.length !== 2 || !cacheNames.includes('bw-shell-' + version) ||
      !cacheNames.includes('bw-runtime-' + version)) return false;
    const entries = await Promise.all(cacheNames.map(async name => (await (await caches.open(name)).keys()).map(key => key.url)));
    const cached = new Set(entries.flat());
    return urls.some(url => new URL(url).pathname.startsWith('/data/chunks/')) && urls.every(url => cached.has(url));
  }, {version: activeVersion, urls: [...resources]}), 'cached resources for worker ' + activeVersion);
  const reloadOffline = async () => {
    outage = true; // Also stop requests originating in the service worker process.
    await context.setOffline(true);
    await assert.rejects(fetch(baseUrl + '__game_health'));
    const response = await page.reload({waitUntil: 'domcontentloaded'});
    assert.equal(response.fromServiceWorker(), true);
    try {
      await world();
    } catch (error) {
      const state = await page.evaluate(() => ({
        loading: document.querySelector('#loading')?.textContent,
        world: window.__game?.world.getState(),
        resourceCount: performance.getEntriesByType('resource').length,
      }));
      throw new Error(JSON.stringify({errors, failedRequests, state}), {cause: error});
    }
  };

  await page.goto(baseUrl, {waitUntil: 'domcontentloaded'});
  await world();
  await offlineReady(version);
  await page.locator('#start-button').click();
  await page.keyboard.press('b');
  await page.locator('#passport-itineraries [data-passport="start"]').first().click();
  await close('journey-panel');
  assert.equal(await page.evaluate(pose => window.__game.world.restore(pose),
    {x: -2868, z: 120, yaw: 2.5788552532, pitch: .1231323392}), true);
  await page.waitForFunction(() => !window.__game.world.getState().loading);
  await page.locator('#settings-button').click();
  await page.locator('#quality-setting').selectOption('low');
  await page.locator('#save-progress').click();
  await close('settings-panel');
  await capture();
  const before = await saved();
  assert.equal(before.photos.length, 1);
  assert.ok(before.stamps.length > 0);
  assert.ok(before.photos[0].size > 1000 && before.passport.active);
  assert.equal(before.quality, 'low');
  await offlineReady(version);
  console.log('QA: first visit cached, real photo and passport stamps saved');

  await reloadOffline();
  assert.deepEqual(await saved(), before);
  await page.locator('#continue-button').click();
  await page.locator('#welcome').waitFor({state: 'hidden'});
  const restored = await page.evaluate(() => window.__game.world.getState());
  assert.ok(Math.hypot(restored.x - before.position.x, restored.z - before.position.z) < .5);
  assert.equal(await page.locator('#quality-setting').inputValue(), before.quality);
  await page.keyboard.press('b');
  assert.ok(await page.locator('#passport-itineraries [data-passport="go"]').isVisible());
  await close('journey-panel');
  await capture();
  const offline = await saved();
  assert.equal(offline.photos.length, 2);
  assert.deepEqual(offline.photos.find(photo => photo.id === before.photos[0].id), before.photos[0]);
  assert.deepEqual(offline.passport, before.passport);
  assert.deepEqual(offline.stamps.filter(stamp => stamp.photoId === before.photos[0].id), before.stamps);
  assert.deepEqual(errors, []);
  console.log('PASS: first visit, offline reload, real PNG capture and saved passport/settings');

  outage = false;
  await context.setOffline(false);
  await page.evaluate(() => caches.open('another-app'));
  revision = upgrade;
  const nextWorker = context.waitForEvent('serviceworker', {timeout: 90_000});
  await page.evaluate(async () => { await (await navigator.serviceWorker.ready).update(); });
  const replacement = await nextWorker;
  await waitUntil(() => page.evaluate(async () => (await navigator.serviceWorker.ready).waiting?.state === 'installed'),
    'the replacement worker to finish installing');
  assert.equal(await replacement.evaluate(() => VERSION), upgrade);
  await page.close(); // Let the new worker activate without a version change mid-session.
  await replacement.evaluate(() => new Promise((resolve, reject) => {
    const deadline = Date.now() + 30_000;
    const check = () => {
      if (!self.registration.waiting && self.registration.active?.state === 'activated') resolve();
      else if (Date.now() >= deadline) reject(new Error('Replacement worker did not activate'));
      else setTimeout(check, 50);
    };
    check();
  }));
  page = await context.newPage();
  resources = observe(page);
  await page.goto(baseUrl, {waitUntil: 'domcontentloaded'});
  await world();
  await offlineReady(upgrade);
  const names = await page.evaluate(() => caches.keys());
  assert.ok(names.includes('another-app'));
  assert.deepEqual(names.filter(name => /^bw-(shell|runtime)-/.test(name)).sort(),
    ['bw-runtime-' + upgrade, 'bw-shell-' + upgrade]);
  await reloadOffline();
  assert.deepEqual(await saved(), offline);
  assert.deepEqual(errors, []);
  console.log('PASS: actual worker upgrade, obsolete caches pruned, second offline reload, photos and progress intact');
  console.log(`PWA QA: 0 console/page/WebGL errors, ${rejectedRequests} requests rejected by origin outage`);
} finally {
  await browser?.close();
  proxy?.close();
  preview.kill();
  await previewExit;
}
