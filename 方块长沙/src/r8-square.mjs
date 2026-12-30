import * as THREE from 'three';
import { createPlanarIndex } from './planar-index.mjs';
import { WUYI_DISTRICT_CHUNKS, WUYI_SAMPLE_BOUNDS, inWuyi, wuyiStart } from './wuyi-bounds.mjs';

const DECORATION_USER_DATA = Object.freeze({
  decorativeVisual: true,
  estimated: true,
  r8SquareDetail: true,
});

// Pure art-direction foreground dressing for Wuyi Square.
// Zero PointLight, zero collision/walk/survey writeback, open sightlines & 3m scan path preserved.
const DEFAULT_CULL_SHOW_DIST = 165;
const DEFAULT_CULL_HIDE_DIST = 180;
const SPAWN_CLEAR_RADIUS_M = 4.2;
const BUILDING_MARGIN_M = 2.4;
const ROAD_MARGIN_M = 2.8;
const FURNITURE_MARGIN_M = 2.0;

function hash2D(x, z, salt = 0) {
  let h = (Math.imul(Math.round(x * 10), 374761393) ^ Math.imul(Math.round(z * 10), 668265263) ^ Math.imul(salt, 1442695041)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function pointInRing(x, z, ring) {
  if (!Array.isArray(ring) || ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], zi = ring[i][1];
    const xj = ring[j][0], zj = ring[j][1];
    if (((zi > z) !== (zj > z)) && (x < ((xj - xi) * (z - zi)) / ((zj - zi) || 1e-9) + xi)) {
      inside = !inside;
    }
  }
  return inside;
}

function pointInArea(x, z, area) {
  if (!pointInRing(x, z, area?.polygon)) return false;
  if (Array.isArray(area.holes) && area.holes.some((hole) => pointInRing(x, z, hole))) return false;
  return true;
}

function distToSegmentSq(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-9) return (px - ax) ** 2 + (pz - az) ** 2;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq));
  const cx = ax + dx * t;
  const cz = az + dz * t;
  return (px - cx) ** 2 + (pz - cz) ** 2;
}

function isGreenLanduse(area) {
  const kind = String(area?.kind ?? area?.sourceTags?.landuse ?? area?.sourceTags?.leisure ?? '').toLowerCase();
  return /^(grass|park|meadow|garden|recreation_ground|village_green|lawn|scrub|wood|forest)$/.test(kind);
}

function ringBounds(ring) {
  if (!Array.isArray(ring) || ring.length < 3) return null;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    if (!p) return null;
    const px = p[0], pz = p[1];
    if (!Number.isFinite(px) || !Number.isFinite(pz)) return null;
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (pz < minZ) minZ = pz;
    if (pz > maxZ) maxZ = pz;
  }
  return { minX, maxX, minZ, maxZ };
}

function overlapsBounds(a, b) {
  return a.maxX >= b.minX && a.minX <= b.maxX && a.maxZ >= b.minZ && a.minZ <= b.maxZ;
}

function buildContextIndex(context, queryBounds) {
  const waterItems = [];
  const waterFallback = [];
  if (Array.isArray(context.water)) {
    for (const w of context.water) {
      const bounds = ringBounds(w?.polygon);
      if (bounds) {
        if (!queryBounds || overlapsBounds(bounds, queryBounds)) {
          waterItems.push({ area: w, bounds });
        }
      } else if (Array.isArray(w?.polygon) && w.polygon.length >= 3) {
        waterFallback.push(w);
      }
    }
  }

  const buildingItems = [];
  const buildingFallback = [];
  if (Array.isArray(context.buildings)) {
    for (const b of context.buildings) {
      const bounds = ringBounds(b?.polygon);
      if (bounds) {
        if (!queryBounds || overlapsBounds(bounds, queryBounds)) {
          buildingItems.push({ area: b, poly: b.polygon, bounds });
        }
      } else if (Array.isArray(b?.polygon) && b.polygon.length >= 3) {
        buildingFallback.push(b);
      }
    }
  }

  const roadSegments = [];
  if (Array.isArray(context.roads)) {
    for (const road of context.roads) {
      const pts = road?.points;
      if (!Array.isArray(pts) || pts.length < 2) continue;
      const baseHalfW = (Number.isFinite(road.width) ? road.width : 5) * 0.5;
      const pad = Math.abs(baseHalfW);
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1];
        const b = pts[i];
        const ax = Array.isArray(a) ? a[0] : a?.x;
        const az = Array.isArray(a) ? a[2] : a?.z;
        const bx = Array.isArray(b) ? b[0] : b?.x;
        const bz = Array.isArray(b) ? b[2] : b?.z;
        if (!Number.isFinite(ax) || !Number.isFinite(bx) || !Number.isFinite(az) || !Number.isFinite(bz)) continue;
        const minX = (ax < bx ? ax : bx) - pad;
        const maxX = (ax > bx ? ax : bx) + pad;
        const minZ = (az < bz ? az : bz) - pad;
        const maxZ = (az > bz ? az : bz) + pad;
        if (queryBounds && (maxX < queryBounds.minX || minX > queryBounds.maxX || maxZ < queryBounds.minZ || minZ > queryBounds.maxZ)) {
          continue;
        }
        roadSegments.push({ ax, az, bx, bz, baseHalfW, minX, maxX, minZ, maxZ });
      }
    }
  }

  const furnitureItems = [];
  if (Array.isArray(context.furniture)) {
    for (const f of context.furniture) {
      if (!Number.isFinite(f?.x) || !Number.isFinite(f?.z)) continue;
      const baseR = Math.max(f.halfAlong ?? 0.6, f.halfAcross ?? 0.6);
      if (!Number.isFinite(baseR)) continue;
      const pad = Math.abs(baseR);
      const minX = f.x - pad;
      const maxX = f.x + pad;
      const minZ = f.z - pad;
      const maxZ = f.z + pad;
      if (queryBounds && (maxX < queryBounds.minX || minX > queryBounds.maxX || maxZ < queryBounds.minZ || minZ > queryBounds.maxZ)) {
        continue;
      }
      furnitureItems.push({ x: f.x, z: f.z, baseR, minX, maxX, minZ, maxZ });
    }
  }

  return {
    water: waterItems.length ? createPlanarIndex(waterItems, (item) => item.bounds, { cellSize: 32 }) : null,
    waterFallback,
    buildings: buildingItems.length ? createPlanarIndex(buildingItems, (item) => item.bounds, { cellSize: 16 }) : null,
    buildingFallback,
    roadSegments: roadSegments.length ? createPlanarIndex(roadSegments, (seg) => seg, { cellSize: 16 }) : null,
    furniture: furnitureItems.length ? createPlanarIndex(furnitureItems, (item) => item, { cellSize: 16 }) : null,
  };
}

