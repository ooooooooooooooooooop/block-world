import streetLife from '../data/street-life.json' with { type: 'json' };

export function menuOptions(entries) {
  if (!Array.isArray(entries)) return Object.freeze({});
  const pairs = [];
  for (const entry of entries) {
    if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !entry[0]) continue;
    const [id, name, price = 0, meta = null] = entry;
    const extra = meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : null;
    pairs.push([id, Object.freeze(extra ? { id, name, price, ...extra } : { id, name, price })]);
  }
  return Object.freeze(Object.fromEntries(pairs));
}

export function foodCounter(anchorId, name) {
  const spot = typeof anchorId === 'string'
    ? streetLife.spots.find(item => item.id === anchorId) : null;
  if (!spot) return null;
  const { x, z, district, estimated } = spot;
  return Object.freeze({ anchorId, x, z, district, estimated, name, radiusMeters: 5 });
}

export function isNearFoodCounter(position, counter) {
  return Boolean(counter && typeof counter === 'object' &&
    Number.isFinite(position?.x) && Number.isFinite(position?.z) &&
    Number.isFinite(counter.x) && Number.isFinite(counter.z) && Number.isFinite(counter.radiusMeters) &&
    Math.hypot(position.x - counter.x, position.z - counter.z) <= counter.radiusMeters);
}

export function menuSelection(catalog, ids, limit = Infinity) {
  if (!catalog || typeof catalog !== 'object') return null;
  if (!Array.isArray(ids) || ids.length > limit || new Set(ids).size !== ids.length) return null;
  return ids.every(id => typeof id === 'string' && Object.hasOwn(catalog, id))
    ? ids.map(id => catalog[id]) : null;
}

function drinkMeta({
  teaBase, flavorTags, hasDairy = false, hasNuts = false, caffeineLevel = 'low',
  recommendedSweetness = 'half', recommendedIce = 'less', tastingNote = '',
}) {
  const allergenNotes = [];
  if (hasDairy) allergenNotes.push('含乳制品');
  if (hasNuts) allergenNotes.push('含坚果');
  return Object.freeze({
    teaBase,
    flavorTags: Object.freeze([...flavorTags]),
    hasDairy,
    hasNuts,
    caffeineLevel,
    allergenNotes: Object.freeze(allergenNotes),
    recommendedSweetness,
    recommendedIce,
    tastingNote,
  });
}

function brand(id, name, category, anchorId, drinks) {
  return Object.freeze({ id, category, ...foodCounter(anchorId, name), drinks: menuOptions(drinks) });
}

export const MILK_TEA_BRANDS = Object.freeze([
  brand('youlan', '幽兰茶局', '鲜奶茶', 'wuyi-tea', [
    ['orchid-latte', '兰香拿铁', 17, drinkMeta({
      teaBase: '锡兰红茶',
      flavorTags: ['奶油雪顶', '碧根果香', '顺滑醇厚'],
      hasDairy: true, hasNuts: true, caffeineLevel: 'medium',
      recommendedSweetness: 'seven', recommendedIce: 'less',
      tastingNote: '红茶底清亮回甘，顶层淡奶油拌碧根果碎越抿越香。',
    })],
    ['oolong-milk', '声声乌龙鲜乳', 16, drinkMeta({
      teaBase: '白桃乌龙',
      flavorTags: ['清甜白桃', '鲜乳绵密', '轻盈花香'],
      hasDairy: true, hasNuts: false, caffeineLevel: 'medium',
      recommendedSweetness: 'half', recommendedIce: 'less',
      tastingNote: '桃香先漫上鼻尖，乌龙茶韵把鲜乳的甜收得干净利落。',
    })],
    ['osmanthus-jelly', '桂花冻鲜茶', 18, drinkMeta({
      teaBase: '桂花乌龙',
      flavorTags: ['金桂清香', '滑嫩茶冻', '清润不腻'],
      hasDairy: true, hasNuts: false, caffeineLevel: 'low',
      recommendedSweetness: 'half', recommendedIce: 'less',
      tastingNote: '秋桂香气揉进茶汤，吸一口连带着微弹茶冻滑过喉间。',
    })],
    ['matcha-snowcap', '抹茶奶油雪顶', 19, drinkMeta({
      teaBase: '宇治风抹茶',
      flavorTags: ['微苦回甘', '厚乳雪顶', '茶香浓郁'],
      hasDairy: true, hasNuts: false, caffeineLevel: 'high',
      recommendedSweetness: 'seven', recommendedIce: 'less',
      tastingNote: '抹茶微苦托住绵密奶盖，搅匀后像一杯冰镇茶慕斯。',
    })],
  ]),
  brand('orange-isle', '橘洲暴打柠', '手打柠檬与果茶', 'xiangjiang-promenade-tea', [
    ['dancong-lemon', '手打鸭屎香柠茶', 14, drinkMeta({
      teaBase: '凤凰单丛',
      flavorTags: ['香水柠檬', '手锤爆汁', '单丛花韵'],
      hasDairy: false, hasNuts: false, caffeineLevel: 'medium',
      recommendedSweetness: 'half', recommendedIce: 'normal',
      tastingNote: '现锤香水柠檬激出青皮精油，单丛茶底收口清爽利落。',
    })],
    ['bayberry-cold-brew', '湘江杨梅冰萃', 18, drinkMeta({
      teaBase: '茉莉绿茶',
      flavorTags: ['现剥杨梅', '酸甜爆汁', '沁凉生津'],
      hasDairy: false, hasNuts: false, caffeineLevel: 'low',
      recommendedSweetness: 'half', recommendedIce: 'less',
      tastingNote: '杨梅果肉酸甜饱满，配茉莉冷萃一口压住江风燥热。',
    })],
    ['salted-wampee', '黄皮老盐柠', 15, drinkMeta({
      teaBase: '四季春青茶',
      flavorTags: ['咸鲜黄皮', '老盐回甘', '生津解暑'],
      hasDairy: false, hasNuts: false, caffeineLevel: 'low',
      recommendedSweetness: 'seven', recommendedIce: 'normal',
      tastingNote: '微咸老盐把黄皮独有的果酸吊得发亮，走累了喝最解乏。',
    })],
    ['mulberry-slush', '桑葚鲜果冰沙', 17, drinkMeta({
      teaBase: '清香绿茶',
      flavorTags: ['紫红果泥', '绵密冰沙', '果香微酸'],
      hasDairy: false, hasNuts: false, caffeineLevel: 'low',
      recommendedSweetness: 'half', recommendedIce: 'normal',
      tastingNote: '细碎冰沙裹满桑葚果粒，抿在舌尖凉意一路透到眉心。',
    })],
  ]),
  brand('pozi-sweets', '坡子街糖水铺', '老长沙甜水与芝士', 'pozi-tofu', [
    ['brown-sugar-mochi', '黑糖麻薯鲜奶', 16, drinkMeta({
      teaBase: '无茶底鲜乳',
      flavorTags: ['手熬黑糖', '拉丝米麻薯', '焦香浓郁'],
      hasDairy: true, hasNuts: false, caffeineLevel: 'none',
      recommendedSweetness: 'half', recommendedIce: 'less',
      tastingNote: '温热黑糖挂壁配软糯米麻薯，每一口都挂着焦糖奶香。',
    })],
    ['taro-milk', '芋泥波波厚乳', 17, drinkMeta({
      teaBase: '无茶底厚乳',
      flavorTags: ['手捣荔浦芋泥', '绵沙厚重', '香甜饱腹'],
      hasDairy: true, hasNuts: false, caffeineLevel: 'none',
      recommendedSweetness: 'half', recommendedIce: 'hot',
      tastingNote: '细捣芋泥还留着粉糯颗粒，厚乳裹着暖香特别扎实。',
    })],
    ['mung-bean-milk', '冰镇绿豆沙牛乳', 12, drinkMeta({
      teaBase: '无茶底绿豆沙',
      flavorTags: ['起沙绿豆', '清凉降火', '童年街角味'],
      hasDairy: true, hasNuts: false, caffeineLevel: 'none',
      recommendedSweetness: 'three', recommendedIce: 'less',
      tastingNote: '熬到出沙的绿豆兑进冰牛乳，老长沙夏夜最妥帖的解暑甜水。',
    })],
    ['berry-cheese', '芝士莓莓奶盖', 20, drinkMeta({
      teaBase: '茉莉毛尖',
      flavorTags: ['咸香芝士', '鲜草莓果肉', '层次分明'],
      hasDairy: true, hasNuts: false, caffeineLevel: 'low',
      recommendedSweetness: 'half', recommendedIce: 'less',
      tastingNote: '先抿咸香厚芝士再吸草莓茶沙，甜咸交错层次很分明。',
    })],
  ]),
]);

