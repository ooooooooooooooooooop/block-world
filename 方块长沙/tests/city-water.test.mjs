import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import * as THREE from 'three';
import { createCityMaterialLibrary } from '../src/city-materials.mjs';
import {
  createCityWater,
  shoreCrossingsAtZ,
  sourceBankSegments,
  WATER_WAKE_LIMIT,
  BANK_ANCHOR_COUNT,
  LOCAL_RIPPLE_LIMIT,
  XIANGJIANG_BANK_ANCHORS,
  WATER_PALETTE,
} from '../src/city-water.mjs';
import { mergeStaticMeshes, disposeTree } from '../src/world.mjs';

test('sourced bank segments keep corners and omit synthetic connecting edges',()=>{
  const lines=[[[0,0],[1,.03],[2,0],[2,2]],[[10,1],[11,1],[12,1]]];
  assert.deepEqual(sourceBankSegments(lines),[
    [[0,0],[2,0]],[[2,0],[2,2]],[[10,1],[12,1]],
  ]);
});

test('water samples at most eight boat sterns from rendered hulls through an origin shift',t=>{
  const water=createCityWater({material:new THREE.MeshLambertMaterial(),quality:'ultra'});
  const mesh=new THREE.InstancedMesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial(),36);
  t.after(()=>{water.dispose();mesh.geometry.dispose();mesh.material.dispose();mesh.dispose();});
  mesh.position.x=-3;
  for (let i=0;i<9;i++) {
    const hull=new THREE.Matrix4().makeScale(2,1,10).setPosition(i*2,0,6);
    mesh.setMatrixAt(i*4,hull);
  }
  water.syncOrigin(1024,2048,1024,2048);
  water.syncSurfaceDetails([],1024,2048,mesh,'river');
  assert.equal(water.uniforms.uWakeCount.value,WATER_WAKE_LIMIT);
  assert.deepEqual(water.uniforms.uBoatWakes.value[0].toArray(),[1021,2049,0,1]);
  assert.equal(WATER_PALETTE.day.shallow,0x49c3c9);
  assert.equal(WATER_PALETTE.day.deep,0x1d7f93);
  const shader=compileLambert(water.material).fragmentShader;
  assert.match(shader,/texture2D\(uPlanarTexture,mirrorUv\)/);
  assert.match(shader,/1\.0 - uWaterSSR \* wFresnel \* \(1\.0-planarWeight\)/);
  mesh.visible=false;
  water.syncSurfaceDetails([],1024,2048,mesh,'river');
  assert.equal(water.uniforms.uWakeCount.value,0);
});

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
  assert.equal(anchors.length, BANK_ANCHOR_COUNT);
  for (const { x, y } of anchors) {
    assert.ok(Number.isFinite(x) && Number.isFinite(y));
    assert.ok(XIANGJIANG_BANK_ANCHORS.some(([bankX, z]) => bankX === x && z === y));
  }
}

const bankUniform = new RegExp(`uniform vec2 uBankAnchors\\[${BANK_ANCHOR_COUNT}\\];`);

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
  assert.match(medShader.fragmentShader, bankUniform);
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

  // Low quality uses a short shore sample for water color and skips bank lighting.
  water.setQuality('low');
  const lowKey = water.material.customProgramCacheKey();
  assert.notEqual(lowKey, medKey);
  const sharedUniforms = {};
  compileLambert(water.material, sharedUniforms);
  const lowShader = compileLambert(water.material, sharedUniforms);
  assert.match(lowShader.fragmentShader, /uniform vec2 uBankAnchors\[8\]/);
  assert.doesNotMatch(lowShader.fragmentShader, /wBankGlow|uArchIntensity/);
  assert.doesNotMatch(lowShader.fragmentShader, /getShadowMask\(\)/);
  assert.doesNotMatch(lowShader.fragmentShader, /wDir2/);
  assertBankAnchorsIntact(lowShader.uniforms.uBankAnchors?.value);

  // medium -> low -> medium repeated compile/switch preserves the selected bank anchors
  water.setQuality('medium');
  const medAfterLow = compileLambert(water.material, sharedUniforms);
  assert.equal(water.material.customProgramCacheKey(), medKey);
  assert.match(medAfterLow.fragmentShader, bankUniform);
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
  assert.match(highShader.fragmentShader, bankUniform);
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
  const afterTris = (merged.geometry.index ? merged.geometry.index.count : merged.geometry.attributes.position.count) / 3;
  assert.equal(afterTris, beforeTris);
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

