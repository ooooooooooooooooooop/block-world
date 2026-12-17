import * as THREE from 'three';

export const MATERIAL_GRAIN_VERSION = 1;
export const GRAIN_TEXTURE_SIZE = 64;
export const GRAIN_PROGRAM_CACHE_KEY = 'material-grain-v1';

export const GRAIN_KINDS = Object.freeze(['asphalt', 'earth', 'sand', 'grass', 'stone', 'gravel']);

const QUALITY_TIERS = new Set(['low', 'medium', 'high', 'ultra']);

const DEFAULT_ON_BEFORE_COMPILE = THREE.Material.prototype.onBeforeCompile;
const DEFAULT_CUSTOM_PROGRAM_CACHE_KEY = THREE.Material.prototype.customProgramCacheKey;

const EXCLUDED_COARSE_SURFACES = new Set([
  'built',
  'yard',
  'landuse',
  'crop',
  'facade',
  'glass',
  'stone-facade',
  'buildingatlas',
  'buildingroles',
  'water',
  'roof-tile',
  'roof-rod',
  'brick',
  'wood',
  'bark',
  'leaf',
  'iron',
  'cloth',
  'hair',
  'leather',
  'skin',
  'soffit',
  'glow',
  'flat',
]);

const ROAD_SURFACE_TO_GRAIN = Object.freeze({
  asphalt: 'asphalt',
  gravel: 'gravel',
  fine_gravel: 'gravel',
  compacted: 'gravel',
  dirt: 'earth',
  earth: 'earth',
  ground: 'earth',
  unpaved: 'earth',
  sand: 'sand',
  grass: 'grass',
  concrete: 'stone',
  'concrete:plates': 'stone',
  paved: 'stone',
  paving: 'stone',
  paving_stones: 'stone',
  sett: 'stone',
  cobblestone: 'stone',
  stone: 'stone',
  kerb: 'stone',
  revetment: 'stone',
});

const LAND_SURFACE_TO_GRAIN = Object.freeze({
  asphalt: 'asphalt',
  gravel: 'gravel',
  fine_gravel: 'gravel',
  compacted: 'gravel',
  dirt: 'earth',
  earth: 'earth',
  ground: 'earth',
  unpaved: 'earth',
  sand: 'sand',
  grass: 'grass',
  meadow: 'grass',
  grassland: 'grass',
  greenfield: 'grass',
  recreation_ground: 'grass',
  wood: 'grass',
  forest: 'grass',
  trees: 'grass',
  concrete: 'stone',
  'concrete:plates': 'stone',
  paved: 'stone',
  paving: 'stone',
  paving_stones: 'stone',
  sett: 'stone',
  cobblestone: 'stone',
  stone: 'stone',
  kerb: 'stone',
  revetment: 'stone',
});

const PIXEL_SURFACE_TO_GRAIN = Object.freeze({
  asphalt: 'asphalt',
  earth: 'earth',
  sand: 'sand',
  grass: 'grass',
  stone: 'stone',
  kerb: 'stone',
  revetment: 'stone',
  paving: 'stone',
  gravel: 'gravel',
});

// Per-kind shader tuning:
// x: primary frequency (1 / tileMeters; 4.0..7.5m -> 0.06..0.12m/texel on 64x64)
// y: secondary frequency (1 / tileMeters; 9.5..15.5m -> 0.15..0.24m/texel on 64x64)
// z: fine-to-medium weight (0..1)
// w: linear brightness modulation scale (<= 0.12 so amplitude=1 stays within +-12%)
const GRAIN_KIND_PARAMS = Object.freeze({
  asphalt: [1 / 4.2, 1 / 10.7, 0.72, 0.10],
  earth:   [1 / 5.4, 1 / 13.1, 0.48, 0.11],
  sand:    [1 / 4.0, 1 / 11.3, 0.65, 0.08],
  grass:   [1 / 4.8, 1 / 12.7, 0.56, 0.10],
  stone:   [1 / 4.6, 1 / 11.9, 0.62, 0.10],
  gravel:  [1 / 4.4, 1 / 10.3, 0.68, 0.12],
});

