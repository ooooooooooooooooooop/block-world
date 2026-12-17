import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import {
  MAX_SRGB_SATURATION,
  SHRUB_PALETTE,
  GRASS_PALETTE,
  SCREE_PALETTE,
  computeSrgbSaturation,
  createHillsideFoliageDetailLayer,
} from '../src/hillside-foliage-detail.mjs';

function makeHillsideTerrain() {
  // Smooth Yuelu-like slope: gentle lower bench (x < 0), steeper hillside (x >= 0) with gentle undulations.
  return (x, z) => {
    const ridge = x > 0 ? 0.38 * x : 0.06 * x;
    const undulation = Math.sin(x * 0.14) * 0.45 + Math.cos(z * 0.17) * 0.35;
    return 12 + ridge + undulation;
  };
}

function makeSampleSceneInputs() {
  const treePositions = [
    { x: -12, z: -6, crownRadius: 3.2 },
    { x: -4, z: 5, crownRadius: 2.8 },
    { x: 3, z: -4, crownRadius: 3.0 },
    { x: 10, z: 7, crownRadius: 3.4 },
    { x: 18, z: -2, crownRadius: 2.6 },
    { x: -9, z: 11, crownRadius: 2.9 },
  ];
  const slopeZones = [
    // Gentle forest edge
    { x: -10, z: 2, radius: 10, density: 1.0 },
    // Steeper Yuelu hillside
    { minX: 4, maxX: 26, minZ: -12, maxZ: 12, density: 1.0 },
    // Mountain trail edge polyline
    { points: [[-6, -10], [4, -2], [14, 6], [24, 10]], width: 2.4, trailEdge: true },
  ];
  return { treePositions, slopeZones, sampleGroundY: makeHillsideTerrain() };
}

test('generates grounded voxel shrubs, grass tufts, and slope-driven scree rocks', () => {
  const { treePositions, slopeZones, sampleGroundY } = makeSampleSceneInputs();
  const layer = createHillsideFoliageDetailLayer({
    treePositions,
    slopeZones,
    sampleGroundY,
    qualityTier: 'high',
    seed: 'yuelu-test-seed',
  });

  try {
    assert.ok(layer.stats.shrubClusters > 0, 'should generate understory shrub clusters');
    assert.ok(layer.stats.shrubBlocks >= layer.stats.shrubClusters * 2, 'each shrub cluster has 2..4 voxel blocks');
    assert.ok(layer.stats.shrubBlocks <= layer.stats.shrubClusters * 4, 'each shrub cluster has at most 4 voxel blocks');
    assert.ok(layer.stats.grassBlocks > 0, 'should generate hillside grass tufts');
    assert.ok(layer.stats.screeBlocks > 0, 'should generate scree & retaining rocks on steeper slopes and trail edges');

    // Verify grounding for every single instance across all active InstancedMeshes
    const matrix = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();

    for (const mesh of Object.values(layer.meshes)) {
      assert.ok(mesh instanceof THREE.InstancedMesh);
      assert.equal(mesh.material.vertexColors, true, 'material must enable AO vertexColors');

      // Check top-bright, bottom-dark AO baked into geometry vertex colors
      const colorAttr = mesh.geometry.getAttribute('color');
      const normAttr = mesh.geometry.getAttribute('normal');
      assert.ok(colorAttr, 'geometry must have baked AO vertex colors');
      let topSum = 0, topCount = 0, bottomSum = 0, bottomCount = 0;
      for (let v = 0; v < normAttr.count; v++) {
        const ny = normAttr.getY(v);
        if (ny > 0.5) { topSum += colorAttr.getX(v); topCount++; }
        if (ny < -0.5) { bottomSum += colorAttr.getX(v); bottomCount++; }
      }
      assert.ok(topCount > 0 && bottomCount > 0);
      assert.ok(topSum / topCount > bottomSum / bottomCount, 'top faces must be brighter than bottom faces (AO)');

      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix);
        matrix.decompose(pos, quat, scale);
        const groundY = sampleGroundY(pos.x, pos.z);
        const minY = pos.y - scale.y * 0.5;
        const maxY = pos.y + scale.y * 0.5;
        assert.ok(minY <= groundY + 0.02, `${mesh.name}[${i}] must be grounded (minY=${minY} <= groundY=${groundY})`);
        assert.ok(maxY > groundY + 0.05, `${mesh.name}[${i}] must rise above ground (maxY=${maxY} > groundY=${groundY})`);
      }
    }
  } finally {
    layer.dispose();
  }
});

