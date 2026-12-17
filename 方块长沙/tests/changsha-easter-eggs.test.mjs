import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  CHANGSHA_EASTER_EGGS,
  EASTER_EGG_CATEGORIES,
  SOURCE_TYPE,
  createEasterEggFeed,
  listEasterEggs,
  pickAmbientTopicBoard,
} from '../src/changsha-easter-eggs.mjs';

const FORBIDDEN_TOURIST_GUIDANCE_RE =
  /(打卡|拍照|摆拍|必去|攻略|明信片|印章|导览|新手引导|强制|解锁|签到|体力)/;

test('changsha-easter-eggs: >=32 eggs, 8 dimensions full coverage, authored-local & zero PointLight/rAF', async () => {
  assert.equal(SOURCE_TYPE, 'authored-local');
  assert.ok(
    CHANGSHA_EASTER_EGGS.length >= 32,
    `expected at least 32 easter eggs, got ${CHANGSHA_EASTER_EGGS.length}`,
  );

  const expectedCategories = [
    'food-noodles',
    'traffic-maze',
    'xiangjiang-fishing',
    'yuelu-campus',
    'dialect-market',
    'weather-seasons',
    'home-cozy',
    'hospital-wellness',
  ];
  assert.deepEqual(Object.keys(EASTER_EGG_CATEGORIES), expectedCategories);

  const counts = Object.fromEntries(expectedCategories.map((key) => [key, 0]));
  const ids = new Set();

  for (const egg of CHANGSHA_EASTER_EGGS) {
    assert.equal(egg.sourceType, 'authored-local');
    assert.ok(typeof egg.id === 'string' && egg.id.length > 0);
    assert.ok(!ids.has(egg.id), `duplicate egg id: ${egg.id}`);
    ids.add(egg.id);

    assert.ok(expectedCategories.includes(egg.category), `unknown category: ${egg.category}`);
    counts[egg.category] += 1;

    assert.ok(typeof egg.title === 'string' && egg.title.length >= 4);
    assert.ok(typeof egg.line === 'string' && egg.line.length >= 15);
    assert.ok(typeof egg.followUp === 'string' && egg.followUp.length >= 8);
    assert.ok(typeof egg.speaker === 'string' && egg.speaker.length >= 2);
    assert.ok(Array.isArray(egg.districts) && egg.districts.length > 0);
    assert.ok(Array.isArray(egg.weathers) && egg.weathers.length > 0);
    assert.ok(Array.isArray(egg.activities) && egg.activities.length > 0);
    assert.ok(Number.isFinite(egg.weight) && egg.weight > 0);
  }

  for (const key of expectedCategories) {
    assert.ok(counts[key] >= 4, `category ${key} should have >=4 eggs, got ${counts[key]}`);
  }

  const sourceText = await readFile(new URL('../src/changsha-easter-eggs.mjs', import.meta.url), 'utf8');
  assert.equal(/PointLight/.test(sourceText), false, 'must have 0 PointLight');
  assert.equal(/requestAnimationFrame/.test(sourceText), false, 'must have 0 rAF');
});

test('changsha-easter-eggs: zero forbidden tourist/photo/forced-guidance words', () => {
  for (const egg of CHANGSHA_EASTER_EGGS) {
    const combined = `${egg.title} ${egg.line} ${egg.followUp} ${egg.speaker} ${egg.categoryLabel}`;
    assert.equal(
      FORBIDDEN_TOURIST_GUIDANCE_RE.test(combined),
      false,
      `forbidden word found in ${egg.id}: ${combined}`,
    );
  }

  const board = pickAmbientTopicBoard({ district: 'wuyi', hour: 20, weather: 'clear', seed: 7, limit: 8 });
  assert.equal(FORBIDDEN_TOURIST_GUIDANCE_RE.test(board.title), false);
  for (const topic of board.topics) {
    const text = `${topic.title} ${topic.line} ${topic.tag} ${topic.speaker}`;
    assert.equal(FORBIDDEN_TOURIST_GUIDANCE_RE.test(text), false);
  }
});

test('listEasterEggs filters accurately including overnight hours', () => {
  const all = listEasterEggs();
  assert.equal(all.length, CHANGSHA_EASTER_EGGS.length);

  const fishingEggs = listEasterEggs({ category: 'xiangjiang-fishing' });
  assert.ok(fishingEggs.length >= 5);
  assert.ok(fishingEggs.every((egg) => egg.category === 'xiangjiang-fishing'));

  const rainEggs = listEasterEggs({ weather: 'rain' });
  assert.ok(rainEggs.length > 0);
  assert.ok(rainEggs.every((egg) => egg.weathers.includes('rain')));

  const lateNightFood = listEasterEggs({ category: 'food-noodles', hour: 2 });
  assert.ok(lateNightFood.some((egg) => egg.id === 'food-pozi-2am-jam'));

  const stoolEgg = listEasterEggs({ action: 'sit-stool' });
  assert.equal(stoolEgg.length, 1);
  assert.equal(stoolEgg[0].id, 'home-26-furniture-plastic-stool');
});

