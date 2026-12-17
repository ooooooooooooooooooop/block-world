import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import {
  VOXEL_GRAMMAR_VERSION,
  VOXEL_SHADER_VARIANT_BUDGET,
  VOXEL_SHADER_VARIANTS,
  VOXEL_EDGE_PRESETS,
  VOXEL_STRENGTH_MODES,
  VOXEL_FADE_END_MAX_METERS,
  VOXEL_EDGE_MIN_PROJECTION_PX,
  computeVoxelEdgeProjectionFade,
  createVoxelEdgeShaderPatch,
  computeAdaptiveAoParams,
  blendDualScaleAo,
  createDualScaleAoGLSL,
  buildVoxelPaletteUniforms,
  resolveVoxelPaletteProfile,
  computeNeonWallSpillGLSL,
  getVoxelShaderVariantBudget,
} from '../src/voxel-grammar.mjs';

const GLSL_ES300_RESERVED = [
  'patch',
  'sample',
  'filter',
  'common',
  'partition',
  'resource',
  'output',
  'input',
  'half',
  'fixed',
  'subroutine',
  'active',
  'namespace',
  'using',
  'union',
  'enum',
  'class',
  'typedef',
  'template',
  'this',
  'goto',
  'sizeof',
  'extern',
  'volatile',
  'public',
  'inline',
  'noinline',
];

function stripGlslComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
}

function assertBalancedDelimiters(source, label) {
  let braces = 0;
  let parens = 0;
  for (const ch of source) {
    if (ch === '{') braces++;
    else if (ch === '}') braces--;
    else if (ch === '(') parens++;
    else if (ch === ')') parens--;
    assert.ok(braces >= 0, `${label}: unmatched closing brace`);
    assert.ok(parens >= 0, `${label}: unmatched closing paren`);
  }
  assert.equal(braces, 0, `${label}: unbalanced braces`);
  assert.equal(parens, 0, `${label}: unbalanced parens`);
}

function extractUniformNames(glsl) {
  const names = [];
  for (const match of stripGlslComments(glsl).matchAll(/\buniform\s+\w+\s+([A-Za-z_]\w*)\s*;/g)) {
    names.push(match[1]);
  }
  return names;
}

test('all exported GLSL snippets pass WebGL2 reserved-word and syntax guards', () => {
  const edgePatch = createVoxelEdgeShaderPatch({ strengthMode: 'crisp' });
  const snippets = [
    ['edgeVertexPars', edgePatch.vertexPars],
    ['edgeVertexBody', edgePatch.vertexBody],
    ['edgeFragmentPars', edgePatch.fragmentPars],
    ['edgeFragmentBody', edgePatch.fragmentBody],
    ['dualScaleAoGLSL', createDualScaleAoGLSL()],
    ['neonWallSpillGLSL', computeNeonWallSpillGLSL()],
  ];

  for (const [label, glsl] of snippets) {
    assert.equal(typeof glsl, 'string', `${label} must be a string`);
    assert.ok(glsl.trim().length > 0, `${label} must be non-empty`);
    assertBalancedDelimiters(glsl, label);
    const cleaned = stripGlslComments(glsl);
    for (const word of GLSL_ES300_RESERVED) {
      const re = new RegExp(`\\b${word}\\b`);
      assert.equal(re.test(cleaned), false, `${label} must not contain GLSL reserved word "${word}"`);
    }
  }
});

test('edge shader GLSL uniform declarations exactly match JS uniforms object', () => {
  const edge = createVoxelEdgeShaderPatch({ strengthMode: 'subtle' });
  const declared = new Set(extractUniformNames(edge.fragmentPars));
  const provided = new Set(Object.keys(edge.uniforms));
  assert.deepEqual(declared, provided);
  assert.ok(edge.fragmentPars.includes('fwidth('), 'edge shader must use analytical fwidth anti-aliasing');
  assert.ok(edge.fragmentPars.includes('dFdx(') && edge.fragmentPars.includes('dFdy('), 'edge shader must detect geometric corners/creases');
});