test('enforces sRGB saturation ceiling <= 0.48 with zero neon green across palettes and all instances', () => {
  for (const hex of [...SHRUB_PALETTE, ...GRASS_PALETTE, ...SCREE_PALETTE]) {
    const sat = computeSrgbSaturation(hex);
    assert.ok(
      sat <= MAX_SRGB_SATURATION,
      `palette color #${hex.toString(16).padStart(6, '0')} saturation ${sat.toFixed(4)} exceeds ${MAX_SRGB_SATURATION}`,
    );
  }

  const layer = createHillsideFoliageDetailLayer({
    ...makeSampleSceneInputs(),
    qualityTier: 'ultra',
    seed: 987654,
  });

  try {
    assert.ok(layer.stats.maxSrgbSaturation <= MAX_SRGB_SATURATION);
    const tmpColor = new THREE.Color();
    const rgb = { r: 0, g: 0, b: 0 };

    for (const mesh of Object.values(layer.meshes)) {
      if (!mesh) continue;
      for (let i = 0; i < mesh.count; i++) {
        mesh.getColorAt(i, tmpColor);
        const sat = computeSrgbSaturation(tmpColor);
        assert.ok(
          sat <= MAX_SRGB_SATURATION,
          `${mesh.name}[${i}] sRGB saturation ${sat.toFixed(4)} exceeds ${MAX_SRGB_SATURATION}`,
        );
        tmpColor.getRGB(rgb, THREE.SRGBColorSpace);
        // Explicitly reject bright fluorescent/neon green
        const isNeonGreen = rgb.g > 0.78 && (rgb.g - Math.max(rgb.r, rgb.b)) > 0.25;
        assert.equal(isNeonGreen, false, `${mesh.name}[${i}] must not be fluorescent green`);
      }
    }
  } finally {
    layer.dispose();
  }
});

test('batches into <= 3 draw calls, scales deterministically by qualityTier, and reproduces identical results', () => {
  const inputs = makeSampleSceneInputs();
  const tiers = ['low', 'medium', 'high', 'ultra'];
  const totals = [];

  for (const qualityTier of tiers) {
    const layer = createHillsideFoliageDetailLayer({ ...inputs, qualityTier, seed: 424242 });
    try {
      let meshCount = 0;
      layer.group.traverse((obj) => {
        if (obj.isInstancedMesh || obj.isMesh) meshCount++;
      });
      assert.ok(meshCount <= 3, `tier ${qualityTier} must have <= 3 draw calls (got ${meshCount})`);
      assert.equal(layer.drawCalls, meshCount);
      totals.push(layer.stats.totalInstances);
    } finally {
      layer.dispose();
    }
  }

  assert.ok(totals[0] < totals[1], `low (${totals[0]}) < medium (${totals[1]})`);
  assert.ok(totals[1] < totals[2], `medium (${totals[1]}) < high (${totals[2]})`);
  assert.ok(totals[2] < totals[3], `high (${totals[2]}) < ultra (${totals[3]})`);

  // Determinism check
  const a = createHillsideFoliageDetailLayer({ ...inputs, qualityTier: 'medium', seed: 'det-check' });
  const b = createHillsideFoliageDetailLayer({ ...inputs, qualityTier: 'medium', seed: 'det-check' });
  try {
    assert.deepEqual(a.stats, b.stats);
    assert.deepEqual(
      Array.from(a.meshes.shrubs.instanceMatrix.array),
      Array.from(b.meshes.shrubs.instanceMatrix.array),
    );
    assert.deepEqual(
      Array.from(a.meshes.shrubs.instanceColor.array),
      Array.from(b.meshes.shrubs.instanceColor.array),
    );
  } finally {
    a.dispose();
    b.dispose();
  }
});

