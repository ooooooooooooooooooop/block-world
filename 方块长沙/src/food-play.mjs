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

const BABA_GLAZE_REVIEWS = Object.freeze({
  'brown-sugar': Object.freeze({
    id: 'brown-sugar',
    labelZh: '老红糖原味',
    labelEn: 'Classic brown sugar',
    zh: '滚热老红糖裹满金黄糯米饼，咬开拉丝黏糯、甜香醇厚。',
    en: 'Molten brown-sugar glaze coats each golden rice cake—glossy, sticky, and chewy.',
  }),
  osmanthus: Object.freeze({
    id: 'osmanthus',
    labelZh: '桂花蜜',
    labelEn: 'Osmanthus honey',
    zh: '琥珀桂花蜜顺着热糖壳滑落，花香把黏糯焦糖衬得清润不腻。',
    en: 'Fragrant osmanthus honey melts into the warm caramel crust for a bright, floral chew.',
  }),
  sesame: Object.freeze({
    id: 'sesame',
    labelZh: '熟白芝麻',
    labelEn: 'Toasted sesame',
    zh: '满把熟白芝麻粘在拉丝红糖壳上，糯软之余越嚼越有坚果焦香。',
    en: 'Toasted white sesame clings to the sticky syrup, adding a nutty crunch to every chewy pull.',
  }),
});

export const BABA_GLAZES = Object.freeze([
  Object.freeze({id: 'brown-sugar', labelZh: '老红糖原味', labelEn: 'Classic brown sugar'}),
  Object.freeze({id: 'osmanthus', labelZh: '桂花蜜', labelEn: 'Osmanthus honey'}),
  Object.freeze({id: 'sesame', labelZh: '熟白芝麻', labelEn: 'Toasted sesame'}),
]);

export function describeBabaGlaze(selections = []) {
  const first = Array.isArray(selections) ? selections[0] : (typeof selections === 'string' ? selections : null);
  const key = typeof first === 'string' && Object.hasOwn(BABA_GLAZE_REVIEWS, first) ? first : 'brown-sugar';
  return BABA_GLAZE_REVIEWS[key];
}

const CRAYFISH_FLAVOR_REVIEWS = Object.freeze({
  'shiso-spicy': Object.freeze({
    id: 'shiso-spicy',
    labelZh: '紫苏麻辣',
    labelEn: 'Shiso spicy',
    zh: '鲜紫苏混着红油卤汁挂满虾壳，麻香热辣越剥越上头。',
    en: 'Fresh perilla and fiery chili oil glaze every shell—aromatic, numbing, and bold.',
  }),
  garlic: Object.freeze({
    id: 'garlic',
    labelZh: '浓郁蒜蓉',
    labelEn: 'Rich garlic',
    zh: '金黄蒜蓉熬出浓稠鲜汁，剥出虾尾蘸满蒜汤满口鲜甜。',
    en: 'Slow-simmered golden garlic sauce pools around the shells for rich, savory dipping.',
  }),
  braised: Object.freeze({
    id: 'braised',
    labelZh: '长沙油焖',
    labelEn: 'Changsha oil-braised',
    zh: '重料油焖收出琥珀红汤，老卤香渗透虾肉、回味透亮。',
    en: 'Deeply oil-braised in spiced Changsha stock so savory heat clings to every tail.',
  }),
});

export const CRAYFISH_FLAVORS = Object.freeze([
  Object.freeze({id: 'shiso-spicy', labelZh: '紫苏麻辣', labelEn: 'Shiso spicy'}),
  Object.freeze({id: 'garlic', labelZh: '浓郁蒜蓉', labelEn: 'Rich garlic'}),
  Object.freeze({id: 'braised', labelZh: '长沙油焖', labelEn: 'Changsha oil-braised'}),
]);

export function describeCrayfishFlavor(selections = []) {
  const first = Array.isArray(selections) ? selections[0] : (typeof selections === 'string' ? selections : null);
  const key = typeof first === 'string' && Object.hasOwn(CRAYFISH_FLAVOR_REVIEWS, first) ? first : 'shiso-spicy';
  return CRAYFISH_FLAVOR_REVIEWS[key];
}

const MILK_TEA_SIZES_META = Object.freeze({
  medium: Object.freeze({id: 'medium', labelZh: '中杯', labelEn: 'Medium', sipCount: 3}),
  large: Object.freeze({id: 'large', labelZh: '大杯', labelEn: 'Large', sipCount: 4}),
  bucket: Object.freeze({id: 'bucket', labelZh: '吨吨桶', labelEn: 'Jumbo bucket', sipCount: 5}),
});

const MILK_TEA_SWEETNESS_META = Object.freeze({
  full: Object.freeze({id: 'full', labelZh: '全糖', labelEn: 'Full sugar', noteZh: '全糖浓郁顺口', noteEn: 'rich full sweetness'}),
  seven: Object.freeze({id: 'seven', labelZh: '七分糖', labelEn: '70% sugar', noteZh: '七分糖甜香平衡', noteEn: 'balanced 70% sweetness'}),
  half: Object.freeze({id: 'half', labelZh: '半糖', labelEn: 'Half sugar', noteZh: '半糖茶韵清晰', noteEn: 'clean half sweetness'}),
  three: Object.freeze({id: 'three', labelZh: '三分糖', labelEn: '30% sugar', noteZh: '三分糖微甜回甘', noteEn: 'light 30% sweetness'}),
  zero: Object.freeze({id: 'zero', labelZh: '无额外糖', labelEn: 'No added sugar', noteZh: '无糖尽显茶底本味', noteEn: 'pure unsweetened tea aroma'}),
});

const MILK_TEA_ICE_META = Object.freeze({
  normal: Object.freeze({id: 'normal', labelZh: '正常冰', labelEn: 'Regular ice', isHot: false, noteZh: '冰块碰杯清脆透凉', noteEn: 'crisp full ice chill'}),
  less: Object.freeze({id: 'less', labelZh: '少冰', labelEn: 'Less ice', isHot: false, noteZh: '少冰微凉不冲喉', noteEn: 'gentle less-ice chill'}),
  'no-ice': Object.freeze({id: 'no-ice', labelZh: '去冰', labelEn: 'No ice', isHot: false, noteZh: '去冰醇滑不稀释茶汤', noteEn: 'undiluted no-ice smoothness'}),
  hot: Object.freeze({id: 'hot', labelZh: '热饮', labelEn: 'Hot', isHot: true, noteZh: '热饮捧在掌心暖香扑鼻', noteEn: 'steaming warm comfort'}),
});

const MILK_TEA_TOPPINGS_META = Object.freeze({
  pecan: Object.freeze({id: 'pecan', labelZh: '碧根果碎', labelEn: 'Crushed pecans'}),
  'crystal-boba': Object.freeze({id: 'crystal-boba', labelZh: '脆波波', labelEn: 'Crystal boba'}),
  'brown-pearl': Object.freeze({id: 'brown-pearl', labelZh: '黑糖珍珠', labelEn: 'Brown sugar pearls'}),
  'taro-paste': Object.freeze({id: 'taro-paste', labelZh: '手捣芋泥', labelEn: 'Hand-mashed taro'}),
  'tea-jelly': Object.freeze({id: 'tea-jelly', labelZh: '冻顶茶冻', labelEn: 'Dong Ding tea jelly'}),
  'cheese-foam': Object.freeze({id: 'cheese-foam', labelZh: '芝士奶盖', labelEn: 'Cheese foam'}),
});

