import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {createServer, request} from 'node:http';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {PRODUCTS} from '../src/economy-catalog.mjs';
import {quoteFishSale} from '../src/fish-market.mjs';
import {advanceFishing, basketFish, graphicsStatus, ledger, reachFishingBank, reachStreetShop, resolveBasketFish} from './browser-fishing.mjs';

const drinkPrice = PRODUCTS['iced-drink'].price;
const braceletPrice = PRODUCTS['glow-bracelet'].price;
const rodPrice = PRODUCTS['elastic-rod'].price;

const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const worker = await readFile('dist/sw.js', 'utf8');
const versionPattern = /const VERSION = '([^']+)'/;
const version = versionPattern.exec(worker)[1];
const upgrade = version + '-qa';
const progressKey = 'block-changsha-progress-v1';
const qualityKey = 'block-changsha-quality';
const host = '127.0.0.1';
const outputDir = process.env.BROWSER_QA_OUTPUT_DIR || 'build/validation';
await mkdir(outputDir, {recursive: true});
const artifact = name => join(outputDir, name);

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
    args: [...(process.env.BROWSER_QA_NATIVE_GPU === '1'
      ? ['--use-gl=angle', '--use-angle=d3d11', '--disable-software-rasterizer']
      : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']),
    '--enable-webgl', '--ignore-gpu-blocklist']});
  const context = await browser.newContext({serviceWorkers: 'allow', viewport: {width: 640, height: 480}});
  const errors = [];
  const failedRequests = [];
  const offlineLeaks = {crossOriginRequests: [], webSockets: []};
  const observe = page => {
    const resources = new Set();
    page.setDefaultTimeout(90_000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('requestfailed', request => failedRequests.push([request.url(), request.failure()?.errorText]));
    page.on('request', request => {
      if (outage && new URL(request.url()).origin !== new URL(baseUrl).origin) {
        offlineLeaks.crossOriginRequests.push(request.url());
      }
    });
    page.on('websocket', socket => { if (outage) offlineLeaks.webSockets.push(socket.url()); });
    page.on('response', response => {
      const url = new URL(response.url());
      if (response.status() === 200 && url.origin === new URL(baseUrl).origin &&
        /^\/(src|assets|vendor|data)\//.test(url.pathname)) resources.add(url.href);
    });
    page.on('console', message => {
      if (message.type() === 'error' || /GL_INVALID|CONTEXT_LOST|WebGL.*(?:error|context lost)/i.test(message.text())) {
        errors.push([message.text(), message.location().url]);
      }
    });
    return resources;
  };
  let page = await context.newPage();
  let resources = observe(page);
  const readDiag = () => page.evaluate(() => {
    const world = window.__game?.world;
    const state = world?.getState?.();
    return {
      bootState: document.getElementById('welcome')?.dataset?.bootState ?? null,
      loadingHeading: document.querySelector('#loading > strong')?.textContent ?? null,
      x: state?.x ?? null,
      y: state?.y ?? null,
      z: state?.z ?? null,
      activeChunks: state?.activeChunks ?? null,
      blocked: state?.blocked ?? null,
      loading: state?.loading ?? null,
      standingSupport: state && world?.getStandingSupport ? Boolean(world.getStandingSupport(state)) : null,
    };
  });
  const waitWithDiagnostics = async (check, label, deadline) => {
    while (Date.now() < deadline) {
      if (await page.evaluate(check)) return;
      await delay(150);
    }
    throw new Error(`Timed out waiting for ${label}: ${JSON.stringify(await readDiag())}`);
  };
  const world = async ({expectEntered = false} = {}) => {
    const start = Date.now();
    const deadline = start + 90_000;
    await waitWithDiagnostics(() => {
      if (document.querySelector('#loading > strong')?.textContent === '城市暂未准备好') return true;
      return document.getElementById('welcome')?.dataset?.bootState === 'ready';
    }, 'boot ready', deadline);
    const bootReadyMs = Date.now() - start;
    const failedBoot = await page.evaluate(() => document.querySelector('#loading > strong')?.textContent === '城市暂未准备好');
    if (failedBoot) {
      throw new Error(`World boot failed: ${JSON.stringify(await readDiag())}`);
    }
    if (expectEntered) {
      const standingStart = Date.now();
      await waitWithDiagnostics(() => {
        const world = window.__game?.world;
        const state = world?.getState();
        return Boolean(state && state.activeChunks > 0 && !state.blocked && world.getStandingSupport(state));
      }, 'local standing ready', deadline);
      const standingReadyMs = Date.now() - standingStart;
      const queueStart = Date.now();
      await waitWithDiagnostics(() => {
        const world = window.__game?.world;
        const state = world?.getState();
        return Boolean(state && state.activeChunks > 0 && !state.blocked && world.getStandingSupport(state) && !state.loading);
      }, 'background queue clear (!loading)', deadline);
      const queueClearMs = Date.now() - queueStart;
      console.log(`QA: readiness timings boot=${bootReadyMs}ms standing=${standingReadyMs}ms queueClear=${queueClearMs}ms`);
    } else {
      console.log(`QA: readiness timings boot=${bootReadyMs}ms (welcome ready)`);
    }
    assert.ok(await page.evaluate(() => window.__game !== undefined));
    await page.locator('#welcome').waitFor();
  };
  const assertStandingSupport = async () => {
    const deadline = Date.now() + 90_000;
    await waitWithDiagnostics(() => {
      const world = window.__game?.world;
      const state = world?.getState();
      return Boolean(state && state.activeChunks > 0 && !state.blocked && world.getStandingSupport(state));
    }, 'standing support', deadline);
    await waitWithDiagnostics(() => {
      const world = window.__game?.world;
      const state = world?.getState();
      return Boolean(state && state.activeChunks > 0 && !state.blocked && world.getStandingSupport(state) && !state.loading);
    }, 'standing support queue clear (!loading)', deadline);
  };
  const openPhoneApp = async appId => {
    await page.locator('#phone-toggle').click();
    await page.locator(`#smartphone-shell [data-phone-app="${appId}"]`).click();
  };
  const openSettings = async () => {
    await openPhoneApp('settings');
    await page.locator('#phone-app-content [data-phone-action="game-settings"]').click();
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
  const choices = {hairStyle: '4', hairColor: '4', shirtColor: '5'};
  const expectedAppearance = 'p1-0000445';
  const playerParts = async () => {
    const handle = await page.evaluateHandle(() => {
      window.__game.world.render();
      return window.__game.world.debug.getRoomTestContext().scene;
    });
    try {
      return await handle.evaluate(scene => {
        const player = scene?.getObjectByName('block-person-player');
        if (!player) throw new Error('Offline player mesh was not rendered');
        const part = name => {
          const mesh = player.getObjectByName(name);
          if (!mesh) return null;
          // Character decorations are merged after the base mesh. The first
          // vertex retains the base tint even when the material is white.
          const color = mesh.material.color.clone();
          if (mesh.material.vertexColors) color.fromBufferAttribute(mesh.geometry.attributes.color, 0);
          return {color: color.getHexString(), scale: mesh.scale.toArray(), position: mesh.position.toArray()};
        };
        return {visible: player.visible, head: part('head'), hairCap: part('hair-cap'), hairBun: part('hair-bun'),
          shirt: part('shirt-body'), eyeWhite: part('eye-white'), eyePupil: part('eye-pupil'), mouth: part('mouth')};
      });
    } finally { await handle.dispose(); }
  };
  const saved = () => page.evaluate(async ({progressKey, qualityKey}) => {
    const {openPhotoAlbum} = await import('/src/photo-album.mjs');
    const {openEconomyStore} = await import('/src/economy-store.mjs');
    const db = await openPhotoAlbum();
    const economyStore = openEconomyStore();
    try {
      const tx = db.transaction(['photos', 'photoStamps'], 'readonly');
      const photos = tx.objectStore('photos').getAll(), stamps = tx.objectStore('photoStamps').getAll();
      await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
      const fingerprints = await Promise.all(photos.result.map(async photo => {
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await photo.blob.arrayBuffer()));
        return {id: photo.id, size: photo.blob.size, hash: Array.from(digest)};
      }));
      const economyResult = await economyStore.snapshot();
      if (!economyResult.ok) throw new Error('Economy snapshot failed: ' + economyResult.code);
      const {journey, x, y, z, playerAppearance} = JSON.parse(localStorage.getItem(progressKey));
      return {passport: journey.explorationV1, position: {x, y, z}, playerAppearance,
        quality: localStorage.getItem(qualityKey), photos: fingerprints, stamps: stamps.result,
        economy: economyResult.snapshot};
    } finally {
      economyStore.close();
      db.close();
    }
  }, {progressKey, qualityKey});
  const completeStreetTrick = async () => {
    await page.evaluate(() => window.__game.setManualSimulation(true));
    const beforeBalance = (await ledger(page)).balance;
    const drawer = page.locator('#v7-expansion-drawer');
    await page.locator('#expansion-drawer-button').click();
    await drawer.locator('[data-expansion-tab="street"]').click();
    await drawer.locator('[data-action="trick-start"][data-preset-id="changsha-square-dance"]').click();
    await page.waitForFunction(() => window.__game?.world?.getStreetPlayState?.()?.trick?.phase === 'active');
    for (;;) {
      const trick = await page.evaluate(() => window.__game.world.getStreetPlayState().trick);
      if (trick?.phase !== 'active') break;
      const step = trick.currentStep;
      await advanceFishing(page, (step.windowStart + step.windowEnd) / 2 - trick.elapsedSeconds);
      await drawer.locator(`[data-action="trick-input"][data-trick-action="${step.action}"]`).click();
    }
    await drawer.locator('button[aria-label="关闭"]').click();
    await page.waitForFunction(prev => Number(document.querySelector('#wallet-balance')?.textContent) > prev, beforeBalance);
    const afterBalance = (await ledger(page)).balance;
    await page.waitForFunction(balance => Number(document.querySelector('#wallet-balance')?.textContent) === balance, afterBalance);
    assert.ok(afterBalance > beforeBalance, `expected balance to increase after street trick: ${beforeBalance} -> ${afterBalance}`);
    await page.evaluate(() => window.__game.setManualSimulation(false));
    return afterBalance - beforeBalance;
  };
  const buyInShop = async (sku, expectedPrice) => {
    const beforeBalance = (await ledger(page)).balance;
    await reachStreetShop(page, 'wuyi-tea');
    await openPhoneApp('garage');
    await page.locator('#shop-panel').waitFor({state: 'visible'});
    const btn = page.locator(`#shop-panel [data-economy-action="purchase"][data-sku="${sku}"]`);
    await btn.waitFor({state: 'visible'});
    await btn.click();
    await page.waitForFunction(({prev, price}) => Number(document.querySelector('#wallet-balance')?.textContent) === prev - price,
      {prev: beforeBalance, price: expectedPrice});
    await close('shop-panel');
    await page.locator('#shop-panel').waitFor({state: 'hidden'});
  };
  const actInInventory = async (action, sku) => {
    await openPhoneApp('bag');
    await page.locator('#inventory-panel').waitFor({state: 'visible'});
    const btn = page.locator(`#inventory-panel [data-economy-action="${action}"][data-sku="${sku}"]`);
    await btn.waitFor({state: 'visible'});
    await btn.click();
    if (action === 'equip') {
      await page.waitForFunction(targetSku => {
        const el = document.querySelector(`#inventory-panel [data-economy-action="equip"][data-sku="${targetSku}"]`);
        return Boolean(el && el.disabled);
      }, sku);
    } else {
      await page.waitForFunction(() => {
        const status = document.querySelector('#inventory-panel .economy-status');
        return Boolean(status && status.dataset.tone === 'success' && status.textContent.trim().length > 0);
      });
    }
    await close('inventory-panel');
    await page.locator('#inventory-panel').waitFor({state: 'hidden'});
  };
  const offlineReady = activeVersion => waitUntil(() => page.evaluate(async ({version, urls}) => {
    if (!navigator.serviceWorker.controller) return false;
    const names = await caches.keys();
    const cacheNames = names.filter(name => /^bw-(shell|data|media)-/.test(name));
    if (cacheNames.length !== 3 || !cacheNames.includes('bw-shell-' + version) ||
      !cacheNames.includes('bw-data-' + version) || !cacheNames.includes('bw-media-' + version)) return false;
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

  await page.goto(new URL('?debug=1',baseUrl).href, {waitUntil: 'domcontentloaded'});
  await world();
  await offlineReady(version);
  await page.locator('#start-button').click();
  await page.locator('#character-editor').waitFor();
  await page.locator('#character-tab-hair').click();
  await page.locator(`#character-hairStyle-${choices.hairStyle}`).click();
  await page.locator('#character-panel-hair .workshop-swatches button').nth(Number(choices.hairColor)).click();
  await page.locator('#character-tab-wardrobe').click();
  await page.locator('#character-panel-wardrobe .workshop-swatches button').nth(Number(choices.shirtColor)).click();
  await page.screenshot({path: artifact('pwa-offline-character-editor.png')});
  await page.locator('#character-next').click();
  await page.locator('#character-nickname').fill('星城行者');
  await page.locator('#character-confirm').click();
  await page.locator('#welcome').waitFor({state: 'hidden'});
  await assertStandingSupport();
  await page.keyboard.press('b');
  await page.locator('#passport-itineraries [data-passport="start"]').first().click();
  await close('journey-panel');
  assert.equal(await page.evaluate(pose => window.__game.world.restore(pose),
    {x: -2868, z: 120, yaw: 2.5788552532, pitch: .1231323392}), true);
  await page.waitForFunction(() => !window.__game.world.getState().loading);
  await openSettings();
  await page.locator('#quality-setting').selectOption('low');
  await page.locator('#save-progress').click();
  await close('settings-panel');
  await capture();
  const originalHead = (await playerParts()).head;
  const photoPose = await page.evaluate(() => {
    const {x, z, yaw, pitch} = window.__game.world.getState();
    return {x, z, yaw, pitch};
  });
  // Visit the counter and bank online before replaying purchases and fishing
  // offline. Both sites stream tiles outside the starting neighbourhood.
  await reachStreetShop(page, 'wuyi-tea');
  await assertStandingSupport();
  await reachFishingBank(page);
  await assertStandingSupport();
  assert.equal(await page.evaluate(pose => window.__game.world.restore(pose), photoPose), true);
  await assertStandingSupport();
  await openSettings();
  await page.locator('#save-progress').click();
  await close('settings-panel');
  const before = await saved();
  assert.ok(Math.hypot(before.position.x - photoPose.x, before.position.z - photoPose.z) < .5);
  assert.equal(before.photos.length, 1);
  assert.ok(before.stamps.length > 0);
  assert.ok(before.photos[0].size > 1000 && before.passport.active);
  assert.equal(before.quality, 'low');
  await offlineReady(version);
  console.log('QA: first visit cached, real photo and passport stamps saved');

  await reloadOffline();
  assert.deepEqual(await saved(), before);
  assert.equal(await page.locator('#character-edit').count(), 0);
  assert.equal(await page.locator('#character-editor').isVisible(), false);
  await page.locator('#start-button').click();
  await page.locator('#welcome').waitFor({state: 'hidden'});
  await assertStandingSupport();
  const restored = await page.evaluate(() => window.__game.world.getState());
  assert.ok(Math.hypot(restored.x - before.position.x, restored.z - before.position.z) < .5);
  assert.equal(await page.locator('#quality-setting').inputValue(), before.quality);
  await page.keyboard.press('b');
  assert.ok(await page.locator('#passport-itineraries [data-passport="go"]').isVisible());
  await close('journey-panel');
  await capture();
  const earnedRound1 = await completeStreetTrick();
  assert.ok(earnedRound1 >= 20, `expected valid street trick reward, got ${earnedRound1}`);
  await buyInShop('hot-milk-tea', PRODUCTS['hot-milk-tea'].price);
  await actInInventory('use', 'hot-milk-tea');
  await openSettings();
  await page.locator('#save-progress').click();
  await close('settings-panel');
  const offline = await saved();
  assert.equal(offline.playerAppearance, expectedAppearance);
  assert.equal(offline.photos.length, 2);
  assert.deepEqual(offline.photos.find(photo => photo.id === before.photos[0].id), before.photos[0]);
  assert.deepEqual(offline.passport, before.passport);
  assert.deepEqual(offline.stamps.filter(stamp => stamp.photoId === before.photos[0].id), before.stamps);
  assert.equal(offline.economy.balance, Number(await page.locator('#wallet-balance').textContent()));
  assert.equal(Object.keys(offline.economy.settlements).length, 1);
  console.log('PASS: first visit, offline cosmetic character edit, city entry, real PNG capture, offline earn/buy/use and saved passport/settings');

  await reloadOffline();
  assert.deepEqual(await saved(), offline);
  // Boot both clients from the offline shell before mutating the ledger.
  // Neither tab gets a network window, even for the initial document.
  const page2 = await context.newPage();
  observe(page2);
  const res2 = await page2.goto(new URL('?debug=1', baseUrl).href, {waitUntil: 'domcontentloaded'});
  assert.equal(res2.fromServiceWorker(), true);
  await page2.waitForFunction(() => navigator.serviceWorker.controller &&
    document.getElementById('welcome')?.dataset.bootState === 'ready');
  assert.equal(await page2.evaluate(() => navigator.onLine), false);
  await page.bringToFront();
  assert.equal(await page.locator('#character-edit').count(), 0);
  await page.locator('#start-button').click();
  await page.locator('#welcome').waitFor({state: 'hidden'});
  await assertStandingSupport();
  assert.equal(Number(await page.locator('#wallet-balance').textContent()), offline.economy.balance);
  const restoredAgain = await page.evaluate(() => window.__game.world.getState());
  assert.ok(Math.hypot(restoredAgain.x - offline.position.x, restoredAgain.z - offline.position.z) < .5);
  const restoredParts = await playerParts();
  assert.equal(restoredParts.visible, true);
  assert.deepEqual(restoredParts.head, originalHead);
  assert.equal(restoredParts.hairCap.color, '89817b');
  assert.ok(restoredParts.hairBun);
  assert.equal(restoredParts.shirt.color, 'b65861');

  // Offline reload recovery: continue earning via real street trick challenge, then buy & equip wearable.
  const starterRod = 'bamboo-rod', starterBait = 'plain-bait-pack';
  const gearCost = PRODUCTS[starterRod].price + PRODUCTS[starterBait].price;
  await page.evaluate(() => window.__game.setTestTime(13));
  while ((await ledger(page)).balance < braceletPrice + gearCost + 2 * drinkPrice) {
    const earned = await completeStreetTrick();
    assert.ok(earned >= 20);
  }
  await buyInShop('glow-bracelet', braceletPrice);
  await actInInventory('equip', 'glow-bracelet');
  // Buy and equip real paid gear before the concurrent purchases consume
  // the remaining balance. Keep the same two-drink race below.
  for (const sku of [starterRod, starterBait]) await buyInShop(sku, PRODUCTS[sku].price);
  await openPhoneApp('garage');
  const counter = page.locator('#shop-panel');
  await counter.locator(`[data-economy-action="select-rod"][data-sku="${starterRod}"]`).click();
  await counter.locator(`[data-economy-action="select-bait"][data-sku="${starterBait}"]`).click();
  await counter.locator(`article.is-equipped[data-sku="${starterBait}"]`).waitFor();
  assert.deepEqual((await ledger(page)).fishingLoadout, {rodSku: starterRod, baitSku: starterBait});
  await close('shop-panel');
  while (Number(await page.locator('#wallet-balance').textContent()) >= 3 * drinkPrice) {
    await buyInShop('iced-drink', drinkPrice);
  }
  const preRaceSaved = await saved();
  const preRaceBalance = preRaceSaved.economy.balance;
  assert.equal(preRaceSaved.economy.equipment.wrist, 'glow-bracelet');
  assert.ok(preRaceBalance >= 2 * drinkPrice && preRaceBalance < 3 * drinkPrice,
    `expected pre-race balance between two and three drinks, got ${preRaceBalance}`);

  // Two-tab concurrent IndexedDB race & atomic transaction conservation while fully offline.
  try {
    // Race 1: two tabs concurrently submit the same operationId (idempotency + atomicity).
    let balanceBeforeInsufficientRace = preRaceBalance;
    let stockBeforeInsufficientRace = preRaceSaved.economy.inventory['iced-drink'] ?? 0;
    {
      const [dupTab1, dupTab2] = await Promise.all([
        page.evaluate(async () => {
          const {openEconomyStore} = await import('/src/economy-store.mjs');
          const store = openEconomyStore();
          try { return await store.purchase({operationId: 'pwa-race-same-op', sku: 'iced-drink', quantity: 1}); }
          finally { store.close(); }
        }),
        page2.evaluate(async () => {
          const {openEconomyStore} = await import('/src/economy-store.mjs');
          const store = openEconomyStore();
          try { return await store.purchase({operationId: 'pwa-race-same-op', sku: 'iced-drink', quantity: 1}); }
          finally { store.close(); }
        }),
      ]);
      const dupResults = [dupTab1, dupTab2];
      assert.equal(dupResults.filter(r => r.ok).length, 1, `expected exactly 1 winner in same-op race: ${JSON.stringify(dupResults)}`);
      assert.equal(dupResults.filter(r => !r.ok && r.code === 'duplicate_operation').length, 1,
        `expected exactly 1 duplicate_operation in same-op race: ${JSON.stringify(dupResults)}`);
      const afterDup = await saved();
      assert.equal(afterDup.economy.balance, balanceBeforeInsufficientRace - drinkPrice);
      assert.equal(afterDup.economy.inventory['iced-drink'] ?? 0, stockBeforeInsufficientRace + 1);
      balanceBeforeInsufficientRace = afterDup.economy.balance;
      stockBeforeInsufficientRace = afterDup.economy.inventory['iced-drink'] ?? 0;
    }

    // Race 2: one drink remains affordable, and both tabs try to buy it.
    // Exactly one must win and the other must fail with insufficient_funds (balance conservation).
    assert.ok(balanceBeforeInsufficientRace >= drinkPrice && balanceBeforeInsufficientRace < 2 * drinkPrice,
      `expected balance for exactly one drink for single-winner race, got ${balanceBeforeInsufficientRace}`);
    const [raceTab1, raceTab2] = await Promise.all([
      page.evaluate(async () => {
        const {openEconomyStore} = await import('/src/economy-store.mjs');
        const store = openEconomyStore();
        try { return await store.purchase({operationId: 'pwa-race-tab1', sku: 'iced-drink', quantity: 1}); }
        finally { store.close(); }
      }),
      page2.evaluate(async () => {
        const {openEconomyStore} = await import('/src/economy-store.mjs');
        const store = openEconomyStore();
        try { return await store.purchase({operationId: 'pwa-race-tab2', sku: 'iced-drink', quantity: 1}); }
        finally { store.close(); }
      }),
    ]);
    const raceResults = [raceTab1, raceTab2];
    assert.equal(raceResults.filter(r => r.ok).length, 1, `expected exactly 1 winner in balance race: ${JSON.stringify(raceResults)}`);
    assert.equal(raceResults.filter(r => !r.ok && r.code === 'insufficient_funds').length, 1,
      `expected exactly 1 insufficient_funds in balance race: ${JSON.stringify(raceResults)}`);
    const afterRace = await saved();
    assert.equal(afterRace.economy.balance, balanceBeforeInsufficientRace - drinkPrice);
    assert.equal(afterRace.economy.inventory['iced-drink'] ?? 0, stockBeforeInsufficientRace + 1);

    // Atomic rejection: insufficient funds must leave balance and inventory untouched.
    const rejected = await page.evaluate(async () => {
      const {openEconomyStore} = await import('/src/economy-store.mjs');
      const store = openEconomyStore();
      try { return await store.purchase({operationId: 'pwa-atomic-reject-mask', sku: 'funny-mask', quantity: 1}); }
      finally { store.close(); }
    });
    assert.equal(rejected.ok, false);
    assert.equal(rejected.code, 'insufficient_funds');
    assert.deepEqual((await saved()).economy, afterRace.economy);
  } finally {
    await page2.close();
  }
  console.log('PASS: offline real IndexedDB atomic transaction and two-tab concurrent race balance conservation');

  assert.equal(await page.evaluate(() => navigator.onLine), false);
  await reachFishingBank(page);
  await page.evaluate(() => window.__game.setManualSimulation(true));
  for (let attempt = 0; attempt < 30; attempt++) {
    const fish = await basketFish(page, {fishOnly: true});
    const beforeSale = (await ledger(page)).balance;
    await resolveBasketFish(page, fish, 'sell-catch');
    const sale = await ledger(page);
    const pricing = await page.evaluate(() => {
      const {hour, weather} = window.__game.world.getClockState({roaming: true});
      return {hour, weather};
    });
    assert.equal(sale.balance, beforeSale + quoteFishSale(fish.saved, pricing, {ruleVersion: sale.fishReceipts[fish.id].ruleVersion}));
    assert.equal(sale.fishReceipts[fish.id].status, 'sold');
    if (sale.balance >= rodPrice) break;
  }
  assert.ok((await ledger(page)).balance >= rodPrice);
  await page.evaluate(() => window.__game.setManualSimulation(false));
  await buyInShop('elastic-rod', rodPrice);
  const afterFishing = await ledger(page);
  assert.deepEqual(await graphicsStatus(page), {error: 0, lost: false});
  assert.equal(afterFishing.inventory['elastic-rod'], 1);
  assert.deepEqual(afterFishing.fishBasket, {});
  assert.equal(await page.evaluate(pose => window.__game.world.restore(pose), photoPose), true);
  await reloadOffline();
  assert.deepEqual(await ledger(page), afterFishing);
  await page.locator('#start-button').click();
  await page.locator('#welcome').waitFor({state: 'hidden'});
  await assertStandingSupport();
  console.log('PASS: actual dist offline cast, land, sell, buy rod and reload with identical IndexedDB ledger');

  const offlineAfterEconomy = await saved();
  assert.equal(offlineAfterEconomy.economy.equipment.wrist, 'glow-bracelet');
  assert.equal(offlineAfterEconomy.economy.inventory['glow-bracelet'], 1);
  assert.equal(offlineAfterEconomy.playerAppearance, expectedAppearance);
  assert.equal(offlineAfterEconomy.photos.length, 2);
  assert.deepEqual(offlineAfterEconomy.passport, before.passport);
  await page.screenshot({path: artifact('pwa-offline-restored-world.png')});
  assert.deepEqual(errors, []);
  assert.deepEqual(offlineLeaks, {crossOriginRequests: [], webSockets: []});
  await writeFile(artifact('pwa-offline-character-evidence.json'), JSON.stringify({
    appearance: expectedAppearance, choices, before, offline, offlineAfterEconomy, restoredAgain, restoredParts,
    offlineLeaks, errors,
  }, null, 2));
  console.log('PASS: second offline reload restores all seven fields, player mesh, position and offline economy earn/buy/equip loop with zero external requests/WebSockets');

  outage = false;
  await context.setOffline(false);
  await page.evaluate(() => caches.open('another-app'));
  revision = upgrade;
  // The worker calls skipWaiting(). Its installed state can be shorter than
  // one poll, so subscribe before update and require a new controller.
  const [replacement] = await Promise.all([
    context.waitForEvent('serviceworker', {timeout: 90_000}),
    page.evaluate(async () => {
      const workers = navigator.serviceWorker;
      const registration = await workers.ready;
      const previous = workers.controller;
      if (!previous) throw Error('No controller before worker upgrade');
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('Replacement worker did not take control')), 90_000);
        workers.addEventListener('controllerchange', () => {
          if (workers.controller && workers.controller !== previous) {
            clearTimeout(timer);
            resolve();
          }
        });
        registration.update().catch(reject);
      });
    }),
  ]);
  assert.equal(await replacement.evaluate(() => VERSION), upgrade);
  await page.close();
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
  await page.goto(new URL('?debug=1',baseUrl).href, {waitUntil: 'domcontentloaded'});
  await world();
  await offlineReady(upgrade);
  const names = await page.evaluate(() => caches.keys());
  assert.ok(names.includes('another-app'));
  assert.deepEqual(names.filter(name => /^bw-(shell|data|media)-/.test(name)).sort(),
    ['bw-data-' + upgrade, 'bw-media-' + upgrade, 'bw-shell-' + upgrade]);
  await reloadOffline();
  assert.deepEqual(await saved(), offlineAfterEconomy);
  assert.deepEqual(errors, []);
  assert.deepEqual(offlineLeaks, {crossOriginRequests: [], webSockets: []});
  console.log('PASS: actual worker upgrade, obsolete caches pruned, third offline reload, economy ledger, photos, appearance and progress intact');
  console.log(`PWA QA: 0 console/page/WebGL errors, ${rejectedRequests} requests rejected by origin outage`);
} finally {
  await browser?.close();
  proxy?.close();
  preview.kill();
  await previewExit;
}
