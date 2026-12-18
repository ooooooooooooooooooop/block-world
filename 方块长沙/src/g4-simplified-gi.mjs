import * as THREE from 'three';

const FULLSCREEN_VERTEX_SHADER = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const G4_GI_TRACE_SHADER = /* glsl */`
varying vec2 vUv;
uniform sampler2D uColor;
uniform sampler2D uDepth;
uniform mat4 uProjection;
uniform mat4 uInverseProjection;
uniform mat4 uInverseView;
uniform vec2 uSize;
uniform vec2 uGiSize;
uniform vec3 uViewUp;
uniform float uNear;
uniform int uSteps;
uniform float uRayRange;
uniform float uSkyBounceWeight;
uniform float uProbeSpacing;
uniform float uProbeWeight;
uniform vec3 uSkyProbeColor;
uniform vec3 uGroundProbeColor;

vec3 sanitizeRgb(vec3 c, float hi) {
  return vec3(
    (c.r >= 0.0 && c.r <= hi) ? c.r : 0.0,
    (c.g >= 0.0 && c.g <= hi) ? c.g : 0.0,
    (c.b >= 0.0 && c.b <= hi) ? c.b : 0.0
  );
}

vec3 viewPoint(vec2 p, float depth) {
  vec4 position = uInverseProjection * vec4(p * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  float safeW = abs(position.w) > 1e-5 ? position.w : (position.w < 0.0 ? -1e-5 : 1e-5);
  return position.xyz / safeW;
}

float viewDepth(vec2 p) {
  return -viewPoint(p, texture2D(uDepth, p).r).z;
}

vec2 projectPoint(vec3 p) {
  vec4 clip = uProjection * vec4(p, 1.0);
  float safeW = abs(clip.w) > 1e-5 ? clip.w : (clip.w < 0.0 ? -1e-5 : 1e-5);
  return clip.xy / safeW * 0.5 + 0.5;
}

vec3 reconstructNormal(vec2 uv, vec3 center) {
  vec2 texelSize = 1.0 / max(uSize, vec2(1.0));
  vec2 uvMin = vec2(0.5) * texelSize;
  vec2 uvMax = vec2(1.0) - vec2(0.5) * texelSize;
  vec2 uvLeft = clamp(uv - vec2(texelSize.x, 0.0), uvMin, uvMax);
  vec2 uvRight = clamp(uv + vec2(texelSize.x, 0.0), uvMin, uvMax);
  vec2 uvDown = clamp(uv - vec2(0.0, texelSize.y), uvMin, uvMax);
  vec2 uvUp = clamp(uv + vec2(0.0, texelSize.y), uvMin, uvMax);
  vec3 left = center - viewPoint(uvLeft, texture2D(uDepth, uvLeft).r);
  vec3 right = viewPoint(uvRight, texture2D(uDepth, uvRight).r) - center;
  vec3 down = center - viewPoint(uvDown, texture2D(uDepth, uvDown).r);
  vec3 up = viewPoint(uvUp, texture2D(uDepth, uvUp).r) - center;
  vec3 dx = abs(left.z) < abs(right.z) ? left : right;
  vec3 dy = abs(down.z) < abs(up.z) ? down : up;
  vec3 n = cross(dx, dy);
  vec3 toEye = normalize(dot(center, center) > 1e-12 ? -center : vec3(0.0, 0.0, 1.0));
  n = dot(n, n) > 1e-12 ? normalize(n) : toEye;
  return dot(n, toEye) < 0.0 ? -n : n;
}

void main() {
  vec2 uv = (floor(vUv * uGiSize) + 0.5) / max(uGiSize, vec2(1.0));
  float depth = texture2D(uDepth, uv).r;
  if (depth >= 0.999999) {
    gl_FragColor = vec4(0.0);
    return;
  }

  vec3 origin = viewPoint(uv, depth);
  float linearZ = -origin.z;
  if (linearZ > 500.0 || linearZ <= uNear) {
    gl_FragColor = vec4(0.0);
    return;
  }

  vec3 normal = reconstructNormal(uv, origin);
  vec3 worldPos = (uInverseView * vec4(origin, 1.0)).xyz;
  float spacing = max(uProbeSpacing, 1.0);
  vec2 chunkCell = floor(worldPos.xz / spacing);
  float chunkHash = fract(sin(dot(chunkCell, vec2(12.9898, 78.233))) * 43758.5453);
  float hemi = clamp(dot(normal, normalize(uViewUp)) * 0.5 + 0.5, 0.0, 1.0);
  vec3 probeIrradiance = mix(uGroundProbeColor, uSkyProbeColor, hemi) * (0.9 + 0.2 * chunkHash);

  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float angle = noise * 6.2831853;
  vec3 tangentRef = abs(normal.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 tangent = normalize(cross(tangentRef, normal));
  vec3 bitangent = cross(normal, tangent);
  vec3 rayDir = normalize(normal * 0.72 + (tangent * cos(angle) + bitangent * sin(angle)) * 0.55 + uViewUp * 0.15);

  vec3 bounceRgb = vec3(0.0);
  float stepCount = float(max(uSteps, 1));
  vec3 start = origin + normal * 0.08;
  for (int i = 1; i <= 6; i++) {
    if (i > uSteps) break;
    float t = (float(i) - 0.35 + 0.35 * noise) / stepCount;
    vec3 samplePos = start + rayDir * (uRayRange * t * t);
    if (samplePos.z >= -uNear) continue;
    vec2 hitUv = projectPoint(samplePos);
    if (hitUv.x <= 0.001 || hitUv.x >= 0.999 || hitUv.y <= 0.001 || hitUv.y >= 0.999) break;
    float hitDepth = texture2D(uDepth, hitUv).r;
    if (hitDepth >= 0.999999) continue;
    float sceneZ = viewDepth(hitUv);
    float rayZ = -samplePos.z;
    float diff = rayZ - sceneZ;
    float thickness = clamp(0.18 + sceneZ * 0.025, 0.18, 2.5);
    if (diff > 0.02 && diff < thickness) {
      vec3 hitColor = sanitizeRgb(texture2D(uColor, hitUv).rgb, 4.0);
      float falloff = 1.0 - t;
      bounceRgb = hitColor * falloff;
      break;
    }
  }

  float probeMix = clamp(uProbeWeight, 0.0, 1.0);
  vec3 skyBounce = probeIrradiance * uSkyBounceWeight;
  vec3 indirect = sanitizeRgb(mix(bounceRgb, bounceRgb + skyBounce, probeMix), 64.0);
  gl_FragColor = vec4(indirect, clamp(linearZ / 500.0, 0.001, 1.0));
}
`;

