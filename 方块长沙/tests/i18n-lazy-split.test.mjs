import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = path.join(ROOT, 'src');

test('no src module statically imports i18n-en.mjs', async () => {
  const entries = await fs.readdir(SRC_DIR, { withFileTypes: true });
  const staticImportRe = /\b(?:import|export)\b[^;]*?from\s*['"][^'"]*i18n-en\.mjs['"]/;
  const offenders = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.mjs')) continue;
    const text = await fs.readFile(path.join(SRC_DIR, entry.name), 'utf8');
    if (staticImportRe.test(text)) offenders.push(entry.name);
  }
  assert.deepEqual(offenders, []);

  const i18nText = await fs.readFile(path.join(SRC_DIR, 'i18n.mjs'), 'utf8');
  assert.match(i18nText, /import\(['"]\.\/i18n-en\.mjs['"]\)/);
});

test('esbuild splits i18n-en.mjs out of i18n.mjs entry chunk and app.mjs critical graph', async () => {
  const i18nBundle = await build({
    absWorkingDir: ROOT,
    entryPoints: ['src/i18n.mjs'],
    outdir: 'assets/bundles',
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    charset: 'utf8',
    metafile: true,
    write: false,
    entryNames: '[name]-[hash]',
    chunkNames: 'chunk-[name]-[hash]',
  });

  const i18nOutputs = i18nBundle.metafile.outputs;
  const i18nEntry = Object.keys(i18nOutputs).find(out => i18nOutputs[out].entryPoint === 'src/i18n.mjs');
  assert.ok(i18nEntry, 'expected bundled i18n entry');
  assert.equal(
    Object.keys(i18nOutputs[i18nEntry].inputs).some(input => input.endsWith('src/i18n-en.mjs')),
    false,
    'i18n.mjs entry chunk must not include i18n-en.mjs'
  );

  const enChunkEntry = Object.entries(i18nOutputs).find(([, meta]) =>
    Object.keys(meta.inputs).some(input => input.endsWith('src/i18n-en.mjs'))
  );
  assert.ok(enChunkEntry, 'expected a dedicated async chunk for i18n-en.mjs');
  const [enChunkPath, enChunkMeta] = enChunkEntry;
  assert.notEqual(enChunkPath, i18nEntry);
  assert.ok(enChunkMeta.bytes > 60_000, `expected split i18n-en chunk > 60KB, got ${enChunkMeta.bytes}`);

  const appBundle = await build({
    absWorkingDir: ROOT,
    entryPoints: ['src/app.mjs'],
    outdir: 'assets/bundles',
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    charset: 'utf8',
    metafile: true,
    write: false,
    entryNames: '[name]-[hash]',
    chunkNames: 'chunk-[name]-[hash]',
    external: ['node:fs/promises', 'node:path'],
  });

  const appOutputs = appBundle.metafile.outputs;
  const appEntry = Object.keys(appOutputs).find(out => appOutputs[out].entryPoint === 'src/app.mjs');
  assert.ok(appEntry, 'expected bundled app entry');

  const critical = new Set();
  const visitStatic = file => {
    if (critical.has(file)) return;
    critical.add(file);
    for (const edge of appOutputs[file].imports) {
      if (edge.kind === 'import-statement' && Object.hasOwn(appOutputs, edge.path)) {
        visitStatic(edge.path);
      }
    }
  };
  visitStatic(appEntry);

  const appEnChunk = Object.entries(appOutputs).find(([, meta]) =>
    Object.keys(meta.inputs).some(input => input.endsWith('src/i18n-en.mjs'))
  );
  assert.ok(appEnChunk, 'expected i18n-en.mjs chunk in app bundle');
  assert.equal(critical.has(appEnChunk[0]), false, 'i18n-en.mjs chunk must not be in critical static graph');
  for (const criticalFile of critical) {
    assert.equal(
      Object.keys(appOutputs[criticalFile].inputs).some(input => input.endsWith('src/i18n-en.mjs')),
      false,
      `critical bundle ${criticalFile} must not include i18n-en.mjs`
    );
  }
});

test('deferred browser-like lifecycle stays lazy for zh-CN and notifies callbacks on setLocaleAsync', async () => {
  globalThis.__I18N_DEFER_LOAD__ = true;
  try {
    const modUrl = pathToFileURL(path.join(SRC_DIR, 'i18n.mjs')).href + '?defer-test=' + Date.now();
    const i18n = await import(modUrl);

    assert.equal(i18n.getLocale(), 'zh-CN');
    assert.equal(i18n.isLocaleLoaded('zh-CN'), true);
    assert.equal(i18n.isLocaleLoaded('en'), false);

    // Ensuring Chinese locale does not load i18n-en.mjs.
    const zhResult = await i18n.ensureLocaleLoaded('zh-CN');
    assert.equal(zhResult, null);
    assert.equal(i18n.isLocaleLoaded('en'), false);

    let listenerCalls = 0;
    const unsubscribe = i18n.onLocaleLoaded(() => {
      listenerCalls += 1;
    });

    let asyncCallbackLocale = null;
    const nextLocale = await i18n.setLocaleAsync('en', loc => {
      asyncCallbackLocale = loc;
    });
    unsubscribe();

    assert.equal(nextLocale, 'en');
    assert.equal(i18n.getLocale(), 'en');
    assert.equal(i18n.isLocaleLoaded('en'), true);
    assert.equal(listenerCalls, 1);
    assert.equal(asyncCallbackLocale, 'en');
    assert.equal(i18n.t('· 仅资料'), '· Guide only');
    assert.equal(i18n.message`请在 ${12} 秒后重试`, 'Try again in 12 seconds');
    assert.equal(i18n.html`<p aria-label="相册">相册</p>`, '<p aria-label="Album">Album</p>');

    await i18n.setLocaleAsync('zh-CN');
    assert.equal(i18n.getLocale(), 'zh-CN');
    assert.equal(i18n.t('· 仅资料'), '· 仅资料');
  } finally {
    delete globalThis.__I18N_DEFER_LOAD__;
  }
});
