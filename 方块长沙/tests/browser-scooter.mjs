import assert from 'node:assert/strict';
import {DELIVERY_ROUTES} from '../src/delivery-routes.mjs';
import {PRODUCTS} from '../src/economy-catalog.mjs';
import {economyButton, ledger, openStreetShop, reachStreetShop, withFishingBrowser} from './browser-fishing.mjs';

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
  // Desktop uses a natural zero-balance legacy save (balance: 0);
  // Mobile uses a pre-seeded high-balance dealership test save (120% of scooter price)
  // to exercise dealership purchase, vehicle selection, and mobile riding/HUD layout.
  }, {pickup: pickupRoute.pickup, balance: mobile ? Math.ceil(PRODUCTS.scooter.price * 1.2) : 0});
  await page.unroute(fixtureUrl);
  await page.goto(new URL('?debug=1', baseUrl).href);
  await page.locator('#welcome[data-boot-state="ready"]').waitFor({timeout: 120_000});
  await page.locator('#start-button').click();
  const editorVisible = await page.locator('#character-editor').isVisible().catch(() => false);
  if (editorVisible) {
    await page.locator('#character-next').click();
    await page.locator('#character-nickname').fill('骑手');
    await page.locator('#character-confirm').click();
  }
  await page.locator('#topbar').waitFor();
  await page.locator('#phone-toggle').waitFor();
  await page.waitForFunction(() => !window.__game.world.getState().loading);
  await page.evaluate(() => window.__game.setTestTime(13));
  return page;
}

async function openPhoneApp(page, appId, {tap = false} = {}) {
  const trigger = loc => (tap ? loc.tap() : loc.click());
  const shell = page.locator('#smartphone-shell');
  if (!await shell.isVisible()) await trigger(page.locator('#phone-toggle'));
  await shell.waitFor();
  await trigger(shell.locator(`[data-phone-app="${appId}"]`));
}

async function toggleRideViaPhone(page, {tap = false} = {}) {
  const trigger = loc => (tap ? loc.tap() : loc.click());
  await openPhoneApp(page, 'shared-ride', {tap});
  const rideBtn = page.locator('#phone-app-content [data-mobility-action="ride"]');
  await rideBtn.waitFor();
  await trigger(rideBtn);
}

