import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..');
const readSrc = (rel) => readFileSync(join(rootDir, 'src', rel), 'utf8');

test('Stage 1: app.mjs uses 40ms cover-hidden burst, pauses hidden canvas renders, and defers gameplay overlays to enterWorld', () => {
  const app = readSrc('app.mjs');
  assert.match(app, /Boolean\(preTickStreaming\.welcomeHeroReady && preTickStreaming\.neighborhoodReady && preTickStreaming\.welcomeChunksReady\)/);
  assert.match(app, /const coverStillOpaque=\$\('welcome'\)\?\.dataset\?\.sceneReady!=='true';/);
  assert.match(app, /const waitingForHiddenHero=!session\.started && !welcomeSceneReady && lastRender>0;/);
  assert.match(app, /if\(!session\.started && !welcomeStaticCover && welcomeSceneReady\)welcomeFrames\+\+;/);
  assert.match(app, /if\(session\.started\)loadGameplayModules\(\);/);
  assert.match(app, /if\(session\.started\)mountV7Overlays\(\);/);
  assert.match(app, /loadGameplayModules\(\);mountV7Overlays\(\);/);
});

test('Stage 1: world.mjs defers scenic-compounds-data during welcomePreview and allows parallel mobile skyline fetch', () => {
  const world = readSrc('world.mjs');
  assert.match(world, /setScenicCompoundsDeferred\(welcomePreview\);/);
  assert.match(world, /setScenicCompoundsDeferred\(next\);/);
  assert.match(world, /ensureScenicCompoundsLoaded\(\{\s*force:\s*true\s*\}\)/);
  assert.match(world, /entry\.scenicCompoundsHydrated=isScenicCompoundsLoaded\(\);/);
  assert.match(world, /if \(entry\.scenicCompoundsHydrated === false && hasScenicCompoundOverlap\(entry\)\)/);
  assert.match(world, /const parallelAllowed = !lowMemory && \(plan\.keepKeys\.includes\(skylineChunk\) \|\| inflight\.has\(welcomeDirectorConfig\.requiredChunk\) \|\| entries\.has\(welcomeDirectorConfig\.requiredChunk\)\);/);
});
