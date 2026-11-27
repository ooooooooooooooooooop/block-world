import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { createCityMaterialLibrary } from '../src/city-materials.mjs';
import {
  createCityWater,
  shoreCrossingsAtZ,
  XIANGJIANG_BANK_ANCHORS,
  WATER_PALETTE,
} from '../src/city-water.mjs';
import { mergeStaticMeshes, disposeTree } from '../src/world.mjs';

function compileLambert(material, sharedUniforms = {}) {
  const shader = {
    uniforms: sharedUniforms,
    vertexShader: THREE.ShaderLib.lambert.vertexShader,
    fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
  };
  material.onBeforeCompile(shader);
  return shader;
}

function assertBankAnchorsIntact(anchors) {
  assert.ok(Array.isArray(anchors) && anchors.length === 8, 'uBankAnchors 必须保留 8 个真实锚点');
  for (let i = 0; i < 8; i += 1) {
    assert.ok(Math.abs(anchors[i].x - XIANGJIANG_BANK_ANCHORS[i][0]) < 1e-9);
    assert.ok(Math.abs(anchors[i].y - XIANGJIANG_BANK_ANCHORS[i][1]) < 1e-9);
  }
}

test('city-water Node契约：ShaderLib.lambert 注入、fog顺序、三档 programCacheKey 与无效入参保护', () => {
  const materials = createCityMaterialLibrary();
  const baseMat = materials.create(0x437f92);
  const water = createCityWater({ material: baseMat, quality: 'medium' });

  assert.equal(water.material, baseMat);
  assert.equal(water.material.transparent, false);
  assert.equal(water.material.depthWrite, true);

  // Medium compile check
  const medKey = water.material.customProgramCacheKey();
  const medShader = compileLambert(water.material);
  assert.match(medShader.vertexShader, /vWaterPosition = \( modelMatrix \* vec4\( transformed, 1\.0 \) \)\.xyz;/);
  assert.ok(medShader.vertexShader.indexOf('#include <project_vertex>') < medShader.vertexShader.indexOf('vWaterPosition ='));
  assert.match(medShader.fragmentShader, /#include <shadowmask_pars_fragment>/);
  assert.match(medShader.fragmentShader, /getShadowMask\(\)/);
  assert.match(medShader.fragmentShader, /uniform vec2 uBankAnchors\[8\];/);
  assert.match(medShader.fragmentShader, /wDir2/);
  assert.doesNotMatch(medShader.fragmentShader, /wDir3/);

  const waterEndIdx = medShader.fragmentShader.indexOf('outgoingLight = wColor;');
  const opaqueIdx = medShader.fragmentShader.indexOf('#include <opaque_fragment>');
  const fogIdx = medShader.fragmentShader.indexOf('#include <fog_fragment>');
  assert.ok(waterEndIdx > 0 && opaqueIdx > waterEndIdx && fogIdx > opaqueIdx, '所有水面加色必须位于 opaque_fragment 与 fog_fragment 之前');

  // Same quality does not change key or material identity
  water.material.needsUpdate = false;
  water.setQuality('medium');
  assert.equal(water.material.customProgramCacheKey(), medKey);
  assert.equal(water.material, baseMat);

  // Low quality: 1 layer, no bank anchors in GLSL, no shadow mask, but uniform data preserved
  water.setQuality('low');
  const lowKey = water.material.customProgramCacheKey();
  assert.notEqual(lowKey, medKey);
  const sharedUniforms = {};
  compileLambert(water.material, sharedUniforms);
  const lowShader = compileLambert(water.material, sharedUniforms);
  assert.doesNotMatch(lowShader.fragmentShader, /uniform vec2 uBankAnchors/);
  assert.doesNotMatch(lowShader.fragmentShader, /getShadowMask\(\)/);
  assert.doesNotMatch(lowShader.fragmentShader, /wDir2/);
  assertBankAnchorsIntact(lowShader.uniforms.uBankAnchors?.value);

  // medium -> low -> medium repeated compile/switch preserves all 8 real bank anchors
  water.setQuality('medium');
  const medAfterLow = compileLambert(water.material, sharedUniforms);
  assert.equal(water.material.customProgramCacheKey(), medKey);
  assert.match(medAfterLow.fragmentShader, /uniform vec2 uBankAnchors\[8\];/);
  assertBankAnchorsIntact(medAfterLow.uniforms.uBankAnchors?.value);
  water.setQuality('low');
  compileLambert(water.material, sharedUniforms);
  water.setQuality('medium');
  const medSecondReturn = compileLambert(water.material);
  assertBankAnchorsIntact(medSecondReturn.uniforms.uBankAnchors?.value);

  // High quality: 3 layers + quantized 0.65m sampling + bank anchors
  water.setQuality('high');
  const highKey = water.material.customProgramCacheKey();
  assert.notEqual(highKey, medKey);
  assert.notEqual(highKey, lowKey);
  const highShader = compileLambert(water.material);
  assert.match(highShader.fragmentShader, /wDir3/);
  assert.match(highShader.fragmentShader, /floor\(wPxz \/ 0\.65\) \* 0\.65 \+ 0\.325/);
  assert.match(highShader.fragmentShader, /uniform vec2 uBankAnchors\[8\];/);
  assertBankAnchorsIntact(highShader.uniforms.uBankAnchors?.value);

  // Time switching & invalid / prototype-chain mode/quality guard
  water.setTime('sunset');
  assert.equal(water.uniforms.uGlintStrength.value, WATER_PALETTE.sunset.glintStrength);
  assert.equal(water.uniforms.uGlintPower.value, WATER_PALETTE.sunset.glintPower);
  assert.equal(water.uniforms.uBankStrength.value, 0.0);

  water.setTime('night');
  assert.equal(water.uniforms.uBankStrength.value, 0.18);
  assert.equal(water.uniforms.uNight.value, 1.0);
  const nightShallowHex = water.uniforms.uWaterShallow.value.getHex();
  const nightSunDir = water.uniforms.uSunDir.value.toArray();

  for (const badKey of ['invalid-time', 'toString', 'constructor']) {
    assert.doesNotThrow(() => water.setTime(badKey));
    assert.doesNotThrow(() => water.setQuality(badKey));
  }
  assert.equal(water.uniforms.uWaterShallow.value.getHex(), nightShallowHex);
  assert.deepEqual(water.uniforms.uSunDir.value.toArray(), nightSunDir);
  assert.ok(water.uniforms.uSunDir.value.toArray().every(Number.isFinite), 'uSunDir 不得出现 NaN');
  assert.equal(water.evidence().mode, 'night');
  assert.equal(water.evidence().quality, 'high');
  assert.equal(water.material.customProgramCacheKey(), highKey);

  // Prototype-chain initial quality falls back to medium
  const protoWater = createCityWater({ material: new THREE.MeshLambertMaterial(), quality: 'toString' });
  assert.equal(protoWater.evidence().quality, 'medium');
  protoWater.dispose();

  water.dispose();
  materials.dispose();
});

test('city-water 合批一致性、2048m 原点重定位与相位 2π 连续回绕', () => {
  const mat = new THREE.MeshLambertMaterial({ color: 0x437f92 });
  mat.userData.worldShared = true;
  const water = createCityWater({ material: mat, quality: 'high' });

  // Two water tiles in one chunk group merged by mergeStaticMeshes
  const g1 = new THREE.PlaneGeometry(100, 100);
  g1.rotateX(-Math.PI / 2);
  const m1 = new THREE.Mesh(g1, water.material);
  m1.position.set(50, 29.5, 50);
  m1.receiveShadow = true;

  const g2 = new THREE.PlaneGeometry(100, 100);
  g2.rotateX(-Math.PI / 2);
  const m2 = new THREE.Mesh(g2, water.material);
  m2.position.set(150, 29.5, 50);
  m2.receiveShadow = true;

  const group = new THREE.Group();
  group.add(m1, m2);
  const beforeBox = new THREE.Box3().setFromObject(group);
  const beforeTris = (g1.index.count + g2.index.count) / 3;

  mergeStaticMeshes(group, water.material);
  assert.equal(group.children.length, 1);
  const merged = group.children[0];
  assert.equal(merged.material, water.material);
  assert.equal(merged.receiveShadow, true);
  assert.equal(merged.geometry.attributes.position.count / 3, beforeTris);
  const afterBox = new THREE.Box3().setFromObject(group);
  assert.ok(beforeBox.min.distanceTo(afterBox.min) < 1e-6);
  assert.ok(beforeBox.max.distanceTo(afterBox.max) < 1e-6);

  // Cross-chunk point continuity across 2048m rebase
  const worldPt = { x: -4120.5, z: 256.25 };
  water.syncOrigin(0, 0);
  const absBefore = [
    worldPt.x - 0 + water.uniforms.uWorldOrigin.value.x,
    worldPt.z - 0 + water.uniforms.uWorldOrigin.value.y,
  ];
  water.syncOrigin(-2048, 2048);
  const absAfter = [
    worldPt.x - (-2048) + water.uniforms.uWorldOrigin.value.x,
    worldPt.z - 2048 + water.uniforms.uWorldOrigin.value.y,
  ];
  assert.deepEqual(absBefore, absAfter);

  // Phase 2π wrap continuity for harmonic multipliers (1, -2, 3)
  water.uniforms.uPhase.value = Math.PI * 2 - 0.01;
  const phaseBefore = water.uniforms.uPhase.value;
  water.advance(0.05);
  const phaseAfter = water.uniforms.uPhase.value;
  assert.ok(phaseAfter >= 0 && phaseAfter < Math.PI * 2);
  assert.ok(phaseAfter < phaseBefore, 'phase should wrap past 2π');
  const expectedUnwrapped = phaseBefore + 0.05 * 0.65;
  for (const mult of [1, -2, 3]) {
    assert.ok(Math.abs(Math.cos(mult * phaseAfter) - Math.cos(mult * expectedUnwrapped)) < 1e-12);
  }

  // Dispose isolation: disposeTree preserves worldShared material; water.dispose() fires once
  let disposeCount = 0;
  water.material.addEventListener('dispose', () => { disposeCount += 1; });
  disposeTree(group);
  assert.equal(disposeCount, 0);
  water.dispose();
  water.dispose();
  assert.equal(disposeCount, 1);
});

test('city-water 8 个湘江岸灯锚点与真实分块 -5_0 / -4_0 岸线交点一致', () => {
  const allLines = [];
  for (const file of ['../data/chunks/-5_0.json', '../data/chunks/-4_0.json']) {
    const chunk = JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
    for (const w of chunk.water ?? []) {
      if (w.sourceKey === 'relation/8727387' && Array.isArray(w.shoreLines)) {
        allLines.push(...w.shoreLines);
      }
    }
  }
  const c128 = shoreCrossingsAtZ(allLines, 128);
  const c384 = shoreCrossingsAtZ(allLines, 384);
  assert.equal(c128.length, 4, 'z=128 应有西岸、橘子洲两岸、东岸共 4 个交点');
  assert.equal(c384.length, 4, 'z=384 应有西岸、橘子洲两岸、东岸共 4 个交点');
  assert.equal(new Set(c128.map((x) => x.toFixed(3))).size, 4);
  assert.equal(new Set(c384.map((x) => x.toFixed(3))).size, 4);

  const expected = [...c128.map((x) => [x, 128]), ...c384.map((x) => [x, 384])];
  assert.equal(XIANGJIANG_BANK_ANCHORS.length, 8);
  for (let i = 0; i < 8; i += 1) {
    assert.ok(Math.abs(XIANGJIANG_BANK_ANCHORS[i][0] - expected[i][0]) < 1e-6);
    assert.equal(XIANGJIANG_BANK_ANCHORS[i][1], expected[i][1]);
  }
});
