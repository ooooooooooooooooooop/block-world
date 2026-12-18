import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CHANGSHA_NOODLE_CONDIMENTS,
  composePlayerNoodleBowl,
  NOODLE_EXTRAS,
  NOODLE_MAINS,
  quoteNoodleBowl,
} from '../src/noodle-shop.mjs';
import {
  evaluateNightMarketFreshness,
  NIGHT_MARKET_MENU,
  NIGHT_MARKET_STALL,
  quoteNightMarketOrder,
} from '../src/night-market.mjs';

const FORBIDDEN_ZH_RE = /拍照|打卡|合影|摆拍|摄影点|盖章|印章|明信片|游客必去|取景|出片|新手|引导|教程|教你玩|教学|攻略|任务|解锁|签到|体力|网红点/;
const FORBIDDEN_EN_RE = /\b(check[- ]?in|selfie|photo spot|tutorial|quest|unlock|stamp|postcard|guide you)\b/i;

test('CHANGSHA_NOODLE_CONDIMENTS exposes all 7 authentic Changsha free condiment bar items at 0 yuan', () => {
  const expectedIds = [
    'chopped-chili',
    'sour-beans',
    'pickled-radish',
    'shiso',
    'scallion',
    'pork-crackling',
    'garlic-paste',
  ];
  assert.deepEqual(Object.keys(CHANGSHA_NOODLE_CONDIMENTS), expectedIds);

  for (const id of expectedIds) {
    const item = CHANGSHA_NOODLE_CONDIMENTS[id];
    assert.equal(item.id, id);
    assert.equal(item.price, 0);
    assert.equal(item.priceYuan, 0);
    assert.equal(item.free, true);
    assert.ok(item.name.length >= 2);
    assert.ok(item.enName.length >= 4);
    assert.ok(item.aromaTag.length >= 2);
    assert.ok(item.enAromaTag.length >= 4);
    assert.doesNotMatch(item.flavorNote, FORBIDDEN_ZH_RE);
    assert.doesNotMatch(item.enFlavorNote, FORBIDDEN_EN_RE);
    assert.throws(() => { item.priceYuan = 5; }, TypeError);
  }
});

test('composePlayerNoodleBowl preserves 1:1 Changsha pricing with 0-yuan condiment bar while reflecting spice and aroma', () => {
  const plainMorning = composePlayerNoodleBowl({
    baseId: 'plain-broth',
    noodleShape: 'flat',
    toppings: [],
    condiments: [],
    brothTemp: 'piping',
    hour: 7.5,
  });
  assert.equal(plainMorning.ok, true);
  assert.equal(plainMorning.basePriceYuan, 10);
  assert.equal(plainMorning.condimentsPriceYuan, 0);
  assert.equal(plainMorning.priceYuan, 10);
  assert.equal(plainMorning.noodleShape, 'flat');
  assert.equal(plainMorning.noodleShapeName, '扁粉');
  assert.equal(plainMorning.spiceLevel, 0);
  assert.equal(plainMorning.timeSlot, 'morning');
  assert.match(plainMorning.atmosphereNote, /清晨|骨汤|街坊/);
  assert.match(plainMorning.enAtmosphereNote, /morning|broth/i);

  const loadedFlat = composePlayerNoodleBowl({
    baseId: 'shredded-pork',
    noodleShape: 'flat',
    toppings: ['fried-egg', 'tiger-pepper'],
    condiments: ['chopped-chili', 'sour-beans', 'shiso', 'pork-crackling', 'garlic-paste'],
    brothTemp: 'hot',
    hour: 8,
  });
  const expectedPrice = NOODLE_MAINS['shredded-pork'].price
    + NOODLE_EXTRAS['fried-egg'].price
    + NOODLE_EXTRAS['tiger-pepper'].price;
  assert.equal(loadedFlat.ok, true);
  assert.equal(loadedFlat.basePriceYuan, 12);
  assert.equal(loadedFlat.toppingsPriceYuan, 7);
  assert.equal(loadedFlat.condimentsPriceYuan, 0);
  assert.equal(loadedFlat.priceYuan, expectedPrice);
  assert.equal(loadedFlat.totalPriceYuan, expectedPrice);
  assert.ok(loadedFlat.spiceLevel > plainMorning.spiceLevel);
  assert.equal(loadedFlat.aromaTags.length, 5);
  assert.match(loadedFlat.flavorSummary, /剁辣椒/);
  assert.match(loadedFlat.flavorSummary, /酸豆角/);
  assert.match(loadedFlat.flavorSummary, /紫苏/);
  assert.match(loadedFlat.flavorSummary, /油渣/);
  assert.match(loadedFlat.flavorSummary, /蒜泥/);
  assert.match(loadedFlat.flavorSummary, /0元/);
  assert.match(loadedFlat.enFlavorSummary, /Chopped Chili/);
  assert.match(loadedFlat.enFlavorSummary, /0 CNY/);

  const roundBowl = composePlayerNoodleBowl({
    baseId: 'chili-pork',
    noodleShape: 'round',
    condiments: ['pickled-radish', 'scallion', 'scallion'],
    brothTemp: 'warm',
    hour: 23.5,
  });
  assert.equal(roundBowl.ok, true);
  assert.equal(roundBowl.priceYuan, 16);
  assert.equal(roundBowl.condimentsPriceYuan, 0);
  assert.equal(roundBowl.condiments.length, 2);
  assert.equal(roundBowl.noodleShapeName, '圆粉');
  assert.match(roundBowl.flavorSummary, /爽弹圆粉/);
  assert.equal(roundBowl.timeSlot, 'late-night');
  assert.match(roundBowl.atmosphereNote, /深夜|加班|疲惫/);
  assert.match(roundBowl.enAtmosphereNote, /midnight|late-shift/i);
  assert.notEqual(roundBowl.atmosphereNote, plainMorning.atmosphereNote);

  for (const bowl of [plainMorning, loadedFlat, roundBowl]) {
    for (const text of [bowl.flavorSummary, bowl.atmosphereNote, bowl.bowlTitle, bowl.brothNote]) {
      assert.doesNotMatch(text, FORBIDDEN_ZH_RE);
    }
    for (const text of [bowl.enFlavorSummary, bowl.enAtmosphereNote, bowl.enBowlTitle, bowl.enBrothNote]) {
      assert.doesNotMatch(text, FORBIDDEN_EN_RE);
    }
  }
});