const MAX_MILK_TEA_TOPPINGS = 3;

export const MILK_TEA_CUP_OPTIONS = Object.freeze({
  sizes: Object.freeze(Object.values(MILK_TEA_SIZES_META)),
  sweetness: Object.freeze(Object.values(MILK_TEA_SWEETNESS_META).map(({id, labelZh, labelEn}) => Object.freeze({id, labelZh, labelEn}))),
  ice: Object.freeze(Object.values(MILK_TEA_ICE_META).map(({id, labelZh, labelEn, isHot}) => Object.freeze({id, labelZh, labelEn, isHot}))),
  toppings: Object.freeze(Object.values(MILK_TEA_TOPPINGS_META)),
  maxToppings: MAX_MILK_TEA_TOPPINGS,
});

function sanitizeMilkTeaToppings(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const entry of list) {
    const id = typeof entry === 'string' ? entry : (entry && typeof entry === 'object' ? entry.id : null);
    if (typeof id === 'string' && Object.hasOwn(MILK_TEA_TOPPINGS_META, id) && !out.includes(id)) {
      out.push(id);
      if (out.length >= MAX_MILK_TEA_TOPPINGS) break;
    }
  }
  return out;
}

function normalizeMilkTeaConfig(raw = {}, fallbackToppings = []) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const nested = src.milkTea && typeof src.milkTea === 'object' && !Array.isArray(src.milkTea) ? src.milkTea : null;
  const pick = (keys, fallback) => {
    for (const key of keys) {
      if (nested && nested[key] !== undefined) return nested[key];
      if (src[key] !== undefined) return src[key];
    }
    return fallback;
  };
  const rawSize = pick(['cupSize', 'size', 'sizeId'], 'medium');
  const rawSweetness = pick(['sweetness', 'sugar', 'sugarId'], 'half');
  const rawIce = pick(['ice', 'temperature', 'iceId'], 'less');
  const rawToppings = pick(['toppings', 'selections'], fallbackToppings);

  const cupSize = typeof rawSize === 'string' && Object.hasOwn(MILK_TEA_SIZES_META, rawSize) ? rawSize : 'medium';
  const sweetness = typeof rawSweetness === 'string' && Object.hasOwn(MILK_TEA_SWEETNESS_META, rawSweetness) ? rawSweetness : 'half';
  const ice = typeof rawIce === 'string' && Object.hasOwn(MILK_TEA_ICE_META, rawIce) ? rawIce : 'less';
  const toppings = sanitizeMilkTeaToppings(rawToppings);
  const sizeMeta = MILK_TEA_SIZES_META[cupSize];
  const iceMeta = MILK_TEA_ICE_META[ice];
  const drinkId = typeof pick(['drinkId'], null) === 'string' && pick(['drinkId'], null) ? pick(['drinkId'], null) : null;
  const drinkName = typeof pick(['drinkName'], null) === 'string' && pick(['drinkName'], null) ? pick(['drinkName'], null) : null;
  const brandId = typeof pick(['brandId', 'shopId'], null) === 'string' && pick(['brandId', 'shopId'], null) ? pick(['brandId', 'shopId'], null) : null;
  const brandName = typeof pick(['brandName'], null) === 'string' && pick(['brandName'], null) ? pick(['brandName'], null) : null;

  return Object.freeze({
    cupSize,
    sweetness,
    ice,
    toppings: Object.freeze(toppings),
    isHot: iceMeta.isHot,
    sipCount: sizeMeta.sipCount,
    drinkId,
    drinkName,
    brandId,
    brandName,
  });
}

