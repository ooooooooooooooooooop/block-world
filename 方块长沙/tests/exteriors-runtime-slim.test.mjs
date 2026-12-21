import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  clipBuildingExterior,
  createBuildingExteriorResolver,
  slimBuildingExteriorsCatalog,
  validateBuildingExteriors,
} from '../src/building-exteriors.mjs';
import { createBuildingGeometry } from '../src/building-facade.mjs';
import { resolveBuildingDimensions } from '../src/building-dimensions.mjs';

const rawText = readFileSync(new URL('../data/building-exteriors.json', import.meta.url), 'utf8');
const originalCatalog = JSON.parse(rawText);
const heightEvidence = JSON.parse(
  readFileSync(new URL('../data/building-height-evidence.json', import.meta.url), 'utf8'),
);

test('slimBuildingExteriorsCatalog shrinks >=30%, strips only dead fields, and passes strict validation', () => {
  const slimObj = slimBuildingExteriorsCatalog(originalCatalog);
  const slimText = JSON.stringify(slimObj);

  const rawBytes = Buffer.byteLength(rawText, 'utf8');
  const slimBytes = Buffer.byteLength(slimText, 'utf8');
  const reduction = 1 - slimBytes / rawBytes;
  assert.ok(
    reduction >= 0.30,
    `Expected >=30% size reduction, got ${(reduction * 100).toFixed(2)}% (${slimBytes} / ${rawBytes})`,
  );

  const parsed = JSON.parse(slimText);
  assert.equal(parsed.excluded, undefined);
  assert.equal(parsed.counts, undefined);
  assert.equal(parsed.basis, undefined);
  assert.equal(parsed.schemaVersion, originalCatalog.schemaVersion);
  assert.equal(parsed.units, originalCatalog.units);
  assert.equal(parsed.method, originalCatalog.method);
  assert.equal(parsed.coordinateStepMeters, originalCatalog.coordinateStepMeters);
  assert.equal(parsed.sourceSha256, originalCatalog.sourceSha256);
  assert.equal(parsed.chunksSha256, originalCatalog.chunksSha256);
  assert.equal(parsed.records.length, originalCatalog.records.length);

  let nonEmptyHolesCount = 0;
  for (const r of parsed.records) {
    const s = r.source;
    assert.equal('name' in s, false);
    assert.equal('basis' in s.baseDatum, false);
    assert.equal('reference' in s.baseDatum, false);
    assert.equal('schemaVersion' in s.assetSource, false);
    assert.equal('independentMeasurement' in s.assetSource, false);
    if (s.heightProvenance) {
      for (const deadKey of [
        'evidenceNote',
        'source',
        'sourceType',
        'sourceId',
        'independentMeasurement',
        'reviewReasons',
        'schemaVersion',
      ]) {
        assert.equal(deadKey in s.heightProvenance, false, `Dead key ${deadKey} should be stripped`);
      }
    }
    if (s.holes !== undefined) {
      assert.ok(Array.isArray(s.holes) && s.holes.length > 0, 'Empty holes arrays must be omitted');
      nonEmptyHolesCount++;
    }
  }
  assert.ok(nonEmptyHolesCount > 0, 'Non-empty courtyard holes must be preserved');

  // Must pass strict validation with sourceSha256 binding
  const validated = validateBuildingExteriors(parsed, originalCatalog.sourceSha256);
  assert.equal(validated, parsed);
});

