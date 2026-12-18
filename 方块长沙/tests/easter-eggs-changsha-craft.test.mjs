import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  CHANGSHA_EASTER_EGGS,
  CHANGSHA_STREET_ENCOUNTERS,
  EASTER_EGG_CATEGORIES,
  SOURCE_TYPE,
  createEasterEggFeed,
  evaluateStreetEncounter,
  listEasterEggs,
  pickAmbientTopicBoard,
} from '../src/changsha-easter-eggs.mjs';

const FORBIDDEN_TOURIST_GUIDANCE_RE =
  /(打卡|拍照|摆拍|必去|攻略|明信片|印章|导览|新手引导|强制|解锁|签到|体力|收集任务|成就奖励)/;

test('CHANGSHA_STREET_ENCOUNTERS: >=6 soulful Changsha encounters, bilingual titles, rich scenes & ambient audio cues', async () => {
  assert.ok(Array.isArray(CHANGSHA_STREET_ENCOUNTERS));
  assert.ok(Object.isFrozen(CHANGSHA_STREET_ENCOUNTERS));
  assert.ok(
    CHANGSHA_STREET_ENCOUNTERS.length >= 6,
    `expected at least 6 street encounters, got ${CHANGSHA_STREET_ENCOUNTERS.length}`,
  );

  const expectedCoreIds = [
    'xiangjiang-dusk-huagu-sax',
    'taiping-alley-orange-cat',
    'wuyi-underpass-guitar-busker',
    'xiangjiang-post-rain-double-rainbow',
    'juzizhou-low-flying-gulls',
    'old-street-morning-noodle-queue',
  ];
  const idSet = new Set(CHANGSHA_STREET_ENCOUNTERS.map((item) => item.id));
  assert.equal(idSet.size, CHANGSHA_STREET_ENCOUNTERS.length, 'encounter ids must be unique');
  for (const id of expectedCoreIds) {
    assert.ok(idSet.has(id), `missing core Changsha encounter: ${id}`);
  }

  for (const enc of CHANGSHA_STREET_ENCOUNTERS) {
    assert.ok(Object.isFrozen(enc));
    assert.equal(enc.sourceType, SOURCE_TYPE);
    assert.ok(typeof enc.title?.zh === 'string' && enc.title.zh.length >= 6);
    assert.ok(typeof enc.title?.en === 'string' && enc.title.en.length >= 10);
    assert.equal(enc.titleZh, enc.title.zh);
    assert.equal(enc.titleEn, enc.title.en);
    assert.ok(typeof enc.scene === 'string' && enc.scene.length >= 40);
    assert.ok(typeof enc.sceneEn === 'string' && enc.sceneEn.length >= 40);
    assert.ok(typeof enc.ambientSound?.zh === 'string' && enc.ambientSound.zh.length >= 10);
    assert.ok(typeof enc.ambientSound?.en === 'string' && enc.ambientSound.en.length >= 10);
    assert.ok(Array.isArray(enc.ambientSound?.cues) && enc.ambientSound.cues.length >= 2);
    assert.ok(Array.isArray(enc.districts) && enc.districts.length >= 1);
    assert.ok(Array.isArray(enc.weathers) && enc.weathers.length >= 1);

    const combinedText = `${enc.title.zh} ${enc.title.en} ${enc.scene} ${enc.sceneEn} ${enc.ambientSound.zh}`;
    assert.equal(
      FORBIDDEN_TOURIST_GUIDANCE_RE.test(combinedText),
      false,
      `forbidden tourist/task wording in ${enc.id}: ${combinedText}`,
    );
  }

  const sourceText = await readFile(new URL('../src/changsha-easter-eggs.mjs', import.meta.url), 'utf8');
  assert.equal(/PointLight/.test(sourceText), false, 'must have 0 PointLight');
  assert.equal(/requestAnimationFrame/.test(sourceText), false, 'must have 0 requestAnimationFrame');
});

