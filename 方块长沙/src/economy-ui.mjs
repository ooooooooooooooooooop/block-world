import {
  ACTIVITIES, CURRENCY, DEFAULT_FISHING_LOADOUT, FISHING_BAITS, FISHING_RODS, FISHING_ROD_RENTAL_SKU, PRODUCTS,
  quoteProduct, quoteSharedRideFee, quoteVehicleRental, resolvePricingTimeBand,
  SCOOTER_SKU, SCOOTER_RENTAL_SKU, SHARED_MOBILITY_RATES, VEHICLE_PRODUCTS,
} from './economy-catalog.mjs';
import { resolveVehicleEntitlement, SCOOTER_PERFORMANCE_PARTS } from './scooter-contract.mjs';
import { ECONOMY_CODES, economyResult } from './economy-core.mjs';
import { BARBER_SERVICES, BARBER_SHOP, FASHION_ITEMS, SERVICE_SHOPS } from './fashion-barber.mjs';
import { CHARACTER_V2_OPTIONS } from './character-creator-v2.mjs';
import { getMarketSpecies, quoteFishSale } from './fish-market.mjs';
import { FISHING_CATCH_POOL_V2 } from './fishing-catalog.mjs';
import streetLife from '../data/street-life.json' with { type: 'json' };
import { getNightMarketRushWave, getNightMarketStall, NIGHT_MARKET_MENU, NIGHT_MARKET_STALL, quoteNightMarketOrder, quoteNightMarketCombo } from './night-market.mjs';
import { FURNITURE_CATALOG } from './home-furniture.mjs';
import { formatCoins } from './r17-offers.mjs';
import { getLocale, localizedPack, localizedText, message, t } from './i18n.mjs';
import { requiresRentalShop } from './rental-shop.mjs';
import { compareVehicles } from './phone-app-features.mjs';
import { resolveUniversalVehicleEntitlement, VEHICLE_CATALOG, VEHICLE_CATEGORIES, vehicleSpec } from './vehicle-contract.mjs';
import {
  MILK_TEA_BRANDS, MILK_TEA_ICE, MILK_TEA_SIZES, MILK_TEA_SWEETNESS, MILK_TEA_TOPPINGS,
  milkTeaIceChoices, quoteMilkTeaOrder,
} from './changsha-milktea.mjs';
import {
  NOODLE_EXTRAS, NOODLE_HEAT, NOODLE_MAINS, NOODLE_SHOPS, NOODLE_SIDES,
  NOODLE_STYLES, quoteNoodleBowl,
} from './noodle-shop.mjs';
import { renderChoiceChips, renderOrderCardShell, renderOrderReceipt } from './order-sheet-ui.mjs';

const C = ECONOMY_CODES;

import { evaluateLeaseStatus, HOUSING_CATALOG } from './housing-catalog.mjs';
export { commitCityLifeDebit, commitFoodOrder, commitNoodleShiftPay } from './economy-store.mjs';

