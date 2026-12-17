import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {makeBlockPerson} from '../src/character.mjs';
import {
  computeComboMultiplier,
  createStreetTricks,
  getStreetTrickPreset,
  listStreetTrickPresets,
  STREET_TRICK_PRESETS,
} from '../src/street-tricks.mjs';
import {
  createLoopChallengeRoutes,
  createLoopChallengeTracker,
  createRideChallengeRoutes,
  deliveryLoopRoutes,
  deliveryRideRoutes,
  readRideChallengeEvent,
  summarizeLoopSplits,
} from '../src/ride-challenge.mjs';
import {
  createStreetToys,
  getLocalStreetToy,
  listLocalStreetToys,
  LOCAL_STREET_TOY_PROPS,
} from '../src/street-toys.mjs';
import {
  findPublicFacilityInteraction,
  PUBLIC_FACILITY_KINDS,
  resolvePublicFacilityInteractions,
} from '../src/place-interactions.mjs';
import {
  ALL_BARBER_SERVICES,
  BARBER_SERVICES,
  BARBER_SHOP,
  BARBER_STYLE_PRESETS,
  FASHION_ITEMS,
  FASHION_SHOP,
  getShopCatalog,
  isNearServiceShop,
  quoteServiceTransaction,
} from '../src/fashion-barber.mjs';
import {
  CAMPUS_BASKETBALL_CONFIG,
  CAMPUS_TRACK_CONFIG,
  createSeededRng,
  evaluateBasketballShot,
  evaluateTrack400mRun,
  formatPacePerKm,
  HOSPITAL_FREE_EXPERIENCES,
  HOSPITAL_SUPPLY_CATALOG,
  listHospitalSupplies,
  quoteHospitalSupplyPurchase,
  settleBasketballSession,
  triggerHospitalFreeExperience,
} from '../src/campus-hospital-play.mjs';

test('street-tricks presets support changsha-square-dance, huagu-step easter egg, combo multiplier, and grace feedback', () => {
  const presets = listStreetTrickPresets();
  assert.ok(presets.length >= 2);
  const squareDance = getStreetTrickPreset('changsha-square-dance');
  const huagu = getStreetTrickPreset('huagu-step');
  assert.ok(squareDance && huagu);
  assert.equal(getStreetTrickPreset(null), null);
  assert.equal(getStreetTrickPreset('unknown'), null);
  assert.equal(computeComboMultiplier(0), 1);
  assert.equal(computeComboMultiplier(3), 1.15);
  assert.equal(computeComboMultiplier(6), 1.3);
  assert.equal(computeComboMultiplier(9), 1.5);
  assert.equal(computeComboMultiplier(NaN), 1);

  // Test square dance with 1 mistake saved by grace buffer
  const origin = {x: 100, z: 200};
  const tricks = createStreetTricks({now: () => 9000});
  assert.equal(tricks.start(origin, {presetId: 'changsha-square-dance'}), true);
  assert.equal(tricks.getState().presetId, 'changsha-square-dance');
  assert.equal(tricks.getState().graceRemaining, 1);

  let finalResult = null;
  for (let i = 0; i < squareDance.sequence.length; i += 1) {
    tricks.update(squareDance.stepInterval, origin);
    if (i === 4) {
      // Wrong action while streak === 4 triggers grace buffer instead of full reset
      const wrong = squareDance.sequence[i] === 'hop' ? 'clap' : 'hop';
      const rejected = tricks.input(wrong, origin);
      assert.equal(rejected.ok, false);
      assert.equal(rejected.feedback.usedGrace, true);
      assert.equal(tricks.getState().streak, 2);
      assert.equal(tricks.getState().graceRemaining, 0);
    }
    finalResult = tricks.input(squareDance.sequence[i], origin);
  }
  assert.equal(finalResult.ok, true);
  assert.equal(finalResult.completedActivity.presetId, 'changsha-square-dance');
  assert.equal(finalResult.completedActivity.graceUsed, 1);
  assert.ok(finalResult.completedActivity.comboScore > 0);
  assert.equal(finalResult.completedActivity.requiresPhoto, false);

  // Test huagu-step easter egg sequence
  const huaguRunner = createStreetTricks({now: () => 9500});
  assert.equal(huaguRunner.start(origin, {presetId: 'huagu-step'}), true);
  let huaguDone = null;
  for (let i = 0; i < huagu.sequence.length; i += 1) {
    huaguRunner.update(huagu.stepInterval, origin);
    huaguDone = huaguRunner.input(huagu.sequence[i], origin);
  }
  assert.equal(huaguDone.ok, true);
  assert.equal(huaguDone.completedActivity.presetId, 'huagu-step');
  assert.equal(huaguDone.completedActivity.easterEggTriggered, true);
  assert.ok(huaguDone.completedActivity.easterEggCaption.includes('花鼓戏'));
  assert.equal(huaguDone.completedActivity.maxComboMultiplier, 1.5);

  // Null/NaN defense
  const safeTricks = createStreetTricks(null);
  assert.equal(safeTricks.start(null, null), false);
  assert.equal(safeTricks.start({x: NaN, z: 0}, {presetId: 'changsha-square-dance'}), false);
  assert.equal(safeTricks.start(origin, {presetId: 'non-existent'}), false);
  assert.equal(safeTricks.update(NaN, null), null);
  assert.equal(STREET_TRICK_PRESETS['huagu-step'].easterEgg, true);
});

