import * as THREE from 'three';
import { XIANGJIANG_BANK_ANCHORS } from './city-water.mjs';

export const G4_WATER_MICRO_VERSION = 1;
export const MAX_SRGB_SATURATION = 0.48;
const SAFE_SRGB_SATURATION = 0.44;
const DEFAULT_SEED = 20261217;
const DEFAULT_WATER_Y = 0.06;
const MAX_DRAW_CALLS = 2;
const NOOP_RAYCAST = () => {};

// Elegant, low-saturation Changsha Wuyi / Xiangjiang night reflection palette.
// Every color is constrained strictly below MAX_SRGB_SATURATION (0.48) — no neon/fluorescent blow-out.
export const NEON_REFLECTION_PALETTE = Object.freeze({
  warmGold: Object.freeze([0xc9b086, 0xd1b990, 0xbfa078]),
  softMagenta: Object.freeze([0xc28e9f, 0xb88498, 0xc799a8]),
  coolCyan: Object.freeze([0x7ea9bd, 0x8ab3c4, 0x7399b0]),
});

export const RIPPLE_PALETTE = Object.freeze({
  riverRain: 0xa8bcc9,
  puddleRain: 0xc2b8a8,
  boatWake: 0xb4c6cc,
});

export const G4_WATER_MICRO_QUALITY_TIERS = Object.freeze({
  ultra: Object.freeze({
    enabled: true,
    maxRipples: 160,
    maxBoatWakes: 12,
    maxNeonStreaks: 144,
    rippleSpawnRate: 48,
    waveDetail: 1.0,
    shimmerOctaves: 3,
    puddleWeight: 1.0,
    voxelRes: 24,
  }),
  high: Object.freeze({
    enabled: true,
    maxRipples: 112,
    maxBoatWakes: 10,
    maxNeonStreaks: 96,
    rippleSpawnRate: 34,
    waveDetail: 0.85,
    shimmerOctaves: 3,
    puddleWeight: 0.85,
    voxelRes: 20,
  }),
  medium: Object.freeze({
    enabled: true,
    maxRipples: 64,
    maxBoatWakes: 6,
    maxNeonStreaks: 56,
    rippleSpawnRate: 20,
    waveDetail: 0.65,
    shimmerOctaves: 2,
    puddleWeight: 0.6,
    voxelRes: 16,
  }),
  low: Object.freeze({
    enabled: false,
    maxRipples: 0,
    maxBoatWakes: 0,
    maxNeonStreaks: 0,
    rippleSpawnRate: 0,
    waveDetail: 0,
    shimmerOctaves: 0,
    puddleWeight: 0,
    voxelRes: 0,
  }),
});

export const G4_WATER_RIPPLE_WAKE_VERTEX_SHADER = /* glsl */`
attribute vec4 aState;
attribute vec3 aColor;

varying vec2 vUv;
varying vec4 vState;
varying vec3 vColor;

void main() {
  vUv = uv;
  vState = aState;
  vColor = aColor;
  vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

export const G4_WATER_RIPPLE_WAKE_FRAGMENT_SHADER = /* glsl */`
uniform float uTime;
uniform float uNightFactor;
uniform float uWaveDetail;
uniform float uVoxelRes;

varying vec2 vUv;
varying vec4 vState;
varying vec3 vColor;

void main() {
  float age = clamp(vState.x, 0.0, 1.0);
  float kind = vState.y;
  float seed = vState.z;
  float intensity = clamp(vState.w, 0.0, 1.0);

  if (intensity <= 0.001) discard;

  if (kind < 0.5) {
    // Raindrop multi-wave voxelized concentric ripple rings
    vec2 centered = vUv * 2.0 - 1.0;
    float res = max(uVoxelRes, 8.0);
    vec2 quant = (floor(centered * res) + 0.5) / res;
    vec2 p = mix(centered, quant, 0.58);
    float dist = length(p);
    if (dist > 0.98) discard;

    // Ease-out radial expansion for primary and trailing secondary wave
    float ease1 = 1.0 - (1.0 - age) * (1.0 - age);
    float r1 = mix(0.08, 0.88, ease1);
    float w1 = mix(0.065, 0.042, age);
    float ring1 = exp(-pow((dist - r1) / max(w1, 0.015), 2.0));

    float age2 = clamp((age - 0.22) / 0.78, 0.0, 1.0);
    float ease2 = 1.0 - (1.0 - age2) * (1.0 - age2);
    float r2 = mix(0.06, 0.72, ease2);
    float ring2 = step(0.22, age) * exp(-pow((dist - r2) / 0.048, 2.0)) * 0.62 * uWaveDetail;

    // Subtle droplet impact crown sparkle at early lifetime
    float impact = (1.0 - smoothstep(0.0, 0.18, age)) * exp(-dist * dist * 42.0) * 0.75;

    // Directional rain-night sky specular accent along upper-right crest
    vec2 dir = dist > 0.001 ? p / dist : vec2(0.0, 1.0);
    float crestSpec = 0.72 + 0.28 * clamp(dot(dir, normalize(vec2(0.55, 0.83))), -1.0, 1.0);

    float lifeFade = smoothstep(0.0, 0.12, age) * (1.0 - smoothstep(0.55, 1.0, age));
    float alpha = clamp((ring1 + ring2) * lifeFade + impact, 0.0, 1.0) * intensity * 0.72;
    if (alpha < 0.015) discard;

    vec3 col = vColor * crestSpec * mix(0.92, 0.78, uNightFactor);
    gl_FragColor = vec4(min(col, vec3(0.90)), alpha);
  } else {
    // Boat V-shaped Kelvin wake ripples (vUv.y: 0 at stern -> 1 trailing behind)
    float tail = clamp(vUv.y, 0.0, 1.0);
    float side = abs(vUv.x * 2.0 - 1.0);

    // Subtle voxel step along wake arms for miniature consistency
    float res = max(uVoxelRes, 8.0);
    float qTail = mix(tail, (floor(tail * res) + 0.5) / res, 0.35);
    float armPos = 0.10 + qTail * 0.74;
    float armWidth = 0.065 + qTail * 0.075;
    float outerArm = exp(-pow((side - armPos) / armWidth, 2.0));

    // Inner secondary divergent wave arm
    float innerPos = 0.05 + qTail * 0.44;
    float innerArm = exp(-pow((side - innerPos) / (armWidth * 0.85), 2.0)) * 0.45 * uWaveDetail;

    // Animated foam cadence sliding down the wake
    float phase = qTail * 18.0 - uTime * 3.8 + seed * 6.2831853;
    float cadence = 0.62 + 0.38 * cos(phase - side * 5.0);

    // Center propeller wash turbulence near stern
    float wash = exp(-side * side * 24.0) * (1.0 - smoothstep(0.0, 0.55, tail)) * 0.42;

    float envelope = smoothstep(0.0, 0.09, tail) * (1.0 - smoothstep(0.52, 1.0, tail));
    float wakeMask = ((outerArm + innerArm) * cadence + wash) * envelope;
    float alpha = clamp(wakeMask * intensity * mix(0.66, 0.42, uNightFactor), 0.0, 0.78);
    if (alpha < 0.015) discard;

    vec3 wakeCol = vColor * mix(1.0, 0.58, uNightFactor);
    gl_FragColor = vec4(min(wakeCol, vec3(0.88)), alpha);
  }
}
`;

export const G4_WATER_NEON_STREAK_VERTEX_SHADER = /* glsl */`
attribute vec4 aStreakParams;
attribute vec3 aStreakColor;

