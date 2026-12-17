import * as THREE from 'three';
import { catenaryOrdinate } from './arch-bridges.mjs';
import { resolveBridgeNightProgram, sampleBridgeNightState } from './bridge-night-program.mjs';
import { clamp } from './util/geom.mjs';

export const BRIDGE_VOXEL_USER_DATA = Object.freeze({
  decorative: true,
  decorativeVisual: true,
  estimated: true,
  derivedFrom: 'bridge-spans',
});

export const BRIDGE_LAMP_HDR_EMISSIVE = 4.5;

export const BRIDGE_QUALITY_PRESETS = Object.freeze({
  high: Object.freeze({
    curbSegmentLength: 4,
    postSpacing: 2.5,
    midRail: true,
    ribSegmentLength: 3.2,
    minRibSegments: 12,
    maxRibs: 3,
    spandrelColumns: true,
    spandrelCapitals: true,
    pierCapSteps: 3,
    pierCorbels: true,
    lampSpacing: 22,
  }),
  medium: Object.freeze({
    curbSegmentLength: 6,
    postSpacing: 3.6,
    midRail: true,
    ribSegmentLength: 4.8,
    minRibSegments: 10,
    maxRibs: 3,
    spandrelColumns: true,
    spandrelCapitals: false,
    pierCapSteps: 3,
    pierCorbels: false,
    lampSpacing: 32,
  }),
  low: Object.freeze({
    curbSegmentLength: 8,
    postSpacing: 5.2,
    midRail: false,
    ribSegmentLength: 6.5,
    minRibSegments: 8,
    maxRibs: 2,
    spandrelColumns: false,
    spandrelCapitals: false,
    pierCapSteps: 2,
    pierCorbels: false,
    lampSpacing: 44,
  }),
});

const NOOP_RAYCAST = () => {};

const COLORS = Object.freeze({
  curb: new THREE.Color(0xe6e0d5),
  railTop: new THREE.Color(0xf7f3eb),
  railMid: new THREE.Color(0xefeae0),
  post: new THREE.Color(0xf3efe6),
  endPillar: new THREE.Color(0xf8f5ee),
  archRibOuter: new THREE.Color(0xf1ece2),
  archRibInner: new THREE.Color(0xe6e0d4),
  spandrel: new THREE.Color(0xe9e3d7),
  pierCapTop: new THREE.Color(0xefeae0),
  pierCapMid: new THREE.Color(0xe3ddd0),
  pierCapLow: new THREE.Color(0xd7d0c2),
  pierCorbel: new THREE.Color(0xebe5d9),
  poleBase: new THREE.Color(0x363f4a),
  poleShaft: new THREE.Color(0x434d5a),
  poleArm: new THREE.Color(0x4c5766),
  poleHood: new THREE.Color(0x3a434f),
  lampDay: new THREE.Color(0xece9df),
  lampNight: new THREE.Color(0xfff1d6),
  lampEmissive: new THREE.Color(0xffd79a),
});

const UP = new THREE.Vector3(0, 1, 0);
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _mat = new THREE.Matrix4();
const _basis = new THREE.Matrix4();
const _xAxis = new THREE.Vector3();
const _yAxis = new THREE.Vector3();
const _zAxis = new THREE.Vector3();

function normalizeQualityTier(tier) {
  return tier === 'low' || tier === 'medium' || tier === 'high' ? tier : 'high';
}

function markDecorative(object) {
  object.userData = {
    decorative: BRIDGE_VOXEL_USER_DATA.decorative,
    decorativeVisual: BRIDGE_VOXEL_USER_DATA.decorativeVisual,
    estimated: BRIDGE_VOXEL_USER_DATA.estimated,
    derivedFrom: BRIDGE_VOXEL_USER_DATA.derivedFrom,
  };
  object.raycast = NOOP_RAYCAST;
  return object;
}

