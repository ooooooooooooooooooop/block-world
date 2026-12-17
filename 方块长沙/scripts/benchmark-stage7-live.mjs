// Run after building dist: node scripts/benchmark-stage7-live.mjs
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createReadStream, existsSync} from 'node:fs';
import {mkdir, readFile, stat, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {dirname, extname, resolve, sep} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = resolve(root, 'dist');
const waveB12 = process.argv.includes('--wave-b1-2');
const waveB13 = process.argv.includes('--wave-b1-3');
const output = waveB13 ? resolve(tmpdir(),`changsha-wave-b1-3-${Date.now()}.json`) : waveB12 ? resolve(tmpdir(),`changsha-wave-b1-2-${Date.now()}.json`) :
  fileURLToPath(new URL('../../研究资料/artifacts/stage7-perf-baseline/report.json', import.meta.url));
const require = createRequire(import.meta.url);
const localCache = process.env.LOCALAPPDATA;
const cachedPlaywright = resolve(localCache ?? root, 'npm-cache/_npx/d259c73f2fdb5a35/node_modules/playwright');
const {chromium} = require(process.env.PLAYWRIGHT_PATH || (existsSync(cachedPlaywright) ? cachedPlaywright : 'playwright'));
const viewport = {width: 1280, height: 800};
const threeModule = '/vendor/three/three.module.js';
const entry = await readFile(resolve(dist, 'index.html'), 'utf8');
assert.ok(entry.includes(JSON.stringify(threeModule)));
const instrumentedEntry = entry.replace(JSON.stringify(threeModule), '"/__stage7_renderer.mjs"');
const types = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.json': 'application/json', '.geojson': 'application/json', '.css': 'text/css',
  '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
};
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/__stage7_renderer.mjs') {
      // Capture the live renderer once. Inherited render methods run unchanged.
      res.writeHead(200, {'Content-Type': 'text/javascript', 'Cache-Control': 'no-store'});
      res.end(`export * from '${threeModule}';
import {WebGLRenderer as RealRenderer} from '${threeModule}';
export class WebGLRenderer extends RealRenderer {
  constructor(options) {
    super(options);
    if (options?.canvas?.id === 'world') globalThis.__stage7Renderer = this;
  }
}`);
      return;
    }
    if (url.pathname === '/' && url.searchParams.has('stage7')) {
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store'});
      res.end(instrumentedEntry);
      return;
    }
    const path = resolve(dist, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if (!path.startsWith(dist + sep)) return res.writeHead(403).end();
    const file = await stat(path);
    if (!file.isFile()) return res.writeHead(404).end();
    res.writeHead(200, {'Content-Type': types[extname(path)] || 'application/octet-stream',
      'Content-Length': file.size, 'Cache-Control': 'max-age=3600'});
    const stream = createReadStream(path);
    res.on('close', () => stream.destroy());
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  } catch {
    res.writeHead(404).end();
  }
});

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = p => Number(sorted[Math.ceil(p * sorted.length) - 1].toFixed(2));
  return {min: at(1 / sorted.length), p50: at(.5), p95: at(.95), max: at(1)};
}

