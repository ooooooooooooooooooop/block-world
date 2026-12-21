import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const worldSrc = fs.readFileSync(path.join(rootDir, 'src/world.mjs'), 'utf8');

test('WP-C: isSpawnChunkReady strictly validates active playing spawn entry', () => {
  const fnStart = worldSrc.indexOf('function isSpawnChunkReady()');
  assert.ok(fnStart > 0, 'isSpawnChunkReady must exist');
  const fnBody = worldSrc.slice(fnStart, fnStart + 650);
  assert.match(fnBody, /if\s*\(\s*disposed\s*\|\|\s*welcomePreview\s*\|\|\s*!spawnChunkHydrated\s*\)\s*return false;/);
  assert.match(fnBody, /!entry\.welcomeLite/);
  assert.match(fnBody, /!isStaleScenicChunk\(entry\)/);
  assert.match(fnBody, /entries\.get\(key\)\s*===\s*entry/);
  assert.match(fnBody, /entry\.group\?\.parent\s*===\s*worldRoot/);
  assert.match(fnBody, /sampleTerrain\(entry,\s*player\.x,\s*player\.z\)\s*!=\s*null/);
  assert.match(worldSrc, /isSpawnChunkHydrated:\s*\{\s*value:\s*\(\)\s*=>\s*isSpawnChunkReady\(\)\s*\}/);
});

test('WP-C: hydrateSpawnChunk never marks global spawnChunkHydrated during welcomePreview', () => {
  const hydStart = worldSrc.indexOf('function hydrateSpawnChunk()');
  assert.ok(hydStart > 0, 'hydrateSpawnChunk must exist');
  const hydBody = worldSrc.slice(hydStart, hydStart + 3200);
  assert.match(hydBody, /if\s*\(\s*spawnChunkHydrated\s*&&\s*isSpawnChunkReady\(\)\s*\)\s*return Promise\.resolve\(true\);/);
  assert.match(hydBody, /const hydrateInWelcome\s*=\s*welcomePreview;/);
  assert.match(hydBody, /spawnChunkHydrateMeta\?\.welcomePreview\s*===\s*welcomePreview/);
  assert.match(hydBody, /if\s*\(\s*!welcomePreview\s*&&\s*!hydrateInWelcome\s*\)\s*\{\s*spawnChunkHydrated\s*=\s*true;\s*\}/);
});

test('WP-C: setWelcomePreview is idempotent and atomically replaces welcomeLite/stale chunks without early detach', () => {
  const fnStart = worldSrc.indexOf('function setWelcomePreview(active, options = undefined)');
  assert.ok(fnStart > 0, 'setWelcomePreview must exist');
  const fnBody = worldSrc.slice(fnStart, fnStart + 3400);

  // Idempotent guard when mode unchanged
  assert.match(fnBody, /if\s*\(\s*!changed\s*&&\s*!options\?\.retryScenicCompounds\s*&&\s*!\(next\s*&&\s*\(!welcomeSavedState\s*\|\|\s*options\)\)\s*\)\s*\{\s*return;\s*\}/);

  // Clears stale spawn hydration flag when exiting welcome preview if not ready
  assert.match(fnBody, /if\s*\(\s*!isSpawnChunkReady\(\)\s*\)\s*\{\s*spawnChunkHydrated\s*=\s*false;\s*clearSpawnHydrateCache\(\);\s*\}/);

  // Must NOT early-retire or detach welcomeLite or stale scenic chunks
  assert.doesNotMatch(fnBody, /inflight\.retire\(/, 'setWelcomePreview must not retire chunks before replacement is ready');
  assert.doesNotMatch(fnBody, /detachChunk\(/, 'setWelcomePreview must not detach chunks before replacement is ready');

  // Must use loadChunkKey(key, true) for atomic replacement
  assert.match(fnBody, /if\s*\(\s*entry\.welcomeLite\s*\)[\s\S]{0,220}loadChunkKey\(key,\s*true\)/);
  assert.match(fnBody, /if\s*\(\s*isStaleScenicChunk\(entry\)\s*\)[\s\S]{0,220}loadChunkKey\(key,\s*true\)/);
});
