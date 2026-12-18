import { getPhoneModel } from './phone-catalog.mjs';
import { PHONE_APPS } from './smartphone-os.mjs';
import { vehicleSpec } from './vehicle-contract.mjs';
import { RENTAL_SHOPS, requiresRentalShop, dealershipSupportsVehicle } from './rental-shop.mjs';

export function compareVehicles(kindA, kindB) {
  function describe(kind) {
    const model = vehicleSpec(kind === 'blue-taxi' ? 'changsha-taxi' : kind);
    if (!model) return null;
    const shop = requiresRentalShop(model.id)
      ? RENTAL_SHOPS.find(entry => dealershipSupportsVehicle(entry, model.id))
      : null;
    return {
      kind: model.id, name: model.name,
      priceYuan: model.price, dayRentYuan: model.dayRentalPrice,
      topSpeedKmh: model.topSpeedKmh, powertrain: model.powertrain,
      seats: 1 + model.rideFeel.passengerCapacity, cargoSlots: model.cargoSlots,
      cargoWeightKg: model.cargoWeightKg,
      driveFeel: {
        accelerationMps2: model.dynamics.accel, brakeMps2: model.dynamics.brake,
        steeringModel: model.dynamics.steeringModel, turningRadiusMeters: model.dimensions.turningRadius,
        ...model.driveFeel,
      },
      rideFeel: { ...model.rideFeel, suspensionComfort: model.driveFeel.suspensionComfort,
        cabinIsolation: model.driveFeel.cabinIsolation },
      shopId: shop?.id ?? null, shopName: shop?.name ?? null,
    };
  }
  const a = describe(kindA), b = describe(kindB);
  if (!a || !b) return { ok: false, code: 'UNKNOWN_VEHICLE' };
  // Signed difference is always A minus B. Price and turning radius favor lower values.
  const compare = (aValue, bValue, lowerIsBetter = false) => {
    const delta = Number((aValue - bValue).toFixed(8));
    return { a: aValue, b: bValue, delta,
      winner: delta === 0 ? 'tie' : (lowerIsBetter ? delta < 0 : delta > 0) ? 'a' : 'b' };
  };
  const metrics = {};
  for (const key of ['priceYuan', 'dayRentYuan', 'topSpeedKmh', 'seats', 'cargoSlots', 'cargoWeightKg']) {
    metrics[key] = compare(a[key], b[key], key.endsWith('Yuan'));
  }
  for (const key of ['accelerationMps2', 'brakeMps2', 'turningRadiusMeters']) {
    metrics[key] = compare(a.driveFeel[key], b.driveFeel[key], key === 'turningRadiusMeters');
  }
  for (const key of ['suspensionComfort', 'cabinIsolation', 'passengerComfort']) {
    metrics[key] = compare(a.rideFeel[key], b.rideFeel[key]);
  }
  return { ok: true, a, b, metrics };
}

const cameraLabels = Object.freeze({
  natural: '自然直出',
  'retro-pixel': '复古像素',
  'changsha-film': '长沙胶片',
  'xiangjiang-night': '湘江夜景',
  'telephoto-crisp': '潜望长焦',
});

export function getAvailableCameraFilters(phoneId) {
  const phone = getPhoneModel(phoneId);
  const ids = ['natural'];
  if (phone?.axis === 'compact') ids.push('retro-pixel');
  if (phone?.cameraFilters.includes('film')) ids.push('changsha-film');
  if (phone?.cameraFilters.includes('night')) ids.push('xiangjiang-night');
  if (phone?.periscopeTelephoto) ids.push('telephoto-crisp');
  return ids;
}

export function cameraFilterLabel(id) {
  return Object.hasOwn(cameraLabels, id) ? cameraLabels[id] : cameraLabels.natural;
}

const pixelPalette = [
  [22, 24, 48], [55, 37, 68], [91, 53, 82], [147, 74, 95], [204, 108, 106],
  [243, 166, 122], [252, 220, 156], [255, 245, 218], [34, 52, 76], [34, 90, 102],
  [53, 137, 115], [122, 179, 135], [54, 78, 128], [88, 125, 177], [151, 177, 192],
];

function quantizeBlocks(data, width, height) {
  const block = Math.max(2, Math.round(Math.min(width, height) / 160));
  for (let top = 0; top < height; top += block) {
    for (let left = 0; left < width; left += block) {
      const bottom = Math.min(height, top + block), right = Math.min(width, left + block);
      let r = 0, g = 0, b = 0, weight = 0;
      for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) {
          const i = (y * width + x) * 4, alpha = data[i + 3];
          r += data[i] * alpha; g += data[i + 1] * alpha; b += data[i + 2] * alpha; weight += alpha;
        }
      }
      if (!weight) continue;
      r /= weight; g /= weight; b /= weight;
      let match, best = Infinity;
      for (const color of pixelPalette) {
        const distance = (r - color[0]) ** 2 + 1.3 * (g - color[1]) ** 2 + (b - color[2]) ** 2;
        if (distance < best) { best = distance; match = color; }
      }
      for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) data.set(match, (y * width + x) * 4);
      }
    }
  }
}

const luma = (r, g, b) => .2126 * r + .7152 * g + .0722 * b;

// Mutate RGB in place so the same ImageData can go straight back into Canvas 2D.
export function applyCameraFilterToImageData(imageData, filterId) {
  if (filterId === 'natural' || !Object.hasOwn(cameraLabels, filterId)) return imageData;
  const { data, width, height } = imageData;
  if (!(data instanceof Uint8ClampedArray) || !Number.isSafeInteger(width) || width < 1 ||
      !Number.isSafeInteger(height) || height < 1 || data.length !== width * height * 4) {
    throw new TypeError('Expected RGBA ImageData');
  }
  if (filterId === 'retro-pixel') {
    quantizeBlocks(data, width, height);
    return imageData;
  }
  const original = filterId === 'telephoto-crisp' ? data.slice() : data;
  const luminanceAt = index => luma(original[index], original[index + 1], original[index + 2]);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      const r = original[i], g = original[i + 1], b = original[i + 2], light = luma(r, g, b);
      if (filterId === 'changsha-film') {
        const radius = ((x + .5) * 2 / width - 1) ** 2 + ((y + .5) * 2 / height - 1) ** 2;
        const vignette = 1 - .19 * Math.min(1, Math.max(0, (radius - .20) / 1.25));
        const grain = ((Math.imul(i / 4 + 1, 2654435761) >>> 23) / 511 - .5) * 13;
        data[i] = (light + .86 * (r - light) + 10 + grain) * vignette;
        data[i + 1] = (light + .86 * (g - light) + 4 + grain) * vignette;
        data[i + 2] = (light + .80 * (b - light) - 7 + grain) * vignette;
      } else if (filterId === 'xiangjiang-night') {
        const shadow = 1 - light / 255;
        const lift = 48 * shadow * (light / 255 + .22);
        data[i] = r + lift + .19 * (r - light) + 8 * (1 - shadow);
        data[i + 1] = g + lift + .11 * (g - light);
        data[i + 2] = b + lift + .24 * (b - light) + 15 * shadow;
      } else {
        const row = width * 4;
        const lightAround = (luminanceAt(x ? i - 4 : i) + luminanceAt(x + 1 < width ? i + 4 : i) +
          luminanceAt(y ? i - row : i) + luminanceAt(y + 1 < height ? i + row : i)) / 4;
        const edge = .55 * (light - lightAround);
        data[i] = r + edge;
        data[i + 1] = g + edge;
        data[i + 2] = b + edge;
      }
    }
  }
  return imageData;
}

