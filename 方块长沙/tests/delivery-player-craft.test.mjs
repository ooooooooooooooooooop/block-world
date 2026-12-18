import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDeliveryOrderFlavor,
  createDeliveryProgress,
  evaluateDeliveryCompletionFeedback,
  normalizeDeliveryOrder,
  qualifyDeliveryPickup,
  validateDeliveryOrderInput,
} from '../src/delivery.mjs';

const BANNED_WORDING = /打卡|明信片|印章|摆拍|教程|新手引导|签到|体力/;
const PUA_WORDING = /差评|扣钱|扣款|罚款|投诉|警告|开除|太慢了|怎么这么慢/;

test('buildDeliveryOrderFlavor generates authentic Changsha items across all four time slots', () => {
  const morning = buildDeliveryOrderFlavor({ hour: 7, weather: 'clear', district: 'wuyi', distanceMeters: 850, seed: 0 });
  const lunch = buildDeliveryOrderFlavor({ hour: 12, weather: 'clear', district: 'jiefangxi', distanceMeters: 1200, seed: 0 });
  const evening = buildDeliveryOrderFlavor({ hour: 17, weather: 'clear', district: 'huangxing', distanceMeters: 950, seed: 0 });
  const lateNight = buildDeliveryOrderFlavor({ hour: 23, weather: 'clear', district: 'pozi', distanceMeters: 1400, seed: 0 });

  assert.equal(morning.timeSlot, 'morning');
  assert.match(morning.categoryLabel, /米粉豆浆/);
  assert.match(morning.itemName, /粉|豆浆/);
  assert.match(morning.customerNote, /多加一勺剁辣椒，不要香菜/);
  assert.match(morning.customerNote, /热汤麻烦帮稳着点/);
  assert.ok(morning.itemNameEn.length > 0 && morning.customerNoteEn.length > 0);

  assert.equal(lunch.timeSlot, 'lunch');
  assert.match(lunch.categoryLabel, /写字楼盒饭/);
  assert.match(lunch.itemName, /饭|盒饭/);
  assert.equal(lunch.districtName, '解放西路');

  assert.equal(evening.timeSlot, 'evening');
  assert.match(evening.categoryLabel, /茶颜奶茶/);
  assert.match(evening.itemName, /幽兰拿铁|奶茶/);
  assert.equal(evening.districtName, '黄兴步行街');

  assert.equal(lateNight.timeSlot, 'late-night');
  assert.match(lateNight.categoryLabel, /坡子街小龙虾|烧烤/);
  assert.match(lateNight.itemName, /小龙虾/);
  assert.equal(lateNight.districtName, '坡子街');
  assert.equal(lateNight.isLateNight, true);
  assert.equal(lateNight.zeroCostJob, true);
});

test('buildDeliveryOrderFlavor enforces 1:1 Changsha fees (4-12 CNY base) and 1-3 CNY rain/night allowance', () => {
  const distances = [200, 500, 750, 900, 1300, 1800, 2200, 2700, 3500, 5000];
  for (const distanceMeters of distances) {
    const order = buildDeliveryOrderFlavor({ hour: 13, weather: 'clear', distanceMeters });
    assert.equal(Number.isInteger(order.baseFeeYuan), true);
    assert.ok(order.baseFeeYuan >= 4 && order.baseFeeYuan <= 12, `base fee out of range: ${order.baseFeeYuan}`);
    assert.equal(order.allowanceYuan, 0);
    assert.equal(order.totalFeeYuan, order.baseFeeYuan);
  }

  const shortOrder = buildDeliveryOrderFlavor({ hour: 12, weather: 'clear', distanceMeters: 400 });
  const longOrder = buildDeliveryOrderFlavor({ hour: 12, weather: 'clear', distanceMeters: 4200 });
  assert.equal(shortOrder.baseFeeYuan, 4);
  assert.equal(longOrder.baseFeeYuan, 12);

  const rainyDay = buildDeliveryOrderFlavor({ hour: 13, weather: 'rainy', distanceMeters: 900, seed: 0 });
  const clearLateNight = buildDeliveryOrderFlavor({ hour: 23, weather: 'clear', distanceMeters: 900, seed: 0 });
  const rainyEvening = buildDeliveryOrderFlavor({ hour: 20, weather: 'rain', distanceMeters: 900, seed: 0 });
  const rainyLateNight = buildDeliveryOrderFlavor({ hour: 23, weather: 'rainy', distanceMeters: 900, seed: 0 });

  assert.equal(rainyDay.allowanceYuan, 2);
  assert.equal(clearLateNight.allowanceYuan, 1);
  assert.equal(rainyEvening.allowanceYuan, 2);
  assert.equal(rainyLateNight.allowanceYuan, 3);

  for (const order of [rainyDay, clearLateNight, rainyEvening, rainyLateNight]) {
    assert.ok(order.allowanceYuan >= 1 && order.allowanceYuan <= 3);
    assert.equal(order.totalFeeYuan, order.baseFeeYuan + order.allowanceYuan);
    assert.ok(order.allowanceReason.length > 0 && order.allowanceReasonEn.length > 0);
  }

  assert.match(rainyDay.customerNote, /雨天骑慢点安全第一，放门卫室就行/);
  assert.match(rainyDay.customerNoteEn, /safety first/i);
});