function isNearRoad(x, z, roads, margin, roadSegmentIndex = null) {
  if (roadSegmentIndex) {
    const pad = Math.abs(margin);
    const nearby = roadSegmentIndex.query(x - pad, z - pad, x + pad, z + pad);
    for (let i = 0; i < nearby.length; i++) {
      const seg = nearby[i];
      const halfW = seg.baseHalfW + margin;
      if (distToSegmentSq(x, z, seg.ax, seg.az, seg.bx, seg.bz) < halfW * halfW) return true;
    }
    return false;
  }
  if (!Array.isArray(roads)) return false;
  for (const road of roads) {
    const pts = road?.points;
    if (!Array.isArray(pts) || pts.length < 2) continue;
    const halfW = (Number.isFinite(road.width) ? road.width : 5) * 0.5 + margin;
    const halfWSq = halfW * halfW;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const ax = Array.isArray(a) ? a[0] : a.x;
      const az = Array.isArray(a) ? a[2] : a.z;
      const bx = Array.isArray(b) ? b[0] : b.x;
      const bz = Array.isArray(b) ? b[2] : b.z;
      if (!Number.isFinite(ax) || !Number.isFinite(bx)) continue;
      if (distToSegmentSq(x, z, ax, az, bx, bz) < halfWSq) return true;
    }
  }
  return false;
}

