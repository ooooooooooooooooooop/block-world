import { getCampusPrecinct } from './campus-precincts.mjs';

const AUTHORED_SOURCE = 'authored-local';

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

// 1 长沙币 = 1 元人民币（严格按现实长沙高校食堂与校门口小卖部 1:1 整数定价）
export const CAMPUS_CANTEEN_MENU = deepFreeze({
  currency: 'CNY_1TO1_CHANGSHA_COIN',
  exchangeRate: 1,
  freeSoupNote: '打菜窗口免费附赠紫菜蛋花汤（自取）',
  items: [
    { id: 'veg-hongcaitai', name: '清炒长沙红菜薹', category: 'vegetable', priceYuan: 2, priceCoins: 2, note: '时令脆嫩素菜' },
    { id: 'veg-potato-shreds', name: '酸辣土豆丝', category: 'vegetable', priceYuan: 2, priceCoins: 2, note: '食堂经典平价素菜' },
    { id: 'veg-lettuce', name: '蒜蓉油麦菜', category: 'vegetable', priceYuan: 3, priceCoins: 3, note: '清爽素菜窗口' },
    { id: 'veg-mapo-tofu', name: '麻婆豆腐', category: 'vegetable', priceYuan: 3, priceCoins: 3, note: '下饭热素菜' },
    { id: 'meat-waipocai-egg', name: '外婆菜炒蛋', category: 'meat', priceYuan: 5, priceCoins: 5, note: '湘味小荤窗口' },
    { id: 'meat-chili-pork', name: '辣椒炒肉', category: 'meat', priceYuan: 6, priceCoins: 6, note: '长沙食堂头牌热炒' },
    { id: 'meat-sweet-sour-pork', name: '糖醋里脊', category: 'meat', priceYuan: 7, priceCoins: 7, note: '外酥里嫩人气荤菜' },
    { id: 'meat-braised-pork', name: '湘味红烧肉', category: 'meat', priceYuan: 8, priceCoins: 8, note: '大荤窗口招牌' },
    { id: 'meat-beer-duck', name: '湖南啤酒鸭', category: 'meat', priceYuan: 8, priceCoins: 8, note: '香辣入味大荤' },
    { id: 'combo-two-meat-one-veg', name: '两荤一素套餐', category: 'combo', priceYuan: 12, priceCoins: 12, note: '含自选两荤一素与米饭' },
    { id: 'combo-one-meat-two-veg', name: '一荤两素套餐', category: 'combo', priceYuan: 9, priceCoins: 9, note: '含自选一荤两素与米饭' },
    { id: 'noodle-changsha-pork', name: '长沙肉丝扁粉', category: 'noodle', priceYuan: 6, priceCoins: 6, note: '早餐与夜宵热卖窗口' },
    { id: 'staple-rice', name: '校园米饭', category: 'staple', priceYuan: 1, priceCoins: 1, note: '打饭窗口管饱续添' },
  ],
});

export const CAMPUS_SHOP_CATALOG = deepFreeze({
  currency: 'CNY_1TO1_CHANGSHA_COIN',
  exchangeRate: 1,
  items: [
    { id: 'drink-iced-water', name: '冰镇矿泉水', category: 'drink', priceYuan: 2, priceCoins: 2, note: '打完球必买 550ml 冰水' },
    { id: 'snack-campus-sausage', name: '校园烤肠', category: 'snack', priceYuan: 3, priceCoins: 3, note: '烤肠机滋滋作响的现烤淀粉肠' },
    { id: 'drink-mung-bean', name: '冰镇绿豆沙', category: 'drink', priceYuan: 3, priceCoins: 3, note: '长沙酷暑解渴杯装绿豆沙' },
    { id: 'snack-ice-pop', name: '老冰棍', category: 'snack', priceYuan: 1, priceCoins: 1, note: '校门口冰柜怀旧冰棍' },
    { id: 'snack-latiao', name: '怀旧辣条小包', category: 'snack', priceYuan: 2, priceCoins: 2, note: '课间分享零嘴' },
    { id: 'stationery-gel-pen', name: '0.5mm 黑色中性笔', category: 'stationery', priceYuan: 2, priceCoins: 2, note: '刷题必备顺滑黑笔' },
    { id: 'stationery-2b-kit', name: '2B 考试涂卡套装', category: 'stationery', priceYuan: 5, priceCoins: 5, note: '含 2B 铅笔、橡皮与直尺' },
    { id: 'stationery-notebook', name: '横线作文本', category: 'stationery', priceYuan: 2, priceCoins: 2, note: '校园文具基础本册' },
  ],
});

const allCatalogItems = new Map([
  ...CAMPUS_CANTEEN_MENU.items.map(item => [item.id, item]),
  ...CAMPUS_SHOP_CATALOG.items.map(item => [item.id, item]),
]);

export function listCanteenMenu(category = null) {
  if (category == null || category === '') return CAMPUS_CANTEEN_MENU.items;
  if (typeof category !== 'string') return [];
  return CAMPUS_CANTEEN_MENU.items.filter(item => item.category === category);
}

export function listCampusShopItems(category = null) {
  if (category == null || category === '') return CAMPUS_SHOP_CATALOG.items;
  if (typeof category !== 'string') return [];
  return CAMPUS_SHOP_CATALOG.items.filter(item => item.category === category);
}

export function quoteCampusPurchase(orderItems) {
  if (!Array.isArray(orderItems) || orderItems.length === 0) {
    return { ok: false, code: 'empty-order', totalYuan: 0, totalCoins: 0, items: [] };
  }
  let totalYuan = 0;
  const resolved = [];
  for (const entry of orderItems) {
    if (!entry || typeof entry !== 'object') {
      return { ok: false, code: 'invalid-entry', totalYuan: 0, totalCoins: 0, items: [] };
    }
    const id = entry.id;
    const qty = entry.qty ?? 1;
    if (typeof id !== 'string' || !allCatalogItems.has(id)) {
      return { ok: false, code: 'unknown-item', totalYuan: 0, totalCoins: 0, items: [] };
    }
    if (typeof qty !== 'number' || !Number.isInteger(qty) || qty <= 0 || qty > 99) {
      return { ok: false, code: 'invalid-qty', totalYuan: 0, totalCoins: 0, items: [] };
    }
    const item = allCatalogItems.get(id);
    const subtotalYuan = item.priceYuan * qty;
    totalYuan += subtotalYuan;
    resolved.push({
      id: item.id,
      name: item.name,
      qty,
      unitYuan: item.priceYuan,
      subtotalYuan,
      subtotalCoins: subtotalYuan,
    });
  }
  return { ok: true, code: 'ok', totalYuan, totalCoins: totalYuan, items: resolved };
}