test('ride-challenge loop routes and split tracker compute sector and lap stats without altering 2-rider wire protocol', () => {
  const loopRoutes = createLoopChallengeRoutes([
    {
      id: 'orange-isle-loop',
      name: '橘子洲环洲绕圈赛',
      laps: 2,
      checkpoints: [
        {x: 0, y: 0, z: 0},
        {x: 100, y: 0, z: 0},
        {x: 100, y: 0, z: 100},
        {x: 0, y: 0, z: 100},
      ],
    },
    null,
    {id: 'bad-loop', checkpoints: [{x: 0, z: 0}]},
  ]);
  assert.equal(loopRoutes.size, 1);
  const route = loopRoutes.get('orange-isle-loop');
  assert.equal(route.lapDistanceMeters, 400);
  assert.equal(route.totalDistanceMeters, 800);

  const tracker = createLoopChallengeTracker(route);
  assert.ok(tracker);
  assert.equal(tracker.start(1000).ok, true);

  // Lap 1 & Lap 2 for rider-a
  const timesA = [11000, 21000, 31000, 41000, 50000, 59000, 68000, 77000];
  const order = [1, 2, 3, 0, 1, 2, 3, 0];
  let lastRes = null;
  for (let i = 0; i < order.length; i += 1) {
    lastRes = tracker.recordSample('rider-a', route.checkpoints[order[i]], timesA[i]);
    assert.equal(lastRes.ok, true);
  }
  assert.equal(lastRes.finished, true);
  assert.equal(lastRes.totalTimeMs, 76000);

  // Rider-b completes 1 lap slower
  tracker.recordSample('rider-b', route.checkpoints[1], 14000);
  tracker.recordSample('rider-b', route.checkpoints[2], 27000);

  // Non-monotonic / non-finite timestamps must be strictly rejected without mutating state
  const backwards = tracker.recordSample('rider-b', route.checkpoints[3], 25000);
  assert.equal(backwards.ok, false);
  assert.equal(backwards.code, 'NON_MONOTONIC_TIME');
  const nonFinite = tracker.recordSample('rider-b', route.checkpoints[3], Infinity);
  assert.equal(nonFinite.ok, false);
  assert.equal(nonFinite.code, 'NON_MONOTONIC_TIME');
  const beforeStart = tracker.recordSample('rider-c', route.checkpoints[1], 500);
  assert.equal(beforeStart.ok, false);
  assert.equal(beforeStart.code, 'NON_MONOTONIC_TIME');
  assert.equal(tracker.getRiderStats('rider-b').splits.length, 2);
  assert.equal(tracker.getRiderStats('rider-b').nextCheckpointIndex, 3);
  assert.equal(tracker.getRiderStats('rider-c'), null);

  const statsA = tracker.getRiderStats('rider-a');
  assert.equal(statsA.finished, true);
  assert.deepEqual(statsA.lapTimesMs, [40000, 36000]);
  assert.equal(statsA.summary.bestLapMs, 36000);
  assert.equal(statsA.summary.averageLapMs, 38000);
  assert.equal(statsA.summary.completedSplits, 8);
  assert.ok(statsA.summary.consistencyScore >= 90);

  const board = tracker.getLeaderboard();
  assert.equal(board[0].riderId, 'rider-a');
  assert.equal(board[1].riderId, 'rider-b');

  // Verify deliveryLoopRoutes & null/NaN defense
  assert.equal(createRideChallengeRoutes(null).size, 0);
  assert.deepEqual(deliveryRideRoutes(null), []);
  assert.deepEqual(deliveryLoopRoutes(null), []);
  assert.equal(createLoopChallengeTracker(null), null);
  assert.equal(tracker.recordSample(null, null, NaN).ok, false);
  const emptySummary = summarizeLoopSplits(null, [NaN, -1]);
  assert.equal(emptySummary.completedSplits, 0);
  assert.equal(emptySummary.bestLapMs, null);

  // Existing 2-rider protocol parser stays strictly intact
  const validWire = {
    v: 1,
    type: 'ride_challenge',
    seq: 1,
    challengeId: 'ch-1',
    status: 'staging',
    remainingMs: 50000,
    elapsedMs: 0,
    route: {id: 'r1', start: {x: 0, z: 0}, finish: {x: 40, z: 0}},
    participantIds: ['peer-a', 'peer-b'],
    riders: [
      {peerId: 'peer-a', ready: true, vehicle: 'bike', timeMs: null},
      {peerId: 'peer-b', ready: false, vehicle: null, timeMs: null},
    ],
    winnerId: null,
  };
  assert.ok(readRideChallengeEvent(validWire));
  assert.equal(readRideChallengeEvent(null), null);
});

