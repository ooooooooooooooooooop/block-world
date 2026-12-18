import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createCityMaterialLibrary } from '../src/city-materials.mjs';
import { createCanopyFoliage } from '../src/canopy-foliage.mjs';
import { roadCrossSection } from '../src/road-sections.mjs';
import { compoundSitesForEntry } from '../src/scenic-compounds.mjs';
import { fitTaipingNorthGate, memorialFacadesForEntry } from '../src/heritage-sites.mjs';
import { disposeTree } from '../src/world.mjs';
import {
  STREETSCAPE_MATERIAL_VERSION,
  DETAIL_TEXTURE_SIZE,
  PLAQUE_ATLAS_SLOT_WIDTH,
  PLAQUE_ATLAS_SLOT_HEIGHT,
  ACCENT_SURFACE,
  HISTORIC_SURFACE,
  createStreetscapeDetailData,
  createStreetscapeDetailTexture,
  resolvePlaqueLabel,
  createMemorialLabelAtlas,
  classifyHistoricItem,
  createStreetscapeMaterials,
} from '../src/streetscape-materials.mjs';
import {
  buildBenchDetailBoxes,
  createStreetscapeKit,
} from '../src/streetscape-details.mjs';

function countPointLights(root) {
  let count = 0;
  if (!root || typeof root.traverse !== 'function') return 0;
  root.traverse((obj) => {
    if (obj.isPointLight) count += 1;
  });
  return count;
}

function makeMockCanvasFactory({ missingChars = new Set(), tofuChars = null } = {}) {
  const calls = [];
  const createCanvas = () => {
    let lastDrawn = '';
    const ctx = {
      font: '',
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      textAlign: '',
      textBaseline: '',
      createLinearGradient() {
        return { addColorStop() {} };
      },
      clearRect(...args) {
        lastDrawn = '';
        calls.push(['clearRect', ...args]);
      },
      fillRect(...args) { calls.push(['fillRect', ...args]); },
      strokeRect(...args) { calls.push(['strokeRect', ...args]); },
      beginPath() { calls.push(['beginPath']); },
      moveTo(...args) { calls.push(['moveTo', ...args]); },
      lineTo(...args) { calls.push(['lineTo', ...args]); },
      closePath() { calls.push(['closePath']); },
      stroke() { calls.push(['stroke']); },
      fillText(text, ...rest) {
        lastDrawn = text;
        calls.push(['fillText', text, ...rest]);
      },
      measureText(ch) {
        if (tofuChars) return { width: 18 };
        return { width: missingChars.has(ch) ? 0 : 18 };
      },
    };
    if (tofuChars) {
      ctx.getImageData = (_x, _y, w, h) => {
        const data = new Uint8ClampedArray(w * h * 4);
        const isTofu = lastDrawn === '\uFFFD' || lastDrawn === '\u0378' || tofuChars.has(lastDrawn);
        const code = isTofu ? 0xfffd : (lastDrawn.codePointAt(0) ?? 0);
        // Paint deterministic non-empty pixels: tofu chars share identical baseline pattern
        for (let i = 0; i < Math.min(16, w * h); i++) {
          const idx = i * 4;
          data[idx] = (code + i) & 255;
          data[idx + 1] = ((code >> 4) + i) & 255;
          data[idx + 2] = 200;
          data[idx + 3] = 255;
        }
        return { data };
      };
    }
    return {
      width: 0,
      height: 0,
      getContext(kind) { return kind === '2d' ? ctx : null; },
    };
  };
  return { createCanvas, calls };
}

