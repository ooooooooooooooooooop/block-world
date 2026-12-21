import * as THREE from 'three';

export const VOXEL_GRAMMAR_VERSION = 1;
export const VOXEL_SHADER_VARIANT_BUDGET = 6;
export const VOXEL_STRENGTH_MODES = Object.freeze(['subtle', 'crisp', 'crisp-far']);
export const VOXEL_FADE_END_MIN_METERS = 40.0;
export const VOXEL_FADE_END_MAX_METERS = 600.0;
// Below this projected grid step (pixels per voxel cell) the grid edge weight
// decays linearly to 0 to prevent distant moire patterns.
export const VOXEL_EDGE_MIN_PROJECTION_PX = 3.0;
export const VOXEL_QUALITY_TIERS = Object.freeze(['low', 'medium', 'high', 'ultra']);
export const VOXEL_PALETTE_PROFILES = Object.freeze(['day-c1', 'night-c2', 'dusk']);

// Tracked shader program variants owned by this library (must stay <= VOXEL_SHADER_VARIANT_BUDGET).
// Strength modes ('subtle' vs 'crisp') are uniform-driven and share one program key.
export const VOXEL_SHADER_VARIANTS = Object.freeze([
  'voxel-edge-standard-v1',
  'voxel-edge-instanced-v1',
  'voxel-edge-neon-standard-v1',
  'voxel-dual-scale-ao-v1',
]);

export const VOXEL_EDGE_PRESETS = Object.freeze({
  subtle: Object.freeze({
    edgeWidthMeters: 0.11,
    bevelStrength: 0.14,
    creaseDarken: 0.16,
    bevelTint: '#fff7eb',
    gridStepMeters: 1.0,
    fadeEndMeters: 420.0,
  }),
  crisp: Object.freeze({
    edgeWidthMeters: 0.16,
    bevelStrength: 0.28,
    creaseDarken: 0.30,
    bevelTint: '#ffffff',
    gridStepMeters: 1.0,
    fadeEndMeters: 460.0,
  }),
  // Long-range crisp edges: still uniform-driven on the same program cache key.
  'crisp-far': Object.freeze({
    edgeWidthMeters: 0.20,
    bevelStrength: 0.34,
    creaseDarken: 0.36,
    bevelTint: '#ffffff',
    gridStepMeters: 1.0,
    fadeEndMeters: 600.0,
  }),
});

const PALETTE_SPECS = Object.freeze({
  'day-c1': Object.freeze({
    wallBase: '#ecebe4',
    wallSecondary: '#d4dae0',
    glassTint: '#7ec4cc',
    glassContrast: 0.38,
    mullionTint: '#eef2f5',
    skyBounce: '#a8d4f0',
    shadowLift: 0.14,
    neonSpillStrength: 0.0,
    neonPrimary: '#d946ef',
    neonSecondary: '#22d3ee',
  }),
  'night-c2': Object.freeze({
    wallBase: '#253042',
    wallSecondary: '#1d2636',
    glassTint: '#1e3a4c',
    glassContrast: 0.56,
    mullionTint: '#4b5d78',
    skyBounce: '#283b5c',
    shadowLift: 0.18,
    neonSpillStrength: 0.62,
    neonPrimary: '#d946ef',
    neonSecondary: '#22d3ee',
  }),
  dusk: Object.freeze({
    wallBase: '#9ea6b2',
    wallSecondary: '#798598',
    glassTint: '#4f7f96',
    glassContrast: 0.46,
    mullionTint: '#b9c4d1',
    skyBounce: '#7896be',
    shadowLift: 0.16,
    neonSpillStrength: 0.24,
    neonPrimary: '#d946ef',
    neonSecondary: '#22d3ee',
  }),
});

const PROFILE_ALIASES = Object.freeze({
  'day-c1': 'day-c1',
  'morning-c1': 'day-c1',
  c1: 'day-c1',
  day: 'day-c1',
  'night-c2': 'night-c2',
  'midnight-c2': 'night-c2',
  c2: 'night-c2',
  night: 'night-c2',
  dusk: 'dusk',
});

