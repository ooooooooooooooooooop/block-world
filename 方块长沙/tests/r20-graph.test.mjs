import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_METAFILE_FILENAME,
  bundlePublic,
  mergeBuildMetafiles,
  selectCriticalPreloads,
} from '../scripts/lib/public-esm.mjs';
import {
  analyzeEntryGraph,
  collectStaticClosure,
  formatGraphReport,
} from '../scripts/r20-entry-graph.mjs';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));

test('collectStaticClosure deduplicates diamond dependencies and records all parent edges', () => {
  const files = {
    'assets/bundles/entry-A.js': {
      bytes: 100,
      imports: [
        { path: 'assets/bundles/chunk-B.js', kind: 'import-statement' },
        { path: 'assets/bundles/chunk-C.js', kind: 'import-statement' },
        { path: 'assets/bundles/chunk-lazy.js', kind: 'dynamic-import' },
      ],
    },
    'assets/bundles/chunk-B.js': {
      bytes: 200,
      imports: [{ path: 'assets/bundles/chunk-D.js', kind: 'import-statement' }],
    },
    'assets/bundles/chunk-C.js': {
      bytes: 300,
      imports: [{ path: 'assets/bundles/chunk-D.js', kind: 'import-statement' }],
    },
    'assets/bundles/chunk-D.js': {
      bytes: 400,
      imports: [],
    },
    'assets/bundles/chunk-lazy.js': {
      bytes: 999,
      imports: [],
    },
  };

  const closure = collectStaticClosure(files, ['assets/bundles/entry-A.js']);
  assert.equal(closure.count, 4);
  assert.equal(closure.totalBytes, 1000);
  assert.equal(closure.nodes.includes('assets/bundles/chunk-lazy.js'), false);
  assert.deepEqual(closure.parentsByNode['assets/bundles/chunk-D.js'], [
    'assets/bundles/chunk-B.js',
    'assets/bundles/chunk-C.js',
  ]);
  assert.equal(closure.depthByNode['assets/bundles/chunk-D.js'], 2);
  assert.deepEqual(closure.cycles, []);
});

test('collectStaticClosure handles self-loops, 2-cycles, and 3-cycles safely without infinite loops', () => {
  const files = {
    'assets/bundles/a.js': {
      bytes: 10,
      imports: [
        { path: 'assets/bundles/a.js', kind: 'import-statement' },
        { path: 'assets/bundles/b.js', kind: 'import-statement' },
      ],
    },
    'assets/bundles/b.js': {
      bytes: 20,
      imports: [
        { path: 'assets/bundles/a.js', kind: 'import-statement' },
        { path: 'assets/bundles/c.js', kind: 'import-statement' },
      ],
    },
    'assets/bundles/c.js': {
      bytes: 30,
      imports: [
        { path: 'assets/bundles/a.js', kind: 'import-statement' },
        { path: 'assets/bundles/d.js', kind: 'import-statement' },
      ],
    },
    'assets/bundles/d.js': {
      bytes: 40,
      imports: [{ path: 'assets/bundles/missing.js', kind: 'import-statement' }],
    },
  };

  const closure = collectStaticClosure(files, ['assets/bundles/a.js']);
  assert.equal(closure.count, 4);
  assert.equal(closure.totalBytes, 100);
  assert.ok(closure.cycles.length >= 2);
  assert.deepEqual(closure.missingTargets, ['assets/bundles/missing.js']);
  assert.deepEqual(closure.parentsByNode['assets/bundles/a.js'], [
    'assets/bundles/a.js',
    'assets/bundles/b.js',
    'assets/bundles/c.js',
  ]);
});

