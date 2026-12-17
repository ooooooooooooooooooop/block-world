import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  CityContext, createCityContext, encodeCityAssetContent, loadCityPack, parseCityEntityId,
  parseEnabledCities, qualifyCityEntityId, resolveAsset,
} from '../src/city-context.mjs';

const dir = fileURLToPath(new URL('../', import.meta.url));
const sharedCatalog = JSON.parse(readFileSync(join(dir, 'shared-assets/catalog.json'), 'utf8'));
const [changsha, demo] = await Promise.all(['changsha', '_template'].map(id => loadCityPack(join(dir, 'cities', id))));
const sedanId = 'vehicle/sedan-chassis';

function run(name, ...args) {
  const result = spawnSync(process.execPath, [join(dir, 'scripts', name + '.mjs'), ...args], {
    cwd: dir, encoding: 'utf8',
  });
  if (result.error) throw result.error;
  return result;
}

async function tempCities(t) {
  const parent = resolve(tmpdir());
  const root = await mkdtemp(join(parent, 'block-world-w1-'));
  t.after(async () => {
    assert.equal(dirname(root), parent);
    assert.ok(root.startsWith(join(parent, 'block-world-w1-')) && !root.endsWith(sep));
    await rm(root, { recursive: true, force: true });
  });
  return root;
}

function scaffold(root, id = 'demo', name = '方块成都') {
  const result = run('city-new', '--id', id, '--name', name, '--out', root);
  assert.equal(result.status, 0, result.stderr);
  return join(root, id);
}

test('asset lookup applies city, shared, then engine priority with core fields and variants preserved', () => {
  const engineDefaults = [
    { id: sedanId, type: 'model', collision: { shape: 'box' }, signText: 'engine',
      variants: { 'green-white': { livery: ['#000000'], signText: 'engine variant' } } },
    { id: 'street/fallback', type: 'model', signText: 'fallback' },
  ];
  const context = createCityContext({ ...changsha, engineDefaults, sharedCatalog });
  assert.ok(context instanceof CityContext);
  const sedan = resolveAsset(context, sedanId, 'green-white');
  assert.deepEqual(sedan.livery, ['#258657', '#f5f6f1']);
  assert.deepEqual(sedan.decals, ['长沙出租']);
  assert.equal(sedan.signText, 'engine variant');
  assert.deepEqual(sedan.collision, { shape: 'box' });
  assert.deepEqual(sedan.dependencies, ['vehicle/wheel-standard', 'sfx/taxi-meter']);
  assert.equal(context.resolveAsset('street/fallback').signText, 'fallback');
  assert.equal(context.resolveAsset('street/unknown'), undefined);

  const unpainted = createCityContext({ ...demo, engineDefaults, sharedCatalog });
  assert.deepEqual(unpainted.resolveAsset(sedanId, 'green-white').livery, ['#f4c542', '#36363b']);
  const withSharedVariant = structuredClone(sharedCatalog);
  withSharedVariant.assets.find(asset => asset.id === sedanId).variants = {
    'green-white': { livery: ['#f0f0f0'], decals: ['STANDARD'] },
  };
  const local = createCityContext({ ...changsha, engineDefaults, sharedCatalog: withSharedVariant });
  assert.deepEqual(local.resolveAsset(sedanId, 'green-white').decals, ['长沙出租']);
  assert.deepEqual(local.resolveAsset(sedanId, 'green-white').livery, ['#258657', '#f5f6f1']);
  assert.throws(() => { sedan.collision.shape = 'invalid'; }, TypeError);
});

