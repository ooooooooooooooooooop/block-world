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

// 长沙粉店灵魂免费自助小菜台（1:1 现实长沙物价：全部 0 元免费随加）
export const CHANGSHA_NOODLE_CONDIMENTS = Object.freeze({
  'chopped-chili': Object.freeze({
    id: 'chopped-chili',
    name: '剁辣椒',
    enName: 'Chopped Chili',
    price: 0,
    priceYuan: 0,
    free: true,
    spiceDelta: 2,
    aromaTag: '咸鲜直辣',
    enAromaTag: 'savory chili heat',
    flavorNote: '老坛发酵剁辣椒，一勺入汤红油浮面，咸鲜辣意直冲鼻尖。',
    enFlavorNote: 'Fermented Changsha chopped chili blooms across the broth with sharp, savory heat.',
  }),
  'sour-beans': Object.freeze({
    id: 'sour-beans',
    name: '酸豆角',
    enName: 'Pickled Long Beans',
    price: 0,
    priceYuan: 0,
    free: true,
    spiceDelta: 0.5,
    aromaTag: '脆爽解腻',
    enAromaTag: 'tangy crunch',
    flavorNote: '坛子腌透的酸豆角切成细丁，咬起来咔嚓脆爽，最解骨汤油香。',
    enFlavorNote: 'Finely diced pickled long beans add crisp tang that cuts right through rich bone broth.',
  }),
  'pickled-radish': Object.freeze({
    id: 'pickled-radish',
    name: '腌萝卜干',
    enName: 'Pickled Radish',
    price: 0,
    priceYuan: 0,
    free: true,
    spiceDelta: 0.5,
    aromaTag: '甜辣脆口',
    enAromaTag: 'sweet-spicy crunch',
    flavorNote: '老长沙风味腌萝卜干脆生带嚼劲，嗦一口粉配一粒格外开胃。',
    enFlavorNote: 'Crunchy marinated radish bits bring a bright sweet-spicy snap between slurps.',
  }),
  shiso: Object.freeze({
    id: 'shiso',
    name: '紫苏',
    enName: 'Fresh Perilla',
    price: 0,
    priceYuan: 0,
    free: true,
    spiceDelta: 0,
    aromaTag: '清冽草香',
    enAromaTag: 'bright herbal aroma',
    flavorNote: '新鲜紫苏叶往滚汤里一摁，清冽草本香气瞬间把肉码和骨汤吊鲜。',
    enFlavorNote: 'Fresh perilla leaves pressed into hot broth release a crisp herbal lift over savory toppings.',
  }),
  scallion: Object.freeze({
    id: 'scallion',
    name: '葱花',
    enName: 'Fresh Scallions',
    price: 0,
    priceYuan: 0,
    free: true,
    spiceDelta: 0,
    aromaTag: '翠绿葱香',
    enAromaTag: 'fresh green aroma',
    flavorNote: '现切翠绿香葱洒满汤面，滚汤一激立起扑鼻葱香。',
    enFlavorNote: 'Freshly snipped scallions wake up the moment steaming broth hits the bowl.',
  }),
  'pork-crackling': Object.freeze({
    id: 'pork-crackling',
    name: '油渣',
    enName: 'Crispy Pork Cracklings',
    price: 0,
    priceYuan: 0,
    free: true,
    spiceDelta: 0,
    aromaTag: '焦香酥脆',
    enAromaTag: 'crispy lard richness',
    flavorNote: '现熬猪油渣半浸在热汤里，一半酥脆一半吸汁，老口子最认这一口。',
    enFlavorNote: 'Golden pork cracklings stay half-crisp and half-broth-soaked—a local regular favorite.',
  }),
  'garlic-paste': Object.freeze({
    id: 'garlic-paste',
    name: '蒜泥',
    enName: 'Minced Garlic',
    price: 0,
    priceYuan: 0,
    free: true,
    spiceDelta: 0.5,
    aromaTag: '辛香厚重',
    enAromaTag: 'pungent garlic depth',
    flavorNote: '现捣蒜泥拌进热汤，辛香醇厚裹住每根米皮，越嗦越暖胃。',
    enFlavorNote: 'Freshly crushed garlic melts into the broth, adding deep warmth to every mouthful.',
  }),
});

