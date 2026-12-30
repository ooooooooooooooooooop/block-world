const AUTHORED_SOURCE = 'authored-local';
const MIN_CLEARANCE_METERS = 2.0;

// Exact verified campus anchor records copied verbatim from data/pois.json
// (avoiding a 976.5 KB static JSON import in the runtime bundle; verified
// against data/pois.json by tests/campus-precincts.test.mjs).
const VERIFIED_CAMPUS_POIS = Object.freeze([
  {
    id: 'osm-node-3933408807',
    name: '湖南师范大学黉门',
    district: '岳麓区',
    position: { source: 'https://www.openstreetmap.org/node/3933408807' },
    world: { x: -5070.962, y: 0, z: 1482.219 },
  },
  {
    id: 'osm-node-12082074791',
    name: '湖南师范大学老校门',
    district: '岳麓区',
    position: { source: 'https://www.openstreetmap.org/node/12082074791' },
    world: { x: -5583.768, y: 0, z: 854.612 },
  },
  {
    id: 'osm-way-382796824',
    name: '中南大学图书馆前坪',
    district: '岳麓区',
    position: { source: 'https://www.openstreetmap.org/way/382796824' },
    world: { x: -6094.997, y: 0, z: 5161.87 },
  },
  {
    id: 'osm-node-5344997561',
    name: '中南大学校碑',
    district: '岳麓区',
    position: { source: 'https://www.openstreetmap.org/node/5344997561' },
    world: { x: -7209.895, y: 0, z: 3341.434 },
  },
  {
    id: 'osm-node-4619022539',
    name: '长郡中学校史馆',
    district: '天心区',
    position: { source: 'https://www.openstreetmap.org/node/4619022539' },
    world: { x: -3026.243, y: 0, z: 1122.47 },
  },
  {
    id: 'osm-node-9954538711',
    name: '长沙府中学堂牌坊',
    district: '岳麓区',
    position: { source: 'https://www.openstreetmap.org/node/9954538711' },
    world: { x: -6690.415, y: 0, z: -5075.611 },
  },
]);

const poiById = new Map(VERIFIED_CAMPUS_POIS.map(record => [record.id, record]));

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

function resolveVerifiedPoi(poiId) {
  const record = poiById.get(poiId);
  if (!record || !record.world) {
    throw new RangeError(`Missing verified POI in data/pois.json: ${poiId}`);
  }
  const { x, y, z } = record.world;
  if (![x, y, z].every(Number.isFinite)) {
    throw new RangeError(`Invalid world coordinates for POI: ${poiId}`);
  }
  return {
    poiId: record.id,
    name: record.name,
    district: record.district ?? '长沙市',
    source: record.position?.source ?? null,
    anchorWorld: { x, y, z },
  };
}

function makeBuildingAppearance(id, heightMeters, {
  plinthHeight = 0.8,
  groundHeight = 3.9,
  parapetHeight = 1.1,
  bayWidth = 3.2,
  floorHeight = 3.6,
  plinthMaterial = 'granitePlinth',
  groundMaterial = 'campusBrick',
  upperMaterial = 'campusFacadeGlazing',
  parapetMaterial = 'campusCornice',
  accentColor = '#9b3b2e',
} = {}) {
  const top = heightMeters;
  const bands = [];

  if (top <= 5.2) {
    const baseEnd = Math.min(plinthHeight, top * 0.2);
    const crownStart = Math.max(baseEnd + 1.2, top - Math.min(parapetHeight, top * 0.22));
    bands.push(
      {
        id: `${id}-plinth`,
        from: 0,
        to: baseEnd,
        material: plinthMaterial,
        repeatWidth: 3.0,
        repeatHeight: baseEnd,
        source: AUTHORED_SOURCE,
        dimensionsEstimated: true,
      },
      {
        id: `${id}-main`,
        from: baseEnd,
        to: crownStart,
        material: groundMaterial,
        repeatWidth: bayWidth,
        repeatHeight: Math.max(1.5, crownStart - baseEnd),
        source: AUTHORED_SOURCE,
        dimensionsEstimated: true,
      },
      {
        id: `${id}-crown`,
        from: crownStart,
        to: top,
        material: parapetMaterial,
        repeatWidth: 4.0,
        repeatHeight: Math.max(0.5, top - crownStart),
        source: AUTHORED_SOURCE,
        dimensionsEstimated: true,
      },
    );
  } else {
    const plinthEnd = Math.min(plinthHeight, 1.2);
    const groundEnd = Math.min(plinthEnd + groundHeight, top - parapetHeight - floorHeight * 0.5);
    const upperEnd = top - parapetHeight;
    bands.push(
      {
        id: `${id}-plinth`,
        from: 0,
        to: plinthEnd,
        material: plinthMaterial,
        repeatWidth: 3.2,
        repeatHeight: plinthEnd,
        source: AUTHORED_SOURCE,
        dimensionsEstimated: true,
      },
      {
        id: `${id}-ground`,
        from: plinthEnd,
        to: groundEnd,
        material: groundMaterial,
        repeatWidth: bayWidth,
        repeatHeight: Math.max(2.0, groundEnd - plinthEnd),
        source: AUTHORED_SOURCE,
        dimensionsEstimated: true,
      },
      {
        id: `${id}-upper`,
        from: groundEnd,
        to: upperEnd,
        material: upperMaterial,
        module: {
          pattern: 'glazing',
          bayWidth,
          floorHeight,
          origin: groundEnd,
        },
        source: AUTHORED_SOURCE,
        dimensionsEstimated: true,
      },
      {
        id: `${id}-parapet`,
        from: upperEnd,
        to: top,
        material: parapetMaterial,
        repeatWidth: 4.0,
        repeatHeight: parapetHeight,
        source: AUTHORED_SOURCE,
        dimensionsEstimated: true,
      },
    );
  }

  return {
    id: `${id}-appearance`,
    source: AUTHORED_SOURCE,
    dimensionsEstimated: true,
    accentColor,
    bands,
  };
}

