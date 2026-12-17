/**
 * 长沙医院建筑群、急诊动线与无障碍空间校验模块。
 *
 * 诚实数据契约：
 * - 五一广场口腔专科院区锚定 OSM 真实建筑 `273260415`（长沙口腔医院，坐标源自 wuyi-data.mjs）。
 * - 其余综合医院门诊急诊院区与街坊社区卫生服务站均显式标注 `sourceType: 'authored-local'` 与 `estimated: true`。
 * - 严禁体力条、生命值扣减或“生病强制就医”等惩罚机制；所有医疗便民设施均为开放式沙盒空间节点。
 */

export const AMBULANCE_CLEARANCE_STANDARDS = Object.freeze({
  minWidthMeters: 3.5,
  minLengthMeters: 7.5,
  minHeightMeters: 3.2,
  bufferMeters: 0.4,
});

export const ACCESSIBLE_RAMP_STANDARDS = Object.freeze({
  maxSlopeRatio: 1 / 12,
  minWidthMeters: 1.2,
});

export const EMERGENCY_SIGN_PROFILE = Object.freeze({
  emissive: true,
  emissiveColor: 0xe11d48,
  emissiveIntensity: 1.85,
  pointLightCount: 0,
});

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isPositiveFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

const LOCAL_LAYOUT_PROVENANCE = Object.freeze({
  sourceType: 'authored-local',
  estimated: true,
});

const FACILITY_FOOTPRINT_SPECS = Object.freeze({
  'outpatient-canopy': Object.freeze({
    kind: 'canopy-columns',
    clearHeight: 3.8,
    columnRadius: 0.16,
    columns: Object.freeze([
      Object.freeze([-4.4, -1.6]),
      Object.freeze([-4.4, 1.6]),
      Object.freeze([4.4, -1.6]),
      Object.freeze([4.4, 1.6]),
    ]),
  }),
  'emergency-auto-door': Object.freeze({ width: 3.4, depth: 0.28 }),
  'medical-signage': Object.freeze({ width: 1.35, depth: 0.22 }),
  'waiting-corridor': Object.freeze({ width: 6.4, depth: 2.4 }),
  'wheelchair-bay': Object.freeze({ width: 2.2, depth: 1.6 }),
  'self-service-kiosk': Object.freeze({ width: 1.4, depth: 0.95 }),
  'aed-pillar': Object.freeze({ width: 0.48, depth: 0.42 }),
  'waste-isolation-station': Object.freeze({ width: 2.6, depth: 1.1 }),
  'pharmacy-window': Object.freeze({ width: 2.8, depth: 0.9 }),
});

function expandFacilityBlockers(facility) {
  if (!facility || typeof facility !== 'object') return [];
  const fx = facility.x ?? facility.centerX;
  const fz = facility.z ?? facility.centerZ;
  if (!isFiniteNumber(fx) || !isFiniteNumber(fz)) return [];

  const spec = typeof facility.kind === 'string' ? FACILITY_FOOTPRINT_SPECS[facility.kind] : null;
  const yaw = isFiniteNumber(facility.yaw) ? facility.yaw : 0;

  if (spec?.kind === 'canopy-columns') {
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    return spec.columns.map(([lx, lz], idx) => ({
      id: `${facility.id ?? 'canopy'}-col-${idx + 1}`,
      kind: 'outpatient-canopy-column',
      label: facility.label ?? '门诊雨篷立柱',
      x: fx + lx * cos + lz * sin,
      z: fz - lx * sin + lz * cos,
      radius: spec.columnRadius,
    }));
  }

  const hasExplicitWidth = isPositiveFiniteNumber(facility.width);
  const hasExplicitDepth = isPositiveFiniteNumber(facility.depth ?? facility.length);
  const hasExplicitRadius = isPositiveFiniteNumber(facility.radius);

  if (hasExplicitWidth || hasExplicitDepth || hasExplicitRadius) {
    return [facility];
  }

  if (spec && isPositiveFiniteNumber(spec.width) && isPositiveFiniteNumber(spec.depth)) {
    return [
      {
        ...facility,
        width: spec.width,
        depth: spec.depth,
        yaw,
      },
    ];
  }

  return [
    {
      ...facility,
      radius: 0.25,
    },
  ];
}

function normalizePosition(pos) {
  if (!pos || typeof pos !== 'object') return null;
  if (Array.isArray(pos)) {
    if (pos.length < 2) return null;
    const x = pos[0];
    const z = pos.length >= 3 ? pos[2] : pos[1];
    if (!isFiniteNumber(x) || !isFiniteNumber(z)) return null;
    return { x, z };
  }
  if (!isFiniteNumber(pos.x) || !isFiniteNumber(pos.z)) return null;
  return { x: pos.x, z: pos.z };
}

function deepFreeze(obj) {
  if (obj === null || typeof obj !== 'object') return obj;
  Object.freeze(obj);
  for (const key of Object.keys(obj)) {
    const val = obj[key];
    if (val !== null && typeof val === 'object' && !Object.isFrozen(val)) {
      deepFreeze(val);
    }
  }
  return obj;
}

