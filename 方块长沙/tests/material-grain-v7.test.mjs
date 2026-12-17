import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  GRAIN_KINDS,
  GRAIN_TEXTURE_SIZE,
  GRAIN_PROGRAM_CACHE_KEY,
  grainKindForSurface,
  createGrainNoiseData,
  createMaterialGrain,
} from '../src/material-grain.mjs';
import { createVoxelEdgeShaderPatch } from '../src/voxel-grammar.mjs';

function makeMockShader() {
  return {
    uniforms: {},
    vertexShader: [
      '#include <common>',
      'void main() {',
      '  vec3 transformed = vec3(position);',
      '  vec3 objectNormal = vec3(normal);',
      '  #include <project_vertex>',
      '}',
    ].join('\n'),
    fragmentShader: [
      '#include <common>',
      'void main() {',
      '  vec4 diffuseColor = vec4(1.0);',
      '  ReflectedLight reflectedLight = ReflectedLight(vec3(0.0), vec3(0.0), vec3(0.0), vec3(0.0));',
      '  #include <map_fragment>',
      '  #include <aomap_fragment>',
      '}',
    ].join('\n'),
  };
}

test('GRAIN_KINDS is frozen and contains the 6 expected physical kinds', () => {
  assert.equal(Object.isFrozen(GRAIN_KINDS), true);
  assert.deepEqual(GRAIN_KINDS, ['asphalt', 'earth', 'sand', 'grass', 'stone', 'gravel']);
});

test('grainKindForSurface truth table enforces sourceTagged and excludes coarse classes', () => {
  // Untracked / untagged surfaces must always return null
  assert.equal(grainKindForSurface(), null);
  assert.equal(grainKindForSurface({ roadSurface: 'asphalt', sourceTagged: false }), null);
  assert.equal(grainKindForSurface({ landSurface: 'grass', sourceTagged: false }), null);
  assert.equal(grainKindForSurface({ pixelSurface: 'sand', sourceTagged: false }), null);
  assert.equal(grainKindForSurface({ pixelSurface: 'stone' }), null);

  // Coarse classifications must return null even when sourceTagged=true
  assert.equal(grainKindForSurface({ landSurface: 'built', sourceTagged: true }), null);
  assert.equal(grainKindForSurface({ pixelSurface: 'built', sourceTagged: true }), null);
  assert.equal(grainKindForSurface({ pixelSurface: 'yard', sourceTagged: true }), null);
  assert.equal(grainKindForSurface({ landSurface: 'landuse', sourceTagged: true }), null);
  assert.equal(grainKindForSurface({ pixelSurface: 'crop', sourceTagged: true }), null);
  assert.equal(grainKindForSurface({ pixelSurface: 'facade', sourceTagged: true }), null);
  assert.equal(grainKindForSurface({ pixelSurface: 'wood', sourceTagged: true }), null);
  assert.equal(grainKindForSurface({ sourceTagged: true }), null);

  // Valid physical surfaces map to expected GRAIN_KINDS
  assert.equal(grainKindForSurface({ roadSurface: 'asphalt', sourceTagged: true }), 'asphalt');
  assert.equal(grainKindForSurface({ roadSurface: 'dirt', sourceTagged: true }), 'earth');
  assert.equal(grainKindForSurface({ roadSurface: 'unpaved', sourceTagged: true }), 'earth');
  assert.equal(grainKindForSurface({ pixelSurface: 'sand', sourceTagged: true }), 'sand');
  assert.equal(grainKindForSurface({ landSurface: 'sand', sourceTagged: true }), 'sand');
  assert.equal(grainKindForSurface({ landSurface: 'grass', sourceTagged: true }), 'grass');
  assert.equal(grainKindForSurface({ landSurface: 'meadow', sourceTagged: true }), 'grass');
  assert.equal(grainKindForSurface({ pixelSurface: 'stone', sourceTagged: true }), 'stone');
  assert.equal(grainKindForSurface({ roadSurface: 'paving_stones', sourceTagged: true }), 'stone');
  assert.equal(grainKindForSurface({ roadSurface: 'gravel', sourceTagged: true }), 'gravel');
  assert.equal(grainKindForSurface({ roadSurface: 'fine_gravel', sourceTagged: true }), 'gravel');
});

