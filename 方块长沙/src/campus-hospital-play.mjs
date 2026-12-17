/**
 * Campus playground (basketball shootout / 400m track) & hospital convenience play.
 * Pure functions + deterministic seeded PRNG.
 * Rules:
 * - Zero unlock gates, free to start at campus anytime, no photo reward binding.
 * - Strict 1:1 real Changsha pricing (1 coin = 1 RMB).
 * - Deduplication via activityId + settlementId; no anti-cheat punishment or HP loss.
 */

function hashSeed(seed) {
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    return (Math.floor(seed) >>> 0) || 0x9e3779b9;
  }
  const text = typeof seed === 'string' && seed.length ? seed : 'changsha-play';
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h || 0x9e3779b9;
}

export function createSeededRng(seed = 1) {
  let state = hashSeed(seed);
  return function nextRandom() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeDedupeKey(activityId, settlementId) {
  return `${activityId}:${settlementId}`;
}

const frozenSettledIndex = new WeakMap();

function getFrozenSet(arr) {
  let set = frozenSettledIndex.get(arr);
  if (!set) {
    set = new Set(arr);
    frozenSettledIndex.set(arr, set);
  }
  return set;
}

function isSettledIn(settledIds, dedupeKey) {
  if (!settledIds) return false;
  if (settledIds instanceof Set) return settledIds.has(dedupeKey);
  if (Array.isArray(settledIds)) {
    if (Object.isFrozen(settledIds)) {
      const tracked = frozenSettledIndex.get(settledIds);
      return tracked ? tracked.has(dedupeKey) : settledIds.includes(dedupeKey);
    }
    return settledIds.includes(dedupeKey);
  }
  return false;
}

function snapshotSettledIds(settledIds) {
  if (settledIds instanceof Set) return Object.freeze([...settledIds]);
  if (Array.isArray(settledIds)) {
    if (Object.isFrozen(settledIds)) {
      const tracked = frozenSettledIndex.get(settledIds);
      return Object.freeze(tracked ? [...tracked] : [...settledIds]);
    }
    return Object.freeze([...settledIds]);
  }
  return Object.freeze([]);
}

function recordSettled(settledIds, dedupeKey) {
  if (settledIds instanceof Set) {
    settledIds.add(dedupeKey);
    return Object.freeze([...settledIds]);
  }
  if (Array.isArray(settledIds)) {
    if (!Object.isFrozen(settledIds)) {
      if (!settledIds.includes(dedupeKey)) settledIds.push(dedupeKey);
      return Object.freeze([...settledIds]);
    }
    const set = getFrozenSet(settledIds);
    set.add(dedupeKey);
    return Object.freeze([...set]);
  }
  return Object.freeze([dedupeKey]);
}

function duplicateSettlementResult(dedupeKey, settledIds) {
  return Object.freeze({
    ok: false,
    reason: 'duplicate-settlement',
    duplicate: true,
    rewardCoins: 0,
    rewardYuan: 0,
    dedupeKey,
    settledIds: snapshotSettledIds(settledIds),
  });
}

export const CAMPUS_BASKETBALL_CONFIG = Object.freeze({
  activityId: 'campus-basketball-shootout',
  name: '校园操场投篮挑战',
  freeToPlay: true,
  requiresUnlock: false,
  requiresPhoto: false,
  idealPower: 0.68,
  idealArcDeg: 48,
  twoPointerPoints: 2,
  threePointerDistanceM: 6.75,
  threePointerPoints: 3,
  minRewardCoins: 15,
  maxRewardCoins: 30,
});

export function evaluateBasketballShot(input = {}) {
  if (!input || typeof input !== 'object') {
    return Object.freeze({ok: false, reason: 'invalid-shot-params'});
  }
  const {
    power,
    arcDeg,
    distanceM = 4.6,
    windMps = 0,
    streak = 0,
    seed = 1,
  } = input;

  if (
    !Number.isFinite(power) || power < 0 || power > 1
    || !Number.isFinite(arcDeg) || arcDeg < 15 || arcDeg > 80
    || !Number.isFinite(distanceM) || distanceM < 1 || distanceM > 12
    || !Number.isFinite(windMps) || Math.abs(windMps) > 15
    || !Number.isInteger(streak) || streak < 0
  ) {
    return Object.freeze({ok: false, reason: 'invalid-shot-params'});
  }

  const rng = createSeededRng(`${seed}:${power.toFixed(3)}:${arcDeg.toFixed(2)}:${distanceM.toFixed(2)}:${streak}`);
  const idealPower = Math.min(0.95, Math.max(0.35, 0.56 + (distanceM - 3) * 0.045));
  const idealArcDeg = distanceM >= CAMPUS_BASKETBALL_CONFIG.threePointerDistanceM ? 50 : 47;

  const powerDiff = power - idealPower;
  const arcDiff = arcDeg - idealArcDeg;
  const windPenalty = Math.abs(windMps) * 0.012;
  const jitter = (rng() - 0.5) * 0.04;
  const combinedError = Math.hypot(powerDiff / 0.14, arcDiff / 11) + windPenalty + jitter;

  const isThreePointer = distanceM >= CAMPUS_BASKETBALL_CONFIG.threePointerDistanceM;
  const basePoints = isThreePointer
    ? CAMPUS_BASKETBALL_CONFIG.threePointerPoints
    : CAMPUS_BASKETBALL_CONFIG.twoPointerPoints;

  let outcome;
  let made = false;
  let tip;
  if (combinedError <= 0.58) {
    outcome = 'swish';
    made = true;
    tip = isThreePointer ? '漂亮！远投空心刷网！' : '干脆利落的空心入网！';
  } else if (combinedError <= 1.08) {
    outcome = 'bank';
    made = true;
    tip = '稳健打板入筐！';
  } else if (combinedError <= 1.55) {
    outcome = 'rim-out';
    made = false;
    tip = Math.abs(powerDiff) >= Math.abs(arcDiff / 60)
      ? (powerDiff > 0 ? '力度稍大一点，手腕再柔和些' : '差一点点力道，出手再送稳些')
      : (arcDiff > 0 ? '弧线偏高了些，稍微压平一点' : '弧线偏平，抬高出手角度更容易进');
  } else {
    outcome = 'airball';
    made = false;
    tip = '没关系，先找准篮筐节奏再来一球！';
  }

  const nextStreak = made ? streak + 1 : 0;
  const streakBonus = made && nextStreak >= 3 ? (nextStreak >= 5 ? 2 : 1) : 0;
  const swishBonus = outcome === 'swish' ? 1 : 0;
  const pointsEarned = made ? basePoints + streakBonus + swishBonus : 0;

  return Object.freeze({
    ok: true,
    made,
    outcome,
    isThreePointer,
    pointsEarned,
    streakBonus,
    nextStreak,
    idealPower: Number(idealPower.toFixed(3)),
    idealArcDeg,
    tip,
    freeToPlay: true,
    requiresPhoto: false,
  });
}

export function settleBasketballSession(input = {}) {
  if (!input || typeof input !== 'object') {
    return Object.freeze({ok: false, reason: 'invalid-session'});
  }
  const {
    shots,
    settlementId,
    honorOnly = false,
    settledIds = null,
    now = () => Date.now(),
  } = input;

  if (!Array.isArray(shots) || shots.length === 0) {
    return Object.freeze({ok: false, reason: 'no-shots'});
  }
  const cleanSettlementId = typeof settlementId === 'string' ? settlementId.trim() : '';
  if (!cleanSettlementId) {
    return Object.freeze({ok: false, reason: 'invalid-settlement-id'});
  }

  const activityId = CAMPUS_BASKETBALL_CONFIG.activityId;
  const dedupeKey = makeDedupeKey(activityId, cleanSettlementId);
  if (isSettledIn(settledIds, dedupeKey)) {
    return duplicateSettlementResult(dedupeKey, settledIds);
  }

  let totalShots = 0;
  let madeShots = 0;
  let swishCount = 0;
  let totalScore = 0;
  let currentStreak = 0;
  let maxStreak = 0;

  for (const shot of shots) {
    if (!shot || typeof shot !== 'object' || shot.ok === false) continue;
    totalShots += 1;
    if (shot.made) {
      madeShots += 1;
      currentStreak += 1;
      maxStreak = Math.max(maxStreak, currentStreak);
      if (shot.outcome === 'swish') swishCount += 1;
      totalScore += Number.isFinite(shot.pointsEarned) && shot.pointsEarned >= 0 ? shot.pointsEarned : 2;
    } else {
      currentStreak = 0;
    }
  }

  if (totalShots === 0) {
    return Object.freeze({ok: false, reason: 'no-valid-shots'});
  }

  const accuracy = Number((madeShots / totalShots).toFixed(3));
  let rewardCoins = 0;
  if (!honorOnly && madeShots > 0) {
    const scoreFactor = Math.min(1, totalScore / 24);
    const rawReward = CAMPUS_BASKETBALL_CONFIG.minRewardCoins
      + Math.round(scoreFactor * (CAMPUS_BASKETBALL_CONFIG.maxRewardCoins - CAMPUS_BASKETBALL_CONFIG.minRewardCoins));
    rewardCoins = Math.max(
      CAMPUS_BASKETBALL_CONFIG.minRewardCoins,
      Math.min(CAMPUS_BASKETBALL_CONFIG.maxRewardCoins, rawReward),
    );
  }

  const honorTitle = maxStreak >= 5
    ? '球场连中射手'
    : madeShots >= Math.ceil(totalShots * 0.6)
      ? '稳健外线投手'
      : '操场热身达人';

  const nextSettledIds = recordSettled(settledIds, dedupeKey);
  const completedAt = typeof now === 'function' ? now() : Date.now();

  const completedActivity = Object.freeze({
    activityId,
    settlementId: cleanSettlementId,
    dedupeKey,
    totalShots,
    madeShots,
    swishCount,
    maxStreak,
    totalScore,
    accuracy,
    honorOnly: Boolean(honorOnly),
    honorTitle,
    rewardCoins,
    freeToPlay: true,
    requiresUnlock: false,
    requiresPhoto: false,
    completedAt,
  });

  return Object.freeze({ok: true, completedActivity, settledIds: nextSettledIds});
}

export const CAMPUS_TRACK_CONFIG = Object.freeze({
  activityId: 'campus-track-400m',
  name: '校园 400m 跑圈挑战',
  lapDistanceMeters: 400,
  freeToPlay: true,
  requiresUnlock: false,
  requiresPhoto: false,
  minRewardCoins: 15,
  maxRewardCoins: 30,
});

export function formatPacePerKm(paceSecPerKm) {
  if (!Number.isFinite(paceSecPerKm) || paceSecPerKm <= 0) return null;
  const totalSec = Math.round(paceSecPerKm);
  const minutes = Math.floor(totalSec / 60);
  const seconds = totalSec % 60;
  return `${minutes}'${String(seconds).padStart(2, '0')}"/km`;
}

export function evaluateTrack400mRun(input = {}) {
  if (!input || typeof input !== 'object') {
    return Object.freeze({ok: false, reason: 'invalid-run-params'});
  }
  const {
    durationSeconds,
    laps = 1,
    splitSeconds = [],
    settlementId,
    honorOnly = false,
    settledIds = null,
    bestPaceSecPerKm = null,
    now = () => Date.now(),
  } = input;

  if (
    !Number.isFinite(durationSeconds) || durationSeconds <= 10 || durationSeconds > 7200
    || !Number.isInteger(laps) || laps < 1 || laps > 25
  ) {
    return Object.freeze({ok: false, reason: 'invalid-run-params'});
  }

  const cleanSettlementId = typeof settlementId === 'string' ? settlementId.trim() : '';
  if (!cleanSettlementId) {
    return Object.freeze({ok: false, reason: 'invalid-settlement-id'});
  }

  const activityId = CAMPUS_TRACK_CONFIG.activityId;
  const dedupeKey = makeDedupeKey(activityId, cleanSettlementId);
  if (isSettledIn(settledIds, dedupeKey)) {
    return duplicateSettlementResult(dedupeKey, settledIds);
  }

  const totalMeters = laps * CAMPUS_TRACK_CONFIG.lapDistanceMeters;
  const paceSecPerKm = Number(((durationSeconds / totalMeters) * 1000).toFixed(2));
  const avgLapSeconds = Number((durationSeconds / laps).toFixed(2));
  const validSplits = Array.isArray(splitSeconds)
    ? splitSeconds.filter(sec => Number.isFinite(sec) && sec > 0).map(sec => Number(sec.toFixed(2)))
    : [];
  const fastestLapSeconds = validSplits.length ? Math.min(...validSplits) : avgLapSeconds;

  let grade;
  let honorTitle;
  if (paceSecPerKm <= 220) {
    grade = 'sprint-pro';
    honorTitle = '操场飞毛腿';
  } else if (paceSecPerKm <= 320) {
    grade = 'steady-runner';
    honorTitle = '稳步配速跑者';
  } else {
    grade = 'leisure-jog';
    honorTitle = '晚风慢跑达人';
  }

  const isPersonalBest = Number.isFinite(bestPaceSecPerKm) && bestPaceSecPerKm > 0
    ? paceSecPerKm < bestPaceSecPerKm
    : true;

  let rewardCoins = 0;
  if (!honorOnly) {
    const base = grade === 'sprint-pro' ? 28 : grade === 'steady-runner' ? 22 : 16;
    const bonus = Math.min(2, Math.max(0, laps - 1));
    rewardCoins = Math.max(
      CAMPUS_TRACK_CONFIG.minRewardCoins,
      Math.min(CAMPUS_TRACK_CONFIG.maxRewardCoins, base + bonus),
    );
  }

  const nextSettledIds = recordSettled(settledIds, dedupeKey);
  const completedAt = typeof now === 'function' ? now() : Date.now();

  const completedActivity = Object.freeze({
    activityId,
    settlementId: cleanSettlementId,
    dedupeKey,
    laps,
    totalMeters,
    durationSeconds: Number(durationSeconds.toFixed(2)),
    avgLapSeconds,
    fastestLapSeconds,
    paceSecPerKm,
    paceLabel: formatPacePerKm(paceSecPerKm),
    grade,
    honorTitle,
    isPersonalBest,
    honorOnly: Boolean(honorOnly),
    rewardCoins,
    freeToPlay: true,
    requiresUnlock: false,
    requiresPhoto: false,
    completedAt,
  });

  return Object.freeze({ok: true, completedActivity, settledIds: nextSettledIds});
}

export const HOSPITAL_SUPPLY_CATALOG = Object.freeze({
  'electrolyte-water': Object.freeze({
    id: 'electrolyte-water',
    name: '电解质补液饮',
    priceYuan: 6,
    category: 'hospital-convenience',
    statusEffect: Object.freeze({
      id: 'refreshing-cool',
      label: '清凉提神',
      durationSeconds: 180,
      note: '补充水分与电解质，逛城更有精神',
    }),
  }),
  'cooling-patch': Object.freeze({
    id: 'cooling-patch',
    name: '冰凉退热贴（4贴装）',
    priceYuan: 12,
    category: 'hospital-convenience',
    statusEffect: Object.freeze({
      id: 'refreshing-cool',
      label: '清凉提神',
      durationSeconds: 240,
      note: '额头一阵清凉，暑气瞬间散去',
    }),
  }),
  'mint-lozenges': Object.freeze({
    id: 'mint-lozenges',
    name: '薄荷润喉糖',
    priceYuan: 8,
    category: 'hospital-convenience',
    statusEffect: Object.freeze({
      id: 'soothing-mint',
      label: '喉间清润',
      durationSeconds: 180,
      note: '淡淡薄荷清香，嗓子舒畅不少',
    }),
  }),
  'bandaid-pack': Object.freeze({
    id: 'bandaid-pack',
    name: '便携防水创可贴（10片）',
    priceYuan: 9,
    category: 'hospital-convenience',
    statusEffect: Object.freeze({
      id: 'ready-care',
      label: '安心整备',
      durationSeconds: 240,
      note: '随身常备小物，出门骑行散步更安心',
    }),
  }),
  'herbal-balm': Object.freeze({
    id: 'herbal-balm',
    name: '清凉风油精',
    priceYuan: 5,
    category: 'hospital-convenience',
    statusEffect: Object.freeze({
      id: 'brisk-focus',
      label: '清凉提神',
      durationSeconds: 180,
      note: '经典长沙夏日提神小绿瓶，一抹神清气爽',
    }),
  }),
});

export const HOSPITAL_FREE_EXPERIENCES = Object.freeze({
  'blood-pressure-check': Object.freeze({
    id: 'blood-pressure-check',
    name: '免费自助量血压',
    priceYuan: 0,
    freeToUse: true,
    requiresUnlock: false,
    requiresPhoto: false,
    statusLabel: '元气满满',
  }),
  'wheelchair-stroll': Object.freeze({
    id: 'wheelchair-stroll',
    name: '免费便民轮椅体验',
    priceYuan: 0,
    freeToUse: true,
    requiresUnlock: false,
    requiresPhoto: false,
    statusLabel: '步履轻快',
  }),
});

export function listHospitalSupplies() {
  return Object.freeze(Object.values(HOSPITAL_SUPPLY_CATALOG));
}

export function quoteHospitalSupplyPurchase(input = {}) {
  if (!input || typeof input !== 'object') {
    return Object.freeze({ok: false, reason: 'invalid-purchase-request'});
  }
  const {
    itemId,
    quantity = 1,
    balance,
    settlementId = null,
    settledIds = null,
  } = input;

  if (typeof itemId !== 'string' || !Object.hasOwn(HOSPITAL_SUPPLY_CATALOG, itemId)) {
    return Object.freeze({ok: false, reason: 'unknown-supply-item'});
  }
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
    return Object.freeze({ok: false, reason: 'invalid-quantity'});
  }
  if (!Number.isSafeInteger(balance) || balance < 0) {
    return Object.freeze({ok: false, reason: 'invalid-balance'});
  }

  const activityId = 'hospital-convenience-supply';
  let dedupeKey = null;
  if (settlementId !== null && settlementId !== undefined) {
    const cleanId = typeof settlementId === 'string' ? settlementId.trim() : '';
    if (!cleanId) return Object.freeze({ok: false, reason: 'invalid-settlement-id'});
    dedupeKey = makeDedupeKey(activityId, cleanId);
    if (isSettledIn(settledIds, dedupeKey)) {
      return duplicateSettlementResult(dedupeKey, settledIds);
    }
  }

  const item = HOSPITAL_SUPPLY_CATALOG[itemId];
  const totalPriceYuan = item.priceYuan * quantity;
  if (balance < totalPriceYuan) {
    return Object.freeze({
      ok: false,
      reason: 'insufficient-funds',
      requiredYuan: totalPriceYuan,
      balance,
    });
  }

  const nextSettledIds = dedupeKey ? recordSettled(settledIds, dedupeKey) : snapshotSettledIds(settledIds);

  return Object.freeze({
    ok: true,
    activityId,
    dedupeKey,
    settledIds: nextSettledIds,
    itemId: item.id,
    itemName: item.name,
    unitPriceYuan: item.priceYuan,
    quantity,
    totalPriceYuan,
    remainingBalance: balance - totalPriceYuan,
    statusEffect: item.statusEffect,
    healthPenalty: 0,
    requiresUnlock: false,
    requiresPhoto: false,
  });
}

