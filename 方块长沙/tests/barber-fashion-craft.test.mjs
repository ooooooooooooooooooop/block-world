import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ALL_BARBER_SERVICES,
  BARBER_SERVICES,
  BARBER_SHOP,
  BARBER_STYLE_PRESETS,
  buildBarberSessionSteps,
  FASHION_ITEMS,
  FASHION_SHOP,
  getShopCatalog,
  isNearServiceShop,
  quoteServiceTransaction,
  recommendSeasonalStyleNote,
  SERVICE_SHOPS,
} from '../src/fashion-barber.mjs';

const FORBIDDEN_ZH_RE = /拍照|打卡|合影|摆拍|摄影点|盖章|印章|明信片|游客必去|取景|出片|新手|引导|教程|教你玩|教学|攻略|任务|解锁|签到|体力|网红点/;
const FORBIDDEN_EN_RE = /\b(check[- ]?in|selfie|photo spot|tutorial|quest|unlock|stamp|postcard|guide you)\b/i;

function assertCleanCopy(zhTexts, enTexts) {
  for (const text of zhTexts) {
    assert.equal(typeof text, 'string');
    assert.ok(text.trim().length > 0);
    assert.doesNotMatch(text, FORBIDDEN_ZH_RE);
  }
  for (const text of enTexts) {
    assert.equal(typeof text, 'string');
    assert.ok(text.trim().length > 0);
    assert.doesNotMatch(text, FORBIDDEN_EN_RE);
  }
}

test('buildBarberSessionSteps models authentic Changsha community quick cut (15-25 CNY) with zero hard-sell', () => {
  const session = buildBarberSessionSteps({
    serviceTier: 'community',
    weather: 'clear',
    hour: 15,
  });

  assert.equal(session.serviceTier, 'community');
  assert.equal(session.tierName, '社区快剪');
  assert.equal(session.tierNameEn, 'Neighborhood Quick Cut');
  assert.deepEqual(session.priceRangeYuan, { min: 15, max: 25 });
  assert.ok(session.typicalPriceYuan >= 15 && session.typicalPriceYuan <= 25);
  assert.equal(session.noHardSell, true);
  assert.match(session.noUpsellNote, /绝不硬推办卡|不捆绑推销/);
  assert.match(session.noUpsellNoteEn, /zero hard-sell/i);

  assert.equal(session.steps.length, 4);
  assert.deepEqual(
    session.steps.map(s => s.stage),
    ['seating', 'wash', 'cut', 'finish'],
  );
  assert.match(session.steps[0].title, /落座围布/);
  assert.match(session.steps[1].title, /温水|热毛巾/);
  assert.match(session.steps[2].title, /精修|推边/);
  assert.match(session.steps[3].detail, /15–25/);
  assert.match(session.steps[3].detail, /绝不硬推办卡/);

  const sumMin = session.steps.reduce((acc, s) => acc + s.durationMin, 0);
  assert.equal(session.totalDurationMin, sumMin);
  assert.ok(session.totalDurationMin >= 12 && session.totalDurationMin <= 20);

  assertCleanCopy(
    [session.summary, session.noUpsellNote, ...session.steps.flatMap(s => [s.title, s.detail])],
    [session.summaryEn, session.noUpsellNoteEn, ...session.steps.flatMap(s => [s.titleEn, s.detailEn])],
  );
});

