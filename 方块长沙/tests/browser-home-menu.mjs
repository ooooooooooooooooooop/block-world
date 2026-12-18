import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {PROGRESS_KEY} from '../src/i18n.mjs';
import {withFishingBrowser} from './browser-fishing.mjs';

export function trackHomeConsoleAndRequests(page) {
  const errors = [];
  const forbiddenRequests = [];
  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
  page.on('console', entry => {
    const text = entry.text();
    if (entry.type() === 'error' || /GL_INVALID|CONTEXT_LOST|WebGL.*(?:error|context lost)/i.test(text)) {
      errors.push(`console: ${text}`);
    }
  });
  page.on('request', req => {
    const reqUrl = req.url();
    if (/\.webm(?:$|\?)/i.test(reqUrl) || /home-gallery/i.test(reqUrl)) {
      forbiddenRequests.push(reqUrl);
    }
  });
  return {errors, forbiddenRequests};
}

export async function waitForHomeSceneReady(page) {
  await page.locator('#welcome[data-boot-state="ready"]').waitFor({timeout: 120_000});
  await page.locator('#welcome[data-scene-ready="true"]').waitFor({timeout: 120_000});
  await page.waitForFunction(() => {
    const welcome = document.getElementById('welcome');
    if (!welcome || welcome.dataset.sceneReady !== 'true') return false;
    const covers = welcome.querySelectorAll('picture.home-backdrop-still, video#home-backdrop-video, img, [class*="cover"], [data-cover]');
    const elementsFaded = [...covers].every(el => {
      const target = el.tagName === 'IMG' && el.parentElement?.tagName === 'PICTURE' ? el.parentElement : el;
      const cs = getComputedStyle(target);
      return cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0;
    });
    const before = getComputedStyle(welcome, '::before');
    const beforeHasCover = /landscape\.webp|portrait\.webp/i.test(before.backgroundImage || '');
    const beforeFaded = !beforeHasCover || before.content === 'none' || Number(before.opacity) <= 0.05;
    return elementsFaded && beforeFaded;
  }, {timeout: 30_000});
  await page.waitForTimeout(700);
}

export async function inspectHomePage(page) {
  return page.evaluate(() => {
    const welcome = document.getElementById('welcome');
    const world = document.getElementById('world');
    const title = document.getElementById('home-title');
    const subtitle = welcome?.querySelector('.home-subtitle');
    const startBtn = document.getElementById('start-button');
    const accountBtn = document.getElementById('welcome-account');
    const bootStatus = document.getElementById('welcome-boot-status');

    const isVisible = el => {
      if (!el) return false;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };

    const toBox = el => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        id: el.id || el.className || el.tagName.toLowerCase(),
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
        width: r.width,
        height: r.height,
        text: (el.innerText || '').trim(),
      };
    };

    const visibleButtons = [...(welcome?.querySelectorAll('button') || [])]
      .filter(isVisible)
      .map(toBox);

    const layoutTargets = [title, subtitle, bootStatus, ...((welcome?.querySelectorAll('button') || []))]
      .filter((el, idx, arr) => el && arr.indexOf(el) === idx && isVisible(el))
      .map(toBox);

    const overlaps = [];
    for (let i = 0; i < layoutTargets.length; i++) {
      for (let j = i + 1; j < layoutTargets.length; j++) {
        const a = layoutTargets[i];
        const b = layoutTargets[j];
        const ix = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const iy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (ix > 1 && iy > 1) overlaps.push([a.id, b.id]);
      }
    }

    const worldStyle = world ? getComputedStyle(world) : null;
    const worldBox = toBox(world);
    const titleBox = toBox(title);
    const startBox = toBox(startBtn);
    const accountBox = toBox(accountBtn);

    return {
      innerWidth,
      innerHeight,
      bootState: welcome?.dataset.bootState || '',
      sceneReady: welcome?.dataset.sceneReady || '',
      galleryCount: document.querySelectorAll('.home-gallery').length,
      cardCount: document.querySelectorAll('.gallery-card').length,
      welcomeVideoCount: document.querySelectorAll('#welcome video').length,
      backdropVideoCount: document.querySelectorAll('#welcome video#home-backdrop-video.home-backdrop-video').length,
      unexpectedWelcomeVideoCount: document.querySelectorAll('#welcome video:not(#home-backdrop-video.home-backdrop-video)').length,
      anyVideoSrcCount: document.querySelectorAll('video[src]').length,
      unexpectedVideoSrcCount: document.querySelectorAll('video[src]:not(#home-backdrop-video.home-backdrop-video)').length,
      world: world ? {
        visibility: worldStyle.visibility,
        display: worldStyle.display,
        opacity: Number(worldStyle.opacity),
        width: worldBox.width,
        height: worldBox.height,
      } : null,
      overflowX: Math.max(0, document.documentElement.scrollWidth - innerWidth, welcome ? welcome.scrollWidth - welcome.clientWidth : 0),
      overflowY: Math.max(0, document.documentElement.scrollHeight - innerHeight, welcome ? welcome.scrollHeight - welcome.clientHeight : 0),
      overlaps,
      visibleButtons,
      titleBox,
      startBox,
      accountBox,
      titleText: titleBox?.text || '',
      subtitleText: subtitle ? (subtitle.innerText || '').trim() : '',
    };
  });
}