const QUALITY_AO_SCALES = Object.freeze({
  low: Object.freeze({ enabled: false, strength: 0.0, sliceCount: 1, tapCount: 2, maxUvTexels: 24 }),
  medium: Object.freeze({ enabled: true, strength: 0.48, sliceCount: 1, tapCount: 2, maxUvTexels: 36 }),
  high: Object.freeze({ enabled: true, strength: 0.66, sliceCount: 2, tapCount: 3, maxUvTexels: 56 }),
  ultra: Object.freeze({ enabled: true, strength: 0.78, sliceCount: 2, tapCount: 4, maxUvTexels: 72 }),
});

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / Math.max(edge1 - edge0, 1e-6), 0, 1);
  return t * t * (3 - 2 * t);
}

// Pure CPU mirror of the GLSL voxelGridPxFade term: linear ramp 0 -> 1 as the
// projected grid step grows from 0 px to minProjectionPx (3 px), then 1.
export function computeVoxelEdgeProjectionFade(gridStepPx, minProjectionPx = VOXEL_EDGE_MIN_PROJECTION_PX) {
  const limit = Number.isFinite(Number(minProjectionPx)) && Number(minProjectionPx) > 1e-6
    ? Number(minProjectionPx)
    : VOXEL_EDGE_MIN_PROJECTION_PX;
  const px = Number(gridStepPx);
  if (!Number.isFinite(px)) return 1.0;
  return clamp(px / limit, 0.0, 1.0);
}

function toColor(input, fallbackHex) {
  if (input instanceof THREE.Color) return input.clone();
  if (typeof input === 'number' && Number.isFinite(input)) return new THREE.Color(input);
  if (typeof input === 'string' && input.trim()) return new THREE.Color(input.trim());
  return new THREE.Color(fallbackHex);
}

function finiteNumber(value, fallback, min, max) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return clamp(num, min, max);
}

const DEFAULT_ON_BEFORE_COMPILE = THREE.Material.prototype.onBeforeCompile;
const DEFAULT_CUSTOM_PROGRAM_CACHE_KEY = THREE.Material.prototype.customProgramCacheKey;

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

function syncVoxelEdgeUniforms(targetUniforms, sourceUniforms) {
  targetUniforms.uVoxelEdgeWidth.value = sourceUniforms.uVoxelEdgeWidth.value;
  targetUniforms.uVoxelBevelStrength.value = sourceUniforms.uVoxelBevelStrength.value;
  targetUniforms.uVoxelCreaseDarken.value = sourceUniforms.uVoxelCreaseDarken.value;
  if (
    targetUniforms.uVoxelBevelTint.value instanceof THREE.Color
    && sourceUniforms.uVoxelBevelTint.value instanceof THREE.Color
  ) {
    targetUniforms.uVoxelBevelTint.value.copy(sourceUniforms.uVoxelBevelTint.value);
  } else {
    targetUniforms.uVoxelBevelTint.value = sourceUniforms.uVoxelBevelTint.value;
  }
  targetUniforms.uVoxelGridStep.value = sourceUniforms.uVoxelGridStep.value;
  targetUniforms.uVoxelFadeEnd.value = sourceUniforms.uVoxelFadeEnd.value;
}

// ---------------------------------------------------------------------------
// 1. Voxel Bevel Edge & Concave Crease Shading (WebGL2 GLSL, zero reserved words)
// ---------------------------------------------------------------------------

const VOXEL_EDGE_VERTEX_PARS = /* glsl */`
varying vec3 vVoxelWorldPos;
varying vec3 vVoxelWorldNormal;
`;

const VOXEL_EDGE_VERTEX_BODY = /* glsl */`
vec4 voxelLocalPos = vec4(transformed, 1.0);
vec3 voxelLocalNormal = objectNormal;
#ifdef USE_INSTANCING
  voxelLocalPos = instanceMatrix * voxelLocalPos;
  voxelLocalNormal = mat3(instanceMatrix) * voxelLocalNormal;
#endif
vVoxelWorldPos = (modelMatrix * voxelLocalPos).xyz;
vVoxelWorldNormal = normalize(mat3(modelMatrix) * voxelLocalNormal);
`;