export function describeMilkTeaCup(config = {}) {
  const cfg = normalizeMilkTeaConfig(config);
  const sizeMeta = MILK_TEA_SIZES_META[cfg.cupSize];
  const sugarMeta = MILK_TEA_SWEETNESS_META[cfg.sweetness];
  const iceMeta = MILK_TEA_ICE_META[cfg.ice];
  const toppingLabelsZh = cfg.toppings.map(id => MILK_TEA_TOPPINGS_META[id].labelZh);
  const toppingLabelsEn = cfg.toppings.map(id => MILK_TEA_TOPPINGS_META[id].labelEn);
  const titleZh = cfg.drinkName || '客制化奶茶';
  const titleEn = cfg.drinkName || 'Custom milk tea';
  const toppingPhraseZh = toppingLabelsZh.length ? `，加${toppingLabelsZh.join('、')}` : '，纯茶原味不加料';
  const toppingPhraseEn = toppingLabelsEn.length ? ` with ${toppingLabelsEn.join(', ')}` : ' with no extra toppings';
  return Object.freeze({
    cupSize: cfg.cupSize,
    sizeLabelZh: sizeMeta.labelZh,
    sizeLabelEn: sizeMeta.labelEn,
    sweetness: cfg.sweetness,
    sweetnessLabelZh: sugarMeta.labelZh,
    sweetnessLabelEn: sugarMeta.labelEn,
    ice: cfg.ice,
    iceLabelZh: iceMeta.labelZh,
    iceLabelEn: iceMeta.labelEn,
    toppings: cfg.toppings,
    isHot: cfg.isHot,
    sipCount: cfg.sipCount,
    drinkId: cfg.drinkId,
    drinkName: cfg.drinkName,
    brandId: cfg.brandId,
    brandName: cfg.brandName,
    zh: `${titleZh}（${sizeMeta.labelZh}·${sugarMeta.labelZh}·${iceMeta.labelZh}${toppingPhraseZh}），${iceMeta.noteZh}、${sugarMeta.noteZh}。`,
    en: `${titleEn} (${sizeMeta.labelEn}, ${sugarMeta.labelEn}, ${iceMeta.labelEn}${toppingPhraseEn})—${iceMeta.noteEn} with ${sugarMeta.noteEn}.`,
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
  'food-sugar-oil-baba': {
    cooking: 'simmering', dressing: 'glazing', seconds: 3, sound: 'baba-simmer',
    choices: [
      {id: 'brown-sugar', labelZh: '老红糖原味', labelEn: 'Classic brown sugar'},
      {id: 'osmanthus', labelZh: '桂花蜜', labelEn: 'Osmanthus honey'},
      {id: 'sesame', labelZh: '熟白芝麻', labelEn: 'Toasted sesame'},
    ],
    item: {id: 'sugar-oil-baba', labelZh: '糖油粑粑', labelEn: 'Sugar-oil baba', heldVisual: 'sugar-oil-baba', biteCount: 3},
    served: {zh: '糖油粑粑刚捞出滚糖锅，拉丝滚烫，小心粘牙咯！', en: 'Fresh from the bubbling sugar pan—glossy, sticky, and piping hot!'},
    delivered: {zh: '热糖油粑粑递给你，趁拉丝软糯快恰！', en: 'Warm sugar-oil baba handed over—enjoy while the glaze still pulls!'},
    stowed: {zh: '先把糖油粑粑收好，待会再慢嚼。', en: 'Sugar-oil baba stowed away for later.'},
    bites: [
      {zh: '咬开微脆焦糖壳，糯米心软糯拉丝，粘牙却越嚼越香！', en: 'The caramelized crust gives way to a stretchy, sticky glutinous-rice core!'},
      {zh: '温热红糖浆裹紧软糯米团，黏糯绵柔甜得刚好不腻口。', en: 'Warm brown-sugar glaze wraps the chewy rice cake in rich, mellow sweetness.'},
      {zh: '最后一颗连同竹签挂着的糖丝一并收净，唇齿留甘、干脆收尾！', en: 'Final chewy bite and every last sugar thread cleared cleanly—sweet finish!'},
    ],
  },
  'food-spicy-crayfish': {
    cooking: 'braising', dressing: 'spicing', seconds: 3, sound: 'crayfish-braise',
    choices: [
      {id: 'shiso-spicy', labelZh: '紫苏麻辣', labelEn: 'Shiso spicy'},
      {id: 'garlic', labelZh: '浓郁蒜蓉', labelEn: 'Rich garlic'},
      {id: 'braised', labelZh: '长沙油焖', labelEn: 'Changsha oil-braised'},
    ],
    item: {id: 'spicy-crayfish', labelZh: '口味虾', labelEn: 'Spicy crayfish', heldVisual: 'spicy-crayfish', biteCount: 3},
    served: {zh: '红亮口味虾端上来哒，卤汁滚烫，先剥壳再入口！', en: 'Steaming spicy crayfish are up—peel the shells, savor the tail, then wipe clean!'},
    delivered: {zh: '这盆热辣口味虾递给你，趁热剥壳！', en: 'Fresh pot of spicy crayfish handed over—dig in while hot!'},
    stowed: {zh: '先把口味虾收起来，留着待会慢剥。', en: 'Spicy crayfish stowed away for later.'},
    bites: [
      {zh: '捏住虾头顺势一拧剥开红壳，热卤汁顺着指尖滴落，露出弹牙虾尾！', en: 'Twist and peel the glossy red shell—spiced broth drips as a plump tail pops free!'},
      {zh: '把剥好的虾肉往红汤里一蘸送入口中，鲜辣弹牙直冲味蕾！', en: 'Dip the peeled tail in spiced broth and eat—spicy, springy, and deeply savory!'},
      {zh: '收拢空虾壳、抽纸把指尖红油卤汁擦干净，双手清爽利落收尾！', en: 'Gather the shells and wipe the spiced oil off your fingers—clean hands, clean finish!'},
    ],
  },
  'food-milk-tea': {
    cooking: 'shaking', dressing: 'toppings', seconds: 2, sound: 'tea-shake',
    choices: [
      {id: 'pecan', labelZh: '碧根果碎', labelEn: 'Crushed pecans'},
      {id: 'crystal-boba', labelZh: '脆波波', labelEn: 'Crystal boba'},
      {id: 'brown-pearl', labelZh: '黑糖珍珠', labelEn: 'Brown sugar pearls'},
      {id: 'taro-paste', labelZh: '手捣芋泥', labelEn: 'Hand-mashed taro'},
      {id: 'tea-jelly', labelZh: '冻顶茶冻', labelEn: 'Dong Ding tea jelly'},
      {id: 'cheese-foam', labelZh: '芝士奶盖', labelEn: 'Cheese foam'},
    ],
    item: {id: 'milk-tea', labelZh: '客制化奶茶', labelEn: 'Custom milk tea', heldVisual: 'tea-cup', biteCount: 3},
    served: {zh: '现摇奶茶封好杯递给你，插上吸管慢慢抿！', en: 'Freshly shaken milk tea is sealed and ready—sip at your own pace!'},
    delivered: {zh: '这杯客制化奶茶递给你，按你挑的杯型冰糖做好的！', en: 'Custom milk tea handed over—made to your cup, ice, sugar, and toppings!'},
    stowed: {zh: '先把奶茶揣好，走两步再喝。', en: 'Milk tea stowed away for now.'},
    bites: [
      {zh: '第一口茶香顺着吸管涌上舌尖，冰糖比例正合心意！', en: 'First pull brings bright tea aroma with your chosen ice and sweetness!'},
      {zh: '中段茶底回甘渐浓，边逛长沙街头边慢慢抿。', en: 'Mid-cup the tea finish deepens—an easy sip as you stroll.'},
      {zh: '吸管探到杯底收净最后一口，清清爽爽扔杯收尾！', en: 'Straw hits the bottom for the final pull—cup finished cleanly!'},
    ],
  },
};

export const FOOD_ITEM_KINDS = Object.freeze({
  'stinky-tofu': 'food-stinky-tofu',
  'rice-noodles': 'food-noodles',
  'sugar-oil-baba': 'food-sugar-oil-baba',
  'spicy-crayfish': 'food-spicy-crayfish',
  'milk-tea': 'food-milk-tea',
});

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

function cookingAroma(recipe, phase, progress, noodleStyle, milkTeaConfig) {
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
  if (phase === 'simmering') {
    if (progress < 0.35) return '平底糖锅刚起细泡，白胖糯米饼在油糖里慢慢翻身。';
    if (progress < 0.8) return '老红糖熬成琥珀浓浆，咕嘟冒泡裹出焦亮糖衣。';
    return '糖油粑粑鼓起金黄脆皮，捞起拉出细糖丝，正待淋浆！';
  }
  if (phase === 'braising') {
    if (progress < 0.35) return '大火爆香紫苏与辣椒，鲜活小龙虾下锅翻出红亮油花。';
    if (progress < 0.8) return '老卤高汤翻滚收汁，麻香蒜香随着白雾直往鼻尖钻。';
    return '红油挂满虾壳正到火候，掀锅热气腾腾，选好口味即可上桌！';
  }
  if (phase === 'shaking') {
    const isHot = Boolean(milkTeaConfig?.isHot);
    if (progress < 0.35) return isHot ? '现萃热茶底冲入温润鲜乳，杯口升起淡淡茶雾。' : '雪克杯里冰块撞击清脆作响，鲜茶香气瞬间散开。';
    if (progress < 0.8) return isHot ? '热茶与奶香融合绵密，甜度正稳稳化开。' : '手摇雪克节奏利落，茶汤打出细密绵泡。';
    return isHot ? '热饮茶汤冲调完成，正待按喜好加小料封杯！' : '茶汤冰爽摇匀出杯，挑好小料就能插吸管开喝！';
  }
  if (phase === 'seasoning') return '刚出锅的臭豆腐滋滋余热未散，挑好蒜水辣椒香菜正好灌芯。';
  if (phase === 'glazing') return '金黄软糯的糖油粑粑刚沥净糖油，挑个浇头趁拉丝吃最妙。';
  if (phase === 'spicing') return '整盆口味虾红亮冒热气，定好卤味就能上桌剥壳。';
  if (phase === 'toppings') return '茶汤已按杯型冰糖调好，选好小料马上封口出杯。';
  return noodleStyle === 'round'
    ? '爽弹圆粉沥水入碗，浇满滚烫高汤就差选盖码。'
    : '软滑扁粉舒展卧碗，滚烫骨汤冒着热气正待加码。';
}

function stallEffects(recipe, phase, progress, noodleStyle, milkTeaConfig) {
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
        aromaNote: cookingAroma(recipe, phase, progress, noodleStyle, milkTeaConfig),
      });
    }
    if (phase === 'simmering') {
      const sugarCurve = Math.sin((Math.min(1, progress) * Math.PI) / 2);
      return Object.freeze({
        steam: Math.round((0.32 + 0.56 * sugarCurve) * 1000) / 1000,
        bubbleRate: Math.round((2.6 + 6.4 * sugarCurve) * 1000) / 1000,
        lightbox: 'warm',
        counter: phase,
        steamCurve: 'sugar-simmer',
        sizzleLevel: Math.round((0.2 + 0.35 * progress) * 1000) / 1000,
        aromaNote: cookingAroma(recipe, phase, progress, noodleStyle, milkTeaConfig),
      });
    }
    if (phase === 'braising') {
      const braiseCurve = Math.sin((Math.min(1, progress) * Math.PI) / 2);
      return Object.freeze({
        steam: Math.round((0.46 + 0.54 * braiseCurve) * 1000) / 1000,
        bubbleRate: Math.round((3.8 + 8.2 * braiseCurve) * 1000) / 1000,
        lightbox: 'warm',
        counter: phase,
        steamCurve: 'spice-braise',
        sizzleLevel: Math.round((0.3 + 0.5 * braiseCurve) * 1000) / 1000,
        aromaNote: cookingAroma(recipe, phase, progress, noodleStyle, milkTeaConfig),
      });
    }
    if (phase === 'shaking') {
      const isHot = Boolean(milkTeaConfig?.isHot);
      return Object.freeze({
        steam: isHot ? Math.round((0.25 + 0.45 * progress) * 1000) / 1000 : 0,
        bubbleRate: Math.round((2 + 4 * progress) * 1000) / 1000,
        lightbox: isHot ? 'warm' : 'ambient',
        counter: phase,
        steamCurve: isHot ? 'tea-warm-steep' : 'tea-ice-shake',
        sizzleLevel: 0,
        aromaNote: cookingAroma(recipe, phase, progress, noodleStyle, milkTeaConfig),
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
      aromaNote: cookingAroma(recipe, phase, progress, noodleStyle, milkTeaConfig),
    });
  }
  if (phase === 'served') return IDLE_EFFECTS;
  if (phase === 'toppings') {
    const isHot = Boolean(milkTeaConfig?.isHot);
    return Object.freeze({
      steam: isHot ? 0.35 : 0,
      bubbleRate: 0,
      lightbox: isHot ? 'warm' : 'ambient',
      counter: phase,
      steamCurve: isHot ? 'tea-warm-rest' : 'tea-chill-rest',
      sizzleLevel: 0,
      aromaNote: cookingAroma(recipe, phase, progress, noodleStyle, milkTeaConfig),
    });
  }
  const dressingCurve = phase === 'topping' ? 'broth-settle'
    : phase === 'glazing' ? 'sugar-rest'
      : phase === 'spicing' ? 'spice-rest'
        : 'oil-rest';
  return Object.freeze({
    steam: phase === 'topping' || phase === 'spicing' ? 0.5 : 0.35,
    bubbleRate: 0,
    lightbox: 'warm',
    counter: phase,
    steamCurve: dressingCurve,
    sizzleLevel: 0,
    aromaNote: cookingAroma(recipe, phase, progress, noodleStyle, milkTeaConfig),
  });
}