test('createVoxelEdgeShaderPatch differentiates subtle vs crisp and shares one shader program', () => {
  const subtle = createVoxelEdgeShaderPatch({ strengthMode: 'subtle' });
  const crisp = createVoxelEdgeShaderPatch({ strengthMode: 'crisp' });

  assert.equal(subtle.version, VOXEL_GRAMMAR_VERSION);
  assert.equal(subtle.programCacheKey, crisp.programCacheKey, 'subtle and crisp must share one compiled shader variant');
  assert.ok(crisp.uniforms.uVoxelEdgeWidth.value > subtle.uniforms.uVoxelEdgeWidth.value);
  assert.ok(crisp.uniforms.uVoxelBevelStrength.value > subtle.uniforms.uVoxelBevelStrength.value);
  assert.ok(crisp.uniforms.uVoxelCreaseDarken.value > subtle.uniforms.uVoxelCreaseDarken.value);

  // Runtime toggle updates uniforms in place without recompiling.
  subtle.setStrengthMode('crisp');
  assert.equal(subtle.uniforms.uVoxelEdgeWidth.value, VOXEL_EDGE_PRESETS.crisp.edgeWidthMeters);
  assert.equal(subtle.uniforms.uVoxelCreaseDarken.value, VOXEL_EDGE_PRESETS.crisp.creaseDarken);

  // Custom overrides & clamping.
  const custom = createVoxelEdgeShaderPatch({
    strengthMode: 'subtle',
    edgeWidthMeters: 0.22,
    bevelTint: '#e0f2fe',
    creaseDarken: 0.42,
  });
  assert.equal(custom.uniforms.uVoxelEdgeWidth.value, 0.22);
  assert.equal(custom.uniforms.uVoxelCreaseDarken.value, 0.42);
  assert.equal(custom.uniforms.uVoxelBevelTint.value.getHexString(), new THREE.Color('#e0f2fe').getHexString());

  assert.throws(() => createVoxelEdgeShaderPatch({ strengthMode: 'ultra-fake' }), RangeError);
  assert.throws(() => subtle.setStrengthMode('invalid'), RangeError);
});

test('applyToShader and applyToMaterial inject cleanly and idempotently into Three.js shaders', () => {
  const edge = createVoxelEdgeShaderPatch({ strengthMode: 'crisp' });
  const mockShader = {
    uniforms: {},
    vertexShader: '#include <common>\nvoid main() {\n#include <project_vertex>\n}',
    fragmentShader: '#include <common>\nvoid main() {\n#include <aomap_fragment>\n}',
  };
  edge.applyToShader(mockShader);
  assert.ok(mockShader.vertexShader.includes('vVoxelWorldPos'));
  assert.ok(mockShader.fragmentShader.includes('evalVoxelEdgeCrease'));
  assert.ok(mockShader.uniforms.uVoxelEdgeWidth);

  // Idempotent second call must not duplicate declarations.
  const beforeLen = mockShader.fragmentShader.length;
  edge.applyToShader(mockShader);
  assert.equal(mockShader.fragmentShader.length, beforeLen);

  // Material hook composition preserves existing onBeforeCompile and customProgramCacheKey.
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff });
  let prevCalled = false;
  mat.onBeforeCompile = () => { prevCalled = true; };
  mat.customProgramCacheKey = () => 'base-facade';
  edge.applyToMaterial(mat);
  const composedKey = mat.customProgramCacheKey();
  assert.ok(composedKey.startsWith('base-facade|obc:'), `expected base-facade + obc hash, got ${composedKey}`);
  assert.ok(composedKey.endsWith(`|${edge.programCacheKey}`), `expected patch key suffix, got ${composedKey}`);
  mat.onBeforeCompile({
    uniforms: {},
    vertexShader: '#include <common>\n#include <project_vertex>',
    fragmentShader: '#include <common>\n#include <aomap_fragment>',
  }, null);
  assert.equal(prevCalled, true);
  mat.dispose();
});

