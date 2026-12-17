import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {createCityContext} from '../src/city-context.mjs';
import {formatSpawnLabel, pickSpawnPreset, resolveSpawnPresets} from '../src/spawn-presets.mjs';
import {fixture} from './app-character-creator.test.mjs';

const manifest = JSON.parse(readFileSync(new URL('../cities/changsha/manifest.json', import.meta.url)));
const base = {id: 'test-city', name: 'Test City', engineApi: 1, packVersion: '1.0.0',
  sources: 'sources.json', licenses: 'licenses.json'};
const context = patch => createCityContext({cityManifest: {...base, ...patch}});
const {spawnPresets, defaultSpawnPresetId} = manifest;

test('city metadata changes the pack hash only and old packs retain their world start', () => {
  const legacy = context({});
  const next = context({spawnPresets, defaultSpawnPresetId});
  assert.equal(next.networkHash, legacy.networkHash);
  assert.notEqual(next.packHash, legacy.packHash);
  assert.ok(Object.isFrozen(next.spawnPresets[0].target));
  for (const city of [legacy, context({spawnPresets: []})]) {
    assert.equal(city.spawnPresets.length, 1);
    assert.equal(city.defaultSpawnPresetId, city.spawnPresets[0].id);
    assert.equal(city.spawnPresets[0].target.kind, 'world-start');
  }
});

test('rejects ambiguous, incomplete and malformed city declarations', () => {
  const [first] = spawnPresets;
  const check = patch => assert.throws(() => context({spawnPresets, defaultSpawnPresetId, ...patch}));
  for (const key of Object.keys(first)) {
    const item = {...first};
    delete item[key];
    check({spawnPresets: [item]});
  }
  for (const patch of [{id: 'random'}, {unknown: true}, {expectedChunk: '-3'}, {sourceRef: ' '},
    {name: {zh: '单语'}}, {vibe: {en: ' '}}, {target: {kind: 'coordinates'}},
    {target: {kind: 'world-start', x: 12}}, {target: {kind: 'anchor', poiId: 'poi'}}]) {
    check({spawnPresets: [{...first, ...patch}]});
  }
  check({defaultSpawnPresetId: 'missing'});
  check({spawnPresets: [...spawnPresets, first]});
  check({spawnPresets: null});
});

test('stable IDs, uniform random buckets, configurable fallback and translated labels', () => {
  const presets = resolveSpawnPresets({...manifest, defaultSpawnPresetId: 'houhu'});
  assert.deepEqual(spawnPresets.map(p => p.id), ['wuyi', 'dufu', 'orange-isle', 'yuelu', 'pozi', 'houhu']);
  assert.equal(pickSpawnPreset(presets, 'missing').id, 'houhu');
  presets.forEach((p, index) => {
    assert.equal(pickSpawnPreset(presets, p.id), p);
    assert.equal(pickSpawnPreset(presets, 'random', () => (index + .5) / presets.length), p);
  });
  assert.equal(formatSpawnLabel(spawnPresets[0], 'en-US'), 'Wuyi Square · Downtown streets');
  assert.equal(formatSpawnLabel(spawnPresets[0], 'zh-CN'), '五一广场 · 商圈街口');
});

test('resident card retains the chosen district through appearance edits and confirms it once', () => {
  const {$, controller, calls} = fixture();
  controller.open({spawnPresets, initialSpawnId: 'orange-isle', cityName: '长沙'});
  $('character-next').onclick();
  const select = $('character-spawn-preset');
  assert.deepEqual(select.children.map(option => option.value), ['random', ...spawnPresets.map(p => p.id)]);
  assert.equal(select.value, 'orange-isle');
  select.value = 'pozi';
  $('character-adjust').onclick();
  $('character-next').onclick();
  assert.equal(select.value, 'pozi');
  $('character-name-random').onclick();
  $('character-resident').onsubmit({preventDefault() {}});
  $('character-resident').onsubmit({preventDefault() {}});
  assert.deepEqual(calls.filter(call => call[0] === 'confirm'), [['confirm', {enter: false, spawnId: 'pozi'}]]);
});
