import * as THREE from 'three';

export const AMBIENT_DECORATION_USER_DATA = Object.freeze({
  decorative: true,
  decorativeVisual: true,
  estimated: true,
});

export const LAMP_HDR_INTENSITY = Object.freeze({
  headlightNight: 8.0,
  taillightNight: 4.0,
  signNight: 2.2,
  headlightDay: 0.25,
  taillightDay: 0.20,
  signDay: 0.10,
});

export const AMBIENT_QUALITY_PRESETS = Object.freeze({
  low: Object.freeze({
    maxVehicles: 96,
    maxPedestrians: 120,
    roadSpacing: 95,
    bridgeSpacing: 38,
    crowdScale: 0.5,
  }),
  medium: Object.freeze({
    maxVehicles: 180,
    maxPedestrians: 240,
    roadSpacing: 68,
    bridgeSpacing: 30,
    crowdScale: 0.75,
  }),
  high: Object.freeze({
    maxVehicles: 320,
    maxPedestrians: 420,
    roadSpacing: 52,
    bridgeSpacing: 24,
    crowdScale: 1.0,
  }),
  ultra: Object.freeze({
    maxVehicles: 480,
    maxPedestrians: 640,
    roadSpacing: 42,
    bridgeSpacing: 20,
    crowdScale: 1.25,
  }),
});

export const VEHICLE_ARCHETYPES = Object.freeze({
  bus: Object.freeze({ index: 0, width: 2.5, length: 10.8, height: 3.05, speedMin: 7.5, speedMax: 10.5 }),
  taxi: Object.freeze({ index: 1, width: 1.82, length: 4.68, height: 1.50, speedMin: 10.5, speedMax: 14.5 }),
  sedan: Object.freeze({ index: 2, width: 1.80, length: 4.55, height: 1.44, speedMin: 10.0, speedMax: 15.5 }),
});

const BUS_PAINTS = [0x2b6e9c, 0x2f8578, 0xd8dfd6, 0xc95d38, 0x3b6598];
const TAXI_PAINTS = [0xf0b828, 0xe8ad20, 0x2b7cb3, 0x3489bd];
const SEDAN_PAINTS = [0xe8e6de, 0x464e56, 0x263a52, 0x8ea0ad, 0x8c3035, 0x5b6b5c, 0xc5b8a0, 0x25282d];

// Muted, realistic urban clothing palette (soft saturation, non-fluorescent).
const SHIRT_PALETTE = [
  0xc8bfb2, 0x5c7285, 0x8d5b52, 0x5a6e5d, 0x495057,
  0x9a8c7a, 0x6f7d8c, 0xb59c84, 0x7a6068, 0xd6d0c4,
  0x4f6478, 0x837c6b,
];
const PANTS_PALETTE = [0x2e3640, 0x3d4856, 0x4a453f, 0x333538, 0x565d63, 0x6b6052];
const SKIN_PALETTE = [0xdcb89b, 0xd4ad8e, 0xe2c1a6, 0xc89f82];
const HAIR_PALETTE = [0x23201e, 0x312a25, 0x1c1b1d, 0x473c33];

const _paletteColor = new THREE.Color();
const decodeRgbPalette = hexList => hexList.map(hex => {
  _paletteColor.setHex(hex);
  return [_paletteColor.r, _paletteColor.g, _paletteColor.b];
});
const BUS_PAINTS_RGB = decodeRgbPalette(BUS_PAINTS);
const TAXI_PAINTS_RGB = decodeRgbPalette(TAXI_PAINTS);
const SEDAN_PAINTS_RGB = decodeRgbPalette(SEDAN_PAINTS);
const SHIRT_PALETTE_RGB = decodeRgbPalette(SHIRT_PALETTE);
const PANTS_PALETTE_RGB = decodeRgbPalette(PANTS_PALETTE);
const SKIN_PALETTE_RGB = decodeRgbPalette(SKIN_PALETTE);
const HAIR_PALETTE_SHADES = HAIR_PALETTE.map(hex => {
  _paletteColor.setHex(hex);
  return (_paletteColor.r + _paletteColor.g + _paletteColor.b) / 3;
});

const GLASS_COLOR = 0x2c4150;
const RUBBER_COLOR = 0x1e2126;
const TRIM_COLOR = 0x343d44;
const HEADLIGHT_COLOR = 0xfff3d6;
const TAILLIGHT_COLOR = 0xff2832;
const SIGN_COLOR = 0xffcf60;

const NOOP_RAYCAST = () => {};

function mulberry32(seed) {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(str, seed = 2166136261) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  }
  return h >>> 0;
}

function positiveMod(value, mod) {
  if (!(mod > 0)) return 0;
  const r = value % mod;
  return r < 0 ? r + mod : r;
}

function smoothstep(edge0, edge1, x) {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function resolveNightFactor(frameContext) {
  if (!frameContext || typeof frameContext !== 'object') return 0;
  if (Number.isFinite(frameContext.nightFactor)) {
    return THREE.MathUtils.clamp(frameContext.nightFactor, 0, 1);
  }
  if (Number.isFinite(frameContext.hour)) {
    const h = positiveMod(frameContext.hour, 24);
    if (h >= 18.5 || h < 5.5) return 1;
    if (h >= 17.0) return smoothstep(17.0, 18.5, h);
    if (h < 7.0) return 1 - smoothstep(5.5, 7.0, h);
    return 0;
  }
  const phase = frameContext.phase ?? frameContext.timeOfDay;
  if (phase === 'night') return 1;
  if (phase === 'sunset' || phase === 'dusk' || phase === 'dawn') return 0.65;
  return 0;
}

function resolveRainFactor(frameContext) {
  if (!frameContext || typeof frameContext !== 'object') return 0;
  if (Number.isFinite(frameContext.rainFactor)) {
    return THREE.MathUtils.clamp(frameContext.rainFactor, 0, 1);
  }
  if (Number.isFinite(frameContext.rain)) {
    return THREE.MathUtils.clamp(frameContext.rain, 0, 1);
  }
  if (frameContext.isRaining === true || frameContext.weather === 'rain' || frameContext.weather === 'rainy') {
    return 1;
  }
  if (frameContext.weather === 'drizzle' || frameContext.weather === 'light-rain') {
    return 0.55;
  }
  return 0;
}

function computeLampHdrIntensities(nightFactor, rainFactor = 0) {
  const nf = THREE.MathUtils.clamp(nightFactor, 0, 1);
  const rf = THREE.MathUtils.clamp(rainFactor, 0, 1);
  // Perceptual curves: bus/taxi LED signs and taillights become legible earlier at dusk,
  // while headlights ramp smoothly to full 8.0 HDR intensity at night.
  const headlightT = Math.pow(nf, 1.35);
  const taillightT = Math.pow(nf, 0.85);
  const signT = Math.pow(nf, 0.70);

  const headRainBoost = rf * (1 - nf) * 0.65;
  const tailRainBoost = rf * (1 - nf) * 0.45;
  const signRainBoost = rf * (1 - nf) * 0.55;

  return {
    headlight: THREE.MathUtils.clamp(
      THREE.MathUtils.lerp(LAMP_HDR_INTENSITY.headlightDay, LAMP_HDR_INTENSITY.headlightNight, headlightT) + headRainBoost,
      LAMP_HDR_INTENSITY.headlightDay,
      LAMP_HDR_INTENSITY.headlightNight,
    ),
    taillight: THREE.MathUtils.clamp(
      THREE.MathUtils.lerp(LAMP_HDR_INTENSITY.taillightDay, LAMP_HDR_INTENSITY.taillightNight, taillightT) + tailRainBoost,
      LAMP_HDR_INTENSITY.taillightDay,
      LAMP_HDR_INTENSITY.taillightNight,
    ),
    sign: THREE.MathUtils.clamp(
      THREE.MathUtils.lerp(LAMP_HDR_INTENSITY.signDay, LAMP_HDR_INTENSITY.signNight, signT) + signRainBoost,
      LAMP_HDR_INTENSITY.signDay,
      LAMP_HDR_INTENSITY.signNight,
    ),
  };
}

function extractViewerXZ(frameContext) {
  if (!frameContext || typeof frameContext !== 'object') return null;
  const src = frameContext.cameraPosition
    ?? frameContext.cameraPos
    ?? frameContext.viewerPosition
    ?? frameContext.focus
    ?? frameContext.camera?.position
    ?? null;
  if (!src) return null;
  if (Array.isArray(src)) {
    if (src.length === 2) {
      const [x, z] = src;
      return Number.isFinite(x) && Number.isFinite(z) ? { x, z } : null;
    }
    if (src.length >= 3) {
      const [x, y, z] = src;
      return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) ? { x, z } : null;
    }
    return null;
  }
  if (typeof src === 'object') {
    const { x, y, z } = src;
    if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
    if (y !== undefined && !Number.isFinite(y)) return null;
    return { x, z };
  }
  return null;
}

function parsePoint3(pt, fallbackY = 0) {
  if (!pt) return null;
  if (Array.isArray(pt)) {
    if (pt.length >= 3) {
      const [x, y, z] = pt;
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) return { x, y, z };
    } else if (pt.length === 2) {
      const [x, z] = pt;
      if (Number.isFinite(x) && Number.isFinite(z)) return { x, y: fallbackY, z };
    }
    return null;
  }
  if (typeof pt === 'object') {
    const x = Number(pt.x);
    const z = Number(pt.z);
    const y = Number.isFinite(pt.y) ? Number(pt.y) : fallbackY;
    if (Number.isFinite(x) && Number.isFinite(z)) return { x, y, z };
  }
  return null;
}

