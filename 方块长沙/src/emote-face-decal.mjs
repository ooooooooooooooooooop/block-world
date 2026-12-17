import * as THREE from 'three';
import { FACE_PIXEL_GRIDS, sampleFaceFrame } from './social-emotes.mjs';

export const EMOTE_FACE_DECAL_SIZE = 8;
export const EMOTE_FACE_DECAL_BYTES_PER_TEXTURE = EMOTE_FACE_DECAL_SIZE * EMOTE_FACE_DECAL_SIZE * 4;
export const EMOTE_FACE_DECAL_CACHE_KEY = 'emote-face-decal-v1';

const EYE_INK_RGBA = Object.freeze([28, 30, 36, 255]);
const HEART_INK_RGBA = Object.freeze([232, 68, 92, 255]);
const MOUTH_INK_RGBA = Object.freeze([46, 36, 38, 255]);
const MOUTH_OPEN_RGBA = Object.freeze([212, 86, 82, 255]);

const EMOTE_FACE_VERTEX_PARS = /* glsl */ `
varying vec3 vEmoteLocalNormal;
varying vec2 vEmoteFaceUv;
`;

const EMOTE_FACE_VERTEX_BODY = /* glsl */ `
vEmoteLocalNormal = normal;
#ifdef USE_UV
  vEmoteFaceUv = uv;
#else
  vEmoteFaceUv = vec2(0.5);
#endif
`;

const EMOTE_FACE_FRAGMENT_PARS = /* glsl */ `
uniform sampler2D uEmoteFaceMap;
uniform float uEmoteFaceActive;
varying vec3 vEmoteLocalNormal;
varying vec2 vEmoteFaceUv;
`;

const EMOTE_FACE_FRAGMENT_BODY = /* glsl */ `
if (uEmoteFaceActive > 0.5 && vEmoteLocalNormal.z < -0.5) {
  vec2 emoteUv = vec2(vEmoteFaceUv.x, 1.0 - vEmoteFaceUv.y);
  vec4 emoteSample = texture2D(uEmoteFaceMap, emoteUv);
  diffuseColor.rgb = mix(diffuseColor.rgb, emoteSample.rgb, emoteSample.a);
}
`;

function writePixel(out, offset, rgba) {
  out[offset] = rgba[0];
  out[offset + 1] = rgba[1];
  out[offset + 2] = rgba[2];
  out[offset + 3] = rgba[3];
}

function sampleGridCell(grid, x, y) {
  const row = grid[y];
  return Boolean(row && row[x] === '#');
}

/**
 * Encodes `{ eyes, mouth }` from `sampleFaceFrame()` into an 8x8 RGBA byte buffer.
 */
export function encodeFaceFrameToRgba(frame, target = new Uint8Array(EMOTE_FACE_DECAL_BYTES_PER_TEXTURE)) {
  if (!(target instanceof Uint8Array) || target.length < EMOTE_FACE_DECAL_BYTES_PER_TEXTURE) {
    throw new TypeError(`Expected Uint8Array of length >= ${EMOTE_FACE_DECAL_BYTES_PER_TEXTURE}`);
  }
  target.fill(0);

  const eyeId = frame?.eyes;
  const mouthId = frame?.mouth;
  const eyesGrid = FACE_PIXEL_GRIDS.eyes[eyeId] ?? FACE_PIXEL_GRIDS.eyes.neutral;
  const mouthGrid = FACE_PIXEL_GRIDS.mouth[mouthId] ?? FACE_PIXEL_GRIDS.mouth.neutral;
  const eyeColor = eyeId === 'heart' ? HEART_INK_RGBA : EYE_INK_RGBA;
  const mouthColor = mouthId === 'open' || mouthId === 'grin' ? MOUTH_OPEN_RGBA : MOUTH_INK_RGBA;

  // Upper 4 rows: left eye in columns 0..3, right eye in columns 4..7.
  for (let y = 0; y < 4; y++) {
    const sy0 = y * 2;
    const sy1 = sy0 + 1;
    for (let x = 0; x < 4; x++) {
      const sx0 = x * 2;
      const sx1 = sx0 + 1;
      const lit =
        sampleGridCell(eyesGrid, sx0, sy0) ||
        sampleGridCell(eyesGrid, sx1, sy0) ||
        sampleGridCell(eyesGrid, sx0, sy1) ||
        sampleGridCell(eyesGrid, sx1, sy1);
      if (lit) {
        writePixel(target, (y * EMOTE_FACE_DECAL_SIZE + x) * 4, eyeColor);
        writePixel(target, (y * EMOTE_FACE_DECAL_SIZE + (x + 4)) * 4, eyeColor);
      }
    }
  }

  // Lower 4 rows: mouth across columns 0..7.
  for (let y = 4; y < 8; y++) {
    const sy0 = (y - 4) * 2;
    const sy1 = sy0 + 1;
    for (let x = 0; x < 8; x++) {
      const lit = sampleGridCell(mouthGrid, x, sy0) || sampleGridCell(mouthGrid, x, sy1);
      if (lit) {
        writePixel(target, (y * EMOTE_FACE_DECAL_SIZE + x) * 4, mouthColor);
      }
    }
  }

  return target;
}

