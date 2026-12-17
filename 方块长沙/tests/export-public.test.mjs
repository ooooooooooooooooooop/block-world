import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const project = fileURLToPath(new URL('../', import.meta.url));
const exporter = join(project, 'scripts', 'export-public.mjs');
const limit = 50 * 1024 * 1024;
const legalFiles = ['LICENSE', 'NOTICE', 'CONTRIBUTING.md'];

function run(command, args, cwd, input) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', input, timeout: 360_000, maxBuffer: 8 * 1024 * 1024 });
  assert.ifError(result.error);
  return result;
}

function checked(command, args, cwd, input) {
  const result = run(command, args, cwd, input);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

async function temporaryDirectory(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'block-world-public-test-')));
  t.after(async () => {
    if (await realpath(root) === root) await rm(root, { force: true, recursive: true });
  });
  return root;
}

test('HEAD exports a verified root commit with runnable city and inheritance checks', { timeout: 480_000 }, async t => {
  const root = await temporaryDirectory(t);
  const out = join(root, '公开仓');
  await mkdir(out);
  const summary = JSON.parse(checked(process.execPath, [exporter, '--ref', 'HEAD', '--out', out], project));
  assert.equal(summary.verified, true);
  assert.equal(checked('git', ['rev-list', '--all', '--parents'], out).trim(), summary.commitHash);
  assert.equal(checked('git', ['status', '--porcelain'], out), '');
  const paths = checked('git', ['ls-tree', '-r', '-z', '--name-only', 'HEAD'], out).split('\0').filter(Boolean);
  assert.equal(paths.length, summary.exportedFiles);
  assert.equal(paths.some(path => /(?:^|\/)(?:\.git|raw|references|dist|build|node_modules)(?:\/|$)|\.tiff?$|\.env(?:\.(?!example$).*)?$/i.test(path)), false);
  assert.ok(paths.every(path => !path.includes('/assets/audio/bgm/') && !path.includes('/assets/models/landmarks/orange-isle.')));
  const catalog = JSON.parse(checked('git', ['show', 'HEAD:方块长沙/assets/models/landmarks/catalog.json'], out));
  assert.ok(catalog.models.every(model => paths.includes('方块长沙' + model.url)));
  assert.ok(catalog.sites.every(site => catalog.models.some(model => model.id === site.modelId)));
  assert.ok(catalog.dependencies.every(file => paths.includes('方块长沙/assets/models/landmarks/' + file.path)));
  for (const family of ['city-kit', 'landmarks']) {
    const directory = join(out, '方块长沙', 'assets', 'models', family);
    const { dependencies } = JSON.parse(await readFile(join(directory, 'catalog.json'), 'utf8'));
    for (const { path, sha256 } of dependencies) {
      const bytes = await readFile(join(directory, path));
      assert.equal(createHash('sha256').update(bytes).digest('hex'), sha256, path);
    }
  }
  for (const file of legalFiles) {
    assert.ok(paths.includes(file), file);
    assert.ok((await lstat(join(out, file))).size > 0, file);
  }
  const hashes = checked('git', ['rev-list', '--objects', '--all', '--no-object-names'], out).trim().split('\n');
  const sizes = checked('git', ['cat-file', '--batch-check=%(objectsize)'], out, hashes.join('\n') + '\n')
    .trim().split('\n').map(Number);
  assert.equal(sizes.length, hashes.length);
  assert.ok(sizes.every(size => Number.isSafeInteger(size) && size <= limit));
  assert.equal(Math.max(...sizes), summary.maxObjectBytes);
  const exportedProject = join(out, '方块长沙');
  checked(process.execPath, ['scripts/city-check.mjs', '--all'], exportedProject);
  checked(process.execPath, ['scripts/assets-inheritance.mjs'], exportedProject);
  t.diagnostic(JSON.stringify(summary));
});

test('filters committed private paths and exports only the requested ref', async t => {
  const root = await temporaryDirectory(t);
  const source = join(root, 'source');
  await mkdir(source);
  checked('git', ['init', '--template='], source);
  const privatePaths = [
    '方块长沙/data/raw/source.json', '方块长沙/data/sample.TIFF', '方块长沙/src/.env.local',
    '方块长沙/src/auth.json', '方块长沙/src/scratch.log', '方块长沙/tests/references/notes.txt',
    '方块长沙/build/artifact.txt', '方块长沙/dist/artifact.txt', '方块长沙/node_modules/dependency.js',
    '研究资料/private-plan.md',
  ];
  const publicPaths = [...legalFiles, '.env.example', '.gitattributes', '方块长沙/.env.example', '方块长沙/src/demo.mjs'];
  for (const file of [...privatePaths, ...publicPaths]) {
    const path = join(source, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, file === '.gitattributes' ? '*.mjs text eol=crlf\n' : 'Committed example\n');
  }
  checked('git', ['add', '--force', '.'], source);
  checked('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    'commit', '--no-gpg-sign', '-m', 'Fixture'], source);
  await writeFile(join(source, '方块长沙/src/demo.mjs'), 'Working tree change\n');
  const out = join(root, 'export');
  checked(process.execPath, [exporter, '--ref', 'HEAD', '--out', out], source);
  const paths = checked('git', ['ls-tree', '-r', '-z', '--name-only', 'HEAD'], out).split('\0').filter(Boolean);
  assert.deepEqual(paths.sort(), publicPaths.sort());
  assert.equal(checked('git', ['show', 'HEAD:方块长沙/src/demo.mjs'], out), 'Committed example\n');
  assert.match(checked('git', ['ls-files', '--eol', '--', '方块长沙/src/demo.mjs'], out), /i\/lf\s+w\/crlf/);
  assert.equal(checked('git', ['status', '--porcelain'], out), '');

  assert.equal(run(process.execPath, [exporter, '--out', join(source, 'internal')], source).status, 1);
  assert.equal(run(process.execPath, [exporter, '--out', out], source).status, 1);
  await assert.rejects(lstat(join(source, 'internal')), { code: 'ENOENT' });

  await writeFile(join(source, '方块长沙/src/demo.mjs'), 'ghp_' + 'x'.repeat(36));
  checked('git', ['add', '--', '方块长沙/src/demo.mjs'], source);
  checked('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    'commit', '--no-gpg-sign', '-m', 'Synthetic credential fixture'], source);
  const rejected = join(root, 'rejected');
  const failure = run(process.execPath, [exporter, '--out', rejected], source);
  assert.equal(failure.status, 1);
  assert.match(failure.stderr, /Credential signature/);
  assert.doesNotMatch(failure.stderr, /ghp_/);
  await assert.rejects(lstat(rejected), { code: 'ENOENT' });
});