export const CAMPUS_MATERIAL_SPECS = deepFreeze({
  graniteStone: { color: 0xc9c4b8, roughness: 0.85, metalness: 0.04 },
  marbleStep: { color: 0xe6e2d8, roughness: 0.72, metalness: 0.05 },
  vermilionPillar: { color: 0x9b2d23, roughness: 0.62, metalness: 0.06 },
  roofGreyTile: { color: 0x4b5158, roughness: 0.82, metalness: 0.08 },
  gildedPlaque: { color: 0xd4a437, roughness: 0.35, metalness: 0.55 },
  steleInkStone: { color: 0x3b4046, roughness: 0.76, metalness: 0.08 },
  stainlessSteel: { color: 0xd8dee4, roughness: 0.28, metalness: 0.82 },
  flagRedCloth: { color: 0xd4221d, roughness: 0.78, metalness: 0.02 },
  corridorConcrete: { color: 0xd9d4c7, roughness: 0.88, metalness: 0.02 },
  railingMetal: { color: 0x5c6670, roughness: 0.45, metalness: 0.62 },
  brickWall: { color: 0xa45443, roughness: 0.88, metalness: 0.02 },
  blackboardGreen: { color: 0x204231, roughness: 0.92, metalness: 0.02 },
  honorRedHeader: { color: 0xb32620, roughness: 0.68, metalness: 0.05 },
  canopyBluePoly: { color: 0x4f8cb8, roughness: 0.32, metalness: 0.12, transparent: true, opacity: 0.78 },
  trackRedEpdm: { color: 0xb74838, roughness: 0.88, metalness: 0.02 },
  lineWhitePaint: { color: 0xf4f5f2, roughness: 0.76, metalness: 0.02 },
  footballTurf: { color: 0x3d7d3e, roughness: 0.94, metalness: 0.0 },
  courtBluePu: { color: 0x2f6b9a, roughness: 0.82, metalness: 0.04 },
  courtGreenPu: { color: 0x2f7556, roughness: 0.82, metalness: 0.04 },
  backboardGlass: { color: 0xe6f4ff, roughness: 0.12, metalness: 0.1, transparent: true, opacity: 0.42 },
  hoopOrange: { color: 0xe0581d, roughness: 0.42, metalness: 0.35 },
  fitnessYellowBar: { color: 0xd89f28, roughness: 0.42, metalness: 0.48 },
  pingPongBlue: { color: 0x215d8f, roughness: 0.58, metalness: 0.08 },
  safetyRubberMat: { color: 0x7e4d41, roughness: 0.9, metalness: 0.02 },
  benchTimber: { color: 0x8f5b34, roughness: 0.82, metalness: 0.02 },
  castIronDark: { color: 0x2f353b, roughness: 0.56, metalness: 0.65 },
  shedConcrete: { color: 0xbcb9b0, roughness: 0.9, metalness: 0.02 },
});

function boxPart(role, position, size, materialKey, rotation = [0, 0, 0]) {
  return { shape: 'box', role, position, size, rotation, materialKey };
}

function cylinderPart(role, position, size, materialKey, rotation = [0, 0, 0]) {
  return { shape: 'cylinder', role, position, size, rotation, materialKey };
}

function createArchwayBlueprint({ motto = '仁爱精勤', width = 14.4 } = {}) {
  const w = Number.isFinite(width) && width > 6 ? width : 14.4;
  const parts = [];
  const columnXs = [-w * 0.42, -w * 0.17, w * 0.17, w * 0.42];
  const columnHeights = [5.8, 7.2, 7.2, 5.8];

  for (let i = 0; i < columnXs.length; i++) {
    const cx = columnXs[i];
    const h = columnHeights[i];
    parts.push(boxPart(`pillar-plinth-${i}`, [cx, 0.35, 0], [0.95, 0.7, 0.95], 'graniteStone'));
    parts.push(boxPart(`pillar-drum-${i}`, [cx, 0.85, 0], [0.76, 0.35, 1.35], 'marbleStep'));
    parts.push(cylinderPart(`pillar-shaft-${i}`, [cx, 0.7 + h / 2, 0], [0.24, 0.27, h], 'vermilionPillar'));
  }

  // 主横梁与副横梁
  parts.push(boxPart('main-lintel', [0, 6.3, 0], [w * 0.38, 0.55, 0.62], 'vermilionPillar'));
  parts.push(boxPart('side-lintel-left', [-w * 0.295, 5.1, 0], [w * 0.27, 0.42, 0.52], 'vermilionPillar'));
  parts.push(boxPart('side-lintel-right', [w * 0.295, 5.1, 0], [w * 0.27, 0.42, 0.52], 'vermilionPillar'));

  // 牌匾位（鎏金匾额）
  parts.push(boxPart('archway-plaque-frame', [0, 7.15, 0], [3.6, 1.05, 0.36], 'vermilionPillar'));
  parts.push(boxPart('archway-plaque-face', [0, 7.15, 0.2], [3.2, 0.78, 0.08], 'gildedPlaque'));

  // 双层飞檐顶盖（中央主顶 + 左右次顶 + 飞檐翘角）
  parts.push(boxPart('center-eave-lower', [0, 7.95, 0], [w * 0.44, 0.32, 2.2], 'roofGreyTile'));
  parts.push(boxPart('center-eave-upper', [0, 8.45, 0], [w * 0.34, 0.48, 1.55], 'roofGreyTile'));
  parts.push(boxPart('center-ridge', [0, 8.82, 0], [w * 0.36, 0.24, 0.36], 'gildedPlaque'));
  parts.push(boxPart('left-eave', [-w * 0.305, 6.25, 0], [w * 0.32, 0.32, 1.75], 'roofGreyTile'));
  parts.push(boxPart('right-eave', [w * 0.305, 6.25, 0], [w * 0.32, 0.32, 1.75], 'roofGreyTile'));
  parts.push(boxPart('left-eave-upturn', [-w * 0.47, 6.45, 0], [0.65, 0.18, 1.85], 'roofGreyTile', [0, 0, 0.28]));
  parts.push(boxPart('right-eave-upturn', [w * 0.47, 6.45, 0], [0.65, 0.18, 1.85], 'roofGreyTile', [0, 0, -0.28]));

  // 校训碑亭（位于牌坊右侧林荫旁）
  const sx = w * 0.62;
  parts.push(boxPart('stele-pavilion-base', [sx, 0.25, 0.8], [3.6, 0.5, 3.6], 'graniteStone'));
  for (const [px, pz] of [[-1.3, -0.5], [1.3, -0.5], [-1.3, 2.1], [1.3, 2.1]]) {
    parts.push(cylinderPart('stele-pavilion-column', [sx + px, 1.95, pz], [0.13, 0.14, 2.9], 'vermilionPillar'));
  }
  parts.push(boxPart('stele-pavilion-eave', [sx, 3.55, 0.8], [4.1, 0.28, 4.1], 'roofGreyTile'));
  parts.push(boxPart('stele-pavilion-cap', [sx, 3.95, 0.8], [2.4, 0.52, 2.4], 'roofGreyTile'));
  parts.push(boxPart('motto-stele-base', [sx, 0.72, 0.8], [1.6, 0.44, 0.7], 'marbleStep'));
  parts.push(boxPart('motto-stele-slab', [sx, 1.85, 0.8], [1.25, 1.85, 0.26], 'steleInkStone'));
  parts.push(boxPart('motto-inscription-plate', [sx, 1.92, 0.95], [0.96, 1.35, 0.04], 'gildedPlaque'));

  return {
    kind: 'archway',
    name: '校园牌坊与校训碑亭',
    motto,
    sourceType: AUTHORED_SOURCE,
    estimated: true,
    pointLights: 0,
    bounds: { width: w + 6.5, depth: 5.5, height: 9.0 },
    parts,
  };
}

