import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { makeBlockPerson } from '../src/character.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CHARACTER_SRC_PATH = path.resolve(__dirname, '../src/character.mjs');

function collectMeshes(root) {
  const meshes = [];
  root.traverse((node) => {
    if (node.isMesh) meshes.push(node);
  });
  return meshes;
}

function collectPlayerRimMaterials(root) {
  const seen = new Set();
  for (const mesh of collectMeshes(root)) {
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (mat && mat.userData?.playerNightRim) seen.add(mat);
    }
  }
  return [...seen];
}

function compileMockShader(mat) {
  const shader = {
    uniforms: {},
    vertexShader: '#include <common>\nvoid main() {\n#include <project_vertex>\n}',
    fragmentShader: '#include <common>\nvoid main() {\n#include <emissivemap_fragment>\n}',
  };
  mat.onBeforeCompile(shader);
  return shader;
}

test('WP-R22-PLAYER-RIM: player night rim upgrades cache key to v2 and uses sky-coupled back fill with daytime gate', () => {
  const player = makeBlockPerson();
  const rimMaterials = collectPlayerRimMaterials(player.root);
  assert.ok(rimMaterials.length > 0, 'player should have night-rim enabled materials');

  for (const mat of rimMaterials) {
    assert.equal(mat.customProgramCacheKey(), 'player-night-rim-v2');
    const shader = compileMockShader(mat);
    assert.ok(shader.uniforms.uPlayerNightWeight, 'uPlayerNightWeight uniform should be bound');
    assert.equal(shader.uniforms.uPlayerNightWeight.value, 0, 'daytime default weight should be 0');
    assert.match(shader.fragmentShader, /if\s*\(\s*uPlayerNightWeight\s*>\s*0\.001\s*\)/);
    assert.ok(shader.fragmentShader.includes('pBackFill'), 'fragment shader must define pBackFill');
    assert.ok(shader.fragmentShader.includes('0.24'), 'pBackFill base floor must be 0.24');
    assert.ok(shader.fragmentShader.includes('0.06 * pSkyMix'), 'pBackFill sky coupling must be 0.06 * pSkyMix');
    assert.ok(shader.fragmentShader.includes('0.42 * uPlayerNightWeight'), 'pEdgeRim must use 0.42 * uPlayerNightWeight');
    assert.ok(
      shader.fragmentShader.includes('totalEmissiveRadiance += diffuseColor.rgb * pBackFill + pRimTint * pEdgeRim;'),
      'emissive formula must combine diffuseColor.rgb * pBackFill and pRimTint * pEdgeRim',
    );
  }

  // Night weight updates cleanly and returns to 0 in daytime.
  assert.equal(player.setNightWeight(1), 1);
  const sampleShader = compileMockShader(rimMaterials[0]);
  assert.equal(sampleShader.uniforms.uPlayerNightWeight.value, 1);
  assert.equal(player.setNightWeight(0), 0);
  assert.equal(sampleShader.uniforms.uPlayerNightWeight.value, 0);

  // NPC must not receive player night rim hook.
  const npc = makeBlockPerson(true, 0x4d88b2, 1);
  assert.equal(collectPlayerRimMaterials(npc.root).length, 0);
});

test('WP-R22-PLAYER-RIM: trouser-leg and trouser-cuff are non-coplanar on all axes with tightened vertical overlap', () => {
  const player = makeBlockPerson({ legacyBody: true });
  player.root.updateMatrixWorld(true);

  for (const legName of ['leg-left', 'leg-right']) {
    const leg = player.root.getObjectByName(legName);
    assert.ok(leg, `${legName} should exist`);
    const trouserLeg = leg.getObjectByName('trouser-leg');
    const trouserCuff = leg.getObjectByName('trouser-cuff');
    const shoe = leg.getObjectByName('shoe');
    assert.ok(trouserLeg && trouserCuff && shoe);

    const legBox = new THREE.Box3().setFromObject(trouserLeg);
    const cuffBox = new THREE.Box3().setFromObject(trouserCuff);
    const shoeBox = new THREE.Box3().setFromObject(shoe);

    // Cross-section X/Z strictly inset and non-coplanar (>= 0.015m per side to avoid acne/Z-fighting).
    const legSize = legBox.getSize(new THREE.Vector3());
    const cuffSize = cuffBox.getSize(new THREE.Vector3());
    const xHalfClearance = (legSize.x - cuffSize.x) / 2;
    const zHalfClearance = (legSize.z - cuffSize.z) / 2;
    assert.ok(xHalfClearance >= 0.015, `${legName} X clearance too small: ${xHalfClearance}`);
    assert.ok(zHalfClearance >= 0.015, `${legName} Z clearance too small: ${zHalfClearance}`);

    // Top and bottom faces are strictly non-coplanar.
    assert.ok(Math.abs(legBox.max.y - cuffBox.max.y) > 0.05, `${legName} top faces must not be coplanar`);
    assert.ok(Math.abs(legBox.min.y - cuffBox.min.y) > 0.05, `${legName} bottom faces must not be coplanar`);

    // Vertical overlap tightened below original 0.056m while keeping knee joint sealed.
    const verticalOverlap = cuffBox.max.y - legBox.min.y;
    assert.ok(verticalOverlap > 0.02 && verticalOverlap < 0.05, `${legName} vertical overlap expected in (0.02, 0.05), got ${verticalOverlap}`);

    // Cuff bottom stays strictly above shoe top (no coplanar bottom face with shoe).
    assert.ok(cuffBox.min.y - shoeBox.max.y >= 0.005, `${legName} cuff bottom must stay clear of shoe top`);
  }
});

test('WP-R22-PLAYER-RIM: zero PointLight introduced in character rig or source', () => {
  const player = makeBlockPerson();
  const lights = [];
  player.root.traverse((node) => {
    if (node.isLight || node.isPointLight) lights.push(node);
  });
  assert.equal(lights.length, 0, 'character rig must not contain any Light/PointLight');

  const src = fs.readFileSync(CHARACTER_SRC_PATH, 'utf8');
  assert.equal(/PointLight/.test(src), false, 'src/character.mjs must not reference PointLight');
});
