import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import {
  boxSurfaceUV,
  createPixelPalette,
  extractFacadeReferences,
  flipSurfacePixels,
  prefetchExternalTextureManifest,
  surfacePixels,
  unpackAtlasPixels,
  unpackEmissiveAtlasPixels,
  useInstancedSurfaceUV,
} from '../src/pixel-surfaces.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_PATH = path.resolve(__dirname, '../src/pixel-surfaces.mjs');

function channelStats(rgba) {
  const count = rgba.length / 4;
  let rSum = 0, gSum = 0, bSum = 0, satSum = 0;
  let rMin = 255, rMax = 0, gMin = 255, gMax = 0, bMin = 255, bMax = 0;
  let overGreen = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2], a = rgba[i + 3];
    assert.ok(Number.isInteger(r) && r >= 0 && r <= 255, `invalid R at ${i}: ${r}`);
    assert.ok(Number.isInteger(g) && g >= 0 && g <= 255, `invalid G at ${i}: ${g}`);
    assert.ok(Number.isInteger(b) && b >= 0 && b <= 255, `invalid B at ${i}: ${b}`);
    assert.equal(a, 255, `alpha must stay opaque at ${i}`);
    rSum += r; gSum += g; bSum += b;
    if (r < rMin) rMin = r;
    if (r > rMax) rMax = r;
    if (g < gMin) gMin = g;
    if (g > gMax) gMax = g;
    if (b < bMin) bMin = b;
    if (b > bMax) bMax = b;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    const sat = mx ? (mx - mn) / mx : 0;
    satSum += sat;
    if (g >= 166 && g - Math.max(r, b) >= 51 && sat >= 0.75) overGreen++;
  }
  return {
    count,
    meanR: rSum / count,
    meanG: gSum / count,
    meanB: bSum / count,
    meanSat: satSum / count,
    rSpan: rMax - rMin,
    gSpan: gMax - gMin,
    bSpan: bMax - bMin,
    rMin, rMax, gMin, gMax, bMin, bMax,
    overGreenRatio: overGreen / count,
  };
}

test('地表程序化纹理像素合法无 NaN、无越界且全部开启三线性 Mipmap 与 anisotropy >= 8', (t) => {
  const palette = createPixelPalette();
  t.after(() => palette.dispose());

  const groundKinds = [
    'paving', 'grass', 'asphalt', 'sand', 'earth',
    'yard', 'gravel', 'crop', 'kerb', 'stone', 'revetment',
  ];
  for (const kind of groundKinds) {
    const base = surfacePixels(kind);
    assert.ok(base.data instanceof Uint8Array && base.data.length === base.size * base.size * 4);
    channelStats(base.data);

    const tex = palette.texture(kind);
    assert.equal(tex.colorSpace, THREE.SRGBColorSpace, `${kind} colorSpace`);
    assert.equal(tex.generateMipmaps, true, `${kind} generateMipmaps`);
    assert.equal(tex.minFilter, THREE.LinearMipmapLinearFilter, `${kind} trilinear minFilter`);
    assert.ok(tex.anisotropy >= 8, `${kind} anisotropy expected >= 8, got ${tex.anisotropy}`);
    channelStats(tex.image.data);
  }
});

test('五一广场花岗岩铺装具备清晰错缝拼缝、倒角明暗、砖块色温与矿物颗粒细节', (t) => {
  const palette = createPixelPalette();
  t.after(() => palette.dispose());

  const tex = palette.texture('paving');
  const { width, height, data } = tex.image;
  assert.equal(width, 512);
  assert.equal(height, 512);

  const s = channelStats(data);
  assert.equal(s.overGreenRatio, 0);
  assert.ok(s.rSpan >= 35, `paving 应具备清晰花岗岩倒角与拼缝对比度，当前 rSpan=${s.rSpan}`);
  assert.ok(s.gSpan >= 32, `paving 应具备清晰明暗层次，当前 gSpan=${s.gSpan}`);

  // 采样 512px (32m -> 16 px/m, 0.5m 行高 = 8px, 1.0m 砖宽 = 16px) 的缝隙与砖面中心
  const lum = (x, y) => {
    const i = (y * width + x) * 4;
    return 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
  };
  const seamY0 = lum(8, 0);
  const faceR0 = lum(8, 4);
  const seamX0 = lum(0, 4);
  assert.ok(faceR0 - seamY0 >= 12, `横向拼缝应清晰暗于砖面: face=${faceR0}, seam=${seamY0}`);
  assert.ok(faceR0 - seamX0 >= 12, `纵向拼缝应清晰暗于砖面: face=${faceR0}, seam=${seamX0}`);

  // 不同砖块中心应存在暖灰/浅青花岗岩色温微差，而非完全相同
  const tileWarmth = new Set();
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const cx = (col * 16 + (row % 2 ? 0 : 8) + 4) % width;
      const cy = (row * 8 + 4) % height;
      const i = (cy * width + cx) * 4;
      tileWarmth.add(data[i] - data[i + 2]);
    }
  }
  assert.ok(tileWarmth.size >= 4, `花岗岩砖块间应有暖灰/浅青色温层次，当前种类数=${tileWarmth.size}`);
});

