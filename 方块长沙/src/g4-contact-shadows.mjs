import * as THREE from 'three';

// WP-A10 · Screen-space contact shadows ("afterScene" pipeline pass).
//
// Fills the short-range contact that CSM cannot resolve (feet, wall bases,
// street-furniture roots, vehicle undersides). The ray march is deliberately
// short (default 1.0 m) and only runs on surfaces facing the sun (N·L > 0),
// so pixels already darkened by the cascaded shadow maps are never dark stacked.
//
// Default construction is disabled: no pipeline registration, 0 draw calls,
// 0 allocated bytes. Resources (half-res RG16F trace target + full-res RGBA16F
// output target) are allocated lazily on the first drawn frame.

export const G4_CONTACT_SHADOWS_PASS_NAME = 'g4-contact-shadows';
export const G4_CONTACT_SHADOWS_MAX_STEPS = 12;
export const G4_CONTACT_SHADOWS_MIN_SUN_ELEVATION_DEG = 5;

// Mirrors K1 art-profile slot `g4g_contactShadows` (same names/defaults).
export const G4_CONTACT_SHADOWS_SLOT_DEFAULTS = Object.freeze({
  enabled: false,
  status: 'preview',
  byTier: Object.freeze({
    ultra: Object.freeze({ enabled: true, steps: 12, scale: 0.5 }),
    high: Object.freeze({ enabled: true, steps: 8, scale: 0.5 }),
    medium: Object.freeze({ enabled: false, steps: 0, scale: 0.5 }),
    low: Object.freeze({ enabled: false, steps: 0, scale: 0.5 }),
  }),
});

const QUALITY_PRESETS = Object.freeze({
  ultra: G4_CONTACT_SHADOWS_SLOT_DEFAULTS.byTier.ultra,
  high: G4_CONTACT_SHADOWS_SLOT_DEFAULTS.byTier.high,
  medium: G4_CONTACT_SHADOWS_SLOT_DEFAULTS.byTier.medium,
  low: G4_CONTACT_SHADOWS_SLOT_DEFAULTS.byTier.low,
});
const TIERS = Object.freeze(['ultra', 'high', 'medium', 'low']);

const DEFAULT_CONFIG = Object.freeze({
  enabled: false,
  maxDistanceM: 1.0,
  thickness: 0.35,
  strength: 0.55,
  depthBias: 0.015,
  normalBias: 0.02,
  fadeStart: 40,
  fadeEnd: 75,
  // View-space direction pointing toward the sun (sun high, slightly ahead-left).
  sunDirView: Object.freeze([-0.4, 0.7, -0.59]),
  sunElevationDeg: null,
  hour: null,
  isNight: false,
});

export const G4_CONTACT_SHADOW_VERTEX_SHADER = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const VIEW_RECONSTRUCT = /* glsl */`
uniform sampler2D uDepth;
uniform vec2 uClipPlanes;
uniform vec2 uViewScale;
uniform vec2 uViewOffset;
float linearDepth(float d) {
  return uClipPlanes.x / (1.0 - d * (1.0 - uClipPlanes.x / uClipPlanes.y));
}
vec3 reconstructView(vec2 uv, float d) {
  float z = linearDepth(d);
  return vec3((uv * 2.0 - 1.0 + uViewOffset) * uViewScale * z, -z);
}
`;

