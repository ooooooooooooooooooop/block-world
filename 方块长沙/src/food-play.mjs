export const FOOD_PLAY_RADIUS = 4.5;

const RECIPES = {
  'food-stinky-tofu': {
    cooking: 'frying', dressing: 'seasoning', seconds: 3, sound: 'tofu-sizzle',
    choices: [
      {id: 'garlic-water', labelZh: '蒜水', labelEn: 'Garlic water'},
      {id: 'chili', labelZh: '辣椒', labelEn: 'Chili'},
      {id: 'cilantro', labelZh: '香菜', labelEn: 'Cilantro'},
    ],
    item: {id: 'stinky-tofu', labelZh: '臭豆腐', labelEn: 'Stinky tofu', heldVisual: 'tofu-cup', biteCount: 3},
    served: {zh: '外焦里嫩，趁热恰，小心烫嘴咯！', en: 'Crisp outside, soft inside. Dig in, but mind the heat!'},
    delivered: {zh: '热乎乎递过去哒，趁热恰！', en: 'Handed over fresh and steaming!'},
    stowed: {zh: '先收好，逛完再说。', en: 'Stowed away for now.'},
    bites: [
      {zh: '咔嚓一口，脆得要得！', en: 'That crunch hits the spot!'},
      {zh: '闻到臭，恰起香咧！', en: 'Pungent on the nose, delicious on the tongue!'},
      {zh: '最后一块，莫跟我抢咯！', en: 'Last piece. Hands off, this one is mine!'},
    ],
  },
  'food-noodles': {
    cooking: 'boiling', dressing: 'topping', seconds: 2, sound: 'noodles-simmer',
    choices: [
      {id: 'chili-pork', labelZh: '辣椒炒肉', labelEn: 'Pork stir-fried with chili'},
      {id: 'shredded-pork', labelZh: '肉丝', labelEn: 'Shredded pork'},
      {id: 'pickled-long-beans', labelZh: '酸豆角', labelEn: 'Pickled long beans'},
    ],
    item: {id: 'rice-noodles', labelZh: '长沙米粉', labelEn: 'Changsha rice noodles', heldVisual: 'noodle-bowl', biteCount: 3},
    served: {zh: '粉烫好哒，端稳咯，汤还冒热气！', en: 'Noodles are up. Hold that bowl steady, the broth is steaming!'},
    delivered: {zh: '这碗粉端给你，趁热嗦！', en: 'Here is your bowl of noodles, enjoy while hot!'},
    stowed: {zh: '先把碗收起来。', en: 'Bowl stowed away.'},
    bites: [
      {zh: '嗦一口，舒坦咯！', en: 'One slurp and life feels good!'},
      {zh: '慢慢嗦，冇人催你。', en: 'Take your time. Nobody is rushing you.'},
      {zh: '嗦完哒，再逛一圈！', en: 'Bowl done. Time for another stroll!'},
    ],
  },
};

export const FOOD_RECIPES = Object.freeze(Object.fromEntries(
  Object.entries(RECIPES).map(([kind, entry]) => [kind, Object.freeze({
    cooking: entry.cooking,
    dressing: entry.dressing,
    seconds: entry.seconds,
    choices: Object.freeze(entry.choices.map(choice => Object.freeze({...choice}))),
    item: Object.freeze({...entry.item}),
  })]),
));

export const NOODLE_STYLES = Object.freeze([
  Object.freeze({id: 'flat', labelZh: '扁粉', labelEn: 'Flat rice noodles'}),
  Object.freeze({id: 'round', labelZh: '圆粉', labelEn: 'Round rice noodles'}),
]);

const IDLE_EFFECTS = Object.freeze({steam: 0, bubbleRate: 0, lightbox: 'ambient', counter: 'clear'});

function stallEffects(recipe, phase, progress) {
  if (phase === recipe.cooking) {
    return Object.freeze({
      steam: .4 + .6 * progress,
      bubbleRate: 3 + (phase === 'frying' ? 9 : 5) * progress,
      lightbox: 'warm',
      counter: phase,
    });
  }
  if (phase === 'served') return IDLE_EFFECTS;
  return Object.freeze({steam: .35, bubbleRate: 0, lightbox: 'warm', counter: phase});
}

function validPosition(position) {
  return Number.isFinite(position?.x) && Number.isFinite(position?.z);
}

function inRange(stall, player) {
  return Math.hypot(stall.x - player.x, stall.z - player.z) <= FOOD_PLAY_RADIUS;
}

function freezeItem(item) {
  return Object.freeze({...item, selections: Object.freeze([...item.selections])});
}

/**
 * Feed start() a mounted street-life spot and player {x, z}. Call update(dtSeconds,
 * player) each frame, including while panels are closed. All actions return true
 * on change. select(id) toggles tofu seasonings or picks a noodle topping.
 * onChange(snapshot, event) receives frozen data. Steam is 0–1 and bubbleRate
 * is bubbles per second. Apply effects to snapshot.stallId, or reset effects on
 * event.resetStallId. Audio, bubbles and bite puffs are one-shot event fields.
 */
