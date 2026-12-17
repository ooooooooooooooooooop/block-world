export const FOOD_PLAY_RADIUS = 4.5;

const TOFU_SEASONING_REVIEWS = Object.freeze({
  plain: Object.freeze({
    id: 'plain',
    labelZh: '原味干脆',
    labelEn: 'Crisp plain',
    zh: '不浇汤不加辣，干吃原味最显乌黑脆壳与老卤豆香。',
    en: 'Plain and crisp—pure fermented soy aroma with a crackling black crust.',
  }),
  'garlic-water': Object.freeze({
    id: 'garlic-water',
    labelZh: '爆汁蒜水',
    labelEn: 'Juicy garlic broth',
    zh: '现捣蒜水灌进戳破的脆壳里，咬开瞬间鲜香爆汁。',
    en: 'Pounded garlic broth floods the pierced crust for a savory burst.',
  }),
  chili: Object.freeze({
    id: 'chili',
    labelZh: '红油焦辣',
    labelEn: 'Fiery chili oil',
    zh: '红油辣椒裹满焦脆豆腐皮，热辣香脆直冲脑门。',
    en: 'Chili oil coats the blistered crust with bold Changsha heat.',
  }),
  cilantro: Object.freeze({
    id: 'cilantro',
    labelZh: '清香香菜',
    labelEn: 'Fresh cilantro',
    zh: '翠绿香菜压住油润，闻着清香、吃着酥嫩不腻口。',
    en: 'Fresh cilantro lifts the rich fry for a crisp, clean finish.',
  }),
  'chili+garlic-water': Object.freeze({
    id: 'chili+garlic-water',
    labelZh: '蒜辣爆汁',
    labelEn: 'Garlic & chili burst',
    zh: '蒜水灌芯再淋红油辣椒，外脆里烫、辣香满嘴窜！',
    en: 'Garlic broth inside, chili oil on top—crunchy, steaming, and fiery!',
  }),
  'cilantro+garlic-water': Object.freeze({
    id: 'cilantro+garlic-water',
    labelZh: '蒜香清润',
    labelEn: 'Garlic & herb fresh',
    zh: '蒜水鲜汁搭香菜清气，不嗜辣也能吃出老长沙街味。',
    en: 'Savory garlic broth balanced by crisp cilantro—classic flavor without the burn.',
  }),
  'chili+cilantro': Object.freeze({
    id: 'chili+cilantro',
    labelZh: '香辣爽口',
    labelEn: 'Spicy herb crunch',
    zh: '焦辣红油碰上爽脆香菜，辣得透亮又不闷嘴。',
    en: 'Bright cilantro cuts straight through the fiery chili crunch.',
  }),
  'chili+cilantro+garlic-water': Object.freeze({
    id: 'chili+cilantro+garlic-water',
    labelZh: '坡子街满配',
    labelEn: 'Full Pozi Street works',
    zh: '蒜水爆汁、红油提辣、香菜解腻，坡子街黄金满配绝了！',
    en: 'Garlic broth, chili heat, and fresh cilantro—the full Pozi Street masterpiece!',
  }),
});

export function describeTofuSeasoning(selections = []) {
  const list = Array.isArray(selections) ? selections : [];
  const canonical = [...new Set(list.filter(id => typeof id === 'string' && ['garlic-water', 'chili', 'cilantro'].includes(id)))].sort();
  const key = canonical.length ? canonical.join('+') : 'plain';
  return TOFU_SEASONING_REVIEWS[key];
}

const NOODLE_TOPPING_NOTES = Object.freeze({
  'chili-pork': Object.freeze({
    zh: '现炒辣椒炒肉盖满碗面，锅气混着骨汤直往鼻尖钻',
    en: 'Wok-seared chili pork crowns the bowl with smoky broth aroma',
  }),
  'shredded-pork': Object.freeze({
    zh: '老长沙滑嫩肉丝卧在汤面，鲜润清甜最衬原汤',
    en: 'Tender shredded pork rests over the rich, savory bone broth',
  }),
  'pickled-long-beans': Object.freeze({
    zh: '脆爽酸豆角铺开一层，酸香开胃把骨汤吊得更亮',
    en: 'Crisp pickled long beans brighten every spoonful of broth',
  }),
  plain: Object.freeze({
    zh: '清亮筒子骨原汤不抢风头，米香与汤鲜纯粹舒坦',
    en: 'Pure simmered bone broth lets the sweet rice aroma shine',
  }),
});

