import * as THREE from 'three';
import { sourceFacadeWalls, wallAlong, wallPoint } from './facade-wall-plan.mjs';

export const MAX_ROOF_ADDITION_HEIGHT = 2.5;
export const MAX_CHUNK_DRAW_CALLS = 4;
export const CANOPY_PROJECTION_RANGE = Object.freeze({ min: 1.0, max: 1.4 });
export const MIN_CANOPY_CLEARANCE_METERS = 3.0;
export const DOORWAY_CLEARANCE_HALF_WIDTH = 1.35;
export const NEON_TRIM_CLEARANCE = Object.freeze({
  inwardInsetMeters: 0.22,
  verticalGapMeters: 0.06,
  facadeStandOffMeters: 0.06,
});

const CANOPY_GLASS_THICKNESS = 0.07;
const CANOPY_FASCIA_HEIGHT = 0.14;
const CANOPY_BRACKET_HEIGHT = 0.12;
const CANOPY_PORCH_HEIGHT = 0.16;
const CANOPY_PORCH_OFFSET_Y = 0.20;
const CANOPY_UPPER_SILL_MARGIN = 0.10;
export const CROWN_PODIUM_LOD_RADIUS = Object.freeze({
  ultra: 460,
  high: 320,
  medium: 190,
  low: 0,
});

const VALID_QUALITY_TIERS = new Set(['ultra', 'high', 'medium', 'low']);
const ROOF_ELIGIBLE_FAMILIES = new Set(['office', 'commercial', 'residential', 'apartment', 'apartments', 'mixed', 'hotel', 'civic']);
const PODIUM_ELIGIBLE_FAMILIES = new Set(['commercial', 'office', 'mixed', 'hotel']);
const GARDEN_ELIGIBLE_FAMILIES = new Set(['office', 'commercial', 'residential', 'apartment', 'apartments', 'mixed', 'hotel']);

const PALETTE = Object.freeze({
  parapetLower: 0xe9e6df,
  parapetUpper: 0xf4f2ec,
  crownTrim: 0xdbe2e8,
  crownAccent: 0xc5d0d9,
  mechBody: 0x9aa4ad,
  mechLouver: 0x5c6770,
  coolingTower: 0xb2bcc4,
  planterCurb: 0xd6d1c6,
  foliageBright: 0x7cb342,
  foliageFresh: 0x558b2f,
  foliageDeep: 0x33691e,
  foliageWarm: 0x9ccc65,
  canopyFrame: 0x3b444d,
  canopyBracket: 0x525d68,
  canopyGlassDay: 0x9ec7de,
  canopyGlassNight: 0x7fa9c4,
  storefrontFrame: 0x343c44,
  storefrontWarmDay: 0xb8cfdb,
  storefrontCoolDay: 0xaec9dc,
  storefrontWarmNight: 0xffe8b8,
  storefrontCoolNight: 0xd4eeff,
});

const noRaycast = () => {};

function hashString(input) {
  const text = String(input ?? '');
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function hashStep(seed, salt) {
  let h = (seed ^ Math.imul(salt + 1, 2654435761)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 2246822507) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 3266489909) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

function hashFloat(seed, salt) {
  return hashStep(seed, salt) / 4294967295;
}

function normalizeFamily(building, reliefEntry) {
  const raw =
    building?.family ??
    reliefEntry?.family ??
    building?.kind ??
    building?.category ??
    building?.tags?.building ??
    '';
  const lowered = String(raw).toLowerCase().trim();
  if (!lowered || lowered === 'yes' || lowered === 'building') {
    const height = resolveHeightMeters(building);
    if (height >= 24) return 'office';
    if (height >= 12) return 'residential';
    return 'commercial';
  }
  if (lowered.includes('office')) return 'office';
  if (lowered.includes('commercial') || lowered.includes('retail') || lowered.includes('mall') || lowered.includes('shop')) return 'commercial';
  if (lowered.includes('mixed')) return 'mixed';
  if (lowered.includes('hotel')) return 'hotel';
  if (lowered.includes('apart') || lowered.includes('resid')) return 'residential';
  if (lowered.includes('civic') || lowered.includes('public') || lowered.includes('hospital') || lowered.includes('university')) return 'civic';
  return lowered;
}

function resolveBuildingId(building, index) {
  return String(
    building?.id ??
    building?.buildingId ??
    building?.assetSource?.key ??
    `bldg-${index}`
  );
}

function resolveBaseElevation(building) {
  const candidates = [
    building?.baseElevation,
    building?.y,
    building?.baseDatum?.elevation,
  ];
  for (const val of candidates) {
    if (Number.isFinite(val)) return val;
  }
  return 0;
}

function resolveHeightMeters(building) {
  const roof = building?.roof;
  if (roof?.status === 'pitched' && Number.isFinite(roof.eavesMeters)) {
    return roof.eavesMeters;
  }
  const candidates = [
    roof?.topMeters,
    building?.dimensions?.geometryTopMeters,
    building?.dimensions?.heightMeters,
    building?.geometryTopMeters,
    building?.heightMeters,
    building?.height,
  ];
  for (const val of candidates) {
    if (Number.isFinite(val) && val > 0) return val;
  }
  return 0;
}

function resolveMinHeightMeters(building) {
  const val = building?.dimensions?.minHeightMeters ?? building?.minHeightMeters ?? 0;
  return Number.isFinite(val) && val > 0 ? val : 0;
}

function isRoofEligible(building, family) {
  if (!ROOF_ELIGIBLE_FAMILIES.has(family)) return false;
  if (building?.structure) return false;
  if (building?.roof?.status === 'pitched' || building?.roof?.sourceShape === 'none') return false;
  if (building?.walkableRoof || building?.roofWalkable || building?.roofProtected) return false;
  const roofAccess = building?.roofAccess ?? building?.tags?.['roof:access'];
  if (roofAccess != null && roofAccess !== 'no' && roofAccess !== false) return false;
  if (building?.tags?.['roof:use']) return false;
  return true;
}

function pointInRing(ring, x, z) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[i];
    const [bx, bz] = ring[j];
    if ((az > z) !== (bz > z) && x < ((bx - ax) * (z - az)) / (bz - az) + ax) {
      inside = !inside;
    }
  }
  return inside;
}