const VOXEL_EDGE_FRAGMENT_PARS = /* glsl */`
uniform float uVoxelEdgeWidth;
uniform float uVoxelBevelStrength;
uniform float uVoxelCreaseDarken;
uniform vec3 uVoxelBevelTint;
uniform float uVoxelGridStep;
uniform float uVoxelFadeEnd;
varying vec3 vVoxelWorldPos;
varying vec3 vVoxelWorldNormal;

vec2 evalVoxelEdgeCrease(vec3 worldPos, vec3 worldNormal, float edgeWidth, float gridStep) {
  vec3 n = normalize(worldNormal);
  vec3 absN = abs(n);
  float stepSafe = max(gridStep, 0.25);
  vec3 gridCoord = worldPos / stepSafe;
  vec3 gridFrac = abs(fract(gridCoord + 0.5) - 0.5);
  vec3 fw = max(fwidth(gridCoord), vec3(1e-4));

  float halfWidth = clamp(edgeWidth / stepSafe, 0.02, 0.35);
  vec3 axisEdge = 1.0 - smoothstep(halfWidth - fw * 0.75, halfWidth + fw * 1.25, gridFrac);
  vec3 aaAtten = 1.0 - smoothstep(0.18, 0.58, fw);
  axisEdge *= aaAtten;
  // Screen-derivative adaptive fade: when the projected voxel grid step drops
  // below 3 px, linearly attenuate the grid edge weight to 0 (anti-moire).
  float voxelGridPx = 1.0 / max(max(fw.x, fw.y), fw.z);
  float voxelGridPxFade = clamp(voxelGridPx / 3.0, 0.0, 1.0);

  vec3 planeMask = 1.0 - smoothstep(0.55, 0.85, absN);
  float gridBevel = max(max(axisEdge.x * planeMask.x, axisEdge.y * planeMask.y), axisEdge.z * planeMask.z);
  gridBevel *= voxelGridPxFade;

  vec3 dPdx = dFdx(worldPos);
  vec3 dPdy = dFdy(worldPos);
  vec3 dNdx = dFdx(n);
  vec3 dNdy = dFdy(n);
  float pixelSpan = max(length(dPdx) + length(dPdy), 1e-4);
  float signedCurv = (dot(dNdx, dPdx) + dot(dNdy, dPdy)) / pixelSpan;

  float cornerBevel = smoothstep(0.08, 0.55, signedCurv);
  float cornerCrease = smoothstep(0.08, 0.55, -signedCurv);
  float baseSeam = axisEdge.y * (1.0 - smoothstep(0.25, 0.75, absN.y)) * (1.0 - smoothstep(0.0, 2.2, max(worldPos.y, 0.0)));

  float bevelMask = clamp(max(gridBevel * 0.65, cornerBevel), 0.0, 1.0);
  float creaseMask = clamp(max(cornerCrease, baseSeam * 0.72), 0.0, 1.0);
  return vec2(bevelMask, creaseMask);
}
`;

const VOXEL_EDGE_FRAGMENT_BODY = /* glsl */`
{
  vec2 voxelEdgeCrease = evalVoxelEdgeCrease(vVoxelWorldPos, vVoxelWorldNormal, uVoxelEdgeWidth, uVoxelGridStep);
  float voxelCamDist = length(cameraPosition - vVoxelWorldPos);
  float voxelDistFade = 1.0 - smoothstep(uVoxelFadeEnd * 0.55, max(uVoxelFadeEnd, 1.0), voxelCamDist);
  float voxelBevel = voxelEdgeCrease.x * uVoxelBevelStrength * voxelDistFade;
  float voxelCrease = voxelEdgeCrease.y * uVoxelCreaseDarken * voxelDistFade;
  #ifdef CITY_FACADE_VOXEL_MASK
  voxelBevel *= cityVoxelGridMask;
  voxelCrease *= cityVoxelGridMask;
  #endif

  reflectedLight.indirectDiffuse *= (1.0 - voxelCrease);
  reflectedLight.directDiffuse *= (1.0 - 0.55 * voxelCrease);

  float skyCatch = 0.35 + 0.65 * clamp(vVoxelWorldNormal.y * 0.5 + 0.5, 0.0, 1.0);
  reflectedLight.indirectDiffuse += uVoxelBevelTint * voxelBevel * skyCatch * 0.45;
  reflectedLight.directDiffuse *= (1.0 + voxelBevel * 0.35);
}
`;

