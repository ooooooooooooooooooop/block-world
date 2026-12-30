import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { link, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  areFilesIsolated,
  copyDirIsolated,
  copyFileIsolated,
} from '../scripts/lib/isolated-copy.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(__dirname, '..');

async function sha256File(filePath) {
  const bytes = await readFile(filePath);
  return createHash('sha256').update(bytes).digest('hex');
}

async function withTempFixture(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'block-changsha-isolated-copy-'));
  try {
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('copyFileIsolated creates independent copy and preserves bidirectional hash isolation', async () => {
  await withTempFixture(async (root) => {
    const src = join(root, 'src', 'data', 'pois.json');
    const dest = join(root, 'dist', 'nested', 'data', 'pois.json');
    await mkdir(dirname(src), { recursive: true });
    await writeFile(src, JSON.stringify({ id: 'poi-1', version: 1 }), 'utf8');

    const initialHash = await sha256File(src);
    await copyFileIsolated(src, dest);

    assert.equal(await sha256File(dest), initialHash);
    assert.equal(await areFilesIsolated(src, dest), true);

    // Mutate source -> dist hash must remain unchanged.
    await writeFile(src, JSON.stringify({ id: 'poi-1', version: 2, mutated: 'src' }), 'utf8');
    const mutatedSrcHash = await sha256File(src);
    assert.notEqual(mutatedSrcHash, initialHash);
    assert.equal(await sha256File(dest), initialHash);

    // Mutate dist -> source hash must remain unchanged.
    await writeFile(dest, JSON.stringify({ id: 'poi-1', version: 99, mutated: 'dist' }), 'utf8');
    const mutatedDestHash = await sha256File(dest);
    assert.notEqual(mutatedDestHash, initialHash);
    assert.equal(await sha256File(src), mutatedSrcHash);
  });
});

test('copyFileIsolated breaks pre-existing hard link at destination instead of mutating source', async () => {
  await withTempFixture(async (root) => {
    const src = join(root, 'src.json');
    const dest = join(root, 'dest.json');
    await writeFile(src, '{"original":true}', 'utf8');

    let hardLinked = false;
    try {
      await link(src, dest);
      hardLinked = true;
    } catch (error) {
      if (!['EPERM', 'EACCES', 'EXDEV', 'ENOSYS'].includes(error.code)) throw error;
    }

    if (hardLinked) {
      assert.equal(await areFilesIsolated(src, dest), false);
    }

    const srcHashBefore = await sha256File(src);
    await copyFileIsolated(src, dest);
    assert.equal(await areFilesIsolated(src, dest), true);

    await writeFile(dest, '{"original":false,"distOnly":true}', 'utf8');
    assert.equal(await sha256File(src), srcHashBefore);
  });
});

test('copyDirIsolated with freshDest=true maintains full bidirectional isolation', async () => {
  await withTempFixture(async (root) => {
    const srcDir = join(root, 'fresh-src');
    const destDir = join(root, 'fresh-dest');
    await mkdir(join(srcDir, 'nested'), { recursive: true });
    const fileA = join(srcDir, 'nested', 'a.json');
    await writeFile(fileA, '{"fresh":1}', 'utf8');

    await copyDirIsolated(srcDir, destDir, { freshDest: true });
    const destA = join(destDir, 'nested', 'a.json');
    assert.equal(await areFilesIsolated(fileA, destA), true);
    const hashBefore = await sha256File(fileA);
    await writeFile(destA, '{"fresh":2}', 'utf8');
    assert.equal(await sha256File(fileA), hashBefore);
  });
});

test('copyFileIsolated rejects copying a file onto itself', async () => {
  await withTempFixture(async (root) => {
    const file = join(root, 'same.txt');
    await writeFile(file, 'hello', 'utf8');
    await assert.rejects(() => copyFileIsolated(file, file), /same path/i);
  });
});

test('copyDirIsolated recursively copies with filter and maintains bidirectional isolation', async () => {
  await withTempFixture(async (root) => {
    const srcDir = join(root, 'assets-src');
    const destDir = join(root, 'dist-assets');
    await mkdir(join(srcDir, 'models', 'city-kit'), { recursive: true });
    await mkdir(join(srcDir, 'ui'), { recursive: true });

    const catalogSrc = join(srcDir, 'models', 'city-kit', 'catalog.json');
    const iconSrc = join(srcDir, 'ui', 'icon.txt');
    const readmeSrc = join(srcDir, 'README.md');

    await writeFile(catalogSrc, '{"models":["a.glb"]}', 'utf8');
    await writeFile(iconSrc, 'icon-v1', 'utf8');
    await writeFile(readmeSrc, 'do not copy', 'utf8');

    await copyDirIsolated(srcDir, destDir, {
      filter: (srcPath) => !srcPath.endsWith('README.md'),
    });

    const catalogDest = join(destDir, 'models', 'city-kit', 'catalog.json');
    const iconDest = join(destDir, 'ui', 'icon.txt');
    const readmeDest = join(destDir, 'README.md');

    await assert.rejects(() => stat(readmeDest), { code: 'ENOENT' });

    const catalogInitHash = await sha256File(catalogSrc);
    const iconInitHash = await sha256File(iconSrc);
    assert.equal(await sha256File(catalogDest), catalogInitHash);
    assert.equal(await sha256File(iconDest), iconInitHash);

    assert.equal(await areFilesIsolated(catalogSrc, catalogDest), true);
    assert.equal(await areFilesIsolated(iconSrc, iconDest), true);

    // Mutate source catalog -> dist catalog hash unchanged.
    await writeFile(catalogSrc, '{"models":["a.glb","b.glb"]}', 'utf8');
    const catalogSrcMutatedHash = await sha256File(catalogSrc);
    assert.equal(await sha256File(catalogDest), catalogInitHash);

    // Mutate dist catalog -> source catalog hash unchanged.
    await writeFile(catalogDest, '{"models":["dist-rewritten"]}', 'utf8');
    assert.equal(await sha256File(catalogSrc), catalogSrcMutatedHash);
  });
});

test('areFilesIsolated detects identical paths and hard links as not isolated', async () => {
  await withTempFixture(async (root) => {
    const fileA = join(root, 'a.bin');
    const fileB = join(root, 'b.bin');
    await writeFile(fileA, Buffer.from([1, 2, 3, 4]));

    assert.equal(await areFilesIsolated(fileA, fileA), false);

    try {
      await link(fileA, fileB);
      assert.equal(await areFilesIsolated(fileA, fileB), false);
    } catch (error) {
      if (!['EPERM', 'EACCES', 'EXDEV', 'ENOSYS'].includes(error.code)) throw error;
    }
  });
});

test('static scan: scripts/build.mjs does not import or call fs.link / linkSync hard-link APIs', async () => {
  const buildScriptPath = resolve(projectRoot, 'scripts', 'build.mjs');
  const source = await readFile(buildScriptPath, 'utf8');

  // Must import isolated-copy helpers.
  assert.match(
    source,
    /import\s*\{[^}]*\bcopyFileIsolated\b[^}]*\bcopyDirIsolated\b[^}]*\}\s*from\s*['"]\.\/lib\/isolated-copy\.mjs['"]/,
    'scripts/build.mjs must import copyFileIsolated and copyDirIsolated from ./lib/isolated-copy.mjs',
  );

  // Must not import `link` or `linkSync` from node:fs or node:fs/promises.
  const fsImportPattern = /import\s*\{([^}]+)\}\s*from\s*['"](?:node:)?fs(?:\/promises)?['"]/g;
  for (const match of source.matchAll(fsImportPattern)) {
    const specifiers = match[1]
      .split(',')
      .map((s) => s.trim().split(/\s+as\s+/)[0].trim())
      .filter(Boolean);
    assert.equal(
      specifiers.includes('link'),
      false,
      `scripts/build.mjs must not import link from fs: ${match[0]}`,
    );
    assert.equal(
      specifiers.includes('linkSync'),
      false,
      `scripts/build.mjs must not import linkSync from fs: ${match[0]}`,
    );
  }

  // Must not invoke hard-link APIs or legacy hard-link helpers anywhere.
  assert.doesNotMatch(source, /\bfs\.link(?:Sync)?\s*\(/, 'scripts/build.mjs must not call fs.link/fs.linkSync');
  assert.doesNotMatch(source, /(^|[^\w.$])link(?:Sync)?\s*\(/m, 'scripts/build.mjs must not call link()/linkSync()');
  assert.doesNotMatch(source, /\blinkOrCopyFile\b/, 'scripts/build.mjs must not reference linkOrCopyFile');
  assert.doesNotMatch(source, /\blinkOrCopyDir\b/, 'scripts/build.mjs must not reference linkOrCopyDir');
});
