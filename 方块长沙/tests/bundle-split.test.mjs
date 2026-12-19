import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  DEFAULT_DISTRICT_CHUNKS,
  createDistrictRegistry,
} from '../src/district-registry.mjs';
import {
  LAZY_BUNDLE_MODULES,
  EXPANSION_LAZY_BUNDLE_MODULES,
  isLazyBundleChunk,
} from '../scripts/lib/public-esm.mjs';

test('district-registry routes by chunkKey and keeps welcome chunk -4_1 minimal', () => {
  const registry = createDistrictRegistry();

  assert.deepEqual(registry.resolveDistrictsForChunk('-4_1'), []);
  assert.equal(DEFAULT_DISTRICT_CHUNKS['-4_1'].includes('wuyi'), false);
  assert.equal(DEFAULT_DISTRICT_CHUNKS['-4_1'].includes('juzizhou'), false);
  assert.equal(DEFAULT_DISTRICT_CHUNKS['-4_1'].includes('yuelu'), false);

  const wuyiDistricts = registry.resolveDistrictsForChunk('-3_0');
  assert.equal(wuyiDistricts.includes('wuyi'), true);

  const juzizhouDistricts = registry.resolveDistrictsForChunk('-5_0');
  assert.equal(juzizhouDistricts.includes('juzizhou'), true);
  assert.equal(juzizhouDistricts.includes('water-micro-detail'), true);

  assert.deepEqual(registry.resolveDistrictsForChunk('999_999'), []);
});

test('district-registry coalesces concurrent loadDistrict calls and caches loaded modules', async () => {
  let calls = 0;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const registry = createDistrictRegistry({
    wuyi: async () => {
      calls += 1;
      await gate;
      return { id: 'wuyi', ready: true };
    },
  });

  const p1 = registry.loadDistrict('wuyi');
  const p2 = registry.loadDistrict('wuyi');
  assert.equal(p1, p2);
  assert.equal(registry.isDistrictLoaded('wuyi'), false);

  release();
  const [m1, m2] = await Promise.all([p1, p2]);
  assert.equal(calls, 1);
  assert.deepEqual(m1, { id: 'wuyi', ready: true });
  assert.equal(m1, m2);
  assert.equal(registry.isDistrictLoaded('wuyi'), true);
  assert.deepEqual(registry.getLoadedDistricts(), ['wuyi']);

  const m3 = await registry.loadDistrict('wuyi');
  assert.equal(calls, 1);
  assert.equal(m3, m1);
});

test('district-registry clears failed loadDistrict entry so retries succeed', async () => {
  let attempts = 0;
  const registry = createDistrictRegistry({
    juzizhou: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('transient network failure');
      return { id: 'juzizhou', attempt: attempts };
    },
  });

  await assert.rejects(() => registry.loadDistrict('juzizhou'), /transient network failure/);
  assert.equal(registry.isDistrictLoaded('juzizhou'), false);
  assert.deepEqual(registry.getLoadedDistricts(), []);

  const mod = await registry.loadDistrict('juzizhou');
  assert.deepEqual(mod, { id: 'juzizhou', attempt: 2 });
  assert.equal(registry.isDistrictLoaded('juzizhou'), true);
});

test('public-esm lazy chunk rules cover district and non-welcome modules', () => {
  const requiredModules = [
    'wuyi',
    'juzizhou-fireworks',
    'old-street-vignettes',
    'ambient-city-life',
    'g4-water-micro-detail',
    'wuyi-circulation-plan',
    'wuyi-indoor-retail',
    'scenic-compounds-data',
    'economy-ui',
    'npc-dialogue',
    'social-emotes',
    'food-play',
    'changsha-building-interiors',
    'city-stories',
    'audio-guide-v2',
  ];

  for (const name of requiredModules) {
    assert.equal(LAZY_BUNDLE_MODULES.includes(name), true, `missing ${name} in LAZY_BUNDLE_MODULES`);
    assert.equal(isLazyBundleChunk(`./assets/bundles/chunk-${name}-ABCDEF12.js`), true, `pattern missed ${name}`);
  }

  for (const name of EXPANSION_LAZY_BUNDLE_MODULES) {
    assert.equal(isLazyBundleChunk(`./assets/bundles/chunk-${name}-12345678.js`), true, `pattern missed ${name}`);
  }

  assert.equal(isLazyBundleChunk('./assets/bundles/chunk-core-12345678.js'), false);
});

test('public-esm preloads never inject heavy data JSON files', async () => {
  const source = await readFile(resolve('scripts/lib/public-esm.mjs'), 'utf8');
  for (const dataFile of ['graph.json', 'bridge-elevations.json', 'building-exteriors.runtime.json']) {
    assert.equal(source.includes(dataFile), false, `unexpected preload reference to ${dataFile}`);
  }
  const buildSource = await readFile(resolve('scripts/build.mjs'), 'utf8');
  assert.equal(buildSource.includes('isLazyBundleChunk'), true);
});