function clamp01(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

function normalizeToken(value) {
  if (typeof value !== 'string') return '';
  return value.trim().toLowerCase();
}

function hashCompileSource(source) {
  const text = String(source ?? '');
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Resolve a physical micro-grain kind from explicit surface metadata.
 * Coarse classifications (built/yard/landuse) and untagged surfaces always return null.
 */
export function grainKindForSurface({ roadSurface, landSurface, pixelSurface, sourceTagged } = {}) {
  if (sourceTagged !== true) return null;

  const road = normalizeToken(roadSurface);
  const land = normalizeToken(landSurface);
  const pixel = normalizeToken(pixelSurface);

  if (road) {
    if (EXCLUDED_COARSE_SURFACES.has(road)) return null;
    return ROAD_SURFACE_TO_GRAIN[road] ?? null;
  }
  if (land) {
    if (EXCLUDED_COARSE_SURFACES.has(land)) return null;
    return LAND_SURFACE_TO_GRAIN[land] ?? null;
  }
  if (pixel) {
    if (EXCLUDED_COARSE_SURFACES.has(pixel)) return null;
    return PIXEL_SURFACE_TO_GRAIN[pixel] ?? null;
  }
  return null;
}

/**
 * Deterministic aperiodic 64x64 RGBA noise bytes (4 uncorrelated channels).
 */
export function createGrainNoiseData(size = GRAIN_TEXTURE_SIZE) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const baseIdx = (y * size + x) * 4;
      for (let c = 0; c < 4; c++) {
        let h = Math.imul(x + 17 + c * 59, 0x27d4eb2d) ^ Math.imul(y + 31 + c * 83, 0x165667b1);
        h ^= c * 0x9e3779b9;
        h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
        h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
        h ^= h >>> 16;
        data[baseIdx + c] = h & 0xff;
      }
    }
  }
  return data;
}