function isRoofInteriorSafe(polygon, holes, walls, x, z, clearanceRadius) {
  if (!pointInRing(polygon, x, z)) return false;
  for (const hole of holes) {
    if (pointInRing(hole, x, z)) return false;
  }
  for (const wall of walls) {
    const along = THREE.MathUtils.clamp(wallAlong(wall, x, z), 0, wall.length);
    const [px, pz] = wallPoint(wall, along, 0);
    if (Math.hypot(x - px, z - pz) < clearanceRadius) return false;
  }
  return true;
}

function computePolygonBounds(polygon) {
  const box = new THREE.Box2();
  for (const pt of polygon) {
    if (Array.isArray(pt) && pt.length >= 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1])) {
      box.expandByPoint(new THREE.Vector2(pt[0], pt[1]));
    }
  }
  return box;
}

function clampRoofPiece(localBottom, height) {
  const bottom = Math.max(0, Math.min(localBottom, MAX_ROOF_ADDITION_HEIGHT));
  const maxHeight = MAX_ROOF_ADDITION_HEIGHT - bottom;
  const clampedHeight = Math.min(height, maxHeight);
  if (!(clampedHeight > 0.02)) return null;
  return { bottom, height: clampedHeight, top: bottom + clampedHeight };
}

function makeWallInstance(wall, alongCenter, length, worldY, height, thickness, outwardOffset, color, extra = {}) {
  const [x, z] = wallPoint(wall, alongCenter, outwardOffset);
  return {
    x,
    y: worldY,
    z,
    sx: length,
    sy: height,
    sz: thickness,
    yaw: -Math.atan2(wall.tz, wall.tx),
    color,
    ...extra,
  };
}

function wallFrameFromCrownSpan(span) {
  const [ax, ay, az] = span.start;
  const [bx, by, bz] = span.end;
  const dx = bx - ax;
  const dz = bz - az;
  const length = Math.hypot(dx, dz);
  if (length < 0.6) return null;
  const tx = dx / length;
  const tz = dz / length;
  return {
    a: [ax, az],
    b: [bx, bz],
    dx,
    dz,
    length,
    tx,
    tz,
    nx: tz,
    nz: -tx,
    y: (ay + by) * 0.5,
  };
}

