import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  CHIME_NOTES,
  DIALECT_ENTRIES,
  SPINNER_SLICES,
  createSpinnerState,
  createWindChimeState,
  evaluateSnackWheelCraving,
  evaluateWindowChimeMood,
  getDialectEntries,
  getSpinnerSlices,
  pickDialectSlip,
  pluckWindChime,
  spinToyWheel,
  stepToyWheel,
  stepWindChime,
  summarizeHomeToys,
} from '../src/home-toys.mjs';

test('evaluateWindowChimeMood: reflects Changsha 19.05h blue hour, rainy night, and sunny midday', () => {
  const blueHour = evaluateWindowChimeMood({ weather: 'clear', hour: 19.05, windLevel: 0.4 });
  assert.ok(Object.isFrozen(blueHour));
  assert.equal(blueHour.timbre, 'crisp-river-glass');
  assert.ok(Number.isFinite(blueHour.noteTempoBpm) && blueHour.noteTempoBpm >= 48 && blueHour.noteTempoBpm <= 108);
  assert.ok(Number.isFinite(blueHour.volumeScale) && blueHour.volumeScale >= 0.4 && blueHour.volumeScale <= 0.95);
  assert.match(blueHour.moodTextZh, /蓝调|江风|清脆/);
  assert.match(blueHour.moodTextEn, /Blue-hour|Xiang River|crisp/i);

  const rainyNight = evaluateWindowChimeMood({ weather: 'rain', hour: 22.5, windLevel: 0.35 });
  assert.equal(rainyNight.timbre, 'soft-rain-porcelain');
  assert.match(rainyNight.moodTextZh, /雨夜|雨声|柔和空灵/);
  assert.match(rainyNight.moodTextEn, /rain|soothing|eaves/i);

  const sunnyMidday = evaluateWindowChimeMood({ weather: 'clear', hour: 13.5, windLevel: 0.5 });
  assert.equal(sunnyMidday.timbre, 'bright-bamboo-sun');
  assert.match(sunnyMidday.moodTextZh, /晴朗午后|轻快|明朗/);
  assert.match(sunnyMidday.moodTextEn, /sunlight|lively/i);

  assert.ok(sunnyMidday.noteTempoBpm > blueHour.noteTempoBpm);
  assert.ok(blueHour.noteTempoBpm > rainyNight.noteTempoBpm);
  assert.ok(sunnyMidday.volumeScale > rainyNight.volumeScale);
});

test('evaluateWindowChimeMood: handles storm/fog/overcast/dawn/object weather and defends against NaN or empty args', () => {
  const storm = evaluateWindowChimeMood({ weather: { kind: 'storm' }, hour: 21, windLevel: 0.9 });
  assert.equal(storm.timbre, 'deep-storm-bronze');
  assert.ok(storm.noteTempoBpm >= 48 && storm.noteTempoBpm <= 116);

  const fog = evaluateWindowChimeMood({ weather: 'mist', hour: 7, windLevel: 0.2 });
  assert.equal(fog.timbre, 'warm-mist-ceramic');

  const dawn = evaluateWindowChimeMood({ weather: 'clear', hour: 7.5, windLevel: 0.3 });
  assert.equal(dawn.timbre, 'soft-dawn-copper');

  const clearNight = evaluateWindowChimeMood({ weather: 'clear', hour: 1.5, windLevel: 0.2 });
  assert.equal(clearNight.timbre, 'gentle-night-jade');

  for (const badInput of [
    undefined,
    null,
    {},
    { weather: null, hour: NaN, windLevel: NaN },
    { weather: 'unknown', hour: -50, windLevel: 999 },
    { weather: 42, hour: Infinity, windLevel: -10 },
  ]) {
    const res = evaluateWindowChimeMood(badInput);
    assert.ok(Object.isFrozen(res));
    assert.equal(typeof res.timbre, 'string');
    assert.ok(res.timbre.length > 0);
    assert.ok(Number.isFinite(res.noteTempoBpm) && res.noteTempoBpm >= 36 && res.noteTempoBpm <= 132);
    assert.ok(Number.isFinite(res.volumeScale) && res.volumeScale >= 0.25 && res.volumeScale <= 1.0);
    assert.ok(res.moodTextZh.length > 0 && res.moodTextEn.length > 0);
  }
});

