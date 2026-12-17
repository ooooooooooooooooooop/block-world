import {LOCAL_PLACES} from './place-soundscapes.mjs';

const REPRESENTATIVE_PLACES = {
  'wuyi-square': { label: '五一广场', radius: 150,
    day: '从地铁出口上来，可以先在广场边辨清方向，再沿人行道走到五一大道。',
    night: '夜里出地铁先看出口标识。想穿过五一大道，就沿广场边的人行道走到过街口。' },
  'dufu-pavilion': { label: '杜甫江阁', radius: 90,
    day: '去杜甫江阁，可以沿江岸步道找南北两侧的入口。登上平台，回头就能看江景。',
    night: '晚上沿江岸步道找江阁的入口。在平台上朝江面望过去，能看到对岸的灯光。' },
  'orange-isle': { label: '橘子洲', radius: 130,
    day: '沿洲上的公共游道慢慢走，到了开阔的观景处，可以停下来看看湘江两岸。',
    night: '夜里沿洲上的游道走，想看江景就在开阔的观景处停一停，沿原来的游道返回。' },
  'yuelu-academy': { label: '岳麓书院', radius: 90,
    day: '从书院入口沿中轴走，可以依次看门厅和庭院。想往山上和亭阁方向去，可以顺着山道指示走。',
    night: '在书院附近走，可以沿入口的步道返回。想去山上的亭阁，白天沿山道看指示更容易辨路。' },
  'aiwan-pavilion': { label: '爱晚亭', radius: 65,
    day: '走到爱晚亭前，可以停下来看看亭檐和四周的山林。想去岳麓书院，就沿林间步径往山下走，到了岔口留意路标。',
    night: '夜里在亭前近看屋檐就好，林间岔路不容易辨认。要回岳麓书院方向，可以沿来时的步径下山。' },
  'kaifu-temple': { label: '开福寺', radius: 70,
    day: '可以先到寺前广场看看山门，再沿入寺动线往里走。出来后想去江边，可以沿老城街巷往湘江方向走。',
    night: '夜里走到寺前广场，可以从山门外看看檐线。接下来想逛老城街巷或走滨江步道，都可以先沿广场外的人行道出去。' },
};

// Scene estimates around existing public anchors. The height gate uses feet,
// so a road, roof or underground floor above or below an anchor is excluded.
export function representativePlaceAt(position, anchors) {
  let match = { placeId: null, weight: 0 };
  let inAnchorCore = false, onCoreLevel = false;
  for (const { placeId, x, y, z } of anchors) {
    const place = LOCAL_PLACES.get(placeId) ?? REPRESENTATIVE_PLACES[placeId];
    if (!place) continue;
    const distance = Math.hypot(position.x - x, position.z - z);
    const onLevel = Math.abs(position.y - y) <= .9;
    // Inside the public arrival footprint, an anchor on another level must
    // not leave room for a more distant site's bed to bleed into this layer.
    if (distance <= 4) {
      inAnchorCore = true;
      onCoreLevel ||= onLevel;
    }
    if (!onLevel) continue;
    const t = Math.max(0, 1 - distance / place.radius);
    const weight = t * t * (3 - 2 * t);
    if (weight > match.weight) match = { placeId, weight };
  }
  return inAnchorCore && !onCoreLevel ? { placeId: null, weight: 0 } : match;
}

export function representativeDialogue({ placeId } = {}, time) {
  const place = LOCAL_PLACES.get(placeId) ?? REPRESENTATIVE_PLACES[placeId];
  if (!place) return null;
  return { placeId, time, line: place[time === 'day' ? 'day' : 'night'], label: place.label };
}

export const DIALOGUE_ZONE_LABELS = Object.freeze({
  'old-street': '老街旧城',
  wuyi: '五一商圈',
  juzizhou: '橘子洲',
  yuelu: '岳麓山与大学城',
  'yuelu-academy': '岳麓山与岳麓书院',
  riverfront: '湘江与滨江水岸',
  'park-culture': '公园与文博',
  campus: '高校校园',
  'martyrs-park': '烈士公园与年嘉湖',
  museums: '文博场馆',
  'old-neighborhood': '老社区与街巷',
  urban: '常规城区',
  'street-default': '长沙街头',
});