test('all nodes have decorative/estimated userData, raycast = noop (0 hits), and 0 PointLight', async () => {
  const layer = createHillsideFoliageDetailLayer({
    ...makeSampleSceneInputs(),
    qualityTier: 'high',
    seed: 13579,
  });

  try {
    layer.group.updateMatrixWorld(true);
    let pointLights = 0;
    const probePositions = [];
    const matrix = new THREE.Matrix4();
    const pos = new THREE.Vector3();

    layer.group.traverse((node) => {
      assert.equal(node.userData?.decorative, true, `${node.name} missing userData.decorative=true`);
      assert.equal(node.userData?.decorativeVisual, true, `${node.name} missing userData.decorativeVisual=true`);
      assert.equal(node.userData?.estimated, true, `${node.name} missing userData.estimated=true`);
      assert.equal(typeof node.raycast, 'function');
      assert.notEqual(node.raycast, THREE.Mesh.prototype.raycast);
      assert.notEqual(node.raycast, THREE.InstancedMesh.prototype.raycast);
      assert.notEqual(node.raycast, THREE.Object3D.prototype.raycast);

      if (node.isPointLight) pointLights++;
      if (node.isInstancedMesh && node.count > 0) {
        node.getMatrixAt(0, matrix);
        pos.setFromMatrixPosition(matrix);
        probePositions.push(pos.clone());
      }
    });

    assert.equal(pointLights, 0, 'PointLight count must be 0');
    assert.ok(probePositions.length > 0);

    // Cast rays directly through instance centers from above and sideways; must return 0 hits.
    const raycaster = new THREE.Raycaster();
    for (const target of probePositions) {
      raycaster.set(new THREE.Vector3(target.x, target.y + 10, target.z), new THREE.Vector3(0, -1, 0));
      assert.equal(raycaster.intersectObject(layer.group, true).length, 0, 'vertical raycast must yield 0 hits');
      raycaster.set(new THREE.Vector3(target.x - 10, target.y, target.z), new THREE.Vector3(1, 0, 0));
      assert.equal(raycaster.intersectObject(layer.group, true).length, 0, 'horizontal raycast must yield 0 hits');
    }

    // Static source check: 0 PointLight and 0 requestAnimationFrame in module
    const source = await readFile(new URL('../src/hillside-foliage-detail.mjs', import.meta.url), 'utf8');
    assert.equal(/\bPointLight\s*\(/.test(source), false, 'module must not instantiate PointLight');
    assert.equal(/\brequestAnimationFrame\s*\(/.test(source), false, 'module must not call requestAnimationFrame');
  } finally {
    layer.dispose();
  }
});

test('dispose() frees geometries, materials, clears group, and is idempotent', () => {
  const layer = createHillsideFoliageDetailLayer({
    ...makeSampleSceneInputs(),
    qualityTier: 'medium',
    seed: 2026,
  });

  let geoDisposes = 0;
  let matDisposes = 0;
  let meshDisposes = 0;
  const activeMeshes = Object.values(layer.meshes).filter(Boolean);
  assert.ok(activeMeshes.length > 0 && activeMeshes.length <= 3);

  for (const mesh of activeMeshes) {
    const origGeoDispose = mesh.geometry.dispose.bind(mesh.geometry);
    mesh.geometry.dispose = () => { geoDisposes++; origGeoDispose(); };
    const origMatDispose = mesh.material.dispose.bind(mesh.material);
    mesh.material.dispose = () => { matDisposes++; origMatDispose(); };
    const origMeshDispose = mesh.dispose.bind(mesh);
    mesh.dispose = () => { meshDisposes++; origMeshDispose(); };
  }

  assert.equal(layer.isDisposed(), false);
  layer.dispose();
  assert.equal(layer.isDisposed(), true);
  assert.equal(layer.group.children.length, 0);
  assert.equal(geoDisposes, activeMeshes.length);
  assert.equal(matDisposes, activeMeshes.length);
  assert.equal(meshDisposes, activeMeshes.length);

  // Calling dispose() a second time must be a safe no-op
  layer.dispose();
  assert.equal(geoDisposes, activeMeshes.length);
  assert.equal(matDisposes, activeMeshes.length);
});

test('skips out-of-bounds coordinates when sampleGroundY throws without crashing or producing NaN', () => {
  const { treePositions, slopeZones, sampleGroundY: baseTerrain } = makeSampleSceneInputs();
  let throwCount = 0;
  const boundedSampleGroundY = (x, z) => {
    // Reject coordinates outside a bounded patch so both center probes and +/-step neighbor probes throw.
    if (x > 12 || z < -6) {
      throwCount++;
      throw new Error('outside');
    }
    return baseTerrain(x, z);
  };

  let layer;
  assert.doesNotThrow(() => {
    layer = createHillsideFoliageDetailLayer({
      treePositions,
      slopeZones,
      sampleGroundY: boundedSampleGroundY,
      qualityTier: 'high',
      seed: 'oob-regression-seed',
    });
  });

  try {
    assert.ok(throwCount > 0, 'regression test must actually trigger out-of-bounds throws');
    assert.ok(layer.stats.totalInstances > 0, 'should still generate instances in valid regions');
    assert.ok(layer.stats.shrubBlocks > 0, 'should generate shrubs in valid regions');
    assert.ok(layer.stats.grassBlocks > 0, 'should generate grass tufts in valid regions');
    assert.ok(layer.stats.screeBlocks > 0, 'should generate scree rocks in valid regions');
    assert.ok(layer.stats.shrubBlocks >= layer.stats.shrubClusters * 2);

    const matrix = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();

    for (const mesh of Object.values(layer.meshes)) {
      if (!mesh) continue;
      for (let i = 0; i < mesh.instanceMatrix.array.length; i++) {
        assert.ok(Number.isFinite(mesh.instanceMatrix.array[i]), `${mesh.name} instanceMatrix[${i}] must be finite`);
      }
      if (mesh.instanceColor) {
        for (let i = 0; i < mesh.instanceColor.array.length; i++) {
          assert.ok(Number.isFinite(mesh.instanceColor.array[i]), `${mesh.name} instanceColor[${i}] must be finite`);
        }
      }
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix);
        matrix.decompose(pos, quat, scale);
        assert.ok(pos.x <= 12 && pos.z >= -6, `${mesh.name}[${i}] must lie within valid terrain bounds`);
        const groundY = boundedSampleGroundY(pos.x, pos.z);
        assert.ok(Number.isFinite(groundY));
        assert.ok(pos.y - scale.y * 0.5 <= groundY + 0.02, `${mesh.name}[${i}] must remain grounded`);
      }
    }
  } finally {
    layer.dispose();
  }
});