// Half-resolution trace: reconstruct the view-space surface point and normal,
// march toward the sun (view space) in uSteps linear samples, and write
// occlusion (r) + linear view depth (g) for the bilateral upsample.
export const G4_CONTACT_SHADOW_TRACE_SHADER = /* glsl */`
${VIEW_RECONSTRUCT}
uniform vec2 uTraceSize;
uniform vec2 uDepthTexel;
uniform mat4 uProjection;
uniform vec3 uSunDirView;
uniform int uSteps;
uniform float uMaxDistance;
uniform float uThickness;
uniform float uDepthBias;
uniform float uNormalBias;
uniform float uFadeStart;
uniform float uFadeEnd;
varying vec2 vUv;

vec3 positionAt(vec2 uv) {
  vec2 snapped = (floor(uv / uDepthTexel) + 0.5) * uDepthTexel;
  snapped = clamp(snapped, 0.5 * uDepthTexel, 1.0 - 0.5 * uDepthTexel);
  return reconstructView(snapped, texture2D(uDepth, snapped).r);
}

void main() {
  vec2 uv = (floor(vUv * uTraceSize) + 0.5) / max(uTraceSize, vec2(1.0));
  uv = clamp(uv, 0.5 * uDepthTexel, 1.0 - 0.5 * uDepthTexel);
  float depth = texture2D(uDepth, uv).r;
  if (depth >= 0.999999) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  vec3 p = reconstructView(uv, depth);
  float linearZ = -p.z;
  if (linearZ >= uFadeEnd) {
    gl_FragColor = vec4(0.0, linearZ, 0.0, 1.0);
    return;
  }

  vec3 left = p - positionAt(uv - vec2(uDepthTexel.x, 0.0));
  vec3 right = positionAt(uv + vec2(uDepthTexel.x, 0.0)) - p;
  vec3 down = p - positionAt(uv - vec2(0.0, uDepthTexel.y));
  vec3 up = positionAt(uv + vec2(0.0, uDepthTexel.y)) - p;
  vec3 n = cross(abs(left.z) < abs(right.z) ? left : right,
    abs(down.z) < abs(up.z) ? down : up);
  vec3 toEye = normalize(-p);
  n = dot(n, n) > 1e-12 ? normalize(n) : toEye;
  n *= dot(n, toEye) < 0.0 ? -1.0 : 1.0;

  vec3 sunDir = normalize(uSunDirView);
  float ndl = dot(n, sunDir);
  // Back-facing / grazing surfaces are already shaded or CSM-shadowed;
  // skipping them prevents double darkening where CSM already has coverage.
  float facing = smoothstep(0.02, 0.15, ndl);
  if (facing <= 0.0) {
    gl_FragColor = vec4(0.0, linearZ, 0.0, 1.0);
    return;
  }

  vec3 origin = p + n * uNormalBias;
  float maxDist = max(uMaxDistance, 0.05);
  float stepCount = max(float(uSteps), 1.0);
  float occlusion = 0.0;
  for (int i = 1; i <= 12; i++) {
    if (i > uSteps) break;
    float t = mix(uNormalBias, maxDist, float(i) / stepCount);
    vec3 q = origin + sunDir * t;
    vec4 clip = uProjection * vec4(q, 1.0);
    if (clip.w <= 1e-5) break;
    vec2 hitUv = clip.xy / clip.w * 0.5 + 0.5;
    if (hitUv.x <= 0.001 || hitUv.x >= 0.999 || hitUv.y <= 0.001 || hitUv.y >= 0.999) break;
    float hitDepth = texture2D(uDepth, hitUv).r;
    if (hitDepth >= 0.999999) continue;
    float sceneZ = linearDepth(hitDepth);
    float rayZ = -q.z;
    float delta = rayZ - sceneZ;
    float bias = uDepthBias + 0.002 * rayZ;
    if (delta > bias && delta < uThickness) {
      float weight = 1.0 - t / maxDist;
      occlusion = max(occlusion, weight);
      break;
    }
  }
  occlusion *= facing * (1.0 - smoothstep(uFadeStart, uFadeEnd, linearZ));
  gl_FragColor = vec4(clamp(occlusion, 0.0, 1.0), linearZ, 0.0, 1.0);
}
`;