varying vec2 vUv;
varying vec4 vParams;
varying vec3 vColor;

void main() {
  vUv = uv;
  vParams = aStreakParams;
  vColor = aStreakColor;
  vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

export const G4_WATER_NEON_STREAK_FRAGMENT_SHADER = /* glsl */`
uniform float uTime;
uniform float uWindSpeed;
uniform float uNightOpacity;
uniform float uShimmerOctaves;

varying vec2 vUv;
varying vec4 vParams;
varying vec3 vColor;

void main() {
  if (uNightOpacity <= 0.005) discard;

  float phase = vParams.x;
  float lengthMeters = max(vParams.y, 4.0);
  float shimmerSpeed = vParams.z;
  float baseOpacity = vParams.w;

  // vUv.y = 0 at shoreline edge -> 1 extending outward into river
  float along = clamp(vUv.y, 0.0, 1.0);
  float across = vUv.x * 2.0 - 1.0;

  // Wind-driven horizontal water shear creating delicate horizontal shimmer ribbons
  float wind = clamp(uWindSpeed, 0.15, 3.5);
  float t = uTime * shimmerSpeed * (0.65 + 0.35 * wind);
  float wave1 = sin(along * lengthMeters * 0.72 + t + phase);
  float wave2 = sin(along * lengthMeters * 1.48 - t * 1.35 + phase * 2.13);
  float wave3 = uShimmerOctaves > 2.5
    ? sin(along * lengthMeters * 2.65 + t * 2.05 + phase * 3.7) * 0.45
    : 0.0;

  float shear = (wave1 * 0.24 + wave2 * 0.14 + wave3 * 0.08) * (0.35 + 0.65 * along) * clamp(wind * 0.6, 0.3, 1.3);
  float qAlong = (floor(along * 28.0) + 0.5) / 28.0;
  float bandAcross = abs(across + shear);

  // Narrow tapered reflection filament
  float halfWidth = mix(0.28, 0.58, along);
  float filament = exp(-pow(bandAcross / max(halfWidth, 0.1), 2.0));

  // Fine broken horizontal reflection dashes (voxelized water facet sparkle)
  float facetWave = 0.54 + 0.46 * cos(qAlong * 42.0 - t * 1.9 + phase * 1.7);
  float shimmerPulse = 0.72 + 0.28 * sin(t * 0.85 + phase * 4.3);

  float longitudinalFade = smoothstep(0.0, 0.08, along) * pow(1.0 - along, 1.35);
  float alpha = filament * facetWave * shimmerPulse * longitudinalFade * baseOpacity * uNightOpacity;
  if (alpha < 0.012) discard;

  // Keep highlights tasteful and never fluorescent
  vec3 tint = mix(vColor * 0.78, vColor * 1.06, facetWave * (1.0 - along * 0.5));
  gl_FragColor = vec4(min(tint, vec3(0.88)), clamp(alpha, 0.0, 0.72));
}
`;

export function computeSrgbSaturation(hexOrColor) {
  const rgb = { r: 0, g: 0, b: 0 };
  if (hexOrColor instanceof THREE.Color) {
    hexOrColor.getRGB(rgb, THREE.SRGBColorSpace);
  } else {
    new THREE.Color(hexOrColor).getRGB(rgb, THREE.SRGBColorSpace);
  }
  const r = Math.min(1, Math.max(0, rgb.r));
  const g = Math.min(1, Math.max(0, rgb.g));
  const b = Math.min(1, Math.max(0, rgb.b));
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta <= 1e-6) return 0;
  const l = (max + min) * 0.5;
  const hslSat = delta / (1 - Math.abs(2 * l - 1) || 1);
  const hsvSat = max > 1e-6 ? delta / max : 0;
  return Math.max(hslSat, hsvSat);
}

