import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const readText = rel => fs.readFileSync(path.join(root, rel), 'utf8');

test('world.mjs removes 3.5ms welcome burst clamp and wires residency & prefetch hooks', () => {
  const src = readText('src/world.mjs');
  assert.doesNotMatch(src, /Math\.min\(\s*3\.5\s*,\s*plan\.burstBudgetMs\s*\)/);
  assert.match(src, /drainBudget\('chunks',\s*\{\s*budgetMs:\s*plan\.burstBudgetMs\s*\}\)/);
  assert.match(src, /function prefetchChunk\(/);
  assert.match(src, /function requestWuyiInteriorHydrate\(/);
  assert.match(src, /function updateIndoorResidencyThrottled\(/);
  assert.match(src, /wuyiKit\.updateIndoorResidency\(/);
  assert.match(src, /Object\.defineProperty\(api,\s*'prefetchChunk'/);
  assert.match(src, /Object\.defineProperty\(api,\s*'requestWuyiInteriorHydrate'/);
});

test('app.mjs integrates 5-state boot prefetch machine and releases startup budget in PLAYING', () => {
  const src = readText('src/app.mjs');
  assert.match(src, /import\s*\{[^}]*BOOT_PHASES[^}]*createBootPrefetchStateMachine[^}]*\}\s*from\s*'\.\/world\/welcome-director\.mjs'/);
  assert.match(src, /createBootPrefetchStateMachine\(\{[\s\S]*spawnChunkKey:\s*'-3_0'/);
  assert.match(src, /BOOT_PHASES\.WELCOME_IDLE_PREFETCH/);
  assert.match(src, /world\.prefetchChunk\(snap\.spawnChunkKey,\s*\{\s*priority:\s*'prefetch'\s*\}\)/);
  assert.match(src, /bootPrefetchMachine\.startWelcomeReveal\(/);
  assert.match(src, /bootPrefetchMachine\.enterWorld\(/);
  assert.match(src, /bootPrefetchMachine\.completeEnter\(/);
  assert.match(src, /releaseWelcomeBudgetAuth\(\)/);
  assert.match(src, /document\.addEventListener\('visibilitychange'/);
});

test('sw.js includes Wave 17 core modules in shell precache list', () => {
  const src = readText('sw.js');
  assert.match(src, /'\.\/src\/chunk-geometry-kernel\.mjs'/);
  assert.match(src, /'\.\/src\/indoor-residency\.mjs'/);
  assert.match(src, /'\.\/src\/district-registry\.mjs'/);
});
