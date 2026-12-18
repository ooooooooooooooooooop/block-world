import * as THREE from 'three';
import { cloudLayoutUniforms } from './city-clouds.mjs';

const SHARED_CLOUD_LAYOUT = cloudLayoutUniforms();

const FULLSCREEN_VERTEX_SHADER = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const G4_CLOUD_SHADOW_SHADER = /* glsl */`
varying vec2 vUv;
uniform sampler2D uColor;
uniform sampler2D uDepth;
uniform mat4 uInverseProjection;
uniform mat4 uInverseView;
uniform float uIsOrthographic;
uniform float uTime;
uniform float uLoopPeriodSec;
uniform float uStrength;
uniform float uCoverage;
uniform float uSoftness;
uniform float uScalePrimary;
uniform float uScaleSecondary;
uniform float uFadeStart;
uniform float uFadeEnd;
uniform vec3 uSunDir;
uniform vec3 uShadowTint;
uniform float uCloudCount;
uniform float uCloudMinRadius;
uniform float uCloudMaxRadius;
uniform float uCloudAltitude;
uniform float uCloudDriftSpeed;
uniform float uCloudAngularScale;
uniform float uCloudDriftAngle;
uniform vec2 uCloudRingCenter;

float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float periodicValueNoise(vec2 p, float tilePeriod) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  vec2 i0 = mod(i, tilePeriod);
  vec2 i1 = mod(i + 1.0, tilePeriod);
  float a = hash21(vec2(i0.x, i0.y));
  float b = hash21(vec2(i1.x, i0.y));
  float c = hash21(vec2(i0.x, i1.y));
  float d = hash21(vec2(i1.x, i1.y));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float periodicFbm(vec2 worldXZ, float scale, vec2 driftDir, float phase) {
  const float BASE_PERIOD = 16.0;
  float total = 0.0;
  float amp = 0.55;
  float norm = 0.0;
  float freq = 1.0;
  for (int octave = 0; octave < 3; octave++) {
    float tilePeriod = BASE_PERIOD * freq;
    vec2 p = worldXZ * (scale * freq) + driftDir * (phase * tilePeriod);
    total += periodicValueNoise(p, tilePeriod) * amp;
    norm += amp;
    freq *= 2.0;
    amp *= 0.5;
  }
  return total / max(norm, 1e-5);
}

vec3 reconstructViewPos(vec2 uv, float depth) {
  vec4 ndc = vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  vec4 viewPos = uInverseProjection * ndc;
  if (uIsOrthographic > 0.5) {
    return viewPos.xyz;
  }
  return viewPos.xyz / max(viewPos.w, 1e-6);
}

void main() {
  vec4 base = texture2D(uColor, vUv);
  if (uStrength <= 0.0001) {
    gl_FragColor = base;
    return;
  }

  float depth = texture2D(uDepth, vUv).r;
  if (depth >= 0.999999) {
    gl_FragColor = base;
    return;
  }

  vec3 viewPos = reconstructViewPos(vUv, depth);
  float dist = uIsOrthographic > 0.5 ? length(viewPos.xy) : length(viewPos);
  float distFade = 1.0 - smoothstep(uFadeStart, max(uFadeEnd, uFadeStart + 1.0), dist);
  if (distFade <= 0.0001) {
    gl_FragColor = base;
    return;
  }

  vec3 worldPos = (uInverseView * vec4(viewPos, 1.0)).xyz;

  // Project along sun direction to the shared voxel cloud altitude so ground shadows align with visible clouds.
  vec2 sunHoriz = uSunDir.xz / max(uSunDir.y, 0.25);
  vec2 skyHitXZ = worldPos.xz + sunHoriz * max(0.0, uCloudAltitude - worldPos.y);

  vec2 ringDelta = skyHitXZ - uCloudRingCenter;
  float driftAngle = uCloudDriftAngle;
  float cosD = cos(driftAngle);
  float sinD = sin(driftAngle);
  vec2 rotatedSky = vec2(ringDelta.x * cosD - ringDelta.y * sinD, ringDelta.x * sinD + ringDelta.y * cosD);

  float phase = fract(driftAngle / 6.28318530718);

  float layerPrimary = periodicFbm(rotatedSky, uScalePrimary, vec2(1.0, 0.0), phase);
  float layerSecondary = periodicFbm(rotatedSky + vec2(3.7, 9.2), uScaleSecondary, vec2(1.0, 1.0), phase);
  float fbmCombined = layerPrimary * 0.65 + layerSecondary * 0.35;

  float skyR = length(rotatedSky);
  float ringInner = smoothstep(uCloudMinRadius * 0.55, uCloudMinRadius * 1.15, skyR);
  float ringOuter = 1.0 - smoothstep(uCloudMaxRadius * 0.9, uCloudMaxRadius * 1.15, skyR);
  float sectorAngle = atan(rotatedSky.y, rotatedSky.x);
  float sectorCoord = ((sectorAngle + 3.14159265) / 6.2831853) * max(uCloudCount, 1.0);
  float sectorIndex = floor(sectorCoord);
  float sectorPhase = fract(sectorCoord);
  float sectorJitter = hash21(vec2(sectorIndex, 17.0));
  float sectorMask = smoothstep(0.08, 0.38, 1.0 - abs(sectorPhase - (0.35 + 0.3 * sectorJitter)) * 2.0);
  float combined = mix(fbmCombined, fbmCombined * 0.55 + sectorMask * 0.45, ringInner * ringOuter);

  float edgeLow = clamp(1.0 - uCoverage - uSoftness * 0.5, 0.0, 0.98);
  float edgeHigh = clamp(1.0 - uCoverage + uSoftness * 0.5, edgeLow + 0.02, 1.0);
  float cloudMask = smoothstep(edgeLow, edgeHigh, combined);

  float shadowFactor = clamp(cloudMask * distFade * uStrength, 0.0, 1.0);
  vec3 shadedRgb = base.rgb * mix(vec3(1.0), uShadowTint, shadowFactor);
  gl_FragColor = vec4(shadedRgb, base.a);
}
`;