export const G4_GI_DENOISE_SHADER = /* glsl */`
varying vec2 vUv;
uniform sampler2D uGiRaw;
uniform vec2 uGiSize;

vec3 sanitizeRgb(vec3 c, float hi) {
  return vec3(
    (c.r >= 0.0 && c.r <= hi) ? c.r : 0.0,
    (c.g >= 0.0 && c.g <= hi) ? c.g : 0.0,
    (c.b >= 0.0 && c.b <= hi) ? c.b : 0.0
  );
}

void main() {
  vec4 center = texture2D(uGiRaw, vUv);
  if (center.a <= 0.0) {
    gl_FragColor = vec4(0.0);
    return;
  }
  vec2 texel = 1.0 / max(uGiSize, vec2(1.0));
  vec3 sum = vec3(0.0);
  float weightSum = 0.0;
  for (int dy = -1; dy <= 1; dy++) {
    for (int dx = -1; dx <= 1; dx++) {
      vec2 offset = vec2(float(dx), float(dy));
      vec4 tap = texture2D(uGiRaw, clamp(vUv + offset * texel, 0.5 * texel, 1.0 - 0.5 * texel));
      float spatial = exp(-0.5 * dot(offset, offset));
      float depthDelta = abs(center.a - tap.a) * 500.0;
      float depthWeight = exp(-depthDelta / max(0.35, center.a * 500.0 * 0.04));
      float valid = step(0.0005, tap.a);
      float w = spatial * depthWeight * valid;
      sum += sanitizeRgb(tap.rgb, 64.0) * w;
      weightSum += w;
    }
  }
  gl_FragColor = vec4(sanitizeRgb(sum / max(weightSum, 1e-5), 64.0), center.a);
}
`;

export const G4_GI_COMPOSITE_MODES = Object.freeze({
  ADDITIVE: 0,
  CONTRAST_PRESERVING: 1,
});