test('applyToMaterial preserves distinct customProgramCacheKey for materials with different original onBeforeCompile callbacks', () => {
  const edge = createVoxelEdgeShaderPatch({ strengthMode: 'subtle' });

  // Materials with different custom onBeforeCompile callbacks and default Three.js customProgramCacheKey.
  const matA = new THREE.MeshStandardMaterial({ color: 0xffffff });
  const matB = new THREE.MeshStandardMaterial({ color: 0xdddddd });
  matA.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\n// variant A');
  };
  matB.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\n// variant B');
  };

  edge.applyToMaterial(matA);
  edge.applyToMaterial(matB);

  const keyA = matA.customProgramCacheKey();
  const keyB = matB.customProgramCacheKey();
  assert.notEqual(keyA, keyB, 'materials with different original onBeforeCompile must not collide on customProgramCacheKey');
  assert.ok(keyA.endsWith(`|${edge.programCacheKey}`), `unexpected keyA format: ${keyA}`);
  assert.ok(keyB.endsWith(`|${edge.programCacheKey}`), `unexpected keyB format: ${keyB}`);

  // Materials with different explicit customProgramCacheKey must also remain distinct.
  const matC = new THREE.MeshStandardMaterial({ color: 0xcccccc });
  const matD = new THREE.MeshStandardMaterial({ color: 0xbbbbbb });
  matC.customProgramCacheKey = () => 'custom-mat-c';
  matD.customProgramCacheKey = () => 'custom-mat-d';
  edge.applyToMaterial(matC);
  edge.applyToMaterial(matD);
  assert.notEqual(matC.customProgramCacheKey(), matD.customProgramCacheKey());

  // Plain materials without custom hooks share the exact base programCacheKey.
  const plain1 = new THREE.MeshStandardMaterial({ color: 0xaaaaaa });
  const plain2 = new THREE.MeshStandardMaterial({ color: 0x999999 });
  edge.applyToMaterial(plain1);
  edge.applyToMaterial(plain2);
  assert.equal(plain1.customProgramCacheKey(), edge.programCacheKey);
  assert.equal(plain2.customProgramCacheKey(), edge.programCacheKey);

  matA.dispose();
  matB.dispose();
  matC.dispose();
  matD.dispose();
  plain1.dispose();
  plain2.dispose();
});

test('applyToMaterial is strictly idempotent across 10 repeated mounts and stays within <= 6 variant budget', () => {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff });
  let origCompileCount = 0;
  mat.onBeforeCompile = (shader) => {
    origCompileCount += 1;
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\n// base hook');
  };

  const observedKeys = new Set();
  let firstKey = null;
  let firstCompileFn = null;
  let firstCacheKeyFn = null;

  for (let i = 0; i < 10; i++) {
    const mode = i % 2 === 0 ? 'subtle' : 'crisp';
    const patch = createVoxelEdgeShaderPatch({
      strengthMode: mode,
      edgeWidthMeters: 0.1 + i * 0.01,
    });
    patch.applyToMaterial(mat);
    const key = mat.customProgramCacheKey();
    observedKeys.add(key);

    if (i === 0) {
      firstKey = key;
      firstCompileFn = mat.onBeforeCompile;
      firstCacheKeyFn = mat.customProgramCacheKey;
    } else {
      assert.equal(key, firstKey, `repeated mount #${i + 1} changed customProgramCacheKey`);
      assert.equal(mat.onBeforeCompile, firstCompileFn, `repeated mount #${i + 1} re-wrapped onBeforeCompile`);
      assert.equal(mat.customProgramCacheKey, firstCacheKeyFn, `repeated mount #${i + 1} re-wrapped customProgramCacheKey`);
    }
  }

  assert.equal(observedKeys.size, 1, '10 repeated mounts must produce exactly 1 unique customProgramCacheKey');
  assert.equal(mat.userData.voxelEdgeApplied, true);
  assert.ok(mat.userData.voxelEdgeHandle?.applied === true);
  assert.equal(mat.userData.voxelEdgeStrengthMode, 'crisp');
  assert.ok(Math.abs(mat.userData.voxelEdgeUniforms.uVoxelEdgeWidth.value - 0.19) < 1e-6);

  // Trigger compile once: original callback must run exactly once (no wrapper stacking).
  mat.onBeforeCompile({
    uniforms: {},
    vertexShader: '#include <common>\n#include <project_vertex>',
    fragmentShader: '#include <common>\n#include <aomap_fragment>',
  }, null);
  assert.equal(origCompileCount, 1, 'original onBeforeCompile must be called exactly once');

  // Total shader variant budget remains <= 6.
  const budget = getVoxelShaderVariantBudget();
  assert.ok(budget.count <= 6 && budget.withinBudget, `variant budget exceeded: ${budget.count}`);

  mat.dispose();
});