test('buildBarberSessionSteps models Wuyi trendy salon cut (48-88 CNY) and adapts to weather/time', () => {
  const clearSalon = buildBarberSessionSteps({
    serviceTier: 'wuyi',
    weather: 'clear',
    hour: 19,
  });
  const rainySalon = buildBarberSessionSteps({
    serviceTier: '五一潮店',
    weather: 'rainy',
    hour: 20,
  });
  const hotCommunity = buildBarberSessionSteps({
    serviceTier: 'community',
    weather: 'hot',
    hour: 13,
  });

  assert.equal(clearSalon.serviceTier, 'wuyi');
  assert.deepEqual(clearSalon.priceRangeYuan, { min: 48, max: 88 });
  assert.ok(clearSalon.typicalPriceYuan >= 48 && clearSalon.typicalPriceYuan <= 88);
  assert.equal(clearSalon.timeSlot, 'blue-hour');
  assert.equal(clearSalon.noHardSell, true);
  assert.ok(clearSalon.totalDurationMin >= 35 && clearSalon.totalDurationMin <= 48);
  assert.ok(clearSalon.totalDurationMin > hotCommunity.totalDurationMin);

  assert.equal(rainySalon.serviceTier, 'wuyi');
  assert.equal(rainySalon.weather, 'rainy');
  assert.ok(rainySalon.totalDurationMin > clearSalon.totalDurationMin);
  assert.match(rainySalon.steps[0].detail, /干毛巾|雨滴/);
  assert.match(rainySalon.steps[3].detail, /防毛躁|冷风/);
  assert.match(rainySalon.steps[3].detail, /48–88/);
  assert.match(rainySalon.steps[3].detail, /绝不硬推办卡/);

  assert.match(hotCommunity.steps[1].detail, /薄荷|微凉/);
  assert.match(hotCommunity.steps[1].detailEn, /mint|chilled/i);

  for (const session of [clearSalon, rainySalon, hotCommunity]) {
    assertCleanCopy(
      [session.summary, session.noUpsellNote, ...session.steps.flatMap(s => [s.title, s.detail])],
      [session.summaryEn, session.noUpsellNoteEn, ...session.steps.flatMap(s => [s.titleEn, s.detailEn])],
    );
  }
});

test('recommendSeasonalStyleNote gives authentic Changsha advice for humid summer, blue-hour river breeze, and rain', () => {
  const validHairIds = new Set(ALL_BARBER_SERVICES.map(s => s.id));
  const validFashionIds = new Set(FASHION_ITEMS.map(item => item.id));

  const summer = recommendSeasonalStyleNote({ weather: 'hot', hour: 14, district: 'wuyi' });
  assert.equal(summer.weather, 'hot');
  assert.equal(summer.district, 'wuyi');
  assert.match(summer.climateTag, /湿热夏日/);
  assert.match(summer.hairCareNote, /湿热|出汗|清爽/);
  assert.match(summer.outfitNote, /冰丝防晒袖套|渔夫防晒帽|纯棉/);
  assert.match(summer.hairCareNoteEn, /heat|sweat|matte/i);

  const riverBlueHour = recommendSeasonalStyleNote({ weather: 'clear', hour: 19, district: 'xiangjiang' });
  assert.equal(riverBlueHour.district, 'xiangjiang');
  assert.equal(riverBlueHour.timeSlot, 'blue-hour');
  assert.match(riverBlueHour.climateTag, /蓝调江风|定型微蓬/);
  assert.match(riverBlueHour.hairCareNote, /江风|定型|微蓬/);
  assert.match(riverBlueHour.hairCareNoteEn, /breeze|volume|hold/i);

  const rainyWuyi = recommendSeasonalStyleNote({ weather: 'rainy', hour: 18.5, district: 'wuyi' });
  assert.equal(rainyWuyi.weather, 'rainy');
  assert.match(rainyWuyi.climateTag, /雨天|防毛躁/);
  assert.match(rainyWuyi.hairCareNote, /毛躁|护发精油|冷风/);
  assert.match(rainyWuyi.hairCareNoteEn, /frizz|serum/i);

  const wuyiEvening = recommendSeasonalStyleNote({ weather: 'clear', hour: 19, district: 'wuyi' });
  assert.equal(wuyiEvening.timeSlot, 'blue-hour');
  assert.match(wuyiEvening.climateTag, /蓝调傍晚/);

  const nightCampus = recommendSeasonalStyleNote({ weather: 'cool', hour: 22, district: 'yuelu' });
  assert.equal(nightCampus.district, 'yuelu');
  assert.equal(nightCampus.timeSlot, 'night');

  const morningCommunity = recommendSeasonalStyleNote({ weather: 'clear', hour: 8, district: 'community' });
  assert.equal(morningCommunity.district, 'community');
  assert.equal(morningCommunity.timeSlot, 'morning');

  for (const note of [summer, riverBlueHour, rainyWuyi, wuyiEvening, nightCampus, morningCommunity]) {
    assert.ok(note.suggestedHairStyleIds.length > 0);
    assert.ok(note.suggestedItemIds.length > 0);
    for (const id of note.suggestedHairStyleIds) assert.ok(validHairIds.has(id), `unknown hair id: ${id}`);
    for (const id of note.suggestedItemIds) assert.ok(validFashionIds.has(id), `unknown fashion id: ${id}`);
    assertCleanCopy(
      [note.districtName, note.climateTag, note.hairCareNote, note.outfitNote, note.summary],
      [note.districtNameEn, note.climateTagEn, note.hairCareNoteEn, note.outfitNoteEn, note.summaryEn],
    );
  }
});