export function createFoodPlay({onChange} = {}) {
  let stall = null;
  let recipe = null;
  let phase = 'idle';
  let seconds = 0;
  let noodleStyle = null;
  let selections = [];
  let held = null;
  let heldRecipe = null;
  let heldState = 'none';
  let state = makeSnapshot();

  function makeSnapshot() {
    const progress = recipe ? seconds / recipe.seconds : 0;
    return Object.freeze({
      stallId: stall?.id ?? null,
      interactionKind: stall?.interactionKind ?? null,
      phase,
      progress,
      noodleStyle,
      choices: phase === recipe?.dressing
        ? Object.freeze(recipe.choices.map(choice => Object.freeze({...choice})))
        : Object.freeze([]),
      selections: Object.freeze([...selections]),
      held,
      heldState,
      effects: recipe ? stallEffects(recipe, phase, progress) : IDLE_EFFECTS,
    });
  }

  function publish(type, details) {
    state = makeSnapshot();
    onChange?.(state, Object.freeze({type, ...details}));
    return true;
  }

  function start(spot, player, {noodleStyle: style = 'flat'} = {}) {
    if (phase !== 'idle' && phase !== 'served') return false;
    if (typeof spot?.id !== 'string' || !spot.id || !validPosition(spot) || !validPosition(player)
      || !inRange(spot, player) || !Object.hasOwn(RECIPES, spot.interactionKind)) return false;
    const nextRecipe = RECIPES[spot.interactionKind];
    const noodles = nextRecipe.cooking === 'boiling';
    if (noodles && !NOODLE_STYLES.some(option => option.id === style)) return false;

    const resetStallId = stall?.id !== spot.id ? stall?.id ?? null : null;
    stall = {id: spot.id, interactionKind: spot.interactionKind, x: spot.x, z: spot.z};
    recipe = nextRecipe;
    phase = recipe.cooking;
    seconds = 0;
    noodleStyle = noodles ? style : null;
    selections = [];
    return publish('start', {sound: recipe.sound, resetStallId});
  }

  function leave(reason) {
    if (!stall) return false;
    const resetStallId = stall.id;
    stall = null;
    recipe = null;
    phase = 'idle';
    seconds = 0;
    noodleStyle = null;
    selections = [];
    return publish('exit', {reason, resetStallId});
  }

  function update(dtSeconds, player) {
    if (!stall || !validPosition(player)) return false;
    if (!inRange(stall, player)) return leave('distance');
    if (phase !== recipe.cooking || !Number.isFinite(dtSeconds) || dtSeconds <= 0) return false;
    seconds = Math.min(recipe.seconds, seconds + dtSeconds);
    if (seconds < recipe.seconds) return publish('progress');
    phase = recipe.dressing;
    return publish('ready');
  }

  function select(id) {
    if (phase !== recipe?.dressing || !recipe.choices.some(choice => choice.id === id)) return false;
    if (phase === 'topping') {
      if (selections[0] === id) return false;
      selections = [id];
    } else {
      selections = selections.includes(id) ? selections.filter(choice => choice !== id) : [...selections, id];
    }
    return publish('select');
  }

  function serve() {
    if (phase !== recipe?.dressing) return false;
    held = freezeItem({...recipe.item, steam: 1, noodleStyle, selections});
    heldRecipe = recipe;
    heldState = 'held';
    phase = 'served';
    return publish('serve', {bubble: Object.freeze({...recipe.served})});
  }

  function bite() {
    if (!held || !heldRecipe) return false;
    const biteCount = held.biteCount - 1;
    const line = heldRecipe.bites[heldRecipe.item.biteCount - held.biteCount];
    const heldVisual = held.heldVisual;
    const isLastBite = biteCount === 0;
    held = biteCount ? freezeItem({...held, biteCount, steam: biteCount / heldRecipe.item.biteCount}) : null;
    if (!held) {
      heldRecipe = null;
      heldState = 'finished';
    } else {
      heldState = biteCount === 1 ? 'last-bite' : 'eating';
    }
    return publish('bite', {
      bubble: Object.freeze({...line}),
      puff: 1,
      heldVisual,
      remainingBites: biteCount,
      isLastBite,
    });
  }

  function deliver(recipient = null, {player = null, maxDistance = FOOD_PLAY_RADIUS} = {}) {
    if (!held || !heldRecipe) return false;
    // Delivering/handing off is strictly mutually exclusive with taking bites.
    if (held.biteCount < heldRecipe.item.biteCount) return false;
    if (player && validPosition(recipient)) {
      if (!validPosition(player) || !Number.isFinite(maxDistance) || maxDistance < 0) return false;
      if (Math.hypot(recipient.x - player.x, recipient.z - player.z) > maxDistance) return false;
    }
    const deliveredItem = held;
    const deliveredRecipe = heldRecipe;
    const recipientId = typeof recipient === 'string' ? recipient : recipient?.id ?? null;
    held = null;
    heldRecipe = null;
    heldState = 'delivered';
    return publish('deliver', {
      deliveredItem,
      recipientId,
      heldVisual: deliveredItem.heldVisual,
      bubble: Object.freeze({...deliveredRecipe.delivered}),
    });
  }

  function stow() {
    if (!held || !heldRecipe) return false;
    const stowedItem = held;
    const stowedRecipe = heldRecipe;
    held = null;
    heldRecipe = null;
    heldState = 'stowed';
    return publish('stow', {
      stowedItem,
      heldVisual: stowedItem.heldVisual,
      bubble: Object.freeze({...stowedRecipe.stowed}),
    });
  }

  return {
    start,
    update,
    select,
    serve,
    exit: () => leave('manual'),
    bite,
    deliver,
    handoff: deliver,
    stow,
    getState: () => state,
  };
}
