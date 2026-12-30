import {formatInteractionPrompt} from './actor-interaction.mjs';

const DEFAULT_FALLBACK_MESSAGE = '走近一位路人，再按 E 打个招呼。';
const DEFAULT_MAX_DISTANCE = 90;
const DEFAULT_MAX_LEVEL_DIFF = 2.5;
const CLOSE_BEHIND_DISTANCE = 4;
export const NEAR_DIRECTION_DEADZONE_M = 2.5;

export function classifyRelativeDirection(dx, dz, yaw = 0, { deadzoneMeters = 0 } = {}) {
  const distance = Math.hypot(dx, dz);
  if (deadzoneMeters > 0 && Number.isFinite(distance) && distance < deadzoneMeters) {
    return '';
  }
  const fx = Math.sin(yaw);
  const fz = -Math.cos(yaw);
  const rx = Math.cos(yaw);
  const rz = Math.sin(yaw);
  const forward = dx * fx + dz * fz;
  const right = dx * rx + dz * rz;
  const angle = Math.atan2(right, forward);
  const octant = Math.PI / 8;
  if (Math.abs(angle) <= octant) return '正前方';
  if (angle > octant && angle <= 3 * octant) return '右前方';
  if (angle < -octant && angle >= -3 * octant) return '左前方';
  if (angle > 3 * octant && angle <= 5 * octant) return '右侧';
  if (angle < -3 * octant && angle >= -5 * octant) return '左侧';
  return '身后';
}

export function classifyStableRelativeDirection(dx, dz, yaw = 0, { deadzoneMeters = NEAR_DIRECTION_DEADZONE_M } = {}) {
  return classifyRelativeDirection(dx, dz, yaw, { deadzoneMeters });
}

function readPosition(target) {
  const pos = target?.root?.position ?? target?.position ?? target;
  if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y) || !Number.isFinite(pos.z)) return null;
  return pos;
}

function isMountedNpc(npc) {
  if (!npc || npc.mounted === false || npc.disposed === true) return false;
  if (npc.root && 'parent' in npc.root && npc.root.parent === null) return false;
  return Boolean(readPosition(npc));
}

function isInteractableSpot(spot) {
  if (!spot || spot.mounted === false || spot.decorative === true) return false;
  if (spot.kind === 'decoration' || spot.category === 'decoration') return false;
  return Boolean(readPosition(spot));
}

export const STREET_CANDIDATE_RULES = Object.freeze({
  maxDistance: 5,
  foodMaxDistance: 4.5,
  maxLevelDifference: 1.2,
  approachClearance: 0.7,
  switchHysteresisMeters: 0.45,
  facingBiasMeters: 1.2,
  viewBiasMeters: 1.7,
  minForwardDot: -0.35,
});

export function streetSpotInteractionKind(spot) {
  if (!spot || typeof spot !== 'object') return null;
  return spot.interactionKind ?? (spot.kind === 'tea' ? 'tea-kiosk' : null);
}

function isSharedDockSpot(spot) {
  const kind = spot?.interactionKind ?? spot?.kind;
  return kind === 'bike-dock' || kind === 'scooter-dock';
}

/**
 * Reachable standing point just outside a stall/bench footprint on the side facing
 * `from`. Aiming at the counter centre itself would hit the stall's own collider.
 */
export function streetSpotApproachPoint(spot, from, clearance = STREET_CANDIDATE_RULES.approachClearance) {
  if (!spot || !Number.isFinite(spot.x) || !Number.isFinite(spot.z)) return null;
  const y = Number.isFinite(spot.y) ? spot.y : (Number.isFinite(from?.y) ? from.y : 0);
  const yaw = Number.isFinite(spot.yaw) ? spot.yaw : 0;
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  const dx = Number.isFinite(from?.x) ? from.x - spot.x : 0;
  const dz = Number.isFinite(from?.z) ? from.z - spot.z : 0;
  const u = dx * cos - dz * sin;
  const v = dx * sin + dz * cos;
  const hu = Math.max(0, (Number.isFinite(spot.width) ? spot.width : 0) / 2) + clearance;
  const hv = Math.max(0, (Number.isFinite(spot.depth) ? spot.depth : 0) / 2) + clearance;
  let scale = 1;
  if (Math.abs(u) > 1e-9) scale = Math.min(scale, hu / Math.abs(u));
  if (Math.abs(v) > 1e-9) scale = Math.min(scale, hv / Math.abs(v));
  const au = u * scale, av = v * scale;
  return { x: spot.x + au * cos + av * sin, y, z: spot.z - au * sin + av * cos };
}

