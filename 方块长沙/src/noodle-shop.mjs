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

export const NOODLE_STYLE_PROFILES = Object.freeze({
  flat: Object.freeze({
    id: 'flat',
    texture: '软滑挂汤',
    mouthfeel: '宽扁米皮柔韧滑溜，最能挂住筒子骨汤油香与剁椒汁水。',
    brothPairing: '适合连汤带粉慢慢嗦，每一根都裹满鲜香。',
    slurpPace: 'gentle',
  }),
  round: Object.freeze({
    id: 'round',
    texture: '爽弹劲道',
    mouthfeel: '圆润粉条弹牙利落、咬断爽脆，干捞或重码都不易糊汤。',
    brothPairing: '嗦起来干脆带劲，配虎皮青椒与现炒盖码格外过瘾。',
    slurpPace: 'brisk',
  }),
});

export const NOODLE_HEAT_PROFILES = Object.freeze({
  none: Object.freeze({
    id: 'none',
    heatLevel: 0,
    sweatLevel: 0,
    warmthLevel: 1,
    sensation: '原汤清鲜不呛喉，温和暖胃最显骨汤本味。',
    moodNote: '原汤鲜润暖胃，一碗下肚吃饱了。',
  }),
  mild: Object.freeze({
    id: 'mild',
    heatLevel: 1,
    sweatLevel: 1,
    warmthLevel: 2,
    sensation: '浅浅辣意刚好吊出骨汤鲜香，胃里微微发热。',
    moodNote: '微辣暖胃开胃，一碗下肚吃饱了。',
  }),
  medium: Object.freeze({
    id: 'medium',
    heatLevel: 2,
    sweatLevel: 2,
    warmthLevel: 3,
    sensation: '红油辣香直往鼻尖钻，鼻尖沁出细汗越嗦越带劲。',
    moodNote: '鼻尖微汗、胃里暖透，中辣吃饱了。',
  }),
  'changsha-hot': Object.freeze({
    id: 'changsha-hot',
    heatLevel: 3,
    sweatLevel: 3,
    warmthLevel: 4,
    sensation: '剁椒与红油双倍直冲天灵盖，额头冒汗却停不下筷子。',
    moodNote: '额头冒汗，浑身暖透，地道长沙重辣吃饱了。',
  }),
});

export const NOODLE_STATION_FEEDBACK = Object.freeze({
  order: Object.freeze({
    station: 'order',
    stationLabel: '喊堂接单',
    cue: 'shout-order',
  }),
  boil: Object.freeze({
    station: 'boil',
    stationLabel: '沸水烫粉',
    cue: 'boil-scoop',
  }),
  top: Object.freeze({
    station: 'top',
    stationLabel: '浇汤盖码',
    cue: 'ladle-topping',
  }),
  serve: Object.freeze({
    station: 'serve',
    stationLabel: '端碗出餐',
    cue: 'serve-bowl',
  }),
});

const fail = code => ({ ok: false, code });
const validActorId = id => typeof id === 'string' && /^[\w-]{1,40}$/.test(id);
export const noodleEventIdOK = id => typeof id === 'string' && /^[\w-]{1,80}:\d{1,12}$/.test(id);

export function isNearNoodleShop(position, shopId) {
  return isNearFoodCounter(position, NOODLE_SHOPS.find(shop => shop.id === shopId));
}

export function quoteNoodleBowl(order = {}) {
  if (!order || typeof order !== 'object' || Array.isArray(order)) {
    return fail('INVALID_FOOD_ORDER');
  }
  const {
    shopId = NOODLE_SHOPS[0].id, noodle = 'flat', main = 'shredded-pork', heat = 'mild',
    sides = [], extras = [], pricingContext,
  } = order;
  const [style, topping, spice] = [
    menuSelection(NOODLE_STYLES, [noodle])?.[0], menuSelection(NOODLE_MAINS, [main])?.[0],
    menuSelection(NOODLE_HEAT, [heat])?.[0],
  ];
  const free = menuSelection(NOODLE_SIDES, sides);
  const paid = menuSelection(NOODLE_EXTRAS, extras);
  if (!style || !topping || !spice || !free || !paid || !NOODLE_SHOPS.some(shop => shop.id === shopId)) {
    return fail('INVALID_FOOD_ORDER');
  }
  const ctx = pricingContext && typeof pricingContext === 'object' ? pricingContext : null;
  if (ctx && Object.hasOwn(ctx, 'playerPos') && !isNearNoodleShop(ctx.playerPos, shopId)) {
    return fail('OUT_OF_SHOP_RANGE');
  }
  const amount = topping.price + paid.reduce((sum, item) => sum + item.price, 0);
  const satiety = main === 'double-combo' ? 100 : 75;
  const staminaRecovery = paid.some(item => ['fried-egg', 'braised-egg'].includes(item.id)) ? 35 : 25;
  const textureProfile = NOODLE_STYLE_PROFILES[noodle];
  const heatProfile = NOODLE_HEAT_PROFILES[heat];
  const isDryMix = paid.some(item => item.id === 'dry-mix');
  const sideNotes = [];
  if (free.some(item => item.id === 'sour-beans')) sideNotes.push('酸豆角脆爽解腻');
  if (free.some(item => item.id === 'chopped-chili')) sideNotes.push('剁椒咸鲜提辣');
  if (free.some(item => item.id === 'scallion')) sideNotes.push('葱花香菜点亮香气');
  const servingNote = isDryMix
    ? '干捞拌匀后每根粉都裹紧酱汁，越拌越香。'
    : textureProfile.brothPairing;
  const sensoryNote = [
    `${style.name}${textureProfile.texture}：${textureProfile.mouthfeel}`,
    servingNote,
    heatProfile.sensation,
    sideNotes.length ? `佐料配齐（${sideNotes.join('、')}），层次更足。` : '',
  ].filter(Boolean).join('');
  const effect = {
    satiety,
    staminaRecovery,
    walkSpeedBoost: staminaRecovery / 500,
    durationSec: satiety,
    moodNote: heatProfile.moodNote,
    sweatLevel: heatProfile.sweatLevel,
    warmthLevel: heatProfile.warmthLevel,
    isDryMix,
    textureProfile,
    heatProfile,
    sensoryNote,
  };
  const label = translate => {
    const t = typeof translate === 'function' ? translate : name => name;
    return menuLabel(t(topping.name), [style.name, spice.name, ...free.map(item => item.name)], paid, t);
  };
  return { ok: true, code: 'OK', shopId, amount, priceYuan: amount, bowlLabel: label(name => name), label, effect };
}