test('applyToMaterial prevents key collision when customProgramCacheKey delegates to this.onBeforeCompile.toString() and stays idempotent across 10 mounts', () => {
  const matA = new THREE.MeshStandardMaterial({ color: 0xffffff });
  const matB = new THREE.MeshStandardMaterial({ color: 0xeeeeee });
  let callsA = 0;
  let callsB = 0;

  matA.onBeforeCompile = (shader) => {
    callsA += 1;
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\n// custom shader A');
  };
  matB.onBeforeCompile = (shader) => {
    callsB += 1;
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\n// custom shader B');
  };
  matA.customProgramCacheKey = function customKeyA() {
    return this.onBeforeCompile.toString();
  };
  matB.customProgramCacheKey = function customKeyB() {
    return this.onBeforeCompile.toString();
  };

  const keysA = new Set();
  const keysB = new Set();
  let firstKeyA = null;
  let firstKeyB = null;
  let firstCompileA = null;
  let firstCompileB = null;

  for (let i = 0; i < 10; i++) {
    const patch = createVoxelEdgeShaderPatch({
      strengthMode: i % 2 === 0 ? 'subtle' : 'crisp',
      edgeWidthMeters: 0.1 + i * 0.01,
    });
    patch.applyToMaterial(matA);
    patch.applyToMaterial(matB);

    const keyA = matA.customProgramCacheKey();
    const keyB = matB.customProgramCacheKey();
    keysA.add(keyA);
    keysB.add(keyB);

    assert.notEqual(keyA, keyB, `mount #${i + 1}: materials with different onBeforeCompile must not collide`);
    assert.ok(keyA.includes('|obc:'), `keyA must retain origObcHash: ${keyA}`);
    assert.ok(keyB.includes('|obc:'), `keyB must retain origObcHash: ${keyB}`);
    assert.ok(keyA.endsWith(`|${patch.programCacheKey}`), `unexpected keyA suffix: ${keyA}`);
    assert.ok(keyB.endsWith(`|${patch.programCacheKey}`), `unexpected keyB suffix: ${keyB}`);
    assert.equal(keyA.includes('onBeforeCompileVoxelEdge'), false, 'keyA must not hash wrapper function source');
    assert.equal(keyB.includes('onBeforeCompileVoxelEdge'), false, 'keyB must not hash wrapper function source');

    if (i === 0) {
      firstKeyA = keyA;
      firstKeyB = keyB;
      firstCompileA = matA.onBeforeCompile;
      firstCompileB = matB.onBeforeCompile;
    } else {
      assert.equal(keyA, firstKeyA, `mount #${i + 1}: matA key must remain idempotent`);
      assert.equal(keyB, firstKeyB, `mount #${i + 1}: matB key must remain idempotent`);
      assert.equal(matA.onBeforeCompile, firstCompileA, `mount #${i + 1}: matA onBeforeCompile must not re-wrap`);
      assert.equal(matB.onBeforeCompile, firstCompileB, `mount #${i + 1}: matB onBeforeCompile must not re-wrap`);
    }
  }

  assert.equal(keysA.size, 1, 'matA 10 repeated mounts must produce exactly 1 unique key');
  assert.equal(keysB.size, 1, 'matB 10 repeated mounts must produce exactly 1 unique key');

  // Even if two materials return identical non-empty customBase, origObcHash must keep them distinct.
  const matSameBaseA = new THREE.MeshStandardMaterial({ color: 0xdddddd });
  const matSameBaseB = new THREE.MeshStandardMaterial({ color: 0xcccccc });
  matSameBaseA.onBeforeCompile = (s) => { s.fragmentShader += '\n// sameBase A'; };
  matSameBaseB.onBeforeCompile = (s) => { s.fragmentShader += '\n// sameBase B'; };
  matSameBaseA.customProgramCacheKey = () => 'shared-base-key';
  matSameBaseB.customProgramCacheKey = () => 'shared-base-key';
  const patch = createVoxelEdgeShaderPatch({ strengthMode: 'subtle' });
  patch.applyToMaterial(matSameBaseA);
  patch.applyToMaterial(matSameBaseB);
  assert.notEqual(
    matSameBaseA.customProgramCacheKey(),
    matSameBaseB.customProgramCacheKey(),
    'non-empty customBase must never overwrite origObcHash',
  );

  // Trigger compile once per material: original callbacks execute once each.
  const mockShader = () => ({
    uniforms: {},
    vertexShader: '#include <common>\n#include <project_vertex>',
    fragmentShader: '#include <common>\n#include <aomap_fragment>',
  });
  matA.onBeforeCompile(mockShader(), null);
  matB.onBeforeCompile(mockShader(), null);
  assert.equal(callsA, 1);
  assert.equal(callsB, 1);

  const budget = getVoxelShaderVariantBudget();
  assert.ok(budget.count <= 6 && budget.withinBudget, `variant budget exceeded: ${budget.count}`);

  matA.dispose();
  matB.dispose();
  matSameBaseA.dispose();
  matSameBaseB.dispose();
});