export const MILK_TEA_PROFILES = Object.freeze(Object.fromEntries(
  MILK_TEA_BRANDS.flatMap(shop => Object.values(shop.drinks).map(drink => [drink.id, Object.freeze({
    drinkId: drink.id,
    shopId: shop.id,
    teaBase: drink.teaBase,
    flavorTags: drink.flavorTags,
    hasDairy: drink.hasDairy,
    hasNuts: drink.hasNuts,
    caffeineLevel: drink.caffeineLevel,
    allergenNotes: drink.allergenNotes,
    recommendedSweetness: drink.recommendedSweetness,
    recommendedIce: drink.recommendedIce,
    tastingNote: drink.tastingNote,
  })])),
));

export function getMilkTeaProfile(drinkId) {
  return typeof drinkId === 'string' && Object.hasOwn(MILK_TEA_PROFILES, drinkId) ? MILK_TEA_PROFILES[drinkId] : null;
}
export const MILK_TEA_SIZES = menuOptions([
  ['medium', '中杯'], ['large', '大杯', 3], ['bucket', '吨吨桶', 7],
]);
export const MILK_TEA_SWEETNESS = menuOptions([
  ['full', '全糖'], ['seven', '七分糖'], ['half', '半糖'], ['three', '三分糖'], ['zero', '无额外糖'],
]);
export const MILK_TEA_ICE = menuOptions([
  ['normal', '正常冰'], ['less', '少冰'], ['no-ice', '去冰'], ['hot', '热饮'],
]);
export const MILK_TEA_TOPPINGS = menuOptions([
  ['pecan', '碧根果碎', 3], ['crystal-boba', '脆波波', 2], ['brown-pearl', '黑糖珍珠', 2],
  ['taro-paste', '手捣芋泥', 3], ['tea-jelly', '冻顶茶冻', 2], ['cheese-foam', '芝士奶盖', 4],
]);

// Legacy shop ids identify the original counter. New shop ids are the spot ids.
export function resolveMilkTeaShop(shopId, branchId) {
  const brand = MILK_TEA_BRANDS.find(item => item.id === shopId);
  const id = branchId === undefined ? (brand?.anchorId ?? shopId) : branchId;
  const spot = streetLife.spots.find(item => item.id === id);
  if (!spot || !Number.isFinite(spot.x) || !Number.isFinite(spot.z)) return null;
  const original = MILK_TEA_BRANDS.find(item => item.anchorId === id);
  const owner = original ?? (spot.kind === 'tea' && MILK_TEA_BRANDS.find(item => item.id === spot.serviceId));
  if (!owner || (shopId !== owner.id && shopId !== id)) return null;
  return Object.freeze({
    ...foodCounter(id, original ? owner.name : spot.label || id),
    shopId: original ? owner.id : id, brandId: owner.id, branchId: id,
  });
}

export function isNearMilkTeaShop(playerPos, shopId, branchId) {
  return isNearFoodCounter(playerPos, resolveMilkTeaShop(shopId, branchId));
}

function orderCounter(order, brand) {
  const ctx = order.pricingContext;
  const ids = [order.branchId, order.anchorId, order.streetAnchorId, order.spotId, order.quoteContext?.branchId,
    ctx?.branchId, ctx?.anchorId, ctx?.streetAnchorId, ctx?.spotId].filter(id => id !== undefined);
  for (const id of [order.shopId, ctx?.shopId]) {
    if (id !== undefined && id !== brand.id) ids.push(id);
  }
  if (ids.some(id => id !== ids[0]) || (order.brandId !== undefined && order.brandId !== brand.id) ||
      (order.serviceId !== undefined && order.serviceId !== brand.id)) return null;
  return resolveMilkTeaShop(brand.id, ids[0]);
}

export function canPickupMilkTea(order, anchorId, playerPos) {
  const spec = buildMilkTeaFoodSpec(order);
  return spec.ok && spec.anchorId === anchorId && isNearMilkTeaShop(playerPos, spec.shopId, anchorId);
}

const iceChoices = Object.freeze({
  'mulberry-slush': Object.freeze(['normal']),
  'mung-bean-milk': Object.freeze(['normal', 'less', 'no-ice']),
  'bayberry-cold-brew': Object.freeze(['normal', 'less', 'no-ice']),
});

export function milkTeaIceChoices(drinkId) {
  return typeof drinkId === 'string' && Object.hasOwn(iceChoices, drinkId) ? iceChoices[drinkId] : Object.keys(MILK_TEA_ICE);
}

export function menuLabel(title, choices = [], extras = [], translate = name => name) {
  const t = typeof translate === 'function' ? translate : name => name;
  const safeTitle = title == null ? '' : String(title);
  const selections = (Array.isArray(choices) ? choices : []).map(item => t(item));
  const extraList = Array.isArray(extras) ? extras.filter(option => option && typeof option === 'object') : [];
  if (extraList.length) selections.push(extraList.map(option => '+' + t(option.name)).join(''));
  return `${safeTitle}（${selections.join(' / ')}）`;
}

function normalizeWeather(weather) {
  if (typeof weather !== 'string') return null;
  const key = weather.trim().toLowerCase();
  if (['rain', 'rainy', 'drizzle', 'storm', 'wet'].includes(key)) return 'rainy';
  if (['hot', 'heatwave', 'sunny', 'clear', 'scorching'].includes(key)) return 'hot';
  if (['cold', 'chilly', 'windy', 'cool', 'fog', 'mist'].includes(key)) return 'chilly';
  if (['cloudy', 'overcast'].includes(key)) return 'cloudy';
  return null;
}

