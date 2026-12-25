import streetLife from '../data/street-life.json' with { type: 'json' };
import { foodCounter, isNearFoodCounter, menuLabel, menuOptions, menuSelection } from './changsha-milktea.mjs';

const anchorId = 'pozi-tofu';
const { sourceEdge } = streetLife.spots.find(spot => spot.id === anchorId);
export const NIGHT_MARKET_STALL = Object.freeze({
  id: anchorId,
  ...foodCounter(anchorId, '坡子街夜市'),
  radiusMeters: 10,
  sourceEdge: Object.freeze({ ...sourceEdge, nodeIds: Object.freeze([...sourceEdge.nodeIds]) }),
});

// A service may share a menu, never the coordinates or pickup rights.
export function getNightMarketStall(id = anchorId) {
  if (id === anchorId) return NIGHT_MARKET_STALL;
  const spot = streetLife.spots.find(entry => entry.id === id);
  if (!spot || spot.kind !== 'tofu' || spot.interactionKind !== 'food-stinky-tofu') return null;
  return Object.freeze({ id, ...foodCounter(id, spot.label || spot.district) });
}

function selectedId(input, fallback = anchorId) {
  const { stallId, spotId } = input;
  if (stallId !== undefined && spotId !== undefined && stallId !== spotId) return null;
  return stallId !== undefined ? stallId : spotId !== undefined ? spotId : fallback;
}

const noOptions = menuOptions([]);
// Wave 2-C brief prices, in whole yuan at one Changsha coin per yuan.
export const NIGHT_MARKET_MENU = Object.freeze({
  'stinky-tofu': Object.freeze({
    name: '老长沙臭豆腐',
    portions: menuOptions([['small', '小份 6 片', 10], ['large', '大份 10 片', 15]]),
    spices: menuOptions([['mild', '微辣'], ['medium', '中辣'], ['changsha-hot', '长沙重辣']]),
    flavors: noOptions,
    extras: menuOptions([['garlic-broth', '灌汤蒜水'], ['chopped-chili', '老坛剁椒'], ['cilantro', '香菜萝卜干']]),
    moodNote: '咬开脆壳，热蒜汤漫出来。',
  }),
  'sugar-oil-baba': Object.freeze({
    name: '手工现炸糖油粑粑',
    portions: menuOptions([['three', '3 颗', 6], ['six', '6 颗', 10]]),
    spices: noOptions,
    flavors: menuOptions([['brown-sugar', '老红糖原味'], ['osmanthus', '桂花蜜浇头', 2]]),
    extras: noOptions,
    moodNote: '热糖壳拉出细丝，糯米心软。',
  }),
  'spicy-crayfish': Object.freeze({
    name: '坡子街夜宵口味虾',
    portions: menuOptions([['half-jin', '半斤体验份', 48], ['one-jin', '一斤整份', 88], ['two-jin', '双人两斤盆', 168]]),
    spices: noOptions,
    flavors: menuOptions([['shiso-spicy', '紫苏麻辣'], ['garlic', '浓郁蒜蓉'], ['braised', '长沙油焖']]),
    extras: noOptions,
    moodNote: '剥开热虾壳，指尖还沾着卤汁。',
  }),
});

const shellCounts = Object.freeze({ 'half-jin': 8, 'one-jin': 16, 'two-jin': 32 });
export const NIGHT_MARKET_FOOD_KINDS = Object.freeze({
  'stinky-tofu': 'food-stinky-tofu',
  'sugar-oil-baba': 'food-sugar-oil-baba',
  'spicy-crayfish': 'food-spicy-crayfish',
});
export const NIGHT_MARKET_TO_FOOD_PLAY_TOFU_EXTRAS = Object.freeze({
  'garlic-broth': 'garlic-water',
  'chopped-chili': 'chili',
  cilantro: 'cilantro',
});
const fail = code => ({ ok: false, code });
const failRush = (code, error = code) => ({
  ok: false, code, creditedYuan: 0, wholeYuan: 0, creditedCents: 0, pendingCents: 0, error,
});
const isPlainObject = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 128 && id.trim() === id;
const quotes = new WeakSet();

// Peak night hours run 18:00 through 02:00. Rush waves are deterministic:
// a limited window repeats every period and never depends on randomness.
export const NIGHT_MARKET_RUSH = Object.freeze({
  periodSec: 600,
  durationSec: 150,
  rainyDurationSec: 210,
  minComboItems: 2,
  maxComboItems: 3,
  rateMin: 0.02,
  rateMax: 0.03,
});

const maxMenuItemPrice = item => {
  const maxOptionPrice = options => Math.max(0, ...Object.values(options).map(choice => choice.price));
  const extraSum = Object.values(item.extras).reduce((sum, choice) => sum + choice.price, 0);
  return maxOptionPrice(item.portions) + maxOptionPrice(item.spices) + maxOptionPrice(item.flavors) + extraSum;
};
const MAX_RUSH_ORDER_YUAN = Object.values(NIGHT_MARKET_MENU)
  .map(maxMenuItemPrice)
  .sort((a, b) => b - a)
  .slice(0, NIGHT_MARKET_RUSH.maxComboItems)
  .reduce((sum, price) => sum + price, 0);