export function assertHomeLayout(metrics, viewport) {
  assert.equal(metrics.galleryCount, 0, 'home must not render .home-gallery');
  assert.equal(metrics.cardCount, 0, 'home must not render .gallery-card');
  assert.ok(metrics.backdropVideoCount <= 1, 'home may render at most one #home-backdrop-video.home-backdrop-video');
  assert.equal(metrics.unexpectedWelcomeVideoCount, 0, 'home must not render non-backdrop #welcome video');
  assert.equal(metrics.unexpectedVideoSrcCount, 0, 'home must not load non-backdrop video[src]');

  assert.ok(metrics.world, '#world canvas must exist');
  assert.notEqual(metrics.world.visibility, 'hidden', '#world must not have visibility: hidden');
  assert.notEqual(metrics.world.display, 'none', '#world must not have display: none');
  assert.ok(metrics.world.opacity > 0, '#world opacity must be > 0');
  assert.ok(metrics.world.width >= viewport.width - 2, `#world width ${metrics.world.width} < ${viewport.width - 2}`);
  assert.ok(metrics.world.height >= viewport.height - 2, `#world height ${metrics.world.height} < ${viewport.height - 2}`);

  assert.equal(metrics.overflowX, 0, `horizontal overflow detected: ${metrics.overflowX}`);
  assert.equal(metrics.overflowY, 0, `vertical overflow detected: ${metrics.overflowY}`);
  assert.deepEqual(metrics.overlaps, [], `overlapping home elements: ${JSON.stringify(metrics.overlaps)}`);

  assert.ok(metrics.visibleButtons.length >= 3, 'expected #welcome-language-toggle, #welcome-account, and #start-button to be visible');
  assert.ok(
    metrics.visibleButtons.some(btn => btn.id === 'welcome-language-toggle'),
    'expected #welcome-language-toggle to be visible',
  );
  for (const btn of metrics.visibleButtons) {
    assert.ok(btn.height >= 44 && btn.width >= 44, `button ${btn.id} hit area too small: ${btn.width}x${btn.height}`);
  }

  assert.ok(metrics.titleBox, '#home-title must be visible');
  assert.ok(metrics.startBox, '#start-button must be visible');

  if (viewport.width <= 480) {
    assert.ok(metrics.startBox.height >= 52, `mobile #start-button height ${metrics.startBox.height} < 52`);
    assert.ok(
      metrics.titleBox.top >= viewport.height * 0.45 && metrics.titleBox.bottom <= viewport.height,
      `mobile #home-title should stay in lower area without obscuring upper city subject: ${JSON.stringify(metrics.titleBox)}`,
    );
    assert.ok(metrics.startBox.bottom <= viewport.height, `mobile #start-button exceeds viewport bottom`);
  } else {
    assert.ok(
      metrics.titleBox.left >= 0 && metrics.titleBox.right <= viewport.width * 0.55,
      `desktop #home-title should align left without obscuring right subject: ${JSON.stringify(metrics.titleBox)}`,
    );
    assert.ok(
      metrics.startBox.right <= viewport.width * 0.55,
      `desktop #start-button should stay on the left: ${JSON.stringify(metrics.startBox)}`,
    );
  }
}

