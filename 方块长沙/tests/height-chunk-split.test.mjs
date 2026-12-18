import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import {
  createChunkedHeightEvidenceResolver,
  partitionBuildingHeightEvidenceByChunk,
  resolveBuildingDimensions,
  validateBuildingHeightEvidence,
} from '../src/building-dimensions.mjs';

const manifest = JSON.parse(
  readFileSync(new URL('../data/world-manifest.json', import.meta.url), 'utf8'),
);
const fullCatalog = JSON.parse(
  readFileSync(new URL('../data/building-height-evidence.json', import.meta.url), 'utf8'),
);

function scanChunkAssetKeys() {
  const byChunk = new Map();
  const re = /"key"\s*:\s*"((?:way|relation)\/\d+)"/g;
  for (const [key, relPath] of Object.entries(manifest.chunks)) {
    const text = readFileSync(new URL(`../${relPath}`, import.meta.url), 'utf8');
    const keys = new Set();
    for (let m; (m = re.exec(text)) !== null;) keys.add(m[1]);
    byChunk.set(key, keys);
  }
  return byChunk;
}

const chunkAssetKeysMap = scanChunkAssetKeys();
const partitioned = partitionBuildingHeightEvidenceByChunk(fullCatalog, chunkAssetKeysMap);

test('partitionBuildingHeightEvidenceByChunk produces compact index (<5KB) and <30KB -4_1 shard', () => {
  const { index, chunks } = partitioned;
  const totalChunks = Object.keys(manifest.chunks).length;

  assert.equal(totalChunks, 515);
  assert.ok(
    index.chunkKeys.length > 100 && index.chunkKeys.length <= totalChunks,
    `Expected realistic height-evidence shard count, got ${index.chunkKeys.length} / ${totalChunks}`,
  );
  assert.deepEqual(
    index.chunkKeys,
    [...index.chunkKeys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    'index.chunkKeys must be sorted',
  );
  assert.deepEqual(Object.keys(chunks), index.chunkKeys);

  assert.equal(index.schemaVersion, fullCatalog.schemaVersion);
  assert.equal(index.units, fullCatalog.units);
  assert.equal(index.method, fullCatalog.method);
  assert.equal(index.sourceSha256, fullCatalog.sourceSha256);
  assert.equal(index.provider, fullCatalog.provider);

  const indexBytes = Buffer.byteLength(JSON.stringify(index), 'utf8');
  assert.ok(indexBytes < 5 * 1024, `Expected lightweight index <5KB, got ${indexBytes} bytes`);

  assert.ok(chunks['-4_1'], 'Du Fu Pavilion chunk -4_1 must be present in height evidence shards');
  const dufuJson = JSON.stringify(chunks['-4_1']);
  const dufuBytes = Buffer.byteLength(dufuJson, 'utf8');
  const dufuGzipBytes = gzipSync(dufuJson).length;
  assert.ok(
    dufuBytes < 30 * 1024,
    `Expected -4_1 shard <30KB raw, got ${dufuBytes} bytes (${dufuGzipBytes} bytes gzip)`,
  );

  for (const key of index.chunkKeys) {
    const shard = chunks[key];
    assert.equal(shard._runtimeCompact, 1);
    assert.equal(shard.chunkKey, key);
    assert.equal(shard.schemaVersion, fullCatalog.schemaVersion);
    assert.equal(shard.units, fullCatalog.units);
    assert.equal(shard.method, fullCatalog.method);
    assert.equal(shard.sourceSha256, fullCatalog.sourceSha256);
    assert.equal(shard.provider, fullCatalog.provider);
    assert.ok(Object.keys(shard.entries).length > 0, `Shard ${key} must be non-empty`);
  }
});

test('createChunkedHeightEvidenceResolver makes zero requests for chunks without evidence and deduplicates concurrent loads', async () => {
  const { index, chunks } = partitioned;
  const zeroEvidenceChunks = Object.keys(manifest.chunks).filter((k) => !chunks[k]);
  assert.ok(zeroEvidenceChunks.length > 0, 'Expected chunks without height evidence');

  const requested = [];
  let releaseLoad;
  const pendingGate = new Promise((r) => { releaseLoad = r; });

  const resolver = createChunkedHeightEvidenceResolver({
    index,
    loadChunkHeightEvidence: async (chunkKey) => {
      requested.push(chunkKey);
      if (chunkKey === '-4_1') await pendingGate;
      return JSON.parse(JSON.stringify(chunks[chunkKey]));
    },
  });

  assert.equal(Object.isFrozen(resolver.index), true);
  assert.equal(Object.isFrozen(resolver.index.chunkKeys), true);

  for (const emptyKey of [...zeroEvidenceChunks.slice(0, 5), '99_99']) {
    assert.equal(resolver.hasChunk(emptyKey), false);
    assert.equal(resolver.isChunkLoaded(emptyKey), false);
    assert.equal(await resolver.ensureChunk(emptyKey), false);
  }
  assert.deepEqual(requested, [], 'Zero requests should be issued for chunks without height evidence');

  assert.equal(resolver.hasChunk('-4_1'), true);
  assert.equal(resolver.isChunkLoaded('-4_1'), false);
  const p1 = resolver.ensureChunk('-4_1');
  const p2 = resolver.ensureChunk('-4_1');
  releaseLoad();
  assert.deepEqual(await Promise.all([p1, p2]), [true, true]);
  assert.equal(resolver.isChunkLoaded('-4_1'), true);
  assert.deepEqual(requested, ['-4_1']);

  assert.equal(await resolver.ensureChunk('-4_1'), true);
  assert.deepEqual(requested, ['-4_1']);
});

test('createChunkedHeightEvidenceResolver strictly rejects wrong chunkKey, missing chunkKey, bad SHA, and invalid tuples like [-1,-2,3]', async () => {
  const { index, chunks } = partitioned;
  const baseShard = () => JSON.parse(JSON.stringify(chunks['-4_1']));

  // Bad index identity
  assert.throws(
    () => createChunkedHeightEvidenceResolver({ index: { ...index, schemaVersion: 2 }, loadChunkHeightEvidence: async () => null }),
    TypeError,
  );
  assert.throws(
    () => createChunkedHeightEvidenceResolver({ index: { ...index, sourceSha256: 'bad' }, loadChunkHeightEvidence: async () => null }),
    TypeError,
  );
  assert.throws(
    () => createChunkedHeightEvidenceResolver({ index }),
    TypeError,
  );

  // Wrong chunkKey
  const wrongKeyResolver = createChunkedHeightEvidenceResolver({
    index,
    loadChunkHeightEvidence: async () => ({ ...baseShard(), chunkKey: '0_0' }),
  });
  await assert.rejects(() => wrongKeyResolver.ensureChunk('-4_1'), TypeError);
  assert.equal(wrongKeyResolver.isChunkLoaded('-4_1'), false);

  // Missing chunkKey
  const missingKeyResolver = createChunkedHeightEvidenceResolver({
    index,
    loadChunkHeightEvidence: async () => {
      const shard = baseShard();
      delete shard.chunkKey;
      return shard;
    },
  });
  await assert.rejects(() => missingKeyResolver.ensureChunk('-4_1'), TypeError);
  assert.equal(missingKeyResolver.isChunkLoaded('-4_1'), false);

  // Mismatched sourceSha256
  const badShaResolver = createChunkedHeightEvidenceResolver({
    index,
    loadChunkHeightEvidence: async () => ({ ...baseShard(), sourceSha256: '0'.repeat(64) }),
  });
  await assert.rejects(() => badShaResolver.ensureChunk('-4_1'), TypeError);
  assert.equal(badShaResolver.isChunkLoaded('-4_1'), false);

  // Invalid tuple [-1, -2, 3]
  const badTupleResolver = createChunkedHeightEvidenceResolver({
    index,
    loadChunkHeightEvidence: async () => {
      const shard = baseShard();
      shard.entries['way/999999999'] = [-1, -2, 3];
      return shard;
    },
  });
  await assert.rejects(() => badTupleResolver.ensureChunk('-4_1'), TypeError);
  assert.equal(badTupleResolver.isChunkLoaded('-4_1'), false);
  assert.equal(badTupleResolver.getEntry('way/999999999'), null);

  // Invalid tuple [10, 1, 1.05] & non-compact payload
  const badIoUResolver = createChunkedHeightEvidenceResolver({
    index,
    loadChunkHeightEvidence: async () => {
      const shard = baseShard();
      shard.entries['way/999999998'] = [10, 1, 1.05];
      return shard;
    },
  });
  await assert.rejects(() => badIoUResolver.ensureChunk('-4_1'), TypeError);

  const nonCompactResolver = createChunkedHeightEvidenceResolver({
    index,
    loadChunkHeightEvidence: async () => {
      const shard = baseShard();
      delete shard._runtimeCompact;
      return shard;
    },
  });
  await assert.rejects(() => nonCompactResolver.ensureChunk('-4_1'), TypeError);

  // Fallback catalog when index is null
  const fallbackOnly = createChunkedHeightEvidenceResolver({ index: null, fallbackCatalog: fullCatalog });
  assert.equal(await fallbackOnly.ensureChunk('-4_1'), false);
  const sampleKey = Object.keys(chunks['-4_1'].entries)[0];
  assert.deepEqual(fallbackOnly.getEntry(sampleKey), fullCatalog.entries[sampleKey]);
  assert.equal(fallbackOnly.asCatalog(), fullCatalog);
});

test('chunked height evidence is 100% Object.is bit-exact with full catalog and seamless in resolveBuildingDimensions', async () => {
  const { index, chunks } = partitioned;
  const resolver = createChunkedHeightEvidenceResolver({
    index,
    loadChunkHeightEvidence: async (chunkKey) => JSON.parse(JSON.stringify(chunks[chunkKey])),
  });

  const catalogView = resolver.asCatalog();
  assert.equal(validateBuildingHeightEvidence(catalogView), catalogView);
  assert.equal(catalogView._validated, true);

  for (const chunkKey of index.chunkKeys) {
    assert.equal(await resolver.ensureChunk(chunkKey), true);
  }

  let comparedEntries = 0;
  let keyIoU1 = null;
  let keyIoULt1 = null;
  const seenKeys = new Set();

  for (const chunkKey of index.chunkKeys) {
    for (const key of Object.keys(chunks[chunkKey].entries)) {
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);

      const orig = fullCatalog.entries[key];
      const fromGet = resolver.getEntry(key);
      const fromCatalog = catalogView.entries[key];

      assert.ok(orig, `Missing original entry for ${key}`);
      assert.equal(fromGet, fromCatalog, `getEntry and asCatalog().entries must share object for ${key}`);
      assert.ok(Object.is(fromGet.heightMeters, orig.heightMeters), `heightMeters bit mismatch for ${key}`);
      assert.ok(Object.is(fromGet.varianceMeters2, orig.varianceMeters2), `varianceMeters2 bit mismatch for ${key}`);
      assert.ok(Object.is(fromGet.footprintIoU, orig.footprintIoU), `footprintIoU bit mismatch for ${key}`);
      assert.equal(fromGet.recordId, orig.recordId, `recordId mismatch for ${key}`);

      if (!keyIoU1 && orig.footprintIoU === 1) keyIoU1 = key;
      if (!keyIoULt1 && orig.footprintIoU < 1) keyIoULt1 = key;
      comparedEntries++;
    }
  }

  assert.ok(comparedEntries > 10000, `Expected >10000 bit-exact entries, got ${comparedEntries}`);
  assert.ok(keyIoU1 && keyIoULt1, 'Expected both IoU===1 (2-tuple) and IoU<1 (3-tuple) entries');

  for (const key of [keyIoU1, keyIoULt1]) {
    const building = {
      id: key.split('/')[1],
      height: 6,
      heightSource: 'default-estimate',
      heightProvenance: { method: 'default-estimate' },
      assetSource: { key, tags: { building: 'apartments' } },
      polygon: [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]],
    };
    const fromFull = resolveBuildingDimensions(building, {}, fullCatalog);
    const fromChunked = resolveBuildingDimensions(building, {}, resolver.asCatalog());
    assert.deepEqual(fromChunked, fromFull);
    assert.ok(Object.is(fromChunked.heightMeters, fromFull.heightMeters));
    assert.ok(Object.is(fromChunked.heightEvidence.varianceMeters2, fromFull.heightEvidence.varianceMeters2));
    assert.ok(Object.is(fromChunked.heightEvidence.footprintIoU, fromFull.heightEvidence.footprintIoU));
  }
});

test('build.mjs emits building-height-evidence-index.json and building-height-evidence-chunks while preserving full & runtime JSON', () => {
  const buildSrc = readFileSync(new URL('../scripts/build.mjs', import.meta.url), 'utf8');
  assert.match(buildSrc, /data\/building-height-evidence\.json/);
  assert.match(buildSrc, /data\/building-height-evidence\.runtime\.json/);
  assert.match(buildSrc, /partitionBuildingHeightEvidenceByChunk/);
  assert.match(buildSrc, /chunkAssetKeysByChunk/);
  assert.match(buildSrc, /data\/building-height-evidence-index\.json/);
  assert.match(buildSrc, /data\/building-height-evidence-chunks/);
});
