import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  foodCounter,
  getMilkTeaProfile,
  isNearFoodCounter,
  isNearMilkTeaShop,
  menuLabel,
  menuOptions,
  menuSelection,
  MILK_TEA_BRANDS,
  MILK_TEA_ICE,
  MILK_TEA_PROFILES,
  MILK_TEA_SIZES,
  MILK_TEA_SWEETNESS,
  MILK_TEA_TOPPINGS,
  milkTeaIceChoices,
  quoteMilkTeaOrder,
} from '../src/changsha-milktea.mjs';
import {
  createNoodleShopShift,
  isNearNoodleShop,
  NOODLE_HEAT,
  NOODLE_HEAT_PROFILES,
  NOODLE_SHOPS,
  NOODLE_STATION_FEEDBACK,
  NOODLE_STATIONS,
  NOODLE_STYLE_PROFILES,
  noodleEventIdOK,
  quoteNoodleBowl,
  readNoodleReceipt,
} from '../src/noodle-shop.mjs';
import {
  createFoodPlay,
  describeNoodleBowl,
  describeTofuSeasoning,
} from '../src/food-play.mjs';

const { spots } = JSON.parse(readFileSync(new URL('../data/street-life.json', import.meta.url), 'utf8'));
const tofuSpot = spots.find(spot => spot.interactionKind === 'food-stinky-tofu');
const noodleSpot = spots.find(spot => spot.interactionKind === 'food-noodles');
const at = spot => ({ x: spot.x, z: spot.z });

test('all 12 tea drinks expose complete flavor metadata and preserve 1:1 Changsha pricing across sizes, ice and toppings', () => {
  const allDrinks = MILK_TEA_BRANDS.flatMap(shop => Object.values(shop.drinks).map(drink => ({ shop, drink })));
  assert.equal(allDrinks.length, 12);
  assert.equal(Object.keys(MILK_TEA_PROFILES).length, 12);

  for (const { shop, drink } of allDrinks) {
    const profile = getMilkTeaProfile(drink.id);
    assert.ok(profile, `missing profile for ${drink.id}`);
    assert.equal(profile.shopId, shop.id);
    assert.ok(profile.teaBase.length > 0);
    assert.ok(Array.isArray(profile.flavorTags) && profile.flavorTags.length >= 2);
    assert.equal(typeof profile.hasDairy, 'boolean');
    assert.equal(typeof profile.hasNuts, 'boolean');
    assert.ok(['none', 'low', 'medium', 'high'].includes(profile.caffeineLevel));
    assert.ok(Object.hasOwn(MILK_TEA_SWEETNESS, profile.recommendedSweetness));
    assert.ok(milkTeaIceChoices(drink.id).includes(profile.recommendedIce));

    for (const size of Object.values(MILK_TEA_SIZES)) {
      for (const ice of milkTeaIceChoices(drink.id)) {
        const toppings = ['pecan', 'cheese-foam'];
        const quote = quoteMilkTeaOrder({
          drinkId: drink.id,
          size: size.id,
          sweetness: profile.recommendedSweetness,
          ice,
          toppings,
        });
        const expected = drink.price + size.price + MILK_TEA_TOPPINGS.pecan.price + MILK_TEA_TOPPINGS['cheese-foam'].price;
        assert.equal(quote.ok, true);
        assert.equal(quote.amount, expected);
        assert.equal(quote.priceYuan, expected);
        assert.equal(Number.isInteger(quote.priceYuan), true);
        assert.equal(quote.effect.flavorProfile.hasNuts, true);
        assert.equal(quote.effect.flavorProfile.hasDairy, true);
        assert.ok(quote.effect.flavorProfile.allergenNotes.includes('含坚果'));
        assert.ok(quote.effect.flavorProfile.allergenNotes.includes('含乳制品'));
      }
    }
  }
  assert.equal(getMilkTeaProfile('unknown-drink'), null);
});