test('createEasterEggFeed: deterministic context trigger, cooldown anti-spam & seen rotation', () => {
  const feedA = createEasterEggFeed({ seed: 2026, cooldownSeconds: 30 });
  const feedB = createEasterEggFeed({ seed: 2026, cooldownSeconds: 30 });

  const firstA = feedA.evaluateTrigger({
    district: 'wuyi',
    hour: 18,
    weather: 'clear',
    activity: 'walking',
    recentAction: 'metro-exit',
    nowSeconds: 100,
  });
  const firstB = feedB.evaluateTrigger({
    district: 'wuyi',
    hour: 18,
    weather: 'clear',
    activity: 'walking',
    recentAction: 'metro-exit',
    nowSeconds: 100,
  });

  assert.equal(firstA.triggered, true);
  assert.equal(firstA.egg.id, 'traffic-wuyi-20-exits');
  assert.deepEqual(firstA, firstB);

  // 冷却期内防刷屏
  const blocked = feedA.evaluateTrigger({
    district: 'riverfront',
    hour: 18,
    weather: 'clear',
    activity: 'fishing',
    recentAction: 'line-snap',
    nowSeconds: 112,
  });
  assert.equal(blocked.triggered, false);
  assert.equal(blocked.reason, 'cooldown');
  assert.equal(blocked.cooldownRemaining, 18);
  assert.equal(blocked.egg, null);

  // 冷却结束后触发上下文最贴切彩蛋
  const fishingTrigger = feedA.evaluateTrigger({
    district: 'riverfront',
    hour: 18,
    weather: 'clear',
    activity: 'fishing',
    recentAction: 'line-snap',
    nowSeconds: 135,
  });
  assert.equal(fishingTrigger.triggered, true);
  assert.equal(fishingTrigger.egg.id, 'fishing-line-snap-excuse');

  // 已见去重轮换：同一语境连续触发应轮换不同彩蛋
  const seenIds = new Set();
  const rotateFeed = createEasterEggFeed({ seed: 99, cooldownSeconds: 10, historySize: 8 });
  for (let i = 0; i < 6; i++) {
    const res = rotateFeed.evaluateTrigger({
      district: 'old-street',
      hour: 12,
      weather: 'clear',
      activity: 'eating',
      nowSeconds: i * 15,
    });
    assert.equal(res.triggered, true);
    seenIds.add(res.egg.id);
  }
  assert.equal(seenIds.size, 6, 'seen rotation should surface 6 distinct eggs in 6 triggers');
});

test('pickAmbientTopicBoard generates deterministic, multi-dimension street board', () => {
  const board1 = pickAmbientTopicBoard({ district: 'riverfront', hour: 20, weather: 'mist', seed: 5, limit: 3 });
  const board2 = pickAmbientTopicBoard({ district: 'riverfront', hour: 20, weather: 'mist', seed: 5, limit: 3 });

  assert.deepEqual(board1, board2);
  assert.equal(board1.sourceType, 'authored-local');
  assert.equal(board1.topics.length, 3);
  assert.match(board1.title, /湘江与滨江水岸热议 Top3/);

  const categories = new Set(board1.topics.map((t) => t.category));
  assert.equal(categories.size, 3, 'top 3 board should span 3 distinct categories');
  assert.deepEqual(
    board1.topics.map((t) => t.rank),
    [1, 2, 3],
  );
});