// Shared by the GLSL composite shader (interpolated below) and the JS reference
// evaluator so both always apply identical energy-conserving contrast math.
export const G4_GI_COMPOSITE_PARAMS = Object.freeze({
  albedoRefLuminance: 0.5,
  shoulderStartLuminance: 0.35,
  shoulderEndLuminance: 1.0,
  shoulderStrength: 0.6,
  aoDepthGain: 6.0,
  aoMaxTerm: 0.85,
});

const glslFloat = (value) => Number(value).toFixed(4);

const GI_COMPOSITE_GLSL_COMMON = /* glsl */`
uniform vec2 uSize;
uniform float uNear;
uniform float uFar;

float giLinearDepth(float d) {
  float z = d * 2.0 - 1.0;
  return (2.0 * uNear * uFar) / max(uFar + uNear - z * (uFar - uNear), 1e-4);
}

float giOcclusionTap(vec2 uv, float linearZ) {
  float d = texture2D(uDepth, clamp(uv, vec2(0.0), vec2(1.0))).r;
  if (d >= 0.999999) return 0.0;
  float z = giLinearDepth(d);
  return clamp((linearZ - z) / max(linearZ, 1e-3), 0.0, 1.0) * 0.25;
}

float giAoTerm(vec2 uv, float linearZ) {
  vec2 texel = 1.0 / max(uSize, vec2(1.0));
  float occ = giOcclusionTap(uv - vec2(texel.x, 0.0), linearZ)
    + giOcclusionTap(uv + vec2(texel.x, 0.0), linearZ)
    + giOcclusionTap(uv - vec2(0.0, texel.y), linearZ)
    + giOcclusionTap(uv + vec2(0.0, texel.y), linearZ);
  return clamp(occ * ${glslFloat(G4_GI_COMPOSITE_PARAMS.aoDepthGain)}, 0.0, ${glslFloat(G4_GI_COMPOSITE_PARAMS.aoMaxTerm)});
}
`;

export const G4_GI_COMPOSITE_SHADER = /* glsl */`
varying vec2 vUv;
uniform sampler2D uColor;
uniform sampler2D uDepth;
uniform sampler2D uGiDenoised;
uniform vec2 uGiSize;
uniform float uGiStrength;
uniform float uGiCompositeMode;
${GI_COMPOSITE_GLSL_COMMON}

vec3 sanitizeRgb(vec3 c, float hi) {
  return vec3(
    (c.r >= 0.0 && c.r <= hi) ? c.r : 0.0,
    (c.g >= 0.0 && c.g <= hi) ? c.g : 0.0,
    (c.b >= 0.0 && c.b <= hi) ? c.b : 0.0
  );
}

void main() {
  vec4 base = texture2D(uColor, vUv);
  base.rgb = sanitizeRgb(base.rgb, 64.0);
  float depth = texture2D(uDepth, vUv).r;
  if (depth >= 0.999999) {
    gl_FragColor = base;
    return;
  }
  vec2 p = vUv * uGiSize - 0.5;
  vec2 baseCoord = floor(p) + 0.5;
  vec2 f = fract(p);
  vec3 giSum = vec3(0.0);
  float weightSum = 0.0;
  for (int y = 0; y < 2; y++) {
    for (int x = 0; x < 2; x++) {
      vec2 tap = vec2(float(x), float(y));
      vec2 w = mix(1.0 - f, f, tap);
      vec2 sampleUv = clamp((baseCoord + tap) / max(uGiSize, vec2(1.0)), vec2(0.0), vec2(1.0));
      vec4 giTap = texture2D(uGiDenoised, sampleUv);
      float weight = w.x * w.y * step(0.0005, giTap.a);
      giSum += sanitizeRgb(giTap.rgb, 64.0) * weight;
      weightSum += weight;
    }
  }
  vec3 gi = sanitizeRgb(weightSum > 0.001 ? giSum / weightSum : vec3(0.0), 64.0);
  if (uGiCompositeMode < 0.5) {
    gl_FragColor = vec4(base.rgb + gi * uGiStrength, base.a);
    return;
  }
  float baseLum = dot(base.rgb, vec3(0.2126, 0.7152, 0.0722));
  float albedoProxy = clamp(baseLum / ${glslFloat(G4_GI_COMPOSITE_PARAMS.albedoRefLuminance)}, 0.0, 1.0);
  float aoTerm = giAoTerm(vUv, giLinearDepth(depth));
  float shoulder = 1.0 - ${glslFloat(G4_GI_COMPOSITE_PARAMS.shoulderStrength)} * smoothstep(
    ${glslFloat(G4_GI_COMPOSITE_PARAMS.shoulderStartLuminance)},
    ${glslFloat(G4_GI_COMPOSITE_PARAMS.shoulderEndLuminance)},
    baseLum);
  vec3 giContribution = gi * albedoProxy * (1.0 - aoTerm) * uGiStrength * shoulder;
  giContribution = sanitizeRgb(giContribution, 64.0);
  gl_FragColor = vec4(base.rgb + giContribution, base.a);
}
`;