test('crisp-far preset reaches fadeEnd 600 on the shared program key and exposes runtime setFadeEnd', () => {
  assert.ok(VOXEL_STRENGTH_MODES.includes('crisp-far'));
  const preset = VOXEL_EDGE_PRESETS['crisp-far'];
  assert.ok(preset, 'crisp-far preset must exist');
  assert.equal(preset.fadeEndMeters, 600);
  assert.equal(VOXEL_FADE_END_MAX_METERS, 600);
  assert.ok(preset.bevelStrength > VOXEL_EDGE_PRESETS.crisp.bevelStrength);
  assert.ok(preset.fadeEndMeters > VOXEL_EDGE_PRESETS.crisp.fadeEndMeters);

  const subtle = createVoxelEdgeShaderPatch({ strengthMode: 'subtle' });
  const crisp = createVoxelEdgeShaderPatch({ strengthMode: 'crisp' });
  const crispFar = createVoxelEdgeShaderPatch({ strengthMode: 'crisp-far' });
  assert.equal(crispFar.programCacheKey, subtle.programCacheKey, 'crisp-far must share the subtle/crisp program key');
  assert.equal(crispFar.programCacheKey, crisp.programCacheKey);
  assert.equal(crispFar.fragmentPars, subtle.fragmentPars, 'mode is uniform-driven, not shader-variant driven');
  assert.equal(crispFar.uniforms.uVoxelFadeEnd.value, 600);

  // Runtime handle API: setStrengthMode accepts crisp-far and updates mode/fade.
  subtle.setStrengthMode('crisp-far');
  assert.equal(subtle.strengthMode, 'crisp-far');
  assert.equal(subtle.uniforms.uVoxelFadeEnd.value, 600);
  assert.equal(subtle.uniforms.uVoxelBevelStrength.value, preset.bevelStrength);

  // setFadeEnd clamps to [40, 600] and ignores non-finite input.
  subtle.setFadeEnd(512);
  assert.equal(subtle.uniforms.uVoxelFadeEnd.value, 512);
  subtle.setFadeEnd(900);
  assert.equal(subtle.uniforms.uVoxelFadeEnd.value, 600);
  subtle.setFadeEnd(5);
  assert.equal(subtle.uniforms.uVoxelFadeEnd.value, 40);
  subtle.setFadeEnd(Number.NaN);
  assert.equal(subtle.uniforms.uVoxelFadeEnd.value, 40);

  // Runtime overrides propagate through applyToMaterial to the compiled uniforms.
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff });
  subtle.applyToMaterial(mat);
  mat.userData.voxelEdgeUniforms.uVoxelFadeEnd.value = 600;
  const handle = createVoxelEdgeShaderPatch({ strengthMode: 'crisp-far' });
  handle.applyToMaterial(mat);
  assert.equal(mat.userData.voxelEdgeUniforms.uVoxelFadeEnd.value, 600);
  assert.equal(mat.customProgramCacheKey(), handle.programCacheKey);
  mat.dispose();

  // The shared program key must not change with mode.
  const keys = new Set(['subtle', 'crisp', 'crisp-far'].map(mode => createVoxelEdgeShaderPatch({ strengthMode: mode }).programCacheKey));
  assert.equal(keys.size, 1);
});

