import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  createTaxiRideSession,
  evaluateTaxiRideComfort,
  pickTaxiCabinBanter,
} from '../src/taxi-ride-session.mjs';

const FORBIDDEN_ZH_RE = /拍照|打卡|合影|摆拍|摄影点|盖章|印章|明信片|游客必去|取景|出片|新手|引导|教程|教你玩|教学|攻略|任务|解锁|签到|体力|网红/;
const FORBIDDEN_EN_RE = /\b(check[- ]?in|selfie|photo spot|tutorial|quest|unlock|stamp|postcard|guide you|must[- ]?visit|influencer)\b/i;

function assertCleanBilingualText(zh, en, label) {
  assert.equal(typeof zh, 'string', `${label}.zh must be string`);
  assert.ok(zh.trim().length >= 6, `${label}.zh must be non-empty`);
  assert.match(zh, /[\u4e00-\u9fff]/, `${label}.zh must contain Chinese`);
  assert.equal(FORBIDDEN_ZH_RE.test(zh), false, `Forbidden Chinese wording in ${label}: ${zh}`);

  assert.equal(typeof en, 'string', `${label}.en must be string`);
  assert.ok(en.trim().length >= 10, `${label}.en must be non-empty`);
  assert.match(en, /[A-Za-z]/, `${label}.en must contain English`);
  assert.equal(FORBIDDEN_EN_RE.test(en), false, `Forbidden English wording in ${label}: ${en}`);
}

test('pickTaxiCabinBanter captures Juzizhou Bridge river lights, Wuyi evening rush chat, and rainy-night defog & umbrella care', () => {
  const bridge = pickTaxiCabinBanter({
    destinationDistrict: 'yuelu',
    hour: 20,
    weather: 'clear',
    crossingRiver: true,
    seed: 0,
  });
  assert.equal(bridge.sceneKey, 'bridge-river-view');
  assert.equal(bridge.driverTone, 'river-proud');
  assert.equal(bridge.cabinAction, 'crack-window-breeze');
  assert.equal(bridge.umbrellaReminder, false);
  assert.match(bridge.zh, /橘子洲大桥|湘江|江风/);
  assertCleanBilingualText(bridge.zh, bridge.en, 'bridge');

  const bridgeAlt = pickTaxiCabinBanter({
    destinationDistrict: 'yuelu',
    hour: 20,
    weather: 'clear',
    crossingRiver: true,
    seed: 1,
  });
  assert.notEqual(bridgeAlt.zh, bridge.zh, 'Different seeds should vary bridge banter');
  assert.deepEqual(
    bridge,
    pickTaxiCabinBanter({ destinationDistrict: 'yuelu', hour: 20, weather: 'clear', crossingRiver: true, seed: 0 }),
    'Identical inputs must be deterministic',
  );

  const wuyiRush = pickTaxiCabinBanter({
    destinationDistrict: 'wuyi',
    hour: 18.5,
    weather: 'clear',
    crossingRiver: false,
    seed: 0,
  });
  assert.equal(wuyiRush.sceneKey, 'wuyi-rush-chat');
  assert.equal(wuyiRush.driverTone, 'rush-easygoing');
  assert.match(wuyiRush.zh, /五一路|五一广场/);
  assertCleanBilingualText(wuyiRush.zh, wuyiRush.en, 'wuyiRush');

  const rainyNight = pickTaxiCabinBanter({
    destinationDistrict: 'pozi',
    hour: 22,
    weather: 'rain',
    crossingRiver: false,
    seed: 0,
  });
  assert.equal(rainyNight.sceneKey, 'rainy-night-care');
  assert.equal(rainyNight.defogActive, true);
  assert.equal(rainyNight.umbrellaReminder, true);
  assert.equal(rainyNight.cabinAction, 'defog-and-warm');
  assert.match(rainyNight.zh, /除雾/);
  assert.match(rainyNight.zh, /伞/);
  assertCleanBilingualText(rainyNight.zh, rainyNight.en, 'rainyNight');

  const rainyDay = pickTaxiCabinBanter({
    destinationDistrict: 'nanmenkou',
    hour: 14,
    weather: 'storm',
    crossingRiver: false,
    seed: 2,
  });
  assert.equal(rainyDay.sceneKey, 'rainy-day-care');
  assert.equal(rainyDay.defogActive, true);
  assert.equal(rainyDay.umbrellaReminder, true);
  assert.match(rainyDay.zh, /除雾/);
  assert.match(rainyDay.zh, /伞/);
  assertCleanBilingualText(rainyDay.zh, rainyDay.en, 'rainyDay');
});