function planBuildingCrownAndPodium(building, reliefEntry, index) {
  const buildingId = resolveBuildingId(building, index);
  const seed = hashString(buildingId);
  const family = normalizeFamily(building, reliefEntry);
  const polygon = Array.isArray(building?.polygon) ? building.polygon : null;
  const holes = Array.isArray(building?.holes) ? building.holes : [];

  const arch = [];
  const foliage = [];
  const canopyGlass = [];
  const storefrontGlow = [];
  let maxRoofAdditionHeight = 0;
  let roofPieceCount = 0;
  let podiumPieceCount = 0;

  const pushRoofBox = (target, item, roofTopY) => {
    const localBottom = item.y - item.sy * 0.5 - roofTopY;
    const clamped = clampRoofPiece(localBottom, item.sy);
    if (!clamped) return;
    const adjustedY = roofTopY + clamped.bottom + clamped.height * 0.5;
    target.push({ ...item, y: adjustedY, sy: clamped.height });
    roofPieceCount++;
    if (clamped.top > maxRoofAdditionHeight) {
      maxRoofAdditionHeight = clamped.top;
    }
  };

  // Fallback path: GEN-4 facadeReliefEdges-only entry without full building polygon.
  if (!polygon || polygon.length < 3) {
    const crownSpans = reliefEntry?.edges?.crown ?? [];
    if (!crownSpans.length || !ROOF_ELIGIBLE_FAMILIES.has(family)) {
      return null;
    }
    const bounds = new THREE.Box2();
    for (const span of crownSpans) {
      if (!Array.isArray(span?.start) || !Array.isArray(span?.end)) continue;
      bounds.expandByPoint(new THREE.Vector2(span.start[0], span.start[2]));
      bounds.expandByPoint(new THREE.Vector2(span.end[0], span.end[2]));
    }
    if (bounds.isEmpty()) return null;
    const center = bounds.getCenter(new THREE.Vector2());
    for (const span of crownSpans) {
      const frame = wallFrameFromCrownSpan(span);
      if (!frame) continue;
      // Orient normal inward toward roof center so parapet sits inside the neon-trim edge.
      const midX = (frame.a[0] + frame.b[0]) * 0.5;
      const midZ = (frame.a[1] + frame.b[1]) * 0.5;
      const toCenterDot = (center.x - midX) * frame.nx + (center.y - midZ) * frame.nz;
      const inwardSign = toCenterDot >= 0 ? 1 : -1;
      const roofTopY = frame.y;
      const tier1H = 0.58;
      const tier2H = 0.42;
      const spanLen = Math.max(0.4, frame.length - 0.36);
      pushRoofBox(
        arch,
        makeWallInstance(
          frame,
          frame.length * 0.5,
          spanLen,
          roofTopY + NEON_TRIM_CLEARANCE.verticalGapMeters + tier1H * 0.5,
          tier1H,
          0.22,
          inwardSign * (NEON_TRIM_CLEARANCE.inwardInsetMeters + 0.11),
          PALETTE.parapetLower
        ),
        roofTopY
      );
      pushRoofBox(
        arch,
        makeWallInstance(
          frame,
          frame.length * 0.5,
          Math.max(0.3, spanLen - 0.24),
          roofTopY + NEON_TRIM_CLEARANCE.verticalGapMeters + tier1H + tier2H * 0.5,
          tier2H,
          0.16,
          inwardSign * (NEON_TRIM_CLEARANCE.inwardInsetMeters + 0.28),
          PALETTE.parapetUpper
        ),
        roofTopY
      );
    }
    return {
      buildingId,
      family,
      bounds: bounds.expandByScalar(CANOPY_PROJECTION_RANGE.max),
      arch,
      foliage,
      canopyGlass,
      storefrontGlow,
      roofPieceCount,
      podiumPieceCount,
      maxRoofAdditionHeight,
    };
  }

  const baseElevation = resolveBaseElevation(building);
  const heightMeters = resolveHeightMeters(building);
  const minHeightMeters = resolveMinHeightMeters(building);
  if (!(heightMeters > minHeightMeters + 2.5)) return null;

  const bounds = computePolygonBounds(polygon);
  if (bounds.isEmpty()) return null;
  const spanX = bounds.max.x - bounds.min.x;
  const spanZ = bounds.max.y - bounds.min.y;
  if (spanX < 3.5 || spanZ < 3.5) return null;

  let walls;
  try {
    walls = sourceFacadeWalls([polygon, ...holes]);
  } catch {
    return null;
  }
  const exteriorWalls = walls.filter((w) => w.role === 'exterior' && w.length >= 1.2);
  if (!exteriorWalls.length) return null;

  const roofTopY = baseElevation + heightMeters;
  const variant = seed % 3;
  const isTower = heightMeters >= 24 || family === 'office';
  const intactRoof = !building.sourceFootprint;

  // 1. Rooftop refinement (strictly <= MAX_ROOF_ADDITION_HEIGHT = 2.5 m)
  if (isRoofEligible(building, family)) {
    // Double-layer white voxel parapet border, inset inward to avoid Z-fighting with neon-trim crown strips
    const lowerHeight = 0.56 + (variant === 0 ? 0.12 : 0.04);
    const upperHeight = 0.36 + (isTower ? 0.16 : 0.06);
    const lowerInset = -(NEON_TRIM_CLEARANCE.inwardInsetMeters + 0.12);
    const upperInset = -(NEON_TRIM_CLEARANCE.inwardInsetMeters + 0.30);

    for (const wall of exteriorWalls) {
      if (wall.length < 2.0) continue;
      const trimLen = Math.max(0.8, wall.length - 0.44);
      const midAlong = wall.length * 0.5;

      // Tier 1: crisp architectural white lower parapet
      pushRoofBox(
        arch,
        makeWallInstance(
          wall,
          midAlong,
          trimLen,
          roofTopY + NEON_TRIM_CLEARANCE.verticalGapMeters + lowerHeight * 0.5,
          lowerHeight,
          0.24,
          lowerInset,
          PALETTE.parapetLower
        ),
        roofTopY
      );

      // Tier 2: stepped-in upper white voxel coping rail
      pushRoofBox(
        arch,
        makeWallInstance(
          wall,
          midAlong,
          Math.max(0.6, trimLen - 0.32),
          roofTopY + NEON_TRIM_CLEARANCE.verticalGapMeters + lowerHeight + upperHeight * 0.5,
          upperHeight,
          0.16,
          upperInset,
          PALETTE.parapetUpper
        ),
        roofTopY
      );

      // Stepped decorative crown top frame for modern office/commercial towers (<= 2.25 m)
      if (isTower && wall.length >= 7.5 && variant !== 2) {
        const crownFrameY = roofTopY + lowerHeight + upperHeight + 0.55;
        const beamLen = Math.max(2.0, trimLen - 1.6);
        const beamInset = upperInset - 0.32;
        pushRoofBox(
          arch,
          makeWallInstance(wall, midAlong, beamLen, crownFrameY, 0.28, 0.20, beamInset, PALETTE.crownTrim),
          roofTopY
        );
        // Supporting corner/end vertical piers connecting upper coping to crown beam
        const pierH = 0.55;
        const pierY = roofTopY + lowerHeight + upperHeight + pierH * 0.5;
        const pierOffset = Math.max(0.8, beamLen * 0.5 - 0.25);
        for (const sign of [-1, 1]) {
          pushRoofBox(
            arch,
            makeWallInstance(wall, midAlong + sign * pierOffset, 0.28, pierY, pierH, 0.24, beamInset, PALETTE.crownAccent),
            roofTopY
          );
        }
      }
    }

    // Interior setback mechanical louver box, cooling tower & voxel rooftop garden
    if (intactRoof && spanX >= 7.5 && spanZ >= 7.5) {
      const center = bounds.getCenter(new THREE.Vector2());
      const cx = center.x;
      const cz = center.y;
      const safeMargin = 1.35;

      // Mechanical louver housing (setback penthouse)
      const mechW = THREE.MathUtils.clamp(spanX * 0.26, 2.2, 5.4);
      const mechD = THREE.MathUtils.clamp(spanZ * 0.22, 1.8, 4.2);
      const mechH = THREE.MathUtils.clamp(1.45 + hashFloat(seed, 11) * 0.65, 1.45, 2.15);
      const mechOffsetX = (hashFloat(seed, 12) - 0.5) * Math.min(2.4, spanX * 0.14);
      const mechOffsetZ = (hashFloat(seed, 13) - 0.5) * Math.min(2.4, spanZ * 0.14);
      const mx = cx + mechOffsetX;
      const mz = cz + mechOffsetZ;

      if (isRoofInteriorSafe(polygon, holes, walls, mx, mz, Math.hypot(mechW, mechD) * 0.5 + safeMargin)) {
        pushRoofBox(
          arch,
          { x: mx, y: roofTopY + mechH * 0.5, z: mz, sx: mechW, sy: mechH, sz: mechD, yaw: 0, color: PALETTE.mechBody },
          roofTopY
        );
        // Horizontal architectural louver bands wrapping the mechanical housing
        const louverCount = mechH >= 1.8 ? 3 : 2;
        for (let i = 0; i < louverCount; i++) {
          const ly = roofTopY + 0.35 + ((mechH - 0.65) * (i + 0.5)) / louverCount;
          pushRoofBox(
            arch,
            {
              x: mx,
              y: ly,
              z: mz,
              sx: mechW + 0.08,
              sy: 0.12,
              sz: mechD + 0.08,
              yaw: 0,
              color: PALETTE.mechLouver,
            },
            roofTopY
          );
        }
        // Paired cooling tower / condenser voxel block beside mechanical housing
        const ctW = 1.25;
        const ctD = 1.25;
        const ctH = Math.min(2.25, mechH + 0.25);
        const ctx = mx + mechW * 0.5 + ctW * 0.5 + 0.45;
        const ctz = mz;
        if (isRoofInteriorSafe(polygon, holes, walls, ctx, ctz, Math.hypot(ctW, ctD) * 0.5 + safeMargin)) {
          pushRoofBox(
            arch,
            { x: ctx, y: roofTopY + ctH * 0.5, z: ctz, sx: ctW, sy: ctH, sz: ctD, yaw: 0, color: PALETTE.coolingTower },
            roofTopY
          );
          pushRoofBox(
            arch,
            {
              x: ctx,
              y: roofTopY + ctH + 0.12,
              z: ctz,
              sx: ctW * 0.72,
              sy: 0.18,
              sz: ctD * 0.72,
              yaw: 0,
              color: PALETTE.mechLouver,
            },
            roofTopY
          );
        }
      }

      // Voxel rooftop garden foliage clusters (C1 terraced roof greenery)
      const gardenEligible = GARDEN_ELIGIBLE_FAMILIES.has(family) && (variant !== 2 || isTower);
      if (gardenEligible && spanX >= 9.0 && spanZ >= 9.0) {
        const foliagePalette = [
          PALETTE.foliageWarm,
          PALETTE.foliageBright,
          PALETTE.foliageFresh,
          PALETTE.foliageDeep,
        ];
        const clusterAnchors = [
          [cx - spanX * 0.24, cz + spanZ * 0.22],
          [cx + spanX * 0.22, cz - spanZ * 0.22],
          [cx - spanX * 0.22, cz - spanZ * 0.20],
        ];
        const clusterLimit = isTower ? 3 : 2;
        let placedClusters = 0;

        for (let c = 0; c < clusterAnchors.length && placedClusters < clusterLimit; c++) {
          const [gx, gz] = clusterAnchors[c];
          // Avoid overlapping the mechanical penthouse
          if (Math.hypot(gx - mx, gz - mz) < Math.max(mechW, mechD) * 0.65 + 1.5) continue;
          if (!isRoofInteriorSafe(polygon, holes, walls, gx, gz, 1.85)) continue;

          // Raised concrete/stone planter curb
          const curbW = 2.4 + hashFloat(seed, 30 + c) * 1.1;
          const curbD = 1.5 + hashFloat(seed, 40 + c) * 0.7;
          const curbH = 0.34;
          pushRoofBox(
            arch,
            { x: gx, y: roofTopY + curbH * 0.5, z: gz, sx: curbW, sy: curbH, sz: curbD, yaw: 0, color: PALETTE.planterCurb },
            roofTopY
          );

          // 3 staggered voxel shrub blocks inside the planter (warm lime / fresh / deep green)
          const shrubOffsets = [
            [-curbW * 0.26, -curbD * 0.14, 0.85, 0.62, 0.82],
            [0.05, 0.12, 0.96, 0.92, 0.88],
            [curbW * 0.27, -0.06, 0.78, 0.74, 0.76],
          ];
          for (let s = 0; s < shrubOffsets.length; s++) {
            const [ox, oz, sw, sh, sd] = shrubOffsets[s];
            const colorIdx = hashStep(seed, 60 + c * 7 + s) % foliagePalette.length;
            const extraH = hashFloat(seed, 90 + c * 7 + s) * 0.32;
            const totalShrubH = sh + extraH;
            pushRoofBox(
              foliage,
              {
                x: gx + ox,
                y: roofTopY + curbH + totalShrubH * 0.5,
                z: gz + oz,
                sx: sw,
                sy: totalShrubH,
                sz: sd,
                yaw: 0,
                color: foliagePalette[colorIdx],
              },
              roofTopY
            );
          }
          placedClusters++;
        }
      }
    }
  }

  // 2. Podium storefront & cantilevered glass/metal canopies (C2 eye-level transparency)
  const podiumEligible =
    PODIUM_ELIGIBLE_FAMILIES.has(family) &&
    minHeightMeters <= 0.05 &&
    heightMeters >= 5.5 &&
    !building.structure;

  if (podiumEligible) {
    const rawGroundFloorHeight =
      building?.layout?.baseTop ??
      building?.layout?.groundFloorHeight ??
      building?.groundFloorHeight;
    const groundFloorHeight = Number.isFinite(rawGroundFloorHeight)
      ? Math.min(rawGroundFloorHeight, 5.2)
      : 4.2;
    const canopyHalfHeight =
      Math.max(CANOPY_GLASS_THICKNESS, CANOPY_FASCIA_HEIGHT, CANOPY_BRACKET_HEIGHT) * 0.5;
    const minCanopyCenterY = baseElevation + MIN_CANOPY_CLEARANCE_METERS + canopyHalfHeight + 0.01;
    const maxCanopyCenterY =
      baseElevation + Math.min(groundFloorHeight - CANOPY_UPPER_SILL_MARGIN - canopyHalfHeight, 3.45);
    const hasCanopyClearance = minCanopyCenterY <= maxCanopyCenterY + 1e-9;
    const preferredCanopyCenterY = baseElevation + Math.min(groundFloorHeight - 0.35, 3.45);
    const canopyY = hasCanopyClearance
      ? THREE.MathUtils.clamp(preferredCanopyCenterY, minCanopyCenterY, maxCanopyCenterY)
      : null;
    const projection =
      CANOPY_PROJECTION_RANGE.min +
      hashFloat(seed, 101) * (CANOPY_PROJECTION_RANGE.max - CANOPY_PROJECTION_RANGE.min);
    const canopyDepth = Number(projection.toFixed(3));
    const warmTone = hashStep(seed, 105) % 2 === 0;

    // Limit to longest street-facing exterior walls (up to 4) for crisp silhouettes & tight budget
    const frontageWalls = exteriorWalls
      .filter((w) => w.length >= 4.8)
      .sort((a, b) => b.length - a.length)
      .slice(0, 4);

    for (let wi = 0; wi < frontageWalls.length; wi++) {
      const wall = frontageWalls[wi];
      const margin = 0.65;
      const usableLen = wall.length - margin * 2;
      if (usableLen < 3.2) continue;
      const midAlong = wall.length * 0.5;

      if (canopyY !== null) {
        // Cantilevered glass canopy glazing panel (projects outward 1.0~1.4 m)
        const canopyLen = Math.min(usableLen, 16.0);
        const canopyStandOff = NEON_TRIM_CLEARANCE.facadeStandOffMeters;
        canopyGlass.push(
          makeWallInstance(
            wall,
            midAlong,
            canopyLen - 0.16,
            canopyY,
            CANOPY_GLASS_THICKNESS,
            canopyDepth - 0.10,
            canopyStandOff + canopyDepth * 0.5,
            PALETTE.canopyGlassDay,
            { isCanopyGlass: true }
          )
        );
        podiumPieceCount++;

        // Structural dark-metal front fascia beam & side frames of canopy
        arch.push(
          makeWallInstance(
            wall,
            midAlong,
            canopyLen,
            canopyY,
            CANOPY_FASCIA_HEIGHT,
            0.10,
            canopyStandOff + canopyDepth - 0.05,
            PALETTE.canopyFrame
          )
        );
        podiumPieceCount++;

        // Two side structural tie brackets anchoring canopy to podium wall
        for (const sign of [-1, 1]) {
          arch.push(
            makeWallInstance(
              wall,
              midAlong + sign * (canopyLen * 0.5 - 0.06),
              0.10,
              canopyY,
              CANOPY_BRACKET_HEIGHT,
              canopyDepth,
              canopyStandOff + canopyDepth * 0.5,
              PALETTE.canopyBracket
            )
          );
          podiumPieceCount++;
        }

        // Entrance rain porch accent header over center bay (high clearance, never blocks doorway or hits 2F sill)
        const porchCenterY = canopyY + CANOPY_PORCH_OFFSET_Y;
        const porchTopY = porchCenterY + CANOPY_PORCH_HEIGHT * 0.5;
        const porchBottomY = porchCenterY - CANOPY_PORCH_HEIGHT * 0.5;
        if (
          wi === 0 &&
          usableLen >= 5.2 &&
          porchBottomY >= baseElevation + MIN_CANOPY_CLEARANCE_METERS &&
          porchTopY <= baseElevation + groundFloorHeight - 0.02
        ) {
          const porchW = Math.min(3.4, usableLen * 0.36);
          const porchProj = Math.min(CANOPY_PROJECTION_RANGE.max, canopyDepth + 0.14);
          arch.push(
            makeWallInstance(
              wall,
              midAlong,
              porchW,
              porchCenterY,
              CANOPY_PORCH_HEIGHT,
              0.14,
              canopyStandOff + porchProj - 0.07,
              PALETTE.canopyFrame
            )
          );
          podiumPieceCount++;
        }
      }

      // Translucent softly emissive storefront display bays (always preserve center doorway clearance)
      const bayTopLimit =
        canopyY !== null
          ? canopyY - canopyHalfHeight - 0.13
          : baseElevation + groundFloorHeight - 0.25;
      const bayBottomY = baseElevation + 0.52;
      const maxBayHeight = bayTopLimit - bayBottomY;
      if (maxBayHeight < 1.2) continue;
      const bayHeight = Math.min(2.35, Math.max(1.2, maxBayHeight));
      const bayCenterY = bayBottomY + bayHeight * 0.5;
      const windowOffset = NEON_TRIM_CLEARANCE.facadeStandOffMeters;

      const baySpans = [
        [margin, midAlong - DOORWAY_CLEARANCE_HALF_WIDTH],
        [midAlong + DOORWAY_CLEARANCE_HALF_WIDTH, wall.length - margin],
      ];

      for (const [from, to] of baySpans) {
        const spanW = to - from;
        if (spanW < 1.6) continue;
        const bayCount = Math.max(1, Math.min(3, Math.floor(spanW / 3.4)));
        const step = spanW / bayCount;
        for (let b = 0; b < bayCount; b++) {
          const bayCenter = from + (b + 0.5) * step;
          const glassW = Math.max(1.1, step - 0.28);
          storefrontGlow.push(
            makeWallInstance(
              wall,
              bayCenter,
              glassW,
              bayCenterY,
              bayHeight,
              0.05,
              windowOffset,
              warmTone ? PALETTE.storefrontWarmDay : PALETTE.storefrontCoolDay,
              { warmTone }
            )
          );
          // Crisp dark mullion top/bottom frame bars framing the display bay
          arch.push(
            makeWallInstance(
              wall,
              bayCenter,
              glassW + 0.12,
              bayBottomY - 0.05,
              0.10,
              0.09,
              windowOffset + 0.01,
              PALETTE.storefrontFrame
            )
          );
          podiumPieceCount += 2;
        }
      }
    }
  }

  if (!arch.length && !foliage.length && !canopyGlass.length && !storefrontGlow.length) {
    return null;
  }

  return {
    buildingId,
    family,
    bounds: bounds.clone().expandByScalar(CANOPY_PROJECTION_RANGE.max + 0.25),
    arch,
    foliage,
    canopyGlass,
    storefrontGlow,
    roofPieceCount,
    podiumPieceCount,
    maxRoofAdditionHeight,
  };
}