function normalizeTimeBand(timeBand) {
  if (typeof timeBand !== 'string') return null;
  const key = timeBand.trim().toLowerCase();
  if (['morning', 'dawn', 'early'].includes(key)) return 'morning';
  if (['noon', 'midday'].includes(key)) return 'noon';
  if (['afternoon', 'day'].includes(key)) return 'afternoon';
  if (['evening', 'dusk', 'sunset'].includes(key)) return 'evening';
  if (['night', 'late-night', 'midnight'].includes(key)) return 'night';
  return null;
}

function buildMilkTeaEffect({ shop, drink, cup, sugar, temperature, extras, pricingContext }) {
  const isHot = temperature.id === 'hot';
  const isNoIce = temperature.id === 'no-ice';
  const weather = normalizeWeather(pricingContext?.weather);
  const timeBand = normalizeTimeBand(pricingContext?.timeBand);
  const isSignatureMatch = sugar.id === drink.recommendedSweetness && temperature.id === drink.recommendedIce;

  let walkSpeedBoost = isHot ? 0.06 : shop.id === 'orange-isle' ? 0.12 : 0.08;
  let durationSec = 30 + cup.price * 3 + extras.length * 2;
  let weatherFit = 'neutral';
  let moodNote = isHot ? '热茶暖手，走路轻快些。' : isNoIce ? '茶香回甘，走路轻快些。' : '冰爽解渴，走路轻快些。';
  const sensoryParts = [drink.tastingNote];

  if (weather === 'rainy') {
    if (isHot) {
      walkSpeedBoost += 0.02;
      durationSec += 6;
      weatherFit = 'cozy';
      moodNote = '雨点敲在屋檐上，捧着热茶暖手又顺气，脚步轻快些。';
      sensoryParts.push('湿凉雨天喝热饮，茶气顺着指尖暖到胃里。');
    } else if (isNoIce) {
      durationSec += 3;
      weatherFit = 'cozy';
      moodNote = '小雨天喝去冰茶饮正合脾胃，茶香清润，走路轻快些。';
      sensoryParts.push('雨天去冰不激嗓子，茶底回甘更柔和。');
    } else {
      sensoryParts.push('雨气微凉，冰饮喝起来更显清冽醒神。');
    }
  } else if (weather === 'hot') {
    if (!isHot) {
      walkSpeedBoost += 0.02;
      durationSec += 6;
      weatherFit = 'refreshing';
      moodNote = shop.id === 'orange-isle'
        ? '烈日下喝一口手打冰果茶，沁凉直冲眉心，走路带风。'
        : '暑气蒸腾时来杯冰饮解渴，整个人都轻快起来。';
      sensoryParts.push('大热天喝冰凉茶饮，暑意瞬间退了大半。');
    } else {
      sensoryParts.push('热天啜热茶，以热解乏，茶香反而更透亮。');
    }
  } else if (weather === 'chilly') {
    if (isHot) {
      walkSpeedBoost += 0.02;
      durationSec += 6;
      weatherFit = 'cozy';
      moodNote = '江风微凉，热饮揣在手心一路暖身，走路轻快些。';
      sensoryParts.push('微凉江风里抿一口热饮，喉咙和手心都暖烘烘的。');
    } else {
      sensoryParts.push('凉风天喝冷饮格外清透，慢点吸更舒服。');
    }
  } else if (weather === 'cloudy') {
    durationSec += 2;
    sensoryParts.push('阴天漫步长沙街头，茶香伴着微风刚刚好。');
  }

  let timeBandNote = '';
  if (timeBand === 'morning') {
    if (drink.caffeineLevel === 'high' || drink.caffeineLevel === 'medium') {
      walkSpeedBoost += 0.01;
      durationSec += 3;
      timeBandNote = '清晨茶碱提神，赶早通勤、干活更有劲。';
    } else {
      timeBandNote = '清早来一杯清润饮品，不涩口也不腻人。';
    }
  } else if (timeBand === 'noon' || timeBand === 'afternoon') {
    if (!isHot) {
      walkSpeedBoost += 0.01;
      durationSec += 3;
      timeBandNote = timeBand === 'noon'
        ? '正午日头最足，冰爽茶汤刚好压住困意。'
        : '午后逛街嘴馋来一杯，甜度刚好续上精气神。';
    } else {
      timeBandNote = '午后捧着温热茶杯慢慢走，惬意又解乏。';
    }
  } else if (timeBand === 'evening' || timeBand === 'night') {
    if (drink.caffeineLevel === 'none') {
      durationSec += 4;
      timeBandNote = '无茶底不含咖啡因，逛完夜市回去也能安心好睡。';
    } else if (drink.caffeineLevel === 'high') {
      walkSpeedBoost += 0.01;
      timeBandNote = '高茶韵提神醒脑，适合夜游五一广场与湘江风光带。';
    } else {
      timeBandNote = '华灯初上捧着茶饮穿街过巷，夜风里满是长沙烟火气。';
    }
  }

  if (timeBandNote) sensoryParts.push(timeBandNote);
  if (isSignatureMatch) {
    durationSec += 4;
    if (weatherFit === 'neutral') weatherFit = 'ideal';
    sensoryParts.push('命中招牌推荐甜冰黄金配比，风味层次最舒展。');
  }

  const hasDairy = drink.hasDairy || extras.some(item => item.id === 'cheese-foam');
  const hasNuts = drink.hasNuts || extras.some(item => item.id === 'pecan');
  const allergenNotes = [];
  if (hasDairy) allergenNotes.push('含乳制品');
  if (hasNuts) allergenNotes.push('含坚果');

  const roundedBoost = Math.round(walkSpeedBoost * 1000) / 1000;
  return {
    status: isHot ? 'warm' : 'cool',
    walkSpeedBoost: roundedBoost,
    durationSec,
    moodNote,
    weatherFit,
    timeBandNote,
    sensoryNote: sensoryParts.join(''),
    flavorProfile: Object.freeze({
      teaBase: drink.teaBase,
      flavorTags: drink.flavorTags,
      caffeineLevel: drink.caffeineLevel,
      hasDairy,
      hasNuts,
      allergenNotes: Object.freeze(allergenNotes),
      recommendedSweetness: drink.recommendedSweetness,
      recommendedIce: drink.recommendedIce,
      isSignatureMatch,
    }),
  };
}

