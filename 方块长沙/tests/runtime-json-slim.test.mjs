import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  expandRuntimeHeightEvidence,
  resolveBuildingDimensions,
  validateBuildingHeightEvidence,
} from '../src/building-dimensions.mjs';

function encodeRuntimeCompact(evidenceData, allowedKeys = null) {
  const entries = {};
  for (const [key, entry] of Object.entries(evidenceData.entries)) {
    if (allowedKeys && !allowedKeys.has(key)) continue;
    entries[key] = entry.footprintIoU === 1
      ? [entry.heightMeters, entry.varianceMeters2]
      : [entry.heightMeters, entry.varianceMeters2, entry.footprintIoU];
  }
  return {
    schemaVersion: evidenceData.schemaVersion,
    units: evidenceData.units,
    method: evidenceData.method,
    sourceSha256: evidenceData.sourceSha256,
    provider: evidenceData.provider,
    _validated: true,
    _runtimeCompact: 1,
    entries,
  };
}

test('compact runtime encoding is bit-exact after expandRuntimeHeightEvidence and shrinks >=70%', () => {
  const rawText = readFileSync(new URL('../data/building-height-evidence.json', import.meta.url), 'utf8');
  const original = JSON.parse(rawText);
  const compactObj = encodeRuntimeCompact(original);
  const compactText = JSON.stringify(compactObj);

  const rawBytes = Buffer.byteLength(rawText, 'utf8');
  const compactBytes = Buffer.byteLength(compactText, 'utf8');
  const reduction = 1 - compactBytes / rawBytes;
  assert.ok(
    reduction >= 0.70,
    `Expected >=70% size reduction even without chunk pruning, got ${(reduction * 100).toFixed(2)}% (${compactBytes} / ${rawBytes})`,
  );

  const expanded = expandRuntimeHeightEvidence(JSON.parse(compactText));
  assert.equal(expanded._validated, true);
  assert.equal(expanded._runtimeCompact, undefined);
  assert.equal(expanded.schemaVersion, original.schemaVersion);
  assert.equal(expanded.units, original.units);
  assert.equal(expanded.method, original.method);
  assert.equal(expanded.sourceSha256, original.sourceSha256);
  assert.equal(expanded.provider, original.provider);

  const origKeys = Object.keys(original.entries);
  const expKeys = Object.keys(expanded.entries);
  assert.equal(expKeys.length, origKeys.length);

  for (const key of origKeys) {
    const o = original.entries[key];
    const e = expanded.entries[key];
    assert.ok(e, `Missing expanded entry for ${key}`);
    assert.ok(Object.is(e.heightMeters, o.heightMeters), `heightMeters mismatch for ${key}`);
    assert.ok(Object.is(e.varianceMeters2, o.varianceMeters2), `varianceMeters2 mismatch for ${key}`);
    assert.ok(Object.is(e.footprintIoU, o.footprintIoU), `footprintIoU mismatch for ${key}`);
    assert.equal(e.recordId, o.recordId, `recordId mismatch for ${key}`);
  }
});