test('all 3,551 records match 100% between full and slim resolvers for forBuilding and clipBuildingExterior', () => {
  const slimParsed = JSON.parse(JSON.stringify(slimBuildingExteriorsCatalog(originalCatalog)));
  const resolveDimensions = (source) => resolveBuildingDimensions(source, {}, heightEvidence);
  const resolveBase = (source) => source.baseDatum.elevation + (source.baseDatum.terrainGrading?.correction ?? 0);

  const fullResolver = createBuildingExteriorResolver(originalCatalog, { resolveDimensions, resolveBase });
  const slimResolver = createBuildingExteriorResolver(slimParsed, { resolveDimensions, resolveBase });

  assert.equal(originalCatalog.records.length, 3551);

  const clipSampleIndices = new Set();
  for (let i = 0; i < originalCatalog.records.length; i++) {
    const fullSource = originalCatalog.records[i].source;
    const slimSource = slimParsed.records[i].source;

    const fullPlan = fullResolver.forBuilding(fullSource);
    const slimPlan = slimResolver.forBuilding(fullSource);
    const slimPlanFromSlimSource = slimResolver.forBuilding(slimSource);

    assert.deepEqual(slimPlan, fullPlan, `forBuilding(fullSource) mismatch at record ${i}`);
    assert.deepEqual(slimPlanFromSlimSource, fullPlan, `forBuilding(slimSource) mismatch at record ${i}`);

    if (
      i < 80 ||
      (Array.isArray(fullSource.holes) && fullSource.holes.length > 0) ||
      fullSource.baseDatum?.terrainGrading !== undefined
    ) {
      if (fullPlan) clipSampleIndices.add(i);
    }
  }

  assert.ok(clipSampleIndices.size >= 80, `Expected >=80 clip parity samples, got ${clipSampleIndices.size}`);

  for (const i of clipSampleIndices) {
    const fullSource = originalCatalog.records[i].source;
    const slimSource = slimParsed.records[i].source;
    const entry = {
      originX: Math.floor(fullSource.baseDatum.x / 1024) * 1024,
      originZ: Math.floor(fullSource.baseDatum.z / 1024) * 1024,
    };
    const baseElevation = resolveBase(fullSource);
    const fullDim = resolveDimensions(fullSource);
    const slimDim = resolveDimensions(slimSource);
    assert.deepEqual(slimDim, fullDim, `resolveDimensions mismatch at record ${i}`);

    const gFull = createBuildingGeometry(fullSource, entry, fullDim).geometry;
    const gSlim = createBuildingGeometry(slimSource, entry, slimDim).geometry;
    try {
      const evFull = clipBuildingExterior(gFull, {
        plan: fullResolver.forBuilding(fullSource),
        entry,
        baseElevation,
      });
      const evSlim = clipBuildingExterior(gSlim, {
        plan: slimResolver.forBuilding(slimSource),
        entry,
        baseElevation,
      });
      assert.deepEqual(evSlim, evFull, `clipBuildingExterior evidence mismatch at record ${i}`);
      assert.deepEqual(
        Array.from(gSlim.attributes.position.array),
        Array.from(gFull.attributes.position.array),
        `clipBuildingExterior positions mismatch at record ${i}`,
      );
    } finally {
      gFull.dispose();
      gSlim.dispose();
    }
  }
});

test('validateBuildingExteriors rejects malformed inputs and never trusts external flags', () => {
  const validSlim = JSON.parse(
    JSON.stringify(
      slimBuildingExteriorsCatalog({
        schemaVersion: 1,
        units: 'metres',
        method: 'exposed-source-surfaces',
        coordinateStepMeters: 0.01,
        sourceSha256: 'a'.repeat(64),
        records: [
          {
            source: {
              id: '1',
              height: 10,
              heightSource: 'height-tag',
              assetSource: { key: 'way/1', tags: { building: 'yes' } },
              baseDatum: { x: 0, z: 0, elevation: 10 },
              polygon: [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]],
              holes: [],
            },
            neighbours: [{ peer: 1, walls: [], caps: [] }],
          },
          {
            source: {
              id: '2',
              height: 12,
              heightSource: 'height-tag',
              assetSource: { key: 'way/2', tags: { building: 'yes' } },
              baseDatum: { x: 0, z: 0, elevation: 10 },
              polygon: [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]],
              holes: [],
            },
            neighbours: [{ peer: 0, walls: [], caps: [] }],
          },
        ],
      }),
    ),
  );

  // Forged _validated flag must never bypass validation
  assert.throws(
    () => validateBuildingExteriors({ ...validSlim, _validated: true, schemaVersion: 2 }),
    TypeError,
  );
  assert.throws(
    () => validateBuildingExteriors({ ...validSlim, _validated: true, sourceSha256: 'bad' }),
    TypeError,
  );
  assert.throws(
    () => validateBuildingExteriors({ ...validSlim, _validated: true }, 'b'.repeat(64)),
    TypeError,
  );

  const badHoles = structuredClone(validSlim);
  badHoles._validated = true;
  badHoles.records[0].source.holes = 'not-an-array';
  assert.throws(() => validateBuildingExteriors(badHoles), TypeError);

  const badPeer = structuredClone(validSlim);
  badPeer._validated = true;
  badPeer.records[0].neighbours[0].peer = 99;
  assert.throws(() => validateBuildingExteriors(badPeer), TypeError);

  const badDatum = structuredClone(validSlim);
  badDatum._validated = true;
  badDatum.records[0].source.baseDatum.elevation = NaN;
  assert.throws(() => validateBuildingExteriors(badDatum), TypeError);

  assert.throws(() => validateBuildingExteriors('invalid'), TypeError);
});