const PLAYER_NOODLE_BASES = Object.freeze({
  'plain-broth': Object.freeze({
    id: 'plain-broth',
    name: '老长沙原汤粉',
    enName: 'Classic Bone-Broth Rice Noodles',
    priceYuan: 10,
    baseSpice: 0,
  }),
  'shredded-pork': Object.freeze({
    id: 'shredded-pork',
    name: '老长沙肉丝粉',
    enName: 'Old Changsha Shredded Pork Noodles',
    priceYuan: NOODLE_MAINS['shredded-pork'].price,
    baseSpice: 0,
  }),
  'chili-pork': Object.freeze({
    id: 'chili-pork',
    name: '辣椒炒肉粉',
    enName: 'Stir-Fried Chili Pork Noodles',
    priceYuan: NOODLE_MAINS['chili-pork'].price,
    baseSpice: 1.5,
  }),
  'sour-gizzard': Object.freeze({
    id: 'sour-gizzard',
    name: '酸辣鸡杂粉',
    enName: 'Sour & Spicy Chicken Gizzard Noodles',
    priceYuan: NOODLE_MAINS['sour-gizzard'].price,
    baseSpice: 1.5,
  }),
  'spicy-beef': Object.freeze({
    id: 'spicy-beef',
    name: '麻辣牛肉粉',
    enName: 'Spicy Braised Beef Noodles',
    priceYuan: NOODLE_MAINS['spicy-beef'].price,
    baseSpice: 2,
  }),
  'double-combo': Object.freeze({
    id: 'double-combo',
    name: '双拼招牌粉',
    enName: 'Double-Topping House Special Noodles',
    priceYuan: NOODLE_MAINS['double-combo'].price,
    baseSpice: 1,
  }),
});

const PLAYER_NOODLE_SHAPES = Object.freeze({
  flat: Object.freeze({
    id: 'flat',
    name: '扁粉',
    enName: 'Flat Rice Noodles',
    note: '宽扁米皮软滑挂汤，每一筷子都裹着筒子骨油香。',
    enNote: 'Silky flat rice ribbons cling closely to rich pork-bone broth.',
  }),
  round: Object.freeze({
    id: 'round',
    name: '圆粉',
    enName: 'Round Rice Noodles',
    note: '爽弹圆粉利落带劲，配现炒盖码和重口小菜格外过瘾。',
    enNote: 'Springy round rice noodles hold a lively snap against bold toppings.',
  }),
});

const PLAYER_NOODLE_TOPPING_META = Object.freeze({
  'fried-egg': Object.freeze({
    id: 'fried-egg',
    name: NOODLE_EXTRAS['fried-egg'].name,
    enName: 'Runny Fried Egg',
    priceYuan: NOODLE_EXTRAS['fried-egg'].price,
    spiceDelta: 0,
  }),
  'braised-egg': Object.freeze({
    id: 'braised-egg',
    name: NOODLE_EXTRAS['braised-egg'].name,
    enName: 'Spiced Braised Egg',
    priceYuan: NOODLE_EXTRAS['braised-egg'].price,
    spiceDelta: 0,
  }),
  'tiger-pepper': Object.freeze({
    id: 'tiger-pepper',
    name: NOODLE_EXTRAS['tiger-pepper'].name,
    enName: 'Blistered Tiger Pepper',
    priceYuan: NOODLE_EXTRAS['tiger-pepper'].price,
    spiceDelta: 1,
  }),
  'dry-mix': Object.freeze({
    id: 'dry-mix',
    name: NOODLE_EXTRAS['dry-mix'].name,
    enName: 'Dry-Tossed Style',
    priceYuan: NOODLE_EXTRAS['dry-mix'].price,
    spiceDelta: 0,
  }),
});

const BROTH_TEMP_META = Object.freeze({
  piping: Object.freeze({
    id: 'piping',
    note: '滚烫头汤刚出锅，白汽扑面，得先吹两口再慢慢嗦。',
    enNote: 'Piping-hot broth steams straight off the pot—give it a quick blow before your first slurp.',
  }),
  hot: Object.freeze({
    id: 'hot',
    note: '热汤温度正好，拌开码子和小菜，一碗热乎乎下肚最舒坦。',
    enNote: 'Hot and ready to stir—the toppings and condiments bloom right into the broth.',
  }),
  warm: Object.freeze({
    id: 'warm',
    note: '温热顺口不烫嘴，赶时间大口嗦也自在。',
    enNote: 'Comfortably warm and easy to slurp straight away without burning your tongue.',
  }),
});

