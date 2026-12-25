import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';
import {getLoadedModule, loadGameHud, warmEntryModules} from '../src/gameplay-runtime-loader.mjs';

// Intercept only the loader's import boundary. Exercise the production cache
// without loading the rendering graph or needing a browser.
function interceptHud(t, onImport) {
  const loader = new URL('../src/gameplay-runtime-loader.mjs', import.meta.url).href;
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL !== loader) return next(specifier, context);
      assert.equal(specifier, './game-hud.mjs');
      onImport();
      return {
        shortCircuit: true,
        url: 'data:text/javascript,export function createGameHud(){throw Error("unexpected HUD creation")}',
      };
    },
  });
  t.after(() => hooks.deregister());
}

test('R20 skips hidden, data-saving and weak connections before importing', async (t) => {
  let imports = 0;
  interceptHud(t, () => imports++);
  for (const [options, reason] of [
    [{hidden: true}, 'hidden'],
    [{connection: {saveData: true}}, 'saveData'],
    ...['slow-2g', '2g', '3g'].map(effectiveType => [{connection: {effectiveType}}, 'weak-network']),
  ]) {
    assert.deepEqual(await warmEntryModules(options), {status: 'skipped', reason});
  }
  assert.equal(imports, 0);
  assert.equal(getLoadedModule('game-hud'), null);
});

test('R20 shares a failed import with entry, then retries once for 32 concurrent warm-ups', async (t) => {
  const failure = new Error('temporary network failure');
  let imports = 0;
  interceptHud(t, () => {
    if (++imports === 1) throw failure;
  });
  const first = warmEntryModules();
  const joined = warmEntryModules();
  await assert.rejects(loadGameHud(), failure);
  for (const receipt of await Promise.all([first, joined])) {
    assert.deepEqual(receipt, {status: 'failed', key: 'game-hud', retryable: true, error: failure});
  }
  assert.equal(imports, 1);
  assert.equal(getLoadedModule('game-hud'), null);

  const calls = Array.from({length: 32}, () => warmEntryModules({effectiveType: '4g'}));
  const foreground = loadGameHud();
  assert.equal(loadGameHud(), foreground);
  const ready = {status: 'ready', key: 'game-hud'};
  for (const receipt of await Promise.all(calls)) assert.deepEqual(receipt, ready);
  assert.equal(getLoadedModule('game-hud'), await foreground);
  assert.deepEqual(await warmEntryModules(), ready);
  assert.equal(imports, 2, 'one failed attempt and one shared retry, including cache hits');
});