test('street-toys local props support folding-stool, glow-wand, mini-fan, badminton-racket with gestures and 0 PointLight', t => {
  const props = listLocalStreetToys();
  assert.equal(props.length, 4);
  for (const sku of ['folding-stool', 'glow-wand', 'mini-fan', 'badminton-racket']) {
    const prop = getLocalStreetToy(sku);
    assert.ok(prop);
    assert.equal(prop.pointLightCount, 0);
    assert.ok(prop.priceYuan > 0);
  }
  assert.equal(getLocalStreetToy(null), null);
  assert.equal(LOCAL_STREET_TOY_PROPS['glow-wand'].emissive, true);

  const parent = new THREE.Group();
  const firstPersonMount = new THREE.Group();
  const local = makeBlockPerson();
  const peer = makeBlockPerson();
  parent.add(local.root, peer.root, firstPersonMount);
  const at = {x: 10, y: 6, z: 15, yaw: 0};
  const toys = createStreetToys({parent, playerRoot: local.root, firstPersonMount, random: () => 0.5});
  t.after(toys.dispose);
  toys.setView(at, {first: true});

  assert.equal(toys.act('hold', 'folding-stool'), true);
  assert.ok(firstPersonMount.getObjectByName('street-toy-folding-stool'));
  assert.equal(toys.act('use-prop'), true);
  assert.equal(toys.getState().action, 'sit-stool');
  assert.equal(local.root.userData.streetToyPose.kind, 'sit-stool');

  assert.equal(toys.act('cheer-wave', 'glow-wand'), true);
  assert.equal(toys.getState().action, 'cheer-wave');
  assert.ok(toys.getState().particles.active > 0);

  assert.equal(toys.act('cool-breeze', 'mini-fan'), true);
  assert.equal(toys.getState().status, 'cool');
  assert.equal(toys.getState().action, 'cool-breeze');

  assert.equal(toys.act('racket-swing', 'badminton-racket'), true);
  assert.equal(toys.getState().action, 'racket-swing');

  assert.equal(toys.setPeer('friend', peer.root, {...at, x: at.x + 2}), true);
  assert.equal(toys.applyPeerAction('friend', {action: 'racket-swing', sku: 'badminton-racket'}), true);
  assert.equal(peer.root.userData.streetToyPose.kind, 'racket-swing');

  // Strict 0 PointLight verification across entire scene graph
  parent.traverse(node => assert.equal(Boolean(node.isPointLight), false));
  firstPersonMount.traverse(node => assert.equal(Boolean(node.isPointLight), false));

  // Null/NaN defense
  toys.setView(null, null);
  assert.equal(toys.applyEffects(null), false);
  assert.equal(toys.act(null, null), false);
  assert.equal(toys.applyPeerAction(null, null), false);
});

