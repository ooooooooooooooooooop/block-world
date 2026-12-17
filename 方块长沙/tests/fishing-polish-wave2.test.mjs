import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as THREE from 'three';
import {
  classifyFishCatch,
  FISHING_CATCH_POOL,
  FISHING_CATCH_POOL_V2,
  FISHING_SPECIES,
  FISH_SIZE_TIERS,
  fishingPull,
  getFishingSpeciesProfile,
} from '../src/fishing-catalog.mjs';
import {
  createFishingVisuals,
  FISHING_LINE_TONES,
  FISHING_ROD_STYLES,
} from '../src/fishing-visuals.mjs';
import {
  createRiverPlay,
  describeRiversideMood,
  riverBenchView,
} from '../src/river-play.mjs';
import {
  explainCatchQuote,
  explainFishMarketV2Quote,
  quoteCatch,
  quoteFishMarketV2,
} from '../src/fish-market.mjs';

const { spots } = JSON.parse(readFileSync(new URL('../data/street-life.json', import.meta.url), 'utf8'));
const fishingSpot = spots.find(node => node.interactionKind === 'river-fishing');
const benchSpot = spots.find(node => node.interactionKind === 'river-bench');

function landFishV2(play, options = {}) {
  play.enter(fishingSpot);
  play.act('cast', { ruleVersion: 2, ...options });
  for (let i = 0; i < 160 && play.getState().phase !== 'biting'; i += 1) {
    play.update(0.1);
  }
  assert.equal(play.getState().phase, 'biting');
  let state = play.act('hook');
  let reeling = false;
  const beats = new Set();
  for (let i = 0; i < 650 && state.phase === 'fighting'; i += 1) {
    const { tension, telegraph, surgeBeat } = state.hudCue;
    if (surgeBeat) beats.add(surgeBeat);
    if (tension <= 0.42) reeling = true;
    if (tension >= (telegraph ? 0.49 : 0.58)) reeling = false;
    play.act(reeling ? 'reel-start' : 'reel-stop');
    state = play.update(0.1);
  }
  return { state, beats };
}