test('shrubs enhance mid-far silhouette contrast (top/shaded side AO) while staying <= 0.44 sRGB saturation', () => {
  const layer = createHillsideFoliageDetailLayer({
    ...makeSampleSceneInputs(),
    qualityTier: 'high',
    seed: 'shrub-contrast-check',
  });
  try {
    assert.ok(layer.stats.maxSrgbSaturation <= 0.44, `maxSrgbSaturation ${layer.stats.maxSrgbSaturation} > 0.44`);
    const shrubs = layer.meshes.shrubs;
    assert.ok(shrubs);
    const colorAttr = shrubs.geometry.getAttribute('color');
    const normAttr = shrubs.geometry.getAttribute('normal');
    let topSum = 0, topN = 0, bottomSum = 0, bottomN = 0, litSideSum = 0, litN = 0, shadeSideSum = 0, shadeN = 0;
    for (let v = 0; v < normAttr.count; v++) {
      const nx = normAttr.getX(v), ny = normAttr.getY(v), nz = normAttr.getZ(v);
      const c = colorAttr.getX(v);
      if (ny > 0.5) { topSum += c; topN++; }
      else if (ny < -0.5) { bottomSum += c; bottomN++; }
      else if (nx > 0.5 || nz > 0.5) { litSideSum += c; litN++; }
      else if (nx < -0.5 || nz < -0.5) { shadeSideSum += c; shadeN++; }
    }
    assert.ok((topSum / topN) / (bottomSum / bottomN) >= 1.8, 'shrub top-vs-bottom AO contrast >= 1.8');
    assert.ok((litSideSum / litN) > (shadeSideSum / shadeN), 'shrub lit side must be brighter than shaded side');
  } finally {
    layer.dispose();
  }
});