export async function comparePngBuffers(page, bufA, bufB) {
  if (bufA.equals(bufB)) {
    return {diffPixels: 0, diffRatio: 0, meanAbsDiff: 0, totalPixels: 1};
  }
  return page.evaluate(async ([aBase64, bBase64]) => {
    const decode = async b64 => {
      const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([bin], {type: 'image/png'}));
      const canvas = document.createElement('canvas');
      canvas.width = bmp.width;
      canvas.height = bmp.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      bmp.close();
      return ctx.getImageData(0, 0, canvas.width, canvas.height);
    };
    const imgA = await decode(aBase64);
    const imgB = await decode(bBase64);
    if (imgA.width !== imgB.width || imgA.height !== imgB.height) {
      return {diffPixels: Infinity, diffRatio: 1, meanAbsDiff: 255, totalPixels: 0, sizeMismatch: true};
    }
    const dA = imgA.data;
    const dB = imgB.data;
    const totalPixels = imgA.width * imgA.height;
    let diffPixels = 0;
    let sumDiff = 0;
    for (let i = 0; i < dA.length; i += 4) {
      const dr = Math.abs(dA[i] - dB[i]);
      const dg = Math.abs(dA[i + 1] - dB[i + 1]);
      const db = Math.abs(dA[i + 2] - dB[i + 2]);
      const maxC = Math.max(dr, dg, db);
      sumDiff += (dr + dg + db) / 3;
      if (maxC > 4) diffPixels++;
    }
    return {
      totalPixels,
      diffPixels,
      diffRatio: diffPixels / totalPixels,
      meanAbsDiff: sumDiff / totalPixels,
    };
  }, [bufA.toString('base64'), bufB.toString('base64')]);
}

async function checkKeyboardFocus(page) {
  await page.locator('#world').evaluate(el => el.blur());
  const visited = new Set();
  for (let i = 0; i < 16; i++) {
    await page.keyboard.press('Tab');
    const activeId = await page.evaluate(() => document.activeElement?.id || '');
    if (activeId) visited.add(activeId);
    if (visited.has('welcome-account') && visited.has('start-button')) break;
  }
  assert.ok(visited.has('welcome-account'), `Tab focus never reached #welcome-account; visited: ${[...visited].join(', ')}`);
  assert.ok(visited.has('start-button'), `Tab focus never reached #start-button; visited: ${[...visited].join(', ')}`);
}