export function readNoodleReceipt(receipt) {
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt) || Object.keys(receipt).length !== 8) return null;
  const { eventId, id, cityId, shopId, actorId, amount, kind, provenance } = receipt;
  if (!noodleEventIdOK(eventId) || !validActorId(actorId) || id !== `${eventId}:${actorId}` ||
      cityId !== 'changsha' || !NOODLE_SHOPS.some(shop => shop.id === shopId) || kind !== 'noodle-shift' ||
      !['solo', 'coop'].includes(provenance) || !Number.isInteger(amount) ||
      amount < (provenance === 'solo' ? NOODLE_STATIONS.length : 1) ||
      amount > NOODLE_STATIONS.length) return null;
  return { eventId, id, cityId, shopId, actorId, amount, kind, provenance };
}

export function createNoodleShopShift(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    return fail('INVALID_NOODLE_SHIFT');
  }
  const { mode, shopId = NOODLE_SHOPS[0].id, participants = [] } = options;
  if (!['solo', 'lan-coop'].includes(mode) || !Array.isArray(participants) ||
      participants.length < 1 || participants.length > (mode === 'solo' ? 1 : 4) ||
      !participants.every(validActorId) || new Set(participants).size !== participants.length ||
      !NOODLE_SHOPS.some(shop => shop.id === shopId)) return fail('INVALID_NOODLE_SHIFT');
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

  function buildStationFeedback(order, station, actorId) {
    const meta = NOODLE_STATION_FEEDBACK[station];
    const { noodle, main, heat, sides, extras } = order.selection;
    const styleName = NOODLE_STYLES[noodle].name;
    const mainName = NOODLE_MAINS[main].name;
    const heatName = NOODLE_HEAT[heat].name;
    const sideText = sides.length ? sides.map(id => NOODLE_SIDES[id].name).join('、') : '清汤原配';
    const extraText = extras.length ? `，另加${extras.map(id => NOODLE_EXTRAS[id].name).join('、')}` : '';
    let prompt;
    if (station === 'order') {
      prompt = `喊堂下单：${mainName}（${styleName}·${heatName}），记清码子与忌口，后厨马上起锅。`;
    } else if (station === 'boil') {
      prompt = noodle === 'flat'
        ? `沸水滚烫${styleName}十秒，宽扁米皮刚透软滑，竹漏勺轻抖沥汤入碗。`
        : `猛火滚烫${styleName}至爽弹劲道，竹漏勺利落甩干水分装碗。`;
    } else if (station === 'top') {
      prompt = `浇满滚烫筒子骨高汤，铺上${mainName}盖码，调入${heatName}与${sideText}${extraText}。`;
    } else {
      prompt = `热气腾腾端出${order.quote.bowlLabel}，顺口嘱咐一句：趁热嗦，小心烫嘴！`;
    }
    return Object.freeze({
      station,
      stationLabel: meta.stationLabel,
      cue: meta.cue,
      actorId,
      stepIndex: NOODLE_STATIONS.indexOf(station) + 1,
      totalSteps: NOODLE_STATIONS.length,
      prompt,
    });
  }

  function advanceStep(orderId, station, actorId) {
    if (!actors.has(actorId)) return fail('NOODLE_ACTOR_REQUIRED');
    const order = orders.get(orderId);
    if (!order || NOODLE_STATIONS[order.steps.length] !== station) return fail('NOODLE_WRONG_STEP');
    const lock = lockStation(station, actorId);
    if (!lock.ok) return lock;
    order.steps.push(actorId);
    releaseStation(station, actorId);
    const feedback = buildStationFeedback(order, station, actorId);
    if (station !== 'serve') return { ok: true, code: 'OK', order: view(order), feedback };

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
    return { ok: true, code: 'OK', order: view(order), feedback, event: { eventId, receipts } };
  }

  return Object.freeze({ spawnOrder, lockStation, releaseStation, addParticipant, removeParticipant, advanceStep });
}