test('canopyShadeContrast defaults to 0 (HEAD material untouched) and enables 3-tier sun shade + AO seam when positive', () => {
  const inputs = makeSampleSceneInputs();

  // Default: no extra shader patch, no uniforms, default cache key.
  const baseLayer = createHillsideFoliageDetailLayer({ ...inputs, qualityTier: 'medium', seed: 31415 });
  try {
    for (const mesh of Object.values(baseLayer.meshes)) {
      if (!mesh) continue;
      assert.equal(mesh.material.customProgramCacheKey(), THREE.Material.prototype.customProgramCacheKey.call(mesh.material));
      const shader = { ...THREE.ShaderLib.lambert, uniforms: {} };
      mesh.material.onBeforeCompile(shader);
      assert.equal(shader.uniforms.uCanopyShadeContrast, undefined);
      assert.doesNotMatch(shader.fragmentShader, /uCanopyShadeContrast/);
      assert.doesNotMatch(shader.vertexShader, /vCanopyVoxelNormal/);
    }
  } finally {
    baseLayer.dispose();
  }

  // Positive contrast: same patches, identical geometry/instances, uniform-driven shade.
  const tunedA = createHillsideFoliageDetailLayer({
    ...inputs, qualityTier: 'medium', seed: 31415, canopyShadeContrast: 0.8, sunDirection: [0.4, 0.85, 0.3],
  });
  const tunedB = createHillsideFoliageDetailLayer({
    ...inputs, qualityTier: 'medium', seed: 31415, canopyShadeContrast: 0.3, sunDirection: [0.4, 0.85, 0.3],
  });
  try {
    assert.deepEqual(tunedA.stats, tunedB.stats);
    for (const key of ['shrubs', 'grassTufts', 'screeRocks']) {
      const mesh = tunedA.meshes[key];
      if (!mesh) continue;
      const shader = { ...THREE.ShaderLib.lambert, uniforms: {} };
      mesh.material.onBeforeCompile(shader);
      assert.equal(shader.uniforms.uCanopyShadeContrast.value, 0.8);
      const sunLen = Math.hypot(
        shader.uniforms.uCanopySunDir.value.x,
        shader.uniforms.uCanopySunDir.value.y,
        shader.uniforms.uCanopySunDir.value.z,
      );
      assert.ok(Math.abs(sunLen - 1) < 1e-6, `${key} sun direction must be unit length`);
      assert.match(shader.vertexShader, /vCanopyVoxelNormal/);
      assert.match(shader.vertexShader, /vCanopyVoxelLocal = transformed;/);
      assert.match(shader.fragmentShader, /canopySunNL/);
      assert.match(shader.fragmentShader, /floor\(clamp\(canopySunNL \* 0\.5 \+ 0\.5, 0\.0, 0\.9999\) \* 3\.0\) - 1\.0/);
      assert.match(shader.fragmentShader, /canopySeamXZ/);
      assert.match(shader.fragmentShader, /clamp\(1\.0 \+ uCanopyShadeContrast \* \(canopySunTier \* 0\.14 - canopySeam \* 0\.12\), 0\.6, 1\.25\)/);
      const tunedMeshB = tunedB.meshes[key];
      assert.equal(mesh.material.customProgramCacheKey(), tunedMeshB.material.customProgramCacheKey(),
        'contrast value must not change the program cache key');
    }
  } finally {
    tunedA.dispose();
    tunedB.dispose();
  }
});
