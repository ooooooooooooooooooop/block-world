import {waitForLocalGround} from './helpers/play-controls.mjs';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {ACTIVITIES, PRODUCTS, quoteProduct} from '../src/economy-catalog.mjs';
import {quoteFishSale} from '../src/fish-market.mjs';
import streetLife from '../data/street-life.json' with {type: 'json'};
import {resolveChromiumPath, resolvePlaywrightPath} from '../scripts/run-browser-tests.mjs';

export async function withFishingBrowser(run, {native = process.env.BROWSER_QA_NATIVE_GPU === '1'} = {}) {
  const {chromium} = createRequire(import.meta.url)(resolvePlaywrightPath() || 'playwright');
  const server = spawn(process.execPath, ['scripts/serve.mjs', process.env.BROWSER_QA_ROOT || 'dist'], {
    env: {...process.env, PORT: '0'}, stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true,
  });
  const exit = once(server, 'exit');
  let browser;
  try {
    const [line] = await Promise.race([once(server.stdout, 'data'), exit.then(() => {
      throw new Error('game server exited before listening');
    })]);
    const gpu = native
      ? ['--use-gl=angle', '--use-angle=d3d11', '--disable-software-rasterizer']
      : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
    browser = await chromium.launch({executablePath: resolveChromiumPath() || undefined,
      args: [...gpu, '--enable-webgl', '--ignore-gpu-blocklist']});
    await run(browser, JSON.parse(line.toString()).local);
  } finally {
    await browser?.close();
    server.kill();
    await exit;
  }
}

export async function openFishingPage(browser, baseUrl, errors, viewport = {width: 1100, height: 740}) {
  const page = await browser.newPage({viewport, serviceWorkers: 'block'});
  page.setDefaultTimeout(45_000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', entry => {
    if (entry.type() === 'error' || /GL_INVALID|CONTEXT_LOST|WebGL.*(?:error|context lost)/i.test(entry.text())) {
      errors.push(entry.text());
    }
  });
  await page.addInitScript(() => localStorage.setItem('block-changsha-quality', 'low'));
  await page.goto(new URL('?debug=1', baseUrl).href);
  await page.locator('#welcome[data-boot-state="ready"]').waitFor({timeout: 120_000});
  await page.locator('#start-button').click();
  await page.locator('#character-editor').waitFor();
  await page.locator('#character-next').click();
  await page.locator('#character-nickname').fill('湘江钓客');
  await page.locator('#character-confirm').click();
  await page.locator('#topbar').waitFor();
  return page;
}

export async function reachFishingBank(page, offset = 0) {
  const spot = streetLife.spots.find(item => item.id === 'dufu-fishing');
  assert.ok(spot, 'dufu-fishing missing from street-life.json');
  const pose = await page.evaluate(async ({spot, offset}) => {
    const {world, setTestTime} = window.__game;
    setTestTime(13);
    for (const dx of [1.5, 0.5, 2.5, 0]) {
      const pose = {x: spot.x + dx, z: spot.z + offset, yaw: spot.yaw};
      if (await world.restore(pose) && world.getStreetPlayState().candidate?.id === spot.id) return pose;
    }
    return null;
  }, {spot, offset});
  assert.ok(pose, 'could not reach Dufu fishing bank');
  await waitForLocalGround(page, 90_000);
  await page.locator('#street-life-actions [data-spot-id="dufu-fishing"][aria-keyshortcuts="E"]').waitFor();
  await page.locator('#world').focus();
  return pose;
}

export const riverState = page => page.evaluate(() => window.__game.world.getStreetPlayState().river);
const pricing = page => page.evaluate(() => {
  const {hour, weather} = window.__game.world.getClockState({roaming: true});
  return {hour, weather};
});
export const fishingPhase = (page, phase) => page.waitForFunction(
  phase => window.__game.world.getStreetPlayState().river?.phase === phase, phase);
export const streetButton = (page, action) => page.locator(
  '#street-life-actions [data-street-action="' + action + '"]');
export const economyButton = (page, panel, action, sku) => page.locator(
  '#' + panel + ' [data-economy-action="' + action + '"][data-sku="' + sku + '"]');

export const graphicsStatus = page => page.locator('#world').evaluate(canvas => {
  const gl = canvas.getContext('webgl2');
  return {error: gl.getError(), lost: gl.isContextLost()};
});

