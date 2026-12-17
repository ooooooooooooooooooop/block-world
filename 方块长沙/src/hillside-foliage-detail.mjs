import * as THREE from 'three';
import { createCityMaterial } from './city-materials.mjs';
import { applyCanopyVoxelShade } from './canopy-foliage.mjs';

export const HILLSIDE_DETAIL_VERSION = 1;
export const MAX_SRGB_SATURATION = 0.48;
const SAFE_SRGB_SATURATION = 0.44;
const DEFAULT_SEED = 20261214;
const STEEP_SLOPE_THRESHOLD = 0.22;

const NOOP_RAYCAST = () => {};

// Soft, low-saturation subtropical hillside palettes (sRGB HSL & HSV saturation <= 0.44).
// Strictly excludes neon/fluorescent greens.
export const SHRUB_PALETTE = Object.freeze([
  0x6f8256, // olive green (橄榄绿)
  0x5b6e49, // shaded woodland olive (林下深橄榄)
  0xb2b06c, // autumn yellow-green (秋黄绿)
  0x9fa667, // sunlit sage-olive (柔灰黄绿)
  0xa68c65, // warm ochre foliage (暖赭石)
  0x8c7b59, // deep russet-olive (深赭橄榄)
]);

export const GRASS_PALETTE = Object.freeze([
  0x94a373, // soft tender grass
  0x899668, // woodland edge grass
  0xa8a676, // autumn dry grass
  0x9c9b6f, // warm yellow-green tuft
  0x7f8f67, // shaded slope grass
]);

export const SCREE_PALETTE = Object.freeze([
  0xa89379, // warm ochre scree (暖赭石)
  0x9b856b, // deep ochre stone (深赭石)
  0xb4a48d, // weathered sandstone (浅砂岩)
  0x9fa3a0, // light grey scree (浅灰碎石)
  0x8d918e, // weathered slate-grey (风化青灰石)
  0xaba89f, // warm grey retaining stone (暖灰护坡石)
]);

export const QUALITY_TIERS = Object.freeze({
  low: Object.freeze({
    densityScale: 0.35,
    maxShrubBlocks: 480,
    maxGrassBlocks: 420,
    maxScreeBlocks: 320,
  }),
  medium: Object.freeze({
    densityScale: 0.65,
    maxShrubBlocks: 960,
    maxGrassBlocks: 840,
    maxScreeBlocks: 640,
  }),
  high: Object.freeze({
    densityScale: 1.0,
    maxShrubBlocks: 1600,
    maxGrassBlocks: 1400,
    maxScreeBlocks: 1000,
  }),
  ultra: Object.freeze({
    densityScale: 1.35,
    maxShrubBlocks: 2400,
    maxGrassBlocks: 2100,
    maxScreeBlocks: 1500,
  }),
});

function resolveQualityTier(tier) {
  const key = typeof tier === 'string' ? tier.trim().toLowerCase() : 'high';
  if (Object.hasOwn(QUALITY_TIERS, key)) {
    return { name: key, ...QUALITY_TIERS[key] };
  }
  return { name: 'medium', ...QUALITY_TIERS.medium };
}

function hashSeed(seed) {
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    return (Math.imul(seed | 0, 0x9e3779b1) ^ 0x85ebca6b) >>> 0;
  }
  const text = String(seed ?? DEFAULT_SEED);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createRng(seed) {
  let state = hashSeed(seed) || 0x6d2b79f5;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Computes sRGB saturation for a THREE.Color (returns the stricter max of HSL and HSV saturation).
 */
export function computeSrgbSaturation(color) {
  const rgb = { r: 0, g: 0, b: 0 };
  if (color instanceof THREE.Color) {
    color.getRGB(rgb, THREE.SRGBColorSpace);
  } else if (typeof color === 'number') {
    new THREE.Color(color).getRGB(rgb, THREE.SRGBColorSpace);
  } else {
    rgb.r = color?.r ?? 0;
    rgb.g = color?.g ?? 0;
    rgb.b = color?.b ?? 0;
  }
  const r = THREE.MathUtils.clamp(rgb.r, 0, 1);
  const g = THREE.MathUtils.clamp(rgb.g, 0, 1);
  const b = THREE.MathUtils.clamp(rgb.b, 0, 1);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta <= 1e-7) return 0;
  const hsvS = max > 1e-7 ? delta / max : 0;
  const l = (max + min) * 0.5;
  const denom = 1 - Math.abs(2 * l - 1);
  const hslS = denom > 1e-7 ? delta / denom : 0;
  return Math.max(hsvS, hslS);
}