// --resume-cold resumes scene measurements from a matching 20-sample receipt.
const resumeCold = process.argv.includes('--resume-cold');
const checkpoint = resumeCold ? JSON.parse(await readFile(output, 'utf8')) : null;
const report = {
  status: 'running', startedAt: new Date().toISOString(), viewport, deviceScaleFactor: 1,
  revision: execFileSync('git', ['rev-parse', 'HEAD'], {cwd: root, encoding: 'utf8'}).trim(),
  buildInfo: JSON.parse(await readFile(resolve(dist, 'build-info.json'), 'utf8')),
  methodology: {
    startup: 'Playwright goto to first observed rendered frame with welcome visible and valid initial chunk, plus separately timed neighborhood completion. Fresh browser context per sample; same browser process and OS file cache.',
    renderer: 'HTTP import-map wrapper exposes real Three.js renderer instance; no changes to app files, scene, shaders, or render methods.',
    frames: 'Nearest-rank percentile. 120 foreground rAF intervals after streaming and 30 settling frames, normal game loop, first-person view; Three.js counters from the same frames.',
    memory: 'Three.js resource counts and CDP JSHeapUsedSize, not VRAM bytes. Unforced GC; compare same site at cycle boundaries. Same-document cycles allow natural LRU eviction. Reloads are measured separately.',
  },
  thresholds: {startupP95Ms: waveB13 ? 4000 : 15000, neighborhoodP95Ms: 9500, frameP95Ms: 33.3},
  browserProbes: [], coldStartup: [], hotspots: [], roamCycles: [], reloads: [], errors: [],
};
let browser;
let stage = 'probe';
let heapSampler, pendingHeapSample;
if(waveB12){
  report.methodology.memory += ' CDP samples every 100 ms during all ten same-document rounds, plus all stop snapshots.';
  console.log('Report',output);
}

async function save() {
  await mkdir(dirname(output), {recursive: true});
  await writeFile(output, JSON.stringify(report, null, 2) + '\n', 'utf8');
}

function observe(page) {
  const record = (kind, message) => report.errors.push({stage, kind, message});
  page.on('pageerror', error => record('pageerror', error.message));
  page.on('console', message => {
    if (message.type() === 'error') record('console', message.text());
    else if (/WebGL|CONTEXT_LOST|GL_INVALID/i.test(message.text())) record('WebGL warning', message.text());
  });
  page.on('crash', () => record('crash', 'Chromium page crashed'));
  page.on('response', res => {
    if (res.status() >= 400) record('HTTP', `${res.status()} ${new URL(res.url()).pathname}`);
  });
}

async function rendererIdentity(page, inGame) {
  return page.evaluate(inGame => {
    const canvas = inGame ? document.querySelector('#world') : document.createElement('canvas');
    const gl = inGame ? window.__stage7Renderer.getContext() : canvas.getContext('webgl2');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    return {
      webgl2: gl instanceof WebGL2RenderingContext,
      vendor: ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : null,
      renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null,
      version: gl?.getParameter(gl.VERSION) ?? null,
    };
  }, inGame);
}

function isHardware(identity) {
  return identity.webgl2 && Boolean(identity.renderer) &&
    !/swiftshader|software|llvmpipe|warp|basic render|lavapipe/i.test(identity.renderer);
}

