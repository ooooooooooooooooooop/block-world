import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync} from 'node:fs';
import {mkdir, writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {resolveChromiumPath, resolvePlaywrightPath} from '../scripts/run-browser-tests.mjs';
import {
  assertHomeLayout,
  comparePngBuffers,
  inspectHomePage,
  trackHomeConsoleAndRequests,
  waitForHomeSceneReady,
} from './browser-home-menu.mjs';

const ARTIFACT_DIR = process.env.HOME_RELEASE_ARTIFACT_DIR
  || resolve(fileURLToPath(new URL('../../研究资料/artifacts/wave7c-home-verify', import.meta.url)));

async function withTargetServer(run) {
  const givenUrl = process.env.VERIFY_BASE_URL?.trim();
  if (givenUrl) {
    return run(givenUrl);
  }
  const root = process.env.BROWSER_QA_ROOT || (existsSync('dist/index.html') ? 'dist' : '.');
  const server = spawn(process.execPath, ['scripts/serve.mjs', root], {
    env: {...process.env, PORT: '0'},
    stdio: ['ignore', 'pipe', 'inherit'],
    windowsHide: true,
  });
  const exit = once(server, 'exit');
  try {
    const [line] = await Promise.race([
      once(server.stdout, 'data'),
      exit.then(() => {
        throw new Error('game server exited before listening');
      }),
    ]);
    const localUrl = JSON.parse(line.toString()).local;
    return await run(localUrl);
  } finally {
    server.kill();
    await exit;
  }
}

async function captureAndVerifyViewport(browser, baseUrl, viewport, outName) {
  const isMobile = viewport.width <= 480;
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    hasTouch: isMobile,
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  const {errors, forbiddenRequests} = trackHomeConsoleAndRequests(page);
  try {
    await page.goto(baseUrl, {waitUntil: 'domcontentloaded'});
    await waitForHomeSceneReady(page);
    const metrics = await inspectHomePage(page);
    assertHomeLayout(metrics, viewport);
    assert.deepEqual(forbiddenRequests, []);
    const unexpectedOfflineErrors = errors.filter(msg => !/ERR_INTERNET_DISCONNECTED/i.test(msg));
    assert.deepEqual(unexpectedOfflineErrors, []);

    const shotPath = join(ARTIFACT_DIR, outName);
    const firstBuf = await page.screenshot({path: shotPath});
    return {metrics, shotPath, firstBuf, errors, forbiddenRequests};
  } finally {
    await context.close();
  }
}

async function verifyFixedCameraStability(browser, baseUrl) {
  const viewport = {width: 1920, height: 1080};
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  const {errors, forbiddenRequests} = trackHomeConsoleAndRequests(page);
  try {
    await page.goto(baseUrl, {waitUntil: 'domcontentloaded'});
    await waitForHomeSceneReady(page);

    const metrics = await inspectHomePage(page);
    assertHomeLayout(metrics, viewport);

    const desktopPath = join(ARTIFACT_DIR, 'home-desktop-1920x1080.png');
    const desktopAfter2sPath = join(ARTIFACT_DIR, 'home-desktop-1920x1080-after-2s.png');
    const frameT0 = await page.screenshot({path: desktopPath});
    await page.waitForTimeout(2000);
    const frameT2 = await page.screenshot({path: desktopAfter2sPath});

    const diff = await comparePngBuffers(page, frameT0, frameT2);
    // Assert the live 3D scene is actively moving (not a frozen image) while camera motion stays smooth without jumps.
    assert.ok(
      diff.meanAbsDiff > 0.2 && diff.meanAbsDiff < 25,
      `home live 3D camera motion out of expected smooth range over 2s: ${JSON.stringify(diff)}`,
    );
    assert.deepEqual(forbiddenRequests, []);
    const unexpectedOfflineErrors = errors.filter(msg => !/ERR_INTERNET_DISCONNECTED/i.test(msg));
    assert.deepEqual(unexpectedOfflineErrors, []);
    console.log('PASS 1920x1080 capture & 2s smooth live-camera motion', JSON.stringify(diff));
    return {desktopPath, desktopAfter2sPath, diff};
  } finally {
    await context.close();
  }
}

async function verifyOfflineSwRevisit(browser, baseUrl) {
  const viewport = {width: 1920, height: 1080};
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    serviceWorkers: 'allow',
  });
  const page = await context.newPage();
  const {errors, forbiddenRequests} = trackHomeConsoleAndRequests(page);
  try {
    await page.goto(baseUrl, {waitUntil: 'domcontentloaded'});
    await waitForHomeSceneReady(page);

    const swReady = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return false;
      const reg = await navigator.serviceWorker.ready;
      return Boolean(reg?.active);
    });
    assert.equal(swReady, true, 'Service Worker must become active on initial visit');

    // First reload so the active Service Worker controls the document.
    await page.reload({waitUntil: 'domcontentloaded'});
    await waitForHomeSceneReady(page);
    const controlled = await page.evaluate(() => Boolean(navigator.serviceWorker.controller));
    assert.equal(controlled, true, 'Service Worker must control the page after reload');

    // Second reload completely offline.
    await context.setOffline(true);
    await page.reload({waitUntil: 'domcontentloaded'});
    await waitForHomeSceneReady(page);

    const offlineMetrics = await inspectHomePage(page);
    assertHomeLayout(offlineMetrics, viewport);
    assert.deepEqual(forbiddenRequests, []);
    const unexpectedOfflineErrors = errors.filter(msg => !/ERR_INTERNET_DISCONNECTED/i.test(msg));
    assert.deepEqual(unexpectedOfflineErrors, []);
    console.log('PASS offline SW revisit & refresh with zero console/pageerror');
  } finally {
    await context.setOffline(false).catch(() => {});
    await context.close();
  }
}

export async function runHomeReleaseVerification() {
  await mkdir(ARTIFACT_DIR, {recursive: true});
  const {chromium} = createRequire(import.meta.url)(resolvePlaywrightPath() || 'playwright');
  const native = (process.env.BROWSER_QA_NATIVE_GPU ?? (process.platform === 'win32' ? '1' : '0')) === '1';
  const gpu = native
    ? ['--use-gl=angle', '--use-angle=d3d11', '--disable-software-rasterizer']
    : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];

  await withTargetServer(async baseUrl => {
    const browser = await chromium.launch({
      executablePath: resolveChromiumPath() || undefined,
      args: [...gpu, '--enable-webgl', '--ignore-gpu-blocklist'],
    });
    try {
      const desktop = await verifyFixedCameraStability(browser, baseUrl);
      const mobile = await captureAndVerifyViewport(
        browser,
        baseUrl,
        {width: 390, height: 844},
        'home-mobile-390x844.png',
      );
      await verifyOfflineSwRevisit(browser, baseUrl);

      const summary = {
        baseUrl,
        artifactDir: ARTIFACT_DIR,
        desktop: {
          screenshot: desktop.desktopPath,
          screenshotAfter2s: desktop.desktopAfter2sPath,
          diff: desktop.diff,
        },
        mobile: {
          screenshot: mobile.shotPath,
          viewport: {width: 390, height: 844},
        },
      };
      await writeFile(join(ARTIFACT_DIR, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8');
      console.log('PASS home release verification', JSON.stringify(summary));
    } finally {
      await browser.close();
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runHomeReleaseVerification();
}