export function createGrainNoiseTexture(size = GRAIN_TEXTURE_SIZE) {
  const data = createGrainNoiseData(size);
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

const GRAIN_VERTEX_PARS = /* glsl */`
varying vec3 vMaterialGrainWorldPos;
varying vec3 vMaterialGrainWorldNormal;
`;

const GRAIN_VERTEX_BODY = /* glsl */`
vec4 grainLocalPos = vec4(transformed, 1.0);
vec3 grainLocalNormal = objectNormal;
#ifdef USE_BATCHING
  grainLocalPos = batchingMatrix * grainLocalPos;
  grainLocalNormal = mat3(batchingMatrix) * grainLocalNormal;
#endif
#ifdef USE_INSTANCING
  grainLocalPos = instanceMatrix * grainLocalPos;
  grainLocalNormal = mat3(instanceMatrix) * grainLocalNormal;
#endif
vMaterialGrainWorldPos = (modelMatrix * grainLocalPos).xyz;
vMaterialGrainWorldNormal = normalize(mat3(modelMatrix) * grainLocalNormal);
`;

const GRAIN_FRAGMENT_PARS = /* glsl */`
uniform sampler2D uMaterialGrainTex;
uniform float uMaterialGrainAmplitude;
uniform vec3 uMaterialGrainSunDir;
uniform vec4 uMaterialGrainParams;
varying vec3 vMaterialGrainWorldPos;
varying vec3 vMaterialGrainWorldNormal;

float evalMaterialGrain(vec3 worldPos, vec3 worldNormal, vec4 params, vec3 sunDir) {
  vec3 n = normalize(worldNormal);
  vec3 absN = abs(n);
  vec2 coord = absN.y >= 0.5
    ? worldPos.xz
    : (absN.x >= absN.z ? worldPos.zy : worldPos.xy);

  // Screen-space derivative LOD fade prevents sub-pixel aliasing and TAA shimmer.
  vec2 fw = fwidth(coord);
  float pixelSpan = max(fw.x, fw.y);
  float lodFade = 1.0 - smoothstep(0.18, 0.75, pixelSpan);
  if (lodFade <= 0.001) return 0.0;

  // Dual incommensurate + rotated frequencies eliminate any 64x64 repeat pattern.
  vec2 uv1 = coord * params.x;
  vec2 rotCoord = vec2(
    coord.x * 0.7986355 - coord.y * 0.6018150,
    coord.x * 0.6018150 + coord.y * 0.7986355
  );
  vec2 uv2 = rotCoord * params.y + vec2(0.37, 0.61);

  vec4 s1 = texture2D(uMaterialGrainTex, uv1);
  vec4 s2 = texture2D(uMaterialGrainTex, uv2);

  float fine = (s1.r - 0.5) * 0.68 + (s1.b - 0.5) * 0.32;
  float medium = (s2.g - 0.5) * 0.72 + (s2.a - 0.5) * 0.28;
  float combined = mix(medium, fine, params.z) * 2.0;

  // Subtle sun-incidence micro-catch without shifting mean luminance.
  float sunCatch = 0.85 + 0.15 * clamp(dot(n, normalize(sunDir)), 0.0, 1.0);
  return clamp(combined * sunCatch * lodFade, -1.0, 1.0);
}
`;

const GRAIN_FRAGMENT_BODY = /* glsl */`
if (uMaterialGrainAmplitude > 0.0001) {
  float grainCamDist = length(cameraPosition - vMaterialGrainWorldPos);
  float grainDistFade = 1.0 - smoothstep(40.0, 140.0, grainCamDist);
  if (grainDistFade > 0.001) {
    float grainVal = evalMaterialGrain(
      vMaterialGrainWorldPos,
      vMaterialGrainWorldNormal,
      uMaterialGrainParams,
      uMaterialGrainSunDir
    );
    float grainMod = 1.0 + grainVal * uMaterialGrainParams.w * uMaterialGrainAmplitude * grainDistFade;
    diffuseColor.rgb *= clamp(grainMod, 0.88, 1.12);
  }
}
`;

let nextInstanceId = 1;

export function createMaterialGrain({ quality = 'high' } = {}) {
  const resolvedQuality = QUALITY_TIERS.has(quality) ? quality : 'high';
  const instanceId = nextInstanceId++;
  const noiseTexture = createGrainNoiseTexture(GRAIN_TEXTURE_SIZE);
  const sunDir = new THREE.Vector3(0.45, 0.82, 0.35).normalize();

  const sharedUniforms = {
    uMaterialGrainTex: { value: noiseTexture },
    uMaterialGrainAmplitude: { value: 0.0 },
    uMaterialGrainSunDir: { value: sunDir },
  };

  const appliedMaterials = new Set();
  const kindsApplied = new Set();
  let disposed = false;

  function applyToShader(shader, kindParamsUniform) {
    if (!shader || typeof shader.vertexShader !== 'string' || typeof shader.fragmentShader !== 'string') {
      throw new TypeError('Shader object with vertexShader and fragmentShader strings is required');
    }
    shader.uniforms = Object.assign(shader.uniforms ?? {}, sharedUniforms, {
      uMaterialGrainParams: kindParamsUniform,
    });

    if (!shader.vertexShader.includes('vMaterialGrainWorldPos')) {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${GRAIN_VERTEX_PARS}`)
        .replace('#include <project_vertex>', `#include <project_vertex>\n${GRAIN_VERTEX_BODY}`);
    }
    if (!shader.fragmentShader.includes('evalMaterialGrain')) {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${GRAIN_FRAGMENT_PARS}`)
        .replace('#include <map_fragment>', `#include <map_fragment>\n${GRAIN_FRAGMENT_BODY}`);
    }
    return shader;
  }

  function apply(material, kind) {
    if (disposed) return material;
    if (!material || typeof material !== 'object') {
      throw new TypeError('Three.js Material instance is required');
    }
    if (!kind || !Object.hasOwn(GRAIN_KIND_PARAMS, kind)) {
      return material;
    }

    const params = GRAIN_KIND_PARAMS[kind];
    const existingHandle = material.userData?.materialGrainHandle;
    if (existingHandle?.applied && existingHandle.instanceId === instanceId) {
      existingHandle.kind = kind;
      existingHandle.paramsUniform.value.set(params[0], params[1], params[2], params[3]);
      material.userData.materialGrainKind = kind;
      kindsApplied.add(kind);
      return material;
    }

    const paramsUniform = { value: new THREE.Vector4(params[0], params[1], params[2], params[3]) };
    const origCompile = material.onBeforeCompile;
    const origCacheKey = material.customProgramCacheKey;
    const hasCustomCacheKey =
      typeof origCacheKey === 'function' && origCacheKey !== DEFAULT_CUSTOM_PROGRAM_CACHE_KEY;
    const hasCustomCompile =
      typeof origCompile === 'function' && origCompile !== DEFAULT_ON_BEFORE_COMPILE;
    const origObcHash = hasCustomCompile ? hashCompileSource(origCompile.toString()) : '';
    const origCompileKey = origObcHash ? `obc:${origObcHash}` : '';

    const handle = {
      version: MATERIAL_GRAIN_VERSION,
      applied: true,
      instanceId,
      kind,
      programCacheKey: GRAIN_PROGRAM_CACHE_KEY,
      paramsUniform,
      origCompile: typeof origCompile === 'function' ? origCompile : null,
      origCacheKey: hasCustomCacheKey ? origCacheKey : null,
      origCompileKey,
    };

    const wrappedCompile = function onBeforeCompileMaterialGrain(shader, renderer) {
      if (typeof handle.origCompile === 'function') {
        handle.origCompile.call(this, shader, renderer);
      }
      applyToShader(shader, handle.paramsUniform);
    };
    material.onBeforeCompile = wrappedCompile;

    material.customProgramCacheKey = function customProgramCacheKeyMaterialGrain() {
      let customBase = '';
      if (handle.origCacheKey) {
        const shouldRestoreCompile =
          handle.origCompile !== null && this.onBeforeCompile === wrappedCompile;
        if (shouldRestoreCompile) {
          this.onBeforeCompile = handle.origCompile;
        }
        try {
          customBase = String(handle.origCacheKey.call(this) ?? '');
        } finally {
          if (shouldRestoreCompile) {
            this.onBeforeCompile = wrappedCompile;
          }
        }
      }
      const parts = [];
      if (customBase) parts.push(customBase);
      if (handle.origCompileKey) parts.push(handle.origCompileKey);
      parts.push(handle.programCacheKey);
      return parts.join('|');
    };

    material.userData = {
      ...(material.userData ?? {}),
      materialGrainApplied: true,
      materialGrainKind: kind,
      materialGrainHandle: handle,
    };

    appliedMaterials.add(material);
    kindsApplied.add(kind);
    return material;
  }

  function setAmplitude(a) {
    sharedUniforms.uMaterialGrainAmplitude.value = clamp01(a);
  }

  function setSun(dirVec3) {
    if (!dirVec3 || typeof dirVec3 !== 'object') return;
    const x = Number(dirVec3.x);
    const y = Number(dirVec3.y);
    const z = Number(dirVec3.z);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
    if (x * x + y * y + z * z <= 1e-8) return;
    sunDir.set(x, y, z).normalize();
  }

  function evidence() {
    return {
      version: MATERIAL_GRAIN_VERSION,
      quality: resolvedQuality,
      amplitude: sharedUniforms.uMaterialGrainAmplitude.value,
      sunDirection: [sunDir.x, sunDir.y, sunDir.z],
      appliedCount: appliedMaterials.size,
      kindsApplied: [...kindsApplied],
      textureSize: GRAIN_TEXTURE_SIZE,
      textureCount: 1,
      allocatedBytes: GRAIN_TEXTURE_SIZE * GRAIN_TEXTURE_SIZE * 4,
      programCacheKey: GRAIN_PROGRAM_CACHE_KEY,
      disposed,
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    noiseTexture.dispose();
    appliedMaterials.clear();
    kindsApplied.clear();
  }

  return {
    apply,
    setAmplitude,
    setSun,
    evidence,
    dispose,
  };
}
