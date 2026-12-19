import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const ROOT = resolve(import.meta.dirname, '..');
const appSrc = readFileSync(resolve(ROOT, 'src/app.mjs'), 'utf8');
const loaderSrc = readFileSync(resolve(ROOT, 'src/gameplay-runtime-loader.mjs'), 'utf8');

const MIGRATED_MODULES = [
  'game-hud.mjs',
  'economy-ui.mjs',
  'economy-core.mjs',
  'scooter-session.mjs',
  'hud-motion-a11y.mjs',
];

test('WP27-A: src/app.mjs has no static imports of the 5 migrated gameplay modules', () => {
  for (const mod of MIGRATED_MODULES) {
    const staticImportRe = new RegExp(`^\\s*import\\s+[\\s\\S]*?from\\s+['"]\\.\\/${mod.replace('.', '\\.')}['"]`, 'm');
    assert.equal(staticImportRe.test(appSrc), false, `expected no static import of ./${mod} in src/app.mjs`);
  }
});

test('WP27-A: gameplay-runtime-loader.mjs lazy-loads all 5 migrated modules in loadGameplayRuntime()', () => {
  const expectedLoaders = [
    'loadGameHud',
    'loadEconomyUi',
    'loadEconomyCore',
    'loadScooterSession',
    'loadHudMotionA11y',
  ];
  for (const fn of expectedLoaders) {
    assert.match(loaderSrc, new RegExp(`export function ${fn}\\(`));
  }
  for (const mod of MIGRATED_MODULES) {
    assert.match(loaderSrc, new RegExp(`import\\(['"]\\.\\/${mod.replace('.', '\\.')}['"]\\)`));
  }
  const rtBlockMatch = loaderSrc.match(/export function loadGameplayRuntime\(\)[\s\S]*?\n\}/);
  assert.ok(rtBlockMatch, 'loadGameplayRuntime() should exist');
  for (const fn of expectedLoaders) {
    assert.match(rtBlockMatch[0], new RegExp(`${fn}\\(\\)`));
  }
});

test('WP27-A: bootOrchestrator defers hud-and-overlays creation during welcome screen', () => {
  const stageMatch = appSrc.match(/bootOrchestrator\.registerStage\('hud-and-overlays',\{[\s\S]*?\n\s*\}\);/);
  assert.ok(stageMatch, 'hud-and-overlays stage should exist');
  assert.match(stageMatch[0], /if\(session\.started\)await ensureGameplayHud\(\);/);
  assert.match(stageMatch[0], /await ensureGameplayHud\(\);/);
  assert.match(stageMatch[0], /\{ready:false,deferred:true\}/);
});

test('WP27-A: start(), continueJourney(), and enterWorld() await runtime/HUD before economy & restore', () => {
  assert.match(appSrc, /async function ensureGameplayHud\(\)/);
  assert.match(appSrc, /async function enterWorld\(\)[\s\S]*?await runtimeReady;[\s\S]*?await ensureGameplayHud\(\);/);
  assert.match(appSrc, /async function start\(\)[\s\S]*?await ensureGameplayRuntime\(\);await ensureGameplayHud\(\);/);
  assert.match(appSrc, /async function continueJourney\(\)[\s\S]*?await ensureGameplayRuntime\(\);await ensureGameplayHud\(\);/);
});