function makeBuilding(anchor, spec) {
  const localOffset = {
    x: spec.localX,
    y: spec.localY ?? 0,
    z: spec.localZ,
  };
  const worldCenter = {
    x: Number((anchor.x + localOffset.x).toFixed(3)),
    y: Number((anchor.y + localOffset.y).toFixed(3)),
    z: Number((anchor.z + localOffset.z).toFixed(3)),
  };
  return {
    id: spec.id,
    name: spec.name,
    kind: spec.kind,
    roleLabel: spec.roleLabel,
    sourceType: AUTHORED_SOURCE,
    estimated: true,
    openAccess: true,
    unlockRequired: false,
    localOffset,
    worldCenter,
    footprint: {
      width: spec.width,
      depth: spec.depth,
      yaw: spec.yaw ?? 0,
    },
    heightMeters: spec.heightMeters,
    floors: spec.floors,
    corridorStyle: spec.corridorStyle ?? null,
    features: spec.features ?? [],
    appearance: makeBuildingAppearance(spec.id, spec.heightMeters, spec.appearanceStyle),
  };
}

function makeZone(anchor, spec) {
  const localOffset = {
    x: spec.localX,
    y: spec.localY ?? 0,
    z: spec.localZ,
  };
  const worldCenter = {
    x: Number((anchor.x + localOffset.x).toFixed(3)),
    y: Number((anchor.y + localOffset.y).toFixed(3)),
    z: Number((anchor.z + localOffset.z).toFixed(3)),
  };
  return {
    id: spec.id,
    kind: spec.kind,
    name: spec.name,
    sourceType: AUTHORED_SOURCE,
    estimated: true,
    openAccess: true,
    unlockRequired: false,
    localOffset,
    worldCenter,
    width: spec.width,
    depth: spec.depth,
    yaw: spec.yaw ?? 0,
    surface: spec.surface,
    clearanceMeters: spec.clearanceMeters ?? MIN_CLEARANCE_METERS,
    details: spec.details ?? {},
  };
}

const DEFAULT_BELL_SCHEDULE = [
  {
    id: 'early-morning-read',
    label: '清晨早读与校门早点',
    startHour: 6.5,
    endHour: 8.0,
    bellActive: true,
    bellTone: '清脆电铃 + 预备铃',
    crowdLevel: 'rising',
    ambientNote: '香樟树下背书声与校门口热粉香气交织，自行车陆续停满车棚。',
    soundCues: ['school-bell-prep', 'morning-reading', 'bicycle-bell'],
  },
  {
    id: 'morning-classes',
    label: '上午正课与大课间',
    startHour: 8.0,
    endHour: 11.75,
    bellActive: true,
    bellTone: '上下课音乐铃（茉莉花/校园广播）',
    crowdLevel: 'moderate',
    ambientNote: '教学楼外廊安静上课，大课间广播操响起时操场迅速聚满身影。',
    soundCues: ['class-bell', 'broadcast-exercise', 'chalk-murmur'],
  },
  {
    id: 'lunch-rush',
    label: '午休食堂高峰',
    startHour: 11.75,
    endHour: 13.75,
    bellActive: true,
    bellTone: '下课铃 + 校园广播点歌台',
    crowdLevel: 'peak',
    ambientNote: '下课铃一响直奔食堂，不锈钢餐盘叮当、辣椒炒肉香气扑面而来。',
    soundCues: ['lunch-bell', 'canteen-clatter', 'campus-radio'],
  },
  {
    id: 'afternoon-classes',
    label: '下午课堂与实验',
    startHour: 13.75,
    endHour: 17.25,
    bellActive: true,
    bellTone: '午后预备铃与下课铃',
    crowdLevel: 'moderate',
    ambientNote: '午后阳光斜照外廊与黑板报，球场边偶有体育课哨声传来。',
    soundCues: ['afternoon-bell', 'whistle-pe', 'basketball-bounce'],
  },
  {
    id: 'after-school-sports',
    label: '放学与傍晚操场烟火',
    startHour: 17.25,
    endHour: 19.5,
    bellActive: true,
    bellTone: '放学音乐铃',
    crowdLevel: 'peak',
    ambientNote: '跑道上慢跑与踢球、篮球场半场斗牛、校门口烤肠与冰水最热闹。',
    soundCues: ['dismissal-bell', 'basketball-swish', 'track-footsteps'],
  },
  {
    id: 'evening-study',
    label: '晚自习与夜跑时段',
    startHour: 19.5,
    endHour: 22.0,
    bellActive: true,
    bellTone: '晚自习下课铃',
    crowdLevel: 'moderate',
    ambientNote: '教学楼与图书馆窗格透出暖白光，跑道上三五结伴散步夜跑。',
    soundCues: ['evening-bell', 'cicada-breeze', 'quiet-footsteps'],
  },
  {
    id: 'late-night-quiet',
    label: '深夜静谧校园',
    startHour: 22.0,
    endHour: 6.5,
    bellActive: false,
    bellTone: '无铃声',
    crowdLevel: 'quiet',
    ambientNote: '林荫道微风吹过香樟叶，门卫室值班灯亮着，操场归于宁静。',
    soundCues: ['night-breeze', 'distant-city-hum'],
  },
];