function applyEmoteFaceShader(shader, uniforms) {
  if (!shader || typeof shader.vertexShader !== 'string' || typeof shader.fragmentShader !== 'string') {
    throw new TypeError('Shader object with vertexShader and fragmentShader strings is required');
  }
  shader.uniforms = Object.assign(shader.uniforms ?? {}, uniforms);

  if (!shader.vertexShader.includes('vEmoteLocalNormal')) {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${EMOTE_FACE_VERTEX_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${EMOTE_FACE_VERTEX_BODY}`);
  }
  if (!shader.fragmentShader.includes('uEmoteFaceActive')) {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${EMOTE_FACE_FRAGMENT_PARS}`)
      .replace('#include <map_fragment>', `#include <map_fragment>\n${EMOTE_FACE_FRAGMENT_BODY}`);
  }
  return shader;
}

/**
 * K2-compatible idempotent shader patch for front-facing 8x8 emote face decals.
 */
export function applyEmoteFaceDecal(material, uniforms = null) {
  if (!material || typeof material !== 'object') {
    throw new TypeError('Three.js Material instance is required');
  }

  const existing = material.userData?.emoteFaceHandle;
  if (existing?.applied && existing.uniforms) {
    if (uniforms) {
      if (uniforms.uEmoteFaceMap) existing.uniforms.uEmoteFaceMap.value = uniforms.uEmoteFaceMap.value;
      if (uniforms.uEmoteFaceActive) existing.uniforms.uEmoteFaceActive.value = uniforms.uEmoteFaceActive.value;
    }
    return existing.uniforms;
  }

  const resolvedUniforms = {
    uEmoteFaceMap: uniforms?.uEmoteFaceMap ?? { value: null },
    uEmoteFaceActive: uniforms?.uEmoteFaceActive ?? { value: 0 },
  };

  const origCompile = typeof material.onBeforeCompile === 'function' ? material.onBeforeCompile : null;
  const origCacheKey = typeof material.customProgramCacheKey === 'function' ? material.customProgramCacheKey : null;

  const handle = {
    applied: true,
    cacheKey: EMOTE_FACE_DECAL_CACHE_KEY,
    uniforms: resolvedUniforms,
    origCompile,
    origCacheKey,
  };

  const wrappedCompile = function onBeforeCompileEmoteFace(shader, renderer) {
    if (typeof handle.origCompile === 'function') {
      handle.origCompile.call(this, shader, renderer);
    }
    applyEmoteFaceShader(shader, handle.uniforms);
  };
  material.onBeforeCompile = wrappedCompile;

  material.customProgramCacheKey = function customProgramCacheKeyEmoteFace() {
    let baseKey = '';
    if (handle.origCacheKey) {
      const shouldRestoreCompile = handle.origCompile !== null && this.onBeforeCompile === wrappedCompile;
      if (shouldRestoreCompile) {
        this.onBeforeCompile = handle.origCompile;
      }
      try {
        baseKey = String(handle.origCacheKey.call(this) ?? '');
      } finally {
        if (shouldRestoreCompile) {
          this.onBeforeCompile = wrappedCompile;
        }
      }
    }
    return baseKey ? `${baseKey}|${EMOTE_FACE_DECAL_CACHE_KEY}` : EMOTE_FACE_DECAL_CACHE_KEY;
  };

  material.userData = material.userData ?? {};
  material.userData.emoteFaceHandle = handle;
  material.needsUpdate = true;
  return resolvedUniforms;
}

