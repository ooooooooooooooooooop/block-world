import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  signCanvasSize,
  createTightSignLayout,
  createTightSceneSignTexture,
} from '../src/scene-signs.mjs';
import { addIndoorSignBatches } from '../src/indoor-retail.mjs';
import { createImmutableRenderPool } from '../src/immutable-render-pool.mjs';

function makeDocFixture({ withMeasure = true } = {}) {
  let family = '"City Sans", sans-serif';
  const created = [];
  const doc = {
    documentElement: {},
    defaultView: { getComputedStyle: () => ({ getPropertyValue: () => family }) },
    createElement() {
      const c = { ownerDocument: doc, width: 0, height: 0 };
      const g = {
        canvas: c,
        font: '600 16px sans-serif',
        fillRect() {},
        fillText() {},
      };
      if (withMeasure) {
        g.measureText = (text) => ({
          width: String(text).length * (parseFloat(g.font?.split(' ')[1]) || 16) * 0.6,
        });
      }
      c.getContext = () => g;
      created.push(c);
      return c;
    },
  };
  return { doc, created, setFont: (v) => { family = v; } };
}

test('tight sign layout shrinks 20m short signs by >= 85% vs 4096x256 while keeping textPixelHeight within 1px', () => {
  const { doc } = makeDocFixture({ withMeasure: true });
  const legacyArea = 4096 * 256;
  for (const text of ['IFS', 'UNIQLO']) {
    const board = signCanvasSize(20, 1, { heightPixels: 256, maxDimension: 4096 });
    const expectedTextHeight = board.height * 0.62;
    const layout = createTightSignLayout({ text, width: 20, height: 1, heightPixels: 256, padding: 16, doc });
    const tightArea = layout.canvasWidth * layout.canvasHeight;
    const reduction = 1 - tightArea / legacyArea;
    assert.ok(reduction >= 0.85, `${text} area reduction ${(reduction * 100).toFixed(2)}% should be >= 85%`);
    assert.ok(Math.abs(layout.textPixelHeight - expectedTextHeight) <= 1, `${text} textPixelHeight drift > 1px`);
    assert.ok(layout.patchWidthMeters > 0 && layout.patchWidthMeters < 20);
    assert.ok(layout.patchHeightMeters > 0 && layout.patchHeightMeters <= 1.2);
  }
});

test('createTightSceneSignTexture works with fallback width estimation and supports pool + fontGeneration', () => {
  const { doc: noMeasureDoc } = makeDocFixture({ withMeasure: false });
  const pool = createImmutableRenderPool();
  const a = createTightSceneSignTexture('IFS', { width: 20, height: 1, doc: noMeasureDoc, pool, fontGeneration: 1 });
  const b = createTightSceneSignTexture('IFS', { width: 20, height: 1, doc: noMeasureDoc, pool, fontGeneration: 1 });
  const c = createTightSceneSignTexture('IFS', { width: 20, height: 1, doc: noMeasureDoc, pool, fontGeneration: 2 });
  assert.equal(a.texture, b.texture);
  assert.notEqual(a.texture, c.texture);
  assert.ok(a.canvasWidth < 4096);
  assert.ok(a.patchWidthMeters > 0);
  assert.ok(a.patchHeightMeters > 0);
  assert.ok(a.textPixelHeight > 0);
  pool.dispose();
});

test('addIndoorSignBatches packs per floor with >= 50% byte reduction vs 2048x2048 and non-overlapping [0,1] UVs', () => {
  const { doc } = makeDocFixture({ withMeasure: true });
  const pool = createImmutableRenderPool();
  const floor1 = new THREE.Group();
  const floor2 = new THREE.Group();
  const signs = [
    { level: floor1, front: { tenant: '茶颜悦色', width: 4.5, localX: 0, localZ: 0, nx: 0, nz: 1, floorY: 0, height: 4 } },
    { level: floor1, front: { tenant: '喜茶', width: 3.5, localX: 6, localZ: 0, nx: 0, nz: 1, floorY: 0, height: 4 } },
    { level: floor1, front: { tenant: 'UNIQLO', width: 6.5, localX: 12, localZ: 0, nx: 0, nz: 1, floorY: 0, height: 4 } },
    { level: floor2, front: { tenant: 'Apple', width: 5.0, localX: 0, localZ: 0, nx: 0, nz: 1, floorY: 4, height: 4 } },
  ];
  addIndoorSignBatches(signs, doc, { pool });
  const legacyBytes = 2048 * 2048 * 4;
  for (const level of [floor1, floor2]) {
    assert.equal(level.children.length, 1);
    const mesh = level.children[0];
    const img = mesh.material.map.image;
    const bytes = img.width * img.height * 4;
    const reduction = 1 - bytes / legacyBytes;
    assert.ok(reduction >= 0.50, `floor bytes ${bytes} reduction ${(reduction * 100).toFixed(2)}% should be >= 50%`);

    const uvAttr = mesh.geometry.attributes.uv;
    const rects = [];
    for (let i = 0; i < uvAttr.count; i += 4) {
      let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
      for (let j = 0; j < 4; j++) {
        const u = uvAttr.getX(i + j);
        const v = uvAttr.getY(i + j);
        assert.ok(u >= 0 && u <= 1, `u=${u} out of [0,1]`);
        assert.ok(v >= 0 && v <= 1, `v=${v} out of [0,1]`);
        minU = Math.min(minU, u);
        maxU = Math.max(maxU, u);
        minV = Math.min(minV, v);
        maxV = Math.max(maxV, v);
      }
      assert.ok(maxU > minU && maxV > minV);
      rects.push({ minU, maxU, minV, maxV });
    }
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const r = rects[i], s = rects[j];
        const overlapX = Math.min(r.maxU, s.maxU) - Math.max(r.minU, s.minU);
        const overlapY = Math.min(r.maxV, s.maxV) - Math.max(r.minV, s.minV);
        assert.ok(overlapX <= 1e-6 || overlapY <= 1e-6, `UV rects ${i} and ${j} overlap`);
      }
    }
  }
  pool.dispose();
});