const escape = text => String(text ?? '').replace(/[&<>"']/g, ch => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}[ch]));

export const ECONOMY_KIND_LABELS = Object.freeze({
  consumable: '消耗品',
  reusable: '重复玩具',
  wearable: '穿戴装扮',
  'fishing-rod': '钓竿',
  'fishing-bait': '鱼饵',
  vehicle: '车辆',
  'vehicle-rental': '租用券',
  'vehicle-part': '改装件',
  phone: '手机',
});

export const ECONOMY_SLOT_LABELS = Object.freeze({
  head: '头饰',
  wrist: '腕饰',
  paint: '车漆',
  horn: '喇叭',
  rear: '车尾',
  front: '车头',
  wind: '挡风',
  tire: '轮胎',
  suspension: '后悬挂',
});

const FACTORY_LABELS = Object.freeze({
  paint: '原厂车漆', horn: '原厂喇叭', rear: '原厂后座', front: '原厂车头', wind: '无挡风被',
  tire: '原厂轮胎', suspension: '原厂后簧',
});

const RARITY_LABELS = Object.freeze({
  common: '常见',
  uncommon: '少见',
  rare: '稀有',
});

export const VEHICLE_CATEGORY_LABELS = Object.freeze({
  bicycle: '自行车',
  ebike: '电动车',
  moped: '踏板摩托',
  motorcycle: '跨骑摩托',
  'trike-van': '三轮与商用',
  car: '城市四轮汽车',
  shared: '共享出行',
});

const VEHICLE_ACTION_LABELS = Object.freeze({
  'test-drive': '免费试驾', 'single-rent': '次租', 'day-rent': '日租', 'trade-in-vehicle': '二手置换',
});

export const ECONOMY_PRODUCT_DESCRIPTIONS = Object.freeze({
  'confetti-cannon': '拉响一把彩纸，在街头撒出热闹烟火感。',
  'funny-mask': '戴上搞怪头套，回头率瞬间拉满。',
  'hot-milk-tea': '来一杯鲜奶茶，也能递给身旁的街坊或朋友。',
  'iced-drink': '来一杯冰爽饮品解暑，同样支持赠饮分享。',
  'bubble-wand': '随时在街角吹出一串漂浮泡泡，可反复玩耍。',
  'novelty-horn': '按响街头搞怪喇叭，和路人打个热闹招呼。',
  'glow-bracelet': '佩戴在手腕上的夜光手环，夜晚逛街更显眼。',
  'bouncing-duck-hat': '走路会跟着轻轻弹跳的小鸭帽，自在又俏皮。',
  'folding-stool': '随身一折就坐，湘江边吹晚风、巷口排队嗦粉神器',
  'glow-wand': '橘子洲烟花夜与解放西街头打 call 必备，自发光材质零点光源',
  'mini-fan': '长沙火炉夏日续命小风扇，手持一按清风扑面',
  'badminton-racket': '晚风微凉，小区楼下或操场边随时挥拍来一局',
  'rod-rental': '租一支入门竿，抛竿时消耗一次租用。',
  'bamboo-rod': '手感均衡的入门竹竿，买下后可反复使用。',
  'elastic-rod': '韧性更好，缓冲急冲鱼的爆发拉力，张力更容易稳住。',
  'carbon-rod': '轻巧灵敏，收线更快、控线更利落，适合挑战大鱼。',
  'plain-bait-pack': '一包 20 份（可用 20 竿），每竿消耗 1 份。',
  'quick-bait': '香味散得快，等鱼咬钩时间缩短约 25%（每竿消耗 1 份）。',
  'large-fish-bait': '重窝诱大物，大鱼上钩几率提升 60%（每竿消耗 1 份）。',
  'surge-fish-bait': '更易吸引翘嘴、桂鱼、鲢鱼等急冲型鱼类（每竿消耗 1 份）。',
  [SCOOTER_SKU]: '可长久使用，也能换车漆、喇叭和前后配件。',
  [SCOOTER_RENTAL_SKU]: '下一次成功骑上电驴时使用，租用车保留原厂配置。',
  bike: { zh: '通勤车架，能捎一格小件货物。', en: 'Commuter frame with room for one small item.' },
  'road-bike': '踩踏响应直接，硬朗车架传回更多路感。',
  skateboard: '短轴距，转向灵活，适合穿过窄巷。',
  'folding-bike': { zh: '车架轻巧，仍能搭载少量货物。', en: 'Lightweight frame with room for a small load.' },
  'smart-ebike': '低速好控制，过路缝比打工电驴更柔和。',
  'retro-moped': '加速快，适合沿主路骑行。',
  'sport-moto': '油门响应快，悬挂偏硬，路面起伏更直接。',
  'cargo-trike': '敞开式货斗，可装载大件货物。',
  'canopy-trike': '带顶棚的货运三轮，转弯需要留出空间。',
  'micro-ev': '紧凑四轮代步车，适合走主路。',
  'changsha-taxi': '长沙街头常见的出租车型，适合沿主路巡游。',
  'food-van': '车身宽，载货空间大，适合在主路行驶。',
  'hybrid-sedan': '绿牌三厢，起步平顺，后备厢可装四格货物。',
  'city-hatchback': '短尾两厢，转弯省空间，适合在街口掉头。',
  'star-hatch': '小巧两厢，过接缝比剁椒鱼头更柔和。',
  'urban-suv': '高底盘配车顶行李架，雨天更稳，可载五格、最多 180 公斤。',
  'sport-coupe': '低趴溜背配尾翼，起步快，刹车干脆。',
  'cargo-van': '平顶方厢配侧滑门，可载六格、最多 260 公斤。',
  'luxury-suv': '悬挂滤震柔和，后排安静，能装六格行李。',
  'luxury-sedan': '滤震与隔音出色，后排几乎听不见路面杂音。',
  'hardcore-g': '坐姿高、视野开阔，悬挂比豪华轿车硬朗。',
  supercar: '低坐姿带来直接路感，起步和制动都很迅速。',
  'heavy-adv': '高坐姿配柔韧悬挂，过起伏路面更从容。',
  'scooter-paint-xiangjiang-blue': '换上清透的湘江蓝车漆。',
  'scooter-paint-chili-red': '换上醒目的辣椒红车漆。',
  'scooter-horn-dual': '把原厂提示音换成双音电子喇叭。',
  'scooter-rear-delivery-box': '后座装上醒目的橙色配送尾箱。',
  'scooter-rear-utility-box': '后座装上低调的实用尾箱。',
  'scooter-front-rattan-basket': '车头加上一只藤纹前篮。',
  'scooter-wind-plaid-quilt': '在车头挂上一床格纹挡风被。',
  [SCOOTER_PERFORMANCE_PARTS.tire]: '雨天刹车更利落，转向打滑更少。',
  [SCOOTER_PERFORMANCE_PARTS.suspension]: '减轻车身俯仰晃动，重载起步和爬坡更稳。',
  'pixel-mini': '紧凑直屏 · 单手操作',
  'outdoor-rugged': '防水护角 · 雨天弱信号增强',
  'photo-ultra': '大底传感器 · 长焦 · 胶片与夜景滤镜',
  'sleek-titanium': '轻薄钛金属 · 胶囊状态栏',
  'fold-pro': '内外双屏 · 展开支持分屏',
});

export const ECONOMY_ACTIVITY_DESCRIPTIONS = Object.freeze({
  'street-stall-order': '在街头小吃摊接单、按要求配料控火并及时交付，完成后结算长沙币。',
});

const LOCATION_ERRORS = Object.freeze({
  OUT_OF_SHOP_RANGE: '请前往对应门店办理',
  activity_busy: '请先结束当前活动。',
  HANDS_FULL: '手上已有食物，请先吃完。',
  NIGHT_MARKET_TICKET_NOT_FOUND: '找不到这张取餐票。',
  NIGHT_MARKET_NOT_HELD: '请先凭票取餐。',
  NIGHT_MARKET_STALL_MISMATCH: '摊位已切换，请确认当前摊位后再下单。',
  UNKNOWN_NIGHT_MARKET_STALL: '找不到对应的夜市摊位，请走近摊位后再试。',
  FACE_LOCKED_AFTER_CREATION: '角色创建后，五官与肤色已锁定。',
  dealer_required: { zh: '请前往对应门店办理：五一广场车行、湘江风光带名车馆或太平老城机车店。', en: 'Visit a dealer at Wuyi Square, the Xiang River Promenade, or Taiping Old Street.' },
  shop_required: { zh: '请前往对应门店办理：走近街边商铺或小吃摊。', en: 'Visit a street shop or food stall to make this purchase.' },
  fish_market_required: { zh: '请前往对应门店办理：杜甫江阁南侧湘江步道的鱼获收购点。', en: 'Sell your catch at the riverside market south of Dufu Pavilion.' },
});

export const ECONOMY_ERROR_MESSAGES = Object.freeze({
  DRIVER_NO_ROAD: '附近暂时没有可用的订单。',
  DRIVER_ORDER_EXPIRED: '订单已过期，请刷新。',
  DRIVER_MOTION_LOST: '行程中断，订单已取消。',
  DRIVER_CREDIT_FAILED: '车费入账失败，正在重试。',
  VEHICLE_INELIGIBLE: '当前车辆不符合这笔订单的要求。',
  'housing-deposit-pending': '请先领取上一份租约的押金。',
  'home-access-required': '此房源需要有效租约或产权。',
  'vehicle-unavailable': '车辆当前不可用。',
  'vehicle-in-use': '请先结束当前用车。',
  'vehicle-does-not-fit': '车辆尺寸超出车位规格。',
  'slot-occupied': '车位已被占用。',
  'stale-reservation': '取车预留已失效。',
  'garage-nearby-required': '请到房源的车库入口办理。',
  'garage-stop-required': '请将自有车辆停稳并下车。',
  [C.OK]: '操作已完成。',
  [C.INVALID_STATE]: '账本状态异常，请刷新后重试。',
  [C.INVALID_ID]: '操作编号无效，请重试。',
  [C.UNKNOWN_ACTIVITY]: '未识别的街头活动。',
  [C.INVALID_OUTCOME]: '活动结算结果无效。',
  [C.DUPLICATE_SETTLEMENT]: '该笔活动奖励已结算过。',
  [C.DUPLICATE_OPERATION]: '该笔操作已处理，请勿重复提交。',
  [C.UNKNOWN_SKU]: '未找到对应的商品。',
  [C.INVALID_QUANTITY]: '购买数量无效。',
  [C.AMOUNT_OVERFLOW]: '金额超出可记录范围。',
  [C.INSUFFICIENT_FUNDS]: { zh: '长沙币余额不足。', en: 'Insufficient Changsha Coins.' },
  [C.INSUFFICIENT_STOCK]: '背包内没有可用库存。',
  [C.ALREADY_OWNED]: '已拥有该物品，无需重复购买。',
  [C.QUOTE_CHANGED]: '价格已更新，请确认后再购买。',
  [C.VEHICLE_REQUIRED]: '需要拥有电驴才能改装，租用车使用原厂配置。',
  [C.INVALID_VEHICLE_INPUT]: '载具操作无效，请重试。',
  [C.VEHICLE_RENTAL_ACTIVE]: '已有有效的试驾或租用，请结束后再试。',
  [C.VEHICLE_PAYMENT_UNVERIFIED]: '找不到可核验的购车记录，暂无法置换。',
  RENTAL_SHOP_REQUIRED: '租用此车请到专门租车门店提车和还车。',
  INVALID_FOOD_ORDER: '请核对点单选项。',
  NOODLE_WRONG_STEP: '请按粉单工序操作。',
  NOODLE_WRONG_PREPARATION: '这份和粉单对不上，再看一眼。',
  NOODLE_ROOM_REQUIRED: '请先加入局域网房间再开启联机协作',
  NOODLE_UNSUPPORTED: '当前房间服务暂不支持米粉铺协作。',
  NOODLE_ACTOR_REQUIRED: '请先加入班次并认领工位。',
  NOODLE_SHIFT_FULL: '这个班次已有四位店员。',
  NOODLE_STATION_TAKEN: '好友已认领这个工位。',
  NOODLE_RECEIPTS_BUSY: { zh: '工钱回执暂时积压，请稍后出餐。', en: 'Wage receipts are queued. Try serving again shortly.' },
  COOP_SEND_FAILED: '房间操作暂未送达，请重试。',
  [C.MOUNT_FAILED]: '这里暂时无法骑行，换个宽敞的地方再试。',
  [C.RIDE_ACTIVE]: '请先结束当前骑行。',
  [C.NO_ACTIVE_RIDE]: '当前没有租用骑行。',
  [C.INVALID_DELIVERY_INPUT]: '配送操作无效，请重试。',
  [C.DELIVERY_ACTIVE]: '已有配送进行中。',
  [C.DELIVERY_VEHICLE_CAPACITY]: '当前车辆装不下这单货。',
  [C.UNKNOWN_DELIVERY_ROUTE]: '未找到这条配送路线。',
  [C.NO_ACTIVE_DELIVERY]: '当前没有进行中的配送。',
  [C.DELIVERY_VERSION_CHANGED]: '配送路线已经更新，请重新接单。',
  [C.INVALID_CHECKPOINT]: '请先经过地图标出的下一处配送点。',
  [C.INVALID_RIDE_EVIDENCE]: '配送骑行记录无效。',
  [C.DELIVERY_INCOMPLETE]: '还有配送路段未完成。',
  [C.INVALID_DELIVERY_ENDPOINT]: '请到指定取货点或交货点再操作。',
  ride_challenge_unavailable: '暂时无法发起或更新骑行比拼。',
  [C.NOT_USABLE]: '该物品属于穿戴装扮，请在背包中装备。',
  [C.NOT_EQUIPPABLE]: '该物品无法装备。',
  [C.ALREADY_EQUIPPED]: '该装扮已经装备在身上了。',
  [C.INVALID_TARGET]: '附近没有可赠饮的对象，请走近街坊或朋友再试。',
  [C.NOT_GIFTABLE]: '该物品暂不支持赠饮。',
  [C.DUPLICATE_CAST]: '本次抛竿已记录，请勿重复提交。',
  [C.UNKNOWN_CAST]: '未找到对应的抛竿记录。',
  [C.INVALID_CATCH]: '渔获数据无效，无法入篓或出售。',
  [C.CATCH_NOT_IN_BASKET]: '鱼篓中未找到这条鱼获。',
  [C.CATCH_ALREADY_RESOLVED]: '这条鱼获已处理过了。',
  [C.DB_UNAVAILABLE]: '本地账本暂不可用，商店与背包当前仅可浏览。',
  [C.TRANSACTION_ABORTED]: '账本写入中断，请稍后重试。',
  [C.STORE_CLOSED]: '本地账本已关闭，请重新打开页面后再试。',
});

const SHOP_MARKUP_LABELS = Object.freeze({
  'wuyi-shop': Object.freeze({ zh: '五一门店 +6%', en: 'Wuyi shop +6%' }),
  'taiping-stall': Object.freeze({ zh: '太平街摊位 -6%', en: 'Taiping stall -6%' }),
  'riverside-kiosk': Object.freeze({ zh: '江边亭 +3%', en: 'Riverside kiosk +3%' }),
  'vehicle-dealer': Object.freeze({ zh: '车行门店 +4%', en: 'Dealership +4%' }),
});

const TIME_MARKUP_LABELS = Object.freeze({
  morning: Object.freeze({ zh: '早间 -3%', en: 'Morning -3%' }),
  evening: Object.freeze({ zh: '晚间 +3%', en: 'Evening +3%' }),
  'late-night': Object.freeze({ zh: '夜间 +5%', en: 'Late-night +5%' }),
});

function formatSharedBikeRateSummary() {
  const rate = SHARED_MOBILITY_RATES['shared-bike'];
  const startFare = quoteSharedRideFee('shared-bike', 1) ?? rate?.intervalFee ?? 2;
  const intervalMin = rate ? Math.round(rate.intervalMs / 60_000) : 30;
  return localizedText({
    zh: `${formatCoins(startFare)}/${intervalMin} 分钟`,
    en: `${formatCoins(startFare)}/${intervalMin} min`,
  });
}

export function describeVehiclePriceDelta(basePrice, quotedPrice, context = {}) {
  if (!Number.isFinite(basePrice) || !Number.isFinite(quotedPrice) || basePrice === quotedPrice) return '';
  const factors = [];
  if (context?.shopId && Object.hasOwn(SHOP_MARKUP_LABELS, context.shopId)) {
    factors.push(localizedText(SHOP_MARKUP_LABELS[context.shopId]));
  }
  const timeBand = resolvePricingTimeBand(context ?? {});
  if (timeBand && Object.hasOwn(TIME_MARKUP_LABELS, timeBand)) {
    factors.push(localizedText(TIME_MARKUP_LABELS[timeBand]));
  }
  if (context?.weather === 'rain') {
    factors.push(localizedText({ zh: '雨天 -3%', en: 'Rain -3%' }));
  }
  const reason = factors.length
    ? factors.join(localizedText({ zh: '、', en: ', ' }))
    : localizedText({ zh: '门店/时段浮动', en: 'shop/time adjustment' });
  return localizedText({
    zh: `车行基准价 ${formatCoins(basePrice)} → 门店实价 ${formatCoins(quotedPrice)}（${reason}）`,
    en: `Dealer base ${formatCoins(basePrice)} → Shop live ${formatCoins(quotedPrice)} (${reason})`,
  });
}

export { formatCoins };

const comparisonRows = [
  ['购车价', 'priceYuan', '¥'], ['日租价', 'dayRentYuan', '¥'],
  ['极速', 'topSpeedKmh', ' km/h'], ['座位数', 'seats', ''],
  ['货位数', 'cargoSlots', ''], ['载重', 'cargoWeightKg', ' kg'],
  ['加速', 'accelerationMps2', ' m/s²'], ['制动', 'brakeMps2', ' m/s²'],
  ['转弯半径', 'turningRadiusMeters', ' m'], ['滤震', 'suspensionComfort', '%'],
  ['隔音', 'cabinIsolation', '%'], ['乘坐舒适度', 'passengerComfort', '%'],
];

export function mountVehicleComparison(container, { onLocate, selection, onChange } = {}) {
  const escape = value => String(value).replace(/[&<>"']/g, char =>
    ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[char]);
  const options = Object.values(VEHICLE_CATALOG).map(({ id, name }) =>
    `<option value="${id}">${escape(t(name))}</option>`).join('');
  const number = new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 2 });
  const display = (value, unit) => unit === '¥' ? '¥' + number.format(value) :
    number.format(unit === '%' ? value * 100 : value) + unit;
  const powertrains = { pedal:'人力', electric:'纯电', 'gas-cvt':'燃油无级变速',
    hybrid:'混合动力', 'sport-high-rev':'高转速燃油' };
  const steering = { lean:'倾身转向', trike:'三轮转向', ackermann:'阿克曼转向' };
  const catalogCards = Object.values(VEHICLE_CATALOG).map(car => {
    const compared = compareVehicles(car.id, car.id);
    const info = compared?.ok ? compared.a : null;
    const typeLabel = escape(t(powertrains[info?.powertrain ?? car.powertrain] ?? car.powertrain ?? ''));
    const priceYuan = info?.priceYuan ?? car.price ?? 0;
    const dayRentYuan = info?.dayRentYuan ?? car.dayRentalPrice ?? 0;
    const shopId = info?.shopId ?? null;
    const isSharedBase = car.id === 'bike';
    const sharedBikeRateText = isSharedBase ? formatSharedBikeRateSummary() : '';
    const priceBasisTag = !isSharedBase
      ? (car.fixedPrice
        ? `<span class="phone-dealer-price-basis" data-price-basis="fixed">${escape(localizedText({ zh: '全城一口价', en: 'Fixed price' }))}</span>`
        : `<span class="phone-dealer-price-basis" data-price-basis="dynamic-channel">${escape(localizedText({ zh: '门店按时段/天气浮动 ±15%', en: 'Shop adjusts ±15% by time/weather' }))}</span>`)
      : '';
    const pricesMarkup = isSharedBase
      ? `<div class="phone-dealer-card-prices phone-dealer-card-prices--shared"><span>${escape(localizedText({ zh: `街边扫码 · ${sharedBikeRateText}`, en: `Street scan · ${sharedBikeRateText}` }))}</span></div>`
      : `<div class="phone-dealer-card-prices">
          <div class="phone-dealer-price-item"><span class="phone-dealer-price-label">${escape(t('购车'))}</span><strong class="phone-dealer-price-value">${priceYuan > 0 ? display(priceYuan, '¥') : escape(t('不可购买'))}</strong></div>
          <div class="phone-dealer-price-item"><span class="phone-dealer-price-label">${escape(t('日租'))}</span><strong class="phone-dealer-price-value">${dayRentYuan > 0 ? `${display(dayRentYuan, '¥')}/${escape(t('天'))}` : escape(t('仅售'))}</strong></div>
          ${priceBasisTag}
        </div>`;
    const shopBtn = shopId
      ? `<button type="button" class="phone-dealer-shop-btn" data-compare-shop="${shopId}">${escape(t('前往门店'))}</button>`
      : '';
    return `<article class="phone-dealer-card" data-dealer-vehicle="${car.id}">
      <div class="phone-dealer-card-head"><strong>${escape(t(car.name))}</strong><span class="phone-dealer-type-tag">${typeLabel}</span></div>
      ${pricesMarkup}
      ${shopBtn ? `<div class="phone-dealer-card-actions">${shopBtn}</div>` : ''}
    </article>`;
  }).join('');
  container.innerHTML = `<section class="phone-vehicle-compare">
    <h3>${escape(t('在售车型浏览'))}</h3>
    <p class="phone-compare-note">${escape(localizedText({
      zh: '以下为 1:1 长沙车行基准指导价；汽车为全城一口价，单车/电驴/三轮在门店按门店位置、时段与天气浮动（±15%），以门店实付报价为准。',
      en: '1:1 Changsha dealer base prices; cars are fixed citywide, while bikes/e-bikes/trikes adjust up to ±15% by shop, time, and weather at checkout.',
    }))}</p>
    <div class="phone-dealer-catalog" data-dealer-catalog>${catalogCards}</div>
    <details class="phone-compare-details">
      <summary>${escape(t('双车参数对比'))}</summary>
      <div class="phone-compare-pickers">
        <label>${escape(t('车辆 A'))}<select data-compare-a>${options}</select></label>
        <label>${escape(t('车辆 B'))}<select data-compare-b>${options}</select></label>
      </div>
      <div data-compare-result></div>
    </details>
  </section>`;
  const left = container.querySelector('[data-compare-a]');
  const right = container.querySelector('[data-compare-b]');
  const result = container.querySelector('[data-compare-result]');
  left.value = selection?.a ?? 'supercar';
  right.value = selection?.b ?? 'luxury-sedan';
  const textRow = (label, a, b) => `<tr><th scope="row">${escape(t(label))}</th><td>${a}</td><td>${b}</td><td>—</td></tr>`;
  function render() {
    const { a, b, metrics } = compareVehicles(left.value, right.value);
    const shop = car => car.shopId
      ? `<button type="button" data-compare-shop="${car.shopId}">${escape(t(car.shopName))}</button>`
      : escape(t('无指定门店'));
    const rows = comparisonRows.map(([label, key, unit]) => {
      const metric = metrics[key];
      const highlighted = side => metric.winner === side ? ' class="compare-winner"' : '';
      const delta = (metric.delta > 0 ? '+' : metric.delta < 0 ? '−' : '') + display(Math.abs(metric.delta), unit);
      return `<tr><th scope="row">${escape(t(label))}</th>
        <td${highlighted('a')}>${display(metric.a, unit)}</td>
        <td${highlighted('b')}>${display(metric.b, unit)}</td><td>${delta}</td></tr>`;
    }).join('');
    result.innerHTML = `<table>
      <thead><tr><th scope="col">${escape(t('参数'))}</th><th scope="col">A</th><th scope="col">B</th><th scope="col">${escape(t('差值 A−B'))}</th></tr></thead>
      <tbody>${rows}
        ${textRow('动力', escape(t(powertrains[a.powertrain])), escape(t(powertrains[b.powertrain])))}
        ${textRow('转向', escape(t(steering[a.driveFeel.steeringModel])), escape(t(steering[b.driveFeel.steeringModel])))}
        ${textRow('所属门店', shop(a), shop(b))}
      </tbody></table>`;
  }
  left.onchange = right.onchange = () => {
    onChange?.({ a:left.value, b:right.value });
    render();
  };
  container.onclick = event => {
    const button = event.target.closest('[data-compare-shop]');
    if (button) onLocate?.(button.dataset.compareShop);
  };
  render();
}

export function formatEconomyError(code) {
  if (!code) return '';
  if (Object.hasOwn(LOCATION_ERRORS, code)) return localizedText(LOCATION_ERRORS[code]);
  const source = Object.hasOwn(ECONOMY_ERROR_MESSAGES, code)
    ? ECONOMY_ERROR_MESSAGES[code]
    : '操作暂不可用，请稍后重试。';
  return localizedText(source);
}

function isFishingSku(sku) {
  return Object.hasOwn(FISHING_RODS, sku) || Object.hasOwn(FISHING_BAITS, sku);
}

const fishingProducts = [...Object.getOwnPropertyNames(FISHING_RODS), ...Object.getOwnPropertyNames(FISHING_BAITS)]
  .map(sku => [sku, PRODUCTS[sku]])
  .filter(([, item]) => item.price > 0);

function resolveLoadout(snapshot) {
  const loadout = snapshot?.fishingLoadout;
  return {
    rodSku: Object.hasOwn(FISHING_RODS, loadout?.rodSku) ? loadout.rodSku : DEFAULT_FISHING_LOADOUT.rodSku,
    baitSku: Object.hasOwn(FISHING_BAITS, loadout?.baitSku) ? loadout.baitSku : DEFAULT_FISHING_LOADOUT.baitSku,
  };
}

function hasPaidGear(inventory, sku, kind) {
  return Object.hasOwn(PRODUCTS, sku) && PRODUCTS[sku].kind === kind && PRODUCTS[sku].price > 0
    && Number.isSafeInteger(inventory?.[sku]) && inventory[sku] > 0;
}

function formatFishWeight(weightG) {
  const grams = Number.isFinite(weightG) ? Math.round(weightG) : 0;
  const jin = (grams / 500).toFixed(2);
  return message`${grams}g（${jin}斤）`;
}

function fishDisplayName(fish) {
  const species = getMarketSpecies(fish?.speciesId) ?? FISHING_CATCH_POOL_V2.find(item => item.id === fish?.speciesId);
  if (species) return localizedPack(species.name, species.nameEn);
  return localizedPack(fish?.name ?? fish?.speciesId ?? '', fish?.nameEn);
}

function focusableElements(container) {
  if (!container || typeof container.querySelectorAll !== 'function') return [];
  return [...container.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])')]
    .filter(el => !el.hidden);
}