function buildPrecinct({
  id,
  name,
  shortName,
  campusType,
  motto,
  poiId,
  secondaryPoiIds = [],
  radiusMeters,
  architectureNote,
  bellSchedule = DEFAULT_BELL_SCHEDULE,
  buildings,
  zones,
}) {
  const primary = resolveVerifiedPoi(poiId);
  const subAnchors = secondaryPoiIds.map(subId => {
    const resolved = resolveVerifiedPoi(subId);
    return {
      poiId: resolved.poiId,
      name: resolved.name,
      district: resolved.district,
      source: resolved.source,
      anchorWorld: resolved.anchorWorld,
    };
  });

  return {
    id,
    name,
    shortName,
    district: primary.district,
    campusType,
    motto,
    poiId: primary.poiId,
    poiName: primary.name,
    poiSource: primary.source,
    secondaryPoiIds,
    subAnchors,
    anchorWorld: primary.anchorWorld,
    sourceType: AUTHORED_SOURCE,
    estimated: true,
    openAccess: true,
    unlockRequired: false,
    gateRestriction: 'none',
    radiusMeters,
    architectureNote,
    bellSchedule,
    buildings: buildings.map(spec => makeBuilding(primary.anchorWorld, spec)),
    zones: zones.map(spec => makeZone(primary.anchorWorld, spec)),
  };
}

