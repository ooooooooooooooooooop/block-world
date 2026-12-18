import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { appBody } from './helpers/app-vm.mjs';
import { packRuntimePois, expandRuntimePois } from '../src/pois-slim.mjs';
import { createChunkedBuildingExteriorResolver } from '../src/building-exteriors.mjs';
import { buildHomeLivingCard, buildPrecinctActivityCard, buildTransitRideCard } from '../src/expansion-panels-ui.mjs';
import { createSourceModelKit } from '../src/source-model-sites.mjs';
import { createWorld } from '../src/world.mjs';

const appSource = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
const buildSource = readFileSync(new URL('../scripts/build.mjs', import.meta.url), 'utf8');
const indexHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const stylesCss = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const bodySource = appBody();

function makeVmContext(overrides = {}) {
  const noop = () => {};
  return {
    console,
    setTimeout: () => 0,
    clearTimeout: () => {},
    Promise,
    Set,
    Map,
    URL,
    Date,
    JSON,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Error,
    TypeError,
    Event,
    EventTarget,
    performance,
    URLSearchParams,
    document: { getElementById: () => null },
    createArrivalBannerTracker: () => ({ update() {} }),
    createExportLock: () => ({ lock: () => true, unlock() {} }),
    createUndergroundMapFocusState: () => ({}),
    createPlaySession: () => ({ panel: null, started: false, subscribe: () => noop }),
    createDialoguePicker: () => ({}),
    createEasterEggFeed: () => null,
    createActivityCoordinator: () => null,
    RENTAL_SHOPS: [],
    MILK_TEA_BRANDS: [],
    NOODLE_SHOPS: [],
    getLocale: () => 'zh-CN',
    setLocale: noop,
    t: s => s,
    localizedText: obj => obj.zh,
    syncStaticLocale: noop,
    formatCoins: n => `${n} 元`,
    expandRuntimePois,
    createChunkedBuildingExteriorResolver,
    ...overrides,
  };
}

function makeResponse({ ok = true, status = 200, body = {} } = {}) {
  return {
    ok,
    status,
    async json() {
      if (body instanceof Error) throw body;
      return body;
    },
  };
}

test('loadPoisJson prefers pois.runtime.json, falls back ONLY on 404, and throws on non-404/network/parse errors', async () => {
  const sampleCatalog = {
    schemaVersion: 1,
    records: [
      { id: 'poi-1', name: '五一广场', district: '天心区', category: 'landmark', x: 0, z: 0 },
      { id: 'poi-2', name: '橘子洲', district: '岳麓区', category: 'scenic', x: -1200, z: 300 },
    ],
  };
  const compactCatalog = packRuntimePois(sampleCatalog);

  // 1) 200 hit on pois.runtime.json -> expands losslessly without touching pois.json
  const requested1 = [];
  const ctx1 = makeVmContext({
    fetch: async url => {
      requested1.push(url);
      if (url === './data/pois.runtime.json') return makeResponse({ ok: true, status: 200, body: compactCatalog });
      throw new Error(`Unexpected fetch: ${url}`);
    },
  });
  const res1 = await runInNewContext(`${bodySource}; loadPoisJson();`, ctx1);
  assert.deepEqual(requested1, ['./data/pois.runtime.json']);
  assert.deepEqual(res1, sampleCatalog);

  // 2) 404 on pois.runtime.json -> falls back to ./data/pois.json
  const requested2 = [];
  const ctx2 = makeVmContext({
    fetch: async url => {
      requested2.push(url);
      if (url === './data/pois.runtime.json') return makeResponse({ ok: false, status: 404 });
      if (url === './data/pois.json') return makeResponse({ ok: true, status: 200, body: sampleCatalog });
      throw new Error(`Unexpected fetch: ${url}`);
    },
  });
  const res2 = await runInNewContext(`${bodySource}; loadPoisJson();`, ctx2);
  assert.deepEqual(requested2, ['./data/pois.runtime.json', './data/pois.json']);
  assert.deepEqual(res2, sampleCatalog);

  // 3) 500 on pois.runtime.json -> MUST throw, must NOT fall back
  const requested3 = [];
  const ctx3 = makeVmContext({
    fetch: async url => {
      requested3.push(url);
      return makeResponse({ ok: false, status: 500 });
    },
  });
  await assert.rejects(() => runInNewContext(`${bodySource}; loadPoisJson();`, ctx3), /500/);
  assert.deepEqual(requested3, ['./data/pois.runtime.json']);

  // 4) Network error -> MUST throw, must NOT fall back
  const requested4 = [];
  const ctx4 = makeVmContext({
    fetch: async url => {
      requested4.push(url);
      throw new Error('network-down');
    },
  });
  await assert.rejects(() => runInNewContext(`${bodySource}; loadPoisJson();`, ctx4), /network-down/);
  assert.deepEqual(requested4, ['./data/pois.runtime.json']);

  // 5) Malformed compact payload -> MUST throw
  const ctx5 = makeVmContext({
    fetch: async () => makeResponse({ ok: true, status: 200, body: { _runtimeCompactPois: 1, records: 'broken' } }),
  });
  await assert.rejects(() => runInNewContext(`${bodySource}; loadPoisJson();`, ctx5), /TypeError/);
});

