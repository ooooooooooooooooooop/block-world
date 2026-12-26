// Changsha authentic urban public space & civic facility design blueprints (WP-R5).
// Pure data + deterministic site evaluation module: zero dynamic point lights, zero animation-frame loops,
// no unsurveyed GPS coordinates, provenance explicitly marked as 'changsha-civic-design-standard'.

export const PUBLIC_DESIGN_PROVENANCE = 'changsha-civic-design-standard';

export const PUBLIC_DESIGN_WEATHERS = Object.freeze([
  'clear',
  'cloudy',
  'overcast',
  'drizzle',
  'rain',
  'heavy-rain',
  'mist',
  'fog',
  'haze',
]);

const WEATHER_SET = new Set(PUBLIC_DESIGN_WEATHERS);

const FOOTPRINT_LIMITS = Object.freeze({
  minWidthM: 2.0,
  maxWidthM: 80.0,
  minDepthM: 2.0,
  maxDepthM: 60.0,
  defaultWidthM: 12.0,
  defaultDepthM: 8.0,
  defaultHour: 19.0,
});

function freezeDeep(value) {
  if (!value || typeof value !== 'object') return value;
  for (const nested of Object.values(value)) {
    freezeDeep(nested);
  }
  return Object.freeze(value);
}

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function smoothstep(edge0, edge1, x) {
  if (edge1 === edge0) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

function normalizeHour(hour) {
  if (typeof hour !== 'number' || !Number.isFinite(hour)) {
    return FOOTPRINT_LIMITS.defaultHour;
  }
  const wrapped = ((hour % 24) + 24) % 24;
  return round3(wrapped);
}

function normalizeWeather(weather) {
  if (typeof weather !== 'string') return 'clear';
  const normalized = weather.trim().toLowerCase();
  return WEATHER_SET.has(normalized) ? normalized : 'clear';
}

function normalizeDimension(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return fallback;
  }
  return round3(clamp(value, min, max));
}

function computeNocturnalResponse(hour, weather, nightLighting) {
  let timeFactor = 0;
  let phase = 'day';

  if (hour >= 6.5 && hour <= 18.0) {
    timeFactor = 0;
    phase = 'day';
  } else if (hour > 18.0 && hour < 19.75) {
    timeFactor = smoothstep(18.0, 19.75, hour);
    phase = 'blue-hour';
  } else if (hour >= 19.75 || hour <= 5.25) {
    timeFactor = 1;
    phase = 'night';
  } else {
    timeFactor = 1 - smoothstep(5.25, 6.5, hour);
    phase = 'dawn';
  }

  let weatherFactor = 1.0;
  if (weather === 'cloudy' || weather === 'overcast') {
    weatherFactor = 0.95;
  } else if (weather === 'drizzle') {
    weatherFactor = clamp((nightLighting.rainAttenuation + 1) * 0.5, 0.5, 0.98);
  } else if (weather === 'rain') {
    weatherFactor = nightLighting.rainAttenuation;
  } else if (weather === 'heavy-rain') {
    weatherFactor = nightLighting.rainAttenuation * 0.9;
  } else if (weather === 'mist' || weather === 'fog' || weather === 'haze') {
    weatherFactor = nightLighting.fogAttenuation;
  }

  const rawIntensity = nightLighting.baseEmissiveIntensity * timeFactor * weatherFactor;
  const emissiveIntensity = timeFactor === 0 ? 0 : round3(clamp(rawIntensity, 0, 1));

  return {
    phase,
    timeFactor: round3(timeFactor),
    weatherFactor: round3(weatherFactor),
    emissiveIntensity,
  };
}

function instantiateBlueprintPart(template, widthM, depthM, emissiveIntensity, kitEmissiveHex) {
  const halfW = widthM * 0.5;
  const halfD = depthM * 0.5;

  const rawSx = template.widthRatio != null ? widthM * template.widthRatio : template.sizeM[0];
  const rawSy = template.sizeM[1];
  const rawSz = template.depthRatio != null ? depthM * template.depthRatio : template.sizeM[2];

  const maxSx = Math.max(0.06, widthM * (template.maxWidthRatio ?? 0.98));
  const maxSz = Math.max(0.06, depthM * (template.maxDepthRatio ?? 0.98));

  const sx = round3(clamp(rawSx, 0.04, Math.min(widthM, maxSx)));
  const sy = round3(clamp(rawSy, 0.02, 12.0));
  const sz = round3(clamp(rawSz, 0.04, Math.min(depthM, maxSz)));

  const targetX = template.nx * halfW;
  const targetZ = template.nz * halfD;
  const baseY = clamp(template.baseY, 0, 10.0);

  const maxCenterX = Math.max(0, halfW - sx * 0.5);
  const maxCenterZ = Math.max(0, halfD - sz * 0.5);

  const cx = round3(clamp(targetX, -maxCenterX, maxCenterX));
  const cy = round3(baseY + sy * 0.5);
  const cz = round3(clamp(targetZ, -maxCenterZ, maxCenterZ));

  const minX = round3(cx - sx * 0.5);
  const maxX = round3(cx + sx * 0.5);
  const minY = round3(cy - sy * 0.5);
  const maxY = round3(cy + sy * 0.5);
  const minZ = round3(cz - sz * 0.5);
  const maxZ = round3(cz + sz * 0.5);

  const partEmissive = template.emissive
    ? round3(clamp(emissiveIntensity * (template.emissiveScale ?? 1.0), 0, 1))
    : 0;

  return {
    id: template.id,
    label: template.label,
    role: template.role,
    batchGroup: template.batchGroup,
    position: [cx, cy, cz],
    size: [sx, sy, sz],
    colorHex: template.colorHex,
    emissiveIntensity: partEmissive,
    emissiveHex: template.emissive ? (template.emissiveHex ?? kitEmissiveHex) : null,
    bounds: { minX, maxX, minY, maxY, minZ, maxZ },
  };
}

