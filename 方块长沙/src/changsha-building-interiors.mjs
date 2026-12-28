/**
 * Changsha building interior typology engine (residential apartments, street-facing shops, office tower lobby).
 * All generated floorplans are architectural typology blueprints, not field-surveyed floor measurements.
 */

export const CHANGSHA_INTERIOR_PROVENANCE = 'changsha-typology-blueprint';

export const COMMERCIAL_PUBLIC_ENTRY_ARCHETYPE_ID = 'commercial-public-entry';
export const COMMERCIAL_PUBLIC_ENTRY_FIDELITY_NOTE = '合理简化：仅还原受建筑轮廓约束的首层公共入口与公共通行示意空间，不代表真实多楼层商场比例、具体楼层布局、品牌或商户分布（依据 OSM building/shop 标签与建筑外轮廓，非实测楼层测绘）。';

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (!Object.isFrozen(value)) {
    Object.freeze(value);
  }
  for (const key of Object.keys(value)) {
    deepFreeze(value[key]);
  }
  return value;
}

function roundM(value) {
  return Math.round(value * 1000) / 1000;
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function sanitizeText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function makeRoomSpec(spec) {
  return {
    id: spec.id,
    role: spec.role,
    nameZh: spec.nameZh,
    nameEn: spec.nameEn,
    box: [spec.u0, spec.v0, spec.u1, spec.v1],
    floorHeightOverrideM: spec.floorHeightOverrideM ?? null,
    floorFinish: spec.floorFinish,
    wallFinish: spec.wallFinish,
    windowEdges: spec.windowEdges ?? [],
    fixtureTemplates: spec.fixtureTemplates ?? [],
  };
}

const RAW_ARCHETYPES = {
  'changsha-old-walkup-2br': {
    id: 'changsha-old-walkup-2br',
    category: 'residential',
    nameZh: '长沙老小区步梯两室一厅',
    nameEn: 'Changsha Old Walk-Up 2BR Apartment',
    districtContextZh: '芙蓉/天心/开福老城六至七层步梯住宅典型南北户型',
    districtContextEn: 'Typical 1990s-2000s 6-7 story walk-up north-south apartment in old Changsha districts',
    provenance: CHANGSHA_INTERIOR_PROVENANCE,
    typicalFloors: { min: 1, max: 7, defaultFloor: 3 },
    recommendedFootprintM: {
      minWidth: 7.5,
      maxWidth: 16,
      defaultWidth: 10.4,
      minDepth: 6.5,
      maxDepth: 14,
      defaultDepth: 8.2,
    },
    ceilingHeightM: 2.75,
    entry: { roomId: 'entry-hall', edge: 'north', ratio: 0.5, widthM: 0.95, kind: 'security-door' },
    rooms: [
      makeRoomSpec({
        id: 'kitchen',
        role: 'kitchen',
        nameZh: '明厨',
        nameEn: 'Daylit Kitchen',
        u0: 0, v0: 0, u1: 0.3, v1: 0.36,
        floorFinish: 'anti-slip-terrazzo-tile',
        wallFinish: 'gloss-white-ceramic',
        windowEdges: [{ edge: 'north', kind: 'kitchen-vent-window', sillHeightM: 1.05, heightM: 1.15, widthRatio: 0.52 }],
        fixtureTemplates: [
          { kind: 'gas-stove-hood', nameZh: '双灶燃气灶与抽油烟机', nameEn: 'Twin Gas Stove & Range Hood', fx: 0.3, fz: 0.22, width: 0.85, depth: 0.58, height: 0.85, facing: 'south' },
          { kind: 'prep-sink-counter', nameZh: '不锈钢洗菜切配台', nameEn: 'Stainless Prep & Sink Counter', fx: 0.72, fz: 0.22, width: 0.9, depth: 0.58, height: 0.85, facing: 'south' },
          { kind: 'fridge-compact', nameZh: '双门家用冰箱', nameEn: 'Compact Two-Door Fridge', fx: 0.24, fz: 0.76, width: 0.62, depth: 0.62, height: 1.72, facing: 'east' },
        ],
      }),
      makeRoomSpec({
        id: 'entry-hall',
        role: 'entry',
        nameZh: '入户门厅',
        nameEn: 'Entry Hallway',
        u0: 0.3, v0: 0, u1: 0.62, v1: 0.24,
        floorFinish: 'polished-granite-tile',
        wallFinish: 'matte-offwhite-latex',
        fixtureTemplates: [
          { kind: 'shoe-cabinet', nameZh: '木质鞋柜与雨伞桶', nameEn: 'Wooden Shoe Cabinet & Umbrella Stand', fx: 0.22, fz: 0.52, width: 0.85, depth: 0.36, height: 1.05, facing: 'east' },
          { kind: 'coat-hooks-meter', nameZh: '挂衣钩与老式电表箱', nameEn: 'Coat Hooks & Utility Meter Box', fx: 0.8, fz: 0.52, width: 0.5, depth: 0.22, height: 1.6, facing: 'west' },
        ],
      }),
      makeRoomSpec({
        id: 'bathroom',
        role: 'bathroom',
        nameZh: '卫生间',
        nameEn: 'Bathroom',
        u0: 0.62, v0: 0, u1: 1, v1: 0.36,
        floorFinish: 'mosaic-anti-slip-tile',
        wallFinish: 'light-blue-ceramic',
        windowEdges: [{ edge: 'north', kind: 'frosted-bath-window', sillHeightM: 1.35, heightM: 0.85, widthRatio: 0.4 }],
        fixtureTemplates: [
          { kind: 'washbasin-mirror', nameZh: '陶瓷洗手台与镜柜', nameEn: 'Ceramic Washbasin & Mirror Cabinet', fx: 0.26, fz: 0.76, width: 0.75, depth: 0.48, height: 0.85, facing: 'north' },
          { kind: 'flush-toilet', nameZh: '坐便器', nameEn: 'Flush Toilet', fx: 0.76, fz: 0.72, width: 0.45, depth: 0.68, height: 0.78, facing: 'west' },
          { kind: 'shower-heater', nameZh: '电热水器淋浴区', nameEn: 'Electric Heater Shower Corner', fx: 0.74, fz: 0.25, width: 0.9, depth: 0.9, height: 2.1, facing: 'west' },
        ],
      }),
      makeRoomSpec({
        id: 'living-dining',
        role: 'living-dining',
        nameZh: '客餐厅',
        nameEn: 'Living & Dining Room',
        u0: 0.3, v0: 0.24, u1: 0.62, v1: 0.78,
        floorFinish: 'warm-ceramic-tile',
        wallFinish: 'matte-offwhite-latex',
        fixtureTemplates: [
          { kind: 'folding-dining-table', nameZh: '折叠圆餐桌与四凳', nameEn: 'Folding Dining Table & Stools', fx: 0.5, fz: 0.2, width: 1.15, depth: 0.9, height: 0.76, facing: 'south' },
          { kind: 'fabric-sofa', nameZh: '三人布艺沙发与茶几', nameEn: 'Three-Seat Fabric Sofa & Tea Table', fx: 0.26, fz: 0.64, width: 0.95, depth: 1.85, height: 0.82, facing: 'east' },
          { kind: 'tv-console', nameZh: '电视柜与立式风扇', nameEn: 'TV Console & Standing Fan', fx: 0.78, fz: 0.64, width: 0.48, depth: 1.55, height: 0.6, facing: 'west' },
        ],
      }),
      makeRoomSpec({
        id: 'secondary-bedroom',
        role: 'bedroom',
        nameZh: '次卧',
        nameEn: 'Secondary Bedroom',
        u0: 0, v0: 0.36, u1: 0.3, v1: 1,
        floorFinish: 'composite-oak-floor',
        wallFinish: 'warm-cream-latex',
        windowEdges: [{ edge: 'south', kind: 'casement-window', sillHeightM: 0.9, heightM: 1.45, widthRatio: 0.58 }],
        fixtureTemplates: [
          { kind: 'single-bed', nameZh: '1.2米实木床', nameEn: '1.2m Timber Bed', fx: 0.35, fz: 0.52, width: 1.25, depth: 2.0, height: 0.65, facing: 'east' },
          { kind: 'study-desk', nameZh: '靠窗书桌与台灯', nameEn: 'Window Study Desk', fx: 0.55, fz: 0.86, width: 1.1, depth: 0.55, height: 0.75, facing: 'south' },
          { kind: 'wardrobe', nameZh: '双门衣柜', nameEn: 'Two-Door Wardrobe', fx: 0.5, fz: 0.14, width: 1.2, depth: 0.56, height: 2.1, facing: 'south' },
        ],
      }),
      makeRoomSpec({
        id: 'master-bedroom',
        role: 'master-bedroom',
        nameZh: '主卧',
        nameEn: 'Master Bedroom',
        u0: 0.62, v0: 0.36, u1: 1, v1: 1,
        floorFinish: 'composite-oak-floor',
        wallFinish: 'warm-cream-latex',
        windowEdges: [{ edge: 'south', kind: 'casement-window', sillHeightM: 0.85, heightM: 1.5, widthRatio: 0.62 }],
        fixtureTemplates: [
          { kind: 'queen-bed', nameZh: '1.8米双人床与床头柜', nameEn: '1.8m Queen Bed & Nightstands', fx: 0.58, fz: 0.56, width: 1.9, depth: 2.05, height: 0.72, facing: 'west' },
          { kind: 'wardrobe-large', nameZh: '四门推拉衣柜', nameEn: 'Four-Door Sliding Wardrobe', fx: 0.52, fz: 0.13, width: 1.9, depth: 0.6, height: 2.2, facing: 'south' },
        ],
      }),
      makeRoomSpec({
        id: 'south-balcony',
        role: 'balcony',
        nameZh: '南向阳台',
        nameEn: 'South Balcony',
        u0: 0.3, v0: 0.78, u1: 0.62, v1: 1,
        floorFinish: 'textured-outdoor-tile',
        wallFinish: 'exterior-ceramic-tile',
        windowEdges: [{ edge: 'south', kind: 'balcony-sliding-glass', sillHeightM: 0.95, heightM: 1.55, widthRatio: 0.84 }],
        fixtureTemplates: [
          { kind: 'washing-machine', nameZh: '滚筒洗衣机与拖把池', nameEn: 'Washing Machine & Utility Sink', fx: 0.2, fz: 0.52, width: 0.65, depth: 0.62, height: 0.88, facing: 'east' },
          { kind: 'clothes-drying-rack', nameZh: '手摇晾衣架与绿植架', nameEn: 'Pulley Drying Rack & Plant Stand', fx: 0.72, fz: 0.52, width: 1.25, depth: 0.52, height: 2.2, facing: 'south' },
        ],
      }),
    ],
    connections: [
      { from: 'entry-hall', to: 'kitchen', widthM: 0.85, kind: 'sliding-door' },
      { from: 'entry-hall', to: 'bathroom', widthM: 0.8, kind: 'swing-door' },
      { from: 'entry-hall', to: 'living-dining', widthM: 1.4, kind: 'open-passage' },
      { from: 'living-dining', to: 'secondary-bedroom', widthM: 0.88, kind: 'swing-door' },
      { from: 'living-dining', to: 'master-bedroom', widthM: 0.88, kind: 'swing-door' },
      { from: 'living-dining', to: 'south-balcony', widthM: 1.65, kind: 'sliding-door' },
    ],
  },

  'changsha-modern-highrise-3br': {
    id: 'changsha-modern-highrise-3br',
    category: 'residential',
    nameZh: '湘江/五一次新高层三室两厅',
    nameEn: 'Xiangjiang / Wuyi Modern High-Rise 3BR Apartment',
    districtContextZh: '滨江新城/五一商圈/洋湖片区次新电梯高层南北通透改善户型',
    districtContextEn: 'Modern high-rise elevator 3BR cross-ventilated residence in Binjiang / Wuyi districts',
    provenance: CHANGSHA_INTERIOR_PROVENANCE,
    typicalFloors: { min: 2, max: 33, defaultFloor: 14 },
    recommendedFootprintM: {
      minWidth: 9.5,
      maxWidth: 20,
      defaultWidth: 13.2,
      minDepth: 8,
      maxDepth: 16,
      defaultDepth: 10.6,
    },
    ceilingHeightM: 2.95,
    entry: { roomId: 'foyer', edge: 'north', ratio: 0.5, widthM: 1.05, kind: 'smart-security-door' },
    rooms: [
      makeRoomSpec({
        id: 'u-kitchen',
        role: 'kitchen',
        nameZh: 'U型明厨',
        nameEn: 'U-Shaped Daylit Kitchen',
        u0: 0, v0: 0, u1: 0.28, v1: 0.34,
        floorFinish: 'matte-grey-porcelain',
        wallFinish: 'marble-vein-ceramic',
        windowEdges: [{ edge: 'north', kind: 'kitchen-vent-window', sillHeightM: 1.0, heightM: 1.25, widthRatio: 0.55 }],
        fixtureTemplates: [
          { kind: 'u-counter-stove', nameZh: 'U型石英石台面与集成灶', nameEn: 'U-Counter Quartz & Integrated Stove', fx: 0.5, fz: 0.24, width: 2.1, depth: 0.65, height: 0.86, facing: 'south' },
          { kind: 'double-fridge', nameZh: '嵌入式双开门冰箱', nameEn: 'Built-In Double-Door Fridge', fx: 0.2, fz: 0.74, width: 0.88, depth: 0.68, height: 1.9, facing: 'east' },
        ],
      }),
      makeRoomSpec({
        id: 'foyer',
        role: 'entry',
        nameZh: '独立玄关',
        nameEn: 'Dedicated Entry Foyer',
        u0: 0.28, v0: 0, u1: 0.64, v1: 0.2,
        floorFinish: 'light-grey-porcelain',
        wallFinish: 'wood-slat-and-latex',
        fixtureTemplates: [
          { kind: 'full-height-foyer-cabinet', nameZh: '通顶玄关柜与换鞋凳', nameEn: 'Full-Height Foyer Cabinet & Bench', fx: 0.22, fz: 0.52, width: 1.35, depth: 0.4, height: 2.4, facing: 'east' },
          { kind: 'smart-intercom-panel', nameZh: '可视对讲与全屋开关面板', nameEn: 'Video Intercom & Smart Panel', fx: 0.84, fz: 0.52, width: 0.4, depth: 0.15, height: 1.45, facing: 'west' },
        ],
      }),
      makeRoomSpec({
        id: 'study',
        role: 'study',
        nameZh: '书房',
        nameEn: 'Home Study',
        u0: 0.64, v0: 0, u1: 1, v1: 0.34,
        floorFinish: 'herringbone-oak-floor',
        wallFinish: 'warm-grey-latex',
        windowEdges: [
          { edge: 'north', kind: 'casement-window', sillHeightM: 0.85, heightM: 1.55, widthRatio: 0.58 },
          { edge: 'east', kind: 'casement-window', sillHeightM: 0.85, heightM: 1.55, widthRatio: 0.45 },
        ],
        fixtureTemplates: [
          { kind: 'dual-workstation', nameZh: '双人实木书桌与人体工学椅', nameEn: 'Dual Timber Desk & Ergonomic Chair', fx: 0.56, fz: 0.24, width: 1.8, depth: 0.72, height: 0.75, facing: 'north' },
          { kind: 'bookcase-daybed', nameZh: '满墙书柜与榻榻米软榻', nameEn: 'Wall Bookcase & Tatami Daybed', fx: 0.64, fz: 0.74, width: 1.65, depth: 0.95, height: 0.55, facing: 'north' },
        ],
      }),
      makeRoomSpec({
        id: 'secondary-bedroom',
        role: 'bedroom',
        nameZh: '次卧',
        nameEn: 'Secondary Bedroom',
        u0: 0, v0: 0.34, u1: 0.28, v1: 0.8,
        floorFinish: 'engineered-walnut-floor',
        wallFinish: 'warm-ivory-latex',
        windowEdges: [{ edge: 'west', kind: 'casement-window', sillHeightM: 0.8, heightM: 1.6, widthRatio: 0.55 }],
        fixtureTemplates: [
          { kind: 'bed-150', nameZh: '1.5米软包床与床头柜', nameEn: '1.5m Upholstered Bed & Nightstand', fx: 0.44, fz: 0.56, width: 1.6, depth: 2.05, height: 0.75, facing: 'east' },
          { kind: 'built-in-wardrobe', nameZh: '定制通顶衣柜', nameEn: 'Built-In Full-Height Wardrobe', fx: 0.5, fz: 0.14, width: 1.6, depth: 0.6, height: 2.4, facing: 'south' },
        ],
      }),
      makeRoomSpec({
        id: 'living-dining',
        role: 'living-dining',
        nameZh: '南北通透客餐厅',
        nameEn: 'Cross-Ventilated Living & Dining Hall',
        u0: 0.28, v0: 0.2, u1: 0.64, v1: 0.8,
        floorFinish: 'large-format-porcelain',
        wallFinish: 'warm-white-latex',
        fixtureTemplates: [
          { kind: 'slate-dining-set', nameZh: '岩板六人餐桌与餐边柜', nameEn: '6-Seat Slate Dining Table & Sideboard', fx: 0.5, fz: 0.22, width: 1.7, depth: 0.95, height: 0.76, facing: 'south' },
          { kind: 'l-sectional-sofa', nameZh: 'L型科技布沙发与岩板茶几', nameEn: 'L-Sectional Sofa & Coffee Table', fx: 0.28, fz: 0.66, width: 1.35, depth: 2.6, height: 0.84, facing: 'east' },
          { kind: 'floating-tv-wall', nameZh: '悬浮电视柜与落地绿植', nameEn: 'Floating TV Console & Indoor Plant', fx: 0.8, fz: 0.66, width: 0.52, depth: 2.2, height: 0.55, facing: 'west' },
        ],
      }),
      makeRoomSpec({
        id: 'public-bath',
        role: 'bathroom',
        nameZh: '干湿分离公卫',
        nameEn: 'Dry-Wet Separated Public Bath',
        u0: 0.64, v0: 0.34, u1: 0.82, v1: 0.6,
        floorFinish: 'matte-slate-tile',
        wallFinish: 'terrazzo-ceramic-tile',
        fixtureTemplates: [
          { kind: 'dry-vanity', nameZh: '干区悬空洗手台与除雾镜', nameEn: 'Dry-Zone Floating Vanity & Anti-Fog Mirror', fx: 0.34, fz: 0.24, width: 0.9, depth: 0.5, height: 0.86, facing: 'south' },
          { kind: 'glass-shower-toilet', nameZh: '玻璃淋浴隔断与智能马桶', nameEn: 'Glass Shower Partition & Smart Toilet', fx: 0.55, fz: 0.74, width: 1.0, depth: 0.95, height: 2.1, facing: 'north' },
        ],
      }),
      makeRoomSpec({
        id: 'master-bath',
        role: 'ensuite-bathroom',
        nameZh: '干湿分离主卫',
        nameEn: 'Master En-Suite Bathroom',
        u0: 0.82, v0: 0.34, u1: 1, v1: 0.6,
        floorFinish: 'warm-marble-tile',
        wallFinish: 'warm-marble-tile',
        windowEdges: [{ edge: 'east', kind: 'frosted-bath-window', sillHeightM: 1.3, heightM: 0.9, widthRatio: 0.42 }],
        fixtureTemplates: [
          { kind: 'double-vanity', nameZh: '主卫岩板洗手台', nameEn: 'Master Slate Vanity', fx: 0.52, fz: 0.24, width: 1.1, depth: 0.52, height: 0.86, facing: 'south' },
          { kind: 'rain-shower-enclosure', nameZh: '恒温花洒淋浴房与智能马桶', nameEn: 'Thermostatic Rain Shower & Smart Toilet', fx: 0.54, fz: 0.74, width: 1.05, depth: 0.95, height: 2.15, facing: 'north' },
        ],
      }),
      makeRoomSpec({
        id: 'master-bedroom',
        role: 'master-bedroom',
        nameZh: '主卧',
        nameEn: 'Master Bedroom',
        u0: 0.64, v0: 0.6, u1: 1, v1: 1,
        floorFinish: 'engineered-walnut-floor',
        wallFinish: 'warm-sand-latex',
        windowEdges: [
          { edge: 'south', kind: 'floor-to-ceiling-curtain', sillHeightM: 0.45, heightM: 2.1, widthRatio: 0.68 },
          { edge: 'east', kind: 'casement-window', sillHeightM: 0.85, heightM: 1.55, widthRatio: 0.42 },
        ],
        fixtureTemplates: [
          { kind: 'king-bed', nameZh: '1.8米大床与双床头柜', nameEn: '1.8m King Bed & Dual Nightstands', fx: 0.56, fz: 0.54, width: 2.0, depth: 2.1, height: 0.78, facing: 'south' },
          { kind: 'master-wardrobe', nameZh: '整墙玻璃门衣柜与梳妆台', nameEn: 'Wall Glass-Door Wardrobe & Vanity', fx: 0.34, fz: 0.16, width: 1.85, depth: 0.62, height: 2.45, facing: 'south' },
        ],
      }),
      makeRoomSpec({
        id: 'riverview-balcony',
        role: 'balcony',
        nameZh: 'L型观江阳台',
        nameEn: 'L-Corner Riverview Balcony',
        u0: 0, v0: 0.8, u1: 0.64, v1: 1,
        floorFinish: 'wood-grain-outdoor-tile',
        wallFinish: 'stone-texture-paint',
        windowEdges: [
          { edge: 'south', kind: 'floor-to-ceiling-curtain', sillHeightM: 0.15, heightM: 2.45, widthRatio: 0.88 },
          { edge: 'west', kind: 'floor-to-ceiling-curtain', sillHeightM: 0.15, heightM: 2.45, widthRatio: 0.72 },
        ],
        fixtureTemplates: [
          { kind: 'washer-dryer-tower', nameZh: '洗烘一体机柜与家政台', nameEn: 'Washer-Dryer Tower & Utility Cabinet', fx: 0.12, fz: 0.48, width: 1.2, depth: 0.66, height: 2.2, facing: 'south' },
          { kind: 'riverview-tea-chairs', nameZh: '观江休闲藤椅与边几', nameEn: 'Riverview Lounge Chairs & Side Table', fx: 0.68, fz: 0.54, width: 1.8, depth: 0.85, height: 0.82, facing: 'south' },
        ],
      }),
    ],
    connections: [
      { from: 'foyer', to: 'living-dining', widthM: 1.8, kind: 'open-passage' },
      { from: 'living-dining', to: 'u-kitchen', widthM: 1.2, kind: 'sliding-door' },
      { from: 'living-dining', to: 'secondary-bedroom', widthM: 0.9, kind: 'swing-door' },
      { from: 'living-dining', to: 'riverview-balcony', widthM: 2.4, kind: 'sliding-door' },
      { from: 'living-dining', to: 'study', widthM: 0.9, kind: 'swing-door' },
      { from: 'living-dining', to: 'public-bath', widthM: 0.88, kind: 'swing-door' },
      { from: 'living-dining', to: 'master-bedroom', widthM: 0.95, kind: 'swing-door' },
      { from: 'master-bedroom', to: 'master-bath', widthM: 0.85, kind: 'sliding-door' },
    ],
  },

  'changsha-riverview-flat': {
    id: 'changsha-riverview-flat',
    category: 'residential',
    nameZh: '湘江中路江景大平层',
    nameEn: 'Xiangjiang Middle Rd Panoramic Riverview Flat',
    districtContextZh: '湘江中路一线江景大平层，宽景横厅直面橘子洲与岳麓山天际线',
    districtContextEn: 'First-row Xiangjiang riverfront luxury flat with wide horizontal living hall',
    provenance: CHANGSHA_INTERIOR_PROVENANCE,
    typicalFloors: { min: 6, max: 45, defaultFloor: 26 },
    recommendedFootprintM: {
      minWidth: 12,
      maxWidth: 26,
      defaultWidth: 16.5,
      minDepth: 9,
      maxDepth: 18,
      defaultDepth: 12.2,
    },
    ceilingHeightM: 3.2,
    entry: { roomId: 'foyer', edge: 'north', ratio: 0.5, widthM: 1.25, kind: 'double-security-door' },
    rooms: [
      makeRoomSpec({
        id: 'chinese-kitchen',
        role: 'kitchen',
        nameZh: '中厨（湘菜猛火明厨）',
        nameEn: 'Closed Chinese Wok Kitchen',
        u0: 0, v0: 0, u1: 0.24, v1: 0.34,
        floorFinish: 'dark-slate-porcelain',
        wallFinish: 'sintered-stone-slab',
        windowEdges: [{ edge: 'north', kind: 'kitchen-vent-window', sillHeightM: 1.0, heightM: 1.3, widthRatio: 0.55 }],
        fixtureTemplates: [
          { kind: 'high-flame-wok-range', nameZh: '大吸力油烟机与猛火双灶', nameEn: 'High-CFM Hood & Wok Range', fx: 0.5, fz: 0.22, width: 1.8, depth: 0.68, height: 0.88, facing: 'south' },
          { kind: 'prep-island-sink', nameZh: '双槽备菜水池与蒸烤箱', nameEn: 'Double Prep Sink & Steam Oven', fx: 0.5, fz: 0.78, width: 1.6, depth: 0.65, height: 0.88, facing: 'north' },
        ],
      }),
      makeRoomSpec({
        id: 'western-kitchen',
        role: 'western-kitchen',
        nameZh: '西厨岛台区',
        nameEn: 'Western Kitchen & Marble Island',
        u0: 0.24, v0: 0, u1: 0.48, v1: 0.34,
        floorFinish: 'veined-marble-slab',
        wallFinish: 'walnut-veneer-panel',
        fixtureTemplates: [
          { kind: 'marble-island', nameZh: '大理石西厨中岛与高脚椅', nameEn: 'Marble Island & Bar Stools', fx: 0.5, fz: 0.56, width: 2.3, depth: 1.05, height: 0.92, facing: 'south' },
          { kind: 'wine-coffee-wall', nameZh: '恒温酒柜与嵌入式咖啡机墙', nameEn: 'Wine Chiller & Espresso Wall', fx: 0.5, fz: 0.16, width: 2.4, depth: 0.62, height: 2.4, facing: 'south' },
        ],
      }),
      makeRoomSpec({
        id: 'foyer',
        role: 'entry',
        nameZh: '入户玄关',
        nameEn: 'Private Entry Foyer',
        u0: 0.48, v0: 0, u1: 0.7, v1: 0.34,
        floorFinish: 'veined-marble-slab',
        wallFinish: 'walnut-veneer-panel',
        fixtureTemplates: [
          { kind: 'stone-entry-console', nameZh: '奢石端景台与衣帽鞋柜', nameEn: 'Stone Entry Console & Coat Closet', fx: 0.24, fz: 0.52, width: 1.2, depth: 0.52, height: 2.4, facing: 'east' },
          { kind: 'bench-display', nameZh: '真皮换鞋凳与香薰台', nameEn: 'Leather Bench & Diffuser Console', fx: 0.78, fz: 0.52, width: 1.1, depth: 0.48, height: 0.85, facing: 'west' },
        ],
      }),
      makeRoomSpec({
        id: 'wide-living-dining',
        role: 'living-dining',
        nameZh: '横厅客餐厅',
        nameEn: 'Wide Horizontal Living & Dining Hall',
        u0: 0, v0: 0.34, u1: 0.7, v1: 0.78,
        floorFinish: 'veined-marble-slab',
        wallFinish: 'travertine-and-walnut',
        windowEdges: [{ edge: 'west', kind: 'floor-to-ceiling-curtain', sillHeightM: 0.15, heightM: 2.75, widthRatio: 0.68 }],
        fixtureTemplates: [
          { kind: 'eight-seat-dining', nameZh: '八人奢石大餐桌', nameEn: '8-Seat Stone Dining Table', fx: 0.26, fz: 0.42, width: 2.6, depth: 1.15, height: 0.76, facing: 'south' },
          { kind: 'panoramic-sofa-set', nameZh: '围合式真皮大沙发与茶几', nameEn: 'Wrap-Around Leather Sofa Set', fx: 0.7, fz: 0.52, width: 3.6, depth: 2.2, height: 0.82, facing: 'south' },
          { kind: 'tea-ceremony-table', nameZh: '黑茶功夫茶台', nameEn: 'Hunan Dark-Tea Ceremony Table', fx: 0.24, fz: 0.82, width: 1.6, depth: 0.85, height: 0.72, facing: 'north' },
        ],
      }),
      makeRoomSpec({
        id: 'panoramic-balcony',
        role: 'balcony',
        nameZh: '全景江景阳台',
        nameEn: 'Panoramic Riverfront Balcony',
        u0: 0, v0: 0.78, u1: 0.7, v1: 1,
        floorFinish: 'teak-deck-tile',
        wallFinish: 'architectural-stone',
        windowEdges: [
          { edge: 'south', kind: 'floor-to-ceiling-curtain', sillHeightM: 0.1, heightM: 2.8, widthRatio: 0.92 },
          { edge: 'west', kind: 'floor-to-ceiling-curtain', sillHeightM: 0.1, heightM: 2.8, widthRatio: 0.75 },
        ],
        fixtureTemplates: [
          { kind: 'riverfront-lounge', nameZh: '江景躺椅与户外咖啡桌', nameEn: 'Riverfront Loungers & Cafe Table', fx: 0.32, fz: 0.52, width: 2.4, depth: 1.1, height: 0.78, facing: 'south' },
          { kind: 'landscape-planter-bar', nameZh: '观景吧台与四季绿植槽', nameEn: 'Viewing Counter & Planter Box', fx: 0.74, fz: 0.52, width: 2.4, depth: 0.72, height: 1.05, facing: 'south' },
        ],
      }),
      makeRoomSpec({
        id: 'secondary-bedroom',
        role: 'bedroom',
        nameZh: '次卧',
        nameEn: 'Guest / Secondary Suite',
        u0: 0.7, v0: 0, u1: 1, v1: 0.48,
        floorFinish: 'wide-plank-walnut',
        wallFinish: 'silk-textured-paint',
        windowEdges: [
          { edge: 'north', kind: 'casement-window', sillHeightM: 0.75, heightM: 1.8, widthRatio: 0.6 },
          { edge: 'east', kind: 'casement-window', sillHeightM: 0.75, heightM: 1.8, widthRatio: 0.52 },
        ],
        fixtureTemplates: [
          { kind: 'queen-bed-suite', nameZh: '1.8米大床与软包靠背', nameEn: '1.8m Upholstered Queen Bed', fx: 0.56, fz: 0.46, width: 2.0, depth: 2.15, height: 0.85, facing: 'west' },
          { kind: 'glass-wardrobe', nameZh: '茶色玻璃衣柜与书桌', nameEn: 'Tinted-Glass Wardrobe & Desk', fx: 0.52, fz: 0.84, width: 2.2, depth: 0.62, height: 2.5, facing: 'north' },
        ],
      }),
      makeRoomSpec({
        id: 'master-suite',
        role: 'master-bedroom',
        nameZh: '主卧套房',
        nameEn: 'Riverview Master Suite',
        u0: 0.7, v0: 0.48, u1: 1, v1: 1,
        floorFinish: 'wide-plank-walnut',
        wallFinish: 'walnut-and-linen',
        windowEdges: [
          { edge: 'south', kind: 'floor-to-ceiling-curtain', sillHeightM: 0.2, heightM: 2.65, widthRatio: 0.8 },
          { edge: 'east', kind: 'floor-to-ceiling-curtain', sillHeightM: 0.2, heightM: 2.65, widthRatio: 0.55 },
        ],
        fixtureTemplates: [
          { kind: 'king-bed-master', nameZh: '2.0米江景主卧大床', nameEn: '2.0m Riverview King Bed', fx: 0.56, fz: 0.64, width: 2.2, depth: 2.2, height: 0.86, facing: 'south' },
          { kind: 'walk-in-closet-zone', nameZh: '步入式衣帽间岛台', nameEn: 'Walk-In Closet & Accessory Island', fx: 0.34, fz: 0.2, width: 2.0, depth: 0.9, height: 2.5, facing: 'south' },
          { kind: 'soaking-tub-corner', nameZh: '套房观景独立浴缸与双台盆', nameEn: 'Suite Freestanding Tub & Dual Vanity', fx: 0.78, fz: 0.22, width: 1.5, depth: 0.9, height: 0.68, facing: 'west' },
        ],
      }),
    ],
    connections: [
      { from: 'foyer', to: 'wide-living-dining', widthM: 2.1, kind: 'open-passage' },
      { from: 'wide-living-dining', to: 'western-kitchen', widthM: 2.4, kind: 'open-passage' },
      { from: 'western-kitchen', to: 'chinese-kitchen', widthM: 1.4, kind: 'sliding-door' },
      { from: 'wide-living-dining', to: 'panoramic-balcony', widthM: 3.6, kind: 'sliding-door' },
      { from: 'wide-living-dining', to: 'secondary-bedroom', widthM: 0.95, kind: 'swing-door' },
      { from: 'wide-living-dining', to: 'master-suite', widthM: 1.05, kind: 'swing-door' },
    ],
  },

  'shop-milktea-bar': {
    id: 'shop-milktea-bar',
    category: 'retail-shop',
    nameZh: '长沙茶饮店',
    nameEn: 'Changsha Specialty Milk Tea Bar',
    districtContextZh: '五一商圈/黄兴路/太平街临街现制茶饮门店，明厨萃茶与现打奶油吧台',
    districtContextEn: 'Street-facing Changsha fresh-brewed milk tea & whipped-cream bar',
    provenance: CHANGSHA_INTERIOR_PROVENANCE,
    typicalFloors: { min: 1, max: 2, defaultFloor: 1 },
    recommendedFootprintM: {
      minWidth: 5.5,
      maxWidth: 14,
      defaultWidth: 8.6,
      minDepth: 5.5,
      maxDepth: 12,
      defaultDepth: 7.2,
    },
    ceilingHeightM: 3.4,
    entry: { roomId: 'glass-vestibule', edge: 'south', ratio: 0.5, widthM: 1.4, kind: 'glass-entry' },
    rooms: [
      makeRoomSpec({
        id: 'tea-cream-bar',
        role: 'production-bar',
        nameZh: '萃茶与现打奶油操作吧台',
        nameEn: 'Tea Extraction & Fresh Cream Bar',
        u0: 0, v0: 0, u1: 0.62, v1: 0.42,
        floorFinish: 'anti-slip-commercial-tile',
        wallFinish: 'warm-cream-brick-tile',
        fixtureTemplates: [
          { kind: 'tea-extractor', nameZh: '高压萃茶机与恒温茶桶', nameEn: 'Pressure Tea Extractor & Urns', fx: 0.28, fz: 0.24, width: 1.5, depth: 0.65, height: 1.05, facing: 'south' },
          { kind: 'cream-whipper-bar', nameZh: '现打淡奶油台与碧根果碎冷槽', nameEn: 'Fresh Cream Whipper & Pecan Topping Rail', fx: 0.72, fz: 0.68, width: 1.8, depth: 0.72, height: 0.95, facing: 'south' },
          { kind: 'ice-maker-sink', nameZh: '商用制冰机与雪克操作槽', nameEn: 'Commercial Ice Maker & Shaker Sink', fx: 0.74, fz: 0.24, width: 1.2, depth: 0.65, height: 0.95, facing: 'south' },
        ],
      }),
      makeRoomSpec({
        id: 'order-counter',
        role: 'checkout',
        nameZh: '点单收银台',
        nameEn: 'Order & POS Counter',
        u0: 0.62, v0: 0, u1: 1, v1: 0.42,
        floorFinish: 'anti-slip-commercial-tile',
        wallFinish: 'wood-panel-menu-wall',
        fixtureTemplates: [
          { kind: 'pos-menu-counter', nameZh: '双屏收银机与手写饮品牌', nameEn: 'Dual-Screen POS & Drink Board', fx: 0.5, fz: 0.7, width: 1.7, depth: 0.7, height: 1.05, facing: 'south' },
          { kind: 'tea-merch-shelf', nameZh: '原叶茶叶罐与杯装零食展示架', nameEn: 'Loose-Leaf Tea & Snack Display Shelf', fx: 0.5, fz: 0.2, width: 1.8, depth: 0.42, height: 2.0, facing: 'south' },
        ],
      }),
      makeRoomSpec({
        id: 'pickup-waiting',
        role: 'waiting-zone',
        nameZh: '取茶叫号等候区',
        nameEn: 'Pickup Call-Number & Waiting Zone',
        u0: 0, v0: 0.42, u1: 1, v1: 0.76,
        floorFinish: 'terrazzo-commercial-slab',
        wallFinish: 'warm-plaster-finish',
        fixtureTemplates: [
          { kind: 'pickup-call-screen', nameZh: '取茶叫号屏与自助吸管纸巾台', nameEn: 'Pickup Number Screen & Straw Caddy', fx: 0.26, fz: 0.24, width: 1.1, depth: 0.48, height: 1.6, facing: 'south' },
          { kind: 'waiting-bench', nameZh: '原木等候长凳与取餐隔带', nameEn: 'Timber Waiting Bench & Queue Divider', fx: 0.74, fz: 0.56, width: 1.8, depth: 0.52, height: 0.48, facing: 'north' },
        ],
      }),
      makeRoomSpec({
        id: 'window-high-seats',
        role: 'seating',
        nameZh: '临窗高脚座',
        nameEn: 'Window High-Stool Bar',
        u0: 0, v0: 0.76, u1: 0.62, v1: 1,
        floorFinish: 'terrazzo-commercial-slab',
        wallFinish: 'timber-mullion-glazing',
        windowEdges: [{ edge: 'south', kind: 'shopfront-glass', sillHeightM: 0.15, heightM: 2.65, widthRatio: 0.88 }],
        fixtureTemplates: [
          { kind: 'window-bar-ledge', nameZh: '临街木质高脚吧台与四把高凳', nameEn: 'Street-Facing Bar Ledge & 4 High Stools', fx: 0.5, fz: 0.66, width: 3.4, depth: 0.58, height: 1.05, facing: 'south' },
        ],
      }),
      makeRoomSpec({
        id: 'glass-vestibule',
        role: 'entry',
        nameZh: '玻璃门廊',
        nameEn: 'Glass Storefront Vestibule',
        u0: 0.62, v0: 0.76, u1: 1, v1: 1,
        floorFinish: 'recessed-entry-mat',
        wallFinish: 'full-height-glass',
        windowEdges: [{ edge: 'south', kind: 'shopfront-glass', sillHeightM: 0.0, heightM: 2.8, widthRatio: 0.85 }],
        fixtureTemplates: [
          { kind: 'air-curtain-umbrella', nameZh: '风幕机与不锈钢雨伞架', nameEn: 'Air Curtain & Umbrella Stand', fx: 0.82, fz: 0.48, width: 0.52, depth: 0.36, height: 0.75, facing: 'west' },
        ],
      }),
    ],
    connections: [
      { from: 'glass-vestibule', to: 'pickup-waiting', widthM: 1.6, kind: 'open-passage' },
      { from: 'pickup-waiting', to: 'window-high-seats', widthM: 2.2, kind: 'open-passage' },
      { from: 'pickup-waiting', to: 'order-counter', widthM: 1.8, kind: 'open-passage' },
      { from: 'pickup-waiting', to: 'tea-cream-bar', widthM: 2.0, kind: 'service-pass' },
      { from: 'order-counter', to: 'tea-cream-bar', widthM: 0.95, kind: 'open-passage' },
    ],
  },

  'shop-noodle-house': {
    id: 'shop-noodle-house',
    category: 'retail-shop',
    nameZh: '长沙米粉馆',
    nameEn: 'Changsha Rice Noodle House',
    districtContextZh: '南门口/坡子街/社区沿街地道长沙扁粉馆，明档下粉、现炒盖码与免费小菜台',
    districtContextEn: 'Neighborhood Changsha flat rice-noodle house with open boiler, stir-fry topping pass & free pickles bar',
    provenance: CHANGSHA_INTERIOR_PROVENANCE,
    typicalFloors: { min: 1, max: 2, defaultFloor: 1 },
    recommendedFootprintM: {
      minWidth: 6.5,
      maxWidth: 16,
      defaultWidth: 10.2,
      minDepth: 6,
      maxDepth: 14,
      defaultDepth: 8.4,
    },
    ceilingHeightM: 3.5,
    entry: { roomId: 'dining-hall', edge: 'south', ratio: 0.5, widthM: 1.5, kind: 'glass-entry' },
    rooms: [
      makeRoomSpec({
        id: 'prep-kitchen',
        role: 'kitchen',
        nameZh: '后厨备料间',
        nameEn: 'Back Prep Kitchen',
        u0: 0, v0: 0, u1: 0.64, v1: 0.34,
        floorFinish: 'drain-channel-quarry-tile',
        wallFinish: 'stainless-and-white-tile',
        windowEdges: [{ edge: 'north', kind: 'kitchen-vent-window', sillHeightM: 1.2, heightM: 1.0, widthRatio: 0.45 }],
        fixtureTemplates: [
          { kind: 'broth-stockpot', nameZh: '筒子骨高汤大锅与冷鲜柜', nameEn: 'Pork-Bone Broth Cauldron & Chiller', fx: 0.24, fz: 0.32, width: 1.4, depth: 0.85, height: 0.92, facing: 'south' },
          { kind: 'noodle-crates-prep', nameZh: '鲜扁粉框与切配洗碗池', nameEn: 'Fresh Flat-Noodle Crates & Wash Sink', fx: 0.72, fz: 0.46, width: 1.8, depth: 0.75, height: 0.88, facing: 'south' },
        ],
      }),
      makeRoomSpec({
        id: 'gaifan-pass',
        role: 'cooking-pass',
        nameZh: '现炒盖码出餐口',
        nameEn: 'Stir-Fry Topping Wok Pass',
        u0: 0.64, v0: 0, u1: 1, v1: 0.34,
        floorFinish: 'drain-channel-quarry-tile',
        wallFinish: 'stainless-steel-cladding',
        fixtureTemplates: [
          { kind: 'double-wok-range', nameZh: '猛火双炒灶（辣椒炒肉/酸辣鸡杂码子）', nameEn: 'Twin High-Flame Topping Wok Range', fx: 0.5, fz: 0.28, width: 1.8, depth: 0.78, height: 0.9, facing: 'south' },
          { kind: 'stainless-pass-shelf', nameZh: '不锈钢出餐传菜台与小票夹', nameEn: 'Stainless Pass Counter & Ticket Rail', fx: 0.5, fz: 0.82, width: 1.9, depth: 0.48, height: 1.02, facing: 'south' },
        ],
      }),
      makeRoomSpec({
        id: 'noodle-boiler',
        role: 'open-kitchen',
        nameZh: '明档煮粉台',
        nameEn: 'Open Noodle Boiling Station',
        u0: 0, v0: 0.34, u1: 0.56, v1: 0.56,
        floorFinish: 'anti-slip-quarry-tile',
        wallFinish: 'sneeze-guard-glass-and-tile',
        fixtureTemplates: [
          { kind: 'noodle-cauldron', nameZh: '六孔下粉炉与竹漏勺架', nameEn: '6-Well Noodle Boiler & Bamboo Strainers', fx: 0.36, fz: 0.5, width: 1.85, depth: 0.78, height: 0.95, facing: 'south' },
          { kind: 'broth-ladle-counter', nameZh: '原汤浇头台与取粉窗', nameEn: 'Broth Ladle & Bowl Pickup Window', fx: 0.78, fz: 0.5, width: 1.4, depth: 0.68, height: 0.98, facing: 'south' },
        ],
      }),
      makeRoomSpec({
        id: 'pickles-bar',
        role: 'self-serve',
        nameZh: '免费自助小菜台',
        nameEn: 'Free Self-Serve Pickles & Chili Bar',
        u0: 0.56, v0: 0.34, u1: 1, v1: 0.56,
        floorFinish: 'terrazzo-tile',
        wallFinish: 'warm-ceramic-tile',
        fixtureTemplates: [
          { kind: 'pickles-vessels', nameZh: '酸豆角/剁辣椒/萝卜干/榨菜自助台', nameEn: 'Pickled Long Beans, Chopped Chili & Radish Bar', fx: 0.42, fz: 0.5, width: 1.8, depth: 0.65, height: 0.92, facing: 'south' },
          { kind: 'chopstick-sterilizer', nameZh: '高温筷勺消毒柜与纸巾盒', nameEn: 'Chopstick Sterilizer & Napkin Dispenser', fx: 0.82, fz: 0.5, width: 0.68, depth: 0.52, height: 1.35, facing: 'south' },
        ],
      }),
      makeRoomSpec({
        id: 'dining-hall',
        role: 'dining',
        nameZh: '四人木方桌堂食区',
        nameEn: 'Four-Seat Wooden Table Dining Hall',
        u0: 0, v0: 0.56, u1: 1, v1: 1,
        floorFinish: 'terrazzo-tile',
        wallFinish: 'painted-plaster-with-menu-board',
        windowEdges: [{ edge: 'south', kind: 'shopfront-glass', sillHeightM: 0.2, heightM: 2.6, widthRatio: 0.82 }],
        fixtureTemplates: [
          { kind: 'wood-square-table-1', nameZh: '四人实木方桌与长条凳（西）', nameEn: '4-Seat Wooden Square Table (West)', fx: 0.22, fz: 0.46, width: 1.35, depth: 1.25, height: 0.76, facing: 'north' },
          { kind: 'wood-square-table-2', nameZh: '四人实木方桌与长条凳（中）', nameEn: '4-Seat Wooden Square Table (Center)', fx: 0.5, fz: 0.46, width: 1.35, depth: 1.25, height: 0.76, facing: 'north' },
          { kind: 'wood-square-table-3', nameZh: '四人实木方桌与长条凳（东）', nameEn: '4-Seat Wooden Square Table (East)', fx: 0.78, fz: 0.46, width: 1.35, depth: 1.25, height: 0.76, facing: 'north' },
          { kind: 'wall-menu-board', nameZh: '木牌价目表（肉丝/牛肉/酸辣鸡杂粉）', nameEn: 'Hanging Wooden Menu Board', fx: 0.12, fz: 0.86, width: 1.4, depth: 0.16, height: 1.8, facing: 'east' },
        ],
      }),
    ],
    connections: [
      { from: 'dining-hall', to: 'noodle-boiler', widthM: 2.2, kind: 'service-pass' },
      { from: 'dining-hall', to: 'pickles-bar', widthM: 2.4, kind: 'open-passage' },
      { from: 'noodle-boiler', to: 'prep-kitchen', widthM: 0.95, kind: 'swing-door' },
      { from: 'pickles-bar', to: 'gaifan-pass', widthM: 1.4, kind: 'service-pass' },
      { from: 'prep-kitchen', to: 'gaifan-pass', widthM: 1.1, kind: 'open-passage' },
    ],
  },

  'shop-convenience-mart': {
    id: 'shop-convenience-mart',
    category: 'retail-shop',
    nameZh: '长沙街头便利店（芙蓉兴盛风格）',
    nameEn: 'Changsha Street Convenience Mart',
    districtContextZh: '社区路口24小时街头便利店，三排货架、热食关东煮烤肠台与整墙冷饮冰柜',
    districtContextEn: 'Neighborhood 24h convenience mart with 3 gondola aisles, oden/sausage warmer & beverage cooler wall',
    provenance: CHANGSHA_INTERIOR_PROVENANCE,
    typicalFloors: { min: 1, max: 1, defaultFloor: 1 },
    recommendedFootprintM: {
      minWidth: 6.5,
      maxWidth: 16,
      defaultWidth: 9.6,
      minDepth: 6,
      maxDepth: 14,
      defaultDepth: 8.0,
    },
    ceilingHeightM: 3.3,
    entry: { roomId: 'checkout-counter', edge: 'south', ratio: 0.72, widthM: 1.4, kind: 'glass-entry' },
    rooms: [
      makeRoomSpec({
        id: 'back-storage',
        role: 'storage',
        nameZh: '小仓库',
        nameEn: 'Back Stockroom',
        u0: 0, v0: 0, u1: 0.62, v1: 0.24,
        floorFinish: 'sealed-concrete',
        wallFinish: 'white-masonry',
        fixtureTemplates: [
          { kind: 'stock-racks', nameZh: '整箱矿泉水与方便面货架', nameEn: 'Beverage Case & Carton Stock Racks', fx: 0.34, fz: 0.44, width: 2.2, depth: 0.65, height: 2.0, facing: 'south' },
          { kind: 'parcel-totes', nameZh: '社区团购提货筐与冷链周转箱', nameEn: 'Community Pickup Totes & Cold Crates', fx: 0.78, fz: 0.5, width: 1.1, depth: 0.65, height: 1.1, facing: 'south' },
        ],
      }),
      makeRoomSpec({
        id: 'shelf-aisles',
        role: 'retail-aisles',
        nameZh: '三排商品货架过道',
        nameEn: 'Three-Row Gondola Shelf Aisles',
        u0: 0, v0: 0.24, u1: 0.62, v1: 0.72,
        floorFinish: 'bright-commercial-tile',
        wallFinish: 'white-panel-wall',
        fixtureTemplates: [
          { kind: 'gondola-row-1', nameZh: '一号货架（辣条/槟榔/膨化零食）', nameEn: 'Gondola Row 1 (Snacks & Spicy Strips)', fx: 0.22, fz: 0.5, width: 0.75, depth: 2.6, height: 1.65, facing: 'east' },
          { kind: 'gondola-row-2', nameZh: '二号货架（泡面/面包/乳品）', nameEn: 'Gondola Row 2 (Instant Noodles & Bakery)', fx: 0.5, fz: 0.5, width: 0.75, depth: 2.6, height: 1.65, facing: 'east' },
          { kind: 'gondola-row-3', nameZh: '三号货架（日用百货/纸品/雨具）', nameEn: 'Gondola Row 3 (Daily Goods & Umbrellas)', fx: 0.78, fz: 0.5, width: 0.75, depth: 2.6, height: 1.65, facing: 'west' },
        ],
      }),
      makeRoomSpec({
        id: 'cooler-wall',
        role: 'refrigeration',
        nameZh: '沿墙冷饮冰柜',
        nameEn: 'Wall Beverage Coolers & Ice Cream Chest',
        u0: 0.62, v0: 0, u1: 1, v1: 0.72,
        floorFinish: 'bright-commercial-tile',
        wallFinish: 'white-panel-wall',
        fixtureTemplates: [
          { kind: 'glass-door-coolers', nameZh: '五门玻璃冷饮冰柜（冰红茶/豆奶/啤酒）', nameEn: '5-Door Glass Beverage Coolers', fx: 0.76, fz: 0.44, width: 0.85, depth: 3.8, height: 2.05, facing: 'west' },
          { kind: 'ice-cream-chest', nameZh: '卧式雪糕冷柜', nameEn: 'Horizontal Ice-Cream Freezer', fx: 0.28, fz: 0.74, width: 1.15, depth: 0.78, height: 0.9, facing: 'west' },
        ],
      }),
      makeRoomSpec({
        id: 'checkout-counter',
        role: 'checkout',
        nameZh: '收银台',
        nameEn: 'Checkout & Entry Counter',
        u0: 0, v0: 0.72, u1: 0.56, v1: 1,
        floorFinish: 'bright-commercial-tile',
        wallFinish: 'storefront-glass-and-panel',
        windowEdges: [{ edge: 'south', kind: 'shopfront-glass', sillHeightM: 0.15, heightM: 2.55, widthRatio: 0.82 }],
        fixtureTemplates: [
          { kind: 'mart-pos-desk', nameZh: '扫码收银台与烟酒背柜', nameEn: 'Barcode POS Desk & Back Cabinet', fx: 0.3, fz: 0.48, width: 1.9, depth: 0.72, height: 1.0, facing: 'east' },
          { kind: 'powerbank-station', nameZh: '共享充电宝租借机', nameEn: 'Shared Power-Bank Kiosk', fx: 0.14, fz: 0.82, width: 0.48, depth: 0.36, height: 1.35, facing: 'east' },
        ],
      }),
      makeRoomSpec({
        id: 'hot-food-bar',
        role: 'hot-food',
        nameZh: '热食关东煮/烤肠台',
        nameEn: 'Hot Oden & Grilled Sausage Counter',
        u0: 0.56, v0: 0.72, u1: 1, v1: 1,
        floorFinish: 'bright-commercial-tile',
        wallFinish: 'storefront-glass-and-tile',
        windowEdges: [{ edge: 'south', kind: 'shopfront-glass', sillHeightM: 0.25, heightM: 2.45, widthRatio: 0.8 }],
        fixtureTemplates: [
          { kind: 'oden-sausage-bar', nameZh: '关东煮锅、火山石烤肠机与包子蒸箱', nameEn: 'Oden Pot, Sausage Grill & Bun Steamer', fx: 0.48, fz: 0.42, width: 2.1, depth: 0.68, height: 1.02, facing: 'north' },
          { kind: 'microwave-water-ledge', nameZh: '微波炉加热与立食窗台', nameEn: 'Microwave & Standing Window Ledge', fx: 0.5, fz: 0.84, width: 2.0, depth: 0.45, height: 1.05, facing: 'south' },
        ],
      }),
    ],
    connections: [
      { from: 'checkout-counter', to: 'hot-food-bar', widthM: 1.4, kind: 'open-passage' },
      { from: 'checkout-counter', to: 'shelf-aisles', widthM: 2.2, kind: 'open-passage' },
      { from: 'hot-food-bar', to: 'cooler-wall', widthM: 1.8, kind: 'open-passage' },
      { from: 'shelf-aisles', to: 'cooler-wall', widthM: 2.4, kind: 'open-passage' },
      { from: 'shelf-aisles', to: 'back-storage', widthM: 0.95, kind: 'swing-door' },
    ],
  },

  'shop-street-barber': {
    id: 'shop-street-barber',
    category: 'retail-shop',
    nameZh: '社区理发/造型店',
    nameEn: 'Neighborhood Barber & Styling Shop',
    districtContextZh: '长沙老街与住宅底商社区理发造型店，剪发镜台、温水洗头床与毛巾消毒柜',
    districtContextEn: 'Neighborhood street-front barber shop with mirror stations, warm shampoo beds & towel sterilizer',
    provenance: CHANGSHA_INTERIOR_PROVENANCE,
    typicalFloors: { min: 1, max: 2, defaultFloor: 1 },
    recommendedFootprintM: {
      minWidth: 5.5,
      maxWidth: 13,
      defaultWidth: 8.0,
      minDepth: 5.5,
      maxDepth: 12,
      defaultDepth: 7.0,
    },
    ceilingHeightM: 3.3,
    entry: { roomId: 'waiting-lounge', edge: 'south', ratio: 0.5, widthM: 1.25, kind: 'glass-entry' },
    rooms: [
      makeRoomSpec({
        id: 'wash-bed-zone',
        role: 'wash-zone',
        nameZh: '热毛巾温水洗头床区',
        nameEn: 'Warm-Water Shampoo Bed Zone',
        u0: 0, v0: 0, u1: 0.68, v1: 0.34,
        floorFinish: 'anti-slip-dark-tile',
        wallFinish: 'moisture-proof-slate-tile',
        fixtureTemplates: [
          { kind: 'shampoo-bed-1', nameZh: '陶瓷恒温洗头床（1号位）', nameEn: 'Ceramic Warm Shampoo Bed #1', fx: 0.3, fz: 0.5, width: 0.72, depth: 1.45, height: 0.82, facing: 'south' },
          { kind: 'shampoo-bed-2', nameZh: '陶瓷恒温洗头床（2号位）', nameEn: 'Ceramic Warm Shampoo Bed #2', fx: 0.7, fz: 0.5, width: 0.72, depth: 1.45, height: 0.82, facing: 'south' },
        ],
      }),
      makeRoomSpec({
        id: 'sterilizer-alcove',
        role: 'utility',
        nameZh: '毛巾消毒柜与染护区',
        nameEn: 'Towel Sterilizer & Prep Alcove',
        u0: 0.68, v0: 0, u1: 1, v1: 0.34,
        floorFinish: 'anti-slip-dark-tile',
        wallFinish: 'gloss-ceramic-tile',
        fixtureTemplates: [
          { kind: 'towel-sterilizer', nameZh: '双层紫外线热毛巾消毒柜', nameEn: 'Dual-Chamber UV Hot-Towel Sterilizer', fx: 0.52, fz: 0.28, width: 0.72, depth: 0.48, height: 1.35, facing: 'south' },
          { kind: 'color-prep-trolley', nameZh: '染发调色架与电热水器', nameEn: 'Color Prep Trolley & Water Heater', fx: 0.52, fz: 0.74, width: 0.85, depth: 0.45, height: 0.92, facing: 'west' },
        ],
      }),
      makeRoomSpec({
        id: 'cutting-stations',
        role: 'styling-floor',
        nameZh: '镜台剪发位',
        nameEn: 'Mirror Cutting & Styling Stations',
        u0: 0, v0: 0.34, u1: 1, v1: 0.74,
        floorFinish: 'wood-grain-vinyl',
        wallFinish: 'matte-charcoal-and-mirror',
        fixtureTemplates: [
          { kind: 'barber-station-1', nameZh: '背光镜台与液压理发椅（1号）', nameEn: 'Backlit Mirror & Barber Chair #1', fx: 0.2, fz: 0.5, width: 1.15, depth: 1.35, height: 1.85, facing: 'south' },
          { kind: 'barber-station-2', nameZh: '背光镜台与液压理发椅（2号）', nameEn: 'Backlit Mirror & Barber Chair #2', fx: 0.5, fz: 0.5, width: 1.15, depth: 1.35, height: 1.85, facing: 'south' },
          { kind: 'barber-station-3', nameZh: '背光镜台与液压理发椅（3号）', nameEn: 'Backlit Mirror & Barber Chair #3', fx: 0.8, fz: 0.5, width: 1.15, depth: 1.35, height: 1.85, facing: 'south' },
        ],
      }),
      makeRoomSpec({
        id: 'waiting-lounge',
        role: 'waiting-zone',
        nameZh: '候客沙发区',
        nameEn: 'Customer Waiting Sofa Lounge',
        u0: 0, v0: 0.74, u1: 1, v1: 1,
        floorFinish: 'wood-grain-vinyl',
        wallFinish: 'warm-plaster-and-glass',
        windowEdges: [{ edge: 'south', kind: 'shopfront-glass', sillHeightM: 0.2, heightM: 2.55, widthRatio: 0.82 }],
        fixtureTemplates: [
          { kind: 'waiting-sofa', nameZh: '皮质候客沙发与茶几', nameEn: 'Faux-Leather Waiting Sofa & Coffee Table', fx: 0.24, fz: 0.52, width: 1.9, depth: 0.82, height: 0.8, facing: 'north' },
          { kind: 'reception-price-board', nameZh: '小型收银台与价目牌', nameEn: 'Compact Cashier Desk & Price Board', fx: 0.78, fz: 0.48, width: 1.15, depth: 0.55, height: 1.05, facing: 'west' },
        ],
      }),
    ],
    connections: [
      { from: 'waiting-lounge', to: 'cutting-stations', widthM: 2.4, kind: 'open-passage' },
      { from: 'cutting-stations', to: 'wash-bed-zone', widthM: 2.0, kind: 'open-passage' },
      { from: 'cutting-stations', to: 'sterilizer-alcove', widthM: 1.1, kind: 'open-passage' },
      { from: 'wash-bed-zone', to: 'sterilizer-alcove', widthM: 1.1, kind: 'open-passage' },
    ],
  },

  'office-tower-lobby': {
    id: 'office-tower-lobby',
    category: 'office-public',
    nameZh: '五一/湘江写字楼首层大堂',
    nameEn: 'Wuyi / Xiangjiang Office Tower Ground Lobby',
    districtContextZh: '五一商圈/湘江中路/芙蓉中路甲级写字楼首层挑高大堂，含物业前台、速通闸机与高低区电梯核心筒',
    districtContextEn: 'Double-height Grade-A office tower lobby with concierge desk, speed-gate turnstiles, elevator core & coffee corner',
    provenance: CHANGSHA_INTERIOR_PROVENANCE,
    typicalFloors: { min: 1, max: 1, defaultFloor: 1 },
    recommendedFootprintM: {
      minWidth: 14,
      maxWidth: 40,
      defaultWidth: 22.0,
      minDepth: 10,
      maxDepth: 28,
      defaultDepth: 15.6,
    },
    ceilingHeightM: 6.2,
    entry: { roomId: 'atrium-foyer', edge: 'south', ratio: 0.5, widthM: 3.2, kind: 'revolving-glass-entry' },
    rooms: [
      makeRoomSpec({
        id: 'elevator-core',
        role: 'elevator-lobby',
        nameZh: '高低区电梯厅核心筒',
        nameEn: 'Low & High Zone Elevator Core',
        u0: 0, v0: 0, u1: 1, v1: 0.34,
        floorHeightOverrideM: 3.8,
        floorFinish: 'honed-granite-slab',
        wallFinish: 'brushed-bronze-and-stone',
        fixtureTemplates: [
          { kind: 'low-zone-elevators', nameZh: '低区客梯厅（1F-20F）', nameEn: 'Low-Zone Elevator Bank (1F-20F)', fx: 0.26, fz: 0.22, width: 5.2, depth: 1.2, height: 2.6, facing: 'south' },
          { kind: 'high-zone-elevators', nameZh: '高区客梯厅（21F-45F）', nameEn: 'High-Zone Elevator Bank (21F-45F)', fx: 0.74, fz: 0.22, width: 5.2, depth: 1.2, height: 2.6, facing: 'south' },
          { kind: 'dispatch-kiosk', nameZh: '智能目的层派梯终端与楼层水牌', nameEn: 'Destination-Dispatch Kiosk & Directory', fx: 0.5, fz: 0.56, width: 1.6, depth: 0.6, height: 1.65, facing: 'south' },
        ],
      }),
      makeRoomSpec({
        id: 'reception-desk',
        role: 'reception',
        nameZh: '物业前台',
        nameEn: 'Property Concierge Desk',
        u0: 0, v0: 0.34, u1: 0.36, v1: 0.64,
        floorFinish: 'polished-travertine-slab',
        wallFinish: 'fluted-stone-feature-wall',
        fixtureTemplates: [
          { kind: 'concierge-counter', nameZh: '大理石物业服务前台与访客登记机', nameEn: 'Marble Concierge Counter & Visitor Kiosk', fx: 0.48, fz: 0.52, width: 3.8, depth: 1.05, height: 1.08, facing: 'south' },
          { kind: 'courier-drop-shelf', nameZh: '外卖与快递暂存架', nameEn: 'Courier & Delivery Drop Shelf', fx: 0.16, fz: 0.26, width: 1.2, depth: 0.55, height: 1.6, facing: 'east' },
        ],
      }),
      makeRoomSpec({
        id: 'turnstile-lanes',
        role: 'security-gate',
        nameZh: '闸机通道',
        nameEn: 'Speed-Gate Turnstile Lanes',
        u0: 0.36, v0: 0.34, u1: 0.72, v1: 0.64,
        floorFinish: 'polished-travertine-slab',
        wallFinish: 'glass-and-stainless',
        fixtureTemplates: [
          { kind: 'speed-gate-array', nameZh: '四通道刷卡/扫码速通闸机阵列', nameEn: '4-Lane Optical Speed-Gate Turnstiles', fx: 0.5, fz: 0.5, width: 4.4, depth: 1.45, height: 1.02, facing: 'south' },
        ],
      }),
      makeRoomSpec({
        id: 'lobby-coffee-corner',
        role: 'cafe-corner',
        nameZh: '大堂咖啡角',
        nameEn: 'Lobby Espresso Corner',
        u0: 0.72, v0: 0.34, u1: 1, v1: 0.64,
        floorFinish: 'terrazzo-and-wood-inlay',
        wallFinish: 'oak-slat-feature-wall',
        windowEdges: [{ edge: 'east', kind: 'floor-to-ceiling-curtain', sillHeightM: 0.1, heightM: 5.2, widthRatio: 0.72 }],
        fixtureTemplates: [
          { kind: 'espresso-bar', nameZh: '精品咖啡吧台与轻食冷柜', nameEn: 'Specialty Espresso Bar & Pastry Chiller', fx: 0.62, fz: 0.28, width: 2.8, depth: 0.85, height: 1.05, facing: 'south' },
          { kind: 'lobby-coffee-seating', nameZh: '商务洽谈圆桌与高脚座', nameEn: 'Business Lounge Tables & Stools', fx: 0.44, fz: 0.72, width: 2.4, depth: 1.1, height: 0.78, facing: 'north' },
        ],
      }),
      makeRoomSpec({
        id: 'atrium-foyer',
        role: 'atrium',
        nameZh: '挑高门厅',
        nameEn: 'Double-Height Atrium Foyer',
        u0: 0, v0: 0.64, u1: 1, v1: 1,
        floorFinish: 'polished-travertine-slab',
        wallFinish: 'double-height-curtain-wall',
        windowEdges: [
          { edge: 'south', kind: 'floor-to-ceiling-curtain', sillHeightM: 0.0, heightM: 5.6, widthRatio: 0.9 },
          { edge: 'west', kind: 'floor-to-ceiling-curtain', sillHeightM: 0.0, heightM: 5.6, widthRatio: 0.7 },
          { edge: 'east', kind: 'floor-to-ceiling-curtain', sillHeightM: 0.0, heightM: 5.6, widthRatio: 0.7 },
        ],
        fixtureTemplates: [
          { kind: 'revolving-door-vestibule', nameZh: '三翼自动旋转玻璃门', nameEn: 'Three-Wing Revolving Glass Door', fx: 0.5, fz: 0.86, width: 3.2, depth: 1.4, height: 2.8, facing: 'south' },
          { kind: 'atrium-seating-island', nameZh: '大堂石材树池与环形等候座', nameEn: 'Atrium Planter & Circular Seating Island', fx: 0.22, fz: 0.48, width: 3.0, depth: 1.8, height: 0.55, facing: 'east' },
          { kind: 'umbrella-bagger-stand', nameZh: '自动套伞机与楼宇导向立牌', nameEn: 'Umbrella Bagger & Building Directory Totem', fx: 0.78, fz: 0.52, width: 1.4, depth: 0.7, height: 1.9, facing: 'west' },
        ],
      }),
    ],
    connections: [
      { from: 'atrium-foyer', to: 'reception-desk', widthM: 3.6, kind: 'open-passage' },
      { from: 'atrium-foyer', to: 'turnstile-lanes', widthM: 4.2, kind: 'open-passage' },
      { from: 'atrium-foyer', to: 'lobby-coffee-corner', widthM: 2.8, kind: 'open-passage' },
      { from: 'reception-desk', to: 'turnstile-lanes', widthM: 2.0, kind: 'open-passage' },
      { from: 'turnstile-lanes', to: 'elevator-core', widthM: 4.2, kind: 'turnstile-lane' },
    ],
  },

  'hospital-lobby': {
    id: 'hospital-lobby',
    category: 'hospital-public',
    nameZh: '医院门诊大厅',
    nameEn: 'Hospital Outpatient Lobby',
    districtContextZh: '长沙医院/门诊/社区卫生服务中心首层门诊大厅，含分诊导诊台、候诊区、门诊药房与急诊通道',
    districtContextEn: 'Ground-floor hospital outpatient lobby with triage desk, waiting benches, pharmacy & emergency access',
    provenance: CHANGSHA_INTERIOR_PROVENANCE,
    typicalFloors: { min: 1, max: 1, defaultFloor: 1 },
    recommendedFootprintM: {
      minWidth: 12,
      maxWidth: 38,
      defaultWidth: 20.0,
      minDepth: 10,
      maxDepth: 26,
      defaultDepth: 14.4,
    },
    ceilingHeightM: 4.8,
    entry: { roomId: 'atrium-foyer', edge: 'south', ratio: 0.5, widthM: 3.0, kind: 'sliding-glass-entry' },
    rooms: [
      makeRoomSpec({
        id: 'department-core',
        role: 'department-corridor',
        nameZh: '医技与电梯导诊区',
        nameEn: 'Medical Imaging & Elevator Core',
        u0: 0, v0: 0, u1: 1, v1: 0.34,
        floorHeightOverrideM: 3.6,
        floorFinish: 'anti-slip-terrazzo-tile',
        wallFinish: 'matte-offwhite-latex',
        fixtureTemplates: [
          { kind: 'outpatient-elevators', nameZh: '门诊医用客梯厅（1F-12F）', nameEn: 'Outpatient Elevator Bank (1F-12F)', fx: 0.26, fz: 0.22, width: 4.8, depth: 1.2, height: 2.6, facing: 'south' },
          { kind: 'emergency-corridor', nameZh: '急诊/检查快捷通道', nameEn: 'Emergency & Lab Access', fx: 0.74, fz: 0.22, width: 4.6, depth: 1.2, height: 2.6, facing: 'south' },
          { kind: 'department-directory-kiosk', nameZh: '科室楼层电子指引屏', nameEn: 'Department Directory Kiosk', fx: 0.5, fz: 0.56, width: 1.6, depth: 0.6, height: 1.65, facing: 'south' },
        ],
      }),
      makeRoomSpec({
        id: 'triage-desk',
        role: 'reception',
        nameZh: '分诊导诊台',
        nameEn: 'Triage & Reception Desk',
        u0: 0, v0: 0.34, u1: 0.38, v1: 0.64,
        floorFinish: 'light-grey-porcelain',
        wallFinish: 'matte-offwhite-latex',
        fixtureTemplates: [
          { kind: 'triage-counter', nameZh: '分诊导诊台与自助挂号机', nameEn: 'Triage Counter & Registration Kiosk', fx: 0.48, fz: 0.52, width: 3.6, depth: 1.0, height: 1.04, facing: 'south' },
        ],
      }),
      makeRoomSpec({
        id: 'waiting-hall',
        role: 'waiting',
        nameZh: '门诊候诊区',
        nameEn: 'Outpatient Waiting Hall',
        u0: 0.38, v0: 0.34, u1: 0.72, v1: 0.64,
        floorFinish: 'light-grey-porcelain',
        wallFinish: 'matte-offwhite-latex',
        fixtureTemplates: [
          { kind: 'waiting-bench-row', nameZh: '门诊候诊排椅', nameEn: 'Waiting Bench Row', fx: 0.5, fz: 0.52, width: 2.8, depth: 0.72, height: 0.85, facing: 'north' },
        ],
      }),
      makeRoomSpec({
        id: 'pharmacy-window',
        role: 'pharmacy',
        nameZh: '门诊药房',
        nameEn: 'Outpatient Pharmacy',
        u0: 0.72, v0: 0.34, u1: 1, v1: 0.64,
        floorFinish: 'anti-slip-terrazzo-tile',
        wallFinish: 'gloss-white-ceramic',
        fixtureTemplates: [
          { kind: 'pharmacy-counter', nameZh: '西药/中药取药窗口', nameEn: 'Pharmacy Pickup Window', fx: 0.54, fz: 0.32, width: 2.6, depth: 0.85, height: 1.05, facing: 'south' },
        ],
      }),
      makeRoomSpec({
        id: 'atrium-foyer',
        role: 'atrium',
        nameZh: '门诊大厅入口',
        nameEn: 'Outpatient Entrance Foyer',
        u0: 0, v0: 0.64, u1: 1, v1: 1,
        floorFinish: 'light-grey-porcelain',
        wallFinish: 'matte-offwhite-latex',
        windowEdges: [
          { edge: 'south', kind: 'floor-to-ceiling-curtain', sillHeightM: 0.0, heightM: 4.2, widthRatio: 0.86 },
        ],
        fixtureTemplates: [
          { kind: 'registration-kiosk', nameZh: '自助挂号缴费机', nameEn: 'Self-Service Registration Kiosk', fx: 0.22, fz: 0.5, width: 1.4, depth: 0.65, height: 1.7, facing: 'east' },
        ],
      }),
    ],
    connections: [
      { from: 'atrium-foyer', to: 'triage-desk', widthM: 3.2, kind: 'open-passage' },
      { from: 'atrium-foyer', to: 'waiting-hall', widthM: 3.6, kind: 'open-passage' },
      { from: 'atrium-foyer', to: 'pharmacy-window', widthM: 2.6, kind: 'open-passage' },
      { from: 'triage-desk', to: 'waiting-hall', widthM: 2.2, kind: 'open-passage' },
      { from: 'waiting-hall', to: 'department-core', widthM: 3.6, kind: 'open-passage' },
    ],
  },

  [COMMERCIAL_PUBLIC_ENTRY_ARCHETYPE_ID]: {
    id: COMMERCIAL_PUBLIC_ENTRY_ARCHETYPE_ID,
    category: 'commercial-public',
    nameZh: '商业公共入口空间',
    nameEn: 'Commercial Public Entry Concourse',
    districtContextZh: '商场、购物中心、百货大楼等具名商业建筑的首层公共入口与公共通行空间（合理简化示意）',
    districtContextEn: 'Ground-floor public entrance and concourse for shopping malls / department stores (reasonable simplification)',
    provenance: CHANGSHA_INTERIOR_PROVENANCE,
    fidelityNote: COMMERCIAL_PUBLIC_ENTRY_FIDELITY_NOTE,
    isReasonableSimplification: true,
    pointLightCount: 0,
    typicalFloors: { min: 1, max: 1, defaultFloor: 1 },
    recommendedFootprintM: {
      minWidth: 10,
      maxWidth: 56,
      defaultWidth: 40,
      minDepth: 10,
      maxDepth: 64,
      defaultDepth: 48,
    },
    ceilingHeightM: 5.4,
    entry: { roomId: 'public-entry-foyer', edge: 'south', ratio: 0.5, widthM: 4.2, kind: 'open-glass-entry' },
    rooms: [
      makeRoomSpec({
        id: 'public-concourse',
        role: 'concourse',
        nameZh: '公共通行大厅',
        nameEn: 'Public Circulation Concourse',
        u0: 0, v0: 0, u1: 1, v1: 0.4,
        floorFinish: 'polished-travertine-slab',
        wallFinish: 'fluted-stone-feature-wall',
        fixtureTemplates: [
          { kind: 'structural-column-cluster', nameZh: '建筑结构柱阵（示意）', nameEn: 'Structural Column Cluster (Illustrative)', fx: 0.22, fz: 0.5, width: 1.2, depth: 1.2, height: 5.2, facing: 'south' },
          { kind: 'structural-column-cluster-east', nameZh: '公共廊道结构柱（示意）', nameEn: 'Concourse Structural Column (Illustrative)', fx: 0.78, fz: 0.5, width: 1.2, depth: 1.2, height: 5.2, facing: 'south' },
        ],
      }),
      makeRoomSpec({
        id: 'wayfinding-gallery',
        role: 'wayfinding',
        nameZh: '公共指引与问询区',
        nameEn: 'Public Wayfinding & Information Area',
        u0: 0, v0: 0.4, u1: 0.45, v1: 0.72,
        floorFinish: 'honed-granite-slab',
        wallFinish: 'brushed-bronze-and-stone',
        fixtureTemplates: [
          { kind: 'public-wayfinding-totem', nameZh: '公共指引牌（不含商户名录）', nameEn: 'Public Wayfinding Totem (No Tenant Directory)', fx: 0.91, fz: 0.66, width: 1.2, depth: 0.45, height: 2.2, facing: 'south' },
          { kind: 'info-desk-generic', nameZh: '公共问询台（非商户柜台）', nameEn: 'Generic Public Information Desk', fx: 0.64, fz: 0.52, width: 3.0, depth: 0.95, height: 1.05, facing: 'south' },
        ],
      }),
      makeRoomSpec({
        id: 'public-lounge',
        role: 'lounge',
        nameZh: '公共休息廊',
        nameEn: 'Public Rest Gallery',
        u0: 0.45, v0: 0.4, u1: 1, v1: 0.72,
        floorFinish: 'terrazzo-and-wood-inlay',
        wallFinish: 'glass-and-stainless',
        fixtureTemplates: [
          { kind: 'public-bench-row', nameZh: '公共休息座椅', nameEn: 'Public Seating Bench', fx: 0.25, fz: 0.55, width: 3.2, depth: 0.8, height: 0.45, facing: 'south' },
          { kind: 'indoor-planter-generic', nameZh: '公共绿化花池', nameEn: 'Interior Planter', fx: 0.17, fz: 0.78, width: 1.6, depth: 1.2, height: 0.75, facing: 'south' },
        ],
      }),
      makeRoomSpec({
        id: 'public-entry-foyer',
        role: 'entry-foyer',
        nameZh: '首层公共入口门厅',
        nameEn: 'Ground-Floor Public Entrance Foyer',
        u0: 0, v0: 0.72, u1: 1, v1: 1,
        floorFinish: 'light-grey-porcelain',
        wallFinish: 'double-height-curtain-wall',
        windowEdges: [
          { edge: 'south', kind: 'floor-to-ceiling-curtain', sillHeightM: 0.0, heightM: 5.0, widthRatio: 0.86 },
        ],
        fixtureTemplates: [
          { kind: 'entrance-floor-grille', nameZh: '入口防尘地垫格栅', nameEn: 'Entrance Floor Grille', fx: 0.5, fz: 0.72, width: 5.4, depth: 1.8, height: 0.05, facing: 'south' },
        ],
      }),
    ],
    connections: [
      { from: 'public-entry-foyer', to: 'wayfinding-gallery', widthM: 4.2, kind: 'open-passage' },
      { from: 'public-entry-foyer', to: 'public-lounge', widthM: 4.2, kind: 'open-passage' },
      { from: 'wayfinding-gallery', to: 'public-concourse', widthM: 4.6, kind: 'open-passage' },
      { from: 'public-lounge', to: 'public-concourse', widthM: 4.6, kind: 'open-passage' },
    ],
  },
};

export const CHANGSHA_INTERIOR_ARCHETYPES = deepFreeze(RAW_ARCHETYPES);

export const DEFAULT_ARCHETYPE_ID = 'changsha-old-walkup-2br';

export function getChangshaInteriorArchetype(archetypeId) {
  if (typeof archetypeId !== 'string') return null;
  return Object.hasOwn(CHANGSHA_INTERIOR_ARCHETYPES, archetypeId)
    ? CHANGSHA_INTERIOR_ARCHETYPES[archetypeId]
    : null;
}

function resolveDimension(rawValue, minVal, maxVal, defaultVal) {
  const num = typeof rawValue === 'number' ? rawValue : Number(rawValue);
  if (!Number.isFinite(num) || num <= 0) {
    return roundM(defaultVal);
  }
  return roundM(clamp(num, minVal, maxVal));
}

function resolveFloorNumber(rawFloor, typicalFloors) {
  const num = typeof rawFloor === 'number' ? rawFloor : Number(rawFloor);
  if (!Number.isFinite(num) || num < 1) {
    return typicalFloors.defaultFloor;
  }
  return clamp(Math.round(num), 1, 99);
}

function computeSharedWallSegment(a, b) {
  const eps = 1e-4;
  const ax0 = a.bounds.x;
  const ax1 = roundM(a.bounds.x + a.bounds.width);
  const az0 = a.bounds.z;
  const az1 = roundM(a.bounds.z + a.bounds.depth);

  const bx0 = b.bounds.x;
  const bx1 = roundM(b.bounds.x + b.bounds.width);
  const bz0 = b.bounds.z;
  const bz1 = roundM(b.bounds.z + b.bounds.depth);

  // Shared vertical wall (east of A / west of B or west of A / east of B)
  if (Math.abs(ax1 - bx0) <= eps || Math.abs(bx1 - ax0) <= eps) {
    const overlapStart = Math.max(az0, bz0);
    const overlapEnd = Math.min(az1, bz1);
    const overlapLen = roundM(overlapEnd - overlapStart);
    if (overlapLen > 0.05) {
      const wallX = Math.abs(ax1 - bx0) <= eps ? ax1 : ax0;
      const edgeA = Math.abs(ax1 - bx0) <= eps ? 'east' : 'west';
      const edgeB = edgeA === 'east' ? 'west' : 'east';
      return {
        axis: 'z',
        x: roundM(wallX),
        z: roundM((overlapStart + overlapEnd) / 2),
        overlapLen,
        edgeA,
        edgeB,
      };
    }
  }

  // Shared horizontal wall (south of A / north of B or north of A / south of B)
  if (Math.abs(az1 - bz0) <= eps || Math.abs(bz1 - az0) <= eps) {
    const overlapStart = Math.max(ax0, bx0);
    const overlapEnd = Math.min(ax1, bx1);
    const overlapLen = roundM(overlapEnd - overlapStart);
    if (overlapLen > 0.05) {
      const wallZ = Math.abs(az1 - bz0) <= eps ? az1 : az0;
      const edgeA = Math.abs(az1 - bz0) <= eps ? 'south' : 'north';
      const edgeB = edgeA === 'south' ? 'north' : 'south';
      return {
        axis: 'x',
        x: roundM((overlapStart + overlapEnd) / 2),
        z: roundM(wallZ),
        overlapLen,
        edgeA,
        edgeB,
      };
    }
  }

  return null;
}

function buildExteriorPointOnEdge(roomBounds, edge, ratio) {
  const safeRatio = clamp(ratio, 0.15, 0.85);
  const x0 = roomBounds.x;
  const x1 = roundM(roomBounds.x + roomBounds.width);
  const z0 = roomBounds.z;
  const z1 = roundM(roomBounds.z + roomBounds.depth);

  switch (edge) {
    case 'north':
      return { x: roundM(x0 + roomBounds.width * safeRatio), z: z0, axis: 'x', edgeLen: roomBounds.width, facing: 'south' };
    case 'south':
      return { x: roundM(x0 + roomBounds.width * safeRatio), z: z1, axis: 'x', edgeLen: roomBounds.width, facing: 'north' };
    case 'west':
      return { x: x0, z: roundM(z0 + roomBounds.depth * safeRatio), axis: 'z', edgeLen: roomBounds.depth, facing: 'east' };
    case 'east':
      return { x: x1, z: roundM(z0 + roomBounds.depth * safeRatio), axis: 'z', edgeLen: roomBounds.depth, facing: 'west' };
    default:
      return { x: roundM(x0 + roomBounds.width * 0.5), z: z1, axis: 'x', edgeLen: roomBounds.width, facing: 'north' };
  }
}

function instantiateFixtures(roomSpec, bounds, floorHeightM) {
  const margin = 0.04;
  return roomSpec.fixtureTemplates.map((tpl, index) => {
    const maxW = Math.max(0.2, roundM(bounds.width - margin * 2));
    const maxD = Math.max(0.2, roundM(bounds.depth - margin * 2));
    const width = roundM(Math.min(tpl.width, maxW));
    const depth = roundM(Math.min(tpl.depth, maxD));
    const height = roundM(Math.min(tpl.height, Math.max(0.4, floorHeightM - 0.15)));

    const rawCenterX = bounds.x + bounds.width * tpl.fx;
    const rawCenterZ = bounds.z + bounds.depth * tpl.fz;

    const minCenterX = bounds.x + width / 2 + margin;
    const maxCenterX = bounds.x + bounds.width - width / 2 - margin;
    const minCenterZ = bounds.z + depth / 2 + margin;
    const maxCenterZ = bounds.z + bounds.depth - depth / 2 - margin;

    const x = roundM(minCenterX <= maxCenterX ? clamp(rawCenterX, minCenterX, maxCenterX) : bounds.x + bounds.width / 2);
    const z = roundM(minCenterZ <= maxCenterZ ? clamp(rawCenterZ, minCenterZ, maxCenterZ) : bounds.z + bounds.depth / 2);

    return {
      id: `${roomSpec.id}-fixture-${index + 1}`,
      kind: tpl.kind,
      nameZh: tpl.nameZh,
      nameEn: tpl.nameEn,
      x,
      z,
      width,
      depth,
      height,
      facing: tpl.facing,
    };
  });
}

function instantiateWindows(roomSpec, bounds, footprintWidthM, footprintDepthM, floorHeightM) {
  const eps = 1e-3;
  const windows = [];
  for (let i = 0; i < roomSpec.windowEdges.length; i += 1) {
    const win = roomSpec.windowEdges[i];
    const x0 = bounds.x;
    const x1 = roundM(bounds.x + bounds.width);
    const z0 = bounds.z;
    const z1 = roundM(bounds.z + bounds.depth);

    let onPerimeter = false;
    let x = 0;
    let z = 0;
    let edgeLen = 0;

    if (win.edge === 'north' && Math.abs(z0) <= eps) {
      onPerimeter = true;
      x = roundM(x0 + bounds.width / 2);
      z = 0;
      edgeLen = bounds.width;
    } else if (win.edge === 'south' && Math.abs(z1 - footprintDepthM) <= eps) {
      onPerimeter = true;
      x = roundM(x0 + bounds.width / 2);
      z = footprintDepthM;
      edgeLen = bounds.width;
    } else if (win.edge === 'west' && Math.abs(x0) <= eps) {
      onPerimeter = true;
      x = 0;
      z = roundM(z0 + bounds.depth / 2);
      edgeLen = bounds.depth;
    } else if (win.edge === 'east' && Math.abs(x1 - footprintWidthM) <= eps) {
      onPerimeter = true;
      x = footprintWidthM;
      z = roundM(z0 + bounds.depth / 2);
      edgeLen = bounds.depth;
    }

    if (!onPerimeter) continue;

    const widthM = roundM(clamp(edgeLen * win.widthRatio, 0.45, Math.max(0.45, edgeLen - 0.2)));
    const sillHeightM = roundM(clamp(win.sillHeightM, 0, Math.max(0, floorHeightM - 0.6)));
    const heightM = roundM(clamp(win.heightM, 0.45, Math.max(0.45, floorHeightM - sillHeightM - 0.1)));

    windows.push({
      id: `${roomSpec.id}-window-${win.edge}-${i + 1}`,
      roomId: roomSpec.id,
      edge: win.edge,
      kind: win.kind,
      x,
      z,
      widthM,
      heightM,
      sillHeightM,
    });
  }
  return windows;
}

/**
 * Pure function that builds a non-overlapping, doorway-connected room layout
 * strictly contained within the clamped building footprint.
 */
export function buildChangshaRoomLayout(options) {
  const safe = options && typeof options === 'object' ? options : {};
  const {
    archetypeId = DEFAULT_ARCHETYPE_ID,
    footprintWidthM = 12,
    footprintDepthM = 10,
    floorNumber = 1,
    buildingName = '',
    communityName = '',
  } = safe;
  const archetype = getChangshaInteriorArchetype(archetypeId) ?? CHANGSHA_INTERIOR_ARCHETYPES[DEFAULT_ARCHETYPE_ID];
  let widthM = resolveDimension(
    footprintWidthM,
    archetype.recommendedFootprintM.minWidth,
    archetype.recommendedFootprintM.maxWidth,
    archetype.recommendedFootprintM.defaultWidth,
  );
  let depthM = resolveDimension(
    footprintDepthM,
    archetype.recommendedFootprintM.minDepth,
    archetype.recommendedFootprintM.maxDepth,
    archetype.recommendedFootprintM.defaultDepth,
  );
  if (archetype.id === COMMERCIAL_PUBLIC_ENTRY_ARCHETYPE_ID) {
    // Constrained by the real building outline: never inflate interior footprint
    // beyond a finite positive building footprint dimension.
    const rawW = Number(footprintWidthM);
    const rawD = Number(footprintDepthM);
    if (Number.isFinite(rawW) && rawW > 0) widthM = Math.min(widthM, roundM(rawW));
    if (Number.isFinite(rawD) && rawD > 0) depthM = Math.min(depthM, roundM(rawD));
  }
  const safeFloor = resolveFloorNumber(floorNumber, archetype.typicalFloors);

  // Quantize unique normalized grid lines so adjacent rooms share exact coordinates without drift.
  const uCoordMap = new Map();
  const vCoordMap = new Map();
  for (const roomSpec of archetype.rooms) {
    const [u0, v0, u1, v1] = roomSpec.box;
    if (!uCoordMap.has(u0)) uCoordMap.set(u0, u0 === 0 ? 0 : u0 === 1 ? widthM : roundM(u0 * widthM));
    if (!uCoordMap.has(u1)) uCoordMap.set(u1, u1 === 0 ? 0 : u1 === 1 ? widthM : roundM(u1 * widthM));
    if (!vCoordMap.has(v0)) vCoordMap.set(v0, v0 === 0 ? 0 : v0 === 1 ? depthM : roundM(v0 * depthM));
    if (!vCoordMap.has(v1)) vCoordMap.set(v1, v1 === 0 ? 0 : v1 === 1 ? depthM : roundM(v1 * depthM));
  }

  const rooms = [];
  const roomById = new Map();
  const windows = [];

  for (const roomSpec of archetype.rooms) {
    const [u0, v0, u1, v1] = roomSpec.box;
    const x0 = uCoordMap.get(u0);
    const x1 = uCoordMap.get(u1);
    const z0 = vCoordMap.get(v0);
    const z1 = vCoordMap.get(v1);

    const bounds = {
      x: x0,
      z: z0,
      width: roundM(x1 - x0),
      depth: roundM(z1 - z0),
    };
    const floorHeightM = roundM(roomSpec.floorHeightOverrideM ?? archetype.ceilingHeightM);

    const room = {
      id: roomSpec.id,
      role: roomSpec.role,
      nameZh: roomSpec.nameZh,
      nameEn: roomSpec.nameEn,
      bounds,
      areaM2: roundM(bounds.width * bounds.depth),
      floorHeightM,
      floorFinish: roomSpec.floorFinish,
      wallFinish: roomSpec.wallFinish,
      doorways: [],
      fixtures: instantiateFixtures(roomSpec, bounds, floorHeightM),
    };

    rooms.push(room);
    roomById.set(room.id, room);
    windows.push(...instantiateWindows(roomSpec, bounds, widthM, depthM, floorHeightM));
  }

  // Exterior entrance doorway & entryPoint
  const entryRoom = roomById.get(archetype.entry.roomId);
  const entryGeom = buildExteriorPointOnEdge(entryRoom.bounds, archetype.entry.edge, archetype.entry.ratio);
  const entryDoorWidth = roundM(clamp(archetype.entry.widthM, 0.75, Math.max(0.75, entryGeom.edgeLen * 0.8)));
  const entryDoorHeight = roundM(Math.min(2.2, entryRoom.floorHeightM - 0.25));

  entryRoom.doorways.push({
    id: `${entryRoom.id}-door-exterior`,
    connectsTo: 'exterior',
    edge: archetype.entry.edge,
    axis: entryGeom.axis,
    x: entryGeom.x,
    z: entryGeom.z,
    widthM: entryDoorWidth,
    heightM: entryDoorHeight,
    kind: archetype.entry.kind,
  });

  const entryPoint = {
    x: entryGeom.x,
    z: entryGeom.z,
    edge: archetype.entry.edge,
    roomId: entryRoom.id,
    facing: entryGeom.facing,
  };

  // Interior room-to-room doorways
  for (let i = 0; i < archetype.connections.length; i += 1) {
    const conn = archetype.connections[i];
    const roomA = roomById.get(conn.from);
    const roomB = roomById.get(conn.to);
    if (!roomA || !roomB) continue;

    const shared = computeSharedWallSegment(roomA, roomB);
    if (!shared) continue;

    const maxDoorWidth = Math.max(0.65, roundM(shared.overlapLen * 0.8));
    const doorWidthM = roundM(clamp(conn.widthM, 0.65, maxDoorWidth));
    const doorHeightM = roundM(Math.min(conn.kind === 'open-passage' ? 2.45 : 2.15, Math.min(roomA.floorHeightM, roomB.floorHeightM) - 0.2));

    roomA.doorways.push({
      id: `door-${i + 1}-${roomA.id}-to-${roomB.id}`,
      connectsTo: roomB.id,
      edge: shared.edgeA,
      axis: shared.axis,
      x: shared.x,
      z: shared.z,
      widthM: doorWidthM,
      heightM: doorHeightM,
      kind: conn.kind,
    });

    roomB.doorways.push({
      id: `door-${i + 1}-${roomB.id}-to-${roomA.id}`,
      connectsTo: roomA.id,
      edge: shared.edgeB,
      axis: shared.axis,
      x: shared.x,
      z: shared.z,
      widthM: doorWidthM,
      heightM: doorHeightM,
      kind: conn.kind,
    });
  }

  const totalRoomAreaM2 = roundM(rooms.reduce((sum, r) => sum + r.areaM2, 0));

  // These are public circulation zones, not surveyed partition walls.
  // Fit nominal structural bays to the footprint, keeping the entry axis open.
  const openHall = archetype.id === COMMERCIAL_PUBLIC_ENTRY_ARCHETYPE_ID;
  const bays = Math.max(2, Math.round(widthM / 8.5));
  if (openHall) {
    // Preserve a continuous central aisle even when the footprint is narrow.
    for (const room of rooms) {
      if (room.role !== 'lounge' && room.role !== 'wayfinding') continue;
      for (const fixture of room.fixtures) {
        const offset = 1.2 + fixture.width / 2;
        fixture.x = roundM(room.role === 'lounge'
          ? Math.max(fixture.x, widthM / 2 + offset)
          : Math.min(fixture.x, widthM / 2 - offset));
      }
    }
  }
  return {
    archetypeId: archetype.id,
    ...(openHall && { openHall: {
      bayWidth: roundM(widthM / bays),
      bayDepth: roundM(depthM / Math.max(2, Math.round(depthM / 8))),
      compactBays: widthM / bays < 8.5,
    } }),
    category: archetype.category,
    nameZh: archetype.nameZh,
    nameEn: archetype.nameEn,
    buildingName: sanitizeText(buildingName),
    communityName: sanitizeText(communityName),
    floorNumber: safeFloor,
    footprint: {
      widthM,
      depthM,
      areaM2: roundM(widthM * depthM),
    },
    totalRoomAreaM2,
    entryPoint,
    rooms,
    windows,
    provenance: CHANGSHA_INTERIOR_PROVENANCE,
    fidelityNote: archetype.fidelityNote ?? null,
    isReasonableSimplification: archetype.isReasonableSimplification === true,
    pointLightCount: 0,
  };
}

/**
 * Verifies doorway graph connectivity from entryPoint.roomId via BFS.
 */
export function verifyRoomLayoutConnectivity(layout) {
  if (!layout || !Array.isArray(layout.rooms) || !layout.entryPoint?.roomId) {
    return { reachableRoomIds: [], unreachableRoomIds: [], allReachable: false };
  }
  const roomById = new Map(layout.rooms.map((room) => [room.id, room]));
  const startId = layout.entryPoint.roomId;
  if (!roomById.has(startId)) {
    return {
      reachableRoomIds: [],
      unreachableRoomIds: layout.rooms.map((room) => room.id),
      allReachable: false,
    };
  }

  const visited = new Set([startId]);
  const queue = [startId];
  while (queue.length > 0) {
    const currentId = queue.shift();
    const room = roomById.get(currentId);
    for (const door of room.doorways) {
      if (door.connectsTo !== 'exterior' && roomById.has(door.connectsTo) && !visited.has(door.connectsTo)) {
        visited.add(door.connectsTo);
        queue.push(door.connectsTo);
      }
    }
  }

  const reachableRoomIds = layout.rooms.filter((r) => visited.has(r.id)).map((r) => r.id);
  const unreachableRoomIds = layout.rooms.filter((r) => !visited.has(r.id)).map((r) => r.id);
  return {
    reachableRoomIds,
    unreachableRoomIds,
    allReachable: unreachableRoomIds.length === 0,
  };
}

export const YUEFANG_MILKTEA_DISPLAY_SPEC = deepFreeze({
  archetypeId: 'shop-milktea-bar',
  venueNameZh: '长沙悦方ID MALL · 茶饮铺',
  signboard: {
    title: '悦方茶饮铺',
    subtitle: '现萃原叶 · 1:1长沙物价',
    canvasTexture: true,
  },
  clerk: {
    roomId: 'order-counter',
    labelZh: '茶饮店员',
    offsetFromCounterM: { x: 0, z: -0.78 },
  },
  shelfDisplay: {
    roomId: 'order-counter',
    fixtureKind: 'tea-merch-shelf',
    labelZh: '原叶茶罐与饮品杯陈列架',
  },
  menuItems: [
    { id: 'yuanyang-milktea', name: '幽兰拿铁', price: 16 },
    { id: 'shengsheng-wulong', name: '声声乌龙', price: 15 },
    { id: 'guifang-longjing', name: '桂花弄', price: 16 },
    { id: 'mango-pomelo', name: '杨枝甘露', price: 18 },
  ],
  seatingRoomId: 'window-high-seats',
  pointLightCount: 0,
});

export const OFFICE_LOBBY_DIRECTORY_SPEC = deepFreeze({
  archetypeId: 'office-tower-lobby',
  isRetail: false,
  usageZh: '写字楼首层大堂（非营业门店）',
  usageEn: 'Office Tower Ground Lobby (Non-Retail)',
  signboard: {
    subtitleZh: '写字楼首层大堂 · 访客登记与周边店铺指引',
    subtitleEn: 'Office Ground Lobby · Concierge & Nearby Shops',
    canvasTexture: true,
  },
  concierge: {
    roomId: 'reception-desk',
    fixtureKind: 'concierge-counter',
    stationId: 'concierge',
    labelZh: '大堂物业前台',
    labelEn: 'Lobby Concierge',
    offsetFromCounterM: { x: 0, z: -0.78 },
  },
  facilities: [
    { id: 'concierge-desk', nameZh: '物业前台与访客登记', nameEn: 'Concierge & Visitor Check-in' },
    { id: 'building-directory', nameZh: '楼宇水牌与周边指引', nameEn: 'Building & Nearby Shop Directory' },
    { id: 'courier-drop', nameZh: '外卖与快递暂存架', nameEn: 'Courier & Delivery Drop Shelf' },
    { id: 'elevator-core', nameZh: '速通闸机与高低区电梯厅', nameEn: 'Speed-Gates & Elevator Core' },
  ],
  pointLightCount: 0,
});

const COMPASS_8 = Object.freeze([
  { zh: '北', en: 'N' },
  { zh: '东北', en: 'NE' },
  { zh: '东', en: 'E' },
  { zh: '东南', en: 'SE' },
  { zh: '南', en: 'S' },
  { zh: '西南', en: 'SW' },
  { zh: '西', en: 'W' },
  { zh: '西北', en: 'NW' },
]);

function compassBetween(from, to) {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  // World coordinates: +x is east, -z is north, +z is south.
  const angle = Math.atan2(dx, -dz);
  const idx = ((Math.round(angle / (Math.PI / 4)) % 8) + 8) % 8;
  return COMPASS_8[idx];
}

/**
 * Pure helper resolving non-retail office lobby directory info and real nearby
 * shop directions from verified venue entries (never fabricates retail stores
 * from a building name such as 湘茶大厦).
 */
export function resolveOfficeLobbyDirectory({
  buildingName = '',
  buildingPos = null,
  venues = [],
  maxShops = 3,
} = {}) {
  const cleanName = sanitizeText(buildingName) || '写字楼大堂';
  const hasOrigin = Number.isFinite(buildingPos?.x) && Number.isFinite(buildingPos?.z);
  const realShops = (Array.isArray(venues) ? venues : [])
    .filter(v => v && v.id && v.name && ['tea', 'noodles', 'fashion', 'barber', 'dealership'].includes(v.kind) && Number.isFinite(v.door?.x) && Number.isFinite(v.door?.z))
    .map(v => {
      const distanceMeters = hasOrigin ? Math.round(Math.hypot(v.door.x - buildingPos.x, v.door.z - buildingPos.z)) : null;
      const dir = hasOrigin ? compassBetween(buildingPos, v.door) : null;
      return Object.freeze({
        venueId: v.id,
        portalId: v.portalId ?? v.id,
        name: v.name,
        kind: v.kind,
        distanceMeters,
        directionZh: dir?.zh ?? '',
        directionEn: dir?.en ?? '',
        door: Object.freeze({ x: v.door.x, z: v.door.z, yaw: v.door.yaw ?? 0 }),
        locateAction: Object.freeze({
          type: 'locate-venue',
          venueId: v.id,
          portalId: v.portalId ?? v.id,
          x: v.door.x,
          z: v.door.z,
        }),
      });
    });

  // Prioritize real tea/food venues first when sorting by proximity so visitors
  // looking for refreshments get real nearby shops (e.g. 坡子街米粉铺, 幽兰茶局).
  const preferred = realShops.filter(s => s.kind === 'tea' || s.kind === 'noodles');
  const others = realShops.filter(s => s.kind !== 'tea' && s.kind !== 'noodles');
  const byDist = (a, b) => (a.distanceMeters ?? Infinity) - (b.distanceMeters ?? Infinity);
  preferred.sort(byDist);
  others.sort(byDist);
  const nearbyShops = [...preferred, ...others].slice(0, Math.max(1, maxShops));

  return Object.freeze({
    archetypeId: OFFICE_LOBBY_DIRECTORY_SPEC.archetypeId,
    isRetail: false,
    buildingName: cleanName,
    usageZh: OFFICE_LOBBY_DIRECTORY_SPEC.usageZh,
    usageEn: OFFICE_LOBBY_DIRECTORY_SPEC.usageEn,
    facilities: OFFICE_LOBBY_DIRECTORY_SPEC.facilities,
    nearbyShops: Object.freeze(nearbyShops),
    noticeZh: `${cleanName}为写字楼首层大堂，不设零售茶铺；如需饮茶或简餐可前往周边真实营业门店。`,
    noticeEn: `${cleanName} is an office tower lobby (non-retail). Visit nearby real shops for tea or meals.`,
    pointLightCount: 0,
  });
}

export const HOSPITAL_LOBBY_DIRECTORY_SPEC = deepFreeze({
  archetypeId: 'hospital-lobby',
  isRetail: false,
  isHospital: true,
  usageZh: '医院门诊大厅（分诊导诊）',
  usageEn: 'Hospital Outpatient Lobby (Triage)',
  signboard: {
    subtitleZh: '请按指引前往对应楼层候诊 · 急诊优先',
    subtitleEn: 'Follow floor directory for departments · Emergency priority',
    canvasTexture: true,
  },
  triage: {
    roomId: 'triage-desk',
    fixtureKind: 'triage-counter',
    stationId: 'triage',
    labelZh: '分诊导诊台',
    labelEn: 'Triage Desk',
    offsetFromCounterM: { x: 0, z: -0.78 },
  },
  departments: [
    { id: 'triage', nameZh: '导诊分诊台 / 挂号缴费', floor: '1F 大厅' },
    { id: 'emergency-pharmacy', nameZh: '急诊科 / 门诊药房', floor: '1F 东侧' },
    { id: 'outpatient-clinics', nameZh: '内科 / 外科 / 专科门诊', floor: '2F' },
    { id: 'lab-imaging', nameZh: '检验科 / 影像中心', floor: '3F' },
  ],
  pointLightCount: 0,
});

export function resolveHospitalLobbyDirectory({
  buildingName = '',
} = {}) {
  const cleanName = sanitizeText(buildingName) || '门诊大厅';
  return Object.freeze({
    archetypeId: HOSPITAL_LOBBY_DIRECTORY_SPEC.archetypeId,
    isRetail: false,
    isHospital: true,
    buildingName: cleanName,
    usageZh: HOSPITAL_LOBBY_DIRECTORY_SPEC.usageZh,
    usageEn: HOSPITAL_LOBBY_DIRECTORY_SPEC.usageEn,
    departments: HOSPITAL_LOBBY_DIRECTORY_SPEC.departments,
    facilities: HOSPITAL_LOBBY_DIRECTORY_SPEC.departments.map(d => Object.freeze({
      id: d.id,
      nameZh: `${d.nameZh}（${d.floor}）`,
      nameEn: d.nameZh,
    })),
    nearbyShops: Object.freeze([]),
    noticeZh: `${cleanName}为医院门诊大厅，请前往分诊导诊台咨询或按科室指引候诊。`,
    noticeEn: `${cleanName} is a hospital outpatient lobby. Visit the triage desk for assistance.`,
    pointLightCount: 0,
  });
}
