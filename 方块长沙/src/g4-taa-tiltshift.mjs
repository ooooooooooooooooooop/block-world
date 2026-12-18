import * as THREE from 'three';

const VALID_QUALITIES = new Set(['low', 'medium', 'high', 'ultra']);
const TILT_SHIFT_MODES = new Set(['photo-only', 'always', 'off']);
const HALTON_PERIOD = 16;
const BYTES_PER_RGBA16F_PIXEL = 8;

function normalizeTiltShiftMode(value, fallback = 'photo-only') {
  return TILT_SHIFT_MODES.has(value) ? value : fallback;
}

/**
 * Compute the 1-based Halton sequence value in [0, 1) for the given base.
 * @param {number} index
 * @param {number} base
 * @returns {number}
 */
export function halton(index, base) {
  let result = 0;
  let f = 1 / base;
  let i = Math.max(1, Math.floor(index));
  while (i > 0) {
    result += f * (i % base);
    i = Math.floor(i / base);
    f /= base;
  }
  return result;
}

/**
 * Apply sub-pixel NDC jitter to a camera's projectionMatrix, saving the
 * original unjittered matrix for later restoration.
 * @param {THREE.Camera} camera
 * @param {number} ndcOffsetX
 * @param {number} ndcOffsetY
 * @param {WeakMap<THREE.Camera, THREE.Matrix4>} [savedMap]
 */
export function applyProjectionJitter(camera, ndcOffsetX, ndcOffsetY, savedMap) {
  if (!camera?.projectionMatrix) return;
  if (savedMap && !savedMap.has(camera)) {
    savedMap.set(camera, camera.projectionMatrix.clone());
  }
  const elements = camera.projectionMatrix.elements;
  if (elements[15] === 0) {
    // Perspective projection: w_clip = -z_view, so subtracting shifts NDC by +ndcOffset
    elements[8] -= ndcOffsetX;
    elements[9] -= ndcOffsetY;
  } else {
    // Orthographic projection: w_clip = 1, so adding shifts NDC by +ndcOffset
    elements[12] += ndcOffsetX;
    elements[13] += ndcOffsetY;
  }
  camera.projectionMatrixInverse?.copy(camera.projectionMatrix).invert();
}

/**
 * Restore a camera's projectionMatrix from its saved unjittered copy.
 * @param {THREE.Camera} camera
 * @param {WeakMap<THREE.Camera, THREE.Matrix4>} savedMap
 * @returns {boolean}
 */
export function restoreProjectionJitter(camera, savedMap) {
  const saved = savedMap?.get(camera);
  if (!saved || !camera?.projectionMatrix) return false;
  camera.projectionMatrix.copy(saved);
  camera.projectionMatrixInverse?.copy(saved).invert();
  savedMap.delete(camera);
  return true;
}

const VERTEX_SHADER = /* glsl */`
varying vec2 screenUv;
void main() {
  screenUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const TAA_FRAGMENT_SHADER = /* glsl */`
varying vec2 screenUv;
uniform sampler2D currentColor;
uniform sampler2D historyColor;
uniform sampler2D depthTexture;
uniform vec2 texel;
uniform vec2 jitterUv;
uniform mat4 invViewProjection;
uniform mat4 prevViewProjection;
uniform float historyClampGamma;
uniform float historyBlend;
uniform float hasHistory;
uniform float sharpenStrength;

vec3 sanitizeRgb(vec3 c, float hi) {
  return vec3(
    (c.r >= 0.0 && c.r <= hi) ? c.r : 0.0,
    (c.g >= 0.0 && c.g <= hi) ? c.g : 0.0,
    (c.b >= 0.0 && c.b <= hi) ? c.b : 0.0
  );
}

vec3 rgbToYcocg(vec3 rgb) {
  float y = dot(rgb, vec3(0.25, 0.5, 0.25));
  float co = dot(rgb, vec3(0.5, 0.0, -0.5));
  float cg = dot(rgb, vec3(-0.25, 0.5, -0.25));
  return vec3(y, co, cg);
}

