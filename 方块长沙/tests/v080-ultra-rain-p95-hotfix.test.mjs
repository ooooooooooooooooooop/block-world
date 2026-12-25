import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const worldSrc = fs.readFileSync(path.join(rootDir, 'src', 'world.mjs'), 'utf8').replaceAll('\r\n', '\n');
const shopfrontSrc = fs.readFileSync(path.join(rootDir, 'src', 'shopfront-kit.mjs'), 'utf8');

function extractSetQualitySource(src) {
  const start = src.indexOf('function setQuality(mode,');
  assert.ok(start >= 0, 'setQuality function declaration must exist');
  const end = src.indexOf('function releaseShadowTargets(', start);
  assert.ok(end > start, 'setQuality end anchor must exist');
  return src.slice(start, end);
}

function createSetQualityHarness(src, {initialMode = 'high'} = {}) {
  const calls = {
    resetHistory: 0,
    resize: 0,
    selectiveBloomRelease: 0,
    setProfile: [],
    manualTier: [],
    cascadeSetQuality: [],
  };
  const state = {
    disposed: false,
    qualityMode: initialMode,
    toneMapping: 'neutral',
    lutEnabled: false,
    selectiveBloomEnabled: false,
    weatherPrewarmed: true,
    weatherPrewarmSkipFrames: 3,
    shadowDirty: false,
    syncingG4Hud: false,
    profileId: 'default',
  };
  const noop = () => {};
  const params = [
    'QUALITY_PRESETS', 'toneCurves', 'artLayerHost', 'hasArtProfile',
    'atmosphereController', 'selectiveBloom', 'traffic', 'squareForegroundKit',
    'riverBoats', 'sceneryShadow', 'cascades', 'gtao', 'qualityGovernor',
    'lighting', 'g4TaaTiltShift', 'g4CinemaHud', 'cityWater', 'cityWeather',
    'cityBuildingKit', 'juzizhouFireworks', 'seasonalEcology', 'oldStreetVignettes',
    'oldStreetStalls', 'ambientTransitBridge', 'isArtBenchContext',
    'activeArtProfileConfig', 'syncColourOutput', 'syncG4ProfileAndQuality',
    'syncG4Environment', 'syncShadowPolicy', 'syncWeatherFog', 'resize', 'notifyState',
    'isSeasonalEcologyEnabled', 'seasonalEcologyEnabledRef',
  ];
  const factory = new Function(...params, `
    let disposed = false;
    let qualityMode = ${JSON.stringify(initialMode)};
    let toneMapping = ${JSON.stringify(state.toneMapping)};
    let lutEnabled = ${JSON.stringify(state.lutEnabled)};
    let selectiveBloomEnabled = ${JSON.stringify(state.selectiveBloomEnabled)};
    let weatherPrewarmed = true;
    let weatherPrewarmSkipFrames = 3;
    let shadowDirty = false;
    let syncingG4Hud = false;
    ${extractSetQualitySource(src)}
    return {
      setQuality,
      snapshot: () => ({
        qualityMode, toneMapping, lutEnabled, selectiveBloomEnabled,
        weatherPrewarmed, weatherPrewarmSkipFrames, shadowDirty,
      }),
      setFlags: ({weatherPrewarmed: wp, shadowDirty: sd}) => {
        if (typeof wp === 'boolean') weatherPrewarmed = wp;
        if (typeof sd === 'boolean') shadowDirty = sd;
      },
    };
  `);
  const artLayerHost = {
    getProfile: () => ({id: state.profileId}),
    setProfile: (id) => { state.profileId = id; calls.setProfile.push(id); },
  };
  const harness = factory(
    {low: {}, medium: {}, high: {}, ultra: {}},
    ['neutral', 'aces', 'curve'],
    artLayerHost,
    id => id === 'default' || id === 'cinema',
    {getQualityPreset: () => ({}), setQuality: noop},
    {release: () => { calls.selectiveBloomRelease += 1; }},
    {setQuality: noop},
    {setQuality: noop},
    {setQuality: noop},
    {release: noop},
    {setQuality: mode => calls.cascadeSetQuality.push(mode)},
    {setQuality: noop, setAdaptiveProfile: noop},
    {setManualTier: mode => calls.manualTier.push(mode), setArtBenchLock: noop},
    {setArtProfile: noop},
    {resetHistory: () => { calls.resetHistory += 1; }},
    {setQualityTier: noop, setArtProfile: noop},
    {setQuality: noop},
    {setQuality: noop},
    {setQuality: noop},
    {setQuality: noop},
    {setQuality: noop, root: {visible: false}},
    {setQuality: noop},
    {setQuality: noop},
    {setQuality: noop},
    false,
    () => ({ao: {mode: 'standard'}}),
    noop, noop, noop, noop, noop,
    () => { calls.resize += 1; },
    noop,
    noop,
    state,
  );
  return {harness, calls};
}

