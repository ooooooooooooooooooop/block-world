import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPixelPalette,
  flipSurfacePixels,
  prefetchExternalTextureManifest,
  surfacePixels,
  unpackAtlasPixels,
  unpackEmissiveAtlasPixels,
} from '../src/pixel-surfaces.mjs';

function makeSolidRgba(width, height, r, g, b, a = 255) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = a;
  }
  return { data, width, height };
}

function makePatternRgba(width, height, seed = 1) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      data[i] = (x * 13 + y * 7 + seed * 29) & 255;
      data[i + 1] = (x * 5 + y * 19 + seed * 41) & 255;
      data[i + 2] = (x * 11 + y * 3 + seed * 53) & 255;
      data[i + 3] = 255;
    }
  }
  return { data, width, height };
}

function makeRolesMask(width, height) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = i % 4;
    data[i * 4 + 3] = 255;
  }
  return { data, width, height };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createFixtureManifest() {
  const tileSize = 4, columns = 2, rows = 2;
  const width = columns * tileSize, height = rows * tileSize;
  const albedo = makePatternRgba(width, height, 3);
  const roles = makeRolesMask(width, height);
  const emissive = makePatternRgba(width, height, 9);
  const wood = makePatternRgba(64, 64, 17);
  const brickEarly = makeSolidRgba(128, 128, 120, 40, 30);
  const brickFinal = makePatternRgba(128, 128, 23);
  const grass = makeSolidRgba(128, 128, 60, 150, 70);

  const manifest = {
    schemaVersion: 1,
    atlas: {
      columns,
      rows,
      tileSize,
      path: 'assets/textures/packed/facade-atlas.png',
      rolesMaskPath: 'assets/textures/packed/facade-roles-mask.png',
      emissiveAtlas: 'assets/textures/packed/facade-emissive.png',
    },
    facades: [
      {
        tileIndex: 0,
        baseFamily: 'residential',
        profileIndex: 0,
        heightBand: 'mid',
        references: [{ mode: [10, 20, 30] }, { mode: [40, 50, 60] }, { mode: [70, 80, 90] }, { mode: [100, 110, 120] }],
      },
    ],
    surfaces: [
      { slotKey: 'surfaces/wood', path: 'assets/textures/surfaces/wood.png', repeatMetres: 2 },
      { slotKey: 'surfaces/brick', path: 'assets/textures/surfaces/brick-v1.png', repeatMetres: 4 },
      { slotKey: 'surfaces/brick', path: 'assets/textures/surfaces/brick-v2.png', repeatMetres: 6 },
      { slotKey: 'surfaces/grass', path: 'assets/textures/surfaces/grass.png', repeatMetres: 8, usage: 'opt-in' },
      { slotKey: 'surfaces/leaf', path: 'assets/textures/surfaces/leaf.png', repeatMetres: 4, usage: 'disabled' },
    ],
  };

  const images = new Map([
    ['/assets/textures/packed/facade-atlas.png', albedo],
    ['/assets/textures/packed/facade-roles-mask.png', roles],
    ['/assets/textures/packed/facade-emissive.png', emissive],
    ['/assets/textures/surfaces/wood.png', wood],
    ['/assets/textures/surfaces/brick-v1.png', brickEarly],
    ['/assets/textures/surfaces/brick-v2.png', brickFinal],
    ['/assets/textures/surfaces/grass.png', grass],
  ]);

  return { manifest, images, width, height, rows, tileSize, albedo, roles, emissive, wood, brickFinal };
}

