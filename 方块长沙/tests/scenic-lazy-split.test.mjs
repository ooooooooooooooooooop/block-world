import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { createChunkBuildQueue } from '../src/world.mjs';
import { SCENIC_COMPOUNDS as FULL_SCENIC_COMPOUNDS } from '../src/scenic-compounds-data.mjs';
import {
  SCENIC_HISTORIC_FACADE_META,
  TAIPING_AMAN_ANCHOR,
  TAIPING_NORTH_GATE_CENTRE,
  getScenicCompoundLightSites,
} from '../src/scenic-compounds-loader.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = path.join(ROOT, 'src');

test('no src module statically imports scenic-compounds-data.mjs', async () => {
  const entries = await fs.readdir(SRC_DIR, { withFileTypes: true });
  const staticImportRe = /\b(?:import|export)\b[^;]*?from\s*['"][^'"]*scenic-compounds-data\.mjs['"]/;
  const offenders = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.mjs')) continue;
    const text = await fs.readFile(path.join(SRC_DIR, entry.name), 'utf8');
    if (staticImportRe.test(text)) offenders.push(entry.name);
  }
  assert.deepEqual(offenders, []);

  const loaderText = await fs.readFile(path.join(SRC_DIR, 'scenic-compounds-loader.mjs'), 'utf8');
  assert.match(loaderText, /import\(['"]\.\/scenic-compounds-data\.mjs['"]\)/);
});

test('esbuild splits scenic-compounds-data.mjs out of app entry and critical static imports', async () => {
  const result = await build({
    absWorkingDir: ROOT,
    entryPoints: ['src/app.mjs'],
    outdir: 'assets/bundles',
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    charset: 'utf8',
    metafile: true,
    write: false,
    entryNames: '[name]-[hash]',
    chunkNames: 'chunk-[name]-[hash]',
    external: ['node:fs/promises', 'node:path'],
  });

  const outputs = result.metafile.outputs;
  const appEntry = Object.keys(outputs).find(out => outputs[out].entryPoint === 'src/app.mjs');
  assert.ok(appEntry, 'expected bundled app entry');

  const critical = new Set();
  const visitStatic = file => {
    if (critical.has(file)) return;
    critical.add(file);
    for (const edge of outputs[file].imports) {
      if (edge.kind === 'import-statement' && Object.hasOwn(outputs, edge.path)) {
        visitStatic(edge.path);
      }
    }
  };
  visitStatic(appEntry);

  const scenicChunk = Object.entries(outputs).find(([, meta]) =>
    Object.keys(meta.inputs).some(input => input.endsWith('src/scenic-compounds-data.mjs'))
  );
  assert.ok(scenicChunk, 'expected a dedicated chunk containing scenic-compounds-data.mjs');
  const [scenicChunkPath, scenicChunkMeta] = scenicChunk;

  assert.equal(critical.has(scenicChunkPath), false, 'scenic-compounds-data chunk must not be in critical static graph');
  assert.ok(scenicChunkMeta.bytes > 2_000_000, 'split scenic chunk should hold the ~2.9MB dataset');
  for (const criticalFile of critical) {
    assert.equal(
      Object.keys(outputs[criticalFile].inputs).some(input => input.endsWith('src/scenic-compounds-data.mjs')),
      false,
      `critical bundle ${criticalFile} must not include scenic-compounds-data.mjs`
    );
  }
});

test('deferred browser-like lifecycle stays lightweight until hydrated and preserves object identity', async () => {
  globalThis.__SCENIC_COMPOUNDS_DEFER_LOAD__ = true;
  try {
    const loaderUrl = pathToFileURL(path.join(SRC_DIR, 'scenic-compounds-loader.mjs')).href + '?defer-test=1';
    const loader = await import(loaderUrl);

    assert.equal(loader.isScenicCompoundsLoaded(), false);
    assert.deepEqual(loader.getLoadedScenicCompounds(), []);
    assert.equal(loader.SCENIC_COMPOUNDS.sites.length, FULL_SCENIC_COMPOUNDS.sites.length);

    // Dufu Pavilion chunk (-4_1) does not overlap any scenic compound.
    const dufuEntry = { key: '-4_1', originX: -4000, originZ: 1000, terrain: { size: 1000 } };
    assert.equal(loader.hasScenicCompoundOverlap(dufuEntry), false);

    // Taiping Street chunk (-4_0) overlaps scenic compounds.
    const taipingEntry = { key: '-4_0', originX: -4000, originZ: 0, terrain: { size: 1000 } };
    assert.equal(loader.hasScenicCompoundOverlap(taipingEntry), true);

    const taipingBefore = loader.SCENIC_COMPOUNDS.sites.find(s => s.id === 'taiping-historic-street');
    assert.ok(taipingBefore?.claims?.gate?.frame?.centre);
    assert.equal(taipingBefore.floors, undefined);

    let callbackCount = 0;
    let callbackData = null;
    const unsubscribe = loader.onScenicCompoundsLoaded(data => {
      callbackCount += 1;
      callbackData = data;
    });

    const hydrated = await loader.ensureScenicCompoundsLoaded();
    unsubscribe();

    assert.equal(loader.isScenicCompoundsLoaded(), true);
    assert.equal(hydrated, loader.SCENIC_COMPOUNDS);
    assert.equal(callbackCount, 1);
    assert.equal(callbackData, loader.SCENIC_COMPOUNDS);
    assert.equal(loader.getLoadedScenicCompounds().length, FULL_SCENIC_COMPOUNDS.sites.length);

    // Existing site reference is hydrated in-place so top-level consumers stay valid.
    const taipingAfter = loader.SCENIC_COMPOUNDS.sites.find(s => s.id === 'taiping-historic-street');
    assert.equal(taipingAfter, taipingBefore);
    assert.ok(Array.isArray(taipingAfter.floors) && taipingAfter.floors.length > 0);
  } finally {
    delete globalThis.__SCENIC_COMPOUNDS_DEFER_LOAD__;
  }
});

test('lightweight metadata matches scenic-compounds-data.mjs verbatim', () => {
  const taiping = FULL_SCENIC_COMPOUNDS.sites.find(s => s.id === 'taiping-historic-street');
  const taipingPath = taiping.paths.find(p => p.id === 'source-445814171');

  assert.deepEqual(TAIPING_NORTH_GATE_CENTRE, taiping.claims.gate.frame.centre);
  assert.deepEqual(TAIPING_AMAN_ANCHOR, {
    x: taipingPath.points[1].point[0],
    z: taipingPath.points[1].point[1],
    y: taiping.baseY,
    source: taipingPath.sourceKey,
  });

  for (const id of ['chaozong-historic-street', 'taiping-historic-street', 'jiayi-front']) {
    const full = FULL_SCENIC_COMPOUNDS.sites.find(s => s.id === id);
    assert.deepEqual(SCENIC_HISTORIC_FACADE_META[id], {
      sourceKeys: full.sourceKeys,
      sourceRegion: full.sourceRegion,
    });
  }

  const lightSites = getScenicCompoundLightSites();
  assert.equal(lightSites.length, FULL_SCENIC_COMPOUNDS.sites.length);
  for (let i = 0; i < lightSites.length; i += 1) {
    const light = lightSites[i];
    const full = FULL_SCENIC_COMPOUNDS.sites[i];
    assert.equal(light.id, full.id);
    assert.equal(light.objectId, full.objectId);
    assert.equal(light.poiId, full.poiId);
    assert.equal(light.owner, full.owner);
    assert.equal(light.baseY, full.baseY);
    assert.deepEqual(light.sourceBounds, full.sourceBounds);
    assert.deepEqual(light.sourceKeys, full.sourceKeys);
    assert.deepEqual(light.catalogEntry ?? null, full.catalogEntry ?? null);
    assert.deepEqual(light.dryGroundRegions ?? [], full.dryGroundRegions ?? []);
    assert.deepEqual(light.peerLandings ?? [], full.peerLandings ?? []);
    assert.deepEqual(light.roadProfiles ?? [], full.roadProfiles ?? []);
    assert.deepEqual(light.extras, (full.extras ?? []).filter(e => e.kind === 'gondola-span'));
  }
});

test('world.mjs awaits scenic compounds during async chunk prepare only for overlapping chunks', async () => {
  const worldText = await fs.readFile(path.join(SRC_DIR, 'world.mjs'), 'utf8');
  assert.match(worldText, /from\s+['"]\.\/scenic-compounds-loader\.mjs['"]/);
  assert.match(worldText, /!isScenicCompoundsLoaded\(\)\s*&&\s*hasScenicCompoundOverlap\(/);
  assert.match(worldText, /ensureScenicCompoundsLoaded\(\)/);

  globalThis.__SCENIC_COMPOUNDS_DEFER_LOAD__ = true;
  try {
    const loaderUrl = pathToFileURL(path.join(SRC_DIR, 'scenic-compounds-loader.mjs')).href + '?defer-test=world-prepare';
    const loader = await import(loaderUrl);
    const size = 1000;
    const loadedAtBuild = new Map();
    const queue = createChunkBuildQueue({
      sources: { '-4_1': { key: '-4_1' }, '-4_0': { key: '-4_0' } },
      build(key, data) {
        loadedAtBuild.set(key, loader.isScenicCompoundsLoaded());
        return data;
      },
      keep: () => true,
      priority: () => 0,
      prepare(key) {
        const [ix, iz] = key.split('_').map(Number);
        const originX = ix * size, originZ = iz * size;
        return !loader.isScenicCompoundsLoaded() && loader.hasScenicCompoundOverlap({ key, originX, originZ, terrain: { size } })
          ? loader.ensureScenicCompoundsLoaded()
          : undefined;
      },
    });

    // Spawn chunk (-4_1, Dufu Pavilion) does not trigger 2.9MB scenic data load.
    await queue.request('-4_1', true);
    assert.equal(loadedAtBuild.get('-4_1'), false);
    assert.equal(loader.isScenicCompoundsLoaded(), false);

    // Scenic chunk (-4_0, Taiping Street) hydrates BEFORE synchronous build runs.
    await queue.request('-4_0', true);
    assert.equal(loadedAtBuild.get('-4_0'), true);
    assert.equal(loader.isScenicCompoundsLoaded(), true);
    const taiping = loader.SCENIC_COMPOUNDS.sites.find(s => s.id === 'taiping-historic-street');
    assert.ok(Array.isArray(taiping?.floors) && taiping.floors.length > 0);
  } finally {
    delete globalThis.__SCENIC_COMPOUNDS_DEFER_LOAD__;
  }
});