vec3 ycocgToRgb(vec3 ycocg) {
  float y = ycocg.x;
  float co = ycocg.y;
  float cg = ycocg.z;
  return vec3(y + co - cg, y + cg, y - co - cg);
}

float sharpenLuma(vec3 rgb) {
  return dot(rgb, vec3(0.2126, 0.7152, 0.0722));
}

// RCAS-style robust contrast-adaptive sharpening: 5-tap cross neighborhood,
// local min/max adaptive gain, luminance-domain delta reapplied uniformly to RGB
// so hue does not shift. Sharpen lobe is capped at 0.25. Zero strength
// short-circuits to the untouched TAA resolve result.
vec3 robustSharpen(vec3 centerRgb, vec2 uv) {
  if (sharpenStrength <= 0.0) {
    return centerRgb;
  }
  vec3 c = sanitizeRgb(centerRgb, 64.0);
  vec2 lo = 0.5 * texel;
  vec2 hi = 1.0 - 0.5 * texel;
  vec3 nTap = sanitizeRgb(texture2D(currentColor, clamp(uv + vec2(0.0, texel.y), lo, hi)).rgb, 64.0);
  vec3 sTap = sanitizeRgb(texture2D(currentColor, clamp(uv - vec2(0.0, texel.y), lo, hi)).rgb, 64.0);
  vec3 eTap = sanitizeRgb(texture2D(currentColor, clamp(uv + vec2(texel.x, 0.0), lo, hi)).rgb, 64.0);
  vec3 wTap = sanitizeRgb(texture2D(currentColor, clamp(uv - vec2(texel.x, 0.0), lo, hi)).rgb, 64.0);
  float lC = sharpenLuma(c);
  float lN = sharpenLuma(nTap);
  float lS = sharpenLuma(sTap);
  float lE = sharpenLuma(eTap);
  float lW = sharpenLuma(wTap);
  float lMin = min(lC, min(min(lN, lS), min(lE, lW)));
  float lMax = max(lC, max(max(lN, lS), max(lE, lW)));
  float range = max(lMax - lMin, 1e-5);
  // Local min/max adaptive weight: flat patches and already-hard edges get little/no boost.
  float adaptiveWeight = clamp(1.0 - range, 0.0, 1.0) * clamp(range * 8.0, 0.0, 1.0);
  // Lobe cap <= 0.25.
  float lobe = min(max(sharpenStrength, 0.0), 1.0) * 0.25;
  float highPass = (lN + lS + lE + lW) * 0.25 - lC;
  float delta = clamp(highPass, -range * 0.5, range * 0.5) * adaptiveWeight * lobe;
  float targetLuma = clamp(lC + delta, lMin, lMax);
  if (lC <= 1e-4) {
    return c;
  }
  float ratio = clamp(targetLuma / lC, 0.0, 1.0 + lobe);
  return max(c * ratio, vec3(0.0));
}

