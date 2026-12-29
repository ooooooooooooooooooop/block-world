import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { expandRuntimeHeightEvidence } from '../src/building-dimensions.mjs';
import { expandRuntimePois, packRuntimePois } from '../src/pois-slim.mjs';

const appSrc = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
const buildSrc = readFileSync(new URL('../scripts/build.mjs', import.meta.url), 'utf8');

function extractLoader(name, argNames) {
  const re = new RegExp(`const ${name}=async\\(\\)\\=>\\{[\\s\\S]*?\\n\\};`);
  const match = appSrc.match(re);
  assert.ok(match, `Expected ${name} helper in src/app.mjs`);
  return (fetchImpl) => {
    const loadJson = async (reqPath) => {
      const r = await fetchImpl(reqPath);
      if (!r.ok) throw new Error(`${reqPath} 读取失败 (${r.status})`);
      return r.json();
    };
    const deps = {
      fetch: fetchImpl,
      loadJson,
      expandRuntimeHeightEvidence,
      expandRuntimePois,
    };
    const args = argNames.map((k) => deps[k]);
    return new Function(...argNames, `${match[0]}\nreturn ${name};`)(...args);
  };
}

const makeHeightLoader = extractLoader('loadHeightEvidenceJson', ['fetch', 'loadJson', 'expandRuntimeHeightEvidence']);
const makePoisLoader = extractLoader('loadPoisJson', ['fetch', 'loadJson', 'expandRuntimePois']);
const makeExteriorsLoader = extractLoader('loadBuildingExteriorsJson', ['fetch', 'loadJson']);

async function withWindow(winValue, fn) {
  const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, 'window');
  const prevWindow = globalThis.window;
  if (winValue === undefined) {
    delete globalThis.window;
  } else {
    globalThis.window = winValue;
  }
  try {
    return await fn();
  } finally {
    if (hadWindow) {
      globalThis.window = prevWindow;
    } else {
      delete globalThis.window;
    }
  }
}

const samplePois = {
  schemaVersion: 1,
  records: [
    { id: 'poi-1', name: '五一广场', district: '天心区', category: 'landmark', x: 0, z: 0 },
  ],
};
const sampleCompactPois = packRuntimePois(samplePois);
const sampleHeightFull = { schemaVersion: 1, units: 'metres', entries: { 'way/1': { heightMeters: 20, varianceMeters2: 1, footprintIoU: 1 } } };
const sampleHeightIndex = { schemaVersion: 1, units: 'metres', chunkKeys: ['0_0'] };
const sampleExteriorsFull = { schemaVersion: 1, records: [{ key: 'way/1' }] };
const sampleExteriorsRuntime = { schemaVersion: 1, records: [{ key: 'way/1', slim: true }] };
const sampleExteriorsIndex = { schemaVersion: 1, chunkKeys: ['0_0'] };

const OPTIONAL_PATHS = new Set([
  './data/building-height-evidence-index.json',
  './data/building-height-evidence.runtime.json',
  './data/pois.runtime.json',
  './data/building-exteriors-index.json',
  './data/building-exteriors.runtime.json',
]);

test('dev mode (window without __BLOCK_CHANGSHA_BUILD__ or null dataArtifacts) issues 0 optional variant requests', async () => {
  for (const winFixture of [{}, { __BLOCK_CHANGSHA_BUILD__: null }, { __BLOCK_CHANGSHA_BUILD__: {} }]) {
    await withWindow(winFixture, async () => {
      const requested = [];
      const fetchImpl = async (url) => {
        requested.push(url);
        if (OPTIONAL_PATHS.has(url)) {
          return { ok: false, status: 404, json: async () => ({}) };
        }
        if (url === './data/building-height-evidence.json') {
          return { ok: true, status: 200, json: async () => sampleHeightFull };
        }
        if (url === './data/pois.json') {
          return { ok: true, status: 200, json: async () => samplePois };
        }
        if (url === './data/building-exteriors.json') {
          return { ok: true, status: 200, json: async () => sampleExteriorsFull };
        }
        throw new Error(`Unexpected URL: ${url}`);
      };

      const heightRes = await makeHeightLoader(fetchImpl)();
      const poisRes = await makePoisLoader(fetchImpl)();
      const extRes = await makeExteriorsLoader(fetchImpl)();

      assert.deepEqual(heightRes, sampleHeightFull);
      assert.deepEqual(poisRes, samplePois);
      assert.deepEqual(extRes, sampleExteriorsFull);
      assert.deepEqual(requested, [
        './data/building-height-evidence.json',
        './data/pois.json',
        './data/building-exteriors.json',
      ]);
      assert.equal(requested.filter((u) => OPTIONAL_PATHS.has(u)).length, 0);
    });
  }
});

test('partial dataArtifacts flags gate each optional variant independently (strict === true)', async () => {
  await withWindow(
    {
      __BLOCK_CHANGSHA_BUILD__: {
        dataArtifacts: {
          heightEvidenceIndex: false,
          heightEvidenceRuntime: true,
          poisRuntime: 'true',
          buildingExteriorsIndex: 1,
          buildingExteriorsRuntime: true,
        },
      },
    },
    async () => {
      const requested = [];
      const fetchImpl = async (url) => {
        requested.push(url);
        if (url === './data/building-height-evidence.runtime.json') {
          return { ok: true, status: 200, json: async () => sampleHeightFull };
        }
        if (url === './data/pois.json') {
          return { ok: true, status: 200, json: async () => samplePois };
        }
        if (url === './data/building-exteriors.runtime.json') {
          return { ok: true, status: 200, json: async () => sampleExteriorsRuntime };
        }
        throw new Error(`Unexpected URL: ${url}`);
      };

      const heightRes = await makeHeightLoader(fetchImpl)();
      const poisRes = await makePoisLoader(fetchImpl)();
      const extRes = await makeExteriorsLoader(fetchImpl)();

      assert.deepEqual(heightRes, sampleHeightFull);
      assert.deepEqual(poisRes, samplePois);
      assert.deepEqual(extRes, sampleExteriorsRuntime);
      assert.deepEqual(requested, [
        './data/building-height-evidence.runtime.json',
        './data/pois.json',
        './data/building-exteriors.runtime.json',
      ]);
    },
  );
});