test('chunk-pruned compact runtime JSON shrinks >=80% and passes validateBuildingHeightEvidence seamlessly', () => {
  const rawText = readFileSync(new URL('../data/building-height-evidence.json', import.meta.url), 'utf8');
  const original = JSON.parse(rawText);
  const manifest = JSON.parse(readFileSync(new URL('../data/world-manifest.json', import.meta.url), 'utf8'));

  const chunkAssetKeys = new Set();
  const re = /"key"\s*:\s*"((?:way|relation)\/\d+)"/g;
  for (const relPath of Object.values(manifest.chunks)) {
    const chunkText = readFileSync(new URL('../' + relPath, import.meta.url), 'utf8');
    re.lastIndex = 0;
    for (let m; (m = re.exec(chunkText)) !== null;) chunkAssetKeys.add(m[1]);
  }

  const compactText = JSON.stringify(encodeRuntimeCompact(original, chunkAssetKeys));
  const rawBytes = Buffer.byteLength(rawText, 'utf8');
  const compactBytes = Buffer.byteLength(compactText, 'utf8');
  const reduction = 1 - compactBytes / rawBytes;
  assert.ok(
    reduction >= 0.80,
    `Expected >=80% size reduction with chunk pruning, got ${(reduction * 100).toFixed(2)}% (${compactBytes} / ${rawBytes})`,
  );

  // validateBuildingHeightEvidence auto-expands compact runtime payloads
  const validated = validateBuildingHeightEvidence(JSON.parse(compactText));
  assert.equal(validated._validated, true);
  assert.equal(validated._runtimeCompact, undefined);
  assert.ok(Object.keys(validated.entries).length > 10000);

  // Spot-check resolveBuildingDimensions parity for both 2-tuple (IoU===1) and 3-tuple (IoU<1)
  const keys = Object.keys(validated.entries);
  const keyIoU1 = keys.find(k => original.entries[k].footprintIoU === 1);
  const keyIoULt1 = keys.find(k => original.entries[k].footprintIoU < 1);
  assert.ok(keyIoU1 && keyIoULt1);

  for (const key of [keyIoU1, keyIoULt1]) {
    const building = {
      id: key.split('/')[1],
      height: 6,
      heightSource: 'default-estimate',
      heightProvenance: { method: 'default-estimate' },
      assetSource: { key, tags: { building: 'apartments' } },
      polygon: [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]],
    };
    const fromOriginal = resolveBuildingDimensions(building, {}, original);
    const fromCompact = resolveBuildingDimensions(building, {}, validated);
    assert.deepEqual(fromCompact, fromOriginal);
  }
});

test('expandRuntimeHeightEvidence is a no-op for non-compact inputs and rejects malformed compact rows', () => {
  assert.equal(expandRuntimeHeightEvidence(null), null);
  assert.equal(expandRuntimeHeightEvidence(undefined), undefined);
  const plain = { schemaVersion: 1, entries: { 'way/1': { heightMeters: 10, varianceMeters2: 1, footprintIoU: 1, recordId: 'osm1CHN' } } };
  assert.equal(expandRuntimeHeightEvidence(plain), plain);

  assert.throws(
    () => expandRuntimeHeightEvidence({ _runtimeCompact: 1, _validated: true, entries: { 'node/1': [10, 1] } }),
    TypeError,
  );
  assert.throws(
    () => expandRuntimeHeightEvidence({ _runtimeCompact: 1, _validated: true, entries: { 'way/1': [10] } }),
    TypeError,
  );
  assert.throws(
    () => expandRuntimeHeightEvidence({ _runtimeCompact: 1, _validated: true, entries: { 'way/1': [Infinity, 1] } }),
    TypeError,
  );
  // Codex P15 regression: forged _validated: true must never bypass strict validation
  assert.throws(
    () => expandRuntimeHeightEvidence({ _runtimeCompact: 1, _validated: true, entries: { 'way/1': [-1, -2, 3] } }),
    TypeError,
  );
  assert.throws(
    () => validateBuildingHeightEvidence({ _runtimeCompact: 1, _validated: true, entries: { 'way/1': [-1, -2, 3] } }),
    TypeError,
  );
  assert.throws(
    () => expandRuntimeHeightEvidence({ _runtimeCompact: 1, _validated: true, entries: { bad: null } }),
    TypeError,
  );
  assert.throws(
    () => validateBuildingHeightEvidence({ _runtimeCompact: 1, _validated: true, entries: { bad: null } }),
    TypeError,
  );
  assert.throws(
    () => expandRuntimeHeightEvidence({ _runtimeCompact: 1, _validated: true, entries: { 'way/1': null } }),
    TypeError,
  );
  assert.throws(
    () => expandRuntimeHeightEvidence({ _runtimeCompact: 1, _validated: true, entries: { 'way/1': [10, -0.5] } }),
    TypeError,
  );
  assert.throws(
    () => expandRuntimeHeightEvidence({ _runtimeCompact: 1, _validated: true, entries: { 'way/1': [10, 1, 0] } }),
    TypeError,
  );
  assert.throws(
    () => expandRuntimeHeightEvidence({ _runtimeCompact: 1, _validated: true, entries: { 'way/1': [10, 1, 1.01] } }),
    TypeError,
  );
  assert.throws(
    () => validateBuildingHeightEvidence({ _validated: true, entries: { bad: null } }),
    TypeError,
  );
});