function createFlagPlatformBlueprint({ flagpoleHeight = 15.0 } = {}) {
  const poleH = Number.isFinite(flagpoleHeight) && flagpoleHeight >= 8 ? flagpoleHeight : 15.0;
  const parts = [
    // 三级台阶
    boxPart('step-tier-1', [0, 0.12, 0], [8.6, 0.24, 6.8], 'graniteStone'),
    boxPart('step-tier-2', [0, 0.36, 0], [7.2, 0.24, 5.4], 'marbleStep'),
    boxPart('step-tier-3', [0, 0.60, 0], [5.8, 0.24, 4.0], 'marbleStep'),
    // 旗杆底座与不锈钢锥形旗杆
    boxPart('flagpole-pedestal', [0, 1.02, -0.35], [1.1, 0.6, 1.1], 'graniteStone'),
    cylinderPart('flagpole-shaft', [0, 1.32 + poleH / 2, -0.35], [0.055, 0.11, poleH], 'stainlessSteel'),
    cylinderPart('flagpole-finial', [0, 1.32 + poleH + 0.14, -0.35], [0.14, 0.14, 0.28], 'gildedPlaque'),
    // 展开红旗
    boxPart('national-flag', [1.15, 1.32 + poleH - 0.95, -0.35], [2.16, 1.44, 0.04], 'flagRedCloth'),
  ];

  // 三侧护栏（北、东、西，南侧留升旗仪仗通道）
  const topY = 0.72;
  const postXs = [-2.6, -1.3, 0, 1.3, 2.6];
  for (const x of postXs) {
    parts.push(cylinderPart('guardrail-post-back', [x, topY + 0.48, -1.75], [0.045, 0.045, 0.96], 'stainlessSteel'));
  }
  parts.push(boxPart('guardrail-rail-back', [0, topY + 0.92, -1.75], [5.3, 0.07, 0.07], 'stainlessSteel'));
  for (const side of [-1, 1]) {
    const sx = side * 2.6;
    for (const z of [-0.6, 0.55, 1.7]) {
      parts.push(cylinderPart('guardrail-post-side', [sx, topY + 0.48, z], [0.045, 0.045, 0.96], 'stainlessSteel'));
    }
    parts.push(boxPart('guardrail-rail-side', [sx, topY + 0.92, -0.02], [0.07, 0.07, 3.55], 'stainlessSteel'));
  }

  return {
    kind: 'flag-platform',
    name: '国旗升旗台',
    sourceType: AUTHORED_SOURCE,
    estimated: true,
    pointLights: 0,
    bounds: { width: 8.6, depth: 6.8, height: 1.5 + poleH },
    parts,
  };
}

function createTeachingCorridorBlueprint({ width = 36, floors = 4, floorHeight = 3.6 } = {}) {
  const w = Number.isFinite(width) && width >= 12 ? width : 36;
  const fCount = Number.isInteger(floors) && floors >= 2 ? Math.min(floors, 6) : 4;
  const fh = Number.isFinite(floorHeight) && floorHeight >= 3 ? floorHeight : 3.6;
  const parts = [];

  for (let floor = 1; floor < fCount; floor++) {
    const y = floor * fh;
    // 外挑走廊楼板与扶手
    parts.push(boxPart(`corridor-slab-f${floor}`, [0, y, 0], [w, 0.22, 2.3], 'corridorConcrete'));
    parts.push(boxPart(`corridor-handrail-f${floor}`, [0, y + 1.15, 1.08], [w, 0.08, 0.08], 'railingMetal'));
    parts.push(boxPart(`corridor-midrail-f${floor}`, [0, y + 0.62, 1.08], [w, 0.05, 0.05], 'railingMetal'));

    const postCount = Math.max(4, Math.floor(w / 3.6));
    for (let p = 0; p <= postCount; p++) {
      const px = -w / 2 + (w * p) / postCount;
      parts.push(boxPart(`corridor-post-f${floor}-${p}`, [px, y + 0.6, 1.08], [0.07, 1.1, 0.07], 'railingMetal'));
    }
  }

  // 入口防雨棚
  parts.push(boxPart('entry-canopy', [0, 3.45, 1.75], [6.4, 0.16, 2.2], 'corridorConcrete'));
  parts.push(cylinderPart('entry-column-l', [-2.8, 1.7, 2.6], [0.16, 0.16, 3.4], 'brickWall'));
  parts.push(cylinderPart('entry-column-r', [2.8, 1.7, 2.6], [0.16, 0.16, 3.4], 'brickWall'));

  // 阶梯教室外轮廓翼楼（斜向阶梯看台体块）
  const wingX = w / 2 + 5.5;
  for (let tier = 0; tier < 4; tier++) {
    const tierH = 3.2 + tier * 0.95;
    parts.push(boxPart(`lecture-hall-tier-${tier}`, [wingX, tierH / 2, -3.5 + tier * 2.4], [9.2, tierH, 2.35], 'brickWall'));
  }
  parts.push(boxPart('lecture-hall-roof', [wingX, 6.55, 0.1], [9.6, 0.28, 9.8], 'roofGreyTile', [0.16, 0, 0]));

  return {
    kind: 'teaching-corridor',
    name: '教学楼外廊栏杆与阶梯教室轮廓',
    sourceType: AUTHORED_SOURCE,
    estimated: true,
    pointLights: 0,
    bounds: { width: w + 12, depth: 12, height: fCount * fh + 1.5 },
    parts,
  };
}

