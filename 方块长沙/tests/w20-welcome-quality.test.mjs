import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const worldSource = readFileSync(join(__dirname, '..', 'src', 'world.mjs'), 'utf8');

test('WELCOME_DIRECTOR_CONFIG preserves landscape exactly and frames portrait skyline plus Dufu Pavilion', () => {
  const landscapeMatch = worldSource.match(
    /landscape:\s*\{\s*position:\s*\{\s*x:\s*(-?\d+(?:\.\d+)?),\s*y:\s*(-?\d+(?:\.\d+)?),\s*z:\s*(-?\d+(?:\.\d+)?)\s*\},\s*target:\s*\{\s*x:\s*(-?\d+(?:\.\d+)?),\s*y:\s*(-?\d+(?:\.\d+)?),\s*z:\s*(-?\d+(?:\.\d+)?)\s*\},\s*fov:\s*(-?\d+(?:\.\d+)?),?\s*\}/,
  );
  assert.ok(landscapeMatch, 'landscape config should exist');
  assert.deepEqual(
    landscapeMatch.slice(1).map(Number),
    [-3762, 46.5, 1408, -3670, 61, 1222, 45],
    'landscape shot must remain byte-for-byte faithful',
  );

  const portraitMatch = worldSource.match(
    /portrait:\s*\{\s*position:\s*\{\s*x:\s*(-?\d+(?:\.\d+)?),\s*y:\s*(-?\d+(?:\.\d+)?),\s*z:\s*(-?\d+(?:\.\d+)?)\s*\},\s*target:\s*\{\s*x:\s*(-?\d+(?:\.\d+)?),\s*y:\s*(-?\d+(?:\.\d+)?),\s*z:\s*(-?\d+(?:\.\d+)?)\s*\},\s*fov:\s*(-?\d+(?:\.\d+)?),?\s*\}/,
  );
  assert.ok(portraitMatch, 'portrait config should exist');
  assert.deepEqual(
    portraitMatch.slice(1).map(Number),
    [-3852, 46.5, 1465, -3640, 38, 1262, 74],
    'portrait shot should frame both -4_0 skyline towers and Dufu Pavilion cleanly inside 390x844',
  );
});

test('renderOutdoor enables mobile welcome reflections with EXT_color_buffer_half_float and direct pass fallback', () => {
  assert.match(worldSource, /const\s+mobileWelcomeReflection\s*=\s*Boolean\(welcomePreview\s*&&\s*mobile\);/);
  assert.match(
    worldSource,
    /const\s+supportsFloatRender\s*=\s*Boolean\(renderer\.extensions\?\.has\?\.\('EXT_color_buffer_float'\)\s*\|\|\s*renderer\.extensions\?\.has\?\.\('EXT_color_buffer_half_float'\)\);/,
  );
  assert.match(
    worldSource,
    /riverReflection\.prepare\(\{\.\.\.river,quality:reflections\?options\.quality:'low',mobileWelcome:mobileWelcomeReflection,originX:renderOriginX,originZ:renderOriginZ\}\);/,
  );
  assert.match(
    worldSource,
    /if\s*\(directPlanarReflection\)\s*\{\s*riverReflection\.pass\(\{renderer,scene,camera,resolution:g4DrawSize\}\);\s*\}/,
  );
  assert.match(
    worldSource,
    /if\s*\(reflections\s*&&\s*!directPlanarReflection\s*&&\s*!post\s*&&\s*selectiveBloom\.evidence\(\)\.reason==='unavailable'\)/,
  );
});

test('queueMeshPrograms uses compileAsync safely when KHR_parallel_shader_compile is supported', () => {
  assert.match(
    worldSource,
    /if\(typeof renderer\.compileAsync==='function'&&renderer\.extensions\?\.has\?\.\('KHR_parallel_shader_compile'\)\)\{[\s\S]{0,260}Promise\.resolve\(renderer\.compileAsync\(sample,camera,scene\)\)\.catch\(\(\)=>\{\}\)[\s\S]{0,260}\}else\{\s*renderer\.compile\(sample,camera,scene\);\s*\}/,
  );
});

test('welcome lowMemory gating relies on memoryGovernor stopPrefetch rather than unconditional isAppleMobile', () => {
  const matches = [...worldSource.matchAll(/const\s+lowMemory\s*=\s*([^;]+);/g)].map((m) => m[1].trim());
  assert.ok(matches.length >= 2, 'expected lowMemory checks in getWelcomeChunkPlan and skyline loader');
  for (const expr of matches) {
    assert.equal(expr, 'Boolean(memoryGovernor?.getSnapshot().stopPrefetch)');
  }
});