test('build.mjs emits runtime exteriors JSON & chunked index, index.html drops full preload, and app.mjs falls back only on 404', async () => {
  const buildSrc = readFileSync(new URL('../scripts/build.mjs', import.meta.url), 'utf8');
  assert.match(buildSrc, /data\/building-exteriors\.json/);
  assert.match(buildSrc, /data\/building-exteriors\.runtime\.json/);
  assert.match(buildSrc, /data\/building-exteriors-index\.json/);
  assert.match(buildSrc, /slimBuildingExteriorsCatalog/);

  const htmlSrc = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(
    htmlSrc,
    /<link[^>]+rel=["']preload["'][^>]+building-exteriors\.json/,
    'index.html must not eagerly preload the 5.18MB full building-exteriors.json',
  );

  const appSrc = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
  assert.match(appSrc, /building-exteriors-index\.json/);
  assert.match(appSrc, /building-exteriors\.runtime\.json/);
  assert.match(appSrc, /loadBuildingExteriorsJson\(\)/);
  assert.doesNotMatch(appSrc, /building-exteriors\.runtime\.json['"]\)\.catch\(/);

  const fnMatch = appSrc.match(/const loadBuildingExteriorsJson=async\(\)=>\{[\s\S]*?\n\};/);
  assert.ok(fnMatch, 'Expected loadBuildingExteriorsJson helper in app.mjs');
  const buildLoader = (fetchImpl) => {
    const loadJson = async (path) => {
      const r = await fetchImpl(path);
      if (!r.ok) throw new Error(`${path} 读取失败 (${r.status})`);
      return r.json();
    };
    return new Function('fetch', 'loadJson', `${fnMatch[0]}\nreturn loadBuildingExteriorsJson;`)(
      fetchImpl,
      loadJson,
    );
  };

  // Index 200 uses chunked exterior index directly
  const callsIdx200 = [];
  const loadIdx200 = buildLoader(async (path) => {
    callsIdx200.push(path);
    return { ok: true, status: 200, json: async () => ({ schemaVersion: 1, chunks: {} }) };
  });
  const resIdx200 = await loadIdx200();
  assert.deepEqual(callsIdx200, ['./data/building-exteriors-index.json']);
  assert.equal(resIdx200.__chunkedExteriorConfig, true);
  assert.deepEqual(resIdx200.index, { schemaVersion: 1, chunks: {} });
  assert.equal(typeof resIdx200.loadChunkExteriors, 'function');

  // Index 404 + runtime 200 falls back to runtime JSON
  const calls200 = [];
  const load200 = buildLoader(async (path) => {
    calls200.push(path);
    if (path.endsWith('-index.json')) return { ok: false, status: 404 };
    return { ok: true, status: 200, json: async () => ({ schemaVersion: 1, records: [] }) };
  });
  const res200 = await load200();
  assert.deepEqual(calls200, ['./data/building-exteriors-index.json', './data/building-exteriors.runtime.json']);
  assert.deepEqual(res200, { schemaVersion: 1, records: [] });

  // Index 404 + runtime 404 falls back to full JSON
  const calls404 = [];
  const load404 = buildLoader(async (path) => {
    calls404.push(path);
    if (path.endsWith('-index.json') || path.endsWith('.runtime.json')) return { ok: false, status: 404 };
    return { ok: true, status: 200, json: async () => ({ schemaVersion: 1, records: ['full'] }) };
  });
  const res404 = await load404();
  assert.deepEqual(calls404, [
    './data/building-exteriors-index.json',
    './data/building-exteriors.runtime.json',
    './data/building-exteriors.json',
  ]);
  assert.deepEqual(res404, { schemaVersion: 1, records: ['full'] });

  // Index 500 does NOT fall back
  const calls500 = [];
  const load500 = buildLoader(async (path) => {
    calls500.push(path);
    return { ok: false, status: 500 };
  });
  await assert.rejects(() => load500(), /500/);
  assert.deepEqual(calls500, ['./data/building-exteriors-index.json']);

  // Index 404 + runtime 500 does NOT fall back to full JSON
  const callsRuntime500 = [];
  const loadRuntime500 = buildLoader(async (path) => {
    callsRuntime500.push(path);
    if (path.endsWith('-index.json')) return { ok: false, status: 404 };
    return { ok: false, status: 500 };
  });
  await assert.rejects(() => loadRuntime500(), /500/);
  assert.deepEqual(callsRuntime500, ['./data/building-exteriors-index.json', './data/building-exteriors.runtime.json']);

  // Network error does NOT fall back
  const callsNet = [];
  const loadNet = buildLoader(async (path) => {
    callsNet.push(path);
    throw new TypeError('Failed to fetch');
  });
  await assert.rejects(() => loadNet(), /Failed to fetch/);
  assert.deepEqual(callsNet, ['./data/building-exteriors-index.json']);

  // JSON parse error does NOT fall back
  const callsJson = [];
  const loadBadJson = buildLoader(async (path) => {
    callsJson.push(path);
    return {
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('Unexpected end of JSON input');
      },
    };
  });
  await assert.rejects(() => loadBadJson(), SyntaxError);
  assert.deepEqual(callsJson, ['./data/building-exteriors-index.json']);
});