function buildLaneRecordFromCoords(coords, pointCount, meta) {
  const cumLengths = new Float32Array(pointCount);
  let total = 0;
  for (let i = 1; i < pointCount; i++) {
    const i3 = i * 3;
    const p3 = i3 - 3;
    const dx = coords[i3] - coords[p3];
    const dy = coords[i3 + 1] - coords[p3 + 1];
    const dz = coords[i3 + 2] - coords[p3 + 2];
    total += Math.hypot(dx, dy, dz);
    cumLengths[i] = total;
  }
  if (total < 4) return null;
  return {
    id: meta.id,
    coords,
    pointCount,
    cumLengths,
    totalLength: total,
    isBridge: Boolean(meta.isBridge),
    roadKind: meta.roadKind ?? (meta.isBridge ? 'bridge' : 'arterial'),
    speedMultiplier: Number.isFinite(meta.speedMultiplier) ? meta.speedMultiplier : (meta.isBridge ? 1.1 : 1.0),
    densityMultiplier: Number.isFinite(meta.densityMultiplier) ? meta.densityMultiplier : 1.0,
  };
}

function buildLaneRecord(points, meta) {
  const n = points.length;
  const coords = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) {
    const p = points[i];
    const i3 = i * 3;
    coords[i3] = p.x;
    coords[i3 + 1] = p.y;
    coords[i3 + 2] = p.z;
  }
  return buildLaneRecordFromCoords(coords, n, meta);
}

function makeOffsetCoords(baseCoords, rightNormals, n, lateralOffset, reversed) {
  const out = new Float64Array(n * 3);
  const applyOffset = Math.abs(lateralOffset) >= 1e-4;
  for (let i = 0; i < n; i++) {
    const srcIdx = reversed ? (n - 1 - i) : i;
    const s3 = srcIdx * 3;
    const d3 = i * 3;
    if (applyOffset) {
      const r2 = srcIdx * 2;
      out[d3] = baseCoords[s3] + rightNormals[r2] * lateralOffset;
      out[d3 + 1] = baseCoords[s3 + 1];
      out[d3 + 2] = baseCoords[s3 + 2] + rightNormals[r2 + 1] * lateralOffset;
    } else {
      out[d3] = baseCoords[s3];
      out[d3 + 1] = baseCoords[s3 + 1];
      out[d3 + 2] = baseCoords[s3 + 2];
    }
  }
  return out;
}

const polylineLaneCache = new WeakMap();

function readPointXYZ(pt, fallbackY, out, offset) {
  if (!pt) return false;
  if (Array.isArray(pt)) {
    if (pt.length >= 3) {
      const x = pt[0], y = pt[1], z = pt[2];
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
        out[offset] = x; out[offset + 1] = y; out[offset + 2] = z;
        return true;
      }
    } else if (pt.length === 2) {
      const x = pt[0], z = pt[1];
      if (Number.isFinite(x) && Number.isFinite(z)) {
        out[offset] = x; out[offset + 1] = fallbackY; out[offset + 2] = z;
        return true;
      }
    }
    return false;
  }
  if (typeof pt === 'object') {
    const x = Number(pt.x);
    const z = Number(pt.z);
    const y = Number.isFinite(pt.y) ? Number(pt.y) : fallbackY;
    if (Number.isFinite(x) && Number.isFinite(z)) {
      out[offset] = x; out[offset + 1] = y; out[offset + 2] = z;
      return true;
    }
  }
  return false;
}

const _ptScratch = new Float64Array(6);

function expandPolylineToLanes(raw, index, isBridge) {
  const isArray = Array.isArray(raw);
  const rawPts = isArray ? raw : (raw?.points ?? raw?.path ?? raw?.vertices ?? []);
  const fallbackY = !isArray && Number.isFinite(raw?.y) ? raw.y : 0;
  const cacheable = !isArray && raw && typeof raw === 'object' && raw.id != null && Array.isArray(rawPts);
  let fOk = false, lOk = false;
  if (cacheable && rawPts.length >= 2) {
    fOk = readPointXYZ(rawPts[0], fallbackY, _ptScratch, 0);
    lOk = readPointXYZ(rawPts[rawPts.length - 1], fallbackY, _ptScratch, 3);
    const cached = polylineLaneCache.get(raw);
    if (cached &&
        cached.isBridge === isBridge &&
        cached.id === raw.id &&
        cached.rawPts === rawPts &&
        cached.ptsLen === rawPts.length &&
        cached.fOk === fOk && cached.lOk === lOk &&
        (!fOk || (cached.fx === _ptScratch[0] && cached.fy === _ptScratch[1] && cached.fz === _ptScratch[2])) &&
        (!lOk || (cached.lx === _ptScratch[3] && cached.ly === _ptScratch[4] && cached.lz === _ptScratch[5])) &&
        cached.lanes === raw.lanes &&
        cached.laneWidth === raw.laneWidth &&
        cached.oneway === raw.oneway &&
        cached.direction === raw.direction &&
        cached.singleLane === raw.singleLane &&
        cached.y === raw.y &&
        cached.roadKind === raw.roadKind &&
        cached.speedMultiplier === raw.speedMultiplier &&
        cached.densityMultiplier === raw.densityMultiplier) {
      return cached.result;
    }
  }

  const rawLen = rawPts.length;
  const tmpCoords = new Float64Array(rawLen * 3);
  let count = 0;
  let lastX = 0, lastZ = 0;
  for (let i = 0; i < rawLen; i++) {
    if (!readPointXYZ(rawPts[i], fallbackY, tmpCoords, count * 3)) continue;
    const x = tmpCoords[count * 3];
    const z = tmpCoords[count * 3 + 2];
    if (count > 0 && Math.hypot(x - lastX, z - lastZ) <= 0.05) continue;
    lastX = x;
    lastZ = z;
    count++;
  }
  if (count < 2) return [];

  const baseCoords = count === rawLen ? tmpCoords : tmpCoords.subarray(0, count * 3);
  const baseId = (!isArray && raw?.id != null) ? String(raw.id) : `${isBridge ? 'bridge' : 'road'}-${index}`;
  const oneway = !isArray && (raw?.oneway === true || raw?.direction === 1 || raw?.direction === -1);
  const explicitLanes = !isArray && Number.isFinite(raw?.lanes) ? Math.max(1, Math.round(raw.lanes)) : null;
  const laneWidth = !isArray && Number.isFinite(raw?.laneWidth) ? raw.laneWidth : 3.4;

  let result;
  // Single-lane input (e.g. pre-expanded bridge lane)
  if (explicitLanes === 1 || (!isArray && raw?.singleLane === true) || (isBridge && explicitLanes == null && oneway)) {
    const reversed = !isArray && raw?.direction === -1;
    let laneCoords;
    if (reversed) {
      laneCoords = new Float64Array(count * 3);
      for (let i = 0; i < count; i++) {
        const s3 = (count - 1 - i) * 3;
        const d3 = i * 3;
        laneCoords[d3] = baseCoords[s3];
        laneCoords[d3 + 1] = baseCoords[s3 + 1];
        laneCoords[d3 + 2] = baseCoords[s3 + 2];
      }
    } else {
      laneCoords = baseCoords.slice();
    }
    const lane = buildLaneRecordFromCoords(laneCoords, count, {
      id: baseId,
      isBridge,
      roadKind: raw?.roadKind,
      speedMultiplier: raw?.speedMultiplier,
      densityMultiplier: raw?.densityMultiplier,
    });
    result = lane ? [lane] : [];
  } else {
    const totalLanes = explicitLanes ?? (isBridge ? 4 : 2);
    const lanes = [];
    // Compute unit right-hand normals once per polyline vertex.
    const orderedCoords = (oneway && raw?.direction === -1)
      ? makeOffsetCoords(baseCoords, null, count, 0, true)
      : baseCoords;
    const rightNormals = new Float64Array(count * 2);
    for (let i = 0; i < count; i++) {
      const prevIdx = i > 0 ? i - 1 : 0;
      const nextIdx = i + 1 < count ? i + 1 : count - 1;
      const dx = orderedCoords[nextIdx * 3] - orderedCoords[prevIdx * 3];
      const dz = orderedCoords[nextIdx * 3 + 2] - orderedCoords[prevIdx * 3 + 2];
      const len = Math.hypot(dx, dz) || 1;
      rightNormals[i * 2] = -dz / len;
      rightNormals[i * 2 + 1] = dx / len;
    }

    if (oneway) {
      for (let i = 0; i < totalLanes; i++) {
        const offset = (i - (totalLanes - 1) / 2) * laneWidth;
        const lane = buildLaneRecordFromCoords(
          makeOffsetCoords(orderedCoords, rightNormals, count, offset, false),
          count,
          {
            id: `${baseId}:L${i}`,
            isBridge,
            roadKind: raw?.roadKind,
            speedMultiplier: raw?.speedMultiplier,
            densityMultiplier: raw?.densityMultiplier,
          },
        );
        if (lane) lanes.push(lane);
      }
    } else {
      const perDir = Math.max(1, Math.floor(totalLanes / 2));
      for (let i = 0; i < perDir; i++) {
        const offset = (i + 0.5) * laneWidth;
        const fwd = buildLaneRecordFromCoords(
          makeOffsetCoords(orderedCoords, rightNormals, count, offset, false),
          count,
          {
            id: `${baseId}:F${i}`,
            isBridge,
            roadKind: raw?.roadKind,
            speedMultiplier: raw?.speedMultiplier,
            densityMultiplier: raw?.densityMultiplier,
          },
        );
        if (fwd) lanes.push(fwd);
        const bwd = buildLaneRecordFromCoords(
          makeOffsetCoords(orderedCoords, rightNormals, count, -offset, true),
          count,
          {
            id: `${baseId}:B${i}`,
            isBridge,
            roadKind: raw?.roadKind,
            speedMultiplier: raw?.speedMultiplier,
            densityMultiplier: raw?.densityMultiplier,
          },
        );
        if (bwd) lanes.push(bwd);
      }
    }
    result = lanes;
  }

  if (cacheable && rawPts.length >= 2) {
    polylineLaneCache.set(raw, {
      isBridge,
      id: raw.id,
      rawPts,
      ptsLen: rawPts.length,
      fOk, lOk,
      fx: _ptScratch[0], fy: _ptScratch[1], fz: _ptScratch[2],
      lx: _ptScratch[3], ly: _ptScratch[4], lz: _ptScratch[5],
      lanes: raw.lanes,
      laneWidth: raw.laneWidth,
      oneway: raw.oneway,
      direction: raw.direction,
      singleLane: raw.singleLane,
      y: raw.y,
      roadKind: raw.roadKind,
      speedMultiplier: raw.speedMultiplier,
      densityMultiplier: raw.densityMultiplier,
      result,
    });
  }
  return result;
}

