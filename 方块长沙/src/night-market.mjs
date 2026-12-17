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
const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 128 && id.trim() === id;
const quotes = new WeakSet();

export function isNearNightMarketStall(playerPos, stallId = NIGHT_MARKET_STALL.id) {
  return stallId === NIGHT_MARKET_STALL.id && isNearFoodCounter(playerPos, NIGHT_MARKET_STALL);
}

export function quoteNightMarketOrder({ itemId, portionId, spiceId, flavorId, extras = [], playerPos, hour = 12 } = {}) {
  if (typeof itemId !== 'string' || !Object.hasOwn(NIGHT_MARKET_MENU, itemId) ||
      !Number.isFinite(hour) || hour < 0 || hour >= 24) return fail('INVALID_FOOD_ORDER');

  const item = NIGHT_MARKET_MENU[itemId];
  const portion = menuSelection(item.portions, [portionId ?? Object.keys(item.portions)[0]])?.[0];
  const spices = menuSelection(item.spices, [spiceId ?? Object.keys(item.spices)[0]].filter(id => id !== undefined));
  const flavors = menuSelection(item.flavors, [flavorId ?? Object.keys(item.flavors)[0]].filter(id => id !== undefined));
  const toppings = menuSelection(item.extras, extras);
  if (!portion || !spices || !flavors || !toppings) return fail('INVALID_FOOD_ORDER');
  if (!isNearNightMarketStall(playerPos)) return fail('OUT_OF_SHOP_RANGE');

  const selections = [portion, ...spices, ...flavors, ...toppings];
  const unitPrice = selections.reduce((sum, choice) => sum + choice.price, 0);
  const mealLabel = menuLabel(`${NIGHT_MARKET_STALL.name}·${item.name}`, selections.map(choice => choice.name), []);
  const quote = Object.freeze({
    ok: true, code: 'OK', kind: 'night-market', stallId: NIGHT_MARKET_STALL.id, itemId,
    portion, spice: spices[0] ?? null, flavor: flavors[0] ?? null, extras: Object.freeze(toppings),
    quantity: 1, unitPrice, amount: unitPrice, priceYuan: unitPrice, mealLabel,
    shellCount: itemId === 'spicy-crayfish' ? shellCounts[portion.id] : 0,
    ambiance: hour >= 18 || hour < 2 ? 'peak-night' : 'daytime',
    moodNote: item.moodNote, warmthBoost: 1, durationSec: 20,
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
  if (!validId(operationId)) return fail('INVALID_FOOD_ORDER');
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
export function advanceNightMarketPickup(state, { operationId, action, playerPos } = {}) {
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
  const result = saveTicket({ ...state, nightMarketHeldTicketId: null }, { ...ticket, status: 'eaten' });
  return { ...result, effect: { moodNote: order.moodNote, warmthBoost: order.warmthBoost, durationSec: order.durationSec } };
}
