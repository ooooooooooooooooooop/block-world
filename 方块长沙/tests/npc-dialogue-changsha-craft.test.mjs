import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONTEXTUAL_CHANGSHA_CHATTER,
  LOCAL_AMBIENT_DIALOGUE_POOL,
  createDialoguePicker,
  pickContextualChangshaChatter,
  pickLocalAmbientDialogue,
} from '../src/npc-dialogue.mjs';

const FORBIDDEN_ZH_RE = /拍照|打卡|合影|摆拍|摄影点|盖章|印章|明信片|游客必去|取景|出片|新手|引导|教程|教你玩|教学|攻略|任务|解锁|签到|体力|网红点/;
const FORBIDDEN_EN_RE = /\b(check[- ]?in|selfie|photo spot|tutorial|quest|unlock|stamp|postcard|guide you)\b/i;

test('pickContextualChangshaChatter deterministically matches all 6 Changsha living contexts', () => {
  const cases = [
    {
      name: '清晨嗦粉赶早 (6-9h)',
      input: { hour: 7.5, weather: 'clear', district: 'old-neighborhood', seed: 11 },
      expectedContext: 'morning-noodle',
    },
    {
      name: '杜甫江阁/湘江蓝调吹风 (18.5-20h)',
      input: { hour: 19.25, weather: 'clear', district: '杜甫江阁', seed: 22 },
      expectedContext: 'riverfront-blue-hour',
    },
    {
      name: '坡子街/五一深夜夜宵烟火 (20-24h)',
      input: { hour: 22.5, weather: 'clear', district: '坡子街', seed: 33 },
      expectedContext: 'late-night-supper',
    },
    {
      name: '长沙夏日雷雨躲雨 (rain)',
      input: { hour: 15, weather: 'rain', district: 'wuyi', seed: 44 },
      expectedContext: 'summer-storm-shelter',
    },
    {
      name: '长沙夏日雷雨躲雨 (storm)',
      input: { hour: 21, weather: 'storm', district: 'riverfront', seed: 45 },
      expectedContext: 'summer-storm-shelter',
    },
    {
      name: '橘子洲烟花夜期待',
      input: { hour: 19.5, weather: 'clear', district: 'juzizhou', seed: 55 },
      expectedContext: 'juzizhou-fireworks-eve',
    },
    {
      name: '岳麓山/校园日常闲聊',
      input: { hour: 14, weather: 'clear', district: '岳麓山', seed: 66 },
      expectedContext: 'yuelu-campus-daily',
    },
  ];

  for (const tc of cases) {
    const first = pickContextualChangshaChatter(tc.input);
    const second = pickContextualChangshaChatter(tc.input);
    assert.ok(first, `${tc.name} must return a dialogue entry`);
    assert.equal(first.contextKey, tc.expectedContext, `${tc.name} matched wrong context`);
    assert.deepEqual(first, second, `${tc.name} must be deterministic for identical inputs`);
    assert.equal(first.photoLine, null);
    assert.equal(first.version, 2);
  }

  // Boundary checks for 6-9h, 18.5-20h, and 20-24h
  assert.equal(pickContextualChangshaChatter({ hour: 6, weather: 'clear', district: 'wuyi', seed: 1 }).contextKey, 'morning-noodle');
  assert.equal(pickContextualChangshaChatter({ hour: 9, weather: 'clear', district: 'wuyi', seed: 2 }).contextKey, 'morning-noodle');
  assert.equal(pickContextualChangshaChatter({ hour: 18.5, weather: 'clear', district: 'riverfront', seed: 3 }).contextKey, 'riverfront-blue-hour');
  assert.equal(pickContextualChangshaChatter({ hour: 20, weather: 'clear', district: 'dufu-pavilion', seed: 4 }).contextKey, 'riverfront-blue-hour');
  assert.equal(pickContextualChangshaChatter({ hour: 20, weather: 'clear', district: 'wuyi', seed: 5 }).contextKey, 'late-night-supper');
  assert.equal(pickContextualChangshaChatter({ hour: 24, weather: 'clear', district: '五一广场', seed: 6 }).contextKey, 'late-night-supper');
  assert.equal(pickContextualChangshaChatter({ hour: 11, weather: 'clear', district: 'campus', seed: 7 }).contextKey, 'yuelu-campus-daily');
  assert.equal(pickContextualChangshaChatter({ hour: 20.5, weather: 'clear', district: '橘子洲', seed: 8 }).contextKey, 'juzizhou-fireworks-eve');
});