const RAW_CAMPUS_PRECINCTS = [
  buildPrecinct({
    id: 'yuelu-hunnu',
    name: '岳麓山大学城·湖南师范大学片区',
    shortName: '湖南师大二里半片区',
    campusType: 'university',
    motto: '仁爱精勤',
    poiId: 'osm-node-3933408807',
    secondaryPoiIds: ['osm-node-12082074791'],
    radiusMeters: 215,
    architectureNote: '以黉门为轴线，串联红砖坡顶教学楼、岳麓书香图书馆、平价大食堂与 400m 标准田径场。',
    buildings: [
      {
        id: 'hunnu-teaching-main',
        name: '中和教学主楼',
        kind: 'teaching-building',
        roleLabel: '外廊式综合教学楼',
        localX: -36,
        localZ: -44,
        width: 54,
        depth: 18,
        heightMeters: 21.6,
        floors: 5,
        corridorStyle: { openCorridor: true, corridorDepth: 2.4, railingHeight: 1.15, lectureHallWing: true },
        features: ['open-corridor', 'lecture-hall-profile', 'brick-arcade'],
        appearanceStyle: {
          groundMaterial: 'hunnuRedBrick',
          upperMaterial: 'campusFacadeGlazing',
          parapetMaterial: 'terracottaCornice',
          accentColor: '#9e3a2f',
        },
      },
      {
        id: 'hunnu-library',
        name: '麓山图书馆',
        kind: 'library',
        roleLabel: '大学图书馆与阅览楼',
        localX: 34,
        localZ: -46,
        width: 44,
        depth: 24,
        heightMeters: 24.4,
        floors: 6,
        corridorStyle: { openCorridor: false, porticoColumns: 6 },
        features: ['reading-atrium', 'front-steps', 'stone-plinth'],
        appearanceStyle: {
          plinthHeight: 1.1,
          groundHeight: 4.5,
          bayWidth: 3.6,
          floorHeight: 3.8,
          groundMaterial: 'warmLimestone',
          upperMaterial: 'campusFacadeGlazing',
          parapetMaterial: 'graniteCornice',
          accentColor: '#7d6b58',
        },
      },
      {
        id: 'hunnu-canteen',
        name: '木兰路一食堂',
        kind: 'canteen',
        roleLabel: '学生平价大食堂',
        localX: -84,
        localZ: -12,
        width: 30,
        depth: 18,
        heightMeters: 11.4,
        floors: 2,
        features: ['canteen-menu-board', 'serving-windows', 'canopy-entry'],
        appearanceStyle: {
          groundMaterial: 'creamPlaster',
          upperMaterial: 'campusFacadeGlazing',
          parapetMaterial: 'warmTileTrim',
          accentColor: '#c97a3a',
        },
      },
      {
        id: 'hunnu-gate-shop',
        name: '黉门小卖部与文印店',
        kind: 'campus-shop',
        roleLabel: '校门口小卖部',
        localX: 28,
        localZ: -8,
        width: 12,
        depth: 7,
        heightMeters: 4.2,
        floors: 1,
        features: ['cold-drink-cooler', 'sausage-grill', 'stationery-shelf'],
        appearanceStyle: {
          groundMaterial: 'campusBrick',
          parapetMaterial: 'shopAwningTrim',
          accentColor: '#2d7a5b',
        },
      },
      {
        id: 'hunnu-sports-room',
        name: '田径场体育器材室',
        kind: 'sports-equipment-room',
        roleLabel: '体育器材室与裁判台',
        localX: -88,
        localZ: 48,
        width: 14,
        depth: 8,
        heightMeters: 4.4,
        floors: 1,
        features: ['ball-rack', 'scoreboard-window'],
        appearanceStyle: {
          groundMaterial: 'cementBlock',
          parapetMaterial: 'slateCornice',
          accentColor: '#3a5d7c',
        },
      },
      {
        id: 'hunnu-guardhouse',
        name: '黉门门卫值班室',
        kind: 'guardhouse',
        roleLabel: '开放校园门卫室',
        localX: -16,
        localZ: -8,
        width: 7,
        depth: 5,
        heightMeters: 3.8,
        floors: 1,
        features: ['duty-window', 'parcel-shelf'],
        appearanceStyle: {
          groundMaterial: 'hunnuRedBrick',
          parapetMaterial: 'slateCornice',
          accentColor: '#6d3932',
        },
      },
    ],
    zones: [
      {
        id: 'hunnu-track-field',
        kind: 'track-field',
        name: '二里半标准 400m 塑胶跑道操场',
        localX: 26,
        localZ: 82,
        width: 176.91,
        depth: 92.52,
        surface: 'epdm-red-track-and-turf',
        details: { trackLengthMeters: 400, lanes: 8, hasFootballPitch: true, hasGoals: true },
      },
      {
        id: 'hunnu-basketball',
        kind: 'basketball-courts',
        name: '南院室外篮球场',
        localX: -88,
        localZ: 82,
        width: 34,
        depth: 32,
        surface: 'silicon-pu-court',
        details: { courtCount: 2, transparentBackboard: true },
      },
      {
        id: 'hunnu-fitness',
        kind: 'fitness-bar-area',
        name: '单双杠与乒乓球健身区',
        localX: -56,
        localZ: 18,
        width: 24,
        depth: 16,
        surface: 'rubber-safety-mat',
        details: { horizontalBars: 2, parallelBars: 2, pingPongTables: 4 },
      },
      {
        id: 'hunnu-bike-shed',
        kind: 'bike-shed',
        name: '香樟林荫道自行车棚',
        localX: -48,
        localZ: -12,
        width: 24,
        depth: 10,
        surface: 'concrete-paved',
        details: { roofStyle: 'corrugated-wave', rackSlots: 24, hasBenches: true },
      },
      {
        id: 'hunnu-blackboard',
        kind: 'blackboard-plaza',
        name: '学生活动黑板报与公告栏',
        localX: 8,
        localZ: -20,
        width: 16,
        depth: 8,
        surface: 'stone-plaza',
        details: { rainproofCanopy: true, honorBoards: 2 },
      },
      {
        id: 'hunnu-flag-platform',
        kind: 'flag-platform',
        name: '黉门内广场国旗升旗台',
        localX: -12,
        localZ: 18,
        width: 18,
        depth: 16,
        surface: 'granite-plaza',
        details: { stepLevels: 3, flagpoleHeightMeters: 15.5, hasGuardrail: true },
      },
    ],
  }),

  buildPrecinct({
    id: 'yuelu-csu',
    name: '岳麓山大学城·中南大学片区',
    shortName: '中南大学新校区片区',
    campusType: 'university',
    motto: '知行合一，经世致用',
    poiId: 'osm-way-382796824',
    secondaryPoiIds: ['osm-node-5344997561'],
    radiusMeters: 220,
    architectureNote: '以图书馆前坪为礼仪广场，北接阶梯工科教学楼，西邻学生食堂与车棚，南展 400m 运动场与球场群。',
    buildings: [
      {
        id: 'csu-library',
        name: '中南大学新校区图书馆',
        kind: 'library',
        roleLabel: '现代石材玻璃图书馆',
        localX: 0,
        localZ: -52,
        width: 58,
        depth: 26,
        heightMeters: 26.8,
        floors: 6,
        corridorStyle: { openCorridor: false, porticoColumns: 8 },
        features: ['grand-steps', 'curtain-glazing', 'stone-podium'],
        appearanceStyle: {
          plinthHeight: 1.2,
          groundHeight: 4.8,
          bayWidth: 3.8,
          floorHeight: 3.9,
          groundMaterial: 'silverGranite',
          upperMaterial: 'campusFacadeGlazing',
          parapetMaterial: 'metalCrown',
          accentColor: '#3d5a80',
        },
      },
      {
        id: 'csu-teaching-building',
        name: 'A 座阶梯教学楼',
        kind: 'teaching-building',
        roleLabel: '阶梯教室与外廊教学楼',
        localX: -66,
        localZ: -44,
        width: 48,
        depth: 20,
        heightMeters: 21.8,
        floors: 5,
        corridorStyle: { openCorridor: true, corridorDepth: 2.5, railingHeight: 1.15, lectureHallWing: true },
        features: ['open-corridor', 'tiered-lecture-hall', 'sun-louvers'],
        appearanceStyle: {
          groundMaterial: 'warmGreyStone',
          upperMaterial: 'campusFacadeGlazing',
          parapetMaterial: 'campusCornice',
          accentColor: '#4c6b8a',
        },
      },
      {
        id: 'csu-canteen',
        name: '七食堂平价餐厅',
        kind: 'canteen',
        roleLabel: '高校多层学生食堂',
        localX: 68,
        localZ: -38,
        width: 34,
        depth: 20,
        heightMeters: 14.2,
        floors: 3,
        features: ['canteen-menu-board', 'noodle-window', 'outdoor-canopy'],
        appearanceStyle: {
          groundMaterial: 'campusBrick',
          upperMaterial: 'campusFacadeGlazing',
          parapetMaterial: 'warmTileTrim',
          accentColor: '#b55d3c',
        },
      },
      {
        id: 'csu-campus-shop',
        name: '前坪便利小卖部',
        kind: 'campus-shop',
        roleLabel: '校园超市与冰饮站',
        localX: 52,
        localZ: -6,
        width: 14,
        depth: 8,
        heightMeters: 4.3,
        floors: 1,
        features: ['cold-drink-cooler', 'sausage-grill', 'campus-snacks'],
        appearanceStyle: {
          groundMaterial: 'creamPlaster',
          parapetMaterial: 'shopAwningTrim',
          accentColor: '#2a6f97',
        },
      },
      {
        id: 'csu-sports-room',
        name: '南操场器材管理室',
        kind: 'sports-equipment-room',
        roleLabel: '体育器材室',
        localX: 122,
        localZ: 74,
        width: 14,
        depth: 8,
        heightMeters: 4.5,
        floors: 1,
        features: ['ball-rack', 'track-timing-desk'],
        appearanceStyle: {
          groundMaterial: 'cementBlock',
          parapetMaterial: 'slateCornice',
          accentColor: '#415a77',
        },
      },
      {
        id: 'csu-guardhouse',
        name: '前坪东门卫室',
        kind: 'guardhouse',
        roleLabel: '开放校园值班室',
        localX: 34,
        localZ: -6,
        width: 7,
        depth: 5,
        heightMeters: 3.8,
        floors: 1,
        features: ['duty-window', 'campus-map-board'],
        appearanceStyle: {
          groundMaterial: 'silverGranite',
          parapetMaterial: 'metalCrown',
          accentColor: '#3d5a80',
        },
      },
    ],
    zones: [
      {
        id: 'csu-track-field',
        kind: 'track-field',
        name: '中南标准 400m 塑胶田径场',
        localX: 20,
        localZ: 82,
        width: 176.91,
        depth: 92.52,
        surface: 'epdm-red-track-and-turf',
        details: { trackLengthMeters: 400, lanes: 8, hasFootballPitch: true, hasGoals: true },
      },
      {
        id: 'csu-basketball',
        kind: 'basketball-courts',
        name: '西侧三联室外篮球场',
        localX: -94,
        localZ: 74,
        width: 38,
        depth: 48,
        surface: 'silicon-pu-court',
        details: { courtCount: 3, transparentBackboard: true },
      },
      {
        id: 'csu-fitness',
        kind: 'fitness-bar-area',
        name: '单双杠与露天乒乓球场',
        localX: -74,
        localZ: 14,
        width: 26,
        depth: 18,
        surface: 'rubber-safety-mat',
        details: { horizontalBars: 3, parallelBars: 2, pingPongTables: 6 },
      },
      {
        id: 'csu-bike-shed',
        kind: 'bike-shed',
        name: '图书馆西林荫自行车棚',
        localX: -40,
        localZ: -8,
        width: 28,
        depth: 11,
        surface: 'concrete-paved',
        details: { roofStyle: 'corrugated-wave', rackSlots: 30, hasBenches: true },
      },
      {
        id: 'csu-blackboard',
        kind: 'blackboard-plaza',
        name: '社团百团大战宣传栏与黑板报',
        localX: 14,
        localZ: -16,
        width: 18,
        depth: 8,
        surface: 'stone-plaza',
        details: { rainproofCanopy: true, honorBoards: 3 },
      },
      {
        id: 'csu-flag-platform',
        kind: 'flag-platform',
        name: '图书馆前坪升旗台',
        localX: -4,
        localZ: 14,
        width: 20,
        depth: 16,
        surface: 'granite-plaza',
        details: { stepLevels: 3, flagpoleHeightMeters: 16.5, hasGuardrail: true },
      },
    ],
  }),

  buildPrecinct({
    id: 'tianxin-changjun',
    name: '天心老城中学片区·长郡中学周边',
    shortName: '长郡中学老城片区',
    campusType: 'high-school',
    motto: '朴实沉毅',
    poiId: 'osm-node-4619022539',
    secondaryPoiIds: [],
    radiusMeters: 175,
    architectureNote: '依托天心老城肌理，以青砖红瓦校史馆为核心，串联外廊中学教学楼、澄池前坪升旗台与 300m 紧凑老城校园运动场。',
    buildings: [
      {
        id: 'changjun-history-hall',
        name: '长郡中学校史馆',
        kind: 'history-hall',
        roleLabel: '百年校史陈列馆',
        localX: 0,
        localZ: -28,
        width: 26,
        depth: 16,
        heightMeters: 12.6,
        floors: 2,
        corridorStyle: { openCorridor: true, corridorDepth: 2.0, railingHeight: 1.1 },
        features: ['historic-brick-facade', 'memorial-plaque', 'pitched-eaves'],
        appearanceStyle: {
          groundMaterial: 'oldChangshaBrick',
          upperMaterial: 'campusFacadeGlazing',
          parapetMaterial: 'greyTileCornice',
          accentColor: '#8c3b2b',
        },
      },
      {
        id: 'changjun-teaching-building',
        name: '澄池教学楼',
        kind: 'teaching-building',
        roleLabel: '中学外廊教学楼',
        localX: -52,
        localZ: -28,
        width: 48,
        depth: 16,
        heightMeters: 18.4,
        floors: 4,
        corridorStyle: { openCorridor: true, corridorDepth: 2.3, railingHeight: 1.2, lectureHallWing: true },
        features: ['open-corridor', 'class-nameplates', 'lecture-hall-profile'],
        appearanceStyle: {
          groundMaterial: 'warmBrick',
          upperMaterial: 'campusFacadeGlazing',
          parapetMaterial: 'campusCornice',
          accentColor: '#a24432',
        },
      },
      {
        id: 'changjun-canteen',
        name: '学生营养食堂',
        kind: 'canteen',
        roleLabel: '中学平价食堂',
        localX: 46,
        localZ: -26,
        width: 28,
        depth: 16,
        heightMeters: 11.2,
        floors: 2,
        features: ['canteen-menu-board', 'lunch-queue-rail'],
        appearanceStyle: {
          groundMaterial: 'creamPlaster',
          upperMaterial: 'campusFacadeGlazing',
          parapetMaterial: 'warmTileTrim',
          accentColor: '#c47b39',
        },
      },
      {
        id: 'changjun-gate-shop',
        name: '学院街校门口文具小卖部',
        kind: 'campus-shop',
        roleLabel: '校门口文具与烤肠摊',
        localX: 36,
        localZ: 2,
        width: 11,
        depth: 6.5,
        heightMeters: 4.0,
        floors: 1,
        features: ['stationery-shelf', 'sausage-grill', 'cold-drink-cooler'],
        appearanceStyle: {
          groundMaterial: 'oldChangshaBrick',
          parapetMaterial: 'shopAwningTrim',
          accentColor: '#2c6e49',
        },
      },
      {
        id: 'changjun-sports-room',
        name: '操场体育器材室',
        kind: 'sports-equipment-room',
        roleLabel: '体育器材室',
        localX: -74,
        localZ: 44,
        width: 12,
        depth: 7,
        heightMeters: 4.1,
        floors: 1,
        features: ['ball-rack', 'pe-whistle-desk'],
        appearanceStyle: {
          groundMaterial: 'cementBlock',
          parapetMaterial: 'slateCornice',
          accentColor: '#3f5e7a',
        },
      },
      {
        id: 'changjun-guardhouse',
        name: '南校门门卫室',
        kind: 'guardhouse',
        roleLabel: '开放校园门卫室',
        localX: 18,
        localZ: 2,
        width: 6.5,
        depth: 4.8,
        heightMeters: 3.6,
        floors: 1,
        features: ['duty-window', 'lost-and-found-box'],
        appearanceStyle: {
          groundMaterial: 'oldChangshaBrick',
          parapetMaterial: 'greyTileCornice',
          accentColor: '#6f362c',
        },
      },
    ],
    zones: [
      {
        id: 'changjun-track-field',
        kind: 'track-field',
        name: '中学 300m 紧凑红白塑胶操场',
        localX: 18,
        localZ: 66,
        width: 135.16,
        depth: 64.64,
        surface: 'epdm-red-track-and-turf',
        details: { trackLengthMeters: 300, lanes: 6, hasFootballPitch: true, hasGoals: true },
      },
      {
        id: 'changjun-basketball',
        kind: 'basketball-courts',
        name: '课间双联室外篮球场',
        localX: -74,
        localZ: 74,
        width: 32,
        depth: 30,
        surface: 'silicon-pu-court',
        details: { courtCount: 2, transparentBackboard: true },
      },
      {
        id: 'changjun-fitness',
        kind: 'fitness-bar-area',
        name: '单双杠与课间乒乓球台区',
        localX: -56,
        localZ: 18,
        width: 22,
        depth: 14,
        surface: 'rubber-safety-mat',
        details: { horizontalBars: 2, parallelBars: 2, pingPongTables: 4 },
      },
      {
        id: 'changjun-bike-shed',
        kind: 'bike-shed',
        name: '老城林荫学生自行车棚',
        localX: -26,
        localZ: 4,
        width: 22,
        depth: 9.5,
        surface: 'concrete-paved',
        details: { roofStyle: 'corrugated-wave', rackSlots: 20, hasBenches: true },
      },
      {
        id: 'changjun-blackboard',
        kind: 'blackboard-plaza',
        name: '防雨黑板报与荣誉榜长廊',
        localX: -24,
        localZ: -8,
        width: 16,
        depth: 6.5,
        surface: 'stone-plaza',
        details: { rainproofCanopy: true, honorBoards: 2 },
      },
      {
        id: 'changjun-flag-platform',
        kind: 'flag-platform',
        name: '升旗集会台',
        localX: 0,
        localZ: 16,
        width: 16,
        depth: 14,
        surface: 'granite-plaza',
        details: { stepLevels: 3, flagpoleHeightMeters: 14.5, hasGuardrail: true },
      },
    ],
  }),

  buildPrecinct({
    id: 'yuelu-fuzhongxuetang',
    name: '长沙府中学堂历史片区',
    shortName: '长沙府中学堂片区',
    campusType: 'historic-academy',
    motto: '经世致用，传道济民',
    poiId: 'osm-node-9954538711',
    secondaryPoiIds: [],
    radiusMeters: 175,
    architectureNote: '围绕长沙府中学堂牌坊展开，融合清末民初牌坊碑亭、青砖讲堂、历史图书馆与当代校园操场生活设施。',
    buildings: [
      {
        id: 'fuzhong-history-hall',
        name: '府中学堂历史讲堂',
        kind: 'history-hall',
        roleLabel: '历史学堂讲堂与陈列馆',
        localX: 0,
        localZ: -32,
        width: 30,
        depth: 16,
        heightMeters: 12.2,
        floors: 2,
        corridorStyle: { openCorridor: true, corridorDepth: 2.2, railingHeight: 1.1 },
        features: ['historic-arch-corridor', 'stele-pavilion-link', 'grey-tile-eaves'],
        appearanceStyle: {
          groundMaterial: 'blueGreyBrick',
          upperMaterial: 'campusFacadeGlazing',
          parapetMaterial: 'greyTileCornice',
          accentColor: '#5c5346',
        },
      },
      {
        id: 'fuzhong-teaching-building',
        name: '明德教学楼',
        kind: 'teaching-building',
        roleLabel: '传统书院意象外廊教学楼',
        localX: -54,
        localZ: -34,
        width: 44,
        depth: 16,
        heightMeters: 17.8,
        floors: 4,
        corridorStyle: { openCorridor: true, corridorDepth: 2.3, railingHeight: 1.15, lectureHallWing: true },
        features: ['open-corridor', 'lecture-hall-profile', 'brick-pilasters'],
        appearanceStyle: {
          groundMaterial: 'blueGreyBrick',
          upperMaterial: 'campusFacadeGlazing',
          parapetMaterial: 'greyTileCornice',
          accentColor: '#7a4b3a',
        },
      },
      {
        id: 'fuzhong-canteen',
        name: '学堂食堂',
        kind: 'canteen',
        roleLabel: '校园平价食堂',
        localX: 50,
        localZ: -30,
        width: 28,
        depth: 16,
        heightMeters: 10.8,
        floors: 2,
        features: ['canteen-menu-board', 'serving-windows'],
        appearanceStyle: {
          groundMaterial: 'creamPlaster',
          upperMaterial: 'campusFacadeGlazing',
          parapetMaterial: 'greyTileCornice',
          accentColor: '#a86f3d',
        },
      },
      {
        id: 'fuzhong-gate-shop',
        name: '牌坊口文创与小卖部',
        kind: 'campus-shop',
        roleLabel: '校门口小卖部',
        localX: 34,
        localZ: -2,
        width: 11,
        depth: 6.5,
        heightMeters: 4.0,
        floors: 1,
        features: ['cold-drink-cooler', 'sausage-grill', 'stationery-shelf'],
        appearanceStyle: {
          groundMaterial: 'blueGreyBrick',
          parapetMaterial: 'greyTileCornice',
          accentColor: '#486b5a',
        },
      },
      {
        id: 'fuzhong-sports-room',
        name: '学堂体育器材室',
        kind: 'sports-equipment-room',
        roleLabel: '体育器材室',
        localX: -74,
        localZ: 42,
        width: 12,
        depth: 7,
        heightMeters: 4.1,
        floors: 1,
        features: ['ball-rack', 'equipment-counter'],
        appearanceStyle: {
          groundMaterial: 'cementBlock',
          parapetMaterial: 'greyTileCornice',
          accentColor: '#4a5d6e',
        },
      },
      {
        id: 'fuzhong-guardhouse',
        name: '牌坊东值班室',
        kind: 'guardhouse',
        roleLabel: '开放门卫室',
        localX: 18,
        localZ: -2,
        width: 6.5,
        depth: 4.8,
        heightMeters: 3.6,
        floors: 1,
        features: ['duty-window', 'visitor-guide-shelf'],
        appearanceStyle: {
          groundMaterial: 'blueGreyBrick',
          parapetMaterial: 'greyTileCornice',
          accentColor: '#5c5346',
        },
      },
    ],
    zones: [
      {
        id: 'fuzhong-track-field',
        kind: 'track-field',
        name: '学堂 300m 紧凑塑胶操场',
        localX: 18,
        localZ: 64,
        width: 135.16,
        depth: 64.64,
        surface: 'epdm-red-track-and-turf',
        details: { trackLengthMeters: 300, lanes: 6, hasFootballPitch: true, hasGoals: true },
      },
      {
        id: 'fuzhong-basketball',
        kind: 'basketball-courts',
        name: '林荫室外篮球场',
        localX: -74,
        localZ: 72,
        width: 32,
        depth: 30,
        surface: 'silicon-pu-court',
        details: { courtCount: 2, transparentBackboard: true },
      },
      {
        id: 'fuzhong-fitness',
        kind: 'fitness-bar-area',
        name: '单双杠与石桌乒乓球区',
        localX: -56,
        localZ: 16,
        width: 22,
        depth: 14,
        surface: 'rubber-safety-mat',
        details: { horizontalBars: 2, parallelBars: 2, pingPongTables: 4 },
      },
      {
        id: 'fuzhong-bike-shed',
        kind: 'bike-shed',
        name: '古树林荫自行车棚',
        localX: -28,
        localZ: 0,
        width: 22,
        depth: 9.5,
        surface: 'concrete-paved',
        details: { roofStyle: 'corrugated-wave', rackSlots: 20, hasBenches: true },
      },
      {
        id: 'fuzhong-blackboard',
        kind: 'blackboard-plaza',
        name: '学堂史话黑板报与公告橱窗',
        localX: -18,
        localZ: -14,
        width: 16,
        depth: 6.5,
        surface: 'stone-plaza',
        details: { rainproofCanopy: true, honorBoards: 2 },
      },
      {
        id: 'fuzhong-flag-platform',
        kind: 'flag-platform',
        name: '学堂前坪升旗台',
        localX: 0,
        localZ: 14,
        width: 16,
        depth: 14,
        surface: 'granite-plaza',
        details: { stepLevels: 3, flagpoleHeightMeters: 14.5, hasGuardrail: true },
      },
    ],
  }),
];