export function createVoxelEdgeShaderPatch({
  strengthMode = 'subtle',
  edgeWidthMeters,
  bevelTint,
  creaseDarken,
  bevelStrength,
  gridStepMeters,
  fadeEndMeters,
  instanced = false,
} = {}) {
  if (!VOXEL_STRENGTH_MODES.includes(strengthMode)) {
    throw new RangeError(`Unsupported voxel edge strengthMode: ${strengthMode}`);
  }
  const preset = VOXEL_EDGE_PRESETS[strengthMode];
  const resolvedEdgeWidth = finiteNumber(edgeWidthMeters, preset.edgeWidthMeters, 0.02, 0.8);
  const resolvedBevelStrength = finiteNumber(bevelStrength, preset.bevelStrength, 0.0, 0.85);
  const resolvedCreaseDarken = finiteNumber(creaseDarken, preset.creaseDarken, 0.0, 0.75);
  const resolvedGridStep = finiteNumber(gridStepMeters, preset.gridStepMeters, 0.25, 8.0);
  const resolvedFadeEnd = finiteNumber(
    fadeEndMeters,
    preset.fadeEndMeters,
    VOXEL_FADE_END_MIN_METERS,
    VOXEL_FADE_END_MAX_METERS,
  );
  const resolvedTint = toColor(bevelTint, preset.bevelTint);

  const uniforms = {
    uVoxelEdgeWidth: { value: resolvedEdgeWidth },
    uVoxelBevelStrength: { value: resolvedBevelStrength },
    uVoxelCreaseDarken: { value: resolvedCreaseDarken },
    uVoxelBevelTint: { value: resolvedTint },
    uVoxelGridStep: { value: resolvedGridStep },
    uVoxelFadeEnd: { value: resolvedFadeEnd },
  };

  // Uniform-driven: 'subtle' and 'crisp' share the exact same programCacheKey.
  const programCacheKey = instanced ? VOXEL_SHADER_VARIANTS[1] : VOXEL_SHADER_VARIANTS[0];

  function applyToShader(shader) {
    if (!shader || typeof shader.vertexShader !== 'string' || typeof shader.fragmentShader !== 'string') {
      throw new TypeError('Shader object with vertexShader and fragmentShader strings is required');
    }
    shader.uniforms = Object.assign(shader.uniforms ?? {}, uniforms);

    if (!shader.vertexShader.includes('vVoxelWorldPos')) {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${VOXEL_EDGE_VERTEX_PARS}`)
        .replace('#include <project_vertex>', `#include <project_vertex>\n${VOXEL_EDGE_VERTEX_BODY}`);
    }
    if (!shader.fragmentShader.includes('evalVoxelEdgeCrease')) {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${VOXEL_EDGE_FRAGMENT_PARS}`)
        .replace('#include <aomap_fragment>', `#include <aomap_fragment>\n${VOXEL_EDGE_FRAGMENT_BODY}`);
    }
    return shader;
  }

  function applyToMaterial(material) {
    if (!material || typeof material !== 'object') {
      throw new TypeError('Three.js Material instance is required');
    }

    const existingHandle = material.userData?.voxelEdgeHandle;
    if (existingHandle?.applied && existingHandle.uniforms) {
      syncVoxelEdgeUniforms(existingHandle.uniforms, uniforms);
      existingHandle.strengthMode = strengthMode;
      material.userData.voxelEdgeStrengthMode = strengthMode;
      return material;
    }

    const origCompile = material.onBeforeCompile;
    const origCacheKey = material.customProgramCacheKey;
    const hasCustomCacheKey =
      typeof origCacheKey === 'function' && origCacheKey !== DEFAULT_CUSTOM_PROGRAM_CACHE_KEY;
    const hasCustomCompile =
      typeof origCompile === 'function' && origCompile !== DEFAULT_ON_BEFORE_COMPILE;
    const origObcHash = hasCustomCompile ? hashCompileSource(origCompile.toString()) : '';
    const origCompileKey = origObcHash ? `obc:${origObcHash}` : '';

    const handle = {
      version: VOXEL_GRAMMAR_VERSION,
      applied: true,
      programCacheKey,
      strengthMode,
      uniforms,
      origCompile: typeof origCompile === 'function' ? origCompile : null,
      origCacheKey: hasCustomCacheKey ? origCacheKey : null,
      origObcHash,
      origCompileKey,
    };

    const baseBatchable = !hasCustomCompile || material.userData?.renderPageBatchable === true;
    const wrappedCompile = function onBeforeCompileVoxelEdge(shader, renderer) {
      if (typeof handle.origCompile === 'function') {
        handle.origCompile.call(this, shader, renderer);
      }
      applyToShader(shader);
    };
    material.onBeforeCompile = wrappedCompile;

    material.customProgramCacheKey = function customProgramCacheKeyVoxelEdge() {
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
      voxelEdgeApplied: true,
      voxelEdgeHandle: handle,
      voxelEdgeUniforms: handle.uniforms,
      voxelEdgeStrengthMode: strengthMode,
      voxelEdgeProgramKey: handle.programCacheKey,
      renderPageBatchable: baseBatchable,
    };
    return material;
  }

  let activeMode = strengthMode;

  function setStrengthMode(nextMode) {
    if (!VOXEL_STRENGTH_MODES.includes(nextMode)) {
      throw new RangeError(`Unsupported voxel edge strengthMode: ${nextMode}`);
    }
    const next = VOXEL_EDGE_PRESETS[nextMode];
    uniforms.uVoxelEdgeWidth.value = next.edgeWidthMeters;
    uniforms.uVoxelBevelStrength.value = next.bevelStrength;
    uniforms.uVoxelCreaseDarken.value = next.creaseDarken;
    uniforms.uVoxelBevelTint.value.copy(toColor(next.bevelTint, next.bevelTint));
    uniforms.uVoxelFadeEnd.value = next.fadeEndMeters;
    activeMode = nextMode;
    return uniforms;
  }

  // Runtime fade-range override (handle level), clamped to [40, 600] m.
  function setFadeEnd(meters) {
    uniforms.uVoxelFadeEnd.value = finiteNumber(
      meters,
      uniforms.uVoxelFadeEnd.value,
      VOXEL_FADE_END_MIN_METERS,
      VOXEL_FADE_END_MAX_METERS,
    );
    return uniforms;
  }

  return {
    version: VOXEL_GRAMMAR_VERSION,
    get strengthMode() {
      return activeMode;
    },
    programCacheKey,
    uniforms,
    vertexPars: VOXEL_EDGE_VERTEX_PARS,
    vertexBody: VOXEL_EDGE_VERTEX_BODY,
    fragmentPars: VOXEL_EDGE_FRAGMENT_PARS,
    fragmentBody: VOXEL_EDGE_FRAGMENT_BODY,
    applyToShader,
    applyToMaterial,
    setStrengthMode,
    setFadeEnd,
  };
}