function makeStreetChunkEntry(key = 'wave12_a', originX = 0) {
  return {
    key,
    originX,
    originZ: 0,
    terrain: { size: 256 },
    group: new THREE.Group(),
    roads: [
      {
        id: 'rd-main',
        sourceKey: 'way/rd-main',
        name: '五一大道',
        kind: 'primary',
        width: 12,
        sourceLength: 220,
        stations: [0, 220],
        crossSection: {
          bands: [
            { role: 'carriageway', min: -6, max: 6, y: 0 },
            { role: 'sidewalk', side: 'right', min: 6, max: 9.5, y: 0.15 },
            { role: 'sidewalk', side: 'left', min: -9.5, max: -6, y: 0.15 },
          ],
        },
        points: [
          { x: originX + 16, y: 10, z: 100 },
          { x: originX + 236, y: 10, z: 100 },
        ],
      },
    ],
    buildings: [
      {
        id: 'shop-a',
        minY: 10,
        maxY: 22,
        height: 12,
        polygon: [
          [originX + 40, 140],
          [originX + 76, 140],
          [originX + 76, 166],
          [originX + 40, 166],
        ],
      },
      {
        id: 'shop-b',
        minY: 10,
        maxY: 24,
        height: 14,
        polygon: [
          [originX + 96, 140],
          [originX + 132, 140],
          [originX + 132, 166],
          [originX + 96, 166],
        ],
      },
      {
        id: 'shop-c',
        minY: 10,
        maxY: 20,
        height: 10,
        polygon: [
          [originX + 152, 140],
          [originX + 188, 140],
          [originX + 188, 166],
          [originX + 152, 166],
        ],
      },
    ],
  };
}

test('wave12 streetscape-materials: shared 128x128 RGBA detail texture is deterministic and multi-channel varied', () => {
  const dataA = createStreetscapeDetailData(DETAIL_TEXTURE_SIZE);
  const dataB = createStreetscapeDetailData(DETAIL_TEXTURE_SIZE);
  assert.equal(dataA.length, DETAIL_TEXTURE_SIZE * DETAIL_TEXTURE_SIZE * 4);
  assert.deepEqual(dataA, dataB, 'procedural detail atlas must be deterministic');

  // Verify every packed channel (R=wood, G=canvas, B=stone, A=canopy) has meaningful contrast
  for (let c = 0; c < 4; c++) {
    let min = 255;
    let max = 0;
    for (let i = c; i < dataA.length; i += 4) {
      if (dataA[i] < min) min = dataA[i];
      if (dataA[i] > max) max = dataA[i];
    }
    assert.ok(max - min >= 90, `channel ${c} must have clear micro-contrast (range=${max - min})`);
  }

  const tex = createStreetscapeDetailTexture();
  assert.equal(tex.isDataTexture, true);
  assert.equal(tex.image.width, DETAIL_TEXTURE_SIZE);
  assert.equal(tex.image.height, DETAIL_TEXTURE_SIZE);
  assert.equal(tex.wrapS, THREE.RepeatWrapping);
  assert.equal(tex.wrapT, THREE.RepeatWrapping);
  assert.equal(tex.colorSpace, THREE.NoColorSpace);
  assert.equal(tex.userData.worldShared, true);
  assert.equal(tex.userData.streetscapeMaterialVersion, STREETSCAPE_MATERIAL_VERSION);
  tex.dispose();
});