function sensoryForCooking(recipe, stage, progress, noodleStyle, milkTeaConfig) {
  if (recipe.cooking === 'frying') {
    return Object.freeze({
      sizzleCue: stage === 'start' ? 'oil-sizzle-start' : stage === 'progress' ? 'oil-sizzle-crackle' : 'oil-drain-crisp',
      steamCurve: stage === 'ready' ? 'oil-rest' : 'oil-sizzle',
      aromaNote: cookingAroma(recipe, stage === 'ready' ? recipe.dressing : recipe.cooking, progress, noodleStyle, milkTeaConfig),
    });
  }
  if (recipe.cooking === 'boiling') {
    return Object.freeze({
      sizzleCue: stage === 'start' ? 'broth-simmer-start' : stage === 'progress' ? 'broth-simmer-roll' : 'broth-lift-steam',
      steamCurve: stage === 'ready' ? 'broth-settle' : 'broth-roll',
      aromaNote: cookingAroma(recipe, stage === 'ready' ? recipe.dressing : recipe.cooking, progress, noodleStyle, milkTeaConfig),
    });
  }
  if (recipe.cooking === 'simmering') {
    return Object.freeze({
      sizzleCue: stage === 'start' ? 'sugar-simmer-start' : stage === 'progress' ? 'sugar-simmer-bubble' : 'sugar-glaze-pull',
      steamCurve: stage === 'ready' ? 'sugar-rest' : 'sugar-simmer',
      aromaNote: cookingAroma(recipe, stage === 'ready' ? recipe.dressing : recipe.cooking, progress, noodleStyle, milkTeaConfig),
    });
  }
  if (recipe.cooking === 'braising') {
    return Object.freeze({
      sizzleCue: stage === 'start' ? 'crayfish-braise-start' : stage === 'progress' ? 'crayfish-braise-roll' : 'crayfish-pot-lift',
      steamCurve: stage === 'ready' ? 'spice-rest' : 'spice-braise',
      aromaNote: cookingAroma(recipe, stage === 'ready' ? recipe.dressing : recipe.cooking, progress, noodleStyle, milkTeaConfig),
    });
  }
  const isHot = Boolean(milkTeaConfig?.isHot);
  return Object.freeze({
    sizzleCue: stage === 'start' ? (isHot ? 'tea-steep-start' : 'tea-shake-start')
      : stage === 'progress' ? (isHot ? 'tea-steep-pour' : 'tea-shake-clink')
        : (isHot ? 'tea-warm-ready' : 'tea-chill-ready'),
    steamCurve: stage === 'ready' ? (isHot ? 'tea-warm-rest' : 'tea-chill-rest') : (isHot ? 'tea-warm-steep' : 'tea-ice-shake'),
    aromaNote: cookingAroma(recipe, stage === 'ready' ? recipe.dressing : recipe.cooking, progress, noodleStyle, milkTeaConfig),
  });
}

function validPosition(position) {
  return Number.isFinite(position?.x) && Number.isFinite(position?.z);
}

function inRange(stall, player) {
  return Math.hypot(stall.x - player.x, stall.z - player.z) <= FOOD_PLAY_RADIUS;
}

function freezeItem(item) {
  const base = {
    ...item,
    selections: Object.freeze([...item.selections]),
  };
  if (item.milkTea) {
    base.milkTea = Object.freeze({
      ...item.milkTea,
      toppings: Object.freeze([...item.milkTea.toppings]),
    });
  }
  return Object.freeze(base);
}

function resolveKindFromSpec(spec) {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return null;
  if (typeof spec.interactionKind === 'string' && Object.hasOwn(RECIPES, spec.interactionKind)) {
    return spec.interactionKind;
  }
  const itemId = typeof spec.id === 'string' ? spec.id : (typeof spec.itemId === 'string' ? spec.itemId : null);
  if (itemId && Object.hasOwn(FOOD_ITEM_KINDS, itemId)) {
    return FOOD_ITEM_KINDS[itemId];
  }
  if (spec.milkTea || spec.cupSize || spec.drinkId || spec.cupLabel || spec.sweetness || spec.ice) {
    return 'food-milk-tea';
  }
  return null;
}