function sampleLaneAt(lane, dist, outPos, outDir) {
  const s = positiveMod(dist, lane.totalLength);
  const cum = lane.cumLengths;
  let lo = 0;
  let hi = cum.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= s) lo = mid;
    else hi = mid;
  }
  const coords = lane.coords;
  const a3 = lo * 3;
  const b3 = hi * 3;
  const ax = coords[a3], ay = coords[a3 + 1], az = coords[a3 + 2];
  const bx = coords[b3], by = coords[b3 + 1], bz = coords[b3 + 2];
  const segLen = Math.max(1e-5, cum[hi] - cum[lo]);
  const t = (s - cum[lo]) / segLen;
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  outPos.set(ax + dx * t, ay + dy * t, az + dz * t);
  const invLen = 1 / (Math.hypot(dx, dy, dz) || 1);
  outDir.set(dx * invLen, dy * invLen, dz * invLen);
}

// Build crisp low-poly voxelized part definitions for the 3 archetypes:
// 0 = modern city bus, 1 = Changsha taxi, 2 = modern private sedan.
// role: 'paint' (per-instance body paint), 'trim' (fixed color),
//       'sign' (emissiveTag=1), 'headlight' (emissiveTag=2), 'taillight' (emissiveTag=3).
function buildArchetypeParts(kind) {
  const parts = [];
  const add = (x, y, z, sx, sy, sz, role, color = 0xffffff) => {
    parts.push({ x, y, z, sx, sy, sz, role, color });
  };

  if (kind === 'bus') {
    const w = 2.5, l = 10.8, h = 3.05;
    // Lower skirt & painted main hull
    add(0, 0.92, 0, w, 1.24, l - 0.16, 'paint');
    // Upper greenhouse frame
    add(0, 2.22, 0, w * 0.98, 1.32, l - 0.24, 'paint');
    // Roof cap & 2 HVAC pods
    add(0, 2.94, 0, w * 0.96, 0.16, l - 0.36, 'trim', 0xd6dcd8);
    add(0, 3.08, -2.1, w * 0.58, 0.20, 1.8, 'trim', 0xc9d0cc);
    add(0, 3.08, 1.9, w * 0.58, 0.20, 1.8, 'trim', 0xc9d0cc);
    // Panoramic side windows (left & right)
    add(-w * 0.495, 2.18, 0, 0.06, 0.94, l - 1.1, 'trim', GLASS_COLOR);
    add(w * 0.495, 2.18, 0, 0.06, 0.94, l - 1.1, 'trim', GLASS_COLOR);
    // Front & rear windshields
    add(0, 2.12, l / 2 - 0.08, w * 0.88, 1.05, 0.08, 'trim', GLASS_COLOR);
    add(0, 2.24, -l / 2 + 0.08, w * 0.84, 0.78, 0.08, 'trim', GLASS_COLOR);
    // Front & rear bumpers
    add(0, 0.36, l / 2 - 0.04, w * 0.98, 0.24, 0.16, 'trim', TRIM_COLOR);
    add(0, 0.36, -l / 2 + 0.04, w * 0.98, 0.24, 0.16, 'trim', TRIM_COLOR);
    // 4 chunky voxel wheels
    for (const wz of [-3.1, 3.1]) {
      for (const wx of [-w * 0.47, w * 0.47]) {
        add(wx, 0.46, wz, 0.32, 0.92, 0.92, 'trim', RUBBER_COLOR);
      }
    }
    // Front destination LED sign
    add(0, 2.74, l / 2 - 0.03, w * 0.70, 0.18, 0.06, 'sign', SIGN_COLOR);
    // Dual HDR Headlights (+Z front)
    add(-w * 0.34, 0.82, l / 2 - 0.01, 0.46, 0.24, 0.08, 'headlight', HEADLIGHT_COLOR);
    add(w * 0.34, 0.82, l / 2 - 0.01, 0.46, 0.24, 0.08, 'headlight', HEADLIGHT_COLOR);
    // Dual HDR Taillights (-Z rear)
    add(-w * 0.36, 0.92, -l / 2 + 0.01, 0.42, 0.26, 0.08, 'taillight', TAILLIGHT_COLOR);
    add(w * 0.36, 0.92, -l / 2 + 0.01, 0.42, 0.26, 0.08, 'taillight', TAILLIGHT_COLOR);
    return parts;
  }

  const isTaxi = kind === 'taxi';
  const w = isTaxi ? 1.82 : 1.80;
  const l = isTaxi ? 4.68 : 4.55;
  const cabinZ = isTaxi ? -0.16 : -0.18;
  const cabinL = isTaxi ? 2.48 : 2.38;

  // Lower body hull
  add(0, 0.62, 0, w, 0.66, l - 0.14, 'paint');
  // Upper cabin greenhouse (taxi gets bright cream roof contrast; sedan uses body paint)
  add(0, 1.18, cabinZ, w * 0.86, 0.52, cabinL, isTaxi ? 'trim' : 'paint', isTaxi ? 0xf2f0e6 : 0xffffff);
  // Roof cap
  add(0, 1.46, cabinZ, w * 0.82, 0.09, cabinL - 0.26, isTaxi ? 'trim' : 'paint', isTaxi ? 0xf2f0e6 : 0xffffff);
  // Side windows
  add(-w * 0.435, 1.18, cabinZ, 0.05, 0.38, cabinL - 0.36, 'trim', GLASS_COLOR);
  add(w * 0.435, 1.18, cabinZ, 0.05, 0.38, cabinL - 0.36, 'trim', GLASS_COLOR);
  // Front & rear windshields
  add(0, 1.18, cabinZ + cabinL * 0.50, w * 0.78, 0.40, 0.12, 'trim', GLASS_COLOR);
  add(0, 1.18, cabinZ - cabinL * 0.50, w * 0.76, 0.38, 0.12, 'trim', GLASS_COLOR);
  // Front grille & bumpers
  add(0, 0.34, l / 2 - 0.04, w * 0.96, 0.18, 0.14, 'trim', TRIM_COLOR);
  add(0, 0.34, -l / 2 + 0.04, w * 0.96, 0.18, 0.14, 'trim', TRIM_COLOR);
  add(0, 0.58, l / 2 - 0.03, w * 0.42, 0.22, 0.06, 'trim', 0x222a30);
  // 4 wheels
  const axle = l * 0.30;
  for (const wz of [-axle, axle]) {
    for (const wx of [-w * 0.47, w * 0.47]) {
      add(wx, 0.32, wz, 0.24, 0.64, 0.64, 'trim', RUBBER_COLOR);
    }
  }
  // Differentiated roof voxel details: taxi gets framed roof light-box; sedan gets sunroof, roof rails, and shark-fin antenna.
  if (isTaxi) {
    add(0, 1.52, cabinZ + 0.08, 0.78, 0.05, 0.28, 'trim', TRIM_COLOR);
    add(0, 1.62, cabinZ + 0.08, 0.64, 0.16, 0.22, 'sign', SIGN_COLOR);
    add(-0.35, 1.62, cabinZ + 0.08, 0.06, 0.16, 0.22, 'trim', TRIM_COLOR);
    add(0.35, 1.62, cabinZ + 0.08, 0.06, 0.16, 0.22, 'trim', TRIM_COLOR);
  } else {
    add(0, 1.505, cabinZ + 0.12, w * 0.48, 0.03, cabinL * 0.42, 'trim', GLASS_COLOR);
    add(-w * 0.34, 1.525, cabinZ - 0.04, 0.06, 0.04, cabinL * 0.74, 'trim', TRIM_COLOR);
    add(w * 0.34, 1.525, cabinZ - 0.04, 0.06, 0.04, cabinL * 0.74, 'trim', TRIM_COLOR);
    add(0, 1.555, cabinZ - cabinL * 0.34, 0.06, 0.11, 0.18, 'trim', TRIM_COLOR);
  }
  // Dual HDR Headlights (+Z front)
  add(-w * 0.34, 0.60, l / 2 - 0.01, 0.38, 0.18, 0.08, 'headlight', HEADLIGHT_COLOR);
  add(w * 0.34, 0.60, l / 2 - 0.01, 0.38, 0.18, 0.08, 'headlight', HEADLIGHT_COLOR);
  // Dual HDR Taillights (-Z rear)
  add(-w * 0.35, 0.64, -l / 2 + 0.01, 0.40, 0.16, 0.08, 'taillight', TAILLIGHT_COLOR);
  add(w * 0.35, 0.64, -l / 2 + 0.01, 0.40, 0.16, 0.08, 'taillight', TAILLIGHT_COLOR);

  return parts;
}

function roleToEmissiveTag(role) {
  if (role === 'sign') return 1.0;
  if (role === 'headlight') return 2.0;
  if (role === 'taillight') return 3.0;
  return 0.0;
}