function createBlackboardCabinetBlueprint() {
  const parts = [
    // 防雨黑板报橱窗主体
    boxPart('blackboard-base', [-2.6, 0.22, 0], [5.0, 0.44, 0.72], 'graniteStone'),
    boxPart('blackboard-post-l', [-4.95, 1.55, 0], [0.14, 2.65, 0.14], 'castIronDark'),
    boxPart('blackboard-post-r', [-0.25, 1.55, 0], [0.14, 2.65, 0.14], 'castIronDark'),
    boxPart('blackboard-frame', [-2.6, 1.65, 0], [4.6, 1.65, 0.22], 'castIronDark'),
    boxPart('blackboard-surface', [-2.6, 1.65, 0.12], [4.28, 1.36, 0.04], 'blackboardGreen'),
    boxPart('blackboard-chalk-tray', [-2.6, 0.92, 0.2], [4.3, 0.08, 0.16], 'stainlessSteel'),
    boxPart('blackboard-rain-canopy', [-2.6, 2.82, 0.08], [5.4, 0.14, 1.35], 'canopyBluePoly', [0.14, 0, 0]),

    // 校园荣誉宣传栏（红眉橱窗）
    boxPart('honor-base', [2.8, 0.22, 0], [4.4, 0.44, 0.68], 'graniteStone'),
    boxPart('honor-post-l', [0.75, 1.55, 0], [0.14, 2.65, 0.14], 'castIronDark'),
    boxPart('honor-post-r', [4.85, 1.55, 0], [0.14, 2.65, 0.14], 'castIronDark'),
    boxPart('honor-cabinet', [2.8, 1.58, 0], [4.0, 1.5, 0.22], 'stainlessSteel'),
    boxPart('honor-red-banner', [2.8, 2.48, 0.05], [4.2, 0.36, 0.26], 'honorRedHeader'),
    boxPart('honor-glass', [2.8, 1.58, 0.13], [3.75, 1.28, 0.03], 'backboardGlass'),
    boxPart('honor-rain-canopy', [2.8, 2.86, 0.08], [4.7, 0.14, 1.28], 'roofGreyTile', [0.14, 0, 0]),
  ];

  return {
    kind: 'blackboard-cabinet',
    name: '防雨黑板报橱窗与荣誉宣传栏',
    sourceType: AUTHORED_SOURCE,
    estimated: true,
    pointLights: 0,
    bounds: { width: 10.6, depth: 1.8, height: 3.1 },
    parts,
  };
}

function createTrackFieldBlueprint({
  width,
  depth,
  lanes,
  trackLengthMeters = 400,
} = {}) {
  const isCompact300 = trackLengthMeters === 300;
  const nominalLength = isCompact300 ? 300 : 400;
  const defaultLanes = isCompact300 ? 6 : 8;
  const defaultWidth = isCompact300 ? 135.16 : 176.91;
  const defaultDepth = isCompact300 ? 64.64 : 92.52;

  const w = Number.isFinite(width) && width >= 80 ? width : defaultWidth;
  const d = Number.isFinite(depth) && depth >= 48 ? depth : defaultDepth;
  const laneCount = Number.isInteger(lanes) && lanes >= 4 ? Math.min(lanes, 8) : defaultLanes;
  const laneWidth = 1.22;
  const runLineOffset = 0.3;
  const trackBandWidth = laneCount * laneWidth;
  const straightLen = Math.max(40, w - d);
  const innerRadius = Math.max(14, d / 2 - trackBandWidth);
  const outerRadius = innerRadius + trackBandWidth;
  const innerCurbPerimeterMeters = Number((2 * straightLen + 2 * Math.PI * innerRadius).toFixed(3));
  const lane1PerimeterMeters = Number((2 * straightLen + 2 * Math.PI * (innerRadius + runLineOffset)).toFixed(3));
  const parts = [];

  // 红色 EPDM 塑胶直道（南北双侧）
  const straightZ = innerRadius + trackBandWidth / 2;
  parts.push(boxPart('track-straight-north', [0, 0.03, -straightZ], [straightLen, 0.06, trackBandWidth], 'trackRedEpdm'));
  parts.push(boxPart('track-straight-south', [0, 0.03, straightZ], [straightLen, 0.06, trackBandWidth], 'trackRedEpdm'));

  // 东西两端半圆弯道（分段圆弧块）
  const curveSegments = 12;
  const midRadius = (innerRadius + outerRadius) / 2;
  for (const side of [-1, 1]) {
    const cx = side * (straightLen / 2);
    for (let s = 0; s < curveSegments; s++) {
      const a0 = -Math.PI / 2 + (Math.PI * s) / curveSegments;
      const a1 = -Math.PI / 2 + (Math.PI * (s + 1)) / curveSegments;
      const am = (a0 + a1) / 2;
      const px = cx + side * Math.cos(am) * midRadius;
      const pz = Math.sin(am) * midRadius;
      const segLen = 2 * midRadius * Math.sin((a1 - a0) / 2) + 0.45;
      parts.push(boxPart(
        `track-curve-${side > 0 ? 'east' : 'west'}-${s}`,
        [px, 0.03, pz],
        [trackBandWidth, 0.06, segLen],
        'trackRedEpdm',
        [0, -side * am, 0],
      ));
    }
  }

  // 白色分道线（直道 + 弯道内外道与中道 + 起终点线）
  for (let l = 0; l <= laneCount; l++) {
    const zOff = innerRadius + l * laneWidth;
    parts.push(boxPart(`lane-line-n-${l}`, [0, 0.065, -zOff], [straightLen, 0.015, 0.07], 'lineWhitePaint'));
    parts.push(boxPart(`lane-line-s-${l}`, [0, 0.065, zOff], [straightLen, 0.015, 0.07], 'lineWhitePaint'));
  }
  for (const side of [-1, 1]) {
    const cx = side * (straightLen / 2);
    for (const r of [innerRadius, midRadius, outerRadius]) {
      for (let s = 0; s < curveSegments; s++) {
        const a0 = -Math.PI / 2 + (Math.PI * s) / curveSegments;
        const a1 = -Math.PI / 2 + (Math.PI * (s + 1)) / curveSegments;
        const am = (a0 + a1) / 2;
        const segLen = 2 * r * Math.sin((a1 - a0) / 2) + 0.1;
        parts.push(boxPart(
          `curve-line-${side > 0 ? 'e' : 'w'}-${Math.round(r)}-${s}`,
          [cx + side * Math.cos(am) * r, 0.065, Math.sin(am) * r],
          [0.08, 0.015, segLen],
          'lineWhitePaint',
          [0, -side * am, 0],
        ));
      }
    }
  }
  parts.push(boxPart('finish-line', [straightLen * 0.25, 0.068, straightZ], [0.18, 0.018, trackBandWidth], 'lineWhitePaint'));

  // 足球场天然草坪与球场标线（四角严格内切于跑道内沿椭圆）
  const pitchW = Math.max(44, straightLen + innerRadius * 0.56);
  const pitchD = Math.max(26, innerRadius * 1.72);
  parts.push(boxPart('football-turf', [0, 0.025, 0], [pitchW, 0.05, pitchD], 'footballTurf'));
  parts.push(boxPart('pitch-center-line', [0, 0.058, 0], [0.12, 0.014, pitchD - 1.2], 'lineWhitePaint'));
  parts.push(boxPart('pitch-touch-n', [0, 0.058, -(pitchD / 2 - 0.6)], [pitchW - 1.2, 0.014, 0.12], 'lineWhitePaint'));
  parts.push(boxPart('pitch-touch-s', [0, 0.058, pitchD / 2 - 0.6], [pitchW - 1.2, 0.014, 0.12], 'lineWhitePaint'));

  // 东西两端足球门框（门柱 + 横梁 + 球网斜撑框）
  for (const side of [-1, 1]) {
    const gx = side * (pitchW / 2 - 0.8);
    const goalW = 7.32;
    const goalH = 2.44;
    parts.push(cylinderPart(`goal-post-l-${side}`, [gx, goalH / 2, -goalW / 2], [0.06, 0.06, goalH], 'lineWhitePaint'));
    parts.push(cylinderPart(`goal-post-r-${side}`, [gx, goalH / 2, goalW / 2], [0.06, 0.06, goalH], 'lineWhitePaint'));
    parts.push(boxPart(`goal-crossbar-${side}`, [gx, goalH, 0], [0.12, 0.12, goalW + 0.12], 'lineWhitePaint'));
    parts.push(boxPart(`goal-net-back-${side}`, [gx + side * 1.4, goalH / 2, 0], [0.08, goalH, goalW], 'backboardGlass'));
    parts.push(boxPart(`goal-net-top-${side}`, [gx + side * 0.7, goalH, 0], [1.4, 0.06, goalW], 'lineWhitePaint'));
  }

  return {
    kind: 'track-field',
    name: isCompact300 ? '紧凑 300m 塑胶跑道与足球场' : '标准 400m 塑胶跑道与足球场',
    sourceType: AUTHORED_SOURCE,
    estimated: true,
    pointLights: 0,
    geometry: {
      nominalLengthMeters: nominalLength,
      straightLengthMeters: Number(straightLen.toFixed(3)),
      innerRadiusMeters: Number(innerRadius.toFixed(3)),
      outerRadiusMeters: Number(outerRadius.toFixed(3)),
      laneCount,
      laneWidthMeters: laneWidth,
      runLineOffsetMeters: runLineOffset,
      innerCurbPerimeterMeters,
      lane1PerimeterMeters,
    },
    bounds: {
      width: Number((straightLen + outerRadius * 2).toFixed(3)),
      depth: Number((outerRadius * 2).toFixed(3)),
      height: 2.6,
    },
    parts,
  };
}