test('city pack blocks core fields, unlisted fields and incorrect types in all variants', () => {
  const create = patch => createCityContext({
    ...changsha, sharedCatalog, cityOverrides: { assets: { [sedanId]: patch } },
  });
  for (const key of ['collision', 'protocol', 'identity', 'ownership', 'physicsBounds']) {
    assert.throws(() => create({ [key]: {} }), new RegExp('core field ' + key));
    assert.throws(() => create({ variants: { repaint: { [key]: {} } } }), new RegExp('core field ' + key));
  }
  assert.throws(() => create({ content: {} }), /not overridable/);
  assert.throws(() => create({ livery: { collision: 1 } }), /invalid value/);
  assert.throws(() => create({ livery: ['black'] }), /invalid value/);
});

test('enabled cities handle defaults, single and multiple selection, and reject invalid lists', () => {
  const ids = ['changsha', 'demo'];
  assert.deepEqual(parseEnabledCities(undefined, ids), ['changsha']);
  assert.deepEqual(parseEnabledCities('changsha', ids), ['changsha']);
  assert.deepEqual(parseEnabledCities('changsha, demo', ids), ['changsha', 'demo']);
  assert.deepEqual(parseEnabledCities('demo', ['demo']), ['demo']);
  for (const raw of ['', ' ', 'changsha,', 'changsha,,demo', ',demo']) {
    assert.throws(() => parseEnabledCities(raw, ids), /empty city ID/);
  }
  assert.throws(() => parseEnabledCities(null, ids), /comma-separated/);
  assert.throws(() => parseEnabledCities('demo,demo', ids), /duplicate/);
  assert.throws(() => parseEnabledCities('changsha,dalian', ids), /unknown city ID: dalian/);
  assert.throws(() => parseEnabledCities(undefined, ['demo']), /unknown city ID: changsha/);
});

test('city-local IDs are qualified and legacy IDs map to Changsha', () => {
  assert.equal(qualifyCityEntityId('demo', 'corner-shop'), 'demo:corner-shop');
  assert.deepEqual(parseCityEntityId('demo:corner-shop'), { cityId: 'demo', localId: 'corner-shop' });
  assert.deepEqual(parseCityEntityId('changsha-taxi'), { cityId: 'changsha', localId: 'changsha-taxi' });
  for (const value of ['demo:', ':shop', 'bad/city:shop', 'demo:shop:other']) {
    assert.throws(() => parseCityEntityId(value), /Invalid/);
  }
});

test('network hash uses coordinates and protocol, and pack hash includes local text', () => {
  const context = createCityContext({ ...demo, sharedCatalog });
  const edited = structuredClone(demo);
  edited.cityManifest.name = '另一种译名';
  edited.cityData.world.locale['zh-CN']['corner-shop'] = '另一个店名';
  const translated = createCityContext({ ...edited, sharedCatalog });
  assert.equal(translated.networkHash, context.networkHash);
  assert.notEqual(translated.packHash, context.packHash);
  edited.cityData.world.vehicles[0].position[0] += 1;
  const moved = createCityContext({ ...edited, sharedCatalog });
  assert.notEqual(moved.networkHash, translated.networkHash);
  edited.cityManifest.network.protocolVersion += 1;
  assert.notEqual(createCityContext({ ...edited, sharedCatalog }).networkHash, moved.networkHash);
  const reordered = { ...demo, cityManifest: Object.fromEntries(Object.entries(demo.cityManifest).reverse()) };
  assert.equal(createCityContext({ ...reordered, sharedCatalog }).packHash, context.packHash);
});

test('city:new creates an independently loadable demo and never overwrites it', async t => {
  const root = await tempCities(t);
  const path = scaffold(root);
  const loaded = await loadCityPack(path);
  const selected = parseEnabledCities('demo', [loaded.cityManifest.id]);
  const context = createCityContext({ ...loaded, sharedCatalog });
  assert.deepEqual(selected, [context.id]);
  assert.equal(context.manifest.name, '方块成都');
  assert.equal(context.manifest.demo, true);
  assert.equal(context.world.coordinateSystem, 'synthetic-local-meters');
  assert.ok(context.world.interactions.every(action => action.participants === 2 && action.requiresConsent));
  assert.ok(context.resolveAsset(context.world.vehicles[0].assetId));
  const verify = run('city-check', '--id', 'demo', '--out', root);
  assert.equal(verify.status, 0, verify.stderr);
  assert.match(verify.stdout, /demo: OK/);
  const duplicate = run('city-new', '--id', 'demo', '--name', '覆盖', '--out', root);
  assert.equal(duplicate.status, 1);
  assert.match(duplicate.stderr, /already exists/);
  assert.equal((await loadCityPack(path)).cityManifest.name, '方块成都');
  assert.equal(run('city-new', '--id', '../escape', '--name', '无效', '--out', root).status, 1);
});