// ---------------------------------------------------------------------------
// 2. Adaptive Multi-Scale AO Parameterizer (Street 1.7m -> H1 Aerial 260m+)
// ---------------------------------------------------------------------------

export function computeAdaptiveAoParams(cameraAltitude = 1.7, qualityTier = 'high') {
  const tier = VOXEL_QUALITY_TIERS.includes(qualityTier) ? qualityTier : 'high';
  const spec = QUALITY_AO_SCALES[tier];
  const altitude = Number.isFinite(Number(cameraAltitude)) ? clamp(Number(cameraAltitude), 0, 600) : 1.7;

  // Smooth monotonic altitude progress from street eye level (1.7m) to H1 aerial (260m) and beyond.
  const normBase = clamp((altitude - 1.7) / (260.0 - 1.7), 0, 1);
  const highExtra = clamp((altitude - 260.0) / 340.0, 0, 1);
  const nearProgress = smoothstep(0.0, 1.0, Math.pow(normBase, 0.78));
  const farProgress = smoothstep(0.0, 1.0, Math.pow(normBase, 0.65));

  // Near-scale contact AO: 1.8m ~ 3.2m; Far-scale macro block AO: 8.0m ~ 24.0m.
  const nearRadiusMeters = Number((1.8 + 1.4 * nearProgress).toFixed(4));
  const farRadiusMeters = Number((8.0 + 16.0 * farProgress).toFixed(4));

  // Dual-scale weight mix: street favors contact AO (0.82/0.18), H1 aerial favors macro AO (0.24/0.76).
  const mixShift = smoothstep(4.0, 240.0, altitude);
  const farWeight = Number((0.18 + 0.58 * mixShift).toFixed(4));
  const nearWeight = Number((1.0 - farWeight).toFixed(4));

  const effectiveRadiusMeters = Number(
    (nearRadiusMeters * nearWeight + farRadiusMeters * farWeight).toFixed(4),
  );

  // Horizon fade range scales with altitude so 260m aerial never gets clipped by the legacy 150m cutoff.
  const fadeStartMeters = Number((95.0 + 265.0 * farProgress + 120.0 * highExtra).toFixed(2));
  const fadeEndMeters = Number((150.0 + 430.0 * farProgress + 200.0 * highExtra).toFixed(2));
  const maxUvRadiusTexels = Math.round(spec.maxUvTexels * (0.72 + 0.28 * farProgress));

  // Slight aerial readability boost so macro block shadows stay legible from H1.
  const strength = spec.enabled
    ? Number(clamp(spec.strength * (1.0 + 0.12 * mixShift), 0, 0.88).toFixed(4))
    : 0.0;

  return {
    version: VOXEL_GRAMMAR_VERSION,
    qualityTier: tier,
    enabled: spec.enabled,
    cameraAltitudeMeters: altitude,
    nearRadiusMeters,
    farRadiusMeters,
    nearWeight,
    farWeight,
    effectiveRadiusMeters,
    fadeStartMeters,
    fadeEndMeters,
    strength,
    sliceCount: spec.sliceCount,
    tapCount: spec.tapCount,
    maxUvRadiusTexels,
    programCacheKey: VOXEL_SHADER_VARIANTS[3],
  };
}

