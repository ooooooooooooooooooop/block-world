import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { curvedRoofGeometry, gableRidgeGeometry, roofProfileSections } from './heritage-roofs.mjs';

/**
 * 老街牌坊 / 门楼细部构件与曲面屋檐参数（全部为风格化人工估算，1 单位 = 1m）。
 */
export const GATE_KIT_SPECS = Object.freeze({
  estimated: true,
  provenance: 'authored-estimate',
  columnBase: Object.freeze({ width: 0.56, height: 0.32, depth: 0.56, offsetY: 0.14, color: 0x85776a, estimated: true }),
  columnShaft: Object.freeze({ width: 0.36, depth: 0.36, color: 0x6d3025, estimated: true }),
  columnBand: Object.freeze({ width: 0.40, height: 0.07, depth: 0.40, lowerOffsetY: 0.38, upperOffsetY: 0.14, color: 0xc9a354, estimated: true }),
  drumStone: Object.freeze({
    offsetV: 0.38,
    base: Object.freeze({ sx: 0.24, sy: 0.18, sz: 0.30, offsetY: 0.08, color: 0xa9a59e }),
    drumVertical: Object.freeze({ sx: 0.16, sy: 0.26, sz: 0.22, offsetY: 0.29, color: 0xb8b4ac }),
    drumCross: Object.freeze({ sx: 0.18, sy: 0.18, sz: 0.28, offsetY: 0.29, color: 0xb8b4ac }),
    estimated: true,
  }),
  beam: Object.freeze({ extraWidth: 0.55, height: 0.36, depth: 0.55, offsetY: 0.18, color: 0x64342a, estimated: true }),
  queTi: Object.freeze({
    steps: Object.freeze([
      Object.freeze({ inwardOffset: 0.36, offsetY: -0.04, sx: 0.44, sy: 0.08, sz: 0.24, color: 0x7c291f }),
      Object.freeze({ inwardOffset: 0.30, offsetY: -0.12, sx: 0.30, sy: 0.07, sz: 0.26, color: 0xc9a354 }),
      Object.freeze({ inwardOffset: 0.24, offsetY: -0.19, sx: 0.16, sy: 0.07, sz: 0.22, color: 0x7c291f }),
    ]),
    estimated: true,
  }),
  douGong: Object.freeze({
    bayFractions: Object.freeze([-0.66, -0.33, 0, 0.33, 0.66]),
    tiers: Object.freeze([
      Object.freeze({ offsetY: 0.34, sx: 0.22, sy: 0.07, sz: 0.58, color: 0x7b3326 }),
      Object.freeze({ offsetY: 0.40, sx: 0.30, sy: 0.06, sz: 0.74, color: 0x9b5a36 }),
      Object.freeze({ offsetY: 0.46, sx: 0.38, sy: 0.06, sz: 0.90, color: 0xc9a354 }),
    ]),
    estimated: true,
  }),
  plaque: Object.freeze({
    width: 1.60,
    height: 0.50,
    depth: 0.62,
    offsetY: 0.14,
    boardColor: 0x2c1d18,
    borderColor: 0xc9a354,
    borderThickness: 0.05,
    borderDepth: 0.64,
    estimated: true,
  }),
  dripTile: Object.freeze({
    spacing: 0.22,
    edgePad: 0.50,
    offsetV: 0.60,
    offsetY: 0.46,
    sx: 0.12,
    sy: 0.09,
    sz: 0.08,
    color: 0x2f3437,
    estimated: true,
  }),
  lantern: Object.freeze({
    stationFractions: Object.freeze([-0.71, -0.355, 0, 0.355, 0.71]),
    sideOffset: 0.78,
    reusedBeamY: 5.16,
    rodSize: 0.035,
    rodColor: 0x754739,
    cap: Object.freeze({ sx: 0.36, sy: 0.04, sz: 0.36, color: 0xd4af37, topOffsetY: 0.66, bottomOffsetY: 0.20 }),
    bodyInner: Object.freeze({ sx: 0.34, sy: 0.42, sz: 0.34, offsetY: 0.43, color: 0xc93c26 }),
    bodyOuter: Object.freeze({ sx: 0.42, sy: 0.30, sz: 0.42, offsetY: 0.43, color: 0xde4e2b }),
    tassel: Object.freeze({ sx: 0.03, sy: 0.18, sz: 0.03, offsetY: 0.09, color: 0xb8291e, altColor: 0xd9a838 }),
    estimated: true,
  }),
  eave: Object.freeze({
    overhangU: 0.60,
    halfV: 0.60,
    insetU: 0.55,
    offsetY: 0.48,
    ridgeRise: 1.05,
    cornerLift: 0.30,
    thickness: 0.14,
    radialSegments: 5,
    curvePower: 1.65,
    segments: 4,
    cornerPower: 6,
    color: 0x3d4545,
    chiwenSteps: Object.freeze([
      Object.freeze({ offsetU: 0.14, offsetY: 0.05, sx: 0.14, sy: 0.10, sz: 0.14 }),
      Object.freeze({ offsetU: 0.20, offsetY: 0.14, sx: 0.11, sy: 0.10, sz: 0.12 }),
      Object.freeze({ offsetU: 0.24, offsetY: 0.23, sx: 0.08, sy: 0.10, sz: 0.10 }),
    ]),
    estimated: true,
  }),
});