export const ledger = page => page.evaluate(async () => {
  const {openEconomyStore} = await import('/src/economy-store.mjs');
  const store = openEconomyStore();
  try {
    const result = await store.snapshot();
    if (!result.ok) throw new Error(result.code);
    return result.snapshot;
  } finally { store.close(); }
});

// Inputs go through the page's real keyboard handlers. The test clock advances
// the same world updates as the animation loop to avoid hardware timing races.
export async function advanceFishing(page, seconds, stopAt = []) {
  return page.evaluate(({seconds, stopAt}) => {
    const {world} = window.__game;
    const river = () => world.getStreetPlayState().river;
    let elapsed = 0;
    for (; elapsed < seconds - 1e-9; ) {
      if (stopAt.includes(river().phase)) break;
      const dt = Math.min(.05, seconds - elapsed);
      world.update(dt, {}, false);
      elapsed += dt;
    }
    return {river: river(), elapsed};
  }, {seconds, stopAt});
}

export async function castFishing(page, hold = 0) {
  await page.keyboard.down('e');
  try {
    await fishingPhase(page, 'charging');
    if (hold) await advanceFishing(page, hold);
  } catch (err) {
    const diag = await page.evaluate(() => ({
      activeTag: document.activeElement?.tagName,
      activeId: document.activeElement?.id,
      hasFocus: document.hasFocus(),
      hidden: document.hidden,
      panel: document.body.dataset.panel,
      playMode: document.body.dataset.playMode,
      actionsHtml: document.querySelector('#street-life-actions')?.innerHTML ?? '',
      street: window.__game.world.getStreetPlayState(),
      loading: window.__game.world.getState().loading,
    }));
    throw new Error(`castFishing failed (${err.message}); diag=${JSON.stringify(diag)}`);
  } finally { await page.keyboard.up('e'); }
  await fishingPhase(page, 'casting');
  return riverState(page);
}

export async function waitForBite(page) {
  const result = await advanceFishing(page, 12, ['biting']);
  assert.equal(result.river.phase, 'biting');
  return result;
}

export async function hookFishing(page) {
  await page.keyboard.press('e');
  await fishingPhase(page, 'fighting');
}

export async function landFishing(page) {
  let reeling = false;
  try {
    for (let pulse = 0; pulse < 260; pulse++) {
      const river = await riverState(page);
      if (river.phase === 'caught') return river.catch;
      assert.equal(river.phase, 'fighting', JSON.stringify(river));
      if (!reeling && river.rod.tension <= .45) {
        await page.keyboard.down('e');
        reeling = true;
      } else if (reeling && river.rod.tension >= .55) {
        await page.keyboard.up('e');
        reeling = false;
      }
      await page.evaluate(reeling => {
        const {world} = window.__game;
        for (let step = 0; step < 40; step++) {
          const next = world.getStreetPlayState().river;
          if (next.phase !== 'fighting' ||
              (reeling ? next.rod.tension >= .55 : next.rod.tension <= .45)) break;
          world.update(.05, {}, false);
        }
      }, reeling);
    }
    assert.fail('fish did not land within the input replay budget');
  } finally {
    if (reeling) await page.keyboard.up('e');
  }
}

export async function basketFish(page, {fishOnly = false} = {}) {
  for (let attempt = 0; attempt < 8; attempt++) {
    await castFishing(page);
    await waitForBite(page);
    await hookFishing(page);
    const caught = await landFishing(page);
    if (caught.kind === 'souvenir' || (fishOnly && caught.kind !== 'fish')) {
      await streetButton(page, 'release').click();
      await fishingPhase(page, 'idle');
      continue;
    }
    await streetButton(page, 'keep').click();
    await fishingPhase(page, 'idle');
    const saved = (await ledger(page)).fishBasket[caught.catchId];
    assert.equal(saved?.speciesId, caught.id);
    assert.equal(saved.weightG, caught.weightG);
    assert.equal(saved.lengthCm, caught.lengthCm);
    return {id: caught.catchId, saved};
  }
  assert.fail('eight consecutive casts produced no eligible catch');
}