// Full-resolution composite: 2x2 depth-aware bilateral upsample of the half-res
// occlusion, multiplied into scene color (alpha preserved).
export const G4_CONTACT_SHADOW_COMPOSITE_SHADER = /* glsl */`
${VIEW_RECONSTRUCT}
uniform sampler2D uSceneColor;
uniform sampler2D uHalfShadow;
uniform vec2 uHalfSize;
uniform float uStrength;
varying vec2 vUv;

void main() {
  vec4 color = texture2D(uSceneColor, vUv);
  float depth = texture2D(uDepth, vUv).r;
  if (depth < 0.999999 && uStrength > 0.0001) {
    float z = linearDepth(depth);
    vec2 p = vUv * uHalfSize - 0.5;
    vec2 base = floor(p) + 0.5;
    vec2 f = fract(p);
    float sum = 0.0;
    float weightSum = 0.0;
    for (int y = 0; y < 2; y++) {
      for (int x = 0; x < 2; x++) {
        vec2 tap = vec2(float(x), float(y));
        vec2 w = mix(1.0 - f, f, tap);
        vec4 sampleShadow = texture2D(uHalfShadow, clamp((base + tap) / max(uHalfSize, vec2(1.0)), vec2(0.0), vec2(1.0)));
        float delta = abs(z - sampleShadow.g) / (0.15 + 0.015 * z);
        float weight = w.x * w.y * step(0.001, sampleShadow.g) * exp2(-delta * delta);
        sum += weight * sampleShadow.r;
        weightSum += weight;
      }
    }
    float occlusion = weightSum > 0.001 ? sum / weightSum : 0.0;
    color.rgb *= 1.0 - clamp(occlusion * uStrength, 0.0, 0.85);
  }
  gl_FragColor = vec4(color.rgb, color.a);
}
`;

function clamp(value, lo, hi) {
  return Math.min(hi, Math.max(lo, value));
}

function normalizeTier(tier) {
  return TIERS.includes(tier) ? tier : 'high';
}

function normalizeSteps(value) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? clamp(n, 1, G4_CONTACT_SHADOWS_MAX_STEPS) : 8;
}

function normalizeScale(value) {
  const n = Number(value);
  return Number.isFinite(n) ? clamp(n, 0.25, 1) : 0.5;
}

function normalizePositive(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function normalizeNonNegative(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function applySunVector(target, value) {
  if (value == null) return;
  if (value.isVector3) target.copy(value);
  else if (Array.isArray(value)) target.set(Number(value[0]) || 0, Number(value[1]) || 0, Number(value[2]) || 0);
  else if (typeof value === 'object') {
    target.set(Number(value.x ?? value[0]) || 0, Number(value.y ?? value[1]) || 0, Number(value.z ?? value[2]) || 0);
  }
  if (target.lengthSq() < 1e-8) target.set(-0.4, 0.7, -0.59);
  target.normalize();
}

function targetByteSize(target) {
  if (!target) return 0;
  const format = target.texture?.format;
  const channels = format === THREE.RGFormat ? 2
    : format === THREE.RedFormat ? 1
    : 4;
  const type = target.texture?.type;
  const bytesPerChannel = type === THREE.FloatType ? 4
    : type === THREE.HalfFloatType ? 2
    : 1;
  const samples = 1 + (target.samples || 0);
  const depthBytes = target.depthBuffer ? 4 : 0;
  return target.width * target.height * (channels * bytesPerChannel * samples + depthBytes);
}

function makeShaderMaterial(fragmentShader, uniforms, cacheKey) {
  const mat = new THREE.ShaderMaterial({
    vertexShader: G4_CONTACT_SHADOW_VERTEX_SHADER,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    blending: THREE.NoBlending,
  });
  mat.customProgramCacheKey = () => cacheKey;
  return mat;
}

function makeTarget(width, height, { format = THREE.RGBAFormat, filter = THREE.NearestFilter } = {}) {
  return new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType,
    format,
    depthBuffer: false,
    stencilBuffer: false,
    minFilter: filter,
    magFilter: filter,
    colorSpace: THREE.LinearSRGBColorSpace,
  });
}