export function resolveSplitViewState(phoneId, osState = {}) {
  if (!getPhoneModel(phoneId)?.supportsSplitView) return { ok: false, code: 'SPLIT_VIEW_UNSUPPORTED' };
  if (!osState.unfolded) return { ok: true, unfolded: false, splitView: null };
  const split = osState.splitView;
  const valid = split && split.primaryAppId !== split.secondaryAppId &&
    Object.hasOwn(PHONE_APPS, split.primaryAppId) && Object.hasOwn(PHONE_APPS, split.secondaryAppId);
  return { ok: true, unfolded: true, splitView: valid ? { ...split } : null };
}

const CHANGSHA_DISTRICTS = Object.freeze({
  wuyi: Object.freeze({
    id: 'wuyi',
    name: Object.freeze({ zh: '五一广场', en: 'Wuyi Square' }),
    coolingC: 0,
    windBoostKmh: 0,
    shelterHint: Object.freeze({
      zh: '雨势偏大，建议从五一广场或黄兴广场就近进地铁，地下通道可直连国金与黄兴步行街',
      en: 'Heavy rain — duck into Wuyi Square or Huangxing Square Metro; underground passages link IFS and Huangxing Pedestrian Street.',
    }),
    metroLines: Object.freeze([
      Object.freeze({ lineId: 'metro-1', name: Object.freeze({ zh: '地铁 1 号线', en: 'Metro Line 1' }), station: Object.freeze({ zh: '五一广场站', en: 'Wuyi Square Sta.' }), peakHeadway: 4, regularHeadway: 5, lateHeadway: 7 }),
      Object.freeze({ lineId: 'metro-2', name: Object.freeze({ zh: '地铁 2 号线', en: 'Metro Line 2' }), station: Object.freeze({ zh: '五一广场站', en: 'Wuyi Square Sta.' }), peakHeadway: 3, regularHeadway: 5, lateHeadway: 7 }),
    ]),
    busRoutes: Object.freeze([
      Object.freeze({ routeId: 'bus-2', name: Object.freeze({ zh: '2 路公交', en: 'Bus Route 2' }), stop: Object.freeze({ zh: '五一广场东', en: 'Wuyi Sq. East' }), peakHeadway: 6, regularHeadway: 9, lateHeadway: 12 }),
      Object.freeze({ routeId: 'bus-18', name: Object.freeze({ zh: '18 路公交', en: 'Bus Route 18' }), stop: Object.freeze({ zh: '司门口', en: 'Simenkou' }), peakHeadway: 7, regularHeadway: 10, lateHeadway: 13 }),
    ]),
  }),
  nanmenkou: Object.freeze({
    id: 'nanmenkou',
    name: Object.freeze({ zh: '南门口 · 冬瓜山', en: 'Nanmenkou & Dongguashan' }),
    coolingC: 0.4,
    windBoostKmh: 0.5,
    shelterHint: Object.freeze({
      zh: '雨势偏大，建议从南门口站 1/2 号口就近进地铁 1 号线，老巷路面易积水注意慢行',
      en: 'Heavy rain — enter Metro Line 1 at Nanmenkou Exit 1/2; older lanes pool quickly, so watch your footing.',
    }),
    metroLines: Object.freeze([
      Object.freeze({ lineId: 'metro-1', name: Object.freeze({ zh: '地铁 1 号线', en: 'Metro Line 1' }), station: Object.freeze({ zh: '南门口站', en: 'Nanmenkou Sta.' }), peakHeadway: 4, regularHeadway: 5, lateHeadway: 8 }),
      Object.freeze({ lineId: 'metro-2', name: Object.freeze({ zh: '地铁 2 号线（五一广场换乘）', en: 'Metro Line 2 (transfer at Wuyi Sq.)' }), station: Object.freeze({ zh: '黄兴广场 → 五一广场', en: 'Huangxing Sq. -> Wuyi Sq.' }), peakHeadway: 3, regularHeadway: 5, lateHeadway: 7 }),
    ]),
    busRoutes: Object.freeze([
      Object.freeze({ routeId: 'bus-122', name: Object.freeze({ zh: '122 路公交', en: 'Bus Route 122' }), stop: Object.freeze({ zh: '南门口', en: 'Nanmenkou' }), peakHeadway: 7, regularHeadway: 10, lateHeadway: 13 }),
      Object.freeze({ routeId: 'bus-139', name: Object.freeze({ zh: '139 路公交', en: 'Bus Route 139' }), stop: Object.freeze({ zh: '冬瓜山', en: 'Dongguashan' }), peakHeadway: 8, regularHeadway: 11, lateHeadway: 14 }),
    ]),
  }),
  pozi: Object.freeze({
    id: 'pozi',
    name: Object.freeze({ zh: '坡子街 · 太平街', en: 'Pozi & Taiping Street' }),
    coolingC: 0.2,
    windBoostKmh: 0.5,
    shelterHint: Object.freeze({
      zh: '雨势偏大，建议从黄兴广场或五一广场站进地铁避雨，坡子街石板路遇水偏滑',
      en: 'Heavy rain — head into Huangxing Square or Wuyi Square Metro; flagstones along Pozi Street get slick.',
    }),
    metroLines: Object.freeze([
      Object.freeze({ lineId: 'metro-1', name: Object.freeze({ zh: '地铁 1 号线', en: 'Metro Line 1' }), station: Object.freeze({ zh: '黄兴广场站', en: 'Huangxing Square Sta.' }), peakHeadway: 4, regularHeadway: 5, lateHeadway: 7 }),
      Object.freeze({ lineId: 'metro-2', name: Object.freeze({ zh: '地铁 2 号线', en: 'Metro Line 2' }), station: Object.freeze({ zh: '五一广场站', en: 'Wuyi Square Sta.' }), peakHeadway: 3, regularHeadway: 5, lateHeadway: 7 }),
    ]),
    busRoutes: Object.freeze([
      Object.freeze({ routeId: 'bus-11', name: Object.freeze({ zh: '11 路公交', en: 'Bus Route 11' }), stop: Object.freeze({ zh: '解放西路口', en: 'Jiefang West Rd.' }), peakHeadway: 6, regularHeadway: 9, lateHeadway: 12 }),
      Object.freeze({ routeId: 'bus-143', name: Object.freeze({ zh: '143 路公交', en: 'Bus Route 143' }), stop: Object.freeze({ zh: '太平街口', en: 'Taiping St. Entrance' }), peakHeadway: 7, regularHeadway: 10, lateHeadway: 13 }),
    ]),
  }),
  xiangjiang: Object.freeze({
    id: 'xiangjiang',
    name: Object.freeze({ zh: '湘江风光带', en: 'Xiangjiang Riverfront' }),
    coolingC: 1.5,
    windBoostKmh: 4,
    shelterHint: Object.freeze({
      zh: '江面阵风夹雨，建议沿解放西路就近前往黄兴广场或湘江中路地铁站避雨',
      en: 'Gusty riverfront rain — walk inland along Jiefang West Rd. to Huangxing Square or Xiangjiang Middle Rd. Metro.',
    }),
    metroLines: Object.freeze([
      Object.freeze({ lineId: 'metro-2', name: Object.freeze({ zh: '地铁 2 号线', en: 'Metro Line 2' }), station: Object.freeze({ zh: '湘江中路站', en: 'Xiangjiang Middle Rd. Sta.' }), peakHeadway: 3, regularHeadway: 5, lateHeadway: 7 }),
      Object.freeze({ lineId: 'metro-1', name: Object.freeze({ zh: '地铁 1 号线', en: 'Metro Line 1' }), station: Object.freeze({ zh: '黄兴广场站', en: 'Huangxing Square Sta.' }), peakHeadway: 4, regularHeadway: 5, lateHeadway: 8 }),
    ]),
    busRoutes: Object.freeze([
      Object.freeze({ routeId: 'bus-1', name: Object.freeze({ zh: '1 路公交', en: 'Bus Route 1' }), stop: Object.freeze({ zh: '杜甫江阁', en: 'Du Fu Pavilion' }), peakHeadway: 7, regularHeadway: 10, lateHeadway: 13 }),
      Object.freeze({ routeId: 'bus-123', name: Object.freeze({ zh: '123 路公交', en: 'Bus Route 123' }), stop: Object.freeze({ zh: '橘子洲大桥东', en: 'Orange Isle Bridge East' }), peakHeadway: 8, regularHeadway: 11, lateHeadway: 14 }),
    ]),
  }),
  juzizhou: Object.freeze({
    id: 'juzizhou',
    name: Object.freeze({ zh: '橘子洲', en: 'Orange Isle' }),
    coolingC: 1.8,
    windBoostKmh: 5,
    shelterHint: Object.freeze({
      zh: '洲上开阔无遮挡，雷雨天建议直接进橘子洲地铁 2 号线站厅避雨，勿在江边树下停留',
      en: 'Open ground on the island — shelter inside Orange Isle Metro Line 2 concourse and stay clear of riverside trees.',
    }),
    metroLines: Object.freeze([
      Object.freeze({ lineId: 'metro-2', name: Object.freeze({ zh: '地铁 2 号线', en: 'Metro Line 2' }), station: Object.freeze({ zh: '橘子洲站', en: 'Orange Isle Sta.' }), peakHeadway: 3, regularHeadway: 5, lateHeadway: 7 }),
      Object.freeze({ lineId: 'metro-1', name: Object.freeze({ zh: '地铁 1 号线（五一广场换乘）', en: 'Metro Line 1 (transfer at Wuyi Sq.)' }), station: Object.freeze({ zh: '两站直达五一广场', en: '2 stops to Wuyi Sq.' }), peakHeadway: 4, regularHeadway: 5, lateHeadway: 8 }),
    ]),
    busRoutes: Object.freeze([
      Object.freeze({ routeId: 'bus-island-shuttle', name: Object.freeze({ zh: '洲上接驳公交 / 桥东 123 路', en: 'Island Shuttle / Bridge East Bus 123' }), stop: Object.freeze({ zh: '橘子洲大桥东', en: 'Orange Isle Bridge East' }), peakHeadway: 8, regularHeadway: 11, lateHeadway: 14 }),
    ]),
  }),
  yuelu: Object.freeze({
    id: 'yuelu',
    name: Object.freeze({ zh: '岳麓山 · 河西大学城', en: 'Yuelu & Hexi Campus' }),
    coolingC: 1.6,
    windBoostKmh: 2.5,
    shelterHint: Object.freeze({
      zh: '山脚降雨路面湿滑，建议从湖南大学站或溁湾镇站进地铁 2/4 号线，暂缓上山步道',
      en: 'Wet slopes near the mountain — take Metro Line 2/4 at Hunan University or Yingwanzhen and hold off on hill trails.',
    }),
    metroLines: Object.freeze([
      Object.freeze({ lineId: 'metro-2', name: Object.freeze({ zh: '地铁 2 号线', en: 'Metro Line 2' }), station: Object.freeze({ zh: '溁湾镇站', en: 'Yingwanzhen Sta.' }), peakHeadway: 3, regularHeadway: 5, lateHeadway: 7 }),
      Object.freeze({ lineId: 'metro-4', name: Object.freeze({ zh: '地铁 4 号线', en: 'Metro Line 4' }), station: Object.freeze({ zh: '湖南大学站', en: 'Hunan University Sta.' }), peakHeadway: 4, regularHeadway: 6, lateHeadway: 8 }),
    ]),
    busRoutes: Object.freeze([
      Object.freeze({ routeId: 'bus-lishan', name: Object.freeze({ zh: '立珊专线', en: 'Lishan Express Bus' }), stop: Object.freeze({ zh: '桃子湖路口', en: 'Taozihu Crossing' }), peakHeadway: 6, regularHeadway: 9, lateHeadway: 12 }),
      Object.freeze({ routeId: 'bus-202', name: Object.freeze({ zh: '202 路公交', en: 'Bus Route 202' }), stop: Object.freeze({ zh: '东方红广场', en: 'Dongfanghong Sq.' }), peakHeadway: 7, regularHeadway: 10, lateHeadway: 13 }),
    ]),
  }),
});