test('wave12 streetscape-materials: plaque text uses valid source names and falls back legibly without fabricating names', () => {
  // Valid existing Changsha names pass through untouched
  for (const name of ['太平街', '坡子街', '潮宗街', '都正街', '贾谊故居', '中共湘区委员会旧址']) {
    const res = resolvePlaqueLabel(name);
    assert.equal(res.text, name);
    assert.equal(res.renderable, true);
    assert.equal(res.usedFallback, false);
  }

  // Empty / invalid / control / format / private-use / unassigned / lone-surrogate names fall back cleanly
  for (const bad of [
    '',
    '   ',
    null,
    undefined,
    '\uFFFD\u0007',
    '坡\uFFFD街',
    '坡\u0007街',
    '坡\n街',
    '坡\u007f街',
    '坡\u0085街', // C1 NEL control
    '坡\u009f街', // C1 APC control
    '坡\u200b街', // Cf zero-width space
    '坡\u200d街', // Cf zero-width joiner
    '坡\u202e街', // Cf bidi override
    '坡\ufeff街', // Cf BOM
    '坡\uE000街', // Co private-use area
    '坡\uF8FF街', // Co private-use area
    '坡\u0378街', // Cn unassigned
    '坡\uFFFF街', // Cn noncharacter
    '坡\uD800街', // lone high surrogate
    '坡\uDC00街', // lone low surrogate
    '坡\uDC00\uD800街', // reversed lone surrogates
    '坡\u2028街', // line separator
  ]) {
    const res = resolvePlaqueLabel(bad);
    assert.equal(res.text, '', `expected empty text for invalid input ${JSON.stringify(bad)}`);
    assert.equal(res.renderable, false, `expected renderable=false for invalid input ${JSON.stringify(bad)}`);
    assert.equal(res.usedFallback, true, `expected usedFallback=true for invalid input ${JSON.stringify(bad)}`);
    assert.equal(res.fallbackReason, 'empty-or-invalid');
  }

  // Any unrenderable character in '坡子街' forces whole-plaque ornamental fallback (never '坡街')
  const partial = resolvePlaqueLabel('坡子街', { canRenderChar: (ch) => ch !== '子' });
  assert.equal(partial.text, '');
  assert.equal(partial.renderable, false);
  assert.equal(partial.usedFallback, true);
  assert.equal(partial.fallbackReason, 'missing-glyphs');

  const partialViaAlias = resolvePlaqueLabel('坡子街', { isCharRenderable: (ch) => ch !== '子' });
  assert.equal(partialViaAlias.text, '');
  assert.equal(partialViaAlias.renderable, false);
  assert.equal(partialViaAlias.usedFallback, true);
  assert.equal(partialViaAlias.fallbackReason, 'missing-glyphs');

  // All glyphs missing falls back to readable ornamental emblem
  const allMissing = resolvePlaqueLabel('坡子街', { canRenderChar: () => false });
  assert.equal(allMissing.text, '');
  assert.equal(allMissing.renderable, false);
  assert.equal(allMissing.usedFallback, true);
  assert.equal(allMissing.fallbackReason, 'missing-glyphs');

  // Canvas2D without getImageData pixel probe AND without explicit isCharRenderable must conservatively
  // fall back whole plaques to ornamental emblems rather than trusting positive measureText widths
  const noProbeMock = makeMockCanvasFactory();
  const conservativeAtlas = createMemorialLabelAtlas(['太平街', '坡子街', '都正街'], {
    createCanvas: noProbeMock.createCanvas,
  });
  assert.equal(conservativeAtlas.mode, 'canvas');
  assert.equal(conservativeAtlas.count, 3);
  assert.equal(conservativeAtlas.fallbackCount, 3);
  for (const entry of conservativeAtlas.entries) {
    assert.equal(entry.renderable, false);
    assert.equal(entry.text, '');
    assert.equal(entry.usedFallback, true);
    assert.equal(entry.fallbackReason, 'missing-glyphs');
  }
  const conservativeDrawn = noProbeMock.calls.filter((c) => c[0] === 'fillText');
  assert.equal(conservativeDrawn.length, 0, 'Canvas2D without pixel probe or explicit callback must draw ornamental plaques without text');
  conservativeAtlas.texture.dispose();

  // Canvas2D with explicit isCharRenderable callback (even without getImageData): valid names kept intact,
  // missing char forces whole-plaque ornamental fallback
  const mock = makeMockCanvasFactory({ missingChars: new Set(['子']) });
  const canvasAtlas = createMemorialLabelAtlas(['太平街', '坡子街', '都正街', ''], {
    createCanvas: mock.createCanvas,
    isCharRenderable: (ch) => ch !== '子',
  });
  assert.equal(canvasAtlas.mode, 'canvas');
  assert.equal(canvasAtlas.count, 4);
  assert.equal(canvasAtlas.fallbackCount, 2); // '坡子街' missing '子' -> full ornamental fallback, '' empty
  assert.equal(canvasAtlas.entries[0].renderable, true);
  assert.equal(canvasAtlas.entries[0].text, '太平街');
  assert.equal(canvasAtlas.entries[1].renderable, false);
  assert.equal(canvasAtlas.entries[1].text, '');
  assert.equal(canvasAtlas.entries[2].renderable, true);
  assert.equal(canvasAtlas.entries[2].text, '都正街');
  assert.equal(canvasAtlas.texture.isCanvasTexture, true);
  assert.equal(canvasAtlas.texture.image.width, PLAQUE_ATLAS_SLOT_WIDTH);
  assert.equal(canvasAtlas.texture.image.height, PLAQUE_ATLAS_SLOT_HEIGHT * 4);
  assert.equal(canvasAtlas.texture.colorSpace, THREE.SRGBColorSpace);
  const drawnTexts = mock.calls.filter((c) => c[0] === 'fillText').map((c) => c[1]);
  assert.ok(drawnTexts.includes('太平街'), 'valid complete label 太平街 should be drawn intact');
  assert.ok(drawnTexts.includes('都正街'), 'valid complete label 都正街 should be drawn intact');
  assert.equal(drawnTexts.some((t) => t.includes('坡')), false, 'label with missing char must not draw partial text like 坡街');
  canvasAtlas.texture.dispose();

  // Canvas2D tofu pixel baseline detection: non-zero measureText width but identical pixels to tofu/U+FFFD
  const tofuMock = makeMockCanvasFactory({ tofuChars: new Set(['子']) });
  const tofuAtlas = createMemorialLabelAtlas(['太平街', '坡子街', '都正街'], { createCanvas: tofuMock.createCanvas });
  assert.equal(tofuAtlas.mode, 'canvas');
  assert.equal(tofuAtlas.fallbackCount, 1);
  assert.equal(tofuAtlas.entries[0].renderable, true);
  assert.equal(tofuAtlas.entries[0].text, '太平街');
  assert.equal(tofuAtlas.entries[1].renderable, false);
  assert.equal(tofuAtlas.entries[1].text, '');
  assert.equal(tofuAtlas.entries[1].usedFallback, true);
  assert.equal(tofuAtlas.entries[2].renderable, true);
  assert.equal(tofuAtlas.entries[2].text, '都正街');
  const tofuDrawn = tofuMock.calls
    .filter((c) => c[0] === 'fillText' && c[2] > 20) // atlas slot draws at x > 20 (probe draws at x = 18)
    .map((c) => c[1]);
  assert.ok(tofuDrawn.includes('太平街'), 'valid label 太平街 must still render intact when pixel probe is enabled');
  assert.ok(tofuDrawn.includes('都正街'), 'valid label 都正街 must still render intact when pixel probe is enabled');
  assert.equal(tofuDrawn.some((t) => t.includes('坡')), false, 'tofu char must trigger whole-plaque ornamental fallback');
  tofuAtlas.texture.dispose();

  // Canvas2D with working pixel probe and all valid glyphs preserves all standard Changsha place names
  const validProbeMock = makeMockCanvasFactory({ tofuChars: new Set() });
  const validProbeAtlas = createMemorialLabelAtlas(['太平街', '坡子街', '都正街'], {
    createCanvas: validProbeMock.createCanvas,
  });
  assert.equal(validProbeAtlas.mode, 'canvas');
  assert.equal(validProbeAtlas.fallbackCount, 0);
  assert.deepEqual(validProbeAtlas.entries.map((e) => e.text), ['太平街', '坡子街', '都正街']);
  assert.deepEqual(validProbeAtlas.entries.map((e) => e.renderable), [true, true, true]);
  validProbeAtlas.texture.dispose();

  // Headless / no-canvas DataTexture fallback path is deterministic and non-blank
  const fbA = createMemorialLabelAtlas(['坡子街', '潮宗街', ''], { createCanvas: () => null });
  const fbB = createMemorialLabelAtlas(['坡子街', '潮宗街', ''], { createCanvas: () => null });
  assert.equal(fbA.mode, 'data-texture-fallback');
  assert.equal(fbA.texture.isDataTexture, true);
  assert.equal(fbA.texture.colorSpace, THREE.SRGBColorSpace);
  assert.ok(fbA.texture.image.width >= 128 && fbA.texture.image.height >= 96, 'fallback atlas must be multi-slot structured texture');
  assert.deepEqual(fbA.texture.image.data, fbB.texture.image.data, 'fallback atlas must be deterministic');
  let nonZeroChannels = 0;
  for (let i = 0; i < fbA.texture.image.data.length; i += 4) {
    if (fbA.texture.image.data[i] > 180) nonZeroChannels++;
  }
  assert.ok(nonZeroChannels > 200, 'fallback plaque DataTexture must contain visible gilded frame & strokes');
  fbA.texture.dispose();
  fbB.texture.dispose();
});