export function blendDualScaleAo(nearVisibility, farVisibility, nearWeight, farWeight, strength = 0.66) {
  const nVis = clamp(Number.isFinite(nearVisibility) ? nearVisibility : 1, 0, 1);
  const fVis = clamp(Number.isFinite(farVisibility) ? farVisibility : 1, 0, 1);
  const wSum = Math.max(nearWeight + farWeight, 1e-6);
  const combined = (nVis * nearWeight + fVis * farWeight) / wSum;
  const s = clamp(Number.isFinite(strength) ? strength : 0, 0, 1);
  return 1.0 - (1.0 - combined) * s;
}

export function createDualScaleAoGLSL() {
  return /* glsl */`
uniform vec2 uAoDualRadii;
uniform vec2 uAoDualWeights;
uniform vec2 uAoFadeRange;
uniform float uAoStrength;
uniform float uAoMaxUvTexels;

vec2 voxelAoUvRadius(float worldRadius, float linearZ, vec2 viewScale, vec2 depthTexel, float maxTexels) {
  float denom = max(2.0 * linearZ, 1e-3);
  vec2 raw = vec2(worldRadius) / (denom * max(viewScale, vec2(1e-4)));
  return clamp(raw, 2.0 * depthTexel, maxTexels * depthTexel);
}

float voxelBlendDualScaleAo(
  float nearVis,
  float farVis,
  vec2 dualWeights,
  float linearZ,
  vec2 fadeRange,
  float strength
) {
  float wSum = max(dualWeights.x + dualWeights.y, 1e-5);
  float combined = clamp((nearVis * dualWeights.x + farVis * dualWeights.y) / wSum, 0.0, 1.0);
  float distFade = 1.0 - smoothstep(fadeRange.x, max(fadeRange.y, fadeRange.x + 1.0), linearZ);
  float effectiveStrength = clamp(strength * distFade, 0.0, 1.0);
  return mix(1.0, combined, effectiveStrength);
}
`;
}

// ---------------------------------------------------------------------------
// 3. Modern Voxel Palette Uniforms (C1 Morning / C2 Midnight) & Neon Wall Spill
// ---------------------------------------------------------------------------