test('composePlayerNoodleBowl rejects invalid orders cleanly and leaves quoteNoodleBowl compatible', () => {
  for (const bad of [
    null,
    [],
    { baseId: 'unknown-bowl' },
    { noodleShape: 'udon' },
    { brothTemp: 'frozen' },
    { toppings: 'fried-egg' },
    { toppings: ['unknown-topping'] },
    { condiments: 'chopped-chili' },
    { condiments: ['wasabi'] },
    { hour: -1 },
    { hour: 25 },
    { hour: NaN },
  ]) {
    assert.equal(composePlayerNoodleBowl(bad).ok, false);
    assert.equal(composePlayerNoodleBowl(bad).code, 'INVALID_FOOD_ORDER');
  }

  const legacy = quoteNoodleBowl({ noodle: 'flat', main: 'shredded-pork', heat: 'mild' });
  assert.equal(legacy.ok, true);
  assert.equal(legacy.priceYuan, 12);
});

test('evaluateNightMarketFreshness captures authentic Pozi Street & Dongguashan wok/grill craft and session phases', () => {
  const tofu = evaluateNightMarketFreshness({ itemId: 'stinky-tofu', hour: 21.5, weather: 'clear', waitSec: 0 });
  assert.equal(tofu.ok, true);
  assert.equal(tofu.referencePriceYuan, 10);
  assert.equal(tofu.sessionPhase, 'peak');
  assert.equal(tofu.freshnessTier, 'piping-hot');
  assert.equal(tofu.freshnessScore, 100);
  assert.match(tofu.textureNote, /蒜蓉剁椒原汤/);
  assert.match(tofu.textureNote, /外焦里嫩/);
  assert.match(tofu.textureNote, /爆汁/);
  assert.equal(tofu.isRainy, false);
  assert.equal(tofu.rainTip, null);

  const baba = evaluateNightMarketFreshness({ itemId: 'sugar-oil-baba', hour: 18.5, weather: 'clear', waitSec: 10 });
  assert.equal(baba.ok, true);
  assert.equal(baba.referencePriceYuan, 6);
  assert.equal(baba.sessionPhase, 'opening');
  assert.equal(baba.sessionLabel, '晚市刚开摊');
  assert.equal(baba.freshnessTier, 'piping-hot');
  assert.match(baba.textureNote, /红糖挂浆/);
  assert.match(baba.textureNote, /微烫拉丝/);

  const sausage = evaluateNightMarketFreshness({ itemId: 'dongguashan-sausage', hour: 23.75, weather: 'clear', waitSec: 5 });
  assert.equal(sausage.ok, true);
  assert.equal(sausage.district, '冬瓜山夜市');
  assert.equal(sausage.referencePriceYuan, 5);
  assert.equal(sausage.sessionPhase, 'closing');
  assert.equal(sausage.sessionLabel, '深夜收摊前');
  assert.equal(sausage.freshnessTier, 'piping-hot');
  assert.match(sausage.textureNote, /炭火滋滋/);
  assert.match(sausage.textureNote, /紫苏/);
  assert.match(sausage.textureNote, /辣椒面/);

  const crayfish = evaluateNightMarketFreshness({ itemId: 'spicy-crayfish', hour: 14, weather: 'clear', waitSec: 0 });
  assert.equal(crayfish.ok, true);
  assert.equal(crayfish.referencePriceYuan, 48);
  assert.equal(crayfish.sessionPhase, 'daytime');
  assert.match(crayfish.textureNote, /紫苏/);

  for (const res of [tofu, baba, sausage, crayfish]) {
    for (const zh of [res.sessionNote, res.textureNote, res.heatCraftNote]) {
      assert.doesNotMatch(zh, FORBIDDEN_ZH_RE);
    }
    for (const en of [res.enSessionNote, res.enTextureNote, res.enHeatCraftNote]) {
      assert.doesNotMatch(en, FORBIDDEN_EN_RE);
    }
  }
});