test('wave12 streetscape-materials: historic item classification & shader hook compilation', () => {
  assert.equal(classifyHistoricItem({ label: 2, glow: 0, color: 0x2c1d18, x: 1, y: 5, z: 2 }).kind, HISTORIC_SURFACE.PLAQUE);
  assert.equal(classifyHistoricItem({ label: 0, glow: 1, color: 0xde4e2b, x: 1, y: 4, z: 2 }).kind, HISTORIC_SURFACE.LANTERN);
  assert.equal(classifyHistoricItem({ label: 0, glow: 0, color: 0xc9a354, x: 1, y: 4, z: 2 }).kind, HISTORIC_SURFACE.GOLD);
  assert.equal(classifyHistoricItem({ label: 0, glow: 0, color: 0xb8b4ac, x: 1, y: 1, z: 2 }).kind, HISTORIC_SURFACE.STONE);
  assert.equal(classifyHistoricItem({ label: 0, glow: 0, color: 0x2f3437, x: 1, y: 5, z: 2 }).kind, HISTORIC_SURFACE.TILE);
  assert.equal(classifyHistoricItem({ label: 0, glow: 0, color: 0x6d3025, x: 1, y: 2, z: 2 }).kind, HISTORIC_SURFACE.WOOD);

  // Verify shader hooks compile cleanly on both MeshStandardMaterial and MeshLambertMaterial
  const sm = createStreetscapeMaterials({ memorialLabels: ['坡子街', '潮宗街'], createCanvas: () => null });
  const stubShader = () => ({
    uniforms: {},
    vertexShader: '#include <common>\n#include <begin_vertex>\n#include <project_vertex>',
    fragmentShader: '#include <common>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <metalnessmap_fragment>\nvec3 totalEmissiveRadiance = emissive;',
  });

  const histMat = sm.applyHistoricMaterial(new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0xe94c27 }));
  const sHist = stubShader();
  histMat.onBeforeCompile(sHist);
  assert.ok(sHist.uniforms.uStreetDetailTex?.value === sm.detailTexture);
  assert.ok(sHist.uniforms.memorialLabelMap?.value === sm.labelAtlas.texture);
  assert.ok(sHist.vertexShader.includes('attribute vec2 historicSurface;'));
  assert.ok(sHist.fragmentShader.includes('memorialLabelMap'));

  const eaveMat = sm.applyGateEaveMaterial(new THREE.MeshLambertMaterial({ color: 0x3d4545 }));
  const sEave = stubShader();
  eaveMat.onBeforeCompile(sEave);
  assert.ok(sEave.uniforms.uStreetDetailTex?.value === sm.detailTexture);
  assert.ok(sEave.fragmentShader.includes('tileCoord'));

  const leafMat = sm.applyCanopyMaterial(new THREE.MeshLambertMaterial({ color: 0xffffff }));
  const canopyFoliage = createCanopyFoliage({ canopyShadeContrast: 0.55 });
  canopyFoliage.apply(leafMat);
  const sLeaf = stubShader();
  leafMat.onBeforeCompile(sLeaf);
  assert.ok(sLeaf.uniforms.uStreetDetailTex?.value === sm.detailTexture);
  assert.ok(sLeaf.fragmentShader.includes('foliageMottle'));
  assert.ok(sLeaf.fragmentShader.includes('uCrownShadeContrast'), 'must compose cleanly with canopyFoliage');

  const accentPbr = sm.applyAccentMaterial(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.56, metalness: 0.22 }), {
    signalAspect: { value: new THREE.Vector2(3, 4) },
    accentGlow: { value: 0 },
  });
  const sAcc = stubShader();
  accentPbr.onBeforeCompile(sAcc);
  assert.ok(sAcc.uniforms.uStreetDetailTex?.value === sm.detailTexture);
  assert.ok(sAcc.vertexShader.includes('attribute vec2 accentSurface;'));
  assert.ok(sAcc.fragmentShader.includes('roughnessFactor = 0.82'));
  assert.ok(sAcc.fragmentShader.includes('metalnessFactor = 0.02'));

  canopyFoliage.dispose();
  histMat.dispose();
  eaveMat.dispose();
  leafMat.dispose();
  accentPbr.dispose();
  sm.dispose();
  sm.dispose();
  assert.equal(sm.evidence().disposed, true);
});