test('evaluateStreetEncounter: naturally matches iconic Changsha moments by district, hour, weather & post-rain state', () => {
  // 1. 湘江傍晚：花鼓戏与萨克斯
  const duskRiver = evaluateStreetEncounter({
    district: 'xiangjiang',
    hour: 19,
    weather: 'clear',
    justStoppedRaining: false,
    seed: 1,
  });
  assert.equal(duskRiver.id, 'xiangjiang-dusk-huagu-sax');
  assert.equal(duskRiver.matchedReason, 'district-time-harmony');
  assert.ok(duskRiver.titleZh.includes('花鼓戏'));
  assert.ok(duskRiver.ambientSound.zh.includes('萨克斯'));

  // 2. 太平街午后：青砖墙根晒太阳的胖橘猫
  const taipingCat = evaluateStreetEncounter({
    district: 'taiping',
    hour: 14,
    weather: 'clear',
    justStoppedRaining: false,
    seed: 2,
  });
  assert.equal(taipingCat.id, 'taiping-alley-orange-cat');
  assert.ok(taipingCat.scene.includes('胖橘猫'));

  // 3. 五一地下通道：傍晚/雨夜吉他弹唱
  const wuyiBusker = evaluateStreetEncounter({
    district: 'wuyi',
    hour: 20,
    weather: 'rain',
    justStoppedRaining: false,
    seed: 3,
  });
  assert.equal(wuyiBusker.id, 'wuyi-underpass-guitar-busker');
  assert.ok(wuyiBusker.scene.includes('木吉他'));

  // 4. 雨后湘江：水汽散开的双彩虹
  const postRainRainbow = evaluateStreetEncounter({
    district: 'xiangjiang',
    hour: 16,
    weather: 'mist',
    justStoppedRaining: true,
    seed: 4,
  });
  assert.equal(postRainRainbow.id, 'xiangjiang-post-rain-double-rainbow');
  assert.equal(postRainRainbow.matchedReason, 'post-rain-phenomenon');
  assert.ok(postRainRainbow.titleZh.includes('双彩虹'));

  // 非雨后场景不会强行触发雨后双彩虹
  const dryAfternoonRiver = evaluateStreetEncounter({
    district: 'xiangjiang',
    hour: 16,
    weather: 'clear',
    justStoppedRaining: false,
    seed: 4,
  });
  assert.notEqual(dryAfternoonRiver.id, 'xiangjiang-post-rain-double-rainbow');

  // 5. 橘子洲头白天：低飞掠水的江鸥
  const juzizhouGulls = evaluateStreetEncounter({
    district: 'juzizhou',
    hour: 10,
    weather: 'clear',
    justStoppedRaining: false,
    seed: 5,
  });
  assert.equal(juzizhouGulls.id, 'juzizhou-low-flying-gulls');
  assert.ok(juzizhouGulls.scene.includes('江鸥'));

  // 6. 老街清晨：老粉馆长队与炭火香
  const morningNoodle = evaluateStreetEncounter({
    district: 'old-street',
    hour: 7,
    weather: 'mist',
    justStoppedRaining: false,
    seed: 6,
  });
  assert.equal(morningNoodle.id, 'old-street-morning-noodle-queue');
  assert.ok(morningNoodle.scene.includes('蜂窝煤'));
});

test('evaluateStreetEncounter: supports district/weather aliases and deterministic immutable output', () => {
  const a = evaluateStreetEncounter({
    district: 'riverfront',
    hour: 19,
    weather: 'sunny',
    seed: 42,
  });
  const b = evaluateStreetEncounter({
    district: 'xiangjiang',
    hour: 19,
    weather: 'clear',
    seed: 42,
  });
  assert.deepEqual(a, b);
  assert.ok(Object.isFrozen(a));
  assert.equal(a.id, 'xiangjiang-dusk-huagu-sax');

  const aliasTaiping = evaluateStreetEncounter({ district: 'taiping-street', hour: 13, weather: 'clear' });
  assert.equal(aliasTaiping.id, 'taiping-alley-orange-cat');

  const aliasOrangeIsle = evaluateStreetEncounter({ district: 'orange-isle', hour: 11, weather: 'clear' });
  assert.equal(aliasOrangeIsle.id, 'juzizhou-low-flying-gulls');
});

test('evaluateStreetEncounter: defensive fallback for malformed, null, NaN, Infinity & out-of-range inputs', () => {
  const defaultRes = evaluateStreetEncounter();
  assert.equal(defaultRes.district, 'xiangjiang');
  assert.equal(defaultRes.hour, 19);
  assert.equal(defaultRes.weather, 'clear');
  assert.equal(defaultRes.justStoppedRaining, false);
  assert.equal(defaultRes.id, 'xiangjiang-dusk-huagu-sax');

  for (const badInput of [null, undefined, 'xiangjiang', 123, []]) {
    const res = evaluateStreetEncounter(badInput);
    assert.ok(res.encounter);
    assert.equal(res.sourceType, SOURCE_TYPE);
    assert.equal(res.id, 'xiangjiang-dusk-huagu-sax');
  }

  const weirdFields = evaluateStreetEncounter({
    district: '   ',
    hour: NaN,
    weather: 'meteor-shower',
    justStoppedRaining: 'yes',
    seed: Infinity,
  });
  assert.equal(weirdFields.district, 'xiangjiang');
  assert.equal(weirdFields.hour, 19);
  assert.equal(weirdFields.weather, 'clear');
  assert.equal(weirdFields.justStoppedRaining, false);
  assert.equal(weirdFields.seed, 0);
  assert.ok(weirdFields.encounter);

  // 负数和超出 24 小时的数值应安全取模归一化
  const wrappedMorning = evaluateStreetEncounter({
    district: 'old-street',
    hour: 31, // 31 % 24 === 7
    weather: 'fog',
  });
  assert.equal(wrappedMorning.hour, 7);
  assert.equal(wrappedMorning.weather, 'mist');
  assert.equal(wrappedMorning.id, 'old-street-morning-noodle-queue');

  const negativeHour = evaluateStreetEncounter({
    district: 'xiangjiang',
    hour: -5, // (-5 + 24) === 19
    weather: 'clear',
  });
  assert.equal(negativeHour.hour, 19);
  assert.equal(negativeHour.id, 'xiangjiang-dusk-huagu-sax');
});

test('backwards compatibility: all legacy exports remain intact', () => {
  assert.equal(SOURCE_TYPE, 'authored-local');
  assert.ok(CHANGSHA_EASTER_EGGS.length >= 32);
  assert.ok(Object.keys(EASTER_EGG_CATEGORIES).length === 8);
  assert.equal(typeof listEasterEggs, 'function');
  assert.equal(typeof createEasterEggFeed, 'function');
  assert.equal(typeof pickAmbientTopicBoard, 'function');
});
