import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  createImmutableRenderPool,
  textureRecipeKey,
  materialRecipeKey,
} from '../src/immutable-render-pool.mjs';
import { createSceneSignTexture } from '../src/scene-signs.mjs';
import { createCityMaterialLibrary } from '../src/city-materials.mjs';
import { addIndoorSignBatches } from '../src/indoor-retail.mjs';

function makeDocFixture() {
  let family = '"City Sans", sans-serif';
  const created = [];
  const doc = {
    documentElement: {},
    defaultView: { getComputedStyle: () => ({ getPropertyValue: () => family }) },
    createElement() {
      const c = { ownerDocument: doc, width: 0, height: 0 };
      const g = {
        canvas: c,
        fillRect() {},
        measureText(text) {
          return { width: String(text).length * (parseFloat(this.font?.split(' ')[1]) || 16) };
        },
        fillText() {},
      };
      c.getContext = () => g;
      created.push(c);
      return c;
    },
  };
  return { doc, created, setFont: v => { family = v; } };
}

test('pool reuses identical texture recipes and strictly isolates differences', () => {
  const pool = createImmutableRenderPool();
  let builds = 0;
  const makeTex = (w, h) => {
    builds += 1;
    const t = new THREE.DataTexture(new Uint8Array(w * h * 4), w, h, THREE.RGBAFormat);
    t.needsUpdate = true;
    return t;
  };
  const base = {
    type: 'sign',
    text: '五一广场',
    width: 512,
    height: 128,
    colorSpace: THREE.SRGBColorSpace,
    anisotropy: 4,
    fontGeneration: 1,
  };
  const a = pool.acquireTexture(base, () => makeTex(512, 128));
  const b = pool.acquireTexture(base, () => makeTex(512, 128));
  assert.equal(a.texture, b.texture);
  assert.equal(a.reused, false);
  assert.equal(b.reused, true);
  assert.equal(builds, 1);

  const diffText = pool.acquireTexture({ ...base, text: '黄兴广场' }, () => makeTex(512, 128));
  assert.notEqual(a.texture, diffText.texture);
  const diffFont = pool.acquireTexture({ ...base, fontGeneration: 2 }, () => makeTex(512, 128));
  assert.notEqual(a.texture, diffFont.texture);
  const diffAniso = pool.acquireTexture({ ...base, anisotropy: 8 }, () => makeTex(512, 128));
  assert.notEqual(a.texture, diffAniso.texture);
  assert.equal(builds, 4);

  const st = pool.stats();
  assert.equal(st.liveTextures, 4);
  assert.equal(st.textureHits, 1);
  assert.equal(st.textureMisses, 4);
  assert.equal(st.baseMiB, 1.0); // 4 * 512 * 128 * 4 bytes = 1 MiB
  pool.dispose();
  assert.equal(pool.stats().liveTextures, 0);
});

test('solid 1x1 texture deduplicates equivalent constant colours', () => {
  const pool = createImmutableRenderPool();
  const a = pool.acquireSolidTexture('#e4c14f');
  const b = pool.acquireSolidTexture(0xe4c14f);
  const c = pool.acquireSolidTexture('#101216');
  assert.equal(a.texture, b.texture);
  assert.notEqual(a.texture, c.texture);
  assert.equal(a.texture.image.width, 1);
  assert.equal(a.texture.image.height, 1);
  pool.dispose();
});

test('immutable material opt-in shares while dynamic materials and sky scopes stay isolated', () => {
  const pool = createImmutableRenderPool();
  const lib = createCityMaterialLibrary({ pool });

  // Dynamic (default): never shared
  const d1 = lib.create(0x334455);
  const d2 = lib.create(0x334455);
  assert.notEqual(d1, d2);

  // Immutable opt-in: shared
  const i1 = lib.create(0x334455, { immutable: true });
  const i2 = lib.create(0x334455, { immutable: true });
  assert.equal(i1, i2);

  // Different environmentScope / model isolated
  const s1 = lib.create(0x334455, { immutable: true, roughness: 0.4, metalness: 0.1 });
  assert.notEqual(i1, s1);

  assert.notEqual(
    materialRecipeKey({ model: 'standard', color: 0xffffff, environmentScope: 'city-library-managed' }),
    materialRecipeKey({ model: 'standard', color: 0xffffff, environmentScope: 'none' }),
  );
  assert.notEqual(
    textureRecipeKey({ type: 'sign', text: 'A', width: 256, height: 64 }),
    textureRecipeKey({ type: 'sign', text: 'B', width: 256, height: 64 }),
  );
  pool.dispose();
});