export const CAMPUS_PRECINCTS = deepFreeze(RAW_CAMPUS_PRECINCTS);
const precinctById = new Map(CAMPUS_PRECINCTS.map(item => [item.id, item]));

function extractXZ(pos) {
  if (!pos || typeof pos !== 'object') return null;
  if (Array.isArray(pos)) {
    if (pos.length < 2) return null;
    const x = Number(pos[0]);
    const z = Number(pos.length >= 3 ? pos[2] : pos[1]);
    return Number.isFinite(x) && Number.isFinite(z) ? { x, z } : null;
  }
  const x = pos.x;
  const z = pos.z;
  return typeof x === 'number' && typeof z === 'number' && Number.isFinite(x) && Number.isFinite(z)
    ? { x, z }
    : null;
}

function pointInOrientedRect(px, pz, cx, cz, width, depth, yaw = 0) {
  if (![px, pz, cx, cz, width, depth, yaw].every(Number.isFinite) || width <= 0 || depth <= 0) {
    return false;
  }
  const dx = px - cx;
  const dz = pz - cz;
  const cos = Math.cos(-yaw);
  const sin = Math.sin(-yaw);
  const lx = dx * cos - dz * sin;
  const lz = dx * sin + dz * cos;
  return Math.abs(lx) <= width / 2 + 1e-6 && Math.abs(lz) <= depth / 2 + 1e-6;
}