test('defensive handling against null, non-object, NaN, and Infinity inputs', () => {
  // listEasterEggs
  assert.equal(listEasterEggs(null).length, CHANGSHA_EASTER_EGGS.length);
  assert.equal(listEasterEggs(undefined).length, CHANGSHA_EASTER_EGGS.length);
  assert.equal(listEasterEggs('invalid').length, CHANGSHA_EASTER_EGGS.length);
  assert.equal(listEasterEggs(123).length, CHANGSHA_EASTER_EGGS.length);
  assert.equal(listEasterEggs({ hour: NaN }).length, CHANGSHA_EASTER_EGGS.length);
  assert.equal(listEasterEggs({ hour: Infinity }).length, CHANGSHA_EASTER_EGGS.length);

  // createEasterEggFeed & evaluateTrigger
  const badFeed = createEasterEggFeed(null);
  assert.equal(badFeed.sourceType, 'authored-local');
  assert.equal(badFeed.getState().cooldownSeconds, 45);

  const nanFeed = createEasterEggFeed({ seed: NaN, cooldownSeconds: NaN, historySize: NaN });
  assert.equal(nanFeed.getState().seed, 1);
  assert.equal(nanFeed.getState().cooldownSeconds, 45);

  const resNull = nanFeed.evaluateTrigger(null);
  assert.equal(resNull.triggered, true);
  assert.ok(resNull.egg);

  const resNaN = nanFeed.evaluateTrigger({ hour: NaN, nowSeconds: NaN, district: 42 });
  assert.equal(resNaN.triggered, false);
  assert.equal(resNaN.reason, 'cooldown');

  // pickAmbientTopicBoard
  const boardNull = pickAmbientTopicBoard(null);
  assert.equal(boardNull.topics.length, 3);
  assert.equal(boardNull.district, 'street-default');

  const boardNaN = pickAmbientTopicBoard({ district: 123, hour: NaN, seed: Infinity, limit: NaN });
  assert.equal(boardNaN.topics.length, 3);
  assert.equal(boardNaN.sourceType, 'authored-local');
});

test('regression: strict unseen rotation on identical take-bus context & full-pool wrap-around', () => {
  const feed = createEasterEggFeed({ seed: 2026, cooldownSeconds: 45 });
  const busContext = {
    district: 'yuelu',
    hour: 7,
    weather: 'clear',
    activity: 'riding',
    recentAction: 'take-bus',
  };

  const at0 = feed.evaluateTrigger({ ...busContext, nowSeconds: 0 });
  assert.equal(at0.triggered, true);
  assert.equal(at0.egg.id, 'traffic-lishan-drift');

  const at45 = feed.evaluateTrigger({ ...busContext, nowSeconds: 45 });
  assert.equal(at45.triggered, true);
  assert.notEqual(at45.egg.id, 'traffic-lishan-drift');
  assert.notEqual(at45.egg.id, at0.egg.id);

  // 跑满整池后再触发一轮，验证全池去重并在重置后不与上一条紧邻重复
  const fullPoolFeed = createEasterEggFeed({ seed: 7, cooldownSeconds: 10 });
  const round1Ids = [];
  for (let i = 0; i < CHANGSHA_EASTER_EGGS.length; i++) {
    const res = fullPoolFeed.evaluateTrigger({ ...busContext, nowSeconds: i * 10 });
    assert.equal(res.triggered, true);
    round1Ids.push(res.egg.id);
  }
  assert.equal(new Set(round1Ids).size, CHANGSHA_EASTER_EGGS.length);

  const nextRoundFirst = fullPoolFeed.evaluateTrigger({
    ...busContext,
    nowSeconds: CHANGSHA_EASTER_EGGS.length * 10,
  });
  assert.equal(nextRoundFirst.triggered, true);
  assert.notEqual(nextRoundFirst.egg.id, round1Ids[round1Ids.length - 1]);
});

test('regression: time regression (nowSeconds < lastTriggerTime) is strictly blocked by cooldown', () => {
  const feed = createEasterEggFeed({ seed: 2026, cooldownSeconds: 45 });
  const triggered = feed.evaluateTrigger({
    district: 'wuyi',
    hour: 18,
    weather: 'clear',
    activity: 'walking',
    recentAction: 'metro-exit',
    nowSeconds: 100,
  });
  assert.equal(triggered.triggered, true);

  const regressed = feed.evaluateTrigger({
    district: 'wuyi',
    hour: 18,
    weather: 'clear',
    activity: 'walking',
    recentAction: 'metro-exit',
    nowSeconds: 99,
  });
  assert.equal(regressed.triggered, false);
  assert.equal(regressed.reason, 'cooldown');
  assert.equal(regressed.egg, null);
  assert.ok(regressed.cooldownRemaining > 0);

  // 即使 cooldownSeconds 为 0，时间倒退也必须拦截
  const zeroCooldownFeed = createEasterEggFeed({ seed: 2026, cooldownSeconds: 0 });
  assert.equal(zeroCooldownFeed.evaluateTrigger({ nowSeconds: 100 }).triggered, true);
  const zeroRegressed = zeroCooldownFeed.evaluateTrigger({ nowSeconds: 99 });
  assert.equal(zeroRegressed.triggered, false);
  assert.equal(zeroRegressed.reason, 'cooldown');
});