test('鱼种分级判定、生态习性短注与黄鸭叫/湘江大青鱼差异化标识与拉扯韵律', () => {
  const allFishV2 = FISHING_CATCH_POOL_V2.filter(item => item.kind === 'fish');
  assert.equal(allFishV2.length, 10);
  assert.deepEqual(Object.keys(FISH_SIZE_TIERS), ['standard', 'trophy', 'king']);

  for (const fish of allFishV2) {
    assert.ok(typeof fish.ecologyNote === 'string' && fish.ecologyNote.length >= 12, `${fish.id} 应有生态习性短注`);
    assert.ok(fish.sizeGrades?.standard && fish.sizeGrades?.trophy && fish.sizeGrades?.king, `${fish.id} 应有三级体长/重量标准`);
    assert.ok(fish.visualProfile?.bodyHex && fish.visualProfile?.mark, `${fish.id} 应有视觉标识`);
    assert.ok(fish.fightRhythm?.label && fish.fightRhythm?.cue, `${fish.id} 应有拉扯韵律说明`);

    const [minW, maxW] = fish.weightG;
    const { trophy, king } = fish.sizeGrades;
    assert.ok(minW < trophy.minWeightG && trophy.minWeightG < king.minWeightG && king.minWeightG <= maxW);

    assert.equal(classifyFishCatch(fish.id, minW, fish.lengthCm[0]).tier, 'standard');
    assert.equal(classifyFishCatch(fish.id, trophy.minWeightG, fish.lengthCm[0]).tier, 'trophy');
    assert.equal(classifyFishCatch(fish.id, king.minWeightG, fish.lengthCm[1]).tier, 'king');
    assert.equal(classifyFishCatch(fish.id, minW, king.minLengthCm).tier, 'king');
  }

  // 非鱼类或无效重量安全返回 null
  assert.equal(classifyFishCatch('crayfish', 52, 11), null);
  assert.equal(classifyFishCatch('orange-isle-slipper', 140, 25), null);
  assert.equal(classifyFishCatch('black-carp', 0, 50), null);
  assert.equal(classifyFishCatch('unknown-fish', 500, 30), null);

  // 黄鸭叫与湘江大青鱼视觉标识与对应基础鱼种区分清晰
  const yellowCatfish = getFishingSpeciesProfile('yellow-catfish');
  const catfish = getFishingSpeciesProfile('catfish');
  const blackCarp = getFishingSpeciesProfile('black-carp');
  const grassCarp = getFishingSpeciesProfile('grass-carp');

  assert.notEqual(yellowCatfish.heldVisual, catfish.heldVisual);
  assert.notEqual(yellowCatfish.visualProfile.bodyHex, catfish.visualProfile.bodyHex);
  assert.notEqual(blackCarp.heldVisual, grassCarp.heldVisual);
  assert.notEqual(blackCarp.visualProfile.bodyHex, grassCarp.visualProfile.bodyHex);

  // 拉扯韵律：不传 speciesId 保持原数值；传专属 speciesId 产生可测韵律差异
  const t = 1.2;
  assert.equal(fishingPull('return', t), 0.14 + 0.76 * Math.sin(t * Math.PI * 2 / 4.2));
  assert.notEqual(fishingPull('return', t, 'yellow-catfish'), fishingPull('return', t));
  assert.notEqual(fishingPull('sustained', 2.4, 'black-carp'), fishingPull('sustained', 2.4));
  assert.ok(fishingPull('sustained', 2.4, 'black-carp') > fishingPull('sustained', 2.4));

  // 同 pattern、同 seconds 下，黄鸭叫与湘江大青鱼因 fightRhythm 差异产生可区分的真实拉力曲线
  for (const pattern of ['return', 'sustained', 'surge']) {
    const diffs = [0.15, 0.75, 1.4, 2.4, 3.6].map(sec =>
      Math.abs(fishingPull(pattern, sec, 'yellow-catfish') - fishingPull(pattern, sec, 'black-carp')));
    assert.ok(diffs.some(diff => diff > 1e-4), `${pattern} 模式下黄鸭叫与湘江大青鱼拉力曲线应明显区分`);
  }

  // river-play 溜鱼步进实际传入 speciesId：同 fightPattern ('sustained') 与同 sizeRoll 下，鲤鱼与草鱼拉力张力不同
  const totalV1ForPull = FISHING_CATCH_POOL.reduce((sum, item) => sum + item.weight, 0);
  const pickSpeciesInV1 = (targetId) => {
    let prefix = 0;
    let targetWeight = 0;
    for (const item of FISHING_CATCH_POOL) {
      if (item.id === targetId) {
        targetWeight = item.weight;
        break;
      }
      prefix += item.weight;
    }
    const samples = [0, (prefix + targetWeight * 0.5) / totalV1ForPull, 0.5];
    const play = createRiverPlay({ rng: () => samples.shift() ?? 0.5 });
    play.enter(fishingSpot);
    play.act('cast');
    while (['casting', 'waiting'].includes(play.getState().phase)) play.update(0.1);
    play.act('hook');
    for (let i = 0; i < 8; i += 1) play.update(0.1);
    return play.getState();
  };
  const grassState = pickSpeciesInV1('grass-carp');
  const carpState = pickSpeciesInV1('common-carp');
  assert.equal(grassState.phase, 'fighting');
  assert.equal(carpState.phase, 'fighting');
  assert.notEqual(grassState.rod.tension, carpState.rod.tension, '同为 sustained 鱼种，river-play 必须按 speciesId 产生不同张力');

  // null / 非对象 / NaN 入参防御，绝不抛 TypeError
  assert.doesNotThrow(() => {
    assert.equal(getFishingSpeciesProfile(null), null);
    assert.equal(getFishingSpeciesProfile(Number.NaN), null);
    assert.equal(getFishingSpeciesProfile({}), null);
    assert.equal(classifyFishCatch(null, 500, 30), null);
    assert.equal(classifyFishCatch('black-carp', Number.NaN, 50), null);
    assert.equal(classifyFishCatch(123, null, undefined), null);
    assert.equal(fishingPull(null, 1, 'black-carp'), 0);
    assert.equal(fishingPull('sustained', Number.NaN, 'black-carp'), 0);
    assert.equal(fishingPull('return', 1.2, Number.NaN), fishingPull('return', 1.2));

    assert.equal(riverBenchView(Number.NaN, null).phase, 'day');
    assert.equal(describeRiversideMood(null, 123).weather, 'clear');
    const badPlay = createRiverPlay(null);
    badPlay.enter(null, Number.NaN);
    badPlay.enter(fishingSpot);
    badPlay.act('cast', null);
    badPlay.update(Number.NaN, null);
    badPlay.update(0.1, 123);

    assert.equal(quoteCatch(null, null), null);
    assert.equal(quoteCatch(123, Number.NaN), null);
    assert.equal(explainCatchQuote(null, null), null);
    assert.equal(explainCatchQuote({ speciesId: 'black-carp', weightG: Number.NaN }, 123), null);
    assert.equal(quoteFishMarketV2(null), null);
    assert.equal(quoteFishMarketV2({ id: 'black-carp', weightG: Number.NaN }), null);
    assert.equal(explainFishMarketV2Quote(null), null);
    assert.equal(explainFishMarketV2Quote('invalid'), null);
  });
});