void main() {
  vec2 unjitteredUv = clamp(screenUv + jitterUv, 0.0, 1.0);
  vec4 currentSample = texture2D(currentColor, unjitteredUv);
  vec3 currentRgb = sanitizeRgb(currentSample.rgb, 64.0);
  float rawAlpha = texture2D(currentColor, screenUv).a;

  if (hasHistory < 0.5) {
    gl_FragColor = vec4(sanitizeRgb(robustSharpen(currentRgb, unjitteredUv), 64.0), rawAlpha);
    return;
  }

  float depth = texture2D(depthTexture, unjitteredUv).r;
  vec4 clipPos = vec4(screenUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  vec4 worldPos = invViewProjection * clipPos;
  worldPos /= max(abs(worldPos.w), 1e-6) * (worldPos.w < 0.0 ? -1.0 : 1.0);

  vec4 prevClip = prevViewProjection * worldPos;
  vec2 prevUv = (prevClip.xy / max(abs(prevClip.w), 1e-6)) * 0.5 + 0.5;

  if (prevClip.w <= 0.0 || prevUv.x < 0.0 || prevUv.x > 1.0 || prevUv.y < 0.0 || prevUv.y > 1.0) {
    gl_FragColor = vec4(sanitizeRgb(robustSharpen(currentRgb, unjitteredUv), 64.0), rawAlpha);
    return;
  }

  // 3x3 neighborhood Variance Clipping in YCoCg space
  vec3 m1 = vec3(0.0);
  vec3 m2 = vec3(0.0);
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 sampleUv = clamp(unjitteredUv + vec2(float(x), float(y)) * texel, 0.5 * texel, 1.0 - 0.5 * texel);
      vec3 neighbor = rgbToYcocg(sanitizeRgb(texture2D(currentColor, sampleUv).rgb, 64.0));
      m1 += neighbor;
      m2 += neighbor * neighbor;
    }
  }
  vec3 mean = m1 / 9.0;
  vec3 stdDev = sqrt(max(m2 / 9.0 - mean * mean, vec3(0.0)));
  vec3 boxMin = mean - historyClampGamma * stdDev;
  vec3 boxMax = mean + historyClampGamma * stdDev;

  vec3 historyRgb = sanitizeRgb(texture2D(historyColor, prevUv).rgb, 64.0);
  vec3 historyYcocg = clamp(rgbToYcocg(historyRgb), boxMin, boxMax);
  vec3 clampedHistoryRgb = sanitizeRgb(ycocgToRgb(historyYcocg), 64.0);

  float velocityPx = length((prevUv - screenUv) / texel);
  float adaptiveBlend = mix(historyBlend, historyBlend * 0.5, clamp(velocityPx * 0.08, 0.0, 1.0));
  vec3 resolved = sanitizeRgb(mix(currentRgb, clampedHistoryRgb, adaptiveBlend), 64.0);
  resolved = sanitizeRgb(robustSharpen(resolved, unjitteredUv), 64.0);

  // Preserve RGBA16F contract: alpha = 1 - reflectivity (strict unjittered passthrough)
  gl_FragColor = vec4(resolved, rawAlpha);
}`;

const TILTSHIFT_FRAGMENT_SHADER = /* glsl */`
varying vec2 screenUv;
uniform sampler2D sourceColor;
uniform sampler2D depthTexture;
uniform vec2 texel;
uniform vec2 uJitterUv;
uniform vec2 clipPlanes;
uniform float uIsOrthographic;
uniform float focusDistanceMeters;
uniform float apertureFStop;
uniform float tiltShiftBlurPx;
uniform float uAutoFocus;

vec3 sanitizeRgb(vec3 c, float hi) {
  return vec3(
    (c.r >= 0.0 && c.r <= hi) ? c.r : 0.0,
    (c.g >= 0.0 && c.g <= hi) ? c.g : 0.0,
    (c.b >= 0.0 && c.b <= hi) ? c.b : 0.0
  );
}

float linearDepth(float depth) {
  float uNear = clipPlanes.x;
  float uFar = clipPlanes.y;
  return uIsOrthographic > 0.5
    ? mix(uNear, uFar, depth)
    : (2.0 * uNear * uFar) / max(uFar + uNear - (depth * 2.0 - 1.0) * (uFar - uNear), 1e-4);
}

// Photo mode auto-focus: follow a spatially smoothed screen-center depth.
// Falls back to the configured focusDistanceMeters when depth is unavailable.
float resolveFocusDistance() {
  if (uAutoFocus <= 0.5) {
    return focusDistanceMeters;
  }
  vec2 centerUv = vec2(0.5);
  float centerRaw = texture2D(depthTexture, centerUv).r;
  if (centerRaw >= 1.0) {
    return focusDistanceMeters;
  }
  float centerDepth = linearDepth(centerRaw);
  vec2 stepUv = texel * 4.0;
  vec2 taps[4];
  taps[0] = vec2(stepUv.x, 0.0);
  taps[1] = vec2(-stepUv.x, 0.0);
  taps[2] = vec2(0.0, stepUv.y);
  taps[3] = vec2(-stepUv.y);
  float sum = centerDepth * 0.6;
  float weight = 0.6;
  for (int i = 0; i < 4; i++) {
    float raw = texture2D(depthTexture, clamp(centerUv + taps[i], 0.0, 1.0)).r;
    if (raw < 1.0) {
      float d = clamp(linearDepth(raw), centerDepth * 0.5, centerDepth * 2.0);
      sum += d * 0.1;
      weight += 0.1;
    }
  }
  float smoothFocus = clamp(sum / weight, 0.5, clipPlanes.y);
  return mix(focusDistanceMeters, smoothFocus, 0.85);
}