function boxBoundsFromItem(item) {
  const cx = item.localOffset?.x;
  const cz = item.localOffset?.z;
  const w = item.footprint?.width ?? item.width;
  const d = item.footprint?.depth ?? item.depth;
  const yaw = item.footprint?.yaw ?? item.yaw ?? 0;
  if (![cx, cz, w, d, yaw].every(Number.isFinite) || w <= 0 || d <= 0) return null;
  const cos = Math.abs(Math.cos(yaw));
  const sin = Math.abs(Math.sin(yaw));
  const halfW = (w * cos + d * sin) / 2;
  const halfD = (w * sin + d * cos) / 2;
  return {
    id: item.id,
    minX: cx - halfW,
    maxX: cx + halfW,
    minZ: cz - halfD,
    maxZ: cz + halfD,
  };
}

export function listCampusPrecincts() {
  return CAMPUS_PRECINCTS;
}

export function getCampusPrecinct(precinctId) {
  if (typeof precinctId !== 'string' || !precinctId) return null;
  return precinctById.get(precinctId) ?? null;
}

export function findNearestCampus(pos, maxRadius = Infinity) {
  const pt = extractXZ(pos);
  if (!pt) return null;
  if (typeof maxRadius !== 'number' || Number.isNaN(maxRadius) || maxRadius < 0) {
    return null;
  }

  let best = null;
  for (const precinct of CAMPUS_PRECINCTS) {
    const candidates = [
      { poiId: precinct.poiId, name: precinct.poiName, anchor: precinct.anchorWorld },
      ...precinct.subAnchors.map(sub => ({ poiId: sub.poiId, name: sub.name, anchor: sub.anchorWorld })),
    ];
    let nearestAnchor = null;
    for (const candidate of candidates) {
      const dist = Math.hypot(pt.x - candidate.anchor.x, pt.z - candidate.anchor.z);
      if (!nearestAnchor || dist < nearestAnchor.distanceMeters) {
        nearestAnchor = {
          poiId: candidate.poiId,
          name: candidate.name,
          distanceMeters: Number(dist.toFixed(3)),
        };
      }
    }
    if (!nearestAnchor || nearestAnchor.distanceMeters > maxRadius) continue;
    if (!best || nearestAnchor.distanceMeters < best.distanceMeters) {
      const centerDist = Math.hypot(pt.x - precinct.anchorWorld.x, pt.z - precinct.anchorWorld.z);
      best = {
        precinct,
        distanceMeters: nearestAnchor.distanceMeters,
        insidePrecinct: centerDist <= precinct.radiusMeters,
        nearestAnchor,
      };
    }
  }
  return best;
}