function createPooledFaceTexture() {
  const data = new Uint8Array(EMOTE_FACE_DECAL_BYTES_PER_TEXTURE);
  const texture = new THREE.DataTexture(
    data,
    EMOTE_FACE_DECAL_SIZE,
    EMOTE_FACE_DECAL_SIZE,
    THREE.RGBAFormat,
    THREE.UnsignedByteType
  );
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function resolveHeadMaterial(target) {
  if (!target || typeof target !== 'object') return null;
  if (target.isMaterial) return target;
  if (target.material && typeof target.material === 'object') {
    return Array.isArray(target.material) ? target.material[0] ?? null : target.material;
  }
  if (typeof target.onBeforeCompile === 'function' || target.userData !== undefined) {
    return target;
  }
  return null;
}

/**
 * Pooled 8x8 pixel-face decal manager for social emotes.
 * Uses K2 onBeforeCompile material patching (0 extra draw calls).
 */
export function createEmoteFaceDecals({ maxActive = 8 } = {}) {
  const poolLimit = Number.isFinite(maxActive) && maxActive > 0 ? Math.min(8, Math.floor(maxActive)) : 8;
  const actors = new Map();
  const active = new Map();
  const pooledTextures = [];
  const freePool = [];
  let disposed = false;

  function acquireTexture() {
    if (freePool.length > 0) {
      return freePool.pop();
    }
    if (pooledTextures.length < poolLimit) {
      const tex = createPooledFaceTexture();
      pooledTextures.push(tex);
      return tex;
    }
    return null;
  }

  function applyFrameToEntry(entry, frame) {
    if (frame.eyes === entry.lastEyes && frame.mouth === entry.lastMouth) {
      return;
    }
    encodeFaceFrameToRgba(frame, entry.texture.image.data);
    entry.texture.needsUpdate = true;
    entry.lastEyes = frame.eyes;
    entry.lastMouth = frame.mouth;
  }

  function attach(actorId, headMesh) {
    if (disposed || actorId === undefined || actorId === null || actorId === '') {
      return false;
    }
    const material = resolveHeadMaterial(headMesh);
    if (!material) return false;
    const uniforms = applyEmoteFaceDecal(material);
    actors.set(actorId, { actorId, material, uniforms });
    return true;
  }

  function play(actorId, emoteId, seed = 0) {
    if (disposed) return false;
    const actor = actors.get(actorId);
    if (!actor) return false;

    let entry = active.get(actorId);
    if (!entry) {
      const texture = acquireTexture();
      if (!texture) return false;
      entry = {
        actorId,
        texture,
        emoteId,
        seed,
        elapsedS: 0,
        lastEyes: null,
        lastMouth: null,
      };
      active.set(actorId, entry);
    } else {
      entry.emoteId = emoteId;
      entry.seed = seed;
      entry.elapsedS = 0;
      entry.lastEyes = null;
      entry.lastMouth = null;
    }

    actor.uniforms.uEmoteFaceMap.value = entry.texture;
    actor.uniforms.uEmoteFaceActive.value = 1;
    applyFrameToEntry(entry, sampleFaceFrame(emoteId, 0, seed));
    return true;
  }

  function update(dtSec) {
    if (disposed) return;
    const dt = Number.isFinite(dtSec) && dtSec > 0 ? dtSec : 0;
    for (const entry of active.values()) {
      entry.elapsedS += dt;
      const frame = sampleFaceFrame(entry.emoteId, entry.elapsedS, entry.seed);
      applyFrameToEntry(entry, frame);
    }
  }

  function stop(actorId) {
    const entry = active.get(actorId);
    if (!entry) return false;
    active.delete(actorId);
    freePool.push(entry.texture);

    const actor = actors.get(actorId);
    if (actor) {
      actor.uniforms.uEmoteFaceActive.value = 0;
      actor.uniforms.uEmoteFaceMap.value = null;
    }
    return true;
  }

  function evidence() {
    return {
      active: active.size,
      pooledTextures: pooledTextures.length,
      bytes: pooledTextures.length * EMOTE_FACE_DECAL_BYTES_PER_TEXTURE,
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const actorId of Array.from(active.keys())) {
      stop(actorId);
    }
    for (const tex of pooledTextures) {
      tex.dispose();
    }
    pooledTextures.length = 0;
    freePool.length = 0;
    active.clear();
    actors.clear();
  }

  return {
    attach,
    play,
    update,
    stop,
    evidence,
    dispose,
  };
}
