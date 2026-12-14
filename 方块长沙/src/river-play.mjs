import streetLife from '../data/street-life.json' with {type: 'json'};

const riverKinds = new Map(streetLife.spots
  .filter(node => ['river-fishing', 'river-bench'].includes(node.interactionKind))
  .map(node => [node.id, node.interactionKind]));

export const RIVER_FISHING_RANGE_M = 5;
const CAST_SECONDS = 0.7;
const WORLD_DAY_SECONDS = 24 * 60;

// Fictional game catches. All measurements are in-game display values.
export const RIVER_CATCH_POOL = Object.freeze([
  {id: 'topmouth-culter', kind: 'fish', name: '湘江翘嘴', nameEn: 'Xiang River Topmouth Culter',
    lengthCm: 38, weightG: 590, rarity: 'common', weight: 33, heldVisual: 'silver-culter',
    quip: '嘴角天生上扬，拍照都不用喊茄子。'},
  {id: 'mandarin-fish', kind: 'fish', name: '桂鱼', nameEn: 'Mandarin Fish',
    lengthCm: 29, weightG: 710, rarity: 'uncommon', weight: 12, heldVisual: 'spotted-mandarin-fish',
    quip: '一身斑点，像是自带了件花衬衫。'},
  {id: 'grass-carp', kind: 'fish', name: '草鱼', nameEn: 'Grass Carp',
    lengthCm: 46, weightG: 1300, rarity: 'common', weight: 27, heldVisual: 'olive-grass-carp',
    quip: '这位刚吃完江底自助，正准备散步。'},
  {id: 'crayfish', kind: 'crustacean', name: '小龙虾', nameEn: 'Crayfish',
    lengthCm: 11, weightG: 52, rarity: 'common', weight: 16, heldVisual: 'red-crayfish',
    quip: '两只钳子举得老高，好像它才是钓鱼的。'},
  {id: 'orange-isle-slipper', kind: 'souvenir', name: '一只沾着橘子洲沙子的旧拖鞋', nameEn: 'Sandy Orange Isle Slipper',
    lengthCm: 25, weightG: 140, rarity: 'uncommon', weight: 7, heldVisual: 'sandy-slipper',
    quip: '左脚漂到了这里，右脚可能还在橘子洲。'},
  {id: 'ferry-ticket', kind: 'souvenir', name: '半张湿漉漉的轮渡旧船票', nameEn: 'Soggy Half of an Old Ferry Ticket',
    lengthCm: 5, weightG: 2, rarity: 'rare', weight: 4, heldVisual: 'torn-ferry-ticket',
    quip: '只剩半张票，江风倒是管够。'},
  {id: 'bottled-night-breeze', kind: 'souvenir', name: '湘江夜风瓶', nameEn: 'Bottled Xiang River Night Breeze',
    lengthCm: 14, weightG: 170, rarity: 'rare', weight: 1, heldVisual: 'glowing-breeze-bottle',
    quip: '瓶盖一松，漏出来一小口昨晚的江风。'},
].map(item => Object.freeze(item)));

const CATCH_WEIGHT = RIVER_CATCH_POOL.reduce((sum, item) => sum + item.weight, 0);
const WIND = '江风顺着水面吹来，吹一会儿再走也行。';
const RELEASE_LINES = Object.freeze({
  fish: '一摆尾就回了湘江，连个再见都没顾上。',
  crustacean: '它把钳子一收，贴着水底溜了。',
  souvenir: '把这点故事放回湘江，水面慢慢合上了。',
});

function chooseCatch(random) {
  let roll = random() * CATCH_WEIGHT;
  for (const item of RIVER_CATCH_POOL) {
    if (roll < item.weight) return item;
    roll -= item.weight;
  }
  return RIVER_CATCH_POOL.at(-1);
}

/** World clock hour in [0, 24). The clock can also wrap across midnight. */
export function riverBenchView(clockHour) {
  const hour = ((clockHour % 24) + 24) % 24;
  if (hour >= 5 && hour < 8) return {phase: 'dawn', line: '对岸还带着薄雾，江面先亮了一小块。'};
  if (hour >= 8 && hour < 17) return {phase: 'day', line: '日光落在湘江上，碎成一片一片的亮。'};
  if (hour >= 17 && hour < 19) return {phase: 'sunset', line: '橘子洲的树影伸长了，水上还留着一点橙。'};
  return {phase: 'night', line: '两岸的灯落进江里，跟着水纹慢慢晃。'};
}