test('buildDeliveryOrderFlavor supports Chinese district aliases and deterministic seeds', () => {
  const poziZh = buildDeliveryOrderFlavor({ district: '坡子街', hour: 22, seed: 1 });
  const poziEn = buildDeliveryOrderFlavor({ district: 'pozi', hour: 22, seed: 1 });
  assert.deepEqual(poziZh, poziEn);
  assert.equal(poziZh.districtId, 'pozi');
  assert.equal(poziZh.districtName, '坡子街');
  assert.equal(poziZh.districtNameEn, 'Pozi Street');

  const seedA = buildDeliveryOrderFlavor({ hour: 8, seed: 0 });
  const seedB = buildDeliveryOrderFlavor({ hour: 8, seed: 1 });
  assert.notEqual(seedA.itemId, seedB.itemId);
});

test('evaluateDeliveryCompletionFeedback rewards rainy on-time intact runs warmly and never PUAs players', () => {
  const rainyDayHero = evaluateDeliveryCompletionFeedback({
    onTime: true,
    weather: 'rainy',
    fragile: true,
    intact: true,
    hour: 13,
  });
  assert.equal(rainyDayHero.warmRainThanks, true);
  assert.equal(rainyDayHero.tone, 'warm-gratitude');
  assert.equal(rainyDayHero.rating, 5);
  assert.equal(rainyDayHero.tipYuan, 2);
  assert.match(rainyDayHero.customerPraise, /雨这么大|辛苦/);
  assert.match(rainyDayHero.customerPraiseEn, /rain|thank you/i);

  const rainyNightHero = evaluateDeliveryCompletionFeedback({
    onTime: true,
    weather: 'rain',
    fragile: false,
    intact: true,
    hour: 23,
  });
  assert.equal(rainyNightHero.warmRainThanks, true);
  assert.equal(rainyNightHero.tipYuan, 3);
  assert.equal(rainyNightHero.rating, 5);

  const fragileIntact = evaluateDeliveryCompletionFeedback({
    onTime: true,
    weather: 'clear',
    fragile: true,
    intact: true,
    hour: 12,
  });
  assert.equal(fragileIntact.warmRainThanks, false);
  assert.equal(fragileIntact.rating, 5);
  assert.equal(fragileIntact.tipYuan, 1);

  const clearNormal = evaluateDeliveryCompletionFeedback({
    onTime: true,
    weather: 'clear',
    fragile: false,
    intact: true,
    hour: 12,
  });
  assert.equal(clearNormal.rating, 5);
  assert.equal(clearNormal.tipYuan, 0);

  // Late or bumped orders remain empathetic and zero-PUA
  const lateRainyIntact = evaluateDeliveryCompletionFeedback({
    onTime: false,
    weather: 'rainy',
    fragile: true,
    intact: true,
    hour: 19,
  });
  const bumpedOnTime = evaluateDeliveryCompletionFeedback({
    onTime: true,
    weather: 'clear',
    fragile: true,
    intact: false,
    hour: 12,
  });
  const lateAndBumped = evaluateDeliveryCompletionFeedback({
    onTime: false,
    weather: 'rainy',
    fragile: true,
    intact: false,
    hour: 22,
  });

  for (const fb of [lateRainyIntact, bumpedOnTime, lateAndBumped]) {
    assert.equal(fb.tone, 'understanding');
    assert.ok(fb.rating >= 4);
    assert.equal(PUA_WORDING.test(fb.fullFeedback), false, `unexpected PUA wording: ${fb.fullFeedback}`);
    assert.ok(fb.fullFeedback.length > 0 && fb.fullFeedbackEn.length > 0);
  }
  assert.equal(lateRainyIntact.rating, 5);
  assert.equal(lateRainyIntact.tipYuan, 1);
  assert.equal(lateAndBumped.tipYuan, 0);
});