let cachedVehicleGeomTemplate = null;
let cachedCrowdGeomTemplate = null;

function getVehicleGeometryTemplate() {
  if (cachedVehicleGeomTemplate) return cachedVehicleGeomTemplate;
  const archetypes = [
    buildArchetypeParts('bus'),
    buildArchetypeParts('taxi'),
    buildArchetypeParts('sedan'),
  ];
  const slotCount = Math.max(...archetypes.map(a => a.length));
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const boxPos = unitBox.attributes.position;
  const boxNorm = unitBox.attributes.normal;
  const boxUv = unitBox.attributes.uv;
  const boxIdx = unitBox.index.array;
  const vertsPerBox = boxPos.count;

  const totalVerts = slotCount * vertsPerBox;
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const indices = new Uint32Array(slotCount * boxIdx.length);

  for (let s = 0; s < slotCount; s++) {
    const vOff = s * vertsPerBox;
    normals.set(boxNorm.array, vOff * 3);
    uvs.set(boxUv.array, vOff * 2);
    const iOff = s * boxIdx.length;
    for (let k = 0; k < boxIdx.length; k++) {
      indices[iOff + k] = boxIdx[k] + vOff;
    }
  }

  const variantPos = [];
  const variantTint = [];
  const tmpColor = new THREE.Color();
  for (let m = 0; m < archetypes.length; m++) {
    const parts = archetypes[m];
    const pos4 = new Float32Array(totalVerts * 4);
    const tint4 = new Float32Array(totalVerts * 4);
    for (let s = 0; s < slotCount; s++) {
      const part = parts[s];
      const baseV = s * vertsPerBox;
      if (!part) continue;
      const emissiveTag = roleToEmissiveTag(part.role);
      const paintMask = part.role === 'paint' ? 1.0 : 0.0;
      tmpColor.setHex(part.color);
      for (let i = 0; i < vertsPerBox; i++) {
        const vi = (baseV + i) * 4;
        pos4[vi] = part.x + boxPos.getX(i) * part.sx;
        pos4[vi + 1] = part.y + boxPos.getY(i) * part.sy;
        pos4[vi + 2] = part.z + boxPos.getZ(i) * part.sz;
        pos4[vi + 3] = emissiveTag;
        tint4[vi] = tmpColor.r;
        tint4[vi + 1] = tmpColor.g;
        tint4[vi + 2] = tmpColor.b;
        tint4[vi + 3] = paintMask;
      }
    }
    variantPos.push(pos4);
    variantTint.push(tint4);
  }
  unitBox.dispose();

  // Standard position attribute populated from sedan (archetype 2) for bounds & inspection.
  const nominal = variantPos[2];
  const stdPos = new Float32Array(totalVerts * 3);
  for (let i = 0; i < totalVerts; i++) {
    stdPos[i * 3] = nominal[i * 4];
    stdPos[i * 3 + 1] = nominal[i * 4 + 1];
    stdPos[i * 3 + 2] = nominal[i * 4 + 2];
  }
  const tmpGeom = new THREE.BufferGeometry();
  tmpGeom.setAttribute('position', new THREE.BufferAttribute(stdPos, 3));
  tmpGeom.computeBoundingSphere();
  const boundingSphere = tmpGeom.boundingSphere.clone();
  tmpGeom.dispose();

  cachedVehicleGeomTemplate = { indices, normals, uvs, stdPos, variantPos, variantTint, boundingSphere };
  return cachedVehicleGeomTemplate;
}

function getCrowdGeometryTemplate() {
  if (cachedCrowdGeomTemplate) return cachedCrowdGeomTemplate;
  // 9-box voxelized miniature pedestrian (~1.72 m tall) + collapsible rain umbrella.
  // partTag: 1=left leg, 2=right leg, 3=torso, 4=left arm, 5=right arm, 6=head, 7=hair, 8=umbrella canopy, 9=umbrella shaft
  // colorRole: 0=shirt, 1=pants, 2=skin, 3=hair, 4=umbrella
  const boxes = [
    { x: -0.10, y: 0.37, z: 0, sx: 0.15, sy: 0.74, sz: 0.17, partTag: 1, colorRole: 1 },
    { x:  0.10, y: 0.37, z: 0, sx: 0.15, sy: 0.74, sz: 0.17, partTag: 2, colorRole: 1 },
    { x:  0.00, y: 1.04, z: 0, sx: 0.40, sy: 0.58, sz: 0.22, partTag: 3, colorRole: 0 },
    { x: -0.27, y: 1.02, z: 0, sx: 0.12, sy: 0.50, sz: 0.14, partTag: 4, colorRole: 0 },
    { x:  0.27, y: 1.02, z: 0, sx: 0.12, sy: 0.50, sz: 0.14, partTag: 5, colorRole: 0 },
    { x:  0.00, y: 1.49, z: 0, sx: 0.27, sy: 0.27, sz: 0.27, partTag: 6, colorRole: 2 },
    { x:  0.00, y: 1.62, z: -0.01, sx: 0.29, sy: 0.09, sz: 0.29, partTag: 7, colorRole: 3 },
    { x:  0.12, y: 1.98, z: 0.04, sx: 0.90, sy: 0.09, sz: 0.90, partTag: 8, colorRole: 4 },
    { x:  0.24, y: 1.60, z: 0.04, sx: 0.04, sy: 0.68, sz: 0.04, partTag: 9, colorRole: 4 },
  ];

  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const boxPos = unitBox.attributes.position;
  const boxNorm = unitBox.attributes.normal;
  const boxUv = unitBox.attributes.uv;
  const boxIdx = unitBox.index.array;
  const vertsPerBox = boxPos.count;

  const totalVerts = boxes.length * vertsPerBox;
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const partMeta = new Float32Array(totalVerts * 2); // x=partTag, y=colorRole
  const indices = new Uint32Array(boxes.length * boxIdx.length);

  for (let b = 0; b < boxes.length; b++) {
    const part = boxes[b];
    const vOff = b * vertsPerBox;
    normals.set(boxNorm.array, vOff * 3);
    uvs.set(boxUv.array, vOff * 2);
    for (let i = 0; i < vertsPerBox; i++) {
      const vi3 = (vOff + i) * 3;
      positions[vi3] = part.x + boxPos.getX(i) * part.sx;
      positions[vi3 + 1] = part.y + boxPos.getY(i) * part.sy;
      positions[vi3 + 2] = part.z + boxPos.getZ(i) * part.sz;
      const vi2 = (vOff + i) * 2;
      partMeta[vi2] = part.partTag;
      partMeta[vi2 + 1] = part.colorRole;
    }
    const iOff = b * boxIdx.length;
    for (let k = 0; k < boxIdx.length; k++) {
      indices[iOff + k] = boxIdx[k] + vOff;
    }
  }
  unitBox.dispose();

  const tmpGeom = new THREE.BufferGeometry();
  tmpGeom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  tmpGeom.computeBoundingSphere();
  const boundingSphere = tmpGeom.boundingSphere.clone();
  tmpGeom.dispose();

  cachedCrowdGeomTemplate = { indices, positions, normals, uvs, partMeta, boundingSphere };
  return cachedCrowdGeomTemplate;
}