test('milk tea effect adapts sensory notes and boosts to weather and timeBand without altering priceYuan', () => {
  const baseHot = quoteMilkTeaOrder({
    drinkId: 'taro-milk',
    size: 'medium',
    sweetness: 'half',
    ice: 'hot',
  });
  const rainyNightHot = quoteMilkTeaOrder({
    drinkId: 'taro-milk',
    size: 'medium',
    sweetness: 'half',
    ice: 'hot',
    pricingContext: { weather: 'rainy', timeBand: 'night' },
  });
  assert.equal(rainyNightHot.priceYuan, baseHot.priceYuan);
  assert.equal(rainyNightHot.priceYuan, 17);
  assert.equal(rainyNightHot.effect.weatherFit, 'cozy');
  assert.ok(rainyNightHot.effect.walkSpeedBoost > baseHot.effect.walkSpeedBoost);
  assert.ok(rainyNightHot.effect.durationSec > baseHot.effect.durationSec);
  assert.match(rainyNightHot.effect.sensoryNote, /雨天/);
  assert.match(rainyNightHot.effect.timeBandNote, /咖啡因|好睡/);
  assert.equal(rainyNightHot.effect.flavorProfile.isSignatureMatch, true);

  const baseLemon = quoteMilkTeaOrder({
    drinkId: 'dancong-lemon',
    size: 'large',
    sweetness: 'half',
    ice: 'normal',
  });
  const hotNoonLemon = quoteMilkTeaOrder({
    drinkId: 'dancong-lemon',
    size: 'large',
    sweetness: 'half',
    ice: 'normal',
    pricingContext: { weather: 'hot', timeBand: 'noon' },
  });
  assert.equal(hotNoonLemon.priceYuan, baseLemon.priceYuan);
  assert.equal(hotNoonLemon.priceYuan, 17);
  assert.equal(hotNoonLemon.effect.weatherFit, 'refreshing');
  assert.ok(hotNoonLemon.effect.walkSpeedBoost > baseLemon.effect.walkSpeedBoost);
  assert.ok(hotNoonLemon.effect.durationSec > baseLemon.effect.durationSec);
  assert.match(hotNoonLemon.effect.moodNote, /烈日|带风/);
  assert.match(hotNoonLemon.effect.timeBandNote, /正午/);
});

test('noodle bowl differentiates flat vs round texture and four heat levels while keeping 1:1 prices', () => {
  assert.notEqual(NOODLE_STYLE_PROFILES.flat.texture, NOODLE_STYLE_PROFILES.round.texture);
  assert.equal(NOODLE_STYLE_PROFILES.flat.slurpPace, 'gentle');
  assert.equal(NOODLE_STYLE_PROFILES.round.slurpPace, 'brisk');

  const heatKeys = Object.keys(NOODLE_HEAT);
  assert.deepEqual(heatKeys, ['none', 'mild', 'medium', 'changsha-hot']);
  const quotes = heatKeys.map(heat => quoteNoodleBowl({
    noodle: heat === 'changsha-hot' ? 'round' : 'flat',
    main: 'chili-pork',
    heat,
    sides: ['sour-beans', 'chopped-chili'],
    extras: heat === 'changsha-hot' ? ['dry-mix'] : [],
  }));

  assert.deepEqual(quotes.map(q => q.effect.sweatLevel), [0, 1, 2, 3]);
  assert.deepEqual(quotes.map(q => q.effect.warmthLevel), [1, 2, 3, 4]);
  assert.deepEqual(quotes.map(q => q.priceYuan), [16, 16, 16, 17]);
  assert.equal(quotes[0].effect.textureProfile.id, 'flat');
  assert.equal(quotes[3].effect.textureProfile.id, 'round');
  assert.equal(quotes[3].effect.isDryMix, true);
  assert.match(quotes[0].effect.sensoryNote, /扁粉|挂汤/);
  assert.match(quotes[3].effect.sensoryNote, /圆粉|干捞/);
  assert.match(quotes[3].effect.moodNote, /额头冒汗/);
  for (const key of heatKeys) {
    assert.ok(NOODLE_HEAT_PROFILES[key].sensation.length > 0);
  }
});

