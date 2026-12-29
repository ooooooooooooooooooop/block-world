import streetLife from '../data/street-life.json' with {type: 'json'};
import {classifyFishCatch, FISHING_CATCH_POOL, FISHING_CATCH_POOL_V2, fishingPull} from './fishing-catalog.mjs';

const riverKinds = new Map(streetLife.spots
  .filter(node => ['river-fishing', 'river-bench'].includes(node.interactionKind))
  .map(node => [node.id, node.interactionKind]));

export {FISHING_CATCH_POOL as RIVER_CATCH_POOL};
export const RIVER_FISHING_RANGE_M = 5;

export function canKeepCatch(item) {
  return item?.kind === 'fish' || (item?.ruleVersion !== 2 && item?.kind === 'crustacean');
}

const STEP_SECONDS = 0.01;
const CAST_TICKS = 70;
const CHARGE_TICKS = 125;
const BITE_TICKS = 135;
const UNSAFE_TICKS = 85;
const SAFE_MIN = 0.28;
const SAFE_MAX = 0.72;
const LANDING_DISTANCE_M = 0.8;
const SURGE_WARNING_TICKS = 30;
const FIRST_SURGE_TICK = 70;
const MAX_SURGE_RECOVERY = 6;
const WORLD_DAY_SECONDS = 24 * 60;
const WIND = '江风顺着水面吹来，吹一会儿再走也行。';
const RELEASE_LINES = Object.freeze({
  fish: '一摆尾就回了湘江，连个再见都没顾上。',
  crustacean: '它把钳子一收，贴着水底溜了。',
  souvenir: '把这点故事放回湘江，水面慢慢合上了。',
});

const WEATHER_BENCH_LINES = Object.freeze({
  clear: Object.freeze({
    dawn: '对岸还带着薄雾，江面先亮了一小块。',
    day: '日光落在湘江上，碎成一片一片的亮。',
    sunset: '橘子洲的树影伸长了，水上还留着一点橙。',
    night: '两岸的灯落进江里，跟着水纹慢慢晃。',
  }),
  rain: Object.freeze({
    dawn: '细雨打在湘江晨雾里，远岸的楼影淡成一笔水墨。',
    day: '雨点一圈圈落进江心，倒把浮漂衬得格外清静。',
    sunset: '雨脚拖着暮色往岳麓山去，江面泛着微凉的青。',
    night: '细雨敲着江岸栏杆，霓虹倒影在水里揉成了金丝。',
  }),
  fog: Object.freeze({
    dawn: '乳白江雾漫过橘子洲头，只听见轮渡远远一声汽笛。',
    day: '薄雾迟迟不肯散，近水清亮，对岸像悬在半空里。',
    sunset: '晚雾把夕阳晕成橘红一团，连江风都慢了半拍。',
    night: '雾气裹着两岸灯火，水面像铺了一层毛玻璃。',
  }),
  overcast: Object.freeze({
    dawn: '云层压得低低的，江风带点凉意，正适合早口垂钓。',
    day: '阴天江面不刺眼，水色沉稳，看着浮漂心里也跟着静。',
    sunset: '云缝里漏出几缕橘光，湘江岸边收杆的人渐渐多了。',
    night: '厚云遮住月亮，江岸路灯一盏盏亮成一条长链。',
  }),
  windy: Object.freeze({
    dawn: '晨风掀着细碎浪花拍岸，水草边正是鱼群找食的好时候。',
    day: '江风敞亮地吹过堤岸，水面亮晶晶地一路翻涌向北。',
    sunset: '晚风把橘子洲的树叶吹得沙沙响，落日余晖在水波上乱跳。',
    night: '夜风顺着湘江灌过来，带着微湿的水汽和远处夜市烟火气。',
  }),
});

function normalizeWeatherKey(weather) {
  if (typeof weather !== 'string' || !weather) return 'clear';
  const key = weather.trim().toLowerCase();
  if (key === 'sunny' || key === 'fair') return 'clear';
  if (key === 'cloudy') return 'overcast';
  return Object.hasOwn(WEATHER_BENCH_LINES, key) ? key : 'clear';
}

