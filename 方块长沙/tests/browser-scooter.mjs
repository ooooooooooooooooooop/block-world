import assert from 'node:assert/strict';
import {DELIVERY_ROUTES} from '../src/delivery-routes.mjs';
import {PRODUCTS} from '../src/economy-catalog.mjs';
import {economyButton, ledger, withFishingBrowser} from './browser-fishing.mjs';

const viewport = {width: 844, height: 390};
const pickupRoute = DELIVERY_ROUTES.find(route => route.routeId === 'fuqing-street');
const frozenIds = [
  'vehicle-picker', 'vehicle-loadout', 'vehicle-preview', 'touch-wheelie', 'touch-brake',
  'delivery-board', 'delivery-status', 'delivery-action', 'ride-challenge', 'ride-challenge-status',
];
const han = /\p{Script=Han}/u;

async function openLegacyPlayer(browser, baseUrl, errors, {mobile = false} = {}) {
  const page = await browser.newPage({
    viewport: mobile ? viewport : {width: 1100, height: 740},
    isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block',
  });
  page.setDefaultTimeout(30_000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', entry => {
    if (entry.type() === 'error') errors.push(`${entry.text()} (${entry.location().url})`);
  });

  // Seed the pre-scooter save and ledger on the real game origin before app boot.
  const fixtureUrl = new URL('/__scooter-fixture', baseUrl).href;
  await page.route(fixtureUrl, route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><title>Legacy save fixture</title><link rel="icon" href="data:,">',
  }));
  await page.goto(fixtureUrl);
  await page.evaluate(async ({pickup: {x, y, z}, balance}) => {
    localStorage.setItem('block-changsha-quality', 'low');
    localStorage.setItem('block-changsha-progress-v1', JSON.stringify({
      x, y, z, yaw: 0, weather: 'clear', visited: [], mobility: {distanceRidden: 23},
    }));
    await new Promise((resolve, reject) => {
      const request = indexedDB.open('block-changsha-economy-offline', 1);
      request.onerror = () => reject(request.error);
      request.onupgradeneeded = () => request.result.createObjectStore('ledger');
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('ledger', 'readwrite');
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error); };
        tx.objectStore('ledger').put({
          namespace: 'offline', currency: 'changsha-coin', balance,
          inventory: {}, equipment: {}, orders: {}, settlements: {}, operations: {},
          fishBasket: {}, fishReceipts: {}, fishingLoadout: {rodSku: 'basic-rod', baitSku: 'plain-bait'},
        }, 'offline');
      };
    });
  }, {pickup: pickupRoute.pickup, balance: mobile ? Math.ceil(PRODUCTS.scooter.price * 1.2) : 0});
  await page.unroute(fixtureUrl);
  await page.goto(new URL('?debug=1', baseUrl).href);
  await page.locator('#welcome[data-boot-state="ready"]').waitFor({timeout: 120_000});
  await page.locator('#continue-button').click();
  await page.locator('#topbar').waitFor();
  await page.waitForFunction(() => !window.__game.world.getState().loading);
  return page;
}

async function waitForRide(page, kind) {
  await page.waitForFunction(kind => {
    const {mode, vehicleKind} = window.__game.world.getState().mobility;
    return mode === 'ride' && vehicleKind === kind;
  }, kind);
}

async function assertNoHan(page, selector) {
  const strings = await page.locator(selector).evaluate(node => [node.innerText,
    ...[node, ...node.querySelectorAll('[aria-label],[title],[alt],[placeholder]')]
      .flatMap(el => ['aria-label', 'title', 'alt', 'placeholder'].map(attr => el.getAttribute(attr) ?? '')),
  ]);
  assert.doesNotMatch(strings.join('\n'), han, selector);
}