const BASE_ROLES = Object.freeze({
  散步的市民: { roleKey: 'citizen', role: '散步的市民' },
  旅行者: { roleKey: 'traveler', role: '旅行者' },
  附近的上班族: { roleKey: 'worker', role: '附近的上班族' },
});
const ROLE_BY_KEY = Object.freeze(Object.fromEntries(
  Object.entries(BASE_ROLES).map(([, value]) => [value.roleKey, value]),
));
const LOCAL_ROLES = Object.freeze({
  wuyi: [
    { roleKey: 'photographer', role: '摄影爱好者' },
    { roleKey: 'tea-clerk', role: '茶饮店员' },
  ],
  yuelu: [
    { roleKey: 'student', role: '高校学生' },
    { roleKey: 'photographer', role: '摄影爱好者' },
  ],
  'yuelu-academy': [
    { roleKey: 'student', role: '学生' },
    { roleKey: 'photographer', role: '摄影爱好者' },
  ],
  campus: [
    { roleKey: 'student', role: '学生' },
    { roleKey: 'photographer', role: '摄影爱好者' },
  ],
  juzizhou: [
    { roleKey: 'local-elder', role: '本地老口子' },
    { roleKey: 'photographer', role: '摄影爱好者' },
  ],
  'old-street': [
    { roleKey: 'local-elder', role: '本地老口子' },
    { roleKey: 'tea-clerk', role: '茶饮店员' },
  ],
  'old-neighborhood': [
    { roleKey: 'local-elder', role: '老口子' },
    { roleKey: 'shop-assistant', role: '店员' },
  ],
  riverfront: [
    { roleKey: 'local-elder', role: '本地老口子' },
    { roleKey: 'photographer', role: '摄影爱好者' },
  ],
  'martyrs-park': [
    { roleKey: 'morning-elder', role: '晨练老人' },
    { roleKey: 'local-elder', role: '老口子' },
  ],
  museums: [
    { roleKey: 'student', role: '学生' },
    { roleKey: 'traveler', role: '游客' },
  ],
  'park-culture': [
    { roleKey: 'local-elder', role: '本地老口子' },
    { roleKey: 'student', role: '高校学生' },
  ],
  urban: [
    { roleKey: 'local-elder', role: '老口子' },
    { roleKey: 'night-runner', role: '夜跑青年' },
  ],
  'street-default': [
    { roleKey: 'local-elder', role: '本地老口子' },
  ],
});

const OLD_STREET_IDS = new Set([
  'cs-prd-70eee17876', // 太平街
  'cs-prd-94383b3f5e', // 贾谊故居
  'cs-prd-713a4d0628', // 坡子街
  'cs-prd-738ac9ea06', // 都正街
  'cs-prd-884c9c0cc8', // 西文庙坪
  'cs-a-2025-0251', // 潮宗街
  'cs-a-2025-0022', // 天心阁
  'cs-prd-e4f8ac08be', // 天心阁古城墙
]);
const OLD_STREET_NAME = /太平街|贾谊故居|坡子街|都正街|西文庙坪|潮宗街|天心阁|古城墙/;
const JUZIZHOU_NAME = /橘子洲|青年毛泽东艺术雕塑/;
const YUELU_NAME = /岳麓|后湖/;
const RIVERFRONT_NAME = /杜甫江阁|滨江文化园|渔人码头|浏阳河婚庆文化园|滨江|湘江/;
const MARTYRS_NAME = /烈士公园|年嘉湖/;
const MUSEUM_NAME = /博物馆|美术馆|纪念馆|展览馆|规划展示馆/;
const CAMPUS_NAME = /大学|学院|高校|书院/;
const CULTURE_CATEGORY = /博物馆|美术馆|文化建筑|公园|湖泊|寺庙|A级景区|历史文化|历史建筑/;

const V2_ZONE_FALLBACKS = Object.freeze({
  wuyi: ['wuyi', 'urban'],
  'yuelu-academy': ['yuelu-academy', 'campus', 'urban'],
  yuelu: ['yuelu-academy', 'campus', 'urban'],
  juzizhou: ['juzizhou', 'riverfront', 'urban'],
  'old-street': ['old-street', 'old-neighborhood', 'urban'],
  riverfront: ['riverfront', 'urban'],
  campus: ['campus', 'yuelu-academy', 'urban'],
  'martyrs-park': ['martyrs-park', 'urban'],
  museums: ['museums', 'urban'],
  'park-culture': ['museums', 'martyrs-park', 'urban'],
  'old-neighborhood': ['old-neighborhood', 'old-street', 'urban'],
  urban: ['urban', 'old-neighborhood'],
  'street-default': ['urban', 'old-neighborhood'],
});

function records(poisById) {
  if (poisById instanceof Map) return [...poisById.values()];
  if (Array.isArray(poisById)) return poisById;
  return Object.values(poisById ?? {});
}

function distance(state, poi) {
  if (!Number.isFinite(state?.x) || !Number.isFinite(state?.z)
    || !Number.isFinite(poi?.world?.x) || !Number.isFinite(poi?.world?.z)) return Infinity;
  return Math.hypot(state.x - poi.world.x, state.z - poi.world.z);
}