test('buildBarberSessionSteps and recommendSeasonalStyleNote defend against empty, null, NaN, and invalid inputs', () => {
  const defaultSession = buildBarberSessionSteps();
  assert.equal(defaultSession.serviceTier, 'community');
  assert.equal(defaultSession.weather, 'clear');
  assert.equal(defaultSession.hour, 15);
  assert.equal(defaultSession.steps.length, 4);

  const brokenSession = buildBarberSessionSteps({
    serviceTier: null,
    weather: 12345,
    hour: Number.NaN,
  });
  assert.equal(brokenSession.serviceTier, 'community');
  assert.equal(brokenSession.weather, 'clear');
  assert.equal(brokenSession.hour, 15);
  assert.ok(Number.isFinite(brokenSession.totalDurationMin));

  const nullSession = buildBarberSessionSteps(null);
  assert.equal(nullSession.serviceTier, 'community');
  assert.equal(nullSession.hour, 15);

  const negativeHourSession = buildBarberSessionSteps({ hour: -5 });
  assert.equal(negativeHourSession.hour, 19);
  assert.equal(negativeHourSession.timeSlot, 'blue-hour');

  const defaultStyle = recommendSeasonalStyleNote();
  assert.equal(defaultStyle.weather, 'clear');
  assert.equal(defaultStyle.hour, 19);
  assert.equal(defaultStyle.district, 'wuyi');

  const brokenStyle = recommendSeasonalStyleNote({
    weather: undefined,
    hour: Number.POSITIVE_INFINITY,
    district: { bad: true },
  });
  assert.equal(brokenStyle.weather, 'clear');
  assert.equal(brokenStyle.hour, 19);
  assert.equal(brokenStyle.district, 'wuyi');

  const nullStyle = recommendSeasonalStyleNote(null);
  assert.equal(nullStyle.district, 'wuyi');
  assert.equal(nullStyle.hour, 19);

  // Returned structures are frozen
  assert.throws(() => { defaultSession.serviceTier = 'wuyi'; }, TypeError);
  assert.throws(() => { defaultStyle.weather = 'rainy'; }, TypeError);
});

test('existing fashion-barber exports and 1:1 pricing contract remain 100% compatible', () => {
  assert.equal(SERVICE_SHOPS.length, 2);
  assert.deepEqual(BARBER_SERVICES.map(s => s.priceYuan), [38, 68, 168, 228]);
  assert.deepEqual(BARBER_STYLE_PRESETS.map(s => s.priceYuan), [48, 68, 88]);
  assert.equal(ALL_BARBER_SERVICES.length, BARBER_SERVICES.length + BARBER_STYLE_PRESETS.length);
  assert.equal(getShopCatalog(BARBER_SHOP.id).length, ALL_BARBER_SERVICES.length);
  assert.equal(getShopCatalog(FASHION_SHOP.id).length, FASHION_ITEMS.length);
  assert.equal(isNearServiceShop(BARBER_SHOP, BARBER_SHOP.id), true);

  const quote = quoteServiceTransaction({
    shopId: BARBER_SHOP.id,
    itemId: 'fresh-layered-crop',
    playerPos: BARBER_SHOP,
    balance: 100,
  });
  assert.equal(quote.ok, true);
  assert.equal(quote.priceYuan, 48);
  assert.equal(quote.balance, 52);
});