export function isInsideCampusZone(pos, precinctId, zoneKind = null) {
  const pt = extractXZ(pos);
  if (!pt || typeof precinctId !== 'string' || !precinctId) return false;
  const precinct = precinctById.get(precinctId);
  if (!precinct) return false;

  if (zoneKind == null || zoneKind === '') {
    const dist = Math.hypot(pt.x - precinct.anchorWorld.x, pt.z - precinct.anchorWorld.z);
    if (dist <= precinct.radiusMeters) return true;
    return precinct.zones.some(zone =>
      pointInOrientedRect(pt.x, pt.z, zone.worldCenter.x, zone.worldCenter.z, zone.width, zone.depth, zone.yaw),
    );
  }
  if (typeof zoneKind !== 'string') return false;

  return precinct.zones.some(
    zone =>
      zone.kind === zoneKind &&
      pointInOrientedRect(pt.x, pt.z, zone.worldCenter.x, zone.worldCenter.z, zone.width, zone.depth, zone.yaw),
  );
}

export function getCampusScheduleMood(hour, precinctId = null) {
  const precinct = typeof precinctId === 'string' ? precinctById.get(precinctId) ?? null : null;
  const schedule = precinct?.bellSchedule ?? DEFAULT_BELL_SCHEDULE;

  if (typeof hour !== 'number' || !Number.isFinite(hour)) {
    const fallbackPhase = schedule[1] ?? DEFAULT_BELL_SCHEDULE[1];
    return {
      hour: null,
      normalizedHour: null,
      precinctId: precinct?.id ?? null,
      phaseId: fallbackPhase.id,
      label: fallbackPhase.label,
      bellActive: false,
      bellTone: '无铃声',
      crowdLevel: 'moderate',
      ambientNote: fallbackPhase.ambientNote,
      soundCues: [...fallbackPhase.soundCues],
      fallback: true,
    };
  }

  const normalizedHour = ((hour % 24) + 24) % 24;
  let matched = schedule[schedule.length - 1];
  for (const phase of schedule) {
    if (phase.startHour < phase.endHour) {
      if (normalizedHour >= phase.startHour && normalizedHour < phase.endHour) {
        matched = phase;
        break;
      }
    } else if (normalizedHour >= phase.startHour || normalizedHour < phase.endHour) {
      matched = phase;
      break;
    }
  }

  return {
    hour,
    normalizedHour: Number(normalizedHour.toFixed(3)),
    precinctId: precinct?.id ?? null,
    phaseId: matched.id,
    label: matched.label,
    bellActive: matched.bellActive,
    bellTone: matched.bellTone,
    crowdLevel: matched.crowdLevel,
    ambientNote: matched.ambientNote,
    soundCues: [...matched.soundCues],
    fallback: false,
  };
}