test('pickTaxiCabinBanter recommends authentic local old eateries for all 5 Changsha destinations with zero tourist phrasing', () => {
  const destinations = [
    { input: 'wuyi', alias: '五一广场', canonical: 'wuyi' },
    { input: 'nanmenkou', alias: '南门口', canonical: 'nanmenkou' },
    { input: 'pozi', alias: '坡子街', canonical: 'pozi' },
    { input: 'yuelu', alias: '岳麓山', canonical: 'yuelu' },
    { input: 'south-station', alias: '高铁南站', canonical: 'south-station' },
  ];

  const seenSpotNames = new Set();

  for (const { input, alias, canonical } of destinations) {
    const byEn = pickTaxiCabinBanter({ destinationDistrict: input, hour: 13, weather: 'clear', seed: 0 });
    const byZh = pickTaxiCabinBanter({ destinationDistrict: alias, hour: 13, weather: 'clear', seed: 0 });
    assert.equal(byEn.district, canonical);
    assert.equal(byZh.district, canonical);
    assert.equal(byEn.sceneKey, 'destination-local-tip');
    assert.deepEqual(byEn, byZh);

    const districtSpots = new Set();
    for (let seed = 0; seed < 3; seed++) {
      const tip = pickTaxiCabinBanter({ destinationDistrict: input, hour: 21, weather: 'clear', seed });
      assertCleanBilingualText(tip.zh, tip.en, `${canonical}#${seed}`);
      assertCleanBilingualText(tip.localSpot.nameZh, tip.localSpot.nameEn, `${canonical}.spotName#${seed}`);
      assertCleanBilingualText(tip.localSpot.tipZh, tip.localSpot.tipEn, `${canonical}.spotTip#${seed}`);
      districtSpots.add(tip.localSpot.nameZh);
      seenSpotNames.add(tip.localSpot.nameZh);
    }
    assert.equal(districtSpots.size, 3, `${canonical} should have 3 distinct local old-eatery tips`);
  }

  assert.equal(seenSpotNames.size, 15, 'All 5 destinations x 3 local spots should be unique');
});

test('evaluateTaxiRideComfort models climate modes, raindrop cadence, river bridge vista openness, and traffic feel', () => {
  const rainyNight = evaluateTaxiRideComfort({ hour: 22, weather: 'rain', speedMps: 10, crossingRiver: false });
  assert.equal(rainyNight.climateMode, 'ac-defog-warm');
  assert.ok(rainyNight.defogLevel >= 0.75 && rainyNight.defogLevel <= 1);
  assert.equal(rainyNight.windowCrack, 0);
  assert.ok(rainyNight.raindropCadence > 0.5);
  assert.notEqual(rainyNight.wiperCadence, 'off');
  assertCleanBilingualText(rainyNight.climateLabelZh, rainyNight.climateLabelEn, 'rainyNight.climate');
  assertCleanBilingualText(rainyNight.atmosphereZh, rainyNight.atmosphereEn, 'rainyNight.atmosphere');

  const clear = evaluateTaxiRideComfort({ hour: 19, weather: 'clear', speedMps: 10, crossingRiver: false });
  const drizzle = evaluateTaxiRideComfort({ hour: 19, weather: 'drizzle', speedMps: 10, crossingRiver: false });
  const rain = evaluateTaxiRideComfort({ hour: 19, weather: 'rain', speedMps: 10, crossingRiver: false });
  const storm = evaluateTaxiRideComfort({ hour: 19, weather: 'storm', speedMps: 10, crossingRiver: false });
  assert.equal(clear.raindropCadence, 0);
  assert.equal(clear.wiperCadence, 'off');
  assert.ok(drizzle.raindropCadence > clear.raindropCadence);
  assert.ok(rain.raindropCadence > drizzle.raindropCadence);
  assert.ok(storm.raindropCadence > rain.raindropCadence);

  const rainSlow = evaluateTaxiRideComfort({ hour: 19, weather: 'rain', speedMps: 2, crossingRiver: false });
  const rainFast = evaluateTaxiRideComfort({ hour: 19, weather: 'rain', speedMps: 18, crossingRiver: false });
  assert.ok(rainFast.raindropCadence > rainSlow.raindropCadence, 'Faster speed should raise raindrop streak cadence');

  const bridgeClear = evaluateTaxiRideComfort({ hour: 20, weather: 'clear', speedMps: 11, crossingRiver: true });
  assert.equal(bridgeClear.climateMode, 'window-river-breeze');
  assert.ok(bridgeClear.windowCrack >= 0.4);
  assert.ok(bridgeClear.bridgeVistaOpenness >= 0.85);
  assert.ok(bridgeClear.bridgeVistaOpenness > clear.bridgeVistaOpenness * 2);
  assert.ok(bridgeClear.riverBreezeFactor > clear.riverBreezeFactor);
  assertCleanBilingualText(bridgeClear.climateLabelZh, bridgeClear.climateLabelEn, 'bridgeClear.climate');
  assertCleanBilingualText(bridgeClear.atmosphereZh, bridgeClear.atmosphereEn, 'bridgeClear.atmosphere');

  const bridgeRain = evaluateTaxiRideComfort({ hour: 20, weather: 'rain', speedMps: 11, crossingRiver: true });
  assert.ok(bridgeRain.bridgeVistaOpenness < bridgeClear.bridgeVistaOpenness);
  assert.ok(bridgeRain.bridgeVistaOpenness > rain.bridgeVistaOpenness);

  assert.equal(evaluateTaxiRideComfort({ hour: 14, weather: 'clear', speedMps: 10 }).climateMode, 'ac-cool');
  assert.equal(evaluateTaxiRideComfort({ hour: 23, weather: 'clear', speedMps: 10 }).climateMode, 'ac-warm-gentle');
  assert.equal(evaluateTaxiRideComfort({ speedMps: 0 }).trafficFeel, 'stopped');
  assert.equal(evaluateTaxiRideComfort({ speedMps: 3 }).trafficFeel, 'crawling');
  assert.equal(evaluateTaxiRideComfort({ speedMps: 10 }).trafficFeel, 'steady');
  assert.equal(evaluateTaxiRideComfort({ speedMps: 16 }).trafficFeel, 'gliding');
});

