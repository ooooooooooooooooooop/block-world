import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {dirname, resolve} from 'node:path';
import {initHomeBackdropVideo, scheduleAppBoot} from '../src/home-shell.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('index.html uses ultra-HD WebP backdrop without compressed <video> or gallery cards', async () => {
  const html = await readFile(resolve(ROOT, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /<video\b/i, 'index.html must not mount any <video> element');
  assert.doesNotMatch(html, /rel="preload"[^>]*as="video"/i, 'index.html must not preload video files');
  assert.doesNotMatch(html, /hero-(?:landscape|portrait)\.mp4/i, 'index.html must not reference compressed hero mp4 files');

  const welcomeSection = html.match(/<section id="welcome"[\s\S]*?<\/section>/)?.[0] ?? '';
  assert.ok(welcomeSection, 'index.html must contain #welcome section');
  assert.match(
    welcomeSection,
    /<picture\b[^>]*class="home-backdrop-still"[^>]*>[\s\S]*?<source\b[^>]*media="\(max-width:\s*800px\)"[^>]*srcset="\.\/assets\/ui\/home\/portrait\.webp"[^>]*>[\s\S]*?<img\b[^>]*src="\.\/assets\/ui\/home\/landscape\.webp"[^>]*fetchpriority="high"[^>]*>[\s\S]*?<\/picture>/,
    '#welcome must render ultra-HD responsive WebP cover with high fetchpriority',
  );
  assert.ok(!welcomeSection.includes('home-gallery'), '#welcome must not reintroduce .home-gallery');
  assert.ok(!welcomeSection.includes('gallery-card'), '#welcome must not reintroduce .gallery-card');
  const buttonIds = [...welcomeSection.matchAll(/<button\b[^>]*id="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(buttonIds, ['welcome-language-toggle', 'welcome-account', 'start-button']);
});

test('index.html keeps non-blocking DOMContentLoaded by deferring app.mjs via home-shell data-app-entry', async () => {
  const html = await readFile(resolve(ROOT, 'index.html'), 'utf8');
  assert.doesNotMatch(
    html,
    /<script\b[^>]*\btype=["']module["'][^>]*\bsrc=["']\.\/src\/app\.mjs["'][^>]*>/i,
    'index.html must not statically mount ./src/app.mjs as a DOMContentLoaded-blocking module script',
  );
  assert.match(
    html,
    /<script\b[^>]*\btype=["']module["'][^>]*\bsrc=["']\.\/src\/home-shell\.mjs["'][^>]*\bdata-app-entry=["']\.\/src\/app\.mjs["'][^>]*>/i,
    'index.html must pass data-app-entry="./src/app.mjs" on home-shell.mjs',
  );
});

test('styles.css removes .home-backdrop-video and defines homeStillDrift GPU drift with reduced-motion stop', async () => {
  const css = await readFile(resolve(ROOT, 'styles.css'), 'utf8');
  assert.doesNotMatch(css, /\.home-backdrop-video\b/, 'styles.css must remove .home-backdrop-video rules');
  assert.match(
    css,
    /@keyframes\s+homeStillDrift\s*\{[\s\S]*?from\s*\{\s*transform:\s*scale\(1(?:\.0)?\);\s*\}[\s\S]*?to\s*\{\s*transform:\s*scale\(1\.035\);\s*\}[\s\S]*?\}/,
    'styles.css must define @keyframes homeStillDrift from scale(1.0) to scale(1.035)',
  );
  assert.match(
    css,
    /\.home-backdrop-still\s+img\s*\{[\s\S]*?will-change:\s*transform;[\s\S]*?animation:\s*homeStillDrift\s+18s\s+ease-in-out\s+alternate\s+infinite;/,
    'styles.css must apply 18s ease-in-out alternate infinite homeStillDrift with will-change: transform on .home-backdrop-still img',
  );
  assert.match(
    css,
    /#welcome\[data-scene-ready="true"\]\s+\.home-backdrop-still\s*\{[\s\S]*?opacity:\s*0;[\s\S]*?visibility:\s*hidden;/,
    'styles.css must smoothly fade out .home-backdrop-still when scene is ready',
  );
  assert.match(
    css,
    /#welcome\[data-scene-ready="true"\]\s+\.home-backdrop-still\s+img\s*\{[\s\S]*?animation:\s*none;/,
    'styles.css must stop homeStillDrift animation when scene is ready',
  );
  assert.match(
    css,
    /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\.home-backdrop-still\s+img\s*\{[\s\S]*?animation:\s*none;/,
    'styles.css must keep .home-backdrop-still img static under prefers-reduced-motion: reduce',
  );
});

test('home-shell.mjs keeps initHomeBackdropVideo as safe no-op and boots appEntry immediately in microtask', async () => {
  assert.equal(initHomeBackdropVideo(), null);
  assert.equal(initHomeBackdropVideo({doc: null, win: null}), null);

  // 1) Immediately imports data-app-entry in a microtask without waiting on timers or video events.
  const importedDefault = [];
  const mockDoc = {
    querySelector(selector) {
      if (selector === 'script[data-app-entry]') {
        return {dataset: {appEntry: './src/app.mjs'}};
      }
      return null;
    },
  };
  const bootDefault = scheduleAppBoot({
    doc: mockDoc,
    importFn: entry => {
      importedDefault.push(entry);
      return Promise.resolve({ok: true});
    },
  });
  assert.ok(bootDefault, 'scheduleAppBoot must return handle when data-app-entry exists');
  assert.equal(bootDefault.started(), true, 'scheduleAppBoot must start immediately without artificial delay');
  assert.equal(importedDefault.length, 0, 'dynamic import must run asynchronously in microtask');
  await bootDefault.promise();
  assert.deepEqual(importedDefault, ['./src/app.mjs']);
  assert.doesNotThrow(() => bootDefault.cancel());

  // 2) Supports rewritten public bundle entry path.
  const importedBundle = [];
  const bootBundle = scheduleAppBoot({
    appEntry: './assets/bundles/chunk-app-ABCD1234.js',
    importFn: entry => {
      importedBundle.push(entry);
      return Promise.resolve({ok: true});
    },
  });
  await bootBundle.promise();
  assert.equal(bootBundle.started(), true);
  assert.deepEqual(importedBundle, ['./assets/bundles/chunk-app-ABCD1234.js']);

  // 3) Missing data-app-entry returns null safely.
  assert.equal(scheduleAppBoot({doc: {querySelector: () => null}}), null);
});

test('build.mjs versions styles.css and ultra-HD WebP covers without hero mp4 dependencies', async () => {
  const buildSource = await readFile(resolve(ROOT, 'scripts/build.mjs'), 'utf8');
  assert.ok(buildSource.includes("'./styles.css':await shortAssetHash('styles.css')"));
  assert.ok(buildSource.includes("'./assets/ui/home/landscape.webp':await shortAssetHash('assets/ui/home/landscape.webp')"));
  assert.ok(buildSource.includes("'./assets/ui/home/portrait.webp':await shortAssetHash('assets/ui/home/portrait.webp')"));
  assert.ok(!buildSource.includes('hero-landscape.mp4'), 'build.mjs must not depend on hero-landscape.mp4');
  assert.ok(!buildSource.includes('hero-portrait.mp4'), 'build.mjs must not depend on hero-portrait.mp4');
  assert.ok(buildSource.includes('data-app-entry='), 'build.mjs must rewrite data-app-entry for public bundles');

  let html = await readFile(resolve(ROOT, 'index.html'), 'utf8');
  for (const rel of ['./styles.css', './assets/ui/home/landscape.webp', './assets/ui/home/portrait.webp']) {
    const hash = createHash('sha256').update(await readFile(resolve(ROOT, rel.slice(2)))).digest('hex').slice(0, 10);
    const escaped = rel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    html = html.replace(new RegExp(`(['"])${escaped}(?!\\?v=)\\1`, 'g'), `$1${rel}?v=${hash}$1`);
    assert.ok(html.includes(`${rel}?v=${hash}`), `expected ${rel}?v=${hash} in built index.html`);
    assert.doesNotMatch(html, new RegExp(`(['"])${escaped}\\1`), `unversioned ${rel} must not remain in built index.html`);
  }
});