function formatCatchExclamation(candidate, grade) {
  if (!candidate) return null;
  if (!grade || candidate.kind !== 'fish') return candidate.quip ?? null;
  const kgText = (candidate.weightG / 1000).toFixed(2);
  if (grade.tier === 'king') {
    return `湘江鱼王出水！${candidate.name}足有 ${kgText} 公斤（${candidate.lengthCm} cm），岸边看热闹的都掏出手机了！`;
  }
  if (grade.tier === 'trophy') {
    const tail = candidate.quip ? ` ${candidate.quip}` : '手腕都被它拽得发酸！';
    return `好大一条${candidate.name}大货（${kgText} 公斤）！抄网差点没兜住。${tail}`;
  }
  return candidate.quip ?? `稳稳提上一条标准${candidate.name}，江风正好。`;
}

function describeSurgeBeat(warningTicks) {
  if (!warningTicks || warningTicks <= 0) return { surgeBeat: null, surgeCueText: null };
  if (warningTicks > 20) return { surgeBeat: 'windup', surgeCueText: '鱼尾沉水蓄力…' };
  if (warningTicks > 10) return { surgeBeat: 'brace', surgeCueText: '竿梢发紧，准备松线！' };
  return { surgeBeat: 'slack-now', surgeCueText: '爆冲将至，立刻放线泄力！' };
}

const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(value, max));
const mix = (min, max, fraction) => min + (max - min) * fraction;
const multiplier = value => Number.isFinite(value) ? clamp(value, 0.5, 2) : 1;

function seedNumber(seed) {
  let hash = 2166136261;
  for (const char of String(seed)) hash = Math.imul(hash ^ char.codePointAt(0), 16777619);
  return hash >>> 0;
}