const NOODLE_STYLE_FEEDBACK = Object.freeze({
  flat: Object.freeze({
    serve: Object.freeze({
      zh: '宽扁粉烫得软滑挂汤，端稳咯，骨汤正冒滚烫白雾！',
      en: 'Silky flat noodles are up, glazed in broth—hold steady, it is piping hot!',
    }),
    slurpCue: 'flat-glaze-slurp',
    bites: Object.freeze([
      Object.freeze({zh: '宽扁粉裹满骨汤滑进嘴里，第一口软滑得要得！', en: 'Wide flat noodles glide in coated with broth—silky perfection!'}),
      Object.freeze({zh: '扁粉挂汁最入味，连汤带粉慢慢嗦，冇人催你。', en: 'Flat ribbons hold every drop of flavor—slurp slow, no rush.'}),
      Object.freeze({zh: '最后一口宽粉配热汤下肚，暖到心窝再逛一圈！', en: 'Last silky slurp and warm broth down—ready for another stroll!'}),
    ]),
  }),
  round: Object.freeze({
    serve: Object.freeze({
      zh: '圆粉滚水烫得爽弹劲道，端稳咯，热气直扑眉眼！',
      en: 'Springy round noodles are ready—hold the bowl steady against the rising steam!',
    }),
    slurpCue: 'round-snappy-slurp',
    bites: Object.freeze([
      Object.freeze({zh: '圆粉弹牙利落，一嗦到底爽脆带劲！', en: 'Snappy round noodles bounce on the bite—what a lively slurp!'}),
      Object.freeze({zh: '粉条筋道不糊汤，配着盖码越嗦越上头。', en: 'Firm, bouncy strands stay crisp in the broth with every bite.'}),
      Object.freeze({zh: '碗底嗦得干干净净，唇齿留香再逛长沙街头！', en: 'Bowl polished clean—springy, savory, and ready to roam Changsha!'}),
    ]),
  }),
});

export function describeNoodleBowl(noodleStyle = 'flat', selections = []) {
  const styleKey = noodleStyle === 'round' ? 'round' : 'flat';
  const first = Array.isArray(selections) ? selections[0] : null;
  const toppingKey = typeof first === 'string' && Object.hasOwn(NOODLE_TOPPING_NOTES, first) ? first : 'plain';
  const styleMeta = NOODLE_STYLE_FEEDBACK[styleKey];
  const toppingMeta = NOODLE_TOPPING_NOTES[toppingKey];
  return Object.freeze({
    noodleStyle: styleKey,
    toppingId: toppingKey,
    slurpCue: styleMeta.slurpCue,
    zh: `${styleMeta.serve.zh}${toppingMeta.zh}。`,
    en: `${styleMeta.serve.en} ${toppingMeta.en}.`,
  });
}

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
      {zh: '咔嚓一口，脆壳爆开烫嘴又过瘾！', en: 'Crack! The crisp shell bursts open hot and savory!'},
      {zh: '闻到臭，恰起香咧，卤汁越嚼越上头！', en: 'Pungent on the nose, rich and savory on the tongue!'},
      {zh: '最后一块吸满料汁，莫跟我抢咯！', en: 'Last juicy piece soaked in flavor—hands off, this one is mine!'},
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

