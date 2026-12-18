import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDrinkOrderTicket,
  buildMilkTeaFoodSpec,
  evaluateSipExperience,
  getMilkTeaProfile,
  MILK_TEA_BRANDS,
  MILK_TEA_ICE,
  MILK_TEA_SIZES,
  MILK_TEA_SWEETNESS,
  MILK_TEA_TOPPINGS,
  milkTeaIceChoices,
  quoteMilkTeaOrder,
} from '../src/changsha-milktea.mjs';

const BANNED_WORDING = /打卡|明信片|印章|摆拍|教程|新手引导|签到|体力/;

test('buildDrinkOrderTicket formats authentic Changsha pickup tickets with bilingual labels and 1:1 prices', () => {
  const ticket = buildDrinkOrderTicket({
    drinkId: 'orchid-latte',
    brand: 'youlan',
    ice: 'no-ice',
    sugar: 'three',
    toppings: ['pecan'],
    storeDistrict: '五一广场',
    queueNumber: 38,
    hour: 20,
    weather: 'clear',
  });

  assert.equal(ticket.queueNumber, 'A038');
  assert.equal(ticket.queueSeq, 38);
  assert.equal(ticket.brandId, 'youlan');
  assert.equal(ticket.brandName, '幽兰茶局');
  assert.equal(ticket.brandNameEn, 'Orchid Tea House');
  assert.equal(ticket.customLabel, '去冰·三分糖·碧根果奶油顶');
  assert.equal(ticket.customLabelEn, 'No Ice · 30% Sugar · Pecan Cream Snowcap');
  assert.equal(ticket.storeTitle, '幽兰茶局（五一广场店）');
  assert.equal(ticket.storeTitleEn, 'Orchid Tea House (Wuyi Square)');
  assert.equal(ticket.priceYuan, quoteMilkTeaOrder({
    drinkId: 'orchid-latte',
    size: 'medium',
    sweetness: 'three',
    ice: 'no-ice',
    toppings: ['pecan'],
  }).priceYuan);
  assert.equal(ticket.priceYuan, 20);
  assert.ok(ticket.storeHint.length > 0 && ticket.storeHintEn.length > 0);
  assert.equal(ticket.ticketLines.length, 5);
  assert.equal(ticket.ticketLinesEn.length, 5);
  assert.match(ticket.ticketLines[0], /A038/);
  assert.match(ticket.ticketLinesEn[0], /A038/);

  // Brand-specific queue prefixes and custom string codes
  const lemonTicket = buildDrinkOrderTicket({ brand: 'orange-isle', queueNumber: 7, hour: 14, weather: 'hot' });
  assert.equal(lemonTicket.queueNumber, 'B007');
  assert.equal(lemonTicket.drinkId, 'dancong-lemon');
  assert.match(lemonTicket.storeHint, /柠檬|摇匀/);
  assert.match(lemonTicket.storeHint, /纸巾|水珠/);

  const sweetTicket = buildDrinkOrderTicket({ brand: '坡子街糖水铺', drinkId: 'taro-milk', ice: 'hot', queueNumber: 'c12', hour: 21, weather: 'rainy' });
  assert.equal(sweetTicket.queueNumber, 'C012');
  assert.equal(sweetTicket.brandId, 'pozi-sweets');
  assert.match(sweetTicket.storeHint, /杯套|暖手/);
  assert.match(sweetTicket.storeHintEn, /sleeve|warm/i);
});

test('buildDrinkOrderTicket wait time reflects Changsha district rush hours and prep complexity', () => {
  const wuyiPeak = buildDrinkOrderTicket({
    drinkId: 'orchid-latte',
    storeDistrict: '五一广场',
    toppings: ['pecan', 'crystal-boba'],
    hour: 20,
    weather: 'clear',
  });
  const waterfrontMorning = buildDrinkOrderTicket({
    drinkId: 'oolong-milk',
    storeDistrict: '湘江风光带',
    toppings: [],
    hour: 8,
    weather: 'clear',
  });
  const rainyPeak = buildDrinkOrderTicket({
    drinkId: 'orchid-latte',
    storeDistrict: '五一广场',
    toppings: ['pecan', 'crystal-boba'],
    hour: 20,
    weather: 'rainy',
  });

  assert.ok(wuyiPeak.estimatedWaitSec > waterfrontMorning.estimatedWaitSec + 30);
  assert.ok(['busy', 'peak'].includes(wuyiPeak.crowdLevel));
  assert.equal(waterfrontMorning.crowdLevel, 'quiet');
  assert.match(waterfrontMorning.waitLabel, /秒出杯/);
  assert.match(waterfrontMorning.waitLabelEn, /Quick pour/i);
  assert.ok(rainyPeak.estimatedWaitSec < wuyiPeak.estimatedWaitSec);
});