test('place-interactions resolves public facilities cleanly with null/NaN defense and zero photo gates', () => {
  assert.equal(Object.keys(PUBLIC_FACILITY_KINDS).length, 5);
  const player = {x: 100, y: 10, z: 200};
  const facilities = [
    {id: 'bus-wuyi', kind: 'bus-shelter', name: '五一广场东公交站', x: 101.2, y: 10, z: 200, lines: ['立珊专线', '202路'], nextArrivalMinutes: 3},
    {id: 'bin-01', kind: 'recycling-bin', x: 102.5, y: 10, z: 200},
    {id: 'campus-main', kind: 'campus-court', name: '中南校园操场', x: 100, y: 10, z: 202.1},
    {id: 'hosp-rx', kind: 'hospital-pharmacy', name: '湘雅便民药房', x: 100, y: 10, z: 203.0},
    {id: 'hosp-aed', kind: 'hospital-aed', name: '门诊大厅 AED', x: 100, y: 10, z: 203.4, aedStatus: 'ready'},
    {id: 'too-high', kind: 'hospital-aed', x: 100, y: 15, z: 200},
    null,
    {id: 'bad-coords', kind: 'bus-shelter', x: NaN, z: 200},
  ];

  const all = resolvePublicFacilityInteractions(player, facilities, {radius: 4});
  assert.equal(all.length, 5);
  assert.equal(all[0].id, 'bus-wuyi');
  assert.equal(all[0].action, 'check-bus-lines');
  assert.deepEqual(all[0].payload.lines, ['立珊专线', '202路']);
  assert.equal(all[0].payload.nextArrivalMinutes, 3);

  const kinds = new Map(all.map(item => [item.kind, item]));
  assert.equal(kinds.get('recycling-bin').action, 'sort-trash');
  assert.equal(kinds.get('recycling-bin').payload.categories.length, 4);
  assert.equal(kinds.get('campus-court').action, 'campus-workout');
  assert.equal(kinds.get('campus-court').payload.freeToPlay, true);
  assert.equal(kinds.get('hospital-pharmacy').action, 'hospital-supply');
  assert.equal(kinds.get('hospital-aed').action, 'inspect-aed');
  assert.ok(kinds.get('hospital-aed').payload.steps.length >= 4);
  for (const item of all) {
    assert.equal(item.requiresUnlock, false);
    assert.equal(item.requiresPhoto, false);
  }

  const nearestAed = findPublicFacilityInteraction(player, facilities, {kinds: ['hospital-aed']});
  assert.equal(nearestAed.id, 'hosp-aed');

  // Null/NaN defense
  assert.deepEqual(resolvePublicFacilityInteractions(null, facilities), []);
  assert.deepEqual(resolvePublicFacilityInteractions({x: NaN, z: 0}, facilities), []);
  assert.deepEqual(resolvePublicFacilityInteractions(player, null), []);
  assert.equal(findPublicFacilityInteraction(null, null, null), null);
});