test('analyzeEntryGraph computes shared vs exclusive sets, source contributions, preload removal, and separate asset buckets', () => {
  const manifest = {
    schemaVersion: 1,
    cssHash: '12345678',
    entries: {
      'src/home-shell.mjs': 'assets/bundles/home-shell-AAA11111.js',
      'src/app.mjs': 'assets/bundles/app-BBB22222.js',
      'src/chunk-worker.mjs': 'assets/bundles/chunk-worker-WWW99999.js',
    },
    pageEntries: ['assets/bundles/home-shell-AAA11111.js'],
    preloads: [
      'assets/bundles/app-BBB22222.js',
      'assets/bundles/chunk-three-CCC33333.js',
      'assets/bundles/chunk-world-DDD44444.js',
    ],
    worker: 'assets/bundles/chunk-worker-WWW99999.js',
    files: {
      'assets/bundles/home-shell-AAA11111.js': {
        bytes: 100,
        sha256: 'a',
        imports: [
          { path: 'assets/bundles/chunk-shared-SSS00000.js', kind: 'import-statement' },
          { path: 'assets/bundles/chunk-wuyi-EEE55555.js', kind: 'dynamic-import' },
        ],
      },
      'assets/bundles/app-BBB22222.js': {
        bytes: 500,
        sha256: 'b',
        imports: [
          { path: 'assets/bundles/chunk-shared-SSS00000.js', kind: 'import-statement' },
          { path: 'assets/bundles/chunk-app-only-FFF66666.js', kind: 'import-statement' },
        ],
      },
      'assets/bundles/chunk-three-CCC33333.js': {
        bytes: 800,
        sha256: 'c',
        imports: [],
      },
      'assets/bundles/chunk-world-DDD44444.js': {
        bytes: 400,
        sha256: 'd',
        imports: [{ path: 'assets/bundles/chunk-shared-SSS00000.js', kind: 'import-statement' }],
      },
      'assets/bundles/chunk-shared-SSS00000.js': {
        bytes: 250,
        sha256: 's',
        imports: [],
      },
      'assets/bundles/chunk-app-only-FFF66666.js': {
        bytes: 150,
        sha256: 'f',
        imports: [],
      },
      'assets/bundles/chunk-wuyi-EEE55555.js': {
        bytes: 600,
        sha256: 'e',
        imports: [{ path: 'assets/bundles/chunk-shared-SSS00000.js', kind: 'import-statement' }],
      },
      'assets/bundles/chunk-worker-WWW99999.js': {
        bytes: 350,
        sha256: 'w',
        imports: [],
      },
    },
  };

  const metafile = mergeBuildMetafiles(
    {
      inputs: { 'src/chunk-worker.mjs': { bytes: 500, imports: [] } },
      outputs: {
        'assets/bundles/chunk-worker-WWW99999.js': {
          bytes: 350,
          entryPoint: 'src/chunk-worker.mjs',
          imports: [],
          inputs: { 'src/chunk-worker.mjs': { bytesInOutput: 350 } },
        },
      },
    },
    {
      inputs: {
        'node_modules/three/build/three.module.js': { bytes: 1200, imports: [] },
        'src/app.mjs': { bytes: 700, imports: [] },
        'src/shared.mjs': { bytes: 300, imports: [] },
      },
      outputs: {
        'assets/bundles/chunk-three-CCC33333.js': {
          bytes: 800,
          imports: [],
          inputs: { 'node_modules/three/build/three.module.js': { bytesInOutput: 780 } },
        },
        'assets/bundles/app-BBB22222.js': {
          bytes: 500,
          entryPoint: 'src/app.mjs',
          imports: [],
          inputs: { 'src/app.mjs': { bytesInOutput: 480 } },
        },
        'assets/bundles/chunk-shared-SSS00000.js': {
          bytes: 250,
          imports: [],
          inputs: { 'src/shared.mjs': { bytesInOutput: 240 } },
        },
      },
    },
  );

  const indexHtml = `<!doctype html><html><head>
    <link rel="preload" href="./data/world-manifest.json" as="fetch" crossorigin>
    <link rel="preload" href="./data/chunks/-4_1.json" as="fetch" crossorigin>
  </head><body>
    <picture><source srcset="./assets/ui/home/portrait.webp"><img src="./assets/ui/home/landscape.webp"></picture>
  </body></html>`;

  const distAssets = {
    'data/world-manifest.json': 12000,
    'data/chunks/-4_1.json': 88000,
    'data/graph.json': 200000,
    'assets/ui/home/landscape.webp': 42000,
    'assets/ui/home/portrait.webp': 36000,
    'assets/textures/facade-atlas.webp': 500000,
  };

  const analysis = analyzeEntryGraph({ manifest, metafile, distAssets, indexHtml });

  // Static closure = 6 files: home-shell(100) + app(500) + three(800) + world(400) + shared(250) + app-only(150) = 2200
  assert.equal(analysis.summary.staticFileCount, 6);
  assert.equal(analysis.summary.staticTotalBytes, 2200);
  assert.equal(analysis.summary.sharedFileCount, 1);
  assert.equal(analysis.summary.sharedBytes, 250);
  assert.equal(analysis.summary.exclusiveBytesSum, 1950);
  assert.equal(analysis.summary.bytesConserved, true);

  // Top 5 bundles sorted by bytes desc
  assert.equal(analysis.topBundles[0].path, 'assets/bundles/chunk-three-CCC33333.js');
  assert.equal(analysis.topBundles[1].path, 'assets/bundles/app-BBB22222.js');

  // Top source contributors from metafile
  assert.equal(analysis.metafileAvailable, true);
  assert.equal(analysis.topSources[0].path, 'node_modules/three/build/three.module.js');
  assert.equal(analysis.topSources[0].bytesInOutput, 780);

  // Preload removal diagnostics: dropping slot 0 (app) drops app(500) + app-only(150) = 650 (shared stays)
  assert.equal(analysis.preloadRemovalDiagnostics.length, 3);
  assert.equal(analysis.preloadRemovalDiagnostics[0].staticBytesDropped, 650);
  assert.equal(analysis.preloadRemovalDiagnostics[1].staticBytesDropped, 800);
  assert.equal(analysis.preloadRemovalDiagnostics[2].staticBytesDropped, 400);

  // Separate buckets: worker, dynamic modules, maps, textures
  assert.equal(analysis.assets.worker.entry, 'assets/bundles/chunk-worker-WWW99999.js');
  assert.equal(analysis.assets.worker.bytes, 350);
  assert.equal(analysis.assets.dynamicModules.entryCount, 1);
  assert.equal(analysis.assets.dynamicModules.deferredUniqueCount, 1);
  assert.equal(analysis.assets.dynamicModules.deferredUniqueBytes, 600);
  assert.equal(analysis.assets.dynamicModules.entries[0].isLazyChunk, true);
  assert.equal(analysis.assets.maps.preloadedCount, 2);
  assert.equal(analysis.assets.maps.preloadedBytes, 100000);
  assert.equal(analysis.assets.maps.totalCount, 3);
  assert.equal(analysis.assets.textures.heroCount, 2);
  assert.equal(analysis.assets.textures.heroBytes, 78000);
  assert.equal(analysis.assets.textures.totalCount, 3);

  // Text and JSON formatters work cleanly
  const textReport = formatGraphReport(analysis, { format: 'text' });
  assert.match(textReport, /R20 Entry Static Dependency Graph/);
  assert.match(textReport, /chunk-three-CCC33333\.js/);
  const jsonReport = JSON.parse(formatGraphReport(analysis, { format: 'json' }));
  assert.equal(jsonReport.summary.staticTotalBytes, 2200);
});