export function resolveVoxelPaletteProfile(profileMode = 'day-c1') {
  const key = typeof profileMode === 'string' ? profileMode.trim().toLowerCase() : '';
  const resolved = PROFILE_ALIASES[key];
  if (!resolved) {
    throw new RangeError(`Unsupported voxel palette profileMode: ${profileMode}`);
  }
  return resolved;
}

export function buildVoxelPaletteUniforms(profileMode = 'day-c1') {
  const resolvedProfile = resolveVoxelPaletteProfile(profileMode);
  const spec = PALETTE_SPECS[resolvedProfile];

  const uniforms = {
    uVoxelWallBase: { value: new THREE.Color(spec.wallBase) },
    uVoxelWallSecondary: { value: new THREE.Color(spec.wallSecondary) },
    uVoxelGlassTint: { value: new THREE.Color(spec.glassTint) },
    uVoxelGlassContrast: { value: spec.glassContrast },
    uVoxelMullionTint: { value: new THREE.Color(spec.mullionTint) },
    uVoxelSkyBounce: { value: new THREE.Color(spec.skyBounce) },
    uVoxelShadowLift: { value: spec.shadowLift },
    uVoxelNeonSpillStrength: { value: spec.neonSpillStrength },
    uVoxelNeonPrimary: { value: new THREE.Color(spec.neonPrimary) },
    uVoxelNeonSecondary: { value: new THREE.Color(spec.neonSecondary) },
  };

  return {
    version: VOXEL_GRAMMAR_VERSION,
    profileMode: resolvedProfile,
    programCacheKey: VOXEL_SHADER_VARIANTS[2],
    uniforms,
    spec,
  };
}

export function computeNeonWallSpillGLSL() {
  return /* glsl */`
uniform vec3 uVoxelSkyBounce;
uniform float uVoxelShadowLift;
uniform float uVoxelNeonSpillStrength;
uniform vec3 uVoxelNeonPrimary;
uniform vec3 uVoxelNeonSecondary;

vec3 voxelNeonWallSpill(
  vec3 worldPos,
  vec3 worldNormal,
  vec3 primaryColor,
  vec3 secondaryColor,
  float spillStrength
) {
  if (spillStrength <= 0.001) return vec3(0.0);
  vec3 n = normalize(worldNormal);
  float verticalWall = 1.0 - smoothstep(0.35, 0.85, abs(n.y));
  float heightBand = smoothstep(0.5, 4.5, worldPos.y) * (1.0 - smoothstep(26.0, 72.0, worldPos.y));
  float corridorWave = 0.5 + 0.5 * sin(worldPos.x * 0.085 + worldPos.z * 0.065);
  float hueMix = smoothstep(0.2, 0.8, 0.5 + 0.5 * cos(worldPos.x * 0.045 - worldPos.z * 0.055 + n.x * 1.1));
  vec3 neonColor = mix(primaryColor, secondaryColor, hueMix);
  float grazingBounce = 0.45 + 0.55 * (1.0 - abs(n.y));
  float energy = clamp(spillStrength, 0.0, 1.0) * verticalWall * (0.28 + 0.72 * heightBand) * (0.45 + 0.55 * corridorWave) * grazingBounce;
  return neonColor * energy * 0.34;
}

vec3 voxelDarkFaceLift(vec3 baseColor, vec3 worldNormal, vec3 skyBounce, float shadowLift) {
  vec3 n = normalize(worldNormal);
  float hemi = clamp(n.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 fill = skyBounce * (0.35 + 0.65 * hemi) * clamp(shadowLift, 0.0, 0.45);
  return baseColor + fill * 0.32;
}
`;
}

export function getVoxelShaderVariantBudget() {
  return {
    version: VOXEL_GRAMMAR_VERSION,
    budget: VOXEL_SHADER_VARIANT_BUDGET,
    count: VOXEL_SHADER_VARIANTS.length,
    withinBudget: VOXEL_SHADER_VARIANTS.length <= VOXEL_SHADER_VARIANT_BUDGET,
    variants: [...VOXEL_SHADER_VARIANTS],
  };
}