test('city:check rejects cross-city references, duplicate IDs and undeclared or duplicate resources', async t => {
  const root = await tempCities(t);
  const pack = scaffold(root);
  const worldPath = join(pack, 'demo-world.json');
  const original = await readFile(worldPath, 'utf8');
  const edited = JSON.parse(original);
  edited.interactions[0].targetId = 'changsha:sample-taxi';
  await writeFile(worldPath, JSON.stringify(edited));
  let result = run('city-check', '--all', '--out', root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /invalid local interaction target/);
  await writeFile(worldPath, original);

  const clone = scaffold(root, 'clone');
  const cloneManifest = join(clone, 'manifest.json');
  const manifest = JSON.parse(await readFile(cloneManifest, 'utf8'));
  await writeFile(cloneManifest, JSON.stringify({ ...manifest, id: 'demo' }));
  result = run('city-check', '--all', '--out', root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Duplicate city ID/);

  const wheel = sharedCatalog.assets.find(asset => asset.id === 'vehicle/wheel-standard');
  const copyPath = join(pack, 'copied-wheel.json');
  await writeFile(copyPath, JSON.stringify(wheel.content, null, 4));
  result = run('city-check', '--id', 'demo', '--out', root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /duplicates shared asset vehicle\/wheel-standard/);
  await writeFile(copyPath, encodeCityAssetContent({ replacement: true }));
  result = run('city-check', '--id', 'demo', '--out', root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /undeclared city file/i);
});

test('city package rejects traversal, executable declarations, link traversal and incomplete provenance', async t => {
  const root = await tempCities(t);
  const pack = scaffold(root);
  const manifestPath = join(pack, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  for (const [value, pattern] of [
    ['../sources.json', /pack-relative path/],
    ['..\\sources.json', /pack-relative path/],
    ['C:/external/sources.json', /pack-relative path/],
    ['city%2f..%2fexternal.json', /pack-relative path/],
    ['sources.mjs', /only \.json declarations/],
  ]) {
    await writeFile(manifestPath, JSON.stringify({ ...manifest, sources: value }));
    await assert.rejects(loadCityPack(pack), pattern);
  }
  await symlink(root, join(pack, 'external'), process.platform === 'win32' ? 'junction' : 'dir');
  await writeFile(manifestPath, JSON.stringify({ ...manifest, sources: 'external/demo/sources.json' }));
  await assert.rejects(loadCityPack(pack), /symlink/);

  const incomplete = structuredClone(demo);
  incomplete.cityData.sources.sources[0].kind = 'estimated';
  incomplete.cityData.sources.sources[0].estimated = true;
  assert.throws(() => createCityContext({ ...incomplete, sharedCatalog }), /missing its basis/);
  incomplete.cityData.sources.sources[0].license = 'undocumented';
  assert.throws(() => createCityContext({ ...incomplete, sharedCatalog }), /missing source license/);
});

test('shared assets update both packs without changing the city pack hashes', () => {
  const stdout = execFileSync(process.execPath, [join(dir, 'scripts', 'assets-inheritance.mjs')], {
    cwd: dir, encoding: 'utf8',
  });
  assert.match(stdout, /changsha: inherited wheel and sedan, unchanged packHash=/);
  assert.match(stdout, /demo: inherited wheel and sedan, unchanged packHash=/);
});