test('三档鱼竿弯曲曲线差异、鱼线张力颤动与紧绷/爆冲色温提示且零 PointLight', () => {
  const scene = new THREE.Group();
  const visuals = createFishingVisuals({ parent: scene, maxActors: 4 });

  const common = {
    origin: { x: 0, y: 30, z: 0 },
    yaw: 0,
    water: { x: 0, y: 29.1, z: -5.2 },
    phase: 'fighting',
    bend: 0.75,
    tension: 0.55,
    castProgress: 1,
    fishId: 'black-carp',
    weightG: 5200,
  };

  // 同等 bend 下比较竹竿（软调大弯弓）、玻璃钢竿（弹性中调）、碳素竿（敏锐先调）
  assert.equal(FISHING_ROD_STYLES['bamboo-rod'].action, 'soft');
  assert.equal(FISHING_ROD_STYLES['fiberglass-rod'].action, 'medium');
  assert.equal(FISHING_ROD_STYLES['carbon-rod'].action, 'fast');

  visuals.update('bamboo', { ...common, rodSku: 'bamboo-rod' }, 0.05);
  visuals.update('fiberglass', { ...common, rodSku: 'fiberglass-rod' }, 0.05);
  visuals.update('carbon', { ...common, rodSku: 'carbon-rod' }, 0.05);

  const snapBamboo = visuals.getRigSnapshot('bamboo');
  const snapFiber = visuals.getRigSnapshot('fiberglass');
  const snapCarbon = visuals.getRigSnapshot('carbon');

  // 软调竹竿中段下弯最深，碳素先调竿腰最挺拔
  assert.ok(snapBamboo.rodMid.y < snapFiber.rodMid.y, '竹竿中段应比玻璃钢竿弯得更深');
  assert.ok(snapFiber.rodMid.y < snapCarbon.rodMid.y, '玻璃钢竿中段应比碳素先调竿弯得更深');
  // 软调竹竿竿梢绝对高度最低（长度短+弯度大），碳素竿挺拔最高
  assert.ok(snapBamboo.rodTip.y < snapFiber.rodTip.y && snapFiber.rodTip.y < snapCarbon.rodTip.y);

  // 鱼线色温与颤动：waiting(normal, 0颤动) -> biting(暖金, 微颤) -> tight(琥珀橙) -> surge-incoming(炽红, 强颤)
  visuals.update('local', { ...common, phase: 'waiting', tension: 0.08, bend: 0.02, telegraph: null }, 0.04);
  const waitSnap = visuals.getRigSnapshot('local');
  assert.equal(waitSnap.lineTone, 'normal');
  assert.equal(waitSnap.lineColorHex, FISHING_LINE_TONES.normal.color);
  assert.equal(waitSnap.lineJitterAmp, 0);

  visuals.update('local', { ...common, phase: 'biting', tension: 0.2, bend: 0.25, telegraph: null }, 0.04);
  const biteSnap = visuals.getRigSnapshot('local');
  assert.equal(biteSnap.lineTone, 'biting');
  assert.equal(biteSnap.lineColorHex, FISHING_LINE_TONES.biting.color);
  assert.ok(biteSnap.lineJitterAmp > 0);

  visuals.update('local', {
    ...common, phase: 'fighting', tension: 0.74, bend: 0.78, telegraph: null,
    hudCue: { tensionZone: 'tight', telegraph: null },
  }, 0.04);
  const tightSnap = visuals.getRigSnapshot('local');
  assert.equal(tightSnap.lineTone, 'tight');
  assert.equal(tightSnap.lineColorHex, FISHING_LINE_TONES.tight.color);
  assert.ok(tightSnap.lineJitterAmp > biteSnap.lineJitterAmp);

  visuals.update('local', {
    ...common, phase: 'fighting', tension: 0.74, bend: 0.78, telegraph: 'surge-incoming',
    hudCue: { tensionZone: 'tight', telegraph: 'surge-incoming' },
  }, 0.04);
  const surgeSnap = visuals.getRigSnapshot('local');
  assert.equal(surgeSnap.lineTone, 'surge');
  assert.equal(surgeSnap.lineColorHex, FISHING_LINE_TONES.surge.color);
  assert.ok(surgeSnap.lineJitterAmp > tightSnap.lineJitterAmp);

  // V2 黄鸭叫与湘江大青鱼拥有独立共享鱼体材质
  const localRig = visuals.root.getObjectByName('fishing-rig-local');
  const leapFish = localRig.getObjectByName('fishing-leap-fish');
  visuals.update('local', { ...common, fishId: 'black-carp' }, 0.02);
  const blackCarpHex = leapFish.material.color.getHex();
  visuals.update('local', { ...common, fishId: 'yellow-catfish' }, 0.02);
  const yellowCatfishHex = leapFish.material.color.getHex();
  assert.equal(blackCarpHex, 0x2e3a44);
  assert.equal(yellowCatfishHex, 0xe2b63f);
  assert.notEqual(blackCarpHex, yellowCatfishHex);

  assert.equal(visuals.getState().pointLights, 0);
  visuals.dispose();
});