function resolveNoodleTimeSlot(hour) {
  const normalized = hour === 24 ? 0 : hour;
  if (normalized >= 5 && normalized < 10) {
    return Object.freeze({
      slot: 'morning',
      atmosphereNote: '清晨刚开锅的骨汤飘满半条巷子，邻里和赶早班的街坊并排坐着，端碗先去免费小菜台夹两筷子酸豆角剁椒，嗦完这一碗长沙的一天才算真正醒过来。',
      enAtmosphereNote: 'Early-morning bone broth steams down the lane as neighbors and commuters crowd the free condiment bar—once you finish this bowl, Changsha truly wakes up.',
    });
  }
  if (normalized >= 10 && normalized < 14) {
    return Object.freeze({
      slot: 'midday',
      atmosphereNote: '午市灶火正旺，铁勺敲着大汤桶铛铛响，一碗现烫盖码粉配齐自助小菜，几分钟就能吃得扎实又舒坦。',
      enAtmosphereNote: 'Midday flames roar behind the counter with ladles clinking against the stockpot—a quick, hearty bowl stacked from the free condiment tray.',
    });
  }
  if (normalized >= 14 && normalized < 18) {
    return Object.freeze({
      slot: 'afternoon',
      atmosphereNote: '过了饭点店里清静下来，老板不慌不忙多烫两秒米皮，慢悠悠挑点紫苏葱花，一个人也能嗦得不紧不慢。',
      enAtmosphereNote: 'After the lunch rush, the shop settles into a quiet hum—unhurried noodles, a pinch of fresh perilla, and a peaceful bowl at your own pace.',
    });
  }
  if (normalized >= 18 && normalized < 22) {
    return Object.freeze({
      slot: 'evening',
      atmosphereNote: '傍晚街灯刚亮，巷口粉摊的热气混着晚风漫开，走累了来碗热汤粉垫垫胃，浑身立马松快下来。',
      enAtmosphereNote: 'As evening lamps flicker on, broth steam drifts into the street breeze—a warm bowl here loosens up the whole day.',
    });
  }
  return Object.freeze({
    slot: 'late-night',
    atmosphereNote: '深夜巷口的粉店还亮着暖黄灯管，刚加完班推门进来，老板顺口问一句“还是扁粉多加酸豆角？”，热汤一碗下肚，整晚的疲惫都化成踏实暖意。',
    enAtmosphereNote: 'Under warm fluorescent tubes past midnight, the shop stays open for late-shift regulars—one steaming bowl melts the whole night’s fatigue away.',
  });
}

function describeBowlSpice(spiceLevel) {
  if (spiceLevel <= 0) {
    return { zh: '原汤免辣', en: 'Mild Original Broth' };
  }
  if (spiceLevel <= 1.5) {
    return { zh: '微辣提鲜', en: 'Gentle Warm Spice' };
  }
  if (spiceLevel <= 3) {
    return { zh: '地道中辣', en: 'Classic Changsha Medium Heat' };
  }
  return { zh: '长沙重辣过瘾', en: 'Fiery Changsha Heat' };
}