function pushBox(items, x, y, z, ry, sx, sy, sz, color, glow = 0, label = 0, shade = 0) {
  items.push({ x, y, z, ry, sx, sy, sz, color, glow, label, shade });
}

function localToWorld(originX, originZ, ux, uz, u, v) {
  return [originX + ux * u - uz * v, originZ + uz * u + ux * v];
}

function addColumnAssemblies(items, frame, beamBottom, yaw) {
  const { ux, uz, feet = [] } = frame;
  const { columnBase, columnShaft, columnBand, drumStone } = GATE_KIT_SPECS;
  for (const foot of feet) {
    if (!Number.isFinite(foot?.x) || !Number.isFinite(foot?.z) || !Number.isFinite(foot?.y)) continue;
    pushBox(items, foot.x, foot.y + columnBase.offsetY, foot.z, yaw,
      columnBase.width, columnBase.height, columnBase.depth, columnBase.color);
    const shaftHeight = Math.max(0.2, beamBottom - foot.y);
    pushBox(items, foot.x, (foot.y + beamBottom) / 2, foot.z, yaw,
      columnShaft.width, shaftHeight, columnShaft.depth, columnShaft.color);
    pushBox(items, foot.x, foot.y + columnBand.lowerOffsetY, foot.z, yaw,
      columnBand.width, columnBand.height, columnBand.depth, columnBand.color);
    pushBox(items, foot.x, beamBottom - columnBand.upperOffsetY, foot.z, yaw,
      columnBand.width, columnBand.height, columnBand.depth, columnBand.color);

    for (const side of [-1, 1]) {
      const [dx, dz] = localToWorld(foot.x, foot.z, ux, uz, 0, side * drumStone.offsetV);
      for (const part of [drumStone.base, drumStone.drumVertical, drumStone.drumCross]) {
        pushBox(items, dx, foot.y + part.offsetY, dz, yaw, part.sx, part.sy, part.sz, part.color);
      }
    }
  }
}