function createBasketballCourtBlueprint({ courtLength = 28, courtWidth = 15 } = {}) {
  const len = Number.isFinite(courtLength) && courtLength >= 20 ? courtLength : 28;
  const wid = Number.isFinite(courtWidth) && courtWidth >= 12 ? courtWidth : 15;
  const parts = [
    // 硅 PU 地面（外框绿 + 内场蓝）
    boxPart('court-apron', [0, 0.02, 0], [len + 3.0, 0.04, wid + 2.6], 'courtGreenPu'),
    boxPart('court-playfield', [0, 0.045, 0], [len, 0.03, wid], 'courtBluePu'),
    // 边线与中线
    boxPart('court-line-n', [0, 0.065, -wid / 2], [len, 0.014, 0.08], 'lineWhitePaint'),
    boxPart('court-line-s', [0, 0.065, wid / 2], [len, 0.014, 0.08], 'lineWhitePaint'),
    boxPart('court-line-w', [-len / 2, 0.065, 0], [0.08, 0.014, wid], 'lineWhitePaint'),
    boxPart('court-line-e', [len / 2, 0.065, 0], [0.08, 0.014, wid], 'lineWhitePaint'),
    boxPart('court-center-line', [0, 0.065, 0], [0.08, 0.014, wid], 'lineWhitePaint'),
  ];

  // 两端三分线弧段、罚球区、篮架、透明篮板、橙色篮筐与篮网框
  for (const side of [-1, 1]) {
    const hoopX = side * (len / 2 - 1.575);
    const postX = side * (len / 2 + 0.9);
    // 罚球区矩形
    parts.push(boxPart(`key-box-${side}`, [side * (len / 2 - 2.9), 0.064, 0], [5.8, 0.012, 4.9], 'courtGreenPu'));
    // 三分线（8 段折线逼近 6.75m 弧线）
    const arcRadius = 6.75;
    for (let s = 0; s < 8; s++) {
      const a0 = -Math.PI * 0.42 + (Math.PI * 0.84 * s) / 8;
      const a1 = -Math.PI * 0.42 + (Math.PI * 0.84 * (s + 1)) / 8;
      const am = (a0 + a1) / 2;
      const px = hoopX - side * Math.cos(am) * arcRadius;
      const pz = Math.sin(am) * arcRadius;
      const segLen = 2 * arcRadius * Math.sin((a1 - a0) / 2) + 0.06;
      parts.push(boxPart(
        `three-point-arc-${side}-${s}`,
        [px, 0.066, pz],
        [0.07, 0.014, segLen],
        'lineWhitePaint',
        [0, side * am, 0],
      ));
    }

    // 篮架底座、立柱、伸臂
    parts.push(boxPart(`stanchion-base-${side}`, [postX, 0.32, 0], [1.2, 0.64, 1.0], 'castIronDark'));
    parts.push(boxPart(`stanchion-post-${side}`, [postX, 1.95, 0], [0.22, 3.25, 0.22], 'castIronDark'));
    parts.push(boxPart(`stanchion-arm-${side}`, [(postX + hoopX) / 2, 3.35, 0], [Math.abs(postX - hoopX), 0.18, 0.18], 'castIronDark'));

    // 透明有机玻璃篮板 + 白色边框 + 橙色篮筐 + 篮网框
    const boardX = hoopX + side * 0.38;
    parts.push(boxPart(`backboard-glass-${side}`, [boardX, 3.38, 0], [0.05, 1.05, 1.8], 'backboardGlass'));
    parts.push(boxPart(`backboard-frame-top-${side}`, [boardX, 3.9, 0], [0.07, 0.05, 1.84], 'lineWhitePaint'));
    parts.push(boxPart(`backboard-frame-bot-${side}`, [boardX, 2.86, 0], [0.07, 0.05, 1.84], 'lineWhitePaint'));
    parts.push(boxPart(`rim-ring-${side}`, [hoopX, 3.05, 0], [0.46, 0.04, 0.46], 'hoopOrange'));
    parts.push(cylinderPart(`rim-net-${side}`, [hoopX, 2.84, 0], [0.22, 0.14, 0.38], 'lineWhitePaint'));
  }

  return {
    kind: 'basketball-court',
    name: '室外标准篮球场',
    sourceType: AUTHORED_SOURCE,
    estimated: true,
    pointLights: 0,
    bounds: { width: len + 3.0, depth: wid + 2.6, height: 4.1 },
    parts,
  };
}