function toPoint(raw, fallbackY = 0) {
  if (!raw) return null;
  if (Array.isArray(raw)) {
    const x = Number(raw[0]);
    const y = raw.length >= 3 ? Number(raw[1]) : fallbackY;
    const z = raw.length >= 3 ? Number(raw[2]) : Number(raw[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
    return { x, y, z };
  }
  const x = Number(raw.x);
  const y = raw.y != null ? Number(raw.y) : fallbackY;
  const z = Number(raw.z);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  return { x, y, z };
}

function normalizeSpan(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const fallbackY = Number.isFinite(raw.deckY)
    ? raw.deckY
    : Number.isFinite(raw.deckHeight)
      ? raw.deckHeight
      : Number.isFinite(raw.y)
        ? raw.y
        : 0;

  let points = [];
  if (Array.isArray(raw.points) && raw.points.length >= 2) {
    points = raw.points.map((pt) => toPoint(pt, fallbackY)).filter(Boolean);
  } else {
    const start = toPoint(raw.start ?? raw.fromPoint ?? raw.a, fallbackY);
    const end = toPoint(raw.end ?? raw.toPoint ?? raw.b, fallbackY);
    if (start && end) points = [start, end];
  }
  if (points.length < 2) return null;

  const cumLen = [0];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    cumLen.push(cumLen[i - 1] + Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z));
  }
  const length = cumLen[cumLen.length - 1];
  if (!(length > 0.5)) return null;

  const width = Number.isFinite(raw.width) && raw.width > 2
    ? raw.width
    : Number.isFinite(raw.deckWidth) && raw.deckWidth > 2
      ? raw.deckWidth
      : 16;
  const deckDepth = Number.isFinite(raw.deckDepth) && raw.deckDepth > 0 ? raw.deckDepth : 0.65;
  const crownDrop = Number.isFinite(raw.crownDrop) && raw.crownDrop >= 0 ? raw.crownDrop : 0.45;
  const coefficient = Number.isFinite(raw.coefficient) && raw.coefficient > 1 && raw.coefficient <= 20
    ? raw.coefficient
    : 2.24;
  const defaultRise = clamp(length * 0.105, 1.2, 8.5);
  const rise = Number.isFinite(raw.rise) && raw.rise > 0 ? raw.rise : defaultRise;
  const leftRise = Number.isFinite(raw.leftRise) && raw.leftRise > 0
    ? raw.leftRise
    : Number.isFinite(raw.springDropStart) && raw.springDropStart > 0
      ? raw.springDropStart
      : rise;
  const rightRise = Number.isFinite(raw.rightRise) && raw.rightRise > 0
    ? raw.rightRise
    : Number.isFinite(raw.springDropEnd) && raw.springDropEnd > 0
      ? raw.springDropEnd
      : rise;

  const halfWidth = width * 0.5;
  let ribOffsets;
  if (Array.isArray(raw.ribOffsets) && raw.ribOffsets.length >= 2 && raw.ribOffsets.every(Number.isFinite)) {
    ribOffsets = [...raw.ribOffsets].sort((a, b) => a - b);
  } else {
    const outer = Math.max(1.2, halfWidth - 0.9);
    ribOffsets = width >= 10 ? [-outer, 0, outer] : [-outer, outer];
  }

  const spandrelCount = Number.isInteger(raw.spandrelCount) && raw.spandrelCount >= 2
    ? raw.spandrelCount
    : 6;

  return {
    points,
    cumLen,
    length,
    width,
    halfWidth,
    deckDepth,
    crownDrop,
    coefficient,
    leftRise,
    rightRise,
    ribOffsets,
    spandrelCount,
  };
}

function sampleSpanAt(span, s) {
  const clamped = clamp(s, 0, span.length);
  const { points, cumLen } = span;
  let lo = 0;
  let hi = cumLen.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cumLen[mid] <= clamped) lo = mid;
    else hi = mid;
  }
  const segLen = cumLen[hi] - cumLen[lo];
  const localT = segLen > 1e-6 ? clamp((clamped - cumLen[lo]) / segLen, 0, 1) : 0;
  const a = points[lo];
  const b = points[hi];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const d3 = Math.hypot(dx, dy, dz) || 1;
  const tx = dx / d3;
  const ty = dy / d3;
  const tz = dz / d3;
  const horiz = Math.hypot(dx, dz) || 1;
  const nx = -dz / horiz;
  const nz = dx / horiz;
  return {
    x: a.x + dx * localT,
    y: a.y + dy * localT,
    z: a.z + dz * localT,
    tx,
    ty,
    tz,
    nx,
    nz,
  };
}