const MAX_RUSH_REWARD_YUAN = Math.floor(MAX_RUSH_ORDER_YUAN * 100 * NIGHT_MARKET_RUSH.rateMax + 1e-9) / 100;

const INVALID_RUSH_WAVE = Object.freeze({
  ok: false, code: 'INVALID_FOOD_ORDER', eligible: false, active: false,
  waveId: null, source: null, slot: null, elapsedSec: 0, remainingSec: 0,
  durationSec: 0, periodSec: NIGHT_MARKET_RUSH.periodSec,
});

function hashText(text) {
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}

const isRaining = options =>
  isPlainObject(options) && (options.rain === true || options.weather === 'rain' || options.weather === '雨');

export function isNightMarketRushHour(hour) {
  return typeof hour === 'number' && Number.isFinite(hour) && hour >= 0 && hour < 24 && (hour >= 18 || hour < 2);
}

export function getNightMarketRushWave(options = {}) {
  if (!isPlainObject(options)) return INVALID_RUSH_WAVE;
  const { hour = 12, weather = 'clear', rain = false } = options;
  if (typeof hour !== 'number' || !Number.isFinite(hour) || hour < 0 || hour >= 24) {
    return INVALID_RUSH_WAVE;
  }
  const eligible = isNightMarketRushHour(hour);
  const rainyNight = eligible && isRaining({ weather, rain });
  const durationSec = rainyNight ? NIGHT_MARKET_RUSH.rainyDurationSec : NIGHT_MARKET_RUSH.durationSec;
  const periodSec = NIGHT_MARKET_RUSH.periodSec;
  const seconds = hour * 3600;
  const slot = Math.floor(seconds / periodSec);
  const elapsedSec = seconds - slot * periodSec;
  const active = eligible && elapsedSec < durationSec;
  const source = eligible ? (rainyNight ? 'rainy-night' : 'peak-night') : 'daytime';
  const waveId = active
    ? `pozi-rush-${rainyNight ? 'r' : 'n'}-${String(slot).padStart(3, '0')}`
    : null;
  return Object.freeze({
    ok: true, code: 'OK', eligible, active, waveId, source, slot, elapsedSec,
    remainingSec: active ? durationSec - elapsedSec : 0, durationSec, periodSec,
  });
}

// Deterministic small floating reward inside the 1:1 real-price range.
// The rate stays within [rateMin, rateMax] (2%-3%), so rewards for orders of
// the same price level never differ by more than 1.5x.
export function nightMarketRushReward(baseAmount, waveId, key = '') {
  if (typeof baseAmount !== 'number' || !Number.isFinite(baseAmount) || baseAmount <= 0 ||
      typeof waveId !== 'string' || !waveId) {
    return Object.freeze({ rewardYuan: 0, rate: 0 });
  }
  const baseCents = Math.round(baseAmount * 100);
  if (!Number.isFinite(baseCents) || baseCents <= 0) {
    return Object.freeze({ rewardYuan: 0, rate: 0 });
  }
  const safeKey = typeof key === 'string' ? key
    : (typeof key === 'number' || typeof key === 'boolean') ? String(key) : '';
  const minCents = Math.ceil(baseCents * NIGHT_MARKET_RUSH.rateMin - 1e-9);
  const maxCents = Math.floor(baseCents * NIGHT_MARKET_RUSH.rateMax + 1e-9);
  const span = Math.max(0, maxCents - minCents);
  const hash = hashText(`${waveId}|${safeKey}`);
  const cents = minCents + (span ? hash % (span + 1) : 0);
  return Object.freeze({ rewardYuan: cents / 100, rate: cents / baseCents });
}

function resolveMenuItem(itemId, { portionId, spiceId, flavorId, extras = [] }, stall) {
  if (typeof itemId !== 'string' || !Object.hasOwn(NIGHT_MARKET_MENU, itemId)) return null;
  const item = NIGHT_MARKET_MENU[itemId];
  const portion = menuSelection(item.portions, [portionId ?? Object.keys(item.portions)[0]])?.[0];
  const spices = menuSelection(item.spices, [spiceId ?? Object.keys(item.spices)[0]].filter(id => id !== undefined));
  const flavors = menuSelection(item.flavors, [flavorId ?? Object.keys(item.flavors)[0]].filter(id => id !== undefined));
  const toppings = menuSelection(item.extras, extras);
  if (!portion || !spices || !flavors || !toppings) return null;
  const selections = [portion, ...spices, ...flavors, ...toppings];
  return {
    item, portion, spice: spices[0] ?? null, flavor: flavors[0] ?? null, extras: toppings,
    selections, unitPrice: selections.reduce((sum, choice) => sum + choice.price, 0),
    mealLabel: menuLabel(`${stall.name}·${item.name}`, selections.map(choice => choice.name), []),
  };
}

const selectionKey = (itemId, selections) => `${itemId}:${selections.map(choice => choice.id).join(',')}`;

export function isNearNightMarketStall(playerPos, stallId = NIGHT_MARKET_STALL.id) {
  return isNearFoodCounter(playerPos, getNightMarketStall(stallId));
}