function nearAny(state, pois, predicate, radius) {
  return pois.some((poi) => predicate(poi) && distance(state, poi) <= radius);
}

function currentNames(state) {
  return [state?.place, ...(state?.arrivals ?? [])]
    .map((place) => String(place?.name ?? '')).join('；');
}

export function resolveDialogueZone(state, poisById, { inWuyi = false, ambience = null } = {}) {
  const pois = records(poisById);
  const insideWuyi = typeof inWuyi === 'function' ? Boolean(inWuyi(state?.x, state?.z)) : Boolean(inWuyi);
  const oldStreetRadius = insideWuyi ? 180 : 260;
  if (nearAny(state, pois, (poi) => OLD_STREET_IDS.has(poi.id)
    || poi.category === '历史街区' || OLD_STREET_NAME.test(String(poi.name ?? '')), oldStreetRadius)) {
    return 'old-street';
  }

  if (insideWuyi || nearAny(state, pois, (poi) => poi.id === 'cs-prd-fccc3ef517'
    || /五一广场|长沙国金中心|平和堂/.test(String(poi.name ?? '')), 350)) return 'wuyi';

  const names = currentNames(state);
  if (/橘子洲/.test(names) || nearAny(state, pois, (poi) => poi.category === '洲岛景区'
    || JUZIZHOU_NAME.test(String(poi.name ?? '')), 600)) return 'juzizhou';

  if (/岳麓|后湖/.test(names) || nearAny(state, pois, (poi) => poi.category === '山岳景区'
    || YUELU_NAME.test(String(poi.name ?? ''))
    || (/大学|学院|高校/.test(String(poi.name ?? ''))
      && [...(poi.districts ?? []), poi.district].includes('岳麓区')), 650)) return 'yuelu';

  if (nearAny(state, pois, (poi) => RIVERFRONT_NAME.test(String(poi.name ?? '')), 500)
    || (ambience?.weights?.water ?? 0) > 0.45) return 'riverfront';

  if (nearAny(state, pois, (poi) => CULTURE_CATEGORY.test(String(poi.category ?? '')), 500)
    || (ambience?.weights?.green ?? 0) > 0.55) return 'park-culture';
  return 'street-default';
}

export function resolveDialogueZoneV2(state, poisById, options = {}) {
  const pois = records(poisById);
  const names = currentNames(state);
  if (MARTYRS_NAME.test(names) || nearAny(state, pois, (poi) => MARTYRS_NAME.test(String(poi.name ?? '')), 550)) {
    return 'martyrs-park';
  }
  if (MUSEUM_NAME.test(names) || nearAny(state, pois, (poi) => /博物馆|美术馆/.test(String(poi.category ?? ''))
    || MUSEUM_NAME.test(String(poi.name ?? '')), 450)) {
    return 'museums';
  }
  const base = resolveDialogueZone(state, pois, options);
  if (base === 'yuelu') {
    if (nearAny(state, pois, (poi) => CAMPUS_NAME.test(String(poi.name ?? '')) && !/岳麓书院|岳麓山/.test(String(poi.name ?? '')), 350)) {
      return 'campus';
    }
    return 'yuelu-academy';
  }
  if (base === 'park-culture') return 'museums';
  if (base === 'street-default') return 'urban';
  return base;
}

export function resolveNpcPersona(npcSeed, baseRole, zoneId) {
  const normalizedSeed = Number(npcSeed) >>> 0;
  const base = typeof baseRole === 'object'
    ? baseRole
    : ROLE_BY_KEY[baseRole] ?? BASE_ROLES[baseRole] ?? BASE_ROLES['散步的市民'];
  if (((normalizedSeed >>> 3) & 1) === 0) return { roleKey: base.roleKey, role: base.role };
  const pool = LOCAL_ROLES[zoneId] ?? LOCAL_ROLES['street-default'];
  return { ...pool[(normalizedSeed >>> 4) % pool.length] };
}

function roleKey(role) {
  if (role && typeof role === 'object') return role.roleKey ?? roleKey(role.role);
  return ROLE_BY_KEY[role]?.roleKey
    ?? Object.values(BASE_ROLES).find((item) => item.role === role)?.roleKey
    ?? ({
      photographer: 'photographer',
      'tea-clerk': 'tea-clerk',
      'shop-assistant': 'shop-assistant',
      student: 'student',
      'local-elder': 'local-elder',
      'morning-elder': 'morning-elder',
      'night-runner': 'night-runner',
      traveler: 'traveler',
      摄影爱好者: 'photographer',
      茶饮店员: 'tea-clerk',
      店员: 'shop-assistant',
      高校学生: 'student',
      学生: 'student',
      本地老口子: 'local-elder',
      老口子: 'local-elder',
      晨练老人: 'morning-elder',
      夜跑青年: 'night-runner',
      游客: 'traveler',
    })[role]
    ?? 'citizen';
}