/**
 * Pass a placed street-life spot to enter. Update uses real elapsed seconds,
 * player {x,z} in world metres and world controls {forward,right,exit}.
 * Supply clockHour from the world clock to follow it exactly. The standalone
 * clock runs one game day per 24 real minutes. All angles are radians.
 * Fishing actions: cast from idle, reel on a bite, then hold or release.
 * Hold replaces the current photo prop. Stow clears it, and exit ends the
 * activity while leaving the held prop available for photos away from shore.
 */
export function createRiverPlay({rng = Math.random, clockHour = 12} = {}) {
  let spot = null;
  let phase = 'idle';
  let elapsed = 0;
  let biteAfter = 0;
  let candidate = null;
  let held = null;
  let quip = null;

  function getState() {
    let rod = null;
    let bench = null;
    if (phase === 'casting') {
      rod = {castProgress: elapsed / CAST_SECONDS, bobber: null};
    } else if (phase === 'waiting' || phase === 'biting') {
      const biting = phase === 'biting';
      rod = {castProgress: 1, bobber: {
        lateralOffsetM: Math.sin(elapsed * 1.6) * 0.045,
        heightOffsetM: Math.sin(elapsed * 3.1) * 0.025 - (biting ? 0.11 : 0),
        splash: biting ? Math.max(0, 1 - elapsed / 0.75) : 0,
        submerged: biting,
      }};
    } else if (phase === 'caught') {
      rod = {castProgress: 1, bobber: null};
    } else if (phase === 'seated') {
      bench = {
        ...riverBenchView(clockHour), wind: WIND,
        camera: {facing: {x: Math.sin(spot.yaw), z: Math.cos(spot.yaw)},
          yawOffset: 0.08, pitchOffset: -0.05, easeSeconds: 0.8},
      };
    }
    return {spot, phase, rod, bench, catch: candidate, held, quip};
  }

  function exit() {
    spot = null;
    phase = 'idle';
    elapsed = 0;
    candidate = null;
    quip = null;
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
    if (spot.interactionKind === 'river-bench') phase = 'seated';
    return getState();
  }

  function act(action) {
    if (action === 'exit') return exit();
    if (action === 'stow') held = null;
    if (action === 'cast' && phase === 'idle' && spot?.interactionKind === 'river-fishing') {
      biteAfter = 3 + rng() * 7;
      quip = null;
      elapsed = 0;
      phase = 'casting';
    } else if (action === 'reel' && phase === 'biting') {
      candidate = chooseCatch(rng);
      quip = candidate.quip;
      phase = 'caught';
    } else if (phase === 'caught' && (action === 'hold' || action === 'release')) {
      if (action === 'hold') held = candidate;
      else quip = RELEASE_LINES[candidate.kind];
      candidate = null;
      phase = 'idle';
    }
    return getState();
  }

  function update(dt, {position, forward = 0, right = 0, exit: wantsExit = false, clockHour: worldHour} = {}) {
    const seconds = Number.isFinite(dt) && dt > 0 ? dt : 0;
    clockHour = Number.isFinite(worldHour) ? worldHour : (clockHour + seconds * 24 / WORLD_DAY_SECONDS) % 24;
    if (!spot) return getState();
    if (wantsExit || (phase === 'seated' && (forward || right))) return exit();
    if (spot.interactionKind === 'river-fishing' && position
      && Math.hypot(position.x - spot.x, position.z - spot.z) > RIVER_FISHING_RANGE_M) return exit();

    if (phase === 'casting' || phase === 'waiting' || phase === 'biting') elapsed += seconds;
    if (phase === 'casting' && elapsed >= CAST_SECONDS) {
      phase = 'waiting';
      elapsed -= CAST_SECONDS;
    }
    if (phase === 'waiting' && elapsed >= biteAfter) {
      phase = 'biting';
      elapsed -= biteAfter;
    }
    return getState();
  }

  // Render held.heldVisual in both the live scene and photo capture.
  return {enter, act, update, exit, getState};
}