test('Xiangjiang anchors reproduce all 144 m crossings of shipped shoreline geometry', () => {
  const chunks = new URL('../data/chunks/', import.meta.url);
  const allLines = [];
  for (const file of readdirSync(chunks).filter((name) => /^-?[0-9]+_-?[0-9]+[.]json$/.test(name))) {
    const raw = readFileSync(new URL(file, chunks), 'utf8');
    if (!raw.includes('relation/8727387')) continue;
    for (const water of JSON.parse(raw).water ?? []) {
      if (water.sourceKey === 'relation/8727387') allLines.push(...water.shoreLines);
    }
  }

  const minZ = Math.min(...allLines.flatMap((line) => line.map((point) => point[1])));
  const maxZ = Math.max(...allLines.flatMap((line) => line.map((point) => point[1])));
  const expected = [];
  for (let z = Math.ceil(minZ / 144) * 144; z < maxZ; z += 144) {
    const crossings = new Set(shoreCrossingsAtZ(allLines, z).map((x) => Number(x.toFixed(4))));
    for (const x of crossings) expected.push([x, z]);
  }
  assert.deepEqual(XIANGJIANG_BANK_ANCHORS, expected);
});

test('Xiangjiang view selects and fades local anchors across all waterfront stops', () => {
  const water = createCityWater({ material: new THREE.MeshLambertMaterial() });
  const anchors = water.uniforms.uBankAnchors.value;
  const vectors = [...anchors];
  const weights = water.uniforms.uBankWeights.value;
  // View probes near the shipped bridge spans and pavilion, in world metres.
  const viewpoints = [
    [-3480, -3320, 2], // Yinpenling Bridge
    [-4280, 90, 2], // Orange Isle Bridge
    [-3620, 1240, 2], // Dufu Pavilion, east bank
    [-4470, 3100, 2], // Orange Isle southern west bank
    [-4300, 3100, 2], // Orange Isle southern east bank
    [-4860, 6420, 2], // Houzishi Bridge
  ];
  water.setTime('night');
  for (const [x, z, localBanks] of viewpoints) {
    water.syncOrigin(-4096, 0, x, z);
    assertBankAnchorsIntact(anchors);
    const distance = ([bankX, bankZ]) => Math.hypot(bankX - x, bankZ - z);
    const nearest = [...XIANGJIANG_BANK_ANCHORS].sort((a, b) => distance(a) - distance(b));
    assert.deepEqual(anchors.map((anchor) => anchor.toArray()), nearest.slice(0, BANK_ANCHOR_COUNT));
    const cutoff = Math.min(1450, distance(nearest[BANK_ANCHOR_COUNT]));
    const local = anchors.filter((anchor, index) => weights[index] > 0 &&
      Math.abs(anchor.y - Math.round(z / 144) * 144) < 1 && Math.abs(anchor.x - x) < 700);
    assert.ok(local.length >= localBanks, `expected ${localBanks} local banks near ${x},${z}`);
    assert.ok(anchors.some((anchor, index) => {
      const d = distance(anchor.toArray());
      return weights[index] > 0 && weights[index] < 1 && d < cutoff;
    }), 'the outer edge has smoothly faded anchors');
    assert.ok(anchors.every((anchor, index) => anchor === vectors[index]));
  }

  // Render-origin rebases leave world-space selections and weights unchanged.
  const previous = anchors.map((anchor) => anchor.toArray());
  const previousWeights = [...weights];
  water.syncOrigin(-5120, 6144, -4860, 6420);
  assert.deepEqual(anchors.map((anchor) => anchor.toArray()), previous);
  assert.deepEqual([...weights], previousWeights);
  water.syncOrigin(0, 0);
  assert.ok(weights.every((weight) => weight === 0));
  water.setTime('day');
  assert.equal(water.uniforms.uBankStrength.value, 0);
  water.dispose();
});

