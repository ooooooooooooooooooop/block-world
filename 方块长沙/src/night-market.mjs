import streetLife from '../data/street-life.json' with { type: 'json' };
import { foodCounter, isNearFoodCounter, menuLabel, menuOptions, menuSelection } from './changsha-milktea.mjs';

const anchorId = 'pozi-tofu';
const { sourceEdge } = streetLife.spots.find(spot => spot.id === anchorId);
export const NIGHT_MARKET_STALL = Object.freeze({
  id: anchorId,
  ...foodCounter(anchorId, '坡子街夜市'),
  sourceEdge: Object.freeze({ ...sourceEdge, nodeIds: Object.freeze([...sourceEdge.nodeIds]) }),
});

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
const fail = code => ({ ok: false, code });
const failRush = (code, error = code) => ({ ok: false, code, creditedYuan: 0, error });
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

function resolveMenuItem(itemId, { portionId, spiceId, flavorId, extras = [] } = {}) {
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
    mealLabel: menuLabel(`${NIGHT_MARKET_STALL.name}·${item.name}`, selections.map(choice => choice.name), []),
  };
}

const selectionKey = (itemId, selections) => `${itemId}:${selections.map(choice => choice.id).join(',')}`;

export function isNearNightMarketStall(playerPos, stallId = NIGHT_MARKET_STALL.id) {
  return stallId === NIGHT_MARKET_STALL.id && isNearFoodCounter(playerPos, NIGHT_MARKET_STALL);
}

export function quoteNightMarketOrder(options = {}) {
  if (!isPlainObject(options)) return fail('INVALID_FOOD_ORDER');
  const {
    itemId, portionId, spiceId, flavorId, extras = [], playerPos, hour = 12, weather = 'clear', rain = false,
  } = options;
  if (typeof itemId !== 'string' || !Object.hasOwn(NIGHT_MARKET_MENU, itemId) ||
      typeof hour !== 'number' || !Number.isFinite(hour) || hour < 0 || hour >= 24) return fail('INVALID_FOOD_ORDER');

  const resolved = resolveMenuItem(itemId, { portionId, spiceId, flavorId, extras });
  if (!resolved) return fail('INVALID_FOOD_ORDER');
  if (!isNearNightMarketStall(playerPos)) return fail('OUT_OF_SHOP_RANGE');

  const { item, portion, spice, flavor, extras: toppings, selections, unitPrice, mealLabel } = resolved;
  const wave = getNightMarketRushWave({ hour, weather, rain });
  const rush = wave.active ? Object.freeze({
    active: true, waveId: wave.waveId, source: wave.source,
    ...nightMarketRushReward(unitPrice, wave.waveId, selectionKey(itemId, selections)),
  }) : null;
  const quote = Object.freeze({
    ok: true, code: 'OK', kind: 'night-market', stallId: NIGHT_MARKET_STALL.id, itemId,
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
  const lines = [];
  for (const entry of items) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return fail('INVALID_FOOD_ORDER');
    const { itemId, portionId, spiceId, flavorId, extras } = entry;
    if (typeof itemId !== 'string' || seen.has(itemId)) return fail('INVALID_FOOD_ORDER');
    const resolved = resolveMenuItem(itemId, { portionId, spiceId, flavorId, extras });
    if (!resolved) return fail('INVALID_FOOD_ORDER');
    seen.add(itemId);
    lines.push({ itemId, ...resolved });
  }
  if (!isNearNightMarketStall(playerPos)) return fail('OUT_OF_SHOP_RANGE');

  const itemQuotes = Object.freeze(lines.map(line => Object.freeze({
    itemId: line.itemId, portion: line.portion, spice: line.spice, flavor: line.flavor,
    extras: Object.freeze([...line.extras]), unitPrice: line.unitPrice, priceYuan: line.unitPrice,
    mealLabel: line.mealLabel,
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
  const mealLabel = `${NIGHT_MARKET_STALL.name}·爆单组合（${lines.map(line => line.mealLabel).join(' + ')}）`;
  const quote = Object.freeze({
    ok: true, code: 'OK', kind: 'night-market-combo', stallId: NIGHT_MARKET_STALL.id,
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
  return Object.freeze({ id: `night-market:${operationId}`, operationId, status: 'pending', order });
}

// Commit result.snapshot with the debit in the same ledger transaction. Keep
// terminal entries in the ledger so retries after reload can replay by ID.
export function recordNightMarketPickup(state, order, operationId) {
  if (!isPlainObject(state) || !validId(operationId)) return fail('INVALID_FOOD_ORDER');
  const id = `night-market:${operationId}`;
  const existing = state.nightMarketTickets?.[id];
  if (existing) return { ok: true, code: 'OK', replayed: true, ticket: existing, snapshot: state };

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
  if (status === 'eaten' || (status === 'picked_up' && action === 'pickup')) {
    return { ok: true, code: 'OK', replayed: true, ticket, snapshot: state };
  }
  if (status === 'pending' && action === 'pickup') {
    if (!isNearNightMarketStall(playerPos, order.stallId)) return fail('OUT_OF_SHOP_RANGE');
    if (state.preparedFood != null || state.nightMarketHeldTicketId != null) return fail('HANDS_FULL');
    return saveTicket({ ...state, nightMarketHeldTicketId: ticket.id }, { ...ticket, status: 'picked_up' });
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
  const result = saveTicket(nextState, { ...ticket, status: 'eaten' });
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

  if (reward.claimed) {
    return { ok: true, code: 'OK', replayed: true, creditedYuan: 0, reward, snapshot: state };
  }
  const settled = Object.freeze({ ...reward, claimed: true });
  return {
    ok: true, code: 'OK', replayed: false, creditedYuan: amountYuan, reward: settled,
    snapshot: { ...state, nightMarketRushRewards: { ...state.nightMarketRushRewards, [id]: settled } },
  };
}