/**
 * Single-source street interaction candidates: every entry keeps the catalog's
 * original spot.id and optional serviceId, plus exact on-site planar distance.
 * Candidates failing level, facing or reachability (canReach) checks are excluded
 * so neither primary selection nor explicit switching crosses a wall or floor.
 */
export function collectStreetInteractionCandidates({
  from,
  streetSpots = [],
  yaw = 0,
  maxDistance = STREET_CANDIDATE_RULES.maxDistance,
  foodMaxDistance = STREET_CANDIDATE_RULES.foodMaxDistance,
  maxLevelDifference = STREET_CANDIDATE_RULES.maxLevelDifference,
  approachClearance = STREET_CANDIDATE_RULES.approachClearance,
  facingBiasMeters = STREET_CANDIDATE_RULES.facingBiasMeters,
  minForwardDot = STREET_CANDIDATE_RULES.minForwardDot,
  includeDocks = false,
  canReach = null,
} = {}) {
  if (!from || !Number.isFinite(from.x) || !Number.isFinite(from.z)) return Object.freeze([]);
  const fromY = Number.isFinite(from.y) ? from.y : 0;
  const fx = Math.sin(yaw), fz = -Math.cos(yaw);
  const out = [];
  const seen = new Set();
  for (const spot of streetSpots ?? []) {
    if (!isInteractableSpot(spot) || typeof spot.id !== 'string' || !spot.id || seen.has(spot.id)) continue;
    const interactionKind = streetSpotInteractionKind(spot);
    if (!interactionKind) continue;
    if (!includeDocks && isSharedDockSpot(spot)) continue;
    const pos = readPosition(spot);
    const spotY = Number.isFinite(spot.y) ? spot.y : pos.y;
    if (!Number.isFinite(spotY) || Math.abs(spotY - fromY) > maxLevelDifference) continue;
    const dx = spot.x - from.x, dz = spot.z - from.z;
    const distance = Math.hypot(dx, dz);
    if (!Number.isFinite(distance) || distance > maxDistance) continue;
    if (interactionKind.startsWith('food-') && distance > foodMaxDistance) continue;
    const forwardDot = dx * fx + dz * fz;
    if (forwardDot < minForwardDot) continue;
    const approach = streetSpotApproachPoint({ ...spot, y: spotY }, { x: from.x, y: fromY, z: from.z }, approachClearance);
    if (typeof canReach === 'function' && !canReach(spot, approach, distance)) continue;
    seen.add(spot.id);
    const facingScore = distance < 1e-6 ? 1 : Math.max(-1, Math.min(1, forwardDot / distance));
    const score = distance - facingScore * facingBiasMeters;
    out.push(Object.freeze({
      ...spot,
      y: spotY,
      id: spot.id,
      spotId: spot.id,
      serviceId: typeof spot.serviceId === 'string' && spot.serviceId ? spot.serviceId : null,
      interactionKind,
      distance,
      distanceMeters: distance,
      dx,
      dz,
      approach: Object.freeze(approach),
      score,
    }));
  }
  out.sort((a, b) => a.score - b.score || a.distance - b.distance || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return Object.freeze(out);
}

export function selectPrimaryStreetCandidate(candidates, {
  previousId = null,
  viewDir = null,
  switchHysteresisMeters = STREET_CANDIDATE_RULES.switchHysteresisMeters,
} = {}) {
  const list = Array.isArray(candidates) ? candidates : [];
  if (list.length < 2) return list[0] ?? null;
  const length = viewDir ? Math.hypot(viewDir.x, viewDir.z) : 0;
  const useView = Number.isFinite(length) && length > 1e-6;
  // Keep the cached list in player-facing order. A narrow centre bonus lets a
  // deliberate turn distinguish adjacent stalls without penalising rear actions.
  function score(item) {
    if (!useView || !(item.distance > 1e-6)) return item.score;
    const dot = (item.dx * viewDir.x + item.dz * viewDir.z) / (item.distance * length);
    return dot > 0 ? item.score - STREET_CANDIDATE_RULES.viewBiasMeters * Math.min(1, dot) ** 6 : item.score;
  }
  let best = list[0];
  let bestScore = score(best);
  if (useView) {
    for (let i = 1; i < list.length; i++) {
      const nextScore = score(list[i]);
      if (nextScore < bestScore) {
        best = list[i];
        bestScore = nextScore;
      }
    }
  }
  if (previousId != null && best.id !== previousId && Number.isFinite(switchHysteresisMeters)) {
    const held = list.find(item => item?.id === previousId);
    if (held && bestScore + switchHysteresisMeters > score(held)) return held;
  }
  return best;
}

function describeDeliveryTargetHint(delivery, player, touch, yaw) {
  const pos = readPosition(delivery?.point ?? delivery?.target ?? delivery);
  if (!pos) return null;
  const dx = pos.x - player.x;
  const dz = pos.z - player.z;
  const distance = Math.hypot(dx, dz);
  if (!Number.isFinite(distance)) return null;
  const stage = delivery?.deliveryStage ?? delivery?.stage ?? '';
  const isDropoff = delivery?.isDropoff !== false;
  const pointLabel = isDropoff ? '交货点' : '途经点';
  const shopTag = delivery?.shopName ? `「${delivery.shopName}」` : '';
  const dropoffSuffix = isDropoff && delivery?.dropoffHint ? `（${delivery.dropoffHint}）` : '';

  if (stage === 'ready') {
    return touch
      ? `已在${shopTag}${pointLabel}${dropoffSuffix}停稳，点击「交货」即可结算。`
      : `已在${shopTag}${pointLabel}${dropoffSuffix}停稳，按 E 或点击「交货」即可结算。`;
  }
  if (stage === 'parking') {
    const pct = Number.isFinite(delivery?.parkProgress) ? Math.round(Math.max(0, Math.min(1, delivery.parkProgress)) * 100) : null;
    const progressText = pct !== null ? `（${pct}%）` : '';
    return `已在${shopTag}${pointLabel}附近，保持静止停稳${progressText}即可交货。`;
  }
  if (stage === 'awaiting-ack') {
    return `正在确认${pointLabel}，请稍候或点击重试检查点。`;
  }
  if (stage === 'threshold-short') {
    const remM = Number.isFinite(delivery?.remaining?.distanceMeters) ? Math.ceil(delivery.remaining.distanceMeters) : 0;
    const remS = Number.isFinite(delivery?.remaining?.timeMs) ? Math.ceil(delivery.remaining.timeMs / 1000) : 0;
    if (remM > 0) return `已近${pointLabel}，还差约 ${remM} 米有效路程，沿路段续行后再停稳交货。`;
    if (remS > 0) return `已近${pointLabel}，还需沿路段行进约 ${remS} 秒后再停稳交货。`;
  }
  if (distance < NEAR_DIRECTION_DEADZONE_M) {
    return isDropoff
      ? (touch ? `已到${shopTag}交货点附近${dropoffSuffix}，停稳后即可点击交货。` : `已到${shopTag}交货点附近${dropoffSuffix}，停稳后即可按 E 或点击交货。`)
      : `已到${pointLabel}附近，继续沿路线前往交货点。`;
  }
  const direction = classifyStableRelativeDirection(dx, dz, yaw);
  const meters = Math.max(1, Math.round(distance));
  return `${direction ? `${direction}约 ` : '约 '}${meters} 米为${shopTag}${pointLabel}${dropoffSuffix}。`;
}

const DISTRICT_NPC_GREETINGS = Object.freeze({
  wuyi: Object.freeze({
    zh: '五一广场这会儿正热闹，国金和悦方门口都好逛，沿着人行道慢慢看就行。',
    en: 'Wuyi Square is lively right now—IFS and Yuefang are right along the sidewalk.',
  }),
  pozi: Object.freeze({
    zh: '坡子街的火宫殿和老粉馆都在这条街上，越到饭点越香。',
    en: 'Huogongdian and the old noodle shops line Pozi Street—the aroma picks up near mealtime.',
  }),
  orange: Object.freeze({
    zh: '橘子洲江风舒服，沿洲岸步道往南走，两岸楼影和湘江水面一眼就能看全。',
    en: 'The Xiangjiang breeze on Orange Isle is refreshing—follow the riverside path south for full skyline views.',
  }),
  yuelu: Object.freeze({
    zh: '岳麓书院这边树荫凉快，青砖院墙和石板路都透着老书香。',
    en: 'Shady trees cool Yuelu Academy here, with brick walls and stone paths steeped in quiet history.',
  }),
  dufu: Object.freeze({
    zh: '杜甫江阁这一段临江步道视野开阔，傍晚看江水映灯特别耐看。',
    en: 'The riverside walk by Du Fu Pavilion opens right onto the Xiangjiang—evening reflections look great here.',
  }),
  taiping: Object.freeze({
    zh: '太平老街青石板窄巷里藏着不少老茶铺和小吃摊，慢慢逛最有味道。',
    en: 'Taiping Old Street hides tea counters and snack stalls along its flagstone lanes.',
  }),
  default: Object.freeze({
    zh: '长沙街头走走停停最有烟火气，想找吃喝或江边吹风，抬头看看路牌和地图就到。',
    en: 'Changsha streets are best taken at an easy pace—check signs or the map for food stalls and the riverfront.',
  }),
});

export function resolveDistrictNpcGreeting({ district = '', zoneId = '', locale = 'zh-CN' } = {}) {
  const keyText = `${zoneId ?? ''} ${district ?? ''}`.toLowerCase();
  let bucket = 'default';
  if (/pozi|坡子街|火宫殿/.test(keyText)) bucket = 'pozi';
  else if (/orange|juzi|橘子洲/.test(keyText)) bucket = 'orange';
  else if (/yuelu|岳麓/.test(keyText)) bucket = 'yuelu';
  else if (/dufu|杜甫|xiangjiang|湘江/.test(keyText)) bucket = 'dufu';
  else if (/taiping|太平/.test(keyText)) bucket = 'taiping';
  else if (/wuyi|五一|国金|黄兴/.test(keyText)) bucket = 'wuyi';
  const entry = DISTRICT_NPC_GREETINGS[bucket] ?? DISTRICT_NPC_GREETINGS.default;
  return String(locale).startsWith('en') ? entry.en : entry.zh;
}

function describeFishingTargetHint(fishingTarget, player, touch, yaw) {
  const pos = readPosition(fishingTarget?.point ?? fishingTarget?.position ?? fishingTarget);
  if (!pos) return null;
  const dx = pos.x - player.x;
  const dz = pos.z - player.z;
  const distance = Math.hypot(dx, dz);
  if (!Number.isFinite(distance)) return null;
  const radius = Number.isFinite(fishingTarget?.radius) ? fishingTarget.radius : 4;
  const label = fishingTarget?.name ? `「${fishingTarget.name}」` : '湘江钓点';
  if (distance <= radius) {
    if (fishingTarget?.hasPaidGear === false) {
      return touch
        ? `已在${label}圈内，点击即可租购鱼竿与饵料后抛竿。`
        : `已在${label}圈内，按 E 即可租购鱼竿与饵料后抛竿。`;
    }
    return touch
      ? `已在${label}圈内，长按即可蓄力甩竿。`
      : `已在${label}圈内，按住 E 即可蓄力甩竿。`;
  }
  const direction = classifyStableRelativeDirection(dx, dz, yaw);
  const meters = Math.max(1, Math.round(distance));
  return `${direction ? `${direction}约 ` : '约 '}${meters} 米为${label}，走近江岸圈内即可抛竿。`;
}

const NAMED_NPC_FALLBACK_NAMES = Object.freeze({
  zhou: Object.freeze({ zh: '周姨', en: 'Auntie Zhou' }),
  'chen-die': Object.freeze({ zh: '陈爹', en: 'Uncle Chen' }),
  chen: Object.freeze({ zh: '陈爹', en: 'Uncle Chen' }),
  aman: Object.freeze({ zh: '阿满', en: 'Aman' }),
});

const DIRECTION_EN_FALLBACK = Object.freeze({
  正前方: 'straight ahead',
  右前方: 'ahead right',
  左前方: 'ahead left',
  右侧: 'to your right',
  左侧: 'to your left',
  身后: 'behind you',
});

const HINT_EN_FALLBACK = Object.freeze({
  '走近一位路人，再按 E 打个招呼。': 'Approach a local, then press E to say hello.',
  '走近一位路人，点击互动打个招呼。': 'Approach a local, then tap Interact to say hello.',
  '附近暂无可互动对象。': 'No interactable targets nearby.',
  '身后就有位路人，转身即可互动。': 'A local is right behind you. Turn around to interact.',
  '身后就有街头摊位，转身即可互动。': 'A street stall is right behind you. Turn around to interact.',
  '身后就是{}，转身即可聊聊。': '{0} is right behind you. Turn around to chat.',
  '{}约 {} 米是{}，走近即可按 E 聊聊。': '{2} is about {1} m {0}. Walk closer and press E to chat.',
  '{}约 {} 米是{}，走近即可聊聊。': '{2} is about {1} m {0}. Walk closer to chat.',
  '{}约 {} 米有位路人，走近即可按 E 打招呼。': 'A local is about {1} m {0}. Walk closer and press E to say hello.',
  '{}约 {} 米有位路人，走近即可打招呼。': 'A local is about {1} m {0}. Walk closer to say hello.',
  '身后就是「{}」柜台，转身即可查看商品并点单。': 'The “{0}” counter is right behind you. Turn around to browse and order.',
  '{}约 {} 米有「{}」柜台，走近即可按 E 查看商品并点单。': 'The “{2}” counter is about {1} m {0}. Walk closer and press E to browse and order.',
  '{}约 {} 米有「{}」柜台，走近即可查看商品并点单。': 'The “{2}” counter is about {1} m {0}. Walk closer to browse and order.',
  '{}约 {} 米有街头摊位，走近即可按 E 互动。': 'A street stall is about {1} m {0}. Walk closer and press E to interact.',
  '{}约 {} 米有街头摊位，走近即可互动。': 'A street stall is about {1} m {0}. Walk closer to interact.',
});

const DYNAMIC_HINT_PATTERNS = Object.freeze([
  { re: /^身后就是「(.+?)」柜台，转身即可查看商品并点单。$/, key: '身后就是「{}」柜台，转身即可查看商品并点单。', kind: 'behind-shop' },
  { re: /^身后就是(.+?)，转身即可聊聊。$/, key: '身后就是{}，转身即可聊聊。', kind: 'behind-named' },
  { re: /^(正前方|右前方|左前方|右侧|左侧|身后)约 (\d+) 米是(.+?)，走近即可按 E 聊聊。$/, key: '{}约 {} 米是{}，走近即可按 E 聊聊。', kind: 'named' },
  { re: /^(正前方|右前方|左前方|右侧|左侧|身后)约 (\d+) 米是(.+?)，走近即可聊聊。$/, key: '{}约 {} 米是{}，走近即可聊聊。', kind: 'named' },
  { re: /^(正前方|右前方|左前方|右侧|左侧|身后)约 (\d+) 米有位路人，走近即可按 E 打招呼。$/, key: '{}约 {} 米有位路人，走近即可按 E 打招呼。', kind: 'npc' },
  { re: /^(正前方|右前方|左前方|右侧|左侧|身后)约 (\d+) 米有位路人，走近即可打招呼。$/, key: '{}约 {} 米有位路人，走近即可打招呼。', kind: 'npc' },
  { re: /^(正前方|右前方|左前方|右侧|左侧|身后)约 (\d+) 米有「(.+?)」柜台，走近即可按 E 查看商品并点单。$/, key: '{}约 {} 米有「{}」柜台，走近即可按 E 查看商品并点单。', kind: 'shop' },
  { re: /^(正前方|右前方|左前方|右侧|左侧|身后)约 (\d+) 米有「(.+?)」柜台，走近即可查看商品并点单。$/, key: '{}约 {} 米有「{}」柜台，走近即可查看商品并点单。', kind: 'shop' },
  { re: /^(正前方|右前方|左前方|右侧|左侧|身后)约 (\d+) 米有街头摊位，走近即可按 E 互动。$/, key: '{}约 {} 米有街头摊位，走近即可按 E 互动。', kind: 'spot' },
  { re: /^(正前方|右前方|左前方|右侧|左侧|身后)约 (\d+) 米有街头摊位，走近即可互动。$/, key: '{}约 {} 米有街头摊位，走近即可互动。', kind: 'spot' },
]);

function isNamedNpc(npc) {
  return Boolean(npc && (npc.namedNpc || npc.namedNpcId));
}

function readNamedNpcName(npc) {
  if (!isNamedNpc(npc)) return '';
  const direct = typeof npc.namedNpc?.name?.zh === 'string' && npc.namedNpc.name.zh.trim()
    ? npc.namedNpc.name.zh.trim()
    : (typeof npc.namedNpcName === 'string' && npc.namedNpcName.trim()
      ? npc.namedNpcName.trim()
      : (typeof npc.name === 'string' && npc.name.trim() ? npc.name.trim() : ''));
  if (direct) return direct;
  const id = String(npc.namedNpc?.id ?? npc.namedNpcId ?? '').trim();
  return NAMED_NPC_FALLBACK_NAMES[id]?.zh ?? '';
}

function translateDirectionEn(direction, translate) {
  const raw = typeof translate === 'function' ? translate(direction) : '';
  if (raw && raw !== direction) {
    const lower = raw.toLowerCase();
    if (lower === 'right') return 'to your right';
    if (lower === 'left') return 'to your left';
    return lower;
  }
  return DIRECTION_EN_FALLBACK[direction] ?? direction;
}

function translateNamedEn(name, translate) {
  const raw = typeof translate === 'function' ? translate(name) : '';
  if (raw && raw !== name) return raw;
  for (const entry of Object.values(NAMED_NPC_FALLBACK_NAMES)) {
    if (entry.zh === name) return entry.en;
  }
  return name;
}

function resolveEnTemplate(key, translate) {
  const raw = typeof translate === 'function' ? translate(key) : '';
  if (raw && raw !== key) return raw;
  return HINT_EN_FALLBACK[key] ?? key;
}

export function localizeInteractableHint(text, { locale = 'zh-CN', translate = null } = {}) {
  if (typeof text !== 'string' || !text) return text;
  if (!String(locale).startsWith('en')) return text;
  const trimmed = text.trim();
  const exact = typeof translate === 'function' ? translate(trimmed) : '';
  if (exact && exact !== trimmed) return exact;
  if (Object.hasOwn(HINT_EN_FALLBACK, trimmed)) return HINT_EN_FALLBACK[trimmed];
  for (const { re, key, kind } of DYNAMIC_HINT_PATTERNS) {
    const m = trimmed.match(re);
    if (!m) continue;
    const tpl = resolveEnTemplate(key, translate);
    if (kind === 'behind-named') {
      return tpl.replace(/\{0\}/g, translateNamedEn(m[1], translate));
    }
    if (kind === 'behind-shop') {
      const shopEn = typeof translate === 'function' ? translate(m[1]) : m[1];
      return tpl.replace(/\{0\}/g, shopEn || m[1]);
    }
    const dirEn = translateDirectionEn(m[1], translate);
    const meters = m[2];
    if (kind === 'named') {
      const nameEn = translateNamedEn(m[3], translate);
      return tpl.replace(/\{0\}/g, dirEn).replace(/\{1\}/g, meters).replace(/\{2\}/g, nameEn);
    }
    if (kind === 'shop') {
      const shopEn = typeof translate === 'function' ? translate(m[3]) : m[3];
      return tpl.replace(/\{0\}/g, dirEn).replace(/\{1\}/g, meters).replace(/\{2\}/g, shopEn || m[3]);
    }
    return tpl.replace(/\{0\}/g, dirEn).replace(/\{1\}/g, meters);
  }
  return text;
}

export function describeNearestInteractableHint({
  player,
  npcs = [],
  streetSpots = [],
  delivery = null,
  fishingTarget = null,
  canReachNpc = null,
  touch = false,
  locale = 'zh-CN',
  translate = null,
  maxDistance = DEFAULT_MAX_DISTANCE,
  maxLevelDifference = DEFAULT_MAX_LEVEL_DIFF,
} = {}) {
  const formatOut = raw => localizeInteractableHint(raw, { locale, translate });
  const fallback = formatInteractionPrompt(DEFAULT_FALLBACK_MESSAGE, {touch});
  if (!player || !Number.isFinite(player.x) || !Number.isFinite(player.y) || !Number.isFinite(player.z)) {
    return formatOut(fallback);
  }
  const yaw = Number.isFinite(player.yaw) ? player.yaw : 0;
  if (delivery) {
    const deliveryHint = describeDeliveryTargetHint(delivery, player, touch, yaw);
    if (deliveryHint) return formatOut(deliveryHint);
  }
  if (fishingTarget) {
    const fishingHint = describeFishingTargetHint(fishingTarget, player, touch, yaw);
    if (fishingHint) return formatOut(fishingHint);
  }
  let nearest = null;
  let nearestNamed = null;

  const consider = (kind, pos, spot = null, namedName = '') => {
    if (Math.abs(pos.y - player.y) > maxLevelDifference) return;
    const dx = pos.x - player.x;
    const dz = pos.z - player.z;
    const distance = Math.hypot(dx, dz);
    if (!Number.isFinite(distance) || distance > maxDistance) return;
    if (kind === 'named-npc') {
      if (!nearestNamed || distance < nearestNamed.distance) {
        nearestNamed = {kind, dx, dz, distance, spot: null, namedName};
      }
      return;
    }
    if (!nearest || distance < nearest.distance) {
      nearest = {kind, dx, dz, distance, spot};
    }
  };

  for (const npc of npcs) {
    if (!isMountedNpc(npc)) continue;
    const pos = readPosition(npc);
    if (typeof canReachNpc === 'function' && !canReachNpc(npc, pos)) continue;
    const namedName = readNamedNpcName(npc);
    if (namedName) {
      consider('named-npc', pos, null, namedName);
    } else {
      consider('npc', pos);
    }
  }
  for (const spot of streetSpots) {
    if (!isInteractableSpot(spot)) continue;
    consider('spot', readPosition(spot), spot);
  }

  const target = nearestNamed ?? nearest;
  if (!target) return formatOut(fallback);

  const spotName = typeof target.spot?.counterLabel === 'string' && target.spot.counterLabel.trim()
    ? target.spot.counterLabel.trim()
    : (typeof target.spot?.name === 'string' && target.spot.name.trim() ? target.spot.name.trim() : '');
  const isShopCounter = Boolean(
    spotName && (target.spot?.kind === 'tea' || target.spot?.kind === 'food' || target.spot?.kind === 'shop' || target.spot?.counterLabel)
  );
  const direction = classifyRelativeDirection(target.dx, target.dz, yaw);
  if (target.distance <= CLOSE_BEHIND_DISTANCE && direction === '身后') {
    if (target.kind === 'named-npc') return formatOut(`身后就是${target.namedName}，转身即可聊聊。`);
    if (target.kind === 'npc') return formatOut('身后就有位路人，转身即可互动。');
    return formatOut(isShopCounter
      ? `身后就是「${spotName}」柜台，转身即可查看商品并点单。`
      : '身后就有街头摊位，转身即可互动。');
  }

  const meters = Math.max(1, Math.round(target.distance));
  if (target.kind === 'named-npc') {
    return formatOut(touch
      ? `${direction}约 ${meters} 米是${target.namedName}，走近即可聊聊。`
      : `${direction}约 ${meters} 米是${target.namedName}，走近即可按 E 聊聊。`);
  }
  if (target.kind === 'npc') {
    return formatOut(touch
      ? `${direction}约 ${meters} 米有位路人，走近即可打招呼。`
      : `${direction}约 ${meters} 米有位路人，走近即可按 E 打招呼。`);
  }
  if (isShopCounter) {
    return formatOut(touch
      ? `${direction}约 ${meters} 米有「${spotName}」柜台，走近即可查看商品并点单。`
      : `${direction}约 ${meters} 米有「${spotName}」柜台，走近即可按 E 查看商品并点单。`);
  }
  return formatOut(touch
    ? `${direction}约 ${meters} 米有街头摊位，走近即可互动。`
    : `${direction}约 ${meters} 米有街头摊位，走近即可按 E 互动。`);
}

describeNearestInteractableHint.localize = localizeInteractableHint;