export function quoteNightMarketOrder(options = {}) {
  if (!isPlainObject(options)) return fail('INVALID_FOOD_ORDER');
  const {
    itemId, portionId, spiceId, flavorId, extras = [], playerPos, hour = 12, weather = 'clear', rain = false,
  } = options;
  if (typeof itemId !== 'string' || !Object.hasOwn(NIGHT_MARKET_MENU, itemId) ||
      typeof hour !== 'number' || !Number.isFinite(hour) || hour < 0 || hour >= 24) return fail('INVALID_FOOD_ORDER');

  const stall = getNightMarketStall(selectedId(options));
  if (!stall) return fail('UNKNOWN_NIGHT_MARKET_STALL');
  const resolved = resolveMenuItem(itemId, { portionId, spiceId, flavorId, extras }, stall);
  if (!resolved) return fail('INVALID_FOOD_ORDER');
  if (!isNearFoodCounter(playerPos, stall)) return fail('OUT_OF_SHOP_RANGE');

  const { item, portion, spice, flavor, extras: toppings, selections, unitPrice, mealLabel } = resolved;
  const wave = getNightMarketRushWave({ hour, weather, rain });
  const rush = wave.active ? Object.freeze({
    active: true, waveId: wave.waveId, source: wave.source,
    ...nightMarketRushReward(unitPrice, wave.waveId, selectionKey(itemId, selections)),
  }) : null;
  const quote = Object.freeze({
    ok: true, code: 'OK', kind: 'night-market', stallId: stall.id, itemId,
    portion, spice, flavor, extras: Object.freeze(toppings),
    quantity: 1, unitPrice, amount: unitPrice, priceYuan: unitPrice, mealLabel,
    shellCount: itemId === 'spicy-crayfish' ? shellCounts[portion.id] : 0,
    ambiance: hour >= 18 || hour < 2 ? 'peak-night' : 'daytime',
    moodNote: item.moodNote, warmthBoost: 1, durationSec: 20,
    rush, rushRewardYuan: rush?.rewardYuan ?? 0,
  });
  quotes.add(quote);
  return quote;
}

// Multi-item rush combos serve 2-3 distinct menu items at their real 1:1 menu
// prices. During an active rush wave the combo earns a deterministic bonus.
export function quoteNightMarketCombo(options = {}) {
  if (!isPlainObject(options)) return fail('INVALID_FOOD_ORDER');
  const { items, playerPos, hour = 12, weather = 'clear', rain = false } = options;
  if (typeof hour !== 'number' || !Number.isFinite(hour) || hour < 0 || hour >= 24) return fail('INVALID_FOOD_ORDER');
  if (!Array.isArray(items) || items.length < NIGHT_MARKET_RUSH.minComboItems ||
      items.length > NIGHT_MARKET_RUSH.maxComboItems) return fail('INVALID_FOOD_ORDER');
  const seen = new Set();
  const stall = getNightMarketStall(selectedId(options));
  if (!stall) return fail('UNKNOWN_NIGHT_MARKET_STALL');
  const lines = [];
  for (const entry of items) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return fail('INVALID_FOOD_ORDER');
    const { itemId, portionId, spiceId, flavorId, extras } = entry;
    if (typeof itemId !== 'string' || seen.has(itemId)) return fail('INVALID_FOOD_ORDER');
    if (selectedId(entry, stall.id) !== stall.id) return fail('NIGHT_MARKET_STALL_MISMATCH');
    const resolved = resolveMenuItem(itemId, { portionId, spiceId, flavorId, extras }, stall);
    if (!resolved) return fail('INVALID_FOOD_ORDER');
    seen.add(itemId);
    lines.push({ itemId, ...resolved });
  }
  if (!isNearFoodCounter(playerPos, stall)) return fail('OUT_OF_SHOP_RANGE');

  const itemQuotes = Object.freeze(lines.map(line => Object.freeze({
    itemId: line.itemId, portion: line.portion, spice: line.spice, flavor: line.flavor,
    extras: Object.freeze([...line.extras]), unitPrice: line.unitPrice, priceYuan: line.unitPrice,
    mealLabel: line.mealLabel, stallId: stall.id, amount: line.unitPrice,
    shellCount: line.itemId === 'spicy-crayfish' ? shellCounts[line.portion.id] : 0,
  })));
  const baseAmount = lines.reduce((sum, line) => sum + line.unitPrice, 0);
  const shellCount = itemQuotes.reduce((sum, line) => sum + line.shellCount, 0);
  const wave = getNightMarketRushWave({ hour, weather, rain });
  const key = lines.map(line => selectionKey(line.itemId, line.selections)).sort().join('|');
  const rush = wave.active ? Object.freeze({
    active: true, waveId: wave.waveId, source: wave.source,
    ...nightMarketRushReward(baseAmount, wave.waveId, key),
  }) : null;
  const count = lines.length;
  const mealLabel = `${stall.name}·爆单组合（${lines.map(line => line.mealLabel).join(' + ')}）`;
  const quote = Object.freeze({
    ok: true, code: 'OK', kind: 'night-market-combo', stallId: stall.id,
    items: itemQuotes, itemIds: Object.freeze(lines.map(line => line.itemId)),
    quantity: count, unitPrice: baseAmount, baseAmount, amount: baseAmount, priceYuan: baseAmount,
    mealLabel, shellCount, ambiance: hour >= 18 || hour < 2 ? 'peak-night' : 'daytime',
    moodNote: lines.map(line => line.item.moodNote).join(' '),
    warmthBoost: 1, durationSec: 20 + 10 * (count - 1),
    rush, rushRewardYuan: rush?.rewardYuan ?? 0,
  });
  quotes.add(quote);
  return quote;
}