export function quoteMilkTeaOrder(order = {}) {
  if (!order || typeof order !== 'object' || Array.isArray(order)) {
    return { ok: false, code: 'INVALID_FOOD_ORDER' };
  }
  const {
    drinkId, size = 'medium', sweetness = 'full', ice = 'normal', toppings = [], pricingContext,
  } = order;
  const shop = typeof drinkId === 'string'
    ? MILK_TEA_BRANDS.find(brand => Object.hasOwn(brand.drinks, drinkId)) : null;
  const cup = menuSelection(MILK_TEA_SIZES, [size])?.[0];
  const sugar = menuSelection(MILK_TEA_SWEETNESS, [sweetness])?.[0];
  const temperature = menuSelection(MILK_TEA_ICE, [ice])?.[0];
  const extras = menuSelection(MILK_TEA_TOPPINGS, toppings, 3);
  if (!shop || !cup || !sugar || !temperature || !extras || !milkTeaIceChoices(drinkId).includes(ice)) {
    return { ok: false, code: 'INVALID_FOOD_ORDER' };
  }
  const ctx = pricingContext && typeof pricingContext === 'object' ? pricingContext : null;
  const counter = orderCounter(order, shop);
  if (!counter || (ctx && Object.hasOwn(ctx, 'playerPos') && !isNearFoodCounter(ctx.playerPos, counter))) {
    return { ok: false, code: 'OUT_OF_SHOP_RANGE' };
  }
  const drink = shop.drinks[drinkId];
  const amount = drink.price + cup.price + extras.reduce((sum, item) => sum + item.price, 0);
  // The wallet replaces pricingContext with a fresh position at debit time.
  const context = Object.freeze({
    branchId: counter.branchId,
    weather: normalizeWeather(ctx && Object.hasOwn(ctx, 'weather') ? ctx.weather : order.quoteContext?.weather),
    timeBand: normalizeTimeBand(ctx && Object.hasOwn(ctx, 'timeBand') ? ctx.timeBand : order.quoteContext?.timeBand),
  });
  const effect = buildMilkTeaEffect({ shop, drink, cup, sugar, temperature, extras, pricingContext: context });
  const priceBreakdown = Object.freeze({
    base: drink.price, size: cup.price, toppings: Object.freeze(extras), total: amount,
    marketStatus: '未核市价',
  });
  const quoteKey = JSON.stringify([context, drink.id, cup.id, sugar.id, temperature.id, priceBreakdown]);
  if (order.quoteKey !== undefined && order.quoteKey !== quoteKey) {
    return { ok: false, code: 'STALE_QUOTE', requiresConfirmation: true };
  }
  if ((order.amount !== undefined && order.amount !== amount) ||
      (order.priceYuan !== undefined && order.priceYuan !== amount)) {
    return { ok: false, code: 'INVALID_FOOD_ORDER' };
  }
  const label = translate => {
    const t = typeof translate === 'function' ? translate : name => name;
    const branch = counter.anchorId === shop.anchorId ? '' : `（${t(counter.name)}）`;
    return menuLabel(`${t(shop.name)}${branch}·${t(drink.name)}`,
      [cup.name, sugar.name, temperature.name], extras, t);
  };
  return {
    ok: true,
    code: 'OK',
    amount,
    priceYuan: amount,
    shopId: counter.shopId,
    branchId: counter.branchId,
    anchorId: counter.anchorId,
    branchName: counter.name,
    quoteContext: context,
    quoteKey,
    priceBreakdown,
    allergenNotes: effect.flavorProfile.allergenNotes,
    sizeName: cup.name,
    sweetnessName: sugar.name,
    iceName: temperature.name,
    brandId: shop.id,
    brandName: shop.name,
    drinkId: drink.id,
    drinkName: drink.name,
    size: cup.id,
    sweetness: sugar.id,
    ice: temperature.id,
    toppings: Object.freeze(extras.map(item => item.id)),
    cupLabel: label(name => name),
    label,
    effect,
  };
}

export function buildMilkTeaFoodSpec(orderOrQuote = {}) {
  if (!orderOrQuote || typeof orderOrQuote !== 'object' || Array.isArray(orderOrQuote)) {
    return Object.freeze({ ok: false, code: 'INVALID_FOOD_ORDER' });
  }
  if (orderOrQuote.ok === false) {
    return Object.freeze({ ok: false, code: orderOrQuote.code || 'INVALID_FOOD_ORDER' });
  }
  const quoteInput = {
    ...orderOrQuote,
    size: orderOrQuote.size ?? orderOrQuote.cupSize ?? orderOrQuote.sizeId ?? 'medium',
    sweetness: orderOrQuote.sweetness ?? orderOrQuote.sugar ?? orderOrQuote.sugarId ?? 'full',
    ice: orderOrQuote.ice ?? orderOrQuote.temperature ?? orderOrQuote.iceId ?? 'normal',
  };
  const quote = quoteMilkTeaOrder(quoteInput);
  if (!quote.ok) return Object.freeze(quote);
  const shop = MILK_TEA_BRANDS.find(item => item.id === quote.brandId);
  const drink = shop.drinks[quote.drinkId];
  const cup = MILK_TEA_SIZES[quote.size];
  const sugar = MILK_TEA_SWEETNESS[quote.sweetness];
  const temperature = MILK_TEA_ICE[quote.ice];
  const toppingNames = quote.toppings.map(id => MILK_TEA_TOPPINGS[id].name);

  return Object.freeze({
    ok: true,
    code: 'OK',
    kind: 'milk-tea',
    interactionKind: 'food-milk-tea',
    id: 'milk-tea',
    shopId: quote.shopId,
    branchId: quote.branchId,
    anchorId: quote.anchorId,
    branchName: quote.branchName,
    quoteContext: quote.quoteContext,
    quoteKey: quote.quoteKey,
    priceBreakdown: quote.priceBreakdown,
    allergenNotes: quote.allergenNotes,
    brandId: shop.id,
    brandName: shop.name,
    drinkId: drink.id,
    drinkName: drink.name,
    cupSize: cup.id,
    size: cup.id,
    sizeName: cup.name,
    sweetness: sugar.id,
    sweetnessName: sugar.name,
    ice: temperature.id,
    iceName: temperature.name,
    toppings: quote.toppings,
    toppingNames: Object.freeze(toppingNames),
    selections: quote.toppings,
    cupLabel: quote.cupLabel,
    amount: quote.amount,
    priceYuan: quote.priceYuan,
    effect: quote.effect,
  });
}

const BRAND_EN = Object.freeze({
  youlan: 'Orchid Tea House',
  'orange-isle': 'Orange Isle Smashed Lemon',
  'pozi-sweets': 'Pozi Street Sweet Shop',
});

const BRAND_QUEUE_PREFIX = Object.freeze({
  youlan: 'A',
  'orange-isle': 'B',
  'pozi-sweets': 'C',
});

const DRINK_EN = Object.freeze({
  'orchid-latte': 'Orchid Tea Latte',
  'oolong-milk': 'Oolong Fresh Milk Tea',
  'osmanthus-jelly': 'Osmanthus Jelly Tea',
  'matcha-snowcap': 'Matcha Cream Snowcap',
  'dancong-lemon': 'Smashed Lemon with Yashixiang Oolong',
  'bayberry-cold-brew': 'Xiang River Iced Bayberry Tea',
  'salted-wampee': 'Salted Wampee Lemon Tea',
  'mulberry-slush': 'Fresh Mulberry Slush',
  'brown-sugar-mochi': 'Brown Sugar Mochi Milk',
  'taro-milk': 'Taro and Boba Creamy Milk',
  'mung-bean-milk': 'Chilled Mung Bean Milk',
  'berry-cheese': 'Berry Tea with Cheese Foam',
});

const SIZE_EN = Object.freeze({
  medium: 'Medium',
  large: 'Large',
  bucket: 'Jumbo Bucket',
});

const SWEETNESS_EN = Object.freeze({
  full: 'Full Sugar',
  seven: '70% Sugar',
  half: 'Half Sugar',
  three: '30% Sugar',
  zero: 'No Added Sugar',
});

const ICE_EN = Object.freeze({
  normal: 'Regular Ice',
  less: 'Less Ice',
  'no-ice': 'No Ice',
  hot: 'Hot',
});

const TOPPING_EN = Object.freeze({
  pecan: 'Crushed Pecans',
  'crystal-boba': 'Crystal Boba',
  'brown-pearl': 'Brown Sugar Pearls',
  'taro-paste': 'Hand-mashed Taro',
  'tea-jelly': 'Dong Ding Tea Jelly',
  'cheese-foam': 'Cheese Foam',
});