test('screen-derivative adaptive edge fade linearly decays to 0 below a 3 px projected grid step', () => {
  assert.equal(VOXEL_EDGE_MIN_PROJECTION_PX, 3);
  assert.equal(computeVoxelEdgeProjectionFade(0), 0);
  assert.equal(computeVoxelEdgeProjectionFade(1.5), 0.5);
  assert.ok(Math.abs(computeVoxelEdgeProjectionFade(2.4) - 0.8) < 1e-9);
  assert.equal(computeVoxelEdgeProjectionFade(3), 1);
  assert.equal(computeVoxelEdgeProjectionFade(60), 1);
  assert.equal(computeVoxelEdgeProjectionFade(-4), 0);
  assert.equal(computeVoxelEdgeProjectionFade(Number.NaN), 1);

  const edge = createVoxelEdgeShaderPatch({ strengthMode: 'crisp-far' });
  assert.match(edge.fragmentPars, /float voxelGridPx = 1\.0 \/ max\(max\(fw\.x, fw\.y\), fw\.z\);/);
  assert.match(edge.fragmentPars, /clamp\(voxelGridPx \/ 3\.0, 0\.0, 1\.0\)/);
  assert.match(edge.fragmentPars, /gridBevel \*= voxelGridPxFade;/);
});

test('computeAdaptiveAoParams scales smoothly and monotonically from street level to 260m+ H1 aerial', () => {
  const altitudes = [0, 1.7, 8, 25, 60, 120, 200, 260, 400];
  const samples = altitudes.map(h => computeAdaptiveAoParams(h, 'high'));

  for (let i = 0; i < samples.length; i++) {
    const cur = samples[i];
    assert.ok(cur.nearRadiusMeters >= 1.8 && cur.nearRadiusMeters <= 3.2, `near radius out of [1.8, 3.2]: ${cur.nearRadiusMeters}`);
    assert.ok(cur.farRadiusMeters >= 8.0 && cur.farRadiusMeters <= 24.0, `far radius out of [8, 24]: ${cur.farRadiusMeters}`);
    assert.ok(Math.abs(cur.nearWeight + cur.farWeight - 1.0) < 1e-3, 'weights must sum to 1');
    assert.ok(cur.fadeEndMeters > cur.fadeStartMeters, 'fadeEnd must exceed fadeStart');
    if (i > 0) {
      const prev = samples[i - 1];
      assert.ok(cur.nearRadiusMeters >= prev.nearRadiusMeters, `nearRadius non-monotonic at ${altitudes[i]}m`);
      assert.ok(cur.farRadiusMeters >= prev.farRadiusMeters, `farRadius non-monotonic at ${altitudes[i]}m`);
      assert.ok(cur.effectiveRadiusMeters >= prev.effectiveRadiusMeters, `effectiveRadius non-monotonic at ${altitudes[i]}m`);
      assert.ok(cur.fadeEndMeters >= prev.fadeEndMeters, `fadeEnd non-monotonic at ${altitudes[i]}m`);
    }
  }

  const street = computeAdaptiveAoParams(1.7, 'high');
  const aerial = computeAdaptiveAoParams(260, 'high');
  assert.ok(street.nearWeight > street.farWeight, 'street view should prioritize near contact AO');
  assert.ok(aerial.farWeight > aerial.nearWeight, 'H1 260m aerial should prioritize macro block AO');
  assert.ok(aerial.effectiveRadiusMeters > street.effectiveRadiusMeters * 2.5, 'aerial effective AO radius must substantially exceed street');
  assert.ok(aerial.fadeEndMeters > 400, 'H1 260m aerial AO must not be clipped by legacy 150m cutoff');

  // Quality tiers and non-finite/negative boundary inputs.
  const low = computeAdaptiveAoParams(120, 'low');
  const ultra = computeAdaptiveAoParams(120, 'ultra');
  assert.equal(low.enabled, false);
  assert.equal(low.strength, 0);
  assert.ok(ultra.strength > street.strength);

  const nanFallback = computeAdaptiveAoParams(Number.NaN, 'high');
  assert.equal(nanFallback.cameraAltitudeMeters, 1.7);
  const negativeClamped = computeAdaptiveAoParams(-50, 'high');
  assert.equal(negativeClamped.cameraAltitudeMeters, 0);
});