test('loadBuildingExteriorsJson prefers chunked index, falls back on 404 to runtime then full, throws on 500', async () => {
  const sha = 'a'.repeat(64);
  const index = {
    schemaVersion: 1,
    units: 'metres',
    method: 'exposed-source-surfaces',
    coordinateStepMeters: 0.01,
    sourceSha256: sha,
    chunkKeys: ['0_0'],
  };

  // 1) 200 hit on index -> returns chunked config with lazy chunk loader
  const req1 = [];
  const ctx1 = makeVmContext({
    fetch: async url => {
      req1.push(url);
      if (url === './data/building-exteriors-index.json') return makeResponse({ ok: true, status: 200, body: index });
      if (url === './data/building-exteriors-chunks/0_0.json') return makeResponse({ ok: true, status: 200, body: { chunkKey: '0_0', records: [] } });
      throw new Error(`Unexpected fetch: ${url}`);
    },
  });
  const cfg = await runInNewContext(`${bodySource}; loadBuildingExteriorsJson();`, ctx1);
  assert.equal(cfg.__chunkedExteriorConfig, true);
  assert.deepEqual(cfg.index, index);
  assert.deepEqual(req1, ['./data/building-exteriors-index.json']);
  const chunkPayload = await cfg.loadChunkExteriors('0_0');
  assert.equal(chunkPayload.chunkKey, '0_0');
  assert.deepEqual(req1, ['./data/building-exteriors-index.json', './data/building-exteriors-chunks/0_0.json']);

  // 2) 404 on index & 404 on runtime -> falls back to building-exteriors.json
  const req2 = [];
  const ctx2 = makeVmContext({
    fetch: async url => {
      req2.push(url);
      if (url === './data/building-exteriors-index.json') return makeResponse({ ok: false, status: 404 });
      if (url === './data/building-exteriors.runtime.json') return makeResponse({ ok: false, status: 404 });
      if (url === './data/building-exteriors.json') return makeResponse({ ok: true, status: 200, body: { records: [] } });
      throw new Error(`Unexpected fetch: ${url}`);
    },
  });
  const fallback = await runInNewContext(`${bodySource}; loadBuildingExteriorsJson();`, ctx2);
  assert.deepEqual(fallback, { records: [] });
  assert.deepEqual(req2, [
    './data/building-exteriors-index.json',
    './data/building-exteriors.runtime.json',
    './data/building-exteriors.json',
  ]);

  // 3) 500 on index -> throws without fallback
  const req3 = [];
  const ctx3 = makeVmContext({
    fetch: async url => {
      req3.push(url);
      return makeResponse({ ok: false, status: 500 });
    },
  });
  await assert.rejects(() => runInNewContext(`${bodySource}; loadBuildingExteriorsJson();`, ctx3), /500/);
  assert.deepEqual(req3, ['./data/building-exteriors-index.json']);
});