test('all 6 contextual chatter pools are bilingual, richly Changsha-flavored, and strictly free of forbidden tourist/tutorial phrasing', () => {
  const expectedContexts = [
    'morning-noodle',
    'riverfront-blue-hour',
    'late-night-supper',
    'summer-storm-shelter',
    'juzizhou-fireworks-eve',
    'yuelu-campus-daily',
  ];

  const allChineseLines = [];

  for (const key of expectedContexts) {
    const group = CONTEXTUAL_CHANGSHA_CHATTER[key];
    assert.ok(group, `Missing context group: ${key}`);
    assert.ok(typeof group.label === 'string' && group.label.trim().length >= 4);
    assert.ok(Array.isArray(group.entries) && group.entries.length >= 3, `${key} must have >= 3 entries`);

    const seenIds = new Set();
    for (const entry of group.entries) {
      assert.ok(typeof entry.id === 'string' && entry.id.length > 0);
      assert.equal(seenIds.has(entry.id), false, `Duplicate id ${entry.id}`);
      seenIds.add(entry.id);

      for (const field of ['greeting', 'followUp', 'storyTurn']) {
        const zh = entry[field];
        assert.equal(typeof zh, 'string', `${entry.id}.${field} must be string`);
        assert.ok(zh.trim().length >= 16, `${entry.id}.${field} is too short`);
        assert.match(zh, /[\u4e00-\u9fff]/, `${entry.id}.${field} must contain Chinese text`);
        assert.equal(
          FORBIDDEN_ZH_RE.test(zh),
          false,
          `Forbidden tourist/tutorial term found in ${entry.id}.${field}: ${zh}`,
        );
        allChineseLines.push(zh);

        const en = entry.en?.[field];
        assert.equal(typeof en, 'string', `${entry.id}.en.${field} must be string`);
        assert.ok(en.trim().length >= 20, `${entry.id}.en.${field} is too short`);
        assert.match(en, /[A-Za-z]/, `${entry.id}.en.${field} must contain English text`);
        assert.equal(
          FORBIDDEN_EN_RE.test(en),
          false,
          `Forbidden English tourist/tutorial term found in ${entry.id}.en.${field}: ${en}`,
        );
      }
    }

    // Multiple seeds should deterministically cover multiple entries in the pool
    const pickedIds = new Set();
    for (let seed = 0; seed < 24; seed += 1) {
      const probe = {
        'morning-noodle': { hour: 7, weather: 'clear', district: 'old-neighborhood', seed },
        'riverfront-blue-hour': { hour: 19, weather: 'clear', district: 'dufu-pavilion', seed },
        'late-night-supper': { hour: 22, weather: 'clear', district: 'pozi', seed },
        'summer-storm-shelter': { hour: 16, weather: 'storm', district: 'wuyi', seed },
        'juzizhou-fireworks-eve': { hour: 20, weather: 'clear', district: 'juzizhou', seed },
        'yuelu-campus-daily': { hour: 15, weather: 'clear', district: 'yuelu', seed },
      }[key];
      const res = pickContextualChangshaChatter(probe);
      assert.equal(res.contextKey, key);
      pickedIds.add(res.id);
    }
    assert.ok(pickedIds.size >= 2, `${key} should rotate across multiple entries across seeds`);
  }

  const combinedZh = allChineseLines.join('\n');
  for (const flavorWord of ['韵味', '嗦粉', '恰夜宵', '吹江风']) {
    assert.ok(combinedZh.includes(flavorWord), `Expected authentic Changsha flavor word "${flavorWord}" in chatter pool`);
  }
});