test('dist mode (all 5 dataArtifacts true) preserves chunked index / runtime priority and 404 fallback', async () => {
  const allTrueWin = {
    __BLOCK_CHANGSHA_BUILD__: {
      dataArtifacts: {
        heightEvidenceIndex: true,
        heightEvidenceRuntime: true,
        poisRuntime: true,
        buildingExteriorsIndex: true,
        buildingExteriorsRuntime: true,
      },
    },
  };

  await withWindow(allTrueWin, async () => {
    const requested = [];
    const fetchImpl = async (url) => {
      requested.push(url);
      if (url === './data/building-height-evidence-index.json') {
        return { ok: true, status: 200, json: async () => sampleHeightIndex };
      }
      if (url === './data/pois.runtime.json') {
        return { ok: true, status: 200, json: async () => sampleCompactPois };
      }
      if (url === './data/building-exteriors-index.json') {
        return { ok: true, status: 200, json: async () => sampleExteriorsIndex };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const heightRes = await makeHeightLoader(fetchImpl)();
    const poisRes = await makePoisLoader(fetchImpl)();
    const extRes = await makeExteriorsLoader(fetchImpl)();

    assert.equal(heightRes.__chunkedHeightEvidenceConfig, true);
    assert.deepEqual(heightRes.index, sampleHeightIndex);
    assert.deepEqual(poisRes, samplePois);
    assert.equal(extRes.__chunkedExteriorConfig, true);
    assert.deepEqual(extRes.index, sampleExteriorsIndex);
    assert.deepEqual(requested, [
      './data/building-height-evidence-index.json',
      './data/pois.runtime.json',
      './data/building-exteriors-index.json',
    ]);
  });

  // 404 fallback chain still works when declared true in dist/
  await withWindow(allTrueWin, async () => {
    const requested = [];
    const fetchImpl = async (url) => {
      requested.push(url);
      if (OPTIONAL_PATHS.has(url)) {
        return { ok: false, status: 404, json: async () => ({}) };
      }
      if (url === './data/building-height-evidence.json') {
        return { ok: true, status: 200, json: async () => sampleHeightFull };
      }
      if (url === './data/pois.json') {
        return { ok: true, status: 200, json: async () => samplePois };
      }
      if (url === './data/building-exteriors.json') {
        return { ok: true, status: 200, json: async () => sampleExteriorsFull };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    await makeHeightLoader(fetchImpl)();
    await makePoisLoader(fetchImpl)();
    await makeExteriorsLoader(fetchImpl)();

    assert.deepEqual(requested, [
      './data/building-height-evidence-index.json',
      './data/building-height-evidence.runtime.json',
      './data/building-height-evidence.json',
      './data/pois.runtime.json',
      './data/pois.json',
      './data/building-exteriors-index.json',
      './data/building-exteriors.runtime.json',
      './data/building-exteriors.json',
    ]);
  });
});

test('HTTP 500 on declared optional artifacts throws instead of silently falling back', async () => {
  const allTrueWin = {
    __BLOCK_CHANGSHA_BUILD__: {
      dataArtifacts: {
        heightEvidenceIndex: true,
        heightEvidenceRuntime: true,
        poisRuntime: true,
        buildingExteriorsIndex: true,
        buildingExteriorsRuntime: true,
      },
    },
  };

  await withWindow(allTrueWin, async () => {
    const fail500 = async () => ({ ok: false, status: 500, json: async () => ({}) });
    await assert.rejects(() => makeHeightLoader(fail500)(), /500/);
    await assert.rejects(() => makePoisLoader(fail500)(), /500/);
    await assert.rejects(() => makeExteriorsLoader(fail500)(), /500/);
  });

  // Also test HTTP 500 on runtime variant when index is false
  await withWindow(
    {
      __BLOCK_CHANGSHA_BUILD__: {
        dataArtifacts: {
          heightEvidenceIndex: false,
          heightEvidenceRuntime: true,
          poisRuntime: false,
          buildingExteriorsIndex: false,
          buildingExteriorsRuntime: true,
        },
      },
    },
    async () => {
      const fail500 = async () => ({ ok: false, status: 500, json: async () => ({}) });
      await assert.rejects(() => makeHeightLoader(fail500)(), /500/);
      await assert.rejects(() => makeExteriorsLoader(fail500)(), /500/);
    },
  );
});

test('scripts/build.mjs populates buildInfo.dataArtifacts from actual output files', () => {
  assert.match(buildSrc, /dataArtifacts\s*=\s*\{/);
  assert.match(buildSrc, /heightEvidenceIndex:\s*await hasOutFile\(['"]data\/building-height-evidence-index\.json['"]\)/);
  assert.match(buildSrc, /heightEvidenceRuntime:\s*await hasOutFile\(['"]data\/building-height-evidence\.runtime\.json['"]\)/);
  assert.match(buildSrc, /poisRuntime:\s*await hasOutFile\(['"]data\/pois\.runtime\.json['"]\)/);
  assert.match(buildSrc, /buildingExteriorsIndex:\s*await hasOutFile\(['"]data\/building-exteriors-index\.json['"]\)/);
  assert.match(buildSrc, /buildingExteriorsRuntime:\s*await hasOutFile\(['"]data\/building-exteriors\.runtime\.json['"]\)/);
});