async function checkDesktop(browser, baseUrl, errors) {
  const page = await openLegacyPlayer(browser, baseUrl, errors);
  try {
    assert.equal(await page.evaluate(() => window.__game.world.getState().mobility.distanceRidden), 23);
    await page.locator('#bike-button').click();
    await waitForRide(page, 'bike');
    assert.equal((await ledger(page)).balance, 0);

    await page.locator('#shop-button').click();
    const bike = page.locator('#vehicle-picker article[data-sku="bike"]');
    assert.equal(await bike.locator('.economy-price').innerText(), '免费');
    assert.equal(await bike.getByRole('button').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#vehicle-picker article[data-sku="scooter"] h3').innerText(), '电驴');
    const parts = page.locator('#vehicle-preview article');
    assert.equal(await parts.count(), 7);
    assert.equal(new Set(await parts.evaluateAll(cards => cards.map(card => card.dataset.sku))).size, 7);
    assert.deepEqual((await parts.locator('.economy-badge').allTextContents()).sort(),
      ['车漆', '车漆', '喇叭', '车尾', '车尾', '车头', '挡风'].sort());
    const shop = page.locator('#shop-panel');
    assert.match(await shop.innerText(), /鲜奶茶/);
    assert.doesNotMatch(await shop.innerText(), /热奶茶/);
    for (const id of frozenIds) assert.equal(await page.locator(`#${id}`).count(), 1, id);
    await shop.locator('[data-close]').click();

    await page.locator('#settings-button').click();
    await page.locator('#language-setting').selectOption('en');
    assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    await page.locator('#settings-panel [data-close]').click();
    await page.locator('#shop-button').click();
    assert.match(await shop.innerText(), /Electric scooter/);
    assert.match(await shop.innerText(), /Fresh Milk Tea/);
    await assertNoHan(page, '#shop-panel');
    await shop.locator('[data-close]').click();

    const toggle = page.locator('#delivery-toggle');
    await toggle.click();
    const offers = page.locator('#delivery-offers [data-delivery-route]');
    assert.equal(await offers.count(), DELIVERY_ROUTES.length);
    const offer = page.locator(`[data-delivery-route="${pickupRoute.routeId}"]`);
    assert.match(await offer.innerText(), /Fuqing Street/);
    assert.ok(await offer.isEnabled(), 'the legacy position must be inside the pickup zone');
    await assertNoHan(page, '#delivery-board');
    const before = await ledger(page);
    await offer.click();
    const status = page.locator('#delivery-status');
    await status.waitFor();
    assert.match(await status.innerText(), /Fuqing Street/);
    const active = (await ledger(page)).delivery;
    assert.equal(active.status, 'active');
    assert.equal(active.routeId, pickupRoute.routeId);
    await toggle.click();
    await assertNoHan(page, '#delivery-board');
    await page.locator('#delivery-cancel').click();
    await status.waitFor({state: 'hidden'});
    const after = await ledger(page);
    assert.deepEqual(after.delivery, {...active, status: 'cancelled'});
    assert.equal(after.balance, before.balance);
    assert.deepEqual(after.settlements, before.settlements);
    await toggle.click();
    await offer.waitFor();
    assert.ok(await offer.isEnabled(), 'the cancelled order should be available again');
    console.log('PASS desktop: legacy free bike, 7 parts in 5 slots, fresh milk tea, English shop/delivery, 10 unique IDs, IndexedDB accept/cancel');
  } finally {
    await page.context().close();
  }
}

async function checkLandscapeLayout(page, insets, maxArea) {
  const layout = await page.evaluate(() => {
    const groups = ['#topbar', '#minimap-button', '#toolbar', '#touch-move', '#touch-look', '#touch-actions', '#delivery-board'];
    const bounds = selector => document.querySelector(selector).getBoundingClientRect().toJSON();
    const controls = ['#touch-brake', '#touch-wheelie', '#delivery-toggle'].map(selector => {
      const rect = bounds(selector);
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return {selector, rect, reachable: Boolean(hit?.closest(selector))};
    });
    return {
      width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth,
      groups: groups.map(selector => ({selector, rect: bounds(selector)})), controls,
    };
  });
  assert.deepEqual({width: layout.width, height: layout.height}, viewport);
  assert.ok(layout.scrollWidth <= layout.width, 'landscape must not scroll horizontally');
  const groups = layout.groups;
  const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const fits = r => r.width > 0 && r.height > 0 && r.left >= insets.left - 0.5 && r.top >= insets.top - 0.5 &&
    r.right <= layout.width - insets.right + 0.5 && r.bottom <= layout.height - insets.bottom + 0.5;
  for (const [index, {selector, rect}] of groups.entries()) {
    assert.ok(fits(rect), `${selector} outside safe area: ${JSON.stringify(rect)}`);
    for (const other of groups.slice(index + 1)) {
      assert.ok(!overlaps(rect, other.rect), `${selector} overlaps ${other.selector}: ${JSON.stringify([rect, other.rect])}`);
    }
  }
  for (const {selector, rect, reachable} of layout.controls) {
    assert.ok(fits(rect) && rect.width >= 44 && rect.height >= 44 && reachable, `${selector} is clipped, small or obstructed`);
  }
  const area = groups.reduce((sum, {rect}) => sum + rect.width * rect.height, 0);
  const safeArea = (layout.width - insets.left - insets.right) * (layout.height - insets.top - insets.bottom);
  const coverage = area / safeArea;
  assert.ok(coverage <= maxArea, `HUD occupies ${(coverage * 100).toFixed(1)}% of the safe area, limit ${maxArea * 100}%`);
  return (coverage * 100).toFixed(1);
}

async function checkMobile(browser, baseUrl, errors) {
  const page = await openLegacyPlayer(browser, baseUrl, errors, {mobile: true});
  try {
    const insets = {top: 12, right: 36, bottom: 16, left: 36};
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', {insets});
    await page.locator('#shop-button').tap();
    await economyButton(page, 'shop-panel', 'purchase', 'scooter').tap();
    const choose = economyButton(page, 'shop-panel', 'select-vehicle', 'scooter');
    await choose.tap();
    await page.locator('#vehicle-picker [data-sku="scooter"][aria-pressed="true"]').waitFor();
    await page.locator('#shop-panel [data-close]').tap();
    await page.locator('#touch-bike').tap();
    await waitForRide(page, 'scooter');
    await page.locator('#touch-brake').waitFor();
    await page.locator('#touch-wheelie').waitFor();
    const collapsed = await checkLandscapeLayout(page, insets, 0.25);
    await page.locator('#delivery-toggle').tap();
    await page.locator('#delivery-details').waitFor();
    const expanded = await checkLandscapeLayout(page, insets, 0.45);
    console.log(`PASS mobile: 844×390 touch scooter, unobstructed 44px brake/wheelie; safe-area HUD coverage ${collapsed}% collapsed/ ${expanded}% expanded (limits 25%/45%)`);
  } finally {
    await page.context().close();
  }
}

// Standalone runs serve the current working tree. The browser runner uses dist.
process.env.BROWSER_QA_ROOT ||= '.';
await withFishingBrowser(async (browser, baseUrl) => {
  const errors = [];
  const failures = [];
  for (const check of [checkDesktop, checkMobile]) {
    try {
      await check(browser, baseUrl, errors);
    } catch (error) {
      failures.push(error);
    }
  }
  if (errors.length) failures.push(new Error(`Browser errors:\n${errors.join('\n')}`));
  if (failures.length) throw new AggregateError(failures, 'Scooter browser checks failed');
  console.log('PASS: 0 console.error, 0 pageerror');
});