/**
 * Creates a softly jittered THREE.Color from an sRGB hex base, strictly clamped
 * so its sRGB saturation never exceeds maxSat (default <= 0.44, well under 0.48).
 */
function makeMutedSrgbColor(baseHex, rng, {
  lightJitter = 0.045,
  warmJitter = 0.02,
  maxSat = SAFE_SRGB_SATURATION,
} = {}) {
  const base = new THREE.Color(baseHex);
  const rgb = { r: 0, g: 0, b: 0 };
  base.getRGB(rgb, THREE.SRGBColorSpace);

  const lDelta = (rng() * 2 - 1) * lightJitter;
  const wDelta = (rng() * 2 - 1) * warmJitter;
  let r = THREE.MathUtils.clamp(rgb.r + lDelta + wDelta, 0.08, 0.92);
  let g = THREE.MathUtils.clamp(rgb.g + lDelta + wDelta * 0.35, 0.08, 0.92);
  let b = THREE.MathUtils.clamp(rgb.b + lDelta - wDelta * 0.65, 0.08, 0.92);

  // Pull towards luminance if sRGB saturation exceeds ceiling.
  const currentSat = computeSrgbSaturation({ r, g, b });
  if (currentSat > maxSat && currentSat > 1e-6) {
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const factor = (maxSat * 0.96) / currentSat;
    r = lum + (r - lum) * factor;
    g = lum + (g - lum) * factor;
    b = lum + (b - lum) * factor;
  }

  return new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
}

/**
 * Unit box with baked top-bright, bottom-dark AO vertex colors.
 */
function createAoBoxGeometry({
  topAo = 1.10,
  sideTopAo = 1.02,
  sideBottomAo = 0.76,
  bottomAo = 0.68,
  shadedSideScale = 1.0,
} = {}) {
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const pos = geometry.getAttribute('position');
  const norm = geometry.getAttribute('normal');
  const colors = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    const nx = norm.getX(i);
    const ny = norm.getY(i);
    const nz = norm.getZ(i);
    const py = pos.getY(i);
    let ao;
    if (ny > 0.5) {
      ao = topAo;
    } else if (ny < -0.5) {
      ao = bottomAo;
    } else {
      ao = py > 0 ? sideTopAo : sideBottomAo;
      if (shadedSideScale !== 1.0 && (nx < -0.5 || nz < -0.5)) {
        ao *= shadedSideScale;
      }
    }
    colors[i * 3] = ao;
    colors[i * 3 + 1] = ao;
    colors[i * 3 + 2] = ao;
  }

  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}

function safeGroundY(sampleGroundY, x, z) {
  if (typeof sampleGroundY !== 'function') return 0;
  try {
    const y = sampleGroundY(x, z);
    return Number.isFinite(y) ? y : null;
  } catch {
    return null;
  }
}

function sampleTerrainInfo(sampleGroundY, x, z, step = 1.0) {
  const y = safeGroundY(sampleGroundY, x, z);
  if (y === null) return null;
  if (typeof sampleGroundY !== 'function') {
    return { y, slope: 0, normal: new THREE.Vector3(0, 1, 0) };
  }
  const yL = safeGroundY(sampleGroundY, x - step, z);
  const yR = safeGroundY(sampleGroundY, x + step, z);
  const yD = safeGroundY(sampleGroundY, x, z - step);
  const yU = safeGroundY(sampleGroundY, x, z + step);
  const gx = yR !== null && yL !== null
    ? (yR - yL) / (2 * step)
    : yR !== null
      ? (yR - y) / step
      : yL !== null
        ? (y - yL) / step
        : 0;
  const gz = yU !== null && yD !== null
    ? (yU - yD) / (2 * step)
    : yU !== null
      ? (yU - y) / step
      : yD !== null
        ? (y - yD) / step
        : 0;
  const slope = Math.hypot(gx, gz);
  const normal = new THREE.Vector3(-gx, 1, -gz).normalize();
  return { y, slope, normal };
}

