import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {PRODUCTS} from '../src/economy-catalog.mjs';
import {quoteCatch} from '../src/fish-market.mjs';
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
  await page.locator('#character-confirm').click();
  return page;
}

export async function reachFishingBank(page, offset = 0) {
  const pose = await page.evaluate(async offset => {
    const {world, setTestTime} = window.__game;
    const spot = world.getStreetLifeSpots().find(item => item.id === 'dufu-fishing');
    setTestTime(13);
    for (const dx of [1.5, 0.5, 2.5, 0]) {
      const pose = {x: spot.x + dx, z: spot.z + offset, yaw: spot.yaw};
      if (await world.restore(pose) && world.getStreetPlayState().candidate?.id === spot.id) return pose;
    }
    return null;
  }, offset);
  assert.ok(pose, 'could not reach Dufu fishing bank');
  await page.waitForFunction(() => !window.__game.world.getState().loading);
  return pose;
}

export const riverState = page => page.evaluate(() => window.__game.world.getStreetPlayState().river);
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

export async function resolveBasketFish(page, fish, action) {
  await page.locator('#inventory-button').click();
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

async function runFishingSuite(browser, baseUrl) {
  const errors = [];
  const page = await openFishingPage(browser, baseUrl, errors);
  await reachFishingBank(page);
  await page.evaluate(() => window.__game.setManualSimulation(true));
  const empty = await ledger(page);
  assert.equal(empty.balance, 0);
  assert.deepEqual(empty.fishBasket, {});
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
    assert.equal((await advanceFishing(page, 4)).river.escapeReason, 'line-break');
  } finally { await page.keyboard.up('e'); }

  await castFishing(page);
  await waitForBite(page);
  await hookFishing(page);
  assert.equal((await advanceFishing(page, 4)).river.escapeReason, 'hook-slip');
  const kept = await basketFish(page, {fishOnly: true});
  const beforeReload = await ledger(page);
  assert.equal(beforeReload.balance, 0);
  assert.equal(beforeReload.fishReceipts[kept.id].rodSku, 'basic-rod');
  assert.equal(beforeReload.fishReceipts[kept.id].baitSku, 'plain-bait');
  await page.reload();
  await page.locator('#start-button').click({timeout: 120_000});
  assert.deepEqual(await ledger(page), beforeReload);
  await reachFishingBank(page);
  await page.evaluate(() => window.__game.setManualSimulation(true));
  await resolveBasketFish(page, kept, 'release-catch');
  assert.equal((await ledger(page)).fishReceipts[kept.id].status, 'released');
  await rejectResolvedActions(page, kept.id, ['catch_not_in_basket', 'catch_already_resolved']);
  console.log('PASS: zero-coin free fishing, short and charged casts, all three escapes, landing and basket reload/release');

  const rod = 'elastic-rod', bait = 'quick-bait';
  const cost = PRODUCTS[rod].price + PRODUCTS[bait].price;
  for (let attempt = 0; (await ledger(page)).balance < cost && attempt < 30; attempt++) {
    const fish = await basketFish(page);
    const before = await ledger(page);
    await resolveBasketFish(page, fish, 'sell-catch');
    const after = await ledger(page);
    assert.equal(after.balance - before.balance, quoteCatch(fish.saved));
    assert.equal(after.fishReceipts[fish.id].status, 'sold');
    await rejectResolvedActions(page, fish.id, ['duplicate_settlement', 'catch_already_resolved']);
  }
  const earned = (await ledger(page)).balance;
  assert.ok(earned >= cost, 'fish sales did not cover the rod and bait');
  await page.locator('#shop-button').click();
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
  const cast = await castFishing(page);
  const next = await ledger(page);
  assert.deepEqual(next.fishReceipts[cast.castId], {
    castId: cast.castId, catchId: cast.castId, rodSku: rod, baitSku: bait, status: 'cast',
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
