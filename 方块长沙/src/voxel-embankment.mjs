import * as THREE from 'three';

const NOOP_RAYCAST = () => {};

export const VOXEL_EMBANKMENT_USER_DATA = Object.freeze({
  decorative: true,
  decorativeVisual: true,
  estimated: true,
  derivedFrom: 'shore-bank-segments',
});

export const VOXEL_EMBANKMENT_QUALITY_PRESETS = Object.freeze({
  low: Object.freeze({
    stepLength: 3.0,
    maxStepTiers: 3,
    railingStride: 3,
    hedgeDetail: false,
    dockSpacing: 48,
    lampSpacing: 24,
  }),
  medium: Object.freeze({
    stepLength: 2.5,
    maxStepTiers: 4,
    railingStride: 2,
    hedgeDetail: true,
    dockSpacing: 36,
    lampSpacing: 18,
  }),
  high: Object.freeze({
    stepLength: 2.2,
    maxStepTiers: 5,
    railingStride: 2,
    hedgeDetail: true,
    dockSpacing: 28,
    lampSpacing: 14,
  }),
  ultra: Object.freeze({
    stepLength: 2.0,
    maxStepTiers: 5,
    railingStride: 1,
    hedgeDetail: true,
    dockSpacing: 24,
    lampSpacing: 12,
  }),
});

// C1 voxel riverfront palette: warm pale limestone steps, natural muted foliage
// (strictly no neon green), warm boardwalk timber, charcoal lamp posts.
const STONE_PALETTE = Object.freeze({
  wetBase: [0xb7c0c5, 0xbdc5c9, 0xb2bbc0],
  midStep: [0xd3d8da, 0xd8dcde, 0xced3d6],
  topStep: [0xe3e5e1, 0xe7e8e3, 0xdedfd9],
  promenade: [0xe5e3da, 0xdfddd4, 0xe9e7df],
  railing: [0xedf0ec, 0xe6eae5],
});

const HEDGE_PALETTE = Object.freeze({
  frontWarm: [0x6da548, 0x76ae50, 0x649b42, 0x7ab254],
  backDeep: [0x4c8238, 0x437632, 0x548b3e, 0x3e6d2e],
  crownAccent: [0x5e9640, 0x6aa146, 0x4f843a],
});

const TIMBER_AND_POST_PALETTE = Object.freeze({
  plank: [0xb98d5c, 0xae8151, 0xc39867],
  piling: [0x6f543b, 0x654b34],
  lampPost: [0x3d464d, 0x465058],
});

const LAMP_HEAD_COLOR = 0xfff3d4;
const LAMP_HEAD_EMISSIVE = 0xffd782;

function resolveQualityTier(qualityTier) {
  const key = typeof qualityTier === 'string' ? qualityTier.toLowerCase() : 'high';
  if (Object.hasOwn(VOXEL_EMBANKMENT_QUALITY_PRESETS, key)) {
    return { tier: key, config: VOXEL_EMBANKMENT_QUALITY_PRESETS[key] };
  }
  return { tier: 'high', config: VOXEL_EMBANKMENT_QUALITY_PRESETS.high };
}