function seededRandom(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let sample = Math.imul(state ^ (state >>> 15), state | 1);
    sample ^= sample + Math.imul(sample ^ (sample >>> 7), sample | 61);
    return ((sample ^ (sample >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleCatch(castId, bait, random, castContext) {
  const pool = castContext ? FISHING_CATCH_POOL_V2 : FISHING_CATCH_POOL;
  const weights = pool.map(item => {
    let weight = item.weight * (item.encounterWeights?.[castContext?.timeBand] ?? 1);
    if (item.kind === 'fish' && item.weightG[1] >= 2000) weight *= multiplier(bait.largeFishOddsMultiplier);
    if (item.kind === 'fish' && item.fightPattern === bait.preferredFightPattern) {
      weight *= multiplier(bait.preferredFightOddsMultiplier);
    }
    return weight;
  });
  let roll = random() * weights.reduce((sum, weight) => sum + weight, 0);
  const index = weights.findIndex(weight => (roll -= weight) < 0);
  const {weightG, lengthCm, weight, encounterWeights, ...item} = pool.at(index);
  const size = random();
  const [minWeight, maxWeight] = weightG;
  const weightGrams = Math.round(mix(minWeight, maxWeight, size));
  const candidate = Object.freeze({
    ...item, catchId: castId,
    weightG: weightGrams,
    lengthCm: Math.round(mix(...lengthCm, size)),
    ...(castContext ? {ruleVersion: castContext.ruleVersion} : {}),
  });
  return {candidate, sizeFraction: maxWeight > minWeight ? (weightGrams - minWeight) / (maxWeight - minWeight) : 0};
}

function surgeTick(profile, tick) {
  // The windup begins before the first pulse and repeats at the same offset each cycle.
  const offset = tick - FIRST_SURGE_TICK;
  return offset < 0 ? offset : offset % profile.burstPeriod;
}

function surgeWarningTicks(cast, tick) {
  const {profile} = cast;
  if (!profile || !Number.isFinite(profile.burstPeriod) || profile.burstPeriod <= 0 || !Number.isFinite(tick)) return 0;
  const offset = surgeTick(profile, tick);
  const until = offset < 0 ? -offset : profile.burstPeriod - offset;
  return until <= SURGE_WARNING_TICKS ? until : 0;
}

export function burstPhase(profile, tick) {
  if (!profile || !Number.isFinite(profile.burstPeriod) || profile.burstPeriod <= 0
    || !Number.isFinite(profile.burstTicks) || profile.burstTicks <= 0
    || !Number.isFinite(tick)) return 0;
  const offset = surgeTick(profile, tick);
  return offset < 0 || offset >= profile.burstTicks ? 0 : clamp(offset / profile.burstTicks, 0, 1);
}

export function computeSurgeRecovery({reeling, phase, tension, reelSpeed, lineSpeed}) {
  const baseLineSpeed = Number.isFinite(lineSpeed) ? lineSpeed : 0;
  if (!reeling || !Number.isFinite(phase) || phase <= 0 || phase >= 1) {
    return {lineSpeed: baseLineSpeed, recovery: 0};
  }
  const safeTension = Number.isFinite(tension) ? clamp(tension, SAFE_MIN, SAFE_MAX) : 0.5;
  const safeReelSpeed = multiplier(reelSpeed);
  // A loaded drag can stall winding, but never pay out extra line.
  const wave = clamp(Math.sin(Math.PI * phase), 0, 1);
  const load = clamp((safeTension - 0.45) / (SAFE_MAX - 0.45), 0, 1);
  let nextLineSpeed = baseLineSpeed + Math.max(0, -baseLineSpeed) * wave * load;
  // As the rod straightens, a lightly tensioned line can follow the fish
  // back. Longer pulses return more line at the same peak speed.
  const give = clamp((0.48 - safeTension) / 0.10, 0, 1) * clamp((safeTension - SAFE_MIN) / 0.05, 0, 1);
  const fall = clamp(-Math.sin(2 * Math.PI * phase), 0, 1);
  const rawRecovery = give * fall * MAX_SURGE_RECOVERY;
  const recovery = Number.isFinite(rawRecovery) ? clamp(rawRecovery, 0, MAX_SURGE_RECOVERY) : 0;
  nextLineSpeed -= 1.24 * safeReelSpeed * recovery;
  return {
    lineSpeed: Number.isFinite(nextLineSpeed) ? nextLineSpeed : baseLineSpeed,
    recovery,
  };
}

function swimV2({candidate, profile}, tick, phase) {
  const pattern = candidate.fightPattern;
  const rhythmPull = fishingPull(pattern, tick * STEP_SECONDS, candidate.id);
  const steadyPull = pattern === 'surge'
    ? 0.08 + clamp(rhythmPull - 0.14, -0.04, 0.16) * 0.25
    : rhythmPull;
  if (!phase) return steadyPull;
  const rhythmBias = pattern === 'surge' ? clamp(0.88 + rhythmPull * 0.18, 0.85, 1.15) : 1;
  return steadyPull + mix(0.95, 1.3, profile.size) * rhythmBias * Math.sin(Math.PI * phase);
}

/** World clock hour in [0, 24). The clock can also wrap across midnight. */
export function riverBenchView(clockHour, weather) {
  const safeHour = typeof clockHour === 'number' && Number.isFinite(clockHour) ? clockHour : 12;
  const hour = ((safeHour % 24) + 24) % 24;
  let phase = 'night';
  if (hour >= 5 && hour < 8) phase = 'dawn';
  else if (hour >= 8 && hour < 17) phase = 'day';
  else if (hour >= 17 && hour < 19) phase = 'sunset';
  if (weather === undefined) {
    return {phase, line: WEATHER_BENCH_LINES.clear[phase]};
  }
  const weatherKey = normalizeWeatherKey(weather);
  return {phase, weather: weatherKey, line: WEATHER_BENCH_LINES[weatherKey][phase]};
}

export function describeRiversideMood(clockHour, weather = 'clear') {
  return Object.freeze(riverBenchView(clockHour, weather));
}

/**
 * Update takes elapsed seconds, a player position in world metres, and optional world clock.
 * act('cast', {castId, ruleVersion, waterBodyId, rodEffects, baitEffects}) snapshots cast inputs.
 * Use the supplied or returned castId for the ledger transaction. Where keeping
 * requires that transaction, call act('keep') after the ledger accepts the catch.
 * Hold preserves a display prop until stow.
 * Seeded IDs are for replays. Live play generates IDs independent of the simulation RNG.
 */
export function createRiverPlay(options = {}) {
  const safeOptions = options && typeof options === 'object' ? options : {};
  const {seed, rng, clockHour: rawClockHour = 12, ruleVersion = 1, weather} = safeOptions;
  let clockHour = typeof rawClockHour === 'number' && Number.isFinite(rawClockHour) ? rawClockHour : 12;
  const seedKey = seed === undefined ? null : seedNumber(seed);
  const customRng = typeof rng === 'function' ? rng : null;
  const source = customRng ?? (seedKey === null ? Math.random : seededRandom(seedKey));
  const random = () => {
    const value = source();
    return Number.isFinite(value) ? clamp(value, 0, 1 - Number.EPSILON) : 0;
  };
  let currentWeather = weather;
  let castNumber = 0;
  let spot = null;
  let phase = 'idle';
  let elapsedTicks = 0;
  let remainder = 0;
  let cast = null;
  let caught = null;
  let held = null;
  let quip = null;
  let escapeReason = null;

  function setPhase(next) {
    phase = next;
    elapsedTicks = 0;
  }

  function getState() {
    let rod = null;
    let bench = null;
    const warning = phase === 'fighting' ? surgeWarningTicks(cast, elapsedTicks) : 0;
    if (phase === 'seated') {
      bench = {
        ...(currentWeather === undefined ? riverBenchView(clockHour) : riverBenchView(clockHour, currentWeather)),
        wind: WIND,
        camera: {facing: {x: Math.sin(spot.yaw), z: Math.cos(spot.yaw)},
          yawOffset: 0.08, pitchOffset: -0.05, easeSeconds: 0.8},
      };
    } else if (cast || phase === 'charging') {
      const preBend = warning ? 1 - warning / SURGE_WARNING_TICKS : 0;
      let bobber = null;
      if (['waiting', 'biting', 'fighting'].includes(phase)) {
        const seconds = elapsedTicks * STEP_SECONDS;
        const submerged = phase !== 'waiting';
        bobber = {
          lateralOffsetM: Math.sin(seconds * 1.6) * 0.045 + preBend * 0.14,
          heightOffsetM: Math.sin(seconds * 3.1) * 0.025 - (submerged ? 0.11 : 0),
          splash: phase === 'biting' ? Math.max(0, 1 - seconds / 0.75) : 0,
          submerged,
        };
      }
      rod = {
        castProgress: phase === 'charging' ? 0 : phase === 'casting' ? elapsedTicks / CAST_TICKS : 1,
        charge: phase === 'charging' ? clamp(elapsedTicks / CHARGE_TICKS) : cast.charge,
        bobber,
        tension: cast?.tension ?? 0,
        safeMin: SAFE_MIN,
        safeMax: SAFE_MAX,
        stamina: cast?.stamina ?? 1,
        lineLengthM: cast?.lineLengthM ?? 0,
        bend: clamp((cast?.tension ?? 0) * 1.12 + preBend * 0.12),
      };
    }
    const state = {spot, phase, rod, bench, catch: caught, held, quip, castId: cast?.id ?? null, escapeReason};
    if (!cast?.profile) return state;
    const telegraph = warning ? 'surge-incoming' : null;
    const {surgeBeat, surgeCueText} = describeSurgeBeat(warning);
    const {castContext} = cast;
    return {
      ...state, ruleVersion: castContext.ruleVersion, castContext, telegraph,
      hudCue: {
        tension: rod.tension, safeMin: SAFE_MIN, safeMax: SAFE_MAX,
        tensionZone: rod.tension < SAFE_MIN ? 'slack' : rod.tension > SAFE_MAX ? 'tight' : 'safe',
        stamina: rod.stamina, distanceM: rod.lineLengthM, telegraph,
        surgeWarningTicks: warning, surgeBeat, surgeCueText,
      },
    };
  }

  function reset() {
    setPhase('idle');
    remainder = 0;
    cast = null;
    caught = null;
    quip = null;
    escapeReason = null;
  }

  function exit() {
    reset();
    spot = null;
    return getState();
  }

  function enter(node, position = node) {
    if (typeof node?.id !== 'string' || !riverKinds.has(node.id)
      || riverKinds.get(node.id) !== node.interactionKind
      || ![node.x, node.z, node.yaw, position?.x, position?.z].every(Number.isFinite)
      || Math.hypot(position.x - node.x, position.z - node.z) > RIVER_FISHING_RANGE_M) return getState();
    if (spot?.id === node.id && spot?.interactionKind === node.interactionKind) return getState();
    exit();
    spot = Object.freeze({...node});
    if (spot.interactionKind === 'river-bench') setPhase('seated');
    return getState();
  }

  function startCast(castOptions = {}) {
    const safeCastOptions = castOptions && typeof castOptions === 'object' ? castOptions : {};
    const {castId, ruleVersion: castRule = ruleVersion, waterBodyId, rodEffects = {}, baitEffects = {}} = safeCastOptions;
    const safeRodEffects = rodEffects && typeof rodEffects === 'object' ? rodEffects : {};
    const safeBaitEffects = baitEffects && typeof baitEffects === 'object' ? baitEffects : {};
    const charge = phase === 'charging' ? clamp(elapsedTicks / CHARGE_TICKS) : 0;
    reset();
    castNumber++;
    let id = castId;
    if (typeof id !== 'string' || !id || id.trim() !== id) {
      id = seedKey === null
        ? 'cast:' + Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)),
          byte => byte.toString(16).padStart(2, '0')).join('')
        : `cast:seed-${seedKey}-${castNumber}`;
    }
    const castContext = castRule === 2 ? Object.freeze({
      ruleVersion: castRule,
      seed: Math.floor(random() * 4294967296),
      timeBand: riverBenchView(clockHour).phase,
      waterBodyId: typeof waterBodyId === 'string' && waterBodyId ? waterBodyId : spot.surface ?? spot.id,
    }) : null;
    const castRandom = castContext ? seededRandom(castContext.seed) : random;
    const waitSeconds = (3 + castRandom() * 7) * multiplier(safeBaitEffects.waitMultiplier);
    const {candidate, sizeFraction} = sampleCatch(id, safeBaitEffects, castRandom, castContext);
    let profile = null;
    if (castContext) {
      const {fightPattern, weightG} = candidate;
      // Large sustained and returning fish can also muster a burst, with a longer recovery.
      const bursts = fightPattern === 'surge' || (candidate.kind === 'fish' && weightG >= 1000);
      profile = Object.freeze({
        size: sizeFraction,
        burstPeriod: bursts ? (fightPattern === 'surge' ? 235 : 350) : 0,
        burstTicks: Math.max(1, Math.round(mix(22, fightPattern === 'sustained' ? 70 : 47, sizeFraction))),
      });
    }
    cast = {
      id, charge, waitTicks: Math.ceil(waitSeconds / STEP_SECONDS),
      candidate, castContext, profile,
      surge: multiplier(safeRodEffects.surgeMultiplier),
      reelSpeed: multiplier(safeRodEffects.reelSpeedMultiplier),
      lineControl: multiplier(safeRodEffects.lineControlMultiplier),
      tension: 0, stamina: 1, lineLengthM: mix(8, 16, charge),
      reeling: false, unsafeTicks: 0, tightTicks: 0, slackTicks: 0,
    };
    setPhase('casting');
  }

  function act(action, options) {
    if (action === 'exit') return exit();
    if (action === 'stow') held = null;
    if (spot?.interactionKind !== 'river-fishing') return getState();

    if (held && phase === 'idle' && (action === 'keep' || action === 'release')) {
      if (action === 'keep' && !canKeepCatch(held)) return getState();
      quip = action === 'release' ? RELEASE_LINES[held.kind] : null;
      held = null;
    } else if (held && (action === 'charge-start' || action === 'cast')) {
      return getState();
    } else if (action === 'charge-start' && (phase === 'idle' || phase === 'escaped')) {
      reset();
      setPhase('charging');
    } else if (action === 'reset') {
      reset();
    } else if (action === 'cast' && ['idle', 'charging', 'escaped'].includes(phase)) {
      startCast(options ?? {});
    } else if (action === 'hook' && phase === 'biting') {
      cast.tension = 0.5;
      setPhase('fighting');
    } else if (phase === 'fighting' && (action === 'reel-start' || action === 'reel-stop')) {
      cast.reeling = action === 'reel-start';
    } else if (phase === 'caught' && ['hold', 'release', 'keep'].includes(action)) {
      if (action === 'keep' && !canKeepCatch(caught)) return getState();
      const releaseLine = action === 'release' ? RELEASE_LINES[caught.kind] : null;
      if (action === 'hold') held = caught;
      reset();
      quip = releaseLine;
    }
    return getState();
  }

  function escape(reason) {
    escapeReason = reason;
    setPhase('escaped');
  }

  function fightTick() {
    const {candidate, profile, reeling, stamina, surge, lineControl, reelSpeed} = cast;
    const phase = burstPhase(profile, elapsedTicks - 1);
    const swim = profile ? swimV2(cast, elapsedTicks - 1, phase) : fishingPull(candidate.fightPattern, elapsedTicks * STEP_SECONDS, candidate.id);
    const pull = swim * stamina * surge;
    const tensionFromFish = pull * 0.26 / lineControl;
    // Bound the fish's contribution even with extreme rod multipliers. Holding gains
    // at least 0.09/s and releasing sheds at least 0.09/s before saturation.
    const tensionRate = (reeling ? 0.33 : -0.36)
      + (profile ? clamp(tensionFromFish, -0.24, 0.27) : tensionFromFish);
    const nextTension = cast.tension + tensionRate * STEP_SECONDS;
    cast.tension = Number.isFinite(nextTension) ? clamp(nextTension) : 0.5;
    const tight = cast.tension > SAFE_MAX;
    const slack = cast.tension < SAFE_MIN;
    if (profile) {
      cast.tightTicks = tight ? cast.tightTicks + 1 : 0;
      cast.slackTicks = slack ? cast.slackTicks + 1 : 0;
      if (cast.tightTicks >= UNSAFE_TICKS) escape('line-snap');
      else if (cast.slackTicks >= UNSAFE_TICKS) escape('hook-slip');
      if (tight || slack) return;
    } else if (tight || slack) {
      cast.unsafeTicks++;
      if (cast.unsafeTicks >= UNSAFE_TICKS) escape(tight ? 'line-break' : 'hook-slip');
      return;
    }

    cast.unsafeTicks = 0;
    const fatigue = profile ? (1 + 0.18 * clamp(swim)) * mix(1.18, 0.76, profile.size) : 1;
    const baseLineSpeed = profile
      ? swim * stamina * (reeling ? 0.35 : 0.48) - (reeling ? 1.24 * reelSpeed : 0)
      : reeling ? pull * 0.40 - 1.06 * reelSpeed : pull * 0.34;
    const {lineSpeed, recovery} = computeSurgeRecovery({
      reeling,
      phase,
      tension: cast.tension,
      reelSpeed,
      lineSpeed: baseLineSpeed,
    });
    const nextStamina = stamina - STEP_SECONDS * (reeling ? 0.086 * (1 + recovery) : 0.036) * fatigue;
    cast.stamina = Number.isFinite(nextStamina) ? clamp(nextStamina, 0, 1) : clamp(stamina, 0, 1);
    const nextLineLengthM = cast.lineLengthM + lineSpeed * STEP_SECONDS;
    cast.lineLengthM = Number.isFinite(nextLineLengthM)
      ? clamp(nextLineLengthM, LANDING_DISTANCE_M, 24)
      : clamp(cast.lineLengthM, LANDING_DISTANCE_M, 24);
    if (cast.stamina === 0 && cast.lineLengthM <= LANDING_DISTANCE_M) {
      const grade = classifyFishCatch(candidate.id, candidate.weightG, candidate.lengthCm);
      caught = grade
        ? Object.freeze({...candidate, sizeTier: grade.tier, sizeLabel: grade.label})
        : candidate;
      quip = formatCatchExclamation(candidate, grade);
      setPhase('caught');
    }
  }

  function simulationTick() {
    elapsedTicks++;
    switch (phase) {
      case 'casting':
        if (elapsedTicks >= CAST_TICKS) setPhase('waiting');
        break;
      case 'waiting':
        if (elapsedTicks >= cast.waitTicks) setPhase('biting');
        break;
      case 'biting':
        if (elapsedTicks >= BITE_TICKS) escape('missed-bite');
        break;
      case 'fighting':
        fightTick();
        break;
    }
  }

  function update(dt, updateOptions = {}) {
    const safeUpdateOptions = updateOptions && typeof updateOptions === 'object' ? updateOptions : {};
    const {position, forward = 0, right = 0, exit: wantsExit = false, clockHour: worldHour, weather: nextWeather} = safeUpdateOptions;
    const seconds = typeof dt === 'number' && Number.isFinite(dt) && dt > 0 ? dt : 0;
    clockHour = typeof worldHour === 'number' && Number.isFinite(worldHour)
      ? worldHour
      : (clockHour + seconds % WORLD_DAY_SECONDS / 60) % 24;
    if (nextWeather !== undefined) currentWeather = nextWeather;
    if (!spot) return getState();
    const moved = (typeof forward === 'number' && Number.isFinite(forward) && forward !== 0)
      || (typeof right === 'number' && Number.isFinite(right) && right !== 0);
    if (wantsExit || (phase === 'seated' && moved)) return exit();
    if (spot.interactionKind === 'river-fishing' && position && typeof position === 'object'
      && (![position.x, position.z].every(Number.isFinite) || Math.hypot(position.x - spot.x, position.z - spot.z) > RIVER_FISHING_RANGE_M)) return exit();

    if (phase === 'charging' || ['casting', 'waiting', 'biting', 'fighting'].includes(phase)) {
      remainder += seconds;
      const steps = Math.floor(remainder / STEP_SECONDS + 1e-9);
      remainder = Math.max(0, remainder - steps * STEP_SECONDS);
      if (phase === 'charging') {
        elapsedTicks = Math.min(CHARGE_TICKS, elapsedTicks + steps);
      } else {
        for (let i = 0; i < steps && phase !== 'caught' && phase !== 'escaped'; i++) simulationTick();
      }
    }
    return getState();
  }

  return {enter, act, update, exit, getState};
}