export function clampSrgbSaturation(hexOrColor, maxSaturation = SAFE_SRGB_SATURATION) {
  const limit = Math.min(MAX_SRGB_SATURATION, Math.max(0, Number(maxSaturation) || SAFE_SRGB_SATURATION));
  const rgb = { r: 0, g: 0, b: 0 };
  if (hexOrColor instanceof THREE.Color) {
    hexOrColor.getRGB(rgb, THREE.SRGBColorSpace);
  } else {
    new THREE.Color(hexOrColor).getRGB(rgb, THREE.SRGBColorSpace);
  }
  let r = Math.min(1, Math.max(0, rgb.r));
  let g = Math.min(1, Math.max(0, rgb.g));
  let b = Math.min(1, Math.max(0, rgb.b));
  const c = new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
  let sat = computeSrgbSaturation(c);
  if (sat > limit) {
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    let guard = 0;
    while (sat > limit + 1e-4 && guard < 12) {
      const pull = Math.min(0.95, (limit / sat) * 0.96);
      r = luma + (r - luma) * pull;
      g = luma + (g - luma) * pull;
      b = luma + (b - luma) * pull;
      c.setRGB(r, g, b, THREE.SRGBColorSpace);
      sat = computeSrgbSaturation(c);
      guard += 1;
    }
  }
  return c;
}

function resolveQualityTier(tier) {
  const key = typeof tier === 'string' ? tier.trim().toLowerCase() : 'high';
  if (Object.hasOwn(G4_WATER_MICRO_QUALITY_TIERS, key)) {
    return { name: key, ...G4_WATER_MICRO_QUALITY_TIERS[key] };
  }
  return { name: 'medium', ...G4_WATER_MICRO_QUALITY_TIERS.medium };
}