test('pickTaxiCabinBanter and evaluateTaxiRideComfort safely handle empty, null, and NaN inputs', () => {
  const malformedBanterInputs = [
    undefined,
    null,
    {},
    { destinationDistrict: null, hour: Number.NaN, weather: undefined, crossingRiver: null, seed: Number.NaN },
    { destinationDistrict: 'unknown-place', hour: Number.POSITIVE_INFINITY, weather: 123, seed: -999.7 },
  ];

  for (const input of malformedBanterInputs) {
    const res = pickTaxiCabinBanter(input);
    assert.equal(typeof res.zh, 'string');
    assert.equal(typeof res.en, 'string');
    assert.ok(Number.isInteger(res.seedIndex) && res.seedIndex >= 0);
    assertCleanBilingualText(res.zh, res.en, 'safeBanter');
  }

  const malformedComfortInputs = [
    undefined,
    null,
    {},
    { hour: Number.NaN, weather: null, speedMps: Number.NaN, crossingRiver: undefined },
    { hour: -100, weather: 'weird', speedMps: -50, crossingRiver: 0 },
    { hour: Number.POSITIVE_INFINITY, weather: 'storm', speedMps: Number.POSITIVE_INFINITY, crossingRiver: 1 },
  ];

  const numericKeys = [
    'defogLevel',
    'windowCrack',
    'cabinTempC',
    'raindropCadence',
    'bridgeVistaOpenness',
    'riverBreezeFactor',
    'comfortScore',
  ];

  for (const input of malformedComfortInputs) {
    const res = evaluateTaxiRideComfort(input);
    for (const key of numericKeys) {
      assert.equal(typeof res[key], 'number', `${key} must be number`);
      assert.ok(Number.isFinite(res[key]), `${key} must be finite`);
    }
    assert.ok(res.defogLevel >= 0 && res.defogLevel <= 1);
    assert.ok(res.windowCrack >= 0 && res.windowCrack <= 1);
    assert.ok(res.raindropCadence >= 0 && res.raindropCadence <= 1);
    assert.ok(res.bridgeVistaOpenness >= 0 && res.bridgeVistaOpenness <= 1);
    assert.ok(res.riverBreezeFactor >= 0 && res.riverBreezeFactor <= 1);
    assert.ok(res.comfortScore >= 0 && res.comfortScore <= 1);
  }
});

test('taxi-ride-session.mjs preserves createTaxiRideSession export and obeys zero PointLight / zero rAF redlines', () => {
  assert.equal(typeof createTaxiRideSession, 'function');
  const session = createTaxiRideSession();
  assert.equal(session.snapshot().status, 'idle');

  const source = fs.readFileSync(path.resolve(import.meta.dirname, '../src/taxi-ride-session.mjs'), 'utf8');
  assert.equal(/\bPointLight\b/.test(source), false, 'Must not introduce PointLight');
  assert.equal(/\brequestAnimationFrame\b/.test(source), false, 'Must not introduce rAF');
});