function sanitizeSelectionsForRecipe(recipe, spec) {
  const validIds = new Set(recipe.choices.map(choice => choice.id));
  let raw = [];
  if (Array.isArray(spec.selections)) {
    raw = spec.selections;
  } else if (Array.isArray(spec.toppings)) {
    raw = spec.toppings;
  } else if (spec.milkTea && Array.isArray(spec.milkTea.toppings)) {
    raw = spec.milkTea.toppings;
  } else if (typeof spec.flavorId === 'string') {
    raw = [spec.flavorId];
  } else if (spec.flavor && typeof spec.flavor === 'object' && typeof spec.flavor.id === 'string') {
    raw = [spec.flavor.id];
  } else if (typeof spec.glazeId === 'string') {
    raw = [spec.glazeId];
  } else if (typeof spec.toppingId === 'string') {
    raw = [spec.toppingId];
  }
  const filtered = [];
  for (const entry of raw) {
    const id = typeof entry === 'string' ? entry : (entry && typeof entry === 'object' ? entry.id : null);
    if (typeof id === 'string' && validIds.has(id) && !filtered.includes(id)) {
      filtered.push(id);
    }
  }
  if (recipe.dressing === 'topping' || recipe.dressing === 'glazing' || recipe.dressing === 'spicing') {
    return filtered.length ? [filtered[0]] : [];
  }
  if (recipe.dressing === 'toppings') {
    return filtered.slice(0, MAX_MILK_TEA_TOPPINGS);
  }
  return filtered;
}

function buildMilkTeaSipLine(milkTea, sipIndex, totalSips) {
  const isFirst = sipIndex === 0;
  const isLast = sipIndex >= totalSips - 1;
  const sizeMeta = MILK_TEA_SIZES_META[milkTea.cupSize];
  const sugarMeta = MILK_TEA_SWEETNESS_META[milkTea.sweetness];
  const iceMeta = MILK_TEA_ICE_META[milkTea.ice];
  const toppings = milkTea.toppings;
  const drinkTitleZh = milkTea.drinkName || '奶茶';
  const drinkTitleEn = milkTea.drinkName || 'milk tea';

  if (isFirst) {
    const tempZh = milkTea.isHot ? '温热茶香顺着掌心暖上来' : `${iceMeta.labelZh}茶汤清凉入喉`;
    const tempEn = milkTea.isHot ? 'warm tea aroma rises from the cup' : `${iceMeta.labelEn.toLowerCase()} tea cools your throat`;
    return Object.freeze({
      zh: `吸下${sizeMeta.labelZh}${drinkTitleZh}第一口，${tempZh}，${sugarMeta.noteZh}！`,
      en: `First sip of your ${sizeMeta.labelEn.toLowerCase()} ${drinkTitleEn}—${tempEn} with ${sugarMeta.noteEn}!`,
    });
  }
  if (isLast) {
    if (toppings.length) {
      const namesZh = toppings.map(id => MILK_TEA_TOPPINGS_META[id].labelZh).join('和');
      const namesEn = toppings.map(id => MILK_TEA_TOPPINGS_META[id].labelEn).join(' and ');
      return Object.freeze({
        zh: `吸管探到${sizeMeta.labelZh}杯底，连同最后一口茶汤与${namesZh}一起收净，心满意足！`,
        en: `Straw reaches the bottom of the ${sizeMeta.labelEn.toLowerCase()} cup, clearing the final drops and ${namesEn}!`,
      });
    }
    return Object.freeze({
      zh: `吸管探到${sizeMeta.labelZh}杯底收净最后一口${drinkTitleZh}，余韵清甜、干脆收尾！`,
      en: `Final pull clears the ${sizeMeta.labelEn.toLowerCase()} ${drinkTitleEn} cleanly—a crisp, lingering finish!`,
    });
  }
  if (toppings.length) {
    const picked = toppings[(sipIndex - 1) % toppings.length];
    const meta = MILK_TEA_TOPPINGS_META[picked];
    return Object.freeze({
      zh: `喝到中段吸上一口${meta.labelZh}，配着${sugarMeta.labelZh}${iceMeta.labelZh}茶底越嚼越有层次！`,
      en: `Mid-cup brings a chewy pull of ${meta.labelEn.toLowerCase()} alongside the ${sugarMeta.labelEn.toLowerCase()} tea!`,
    });
  }
  return Object.freeze({
    zh: `慢抿一口${sizeMeta.labelZh}${drinkTitleZh}，${sugarMeta.labelZh}配${iceMeta.labelZh}茶韵越喝越顺口。`,
    en: `Mid-cup sip of ${sizeMeta.labelEn.toLowerCase()} ${drinkTitleEn}—${sugarMeta.noteEn} and smooth tea finish.`,
  });
}

function buildReviewDetails(recipe, heldItem) {
  if (recipe.item.id === 'rice-noodles') {
    const bowlNote = describeNoodleBowl(heldItem.noodleStyle, heldItem.selections);
    return {bowlNote, slurpCue: bowlNote.slurpCue};
  }
  if (recipe.item.id === 'sugar-oil-baba') {
    const glazeReview = describeBabaGlaze(heldItem.selections);
    return {glazeReview};
  }
  if (recipe.item.id === 'spicy-crayfish') {
    const crayfishReview = describeCrayfishFlavor(heldItem.selections);
    return {crayfishReview};
  }
  if (recipe.item.id === 'milk-tea') {
    const drinkNote = describeMilkTeaCup(heldItem.milkTea ?? {toppings: heldItem.selections});
    return {drinkNote};
  }
  const flavorReview = describeTofuSeasoning(heldItem.selections);
  return {flavorReview};
}

function buildServeBubble(recipe, heldItem, review) {
  if (recipe.item.id === 'rice-noodles') {
    return Object.freeze({zh: review.bowlNote.zh, en: review.bowlNote.en});
  }
  if (recipe.item.id === 'sugar-oil-baba') {
    return Object.freeze({
      zh: `${recipe.served.zh}${review.glazeReview.zh}`,
      en: `${recipe.served.en} ${review.glazeReview.en}`,
    });
  }
  if (recipe.item.id === 'spicy-crayfish') {
    return Object.freeze({
      zh: `${recipe.served.zh}${review.crayfishReview.zh}`,
      en: `${recipe.served.en} ${review.crayfishReview.en}`,
    });
  }
  if (recipe.item.id === 'milk-tea') {
    return Object.freeze({
      zh: `${recipe.served.zh}${review.drinkNote.zh}`,
      en: `${recipe.served.en} ${review.drinkNote.en}`,
    });
  }
  return Object.freeze({
    zh: `${recipe.served.zh}${review.flavorReview.zh}`,
    en: `${recipe.served.en} ${review.flavorReview.en}`,
  });
}