test('同种子 100 轮可复现、大货/鱼王上岸感叹、爆冲节拍提示、天气心境与逃鱼/放生/留鱼互斥', () => {
  // 1) 同种子 100 轮完全可复现
  const runSeeded = () => {
    const play = createRiverPlay({ seed: 'xiangjiang-wave2-100', clockHour: 18 });
    const { state, beats } = landFishV2(play);
    return { catch: state.catch, quip: state.quip, beats: [...beats] };
  };
  const baseline = runSeeded();
  assert.ok(baseline.catch && baseline.quip);
  for (let round = 0; round < 100; round += 1) {
    assert.deepEqual(runSeeded(), baseline, `round ${round + 1} 必须与基线一致`);
  }

  // 2) 大货/鱼王上岸感叹文案区分
  const totalV1 = FISHING_CATCH_POOL.reduce((sum, item) => sum + item.weight, 0);
  const culter = FISHING_SPECIES[0];
  const makeFixedPlay = (sizeRoll) => {
    const samples = [0, (culter.weight * 0.5) / totalV1, sizeRoll];
    return createRiverPlay({ rng: () => samples.shift() });
  };
  const landV1 = (play) => {
    play.enter(fishingSpot);
    play.act('cast');
    for (let i = 0; i < 120 && play.getState().phase !== 'biting'; i += 1) play.update(0.1);
    let state = play.act('hook');
    let reeling = false;
    for (let i = 0; i < 600 && state.phase === 'fighting'; i += 1) {
      if (state.rod.tension <= 0.43) reeling = true;
      if (state.rod.tension >= 0.58) reeling = false;
      play.act(reeling ? 'reel-start' : 'reel-stop');
      state = play.update(0.1);
    }
    return state;
  };
  const stdState = landV1(makeFixedPlay(0.15));
  const trophyState = landV1(makeFixedPlay(0.78));
  const kingState = landV1(makeFixedPlay(0.97));
  assert.equal(stdState.catch.sizeTier, 'standard');
  assert.equal(trophyState.catch.sizeTier, 'trophy');
  assert.equal(kingState.catch.sizeTier, 'king');
  assert.match(trophyState.quip, /大货/);
  assert.match(kingState.quip, /鱼王/);
  assert.notEqual(stdState.quip, trophyState.quip);
  assert.notEqual(trophyState.quip, kingState.quip);

  // 3) 爆冲预警三段节拍提示（windup -> brace -> slack-now）
  const beatPlay = createRiverPlay({ seed: 0, clockHour: 18 });
  beatPlay.enter(fishingSpot);
  beatPlay.act('cast', { ruleVersion: 2 });
  while (['casting', 'waiting'].includes(beatPlay.getState().phase)) beatPlay.update(0.1);
  beatPlay.act('hook');
  const seenBeats = new Set();
  let reeling = false;
  for (let tick = 0; tick < 100; tick += 1) {
    const s = beatPlay.getState();
    if (s.hudCue?.surgeBeat) {
      seenBeats.add(s.hudCue.surgeBeat);
      assert.ok(typeof s.hudCue.surgeCueText === 'string' && s.hudCue.surgeCueText.length > 0);
      assert.ok(s.hudCue.surgeWarningTicks >= 1 && s.hudCue.surgeWarningTicks <= 30);
    }
    if (s.rod.tension <= 0.42) reeling = true;
    if (s.rod.tension >= 0.54) reeling = false;
    beatPlay.act(reeling ? 'reel-start' : 'reel-stop');
    beatPlay.update(0.01);
  }
  assert.deepEqual([...seenBeats], ['windup', 'brace', 'slack-now']);

  // 4) 不同天气×时段江边心境短句
  const rainNight = describeRiversideMood(22, 'rain');
  const fogDawn = describeRiversideMood(6, 'fog');
  const clearDay = riverBenchView(12);
  assert.equal(rainNight.phase, 'night');
  assert.equal(rainNight.weather, 'rain');
  assert.equal(fogDawn.phase, 'dawn');
  assert.equal(fogDawn.weather, 'fog');
  assert.notEqual(rainNight.line, riverBenchView(22).line);
  assert.notEqual(fogDawn.line, riverBenchView(6).line);
  assert.equal(clearDay.phase, 'day');

  const weatherPlay = createRiverPlay({ clockHour: 21, weather: 'rain' });
  const seatedRain = weatherPlay.enter(benchSpot);
  assert.equal(seatedRain.bench.weather, 'rain');
  assert.equal(seatedRain.bench.line, rainNight.line);

  // 5) 逃鱼 / 放生 / 留鱼（出售前置）严格互斥
  // 5a. 逃鱼后不能放生或留鱼
  const escPlay = createRiverPlay({ seed: 3, clockHour: 12 });
  escPlay.enter(fishingSpot);
  escPlay.act('cast', { ruleVersion: 2 });
  while (['casting', 'waiting'].includes(escPlay.getState().phase)) escPlay.update(0.1);
  escPlay.act('hook');
  escPlay.act('reel-start');
  for (let i = 0; i < 300 && escPlay.getState().phase === 'fighting'; i += 1) escPlay.update(0.05);
  assert.equal(escPlay.getState().phase, 'escaped');
  assert.equal(escPlay.getState().catch, null);
  assert.equal(escPlay.act('keep').phase, 'escaped');
  assert.equal(escPlay.act('release').phase, 'escaped');
  assert.equal(escPlay.getState().catch, null);

  // 5b. 放生后不能再留鱼出售
  const relPlay = createRiverPlay({ seed: 5, clockHour: 12 });
  const relLanded = landFishV2(relPlay).state;
  assert.equal(relLanded.phase, 'caught');
  const afterRelease = relPlay.act('release');
  assert.equal(afterRelease.phase, 'idle');
  assert.equal(afterRelease.catch, null);
  assert.equal(relPlay.act('keep').catch, null);
  assert.equal(relPlay.getState().phase, 'idle');

  // 5c. 留鱼后不能再放生或二次留鱼
  const keepPlay = createRiverPlay({ seed: 5, clockHour: 12 });
  const keepLanded = landFishV2(keepPlay).state;
  assert.equal(keepLanded.phase, 'caught');
  const afterKeep = keepPlay.act('keep');
  assert.equal(afterKeep.phase, 'idle');
  assert.equal(afterKeep.catch, null);
  const afterSecondRelease = keepPlay.act('release');
  assert.equal(afterSecondRelease.phase, 'idle');
  assert.equal(afterSecondRelease.quip, null);
});

