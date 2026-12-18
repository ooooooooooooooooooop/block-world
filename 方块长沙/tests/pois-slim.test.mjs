import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packRuntimePois, expandRuntimePois } from '../src/pois-slim.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const POIS_PATH = path.resolve(__dirname, '../data/pois.json');

test('packRuntimePois & expandRuntimePois: full lossless round-trip on real data/pois.json', () => {
  const rawBuf = fs.readFileSync(POIS_PATH);
  const rawData = JSON.parse(rawBuf.toString('utf8'));

  const packed = packRuntimePois(rawData);
  assert.equal(packed._runtimeCompactPois, 1);

  // Verify JSON serialization round-trip (simulating disk/network transport)
  const packedJson = JSON.stringify(packed);
  const packedBuf = Buffer.from(packedJson, 'utf8');
  const reparsedPacked = JSON.parse(packedJson);
  const expanded = expandRuntimePois(reparsedPacked);

  assert.equal(expanded._runtimeCompactPois, undefined);
  assert.equal(expanded.records.length, rawData.records.length);
  for (let i = 0; i < rawData.records.length; i++) {
    assert.deepStrictEqual(expanded.records[i], rawData.records[i], `Record ${i} (${rawData.records[i].id}) mismatch`);
    if (rawData.records[i].position) {
      assert.equal(expanded.records[i].position.lat, rawData.records[i].position.lat);
      assert.equal(expanded.records[i].position.lon, rawData.records[i].position.lon);
    }
  }
  assert.deepStrictEqual(expanded, rawData);

  const origGzip = zlib.gzipSync(rawBuf).length;
  const minOrigBuf = Buffer.from(JSON.stringify(rawData), 'utf8');
  const minOrigGzip = zlib.gzipSync(minOrigBuf).length;
  const packedGzip = zlib.gzipSync(packedBuf).length;
  const ratio = ((1 - packedBuf.length / rawBuf.length) * 100).toFixed(2);

  console.log(
    `[pois-slim] original=${rawBuf.length}B (min=${minOrigBuf.length}B, gzip=${origGzip}B/${minOrigGzip}B) | ` +
    `compact=${packedBuf.length}B (gzip=${packedGzip}B) | raw reduction=${ratio}%`
  );

  assert.ok(packedBuf.length < rawBuf.length * 0.3, `Expected >70% raw size reduction, got ${ratio}%`);
  assert.ok(packedGzip < origGzip, 'Expected compact gzip size to be smaller than original gzip');
});

test('packRuntimePois & expandRuntimePois: non-compact passthrough, escaping, and edge cases', () => {
  // Non-compact passthrough
  assert.equal(expandRuntimePois(null), null);
  assert.equal(expandRuntimePois(undefined), undefined);
  assert.equal(expandRuntimePois('raw'), 'raw');
  const plain = { schemaVersion: 1, records: [{ id: 'a' }] };
  assert.equal(expandRuntimePois(plain), plain);
  const otherVersion = { _runtimeCompactPois: 2, records: {} };
  assert.equal(expandRuntimePois(otherVersion), otherVersion);

  // Dollar-prefixed strings, empty arrays, omitted vs null fields, negative numbers
  const synthetic = {
    schemaVersion: 1,
    meta: { note: 'keep' },
    records: [
      { id: '$0', name: '$$literal', tags: [], val: -12.345, opt: null },
      { id: '$0', name: '$not-a-ref', tags: ['$0', '$$x'], val: 0 },
      { id: 'plain', name: '$0', tags: [], val: 42.123456789, nested: { a: [1, 2], b: { c: '$0' } } },
    ],
  };

  const packed = packRuntimePois(synthetic);
  assert.equal(packRuntimePois(packed), packed); // idempotent on valid compact payload

  const expanded = expandRuntimePois(JSON.parse(JSON.stringify(packed)));
  assert.deepStrictEqual(expanded, synthetic);
  assert.equal(Object.prototype.hasOwnProperty.call(expanded.records[1], 'opt'), false);
  assert.equal(expanded.records[0].opt, null);

  // Mutation isolation between records sharing dictionary values
  expanded.records[0].tags.push('mutated');
  assert.deepStrictEqual(expanded.records[1].tags, ['$0', '$$x']);
  assert.deepStrictEqual(expanded.records[2].tags, []);

  // Empty records
  const empty = { schemaVersion: 1, records: [] };
  assert.deepStrictEqual(expandRuntimePois(packRuntimePois(empty)), empty);
});