test('selectCriticalPreloads supports slot-based and logical-source diagnostics without hardcoded hashes', () => {
  const files = {
    'assets/bundles/home-11111111.js': {
      bytes: 50,
      imports: [{ path: 'assets/bundles/chunk-a-22222222.js', kind: 'import-statement' }],
    },
    'assets/bundles/app-33333333.js': {
      bytes: 500,
      imports: [
        { path: 'assets/bundles/chunk-big-44444444.js', kind: 'import-statement' },
        { path: 'assets/bundles/chunk-med-55555555.js', kind: 'import-statement' },
      ],
    },
    'assets/bundles/chunk-a-22222222.js': { bytes: 80, imports: [] },
    'assets/bundles/chunk-big-44444444.js': { bytes: 900, imports: [] },
    'assets/bundles/chunk-med-55555555.js': { bytes: 400, imports: [] },
  };
  const entries = {
    'src/home-shell.mjs': 'assets/bundles/home-11111111.js',
    'src/app.mjs': 'assets/bundles/app-33333333.js',
  };
  const base = selectCriticalPreloads({
    files,
    entries,
    pageEntries: ['assets/bundles/home-11111111.js'],
  });
  assert.deepEqual(base.preloads, [
    'assets/bundles/app-33333333.js',
    'assets/bundles/chunk-big-44444444.js',
    'assets/bundles/chunk-med-55555555.js',
  ]);

  const dropSlot1 = selectCriticalPreloads({
    files,
    entries,
    pageEntries: ['assets/bundles/home-11111111.js'],
    excludePreloadIndices: [1],
  });
  assert.deepEqual(dropSlot1.preloads, [
    'assets/bundles/app-33333333.js',
    'assets/bundles/chunk-med-55555555.js',
  ]);

  const dropAppSource = selectCriticalPreloads({
    files,
    entries,
    pageEntries: ['assets/bundles/home-11111111.js'],
    excludeEntrySources: ['src/app.mjs'],
  });
  assert.deepEqual(dropAppSource.preloads, [
    'assets/bundles/chunk-big-44444444.js',
    'assets/bundles/chunk-med-55555555.js',
  ]);
});

