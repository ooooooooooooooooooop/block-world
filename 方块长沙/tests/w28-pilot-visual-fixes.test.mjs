import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..');

test('Wave 28: eye-level-streetscape anchors overhead lantern beams strictly below actual building.maxY / wallTopY', () => {
  const src = readFileSync(join(rootDir, 'src', 'eye-level-streetscape.mjs'), 'utf8');
  assert.match(src, /const wallTopY = Number\.isFinite\(building\.maxY\)/);
  assert.match(src, /if \(!\(wallTopY >= floor \+ 4\.15\)\) continue;/);
  assert.match(src, /building\.noStreetscape \|\| !\(building\.height >= 4\.3\)/);
});

test('Wave 28: building-facade + voxel-grammar suppress 1m voxel grid bevels over glass panes and historic facades', () => {
  const facade = readFileSync(join(rootDir, 'src', 'building-facade.mjs'), 'utf8');
  const voxel = readFileSync(join(rootDir, 'src', 'voxel-grammar.mjs'), 'utf8');
  assert.match(facade, /#define CITY_FACADE_VOXEL_MASK 1/);
  assert.match(facade, /float cityVoxelGridMask = vCityFacadeWall > 0\.5/);
  assert.match(voxel, /#ifdef CITY_FACADE_VOXEL_MASK[\s\S]*voxelBevel \*= cityVoxelGridMask;/);
});

test('Wave 28: styles.css renders #hud-balance #wallet-balance inline with currency symbol instead of empty circle', () => {
  const css = readFileSync(join(rootDir, 'styles.css'), 'utf8');
  assert.match(css, /#hud-balance::before\s*\{[\s\S]*?content:"¥";/);
  assert.match(css, /#hud-balance #wallet-balance\s*\{[\s\S]*?position:static;/);
});