const TOPPING_TEXTURE = Object.freeze({
  pecan: Object.freeze({
    zh: '碧根果碎焦香酥脆，裹着茶乳越嚼越香',
    en: 'toasted crushed pecans stay crisp and nutty in the creamy tea',
  }),
  'crystal-boba': Object.freeze({
    zh: '脆波波咔哧弹牙，给顺滑茶汤添了轻快嚼劲',
    en: 'crystal boba pops with a crisp bounce against the smooth tea',
  }),
  'brown-pearl': Object.freeze({
    zh: '黑糖珍珠软糯 Q 弹，咬开还带着温润焦糖香',
    en: 'brown sugar pearls chew soft and springy with warm caramel notes',
  }),
  'taro-paste': Object.freeze({
    zh: '手捣芋泥绵沙挂壁，每一口都扎实粉糯',
    en: 'hand-mashed taro clings thickly with soft, powdery richness',
  }),
  'tea-jelly': Object.freeze({
    zh: '冻顶茶冻滑溜微弹，吸进嘴里满是清亮茶韵',
    en: 'silky Dong Ding tea jelly glides in with a clean roasted-tea lift',
  }),
  'cheese-foam': Object.freeze({
    zh: '咸香芝士奶盖化进茶汤，咸甜交融更顺口',
    en: 'savory cheese foam folds into the tea for a rounded sweet-salt finish',
  }),
});

const DISTRICT_EN = Object.freeze({
  '五一广场': 'Wuyi Square',
  '坡子街': 'Pozi Street',
  '湘江风光带': 'Xiangjiang Waterfront',
  '太平街': 'Taiping Street',
  '黄兴广场': 'Huangxing Square',
  '橘子洲': 'Orange Isle',
  '岳麓山': 'Yuelu Mountain',
  '梅溪湖': 'Meixi Lake',
});

const SNOWCAP_DRINKS = new Set(['orchid-latte', 'matcha-snowcap']);

function normalizeHour(hour, fallback = 15) {
  if (typeof hour !== 'number' || !Number.isFinite(hour)) return fallback;
  return ((Math.floor(hour) % 24) + 24) % 24;
}

function hourToTimeBand(hour) {
  if (hour >= 5 && hour < 11) return 'morning';
  if (hour >= 11 && hour < 14) return 'noon';
  if (hour >= 14 && hour < 18) return 'afternoon';
  if (hour >= 18 && hour < 21) return 'evening';
  return 'night';
}

function resolveShopAndDrink(drinkId, brand) {
  if (typeof drinkId === 'string' && drinkId.trim()) {
    const cleanId = drinkId.trim();
    const matchedShop = MILK_TEA_BRANDS.find(shop => Object.hasOwn(shop.drinks, cleanId));
    if (matchedShop) return { shop: matchedShop, drink: matchedShop.drinks[cleanId] };
  }
  if (typeof brand === 'string' && brand.trim()) {
    const key = brand.trim();
    const matchedShop = MILK_TEA_BRANDS.find(
      shop => shop.id === key || shop.name === key || BRAND_EN[shop.id]?.toLowerCase() === key.toLowerCase(),
    );
    if (matchedShop) {
      const [firstDrink] = Object.values(matchedShop.drinks);
      return { shop: matchedShop, drink: firstDrink };
    }
  }
  const defaultShop = MILK_TEA_BRANDS[0];
  return { shop: defaultShop, drink: defaultShop.drinks['orchid-latte'] };
}

function resolveOption(catalog, key, fallbackId) {
  if (typeof key === 'string' && Object.hasOwn(catalog, key)) return catalog[key];
  if (typeof key === 'string' && key.trim()) {
    const trimmed = key.trim();
    const byName = Object.values(catalog).find(item => item.name === trimmed);
    if (byName) return byName;
  }
  return catalog[fallbackId];
}

function sanitizeToppings(toppings) {
  if (!Array.isArray(toppings)) return [];
  const seen = new Set();
  const result = [];
  for (const raw of toppings) {
    if (result.length >= 3) break;
    let item = null;
    if (typeof raw === 'string' && Object.hasOwn(MILK_TEA_TOPPINGS, raw)) {
      item = MILK_TEA_TOPPINGS[raw];
    } else if (typeof raw === 'string' && raw.trim()) {
      const trimmed = raw.trim();
      item = Object.values(MILK_TEA_TOPPINGS).find(opt => opt.name === trimmed) || null;
    } else if (raw && typeof raw === 'object' && typeof raw.id === 'string' && Object.hasOwn(MILK_TEA_TOPPINGS, raw.id)) {
      item = MILK_TEA_TOPPINGS[raw.id];
    }
    if (item && !seen.has(item.id)) {
      seen.add(item.id);
      result.push(item);
    }
  }
  return result;
}

function formatQueueCode(queueNumber, shopId) {
  const prefix = BRAND_QUEUE_PREFIX[shopId] || 'A';
  if (typeof queueNumber === 'string') {
    const trimmed = queueNumber.trim();
    const match = /^([A-Za-z])(\d{1,4})$/.exec(trimmed);
    if (match) {
      const seq = Math.max(1, Number.parseInt(match[2], 10));
      return { queueCode: `${match[1].toUpperCase()}${String(seq).padStart(3, '0')}`, queueSeq: seq };
    }
    const digitsOnly = /^\d{1,4}$/.exec(trimmed);
    if (digitsOnly) {
      const seq = Math.max(1, Number.parseInt(trimmed, 10));
      return { queueCode: `${prefix}${String(seq).padStart(3, '0')}`, queueSeq: seq };
    }
  }
  if (typeof queueNumber === 'number' && Number.isFinite(queueNumber)) {
    const rawInt = Math.abs(Math.trunc(queueNumber));
    const seq = rawInt === 0 ? 1 : ((rawInt - 1) % 999) + 1;
    return { queueCode: `${prefix}${String(seq).padStart(3, '0')}`, queueSeq: seq };
  }
  return { queueCode: `${prefix}001`, queueSeq: 1 };
}

function estimateWaitSeconds({ shop, drink, temperature, extras, district, hour, weather }) {
  let wait = 12;
  if (district === '五一广场' || district === '黄兴广场') wait += 22;
  else if (district === '坡子街' || district === '太平街') wait += 18;
  else if (district === '湘江风光带' || district === '橘子洲') wait += 10;
  else wait += 14;

  const isCoreHub = district === '五一广场' || district === '坡子街' || district === '黄兴广场' || district === '太平街';
  if (hour >= 18 && hour <= 22) {
    wait += isCoreHub ? 36 : 22;
  } else if (hour >= 12 && hour <= 16) {
    wait += isCoreHub ? 20 : 12;
  } else if (hour >= 23 || hour <= 1) {
    wait += isCoreHub ? 10 : 4;
  } else if (hour >= 6 && hour <= 10) {
    wait -= 8;
  } else {
    wait -= 10;
  }

  if (shop.id === 'orange-isle' || drink.id === 'mulberry-slush') wait += 8;
  if (SNOWCAP_DRINKS.has(drink.id) || drink.id === 'berry-cheese') wait += 5;
  if (temperature.id === 'hot') wait += 4;
  wait += extras.length * 4;

  if (weather === 'rainy') wait -= 6;
  else if (weather === 'hot' && temperature.id !== 'hot') wait += 8;
  else if (weather === 'chilly' && temperature.id === 'hot') wait += 5;

  return Math.max(10, Math.min(180, Math.round(wait)));
}