test('prefetchExternalTextureManifest 缓存 Promise 并复用预取结果实现零重复请求', async (t) => {
  const { manifest, images } = createFixtureManifest();
  const requests = [];
  const fetcher = async (url) => {
    requests.push(url);
    if (url === './data/texture-manifest.json' || url === '/data/texture-manifest.json') {
      return { ok: true, json: async () => manifest };
    }
    if (images.has(url)) {
      return { ok: true, blob: async () => ({ url }) };
    }
    return { ok: false, status: 404 };
  };

  const p1 = prefetchExternalTextureManifest('./data/texture-manifest.json', { fetcher });
  const p2 = prefetchExternalTextureManifest('/data/texture-manifest.json', { fetcher });
  assert.strictEqual(p1, p2, '规范化后等价路径应复用同一个预取 Promise');

  const resolvedManifest = await p1;
  assert.strictEqual(resolvedManifest, manifest);

  // manifest 到达后应立即并发预取图集、遮罩、发光贴图与启用表面，不含 opt-in/disabled
  assert.deepEqual(requests, [
    './data/texture-manifest.json',
    '/assets/textures/packed/facade-atlas.png',
    '/assets/textures/packed/facade-roles-mask.png',
    '/assets/textures/packed/facade-emissive.png',
    '/assets/textures/surfaces/wood.png',
    '/assets/textures/surfaces/brick-v1.png',
    '/assets/textures/surfaces/brick-v2.png',
  ]);

  const palette = createPixelPalette();
  t.after(() => palette.dispose());
  const res = await palette.loadExternalTextures({
    fetcher,
    decodeImage: async (blob) => images.get(blob.url),
  });

  assert.equal(res.loaded, 4);
  assert.equal(res.fallback, false);
  assert.equal(res.facadeAtlasLoaded, true);
  assert.ok(res.emissiveAtlas);
  assert.equal(requests.length, 7, 'loadExternalTextures 必须复用预取 Promise，零重复请求');
});

test('并发预取在飞行中与 loadExternalTextures 复用 Promise，乱序返回仍按原序应用保证像素 100% 一致', async (t) => {
  const { manifest, images, width, height, rows, tileSize, albedo, roles, emissive, wood, brickFinal } = createFixtureManifest();
  const gates = new Map();
  const fetchCounts = new Map();
  const fetcher = async (url) => {
    fetchCounts.set(url, (fetchCounts.get(url) ?? 0) + 1);
    let gate = gates.get(url);
    if (!gate) {
      gate = deferred();
      gates.set(url, gate);
    }
    await gate.promise;
    if (url === './data/texture-manifest.json' || url === '/data/texture-manifest.json') {
      return { ok: true, json: async () => manifest };
    }
    if (images.has(url)) {
      return { ok: true, blob: async () => ({ url }) };
    }
    return { ok: false, status: 404 };
  };

  // 同时发起预取与加载（manifest 尚在飞行中）
  const pPrefetch = prefetchExternalTextureManifest('./data/texture-manifest.json', { fetcher });
  const palette = createPixelPalette();
  t.after(() => palette.dispose());
  const brickTex = palette.texture('brick');
  const atlasTex = palette.texture('buildingAtlas');
  const pLoad = palette.loadExternalTextures({
    fetcher,
    decodeImage: async (blob) => images.get(blob.url),
  });

  // 放行 manifest，验证所有依赖图片在任何图片完成前即已并发发起
  gates.get('./data/texture-manifest.json').resolve();
  await pPrefetch;

  const expectedAssets = [
    '/assets/textures/packed/facade-atlas.png',
    '/assets/textures/packed/facade-roles-mask.png',
    '/assets/textures/packed/facade-emissive.png',
    '/assets/textures/surfaces/wood.png',
    '/assets/textures/surfaces/brick-v1.png',
    '/assets/textures/surfaces/brick-v2.png',
  ];
  for (const url of expectedAssets) {
    assert.ok(gates.has(url), `期望并发预取已立即发起: ${url}`);
    assert.equal(fetchCounts.get(url), 1, `资产请求计数应为 1: ${url}`);
  }

  // 故意逆序放行：brick-v2 先于 brick-v1 完成，emissive 先于 atlas 完成
  gates.get('/assets/textures/surfaces/brick-v2.png').resolve();
  gates.get('/assets/textures/packed/facade-emissive.png').resolve();
  gates.get('/assets/textures/surfaces/wood.png').resolve();
  await Promise.resolve();
  gates.get('/assets/textures/packed/facade-roles-mask.png').resolve();
  gates.get('/assets/textures/surfaces/brick-v1.png').resolve();
  gates.get('/assets/textures/packed/facade-atlas.png').resolve();

  const res = await pLoad;
  assert.equal(res.loaded, 4);
  assert.equal(res.facadeAtlasLoaded, true);
  assert.equal(fetchCounts.get('./data/texture-manifest.json'), 1);
  assert.equal(fetchCounts.get('/data/texture-manifest.json') ?? 0, 0);
  for (const url of expectedAssets) {
    assert.equal(fetchCounts.get(url), 1, `loadExternalTextures 后仍应零重复请求: ${url}`);
  }

  // 验证像素 100% 一致，且重复 slotKey（brick）后声明的 brick-v2 仍覆盖先声明的 brick-v1
  const expectedAtlas = unpackAtlasPixels({ albedoRgba: albedo.data, rolesMaskRgba: roles.data, width, height, rows, tileSize });
  const expectedEmissive = unpackEmissiveAtlasPixels({ emissiveRgba: emissive.data, width, height, rows, tileSize });
  assert.deepEqual(atlasTex.image.data, expectedAtlas.data);
  assert.deepEqual(palette.texture('buildingRoles').image.data, expectedAtlas.roleData);
  assert.deepEqual(res.emissiveAtlas.image.data, expectedEmissive.data);
  assert.deepEqual(palette.getPixels('wood').data, flipSurfacePixels(wood.data, 64, 64));
  assert.deepEqual(brickTex.image.data, flipSurfacePixels(brickFinal.data, 128, 128));
  assert.equal(brickTex.userData.repeatMetres, 6);
});