test('createWorld invokes buildingExteriorResolver.ensureChunk in queue prepare and skips unlisted chunks with zero fetch', async t => {
  const gradient = { addColorStop() {} };
  const drawing = new Proxy({}, { get: (object, key) => object[key] ?? (() => gradient) });
  globalThis.document = { createElement: () => ({ getContext: () => drawing }) };
  t.after(() => { delete globalThis.document; });

  const terrain = { size: 128, resolution: 17, heights: Array(289).fill(10) };
  const manifest = {
    schemaVersion: 1,
    chunkSize: 128,
    start: { x: 44, z: 120 },
    chunks: {
      '0_0': {
        key: '0_0',
        ix: 0,
        iz: 0,
        terrain,
        roads: [{ id: 1, kind: 'residential', width: 12, walkable: true, points: [[44, 10, 12], [44, 10, 129]] }],
      },
    },
  };
  const canvas = { style: {}, ownerDocument: { defaultView: { innerWidth: 800, innerHeight: 600 } }, width: 800, height: 600 };
  const rendererFactory = () => ({
    shadowMap: {}, xr: { enabled: false }, capabilities: { getMaxAnisotropy: () => 1 },
    state: { buffers: { depth: { getReversed: () => false } } }, getRenderTarget: () => null,
    getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0, getClearColor: color => color.setHex(0),
    render() {}, setRenderTarget() {}, clearDepth() {}, setPixelRatio() {}, setSize() {}, dispose() {},
  });
  const sourceModelFactory = options => createSourceModelKit({
    ...options,
    loadModels: async () => ({ catalog: { models: [], sites: [] }, dispose() {} }),
  });

  const sha = 'b'.repeat(64);
  const loadedKeys = [];
  const index = {
    schemaVersion: 1,
    units: 'metres',
    method: 'exposed-source-surfaces',
    coordinateStepMeters: 0.01,
    sourceSha256: sha,
    chunkKeys: ['0_0'],
  };
  const resolverFactory = opts => createChunkedBuildingExteriorResolver({
    index,
    loadChunkExteriors: async key => {
      loadedKeys.push(key);
      return {
        schemaVersion: 1,
        units: 'metres',
        method: 'exposed-source-surfaces',
        coordinateStepMeters: 0.01,
        sourceSha256: sha,
        chunkKey: key,
        records: [],
      };
    },
  }, opts);

  const world = await createWorld({
    canvas,
    manifest,
    buildingSourceSha256: sha,
    buildingExteriorResolver: resolverFactory,
    rendererFactory,
    sourceModelFactory,
  });
  t.after(world.dispose);

  assert.deepEqual(loadedKeys, ['0_0'], 'only listed chunk 0_0 should be fetched via ensureChunk');

  // Verify unlisted chunk (-4_1) returns false immediately with zero loader calls
  const standalone = resolverFactory({
    resolveDimensions: () => ({ heightMeters: 10, minHeightMeters: 0, geometryTopMeters: 10 }),
    resolveBase: () => 0,
  });
  const before = loadedKeys.length;
  const hit = await standalone.ensureChunk('-4_1');
  assert.equal(hit, false);
  assert.equal(loadedKeys.length, before, 'unlisted chunk -4_1 must trigger zero network calls');
});

test('mountV7Overlays wires expansion panels on-demand without innerHTML or welcome screen pollution', async () => {
  class MiniEl {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.className = '';
      this.hidden = false;
      this.dataset = {};
      this.children = [];
      this.attributes = new Map();
      this._textContent = '';
    }
    set textContent(v) { this._textContent = String(v); }
    get textContent() { return this._textContent; }
    get firstChild() { return this.children[0] ?? null; }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    getAttribute(k) { return this.attributes.get(k); }
    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    removeChild(child) {
      const i = this.children.indexOf(child);
      if (i >= 0) this.children.splice(i, 1);
      child.parentNode = null;
    }
    replaceChildren(...nodes) {
      this.children = [];
      for (const n of nodes) this.appendChild(n);
    }
  }

  const body = new MiniEl('body');
  const welcome = new MiniEl('section');
  welcome.id = 'welcome';
  const doc = {
    body,
    createElement: tag => new MiniEl(tag),
    getElementById: id => (id === 'welcome' ? welcome : null),
  };
  const win = {};
  let boardBusCalled = 0;
  let drawDialectCalled = 0;
  let dynamicImportCount = 0;
  let bridgesLoadCount = 0;
  const ctx = makeVmContext({
    document: doc,
    window: win,
    applyHudEntryMap: () => {},
    buildPisTicker: null,
    buildEmoteWheel: null,
    EMOTES: [],
  });

  const vmBody = bodySource.replace(
    "import('./expansion-panels-ui.mjs')",
    '_importExpansionPanelsUi()',
  );
  runInNewContext(
    `${vmBody}
     const __bridges = {
       transit: {
         getSnapshot: () => ({ active: false, mode: 'none' }),
         boardBus: () => { _boardBusCalled(); return { ok: true }; },
         boardMetro: () => ({ ok: true }),
         skipToNextStop: () => ({ ok: true }),
         alight: async () => ({ ok: true }),
       },
       intercity: {
         getSnapshot: () => ({ activeMode: 'none', maglev: { status: 'idle' } }),
         startMaglevTrip: async () => ({ ok: true }),
       },
       homeLiving: {
         getHomeState: () => ({ mounted: true, homeId: 'wuyi-studio' }),
         getToysState: () => ({ dialect: null, chime: {}, spinner: {} }),
         drawDialectSlip: () => { _drawDialectCalled(); return { phrase: '霸得蛮' }; },
         pluckChime: () => ({}),
         spinSnackWheel: () => ({}),
         syncPlacements: () => {},
         toggleFurnitureInteraction: () => {},
       },
       precincts: {
         update: () => ({ nearestPrecinct: null }),
         shootBasketball: () => ({ ok: true }),
         runTrack400m: () => ({ ok: true }),
         quoteHospitalSupply: () => ({ ok: true, totalYuan: 5 }),
         triggerHospitalExperience: () => ({ ok: true }),
       },
     };
     world = {
       getState: () => ({ x: 0, z: 0 }),
       ensureExpansionBridgesLoaded: async () => { _bridgesLoaded(); return __bridges; },
       getExpansionBridges: () => __bridges,
     };
     mountV7Overlays();`,
    {
      ...ctx,
      _boardBusCalled: () => { boardBusCalled += 1; },
      _drawDialectCalled: () => { drawDialectCalled += 1; },
      _bridgesLoaded: () => { bridgesLoadCount += 1; },
      _importExpansionPanelsUi: async () => {
        dynamicImportCount += 1;
        return { buildHomeLivingCard, buildPrecinctActivityCard, buildTransitRideCard };
      },
    },
  );

  assert.equal(welcome.children.length, 0, '#welcome must remain untouched');
  assert.ok(win.__v7ExpansionPanels, 'window.__v7ExpansionPanels hook should be mounted');
  assert.equal(win.__v7ExpansionPanels.isOpen(), false, 'drawer must start hidden');
  assert.equal(dynamicImportCount, 0, 'expansion-panels-ui.mjs must not be loaded before opening drawer');
  assert.equal(bridgesLoadCount, 0, 'expansion bridges must not be loaded before opening drawer');

  const transitCard = await win.__v7ExpansionPanels.open('transit');
  assert.equal(dynamicImportCount, 1, 'opening drawer must dynamically import expansion-panels-ui.mjs once');
  assert.equal(bridgesLoadCount, 1, 'opening drawer must invoke ensureExpansionBridgesLoaded');
  assert.equal(win.__v7ExpansionPanels.isOpen(), true);
  assert.equal(win.__v7ExpansionPanels.getActiveKind(), 'transit');
  assert.ok(transitCard.className.includes('v7-exp-transit'));

  const homeCard = await win.__v7ExpansionPanels.open('home');
  assert.equal(dynamicImportCount, 1, 'subsequent drawer renders must reuse cached expansionPanelsUiPromise');
  assert.equal(win.__v7ExpansionPanels.getActiveKind(), 'home');
  assert.ok(homeCard.className.includes('v7-exp-home'));

  const precinctCard = await win.__v7ExpansionPanels.open('precinct');
  assert.equal(win.__v7ExpansionPanels.getActiveKind(), 'precinct');
  assert.ok(precinctCard.className.includes('v7-exp-precinct'));

  win.__v7ExpansionPanels.close();
  assert.equal(win.__v7ExpansionPanels.isOpen(), false);
  assert.equal(boardBusCalled, 0);
  assert.equal(drawDialectCalled, 0);
});