test('鱼市行情拆解与 1:1 现实长沙物价严格一致', () => {
  // 1) 零售/摊位行情拆解（explainCatchQuote）与 quoteCatch 一致
  const sample = { speciesId: 'mandarin-fish', weightG: 800, lengthCm: 32 };
  const scenarios = [
    { hour: 7, shopId: 'taiping-stall', weather: 'rain' },     // 早市+8 + 太平街+5 + 雨天+4 = +17 -> 封顶 +15
    { hour: 13, shopId: 'riverside-kiosk', weather: 'clear' }, // 午市-3 + 江边亭-4 = -7
    { hour: 22, shopId: 'wuyi-shop', weather: 'clear' },       // 夜市+5 + 五一广场+4 = +9
    { hour: 18, shopId: null, weather: 'rain' },               // 晚市+2 + 雨天+4 = +6
    { timeBand: 'morning', shopId: 'wuyi-shop', weather: 'clear' },
  ];

  for (const ctx of scenarios) {
    const direct = quoteCatch(sample, ctx);
    const explained = explainCatchQuote(sample, ctx);
    assert.ok(explained);
    assert.equal(explained.finalPrice, direct);
    assert.equal(explained.pricePerJin, 45);
    assert.equal(explained.weightJin, 1.6);
    assert.equal(explained.pricingScale, '1:1-cny-changsha');
    assert.ok(Object.isFrozen(explained));
  }

  // 校验早市 + 太平街 + 雨天封顶逻辑与明细项
  const capped = explainCatchQuote(sample, { hour: 7, shopId: 'taiping-stall', weather: 'rain' });
  assert.equal(capped.timeBand, 'morning');
  assert.equal(capped.factors.timePremiumPercent, 8);
  assert.equal(capped.factors.stallPremiumPercent, 5);
  assert.equal(capped.factors.weatherPremiumPercent, 4);
  assert.equal(capped.factors.rawPremiumPercent, 17);
  assert.equal(capped.factors.appliedPremiumPercent, 15);
  assert.equal(capped.factors.clamped, true);
  assert.equal(capped.breakdown.length, 3);

  // 保底价校验
  const tinyCrucian = explainCatchQuote({ speciesId: 'crucian-carp', weightG: 90, lengthCm: 12 }, { hour: 13 });
  assert.equal(tinyCrucian.minimumFloorApplied, true);
  assert.equal(tinyCrucian.finalPrice, 5);
  assert.equal(tinyCrucian.finalPrice, quoteCatch({ speciesId: 'crucian-carp', weightG: 90, lengthCm: 12 }, { hour: 13 }));

  // 2) V2 现实长沙马王堆/产地 1:1 收购拆解（含黄鸭叫与湘江大青鱼）
  for (const fish of FISHING_CATCH_POOL_V2.filter(item => item.kind === 'fish')) {
    const midWeight = Math.round((fish.weightG[0] + fish.weightG[1]) / 2);
    const directV2 = quoteFishMarketV2({ id: fish.id, weightG: midWeight });
    const explainedV2 = explainFishMarketV2Quote({ id: fish.id, weightG: midWeight });
    assert.ok(explainedV2, `${fish.id} 应有 V2 行情拆解`);
    assert.equal(explainedV2.finalPrice, directV2);
    assert.equal(explainedV2.speciesName, fish.name);
    assert.equal(explainedV2.pricingScale, '1:1-cny-changsha-wholesale');
  }

  // 无效输入返回 null
  assert.equal(explainCatchQuote({ speciesId: 'orange-isle-slipper', weightG: 140, lengthCm: 25 }), null);
  assert.equal(explainFishMarketV2Quote({ id: 'orange-isle-slipper', weightG: 140 }), null);
});