/**
 * 计算旋转矩形（或轴对齐矩形）与障碍物（圆形防撞柱/石墩 或 矩形长椅/花坛）是否相交。
 * 矩形定义：{ centerX, centerZ, width, length, yaw }
 * - width 对应局部 X 轴方向，length 对应局部 Z 轴方向。
 */
function rectIntersectsObstacle(rect, obstacle, buffer = 0) {
  if (!rect || !obstacle || typeof obstacle !== 'object') return false;
  const cx = rect.centerX;
  const cz = rect.centerZ;
  const halfW = (rect.width ?? 0) / 2 + buffer;
  const halfL = (rect.length ?? 0) / 2 + buffer;
  const yaw = isFiniteNumber(rect.yaw) ? rect.yaw : 0;

  if (!isFiniteNumber(cx) || !isFiniteNumber(cz) || halfW <= 0 || halfL <= 0) {
    return false;
  }

  const ox = obstacle.x ?? obstacle.centerX;
  const oz = obstacle.z ?? obstacle.centerZ;
  if (!isFiniteNumber(ox) || !isFiniteNumber(oz)) return false;

  const cos = Math.cos(-yaw);
  const sin = Math.sin(-yaw);
  const dx = ox - cx;
  const dz = oz - cz;
  const localX = dx * cos - dz * sin;
  const localZ = dx * sin + dz * cos;

  const radius = isFiniteNumber(obstacle.radius)
    ? Math.max(0, obstacle.radius)
    : Math.hypot((obstacle.width ?? 0) / 2, (obstacle.depth ?? obstacle.length ?? 0) / 2);

  // 若障碍物为矩形且无 yaw 旋转差异，使用其半宽/半深在局部空间保守投影
  const obsHalfW = isFiniteNumber(obstacle.width) ? Math.max(0, obstacle.width / 2) : radius;
  const obsHalfD = isFiniteNumber(obstacle.depth ?? obstacle.length)
    ? Math.max(0, (obstacle.depth ?? obstacle.length) / 2)
    : radius;

  if (isFiniteNumber(obstacle.radius) && !isFiniteNumber(obstacle.width)) {
    const clampedX = Math.max(-halfW, Math.min(halfW, localX));
    const clampedZ = Math.max(-halfL, Math.min(halfL, localZ));
    const distSq = (localX - clampedX) ** 2 + (localZ - clampedZ) ** 2;
    return distSq < radius * radius - 1e-9;
  }

  // OBB/AABB 保守投影半径（当障碍物自身有朝向时取外接半径，否则取半轴）
  const obsYaw = isFiniteNumber(obstacle.yaw) ? obstacle.yaw - yaw : 0;
  const absCos = Math.abs(Math.cos(obsYaw));
  const absSin = Math.abs(Math.sin(obsYaw));
  const projX = obsHalfW * absCos + obsHalfD * absSin;
  const projZ = obsHalfW * absSin + obsHalfD * absCos;

  return Math.abs(localX) < halfW + projX - 1e-9 && Math.abs(localZ) < halfL + projZ - 1e-9;
}

function rampIntersectsObstacle(ramp, obstacle) {
  if (!ramp?.start || !ramp?.end || !obstacle) return false;
  const ax = ramp.start.x;
  const az = ramp.start.z;
  const bx = ramp.end.x;
  const bz = ramp.end.z;
  const ox = obstacle.x ?? obstacle.centerX;
  const oz = obstacle.z ?? obstacle.centerZ;
  if (![ax, az, bx, bz, ox, oz].every(isFiniteNumber)) return false;

  const vx = bx - ax;
  const vz = bz - az;
  const len = Math.hypot(vx, vz);
  if (len <= 1e-9) return false;

  const halfLen = len / 2;
  const halfWidth = (isPositiveFiniteNumber(ramp.widthMeters) ? ramp.widthMeters : 1.2) / 2;
  const cx = (ax + bx) / 2;
  const cz = (az + bz) / 2;
  const ux = vx / len;
  const uz = vz / len;
  const px = -uz;
  const pz = ux;

  const dx = ox - cx;
  const dz = oz - cz;
  const localAlong = dx * ux + dz * uz;
  const localPerp = dx * px + dz * pz;

  if (isFiniteNumber(obstacle.radius) && !isFiniteNumber(obstacle.width)) {
    const r = Math.max(0, obstacle.radius);
    const clampedAlong = Math.max(-halfLen, Math.min(halfLen, localAlong));
    const clampedPerp = Math.max(-halfWidth, Math.min(halfWidth, localPerp));
    const distSq = (localAlong - clampedAlong) ** 2 + (localPerp - clampedPerp) ** 2;
    return distSq < r * r - 1e-9;
  }

  const obsHalfW = isFiniteNumber(obstacle.width) ? Math.max(0, obstacle.width / 2) : 0;
  const obsHalfD = isFiniteNumber(obstacle.depth ?? obstacle.length)
    ? Math.max(0, (obstacle.depth ?? obstacle.length) / 2)
    : 0;
  const obsYaw = isFiniteNumber(obstacle.yaw) ? obstacle.yaw : 0;
  const cosY = Math.cos(obsYaw);
  const sinY = Math.sin(obsYaw);

  const projAlong =
    obsHalfW * Math.abs(cosY * ux - sinY * uz) + obsHalfD * Math.abs(sinY * ux + cosY * uz);
  const projPerp =
    obsHalfW * Math.abs(cosY * px - sinY * pz) + obsHalfD * Math.abs(sinY * px + cosY * pz);

  return (
    Math.abs(localAlong) < halfLen + projAlong - 1e-9 &&
    Math.abs(localPerp) < halfWidth + projPerp - 1e-9
  );
}