const QUALITY_PRESETS = Object.freeze({
  ultra: Object.freeze({ enabled: true, scale: 1 }),
  high: Object.freeze({ enabled: true, scale: 1 }),
  medium: Object.freeze({ enabled: false, scale: 0 }),
  low: Object.freeze({ enabled: false, scale: 0 }),
});

const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  loopPeriodSec: SHARED_CLOUD_LAYOUT.uCloudLoopPeriodSec.value,
  strength: 0.28,
  coverage: SHARED_CLOUD_LAYOUT.uCloudCoverage.value,
  softness: SHARED_CLOUD_LAYOUT.uCloudSoftness.value,
  scalePrimary: SHARED_CLOUD_LAYOUT.uCloudScalePrimary.value,
  scaleSecondary: SHARED_CLOUD_LAYOUT.uCloudScaleSecondary.value,
  fadeStartMeters: 420,
  fadeEndMeters: 1600,
  shadowTint: 0xb9cbe0,
  timeSec: 0,
  time: 'day',
  weather: 'clear',
  hour: null,
  rainWeight: 0,
  nightWeight: 0,
  sunElevationDeg: 55,
  sunAzimuthDeg: 145,
});

function normalizeQuality(tier) {
  return Object.hasOwn(QUALITY_PRESETS, tier) ? tier : 'high';
}

function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function smoothstepJS(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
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

function makeHdrTarget(width, height) {
  return new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    depthBuffer: false,
    stencilBuffer: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    colorSpace: THREE.LinearSRGBColorSpace,
  });
}

