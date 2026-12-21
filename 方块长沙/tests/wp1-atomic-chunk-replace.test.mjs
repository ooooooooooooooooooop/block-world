import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

test('WP1-fix: loadChunkKey uses atomic replace instead of retiring welcomeLite/stale chunk early', () => {
  const worldSrc = fs.readFileSync(path.join(rootDir, 'src/world.mjs'), 'utf8');
  const streamingSrc = fs.readFileSync(path.join(rootDir, 'src/chunk-streaming.mjs'), 'utf8');

  // chunk-streaming.mjs forwards replace option to pipeline.requestChunk
  assert.match(streamingSrc, /request\(key,\s*explicit\s*=\s*false,\s*\{\s*replace\s*=\s*false\s*\}\s*=\s*\{\}\)/);
  assert.match(streamingSrc, /\{\s*priority:\s*rank,\s*replace\s*\}/);

  // loadChunkKey must NOT call inflight.retire(key) or detachChunk(entry) before inflight.request
  const loadStart = worldSrc.indexOf('function loadChunkKey(key,explicit=false)');
  assert.ok(loadStart > 0, 'loadChunkKey must exist');
  const loadBody = worldSrc.slice(loadStart, loadStart + 1100);
  assert.doesNotMatch(loadBody, /inflight\.retire\(key\)/, 'loadChunkKey must not retire old chunk before replacement is ready');
  assert.doesNotMatch(loadBody, /detachChunk\(entry\)/, 'loadChunkKey must not detach old chunk before replacement is ready');
  assert.match(loadBody, /replace\s*=\s*true/);
  assert.match(loadBody, /inflight\.request\(key,explicit,\{replace:true\}\)/);
});

test('WP1-fix: publishChunk swaps atomically and detachChunk guards shared per-key state', () => {
  const worldSrc = fs.readFileSync(path.join(rootDir, 'src/world.mjs'), 'utf8');

  const pubStart = worldSrc.indexOf('function publishChunk(key,entry,trackResource)');
  assert.ok(pubStart > 0, 'publishChunk must exist');
  const pubBody = worldSrc.slice(pubStart, pubStart + 3200);
  assert.match(pubBody, /const previousEntry=entries\.get\(key\);/);
  assert.match(pubBody, /if\(previousEntry&&previousEntry!==entry\)\{\s*detachChunk\(previousEntry\);\s*\}/);

  const detachStart = worldSrc.indexOf('function detachChunk(entry)');
  assert.ok(detachStart > 0, 'detachChunk must exist');
  const detachBody = worldSrc.slice(detachStart, detachStart + 3500);
  assert.match(detachBody, /const isCurrent=entries\.get\(entry\.key\)===entry;/);
  assert.match(detachBody, /if\(isCurrent\)\{/);
  assert.match(detachBody, /if\(isCurrent\)for\(let i=npcs\.length-1;i>=0;i--\)if\(npcs\[i\]\.entryKey===entry\.key\)parkNpc\(i\);/);
});

test('WP1-fix: hydrateSpawnChunk requires non-welcomeLite, non-stale, mounted entry', () => {
  const worldSrc = fs.readFileSync(path.join(rootDir, 'src/world.mjs'), 'utf8');
  const hydStart = worldSrc.indexOf('function hydrateSpawnChunk()');
  assert.ok(hydStart > 0, 'hydrateSpawnChunk must exist');
  const hydBody = worldSrc.slice(hydStart, hydStart + 2600);
  assert.match(hydBody, /const isReadySpawnEntry\s*=\s*Boolean\(/);
  assert.match(hydBody, /\(!entry\.welcomeLite\s*\|\|\s*welcomePreview\)/);
  assert.match(hydBody, /!isStaleScenicChunk\(entry\)/);
  assert.match(hydBody, /entries\.get\(key\)\s*===\s*entry/);
  assert.match(hydBody, /entry\.group\?\.parent\s*===\s*worldRoot/);
});