test('noodle shop 4-station solo and lan-coop shifts emit station feedback and preserve 8-field receipt validation', () => {
  const soloShift = createNoodleShopShift({ mode: 'solo', shopId: NOODLE_SHOPS[0].id, participants: ['chef1'] });
  const { order: soloOrder } = soloShift.spawnOrder(0);
  const soloSteps = NOODLE_STATIONS.map(station => soloShift.advanceStep(soloOrder.id, station, 'chef1'));

  assert.deepEqual(soloSteps.map(step => step.feedback.station), NOODLE_STATIONS);
  assert.deepEqual(soloSteps.map(step => step.feedback.stepIndex), [1, 2, 3, 4]);
  assert.deepEqual(soloSteps.map(step => step.feedback.cue), NOODLE_STATIONS.map(s => NOODLE_STATION_FEEDBACK[s].cue));
  for (const step of soloSteps) {
    assert.equal(step.ok, true);
    assert.equal(step.feedback.totalSteps, 4);
    assert.ok(step.feedback.prompt.length >= 10);
  }
  const soloReceipt = soloSteps.at(-1).event.receipts[0];
  assert.equal(Object.keys(soloReceipt).length, 8);
  assert.deepEqual(readNoodleReceipt(soloReceipt), soloReceipt);
  assert.equal(soloReceipt.amount, 4);
  assert.equal(soloReceipt.provenance, 'solo');

  const coopShift = createNoodleShopShift({ mode: 'lan-coop', shopId: NOODLE_SHOPS[1].id, participants: ['p1', 'p2'] });
  const { order: coopOrder } = coopShift.spawnOrder(5); // round noodle
  const s1 = coopShift.advanceStep(coopOrder.id, 'order', 'p1');
  const s2 = coopShift.advanceStep(coopOrder.id, 'boil', 'p2');
  const s3 = coopShift.advanceStep(coopOrder.id, 'top', 'p1');
  const s4 = coopShift.advanceStep(coopOrder.id, 'serve', 'p2');
  assert.match(s2.feedback.prompt, /圆粉/);
  assert.match(s4.feedback.prompt, /趁热嗦/);
  const receipts = s4.event.receipts;
  assert.equal(receipts.length, 2);
  assert.equal(receipts.reduce((sum, r) => sum + r.amount, 0), 5);
  for (const receipt of receipts) {
    assert.equal(Object.keys(receipt).length, 8);
    assert.deepEqual(readNoodleReceipt(receipt), receipt);
  }
  assert.equal(readNoodleReceipt({ ...receipts[0], extra: true }), null);
});

test('stinky tofu exposes sizzle curve and distinct reviews for all 8 seasoning combinations', () => {
  const combos = [
    [],
    ['garlic-water'],
    ['chili'],
    ['cilantro'],
    ['garlic-water', 'chili'],
    ['garlic-water', 'cilantro'],
    ['chili', 'cilantro'],
    ['garlic-water', 'chili', 'cilantro'],
  ];
  const ids = new Set();
  const texts = new Set();
  for (const combo of combos) {
    const review = describeTofuSeasoning(combo);
    assert.ok(review.zh.length > 0 && review.en.length > 0);
    ids.add(review.id);
    texts.add(review.zh);
  }
  assert.equal(ids.size, 8);
  assert.equal(texts.size, 8);
  assert.equal(describeTofuSeasoning(['chili', 'garlic-water']).id, describeTofuSeasoning(['garlic-water', 'chili']).id);

  const events = [];
  const play = createFoodPlay({ onChange: (state, event) => events.push({ state, event }) });
  assert.equal(play.start(tofuSpot, at(tofuSpot)), true);
  assert.equal(play.getState().effects.steamCurve, 'oil-sizzle');
  assert.ok(play.getState().effects.sizzleLevel > 0);
  assert.equal(events.at(-1).event.sensory.sizzleCue, 'oil-sizzle-start');

  play.update(1.5, at(tofuSpot));
  assert.equal(events.at(-1).event.sensory.sizzleCue, 'oil-sizzle-crackle');
  assert.ok(play.getState().effects.sizzleLevel > 0.5);

  play.update(1.5, at(tofuSpot));
  assert.equal(play.getState().phase, 'seasoning');
  assert.equal(play.getState().effects.bubbleRate, 0);
  assert.equal(events.at(-1).event.sensory.sizzleCue, 'oil-drain-crisp');

  play.select('garlic-water');
  play.select('chili');
  play.select('cilantro');
  assert.equal(events.at(-1).event.flavorReview.id, 'chili+cilantro+garlic-water');

  play.serve();
  assert.equal(events.at(-1).event.flavorReview.id, 'chili+cilantro+garlic-water');
  assert.match(events.at(-1).event.bubble.zh, /坡子街黄金满配/);

  play.bite();
  assert.equal(events.at(-1).event.slurpCue, 'tofu-crisp-crunch');
  assert.equal(events.at(-1).event.flavorReview.id, 'chili+cilantro+garlic-water');
});

