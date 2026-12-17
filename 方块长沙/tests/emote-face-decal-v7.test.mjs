import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import {
  EMOTE_FACE_DECAL_BYTES_PER_TEXTURE,
  EMOTE_FACE_DECAL_CACHE_KEY,
  EMOTE_FACE_DECAL_SIZE,
  applyEmoteFaceDecal,
  createEmoteFaceDecals,
  encodeFaceFrameToRgba,
} from '../src/emote-face-decal.mjs';
import { getEmote, sampleFaceFrame } from '../src/social-emotes.mjs';

function makeHeadMesh() {
  const geo = new THREE.BoxGeometry(0.165, 0.26, 0.181);
  const mat = new THREE.MeshStandardMaterial({ color: 0xe6be9e });
  return new THREE.Mesh(geo, mat);
}

test('pool limit, reuse after stop, and exact byte accounting', () => {
  const decals = createEmoteFaceDecals({ maxActive: 2 });
  assert.deepEqual(decals.evidence(), { active: 0, pooledTextures: 0, bytes: 0 });

  const h1 = makeHeadMesh();
  const h2 = makeHeadMesh();
  const h3 = makeHeadMesh();
  assert.equal(decals.attach('a1', h1), true);
  assert.equal(decals.attach('a2', h2), true);
  assert.equal(decals.attach('a3', h3.material), true);

  assert.equal(decals.play('a1', 'wave', 1), true);
  assert.equal(decals.play('a2', 'heart', 2), true);
  assert.deepEqual(decals.evidence(), {
    active: 2,
    pooledTextures: 2,
    bytes: EMOTE_FACE_DECAL_BYTES_PER_TEXTURE * 2,
  });
  assert.equal(decals.evidence().bytes, 8 * 8 * 4 * 2);

  // Pool is full (maxActive = 2): 3rd concurrent play must not exceed pool cap.
  assert.equal(decals.play('a3', 'clap', 3), false);
  assert.deepEqual(decals.evidence(), {
    active: 2,
    pooledTextures: 2,
    bytes: 8 * 8 * 4 * 2,
  });

  // Stop a1 -> active drops, pooled texture stays for reuse.
  assert.equal(decals.stop('a1'), true);
  assert.deepEqual(decals.evidence(), {
    active: 1,
    pooledTextures: 2,
    bytes: 8 * 8 * 4 * 2,
  });

  // a3 reuses the freed pooled texture without growing pooledTextures.
  assert.equal(decals.play('a3', 'clap', 3), true);
  assert.deepEqual(decals.evidence(), {
    active: 2,
    pooledTextures: 2,
    bytes: 8 * 8 * 4 * 2,
  });

  decals.dispose();
  assert.deepEqual(decals.evidence(), { active: 0, pooledTextures: 0, bytes: 0 });
  h1.geometry.dispose();
  h1.material.dispose();
  h2.geometry.dispose();
  h2.material.dispose();
  h3.geometry.dispose();
  h3.material.dispose();
});

test('stop restores inactive uniform state and clears texture binding', () => {
  const decals = createEmoteFaceDecals({ maxActive: 4 });
  const head = makeHeadMesh();
  decals.attach('player', head);

  const uniforms = head.material.userData.emoteFaceHandle.uniforms;
  assert.equal(uniforms.uEmoteFaceActive.value, 0);
  assert.equal(uniforms.uEmoteFaceMap.value, null);

  assert.equal(decals.play('player', 'heart', 7), true);
  assert.equal(uniforms.uEmoteFaceActive.value, 1);
  const tex = uniforms.uEmoteFaceMap.value;
  assert.ok(tex instanceof THREE.DataTexture);
  assert.equal(tex.minFilter, THREE.NearestFilter);
  assert.equal(tex.magFilter, THREE.NearestFilter);
  assert.equal(tex.colorSpace, THREE.SRGBColorSpace);
  assert.equal(tex.image.width, EMOTE_FACE_DECAL_SIZE);
  assert.equal(tex.image.height, EMOTE_FACE_DECAL_SIZE);

  assert.equal(decals.stop('player'), true);
  assert.equal(uniforms.uEmoteFaceActive.value, 0);
  assert.equal(uniforms.uEmoteFaceMap.value, null);

  decals.dispose();
  head.geometry.dispose();
  head.material.dispose();
});

test('update writes RGBA pixels matching sampleFaceFrame(emoteId, t, seed)', () => {
  const decals = createEmoteFaceDecals({ maxActive: 2 });
  const head = makeHeadMesh();
  decals.attach('npc-1', head);

  const emoteId = 'heart';
  const seed = 42;
  decals.play('npc-1', emoteId, seed);

  const tex = head.material.userData.emoteFaceHandle.uniforms.uEmoteFaceMap.value;
  const expectedT0 = encodeFaceFrameToRgba(sampleFaceFrame(emoteId, 0, seed));
  assert.deepEqual(tex.image.data, expectedT0);

  // Advance to 45% of durationS where heart emote transitions to 'heart' eyes + 'grin' mouth.
  const dt = getEmote(emoteId).durationS * 0.45;
  decals.update(dt);
  const expectedLater = encodeFaceFrameToRgba(sampleFaceFrame(emoteId, dt, seed));
  assert.deepEqual(tex.image.data, expectedLater);
  assert.notDeepEqual(expectedLater, expectedT0);

  decals.dispose();
  head.geometry.dispose();
  head.material.dispose();
});

test('K2 shader patch is idempotent, chains prior hooks, and targets front normal', () => {
  let priorCompileCalled = 0;
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff });
  mat.customProgramCacheKey = () => 'base-skin-key';
  mat.onBeforeCompile = (shader) => {
    priorCompileCalled += 1;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      '#include <common>\n// prior-hook'
    );
  };

  applyEmoteFaceDecal(mat);
  applyEmoteFaceDecal(mat);

  assert.equal(mat.customProgramCacheKey(), `base-skin-key|${EMOTE_FACE_DECAL_CACHE_KEY}`);

  const mockShader = {
    uniforms: {},
    vertexShader: '#include <common>\nvoid main() {\n#include <begin_vertex>\n}',
    fragmentShader: '#include <common>\nvoid main() {\n#include <map_fragment>\n}',
  };
  mat.onBeforeCompile(mockShader, null);
  assert.equal(priorCompileCalled, 1);
  assert.ok(mockShader.fragmentShader.includes('// prior-hook'));
  assert.ok(mockShader.fragmentShader.includes('uEmoteFaceActive > 0.5 && vEmoteLocalNormal.z < -0.5'));
  assert.ok(mockShader.vertexShader.includes('vEmoteLocalNormal = normal;'));

  mat.dispose();
});

test('source contains no requestAnimationFrame or new PointLight', () => {
  const src = readFileSync(resolve(process.cwd(), 'src/emote-face-decal.mjs'), 'utf8');
  assert.equal(src.includes('requestAnimationFrame'), false);
  assert.equal(/new\s+(?:THREE\.)?PointLight\b/.test(src), false);
});