test('pickLocalAmbientDialogue and createDialoguePicker seamlessly integrate contextual chatter without breaking legacy behavior', () => {
  // Legacy call without hour/district stays on LOCAL_AMBIENT_DIALOGUE_POOL
  const legacy = pickLocalAmbientDialogue({ zoneId: 'wuyi', role: 'tea-clerk', time: 'day', weather: 'clear', seed: 42 });
  assert.ok(legacy && legacy.id.startsWith('wuyi-day-clear-'));
  assert.equal(legacy.contextKey, undefined);

  // Contextual call with hour & district integrates pickContextualChangshaChatter
  const picker = createDialoguePicker(null, null, { useLocalFallback: true });
  const blueHour = picker.pick({
    zoneId: 'riverfront',
    district: '杜甫江阁',
    hour: 19.2,
    weather: 'clear',
    time: 'night',
    npcSeed: 9,
  });
  assert.ok(blueHour);
  assert.equal(blueHour.contextKey, 'riverfront-blue-hour');
  assert.equal(blueHour.zoneId, 'riverfront');
  assert.equal(FORBIDDEN_ZH_RE.test(`${blueHour.greeting}${blueHour.followUp}${blueHour.storyTurn}`), false);

  const storm = picker.pick({
    zoneId: 'old-street',
    district: '坡子街',
    hour: 16.5,
    weather: 'storm',
    time: 'day',
    npcSeed: 12,
  });
  assert.ok(storm);
  assert.equal(storm.contextKey, 'summer-storm-shelter');
  assert.equal(storm.weather, 'rain');
});