function createBollardRow({ prefix, startX, startZ, stepX, stepZ, count, radius = 0.12 }) {
  const list = [];
  for (let i = 0; i < count; i++) {
    list.push({
      id: `${prefix}-${i + 1}`,
      kind: 'bollard',
      label: '人车分流防撞柱',
      x: Number((startX + stepX * i).toFixed(3)),
      z: Number((startZ + stepZ * i).toFixed(3)),
      radius,
      heightMeters: 0.85,
      ...LOCAL_LAYOUT_PROVENANCE,
    });
  }
  return list;
}

// ---------------------------------------------------------------------------
// 长沙医院与社区卫生服务站院区目录
// ---------------------------------------------------------------------------

const RAW_HOSPITAL_PRECINCTS = [
  {
    id: 'wuyi-stomatological-hospital',
    name: '长沙口腔医院（五一广场专科院区）',
    category: 'specialty-dental',
    categoryLabel: '专科医院院区',
    district: '天心区·五一广场',
    address: '五一路 844 号',
    sourceType: 'osm-building',
    estimated: false,
    osmBuildingId: '273260415',
    footprintBasis: 'OSM way/273260415 实证轮廓；院区急诊泊位与便民动线为本地细化布局',
    footprintPolygon: [
      [-2667.56, 96.72],
      [-2668.07, 127.81],
      [-2591.62, 129.06],
      [-2591.11, 97.95],
      [-2667.56, 96.72],
    ],
    center: { x: -2629.59, y: 0, z: 112.89 },
    emergencyLayout: {
      ...LOCAL_LAYOUT_PROVENANCE,
      basis: '基于 OSM way/273260415 建筑轮廓的本地急诊泊位、无障碍坡道与院区设施布局（估算/自建，非 OSM 实测）',
    },
    mainEntrance: { x: -2629.5, y: 0, z: 96.2, yaw: 0, ...LOCAL_LAYOUT_PROVENANCE },
    ambulanceBay: {
      id: 'wuyi-dental-amb-bay',
      label: '口腔急诊救护车专用泊位',
      centerX: -2654.0,
      centerZ: 89.2,
      width: 4.0,
      length: 8.6,
      yaw: Math.PI / 2,
      clearanceWidthMeters: 4.0,
      clearanceLengthMeters: 8.6,
      clearanceHeightMeters: 3.8,
      surfaceMarking: 'ambulance-yellow-cross',
      ...LOCAL_LAYOUT_PROVENANCE,
    },
    accessibleRamps: [
      {
        id: 'wuyi-dental-ramp-main',
        label: '门诊南口无障碍缓坡道',
        start: { x: -2637.5, y: 0, z: 92.0 },
        end: { x: -2631.5, y: 0.45, z: 92.0 },
        riseMeters: 0.45,
        runMeters: 6.0,
        widthMeters: 1.6,
        handrail: true,
        tactilePaving: true,
        ...LOCAL_LAYOUT_PROVENANCE,
      },
    ],
    emergencyCrossSign: {
      id: 'wuyi-dental-emissive-cross',
      label: '急诊口腔夜间红十字自发光标识',
      x: -2629.5,
      y: 4.4,
      z: 96.4,
      ...EMERGENCY_SIGN_PROFILE,
      ...LOCAL_LAYOUT_PROVENANCE,
    },
    bollards: [
      ...createBollardRow({
        prefix: 'wuyi-dental-bollard',
        startX: -2645.0,
        startZ: 92.2,
        stepX: 1.5,
        stepZ: 0,
        count: 5,
      }),
    ],
    obstacles: [
      {
        id: 'wuyi-dental-bench-1',
        kind: 'bench',
        label: '候诊遮阳条凳',
        x: -2622.0,
        z: 94.2,
        width: 1.8,
        depth: 0.55,
        ...LOCAL_LAYOUT_PROVENANCE,
      },
      {
        id: 'wuyi-dental-pier-1',
        kind: 'stone-pier',
        label: '花坛隔离石墩',
        x: -2616.5,
        z: 93.8,
        radius: 0.35,
        ...LOCAL_LAYOUT_PROVENANCE,
      },
    ],
    facilities: [
      { id: 'wuyi-canopy', kind: 'outpatient-canopy', x: -2629.5, z: 94.8, yaw: 0, ...LOCAL_LAYOUT_PROVENANCE },
      { id: 'wuyi-door', kind: 'emergency-auto-door', x: -2629.5, z: 96.7, yaw: 0, ...LOCAL_LAYOUT_PROVENANCE },
      { id: 'wuyi-sign', kind: 'medical-signage', x: -2639.0, z: 92.0, yaw: 0, ...LOCAL_LAYOUT_PROVENANCE },
      { id: 'wuyi-wheelchair', kind: 'wheelchair-bay', x: -2624.5, z: 94.5, yaw: 0, ...LOCAL_LAYOUT_PROVENANCE },
      { id: 'wuyi-kiosk', kind: 'self-service-kiosk', x: -2626.8, z: 95.3, yaw: 0, ...LOCAL_LAYOUT_PROVENANCE },
      { id: 'wuyi-aed', kind: 'aed-pillar', x: -2632.2, z: 95.3, yaw: 0, ...LOCAL_LAYOUT_PROVENANCE },
      { id: 'wuyi-pharmacy', kind: 'pharmacy-window', x: -2620.0, z: 96.4, yaw: 0, ...LOCAL_LAYOUT_PROVENANCE },
      { id: 'wuyi-waste', kind: 'waste-isolation-station', x: -2608.0, z: 95.0, yaw: 0, ...LOCAL_LAYOUT_PROVENANCE },
    ],
  },
  {
    id: 'xiangjiang-general-hospital',
    name: '湘江东岸综合医院门诊急诊院区',
    category: 'general-hospital',
    categoryLabel: '综合医院门诊急诊院区',
    district: '天心区·湘江中路片区',
    address: '湘江中路南段（本地估算院区）',
    sourceType: 'authored-local',
    estimated: true,
    osmBuildingId: null,
    footprintBasis: 'authored-local 综合医院急诊院区模块，未宣称实测 GPS 坐标',
    center: { x: -3080.0, y: 0, z: -240.0 },
    emergencyLayout: {
      ...LOCAL_LAYOUT_PROVENANCE,
      basis: 'authored-local 综合医院急诊泊位、无障碍坡道与院区设施布局',
    },
    mainEntrance: { x: -3080.0, y: 0, z: -214.0, yaw: 0, ...LOCAL_LAYOUT_PROVENANCE },
    ambulanceBay: {
      id: 'xj-general-amb-bay',
      label: '120 急诊救护车双联泊位',
      centerX: -3098.0,
      centerZ: -206.0,
      width: 4.2,
      length: 9.2,
      yaw: 0,
      clearanceWidthMeters: 4.2,
      clearanceLengthMeters: 9.2,
      clearanceHeightMeters: 4.0,
      surfaceMarking: 'ambulance-yellow-cross',
      ...LOCAL_LAYOUT_PROVENANCE,
    },
    accessibleRamps: [
      {
        id: 'xj-general-ramp-er',
        label: '急诊大厅无障碍缓坡道',
        start: { x: -3089.5, y: 0, z: -209.2 },
        end: { x: -3081.5, y: 0.6, z: -209.2 },
        riseMeters: 0.6,
        runMeters: 8.0,
        widthMeters: 1.8,
        handrail: true,
        tactilePaving: true,
        ...LOCAL_LAYOUT_PROVENANCE,
      },
      {
        id: 'xj-general-ramp-opd',
        label: '门诊落客廊无障碍缓坡道',
        start: { x: -3063.0, y: 0, z: -209.2 },
        end: { x: -3071.0, y: 0.6, z: -209.2 },
        riseMeters: 0.6,
        runMeters: 8.0,
        widthMeters: 1.8,
        handrail: true,
        tactilePaving: true,
        ...LOCAL_LAYOUT_PROVENANCE,
      },
    ],
    emergencyCrossSign: {
      id: 'xj-general-emissive-cross',
      label: '24 小时急诊红十字自发光标识',
      x: -3091.0,
      y: 5.2,
      z: -214.0,
      ...EMERGENCY_SIGN_PROFILE,
    },
    bollards: [
      ...createBollardRow({
        prefix: 'xj-general-bollard',
        startX: -3090.0,
        startZ: -207.2,
        stepX: 1.5,
        stepZ: 0,
        count: 8,
      }),
    ],
    obstacles: [
      {
        id: 'xj-general-bench-1',
        kind: 'bench',
        label: '连廊候诊条凳 A',
        x: -3068.0,
        z: -211.5,
        width: 2.0,
        depth: 0.55,
      },
      {
        id: 'xj-general-bench-2',
        kind: 'bench',
        label: '连廊候诊条凳 B',
        x: -3064.0,
        z: -211.5,
        width: 2.0,
        depth: 0.55,
      },
    ],
    facilities: [
      { id: 'xj-canopy', kind: 'outpatient-canopy', x: -3080.0, z: -212.0, yaw: 0 },
      { id: 'xj-door', kind: 'emergency-auto-door', x: -3088.0, z: -214.0, yaw: 0 },
      { id: 'xj-sign', kind: 'medical-signage', x: -3092.5, z: -208.0, yaw: 0 },
      { id: 'xj-corridor', kind: 'waiting-corridor', x: -3066.0, z: -212.0, yaw: 0 },
      { id: 'xj-wheelchair', kind: 'wheelchair-bay', x: -3074.5, z: -212.2, yaw: 0 },
      { id: 'xj-kiosk', kind: 'self-service-kiosk', x: -3077.5, z: -212.8, yaw: 0 },
      { id: 'xj-aed', kind: 'aed-pillar', x: -3084.5, z: -212.8, yaw: 0 },
      { id: 'xj-pharmacy', kind: 'pharmacy-window', x: -3060.0, z: -214.0, yaw: 0 },
      { id: 'xj-waste', kind: 'waste-isolation-station', x: -3053.0, z: -210.5, yaw: 0 },
    ],
  },
  {
    id: 'taiping-community-health-station',
    name: '太平街口街坊社区卫生服务站',
    category: 'community-health-station',
    categoryLabel: '街坊社区卫生服务站',
    district: '天心区·太平街口',
    address: '太平街北口街坊便民点（本地估算站址）',
    sourceType: 'authored-local',
    estimated: true,
    osmBuildingId: null,
    footprintBasis: 'authored-local 街坊社区卫生服务站，未宣称实测 GPS 坐标',
    center: { x: -2925.0, y: 0, z: -135.0 },
    emergencyLayout: {
      ...LOCAL_LAYOUT_PROVENANCE,
      basis: 'authored-local 街坊社区卫生服务站应急转运泊位、无障碍坡道与便民设施布局',
    },
    mainEntrance: { x: -2925.0, y: 0, z: -126.0, yaw: 0, ...LOCAL_LAYOUT_PROVENANCE },
    ambulanceBay: {
      id: 'taiping-station-amb-bay',
      label: '社区应急转运救护泊位',
      centerX: -2936.5,
      centerZ: -121.0,
      width: 3.6,
      length: 7.8,
      yaw: Math.PI / 2,
      clearanceWidthMeters: 3.6,
      clearanceLengthMeters: 7.8,
      clearanceHeightMeters: 3.5,
      surfaceMarking: 'ambulance-yellow-cross',
    },
    accessibleRamps: [
      {
        id: 'taiping-station-ramp',
        label: '服务站无障碍平缓坡道',
        start: { x: -2929.5, y: 0, z: -124.0 },
        end: { x: -2925.3, y: 0.3, z: -124.0 },
        riseMeters: 0.3,
        runMeters: 4.2,
        widthMeters: 1.4,
        handrail: true,
        tactilePaving: true,
      },
    ],
    emergencyCrossSign: {
      id: 'taiping-station-emissive-cross',
      label: '社区医疗红十字自发光灯箱',
      x: -2925.0,
      y: 3.4,
      z: -126.0,
      ...EMERGENCY_SIGN_PROFILE,
    },
    bollards: [
      ...createBollardRow({
        prefix: 'taiping-bollard',
        startX: -2931.0,
        startZ: -122.8,
        stepX: 1.4,
        stepZ: 0,
        count: 4,
      }),
    ],
    obstacles: [
      {
        id: 'taiping-bench-1',
        kind: 'bench',
        label: '街坊测血压候诊凳',
        x: -2920.5,
        z: -124.8,
        width: 1.6,
        depth: 0.5,
      },
    ],
    facilities: [
      { id: 'tp-door', kind: 'emergency-auto-door', x: -2925.0, z: -126.0, yaw: 0 },
      { id: 'tp-sign', kind: 'medical-signage', x: -2930.5, z: -123.5, yaw: 0 },
      { id: 'tp-wheelchair', kind: 'wheelchair-bay', x: -2922.5, z: -124.5, yaw: 0 },
      { id: 'tp-kiosk', kind: 'self-service-kiosk', x: -2927.0, z: -125.2, yaw: 0 },
      { id: 'tp-aed', kind: 'aed-pillar', x: -2923.5, z: -125.2, yaw: 0 },
      { id: 'tp-pharmacy', kind: 'pharmacy-window', x: -2919.5, z: -126.0, yaw: 0 },
      { id: 'tp-waste', kind: 'waste-isolation-station', x: -2915.5, z: -124.5, yaw: 0 },
    ],
  },
  {
    id: 'pozijie-community-health-station',
    name: '坡子街街坊社区卫生服务站',
    category: 'community-health-station',
    categoryLabel: '街坊社区卫生服务站',
    district: '天心区·坡子街',
    address: '坡子街中段便民驿站旁（本地估算站址）',
    sourceType: 'authored-local',
    estimated: true,
    osmBuildingId: null,
    footprintBasis: 'authored-local 街坊社区卫生服务站，未宣称实测 GPS 坐标',
    center: { x: -2860.0, y: 0, z: -315.0 },
    emergencyLayout: {
      ...LOCAL_LAYOUT_PROVENANCE,
      basis: 'authored-local 街坊社区卫生服务站应急转运泊位、无障碍坡道与便民设施布局',
    },
    mainEntrance: { x: -2860.0, y: 0, z: -306.0, yaw: 0, ...LOCAL_LAYOUT_PROVENANCE },
    ambulanceBay: {
      id: 'pozi-station-amb-bay',
      label: '坡子街社区应急转运泊位',
      centerX: -2871.5,
      centerZ: -301.0,
      width: 3.6,
      length: 7.8,
      yaw: Math.PI / 2,
      clearanceWidthMeters: 3.6,
      clearanceLengthMeters: 7.8,
      clearanceHeightMeters: 3.5,
      surfaceMarking: 'ambulance-yellow-cross',
    },
    accessibleRamps: [
      {
        id: 'pozi-station-ramp',
        label: '服务站无障碍缓坡道',
        start: { x: -2864.5, y: 0, z: -304.0 },
        end: { x: -2860.3, y: 0.3, z: -304.0 },
        riseMeters: 0.3,
        runMeters: 4.2,
        widthMeters: 1.4,
        handrail: true,
        tactilePaving: true,
      },
    ],
    emergencyCrossSign: {
      id: 'pozi-station-emissive-cross',
      label: '社区医疗红十字自发光灯箱',
      x: -2860.0,
      y: 3.4,
      z: -306.0,
      ...EMERGENCY_SIGN_PROFILE,
    },
    bollards: [
      ...createBollardRow({
        prefix: 'pozi-bollard',
        startX: -2866.0,
        startZ: -302.8,
        stepX: 1.4,
        stepZ: 0,
        count: 4,
      }),
    ],
    obstacles: [
      {
        id: 'pozi-bench-1',
        kind: 'bench',
        label: '街坊便民候诊凳',
        x: -2855.5,
        z: -304.8,
        width: 1.6,
        depth: 0.5,
      },
    ],
    facilities: [
      { id: 'pz-door', kind: 'emergency-auto-door', x: -2860.0, z: -306.0, yaw: 0 },
      { id: 'pz-sign', kind: 'medical-signage', x: -2865.5, z: -303.5, yaw: 0 },
      { id: 'pz-wheelchair', kind: 'wheelchair-bay', x: -2857.5, z: -304.5, yaw: 0 },
      { id: 'pz-aed', kind: 'aed-pillar', x: -2858.5, z: -305.2, yaw: 0 },
      { id: 'pz-pharmacy', kind: 'pharmacy-window', x: -2854.5, z: -306.0, yaw: 0 },
      { id: 'pz-waste', kind: 'waste-isolation-station', x: -2850.5, z: -304.5, yaw: 0 },
    ],
  },
];