function buildBiteOutcome(heldItem, heldRecipe, maxBites, biteIndex, remainingBites) {
  const isLastBite = remainingBites === 0;
  const itemId = heldRecipe.item.id;

  if (itemId === 'rice-noodles') {
    const noodleMeta = NOODLE_STYLE_FEEDBACK[heldItem.noodleStyle === 'round' ? 'round' : 'flat'];
    const line = noodleMeta.bites[Math.min(biteIndex, noodleMeta.bites.length - 1)];
    const bowlNote = describeNoodleBowl(heldItem.noodleStyle, heldItem.selections);
    return {
      line,
      puff: 1,
      slurpCue: noodleMeta.slurpCue,
      actionCue: noodleMeta.slurpCue,
      stepKind: isLastBite ? 'finish' : 'slurp',
      extra: {bowlNote},
    };
  }

  if (itemId === 'sugar-oil-baba') {
    const line = isLastBite
      ? heldRecipe.bites[2]
      : heldRecipe.bites[Math.min(biteIndex, 1)];
    const glazeReview = describeBabaGlaze(heldItem.selections);
    const actionCue = isLastBite ? 'baba-sweet-finish' : (biteIndex === 0 ? 'baba-sticky-pull' : 'baba-chewy-core');
    const stepKind = isLastBite ? 'finish' : (biteIndex === 0 ? 'sticky-pull' : 'chew');
    return {
      line,
      puff: 1,
      slurpCue: actionCue,
      actionCue,
      stepKind,
      extra: {glazeReview},
    };
  }

  if (itemId === 'spicy-crayfish') {
    const crayfishReview = describeCrayfishFlavor(heldItem.selections);
    let stepKind;
    let actionCue;
    let line;
    let handsMessy;
    let cleanedUp;
    if (isLastBite) {
      stepKind = 'cleanup';
      actionCue = 'crayfish-cleanup';
      line = heldRecipe.bites[2];
      handsMessy = false;
      cleanedUp = true;
    } else if (biteIndex % 2 === 0) {
      stepKind = 'peel';
      actionCue = 'crayfish-peel';
      line = heldRecipe.bites[0];
      handsMessy = true;
      cleanedUp = false;
    } else {
      stepKind = 'eat';
      actionCue = 'crayfish-eat';
      line = heldRecipe.bites[1];
      handsMessy = true;
      cleanedUp = false;
    }
    return {
      line,
      puff: isLastBite ? 0 : 1,
      slurpCue: actionCue,
      actionCue,
      stepKind,
      extra: {crayfishReview, handsMessy, cleanedUp},
    };
  }

  if (itemId === 'milk-tea') {
    const milkTea = heldItem.milkTea ?? normalizeMilkTeaConfig({toppings: heldItem.selections});
    const drinkNote = describeMilkTeaCup(milkTea);
    const line = buildMilkTeaSipLine(milkTea, biteIndex, maxBites);
    const actionCue = isLastBite ? 'tea-straw-finish' : (milkTea.isHot ? 'tea-warm-sip' : 'tea-iced-sip');
    const stepKind = isLastBite ? 'finish' : (biteIndex === 0 ? 'sip-first' : 'sip');
    return {
      line,
      puff: milkTea.isHot ? 1 : 0,
      slurpCue: actionCue,
      actionCue,
      stepKind,
      extra: {drinkNote},
    };
  }

  const line = heldRecipe.bites[Math.min(biteIndex, heldRecipe.bites.length - 1)];
  const flavorReview = describeTofuSeasoning(heldItem.selections);
  return {
    line,
    puff: 1,
    slurpCue: 'tofu-crisp-crunch',
    actionCue: 'tofu-crisp-crunch',
    stepKind: isLastBite ? 'finish' : 'bite',
    extra: {flavorReview},
  };
}

export function getFoodConsumeAction(heldItem) {
  if (!heldItem || typeof heldItem !== 'object') {
    return Object.freeze({stepKind: 'bite', zh: '恰一口', en: 'Take a bite'});
  }
  const kind = resolveKindFromSpec(heldItem);
  const itemId = kind ? RECIPES[kind].item.id : (typeof heldItem.id === 'string' ? heldItem.id : null);
  if (itemId === 'spicy-crayfish') {
    const maxBites = RECIPES['food-spicy-crayfish'].item.biteCount;
    const remaining = Number.isInteger(heldItem.biteCount) && heldItem.biteCount > 0 ? heldItem.biteCount : maxBites;
    if (remaining <= 1) {
      return Object.freeze({stepKind: 'cleanup', zh: '擦擦手', en: 'Wipe hands'});
    }
    const biteIndex = Math.max(0, maxBites - remaining);
    if (biteIndex % 2 === 0) {
      return Object.freeze({stepKind: 'peel', zh: '剥虾壳', en: 'Peel shell'});
    }
    return Object.freeze({stepKind: 'eat', zh: '吃虾肉', en: 'Eat tail'});
  }
  if (itemId === 'milk-tea') {
    return Object.freeze({stepKind: 'sip', zh: '喝一口', en: 'Take a sip'});
  }
  if (itemId === 'sugar-oil-baba') {
    return Object.freeze({stepKind: 'bite', zh: '咬一口', en: 'Take a bite'});
  }
  if (itemId === 'rice-noodles') {
    return Object.freeze({stepKind: 'slurp', zh: '嗦一口', en: 'Slurp noodles'});
  }
  return Object.freeze({stepKind: 'bite', zh: '恰一口', en: 'Take a bite'});
}

/**
 * Unified Changsha street-food and custom milk-tea state machine.
 *
 * Stall flow: start(spot, player, options) -> update(dtSeconds, player) ->
 * select(id) -> serve().
 * Direct hold / switch / legacy restore: hold(spec) / restore(saved).
 * Consumption & lifecycle: bite() (alias consume()), deliver(recipient, options)
 * (alias handoff()), stow(), interrupt(reason, options), exit(), getState().
 *
 * All snapshots and events passed to onChange(snapshot, event) are frozen.
 * Zero pricing, currency rewards, or forced eating live in this module.
 */
