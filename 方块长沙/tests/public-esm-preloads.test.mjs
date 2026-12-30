import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_CRITICAL_MODULEPRELOADS,
  MIN_CRITICAL_MODULEPRELOAD_BYTES,
  selectCriticalPreloads,
} from '../scripts/lib/public-esm.mjs';

test('selectCriticalPreloads preloads up to 20 critical chunks >= 4 KB while excluding lazy and tiny chunks', () => {
  assert.ok(MAX_CRITICAL_MODULEPRELOADS >= 15 && MAX_CRITICAL_MODULEPRELOADS <= 24,
    `expected raised preload cap in 15..24, got ${MAX_CRITICAL_MODULEPRELOADS}`);
  assert.equal(MIN_CRITICAL_MODULEPRELOAD_BYTES, 4096);

  const pageEntry = 'assets/bundles/home-shell-AAAA1111.js';
  const appEntry = 'assets/bundles/chunk-app-BBBB2222.js';
  const bigChunks = Array.from({length: 25}, (_, i) => ({
    path: `assets/bundles/chunk-core${String(i).padStart(2, '0')}-CCCC3333.js`,
    bytes: 100_000 - i * 3_000, // 100 KB down to 28 KB (all >= 4 KB)
  }));
  const tinyChunks = Array.from({length: 5}, (_, i) => ({
    path: `assets/bundles/chunk-tiny${i}-DDDD4444.js`,
    bytes: 1024 + i * 256, // < 4 KB
  }));
  const lazyChunk = 'assets/bundles/chunk-wuyi-EEEE5555.js';
  const dynamicChunk = 'assets/bundles/chunk-dynamic-FFFF6666.js';

  const files = {
    [pageEntry]: {
      bytes: 12_000,
      imports: [{path: appEntry, kind: 'dynamic-import'}],
    },
    [appEntry]: {
      bytes: 1_900_000,
      imports: [
        ...bigChunks.map(c => ({path: c.path, kind: 'import-statement'})),
        ...tinyChunks.map(c => ({path: c.path, kind: 'import-statement'})),
        {path: lazyChunk, kind: 'import-statement'},
        {path: dynamicChunk, kind: 'dynamic-import'},
      ],
    },
    [lazyChunk]: {bytes: 500_000, imports: []},
    [dynamicChunk]: {bytes: 400_000, imports: []},
  };
  for (const c of [...bigChunks, ...tinyChunks]) {
    files[c.path] = {bytes: c.bytes, imports: []};
  }

  const result = selectCriticalPreloads({
    files,
    entries: {'src/app.mjs': appEntry, 'src/home-shell.mjs': pageEntry},
    pageEntries: [pageEntry],
  });

  assert.equal(result.preloads.length, MAX_CRITICAL_MODULEPRELOADS);
  assert.equal(result.preloads[0], appEntry, 'src/app.mjs must remain preload slot 0');
  // Remaining slots must be the largest non-lazy chunks >= 4 KB in descending byte order.
  const expectedRest = bigChunks.slice(0, MAX_CRITICAL_MODULEPRELOADS - 1).map(c => c.path);
  assert.deepEqual(result.preloads.slice(1), expectedRest);
  assert.ok(!result.preloads.includes(lazyChunk), 'lazy chunks must never be preloaded');
  assert.ok(!result.preloads.includes(dynamicChunk), 'dynamic-import chunks must not be preloaded');
  for (const tiny of tinyChunks) {
    assert.ok(!result.preloads.includes(tiny.path), `tiny chunk <4KB must not be preloaded: ${tiny.path}`);
  }
});

test('selectCriticalPreloads skips <4KB chunks when cap has room and falls back safely for tiny bundles', () => {
  const pageEntry = 'assets/bundles/home-shell-AAAA1111.js';
  const appEntry = 'assets/bundles/chunk-app-BBBB2222.js';
  const bigChunk = 'assets/bundles/chunk-big-CCCC3333.js';
  const tinyChunk = 'assets/bundles/chunk-tiny-DDDD4444.js';

  const mixed = selectCriticalPreloads({
    files: {
      [pageEntry]: {bytes: 8000, imports: []},
      [appEntry]: {
        bytes: 50000,
        imports: [
          {path: bigChunk, kind: 'import-statement'},
          {path: tinyChunk, kind: 'import-statement'},
        ],
      },
      [bigChunk]: {bytes: 12000, imports: []},
      [tinyChunk]: {bytes: 800, imports: []},
    },
    entries: {'src/app.mjs': appEntry},
    pageEntries: [pageEntry],
  });
  assert.deepEqual(mixed.preloads, [appEntry, bigChunk]);

  // Tiny-only bundle without src/app.mjs still returns non-empty preloads via fallback.
  const tinyOnly = selectCriticalPreloads({
    files: {
      [pageEntry]: {bytes: 500, imports: [{path: tinyChunk, kind: 'import-statement'}]},
      [tinyChunk]: {bytes: 400, imports: []},
    },
    entries: {},
    pageEntries: [pageEntry],
  });
  assert.deepEqual(tinyOnly.preloads, [tinyChunk]);

  // Explicit excludePreloadIndices and maxCriticalPreloads overrides continue to work.
  const overridden = selectCriticalPreloads({
    files: {
      [pageEntry]: {bytes: 8000, imports: []},
      [appEntry]: {bytes: 50000, imports: [{path: bigChunk, kind: 'import-statement'}]},
      [bigChunk]: {bytes: 12000, imports: []},
    },
    entries: {'src/app.mjs': appEntry},
    pageEntries: [pageEntry],
    maxCriticalPreloads: 2,
    excludePreloadIndices: [0],
  });
  assert.deepEqual(overridden.preloads, [bigChunk]);
  assert.equal(overridden.excluded.length, 1);
});