function isBlockedByContext(x, z, context, marginScale = 1) {
  // Preserve open sightline & 3m pickup/scan clearance around Wuyi spawn.
  if (Math.hypot(x - wuyiStart.x, z - wuyiStart.z) < SPAWN_CLEAR_RADIUS_M) return true;
  if (context.openings?.at?.(x, z)) return true;

  const idx = context.index;
  if (idx) {
    if (idx.water) {
      const nearbyWater = idx.water.query(x, z, x, z);
      for (let i = 0; i < nearbyWater.length; i++) {
        if (pointInArea(x, z, nearbyWater[i].area)) return true;
      }
    }
    for (let i = 0; i < idx.waterFallback.length; i++) {
      if (pointInArea(x, z, idx.waterFallback[i])) return true;
    }

    const bMargin = BUILDING_MARGIN_M * marginScale;
    const bPad = Math.abs(bMargin);
    const bMarginSq = bMargin * bMargin;
    if (idx.buildings) {
      const nearbyBuildings = idx.buildings.query(x - bPad, z - bPad, x + bPad, z + bPad);
      for (let k = 0; k < nearbyBuildings.length; k++) {
        const rec = nearbyBuildings[k];
        const bnd = rec.bounds;
        if (x >= bnd.minX && x <= bnd.maxX && z >= bnd.minZ && z <= bnd.maxZ && pointInArea(x, z, rec.area)) {
          return true;
        }
        const poly = rec.poly;
        for (let i = 0; i < poly.length; i++) {
          const a = poly[i];
          const c = poly[(i + 1) % poly.length];
          const ax = a[0], az = a[1], cx = c[0], cz = c[1];
          if (x < (ax < cx ? ax : cx) - bPad || x > (ax > cx ? ax : cx) + bPad ||
              z < (az < cz ? az : cz) - bPad || z > (az > cz ? az : cz) + bPad) {
            continue;
          }
          if (distToSegmentSq(x, z, ax, az, cx, cz) < bMarginSq) return true;
        }
      }
    }
    for (let k = 0; k < idx.buildingFallback.length; k++) {
      const b = idx.buildingFallback[k];
      if (pointInArea(x, z, b)) return true;
      const poly = b?.polygon;
      if (Array.isArray(poly) && poly.length >= 3) {
        for (let i = 0; i < poly.length; i++) {
          const a = poly[i];
          const c = poly[(i + 1) % poly.length];
          if (distToSegmentSq(x, z, a[0], a[1], c[0], c[1]) < bMarginSq) return true;
        }
      }
    }

    if (idx.roadSegments && isNearRoad(x, z, null, ROAD_MARGIN_M * marginScale, idx.roadSegments)) return true;

    if (idx.furniture) {
      const fMargin = FURNITURE_MARGIN_M * marginScale;
      const fPad = Math.abs(fMargin);
      const nearbyFurniture = idx.furniture.query(x - fPad, z - fPad, x + fPad, z + fPad);
      for (let i = 0; i < nearbyFurniture.length; i++) {
        const f = nearbyFurniture[i];
        const r = f.baseR + fMargin;
        if ((x - f.x) ** 2 + (z - f.z) ** 2 < r * r) return true;
      }
    }
  } else {
    if (Array.isArray(context.water) && context.water.some((w) => pointInArea(x, z, w))) return true;
    if (Array.isArray(context.buildings)) {
      for (const b of context.buildings) {
        if (pointInArea(x, z, b)) return true;
        const poly = b?.polygon;
        if (Array.isArray(poly) && poly.length >= 3) {
          const mSq = (BUILDING_MARGIN_M * marginScale) ** 2;
          for (let i = 0; i < poly.length; i++) {
            const a = poly[i];
            const c = poly[(i + 1) % poly.length];
            if (distToSegmentSq(x, z, a[0], a[1], c[0], c[1]) < mSq) return true;
          }
        }
      }
    }
    if (isNearRoad(x, z, context.roads, ROAD_MARGIN_M * marginScale)) return true;
    if (Array.isArray(context.furniture)) {
      const fMargin = FURNITURE_MARGIN_M * marginScale;
      for (const f of context.furniture) {
        if (!Number.isFinite(f?.x) || !Number.isFinite(f?.z)) continue;
        const r = Math.max(f.halfAlong ?? 0.6, f.halfAcross ?? 0.6) + fMargin;
        if ((x - f.x) ** 2 + (z - f.z) ** 2 < r * r) return true;
      }
    }
  }

  if (Array.isArray(context.reservedPoints)) {
    for (const pt of context.reservedPoints) {
      if (!Number.isFinite(pt?.x) || !Number.isFinite(pt?.z)) continue;
      const r = Number.isFinite(pt.radius) ? pt.radius : 3.2;
      if ((x - pt.x) ** 2 + (z - pt.z) ** 2 < r * r) return true;
    }
  }
  return false;
}

export function isWuyiSquareChunk(entry) {
  if (!entry) return false;
  if (WUYI_DISTRICT_CHUNKS.has(entry.key)) return true;
  const size = entry.terrain?.size ?? 1024;
  const ox = entry.originX ?? 0;
  const oz = entry.originZ ?? 0;
  return ox <= WUYI_SAMPLE_BOUNDS.maxX
    && ox + size >= WUYI_SAMPLE_BOUNDS.minX
    && oz <= WUYI_SAMPLE_BOUNDS.maxZ
    && oz + size >= WUYI_SAMPLE_BOUNDS.minZ;
}

/**
 * Pure deterministic planner for Wuyi Square foreground details.
 * Produces grass tufts, shrubs, tree planters/flowerbeds, walkway-facing benches,
 * and subtle plaza stone borders / micro-tinted paving slabs.
 */
