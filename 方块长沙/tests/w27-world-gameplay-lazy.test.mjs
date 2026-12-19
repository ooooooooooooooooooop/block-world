import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FISHING_ACTIVE_PHASES,
  __resetWorldGameplayLoaderForTests,
  ensureWorldGameplayModules,
  getWorldGameplayModules,
  isWorldGameplayModulesLoaded,
} from '../src/world-gameplay-loader.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const worldSrc = fs.readFileSync(path.join(ROOT, 'src', 'world.mjs'), 'utf8');
const loaderSrc = fs.readFileSync(path.join(ROOT, 'src', 'world-gameplay-loader.mjs'), 'utf8');

const MIGRATED_MODULES = [
  'npc-dialogue.mjs',
  'old-street-stalls.mjs',
  'fishing-visuals.mjs',
  'street-orders.mjs',
  'street-tricks.mjs',
  'street-toys.mjs',
];

test('WP27-B: world.mjs removes static imports for migrated pure gameplay modules', () => {
  for (const mod of MIGRATED_MODULES) {
    const staticRe = new RegExp(`^\\s*import\\s+[^\\n]*from\\s+['"]\\./${mod.replace('.', '\\.')}['"]`, 'm');
    assert.equal(staticRe.test(worldSrc), false, `${mod} must not be statically imported in world.mjs`);
  }
  assert.match(worldSrc, /from\s+['"]\.\/world-gameplay-loader\.mjs['"]/);
});

test('WP27-B: world-gameplay-loader uses dynamic import, deduplicates concurrency, and caches result', async () => {
  __resetWorldGameplayLoaderForTests();
  assert.equal(isWorldGameplayModulesLoaded(), false);
  assert.equal(getWorldGameplayModules(), null);
  assert.deepEqual(FISHING_ACTIVE_PHASES, ['charging', 'casting', 'waiting', 'biting', 'fighting', 'caught']);

  const [a, b] = await Promise.all([ensureWorldGameplayModules(), ensureWorldGameplayModules()]);
  assert.equal(a, b, 'concurrent calls must share the same cached module object');
  assert.equal(isWorldGameplayModulesLoaded(), true);
  assert.equal(getWorldGameplayModules(), a);

  for (const fnName of [
    'representativePlaceAt',
    'createOldStreetStalls',
    'createFishingVisuals',
    'createStreetOrders',
    'createStreetTricks',
    'createStreetHorn',
    'createStreetToys',
  ]) {
    assert.equal(typeof a[fnName], 'function', `expected ${fnName} to be loaded`);
  }
});

test('WP27-B: world.mjs hydrates gameplay modules on welcome exit, spawn hydrate, and quick travel with disposed guard', () => {
  assert.match(worldSrc, /function hydrateWorldGameplayModules\(\)\{\s*if\(disposed\)return Promise\.resolve\(null\);/);
  assert.match(worldSrc, /worldGameplayHydratePromise=ensureWorldGameplayModules\(\)\.then\(mod=>\{\s*if\(disposed\)return null;/);
  assert.match(worldSrc, /Promise\.all\(\[loadChunkKey\(key, true\), hydrateWorldGameplayModules\(\)\.catch\(\(\)=>null\)\]\)/);
  assert.match(worldSrc, /void hydrateWorldGameplayModules\(\)\.catch\(\(\)=>\{\}\);/);
  assert.match(worldSrc, /await hydrateWorldGameplayModules\(\)\.catch\(\(\)=>null\);/);
  assert.equal(/PointLight/.test(loaderSrc), false, 'world-gameplay-loader.mjs must not add PointLight');
});