async function checkEarlyEntryAndReducedMotion(browser, url) {
  const page = await browser.newPage({
    viewport: {width: 1920, height: 1080},
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  });
  const {errors, forbiddenRequests} = trackHomeConsoleAndRequests(page);
  let release;
  const gate = new Promise(resolveGate => {release = resolveGate;});
  await page.route('**/src/app.mjs', async route => {
    await gate;
    await route.continue();
  });
  try {
    await page.goto(url, {waitUntil: 'domcontentloaded'});
    await page.locator('#start-button').waitFor({state: 'visible', timeout: 30_000});
    assert.equal(await page.locator('.home-gallery').count(), 0);
    assert.equal(await page.locator('.gallery-card').count(), 0);
    assert.equal(await page.locator('#welcome video:not(#home-backdrop-video.home-backdrop-video)').count(), 0);
    assert.equal(await page.locator('#welcome video[src]').count(), 0);

    await page.locator('#start-button').click();
    assert.match(await page.locator('#welcome-boot-status').innerText(), /准备/);
    // Clicking again during loading must not cause duplicate entry.
    await page.locator('#start-button').click({force: true});
    assert.equal(await page.locator('#character-editor').isVisible(), false);

    release();
    await page.locator('#character-editor').waitFor({timeout: 120_000});
    await page.locator('#welcome').waitFor({state: 'hidden', timeout: 30_000});
    assert.equal(await page.locator('#character-editor').count(), 1);
    assert.deepEqual(forbiddenRequests, []);
    assert.deepEqual(errors, []);
    console.log('PASS early click, single entry and zero forbidden assets');
  } finally {
    release();
    await page.close();
  }

  // Verify reduced-motion still frame stability on the live ready home scene.
  const stillPage = await browser.newPage({
    viewport: {width: 1920, height: 1080},
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  });
  const stillTracker = trackHomeConsoleAndRequests(stillPage);
  try {
    await stillPage.goto(url, {waitUntil: 'domcontentloaded'});
    await stillPage.locator('#welcome[data-boot-state="ready"]').waitFor({timeout: 120_000});
    const stillState = await stillPage.evaluate(() => {
      const welcome = document.getElementById('welcome');
      const pic = welcome?.querySelector('picture.home-backdrop-still');
      const img = pic?.querySelector('img');
      return {
        sceneReady: welcome?.dataset.sceneReady || '',
        picOpacity: pic ? Number(getComputedStyle(pic).opacity) : 0,
        imgComplete: Boolean(img && img.complete && img.naturalWidth > 0),
      };
    });
    assert.notEqual(stillState.sceneReady, 'true', 'reduced-motion must keep static cover instead of live loop');
    assert.ok(stillState.picOpacity >= 0.95 && stillState.imgComplete, `reduced-motion static cover not visible: ${JSON.stringify(stillState)}`);
    const frame1 = await stillPage.screenshot();
    await stillPage.waitForTimeout(800);
    const frame2 = await stillPage.screenshot();
    const diff = await comparePngBuffers(stillPage, frame1, frame2);
    assert.ok(diff.diffRatio <= 0.002, `reduced-motion still frame drifted: ${JSON.stringify(diff)}`);
    assert.deepEqual(stillTracker.forbiddenRequests, []);
    assert.deepEqual(stillTracker.errors, []);
    console.log('PASS reduced-motion still frame stability', JSON.stringify(diff));
  } finally {
    await stillPage.close();
  }
}