test('static checks: build.mjs writes pois.runtime.json, index.html drops pois.json preload, styles.css includes expansion panels, zero innerHTML/PointLight/rAF added in app.mjs', () => {
  assert.match(buildSource, /packRuntimePois/);
  assert.match(buildSource, /pois\.runtime\.json/);
  assert.equal(
    /<link[^>]+rel=["']preload["'][^>]+pois\.json/.test(indexHtml),
    false,
    'index.html must not preload full 1038KB pois.json',
  );
  assert.match(stylesCss, /\/\* V7:BEGIN expansion-panels \*\//);
  assert.match(stylesCss, /\.v7-exp-card\b/);
  assert.match(stylesCss, /\.v7-exp-drawer\b/);

  const overlaySlice = appSource.slice(
    appSource.indexOf('function mountV7Overlays()'),
    appSource.indexOf('let frameMetrics,frameScheduler,lastFrameChunk;'),
  );
  assert.equal(/innerHTML/i.test(overlaySlice), false, 'mountV7Overlays must not use innerHTML');
  assert.equal(/\bPointLight\b/.test(overlaySlice), false, 'mountV7Overlays must not use PointLight');
  assert.equal(/\brequestAnimationFrame\b/.test(overlaySlice), false, 'mountV7Overlays must not call requestAnimationFrame');
  assert.equal(
    /^\s*import\b[^;]*expansion-panels-ui\.mjs/m.test(appSource),
    false,
    'app.mjs must not statically import expansion-panels-ui.mjs at top level',
  );
  assert.match(appSource, /loadExpansionPanelsUi\s*\(\)/);
  assert.match(appSource, /import\(['"]\.\/expansion-panels-ui\.mjs['"]\)/);
  assert.match(appSource, /ensureExpansionBridgesLoaded/);
  assert.equal(
    /manifestPromise\.then\(prefetchSpawnChunk\)/.test(appSource),
    false,
    'boot() must not unconditionally prefetch manifest.start (-3_0.json) during welcome preview',
  );
  for (const lazyChunk of [
    'transit-ride-bridge',
    'home-living-bridge',
    'intercity-rail-bridge',
    'precinct-life-bridge',
    'expansion-panels-ui',
  ]) {
    assert.ok(
      buildSource.includes(lazyChunk),
      `scripts/build.mjs must exclude ${lazyChunk} from SW installUrls`,
    );
  }
});