export function validateCampusLayout(precinct, minClearance = MIN_CLEARANCE_METERS) {
  if (!precinct || typeof precinct !== 'object') {
    return { ok: false, issues: ['invalid-precinct'] };
  }
  const clearance = typeof minClearance === 'number' && Number.isFinite(minClearance) && minClearance >= 0
    ? minClearance
    : MIN_CLEARANCE_METERS;
  const issues = [];
  const boxes = [];

  for (const b of Array.isArray(precinct.buildings) ? precinct.buildings : []) {
    if (!b || typeof b !== 'object') {
      issues.push('invalid-building-entry');
      continue;
    }
    if (!Number.isFinite(b.heightMeters) || b.heightMeters <= 0) {
      issues.push(`non-positive-height:${b.id}`);
    }
    const box = boxBoundsFromItem(b);
    if (!box) issues.push(`invalid-footprint:${b.id}`);
    else boxes.push(box);
  }
  for (const z of Array.isArray(precinct.zones) ? precinct.zones : []) {
    if (!z || typeof z !== 'object') {
      issues.push('invalid-zone-entry');
      continue;
    }
    const box = boxBoundsFromItem(z);
    if (!box) issues.push(`invalid-zone:${z.id}`);
    else boxes.push(box);
  }

  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      const gapX = Math.max(a.minX - b.maxX, b.minX - a.maxX);
      const gapZ = Math.max(a.minZ - b.maxZ, b.minZ - a.maxZ);
      const sep = Math.max(gapX, gapZ);
      if (sep < clearance - 1e-6) {
        issues.push(`overlap-or-tight-clearance:${a.id}:${b.id}:${Number(sep.toFixed(3))}`);
      }
    }
  }

  return { ok: issues.length === 0, issues };
}
