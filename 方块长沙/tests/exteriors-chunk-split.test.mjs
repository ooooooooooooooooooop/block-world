import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import {
  clipBuildingExterior,
  createBuildingExteriorResolver,
  createChunkedBuildingExteriorResolver,
  partitionBuildingExteriorsByChunk,
  validateBuildingExteriors,
} from '../src/building-exteriors.mjs';
import { createBuildingGeometry } from '../src/building-facade.mjs';
import { resolveBuildingDimensions } from '../src/building-dimensions.mjs';

const manifest = JSON.parse(
  readFileSync(new URL('../data/world-manifest.json', import.meta.url), 'utf8'),
);
const fullCatalog = JSON.parse(
  readFileSync(new URL('../data/building-exteriors.json', import.meta.url), 'utf8'),
);
const heightEvidence = JSON.parse(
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
const partitioned = partitionBuildingExteriorsByChunk(fullCatalog, chunkAssetKeysMap);

function normalizePlan(plan) {
  if (!plan) return null;
  const { index: _ownIdx, ...ownRest } = plan.own;
  return {
    own: ownRest,
    peers: plan.peers.map(({ peer: _peerIdx, index: _idx, ...peerRest }) => peerRest),
    precision: plan.precision,
  };
}

function normalizeEvidence(ev) {
  if (!ev) return null;
  const { sourcePlanIndex: _spi, ...rest } = ev;
  return rest;
}

test('partitionBuildingExteriorsByChunk produces valid self-contained shards, compact index, and <250KB spawn shard', () => {
  const { index, chunks } = partitioned;
  const totalChunks = Object.keys(manifest.chunks).length;

  assert.equal(totalChunks, 515);
  assert.ok(index.chunkKeys.length > 100 && index.chunkKeys.length < totalChunks,
    `Expected subset of chunks with exteriors, got ${index.chunkKeys.length} / ${totalChunks}`);
  assert.deepEqual(
    index.chunkKeys,
    [...index.chunkKeys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    'index.chunkKeys must be sorted',
  );
  assert.deepEqual(Object.keys(chunks), index.chunkKeys);

  assert.equal(index.schemaVersion, fullCatalog.schemaVersion);
  assert.equal(index.units, fullCatalog.units);
  assert.equal(index.method, fullCatalog.method);
  assert.equal(index.coordinateStepMeters, fullCatalog.coordinateStepMeters);
  assert.equal(index.sourceSha256, fullCatalog.sourceSha256);
  assert.equal(index.chunksSha256, fullCatalog.chunksSha256);

  const indexBytes = Buffer.byteLength(JSON.stringify(index), 'utf8');
  assert.ok(indexBytes < 4096, `Expected lightweight index <4KB, got ${indexBytes} bytes`);

  assert.ok(chunks['-3_0'], 'Spawn chunk -3_0 must be present in exterior shards');
  const spawnJson = JSON.stringify(chunks['-3_0']);
  const spawnBytes = Buffer.byteLength(spawnJson, 'utf8');
  const spawnGzipBytes = gzipSync(spawnJson).length;
  assert.ok(
    spawnBytes < 250 * 1024,
    `Expected spawn chunk -3_0 shard <250KB raw, got ${spawnBytes} bytes (${spawnGzipBytes} bytes gzip)`,
  );

  // Every single shard must be 100% self-contained and pass strict validation
  for (const key of index.chunkKeys) {
    const shard = JSON.parse(JSON.stringify(chunks[key]));
    assert.equal(shard.chunkKey, key);
    assert.equal(shard.chunksSha256, fullCatalog.chunksSha256);
    assert.equal(validateBuildingExteriors(shard, fullCatalog.sourceSha256), shard);
  }
});

test('createChunkedBuildingExteriorResolver makes zero requests for chunks without exteriors and deduplicates loads', async () => {
  const { index, chunks } = partitioned;
  const zeroExteriorChunks = Object.keys(manifest.chunks).filter((k) => !chunks[k]);
  assert.ok(zeroExteriorChunks.length > 200, 'Expected >200 chunks without exteriors');

  const requested = [];
  let releaseLoad;
  const pendingGate = new Promise((r) => { releaseLoad = r; });

  const resolver = createChunkedBuildingExteriorResolver({
    index,
    resolveDimensions: (s) => resolveBuildingDimensions(s, {}, heightEvidence),
    resolveBase: (s) => s.baseDatum.elevation + (s.baseDatum.terrainGrading?.correction ?? 0),
    loadChunkExteriors: async (chunkKey) => {
      requested.push(chunkKey);
      if (chunkKey === '-3_0') await pendingGate;
      return JSON.parse(JSON.stringify(chunks[chunkKey]));
    },
  });

  // Chunks not in index.chunkKeys must return false immediately with ZERO requests
  for (const emptyKey of [...zeroExteriorChunks.slice(0, 5), '99_99']) {
    assert.equal(resolver.hasChunk(emptyKey), false);
    const loaded = await resolver.ensureChunk(emptyKey);
    assert.equal(loaded, false);
  }
  assert.deepEqual(requested, [], 'Zero requests should be issued for chunks without exteriors');

  // Concurrent ensureChunk calls for the same chunk must coalesce into a single load
  assert.equal(resolver.hasChunk('-3_0'), true);
  assert.equal(resolver.isChunkLoaded('-3_0'), false);
  const p1 = resolver.ensureChunk('-3_0');
  const p2 = resolver.ensureChunk('-3_0');
  releaseLoad();
  assert.deepEqual(await Promise.all([p1, p2]), [true, true]);
  assert.equal(resolver.isChunkLoaded('-3_0'), true);
  assert.deepEqual(requested, ['-3_0']);

  // Subsequent ensureChunk must be a cached no-op
  assert.equal(await resolver.ensureChunk('-3_0'), true);
  assert.deepEqual(requested, ['-3_0']);
});

test('cross-chunk peer remapping matches full catalog 100% for forBuilding and clipBuildingExterior', async () => {
  const { index, chunks } = partitioned;
  const resolveDimensions = (s) => resolveBuildingDimensions(s, {}, heightEvidence);
  const resolveBase = (s) => s.baseDatum.elevation + (s.baseDatum.terrainGrading?.correction ?? 0);

  const fullResolver = createBuildingExteriorResolver(fullCatalog, { resolveDimensions, resolveBase });

  // Identify chunks that contain cross-chunk 1-hop peers (records in shard whose assetSource.key is not in that chunk's own asset keys)
  const crossPeerChunks = [];
  for (const key of index.chunkKeys) {
    const ownKeys = chunkAssetKeysMap.get(key);
    const hasCrossPeer = chunks[key].records.some((r) => !ownKeys.has(r.source.assetSource.key));
    if (hasCrossPeer) crossPeerChunks.push(key);
  }
  assert.ok(crossPeerChunks.includes('-3_0'), 'Spawn chunk -3_0 should have cross-chunk peers');
  assert.ok(crossPeerChunks.length >= 10, `Expected >=10 cross-peer chunks, got ${crossPeerChunks.length}`);

  const targetChunks = ['-3_0', ...crossPeerChunks.filter((k) => k !== '-3_0').slice(0, 9)];
  const chunkedResolver = createChunkedBuildingExteriorResolver({
    index,
    resolveDimensions,
    resolveBase,
    loadChunkExteriors: async (chunkKey) => JSON.parse(JSON.stringify(chunks[chunkKey])),
  });

  for (const key of targetChunks) {
    assert.equal(await chunkedResolver.ensureChunk(key), true);
  }

  let comparedPlans = 0;
  let comparedClips = 0;
  const testedBuildingKeys = new Set();

  for (const chunkKey of targetChunks) {
    const ownKeys = chunkAssetKeysMap.get(chunkKey);
    const shard = chunks[chunkKey];
    for (const r of shard.records) {
      if (!ownKeys.has(r.source.assetSource.key)) continue;
      const dedupeKey = `${chunkKey}:${r.source.id}`;
      if (testedBuildingKeys.has(dedupeKey)) continue;
      testedBuildingKeys.add(dedupeKey);

      const fullPlan = fullResolver.forBuilding(r.source);
      const chunkPlan = chunkedResolver.forBuilding(r.source);
      assert.deepEqual(
        normalizePlan(chunkPlan),
        normalizePlan(fullPlan),
        `forBuilding mismatch in chunk ${chunkKey} for building ${r.source.assetSource.key}`,
      );
      comparedPlans++;

      if (fullPlan && comparedClips < 60) {
        const entry = {
          originX: Math.floor(r.source.baseDatum.x / 1024) * 1024,
          originZ: Math.floor(r.source.baseDatum.z / 1024) * 1024,
        };
        const baseElevation = resolveBase(r.source);
        const dim = resolveDimensions(r.source);
        const gFull = createBuildingGeometry(r.source, entry, dim).geometry;
        const gChunk = createBuildingGeometry(r.source, entry, dim).geometry;
        try {
          const evFull = clipBuildingExterior(gFull, { plan: fullPlan, entry, baseElevation });
          const evChunk = clipBuildingExterior(gChunk, { plan: chunkPlan, entry, baseElevation });
          assert.deepEqual(
            normalizeEvidence(evChunk),
            normalizeEvidence(evFull),
            `clipBuildingExterior evidence mismatch in chunk ${chunkKey} for ${r.source.assetSource.key}`,
          );
          assert.deepEqual(
            Array.from(gChunk.attributes.position.array),
            Array.from(gFull.attributes.position.array),
            `clipBuildingExterior positions mismatch in chunk ${chunkKey} for ${r.source.assetSource.key}`,
          );
          assert.deepEqual(
            Array.from(gChunk.attributes.normal.array),
            Array.from(gFull.attributes.normal.array),
            `clipBuildingExterior normals mismatch in chunk ${chunkKey} for ${r.source.assetSource.key}`,
          );
          comparedClips++;
        } finally {
          gFull.dispose();
          gChunk.dispose();
        }
      }
    }
  }

  assert.ok(comparedPlans >= 150, `Expected >=150 plan parity checks, got ${comparedPlans}`);
  assert.ok(comparedClips >= 50, `Expected >=50 clip parity checks, got ${comparedClips}`);
});

test('multi-chunk loading upgrades peer-only records when their primary chunk loads later', async () => {
  const ring = (x, z, w, d) => [[x, z], [x + w, z], [x + w, z + d], [x, z + d], [x, z]];
  const makeSrc = (id, x, h) => ({
    id,
    height: h,
    heightSource: 'height-tag',
    assetSource: { key: `way/${id}`, tags: { building: 'yes', height: String(h) } },
    baseDatum: { x, z: 0, elevation: 10 },
    polygon: ring(x, 0, 10, 10),
  });
  // Chain: A (chunk 0_0) <-> B (chunk 1_0) <-> C (chunk 2_0)
  // In chunk 0_0, B is a 1-hop peer with only [A]. In chunk 1_0, B is primary with [A, C].
  const a = makeSrc('1', 0, 20);
  const b = makeSrc('2', 10, 15);
  const c = makeSrc('3', 20, 25);
  const syntheticCatalog = {
    schemaVersion: 1,
    units: 'metres',
    method: 'exposed-source-surfaces',
    coordinateStepMeters: 0.01,
    sourceSha256: 'b'.repeat(64),
    records: [
      { source: a, neighbours: [{ peer: 1, walls: [], caps: [] }] },
      { source: b, neighbours: [{ peer: 0, walls: [], caps: [] }, { peer: 2, walls: [], caps: [] }] },
      { source: c, neighbours: [{ peer: 1, walls: [], caps: [] }] },
    ],
  };

  const { index, chunks } = partitionBuildingExteriorsByChunk(syntheticCatalog, {
    '0_0': new Set(['way/1']),
    '1_0': new Set(['way/2']),
    '2_0': new Set(['way/3']),
  });

  // Shard 0_0 contains A and B (trimmed to 1 neighbour)
  assert.equal(chunks['0_0'].records.length, 2);
  // Shard 1_0 contains A, B (full 2 neighbours), and C
  assert.equal(chunks['1_0'].records.length, 3);

  const opts = {
    resolveDimensions: resolveBuildingDimensions,
    resolveBase: (s) => s.baseDatum.elevation,
  };
  const fullResolver = createBuildingExteriorResolver(syntheticCatalog, opts);
  const chunked = createChunkedBuildingExteriorResolver({
    index,
    ...opts,
    loadChunkExteriors: async (k) => JSON.parse(JSON.stringify(chunks[k])),
  });

  // Load 0_0 first (B enters as peer-only with 1 neighbour), then load 1_0 (B is primary with 2 neighbours)
  await chunked.ensureChunk('0_0');
  await chunked.ensureChunk('1_0');

  const fullPlanB = fullResolver.forBuilding(b);
  const chunkedPlanB = chunked.forBuilding(b);
  assert.equal(chunkedPlanB.peers.length, 2);
  assert.deepEqual(normalizePlan(chunkedPlanB), normalizePlan(fullPlanB));
});

test('createChunkedBuildingExteriorResolver enforces strict SHA/validation checks and supports fallbackCatalog', async () => {
  const { index, chunks } = partitioned;
  const opts = {
    resolveDimensions: (s) => resolveBuildingDimensions(s, {}, heightEvidence),
    resolveBase: (s) => s.baseDatum.elevation + (s.baseDatum.terrainGrading?.correction ?? 0),
  };

  // Rejects bad index identity
  assert.throws(
    () => createChunkedBuildingExteriorResolver({ index: { ...index, schemaVersion: 2 }, ...opts, loadChunkExteriors: async () => null }),
    TypeError,
  );
  assert.throws(
    () => createChunkedBuildingExteriorResolver({ index: { ...index, sourceSha256: 'bad' }, ...opts, loadChunkExteriors: async () => null }),
    TypeError,
  );

  // Rejects shard with mismatched sourceSha256
  const badShaResolver = createChunkedBuildingExteriorResolver({
    index,
    ...opts,
    loadChunkExteriors: async () => ({
      ...JSON.parse(JSON.stringify(chunks['-3_0'])),
      sourceSha256: '0'.repeat(64),
    }),
  });
  await assert.rejects(() => badShaResolver.ensureChunk('-3_0'), TypeError);
  assert.equal(badShaResolver.isChunkLoaded('-3_0'), false);

  // Rejects shard with mismatched chunkKey
  const badKeyResolver = createChunkedBuildingExteriorResolver({
    index,
    ...opts,
    loadChunkExteriors: async () => ({
      ...JSON.parse(JSON.stringify(chunks['-3_0'])),
      chunkKey: '0_0',
    }),
  });
  await assert.rejects(() => badKeyResolver.ensureChunk('-3_0'), TypeError);

  // Rejects shard with invalid peer reference
  const badPeerResolver = createChunkedBuildingExteriorResolver({
    index,
    ...opts,
    loadChunkExteriors: async () => {
      const shard = JSON.parse(JSON.stringify(chunks['-3_0']));
      shard.records[0].neighbours[0].peer = 999999;
      return shard;
    },
  });
  await assert.rejects(() => badPeerResolver.ensureChunk('-3_0'), TypeError);

  // Supports fallbackCatalog when index is null
  const fallbackOnly = createChunkedBuildingExteriorResolver({
    index: null,
    fallbackCatalog: fullCatalog,
    ...opts,
  });
  assert.equal(await fallbackOnly.ensureChunk('-3_0'), false);
  const sampleSource = chunks['-3_0'].records[0].source;
  assert.ok(fallbackOnly.forBuilding(sampleSource));
});

test('build.mjs emits building-exteriors-index.json and building-exteriors-chunks while preserving full & runtime JSON', () => {
  const buildSrc = readFileSync(new URL('../scripts/build.mjs', import.meta.url), 'utf8');
  assert.match(buildSrc, /building-exteriors\.json/);
  assert.match(buildSrc, /building-exteriors\.runtime\.json/);
  assert.match(buildSrc, /partitionBuildingExteriorsByChunk/);
  assert.match(buildSrc, /chunkAssetKeysByChunk/);
  assert.match(buildSrc, /data\/building-exteriors-index\.json/);
  assert.match(buildSrc, /data\/building-exteriors-chunks/);
});
