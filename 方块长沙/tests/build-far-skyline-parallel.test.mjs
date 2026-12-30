import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildFarSkyline, deriveFarSkyline } from '../scripts/build-far-skyline.mjs';

const projectRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));

test('deriveFarSkyline parallel pool is deterministic and collects chunk asset keys in one pass', async () => {
  const [plain, withKeys] = await Promise.all([
    deriveFarSkyline(projectRoot, { concurrency: 16 }),
    deriveFarSkyline(projectRoot, { collectChunkAssetKeys: true, concurrency: 32 }),
  ]);

  assert.deepEqual(withKeys.data, plain);
  assert.equal(withKeys.chunkAssetKeysByChunk.size, plain.derivedFrom.chunkCount);
  assert.ok(withKeys.chunkAssetKeys.size > 20000, 'expected full Changsha building asset keys');
  assert.ok(withKeys.chunkAssetKeysByChunk.get('-3_0')?.size > 0, 'expected keys for Wuyi chunk -3_0');
});

test('buildFarSkyline returns summary metrics compatible with incremental build cache logs', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'block-changsha-skyline-'));
  try {
    const res = await buildFarSkyline(projectRoot, join(dir, 'far-skyline.json'), { collectChunkAssetKeys: true });
    assert.ok(Number.isInteger(res.boxes) && res.boxes > 0);
    assert.equal(res.triangles, res.boxes * 12);
    assert.ok(res.bytes > 0 && res.gzipBytes > 0);
    assert.ok(res.chunkAssetKeys instanceof Set && res.chunkAssetKeys.size > 0);
    assert.ok(res.chunkAssetKeysByChunk instanceof Map && res.chunkAssetKeysByChunk.size === 515);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