async function selectBrowser() {
  const candidates = [...new Set([
    process.env.CHROMIUM_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    chromium.executablePath(),
  ].filter(path => path && existsSync(path)))];
  async function probe(executablePath, headless, args, softwareAllowed = false) {
    const row = {executablePath, headless, args};
    report.browserProbes.push(row);
    let candidate;
    let selected = false;
    try {
      candidate = await chromium.launch({executablePath, headless, args, timeout: 30000});
      const page = await candidate.newPage();
      row.identity = await rendererIdentity(page, false);
      await page.close();
      selected = isHardware(row.identity) || (softwareAllowed && row.identity.webgl2);
      if (selected) {
        report.environment = {...row, browserVersion: candidate.version(), hardwareWebGL2: isHardware(row.identity)};
        return candidate;
      }
    } catch (error) {
      row.error = error.message.slice(0, 2000);
    } finally {
      if (!selected) await candidate?.close();
    }
    return null;
  }
  for (const headless of [true, false]) {
    for (const path of candidates) {
      const found = await probe(path, headless, ['--use-gl=angle', '--use-angle=d3d11', '--disable-software-rasterizer']);
      if (found) return found;
    }
  }
  for (const path of candidates) {
    const found = await probe(path, true, ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'], true);
    if (found) return found;
  }
  throw Error('No Chromium candidate provided WebGL2');
}

async function measureColdVisit(page, url) {
  await page.addInitScript(() => {
    performance.setResourceTimingBufferSize(4096);
    let first, expected;
    function milestone(timestamp) {
      const entries = [...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')];
      const transferSize = entries.reduce((total, resource) =>
        total + (resource.responseEnd > 0 && resource.responseEnd <= timestamp ? resource.transferSize : 0), 0);
      return {ms: timestamp, transferSize};
    }
    function observeFrame() {
      const timestamp = performance.now();
      const game = window.__game;
      const welcome = document.querySelector('#welcome');
      const render = window.__stage7Renderer?.info.render;
      if (game && welcome?.dataset.bootState === 'ready' && !welcome.hidden &&
          welcome.getClientRects().length && render?.frame > 0 && render.calls > 0) {
        const state = game.world.getTravelState();
        const loaded = game.world.getVisibleSurfaceEvidence();
        if (!state.blocked && Number.isFinite(state.y) && loaded.length > 0) {
          if (!first) {
            const {chunkSize, start, chunks} = game.manifest;
            const x = Math.floor(start.x / chunkSize), z = Math.floor(start.z / chunkSize);
            if (!loaded.some(chunk => chunk.owner === `${x}_${z}`)) {
              requestAnimationFrame(observeFrame);
              return;
            }
            expected = [];
            for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
              const key = `${x + dx}_${z + dz}`;
              if (chunks[key]) expected.push(key);
            }
            first = milestone(timestamp);
            window.__stage7First = first;
          }
          const committed = performance.getEntriesByName('city-welcome-neighborhood-ready','mark')[0];
          if (committed && expected.every(key => loaded.some(chunk => chunk.owner === key))) {
            const neighborhood = milestone(committed.startTime);
            window.__stage7Cold = {
              firstFrameMs: first.ms, neighborhoodMs: neighborhood.ms, observedAfterCommitMs: timestamp, expectedChunks: expected,
              firstFrameTransferSize: first.transferSize, neighborhoodTransferSize: neighborhood.transferSize,
            };
            return;
          }
        }
      }
      requestAnimationFrame(observeFrame);
    }
    requestAnimationFrame(observeFrame);
  });
  const navigation = await page.goto(url, {waitUntil: 'commit'});
  assert.equal(navigation.status(), 200);
  const timing = await page.waitForFunction(() => window.__stage7Cold, null, {timeout: 25000}).catch(async cause => {
    const state = await page.evaluate(() => ({
      boot: document.querySelector('#welcome')?.dataset.bootState,
      welcomeHidden: document.querySelector('#welcome')?.hidden,
      first: window.__stage7First,
      render: window.__stage7Renderer?.info.render,
      state: window.__game?.world.getTravelState(),
      loaded: window.__game?.world.getVisibleSurfaceEvidence().map(chunk => chunk.owner),
    }));
    throw new Error('Cold visit did not complete: ' + JSON.stringify(state), {cause});
  });
  try {
    const row = await timing.jsonValue();
    assert.ok(row.firstFrameTransferSize > 0 && row.neighborhoodTransferSize >= row.firstFrameTransferSize);
    return row;
  } finally {
    await timing.dispose();
  }
}

async function ready(page, navigate) {
  const from = performance.now();
  const navigation = await navigate();
  assert.equal(navigation.status(), 200);
  const firstFrame = await page.waitForFunction(() => {
    const state = window.__game?.world.getState();
    const render = window.__stage7Renderer?.info.render;
    return state?.activeChunks > 0 && !state.blocked &&
      !document.querySelector('#welcome').hidden && render?.frame > 0 && render.calls > 0;
  }, null, {timeout: 150000});
  await firstFrame.dispose();
  const firstFrameMs = performance.now() - from;
  const neighborhood = await page.waitForFunction(() => !window.__game.world.getState().loading,
    null, {timeout: 150000});
  await neighborhood.dispose();
  return {firstFrameMs: Math.round(firstFrameMs), neighborhoodMs: Math.round(performance.now() - from)};
}

async function settle(page) {
  const handle = await page.waitForFunction(() => !window.__game.world.getState().loading,
    null, {timeout: 150000});
  await handle.dispose();
  await page.evaluate(() => new Promise(resolve => {
    let frames = 30;
    function tick() {
      if (--frames === 0) resolve();
      else requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }));
}

const sites = [
  {name: '五一广场', kind: 'start'},
  {name: '杜甫江阁', observation: 'dufu-pavilion:observation', poi: 'cs-prd-8fd28c3acb'},
  {name: '橘子洲青年雕塑', owner: '-5_3', path: 'orange-isle:sculpture:arrival', end: -1, poi: 'cs-prd-65a73941e5'},
  {name: '岳麓书院', owner: '-7_1', path: 'academy-axis:axis-tour', end: 0, poi: 'cs-prd-4612f9c845'},
  {name: '洋湖白鹭塔', owner: '-8_7', path: 'yanghu-egret-tower:source-front-approach', end: -1, compound: 'yanghu-egret-tower'},
  {name: '梅溪湖城市岛', owner: '-12_1', path: 'meixi-city-island:public-entry', end: -1, compound: 'meixi-city-island'},
  {name: '湖南省植物园北门', owner: '2_9', path: 'botanical-north-gate:north-public-entry', end: -1, compound: 'botanical-north-gate'},
];

async function move(page, site, previousPose) {
  const pose = await page.evaluate(async ({site, previousPose}) => {
    const {world, manifest, pois} = window.__game;
    if (previousPose) {
      if (!await world.restore(previousPose)) throw Error('Previously verified pose failed: ' + site.name);
      return previousPose;
    }
    if (site.kind === 'start') {
      const {x, z, yaw, pitch} = world.getState();
      return {x, z, yaw, pitch};
    }
    if (site.observation) {
      const {CITY_ITINERARIES} = await import('/src/itineraries.mjs');
      const {destination} = CITY_ITINERARIES.flatMap(route => route.stops)
        .find(stop => stop.observationId === site.observation);
      const {x, y, z} = destination.world;
      const target = pois.find(p => p.id === site.poi).world;
      const pose = {x, y, z, yaw: Math.atan2(target.x - x, -(target.z - z)), pitch: .12};
      if (!await world.restore(pose)) throw Error('Observation pose failed: ' + site.observation);
      return pose;
    }
    const [x, z] = site.owner.split('_').map(index => (Number(index) + .5) * manifest.chunkSize);
    await world.restore({x, z});
    const connection = world.getWalkConnectionEvidence().records.find(r => r.id === site.path && r.owner === site.owner);
    if (!connection) throw Error('Missing loaded connection: ' + site.path);
    const point = connection.points.at(site.end);
    const {SCENIC_COMPOUNDS} = site.compound ? await import('/src/scenic-compounds-data.mjs') : {};
    const frame = SCENIC_COMPOUNDS?.sites.find(s => s.id === site.compound)?.frame;
    const target = pois.find(p => p.id === site.poi)?.world ??
      (frame?.centre ? {x: frame.centre[0], z: frame.centre[1]} : null);
    const next = connection.points.at(site.end === 0 ? 1 : -2);
    const aim = target?.x != null ? target : next;
    const pose = {x: point.x, y: point.y, z: point.z,
      yaw: Math.atan2(aim.x - point.x, -(aim.z - point.z)),
      pitch: site.compound === 'yanghu-egret-tower' ? .22 : -.02};
    if (!await world.restore(pose)) throw Error('Connection pose failed: ' + site.path + ' ' + JSON.stringify(pose));
    return pose;
  }, {site, previousPose});
  await settle(page);
  return pose;
}

async function sample(page, count) {
  return page.evaluate(count => new Promise(resolve => {
    const renderer = window.__stage7Renderer;
    const samples = [];
    let previous;
    function tick(timestamp) {
      const {calls, triangles, frame} = renderer.info.render;
      const {geometries, textures} = renderer.info.memory;
      if (previous !== undefined) samples.push({ms: timestamp - previous, calls, triangles, geometries, textures, frame});
      if (samples.length === count) resolve(samples);
      else requestAnimationFrame(tick);
      previous = timestamp;
    }
    requestAnimationFrame(tick);
  }), count);
}

async function snapshot(page, cdp) {
  const metrics = await cdp.send('Performance.getMetrics');
  return {
    ...(await page.evaluate(() => {
      const renderer = window.__stage7Renderer;
      const gl = renderer.getContext();
      const state = window.__game.world.getState();
      return {
        ...renderer.info.memory, activeChunks: state.activeChunks, loading: state.loading,
        loadedChunkKeys: window.__game.world.getVisibleSurfaceEvidence().map(entry => entry.owner).sort(),
        canvas: {width: gl.drawingBufferWidth, height: gl.drawingBufferHeight}, quality: window.__game.world.getQuality(),
        shadows: renderer.shadowMap.enabled,
        frame: renderer.info.render.frame, webglError: gl.getError(), contextLost: gl.isContextLost(),
      };
    })),
    jsHeapUsedSizeBytes: metrics.metrics.find(metric => metric.name === 'JSHeapUsedSize')?.value ?? null,
  };
}

try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/?stage7`;
  browser = await selectBrowser();
  console.log('GPU', report.environment.identity.renderer);
  if(waveB13)console.log('Report',output);
  if (checkpoint) {
    assert.equal(checkpoint.coldStartup.length, 20);
    assert.equal(checkpoint.revision, report.revision);
    assert.deepEqual(checkpoint.buildInfo, report.buildInfo);
    assert.deepEqual(checkpoint.viewport, report.viewport);
    for (const key of ['identity', 'browserVersion', 'executablePath', 'headless', 'args']) {
      assert.deepEqual(checkpoint.environment[key], report.environment[key], key);
    }
    report.coldStartedAt = checkpoint.coldStartedAt ?? checkpoint.startedAt;
    report.coldStartup = checkpoint.coldStartup;
    report.errors.push(...checkpoint.errors.filter(row => row.stage.startsWith('cold-')));
    report.environment.gameIdentity = checkpoint.environment.gameIdentity;
    report.environment.hardwareWebGL2 = isHardware(report.environment.gameIdentity);
  }
  for (let run = report.coldStartup.length + 1; !waveB12 && run <= 20; run++) {
    stage = `cold-${run}`;
    const context = await browser.newContext({viewport, serviceWorkers: 'block'});
    try {
      const page = await context.newPage();
      observe(page);
      const timing = waveB13 ? await measureColdVisit(page, url) : await ready(page, () => page.goto(url, {waitUntil: 'commit'}));
      const row = {run, ...timing};
      if (run === 1) {
        report.environment.gameIdentity = await rendererIdentity(page, true);
        report.environment.hardwareWebGL2 = isHardware(report.environment.gameIdentity);
      }
      report.coldStartup.push(row);
      console.log(stage, row.firstFrameMs, row.neighborhoodMs);
    } finally {
      await context.close();
      await save();
    }
  }
  if (!waveB12) {
    report.startupStats = stats(report.coldStartup.map(row => row.firstFrameMs));
    report.neighborhoodStats = stats(report.coldStartup.map(row => row.neighborhoodMs));
  }
  if (waveB13) {
    report.transferSize = Object.fromEntries(['firstFrame', 'neighborhood'].map(key => {
      const bytes = report.coldStartup.map(row => row[key + 'TransferSize']);
      return [key, {bytes: stats(bytes), MiB: stats(bytes.map(value => value / 1024**2))}];
    }));
    report.methodology.startup = 'Navigation time origin to rAF observation after the first real render with a visible welcome and valid spawn, then to the application mark at completion of all 3x3 manifest chunk commits, cross-checked against entry keys. Fresh BrowserContext, Service Worker blocked. Cumulative navigation and completed resource transferSize at each milestone, including response headers. Same browser process and OS cache.';
  }
  const context = await browser.newContext({viewport, serviceWorkers: 'block'});
  const page = await context.newPage();
  observe(page);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Performance.enable');
  stage = 'hotspot-setup';
  await ready(page, () => page.goto(url, {waitUntil: 'commit'}));
  const gameIdentity = await rendererIdentity(page,true);
  if (waveB12) report.environment.gameIdentity = gameIdentity;
  else assert.deepEqual(gameIdentity, report.environment.gameIdentity);
  await page.locator('#start-button').click();
  await page.evaluate(() => window.__game.world.setCameraMode('first'));
  if (waveB12 || waveB13) await page.evaluate(() => window.__game.world.setQuality('medium'));
  const poses = new Map();
  for (const site of sites.slice(0, waveB12 || waveB13 ? 1 : 5)) {
    stage = site.name;
    const pose = await move(page, site);
    poses.set(site.name, pose);
    const frames = await sample(page, 120);
    const frameMs = stats(frames.map(row => row.ms));
    const row = {site, pose, frameMs,
      calls: stats(frames.map(row => row.calls)), triangles: stats(frames.map(row => row.triangles)),
      rendererFramesAdvanced: frames.at(-1).frame - frames[0].frame,
      end: await snapshot(page, cdp), frames};
    assert.ok(row.rendererFramesAdvanced >= 115, 'Too few game frames during rAF sampling');
    report.hotspots.push(row);
    console.log(stage, frameMs, row.calls, row.triangles, row.end.jsHeapUsedSizeBytes);
    await save();
  }
  const itinerary = [sites[1], sites[3], sites[5], sites[6], sites[0]];
  if (waveB12) {
    report.roamHeapSamples = 0;
    report.roamHeapPeakBytes = 0;
    heapSampler = setInterval(() => {
      if (pendingHeapSample) return;
      const requestedStage=stage;
      pendingHeapSample = cdp.send('Performance.getMetrics').then(({metrics})=>{
        const heap = metrics.find(metric=>metric.name==='JSHeapUsedSize');
        if (!heap) return;
        report.roamHeapSamples++;
        if(heap.value>report.roamHeapPeakBytes){
          report.roamHeapPeakBytes=heap.value;
          report.intervalHeapPeak={requestedStage,receivedStage:stage,bytes:heap.value};
        }
      },error=>report.errors.push({stage,kind:'heap sample',message:error.message}))
        .finally(()=>{pendingHeapSample=null;});
    },100);
  }
  for (let run = 1; !waveB13 && run <= 10; run++) {
    const cycle = {run, stops: []};
    report.roamCycles.push(cycle);
    for (const site of itinerary) {
      stage = `roam-${run}-${site.name}`;
      const errorsBefore = report.errors.length;
      const pose = await move(page, site, poses.get(site.name));
      poses.set(site.name, pose);
      cycle.stops.push({site: site.name, pose, ...await snapshot(page, cdp),
        diagnosticEvents: report.errors.length - errorsBefore});
    }
    console.log('roam', run, cycle.stops.at(-1));
    await save();
  }
  clearInterval(heapSampler);
  await pendingHeapSample;
  if (waveB12) report.roamHeapPeakBytes = Math.max(report.roamHeapPeakBytes,
    ...report.roamCycles.flatMap(cycle=>cycle.stops.map(stop=>stop.jsHeapUsedSizeBytes)));
  for (let run = 1; !waveB12 && !waveB13 && run <= 10; run++) {
    stage = `reload-${run}`;
    const errorsBefore = report.errors.length;
    const timing = await ready(page, () => page.reload({waitUntil: 'commit'}));
    await page.locator('#start-button').click();
    await settle(page);
    const row = {run, ...timing, ...await snapshot(page, cdp),
      diagnosticEvents: report.errors.length - errorsBefore};
    report.reloads.push(row);
    console.log(stage, row.geometries, row.textures, row.jsHeapUsedSizeBytes, row.webglError);
    await save();
  }
  await context.close();
  const wuyi = report.hotspots[0];
  if (waveB13) {
    assert.equal(wuyi.end.quality,'medium');
    assert.equal(wuyi.end.shadows,true);
    report.lowHotspots=[];
    for (const size of [viewport, {width: 390, height: 844}]) {
      stage = `low-${size.width}x${size.height}`;
      const lowContext = await browser.newContext({viewport: size, serviceWorkers: 'block'});
      try {
        const lowPage = await lowContext.newPage();
        observe(lowPage);
        await ready(lowPage, () => lowPage.goto(url, {waitUntil: 'commit'}));
        await lowPage.locator('#start-button').click();
        await lowPage.evaluate(() => {
          window.__game.world.setQuality('low');
          window.__game.world.setCameraMode('first');
        });
        await move(lowPage, sites[0]);
        const frames = await sample(lowPage, 120);
        assert.ok(frames.at(-1).frame - frames[0].frame >= 115);
        const lowCdp = await lowContext.newCDPSession(lowPage);
        await lowCdp.send('Performance.enable');
        const end = await snapshot(lowPage, lowCdp);
        assert.equal(end.quality, 'low');
        assert.equal(end.shadows, false);
        report.lowHotspots.push({viewport: size, frameMs: stats(frames.map(row => row.ms)), end, frames});
        await save();
      } finally {
        await lowContext.close();
      }
    }
  }
  report.gates = waveB13 ? {
    rtx5080: report.environment.hardwareWebGL2 && /RTX 5080\b/i.test(report.environment.gameIdentity.renderer),
    startup: report.startupStats.p95 < report.thresholds.startupP95Ms,
    neighborhood: report.neighborhoodStats.p95 < report.thresholds.neighborhoodP95Ms,
    lowFrames: report.lowHotspots.every(row => row.frameMs.p95 <= report.thresholds.frameP95Ms),
    calls: wuyi.calls.p50 <= 500 && wuyi.calls.p95 <= 650,
    triangles: wuyi.triangles.p95 <= 2_000_000,
  } : waveB12 ? {
    calls:wuyi.calls.p50<=500&&wuyi.calls.p95<=650, triangles:wuyi.triangles.p95<=2_000_000,
    roamHeap:report.roamHeapPeakBytes<1024**3,
  } : {hardwareWebGL2: report.environment.hardwareWebGL2,
    startup: report.startupStats.p95 <= report.thresholds.startupP95Ms,
    hotspots: report.hotspots.every(row => row.frameMs.p95 <= report.thresholds.frameP95Ms)};
  const stableSamples = [...(report.lowHotspots??[]).map(row => row.end), ...report.hotspots.map(row => row.end), ...report.roamCycles.flatMap(row => row.stops), ...report.reloads];
  report.diagnostics = {
    consoleErrors: report.errors.filter(row => row.kind === 'console').length,
    pageErrors: report.errors.filter(row => row.kind === 'pageerror').length,
    httpErrors: report.errors.filter(row => row.kind === 'HTTP').length,
    webglWarnings: report.errors.filter(row => row.kind.includes('WebGL')).length,
    webglErrorSamples: stableSamples.filter(row => row.webglError !== 0).length,
    lostContextSamples: stableSamples.filter(row => row.contextLost).length,
  };
  report.status = 'completed';
  if (waveB13) {
    console.log('Wave B1-3', report.gates);
    if (Object.values(report.gates).some(passed=>!passed)) process.exitCode=1;
  }
  if (waveB12) {
    assert.equal(wuyi.end.quality,'medium');
    assert.equal(wuyi.end.shadows,true);
    assert.ok(report.roamHeapSamples>0);
    console.log('Wave B1-2',report.gates,'peak GiB',report.roamHeapPeakBytes/1024**3);
    if (Object.values(report.gates).some(passed=>!passed)) process.exitCode=1;
  }
} catch (error) {
  report.status = 'incomplete';
  report.failure = {stage, message: error.stack};
  console.error(report.failure);
  process.exitCode = 1;
} finally {
  clearInterval(heapSampler);
  try {
    await browser?.close();
  } finally {
    await new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    });
    report.finishedAt = new Date().toISOString();
    await save();
  }
}