test('expandRuntimePois: rejects malformed compact inputs with TypeError', () => {
  const validCompact = packRuntimePois({
    schemaVersion: 1,
    records: [
      { id: 'p1', district: '岳麓区', tags: ['a'] },
      { id: 'p2', district: '天心区', tags: ['b'] },
    ],
  });

  const malformedCases = [
    { _runtimeCompactPois: 1, records: null },
    { _runtimeCompactPois: 1, records: [] },
    { _runtimeCompactPois: 1, records: { count: -1, strings: [], shapes: [], columns: {} } },
    { _runtimeCompactPois: 1, records: { count: 1.5, strings: [], shapes: [], columns: {} } },
    { _runtimeCompactPois: 1, records: { count: 0, strings: [123], shapes: [], columns: {} } },
    { _runtimeCompactPois: 1, records: { count: 0, strings: [], shapes: [[0]], columns: {} } },
    { _runtimeCompactPois: 1, records: { count: 0, strings: ['a'], shapes: ['bad'], columns: {} } },
    { _runtimeCompactPois: 1, records: { count: 0, strings: ['a'], shapes: [], columns: null } },
    { _runtimeCompactPois: 1, records: { count: 1, strings: [], shapes: [], columns: { id: null } } },
    { _runtimeCompactPois: 1, records: { count: 1, strings: [], shapes: [], columns: { id: { direct: [] } } } },
    { _runtimeCompactPois: 1, records: { count: 1, strings: [], shapes: [], columns: { id: { direct: ['x'], dict: [] } } } },
    { _runtimeCompactPois: 1, records: { count: 1, strings: [], shapes: [], columns: { id: { dict: ['x'], def: 1 } } } },
    { _runtimeCompactPois: 1, records: { count: 1, strings: [], shapes: [], columns: { id: { dict: ['x'], idx: [0, 0] } } } },
    { _runtimeCompactPois: 1, records: { count: 1, strings: [], shapes: [], columns: { id: { dict: ['x'], idx: [0], def: 0 } } } },
    { _runtimeCompactPois: 1, records: { count: 1, strings: [], shapes: [], columns: { id: { dict: ['x'], def: 0, entries: 'bad' } } } },
    { _runtimeCompactPois: 1, records: { count: 2, strings: [], shapes: [], columns: { id: { dict: ['x', 'y'], def: 0, entries: [[0, 1], [0, 1]] } } } },
    { _runtimeCompactPois: 1, records: { count: 2, strings: [], shapes: [], columns: { id: { dict: ['x', 'y'], def: 0, entries: [[5, 1]] } } } },
    { _runtimeCompactPois: 1, records: { count: 1, strings: [], shapes: [], columns: { id: { dict: ['$99'], def: 0 } } } },
    { _runtimeCompactPois: 1, records: { count: 1, strings: [], shapes: [], columns: { id: { dict: ['$!bad'], def: 0 } } } },
    { _runtimeCompactPois: 1, records: { count: 1, strings: [], shapes: [], columns: { id: { dict: [Infinity], def: 0 } } } },
    { _runtimeCompactPois: 1, records: { count: 1, strings: [], shapes: [], columns: { id: { dict: [{ raw: true }], def: 0 } } } },
    { _runtimeCompactPois: 1, records: { count: 1, strings: ['a'], shapes: [[0]], columns: { id: { dict: [[0]], def: 0 } } } },
    { _runtimeCompactPois: 1, records: { count: 1, strings: ['a'], shapes: [[0]], columns: { id: { dict: [[5, 1]], def: 0 } } } },
    { _runtimeCompactPois: 1, records: { count: 1, strings: ['a'], shapes: [[0]], columns: { id: { dict: [[-2, 1]], def: 0 } } } },
    { ...validCompact, records: { ...validCompact.records, count: 999 } },
  ];

  for (let i = 0; i < malformedCases.length; i++) {
    assert.throws(
      () => expandRuntimePois(malformedCases[i]),
      TypeError,
      `Expected TypeError for malformed case #${i}`
    );
  }
});