export function createEconomyUi({
  deferHiddenPanels = false,
  doc = globalThis.document,
  shopPanel = doc?.getElementById?.('shop-panel') ?? null,
  inventoryPanel = doc?.getElementById?.('inventory-panel') ?? null,
  walletBalance = doc?.getElementById?.('wallet-balance') ?? null,
  walletButton = doc?.getElementById?.('wallet-button') ?? null,
  onPurchase = async () => ({ ok: false, code: C.DB_UNAVAILABLE }),
  onUse = async () => ({ ok: false, code: C.DB_UNAVAILABLE }),
  onEquip = async () => ({ ok: false, code: C.DB_UNAVAILABLE }),
  onGift = async () => ({ ok: false, code: C.DB_UNAVAILABLE }),
  onSelectFishingGear = async () => ({ ok: false, code: C.DB_UNAVAILABLE }),
  onEquipVehiclePart = async () => ({ ok: false, code: C.DB_UNAVAILABLE }),
  onSelectVehicle = () => {},
  onStartTestDrive = async () => ({ ok: false, code: C.INVALID_ID }),
  onRentVehicle = async () => ({ ok: false, code: C.INVALID_ID }),
  onTradeInVehicle = async () => ({ ok: false, code: C.INVALID_ID }),
  getPricingContext = () => undefined,
  getLocationContext = () => ({}),
  shopLocations = [],
  onLocateShop = () => {},
  onServicePurchase,
  onFoodOrder,
  quoteTea = quoteMilkTeaOrder,
  quoteSnack = quoteNightMarketOrder,
  onNightMarketPickup,
  onNoodleShift,
  getNoodleShift = () => null,
  getLanNoodleShift = () => null,
  getAppearance = () => null,
  onSellCatch = async () => ({ ok: false, code: C.DB_UNAVAILABLE }),
  onReleaseCatch = async () => ({ ok: false, code: C.DB_UNAVAILABLE }),
  getGiftTarget = () => null,
  onClose = () => {},
  onHousingAction,
  available: initialAvailable = true,
} = {}) {
  const listeners = new AbortController();
  let snapshot = null;
  let available = Boolean(initialAvailable);
  let openPanel = null;
  let lastTrigger = null;
  let statusMessage = '';
  let statusBuilder = null;
  let statusTone = 'info';
  let errorCode = null;
  let pending = false;
  let fishingDraft = null;
  let fishingOwner = null;
  let fishingSession = 0;

  function syncFishingDraft() {
    const owner = snapshot?.profileId ?? getAppearance();
    if (owner !== fishingOwner) fishingSession++;
    if (owner !== fishingOwner || !available || (fishingDraft &&
        !hasPaidGear(snapshot?.inventory, fishingDraft, PRODUCTS[fishingDraft].kind))) {
      fishingDraft = null;
    }
    fishingOwner = owner;
  }

  function fishingSummary(inventory, loadout) {
    const { rodSku, baitSku } = loadout;
    const rod = hasPaidGear(inventory, rodSku, 'fishing-rod') ? t(PRODUCTS[rodSku].name) : '—';
    const bait = hasPaidGear(inventory, baitSku, 'fishing-bait') ? t(PRODUCTS[baitSku].name) : '—';
    const current = localizedText({ zh: `当前搭配：${rod} + ${bait}`, en: `Current gear: ${rod} + ${bait}` });
    const draft = fishingDraft ? ` · ${t(PRODUCTS[fishingDraft].name)} · ${waitingLabel(fishingDraft)}` : '';
    return `<p class="economy-note" role="status">${escape(current + draft)}</p>`;
  }

  function waitingLabel(sku) {
    return localizedText(PRODUCTS[sku].kind === 'fishing-rod'
      ? { zh: '待配饵', en: 'Choose bait' } : { zh: '待配竿', en: 'Choose rod' });
  }
  let preferredVehicle = 'bike';
  let pricingContext;
  let serviceShopId = null;
  let foodTab = null;
  let teaShopMode = false;
  let teaAnchorId = null;
  const teaOrder = { shopId: MILK_TEA_BRANDS[0].id, drinkId: 'orchid-latte', size: 'medium',
    sweetness: 'full', ice: 'normal', toppings: [] };
  const noodleOrder = { shopId: NOODLE_SHOPS[0].id, main: 'shredded-pork', noodle: 'flat',
    heat: 'mild', sides: [], extras: [] };
  const nightOrder = { itemId: 'stinky-tofu', portionId: undefined, spiceId: undefined,
    flavorId: undefined, extras: [] };

  let teaDefaultPending = false;
  let displayedTea;
  let displayedSnack;
  let displayedSnackStallId = null;
  const sharedDishes = new Map();

  function teaBranch() {
    const brand = MILK_TEA_BRANDS.find(item => item.id === teaOrder.shopId);
    const anchorId = teaAnchorId ?? brand.anchorId;
    const spot = streetLife.spots.find(item => item.id === anchorId);
    if (anchorId !== brand.anchorId && (spot?.kind !== 'tea' || spot.serviceId !== brand.id)) return null;
    return { anchorId, name: spot?.label ?? brand.name, district: spot?.district ?? brand.district };
  }

  function teaRequest(context, drinkId = teaOrder.drinkId) {
    return { ...teaOrder, drinkId, anchorId: teaBranch()?.anchorId,
      pricingContext: { ...context, shopId: teaOrder.shopId } };
  }

  function teaChoices() {
    const brand = MILK_TEA_BRANDS.find(({ id }) => id === teaOrder.shopId);
    return Object.keys(brand.drinks).map(drinkId => ({
      drinkId, ...quoteTea(teaRequest(pricingContext, drinkId)),
    })).filter(quote => quote.ok);
  }

  function enterTeaShop(brand) {
    if (brand) teaOrder.shopId = brand.id;
    teaDefaultPending = true;
  }

  function selectTeaDefault() {
    let choices = teaChoices();
    if (!choices.length) {
      teaOrder.ice = 'normal';
      choices = teaChoices();
    }
    if (!choices.length) return;
    const cheapest = choices.reduce((a, b) => a.amount <= b.amount ? a : b);
    const choice = choices.find(({ amount }) => amount <= snapshot.balance) ?? cheapest;
    teaOrder.drinkId = choice.drinkId;
    teaDefaultPending = false;
  }

  function nightMarketLabel(order) {
    if (order.items) return order.items.map(nightMarketLabel).join(' + ');
    if (getLocale() === 'zh') return order.mealLabel;
    return [t(NIGHT_MARKET_MENU[order.itemId].name), ...[order.portion, order.spice, order.flavor, ...order.extras]
      .filter(Boolean).map(choice => t(choice.name))].join(' · ');
  }

  function snackContext(location = getLocationContext()) {
    const explicitStallId = location?.nightMarketStallId ?? location?.stallId ?? location?.spotId ?? null;
    const stallId = explicitStallId ?? NIGHT_MARKET_STALL.id;
    const stall = getNightMarketStall(stallId);
    return {
      atNightMarket: Boolean(location?.atNightMarket),
      hour: location?.hour,
      weather: location?.weather,
      stallId,
      stall,
      playerPos: location?.playerPos ?? stall ?? undefined,
    };
  }

  function snackQuoteId(quote) {
    if (!quote?.ok) return null;
    if (quote.quoteId != null) return quote.quoteId;
    if (quote.quoteKey != null) return quote.quoteKey;
    const stallId = quote.stallId ?? '';
    const extras = Array.isArray(quote.extras) ? quote.extras.map(item => item?.id ?? item).join(',') : '';
    return [
      stallId,
      quote.itemId ?? '',
      quote.portion?.id ?? '',
      quote.spice?.id ?? '',
      quote.flavor?.id ?? '',
      extras,
      quote.amount ?? '',
      quote.ambiance ?? '',
      quote.rush?.waveId ?? '',
    ].join('|');
  }

  function renderNightMarket(usable, action) {
    const snack = snackContext();
    const { atNightMarket, hour, weather, stallId, playerPos } = snack;
    const rush = Number.isFinite(hour) ? getNightMarketRushWave({ hour, weather }) : null;
    const item = NIGHT_MARKET_MENU[nightOrder.itemId];
    // The actual debit always quotes again with the player's live position and current stall.
    const quote = quoteSnack({ ...nightOrder, stallId, playerPos, hour, weather });
    displayedSnack = quote;
    displayedSnackStallId = quote?.ok ? (quote.stallId ?? stallId) : null;
    const combo = sharedDishes.size && quote.ok && quoteNightMarketCombo({
      items: [nightOrder, ...sharedDishes.values()], stallId: displayedSnackStallId ?? stallId, playerPos, hour, weather,
    });
    const chips = (field, legend, options, { selected = nightOrder[field], multi = false } = {}) => renderChoiceChips({
      field,
      legend,
      options,
      selected,
      multi,
      t,
      escape,
      formatCoins,
    });
    const menuItems = Object.entries(NIGHT_MARKET_MENU).map(([id, entry]) => ({ id, name: entry.name }));
    const portionOptions = Object.values(item.portions);
    const spiceOptions = Object.values(item.spices);
    const flavorOptions = Object.values(item.flavors);
    const extraOptions = Object.values(item.extras);
    const tickets = Object.values(snapshot?.nightMarketTickets ?? {}).filter(ticket => ticket.status !== 'eaten');
    const rushHtml = rush?.active
      ? `<p class="economy-note">${escape(t(`🌙 夜市爆单时段（约剩 ${Math.ceil(rush.remainingSec)} 秒）：双拼/三拼小单享 2%–3% 现做加奖，不强推不锁单。`))}</p>`
      : '';
    const smallPlates = [['sugar-oil-baba', 'three'], ['stinky-tofu', 'small'], ['stinky-tofu', 'large']].map(([id, portionId]) => {
      const dish = NIGHT_MARKET_MENU[id];
      const portion = dish.portions[portionId];
      return `${t(dish.name)} ${t(portion.name)} ${formatCoins(portion.price)}`;
    }).join(' / ');
    const fieldsHtml = `<p class="economy-note">${escape(smallPlates)}</p>` + chips('itemId', '小吃', menuItems, { selected: nightOrder.itemId })
      + chips('portionId', '份量', portionOptions, { selected: nightOrder.portionId ?? quote.portion?.id ?? portionOptions[0]?.id })
      + chips('spiceId', '辣度', spiceOptions, { selected: nightOrder.spiceId ?? quote.spice?.id ?? spiceOptions[0]?.id })
      + chips('flavorId', '口味', flavorOptions, { selected: nightOrder.flavorId ?? quote.flavor?.id ?? flavorOptions[0]?.id })
      + chips('extras', '加料', extraOptions, { selected: nightOrder.extras, multi: true });
    const receiptHtml = quote.ok
      ? renderOrderReceipt({ label: nightMarketLabel(quote), amount: quote.amount, t: value => value, escape, formatCoins })
      : '';
    const splitHtml = chips('share', '拼单 · 按单品分摊', menuItems.filter(entry => entry.id !== nightOrder.itemId),
      { selected: [...sharedDishes.keys()], multi: true })
      + (combo?.ok ? `<ul>${combo.items.map((line, index) =>
        `<li>${escape(t(index ? '另付' : '本次支付'))} · ${escape(nightMarketLabel(line))} · ${escape(formatCoins(line.unitPrice))}</li>`).join('')}</ul>
        <p class="economy-note">${escape(t('拼单合计'))} ${escape(formatCoins(combo.amount))} · ${escape(t('逐项下单取票'))}</p>` : '');
    const ticketsHtml = tickets.map(({ order, operationId, status }) => `<div class="economy-actions"><span>${escape(nightMarketLabel(order))}</span>
      ${action(status === 'pending' ? 'night-pickup' : 'night-eat', escape(operationId),
        status === 'pending' ? '取餐' : '趁热吃', !usable || pending || status === 'pending' && !atNightMarket)}</div>`).join('');
    const balance = snapshot?.balance ?? 0;
    const outOfRange = !atNightMarket;
    const insufficient = usable && quote.ok && balance < quote.amount;
    let disabledReason = '';
    if (pending) disabledReason = t('订单处理中，请稍候。');
    else if (!usable) disabledReason = t('档案尚未就绪，暂不可下单。');
    else if (!quote.ok) disabledReason = t('请先选择有效小吃配方。');
    else if (outOfRange) disabledReason = t('当前不在坡子街夜市摊位旁，请前往摊位后再下单。');
    else if (insufficient) disabledReason = t(`余额不足，需要 ${formatCoins(quote.amount)}，当前 ${formatCoins(balance)}，还差 ${formatCoins(quote.amount - balance)}。`);
    const reasonHtml = disabledReason
      ? `<span class="economy-disabled-reason" role="status">${escape(disabledReason)}</span>`
      : '';
    const locateHtml = outOfRange
      ? `<button type="button" class="secondary" data-economy-action="locate-shop" data-sku="pozi-tofu">${escape(t('导航到坡子街摊位'))}</button>`
      : '';
    return renderOrderCardShell({
      title: '坡子街夜市小吃',
      bodyHtml: rushHtml + fieldsHtml + splitHtml + receiptHtml + ticketsHtml,
      actionsHtml: `${action('buy-food', 'night-market', '下单取票', Boolean(disabledReason))}${locateHtml}${reasonHtml}`,
      t,
      escape,
    });
  }

  function teaAvailability(quote, usable) {
    if (pending) return { code: C.DUPLICATE_OPERATION, text: localizedText({ zh: '订单处理中', en: 'Order in progress' }) };
    if (!usable || !Number.isFinite(snapshot?.balance)) return { code: C.DB_UNAVAILABLE, text: formatEconomyError(C.DB_UNAVAILABLE) };
    if (!quote.ok) return { code: quote.code, text: formatEconomyError(quote.code) };
    const location = getLocationContext();
    const branch = teaBranch();
    const brand = MILK_TEA_BRANDS.find(item => item.id === teaOrder.shopId);
    if (!branch || (location.foodAnchorId != null ? location.foodAnchorId !== branch.anchorId
      : !location.foodShops?.includes(branch.anchorId) &&
        (branch.anchorId !== brand.anchorId || !location.foodShops?.includes(brand.id)))) {
      return { code: 'OUT_OF_SHOP_RANGE', text: localizedText({ zh: '请靠近所选茶铺柜台', en: 'Move closer to the selected tea counter' }) };
    }
    const balance = formatCoins(snapshot.balance);
    if (snapshot.balance < quote.amount) {
      const gap = formatCoins(Math.round((quote.amount - snapshot.balance) * 100) / 100);
      const minimum = formatCoins(Math.min(...teaChoices().map(({ amount }) => amount)));
      return { code: C.INSUFFICIENT_FUNDS, text: localizedText({
        zh: `余额不足，当前余额 ${balance}，所选饮品还差 ${gap}。本店当前配置最低价 ${minimum}`,
        en: `Balance ${balance}, short by ${gap} for this drink. From ${minimum} with these options.`,
      }) };
    }
    return { text: localizedText({ zh: `当前余额 ${balance}，可点单`, en: `Balance ${balance}, ready to order` }) };
  }

  function renderFoodCounter(usable) {
    if (!onFoodOrder) return '';
    const action = (type, id, label, disabled = false) =>
      `<button type="button" data-economy-action="${type}" data-sku="${id}"${disabled ? ' disabled' : ''}>${escape(t(label))}</button>`;
    const tabs = action('open-food', 'milk-tea', '长沙茶饮定制') + action('open-food', 'noodles', '坡子街米粉铺')
      + (onNightMarketPickup ? action('open-food', 'night-market', '坡子街夜市小吃') : '');
    if (foodTab === 'night-market') return `<section id="city-food-counter" class="economy-section"><div class="economy-actions">${tabs}</div>${renderNightMarket(usable, action)}</section>`;
    if (!foodTab) return `<section id="city-food-counter" class="economy-section"><div class="economy-actions">${tabs}</div></section>`;
    const tea = foodTab === 'milk-tea';
    if (tea && teaDefaultPending && usable && Number.isFinite(snapshot?.balance)) selectTeaDefault();
    const order = tea ? teaOrder : noodleOrder;
    const brand = MILK_TEA_BRANDS.find(({ id }) => id === teaOrder.shopId);
    const shop = tea ? brand : NOODLE_SHOPS.find(({ id }) => id === order.shopId);
    const chips = (field, legend, options, { multi = false, limit = Infinity, pricePrefix = '' } = {}) => renderChoiceChips({
      field,
      legend,
      options,
      selected: order[field],
      multi,
      limit,
      pricePrefix,
      t,
      escape,
      formatCoins,
    });
    const fields = tea
      ? chips('shopId', '品牌', MILK_TEA_BRANDS)
        + chips('drinkId', '饮品', Object.values(brand.drinks))
        + chips('size', '杯型', Object.values(MILK_TEA_SIZES), { pricePrefix: '+' })
        + chips('sweetness', '甜度', Object.values(MILK_TEA_SWEETNESS))
        + chips('ice', '冰度', milkTeaIceChoices(order.drinkId).map(id => MILK_TEA_ICE[id]))
        + chips('toppings', '小料（最多三种）', Object.values(MILK_TEA_TOPPINGS), { multi: true, limit: 3, pricePrefix: '+' })
      : chips('shopId', '门店', NOODLE_SHOPS)
        + chips('main', '招牌码子', Object.values(NOODLE_MAINS))
        + chips('noodle', '粉型', Object.values(NOODLE_STYLES))
        + chips('heat', '辣度', Object.values(NOODLE_HEAT))
        + chips('sides', '免费小菜', Object.values(NOODLE_SIDES), { multi: true })
        + chips('extras', '付费加码', Object.values(NOODLE_EXTRAS), { multi: true, pricePrefix: '+' });
    const branch = tea && teaBranch();
    const quote = tea ? quoteTea(teaRequest(pricingContext)) : quoteNoodleBowl(order);
    if (tea) displayedTea = quote;
    const allergens = quote.effect?.flavorProfile?.allergenNotes ?? [];
    const details = tea && quote.ok ? `<p class="economy-note">${escape(t('基价'))} ${formatCoins(brand.drinks[order.drinkId].price)}
      · ${escape(t('过敏信息'))} · ${escape(allergens.length ? allergens.map(note => t(note)).join('、') : t('未标注'))}</p>` : '';
    const receiptHtml = quote.ok
      ? renderOrderReceipt({ label: quote.label(t), amount: quote.amount, t: value => value, escape, formatCoins })
      : '';
    const shift = !tea && getNoodleShift();
    const stations = { order: '接单', boil: '烫粉', top: '盖码', serve: '出餐' };
    const station = shift?.order?.nextStation;
    const preparation = station === 'boil' ? [NOODLE_STYLES, '粉型']
      : station === 'top' ? [NOODLE_MAINS, '招牌码子'] : null;
    const shiftActions = !tea && onNoodleShift ? `<div class="economy-actions">
      ${preparation ? `<label>${escape(t(preparation[1]))} <select data-shift-choice>${Object.values(preparation[0])
        .map(({id,name})=>`<option value="${id}">${escape(t(name))}</option>`).join('')}</select></label>` : ''}
      ${shift?.order
        ? action('noodle-shift', shift.order.nextStation, stations[shift.order.nextStation], pending)
        : shift?.settlement ? action('noodle-shift', 'settle', '结算工钱', pending || !usable)
          : action('noodle-shift', 'solo', '开启单机班次', pending || !usable)}
      </div>${shift?.order ? `<p role="status">${escape(quoteNoodleBowl(shift.order.order).label(t))}</p>` : ''}` : '';
    const lan = !tea && shop.id === 'pozi-noodles' && onNoodleShift ? getLanNoodleShift() : null;
    const lanStation = lan?.order?.nextStation;
    const lanPrep = lanStation === 'boil' ? NOODLE_STYLES : lanStation === 'top' ? NOODLE_MAINS : null;
    const claims = {order:'认领接单工位',boil:'认领烫粉工位',top:'认领盖码工位',serve:'认领出餐工位'};
    const lanActions = !tea && shop.id === 'pozi-noodles' && onNoodleShift ? `<div class="economy-actions">
      ${lan?.working ? Object.entries(claims).map(([id,label])=>{
        const owner = lan.locks[id];
        return action('noodle-shift', 'lan-claim-'+id, label, pending || Boolean(owner)) +
          (owner ? `<span>${escape(owner===lan.selfId?t('你'):lan.peerName(owner))}</span>` : '');
      }).join('') + action('noodle-shift', 'lan-leave', '离开联机班次', pending)
      : action('noodle-shift', 'lan-coop', '联机协作', pending)}
      </div>${lan?.working && lan.order ? `<p role="status">${escape(quoteNoodleBowl(lan.order.order).label(t))}</p>
      <div class="economy-actions">${lanPrep ? `<label>${escape(t(lanStation==='boil'?'粉型':'招牌码子'))}
        <select data-lan-shift-choice>${Object.values(lanPrep).map(({id,name})=>
          `<option value="${id}">${escape(t(name))}</option>`).join('')}</select></label>` : ''}
      ${action('noodle-shift', 'lan-step-'+lanStation, stations[lanStation], pending || lan.locks[lanStation]!==lan.selfId)}
      </div>` : ''}` : '';
    const availability = tea && teaAvailability(quote, usable);
    const cardHtml = renderOrderCardShell({
      title: branch ? [t(shop.name), t(branch.district), t(branch.name)].join(' · ') : `${t(shop.name)} · ${t(shop.district)}`,
      subtitle: tea ? t(brand.category) : '',
      bodyHtml: fields + details + receiptHtml + shiftActions + lanActions,
      actionsHtml: action('buy-food', foodTab, tea ? '点单并饮用' : '下单堂食', tea ? Boolean(availability.code) : !quote.ok || !usable || pending)
        + (tea ? `<p role="status">${escape(availability.text)}</p>` : '')
        + action('locate-shop', escape(branch && branch.anchorId !== brand.anchorId ? branch.anchorId : shop.id), '定位门店'),
      cupSize: tea ? order.size : undefined,
      t: value => value,
      escape,
    });
    return `<section id="city-food-counter" class="economy-section">
      <div class="economy-actions">${tabs}</div>${cardHtml}</section>`;
  }

  function handleFoodChange(event) {
    const field = event.target?.dataset?.foodField;
    if (!foodTab || !field || pending) return;
    const order = foodTab === 'milk-tea' ? teaOrder : foodTab === 'night-market' ? nightOrder : noodleOrder;
    const { value, checked } = event.target;
    if (order === nightOrder && field === 'share' && Object.hasOwn(NIGHT_MARKET_MENU, value) && value !== order.itemId) {
      if (checked) sharedDishes.set(value, { itemId: value });
      else sharedDishes.delete(value);
    } else if (!Object.hasOwn(order, field)) return;
    if (order === nightOrder && field === 'itemId') {
      if (!Object.hasOwn(NIGHT_MARKET_MENU, value)) return;
      if (sharedDishes.size) sharedDishes.set(order.itemId, structuredClone(order));
    }
    if (order === teaOrder && field === 'shopId' && !MILK_TEA_BRANDS.some(brand => brand.id === value)) return;
    if (Array.isArray(order[field])) {
      if (checked && !order[field].includes(value) && (field !== 'toppings' || order[field].length < 3)) order[field].push(value);
      if (!checked) order[field] = order[field].filter(id => id !== value);
    } else if (field !== 'share') order[field] = value;
    if (order === teaOrder) {
      teaDefaultPending = field === 'shopId';
      if (teaDefaultPending) teaAnchorId = null;
      if (!teaDefaultPending && !milkTeaIceChoices(teaOrder.drinkId).includes(teaOrder.ice)) teaOrder.ice = 'normal';
    }
    if (order === nightOrder && field === 'itemId') {
      Object.assign(nightOrder, { portionId: undefined, spiceId: undefined, flavorId: undefined, extras: [], ...sharedDishes.get(value) });
      sharedDishes.delete(value);
    }
    const section = shopPanel.querySelector('#city-food-counter');
    section.outerHTML = renderFoodCounter(Boolean(available && snapshot));
    if (teaShopMode && order === teaOrder && field === 'shopId') {
      const title = shopPanel.querySelector('#shop-title');
      const body = shopPanel.querySelector('[data-tea-anchor]');
      const branch = teaBranch();
      if (title && branch) title.textContent = t(branch.name);
      if (body && branch) body.dataset.teaAnchor = branch.anchorId;
    }
    const controls = shopPanel.querySelectorAll(`[data-food-field="${field}"]`);
    [...controls].find(control => control.tagName === 'SELECT' || control.value === value)?.focus({ preventScroll: true });
  }

  function renderServiceShops(usable) {
    if (!onServicePurchase) return '';
    const tabs = SERVICE_SHOPS.map(({id,name})=>
      `<button type="button" data-economy-action="open-service" data-sku="${escape(id)}" aria-pressed="${id===serviceShopId}">${escape(t(name))}</button>`).join('');
    const shop = SERVICE_SHOPS.find(({id})=>id===serviceShopId);
    if (!shop) return `<section id="city-service-shop" class="economy-section"><div class="economy-actions">${tabs}</div></section>`;
    const barber = shop === BARBER_SHOP;
    const appearance = getAppearance();
    const atShop = getLocationContext().serviceShops?.includes(shop.id);
    const labels = {hairStyle:'发型',hairColor:'发色',shirtColor:'上衣色'};
    const cards = (barber ? BARBER_SERVICES : FASHION_ITEMS).map(item=>{
      const fields = barber ? item.fields : Object.hasOwn(item.appearance,'shirtColor') ? ['shirtColor'] : [];
      const options = fields.map(field=>
        `<label>${escape(t(labels[field]))}
          <select data-service-field="${field}">${CHARACTER_V2_OPTIONS[field].map((option,index)=>
            `<option value="${index}"${index===(appearance?.[field]??item.appearance?.[field]??0)?' selected':''}>${escape(t(option))}</option>`).join('')}</select>
        </label>`).join('');
      return `<article class="economy-card">
        <strong>${escape(t(item.name))}</strong><span>${escape(formatCoins(item.priceYuan))}</span>
        ${options}<button type="button" data-economy-action="buy-service" data-sku="${escape(item.id)}"${!usable||pending?' disabled':''}>
          ${escape(t(barber?'确认理发':'购买并换上'))}</button>
      </article>`;
    }).join('');
    return `<section id="city-service-shop" class="economy-section" aria-label="${escape(t(shop.name))}">
      <div class="economy-actions">${tabs}</div>
      ${atShop?'':`<p>${escape(t('请前往对应门店办理'))}</p>`}
      <div class="economy-grid">${cards}</div>
    </section>`;
  }

  const panelElement = name => (name === 'shop' ? shopPanel : name === 'inventory' ? inventoryPanel : null);
  const panelId = name => (name === 'shop' ? 'shop-panel' : name === 'inventory' ? 'inventory-panel' : null);

  function setStatus(textOrFn, tone = 'info', code = null) {
    if (typeof textOrFn === 'function') {
      statusBuilder = textOrFn;
      statusMessage = textOrFn();
    } else {
      statusBuilder = null;
      statusMessage = textOrFn;
    }
    statusTone = tone;
    errorCode = code;
  }

  function updateWallet() {
    const valid = available && snapshot && Number.isFinite(snapshot.balance);
    if (walletBalance) {
      const value = valid ? String(snapshot.balance) : '--';
      if (walletBalance.textContent !== value) walletBalance.textContent = value;
    }
    if (walletButton && typeof walletButton.setAttribute === 'function') {
      const label = valid
        ? message`钱包 · ${snapshot.balance} ${CURRENCY.name}`
        : t('钱包 · 暂不可用');
      walletButton.setAttribute('aria-label', label);
    }
  }

  function effectiveStatus() {
    if (!available || !snapshot) {
      return { text: formatEconomyError(errorCode || C.DB_UNAVAILABLE), tone: 'error' };
    }
    if (statusBuilder) statusMessage = statusBuilder();
    else if (errorCode) statusMessage = formatEconomyError(errorCode);
    return { text: statusMessage, tone: statusTone };
  }

  function renderCatchList(basketEntries, { usable, emptyText, sellLabel }) {
    if (!basketEntries.length) {
      return `<p class="empty-note">${escape(t(emptyText))}</p>`;
    }
    const items = basketEntries.map(([catchId, fish]) => {
      const species = getMarketSpecies(fish.speciesId);
      const name = fishDisplayName(fish);
      const price = fishQuote(fish, catchId);
      const rarityLabel = species?.rarity && Object.hasOwn(RARITY_LABELS, species.rarity)
        ? t(RARITY_LABELS[species.rarity])
        : '';
      const weightText = formatFishWeight(fish.weightG);
      const priceText = price !== null ? formatCoins(price) : t('暂不可用');
      const disabledAttr = (!usable || pending) ? ' disabled' : '';
      const sellDisabledAttr = (!usable || pending || price === null) ? ' disabled' : '';

      return `<article class="economy-card fish-basket-card" data-catch-id="${escape(catchId)}" data-species-id="${escape(fish.speciesId)}">
        <div class="economy-card-head">
          <h3>${escape(name)}</h3>
          <span class="economy-price">${escape(priceText)}</span>
        </div>
        <div class="economy-card-badges">
          <span class="economy-badge">${escape(weightText)}</span>
          ${rarityLabel ? `<span class="economy-badge">${escape(rarityLabel)}</span>` : ''}
        </div>
        <div class="economy-card-footer">
          <div class="economy-actions">
            <button type="button" class="primary" data-economy-action="sell-catch" data-catch-id="${escape(catchId)}" aria-label="${escape(message`卖出${name}`)}"${sellDisabledAttr}>${escape(t(sellLabel))}</button>
            <button type="button" class="secondary" data-economy-action="release-catch" data-catch-id="${escape(catchId)}" aria-label="${escape(message`放生${name}`)}"${disabledAttr}>${escape(t('放生'))}</button>
          </div>
        </div>
      </article>`;
    }).join('');
    return `<div class="economy-grid fish-basket-grid">${items}</div>`;
  }

  function renderFishingCard(sku, item, { balance, inventory, loadout, usable, inShop }) {
    const isRod = item.kind === 'fishing-rod';
    const isRental = sku === FISHING_ROD_RENTAL_SKU || item.isRental === true;
    const stock = inventory[sku] ?? 0;
    const owned = hasPaidGear(inventory, sku, item.kind);
    const active = owned && (isRod ? loadout.rodSku === sku : loadout.baitSku === sku);
    const waiting = fishingDraft === sku ? waitingLabel(sku) : '';
    const kindLabel = t(ECONOMY_KIND_LABELS[item.kind] ?? item.kind);
    const price = quoteProduct(sku, pricingContext);
    const priceText = formatCoins(price);
    const activeBadge = active ? `<span class="economy-badge is-highlight">${escape(t('使用中'))}</span>` : '';
    const stockText = isRental ? localizedText({ zh: `租一次 · 剩余 ${stock} 次`, en: `Single cast · ${stock} left` })
      : isRod ? localizedText({ zh: `买断 · 可重复使用 · ${owned ? '已拥有' : '未拥有'}`,
        en: `Buy outright · Reusable · ${owned ? 'Owned' : 'Not owned'}` })
        : localizedText({ zh: `剩余 ${stock} 份 · 可用 ${stock} 竿`, en: `${stock} portions · ${stock} casts left` });

    const actions = [];
    if (inShop) {
      const alreadyOwned = isRod && !isRental && owned;
      const insufficient = usable && !alreadyOwned && balance < price;
      const buttonLabel = !usable
        ? t('暂不可用')
        : alreadyOwned
          ? t('已拥有')
          : insufficient
            ? t('余额不足')
            : isRental ? localizedText({ zh: '租用', en: 'Rent' }) : t('购买');
      const disabledAttr = (!usable || alreadyOwned || pending) ? ' disabled' : '';
      const ariaDisabledAttr = insufficient ? ' aria-disabled="true" data-insufficient="true"' : '';
      const buttonClass = (!usable || alreadyOwned || insufficient) ? 'secondary' : 'primary';
      actions.push(`<button type="button" class="${buttonClass}" data-economy-action="purchase" data-sku="${escape(sku)}" aria-label="${escape(message`购买${item.name}`)}"${disabledAttr}${ariaDisabledAttr}>${escape(buttonLabel)}</button>`);
    }

    if (owned) {
      const selectAction = isRod ? 'select-rod' : 'select-bait';
      const selectDisabled = (!usable || active || waiting || pending) ? ' disabled' : '';
      const selectLabel = waiting || (active ? t('使用中') : t('选用'));
      const label = waiting ? `${t(item.name)} · ${waiting}` : message`选中${item.name}`;
      actions.push(`<button type="button" class="${active || waiting ? 'secondary' : 'primary'}" data-economy-action="${selectAction}" data-sku="${escape(sku)}" aria-label="${escape(label)}"${selectDisabled}>${escape(selectLabel)}</button>`);
    }

    return `<article class="economy-card${active ? ' is-equipped' : ''}" data-sku="${escape(sku)}">
      <div class="economy-card-head">
        <h3>${escape(t(item.name))}</h3>
        <span class="economy-price">${escape(priceText)}</span>
      </div>
      <div class="economy-card-badges">
        <span class="economy-badge">${escape(kindLabel)}</span>${activeBadge}
      </div>
      <p class="economy-card-desc">${escape(t(ECONOMY_PRODUCT_DESCRIPTIONS[sku] ?? ''))}</p>
      <div class="economy-card-footer">
        <span class="economy-stock">${escape(stockText)}</span>
        <div class="economy-actions">${actions.join('')}</div>
      </div>
    </article>`;
  }

  function renderVehicleSections(inShop, usable) {
    const nowMs = Date.now();
    const entitlement = resolveVehicleEntitlement({ ...snapshot, nowMs }, SCOOTER_SKU);
    const ownsScooter = entitlement.source === 'owned';
    const rental = snapshot?.vehicleRental;
    const rentalMode = rental && resolveUniversalVehicleEntitlement({ vehicleRental: rental }, rental.kind, nowMs).mode;
    const legacyPass = !ownsScooter && rental?.kind === SCOOTER_SKU && rental.mode === undefined && rentalMode === 'single-rent';
    const selected = resolveUniversalVehicleEntitlement(snapshot, preferredVehicle, nowMs).kind;
    const balance = snapshot?.balance ?? 0;
    const button = (action, sku, label, { disabled = false, pressed, insufficient = false, name, price } = {}) => {
      const caption = price === undefined ? t(label) : `${t(label)} · ${formatCoins(price)}`;
      return `<button type="button" class="${disabled || insufficient ? 'secondary' : 'primary'}" data-economy-action="${action}" data-sku="${escape(sku)}"${disabled || pending ? ' disabled' : ''}${pressed === undefined ? '' : ` aria-pressed="${pressed}"`}${insufficient ? ' aria-disabled="true" data-insufficient="true"' : ''}${name ? ` aria-label="${escape(`${caption} · ${t(name)}`)}"` : ''}>${escape(caption)}</button>`;
    };
    function shopButton(sku, item, owned, blocked) {
      if (!inShop) return '';
      const insufficient = usable && !owned && !blocked && balance < item.price;
      const label = !usable ? '暂不可用' : owned ? '已拥有' : blocked ? '需要电驴' : insufficient ? '余额不足' : '购买';
      return button('purchase', sku, label, { disabled: !usable || owned || blocked, insufficient, name: item.name });
    }
    function card(sku, item, detail, actions) {
      return `<article class="economy-card" data-sku="${escape(sku)}">
        <div class="economy-card-head"><h3>${escape(t(item.name))}</h3>${item.price ? `<span class="economy-price">${escape(formatCoins(item.price))}</span>` : ''}</div>
        ${ECONOMY_PRODUCT_DESCRIPTIONS[sku] ? `<p class="economy-card-desc">${escape(localizedText(ECONOMY_PRODUCT_DESCRIPTIONS[sku]))}</p>` : ''}
        ${detail}<div class="economy-actions">${actions}</div>
      </article>`;
    }
    const stock = owned => `<span class="economy-stock">${escape(t(owned ? '已拥有' : '未拥有'))}</span>`;
    const choose = (sku, name) => button('select-vehicle', sku, selected === sku ? localizedText({ zh: '已选用', en: 'Selected' }) : '选用', {
      pressed: selected === sku, disabled: sku !== 'bike' && !usable, name,
    });
    const vehicles = VEHICLE_CATEGORIES.map(category => {
      let cards = Object.values(VEHICLE_CATALOG).filter(model => model.category === category).map(model => {
        const { id: sku, name } = model;
        if (sku === 'bike') {
          const sharedRateSummary = formatSharedBikeRateSummary();
          const bikeNote = `<span class="economy-stock">${escape(selected === sku
            ? localizedText({ zh: `已选用 · 扫码起步 ${sharedRateSummary}`, en: `Selected · Scan start ${sharedRateSummary}` })
            : localizedText({ zh: `需扫码计费 · ${sharedRateSummary}`, en: `Scan to ride · ${sharedRateSummary}` }))}</span>`;
          return card(sku, model, bikeNote, choose(sku, name));
        }
        const access = resolveUniversalVehicleEntitlement(snapshot, sku, nowMs);
        const owned = access.mode === 'owned';
        const selectable = access.kind === sku;
        if (!inShop && (!selectable || (sku === SCOOTER_SKU && legacyPass))) return '';
        const actions = [];
        if (selectable && !(sku === SCOOTER_SKU && legacyPass)) actions.push(choose(sku, name));
        const price = quoteProduct(sku, pricingContext);
        if (inShop) {
          const rentalActive = rentalMode === 'single-rent' || rentalMode === 'day-rent';
          const rideActive = Boolean(snapshot?.vehicleRide);
          for (const action of ['test-drive', 'single-rent', 'day-rent']) {
            const trial = action === 'test-drive';
            const rentPrice = trial ? undefined : quoteVehicleRental(sku, action, pricingContext);
            const disabled = !usable || owned || rideActive || rentalActive || (trial && rentalMode === 'test-drive');
            actions.push(button(action, sku, VEHICLE_ACTION_LABELS[action], {
              disabled, name, price: rentPrice, insufficient: !disabled && !trial && balance < rentPrice,
            }));
          }
          actions.push(button('purchase', sku, '买断', { disabled: !usable || owned, name, insufficient: usable && !owned && balance < price }));
          actions.push(button('trade-in-vehicle', sku, VEHICLE_ACTION_LABELS['trade-in-vehicle'], {
            disabled: !usable || !owned || snapshot?.vehicleRide?.kind === sku, name,
          }));
        }
        const accessLabel = selectable && !owned ? VEHICLE_ACTION_LABELS[access.mode] : null;
        const detail = accessLabel ? `<span class="economy-stock">${escape(t(accessLabel))}</span>` : stock(owned);
        const priceDeltaText = inShop ? describeVehiclePriceDelta(model.price, price, pricingContext) : '';
        const priceDeltaNote = priceDeltaText
          ? `<p class="economy-card-desc economy-price-delta" data-price-basis="dynamic-channel">${escape(priceDeltaText)}</p>`
          : '';
        const shopNote = inShop && requiresRentalShop(sku)
          ? `<p class="economy-card-desc">${escape(t(ECONOMY_ERROR_MESSAGES.RENTAL_SHOP_REQUIRED))}</p>` : '';
        return card(sku, { name, price }, detail + priceDeltaNote + shopNote, actions.join(''));
      }).join('');
      if (category === VEHICLE_CATALOG.scooter.category && (inShop || legacyPass)) {
        const sku = SCOOTER_RENTAL_SKU;
        const item = { ...VEHICLE_PRODUCTS[sku], price: quoteProduct(sku, pricingContext) };
        const purchase = inShop && (ownsScooter || snapshot?.vehicleRide || (rentalMode && rentalMode !== 'free'))
          ? button('purchase', sku, '无需租用', { disabled: true, name: item.name })
          : shopButton(sku, item, legacyPass, false);
        cards += card(sku, item, stock(legacyPass), purchase + (legacyPass ? choose(SCOOTER_SKU, item.name) : ''));
      }
      return cards && `<section class="economy-section" data-vehicle-category="${category}">
        <h4 class="economy-section-title">${escape(t(VEHICLE_CATEGORY_LABELS[category]))}</h4><div class="economy-grid">${cards}</div>
      </section>`;
    }).join('');
    const parts = Object.entries(VEHICLE_PRODUCTS).flatMap(([sku, item]) => {
      if (item.kind !== 'vehicle-part') return [];
      const owned = (snapshot?.inventory?.[sku] ?? 0) > 0;
      if (!inShop && !owned) return [];
      const slot = item.slot;
      const currentSku = entitlement.loadout[slot];
      const factory = FACTORY_LABELS[slot];
      const current = VEHICLE_PRODUCTS[currentSku]?.name ?? factory;
      const active = currentSku === sku;
      const compare = `<dl class="vehicle-comparison">
        ${[['原厂', factory], ['当前装备', current], ['候选件', item.name]].map(([label, name]) =>
          `<div><dt>${escape(t(label))}</dt><dd>${escape(t(name))}</dd></div>`).join('')}
      </dl>`;
      const install = owned ? button('equip-vehicle-part', sku, active ? '已装备' : currentSku ? '替换同槽配件' : '装备',
        { disabled: !usable || !ownsScooter || active, name: item.name }) : '';
      const reset = active ? button('equip-vehicle-part', `scooter-stock-${slot}`, '恢复原厂', { disabled: !usable, name: factory }) : '';
      const offer = { ...item, price: quoteProduct(sku, pricingContext) };
      return [card(sku, offer, `<span class="economy-badge">${escape(t(ECONOMY_SLOT_LABELS[slot]))}</span>${stock(owned)}${compare}`,
        shopButton(sku, offer, owned, !ownsScooter) + install + reset)];
    }).join('');
    const sharedMobility = inShop ? `<article class="economy-card" data-vehicle-category="shared" data-shared-mobility>
      <div class="economy-card-head"><h4>${escape(t(VEHICLE_CATEGORY_LABELS.shared))}</h4></div>
      <dl class="vehicle-comparison">${Object.values(SHARED_MOBILITY_RATES).map(({ name, intervalMs, intervalFee, perKm, minimumFee }) => {
        const timeRate = message`${formatCoins(intervalFee)}/${intervalMs / 60_000} 分钟`;
        const distanceRate = perKm > 0 ? message` + ${formatCoins(perKm)}/公里` : '';
        const minimum = minimumFee > 0 ? message`（最低 ${formatCoins(minimumFee)}）` : '';
        return `<div><dt>${escape(t(name))}</dt><dd>${escape(timeRate + distanceRate + minimum)}</dd></div>`;
      }).join('')}</dl>
    </article>` : '';
    return {
      vehicles: `<h3 class="economy-section-title">${escape(t('车辆'))}</h3>${sharedMobility}${vehicles}`,
      parts: `<h3 class="economy-section-title">${escape(t('改装'))}</h3>`,
      preview: parts ? `<div class="economy-grid">${parts}</div>` : `<p class="empty-note">${escape(t('背包里还没有改装件。'))}</p>`,
    };
  }

  function vehicleSectionsMarkup(sections) {
    return `<section class="economy-section">${sections.vehicles}</section>
      <section class="economy-section">${sections.parts}${sections.preview}</section>`;
  }

  function renderHousing(inShop, usable) {
    if (!onHousingAction) return '';
    const control = (action, value, label, disabled = false) =>
      `<button type="button" class="secondary" data-economy-action="${action}" data-sku="${escape(value)}"${disabled ? ' disabled' : ''}>${escape(t(label))}</button>`;
    const now = Date.now();
    const homeRows = Object.values(HOUSING_CATALOG).map(home => {
      const { id, name, areaM2, slots, terms } = home;
      const contract = snapshot?.homes?.[id];
      const lease = contract?.lease;
      const valid = evaluateLeaseStatus(lease, now, snapshot?.lastSeenMs);
      const access = contract?.owned || valid.canUseGarage;
      const termLabels = { nightly: '短住一晚', monthly: '月租一个月', purchase: '买断房产' };
      const offers = Object.entries(terms).map(([mode, { rate, deposit }]) =>
        `<div>${control('home-contract', `${id}|${mode}`, termLabels[mode], !usable || access || Boolean(lease && !lease.depositRefunded))}
        <span>${escape(formatCoins(rate))}${deposit ? ' + ' + escape(t('押金')) + ' ' + escape(formatCoins(deposit)) : ''}</span></div>`).join('');
      const ends = lease && !lease.depositRefunded
        ? `<p>${escape(t('租约到期'))} <time>${escape(new Intl.DateTimeFormat(getLocale(), {dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Shanghai'}).format(lease.expiresAt))}</time>
          ${control('home-end', id, valid.canOccupy ? '退租并退押金' : '领取押金', !usable)}</p>` : '';
      const locations = snapshot?.vehicleLocations ?? {};
      const availableVehicles = Object.entries(snapshot?.vehiclePurchaseIds ?? {}).filter(([, purchaseId]) =>
        typeof purchaseId === 'string' && (!Object.hasOwn(locations, purchaseId) || locations[purchaseId].state === 'active'));
      const bays = slots.map(slot => {
        const purchaseId = snapshot?.garageSlots?.[`${id}:${slot.id}`];
        const location = purchaseId && locations[purchaseId];
        return `<div class="garage-bay"><strong>${escape(t('车位'))} ${slot.id} · ${escape(slot.floor)}</strong>
          <span>${slot.width} × ${slot.length} × ${slot.height} m</span>
          ${location ? `<span>${escape(t(vehicleSpec(location.vehicleId).name))}</span>
            ${control('garage-pickup', purchaseId, location.state === 'reserved' ? '取消取车预留' : '取车', !usable)}`
            : `<select data-garage-vehicle aria-label="${escape(t('选择归库车辆'))}">
                ${availableVehicles.map(([vehicleId, purchaseId]) => `<option value="${escape(purchaseId)}">${escape(t(vehicleSpec(vehicleId).name))}</option>`).join('')}
              </select>${control('garage-park', `${id}|${slot.id}`, '归库停车', !usable || !availableVehicles.length)}`}</div>`;
      }).join('');
      const pendingDeposit = Boolean(lease && !lease.depositRefunded);
      if (!inShop && !access && !pendingDeposit) return '';
      return `<article class="economy-card">
        <h4>${escape(t(name))} · ${areaM2} m²</h4>
        <div class="economy-actions">${control('home-locate', id, '查看位置')}
        ${access ? control('home-spawn', id, snapshot.homeSpawnId === id ? '当前回家出生点' : '设为回家出生点',
          !usable || snapshot.homeSpawnId === id) : ''}</div>
        ${inShop ? offers : ''}${ends}
        ${access ? `<div class="garage-bays">${bays}</div>` : ''}
      </article>`;
    }).join('');
    const custody = !inShop ? Object.entries(snapshot?.vehicleLocations ?? {}).filter(([, location]) =>
      location.state === 'custody').map(([purchaseId, location]) => `<article class="economy-card">
        <strong>${escape(t(vehicleSpec(location.vehicleId).name))}</strong>
        <span>${escape(t(HOUSING_CATALOG[location.homeId].name))}</span>
        ${control('home-locate', location.homeId, '查看位置')}
        ${control('garage-reclaim', purchaseId, '免费取回保管车', !usable)}</article>`).join('') : '';
    const furnitureRows = inShop ? Object.values(FURNITURE_CATALOG).map(item => {
      const owned = (snapshot?.inventory?.[item.id] ?? 0) > 0;
      const canBuy = usable && getLocationContext().atShop === true && !owned && (snapshot?.balance ?? 0) >= item.price;
      return `<article class="economy-card">
        <h4>${escape(t(item.name))}</h4>
        <p><strong>${escape(formatCoins(item.price))}</strong> · ${item.dimensions.width}×${item.dimensions.depth}×${item.dimensions.height}m</p>
        <div class="economy-actions">${control('purchase', item.id, owned ? '已购置' : '购置家具', !canBuy)}</div>
      </article>`;
    }).join('') : '';
    return `<section id="${inShop ? 'housing-market' : 'private-garage'}" class="economy-section">
      <h3>${escape(t(inShop ? '长沙安家（租房/买房）' : '私家车库'))}</h3>
      ${!inShop && snapshot?.homeSpawnId ? control('home-spawn', 'default', '使用免费出生点', !usable) : ''}
      <div class="economy-grid">${homeRows}${custody}</div>
      ${inShop ? `<h4>${escape(t('小窝家具（26 件 · 1:1 长沙市价）'))}</h4><div class="economy-grid">${furnitureRows}</div>` : ''}
      </section>`;
  }

  function renderLedger(titleId = 'economy-ledger-title') {
    const ledger = snapshot?.ledger;
    const entries = Array.isArray(ledger) ? ledger.slice(-20).reverse() : [];
    const title = t('逐笔收支账单');
    const timeLabel = localizedText({ zh: '现实时间·北京时间', en: 'Real time · Beijing Time' });
    const formatter = new Intl.DateTimeFormat(getLocale(), {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Shanghai',
    });
    const rows = entries.map(({ at, kind, label, amount, balanceAfter, meta }) => {
      const date = new Date(at);
      const action = kind === 'rent-vehicle' ? VEHICLE_ACTION_LABELS[meta?.mode]
        : kind === 'trade-in-vehicle' ? VEHICLE_ACTION_LABELS[kind] : null;
      const item = action ? `${t(action)} · ${t(label)}` : t(label);
      return `<tr>
        <td><time datetime="${date.toISOString()}">${escape(formatter.format(date))}</time></td>
        <td>${escape(item)}</td>
        <td>${amount > 0 ? '+' : ''}${escape(formatCoins(amount))}</td>
        <td>${escape(formatCoins(balanceAfter))}</td>
      </tr>`;
    }).join('');
    return `<section class="economy-section" aria-labelledby="${titleId}" data-ledger-timezone="Asia/Shanghai">
      <h3 id="${titleId}" class="economy-section-title">${escape(title)}</h3>
      <p class="economy-ledger-time-note" data-ledger-time-label="real-beijing">${escape(timeLabel)}</p>
      ${rows ? `<table aria-labelledby="${titleId}">
        <thead><tr>${[timeLabel, t('项目'), t('收支额'), t('结余')].map(label => `<th scope="col">${escape(label)}</th>`).join('')}</tr></thead>
        <tbody>${rows}</tbody>
      </table>` : `<p class="empty-note">${escape(t('暂无收支记录。'))}</p>`}
    </section>`;
  }

  function renderLocations() {
    if (!shopLocations.length) return '';
    const title = localizedText({ zh: '门店位置', en: 'Shop locations' });
    return `<section class="economy-section"><h3 class="economy-section-title">${escape(title)}</h3>
      <div class="economy-actions">${shopLocations.map(({ id, name }) =>
        `<button type="button" class="secondary" data-economy-action="locate-shop" data-sku="${escape(id)}">${escape(localizedText(name))}</button>`).join('')}</div>
    </section>`;
  }

  function renderShop() {
    if (!shopPanel) return;
    const balance = snapshot?.balance ?? 0;
    const inventory = snapshot?.inventory ?? {};
    const equipment = snapshot?.equipment ?? {};
    const loadout = resolveLoadout(snapshot);
    const basketEntries = Object.entries(snapshot?.fishBasket ?? {});
    const usable = Boolean(available && snapshot);
    const status = effectiveStatus();

    const streetCards = Object.entries(PRODUCTS)
      .filter(([sku]) => !isFishingSku(sku) && !Object.hasOwn(VEHICLE_PRODUCTS, sku))
      .map(([sku, item]) => {
        const stock = inventory[sku] ?? 0;
        const owned = stock > 0;
        const equipped = item.kind === 'wearable' && equipment[item.slot] === sku;
        const alreadyOwned = item.kind !== 'consumable' && owned;
        const price = quoteProduct(sku, pricingContext);
        const insufficient = usable && !alreadyOwned && balance < price;
        const kindLabel = t(ECONOMY_KIND_LABELS[item.kind] ?? item.kind);
        const slotBadge = item.slot ? `<span class="economy-badge">${escape(t(ECONOMY_SLOT_LABELS[item.slot] ?? item.slot))}</span>` : '';
        const giftBadge = item.giftable ? `<span class="economy-badge">${escape(t('可赠饮'))}</span>` : '';
        const equippedBadge = equipped ? `<span class="economy-badge is-highlight">${escape(t('已装备'))}</span>` : '';
        const stockText = item.kind === 'consumable'
          ? message`库存 ${stock}`
          : (owned ? t('已拥有') : t('未拥有'));
        const buttonLabel = !usable
          ? t('暂不可用')
          : alreadyOwned
            ? t('已拥有')
            : insufficient
              ? t('余额不足')
              : t('购买');
        const disabledAttr = (!usable || alreadyOwned || pending) ? ' disabled' : '';
        const ariaDisabledAttr = insufficient ? ' aria-disabled="true" data-insufficient="true"' : '';
        const buttonClass = (!usable || alreadyOwned || insufficient) ? 'secondary' : 'primary';

        return `<article class="economy-card${equipped ? ' is-equipped' : ''}" data-sku="${escape(sku)}">
          <div class="economy-card-head">
            <h3>${escape(t(item.name))}</h3>
            <span class="economy-price">${escape(formatCoins(price))}</span>
          </div>
          <div class="economy-card-badges">
            <span class="economy-badge">${escape(kindLabel)}</span>${slotBadge}${giftBadge}${equippedBadge}
          </div>
          <p class="economy-card-desc">${escape(t(ECONOMY_PRODUCT_DESCRIPTIONS[sku] ?? ''))}</p>
          <div class="economy-card-footer">
            <span class="economy-stock">${escape(stockText)}</span>
            <div class="economy-actions">
              <button type="button" class="${buttonClass}" data-economy-action="purchase" data-sku="${escape(sku)}" aria-label="${escape(message`购买${item.name}`)}"${disabledAttr}${ariaDisabledAttr}>${escape(buttonLabel)}</button>
            </div>
          </div>
        </article>`;
      }).join('');

    const baitPrice = quoteProduct('plain-bait-pack', pricingContext);
    const initialCost = formatCoins(quoteProduct(FISHING_ROD_RENTAL_SKU, pricingContext) + baitPrice);
    const portionCost = (baitPrice / PRODUCTS['plain-bait-pack'].unitsPerPurchase).toFixed(2);
    const fishingCards = fishingProducts
      .map(([sku, item]) => renderFishingCard(sku, item, { balance, inventory, loadout, usable, inShop: true })).join('');

    const fishMarketMarkup = renderCatchList(basketEntries, {
      usable,
      emptyText: '鱼篓空空如也，去湘江边钓几条鱼再来鱼市吧。',
      sellLabel: '卖出',
    });

    const activityItems = Object.entries(ECONOMY_ACTIVITY_DESCRIPTIONS).map(([activityId, description]) => {
      const activity = ACTIVITIES[activityId];
      const { standard, excellent } = activity.rewards;
      return `<li><strong>${escape(t(activity.name))} · ${escape(message`${standard}–${excellent} ${CURRENCY.name}`)}</strong><span>${escape(t(description))}</span></li>`;
    }).join('') + `<li><strong>${escape(t('湘江垂钓与鱼市卖鱼'))}</strong><span>${escape(localizedText({
      zh: '鱼获可带到杜甫江阁南侧的湘江步道，按重量出售。',
      en: 'Bring your catch to the riverside path south of Dufu Pavilion to sell it by weight.',
    }))}</span></li>`;

    const vehicleSections = renderVehicleSections(true, usable);
    const vehicleTemplate = doc?.getElementById?.('vehicle-ui-template')?.content;
    if (teaShopMode) {
      shopPanel.innerHTML = `<header class="panel-header">
      <div class="economy-header-meta">
        <div>
          <p class="eyebrow">${escape(t('湘韵茶铺 · 现制饮品'))}</p>
          <h2 id="shop-title">${escape(t(teaBranch()?.name ?? '长沙茶饮定制'))}</h2>
        </div>
        <span class="economy-balance-pill" data-economy-balance>${escape(usable ? formatCoins(balance) : t('余额暂不可用'))}</span>
      </div>
      <button type="button" class="close" data-close="shop-panel" aria-label="${escape(t('关闭茶铺'))}">×</button>
    </header>
    <div class="economy-body" data-tea-anchor="${escape(teaBranch()?.anchorId ?? teaAnchorId)}">
      <p class="economy-status" role="status" aria-live="polite" data-tone="${escape(status.tone)}">${escape(status.text)}</p>
      ${renderFoodCounter(usable)}
    </div>`;
      return;
    }
    shopPanel.innerHTML = `<header class="panel-header">
      <div class="economy-header-meta">
        <div>
          <p class="eyebrow">${escape(t('自由挣钱，随手买玩具'))}</p>
          <h2 id="shop-title">${escape(t('街头小店'))}</h2>
        </div>
        <span class="economy-balance-pill" data-economy-balance>${escape(usable ? formatCoins(balance) : t('余额暂不可用'))}</span>
      </div>
      <button type="button" class="close" data-close="shop-panel" aria-label="${escape(t('关闭商店'))}">×</button>
    </header>
    <div class="economy-body">
      <p class="economy-status" role="status" aria-live="polite" data-tone="${escape(status.tone)}">${escape(status.text)}</p>
      ${renderLocations()}
      ${renderServiceShops(usable)}
      ${renderFoodCounter(usable)}
      ${vehicleTemplate ? '<div class="vehicle-shop-sections"></div>' : vehicleSectionsMarkup(vehicleSections)}
      ${renderHousing(true, usable)}
      <section class="economy-section" aria-label="${escape(t('街头玩具与装扮'))}">
        <h3 class="economy-section-title">${escape(t('街头玩具与装扮'))}</h3>
        <div class="economy-grid">${streetCards}</div>
      </section>
      <section id="fishing-gear-section" class="economy-section" aria-label="${escape(t('钓具与饵料'))}">
        <h3 class="economy-section-title">${escape(t('钓具与饵料'))}</h3>
        ${fishingSummary(inventory, loadout)}
        <p class="economy-note">${escape(localizedText({
          zh: `租竿一次 + 普通饵一包首付 ${initialCost}。普通饵每份折合 ${portionCost} 元，成功开竿耗一份，不重复收费。`,
          en: `One rental + one bait pack: ${initialCost}. One portion per successful cast, no extra charge.`,
        }))}</p>
        <div class="economy-grid">${fishingCards}</div>
      </section>
      <section id="fish-market" class="economy-section" aria-label="${escape(t('鱼市出售'))}">
        <h3 class="economy-section-title">${escape(t('鱼市出售'))}</h3>
        ${fishMarketMarkup}
      </section>
      <section class="economy-activities" aria-label="${escape(t('街头挣币方式'))}">
        <h3>${escape(t('街头挣币方式'))}</h3>
        <ul class="economy-activity-list">${activityItems}</ul>
      </section>
    </div>`;
    if (vehicleTemplate) {
      const fragment = vehicleTemplate.cloneNode(true);
      fragment.querySelector('#vehicle-picker').innerHTML = vehicleSections.vehicles;
      fragment.querySelector('#vehicle-loadout').insertAdjacentHTML('afterbegin', vehicleSections.parts);
      fragment.querySelector('#vehicle-preview').innerHTML = vehicleSections.preview;
      shopPanel.querySelector('.vehicle-shop-sections').append(fragment);
    }
  }

  function renderInventory() {
    if (!inventoryPanel) return;
    const balance = snapshot?.balance ?? 0;
    const inventory = snapshot?.inventory ?? {};
    const equipment = snapshot?.equipment ?? {};
    const loadout = resolveLoadout(snapshot);
    const basketEntries = Object.entries(snapshot?.fishBasket ?? {});
    const usable = Boolean(available && snapshot);
    const status = effectiveStatus();
    const target = getGiftTarget();

    const ownedStreetEntries = Object.entries(PRODUCTS)
      .filter(([sku]) => !isFishingSku(sku) && !Object.hasOwn(VEHICLE_PRODUCTS, sku) && (inventory[sku] ?? 0) > 0);

    const fishingLoadoutCards = fishingProducts
      .filter(([sku]) => (inventory[sku] ?? 0) > 0)
      .map(([sku, item]) => renderFishingCard(sku, item, { balance, inventory, loadout, usable, inShop: false })).join('');

    const basketMarkup = renderCatchList(basketEntries, {
      usable,
      emptyText: '鱼篓还是空的，去湘江边甩一竿吧。',
      sellLabel: '鱼市卖出',
    });

    const cards = ownedStreetEntries.length
      ? ownedStreetEntries.map(([sku, item]) => {
        const stock = inventory[sku] ?? 0;
        const equipped = item.kind === 'wearable' && equipment[item.slot] === sku;
        const kindLabel = t(ECONOMY_KIND_LABELS[item.kind] ?? item.kind);
        const equippedBadge = equipped ? `<span class="economy-badge is-highlight">${escape(t('已装备'))}</span>` : '';
        const stockText = item.kind === 'consumable' ? message`数量 × ${stock}` : t('已拥有');
        const actions = [];
        if (item.kind === 'wearable') {
          const disabledAttr = (!usable || equipped || pending) ? ' disabled' : '';
          actions.push(`<button type="button" class="${equipped ? 'secondary' : 'primary'}" data-economy-action="equip" data-sku="${escape(sku)}" aria-label="${escape(message`装备${item.name}`)}"${disabledAttr}>${escape(equipped ? t('已装备') : t('装备'))}</button>`);
        } else {
          const disabledAttr = (!usable || pending) ? ' disabled' : '';
          actions.push(`<button type="button" class="primary" data-economy-action="use" data-sku="${escape(sku)}" aria-label="${escape(message`使用${item.name}`)}"${disabledAttr}>${escape(t('使用'))}</button>`);
          if (item.giftable) {
            const noTargetAttr = !target ? ' aria-disabled="true" data-no-target="true"' : '';
            actions.push(`<button type="button" class="secondary" data-economy-action="gift" data-sku="${escape(sku)}" aria-label="${escape(message`赠饮${item.name}`)}"${disabledAttr}${noTargetAttr}>${escape(t('赠饮'))}</button>`);
          }
        }
        return `<article class="economy-card${equipped ? ' is-equipped' : ''}" data-sku="${escape(sku)}">
          <div class="economy-card-head">
            <h3>${escape(t(item.name))}</h3>
            <span class="economy-stock">${escape(stockText)}</span>
          </div>
          <div class="economy-card-badges">
            <span class="economy-badge">${escape(kindLabel)}</span>${equippedBadge}
          </div>
          <p class="economy-card-desc">${escape(t(ECONOMY_PRODUCT_DESCRIPTIONS[sku] ?? ''))}</p>
          <div class="economy-card-footer">
            <div class="economy-actions">${actions.join('')}</div>
          </div>
        </article>`;
      }).join('')
      : `<p class="empty-note">${escape(t('背包还是空的，去街头小店逛逛吧。'))}</p>`;

    const nowMs = Date.now();
    const vehiclePurchaseIds = snapshot?.vehiclePurchaseIds ?? {};
    const rental = snapshot?.vehicleRental;
    const hasActiveVehicleRental = Boolean(
      rental?.kind
      && resolveUniversalVehicleEntitlement({ vehicleRental: rental }, rental.kind, nowMs).kind === rental.kind,
    );
    const hasOwnedVehicleItem = Object.keys(VEHICLE_CATALOG).some(sku => sku !== 'bike' && (inventory[sku] ?? 0) > 0);
    const hasOwnedVehiclePart = Object.entries(VEHICLE_PRODUCTS).some(
      ([sku, item]) => item.kind === 'vehicle-part' && (inventory[sku] ?? 0) > 0,
    );
    const hasOwnedVehicles = Boolean(
      Object.values(vehiclePurchaseIds).some(id => typeof id === 'string' && id.length > 0)
      || hasActiveVehicleRental
      || hasOwnedVehicleItem
      || hasOwnedVehiclePart,
    );
    const hasOwnedHousing = Boolean(
      Object.values(snapshot?.homes ?? {}).some(contract => {
        if (!contract) return false;
        if (contract.owned) return true;
        const lease = contract.lease;
        if (!lease) return false;
        const leaseStatus = evaluateLeaseStatus(lease, nowMs, snapshot?.lastSeenMs);
        return Boolean(leaseStatus.canUseGarage || !lease.depositRefunded);
      })
      || Object.values(snapshot?.vehicleLocations ?? {}).some(location => location?.state === 'custody')
      || Boolean(snapshot?.homeSpawnId),
    );
    const housingMarkup = hasOwnedHousing ? renderHousing(false, usable) : '';
    const hasAnyInventoryAsset = ownedStreetEntries.length > 0 || fishingLoadoutCards.length > 0 || basketEntries.length > 0 || hasOwnedVehicles || Boolean(housingMarkup);
    inventoryPanel.innerHTML = `<header class="panel-header">
      <div class="economy-header-meta">
        <div>
          <p class="eyebrow">${escape(t('随身玩具与街头装扮'))}</p>
          <h2 id="inventory-title">${escape(t('我的背包'))}</h2>
        </div>
        <span class="economy-balance-pill" data-economy-balance>${escape(usable ? formatCoins(balance) : t('余额暂不可用'))}</span>
      </div>
      <button type="button" class="close" data-close="inventory-panel" aria-label="${escape(t('关闭背包'))}">×</button>
    </header>
    <div class="economy-body">
      <p class="economy-status" role="status" aria-live="polite" data-tone="${escape(status.tone)}">${escape(status.text)}</p>
      ${renderLedger()}
      ${hasAnyInventoryAsset ? '' : `<p class="empty-note" data-inventory-empty="true">${escape(t('背包还是空的，去街头小店逛逛吧。'))}</p>`}
      ${hasOwnedVehicles ? vehicleSectionsMarkup(renderVehicleSections(false, usable)) : ''}
      ${housingMarkup}
      ${fishingLoadoutCards ? `<section class="economy-section" aria-label="${escape(t('钓具搭配'))}">
        <h3 class="economy-section-title">${escape(t('钓具搭配'))}</h3>
        ${fishingSummary(inventory, loadout)}
        <div class="economy-grid">${fishingLoadoutCards}</div>
      </section>` : ''}
      ${basketEntries.length ? `<section id="fish-basket" class="economy-section" aria-label="${escape(t('我的鱼篓'))}">
        <h3 class="economy-section-title">${escape(t('我的鱼篓'))}</h3>
        ${basketMarkup}
      </section>` : ''}
      ${ownedStreetEntries.length ? `<section class="economy-section" aria-label="${escape(t('随身玩具与街头装扮'))}">
        <h3 class="economy-section-title">${escape(t('随身玩具与街头装扮'))}</h3>
        <div class="economy-grid">${cards}</div>
      </section>` : ''}
    </div>`;
  }

  function render(nextSnapshot = snapshot, options = {}) {
    if (options.available !== undefined) available = Boolean(options.available);
    if (nextSnapshot !== undefined) snapshot = nextSnapshot;
    syncFishingDraft();
    if (options.errorCode !== undefined) {
      if (options.errorCode) setStatus(formatEconomyError(options.errorCode), 'error', options.errorCode);
      else setStatus('', 'info', null);
    }
    const panel = panelElement(openPanel);
    const active = doc?.activeElement;
    const focusedAction = panel?.contains?.(active) ? active.dataset : null;
    // Replacing the panel body otherwise jumps back to the first shop section between choices.
    const gearScroll = fishingDraft || isFishingSku(focusedAction?.sku)
      ? panel?.querySelector?.('.economy-body')?.scrollTop : undefined;
    pricingContext = getPricingContext();
    updateWallet();
    // Direct switches can leave a food tab active. Its render updates tea choices and stall quotes.
    if (!deferHiddenPanels || openPanel === 'shop' || foodTab) renderShop();
    if (!deferHiddenPanels || openPanel === 'inventory') renderInventory();
    if (gearScroll !== undefined) {
      const body = panel.querySelector('.economy-body');
      if (body) body.scrollTop = gearScroll;
    }
    if (focusedAction?.foodField) {
      focusableElements(panel).find(control => control.dataset?.foodField === focusedAction.foodField &&
        control.value === active.value)?.focus?.({ preventScroll: true });
    } else if (focusedAction?.economyAction) {
      const buttons = focusableElements(panel);
      const sameItem = button => focusedAction.sku
        ? button.dataset?.sku === focusedAction.sku
        : button.dataset?.catchId === focusedAction.catchId;
      const replacement = buttons.find(button => sameItem(button) && button.dataset.economyAction === focusedAction.economyAction)
        ?? buttons.find(button => button.dataset?.economyAction && sameItem(button)) ?? buttons[0];
      replacement?.focus?.({ preventScroll: true });
    }
  }

  function fishQuote(fish, catchId = fish?.catchId) {
    const fishMarketPricing = getLocationContext().fishMarketPricing;
    const saleContext = fishMarketPricing
      ? { ...pricingContext, ...fishMarketPricing }
      : pricingContext;
    const receiptRuleVersion = catchId && Object.hasOwn(snapshot?.fishReceipts ?? {}, catchId)
      ? snapshot.fishReceipts[catchId]?.ruleVersion
      : undefined;
    return quoteFishSale(fish, saleContext, { ruleVersion: receiptRuleVersion });
  }

  async function handleAction(action, targetId, changes) {
    if (onHousingAction && /^(home|garage)-/.test(action)) {
      if (pending) return economyResult(C.DUPLICATE_OPERATION);
      let result;
      pending = true;
      try { result = await onHousingAction(action, targetId, changes); }
      catch { result = economyResult(C.TRANSACTION_ABORTED); }
      finally { pending = false; }
      if (result.snapshot) snapshot = result.snapshot;
      if (result.ok && action !== 'home-locate') setStatus(() => t('操作已完成。'), 'success');
      if (!result.ok) setStatus(formatEconomyError(result.code), 'error', result.code);
      render();
      return result;
    }
    if (action === 'open-food' && onFoodOrder && (['milk-tea', 'noodles'].includes(targetId) ||
        targetId === 'night-market' && onNightMarketPickup)) {
      foodTab = targetId;
      const nearby = getLocationContext().foodShops ?? [];
      if (foodTab === 'milk-tea') {
        if (!teaShopMode) teaAnchorId = getLocationContext().foodAnchorId ?? null;
        const spot = streetLife.spots.find(item => item.id === teaAnchorId);
        const brand = MILK_TEA_BRANDS.find(item => teaAnchorId
          ? item.anchorId === teaAnchorId || item.id === spot?.serviceId
          : nearby.includes(item.id) || nearby.includes(item.anchorId));
        enterTeaShop(brand);
      } else if (foodTab === 'noodles') {
        const counter = NOODLE_SHOPS.find(({ id }) => nearby.includes(id));
        if (counter) noodleOrder.shopId = counter.id;
      }
      render();
      shopPanel?.querySelector?.('#city-food-counter')?.scrollIntoView?.({ block: 'nearest' });
      return economyResult(C.OK);
    }
    if (['night-pickup', 'night-eat'].includes(action) && onNightMarketPickup) {
      if (pending) return economyResult(C.DUPLICATE_OPERATION);
      pending = true;
      let result;
      try { result = await onNightMarketPickup(action === 'night-pickup' ? 'pickup' : 'eat', targetId); }
      catch { result = economyResult(C.TRANSACTION_ABORTED); }
      finally { pending = false; }
      if (result.snapshot) snapshot = result.snapshot;
      if (result.ok) {
        if (action === 'night-pickup') {
          setStatus(() => t('已取餐。'), 'success');
        } else {
          const remaining = typeof result.remainingBites === 'number' ? result.remainingBites : null;
          const isFinished = result.finished === true || remaining === 0
            || (result.finished === undefined && remaining === null);
          if (isFinished) {
            setStatus(() => t('已吃完。'), 'success');
          } else {
            const left = Math.max(1, remaining ?? 1);
            const nextZh = result.nextAction?.zh ?? '';
            const nextEn = result.nextAction?.en ?? '';
            setStatus(() => {
              if (result.stepKind === 'peel') {
                return localizedPack(
                  `剥完虾壳，还剩 ${left} 步${nextZh ? `（下一步：${nextZh}）` : ''}。`,
                  `Shell peeled, ${left} steps left${nextEn ? ` (next: ${nextEn})` : ''}.`,
                );
              }
              if (result.stepKind === 'eat') {
                return localizedPack(
                  `吃完虾肉，还剩 ${left} 步${nextZh ? `（下一步：${nextZh}）` : ''}。`,
                  `Tail eaten, ${left} step left${nextEn ? ` (next: ${nextEn})` : ''}.`,
                );
              }
              return localizedPack(
                `已吃一口，还剩 ${left} 口${nextZh ? `（下一步：${nextZh}）` : ''}。`,
                `Took a bite, ${left} left${nextEn ? ` (next: ${nextEn})` : ''}.`,
              );
            }, 'success');
          }
        }
      } else setStatus(formatEconomyError(result.code), 'error', result.code);
      render();
      return result;
    }
    if ((action === 'buy-food' && onFoodOrder) || (action === 'noodle-shift' && onNoodleShift)) {
      if (pending) return economyResult(C.DUPLICATE_OPERATION);
      const buyingTea = action === 'buy-food' && targetId === 'milk-tea';
      const buyingSnack = action === 'buy-food' && targetId === 'night-market';
      let request = noodleOrder;
      if (buyingTea || buyingSnack) {
        if (foodTab !== targetId) return { ok: false, code: C.INVALID_TARGET };
        const snack = buyingSnack ? snackContext() : null;
        const { atNightMarket, hour, weather } = buyingSnack ? snack : getLocationContext();
        request = buyingTea
          ? teaRequest(getPricingContext())
          : { ...nightOrder, stallId: snack.stallId, hour, weather };
        const live = buyingTea
          ? quoteTea(request)
          : quoteSnack({ ...request, playerPos: snack.playerPos });
        const displayed = buyingTea ? displayedTea : displayedSnack;
        const code = buyingTea ? teaAvailability(live, available && snapshot).code
          : !available || !Number.isFinite(snapshot?.balance) ? C.DB_UNAVAILABLE
            : !atNightMarket ? 'OUT_OF_SHOP_RANGE' : !live.ok ? live.code
              : snapshot.balance < live.amount ? C.INSUFFICIENT_FUNDS : null;
        if (code) {
          render();
          return { ok: false, code };
        }
        const liveStallId = buyingSnack ? (live.stallId ?? snack.stallId) : null;
        const displayedStallId = buyingSnack ? (displayed?.stallId ?? displayedSnackStallId) : null;
        if (buyingSnack && ((live.stallId != null && live.stallId !== snack.stallId) || displayedStallId !== liveStallId)) {
          setError('NIGHT_MARKET_STALL_MISMATCH');
          return { ok: false, code: 'NIGHT_MARKET_STALL_MISMATCH' };
        }
        const displayedQuoteId = buyingTea ? (displayed?.quoteId ?? displayed?.quoteKey) : snackQuoteId(displayed);
        const liveQuoteId = buyingTea ? (live?.quoteId ?? live?.quoteKey) : snackQuoteId(live);
        if (!displayed?.ok || displayed.amount !== live.amount || displayedQuoteId !== liveQuoteId ||
            (displayed.expiresAt != null && displayed.expiresAt <= Date.now()) ||
            (live.expiresAt != null && live.expiresAt <= Date.now())) {
          setError(C.QUOTE_CHANGED);
          return { ok: false, code: C.QUOTE_CHANGED };
        }
        request.expectedAmount = live.amount;
        if (buyingSnack) request.stallId = liveStallId;
        const resolvedQuoteId = live.quoteId ?? live.quoteKey;
        if (resolvedQuoteId != null) request.quoteId = resolvedQuoteId;
      }
      pending = true;
      let result;
      try {
        if (buyingTea || buyingSnack) render();
        result = action === 'buy-food'
          ? await onFoodOrder(targetId, structuredClone(request))
          : await onNoodleShift(targetId, noodleOrder.shopId, changes);
      } catch { result = economyResult(C.TRANSACTION_ABORTED); }
      finally { pending = false; }
      if (result.snapshot) snapshot = result.snapshot;
      if (result.ok && buyingSnack && sharedDishes.size) {
        const next = sharedDishes.values().next().value;
        Object.assign(nightOrder, { portionId: undefined, spiceId: undefined, flavorId: undefined, extras: [] }, next);
        sharedDishes.delete(next.itemId);
      }
      if (result.ok) setStatus(() => t(action === 'buy-food' ? '已出单。' : targetId.startsWith('lan-') ?
        '已发送房间操作。' : '操作已完成。'), 'success');
      else setStatus(formatEconomyError(result.code), 'error', result.code);
      render();
      if (!result.ok) shopPanel?.querySelector?.('.economy-status')?.scrollIntoView?.({ block: 'nearest' });
      return result;
    }
    if (action === 'open-fishing-gear') {
      teaShopMode = false;
      teaAnchorId = null;
      openPanel = 'shop';
      if (shopPanel) shopPanel.hidden = false;
      if (inventoryPanel) inventoryPanel.hidden = true;
      render();
      const fishingSection = shopPanel?.querySelector?.('#fishing-gear-section');
      fishingSection?.scrollIntoView?.({ block: 'start' });
      focusableElements(fishingSection)[0]?.focus?.({ preventScroll: true });
      return economyResult(C.OK);
    }
    if (action === 'open-service') {
      if (!SERVICE_SHOPS.some(({id})=>id===targetId)) return economyResult(C.INVALID_ID);
      serviceShopId = targetId;
      render();
      shopPanel?.querySelector?.('#city-service-shop')?.scrollIntoView?.({block:'start'});
      return economyResult(C.OK);
    }
    if (action === 'buy-service' && onServicePurchase) {
      if (pending) return economyResult(C.DUPLICATE_OPERATION);
      pending = true;
      let result;
      try { result = await onServicePurchase({shopId:serviceShopId,itemId:targetId,changes}); }
      catch { result = economyResult(C.TRANSACTION_ABORTED); }
      finally { pending = false; }
      if (result.ok) setStatus(()=>t('已更新角色造型。'),'success');
      else setStatus(formatEconomyError(result.code),'error',result.code);
      render();
      shopPanel?.querySelector?.('.economy-status')?.scrollIntoView?.({block:'nearest'});
      return result;
    }
    if (action === 'locate-shop') {
      const location = shopLocations.find(({ id }) => id === targetId);
      if (!location) return { ok: false, code: C.INVALID_TARGET };
      onLocateShop(location);
      return { ok: true, code: C.OK };
    }
    if (pending) return { ok: false, code: C.DUPLICATE_OPERATION };
    const { atDealer, atShop, atFishMarket } = getLocationContext();
    const vehicleAction = action === 'select-vehicle' || action === 'equip-vehicle-part'
      || Object.hasOwn(VEHICLE_ACTION_LABELS, action)
      || (action === 'purchase' && Object.hasOwn(VEHICLE_PRODUCTS, targetId));
    const locationError = vehicleAction && atDealer !== true ? 'dealer_required'
      : action === 'purchase' && !vehicleAction && atShop !== true ? 'shop_required'
      : action === 'sell-catch' && atFishMarket !== true ? 'fish_market_required' : null;
    if (locationError) {
      setError(locationError);
      panelElement(openPanel)?.querySelector?.('.economy-status')?.scrollIntoView?.({ block: 'nearest' });
      return { ok: false, code: locationError };
    }
    if (action === 'select-vehicle') {
      const entitlement = resolveUniversalVehicleEntitlement(snapshot, targetId, Date.now());
      if (targetId !== 'bike' && (!available || targetId !== entitlement.kind)) {
        setError(C.VEHICLE_REQUIRED);
        return { ok: false, code: C.VEHICLE_REQUIRED };
      }
      pending = true;
      let result;
      try {
        result = await onSelectVehicle(targetId) ?? { ok: true, code: C.OK };
      } catch {
        result = { ok: false, code: C.TRANSACTION_ABORTED };
      } finally {
        pending = false;
      }
      if (result.ok) {
        preferredVehicle = targetId;
        const name = targetId === 'bike' ? '单车' : VEHICLE_PRODUCTS[targetId].name;
        setStatus(() => message`已选用${name}。`, 'success');
        render();
      } else setError(result.code ?? C.TRANSACTION_ABORTED);
      return result;
    }
    if (!available || !snapshot) {
      setStatus(formatEconomyError(C.DB_UNAVAILABLE), 'error', C.DB_UNAVAILABLE);
      render();
      return { ok: false, code: C.DB_UNAVAILABLE };
    }

    if (Object.hasOwn(VEHICLE_ACTION_LABELS, action)) {
      const model = vehicleSpec(targetId);
      if (!model?.price) {
        setError(C.VEHICLE_REQUIRED);
        return { ok: false, code: C.VEHICLE_REQUIRED };
      }
      const request = { vehicleId: targetId };
      pending = true;
      let result;
      try {
        if (action === 'test-drive') result = await onStartTestDrive(request);
        else if (action === 'trade-in-vehicle') result = await onTradeInVehicle(request);
        else result = await onRentVehicle({ ...request, mode: action });
      } catch {
        result = { ok: false, code: C.TRANSACTION_ABORTED };
      } finally {
        pending = false;
      }
      if (result?.snapshot) snapshot = result.snapshot;
      if (result?.ok) {
        if (action !== 'trade-in-vehicle') preferredVehicle = targetId;
        else if (preferredVehicle === targetId) preferredVehicle = 'bike';
        setStatus(() => message`已办理${VEHICLE_ACTION_LABELS[action]}：${model.name}。`, 'success');
      } else {
        const code = result?.code ?? C.TRANSACTION_ABORTED;
        if (code === C.DB_UNAVAILABLE || code === C.STORE_CLOSED) available = false;
        setStatus(formatEconomyError(code), 'error', code);
      }
      render();
      return result;
    }

    if (action === 'sell-catch' || action === 'release-catch') {
      const fish = snapshot.fishBasket?.[targetId];
      if (!fish) {
        setStatus(formatEconomyError(C.CATCH_NOT_IN_BASKET), 'error', C.CATCH_NOT_IN_BASKET);
        render();
        return { ok: false, code: C.CATCH_NOT_IN_BASKET };
      }
      const fishName = fishDisplayName(fish);
      const expectedQuote = fishQuote(fish, targetId);
      pending = true;
      let result;
      try {
        result = action === 'sell-catch'
          ? await onSellCatch({ catchId: targetId, expectedUnitPrice: expectedQuote ?? undefined })
          : await onReleaseCatch({ catchId: targetId });
      } catch {
        result = { ok: false, code: C.TRANSACTION_ABORTED };
      } finally {
        pending = false;
      }
      if (result?.snapshot) snapshot = result.snapshot;
      if (result?.ok) {
        const soldAmount = result.effects?.find?.(e => e.type === 'catch-sold')?.amount ?? expectedQuote ?? 0;
        const feedback = action === 'sell-catch'
          ? () => message`已卖出${fishDisplayName(fish)}，获得 ${soldAmount} ${CURRENCY.name}。`
          : () => message`已将${fishDisplayName(fish)}放回湘江。`;
        setStatus(feedback, 'success', null);
      } else {
        const code = result?.code ?? C.TRANSACTION_ABORTED;
        if (code === C.DB_UNAVAILABLE || code === C.STORE_CLOSED) available = false;
        setStatus(formatEconomyError(code), 'error', code);
      }
      render();
      return result;
    }

    const sku = targetId;
    const factorySlot = action === 'equip-vehicle-part' ? Object.keys(FACTORY_LABELS).find(slot => sku === `scooter-stock-${slot}`) : null;
    const item = factorySlot ? { name: FACTORY_LABELS[factorySlot], slot: factorySlot, kind: 'vehicle-part' }
      : Object.hasOwn(PRODUCTS, sku) ? PRODUCTS[sku] : null;
    if (!item) {
      setStatus(formatEconomyError(C.UNKNOWN_SKU), 'error', C.UNKNOWN_SKU);
      render();
      return { ok: false, code: C.UNKNOWN_SKU };
    }
    const entitlement = resolveVehicleEntitlement({ ...snapshot, nowMs: Date.now() }, SCOOTER_SKU);
    if (action === 'equip-vehicle-part' && item.kind !== 'vehicle-part') {
      setError(C.NOT_EQUIPPABLE);
      return { ok: false, code: C.NOT_EQUIPPABLE };
    }
    const previousPart = action === 'equip-vehicle-part' ? VEHICLE_PRODUCTS[entitlement.loadout[item.slot]] : null;
    const price = action === 'purchase' ? quoteProduct(sku, pricingContext) : null;
    if (action === 'purchase' && (snapshot.balance ?? 0) < price) {
      setStatus(formatEconomyError(C.INSUFFICIENT_FUNDS), 'error', C.INSUFFICIENT_FUNDS);
      render();
      return { ok: false, code: C.INSUFFICIENT_FUNDS };
    }
    if (isFishingSku(sku) && item.price === 0) {
      setError(C.UNKNOWN_SKU);
      return { ok: false, code: C.UNKNOWN_SKU };
    }
    let selection;
    if (action === 'select-rod' || action === 'select-bait') {
      syncFishingDraft();
      const rod = action === 'select-rod';
      const kind = rod ? 'fishing-rod' : 'fishing-bait';
      const otherKind = rod ? 'fishing-bait' : 'fishing-rod';
      if (!hasPaidGear(snapshot.inventory, sku, kind)) {
        const code = item.kind === kind ? C.INSUFFICIENT_STOCK : C.UNKNOWN_SKU;
        setError(code);
        return { ok: false, code };
      }
      const loadout = resolveLoadout(snapshot);
      const other = hasPaidGear(snapshot.inventory, fishingDraft, otherKind)
        ? fishingDraft : rod ? loadout.baitSku : loadout.rodSku;
      if (!hasPaidGear(snapshot.inventory, other, otherKind)) {
        fishingDraft = sku;
        clearError();
        return { ok: true, code: C.OK, draft: true };
      }
      selection = rod ? { rodSku: sku, baitSku: other } : { rodSku: other, baitSku: sku };
    }

    let giftTarget = null;
    if (action === 'gift') {
      const resolved = getGiftTarget();
      giftTarget = typeof resolved === 'string' ? resolved : resolved?.id ?? null;
      if (!giftTarget) {
        setStatus(formatEconomyError(C.INVALID_TARGET), 'error', C.INVALID_TARGET);
        render();
        return { ok: false, code: C.INVALID_TARGET };
      }
    }

    const session = fishingSession;
    pending = true;
    let result;
    try {
      if (action === 'purchase') result = await onPurchase({ sku, quantity: 1, expectedUnitPrice: price });
      else if (action === 'use') result = await onUse({ sku });
      else if (action === 'equip') result = await onEquip({ sku });
      else if (action === 'equip-vehicle-part') result = await onEquipVehiclePart({ sku });
      else if (action === 'gift') result = await onGift({ sku, target: giftTarget });
      else if (selection) result = await onSelectFishingGear(selection);
      else result = { ok: false, code: C.INVALID_ID };
    } catch {
      result = { ok: false, code: C.TRANSACTION_ABORTED };
    } finally {
      pending = false;
    }

    if (selection && session !== fishingSession) {
      render();
      return result;
    }
    if (selection && result?.ok) fishingDraft = null;
    if (result?.snapshot) snapshot = result.snapshot;
    if (result?.ok) {
      const feedback = action === 'purchase'
        ? () => message`已购买${item.name}。`
        : action === 'equip-vehicle-part' && previousPart
          ? () => message`已将${previousPart.name}换为${item.name}。`
        : action === 'equip' || action === 'equip-vehicle-part'
          ? () => message`已装备${item.name}。`
          : action === 'gift'
            ? () => message`已送出${item.name}。`
            : (action === 'select-rod' || action === 'select-bait')
              ? () => message`已选用${item.name}。`
              : () => message`已使用${item.name}。`;
      setStatus(feedback, 'success', null);
    } else {
      const code = result?.code ?? C.TRANSACTION_ABORTED;
      if (code === C.DB_UNAVAILABLE || code === C.STORE_CLOSED) available = false;
      setStatus(formatEconomyError(code), 'error', code);
    }
    render();
    return result;
  }

  function handlePanelClick(event) {
    const closeButton = event.target?.closest?.('[data-close]');
    if (closeButton) {
      close();
      return;
    }
    const actionButton = event.target?.closest?.('[data-economy-action]');
    if (!actionButton || actionButton.disabled) return;
    const action = actionButton.dataset?.economyAction;
    const targetId = actionButton.dataset?.sku || actionButton.dataset?.catchId;
    const card = action==='buy-service'?actionButton.closest('.economy-card'):null;
    const changes = action==='garage-park'?actionButton.closest('.garage-bay')?.querySelector('[data-garage-vehicle]')?.value
      :card?Object.fromEntries([...card.querySelectorAll('[data-service-field]')]
      .map(select=>[select.dataset.serviceField,Number(select.value)]))
      : action==='noodle-shift'?shopPanel.querySelector(targetId.startsWith('lan-')?
        '[data-lan-shift-choice]':'[data-shift-choice]')?.value:undefined;
    if (action && targetId) void handleAction(action, targetId, changes);
  }

  function handleKeydown(event) {
    if (!openPanel) return;
    if (event.key === 'Escape') {
      event.preventDefault?.();
      close();
      return;
    }
    if (event.key === 'Tab') {
      const activeEl = panelElement(openPanel);
      const focusables = focusableElements(activeEl);
      if (focusables.length < 2) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && doc?.activeElement === first) {
        event.preventDefault?.();
        last.focus?.();
      } else if (!event.shiftKey && doc?.activeElement === last) {
        event.preventDefault?.();
        first.focus?.();
      }
    }
  }

  for (const el of [shopPanel, inventoryPanel]) {
    el?.addEventListener?.('click', handlePanelClick, { signal: listeners.signal });
    el?.addEventListener?.('keydown', handleKeydown, { signal: listeners.signal });
  }
  doc?.addEventListener?.('keydown', handleKeydown, { signal: listeners.signal });
  shopPanel?.addEventListener?.('change', handleFoodChange, { signal: listeners.signal });

  function open(name, trigger = null) {
    if (name !== 'shop' && name !== 'inventory') return false;
    if (openPanel !== name) fishingDraft = null;
    if (name === 'shop') {
      teaShopMode = false;
      teaAnchorId = null;
    }
    lastTrigger = trigger ?? doc?.activeElement ?? lastTrigger;
    openPanel = name;
    if (shopPanel) shopPanel.hidden = name !== 'shop';
    if (inventoryPanel) inventoryPanel.hidden = name !== 'inventory';
    render();
    const targetPanel = panelElement(name);
    const focusables = focusableElements(targetPanel);
    if (focusables.length) focusables[0].focus?.();
    else targetPanel?.focus?.();
    return true;
  }

  function openTeaMenu(anchorId = 'wuyi-tea', trigger = null) {
    fishingDraft = null;
    serviceShopId = null;
    teaShopMode = true;
    teaAnchorId = anchorId || 'wuyi-tea';
    const spot = streetLife.spots.find(item => item.id === teaAnchorId);
    enterTeaShop(MILK_TEA_BRANDS.find(brand => brand.anchorId === teaAnchorId || brand.id === spot?.serviceId));
    foodTab = 'milk-tea';
    lastTrigger = trigger ?? doc?.activeElement ?? lastTrigger;
    openPanel = 'shop';
    if (shopPanel) shopPanel.hidden = false;
    if (inventoryPanel) inventoryPanel.hidden = true;
    render();
    const targetPanel = panelElement('shop');
    const focusables = focusableElements(targetPanel);
    if (focusables.length) focusables[0].focus?.();
    else targetPanel?.focus?.();
    return true;
  }

  function close(name = null) {
    if (name && openPanel !== name) return false;
    fishingDraft = null;
    const closed = openPanel;
    openPanel = null;
    if (shopPanel) shopPanel.hidden = true;
    if (inventoryPanel) inventoryPanel.hidden = true;
    if (closed === 'shop') {
      sharedDishes.clear();
      foodTab = null;
      teaShopMode = false;
      teaAnchorId = null;
      displayedSnack = undefined;
      displayedSnackStallId = null;
    }
    const trigger = lastTrigger;
    lastTrigger = null;
    trigger?.focus?.();
    if (closed) onClose(panelId(closed));
    return Boolean(closed);
  }

  function setError(code) {
    setStatus(formatEconomyError(code), 'error', code);
    render();
  }

  function clearError() {
    setStatus('', 'info', null);
    render();
  }

  function setAvailable(flag) {
    available = Boolean(flag);
    render();
  }

  return {
    render,
    focusDealership: () => shopPanel?.querySelector?.('#vehicle-picker')?.scrollIntoView?.({ block: 'nearest' }),
    renderPhoneWallet(target) {
      const balance = available && snapshot ? formatCoins(snapshot.balance) : '—';
      target.innerHTML = `<p class="phone-wallet-balance">${escape(balance)}</p>${renderLedger('phone-wallet-ledger-title')}`;
    },
    open,
    openTeaMenu,
    close,
    handleAction,
    setError,
    clearError,
    setAvailable,
    getPreferredVehicle: () => preferredVehicle,
    getState: () => ({ openPanel, snapshot, available, errorCode, statusMessage, statusTone }),
    dispose() {
      listeners.abort();
    },
  };
}