test('fashion-barber adds Changsha campus/street items and hairstyles at 1:1 prices with safe validation', () => {
  // Existing barber prices stay untouched for stage2 compatibility
  assert.deepEqual(BARBER_SERVICES.map(s => s.priceYuan), [38, 68, 168, 228]);
  assert.ok(BARBER_STYLE_PRESETS.length >= 2);
  assert.equal(ALL_BARBER_SERVICES.length, BARBER_SERVICES.length + BARBER_STYLE_PRESETS.length);

  const jacket = FASHION_ITEMS.find(item => item.id === 'retro-campus-jacket');
  const sleeves = FASHION_ITEMS.find(item => item.id === 'ice-silk-sleeves');
  const bucketHat = FASHION_ITEMS.find(item => item.id === 'sun-bucket-hat');
  assert.equal(jacket.priceYuan, 169);
  assert.equal(sleeves.priceYuan, 29);
  assert.equal(bucketHat.priceYuan, 49);

  const jacketOrder = quoteServiceTransaction({
    shopId: FASHION_SHOP.id,
    itemId: 'retro-campus-jacket',
    playerPos: FASHION_SHOP,
    balance: 200,
  });
  assert.equal(jacketOrder.ok, true);
  assert.equal(jacketOrder.balance, 31);
  assert.equal(jacketOrder.appearance.top, 1);

  const sleeveOrder = quoteServiceTransaction({
    shopId: FASHION_SHOP.id,
    itemId: 'ice-silk-sleeves',
    playerPos: FASHION_SHOP,
    balance: 100,
  });
  assert.equal(sleeveOrder.ok, true);
  assert.equal(sleeveOrder.balance, 71);
  assert.equal(sleeveOrder.accessory, 'ice-silk-sleeves');

  const hatOrder = quoteServiceTransaction({
    shopId: FASHION_SHOP.id,
    itemId: 'sun-bucket-hat',
    playerPos: FASHION_SHOP,
    balance: 50,
  });
  assert.equal(hatOrder.ok, true);
  assert.equal(hatOrder.balance, 1);
  assert.equal(hatOrder.appearance.hat, 2);

  // New barber preset styles (48–88 coins)
  for (const preset of BARBER_STYLE_PRESETS) {
    assert.ok(preset.priceYuan >= 48 && preset.priceYuan <= 88);
    const quote = quoteServiceTransaction({
      shopId: BARBER_SHOP.id,
      itemId: preset.id,
      playerPos: BARBER_SHOP,
      balance: 100,
    });
    assert.equal(quote.ok, true);
    assert.equal(quote.balance, 100 - preset.priceYuan);
    assert.equal(quote.appearance.hairStyle, preset.presetAppearance.hairStyle);
  }

  assert.equal(getShopCatalog(BARBER_SHOP.id).length, ALL_BARBER_SERVICES.length);
  assert.equal(getShopCatalog(FASHION_SHOP.id).length, FASHION_ITEMS.length);
  assert.deepEqual(getShopCatalog(null), []);
  assert.equal(isNearServiceShop(null, BARBER_SHOP.id), false);
  assert.equal(quoteServiceTransaction(null).ok, false);
  assert.equal(quoteServiceTransaction({shopId: FASHION_SHOP.id, itemId: 'sun-bucket-hat', playerPos: FASHION_SHOP, balance: NaN}).code, 'INSUFFICIENT_FUNDS');
});