export const HOSPITAL_PRECINCTS = deepFreeze(RAW_HOSPITAL_PRECINCTS);

/**
 * 列出所有医院与社区卫生服务站院区。
 * 对 null / 非对象 / 未知过滤参数均安全返回，不抛 TypeError。
 */
export function listHospitalPrecincts(filter = null) {
  if (!filter || typeof filter !== 'object' || Array.isArray(filter)) {
    return HOSPITAL_PRECINCTS;
  }
  const category = typeof filter.category === 'string' && filter.category.trim() ? filter.category.trim() : null;
  const sourceType = typeof filter.sourceType === 'string' && filter.sourceType.trim() ? filter.sourceType.trim() : null;
  if (!category && !sourceType) return HOSPITAL_PRECINCTS;
  return Object.freeze(
    HOSPITAL_PRECINCTS.filter((p) => {
      if (category && p.category !== category) return false;
      if (sourceType && p.sourceType !== sourceType) return false;
      return true;
    }),
  );
}

/**
 * 查找距离给定坐标最近的医院/社区卫生服务站院区。
 * @param {{x:number, z:number}|number[]} pos
 * @param {number} [maxRadius=Infinity]
 * @returns {{ precinct: object, distanceMeters: number, dx: number, dz: number } | null}
 */
export function findNearestHospital(pos, maxRadius = Infinity) {
  const norm = normalizePosition(pos);
  if (!norm) return null;

  const limit = maxRadius === undefined ? Infinity : maxRadius;
  if (typeof limit !== 'number' || Number.isNaN(limit) || limit < 0) {
    return null;
  }

  let best = null;
  let bestDist = Infinity;
  let bestDx = 0;
  let bestDz = 0;

  for (const precinct of HOSPITAL_PRECINCTS) {
    const cx = precinct.center?.x;
    const cz = precinct.center?.z;
    if (!isFiniteNumber(cx) || !isFiniteNumber(cz)) continue;
    const dx = cx - norm.x;
    const dz = cz - norm.z;
    const dist = Math.hypot(dx, dz);
    if (dist <= limit && dist < bestDist) {
      best = precinct;
      bestDist = dist;
      bestDx = dx;
      bestDz = dz;
    }
  }

  if (!best) return null;
  return {
    precinct: best,
    distanceMeters: bestDist,
    dx: bestDx,
    dz: bestDz,
  };
}

