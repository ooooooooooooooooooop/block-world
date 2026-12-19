import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const SLIMMED_MODULES = [
  'economy-store.mjs',
  'night-market.mjs',
  'changsha-milktea.mjs',
  'noodle-shop.mjs',
  'phone-app-features.mjs',
  'fashion-barber.mjs',
  'food-purchase-handoff.mjs',
  'mobility-sheet-ui.mjs',
  'npc-dialogue.mjs',
];

test('WP26-A: app.mjs removes 9 heavy non-welcome static imports in favor of gameplay-runtime-loader.mjs', () => {
  const appSrc = fs.readFileSync(path.join(rootDir, 'src', 'app.mjs'), 'utf8');
  for (const mod of SLIMMED_MODULES) {
    const staticImportRe = new RegExp(`^\\s*import\\b[^;]*['"]\\.\\/${mod.replace('.', '\\.')}['"]`, 'm');
    assert.equal(staticImportRe.test(appSrc), false, `Expected ${mod} not to be statically imported in src/app.mjs`);
  }
  assert.match(appSrc, /import\s*\{[^}]*loadGameplayRuntime[^}]*\}\s*from\s*'\.\/gameplay-runtime-loader\.mjs'/);
  assert.match(appSrc, /loadGameplayRuntime\(\)\.then\(hydrateGameplayRuntime\)/);
});

test('WP26-A: gameplay-runtime-loader.mjs uses dynamic import() and coalesces concurrent calls', () => {
  const loaderSrc = fs.readFileSync(path.join(rootDir, 'src', 'gameplay-runtime-loader.mjs'), 'utf8');
  for (const mod of SLIMMED_MODULES) {
    assert.match(loaderSrc, new RegExp(`import\\(['"]\\.\\/${mod.replace('.', '\\.')}['"]\\)`));
  }
  assert.match(loaderSrc, /inFlight\.has\(key\)/);
  assert.match(loaderSrc, /cache\.has\(key\)/);
});

test('WP26-A-rework: gameplay-runtime-loader coalesces concurrent calls and retries after failure', async () => {
  const { createCoalescedLoader } = await import('../src/gameplay-runtime-loader.mjs');
  const load = createCoalescedLoader();

  let calls = 0;
  let resolveFirst;
  const importer = () => new Promise((resolve) => {
    calls += 1;
    resolveFirst = resolve;
  });

  const p1 = load('mod-a', importer);
  const p2 = load('mod-a', importer);
  assert.equal(p1, p2, 'concurrent callers must share the same in-flight promise');
  assert.equal(calls, 1, 'importer must only be invoked once while in flight');
  resolveFirst({ ok: 1 });
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.deepEqual(r1, { ok: 1 });
  assert.equal(r1, r2);

  // Subsequent call uses cache
  const r3 = await load('mod-a', importer);
  assert.equal(calls, 1, 'cached module must not re-invoke importer');
  assert.equal(r3, r1);

  // Failure clears inFlight and allows clean retry
  let failCalls = 0;
  const flakyImporter = async () => {
    failCalls += 1;
    if (failCalls === 1) throw new Error('transient');
    return { ok: 2 };
  };
  await assert.rejects(() => load('mod-b', flakyImporter), /transient/);
  const recovered = await load('mod-b', flakyImporter);
  assert.equal(failCalls, 2, 'failed import must be retryable');
  assert.deepEqual(recovered, { ok: 2 });
});

test('WP26-A-rework: app.mjs hydrates foodCounters/shopLocations, awaits runtime in bindEconomy, and uses safe proxy defaults', () => {
  const appSrc = fs.readFileSync(path.join(rootDir, 'src', 'app.mjs'), 'utf8');
  assert.match(appSrc, /teaCounters\.splice\(0,teaCounters\.length,\.\.\.MILK_TEA_BRANDS\)/);
  assert.match(appSrc, /noodleCounters\.splice\(0,noodleCounters\.length,\.\.\.NOODLE_SHOPS\)/);
  assert.match(appSrc, /foodCounters\.splice\(0,foodCounters\.length,\.\.\.teaCounters,\.\.\.noodleCounters\)/);
  assert.match(appSrc, /shopLocations\.splice\(0,shopLocations\.length,\.\.\.baseShops/);
  assert.match(appSrc, /async function bindEconomy\(\)\{\s*await ensureGameplayRuntime\(\);/);
  assert.match(appSrc, /if\(!session\.started\)return \{ready:false,deferred:true\};/);
  assert.match(appSrc, /resolveSplitViewState=\([^)]*\)=>_phoneAppFeaturesMod\?\.resolveSplitViewState\?\.\(\.\.\.args\)\?\?\{ok:false,splitView:null\}/);
  assert.match(appSrc, /quoteServiceTransaction=\([^)]*\)=>_fashionBarberMod\?\.quoteServiceTransaction\?\.\(\.\.\.args\)\?\?\{ok:false\}/);
  assert.match(appSrc, /buildSharedRideSheet=\([^)]*\)=>_mobilitySheetUiMod\?\.buildSharedRideSheet\?\.\(\.\.\.args\)\?\?''/);
  assert.match(appSrc, /buildTaxiSheet=\([^)]*\)=>_mobilitySheetUiMod\?\.buildTaxiSheet\?\.\(\.\.\.args\)\?\?''/);
  assert.match(appSrc, /dialoguePicker\?\.pick\(pickOptions\)\?\?null/);
  assert.match(appSrc, /dialoguePicker\?\.pick\(npcConversation\.pickOptions\)\?\?null/);
  assert.match(appSrc, /shopId===BARBER_SHOP\?\.id/);
  assert.match(appSrc, /if\(!NIGHT_MARKET_STALL\|\|/);
});