test('bundlePublic emits real bundle-manifest.json and metafile that analyzeEntryGraph parses end-to-end', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'r20-graph-test-'));
  t.after(() => rm(scratch, { recursive: true, force: true, maxRetries: 3 }));
  const stageDir = join(scratch, 'build', 'dist.tmp-test');
  await mkdir(join(stageDir, 'src'), { recursive: true });

  await writeFile(
    join(stageDir, 'styles.css'),
    'body { margin: 0; color: #fff; }\n',
  );
  await writeFile(
    join(stageDir, 'index.html'),
    '<!doctype html><html><head><link rel="stylesheet" href="./styles.css">' +
    '<script type="importmap">{}</script></head><body>' +
    '<script type="module" src="./src/app.mjs"></script></body></html>',
  );
  await writeFile(
    join(stageDir, 'src', 'shared.mjs'),
    'export const SHARED_LABEL = "changsha-shared-" + "x".repeat(400);\n',
  );
  await writeFile(
    join(stageDir, 'src', 'lazy-feature.mjs'),
    'import { SHARED_LABEL } from "./shared.mjs";\nexport function runLazy() { return SHARED_LABEL.length; }\n',
  );
  await writeFile(
    join(stageDir, 'src', 'chunk-worker.mjs'),
    'self.onmessage = () => self.postMessage("ok");\n',
  );
  await writeFile(
    join(stageDir, 'src', 'app.mjs'),
    'import { SHARED_LABEL } from "./shared.mjs";\n' +
    'export const workerUrl = new URL("./chunk-worker.mjs", import.meta.url);\n' +
    'export async function loadFeature() { return (await import("./lazy-feature.mjs")).runLazy() + SHARED_LABEL.length; }\n' +
    'console.log(workerUrl.href, SHARED_LABEL.length);\n',
  );

  const built = await bundlePublic(stageDir);
  assert.equal(built.manifest.schemaVersion, 1);
  assert.ok(built.metafile && built.metafile.manifestFingerprint === built.fingerprint);

  const metafileDisk = JSON.parse(
    await readFile(join(scratch, 'build', DEFAULT_METAFILE_FILENAME), 'utf8'),
  );
  assert.equal(metafileDisk.manifestFingerprint, built.fingerprint);

  const analysis = analyzeEntryGraph({
    manifest: built.manifest,
    metafile: metafileDisk,
    indexHtml: await readFile(join(stageDir, 'index.html'), 'utf8'),
  });
  assert.equal(analysis.metafileAvailable, true);
  assert.equal(analysis.summary.bytesConserved, true);
  assert.ok(analysis.summary.staticFileCount >= 1);
  assert.ok(analysis.summary.staticTotalBytes > 0);
  assert.equal(analysis.assets.worker.entry, built.manifest.worker);
  assert.equal(analysis.assets.dynamicModules.entryCount, 1);
  assert.ok(analysis.topSources.some(src => src.path === 'src/shared.mjs'));
});

test('real dist/bundle-manifest.json (when present) parses cleanly with byte conservation', async t => {
  const manifestPath = resolve(projectRoot, 'dist', 'bundle-manifest.json');
  let raw;
  try {
    raw = await readFile(manifestPath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      t.diagnostic('dist/bundle-manifest.json not yet built; covered by isolated bundlePublic test above');
      return;
    }
    throw error;
  }
  const manifest = JSON.parse(raw);
  let metafile = null;
  try {
    metafile = JSON.parse(
      await readFile(resolve(projectRoot, 'build', DEFAULT_METAFILE_FILENAME), 'utf8'),
    );
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const analysis = analyzeEntryGraph({ manifest, metafile });
  assert.equal(analysis.summary.bytesConserved, true);
  assert.ok(analysis.summary.staticFileCount > 0);
  assert.ok(analysis.summary.staticTotalBytes > 0);
  assert.equal(analysis.assets.worker.entry, manifest.worker);
});