const LUMINANCE_WEIGHTS = Object.freeze([0.2126, 0.7152, 0.0722]);

function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

function smoothstep(edge0, edge1, x) {
  const span = edge1 - edge0;
  if (span <= 0) return x >= edge1 ? 1 : 0;
  const t = clamp01((x - edge0) / span);
  return t * t * (3 - 2 * t);
}

function toRgb(value) {
  if (typeof value === 'number') return [value, value, value];
  if (Array.isArray(value)) return [Number(value[0]) || 0, Number(value[1]) || 0, Number(value[2]) || 0];
  if (value && typeof value === 'object') {
    if (typeof value.r === 'number') return [value.r, value.g ?? 0, value.b ?? 0];
    if (typeof value.x === 'number') return [value.x, value.y ?? 0, value.z ?? 0];
  }
  return [0, 0, 0];
}

export function normalizeGiCompositeMode(value) {
  return Number(value) >= 0.5 ? G4_GI_COMPOSITE_MODES.CONTRAST_PRESERVING : G4_GI_COMPOSITE_MODES.ADDITIVE;
}

// Pure JS mirror of G4_GI_COMPOSITE_SHADER for deterministic contract tests.
export function evaluateGiComposite(base, gi, options = {}) {
  const params = G4_GI_COMPOSITE_PARAMS;
  const mode = normalizeGiCompositeMode(options.compositeMode ?? G4_GI_COMPOSITE_MODES.ADDITIVE);
  const strength = Number.isFinite(options.giStrength) ? options.giStrength : DEFAULT_CONFIG.giStrength;
  const baseRgb = toRgb(base);
  const giRgb = toRgb(gi);
  const baseLum = baseRgb[0] * LUMINANCE_WEIGHTS[0] + baseRgb[1] * LUMINANCE_WEIGHTS[1] + baseRgb[2] * LUMINANCE_WEIGHTS[2];
  const aoTerm = clamp01(Number.isFinite(options.aoTerm) ? options.aoTerm : 0);
  if (mode === G4_GI_COMPOSITE_MODES.ADDITIVE) {
    const rgb = [0, 1, 2].map((i) => baseRgb[i] + giRgb[i] * strength);
    return { mode, rgb, luminance: baseLum, albedoProxy: 1, aoTerm: 0, shoulder: 1 };
  }
  const albedoProxy = clamp01(baseLum / params.albedoRefLuminance);
  const shoulder = 1 - params.shoulderStrength * smoothstep(params.shoulderStartLuminance, params.shoulderEndLuminance, baseLum);
  const gain = albedoProxy * (1 - aoTerm) * strength * shoulder;
  const rgb = [0, 1, 2].map((i) => baseRgb[i] + giRgb[i] * gain);
  const luminance = rgb[0] * LUMINANCE_WEIGHTS[0] + rgb[1] * LUMINANCE_WEIGHTS[1] + rgb[2] * LUMINANCE_WEIGHTS[2];
  return { mode, rgb, luminance, albedoProxy, aoTerm, shoulder };
}

const QUALITY_PRESETS = Object.freeze({
  ultra: Object.freeze({ scale: 0.5, steps: 6, enabled: true }),
  high: Object.freeze({ scale: 0.5, steps: 5, enabled: true }),
  medium: Object.freeze({ scale: 0.25, steps: 4, enabled: true }),
  low: Object.freeze({ scale: 0, steps: 0, enabled: false }),
});