test('reference counting disposes at zero and repeated mount/unmount does not leak', () => {
  const pool = createImmutableRenderPool();
  for (let cycle = 0; cycle < 5; cycle++) {
    let texDisposed = 0;
    let matDisposed = 0;
    const t1 = pool.acquireTexture({ type: 't', text: 'x', width: 64, height: 64 }, () => {
      const t = new THREE.DataTexture(new Uint8Array(64 * 64 * 4), 64, 64, THREE.RGBAFormat);
      const orig = t.dispose.bind(t);
      t.dispose = () => { texDisposed += 1; orig(); };
      return t;
    });
    const t2 = pool.acquireTexture({ type: 't', text: 'x', width: 64, height: 64 }, () => {
      throw new Error('should reuse');
    });
    const m1 = pool.acquireMaterial({ model: 'basic', map: t1.texture }, () => {
      const m = new THREE.MeshBasicMaterial({ map: t1.texture });
      const orig = m.dispose.bind(m);
      m.dispose = () => { matDisposed += 1; orig(); };
      return m;
    }, { immutable: true });
    const m2 = pool.acquireMaterial({ model: 'basic', map: t1.texture }, () => {
      throw new Error('should reuse');
    }, { immutable: true });

    t1.release();
    m1.release();
    assert.equal(texDisposed, 0);
    assert.equal(matDisposed, 0);

    t2.release();
    m2.release();
    assert.equal(texDisposed, 1);
    assert.equal(matDisposed, 1);
    assert.equal(pool.stats().liveTextures, 0);
    assert.equal(pool.stats().liveMaterials, 0);
  }
  pool.dispose();
});

test('createSceneSignTexture deduplicates identical signs via pool and respects font changes', () => {
  const { doc, created, setFont } = makeDocFixture();
  const pool = createImmutableRenderPool();
  const a = createSceneSignTexture('1 出入口', { width: 1.1, height: 0.48, background: '#101216', color: '#f5f6f4', doc, pool });
  const b = createSceneSignTexture('1 出入口', { width: 1.1, height: 0.48, background: '#101216', color: '#f5f6f4', doc, pool });
  assert.equal(a, b);
  assert.equal(created.length, 1);

  setFont('"Other Font", sans-serif');
  const c = createSceneSignTexture('1 出入口', { width: 1.1, height: 0.48, background: '#101216', color: '#f5f6f4', doc, pool });
  assert.notEqual(a, c);
  assert.equal(created.length, 2);
  pool.dispose();
});

test('addIndoorSignBatches reuses identical atlas texture and material when pooled', () => {
  const { doc, created } = makeDocFixture();
  const pool = createImmutableRenderPool();
  const levelA = new THREE.Group();
  const levelB = new THREE.Group();
  const signs = [
    { level: levelA, front: { tenant: '茶颜悦色', width: 6, localX: 0, localZ: 0, nx: 0, nz: 1, floorY: 0, height: 4 } },
  ];
  const signsB = [
    { level: levelB, front: { tenant: '茶颜悦色', width: 6, localX: 0, localZ: 0, nx: 0, nz: 1, floorY: 0, height: 4 } },
  ];
  addIndoorSignBatches(signs, doc, { pool });
  addIndoorSignBatches(signsB, doc, { pool });
  assert.equal(created.length, 1);
  assert.equal(levelA.children[0].material, levelB.children[0].material);
  assert.equal(levelA.children[0].material.map, levelB.children[0].material.map);
  pool.dispose();
});

test('city-materials default library pools immutable materials and shared pool refcounts dispose safely', () => {
  // Default path (no pool passed) still deduplicates immutable materials
  const defaultLib = createCityMaterialLibrary();
  const a1 = defaultLib.create(0x445566, { immutable: true });
  const a2 = defaultLib.create(0x445566, { immutable: true });
  assert.equal(a1, a2);
  assert.ok(defaultLib.poolStats().materialHits >= 1);
  defaultLib.dispose();

  // Shared pool between two libraries: disposing one must not dispose shared material
  const sharedPool = createImmutableRenderPool();
  const libA = createCityMaterialLibrary({ pool: sharedPool });
  const libB = createCityMaterialLibrary({ pool: sharedPool });
  const mA = libA.create(0x778899, { immutable: true });
  const mB = libB.create(0x778899, { immutable: true });
  assert.equal(mA, mB);
  let disposeCount = 0;
  const origDispose = mA.dispose.bind(mA);
  mA.dispose = () => { disposeCount += 1; origDispose(); };

  libA.dispose();
  assert.equal(disposeCount, 0);
  assert.equal(sharedPool.stats().liveMaterials, 1);

  libB.dispose();
  assert.equal(disposeCount, 1);
  assert.equal(sharedPool.stats().liveMaterials, 0);
  sharedPool.dispose();
});

test('addIndoorSignBatches pools by default and does not falsely reuse tiny width differences', () => {
  const { doc, created } = makeDocFixture();
  const levelA = new THREE.Group();
  const levelB = new THREE.Group();
  const levelC = new THREE.Group();
  const makeSigns = (level, width) => [
    { level, front: { tenant: '茶颜悦色', width, localX: 0, localZ: 0, nx: 0, nz: 1, floorY: 0, height: 4 } },
  ];
  // Default path (no pool argument) reuses identical recipe
  addIndoorSignBatches(makeSigns(levelA, 1.501), doc);
  addIndoorSignBatches(makeSigns(levelB, 1.501), doc);
  assert.equal(created.length, 1);
  assert.equal(levelA.children[0].material, levelB.children[0].material);
  assert.equal(levelA.children[0].material.map, levelB.children[0].material.map);

  // Tiny width difference (1.501 -> 1.001 vs 1.504 -> 1.004) must NOT reuse
  addIndoorSignBatches(makeSigns(levelC, 1.504), doc);
  assert.equal(created.length, 2);
  assert.notEqual(levelA.children[0].material.map, levelC.children[0].material.map);
});