function createResources() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));

  const layout = cloudLayoutUniforms();
  const material = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERTEX_SHADER,
    fragmentShader: G4_CLOUD_SHADOW_SHADER,
    uniforms: {
      ...layout,
      uColor: { value: null },
      uDepth: { value: null },
      uInverseProjection: { value: new THREE.Matrix4() },
      uInverseView: { value: new THREE.Matrix4() },
      uIsOrthographic: { value: 0 },
      uTime: { value: 0 },
      uLoopPeriodSec: { value: DEFAULT_CONFIG.loopPeriodSec },
      uStrength: { value: DEFAULT_CONFIG.strength },
      uCoverage: { value: DEFAULT_CONFIG.coverage },
      uSoftness: { value: DEFAULT_CONFIG.softness },
      uScalePrimary: { value: DEFAULT_CONFIG.scalePrimary },
      uScaleSecondary: { value: DEFAULT_CONFIG.scaleSecondary },
      uFadeStart: { value: DEFAULT_CONFIG.fadeStartMeters },
      uFadeEnd: { value: DEFAULT_CONFIG.fadeEndMeters },
      uSunDir: { value: new THREE.Vector3(0.33, 0.82, -0.47).normalize() },
      uShadowTint: { value: new THREE.Color(DEFAULT_CONFIG.shadowTint) },
    },
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    blending: THREE.NoBlending,
  });
  material.customProgramCacheKey = () => 'g4-cloud-shadows-v1';

  const screenScene = new THREE.Scene();
  const screenCamera = new THREE.Camera();
  const quad = new THREE.Mesh(geometry, material);
  quad.frustumCulled = false;
  screenScene.add(quad);

  const outputTarget = makeHdrTarget(1, 1);

  return {
    geometry,
    material,
    screenScene,
    screenCamera,
    quad,
    outputTarget,
    outputTargetAlt: null,
  };
}

function resolveEnvironmentFactor(config, context = {}) {
  const weather = context.weather ?? config.weather;
  if (weather === 'rain' || weather === 'storm') return 0;

  const rainWeight = clamp01(context.rainWeight ?? config.rainWeight ?? 0);
  if (rainWeight >= 1) return 0;

  const timeMode = context.time ?? config.time;
  if (timeMode === 'night') return 0;

  const nightWeight = clamp01(context.nightWeight ?? config.nightWeight ?? 0);
  if (nightWeight >= 1) return 0;

  let hourFactor = 1;
  const hour = context.hour ?? config.hour;
  if (Number.isFinite(hour)) {
    const h = ((hour % 24) + 24) % 24;
    if (h >= 18.5 || h < 5.5) return 0;
    const dawn = smoothstepJS(5.5, 7.0, h);
    const dusk = 1 - smoothstepJS(17.0, 18.5, h);
    hourFactor = dawn * dusk;
  }

  let sunFactor = 1;
  const sunElevationDeg = context.sunElevationDeg ?? config.sunElevationDeg;
  if (Number.isFinite(sunElevationDeg)) {
    if (sunElevationDeg <= 0) return 0;
    sunFactor = smoothstepJS(0, 12, sunElevationDeg);
  }
  if (context.sunDir?.y !== undefined && context.sunDir.y <= 0) {
    return 0;
  }

  const timeModeFactor = timeMode === 'sunset' ? 0.65 : timeMode === 'morning' ? 0.92 : 1;
  return (1 - rainWeight) * (1 - nightWeight) * hourFactor * sunFactor * timeModeFactor;
}