test('build.mjs emits compact runtime JSON alongside full JSON and app.mjs falls back only on 404', async () => {
  const buildSrc = readFileSync(new URL('../scripts/build.mjs', import.meta.url), 'utf8');
  assert.match(buildSrc, /data\/building-height-evidence\.json/);
  assert.match(buildSrc, /data\/building-height-evidence\.runtime\.json/);
  assert.match(buildSrc, /_runtimeCompact\s*:\s*1/);

  const appSrc = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
  assert.match(appSrc, /building-height-evidence\.runtime\.json/);
  assert.match(appSrc, /building-height-evidence\.json/);
  assert.match(appSrc, /expandRuntimeHeightEvidence/);
  assert.match(appSrc, /r\.status\s*===\s*404/);
  assert.doesNotMatch(appSrc, /building-height-evidence\.runtime\.json['"]\)\.catch\(/);

  // Behavioral test of loadHeightEvidenceJson extracted from app.mjs
  const fnMatch = appSrc.match(/const loadHeightEvidenceJson=async\(\)=>\{[\s\S]*?\n\};/);
  assert.ok(fnMatch, 'Expected loadHeightEvidenceJson helper in app.mjs');
  const buildLoader = (fetchImpl) => {
    const loadJson = async (path) => {
      const r = await fetchImpl(path);
      if (!r.ok) throw new Error(`${path} 读取失败 (${r.status})`);
      return r.json();
    };
    return new Function('fetch', 'loadJson', 'expandRuntimeHeightEvidence', `${fnMatch[0]}\nreturn loadHeightEvidenceJson;`)(
      fetchImpl,
      loadJson,
      expandRuntimeHeightEvidence,
    );
  };

  // 404 falls back to full JSON
  const calls404 = [];
  const load404 = buildLoader(async (path) => {
    calls404.push(path);
    if (path.endsWith('.runtime.json')) return { ok: false, status: 404 };
    return { ok: true, status: 200, json: async () => ({ schemaVersion: 1, entries: {} }) };
  });
  const res404 = await load404();
  assert.deepEqual(calls404, ['./data/building-height-evidence.runtime.json', './data/building-height-evidence.json']);
  assert.deepEqual(res404, { schemaVersion: 1, entries: {} });

  // 500 does NOT fall back
  const calls500 = [];
  const load500 = buildLoader(async (path) => {
    calls500.push(path);
    return { ok: false, status: 500 };
  });
  await assert.rejects(() => load500(), /500/);
  assert.deepEqual(calls500, ['./data/building-height-evidence.runtime.json']);

  // Network error does NOT fall back
  const callsNet = [];
  const loadNet = buildLoader(async (path) => {
    callsNet.push(path);
    throw new TypeError('Failed to fetch');
  });
  await assert.rejects(() => loadNet(), /Failed to fetch/);
  assert.deepEqual(callsNet, ['./data/building-height-evidence.runtime.json']);

  // JSON parse error does NOT fall back
  const callsJson = [];
  const loadBadJson = buildLoader(async (path) => {
    callsJson.push(path);
    return { ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected end of JSON input'); } };
  });
  await assert.rejects(() => loadBadJson(), SyntaxError);
  assert.deepEqual(callsJson, ['./data/building-height-evidence.runtime.json']);
});

test('world.mjs welcomeChunksReady strictly requires hero requiredChunk when director is active', () => {
  const worldSrc = readFileSync(new URL('../src/world.mjs', import.meta.url), 'utf8');
  const match = worldSrc.match(/const welcomeChunksReady = canUseWelcomeDirector\(\)\s*\?\s*([^\n]+)\s*:\s*neighborhoodReady;/);
  assert.ok(match, 'expected welcomeChunksReady ternary in world.mjs');
  const expr = match[1].trim();
  assert.match(expr, /entries\.has\(reqChunk\)\s*&&\s*!failed\.has\(reqChunk\)/);
  assert.doesNotMatch(expr, /\|\|\s*neighborhoodReady/, 'director mode must not fall back to generic neighborhoodReady');
});