test('changsha noodles track broth steam curve and distinct flat vs round bowl and bite feedback', () => {
  const flatSummary = describeNoodleBowl('flat', ['chili-pork']);
  const roundSummary = describeNoodleBowl('round', ['pickled-long-beans']);
  assert.notEqual(flatSummary.zh, roundSummary.zh);
  assert.equal(flatSummary.slurpCue, 'flat-glaze-slurp');
  assert.equal(roundSummary.slurpCue, 'round-snappy-slurp');

  const collected = {};
  for (const style of ['flat', 'round']) {
    const events = [];
    const play = createFoodPlay({ onChange: (state, event) => events.push({ state, event }) });
    assert.equal(play.start(noodleSpot, at(noodleSpot), { noodleStyle: style }), true);
    const s0 = play.getState().effects.steam;
    assert.equal(play.getState().effects.steamCurve, 'broth-roll');

    play.update(1, at(noodleSpot));
    const sHalf = play.getState().effects.steam;
    assert.ok(sHalf > s0);
    // Non-linear sine broth curve rises faster in the first half than a linear ramp (0.71)
    assert.ok(sHalf > 0.8);

    play.update(1, at(noodleSpot));
    assert.equal(play.getState().phase, 'topping');
    assert.equal(play.getState().effects.steamCurve, 'broth-settle');
    assert.equal(play.getState().effects.bubbleRate, 0);

    play.select(style === 'flat' ? 'chili-pork' : 'shredded-pork');
    assert.equal(events.at(-1).event.bowlNote.noodleStyle, style);

    play.serve();
    const serveEvent = events.at(-1).event;
    assert.equal(serveEvent.bowlNote.noodleStyle, style);

    const biteLines = [];
    for (let i = 0; i < 3; i++) {
      assert.equal(play.bite(), true);
      const biteEvent = events.at(-1).event;
      assert.equal(biteEvent.slurpCue, style === 'flat' ? 'flat-glaze-slurp' : 'round-snappy-slurp');
      biteLines.push(biteEvent.bubble.zh);
    }
    assert.equal(new Set(biteLines).size, 3);
    assert.equal(play.getState().heldState, 'finished');
    collected[style] = { serveZh: serveEvent.bubble.zh, biteLines };
  }

  assert.notEqual(collected.flat.serveZh, collected.round.serveZh);
  assert.notEqual(collected.flat.biteLines[0], collected.round.biteLines[0]);
});

