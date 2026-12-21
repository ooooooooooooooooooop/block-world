import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  createChunkedHeightEvidenceResolver,
  expandRuntimeHeightEvidence,
} from '../src/building-dimensions.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appSrc = readFileSync(path.join(ROOT, 'src', 'app.mjs'), 'utf8');

function extractBootBody(src) {
  const start = src.indexOf('async function boot(){');
  assert.ok(start >= 0, 'Expected async function boot() in src/app.mjs');
  return src.slice(start);
}

test('WP-P31 #1: app.mjs wires setLocaleAsync callbacks in chooseLocale and boot startup', () => {
  assert.match(
    appSrc,
    /import\s*\{[^}]*\bsetLocaleAsync\b[^}]*\}\s*from\s*['"]\.\/i18n\.mjs['"]/,
    'app.mjs must import setLocaleAsync from ./i18n.mjs',
  );

  const chooseMatch = appSrc.match(/function chooseLocale\(value\)\s*\{[\s\S]*?\n\}/);
  assert.ok(chooseMatch, 'Expected chooseLocale(value) in app.mjs');
  const chooseBody = chooseMatch[0];
  assert.match(chooseBody, /setLocaleAsync\s*\(\s*value\s*,/, 'chooseLocale must invoke setLocaleAsync with callback');
  assert.match(chooseBody, /syncLocale\s*\(\s*\)/, 'chooseLocale callback must refresh UI via syncLocale()');
  assert.doesNotMatch(chooseBody, /\bsetLocale\s*\(/, 'chooseLocale must not rely on fire-and-forget setLocale()');

  const bootBody = extractBootBody(appSrc);
  assert.match(
    bootBody,
    /setLocaleAsync\s*\(\s*initialLocale\s*,[\s\S]*?syncLocale\s*\(\s*\)/,
    'boot() must refresh UI via setLocaleAsync callback when readLocale() is en',
  );
});

test('WP-P31 #1 behavioral: deferred setLocaleAsync("en") callback resolves real English ("Settings")', async () => {
  globalThis.__I18N_DEFER_LOAD__ = true;
  try {
    const modUrl = pathToFileURL(path.join(ROOT, 'src', 'i18n.mjs')).href + '?p31-locale=' + Date.now();
    const i18n = await import(modUrl);

    assert.equal(i18n.isLocaleLoaded('en'), false);
    const observed = [];
    const localeResult = await i18n.setLocaleAsync('en', () => {
      observed.push(i18n.t('设置'));
    });

    assert.equal(localeResult, 'en');
    assert.equal(i18n.isLocaleLoaded('en'), true);
    assert.deepEqual(observed, ['Settings']);
    assert.notEqual(observed[0], '设置');
  } finally {
    delete globalThis.__I18N_DEFER_LOAD__;
  }
});

test('WP-P31 #2: app.mjs wires building-height-evidence-index.json + createChunkedHeightEvidenceResolver with strict 404-only fallback', async () => {
  assert.match(
    appSrc,
    /import\s*\{[^}]*\bcreateChunkedHeightEvidenceResolver\b[^}]*\}\s*from\s*['"]\.\/building-dimensions\.mjs['"]/,
    'app.mjs must import createChunkedHeightEvidenceResolver',
  );
  assert.match(appSrc, /\.\/data\/building-height-evidence-index\.json/);
  assert.match(appSrc, /createChunkedHeightEvidenceResolver\s*\(\s*\{/);
  assert.match(appSrc, /createWorld\s*\(\s*\{[^\n]*buildingHeightEvidenceResolver/);

  const fnMatch = appSrc.match(/const loadHeightEvidenceJson=async\(\)=>\{[\s\S]*?\n\};/);
  assert.ok(fnMatch, 'Expected loadHeightEvidenceJson helper in app.mjs');

  const buildLoader = (fetchImpl) => {
    const loadJson = async (reqPath) => {
      const r = await fetchImpl(reqPath);
      if (!r.ok) throw new Error(`${reqPath} 读取失败 (${r.status})`);
      return r.json();
    };
    return new Function('fetch', 'loadJson', 'expandRuntimeHeightEvidence', `${fnMatch[0]}\nreturn loadHeightEvidenceJson;`)(
      fetchImpl,
      loadJson,
      expandRuntimeHeightEvidence,
    );
  };

  const sampleSha = 'a'.repeat(64);
  const sampleIndex = {
    schemaVersion: 1,
    units: 'metres',
    method: 'external-height-estimate',
    sourceSha256: sampleSha,
    provider: 'test-provider',
    chunkKeys: ['-4_1'],
  };
  const sampleChunk = {
    _runtimeCompact: 1,
    chunkKey: '-4_1',
    schemaVersion: 1,
    units: 'metres',
    method: 'external-height-estimate',
    sourceSha256: sampleSha,
    provider: 'test-provider',
    entries: {
      'way/1001': [42.5, 1.2, 0.91],
    },
  };

  // 1) Index 200 -> returns chunked config, zero fallback requests, resolver loads chunk on demand
  const callsIndex = [];
  const loadIndex = buildLoader(async (reqPath) => {
    callsIndex.push(reqPath);
    if (reqPath === './data/building-height-evidence-index.json') {
      return { ok: true, status: 200, json: async () => sampleIndex };
    }
    if (reqPath === './data/building-height-evidence-chunks/-4_1.json') {
      return { ok: true, status: 200, json: async () => sampleChunk };
    }
    return { ok: false, status: 404 };
  });
  const chunkedCfg = await loadIndex();
  assert.equal(chunkedCfg.__chunkedHeightEvidenceConfig, true);
  assert.deepEqual(callsIndex, ['./data/building-height-evidence-index.json']);

  const resolver = createChunkedHeightEvidenceResolver({
    index: chunkedCfg.index,
    loadChunkHeightEvidence: chunkedCfg.loadChunkHeightEvidence,
  });
  assert.equal(resolver.index.sourceSha256, sampleSha);
  assert.equal(await resolver.ensureChunk('-4_1'), true);
  assert.equal(resolver.getEntry('way/1001')?.heightMeters, 42.5);
  assert.deepEqual(callsIndex, [
    './data/building-height-evidence-index.json',
    './data/building-height-evidence-chunks/-4_1.json',
  ]);

  // 2) Index 404 -> falls back to runtime JSON
  const callsRuntime = [];
  const loadRuntime = buildLoader(async (reqPath) => {
    callsRuntime.push(reqPath);
    if (reqPath.endsWith('-index.json')) return { ok: false, status: 404 };
    return {
      ok: true,
      status: 200,
      json: async () => ({
        _runtimeCompact: 1,
        schemaVersion: 1,
        units: 'metres',
        method: 'external-height-estimate',
        sourceSha256: sampleSha,
        provider: 'test-provider',
        entries: {},
      }),
    };
  });
  const runtimeRes = await loadRuntime();
  assert.deepEqual(callsRuntime, [
    './data/building-height-evidence-index.json',
    './data/building-height-evidence.runtime.json',
  ]);
  assert.equal(runtimeRes.schemaVersion, 1);

  // 3) Index 404 + runtime 404 -> falls back to full JSON
  const callsFull = [];
  const loadFull = buildLoader(async (reqPath) => {
    callsFull.push(reqPath);
    if (reqPath.endsWith('-index.json') || reqPath.endsWith('.runtime.json')) {
      return { ok: false, status: 404 };
    }
    return { ok: true, status: 200, json: async () => ({ schemaVersion: 1, entries: {} }) };
  });
  await loadFull();
  assert.deepEqual(callsFull, [
    './data/building-height-evidence-index.json',
    './data/building-height-evidence.runtime.json',
    './data/building-height-evidence.json',
  ]);

  // 4) Index 500 -> rejects immediately, NO fallback
  const calls500 = [];
  const load500 = buildLoader(async (reqPath) => {
    calls500.push(reqPath);
    return { ok: false, status: 500 };
  });
  await assert.rejects(() => load500(), /500/);
  assert.deepEqual(calls500, ['./data/building-height-evidence-index.json']);

  // 5) Network error -> rejects immediately, NO fallback
  const callsNet = [];
  const loadNet = buildLoader(async (reqPath) => {
    callsNet.push(reqPath);
    throw new TypeError('Failed to fetch');
  });
  await assert.rejects(() => loadNet(), /Failed to fetch/);
  assert.deepEqual(callsNet, ['./data/building-height-evidence-index.json']);

  // 6) JSON parse error -> rejects immediately, NO fallback
  const callsBadJson = [];
  const loadBadJson = buildLoader(async (reqPath) => {
    callsBadJson.push(reqPath);
    return { ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token'); } };
  });
  await assert.rejects(() => loadBadJson(), SyntaxError);
  assert.deepEqual(callsBadJson, ['./data/building-height-evidence-index.json']);
});

test('WP-P31 #3: boot() schedules first 3D welcome frame before backgroundSystemsPromise (bindEconomy/audio/hud/overlays)', () => {
  const bootBody = extractBootBody(appSrc);

  const idxDrive = bootBody.indexOf('world=await driveStartupFrames(');
  const idxBind = bootBody.indexOf('bind();');
  const idxTick = bootBody.indexOf('scheduleTick();');
  const idxBgPromise = bootBody.indexOf('backgroundSystemsPromise=(async()=>{');
  const idxBindEconomy = bootBody.indexOf('await bindEconomy();');
  const idxReleaseGarage = bootBody.indexOf('await releaseStaleGarageVehicles();');
  const idxAudio = bootBody.indexOf('audio=createCityAudio(');
  const idxHud = bootBody.indexOf('await ensureGameplayHud();');
  const idxOverlays = bootBody.indexOf('mountV7Overlays();');

  assert.ok(idxDrive > 0, 'Expected driveStartupFrames in boot()');
  assert.ok(idxBind > idxDrive, 'bind() must run after driveStartupFrames');
  assert.ok(idxTick > idxBind, 'scheduleTick() must run right after bind()');
  assert.ok(idxBgPromise > idxTick, 'backgroundSystemsPromise must launch after scheduleTick()');
  assert.ok(idxBindEconomy > idxBgPromise, 'await bindEconomy() must be inside backgroundSystemsPromise, not blocking scheduleTick()');
  assert.ok(idxReleaseGarage > idxBgPromise, 'await releaseStaleGarageVehicles() must be inside backgroundSystemsPromise');
  assert.ok(idxAudio > idxBgPromise, 'createCityAudio() must be inside backgroundSystemsPromise');
  assert.ok(idxHud > idxBgPromise, 'ensureGameplayHud() must be inside backgroundSystemsPromise');
  assert.ok(appSrc.includes('hud=createGameHud('), 'ensureGameplayHud() helper must wire createGameHud()');
  assert.ok(idxOverlays > idxBgPromise, 'mountV7Overlays() must be inside backgroundSystemsPromise');

  // Entry guards in start() and continueJourney()
  const startMatch = appSrc.match(/async function start\(\)\{[\s\S]*?\n\}/);
  assert.ok(startMatch, 'Expected async function start()');
  assert.match(startMatch[0], /await \(hudReadyPromise\|\|backgroundSystemsPromise\)/, 'start() must await hudReadyPromise/backgroundSystemsPromise if background systems are not yet ready');

  const continueMatch = appSrc.match(/async function continueJourney\(\)\{[\s\S]*?\n\}/);
  assert.ok(continueMatch, 'Expected async function continueJourney()');
  assert.match(continueMatch[0], /await \(hudReadyPromise\|\|backgroundSystemsPromise\)/, 'continueJourney() must await hudReadyPromise/backgroundSystemsPromise if background systems are not yet ready');

  // Tick null-guards while background systems initialize
  const tickMatch = appSrc.match(/function tick\(rafTimestamp\)\{[\s\S]*?\n\}/);
  assert.ok(tickMatch, 'Expected function tick(rafTimestamp)');
  assert.match(tickMatch[0], /hud\?\.syncRideHud/, 'tick() must null-guard hud before backgroundSystemsPromise resolves');
  assert.match(tickMatch[0], /!preparingWelcome\s*&&\s*audio\s*&&/, 'tick() must null-guard audio before backgroundSystemsPromise resolves');
  assert.match(tickMatch[0], /!preparingWelcome\s*&&\s*hud\s*&&\s*journey\s*&&/, 'tick() must null-guard hud and journey before backgroundSystemsPromise resolves');
});

test('WP-P31 #4: boot() fires T=0ms non-blocking HTTP cache warmup for texture-manifest.json without congesting far-skyline.json', () => {
  const bootBody = extractBootBody(appSrc);
  const idxTexWarmup = bootBody.indexOf("fetch('./data/texture-manifest.json').catch(()=>null)");
  const idxManifest = bootBody.indexOf("const manifestPromise=loadJson('./data/world-manifest.json');");
  const idxFirstAwait = bootBody.indexOf('await ');

  assert.ok(idxTexWarmup > 0, 'Expected texture-manifest.json T=0ms warmup in boot()');
  assert.ok(idxTexWarmup < idxManifest, 'texture-manifest.json warmup should fire at T=0ms alongside core fetches');
  assert.ok(idxTexWarmup < idxFirstAwait, 'warmup must fire before any await in boot()');
  // Wave 25 intentionally removed eager T=0ms far-skyline.json warmup to avoid first-screen congestion / duplicate downloads
  assert.equal(bootBody.indexOf("fetch('./data/far-skyline.json')"), -1, 'far-skyline.json should not be eagerly fetched at T=0ms');
});