function createFitnessAreaBlueprint() {
  const parts = [
    boxPart('fitness-mat', [0, 0.025, 0], [18, 0.05, 10], 'safetyRubberMat'),
    // 高低单杠架
    cylinderPart('high-bar-post-1', [-7.2, 1.2, -2.5], [0.06, 0.06, 2.4], 'fitnessYellowBar'),
    cylinderPart('high-bar-post-2', [-4.8, 1.2, -2.5], [0.06, 0.06, 2.4], 'fitnessYellowBar'),
    cylinderPart('high-bar-post-3', [-2.4, 0.95, -2.5], [0.06, 0.06, 1.9], 'fitnessYellowBar'),
    cylinderPart('high-bar-rail-high', [-6.0, 2.35, -2.5], [0.028, 0.028, 2.45], 'stainlessSteel', [0, 0, Math.PI / 2]),
    cylinderPart('high-bar-rail-low', [-3.6, 1.85, -2.5], [0.028, 0.028, 2.45], 'stainlessSteel', [0, 0, Math.PI / 2]),
    // 双杠平行钢架
    cylinderPart('parallel-post-1', [-6.8, 0.78, 2.0], [0.055, 0.055, 1.56], 'fitnessYellowBar'),
    cylinderPart('parallel-post-2', [-3.6, 0.78, 2.0], [0.055, 0.055, 1.56], 'fitnessYellowBar'),
    cylinderPart('parallel-post-3', [-6.8, 0.78, 2.6], [0.055, 0.055, 1.56], 'fitnessYellowBar'),
    cylinderPart('parallel-post-4', [-3.6, 0.78, 2.6], [0.055, 0.055, 1.56], 'fitnessYellowBar'),
    cylinderPart('parallel-rail-a', [-5.2, 1.56, 2.0], [0.032, 0.032, 3.3], 'stainlessSteel', [0, 0, Math.PI / 2]),
    cylinderPart('parallel-rail-b', [-5.2, 1.56, 2.6], [0.032, 0.032, 3.3], 'stainlessSteel', [0, 0, Math.PI / 2]),
  ];

  // 2 张室外乒乓球台（含台面、白边线、球台支架与金属球网）
  for (const [idx, tx] of [2.2, 6.4].entries()) {
    parts.push(boxPart(`pingpong-top-${idx}`, [tx, 0.76, 0], [2.74, 0.08, 1.525], 'pingPongBlue'));
    parts.push(boxPart(`pingpong-midline-${idx}`, [tx, 0.805, 0], [2.7, 0.01, 0.03], 'lineWhitePaint'));
    parts.push(boxPart(`pingpong-net-${idx}`, [tx, 0.88, 0], [0.04, 0.16, 1.62], 'stainlessSteel'));
    parts.push(boxPart(`pingpong-leg-a-${idx}`, [tx - 0.85, 0.38, 0], [0.18, 0.72, 1.15], 'corridorConcrete'));
    parts.push(boxPart(`pingpong-leg-b-${idx}`, [tx + 0.85, 0.38, 0], [0.18, 0.72, 1.15], 'corridorConcrete'));
  }

  return {
    kind: 'fitness-area',
    name: '单双杠健身区与室外乒乓球台',
    sourceType: AUTHORED_SOURCE,
    estimated: true,
    pointLights: 0,
    bounds: { width: 18, depth: 10, height: 2.5 },
    parts,
  };
}

function createBikeShedBlueprint({ length = 18, rackSlots = 12 } = {}) {
  const len = Number.isFinite(length) && length >= 8 ? length : 18;
  const slots = Number.isInteger(rackSlots) && rackSlots >= 4 ? Math.min(rackSlots, 24) : 12;
  const parts = [
    boxPart('shed-slab', [0, 0.06, 0], [len + 1.2, 0.12, 5.2], 'shedConcrete'),
  ];

  // 钢构立柱
  const bayCount = Math.max(3, Math.floor(len / 4.5));
  for (let i = 0; i <= bayCount; i++) {
    const px = -len / 2 + (len * i) / bayCount;
    parts.push(cylinderPart(`shed-column-back-${i}`, [px, 1.35, -1.8], [0.075, 0.075, 2.58], 'castIronDark'));
    parts.push(cylinderPart(`shed-column-front-${i}`, [px, 1.5, 1.8], [0.075, 0.075, 2.88], 'castIronDark'));
    parts.push(boxPart(`shed-rafter-${i}`, [px, 2.75, 0], [0.12, 0.14, 4.1], 'castIronDark', [-0.08, 0, 0]));
  }

  // 波浪形采光顶棚（沿长度方向多段波峰波谷瓦楞板）
  const waveCount = Math.max(8, Math.floor(len / 1.1));
  const waveSpan = (len + 0.8) / waveCount;
  for (let w = 0; w < waveCount; w++) {
    const wx = -(len + 0.8) / 2 + (w + 0.5) * waveSpan;
    const waveY = 2.88 + (w % 2 === 0 ? 0.09 : -0.05);
    parts.push(boxPart(
      `shed-wave-roof-${w}`,
      [wx, waveY, 0],
      [waveSpan + 0.08, 0.07, 4.4],
      'canopyBluePoly',
      [-0.08, 0, w % 2 === 0 ? 0.16 : -0.16],
    ));
  }

  // 多车架槽位（U 型卡槽）
  for (let s = 0; s < slots; s++) {
    const sx = -(len - 2.0) / 2 + ((len - 2.0) * s) / Math.max(1, slots - 1);
    parts.push(boxPart(`bike-rack-slot-${s}`, [sx, 0.42, -0.55], [0.08, 0.62, 0.92], 'stainlessSteel'));
  }

  // 旁侧林荫长椅（2 张）
  for (const [idx, bx] of [-len * 0.28, len * 0.28].entries()) {
    parts.push(boxPart(`shade-bench-seat-${idx}`, [bx, 0.46, 3.45], [1.85, 0.08, 0.48], 'benchTimber'));
    parts.push(boxPart(`shade-bench-back-${idx}`, [bx, 0.78, 3.68], [1.85, 0.36, 0.07], 'benchTimber', [0.14, 0, 0]));
    parts.push(boxPart(`shade-bench-leg-l-${idx}`, [bx - 0.72, 0.24, 3.45], [0.08, 0.46, 0.46], 'castIronDark'));
    parts.push(boxPart(`shade-bench-leg-r-${idx}`, [bx + 0.72, 0.24, 3.45], [0.08, 0.46, 0.46], 'castIronDark'));
  }

  return {
    kind: 'bike-shed',
    name: '校园波浪顶自行车棚与林荫长椅',
    sourceType: AUTHORED_SOURCE,
    estimated: true,
    pointLights: 0,
    bounds: { width: len + 1.2, depth: 8.2, height: 3.2 },
    parts,
  };
}