test('blendDualScaleAo clamps visibility and respects strength', () => {
  assert.equal(blendDualScaleAo(1, 1, 0.5, 0.5, 0.7), 1);
  assert.ok(blendDualScaleAo(0.2, 0.4, 0.8, 0.2, 0.6) < 0.7);
  assert.equal(blendDualScaleAo(0.0, 0.0, 0.5, 0.5, 0.0), 1);
  const clamped = blendDualScaleAo(-5, 9, 0.5, 0.5, 2.0);
  assert.ok(clamped >= 0 && clamped <= 1);
});

test('buildVoxelPaletteUniforms provides C1 bright daylight and C2 neon-lifted night palettes', () => {
  const c1 = buildVoxelPaletteUniforms('day-c1');
  const c1Alias = buildVoxelPaletteUniforms('c1');
  const c2 = buildVoxelPaletteUniforms('night-c2');
  const dusk = buildVoxelPaletteUniforms('dusk');

  assert.equal(c1Alias.profileMode, 'day-c1');
  assert.equal(resolveVoxelPaletteProfile('midnight-c2'), 'night-c2');
  assert.throws(() => buildVoxelPaletteUniforms('unknown-profile'), RangeError);

  // C1 daylight: bright warm-white wall, zero neon spill.
  const c1Lum = c1.uniforms.uVoxelWallBase.value.r * 0.2126 + c1.uniforms.uVoxelWallBase.value.g * 0.7152 + c1.uniforms.uVoxelWallBase.value.b * 0.0722;
  const c2Lum = c2.uniforms.uVoxelWallBase.value.r * 0.2126 + c2.uniforms.uVoxelWallBase.value.g * 0.7152 + c2.uniforms.uVoxelWallBase.value.b * 0.0722;
  assert.ok(c1Lum > 0.65, `C1 wall luminance should be bright daylight, got ${c1Lum}`);
  assert.ok(c2Lum < 0.15, `C2 wall luminance should be deep night slate, got ${c2Lum}`);
  assert.equal(c1.uniforms.uVoxelNeonSpillStrength.value, 0);
  assert.ok(c2.uniforms.uVoxelNeonSpillStrength.value > 0.4, 'C2 night must activate neon wall spill');
  assert.ok(c2.uniforms.uVoxelShadowLift.value > 0.1, 'C2 night must lift dark faces without PointLight');
  assert.ok(dusk.uniforms.uVoxelNeonSpillStrength.value > 0 && dusk.uniforms.uVoxelNeonSpillStrength.value < c2.uniforms.uVoxelNeonSpillStrength.value);

  // Neon spill GLSL uniforms must all exist in buildVoxelPaletteUniforms output.
  const neonGlsl = computeNeonWallSpillGLSL();
  assert.ok(neonGlsl.includes('voxelNeonWallSpill('));
  assert.ok(neonGlsl.includes('voxelDarkFaceLift('));
  for (const name of extractUniformNames(neonGlsl)) {
    assert.ok(Object.hasOwn(c2.uniforms, name), `missing palette uniform for GLSL declaration ${name}`);
  }
});

test('shader variant budget stays <= 6 and module respects zero PointLight / rAF redlines', async () => {
  const budget = getVoxelShaderVariantBudget();
  assert.ok(VOXEL_SHADER_VARIANT_BUDGET <= 6);
  assert.ok(budget.count <= 6);
  assert.equal(budget.withinBudget, true);
  assert.equal(new Set(VOXEL_SHADER_VARIANTS).size, VOXEL_SHADER_VARIANTS.length);

  const source = await readFile(new URL('../src/voxel-grammar.mjs', import.meta.url), 'utf8');
  assert.equal(/\bPointLight\b/.test(source), false, 'voxel-grammar.mjs must add 0 PointLights');
  assert.equal(/\brequestAnimationFrame\b/.test(source), false, 'voxel-grammar.mjs must add 0 requestAnimationFrame calls');
});