test('buildDrinkOrderTicket preserves 1:1 Changsha pricing across all 12 drinks and sanitizes invalid ice', () => {
  for (const shop of MILK_TEA_BRANDS) {
    for (const drink of Object.values(shop.drinks)) {
      const quote = quoteMilkTeaOrder({
        drinkId: drink.id,
        size: 'large',
        sweetness: drink.recommendedSweetness,
        ice: drink.recommendedIce,
        toppings: ['tea-jelly'],
      });
      const ticket = buildDrinkOrderTicket({
        drinkId: drink.id,
        size: 'large',
        sugar: drink.recommendedSweetness,
        ice: drink.recommendedIce,
        toppings: ['tea-jelly'],
      });
      assert.equal(ticket.priceYuan, quote.priceYuan);
      assert.equal(Number.isInteger(ticket.priceYuan), true);
    }
  }

  // Mulberry slush cannot be served hot; ticket falls back cleanly to allowed ice
  const slushTicket = buildDrinkOrderTicket({ drinkId: 'mulberry-slush', ice: 'hot' });
  assert.ok(milkTeaIceChoices('mulberry-slush').includes(slushTicket.iceId));
  assert.equal(slushTicket.iceId, 'normal');
});

test('evaluateSipExperience delivers distinct first, middle, and final sip curves with topping textures', () => {
  const drinkOrder = {
    drinkId: 'orchid-latte',
    ice: 'less',
    sugar: 'seven',
    toppings: ['pecan', 'crystal-boba'],
  };

  const first = evaluateSipExperience({ drink: drinkOrder, sipIndex: 1, totalSips: 5, hour: 15, weather: 'clear' });
  const mid1 = evaluateSipExperience({ drink: drinkOrder, sipIndex: 2, totalSips: 5, hour: 15, weather: 'clear' });
  const mid2 = evaluateSipExperience({ drink: drinkOrder, sipIndex: 3, totalSips: 5, hour: 15, weather: 'clear' });
  const finalSip = evaluateSipExperience({ drink: drinkOrder, sipIndex: 5, totalSips: 5, hour: 15, weather: 'clear' });

  assert.equal(first.stage, 'first');
  assert.equal(first.isFirstSip, true);
  assert.equal(first.isFinalSip, false);
  assert.equal(first.remainingSips, 4);
  assert.match(first.tasteNote, /奶油顶|碧根果/);
  assert.match(first.tasteNoteEn, /cream cap|pecans/i);

  assert.equal(mid1.stage, 'middle');
  assert.equal(mid2.stage, 'middle');
  assert.match(mid1.tasteNote, /回甘/);
  assert.match(mid1.tasteNote, /碧根果/);
  assert.match(mid2.tasteNote, /脆波波/);
  assert.notEqual(mid1.tasteNote, mid2.tasteNote);

  assert.equal(finalSip.stage, 'final');
  assert.equal(finalSip.isFinalSip, true);
  assert.equal(finalSip.remainingSips, 0);
  assert.equal(finalSip.progress, 1);
  assert.match(finalSip.tasteNote, /吸管.*杯底|满足感/);
  assert.match(finalSip.tasteNoteEn, /straw.*bottom/i);
  assert.ok(finalSip.satisfactionScore >= mid1.satisfactionScore);
  assert.ok(mid1.satisfactionScore >= first.satisfactionScore);
});

test('evaluateSipExperience adapts bodily sensation to rainy nights, summer heat, and quote inputs', () => {
  const rainyNightHot = evaluateSipExperience({
    drink: { drinkId: 'taro-milk', ice: 'hot', toppings: ['brown-pearl'] },
    sipIndex: 2,
    totalSips: 5,
    hour: 22,
    weather: 'rainy',
  });
  assert.equal(rainyNightHot.temperatureFeel, 'warm-cozy');
  assert.match(rainyNightHot.ambientNote, /雨夜|暖手|暖胃/);
  assert.match(rainyNightHot.ambientNoteEn, /rainy night|warms your hands/i);

  const summerNightIced = evaluateSipExperience({
    drink: { drinkId: 'dancong-lemon', ice: 'normal' },
    sipIndex: 1,
    totalSips: 5,
    hour: 21,
    weather: 'hot',
  });
  assert.equal(summerNightIced.temperatureFeel, 'cool-refreshing');
  assert.match(summerNightIced.ambientNote, /夏夜|解暑|透凉/);
  assert.match(summerNightIced.ambientNoteEn, /summer night|iced sip/i);

  // Accepts a quoteMilkTeaOrder object directly
  const quote = quoteMilkTeaOrder({ drinkId: 'brown-sugar-mochi', ice: 'hot', sweetness: 'half' });
  const fromQuote = evaluateSipExperience({ drink: quote, sipIndex: 5, totalSips: 5, hour: 23, weather: 'clear' });
  assert.equal(fromQuote.drinkId, 'brown-sugar-mochi');
  assert.equal(fromQuote.stage, 'final');
  assert.equal(fromQuote.temperatureFeel, 'warm-cozy');
});