test('wave12 streetscape-details: bench, awning, canopy & historic close-up attributes, resource reuse & disposal', () => {
  // Bench descriptor null/NaN defense & determinism
  assert.deepEqual(buildBenchDetailBoxes(null), []);
  assert.deepEqual(buildBenchDetailBoxes({ x: NaN, y: 10, z: 20 }), []);
  const benchA = buildBenchDetailBoxes({ x: 50, y: 10, z: 60, tx: 1, tz: 0, nx: 0, nz: 1, side: 1, ry: Math.PI / 2 }, 0, 0);
  const benchB = buildBenchDetailBoxes({ x: 50, y: 10, z: 60, tx: 1, tz: 0, nx: 0, nz: 1, side: 1, ry: Math.PI / 2 }, 0, 0);
  assert.deepEqual(benchA, benchB, 'bench detail boxes must be deterministic');
  assert.equal(benchA.length, 4, 'bench should emit seat, backrest, and 2 cast-iron end frames');
  assert.equal(benchA.filter((b) => b.surfaceKind === ACCENT_SURFACE.BENCH_WOOD).length, 2);
  assert.equal(benchA.filter((b) => b.surfaceKind === ACCENT_SURFACE.CAST_IRON).length, 2);

  // Multi-chunk build verifies resource sharing, surface attributes, 0 transparent stack, 0 PointLight
  const materials = createCityMaterialLibrary();
  const kit = createStreetscapeKit({
    surfaces: { texture: () => null },
    createMaterial: materials.create,
    createCanvas: () => null,
  });

  const entryA = makeStreetChunkEntry('w12_a', 0);
  const entryB = makeStreetChunkEntry('w12_b', 256);

  // Also test real historic chunk -4_0 (Taiping + Pozi gates + memorials)
  const rawHistoric = JSON.parse(readFileSync(new URL('../data/chunks/-4_0.json', import.meta.url), 'utf8'));
  const poziRoad = rawHistoric.roads.find((r) => r.id === '184960645');
  const histEntry = {
    key: '-4_0',
    originX: -4 * 1024,
    originZ: 0,
    terrain: { size: 1024 },
    group: new THREE.Group(),
    roads: [{ ...poziRoad, kind: 'footway', crossSection: roadCrossSection(poziRoad), points: poziRoad.points.map(([x, y, z]) => ({ x, y, z })) }],
  };
  histEntry.heritageSites = compoundSitesForEntry(histEntry);
  const taipingGate = fitTaipingNorthGate(histEntry, () => 53.5);
  const memorials = memorialFacadesForEntry(histEntry, rawHistoric.buildings, () => 53.5);

  try {
    const detA = kit.buildChunkDetails(entryA, { heightAt: () => 10, buildingsAt: () => false, waterAt: () => false });
    const detB = kit.buildChunkDetails(entryB, { heightAt: () => 10, buildingsAt: () => false, waterAt: () => false });
    const detH = kit.buildChunkDetails(histEntry, { heightAt: () => 53.5, taipingGate, memorials });

    assert.ok(detA.counts.drawCalls <= 7, `chunk A drawCalls must stay <= 7, got ${detA.counts.drawCalls}`);
    assert.ok(detB.counts.drawCalls <= 7, `chunk B drawCalls must stay <= 7, got ${detB.counts.drawCalls}`);
    assert.equal(detH.historic.drawCalls, 2, 'historic chunk must keep exactly 2 draw calls (details + eave)');

    // Shared material reuse across chunks
    const accentA = detA.group.getObjectByName('streetscape-accent');
    const accentB = detB.group.getObjectByName('streetscape-accent');
    const canopyA = detA.group.getObjectByName('streetscape-canopy');
    const canopyB = detB.group.getObjectByName('streetscape-canopy');
    assert.ok(accentA && accentB && canopyA && canopyB);
    assert.equal(accentA.material, accentB.material, 'streetscape-accent material must be shared across chunks');
    assert.equal(canopyA.material, canopyB.material, 'streetscape-canopy material must be shared across chunks');
    assert.equal(accentA.material.userData.worldShared, true);
    assert.equal(canopyA.material.userData.worldShared, true);
    assert.equal(accentA.material.transparent, false, 'must not use transparent plane stacking');
    assert.equal(canopyA.material.transparent, false, 'must not use transparent plane stacking');

    // Accent surface partition attribute carries bench wood, awning canvas, and cast-iron ribs/frames
    const surfA = accentA.geometry.getAttribute('accentSurface');
    assert.ok(surfA && surfA.itemSize === 2, 'streetscape-accent must carry vec2 accentSurface attribute');
    const seenAccentKinds = new Set();
    for (let i = 0; i < accentA.count; i++) seenAccentKinds.add(Math.round(surfA.getX(i)));
    assert.ok(seenAccentKinds.has(ACCENT_SURFACE.BENCH_WOOD), 'accentSurface must tag wooden street benches');
    assert.ok(seenAccentKinds.has(ACCENT_SURFACE.AWNING_CANVAS), 'accentSurface must tag storefront awnings');
    assert.ok(seenAccentKinds.has(ACCENT_SURFACE.CAST_IRON), 'accentSurface must tag cast-iron ribs/grates/frames');

    // Deterministic rebuild check for both accentSurface and historicSurface
    const entryA2 = makeStreetChunkEntry('w12_a', 0);
    const detA2 = kit.buildChunkDetails(entryA2, { heightAt: () => 10, buildingsAt: () => false, waterAt: () => false });
    const accentA2 = detA2.group.getObjectByName('streetscape-accent');
    assert.deepEqual(accentA2.geometry.getAttribute('accentSurface').array, surfA.array, 'accentSurface must be deterministic across builds');
    disposeTree(detA2.group);

    // Historic surface partition attribute carries wood, stone, gold, lantern, plaque, and tile
    const histMesh = detH.historic.mesh;
    const histSurf = histMesh.geometry.getAttribute('historicSurface');
    assert.ok(histSurf && histSurf.itemSize === 2, 'historic-street-details must carry vec2 historicSurface attribute');
    const seenHistKinds = new Set();
    for (let i = 0; i < histMesh.count; i++) seenHistKinds.add(Math.round(histSurf.getX(i)));
    for (const kind of [HISTORIC_SURFACE.WOOD, HISTORIC_SURFACE.STONE, HISTORIC_SURFACE.GOLD, HISTORIC_SURFACE.LANTERN, HISTORIC_SURFACE.PLAQUE, HISTORIC_SURFACE.TILE]) {
      assert.ok(seenHistKinds.has(kind), `historicSurface should include partition kind ${kind}`);
    }
    assert.equal(histMesh.material.transparent, false);
    assert.equal(detH.historic.eaveMesh.material.transparent, false);
    assert.equal(detH.historic.eaveMesh.material.userData.streetscapeEnhanced, 'gate-eave');

    // Telemetry & hard redlines: 0 PointLight, 2 shared textures
    const ev = kit.evidence();
    assert.equal(ev.pointLightCount, 0);
    assert.equal(ev.materials.sharedTextureCount, 2);
    assert.equal(ev.materials.detailTextureSize, DETAIL_TEXTURE_SIZE);
    assert.equal(countPointLights(detA.group) + countPointLights(detB.group) + countPointLights(detH.group), 0);

    // Chunk eviction preserves shared materials; kit.dispose releases them once & idempotently
    let accentMatDisposed = 0;
    let leafMatDisposed = 0;
    let histMatDisposed = 0;
    accentA.material.addEventListener('dispose', () => accentMatDisposed++);
    canopyA.material.addEventListener('dispose', () => leafMatDisposed++);
    histMesh.material.addEventListener('dispose', () => histMatDisposed++);

    disposeTree(detA.group);
    disposeTree(detB.group);
    disposeTree(detH.group);
    assert.equal(accentMatDisposed, 0, 'chunk eviction must preserve shared accent material');
    assert.equal(leafMatDisposed, 0, 'chunk eviction must preserve shared canopy material');
    assert.equal(histMatDisposed, 0, 'chunk eviction must preserve shared historic material');

    kit.dispose();
    kit.dispose();
    assert.equal(accentMatDisposed, 1, 'kit.dispose must dispose accent material exactly once');
    assert.equal(leafMatDisposed, 1, 'kit.dispose must dispose canopy material exactly once');
    assert.equal(histMatDisposed, 1, 'kit.dispose must dispose historic material exactly once');
    assert.equal(kit.evidence().materials.disposed, true);
  } finally {
    kit.dispose();
    materials.dispose();
  }

  // Static redline check: 0 PointLight & 0 requestAnimationFrame in both modules
  for (const rel of ['../src/streetscape-materials.mjs', '../src/streetscape-details.mjs']) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.equal(/\bPointLight\b/.test(src), false, `${rel} must contain 0 PointLight`);
    assert.equal(/\brequestAnimationFrame\b/.test(src), false, `${rel} must contain 0 requestAnimationFrame`);
  }
});