test('evaluateSnackWheelCraving: covers all 7 Changsha snacks with 1:1 budgets and rainy late-night healing peak', () => {
  const rainyNoodles = evaluateSnackWheelCraving({ sliceName: '南门口嗦粉', hour: 23.5, weather: 'rain' });
  assert.ok(Object.isFrozen(rainyNoodles));
  assert.equal(rainyNoodles.snackId, 'rice-noodles');
  assert.equal(rainyNoodles.budgetMinYuan, 10);
  assert.equal(rainyNoodles.budgetMaxYuan, 16);
  assert.ok(rainyNoodles.cozyScore >= 0.97);
  assert.match(rainyNoodles.cravingTextZh, /深夜|雨|骨头汤/);
  assert.match(rainyNoodles.cravingTextEn, /rain|bone-broth|noodles/i);
  assert.match(rainyNoodles.budgetHintZh, /10–16 长沙币/);

  const rainyTofu = evaluateSnackWheelCraving({ sliceName: '坡子街臭豆腐', hour: 23, weather: 'rain' });
  assert.equal(rainyTofu.snackId, 'stinky-tofu');
  assert.equal(rainyTofu.budgetMinYuan, 10);
  assert.equal(rainyTofu.budgetMaxYuan, 15);
  assert.ok(rainyTofu.cozyScore >= 0.96);
  assert.match(rainyTofu.cravingTextZh, /雨夜|滚烫臭豆腐/);

  const snacks = [
    ['坡子街臭豆腐', 'stinky-tofu', 10, 15],
    ['火宫殿糖油粑粑', 'sugar-oil-baba', 6, 10],
    ['口味虾', 'spicy-crayfish', 48, 88],
    ['茶颜悦色', 'milk-tea', 15, 18],
    ['冬瓜山肉肠', 'dongguashan-sausage', 3, 10],
    ['南门口嗦粉', 'rice-noodles', 10, 16],
    ['文庙坪刮凉粉', 'mung-bean-jelly', 6, 8],
  ];

  for (const [name, expectedId, minYuan, maxYuan] of snacks) {
    const res = evaluateSnackWheelCraving({ sliceName: name, hour: 22, weather: 'clear' });
    assert.equal(res.snackId, expectedId);
    assert.equal(res.sliceName, name);
    assert.equal(res.budgetMinYuan, minYuan);
    assert.equal(res.budgetMaxYuan, maxYuan);
    assert.ok(Number.isFinite(res.cozyScore) && res.cozyScore >= 0 && res.cozyScore <= 1);
    assert.ok(res.cravingTextZh.length > 0 && res.cravingTextEn.length > 0);
    assert.ok(res.budgetHintZh.length > 0 && res.budgetHintEn.length > 0);
  }

  const morningNoodles = evaluateSnackWheelCraving({ sliceName: '南门口嗦粉', hour: 7.5, weather: 'clear' });
  assert.match(morningNoodles.cravingTextZh, /清晨|头锅/);

  const sunnyJelly = evaluateSnackWheelCraving({ sliceName: '文庙坪刮凉粉', hour: 14, weather: 'clear' });
  assert.ok(sunnyJelly.cozyScore >= 0.93);
  assert.match(sunnyJelly.cravingTextZh, /晴天午后|降暑/);
});

test('evaluateSnackWheelCraving: handles empty, custom, and malformed inputs safely', () => {
  for (const badInput of [
    undefined,
    null,
    {},
    { sliceName: '   ', hour: NaN, weather: null },
    { sliceName: '老街葱油粑粑', hour: -3, weather: 'rain' },
  ]) {
    const res = evaluateSnackWheelCraving(badInput);
    assert.ok(Object.isFrozen(res));
    assert.equal(res.snackId, 'custom-snack');
    assert.ok(res.sliceName.length > 0);
    assert.ok(Number.isFinite(res.cozyScore) && res.cozyScore >= 0 && res.cozyScore <= 1);
    assert.ok(res.budgetMinYuan > 0 && res.budgetMaxYuan >= res.budgetMinYuan);
    assert.ok(res.cravingTextZh.length > 0 && res.cravingTextEn.length > 0);
  }
});

test('home-toys: preserves all existing exports and respects product constitution red lines', async () => {
  assert.equal(getDialectEntries(), DIALECT_ENTRIES);
  assert.equal(getSpinnerSlices(), SPINNER_SLICES);
  assert.equal(CHIME_NOTES.length, 5);
  assert.equal(pickDialectSlip('changsha').id, pickDialectSlip('changsha').id);

  let chime = pluckWindChime(createWindChimeState(), 0.7, 500);
  chime = stepWindChime(chime, 0.1);
  let wheel = spinToyWheel(createSpinnerState(), 14, 7);
  wheel = stepToyWheel(wheel, 0.1);
  const summary = summarizeHomeToys({ chime, spinner: wheel, seedOrDate: 7 });
  assert.equal(summary.chimeCount, 1);
  assert.equal(summary.spinCount, 1);

  const src = await readFile(new URL('../src/home-toys.mjs', import.meta.url), 'utf8');
  assert.equal(/\bPointLight\b/.test(src), false, 'must not allocate PointLight');
  assert.equal(/\brequestAnimationFrame\b/.test(src), false, 'must not call requestAnimationFrame');
  assert.equal(/打卡|摆拍|印章|明信片|新手引导|强制教程/.test(src), false, 'must not include tourist/tutorial wording');
});