function createResources() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));

  const traceUniforms = {
    uDepth: { value: null },
    uClipPlanes: { value: new THREE.Vector2(0.1, 1000) },
    uViewScale: { value: new THREE.Vector2(1, 1) },
    uViewOffset: { value: new THREE.Vector2(0, 0) },
    uTraceSize: { value: new THREE.Vector2(1, 1) },
    uDepthTexel: { value: new THREE.Vector2(1, 1) },
    uProjection: { value: new THREE.Matrix4() },
    uSunDirView: { value: new THREE.Vector3(-0.4, 0.7, -0.59).normalize() },
    uSteps: { value: QUALITY_PRESETS.high.steps },
    uMaxDistance: { value: DEFAULT_CONFIG.maxDistanceM },
    uThickness: { value: DEFAULT_CONFIG.thickness },
    uDepthBias: { value: DEFAULT_CONFIG.depthBias },
    uNormalBias: { value: DEFAULT_CONFIG.normalBias },
    uFadeStart: { value: DEFAULT_CONFIG.fadeStart },
    uFadeEnd: { value: DEFAULT_CONFIG.fadeEnd },
  };
  const traceMaterial = makeShaderMaterial(G4_CONTACT_SHADOW_TRACE_SHADER, traceUniforms, 'g4-contact-shadows-trace-v1');

  const compositeUniforms = {
    uDepth: { value: null },
    uClipPlanes: { value: new THREE.Vector2(0.1, 1000) },
    uViewScale: { value: new THREE.Vector2(1, 1) },
    uViewOffset: { value: new THREE.Vector2(0, 0) },
    uSceneColor: { value: null },
    uHalfShadow: { value: null },
    uHalfSize: { value: new THREE.Vector2(1, 1) },
    uStrength: { value: DEFAULT_CONFIG.strength },
  };
  const compositeMaterial = makeShaderMaterial(G4_CONTACT_SHADOW_COMPOSITE_SHADER, compositeUniforms, 'g4-contact-shadows-composite-v1');

  const screenScene = new THREE.Scene();
  const screenCamera = new THREE.Camera();
  const quad = new THREE.Mesh(geometry, traceMaterial);
  quad.frustumCulled = false;
  screenScene.add(quad);

  // Half-res trace target: RG16F = 4 bytes/px (occlusion + linear depth).
  const halfTarget = makeTarget(1, 1, { format: THREE.RGFormat, filter: THREE.NearestFilter });
  // Full-res replacement target: RGBA16F = 8 bytes/px.
  const outputTarget = makeTarget(1, 1, { format: THREE.RGBAFormat, filter: THREE.LinearFilter });

  return {
    geometry,
    screenScene,
    screenCamera,
    quad,
    traceMaterial,
    compositeMaterial,
    halfTarget,
    outputTarget,
    outputTargetAlt: null,
  };
}

