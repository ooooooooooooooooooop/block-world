import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('WP19-03 / WP-A1: index.html defers district-boundaries.geojson out of critical head preloads', () => {
  const html = read('index.html');
  assert.doesNotMatch(
    html,
    /<link\s+rel="preload"\s+href="\.\/data\/district-boundaries\.geojson"\s+as="fetch"\s+crossorigin\s*>/,
    'index.html should defer 323KB district-boundaries.geojson out of critical t=0 preloads'
  );
  const appSrc = read('src/app.mjs');
  assert.match(
    appSrc,
    /loadOptionalJson\('\.\/data\/district-boundaries\.geojson'/,
    'app.mjs should load district-boundaries.geojson asynchronously after welcome is ready'
  );
});

test('WP19-03: world.mjs preserves welcomeChunksReady, exposes welcomeHeroReady and setWelcomeCoverRevealed, and calls prepareContinuous safely', () => {
  const worldSrc = read('src/world.mjs');
  // Preserve welcomeChunksReady exact semantics (matches runtime-json-slim.test.mjs:242)
  assert.match(
    worldSrc,
    /const welcomeChunksReady = canUseWelcomeDirector\(\)\s*\?\s*\(welcomeSnapshot\?\.mode === 'welcome'\s*\?\s*welcomeSnapshot\.requiredReady/,
    'world.mjs must preserve welcomeChunksReady semantics'
  );
  // Expose welcomeHeroReady in getStreamingStatus()
  assert.match(worldSrc, /let welcomeHeroReady = neighborhoodReady;/);
  assert.match(worldSrc, /welcomeHeroReady = Boolean\(welcomeSnapshot\.requiredReady && neighborhoodReady\);/);
  assert.match(worldSrc, /welcomeHeroReady = Boolean\(welcomeSnapshot\.requiredReady && entries\.has\(skylineChunk\)\);/);
  assert.match(worldSrc, /return\s*\{[\s\S]*?welcomeChunksReady,[\s\S]*?welcomeHeroReady,[\s\S]*?\};/);

  // Welcome cover reveal gates welcomeDirectorElapsedSec
  assert.match(worldSrc, /let welcomeCoverRevealed = false;/);
  assert.match(worldSrc, /function setWelcomeCoverRevealed\(revealed = true\)/);
  assert.match(worldSrc, /if \(!welcomeCoverRevealed\)\s*\{\s*welcomeDirectorElapsedSec = 0;\s*\}/);
  assert.match(worldSrc, /Object\.defineProperty\(api,'setWelcomeCoverRevealed',\{[\s\S]*?enumerable:false/);

  // Optional prepareContinuous call before material creation
  assert.match(worldSrc, /materials\.prepareContinuous\?\.\(\);/);
});

test('WP19-03: app.mjs gates welcomeSceneReady on welcomeHeroReady and notifies world on reveal', () => {
  const appSrc = read('src/app.mjs');
  assert.match(appSrc, /const welcomeHeroReady=streamingStatus/);
  assert.match(appSrc, /typeof streamingStatus\.welcomeHeroReady==='boolean'/);
  assert.match(appSrc, /const welcomeSceneReady=!welcomeStreaming && \(welcomeHeroReady \|\| welcomeHeroFallbackReady\) && !welcomeStaticCover;/);
  assert.match(appSrc, /world\.setWelcomeCoverRevealed\?\.\(true\);\s*[\r\n]+\s*\$\('welcome'\)\.dataset\.sceneReady='true';/);
});