export async function reachStreetShop(page, spotId = 'wuyi-tea') {
  const spot = streetLife.spots.find(item => item.id === spotId);
  assert.ok(spot, `${spotId} missing from street-life.json`);
  const pose = await page.evaluate(async ({spot, spotId}) => {
    const {world} = window.__game;
    const offsets = [];
    for (const r of [1.6, 2.0, 2.4, 2.75]) {
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        offsets.push([Math.cos(a) * r, Math.sin(a) * r]);
      }
    }
    for (const [dx, dz] of offsets) {
      const pose = {x: spot.x + dx, z: spot.z + dz, yaw: spot.yaw ?? 0};
      if (await world.restore(pose)) {
        const st = world.getTravelState?.() ?? world.getState();
        const near = world.findNearbyStreetLife?.(st.x, st.z, 3) ?? [];
        if (near.some(item => item.id === spotId && Math.abs(item.y - st.y) < 1.2)) return pose;
      }
    }
    return null;
  }, {spot, spotId});
  assert.ok(pose, `could not reach street shop ${spotId}`);
  return pose;
}

export async function openStreetShop(page, value = 'milk-tea') {
  const btn = page.locator(`#street-life-actions [data-street-action="food-counter"][data-value="${value}"]`);
  await btn.waitFor();
  await btn.click();
  await page.locator('#shop-panel').waitFor();
}

export async function resolveBasketFish(page, fish, action) {
  await page.locator('#phone-toggle').click();
  await page.locator('#smartphone-shell [data-phone-app="bag"]').click();
  const card = page.locator('#inventory-panel article[data-catch-id="' + fish.id + '"]');
  await card.locator('[data-economy-action="' + action + '"]').click();
  await card.waitFor({state: 'detached'});
  await page.locator('#inventory-panel [data-close]').click();
}

async function rejectResolvedActions(page, fishId, expected) {
  const before = await ledger(page);
  const codes = await page.evaluate(async catchId => {
    const {openEconomyStore} = await import('/src/economy-store.mjs');
    const store = openEconomyStore();
    try {
      return [(await store.sellCatch({catchId})).code, (await store.releaseCatch({catchId})).code];
    } finally { store.close(); }
  }, fishId);
  assert.deepEqual(codes, expected);
  assert.deepEqual(await ledger(page), before);
}

async function placeAtTaipingStall(page) {
  const stall = streetLife.spots.find(spot => spot.id === 'taiping-tofu');
  assert.ok(stall, 'taiping-tofu missing from street-life.json');
  const pose = await page.evaluate(async stall => {
    const {world} = window.__game;
    for (const offset of [1.6, 2.1, 2.6, -1.6]) {
      const candidate = {x: stall.x + offset, z: stall.z, yaw: Math.PI};
      if (await world.restore(candidate) && world.getStreetPlayState().candidate?.id === stall.id) return candidate;
    }
    return null;
  }, stall);
  assert.ok(pose, 'could not reach the Taiping tofu stall');
  return pose;
}

async function earnStallOrder(page) {
  const streetAction = (name, value) =>
    page.locator('[data-street-action="' + name + '"]' + (value ? '[data-value="' + value + '"]' : ''));
  const before = (await ledger(page)).balance;
  await streetAction('order-start').click();
  const {order} = await page.evaluate(() => window.__game.world.getStreetPlayState());
  assert.equal(order.phase, 'cooking');
  if (order.order.requiredNoodleStyle) await streetAction('order-noodles', order.order.requiredNoodleStyle).click();
  for (const item of order.order.requiredSelections) await streetAction('order-select', item).click();
  await page.evaluate(seconds => {
    const {world} = window.__game;
    for (let elapsed = 0; elapsed < seconds; elapsed += .05) world.update(Math.min(.05, seconds - elapsed), {}, false);
  }, order.order.cookDuration * order.order.targetHeat.ideal);
  await streetAction('order-plate').click();
  await streetAction('order-deliver').click();
  const expected = before + ACTIVITIES['street-stall-order'].rewards.excellent;
  await page.waitForFunction(v =>
    Number(document.querySelector('#wallet-balance').textContent.replace(/,/g, '')) === v, expected, {timeout: 15_000});
  return expected;
}