test('NPC noodle prices align 1:1 with exported NOODLE_MAINS and NOODLE_EXTRAS truth source (zh & en)', async () => {
  const { NOODLE_MAINS, NOODLE_EXTRAS } = await import('../src/noodle-shop.mjs');
  const mainsById = new Map(Object.values(NOODLE_MAINS).map((item) => [item.id, item]));
  const extrasById = new Map(Object.values(NOODLE_EXTRAS).map((item) => [item.id, item]));

  const shreddedPork = mainsById.get('shredded-pork')?.price;
  const spicyBeef = mainsById.get('spicy-beef')?.price;
  const friedEgg = extrasById.get('fried-egg')?.price;
  const braisedEgg = extrasById.get('braised-egg')?.price;
  const dryMix = extrasById.get('dry-mix')?.price;

  assert.equal(shreddedPork, 12);
  assert.equal(spicyBeef, 20);
  assert.equal(friedEgg, 3);
  assert.equal(braisedEgg, 2);
  assert.equal(dryMix, 1);

  const zhNum = new Map([
    [12, '十二'],
    [13, '十三'],
    [15, '十五'],
    [20, '二十'],
  ]);
  const enNum = new Map([
    [12, 'twelve'],
    [13, 'thirteen'],
    [20, 'twenty'],
  ]);

  const ambientById = new Map();
  for (const times of Object.values(LOCAL_AMBIENT_DIALOGUE_POOL)) {
    for (const weathers of Object.values(times)) {
      for (const entries of Object.values(weathers)) {
        for (const entry of entries) {
          ambientById.set(entry.id, entry);
          const zhCombined = `${entry.greeting}${entry.followUp}${entry.storyTurn}`;
          assert.equal(
            FORBIDDEN_ZH_RE.test(zhCombined),
            false,
            `Forbidden zh term found in ${entry.id}`,
          );
        }
      }
    }
  }

  const contextualById = new Map();
  for (const group of Object.values(CONTEXTUAL_CHANGSHA_CHATTER)) {
    for (const entry of group.entries) {
      contextualById.set(entry.id, entry);
    }
  }

  // Exact arithmetic alignment against NOODLE_MAINS + NOODLE_EXTRAS
  assert.ok(
    ambientById.get('wuyi-day-clear-elder-1').greeting.includes(
      `${zhNum.get(shreddedPork)}块钱的肉丝粉，加个煎蛋${zhNum.get(shreddedPork + friedEgg)}块`,
    ),
  );
  assert.ok(
    ambientById.get('old-street-day-clear-elder-1').followUp.includes(
      `${zhNum.get(spicyBeef)}块钱一碗麻辣牛肉粉`,
    ),
  );
  assert.ok(
    ambientById.get('yuelu-day-clear-student-1').storyTurn.includes(
      `${zhNum.get(shreddedPork + dryMix)}块钱一碗干捞肉丝粉`,
    ),
  );
  assert.ok(
    ambientById.get('martyrs-day-clear-elder-1').followUp.includes(
      `${zhNum.get(shreddedPork)}块钱的肉丝粉`,
    ),
  );
  assert.ok(
    ambientById.get('neighborhood-day-clear-elder-1').followUp.includes(
      `${zhNum.get(shreddedPork + dryMix + braisedEgg)}块钱一碗干捞肉丝粉加卤蛋`,
    ),
  );
  assert.ok(
    ambientById.get('neighborhood-night-rain-elder-1').greeting.includes(
      `肉丝粉${zhNum.get(shreddedPork)}块，加个煎蛋${zhNum.get(shreddedPork + friedEgg)}块`,
    ),
  );

  const ctx1 = contextualById.get('ctx-morning-noodle-1');
  assert.ok(ctx1.greeting.includes(`${zhNum.get(shreddedPork)}块钱一碗肉丝粉`));
  assert.match(ctx1.en.greeting, new RegExp(`\\b${enNum.get(shreddedPork)}-yuan shredded-pork rice noodle\\b`, 'i'));

  const ctx2 = contextualById.get('ctx-morning-noodle-2');
  assert.ok(ctx2.greeting.includes(`${zhNum.get(spicyBeef)}块钱一碗麻辣牛肉粉`));
  assert.match(ctx2.en.greeting, new RegExp(`\\b${enNum.get(spicyBeef)} yuan for spicy beef rice noodles\\b`, 'i'));

  const ctx3 = contextualById.get('ctx-morning-noodle-3');
  assert.ok(ctx3.greeting.includes(`${zhNum.get(shreddedPork + dryMix)}块钱的干捞肉丝粉`));
  assert.match(ctx3.en.greeting, new RegExp(`\\b${enNum.get(shreddedPork + dryMix)}-yuan dry-mixed shredded-pork rice noodle\\b`, 'i'));

  // Non-noodle-shop street jelly dessert lines remain untouched
  assert.ok(ambientById.get('old-street-night-clear-elder-1').greeting.includes('端碗凉粉'));
  assert.ok(contextualById.get('ctx-late-night-supper-3').followUp.includes('冰凉粉'));

  // Anti-false-green guard: forbid stale below-truth noodle prices across all ambient & contextual pools
  const staleZhPriceRe =
    /(?:[六七八]|[678])块钱(?:的|一两|一碗)?(?:肉丝粉|光头粉|拌粉|猪油拌粉)|(?:七|十|7|10)块钱(?:一两|一碗)?(?:原汤)?牛肉粉|八块钱加个煎蛋/;
  const staleEnPriceRe =
    /\b(?:six|seven|eight|6|7|8)[- ]yuan\s+(?:shredded-pork|lard-tossed)\s+rice noodle\b|\b(?:seven|ten|7|10)\s+yuan\s+for\s+beef\b/i;

  for (const [id, entry] of [...ambientById.entries(), ...contextualById.entries()]) {
    for (const field of ['greeting', 'followUp', 'storyTurn']) {
      assert.equal(
        staleZhPriceRe.test(entry[field]),
        false,
        `Stale below-truth zh noodle price in ${id}.${field}: ${entry[field]}`,
      );
      if (entry.en?.[field]) {
        assert.equal(
          staleEnPriceRe.test(entry.en[field]),
          false,
          `Stale below-truth en noodle price in ${id}.en.${field}: ${entry.en[field]}`,
        );
      }
    }
  }
});