function normalizeTreePosition(entry) {
  if (!entry) return null;
  if (Array.isArray(entry)) {
    const x = entry[0];
    const z = entry.length >= 3 ? entry[2] : entry[1];
    if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
    return { x, z, crownRadius: 2.6, scale: 1 };
  }
  const x = entry.x;
  const z = entry.z;
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  const scale = Number.isFinite(entry.scale) && entry.scale > 0 ? entry.scale : 1;
  const crownRadius = Number.isFinite(entry.crownRadius) && entry.crownRadius > 0
    ? entry.crownRadius
    : Number.isFinite(entry.radius) && entry.radius > 0
      ? entry.radius
      : 2.6 * scale;
  return { x, z, crownRadius, scale };
}

function pointInPolygon(x, z, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i][0], zi = polygon[i][1];
    const xj = polygon[j][0], zj = polygon[j][1];
    const intersect = ((zi > z) !== (zj > z))
      && (x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function sampleZoneCandidates(zone, densityScale, rng) {
  const candidates = [];
  if (!zone) return candidates;
  const zoneDensity = Number.isFinite(zone.density) && zone.density > 0 ? zone.density : 1;
  const isTrailEdge = Boolean(zone.trailEdge) || zone.kind === 'trail-edge';
  const explicitSlope = Number.isFinite(zone.slope) && zone.slope >= 0 ? zone.slope : null;

  // Polyline trail edge: { points: [[x, z], ...], width? }
  if (Array.isArray(zone.points) && zone.points.length >= 2) {
    const halfWidth = Number.isFinite(zone.width) && zone.width > 0 ? zone.width * 0.5 : 1.6;
    const spacing = Math.max(1.2, 2.8 / (densityScale * zoneDensity));
    for (let i = 1; i < zone.points.length; i++) {
      const [ax, az] = zone.points[i - 1];
      const [bx, bz] = zone.points[i];
      if (![ax, az, bx, bz].every(Number.isFinite)) continue;
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 0.25) continue;
      const nx = -dz / len;
      const nz = dx / len;
      const steps = Math.max(1, Math.round(len / spacing));
      for (let s = 0; s < steps; s++) {
        const t = (s + 0.15 + rng() * 0.7) / steps;
        const side = rng() < 0.5 ? -1 : 1;
        const offset = halfWidth + 0.25 + rng() * 1.1;
        candidates.push({
          x: ax + dx * t + nx * side * offset,
          z: az + dz * t + nz * side * offset,
          explicitSlope,
          trailEdge: true,
        });
      }
    }
    return candidates;
  }

  // Polygon zone: { polygon: [[x, z], ...] }
  if (Array.isArray(zone.polygon) && zone.polygon.length >= 3) {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const pt of zone.polygon) {
      if (!Array.isArray(pt) || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
      if (pt[0] < minX) minX = pt[0];
      if (pt[0] > maxX) maxX = pt[0];
      if (pt[1] < minZ) minZ = pt[1];
      if (pt[1] > maxZ) maxZ = pt[1];
    }
    if (!Number.isFinite(minX)) return candidates;
    const area = Math.max(4, (maxX - minX) * (maxZ - minZ));
    const targetCount = Math.min(260, Math.max(3, Math.round((area / 18) * densityScale * zoneDensity)));
    const maxAttempts = targetCount * 4;
    for (let a = 0; a < maxAttempts && candidates.length < targetCount; a++) {
      const x = minX + rng() * (maxX - minX);
      const z = minZ + rng() * (maxZ - minZ);
      if (pointInPolygon(x, z, zone.polygon)) {
        candidates.push({ x, z, explicitSlope, trailEdge: isTrailEdge });
      }
    }
    return candidates;
  }

  // AABB zone: { minX, maxX, minZ, maxZ }
  if ([zone.minX, zone.maxX, zone.minZ, zone.maxZ].every(Number.isFinite)) {
    const minX = Math.min(zone.minX, zone.maxX);
    const maxX = Math.max(zone.minX, zone.maxX);
    const minZ = Math.min(zone.minZ, zone.maxZ);
    const maxZ = Math.max(zone.minZ, zone.maxZ);
    const area = Math.max(4, (maxX - minX) * (maxZ - minZ));
    const count = Math.min(260, Math.max(3, Math.round((area / 16) * densityScale * zoneDensity)));
    for (let i = 0; i < count; i++) {
      candidates.push({
        x: minX + rng() * (maxX - minX),
        z: minZ + rng() * (maxZ - minZ),
        explicitSlope,
        trailEdge: isTrailEdge,
      });
    }
    return candidates;
  }

  // Circular zone: { x, z, radius }
  if (Number.isFinite(zone.x) && Number.isFinite(zone.z)) {
    const radius = Number.isFinite(zone.radius) && zone.radius > 0 ? zone.radius : 8;
    const area = Math.PI * radius * radius;
    const count = Math.min(240, Math.max(3, Math.round((area / 18) * densityScale * zoneDensity)));
    for (let i = 0; i < count; i++) {
      const angle = rng() * Math.PI * 2;
      const dist = Math.sqrt(rng()) * radius;
      candidates.push({
        x: zone.x + Math.cos(angle) * dist,
        z: zone.z + Math.sin(angle) * dist,
        explicitSlope,
        trailEdge: isTrailEdge,
      });
    }
  }

  return candidates;
}