function v2RoleCandidates(rawRoleKey, time) {
  const list = [];
  if (rawRoleKey === 'tea-clerk') list.push('shop-assistant');
  else if (rawRoleKey === 'citizen') {
    if (time === 'night') list.push('night-runner', 'local-elder');
    else if (time === 'day') list.push('local-elder', 'morning-elder');
    else list.push('local-elder', 'traveler');
  } else if (rawRoleKey === 'worker') {
    if (time === 'night') list.push('night-runner', 'shop-assistant');
    else list.push('shop-assistant', 'local-elder');
  } else {
    list.push(rawRoleKey);
  }
  list.push('local-elder', 'traveler', 'shop-assistant', 'photographer', 'student');
  if (time === 'day') list.push('morning-elder');
  if (time !== 'day') list.push('night-runner');
  return [...new Set(list)];
}

function buildBucketPicker(doc) {
  const byBucket = doc?.byBucket && typeof doc.byBucket === 'object' && !Array.isArray(doc.byBucket)
    ? doc.byBucket : {};
  const isV2 = doc?.schemaVersion === 2;
  const cursors = new Map();
  const recent = [];

  function take(bucketKey) {
    if (!Object.hasOwn(byBucket, bucketKey)) return null;
    const record = byBucket[bucketKey];
    if (!Array.isArray(record?.entries) || record.entries.length === 0) return null;
    const entries = record.entries;
    const start = (cursors.get(bucketKey) ?? 0) % entries.length;
    let chosen = -1;
    for (let offset = 0; offset < entries.length; offset += 1) {
      const index = (start + offset) % entries.length;
      if (!recent.includes(entries[index]?.id)) { chosen = index; break; }
    }
    if (chosen < 0) chosen = start;
    cursors.set(bucketKey, (chosen + 1) % entries.length);
    const entry = entries[chosen];
    if (!entry || typeof entry !== 'object') return null;
    if (entry.id) {
      recent.push(entry.id);
      if (recent.length > 6) recent.splice(0, recent.length - 6);
    }
    const greetingAudioPath = entry.audio?.greeting?.audioPath ?? entry.audioPath ?? null;
    const followUpAudioPath = entry.audio?.followUp?.audioPath ?? entry.followUpAudioPath ?? null;
    const storyTurnAudioPath = entry.audio?.storyTurn?.audioPath ?? entry.storyTurnAudioPath ?? null;
    const photoLineAudioPath = entry.audio?.photoLine?.audioPath ?? entry.photoLineAudioPath ?? null;
    return {
      ...entry,
      storyTurn: entry.storyTurn ?? null,
      photoLine: entry.photoLine ?? null,
      audioPath: greetingAudioPath,
      greetingAudioPath,
      followUpAudioPath,
      storyTurnAudioPath,
      photoLineAudioPath,
      version: isV2 ? 2 : 1,
      bucketKey,
      zoneId: record.zoneId ?? bucketKey.split(':')[0],
      zoneLabel: record.zoneLabel ?? DIALOGUE_ZONE_LABELS[record.zoneId],
      role: record.role,
      roleKey: record.roleKey ?? roleKey(record.role),
      time: record.time ?? bucketKey.split(':')[2],
    };
  }

  return {
    isV2,
    hasBuckets: Object.keys(byBucket).length > 0,
    pick({ zoneId = 'street-default', role = 'citizen', time = 'day' } = {}) {
      const key = roleKey(role);
      const candidates = [];
      if (isV2) {
        const zones = V2_ZONE_FALLBACKS[zoneId] ?? [zoneId, 'urban'];
        const roles = v2RoleCandidates(key, time);
        for (const z of zones) {
          for (const r of roles) {
            candidates.push(`${z}:${r}:${time}`);
          }
        }
      } else {
        candidates.push(
          `${zoneId}:${key}:${time}`,
          `${zoneId}:citizen:${time}`,
          `street-default:${key}:${time}`,
          'street-default:citizen:' + time,
        );
      }
      for (const bucketKey of [...new Set(candidates)]) {
        const selected = take(bucketKey);
        if (selected) return selected;
      }
      return null;
    },
  };
}

export function createDialoguePicker(doc, fallbackDoc = null) {
  const primary = buildBucketPicker(doc);
  const fallback = fallbackDoc ? buildBucketPicker(fallbackDoc) : null;
  return {
    pick(options = {}) {
      const first = primary.hasBuckets ? primary.pick(options) : null;
      if (first) return first;
      return fallback?.hasBuckets ? fallback.pick(options) : null;
    },
  };
}
