import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..');

test('Stage 2: public-esm preloads src/app.mjs static import closure at t=0', () => {
  const src = readFileSync(join(rootDir, 'scripts', 'lib', 'public-esm.mjs'), 'utf8');
  assert.match(src, /if\s*\(entries\['src\/app\.mjs'\]\)\s*visit\(entries\['src\/app\.mjs'\]\);/);
});

test('Stage 3+4: world.mjs builds welcomeLite chunks without gameplay-only walk/streetLife/NPC/traffic and upgrades all welcomeLite synchronously on exit', () => {
  const world = readFileSync(join(rootDir, 'src', 'world.mjs'), 'utf8');
  const app = readFileSync(join(rootDir, 'src', 'app.mjs'), 'utf8');
  assert.match(world, /const walkSurfaceIndex=entry\.walkSurfaceIndex\?\.within\(\.\.\.box\)\?\?null;/);
  assert.match(world, /const isWelcomeLite=Boolean\(welcomePreview&&entry\.key!==keyAt\(player\.x,player\.z\)\);\s*entry\.welcomeLite=isWelcomeLite;/);
  assert.match(world, /if\(isWelcomeLite\)\{\s*entry\.cameraOccluders=\[\];/);
  assert.match(world, /if\(isWelcomeLite\)return;\s*const stoolSurface=/);
  assert.match(world, /if\(!entry\.welcomeLite\)\{\s*spawnNpcs\(entry\);/);
  assert.match(world, /if\(!entry\.welcomeLite&&entry\.streetCorners\?\.length\)streetCorners\.mount\(entry,entry\.streetCorners\);/);
  assert.match(world, /if \(entry\.welcomeLite\)\s*\{/);
  assert.match(world, /if \(entry\.scenicCompoundsHydrated === false && hasScenicCompoundOverlap\(entry\)\)/);
  assert.match(app, /world\.setWelcomePreview\?\.\(false,\{skipSpawnHydrate:true\}\);[\s\S]{0,200}world\.quickTravelTo/);
});