export function composePlayerNoodleBowl(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    return fail('INVALID_FOOD_ORDER');
  }
  const {
    baseId = 'shredded-pork',
    noodleShape = 'flat',
    toppings = [],
    condiments = [],
    brothTemp = 'hot',
    hour = 8,
  } = options;

  if (typeof baseId !== 'string' || !Object.hasOwn(PLAYER_NOODLE_BASES, baseId)) {
    return fail('INVALID_FOOD_ORDER');
  }
  if (typeof noodleShape !== 'string' || !Object.hasOwn(PLAYER_NOODLE_SHAPES, noodleShape)) {
    return fail('INVALID_FOOD_ORDER');
  }
  if (typeof brothTemp !== 'string' || !Object.hasOwn(BROTH_TEMP_META, brothTemp)) {
    return fail('INVALID_FOOD_ORDER');
  }
  if (!Array.isArray(toppings) || !Array.isArray(condiments)) {
    return fail('INVALID_FOOD_ORDER');
  }
  if (typeof hour !== 'number' || !Number.isFinite(hour) || hour < 0 || hour > 24) {
    return fail('INVALID_FOOD_ORDER');
  }

  const uniqueToppings = [...new Set(toppings)];
  const resolvedToppings = [];
  for (const id of uniqueToppings) {
    if (typeof id !== 'string' || !Object.hasOwn(PLAYER_NOODLE_TOPPING_META, id)) {
      return fail('INVALID_FOOD_ORDER');
    }
    resolvedToppings.push(PLAYER_NOODLE_TOPPING_META[id]);
  }

  const uniqueCondiments = [...new Set(condiments)];
  const resolvedCondiments = [];
  for (const id of uniqueCondiments) {
    if (typeof id !== 'string' || !Object.hasOwn(CHANGSHA_NOODLE_CONDIMENTS, id)) {
      return fail('INVALID_FOOD_ORDER');
    }
    resolvedCondiments.push(CHANGSHA_NOODLE_CONDIMENTS[id]);
  }

  const base = PLAYER_NOODLE_BASES[baseId];
  const shape = PLAYER_NOODLE_SHAPES[noodleShape];
  const temp = BROTH_TEMP_META[brothTemp];
  const timeMood = resolveNoodleTimeSlot(hour);

  const basePriceYuan = base.priceYuan;
  const toppingsPriceYuan = resolvedToppings.reduce((sum, item) => sum + item.priceYuan, 0);
  const condimentsPriceYuan = 0;
  const totalPriceYuan = basePriceYuan + toppingsPriceYuan;

  const rawSpice = base.baseSpice
    + resolvedToppings.reduce((sum, item) => sum + item.spiceDelta, 0)
    + resolvedCondiments.reduce((sum, item) => sum + item.spiceDelta, 0);
  const spiceLevel = Math.min(5, Math.round(rawSpice * 2) / 2);
  const spiceDesc = describeBowlSpice(spiceLevel);

  const aromaTags = resolvedCondiments.map(item => item.aromaTag);
  const enAromaTags = resolvedCondiments.map(item => item.enAromaTag);

  const condimentNamesZh = resolvedCondiments.map(item => item.name).join('、');
  const condimentNamesEn = resolvedCondiments.map(item => item.enName).join(', ');
  const toppingNamesZh = resolvedToppings.map(item => item.name).join('、');
  const toppingNamesEn = resolvedToppings.map(item => item.enName).join(', ');

  const flavorSummary = [
    `${shape.name}${base.name}：${shape.note}`,
    toppingNamesZh ? `另加码子（${toppingNamesZh}）更添分量。` : '',
    resolvedCondiments.length
      ? `免费小菜台自加${condimentNamesZh}（0元），带出${aromaTags.join('、')}的层次，整体呈${spiceDesc.zh}。`
      : `原汤本味不抢鲜，整体呈${spiceDesc.zh}。`,
    temp.note,
  ].filter(Boolean).join('');

  const enFlavorSummary = [
    `${shape.enName} with ${base.enName}: ${shape.enNote}`,
    toppingNamesEn ? `Added toppings (${toppingNamesEn}) round out the bowl.` : '',
    resolvedCondiments.length
      ? `Free condiment bar picks (${condimentNamesEn}, 0 CNY) layer in ${enAromaTags.join(', ')} for ${spiceDesc.en}.`
      : `Pure bone-broth finish with ${spiceDesc.en}.`,
    temp.enNote,
  ].filter(Boolean).join(' ');

  const bowlTitle = `${base.name}（${shape.name}${toppingNamesZh ? ` · 加${toppingNamesZh}` : ''}${condimentNamesZh ? ` · 自助${condimentNamesZh}` : ''}）`;
  const enBowlTitle = `${base.enName} (${shape.enName}${toppingNamesEn ? ` + ${toppingNamesEn}` : ''}${condimentNamesEn ? ` · Free Bar: ${condimentNamesEn}` : ''})`;

  return Object.freeze({
    ok: true,
    code: 'OK',
    baseId: base.id,
    baseName: base.name,
    enBaseName: base.enName,
    noodleShape: shape.id,
    noodleShapeName: shape.name,
    enNoodleShapeName: shape.enName,
    brothTemp: temp.id,
    brothNote: temp.note,
    enBrothNote: temp.enNote,
    toppings: Object.freeze(resolvedToppings),
    condiments: Object.freeze(resolvedCondiments),
    basePriceYuan,
    toppingsPriceYuan,
    condimentsPriceYuan,
    priceYuan: totalPriceYuan,
    totalPriceYuan,
    spiceLevel,
    spiceLabel: spiceDesc.zh,
    enSpiceLabel: spiceDesc.en,
    aromaTags: Object.freeze(aromaTags),
    enAromaTags: Object.freeze(enAromaTags),
    flavorSummary,
    enFlavorSummary,
    timeSlot: timeMood.slot,
    atmosphereNote: timeMood.atmosphereNote,
    enAtmosphereNote: timeMood.enAtmosphereNote,
    bowlTitle,
    enBowlTitle,
  });
}