export function createNightMarketPickupTicket(order, operationId) {
  if (!quotes.has(order) || !validId(operationId)) return fail('INVALID_FOOD_ORDER');
  return Object.freeze({ id: `night-market:${operationId}`, operationId, status: 'pending', steam: 0, order });
}

export function buildNightMarketFoodSpec(orderOrTicket, options = {}) {
  if (!isPlainObject(orderOrTicket)) return fail('INVALID_FOOD_ORDER');
  if (orderOrTicket.ok === false) return fail(orderOrTicket.code || 'INVALID_FOOD_ORDER');

  const isTicket = isPlainObject(orderOrTicket.order) && typeof orderOrTicket.operationId === 'string';
  const sourceOrder = isTicket ? orderOrTicket.order : orderOrTicket;
  if (!isPlainObject(sourceOrder)) return fail('INVALID_FOOD_ORDER');
  const stall = getNightMarketStall(selectedId(sourceOrder));
  if (!stall) return fail('UNKNOWN_NIGHT_MARKET_STALL');
  if (selectedId(options ?? {}, stall.id) !== stall.id) return fail('NIGHT_MARKET_STALL_MISMATCH');

  let targetOrder = sourceOrder;
  if (sourceOrder.kind === 'night-market-combo') {
    const idx = Number.isInteger(options?.itemIndex) ? options.itemIndex : 0;
    if (!Array.isArray(sourceOrder.items) || idx < 0 || idx >= sourceOrder.items.length) {
      return fail('INVALID_FOOD_ORDER');
    }
    targetOrder = sourceOrder.items[idx];
  }

  if (!isPlainObject(targetOrder) || selectedId(targetOrder, stall.id) !== stall.id) {
    return fail('INVALID_FOOD_ORDER');
  }
  const itemId = targetOrder.itemId;
  if (typeof itemId !== 'string' || !Object.hasOwn(NIGHT_MARKET_FOOD_KINDS, itemId)) {
    return fail('INVALID_FOOD_ORDER');
  }
  const portionId = targetOrder.portion?.id ?? targetOrder.portionId;
  const spiceId = targetOrder.spice?.id ?? targetOrder.spiceId;
  const flavorId = targetOrder.flavor?.id ?? targetOrder.flavorId;
  const rawExtras = Array.isArray(targetOrder.extras)
    ? targetOrder.extras.map(extra => (typeof extra === 'string' ? extra : extra?.id))
    : [];
  const resolved = resolveMenuItem(itemId, { portionId, spiceId, flavorId, extras: rawExtras }, stall);
  if (!resolved) return fail('INVALID_FOOD_ORDER');

  const expectedAmount = resolved.unitPrice;
  if (targetOrder.amount !== undefined && targetOrder.amount !== expectedAmount) {
    return fail('INVALID_FOOD_ORDER');
  }
  if (targetOrder.priceYuan !== undefined && targetOrder.priceYuan !== expectedAmount) {
    return fail('INVALID_FOOD_ORDER');
  }
  if (targetOrder.unitPrice !== undefined && targetOrder.unitPrice !== expectedAmount) {
    return fail('INVALID_FOOD_ORDER');
  }

  let selections = [];
  if (itemId === 'stinky-tofu') {
    selections = resolved.extras
      .map(extra => NIGHT_MARKET_TO_FOOD_PLAY_TOFU_EXTRAS[extra.id])
      .filter(Boolean);
  } else if (resolved.flavor) {
    selections = [resolved.flavor.id];
  }

  return Object.freeze({
    ok: true,
    code: 'OK',
    kind: 'night-market',
    interactionKind: NIGHT_MARKET_FOOD_KINDS[itemId],
    id: itemId,
    itemId,
    itemName: resolved.item.name,
    stallId: stall.id,
    stallName: stall.name,
    portionId: resolved.portion.id,
    portionName: resolved.portion.name,
    spiceId: resolved.spice?.id ?? null,
    spiceName: resolved.spice?.name ?? null,
    flavorId: resolved.flavor?.id ?? null,
    flavorName: resolved.flavor?.name ?? null,
    extras: Object.freeze(resolved.extras.map(extra => extra.id)),
    extraNames: Object.freeze(resolved.extras.map(extra => extra.name)),
    selections: Object.freeze(selections),
    shellCount: itemId === 'spicy-crayfish' ? shellCounts[resolved.portion.id] : 0,
    mealLabel: resolved.mealLabel,
    amount: expectedAmount,
    priceYuan: expectedAmount,
    ambiance: sourceOrder.ambiance ?? 'daytime',
    moodNote: resolved.item.moodNote,
    warmthBoost: sourceOrder.warmthBoost ?? 1,
    durationSec: sourceOrder.durationSec ?? 20,
    rush: sourceOrder.rush ?? null,
    ...(isTicket ? { ticketId: orderOrTicket.id, operationId: orderOrTicket.operationId } : {}),
  });
}