void main() {
  vec4 centerSample = texture2D(sourceColor, screenUv);
  vec3 centerRgb = sanitizeRgb(centerSample.rgb, 64.0);
  if (tiltShiftBlurPx <= 0.05) {
    gl_FragColor = vec4(centerRgb, centerSample.a);
    return;
  }

  vec2 depthUv = clamp(screenUv + uJitterUv, 0.0, 1.0);
  float depth = texture2D(depthTexture, depthUv).r;
  float viewZ = depth >= 1.0 ? clipPlanes.y : linearDepth(depth);
  float focusDist = resolveFocusDistance();
  float depthDelta = abs(viewZ - focusDist);
  float depthRange = max(focusDist * apertureFStop * 0.25, 0.5);
  float depthCoc = clamp(depthDelta / depthRange, 0.0, 1.0);
  float bandCoc = clamp(abs(screenUv.y - 0.5) * 2.0 - 0.18, 0.0, 1.0);
  float coc = clamp(max(depthCoc * 0.75, bandCoc * 0.85), 0.0, 1.0);
  float radius = coc * tiltShiftBlurPx;

  if (radius <= 0.15) {
    gl_FragColor = vec4(centerRgb, centerSample.a);
    return;
  }

  vec3 accum = centerRgb;
  float totalWeight = 1.0;

  // 8-tap circular Poisson-like gather
  vec2 offsets[8];
  offsets[0] = vec2(-0.7071, -0.7071);
  offsets[1] = vec2( 0.7071, -0.7071);
  offsets[2] = vec2(-0.7071,  0.7071);
  offsets[3] = vec2( 0.7071,  0.7071);
  offsets[4] = vec2(-1.0,     0.0);
  offsets[5] = vec2( 1.0,     0.0);
  offsets[6] = vec2( 0.0,    -1.0);
  offsets[7] = vec2( 0.0,     1.0);

  for (int i = 0; i < 8; i++) {
    vec2 tapUv = clamp(screenUv + offsets[i] * radius * texel, 0.5 * texel, 1.0 - 0.5 * texel);
    accum += sanitizeRgb(texture2D(sourceColor, tapUv).rgb, 64.0);
    totalWeight += 1.0;
  }

  // Preserve RGBA16F contract: alpha = 1 - reflectivity
  gl_FragColor = vec4(accum / totalWeight, centerSample.a);
}`;

function createHdrTarget(width, height) {
  return new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    colorSpace: THREE.LinearSRGBColorSpace,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    samples: 0,
    depthBuffer: false,
    stencilBuffer: false,
  });
}

function targetBytes(rt) {
  return rt ? BYTES_PER_RGBA16F_PIXEL * rt.width * rt.height : 0;
}

/**
 * Create G4-c TAA temporal anti-aliasing and optional tilt-shift miniature DoF module.
 * Registers on the render pipeline's `beforeComposite` stage.
 * @param {object} renderPipeline
 * @param {object} [options]
 */
export function createG4TaaTiltShift(renderPipeline, options = {}) {
  const config = {
    taaEnabled: options.taaEnabled ?? true,
    historyClampGamma: Number.isFinite(options.historyClampGamma) ? options.historyClampGamma : 1.25,
    historyBlend: Number.isFinite(options.historyBlend) ? options.historyBlend : 0.88,
    tiltShiftEnabled: options.tiltShiftEnabled ?? false,
    focusDistanceMeters: Number.isFinite(options.focusDistanceMeters) ? options.focusDistanceMeters : 45.0,
    apertureFStop: Number.isFinite(options.apertureFStop) ? options.apertureFStop : 2.8,
    tiltShiftBlurPx: Number.isFinite(options.tiltShiftBlurPx) ? options.tiltShiftBlurPx : 6.0,
    sharpenStrength: Number.isFinite(options.sharpenStrength)
      ? Math.min(1.0, Math.max(0.0, options.sharpenStrength))
      : 0.0,
    tiltShiftMode: normalizeTiltShiftMode(options.tiltShiftMode),
    photoMode: Boolean(options.photoMode),
  };

  let quality = VALID_QUALITIES.has(options.quality) ? options.quality : 'high';
  let disposed = false;
  let removePass;

  // Ping-Pong history targets + independent output target (no depth attachment)
  let historyTargets = [null, null];
  let outputTarget = null;
  let readIndex = 0;
  let hasHistory = false;
  let targetWidth = 0;
  let targetHeight = 0;

  // Jitter & matrix state
  let frameIndex = 0;
  let currentJitter = {
    index: 0,
    pixelOffsetX: 0,
    pixelOffsetY: 0,
    ndcOffsetX: 0,
    ndcOffsetY: 0,
    uvOffsetX: 0,
    uvOffsetY: 0,
  };
  const savedProjections = new WeakMap();
  const currentViewProj = new THREE.Matrix4();
  const prevViewProj = new THREE.Matrix4();
  const invViewProj = new THREE.Matrix4();
  const unjitteredProj = new THREE.Matrix4();

  // Fullscreen screen-pass resources (lazily created on first draw)
  let screenResources = null;

  function isTaaActive() {
    return !disposed && quality !== 'low' && Boolean(config.taaEnabled);
  }

  function isTiltShiftActive() {
    if (disposed || quality === 'low' || !config.tiltShiftEnabled) return false;
    if (config.tiltShiftMode === 'always') return true;
    if (config.tiltShiftMode === 'photo-only') return Boolean(config.photoMode);
    return false;
  }

  function isAnyPassActive() {
    return isTaaActive() || isTiltShiftActive();
  }

  function releaseHistoryTargets() {
    for (let i = 0; i < 2; i++) {
      historyTargets[i]?.dispose();
      historyTargets[i] = null;
    }
    readIndex = 0;
    hasHistory = false;
  }

  function releaseOutputTarget() {
    outputTarget?.dispose();
    outputTarget = null;
  }

  function releaseTargets() {
    releaseHistoryTargets();
    releaseOutputTarget();
    targetWidth = 0;
    targetHeight = 0;
  }

  function releaseScreenResources() {
    if (!screenResources) return;
    screenResources.geometry.dispose();
    screenResources.taaMaterial.dispose();
    screenResources.tiltShiftMaterial.dispose();
    screenResources = null;
  }

  function ensureScreenResources() {
    if (screenResources) return screenResources;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));

    const taaMaterial = new THREE.ShaderMaterial({
      vertexShader: VERTEX_SHADER,
      fragmentShader: TAA_FRAGMENT_SHADER,
      uniforms: {
        currentColor: { value: null },
        historyColor: { value: null },
        depthTexture: { value: null },
        texel: { value: new THREE.Vector2() },
        jitterUv: { value: new THREE.Vector2() },
        invViewProjection: { value: invViewProj },
        prevViewProjection: { value: prevViewProj },
        historyClampGamma: { value: config.historyClampGamma },
        historyBlend: { value: config.historyBlend },
        hasHistory: { value: 0 },
        sharpenStrength: { value: config.sharpenStrength },
      },
      toneMapped: false,
      depthTest: false,
      depthWrite: false,
    });

    const tiltShiftMaterial = new THREE.ShaderMaterial({
      vertexShader: VERTEX_SHADER,
      fragmentShader: TILTSHIFT_FRAGMENT_SHADER,
      uniforms: {
        sourceColor: { value: null },
        depthTexture: { value: null },
        texel: { value: new THREE.Vector2() },
        uJitterUv: { value: new THREE.Vector2() },
        clipPlanes: { value: new THREE.Vector2(0.1, 1000) },
        uIsOrthographic: { value: 0.0 },
        focusDistanceMeters: { value: config.focusDistanceMeters },
        apertureFStop: { value: config.apertureFStop },
        tiltShiftBlurPx: { value: config.tiltShiftBlurPx },
        uAutoFocus: { value: 0.0 },
      },
      toneMapped: false,
      depthTest: false,
      depthWrite: false,
    });

    const scene = new THREE.Scene();
    const mesh = new THREE.Mesh(geometry, taaMaterial);
    mesh.frustumCulled = false;
    scene.add(mesh);
    const camera = new THREE.Camera();

    screenResources = { geometry, taaMaterial, tiltShiftMaterial, scene, mesh, camera };
    return screenResources;
  }

  function ensureTargets(width, height) {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    const sizeChanged = w !== targetWidth || h !== targetHeight;

    if (sizeChanged) {
      releaseTargets();
      targetWidth = w;
      targetHeight = h;
    }

    if (isTaaActive()) {
      if (!historyTargets[0]) historyTargets[0] = createHdrTarget(w, h);
      if (!historyTargets[1]) historyTargets[1] = createHdrTarget(w, h);
    } else {
      releaseHistoryTargets();
    }

    if (isTiltShiftActive()) {
      if (!outputTarget) outputTarget = createHdrTarget(w, h);
    } else {
      releaseOutputTarget();
    }
  }

  function syncPassRegistration() {
    if (isAnyPassActive()) {
      removePass ??= renderPipeline?.addPass?.('beforeComposite', beforeCompositePass, 'g4TaaTiltShift');
    } else if (removePass) {
      removePass();
      removePass = undefined;
      releaseTargets();
    }
  }

  function computeAllocatedBytes() {
    if (disposed || !isAnyPassActive()) return 0;
    return targetBytes(historyTargets[0]) + targetBytes(historyTargets[1]) + targetBytes(outputTarget);
  }

  function nextJitter(width, height) {
    const w = Math.max(1, Number(width) || 1);
    const h = Math.max(1, Number(height) || 1);
    if (!isTaaActive()) {
      currentJitter = {
        index: 0,
        pixelOffsetX: 0,
        pixelOffsetY: 0,
        ndcOffsetX: 0,
        ndcOffsetY: 0,
        uvOffsetX: 0,
        uvOffsetY: 0,
      };
      return { ...currentJitter };
    }

    const index = (frameIndex % HALTON_PERIOD) + 1;
    frameIndex += 1;
    const pixelOffsetX = halton(index, 2) - 0.5;
    const pixelOffsetY = halton(index, 3) - 0.5;
    currentJitter = {
      index,
      pixelOffsetX,
      pixelOffsetY,
      ndcOffsetX: (2 * pixelOffsetX) / w,
      ndcOffsetY: (2 * pixelOffsetY) / h,
      uvOffsetX: pixelOffsetX / w,
      uvOffsetY: pixelOffsetY / h,
    };
    return { ...currentJitter };
  }

  function applyJitter(camera, width, height) {
    if (!isTaaActive()) {
      return nextJitter(width, height);
    }
    const jitter = nextJitter(width, height);
    applyProjectionJitter(camera, jitter.ndcOffsetX, jitter.ndcOffsetY, savedProjections);
    return jitter;
  }

  function restoreJitter(camera) {
    return restoreProjectionJitter(camera, savedProjections);
  }

  function resetHistory() {
    hasHistory = false;
    readIndex = 0;
    frameIndex = 0;
  }

  function beforeCompositePass(context) {
    if (disposed || !isAnyPassActive()) return undefined;
    const { renderer, camera, resolution, colorTexture, colorTarget, depthTexture, mainTarget } = context;
    if (!renderer || !colorTexture || !resolution) return undefined;

    const width = Math.max(1, Math.floor(resolution.x));
    const height = Math.max(1, Math.floor(resolution.y));
    ensureTargets(width, height);

    const res = ensureScreenResources();
    const previousTarget = renderer.getRenderTarget?.() ?? null;
    const face = renderer.getActiveCubeFace?.() ?? 0;
    const mip = renderer.getActiveMipmapLevel?.() ?? 0;
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;

    let activeSourceTexture = colorTexture;
    let finalOutputTarget = null;

    try {
      if (isTaaActive()) {
        const writeIndex = 1 - readIndex;
        const readTarget = historyTargets[readIndex];
        const writeTarget = historyTargets[writeIndex];

        // Guard against feedback loop or writing back to mainTarget
        if (writeTarget === colorTarget || writeTarget === mainTarget || writeTarget === readTarget) {
          throw new Error('TAA Ping-Pong feedback loop violation');
        }

        if (camera?.projectionMatrix && camera?.matrixWorldInverse) {
          const saved = savedProjections.get(camera);
          unjitteredProj.copy(saved ?? camera.projectionMatrix);
          currentViewProj.multiplyMatrices(unjitteredProj, camera.matrixWorldInverse);
          invViewProj.copy(currentViewProj).invert();
        } else {
          currentViewProj.identity();
          invViewProj.identity();
        }

        const u = res.taaMaterial.uniforms;
        u.currentColor.value = activeSourceTexture;
        u.historyColor.value = readTarget.texture;
        u.depthTexture.value = depthTexture ?? null;
        u.texel.value.set(1 / width, 1 / height);
        u.jitterUv.value.set(currentJitter.uvOffsetX, currentJitter.uvOffsetY);
        u.historyClampGamma.value = config.historyClampGamma;
        u.historyBlend.value = config.historyBlend;
        u.hasHistory.value = hasHistory && depthTexture ? 1 : 0;
        u.sharpenStrength.value = config.sharpenStrength;

        res.mesh.material = res.taaMaterial;
        renderer.setRenderTarget(writeTarget);
        renderer.render(res.scene, res.camera);

        readIndex = writeIndex;
        prevViewProj.copy(currentViewProj);
        hasHistory = true;
        activeSourceTexture = writeTarget.texture;
        finalOutputTarget = writeTarget;
      }

      if (isTiltShiftActive() && outputTarget) {
        if (outputTarget === colorTarget || outputTarget === mainTarget || outputTarget === historyTargets[readIndex]) {
          throw new Error('Tilt-Shift output target aliasing violation');
        }
        const u = res.tiltShiftMaterial.uniforms;
        u.sourceColor.value = activeSourceTexture;
        u.depthTexture.value = depthTexture ?? null;
        u.texel.value.set(1 / width, 1 / height);
        if (isTaaActive()) {
          u.uJitterUv.value.set(currentJitter.uvOffsetX, currentJitter.uvOffsetY);
        } else {
          u.uJitterUv.value.set(0, 0);
        }
        if (camera && Number.isFinite(camera.near) && Number.isFinite(camera.far)) {
          u.clipPlanes.value.set(camera.near, camera.far);
        }
        u.uIsOrthographic.value = camera?.isOrthographicCamera ? 1.0 : 0.0;
        u.focusDistanceMeters.value = config.focusDistanceMeters;
        u.apertureFStop.value = config.apertureFStop;
        u.tiltShiftBlurPx.value = depthTexture ? config.tiltShiftBlurPx : 0;
        u.uAutoFocus.value = config.photoMode && depthTexture ? 1.0 : 0.0;

        res.mesh.material = res.tiltShiftMaterial;
        renderer.setRenderTarget(outputTarget);
        renderer.render(res.scene, res.camera);
        finalOutputTarget = outputTarget;
      }

      return finalOutputTarget ?? undefined;
    } finally {
      renderer.setRenderTarget?.(previousTarget, face, mip);
      renderer.autoClear = autoClear;
      res.taaMaterial.uniforms.currentColor.value = null;
      res.taaMaterial.uniforms.historyColor.value = null;
      res.taaMaterial.uniforms.depthTexture.value = null;
      res.tiltShiftMaterial.uniforms.sourceColor.value = null;
      res.tiltShiftMaterial.uniforms.depthTexture.value = null;
    }
  }

  function resize(width, height) {
    if (disposed) return;
    if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
      const w = Math.floor(width);
      const h = Math.floor(height);
      if (w !== targetWidth || h !== targetHeight) {
        ensureTargets(w, h);
        hasHistory = false;
      }
    } else {
      releaseTargets();
    }
  }

  function setQuality(tier) {
    if (disposed) return;
    quality = VALID_QUALITIES.has(tier) ? tier : 'high';
    if (quality === 'low') {
      releaseTargets();
    }
    syncPassRegistration();
  }

  function setConfig(slot) {
    if (disposed || !slot || typeof slot !== 'object') return;
    const wasTiltActive = isTiltShiftActive();
    if (Object.hasOwn(slot, 'taaEnabled')) {
      const nextTaa = Boolean(slot.taaEnabled);
      if (!nextTaa && config.taaEnabled) {
        releaseHistoryTargets();
        frameIndex = 0;
      }
      config.taaEnabled = nextTaa;
    }
    if (Object.hasOwn(slot, 'historyClampGamma') && Number.isFinite(slot.historyClampGamma)) {
      config.historyClampGamma = Math.min(3.0, Math.max(0.5, slot.historyClampGamma));
    }
    if (Object.hasOwn(slot, 'historyBlend') && Number.isFinite(slot.historyBlend)) {
      config.historyBlend = Math.min(0.96, Math.max(0.1, slot.historyBlend));
    }
    if (Object.hasOwn(slot, 'tiltShiftEnabled')) {
      config.tiltShiftEnabled = Boolean(slot.tiltShiftEnabled);
    }
    if (Object.hasOwn(slot, 'focusDistanceMeters') && Number.isFinite(slot.focusDistanceMeters)) {
      config.focusDistanceMeters = Math.max(0.5, slot.focusDistanceMeters);
    }
    if (Object.hasOwn(slot, 'apertureFStop') && Number.isFinite(slot.apertureFStop)) {
      config.apertureFStop = Math.min(22.0, Math.max(1.0, slot.apertureFStop));
    }
    if (Object.hasOwn(slot, 'tiltShiftBlurPx') && Number.isFinite(slot.tiltShiftBlurPx)) {
      config.tiltShiftBlurPx = Math.min(24.0, Math.max(0.0, slot.tiltShiftBlurPx));
    }
    if (Object.hasOwn(slot, 'sharpenStrength') && Number.isFinite(slot.sharpenStrength)) {
      config.sharpenStrength = Math.min(1.0, Math.max(0.0, slot.sharpenStrength));
    }
    if (Object.hasOwn(slot, 'tiltShiftMode') && TILT_SHIFT_MODES.has(slot.tiltShiftMode)) {
      config.tiltShiftMode = slot.tiltShiftMode;
    }
    if (Object.hasOwn(slot, 'photoMode')) {
      config.photoMode = Boolean(slot.photoMode);
    }
    if (wasTiltActive && !isTiltShiftActive()) {
      releaseOutputTarget();
    }
    syncPassRegistration();
  }

  function wantsMsaaDisabled() {
    return isTaaActive();
  }

  function evidence() {
    const allocatedBytes = computeAllocatedBytes();
    const targetCount = Number(Boolean(historyTargets[0])) + Number(Boolean(historyTargets[1])) + Number(Boolean(outputTarget));
    return {
      allocatedBytes,
      bytes: allocatedBytes,
      targets: targetCount,
      width: targetWidth,
      height: targetHeight,
      quality,
      taaEnabled: isTaaActive(),
      tiltShiftEnabled: isTiltShiftActive(),
      tiltShiftActive: isTiltShiftActive(),
      tiltShiftMode: config.tiltShiftMode,
      photoMode: Boolean(config.photoMode),
      sharpenStrength: config.sharpenStrength,
      sharpenActive: isTaaActive() && config.sharpenStrength > 0,
      wantsMsaaDisabled: wantsMsaaDisabled(),
      hasHistory,
      frameIndex,
      jitter: { ...currentJitter },
      historyClampGamma: config.historyClampGamma,
      historyBlend: config.historyBlend,
      focusDistanceMeters: config.focusDistanceMeters,
      apertureFStop: config.apertureFStop,
      tiltShiftBlurPx: config.tiltShiftBlurPx,
      disposed,
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    removePass?.();
    removePass = undefined;
    releaseTargets();
    releaseScreenResources();
  }

  syncPassRegistration();

  return {
    nextJitter,
    applyJitter,
    restoreJitter,
    wantsMsaaDisabled,
    resetHistory,
    resize,
    setQuality,
    setConfig,
    evidence,
    dispose,
  };
}