test('campus-hospital-play supports deterministic basketball, 400m track, 1:1 supplies, free experiences, and dedupe', () => {
  // Deterministic RNG
  const rng1 = createSeededRng('changsha-2026');
  const rng2 = createSeededRng('changsha-2026');
  assert.equal(rng1(), rng2());
  assert.equal(rng1(), rng2());

  // Basketball shootout: deterministic hit, streak bonus, 15-30 coin reward, honorOnly, dedupe
  assert.equal(CAMPUS_BASKETBALL_CONFIG.freeToPlay, true);
  assert.equal(CAMPUS_BASKETBALL_CONFIG.requiresUnlock, false);
  assert.equal(CAMPUS_BASKETBALL_CONFIG.requiresPhoto, false);

  const shotA = evaluateBasketballShot({power: 0.63, arcDeg: 47, distanceM: 4.6, streak: 0, seed: 42});
  const shotB = evaluateBasketballShot({power: 0.63, arcDeg: 47, distanceM: 4.6, streak: 0, seed: 42});
  assert.deepEqual(shotA, shotB);
  assert.equal(shotA.ok, true);
  assert.equal(shotA.made, true);
  assert.equal(shotA.outcome, 'swish');

  const shots = [];
  let streak = 0;
  for (let i = 0; i < 6; i += 1) {
    const s = evaluateBasketballShot({power: 0.73, arcDeg: 50, distanceM: 6.8, streak, seed: 100 + i});
    assert.equal(s.ok, true);
    assert.equal(s.isThreePointer, true);
    streak = s.nextStreak;
    shots.push(s);
  }
  assert.ok(shots.at(-1).streakBonus >= 1);

  const settledIds = new Set();
  const session1 = settleBasketballSession({shots, settlementId: 'bball-01', settledIds, now: () => 12345});
  assert.equal(session1.ok, true);
  assert.ok(session1.completedActivity.rewardCoins >= 15 && session1.completedActivity.rewardCoins <= 30);
  assert.equal(session1.completedActivity.requiresPhoto, false);
  assert.equal(session1.completedActivity.freeToPlay, true);

  // Deduplication via activityId + settlementId (Set)
  const dupSession = settleBasketballSession({shots, settlementId: 'bball-01', settledIds});
  assert.equal(dupSession.ok, false);
  assert.equal(dupSession.duplicate, true);
  assert.equal(dupSession.rewardCoins, 0);
  assert.equal(dupSession.rewardYuan, 0);

  // Deduplication via Array container & chained immutable settledIds snapshot
  const seenArray = [];
  const bballArr1 = settleBasketballSession({shots, settlementId: 'bball-arr-01', settledIds: seenArray});
  assert.equal(bballArr1.ok, true);
  assert.ok(bballArr1.completedActivity.rewardCoins >= 15);
  assert.equal(seenArray.length, 1);
  assert.equal(Object.isFrozen(bballArr1.settledIds), true);
  const bballArr2 = settleBasketballSession({shots, settlementId: 'bball-arr-01', settledIds: seenArray});
  assert.equal(bballArr2.ok, false);
  assert.equal(bballArr2.duplicate, true);
  assert.equal(bballArr2.rewardCoins, 0);
  assert.equal(bballArr2.rewardYuan, 0);

  const bballChain1 = settleBasketballSession({shots, settlementId: 'bball-chain-01'});
  assert.equal(bballChain1.ok, true);
  assert.ok(bballChain1.completedActivity.rewardCoins >= 15);
  const bballChain2 = settleBasketballSession({
    shots,
    settlementId: 'bball-chain-01',
    settledIds: bballChain1.settledIds,
  });
  assert.equal(bballChain2.ok, false);
  assert.equal(bballChain2.duplicate, true);
  assert.equal(bballChain2.rewardCoins, 0);
  assert.equal(bballChain2.rewardYuan, 0);

  // Honor-only mode yields 0 coins
  const honorSession = settleBasketballSession({shots, settlementId: 'bball-honor', honorOnly: true, settledIds});
  assert.equal(honorSession.ok, true);
  assert.equal(honorSession.completedActivity.rewardCoins, 0);
  assert.equal(honorSession.completedActivity.honorOnly, true);

  // 400m track pace & dedupe
  assert.equal(CAMPUS_TRACK_CONFIG.freeToPlay, true);
  assert.equal(formatPacePerKm(270), '4\'30"/km');
  const run1 = evaluateTrack400mRun({
    durationSeconds: 185,
    laps: 2,
    splitSeconds: [94, 91],
    settlementId: 'track-01',
    settledIds,
    bestPaceSecPerKm: 250,
    now: () => 22345,
  });
  assert.equal(run1.ok, true);
  assert.equal(run1.completedActivity.totalMeters, 800);
  assert.equal(run1.completedActivity.isPersonalBest, true);
  assert.equal(run1.completedActivity.fastestLapSeconds, 91);
  assert.ok(run1.completedActivity.rewardCoins >= 15 && run1.completedActivity.rewardCoins <= 30);
  assert.equal(run1.completedActivity.requiresPhoto, false);

  const dupRun = evaluateTrack400mRun({durationSeconds: 185, laps: 2, settlementId: 'track-01', settledIds});
  assert.equal(dupRun.ok, false);
  assert.equal(dupRun.duplicate, true);
  assert.equal(dupRun.rewardCoins, 0);
  assert.equal(dupRun.rewardYuan, 0);

  const trackArr1 = evaluateTrack400mRun({durationSeconds: 185, laps: 2, settlementId: 'track-arr-01', settledIds: seenArray});
  assert.equal(trackArr1.ok, true);
  assert.ok(trackArr1.completedActivity.rewardCoins >= 15);
  const trackArr2 = evaluateTrack400mRun({durationSeconds: 185, laps: 2, settlementId: 'track-arr-01', settledIds: seenArray});
  assert.equal(trackArr2.ok, false);
  assert.equal(trackArr2.duplicate, true);
  assert.equal(trackArr2.rewardCoins, 0);
  assert.equal(trackArr2.rewardYuan, 0);

  const trackChain1 = evaluateTrack400mRun({durationSeconds: 185, laps: 2, settlementId: 'track-chain-01'});
  assert.equal(trackChain1.ok, true);
  assert.ok(trackChain1.completedActivity.rewardCoins >= 15);
  const trackChain2 = evaluateTrack400mRun({
    durationSeconds: 185,
    laps: 2,
    settlementId: 'track-chain-01',
    settledIds: trackChain1.settledIds,
  });
  assert.equal(trackChain2.ok, false);
  assert.equal(trackChain2.duplicate, true);
  assert.equal(trackChain2.rewardCoins, 0);
  assert.equal(trackChain2.rewardYuan, 0);

  // Hospital 1:1 convenience supplies
  assert.ok(listHospitalSupplies().length >= 5);
  assert.equal(HOSPITAL_SUPPLY_CATALOG['electrolyte-water'].priceYuan, 6);
  const buy = quoteHospitalSupplyPurchase({
    itemId: 'electrolyte-water',
    quantity: 2,
    balance: 20,
    settlementId: 'hosp-buy-1',
    settledIds,
  });
  assert.equal(buy.ok, true);
  assert.equal(buy.totalPriceYuan, 12);
  assert.equal(buy.remainingBalance, 8);
  assert.equal(buy.statusEffect.label, '清凉提神');
  assert.equal(buy.healthPenalty, 0);
  assert.equal(buy.requiresPhoto, false);

  const dupBuy = quoteHospitalSupplyPurchase({
    itemId: 'electrolyte-water',
    quantity: 2,
    balance: 20,
    settlementId: 'hosp-buy-1',
    settledIds,
  });
  assert.equal(dupBuy.ok, false);
  assert.equal(dupBuy.duplicate, true);

  // Free hospital experiences: blood pressure & wheelchair (0 coins, positive flavor, 0 penalty)
  assert.equal(HOSPITAL_FREE_EXPERIENCES['blood-pressure-check'].priceYuan, 0);
  assert.equal(HOSPITAL_FREE_EXPERIENCES['wheelchair-stroll'].priceYuan, 0);
  const bp1 = triggerHospitalFreeExperience({experienceId: 'blood-pressure-check', seed: 7});
  const bp2 = triggerHospitalFreeExperience({experienceId: 'blood-pressure-check', seed: 7});
  assert.deepEqual(bp1, bp2);
  assert.equal(bp1.ok, true);
  assert.equal(bp1.priceYuan, 0);
  assert.equal(bp1.healthPenalty, 0);
  assert.equal(bp1.statusEffect.label, '清凉提神');

  const wc = triggerHospitalFreeExperience({experienceId: 'wheelchair-stroll'});
  assert.equal(wc.ok, true);
  assert.equal(wc.priceYuan, 0);
  assert.equal(wc.healthPenalty, 0);
  assert.equal(wc.statusEffect.label, '步履轻快');

  // Null/NaN defense across all exports
  assert.equal(evaluateBasketballShot(null).ok, false);
  assert.equal(evaluateBasketballShot({power: NaN, arcDeg: 45}).ok, false);
  assert.equal(settleBasketballSession(null).ok, false);
  assert.equal(evaluateTrack400mRun(null).ok, false);
  assert.equal(evaluateTrack400mRun({durationSeconds: NaN, settlementId: 'x'}).ok, false);
  assert.equal(formatPacePerKm(NaN), null);
  assert.equal(quoteHospitalSupplyPurchase(null).ok, false);
  assert.equal(quoteHospitalSupplyPurchase({itemId: 'electrolyte-water', balance: NaN}).ok, false);
  assert.equal(triggerHospitalFreeExperience(null).ok, false);
});
