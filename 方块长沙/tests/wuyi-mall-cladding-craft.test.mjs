import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import * as wuyiModule from '../src/wuyi.mjs';
import { createWuyiKit } from '../src/wuyi.mjs';
import { createBuildingGeometry } from '../src/building-facade.mjs';
import { createCityMaterial } from '../src/city-materials.mjs';
import { resolveWuyiHeight } from '../src/wuyi-heights.mjs';

const wuyiSource = readFileSync(new URL('../src/wuyi.mjs', import.meta.url), 'utf8');
const chunk30 = JSON.parse(readFileSync(new URL('../data/chunks/-3_0.json', import.meta.url), 'utf8'));

function withRecordingCanvas(run) {
  const previous = globalThis.document;
  const canvases = [];
  const doc = {
    documentElement: {},
    defaultView: { getComputedStyle: () => ({ getPropertyValue: () => '"City Sans", sans-serif' }) },
  };
  doc.createElement = () => {
    const fills = [];
    const strokes = [];
    const gradients = [];
    const canvas = { width: 0, height: 0, ownerDocument: doc, fills, strokes, gradients };
    const ctxState = {
      canvas,
      fillStyle: '#000',
      strokeStyle: '#000',
      lineWidth: 1,
      font: '',
      textAlign: 'left',
      textBaseline: 'alphabetic',
      measureText: text => ({ width: String(text).length * 20 }),
      createLinearGradient: (x0, y0, x1, y1) => {
        const stops = [];
        const grad = {
          x0, y0, x1, y1, stops,
          addColorStop: (offset, color) => stops.push([offset, color]),
        };
        gradients.push(grad);
        return grad;
      },
      fillRect: () => fills.push(ctxState.fillStyle),
      fill: () => fills.push(ctxState.fillStyle),
      stroke: () => strokes.push(ctxState.strokeStyle),
    };
    const context = new Proxy(ctxState, {
      get: (o, k) => (k in o ? o[k] : () => {}),
      set: (o, k, v) => {
        o[k] = v;
        return true;
      },
    });
    canvas.getContext = () => context;
    canvases.push(canvas);
    return canvas;
  };
  globalThis.document = doc;
  try {
    return run(canvases);
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
}

function withNoDocument(run) {
  const previous = globalThis.document;
  delete globalThis.document;
  try {
    return run();
  } finally {
    if (previous !== undefined) globalThis.document = previous;
  }
}

function buildWuyiGroup(kit, buildingId) {
  const building = chunk30.buildings.find(b => String(b.id) === String(buildingId));
  assert.ok(building, `expected building ${buildingId} in chunk -3_0.json`);
  const entry = {
    key: '-3_0',
    originX: -3072,
    originZ: 0,
    group: new THREE.Group(),
    buildings: [],
    furniture: [],
    buildingBases: new Map([[String(buildingId), 62.5]]),
  };
  const adopted = resolveWuyiHeight(building);
  const built = createBuildingGeometry(building, entry, adopted);
  assert.ok(built.geometry, `expected geometry for ${buildingId}`);
  const group = kit.detailBuilding(building, built.geometry, 62.5, entry, {
    sampleGround: () => 62.5,
  });
  assert.ok(group, `expected detailed group for ${buildingId}`);
  return group;
}

function collectMaterials(root) {
  const materials = new Set();
  root.traverse(obj => {
    if (!obj.isMesh || !obj.material) return;
    for (const m of Array.isArray(obj.material) ? obj.material : [obj.material]) {
      if (m) materials.add(m);
    }
  });
  return [...materials];
}

test('wuyi.mjs preserves all existing exports and adds zero PointLight / rAF', () => {
  const expectedExports = [
    'isWuyiInteriorLoaded',
    'loadWuyiInteriorData',
    'inWuyi',
    'wuyiStart',
    'wuyiGround',
    'smoothHeiwadoArcNormals',
    'clipTilePolygon',
    'createWuyiKit',
  ];
  for (const name of expectedExports) {
    assert.ok(name in wuyiModule, `missing export ${name}`);
  }
  assert.doesNotMatch(wuyiSource, /\bnew\s+THREE\.PointLight\b/, 'wuyi.mjs must add zero PointLights');
  assert.doesNotMatch(wuyiSource, /\brequestAnimationFrame\b/, 'wuyi.mjs must add zero requestAnimationFrame loops');
});

test('createWuyiKit safely falls back in headless Node without document', () => {
  withNoDocument(() => {
    const createdMaterials = [];
    const kit = createWuyiKit({
      createMaterial: (color, extra) => {
        const m = createCityMaterial(color, extra);
        createdMaterials.push(m);
        return m;
      },
    });
    try {
      assert.equal(kit.environmentEvidence().pointLights, 0);
      const headlessTextures = [
        ...new Set(
          createdMaterials
            .map(m => m.map)
            .filter(t => t?.userData?.headlessFallback === true),
        ),
      ];
      assert.ok(headlessTextures.length >= 4, `expected >= 4 headless fallback cladding textures, got ${headlessTextures.length}`);
      for (const tex of headlessTextures) {
        assert.equal(tex.colorSpace, THREE.SRGBColorSpace);
        assert.equal(tex.magFilter, THREE.LinearFilter);
        assert.equal(tex.minFilter, THREE.LinearMipmapLinearFilter);
        assert.equal(tex.generateMipmaps, true);
        assert.ok(tex.anisotropy >= 8, `expected anisotropy >= 8, got ${tex.anisotropy}`);
        assert.equal(tex.wrapS, THREE.RepeatWrapping);
        assert.equal(tex.wrapT, THREE.RepeatWrapping);
      }
      const hiResCount = headlessTextures.filter(t => t.userData.resolution === 512).length;
      assert.ok(hiResCount >= 4, `expected >= 4 512px cladding fallback textures, got ${hiResCount}`);
    } finally {
      kit.dispose();
    }
  });
});

test('mall cladding textures render at 512px with crisp Linear/Mipmap filtering, warm stone/glass PBR and zero dead gray', () => {
  withRecordingCanvas(canvases => {
    const kit = createWuyiKit();
    try {
      assert.equal(kit.environmentEvidence().pointLights, 0);
      const ifsGroup = buildWuyiGroup(kit, '527545435');
      const heiwadoGroup = buildWuyiGroup(kit, '52072595');

      // Zero PointLight in built landmark groups
      for (const grp of [ifsGroup, heiwadoGroup]) {
        let pointLightCount = 0;
        grp.traverse(o => {
          if (o.isPointLight) pointLightCount++;
        });
        assert.equal(pointLightCount, 0);
      }

      // IFS podium preserves facade bands & physical relief metadata
      assert.ok(ifsGroup.userData.facadeBands, 'expected IFS facadeBands metadata');
      assert.ok(Array.isArray(ifsGroup.userData.facadeBands.relief), 'expected IFS relief array');

      // Inspect cladding materials on IFS podium and Heiwado
      const ifsMaterials = collectMaterials(ifsGroup);
      const heiwadoMaterials = collectMaterials(heiwadoGroup);
      const allCladdingMats = [...new Set([...ifsMaterials, ...heiwadoMaterials])];

      const canvasCladdingTextures = allCladdingMats
        .map(m => m.map)
        .filter(t => t?.isCanvasTexture && t.userData?.resolution === 512);
      assert.ok(canvasCladdingTextures.length >= 3, 'expected 512px canvas textures for podiumStone, podiumGlass, heiwadoWhite/white');

      for (const tex of canvasCladdingTextures) {
        assert.equal(tex.image.width, 512);
        assert.equal(tex.image.height, 512);
        assert.equal(tex.colorSpace, THREE.SRGBColorSpace);
        assert.equal(tex.magFilter, THREE.LinearFilter, 'cladding must not use NearestFilter');
        assert.equal(tex.minFilter, THREE.LinearMipmapLinearFilter);
        assert.equal(tex.generateMipmaps, true);
        assert.ok(tex.anisotropy >= 8, `expected anisotropy >= 8, got ${tex.anisotropy}`);
        assert.equal(tex.wrapS, THREE.RepeatWrapping);
        assert.equal(tex.wrapT, THREE.RepeatWrapping);
      }

      // Verify dead gray 0x3c4244 and #d7d6d0 are eliminated
      for (const mat of allCladdingMats) {
        if (mat.color) {
          assert.notEqual(mat.color.getHex(), 0x3c4244, 'dead gray facadeMetal 0x3c4244 should be upgraded');
        }
      }
      const stoneAndGlassCanvases = canvases.filter(c => c.width === 512 && c.height === 512);
      assert.ok(stoneAndGlassCanvases.length >= 4, 'expected 512x512 procedural cladding canvases');
      for (const c of stoneAndGlassCanvases) {
        assert.ok(!c.fills.includes('#d7d6d0'), 'dead gray #d7d6d0 must not be used in cladding textures');
      }

      // Verify upgraded cladding materials use restrained PBR parameters (MeshStandardMaterial)
      const standardCladding = allCladdingMats.filter(
        m => m.isMeshStandardMaterial && m.map?.userData?.resolution === 512,
      );
      assert.ok(standardCladding.length >= 3, 'expected standard PBR cladding materials for stone/glass/ceramic');
      for (const mat of standardCladding) {
        assert.ok(mat.roughness > 0.1 && mat.roughness < 0.9, `unexpected roughness ${mat.roughness}`);
        assert.ok(mat.metalness >= 0 && mat.metalness <= 0.7, `unexpected metalness ${mat.metalness}`);
      }

      ifsGroup.traverse(o => o.geometry?.dispose?.());
      heiwadoGroup.traverse(o => o.geometry?.dispose?.());
    } finally {
      kit.dispose();
    }
  });
});
