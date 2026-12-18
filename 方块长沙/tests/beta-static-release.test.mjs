import assert from 'node:assert/strict';
import { createReadStream, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { copyFile, link, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, resolve, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { auditStatic } from '../scripts/audit-static.mjs';
import { resolveChromiumPath, resolvePlaywrightPath } from '../scripts/run-browser-tests.mjs';

import { createOnlineClient, cityServerUrl } from '../src/online-client.mjs';
import { createEconomyState } from '../src/economy-core.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const accountOrigin = 'https://accounts.beta.test';
const cityEndpoint = 'wss://city.beta.test/connect';
const email = 'beta-player@example.test';
const capabilitiesPath = '/api/account/capabilities';
const sessionPath = '/v1/session';
function anonymousBootstrap(method, path) {
  if (method !== 'GET') return;
  if (path === capabilitiesPath) return { status: 200,
    json: { emailCodeEnabled: true, registrationMode: 'invite', oauth: { google: false, github: false } } };
  if (path === sessionPath) return { status: 401, json: { code: 'UNAUTHENTICATED' } };
}
function expectedGuestResponse(response) {
  return response.status() === 401 && response.request().method() === 'GET' && response.url() === accountOrigin + sessionPath;
}
const sampleProfile = {
  schemaVersion: 3, profileId: 'test-profile', avatarV2: {}, economy: createEconomyState(),
  cityState: {}, catalogVersion: 'test', updatedAt: 1,
};
const types = {
  '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript', '.js': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.geojson': 'application/geo+json',
  '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.ogg': 'audio/ogg',
  '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.glb': 'model/gltf-binary',
};

async function serveStatic(t, dist) {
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

test('account client handles registration limits, ETags, conflicts and logout cancellation', async () => {
  const calls = [];
  const sent = [];
  const next = (status, data, headers) => new Response(JSON.stringify(data), { status, headers });
  const client = createOnlineClient({ apiBaseUrl: accountOrigin, fetcher: async (url, options) => {
    sent.push({ url, ...options });
    const reply = calls.shift();
    assert.ok(reply, 'Unexpected request ' + url);
    return reply(options);
  } });
  calls.push(() => next(409, { code: 'REGISTRATION_FULL' }));
  await assert.rejects(client.register({ username: 'beta-player', password: 'fixture', inviteCode: 'invite' }, 'fixture-key'),
    { code: 'REGISTRATION_FULL' });
  assert.equal(JSON.parse(sent[0].body).inviteCode, 'invite');
  assert.equal(sent[0].headers['Idempotency-Key'], 'fixture-key');
  calls.push(() => next(200, { ok: true }, { 'X-CSRF-Token': 'fixture-csrf' }));
  await client.login({ username: 'beta-player', password: 'fixture' });
  calls.push(() => next(200, { profile: null }, { 'X-CSRF-Token': 'fixture-csrf' }),
    () => next(201, { status: 201, rev: 1, profile: sampleProfile }, { ETag: '"1"', 'X-CSRF-Token': 'fixture-csrf' }));
  assert.equal((await client.syncCloudProfile(sampleProfile)).action, 'synced');
  assert.equal(sent.at(-1).headers['If-None-Match'], '*');
  const local = { ...sampleProfile, economy: { ...sampleProfile.economy, balance: 21 } };
  const remote = { ...sampleProfile, economy: { ...sampleProfile.economy, balance: 22 } };
  calls.push(() => next(200, { rev: 1, profile: sampleProfile }, { ETag: '"1"', 'X-CSRF-Token': 'fixture-csrf' }),
    () => next(412, { status: 412, current: { rev: 2, etag: '"2"', profile: remote } }, { 'X-CSRF-Token': 'fixture-csrf' }));
  const result = await client.syncCloudProfile(local);
  assert.equal(sent.at(-1).headers['If-Match'], '"1"');
  assert.equal(result.action, 'conflict');
  assert.equal(result.local.economy.balance, 21);
  assert.equal(result.cloud.profile.economy.balance, 22);
  calls.push(options => new Promise((_resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
  }), () => new Response(null, { status: 204 }));
  const pending = client.fetchCloudProfile();
  const cancelled = assert.rejects(pending, { name: 'AbortError' });
  await client.logout();
  await cancelled;
  assert.equal(client.linked, false);
  assert.equal(client.signedIn, false);
  assert.equal(sent.at(-1).method, 'DELETE');
  await assert.rejects(client.fetchCloudProfile(), { code: 'UNAUTHENTICATED' });
  assert.equal(calls.length, 0);
});

test('community addresses require a secure endpoint without credentials, queries or fragments', () => {
  assert.equal(cityServerUrl('wss://CITY.beta.test/connect'), cityEndpoint);
  assert.equal(cityServerUrl('ws://127.0.0.1:3030/connect'), 'ws://127.0.0.1:3030/connect');
  for (const address of ['ws://city.beta.test/connect', 'https://city.beta.test/connect',
    'wss://player:password@city.beta.test/connect', 'wss://city.beta.test/connect?',
    'wss://city.beta.test/connect#', 'wss://city.beta.test/%5f_game_lan']) {
    assert.throws(() => cityServerUrl(address), address);
  }
});

// Build scripts stage into ./build internally. Isolate their cwd so the
// release test can exercise the real packaging pipeline during source edits.
async function stageTree(from,to){
  await mkdir(to,{recursive:true});
  for(const entry of await readdir(from,{withFileTypes:true})){
    const source=resolve(from,entry.name),destination=resolve(to,entry.name);
    if(entry.isDirectory())await stageTree(source,destination);
    else if(entry.isFile())await link(source,destination).catch(error=>{
      if(!['EXDEV','EPERM','EACCES'].includes(error.code))throw error;
      return copyFile(source,destination);
    });
  }
}

test('public beta release', { timeout: 400_000 }, async t => {
  const workspace=await realpath(tmpdir());
  const scratch=await mkdtemp(resolve(workspace,'block-changsha-beta-'));
  assert.ok(scratch.startsWith(workspace+sep+'block-changsha-beta-'));
  const dist=resolve(scratch,'public');
  let server;
  try {
    for(const directory of ['scripts','src','assets','shared-assets']){
      await stageTree(resolve(root,directory),resolve(scratch,directory));
    }
    for(const directory of ['data','cities','node_modules']){
      await symlink(resolve(root,directory),resolve(scratch,directory),'junction');
    }
    for(const file of ['package.json','index.html','styles.css','manifest.webmanifest','sw.js']){
      await copyFile(resolve(root,file),resolve(scratch,file));
    }
    const gitDir=execFileSync('git',['rev-parse','--absolute-git-dir'],{cwd:root,encoding:'utf8'}).trim();
    const gitRoot=execFileSync('git',['rev-parse','--show-toplevel'],{cwd:root,encoding:'utf8'}).trim();
    execFileSync(process.execPath, ['scripts/beta-pack.mjs', '--out', dist, '--cities', 'changsha',
      '--api-base-url', accountOrigin, '--official-city-wss', cityEndpoint],
    {cwd:scratch,env:{...process.env,GIT_DIR:gitDir,GIT_WORK_TREE:gitRoot},stdio:'pipe'});
    server = await serveStatic(t, dist);
  } finally {
    t.after(() => rm(scratch, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  }
  const { url, upgrades, requests } = server;
  const buildInfo = JSON.parse(await readFile(resolve(dist, 'build-info.json'), 'utf8'));
  const bundles = JSON.parse(await readFile(resolve(dist, 'bundle-manifest.json'), 'utf8'));
  await t.test('audited package serves root and /beta/, including every bound chunk', async () => {
    const { info, chunks } = await auditStatic(dist, 'public');
    const distHtml = await readFile(resolve(dist, 'index.html'), 'utf8');
    const distSw = await readFile(resolve(dist, 'sw.js'), 'utf8');
    for (const rel of ['assets/ui/home/landscape.webp', 'assets/ui/home/portrait.webp']) {
      const hash = createHash('sha256').update(await readFile(resolve(dist, rel))).digest('hex').slice(0, 10);
      const versioned = `./${rel}?v=${hash}`;
      assert.ok(distHtml.includes(`"${versioned}"`), `dist/index.html missing ${versioned}`);
      assert.ok(!distHtml.includes(`"./${rel}"`), `dist/index.html still has unversioned ./${rel}`);
      assert.equal(distSw.split(`'${versioned}'`).length, 3, `dist/sw.js missing two ${versioned} entries`);
      const assetRes = await fetch(`${url}/${rel}?v=${hash}`, { method: 'HEAD' });
      assert.equal(assetRes.status, 200, versioned);
    }
    const installUrlsBlock = distSw.match(/^const installUrls\s*=\s*SMALL_SHELL\s*\?\s*\[([\s\S]*?)^\]\.map\(/m)?.[1];
    assert.ok(installUrlsBlock, 'dist/sw.js missing SMALL_SHELL installUrls list');
    for (const lazyChunk of ['chunk-scenic-compounds-data', 'chunk-wuyi-circulation-plan', 'chunk-wuyi-indoor-retail']) {
      assert.ok(!installUrlsBlock.includes(lazyChunk), `dist/sw.js installUrls must not include ${lazyChunk}`);
    }
    assert.equal(info.onlineEnabled, true);
    assert.equal(info.lanControlEnabled, false);
    assert.deepEqual(info.enabledCities, ['changsha']);
    assert.equal(info.apiBaseUrl, accountOrigin);
    assert.equal(info.officialCityWss, cityEndpoint);
    assert.deepEqual(info, buildInfo);
    for (const base of [url, `${url}/beta`]) {
      const index = await fetch(`${base}/`);
      assert.equal(index.status, 200);
      assert.match(await index.text(), /__BLOCK_CHANGSHA_BUILD__/);
      const worker = await fetch(`${base}/${bundles.worker}`, { method: 'HEAD' });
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
  assert.ok(playwright, 'Playwright is required for public beta acceptance');
  const { chromium } = createRequire(import.meta.url)(playwright);
  const executablePath = resolveChromiumPath() || chromium.executablePath();
  assert.ok(existsSync(executablePath), 'Chromium is required for public beta acceptance');
  const browser = await chromium.launch({ executablePath, args: ['--enable-unsafe-swiftshader'] });
  try {
    await t.test('root mount boots the English menu with bundled modules', async t => {
      // The root service worker can keep fetching while its page is closing.
      // Give that smoke test its own origin and request log.
      const rootOrigin = (await serveStatic(t, dist)).url;
      const page = await browser.newPage();
      await page.route(accountOrigin + '/**', route => {
        const request = route.request();
        const reply = anonymousBootstrap(request.method(), new URL(request.url()).pathname);
        return route.fulfill({ ...(reply ?? {status: 404}), headers: {
          'Access-Control-Allow-Origin': rootOrigin, 'Access-Control-Allow-Credentials': 'true' } });
      });
      const errors = [], scripts = new Set();
      page.on('pageerror', error => errors.push(error.message));
      page.on('response', response => {
        if (response.status() >= 400 && !expectedGuestResponse(response)) errors.push(response.status() + ' ' + response.url());
        const path = new URL(response.url()).pathname;
        if (/\.m?js$/.test(path) && path !== '/sw.js') scripts.add(path);
      });
      try {
        await page.addInitScript(() => localStorage.setItem('block-changsha-locale', 'en'));
        await page.goto(rootOrigin + '/');
        await page.waitForFunction(() => document.querySelector('#welcome')?.dataset.bootState === 'ready',
          undefined, { timeout: 120_000 });
        assert.equal(await page.locator('html').getAttribute('lang'), 'en');
        assert.match(await page.locator('#start-button').innerText(), /[A-Za-z]/);
        assert.deepEqual(errors, []);
        assert.ok(scripts.size > 0 && scripts.size <= 40, [...scripts].join('\n'));
        for (const path of scripts) assert.ok(Object.hasOwn(bundles.files, path.slice(1)), path);
        t.diagnostic('unique JS files requested before ready: ' + scripts.size);
      } finally {
        await page.close();
      }
    });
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
        const accountCalls = [], handshakes = [];
        await context.route(accountOrigin + '/**', async route => {
          const request = route.request();
          const path = new URL(request.url()).pathname;
          const headers = { 'Access-Control-Allow-Origin': url, 'Access-Control-Allow-Credentials': 'true',
            'Access-Control-Allow-Headers': 'Content-Type, X-CSRF-Token, Idempotency-Key, If-Match, If-None-Match',
            'Access-Control-Allow-Methods': 'GET, PUT, POST, DELETE, OPTIONS',
            'Access-Control-Expose-Headers': 'X-CSRF-Token, ETag', 'X-CSRF-Token': 'test-csrf' };
          if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
          accountCalls.push([request.method(), path]);
          const bootstrap = anonymousBootstrap(request.method(), path);
          if (bootstrap) return route.fulfill({ headers, ...bootstrap });
          if (path === '/v1/email/code') {
            assert.equal(request.method(), 'POST');
            assert.deepEqual(request.postDataJSON(), { email, purpose: 'register', locale: 'zh-CN' });
            return route.fulfill({ status: 202, headers, json: { challengeId: 'fixture-challenge', retryAfterSeconds: 60 } });
          }
          if (path === '/v1/email/register') {
            assert.equal(request.method(), 'POST');
            assert.deepEqual(request.postDataJSON(), { email, challengeId: 'fixture-challenge',
              code: '012345', password: 'test-password-123', inviteCode: 'fixture-invite' });
            return route.fulfill({ status: 201, headers, json: { email, username: 'beta-player', recoveryCode: 'test-recovery' } });
          }
          if (path === '/v1/session') {
            if (request.method() === 'DELETE') return route.fulfill({ status: 204, headers });
            return route.fulfill({ headers, json: { ok: true, username: 'beta-player', email } });
          }
          if (path === '/v1/city-ticket') {
            assert.deepEqual(request.postDataJSON(), { cityEndpoint, cityId: 'changsha' });
            return route.fulfill({ headers, json: { ticket: 'fixture-ticket' } });
          }
          if (request.method() === 'GET') return route.fulfill({ headers, json: { profile: null } });
          assert.equal(request.headers()['if-none-match'], '*');
          assert.equal(request.postDataJSON().economy.balance, 31);
          return route.fulfill({ headers: { ...headers, ETag: '"1"' },
            json: { ok: true, rev: 1, profile: request.postDataJSON() } });
        });
        await page.routeWebSocket(cityEndpoint, socket => {
          socket.onMessage(raw => {
            const hello = JSON.parse(raw);
            if (hello.type !== 'hello') return;
            handshakes.push(hello);
            const { id, packVersion, networkHash } = buildInfo.cityDescriptors[0];
            socket.send(JSON.stringify({ v: 2, type: 'welcome', cityId: id, packVersion, networkHash,
              lineId: 1, lineEpoch: 'test' }));
          });
        });
        page.on('console', message => {
          if (message.type() !== 'error') return;
          if (message.location().url === accountOrigin + sessionPath && message.text().includes('401')) return;
          errors.push(message.text());
        });
        page.on('pageerror', error => pageErrors.push(error.message));
        page.on('response', response => {
          if (response.status() >= 400 && !expectedGuestResponse(response)) failures.push(`${response.status()} ${response.url()}`);
        });
        page.on('websocket', socket => sockets.push(socket.url()));
        page.on('worker', worker => workers.push(new URL(worker.url()).pathname));
        const click = selector => options.hasTouch ? page.locator(selector).tap() : page.locator(selector).click();
        const noOverflow = async () => {
          if (options.hasTouch) assert.equal(await page.evaluate(() =>
            Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth), 0);
        };
        try {
          await page.goto(`${url}/beta/?room=BETA2026&roomServer=ws%3A%2F%2F127.0.0.1%3A1`);
          await page.waitForFunction(() => document.getElementById('welcome').dataset.bootState === 'ready' ||
            (!document.getElementById('loading').hidden && document.getElementById('welcome').hidden &&
             document.querySelector('#loading strong')?.textContent === '城市暂未准备好'), undefined, { timeout: 120_000 });
          assert.equal(await page.locator('#welcome').getAttribute('data-boot-state'), 'ready',
            await page.locator('#loading').textContent());
          await page.waitForFunction(async () => (await navigator.serviceWorker.getRegistration())?.active);
          await noOverflow();
          assert.ok(workers.includes('/beta/' + bundles.worker), JSON.stringify(workers));
          assert.equal(await page.locator('#welcome-lan').isVisible(), false);
          assert.equal(await page.locator('#lan-start').isVisible(), false);
          assert.deepEqual(accountCalls.slice().sort(), [['GET', capabilitiesPath], ['GET', sessionPath]]);
          assert.deepEqual(sockets, []);
          await click('#welcome-account');
          await click('#account-register-mode');
          await page.locator('#account-form [name=email]').fill(email);
          await click('#auth-send');
          await page.locator('#account-form [name=code]').fill('012345');
          await page.locator('#account-form [name=password]').fill('test-password-123');
          await page.locator('#account-form [name=inviteCode]').fill('fixture-invite');
          await click('#account-submit');
          await page.locator('#account-recovery').waitFor();
          assert.equal(await page.locator('#profile-recovery').inputValue(), 'test-recovery');
          await click('#auth-saved');
          await page.locator('#account-sync').waitFor();
          const downloadEvent = page.waitForEvent('download');
          await click('.account-archive-details summary');
          await click('#profile-export');
          const download = await downloadEvent;
          assert.match(download.suggestedFilename(), /profile\.json$/);
          const json = JSON.parse(await readFile(await download.path(), 'utf8'));
          assert.equal(json.format, 'block-world-portable-profile');
          json.profile.economy.balance = 31;
          await page.locator('#profile-file').setInputFiles({ name: 'edited.json', mimeType: 'application/json',
            buffer: Buffer.from(JSON.stringify(json)) });
          await page.locator('#profile-edited').waitFor();
          assert.match(await page.locator('#profile-difference').textContent(), /31/);
          await click('#profile-apply');
          await page.waitForFunction(() => document.querySelector('#account-status').textContent.includes('确认使用'));
          await page.locator('#profile-confirm-edited').check();
          await click('#profile-apply');
          await page.waitForFunction(() => document.querySelector('#account-status').textContent.includes('档案已导入'));
          await click('#account-sync');
          await page.waitForFunction(() => document.querySelector('#account-status').textContent.includes('云档已同步'));
          await click('[data-close="account-panel"]');
          await click('#start-button');
          await page.locator('#topbar').waitFor();
          await click('#phone-toggle');
          await click('[data-phone-app="settings"]');
          await click('#phone-app-content >> text=游戏设置');
          assert.equal(await page.locator('#settings-lan').isEnabled(), true);
          await click('#settings-lan');
          assert.equal(await page.locator('#friend-room-create').isVisible(), true);
          assert.equal(await page.locator('#lan-start').isVisible(), false);
          await click('[data-close="lan-panel"]');
          await click('#settings-online');
          await page.locator('#online-source').selectOption('community');
          await page.locator('#online-address').fill('wss://community.example.net/city');
          await click('#online-review');
          assert.match(await page.locator('#online-host').textContent(), /community\.example\.net/);
          assert.deepEqual(sockets, []);
          assert.deepEqual(handshakes, []);
          await page.locator('#online-source').selectOption('official');
          assert.equal(await page.locator('#online-confirm').isVisible(), false);
          await click('#online-review');
          assert.match(await page.locator('#online-host').textContent(), /city\.beta\.test/);
          assert.deepEqual(sockets, []);
          assert.ok(!accountCalls.some(([, path]) => path === '/v1/city-ticket'));
          await click('#online-confirm');
          await page.waitForFunction(()=>document.getElementById('online-status').textContent.includes('已连接线路'));
          await click('[data-close="online-panel"]');
          await click('[data-close="settings-panel"]');
          assert.equal(handshakes.length, 1);
          assert.equal(handshakes[0].ticket, 'fixture-ticket');
          await noOverflow();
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
          await click('#settings-account');
          await click('#account-logout');
          await page.locator('#account-form').waitFor();
          assert.ok(accountCalls.some(([method, path]) => method === 'DELETE' && path === '/v1/session'));
          assert.equal(await page.locator('#profile-review').isVisible(), false);
          assert.equal(await page.locator('#account-form [name=email]').inputValue(),'');
          assert.equal(await page.locator('#account-form [name=identifier]').inputValue(),'');
          assert.equal(await page.locator('#account-form [name=inviteCode]').inputValue(),'');
        } finally {
          t.diagnostic(JSON.stringify({ errors, pageErrors, failures, sockets, upgrades, workers, reportBytes }));
          await context.close();
        }
        assert.deepEqual(errors, []);
        assert.deepEqual(pageErrors, []);
        assert.deepEqual(failures, []);
        assert.ok(sockets.every(socket => socket === cityEndpoint));
        assert.deepEqual(upgrades, []);
        assert.deepEqual(requests.slice(startRequest).filter(path => !path.startsWith('/beta/') || path.includes('/__game_')), []);
      });
    }
  } finally {
    await browser.close();
  }
});

test('extended cloud writes verify the same revision and preserve local artwork on a legacy server',async()=>{
  const local={...sampleProfile,avatarV2:{
    bodyMorph:{height:201},customColors:{shirt:'#000000'},
    pixelDecal:{v:1,slot:'chest',rgba:'00000000'.repeat(255)+'11FF00FF'},
  }};
  for(const variant of ['preserved','filtered','raced']){
    const calls=[];
    let committed;
    const client=createOnlineClient({apiBaseUrl:accountOrigin,fetcher:async(url,request)=>{
      const headers={'X-CSRF-Token':'fixture-csrf'};
      if(url.endsWith('/session'))return new Response('{"ok":true}',{headers});
      calls.push(request.method);
      if(request.method==='PUT')committed=JSON.parse(request.body);
      const latest=variant==='raced'&&request.method==='GET';
      const rev=latest?2:1;
      const remote=committed&&((variant==='filtered'&&request.method==='GET')
        ?{...committed,avatarV2:sampleProfile.avatarV2}:committed);
      return new Response(JSON.stringify({rev,profile:remote??null}),{headers:{...headers,ETag:'"'+rev+'"'}});
    }});
    await client.login({username:'avatar-owner',password:'fixture'});
    const result=await client.syncCloudProfile(local);
    assert.deepEqual(calls,['GET','PUT','GET']);
    assert.equal(result.action,variant==='preserved'?'synced':'conflict');
    if(variant==='preserved'){
      assert.deepEqual(result.cloud.profile.avatarV2.pixelDecal,local.avatarV2.pixelDecal);
      assert.equal(client.linked,true);
    }else{
      assert.deepEqual(result.local.avatarV2.pixelDecal,local.avatarV2.pixelDecal);
      assert.equal(result.code,variant==='filtered'?'AVATAR_EXTENSIONS_NOT_PRESERVED':undefined);
      assert.equal(client.linked,false);
    }
  }
});