export const CHANGSHA_PUBLIC_DESIGN_KITS = freezeDeep({
  'xiangjiang-waterfront-balcony': {
    id: 'xiangjiang-waterfront-balcony',
    name: '湘江风光带亲水观江挑台',
    category: 'waterfront',
    districtArchetype: '湘江风光带亲水漫步段',
    provenance: PUBLIC_DESIGN_PROVENANCE,
    estimated: true,
    pointLightCount: 0,
    basis: '依据长沙湘江风光带亲水挑台、花岗岩护栏、防洪水位标尺、夜跑彩色塑胶步道与沿江长椅市政通用规格编制，不含未测绘坐标，0 动态点光源',
    dimensions: {
      nominalWidthM: 14.0,
      nominalDepthM: 7.5,
      minWidthM: 6.0,
      minDepthM: 4.0,
      maxHeightM: 2.65,
      clearPassageWidthM: 2.4,
      railingHeightM: 1.12,
      floodGaugeHeightM: 2.6,
      runningTrackWidthM: 1.85,
      benchLengthM: 2.1,
    },
    materials: {
      graniteDeckHex: 0x9c988f,
      graniteRailHex: 0x86837c,
      stainlessHandrailHex: 0xc2c8ce,
      runningTrackHex: 0x2f6d8f,
      laneLineHex: 0xf1ece1,
      timberBenchHex: 0x8c5a38,
      floodGaugeHex: 0xdbe3ea,
      tactileYellowHex: 0xd9a926,
      emissiveHex: 0xffd599,
      roughness: { stone: 0.84, metal: 0.32, track: 0.78, timber: 0.72 },
    },
    nightLighting: {
      strategy: 'emissive-only',
      baseEmissiveIntensity: 0.56,
      blueHourMultiplier: 0.72,
      rainAttenuation: 0.82,
      fogAttenuation: 0.70,
      colorHex: 0xffd599,
      description: '护栏底部内嵌暖白防眩线性灯带与水位标尺柔和背光，零点光源溢出',
    },
    shelter: {
      hasCanopy: false,
      baseCoverage: 0,
      rainProtectionNote: '开敞式亲水挑台无顶棚，依靠微坡花岗岩铺装与槽式排水速干',
    },
    accessibility: {
      wheelchairAccessible: true,
      tactilePaving: true,
      stepFreeEntry: true,
      rampSlopeMax: 0.05,
      elevatorShaft: false,
      thirdRestroom: false,
      clearPathMinM: 2.0,
      features: [
        '临江挑台与步道零高差平接',
        '护栏前缘连续盲道提示带',
        '双高度不锈钢扶手与轮椅观江低栏段',
      ],
    },
    drawCallBudget: {
      maxInstancedBatches: 5,
      batchGroups: ['stone-concrete', 'coated-metal', 'epdm-surface', 'timber-fixture', 'emissive-strip'],
    },
    blueprintParts: [
      {
        id: 'cantilever-deck',
        label: '亲水花岗岩挑台甲板',
        role: 'deck',
        batchGroup: 'stone-concrete',
        nx: 0,
        nz: 0,
        baseY: 0,
        widthRatio: 0.98,
        depthRatio: 0.96,
        sizeM: [13.6, 0.24, 7.2],
        colorHex: 0x9c988f,
      },
      {
        id: 'granite-balustrade-front',
        label: '临江花岗岩防撞护栏',
        role: 'railing',
        batchGroup: 'stone-concrete',
        nx: 0,
        nz: -0.92,
        baseY: 0.24,
        widthRatio: 0.96,
        sizeM: [13.2, 1.05, 0.26],
        colorHex: 0x86837c,
      },
      {
        id: 'stainless-handrail',
        label: '护栏顶不锈钢扶手',
        role: 'railing',
        batchGroup: 'coated-metal',
        nx: 0,
        nz: -0.92,
        baseY: 1.29,
        widthRatio: 0.96,
        sizeM: [13.2, 0.07, 0.1],
        colorHex: 0xc2c8ce,
      },
      {
        id: 'flood-level-gauge',
        label: '湘江防洪水位标尺柱',
        role: 'gauge',
        batchGroup: 'coated-metal',
        nx: -0.82,
        nz: -0.82,
        baseY: 0.24,
        sizeM: [0.34, 2.38, 0.26],
        colorHex: 0xdbe3ea,
        emissive: true,
        emissiveScale: 0.65,
        emissiveHex: 0xeaf4ff,
      },
      {
        id: 'night-run-track',
        label: '夜跑彩色塑胶步道',
        role: 'track',
        batchGroup: 'epdm-surface',
        nx: 0,
        nz: 0.66,
        baseY: 0.24,
        widthRatio: 0.96,
        depthRatio: 0.26,
        sizeM: [13.2, 0.04, 1.85],
        colorHex: 0x2f6d8f,
      },
      {
        id: 'night-run-lane-line',
        label: '夜跑步道双线标线',
        role: 'marking',
        batchGroup: 'epdm-surface',
        nx: 0,
        nz: 0.66,
        baseY: 0.28,
        widthRatio: 0.94,
        sizeM: [12.8, 0.02, 0.12],
        colorHex: 0xf1ece1,
      },
      {
        id: 'waterfront-bench-west',
        label: '沿江防腐木休憩长椅（西）',
        role: 'bench',
        batchGroup: 'timber-fixture',
        nx: -0.42,
        nz: -0.18,
        baseY: 0.24,
        sizeM: [2.1, 0.46, 0.56],
        colorHex: 0x8c5a38,
      },
      {
        id: 'waterfront-bench-east',
        label: '沿江防腐木休憩长椅（东）',
        role: 'bench',
        batchGroup: 'timber-fixture',
        nx: 0.42,
        nz: -0.18,
        baseY: 0.24,
        sizeM: [2.1, 0.46, 0.56],
        colorHex: 0x8c5a38,
      },
      {
        id: 'tactile-edge-strip',
        label: '挑台临边提示盲道',
        role: 'tactile',
        batchGroup: 'epdm-surface',
        nx: 0,
        nz: -0.74,
        baseY: 0.24,
        widthRatio: 0.92,
        sizeM: [12.6, 0.025, 0.3],
        colorHex: 0xd9a926,
      },
      {
        id: 'under-rail-glow-strip',
        label: '护栏下沿夜间柔和灯带',
        role: 'lighting-strip',
        batchGroup: 'emissive-strip',
        nx: 0,
        nz: -0.84,
        baseY: 0.98,
        widthRatio: 0.92,
        sizeM: [12.6, 0.06, 0.06],
        colorHex: 0xffe4b8,
        emissive: true,
        emissiveScale: 1.0,
      },
    ],
  },

  'metro-exit-civic-plaza': {
    id: 'metro-exit-civic-plaza',
    name: '长沙地铁口无障碍广场与非机动车停放框',
    category: 'transit-plaza',
    districtArchetype: '长沙地铁出入口市政接驳广场',
    provenance: PUBLIC_DESIGN_PROVENANCE,
    estimated: true,
    pointLightCount: 0,
    basis: '依据长沙地铁标准玻璃钢构雨棚、垂直无障碍直梯玻璃井、共享单车与电动车电子围栏白线框及盲道接驳规范编制，0 动态点光源',
    dimensions: {
      nominalWidthM: 14.0,
      nominalDepthM: 9.0,
      minWidthM: 7.0,
      minDepthM: 5.0,
      maxHeightM: 4.2,
      clearPassageWidthM: 3.0,
      canopyClearanceM: 3.25,
      elevatorShaftWidthM: 2.35,
      bikeCorralWidthM: 4.8,
      bikeCorralDepthM: 2.1,
    },
    materials: {
      plazaStoneHex: 0x8f949a,
      steelFrameHex: 0x3b4652,
      canopyGlassHex: 0x88b4cc,
      metroRedAccentHex: 0xc8322c,
      elevatorGlassHex: 0x9cc4d8,
      corralLineHex: 0xf4f6f8,
      tactileYellowHex: 0xdca822,
      emissiveHex: 0xfff0d6,
      roughness: { stone: 0.82, metal: 0.35, glass: 0.14 },
    },
    nightLighting: {
      strategy: 'emissive-only',
      baseEmissiveIntensity: 0.68,
      blueHourMultiplier: 0.78,
      rainAttenuation: 0.84,
      fogAttenuation: 0.72,
      colorHex: 0xfff0d6,
      description: '地铁口出入口编号灯箱、雨棚檐口柔光条与直梯轿厢呼梯指示微光',
    },
    shelter: {
      hasCanopy: true,
      baseCoverage: 0.64,
      rainProtectionNote: '钢构夹胶玻璃雨棚覆盖出入口梯道与直梯门厅，雨天可避雨整伞',
    },
    accessibility: {
      wheelchairAccessible: true,
      tactilePaving: true,
      stepFreeEntry: true,
      rampSlopeMax: 0.06,
      elevatorShaft: true,
      thirdRestroom: false,
      clearPathMinM: 2.2,
      features: [
        '独立玻璃井垂直无障碍直梯直达站厅层',
        '出入口—直梯—市政人行道连续盲道接驳',
        '共享单车与电驴停放区电子围栏白线分离，不占通行主道',
      ],
    },
    drawCallBudget: {
      maxInstancedBatches: 5,
      batchGroups: ['stone-concrete', 'coated-metal', 'glazing-canopy', 'tactile-marking', 'emissive-signage'],
    },
    blueprintParts: [
      {
        id: 'metro-plaza-apron',
        label: '站口花岗岩接驳铺装',
        role: 'deck',
        batchGroup: 'stone-concrete',
        nx: 0,
        nz: 0,
        baseY: 0,
        widthRatio: 0.98,
        depthRatio: 0.98,
        sizeM: [13.7, 0.14, 8.8],
        colorHex: 0x8f949a,
      },
      {
        id: 'metro-exit-shell',
        label: '地铁出入口钢构侧墙框架',
        role: 'structure',
        batchGroup: 'coated-metal',
        nx: -0.24,
        nz: -0.22,
        baseY: 0.14,
        widthRatio: 0.48,
        depthRatio: 0.44,
        sizeM: [6.4, 4.05, 3.8],
        colorHex: 0x3b4652,
      },
      {
        id: 'metro-glass-canopy',
        label: '长沙地铁标准玻璃钢构雨棚',
        role: 'canopy',
        batchGroup: 'glazing-canopy',
        nx: -0.22,
        nz: -0.18,
        baseY: 4.19,
        widthRatio: 0.56,
        depthRatio: 0.54,
        sizeM: [7.4, 0.24, 4.6],
        colorHex: 0x88b4cc,
      },
      {
        id: 'metro-exit-fascia',
        label: '地铁出入口识别楣板灯箱',
        role: 'signage',
        batchGroup: 'emissive-signage',
        nx: -0.22,
        nz: 0.36,
        baseY: 4.11,
        widthRatio: 0.46,
        sizeM: [6.0, 0.42, 0.22],
        colorHex: 0xc8322c,
        emissive: true,
        emissiveScale: 1.0,
        emissiveHex: 0xffd9cc,
      },
      {
        id: 'accessible-elevator-shaft',
        label: '无障碍直梯玻璃井道',
        role: 'elevator',
        batchGroup: 'glazing-canopy',
        nx: 0.58,
        nz: -0.44,
        baseY: 0.14,
        sizeM: [2.35, 3.85, 2.35],
        colorHex: 0x9cc4d8,
      },
      {
        id: 'elevator-call-beacon',
        label: '无障碍直梯夜间标识灯带',
        role: 'signage',
        batchGroup: 'emissive-signage',
        nx: 0.58,
        nz: -0.06,
        baseY: 2.65,
        sizeM: [1.4, 0.28, 0.12],
        colorHex: 0xe6f2ff,
        emissive: true,
        emissiveScale: 0.85,
      },
      {
        id: 'bike-corral-frame',
        label: '共享单车/电驴电子围栏白线停放框',
        role: 'marking',
        batchGroup: 'tactile-marking',
        nx: 0.52,
        nz: 0.62,
        baseY: 0.14,
        widthRatio: 0.38,
        depthRatio: 0.28,
        sizeM: [4.8, 0.03, 2.1],
        colorHex: 0xf4f6f8,
      },
      {
        id: 'bike-corral-divider',
        label: '单车与电驴分区隔离矮桩',
        role: 'bollard',
        batchGroup: 'coated-metal',
        nx: 0.52,
        nz: 0.62,
        baseY: 0.17,
        sizeM: [0.12, 0.62, 1.8],
        colorHex: 0x4b5663,
      },
      {
        id: 'tactile-guide-path',
        label: '站口至直梯连续接驳盲道',
        role: 'tactile',
        batchGroup: 'tactile-marking',
        nx: 0.06,
        nz: 0.72,
        baseY: 0.14,
        widthRatio: 0.76,
        sizeM: [9.6, 0.025, 0.35],
        colorHex: 0xdca822,
      },
    ],
  },

  'wuyi-underground-passage': {
    id: 'wuyi-underground-passage',
    name: '五一广场/黄兴路地下过街通道出入口',
    category: 'underground-crossing',
    districtArchetype: '五一商圈/黄兴路核心地下过街口',
    provenance: PUBLIC_DESIGN_PROVENANCE,
    estimated: true,
    pointLightCount: 0,
    basis: '依据长沙五一广场与黄兴路地下过街通道出入口梯道井口、扶梯玻璃遮雨棚及双向街区导视灯箱市政规格编制，0 动态点光源',
    dimensions: {
      nominalWidthM: 12.0,
      nominalDepthM: 6.5,
      minWidthM: 6.0,
      minDepthM: 3.8,
      maxHeightM: 3.55,
      clearPassageWidthM: 2.8,
      canopyClearanceM: 2.95,
      escalatorWidthM: 1.35,
      lightboxWidthM: 2.4,
    },
    materials: {
      parapetGraniteHex: 0x777b82,
      canopySteelHex: 0x343d47,
      canopyGlassHex: 0x8eb0c4,
      escalatorStepHex: 0x525a64,
      lightboxFrameHex: 0x263240,
      lightboxFaceHex: 0x1e4d7a,
      tactileYellowHex: 0xd9a820,
      emissiveHex: 0xdff0ff,
      roughness: { stone: 0.80, metal: 0.34, glass: 0.15 },
    },
    nightLighting: {
      strategy: 'emissive-only',
      baseEmissiveIntensity: 0.72,
      blueHourMultiplier: 0.80,
      rainAttenuation: 0.85,
      fogAttenuation: 0.74,
      colorHex: 0xdff0ff,
      description: '双向街区导视灯箱（五一大道/黄兴路/解放西路等方向）与扶梯雨棚内沿柔和导引条',
    },
    shelter: {
      hasCanopy: true,
      baseCoverage: 0.76,
      rainProtectionNote: '全幅钢构玻璃扶梯遮雨棚与入口截水沟，保障雨天扶梯防滑安全',
    },
    accessibility: {
      wheelchairAccessible: true,
      tactilePaving: true,
      stepFreeEntry: true,
      rampSlopeMax: 0.08,
      elevatorShaft: false,
      thirdRestroom: false,
      clearPathMinM: 2.0,
      features: [
        '扶梯与缓步梯双通道分流并设防滑踏面',
        '入口前缘防积水截水格栅与提示盲道',
        '高对比度双面街区方向导视灯箱，夜间辨识清晰',
      ],
    },
    drawCallBudget: {
      maxInstancedBatches: 5,
      batchGroups: ['stone-concrete', 'coated-metal', 'glazing-canopy', 'tactile-marking', 'emissive-signage'],
    },
    blueprintParts: [
      {
        id: 'passage-entry-apron',
        label: '地下通道口防滑花岗岩平台',
        role: 'deck',
        batchGroup: 'stone-concrete',
        nx: 0,
        nz: 0,
        baseY: 0,
        widthRatio: 0.98,
        depthRatio: 0.96,
        sizeM: [11.6, 0.14, 6.2],
        colorHex: 0x777b82,
      },
      {
        id: 'passage-well-parapet',
        label: '过街通道井口花岗岩矮墙',
        role: 'parapet',
        batchGroup: 'stone-concrete',
        nx: -0.1,
        nz: 0,
        baseY: 0.14,
        widthRatio: 0.72,
        depthRatio: 0.68,
        sizeM: [8.4, 1.05, 4.2],
        colorHex: 0x6c7078,
      },
      {
        id: 'escalator-lane',
        label: '双向自动扶梯井道',
        role: 'escalator',
        batchGroup: 'coated-metal',
        nx: -0.1,
        nz: -0.16,
        baseY: 0.14,
        widthRatio: 0.62,
        depthRatio: 0.24,
        sizeM: [7.2, 0.78, 1.4],
        colorHex: 0x525a64,
      },
      {
        id: 'escalator-rain-canopy',
        label: '扶梯钢构玻璃遮雨棚',
        role: 'canopy',
        batchGroup: 'glazing-canopy',
        nx: -0.06,
        nz: 0,
        baseY: 2.95,
        widthRatio: 0.82,
        depthRatio: 0.78,
        sizeM: [9.6, 0.26, 4.9],
        colorHex: 0x8eb0c4,
      },
      {
        id: 'canopy-support-portal',
        label: '遮雨棚门式钢柱框架',
        role: 'structure',
        batchGroup: 'coated-metal',
        nx: 0.34,
        nz: 0,
        baseY: 0.14,
        depthRatio: 0.72,
        sizeM: [0.32, 2.81, 4.4],
        colorHex: 0x343d47,
      },
      {
        id: 'bidirectional-wayfinding-lightbox',
        label: '双向街区导视灯箱',
        role: 'signage',
        batchGroup: 'emissive-signage',
        nx: 0.68,
        nz: 0,
        baseY: 0.34,
        sizeM: [0.42, 2.45, 2.2],
        colorHex: 0x1e4d7a,
        emissive: true,
        emissiveScale: 1.0,
        emissiveHex: 0xdff0ff,
      },
      {
        id: 'drainage-grate',
        label: '入口防滑截水格栅',
        role: 'drainage',
        batchGroup: 'coated-metal',
        nx: 0.46,
        nz: 0,
        baseY: 0.14,
        depthRatio: 0.64,
        sizeM: [0.36, 0.03, 3.8],
        colorHex: 0x464e56,
      },
      {
        id: 'tactile-entry-pad',
        label: '通道入口盲道提示垫',
        role: 'tactile',
        batchGroup: 'tactile-marking',
        nx: 0.56,
        nz: 0,
        baseY: 0.14,
        depthRatio: 0.64,
        sizeM: [0.42, 0.025, 3.8],
        colorHex: 0xd9a820,
      },
    ],
  },

  'pedestrian-overpass-changsha': {
    id: 'pedestrian-overpass-changsha',
    name: '长沙主干道人行过街天桥节点',
    category: 'elevated-crossing',
    districtArchetype: '城市主干道无障碍人行天桥',
    provenance: PUBLIC_DESIGN_PROVENANCE,
    estimated: true,
    pointLightCount: 0,
    basis: '依据长沙主干道人行过街天桥防滑桥面、无障碍坡道/直梯井与时令花箱护栏市政标准编制，0 动态点光源',
    dimensions: {
      nominalWidthM: 18.0,
      nominalDepthM: 7.0,
      minWidthM: 8.0,
      minDepthM: 4.5,
      maxHeightM: 5.8,
      clearPassageWidthM: 3.2,
      bridgeDeckHeightM: 4.6,
      railingHeightM: 1.15,
      rampSlope: 0.083,
    },
    materials: {
      deckAntislipHex: 0x6d747c,
      steelGirderHex: 0x4b5662,
      railingHex: 0x9fa8b2,
      planterBoxHex: 0x7b563c,
      foliageHex: 0x4c7a47,
      elevatorGlassHex: 0x92bdd4,
      emissiveHex: 0xffe9c2,
      roughness: { deck: 0.88, metal: 0.36, glass: 0.16, foliage: 0.85 },
    },
    nightLighting: {
      strategy: 'emissive-only',
      baseEmissiveIntensity: 0.54,
      blueHourMultiplier: 0.74,
      rainAttenuation: 0.82,
      fogAttenuation: 0.69,
      colorHex: 0xffe9c2,
      description: '天桥扶手内侧防眩线性导向条与直梯出入口柔和门头微光',
    },
    shelter: {
      hasCanopy: false,
      baseCoverage: 0.14,
      rainProtectionNote: '直梯候梯井口局部遮雨，桥面采用防滑彩色微表处与两侧排水口',
    },
    accessibility: {
      wheelchairAccessible: true,
      tactilePaving: true,
      stepFreeEntry: true,
      rampSlopeMax: 0.083,
      elevatorShaft: true,
      thirdRestroom: false,
      clearPathMinM: 2.4,
      features: [
        '主桥配备无障碍缓坡与垂直无障碍电梯井',
        '桥面采用高摩擦系数防滑铺装',
        '两侧花箱护栏防抛物兼顾立体绿化',
      ],
    },
    drawCallBudget: {
      maxInstancedBatches: 5,
      batchGroups: ['stone-concrete', 'coated-metal', 'glazing-canopy', 'planter-foliage', 'emissive-strip'],
    },
    blueprintParts: [
      {
        id: 'bridge-pier-west',
        label: '天桥西侧混凝土桥墩',
        role: 'pier',
        batchGroup: 'stone-concrete',
        nx: -0.68,
        nz: 0,
        baseY: 0,
        sizeM: [1.1, 4.4, 1.4],
        colorHex: 0x868c92,
      },
      {
        id: 'bridge-pier-east',
        label: '天桥东侧混凝土桥墩',
        role: 'pier',
        batchGroup: 'stone-concrete',
        nx: 0.68,
        nz: 0,
        baseY: 0,
        sizeM: [1.1, 4.4, 1.4],
        colorHex: 0x868c92,
      },
      {
        id: 'antislip-bridge-deck',
        label: '防滑主桥人行桥面',
        role: 'deck',
        batchGroup: 'coated-metal',
        nx: 0,
        nz: 0,
        baseY: 4.4,
        widthRatio: 0.98,
        depthRatio: 0.54,
        sizeM: [17.4, 0.34, 3.6],
        colorHex: 0x6d747c,
      },
      {
        id: 'planter-box-guardrail-north',
        label: '北侧花箱护栏与绿化带',
        role: 'planter',
        batchGroup: 'planter-foliage',
        nx: 0,
        nz: -0.46,
        baseY: 4.74,
        widthRatio: 0.96,
        sizeM: [17.0, 1.05, 0.42],
        colorHex: 0x4c7a47,
      },
      {
        id: 'planter-box-guardrail-south',
        label: '南侧花箱护栏与绿化带',
        role: 'planter',
        batchGroup: 'planter-foliage',
        nx: 0,
        nz: 0.46,
        baseY: 4.74,
        widthRatio: 0.96,
        sizeM: [17.0, 1.05, 0.42],
        colorHex: 0x4c7a47,
      },
      {
        id: 'overpass-elevator-shaft',
        label: '天桥无障碍垂直电梯井',
        role: 'elevator',
        batchGroup: 'glazing-canopy',
        nx: -0.76,
        nz: 0.72,
        baseY: 0,
        sizeM: [2.2, 5.6, 2.2],
        colorHex: 0x92bdd4,
      },
      {
        id: 'accessible-ramp-run',
        label: '无障碍缓坡接驳坡道',
        role: 'ramp',
        batchGroup: 'stone-concrete',
        nx: 0.32,
        nz: 0.76,
        baseY: 0,
        widthRatio: 0.56,
        sizeM: [9.2, 1.85, 1.65],
        colorHex: 0x7b828a,
      },
      {
        id: 'overpass-handrail-glow',
        label: '天桥扶手内侧防眩夜间灯带',
        role: 'lighting-strip',
        batchGroup: 'emissive-strip',
        nx: 0,
        nz: -0.4,
        baseY: 5.45,
        widthRatio: 0.94,
        sizeM: [16.6, 0.06, 0.06],
        colorHex: 0xffe9c2,
        emissive: true,
        emissiveScale: 1.0,
      },
    ],
  },

  'changsha-pocket-park': {
    id: 'changsha-pocket-park',
    name: '长沙老城区街头口袋公园',
    category: 'pocket-park',
    districtArchetype: '老城区街巷转角口袋绿地',
    provenance: PUBLIC_DESIGN_PROVENANCE,
    estimated: true,
    pointLightCount: 0,
    basis: '依据长沙老城区街头口袋公园香樟树池、花岗岩石桌石凳、纳凉廊架与社区公告栏通用市政尺寸编制，0 动态点光源',
    dimensions: {
      nominalWidthM: 12.0,
      nominalDepthM: 10.0,
      minWidthM: 5.5,
      minDepthM: 5.0,
      maxHeightM: 4.8,
      clearPassageWidthM: 1.8,
      pergolaHeightM: 2.85,
      treeBedSizeM: 2.4,
      tableDiameterM: 1.05,
    },
    materials: {
      permeableBrickHex: 0x9d9082,
      graniteCurbHex: 0x7e8082,
      camphorTrunkHex: 0x5d4736,
      camphorCrownHex: 0x3b6940,
      stoneFurnitureHex: 0xaab0b5,
      pergolaTimberHex: 0x7a4e32,
      noticeboardFrameHex: 0x3b4c5c,
      emissiveHex: 0xffdfaa,
      roughness: { stone: 0.86, timber: 0.76, foliage: 0.88, metal: 0.38 },
    },
    nightLighting: {
      strategy: 'emissive-only',
      baseEmissiveIntensity: 0.48,
      blueHourMultiplier: 0.72,
      rainAttenuation: 0.80,
      fogAttenuation: 0.68,
      colorHex: 0xffdfaa,
      description: '社区公告栏顶沿柔光灯条与纳凉廊架低眩光暖白氛围条，护眼不扰民',
    },
    shelter: {
      hasCanopy: true,
      baseCoverage: 0.34,
      rainProtectionNote: '纳凉廊架带局部耐力板防雨顶，可为居民提供歇脚遮阴与阵雨暂避',
    },
    accessibility: {
      wheelchairAccessible: true,
      tactilePaving: true,
      stepFreeEntry: true,
      rampSlopeMax: 0.05,
      elevatorShaft: false,
      thirdRestroom: false,
      clearPathMinM: 1.6,
      features: [
        '街角入口零高差透水砖顺接人行道',
        '石桌旁预留轮椅停靠净空位',
        '低矮花岗岩树池坐凳兼作老少休憩位',
      ],
    },
    drawCallBudget: {
      maxInstancedBatches: 5,
      batchGroups: ['stone-concrete', 'timber-fixture', 'planter-foliage', 'coated-metal', 'emissive-signage'],
    },
    blueprintParts: [
      {
        id: 'permeable-plaza-pad',
        label: '透水砖口袋公园铺装',
        role: 'deck',
        batchGroup: 'stone-concrete',
        nx: 0,
        nz: 0,
        baseY: 0,
        widthRatio: 0.98,
        depthRatio: 0.98,
        sizeM: [11.7, 0.1, 9.8],
        colorHex: 0x9d9082,
      },
      {
        id: 'camphor-tree-planter',
        label: '花岗岩香樟树池坐凳',
        role: 'planter',
        batchGroup: 'stone-concrete',
        nx: -0.52,
        nz: -0.44,
        baseY: 0.1,
        sizeM: [2.4, 0.46, 2.4],
        colorHex: 0x7e8082,
      },
      {
        id: 'camphor-tree-canopy',
        label: '老城区香樟树冠与主干',
        role: 'foliage',
        batchGroup: 'planter-foliage',
        nx: -0.52,
        nz: -0.44,
        baseY: 0.56,
        sizeM: [2.6, 4.1, 2.6],
        colorHex: 0x3b6940,
      },
      {
        id: 'shade-pergola-posts',
        label: '木钢纳凉廊架立柱',
        role: 'structure',
        batchGroup: 'timber-fixture',
        nx: 0.36,
        nz: -0.34,
        baseY: 0.1,
        widthRatio: 0.44,
        depthRatio: 0.36,
        sizeM: [4.8, 2.65, 3.2],
        colorHex: 0x7a4e32,
      },
      {
        id: 'shade-pergola-roof',
        label: '纳凉廊架遮阳挡雨格栅顶',
        role: 'canopy',
        batchGroup: 'timber-fixture',
        nx: 0.36,
        nz: -0.34,
        baseY: 2.75,
        widthRatio: 0.48,
        depthRatio: 0.40,
        sizeM: [5.2, 0.18, 3.6],
        colorHex: 0x6b432a,
      },
      {
        id: 'stone-table',
        label: '花岗岩棋艺石桌',
        role: 'table',
        batchGroup: 'stone-concrete',
        nx: 0.36,
        nz: -0.34,
        baseY: 0.1,
        sizeM: [1.05, 0.74, 1.05],
        colorHex: 0xaab0b5,
      },
      {
        id: 'stone-stools-pair-a',
        label: '配套花岗岩石凳组（南北）',
        role: 'bench',
        batchGroup: 'stone-concrete',
        nx: 0.36,
        nz: 0.12,
        baseY: 0.1,
        sizeM: [1.45, 0.42, 0.42],
        colorHex: 0x9ca2a8,
      },
      {
        id: 'community-noticeboard',
        label: '社区便民公告栏',
        role: 'signage',
        batchGroup: 'coated-metal',
        nx: -0.44,
        nz: 0.56,
        baseY: 0.1,
        sizeM: [2.2, 2.15, 0.36],
        colorHex: 0x3b4c5c,
      },
      {
        id: 'noticeboard-glow-bar',
        label: '公告栏檐下柔光阅读灯条',
        role: 'lighting-strip',
        batchGroup: 'emissive-signage',
        nx: -0.44,
        nz: 0.62,
        baseY: 2.02,
        sizeM: [2.0, 0.08, 0.08],
        colorHex: 0xffdfaa,
        emissive: true,
        emissiveScale: 1.0,
      },
    ],
  },

  'community-fitness-corner': {
    id: 'community-fitness-corner',
    name: '长沙老小区/江畔社区健身角',
    category: 'community-fitness',
    districtArchetype: '老旧小区与沿江全民健身路径点',
    provenance: PUBLIC_DESIGN_PROVENANCE,
    estimated: true,
    pointLightCount: 0,
    basis: '依据长沙社区常见全民健身路径（双位漫步机、高低单杠、太极揉推器、EPDM 缓冲塑胶地垫）通用尺寸编制，0 动态点光源',
    dimensions: {
      nominalWidthM: 10.0,
      nominalDepthM: 7.0,
      minWidthM: 5.0,
      minDepthM: 4.0,
      maxHeightM: 2.55,
      clearPassageWidthM: 1.6,
      matThicknessM: 0.04,
      barHeightM: 2.35,
    },
    materials: {
      epdmMatHex: 0xb84a39,
      epdmBorderHex: 0x3f6b8a,
      equipmentBlueHex: 0x2268a8,
      equipmentYellowHex: 0xd99b1e,
      steelPostHex: 0xd6dce2,
      benchWoodHex: 0x8a5b3c,
      emissiveHex: 0xffe4b3,
      roughness: { mat: 0.86, metal: 0.34, timber: 0.74 },
    },
    nightLighting: {
      strategy: 'emissive-only',
      baseEmissiveIntensity: 0.42,
      blueHourMultiplier: 0.70,
      rainAttenuation: 0.79,
      fogAttenuation: 0.66,
      colorHex: 0xffe4b3,
      description: '场地边角低矮提示柱帽微光与器材安全说明牌柔和顶光，避免直射居民楼窗',
    },
    shelter: {
      hasCanopy: false,
      baseCoverage: 0,
      rainProtectionNote: '露天弹性塑胶健身场地，表面排水微孔防滑',
    },
    accessibility: {
      wheelchairAccessible: true,
      tactilePaving: false,
      stepFreeEntry: true,
      rampSlopeMax: 0.04,
      elevatorShaft: false,
      thirdRestroom: false,
      clearPathMinM: 1.5,
      features: [
        '缓冲塑胶地垫与周边步道平顺零台阶衔接',
        '太极揉推器采用上肢友好高度，轮椅与长者皆可使用',
        '器材间距留足安全摆动净空',
      ],
    },
    drawCallBudget: {
      maxInstancedBatches: 4,
      batchGroups: ['epdm-surface', 'coated-metal', 'timber-fixture', 'emissive-strip'],
    },
    blueprintParts: [
      {
        id: 'epdm-safety-mat',
        label: '弹性减震塑胶安全地垫',
        role: 'deck',
        batchGroup: 'epdm-surface',
        nx: 0,
        nz: 0,
        baseY: 0,
        widthRatio: 0.96,
        depthRatio: 0.94,
        sizeM: [9.6, 0.05, 6.5],
        colorHex: 0xb84a39,
      },
      {
        id: 'air-walker-unit',
        label: '双位太空漫步机',
        role: 'equipment',
        batchGroup: 'coated-metal',
        nx: -0.46,
        nz: -0.24,
        baseY: 0.05,
        sizeM: [1.95, 1.45, 0.95],
        colorHex: 0x2268a8,
      },
      {
        id: 'horizontal-bar-unit',
        label: '高低双跨单杠',
        role: 'equipment',
        batchGroup: 'coated-metal',
        nx: 0.04,
        nz: -0.34,
        baseY: 0.05,
        sizeM: [2.45, 2.35, 0.42],
        colorHex: 0xd99b1e,
      },
      {
        id: 'taiji-wheel-unit',
        label: '四轮太极揉推器',
        role: 'equipment',
        batchGroup: 'coated-metal',
        nx: 0.54,
        nz: -0.2,
        baseY: 0.05,
        sizeM: [1.35, 1.42, 1.05],
        colorHex: 0x2268a8,
      },
      {
        id: 'fitness-info-board',
        label: '健身器材安全使用说明牌',
        role: 'signage',
        batchGroup: 'coated-metal',
        nx: -0.68,
        nz: 0.58,
        baseY: 0.05,
        sizeM: [1.15, 1.75, 0.16],
        colorHex: 0x3f6b8a,
      },
      {
        id: 'fitness-side-bench',
        label: '场边歇脚长凳',
        role: 'bench',
        batchGroup: 'timber-fixture',
        nx: 0.36,
        nz: 0.62,
        baseY: 0.05,
        sizeM: [1.9, 0.45, 0.48],
        colorHex: 0x8a5b3c,
      },
      {
        id: 'bollard-glow-cap',
        label: '健身角边缘低位柔光提示柱',
        role: 'lighting-strip',
        batchGroup: 'emissive-strip',
        nx: -0.84,
        nz: 0.72,
        baseY: 0.05,
        sizeM: [0.22, 0.85, 0.22],
        colorHex: 0xffe4b3,
        emissive: true,
        emissiveScale: 1.0,
      },
    ],
  },

  'civic-restroom-wayfinding': {
    id: 'civic-restroom-wayfinding',
    name: '长沙城市公共卫生间与第三卫生间',
    category: 'civic-sanitation',
    districtArchetype: '市政公园与街区公共卫生间',
    provenance: PUBLIC_DESIGN_PROVENANCE,
    estimated: true,
    pointLightCount: 0,
    basis: '依据长沙城市公共卫生间（含第三卫生间、无障碍坡道、母婴室与男女清晰导视、柔和夜间标识灯）市政规范编制，0 动态点光源',
    dimensions: {
      nominalWidthM: 10.0,
      nominalDepthM: 6.5,
      minWidthM: 5.5,
      minDepthM: 4.2,
      maxHeightM: 3.7,
      clearPassageWidthM: 1.8,
      rampSlope: 0.083,
      eavesOverhangM: 0.95,
    },
    materials: {
      wallStoneHex: 0xd5d0c7,
      roofDarkGrayHex: 0x434a52,
      timberLouverHex: 0x8d6342,
      rampConcreteHex: 0x9aa0a6,
      signNavyHex: 0x203b5c,
      tactileYellowHex: 0xdca822,
      emissiveHex: 0xfff3d9,
      roughness: { stone: 0.84, metal: 0.36, timber: 0.74 },
    },
    nightLighting: {
      strategy: 'emissive-only',
      baseEmissiveIntensity: 0.64,
      blueHourMultiplier: 0.78,
      rainAttenuation: 0.84,
      fogAttenuation: 0.73,
      colorHex: 0xfff3d9,
      description: '公共卫生间图标灯箱、第三卫生间/母婴室导视柔光牌与入口檐下导向微光',
    },
    shelter: {
      hasCanopy: true,
      baseCoverage: 0.84,
      rainProtectionNote: '深挑檐屋顶与入口雨棚完整遮蔽男女及第三卫生间门廊与无障碍坡道',
    },
    accessibility: {
      wheelchairAccessible: true,
      tactilePaving: true,
      stepFreeEntry: true,
      rampSlopeMax: 0.083,
      elevatorShaft: false,
      thirdRestroom: true,
      clearPathMinM: 1.5,
      features: [
        '独立第三卫生间（含无障碍洁具与母婴护理台导视）',
        '坡度不大于 1:12 的双扶手无障碍入口坡道',
        '男女、第三卫生间与母婴室高辨识图文导视及夜间柔和标识灯',
      ],
    },
    drawCallBudget: {
      maxInstancedBatches: 5,
      batchGroups: ['stone-concrete', 'coated-metal', 'timber-fixture', 'tactile-marking', 'emissive-signage'],
    },
    blueprintParts: [
      {
        id: 'restroom-base-pad',
        label: '卫生间防滑石材台基',
        role: 'deck',
        batchGroup: 'stone-concrete',
        nx: 0,
        nz: 0,
        baseY: 0,
        widthRatio: 0.98,
        depthRatio: 0.96,
        sizeM: [9.7, 0.16, 6.2],
        colorHex: 0x9aa0a6,
      },
      {
        id: 'restroom-pavilion',
        label: '公共卫生间主体建筑（男/女分厅）',
        role: 'structure',
        batchGroup: 'stone-concrete',
        nx: -0.14,
        nz: -0.14,
        baseY: 0.16,
        widthRatio: 0.66,
        depthRatio: 0.56,
        sizeM: [6.4, 2.95, 3.6],
        colorHex: 0xd5d0c7,
      },
      {
        id: 'third-restroom-bay',
        label: '独立第三卫生间与母婴室门厅',
        role: 'accessible-bay',
        batchGroup: 'timber-fixture',
        nx: 0.56,
        nz: -0.14,
        baseY: 0.16,
        widthRatio: 0.28,
        depthRatio: 0.52,
        sizeM: [2.6, 2.95, 3.3],
        colorHex: 0x8d6342,
      },
      {
        id: 'restroom-rain-eaves',
        label: '深挑檐防雨屋顶',
        role: 'canopy',
        batchGroup: 'coated-metal',
        nx: 0,
        nz: -0.06,
        baseY: 3.11,
        widthRatio: 0.96,
        depthRatio: 0.78,
        sizeM: [9.5, 0.36, 4.9],
        colorHex: 0x434a52,
      },
      {
        id: 'accessible-entry-ramp',
        label: '无障碍双扶手缓坡通道',
        role: 'ramp',
        batchGroup: 'stone-concrete',
        nx: 0.36,
        nz: 0.56,
        baseY: 0.16,
        widthRatio: 0.44,
        sizeM: [4.0, 0.28, 1.35],
        colorHex: 0x8f959c,
      },
      {
        id: 'restroom-wayfinding-sign',
        label: '男女/第三卫生间/母婴室清晰导视牌',
        role: 'signage',
        batchGroup: 'coated-metal',
        nx: -0.58,
        nz: 0.58,
        baseY: 0.16,
        sizeM: [1.55, 2.25, 0.22],
        colorHex: 0x203b5c,
      },
      {
        id: 'restroom-night-beacon',
        label: '卫生间夜间柔和发光导视图标',
        role: 'signage',
        batchGroup: 'emissive-signage',
        nx: 0.0,
        nz: 0.44,
        baseY: 2.74,
        widthRatio: 0.52,
        sizeM: [4.8, 0.34, 0.14],
        colorHex: 0xfff3d9,
        emissive: true,
        emissiveScale: 1.0,
      },
      {
        id: 'restroom-tactile-strip',
        label: '门前盲道接驳导向带',
        role: 'tactile',
        batchGroup: 'tactile-marking',
        nx: -0.1,
        nz: 0.78,
        baseY: 0.16,
        widthRatio: 0.72,
        sizeM: [6.8, 0.025, 0.32],
        colorHex: 0xdca822,
      },
    ],
  },

  'smart-sorting-kiosk': {
    id: 'smart-sorting-kiosk',
    name: '长沙社区四分类垃圾环保亭',
    category: 'waste-sorting',
    districtArchetype: '长沙住宅社区与街巷四分类投放点',
    provenance: PUBLIC_DESIGN_PROVENANCE,
    estimated: true,
    pointLightCount: 0,
    basis: '依据长沙生活垃圾四分类（厨余/可回收/有害/其他）社区环保亭、遮雨挑檐与便民洗手台通用尺寸编制，0 动态点光源',
    dimensions: {
      nominalWidthM: 6.4,
      nominalDepthM: 3.2,
      minWidthM: 3.6,
      minDepthM: 2.2,
      maxHeightM: 2.85,
      clearPassageWidthM: 1.3,
      binCount: 4,
      binWidthM: 0.78,
      sinkHeightM: 0.84,
    },
    materials: {
      apronConcreteHex: 0x8f9498,
      kioskFrameHex: 0x3b4856,
      canopyRoofHex: 0x4e5d6c,
      kitchenGreenHex: 0x2d7a47,
      recyclableBlueHex: 0x1d5fa7,
      hazardousRedHex: 0xb5332a,
      otherGrayHex: 0x5a6168,
      sinkCeramicHex: 0xe6ebef,
      emissiveHex: 0xfff1d6,
      roughness: { concrete: 0.86, metal: 0.34, bin: 0.56, ceramic: 0.2 },
    },
    nightLighting: {
      strategy: 'emissive-only',
      baseEmissiveIntensity: 0.52,
      blueHourMultiplier: 0.75,
      rainAttenuation: 0.83,
      fogAttenuation: 0.71,
      colorHex: 0xfff1d6,
      description: '四分类投放口上方分类图标柔光条与洗手台微光，方便晚间精准投放不刺眼',
    },
    shelter: {
      hasCanopy: true,
      baseCoverage: 0.88,
      rainProtectionNote: '前伸遮雨挑檐覆盖四个投递口及站立投放区，防雨水倒灌桶体',
    },
    accessibility: {
      wheelchairAccessible: true,
      tactilePaving: false,
      stepFreeEntry: true,
      rampSlopeMax: 0.03,
      elevatorShaft: false,
      thirdRestroom: false,
      clearPathMinM: 1.2,
      features: [
        '投放区水泥台面与社区道路平顺无台阶衔接',
        '四分类标准色块与图文清晰区分（厨余/可回收/有害/其他）',
        '侧置感应洗手台与排水明沟，投递后即时洁手',
      ],
    },
    drawCallBudget: {
      maxInstancedBatches: 4,
      batchGroups: ['stone-concrete', 'coated-metal', 'sorting-bins', 'emissive-signage'],
    },
    blueprintParts: [
      {
        id: 'kiosk-concrete-apron',
        label: '投放亭防滑硬化排水台基',
        role: 'deck',
        batchGroup: 'stone-concrete',
        nx: 0,
        nz: 0,
        baseY: 0,
        widthRatio: 0.98,
        depthRatio: 0.96,
        sizeM: [6.2, 0.1, 3.0],
        colorHex: 0x8f9498,
      },
      {
        id: 'sorting-kiosk-frame',
        label: '垃圾亭钢构背墙与侧板',
        role: 'structure',
        batchGroup: 'coated-metal',
        nx: 0,
        nz: -0.66,
        baseY: 0.1,
        widthRatio: 0.92,
        sizeM: [5.8, 2.38, 0.24],
        colorHex: 0x3b4856,
      },
      {
        id: 'sorting-kiosk-canopy',
        label: '前伸防雨遮阳挑檐',
        role: 'canopy',
        batchGroup: 'coated-metal',
        nx: 0,
        nz: -0.06,
        baseY: 2.48,
        widthRatio: 0.96,
        depthRatio: 0.84,
        sizeM: [6.1, 0.22, 2.6],
        colorHex: 0x4e5d6c,
      },
      {
        id: 'bin-kitchen',
        label: '厨余垃圾收集箱（绿）',
        role: 'bin',
        batchGroup: 'sorting-bins',
        nx: -0.62,
        nz: -0.22,
        baseY: 0.1,
        sizeM: [0.78, 1.18, 0.72],
        colorHex: 0x2d7a47,
      },
      {
        id: 'bin-recyclable',
        label: '可回收物收集箱（蓝）',
        role: 'bin',
        batchGroup: 'sorting-bins',
        nx: -0.26,
        nz: -0.22,
        baseY: 0.1,
        sizeM: [0.78, 1.18, 0.72],
        colorHex: 0x1d5fa7,
      },
      {
        id: 'bin-hazardous',
        label: '有害垃圾收集箱（红）',
        role: 'bin',
        batchGroup: 'sorting-bins',
        nx: 0.1,
        nz: -0.22,
        baseY: 0.1,
        sizeM: [0.78, 1.18, 0.72],
        colorHex: 0xb5332a,
      },
      {
        id: 'bin-other',
        label: '其他垃圾收集箱（灰）',
        role: 'bin',
        batchGroup: 'sorting-bins',
        nx: 0.46,
        nz: -0.22,
        baseY: 0.1,
        sizeM: [0.78, 1.18, 0.72],
        colorHex: 0x5a6168,
      },
      {
        id: 'handwash-sink-station',
        label: '便民洗手台与防溅背板',
        role: 'sink',
        batchGroup: 'stone-concrete',
        nx: 0.78,
        nz: -0.2,
        baseY: 0.1,
        sizeM: [0.68, 0.86, 0.56],
        colorHex: 0xe6ebef,
      },
      {
        id: 'sorting-guide-board',
        label: '四分类投放指引柔光灯条',
        role: 'signage',
        batchGroup: 'emissive-signage',
        nx: -0.08,
        nz: -0.44,
        baseY: 2.08,
        widthRatio: 0.72,
        sizeM: [4.4, 0.28, 0.1],
        colorHex: 0xfff1d6,
        emissive: true,
        emissiveScale: 1.0,
      },
    ],
  },
});