function buildStoreHint({ shop, drink, temperature, weather, hour }) {
  const isHot = temperature.id === 'hot';
  const isNight = hour >= 19 || hour <= 4;
  let zh = '';
  let en = '';

  if (shop.id === 'youlan') {
    if (SNOWCAP_DRINKS.has(drink.id)) {
      zh = '现打奶油雪顶易融，先挑一勺奶油配坚果碎，再搅匀茶底入口更香。';
      en = 'Fresh cream snowcap melts quickly—scoop a bit of cream and nuts first, then stir into the tea.';
    } else {
      zh = '现泡鲜奶茶到手趁香喝，先轻晃两下让花茶香和鲜乳合拍。';
      en = 'Freshly brewed milk tea tastes brightest right away—give it a gentle swirl to blend tea and milk.';
    }
  } else if (shop.id === 'orange-isle') {
    zh = '香水柠檬现锤出汁，插管前摇匀三下，青皮果香和茶底更利落。';
    en = 'Hand-smashed perfume lemon is packed with citrus oils—shake three times before piercing for a crisp finish.';
  } else {
    zh = '老街糖水现熬挂壁，吸之前绕杯底搅两圈，糯甜香醇不沉底。';
    en = 'Slow-simmered street-style sweet cup—stir twice around the bottom so the rich base mixes evenly.';
  }

  if (weather === 'rainy' && isHot) {
    zh += '雨天备了加厚隔热杯套，慢走暖手小心烫口。';
    en += ' Double cup sleeve included for the rain—stay warm and mind the heat.';
  } else if (weather === 'hot' && !isHot) {
    zh += '暑气重杯壁易起水珠，取杯顺手拿张纸巾擦手。';
    en += ' Humid heat builds condensation quickly—grab a napkin at the pickup counter.';
  } else if (isNight && drink.caffeineLevel === 'none') {
    zh += '无茶底不扰晚间好眠，慢慢逛长沙夜街刚好。';
    en += ' Caffeine-free base for an easy late Changsha stroll.';
  }
  return { zh, en };
}

export function buildDrinkOrderTicket(rawOrder = {}) {
  const input = rawOrder && typeof rawOrder === 'object' && !Array.isArray(rawOrder) ? rawOrder : {};
  const { shop, drink } = resolveShopAndDrink(input.drinkId, input.brand);
  const counter = orderCounter(input, shop);
  if (!counter) return Object.freeze({ ok: false, code: 'OUT_OF_SHOP_RANGE' });
  const cup = resolveOption(MILK_TEA_SIZES, input.size, 'medium');
  const sugar = resolveOption(MILK_TEA_SWEETNESS, input.sugar ?? input.sweetness, drink.recommendedSweetness);
  const requestedIce = resolveOption(MILK_TEA_ICE, input.ice, drink.recommendedIce);
  const allowedIce = milkTeaIceChoices(drink.id);
  const temperature = allowedIce.includes(requestedIce.id)
    ? requestedIce
    : MILK_TEA_ICE[drink.recommendedIce];
  const extras = sanitizeToppings(input.toppings);

  const rawDistrict = typeof input.storeDistrict === 'string' && input.storeDistrict.trim()
    ? input.storeDistrict.trim()
    : shop.district;
  const isBranch = counter.anchorId !== shop.anchorId;
  const storeDistrict = isBranch ? counter.district : rawDistrict;
  const storeDistrictEn = DISTRICT_EN[storeDistrict] || storeDistrict;
  const normalizedHour = normalizeHour(input.hour, 15);
  const timeBand = hourToTimeBand(normalizedHour);
  const normalizedWeather = normalizeWeather(input.weather) || 'clear';
  const { queueCode, queueSeq } = formatQueueCode(input.queueNumber, shop.id);

  const zhTags = [temperature.name, sugar.name];
  const enTags = [ICE_EN[temperature.id], SWEETNESS_EN[sugar.id]];
  for (const extra of extras) {
    if (extra.id === 'pecan' && SNOWCAP_DRINKS.has(drink.id)) {
      zhTags.push('碧根果奶油顶');
      enTags.push('Pecan Cream Snowcap');
    } else {
      zhTags.push(extra.name);
      enTags.push(TOPPING_EN[extra.id]);
    }
  }
  if (!extras.length && SNOWCAP_DRINKS.has(drink.id)) {
    zhTags.push(drink.id === 'orchid-latte' ? '碧根果奶油顶' : '抹茶奶油顶');
    enTags.push(drink.id === 'orchid-latte' ? 'Pecan Cream Snowcap' : 'Matcha Cream Snowcap');
  }

  const customLabel = zhTags.join('·');
  const customLabelEn = enTags.join(' · ');
  const estimatedWaitSec = estimateWaitSeconds({
    shop, drink, temperature, extras, district: storeDistrict, hour: normalizedHour, weather: normalizedWeather,
  });

  let crowdLevel = 'steady';
  let waitLabel = `现调稍候，约 ${estimatedWaitSec} 秒`;
  let waitLabelEn = `Freshly made, ~${estimatedWaitSec}s`;
  if (estimatedWaitSec <= 25) {
    crowdLevel = 'quiet';
    waitLabel = `现点秒出杯，约 ${estimatedWaitSec} 秒`;
    waitLabelEn = `Quick pour, ~${estimatedWaitSec}s`;
  } else if (estimatedWaitSec > 75) {
    crowdLevel = 'peak';
    waitLabel = `高峰现泡排队中，约 ${estimatedWaitSec} 秒`;
    waitLabelEn = `Peak rush freshly brewed, ~${estimatedWaitSec}s`;
  } else if (estimatedWaitSec > 50) {
    crowdLevel = 'busy';
    waitLabel = `门前微排队，约 ${estimatedWaitSec} 秒`;
    waitLabelEn = `Light queue ahead, ~${estimatedWaitSec}s`;
  }

  const hint = buildStoreHint({
    shop, drink, temperature, weather: normalizedWeather, hour: normalizedHour,
  });
  const priceYuan = drink.price + cup.price + extras.reduce((sum, item) => sum + item.price, 0);
  const brandNameEn = BRAND_EN[shop.id] || shop.name;
  const drinkNameEn = DRINK_EN[drink.id] || drink.name;
  const storeTitle = `${shop.name}（${isBranch ? counter.name : storeDistrict + '店'}）`;
  const storeTitleEn = `${brandNameEn} (${isBranch ? counter.branchId : storeDistrictEn})`;

  const ticketLines = Object.freeze([
    `取茶号 ${queueCode} ｜ ${storeTitle}`,
    `${drink.name}（${cup.name}） ¥${priceYuan}`,
    `定制：${customLabel}`,
    `预计出杯：${waitLabel}`,
    `门店提示：${hint.zh}`,
  ]);
  const ticketLinesEn = Object.freeze([
    `Pickup ${queueCode} | ${storeTitleEn}`,
    `${drinkNameEn} (${SIZE_EN[cup.id]}) ¥${priceYuan}`,
    `Custom: ${customLabelEn}`,
    `Est. Ready: ${waitLabelEn}`,
    `Store Note: ${hint.en}`,
  ]);

  return Object.freeze({
    queueNumber: queueCode,
    shopId: counter.shopId,
    branchId: counter.branchId,
    anchorId: counter.anchorId,
    branchName: counter.name,
    queueSeq,
    brandId: shop.id,
    brandName: shop.name,
    brandNameEn,
    drinkId: drink.id,
    drinkName: drink.name,
    drinkNameEn,
    sizeId: cup.id,
    sizeName: cup.name,
    sizeNameEn: SIZE_EN[cup.id],
    iceId: temperature.id,
    iceName: temperature.name,
    iceNameEn: ICE_EN[temperature.id],
    sugarId: sugar.id,
    sugarName: sugar.name,
    sugarNameEn: SWEETNESS_EN[sugar.id],
    toppings: Object.freeze(extras.map(item => item.id)),
    toppingNames: Object.freeze(extras.map(item => item.name)),
    toppingNamesEn: Object.freeze(extras.map(item => TOPPING_EN[item.id])),
    storeDistrict,
    storeDistrictEn,
    storeTitle,
    storeTitleEn,
    customLabel,
    customLabelEn,
    storeHint: hint.zh,
    storeHintEn: hint.en,
    estimatedWaitSec,
    crowdLevel,
    waitLabel,
    waitLabelEn,
    priceYuan,
    hour: normalizedHour,
    timeBand,
    weather: normalizedWeather,
    ticketLines,
    ticketLinesEn,
  });
}

