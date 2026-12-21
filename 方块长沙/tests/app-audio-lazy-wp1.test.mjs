import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256 } from '../src/browser-crypto.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appSrc = readFileSync(path.join(ROOT, 'src', 'app.mjs'), 'utf8');

function extractBootBody(src) {
  const start = src.indexOf('async function boot(){');
  assert.ok(start >= 0, 'Expected async function boot() in src/app.mjs');
  return src.slice(start);
}

function buildLoadEnvironmentObjects(sha256Impl = sha256) {
  const fnMatch = appSrc.match(/async function loadEnvironmentObjects\(manifest,preloaded=undefined\)\{[\s\S]*?\n\}/);
  assert.ok(fnMatch, 'Expected loadEnvironmentObjects in src/app.mjs');
  const t = (s) => s;
  return new Function('sha256', 't', 'fetch', `${fnMatch[0]}\nreturn loadEnvironmentObjects;`)(
    sha256Impl,
    t,
    async () => {
      throw new Error('unexpected network fetch when preloaded bytes are provided');
    },
  );
}

test('WP1 #1: app.mjs removes top-level static imports of city-audio.mjs and audio-event-bridge.mjs', () => {
  assert.doesNotMatch(
    appSrc,
    /^\s*import\s+[^;\n]*['"]\.\/city-audio\.mjs['"]/m,
    'src/app.mjs must not statically import ./city-audio.mjs at top level',
  );
  assert.doesNotMatch(
    appSrc,
    /^\s*import\s+[^;\n]*['"]\.\/audio-event-bridge\.mjs['"]/m,
    'src/app.mjs must not statically import ./audio-event-bridge.mjs at top level',
  );
});

test('WP1 #2: backgroundSystemsPromise dynamically imports city-audio.mjs & audio-event-bridge.mjs and preserves entry/null guards', async () => {
  const bootBody = extractBootBody(appSrc);
  const idxBgPromise = bootBody.indexOf('backgroundSystemsPromise=(async()=>{');
  const idxDynamicImport = bootBody.indexOf(
    "const [{ createCityAudio }, { createAudioEventBridge }] = await Promise.all([import('./city-audio.mjs'), import('./audio-event-bridge.mjs')]);",
  );
  const idxCreateAudio = bootBody.indexOf('audio=createCityAudio(');
  const idxCreateBridge = bootBody.indexOf('audioEventBridge=createAudioEventBridge(');

  assert.ok(idxBgPromise > 0, 'Expected backgroundSystemsPromise in boot()');
  assert.ok(idxDynamicImport > idxBgPromise, 'Dynamic import of audio modules must be inside backgroundSystemsPromise');
  assert.ok(idxCreateAudio > idxDynamicImport, 'createCityAudio must run after dynamic import resolves');
  assert.ok(idxCreateBridge > idxDynamicImport, 'createAudioEventBridge must run after dynamic import resolves');

  // Verify the dynamically imported modules actually expose the expected factory exports
  const [{ createCityAudio }, { createAudioEventBridge }] = await Promise.all([
    import('../src/city-audio.mjs'),
    import('../src/audio-event-bridge.mjs'),
  ]);
  assert.equal(typeof createCityAudio, 'function');
  assert.equal(typeof createAudioEventBridge, 'function');

  // Verify quick-start entry paths wait for hudReadyPromise/backgroundSystemsPromise with safe catch guards
  const startMatch = appSrc.match(/async function start\(\)\{[\s\S]*?\n\}/);
  assert.ok(startMatch, 'Expected async function start()');
  assert.match(startMatch[0], /if\(\(hudReadyPromise\|\|backgroundSystemsPromise\)&&\(!hud\|\|!journey\)\)/);
  assert.match(startMatch[0], /try\{await \(hudReadyPromise\|\|backgroundSystemsPromise\);\}\s*catch\(/);

  const continueMatch = appSrc.match(/async function continueJourney\(\)\{[\s\S]*?\n\}/);
  assert.ok(continueMatch, 'Expected async function continueJourney()');
  assert.match(continueMatch[0], /if\(\(hudReadyPromise\|\|backgroundSystemsPromise\)&&\(!hud\|\|!journey\)\)/);
  assert.match(continueMatch[0], /try\{await \(hudReadyPromise\|\|backgroundSystemsPromise\);\}\s*catch\(/);

  // Verify null-safe audio guards around HUD / audio activation
  assert.match(bootBody, /audio\?\.update\?\.\(world\.getAmbience\(\)\)/);
  assert.match(appSrc, /getGuideState:\(\)=>audio\?\.guideState\?\.\(\)/);
  assert.match(appSrc, /audio\?\.setActive\(active\)/);
});

test('WP2 #1: boot() starts environment-objects SHA-256 verification concurrently once manifest & bytes arrive (no serial tail)', () => {
  const bootBody = extractBootBody(appSrc);
  const idxFirstTopLevelAwait = bootBody.indexOf('await portableLedger(');
  const idxPois = bootBody.indexOf('const poisPromise=loadPoisJson();');
  const idxEnvReady = bootBody.indexOf(
    'const environmentObjectsReady=Promise.all([manifestPromise,environmentObjectsPromise])',
  );
  const idxLoadCallInChain = bootBody.indexOf(
    'loadEnvironmentObjects(worldManifest,environmentObjectsPreload)',
  );
  const idxSuppressLoop = bootBody.indexOf('environmentObjectsReady,poisPromise');
  const idxCorePromiseAll = bootBody.indexOf(
    'const [[worldManifest,poiData,buildingAssets,heightEvidence,exteriorCatalog,publicAreas],environmentObjects,[districtData,waterBodies]]=await Promise.all([',
  );

  assert.ok(idxEnvReady > 0, 'Expected environmentObjectsReady promise chain in boot()');
  assert.ok(idxEnvReady < idxPois, 'environmentObjectsReady must be wired immediately after environmentObjectsPromise at T=0ms');
  assert.ok(idxEnvReady < idxFirstTopLevelAwait, 'environmentObjectsReady must be wired before the first top-level await in boot()');
  assert.ok(idxLoadCallInChain > idxEnvReady && idxLoadCallInChain < idxFirstTopLevelAwait, 'loadEnvironmentObjects must run in the T=0ms promise chain');
  assert.ok(idxSuppressLoop > idxEnvReady, 'environmentObjectsReady must attach early rejection handler to avoid unhandledRejection before await');
  assert.ok(idxCorePromiseAll > idxEnvReady, 'boot() must await environmentObjectsReady directly inside the core Promise.all');

  // Ensure the old serial tail after Promise.all is completely gone
  assert.equal(
    bootBody.indexOf('await loadEnvironmentObjects('),
    -1,
    'boot() must not serially await loadEnvironmentObjects after Promise.all',
  );
});

test('WP2 #2 behavioral: SHA-256 verification completes before slow peer fetches settle, and hash mismatch still blocks startup', async () => {
  const payload = { version: 1, objects: [{ id: 'tree-1', kind: 'tree' }] };
  const payloadBytes = new TextEncoder().encode(JSON.stringify(payload)).buffer;
  const validHash = await sha256(payloadBytes);
  const validManifest = {
    environmentObjects: {
      catalogFile: 'data/environment-objects.json',
      catalogSha256: validHash,
    },
  };

  let shaStartedBeforeSlowPeers = false;
  let slowPeersSettled = false;
  const loadEnvObjects = buildLoadEnvironmentObjects(async (bytes) => {
    if (!slowPeersSettled) shaStartedBeforeSlowPeers = true;
    return sha256(bytes);
  });

  let resolveSlowPeers;
  const slowPeersPromise = new Promise((resolve) => {
    resolveSlowPeers = () => {
      slowPeersSettled = true;
      resolve(['pois-ok', 'height-ok']);
    };
  });

  const manifestPromise = Promise.resolve(validManifest);
  const environmentObjectsPromise = Promise.resolve({ ok: true, bytes: payloadBytes });
  const environmentObjectsReady = Promise.all([manifestPromise, environmentObjectsPromise])
    .then(([worldManifest, preload]) => loadEnvObjects(worldManifest, preload));

  // Verify environmentObjectsReady settles BEFORE slowPeersPromise resolves
  const parsed = await environmentObjectsReady;
  assert.equal(shaStartedBeforeSlowPeers, true, 'SHA-256 must run before slow peer fetches finish');
  assert.equal(slowPeersSettled, false, 'environmentObjectsReady must resolve while slow peers are still pending');
  assert.deepEqual(parsed, payload);

  resolveSlowPeers();
  const [, envFromAll] = await Promise.all([slowPeersPromise, environmentObjectsReady]);
  assert.deepEqual(envFromAll, payload);

  // Security contract: tampered bytes / SHA-256 mismatch must reject and block Promise.all
  const tamperedBytes = new TextEncoder().encode(JSON.stringify({ version: 1, objects: [{ id: 'tampered' }] })).buffer;
  const badReady = Promise.all([
    Promise.resolve(validManifest),
    Promise.resolve({ ok: true, bytes: tamperedBytes }),
  ]).then(([worldManifest, preload]) => loadEnvObjects(worldManifest, preload));
  badReady.catch(() => {});

  await assert.rejects(
    () => Promise.all([Promise.resolve('peers-ok'), badReady]),
    /环境资料与当前地图版本不一致/,
    'SHA-256 mismatch must reject and block boot()',
  );

  // Security contract: failed preload or unsupported catalogFile must reject
  await assert.rejects(
    () => loadEnvObjects(validManifest, { ok: false }),
    /无法加载环境资料/,
  );
  await assert.rejects(
    () => loadEnvObjects(validManifest, { ok: false, error: new TypeError('network down') }),
    /network down/,
  );
  await assert.rejects(
    () => loadEnvObjects({ environmentObjects: { catalogFile: 'data/evil.json', catalogSha256: validHash } }, { ok: true, bytes: payloadBytes }),
    /环境资料路径不受支持/,
  );
});
