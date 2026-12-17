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

export function isNearMilkTeaShop(playerPos, shopId) {
  return isNearFoodCounter(playerPos, MILK_TEA_BRANDS.find(brand => brand.id === shopId));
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
  if (ctx && ((ctx.shopId != null && ctx.shopId !== shop.id) ||
      (Object.hasOwn(ctx, 'playerPos') && !isNearMilkTeaShop(ctx.playerPos, shop.id)))) {
    return { ok: false, code: 'OUT_OF_SHOP_RANGE' };
  }
  const drink = shop.drinks[drinkId];
  const amount = drink.price + cup.price + extras.reduce((sum, item) => sum + item.price, 0);
  const effect = buildMilkTeaEffect({ shop, drink, cup, sugar, temperature, extras, pricingContext: ctx });
  const label = translate => {
    const t = typeof translate === 'function' ? translate : name => name;
    return menuLabel(`${t(shop.name)}·${t(drink.name)}`,
      [cup.name, sugar.name, temperature.name], extras, t);
  };
  return { ok: true, code: 'OK', amount, priceYuan: amount, shopId: shop.id, cupLabel: label(name => name), label, effect };
}