function applyDecorativeMetadata(node, subLayer) {
  Object.assign(node.userData, {
    decorative: true,
    decorativeVisual: true,
    estimated: true,
    layerKind: 'hillside-foliage-detail',
    subLayer,
  });
  node.raycast = NOOP_RAYCAST;
  return node;
}

function buildInstancedBatch({
  name,
  subLayer,
  instances,
  aoOptions,
  castShadow = false,
  receiveShadow = true,
  canopyShadeContrast = 0,
  sunDirection,
}) {
  if (!instances.length) return null;

  const geometry = createAoBoxGeometry(aoOptions);
  const material = createCityMaterial(0xffffff, {
    vertexColors: true,
  });
  material.name = `${name}-material`;
  // Default contrast 0 keeps the HEAD material/shader untouched; only positive
  // contrast installs the sun-direction voxel shade + crevice AO seam patch.
  if (canopyShadeContrast > 0) {
    applyCanopyVoxelShade(material, { contrast: canopyShadeContrast, sunDirection });
  }

  const mesh = new THREE.InstancedMesh(geometry, material, instances.length);
  mesh.name = name;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  mesh.frustumCulled = true;

  const matrix = new THREE.Matrix4();
  for (let i = 0; i < instances.length; i++) {
    const inst = instances[i];
    matrix.compose(inst.position, inst.quaternion, inst.scale);
    mesh.setMatrixAt(i, matrix);
    mesh.setColorAt(i, inst.color);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingBox();
  mesh.computeBoundingSphere();

  applyDecorativeMetadata(mesh, subLayer);
  return mesh;
}

/**
 * Creates the Yuelu Mountain & riverside understory voxel foliage & scree transition layer.
 *
 * Strictly decorative:
 * - userData = { decorative: true, decorativeVisual: true, estimated: true }
 * - raycast = () => {} on every node (0 raycast hits)
 * - <= 3 InstancedMesh draw calls (shrubs, grass tufts, scree/retaining rocks)
 * - sRGB saturation <= 0.48 across all instances (no neon greens)
 * - static geometry/batches only (no dynamic lights, no animation loops)
 */
export function createHillsideFoliageDetailLayer({
  treePositions = [],
  slopeZones = [],
  sampleGroundY = null,
  qualityTier = 'high',
  seed = DEFAULT_SEED,
  originX = 0,
  originZ = 0,
  canopyShadeContrast = 0,
  sunDirection,
} = {}) {
  const tier = resolveQualityTier(qualityTier);
  const shadeContrast = THREE.MathUtils.clamp(
    Number.isFinite(Number(canopyShadeContrast)) ? Number(canopyShadeContrast) : 0,
    0,
    1,
  );
  const rng = createRng(seed);
  const up = new THREE.Vector3(0, 1, 0);
  const euler = new THREE.Euler();
  const slopeQuat = new THREE.Quaternion();
  const yawQuat = new THREE.Quaternion();

  const shrubInstances = [];
  const grassInstances = [];
  const screeInstances = [];

  let shrubClusters = 0;
  let grassTuftClusters = 0;
  let screeClusters = 0;
  let maxObservedSaturation = 0;

  const trackColor = (hex, jitterOpts) => {
    const color = makeMutedSrgbColor(hex, rng, jitterOpts);
    const sat = computeSrgbSaturation(color);
    if (sat > maxObservedSaturation) maxObservedSaturation = sat;
    return color;
  };

  const sampleAt = (localX, localZ) => sampleTerrainInfo(sampleGroundY, originX + localX, originZ + localZ);

  const pushShrubCluster = (cx, cz, scaleHint = 1) => {
    if (shrubInstances.length + 2 > tier.maxShrubBlocks) return false;
    const blockCount = Math.min(
      2 + Math.floor(rng() * 3), // 2..4 voxel blocks per shrub cluster
      tier.maxShrubBlocks - shrubInstances.length,
    );
    if (blockCount < 2) return false;

    const paletteHex = SHRUB_PALETTE[Math.floor(rng() * SHRUB_PALETTE.length)];
    const baseW = (0.72 + rng() * 0.48) * scaleHint;
    const baseH = (0.52 + rng() * 0.42) * scaleHint;
    const baseD = (0.70 + rng() * 0.48) * scaleHint;
    const baseYaw = rng() * Math.PI * 2;

    const clusterBlocks = [];
    for (let b = 0; b < blockCount; b++) {
      let ox = 0;
      let oz = 0;
      let w = baseW;
      let h = baseH;
      let d = baseD;
      if (b > 0) {
        const angle = baseYaw + ((b - 1) * (Math.PI * 2)) / Math.max(1, blockCount - 1) + (rng() - 0.5) * 0.85;
        const dist = (0.28 + rng() * 0.34) * Math.max(baseW, baseD);
        ox = Math.cos(angle) * dist;
        oz = Math.sin(angle) * dist;
        const subScale = 0.66 + rng() * 0.30;
        w = baseW * subScale;
        h = baseH * (0.70 + rng() * 0.42);
        d = baseD * subScale;
      }

      const px = cx + ox;
      const pz = cz + oz;
      const info = sampleAt(px, pz);
      if (!info) continue;
      const embed = Math.min(h * 0.42, 0.04 + 0.32 * Math.max(w, d) * Math.min(info.slope, 1.1));
      const py = info.y - embed + h * 0.5;

      yawQuat.setFromAxisAngle(up, baseYaw + (rng() - 0.5) * 0.55);
      clusterBlocks.push({
        position: new THREE.Vector3(px, py, pz),
        quaternion: yawQuat.clone(),
        scale: new THREE.Vector3(w, h, d),
        color: trackColor(paletteHex, { lightJitter: 0.055, warmJitter: 0.025 }),
      });
    }

    if (clusterBlocks.length < 2) return false;
    shrubInstances.push(...clusterBlocks);
    shrubClusters++;
    return true;
  };

  const pushGrassTuft = (cx, cz) => {
    if (grassInstances.length + 2 > tier.maxGrassBlocks) return false;
    const bladeCount = Math.min(
      2 + Math.floor(rng() * 2), // 2..3 voxel tufts
      tier.maxGrassBlocks - grassInstances.length,
    );
    if (bladeCount < 2) return false;

    const paletteHex = GRASS_PALETTE[Math.floor(rng() * GRASS_PALETTE.length)];
    const baseYaw = rng() * Math.PI * 2;

    let added = 0;
    for (let b = 0; b < bladeCount; b++) {
      const angle = baseYaw + b * 2.1 + (rng() - 0.5) * 0.6;
      const dist = b === 0 ? 0 : 0.10 + rng() * 0.18;
      const px = cx + Math.cos(angle) * dist;
      const pz = cz + Math.sin(angle) * dist;
      const info = sampleAt(px, pz);
      if (!info) continue;

      const w = 0.15 + rng() * 0.16;
      const h = 0.22 + rng() * 0.28;
      const d = 0.15 + rng() * 0.16;
      const embed = Math.min(h * 0.38, 0.03 + 0.28 * Math.max(w, d) * Math.min(info.slope, 1.1));
      const py = info.y - embed + h * 0.5;

      euler.set((rng() - 0.5) * 0.18, angle, (rng() - 0.5) * 0.18);
      const q = new THREE.Quaternion().setFromEuler(euler);
      grassInstances.push({
        position: new THREE.Vector3(px, py, pz),
        quaternion: q,
        scale: new THREE.Vector3(w, h, d),
        color: trackColor(paletteHex, { lightJitter: 0.045, warmJitter: 0.02 }),
      });
      added++;
    }

    if (added === 0) return false;
    grassTuftClusters++;
    return true;
  };

  const pushScreeCluster = (cx, cz, slopeValue, isTrailEdge = false) => {
    if (screeInstances.length >= tier.maxScreeBlocks) return false;
    const maxBlocks = isTrailEdge ? 2 : 3;
    const blockCount = Math.min(
      1 + Math.floor(rng() * maxBlocks),
      tier.maxScreeBlocks - screeInstances.length,
    );
    if (blockCount < 1) return false;

    const paletteHex = SCREE_PALETTE[Math.floor(rng() * SCREE_PALETTE.length)];
    const baseYaw = rng() * Math.PI * 2;
    const slopeBoost = THREE.MathUtils.clamp(slopeValue / 0.55, 0.65, 1.35);

    let added = 0;
    for (let b = 0; b < blockCount; b++) {
      const angle = baseYaw + b * 2.25 + (rng() - 0.5) * 0.7;
      const dist = b === 0 ? 0 : 0.28 + rng() * 0.42;
      const px = cx + Math.cos(angle) * dist;
      const pz = cz + Math.sin(angle) * dist;
      const info = sampleAt(px, pz);
      if (!info) continue;

      const w = (isTrailEdge ? 0.42 : 0.48) + rng() * 0.52 * slopeBoost;
      const h = (isTrailEdge ? 0.22 : 0.24) + rng() * 0.30;
      const d = (isTrailEdge ? 0.36 : 0.42) + rng() * 0.45 * slopeBoost;
      const effectiveSlope = Math.max(info.slope, slopeValue);
      const embed = Math.min(h * 0.48, 0.05 + 0.36 * Math.max(w, d) * Math.min(effectiveSlope, 1.2));
      const py = info.y - embed + h * 0.5;

      // Gently tilt rock toward terrain normal (35%) while retaining crisp voxel silhouette.
      slopeQuat.setFromUnitVectors(up, info.normal);
      const tiltQuat = new THREE.Quaternion().identity().slerp(slopeQuat, 0.35);
      yawQuat.setFromAxisAngle(up, baseYaw + (rng() - 0.5) * 0.9);
      tiltQuat.multiply(yawQuat);

      screeInstances.push({
        position: new THREE.Vector3(px, py, pz),
        quaternion: tiltQuat,
        scale: new THREE.Vector3(w, h, d),
        color: trackColor(paletteHex, { lightJitter: 0.04, warmJitter: 0.015 }),
      });
      added++;
    }

    if (added === 0) return false;
    screeClusters++;
    return true;
  };

  // 1. Tree-base understory shrubs & grass skirts
  const normalizedTrees = Array.isArray(treePositions)
    ? treePositions.map(normalizeTreePosition).filter(Boolean)
    : [];

  for (const tree of normalizedTrees) {
    const rawClusterCount = (1.6 + rng() * 1.6) * tier.densityScale;
    const clusterCount = Math.max(
      tier.name === 'low' ? (rng() < 0.75 ? 1 : 0) : 1,
      Math.round(rawClusterCount),
    );
    const minR = Math.max(0.55, tree.crownRadius * 0.24);
    const maxR = Math.max(1.85, tree.crownRadius * 0.96);

    for (let c = 0; c < clusterCount; c++) {
      const angle = rng() * Math.PI * 2;
      const dist = minR + rng() * (maxR - minR);
      const sx = tree.x + Math.cos(angle) * dist;
      const sz = tree.z + Math.sin(angle) * dist;
      const scaleHint = THREE.MathUtils.clamp(0.82 + rng() * 0.46, 0.78, 1.32);
      pushShrubCluster(sx, sz, scaleHint);
    }

    const grassCount = Math.round((1.4 + rng() * 1.4) * tier.densityScale);
    for (let g = 0; g < grassCount; g++) {
      const angle = rng() * Math.PI * 2;
      const dist = minR + rng() * (maxR * 1.15 - minR);
      pushGrassTuft(tree.x + Math.cos(angle) * dist, tree.z + Math.sin(angle) * dist);
    }
  }

  // 2. Slope zones & trail edges: grass tufts, forest-edge shrubs, and slope-driven scree/retaining stones
  const zones = Array.isArray(slopeZones) ? slopeZones : [];
  for (const zone of zones) {
    const candidates = sampleZoneCandidates(zone, tier.densityScale, rng);
    for (const cand of candidates) {
      const info = sampleAt(cand.x, cand.z);
      if (!info) continue;
      const effectiveSlope = cand.explicitSlope != null ? Math.max(cand.explicitSlope, info.slope) : info.slope;

      if (cand.trailEdge) {
        // Trail edge: retaining stones + border grass tufts
        if (rng() < 0.62) {
          pushScreeCluster(cand.x, cand.z, Math.max(effectiveSlope, STEEP_SLOPE_THRESHOLD), true);
        }
        if (rng() < 0.55) {
          pushGrassTuft(cand.x + (rng() - 0.5) * 0.7, cand.z + (rng() - 0.5) * 0.7);
        }
        if (effectiveSlope < 0.45 && rng() < 0.22) {
          pushShrubCluster(cand.x + (rng() - 0.5) * 1.1, cand.z + (rng() - 0.5) * 1.1, 0.90);
        }
      } else if (effectiveSlope >= STEEP_SLOPE_THRESHOLD) {
        // Steeper hillside: scree & retaining rocks + hardy slope grass
        const rockProb = THREE.MathUtils.clamp(0.45 + (effectiveSlope - STEEP_SLOPE_THRESHOLD) * 1.1, 0.45, 0.92);
        if (rng() < rockProb) {
          pushScreeCluster(cand.x, cand.z, effectiveSlope, false);
        }
        if (rng() < 0.48) {
          pushGrassTuft(cand.x + (rng() - 0.5) * 0.8, cand.z + (rng() - 0.5) * 0.8);
        }
        if (effectiveSlope < 0.52 && rng() < 0.24) {
          pushShrubCluster(cand.x, cand.z, 0.88);
        }
      } else {
        // Gentle hillside / forest edge: grass tufts + scattered understory shrubs
        if (rng() < 0.65) {
          pushGrassTuft(cand.x, cand.z);
        }
        if (rng() < 0.34) {
          pushShrubCluster(cand.x, cand.z, 1.00);
        }
      }
    }
  }

  // Build at most 3 InstancedMesh batches (<= 3 draw calls total)
  const group = new THREE.Group();
  group.name = 'hillside-foliage-detail-layer';
  applyDecorativeMetadata(group, 'root');

  const shrubsMesh = buildInstancedBatch({
    name: 'hillside-shrubs',
    subLayer: 'shrubs',
    instances: shrubInstances,
    aoOptions: { topAo: 1.18, sideTopAo: 0.98, sideBottomAo: 0.64, bottomAo: 0.54, shadedSideScale: 0.86 },
    canopyShadeContrast: shadeContrast,
    sunDirection,
  });
  const grassMesh = buildInstancedBatch({
    name: 'hillside-grass-tufts',
    subLayer: 'grass-tufts',
    instances: grassInstances,
    aoOptions: { topAo: 1.12, sideTopAo: 1.03, sideBottomAo: 0.72, bottomAo: 0.64 },
    canopyShadeContrast: shadeContrast,
    sunDirection,
  });
  const screeMesh = buildInstancedBatch({
    name: 'hillside-scree-rocks',
    subLayer: 'scree-rocks',
    instances: screeInstances,
    aoOptions: { topAo: 1.08, sideTopAo: 1.00, sideBottomAo: 0.76, bottomAo: 0.68 },
    canopyShadeContrast: shadeContrast,
    sunDirection,
  });

  const activeMeshes = [shrubsMesh, grassMesh, screeMesh].filter(Boolean);
  for (const mesh of activeMeshes) {
    group.add(mesh);
  }

  let disposed = false;
  const stats = Object.freeze({
    version: HILLSIDE_DETAIL_VERSION,
    qualityTier: tier.name,
    seed,
    drawCalls: activeMeshes.length,
    totalInstances: shrubInstances.length + grassInstances.length + screeInstances.length,
    shrubClusters,
    shrubBlocks: shrubInstances.length,
    grassTufts: grassTuftClusters,
    grassBlocks: grassInstances.length,
    screeClusters,
    screeBlocks: screeInstances.length,
    maxSrgbSaturation: Number(maxObservedSaturation.toFixed(4)),
  });

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const mesh of activeMeshes) {
      mesh.geometry?.dispose?.();
      if (Array.isArray(mesh.material)) {
        for (const m of mesh.material) m?.dispose?.();
      } else {
        mesh.material?.dispose?.();
      }
      mesh.dispose?.();
    }
    group.clear();
  }

  return {
    group,
    meshes: Object.freeze({
      shrubs: shrubsMesh,
      grassTufts: grassMesh,
      screeRocks: screeMesh,
    }),
    drawCalls: activeMeshes.length,
    stats,
    isDisposed: () => disposed,
    dispose,
  };
}