async function checkBetaEntry(browser, localUrl) {
  const page = await browser.newPage({serviceWorkers: 'block'});
  const beta = 'https://beta.example.test';
  const requests = [];
  const errors = [];
  let releaseManifest;
  const initialManifest = new Promise(resolveManifest => {releaseManifest = resolveManifest;});
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(apiBaseUrl => {
    Object.defineProperty(window, '__BLOCK_CHANGSHA_BUILD__', {
      get: () => ({onlineEnabled: true, apiBaseUrl, lanControlEnabled: false}),
      set() {},
    });
  }, beta + '/accounts');
  await page.route(beta + '/**', async route => {
    const requested = new URL(route.request().url());
    if (requested.pathname === '/data/world-manifest.json') await initialManifest;
    if (requested.pathname === '/api/account/capabilities') return route.fulfill({json: {emailCodeEnabled: true, oauth: {}, registrationMode: 'invite'}});
    if (requested.pathname === '/accounts/v1/email/code') return route.fulfill({status: 202, json: {challengeId: 'test', retryAfterSeconds: 60}});
    if (requested.pathname === '/accounts/v1/email/register') {
      assert.equal(route.request().postDataJSON().inviteCode, 'test-invite');
      requests.push('register');
      return route.fulfill({json: {username: 'beta-tester', recoveryCode: 'test-recovery-code'}, headers: {'X-CSRF-Token': 'test-csrf'}});
    }
    if (requested.pathname === '/accounts/v1/session') {
      if (route.request().method() === 'GET') return route.fulfill({status: 401, json: {code: 'UNAUTHENTICATED'}});
      assert.equal(route.request().postDataJSON().identifier, 'beta-tester');
      requests.push('login');
      return route.fulfill({json: {nickname: 'Beta tester'}, headers: {'X-CSRF-Token': 'test-csrf'}});
    }
    const response = await route.fetch({url: new URL(requested.pathname + requested.search, localUrl).href});
    await route.fulfill({response});
  });
  const start = page.locator('#start-button'), account = page.locator('#account-panel');
  const creator = page.locator('#character-editor'), city = page.locator('#topbar');
  const fillAccount = async () => {
    await account.locator('[name=identifier]').fill('beta-tester');
    await account.locator('[name=password]').fill('test-password-123');
  };
  try {
    await page.goto(beta);
    await start.click();
    await account.waitFor();
    assert.equal(await creator.isVisible(), false);
    assert.equal(await city.isVisible(), false);
    await page.keyboard.press('Escape');
    await account.waitFor({state: 'hidden'});
    await start.click();
    await account.waitFor();
    await page.locator('#account-register-mode').click();
    await account.locator('[name=email]').fill('tester@example.test');
    await page.locator('#auth-send').click();
    await account.locator('[name=code]').fill('012345');
    await account.locator('[name=password]').fill('test-password-123');
    await account.locator('[name=inviteCode]').fill('test-invite');
    await page.locator('#account-submit').click();
    await page.locator('#auth-saved').click();
    await creator.waitFor();
    assert.equal(await account.isVisible(), false);
    await page.locator('#character-next').click();
    await page.locator('#character-nickname').fill('湘江行人');
    await page.locator('#character-confirm').click();
    releaseManifest();
    await city.waitFor({timeout: 120_000});
    assert.deepEqual(requests, ['register']);
    console.log('PASS public beta: invitation registration resumes into character creation and city');

    await page.reload({waitUntil: 'domcontentloaded'});
    await start.click();
    await account.waitFor();
    assert.equal(await city.isVisible(), false);
    await fillAccount();
    await page.locator('#account-submit').click();
    await city.waitFor({timeout: 120_000});
    assert.equal(await creator.isVisible(), false);
    assert.deepEqual(requests, ['register', 'login']);
    console.log('PASS public beta: login resumes directly into the saved city');

    await page.goto(beta + '/?offline=1');
    await start.click();
    await city.waitFor({timeout: 120_000});
    assert.equal(await account.isVisible(), false);
    assert.deepEqual(requests, ['register', 'login']);
    assert.deepEqual(errors, []);
    console.log('PASS explicit offline mode: city entry needs no account');
  } finally {
    releaseManifest();
    await page.close();
  }
}