export function createG4CloudShadows(renderPipeline, options = {}) {
  let resources;
  let removePass;
  let disposed = false;
  let currentQuality = normalizeQuality(options.quality ?? 'high');
  let lastDrawCalls = 0;
  let lastEffectiveStrength = 0;

  const config = {
    ...DEFAULT_CONFIG,
    ...(options.config ?? {}),
  };
  if (options.enabled !== undefined) config.enabled = Boolean(options.enabled);
  if (Number.isFinite(options.loopPeriodSec)) config.loopPeriodSec = options.loopPeriodSec;
  if (options.time !== undefined) config.time = options.time;
  if (options.weather !== undefined) config.weather = options.weather;
  if (options.hour !== undefined) config.hour = options.hour;
  if (options.rainWeight !== undefined) config.rainWeight = options.rainWeight;
  if (options.nightWeight !== undefined) config.nightWeight = options.nightWeight;

  function isActive() {
    if (disposed) return false;
    if (!config.enabled) return false;
    return QUALITY_PRESETS[currentQuality].enabled;
  }

  function release() {
    lastDrawCalls = 0;
    lastEffectiveStrength = 0;
    if (!resources) return;
    const {
      geometry,
      material,
      outputTarget,
      outputTargetAlt,
    } = resources;
    for (const res of [geometry, material, outputTarget, outputTargetAlt]) {
      res?.dispose();
    }
    resources = undefined;
  }

  function computeAllocatedBytes() {
    if (!resources) return 0;
    return (
      targetByteSize(resources.outputTarget) +
      targetByteSize(resources.outputTargetAlt)
    );
  }

  function syncPipelineRegistration() {
    if (isActive()) {
      if (!removePass && typeof renderPipeline?.addPass === 'function') {
        removePass = renderPipeline.addPass('afterScene', cloudShadowPass, 'g4-cloud-shadows');
      }
    } else {
      if (removePass) {
        removePass();
        removePass = undefined;
      }
      release();
    }
  }

  function cloudShadowPass(context = {}) {
    lastDrawCalls = 0;
    const { renderer, camera, depthTexture, resolution, colorTexture, colorTarget } = context;
    if (!isActive() || !depthTexture || !colorTexture || !camera) {
      lastEffectiveStrength = 0;
      return undefined;
    }

    const envSnapshot = typeof options.getEnvironment === 'function'
      ? { ...(options.getEnvironment() ?? {}), ...context }
      : context;
    const envFactor = resolveEnvironmentFactor(config, envSnapshot);
    const baseStrength = Number.isFinite(config.strength) ? Math.max(0, config.strength) : DEFAULT_CONFIG.strength;
    const effectiveStrength = baseStrength * envFactor;
    lastEffectiveStrength = effectiveStrength;

    // Rain/night automatic skip: 0 draw calls, passthrough original color target.
    if (effectiveStrength <= 0.0001) {
      return undefined;
    }

    const width = Math.max(1, Math.floor(resolution?.x ?? 1));
    const height = Math.max(1, Math.floor(resolution?.y ?? 1));

    resources ??= createResources();
    const { screenScene, screenCamera, material, outputTarget } = resources;

    let activeOut = outputTarget;
    if (colorTexture === activeOut.texture || colorTarget === activeOut) {
      resources.outputTargetAlt ??= makeHdrTarget(width, height);
      activeOut = resources.outputTargetAlt;
    }

    if (activeOut.width !== width || activeOut.height !== height) {
      activeOut.setSize(width, height);
    }

    const u = material.uniforms;
    u.uColor.value = colorTexture;
    u.uDepth.value = depthTexture;
    u.uInverseProjection.value.copy(camera.projectionMatrixInverse);
    u.uInverseView.value.copy(camera.matrixWorld);
    u.uIsOrthographic.value = camera.isOrthographicCamera ? 1.0 : 0.0;
    u.uTime.value = Number.isFinite(context.timeSec) ? context.timeSec : config.timeSec;
    u.uLoopPeriodSec.value = Number.isFinite(config.loopPeriodSec) && config.loopPeriodSec > 0
      ? config.loopPeriodSec
      : DEFAULT_CONFIG.loopPeriodSec;
    u.uStrength.value = effectiveStrength;
    u.uCoverage.value = Number.isFinite(config.coverage) ? clamp01(config.coverage) : DEFAULT_CONFIG.coverage;
    u.uSoftness.value = Number.isFinite(config.softness) ? Math.max(0.02, config.softness) : DEFAULT_CONFIG.softness;
    u.uScalePrimary.value = Number.isFinite(config.scalePrimary) ? config.scalePrimary : DEFAULT_CONFIG.scalePrimary;
    u.uScaleSecondary.value = Number.isFinite(config.scaleSecondary) ? config.scaleSecondary : DEFAULT_CONFIG.scaleSecondary;
    u.uFadeStart.value = Number.isFinite(config.fadeStartMeters) ? config.fadeStartMeters : DEFAULT_CONFIG.fadeStartMeters;
    u.uFadeEnd.value = Number.isFinite(config.fadeEndMeters) ? config.fadeEndMeters : DEFAULT_CONFIG.fadeEndMeters;
    u.uShadowTint.value.set(config.shadowTint ?? DEFAULT_CONFIG.shadowTint);
    if (context.cloudRingCenter?.isVector2) {
      u.uCloudRingCenter.value.copy(context.cloudRingCenter);
    } else if (context.cloudRingCenter && Number.isFinite(context.cloudRingCenter.x) && Number.isFinite(context.cloudRingCenter.y)) {
      u.uCloudRingCenter.value.set(context.cloudRingCenter.x, context.cloudRingCenter.y);
    }
    if (Number.isFinite(context.cloudDriftAngle)) {
      u.uCloudDriftAngle.value = context.cloudDriftAngle;
    } else {
      u.uCloudDriftAngle.value = u.uTime.value * (u.uCloudDriftSpeed.value / Math.max(u.uCloudAngularScale.value, 1.0));
    }

    if (context.sunDir?.isVector3) {
      u.uSunDir.value.copy(context.sunDir).normalize();
    } else {
      const elev = THREE.MathUtils.degToRad(Number.isFinite(config.sunElevationDeg) ? config.sunElevationDeg : DEFAULT_CONFIG.sunElevationDeg);
      const azim = THREE.MathUtils.degToRad(Number.isFinite(config.sunAzimuthDeg) ? config.sunAzimuthDeg : DEFAULT_CONFIG.sunAzimuthDeg);
      u.uSunDir.value.set(
        Math.cos(elev) * Math.sin(azim),
        Math.sin(elev),
        Math.cos(elev) * Math.cos(azim)
      ).normalize();
    }

    const previous = renderer.getRenderTarget?.() ?? null;
    const face = renderer.getActiveCubeFace?.() ?? 0;
    const mip = renderer.getActiveMipmapLevel?.() ?? 0;
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    try {
      renderer.setRenderTarget(activeOut);
      renderer.render(screenScene, screenCamera);
      lastDrawCalls = 1;
      return activeOut;
    } finally {
      if (renderer.setRenderTarget) {
        if (renderer.getActiveCubeFace) renderer.setRenderTarget(previous, face, mip);
        else renderer.setRenderTarget(previous);
      }
      renderer.autoClear = autoClear;
      u.uColor.value = null;
      u.uDepth.value = null;
    }
  }

  syncPipelineRegistration();

  return {
    pass: cloudShadowPass,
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
      syncPipelineRegistration();
    },
    setEnvironment(env) {
      if (disposed || !env || typeof env !== 'object') return;
      for (const key of ['time', 'weather', 'hour', 'rainWeight', 'nightWeight', 'sunElevationDeg', 'sunAzimuthDeg']) {
        if (env[key] !== undefined) config[key] = env[key];
      }
    },
    setTime(timeSec) {
      if (disposed || !Number.isFinite(timeSec)) return;
      config.timeSec = timeSec;
    },
    update(deltaSec) {
      if (disposed || !Number.isFinite(deltaSec)) return;
      config.timeSec += deltaSec;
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
      return {
        active: isActive(),
        enabled: Boolean(config.enabled),
        quality: currentQuality,
        disposed,
        drawCalls: isActive() ? lastDrawCalls : 0,
        pointLights: 0,
        loopPeriodSec: config.loopPeriodSec,
        effectiveStrength: isActive() ? lastEffectiveStrength : 0,
        allocatedBytes,
        bytes: allocatedBytes,
        targets: resources
          ? {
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