const DISTRICT_ALIASES = Object.freeze({
  wuyi: 'wuyi',
  huangxing: 'wuyi',
  urban: 'wuyi',
  nanmenkou: 'nanmenkou',
  dongguashan: 'nanmenkou',
  'old-neighborhood': 'nanmenkou',
  pozi: 'pozi',
  taiping: 'pozi',
  'old-street': 'pozi',
  xiangjiang: 'xiangjiang',
  riverfront: 'xiangjiang',
  waterfront: 'xiangjiang',
  dufu: 'xiangjiang',
  juzizhou: 'juzizhou',
  'orange-isle': 'juzizhou',
  yuelu: 'yuelu',
  campus: 'yuelu',
  hexi: 'yuelu',
  'yuelu-academy': 'yuelu',
});

const LOCAL_WORD_OF_MOUTH_CATALOG = Object.freeze([
  Object.freeze({
    id: 'nanmenkou-beef-flat-noodle',
    districts: ['nanmenkou', 'wuyi', 'pozi'],
    spotName: Object.freeze({ zh: '南门口老粉店', en: 'Nanmenkou Noodle Shop' }),
    itemName: Object.freeze({ zh: '现炒辣椒炒肉扁粉', en: 'Wok-fried chili pork flat rice noodles' }),
    priceYuan: 14,
    baseWaitMin: 4,
    peakHours: [7, 9.5, 11.5, 13.5],
    note: Object.freeze({
      zh: '免费酸豆角剁椒管够，早中饭点现炒码子最香',
      en: 'Free pickled long beans & chopped chili; freshest wok toppings at breakfast and lunch.',
    }),
  }),
  Object.freeze({
    id: 'wuyi-chayan-youlan',
    districts: ['wuyi', 'pozi', 'xiangjiang'],
    spotName: Object.freeze({ zh: '五一广场茶颜', en: 'Wuyi Sq. Chayan' }),
    itemName: Object.freeze({ zh: '幽兰拿铁', en: 'Orchid Latte' }),
    priceYuan: 17,
    baseWaitMin: 3,
    peakHours: [14, 16.5, 18.5, 21],
    note: Object.freeze({
      zh: '建议点少冰标准糖，碧根果碎现撒趁早喝',
      en: 'Less ice & regular sugar works well; best before the pecan crumble softens.',
    }),
  }),
  Object.freeze({
    id: 'dongguashan-sausage',
    districts: ['nanmenkou', 'pozi', 'wuyi'],
    spotName: Object.freeze({ zh: '冬瓜山夜宵摊', en: 'Dongguashan Night Stall' }),
    itemName: Object.freeze({ zh: '现烤肉肠', en: 'Charcoal-grilled pork sausage' }),
    priceYuan: 3,
    baseWaitMin: 3,
    peakHours: [20, 24, 0, 2],
    note: Object.freeze({
      zh: '晚上九点后炭火最旺，配紫苏桃子姜 ¥12 正好解腻',
      en: 'Busiest after 21:00; pairs nicely with ¥12 perilla peach-ginger.',
    }),
  }),
  Object.freeze({
    id: 'pozi-stinky-tofu',
    districts: ['pozi', 'wuyi', 'xiangjiang'],
    spotName: Object.freeze({ zh: '坡子街老油锅', en: 'Pozi Street Tofu Cart' }),
    itemName: Object.freeze({ zh: '现炸黑臭豆腐（6片）', en: 'Fresh-fried black stinky tofu (6 pcs)' }),
    priceYuan: 10,
    baseWaitMin: 4,
    peakHours: [18, 23.5],
    note: Object.freeze({
      zh: '现戳灌蒜蓉辣椒汤才入味，刚出锅小心烫嘴',
      en: 'Garlic-chili broth ladled fresh into each piece — let it cool a moment.',
    }),
  }),
  Object.freeze({
    id: 'xiangjiang-sugar-oil-baba',
    districts: ['xiangjiang', 'juzizhou', 'pozi'],
    spotName: Object.freeze({ zh: '湘江中路巷口摊', en: 'Xiangjiang Rd. Alley Stall' }),
    itemName: Object.freeze({ zh: '桂花糖油粑粑（4个）', en: 'Osmanthus sugar-oil rice cakes (4 pcs)' }),
    priceYuan: 6,
    baseWaitMin: 3,
    peakHours: [15.5, 19.5],
    note: Object.freeze({
      zh: '现熬红糖挂浆，外脆里糯，顺手买一份边走边吃',
      en: 'Simmered brown sugar glaze, crisp outside and chewy inside.',
    }),
  }),
  Object.freeze({
    id: 'juzizhou-perilla-plum',
    districts: ['juzizhou', 'xiangjiang', 'yuelu'],
    spotName: Object.freeze({ zh: '洲头饮品亭', en: 'Isle Refreshment Kiosk' }),
    itemName: Object.freeze({ zh: '紫苏冰杨梅', en: 'Iced perilla bayberry cup' }),
    priceYuan: 12,
    baseWaitMin: 2,
    peakHours: [13, 19],
    note: Object.freeze({
      zh: '散步走热了来一杯酸甜解渴，杯底紫苏叶现捣',
      en: 'Tart and cooling after a river walk, with fresh muddled perilla leaf.',
    }),
  }),
  Object.freeze({
    id: 'yuelu-cold-noodle',
    districts: ['yuelu', 'juzizhou'],
    spotName: Object.freeze({ zh: '麓山南路小摊', en: 'Lushan South Rd. Stall' }),
    itemName: Object.freeze({ zh: '手工刮凉粉', en: 'Hand-scraped mung bean jelly' }),
    priceYuan: 8,
    baseWaitMin: 3,
    peakHours: [11.5, 13.5, 17, 20],
    note: Object.freeze({
      zh: '花生碎、萝卜丁和剁椒自己加，下课点排几分钟',
      en: 'Self-serve crushed peanuts, pickled radish & chili; short queue between classes.',
    }),
  }),
  Object.freeze({
    id: 'yuelu-sweet-wine',
    districts: ['yuelu', 'xiangjiang'],
    spotName: Object.freeze({ zh: '岳麓山脚早点铺', en: 'Yuelu Foothill Breakfast Shop' }),
    itemName: Object.freeze({ zh: '桂花甜酒冲蛋', en: 'Sweet fermented rice wine with egg' }),
    priceYuan: 9,
    baseWaitMin: 2,
    peakHours: [6.5, 10, 19, 22],
    note: Object.freeze({
      zh: '早晚微凉喝一碗暖胃，不爱太甜可以少放糖',
      en: 'Warm and comforting in cool morning or evening air; ask for less sugar if preferred.',
    }),
  }),
]);