async function openDealershipShop(page, venueId = 'taiping-dealership', {tap = false} = {}) {
  const trigger = loc => (tap ? loc.tap() : loc.click());
  const reached = await page.evaluate(async id => {
    const {VENUES} = await import('/src/venue-registry.mjs');
    const venue = VENUES.find(v => v.id === id);
    if (!venue) return null;
    const {world} = window.__game;
    const ok = await world.restore({x: venue.door.x, z: venue.door.z, yaw: venue.door.yaw});
    return ok ? {portalId: venue.portalId} : null;
  }, venueId);
  assert.ok(reached, `could not reach dealership door ${venueId}`);
  await page.waitForFunction(() => !window.__game.world.getState().loading);
  const enterBtn = page.locator('#street-life-actions [data-street-action="venue-enter"]');
  await enterBtn.waitFor();
  await trigger(enterBtn);
  await page.waitForFunction(() => Boolean(window.__game.world.getVenueInteraction?.()?.inside));
  const atCounter = await page.evaluate(() => {
    const {world} = window.__game;
    for (let step = 0; step < 240; step++) {
      const vi = world.getVenueInteraction?.();
      if (vi?.station) return true;
      const target = vi?.venue?.stations?.[0]?.position;
      const pos = vi?.position;
      if (!target || !pos) break;
      const dx = target.x - pos.x, dz = target.z - pos.z;
      const command = {
        forward: dz < -0.1 ? 1 : dz > 0.1 ? -1 : 0,
        right: dx > 0.1 ? 1 : dx < -0.1 ? -1 : 0,
      };
      world.update(0.05, command, false);
    }
    return Boolean(world.getVenueInteraction?.()?.station);
  });
  assert.ok(atCounter, `could not reach sales counter inside ${venueId}`);
  const serviceBtn = page.locator('#street-life-actions [data-street-action="venue-service"]');
  await serviceBtn.waitFor();
  await trigger(serviceBtn);
  await page.locator('#shop-panel').waitFor();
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
    assert.equal((await ledger(page)).balance, 0);
    await page.keyboard.press('r');
    assert.equal(await page.evaluate(() => window.__game.world.getState().mobility.mode), 'walk');

    await reachStreetShop(page, 'wuyi-tea');
    await openStreetShop(page, 'milk-tea');
    const bike = page.locator('#vehicle-picker article[data-sku="bike"]');
    assert.equal(await bike.locator('.economy-price').count(), 0);
    assert.equal(await bike.getByRole('button').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#vehicle-picker article[data-sku="scooter"] h3').innerText(), PRODUCTS.scooter.name);
    const parts = page.locator('#vehicle-preview article');
    assert.equal(await parts.count(), 9);
    assert.equal(new Set(await parts.evaluateAll(cards => cards.map(card => card.dataset.sku))).size, 9);
    assert.deepEqual((await parts.locator('.economy-badge').allTextContents()).sort(),
      ['车漆', '车漆', '喇叭', '车尾', '车尾', '车头', '挡风', '轮胎', '后悬挂'].sort());
    const shop = page.locator('#shop-panel');
    assert.match(await shop.innerText(), /鲜奶茶/);
    assert.doesNotMatch(await shop.innerText(), /热奶茶/);
    for (const id of frozenIds) assert.equal(await page.locator(`#${id}`).count(), 1, id);
    await shop.locator('[data-close]').click();

    await openPhoneApp(page, 'settings');
    await page.locator('#phone-app-content button').first().click();
    await page.locator('#language-setting').selectOption('en');
    assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    await page.locator('#settings-panel [data-close]').click();
    await openStreetShop(page, 'milk-tea');
    assert.match(await shop.innerText(), /Electric scooter/);
    assert.match(await shop.innerText(), /Fresh Milk Tea/);
    await assertNoHan(page, '#shop-panel');
    await shop.locator('[data-close]').click();

    await page.evaluate(async pickup => {
      await window.__game.world.restore({x: pickup.x, y: pickup.y, z: pickup.z, yaw: 0});
    }, pickupRoute.pickup);
    await page.waitForFunction(() => !window.__game.world.getState().loading);

    await openPhoneApp(page, 'delivery');
    const toggle = page.locator('#delivery-toggle');
    if (!await page.locator('#delivery-details').isVisible()) await toggle.click();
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
    if (!await page.locator('#delivery-details').isVisible()) await toggle.click();
    await assertNoHan(page, '#delivery-board');
    await page.locator('#delivery-cancel').click();
    await status.waitFor({state: 'hidden'});
    const after = await ledger(page);
    assert.deepEqual(after.delivery, {...active, status: 'cancelled'});
    assert.equal(after.balance, before.balance);
    assert.deepEqual(after.settlements, before.settlements);
    if (!await page.locator('#delivery-details').isVisible()) await toggle.click();
    await offer.waitFor();
    assert.ok(await offer.isEnabled(), 'the cancelled order should be available again');
    await checkPhoneHudAvoidance(page, {label: 'desktop 1100x740', shortLandscape: false, tap: false});
    console.log('PASS desktop: legacy free bike, 9 parts in 7 slots, fresh milk tea, English shop/delivery, 10 unique IDs, IndexedDB accept/cancel');
  } finally {
    await page.context().close();
  }
}

function intersectionArea(a, b) {
  const width = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
  const height = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  return width * height;
}