function addBeamAndBrackets(items, frame, beamBottom, yaw, labelIndex) {
  const { x, z, ux, uz, half } = frame;
  const { beam, queTi, douGong, plaque, dripTile } = GATE_KIT_SPECS;

  pushBox(items, x, beamBottom + beam.offsetY, z, yaw,
    2 * half + beam.extraWidth, beam.height, beam.depth, beam.color);

  for (const side of [-1, 1]) {
    for (const step of queTi.steps) {
      const u = side * Math.max(0.2, half - step.inwardOffset);
      const [qx, qz] = localToWorld(x, z, ux, uz, u, 0);
      pushBox(items, qx, beamBottom + step.offsetY, qz, yaw, step.sx, step.sy, step.sz, step.color);
    }
  }

  const bracketStations = [...douGong.bayFractions.map(f => f * half), -half, half];
  for (const u of bracketStations) {
    const [bx, bz] = localToWorld(x, z, ux, uz, u, 0);
    for (const tier of douGong.tiers) {
      pushBox(items, bx, beamBottom + tier.offsetY, bz, yaw, tier.sx, tier.sy, tier.sz, tier.color);
    }
  }

  const plaqueY = beamBottom + plaque.offsetY;
  const plaqueW = Math.min(plaque.width, Math.max(0.8, 2 * half - 0.6));
  pushBox(items, x, plaqueY, z, yaw, plaqueW, plaque.height, plaque.depth, plaque.boardColor, 0, labelIndex);
  const bt = plaque.borderThickness;
  pushBox(items, x, plaqueY + plaque.height / 2, z, yaw, plaqueW + bt * 1.6, bt, plaque.borderDepth, plaque.borderColor);
  pushBox(items, x, plaqueY - plaque.height / 2, z, yaw, plaqueW + bt * 1.6, bt, plaque.borderDepth, plaque.borderColor);
  for (const side of [-1, 1]) {
    const [fx, fz] = localToWorld(x, z, ux, uz, side * (plaqueW / 2 + bt * 0.4), 0);
    pushBox(items, fx, plaqueY, fz, yaw, bt, plaque.height + bt, plaque.borderDepth, plaque.borderColor);
  }

  const spanLimit = half + dripTile.edgePad;
  const count = Math.max(1, Math.floor((2 * spanLimit) / dripTile.spacing) + 1);
  for (let i = 0; i < count; i++) {
    const u = -spanLimit + i * dripTile.spacing;
    for (const side of [-1, 1]) {
      const [tx, tz] = localToWorld(x, z, ux, uz, u, side * dripTile.offsetV);
      pushBox(items, tx, beamBottom + dripTile.offsetY, tz, yaw, dripTile.sx, dripTile.sy, dripTile.sz, dripTile.color);
    }
  }
}

function addLanternAssemblies(items, frame, { floor, beamBottom, lanternBottom, yaw, shade, reused }) {
  const { x, z, ux, uz, half } = frame;
  const { lantern } = GATE_KIT_SPECS;
  const topTargetY = reused ? floor + lantern.reusedBeamY : beamBottom;
  const capTopY = lanternBottom + lantern.cap.topOffsetY;
  const rodBottomY = capTopY + lantern.cap.sy / 2;
  const rodHeight = Math.max(0.08, topTargetY - rodBottomY);
  const rodCenterY = rodBottomY + rodHeight / 2;

  lantern.stationFractions.forEach((fraction, idx) => {
    const u = fraction * half;
    const tasselColor = idx % 2 === 0 ? lantern.tassel.color : lantern.tassel.altColor;
    for (const side of reused ? [-1, 1] : [0]) {
      const [px, pz] = localToWorld(x, z, ux, uz, u, side * lantern.sideOffset);
      pushBox(items, px, rodCenterY, pz, yaw, lantern.rodSize, rodHeight, lantern.rodSize, lantern.rodColor);
      pushBox(items, px, capTopY, pz, yaw, lantern.cap.sx, lantern.cap.sy, lantern.cap.sz, lantern.cap.color);
      pushBox(items, px, lanternBottom + lantern.bodyInner.offsetY, pz, yaw,
        lantern.bodyInner.sx, lantern.bodyInner.sy, lantern.bodyInner.sz, lantern.bodyInner.color, 1, 0, shade);
      pushBox(items, px, lanternBottom + lantern.bodyOuter.offsetY, pz, yaw,
        lantern.bodyOuter.sx, lantern.bodyOuter.sy, lantern.bodyOuter.sz, lantern.bodyOuter.color, 1, 0, shade);
      pushBox(items, px, lanternBottom + lantern.cap.bottomOffsetY, pz, yaw,
        lantern.cap.sx, lantern.cap.sy, lantern.cap.sz, lantern.cap.color);
      pushBox(items, px, lanternBottom + lantern.tassel.offsetY, pz, yaw,
        lantern.tassel.sx, lantern.tassel.sy, lantern.tassel.sz, tasselColor);
    }
  });

  if (reused) {
    for (const side of [-1, 1]) {
      const [rx, rz] = localToWorld(x, z, ux, uz, 0, side * lantern.sideOffset);
      pushBox(items, rx, floor + lantern.reusedBeamY, rz, yaw, 2 * half, 0.045, 0.045, lantern.rodColor);
    }
  }
}