async function runFishingSuite(browser, baseUrl) {
  const errors = [];
  const page = await openFishingPage(browser, baseUrl, errors);
  await reachFishingBank(page);
  await page.evaluate(() => window.__game.setManualSimulation(true));
  const empty = await ledger(page);
  assert.equal(empty.balance, 0);
  assert.deepEqual(empty.fishBasket, {});

  // 1:1 paid gear redline (requirePaidGear: true): zero-gear cast must be blocked on release with shop prompt.
  await page.keyboard.down('e');
  try {
    await fishingPhase(page, 'charging');
  } finally {
    await page.keyboard.up('e');
  }
  await page.locator('#shop-panel #fishing-gear-section').waitFor({timeout: 10_000});
  await page.locator('#shop-panel [data-close]').click();
  assert.notEqual((await riverState(page)).phase, 'casting');
  assert.equal((await ledger(page)).balance, 0);

  const {starterBalance, starterRod, starterBait} = await earnAndEquipStarterGear(page);
  await checkEquippedCasts(page, starterBalance, starterRod, starterBait, errors);
}

export async function earnAndEquipStarterGear(page) {
  // Earn coins naturally at taiping-tofu, then purchase and equip starter paid rod + bait pack.
  const initialBalance = (await ledger(page)).balance;
  const starterRod = 'bamboo-rod', starterBait = 'plain-bait-pack';
  const starterCost = PRODUCTS[starterRod].price + PRODUCTS[starterBait].price;
  const orderReward = ACTIVITIES['street-stall-order'].rewards.excellent;
  const ordersNeeded = Math.ceil(starterCost / orderReward);
  await page.evaluate(() => window.__game.setManualSimulation(false));
  await placeAtTaipingStall(page);
  await page.evaluate(() => window.__game.setManualSimulation(true));
  for (let i = 0; i < ordersNeeded; i++) await earnStallOrder(page);
  await page.locator('#phone-toggle').click();
  await page.locator('#smartphone-shell [data-phone-app="garage"]').click();
  for (const sku of [starterRod, starterBait]) {
    await economyButton(page, 'shop-panel', 'purchase', sku).click();
    await page.locator('#shop-panel [data-economy-action^="select-"][data-sku="' + sku + '"]').waitFor();
  }
  const purchased = await ledger(page);
  const starterPricing = await pricing(page);
  assert.equal(purchased.balance, initialBalance + ordersNeeded * orderReward
    - quoteProduct(starterRod, starterPricing) - quoteProduct(starterBait, starterPricing));
  const chooseRod = economyButton(page, 'shop-panel', 'select-rod', starterRod);
  await chooseRod.click();
  const uiLanguage = await page.locator('html').getAttribute('lang');
  await chooseRod.filter({hasText: uiLanguage?.startsWith('en') ? 'Choose bait' : '待配饵'}).waitFor();
  assert.deepEqual(await ledger(page), purchased);
  await economyButton(page, 'shop-panel', 'select-bait', starterBait).click();
  for (const sku of [starterRod, starterBait]) {
    await page.locator('#shop-panel article.is-equipped[data-sku="' + sku + '"]').waitFor();
  }
  await page.locator('#shop-panel [data-close]').click();
  const starterBalance = purchased.balance;
  const equipped = await ledger(page);
  assert.deepEqual(equipped.inventory, purchased.inventory);
  assert.equal(Object.keys(equipped.operations).length, Object.keys(purchased.operations).length + 1);
  assert.equal(equipped.balance, starterBalance);
  assert.deepEqual(equipped.fishingLoadout, {rodSku: starterRod, baitSku: starterBait});
  assert.equal(equipped.inventory[starterRod], 1);
  assert.equal(equipped.inventory[starterBait], PRODUCTS[starterBait].unitsPerPurchase);

  await page.evaluate(() => window.__game.setManualSimulation(false));
  return {starterBalance, starterRod, starterBait};
}