async function checkPhoneHudAvoidance(page, {
  label,
  viewportSize = null,
  insets = {top: 0, right: 0, bottom: 0, left: 0},
  cdp = null,
  shortLandscape = false,
  tap = false,
} = {}) {
  const trigger = loc => (tap ? loc.tap() : loc.click());
  if (viewportSize) await page.setViewportSize(viewportSize);
  if (cdp) await cdp.send('Emulation.setSafeAreaInsetsOverride', {insets});
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

  const shell = page.locator('#smartphone-shell');
  if (!await shell.isVisible()) await trigger(page.locator('#phone-toggle'));
  await shell.waitFor();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

  const metrics = await page.evaluate(() => {
    const rectOf = selector => document.querySelector(selector)?.getBoundingClientRect().toJSON() ?? null;
    const balance = rectOf('#hud-balance');
    const sound = rectOf('#hud-sound-button');
    const phone = rectOf('#smartphone-shell');
    const homeButton = rectOf('#phone-home-button');
    const homeHit = homeButton
      ? document.elementFromPoint(homeButton.x + homeButton.width / 2, homeButton.y + homeButton.height / 2)
      : null;
    const appView = document.getElementById('phone-app-view');
    const homeView = document.getElementById('phone-home');
    const scroller = appView && !appView.hidden ? appView : homeView;
    const overflowY = scroller ? getComputedStyle(scroller).overflowY : '';
    let scrolled = false;
    if (scroller && scroller.scrollHeight > scroller.clientHeight + 1) {
      const prev = scroller.scrollTop;
      scroller.scrollTop = Math.min(24, scroller.scrollHeight - scroller.clientHeight);
      scrolled = scroller.scrollTop > prev;
      scroller.scrollTop = prev;
    }
    return {
      width: innerWidth,
      height: innerHeight,
      balance,
      sound,
      phone,
      homeButton,
      homeReachable: Boolean(homeHit?.closest('#phone-home-button')),
      scroller: scroller ? {
        id: scroller.id,
        overflowY,
        clientHeight: scroller.clientHeight,
        scrollHeight: scroller.scrollHeight,
        scrollable: scroller.scrollHeight > scroller.clientHeight + 1,
        scrolled,
      } : null,
    };
  });

  assert.ok(metrics.balance && metrics.sound && metrics.phone, `${label}: missing HUD or smartphone-shell rect`);
  assert.equal(
    intersectionArea(metrics.balance, metrics.phone),
    0,
    `${label}: #hud-balance overlaps #smartphone-shell (${JSON.stringify([metrics.balance, metrics.phone])})`,
  );
  assert.equal(
    intersectionArea(metrics.sound, metrics.phone),
    0,
    `${label}: #hud-sound-button overlaps #smartphone-shell (${JSON.stringify([metrics.sound, metrics.phone])})`,
  );
  if (shortLandscape) {
    assert.ok(
      metrics.phone.top >= 90 - 0.5 && metrics.phone.top >= 90 + insets.top - 0.5,
      `${label}: short-landscape phone top ${metrics.phone.top} must be >= ${90 + insets.top}`,
    );
  }
  assert.ok(
    metrics.phone.bottom <= metrics.height - insets.bottom + 0.5,
    `${label}: phone bottom ${metrics.phone.bottom} exceeds safe bottom ${metrics.height - insets.bottom}`,
  );
  assert.ok(metrics.homeReachable, `${label}: #phone-home-button must be reachable`);
  assert.ok(
    metrics.scroller && (metrics.scroller.overflowY === 'auto' || metrics.scroller.overflowY === 'scroll') && metrics.scroller.clientHeight > 0,
    `${label}: phone content container must remain scrollable (${JSON.stringify(metrics.scroller)})`,
  );
  if (metrics.scroller.scrollable) {
    assert.ok(metrics.scroller.scrolled, `${label}: phone content container failed to scroll`);
  }

  for (let step = 0; step < 2 && await shell.isVisible(); step++) {
    await trigger(page.locator('#phone-home-button'));
  }
  await shell.waitFor({state: 'hidden'});

  const soundHit = await page.evaluate(() => {
    const rect = document.getElementById('hud-sound-button')?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return {reachable: false, rect: null};
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return {reachable: Boolean(hit?.closest('#hud-sound-button')), hitId: hit?.id ?? hit?.tagName ?? null};
  });
  assert.ok(soundHit.reachable, `${label}: #hud-sound-button center hit ${soundHit.hitId} instead of sound button`);

  const soundButton = page.locator('#hud-sound-button');
  const beforeChecked = await soundButton.getAttribute('aria-checked');
  await trigger(soundButton);
  await page.waitForFunction(
    prev => document.getElementById('hud-sound-button')?.getAttribute('aria-checked') !== prev,
    beforeChecked,
  );
  const afterChecked = await soundButton.getAttribute('aria-checked');
  assert.notEqual(afterChecked, beforeChecked, `${label}: clicking #hud-sound-button must toggle aria-checked`);
  await trigger(soundButton);
  await page.waitForFunction(
    expected => document.getElementById('hud-sound-button')?.getAttribute('aria-checked') === expected,
    beforeChecked,
  );
}