test('evaluateNightMarketFreshness degrades monotonically with waitSec and adds canopy rain tips in wet weather', () => {
  const waits = [0, 25, 60, 180, 420];
  const results = waits.map(waitSec =>
    evaluateNightMarketFreshness({ itemId: 'stinky-tofu', hour: 21, weather: 'clear', waitSec }),
  );
  assert.deepEqual(
    results.map(item => item.freshnessTier),
    ['piping-hot', 'piping-hot', 'ideal-eat', 'warm-softening', 'cooled'],
  );
  for (let i = 1; i < results.length; i++) {
    assert.ok(
      results[i].freshnessScore <= results[i - 1].freshnessScore,
      `expected score at waitSec=${waits[i]} (${results[i].freshnessScore}) <= waitSec=${waits[i - 1]} (${results[i - 1].freshnessScore})`,
    );
  }

  for (const weather of ['rain', 'storm', '雨']) {
    const rainy = evaluateNightMarketFreshness({ itemId: 'dongguashan-sausage', hour: 22, weather, waitSec: 15 });
    assert.equal(rainy.ok, true);
    assert.equal(rainy.isRainy, true);
    assert.equal(rainy.canopyShelter, true);
    assert.match(rainy.rainTip, /雨棚/);
    assert.match(rainy.rainTip, /趁热吃/);
    assert.match(rainy.enRainTip, /canopy|shelter/i);
    assert.match(rainy.enRainTip, /eat it hot/i);
    assert.doesNotMatch(rainy.rainTip, FORBIDDEN_ZH_RE);
    assert.doesNotMatch(rainy.enRainTip, FORBIDDEN_EN_RE);
  }

  for (const bad of [
    null,
    [],
    { itemId: 'unknown-snack', hour: 20 },
    { itemId: 'stinky-tofu', hour: -1 },
    { itemId: 'stinky-tofu', hour: 24.5 },
    { itemId: 'stinky-tofu', hour: 20, waitSec: -5 },
    { itemId: 'stinky-tofu', hour: 20, waitSec: Infinity },
  ]) {
    assert.equal(evaluateNightMarketFreshness(bad).ok, false);
    assert.equal(evaluateNightMarketFreshness(bad).code, 'INVALID_FOOD_ORDER');
  }

  // Legacy night-market menu and quoting remain untouched.
  assert.deepEqual(Object.keys(NIGHT_MARKET_MENU), ['stinky-tofu', 'sugar-oil-baba', 'spicy-crayfish']);
  const legacyOrder = quoteNightMarketOrder({
    itemId: 'stinky-tofu',
    playerPos: { x: NIGHT_MARKET_STALL.x, z: NIGHT_MARKET_STALL.z },
    hour: 21,
  });
  assert.equal(legacyOrder.ok, true);
  assert.equal(legacyOrder.priceYuan, 10);
});