function createRng(seed) {
  let s = (Math.imul(Number(seed) | 0, 0x9e3779b1) ^ 0x85ebca6b) >>> 0;
  if (s === 0) s = 0x6d2b79f5;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleXiangjiangBoundsNear(cameraPos) {
  const camZ = Number.isFinite(cameraPos?.z) ? cameraPos.z : 0;
  let bestRow = XIANGJIANG_BANK_ANCHORS[0];
  let bestDist = Infinity;
  for (let i = 0; i < XIANGJIANG_BANK_ANCHORS.length; i += 1) {
    const row = XIANGJIANG_BANK_ANCHORS[i];
    const dist = Math.abs(row[0] - camZ);
    if (dist < bestDist) {
      bestDist = dist;
      bestRow = row;
    }
  }
  const westX = bestRow[1];
  const eastX = bestRow[bestRow.length - 1];
  const halfSpanZ = 180;
  return {
    minX: Math.min(westX, eastX),
    maxX: Math.max(westX, eastX),
    minZ: camZ - halfSpanZ,
    maxZ: camZ + halfSpanZ,
  };
}

function normalizeRiverBounds(riverBounds, cameraPos) {
  if (
    riverBounds &&
    Number.isFinite(riverBounds.minX) &&
    Number.isFinite(riverBounds.maxX) &&
    Number.isFinite(riverBounds.minZ) &&
    Number.isFinite(riverBounds.maxZ) &&
    riverBounds.maxX > riverBounds.minX &&
    riverBounds.maxZ > riverBounds.minZ
  ) {
    return {
      minX: riverBounds.minX,
      maxX: riverBounds.maxX,
      minZ: riverBounds.minZ,
      maxZ: riverBounds.maxZ,
    };
  }
  return sampleXiangjiangBoundsNear(cameraPos);
}

function computeGeometryBytes(geometry) {
  if (!geometry) return 0;
  let total = 0;
  const attrs = geometry.attributes ?? {};
  for (const key of Object.keys(attrs)) {
    const arr = attrs[key]?.array;
    if (arr && Number.isFinite(arr.byteLength)) total += arr.byteLength;
  }
  if (geometry.index?.array && Number.isFinite(geometry.index.array.byteLength)) {
    total += geometry.index.array.byteLength;
  }
  return total;
}

function computeInstancedMeshBytes(mesh) {
  if (!mesh) return 0;
  let bytes = computeGeometryBytes(mesh.geometry);
  if (mesh.instanceMatrix?.array && Number.isFinite(mesh.instanceMatrix.array.byteLength)) {
    bytes += mesh.instanceMatrix.array.byteLength;
  }
  if (mesh.instanceColor?.array && Number.isFinite(mesh.instanceColor.array.byteLength)) {
    bytes += mesh.instanceColor.array.byteLength;
  }
  return bytes;
}

function normalizeBoatInput(raw, index) {
  if (!raw || typeof raw !== 'object') return null;
  const x = Number.isFinite(raw.x) ? raw.x : Number(raw.position?.x);
  const z = Number.isFinite(raw.z) ? raw.z : Number(raw.position?.z);
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;

  let dirX = Number(raw.dirX ?? raw.direction?.x);
  let dirZ = Number(raw.dirZ ?? raw.direction?.z);
  if (!Number.isFinite(dirX) || !Number.isFinite(dirZ) || (dirX === 0 && dirZ === 0)) {
    const heading = Number.isFinite(raw.heading) ? raw.heading : 0;
    dirX = Math.sin(heading);
    dirZ = Math.cos(heading);
  }
  const len = Math.hypot(dirX, dirZ) || 1;
  dirX /= len;
  dirZ /= len;

  const speed = Number.isFinite(raw.speed) ? Math.max(0, raw.speed) : 4.2;
  const width = Number.isFinite(raw.width) ? Math.max(2.0, raw.width) : 7.5;
  const length = Number.isFinite(raw.length) ? Math.max(6.0, raw.length) : 24.0;
  const seed = Number.isFinite(raw.seed) ? raw.seed : ((index * 0.371) % 1);
  return { x, z, dirX, dirZ, speed, width, length, seed };
}

export function createG4WaterMicroDetail(options = {}) {
  const opts = options ?? {};
  const waterY = Number.isFinite(opts.waterY) ? opts.waterY : DEFAULT_WATER_Y;
  const baseWindSpeed = Number.isFinite(opts.windSpeed) ? opts.windSpeed : 1.0;
  const enableDefaultBoatWakes = opts.enableDefaultBoatWakes !== false;
  const customPuddleAreas = Array.isArray(opts.puddleAreas) ? opts.puddleAreas : null;
  const rng = createRng(opts.seed ?? DEFAULT_SEED);

  // Pre-sanitized color palettes (guaranteed <= MAX_SRGB_SATURATION)
  const neonColors = [
    ...NEON_REFLECTION_PALETTE.warmGold,
    ...NEON_REFLECTION_PALETTE.warmGold, // slight warm-gold bias for Wuyi / Du Fu Pavilion skyline
    ...NEON_REFLECTION_PALETTE.softMagenta,
    ...NEON_REFLECTION_PALETTE.coolCyan,
  ].map((hex) => clampSrgbSaturation(hex, SAFE_SRGB_SATURATION));

  const riverRippleColor = clampSrgbSaturation(RIPPLE_PALETTE.riverRain, SAFE_SRGB_SATURATION);
  const puddleRippleColor = clampSrgbSaturation(RIPPLE_PALETTE.puddleRain, SAFE_SRGB_SATURATION);
  const boatWakeColor = clampSrgbSaturation(RIPPLE_PALETTE.boatWake, SAFE_SRGB_SATURATION);

  const maxSrgbSaturation = Math.max(
    ...neonColors.map((c) => computeSrgbSaturation(c)),
    computeSrgbSaturation(riverRippleColor),
    computeSrgbSaturation(puddleRippleColor),
    computeSrgbSaturation(boatWakeColor)
  );

  const root = new THREE.Group();
  root.name = 'g4-water-micro-detail';
  root.frustumCulled = false;

  let attachedScene = null;
  let disposed = false;
  let qualityConfig = resolveQualityTier(opts.qualityTier ?? opts.quality ?? 'high');

  // GPU objects (allocated only when qualityConfig.enabled && !disposed)
  let rippleWakeGeometry = null;
  let rippleWakeMaterial = null;
  let rippleWakeMesh = null;
  let rippleStateAttr = null;
  let rippleColorAttr = null;

  let neonStreakGeometry = null;
  let neonStreakMaterial = null;
  let neonStreakMesh = null;
  let neonParamsAttr = null;
  let neonColorAttr = null;

  let allocatedBytes = 0;

  // Simulation pools (zero-allocation per frame once initialized)
  const ripples = [];
  let rippleSpawnCarry = 0;
  let activeRipplesCount = 0;
  let activeWakesCount = 0;
  let activeNeonStreaksCount = 0;

  let externalBoatsMode = false;
  let boatWakes = [];
  let neonLayoutKey = '';
  let neonSlots = [];

  let lastTime = 0;
  let lastIsRainNight = false;
  let lastNightOpacity = 0;
  let lastWindSpeed = baseWindSpeed;
  let currentBounds = normalizeRiverBounds(opts.riverBounds, opts.cameraPos);

  const scratchDummy = new THREE.Object3D();

  function releaseGpuResources() {
    if (rippleWakeMesh) {
      root.remove(rippleWakeMesh);
      rippleWakeMesh.dispose();
      rippleWakeMesh = null;
    }
    if (rippleWakeGeometry) {
      rippleWakeGeometry.dispose();
      rippleWakeGeometry = null;
    }
    if (rippleWakeMaterial) {
      rippleWakeMaterial.dispose();
      rippleWakeMaterial = null;
    }
    rippleStateAttr = null;
    rippleColorAttr = null;

    if (neonStreakMesh) {
      root.remove(neonStreakMesh);
      neonStreakMesh.dispose();
      neonStreakMesh = null;
    }
    if (neonStreakGeometry) {
      neonStreakGeometry.dispose();
      neonStreakGeometry = null;
    }
    if (neonStreakMaterial) {
      neonStreakMaterial.dispose();
      neonStreakMaterial = null;
    }
    neonParamsAttr = null;
    neonColorAttr = null;

    ripples.length = 0;
    neonSlots.length = 0;
    neonLayoutKey = '';
    rippleSpawnCarry = 0;
    activeRipplesCount = 0;
    activeWakesCount = 0;
    activeNeonStreaksCount = 0;
    allocatedBytes = 0;
    root.visible = false;
  }

  function allocateGpuResources() {
    releaseGpuResources();
    if (disposed || !qualityConfig.enabled) {
      return;
    }

    const totalRippleWakeCapacity = qualityConfig.maxRipples + qualityConfig.maxBoatWakes;
    if (totalRippleWakeCapacity > 0) {
      const basePlane = new THREE.PlaneGeometry(1, 1);
      basePlane.rotateX(-Math.PI / 2);
      rippleWakeGeometry = new THREE.InstancedBufferGeometry();
      rippleWakeGeometry.index = basePlane.index;
      rippleWakeGeometry.attributes.position = basePlane.attributes.position;
      rippleWakeGeometry.attributes.normal = basePlane.attributes.normal;
      rippleWakeGeometry.attributes.uv = basePlane.attributes.uv;
      basePlane.dispose();

      const stateArray = new Float32Array(totalRippleWakeCapacity * 4);
      const colorArray = new Float32Array(totalRippleWakeCapacity * 3);
      rippleStateAttr = new THREE.InstancedBufferAttribute(stateArray, 4);
      rippleStateAttr.setUsage(THREE.DynamicDrawUsage);
      rippleColorAttr = new THREE.InstancedBufferAttribute(colorArray, 3);
      rippleColorAttr.setUsage(THREE.DynamicDrawUsage);
      rippleWakeGeometry.setAttribute('aState', rippleStateAttr);
      rippleWakeGeometry.setAttribute('aColor', rippleColorAttr);

      rippleWakeMaterial = new THREE.ShaderMaterial({
        vertexShader: G4_WATER_RIPPLE_WAKE_VERTEX_SHADER,
        fragmentShader: G4_WATER_RIPPLE_WAKE_FRAGMENT_SHADER,
        uniforms: {
          uTime: { value: lastTime },
          uNightFactor: { value: lastIsRainNight ? 1.0 : 0.0 },
          uWaveDetail: { value: qualityConfig.waveDetail },
          uVoxelRes: { value: qualityConfig.voxelRes },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });

      rippleWakeMesh = new THREE.InstancedMesh(
        rippleWakeGeometry,
        rippleWakeMaterial,
        totalRippleWakeCapacity
      );
      rippleWakeMesh.name = 'g4-water-ripples-and-wakes';
      rippleWakeMesh.frustumCulled = false;
      rippleWakeMesh.raycast = NOOP_RAYCAST;
      rippleWakeMesh.count = 0;
      rippleWakeMesh.visible = false;
      rippleWakeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      root.add(rippleWakeMesh);
    }

    if (qualityConfig.maxNeonStreaks > 0) {
      const streakPlane = new THREE.PlaneGeometry(1, 1);
      streakPlane.rotateX(-Math.PI / 2);
      neonStreakGeometry = new THREE.InstancedBufferGeometry();
      neonStreakGeometry.index = streakPlane.index;
      neonStreakGeometry.attributes.position = streakPlane.attributes.position;
      neonStreakGeometry.attributes.normal = streakPlane.attributes.normal;
      neonStreakGeometry.attributes.uv = streakPlane.attributes.uv;
      streakPlane.dispose();

      const paramsArray = new Float32Array(qualityConfig.maxNeonStreaks * 4);
      const colorArray = new Float32Array(qualityConfig.maxNeonStreaks * 3);
      neonParamsAttr = new THREE.InstancedBufferAttribute(paramsArray, 4);
      neonParamsAttr.setUsage(THREE.DynamicDrawUsage);
      neonColorAttr = new THREE.InstancedBufferAttribute(colorArray, 3);
      neonColorAttr.setUsage(THREE.DynamicDrawUsage);
      neonStreakGeometry.setAttribute('aStreakParams', neonParamsAttr);
      neonStreakGeometry.setAttribute('aStreakColor', neonColorAttr);

      neonStreakMaterial = new THREE.ShaderMaterial({
        vertexShader: G4_WATER_NEON_STREAK_VERTEX_SHADER,
        fragmentShader: G4_WATER_NEON_STREAK_FRAGMENT_SHADER,
        uniforms: {
          uTime: { value: lastTime },
          uWindSpeed: { value: lastWindSpeed },
          uNightOpacity: { value: lastNightOpacity },
          uShimmerOctaves: { value: qualityConfig.shimmerOctaves },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });

      neonStreakMesh = new THREE.InstancedMesh(
        neonStreakGeometry,
        neonStreakMaterial,
        qualityConfig.maxNeonStreaks
      );
      neonStreakMesh.name = 'g4-water-neon-streaks';
      neonStreakMesh.frustumCulled = false;
      neonStreakMesh.raycast = NOOP_RAYCAST;
      neonStreakMesh.count = 0;
      neonStreakMesh.visible = false;
      neonStreakMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      root.add(neonStreakMesh);
    }

    allocatedBytes = computeInstancedMeshBytes(rippleWakeMesh) + computeInstancedMeshBytes(neonStreakMesh);
    root.visible = true;
  }

  function rebuildNeonStreakSlots(bounds) {
    if (!neonStreakMesh || !qualityConfig.enabled) return;
    const key = `${Math.round(bounds.minX / 8)}:${Math.round(bounds.maxX / 8)}:${Math.round(bounds.minZ / 8)}:${Math.round(bounds.maxZ / 8)}:${qualityConfig.maxNeonStreaks}`;
    if (key === neonLayoutKey && neonSlots.length > 0) return;
    neonLayoutKey = key;
    neonSlots = [];

    const count = qualityConfig.maxNeonStreaks;
    const spanZ = Math.max(40, bounds.maxZ - bounds.minZ);
    const riverWidth = Math.max(30, bounds.maxX - bounds.minX);
    // 65% along East bank (Wuyi Square / Du Fu Pavilion side), 35% along West bank (Orange Isle / Yuelu side)
    const eastCount = Math.ceil(count * 0.65);

    for (let i = 0; i < count; i += 1) {
      const isEast = i < eastCount;
      const sideIndex = isEast ? i : i - eastCount;
      const sideTotal = Math.max(1, isEast ? eastCount : count - eastCount);
      const t = (sideIndex + 0.15 + rng() * 0.7) / sideTotal;
      const z = bounds.minZ + t * spanZ;
      const lengthMeters = Math.min(riverWidth * 0.32, 14 + rng() * 34);
      const widthMeters = 1.6 + rng() * 3.4;
      const inset = 1.2 + rng() * 4.5;
      const x = isEast
        ? bounds.maxX - inset - lengthMeters * 0.5
        : bounds.minX + inset + lengthMeters * 0.5;
      const color = neonColors[Math.floor(rng() * neonColors.length)];
      const phase = rng() * Math.PI * 2;
      const shimmerSpeed = 1.1 + rng() * 1.4;
      const baseOpacity = isEast ? (0.48 + rng() * 0.34) : (0.34 + rng() * 0.26);

      neonSlots.push({
        x,
        z,
        isEast,
        widthMeters,
        lengthMeters,
        phase,
        shimmerSpeed,
        baseOpacity,
        color,
      });

      scratchDummy.position.set(x, waterY + 0.015, z);
      // Orient vUv.y=0 at shoreline edge and vUv.y=1 extending inward toward river center
      scratchDummy.rotation.set(0, isEast ? -Math.PI / 2 : Math.PI / 2, 0);
      scratchDummy.scale.set(widthMeters, 1, lengthMeters);
      scratchDummy.updateMatrix();
      neonStreakMesh.setMatrixAt(i, scratchDummy.matrix);

      neonParamsAttr.setXYZW(i, phase, lengthMeters, shimmerSpeed, baseOpacity);
      neonColorAttr.setXYZ(i, color.r, color.g, color.b);
    }

    neonStreakMesh.instanceMatrix.needsUpdate = true;
    neonParamsAttr.needsUpdate = true;
    neonColorAttr.needsUpdate = true;
  }

  function spawnRipple(bounds, cameraPos) {
    const isPuddle = rng() < (0.28 * qualityConfig.puddleWeight);
    let x;
    let z;
    let maxRadius;
    let y;

    if (isPuddle) {
      if (customPuddleAreas && customPuddleAreas.length > 0) {
        const area = customPuddleAreas[Math.floor(rng() * customPuddleAreas.length)];
        const minX = Number.isFinite(area?.minX) ? area.minX : bounds.maxX + 2;
        const maxX = Number.isFinite(area?.maxX) ? area.maxX : minX + 12;
        const minZ = Number.isFinite(area?.minZ) ? area.minZ : bounds.minZ;
        const maxZ = Number.isFinite(area?.maxZ) ? area.maxZ : bounds.maxZ;
        x = minX + rng() * Math.max(1, maxX - minX);
        z = minZ + rng() * Math.max(1, maxZ - minZ);
        y = Number.isFinite(area?.y) ? area.y : waterY + 0.04;
      } else {
        // Riverside promenade puddle strip along east/west embankments
        const eastSide = rng() < 0.72;
        const offset = 2.0 + rng() * 11.0;
        x = eastSide ? bounds.maxX + offset : bounds.minX - offset;
        const focusZ = Number.isFinite(cameraPos?.z)
          ? THREE.MathUtils.clamp(cameraPos.z, bounds.minZ, bounds.maxZ)
          : (bounds.minZ + bounds.maxZ) * 0.5;
        const spreadZ = Math.min(140, (bounds.maxZ - bounds.minZ) * 0.5);
        z = THREE.MathUtils.clamp(focusZ + (rng() * 2 - 1) * spreadZ, bounds.minZ, bounds.maxZ);
        y = waterY + 0.04;
      }
      maxRadius = 0.45 + rng() * 0.65;
    } else {
      // Main Xiangjiang water surface, biased slightly near camera for visible miniature detail
      const focusX = Number.isFinite(cameraPos?.x)
        ? THREE.MathUtils.clamp(cameraPos.x, bounds.minX, bounds.maxX)
        : (bounds.minX + bounds.maxX) * 0.5;
      const focusZ = Number.isFinite(cameraPos?.z)
        ? THREE.MathUtils.clamp(cameraPos.z, bounds.minZ, bounds.maxZ)
        : (bounds.minZ + bounds.maxZ) * 0.5;
      const spanX = Math.min(180, (bounds.maxX - bounds.minX) * 0.5);
      const spanZ = Math.min(180, (bounds.maxZ - bounds.minZ) * 0.5);
      x = THREE.MathUtils.clamp(focusX + (rng() * 2 - 1) * spanX, bounds.minX + 1, bounds.maxX - 1);
      z = THREE.MathUtils.clamp(focusZ + (rng() * 2 - 1) * spanZ, bounds.minZ + 1, bounds.maxZ - 1);
      y = waterY + 0.02;
      maxRadius = 1.15 + rng() * 1.95;
    }

    const duration = isPuddle ? (0.65 + rng() * 0.55) : (0.95 + rng() * 0.85);
    const color = isPuddle ? puddleRippleColor : riverRippleColor;
    ripples.push({
      x,
      y,
      z,
      age: 0,
      duration,
      maxRadius,
      seed: rng(),
      intensity: isPuddle ? (0.62 + rng() * 0.25) : (0.72 + rng() * 0.28),
      color,
    });
  }

  function buildDefaultBoatWakes(bounds, time) {
    if (!enableDefaultBoatWakes) return [];
    const midX = (bounds.minX + bounds.maxX) * 0.5;
    const channelHalf = Math.min(48, Math.max(10, (bounds.maxX - bounds.minX) * 0.16));
    const spanZ = Math.max(80, bounds.maxZ - bounds.minZ);
    const speed = 5.5;
    const p1 = ((time * speed) % spanZ + spanZ) % spanZ;
    const p2 = ((time * speed * 0.82 + spanZ * 0.5) % spanZ + spanZ) % spanZ;
    return [
      {
        x: midX + channelHalf * 0.45,
        z: bounds.minZ + p1,
        dirX: 0,
        dirZ: 1,
        speed,
        width: 8.5,
        length: 26,
        seed: 0.17,
      },
      {
        x: midX - channelHalf * 0.45,
        z: bounds.maxZ - p2,
        dirX: 0,
        dirZ: -1,
        speed: speed * 0.82,
        width: 7.5,
        length: 22,
        seed: 0.63,
      },
    ];
  }

  function syncRippleWakeMesh() {
    if (!rippleWakeMesh || !qualityConfig.enabled) {
      activeRipplesCount = 0;
      activeWakesCount = 0;
      return;
    }

    let cursor = 0;
    const rippleCap = Math.min(ripples.length, qualityConfig.maxRipples);
    for (let i = 0; i < rippleCap; i += 1) {
      const r = ripples[i];
      const ageNorm = THREE.MathUtils.clamp(r.age / r.duration, 0, 1);
      const diameter = r.maxRadius * 2;
      scratchDummy.position.set(r.x, r.y, r.z);
      scratchDummy.rotation.set(0, r.seed * Math.PI * 2, 0);
      scratchDummy.scale.set(diameter, 1, diameter);
      scratchDummy.updateMatrix();
      rippleWakeMesh.setMatrixAt(cursor, scratchDummy.matrix);
      rippleStateAttr.setXYZW(cursor, ageNorm, 0.0, r.seed, r.intensity);
      rippleColorAttr.setXYZ(cursor, r.color.r, r.color.g, r.color.b);
      cursor += 1;
    }
    activeRipplesCount = cursor;

    const wakeCap = Math.min(boatWakes.length, qualityConfig.maxBoatWakes);
    let writtenWakes = 0;
    for (let i = 0; i < wakeCap; i += 1) {
      const b = boatWakes[i];
      if (!b || b.speed <= 0.05) continue;
      // Place quad center behind stern so vUv.y=0 touches stern and vUv.y=1 trails behind
      const cx = b.x - b.dirX * (b.length * 0.5);
      const cz = b.z - b.dirZ * (b.length * 0.5);
      const yaw = Math.atan2(-b.dirX, -b.dirZ);
      scratchDummy.position.set(cx, waterY + 0.025, cz);
      scratchDummy.rotation.set(0, yaw, 0);
      scratchDummy.scale.set(b.width, 1, b.length);
      scratchDummy.updateMatrix();
      rippleWakeMesh.setMatrixAt(cursor, scratchDummy.matrix);
      const speedIntensity = THREE.MathUtils.clamp(b.speed / 6.0, 0.25, 1.0);
      rippleStateAttr.setXYZW(cursor, 0.5, 1.0, b.seed, speedIntensity);
      rippleColorAttr.setXYZ(cursor, boatWakeColor.r, boatWakeColor.g, boatWakeColor.b);
      cursor += 1;
      writtenWakes += 1;
    }
    activeWakesCount = writtenWakes;

    rippleWakeMesh.count = cursor;
    rippleWakeMesh.visible = cursor > 0;
    if (cursor > 0) {
      rippleWakeMesh.instanceMatrix.needsUpdate = true;
      rippleStateAttr.needsUpdate = true;
      rippleColorAttr.needsUpdate = true;
    }
  }

  function updateBoatWakes(boats, dt = 0) {
    if (disposed) return 0;
    externalBoatsMode = true;
    const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;
    if (step > 0) {
      lastTime += step;
      if (rippleWakeMaterial) rippleWakeMaterial.uniforms.uTime.value = lastTime;
    }

    const list = Array.isArray(boats) ? boats : [];
    const normalized = [];
    for (let i = 0; i < list.length; i += 1) {
      const item = normalizeBoatInput(list[i], i);
      if (item) normalized.push(item);
    }
    boatWakes = normalized;

    if (!qualityConfig.enabled) {
      activeWakesCount = 0;
      return 0;
    }
    syncRippleWakeMesh();
    return activeWakesCount;
  }

  function setQuality(tier) {
    if (disposed) return qualityConfig.name;
    const next = resolveQualityTier(tier);
    const prevName = qualityConfig.name;
    qualityConfig = next;

    if (!next.enabled) {
      releaseGpuResources();
      return qualityConfig.name;
    }

    if (prevName !== next.name || !rippleWakeMesh || !neonStreakMesh) {
      allocateGpuResources();
      rebuildNeonStreakSlots(currentBounds);
      syncRippleWakeMesh();
      if (neonStreakMesh) {
        neonStreakMesh.count = lastNightOpacity > 0.005 ? neonSlots.length : 0;
        neonStreakMesh.visible = neonStreakMesh.count > 0;
        activeNeonStreaksCount = neonStreakMesh.count;
      }
    }
    return qualityConfig.name;
  }

  function attach(scene) {
    if (disposed || !scene || typeof scene.add !== 'function') return root;
    if (attachedScene && attachedScene !== scene && typeof attachedScene.remove === 'function') {
      attachedScene.remove(root);
    }
    attachedScene = scene;
    scene.add(root);
    return root;
  }

  function update(dt, state = {}) {
    if (disposed) return;
    const s = state ?? {};

    if (typeof s.qualityTier === 'string' && s.qualityTier.trim().toLowerCase() !== qualityConfig.name) {
      setQuality(s.qualityTier);
    }

    const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;
    lastTime = Number.isFinite(s.time) ? s.time : lastTime + step;
    lastIsRainNight = Boolean(s.isRainNight);
    const isNight = Boolean(s.isNight || s.isRainNight);
    lastWindSpeed = Number.isFinite(s.windSpeed) ? Math.max(0.1, s.windSpeed) : baseWindSpeed;
    currentBounds = normalizeRiverBounds(s.riverBounds, s.cameraPos);

    if (!qualityConfig.enabled) {
      activeRipplesCount = 0;
      activeWakesCount = 0;
      activeNeonStreaksCount = 0;
      return;
    }

    // 1. Raindrop ripple lifecycle (active only during rain night or explicit rainIntensity > 0)
    const rainActive = lastIsRainNight || (Number.isFinite(s.rainIntensity) && s.rainIntensity > 0.05);
    const rainWeight = lastIsRainNight
      ? (Number.isFinite(s.rainIntensity) ? THREE.MathUtils.clamp(s.rainIntensity, 0.2, 1.5) : 1.0)
      : (Number.isFinite(s.rainIntensity) ? THREE.MathUtils.clamp(s.rainIntensity, 0, 1.5) : 0);

    // Advance & expire existing ripples
    for (let i = ripples.length - 1; i >= 0; i -= 1) {
      ripples[i].age += step;
      if (ripples[i].age >= ripples[i].duration || !rainActive) {
        // On daylight transition, gently accelerate fade-out or clear immediately if dt === 0
        if (!rainActive) {
          ripples[i].age += Math.max(step * 4.0, 0.35);
        }
        if (ripples[i].age >= ripples[i].duration) {
          ripples.splice(i, 1);
        }
      }
    }

    if (rainActive) {
      const rate = qualityConfig.rippleSpawnRate * rainWeight;
      // Seed an immediate initial wave when entering rain night so first frame is never empty
      if (ripples.length === 0) {
        const seedBatch = Math.min(qualityConfig.maxRipples, Math.max(8, Math.round(rate * 0.45)));
        for (let i = 0; i < seedBatch; i += 1) {
          spawnRipple(currentBounds, s.cameraPos);
          ripples[ripples.length - 1].age = rng() * ripples[ripples.length - 1].duration * 0.7;
        }
      } else if (step > 0) {
        rippleSpawnCarry += rate * step;
        const spawnCount = Math.floor(rippleSpawnCarry);
        rippleSpawnCarry -= spawnCount;
        for (let i = 0; i < spawnCount && ripples.length < qualityConfig.maxRipples; i += 1) {
          spawnRipple(currentBounds, s.cameraPos);
        }
      }
    } else {
      rippleSpawnCarry = 0;
    }

    // 2. Boat wakes (external boats take priority; otherwise built-in Xiangjiang channel cruisers)
    if (Array.isArray(s.boats)) {
      updateBoatWakes(s.boats, 0);
    } else if (!externalBoatsMode) {
      boatWakes = buildDefaultBoatWakes(currentBounds, lastTime);
    }

    if (rippleWakeMaterial) {
      rippleWakeMaterial.uniforms.uTime.value = lastTime;
      rippleWakeMaterial.uniforms.uNightFactor.value = isNight ? 1.0 : 0.0;
      rippleWakeMaterial.uniforms.uWaveDetail.value = qualityConfig.waveDetail;
      rippleWakeMaterial.uniforms.uVoxelRes.value = qualityConfig.voxelRes;
    }
    syncRippleWakeMesh();

    // 3. Shoreline neon reflection shimmer streaks (visible on rain-night / night)
    const targetNightOpacity = lastIsRainNight ? 1.0 : (isNight ? 0.78 : 0.0);
    lastNightOpacity = targetNightOpacity;

    if (neonStreakMesh && neonStreakMaterial) {
      neonStreakMaterial.uniforms.uTime.value = lastTime;
      neonStreakMaterial.uniforms.uWindSpeed.value = lastWindSpeed;
      neonStreakMaterial.uniforms.uNightOpacity.value = lastNightOpacity;
      neonStreakMaterial.uniforms.uShimmerOctaves.value = qualityConfig.shimmerOctaves;

      if (lastNightOpacity > 0.005) {
        rebuildNeonStreakSlots(currentBounds);
        neonStreakMesh.count = neonSlots.length;
        neonStreakMesh.visible = neonSlots.length > 0;
        activeNeonStreaksCount = neonStreakMesh.count;
      } else {
        neonStreakMesh.count = 0;
        neonStreakMesh.visible = false;
        activeNeonStreaksCount = 0;
      }
    }

    root.visible = (rippleWakeMesh?.visible || neonStreakMesh?.visible) ?? false;
  }

  function dispose() {
    if (disposed) return;
    releaseGpuResources();
    boatWakes = [];
    if (attachedScene && typeof attachedScene.remove === 'function') {
      attachedScene.remove(root);
    }
    attachedScene = null;
    disposed = true;
  }

  function countPointLightsInRoot() {
    let count = 0;
    root.traverse((obj) => {
      if (obj && (obj.isPointLight || obj.type === 'PointLight')) {
        count += 1;
      }
    });
    return count;
  }

  function evidence() {
    const drawCalls =
      (rippleWakeMesh && rippleWakeMesh.visible && rippleWakeMesh.count > 0 ? 1 : 0) +
      (neonStreakMesh && neonStreakMesh.visible && neonStreakMesh.count > 0 ? 1 : 0);

    return {
      version: G4_WATER_MICRO_VERSION,
      drawCalls,
      maxDrawCalls: MAX_DRAW_CALLS,
      pointLights: countPointLightsInRoot(),
      allocatedBytes,
      activeRipples: activeRipplesCount,
      activeWakes: activeWakesCount,
      activeNeonStreaks: activeNeonStreaksCount,
      qualityTier: qualityConfig.name,
      isRainNight: lastIsRainNight,
      attached: Boolean(attachedScene && !disposed),
      disposed,
      maxSrgbSaturation: Number(maxSrgbSaturation.toFixed(4)),
    };
  }

  // Initial GPU allocation if starting above 'low'
  if (qualityConfig.enabled) {
    allocateGpuResources();
    rebuildNeonStreakSlots(currentBounds);
  }

  return {
    root,
    attach,
    update,
    updateBoatWakes,
    setQuality,
    dispose,
    evidence,
  };
}