test('both helpers resist NaN, null, undefined, and out-of-range inputs cleanly', () => {
  const emptyOrder = buildDeliveryOrderFlavor();
  const nullOrder = buildDeliveryOrderFlavor(null);
  const brokenOrder = buildDeliveryOrderFlavor({
    hour: Number.NaN,
    weather: 42,
    district: '',
    distanceMeters: -500,
    seed: Number.POSITIVE_INFINITY,
  });
  const wrappedHourOrder = buildDeliveryOrderFlavor({
    hour: -1,
    distanceMeters: Number.NaN,
    seed: 'changsha-rider',
  });

  for (const order of [emptyOrder, nullOrder, brokenOrder, wrappedHourOrder]) {
    assert.equal(Number.isFinite(order.hour), true);
    assert.ok(order.hour >= 0 && order.hour <= 23);
    assert.ok(order.baseFeeYuan >= 4 && order.baseFeeYuan <= 12);
    assert.ok(order.allowanceYuan >= 0 && order.allowanceYuan <= 3);
    assert.equal(order.totalFeeYuan, order.baseFeeYuan + order.allowanceYuan);
    assert.ok(order.customerNote.length > 0 && order.customerNoteEn.length > 0);
  }
  assert.equal(wrappedHourOrder.hour, 23);
  assert.equal(wrappedHourOrder.timeSlot, 'late-night');

  const emptyFb = evaluateDeliveryCompletionFeedback();
  const nullFb = evaluateDeliveryCompletionFeedback(null);
  const brokenFb = evaluateDeliveryCompletionFeedback({
    onTime: undefined,
    weather: {},
    fragile: null,
    intact: undefined,
    hour: Number.NaN,
  });
  for (const fb of [emptyFb, nullFb, brokenFb]) {
    assert.equal(fb.onTime, true);
    assert.equal(fb.intact, true);
    assert.equal(fb.weather, 'clear');
    assert.equal(fb.hour, 12);
    assert.equal(Number.isFinite(fb.tipYuan), true);
    assert.ok(fb.fullFeedback.length > 0 && fb.fullFeedbackEn.length > 0);
  }
});

test('zero banned tourist/gimmick/PUA wording appears across all combinations', () => {
  const hours = [2, 7, 12, 17, 21, 23];
  const weathers = ['clear', 'rainy', 'hot', 'chilly'];
  const districts = ['wuyi', 'pozi', 'taiping', 'huangxing', 'xiangjiang', 'hexi', 'jiefangxi'];

  for (const hour of hours) {
    for (const weather of weathers) {
      for (const district of districts) {
        for (let seed = 0; seed < 6; seed += 1) {
          const order = buildDeliveryOrderFlavor({ hour, weather, district, seed });
          const blob = [
            order.itemName,
            order.itemNameEn,
            order.categoryLabel,
            order.categoryLabelEn,
            order.shopName,
            order.shopNameEn,
            order.dropoffHint,
            order.dropoffHintEn,
            order.customerNote,
            order.customerNoteEn,
            order.summaryLine,
            order.summaryLineEn,
          ].join(' ');
          assert.equal(BANNED_WORDING.test(blob), false, `banned wording in order: ${blob}`);
          assert.equal(PUA_WORDING.test(blob), false, `PUA wording in order: ${blob}`);
        }
      }
      for (const onTime of [true, false]) {
        for (const intact of [true, false]) {
          for (const fragile of [true, false]) {
            const fb = evaluateDeliveryCompletionFeedback({ onTime, weather, fragile, intact, hour });
            const blob = `${fb.fullFeedback} ${fb.fullFeedbackEn}`;
            assert.equal(BANNED_WORDING.test(blob), false, `banned wording in feedback: ${blob}`);
            assert.equal(PUA_WORDING.test(blob), false, `PUA wording in feedback: ${blob}`);
          }
        }
      }
    }
  }
});

test('existing delivery.mjs exports remain 100% compatible', () => {
  assert.equal(typeof validateDeliveryOrderInput, 'function');
  assert.equal(typeof normalizeDeliveryOrder, 'function');
  assert.equal(typeof qualifyDeliveryPickup, 'function');
  assert.equal(typeof createDeliveryProgress, 'function');
  assert.equal(normalizeDeliveryOrder(null).status, 'idle');
});