function spanArchRibY(span, deckY, t) {
  const ct = clamp(t, 0, 1);
  const springDrop = span.leftRise + (span.rightRise - span.leftRise) * ct;
  const drop = span.crownDrop + springDrop * (1 - catenaryOrdinate(ct, span.coefficient));
  return deckY - span.deckDepth - drop;
}

function normalizePier(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const center = toPoint(raw.position ?? raw.center ?? raw, raw.top ?? raw.capY ?? raw.y ?? 0);
  if (!center) return null;
  const topY = Number.isFinite(raw.top)
    ? raw.top
    : Number.isFinite(raw.capY)
      ? raw.capY
      : center.y;
  const width = Number.isFinite(raw.width) && raw.width > 1
    ? raw.width
    : Number.isFinite(raw.pierWidth) && raw.pierWidth > 1
      ? raw.pierWidth
      : 16;
  const depth = Number.isFinite(raw.depth) && raw.depth > 0.5
    ? raw.depth
    : Number.isFinite(raw.pierDepth) && raw.pierDepth > 0.5
      ? raw.pierDepth
      : 2.2;

  let nx = Number.isFinite(raw.nx) ? raw.nx : null;
  let nz = Number.isFinite(raw.nz) ? raw.nz : null;
  if (nx == null || nz == null) {
    const yaw = Number.isFinite(raw.yaw) ? raw.yaw : 0;
    nx = Math.cos(yaw);
    nz = -Math.sin(yaw);
  }
  const nLen = Math.hypot(nx, nz) || 1;
  nx /= nLen;
  nz /= nLen;
  const tx = nz;
  const tz = -nx;

  return { x: center.x, y: topY, z: center.z, width, depth, nx, nz, tx, tz };
}