export function createFoodPlay(options = {}) {
  const onChange = typeof options?.onChange === 'function' ? options.onChange : null;
  let stall = null;
  let recipe = null;
  let phase = 'idle';
  let seconds = 0;
  let noodleStyle = null;
  let milkTeaDraft = null;
  let selections = [];
  let held = null;
  let heldRecipe = null;
  let heldMaxBites = 0;
  let heldIntact = false;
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
      effects: recipe ? stallEffects(recipe, phase, progress, noodleStyle, milkTeaDraft) : IDLE_EFFECTS,
    });
  }

  function publish(type, details) {
    state = makeSnapshot();
    onChange?.(state, Object.freeze({type, ...details}));
    return true;
  }

  function resetStallFields() {
    stall = null;
    recipe = null;
    phase = 'idle';
    seconds = 0;
    noodleStyle = null;
    milkTeaDraft = null;
    selections = [];
  }

  function clearHeldFields(nextHeldState) {
    held = null;
    heldRecipe = null;
    heldMaxBites = 0;
    heldIntact = false;
    heldState = nextHeldState;
  }

  function start(spot, player, startOptions = {}) {
    if (phase !== 'idle' && phase !== 'served') return false;
    if (!spot || typeof spot !== 'object' || !player || typeof player !== 'object') return false;
    if (typeof spot.id !== 'string' || !spot.id || !validPosition(spot) || !validPosition(player)
      || !inRange(spot, player) || !Object.hasOwn(RECIPES, spot.interactionKind)) return false;

    const opts = startOptions && typeof startOptions === 'object' && !Array.isArray(startOptions) ? startOptions : {};
    const nextRecipe = RECIPES[spot.interactionKind];
    const noodles = nextRecipe.cooking === 'boiling';
    const isMilkTea = nextRecipe.cooking === 'shaking';

    const style = opts.noodleStyle !== undefined ? opts.noodleStyle : 'flat';
    if (noodles && !NOODLE_STYLES.some(option => option.id === style)) return false;

    let nextMilkTeaDraft = null;
    if (isMilkTea) {
      const rawSize = opts.cupSize ?? opts.size ?? 'medium';
      const rawSweetness = opts.sweetness ?? opts.sugar ?? 'half';
      const rawIce = opts.ice ?? opts.temperature ?? 'less';
      if (typeof rawSize !== 'string' || !Object.hasOwn(MILK_TEA_SIZES_META, rawSize)) return false;
      if (typeof rawSweetness !== 'string' || !Object.hasOwn(MILK_TEA_SWEETNESS_META, rawSweetness)) return false;
      if (typeof rawIce !== 'string' || !Object.hasOwn(MILK_TEA_ICE_META, rawIce)) return false;
      nextMilkTeaDraft = normalizeMilkTeaConfig({
        cupSize: rawSize,
        sweetness: rawSweetness,
        ice: rawIce,
        toppings: [],
        drinkId: opts.drinkId,
        drinkName: opts.drinkName,
        brandId: opts.brandId ?? opts.shopId,
        brandName: opts.brandName,
      });
    }

    const resetStallId = stall?.id !== spot.id ? stall?.id ?? null : null;
    stall = {id: spot.id, interactionKind: spot.interactionKind, x: spot.x, z: spot.z};
    recipe = nextRecipe;
    phase = recipe.cooking;
    seconds = 0;
    noodleStyle = noodles ? style : null;
    milkTeaDraft = nextMilkTeaDraft;
    selections = [];
    const sensory = sensoryForCooking(recipe, 'start', 0, noodleStyle, milkTeaDraft);
    return publish('start', {sound: recipe.sound, resetStallId, sensory});
  }

  function leave(reason) {
    if (!stall) return false;
    const resetStallId = stall.id;
    resetStallFields();
    return publish('exit', {reason, resetStallId});
  }

  function update(dtSeconds, player) {
    if (!stall || !validPosition(player)) return false;
    if (!inRange(stall, player)) return leave('distance');
    if (phase !== recipe.cooking || !Number.isFinite(dtSeconds) || dtSeconds <= 0) return false;
    seconds = Math.min(recipe.seconds, seconds + dtSeconds);
    const progress = seconds / recipe.seconds;
    if (seconds < recipe.seconds) {
      return publish('progress', {
        sensory: sensoryForCooking(recipe, 'progress', progress, noodleStyle, milkTeaDraft),
      });
    }
    phase = recipe.dressing;
    return publish('ready', {
      sensory: sensoryForCooking(recipe, 'ready', 1, noodleStyle, milkTeaDraft),
    });
  }

  function select(id) {
    if (phase !== recipe?.dressing || !recipe.choices.some(choice => choice.id === id)) return false;
    if (phase === 'topping') {
      if (selections[0] === id) return false;
      selections = [id];
      return publish('select', {bowlNote: describeNoodleBowl(noodleStyle, selections)});
    }
    if (phase === 'glazing') {
      if (selections[0] === id) return false;
      selections = [id];
      return publish('select', {glazeReview: describeBabaGlaze(selections)});
    }
    if (phase === 'spicing') {
      if (selections[0] === id) return false;
      selections = [id];
      return publish('select', {crayfishReview: describeCrayfishFlavor(selections)});
    }
    if (phase === 'toppings') {
      if (selections.includes(id)) {
        selections = selections.filter(choice => choice !== id);
      } else {
        if (selections.length >= MAX_MILK_TEA_TOPPINGS) return false;
        selections = [...selections, id];
      }
      milkTeaDraft = normalizeMilkTeaConfig({...milkTeaDraft, toppings: selections});
      return publish('select', {drinkNote: describeMilkTeaCup(milkTeaDraft)});
    }
    selections = selections.includes(id) ? selections.filter(choice => choice !== id) : [...selections, id];
    return publish('select', {flavorReview: describeTofuSeasoning(selections)});
  }

  function serve() {
    if (phase !== recipe?.dressing) return false;
    const isMilkTea = recipe.item.id === 'milk-tea';
    const milkTea = isMilkTea ? normalizeMilkTeaConfig({...milkTeaDraft, toppings: selections}) : null;
    const maxBites = isMilkTea ? milkTea.sipCount : recipe.item.biteCount;
    const steam = isMilkTea ? (milkTea.isHot ? 1 : 0) : 1;
    const baseItem = {
      ...recipe.item,
      biteCount: maxBites,
      steam,
      noodleStyle,
      selections,
      intact: true,
      partiallyConsumed: false,
    };
    if (isMilkTea) baseItem.milkTea = milkTea;

    held = freezeItem(baseItem);
    heldRecipe = recipe;
    heldMaxBites = maxBites;
    heldIntact = true;
    heldState = 'held';
    phase = 'served';

    const review = buildReviewDetails(heldRecipe, held);
    const bubble = buildServeBubble(heldRecipe, held, review);
    return publish('serve', {bubble, ...review});
  }

  function normalizeHeldPayload(spec, {allowZeroToClear = false, forcePartiallyConsumed = false} = {}) {
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return {ok: false};
    const kind = resolveKindFromSpec(spec);
    if (!kind) return {ok: false};
    const targetRecipe = RECIPES[kind];
    const isNoodles = targetRecipe.item.id === 'rice-noodles';
    const isMilkTea = targetRecipe.item.id === 'milk-tea';

    let resolvedNoodleStyle = null;
    if (isNoodles) {
      const candidateStyle = spec.noodleStyle ?? 'flat';
      if (typeof candidateStyle !== 'string' || !NOODLE_STYLES.some(option => option.id === candidateStyle)) {
        return {ok: false};
      }
      resolvedNoodleStyle = candidateStyle;
    }

    const sanitizedSelections = sanitizeSelectionsForRecipe(targetRecipe, spec);
    let milkTea = null;
    if (isMilkTea) {
      const rawSize = spec.milkTea?.cupSize ?? spec.cupSize ?? spec.size ?? spec.sizeId;
      const rawSweetness = spec.milkTea?.sweetness ?? spec.sweetness ?? spec.sugar ?? spec.sugarId;
      const rawIce = spec.milkTea?.ice ?? spec.ice ?? spec.temperature ?? spec.iceId;
      if (rawSize !== undefined && (typeof rawSize !== 'string' || !Object.hasOwn(MILK_TEA_SIZES_META, rawSize))) return {ok: false};
      if (rawSweetness !== undefined && (typeof rawSweetness !== 'string' || !Object.hasOwn(MILK_TEA_SWEETNESS_META, rawSweetness))) return {ok: false};
      if (rawIce !== undefined && (typeof rawIce !== 'string' || !Object.hasOwn(MILK_TEA_ICE_META, rawIce))) return {ok: false};
      milkTea = normalizeMilkTeaConfig(spec, sanitizedSelections);
    }

    const defaultMaxBites = isMilkTea ? milkTea.sipCount : targetRecipe.item.biteCount;
    let biteCount = defaultMaxBites;
    if (spec.biteCount !== undefined) {
      if (typeof spec.biteCount !== 'number' || !Number.isInteger(spec.biteCount)) return {ok: false};
      if (spec.biteCount === 0 && allowZeroToClear) {
        return {ok: true, cleared: true};
      }
      if (spec.biteCount < 1 || spec.biteCount > defaultMaxBites) return {ok: false};
      biteCount = spec.biteCount;
    }

    const consumedCount = Number.isFinite(spec.consumedCount) ? spec.consumedCount : 0;
    const intact = Boolean(
      biteCount === defaultMaxBites
      && !spec.partiallyConsumed
      && !forcePartiallyConsumed
      && spec.intact !== false
      && consumedCount <= 0,
    );
    const partiallyConsumed = !intact;
    const steam = isMilkTea
      ? (milkTea.isHot ? biteCount / defaultMaxBites : 0)
      : biteCount / defaultMaxBites;

    const itemData = {
      ...targetRecipe.item,
      biteCount,
      steam,
      noodleStyle: resolvedNoodleStyle,
      selections: isMilkTea ? [...milkTea.toppings] : sanitizedSelections,
      intact,
      partiallyConsumed,
    };
    if (isMilkTea) itemData.milkTea = milkTea;
    if (spec.kind === 'night-market') {
      // Keep the paid portion and its origin through bites, delivery and save/load.
      Object.assign(itemData, {
        kind: spec.kind, stallId: spec.stallId === undefined ? 'pozi-tofu' : spec.stallId,
        stallName: spec.stallName, portionId: spec.portionId, portionName: spec.portionName,
        spiceId: spec.spiceId, spiceName: spec.spiceName, mealLabel: spec.mealLabel,
        priceYuan: spec.priceYuan, ticketId: spec.ticketId, operationId: spec.operationId,
      });
    }

    return {
      ok: true,
      cleared: false,
      recipe: targetRecipe,
      item: freezeItem(itemData),
      maxBites: defaultMaxBites,
      intact,
      heldState: intact ? 'held' : (biteCount === 1 ? 'last-bite' : 'eating'),
    };
  }

  function hold(spec) {
    const normalized = normalizeHeldPayload(spec, {allowZeroToClear: false});
    if (!normalized.ok) return false;
    const replacedItem = held;
    held = normalized.item;
    heldRecipe = normalized.recipe;
    heldMaxBites = normalized.maxBites;
    heldIntact = normalized.intact;
    heldState = normalized.heldState;

    const review = buildReviewDetails(heldRecipe, held);
    const bubble = buildServeBubble(heldRecipe, held, review);
    return publish('hold', {
      heldVisual: held.heldVisual,
      item: held,
      replacedItem,
      interrupted: Boolean(replacedItem),
      intact: heldIntact,
      bubble,
      ...review,
    });
  }

  function restore(saved) {
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return false;
    const payload = Object.hasOwn(saved, 'held') ? saved.held : saved;
    if (payload === null) {
      if (!held && heldState === 'none') return false;
      clearHeldFields('none');
      return publish('restore', {
        heldVisual: null,
        item: null,
        remainingBites: 0,
        intact: false,
        heldState: 'none',
      });
    }
    const savedMarkedConsumed = saved.heldState === 'eating' || saved.heldState === 'last-bite';
    const normalized = normalizeHeldPayload(payload, {
      allowZeroToClear: true,
      forcePartiallyConsumed: savedMarkedConsumed,
    });
    if (!normalized.ok) return false;
    if (normalized.cleared) {
      if (!held && heldState === 'none') return false;
      clearHeldFields('none');
      return publish('restore', {
        heldVisual: null,
        item: null,
        remainingBites: 0,
        intact: false,
        heldState: 'none',
      });
    }
    held = normalized.item;
    heldRecipe = normalized.recipe;
    heldMaxBites = normalized.maxBites;
    heldIntact = normalized.intact;
    heldState = normalized.heldState;
    return publish('restore', {
      heldVisual: held.heldVisual,
      item: held,
      remainingBites: held.biteCount,
      intact: heldIntact,
      heldState,
    });
  }

  function bite() {
    if (!held || !heldRecipe) return false;
    const maxBites = heldMaxBites || heldRecipe.item.biteCount;
    const biteIndex = Math.max(0, maxBites - held.biteCount);
    const biteCount = held.biteCount - 1;
    const heldVisual = held.heldVisual;
    const isLastBite = biteCount === 0;
    const outcome = buildBiteOutcome(held, heldRecipe, maxBites, biteIndex, biteCount);

    const nextSteam = held.milkTea && !held.milkTea.isHot ? 0 : biteCount / maxBites;
    held = biteCount > 0
      ? freezeItem({...held, biteCount, steam: nextSteam, intact: false, partiallyConsumed: true})
      : null;
    if (!held) {
      clearHeldFields('finished');
    } else {
      heldIntact = false;
      heldState = biteCount === 1 ? 'last-bite' : 'eating';
    }

    const details = {
      bubble: Object.freeze({...outcome.line}),
      puff: outcome.puff,
      heldVisual,
      remainingBites: biteCount,
      isLastBite,
      slurpCue: outcome.slurpCue,
      actionCue: outcome.actionCue,
      stepKind: outcome.stepKind,
      ...outcome.extra,
    };
    return publish('bite', details);
  }

  function deliver(recipient = null, deliverOptions = {}) {
    if (!held || !heldRecipe) return false;
    // Delivering/handing off is strictly mutually exclusive with taking bites or holding partially consumed food.
    const maxBites = heldMaxBites || heldRecipe.item.biteCount;
    if (!heldIntact || held.intact === false || held.partiallyConsumed || held.biteCount < maxBites) return false;
    const opts = deliverOptions && typeof deliverOptions === 'object' ? deliverOptions : {};
    const recipientId = typeof recipient === 'string' ? recipient : recipient?.id ?? null;
    if (recipient?.consent === false || opts.consent === false) return false;
    if (held.kind === 'night-market' && (
      typeof recipientId !== 'string' || !recipientId.trim() ||
      (recipient?.consent !== true && opts.consent !== true)
    )) return false;
    const player = opts.player ?? null;
    const maxDistance = opts.maxDistance === undefined ? FOOD_PLAY_RADIUS : opts.maxDistance;
    if (player && validPosition(recipient)) {
      if (!validPosition(player) || !Number.isFinite(maxDistance) || maxDistance < 0) return false;
      if (Math.hypot(recipient.x - player.x, recipient.z - player.z) > maxDistance) return false;
    }
    const deliveredItem = held;
    const deliveredRecipe = heldRecipe;
    clearHeldFields('delivered');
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
    clearHeldFields('stowed');
    return publish('stow', {
      stowedItem,
      heldVisual: stowedItem.heldVisual,
      bubble: Object.freeze({...stowedRecipe.stowed}),
    });
  }

  function interrupt(reason = 'manual', interruptOptions = {}) {
    const opts = interruptOptions && typeof interruptOptions === 'object' && !Array.isArray(interruptOptions)
      ? interruptOptions : {};
    const clearStall = opts.clearStall !== false;
    const clearHeld = opts.clearHeld !== false;
    const hasStall = clearStall && Boolean(stall);
    const hasHeld = clearHeld && Boolean(held);
    if (!hasStall && !hasHeld) return false;

    const normalizedReason = typeof reason === 'string' && reason.trim() ? reason.trim() : 'manual';
    const resetStallId = hasStall ? stall.id : null;
    const interruptedItem = hasHeld ? held : null;
    const maxBites = hasHeld ? (heldMaxBites || heldRecipe?.item.biteCount || 0) : 0;
    const wasPartiallyConsumed = hasHeld
      ? (!heldIntact || interruptedItem.intact === false || Boolean(interruptedItem.partiallyConsumed) || interruptedItem.biteCount < maxBites)
      : false;
    const remainingBites = hasHeld ? interruptedItem.biteCount : 0;

    if (hasStall) resetStallFields();
    if (hasHeld) clearHeldFields('interrupted');

    return publish('interrupt', {
      reason: normalizedReason,
      resetStallId,
      interruptedItem,
      heldVisual: interruptedItem?.heldVisual ?? null,
      wasPartiallyConsumed,
      remainingBites,
    });
  }

  return {
    start,
    update,
    select,
    serve,
    hold,
    restore,
    exit: () => leave('manual'),
    interrupt,
    bite,
    consume: bite,
    deliver,
    handoff: deliver,
    stow,
    getState: () => state,
  };
}
