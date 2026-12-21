import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

test('WP7: dealership catalog cards appear above comparison table and preserve locate button', () => {
  const src = read('src/economy-ui.mjs');
  const catalogIdx = src.indexOf('data-dealer-catalog');
  const detailsIdx = src.indexOf('class="phone-compare-details"');
  const compareIdx = src.indexOf('data-compare-result');
  assert.ok(catalogIdx > 0, 'missing data-dealer-catalog');
  assert.ok(detailsIdx > catalogIdx, 'comparison details must follow catalog cards');
  assert.ok(compareIdx > detailsIdx, 'comparison table must live inside details');
  assert.match(src, /container\.onclick\s*=/, 'locate click handler must be delegated on container');
});

test('WP7: photo filter select has safe non-empty natural fallback and resyncs after runtime load', () => {
  const src = read('src/app.mjs');
  assert.match(src, /Array\.isArray\(list\)&&list\.length\?list:\['natural'\]/);
  assert.match(src, /_phoneAppFeaturesMod=rt\.phoneAppFeatures;\r?\n\s*syncPhoneCameraControl\(\);/);
  assert.match(src, /syncPhotoHour\(world\.getClockState\(\)\.hour\);|syncPhoneCameraControl\(\);/);
});

test('WP5b: venue-runtime mounts clerk NPC, counter drink display, and signage texture with zero PointLight', () => {
  const src = read('src/venue-runtime.mjs');
  assert.match(src, /buildClerkNpcMesh/);
  assert.match(src, /buildCounterDrinkDisplay/);
  assert.match(src, /createInteriorSignageTexture/);
  assert.match(src, /YUEFANG_MILKTEA_DISPLAY_SPEC/);
  assert.match(src, /interior-signboard-menu/);
  assert.match(src, /function mountInteriorCounterShowcase/);
  assert.doesNotMatch(src, /new\s+THREE\.PointLight\b/);
});