function derivePiersFromSpans(spans) {
  const derived = [];
  const seen = new Set();
  for (const span of spans) {
    const endpoints = [
      { s: 0, rise: span.leftRise },
      { s: span.length, rise: span.rightRise },
    ];
    for (const ep of endpoints) {
      const p = sampleSpanAt(span, ep.s);
      const key = `${Math.round(p.x * 2)}:${Math.round(p.z * 2)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      derived.push({
        x: p.x,
        y: p.y - span.deckDepth - span.crownDrop - ep.rise,
        z: p.z,
        width: span.width,
        depth: 2.2,
        nx: p.nx,
        nz: p.nz,
        tx: p.tx,
        tz: p.tz,
      });
    }
  }
  return derived;
}

function pushAlignedBox(bucket, cx, cy, cz, dirX, dirY, dirZ, sx, sy, sz, color) {
  const len = Math.hypot(dirX, dirY, dirZ);
  if (!(len > 1e-6)) return;
  _zAxis.set(dirX / len, dirY / len, dirZ / len);
  if (Math.abs(_zAxis.y) > 0.995) {
    _xAxis.set(1, 0, 0);
  } else {
    _xAxis.crossVectors(UP, _zAxis).normalize();
  }
  _yAxis.crossVectors(_zAxis, _xAxis).normalize();
  _basis.makeBasis(_xAxis, _yAxis, _zAxis);
  _quat.setFromRotationMatrix(_basis);
  _pos.set(cx, cy, cz);
  _scale.set(sx, sy, sz);
  _mat.compose(_pos, _quat, _scale);
  bucket.matrices.push(_mat.elements.slice());
  bucket.colors.push(color);
}

function pushSegmentBox(bucket, ax, ay, az, bx, by, bz, width, height, overlap, color) {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const segLen = Math.hypot(dx, dy, dz);
  if (!(segLen > 1e-4)) return;
  pushAlignedBox(
    bucket,
    (ax + bx) * 0.5,
    (ay + by) * 0.5,
    (az + bz) * 0.5,
    dx,
    dy,
    dz,
    width,
    height,
    segLen + overlap,
    color
  );
}

function selectRibOffsets(ribOffsets, maxRibs) {
  if (ribOffsets.length <= maxRibs) return ribOffsets;
  const first = ribOffsets[0];
  const last = ribOffsets[ribOffsets.length - 1];
  if (maxRibs <= 2) return [first, last];
  const mid = ribOffsets[Math.floor(ribOffsets.length / 2)];
  return [first, mid, last];
}

function buildDetailBuckets(spans, piers, qualityTier) {
  const preset = BRIDGE_QUALITY_PRESETS[qualityTier];
  const masonry = { matrices: [], colors: [] };
  const lampPoles = { matrices: [], colors: [] };
  const lampHeads = { matrices: [], colors: [] };
  const counters = {
    guardrails: 0,
    pierCaps: 0,
    archRibs: 0,
    spandrels: 0,
    lamps: 0,
  };

  for (const span of spans) {
    const railOffset = Math.max(0.8, span.halfWidth - 0.24);

    // 1. White voxel anti-collision guardrails, posts & handrails on both sides
    const curbCount = Math.max(1, Math.ceil(span.length / preset.curbSegmentLength));
    const postCount = Math.max(2, Math.ceil(span.length / preset.postSpacing));
    for (const side of [-1, 1]) {
      const lateral = side * railOffset;
      for (let i = 0; i < curbCount; i++) {
        const s0 = (span.length * i) / curbCount;
        const s1 = (span.length * (i + 1)) / curbCount;
        const p0 = sampleSpanAt(span, s0);
        const p1 = sampleSpanAt(span, s1);
        const ax = p0.x + p0.nx * lateral;
        const az = p0.z + p0.nz * lateral;
        const bx = p1.x + p1.nx * lateral;
        const bz = p1.z + p1.nz * lateral;

        // Lower voxel curb barrier
        pushSegmentBox(masonry, ax, p0.y + 0.17, az, bx, p1.y + 0.17, bz, 0.36, 0.34, 0.04, COLORS.curb);
        // Top handrail beam
        pushSegmentBox(masonry, ax, p0.y + 1.06, az, bx, p1.y + 1.06, bz, 0.18, 0.12, 0.04, COLORS.railTop);
        counters.guardrails += 2;
        if (preset.midRail) {
          pushSegmentBox(masonry, ax, p0.y + 0.64, az, bx, p1.y + 0.64, bz, 0.12, 0.09, 0.04, COLORS.railMid);
          counters.guardrails += 1;
        }
      }

      // Voxel railing posts + stronger span-end bollards
      for (let i = 0; i <= postCount; i++) {
        const s = (span.length * i) / postCount;
        const p = sampleSpanAt(span, s);
        const px = p.x + p.nx * lateral;
        const pz = p.z + p.nz * lateral;
        const isEnd = i === 0 || i === postCount;
        if (isEnd) {
          pushAlignedBox(masonry, px, p.y + 0.62, pz, p.tx, 0, p.tz, 0.34, 1.24, 0.34, COLORS.endPillar);
          pushAlignedBox(masonry, px, p.y + 1.28, pz, p.tx, 0, p.tz, 0.42, 0.1, 0.42, COLORS.railTop);
          counters.guardrails += 2;
        } else {
          pushAlignedBox(masonry, px, p.y + 0.56, pz, p.tx, 0, p.tz, 0.16, 1.04, 0.16, COLORS.post);
          counters.guardrails += 1;
        }
      }
    }

    // 2. Authentic two-way curved (double-curvature) arch ribs & open spandrels BELOW deck
    const activeRibs = selectRibOffsets(span.ribOffsets, preset.maxRibs);
    const ribSegments = Math.max(preset.minRibSegments, Math.ceil(span.length / preset.ribSegmentLength));
    for (let r = 0; r < activeRibs.length; r++) {
      const offset = activeRibs[r];
      const isOuter = r === 0 || r === activeRibs.length - 1;
      const ribW = isOuter ? 0.62 : 0.48;
      const ribH = isOuter ? 0.54 : 0.42;
      const ribColor = isOuter ? COLORS.archRibOuter : COLORS.archRibInner;

      for (let i = 0; i < ribSegments; i++) {
        const t0 = i / ribSegments;
        const t1 = (i + 1) / ribSegments;
        const p0 = sampleSpanAt(span, span.length * t0);
        const p1 = sampleSpanAt(span, span.length * t1);
        const y0 = spanArchRibY(span, p0.y, t0);
        const y1 = spanArchRibY(span, p1.y, t1);
        pushSegmentBox(
          masonry,
          p0.x + p0.nx * offset,
          y0,
          p0.z + p0.nz * offset,
          p1.x + p1.nx * offset,
          y1,
          p1.z + p1.nz * offset,
          ribW,
          ribH,
          0.08,
          ribColor
        );
        counters.archRibs += 1;
      }

      // Open spandrel vertical voxel columns on outer arch ribs where clearance allows
      if (preset.spandrelColumns && isOuter) {
        for (let k = 1; k < span.spandrelCount; k++) {
          const t = k / span.spandrelCount;
          const p = sampleSpanAt(span, span.length * t);
          const deckBottom = p.y - span.deckDepth;
          const ribTop = spanArchRibY(span, p.y, t) + ribH * 0.5;
          const gap = deckBottom - ribTop;
          if (gap < 0.45) continue;
          const colX = p.x + p.nx * offset;
          const colZ = p.z + p.nz * offset;
          pushAlignedBox(
            masonry,
            colX,
            ribTop + gap * 0.5,
            colZ,
            p.tx,
            0,
            p.tz,
            0.34,
            gap,
            0.34,
            COLORS.spandrel
          );
          counters.spandrels += 1;
          if (preset.spandrelCapitals && gap >= 0.9) {
            pushAlignedBox(
              masonry,
              colX,
              deckBottom - 0.1,
              colZ,
              p.tx,
              0,
              p.tz,
              0.46,
              0.16,
              0.46,
              COLORS.archRibOuter
            );
            counters.spandrels += 1;
          }
        }
      }
    }

    // 3. Modern cantilevered bridge deck streetlamps + micro-emissive heads (zero PointLight)
    const lampOffset = Math.max(0.7, span.halfWidth - 0.36);
    const margin = Math.min(6, span.length * 0.18);
    const usable = span.length - margin * 2;
    const lampCount = usable >= 6 ? Math.max(1, Math.floor(usable / preset.lampSpacing) + 1) : 1;
    for (let i = 0; i < lampCount; i++) {
      const s = lampCount === 1
        ? span.length * 0.5
        : margin + (usable * i) / (lampCount - 1);
      const p = sampleSpanAt(span, s);
      for (const side of [-1, 1]) {
        const px = p.x + p.nx * (side * lampOffset);
        const pz = p.z + p.nz * (side * lampOffset);
        const inwardX = -p.nx * side;
        const inwardZ = -p.nz * side;

        // Pole base flange
        pushAlignedBox(lampPoles, px, p.y + 0.16, pz, p.tx, 0, p.tz, 0.34, 0.32, 0.34, COLORS.poleBase);
        // Main vertical pole shaft
        pushAlignedBox(lampPoles, px, p.y + 3.62, pz, p.tx, 0, p.tz, 0.16, 6.6, 0.16, COLORS.poleShaft);

        // Cantilever arm extending inward over carriageway with slight upward pitch
        const armStartX = px;
        const armStartY = p.y + 6.72;
        const armStartZ = pz;
        const armReach = 1.85;
        const armRise = 0.26;
        const armEndX = armStartX + inwardX * armReach;
        const armEndY = armStartY + armRise;
        const armEndZ = armStartZ + inwardZ * armReach;
        pushSegmentBox(
          lampPoles,
          armStartX,
          armStartY,
          armStartZ,
          armEndX,
          armEndY,
          armEndZ,
          0.12,
          0.13,
          0.04,
          COLORS.poleArm
        );

        // Luminaire hood above lamp head
        pushAlignedBox(
          lampPoles,
          armEndX + inwardX * 0.12,
          armEndY + 0.05,
          armEndZ + inwardZ * 0.12,
          inwardX,
          0,
          inwardZ,
          0.32,
          0.1,
          0.68,
          COLORS.poleHood
        );

        // Micro-emissive HDR lamp head underside
        pushAlignedBox(
          lampHeads,
          armEndX + inwardX * 0.12,
          armEndY - 0.04,
          armEndZ + inwardZ * 0.12,
          inwardX,
          0,
          inwardZ,
          0.24,
          0.08,
          0.56,
          COLORS.lampDay
        );
        counters.lamps += 1;
      }
    }
  }

  // 4. Stepped voxel pier caps (corbelled silhouette for side elevation & water reflections)
  const stepColors = [COLORS.pierCapTop, COLORS.pierCapMid, COLORS.pierCapLow];
  for (const pier of piers) {
    let cursorY = pier.y;
    for (let step = 0; step < preset.pierCapSteps; step++) {
      const stepH = step === 0 ? 0.42 : step === 1 ? 0.4 : 0.38;
      const stepW = Math.max(1.2, pier.width + 0.9 - step * 0.7);
      const stepD = Math.max(0.8, pier.depth + 0.8 - step * 0.45);
      pushAlignedBox(
        masonry,
        pier.x,
        cursorY - stepH * 0.5,
        pier.z,
        pier.tx,
        0,
        pier.tz,
        stepW,
        stepH,
        stepD,
        stepColors[step] ?? COLORS.pierCapLow
      );
      cursorY -= stepH;
      counters.pierCaps += 1;
    }

    if (preset.pierCorbels) {
      const corbelOffset = pier.width * 0.5 + 0.25;
      for (const side of [-1, 1]) {
        pushAlignedBox(
          masonry,
          pier.x + pier.nx * (side * corbelOffset),
          pier.y - 0.52,
          pier.z + pier.nz * (side * corbelOffset),
          pier.tx,
          0,
          pier.tz,
          0.54,
          0.56,
          pier.depth + 0.5,
          COLORS.pierCorbel
        );
        counters.pierCaps += 1;
      }
    }
  }

  return { masonry, lampPoles, lampHeads, counters };
}

function populateInstancedMesh(existing, name, geometry, material, bucket, group) {
  const count = bucket.matrices.length;
  if (count === 0) {
    if (existing) {
      group.remove(existing);
      existing.dispose();
    }
    return null;
  }

  let mesh = existing;
  const capacity = mesh ? mesh.instanceMatrix.count : 0;
  if (!mesh || capacity < count) {
    if (mesh) {
      group.remove(mesh);
      mesh.dispose();
    }
    mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.name = name;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    markDecorative(mesh);
    group.add(mesh);
  }

  mesh.count = count;
  mesh.visible = true;
  for (let i = 0; i < count; i++) {
    _mat.fromArray(bucket.matrices[i]);
    mesh.setMatrixAt(i, _mat);
    mesh.setColorAt(i, bucket.colors[i]);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingBox();
  mesh.computeBoundingSphere();
  markDecorative(mesh);
  return mesh;
}

export function createBridgeVoxelDetailLayer({
  bridgeSpans = [],
  piers = null,
  qualityTier = 'high',
  nightFactor = 0,
  bridgeId = null,
  era = null,
  nightProgram = null,
} = {}) {
  const group = new THREE.Group();
  group.name = 'bridge-voxel-detail-layer';
  markDecorative(group);

  const resolvedProgram = resolveBridgeNightProgram({
    id: bridgeId,
    era,
    nightProgram,
  });
  const lampDayColor = new THREE.Color(resolvedProgram.lampDayHex);
  const lampNightColor = new THREE.Color(resolvedProgram.lampNightHex);
  const lampEmissiveColor = new THREE.Color(resolvedProgram.lampHex);

  const normalizedSpans = Array.isArray(bridgeSpans)
    ? bridgeSpans.map(normalizeSpan).filter(Boolean)
    : [];
  const normalizedPiers = Array.isArray(piers)
    ? piers.map(normalizePier).filter(Boolean)
    : derivePiersFromSpans(normalizedSpans);

  const sharedGeometry = new THREE.BoxGeometry(1, 1, 1);

  const masonryMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.78,
    metalness: 0.04,
  });

  const lampPoleMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.42,
    metalness: 0.58,
  });

  const lampHeadMaterial = new THREE.MeshStandardMaterial({
    color: lampDayColor.clone(),
    emissive: lampEmissiveColor.clone(),
    emissiveIntensity: 0,
    roughness: 0.25,
    metalness: 0.05,
    toneMapped: false,
  });

  let currentQuality = normalizeQualityTier(qualityTier);
  let currentNight = clamp(Number.isFinite(nightFactor) ? nightFactor : 0, 0, 1);
  let currentTimeSec = 0;
  let disposed = false;

  const meshes = {
    masonry: null,
    lampPoles: null,
    lampHeads: null,
  };
  let lastCounters = {
    guardrails: 0,
    pierCaps: 0,
    archRibs: 0,
    spandrels: 0,
    lamps: 0,
  };

  function applyNightLighting(factor, timeSec = currentTimeSec) {
    currentNight = clamp(Number.isFinite(factor) ? factor : currentNight, 0, 1);
    currentTimeSec = Number.isFinite(timeSec) ? timeSec : currentTimeSec;
    const state = sampleBridgeNightState(resolvedProgram, {
      nightFactor: currentNight,
      timeSec: currentTimeSec,
    });
    lampHeadMaterial.emissiveIntensity = state.lampEmissiveIntensity;
    lampHeadMaterial.color.copy(lampDayColor).lerp(lampNightColor, currentNight);
    lampHeadMaterial.needsUpdate = false;
  }

  function rebuild(tier) {
    currentQuality = normalizeQualityTier(tier);
    const buckets = buildDetailBuckets(normalizedSpans, normalizedPiers, currentQuality);
    lastCounters = buckets.counters;
    meshes.masonry = populateInstancedMesh(
      meshes.masonry,
      'bridge-voxel-masonry',
      sharedGeometry,
      masonryMaterial,
      buckets.masonry,
      group
    );
    meshes.lampPoles = populateInstancedMesh(
      meshes.lampPoles,
      'bridge-voxel-lamp-poles',
      sharedGeometry,
      lampPoleMaterial,
      buckets.lampPoles,
      group
    );
    meshes.lampHeads = populateInstancedMesh(
      meshes.lampHeads,
      'bridge-voxel-lamp-heads',
      sharedGeometry,
      lampHeadMaterial,
      buckets.lampHeads,
      group
    );
  }

  rebuild(currentQuality);
  applyNightLighting(currentNight);

  function update(options = {}) {
    const { nightFactor: nextNight, qualityTier: nextQuality, timeSec } =
      options && typeof options === 'object' ? options : {};
    if (disposed) return;
    if (nextQuality != null) {
      const normalized = normalizeQualityTier(nextQuality);
      if (normalized !== currentQuality) {
        rebuild(normalized);
      }
    }
    if (nextNight != null || timeSec != null) {
      applyNightLighting(nextNight, timeSec);
    }
  }

  function getStats() {
    const activeMeshes = [meshes.masonry, meshes.lampPoles, meshes.lampHeads].filter(Boolean);
    const masonryCount = meshes.masonry ? meshes.masonry.count : 0;
    const lampPoleCount = meshes.lampPoles ? meshes.lampPoles.count : 0;
    const lampHeadCount = meshes.lampHeads ? meshes.lampHeads.count : 0;
    return {
      drawCalls: activeMeshes.length,
      totalInstances: masonryCount + lampPoleCount + lampHeadCount,
      qualityTier: currentQuality,
      nightFactor: currentNight,
      lampEmissiveIntensity: lampHeadMaterial.emissiveIntensity,
      nightProgram: resolvedProgram,
      counts: {
        masonry: masonryCount,
        lampPoles: lampPoleCount,
        lampHeads: lampHeadCount,
        ...lastCounters,
      },
      disposed,
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const key of ['masonry', 'lampPoles', 'lampHeads']) {
      const mesh = meshes[key];
      if (mesh) {
        group.remove(mesh);
        mesh.dispose();
        meshes[key] = null;
      }
    }
    sharedGeometry.dispose();
    masonryMaterial.dispose();
    lampPoleMaterial.dispose();
    lampHeadMaterial.dispose();
    group.clear();
  }

  return {
    group,
    meshes,
    materials: {
      masonry: masonryMaterial,
      lampPoles: lampPoleMaterial,
      lampHeads: lampHeadMaterial,
    },
    update,
    dispose,
    getStats,
  };
}