export function planSquareForegroundDetails(entry, data = {}, options = {}) {
  if (!isWuyiSquareChunk(entry)) {
    return { tufts: [], shrubs: [], planters: [], benches: [], pavingAccents: [] };
  }

  const size = entry.terrain?.size ?? 1024;
  const ox = entry.originX ?? 0;
  const oz = entry.originZ ?? 0;
  const sampleY = typeof options.sampleY === 'function' ? options.sampleY : () => 62.5;
  const quality = options.quality ?? 'medium';
  const densityScale = quality === 'low' ? 0.55 : quality === 'high' || quality === 'ultra' ? 1.15 : 1.0;

  const context = {
    buildings: data.buildings ?? entry.buildings ?? [],
    roads: data.roads ?? entry.roads ?? [],
    water: data.water ?? entry.water ?? [],
    furniture: entry.furniture ?? [],
    openings: entry.groundOpenings ?? null,
    reservedPoints: options.reservedPoints ?? [],
    index: null,
  };
  const maxMarginPad = Math.max(BUILDING_MARGIN_M, ROAD_MARGIN_M, FURNITURE_MARGIN_M) + 1;
  const queryBounds = {
    minX: Math.max(ox, WUYI_SAMPLE_BOUNDS.minX) - maxMarginPad,
    maxX: Math.min(ox + size, WUYI_SAMPLE_BOUNDS.maxX) + maxMarginPad,
    minZ: Math.max(oz, WUYI_SAMPLE_BOUNDS.minZ) - maxMarginPad,
    maxZ: Math.min(oz + size, WUYI_SAMPLE_BOUNDS.maxZ) + maxMarginPad,
  };
  context.index = buildContextIndex(context, queryBounds);

  const tufts = [];
  const shrubs = [];
  const planters = [];
  const benches = [];
  const pavingAccents = [];

  const maxTufts = Math.round(140 * densityScale);
  const maxShrubs = Math.round(48 * densityScale);
  const maxPlanters = Math.round(22 * densityScale);
  const maxBenches = Math.round(16 * densityScale);
  const maxPaving = Math.round(90 * densityScale);

  const inChunk = (x, z) => x >= ox + 1 && x <= ox + size - 1 && z >= oz + 1 && z <= oz + size - 1 && inWuyi(x, z);

  // 1. Walk existing green landuse edges for multi-tone grass tufts, shrubs, planters & benches.
  const greenAreas = (data.landuse ?? []).filter((area) => isGreenLanduse(area) && area.polygon?.length >= 3);
  const greenAreaItems = [];
  const greenAreaFallback = [];
  for (const area of greenAreas) {
    const bounds = ringBounds(area.polygon);
    if (bounds) {
      if (overlapsBounds(bounds, queryBounds)) greenAreaItems.push({ area, bounds });
    } else {
      greenAreaFallback.push(area);
    }
  }
  const greenAreaIndex = greenAreaItems.length
    ? createPlanarIndex(greenAreaItems, (item) => item.bounds, { cellSize: 32 })
    : null;
  for (const area of greenAreas) {
    const poly = area.polygon;
    const areaBounds = ringBounds(poly);
    if (areaBounds && !overlapsBounds(areaBounds, queryBounds)) continue;
    // Compute polygon centroid for inward edge normal.
    let cx = 0, cz = 0;
    for (const p of poly) { cx += p[0]; cz += p[1]; }
    cx /= poly.length;
    cz /= poly.length;

    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const segLen = Math.hypot(dx, dz);
      if (segLen < 2.2) continue;

      const tx = dx / segLen;
      const tz = dz / segLen;
      // Candidate inward normal (toward green polygon interior).
      let nx = -tz;
      let nz = tx;
      const midX = (a[0] + b[0]) * 0.5;
      const midZ = (a[1] + b[1]) * 0.5;
      if (!pointInArea(midX + nx * 0.6, midZ + nz * 0.6, area)) {
        nx = -nx;
        nz = -nz;
      }
      // Outward normal faces the walkway/plaza.
      const outX = -nx;
      const outZ = -nz;
      const walkwayYaw = Math.atan2(outX, outZ);

      const step = Math.max(2.6, 3.4 / densityScale);
      for (let d = 1.4; d < segLen - 1.4; d += step) {
        const edgeX = a[0] + tx * d;
        const edgeZ = a[1] + tz * d;
        if (!inChunk(edgeX, edgeZ)) continue;

        const r1 = hash2D(edgeX, edgeZ, 11);
        const r2 = hash2D(edgeX, edgeZ, 29);
        const r3 = hash2D(edgeX, edgeZ, 47);

        // Grass tufts slightly inset inside the green margin.
        if (tufts.length < maxTufts) {
          const inset = 0.7 + r1 * 2.2;
          const gx = edgeX + nx * inset + (r2 - 0.5) * 0.6;
          const gz = edgeZ + nz * inset + (r3 - 0.5) * 0.6;
          if (inChunk(gx, gz) && pointInArea(gx, gz, area) && !isBlockedByContext(gx, gz, context, 0.7)) {
            const y = sampleY(gx, gz);
            if (Number.isFinite(y)) {
              tufts.push({
                x: gx, y, z: gz,
                yaw: r2 * Math.PI * 2,
                scale: 0.72 + r3 * 0.58,
                shadeIndex: Math.floor(r1 * 4) % 4,
              });
            }
          }
        }

        // Low ornamental shrub clusters along green borders.
        if (shrubs.length < maxShrubs && r1 > 0.58) {
          const inset = 0.95 + r2 * 1.1;
          const sx = edgeX + nx * inset;
          const sz = edgeZ + nz * inset;
          if (inChunk(sx, sz) && pointInArea(sx, sz, area) && !isBlockedByContext(sx, sz, context, 0.85)) {
            const y = sampleY(sx, sz);
            if (Number.isFinite(y)) {
              shrubs.push({
                x: sx, y, z: sz,
                yaw: walkwayYaw + (r3 - 0.5) * 0.4,
                scale: 0.78 + r2 * 0.44,
                shadeIndex: Math.floor(r3 * 3) % 3,
              });
            }
          }
        }

        // Stone tree planters / seasonal flowerbeds spaced along longer edges.
        if (planters.length < maxPlanters && segLen >= 10 && r2 > 0.84) {
          const px = edgeX + nx * 1.35;
          const pz = edgeZ + nz * 1.35;
          const tooClose = planters.some((p) => (p.x - px) ** 2 + (p.z - pz) ** 2 < 64);
          if (!tooClose && inChunk(px, pz) && !isBlockedByContext(px, pz, context, 1.0)) {
            const y = sampleY(px, pz);
            if (Number.isFinite(y)) {
              planters.push({
                x: px, y, z: pz,
                yaw: walkwayYaw,
                flowerTone: Math.floor(r3 * 3) % 3,
              });
            }
          }
        }

        // Walkway-facing benches tucked neatly along green edges.
        if (benches.length < maxBenches && segLen >= 12 && r3 > 0.86) {
          const bx = edgeX + outX * 0.85;
          const bz = edgeZ + outZ * 0.85;
          const tooClose = benches.some((bn) => (bn.x - bx) ** 2 + (bn.z - bz) ** 2 < 100)
            || planters.some((p) => (p.x - bx) ** 2 + (p.z - bz) ** 2 < 12);
          if (!tooClose && inChunk(bx, bz) && !isBlockedByContext(bx, bz, context, 1.0)) {
            const y = sampleY(bx, bz);
            if (Number.isFinite(y)) {
              benches.push({
                x: bx, y, z: bz,
                yaw: walkwayYaw,
              });
            }
          }
        }
      }
    }
  }

  // 2. Foreground framing ring around Wuyi spawn (outside 4.2m clear zone, within 32m):
  // Adds subtle plaza paving joints / stone edging and low grass tufts where the spawn
  // looks out across the park lawn so the opening view immediately reads with depth.
  if (inChunk(wuyiStart.x, wuyiStart.z)) {
    const forwardX = Math.sin(wuyiStart.yaw);
    const forwardZ = Math.cos(wuyiStart.yaw);
    const rightX = Math.cos(wuyiStart.yaw);
    const rightZ = -Math.sin(wuyiStart.yaw);

    // Subtle stone paving slabs & border seams along hardscape promenade near spawn.
    for (let ring = 0; ring < 5 && pavingAccents.length < maxPaving; ring++) {
      const dist = 6.5 + ring * 5.2;
      for (let lat = -3; lat <= 3 && pavingAccents.length < maxPaving; lat++) {
        const px = wuyiStart.x + forwardX * dist + rightX * (lat * 4.4);
        const pz = wuyiStart.z + forwardZ * dist + rightZ * (lat * 4.4);
        if (!inChunk(px, pz) || isBlockedByContext(px, pz, context, 0.75)) continue;
        const onGreen = (greenAreaIndex ? greenAreaIndex.query(px, pz, px, pz).some((item) => pointInArea(px, pz, item.area)) : false)
          || greenAreaFallback.some((a) => pointInArea(px, pz, a));
        const y = sampleY(px, pz);
        if (!Number.isFinite(y)) continue;
        const r = hash2D(px, pz, 73);
        if (onGreen) {
          if (tufts.length < maxTufts && Math.abs(lat) >= 1) {
            tufts.push({
              x: px + (r - 0.5) * 1.4,
              y,
              z: pz + (hash2D(px, pz, 89) - 0.5) * 1.4,
              yaw: r * Math.PI * 2,
              scale: 0.75 + r * 0.5,
              shadeIndex: Math.floor(r * 4) % 4,
            });
          }
        } else {
          pavingAccents.push({
            x: px, y, z: pz,
            yaw: wuyiStart.yaw,
            width: 2.8 + (r * 0.6),
            depth: 2.8 + (hash2D(px, pz, 97) * 0.6),
            toneIndex: Math.floor(r * 3) % 3,
          });
        }
      }
    }
  }

  // 3. Hardscape public areas: subtle micro-tinted paving panels & border joints.
  for (const area of entry.publicAreas ?? []) {
    const poly = area?.polygon;
    if (!Array.isArray(poly) || poly.length < 3) continue;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of poly) {
      if (p[0] < minX) minX = p[0];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] < minZ) minZ = p[1];
      if (p[1] > maxZ) maxZ = p[1];
    }
    const clampedMinX = Math.max(ox + 2, WUYI_SAMPLE_BOUNDS.minX, minX);
    const clampedMaxX = Math.min(ox + size - 2, WUYI_SAMPLE_BOUNDS.maxX, maxX);
    const clampedMinZ = Math.max(oz + 2, WUYI_SAMPLE_BOUNDS.minZ, minZ);
    const clampedMaxZ = Math.min(oz + size - 2, WUYI_SAMPLE_BOUNDS.maxZ, maxZ);
    for (let z = clampedMinZ + 4; z < clampedMaxZ && pavingAccents.length < maxPaving; z += 9.5) {
      for (let x = clampedMinX + 4; x < clampedMaxX && pavingAccents.length < maxPaving; x += 9.5) {
        if (!pointInArea(x, z, area) || isBlockedByContext(x, z, context, 0.75)) continue;
        const r = hash2D(x, z, 131);
        if (r < 0.35) continue;
        const y = sampleY(x, z);
        if (!Number.isFinite(y)) continue;
        pavingAccents.push({
          x, y, z,
          yaw: 0,
          width: 3.4,
          depth: 3.4,
          toneIndex: Math.floor(r * 3) % 3,
        });
      }
    }
  }

  return { tufts, shrubs, planters, benches, pavingAccents };
}