async function runHomeMenuSuite() {
  // Exercise the checkout by default, including changes made since the last release build.
  process.env.BROWSER_QA_ROOT ??= existsSync('index.html') ? '.' : 'dist';
  await withFishingBrowser(async (browser, url) => {
    for (const viewport of [{width: 1920, height: 1080}, {width: 1280, height: 800}, {width: 390, height: 844}]) {
      const page = await browser.newPage({
        viewport,
        hasTouch: viewport.width === 390,
        serviceWorkers: 'block',
      });
      const {errors, forbiddenRequests} = trackHomeConsoleAndRequests(page);

      try {
        await page.goto(url, {waitUntil: 'domcontentloaded'});
        await waitForHomeSceneReady(page);
        const metrics = await inspectHomePage(page);
        console.log('HomeLayout', JSON.stringify({viewport, ...metrics}));
        const output = process.env.HOME_SCREENSHOT_DIR || tmpdir();
        await page.screenshot({path: join(output, 'flow-minimal-' + viewport.width + '.png')});

        assertHomeLayout(metrics, viewport);
        assert.deepEqual(
          metrics.visibleButtons.map(b => b.text),
          ['中文 / EN', '登录', '进入世界'],
        );
        assert.equal(metrics.titleText, '方块世界');
        assert.deepEqual(forbiddenRequests, []);

        // Verify #welcome-language-toggle switches zh-CN <-> en cleanly.
        await page.locator('#welcome-language-toggle').click();
        assert.equal(await page.locator('html').getAttribute('lang'), 'en');
        assert.equal(await page.locator('#home-title').innerText(), 'Block World');
        assert.equal(await page.locator('#start-button').innerText(), 'Enter world');
        await page.locator('#welcome-language-toggle').click();
        assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');
        assert.equal(await page.locator('#home-title').innerText(), '方块世界');
        assert.equal(await page.locator('#start-button').innerText(), '进入世界');

        await checkKeyboardFocus(page);

        await page.locator('#welcome-account').click();
        await page.locator('#account-panel').waitFor();
        await page.keyboard.press('Escape');
        await page.locator('#account-panel').waitFor({state: 'hidden'});

        await page.locator('#start-button').click();
        assert.equal(await page.locator('#account-panel').isVisible(), false);
        await page.locator('#character-editor').waitFor();
        await page.locator('#welcome').waitFor({state: 'hidden', timeout: 30_000});

        await page.locator('#character-tab-features').click();
        assert.equal(await page.locator('#character-eyeShape-0').isEnabled(), true);
        await page.locator('#character-tab-hair').click();
        await page.locator('#character-hairStyle-1').click();
        await page.locator('#character-next').click();
        const picker = page.locator('#character-spawn-preset');
        assert.equal(await picker.locator('option').count(), 7);
        assert.equal(await picker.inputValue(), 'wuyi');
        if (viewport.width === 1280) await picker.selectOption('dufu');
        await page.locator('#character-nickname').fill('橘洲行人');
        await page.locator('#character-confirm').click();
        await page.locator('#topbar').waitFor();
        assert.equal(await page.locator('#welcome').isVisible(), false);

        if (viewport.width === 1280) {
          const chunk = await page.evaluate(async key => {
            const {x, z} = JSON.parse(localStorage.getItem(key));
            const {chunkSize} = await (await fetch('./data/world-manifest.json')).json();
            return [x, z].map(n => Math.floor(n / chunkSize)).join('_');
          }, PROGRESS_KEY);
          assert.equal(chunk, '-4_1', 'first save at the selected Dufu Pavilion anchor');
        }

        await page.reload({waitUntil: 'domcontentloaded'});
        await waitForHomeSceneReady(page);
        assert.equal(await page.locator('#start-button').innerText(), '继续游玩');
        const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)).characterIdentity, PROGRESS_KEY);
        assert.equal(saved.nickname, '橘洲行人');
        assert.equal(saved.hairStyle, 1);
        assert.equal(await page.locator('#character-edit').count(), 0);
        assert.equal(await page.locator('#character-editor').isVisible(), false);

        await page.locator('#start-button').click();
        await page.locator('#topbar').waitFor();
        await page.locator('#welcome').waitFor({state: 'hidden', timeout: 30_000});
        assert.equal(await page.locator('#character-editor').isVisible(), false);
        assert.deepEqual(forbiddenRequests, []);
        assert.deepEqual(errors, []);
        console.log('PASS home live scene, entry and layout', viewport.width);
      } finally {
        await page.close();
      }
    }
    await checkEarlyEntryAndReducedMotion(browser, url);
    await checkBetaEntry(browser, url);
  }, {native: (process.env.BROWSER_QA_NATIVE_GPU ?? (process.platform === 'win32' ? '1' : '0')) === '1'});
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runHomeMenuSuite();
}