/**
 * 生成单个门楼（或太平街复用灯笼）的 Box 实例化构件列表，坐标为世界坐标。
 */
export function gateDetailItems(frame, { floor, beamBottom, lanternBottom, yaw, shade = 0, reused = false, labelIndex = 0 } = {}) {
  if (!frame || ![frame.x, frame.z, frame.ux, frame.uz, frame.half, floor, beamBottom, lanternBottom].every(Number.isFinite)) {
    return [];
  }
  const resolvedYaw = Number.isFinite(yaw) ? yaw : Math.atan2(-frame.uz, frame.ux);
  const items = [];
  if (!reused) {
    addColumnAssemblies(items, frame, beamBottom, resolvedYaw);
    addBeamAndBrackets(items, frame, beamBottom, resolvedYaw, labelIndex);
  }
  addLanternAssemblies(items, frame, { floor, beamBottom, lanternBottom, yaw: resolvedYaw, shade, reused });
  return items;
}

function buildSingleGateEaveGeometry(frame, origin) {
  const { eave } = GATE_KIT_SPECS;
  const beamBottom = Number.isFinite(frame.beamBottom) ? frame.beamBottom : (frame.floor ?? 0) + 4.08;
  const halfU = frame.half + eave.overhangU;
  const innerU = Math.max(0.4, halfU - eave.insetU);
  const lowerY = beamBottom + eave.offsetY;
  const topY = lowerY + eave.ridgeRise;

  const sections = roofProfileSections(
    { halfU, halfV: eave.halfV, innerU, innerV: 0, cornerLift: eave.cornerLift, gable: true },
    lowerY,
    topY,
    { radialSegments: eave.radialSegments, curvePower: eave.curvePower },
  );
  const roofGeo = curvedRoofGeometry(sections, {
    segments: eave.segments,
    cornerPower: eave.cornerPower,
    thickness: eave.thickness,
  });
  const ridgeGeo = gableRidgeGeometry(innerU, topY);
  const parts = [roofGeo, ridgeGeo];

  for (const side of [-1, 1]) {
    for (const step of eave.chiwenSteps) {
      const box = new THREE.BoxGeometry(step.sx, step.sy, step.sz).toNonIndexed();
      box.translate(side * (innerU + step.offsetU), topY + step.offsetY, 0);
      parts.push(box);
    }
  }

  const merged = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  if (!merged) return null;

  const yaw = Math.atan2(-frame.uz, frame.ux);
  merged.rotateY(yaw);
  merged.translate(frame.x - (origin?.x ?? 0), 0, frame.z - (origin?.z ?? 0));
  return merged;
}

/**
 * 为本 chunk 的非复用门楼生成合并的曲面檐 + 正脊 + 鸱吻 BufferGeometry（单一 DrawCall）。
 */
export function gateEaveGeometry(frames, origin = { x: 0, z: 0 }) {
  if (!Array.isArray(frames) || !frames.length) return null;
  const valid = frames.filter(f => f && [f.x, f.z, f.ux, f.uz, f.half].every(Number.isFinite));
  if (!valid.length) return null;

  const perGate = [];
  for (const frame of valid) {
    const geo = buildSingleGateEaveGeometry(frame, origin);
    if (geo) perGate.push(geo);
  }
  if (!perGate.length) return null;
  if (perGate.length === 1) return perGate[0];

  const merged = mergeGeometries(perGate, false);
  for (const geo of perGate) geo.dispose();
  return merged ?? null;
}