function unwrapDrinkInput(drink) {
  if (typeof drink === 'string') {
    const { shop, drink: resolved } = resolveShopAndDrink(drink, null);
    return {
      shop,
      drink: resolved,
      ice: MILK_TEA_ICE[resolved.recommendedIce],
      sugar: MILK_TEA_SWEETNESS[resolved.recommendedSweetness],
      extras: [],
      size: MILK_TEA_SIZES.medium,
    };
  }
  if (!drink || typeof drink !== 'object' || Array.isArray(drink)) {
    const { shop, drink: resolved } = resolveShopAndDrink(null, null);
    return {
      shop,
      drink: resolved,
      ice: MILK_TEA_ICE[resolved.recommendedIce],
      sugar: MILK_TEA_SWEETNESS[resolved.recommendedSweetness],
      extras: [],
      size: MILK_TEA_SIZES.medium,
    };
  }

  let candidateDrinkId = drink.drinkId ?? drink.id ?? null;
  if (!candidateDrinkId && typeof drink.cupLabel === 'string') {
    for (const shop of MILK_TEA_BRANDS) {
      const hit = Object.values(shop.drinks).find(item => drink.cupLabel.includes(item.name));
      if (hit) {
        candidateDrinkId = hit.id;
        break;
      }
    }
  }
  const { shop, drink: resolved } = resolveShopAndDrink(candidateDrinkId, drink.brandId ?? drink.shopId ?? drink.brand);
  const inferredIceId = drink.iceId ?? drink.ice ?? drink.temperature
    ?? (drink.effect?.status === 'warm' ? 'hot' : resolved.recommendedIce);
  const requestedIce = resolveOption(MILK_TEA_ICE, inferredIceId, resolved.recommendedIce);
  const allowedIce = milkTeaIceChoices(resolved.id);
  const ice = allowedIce.includes(requestedIce.id) ? requestedIce : MILK_TEA_ICE[resolved.recommendedIce];
  const sugar = resolveOption(MILK_TEA_SWEETNESS, drink.sugarId ?? drink.sugar ?? drink.sweetness, resolved.recommendedSweetness);
  const extras = sanitizeToppings(drink.toppings);
  const size = resolveOption(MILK_TEA_SIZES, drink.sizeId ?? drink.size, 'medium');
  return { shop, drink: resolved, ice, sugar, extras, size };
}

function buildSipAmbient({ isHot, isNoIce, drink, hour, weather }) {
  const isNight = hour >= 19 || hour <= 4;
  const isRainy = weather === 'rainy';
  const isHotWeather = weather === 'hot';
  const isChilly = weather === 'chilly';

  if (isRainy && isHot) {
    return {
      zh: isNight
        ? '雨夜微凉，捧着热饮暖手又暖胃，湿气被一口口茶香散开。'
        : '窗外飘着长沙细雨，热饮握在掌心暖烘烘的，整个人都舒展开来。',
      en: isNight
        ? 'On a cool rainy night, the hot cup warms your hands and stomach sip by sip.'
        : 'With Changsha drizzle outside, the hot cup keeps your palms warm and relaxed.',
      temperatureFeel: 'warm-cozy',
      comfortBonus: 14,
    };
  }
  if ((isHotWeather || (isNight && !isRainy && !isChilly)) && !isHot) {
    return {
      zh: isNight
        ? '夏夜江风还带着余温，冰饮入口透凉解暑，闷热瞬间退散。'
        : '日头正盛时抿一口冰爽茶汤，暑气顺着喉间一路压下去，格外清爽。',
      en: isNight
        ? 'Through the warm summer night breeze, each iced sip cuts the heat with crisp relief.'
        : 'Under the bright Changsha heat, the chilled tea cools your throat with clean refreshment.',
      temperatureFeel: 'cool-refreshing',
      comfortBonus: 14,
    };
  }
  if (isChilly && isHot) {
    return {
      zh: '湘江微风带点凉意，热茶滑进喉咙，从指尖暖到肩头。',
      en: 'Against the chilly river breeze, the warm brew spreads steady heat from hands to shoulders.',
      temperatureFeel: 'warm-cozy',
      comfortBonus: 12,
    };
  }
  if (isRainy && !isHot) {
    return {
      zh: isNoIce
        ? '雨天喝去冰茶饮温和不激喉，茶香在湿润空气里显得格外清透。'
        : '雨夜喝冷饮清冽醒神，凉意配着雨声反倒透出几分爽利。',
      en: isNoIce
        ? 'No-ice tea goes down gently in the rain, letting the aroma stay clear and smooth.'
        : 'A cold sip in the rain feels crisp and awakening alongside the patter of drops.',
      temperatureFeel: isNoIce ? 'mild-smooth' : 'crisp-chill',
      comfortBonus: isNoIce ? 8 : 5,
    };
  }
  if (isNight && drink.caffeineLevel === 'none') {
    return {
      zh: '夜色渐深，无茶底甜水喝着毫无负担，慢悠悠散步正舒服。',
      en: 'Late in the evening, a caffeine-free sweet cup lets you unwind with zero restlessness.',
      temperatureFeel: isHot ? 'warm-cozy' : 'mild-smooth',
      comfortBonus: 10,
    };
  }
  if (isHot) {
    return {
      zh: '温热茶香顺着掌心散开，慢抿一口不急不躁。',
      en: 'Steady warmth rises from the cup, inviting an unhurried sip.',
      temperatureFeel: 'warm-cozy',
      comfortBonus: 6,
    };
  }
  return {
    zh: '清凉茶汤顺喉而下，长沙街头的烟火气都跟着轻快起来。',
    en: 'Cool tea glides down cleanly, lightening your pace along the Changsha streets.',
    temperatureFeel: isNoIce ? 'mild-smooth' : 'cool-refreshing',
    comfortBonus: 6,
  };
}