function createVehicleInstancedMesh(capacity, uniforms) {
  const tpl = getVehicleGeometryTemplate();
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(new THREE.BufferAttribute(tpl.indices, 1));
  geometry.setAttribute('position', new THREE.BufferAttribute(tpl.stdPos, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(tpl.normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(tpl.uvs, 2));
  for (let m = 0; m < tpl.variantPos.length; m++) {
    geometry.setAttribute(`variantPos${m}`, new THREE.BufferAttribute(tpl.variantPos[m], 4));
    geometry.setAttribute(`variantTint${m}`, new THREE.BufferAttribute(tpl.variantTint[m], 4));
  }
  geometry.boundingSphere = tpl.boundingSphere.clone();

  const safeCap = Math.max(1, capacity);
  const modelAttr = new THREE.InstancedBufferAttribute(new Float32Array(safeCap), 1).setUsage(THREE.DynamicDrawUsage);
  const paintAttr = new THREE.InstancedBufferAttribute(new Float32Array(safeCap * 3), 3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('instanceVehicleModel', modelAttr);
  geometry.setAttribute('instancePaint', paintAttr);

  const material = new THREE.MeshLambertMaterial({ color: 0xffffff, fog: true });
  material.customProgramCacheKey = () => 'ambient-city-vehicles-v1';
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = /* glsl */`
      attribute vec4 variantPos0, variantPos1, variantPos2;
      attribute vec4 variantTint0, variantTint1, variantTint2;
      attribute float instanceVehicleModel;
      attribute vec3 instancePaint;
      varying vec4 vTrimTint;
      varying vec3 vInstancePaint;
      varying float vEmissiveTag;
    ` + shader.vertexShader.replace('#include <begin_vertex>', /* glsl */`
      vec4 vPartPos = instanceVehicleModel < 0.5 ? variantPos0 : (instanceVehicleModel < 1.5 ? variantPos1 : variantPos2);
      vec4 vPartTint = instanceVehicleModel < 0.5 ? variantTint0 : (instanceVehicleModel < 1.5 ? variantTint1 : variantTint2);
      vec3 transformed = vPartPos.xyz;
      vTrimTint = vPartTint;
      vInstancePaint = instancePaint;
      vEmissiveTag = vPartPos.w;
    `);
    shader.fragmentShader = /* glsl */`
      uniform float uHeadlightIntensity;
      uniform float uTaillightIntensity;
      uniform float uSignIntensity;
      varying vec4 vTrimTint;
      varying vec3 vInstancePaint;
      varying float vEmissiveTag;
    ` + shader.fragmentShader
      .replace('#include <color_fragment>', /* glsl */`
        #include <color_fragment>
        diffuseColor.rgb *= mix(vTrimTint.rgb, vInstancePaint, vTrimTint.a);
      `)
      .replace('#include <emissivemap_fragment>', /* glsl */`
        #include <emissivemap_fragment>
        float hdrGlow = 0.0;
        if (vEmissiveTag > 2.5) {
          hdrGlow = uTaillightIntensity;
        } else if (vEmissiveTag > 1.5) {
          hdrGlow = uHeadlightIntensity;
        } else if (vEmissiveTag > 0.5) {
          hdrGlow = uSignIntensity;
        }
        totalEmissiveRadiance += vTrimTint.rgb * hdrGlow;
      `);
  };

  const mesh = new THREE.InstancedMesh(geometry, material, safeCap);
  mesh.name = 'ambient-far-vehicles';
  mesh.userData = { ...AMBIENT_DECORATION_USER_DATA, role: 'ambient-traffic', archetypes: ['bus', 'taxi', 'sedan'] };
  mesh.raycast = NOOP_RAYCAST;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.count = 0;
  mesh.visible = false;
  return { mesh, modelAttr, paintAttr, capacity: safeCap };
}

function createCrowdInstancedMesh(capacity, uniforms) {
  const tpl = getCrowdGeometryTemplate();
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(new THREE.BufferAttribute(tpl.indices, 1));
  geometry.setAttribute('position', new THREE.BufferAttribute(tpl.positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(tpl.normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(tpl.uvs, 2));
  geometry.setAttribute('crowdPartMeta', new THREE.BufferAttribute(tpl.partMeta, 2));
  geometry.boundingSphere = tpl.boundingSphere.clone();

  const safeCap = Math.max(1, capacity);
  const shirtAttr = new THREE.InstancedBufferAttribute(new Float32Array(safeCap * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const pantsAttr = new THREE.InstancedBufferAttribute(new Float32Array(safeCap * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const accentAttr = new THREE.InstancedBufferAttribute(new Float32Array(safeCap * 4), 4).setUsage(THREE.DynamicDrawUsage); // rgb=skin, w=hairShade
  const phaseAttr = new THREE.InstancedBufferAttribute(new Float32Array(safeCap * 4), 4).setUsage(THREE.DynamicDrawUsage); // x=phase, y=walkAmp, z=strideFreq, w=umbrellaFlag
  geometry.setAttribute('instanceShirt', shirtAttr);
  geometry.setAttribute('instancePants', pantsAttr);
  geometry.setAttribute('instanceAccent', accentAttr);
  geometry.setAttribute('instanceWalkPhase', phaseAttr);

  const material = new THREE.MeshLambertMaterial({ color: 0xffffff, fog: true });
  material.customProgramCacheKey = () => 'ambient-city-crowd-v2';
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = /* glsl */`
      uniform float uCrowdTime;
      attribute vec2 crowdPartMeta;
      attribute vec3 instanceShirt;
      attribute vec3 instancePants;
      attribute vec4 instanceAccent;
      attribute vec4 instanceWalkPhase;
      varying vec3 vCrowdColor;
    ` + shader.vertexShader.replace('#include <begin_vertex>', /* glsl */`
      vec3 transformed = vec3(position);
      float partTag = crowdPartMeta.x;
      float colorRole = crowdPartMeta.y;
      float stride = sin(uCrowdTime * instanceWalkPhase.z + instanceWalkPhase.x) * instanceWalkPhase.y;
      float bob = abs(stride) * 0.025;
      float hasUmbrella = instanceWalkPhase.w;
      if (partTag > 7.5) {
        if (hasUmbrella < 0.5) {
          transformed = vec3(0.0);
        } else {
          transformed.y += bob * 0.6;
        }
      } else if (partTag < 1.5) {
        // Left leg swing around hip y=0.72
        float dy = transformed.y - 0.72;
        float dz = transformed.z;
        float a = stride * 0.30;
        float ca = cos(a), sa = sin(a);
        transformed.y = 0.72 + dy * ca - dz * sa;
        transformed.z = dy * sa + dz * ca;
      } else if (partTag < 2.5) {
        // Right leg opposite swing
        float dy = transformed.y - 0.72;
        float dz = transformed.z;
        float a = -stride * 0.30;
        float ca = cos(a), sa = sin(a);
        transformed.y = 0.72 + dy * ca - dz * sa;
        transformed.z = dy * sa + dz * ca;
      } else if (partTag > 3.5 && partTag < 5.5) {
        // Arms swing opposite to legs around shoulder y=1.24; right arm holds umbrella in rain.
        float signArm = partTag < 4.5 ? -1.0 : 1.0;
        float dy = transformed.y - 1.24;
        float dz = transformed.z;
        float a = (partTag > 4.5 && hasUmbrella >= 0.5) ? 0.52 : (signArm * stride * 0.22);
        float ca = cos(a), sa = sin(a);
        transformed.y = 1.24 + dy * ca - dz * sa + bob;
        transformed.z = dy * sa + dz * ca;
      } else {
        transformed.y += bob;
      }
      if (colorRole < 0.5) vCrowdColor = instanceShirt;
      else if (colorRole < 1.5) vCrowdColor = instancePants;
      else if (colorRole < 2.5) vCrowdColor = instanceAccent.rgb;
      else if (colorRole < 3.5) vCrowdColor = vec3(instanceAccent.w);
      else vCrowdColor = clamp(vec3(0.38) + 0.22 * sin(instanceWalkPhase.x * vec3(1.7, 2.9, 4.1)), 0.16, 0.72);
    `);
    shader.fragmentShader = /* glsl */`
      varying vec3 vCrowdColor;
    ` + shader.fragmentShader.replace('#include <color_fragment>', /* glsl */`
      #include <color_fragment>
      diffuseColor.rgb *= vCrowdColor;
    `);
  };

  const mesh = new THREE.InstancedMesh(geometry, material, safeCap);
  mesh.name = 'ambient-plaza-crowd';
  mesh.userData = { ...AMBIENT_DECORATION_USER_DATA, role: 'ambient-crowd' };
  mesh.raycast = NOOP_RAYCAST;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.count = 0;
  mesh.visible = false;
  return { mesh, shirtAttr, pantsAttr, accentAttr, phaseAttr, capacity: safeCap };
}

function pointInPolygonXZ(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, zi = poly[i].z;
    const xj = poly[j].x, zj = poly[j].z;
    const intersect = ((zi > z) !== (zj > z)) && (x < ((xj - xi) * (z - zi)) / ((zj - zi) || 1e-9) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function pickPedestrianRole(rand, zoneKind) {
  const roll = rand();
  if (zoneKind === 'crosswalk') {
    if (roll < 0.35) return 'rush';
    if (roll < 0.80) return 'commute';
    return 'stroll';
  }
  if (zoneKind === 'sidewalk') {
    if (roll < 0.20) return 'rush';
    if (roll < 0.65) return 'commute';
    return 'stroll';
  }
  if (roll < 0.08) return 'rush';
  if (roll < 0.32) return 'commute';
  return 'stroll';
}

function createPedestrianMotionAndLook(rand, color, zoneKind, isMoving) {
  const role = pickPedestrianRole(rand, zoneKind);
  let strideFreq = 4.4;
  let walkAmp = 0;
  let speedScale = 1.0;
  if (role === 'stroll') {
    strideFreq = 3.3 + rand() * 0.5;
    walkAmp = isMoving ? 0.72 + rand() * 0.14 : 0;
    speedScale = 0.82 + rand() * 0.16;
  } else if (role === 'commute') {
    strideFreq = 4.2 + rand() * 0.5;
    walkAmp = isMoving ? 0.92 + rand() * 0.14 : 0;
    speedScale = 1.05 + rand() * 0.18;
  } else {
    strideFreq = 5.2 + rand() * 0.7;
    walkAmp = isMoving ? 1.08 + rand() * 0.14 : 0;
    speedScale = 1.32 + rand() * 0.25;
  }

  const shirt = SHIRT_PALETTE_RGB[Math.floor(rand() * SHIRT_PALETTE_RGB.length)];
  const pants = PANTS_PALETTE_RGB[Math.floor(rand() * PANTS_PALETTE_RGB.length)];
  const skin = SKIN_PALETTE_RGB[Math.floor(rand() * SKIN_PALETTE_RGB.length)];
  const hairShade = HAIR_PALETTE_SHADES[Math.floor(rand() * HAIR_PALETTE_SHADES.length)];

  return {
    role,
    strideFreq,
    walkAmp,
    speedScale,
    hasUmbrella: rand() < 0.82,
    scale: 0.92 + rand() * 0.16,
    phase: rand() * Math.PI * 2,
    shirt,
    pants,
    skin,
    hairShade,
  };
}

function generateCrowdAgents(plazaZones, preset, seed) {
  const agents = [];
  const rand = mulberry32(seed ^ 0x9e3779b9);
  const color = new THREE.Color();

  for (let zi = 0; zi < plazaZones.length; zi++) {
    const zone = plazaZones[zi];
    if (!zone || typeof zone !== 'object') continue;
    const kind = zone.kind ?? 'plaza';
    const fallbackY = Number.isFinite(zone.y) ? zone.y : 0;

    let baseCount = Number.isFinite(zone.count) ? Math.round(zone.count) : null;
    const density = Number.isFinite(zone.density) ? zone.density : 1.0;

    // Mode 1: Crosswalk / promenade / sidewalk polyline strip
    if (Array.isArray(zone.points) && zone.points.length >= 2) {
      const pts = zone.points.map(p => parsePoint3(p, fallbackY)).filter(Boolean);
      if (pts.length < 2) continue;
      const lane = buildLaneRecord(pts, { id: zone.id ?? `zone-${zi}`, isBridge: false });
      if (!lane) continue;
      const stripWidth = Number.isFinite(zone.width) ? zone.width : (kind === 'crosswalk' ? 4.5 : 5.0);
      const target = Math.max(2, Math.round((baseCount ?? Math.ceil((lane.totalLength / 6.5) * density)) * preset.crowdScale));
      const pos = new THREE.Vector3();
      const dir = new THREE.Vector3();
      for (let i = 0; i < target && agents.length < preset.maxPedestrians; i++) {
        const along = ((i + rand() * 0.85) / target) * lane.totalLength;
        sampleLaneAt(lane, along, pos, dir);
        const lateral = (rand() - 0.5) * stripWidth;
        const rx = -dir.z;
        const rz = dir.x;
        const isMoving = kind === 'crosswalk' ? true : rand() < 0.72;
        const look = createPedestrianMotionAndLook(rand, color, kind, isMoving);
        const speed = isMoving ? (0.95 + rand() * 0.35) * look.speedScale * (rand() < 0.5 ? 1 : -1) : 0;
        agents.push({
          mode: 'lane',
          lane,
          baseDist: along,
          lateral,
          speed,
          x: pos.x + rx * lateral,
          y: pos.y,
          z: pos.z + rz * lateral,
          heading: Math.atan2(dir.x, dir.z) + (speed < 0 ? Math.PI : 0),
          ...look,
        });
      }
      continue;
    }

    // Mode 2: Polygon plaza zone
    if (Array.isArray(zone.polygon) && zone.polygon.length >= 3) {
      const poly = zone.polygon.map(p => parsePoint3(p, fallbackY)).filter(Boolean);
      if (poly.length < 3) continue;
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, sumY = 0;
      for (const p of poly) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
        sumY += p.y;
      }
      const avgY = sumY / poly.length;
      const areaApprox = Math.max(25, (maxX - minX) * (maxZ - minZ) * 0.6);
      const target = Math.max(4, Math.round((baseCount ?? Math.min(80, Math.ceil(areaApprox / 42 * density))) * preset.crowdScale));
      let placed = 0;
      let attempts = 0;
      while (placed < target && attempts < target * 8 && agents.length < preset.maxPedestrians) {
        attempts++;
        const x = minX + rand() * (maxX - minX);
        const z = minZ + rand() * (maxZ - minZ);
        if (!pointInPolygonXZ(x, z, poly)) continue;
        const heading = rand() * Math.PI * 2;
        const isMoving = rand() < 0.55;
        const look = createPedestrianMotionAndLook(rand, color, kind, isMoving);
        agents.push({
          mode: 'orbit',
          cx: x, cy: avgY, cz: z,
          orbitRadius: isMoving ? 1.4 + rand() * 2.2 : 0,
          orbitSpeed: isMoving ? (0.28 + rand() * 0.22) * look.speedScale * (rand() < 0.5 ? 1 : -1) : 0,
          orbitAngle0: heading,
          x, y: avgY, z,
          heading,
          ...look,
        });
        placed++;
      }
      continue;
    }

    // Mode 3: Center + radius / width+depth plaza zone (grouped into natural micro-clusters)
    const center = parsePoint3(zone.center ?? zone, fallbackY);
    if (!center) continue;
    const radius = Number.isFinite(zone.radius) ? Math.max(2, zone.radius) : 18;
    const rxSpan = Number.isFinite(zone.width) ? zone.width * 0.5 : radius;
    const rzSpan = Number.isFinite(zone.depth) ? zone.depth * 0.5 : radius;
    const areaApprox = Math.max(25, Math.PI * rxSpan * rzSpan);
    const target = Math.max(4, Math.round((baseCount ?? Math.min(72, Math.ceil(areaApprox / 38 * density))) * preset.crowdScale));

    // Create small social cluster anchors inside the plaza so crowds look organic, not uniform noise.
    const clusterCount = Math.max(2, Math.ceil(target / 4));
    const clusters = [];
    for (let c = 0; c < clusterCount; c++) {
      const angle = rand() * Math.PI * 2;
      const r = Math.sqrt(rand()) * 0.85;
      clusters.push({
        x: center.x + Math.cos(angle) * rxSpan * r,
        y: center.y,
        z: center.z + Math.sin(angle) * rzSpan * r,
      });
    }

    for (let i = 0; i < target && agents.length < preset.maxPedestrians; i++) {
      const anchor = clusters[i % clusters.length];
      const jitterAngle = rand() * Math.PI * 2;
      const jitterR = 0.55 + rand() * 2.1;
      const x = anchor.x + Math.cos(jitterAngle) * jitterR;
      const z = anchor.z + Math.sin(jitterAngle) * jitterR;
      const isMoving = kind === 'riverside' ? rand() < 0.68 : rand() < 0.50;
      const heading = isMoving ? rand() * Math.PI * 2 : Math.atan2(anchor.x - x, anchor.z - z);
      const look = createPedestrianMotionAndLook(rand, color, kind, isMoving);
      agents.push({
        mode: 'orbit',
        cx: x, cy: center.y, cz: z,
        orbitRadius: isMoving ? 1.2 + rand() * 2.6 : 0,
        orbitSpeed: isMoving ? (0.26 + rand() * 0.22) * look.speedScale * (rand() < 0.5 ? 1 : -1) : 0,
        orbitAngle0: heading,
        x, y: center.y, z,
        heading,
        ...look,
      });
    }
  }

  return agents;
}

const _proxGrid = new Map();
const _proxActiveKeys = [];
const _proxBucketPool = [];
const _proxSamplePos = new THREE.Vector3();
const _proxSampleDir = new THREE.Vector3();
const PROX_CELL = 10;
const PROX_BIAS = 16384;
const PROX_STRIDE = 32768;
const PROX_LIMIT = 16000;

function generateVehicleAgents(lanes, preset, seed) {
  const vehicles = [];
  const minLaneSpacing = 18;
  // Reset reusable 31-bit SMI spatial hash grid (exact 3x3 parity with dx*dx + dz*dz < 100).
  for (let i = 0; i < _proxActiveKeys.length; i++) {
    const key = _proxActiveKeys[i];
    const b = _proxGrid.get(key);
    if (b) { b.length = 0; _proxBucketPool.push(b); _proxGrid.delete(key); }
  }
  _proxActiveKeys.length = 0;
  let fallbackPlaced = null;
  const samplePos = _proxSamplePos;
  const sampleDir = _proxSampleDir;

  // Prioritize bridge lanes first in O(N) without sorting the full lanes array.
  let hasNonBridgeBeforeBridge = false;
  let seenNonBridge = false;
  for (let i = 0; i < lanes.length; i++) {
    if (lanes[i].isBridge) {
      if (seenNonBridge) { hasNonBridgeBeforeBridge = true; break; }
    } else {
      seenNonBridge = true;
    }
  }
  let orderedLanes = lanes;
  if (hasNonBridgeBeforeBridge) {
    orderedLanes = [];
    for (let i = 0; i < lanes.length; i++) if (lanes[i].isBridge) orderedLanes.push(lanes[i]);
    for (let i = 0; i < lanes.length; i++) if (!lanes[i].isBridge) orderedLanes.push(lanes[i]);
  }

  for (let li = 0; li < orderedLanes.length; li++) {
    const lane = orderedLanes[li];
    if (vehicles.length >= preset.maxVehicles) break;
    if (lane.totalLength < 14) continue;
    const laneRand = mulberry32(hashString(lane.id, seed));
    const baseSpacing = lane.isBridge ? preset.bridgeSpacing : preset.roadSpacing;
    const effectiveSpacing = Math.max(minLaneSpacing, baseSpacing / Math.max(0.25, lane.densityMultiplier));
    const rawCount = Math.floor(lane.totalLength / effectiveSpacing);
    // Avoid forcing a vehicle onto every short ramp segment; sample probabilistically instead.
    const count = rawCount > 0 ? rawCount : (laneRand() < (lane.totalLength / effectiveSpacing) ? 1 : 0);
    if (count <= 0) continue;
    const step = lane.totalLength / count;
    const maxJitter = Math.max(0, Math.min((step - minLaneSpacing) * 0.38, 4.5));
    // Uniform per-lane cruise speed prevents faster vehicles from bunching/overlapping slower ones.
    const laneCruiseSpeed = (10.2 + laneRand() * 3.4) * lane.speedMultiplier;

    for (let i = 0; i < count && vehicles.length < preset.maxVehicles; i++) {
      const roll = laneRand();
      // Realistic Changsha urban mix: ~14% city bus, ~22% taxi, ~64% modern private sedan.
      let type = 'sedan';
      if (roll < 0.14) type = 'bus';
      else if (roll < 0.36) type = 'taxi';

      const spec = VEHICLE_ARCHETYPES[type];
      const palette = type === 'bus' ? BUS_PAINTS_RGB : type === 'taxi' ? TAXI_PAINTS_RGB : SEDAN_PAINTS_RGB;
      const paint = palette[Math.floor(laneRand() * palette.length)];

      const jitter = maxJitter > 0 ? (laneRand() - 0.5) * 2 * maxJitter : 0;
      const initialOffset = positiveMod((i + 0.5) * step + jitter, lane.totalLength);

      // Spatial proximity check prevents overlapping vehicles across adjacent curved ramp stubs.
      sampleLaneAt(lane, initialOffset, samplePos, sampleDir);
      const sx = samplePos.x, sy = samplePos.y, sz = samplePos.z;
      const cx = Math.floor(sx / PROX_CELL);
      const cz = Math.floor(sz / PROX_CELL);
      let tooClose = false;
      const inRange = cx > -PROX_LIMIT && cx < PROX_LIMIT && cz > -PROX_LIMIT && cz < PROX_LIMIT;
      if (inRange) {
        for (let ox = -1; ox <= 1 && !tooClose; ox++) {
          const rowBase = (cx + ox + PROX_BIAS) * PROX_STRIDE;
          for (let oz = -1; oz <= 1; oz++) {
            const bucket = _proxGrid.get(rowBase + (cz + oz + PROX_BIAS));
            if (!bucket) continue;
            for (let k = 0; k < bucket.length; k += 3) {
              const dx = sx - bucket[k];
              const dy = sy - bucket[k + 1];
              const dz = sz - bucket[k + 2];
              if (dx * dx + dz * dz < 100 && Math.abs(dy) < 3.5) {
                tooClose = true;
                break;
              }
            }
            if (tooClose) break;
          }
        }
      }
      if (!tooClose && fallbackPlaced) {
        for (let k = 0; k < fallbackPlaced.length; k += 3) {
          const dx = sx - fallbackPlaced[k];
          const dy = sy - fallbackPlaced[k + 1];
          const dz = sz - fallbackPlaced[k + 2];
          if (dx * dx + dz * dz < 100 && Math.abs(dy) < 3.5) {
            tooClose = true;
            break;
          }
        }
      }
      if (tooClose) continue;
      if (inRange) {
        const key = (cx + PROX_BIAS) * PROX_STRIDE + (cz + PROX_BIAS);
        let bucket = _proxGrid.get(key);
        if (!bucket) {
          bucket = _proxBucketPool.length ? _proxBucketPool.pop() : [];
          _proxGrid.set(key, bucket);
          _proxActiveKeys.push(key);
        }
        bucket.push(sx, sy, sz);
      } else {
        if (!fallbackPlaced) fallbackPlaced = [];
        fallbackPlaced.push(sx, sy, sz);
      }

      vehicles.push({
        lane,
        type,
        modelIndex: spec.index,
        initialOffset,
        speed: laneCruiseSpeed,
        paint,
      });
    }
  }

  for (let i = 0; i < _proxActiveKeys.length; i++) {
    const key = _proxActiveKeys[i];
    const b = _proxGrid.get(key);
    if (b) { b.length = 0; _proxBucketPool.push(b); _proxGrid.delete(key); }
  }
  _proxActiveKeys.length = 0;

  return vehicles;
}

export function createAmbientCityLifeLayer({
  roadPolylines = [],
  plazaZones = [],
  bridgeLanes = [],
  qualityTier = 'high',
  deterministicSeed = 20261214,
  nearCutoff = 360,
  nearFadeWidth = 40,
  farCutoff = 1500,
  farFadeWidth = 120,
  crowdNearCutoff = null,
  crowdFarCutoff = null,
} = {}) {
  let tier = Object.hasOwn(AMBIENT_QUALITY_PRESETS, qualityTier) ? qualityTier : 'high';
  let preset = AMBIENT_QUALITY_PRESETS[tier];
  let seed = Number.isFinite(deterministicSeed) ? (deterministicSeed >>> 0) : 20261214;

  const effectiveNear = Math.max(0, Number.isFinite(nearCutoff) ? nearCutoff : 360);
  const effectiveNearFade = Math.max(0, Number.isFinite(nearFadeWidth) ? nearFadeWidth : 40);
  const effectiveFar = Math.max(effectiveNear + 1, Number.isFinite(farCutoff) ? farCutoff : 1500);
  const effectiveFarFade = Math.max(0, Number.isFinite(farFadeWidth) ? farFadeWidth : 120);
  const effectiveCrowdNear = Math.max(0, Number.isFinite(crowdNearCutoff) ? crowdNearCutoff : effectiveNear);
  const effectiveCrowdFar = Math.max(effectiveCrowdNear + 1, Number.isFinite(crowdFarCutoff) ? crowdFarCutoff : effectiveFar);

  function compileLanes(nextRoads, nextBridges) {
    const out = [];
    for (let i = 0; i < nextBridges.length; i++) {
      const expanded = expandPolylineToLanes(nextBridges[i], i, true);
      for (let j = 0; j < expanded.length; j++) out.push(expanded[j]);
    }
    for (let i = 0; i < nextRoads.length; i++) {
      const expanded = expandPolylineToLanes(nextRoads[i], i, false);
      for (let j = 0; j < expanded.length; j++) out.push(expanded[j]);
    }
    return out;
  }

  let lanes = compileLanes(roadPolylines, bridgeLanes);
  let vehicles = generateVehicleAgents(lanes, preset, seed);
  let pedestrians = generateCrowdAgents(plazaZones, preset, seed);

  const vehicleUniforms = {
    uNightFactor: { value: 0 },
    uHeadlightIntensity: { value: LAMP_HDR_INTENSITY.headlightDay },
    uTaillightIntensity: { value: LAMP_HDR_INTENSITY.taillightDay },
    uSignIntensity: { value: LAMP_HDR_INTENSITY.signDay },
  };
  const crowdUniforms = {
    uCrowdTime: { value: 0 },
  };

  const root = new THREE.Group();
  root.name = 'ambient-city-life';
  root.userData = { ...AMBIENT_DECORATION_USER_DATA, qualityTier: tier, deterministicSeed: seed };
  root.raycast = NOOP_RAYCAST;

  let vehicleBatch = createVehicleInstancedMesh(Math.max(1, vehicles.length), vehicleUniforms);
  let crowdBatch = createCrowdInstancedMesh(Math.max(1, pedestrians.length), crowdUniforms);
  root.add(vehicleBatch.mesh, crowdBatch.mesh);

  const breakdown = { bus: 0, taxi: 0, sedan: 0 };
  function refreshBreakdown() {
    breakdown.bus = 0;
    breakdown.taxi = 0;
    breakdown.sedan = 0;
    for (let i = 0; i < vehicles.length; i++) breakdown[vehicles[i].type]++;
  }
  refreshBreakdown();

  function updateRoads({
    roadPolylines: nextRoads = [],
    bridgeLanes: nextBridges = [],
    plazaZones: nextPlazas = null,
    qualityTier: nextTier = tier,
    deterministicSeed: nextSeed = seed,
  } = {}) {
    if (disposed) return;
    tier = Object.hasOwn(AMBIENT_QUALITY_PRESETS, nextTier) ? nextTier : tier;
    preset = AMBIENT_QUALITY_PRESETS[tier];
    seed = Number.isFinite(nextSeed) ? (nextSeed >>> 0) : seed;
    root.userData.qualityTier = tier;
    root.userData.deterministicSeed = seed;

    lanes = compileLanes(nextRoads, nextBridges);
    vehicles = generateVehicleAgents(lanes, preset, seed);
    refreshBreakdown();
    if (vehicles.length > vehicleBatch.capacity) {
      root.remove(vehicleBatch.mesh);
      vehicleBatch.mesh.geometry.dispose();
      vehicleBatch.mesh.material.dispose();
      vehicleBatch.mesh.dispose();
      vehicleBatch = createVehicleInstancedMesh(Math.max(vehicles.length, preset.maxVehicles), vehicleUniforms);
      root.add(vehicleBatch.mesh);
    } else {
      vehicleBatch.mesh.count = 0;
      vehicleBatch.mesh.visible = false;
    }
    visibleVehicles = 0;

    if (nextPlazas !== null) {
      pedestrians = generateCrowdAgents(nextPlazas, preset, seed);
      if (pedestrians.length > crowdBatch.capacity) {
        root.remove(crowdBatch.mesh);
        crowdBatch.mesh.geometry.dispose();
        crowdBatch.mesh.material.dispose();
        crowdBatch.mesh.dispose();
        crowdBatch = createCrowdInstancedMesh(Math.max(pedestrians.length, preset.maxPedestrians), crowdUniforms);
        root.add(crowdBatch.mesh);
      } else {
        crowdBatch.mesh.count = 0;
        crowdBatch.mesh.visible = false;
      }
      visiblePedestrians = 0;
      umbrellaPedestrians = 0;
    }
  }

  // Scratch math objects (zero per-frame heap allocations).
  const tmpPos = new THREE.Vector3();
  const tmpDir = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpScale = new THREE.Vector3();
  const tmpMatrix = new THREE.Matrix4();
  const upAxis = new THREE.Vector3(0, 1, 0);
  const lookMatrix = new THREE.Matrix4();
  const origin = new THREE.Vector3(0, 0, 0);

  let simTime = 0;
  let walkPhase = 0;
  let frozenTime = null;
  let nightFactor = 0;
  let rainFactor = 0;
  let visibleVehicles = 0;
  let visiblePedestrians = 0;
  let umbrellaPedestrians = 0;
  let disposed = false;

  function distanceScale(dist, minD, nearFade, maxD, farFade) {
    if (dist <= minD || dist >= maxD) return 0;
    const inFade = nearFade > 0 ? smoothstep(minD, minD + nearFade, dist) : 1;
    const outFade = farFade > 0 ? (1 - smoothstep(maxD - farFade, maxD, dist)) : 1;
    return inFade * outFade;
  }

  function update(dt = 0, frameContext = {}) {
    if (disposed) {
      return {
        visibleVehicles: 0,
        visiblePedestrians: 0,
        totalVehicles: 0,
        totalPedestrians: 0,
        drawCalls: 0,
        vehicleDrawCalls: 0,
        crowdDrawCalls: 0,
        simTime,
        nightFactor,
      };
    }

    nightFactor = resolveNightFactor(frameContext);
    rainFactor = resolveRainFactor(frameContext);
    const isRaining = rainFactor > 0.15;
    const rainSpeedBoost = isRaining ? 1.10 : 1.0;

    if (Number.isFinite(frameContext?.deterministicTime)) {
      simTime = frameContext.deterministicTime;
      walkPhase = simTime;
    } else if (frozenTime !== null) {
      simTime = frozenTime;
      walkPhase = frozenTime;
    } else {
      const stepDt = (Number.isFinite(dt) && dt > 0) ? dt : 0;
      simTime += stepDt;
      walkPhase += stepDt * rainSpeedBoost;
    }

    const lamps = computeLampHdrIntensities(nightFactor, rainFactor);
    vehicleUniforms.uNightFactor.value = nightFactor;
    vehicleUniforms.uHeadlightIntensity.value = lamps.headlight;
    vehicleUniforms.uTaillightIntensity.value = lamps.taillight;
    vehicleUniforms.uSignIntensity.value = lamps.sign;
    crowdUniforms.uCrowdTime.value = walkPhase;

    const viewer = extractViewerXZ(frameContext);
    const vMesh = vehicleBatch.mesh;
    const cMesh = crowdBatch.mesh;
    if (!viewer) {
      vMesh.count = 0;
      vMesh.visible = false;
      cMesh.count = 0;
      cMesh.visible = false;
      visibleVehicles = 0;
      visiblePedestrians = 0;
      umbrellaPedestrians = 0;
      return {
        visibleVehicles: 0,
        visiblePedestrians: 0,
        umbrellaPedestrians: 0,
        totalVehicles: vehicles.length,
        totalPedestrians: pedestrians.length,
        drawCalls: 0,
        vehicleDrawCalls: 0,
        crowdDrawCalls: 0,
        simTime,
        nightFactor,
        rainFactor,
      };
    }

    const modelArr = vehicleBatch.modelAttr.array;
    const paintArr = vehicleBatch.paintAttr.array;

    let vCount = 0;
    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      const distAlong = v.initialOffset + v.speed * simTime;
      sampleLaneAt(v.lane, distAlong, tmpPos, tmpDir);

      const d = Math.hypot(tmpPos.x - viewer.x, tmpPos.z - viewer.z);
      const fade = distanceScale(d, effectiveNear, effectiveNearFade, effectiveFar, effectiveFarFade);
      if (fade <= 0) continue;

      // Align +Z forward of vehicle with tmpDir, keeping Y up.
      lookMatrix.lookAt(tmpDir, origin, upAxis);
      tmpQuat.setFromRotationMatrix(lookMatrix);
      const s = 0.25 + 0.75 * fade;
      tmpScale.set(s, s, s);
      tmpMatrix.compose(tmpPos, tmpQuat, tmpScale);

      vMesh.setMatrixAt(vCount, tmpMatrix);
      modelArr[vCount] = v.modelIndex;
      const p3 = vCount * 3;
      paintArr[p3] = v.paint[0];
      paintArr[p3 + 1] = v.paint[1];
      paintArr[p3 + 2] = v.paint[2];
      vCount++;
    }

    vMesh.count = vCount;
    vMesh.visible = vCount > 0;
    vMesh.instanceMatrix.needsUpdate = true;
    vehicleBatch.modelAttr.needsUpdate = true;
    vehicleBatch.paintAttr.needsUpdate = true;
    visibleVehicles = vCount;

    const shirtArr = crowdBatch.shirtAttr.array;
    const pantsArr = crowdBatch.pantsAttr.array;
    const accentArr = crowdBatch.accentAttr.array;
    const phaseArr = crowdBatch.phaseAttr.array;

    let cCount = 0;
    let uCount = 0;
    for (let i = 0; i < pedestrians.length; i++) {
      const p = pedestrians[i];
      let px = p.x;
      let py = p.y;
      let pz = p.z;
      let heading = p.heading;

      if (p.mode === 'lane' && p.speed !== 0) {
        const along = p.baseDist + p.speed * walkPhase;
        sampleLaneAt(p.lane, along, tmpPos, tmpDir);
        const rx = -tmpDir.z;
        const rz = tmpDir.x;
        px = tmpPos.x + rx * p.lateral;
        py = tmpPos.y;
        pz = tmpPos.z + rz * p.lateral;
        heading = Math.atan2(tmpDir.x, tmpDir.z) + (p.speed < 0 ? Math.PI : 0);
      } else if (p.mode === 'orbit' && p.orbitRadius > 0) {
        const angle = p.orbitAngle0 + p.orbitSpeed * walkPhase;
        px = p.cx + Math.cos(angle) * p.orbitRadius;
        py = p.cy;
        pz = p.cz + Math.sin(angle) * p.orbitRadius;
        const tangentX = -Math.sin(angle) * Math.sign(p.orbitSpeed);
        const tangentZ = Math.cos(angle) * Math.sign(p.orbitSpeed);
        heading = Math.atan2(tangentX, tangentZ);
      }

      const d = Math.hypot(px - viewer.x, pz - viewer.z);
      const fade = distanceScale(d, effectiveCrowdNear, effectiveNearFade, effectiveCrowdFar, effectiveFarFade);
      if (fade <= 0) continue;

      tmpPos.set(px, py, pz);
      tmpQuat.setFromAxisAngle(upAxis, heading);
      const s = p.scale * (0.25 + 0.75 * fade);
      tmpScale.set(s, s, s);
      tmpMatrix.compose(tmpPos, tmpQuat, tmpScale);

      cMesh.setMatrixAt(cCount, tmpMatrix);
      const i3 = cCount * 3;
      shirtArr[i3] = p.shirt[0];
      shirtArr[i3 + 1] = p.shirt[1];
      shirtArr[i3 + 2] = p.shirt[2];
      pantsArr[i3] = p.pants[0];
      pantsArr[i3 + 1] = p.pants[1];
      pantsArr[i3 + 2] = p.pants[2];
      const i4 = cCount * 4;
      accentArr[i4] = p.skin[0];
      accentArr[i4 + 1] = p.skin[1];
      accentArr[i4 + 2] = p.skin[2];
      accentArr[i4 + 3] = p.hairShade;
      const umbrellaActive = isRaining && p.hasUmbrella ? 1.0 : 0.0;
      if (umbrellaActive > 0.5) uCount++;
      phaseArr[i4] = p.phase;
      phaseArr[i4 + 1] = p.walkAmp;
      phaseArr[i4 + 2] = p.strideFreq;
      phaseArr[i4 + 3] = umbrellaActive;
      cCount++;
    }

    cMesh.count = cCount;
    cMesh.visible = cCount > 0;
    cMesh.instanceMatrix.needsUpdate = true;
    crowdBatch.shirtAttr.needsUpdate = true;
    crowdBatch.pantsAttr.needsUpdate = true;
    crowdBatch.accentAttr.needsUpdate = true;
    crowdBatch.phaseAttr.needsUpdate = true;
    visiblePedestrians = cCount;
    umbrellaPedestrians = uCount;

    const vehicleDrawCalls = vMesh.visible ? 1 : 0;
    const crowdDrawCalls = cMesh.visible ? 1 : 0;
    return {
      visibleVehicles,
      visiblePedestrians,
      umbrellaPedestrians,
      totalVehicles: vehicles.length,
      totalPedestrians: pedestrians.length,
      drawCalls: vehicleDrawCalls + crowdDrawCalls,
      vehicleDrawCalls,
      crowdDrawCalls,
      simTime,
      nightFactor,
      rainFactor,
    };
  }

  function setDeterministicTime(t) {
    if (t === null || t === undefined) {
      frozenTime = null;
      return;
    }
    if (!Number.isFinite(t)) {
      throw new RangeError('setDeterministicTime expects a finite number or null');
    }
    frozenTime = t;
    simTime = t;
    walkPhase = t;
  }

  function getStats() {
    const vehicleDrawCalls = !disposed && vehicleBatch.mesh.visible && vehicleBatch.mesh.count > 0 ? 1 : 0;
    const crowdDrawCalls = !disposed && crowdBatch.mesh.visible && crowdBatch.mesh.count > 0 ? 1 : 0;
    return {
      qualityTier: tier,
      deterministicSeed: seed,
      maxDrawCalls: 2,
      drawCalls: vehicleDrawCalls + crowdDrawCalls,
      vehicleDrawCalls,
      crowdDrawCalls,
      totalVehicles: vehicles.length,
      visibleVehicles,
      vehicleBreakdown: { ...breakdown },
      totalPedestrians: pedestrians.length,
      visiblePedestrians,
      umbrellaPedestrians,
      nearCutoff: effectiveNear,
      farCutoff: effectiveFar,
      crowdNearCutoff: effectiveCrowdNear,
      crowdFarCutoff: effectiveCrowdFar,
      simTime,
      frozenTime,
      nightFactor,
      rainFactor,
      headlightIntensity: vehicleUniforms.uHeadlightIntensity.value,
      taillightIntensity: vehicleUniforms.uTaillightIntensity.value,
      signIntensity: vehicleUniforms.uSignIntensity.value,
      disposed,
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const mesh of [vehicleBatch.mesh, crowdBatch.mesh]) {
      mesh.count = 0;
      mesh.visible = false;
      mesh.geometry.dispose();
      mesh.material.dispose();
      mesh.dispose();
    }
    root.clear();
    lanes.length = 0;
    vehicles.length = 0;
    pedestrians.length = 0;
    visibleVehicles = 0;
    visiblePedestrians = 0;
  }

  return {
    root,
    get vehicleMesh() { return vehicleBatch.mesh; },
    get crowdMesh() { return crowdBatch.mesh; },
    update,
    updateRoads,
    setDeterministicTime,
    getDeterministicTime: () => frozenTime,
    getStats,
    getEvidence: getStats,
    dispose,
  };
}