// Commit result.snapshot with the debit in the same ledger transaction. Keep
// terminal entries in the ledger so retries after reload can replay by ID.
export function recordNightMarketPickup(state, order, operationId) {
  if (!isPlainObject(state) || !validId(operationId)) return fail('INVALID_FOOD_ORDER');
  const id = `night-market:${operationId}`;
  const existing = state.nightMarketTickets?.[id];
  if (existing) {
    if (!isPlainObject(existing.order) || !getNightMarketStall(selectedId(existing.order))) {
      return fail('UNKNOWN_NIGHT_MARKET_STALL');
    }
    if (order !== undefined && (!quotes.has(order) || order.stallId !== selectedId(existing.order))) {
      return fail('NIGHT_MARKET_STALL_MISMATCH');
    }
    return { ok: true, code: 'OK', replayed: true, ticket: existing, snapshot: state };
  }

  const ticket = createNightMarketPickupTicket(order, operationId);
  return ticket.ok === false ? ticket : saveTicket(state, ticket);
}

function saveTicket(state, ticket) {
  return {
    ok: true, code: 'OK', replayed: false, ticket,
    snapshot: { ...state, nightMarketTickets: { ...state.nightMarketTickets, [ticket.id]: ticket } },
  };
}

// A replay carries the saved ticket without granting a second item or effect.
export function advanceNightMarketPickup(state, options = {}) {
  if (!isPlainObject(state) || !isPlainObject(options)) return fail('INVALID_FOOD_ORDER');
  const { operationId, action, playerPos } = options;
  if (!validId(operationId) || !['pickup', 'eat'].includes(action)) return fail('INVALID_FOOD_ORDER');
  const ticket = state.nightMarketTickets?.[`night-market:${operationId}`];
  if (!ticket) return fail('NIGHT_MARKET_TICKET_NOT_FOUND');

  const { status, order } = ticket;
  if (!isPlainObject(order) || ticket.operationId !== operationId || ticket.id !== `night-market:${operationId}`) {
    return fail('INVALID_FOOD_ORDER');
  }
  const stall = getNightMarketStall(selectedId(order));
  if (!stall) return fail('UNKNOWN_NIGHT_MARKET_STALL');
  if (selectedId(options, action === 'pickup' ? anchorId : stall.id) !== stall.id) {
    return fail('NIGHT_MARKET_STALL_MISMATCH');
  }
  if (status === 'eaten' || (status === 'picked_up' && action === 'pickup')) {
    return { ok: true, code: 'OK', replayed: true, ticket, snapshot: state };
  }
  if (status === 'pending' && action === 'pickup') {
    if (!isNearFoodCounter(playerPos, stall)) return fail('OUT_OF_SHOP_RANGE');
    if (state.preparedFood != null || state.nightMarketHeldTicketId != null) return fail('HANDS_FULL');
    return saveTicket({ ...state, nightMarketHeldTicketId: ticket.id }, { ...ticket, status: 'picked_up', steam: 1 });
  }
  if (status !== 'picked_up' || state.nightMarketHeldTicketId !== ticket.id) return fail('NIGHT_MARKET_NOT_HELD');
  let nextState = { ...state, nightMarketHeldTicketId: null };
  // Record the rush reward at most once per ticket. Settling it later is
  // idempotent, so replays or reloads can never credit the same ticket twice.
  const rush = order?.rush;
  let granted = null;
  if (rush && rush.rewardYuan > 0 && !nextState.nightMarketRushRewards?.[ticket.id]) {
    granted = Object.freeze({
      operationId, ticketId: ticket.id, waveId: rush.waveId, amountYuan: rush.rewardYuan, claimed: false,
    });
    nextState = { ...nextState, nightMarketRushRewards: { ...nextState.nightMarketRushRewards, [ticket.id]: granted } };
  }
  const result = saveTicket(nextState, { ...ticket, status: 'eaten', steam: 0 });
  const effect = { moodNote: order.moodNote, warmthBoost: order.warmthBoost, durationSec: order.durationSec };
  if (granted) effect.rushReward = granted;
  return { ...result, effect };
}