test('默认 globalThis.fetch 路径下 prefetchExternalTextureManifest 与 loadExternalTextures 复用 Promise 零重复请求', async (t) => {
  const { manifest, images } = createFixtureManifest();
  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    requests.push(url);
    if (url === './data/texture-manifest.json' || url === '/data/texture-manifest.json') {
      return { ok: true, json: async () => manifest };
    }
    return images.has(url) ? { ok: true, blob: async () => ({ url }) } : { ok: false, status: 404 };
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const m = await prefetchExternalTextureManifest();
  assert.strictEqual(m, manifest);
  const palette = createPixelPalette();
  t.after(() => palette.dispose());
  const res = await palette.loadExternalTextures({
    decodeImage: async (blob) => images.get(blob.url),
  });
  assert.equal(res.loaded, 4);
  assert.equal(requests.length, 7);
});

test('manifest 404 与局部贴图 404 异常行为与既有回退 100% 一致', async (t) => {
  t.mock.method(console, 'warn', () => {});

  // 1) manifest 404
  let manifestCalls = 0;
  const fetcher404 = async () => {
    manifestCalls++;
    return { ok: false, status: 404 };
  };
  assert.equal(await prefetchExternalTextureManifest('./data/texture-manifest.json', { fetcher: fetcher404 }), null);
  const p404 = createPixelPalette();
  t.after(() => p404.dispose());
  const baselineBefore = new Uint8Array(p404.texture('buildingAtlas').image.data);
  const res404 = await p404.loadExternalTextures({
    fetcher: fetcher404,
    decodeImage: async () => {
      throw new Error('must not decode on 404 manifest');
    },
  });
  assert.deepEqual(res404, { loaded: 0, fallback: true });
  assert.equal(manifestCalls, 1, 'manifest 404 也应复用缓存，不重复请求');
  assert.deepEqual(p404.texture('buildingAtlas').image.data, baselineBefore);

  // 2) emissive 404 + 单个 surface 404，不影响立面图集与其他表面
  const { manifest, images } = createFixtureManifest();
  images.delete('/assets/textures/packed/facade-emissive.png');
  images.delete('/assets/textures/surfaces/wood.png');
  const counts = new Map();
  const partialFetcher = async (url) => {
    counts.set(url, (counts.get(url) ?? 0) + 1);
    if (url === './data/texture-manifest.json' || url === '/data/texture-manifest.json') {
      return { ok: true, json: async () => manifest };
    }
    return images.has(url) ? { ok: true, blob: async () => ({ url }) } : { ok: false, status: 404 };
  };

  assert.strictEqual(await prefetchExternalTextureManifest('./data/texture-manifest.json', { fetcher: partialFetcher }), manifest);
  const pPartial = createPixelPalette();
  t.after(() => pPartial.dispose());
  const resPartial = await pPartial.loadExternalTextures({
    fetcher: partialFetcher,
    decodeImage: async (blob) => images.get(blob.url),
  });
  assert.equal(resPartial.facadeAtlasLoaded, true);
  assert.equal(resPartial.emissiveAtlas, null);
  assert.equal(resPartial.loaded, 3); // atlas + brick-v1 + brick-v2 (wood 404 skipped)
  assert.deepEqual(pPartial.getPixels('wood').data, surfacePixels('wood').data);
  for (const [url, count] of counts.entries()) {
    assert.equal(count, 1, `局部 404 场景下不应重复请求: ${url}`);
  }
});