function hash2D(x, z, salt = 0) {
  const ix = Math.imul(Math.round(x * 10), 374761393);
  const iz = Math.imul(Math.round(z * 10), 668265263);
  let h = (ix ^ iz ^ Math.imul(salt | 0, 1274126177)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}

function pickPalette(palette, seed) {
  return palette[Math.min(palette.length - 1, Math.floor(seed * palette.length))];
}

function createUserData(extra = null) {
  return extra ? { ...VOXEL_EMBANKMENT_USER_DATA, ...extra } : { ...VOXEL_EMBANKMENT_USER_DATA };
}

function applyNoRaycast(object) {
  object.raycast = NOOP_RAYCAST;
  return object;
}

// Unit voxel box with baked face shading: brighter top (+Y), subtle darker sides,
// deeper underside (-Y) to give crisp stepped readability without extra shaders.
function createShadedVoxelBoxGeometry(sideShade = 0.84, bottomShade = 0.68) {
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const normals = geometry.attributes.normal;
  const colors = new Float32Array(normals.count * 3);
  for (let i = 0; i < normals.count; i += 1) {
    const ny = normals.getY(i);
    const nx = normals.getX(i);
    let shade = sideShade;
    if (ny > 0.5) {
      shade = 1.0;
    } else if (ny < -0.5) {
      shade = bottomShade;
    } else if (Math.abs(nx) > 0.5) {
      shade = sideShade * 0.96;
    }
    colors[i * 3] = shade;
    colors[i * 3 + 1] = shade;
    colors[i * 3 + 2] = shade;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

function toPointXZ(point) {
  if (Array.isArray(point) && point.length >= 2) {
    const x = Number(point[0]);
    const z = Number(point[point.length >= 3 ? 2 : 1]);
    if (Number.isFinite(x) && Number.isFinite(z)) return [x, z];
    return null;
  }
  if (point && typeof point === 'object') {
    const x = Number(point.x);
    const z = Number(point.z ?? point.y);
    if (Number.isFinite(x) && Number.isFinite(z)) return [x, z];
  }
  return null;
}

function toOptionalNormal(normal) {
  if (!normal) return null;
  const pt = toPointXZ(normal);
  if (!pt) return null;
  const len = Math.hypot(pt[0], pt[1]);
  if (len < 1e-6) return null;
  return [pt[0] / len, pt[1] / len];
}

// Accepts sourceBankSegments output ([[[x0,z0],[x1,z1]], ...]), raw shoreLines polylines,
// or object segments ({ a, b } / { start, end } / { x0, z0, x1, z1 } / { points }).
export function normalizeBankSegments(bankSegments) {
  const result = [];
  if (!Array.isArray(bankSegments)) return result;

  for (const item of bankSegments) {
    if (!item) continue;

    if (Array.isArray(item)) {
      if (item.length === 2) {
        const a = toPointXZ(item[0]);
        const b = toPointXZ(item[1]);
        if (a && b && Math.hypot(b[0] - a[0], b[1] - a[1]) >= 0.05) {
          result.push({ a, b, landNormal: null, waterLevel: null });
        }
        continue;
      }
      if (item.length > 2) {
        for (let i = 1; i < item.length; i += 1) {
          const a = toPointXZ(item[i - 1]);
          const b = toPointXZ(item[i]);
          if (a && b && Math.hypot(b[0] - a[0], b[1] - a[1]) >= 0.05) {
            result.push({ a, b, landNormal: null, waterLevel: null });
          }
        }
      }
      continue;
    }

    if (typeof item === 'object') {
      const landNormal = toOptionalNormal(item.landNormal)
        ?? (item.waterNormal ? toOptionalNormal(item.waterNormal)?.map(v => -v) ?? null : null);
      const itemWaterLevel = Number.isFinite(item.waterLevel) ? Number(item.waterLevel) : null;

      if (Array.isArray(item.points) && item.points.length >= 2) {
        for (let i = 1; i < item.points.length; i += 1) {
          const a = toPointXZ(item.points[i - 1]);
          const b = toPointXZ(item.points[i]);
          if (a && b && Math.hypot(b[0] - a[0], b[1] - a[1]) >= 0.05) {
            result.push({ a, b, landNormal, waterLevel: itemWaterLevel });
          }
        }
        continue;
      }

      const a = toPointXZ(item.a ?? item.start)
        ?? (Number.isFinite(item.x0) && Number.isFinite(item.z0) ? [Number(item.x0), Number(item.z0)] : null);
      const b = toPointXZ(item.b ?? item.end)
        ?? (Number.isFinite(item.x1) && Number.isFinite(item.z1) ? [Number(item.x1), Number(item.z1)] : null);
      if (a && b && Math.hypot(b[0] - a[0], b[1] - a[1]) >= 0.05) {
        result.push({ a, b, landNormal, waterLevel: itemWaterLevel });
      }
    }
  }
  return result;
}

function resolveLandNormal(mx, mz, tx, tz, presetNormal, isWaterFn, sampleGroundFn, waterY) {
  if (presetNormal) return presetNormal;

  const leftX = -tz;
  const leftZ = tx;
  const rightX = tz;
  const rightZ = -tx;

  if (typeof isWaterFn === 'function') {
    const leftWet = Boolean(isWaterFn(mx + leftX * 0.6, mz + leftZ * 0.6));
    const rightWet = Boolean(isWaterFn(mx + rightX * 0.6, mz + rightZ * 0.6));
    if (leftWet !== rightWet) {
      return leftWet ? [rightX, rightZ] : [leftX, leftZ];
    }
  }

  for (const probe of [1.4, 3.0, 5.2]) {
    const leftY = sampleGroundFn(mx + leftX * probe, mz + leftZ * probe);
    const rightY = sampleGroundFn(mx + rightX * probe, mz + rightZ * probe);
    const leftValid = Number.isFinite(leftY);
    const rightValid = Number.isFinite(rightY);
    if (leftValid && rightValid && Math.abs(leftY - rightY) > 0.06) {
      return leftY > rightY ? [leftX, leftZ] : [rightX, rightZ];
    }
    if (leftValid && !rightValid && leftY >= waterY - 0.1) return [leftX, leftZ];
    if (rightValid && !leftValid && rightY >= waterY - 0.1) return [rightX, rightZ];
  }

  return [leftX, leftZ];
}

function inBounds(x, z, bounds) {
  if (!bounds) return true;
  if (Number.isFinite(bounds.minX) && x < bounds.minX) return false;
  if (Number.isFinite(bounds.maxX) && x >= bounds.maxX) return false;
  if (Number.isFinite(bounds.minZ) && z < bounds.minZ) return false;
  if (Number.isFinite(bounds.maxZ) && z >= bounds.maxZ) return false;
  return true;
}

function buildInstancedLayer({
  name,
  records,
  geometry,
  material,
  receiveShadow = true,
  qualityTier,
}) {
  if (!records.length) {
    geometry.dispose();
    material.dispose();
    return null;
  }

  const mesh = new THREE.InstancedMesh(geometry, material, records.length);
  mesh.name = name;
  mesh.castShadow = false;
  mesh.receiveShadow = receiveShadow;
  mesh.matrixAutoUpdate = false;
  mesh.frustumCulled = true;
  mesh.userData = createUserData({ layer: name, qualityTier, instanceCount: records.length });
  applyNoRaycast(mesh);

  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color();

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    position.set(rec.x, rec.y, rec.z);
    quaternion.setFromAxisAngle(up, rec.yaw);
    scale.set(rec.sx, rec.sy, rec.sz);
    matrix.compose(position, quaternion, scale);
    mesh.setMatrixAt(i, matrix);

    color.setHex(rec.color);
    if (rec.shade !== undefined && rec.shade !== 1) {
      color.multiplyScalar(rec.shade);
    }
    mesh.setColorAt(i, color);

    const halfXZ = Math.hypot(rec.sx, rec.sz) * 0.5;
    const halfY = rec.sy * 0.5;
    if (rec.x - halfXZ < minX) minX = rec.x - halfXZ;
    if (rec.x + halfXZ > maxX) maxX = rec.x + halfXZ;
    if (rec.y - halfY < minY) minY = rec.y - halfY;
    if (rec.y + halfY > maxY) maxY = rec.y + halfY;
    if (rec.z - halfXZ < minZ) minZ = rec.z - halfXZ;
    if (rec.z + halfXZ > maxZ) maxZ = rec.z + halfXZ;
  }

  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

  const box = new THREE.Box3(
    new THREE.Vector3(minX, minY, minZ),
    new THREE.Vector3(maxX, maxY, maxZ),
  );
  mesh.boundingBox = box;
  mesh.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
  return mesh;
}

/**
 * Generates a purely decorative 4-layer voxel embankment skin along surveyed
 * river/island bank segments, matching the C1 stepped stone + dual-row voxel
 * hedge aesthetic in at most 4 InstancedMesh draw calls.
 */
export function createVoxelEmbankmentSkin({
  bankSegments = [],
  sampleGroundY,
  waterLevel = 0,
  qualityTier = 'high',
  originX = 0,
  originZ = 0,
  isWater = null,
  bounds = null,
  maxVisibleDistance = Infinity,
} = {}) {
  const { tier, config } = resolveQualityTier(qualityTier);
  const sampleGroundFn = typeof sampleGroundY === 'function' ? sampleGroundY : () => 0;
  const sampleWaterFn = typeof waterLevel === 'function'
    ? waterLevel
    : () => (Number.isFinite(waterLevel) ? Number(waterLevel) : 0);

  const segments = normalizeBankSegments(bankSegments);

  // Layer record buckets (strictly capped at 4 draw calls total).
  const stoneRecords = [];
  const hedgeRecords = [];
  const timberRecords = [];
  const lampHeadRecords = [];

  let stationsGenerated = 0;
  let runningDistance = 0;
  let nextDockDist = config.dockSpacing * 0.45;
  let nextLampDist = config.lampSpacing * 0.5;

  const pushBox = (bucket, wx, wy, wz, sx, sy, sz, yaw, color, shade = 1) => {
    bucket.push({
      x: wx - originX,
      y: wy,
      z: wz - originZ,
      sx,
      sy,
      sz,
      yaw,
      color,
      shade,
    });
  };

  for (let segIdx = 0; segIdx < segments.length; segIdx += 1) {
    const seg = segments[segIdx];
    const dx = seg.b[0] - seg.a[0];
    const dz = seg.b[1] - seg.a[1];
    const segLength = Math.hypot(dx, dz);
    if (segLength < 0.4) continue;

    const tx = dx / segLength;
    const tz = dz / segLength;
    // Rotate +X axis onto tangent (tx, tz) in Three.js Y-up right-handed space:
    // rotateY(yaw) maps (1, 0, 0) -> (cos(yaw), 0, -sin(yaw)).
    const yaw = Math.atan2(-tz, tx);

    const count = Math.max(1, Math.round(segLength / config.stepLength));
    const stride = segLength / count;

    for (let i = 0; i < count; i += 1) {
      const distOnSeg = (i + 0.5) * stride;
      const mx = seg.a[0] + tx * distOnSeg;
      const mz = seg.a[1] + tz * distOnSeg;
      const globalDist = runningDistance + distOnSeg;

      if (!inBounds(mx, mz, bounds)) continue;

      const wl = seg.waterLevel ?? sampleWaterFn(mx, mz);
      if (!Number.isFinite(wl)) continue;

      const [nx, nz] = resolveLandNormal(
        mx, mz, tx, tz, seg.landNormal, isWater, sampleGroundFn, wl,
      );

      const bankTopProbe = sampleGroundFn(mx + nx * 2.2, mz + nz * 2.2);
      const shoreEdgeProbe = sampleGroundFn(mx + nx * 0.35, mz + nz * 0.35);
      if (!Number.isFinite(bankTopProbe) && !Number.isFinite(shoreEdgeProbe)) continue;

      const rawTopY = Number.isFinite(bankTopProbe) ? bankTopProbe : shoreEdgeProbe;
      const clampedBankHeight = THREE.MathUtils.clamp(rawTopY - wl, 0.55, 6.2);
      const topY = wl + clampedBankHeight;

      const h0 = hash2D(mx, mz, 11);
      const h1 = hash2D(mx, mz, 29);
      const h2 = hash2D(mx, mz, 53);
      const h3 = hash2D(mx, mz, 97);

      // -----------------------------------------------------------------------
      // Layer 1: Multi-tier pale grey-white waterfront stone steps + promenade
      // curb + white railing posts (Draw Call 1)
      // -----------------------------------------------------------------------
      const tierCount = THREE.MathUtils.clamp(
        Math.round(clampedBankHeight / 0.52),
        2,
        config.maxStepTiers,
      );
      const treadDepth = 0.62;
      const submergedDepth = 0.42;
      const totalRise = clampedBankHeight + submergedDepth;
      const stepRise = totalRise / tierCount;
      const blockWidth = stride * 1.02;

      for (let t = 0; t < tierCount; t += 1) {
        const tierTop = (wl - submergedDepth) + (t + 1) * stepRise;
        const tierBottom = t === 0 ? wl - submergedDepth - 0.18 : (wl - submergedDepth) + t * stepRise - 0.14;
        const tierHeight = Math.max(0.26, tierTop - tierBottom);
        const tierCenterY = tierBottom + tierHeight * 0.5;
        // Extend slightly over the water edge at t=0 to hide raw sloped bank triangles.
        const inwardOffset = -0.35 + t * (treadDepth * 0.88);
        const depth = t === 0 ? treadDepth * 1.28 : treadDepth * 1.12;

        const palette = t === 0
          ? STONE_PALETTE.wetBase
          : (t === tierCount - 1 ? STONE_PALETTE.topStep : STONE_PALETTE.midStep);
        const stoneColor = pickPalette(palette, hash2D(mx, mz, 100 + t));
        const subtleShade = 0.96 + hash2D(mx, mz, 200 + t) * 0.06;

        pushBox(
          stoneRecords,
          mx + nx * inwardOffset,
          tierCenterY,
          mz + nz * inwardOffset,
          blockWidth,
          tierHeight,
          depth,
          yaw,
          stoneColor,
          subtleShade,
        );
      }

      // Promenade stone curb strip at bank crest
      const promenadeOffset = -0.35 + tierCount * (treadDepth * 0.88) + 0.32;
      const promenadeHeight = 0.24;
      const promenadeY = topY + promenadeHeight * 0.5 - 0.04;
      pushBox(
        stoneRecords,
        mx + nx * promenadeOffset,
        promenadeY,
        mz + nz * promenadeOffset,
        blockWidth * 0.985,
        promenadeHeight,
        0.96,
        yaw,
        pickPalette(STONE_PALETTE.promenade, h0),
        0.97 + h1 * 0.05,
      );

      // White crisp railing posts & top bar along outer promenade lip
      const railingOffset = promenadeOffset - 0.36;
      if (stationsGenerated % config.railingStride === 0) {
        const postH = 0.78;
        pushBox(
          stoneRecords,
          mx + nx * railingOffset,
          topY + postH * 0.5 + 0.06,
          mz + nz * railingOffset,
          0.16,
          postH,
          0.16,
          yaw,
          pickPalette(STONE_PALETTE.railing, h2),
          1.0,
        );
      }
      // Low coping rail bar connecting posts
      pushBox(
        stoneRecords,
        mx + nx * railingOffset,
        topY + 0.78,
        mz + nz * railingOffset,
        blockWidth * 0.96,
        0.09,
        0.10,
        yaw,
        STONE_PALETTE.railing[0],
        0.99,
      );

      // -----------------------------------------------------------------------
      // Layer 2: Dual-row stepped voxel hedge bands (Draw Call 2)
      // C1 signature warm-tender green front row + deeper emerald back row
      // -----------------------------------------------------------------------
      const frontHedgeOffset = promenadeOffset + 0.92;
      const frontGroundY = sampleGroundFn(mx + nx * frontHedgeOffset, mz + nz * frontHedgeOffset);
      const frontBaseY = Number.isFinite(frontGroundY) ? Math.max(frontGroundY, topY - 0.2) : topY;
      const frontH = 0.58 + h0 * 0.26;
      const frontDepth = 0.88 + h1 * 0.16;

      pushBox(
        hedgeRecords,
        mx + nx * frontHedgeOffset,
        frontBaseY + frontH * 0.5 - 0.06,
        mz + nz * frontHedgeOffset,
        stride * 0.97,
        frontH,
        frontDepth,
        yaw,
        pickPalette(HEDGE_PALETTE.frontWarm, h0),
        0.94 + h2 * 0.10,
      );

      const backHedgeOffset = frontHedgeOffset + 0.96;
      const backGroundY = sampleGroundFn(mx + nx * backHedgeOffset, mz + nz * backHedgeOffset);
      const backBaseY = Number.isFinite(backGroundY) ? Math.max(backGroundY, frontBaseY) : frontBaseY;
      const backH = frontH + 0.44 + h1 * 0.34;
      const backDepth = 0.96 + h2 * 0.20;

      pushBox(
        hedgeRecords,
        mx + nx * backHedgeOffset,
        backBaseY + backH * 0.5 - 0.06,
        mz + nz * backHedgeOffset,
        stride * 0.98,
        backH,
        backDepth,
        yaw,
        pickPalette(HEDGE_PALETTE.backDeep, h1),
        0.93 + h3 * 0.11,
      );

      // Deterministic voxel crown accent tufts on higher tiers for organic silhouette
      if (config.hedgeDetail && h3 > 0.52) {
        const tuftW = stride * (0.42 + h2 * 0.24);
        const tuftH = 0.26 + h0 * 0.22;
        const tuftShift = (h1 - 0.5) * stride * 0.34;
        pushBox(
          hedgeRecords,
          mx + nx * (backHedgeOffset + 0.06) + tx * tuftShift,
          backBaseY + backH + tuftH * 0.5 - 0.08,
          mz + nz * (backHedgeOffset + 0.06) + tz * tuftShift,
          tuftW,
          tuftH,
          0.62,
          yaw,
          pickPalette(HEDGE_PALETTE.crownAccent, h3),
          0.96 + h0 * 0.08,
        );
      }

      // -----------------------------------------------------------------------
      // Layer 3 & 4: Nodal timber docks/view decks + miniature waterfront lamps
      // (Draw Call 3: timber + lamp post shafts, Draw Call 4: emissive lamp heads)
      // -----------------------------------------------------------------------
      const canPlaceDock = segLength >= 6.0 && i > 0 && i < count - 1 && globalDist >= nextDockDist;
      if (canPlaceDock) {
        nextDockDist = globalDist + config.dockSpacing;
        const deckY = wl + 0.36;
        const dockWidth = Math.min(stride * 1.8, 3.6);
        const dockOutward = -1.65;

        // 3 slatted timber boardwalk blocks projecting toward water
        for (let p = 0; p < 3; p += 1) {
          const plankOffset = -0.75 - p * 0.72;
          pushBox(
            timberRecords,
            mx + nx * plankOffset,
            deckY,
            mz + nz * plankOffset,
            dockWidth,
            0.18,
            0.66,
            yaw,
            pickPalette(TIMBER_AND_POST_PALETTE.plank, hash2D(mx, mz, 300 + p)),
            0.96 + p * 0.02,
          );
        }

        // Two corner timber pilings embedded into water
        const pilingH = 1.45;
        for (const side of [-1, 1]) {
          pushBox(
            timberRecords,
            mx + nx * (dockOutward - 0.55) + tx * (side * (dockWidth * 0.42)),
            deckY - pilingH * 0.5 + 0.28,
            mz + nz * (dockOutward - 0.55) + tz * (side * (dockWidth * 0.42)),
            0.22,
            pilingH,
            0.22,
            yaw,
            TIMBER_AND_POST_PALETTE.piling[side > 0 ? 0 : 1],
            0.98,
          );
        }
      }

      if (globalDist >= nextLampDist) {
        nextLampDist = globalDist + config.lampSpacing;
        const lampOffset = promenadeOffset + 0.30;
        const lampX = mx + nx * lampOffset;
        const lampZ = mz + nz * lampOffset;
        const postHeight = 2.25;

        // Pedestal base
        pushBox(
          timberRecords,
          lampX,
          topY + 0.20,
          lampZ,
          0.28,
          0.34,
          0.28,
          yaw,
          TIMBER_AND_POST_PALETTE.lampPost[0],
          0.95,
        );
        // Slender charcoal shaft
        pushBox(
          timberRecords,
          lampX,
          topY + 0.34 + postHeight * 0.5,
          lampZ,
          0.13,
          postHeight,
          0.13,
          yaw,
          TIMBER_AND_POST_PALETTE.lampPost[1],
          1.0,
        );
        // Short overhanging bracket toward water
        pushBox(
          timberRecords,
          lampX - nx * 0.18,
          topY + 0.34 + postHeight - 0.08,
          lampZ - nz * 0.18,
          0.12,
          0.10,
          0.44,
          yaw,
          TIMBER_AND_POST_PALETTE.lampPost[0],
          0.98,
        );
        // Geometric self-emissive voxel lantern head (Zero PointLight!)
        pushBox(
          lampHeadRecords,
          lampX - nx * 0.34,
          topY + 0.34 + postHeight - 0.20,
          lampZ - nz * 0.34,
          0.22,
          0.22,
          0.22,
          yaw,
          LAMP_HEAD_COLOR,
          1.0,
        );
      }

      stationsGenerated += 1;
    }

    runningDistance += segLength;
  }

  const group = new THREE.Group();
  group.name = 'voxel-embankment-skin';
  group.userData = createUserData({ qualityTier: tier, originX, originZ });
  applyNoRaycast(group);

  const stoneMesh = buildInstancedLayer({
    name: 'voxel-embankment-stone-steps',
    records: stoneRecords,
    geometry: createShadedVoxelBoxGeometry(0.84, 0.68),
    material: new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true }),
    receiveShadow: true,
    qualityTier: tier,
  });

  const hedgeMesh = buildInstancedLayer({
    name: 'voxel-embankment-hedge-bands',
    records: hedgeRecords,
    geometry: createShadedVoxelBoxGeometry(0.79, 0.62),
    material: new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true }),
    receiveShadow: true,
    qualityTier: tier,
  });

  const timberMesh = buildInstancedLayer({
    name: 'voxel-embankment-timber-decks',
    records: timberRecords,
    geometry: createShadedVoxelBoxGeometry(0.82, 0.65),
    material: new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true }),
    receiveShadow: true,
    qualityTier: tier,
  });

  const lampHeadMesh = buildInstancedLayer({
    name: 'voxel-embankment-lamp-heads',
    records: lampHeadRecords,
    geometry: new THREE.BoxGeometry(1, 1, 1),
    material: new THREE.MeshLambertMaterial({
      color: 0xffffff,
      emissive: new THREE.Color(LAMP_HEAD_EMISSIVE),
      emissiveIntensity: 0.95,
    }),
    receiveShadow: false,
    qualityTier: tier,
  });

  const activeMeshes = [stoneMesh, hedgeMesh, timberMesh, lampHeadMesh].filter(Boolean);
  const combinedBox = new THREE.Box3();
  for (const mesh of activeMeshes) {
    group.add(mesh);
    if (mesh.boundingBox) combinedBox.union(mesh.boundingBox);
  }

  const boundingSphere = combinedBox.isEmpty()
    ? new THREE.Sphere(new THREE.Vector3(0, 0, 0), 0)
    : combinedBox.getBoundingSphere(new THREE.Sphere());
  group.userData.boundingSphere = boundingSphere;

  const stats = Object.freeze({
    drawCalls: activeMeshes.length,
    totalInstances: stoneRecords.length + hedgeRecords.length + timberRecords.length + lampHeadRecords.length,
    segmentsProcessed: segments.length,
    stationsGenerated,
    qualityTier: tier,
    layers: Object.freeze({
      stoneSteps: stoneRecords.length,
      hedgeBands: hedgeRecords.length,
      timberDecks: timberRecords.length,
      lampHeads: lampHeadRecords.length,
    }),
  });
  group.userData.stats = stats;

  let disposed = false;

  const setVisibleDistance = (cameraPosition, maxDistance = maxVisibleDistance) => {
    if (disposed) return false;
    if (!Number.isFinite(maxDistance) || !cameraPosition || activeMeshes.length === 0) {
      group.visible = activeMeshes.length > 0;
      return group.visible;
    }
    const cx = Number(cameraPosition.x ?? cameraPosition[0] ?? 0) - originX;
    const cy = Number(cameraPosition.y ?? cameraPosition[1] ?? 0);
    const cz = Number(cameraPosition.z ?? cameraPosition[2] ?? 0) - originZ;
    const dist = Math.hypot(
      cx - boundingSphere.center.x,
      cy - boundingSphere.center.y,
      cz - boundingSphere.center.z,
    ) - boundingSphere.radius;
    group.visible = dist <= maxDistance;
    return group.visible;
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const mesh of activeMeshes) {
      mesh.geometry?.dispose?.();
      if (Array.isArray(mesh.material)) {
        for (const mat of mesh.material) mat?.dispose?.();
      } else {
        mesh.material?.dispose?.();
      }
      mesh.dispose?.();
    }
    group.clear();
    group.visible = false;
  };

  return {
    group,
    meshes: {
      stoneSteps: stoneMesh,
      hedgeBands: hedgeMesh,
      timberDecks: timberMesh,
      lampHeads: lampHeadMesh,
    },
    drawCalls: activeMeshes.length,
    stats,
    boundingSphere,
    setVisibleDistance,
    isDisposed: () => disposed,
    dispose,
  };
}
