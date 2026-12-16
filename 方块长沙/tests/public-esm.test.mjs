import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { MUSIC_TRACKS } from '../src/city-music.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (dir, path) => readFile(join(dir, path), 'utf8');
const json = async (dir, path) => JSON.parse(await read(dir, path));

test('isolated public and local builds preserve module and resource loading', async t => {
  const workspace = resolve(root, 'build');
  await mkdir(workspace, { recursive: true });
  const scratch = await mkdtemp(join(workspace, 'p1a-check-'));
  t.after(() => rm(scratch, { recursive: true, force: true, maxRetries: 3 }));
  const local = join(scratch, 'local'), dist = join(scratch, 'public');
  for (const [target, path] of [['local', local], ['public', dist]]) {
    execFileSync(process.execPath, ['scripts/build.mjs', '--target', target, '--out', path], { cwd: root });
  }
  execFileSync(process.execPath, ['scripts/audit-static.mjs', dist, 'public'], { cwd: root });
  const localHtml = await read(local, 'index.html');
  const sourceHtml = await read(root, 'index.html');
  for (const [tag] of sourceHtml.matchAll(/<script\b[^>]*type="module"[^>]*>/g)) assert.ok(localHtml.includes(tag));
  assert.equal((await json(local, 'build-info.json')).bundled, undefined);
  assert.ok((await read(local, 'src/world.mjs')).includes("new URL('./chunk-worker.mjs',import.meta.url)"));
  assert.ok((await stat(join(local, 'vendor/three/three.module.js'))).size > 0);

  const manifest = await json(dist, 'bundle-manifest.json');
  const paths = Object.keys(manifest.files);
  assert.ok(paths.length <= 25, paths.join('\n'));
  const links = new Set();
  let dynamicImports = 0;
  for (const path of paths) {
    const js = await read(dist, path);
    for (const edge of manifest.files[path].imports) {
      assert.ok(js.includes('./' + basename(edge.path)), edge.path);
      if (edge.kind === 'dynamic-import') dynamicImports++;
    }
    // Test the actual emitted URLs, including every runtime choice of BGM.
    for (const [, specifier] of js.matchAll(/new URL\(["'`]([^"'`]+)["'`],import\.meta\.url\)/g)) {
      const urls = specifier.includes('${') ? MUSIC_TRACKS.map(track => specifier.replace(/\$\{[^}]+\}/, track)) : [specifier];
      for (const mount of ['/', '/beta/']) {
        for (const url of urls) {
          const resolved = new URL(url, 'https://test.invalid' + mount + path);
          assert.ok(resolved.pathname.startsWith(mount));
          const file = resolved.pathname.slice(mount.length);
          assert.ok((await stat(join(dist, file))).isFile(), file);
          links.add(file);
        }
      }
    }
  }
  assert.ok(dynamicImports > 0);
  for (const file of [manifest.worker, 'data/street-life.json', ...MUSIC_TRACKS.map(name => 'assets/audio/bgm/' + name + '.ogg')]) {
    assert.ok(links.has(file), file);
  }
  const raw = (await readdir(join(local, 'src'))).filter(path => path.endsWith('.mjs'));
  const sum = sizes => sizes.reduce((total, size) => total + size, 0);
  const srcBytes = sum(await Promise.all(raw.map(async path => (await stat(join(local, 'src', path))).size)));
  const vendor = (await readdir(join(local, 'vendor'), { recursive: true })).filter(path => path.endsWith('.js'));
  const vendorBytes = sum(await Promise.all(vendor.map(async path => (await stat(join(local, 'vendor', path))).size)));
  const bundledBytes = sum(Object.values(manifest.files).map(file => file.bytes));
  t.diagnostic(JSON.stringify({ srcModules: raw.length, srcBytes, vendorModules: vendor.length, vendorBytes,
    bundles: paths.length, bundledBytes, pageEntries: manifest.pageEntries.length, preloads: manifest.preloads.length }));
});
