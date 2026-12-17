import { foodCounter, isNearFoodCounter, menuLabel, menuOptions, menuSelection } from './changsha-milktea.mjs';

export const NOODLE_SHOPS = Object.freeze([
  Object.freeze({ id: 'pozi-noodles', ...foodCounter('pozi-tofu', '坡子街米粉铺') }),
  Object.freeze({ id: 'taiping-noodles', ...foodCounter('taiping-noodles', '太平街米粉铺') }),
]);
export const NOODLE_STYLES = menuOptions([['flat', '长沙扁粉'], ['round', '圆粉']]);
export const NOODLE_MAINS = menuOptions([
  ['shredded-pork', '老长沙肉丝粉', 12], ['chili-pork', '辣椒炒肉粉', 16],
  ['spicy-beef', '麻辣牛肉粉', 20], ['sour-gizzard', '酸辣鸡杂粉', 18],
  ['double-combo', '双拼招牌粉', 24],
]);
export const NOODLE_HEAT = menuOptions([
  ['none', '免辣'], ['mild', '微辣'], ['medium', '中辣'], ['changsha-hot', '长沙重辣'],
]);
export const NOODLE_SIDES = menuOptions([
  ['sour-beans', '酸豆角'], ['chopped-chili', '剁椒'], ['scallion', '葱花香菜'],
]);
export const NOODLE_EXTRAS = menuOptions([
  ['fried-egg', '糖心煎蛋', 3], ['braised-egg', '五香卤蛋', 2],
  ['tiger-pepper', '虎皮青椒', 4], ['dry-mix', '干捞拌粉', 1],
]);
export const NOODLE_STATIONS = Object.freeze(['order', 'boil', 'top', 'serve']);
const fail = code => ({ ok: false, code });
const validActorId = id => typeof id === 'string' && /^[\w-]{1,40}$/.test(id);
export const noodleEventIdOK = id => typeof id === 'string' && /^[\w-]{1,80}:\d{1,12}$/.test(id);

export function isNearNoodleShop(position, shopId) {
  return isNearFoodCounter(position, NOODLE_SHOPS.find(shop => shop.id === shopId));
}

export function quoteNoodleBowl({
  shopId = NOODLE_SHOPS[0].id, noodle = 'flat', main = 'shredded-pork', heat = 'mild',
  sides = [], extras = [], pricingContext,
} = {}) {
  const [style, topping, spice] = [
    menuSelection(NOODLE_STYLES, [noodle])?.[0], menuSelection(NOODLE_MAINS, [main])?.[0],
    menuSelection(NOODLE_HEAT, [heat])?.[0],
  ];
  const free = menuSelection(NOODLE_SIDES, sides);
  const paid = menuSelection(NOODLE_EXTRAS, extras);
  if (!style || !topping || !spice || !free || !paid || !NOODLE_SHOPS.some(shop => shop.id === shopId)) {
    return fail('INVALID_FOOD_ORDER');
  }
  if (pricingContext && Object.hasOwn(pricingContext, 'playerPos') && !isNearNoodleShop(pricingContext.playerPos, shopId)) {
    return fail('OUT_OF_SHOP_RANGE');
  }
  const amount = topping.price + paid.reduce((sum, item) => sum + item.price, 0);
  const satiety = main === 'double-combo' ? 100 : 75;
  const staminaRecovery = paid.some(item => ['fried-egg', 'braised-egg'].includes(item.id)) ? 35 : 25;
  const effect = { satiety, staminaRecovery, walkSpeedBoost: staminaRecovery / 500,
    durationSec: satiety, moodNote: heat === 'changsha-hot' ? '额头冒汗，吃饱了。' : '一碗下肚，吃饱了。' };
  const label = translate => menuLabel(translate(topping.name), [style.name, spice.name, ...free.map(item => item.name)], paid, translate);
  return { ok: true, code: 'OK', shopId, amount, priceYuan: amount, bowlLabel: label(name => name), label, effect };
}

export function readNoodleReceipt(receipt) {
  if (!receipt || typeof receipt !== 'object' || Object.keys(receipt).length !== 8) return null;
  const { eventId, id, cityId, shopId, actorId, amount, kind, provenance } = receipt;
  if (!noodleEventIdOK(eventId) || !validActorId(actorId) || id !== `${eventId}:${actorId}` ||
      cityId !== 'changsha' || !NOODLE_SHOPS.some(shop => shop.id === shopId) || kind !== 'noodle-shift' ||
      !['solo', 'coop'].includes(provenance) || !Number.isInteger(amount) ||
      amount < (provenance === 'solo' ? NOODLE_STATIONS.length : 1) ||
      amount > NOODLE_STATIONS.length) return null;
  return { eventId, id, cityId, shopId, actorId, amount, kind, provenance };
}