test('长沙亚热带草坪消灭刺眼荧光绿并具备深橄榄/苔藓绿与暖阳草尖层次', (t) => {
  const palette = createPixelPalette();
  t.after(() => palette.dispose());

  const baseStats = channelStats(surfacePixels('grass').data);
  const worldTex = palette.texture('grass');
  const worldStats = channelStats(worldTex.image.data);

  assert.equal(worldTex.image.width, 512);
  assert.equal(baseStats.overGreenRatio, 0);
  assert.equal(worldStats.overGreenRatio, 0);
  assert.ok(worldStats.gMax <= 152, `草坪绿通道不得冲入刺眼荧光绿区间，当前 gMax=${worldStats.gMax}`);
  assert.ok(worldStats.meanG <= 140 && worldStats.meanG >= 112, `草坪应为沉稳深橄榄/苔藓绿，当前 meanG=${worldStats.meanG}`);
  assert.ok(worldStats.meanG > worldStats.meanR + 24, '草坪保持自然绿调');
  assert.ok(worldStats.rSpan >= 16 && worldStats.gSpan >= 14, `草坪应具暖阳草尖与斑驳阴影层次，当前 rSpan=${worldStats.rSpan}, gSpan=${worldStats.gSpan}`);
});

test('深炭灰沥青路面具备沉稳炭灰基调与细腻骨料微质感', (t) => {
  const palette = createPixelPalette();
  t.after(() => palette.dispose());

  const tex = palette.texture('asphalt');
  const s = channelStats(tex.image.data);
  assert.equal(tex.image.width, 256);
  assert.equal(s.overGreenRatio, 0);
  const meanLum = 0.2126 * s.meanR + 0.7152 * s.meanG + 0.0722 * s.meanB;
  assert.ok(meanLum >= 50 && meanLum <= 82, `沥青应为深炭灰基调而非发灰浅蓝，当前 meanLum=${meanLum}`);
  assert.ok(s.rSpan >= 6 && s.gSpan >= 6, `沥青应具骨料与微质感起伏，当前 rSpan=${s.rSpan}, gSpan=${s.gSpan}`);
});

test('保留全部既有导出、WP3 并发预取兼容与零红线违禁 API', async (t) => {
  for (const fn of [
    surfacePixels,
    flipSurfacePixels,
    unpackEmissiveAtlasPixels,
    unpackAtlasPixels,
    extractFacadeReferences,
    prefetchExternalTextureManifest,
    createPixelPalette,
    boxSurfaceUV,
    useInstancedSurfaceUV,
  ]) {
    assert.equal(typeof fn, 'function');
  }

  const src = fs.readFileSync(SRC_PATH, 'utf8');
  assert.doesNotMatch(src, /\bPointLight\b/, '硬红线：严禁新增 PointLight');
  assert.doesNotMatch(src, /\brequestAnimationFrame\b/, '硬红线：严禁引入 requestAnimationFrame');

  // 验证 WP3 prefetchExternalTextureManifest + loadExternalTextures 复用 Promise 零重复请求
  const manifest = {
    schemaVersion: 1,
    atlas: { columns: 1, rows: 1, tileSize: 4, path: 'atlas.png', rolesMaskPath: 'roles.png' },
    facades: [],
    surfaces: [{ slotKey: 'surfaces/wood', path: 'wood.png', repeatMetres: 2 }],
  };
  const calls = [];
  const fetcher = async (url) => {
    calls.push(url);
    if (url.endsWith('manifest.json')) return { ok: true, json: async () => manifest };
    return { ok: true, blob: async () => ({ url }) };
  };
  const decodeImage = async (blob) => {
    const size = blob.url === '/wood.png' ? 64 : 4;
    const data = new Uint8Array(size * size * 4);
    for (let i = 0; i < size * size; i++) {
      data[i * 4] = blob.url === '/roles.png' ? i % 4 : 180;
      data[i * 4 + 1] = 175;
      data[i * 4 + 2] = 165;
      data[i * 4 + 3] = 255;
    }
    return { data, width: size, height: size };
  };

  const p1 = prefetchExternalTextureManifest('./data/test-manifest.json', { fetcher });
  const p2 = prefetchExternalTextureManifest('/data/test-manifest.json', { fetcher });
  assert.strictEqual(p1, p2);
  assert.strictEqual(await p1, manifest);

  const palette = createPixelPalette();
  t.after(() => palette.dispose());
  const res = await palette.loadExternalTextures({
    manifestUrl: '/data/test-manifest.json',
    fetcher,
    decodeImage,
  });
  assert.equal(res.loaded, 2);
  assert.equal(res.fallback, false);
  assert.equal(calls.length, 4, 'manifest + atlas + roles + wood 应零重复请求');
});