export const FACILITY_KINDS = Object.freeze([
  'archway',
  'flag-platform',
  'teaching-corridor',
  'blackboard-cabinet',
  'track-field',
  'basketball-court',
  'fitness-area',
  'bike-shed',
]);

export function buildFacilityBlueprint(kind, options = {}) {
  if (typeof kind !== 'string' || !kind) return null;
  const opts = options && typeof options === 'object' ? options : {};
  switch (kind) {
    case 'archway':
      return createArchwayBlueprint(opts);
    case 'flag-platform':
      return createFlagPlatformBlueprint(opts);
    case 'teaching-corridor':
      return createTeachingCorridorBlueprint(opts);
    case 'blackboard-cabinet':
      return createBlackboardCabinetBlueprint(opts);
    case 'track-field':
      return createTrackFieldBlueprint(opts);
    case 'basketball-court':
      return createBasketballCourtBlueprint(opts);
    case 'fitness-area':
      return createFitnessAreaBlueprint(opts);
    case 'bike-shed':
      return createBikeShedBlueprint(opts);
    default:
      return null;
  }
}

export function createCampusFacilityDescriptors(precinctOrId) {
  const precinct = typeof precinctOrId === 'string'
    ? getCampusPrecinct(precinctOrId)
    : precinctOrId;
  if (
    !precinct ||
    typeof precinct !== 'object' ||
    !precinct.anchorWorld ||
    typeof precinct.anchorWorld !== 'object'
  ) {
    return null;
  }
  const { x: ax, y: ay = 0, z: az } = precinct.anchorWorld;
  if (![ax, ay, az].every(Number.isFinite)) return null;

  const descriptors = [];
  // 主校门牌坊与校训碑亭（锚定在片区原点）
  descriptors.push({
    id: `${precinct.id}:archway`,
    worldPosition: { x: ax, y: ay, z: az },
    yaw: 0,
    blueprint: buildFacilityBlueprint('archway', { motto: precinct.motto }),
  });

  // 教学楼外廊栏杆与阶梯教室外轮廓
  const buildings = Array.isArray(precinct.buildings)
    ? precinct.buildings.filter(b => b && typeof b === 'object')
    : [];
  const teaching = buildings.find(b => b.kind === 'teaching-building');
  if (
    teaching?.worldCenter &&
    typeof teaching.worldCenter === 'object' &&
    Number.isFinite(teaching.worldCenter.x) &&
    Number.isFinite(teaching.worldCenter.z)
  ) {
    descriptors.push({
      id: `${precinct.id}:teaching-corridor`,
      worldPosition: {
        x: teaching.worldCenter.x,
        y: Number.isFinite(teaching.worldCenter.y) ? teaching.worldCenter.y : 0,
        z: teaching.worldCenter.z + (teaching.footprint?.depth ?? 16) / 2,
      },
      yaw: teaching.footprint?.yaw ?? 0,
      blueprint: buildFacilityBlueprint('teaching-corridor', {
        width: teaching.footprint?.width ?? 36,
        floors: teaching.floors ?? 4,
      }),
    });
  }

  // 根据片区功能区自动挂载对应精细设施
  const zoneKindToFacility = {
    'flag-platform': 'flag-platform',
    'blackboard-plaza': 'blackboard-cabinet',
    'track-field': 'track-field',
    'basketball-courts': 'basketball-court',
    'fitness-bar-area': 'fitness-area',
    'bike-shed': 'bike-shed',
  };

  const zones = Array.isArray(precinct.zones)
    ? precinct.zones.filter(z => z && typeof z === 'object')
    : [];
  for (const zone of zones) {
    const facilityKind = zoneKindToFacility[zone.kind];
    if (
      !facilityKind ||
      !zone.worldCenter ||
      typeof zone.worldCenter !== 'object' ||
      !Number.isFinite(zone.worldCenter.x) ||
      !Number.isFinite(zone.worldCenter.z)
    ) {
      continue;
    }
    const bpOptions = {};
    if (facilityKind === 'flag-platform') {
      bpOptions.flagpoleHeight = zone.details?.flagpoleHeightMeters ?? 15.0;
    } else if (facilityKind === 'track-field') {
      bpOptions.width = zone.width;
      bpOptions.depth = zone.depth;
      bpOptions.lanes = zone.details?.lanes ?? 8;
      bpOptions.trackLengthMeters = zone.details?.trackLengthMeters ?? 400;
    } else if (facilityKind === 'bike-shed') {
      bpOptions.length = Math.max(12, (zone.width ?? 20) - 2);
      bpOptions.rackSlots = zone.details?.rackSlots ?? 12;
    }
    descriptors.push({
      id: `${precinct.id}:${zone.id}`,
      worldPosition: {
        x: zone.worldCenter.x,
        y: Number.isFinite(zone.worldCenter.y) ? zone.worldCenter.y : 0,
        z: zone.worldCenter.z,
      },
      yaw: zone.yaw ?? 0,
      blueprint: buildFacilityBlueprint(facilityKind, bpOptions),
    });
  }

  return {
    precinctId: precinct.id,
    precinctName: precinct.name,
    sourceType: AUTHORED_SOURCE,
    estimated: true,
    pointLights: 0,
    canteenMenu: CAMPUS_CANTEEN_MENU,
    shopCatalog: CAMPUS_SHOP_CATALOG,
    descriptors,
  };
}