export function settleNightMarketRushReward(state, operationId) {
  if (!validId(operationId)) return failRush('INVALID_FOOD_ORDER', 'INVALID_OPERATION_ID');
  if (!isPlainObject(state)) return failRush('NIGHT_MARKET_RUSH_NOT_FOUND', 'INVALID_STATE');
  const id = `night-market:${operationId}`;
  const rewardsMap = state.nightMarketRushRewards;
  const reward = isPlainObject(rewardsMap) && Object.hasOwn(rewardsMap, id) ? rewardsMap[id] : null;
  if (!isPlainObject(reward)) return failRush('NIGHT_MARKET_RUSH_NOT_FOUND', 'RUSH_REWARD_NOT_FOUND');

  // Verify the linked pickup ticket exists, matches this reward record, and has been eaten.
  const ticketsMap = state.nightMarketTickets;
  const ticket = isPlainObject(ticketsMap) && Object.hasOwn(ticketsMap, id) ? ticketsMap[id] : null;
  if (!isPlainObject(ticket) || ticket.id !== id || ticket.operationId !== operationId ||
      ticket.status !== 'eaten' || !isPlainObject(ticket.order)) {
    return failRush('INVALID_RUSH_TICKET', 'TICKET_NOT_EATEN_OR_MISSING');
  }
  if (reward.ticketId !== id || reward.operationId !== operationId ||
      typeof reward.waveId !== 'string' || !reward.waveId) {
    return failRush('INVALID_RUSH_TICKET', 'REWARD_TICKET_MISMATCH');
  }

  // Validate reward amount is a finite positive number within the 1:1 rush cap.
  const orderAmount = ticket.order.amount ?? ticket.order.baseAmount;
  if (typeof orderAmount !== 'number' || !Number.isFinite(orderAmount) ||
      orderAmount <= 0 || orderAmount > MAX_RUSH_ORDER_YUAN) {
    return failRush('INVALID_RUSH_TICKET', 'INVALID_TICKET_ORDER_AMOUNT');
  }
  const amountYuan = reward.amountYuan;
  const orderCapYuan = Math.floor(orderAmount * 100 * NIGHT_MARKET_RUSH.rateMax + 1e-9) / 100;
  const maxAllowedYuan = Math.min(MAX_RUSH_REWARD_YUAN, orderCapYuan);
  if (typeof amountYuan !== 'number' || !Number.isFinite(amountYuan) ||
      amountYuan <= 0 || amountYuan > maxAllowedYuan + 1e-9) {
    return failRush('INVALID_RUSH_REWARD_AMOUNT', 'INVALID_REWARD_AMOUNT');
  }
  const orderRush = ticket.order.rush;
  if (!isPlainObject(orderRush) || orderRush.active !== true ||
      typeof orderRush.waveId !== 'string' || !orderRush.waveId ||
      typeof orderRush.rewardYuan !== 'number' || !Number.isFinite(orderRush.rewardYuan) ||
      orderRush.rewardYuan <= 0) {
    return failRush('INVALID_RUSH_TICKET', 'TICKET_NOT_RUSH_ORDER');
  }
  if (orderRush.waveId !== reward.waveId || amountYuan !== orderRush.rewardYuan) {
    return failRush('INVALID_RUSH_REWARD_AMOUNT', 'REWARD_AMOUNT_MISMATCH');
  }

  const prevCents = state.nightMarketRushCents === undefined ? 0 : state.nightMarketRushCents;
  if (!Number.isSafeInteger(prevCents) || prevCents < 0) {
    return failRush('INVALID_RUSH_CENTS', 'INVALID_RUSH_CENTS');
  }

  if (reward.claimed) {
    return {
      ok: true, code: 'OK', replayed: true,
      creditedYuan: 0, wholeYuan: 0, creditedCents: 0, pendingCents: prevCents,
      reward, snapshot: state,
    };
  }
  const rewardCents = Math.round(amountYuan * 100);
  const nextCents = prevCents + rewardCents;
  if (!Number.isSafeInteger(nextCents)) {
    return failRush('INVALID_RUSH_CENTS', 'RUSH_CENTS_OVERFLOW');
  }
  const wholeYuan = Math.floor(nextCents / 100);
  const pendingCents = nextCents % 100;
  const settled = Object.freeze({ ...reward, claimed: true });
  return {
    ok: true, code: 'OK', replayed: false,
    creditedYuan: amountYuan, wholeYuan, creditedCents: rewardCents, pendingCents,
    reward: settled,
    snapshot: {
      ...state,
      nightMarketRushCents: pendingCents,
      nightMarketRushRewards: { ...state.nightMarketRushRewards, [id]: settled },
    },
  };
}