export function evaluateSipExperience(rawInput = {}) {
  const input = rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput) ? rawInput : {};
  const { shop, drink, ice, extras, size } = unwrapDrinkInput(input.drink);
  const defaultTotal = size.id === 'bucket' ? 8 : size.id === 'large' ? 6 : 5;
  const rawTotal = typeof input.totalSips === 'number' && Number.isFinite(input.totalSips)
    ? Math.trunc(input.totalSips)
    : defaultTotal;
  const totalSips = Math.max(1, Math.min(12, rawTotal > 0 ? rawTotal : defaultTotal));

  const rawSip = typeof input.sipIndex === 'number' && Number.isFinite(input.sipIndex)
    ? Math.trunc(input.sipIndex)
    : 1;
  const sipIndex = Math.max(1, Math.min(totalSips, rawSip <= 1 ? 1 : rawSip));
  const remainingSips = totalSips - sipIndex;
  const progress = Math.round((sipIndex / totalSips) * 1000) / 1000;
  const isFirstSip = sipIndex === 1;
  const isFinalSip = sipIndex === totalSips;
  const stage = totalSips === 1 ? 'final' : isFirstSip ? 'first' : isFinalSip ? 'final' : 'middle';

  const normalizedHour = normalizeHour(input.hour, 15);
  const timeBand = hourToTimeBand(normalizedHour);
  const normalizedWeather = normalizeWeather(input.weather) || 'clear';
  const isHot = ice.id === 'hot';
  const isNoIce = ice.id === 'no-ice';
  const hasSnowcap = SNOWCAP_DRINKS.has(drink.id) || extras.some(item => item.id === 'cheese-foam');
  const hasPecan = drink.hasNuts || extras.some(item => item.id === 'pecan');

  let headline = '';
  let headlineEn = '';
  let tasteNote = '';
  let tasteNoteEn = '';

  if (stage === 'first') {
    headline = hasSnowcap ? '第 1 口 · 挑开奶油顶与茶香初遇' : '第 1 口 · 茶香初入口';
    headlineEn = hasSnowcap ? 'First Sip · Cream Cap & First Tea Aroma' : 'First Sip · First Burst of Aroma';
    if (hasSnowcap && hasPecan) {
      tasteNote = `轻挑绵密奶油顶连着焦香碧根果碎入口，紧接着${drink.teaBase}清亮茶香在舌尖铺开。`;
      tasteNoteEn = `Scooping through the airy cream cap and toasted pecans opens into a bright wave of ${DRINK_EN[drink.id] || drink.name}.`;
    } else if (hasSnowcap) {
      tasteNote = `先抿开厚实绵密的奶盖雪顶，再吸进一口${drink.teaBase}，茶香与乳香层层交叠。`;
      tasteNoteEn = `Sipping through the rich cream cap brings out layered tea fragrance and velvety milkiness.`;
    } else if (shop.id === 'orange-isle') {
      tasteNote = `第一口就被现锤鲜果与青皮香气撞满口腔，${drink.teaBase}收口清冽利落。`;
      tasteNoteEn = `The opening sip hits with bright hand-smashed citrus and fruit juice, followed by a crisp tea finish.`;
    } else if (shop.id === 'pozi-sweets') {
      tasteNote = `刚入口便是老街手熬的温润香甜，${drink.flavorTags[0]}率先裹住舌尖。`;
      tasteNoteEn = `The first taste wraps your palate in rich street-style sweetness and comforting texture.`;
    } else {
      tasteNote = `${drink.flavorTags[0]}先一步漫上鼻尖，${drink.teaBase}顺滑入喉，清爽不腻。`;
      tasteNoteEn = `Fragrant top notes rise first, followed by a clean, smooth pour of ${DRINK_EN[drink.id] || drink.name}.`;
    }
  } else if (stage === 'middle') {
    headline = extras.length ? '中段 · 茶底回甘与小料嚼劲' : '中段 · 茶底回甘渐浓';
    headlineEn = extras.length ? 'Mid-Cup · Tea Finish & Chewy Toppings' : 'Mid-Cup · Deepening Tea Finish';
    if (extras.length) {
      const picked = extras[(sipIndex - 2) % extras.length];
      const tex = TOPPING_TEXTURE[picked.id];
      tasteNote = `喝到中段茶底回甘越发清晰，吸上一口${tex.zh}，越喝越有层次。`;
      tasteNoteEn = `Mid-cup the tea aftertaste deepens while ${tex.en}, making every sip more layered.`;
    } else {
      tasteNote = `喝到中段，${drink.teaBase}的回甘慢慢铺开，${drink.flavorTags.slice(0, 2).join('与')}揉得恰到好处。`;
      tasteNoteEn = `Halfway through, the tea base opens with a lingering sweet finish and well-balanced aroma.`;
    }
  } else {
    headline = '最后一口 · 吸管到底的满足感';
    headlineEn = 'Final Sip · Last Satisfying Pull';
    if (extras.length) {
      const namesZh = extras.map(item => item.name).join('和');
      const namesEn = extras.map(item => TOPPING_EN[item.id]).join(' and ');
      tasteNote = `吸管轻轻探到杯底，把最后一口茶汤连着沉底的${namesZh}一起收干净，唇齿留香满是满足感。`;
      tasteNoteEn = `The straw reaches the bottom, pulling up the final drops along with the last ${namesEn} for a deeply satisfying finish.`;
    } else {
      tasteNote = `吸管探到杯底发出轻响，最后一口${drink.name}把余韵收得干干净净，满心舒坦。`;
      tasteNoteEn = `The straw hits the bottom with a quiet pull, finishing the last of your ${DRINK_EN[drink.id] || drink.name} with lingering aroma.`;
    }
  }

  const ambient = buildSipAmbient({
    isHot, isNoIce, drink, hour: normalizedHour, weather: normalizedWeather,
  });
  const baseSatisfaction = stage === 'first' ? 76 : stage === 'middle' ? 82 : 88;
  const toppingBonus = Math.min(6, extras.length * 2);
  const satisfactionScore = Math.max(0, Math.min(100, baseSatisfaction + ambient.comfortBonus + toppingBonus));
  const brandNameEn = BRAND_EN[shop.id] || shop.name;
  const drinkNameEn = DRINK_EN[drink.id] || drink.name;

  return Object.freeze({
    drinkId: drink.id,
    drinkName: drink.name,
    drinkNameEn,
    brandId: shop.id,
    brandName: shop.name,
    brandNameEn,
    sipIndex,
    totalSips,
    remainingSips,
    remainingLabel: `剩余 ${remainingSips}/${totalSips} 口`,
    progress,
    stage,
    isFirstSip,
    isFinalSip,
    headline,
    headlineEn,
    tasteNote,
    tasteNoteEn,
    ambientNote: ambient.zh,
    ambientNoteEn: ambient.en,
    fullNote: `${tasteNote}${ambient.zh}`,
    fullNoteEn: `${tasteNoteEn} ${ambient.en}`,
    temperatureFeel: ambient.temperatureFeel,
    satisfactionScore,
    hour: normalizedHour,
    timeBand,
    weather: normalizedWeather,
  });
}