test('water weather uses legacy GLSL and cache keys except for medium and high rain',()=>{
 for(const quality of ['low','medium','high']){
  const material=new THREE.MeshLambertMaterial(),water=createCityWater({material,quality});
  const key=material.customProgramCacheKey(),baseline=compileLambert(material);
  const version=material.version;
  water.setTime('day','mist');
  assert.equal(material.version,version);
  assert.equal(water.uniforms.uRainStrength.value,0);
  assert.equal(compileLambert(material).fragmentShader,baseline.fragmentShader);
  water.setTime('day','rain');
  const shader=compileLambert(material);
  assert.equal(water.uniforms.uRainStrength.value,1);
  assert.equal(shader.vertexShader,baseline.vertexShader);
  if(quality==='low'){
   assert.equal(material.version,version);
   assert.equal(material.customProgramCacheKey(),key);
   assert.equal(shader.fragmentShader,baseline.fragmentShader);
  }else{
   assert.equal(material.version,version);
   assert.equal(material.customProgramCacheKey(),key);
   assert.ok(key.endsWith(quality==='medium'?'-r1':'-r2'));
   assert.match(shader.fragmentShader,/wSlope \+= uRainStrength/);
   assert.match(shader.fragmentShader,/fwidth\(grid\)/);
   assert.ok(shader.fragmentShader.indexOf('wSlope += uRainStrength')<shader.fragmentShader.indexOf('vec3 wN ='));
   water.syncOrigin(2048,-2048);
   assert.deepEqual(water.uniforms.uRainOrigin.value.toArray(),[0,-0]);
   for(let i=0;i<300;i++)water.advance(.1);
   assert.ok(water.uniforms.uRainTime.value>=0&&water.uniforms.uRainTime.value<1);
  }
  water.setTime('day','clear');
  assert.equal(water.uniforms.uRainStrength.value,0);
  assert.equal(material.customProgramCacheKey(),key);
  assert.equal(compileLambert(material).fragmentShader,baseline.fragmentShader);
  water.dispose();
 }
});