const NIGHT_MARKET_FRESHNESS_PROFILES = Object.freeze({
  'stinky-tofu': Object.freeze({
    id: 'stinky-tofu',
    name: '老长沙臭豆腐',
    enName: 'Old Changsha Stinky Tofu',
    district: '坡子街夜市',
    enDistrict: 'Pozi Street Night Market',
    referencePriceYuan: 10,
    pipingNote: '刚起锅黑壳酥脆鼓泡，摊主一筷子戳洞灌满蒜蓉剁椒原汤，外焦里嫩一咬爆汁。',
    enPipingNote: 'Fresh from the fryer with a blistered crisp shell—pierced and ladled with hot garlic-chili broth that bursts at the first bite.',
    idealNote: '晾去头阵滚油热气，脆壳依旧咔嚓作响，蒜蓉剁椒原汤正好不烫嘴。',
    enIdealNote: 'Just cooled past scalding—the crust stays loud and crisp while the garlic-chili broth is ready to savor.',
    softeningNote: '泡在原汤里放了会儿，脆壳边缘微微回软，吸满蒜汤赶快趁热吃完还挺香。',
    enSofteningNote: 'After sitting in the broth, the crust softens at the edges—still savory and best finished while warm.',
    cooledNote: '放凉久了表皮失脆、原汤也不再滚热，臭豆腐还是刚起锅端在手里吃最地道。',
    enCooledNote: 'Once cooled, the crust loses its snap and the broth dulls—stinky tofu is always best straight off the wok.',
  }),
  'sugar-oil-baba': Object.freeze({
    id: 'sugar-oil-baba',
    name: '手工现炸糖油粑粑',
    enName: 'Fresh-Fried Sugar-Oil Baba',
    district: '坡子街夜市',
    enDistrict: 'Pozi Street Night Market',
    referencePriceYuan: 6,
    pipingNote: '刚从滚糖锅里捞出，老红糖挂浆亮泽微烫拉丝，咬开糯米心软糯烫口。',
    enPipingNote: 'Lifted straight from the bubbling brown-sugar pan—glossy glaze stretches in warm threads over a pillowy glutinous-rice center.',
    idealNote: '糖壳收成薄薄一层脆衣，里头糯米依然温软拉丝，甜香刚好不腻口。',
    enIdealNote: 'The brown-sugar glaze settles into a delicate crisp coat around a soft, chewy rice core.',
    softeningNote: '放了一会儿红糖浆开始微凝发黏，趁还有余温快吃，口感依然软糯。',
    enSofteningNote: 'The syrup starts to thicken and turn tacky as it rests, though the rice center stays pleasantly chewy.',
    cooledNote: '凉透后糖壳变硬发粘、糯米心也紧实了，糖油粑粑全靠刚出锅那口热拉丝。',
    enCooledNote: 'Once cold, the glaze firms up and the rice tightens—sugar-oil baba lives for that fresh-off-the-pan warmth.',
  }),
  'dongguashan-sausage': Object.freeze({
    id: 'dongguashan-sausage',
    name: '冬瓜山肉肠',
    enName: 'Dongguashan Charcoal Sausage',
    district: '冬瓜山夜市',
    enDistrict: 'Dongguashan Night Market',
    referencePriceYuan: 5,
    pipingNote: '炭火滋滋冒油刚离炉，表面微焦开花，趁热撒上紫苏碎与干辣椒面，焦香弹牙。',
    enPipingNote: 'Sizzling straight off the charcoal grate with split, caramelized skin dusted in crushed perilla and dry chili flakes.',
    idealNote: '表皮炭香收紧、肉汁锁在肠衣里，紫苏与辣椒面的香气正往鼻尖冒。',
    enIdealNote: 'The smoky skin snaps cleanly around juicy pork, perfumed with perilla and toasted chili.',
    softeningNote: '稍微放凉后油香收了些，肠衣没那么脆弹，趁热几口吃完最合适。',
    enSofteningNote: 'Cooling down softens the snap of the casing, so it is best finished while the charcoal warmth lingers.',
    cooledNote: '放凉后油脂凝住、炭火焦香淡了不少，冬瓜山肉肠得在炭炉旁趁热咬才够味。',
    enCooledNote: 'Once cold, the rendered fat sets and the charcoal aroma fades—best eaten piping hot beside the grill.',
  }),
  'spicy-crayfish': Object.freeze({
    id: 'spicy-crayfish',
    name: '坡子街夜宵口味虾',
    enName: 'Pozi Street Spicy Crayfish',
    district: '坡子街夜市',
    enDistrict: 'Pozi Street Night Market',
    referencePriceYuan: 48,
    pipingNote: '紫苏热油大火现焖出锅，虾壳红亮挂满卤汁，剥壳烫手越嗦越香。',
    enPipingNote: 'Wok-braised to order with perilla and chili oil—glossy red shells dripping with hot spiced sauce.',
    idealNote: '卤汁稍微收浓挂住虾肉，剥起来正好不烫指尖，麻香辣味最入骨。',
    enIdealNote: 'The spiced glaze clings tightly to the tail meat and is comfortable to peel by hand.',
    softeningNote: '放久了卤油微温，剥开沾一下盆底红汤依然香辣过瘾。',
    enSofteningNote: 'As the pot cools to warm, dipping each peeled tail back into the spiced broth keeps the flavor bright.',
    cooledNote: '放凉后红油浮面凝起，少了刚端上桌那股热辣烟火劲。',
    enCooledNote: 'Once cooled, the chili oil settles and loses that lively midnight-table heat.',
  }),
});