const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  status: 'active',
  bounces: 1,
  probeSpacingMeters: 12,
  skyBounceWeight: 0.34,
  temporalBlend: 0.88,
  giStrength: 0.42,
  probeWeight: 0.35,
  rayRangeMeters: 14.0,
  skyColor: 0xd5edff,
  groundColor: 0xabc8e0,
  compositeMode: G4_GI_COMPOSITE_MODES.ADDITIVE,
});

function normalizeQuality(tier) {
  return Object.hasOwn(QUALITY_PRESETS, tier) ? tier : 'high';
}

function targetByteSize(target) {
  if (!target) return 0;
  const channels = target.texture?.format === THREE.RGFormat ? 2
    : target.texture?.format === THREE.RedFormat ? 1
    : 4;
  const bytesPerChannel = target.texture?.type === THREE.FloatType ? 4
    : target.texture?.type === THREE.HalfFloatType ? 2
    : 1;
  const samples = 1 + (target.samples || 0);
  const depthBytes = target.depthBuffer ? 4 : 0;
  return target.width * target.height * (channels * bytesPerChannel * samples + depthBytes);
}

function makeShaderMaterial(fragmentShader, uniforms, cacheKey) {
  const mat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERTEX_SHADER,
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

function makeHdrTarget(width, height, filter = THREE.NearestFilter) {
  return new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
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

  const sharedUniforms = {
    uColor: { value: null },
    uDepth: { value: null },
    uGiSize: { value: new THREE.Vector2(1, 1) },
  };

  const traceMaterial = makeShaderMaterial(G4_GI_TRACE_SHADER, {
    ...sharedUniforms,
    uProjection: { value: new THREE.Matrix4() },
    uInverseProjection: { value: new THREE.Matrix4() },
    uInverseView: { value: new THREE.Matrix4() },
    uSize: { value: new THREE.Vector2(1, 1) },
    uViewUp: { value: new THREE.Vector3(0, 1, 0) },
    uNear: { value: 0.1 },
    uSteps: { value: 5 },
    uRayRange: { value: DEFAULT_CONFIG.rayRangeMeters },
    uSkyBounceWeight: { value: DEFAULT_CONFIG.skyBounceWeight },
    uProbeSpacing: { value: DEFAULT_CONFIG.probeSpacingMeters },
    uProbeWeight: { value: DEFAULT_CONFIG.probeWeight },
    uSkyProbeColor: { value: new THREE.Color(DEFAULT_CONFIG.skyColor) },
    uGroundProbeColor: { value: new THREE.Color(DEFAULT_CONFIG.groundColor) },
  }, 'g4-simplified-gi-trace-v1');

  const denoiseMaterial = makeShaderMaterial(G4_GI_DENOISE_SHADER, {
    uGiRaw: { value: null },
    uGiSize: sharedUniforms.uGiSize,
  }, 'g4-simplified-gi-denoise-v1');

  const compositeMaterial = makeShaderMaterial(G4_GI_COMPOSITE_SHADER, {
    ...sharedUniforms,
    uGiDenoised: { value: null },
    uGiStrength: { value: DEFAULT_CONFIG.giStrength },
    uGiCompositeMode: { value: DEFAULT_CONFIG.compositeMode },
    uSize: { value: new THREE.Vector2(1, 1) },
    uNear: { value: 0.1 },
    uFar: { value: 2000 },
  }, 'g4-simplified-gi-composite-v1');

  const screenScene = new THREE.Scene();
  const screenCamera = new THREE.Camera();
  const quad = new THREE.Mesh(geometry, traceMaterial);
  quad.frustumCulled = false;
  screenScene.add(quad);

  const giTarget = makeHdrTarget(1, 1, THREE.NearestFilter);
  const denoiseTarget = makeHdrTarget(1, 1, THREE.NearestFilter);
  const outputTarget = makeHdrTarget(1, 1, THREE.LinearFilter);

  return {
    geometry,
    screenScene,
    screenCamera,
    quad,
    traceMaterial,
    denoiseMaterial,
    compositeMaterial,
    giTarget,
    denoiseTarget,
    outputTarget,
    outputTargetAlt: null,
  };
}

export function createG4SimplifiedGI(renderPipeline, options = {}) {
  let resources;
  let removePass;
  let disposed = false;
  let currentQuality = normalizeQuality(options.quality ?? 'high');
  let lastDrawCalls = 0;

  const config = {
    ...DEFAULT_CONFIG,
    ...(options.config ?? {}),
  };
  if (options.enabled !== undefined) {
    config.enabled = Boolean(options.enabled);
  }
  config.compositeMode = normalizeGiCompositeMode(config.compositeMode);

  function isActive() {
    if (disposed) return false;
    if (!config.enabled) return false;
    return QUALITY_PRESETS[currentQuality].enabled;
  }

  function release() {
    lastDrawCalls = 0;
    if (!resources) return;
    const {
      geometry,
      traceMaterial,
      denoiseMaterial,
      compositeMaterial,
      giTarget,
      denoiseTarget,
      outputTarget,
      outputTargetAlt,
    } = resources;
    for (const res of [
      geometry,
      traceMaterial,
      denoiseMaterial,
      compositeMaterial,
      giTarget,
      denoiseTarget,
      outputTarget,
      outputTargetAlt,
    ]) {
      res?.dispose();
    }
    resources = undefined;
  }

  function computeAllocatedBytes() {
    if (!resources) return 0;
    return (
      targetByteSize(resources.giTarget) +
      targetByteSize(resources.denoiseTarget) +
      targetByteSize(resources.outputTarget) +
      targetByteSize(resources.outputTargetAlt)
    );
  }

  function syncPipelineRegistration() {
    if (isActive()) {
      if (!removePass && typeof renderPipeline?.addPass === 'function') {
        removePass = renderPipeline.addPass('afterScene', giPass, 'g4-simplified-gi');
      }
    } else {
      if (removePass) {
        removePass();
        removePass = undefined;
      }
      release();
    }
  }

  function giPass({ renderer, camera, depthTexture, resolution, colorTexture, colorTarget }) {
    lastDrawCalls = 0;
    if (!isActive() || !depthTexture || !colorTexture || !camera?.isPerspectiveCamera || camera.reversedDepth) {
      return undefined;
    }

    const width = Math.max(1, Math.floor(resolution?.x ?? 1));
    const height = Math.max(1, Math.floor(resolution?.y ?? 1));
    const preset = QUALITY_PRESETS[currentQuality];
    const giWidth = Math.max(1, Math.ceil(width * preset.scale));
    const giHeight = Math.max(1, Math.ceil(height * preset.scale));

    resources ??= createResources();
    const {
      screenScene,
      screenCamera,
      quad,
      traceMaterial,
      denoiseMaterial,
      compositeMaterial,
      giTarget,
      denoiseTarget,
      outputTarget,
    } = resources;

    let activeOut = outputTarget;
    if (colorTexture === activeOut.texture || colorTarget === activeOut) {
      resources.outputTargetAlt ??= makeHdrTarget(width, height, THREE.LinearFilter);
      activeOut = resources.outputTargetAlt;
    }

    giTarget.setSize(giWidth, giHeight);
    denoiseTarget.setSize(giWidth, giHeight);
    outputTarget.setSize(width, height);
    if (resources.outputTargetAlt) {
      resources.outputTargetAlt.setSize(width, height);
    }

    const tu = traceMaterial.uniforms;
    tu.uColor.value = colorTexture;
    tu.uDepth.value = depthTexture;
    tu.uProjection.value.copy(camera.projectionMatrix);
    tu.uInverseProjection.value.copy(camera.projectionMatrixInverse);
    tu.uInverseView.value.copy(camera.matrixWorld);
    tu.uSize.value.set(width, height);
    tu.uGiSize.value.set(giWidth, giHeight);
    tu.uViewUp.value.set(0, 1, 0).transformDirection(camera.matrixWorldInverse);
    tu.uNear.value = camera.near ?? 0.1;
    tu.uSteps.value = preset.steps;
    tu.uRayRange.value = Number.isFinite(config.rayRangeMeters) ? config.rayRangeMeters : DEFAULT_CONFIG.rayRangeMeters;
    tu.uSkyBounceWeight.value = Number.isFinite(config.skyBounceWeight) ? config.skyBounceWeight : DEFAULT_CONFIG.skyBounceWeight;
    tu.uProbeSpacing.value = Number.isFinite(config.probeSpacingMeters) ? config.probeSpacingMeters : DEFAULT_CONFIG.probeSpacingMeters;
    tu.uProbeWeight.value = Number.isFinite(config.probeWeight) ? config.probeWeight : DEFAULT_CONFIG.probeWeight;
    tu.uSkyProbeColor.value.set(config.skyColor ?? DEFAULT_CONFIG.skyColor);
    tu.uGroundProbeColor.value.set(config.groundColor ?? DEFAULT_CONFIG.groundColor);

    denoiseMaterial.uniforms.uGiRaw.value = giTarget.texture;

    const cu = compositeMaterial.uniforms;
    cu.uColor.value = colorTexture;
    cu.uDepth.value = depthTexture;
    cu.uGiDenoised.value = denoiseTarget.texture;
    cu.uGiStrength.value = Number.isFinite(config.giStrength) ? config.giStrength : DEFAULT_CONFIG.giStrength;
    cu.uGiCompositeMode.value = normalizeGiCompositeMode(config.compositeMode);
    cu.uSize.value.set(width, height);
    cu.uNear.value = Number.isFinite(camera.near) ? camera.near : 0.1;
    cu.uFar.value = Number.isFinite(camera.far) ? camera.far : 2000;

    const previous = renderer.getRenderTarget?.() ?? null;
    const face = renderer.getActiveCubeFace?.() ?? 0;
    const mip = renderer.getActiveMipmapLevel?.() ?? 0;
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    try {
      quad.material = traceMaterial;
      renderer.setRenderTarget(giTarget);
      renderer.render(screenScene, screenCamera);

      quad.material = denoiseMaterial;
      renderer.setRenderTarget(denoiseTarget);
      renderer.render(screenScene, screenCamera);

      quad.material = compositeMaterial;
      renderer.setRenderTarget(activeOut);
      renderer.render(screenScene, screenCamera);

      lastDrawCalls = 3;
      return activeOut;
    } finally {
      if (renderer.setRenderTarget) {
        if (renderer.getActiveCubeFace) renderer.setRenderTarget(previous, face, mip);
        else renderer.setRenderTarget(previous);
      }
      renderer.autoClear = autoClear;
      tu.uColor.value = null;
      tu.uDepth.value = null;
      denoiseMaterial.uniforms.uGiRaw.value = null;
      cu.uColor.value = null;
      cu.uDepth.value = null;
      cu.uGiDenoised.value = null;
    }
  }

  syncPipelineRegistration();

  return {
    pass: giPass,
    setQuality(tier) {
      if (disposed) return;
      currentQuality = normalizeQuality(tier);
      syncPipelineRegistration();
    },
    setConfig(slot) {
      if (disposed || !slot || typeof slot !== 'object') return;
      Object.assign(config, slot);
      if (slot.enabled === undefined && slot.active !== undefined) {
        config.enabled = Boolean(slot.active);
      } else if (slot.enabled !== undefined) {
        config.enabled = Boolean(slot.enabled);
      }
      if (slot.compositeMode !== undefined) {
        config.compositeMode = normalizeGiCompositeMode(slot.compositeMode);
      }
      syncPipelineRegistration();
    },
    release,
    dispose() {
      if (disposed) return;
      disposed = true;
      removePass?.();
      removePass = undefined;
      release();
    },
    evidence() {
      const allocatedBytes = computeAllocatedBytes();
      const preset = QUALITY_PRESETS[currentQuality];
      return {
        active: isActive(),
        enabled: Boolean(config.enabled),
        quality: currentQuality,
        disposed,
        drawCalls: isActive() ? lastDrawCalls : 0,
        resolutionScale: isActive() ? preset.scale : 0,
        steps: isActive() ? preset.steps : 0,
        compositeMode: normalizeGiCompositeMode(config.compositeMode),
        allocatedBytes,
        bytes: allocatedBytes,
        targets: resources
          ? {
              gi: [resources.giTarget.width, resources.giTarget.height],
              denoise: [resources.denoiseTarget.width, resources.denoiseTarget.height],
              output: [resources.outputTarget.width, resources.outputTarget.height],
              ...(resources.outputTargetAlt
                ? { outputAlt: [resources.outputTargetAlt.width, resources.outputTargetAlt.height] }
                : {}),
            }
          : null,
        config: { ...config },
      };
    },
  };
}