test('city-water 有限局部涟漪：闲置 0 绘制、共享环形几何、2048m 原点迁移与自动回收', () => {
  const parent = new THREE.Group();
  const mat = new THREE.MeshLambertMaterial({ color: 0x437f92 });
  const water = createCityWater({ material: mat, quality: 'medium', rippleParent: parent });

  // Idle state: strictly 0 draw calls, 0 PointLight
  assert.equal(water.rippleMesh.parent, parent);
  assert.equal(water.rippleMesh.visible, false);
  assert.equal(water.rippleMesh.count, 0);
  assert.equal(water.getRippleState().drawCalls, 0);
  let pointLights = 0;
  parent.traverse((n) => { if (n.isPointLight) pointLights += 1; });
  assert.equal(pointLights, 0);

  // Invalid coordinates are ignored without activating draw calls
  assert.equal(water.emitRipple({ x: NaN, z: 10 }), false);
  assert.equal(water.getRippleState().active, 0);
  assert.equal(water.getRippleState().drawCalls, 0);

  // Emit a local ripple at absolute world position and verify 2048m origin rebase invariance
  const worldX = -4120.5;
  const worldY = 29.5;
  const worldZ = 256.25;
  water.syncOrigin(0, 0);
  assert.equal(water.emitRipple({ x: worldX, y: worldY, z: worldZ, duration: 0.8, maxRadius: 1.8 }), true);
  assert.equal(water.getRippleState().active, 1);
  assert.equal(water.getRippleState().drawCalls, 1);
  assert.equal(water.rippleMesh.visible, true);

  const matrixBefore = new THREE.Matrix4();
  const posBefore = new THREE.Vector3();
  water.rippleMesh.getMatrixAt(0, matrixBefore);
  posBefore.setFromMatrixPosition(matrixBefore);
  assert.ok(Math.abs((posBefore.x + water.uniforms.uWorldOrigin.value.x) - worldX) < 1e-6);
  assert.ok(Math.abs((posBefore.z + water.uniforms.uWorldOrigin.value.y) - worldZ) < 1e-6);

  // Rebase origin by (-2048, 2048) while keeping same camera coords
  water.syncOrigin(-2048, 2048, 0, 0);
  const matrixAfter = new THREE.Matrix4();
  const posAfter = new THREE.Vector3();
  water.rippleMesh.getMatrixAt(0, matrixAfter);
  posAfter.setFromMatrixPosition(matrixAfter);
  assert.ok(Math.abs((posAfter.x + water.uniforms.uWorldOrigin.value.x) - worldX) < 1e-6);
  assert.ok(Math.abs((posAfter.z + water.uniforms.uWorldOrigin.value.y) - worldZ) < 1e-6);
  assert.ok(Math.abs(posAfter.x - (worldX - (-2048))) < 1e-6);
  assert.ok(Math.abs(posAfter.z - (worldZ - 2048)) < 1e-6);

  // Bounded capacity: emitting beyond LOCAL_RIPPLE_LIMIT caps active count and keeps 1 draw call
  for (let i = 0; i < LOCAL_RIPPLE_LIMIT + 5; i += 1) {
    water.emitRipple({ x: worldX + i, y: worldY, z: worldZ, duration: 0.5 });
  }
  assert.equal(water.getRippleState().active, LOCAL_RIPPLE_LIMIT);
  assert.equal(water.getRippleState().drawCalls, 1);

  // Advance until all ripples expire -> back to 0 draw calls
  for (let i = 0; i < 12; i += 1) water.advance(0.1);
  assert.equal(water.getRippleState().active, 0);
  assert.equal(water.getRippleState().drawCalls, 0);
  assert.equal(water.rippleMesh.visible, false);

  // Dispose detaches and ignores further emissions
  water.dispose();
  assert.equal(water.rippleMesh.parent, null);
  assert.equal(water.emitRipple({ x: worldX, y: worldY, z: worldZ }), false);
  assert.equal(water.getRippleState().drawCalls, 0);
});

test('city-water H1 反过曝门禁：收紧太阳高光瓣、压制平面高光尖峰并保留微澜碎金', () => {
  assert.ok(WATER_PALETTE.morning.glintPower >= 180 && WATER_PALETTE.morning.glintStrength <= 0.5);
  assert.ok(WATER_PALETTE.day.glintPower >= 180 && WATER_PALETTE.day.glintStrength <= 0.4);
  const water = createCityWater({ material: new THREE.MeshLambertMaterial(), quality: 'high' });
  try {
    const shader = compileLambert(water.material).fragmentShader;
    assert.match(shader, /uHaloStrength \* 0\.42/);
    assert.match(shader, /float planarLuma = dot\(planarColor/);
    assert.match(shader, /smoothstep\(0\.012, 0\.056, abs\(wAcrossError\)\)/);
    assert.match(shader, /float wGlintFresnel = mix\(/);
    assert.match(shader, /float wGlint = wGlintRaw \/ \(1\.0 \+ wGlintRaw \*/);
    assert.match(shader, /float wChop = mix\(/);
    // v0.8.5 WP-A: medium tier enhances glint/reflection clarity while high/ultra/low keep baseline 1.0/0.0
    assert.equal(water.uniforms.uQualityGlintScale.value, 1.0);
    assert.equal(water.uniforms.uQualityReflBoost.value, 0.0);
    water.setQuality('medium');
    assert.ok(water.uniforms.uQualityGlintScale.value > 1.1 && water.uniforms.uQualityGlintScale.value <= 1.3);
    assert.ok(water.uniforms.uQualityReflBoost.value > 0 && water.uniforms.uQualityReflBoost.value <= 0.16);
    water.setQuality('low');
    assert.equal(water.uniforms.uQualityGlintScale.value, 1.0);
    assert.equal(water.uniforms.uQualityReflBoost.value, 0.0);
  } finally {
    water.dispose();
  }
});