test('all exported food helpers handle null, non-object and invalid inputs without throwing TypeError', () => {
  // 1. food-play.mjs: describeTofuSeasoning, describeNoodleBowl, createFoodPlay and instance methods
  for (const bad of [null, undefined, 123, 'chili', {}, [null, 42]]) {
    const review = describeTofuSeasoning(bad);
    assert.equal(review.id, 'plain');
    assert.ok(review.zh.length > 0 && review.en.length > 0);
  }
  assert.equal(describeNoodleBowl('flat', null).toppingId, 'plain');
  assert.equal(describeNoodleBowl('flat', null).noodleStyle, 'flat');
  assert.equal(describeNoodleBowl(null, null).noodleStyle, 'flat');
  assert.equal(describeNoodleBowl('round', {}).noodleStyle, 'round');
  assert.equal(describeNoodleBowl('round', [null]).toppingId, 'plain');

  const nullPlay = createFoodPlay(null);
  assert.equal(nullPlay.getState().phase, 'idle');
  assert.equal(nullPlay.start(null, null, null), false);
  assert.equal(nullPlay.start(noodleSpot, at(noodleSpot), null), true);
  assert.equal(nullPlay.update(1, null), false);
  assert.equal(nullPlay.select(null), false);
  assert.equal(nullPlay.update(2, at(noodleSpot)), true);
  assert.equal(nullPlay.serve(), true);
  assert.equal(nullPlay.deliver(null, null), true);

  const badCbPlay = createFoodPlay({ onChange: 'not-a-function' });
  assert.equal(badCbPlay.start(tofuSpot, at(tofuSpot), null), true);

  // 2. changsha-milktea.mjs: quoteMilkTeaOrder and all exported helpers
  for (const badOrder of [null, 123, 'orchid-latte', [], { drinkId: null }, { drinkId: 'orchid-latte', toppings: null }]) {
    assert.deepEqual(quoteMilkTeaOrder(badOrder), { ok: false, code: 'INVALID_FOOD_ORDER' });
  }
  const teaWithBadCtx = quoteMilkTeaOrder({ drinkId: 'orchid-latte', pricingContext: 'invalid-ctx' });
  assert.equal(teaWithBadCtx.ok, true);
  assert.equal(teaWithBadCtx.priceYuan, 17);
  assert.equal(typeof teaWithBadCtx.label(null), 'string');

  assert.deepEqual(menuOptions(null), {});
  assert.deepEqual(Object.keys(menuOptions([null, [123, 'bad'], ['ok', 'OK', 5, null]])), ['ok']);
  assert.equal(foodCounter(null, 'x'), null);
  assert.equal(foodCounter('non-existent', 'x'), null);
  assert.equal(isNearFoodCounter(null, null), false);
  assert.equal(isNearFoodCounter({ x: 0, z: 0 }, { x: NaN, z: 0, radiusMeters: 5 }), false);
  assert.equal(isNearMilkTeaShop(null, null), false);
  assert.equal(menuSelection(null, ['medium']), null);
  assert.equal(menuSelection(MILK_TEA_SIZES, null), null);
  assert.equal(getMilkTeaProfile(null), null);
  assert.deepEqual(milkTeaIceChoices(null), Object.keys(MILK_TEA_ICE));
  assert.equal(menuLabel(null, null, null, null), '（）');

  // 3. noodle-shop.mjs: quoteNoodleBowl, readNoodleReceipt, createNoodleShopShift and all exported helpers
  for (const badOrder of [null, 123, 'flat', [], { sides: null }, { extras: null }, { noodle: null }]) {
    assert.deepEqual(quoteNoodleBowl(badOrder), { ok: false, code: 'INVALID_FOOD_ORDER' });
  }
  const noodleWithBadCtx = quoteNoodleBowl({ main: 'shredded-pork', pricingContext: 'invalid-ctx' });
  assert.equal(noodleWithBadCtx.ok, true);
  assert.equal(noodleWithBadCtx.priceYuan, 12);
  assert.equal(typeof noodleWithBadCtx.label(null), 'string');

  assert.equal(noodleEventIdOK(null), false);
  assert.equal(isNearNoodleShop(null, null), false);
  assert.equal(readNoodleReceipt(null), null);
  assert.equal(readNoodleReceipt([]), null);
  assert.deepEqual(createNoodleShopShift(null), { ok: false, code: 'INVALID_NOODLE_SHIFT' });
  assert.deepEqual(createNoodleShopShift([]), { ok: false, code: 'INVALID_NOODLE_SHIFT' });
  assert.deepEqual(createNoodleShopShift({}), { ok: false, code: 'INVALID_NOODLE_SHIFT' });
  assert.deepEqual(createNoodleShopShift({ mode: 'solo', participants: null }), { ok: false, code: 'INVALID_NOODLE_SHIFT' });

  const shift = createNoodleShopShift({ mode: 'solo', shopId: NOODLE_SHOPS[0].id, participants: ['chef1'] });
  assert.deepEqual(shift.spawnOrder(null), { ok: false, code: 'INVALID_FOOD_ORDER' });
  assert.deepEqual(shift.lockStation(null, null), { ok: false, code: 'NOODLE_ACTOR_REQUIRED' });
  assert.equal(shift.releaseStation(null, null), false);
  assert.equal(shift.addParticipant(null), false);
  assert.equal(shift.removeParticipant(null), false);
  assert.deepEqual(shift.advanceStep(null, null, null), { ok: false, code: 'NOODLE_ACTOR_REQUIRED' });
});