test('apply is idempotent, ignores null/invalid kinds, and defaults to amplitude=0 identity short-circuit', () => {
  const grain = createMaterialGrain({ quality: 'high' });
  try {
    assert.equal(grain.evidence().amplitude, 0);

    const noopMat = new THREE.MeshLambertMaterial({ color: 0x808080 });
    grain.apply(noopMat, null);
    grain.apply(noopMat, 'built');
    assert.equal(noopMat.userData.materialGrainApplied, undefined);

    const mat = new THREE.MeshStandardMaterial({ color: 0x777777 });
    grain.apply(mat, 'asphalt');
    const firstCompile = mat.onBeforeCompile;
    const firstKey = mat.customProgramCacheKey();
    assert.equal(firstKey.includes(GRAIN_PROGRAM_CACHE_KEY), true);

    // Second apply on same material must be idempotent
    grain.apply(mat, 'gravel');
    assert.equal(mat.onBeforeCompile, firstCompile);
    assert.equal(mat.customProgramCacheKey(), firstKey);
    assert.equal(mat.userData.materialGrainKind, 'gravel');

    const shader = makeMockShader();
    mat.onBeforeCompile(shader, null);
    assert.equal(shader.uniforms.uMaterialGrainAmplitude.value, 0);
    assert.match(shader.fragmentShader, /if\s*\(\s*uMaterialGrainAmplitude\s*>\s*0\.0001\s*\)/);
    assert.match(shader.fragmentShader, /smoothstep\(40\.0,\s*140\.0,/);
    assert.match(shader.fragmentShader, /fwidth\(/);

    grain.setAmplitude(0.8);
    assert.equal(shader.uniforms.uMaterialGrainAmplitude.value, 0.8);
    grain.setAmplitude(0);
    assert.equal(shader.uniforms.uMaterialGrainAmplitude.value, 0);

    grain.setSun(new THREE.Vector3(1, 2, 0));
    const len = Math.hypot(
      shader.uniforms.uMaterialGrainSunDir.value.x,
      shader.uniforms.uMaterialGrainSunDir.value.y,
      shader.uniforms.uMaterialGrainSunDir.value.z,
    );
    assert.ok(Math.abs(len - 1) < 1e-6);
  } finally {
    grain.dispose();
  }
});

test('composes cleanly with voxel-edge shader patch in either order', () => {
  const grain = createMaterialGrain({ quality: 'high' });
  const voxelEdge = createVoxelEdgeShaderPatch({ strengthMode: 'subtle' });
  try {
    // Order 1: grain -> voxelEdge
    const matA = new THREE.MeshStandardMaterial({ color: 0xffffff });
    grain.apply(matA, 'stone');
    voxelEdge.applyToMaterial(matA);
    const shaderA = makeMockShader();
    matA.onBeforeCompile(shaderA, null);

    assert.equal(shaderA.vertexShader.includes('vMaterialGrainWorldPos'), true);
    assert.equal(shaderA.vertexShader.includes('vVoxelWorldPos'), true);
    assert.equal(shaderA.fragmentShader.includes('evalMaterialGrain'), true);
    assert.equal(shaderA.fragmentShader.includes('evalVoxelEdgeCrease'), true);
    const keyA = matA.customProgramCacheKey();
    assert.equal(keyA.includes(GRAIN_PROGRAM_CACHE_KEY), true);
    assert.equal(keyA.includes('voxel-edge-standard-v1'), true);

    // Order 2: voxelEdge -> grain
    const matB = new THREE.MeshStandardMaterial({ color: 0xffffff });
    voxelEdge.applyToMaterial(matB);
    grain.apply(matB, 'earth');
    const shaderB = makeMockShader();
    matB.onBeforeCompile(shaderB, null);

    assert.equal(shaderB.vertexShader.includes('vMaterialGrainWorldPos'), true);
    assert.equal(shaderB.vertexShader.includes('vVoxelWorldPos'), true);
    assert.equal(shaderB.fragmentShader.includes('evalMaterialGrain'), true);
    assert.equal(shaderB.fragmentShader.includes('evalVoxelEdgeCrease'), true);
    const keyB = matB.customProgramCacheKey();
    assert.equal(keyB.includes(GRAIN_PROGRAM_CACHE_KEY), true);
    assert.equal(keyB.includes('voxel-edge-standard-v1'), true);
  } finally {
    grain.dispose();
  }
});

test('64x64 procedural noise texture is aperiodic (2D circular autocorrelation secondary peak < 0.35)', () => {
  const size = GRAIN_TEXTURE_SIZE;
  assert.equal(size, 64);
  const bytes = createGrainNoiseData(size);
  assert.equal(bytes.length, size * size * 4);

  for (let c = 0; c < 4; c++) {
    const plane = new Float64Array(size * size);
    let sum = 0;
    for (let i = 0; i < size * size; i++) {
      const v = bytes[i * 4 + c];
      plane[i] = v;
      sum += v;
    }
    const mean = sum / (size * size);
    let varianceSum = 0;
    for (let i = 0; i < size * size; i++) {
      plane[i] -= mean;
      varianceSum += plane[i] * plane[i];
    }
    assert.ok(varianceSum > 0, `channel ${c} must have non-zero variance`);

    let maxSecondaryPeak = 0;
    for (let dy = 0; dy < size; dy++) {
      for (let dx = 0; dx < size; dx++) {
        if (dx === 0 && dy === 0) continue;
        let dot = 0;
        for (let y = 0; y < size; y++) {
          const sy = (y + dy) & (size - 1);
          const rowA = y * size;
          const rowB = sy * size;
          for (let x = 0; x < size; x++) {
            const sx = (x + dx) & (size - 1);
            dot += plane[rowA + x] * plane[rowB + sx];
          }
        }
        const corr = Math.abs(dot / varianceSum);
        if (corr > maxSecondaryPeak) maxSecondaryPeak = corr;
      }
    }
    assert.ok(
      maxSecondaryPeak < 0.35,
      `channel ${c} secondary autocorrelation peak ${maxSecondaryPeak.toFixed(4)} must be < 0.35`,
    );
  }
});

test('evidence and dispose report accurate metadata and VRAM footprint', () => {
  const grain = createMaterialGrain({ quality: 'ultra' });
  const mat = new THREE.MeshLambertMaterial({ color: 0x999999 });
  grain.apply(mat, 'sand');
  const ev = grain.evidence();
  assert.equal(ev.quality, 'ultra');
  assert.equal(ev.appliedCount, 1);
  assert.deepEqual(ev.kindsApplied, ['sand']);
  assert.equal(ev.textureSize, 64);
  assert.equal(ev.textureCount, 1);
  assert.equal(ev.allocatedBytes, 16384);
  assert.equal(ev.disposed, false);

  grain.dispose();
  assert.equal(grain.evidence().disposed, true);
});