export function createG4ContactShadows(renderPipeline, options = {}) {
  let resources;
  let removePass;
  let disposed = false;
  let currentQuality = normalizeTier(options.quality ?? 'high');
  let lastDrawCalls = 0;
  let lastSunElevationDeg = null;
  let lastNight = false;

  const config = {
    ...DEFAULT_CONFIG,
    ...(options.config ?? {}),
  };
  if (options.enabled !== undefined) config.enabled = Boolean(options.enabled);
  if (options.steps !== undefined) config.steps = normalizeSteps(options.steps);
  if (options.maxDistanceM !== undefined) config.maxDistanceM = normalizePositive(options.maxDistanceM, DEFAULT_CONFIG.maxDistanceM);
  if (options.thickness !== undefined) config.thickness = normalizePositive(options.thickness, DEFAULT_CONFIG.thickness);
  if (options.strength !== undefined) config.strength = normalizeNonNegative(options.strength, DEFAULT_CONFIG.strength);
  if (options.scale !== undefined) config.scale = normalizeScale(options.scale);

  const sunDirView = new THREE.Vector3();
  applySunVector(sunDirView, config.sunDirView);
  const worldSunTmp = new THREE.Vector3();

  function preset() {
    return QUALITY_PRESETS[currentQuality];
  }

  function stepsForTier() {
    if (config.steps !== undefined && config.steps !== null && Number.isFinite(Number(config.steps))) {
      return normalizeSteps(config.steps);
    }
    return normalizeSteps(preset().steps);
  }

  function scaleForTier() {
    return normalizeScale(config.scale ?? preset().scale);
  }

  function isConfiguredActive() {
    if (disposed) return false;
    if (!config.enabled) return false;
    return Boolean(preset().enabled);
  }

  function sunElevationDeg(camera) {
    if (Number.isFinite(Number(config.sunElevationDeg)) && config.sunElevationDeg !== null) {
      return Number(config.sunElevationDeg);
    }
    if (camera) {
      worldSunTmp.copy(sunDirView).transformDirection(camera.matrixWorld);
      return THREE.MathUtils.radToDeg(Math.asin(clamp(worldSunTmp.y, -1, 1)));
    }
    return lastSunElevationDeg ?? 90;
  }

  function resolveSunState(camera) {
    const elevationDeg = sunElevationDeg(camera);
    const nightHour = Number.isFinite(Number(config.hour)) && config.hour !== null
      && (Number(config.hour) >= 18.5 || Number(config.hour) < 5.5);
    const night = config.isNight === true || nightHour || !(elevationDeg > G4_CONTACT_SHADOWS_MIN_SUN_ELEVATION_DEG);
    return { elevationDeg, night };
  }

  function isActive() {
    if (!isConfiguredActive()) return false;
    const state = resolveSunState(null);
    return !state.night;
  }

  function release() {
    lastDrawCalls = 0;
    if (!resources) return;
    const { geometry, traceMaterial, compositeMaterial, halfTarget, outputTarget, outputTargetAlt } = resources;
    for (const resource of [geometry, traceMaterial, compositeMaterial, halfTarget, outputTarget, outputTargetAlt]) {
      resource?.dispose();
    }
    resources = undefined;
  }

  function computeAllocatedBytes() {
    if (!resources) return 0;
    return targetByteSize(resources.halfTarget)
      + targetByteSize(resources.outputTarget)
      + targetByteSize(resources.outputTargetAlt);
  }

  function syncPipelineRegistration() {
    if (isConfiguredActive()) {
      if (!removePass && typeof renderPipeline?.addPass === 'function') {
        removePass = renderPipeline.addPass('afterScene', contactShadowPass, G4_CONTACT_SHADOWS_PASS_NAME);
      }
    } else {
      if (removePass) {
        removePass();
        removePass = undefined;
      }
      release();
    }
  }

  function contactShadowPass({ renderer, camera, depthTexture, resolution, colorTexture, colorTarget }) {
    lastDrawCalls = 0;
    if (!isConfiguredActive() || !depthTexture || !colorTexture
      || !camera?.isPerspectiveCamera || camera.reversedDepth) {
      return undefined;
    }
    const sunState = resolveSunState(camera);
    lastSunElevationDeg = sunState.elevationDeg;
    lastNight = sunState.night;
    if (sunState.night) return undefined;

    const width = Math.max(1, Math.floor(resolution?.x ?? 1));
    const height = Math.max(1, Math.floor(resolution?.y ?? 1));
    const scale = scaleForTier();
    const halfWidth = Math.max(1, Math.ceil(width * scale));
    const halfHeight = Math.max(1, Math.ceil(height * scale));

    resources ??= createResources();
    const {
      screenScene, screenCamera, quad,
      traceMaterial, compositeMaterial,
      halfTarget, outputTarget,
    } = resources;

    let activeOut = outputTarget;
    if (colorTexture === activeOut.texture || colorTarget === activeOut) {
      resources.outputTargetAlt ??= makeTarget(width, height, { format: THREE.RGBAFormat, filter: THREE.LinearFilter });
      activeOut = resources.outputTargetAlt;
    }

    halfTarget.setSize(halfWidth, halfHeight);
    outputTarget.setSize(width, height);
    resources.outputTargetAlt?.setSize(width, height);

    const projection = camera.projectionMatrix.elements;
    const nearClip = Number.isFinite(camera.near) && camera.near > 0 ? camera.near : 0.1;
    const farClip = Number.isFinite(camera.far) && camera.far > nearClip ? camera.far : 1000;
    const tu = traceMaterial.uniforms;
    tu.uDepth.value = depthTexture;
    tu.uClipPlanes.value.set(nearClip, farClip);
    tu.uViewScale.value.set(1 / projection[0], 1 / projection[5]);
    tu.uViewOffset.value.set(projection[8], projection[9]);
    tu.uTraceSize.value.set(halfWidth, halfHeight);
    tu.uDepthTexel.value.set(1 / width, 1 / height);
    tu.uProjection.value.copy(camera.projectionMatrix);
    tu.uSunDirView.value.copy(sunDirView);
    tu.uSteps.value = stepsForTier();
    tu.uMaxDistance.value = normalizePositive(config.maxDistanceM, DEFAULT_CONFIG.maxDistanceM);
    tu.uThickness.value = normalizePositive(config.thickness, DEFAULT_CONFIG.thickness);
    tu.uDepthBias.value = normalizeNonNegative(config.depthBias, DEFAULT_CONFIG.depthBias);
    tu.uNormalBias.value = normalizeNonNegative(config.normalBias, DEFAULT_CONFIG.normalBias);
    tu.uFadeStart.value = normalizeNonNegative(config.fadeStart, DEFAULT_CONFIG.fadeStart);
    tu.uFadeEnd.value = Math.max(tu.uFadeStart.value + 1, normalizeNonNegative(config.fadeEnd, DEFAULT_CONFIG.fadeEnd));

    const cu = compositeMaterial.uniforms;
    cu.uDepth.value = depthTexture;
    cu.uClipPlanes.value.copy(tu.uClipPlanes.value);
    cu.uViewScale.value.copy(tu.uViewScale.value);
    cu.uViewOffset.value.copy(tu.uViewOffset.value);
    cu.uSceneColor.value = colorTexture;
    cu.uHalfShadow.value = halfTarget.texture;
    cu.uHalfSize.value.set(halfWidth, halfHeight);
    cu.uStrength.value = normalizeNonNegative(config.strength, DEFAULT_CONFIG.strength);

    const previous = renderer.getRenderTarget?.() ?? null;
    const face = renderer.getActiveCubeFace?.() ?? 0;
    const mip = renderer.getActiveMipmapLevel?.() ?? 0;
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    try {
      quad.material = traceMaterial;
      renderer.setRenderTarget(halfTarget);
      renderer.render(screenScene, screenCamera);

      quad.material = compositeMaterial;
      renderer.setRenderTarget(activeOut);
      renderer.render(screenScene, screenCamera);

      lastDrawCalls = 2;
      return activeOut;
    } finally {
      if (renderer.setRenderTarget) {
        if (renderer.getActiveCubeFace) renderer.setRenderTarget(previous, face, mip);
        else renderer.setRenderTarget(previous);
      }
      renderer.autoClear = autoClear;
      tu.uDepth.value = null;
      cu.uDepth.value = null;
      cu.uSceneColor.value = null;
      cu.uHalfShadow.value = null;
    }
  }

  syncPipelineRegistration();

  return {
    pass: contactShadowPass,
    setQuality(tier) {
      if (disposed) return;
      currentQuality = normalizeTier(tier);
      syncPipelineRegistration();
    },
    setConfig(slot) {
      if (disposed || !slot || typeof slot !== 'object') return;
      if (slot.sunDirView !== undefined || slot.sunDirection !== undefined) {
        applySunVector(sunDirView, slot.sunDirView ?? slot.sunDirection);
        config.sunDirView = sunDirView.toArray();
      }
      for (const key of Object.keys(slot)) {
        if (key === 'sunDirView' || key === 'sunDirection' || key === 'active' || key === 'enabled') continue;
        if (key === 'steps') { config.steps = slot.steps === null ? undefined : normalizeSteps(slot.steps); continue; }
        if (key === 'scale') { config.scale = slot.scale === null ? undefined : normalizeScale(slot.scale); continue; }
        if (key === 'maxDistanceM') { config.maxDistanceM = normalizePositive(slot.maxDistanceM, DEFAULT_CONFIG.maxDistanceM); continue; }
        if (key === 'thickness') { config.thickness = normalizePositive(slot.thickness, DEFAULT_CONFIG.thickness); continue; }
        if (key === 'strength') { config.strength = normalizeNonNegative(slot.strength, DEFAULT_CONFIG.strength); continue; }
        if (key === 'depthBias') { config.depthBias = normalizeNonNegative(slot.depthBias, DEFAULT_CONFIG.depthBias); continue; }
        if (key === 'normalBias') { config.normalBias = normalizeNonNegative(slot.normalBias, DEFAULT_CONFIG.normalBias); continue; }
        if (key === 'fadeStart') { config.fadeStart = normalizeNonNegative(slot.fadeStart, DEFAULT_CONFIG.fadeStart); continue; }
        if (key === 'fadeEnd') { config.fadeEnd = normalizeNonNegative(slot.fadeEnd, DEFAULT_CONFIG.fadeEnd); continue; }
        if (key === 'sunElevationDeg') { config.sunElevationDeg = Number.isFinite(slot.sunElevationDeg) ? slot.sunElevationDeg : null; continue; }
        if (key === 'hour') { config.hour = Number.isFinite(slot.hour) ? slot.hour : null; continue; }
        if (key === 'isNight') { config.isNight = Boolean(slot.isNight); continue; }
        config[key] = slot[key];
      }
      if (slot.enabled !== undefined) config.enabled = Boolean(slot.enabled);
      else if (slot.active !== undefined) config.enabled = Boolean(slot.active);
      syncPipelineRegistration();
    },
    resize(width, height) {
      const w = Number(width), h = Number(height);
      if (!Number.isFinite(w) || !Number.isFinite(h)) return;
      if (w <= 0 || h <= 0) {
        release();
        return;
      }
      if (!resources) return;
      const fw = Math.floor(w), fh = Math.floor(h);
      const scale = scaleForTier();
      resources.halfTarget.setSize(Math.max(1, Math.ceil(fw * scale)), Math.max(1, Math.ceil(fh * scale)));
      resources.outputTarget.setSize(fw, fh);
      resources.outputTargetAlt?.setSize(fw, fh);
    },
    release,
    dispose() {
      if (disposed) return;
      disposed = true;
      removePass?.();
      removePass = undefined;
      release();
      lastDrawCalls = 0;
    },
    evidence() {
      const active = isActive();
      const state = resolveSunState(null);
      const presetForTier = preset();
      return {
        active,
        registered: Boolean(removePass),
        enabled: Boolean(config.enabled),
        quality: currentQuality,
        tier: currentQuality,
        disposed,
        night: disposed ? false : state.night,
        sunElevationDeg: disposed ? null : (state.night ? state.elevationDeg : (config.sunElevationDeg ?? lastSunElevationDeg)),
        minSunElevationDeg: G4_CONTACT_SHADOWS_MIN_SUN_ELEVATION_DEG,
        drawCalls: active ? lastDrawCalls : 0,
        steps: active ? stepsForTier() : 0,
        resolutionScale: active ? scaleForTier() : 0,
        maxDistanceM: normalizePositive(config.maxDistanceM, DEFAULT_CONFIG.maxDistanceM),
        thickness: normalizePositive(config.thickness, DEFAULT_CONFIG.thickness),
        strength: normalizeNonNegative(config.strength, DEFAULT_CONFIG.strength),
        presetEnabled: Boolean(presetForTier.enabled),
        allocatedBytes: computeAllocatedBytes(),
        bytes: computeAllocatedBytes(),
        targets: resources
          ? {
              half: [resources.halfTarget.width, resources.halfTarget.height],
              output: [resources.outputTarget.width, resources.outputTarget.height],
              ...(resources.outputTargetAlt
                ? { outputAlt: [resources.outputTargetAlt.width, resources.outputTargetAlt.height] }
                : {}),
            }
          : null,
        config: { ...config, sunDirView: sunDirView.toArray() },
      };
    },
  };
}