function createCrossedTuftGeometry() {
  const positions = [];
  const normals = [];
  const blades = [
    [0, 0.28, 0.24, 0],
    [0, 0.24, 0.22, Math.PI / 3],
    [0, 0.26, 0.20, (2 * Math.PI) / 3],
  ];
  for (const [ox, h, w, rot] of blades) {
    const c = Math.cos(rot), s = Math.sin(rot);
    const hw = w * 0.5;
    const x0 = ox - hw * c, z0 = -hw * s;
    const x1 = ox + hw * c, z1 = hw * s;
    // Tapered blade quad (2 triangles)
    const tx0 = ox - hw * 0.25 * c, tz0 = -hw * 0.25 * s;
    const tx1 = ox + hw * 0.25 * c, tz1 = hw * 0.25 * s;
    positions.push(
      x0, 0, z0, x1, 0, z1, tx1, h, tz1,
      x0, 0, z0, tx1, h, tz1, tx0, h, tz0,
    );
    for (let i = 0; i < 6; i++) normals.push(0, 1, 0);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return geo;
}

export function createSquareForegroundKit({ quality = 'medium' } = {}) {
  let activeQuality = quality;
  let disposed = false;
  const mountedChunks = new Map();

  // Shared geometries (disposed only when the kit itself is disposed).
  const sharedGeometries = {
    tuft: createCrossedTuftGeometry(),
    shrub: new THREE.DodecahedronGeometry(0.42, 0),
    planterRim: new THREE.BoxGeometry(1.56, 0.26, 1.56),
    planterSoil: new THREE.BoxGeometry(1.32, 0.22, 1.32),
    planterBloom: new THREE.DodecahedronGeometry(0.24, 0),
    benchSeat: new THREE.BoxGeometry(1.62, 0.08, 0.48),
    benchBack: new THREE.BoxGeometry(1.62, 0.34, 0.07),
    benchLeg: new THREE.BoxGeometry(0.08, 0.42, 0.42),
    contactStrip: new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    pavingSlab: new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
  };

  // Shared materials (zero PointLight, Lambert/Basic for crisp low-overhead rendering).
  const sharedMaterials = {
    tuft: new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide }),
    shrub: new THREE.MeshLambertMaterial({ color: 0xffffff }),
    stone: new THREE.MeshLambertMaterial({ color: 0xb7b2a6 }),
    soil: new THREE.MeshLambertMaterial({ color: 0x5c4a3a }),
    bloom: new THREE.MeshLambertMaterial({ color: 0xffffff }),
    wood: new THREE.MeshLambertMaterial({ color: 0x8f623d }),
    metal: new THREE.MeshLambertMaterial({ color: 0x3b4248 }),
    contact: new THREE.MeshBasicMaterial({
      color: 0x161b18,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
    }),
    paving: new THREE.MeshLambertMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  };

  const TUFT_COLORS = [0x6e9453, 0x7da35b, 0x5d8247, 0x89a861];
  const SHRUB_COLORS = [0x4c7340, 0x5a8248, 0x416638];
  const BLOOM_COLORS = [0xe8b956, 0xe4887c, 0xf2e6cf];
  const PAVING_COLORS = [0xd4cfc4, 0xc7c2b7, 0xcfd3d1];

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  function makeInstanced(name, geometry, material, count, castShadow = false) {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.name = name;
    mesh.userData = { ...DECORATION_USER_DATA, sharedGeometry: true, sharedMaterial: true };
    mesh.raycast = () => {};
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    mesh.frustumCulled = true;
    return mesh;
  }

  function mountChunk(entry, data, sampleTerrain) {
    if (disposed || !entry || entry.welcomeLite || !isWuyiSquareChunk(entry)) return null;
    if (mountedChunks.has(entry.key)) releaseEntry(entry);

    const sampleY = (x, z) => (typeof sampleTerrain === 'function' ? sampleTerrain(entry, x, z) : null);
    const plan = planSquareForegroundDetails(entry, data, { sampleY, quality: activeQuality });
    const totalCount = plan.tufts.length + plan.shrubs.length + plan.planters.length + plan.benches.length + plan.pavingAccents.length;
    if (totalCount === 0) return null;

    const group = new THREE.Group();
    group.name = `r8-square-foreground-${entry.key}`;
    group.userData = { ...DECORATION_USER_DATA };

    const ox = entry.originX ?? 0;
    const oz = entry.originZ ?? 0;
    const meshes = [];

    if (plan.tufts.length > 0) {
      const mesh = makeInstanced('r8-square-tufts', sharedGeometries.tuft, sharedMaterials.tuft, plan.tufts.length, false);
      plan.tufts.forEach((item, i) => {
        dummy.position.set(item.x - ox, item.y + 0.01, item.z - oz);
        dummy.rotation.set(0, item.yaw, 0);
        dummy.scale.set(item.scale, item.scale * 1.1, item.scale);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        mesh.setColorAt(i, color.setHex(TUFT_COLORS[item.shadeIndex % TUFT_COLORS.length]));
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      group.add(mesh);
      meshes.push(mesh);
    }

    if (plan.shrubs.length > 0) {
      const mesh = makeInstanced('r8-square-shrubs', sharedGeometries.shrub, sharedMaterials.shrub, plan.shrubs.length, false);
      plan.shrubs.forEach((item, i) => {
        dummy.position.set(item.x - ox, item.y + 0.28 * item.scale, item.z - oz);
        dummy.rotation.set(0, item.yaw, 0);
        dummy.scale.set(item.scale * 1.18, item.scale * 0.78, item.scale * 1.12);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        mesh.setColorAt(i, color.setHex(SHRUB_COLORS[item.shadeIndex % SHRUB_COLORS.length]));
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      group.add(mesh);
      meshes.push(mesh);
    }

    if (plan.planters.length > 0) {
      const n = plan.planters.length;
      const rim = makeInstanced('r8-square-planter-rims', sharedGeometries.planterRim, sharedMaterials.stone, n, false);
      const soil = makeInstanced('r8-square-planter-soil', sharedGeometries.planterSoil, sharedMaterials.soil, n, false);
      const blooms = makeInstanced('r8-square-planter-blooms', sharedGeometries.planterBloom, sharedMaterials.bloom, n * 3, false);
      plan.planters.forEach((item, i) => {
        const lx = item.x - ox;
        const lz = item.z - oz;
        dummy.position.set(lx, item.y + 0.13, lz);
        dummy.rotation.set(0, item.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        rim.setMatrixAt(i, dummy.matrix);

        dummy.position.set(lx, item.y + 0.16, lz);
        dummy.updateMatrix();
        soil.setMatrixAt(i, dummy.matrix);

        const c = Math.cos(item.yaw), s = Math.sin(item.yaw);
        const offsets = [[-0.36, -0.22], [0.34, -0.18], [0.02, 0.28]];
        offsets.forEach(([oxL, ozL], k) => {
          dummy.position.set(lx + oxL * c - ozL * s, item.y + 0.34, lz + oxL * s + ozL * c);
          dummy.rotation.set(0, item.yaw + k * 1.1, 0);
          dummy.scale.set(1.15, 0.72, 1.15);
          dummy.updateMatrix();
          blooms.setMatrixAt(i * 3 + k, dummy.matrix);
          blooms.setColorAt(i * 3 + k, color.setHex(BLOOM_COLORS[(item.flowerTone + k) % BLOOM_COLORS.length]));
        });
      });
      for (const m of [rim, soil, blooms]) {
        m.instanceMatrix.needsUpdate = true;
        if (m.instanceColor) m.instanceColor.needsUpdate = true;
        m.computeBoundingSphere();
        group.add(m);
        meshes.push(m);
      }
    }

    if (plan.benches.length > 0) {
      const n = plan.benches.length;
      const seats = makeInstanced('r8-square-bench-seats', sharedGeometries.benchSeat, sharedMaterials.wood, n, false);
      const backs = makeInstanced('r8-square-bench-backs', sharedGeometries.benchBack, sharedMaterials.wood, n, false);
      const legs = makeInstanced('r8-square-bench-legs', sharedGeometries.benchLeg, sharedMaterials.metal, n * 2, false);
      plan.benches.forEach((item, i) => {
        const lx = item.x - ox;
        const lz = item.z - oz;
        const c = Math.cos(item.yaw), s = Math.sin(item.yaw);

        dummy.position.set(lx, item.y + 0.44, lz);
        dummy.rotation.set(0, item.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        seats.setMatrixAt(i, dummy.matrix);

        dummy.position.set(lx - s * 0.21, item.y + 0.66, lz - c * 0.21);
        dummy.rotation.set(-0.14, item.yaw, 0, 'YXZ');
        dummy.updateMatrix();
        backs.setMatrixAt(i, dummy.matrix);

        for (let side = 0; side < 2; side++) {
          const offset = side === 0 ? -0.64 : 0.64;
          dummy.position.set(lx + c * offset, item.y + 0.21, lz - s * offset);
          dummy.rotation.set(0, item.yaw, 0);
          dummy.updateMatrix();
          legs.setMatrixAt(i * 2 + side, dummy.matrix);
        }
      });
      for (const m of [seats, backs, legs]) {
        m.instanceMatrix.needsUpdate = true;
        m.computeBoundingSphere();
        group.add(m);
        meshes.push(m);
      }
    }

    // Contact dark strips beneath benches, planters & shrubs (effective even when shadows are off).
    const contactCount = plan.benches.length + plan.planters.length + plan.shrubs.length;
    if (contactCount > 0) {
      const contacts = makeInstanced('r8-square-contacts', sharedGeometries.contactStrip, sharedMaterials.contact, contactCount, false);
      contacts.receiveShadow = false;
      let idx = 0;
      for (const item of plan.benches) {
        dummy.position.set(item.x - ox, item.y + 0.018, item.z - oz);
        dummy.rotation.set(0, item.yaw, 0);
        dummy.scale.set(1.86, 1, 0.78);
        dummy.updateMatrix();
        contacts.setMatrixAt(idx++, dummy.matrix);
      }
      for (const item of plan.planters) {
        dummy.position.set(item.x - ox, item.y + 0.018, item.z - oz);
        dummy.rotation.set(0, item.yaw, 0);
        dummy.scale.set(1.84, 1, 1.84);
        dummy.updateMatrix();
        contacts.setMatrixAt(idx++, dummy.matrix);
      }
      for (const item of plan.shrubs) {
        dummy.position.set(item.x - ox, item.y + 0.016, item.z - oz);
        dummy.rotation.set(0, item.yaw, 0);
        dummy.scale.set(0.95 * item.scale, 1, 0.95 * item.scale);
        dummy.updateMatrix();
        contacts.setMatrixAt(idx++, dummy.matrix);
      }
      contacts.instanceMatrix.needsUpdate = true;
      contacts.computeBoundingSphere();
      group.add(contacts);
      meshes.push(contacts);
    }

    if (plan.pavingAccents.length > 0) {
      const slabs = makeInstanced('r8-square-paving', sharedGeometries.pavingSlab, sharedMaterials.paving, plan.pavingAccents.length, false);
      plan.pavingAccents.forEach((item, i) => {
        dummy.position.set(item.x - ox, item.y + 0.014, item.z - oz);
        dummy.rotation.set(0, item.yaw, 0);
        dummy.scale.set(item.width, 1, item.depth);
        dummy.updateMatrix();
        slabs.setMatrixAt(i, dummy.matrix);
        slabs.setColorAt(i, color.setHex(PAVING_COLORS[item.toneIndex % PAVING_COLORS.length]));
      });
      slabs.instanceMatrix.needsUpdate = true;
      if (slabs.instanceColor) slabs.instanceColor.needsUpdate = true;
      slabs.computeBoundingSphere();
      group.add(slabs);
      meshes.push(slabs);
    }

    entry.group.add(group);
    const record = {
      key: entry.key,
      group,
      meshes,
      counts: {
        tufts: plan.tufts.length,
        shrubs: plan.shrubs.length,
        planters: plan.planters.length,
        benches: plan.benches.length,
        pavingAccents: plan.pavingAccents.length,
      },
      centerX: wuyiStart.x,
      centerZ: wuyiStart.z,
    };
    entry.r8SquareGroup = group;
    mountedChunks.set(entry.key, record);
    return record;
  }

  function syncVisibility(cameraWorldX, cameraWorldZ) {
    if (disposed || mountedChunks.size === 0) return;
    for (const record of mountedChunks.values()) {
      const dist = Math.hypot(cameraWorldX - record.centerX, cameraWorldZ - record.centerZ);
      const nextVisible = record.group.visible ? dist <= DEFAULT_CULL_HIDE_DIST : dist <= DEFAULT_CULL_SHOW_DIST;
      record.group.visible = nextVisible;
    }
  }

  function releaseEntry(entry) {
    if (!entry) return;
    const record = mountedChunks.get(entry.key);
    if (!record) return;
    mountedChunks.delete(entry.key);
    record.group.removeFromParent();
    for (const mesh of record.meshes) {
      mesh.dispose();
    }
    record.group.clear();
    if (entry.r8SquareGroup === record.group) {
      entry.r8SquareGroup = null;
    }
  }

  function setQuality(nextQuality) {
    if (typeof nextQuality === 'string' && nextQuality) activeQuality = nextQuality;
  }

  function evidence() {
    let tufts = 0, shrubs = 0, planters = 0, benches = 0, pavingAccents = 0, drawCalls = 0;
    for (const record of mountedChunks.values()) {
      tufts += record.counts.tufts;
      shrubs += record.counts.shrubs;
      planters += record.counts.planters;
      benches += record.counts.benches;
      pavingAccents += record.counts.pavingAccents;
      if (record.group.visible) drawCalls += record.meshes.length;
    }
    return {
      mountedChunks: mountedChunks.size,
      tufts,
      shrubs,
      planters,
      benches,
      pavingAccents,
      drawCalls,
      pointLights: 0,
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const record of [...mountedChunks.values()]) {
      record.group.removeFromParent();
      for (const mesh of record.meshes) mesh.dispose();
      record.group.clear();
    }
    mountedChunks.clear();
    for (const geo of Object.values(sharedGeometries)) geo.dispose();
    for (const mat of Object.values(sharedMaterials)) mat.dispose();
  }

  return {
    mountChunk,
    syncVisibility,
    releaseEntry,
    setQuality,
    evidence,
    dispose,
  };
}