export function buildCampusFacilities(THREE, precinctOrId, options = null) {
  const heightAt = options && typeof options === 'object' ? options.heightAt : null;
  const noopDispose = () => {};
  if (
    !THREE ||
    typeof THREE !== 'object' ||
    typeof THREE.Group !== 'function' ||
    typeof THREE.BoxGeometry !== 'function' ||
    typeof THREE.MeshStandardMaterial !== 'function'
  ) {
    return {
      ok: false,
      code: 'invalid-three',
      root: null,
      descriptors: [],
      stats: {
        partCount: 0,
        instancedBatchCount: 0,
        meshCount: 0,
        materialCount: 0,
        geometryCount: 0,
        pointLightCount: 0,
        disposed: false,
      },
      dispose: noopDispose,
    };
  }

  const bundle = createCampusFacilityDescriptors(precinctOrId);
  if (!bundle) {
    return {
      ok: false,
      code: 'invalid-precinct',
      root: null,
      descriptors: [],
      stats: {
        partCount: 0,
        instancedBatchCount: 0,
        meshCount: 0,
        materialCount: 0,
        geometryCount: 0,
        pointLightCount: 0,
        disposed: false,
      },
      dispose: noopDispose,
    };
  }

  const sampleHeight = typeof heightAt === 'function'
    ? (x, z) => {
        const y = heightAt(x, z);
        return Number.isFinite(y) ? y : 0;
      }
    : () => 0;

  const root = new THREE.Group();
  root.name = `campus-facilities-${bundle.precinctId}`;
  root.userData.sourceType = AUTHORED_SOURCE;
  root.userData.estimated = true;

  const unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
  const unitCylGeo = typeof THREE.CylinderGeometry === 'function'
    ? new THREE.CylinderGeometry(1, 1, 1, 12)
    : unitBoxGeo;
  const geometries = unitCylGeo === unitBoxGeo ? [unitBoxGeo] : [unitBoxGeo, unitCylGeo];
  const materials = new Map();

  function getMaterial(key) {
    if (materials.has(key)) return materials.get(key);
    const spec = CAMPUS_MATERIAL_SPECS[key] ?? CAMPUS_MATERIAL_SPECS.graniteStone;
    const mat = new THREE.MeshStandardMaterial({
      color: spec.color,
      roughness: spec.roughness,
      metalness: spec.metalness ?? 0.05,
      transparent: Boolean(spec.transparent),
      opacity: spec.opacity ?? 1.0,
    });
    materials.set(key, mat);
    return mat;
  }

  // 将所有 box 构件按 materialKey 分桶，使用 InstancedMesh 批处理；cylinder 共用 unitCylGeo
  const boxBuckets = new Map();
  const cylinderEntries = [];
  let partCount = 0;

  const parentMatrix = new THREE.Matrix4();
  const localMatrix = new THREE.Matrix4();
  const worldMatrix = new THREE.Matrix4();
  const tmpPos = new THREE.Vector3();
  const tmpEuler = new THREE.Euler();
  const tmpQuat = new THREE.Quaternion();
  const tmpScale = new THREE.Vector3();

  for (const desc of bundle.descriptors) {
    const bp = desc.blueprint;
    if (!bp || !Array.isArray(bp.parts)) continue;
    const baseY = sampleHeight(desc.worldPosition.x, desc.worldPosition.z) + (desc.worldPosition.y ?? 0);
    tmpPos.set(desc.worldPosition.x, baseY, desc.worldPosition.z);
    tmpEuler.set(0, desc.yaw ?? 0, 0);
    tmpQuat.setFromEuler(tmpEuler);
    tmpScale.set(1, 1, 1);
    parentMatrix.compose(tmpPos, tmpQuat, tmpScale);

    for (const part of bp.parts) {
      partCount++;
      const [px, py, pz] = part.position;
      const [rx, ry, rz] = part.rotation ?? [0, 0, 0];
      tmpPos.set(px, py, pz);
      tmpEuler.set(rx, ry, rz);
      tmpQuat.setFromEuler(tmpEuler);

      if (part.shape === 'cylinder') {
        const [rTop, rBot, h] = part.size;
        const r = Math.max(rTop, rBot);
        tmpScale.set(r, h, r);
        localMatrix.compose(tmpPos, tmpQuat, tmpScale);
        worldMatrix.multiplyMatrices(parentMatrix, localMatrix);
        cylinderEntries.push({
          role: part.role,
          materialKey: part.materialKey,
          matrix: worldMatrix.clone(),
        });
      } else {
        const [sx, sy, sz] = part.size;
        tmpScale.set(sx, sy, sz);
        localMatrix.compose(tmpPos, tmpQuat, tmpScale);
        worldMatrix.multiplyMatrices(parentMatrix, localMatrix);
        let bucket = boxBuckets.get(part.materialKey);
        if (!bucket) {
          bucket = [];
          boxBuckets.set(part.materialKey, bucket);
        }
        bucket.push(worldMatrix.clone());
      }
    }
  }

  let instancedBatchCount = 0;
  let meshCount = 0;
  const canInstance = typeof THREE.InstancedMesh === 'function';

  for (const [materialKey, matrices] of boxBuckets.entries()) {
    const mat = getMaterial(materialKey);
    if (canInstance && matrices.length > 0) {
      const inst = new THREE.InstancedMesh(unitBoxGeo, mat, matrices.length);
      inst.name = `campus-boxes-${materialKey}`;
      for (let i = 0; i < matrices.length; i++) {
        inst.setMatrixAt(i, matrices[i]);
      }
      inst.instanceMatrix.needsUpdate = true;
      root.add(inst);
      instancedBatchCount++;
      meshCount++;
    } else {
      for (const m of matrices) {
        const mesh = new THREE.Mesh(unitBoxGeo, mat);
        mesh.applyMatrix4(m);
        root.add(mesh);
        meshCount++;
      }
    }
  }

  // 圆柱体也按 materialKey 分桶批处理
  const cylBuckets = new Map();
  for (const entry of cylinderEntries) {
    let bucket = cylBuckets.get(entry.materialKey);
    if (!bucket) {
      bucket = [];
      cylBuckets.set(entry.materialKey, bucket);
    }
    bucket.push(entry.matrix);
  }
  for (const [materialKey, matrices] of cylBuckets.entries()) {
    const mat = getMaterial(materialKey);
    if (canInstance && matrices.length > 0) {
      const inst = new THREE.InstancedMesh(unitCylGeo, mat, matrices.length);
      inst.name = `campus-cylinders-${materialKey}`;
      for (let i = 0; i < matrices.length; i++) {
        inst.setMatrixAt(i, matrices[i]);
      }
      inst.instanceMatrix.needsUpdate = true;
      root.add(inst);
      instancedBatchCount++;
      meshCount++;
    } else {
      for (const m of matrices) {
        const mesh = new THREE.Mesh(unitCylGeo, mat);
        mesh.applyMatrix4(m);
        root.add(mesh);
        meshCount++;
      }
    }
  }

  const stats = {
    partCount,
    instancedBatchCount,
    meshCount,
    materialCount: materials.size,
    geometryCount: geometries.length,
    pointLightCount: 0,
    disposed: false,
  };

  function dispose() {
    if (stats.disposed) return;
    stats.disposed = true;
    while (root.children.length > 0) {
      const child = root.children[root.children.length - 1];
      root.remove(child);
      if (typeof child.dispose === 'function') {
        child.dispose();
      }
    }
    for (const geo of geometries) {
      if (typeof geo.dispose === 'function') geo.dispose();
    }
    for (const mat of materials.values()) {
      if (typeof mat.dispose === 'function') mat.dispose();
    }
    materials.clear();
  }

  return {
    ok: true,
    code: 'ok',
    root,
    descriptors: bundle.descriptors,
    stats,
    dispose,
  };
}
