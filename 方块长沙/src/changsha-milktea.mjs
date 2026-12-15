import streetLife from '../data/street-life.json' with { type: 'json' };

export function menuOptions(entries) {
  return Object.freeze(Object.fromEntries(entries.map(([id, name, price = 0]) =>
    [id, Object.freeze({ id, name, price })])));
}

export function foodCounter(anchorId, name) {
  const { x, z, district, estimated } = streetLife.spots.find(spot => spot.id === anchorId);
  return Object.freeze({ anchorId, x, z, district, estimated, name, radiusMeters: 5 });
}

export function isNearFoodCounter(position, counter) {
  return Boolean(counter && Number.isFinite(position?.x) && Number.isFinite(position?.z) &&
    Math.hypot(position.x - counter.x, position.z - counter.z) <= counter.radiusMeters);
}

export function menuSelection(catalog, ids, limit = Infinity) {
  if (!Array.isArray(ids) || ids.length > limit || new Set(ids).size !== ids.length) return null;
  return ids.every(id => typeof id === 'string' && Object.hasOwn(catalog, id))
    ? ids.map(id => catalog[id]) : null;
}

function brand(id, name, category, anchorId, drinks) {
  return Object.freeze({ id, category, ...foodCounter(anchorId, name), drinks: menuOptions(drinks) });
}

export const MILK_TEA_BRANDS = Object.freeze([
  brand('youlan', '幽兰茶局', '鲜奶茶', 'wuyi-tea', [
    ['orchid-latte', '兰香拿铁', 17], ['oolong-milk', '声声乌龙鲜乳', 16],
    ['osmanthus-jelly', '桂花冻鲜茶', 18], ['matcha-snowcap', '抹茶奶油雪顶', 19],
  ]),
  brand('orange-isle', '橘洲暴打柠', '手打柠檬与果茶', 'xiangjiang-promenade-tea', [
    ['dancong-lemon', '手打鸭屎香柠茶', 14], ['bayberry-cold-brew', '湘江杨梅冰萃', 18],
    ['salted-wampee', '黄皮老盐柠', 15], ['mulberry-slush', '桑葚鲜果冰沙', 17],
  ]),
  brand('pozi-sweets', '坡子街糖水铺', '老长沙甜水与芝士', 'pozi-tofu', [
    ['brown-sugar-mochi', '黑糖麻薯鲜奶', 16], ['taro-milk', '芋泥波波厚乳', 17],
    ['mung-bean-milk', '冰镇绿豆沙牛乳', 12], ['berry-cheese', '芝士莓莓奶盖', 20],
  ]),
]);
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
  return Object.hasOwn(iceChoices, drinkId) ? iceChoices[drinkId] : Object.keys(MILK_TEA_ICE);
}

export function menuLabel(title, choices, extras, translate = name => name) {
  const selections = choices.map(translate);
  if (extras.length) selections.push(extras.map(option => '+' + translate(option.name)).join(''));
  return `${title}（${selections.join(' / ')}）`;
}

export function quoteMilkTeaOrder({
  drinkId, size = 'medium', sweetness = 'full', ice = 'normal', toppings = [], pricingContext,
} = {}) {
  const shop = MILK_TEA_BRANDS.find(brand => Object.hasOwn(brand.drinks, drinkId));
  const cup = menuSelection(MILK_TEA_SIZES, [size])?.[0];
  const sugar = menuSelection(MILK_TEA_SWEETNESS, [sweetness])?.[0];
  const temperature = menuSelection(MILK_TEA_ICE, [ice])?.[0];
  const extras = menuSelection(MILK_TEA_TOPPINGS, toppings, 3);
  if (!shop || !cup || !sugar || !temperature || !extras || !milkTeaIceChoices(drinkId).includes(ice)) {
    return { ok: false, code: 'INVALID_FOOD_ORDER' };
  }
  if (pricingContext && ((pricingContext.shopId != null && pricingContext.shopId !== shop.id) ||
      (Object.hasOwn(pricingContext, 'playerPos') && !isNearMilkTeaShop(pricingContext.playerPos, shop.id)))) {
    return { ok: false, code: 'OUT_OF_SHOP_RANGE' };
  }
  const drink = shop.drinks[drinkId];
  const amount = drink.price + cup.price + extras.reduce((sum, item) => sum + item.price, 0);
  const effect = {
    status: ice === 'hot' ? 'warm' : 'cool',
    walkSpeedBoost: ice === 'hot' ? 0.06 : shop.id === 'orange-isle' ? 0.12 : 0.08,
    durationSec: 30 + cup.price * 3 + extras.length * 2,
    moodNote: ice === 'hot' ? '热茶暖手，走路轻快些。' : ice === 'no-ice' ? '茶香回甘，走路轻快些。' : '冰爽解渴，走路轻快些。',
  };
  const label = translate => menuLabel(`${translate(shop.name)}·${translate(drink.name)}`,
    [cup.name, sugar.name, temperature.name], extras, translate);
  return { ok: true, code: 'OK', amount, priceYuan: amount, shopId: shop.id, cupLabel: label(name => name), label, effect };
}