export const CHANGSHA_PUBLIC_DESIGN_KIT_IDS = Object.freeze(
  Object.keys(CHANGSHA_PUBLIC_DESIGN_KITS)
);

/**
 * Pure deterministic evaluator that adapts a Changsha public design kit
 * to a target site footprint, time of day, and weather condition.
 *
 * @param {object} [params]
 * @param {string} [params.kitId]
 * @param {number} [params.hour=19]
 * @param {string} [params.weather='clear']
 * @param {number} [params.footprintWidthM=12]
 * @param {number} [params.footprintDepthM=8]
 * @returns {object|null}
 */
export function evaluatePublicDesignSite(params = {}) {
  if (!params || typeof params !== 'object') return null;

  const {
    kitId,
    hour = FOOTPRINT_LIMITS.defaultHour,
    weather = 'clear',
    footprintWidthM = FOOTPRINT_LIMITS.defaultWidthM,
    footprintDepthM = FOOTPRINT_LIMITS.defaultDepthM,
  } = params;

  if (typeof kitId !== 'string' || !Object.prototype.hasOwnProperty.call(CHANGSHA_PUBLIC_DESIGN_KITS, kitId)) {
    return null;
  }

  const kit = CHANGSHA_PUBLIC_DESIGN_KITS[kitId];
  const resolvedHour = normalizeHour(hour);
  const resolvedWeather = normalizeWeather(weather);
  const widthM = normalizeDimension(
    footprintWidthM,
    FOOTPRINT_LIMITS.defaultWidthM,
    FOOTPRINT_LIMITS.minWidthM,
    FOOTPRINT_LIMITS.maxWidthM
  );
  const depthM = normalizeDimension(
    footprintDepthM,
    FOOTPRINT_LIMITS.defaultDepthM,
    FOOTPRINT_LIMITS.minDepthM,
    FOOTPRINT_LIMITS.maxDepthM
  );

  const lighting = computeNocturnalResponse(resolvedHour, resolvedWeather, kit.nightLighting);

  const parts = kit.blueprintParts.map((template) =>
    instantiateBlueprintPart(template, widthM, depthM, lighting.emissiveIntensity, kit.nightLighting.colorHex)
  );

  const footprintArea = widthM * depthM;
  let canopyArea = 0;
  for (const part of parts) {
    if (part.role === 'canopy') {
      canopyArea += part.size[0] * part.size[2];
    }
  }

  let shelterCoverage = 0;
  if (kit.shelter.baseCoverage > 0) {
    const geomCoverage = footprintArea > 0 ? clamp(canopyArea / footprintArea, 0, 1) : 0;
    const blended = kit.shelter.hasCanopy
      ? kit.shelter.baseCoverage * 0.65 + geomCoverage * 0.35
      : kit.shelter.baseCoverage;
    const windRainFactor =
      resolvedWeather === 'heavy-rain'
        ? 0.86
        : resolvedWeather === 'rain'
          ? 0.93
          : resolvedWeather === 'drizzle'
            ? 0.97
            : 1.0;
    shelterCoverage = round3(clamp(blended * windRainFactor, 0, 1));
  }

  const clearPathWidthM = round3(
    clamp(
      Math.min(kit.dimensions.clearPassageWidthM, widthM * 0.5, depthM * 0.5),
      0.6,
      kit.dimensions.clearPassageWidthM
    )
  );
  const accessible = Boolean(
    kit.accessibility.wheelchairAccessible &&
    widthM >= Math.min(kit.dimensions.minWidthM, 3.0) &&
    depthM >= Math.min(kit.dimensions.minDepthM, 2.2) &&
    clearPathWidthM >= 1.2
  );

  const uniqueBatches = new Set(parts.map((part) => part.batchGroup));

  return {
    kitId: kit.id,
    name: kit.name,
    category: kit.category,
    provenance: kit.provenance,
    pointLightCount: 0,
    hour: resolvedHour,
    weather: resolvedWeather,
    lightingPhase: lighting.phase,
    emissiveIntensity: lighting.emissiveIntensity,
    shelterCoverage,
    accessible,
    accessibility: {
      accessible,
      wheelchairAccessible: kit.accessibility.wheelchairAccessible,
      tactilePaving: kit.accessibility.tactilePaving,
      stepFreeEntry: kit.accessibility.stepFreeEntry,
      elevatorShaft: kit.accessibility.elevatorShaft,
      thirdRestroom: kit.accessibility.thirdRestroom,
      rampSlopeMax: kit.accessibility.rampSlopeMax,
      clearPathWidthM,
      features: [...kit.accessibility.features],
    },
    footprint: {
      widthM,
      depthM,
      areaSqM: round3(footprintArea),
    },
    drawCallSummary: {
      instancedBatchCount: uniqueBatches.size,
      maxInstancedBatches: kit.drawCallBudget.maxInstancedBatches,
      totalPartCount: parts.length,
      batchGroups: [...uniqueBatches],
    },
    parts,
  };
}