/**
 * 校验院区急诊救护车泊位净空、无障碍缓坡道坡度（<= 1:12）、人车分流防撞柱及自发光标识规范。
 * 严格防御 null / 非对象 / NaN 入参，绝不抛 TypeError。
 */
export function validateEmergencyClearance(precinct) {
  if (!precinct || typeof precinct !== 'object' || Array.isArray(precinct)) {
    return {
      valid: false,
      precinctId: null,
      issues: [{ code: 'INVALID_PRECINCT', message: '院区数据无效或为空对象' }],
      checks: {
        ambulanceBay: false,
        ramps: false,
        bollards: false,
        signage: false,
      },
    };
  }

  const precinctId = typeof precinct.id === 'string' ? precinct.id : null;
  const issues = [];

  const obstacles = Array.isArray(precinct.obstacles) ? precinct.obstacles : [];
  const bollards = Array.isArray(precinct.bollards) ? precinct.bollards : [];
  const facilities = Array.isArray(precinct.facilities) ? precinct.facilities : [];
  const facilityBlockers = facilities.flatMap((f) => expandFacilityBlockers(f));
  const allBlockers = [...obstacles, ...bollards, ...facilityBlockers];

  // 1. 救护车专用泊位矩形与净空校验
  let bayOk = true;
  const bay = precinct.ambulanceBay;
  if (!bay || typeof bay !== 'object') {
    bayOk = false;
    issues.push({ code: 'MISSING_AMBULANCE_BAY', message: '缺少救护车专用泊位定义' });
  } else {
    const hasClearanceW = bay.clearanceWidthMeters !== undefined;
    const hasWidth = bay.width !== undefined;
    const hasClearanceL = bay.clearanceLengthMeters !== undefined;
    const hasLength = bay.length !== undefined;

    const width = hasClearanceW ? bay.clearanceWidthMeters : bay.width;
    const length = hasClearanceL ? bay.clearanceLengthMeters : bay.length;
    const height = bay.clearanceHeightMeters;

    if (!isFiniteNumber(bay.centerX) || !isFiniteNumber(bay.centerZ)) {
      bayOk = false;
      issues.push({ code: 'INVALID_BAY_COORDS', message: '救护车泊位中心坐标无效', targetId: bay.id });
    }
    if (bay.yaw !== undefined && !isFiniteNumber(bay.yaw)) {
      bayOk = false;
      issues.push({ code: 'INVALID_BAY_DIMENSIONS', message: '救护车泊位朝向角无效', targetId: bay.id });
    }

    const widthInvalid =
      (!hasClearanceW && !hasWidth) ||
      (hasClearanceW && !isPositiveFiniteNumber(bay.clearanceWidthMeters)) ||
      (hasWidth && !isPositiveFiniteNumber(bay.width));
    if (widthInvalid) {
      bayOk = false;
      issues.push({
        code: 'INVALID_BAY_DIMENSIONS',
        message: '救护车泊位净空宽度必须为有限正数',
        targetId: bay.id,
      });
    } else if (width < AMBULANCE_CLEARANCE_STANDARDS.minWidthMeters) {
      bayOk = false;
      issues.push({
        code: 'BAY_WIDTH_TOO_NARROW',
        message: `救护车泊位净空宽度不足 ${AMBULANCE_CLEARANCE_STANDARDS.minWidthMeters}m`,
        targetId: bay.id,
      });
    }

    const lengthInvalid =
      (!hasClearanceL && !hasLength) ||
      (hasClearanceL && !isPositiveFiniteNumber(bay.clearanceLengthMeters)) ||
      (hasLength && !isPositiveFiniteNumber(bay.length));
    if (lengthInvalid) {
      bayOk = false;
      issues.push({
        code: 'INVALID_BAY_DIMENSIONS',
        message: '救护车泊位净空长度必须为有限正数',
        targetId: bay.id,
      });
    } else if (length < AMBULANCE_CLEARANCE_STANDARDS.minLengthMeters) {
      bayOk = false;
      issues.push({
        code: 'BAY_LENGTH_TOO_SHORT',
        message: `救护车泊位净空长度不足 ${AMBULANCE_CLEARANCE_STANDARDS.minLengthMeters}m`,
        targetId: bay.id,
      });
    }

    if (!isPositiveFiniteNumber(height)) {
      bayOk = false;
      issues.push({
        code: 'INVALID_BAY_DIMENSIONS',
        message: '救护车泊位净空高度必须为有限正数',
        targetId: bay.id,
      });
    } else if (height < AMBULANCE_CLEARANCE_STANDARDS.minHeightMeters) {
      bayOk = false;
      issues.push({
        code: 'BAY_HEIGHT_TOO_LOW',
        message: `救护车泊位净空高度不足 ${AMBULANCE_CLEARANCE_STANDARDS.minHeightMeters}m`,
        targetId: bay.id,
      });
    }

    if (isFiniteNumber(bay.centerX) && isFiniteNumber(bay.centerZ) && isPositiveFiniteNumber(width) && isPositiveFiniteNumber(length)) {
      const bayRect = {
        centerX: bay.centerX,
        centerZ: bay.centerZ,
        width,
        length,
        yaw: isFiniteNumber(bay.yaw) ? bay.yaw : 0,
      };
      for (const blocker of allBlockers) {
        if (rectIntersectsObstacle(bayRect, blocker, AMBULANCE_CLEARANCE_STANDARDS.bufferMeters)) {
          bayOk = false;
          issues.push({
            code: 'AMBULANCE_BAY_BLOCKED',
            message: `救护车泊位被障碍物/设施（${blocker?.label ?? blocker?.kind ?? '未知'}）阻挡`,
            targetId: blocker?.id ?? bay.id,
          });
        }
      }
    }
  }

  // 2. 无障碍缓坡道坡度 <= 1:12 校验
  let rampsOk = true;
  const ramps = Array.isArray(precinct.accessibleRamps) ? precinct.accessibleRamps : [];
  if (ramps.length === 0) {
    rampsOk = false;
    issues.push({ code: 'MISSING_ACCESSIBLE_RAMP', message: '院区缺少无障碍缓坡道' });
  } else {
    for (const ramp of ramps) {
      if (!ramp || typeof ramp !== 'object') {
        rampsOk = false;
        issues.push({ code: 'INVALID_RAMP', message: '无障碍坡道数据无效' });
        continue;
      }

      const start = ramp.start;
      const end = ramp.end;
      const startValid = Boolean(
        start &&
          typeof start === 'object' &&
          isFiniteNumber(start.x) &&
          isFiniteNumber(start.z) &&
          (start.y === undefined || isFiniteNumber(start.y)),
      );
      const endValid = Boolean(
        end &&
          typeof end === 'object' &&
          isFiniteNumber(end.x) &&
          isFiniteNumber(end.z) &&
          (end.y === undefined || isFiniteNumber(end.y)),
      );
      if (!startValid || !endValid) {
        rampsOk = false;
        issues.push({
          code: 'INVALID_RAMP_GEOMETRY',
          message: '无障碍坡道起终点坐标无效',
          targetId: ramp.id,
        });
        continue;
      }

      const geoRun = Math.hypot(end.x - start.x, end.z - start.z);
      const rise = ramp.riseMeters;
      const run = ramp.runMeters;
      const w = ramp.widthMeters;

      if (
        !isPositiveFiniteNumber(geoRun) ||
        geoRun <= 1e-6 ||
        !isFiniteNumber(rise) ||
        rise < 0 ||
        !isPositiveFiniteNumber(run)
      ) {
        rampsOk = false;
        issues.push({
          code: 'INVALID_RAMP_GEOMETRY',
          message: '无障碍坡道起终点重合或高差/水平长度无效',
          targetId: ramp.id,
        });
        continue;
      }

      const geoRise = isFiniteNumber(start.y) && isFiniteNumber(end.y) ? Math.abs(end.y - start.y) : 0;
      const effectiveRise = Math.max(rise, geoRise);
      const effectiveRun = Math.min(run, geoRun);
      const slope = effectiveRise / effectiveRun;
      if (slope > ACCESSIBLE_RAMP_STANDARDS.maxSlopeRatio + 1e-6) {
        rampsOk = false;
        issues.push({
          code: 'RAMP_SLOPE_EXCEEDED',
          message: `无障碍坡道坡度 ${(slope * 100).toFixed(2)}% 超过 1:12 上限`,
          targetId: ramp.id,
        });
      }
      if (!isPositiveFiniteNumber(w) || w < ACCESSIBLE_RAMP_STANDARDS.minWidthMeters) {
        rampsOk = false;
        issues.push({
          code: 'RAMP_WIDTH_TOO_NARROW',
          message: `无障碍坡道净宽不足 ${ACCESSIBLE_RAMP_STANDARDS.minWidthMeters}m`,
          targetId: ramp.id,
        });
      }
      for (const blocker of allBlockers) {
        if (rampIntersectsObstacle(ramp, blocker)) {
          rampsOk = false;
          issues.push({
            code: 'RAMP_BLOCKED',
            message: `无障碍坡道被障碍物/设施（${blocker?.label ?? blocker?.kind ?? '未知'}）阻挡`,
            targetId: blocker?.id ?? ramp.id,
          });
        }
      }
    }
  }

  // 3. 人车分流防撞柱校验
  let bollardsOk = bollards.length > 0;
  if (!bollardsOk) {
    issues.push({ code: 'MISSING_BOLLARDS', message: '缺少人车分流防撞柱' });
  }

  // 4. 夜间急诊红十字自发光标识（emissive, 0 PointLight）
  let signageOk = true;
  const sign = precinct.emergencyCrossSign;
  if (!sign || typeof sign !== 'object') {
    signageOk = false;
    issues.push({ code: 'MISSING_EMERGENCY_SIGN', message: '缺少夜间急诊红十字自发光标识' });
  } else {
    if (sign.emissive !== true) {
      signageOk = false;
      issues.push({
        code: 'SIGN_NOT_EMISSIVE',
        message: '急诊红十字标识必须启用 emissive 自发光',
        targetId: sign.id,
      });
    }
    if ((sign.pointLightCount ?? 0) !== 0) {
      signageOk = false;
      issues.push({
        code: 'POINT_LIGHT_FORBIDDEN',
        message: '严禁为急诊标识新增 PointLight',
        targetId: sign.id,
      });
    }
  }

  return {
    valid: issues.length === 0,
    precinctId,
    issues,
    checks: {
      ambulanceBay: bayOk,
      ramps: rampsOk,
      bollards: bollardsOk,
      signage: signageOk,
    },
  };
}