async function checkEquippedCasts(page, starterBalance, starterRod, starterBait, errors) {
  await reachFishingBank(page);
  await page.evaluate(() => window.__game.setManualSimulation(true));
  const short = await castFishing(page);
  assert.equal(short.rod.charge, 0);
  assert.equal(short.rod.lineLengthM, 8);
  await waitForBite(page);
  assert.equal((await advanceFishing(page, 1.5)).river.escapeReason, 'missed-bite');

  const long = await castFishing(page, 1.3);
  assert.equal(long.rod.charge, 1);
  assert.equal(long.rod.lineLengthM, 16);
  await waitForBite(page);
  await hookFishing(page);
  await page.keyboard.down('e');
  try {
    assert.ok(['line-snap', 'line-break'].includes((await advanceFishing(page, 4)).river.escapeReason));
  } finally { await page.keyboard.up('e'); }

  await castFishing(page);
  await waitForBite(page);
  await hookFishing(page);
  assert.equal((await advanceFishing(page, 4)).river.escapeReason, 'hook-slip');
  const kept = await basketFish(page, {fishOnly: true});
  const beforeReload = await ledger(page);
  assert.equal(beforeReload.balance, starterBalance);
  assert.equal(beforeReload.fishReceipts[kept.id].rodSku, starterRod);
  assert.equal(beforeReload.fishReceipts[kept.id].baitSku, starterBait);
  await page.reload();
  await page.locator('#welcome[data-boot-state="ready"]').waitFor({timeout: 120_000});
  await page.locator('#start-button').click();
  await page.locator('#topbar').waitFor();
  assert.deepEqual(await ledger(page), beforeReload);
  await reachFishingBank(page);
  await page.evaluate(() => window.__game.setManualSimulation(true));
  await resolveBasketFish(page, kept, 'release-catch');
  assert.equal((await ledger(page)).fishReceipts[kept.id].status, 'released');
  await rejectResolvedActions(page, kept.id, ['catch_not_in_basket', 'catch_already_resolved']);
  console.log('PASS: zero-gear block prompt, paid starter rod/bait purchase, short and charged casts, all three escapes, landing and basket reload/release');

  const rod = 'elastic-rod', bait = 'quick-bait';
  const context = await pricing(page);
  const cost = quoteProduct(rod, context) + quoteProduct(bait, context);
  for (let attempt = 0; (await ledger(page)).balance < cost && attempt < 30; attempt++) {
    const fish = await basketFish(page, {fishOnly: true});
    const before = await ledger(page);
    await resolveBasketFish(page, fish, 'sell-catch');
    const after = await ledger(page);
    assert.equal(after.balance - before.balance,
      quoteFishSale(fish.saved, await pricing(page), {ruleVersion: after.fishReceipts[fish.id].ruleVersion}));
    assert.equal(after.fishReceipts[fish.id].status, 'sold');
    await rejectResolvedActions(page, fish.id, ['duplicate_settlement', 'catch_already_resolved']);
  }
  const earned = (await ledger(page)).balance;
  assert.ok(earned >= cost, 'fish sales did not cover the rod and bait');
  await page.evaluate(() => window.__game.setManualSimulation(false));
  await reachStreetShop(page, 'wuyi-tea');
  await page.locator('#phone-toggle').click();
  await page.locator('#smartphone-shell [data-phone-app="garage"]').click();
  for (const [sku, action] of [[rod, 'select-rod'], [bait, 'select-bait']]) {
    await economyButton(page, 'shop-panel', 'purchase', sku).click();
    const select = economyButton(page, 'shop-panel', action, sku);
    await select.click();
    await page.waitForFunction(({sku, action}) => document.querySelector(
      '#shop-panel [data-economy-action="' + action + '"][data-sku="' + sku + '"]')
      ?.closest('article').classList.contains('is-equipped'), {sku, action});
  }
  await page.locator('#shop-panel [data-close]').click();
  assert.equal((await ledger(page)).balance, earned - cost);
  await reachFishingBank(page);
  await page.evaluate(() => window.__game.setManualSimulation(true));
  const cast = await castFishing(page);
  const next = await ledger(page);
  assert.deepEqual(next.fishReceipts[cast.castId], {
    castId: cast.castId, catchId: cast.castId, rodSku: rod, baitSku: bait, status: 'cast', ruleVersion: 2,
  });
  assert.equal(next.inventory[rod], 1);
  assert.equal(next.inventory[bait] ?? 0, 0);
  assert.ok((await waitForBite(page)).elapsed <= 8.25, 'paid bait wait exceeded its supported maximum');
  assert.deepEqual(await graphicsStatus(page), {error: 0, lost: false});
  assert.deepEqual(errors, []);
  console.log('PASS: real fish income, atomic sale and replay rejection, paid rod/bait applied and bait consumed on next cast, 0 errors');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await withFishingBrowser(runFishingSuite);
}