/**
 * Create a batched, LOD-aware rooftop crown & podium storefront refinement group.
 * Strictly visual-only (decorative, estimated, zero raycast, zero PointLight, <= 4 draw calls).
 */
export function createBuildingCrownPodiumBatch({
  buildings = [],
  facadeReliefEdges = [],
  qualityTier = 'high',
  originX = 0,
  originZ = 0,
  nightFactor = 0,
} = {}) {
  const normalizedQuality = VALID_QUALITY_TIERS.has(qualityTier) ? qualityTier : 'high';
  const root = new THREE.Group();
  root.name = 'building-crown-podium-batch';
  root.raycast = noRaycast;
  root.userData = {
    decorative: true,
    decorativeVisual: true,
    estimated: true,
    qualityTier: normalizedQuality,
    maxRoofAdditionHeight: 0,
    drawCallBudget: MAX_CHUNK_DRAW_CALLS,
  };

  // Index GEN-4 facadeReliefEdges by buildingId without mutating caller data
  const reliefById = new Map();
  if (Array.isArray(facadeReliefEdges)) {
    for (const entry of facadeReliefEdges) {
      if (entry && entry.buildingId != null) {
        reliefById.set(String(entry.buildingId), entry);
      }
    }
  }

  const plans = [];
  const seenIds = new Set();

  if (Array.isArray(buildings)) {
    for (let i = 0; i < buildings.length; i++) {
      const building = buildings[i];
      if (!building || typeof building !== 'object') continue;
      const id = resolveBuildingId(building, i);
      seenIds.add(id);
      const plan = planBuildingCrownAndPodium(building, reliefById.get(id) ?? null, i);
      if (plan) plans.push(plan);
    }
  }

  // Also honor any GEN-4 facadeReliefEdges entries whose building wasn't in `buildings`
  if (Array.isArray(facadeReliefEdges)) {
    for (let i = 0; i < facadeReliefEdges.length; i++) {
      const entry = facadeReliefEdges[i];
      if (!entry || entry.buildingId == null) continue;
      const id = String(entry.buildingId);
      if (seenIds.has(id)) continue;
      const plan = planBuildingCrownAndPodium(null, entry, buildings.length + i);
      if (plan) plans.push(plan);
    }
  }

  let maxRoofAdditionHeight = 0;
  let totalRoofPieces = 0;
  let totalPodiumPieces = 0;
  const chunkBounds = new THREE.Box2();

  for (const plan of plans) {
    if (plan.maxRoofAdditionHeight > maxRoofAdditionHeight) {
      maxRoofAdditionHeight = plan.maxRoofAdditionHeight;
    }
    totalRoofPieces += plan.roofPieceCount;
    totalPodiumPieces += plan.podiumPieceCount;
    chunkBounds.union(plan.bounds);
  }
  root.userData.maxRoofAdditionHeight = maxRoofAdditionHeight;

  const batchSpecs = [
    {
      key: 'arch',
      name: 'crown-podium-architecture',
      materialFactory: () =>
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          roughness: 0.78,
          metalness: 0.12,
        }),
      castShadow: true,
      receiveShadow: true,
    },
    {
      key: 'foliage',
      name: 'crown-roof-garden-foliage',
      materialFactory: () =>
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          roughness: 0.88,
          metalness: 0.0,
        }),
      castShadow: true,
      receiveShadow: true,
    },
    {
      key: 'canopyGlass',
      name: 'podium-glass-canopy',
      materialFactory: () =>
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          roughness: 0.18,
          metalness: 0.15,
          transparent: true,
          opacity: 0.52,
          depthWrite: false,
        }),
      castShadow: false,
      receiveShadow: true,
    },
    {
      key: 'storefrontGlow',
      name: 'podium-storefront-window',
      materialFactory: () =>
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          roughness: 0.22,
          metalness: 0.08,
          transparent: true,
          opacity: 0.80,
          emissive: new THREE.Color(0xfff0d8),
          emissiveIntensity: 0.05,
        }),
      castShadow: false,
      receiveShadow: false,
    },
  ];

  const batches = [];
  let currentNightFactor = THREE.MathUtils.clamp(Number.isFinite(nightFactor) ? nightFactor : 0, 0, 1);

  if (normalizedQuality !== 'low') {
    for (const spec of batchSpecs) {
      const capacity = plans.reduce((sum, plan) => sum + plan[spec.key].length, 0);
      if (capacity === 0) continue;
      const geometry = new THREE.BoxGeometry(1, 1, 1);
      geometry.clearGroups();
      const material = spec.materialFactory();
      const mesh = new THREE.InstancedMesh(geometry, material, capacity);
      mesh.name = spec.name;
      mesh.raycast = noRaycast;
      mesh.castShadow = spec.castShadow;
      mesh.receiveShadow = spec.receiveShadow;
      mesh.frustumCulled = true;
      mesh.userData = {
        decorative: true,
        decorativeVisual: true,
        estimated: true,
        crownPodiumBatch: spec.key,
      };
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.setColorAt(0, new THREE.Color(0xffffff));
      mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0;
      mesh.visible = false;
      root.add(mesh);
      batches.push({ key: spec.key, mesh, capacity });
    }
  }

  const scratchPos = new THREE.Vector3();
  const scratchQuat = new THREE.Quaternion();
  const scratchScale = new THREE.Vector3();
  const scratchMat = new THREE.Matrix4();
  const scratchUp = new THREE.Vector3(0, 1, 0);
  const scratchColor = new THREE.Color();
  const scratchWarmDay = new THREE.Color(PALETTE.storefrontWarmDay);
  const scratchWarmNight = new THREE.Color(PALETTE.storefrontWarmNight);
  const scratchCoolDay = new THREE.Color(PALETTE.storefrontCoolDay);
  const scratchCoolNight = new THREE.Color(PALETTE.storefrontCoolNight);
  const scratchCanopyDay = new THREE.Color(PALETTE.canopyGlassDay);
  const scratchCanopyNight = new THREE.Color(PALETTE.canopyGlassNight);
  const scratchCam = new THREE.Vector2();

  let activeSelection = [];
  let disposed = false;

  function populateSelection(selection) {
    activeSelection = selection;
    for (const batch of batches) {
      const { key, mesh } = batch;
      let idx = 0;
      for (const plan of selection) {
        for (const item of plan[key]) {
          scratchPos.set(item.x - originX, item.y, item.z - originZ);
          scratchQuat.setFromAxisAngle(scratchUp, item.yaw);
          scratchScale.set(item.sx, item.sy, item.sz);
          scratchMat.compose(scratchPos, scratchQuat, scratchScale);
          mesh.setMatrixAt(idx, scratchMat);

          if (key === 'storefrontGlow') {
            const dayCol = item.warmTone ? scratchWarmDay : scratchCoolDay;
            const nightCol = item.warmTone ? scratchWarmNight : scratchCoolNight;
            scratchColor.copy(dayCol).lerp(nightCol, currentNightFactor);
          } else if (key === 'canopyGlass') {
            scratchColor.copy(scratchCanopyDay).lerp(scratchCanopyNight, currentNightFactor);
          } else {
            scratchColor.setHex(item.color);
          }
          mesh.setColorAt(idx, scratchColor);
          idx++;
        }
      }
      mesh.count = idx;
      mesh.visible = idx > 0;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      if (idx > 0) mesh.computeBoundingSphere();
    }
  }

  function applyNightMaterialState() {
    for (const batch of batches) {
      if (batch.key === 'storefrontGlow') {
        batch.mesh.material.emissiveIntensity = 0.05 + currentNightFactor * 0.38;
        batch.mesh.material.opacity = 0.72 + currentNightFactor * 0.18;
      }
    }
  }

  function setNightFactor(factor) {
    if (disposed) return false;
    const clamped = THREE.MathUtils.clamp(Number.isFinite(factor) ? factor : 0, 0, 1);
    if (Math.abs(clamped - currentNightFactor) < 1e-4) return false;
    currentNightFactor = clamped;
    applyNightMaterialState();
    populateSelection(activeSelection);
    return true;
  }

  function updateLod(cameraX, cameraZ, tier = normalizedQuality) {
    if (disposed) return false;
    const radius = CROWN_PODIUM_LOD_RADIUS[tier] ?? 0;
    scratchCam.set(cameraX, cameraZ);
    const nextSelection =
      radius > 0 && !chunkBounds.isEmpty() && chunkBounds.distanceToPoint(scratchCam) <= radius
        ? plans.filter((plan) => plan.bounds.distanceToPoint(scratchCam) <= radius)
        : [];
    if (
      nextSelection.length === activeSelection.length &&
      nextSelection.every((plan, idx) => plan === activeSelection[idx])
    ) {
      return false;
    }
    populateSelection(nextSelection);
    return true;
  }

  // Initial population for non-low quality tiers so the batch is immediately ready to render
  applyNightMaterialState();
  if (normalizedQuality !== 'low' && plans.length > 0) {
    populateSelection(plans);
  }

  function getStats() {
    const byBatch = {};
    let totalInstances = 0;
    let activeInstances = 0;
    let activeDrawCalls = 0;
    for (const batch of batches) {
      byBatch[batch.key] = {
        capacity: batch.capacity,
        active: batch.mesh.count,
        visible: batch.mesh.visible,
      };
      totalInstances += batch.capacity;
      activeInstances += batch.mesh.count;
      if (batch.mesh.visible && batch.mesh.count > 0) activeDrawCalls++;
    }
    return {
      drawCalls: batches.length,
      activeDrawCalls,
      totalInstances,
      activeInstances,
      roofPieceCount: totalRoofPieces,
      podiumPieceCount: totalPodiumPieces,
      maxRoofAdditionHeight,
      buildingCount: plans.length,
      nightFactor: currentNightFactor,
      byBatch,
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const batch of batches) {
      root.remove(batch.mesh);
      batch.mesh.geometry.dispose();
      batch.mesh.material.dispose();
      batch.mesh.dispose();
    }
    batches.length = 0;
    plans.length = 0;
    activeSelection = [];
  }

  return {
    root,
    updateLod,
    sync: updateLod,
    setNightFactor,
    getStats,
    dispose,
  };
}