test('both player-craft helpers resist NaN, null, undefined, and out-of-range inputs cleanly', () => {
  const emptyTicket = buildDrinkOrderTicket();
  const brokenTicket = buildDrinkOrderTicket({
    drinkId: 'non-existent',
    brand: null,
    ice: 'lava',
    sugar: 999,
    toppings: ['bad-topping', null, 123],
    storeDistrict: '',
    queueNumber: Number.NaN,
    hour: Number.NaN,
    weather: 42,
  });
  const nullTicket = buildDrinkOrderTicket(null);

  for (const ticket of [emptyTicket, brokenTicket, nullTicket]) {
    assert.match(ticket.queueNumber, /^[A-C]\d{3}$/);
    assert.equal(Number.isFinite(ticket.estimatedWaitSec), true);
    assert.ok(ticket.estimatedWaitSec >= 10 && ticket.estimatedWaitSec <= 180);
    assert.equal(Number.isFinite(ticket.priceYuan), true);
    assert.ok(ticket.priceYuan > 0);
    assert.ok(ticket.customLabel.length > 0 && ticket.customLabelEn.length > 0);
  }

  const badSip1 = evaluateSipExperience(null);
  const badSip2 = evaluateSipExperience({
    drink: 'unknown-tea',
    sipIndex: Number.NaN,
    totalSips: -5,
    hour: Number.POSITIVE_INFINITY,
    weather: {},
  });
  const clampedZero = evaluateSipExperience({ drink: 'orchid-latte', sipIndex: 0, totalSips: 4 });
  const clampedHigh = evaluateSipExperience({ drink: 'orchid-latte', sipIndex: 99, totalSips: 4 });

  assert.equal(badSip1.sipIndex, 1);
  assert.equal(badSip1.totalSips, 5);
  assert.equal(Number.isFinite(badSip2.satisfactionScore), true);
  assert.equal(Number.isFinite(badSip2.progress), true);
  assert.equal(clampedZero.sipIndex, 1);
  assert.equal(clampedZero.stage, 'first');
  assert.equal(clampedHigh.sipIndex, 4);
  assert.equal(clampedHigh.stage, 'final');
});

test('zero banned tourist/gimmick wording appears in tickets or sip feedback across all 12 drinks', () => {
  const weathers = ['clear', 'rainy', 'hot', 'chilly'];
  const hours = [8, 13, 20, 23];

  for (const shop of MILK_TEA_BRANDS) {
    for (const drink of Object.values(shop.drinks)) {
      for (const weather of weathers) {
        for (const hour of hours) {
          const ticket = buildDrinkOrderTicket({ drinkId: drink.id, hour, weather });
          const ticketBlob = [...ticket.ticketLines, ...ticket.ticketLinesEn].join(' ');
          assert.equal(BANNED_WORDING.test(ticketBlob), false, `banned wording in ticket for ${drink.id}`);

          for (const sipIndex of [1, 3, 5]) {
            const sip = evaluateSipExperience({ drink: drink.id, sipIndex, totalSips: 5, hour, weather });
            const sipBlob = `${sip.headline} ${sip.headlineEn} ${sip.fullNote} ${sip.fullNoteEn}`;
            assert.equal(BANNED_WORDING.test(sipBlob), false, `banned wording in sip for ${drink.id}`);
          }
        }
      }
    }
  }
});

test('existing changsha-milktea catalog exports remain 100% compatible', () => {
  assert.equal(MILK_TEA_BRANDS.length, 3);
  assert.equal(Object.keys(MILK_TEA_SIZES).length, 3);
  assert.equal(Object.keys(MILK_TEA_SWEETNESS).length, 5);
  assert.equal(Object.keys(MILK_TEA_ICE).length, 4);
  assert.equal(Object.keys(MILK_TEA_TOPPINGS).length, 6);
  assert.ok(getMilkTeaProfile('orchid-latte'));
  assert.equal(quoteMilkTeaOrder({ drinkId: 'orchid-latte' }).amount, 17);
  const handoffSpec = buildMilkTeaFoodSpec({
    drinkId: 'taro-milk',
    size: 'bucket',
    sweetness: 'three',
    ice: 'hot',
    toppings: ['taro-paste', 'cheese-foam'],
  });
  assert.equal(handoffSpec.ok, true);
  assert.equal(handoffSpec.brandId, 'pozi-sweets');
  assert.equal(handoffSpec.drinkId, 'taro-milk');
  assert.equal(handoffSpec.cupSize, 'bucket');
  assert.equal(handoffSpec.priceYuan, 17 + 7 + 3 + 4);
  assert.deepEqual(handoffSpec.toppings, ['taro-paste', 'cheese-foam']);
});
