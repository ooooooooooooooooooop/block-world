import test from 'node:test';
import assert from 'node:assert/strict';
import { computeDeltaFiles, parseRemoteHashes } from '../scripts/ops/deploy-incremental.mjs';

test('identical files and remote-only files need no upload', () => {
  assert.deepEqual(computeDeltaFiles({ a: '1' }, { a: '1', stale: '2' }), []);
});

test('only modified and missing files are selected', () => {
  const local = new Map([['data/new', '1'], ['assets/edit', '2'], ['same', '3']]);
  assert.deepEqual(computeDeltaFiles(local, new Map([['assets/edit', '1'], ['same', '3']])), ['assets/edit', 'data/new']);
  assert.equal(local.size, 3);
});

test('preserved and atomic entry files stay out of the archive', () => {
  const exclude = ['privacy.html', 'index.html'];
  assert.deepEqual(computeDeltaFiles({ 'privacy.html': '1', 'index.html': '2', other: '3' },
    { 'privacy.html': '0' }, { exclude }), ['other']);
});

test('NUL manifest preserves spaces and newlines and rejects invalid records', () => {
  const hash = 'a'.repeat(64);
  assert.equal(parseRemoteHashes(`${hash}  ./a b\nc\0`).get('a b\nc'), hash);
  assert.throws(() => parseRemoteHashes('bad\0'), /Malformed/);
});
