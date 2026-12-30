import {openPlayTool} from './helpers/play-controls.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { LOCALE_KEY, PROGRESS_KEY } from '../src/i18n.mjs';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const server = spawn(process.execPath, ['scripts/serve.mjs', process.env.BROWSER_QA_ROOT || 'dist'], {
  env: {...process.env, PORT: '0'}, stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true,
});
const serverExit = once(server, 'exit');
let browser;
try {
  const [line] = await Promise.race([
    once(server.stdout, 'data'),
    serverExit.then(() => { throw Error('dist server exited'); }),
  ]);
  const { local } = JSON.parse(line.toString());
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: [...(process.env.BROWSER_QA_NATIVE_GPU === '1' ? ['--use-angle=d3d11','--enable-gpu'] : ['--use-angle=swiftshader','--enable-unsafe-swiftshader']), '--enable-webgl','--ignore-gpu-blocklist'],
  });
  const context = await browser.newContext({
    viewport: {width:390,height:844}, hasTouch:true, isMobile:true, serviceWorkers:'allow',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(90_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' || /WebGL.*(?:error|context lost)/i.test(message.text())) errors.push(message.text());
  });
  await page.addInitScript(() => localStorage.setItem('block-changsha-quality', 'low'));
  const tap = selector => page.locator(selector).tap();
  const tool = selector => openPlayTool(page,
    selector === '#touch-photo' ? 'camera' : selector.slice(1).replace('-button', ''), tap);
  const close = id => tap(`[data-close="${id}"]`);
  const expectText = async (selector, pattern) => assert.match(await page.locator(selector).textContent(), pattern);
  async function fits(selectors) {
    const layout = await page.evaluate(selectors => {
      const rects = selectors.map(selector => document.querySelector(selector).getBoundingClientRect().toJSON());
      const overlap = (a,b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      return {
        rects, viewport:[innerWidth,innerHeight],
        valid:document.documentElement.scrollWidth <= innerWidth && document.body.scrollWidth <= innerWidth &&
          rects.every((r,i) => r.width > 0 && r.height > 0 && r.left >= 0 && r.top >= 0 &&
            r.right <= innerWidth && r.bottom <= innerHeight && rects.slice(i+1).every(b => !overlap(r,b))),
      };
    }, selectors);
    assert.ok(layout.valid, JSON.stringify({selectors,...layout}));
  }

  await page.goto(new URL('?debug=1',local).href);
  await page.locator('#welcome[data-boot-state="ready"]').waitFor();
  assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');
  await page.locator('#welcome-language').selectOption('en',{force:true});
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  assert.match(await page.title(), /Block World/);
  await expectText('#welcome h1', /^Block World$/);
  await fits(['#welcome']);
  await page.setViewportSize({width:844,height:390});
  await fits(['#welcome']);
  await page.setViewportSize({width:390,height:844});
  await expectText('#start-button', /^Enter world$/);
  await tap('#start-button');
  await expectText('#character-title', /^Block World$/);
  await tap('#character-tab-hair');
  await expectText('#character-hairStyle-5', /Ear-length bob/);
  await tap('#character-hairStyle-5');
  assert.equal(await page.locator('#character-hairStyle-5').getAttribute('aria-pressed'), 'true');
  await tap('#character-cancel');
  await page.locator('#welcome-language').selectOption('zh-CN',{force:true});
  await tap('#start-button');
  await expectText('#character-title', /^方块世界$/);
  await tap('#character-tab-hair');
  await expectText('#character-hairStyle-5', /齐耳短发/);
  await tap('#character-cancel');
  await page.locator('#welcome-language').selectOption('en',{force:true});
  assert.equal(await page.evaluate(key => localStorage.getItem(key), PROGRESS_KEY), null);
  await tap('#start-button');
  await tap('#character-tab-hair');
  await tap('#character-hairStyle-5');
  await tap('#character-next');
  await page.locator('#character-nickname').fill('River');
  await tap('#character-confirm');
  await page.locator('#topbar').waitFor();
  assert.equal(await page.locator('#objectives').count(), 0);
  assert.equal(await page.locator('#first-photo-hint').count(), 0);
  await expectText('#district-name', /Changsha/);
  await expectText('#touch-interact', /^Interact$/);
  const hud = ['#minimap-button','#world-time','#touch-move','#touch-actions','#phone-toggle'];
  await fits(hud);
  await page.setViewportSize({width:844,height:390});
  await fits(hud);
  await page.setViewportSize({width:390,height:844});

  await tool('#guide-button');
  await page.locator('#guide-panel').waitFor();
  await close('guide-panel');
  await tool('#journey-button');
  await expectText('#journey-title', /Star City Journal/);
  assert.equal(await page.locator('[data-passport=start]').count(), 8);
  assert.equal(await page.locator('[data-photo-stamp-id]').count(), 5);
  await expectText('#passport-itineraries', /Orange Isle Panorama/);
  await expectText('.photo-stamp-wall', /Heiwado/);
  await page.locator('#travel-stamps img.is-silhouette').first().waitFor({state:'attached'});
  const silhouetteResult = await page.evaluate(async () => {
    const imgs = [...document.querySelectorAll('#travel-stamps img.is-silhouette')];
    for (const img of imgs) {
      img.loading = 'eager';
      img.scrollIntoView({ block: 'nearest' });
    }
    await Promise.all(imgs.map((img) => (
      img.complete ? Promise.resolve() : new Promise((resolve) => {
        img.addEventListener('load', resolve, { once: true });
        img.addEventListener('error', resolve, { once: true });
      })
    )));
    const allStampImgs = [...document.querySelectorAll('#travel-stamps img')];
    const unvisitedStampImgs = [...document.querySelectorAll('#travel-stamps .unvisited img')];
    return {
      totalCount: allStampImgs.length,
      unvisitedCount: unvisitedStampImgs.length,
      count: imgs.length,
      badPaths: imgs.filter((img) => !/\/assets\/ui\/silhouettes\/[^/]+\.webp$/.test(img.getAttribute('src') || '')).map((img) => img.getAttribute('src')),
      broken: imgs.filter((img) => !img.complete || img.naturalWidth !== 128 || img.naturalHeight !== 128).map((img) => ({ src: img.getAttribute('src'), naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight })),
    };
  });
  assert.equal(silhouetteResult.totalCount, 39, `expected 39 total stamp wall entries, got ${silhouetteResult.totalCount}`);
  assert.equal(silhouetteResult.count, silhouetteResult.unvisitedCount, `expected every unvisited stamp (${silhouetteResult.unvisitedCount}) to render a silhouette, got ${silhouetteResult.count}`);
  assert.ok(silhouetteResult.count >= 35, `expected unvisited stamp silhouettes, got ${silhouetteResult.count}`);
  assert.deepEqual(silhouetteResult.badPaths, []);
  assert.deepEqual(silhouetteResult.broken, []);
  await close('journey-panel');

  await tool('#tasks-button');
  assert.equal(await page.locator('[data-radio-lang=en]').getAttribute('class'), 'primary');
  await expectText('#walk-radio-list', /Episode 1/);
  const bannerResult = await page.evaluate(async () => {
    const imgs = [...document.querySelectorAll('#tasks-panel img[src*="/assets/ui/banners/"]')];
    for (const img of imgs) {
      img.loading = 'eager';
      img.scrollIntoView({ block: 'nearest' });
    }
    await Promise.all(imgs.map((img) => (
      img.complete ? Promise.resolve() : new Promise((resolve) => {
        img.addEventListener('load', resolve, { once: true });
        img.addEventListener('error', resolve, { once: true });
      })
    )));
    return {
      count: imgs.length,
      broken: imgs.filter((img) => !img.complete || img.naturalWidth === 0).map((img) => ({ src: img.getAttribute('src'), naturalWidth: img.naturalWidth })),
    };
  });
  assert.ok(bannerResult.count >= 6, `expected itinerary banners, got ${bannerResult.count}`);
  assert.deepEqual(bannerResult.broken, []);
  await close('tasks-panel');

  await tap('#minimap-button');
  await expectText('#map-title', /^Changsha City Map$/);
  assert.match(await page.locator('#poi-search').getAttribute('placeholder'), /^Search/);
  await fits(['#map-zoom-in','#map-reset','[data-close="map-panel"]','#poi-search']);
  await page.locator('#poi-search').fill('Taiping Street');
  await page.locator('.poi-row').filter({has:page.getByText('Taiping Street',{exact:true})}).first().tap();
  await expectText('#poi-detail h3', /Taiping Street/);
  await expectText('.poi-route-button', /Plan walking route/);
  assert.equal(await page.locator('.poi-narrative-en').getAttribute('open'), '');
  assert.equal(await page.locator('.poi-audio-guide details p').getAttribute('lang'), 'en');
  await tap('.poi-route-button');
  await page.waitForFunction(() => window.__game.route?.reachable === true);
  await expectText('#route-name', /Taiping Street/);
  await expectText('#route-distance', /min on foot/);

  await tool('#touch-photo');
  await expectText('#exit-photo', /Back to the street/);
  await expectText('#photo-filter', /Changsha Film/);
  await fits(['#exit-photo','#photo-grid','#shutter']);
  await tap('#shutter');
  await page.waitForFunction(() => document.querySelector('#preview-image').naturalWidth > 0);
  await expectText('#preview-title', /Your Changsha Photo/);
  await tap('#save-photo');
  await page.waitForFunction(() => document.querySelector('#save-photo').textContent === 'Saved to album');
  const readSave = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), PROGRESS_KEY);
  const before = await readSave();
  const {savedAt: savedBeforeReload, ...progressBeforeReload} = before;
  const verifyReloadedSave = async () => {
    const {savedAt, ...progress} = await readSave();
    // pagehide saves again, updating the timestamp even when no progress changed.
    assert.ok(Date.parse(savedAt) >= Date.parse(savedBeforeReload));
    assert.deepEqual(progress, progressBeforeReload);
  };
  assert.equal(before.locale, 'en');
  assert.ok(before.routePoiId);
  assert.equal(Object.keys(before.journey.photos).length, 1);

  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await page.reload({waitUntil:'domcontentloaded'});
  await page.locator('#welcome[data-boot-state="ready"]').waitFor();
  assert.equal(await page.locator('#welcome-language').inputValue(), 'en');
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  assert.equal(await page.evaluate(key => localStorage.getItem(key), LOCALE_KEY), 'en');
  await expectText('#welcome h1', /^Block World$/);
  await verifyReloadedSave();
  await page.waitForFunction(async () => {
    const files = ['src/i18n.mjs','src/i18n-en.mjs','data/poi-narratives-en.json','data/audio-guides-en.json','data/walk-stories-en.json'];
    return (await Promise.all(files.map(file => caches.match(new URL(file, location.href))))).every(Boolean);
  });
  await context.setOffline(true);
  await page.reload({waitUntil:'domcontentloaded'});
  await page.locator('#welcome[data-boot-state="ready"]').waitFor();
  await expectText('#welcome h1', /^Block World$/);
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  await verifyReloadedSave();
  await context.setOffline(false);
  await tap('#start-button');
  await tool('#album-button');
  await expectText('#album-title', /My Changsha Album/);
  await page.locator('.album-item').waitFor();
  assert.equal(await page.locator('.album-item').count(), 1);
  await expectText('#album-filter-count', /Showing 1 of 1 photos/);
  await close('album-panel');

  await openPlayTool(page, 'settings', tap);
  await expectText('#settings-title', /^Life settings$/);
  await fits(['#settings-panel']);
  const budget = await page.evaluate(async () => {
    const {Scene} = await import('three');
    const original = Scene.prototype.onBeforeRender;
    let renderer, scene;
    Scene.prototype.onBeforeRender = function (current) {
      renderer = current;
      scene = this;
      renderer.shadowMap.needsUpdate = true;
    };
    const count = () => {
      window.__game.world.render();
      let pointLights = 0;
      scene.traverseVisible(object => { if (object.isPointLight) pointLights++; });
      return {drawCalls:renderer.info.render.calls, pointLights};
    };
    try {
      count();
      const english = count();
      const control = document.querySelector('#language-setting');
      control.value = 'zh-CN';
      control.dispatchEvent(new Event('change', {bubbles:true}));
      return {english, chinese:count()};
    } finally {
      Scene.prototype.onBeforeRender = original;
    }
  });
  assert.deepEqual(budget.english, budget.chinese);
  assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');
  await expectText('#settings-title', /^生活设置$/);
  await expectText('#guide-sound-button', /^语音导览：/);
  assert.equal((await readSave()).locale, 'zh-CN');
  assert.deepEqual(Object.keys((await readSave()).journey.photos), Object.keys(before.journey.photos));
  assert.deepEqual(errors, []);
  console.log('PASS: English UI, both mobile layouts, search and route, photo, online/offline reload, Chinese round trip, zero browser errors, Δ draws/lights 0/0');
} finally {
  await browser?.close();
  server.kill();
  await serverExit;
}