function normalizeChangshaHour(rawHour) {
  const num = Number(rawHour);
  if (!Number.isFinite(num)) return 12;
  const wrapped = ((num % 24) + 24) % 24;
  return Number(wrapped.toFixed(4));
}

function normalizeChangshaWeather(rawWeather) {
  if (typeof rawWeather !== 'string') return 'clear';
  const key = rawWeather.trim().toLowerCase();
  if (key === 'storm' || key === 'thunderstorm' || key === 'heavy-rain' || key === 'squall') return 'storm';
  if (key === 'rain' || key === 'rainy' || key === 'drizzle' || key === 'shower') return 'rain';
  if (key === 'fog' || key === 'mist' || key === 'haze') return 'fog';
  if (key === 'overcast' || key === 'cloudy') return 'overcast';
  return 'clear';
}

function normalizeChangshaDistrict(rawDistrict) {
  if (typeof rawDistrict !== 'string') return CHANGSHA_DISTRICTS.wuyi;
  const key = rawDistrict.trim().toLowerCase();
  const canonical = Object.hasOwn(DISTRICT_ALIASES, key) ? DISTRICT_ALIASES[key] : 'wuyi';
  return CHANGSHA_DISTRICTS[canonical];
}

function normalizeDayOfWeek(rawDay) {
  const num = Number(rawDay);
  if (!Number.isFinite(num)) return 6;
  return ((Math.trunc(num) % 7) + 7) % 7;
}