test('v080 hotfix: chunk tail mounts are split into independent sliced yields', () => {
  const anchor = [
    'if(sliced)yield;',
    'streetLife.mountChunk(entry,furnishedSpots);',
    'if(sliced)yield;',
    'mountChunkOsmSigns(entry,heightAt);',
    'if(sliced)yield;',
    'emotePisBridge.mountChunkTransit(entry.key,entry.group,data,heightAt);',
  ].map((line, idx) => (idx === 0 ? line : `    ${line}`)).join('\n');
  assert.ok(worldSrc.includes(anchor), 'three chunk tail mount calls must be separated by sliced yields');

  // Non-sliced path must still run all three mounts synchronously without unconditional yield.
  const blockStart = worldSrc.indexOf(anchor);
  const around = worldSrc.slice(blockStart - 30, blockStart + anchor.length + 40);
  assert.ok(!around.replaceAll('if(sliced)yield;', '').includes('yield'), 'no unconditional yield added around chunk mounts');
});

test('v080 hotfix: mipmap/anisotropy contracts and PointLight red line stay intact', () => {
  assert.match(shopfrontSrc, /generateMipmaps\s*=\s*true/);
  assert.match(shopfrontSrc, /OSM_SIGN_TEXTURE_ANISOTROPY\s*=\s*4\b/);
  assert.match(shopfrontSrc, /texture\.anisotropy\s*=\s*OSM_SIGN_TEXTURE_ANISOTROPY/);
  const changed = extractSetQualitySource(worldSrc);
  assert.ok(!/new\s+THREE\.PointLight|new\s+PointLight/.test(changed), 'setQuality introduces zero PointLight');
  const buildSlice = worldSrc.slice(
    worldSrc.indexOf('function* buildTerrain'),
    worldSrc.indexOf('function registerSceneSources'),
  );
  assert.ok(!/new\s+(?:THREE\.)?PointLight/.test(buildSlice), 'buildTerrain introduces zero PointLight');
});

test('v080 hotfix: setQuality same-tier same-params is idempotent and skips invalidation', () => {
  const {harness, calls} = createSetQualityHarness(worldSrc, {initialMode: 'high'});
  harness.setQuality('high');
  assert.deepEqual(calls, {
    resetHistory: 0,
    resize: 0,
    selectiveBloomRelease: 0,
    setProfile: [],
    manualTier: [],
    cascadeSetQuality: [],
  });
  const snap = harness.snapshot();
  assert.equal(snap.qualityMode, 'high');
  assert.equal(snap.weatherPrewarmed, true, 'weatherPrewarmed must not be reset');
  assert.equal(snap.weatherPrewarmSkipFrames, 3, 'weatherPrewarmSkipFrames must not be reset');
  assert.equal(snap.shadowDirty, false, 'shadowDirty must not be set');

  // Explicit identical optional params also stay no-op (including acesEnabled mapping to tone curve).
  harness.setQuality('high', {selectiveBloomEnabled: false, lutEnabled: false, artProfile: 'default'});
  assert.equal(calls.resetHistory, 0);
  assert.equal(calls.resize, 0);
  assert.equal(harness.snapshot().weatherPrewarmed, true);
});

test('v080 hotfix: setQuality cross-tier or changed params still apply full transition', () => {
  // Cross-tier switch
  {
    const {harness, calls} = createSetQualityHarness(worldSrc, {initialMode: 'medium'});
    harness.setQuality('high');
    assert.equal(harness.snapshot().qualityMode, 'high');
    assert.equal(calls.resetHistory, 1);
    assert.equal(calls.resize, 1);
    assert.equal(calls.selectiveBloomRelease, 1);
    assert.deepEqual(calls.cascadeSetQuality, ['high']);
    assert.deepEqual(calls.manualTier, ['high']);
    assert.equal(harness.snapshot().weatherPrewarmed, false);
    assert.equal(harness.snapshot().shadowDirty, true);
  }
  // Same tier but changed post-processing parameter
  {
    const {harness, calls} = createSetQualityHarness(worldSrc, {initialMode: 'high'});
    harness.setQuality('high', {lutEnabled: true});
    assert.equal(harness.snapshot().lutEnabled, true);
    assert.equal(calls.resetHistory, 1);
    assert.equal(calls.resize, 1);
    assert.equal(harness.snapshot().weatherPrewarmed, false);
  }
  // Same tier but changed artProfile
  {
    const {harness, calls} = createSetQualityHarness(worldSrc, {initialMode: 'high'});
    harness.setQuality('high', {artProfile: 'cinema'});
    assert.deepEqual(calls.setProfile, ['cinema']);
    assert.equal(calls.resetHistory, 1);
    assert.equal(calls.resize, 1);
  }
  // Unknown mode still ignored
  {
    const {harness, calls} = createSetQualityHarness(worldSrc, {initialMode: 'high'});
    harness.setQuality('not-a-tier');
    assert.equal(calls.resetHistory, 0);
    assert.equal(calls.resize, 0);
  }
});