export function createNoodleShopShift({ mode, shopId = NOODLE_SHOPS[0].id, participants = [] } = {}) {
  if (!['solo', 'lan-coop'].includes(mode) || !Array.isArray(participants) ||
      participants.length < 1 || participants.length > (mode === 'solo' ? 1 : 4) ||
      !participants.every(validActorId) || new Set(participants).size !== participants.length ||
      !NOODLE_SHOPS.some(shop => shop.id === shopId)) throw new TypeError('Invalid noodle shop shift');
  const actors = new Set(participants);
  const orders = new Map();
  const locks = new Map();
  const shiftId = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  let sequence = 0;

  function view(order) {
    return { id: order.id, bowl: order.quote.bowlLabel, order: structuredClone(order.selection),
      nextStation: NOODLE_STATIONS[order.steps.length] ?? null };
  }

  function spawnOrder(seed = sequence) {
    if (!Number.isSafeInteger(seed) || seed < 0) return fail('INVALID_FOOD_ORDER');
    if (orders.size >= 4) return fail('NOODLE_QUEUE_FULL');
    const selection = {
      main: Object.keys(NOODLE_MAINS)[seed % 5],
      noodle: Object.keys(NOODLE_STYLES)[Math.floor(seed / 5) % 2],
      heat: Object.keys(NOODLE_HEAT)[Math.floor(seed / 2) % 4],
      sides: seed % 3 === 0 ? ['sour-beans'] : seed % 3 === 1 ? ['chopped-chili'] : [],
      extras: seed % 4 === 0 ? ['braised-egg'] : seed % 4 === 1 ? ['fried-egg'] : [],
    };
    const order = { id: `${shiftId}:${++sequence}`, selection, quote: quoteNoodleBowl({ ...selection, shopId }), steps: [] };
    orders.set(order.id, order);
    return { ok: true, code: 'OK', order: view(order) };
  }

  function lockStation(station, actorId) {
    if (!actors.has(actorId)) return fail('NOODLE_ACTOR_REQUIRED');
    if (!NOODLE_STATIONS.includes(station)) return fail('NOODLE_WRONG_STEP');
    if (locks.has(station) && locks.get(station) !== actorId) return fail('NOODLE_STATION_TAKEN');
    locks.set(station, actorId);
    return { ok: true, code: 'OK' };
  }

  function releaseStation(station, actorId) {
    return locks.get(station) === actorId && locks.delete(station);
  }

  function removeParticipant(actorId) {
    if (!actors.delete(actorId)) return false;
    for (const station of NOODLE_STATIONS) releaseStation(station, actorId);
    return true;
  }

  function addParticipant(actorId) {
    if (mode !== 'lan-coop' || !validActorId(actorId) || actors.size >= 4 || actors.has(actorId)) return false;
    actors.add(actorId);
    return true;
  }

  function advanceStep(orderId, station, actorId) {
    if (!actors.has(actorId)) return fail('NOODLE_ACTOR_REQUIRED');
    const order = orders.get(orderId);
    if (!order || NOODLE_STATIONS[order.steps.length] !== station) return fail('NOODLE_WRONG_STEP');
    const lock = lockStation(station, actorId);
    if (!lock.ok) return lock;
    order.steps.push(actorId);
    releaseStation(station, actorId);
    if (station !== 'serve') return { ok: true, code: 'OK', order: view(order) };

    orders.delete(orderId);
    const contributors = [...new Set(order.steps)];
    const coopTip = mode === 'lan-coop' ? contributors.length - 1 : 0;
    const amount = NOODLE_STATIONS.length + coopTip;
    // One coin per completed station. Distribute tip coins by contribution;
    // equal contributions use the order each actor first helped on the bowl.
    const shares = contributors.map(id => {
      const steps = order.steps.filter(actor => actor === id).length;
      const tip = coopTip * steps / NOODLE_STATIONS.length;
      return { actorId: id, steps, amount: steps + Math.floor(tip), remainder: tip % 1 };
    }).sort((a, b) => b.remainder - a.remainder || b.steps - a.steps);
    const remaining = amount - shares.reduce((sum, share) => sum + share.amount, 0);
    const eventId = order.id;
    const provenance = mode === 'solo' ? 'solo' : 'coop';
    const receipts = shares.map(({ actorId, amount }, index) => Object.freeze({
      eventId, id: `${eventId}:${actorId}`, cityId: 'changsha', shopId, actorId,
      amount: amount + Number(index < remaining), kind: 'noodle-shift', provenance,
    }));
    return { ok: true, code: 'OK', order: view(order), event: { eventId, receipts } };
  }

  return Object.freeze({ spawnOrder, lockStation, releaseStation, addParticipant, removeParticipant, advanceStep });
}