function formatHourClock(hour) {
  const totalMinutes = Math.round(hour * 60) % (24 * 60);
  const hh = String(Math.floor(totalMinutes / 60)).padStart(2, '0');
  const mm = String(totalMinutes % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function resolveTimeSlot(hour) {
  if (hour >= 5 && hour < 7.5) return 'dawn';
  if (hour >= 7.5 && hour < 11) return 'morning';
  if (hour >= 11 && hour < 15.5) return 'midday';
  if (hour >= 15.5 && hour < 18.5) return 'afternoon';
  if (hour >= 18.5 && hour < 19.75) return 'blue-hour';
  if (hour >= 19.75 && hour < 22) return 'evening';
  return 'late-night';
}

function computeFeelsLikeC(hour, weather, districtInfo) {
  // Smooth Changsha diurnal curve peaking ~14:00 and settling around 22°C at 19:05 blue hour.
  const diurnal = 21.2 + 5.2 * Math.sin(((hour - 8.0) / 24) * Math.PI * 2);
  const weatherOffset = weather === 'storm' ? -4.5
    : weather === 'rain' ? -3.0
      : weather === 'fog' ? -1.5
        : weather === 'overcast' ? -1.0
          : 0;
  return Math.round(diurnal + weatherOffset - districtInfo.coolingC * 0.5);
}

function buildComfortSection(hour, weather, districtInfo) {
  const timeSlot = resolveTimeSlot(hour);
  const feelsLikeC = computeFeelsLikeC(hour, weather, districtInfo);
  const baseWind = weather === 'storm' ? 24 : weather === 'rain' ? 14 : timeSlot === 'blue-hour' ? 9 : 7;
  const windKmh = Math.round(baseWind + districtInfo.windBoostKmh);
  const windLabel = weather === 'storm'
    ? { zh: '阵风 5–6 级', en: 'Gusty wind (Beaufort 5–6)' }
    : weather === 'rain'
      ? { zh: '湿润偏风 3–4 级', en: 'Breezy wet air (Beaufort 3–4)' }
      : windKmh >= 11
        ? { zh: '江边清风 3 级', en: 'Fresh river breeze' }
        : { zh: '江边微风 2 级', en: 'Gentle river breeze' };

  let summary;
  let travelTip;

  if (weather === 'storm') {
    summary = {
      zh: `雷雨阵风 ${feelsLikeC}°C，短时雨势偏急`,
      en: `Thunderstorm ${feelsLikeC}°C with gusty downpours`,
    };
    travelTip = districtInfo.shelterHint;
  } else if (weather === 'rain') {
    summary = {
      zh: `小到中雨 ${feelsLikeC}°C，空气偏湿凉`,
      en: `Light-to-moderate rain ${feelsLikeC}°C, damp and cool`,
    };
    travelTip = {
      zh: '路面湿滑，骑共享电驴记得减速，短途优先走地铁或骑楼避雨',
      en: 'Slick roads — slow down on shared e-scooters or use metro passages and arcades.',
    };
  } else if (weather === 'fog') {
    summary = {
      zh: `江面轻雾 ${feelsLikeC}°C，能见度一般`,
      en: `River mist ${feelsLikeC}°C with reduced visibility`,
    };
    travelTip = {
      zh: '湘江大桥与沿江路段视线偏柔，骑行注意慢行，地铁通行不受影响',
      en: 'Take it slow biking across Xiangjiang Bridge; metro lines run normally.',
    };
  } else if (timeSlot === 'blue-hour') {
    summary = {
      zh: `江边微风 ${feelsLikeC}°C，散步吹风正舒服`,
      en: `${feelsLikeC}°C with a gentle river breeze — comfortable for an evening walk`,
    };
    travelTip = {
      zh: '湘江蓝调时刻刚起，晚高峰渐渐退去，沿江步行或慢骑共享单车都很惬意',
      en: 'Blue hour over the Xiangjiang as rush hour eases — pleasant for walking or a slow bike ride.',
    };
  } else if (timeSlot === 'late-night') {
    summary = {
      zh: `夜风微凉 ${feelsLikeC}°C，坡子街/冬瓜山夜宵正旺`,
      en: `Cool night air ${feelsLikeC}°C — Pozi Street and Dongguashan night stalls are in full swing`,
    };
    travelTip = {
      zh: '坡子街/冬瓜山夜宵正旺，地铁 23:00 收班后短途可骑共享电驴或打蓝的',
      en: 'Late-night stalls around Pozi Street and Dongguashan stay lively; use a shared e-scooter or blue taxi after the 23:00 last metro.',
    };
  } else if (timeSlot === 'midday' && weather === 'clear') {
    summary = {
      zh: `午间日照偏强 ${feelsLikeC}°C，户外略晒`,
      en: `Bright midday sun ${feelsLikeC}°C, warm outdoors`,
    };
    travelTip = {
      zh: '五一商圈优先走地下商业通道避晒，河西或江边步行记得补水',
      en: 'Use underground concourses around Wuyi Square to stay out of the sun, and carry water by the river.',
    };
  } else if (timeSlot === 'morning' && hour < 9.5) {
    summary = {
      zh: `早间清爽 ${feelsLikeC}°C，通勤人流渐密`,
      en: `Crisp morning ${feelsLikeC}°C as commuter traffic builds`,
    };
    travelTip = {
      zh: '早高峰五一大道车流偏密，进出中心城区坐地铁 1/2 号线更稳',
      en: 'Wuyi Avenue gets busy during morning rush; Metro Lines 1 & 2 are the steadiest option.',
    };
  } else {
    summary = {
      zh: `${weather === 'overcast' ? '多云柔和' : '晴朗通透'} ${feelsLikeC}°C，${windLabel.zh}`,
      en: `${weather === 'overcast' ? 'Overcast and mild' : 'Clear and pleasant'} ${feelsLikeC}°C, ${windLabel.en.toLowerCase()}`,
    };
    travelTip = {
      zh: '街头步行与共享单车都很顺手，短距离逛老街巷比开车更省找车位时间',
      en: 'Easy walking and cycling weather; old lanes are quicker on foot or bike than hunting for parking.',
    };
  }

  return {
    feelsLikeC,
    windKmh,
    windLabel,
    timeSlot,
    weather,
    summary,
    travelTip,
  };
}

function buildWaterfrontSchedule(hour, weather, dayOfWeek) {
  const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
  const weatherAdvisory = weather === 'storm';
  const cruiseSailings = isWeekend ? [19.5, 20.25, 21.0] : [19.5, 20.5, 21.25];
  const cruiseFareYuan = 118;

  const nextSailing = cruiseSailings.find(t => t > hour + 1 / 60) ?? null;
  const nextCruiseTime = nextSailing === null ? null : formatHourClock(nextSailing);
  const nextCruiseCountdownMin = nextSailing === null ? null : Math.max(1, Math.round((nextSailing - hour) * 60));

  if (weatherAdvisory) {
    return {
      isWeekend,
      hasFireworks: isWeekend,
      mode: 'weather-hold',
      fireworksTime: isWeekend ? '20:30' : null,
      fireworksCountdownMin: null,
      nextCruiseTime,
      nextCruiseCountdownMin,
      cruiseFareYuan,
      weatherAdvisory: true,
      headline: {
        zh: isWeekend ? '雷雨预警：橘子洲烟花与湘江夜游船可能临时调整' : '雷雨预警：湘江江景游船可能临时停航',
        en: isWeekend ? 'Storm advisory: Orange Isle fireworks & night cruises may pause' : 'Storm advisory: Xiangjiang river cruises may suspend sailings',
      },
      detail: {
        zh: `当前雨势较大，出发前留意码头广播；常态普通舱票价 ¥${cruiseFareYuan}，可先改走室内行程`,
        en: `Check pier announcements before heading out; standard cabin fare is ¥${cruiseFareYuan}.`,
      },
    };
  }

  if (isWeekend) {
    if (hour >= 16.0 && hour < 20.5) {
      const fireworksCountdownMin = Math.max(1, Math.round((20.5 - hour) * 60));
      const cruiseTextZh = nextCruiseTime
        ? `湘江夜游船下一班 ${nextCruiseTime}（约 ${nextCruiseCountdownMin} 分钟后开航，普通舱 ¥${cruiseFareYuan}）`
        : '湘江夜游船今日末班已开出';
      const cruiseTextEn = nextCruiseTime
        ? `Next Xiangjiang night cruise at ${nextCruiseTime} (in ${nextCruiseCountdownMin} min, ¥${cruiseFareYuan} standard cabin)`
        : 'Last Xiangjiang night cruise has departed';
      return {
        isWeekend: true,
        hasFireworks: true,
        mode: 'fireworks-countdown',
        fireworksTime: '20:30',
        fireworksCountdownMin,
        nextCruiseTime,
        nextCruiseCountdownMin,
        cruiseFareYuan,
        weatherAdvisory: false,
        headline: {
          zh: `橘子洲烟花倒计时 ${fireworksCountdownMin} 分钟（20:30 燃放）`,
          en: `Orange Isle fireworks in ${fireworksCountdownMin} min (20:30)`,
        },
        detail: {
          zh: `${cruiseTextZh}；湘江中路与杜甫江阁沿线视线开阔，20:00 后地铁 2 号线橘子洲站可能临时跳停`,
          en: `${cruiseTextEn}. Clear views along Xiangjiang Middle Rd.; Metro Line 2 may bypass Orange Isle station after 20:00.`,
        },
      };
    }
    if (hour >= 20.5 && hour < 21.0) {
      return {
        isWeekend: true,
        hasFireworks: true,
        mode: 'fireworks-live',
        fireworksTime: '20:30',
        fireworksCountdownMin: 0,
        nextCruiseTime,
        nextCruiseCountdownMin,
        cruiseFareYuan,
        weatherAdvisory: false,
        headline: {
          zh: '橘子洲烟花正在燃放（20:30–20:50）',
          en: 'Orange Isle fireworks in progress (20:30–20:50)',
        },
        detail: {
          zh: '21:00 散场后地铁 2 号线短时限流，建议在江边缓行 15 分钟再进站，或步行至五一广场分流',
          en: 'Expect brief crowd control on Metro Line 2 around 21:00 — strolling 15 min along the river avoids the rush.',
        },
      };
    }
    if (hour < 16.0) {
      return {
        isWeekend: true,
        hasFireworks: true,
        mode: 'fireworks-preview',
        fireworksTime: '20:30',
        fireworksCountdownMin: null,
        nextCruiseTime,
        nextCruiseCountdownMin,
        cruiseFareYuan,
        weatherAdvisory: false,
        headline: {
          zh: '今晚 20:30 有橘子洲烟花，湘江夜游船 19:30 起班',
          en: 'Orange Isle fireworks tonight at 20:30; night cruises start at 19:30',
        },
        detail: {
          zh: `杜甫江阁/三馆一厅码头登船（普通舱 ¥${cruiseFareYuan}），傍晚提前半小时到江边即可`,
          en: `Board at Du Fu Pavilion or Three-Halls Pier (¥${cruiseFareYuan} standard cabin); arriving 30 min early is plenty.`,
        },
      };
    }
    return {
      isWeekend: true,
      hasFireworks: true,
      mode: 'ended',
      fireworksTime: '20:30',
      fireworksCountdownMin: null,
      nextCruiseTime: null,
      nextCruiseCountdownMin: null,
      cruiseFareYuan,
      weatherAdvisory: false,
      headline: {
        zh: '今晚烟花与湘江夜游船均已收班',
        en: 'Tonight’s fireworks and Xiangjiang night cruises have wrapped up',
      },
      detail: {
        zh: `常态江景游船次日 19:30 起班（普通舱 ¥${cruiseFareYuan}），深夜江边步行吹风依旧安静舒服`,
        en: `Regular river cruises resume tomorrow at 19:30 (¥${cruiseFareYuan}); the riverfront remains quiet for a late walk.`,
      },
    };
  }

  // Weekdays: silently show regular Xiangjiang river cruise schedule without fireworks hype.
  if (nextCruiseTime) {
    return {
      isWeekend: false,
      hasFireworks: false,
      mode: 'regular-cruise',
      fireworksTime: null,
      fireworksCountdownMin: null,
      nextCruiseTime,
      nextCruiseCountdownMin,
      cruiseFareYuan,
      weatherAdvisory: false,
      headline: {
        zh: `常态江景游船：下一班 ${nextCruiseTime}（普通舱 ¥${cruiseFareYuan}）`,
        en: `Regular Xiangjiang river cruise: next sailing ${nextCruiseTime} (¥${cruiseFareYuan})`,
      },
      detail: {
        zh: `工作日固定班次 19:30 / 20:30 / 21:15，杜甫江阁与三馆一厅码头就近登船，人少免排长队`,
        en: `Weekday sailings at 19:30, 20:30 & 21:15 from Du Fu Pavilion and Three-Halls Pier, with short queues.`,
      },
    };
  }
  return {
    isWeekend: false,
    hasFireworks: false,
    mode: 'ended',
    fireworksTime: null,
    fireworksCountdownMin: null,
    nextCruiseTime: null,
    nextCruiseCountdownMin: null,
    cruiseFareYuan,
    weatherAdvisory: false,
    headline: {
      zh: '常态江景游船今日已收班（明日 19:30 首班）',
      en: 'Regular river cruises have ended for today (next sailing tomorrow 19:30)',
    },
    detail: {
      zh: `工作日普通舱 ¥${cruiseFareYuan}，三班分别为 19:30 / 20:30 / 21:15`,
      en: `Weekday standard cabin is ¥${cruiseFareYuan}, with sailings at 19:30, 20:30, and 21:15.`,
    },
  };
}

function isWithinPeakWindows(hour, windows) {
  for (let i = 0; i < windows.length; i += 2) {
    if (hour >= windows[i] && hour <= windows[i + 1]) return true;
  }
  return false;
}

function buildLocalWordOfMouth(hour, weather, districtInfo) {
  const ranked = LOCAL_WORD_OF_MOUTH_CATALOG
    .map((entry, idx) => {
      const localMatch = entry.districts[0] === districtInfo.id ? 2 : entry.districts.includes(districtInfo.id) ? 1 : 0;
      const inPeak = isWithinPeakWindows(hour, entry.peakHours);
      return { entry, score: localMatch * 4 + (inPeak ? 2 : 0), idx };
    })
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
    .slice(0, 3);

  return ranked.map(({ entry }) => {
    const inPeak = isWithinPeakWindows(hour, entry.peakHours);
    const weatherDelta = weather === 'storm' ? -2 : weather === 'rain' ? -1 : 0;
    const peakBoost = inPeak ? 3 : 0;
    const waitMinutes = Math.max(1, entry.baseWaitMin + peakBoost + weatherDelta);
    const waitHintZh = inPeak ? `高峰约等 ${waitMinutes} 分钟` : `当前约等 ${waitMinutes} 分钟`;
    const waitHintEn = inPeak ? `~${waitMinutes} min wait at peak` : `~${waitMinutes} min wait now`;

    return {
      id: entry.id,
      district: entry.districts[0],
      spotName: entry.spotName,
      itemName: entry.itemName,
      priceYuan: entry.priceYuan,
      waitMinutes,
      note: entry.note,
      line: {
        zh: `${entry.spotName.zh}${entry.itemName.zh} ¥${entry.priceYuan} · ${waitHintZh} · ${entry.note.zh}`,
        en: `${entry.spotName.en} ${entry.itemName.en} ¥${entry.priceYuan} · ${waitHintEn} · ${entry.note.en}`,
      },
    };
  });
}

export function buildChangshaLifeFeed(options = {}) {
  const safe = options && typeof options === 'object' ? options : {};
  const hour = normalizeChangshaHour(safe.hour);
  const weather = normalizeChangshaWeather(safe.weather);
  const districtInfo = normalizeChangshaDistrict(safe.district);
  const dayOfWeek = normalizeDayOfWeek(safe.dayOfWeek);

  return {
    meta: {
      hour,
      timeText: formatHourClock(hour),
      weather,
      district: districtInfo.id,
      districtName: districtInfo.name,
      dayOfWeek,
    },
    comfort: buildComfortSection(hour, weather, districtInfo),
    waterfrontSchedule: buildWaterfrontSchedule(hour, weather, dayOfWeek),
    localWordOfMouth: buildLocalWordOfMouth(hour, weather, districtInfo),
  };
}

function deterministicArrival(headwayMin, minuteOfDay, salt) {
  const span = Math.max(2, Math.floor(headwayMin / 2));
  const offset = (minuteOfDay + salt) % span;
  return Math.max(1, headwayMin - offset);
}

export function estimateNearbyTransitArrivals(options = {}) {
  const safe = options && typeof options === 'object' ? options : {};
  const hour = normalizeChangshaHour(safe.hour);
  const weather = normalizeChangshaWeather(safe.weather);
  const districtInfo = normalizeChangshaDistrict(safe.district);
  const minuteOfDay = Math.round(hour * 60);

  const isMorningPeak = hour >= 7.5 && hour < 9.5;
  const isEveningPeak = hour >= 17.5 && hour < 19.75;
  const isPeak = isMorningPeak || isEveningPeak;
  const isMetroInService = hour >= 6.5 && hour < 23.0;
  const isMetroLate = hour >= 21.5 && hour < 23.0;
  const isBusInService = hour >= 6.0 && hour < 22.5;
  const isBusLate = hour >= 21.0 && hour < 22.5;
  const isMaglevInService = hour >= 7.0 && hour < 22.5;

  const roadWeatherDelay = weather === 'storm' ? 3 : weather === 'rain' ? 2 : weather === 'fog' ? 1 : 0;

  const metro = districtInfo.metroLines.map((line, index) => {
    if (!isMetroInService) {
      return {
        mode: 'metro',
        lineId: line.lineId,
        name: line.name,
        station: line.station,
        inService: false,
        headwayMin: null,
        nextArrivalMin: null,
        baseFareYuan: 2,
        typicalFareRangeYuan: [2, 5],
        serviceHours: '06:30–23:00',
        statusText: {
          zh: '已收班（首班 06:30），可骑共享电驴或打车',
          en: 'Closed for the night (first train 06:30) — try a shared e-scooter or taxi',
        },
        fareHint: {
          zh: '起步 ¥2，市内常见 ¥2–¥5',
          en: 'From ¥2, typically ¥2–¥5 across downtown',
        },
      };
    }
    const headwayMin = isPeak ? line.peakHeadway : isMetroLate ? line.lateHeadway : line.regularHeadway;
    const nextArrivalMin = deterministicArrival(headwayMin, minuteOfDay, index * 3 + 1);
    return {
      mode: 'metro',
      lineId: line.lineId,
      name: line.name,
      station: line.station,
      inService: true,
      headwayMin,
      nextArrivalMin,
      baseFareYuan: 2,
      typicalFareRangeYuan: [2, 5],
      serviceHours: '06:30–23:00',
      statusText: {
        zh: isPeak
          ? `高峰约 ${headwayMin} 分钟一班，下一班约 ${nextArrivalMin} 分钟到站`
          : isMetroLate
            ? `收班前约 ${headwayMin} 分钟一班，下一班约 ${nextArrivalMin} 分钟到站`
            : `平峰约 ${headwayMin} 分钟一班，下一班约 ${nextArrivalMin} 分钟到站`,
        en: isPeak
          ? `Peak headway ~${headwayMin} min; next train in ~${nextArrivalMin} min`
          : isMetroLate
            ? `Late-evening headway ~${headwayMin} min; next train in ~${nextArrivalMin} min`
            : `Regular headway ~${headwayMin} min; next train in ~${nextArrivalMin} min`,
      },
      fareHint: {
        zh: '起步 ¥2，市内常见 ¥2–¥5',
        en: 'From ¥2, typically ¥2–¥5 across downtown',
      },
    };
  });

  const bus = districtInfo.busRoutes.map((route, index) => {
    if (!isBusInService) {
      return {
        mode: 'bus',
        routeId: route.routeId,
        name: route.name,
        stop: route.stop,
        inService: false,
        headwayMin: null,
        nextArrivalMin: null,
        baseFareYuan: 2,
        typicalFareRangeYuan: [2, 2],
        serviceHours: '06:00–22:30',
        statusText: {
          zh: '已收班（首班 06:00），可骑共享电驴或打车',
          en: 'Bus service ended (first bus 06:00) — take a shared e-scooter or taxi',
        },
        fareHint: {
          zh: '全程一票制 ¥2',
          en: 'Flat fare ¥2',
        },
      };
    }
    const baseHeadway = isPeak ? route.peakHeadway : isBusLate ? route.lateHeadway : route.regularHeadway;
    const headwayMin = baseHeadway + roadWeatherDelay;
    const nextArrivalMin = deterministicArrival(headwayMin, minuteOfDay, index * 5 + 2);
    const delayTagZh = roadWeatherDelay > 0 ? '（雨雾路况略慢）' : '';
    const delayTagEn = roadWeatherDelay > 0 ? ' (slower in wet/misty traffic)' : '';
    return {
      mode: 'bus',
      routeId: route.routeId,
      name: route.name,
      stop: route.stop,
      inService: true,
      headwayMin,
      nextArrivalMin,
      baseFareYuan: 2,
      typicalFareRangeYuan: [2, 2],
      serviceHours: '06:00–22:30',
      statusText: {
        zh: `约 ${headwayMin} 分钟一班，下一班约 ${nextArrivalMin} 分钟到站${delayTagZh}`,
        en: `Every ~${headwayMin} min; next bus in ~${nextArrivalMin} min${delayTagEn}`,
      },
      fareHint: {
        zh: '全程一票制 ¥2',
        en: 'Flat fare ¥2',
      },
    };
  });

  const maglevHeadway = weather === 'storm' ? 12 : 10;
  const maglev = isMaglevInService
    ? {
      mode: 'maglev',
      lineId: 'changsha-maglev',
      name: { zh: '长沙磁浮快线', en: 'Changsha Maglev Express' },
      station: { zh: '磁浮高铁站（地铁 2 号线长沙南站换乘）', en: 'Maglev High-Speed Rail Sta. (transfer via Metro Line 2)' },
      inService: true,
      headwayMin: maglevHeadway,
      nextArrivalMin: deterministicArrival(maglevHeadway, minuteOfDay, 4),
      baseFareYuan: 10,
      fullFareYuan: 20,
      typicalFareRangeYuan: [10, 20],
      serviceHours: '07:00–22:30',
      statusText: {
        zh: `约 ${maglevHeadway} 分钟一班，下一班约 ${deterministicArrival(maglevHeadway, minuteOfDay, 4)} 分钟发车（往返黄花机场约 19 分钟）`,
        en: `Every ~${maglevHeadway} min; next departure in ~${deterministicArrival(maglevHeadway, minuteOfDay, 4)} min (~19 min to Huanghua Airport)`,
      },
      fareHint: {
        zh: '至磁浮㮾梨 ¥10，全程至黄花机场 ¥20',
        en: '¥10 to Langli, ¥20 full trip to Huanghua Airport',
      },
    }
    : {
      mode: 'maglev',
      lineId: 'changsha-maglev',
      name: { zh: '长沙磁浮快线', en: 'Changsha Maglev Express' },
      station: { zh: '磁浮高铁站（地铁 2 号线长沙南站换乘）', en: 'Maglev High-Speed Rail Sta. (transfer via Metro Line 2)' },
      inService: false,
      headwayMin: null,
      nextArrivalMin: null,
      baseFareYuan: 10,
      fullFareYuan: 20,
      typicalFareRangeYuan: [10, 20],
      serviceHours: '07:00–22:30',
      statusText: {
        zh: '已收班（07:00–22:30），夜间往返机场建议打车或坐机场大巴',
        en: 'Closed (07:00–22:30) — take a taxi or airport shuttle at night',
      },
      fareHint: {
        zh: '至磁浮㮾梨 ¥10，全程至黄花机场 ¥20',
        en: '¥10 to Langli, ¥20 full trip to Huanghua Airport',
      },
    };

  const period = !isMetroInService ? 'closed' : isPeak ? 'peak' : isMetroLate ? 'late-service' : 'regular';
  const allRailClosed = !isMetroInService && !isMaglevInService;
  const fallbackAdvice = !isMetroInService
    ? {
      zh: '地铁与常规公交已收班，短途可骑共享电驴（起步 ¥2/15分钟）或打长沙蓝的（夜间起步 ¥10）',
      en: 'Metro and regular buses have ended service — ride a shared e-scooter (from ¥2/15 min) or take a Changsha taxi (¥10 night base fare).',
    }
    : null;

  return {
    hour,
    timeText: formatHourClock(hour),
    district: districtInfo.id,
    districtName: districtInfo.name,
    weather,
    period,
    allRailClosed,
    fallbackAdvice,
    metro,
    bus,
    maglev,
    services: [...metro, ...bus, maglev],
  };
}