async function checkLandscapeLayout(page, insets, maxArea, {phoneOpen = false} = {}) {
  const layout = await page.evaluate(phoneOpen => {
    const groups = phoneOpen
      ? ['#topbar', '#hud-balance', '#hud-sound-button', '#smartphone-shell']
      : ['#topbar', '#hud-balance', '#hud-sound-button', '#phone-toggle', '#touch-move', '#touch-actions'];
    const bounds = selector => document.querySelector(selector).getBoundingClientRect().toJSON();
    const controlSelectors = phoneOpen ? ['#delivery-toggle'] : ['#touch-brake', '#touch-wheelie', '#phone-toggle'];
    const controls = controlSelectors.map(selector => {
      const rect = bounds(selector);
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return {selector, rect, reachable: Boolean(hit?.closest(selector))};
    });
    return {
      width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth,
      groups: groups.map(selector => ({selector, rect: bounds(selector)})), controls,
    };
  }, phoneOpen);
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
    await openDealershipShop(page, 'taiping-dealership', {tap: true});
    await economyButton(page, 'shop-panel', 'purchase', 'scooter').tap();
    await page.waitForFunction(async () => {
      const {openEconomyStore} = await import('/src/economy-store.mjs');
      const store = openEconomyStore();
      try {
        const res = await store.snapshot();
        return res.ok && (res.snapshot.inventory?.scooter ?? 0) >= 1;
      } finally { store.close(); }
    });
    const choose = economyButton(page, 'shop-panel', 'select-vehicle', 'scooter');
    await choose.tap();
    await page.locator('#vehicle-picker [data-sku="scooter"][aria-pressed="true"]').waitFor();
    await page.locator('#shop-panel [data-close]').tap();
    const atExit = await page.evaluate(() => {
      const {world} = window.__game;
      for (let step = 0; step < 240; step++) {
        const vi = world.getVenueInteraction?.();
        if (!vi?.inside || vi.atExit) return true;
        const target = vi.venue?.interior?.entrance;
        const pos = vi.position;
        if (!target || !pos) break;
        const dx = target.x - pos.x, dz = target.z - pos.z;
        world.update(0.05, {
          forward: dz < -0.1 ? 1 : dz > 0.1 ? -1 : 0,
          right: dx > 0.1 ? 1 : dx < -0.1 ? -1 : 0,
        }, false);
      }
      return Boolean(window.__game.world.getVenueInteraction?.()?.atExit);
    });
    assert.ok(atExit, 'could not return to taiping-dealership exit');
    await page.evaluate(() => window.__game.world.exitVenue());
    await page.waitForFunction(() => !window.__game.world.getVenueInteraction?.()?.inside);
    await openPhoneApp(page, 'shared-ride', {tap: true});
    const pickupBtn = page.locator('#phone-app-content [data-mobility-action="dealer-pickup"]');
    const rideBtn = page.locator('#phone-app-content [data-mobility-action="ride"]');
    if (await pickupBtn.isVisible() && await pickupBtn.isEnabled()) {
      await pickupBtn.tap();
    } else {
      await rideBtn.tap();
    }
    await waitForRide(page, 'scooter');
    await page.locator('#touch-brake').waitFor();
    await page.locator('#touch-wheelie').waitFor();
    const collapsed = await checkLandscapeLayout(page, insets, 0.25);
    await openPhoneApp(page, 'delivery', {tap: true});
    if (!await page.locator('#delivery-details').isVisible()) await page.locator('#delivery-toggle').tap();
    await page.locator('#delivery-details').waitFor();
    const expanded = await checkLandscapeLayout(page, insets, 0.45, {phoneOpen: true});
    const zeroInsets = {top: 0, right: 0, bottom: 0, left: 0};
    await checkPhoneHudAvoidance(page, {label: 'mobile 844x390 insets', insets, cdp, shortLandscape: true, tap: true});
    await checkPhoneHudAvoidance(page, {label: 'mobile 844x390 zero-insets', viewportSize: {width: 844, height: 390}, insets: zeroInsets, cdp, shortLandscape: true, tap: true});
    await checkPhoneHudAvoidance(page, {label: 'mobile 667x320 short-landscape', viewportSize: {width: 667, height: 320}, insets: zeroInsets, cdp, shortLandscape: true, tap: true});
    await checkPhoneHudAvoidance(page, {label: 'mobile 844x479 breakpoint-in', viewportSize: {width: 844, height: 479}, insets: zeroInsets, cdp, shortLandscape: true, tap: true});
    await checkPhoneHudAvoidance(page, {label: 'mobile 844x480 breakpoint-out', viewportSize: {width: 844, height: 480}, insets: zeroInsets, cdp, shortLandscape: false, tap: true});
    await checkPhoneHudAvoidance(page, {label: 'mobile 390x844 portrait', viewportSize: {width: 390, height: 844}, insets: zeroInsets, cdp, shortLandscape: false, tap: true});
    console.log(`PASS mobile: 844×390 touch scooter, unobstructed 44px brake/wheelie/phone, HUD avoidance across 844×390/667×320/844×479/844×480/390×844; safe-area HUD coverage ${collapsed}% collapsed/ ${expanded}% expanded (limits 25%/45%)`);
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