function resolveNightMarketSession(hour) {
  const normalized = hour === 24 ? 0 : hour;
  if (normalized >= 18 && normalized < 20) {
    return Object.freeze({
      phase: 'opening',
      label: '晚市刚开摊',
      enLabel: 'Evening Stall Opening',
      note: '傍晚刚开摊，头锅清油与头炉炭火刚烧旺，摊前还没排长队，正好看着摊主现炸现烤出头一锅。',
      enNote: 'Stalls have just fired up fresh oil and glowing charcoal—short lines and the crispest first batch of the night.',
      scoreAdjust: 1,
    });
  }
  if (normalized >= 20 && normalized < 23.5) {
    return Object.freeze({
      phase: 'peak',
      label: '黄金烟火高峰',
      enLabel: 'Peak Night-Market Rush',
      note: '坡子街与冬瓜山正值黄金烟火高峰，油锅炭炉翻滚不停，流水现炸现烤一出锅就被接走，锅气最足。',
      enNote: 'Peak night-market hustle from 20:00 to 23:30—woks and charcoal grills turn over nonstop with maximum wok-hei.',
      scoreAdjust: 2,
    });
  }
  if (normalized >= 23.5 || normalized < 2) {
    return Object.freeze({
      phase: 'closing',
      label: '深夜收摊前',
      enLabel: 'Late-Night Last Batch',
      note: '深夜收摊前最后一两锅，街声慢下来、火候却收得老道，摊主顺手常多淋一勺蒜蓉原汤或紫苏。',
      enNote: 'The final late-night batches before closing—quieter lanes, seasoned heat, and an extra generous splash of broth or perilla.',
      scoreAdjust: 0,
    });
  }
  return Object.freeze({
    phase: 'daytime',
    label: '白天现点现做',
    enLabel: 'Daytime Made-to-Order',
    note: '白天还没到夜市鼎沸时辰，但档口照样按单现炸现烤，不提前炸好放凉。',
    enNote: 'Before the night-market bustle begins, stalls still fry and grill fresh to order.',
    scoreAdjust: -1,
  });
}

export function evaluateNightMarketFreshness(options = {}) {
  if (!isPlainObject(options)) return fail('INVALID_FOOD_ORDER');
  const { itemId, hour = 21, weather = 'clear', waitSec = 0 } = options;

  if (typeof itemId !== 'string' || !Object.hasOwn(NIGHT_MARKET_FRESHNESS_PROFILES, itemId)) {
    return fail('INVALID_FOOD_ORDER');
  }
  if (typeof hour !== 'number' || !Number.isFinite(hour) || hour < 0 || hour > 24) {
    return fail('INVALID_FOOD_ORDER');
  }
  if (typeof waitSec !== 'number' || !Number.isFinite(waitSec) || waitSec < 0) {
    return fail('INVALID_FOOD_ORDER');
  }

  const profile = NIGHT_MARKET_FRESHNESS_PROFILES[itemId];
  const session = resolveNightMarketSession(hour);
  const rainy = isRaining({ weather }) || weather === 'storm' || weather === 'rainy';
  const effectiveWait = rainy ? waitSec * 1.25 : waitSec;

  let freshnessTier;
  let baseScore;
  let textureNote;
  let enTextureNote;
  if (effectiveWait <= 30) {
    freshnessTier = 'piping-hot';
    baseScore = Math.round(98 - (effectiveWait / 30) * 3);
    textureNote = profile.pipingNote;
    enTextureNote = profile.enPipingNote;
  } else if (effectiveWait <= 120) {
    freshnessTier = 'ideal-eat';
    baseScore = Math.round(94 - ((effectiveWait - 30) / 90) * 14);
    textureNote = profile.idealNote;
    enTextureNote = profile.enIdealNote;
  } else if (effectiveWait <= 300) {
    freshnessTier = 'warm-softening';
    baseScore = Math.round(79 - ((effectiveWait - 120) / 180) * 24);
    textureNote = profile.softeningNote;
    enTextureNote = profile.enSofteningNote;
  } else {
    freshnessTier = 'cooled';
    baseScore = Math.max(30, Math.round(54 - Math.min(24, ((effectiveWait - 300) / 300) * 24)));
    textureNote = profile.cooledNote;
    enTextureNote = profile.enCooledNote;
  }

  const freshnessScore = Math.max(0, Math.min(100, baseScore + session.scoreAdjust));
  const rainTip = rainy
    ? '雨点落下来了，摊主撑起雨棚遮住油锅和炭火，接过热食先在棚下趁热吃，别让雨水打软了脆劲。'
    : null;
  const enRainTip = rainy
    ? 'Rain is tapping on the tarp—the vendor props up the canopy over the sizzling wok and grill. Step under the shelter and eat it hot before rain softens the crust.'
    : null;

  const heatCraftNote = `${session.label}·${profile.district}现做：${textureNote}${rainTip ? ` ${rainTip}` : ''}`;
  const enHeatCraftNote = `${session.enLabel} · ${profile.enDistrict}: ${enTextureNote}${enRainTip ? ` ${enRainTip}` : ''}`;

  return Object.freeze({
    ok: true,
    code: 'OK',
    itemId: profile.id,
    itemName: profile.name,
    enItemName: profile.enName,
    district: profile.district,
    enDistrict: profile.enDistrict,
    referencePriceYuan: profile.referencePriceYuan,
    sessionPhase: session.phase,
    sessionLabel: session.label,
    enSessionLabel: session.enLabel,
    sessionNote: session.note,
    enSessionNote: session.enNote,
    freshnessTier,
    freshnessScore,
    heatCraftNote,
    enHeatCraftNote,
    textureNote,
    enTextureNote,
    isRainy: rainy,
    canopyShelter: rainy,
    rainTip,
    enRainTip,
    waitSec,
  });
}