function cookingAroma(recipe, phase, progress, noodleStyle) {
  if (phase === 'frying') {
    if (progress < 0.35) return '热油刚浸过黑豆腐胚，油锅滋滋初响。';
    if (progress < 0.8) return '油花密集爆响，乌黑外皮渐渐鼓起酥脆细泡。';
    return '外皮炸得焦香起壳，滋滋声收稳，正待戳孔灌汁！';
  }
  if (phase === 'boiling') {
    const label = noodleStyle === 'round' ? '圆粉' : '宽扁粉';
    if (progress < 0.35) return `高汤锅底翻起细浪，${label}刚入沸水散开米香。`;
    if (progress < 0.8) return `筒子骨高汤滚沸，白雾骤起，${label}在漏勺里舒展透亮。`;
    return `${label}刚到火候，掀盖热气扑面，趁烫起锅浇码！`;
  }
  if (phase === 'seasoning') return '刚出锅的臭豆腐滋滋余热未散，挑好蒜水辣椒香菜正好灌芯。';
  return noodleStyle === 'round'
    ? '爽弹圆粉沥水入碗，浇满滚烫高汤就差选盖码。'
    : '软滑扁粉舒展卧碗，滚烫骨汤冒着热气正待加码。';
}

function stallEffects(recipe, phase, progress, noodleStyle) {
  if (phase === recipe.cooking) {
    if (phase === 'frying') {
      const sizzleLevel = Math.round((0.35 + 0.65 * Math.sin(Math.min(1, progress) * Math.PI * 0.72 + 0.2)) * 1000) / 1000;
      return Object.freeze({
        steam: Math.round((0.38 + 0.62 * progress) * 1000) / 1000,
        bubbleRate: Math.round((4 + 10 * progress) * 1000) / 1000,
        lightbox: 'warm',
        counter: phase,
        steamCurve: 'oil-sizzle',
        sizzleLevel,
        aromaNote: cookingAroma(recipe, phase, progress, noodleStyle),
      });
    }
    const brothCurve = Math.sin((Math.min(1, progress) * Math.PI) / 2);
    return Object.freeze({
      steam: Math.round((0.42 + 0.58 * brothCurve) * 1000) / 1000,
      bubbleRate: Math.round((3.2 + 6 * brothCurve) * 1000) / 1000,
      lightbox: 'warm',
      counter: phase,
      steamCurve: 'broth-roll',
      sizzleLevel: 0,
      aromaNote: cookingAroma(recipe, phase, progress, noodleStyle),
    });
  }
  if (phase === 'served') return IDLE_EFFECTS;
  return Object.freeze({
    steam: phase === 'topping' ? 0.5 : 0.35,
    bubbleRate: 0,
    lightbox: 'warm',
    counter: phase,
    steamCurve: phase === 'topping' ? 'broth-settle' : 'oil-rest',
    sizzleLevel: 0,
    aromaNote: cookingAroma(recipe, phase, progress, noodleStyle),
  });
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
export function createFoodPlay(options = {}) {
  const onChange = typeof options?.onChange === 'function' ? options.onChange : null;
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
      effects: recipe ? stallEffects(recipe, phase, progress, noodleStyle) : IDLE_EFFECTS,
    });
  }

  function publish(type, details) {
    state = makeSnapshot();
    onChange?.(state, Object.freeze({type, ...details}));
    return true;
  }

  function start(spot, player, options = {}) {
    if (phase !== 'idle' && phase !== 'served') return false;
    if (!spot || typeof spot !== 'object' || !player || typeof player !== 'object') return false;
    if (typeof spot.id !== 'string' || !spot.id || !validPosition(spot) || !validPosition(player)
      || !inRange(spot, player) || !Object.hasOwn(RECIPES, spot.interactionKind)) return false;
    const style = options && typeof options === 'object' && options.noodleStyle !== undefined
      ? options.noodleStyle : 'flat';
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
    const sensory = Object.freeze({
      sizzleCue: noodles ? 'broth-simmer-start' : 'oil-sizzle-start',
      steamCurve: noodles ? 'broth-roll' : 'oil-sizzle',
      aromaNote: cookingAroma(recipe, phase, 0, noodleStyle),
    });
    return publish('start', {sound: recipe.sound, resetStallId, sensory});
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
    const progress = seconds / recipe.seconds;
    const noodles = recipe.cooking === 'boiling';
    if (seconds < recipe.seconds) {
      return publish('progress', {
        sensory: Object.freeze({
          sizzleCue: noodles ? 'broth-simmer-roll' : 'oil-sizzle-crackle',
          steamCurve: noodles ? 'broth-roll' : 'oil-sizzle',
          aromaNote: cookingAroma(recipe, phase, progress, noodleStyle),
        }),
      });
    }
    phase = recipe.dressing;
    return publish('ready', {
      sensory: Object.freeze({
        sizzleCue: noodles ? 'broth-lift-steam' : 'oil-drain-crisp',
        steamCurve: noodles ? 'broth-settle' : 'oil-rest',
        aromaNote: cookingAroma(recipe, phase, 1, noodleStyle),
      }),
    });
  }

  function select(id) {
    if (phase !== recipe?.dressing || !recipe.choices.some(choice => choice.id === id)) return false;
    if (phase === 'topping') {
      if (selections[0] === id) return false;
      selections = [id];
      return publish('select', {bowlNote: describeNoodleBowl(noodleStyle, selections)});
    }
    selections = selections.includes(id) ? selections.filter(choice => choice !== id) : [...selections, id];
    return publish('select', {flavorReview: describeTofuSeasoning(selections)});
  }

  function serve() {
    if (phase !== recipe?.dressing) return false;
    held = freezeItem({...recipe.item, steam: 1, noodleStyle, selections});
    heldRecipe = recipe;
    heldState = 'held';
    phase = 'served';
    if (heldRecipe.cooking === 'boiling') {
      const bowlNote = describeNoodleBowl(noodleStyle, selections);
      return publish('serve', {
        bubble: Object.freeze({zh: bowlNote.zh, en: bowlNote.en}),
        bowlNote,
        slurpCue: bowlNote.slurpCue,
      });
    }
    const flavorReview = describeTofuSeasoning(selections);
    return publish('serve', {
      bubble: Object.freeze({
        zh: `${recipe.served.zh}${flavorReview.zh}`,
        en: `${recipe.served.en} ${flavorReview.en}`,
      }),
      flavorReview,
    });
  }

  function bite() {
    if (!held || !heldRecipe) return false;
    const biteIndex = heldRecipe.item.biteCount - held.biteCount;
    const biteCount = held.biteCount - 1;
    const isNoodles = heldRecipe.cooking === 'boiling';
    const noodleMeta = isNoodles ? NOODLE_STYLE_FEEDBACK[held.noodleStyle === 'round' ? 'round' : 'flat'] : null;
    const line = isNoodles ? noodleMeta.bites[biteIndex] : heldRecipe.bites[biteIndex];
    const flavorReview = isNoodles ? null : describeTofuSeasoning(held.selections);
    const bowlNote = isNoodles ? describeNoodleBowl(held.noodleStyle, held.selections) : null;
    const slurpCue = isNoodles ? noodleMeta.slurpCue : 'tofu-crisp-crunch';
    const heldVisual = held.heldVisual;
    const isLastBite = biteCount === 0;
    held = biteCount ? freezeItem({...held, biteCount, steam: biteCount / heldRecipe.item.biteCount}) : null;
    if (!held) {
      heldRecipe = null;
      heldState = 'finished';
    } else {
      heldState = biteCount === 1 ? 'last-bite' : 'eating';
    }
    const details = {
      bubble: Object.freeze({...line}),
      puff: 1,
      heldVisual,
      remainingBites: biteCount,
      isLastBite,
      slurpCue,
    };
    if (flavorReview) details.flavorReview = flavorReview;
    if (bowlNote) details.bowlNote = bowlNote;
    return publish('bite', details);
  }

  function deliver(recipient = null, options = {}) {
    if (!held || !heldRecipe) return false;
    // Delivering/handing off is strictly mutually exclusive with taking bites.
    if (held.biteCount < heldRecipe.item.biteCount) return false;
    const opts = options && typeof options === 'object' ? options : {};
    const player = opts.player ?? null;
    const maxDistance = opts.maxDistance === undefined ? FOOD_PLAY_RADIUS : opts.maxDistance;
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