export function triggerHospitalFreeExperience(input = {}) {
  if (!input || typeof input !== 'object') {
    return Object.freeze({ok: false, reason: 'invalid-experience-request'});
  }
  const {experienceId, seed = 1} = input;
  if (typeof experienceId !== 'string' || !Object.hasOwn(HOSPITAL_FREE_EXPERIENCES, experienceId)) {
    return Object.freeze({ok: false, reason: 'unknown-experience'});
  }

  const rng = createSeededRng(`${experienceId}:${seed}`);
  if (experienceId === 'blood-pressure-check') {
    const systolic = 108 + Math.floor(rng() * 17);
    const diastolic = 68 + Math.floor(rng() * 15);
    const heartRate = 66 + Math.floor(rng() * 19);
    return Object.freeze({
      ok: true,
      experienceId,
      name: HOSPITAL_FREE_EXPERIENCES[experienceId].name,
      priceYuan: 0,
      reading: Object.freeze({systolicMmHg: systolic, diastolicMmHg: diastolic, heartRateBpm: heartRate}),
      statusEffect: Object.freeze({
        id: 'vitality-boost',
        label: '清凉提神',
        durationSeconds: 180,
        note: `血压 ${systolic}/${diastolic} mmHg，心率 ${heartRate} 次/分，状态稳稳的！`,
      }),
      healthPenalty: 0,
      requiresUnlock: false,
      requiresPhoto: false,
    });
  }

  return Object.freeze({
    ok: true,
    experienceId,
    name: HOSPITAL_FREE_EXPERIENCES[experienceId].name,
    priceYuan: 0,
    statusEffect: Object.freeze({
      id: 'light-footed',
      label: '步履轻快',
      durationSeconds: 180,
      note: '沿无障碍缓坡轻松滑行体验一圈，切身感受院区便民设施，起身步履轻快！',
    }),
    healthPenalty: 0,
    requiresUnlock: false,
    requiresPhoto: false,
  });
}
